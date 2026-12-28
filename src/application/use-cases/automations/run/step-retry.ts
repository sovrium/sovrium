/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Single-step dispatch for the automation run loop.
 *
 * Extracted from `run-automation.ts` (P1.2 decomposition). Owns: per-step
 * prop resolution, the action-template / native-action sandbox invokers,
 * the per-action retry + timeout machinery, and the pure folds that merge
 * an action's outcome into the run accumulator.
 *
 * The `automation:call` invoker is supplied by the orchestrator as a
 * parameter (`buildAutomationInvoker`) so this module need not import
 * `run-automation.ts` — that would form an import cycle.
 */

import { Clock, Data, Duration, Effect, Ref, Schedule } from 'effect'
import { ProcessEnv } from '@/application/ports/services/process-env'
import { announceRecordWrites } from '@/application/use-cases/tables/record-change-announcement'
import { InjectedFaultError } from '@/domain/errors/injected-fault-error'
import { readSovriumDevRetryDelay } from '@/domain/models/process-env/dev-retry-delay'
import {
  isActionFaultInjected,
  SOVRIUM_FAULT_INJECTION_DETAIL_VAR,
} from '@/domain/models/process-env/fault-injection'
import { type ActionHandler, type ActionOutcome } from '../action-handlers'
import { actionAttributes } from '../action-handlers/shared'
import { tallyStepFileInputs } from '../action-handlers/step-file-inputs'
import { attemptClientErrorsOf } from './client-error'
import { maskSecretText } from './redacted-text'
import { isTransientFailure, requestedRetryDelayMs } from './retry-classification'
import { decideStepRetry, resolveRetryForAction, type RetryWaitPolicy } from './retry-schedule'
import { clientErrorOf } from './step-record'
import { type ResolvedRetryConfig, type StepContext, type StepRequirements } from './types'
import { undoRunWrites } from './undo-run-writes'
import type { TableRepository } from '@/application/ports/repositories/tables/table-repository'
import type { OrganizationBoundary } from '@/application/ports/services/organization-boundary'
import type { App } from '@/domain/models/app'

/**
 * One action's dispatch under its timeout and retry policy, and the attempt
 * records the run keeps of each try.
 */

/**
 * Resolve the per-action timeout (top-level `action.timeout`) to a positive
 * millisecond value, or undefined when no timeout applies. The schema gates
 * the range (1_000 – 900_000) at decode time so we trust the value here.
 */
const resolveActionTimeoutMs = (action: Readonly<Record<string, unknown>>): number | undefined => {
  const raw = action['timeout']
  return typeof raw === 'number' && Number.isFinite(raw) && raw > 0 ? raw : undefined
}

/**
 * Wrap a handler invocation with a per-action timeout. On timeout the
 * wrapper resolves with a synthetic `{ status: 'failure', error: ... }`
 * outcome so the run loop can record the step's failure (and honour
 * `continueOnError` / retry) instead of letting the underlying handler
 * wedge the entire run.
 *
 * When no timeout is configured the original invocation is returned
 * unchanged — no extra fiber scheduling cost.
 */
const withActionTimeout = (
  invocation: Effect.Effect<ActionOutcome, never, StepRequirements>,
  timeoutMs: number | undefined,
  action: Readonly<Record<string, unknown>>
): Effect.Effect<ActionOutcome, never, StepRequirements> => {
  if (timeoutMs === undefined) return invocation
  const stepName = String(action['name'] ?? 'action')
  // EFFECT 4: see `overview-block-timeout.ts` — `timeoutTo` -> `timeoutOrElse`
  // with an Effect fallback; `onSuccess` was the identity.
  return Effect.timeoutOrElse(invocation, {
    duration: Duration.millis(timeoutMs),
    orElse: (): Effect.Effect<ActionOutcome> =>
      Effect.succeed({
        status: 'failure',
        error: `action '${stepName}' timed out after ${String(timeoutMs)}ms`,
      }),
  })
}

/**
 * A single attempt record captured by {@link dispatchWithRetry}. Surfaced on
 * the action's outcome `output.attempts` so the runs-by-name endpoint can
 * expose per-attempt history at `run.attempts[]` for retry-exhaustion specs.
 */
interface AttemptRecord {
  readonly attemptNumber: number
  readonly timestamp: string
  readonly error?: string
}

/** One settled attempt: its record, and the error its run's starter is shown when that differs. */
interface SettledAttempt {
  readonly record: AttemptRecord
  readonly clientError?: string
}

/** Everything {@link dispatchWithRetry} knows once the retry loop has settled. */
interface RetryOutcome {
  readonly outcome: ActionOutcome
  readonly attempts: ReadonlyArray<SettledAttempt>
}

const buildAttemptRecord = (outcome: ActionOutcome, attemptNumber: number): AttemptRecord => ({
  attemptNumber,
  timestamp: new Date().toISOString(),
  ...(outcome.error !== undefined ? { error: outcome.error } : {}),
})

/**
 * Project the settled retry state into the augmented outcome surfaced to
 * the run loop. Carries `attempts`, `retryCount`, and (on final failure
 * with `maxAttempts > 1`) the `exhausted: true` marker that lets the run
 * loop set `runStatus: 'exhausted'` instead of `'failure'`.
 *
 * `retryCount` counts RETRIES, not attempts — one fewer than the number of
 * recorded attempts — so `maxAttempts: 2` reports `retryCount: 1`, which is
 * what the failure-handler fan-out reads as `trigger.data.attempt`. What each
 * attempt shows its run's starter rides beside `output`, never in it. An
 * attempt's error is masked here (`mask`), as `output` is answered as it is.
 */
const projectRetryResult = (
  result: RetryOutcome,
  retry: ResolvedRetryConfig,
  mask: (text: string) => string
): ActionOutcome => {
  const attempts = result.attempts.map(({ record }) =>
    record.error === undefined ? record : { ...record, error: mask(record.error) }
  )
  const shown = attemptClientErrorsOf(result.attempts)
  if (result.outcome.status !== 'failure') {
    return { ...result.outcome, ...shown, output: { ...(result.outcome.output ?? {}), attempts } }
  }
  // Exhausted means the budget was SPENT. A failure the loop declined to retry
  // (a non-transient 4xx, or a Retry-After that would end past the run's deadline)
  // ends the run as an ordinary failure instead.
  const isExhausted = retry.maxAttempts > 1 && attempts.length >= retry.maxAttempts
  return {
    ...result.outcome,
    ...shown,
    output: {
      ...(result.outcome.output ?? {}),
      retryCount: Math.max(0, attempts.length - 1),
      attempts,
      ...(isExhausted ? { exhausted: true } : {}),
    },
  }
}

/** A failed attempt the loop tries again, after `delayMs`. */
class StepRetryWait extends Data.TaggedError('StepRetryWait')<{
  readonly outcome: ActionOutcome
  readonly delayMs: number
}> {}

/** What the retry loop needs besides the policy: how waits are drawn, and the run's deadline. */
interface RetryPlan {
  readonly retry: ResolvedRetryConfig
  readonly policy: RetryWaitPolicy
  readonly deadlineAt: number | undefined
}

/**
 * Decide what one settled attempt means to the retry loop.
 *
 * A failure goes into the error channel — the one `Effect.retry` retries —
 * only when another attempt could succeed ({@link isTransientFailure}) and
 * {@link decideStepRetry} grants one: it carries the wait before that attempt,
 * the jittered curve's or, for a `429` or `503` naming a `Retry-After`, exactly
 * that (never both). Anything else is handed back as a value, which ends the
 * loop at once: a success, a failure no retry can turn, the last attempt, or a
 * `Retry-After` that would end past the run's deadline.
 */
const settleAttempt = (
  outcome: ActionOutcome,
  attemptNumber: number,
  plan: RetryPlan
): Effect.Effect<ActionOutcome, StepRetryWait> =>
  Effect.gen(function* () {
    if (outcome.status !== 'failure' || !isTransientFailure(outcome)) return outcome
    const now = yield* Clock.currentTimeMillis
    const decision = decideStepRetry({
      attempt: attemptNumber,
      maxAttempts: plan.retry.maxAttempts,
      retryAfterMs: requestedRetryDelayMs(outcome, now),
      now,
      deadlineAt: plan.deadlineAt,
      policy: plan.policy,
    })
    if (decision._tag === 'Stop') return outcome
    return yield* new StepRetryWait({ outcome, delayMs: decision.delayMs })
  })

/**
 * The plan of one step's retries: `SOVRIUM_DEV_RETRY_DELAY=max` waits every
 * bound whole on a development server; a deployed instance always jitters.
 */
const retryPlanOf = (
  retry: ResolvedRetryConfig,
  env: Readonly<Record<string, string | undefined>>,
  deadlineAt: number | undefined
): RetryPlan => ({
  retry,
  policy: { mode: readSovriumDevRetryDelay(env), random: Math.random },
  deadlineAt,
})

/**
 * The wait between two attempts: the one the failed attempt decided, and
 * nothing else. How many attempts a step makes is the attempt's own decision,
 * so the schedule itself never stops.
 */
const everyRetry: Schedule.Schedule<number, StepRetryWait> = Schedule.forever

const afterDecidedWait = Schedule.addDelay(everyRetry, ({ input }) =>
  Effect.succeed(Duration.millis(input.delayMs))
)

/**
 * Run the handler under the action's retry policy, recording one
 * {@link AttemptRecord} per invocation.
 *
 * An action handler reports failure as a VALUE (`outcome.status === 'failure'`)
 * on an effect whose error channel is `never`, so there is nothing for
 * `Effect.retry` to retry until we lift that value into the error channel —
 * which is what {@link settleAttempt} does, carrying the failing outcome and
 * the wait it decided. The schedule never gives up on its own, so the trailing
 * `Effect.catch` only satisfies the type: the outcome is never lost.
 *
 * The attempt log lives in a `Ref` because `Effect.retry` gives the caller no
 * per-attempt hook; reading it back also yields the attempt NUMBER to pass into
 * the next invocation, which the code action surfaces as `context.run.attempt`.
 */
const runWithRetrySchedule = (
  plan: RetryPlan,
  automation: StepContext['automation'],
  invoke: (attempt: number) => Effect.Effect<ActionOutcome, never, StepRequirements>
): Effect.Effect<RetryOutcome, never, StepRequirements> =>
  Effect.gen(function* () {
    const log = yield* Ref.make<ReadonlyArray<SettledAttempt>>([])
    const attempt = Ref.get(log).pipe(
      Effect.flatMap((prior) => invoke(prior.length + 1)),
      Effect.tap((outcome) =>
        Ref.update(log, (prior) => [
          ...prior,
          {
            record: buildAttemptRecord(outcome, prior.length + 1),
            ...clientErrorOf(outcome, { automation }),
          },
        ])
      ),
      Effect.flatMap((outcome) =>
        Ref.get(log).pipe(Effect.flatMap((prior) => settleAttempt(outcome, prior.length, plan)))
      )
    )
    const outcome = yield* Effect.retry(attempt, afterDecidedWait).pipe(
      Effect.catch((waiting) => Effect.succeed(waiting.outcome))
    )
    return { outcome, attempts: yield* Ref.get(log) }
  })

/**
 * With `onFailure: rollback`, what each retry attempt does first: undo what
 * the attempt before it wrote. The journal's position before the first attempt
 * is where the step's writes begin. Without a journal or a retry, nothing.
 */
const priorAttemptUndo = (
  runContext: Parameters<ActionHandler>[3],
  retry: ResolvedRetryConfig | undefined,
  app: App
): Effect.Effect<
  (attempt: number) => Effect.Effect<void, never, TableRepository | OrganizationBoundary>
> =>
  Effect.gen(function* () {
    const journal = retry === undefined ? undefined : runContext?.writeJournal
    if (journal === undefined) return () => Effect.void
    const attemptsFrom = yield* journal.position
    return (attempt: number) =>
      attempt <= 1
        ? Effect.void
        : Effect.asVoid(
            undoRunWrites({
              store: journal.store,
              runId: journal.runId,
              app,
              afterSeq: attemptsFrom,
            })
          )
  })

/**
 * The step's retry policy (its own `retry`, else its automation's) and the
 * instant the run's timeout falls, which a `Retry-After` never waits past.
 */
export const retryPolicyOf = (
  rawAction: Readonly<Record<string, unknown>>,
  ctx: StepContext
): {
  readonly retry: ResolvedRetryConfig | undefined
  readonly deadlineAt: number | undefined
} => ({
  retry: resolveRetryForAction(rawAction, ctx.automationRetry),
  deadlineAt: ctx.runDeadlineAt,
})

/**
 * Invoke an action's handler, retrying on failure per the action's resolved
 * retry policy. On a successful attempt the outcome is returned unchanged.
 * On a final failure (all attempts exhausted) the failing outcome is
 * augmented with `output: { ...outcome.output, retryCount }` so callers can
 * observe how many retries were performed. When no retry config applies the
 * handler is invoked exactly once and its outcome returned verbatim.
 */
export const dispatchWithRetry = (input: {
  readonly handler: ActionHandler
  readonly action: Readonly<Record<string, unknown>>
  readonly app: App
  readonly automation: StepContext['automation']
  readonly runContext: Parameters<ActionHandler>[3]
  readonly retry: ResolvedRetryConfig | undefined
  /** When the run's timeout falls (epoch ms); a `Retry-After` ending later is not waited. */
  readonly deadlineAt?: number | undefined
}): Effect.Effect<ActionOutcome, never, StepRequirements> =>
  Effect.gen(function* () {
    const { handler, action, app, automation, runContext, retry } = input
    // The non-production `SOVRIUM_FAULT_INJECTION=action:<automation>` seam:
    // the action dies (a defect, not a failure) exactly as a bug in its handler
    // would, so the run is closed by the defect guard.
    const env = yield* ProcessEnv
    if (isActionFaultInjected(env, automation.name)) {
      return yield* Effect.die(
        new InjectedFaultError({
          value: `action:${automation.name}`,
          command: 'start',
          cwd: process.cwd(),
          detail: env[SOVRIUM_FAULT_INJECTION_DETAIL_VAR],
        })
      )
    }
    const timeoutMs = resolveActionTimeoutMs(action)
    const undoPriorAttempt = yield* priorAttemptUndo(runContext, retry, app)
    // The handler receives a per-attempt runContext so the code action can
    // surface `attempt` via `context.run.attempt`. Other handlers ignore
    // the field — it's optional on `ActionRunContext`.
    const invokeAttempt = (
      attempt: number
    ): Effect.Effect<ActionOutcome, never, StepRequirements> => {
      const contextForAttempt = runContext === undefined ? runContext : { ...runContext, attempt }
      // One announcing scope per attempt: every record the step writes — a
      // loop of a thousand rows included — is announced as ONE write, so the
      // per-write resync threshold counts the step, not each row of it.
      return withActionTimeout(
        announceRecordWrites(app)(
          tallyStepFileInputs(handler(action, app, automation, contextForAttempt))
        ),
        timeoutMs,
        action
      )
    }
    const invoke = (attempt: number): Effect.Effect<ActionOutcome, never, StepRequirements> =>
      Effect.andThen(undoPriorAttempt(attempt), invokeAttempt(attempt))
    if (retry === undefined) return yield* invoke(1)
    const plan = retryPlanOf(retry, env, input.deadlineAt)
    const result = yield* runWithRetrySchedule(plan, automation, invoke)
    // A first-attempt success is returned VERBATIM — no `attempts` key. Only a
    // run that actually retried carries the attempt log, which is what keeps
    // `computeAttemptCount` reporting 1 for ordinary successful runs.
    if (result.outcome.status !== 'failure' && result.attempts.length <= 1) {
      return result.outcome
    }
    return projectRetryResult(result, retry, (text) => maskSecretText(text, app, env))
  }).pipe(
    Effect.withSpan('automations.dispatch-with-retry', {
      attributes: actionAttributes(input.action),
    })
  )
