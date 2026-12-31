/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The ONE path a records-API update takes, from the row as it stood to the
 * last side effect of the write.
 *
 * Every door that updates one record — the records API's PATCH, the native
 * form, a form edit link, the MCP tool, the AI chat (once per row) and an
 * automation step — runs this program, each behind its own authorization.
 * Whether or not a record-update automation watches the table, an update runs
 * this one program, so the side effects cannot differ between the two cases —
 * a file the record let go, for one, is removed in both.
 *
 * The order is fixed, and the unit tests pin it:
 *
 *  0. clean the values and check their formats (`record-write-values.ts`)
 *  1. read the operational pauses — is a record-update automation armed?
 *  2. read the row as it stands (it feeds the rules and steps 3, 5, 6 and 8)
 *  2b. judge the table's business rules on the stored row and the change —
 *     after every permission was judged by the door, so a caller who cannot
 *     reach the row was answered 404 before any rule speaks
 *  3. stamp `published_at` on first publication
 *  4. write — the rules judged again INSIDE its transaction, on the row as it
 *     stands there, the SQLite AI drafts merged on that row, and the lock token
 *     compared — recording its deliveries
 *  5. dispatch the armed automations, with the previous row for `watchFields` as the write saw it
 *  6. deliver the webhook deliveries the write recorded
 *  7. signal the AI-compute write phase, detached, judged on the row the write's
 *     transaction read (`record-update-judged-row.ts`)
 *  8. remove the stored files the write let go, once the road's own right and
 *     the other records allow it (`remove-files-let-go.ts`)
 *
 * Steps 6–8 run only when the write touched a row.
 */

import { Effect } from 'effect'
import { afterCommit } from '@/application/ports/contracts/after-commit'
import { refinementRequesterOf } from '@/application/ports/contracts/refinement-requester'
import { signalAiComputeWritePhase } from '@/application/use-cases/ai/enqueue-refinement'
import { acceptedProposalsOf } from '@/application/use-cases/ai/proposal-acceptance'
import { loadPausedAutomationNames } from '@/application/use-cases/automations/paused-automation-names'
import { startInTrackedBackground } from '@/application/use-cases/automations/tracked-background'
import {
  removeFilesLetGo,
  type FileRemovalRight,
} from '@/application/use-cases/buckets/remove-files-let-go'
import { cleanStoredRichTextRow } from '@/domain/models/app/tables/record-transformer-service'
import { judgedWriterOf, type RulesWriter } from '@/domain/models/app/tables/rules-writer-service'
import { findTableByName } from '@/domain/models/app/tables/table-lookup-service'
import { previousRowAsWritten } from '@/domain/models/app/tables/update-previous-row-service'
import { hasArmedUpdateTrigger } from './armed-update-trigger'
import { prepareRowOpRuleJudge } from './permissions/business-rule-gate'
import { storedRowOf } from './record-stored-row'
import { aiDraftsOn, rowAsTheWriteRead } from './record-update-judged-row'
import {
  collectReplacedAttachments,
  readPreviousLinkLists,
  readReplacedRow,
} from './record-update-replaced'
import { asRecordWrite, deliverRecordWebhooks } from './record-webhook-outbox'
import { checkedWriteValues, writerMaskedChange } from './record-write-values'
import { judgedAsOneWrite } from './write-as-one'
import { updateRecordProgram } from './write-record-programs'
import type { LinkReader } from './linked-row-visibility'
import type { UserSession } from '@/application/ports/contracts/user-session'
import type {
  InTransactionDrafts,
  InTransactionRuleJudge,
} from '@/application/ports/repositories/tables/in-transaction-rule-judge'
import type { AutomationFiberBridge } from '@/application/ports/services/automation-fiber-bridge'
import type {
  DeliveryMode,
  OutboxedWrite,
  RecordWebhookDispatcher,
} from '@/application/ports/services/record-webhook-dispatcher'
import type { StorageService } from '@/application/ports/services/storage-service'
import type { TriggerRequester } from '@/application/use-cases/automations/resolve-trigger-data'
import type { TriggerRecordEventInput } from '@/application/use-cases/automations/trigger-record-event'
import type { FilesNamedBy } from '@/application/use-cases/buckets/files-named-by'
import type { JudgedFile } from '@/application/use-cases/buckets/stored-file-removal-right'
import type { DataProtectionBlockedError } from '@/domain/errors/data-protection-blocked-error'
import type { App } from '@/domain/models/app'
import type { AuditContext } from '@/domain/models/app/tables/activity-entry-names-service'

/** A row as the driver returns it: column name → stored value. */
export type StoredRow = Readonly<Record<string, unknown>>

/** The write's answer: the record as the writer may read it, or `{}` for no row. */
export type UpdatedRecord = Effect.Success<ReturnType<typeof updateRecordProgram>>

/** Everything one update needs to know about the caller and the change. */
export interface RecordUpdateInput {
  readonly session: Readonly<UserSession>
  readonly app: App
  readonly tableName: string
  readonly recordId: string
  /** The fields the caller may write, as they asked to write them. */
  readonly fields: StoredRow
  readonly filesNamedBy: FilesNamedBy // who names the files the change stores
  /** The caller's role, which judges the echo; absent for a write no person made. */
  readonly userRole?: string
  /** Who made the write, as the automations' `trigger.user`: absent for a write no person made. */
  readonly requester?: TriggerRequester
  /** The caller's groups: a field read grant may name a group. */
  readonly userGroups?: readonly string[]
  /** Whom the table's rules judge the write as, when a caller role judges nothing else of it: an automation's step. */
  readonly rulesWriter?: RulesWriter | undefined
  /** The reader the write's echo judges link targets as. */
  readonly linkReader?: LinkReader
  /** The `updatedAt` the caller last read, when it sent one. */
  readonly expectedUpdatedAt?: string
  /** The surface the change is recorded as made through (a form edit link). */
  readonly auditContext?: AuditContext
  /** `replace`: a many-to-many list is the whole set kept, not links to add. */
  readonly linkLists?: 'replace'
  /** Whether the runtime engine is SQLite, which has no BEFORE trigger for the AI baseline. */
  readonly isSqlite: boolean
  /** Whether the write waits for its webhook deliveries; unnamed, the caller's receipt decides. */
  readonly deliveryMode?: DeliveryMode
  /**
   * What becomes of the stored files the write lets go, stated by every road:
   * removed as the one who acts may delete them, once nothing names them
   * (`remove-files-let-go.ts`), or kept. An automation step keeps them.
   */
  readonly replacedFiles: 'keep' | FileRemovalRight
  /** Also forgets a replaced file's derived variants; the storage does on every delete already. */
  readonly forgetDerivedVariants?: ((key: string) => void) | undefined
  /** The request origin, for the attachment URLs of the echo. */
  readonly origin?: string
  /** Whether writing a reviewed AI field's waiting proposal accepts it (a person's update door only). */
  readonly acceptsProposals?: boolean
}

/**
 * The steps the orchestration is made of, each one bound to its port by
 * {@link updateRecordWithSideEffects}. Separated so the ORDER is a unit-testable
 * property rather than a reading of the code.
 */
export interface RecordUpdateSteps<E, R, RD = never, RA = never> {
  readonly loadPausedNames: Effect.Effect<ReadonlySet<string>, never, R>
  /**
   * The row as it stood, `undefined` when there is none. A read that fails
   * fails the update: its rules cannot be judged, so it is never written.
   */
  readonly readRow: Effect.Effect<StoredRow | undefined, E, R>
  /**
   * Refuse a change the table's business rules forbid, judged on the row as it
   * stood, and answer those rules for the write to judge again inside its
   * transaction (`undefined` for a table without rules).
   */
  readonly authorizeRules: (
    previous: StoredRow | undefined,
    fields: StoredRow
  ) => Effect.Effect<InTransactionRuleJudge | undefined, E, R>
  /** The row as it stood, with the many-to-many links the change names as they stood. */
  readonly readPreviousLinks: (previous: StoredRow) => Effect.Effect<StoredRow, never, R>
  /** Write the change, `judge` and `draftsOn` reading the row inside the write's transaction. */
  readonly write: (
    fields: StoredRow,
    judge: InTransactionRuleJudge | undefined,
    draftsOn?: InTransactionDrafts
  ) => Effect.Effect<OutboxedWrite<UpdatedRecord>, E, R | RD>
  readonly dispatchAutomations: (input: TriggerRecordEventInput) => Effect.Effect<void, never, RA>
  readonly deliverWebhooks: (deliveryIds: readonly string[]) => Effect.Effect<void, never, RD>
  readonly signalAiCompute: (
    record: StoredRow,
    old: StoredRow | undefined
  ) => Effect.Effect<void, never, R>
  readonly removeLetGo: (files: readonly JudgedFile[]) => Effect.Effect<void, never, R>
}

/** The table an update addresses, in the app that declares it. */
export interface UpdateScope {
  readonly app: App
  readonly tableName: string
}

const tableOf = ({ app, tableName }: UpdateScope) => findTableByName(app.tables, tableName)

/**
 * Auto-`published_at` convention: a table with a `single-select` `status` and a
 * `datetime` `published_at` gets `published_at` stamped the FIRST time `status`
 * becomes `'published'`. A value the caller sent always wins, and re-saving a
 * row that is already published keeps its original publication date.
 */
export function applyPublishedAtConvention(
  scope: UpdateScope,
  previous: StoredRow | undefined,
  fields: StoredRow,
  nowIso: string
): StoredRow {
  const declared = tableOf(scope)?.fields ?? []
  const hasStatus = declared.some((f) => f.name === 'status' && f.type === 'single-select')
  const hasPublishedAt = declared.some((f) => f.name === 'published_at' && f.type === 'datetime')
  if (!hasStatus || !hasPublishedAt) return fields
  if (fields['status'] !== 'published' || 'published_at' in fields) return fields
  if (previous?.['status'] === 'published') return fields
  return { ...fields, published_at: nowIso }
}

/**
 * A write that touched a row: the record as its writer may read it — system
 * fields at the root, the user fields under `fields` (and flat at the root).
 */
export interface WrittenRecord {
  readonly id: string
  readonly fields: StoredRow
  readonly createdAt: string
  readonly updatedAt: string
}

/** Whether the write touched a row — a pure many-to-many PATCH of a missing row answers `{}`. */
const isWritten = (updated: UpdatedRecord): updated is UpdatedRecord & WrittenRecord =>
  Object.keys(updated).length > 0

/** The written record as a flat field map with its id — what automations read. */
export function flattenUpdatedRecord(updated: WrittenRecord): StoredRow {
  return { id: updated.id, ...updated.fields }
}

/**
 * The update, in the order the module header documents, over abstract steps.
 * Resolves to the written record, or `undefined` when the write touched no row.
 */
export function orchestrateRecordUpdate<E, R, RD = never, RA = never>(
  input: Pick<
    RecordUpdateInput,
    'app' | 'tableName' | 'fields' | 'isSqlite' | 'requester' | 'userRole' | 'userGroups'
  > & {
    readonly userId: string
    readonly nowIso: string // when the update happens, as an ISO 8601 instant
  },
  steps: RecordUpdateSteps<E, R, RD, RA>
): Effect.Effect<WrittenRecord | undefined, E | DataProtectionBlockedError, R | RD | RA> {
  const { app, tableName } = input
  return Effect.gen(function* () {
    const armed = hasArmedUpdateTrigger(input, yield* steps.loadPausedNames)
    const previous = yield* steps.readRow
    const sent = yield* writerMaskedChange(input, previous) // a masked text: kept as sent back, refused edited
    const judge = yield* steps.authorizeRules(previous, sent)
    const fields = applyPublishedAtConvention(input, previous, sent, input.nowIso)
    const draftsOn = aiDraftsOn(input, fields, input.isSqlite)
    // A run reads the links as they stood, so they are read before the write.
    const before =
      armed && previous !== undefined ? yield* steps.readPreviousLinks(previous) : previous
    const written = yield* steps.write(fields, judge, draftsOn)
    const updated = written.value
    // Started once the write committed: at once, or after the enclosing unit's commit.
    yield* afterCommit(
      Effect.gen(function* () {
        if (armed) {
          const record = isWritten(updated) ? storedRowOf(updated) : {}
          const seen = previousRowAsWritten({ tableName, before, record, changes: written.changes })
          yield* steps.dispatchAutomations({
            ...{ app, tableName, event: 'update', record },
            ...(seen === undefined
              ? {}
              : { previousRecord: { ...cleanStoredRichTextRow(seen, { app, tableName }) } }),
            userId: input.userId,
            ...(input.requester === undefined ? {} : { requester: input.requester }),
          })
        }
        if (!isWritten(updated)) return
        yield* steps.deliverWebhooks(written.deliveryIds)
        // The incoming map for override detection is the caller's own, pre-baseline,
        // judged against the row as the write's own transaction read it.
        const record = flattenUpdatedRecord(updated)
        const { changes } = written
        const judged = rowAsTheWriteRead({ tableName, before: previous, record, changes })
        yield* steps.signalAiCompute(record, judged)
        if (previous !== undefined) {
          yield* steps.removeLetGo(collectReplacedAttachments(input, previous, fields))
        }
      })
    )
    return isWritten(updated) ? updated : undefined
  }).pipe(Effect.withSpan('tables.orchestrate-record-update', { attributes: { tableName } }))
}

type AutomationDispatch<RA> = (input: TriggerRecordEventInput) => Effect.Effect<void, never, RA>

/** What an update fails with: the read's and the write's own errors, and a business rule's refusal. */
type UpdateError =
  | Effect.Error<ReturnType<typeof readReplacedRow>>
  | Effect.Error<ReturnType<typeof updateRecordProgram>>
  | Effect.Error<ReturnType<ReturnType<typeof updateRulesStep>>>

/** What the update's own steps run on — the automations' dispatch aside. */
type UpdateRequirements =
  | Effect.Services<ReturnType<typeof readReplacedRow>>
  | Effect.Services<ReturnType<ReturnType<typeof readPreviousLinkLists>>>
  | Effect.Services<ReturnType<typeof updateRecordProgram>>
  | Effect.Services<typeof loadPausedAutomationNames>
  | Effect.Services<ReturnType<typeof signalAiComputeWritePhase>>
  | AutomationFiberBridge
  | Effect.Services<ReturnType<ReturnType<typeof updateRulesStep>>>
  | Effect.Services<ReturnType<typeof removeFilesLetGo>>
  | StorageService

/**
 * The rules' step of an update: the row as it stood and the change as sent,
 * the caller's role read against `exemptRoles`; the same rules then go to the
 * write. A row that does not exist is left to the write (not found).
 */
const updateRulesStep =
  (input: RecordUpdateInput) => (previous: StoredRow | undefined, fields: StoredRow) => {
    const { app, tableName, recordId, session, linkLists } = input
    return prepareRowOpRuleJudge(
      { app, tableName, userId: session.userId, ...judgedWriterOf(input) },
      { op: 'update', recordId, change: fields, replacesLinks: linkLists === 'replace' },
      Effect.succeed(previous)
    ).pipe(Effect.withSpan('tables.update-rules-step', { attributes: { tableName } }))
  }

/**
 * One update with every side effect it carries, its record automations started by
 * `dispatchAutomations`: the records API's own dispatch for every road but an
 * automation step, which hands its run's record-event channel (see
 * `record-write-roads.ts`). Its values pass the rules every record write obeys
 * first (`record-write-values.ts`): a `rich-text` value is stored cleaned, a
 * malformed `email` or `url` refuses the update before the row is read. Fails
 * with that refusal or the write's own errors.
 */
export function updateRecordVia<RA>(input: RecordUpdateInput, dispatch: AutomationDispatch<RA>) {
  return checkedWriteValues(input.app, input.tableName, input.fields).pipe(
    Effect.flatMap((fields) => updateCheckedRecord({ ...input, fields }, dispatch)),
    Effect.withSpan('tables.update-record-via', { attributes: { tableName: input.tableName } })
  )
}

/** {@link updateRecordVia} once its values passed the rules, the proposals it accepts read first. */
function updateCheckedRecord<RA>(input: RecordUpdateInput, dispatch: AutomationDispatch<RA>) {
  const accepting = input.acceptsProposals === true ? input.userRole : undefined
  return Effect.flatMap(acceptedProposalsOf({ ...input, userRole: accepting }), (fields) =>
    updateAcceptingRecord(input, dispatch, fields)
  )
}

/** {@link updateCheckedRecord} with the proposals it accepts (`accepted`) decided. */
function updateAcceptingRecord<RA>(
  input: RecordUpdateInput,
  dispatchAutomations: AutomationDispatch<RA>,
  accepted: ReadonlySet<string>
) {
  const { session, app, tableName, recordId } = input
  const requesterId = refinementRequesterOf(session.userId, input.requester?.id)
  return orchestrateRecordUpdate<UpdateError, UpdateRequirements, RecordWebhookDispatcher, RA>(
    { ...input, userId: session.userId, nowIso: new Date().toISOString() },
    {
      loadPausedNames: loadPausedAutomationNames,
      readRow: readReplacedRow(input),
      readPreviousLinks: readPreviousLinkLists(input),
      authorizeRules: updateRulesStep(input),
      write: (fields, judge, draftsOn) =>
        updateRecordProgram(session, tableName, recordId, {
          ...{ fields, app, judge, draftsOn, filesNamedBy: input.filesNamedBy },
          ...(input.userRole === undefined ? {} : { userRole: input.userRole }),
          ...(input.userGroups === undefined ? {} : { userGroups: input.userGroups }),
          ...(input.linkReader === undefined ? {} : { linkReader: input.linkReader }),
          ...(input.expectedUpdatedAt === undefined
            ? {}
            : { expectedUpdatedAt: input.expectedUpdatedAt }),
          ...(input.auditContext === undefined ? {} : { auditContext: input.auditContext }),
          ...(accepted.size === 0 ? {} : { acceptedProposals: [...accepted] }),
          ...(input.linkLists === undefined ? {} : { linkLists: input.linkLists }),
          ...(input.origin === undefined ? {} : { origin: input.origin }),
        }).pipe(asRecordWrite(app, tableName, requesterId, { incoming: input.fields, accepted })),
      dispatchAutomations,
      deliverWebhooks: (deliveryIds) => deliverRecordWebhooks(app, deliveryIds, input.deliveryMode),
      // In the tracked background: the enqueue and its status writes outlive the request,
      // drain with the server, and read the same `AiService` this program was provided.
      signalAiCompute: (record, old) =>
        startInTrackedBackground(
          'ai-compute',
          signalAiComputeWritePhase({
            ...{ app, tableName, op: 'update', recordId, incoming: input.fields },
            ...{ old, record, requesterId, accepted },
          })
        ),
      removeLetGo: (files) => {
        const { replacedFiles: right, forgetDerivedVariants } = input
        return right === 'keep' || files.length === 0
          ? Effect.void
          : removeFilesLetGo({ app, files, right, forgetDerivedVariants })
      },
    }
  ).pipe(
    judgedAsOneWrite(app, tableName, session.userId),
    Effect.withSpan('tables.update-record-with-side-effects', { attributes: { tableName } })
  )
}
