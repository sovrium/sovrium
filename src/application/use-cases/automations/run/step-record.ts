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

import { UNKEPT_VALUE } from '@/domain/models/app/automations/replaced-values-service'
import { flattenActions } from '@/domain/models/app/automations/step-read-service'
import { type ActionOutcome } from '../action-handlers'
import { CALLER_REFUSAL } from '../action-handlers/record/caller-gate'
import { isShownToStarter } from '../action-handlers/starter-answer'
import { redactSecretsForRunHistory } from '../redact-secrets'
import {
  maskPasswords,
  passwordsOfRun,
  quotedPasswords,
  type HeldPasswords,
} from './account-passwords'
import { readActionIdentity } from './action-identity'
import { redactedReads } from './read-tracker'
import { redactString } from './redacted-text'
import { remaskedStep, withReplacedOf } from './replaced-in-record'
import { maskSecretOutput, maskSecretProps } from './secret-props'
import {
  maskValues,
  runValuesToMask,
  writeOnlyValuesOfStep,
  type RecordedStep,
} from './write-only-values'
import type { ExecutedStep, RunAccumulator, StepContext } from './types'

/**
 * The write-only values the runs this run's chain called have read so far, and
 * those the run that asked for this one in process handed it: its records mask
 * both, as values it read itself.
 */
const calledWriteOnlyValues = (
  ctx: Partial<Pick<StepContext, 'automation'>>
): readonly string[] => [
  ...(ctx.automation?.writeOnly?.called.values() ?? []),
  ...(ctx.automation?.writeOnly?.handed ?? []),
]

/**
 * The step record a run keeps of one action: what it was given and what it
 * answered, with secret values redacted before anything is stored.
 */

export { redactString }

/**
 * Redact env values AND literal connection secrets from a STRUCTURED value
 * (a step's `props` or `output`) before it is persisted. Companion to
 * {@link redactString}, which covers the free-form string channel (`error`);
 * this one walks nested objects and arrays, rewriting every string leaf.
 *
 * Non-string leaves (numbers, booleans, nulls) pass through untouched, so
 * structural markers merged into an outcome — `attempts[].attemptNumber`,
 * `retryCount`, `exhausted` — survive the pass intact.
 */
const redactRecord = (
  value: Readonly<Record<string, unknown>>,
  ctx: StepContext
): Readonly<Record<string, unknown>> =>
  redactSecretsForRunHistory(value, ctx.app.env, ctx.processEnv, ctx.app.connections) as Record<
    string,
    unknown
  >

/**
 * The error a reader who does not read every run is shown instead of the
 * step's own: a write the database refused because another record holds the
 * value reads to the run's starter ({@link isShownToStarter}) as any other
 * refused write, whether or not she may read that record. The operator keeps
 * the write's own failure. Asked of a step's outcome, and of each attempt's
 * under a retry policy (`step-retry.ts`).
 */
export const clientErrorOf = (
  outcome: ActionOutcome,
  ctx: Pick<StepContext, 'automation'>
): { readonly clientError?: string } =>
  outcome.status === 'failure' &&
  outcome.refusedWrite?.unique === true &&
  isShownToStarter(ctx.automation)
    ? { clientError: CALLER_REFUSAL }
    : {}

/**
 * The status a step records. `'skipped'` is set by the run loop's
 * `buildSkippedStep`, and by an action that halted because its connection is
 * not configured; a loop or a path the run parked inside records `'waiting'`
 * until the run resumes and completes its row.
 */
const stepStatusOf = (outcome: ActionOutcome): ExecutedStep['status'] => {
  if (outcome.status === 'failure') return 'failure'
  if (outcome.unconfigured !== undefined || outcome.skipped !== undefined) return 'skipped'
  if (outcome.status === 'filtered') return 'filtered'
  return outcome.park?.container === undefined ? 'success' : 'waiting'
}

/**
 * A step's props: as sent (`resolved`), and as recorded when they differ
 * (`recorded`, rendered from listed values already `***`, so a value a
 * template helper computed from one is recorded from `***`).
 */
export interface StepRecordProps {
  readonly resolved: Readonly<Record<string, unknown>>
  readonly recorded?: Readonly<Record<string, unknown>> | undefined
}

/**
 * A folded step's props as {@link buildStep} reads them. The fold carries
 * `recordedProps` from the step executor to the record through every branch.
 */
export const recordPropsOf = (input: {
  readonly resolvedProps: Readonly<Record<string, unknown>>
  readonly recordedProps?: Readonly<Record<string, unknown>> | undefined
}): StepRecordProps => ({ resolved: input.resolvedProps, recorded: input.recordedProps })

/**
 * Build an `ExecutedStep` from a raw action and its dispatch outcome.
 *
 * This is the ONLY place a step becomes a durable history record, so it is
 * also the redaction boundary. EVERY field carrying runtime data is scrubbed
 * of env values and literal connection secrets BEFORE the record is appended:
 *
 *   - `props`  → {@link redactRecord} — resolved `$env.X` values land here;
 *     a prop secret by its place (upload `headers`) is masked whole first
 *   - `error`  → {@link redactString} — a thrown Error may embed a secret
 *   - `output` → {@link redactRecord} — user code can RETURN a secret, e.g.
 *     a code action returning `{ token: context.env.API_KEY }`
 *   - `logs`   → {@link redactString} per entry — user code can LOG a secret
 *
 * INVARIANT: the only fields safe to copy through verbatim are the identity
 * fields (`name`, `type`, `operator`, `status`) — they come from the config's
 * own action declaration, never from runtime values. Any further field added
 * to `ExecutedStep` that carries runtime data REQUIRES a redaction pass here;
 * an unredacted channel is a secret leak into `GET /api/automations/runs/:id`.
 *
 * Ordering: redaction runs AFTER {@link dispatchWithRetry} has merged its
 * `attempts` / `retryCount` / `exhausted` markers into `outcome.output`, so
 * those markers survive (only string leaves are rewritten) and a secret echoed
 * in a per-attempt `error` is scrubbed too. Redacting earlier — inside the
 * handler or {@link projectRetryResult} — would ALSO poison `outcome.output`
 * itself, which the run accumulator forwards raw to step chaining and to the
 * synchronous trigger response; those deliberately keep the real value. Only the persisted copy is masked.
 */
export const buildStep = (
  rawAction: Readonly<Record<string, unknown>>,
  props: StepRecordProps,
  outcome: ActionOutcome,
  ctx: StepContext
): ExecutedStep => {
  const identity = readActionIdentity(rawAction)
  const resolvedProps = props.resolved
  // Recorded from the props rendered on masked values, then text-masked as before.
  const redactedProps = redactRecord(
    maskSecretProps(identity, props.recorded ?? resolvedProps, ctx.app),
    ctx
  )
  // A write-only value the step wrote or read is masked in its record, by value.
  // So is one a run it called read, which it may hand back under any name.
  const writeOnly = [
    ...writeOnlyValuesOfStep(
      ctx.app,
      { type: identity.type, props: resolvedProps },
      outcome.output
    ),
    ...calledWriteOnlyValues(ctx),
  ]

  return maskValues<ExecutedStep>(
    {
      ...identity,
      status: stepStatusOf(outcome),
      ...(outcome.error !== undefined
        ? { error: redactString(outcome.error, ctx.app, ctx.processEnv) }
        : {}),
      ...clientErrorOf(outcome, ctx),
      ...(outcome.attemptClientErrors === undefined
        ? {}
        : { attemptClientErrors: outcome.attemptClientErrors }),
      props: redactedProps,
      ...(outcome.output !== undefined
        ? { output: redactRecord(maskSecretOutput(identity, outcome.output), ctx) }
        : {}),
      ...(outcome.logs !== undefined && outcome.logs.length > 0
        ? {
            logs: outcome.logs.map((entry) => ({
              level: entry.level,
              message: redactString(entry.message, ctx.app, ctx.processEnv),
            })),
          }
        : {}),
      ...redactedReads(outcome.reads, ctx),
      // The steps a path or a loop ran: each one already built here, so masked.
      ...outcome.nestedSteps,
    },
    writeOnly
  )
}

/**
 * A step record with how long the step took, as its dispatcher measured it —
 * a number, so it needs no redaction. Unset, the record keeps no duration.
 */
const withDuration = (step: ExecutedStep, durationMs: number | undefined): ExecutedStep =>
  durationMs === undefined ? step : { ...step, durationMs }

type MaskedRun = Pick<StepContext, 'app' | 'triggerData' | 'holdsUnkept'> &
  Partial<Pick<StepContext, 'automation' | 'processEnv'>>

/** The passwords the run carries, given what its steps answered so far. */
export const heldPasswordsOf = (
  ctx: MaskedRun,
  outputs: RunAccumulator['actions']
): HeldPasswords =>
  passwordsOfRun(ctx.app, {
    automationName: ctx.automation?.name ?? '',
    triggerData: ctx.triggerData,
    outputs,
    ledger: ctx.automation?.writeOnly,
  })

/** The values {@link maskRunSecrets} paints over, as a list. */
const runMaskValuesOf = (
  acc: { readonly steps: ReadonlyArray<RecordedStep>; readonly actions: RunAccumulator['actions'] },
  ctx: MaskedRun,
  current: readonly string[] = []
): readonly string[] => [
  ...runValuesToMask(ctx.app, {
    automationName: ctx.automation?.name ?? '',
    steps: acc.steps,
    actions: acc.actions,
    triggerData: ctx.triggerData,
    called: calledWriteOnlyValues(ctx),
    current,
    processEnv: ctx.processEnv,
  }),
  // What stands for a value the history did not keep reads as that value did.
  ...(ctx.holdsUnkept === true ? [UNKEPT_VALUE] : []),
]

/**
 * `value` with every value the run masks for a reader replaced by `***` — for
 * the record of a step, or the run's error, written after it. The list is
 * {@link runValuesToMask}'s: a secret an earlier step answered (a value a step
 * was handed by template from an earlier one matches no place, so it is found
 * by value here), every write-only value the run read, wrote or was handed, what
 * a run it called read, the step's own write-only values (`current`), and the
 * `$env` and connection secrets. Runs on the persisted copy only: the live
 * output the next step reads is untouched.
 */
export const maskRunSecrets = <T>(
  value: T,
  acc: { readonly steps: ReadonlyArray<RecordedStep>; readonly actions: RunAccumulator['actions'] },
  ctx: MaskedRun,
  /** Write-only values the step being recorded carries, not yet in `acc`. */
  current: readonly string[] = []
): T =>
  maskPasswords(
    maskValues(value, runMaskValuesOf(acc, ctx, current)),
    heldPasswordsOf(ctx, acc.actions)
  )

/**
 * The earlier actions of a path or loop item, as the automation declares them:
 * the run records them inside their container, not among its steps, so a
 * secret one of them answered is found by its declared identity.
 */
const nestedStepsOf = (
  ctx: Pick<StepContext, 'app'> & Partial<Pick<StepContext, 'automation'>>,
  recorded: ReadonlyArray<RecordedStep>,
  outputs: RunAccumulator['actions']
): ReadonlyArray<RecordedStep> => {
  const known = new Set(recorded.map((step) => step.name))
  const automation = ctx.app.automations?.find((each) => each.name === ctx.automation?.name)
  return flattenActions<object>(automation?.actions ?? [])
    .map((action) => {
      const declared = action as Readonly<Record<string, unknown>>
      return { ...readActionIdentity(declared), props: declared['props'] as RecordedStep['props'] }
    })
    .filter((step) => Object.hasOwn(outputs, step.name) && !known.has(step.name))
}

/**
 * What a step that stores a value for readers (an approval request's message)
 * masks it with: {@link maskRunSecrets} over the run so far, plus the outputs
 * the earlier actions of its path or loop item produced (`previousSteps`) and
 * those actions themselves.
 */
export const readerMaskOf =
  (
    acc: Pick<RunAccumulator, 'steps' | 'actions'>,
    ctx: StepContext,
    previousSteps: RunAccumulator['actions'] = {}
  ) =>
  <T>(value: T): T =>
    maskPasswords(
      maskValues(value, recordMaskValuesOf(acc, ctx, previousSteps)),
      heldPasswordsOf(ctx, { ...acc.actions, ...previousSteps })
    )

/** The values a run masks besides its passwords, which have a rule of their own. */
export const recordMaskValuesOf = (
  acc: Pick<RunAccumulator, 'steps' | 'actions'>,
  ctx: StepContext,
  previousSteps: RunAccumulator['actions'] = {}
): readonly string[] =>
  runMaskValuesOf(
    {
      steps: [...acc.steps, ...nestedStepsOf(ctx, acc.steps, previousSteps)],
      actions: { ...acc.actions, ...previousSteps },
    },
    ctx
  )

/** Every value {@link readerMaskOf} paints over, as a list: what a run it starts is handed. */
export const readerMaskValuesOf = (
  acc: Pick<RunAccumulator, 'steps' | 'actions'>,
  ctx: StepContext,
  previousSteps: RunAccumulator['actions'] = {}
): readonly string[] => [
  ...recordMaskValuesOf(acc, ctx, previousSteps),
  ...quotedPasswords(heldPasswordsOf(ctx, { ...acc.actions, ...previousSteps })),
]

/**
 * The record of a settled step, with how long it took when it was timed, and
 * every secret and password the run knows of masked (`maskRunSecrets`): what an
 * earlier step answered, what this one did, and for a step inside a path or a
 * loop what its siblings gave.
 */
export const settledRecordOf = (input: {
  readonly rawAction: Readonly<Record<string, unknown>>
  readonly props: Parameters<typeof buildStep>[1]
  readonly outcome: ActionOutcome
  readonly ctx: StepContext
  readonly acc: Pick<RunAccumulator, 'steps' | 'actions'>
  readonly previousSteps?: RunAccumulator['actions']
  readonly durationMs?: number | undefined
}): ExecutedStep => {
  const { rawAction, outcome, ctx, acc } = input
  const own = outcome.output === undefined ? {} : { [String(rawAction['name'])]: outcome.output }
  const actions = { ...acc.actions, ...input.previousSteps, ...own }
  const step = withReplacedOf(buildStep(rawAction, input.props, outcome, ctx), outcome.output)
  const recorded = remaskedStep(step, maskRunSecrets(step, { steps: acc.steps, actions }, ctx))
  return withDuration(recorded, input.durationMs)
}
