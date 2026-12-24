/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Data, Effect } from 'effect'
import { resolveAutomationMaxStepOutputBytes } from '@/domain/models/process-env/automation-run-ceilings'
import { maskSecretText } from '../run/redacted-text'
import { pushLoopScope } from './loop-scope'
import {
  changedItemRefusal,
  EMPTY_TALLY,
  failedItemResult,
  loopOutcome,
  recordedIteration,
  resumedLoopState,
  type LoopTally,
  withinLoopOutputBound,
} from './loop-tally'
import { runNestedSequence, type SequenceResume, type SequenceRun } from './nested-sequence'
import { laterResponse } from './response-precedence'
import {
  asArray,
  authoredActionProps,
  buildRunContextView,
  fillNestedActionProps,
  finalNestedActionProps,
  resolveOwnProp,
} from './run-context-resolution'
import { actionAttributes } from './shared'
import { isShownToStarter } from './starter-answer'
import type { RenderedActionProps } from '../run/render-action-props'
import type { ExecutedStep } from '../run/types'
import type { ActionHandler, ActionOutcome, ActionRunContext } from './shared'

/**
 * `loop/each` handler — for-each over an array.
 *
 * Iterates the array referenced by `props.items` (a `{{...}}` template) and,
 * for each item, runs the nested `props.actions` sub-sequence with the
 * current item exposed as `{{loop.item}}` / `{{loop.item.<field>}}` and the
 * zero-based position as `{{loop.index}}`. Per-item outputs are collected
 * into `steps.<name>.results[]`; a failed item contributes `{ error }` in its
 * position so the array stays aligned with the declared order.
 *
 * `props.continueOnItemError` decides what a failing item does to the rest:
 * absent or `false` stops the loop there and fails the step, `true` attempts
 * every item and reports the count in `output.failed`. See {@link foldIteration}
 * for why the rule is shared with `record/batch*` by wording rather than by code.
 *
 * Why this resolves templates itself instead of relying on the run loop's
 * `resolveTriggerInValue` (cf. `data.ts`): that resolver runs BEFORE the
 * handler and stringifies non-scalar values — it would both flatten the
 * `items` array and erase the `{{loop.*}}` placeholders inside the nested
 * `actions` (which only exist once iteration is under way). So the handler
 * reads its props as AUTHORED (`authoredActionProps`, nothing filled in yet),
 * resolves `items` against the trigger/steps context, and re-resolves each
 * nested action's props against a per-item context before dispatching it
 * through `runContext.runNestedStep`. The raw-props/`{{path}}`-or-raw
 * resolution machinery is shared with `data.ts` via
 * `./run-context-resolution`.
 *
 * A nested action receives its props FINAL (`propsFinal`) — a nested loop or
 * path excepted, which fills in its own body as it runs: filled in once
 * here, per item, and taken as given by its handler — a raw-props handler
 * (e.g. `data:sort` with `input: '{{loop.item.orders}}'`) gets the array this
 * pass unwrapped, and `{{...}}` text an item carries is never rendered again.
 *
 * Spec: [internal ref] + REGRESSION.
 */

const DEFAULT_MAX_ITERATIONS = 1000

/** Tagged failure when a nested action throws (or rejects) mid-iteration. */
class LoopIterationError extends Data.TaggedError('LoopIterationError')<{
  readonly message: string
  readonly cause: unknown
}> {}

const asActionList = (value: unknown): ReadonlyArray<Readonly<Record<string, unknown>>> =>
  Array.isArray(value)
    ? (value.filter((a) => a !== null && typeof a === 'object') as ReadonlyArray<
        Readonly<Record<string, unknown>>
      >)
    : []

const maxIterationsOf = (props: Readonly<Record<string, unknown>>): number => {
  const raw = props['maxIterations']
  if (typeof raw === 'number' && Number.isInteger(raw) && raw > 0) return raw
  if (typeof raw === 'string' && raw.trim() !== '') {
    const parsed = Number(raw)
    if (Number.isInteger(parsed) && parsed > 0) return parsed
  }
  return DEFAULT_MAX_ITERATIONS
}

const ok = (output: Readonly<Record<string, unknown>>): ActionOutcome =>
  ({ status: 'success', output }) as const satisfies ActionOutcome

const fail = (message: string): ActionOutcome =>
  ({ status: 'failure', error: message }) as const satisfies ActionOutcome

/** What happened to one loop item. */
type IterationOutcome = (
  | { readonly kind: 'ok'; readonly output: unknown }
  | {
      readonly kind: 'failed'
      readonly error: string
      readonly refusedWrite?: ActionOutcome['refusedWrite']
    }
  | { readonly kind: 'halted'; readonly output: unknown; readonly halt: ActionOutcome }
) & { readonly steps: readonly ExecutedStep[]; readonly tolerated: number }

/**
 * Fold one item's outcome into the tally, halting the sequence when an item
 * failed and the author did not opt into `continueOnItemError`.
 *
 * The rule is the one the three `record/batch*` operators share — "Continue
 * processing remaining items if one fails (default: false)", byte-identical
 * wording across all four schemas — so the DEFAULT stops at the first failing
 * item rather than attempting the rest and reporting afterwards.
 *
 * Why this does not reuse `record-batch.ts`'s `runBatchItems`: that loop is an
 * `Effect` fold over `TableRepository`-requiring per-item Effects, tallying a
 * created/updated/failed vocabulary and deliberately DISCARDING each item's
 * output. A loop item is a promise-returning sub-sequence dispatched through
 * `runNestedStep` over any action type, and its output is the whole point
 * — `results[]` is a documented template surface. Sharing the loop would mean
 * generalising over both the effect requirement and the result vocabulary to
 * save four lines; sharing the RULE, which is what actually drifted, is what
 * this comment is for.
 */
const foldIteration = (
  tally: LoopTally,
  outcome: IterationOutcome,
  rule: {
    readonly continueOnItemError: boolean
    readonly shownToStarter: boolean
    readonly mask: (text: string) => string
    readonly index: number
    /** The step output bound the kept detail is measured against. */
    readonly bound: number
  }
): LoopTally => {
  const tolerated = tally.tolerated + outcome.tolerated
  const iteration = { index: rule.index, steps: outcome.steps, halted: outcome.kind === 'halted' }
  const ran = { ...tally, ...recordedIteration(tally, iteration, rule.bound), tolerated }
  if (outcome.kind === 'ok') return { ...ran, results: [...tally.results, outcome.output ?? {}] }
  if (outcome.kind === 'halted') {
    // An item parked on a long wait has no result yet: it is added at resume.
    const parked = outcome.halt.park !== undefined
    return {
      ...ran,
      results: parked ? tally.results : [...tally.results, outcome.output ?? {}],
      stopped: true,
      halt: outcome.halt,
    }
  }
  const first = tally.firstError === undefined
  return {
    ...ran,
    results: [
      ...tally.results,
      failedItemResult(rule.mask(outcome.error), outcome.refusedWrite, rule.shownToStarter),
    ],
    failed: tally.failed + 1,
    firstError: tally.firstError ?? outcome.error,
    firstRefusedWrite: first ? outcome.refusedWrite : tally.firstRefusedWrite,
    stopped: !rule.continueOnItemError,
  }
}

/** How a nested action's props are filled in for one item, from the item's run context. */
type FillProps = (
  action: Readonly<Record<string, unknown>>,
  itemContext: ActionRunContext
) => RenderedActionProps

interface IterationInput {
  readonly actions: ReadonlyArray<Readonly<Record<string, unknown>>>
  readonly runContext: ActionRunContext
  readonly loop: { readonly name: string; readonly item: unknown; readonly index: number }
  readonly runNested: NonNullable<ActionRunContext['runNestedStep']>
  readonly fill: FillProps
  /** Set on the item the run resumes inside. */
  readonly resume?: SequenceResume
}

/**
 * Run the nested action sub-sequence for one loop item, under the loop scopes
 * around it plus this item's own. Each action's props are filled in just
 * before it runs — so `{{loop.*}}` (this loop) and `{{loops.<name>.*}}` (any
 * loop around it) resolve, and so does `{{<step>.*}}` for an earlier action of
 * the SAME item (never another item's). The item's
 * result is its last action's output; a failure fails the item, and a stop, a
 * stopping filter or a pause ends the loop and the run.
 */
const runIteration = async (input: IterationInput): Promise<IterationOutcome> => {
  const { actions, runContext, loop, runNested, fill } = input
  const loopScopes = pushLoopScope(runContext.loopScopes, loop)
  const run = await runNestedSequence({
    actions,
    runNested,
    previousSteps: runContext.previousSteps,
    loopScopes,
    fillProps: (action, previousSteps) =>
      fill(action, { ...runContext, previousSteps, loopScopes }),
    ...(input.resume === undefined ? {} : { resume: input.resume }),
  })
  const { steps, tolerated } = run
  if (run.halt === undefined) return { kind: 'ok', output: run.last, steps, tolerated }
  const { cancelRun, runCeiling } = run.halt
  if (run.halt.status === 'failure' && cancelRun === undefined && runCeiling === undefined) {
    const error = run.halt.error ?? 'loop.each: an item failed'
    const { refusedWrite } = run.halt
    return { kind: 'failed', error, steps, tolerated, ...(refusedWrite ? { refusedWrite } : {}) }
  }
  const halt = { ...run.halt, ...pickOverride(run) }
  return { kind: 'halted', output: run.last, halt, steps, tolerated }
}

/** The `responseOverride` a sequence set, as a spreadable overlay. */
const pickOverride = (run: SequenceRun): Pick<ActionOutcome, 'responseOverride'> =>
  run.responseOverride === undefined ? {} : { responseOverride: run.responseOverride }

/**
 * Run one item's sub-sequence and reduce a rejection to a value: a defect in a
 * nested dispatch fails the item, and the caller DECIDES whether to continue
 * rather than having the whole chain unwound for it.
 */
const runIterationSafely = (input: IterationInput): Promise<IterationOutcome> =>
  runIteration(input).catch((cause: unknown): IterationOutcome => ({
    kind: 'failed',
    error: cause instanceof Error ? cause.message : String(cause),
    steps: [],
    tolerated: 0,
  }))

/** The iterations to run: every item up to `limit`, or — resuming — from the paused one. */
interface IterationsInput {
  readonly items: readonly unknown[]
  readonly limit: number
  readonly actions: ReadonlyArray<Readonly<Record<string, unknown>>>
  readonly runContext: ActionRunContext
  readonly runNested: NonNullable<ActionRunContext['runNestedStep']>
  readonly fill: FillProps
  readonly continueOnItemError: boolean
  /** The run's starter reads its answer: a refused item reads to her as any refused write. */
  readonly shownToStarter: boolean
  /** Masks the configured secret values an item's error quotes, wherever the results are read. */
  readonly mask: (text: string) => string
  /** The loop's step name, which `{{loops.<name>.*}}` reads its scope by. */
  readonly name: string
  readonly from?: {
    readonly item: number
    readonly tally: LoopTally
    readonly resume: SequenceResume
  }
}

/** An item parked the run: its park gains where the loop stands, for the loop's own frame. */
const withItemFrame = (outcome: IterationOutcome, index: number, items: readonly unknown[]) =>
  outcome.kind === 'halted' && outcome.halt.park !== undefined
    ? {
        ...outcome,
        halt: {
          ...outcome.halt,
          park: {
            ...outcome.halt.park,
            container: { kind: 'loop' as const, item: index, itemValue: items[index] },
          },
        },
      }
    : outcome

/** Run every iteration in order (one Promise chain), its output measured as it grows. */
const runAllIterations = (input: IterationsInput): Promise<LoopTally> => {
  const { items, limit, actions, runContext, runNested, fill, continueOnItemError, name } = input
  const { shownToStarter, mask } = input
  const first = input.from?.item ?? 0
  const bound = resolveAutomationMaxStepOutputBytes(runContext.env ?? {})
  const indices = Array.from({ length: Math.max(0, limit - first) }, (_v, i) => first + i)
  return indices.reduce<Promise<LoopTally>>(
    async (prev, i) => {
      const tally = await prev
      if (tally.stopped) return tally
      const loop = { name, item: items[i], index: i }
      const resume = i === first ? input.from?.resume : undefined
      const iteration = { actions, runContext, loop, runNested, fill }
      const ran = await runIterationSafely(
        resume === undefined ? iteration : { ...iteration, resume }
      )
      const outcome = withItemFrame(ran, i, items)
      const rule = { continueOnItemError, shownToStarter, mask, index: i, bound }
      const folded = foldIteration(tally, outcome, rule)
      const next = withinLoopOutputBound(tally, folded, { name, env: runContext.env })
      return outcome.kind === 'halted'
        ? {
            ...next,
            responseOverride: laterResponse(tally.responseOverride, outcome.halt.responseOverride),
          }
        : next
    },
    Promise.resolve(input.from?.tally ?? EMPTY_TALLY)
  )
}

/**
 * Where a loop the run resumes inside starts again: the item it paused on,
 * with the tally of the items before it — or the refusal that cancels the run
 * when the list it walks no longer holds that item there.
 */
const resumeFrom = (
  action: Readonly<Record<string, unknown>>,
  runContext: ActionRunContext,
  items: readonly unknown[]
): IterationsInput['from'] | string | undefined => {
  if (runContext.resume === undefined) return undefined
  const refusal = changedItemRefusal(String(action['name'] ?? ''), runContext.resume, items)
  return refusal ?? resumedLoopState(runContext.resume)
}

export const handleLoopEach: ActionHandler = (action, app, automation, runContext) =>
  Effect.gen(function* () {
    if (runContext === undefined || runContext.runNestedStep === undefined) {
      return ok({ results: [], iterations: 0 })
    }
    const props = authoredActionProps(runContext)
    const items = asArray(resolveOwnProp(runContext, props['items']))
    return yield* loopOverItems({ action, app, automation, runContext, items })
  }).pipe(Effect.withSpan('automations.handle-loop-each', { attributes: actionAttributes(action) }))

/**
 * Run a loop's body once per item of `items`, in order: what `loop/each` does
 * over the list it reads, and `loop/repeat` over the repetition numbers.
 */
export const loopOverItems = (input: {
  readonly action: Readonly<Record<string, unknown>>
  readonly app: Parameters<ActionHandler>[1]
  readonly automation: Parameters<ActionHandler>[2]
  readonly runContext: ActionRunContext
  readonly items: readonly unknown[]
  /** Run every item, past `maxIterations`: a repeat's count is its own bound. */
  readonly everyItem?: boolean
}): Effect.Effect<ActionOutcome> =>
  Effect.gen(function* () {
    const { action, app, automation, runContext, items } = input
    if (runContext.runNestedStep === undefined) return ok({ results: [], iterations: 0 })
    const runNested = runContext.runNestedStep
    const props = authoredActionProps(runContext)
    // The loop body is the configuration as written, filled in once per item —
    // except a loop or a path in it, which fills in its own body as it runs.
    // A loop whose props a step handed over (final) runs them as given.
    const fill: FillProps =
      runContext.propsFinal === true
        ? finalNestedActionProps
        : (nested, item) => fillNestedActionProps(nested, item, buildRunContextView(item))
    const actions = asActionList(props['actions'])
    const bound = input.everyItem === true ? items.length : maxIterationsOf(props)
    const continueOnItemError = props['continueOnItemError'] === true
    const from = resumeFrom(action, runContext, items)
    if (typeof from === 'string')
      return { status: 'failure' as const, error: from, cancelRun: from }
    return yield* Effect.tryPromise({
      // A per-item rejection is now caught inside the sequence, so this catch
      // only fires for a defect in the iteration machinery itself.
      try: () =>
        runAllIterations({
          items,
          limit: Math.min(items.length, bound),
          actions,
          runContext,
          runNested,
          fill,
          continueOnItemError,
          shownToStarter: isShownToStarter(automation),
          mask: (text) => maskSecretText(text, app, runContext.env ?? {}),
          name: String(action['name'] ?? ''),
          ...(from === undefined ? {} : { from }),
        }),
      catch: (cause) =>
        new LoopIterationError({
          message: cause instanceof Error ? cause.message : String(cause),
          cause,
        }),
    }).pipe(
      Effect.match({
        onSuccess: (tally) => loopOutcome(tally, continueOnItemError),
        onFailure: (error) => fail(error.message),
      })
    )
  }).pipe(Effect.withSpan('automations.loop-over-items'))
