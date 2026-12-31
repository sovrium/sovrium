/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Steps as DATA, and the one runner that executes them (SC5).
 *
 * Both orchestrators — `check-quality.ts` and `check-drift.ts` — are a list of
 * named units of work plus a policy for running them. A list written as control
 * flow cannot be iterated, so it cannot be counted, filtered or timed.
 *
 * The piece that matters is **a per-step timeout that names the step it fired
 * on**: without one, a wedged step hangs the whole gate with nothing naming the
 * culprit. An orchestrator-level budget tells you the run was too
 * slow; a per-step one tells you which step to look at, which is the entire
 * diagnostic value.
 *
 * A step owns its own deadline because only the step knows what "too long"
 * means for it: the drift checks are seconds, ESLint is minutes, and the E2E
 * budget is computed from the size of the selection.
 */

import * as Cause from 'effect/Cause'
import * as Duration from 'effect/Duration'
import * as Effect from 'effect/Effect'
import * as Exit from 'effect/Exit'
import * as Result from 'effect/Result'
import {
  formatDuration,
  printJournal,
  printJournalError,
} from '@/infrastructure/logging/cli-output'
import { tagOf } from '../tool-output'
import { timeoutAwakeOrElse } from './awake-deadline'

/**
 * One named unit of work in an orchestrator.
 *
 * `A` is whatever the orchestrator's summary is built from — `CheckResult` for
 * `check-quality.ts`, `DriftOutcome` for `check-drift.ts`. The runner never
 * inspects it except through the callbacks in {@link StepRunOptions}.
 */
export interface Step<A, E = never, R = never> {
  readonly name: string
  /** CLI flag that skips this step; `undefined` = unskippable. */
  readonly skipFlag?: string
  /**
   * True ONLY for steps that mutate the working tree. A mutating step never
   * runs concurrently with anything else.
   */
  readonly mutating?: boolean
  /** This step's own deadline. */
  readonly timeout: Duration.Duration
  /**
   * Re-reads the deadline when `timeout` expires; a longer answer replaces it.
   * For load-stretched budgets only — see `timeoutAwakeOrElse` for why the
   * start-of-step reading under-counts, and why this may only ever GROW.
   */
  readonly rearm?: () => Duration.Duration
  readonly run: Effect.Effect<A, E, R>
}

/** Why a step produced no value. */
export type StepFailure =
  | { readonly kind: 'timeout'; readonly timeoutMs: number; readonly detail: string }
  | { readonly kind: 'error'; readonly detail: string }
  | { readonly kind: 'defect'; readonly detail: string }

/**
 * What running one step produced.
 *
 * `value` and `failure` are exclusive: exactly one is defined. A step that
 * RETURNED a value carrying a bad verdict (a drift check reporting drift) is a
 * success here — the runner distinguishes "the step ran" from "the step was
 * happy", and only the orchestrator knows the second.
 */
export interface StepOutcome<A> {
  readonly name: string
  readonly durationMs: number
  readonly value: A | undefined
  readonly failure: StepFailure | undefined
  /** True when the step did not run because its skip flag was passed. */
  readonly skipped: boolean
}

/** One journal line: a verdict and the sentence that carries it. */
export interface JournalLine {
  readonly ok: boolean
  readonly text: string
}

export interface StepRunOptions<A> {
  /** Flags that disable a step, matched against {@link Step.skipFlag}. */
  readonly skip?: ReadonlySet<string>
  /**
   * What a skipped step contributes to the results.
   *
   * Returning a value records it (`check-quality.ts`, whose closing summary
   * lists every gate including the skipped ones); returning `undefined` drops
   * it entirely (`check-drift.ts`, which reports only what ran).
   */
  readonly onSkipped?: (step: { readonly name: string; readonly skipFlag: string }) => A | undefined
  /** Stream one journal line per step as it settles (T39-T42). */
  readonly journal?: boolean
  /**
   * Render the journal line for a step that produced a value.
   *
   * Defaults to `✓ Passed in <duration>`. `check-drift.ts` overrides it because
   * a check that RAN and FOUND DRIFT is not a passed step, and the word for
   * that is its own. Returning `undefined` emits NOTHING, which is what
   * `check-quality.ts` needs: its gates already journal their own verdicts, and
   * a second line per gate would double the transcript. A step that timed out
   * or threw is still reported, because in that case nothing else can be.
   */
  readonly onValue?: (value: A, durationMs: number) => JournalLine | undefined
  /** Maximum steps in flight at once (default 1, i.e. sequential). */
  readonly concurrency?: number
  /** Stop after the first step that fails (default false). */
  readonly failFast?: boolean
  /**
   * Whether a PRODUCED value counts as a failure for `failFast`. A step that
   * timed out or threw always counts.
   */
  readonly isFailure?: (value: A) => boolean
}

/** Render a failure for the journal and for the orchestrator's report. */
export const describeStepFailure = (failure: StepFailure): string =>
  failure.kind === 'timeout'
    ? `timed out after ${formatDuration(failure.timeoutMs)}`
    : failure.detail

/**
 * How a step ended, as a VALUE rather than as a failure channel.
 *
 * The deadline is expressed by mapping the step's success into `value` and the
 * timeout branch into `timeout`, so both arrive through `Exit.isSuccess`. The
 * alternative — failing with a sentinel and digging it back out of the
 * `Cause` — needs the sentinel to be distinguishable from the step's own `E`,
 * which is an unconstrained type parameter here and therefore cannot be.
 */
type Settled<A> =
  | { readonly tag: 'value'; readonly value: A }
  | { readonly tag: 'timeout'; readonly timeoutMs: number }

/**
 * Render a failure value for a human.
 *
 * `Cause.pretty` is NOT enough on its own, and the gap is the common case:
 * a `Data.TaggedError` carries its detail as payload FIELDS and usually has no
 * `message`, so `pretty` renders it as `ProbeFailure:` — the tag, a colon, and
 * nothing. Every typed failure in `scripts/` is a `Data.TaggedError`, so left
 * alone this would strip the reason out of every step failure the orchestrators
 * report. The payload is appended explicitly for exactly that reason.
 */
const describeError = (error: unknown): string => {
  if (!(error instanceof Error)) return String(error)
  const base = error.stack ?? `${error.name}: ${error.message}`
  const payload = Object.entries(error).filter(
    ([key]) => key !== 'stack' && key !== 'message' && key !== 'name'
  )
  if (payload.length === 0) return base
  try {
    return `${base}\n  ${JSON.stringify(Object.fromEntries(payload))}`
  } catch {
    // A payload holding something non-serialisable (a circular object, a
    // function) must not turn a reportable failure into an unreportable one.
    return base
  }
}

const failureFromCause = <E>(cause: Cause.Cause<E>): StepFailure => {
  const defect = Cause.findDefect(cause)
  if (Result.isSuccess(defect)) {
    return { kind: 'defect', detail: describeError(defect.success) }
  }
  const error = Cause.findError(cause)
  return {
    kind: 'error',
    detail: Result.isSuccess(error) ? describeError(error.success) : Cause.pretty(cause),
  }
}

/**
 * Run ONE step under its own deadline, converting every way it can end —
 * value, typed failure, defect, timeout — into a {@link StepOutcome}.
 *
 * Never fails. An orchestrator that can be knocked over by one of its own
 * steps cannot report on the rest of them.
 */
export const runStep = <A, E, R>(
  step: Step<A, E, R>,
  options: StepRunOptions<A> = {}
): Effect.Effect<StepOutcome<A>, never, R> =>
  Effect.gen(function* () {
    const [elapsed, exit] = yield* Effect.timed(
      Effect.exit(
        // Awake time, not wall time: a host that sleeps under a step must not
        // spend its budget (see `awake-deadline.ts` for the 2.8m-after-15s run).
        timeoutAwakeOrElse(
          Effect.map(step.run, (value): Settled<A> => ({ tag: 'value', value })),
          {
            duration: step.timeout,
            rearm: step.rearm,
            orElse: (expired): Effect.Effect<Settled<A>> =>
              Effect.succeed({ tag: 'timeout', timeoutMs: Duration.toMillis(expired) }),
          }
        )
      )
    )

    // Rounded: `Duration.toMillis` returns a float, and `formatDuration`
    // renders one verbatim — `Passed in 995.687125ms` where the hand-rolled
    // `Date.now()` arithmetic this replaced printed `996ms`.
    const durationMs = Math.round(Duration.toMillis(elapsed))

    const settled: StepOutcome<A> = Exit.isSuccess(exit)
      ? exit.value.tag === 'value'
        ? {
            name: step.name,
            durationMs,
            value: exit.value.value,
            failure: undefined,
            skipped: false,
          }
        : {
            name: step.name,
            durationMs,
            value: undefined,
            failure: {
              kind: 'timeout',
              timeoutMs: exit.value.timeoutMs,
              detail: `timed out after ${formatDuration(exit.value.timeoutMs)}`,
            },
            skipped: false,
          }
      : {
          name: step.name,
          durationMs,
          value: undefined,
          failure: failureFromCause(exit.cause),
          skipped: false,
        }

    if (options.journal === true) {
      emitJournal(settled, options)
    }

    return settled
  })

const emitJournal = <A>(outcome: StepOutcome<A>, options: StepRunOptions<A>): void => {
  const tag = tagOf(outcome.name)
  if (outcome.failure !== undefined) {
    printJournalError(
      tag,
      `${describeStepFailure(outcome.failure)} (${formatDuration(outcome.durationMs)}).`
    )
    return
  }
  if (outcome.value === undefined) return
  const line =
    options.onValue === undefined
      ? { ok: true, text: `Passed in ${formatDuration(outcome.durationMs)}` }
      : options.onValue(outcome.value, outcome.durationMs)
  if (line === undefined) return
  if (line.ok) {
    printJournal(tag, line.text)
  } else {
    printJournalError(tag, line.text)
  }
}

/** A step counts as failed when it produced no value, or produced a bad one. */
export const stepFailed = <A>(outcome: StepOutcome<A>, options: StepRunOptions<A>): boolean =>
  outcome.failure !== undefined ||
  (outcome.value !== undefined && options.isFailure?.(outcome.value) === true)

const skipOutcome = <A>(
  step: { readonly name: string; readonly skipFlag: string },
  options: StepRunOptions<A>
): StepOutcome<A> | undefined => {
  const { skipFlag } = step
  const value = options.onSkipped?.({ name: step.name, skipFlag })
  if (value === undefined) return undefined
  if (options.journal === true) {
    printJournal(tagOf(step.name), `${step.name} skipped — ${skipFlag}.`)
  }
  return { name: step.name, durationMs: 0, value, failure: undefined, skipped: true }
}

/**
 * Run a list of steps.
 *
 * Two policies, chosen by the options rather than by having two runners:
 *
 *   - **Fail-fast, sequential** (`failFast: true`) — `check-quality.ts`. Later
 *     gates are meaningless once an earlier one is red, and a pipeline that
 *     keeps going wastes minutes proving it.
 *   - **Bounded-concurrent, aggregate** (`concurrency: N`) — `check-drift.ts`.
 *     Every gate's verdict is wanted on every run; forty of them report all
 *     their drift at once instead of one per push.
 *
 * A `mutating` step ALWAYS runs alone, after everything else has settled, in
 * declaration order. `check-drift.ts`'s generated-assets check transiently
 * rewrites committed `src/` files under a save→restore cycle, and a concurrent
 * reader would see the transient state.
 */
export const runSteps = <A, E, R>(
  steps: readonly Step<A, E, R>[],
  options: StepRunOptions<A> = {}
): Effect.Effect<readonly StepOutcome<A>[], never, R> =>
  Effect.gen(function* () {
    const skip = options.skip ?? new Set<string>()
    const results: StepOutcome<A>[] = []
    const active: Step<A, E, R>[] = []

    for (const step of steps) {
      if (step.skipFlag !== undefined && skip.has(step.skipFlag)) {
        const skipped = skipOutcome({ name: step.name, skipFlag: step.skipFlag }, options)
        if (skipped !== undefined) results.push(skipped)
        continue
      }
      active.push(step)
    }

    const pureRead = active.filter((s) => s.mutating !== true)
    const mutating = active.filter((s) => s.mutating === true)

    if (options.failFast === true) {
      for (const step of pureRead) {
        const outcome = yield* runStep(step, options)
        results.push(outcome)
        if (stepFailed(outcome, options)) return results
      }
    } else {
      const concurrency = Math.max(1, options.concurrency ?? 1)
      const concurrent = yield* Effect.forEach(pureRead, (step) => runStep(step, options), {
        concurrency,
      })
      results.push(...concurrent)
    }

    for (const step of mutating) {
      const outcome = yield* runStep(step, options)
      results.push(outcome)
      if (options.failFast === true && stepFailed(outcome, options)) return results
    }

    return results
  })
