/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/** Shared types and small pure helpers for the automation run loop: its one type contract. */

import type { ActionHandler, ActionKey, AutomationContext } from '../action-handlers'
import type { ContainerResume, RunPark } from '../action-handlers/run-park'
import type { StepLogEntry } from '../action-handlers/shared'
import type { TriggerData } from '../resolve-trigger-data'
import type { ClientErrorField, RunClientErrorField } from './client-error'
import type { RecordEventChannel } from './record-event-channel'
import type { ReplacedField } from './replaced-in-record'
import type { ResolvedRetryConfig } from './retry-schedule'
import type { RunEnvironments } from './run-environment'
import type { RunLedgers } from './run-ledger-persistence'
import type { RunWriteJournal } from './run-write-journal'
import type { StepBudget } from './step-budget'
import type { StepMetadataMap } from './step-metadata'
import type { RunRequirements } from './step-requirements'
import type { StepWindowField } from './step-window'
import type { RunCalledActions } from './unkept-runs'
import type { WriteOnlyInheritance } from './write-only-values'
import type { RunEndForget } from '@/application/ports/repositories/automations/run-write-journal-methods'
import type { TemplateRenderer } from '@/application/ports/services/template-engine'
import type { App } from '@/domain/models/app'
import type { MailOrigin } from '@/domain/models/app/automations/mail-origin-service'
import type { RunReads } from '@/domain/models/app/automations/run-record-refs-service'
import type { RunRelay } from '@/domain/models/app/automations/run-relay-service'
import type { StepRead } from '@/domain/models/app/automations/step-read-service'
import type { Trigger } from '@/domain/models/app/automations/trigger'
import type { Effect } from 'effect'

/** A step record in run history, as `GET /api/automations/runs/:id` reads it back. */
export interface ExecutedStep extends ClientErrorField, StepWindowField, ReplacedField {
  readonly name: string
  readonly type: string
  readonly operator?: string
  /**
   * Per-step terminal status:
   *  - `'success'` / `'failure'` — what the handler returned (`continueOnError` or not)
   *  - `'filtered'` — a `filter`/`continue` evaluated false and halted the run via
   *    `onFalse: 'stop'`; recorded so the runs API sees it, later steps omitted from `steps[]`.
   *  - `'skipped'` — never ran: an earlier step propagated a failure (no
   *    `continueOnError`); still recorded in `steps[]` so callers see which actions did not run.
   *  - `'waiting'` — a loop or a path the run parked inside, until it resumes.
   */
  readonly status: 'success' | 'failure' | 'filtered' | 'skipped' | 'waiting'
  readonly error?: string
  /** Whole ms from dispatch to settle, retries included; unset for a step that was not timed. */
  readonly durationMs?: number
  readonly props?: Record<string, unknown>
  readonly output?: Record<string, unknown>
  /** Redacted `context.log` entries of a code step, in call order. */
  readonly logs?: readonly StepLogEntry[]
  /** What the step recorded reading as it ran (`read-tracker.ts`), when it did. */
  readonly reads?: readonly StepRead[]
  /** A `path/branch` step's paths and a `loop/each` step's items, with the steps run inside. */
  readonly paths?: readonly { readonly name: string; readonly steps: readonly ExecutedStep[] }[]
  readonly iterations?: readonly {
    readonly index: number
    readonly steps: readonly ExecutedStep[]
  }[]
}

/** The steps a `path` or a `loop` ran, as its outcome hands them to its step record. */
export type NestedStepRuns = Pick<ExecutedStep, 'paths' | 'iterations'>

/** Accumulator type for `Effect.reduce` over the action list. */
export interface RunAccumulator extends RunClientErrorField {
  readonly steps: ReadonlyArray<ExecutedStep>
  /** Engine-internal run status; `'queued'`/`'running'` only on rows the scheduler persists. */
  readonly runStatus:
    | 'success'
    | 'failure'
    | 'timed-out'
    | 'exhausted'
    | 'completed-with-errors'
    | 'skipped'
    | 'cancelled'
    | 'waiting-approval'
    | 'waiting-delay'
    | 'queued'
    | 'running'
    | 'held'
  readonly runError: string | undefined
  /** Per-action `output` collected from each step's `ActionOutcome`. */
  readonly actions: Readonly<Record<string, Record<string, unknown>>>
  /** What later steps read beside each output, never recorded (`./step-metadata`). */
  readonly stepMetadata?: StepMetadataMap
  /**
   * Shallow-merged outputs from every step that produced one (later steps win on
   * collisions): the `output` of webhook/manual responses. Per step: `actions[stepName]`.
   */
  readonly lastOutput: Record<string, unknown> | undefined
  /** True once a filter returns `status: 'filtered'`: later steps are skipped, unrecorded. */
  readonly halted: boolean
  /**
   * Last `responseOverride` surfaced by an action handler in this run
   * (last write wins; usually one `webhook/response` per automation). Not
   * persisted; consumed only by the synchronous webhook dispatcher.
   */
  readonly responseOverride: Readonly<Record<string, unknown>> | undefined
  /**
   * Payload from the first `automation:return` action this run executed
   * (early-exit semantics — once `return` fires, `halted` is set so no
   * later action runs). `undefined` when the run declared no `return`
   * action; the `automation:call` caller then receives `{ result: {} }`.
   * Surfaces as `RunAutomationResult.returnData`.
   */
  readonly returnData: Readonly<Record<string, unknown>> | undefined
  /** Set when a wait parked the run: when it resumes, and where (its resume cursor). */
  readonly park?: Pick<RunPark, 'resumeAt' | 'frames' | 'awaits'> // its approval's, or a clock's
  /** Set when a `flow/stop` with `status: error` ended the run (`runStatus` is then `'failure'`). */
  readonly stopped?: boolean
  /** Its writes stay: its journal is deleted in the transaction writing its end. */
  readonly forgetsWrites?: RunEndForget
}

/** Per-step context passed to the run loop: the inputs constant across steps, bundled. */
export interface StepContext extends RunEnvironments {
  readonly app: App
  readonly stepPosition?: number // the action's index, once a `flow/goto` made it differ from steps run
  readonly stepBudget: StepBudget // the run's step ceiling and its count so far (`step-budget.ts`)
  /**
   * When the run's timeout falls, in epoch milliseconds: set by the action loop
   * from the time left to the run. A step's retry never waits a `Retry-After`
   * that would end past it.
   */
  readonly runDeadlineAt?: number
  /**
   * Run a sub-program on the services THIS run is already using, returning a
   * Promise. The code-action sandbox and the `automation:call` invoker both have to hand
   * user code a Promise, so one of the two sides of that boundary has to make
   * the crossing. Carrying the runner on the context means the run loop makes
   * it once, from the fiber that holds the services — instead of each invoker
   * rebuilding the whole automation runtime per dispatched step, which is what
   * they did before. Supplied by `buildStepContext`; see
   * `infrastructure/automations/runtime-layer.ts` for the bridge itself.
   */
  readonly runProgram: <A, E>(program: Effect.Effect<A, E, RunRequirements>) => Promise<A>
  readonly envLookup: Readonly<Record<string, string>>
  readonly handlers: ReadonlyMap<ActionKey, ActionHandler>
  /** `{ trigger: { data: TriggerData } }` — used to resolve `{{trigger.X}}`. */
  readonly templateContext: Readonly<Record<string, unknown>>
  /** The template engine, read once from the `TemplateEngine` port by the run loop. */
  readonly templates: TemplateRenderer
  /** Identity of the running automation; threaded into each handler call. */
  readonly automation: AutomationContext
  /** The type of the trigger entry that started the run (a `webhook/response` step answers only `webhook`). */
  readonly triggerType: Trigger['type']
  /** Raw trigger payload — code action sandbox flattens this for `context.trigger.data`. */
  readonly triggerData: Readonly<Record<string, unknown>>
  /** Something it starts from stands for a value the history replaced (`unkept-values.ts`). */
  readonly holdsUnkept?: boolean
  /**
   * Automation-level retry config (`automation.retry`), the fallback when an action declares no
   * `retry`; a per-action `retry` REPLACES it whole. Undefined when neither sets one.
   */
  readonly automationRetry: ResolvedRetryConfig | undefined
  /**
   * Call-stack depth of this run: 0 for a top-level trigger (webhook /
   * manual / cron / record-event), N for the Nth nested `automation:call`
   * hop. Threaded so the `automation:call` invoker can enforce `maxDepth`.
   */
  readonly callDepth: number
  /**
   * Names of every automation currently on the call stack (this run and
   * all its callers). The `automation:call` invoker rejects a re-entry of
   * any name in this set with a `circular-reference` error so an
   * A→B→A chain terminates instead of running away.
   */
  readonly visitedAutomations: ReadonlySet<string>
  /**
   * How many automation writes separate this run from the write a person or
   * an external caller made: 0 for a run a records API write, a webhook, a
   * schedule or a manual trigger started; N+1 for a run a record event of an
   * N-deep run's step started.
   */
  readonly recordEventDepth: number
  /** The record-event channel handed to every step (`action-handlers/shared.ts`). */
  readonly recordEvents: RecordEventChannel
  /** The run's write journal, with `onFailure: rollback` only (`./run-write-journal.ts`). */
  readonly writeJournal?: RunWriteJournal
  /** The actions its scripts dispatched (`./unkept-runs.ts`). */
  readonly calledActions?: RunCalledActions
  /** On a mail-started run, the steps whose output derives from the message (`message-taint-service.ts`). */
  readonly messageDerived?: ReadonlySet<string>
  /** A resumed segment: its first action's index in the run, and the container it re-enters. */
  readonly resume?: { readonly base: number; readonly container?: ContainerResume }
}

/**
 * Locally re-typed `app.actions[]` template entry. The runtime invoker only
 * reads `name`, `action` and `variables`; lookup-shaped, the type keeps the
 * encoded-vs-decoded ActionTemplate generics out of the run loop.
 */
export interface RuntimeActionTemplate {
  readonly name: string
  readonly action: Readonly<Record<string, unknown>>
  readonly variables?: Readonly<Record<string, unknown>>
}

/**
 * Result of running an automation. `actions` is retained for run-history
 * persistence; the manual-trigger response exposes only `lastOutput` as
 * `output`; a webhook's default answer is the run id and status. `error` is the first action failure (already redacted).
 *
 * `responseOverride` — when set — is the (status, body, headers) payload
 * a `webhook/response` action emitted via its `ActionOutcome.responseOverride`
 * side-channel. The synchronous webhook dispatcher uses it to override the
 * default sync response. Last-write-wins across multiple `webhook/response`
 * actions in a single run (rare). Not persisted to run-history.
 */
export interface RunAutomationResult extends ClientErrorField {
  readonly runId: string
  /**
   * Engine-internal status:
   *  - `'success'` — every action completed without propagating failure
   *  - `'failure'` — at least one action failed (and lacked `continueOnError`)
   *  - `'timed-out'` — the run loop exceeded `automation.timeout`; persisted
   *    runs surface this status verbatim so callers can distinguish a hard
   *    timeout from a routine failure.
   *  - `'exhausted'` — an action's retry policy was configured (`maxAttempts >
   *    1`) AND all attempts failed; distinct from `'failure'` so callers can
   *    tell a single-shot failure apart from a fully-exhausted retry budget.
   *  - `'completed-with-errors'` — at least one action failed BUT every failing
   *    action declared `continueOnError: true`, so subsequent actions still
   *    executed. Distinguishes "all green" from "partially-degraded green".
   *  - `'skipped'` — a `filter`/`continue` action evaluated false and halted
   *    the run via `onFalse: 'stop'` before any non-filter action completed
   * Surfaces as `'skipped'` on the runs API.
   */
  readonly status:
    | 'success'
    | 'failure'
    | 'timed-out'
    | 'exhausted'
    | 'completed-with-errors'
    | 'skipped'
    | 'cancelled'
    | 'waiting-approval'
    | 'waiting-delay'
    | 'held'
  readonly actions: Readonly<Record<string, Record<string, unknown>>>
  readonly lastOutput?: Record<string, unknown>
  readonly error?: string
  readonly responseOverride?: Readonly<Record<string, unknown>>
  /**
   * Payload from the run's first `automation:return` action (early-exit), which the
   * `automation:call` invoker hands back as `{ result }`; absent when the callee
   * declared no `return` action (the caller then sees `{ result: {} }`).
   */
  readonly returnData?: Readonly<Record<string, unknown>>
  /** True when an error `flow/stop` ended the run: its answer stands, never escalated to 500. */
  readonly stopped?: boolean
  /** The write-only values the runs it called read: masked in its answer like its own. */
  readonly calledWriteOnly?: readonly string[]
  readonly carriedPasswords?: ReadonlySet<string> // hidden in the answer its starter is given at once
  readonly asItsPageShows?: (value: unknown) => unknown // what it answers, as a run that failed shows it
}

/** Inputs for `executeAutomationRun`, shared by every entry point (webhook, manual, record-event…). */
export interface ExecuteAutomationRunInput {
  readonly name: string
  readonly automation: NonNullable<App['automations']>[number]
  /** The entry of `automation.triggers` that started the run: recorded by name, read at `{{trigger.*}}`. */
  readonly trigger: Trigger
  readonly automationId: string
  readonly app: App
  readonly triggerData: TriggerData
  readonly handlers: ReadonlyMap<ActionKey, ActionHandler>
  readonly userId: string | undefined
  /**
   * A person started this run by hand (manual trigger, table or page button, `session` webhook,
   * MCP tool): its record actions write AS `userId` under the table's rules. `startedAsGuest`: a
   * visitor who is not signed in pressed a page button, `userId` is omitted and she acts as the
   * records API lets a visitor. Omitted for a run nobody started (cron, events, forms): the system's.
   */
  readonly startedByHand?: boolean
  readonly startedAsGuest?: boolean
  readonly shownToPresser?: true // a press the system runs (an app with no sign-in): who reads its answer
  /** Call-stack depth: omitted (0) for a top-level trigger, `callerDepth + 1` for a call. */
  readonly callDepth?: number
  /** See `StepContext.recordEventDepth`; omitted means 0. */
  readonly recordEventDepth?: number
  /** Every automation already on the call stack, for the call invoker's cycle guard; top level: omitted. */
  readonly visitedAutomations?: ReadonlySet<string>
  /**
   * Action names the run loop records as `'skipped'` WITHOUT executing (an approval resume, a
   * replay): their side effects already happened once. Undefined / empty: every action runs.
   */
  readonly skipActionNames?: ReadonlySet<string>
  readonly priorTolerated?: number // failures the skipped steps went past: `completed-with-errors`
  readonly priorStepExecutions?: number // executed before its pause: its step count starts there
  /** Confidential whatever its automation says: a confidential caller's call, a marked run's resume. */
  readonly confidential?: boolean
  /** The mail mark a marked run handed it, or its resume read back (`mail-origin-service.ts`). */
  readonly mailOrigin?: MailOrigin
  /** Step outputs a resumed run starts with, by name: what a skipped step decided (`decision`). */
  readonly seedOutputs?: Readonly<Record<string, Record<string, unknown>>>
  /** The file ledgers a resumed run starts with, restored from its pause; omitted, empty ones. */
  readonly ledgers?: RunLedgers
  /**
   * Set by a resume (the approval resolution): a hand-started run first checks that its starter
   * still stands — not banned, not deleted — and fails before any step otherwise. Omitted: no
   * check. `inheritedRunAs`: a caller's `runAs` account, set by the call invoker only.
   */
  readonly checkStarterStanding?: boolean
  readonly inheritedRunAs?: { readonly address: string; readonly userId: string }
  /** The row exists already (a held run released, `held` → `running`): admission runs under this id. */
  readonly persistedRunId?: string
  /**
   * The persisted run is one a form's opening queued, started by a sweep: a
   * start flood protection judges like any run nobody started by hand,
   * holding the row it already has. `queuedAt` is when the opening wrote it.
   */
  readonly queuedOpening?: { readonly queuedAt: Date }
  /** Told the run id when its `'queued'` row lands, so a caller can answer 202 before the run ends. */
  readonly onPersisted?: (runId: string) => void
  /** Told instead of `onPersisted` when no row was recorded: the run then never starts. */
  readonly onUnrecorded?: () => void
  /** Told the run id once it holds one of its automation's slots and its row turns `'running'`. */
  readonly onAdmitted?: (runId: string) => void
  /** A called run's inheritance about write-only values (`automation-call-invoker.ts`). */
  readonly writeOnly?: WriteOnlyInheritance
  /**
   * The run that handed this one its trigger data — a call's caller, a failure handler's
   * failed run — or `outside` for a replay an admin supplied new trigger data for. Recorded
   * on the run, so a reader is shown what it was handed only as far as she may read what
   * the feeding run had read. Omitted for every other run.
   */
  readonly relay?: RunRelay
  /** A synchronous call's caller: a run ending without its refs hands them to it (in memory only). */
  readonly handRefsTo?: string
  readonly handsRefsBack?: true // its caller keeps its answer: handed its refs whatever its history
  readonly fedReads?: RunReads // what the run that fed it had read by then (in memory only)
  /** A top-level webhook run whose answer goes back to its caller: it may be counted, not kept (`unkept-runs.ts`). */
  readonly answersWebhookCaller?: true
  /** Asked before such a run drops its row: `false` once its caller was answered `202`, so kept. */
  readonly callerStillWaits?: () => boolean
}

/** What a run tells the caller waiting for it, and asks it before it drops its row. */
export type RunCallerSignals = Pick<ExecuteAutomationRunInput, CallerSignal>
type CallerSignal = 'onAdmitted' | 'onUnrecorded' | 'callerStillWaits'

/**
 * The `automation:call` runtime callback threaded into every step's run
 * context. Built per-run by the orchestrator and passed into the step
 * executor so the step-dispatch module need not import the orchestrator
 * (avoids a cyclic import).
 */
export type AutomationInvoker = (input: {
  readonly name: string
  readonly inputData: Readonly<Record<string, unknown>>
  readonly mode: 'sync' | 'async'
  readonly maxDepth: number
  /** Told the id of the run the call started, once it has one. */
  readonly onRun?: (runId: string) => void
  /** On a mail-started run, the records its chain wrote so far, handed to the called run's mark. */
  readonly chainWrites?: { readonly keys: readonly string[]; readonly unknown: boolean }
  readonly fedReads?: RunReads // what the calling run had read so far: the called run holds it
}) => Promise<{ readonly result: Readonly<Record<string, unknown>> }>

/** Empty starting accumulator for the action-reduce loop. */
export const EMPTY_RUN_ACCUMULATOR: RunAccumulator = {
  steps: [],
  runStatus: 'success',
  runError: undefined,
  actions: {},
  lastOutput: undefined,
  halted: false,
  responseOverride: undefined,
  returnData: undefined,
}

export const cryptoRandomId = (): string => {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID()
  }
  return `run-${String(Date.now())}-${String(Math.random()).slice(2, 10)}`
}

/**
 * True for a terminal failure: the run loop skips the remaining actions, and a
 * synchronous `automation:call` fails. `'completed-with-errors'` is NOT one —
 * later actions still run past a `continueOnError` failure. `'timed-out'`
 * comes only from the outer timeout wrapper, never the per-step loop.
 */
export const isTerminalFailureStatus = (status: RunAccumulator['runStatus']): boolean =>
  status === 'failure' || status === 'exhausted' || status === 'cancelled' || status === 'timed-out'

export { MAX_ERROR_LENGTH, truncateError } from './error-truncation'
export { toResolvedRetry, type ResolvedRetryConfig } from './retry-schedule'

export type { RunRequirements, StepRequirements } from './step-requirements'
