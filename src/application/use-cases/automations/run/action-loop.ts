/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The action loop of one admitted run, under the run timeout.
 *
 * Extracted from `run-automation.ts`, which keeps the lifecycle around it
 * (admission, finalisation, failure fan-out).
 */

import { Clock, Duration, Effect, Ref } from 'effect'
import { ProcessEnv } from '@/application/ports/services/process-env'
import { AnnouncedAsBursts } from '@/application/ports/services/record-change-feed'
import { resolveAutomationDefaultTimeoutMs } from '@/domain/models/process-env/automations'
import { jumpTargetOf } from '../action-handlers/flow'
import {
  holdAfterSegment,
  holdBeforeStep,
  holdNotesAfterStep,
  holdOnInterrupt,
  keepAwakeScopeOf,
  type KeepAwakeScope,
} from './keep-awake-hold'
import { settleWriteJournal } from './settle-write-journal'
import { appendPassedOverStep, appendSkippedStep } from './skipped-step'
import { mayStartNextStep } from './step-cancellation'
import { executeStep } from './step-executor'
import {
  EMPTY_RUN_ACCUMULATOR,
  isTerminalFailureStatus,
  type ExecutedStep,
  type RunAccumulator,
  type StepContext,
  type AutomationInvoker,
  type StepRequirements,
} from './types'
import { startsFromUnkept } from './unkept-values'
import type { App } from '@/domain/models/app'

/**
 * Resolve the per-run timeout: the automation's own `timeout`, else the
 * operator default (`SOVRIUM_AUTOMATION_DEFAULT_TIMEOUT_MS`, 15 minutes when
 * unset). The schema gates `timeout` to 1_000 – 3_600_000 ms and the boot gates
 * the variable to the same range, so every run is bounded.
 */
export const resolveRunTimeoutMs = (
  automation: NonNullable<App['automations']>[number],
  processEnv: Readonly<Record<string, string | undefined>>
): number => {
  const raw = (automation as { readonly timeout?: number }).timeout
  return typeof raw === 'number' && Number.isFinite(raw) && raw > 0
    ? raw
    : resolveAutomationDefaultTimeoutMs(processEnv)
}

/**
 * The position a step just run sends the loop back to: the earlier step a
 * `flow/goto` it recorded jumped to, or `undefined` to go on. Only the step
 * this dispatch recorded counts, never an output left from an earlier pass.
 */
const jumpedTo = (
  rawActions: readonly Record<string, unknown>[],
  position: number,
  before: RunAccumulator,
  after: RunAccumulator
): number | undefined => {
  const recorded = after.steps.length > before.steps.length ? after.steps.at(-1) : undefined
  const rawAction = rawActions[position]
  if (rawAction === undefined || recorded?.status !== 'success') return undefined
  const target = jumpTargetOf(rawAction, recorded.output)
  if (target === undefined) return undefined
  const index = rawActions.findIndex((action) => action['name'] === target)
  return index >= 0 && index < position ? index : undefined
}

/**
 * A `flow/goto` that failed because its jumps are spent ends the run there:
 * the steps after it never ran, in no pass, so none is recorded `skipped`.
 */
const spentJumpHalts = (
  rawAction: Readonly<Record<string, unknown>>,
  before: RunAccumulator,
  after: RunAccumulator
): RunAccumulator => {
  const recorded = after.steps.length > before.steps.length ? after.steps.at(-1) : undefined
  const isGoto = rawAction['type'] === 'flow' && rawAction['operator'] === 'goto'
  return isGoto && recorded?.status === 'failure' ? { ...after, halted: true } : after
}

/** How far the action loop got: the accumulator and how many actions it has settled. */
interface LoopProgress {
  readonly acc: RunAccumulator
  readonly settled: number
}

/**
 * The accumulator of a run stopped by its timeout: every step that settled
 * before the timeout, then a `'skipped'` record for the action that was still
 * running and for every action after it — unless the run had already halted
 * (`filter`, `automation:return`), whose later actions leave no record.
 */
const timedOutAccumulator = (
  progress: LoopProgress,
  rawActions: readonly Record<string, unknown>[],
  timeoutMs: number
): RunAccumulator => {
  const base: RunAccumulator = {
    ...progress.acc,
    runStatus: 'timed-out',
    runError: `automation run exceeded timeout of ${String(timeoutMs)}ms`,
  }
  if (progress.acc.halted) return base
  return rawActions.slice(progress.settled).reduce(appendSkippedStep, base)
}

/** What the cursor loop of one run reads at every step. */
interface CursorLoop {
  readonly rawActions: readonly Record<string, unknown>[]
  readonly ctx: StepContext
  readonly skipActionNames: ReadonlySet<string>
  readonly automationInvoker: (ctx: StepContext, stepIndex: number) => AutomationInvoker
  readonly progress: Ref.Ref<LoopProgress>
  /** The segment's `computer/keepAwake` hold (`keep-awake-hold.ts`). */
  readonly keepAwake: KeepAwakeScope
  /** Where the caller reads the steps settled so far: a run closed while it runs keeps them. */
  readonly stepsSoFar?: Ref.Ref<readonly ExecutedStep[]> | undefined
}

/** Where the cursor stands: the accumulator, the action about to run, and whether a jump happened. */
interface Cursor {
  readonly acc: RunAccumulator
  readonly position: number
  readonly jumped: boolean
}

/** A run stopped before its next step: the step is skipped, and so is every one after it. */
const stoppedBeforeStep = (
  acc: RunAccumulator,
  rawAction: Readonly<Record<string, unknown>>
): RunAccumulator => ({
  ...appendSkippedStep(acc, rawAction),
  runStatus: 'cancelled',
  runError: acc.runError ?? 'Run cancelled',
})

/** Run, skip or pass over the action at the cursor (see `runActionsWithTimeout`). */
const stepAt = (loop: CursorLoop, cursor: Cursor, rawAction: Readonly<Record<string, unknown>>) => {
  const { acc } = cursor
  if (acc.halted) return Effect.succeed(acc)
  if (isTerminalFailureStatus(acc.runStatus))
    return Effect.succeed(appendSkippedStep(acc, rawAction))
  if (!cursor.jumped && loop.skipActionNames.has(String(rawAction['name'] ?? ''))) {
    return Effect.succeed(appendPassedOverStep(acc, rawAction))
  }
  const ctx = { ...loop.ctx, stepPosition: cursor.position }
  return Effect.flatMap(mayStartNextStep(ctx.automation.runId), (mayStart) =>
    mayStart
      ? holdBeforeStep(ctx, rawAction, loop.keepAwake).pipe(
          Effect.andThen(executeStep(acc, rawAction, ctx, loop.automationInvoker)),
          Effect.flatMap((next) => holdNotesAfterStep(ctx, next, loop.keepAwake))
        )
      : Effect.succeed(stoppedBeforeStep(acc, rawAction))
  )
}

/** Run the actions from the cursor on, following every jump back a `flow/goto` makes. */
const runFrom = (
  loop: CursorLoop,
  cursor: Cursor
): Effect.Effect<RunAccumulator, never, StepRequirements> =>
  Effect.suspend(() => {
    const { acc, position } = cursor
    const rawAction = loop.rawActions[position]
    if (rawAction === undefined) return Effect.succeed(acc)
    return stepAt(loop, cursor, rawAction).pipe(
      Effect.tap((next) => Ref.set(loop.progress, { acc: next, settled: position + 1 })),
      Effect.tap((next) =>
        loop.stepsSoFar === undefined ? Effect.void : Ref.set(loop.stepsSoFar, next.steps)
      ),
      Effect.flatMap((next) => {
        const back = jumpedTo(loop.rawActions, position, acc, next)
        return back === undefined
          ? runFrom(loop, {
              acc: spentJumpHalts(rawAction, acc, next),
              position: position + 1,
              jumped: cursor.jumped,
            })
          : runFrom(loop, { acc: next, position: back, jumped: true })
      })
    )
  })

/**
 * Run the action-reduce loop under the run timeout (see
 * {@link resolveRunTimeoutMs}; every run has one). When the loop exceeds it,
 * the action in flight is interrupted and the run ends `'timed-out'` with an
 * explanatory `runError`.
 *
 * The steps that settled BEFORE the timeout are kept: each step writes its
 * accumulator into a `Ref` as it settles, and the timeout path reads it back,
 * so the run's trace shows what actually ran — then a `'skipped'` record for
 * the interrupted action and every one after it. `Effect.timeoutOrElse`
 * discards the loop's own value on timeout, which is why the progress lives
 * outside it.
 */
export const runActionsWithTimeout = (
  rawActions: readonly Record<string, unknown>[],
  ctx: StepContext,
  options: {
    readonly timeoutMs: number
    readonly skipActionNames: ReadonlySet<string>
    /** Outputs a resumed run starts with — see `ExecuteAutomationRunInput.seedOutputs`. */
    readonly seedOutputs?: Readonly<Record<string, Record<string, unknown>>>
    /**
     * The position the loop starts at: a resumed segment passes the whole
     * sequence and starts past its pause, so a `flow/goto` after the pause can
     * still jump back to a step before it.
     */
    readonly startAt?: number
    /** The `automation:call` invoker; passed in because it closes over the run loop itself. */
    readonly automationInvoker: (ctx: StepContext, stepIndex: number) => AutomationInvoker
    /** Told the steps settled so far, after each one (`defect-finaliser.ts` reads them). */
    readonly stepsSoFar?: Ref.Ref<readonly ExecutedStep[]>
  }
): Effect.Effect<RunAccumulator, never, StepRequirements> =>
  Effect.gen(function* () {
    const { timeoutMs, skipActionNames, automationInvoker } = options
    const initial: RunAccumulator =
      options.seedOutputs === undefined
        ? EMPTY_RUN_ACCUMULATOR
        : { ...EMPTY_RUN_ACCUMULATOR, actions: options.seedOutputs }
    const startAt = options.startAt ?? 0
    const keepAwake = keepAwakeScopeOf(rawActions, options.seedOutputs)
    const progress = yield* Ref.make<LoopProgress>({ acc: initial, settled: startAt })
    // The instant this segment's timeout falls: a step never waits past it.
    const runDeadlineAt = (yield* Clock.currentTimeMillis) + timeoutMs
    // The reduce produces a final accumulator. Three short-circuit cases append
    // a `'skipped'` step record for the action WITHOUT executing it:
    //
    //  1. `acc.halted` — a `filter` or `automation:return` action requested
    //     early-exit. Filtered actions intentionally omit subsequent steps
    //     from `steps[]` (no record). `'return'` early-exits AS IF the
    //     automation completed normally; subsequent actions are skipped from
    //     the run history (no record).
    //  2. `acc.runStatus` is a terminal failure
    //     requires every post-failure action to be recorded with status
    //     `'skipped'` so callers can audit what was intentionally not run.
    //     `'completed-with-errors'` is NOT a terminal failure — its defining
    //     property is that subsequent actions DO continue.
    //  3. The action's `name` is in `skipActionNames` — set by a replay (the
    //     steps before the one that failed) or an approval resume (the steps
    //     up to the approval) so a resumed run does not re-execute steps that
    //     already fired. Preserves the side-effects-once-only guarantee; what
    //     those steps produced reaches later steps through `seedOutputs`.
    //
    //  A `flow/goto` that jumped sends the cursor back to the step it names
    //  (`jumpedTo`); from then on `skipActionNames` no longer applies, since
    //  the steps it skipped are run again on purpose.
    const loop = runFrom(
      {
        ...{ rawActions, skipActionNames, automationInvoker },
        ctx: { ...ctx, runDeadlineAt, holdsUnkept: startsFromUnkept(ctx, options.seedOutputs) },
        ...{ progress, stepsSoFar: options.stepsSoFar },
        keepAwake,
      },
      { acc: initial, position: startAt, jumped: false }
    )
    // EFFECT 4: see `overview-block-timeout.ts` — `timeoutTo` -> `timeoutOrElse`
    // with an Effect fallback; `onSuccess` was the identity.
    const ended = yield* Effect.timeoutOrElse(loop, {
      duration: Duration.millis(timeoutMs),
      orElse: () =>
        Ref.get(progress).pipe(
          Effect.map((current) => timedOutAccumulator(current, rawActions, timeoutMs))
        ),
    })
    // A `computer/keepAwake` hold: released until the run resumes, or for good.
    const settled = yield* holdAfterSegment(ctx, ended, keepAwake)
    // With `onFailure: rollback`: a failed, timed-out or exhausted run's writes are undone.
    return yield* settleWriteJournal(ctx, settled)
  }).pipe(
    // Interrupted or dead (a defect in a step): the hold goes with the segment, never left to its cap.
    Effect.onError(() => holdOnInterrupt(ctx, keepAwakeScopeOf(rawActions, options.seedOutputs))),
    // The run's environment, the secret store's values included, is what every step reads.
    Effect.provideService(ProcessEnv, ctx.processEnv),
    // Its record writes reach open pages merged with the other runs' of the moment.
    Effect.provideService(AnnouncedAsBursts, true),
    Effect.withSpan('automations.run-actions-with-timeout')
  )
