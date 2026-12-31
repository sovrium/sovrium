/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Run an automation, or one top-level step of it, on chosen data: what
 * `sovrium automations test` runs on the host.
 *
 * The data is either an input file's (`{ trigger, steps? }`: the trigger data,
 * and the outputs of earlier steps pinned by name) or an earlier run's (its
 * trigger data and the outputs its steps recorded). A lone step runs against
 * those outputs exactly as it would in a run, with the same side effects, and
 * the run is recorded like any other, under the trigger name `test`, holding
 * the steps that ran and only those.
 *
 * Everything that would make the result misleading is refused before anything
 * runs or is recorded: an unknown automation or step, a step inside a loop or
 * a path, a run that names no run of this automation, a run not ended yet, a
 * run that kept no data (a `minimal` or `none` history, a confidential
 * automation), and a step reading an earlier step that run never recorded.
 *
 * `as` makes the test a run that account started by hand: her grants, row
 * rules and field write audiences judge its record steps, and she is recorded
 * as its starter and the author of what it writes. No active account holding
 * the address, or a manual trigger whose starter rule refuses her, is refused
 * like the rest, before anything runs.
 *
 * In an app serving customer organisations, a test of an earlier run works in
 * that run's organisation; one of an input file works in the one `organization`
 * names, to which the account of `as` must belong. Named none, it works in
 * none, and is refused when the automation needs one; with no `as` either, it
 * starts as a run of its trigger does.
 */

import { Data, Effect } from 'effect'
import { AuthRepository } from '@/application/ports/repositories/auth/auth-repository'
import { AutomationRunRepository } from '@/application/ports/repositories/automations/automation-run-repository'
import { underMessageRun } from '@/application/ports/services/message-run'
import { organizationRolesHeldBy } from '@/application/use-cases/tables/caller-reach'
import {
  locateStep,
  stepNamesIn,
  stepReferencesOf,
  type TestInput,
} from '@/domain/models/app/automations/automation-test-service'
import { isConfidentialRun } from '@/domain/models/app/automations/confidential-run-service'
import { messageRunOf } from '@/domain/models/app/automations/mail-origin-service'
import {
  mayStartAutomationByName,
  requiredManualTriggerRole,
} from '@/domain/models/app/automations/manual-trigger-role-service'
import {
  hasRunEnded,
  keepsMinimalHistory,
} from '@/domain/models/app/automations/trigger/trigger-history-service'
import { triggerNamedOrFirst } from '@/domain/models/app/automations/trigger-entries-service'
import { defaultActionHandlers } from './action-handlers'
import { maskPasswords } from './run/account-passwords'
import { heldTriggerDataOf } from './run/handed-values'
import { outputsOfRows } from './run/resume-plan'
import { toApiStatus } from './run/run-status'
import {
  belongsWhereNamed,
  testOrganizationRefusal,
  whereTestWorks,
  withoutItsStart,
  type TestStart,
} from './run/test-organization'
import { executeAutomationRun, resolveAutomationId } from './run-automation'
import { toGoOnFrom } from './run-password-view'
import type { TriggerData } from './resolve-trigger-data'
import type { RunAutomationResult, RunRequirements } from './run/types'
import type { AutomationRunDatabaseError } from '@/application/ports/repositories/automations/automation-run-repository'
import type { App } from '@/domain/models/app'
import type { Trigger } from '@/domain/models/app/automations/trigger'

/** Why a test was refused: said to the developer, nothing run or recorded. */
export class AutomationTestRefused extends Data.TaggedError('AutomationTestRefused')<{
  readonly message: string
}> {}

/** Where the test's data comes from. */
export type TestDataSource =
  ({ readonly kind: 'input' } & TestInput) | { readonly kind: 'run'; readonly runId: string }

/** What a test asks for. */
export interface AutomationTestRequest {
  readonly app: App
  readonly automation: string
  /** A top-level step to run alone; absent, the whole automation runs. */
  readonly step?: string | undefined
  readonly source: TestDataSource
  /**
   * The address of the account the test runs as, as a run she started by hand
   * (`--as`); absent, the run acts as its trigger's run would.
   */
  readonly as?: string | undefined
  /** The customer organisation a test of an input file works in (`--organization`), by id. */
  readonly organization?: string | undefined
}

/** What a test run did. */
export interface AutomationTestResult {
  readonly runId: string
  readonly status: string
  readonly output: unknown
  readonly error: string | undefined
  /** The steps the run recorded, by name and status, in order. */
  readonly steps: readonly { readonly name: string; readonly status: string }[]
}

type Automation = NonNullable<App['automations']>[number]

const refused = (message: string) => Effect.fail(new AutomationTestRefused({ message }))

const FROM_INPUT = 'Pass the data with --input <file> instead.'

/** The automation by name, or the refusal listing the declared ones. */
const automationNamed = (app: App, name: string) => {
  const automation = app.automations?.find((entry) => entry.name === name)
  if (automation !== undefined) return Effect.succeed(automation)
  const declared = (app.automations ?? []).map((entry) => entry.name).join(', ')
  return refused(`No automation '${name}' in the config. It declares: ${declared || 'none'}.`)
}

/** The actions the test runs: the whole automation, or the one step asked for. */
const actionsToRun = (automation: Automation, step: string | undefined) => {
  if (step === undefined) return Effect.succeed({ actions: automation.actions, earlier: [] })
  const actions = automation.actions as readonly unknown[]
  const located = locateStep(actions, step)
  if (located.kind === 'nested') {
    return refused(
      `Step '${step}' sits inside '${located.container}': only a top-level step runs alone, since a step inside a loop or a path reads its item or its branch. Test '${located.container}' instead.`
    )
  }
  if (located.kind === 'missing') {
    const steps = actions.flatMap((action) =>
      typeof (action as { name?: unknown }).name === 'string'
        ? [(action as { name: string }).name]
        : []
    )
    return refused(
      `Automation '${automation.name}' has no step '${step}'. Its steps: ${steps.join(', ')}.`
    )
  }
  return Effect.succeed({
    actions: automation.actions.slice(located.index, located.index + 1),
    earlier: stepNamesIn(actions.slice(0, located.index)),
    action: located.action,
  })
}

/** The trigger data and earlier outputs an earlier run carried, or why it cannot be used. */
const dataOfRun = (app: App, automation: Automation, runId: string) =>
  Effect.gen(function* () {
    const runs = yield* AutomationRunRepository
    const run = yield* runs.findById(runId)
    // A run of another automation is answered as one that does not exist.
    if (run === undefined || run.automationName !== automation.name) {
      return yield* refused(`No run ${runId} of automation '${automation.name}'.`)
    }
    if (!hasRunEnded(run.status)) {
      return yield* refused(
        `Run ${runId} has not ended (it is ${run.status}): test it once it ends.`
      )
    }
    // The run's own mark decides: a run recorded confidential stays so under a later config.
    if (isConfidentialRun({ automation, ...run })) {
      return yield* refused(
        `Run ${runId} kept no data: automation '${automation.name}' is confidential. ${FROM_INPUT}`
      )
    }
    const trigger = triggerNamedOrFirst(automation, run.triggerName)
    if (keepsMinimalHistory(trigger) || run.valuesErasedAt !== null) {
      return yield* refused(
        `Run ${runId} kept no data: its trigger's history keeps none once a run ends. ${FROM_INPUT}`
      )
    }
    // A value the run no longer keeps stops the step reading it, as in a replay of it.
    const recorded = outputsOfRows(yield* runs.findStepsByRunId(runId))
    const { run: from, held: outputs } = yield* toGoOnFrom(app, run, recorded)
    // Run on what an earlier run received, the test leaves with the message that one received.
    const messageRunId = messageRunOf(run, trigger)
    return { trigger, triggerData: heldTriggerDataOf(from), outputs, tested: run, messageRunId }
  })

/** The data the test runs on: an earlier run's, or the input file's. */
const dataOf = (app: App, automation: Automation, source: TestDataSource) =>
  source.kind === 'run'
    ? dataOfRun(app, automation, source.runId)
    : Effect.succeed({
        trigger: triggerNamedOrFirst(automation, undefined),
        triggerData: source.trigger as TriggerData,
        outputs: source.steps,
        tested: undefined,
        messageRunId: undefined,
      })

/** Refuse a lone step reading an earlier step the run never recorded. */
const checkRecorded = (
  step: {
    readonly action?: Readonly<Record<string, unknown>>
    readonly earlier: readonly string[]
  },
  outputs: Readonly<Record<string, unknown>>,
  runId: string
) => {
  if (step.action === undefined) return Effect.void
  const missing = stepReferencesOf(step.action, step.earlier).filter((name) => !(name in outputs))
  if (missing.length === 0) return Effect.void
  const names = missing.map((name) => `'${name}'`).join(', ')
  return refused(
    `Step '${String(step.action['name'])}' reads ${names}, which run ${runId} never recorded: the automation changed since. ${FROM_INPUT}`
  )
}

/**
 * The account `--as` names, while it is active, and allowed to start the
 * automation when its trigger is manual: the trigger's `requiredRole` and the
 * automation's `permissions.trigger`, as its own routes judge them.
 */
const starterAccount = (
  app: App,
  automation: Automation,
  data: { readonly trigger: Trigger; readonly start: TestStart | undefined },
  {
    address,
    organization,
  }: { readonly address: string; readonly organization?: string | undefined }
) =>
  Effect.gen(function* () {
    const auth = yield* AuthRepository
    const userId = (yield* auth.findUserIdsByEmails([address])).get(address.toLowerCase())
    const active = userId === undefined ? false : yield* auth.isActiveUser(userId)
    if (userId === undefined || !active) {
      return yield* refused(`No active account holds '${address}'.`)
    }
    if (!(yield* belongsWhereNamed(organization, userId))) {
      return yield* refused(
        `The account '${address}' does not belong to the organisation '${organization}'.`
      )
    }
    if (data.trigger.type === 'manual') {
      const role = (yield* auth.findUserRole(userId))?.role ?? undefined
      const held = yield* organizationRolesHeldBy(userId).pipe(
        whereTestWorks(app, { ...data, starter: userId })
      )
      if (!mayStartAutomationByName(automation, app, role, held)) {
        const required = requiredManualTriggerRole(automation, app)
        return yield* refused(
          `The account '${address}' may not start '${automation.name}': its manual trigger requires the role '${required}'.`
        )
      }
    }
    return userId
  }).pipe(
    Effect.catchTag(['AuthDatabaseError', 'OrganizationDatabaseError'], (error) =>
      refused(`The account '${address}' could not be read: ${String(error.cause)}`)
    )
  )

/** Refuse a test that would work in no organisation, or in one it may not. */
const checkOrganization = (request: AutomationTestRequest, automation: Automation) =>
  testOrganizationRefusal(request.app, automation, {
    named: request.organization,
    tested: request.source.kind === 'run',
  }).pipe(
    Effect.catchTag('OrganizationDatabaseError', (error) =>
      Effect.succeed(`The organisation could not be read: ${String(error.cause)}`)
    ),
    Effect.flatMap((refusal) => (refusal === undefined ? Effect.void : refused(refusal)))
  )

/** What says where the test works: the tested run, or the organisation the test names. */
const startOf = (
  tested: TestStart | undefined,
  organizationId: string | undefined
): TestStart | undefined =>
  tested ??
  (organizationId === undefined
    ? undefined
    : { organizationId, startedByHand: false, triggeredByUserId: null })

/** What the test answers: its result, or that of the one step asked for, as the run's page shows it. */
const outputOf = (step: string | undefined, result: RunAutomationResult): unknown => {
  const output = maskPasswords(
    step === undefined ? result.lastOutput : result.actions[step],
    result.carriedPasswords ?? new Set()
  )
  return result.asItsPageShows === undefined ? output : result.asItsPageShows(output)
}

const notRecorded = (error: { readonly _tag: string }) =>
  new AutomationTestRefused({ message: `The run could not be recorded: ${error._tag}` })

/** The id its runs are recorded under. */
const automationIdOf = (automation: Automation) =>
  resolveAutomationId(automation.name, automation).pipe(Effect.mapError(notRecorded))

/** Run the test (see the module header); refused before anything runs when it would mislead. */
export const testAutomationRun = (
  request: AutomationTestRequest
): Effect.Effect<
  AutomationTestResult,
  AutomationTestRefused | AutomationRunDatabaseError,
  RunRequirements
> =>
  Effect.gen(function* () {
    const automation = yield* automationNamed(request.app, request.automation)
    const step = yield* actionsToRun(automation, request.step)
    const { source, organization } = request
    yield* checkOrganization(request, { ...automation, actions: step.actions })
    const data = yield* dataOf(request.app, automation, source)
    const start = startOf(data.tested, organization)
    if (source.kind === 'run') yield* checkRecorded(step, data.outputs, source.runId)
    const starter =
      request.as === undefined
        ? undefined
        : yield* starterAccount(
            request.app,
            automation,
            { trigger: data.trigger, start },
            { address: request.as, organization }
          )
    const automationId = yield* automationIdOf(automation)
    const result = yield* executeAutomationRun({
      name: automation.name,
      automation: { ...automation, actions: step.actions },
      // Recorded under the trigger name `test`, whatever trigger it reads as.
      trigger: { ...data.trigger, name: 'test' },
      automationId,
      app: request.app,
      triggerData: withoutItsStart(request.app, data.triggerData),
      handlers: defaultActionHandlers,
      // `--as`: a run she started by hand, judged and recorded as hers.
      userId: starter,
      ...(starter === undefined ? {} : { startedByHand: true }),
      seedOutputs: data.outputs,
    }).pipe(
      whereTestWorks(request.app, { start, trigger: data.trigger, starter }),
      underMessageRun(data.messageRunId)
    )
    const rows = yield* (yield* AutomationRunRepository).findStepsByRunId(result.runId)
    return {
      steps: rows.map((row) => ({ name: row.actionName, status: row.status })),
      runId: result.runId,
      status: toApiStatus(result.status),
      output: outputOf(request.step, result),
      error: result.error,
    }
  }).pipe(Effect.withSpan('automations.test-automation-run'))
