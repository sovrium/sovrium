/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Effect } from 'effect'
import { ProcessEnv } from '@/application/ports/services/process-env'
import { TemplateEngine } from '@/application/ports/services/template-engine'
import { withoutMutationId } from '@/application/ports/services/write-context'
import { relativeDateClockAt } from '@/domain/models/app/pages/components/relative-date-filter'
import { serializeDriverRow } from '@/domain/models/app/tables/driver-value-service'
import {
  relationshipFieldNames,
  withStringRecordId,
  withStringRelationshipValues,
} from '@/domain/models/app/tables/record-id-service'
import { findTableByName } from '@/domain/models/app/tables/table-lookup-service'
import { databaseDialectOf } from '@/domain/models/process-env/database/database-dialect'
import { serverNow } from '@/domain/models/process-env/dev-clock'
import { instanceZoneId } from '@/domain/models/process-env/timezone'
import { logError, logWarning } from '@/infrastructure/logging/logger'
import { dispatchAutomationOnce } from './dispatch-automation-trigger'
import { loadPausedAutomationNames, type SharedPauseReading } from './paused-automation-names'
import { withoutAdminOnlyTriggerFields } from './record-trigger-data-permissions'
import {
  anyRecordEntryMayMatch,
  judgeRecordAutomations,
  type RecordEventMatches,
} from './record-trigger-filters'
import { buildRecordTriggerData } from './record-trigger-hydration'
import { identifyRequesterIfAny } from './requester-identity'
import { withRunSheetSummaries } from './run-sheet-summaries'
import type { TriggerData, TriggerRequester } from './resolve-trigger-data'
import type { ExecuteAutomationRunRequirements, RunAutomationResult } from './run-automation'
import type { AutomationPauseRepository } from '@/application/ports/repositories/automations/automation-pause-repository'
import type { CommentRepository } from '@/application/ports/repositories/comment-repository'
import type { DataSourceRepository } from '@/application/ports/repositories/tables/data-source-repository'
import type { OrganizationBoundary } from '@/application/ports/services/organization-boundary'
import type { App } from '@/domain/models/app'
import type { MailOrigin } from '@/domain/models/app/automations/mail-origin-service'

/**
 * Inputs to the record-event trigger.
 *
 * `record` is the freshly created/updated/deleted row, surfaced to actions
 * via `{{trigger.data.record.X}}`. Specs reference the row's `id` to update
 * it back ({{trigger.data.record.id}}), and the row's other fields when
 * conditional logic depends on the new value.
 *
 * `previousRecord` is only meaningful for `update` events. It narrows
 * update-event triggers via the `watchFields` config (only fire when one of
 * the listed fields actually changed), is readable in the trigger's own
 * `condition`, and reaches every run as `{{trigger.data.previousRecord.X}}`.
 * Pass undefined for create/delete events.
 */
export interface TriggerRecordEventInput {
  readonly app: App
  readonly tableName: string
  readonly event: 'create' | 'update' | 'delete' | 'restore'
  readonly record: Record<string, unknown>
  readonly previousRecord?: Record<string, unknown>
  /** The user who triggered the record event (creator/updater). */
  readonly userId?: string
  /** Who made the write, as `{{trigger.user}}`: absent for a guest's write. */
  readonly requester?: TriggerRequester
  /** `requester` completed with email and name; a batch shares one lookup per person. */
  readonly identify?: Effect.Effect<
    TriggerRequester | undefined,
    never,
    CommentRepository | OrganizationBoundary
  >
  /**
   * How many automation writes separate this event from a person's write — 0
   * (the default) for a records API write, N+1 for a write by a step of an
   * N-deep run. Carried into the runs it starts.
   */
  readonly depth?: number
  /** The mail mark of the run whose write emitted the event: the runs it starts carry it. */
  readonly mailOrigin?: MailOrigin
  /**
   * The operational pauses, read on demand; a batch shares one reading for all
   * its events, dropped after a run that ended in a final failure. Absent, the
   * event reads them itself, once.
   */
  readonly pauses?: SharedPauseReading
  /**
   * The turn of one automation's runs inside the write this event belongs to:
   * a batch's events are worked on together, and its runs of one automation
   * go one at a time, each judged against the pauses again when its turn
   * comes. Absent, the event's runs take no other turn.
   */
  readonly inStage?: (automationName: string) => InStage
}

/** `effect`, run in its automation's turn inside one write (`TriggerRecordEventInput.inStage`). */
export type InStage = <A, E, R>(effect: Effect.Effect<A, E, R>) => Effect.Effect<A, E, R>

/**
 * The line one record's events wait in, so its writes start their automations
 * in the order they were made: its table and its id; none for a row with no id.
 */
export const recordLineOf = (
  input: Pick<TriggerRecordEventInput, 'tableName' | 'record'>
): string | undefined => {
  const { id } = input.record
  return typeof id === 'string' || typeof id === 'number'
    ? `record-event:${input.tableName}:${String(id)}`
    : undefined
}

/**
 * Whether a run ended in a final failure: the only end that can pause its
 * automation automatically (`dispatchPostRunFailureEffects`, awaited before the
 * run's dispatch returns). A run held in the queue (`held`) has not ended yet,
 * and a step's retries happen inside its run, so its status is already final.
 */
export const endedInFinalFailure = (result: RunAutomationResult | undefined): boolean =>
  result?.status === 'failure' || result?.status === 'exhausted' || result?.status === 'timed-out'

/**
 * After a run: a final failure's path, awaited inside the dispatch, may have
 * paused the automation, so the batch's next event reads the pauses again.
 */
const staleAfterFinalFailure =
  (pauses: SharedPauseReading | undefined) =>
  (result: RunAutomationResult | undefined): Effect.Effect<void> =>
    pauses !== undefined && endedInFinalFailure(result) ? pauses.stale : Effect.void

/**
 * `dispatch`, unless the automation was paused since the event was judged: a
 * run of the same write before this one may have ended in the final failure
 * that paused it (its reading is then stale, and read again here).
 */
const unlessPausedMeanwhile = (
  pauses: SharedPauseReading | undefined,
  automationName: string,
  dispatch: Effect.Effect<void, never, ExecuteAutomationRunRequirements>
) =>
  pauses === undefined
    ? dispatch
    : Effect.flatMap(pauses.read, (paused) => (paused.has(automationName) ? Effect.void : dispatch))

/**
 * One matching automation's run for the event, in its automation's turn when
 * the event belongs to a write worked on together (`inStage`).
 */
const dispatchMatch = (
  input: TriggerRecordEventInput,
  match: {
    readonly automation: NonNullable<App['automations']>[number]
    readonly trigger: Parameters<typeof dispatchAutomationOnce>[0]['trigger']
    readonly triggerData: TriggerData
  }
) => {
  const dispatch = dispatchAutomationOnce({
    ...match,
    app: input.app,
    userId: input.userId,
    recordEventDepth: input.depth ?? 0,
    ...(input.mailOrigin === undefined ? {} : { mailOrigin: input.mailOrigin }),
  }).pipe(Effect.flatMap(staleAfterFinalFailure(input.pauses)))
  return input.inStage === undefined
    ? dispatch
    : input.inStage(match.automation.name)(
        unlessPausedMeanwhile(input.pauses, match.automation.name, dispatch)
      )
}

/** No automation paused: the set the match is first judged against. */
const NO_PAUSES: ReadonlySet<string> = new Set<string>()

/**
 * The record and the pre-update row as an action reads them. Both carry the id
 * as the records API names it — a string on every event, where the delete road
 * hands over a driver row whose serial id is a number — and the raw pre-update
 * row has its dates read as the record's own values are:
 * `{{trigger.data.previousRecord.<date>}}` reads the day on both engines, not a
 * PostgreSQL `Date`.
 */
const readableRecords = (
  input: TriggerRecordEventInput
): {
  readonly record: Readonly<Record<string, unknown>>
  readonly previousRecord: Readonly<Record<string, unknown>> | undefined
} => {
  // A relationship value is the related record's id, and reads as a string too.
  const links = relationshipFieldNames(findTableByName(input.app.tables, input.tableName))
  // A sheet reaches a run as its summary: never a cell, never the server's log of edits.
  const summarised = (row: Readonly<Record<string, unknown>>) =>
    withRunSheetSummaries(input.app, input.tableName, row)
  return {
    record: summarised(withStringRelationshipValues(withStringRecordId(input.record), links)),
    previousRecord:
      input.previousRecord === undefined
        ? undefined
        : summarised(
            withStringRelationshipValues(
              withStringRecordId(serializeDriverRow(input.previousRecord, input)),
              links
            )
          ),
  }
}

/** The trigger data with the person whose write fired the event, when one is named. */
const withRequester = <A extends object>(
  input: Pick<TriggerRecordEventInput, 'identify' | 'requester' | 'app'>,
  rows: A
) =>
  Effect.map(
    input.identify ?? identifyRequesterIfAny(input.requester, input.app.languages),
    (requester) => (requester === undefined ? rows : { ...rows, requester })
  )

/**
 * A trigger condition whose pattern was not judged did not fire its trigger:
 * one warning each, naming the automation, the condition and the reason, and
 * no pattern and no record value.
 */
const warnUnjudged = (unjudged: RecordEventMatches['unjudged']): Effect.Effect<void> =>
  Effect.sync(() =>
    unjudged.forEach(({ automation, condition, reason }) => {
      logWarning(
        `[automation:record-event] automation '${automation}' did not start: condition ${String(condition)} of its record trigger was not judged (${reason})`
      )
    })
  )

/**
 * The engine the app's views run on, and the clock of this write: a relative
 * date (`$today`) in a watched view's filter reads as of the write.
 */
const writeContext = Effect.gen(function* () {
  const env = yield* ProcessEnv
  return {
    dialect: databaseDialectOf(env),
    clock: relativeDateClockAt(serverNow(env), instanceZoneId(env)),
  }
})

/**
 * What the event is judged against, or `undefined` when no automation may match
 * it. Table, event and watchFields first, before any read: a pause only ever
 * narrows a match, so an event nothing could match unpaused reads no pause and
 * costs no expansion. Only then are the pauses read (the batch's shared
 * reading, or one of its own).
 */
const mayMatchInput = (
  input: TriggerRecordEventInput,
  record: Readonly<Record<string, unknown>>,
  previousRecord: Readonly<Record<string, unknown>> | undefined
) =>
  Effect.gen(function* () {
    const { app, tableName, event } = input
    const context = yield* writeContext
    const unpaused = { app, tableName, event, record, previousRecord, ...context }
    if (!anyRecordEntryMayMatch({ ...unpaused, pausedNames: NO_PAUSES })) return undefined
    const pausedNames = yield* input.pauses?.read ?? loadPausedAutomationNames
    const matchInput = { ...unpaused, pausedNames }
    return anyRecordEntryMayMatch(matchInput) ? matchInput : undefined
  })

/**
 * Fire every record-triggered automation matching the event: the (table, event)
 * tuple, then `watchFields` on an update, then the optional `condition` group
 * against the expanded post-mutation record (and the pre-mutation one on an
 * update). Each run receives those rows without their admin-only fields.
 * Errors are absorbed at the boundary: the record endpoint answers regardless of
 * the automation outcome, and the run row records the failure.
 */
export const triggerRecordEventAutomations = (
  input: TriggerRecordEventInput
): Effect.Effect<
  void,
  never,
  | ExecuteAutomationRunRequirements
  | CommentRepository
  | OrganizationBoundary
  | DataSourceRepository
  | AutomationPauseRepository
  | OrganizationBoundary
> =>
  Effect.gen(function* () {
    const { app, tableName } = input
    const { record, previousRecord } = readableRecords(input)
    const matchInput = yield* mayMatchInput(input, record, previousRecord)
    if (matchInput === undefined) return
    const templates = yield* TemplateEngine

    // The condition reads the expanded rows a step reads, before the
    // admin-only fields are removed: it is never stored.
    const hydrated = yield* buildRecordTriggerData({ ...input, record, previousRecord })
    const { matches: matching, unjudged } = judgeRecordAutomations(matchInput, {
      record: hydrated.record,
      previousRecord: hydrated.previousRecord,
      templates,
    })
    yield* warnUnjudged(unjudged)
    if (matching.length === 0) return

    const rows = withoutAdminOnlyTriggerFields(app, tableName, hydrated)
    const triggerData = yield* withRequester(input, rows)

    // One after another, in declaration order: a later run reads what an earlier one wrote.
    yield* Effect.forEach(
      matching,
      ({ automation, trigger }) =>
        dispatchMatch(input, { automation, trigger, triggerData: triggerData as TriggerData }),
      { concurrency: 1, discard: true }
    )
  }).pipe(
    // A run a record trigger starts is not the writer's: its writes are anyone else's change.
    withoutMutationId,
    Effect.catchCause((cause) =>
      Effect.sync(() => {
        logError('[automation:record-event] dispatch failure', cause)
      })
    ),
    Effect.withSpan('automations.trigger-record-event-automations')
  )
