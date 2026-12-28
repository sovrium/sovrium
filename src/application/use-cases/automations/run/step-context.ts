/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The per-run `StepContext` the run loop threads to every step: what stays
 * constant across a run's steps, assembled once after the scheduler persisted
 * the queued row (so the run id is known).
 */

import { Effect } from 'effect'
import { ProcessEnv } from '@/application/ports/services/process-env'
import { type SecretStore } from '@/application/ports/services/secret-store'
import { TemplateEngine } from '@/application/ports/services/template-engine'
import { isConfidentialRun } from '@/domain/models/app/automations/confidential-run-service'
import { mailOriginOf, type MailOrigin } from '@/domain/models/app/automations/mail-origin-service'
import { messageDerivedSteps } from '@/domain/models/app/automations/message-taint-service'
import { triggerEntryName } from '@/domain/models/app/automations/trigger-list-validation'
import { withTriggerLanguageText } from '@/domain/models/app/tables/translatable-template-service'
import { createOrganizationsRead } from '../action-handlers/organizations-read'
import { createParkedStepCell } from '../action-handlers/parked-step-files'
import { createRunCallerFacts } from '../action-handlers/record/run-caller-facts'
import { createRunWrittenFiles } from '../action-handlers/run-written-files'
import { buildEnvLookup } from '../resolve-env-vars'
import { buildAutomationContext, type TriggerData } from '../resolve-trigger-data'
import { buildRunEventChannel } from './comment-event-channel'
import {
  actingAs,
  recordActedAs,
  refusedRunAs,
  resolveRunAs,
  type RunAsAccount,
} from './run-as-account'
import { ledgerOfRun } from './run-word'
import { withWriteJournal } from './run-write-journal'
import { stepBudgetOf } from './step-budget'
import { readStoreVariables, type StoreVariables } from './store-variables'
import {
  toResolvedRetry,
  type ExecuteAutomationRunInput,
  type RunAccumulator,
  type StepContext,
} from './types'
import { createRunCalledActions } from './unkept-runs'
import { createCalledWriteOnlyValues, type WriteOnlyInheritance } from './write-only-values'
import type { ActionHandler, ActionKey } from '../action-handlers'
import type { AutomationContext } from '../action-handlers/shared'
import type { RunLedgers } from './run-ledger-persistence'
import type { AuthRepository } from '@/application/ports/repositories/auth/auth-repository'
import type { AutomationRunRepository } from '@/application/ports/repositories/automations/automation-run-repository'
import type { OrganizationBoundary } from '@/application/ports/services/organization-boundary'
import type { App } from '@/domain/models/app'
import type { RunReads } from '@/domain/models/app/automations/run-record-refs-service'
import type { Trigger } from '@/domain/models/app/automations/trigger'

/**
 * What a run a request the app sent to its own origin starts inherits from
 * the asking run: its call depth (one deeper), its record-event depth (kept,
 * never lowered), its parent and its write-only ledger.
 */
export type SelfCallInheritance = Pick<
  ExecuteAutomationRunInput,
  | 'callDepth'
  | 'recordEventDepth'
  | 'relay'
  | 'writeOnly'
  | 'fedReads'
  | 'handRefsTo'
  | 'handsRefsBack'
>

/** The run's ledgers: those restored from its pause, else two empty ones. */
const ledgersOrFresh = (ledgers: RunLedgers | undefined): RunLedgers =>
  ledgers ?? {
    writtenFiles: createRunWrittenFiles(),
    readFiles: createRunWrittenFiles(),
    readOrganizations: createOrganizationsRead(),
    parkedStep: createParkedStepCell(),
  }

/**
 * A run as it starts, holding the ledgers it will run with, so whatever ends it
 * knows what it read. A job serving every organisation, started by something
 * that happened in one of them, has read that one: what it was handed is hers.
 */
export const withStartLedgers = <
  T extends Pick<ExecuteAutomationRunInput, 'automation' | 'triggerData' | 'ledgers'>,
>(
  started: T
): T & { readonly ledgers: RunLedgers } => {
  const { inOrganization } = started.triggerData
  const handed = started.automation.organizations === 'all' ? inOrganization : undefined
  return {
    ...started,
    ledgers: {
      ...ledgersOrFresh(started.ledgers),
      readOrganizations: createOrganizationsRead({ handed }),
    },
  }
}

/** A run's input holding the ledgers it will run with, so the same pair is stored if it pauses. */
export const withRunLedgers = <
  T extends { readonly ledgers?: RunLedgers; readonly writeOnly?: WriteOnlyInheritance },
>(
  input: T
): T & { readonly ledgers: RunLedgers; readonly writeOnly: WriteOnlyInheritance } => ({
  ...input,
  ledgers: ledgersOrFresh(input.ledgers),
  // The one its steps note values in, read again as the run is stored.
  writeOnly: {
    blind: false,
    ...input.writeOnly,
    called: ledgerOfRun(input.writeOnly?.called ?? createCalledWriteOnlyValues()),
  },
})

/** The run's marks about its starter: who it acts as, and who reads what it answers. */
const starterMarksOf = (input: {
  readonly startedByHand?: boolean
  readonly startedAsGuest?: boolean
  readonly shownToPresser?: true
}): Pick<AutomationContext, 'startedByHand' | 'startedAsGuest' | 'shownToPresser'> => ({
  // Kept even without a caller: a hand-started run whose caller is gone (an
  // account erased while the run waited on an approval) must write nothing,
  // never fall back to writing as the system.
  ...(input.startedByHand === true ? { startedByHand: true as const } : {}),
  // A visitor's run acts as a visitor who is not signed in, never as the system.
  ...(input.startedByHand === true && input.startedAsGuest === true
    ? { startedAsGuest: true as const }
    : {}),
  // Who reads the answer of a press the system runs; it changes nothing the run may do.
  ...(input.shownToPresser === true ? { shownToPresser: true as const } : {}),
})

/**
 * The identity a step's handlers see: the automation, its caller (if any), the
 * persisted run id, and whether the caller started it by hand — the marker that
 * makes record actions write as them.
 */
const toAutomationContext = (input: {
  readonly name: string
  readonly automationId: string
  readonly userId: string | undefined
  readonly runId?: string
  readonly startedByHand?: boolean
  readonly startedAsGuest?: boolean
  readonly shownToPresser?: true
  readonly writeOnly?: WriteOnlyInheritance
  readonly ledgers?: RunLedgers
  readonly trigger: Trigger
  readonly automation: { readonly confidential?: boolean | undefined }
  readonly confidential?: boolean
  readonly runAs?: AutomationContext['runAs']
  readonly mailOrigin?: MailOrigin
  readonly fedReads?: RunReads
}): AutomationContext => ({
  name: input.name,
  id: input.automationId,
  trigger: input.trigger,
  // The run's own mark: its automation's `confidential`, or a confidential caller's.
  ...(isConfidentialRun(input) ? { confidential: true as const } : {}),
  ...(input.userId !== undefined ? { userId: input.userId } : {}),
  ...(input.runId !== undefined ? { runId: input.runId } : {}),
  ...starterMarksOf(input),
  // Received mail started the run's chain: its mark (`mail-origin-service.ts`).
  ...mailOriginOverlay(input),
  // The account a `runAs` run acts as, handed on by a call (`run/run-as-account.ts`).
  ...(input.runAs === undefined ? {} : { runAs: input.runAs }),
  // What the run that fed it had read: handed on with whatever it hands on.
  ...(input.fedReads === undefined ? {} : { fedReads: input.fedReads }),
  // A run its trigger started reads write-only values (as the system, unless a
  // person started it); a called run inherits its caller's standing and ledger.
  writeOnly: input.writeOnly ?? { blind: false, called: createCalledWriteOnlyValues() },
  callerFacts: createRunCallerFacts(), // its caller, read once per run by its record calls
  // One ledger per run: a step writing as nobody attaches only what this run stored.
  // A called run starts with a copy of the files its caller wrote, and with nothing read,
  // so a file its caller only read fails closed (`called-run-files.ts`). A resumed
  // run starts with what it had stored and read before its pause.
  ...ledgersOrFresh(input.ledgers),
})

/** What the steps read: the recorded data, and the entry that started the run. */
const withStartedBy = (triggerData: TriggerData, trigger: Trigger): TriggerData => ({
  ...triggerData,
  startedBy: { type: trigger.type, name: triggerEntryName(trigger) },
})

/** What `buildStepContext` builds a run's step context from. */
interface BuildStepContextInput {
  readonly name: string
  readonly automationId: string
  readonly app: App
  readonly automation: NonNullable<App['automations']>[number]
  /** The trigger entry that started the run. */
  readonly trigger: Trigger
  readonly triggerData: TriggerData
  readonly handlers: ReadonlyMap<ActionKey, ActionHandler>
  readonly userId: string | undefined
  readonly startedByHand?: boolean
  readonly startedAsGuest?: boolean
  readonly shownToPresser?: true
  readonly writeOnly?: WriteOnlyInheritance
  readonly callDepth?: number
  readonly recordEventDepth?: number
  readonly visitedAutomations?: ReadonlySet<string>
  /**
   * The persisted `system.automation_runs.id` for this run. Threaded into the
   * per-step `AutomationContext` so the `approval/request` handler can FK its
   * pending row to the run it pauses. Resolved by the scheduler
   * AFTER the queued row lands, so the orchestrator builds the context once the
   * runId is known.
   */
  readonly runId?: string
  /** See `StepContext.runProgram` — captured from the running fiber. */
  readonly runProgram: StepContext['runProgram']
  /** See `StepContext.templates` — read from the `TemplateEngine` port. */
  readonly templates: StepContext['templates']
  /** See `StepContext.processEnv` — read from the `ProcessEnv` service by the run loop. */
  readonly processEnv: StepContext['processEnv']
  readonly ledgers?: RunLedgers
  /** What the run executed before its pause, counted against its step ceiling (`step-budget.ts`). */
  readonly priorStepExecutions?: number
  /** The run is marked confidential whatever its automation says (`isConfidentialRun`). */
  readonly confidential?: boolean
  /** The account the run acts as through `runAs` (`run/run-as-account.ts`). */
  readonly runAs?: AutomationContext['runAs']
  readonly mailOrigin?: MailOrigin
  /** What the run that fed this one had read when it handed the value over. */
  readonly fedReads?: RunReads
  /** The steps the run executes, as expanded: read for what derives from the message. */
  readonly steps?: unknown
}

/** The run's mail mark, as its context carries it. */
const mailOriginOverlay = (input: {
  readonly mailOrigin?: MailOrigin
  readonly trigger: Trigger
}): { readonly mailOrigin?: MailOrigin } => {
  const mailOrigin = mailOriginOf(input)
  return mailOrigin === undefined ? {} : { mailOrigin }
}

/**
 * Build a `StepContext` for the run loop.
 */
export const buildStepContext = (input: BuildStepContextInput): StepContext => {
  const { name, automationId, app, automation, processEnv, handlers, trigger } = input
  const triggerData = withStartedBy(input.triggerData, trigger)
  const recordEventDepth = input.recordEventDepth ?? 0
  const automationContext = toAutomationContext({ ...input, name, automationId })
  return {
    app,
    stepBudget: stepBudgetOf(processEnv, input.priorStepExecutions),
    runProgram: input.runProgram,
    envLookup: buildEnvLookup(app.env, processEnv),
    processEnv,
    handlers,
    // A translatable field prints as its default language; `.fr` names one language.
    templateContext: buildAutomationContext(
      withTriggerLanguageText(
        app,
        trigger.type === 'record' ? trigger.table : undefined,
        triggerData as Readonly<Record<string, unknown>>
      ) as TriggerData
    ),
    templates: input.templates,
    automation: automationContext,
    triggerType: trigger.type,
    triggerData: triggerData as Readonly<Record<string, unknown>>,
    automationRetry: toResolvedRetry(automation.retry),
    callDepth: input.callDepth ?? 0,
    visitedAutomations: new Set([...(input.visitedAutomations ?? []), name]),
    recordEventDepth,
    recordEvents: buildRunEventChannel({
      ...{ app, recordEventDepth },
      automation: automationContext,
      runProgram: input.runProgram,
    }),
    ...messageDerivedOf(automationContext, input.steps ?? automation.actions),
    calledActions: createRunCalledActions(),
  }
}

/** On a mail-started run, the steps whose output derives from the message; none otherwise. */
const messageDerivedOf = (
  automation: AutomationContext,
  steps: unknown
): { readonly messageDerived?: ReadonlySet<string> } =>
  automation.mailOrigin === undefined
    ? {}
    : { messageDerived: messageDerivedSteps(Array.isArray(steps) ? steps : []) }

/**
 * The environment a run's steps read: the process's, with the values read from
 * the secret store over it. The same object when the store gave nothing.
 */
export const withStoreValues = (
  env: Readonly<Record<string, string | undefined>>,
  stored: StoreVariables
): Readonly<Record<string, string | undefined>> =>
  'values' in stored && Object.keys(stored.values).length > 0 ? { ...env, ...stored.values } : env

/**
 * The step context of a run as the account it acts as: its automation's
 * `runAs`, or the one a calling run handed on, resolved now
 * (`run-as-account.ts`), with the process environment and template engine of
 * the running fiber. `refused` is the failed accumulator the run ends with,
 * no step run, when no active account holds the address.
 */
export const actingStepContext = (
  input: Omit<BuildStepContextInput, 'templates' | 'processEnv'> & {
    readonly inheritedRunAs?: RunAsAccount
    /** The steps the run executes, scanned for the secret-store variables they read. */
    readonly steps?: unknown
  }
): Effect.Effect<
  { readonly ctx: StepContext; readonly refused: RunAccumulator | undefined },
  never,
  AuthRepository | TemplateEngine | AutomationRunRepository | OrganizationBoundary | SecretStore
> =>
  Effect.gen(function* () {
    const stored = yield* readStoreVariables({
      app: input.app,
      steps: input.steps ?? input.automation,
    })
    const processEnv = withStoreValues(yield* ProcessEnv, stored)
    const templates = yield* TemplateEngine
    const runAs = yield* resolveRunAs({
      app: input.app,
      declared: input.automation.runAs,
      ...(input.inheritedRunAs === undefined ? {} : { inherited: input.inheritedRunAs }),
      ...(input.startedByHand === true ? { startedByHand: true } : {}),
    })
    const acting = runAs.kind === 'account' ? actingAs(runAs.account) : {}
    const built = buildStepContext({ ...input, ...acting, processEnv, templates })
    const ctx = yield* withWriteJournal(built, input.automation, input.runId) // `onFailure: rollback`
    const refused =
      runAs.kind === 'refused'
        ? refusedRunAs(runAs.address)
        : 'refused' in stored
          ? stored.refused
          : undefined
    // Who the steps act as, kept on the run for the console's reading.
    if (refused === undefined) yield* recordActedAs(input.runId, ctx.automation)
    return { ctx, refused }
  }).pipe(Effect.withSpan('automations.acting-step-context'))
