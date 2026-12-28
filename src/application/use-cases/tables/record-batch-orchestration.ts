/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The ONE path each bulk write takes — batch create, update, delete and
 * restore, and upsert — with the side effects it carries, whichever road it
 * came through: the records API's batch and upsert endpoints, the CSV import,
 * the native bulk forms and an automation's batch steps. Each road keeps its
 * own authorization; this program authorizes nothing.
 *
 * A bulk write of N rows carries the side effects of N single-row writes: one
 * record event per row, in the record vocabulary (`create`, `update`,
 * `delete`, `restore`) — never one batch envelope, so a webhook receiver and
 * an automation read one record per event whatever road wrote it. The order is
 * fixed, and the unit tests pin it:
 *
 *  0. clean every row's values and check their formats (`record-write-values.ts`),
 *     then judge the table's business rules on every row: one malformed
 *     address or one broken rule refuses the whole batch, nothing written
 *     (`batch-business-rules.ts`)
 *  1. write, recording the table's webhook deliveries for every committed row
 *     in the same transaction (create: the SQLite AI-compute baseline merged
 *     into every row first)
 *  2. the write's own follow-up (update: signal the AI columns the caller wrote
 *     by hand, detached; delete: a failure is logged, then reported)
 *  3. dispatch the table's record automations, one event per committed row —
 *     in a tracked background fiber, so the call answers as fast as before
 *  4. deliver the webhook deliveries the write recorded, in the background too
 *  5. log one line: the rows written, the deliveries and the events queued
 *
 * A CSV import into a table declaring `import: { fireEvents: false }` is the
 * one bulk write that records no delivery and skips steps 3 and 4 — the
 * realtime change stream still announces its rows.
 */

import { Effect } from 'effect'
import { refinementRequesterOf } from '@/application/ports/contracts/refinement-requester'
import { TableRepository } from '@/application/ports/repositories/tables/table-repository'
import {
  signalAiComputeForBatchCreate,
  signalAiComputeForBatchUpdate,
  signalAiComputeForRows,
} from '@/application/use-cases/ai/batch-refinement-signals'
import { type AiComputeBatchWrite } from '@/application/use-cases/ai/enqueue-refinement'
import { acceptedByRecordOf } from '@/application/use-cases/ai/proposal-acceptance'
import {
  incomingById,
  incomingByMergeFields,
  incomingByPosition,
} from '@/application/use-cases/ai/refinement-marks'
import { startRecordEventAutomationsInBackground } from '@/application/use-cases/automations/record-event-background'
import { isBusinessRuleViolationError, type DatabaseError } from '@/domain/errors'
import { maskedFieldNamesFor } from '@/domain/models/app/tables/field-read-filter-service'
import { findTableByName } from '@/domain/models/app/tables/table-lookup-service'
import { logError } from '@/infrastructure/logging/logger'
import {
  authorizeBatchCreateRules,
  authorizeBatchDeleteRules,
  authorizeBatchRestoreRules,
  authorizeBatchUpdateRules,
  authorizeUpsertRules,
} from './batch-business-rules'
import {
  batchCreateProgram,
  batchDeleteProgram,
  batchRestoreProgram,
  batchUpdateProgram,
  upsertProgram,
} from './batch-operations'
import { withBatchDependencyMoves } from './date-dependency-moves'
import {
  boundSteps,
  bulkInput,
  outboxed,
  refusedPastDepth,
  ruleScope,
  signalOnceCommitted,
} from './record-batch-steps'
import { orchestrateBulkWrite } from './record-bulk-write-order'
import { engineMergesAiBaseline, mergeCreateAiBaseline } from './record-create-orchestration'
import { fieldsOfRows } from './record-event-loop-gate'
import { mergeAiBaseline } from './record-update-judged-row'
import { bothJudges, upsertRowsAsWritten } from './record-upsert-masked-echoes'
import { checkedWriteRows, writerMaskedChange } from './record-write-values'
import type { LinkReader } from './linked-row-visibility'
import type { BatchScope } from './record-batch-steps'
import type { StoredRow } from './record-update-orchestration'
import type { UpsertRowDrafter } from '@/application/ports/repositories/tables/batch-repository'
import type { OrganizationBoundary } from '@/application/ports/services/organization-boundary'
import type { FilesNamedBy } from '@/application/use-cases/buckets/files-named-by'
import type { DataProtectionBlockedError } from '@/domain/errors/data-protection-blocked-error'

/** A bulk write that echoes the records it wrote. */
interface EchoingBatch extends BatchScope {
  /** Who names the files the rows store, stated by every road: asked on the rows as stored. */
  readonly filesNamedBy: FilesNamedBy
  readonly returnRecords?: boolean
  /** Whose read rules judge the rows the batch links to. */
  readonly linkReader: LinkReader
}

/** Create a batch of records and run the side effects a batch create carries. */
export function batchCreateWithSideEffects(
  input: EchoingBatch & {
    /** The validated fields of each row, as the caller asked to write them. */
    readonly rows: readonly StoredRow[]
  }
) {
  const { session, app, tableName, linkReader, filesNamedBy } = input
  const write = checkedWriteRows(app, tableName, input.rows).pipe(
    Effect.tap((rows) => authorizeBatchCreateRules(ruleScope(input), rows)),
    Effect.zip(engineMergesAiBaseline),
    Effect.flatMap(([rows, isSqlite]) =>
      batchCreateProgram({
        ...{ session, tableName, app, linkReader, filesNamedBy },
        recordsData: rows.map((fields) => ({
          ...mergeCreateAiBaseline(input, fields, isSqlite),
        })),
        ...(input.returnRecords === undefined ? {} : { returnRecords: input.returnRecords }),
      })
    ),
    outboxed(input, 'write', incomingByPosition(input.rows)),
    Effect.tap(({ changes }) =>
      signalOnceCommitted(
        signalAiComputeForBatchCreate({
          ...input,
          changes,
          requesterId: refinementRequesterOf(input.session.userId, input.requester?.id),
        })
      )
    )
  )
  return refusedPastDepth(
    input,
    [{ event: 'create' }],
    orchestrateBulkWrite(bulkInput(input), boundSteps(input, write))
  ).pipe(Effect.withSpan('tables.batch-create-with-side-effects', { attributes: { tableName } }))
}

/**
 * A batch update's records, less each field the writer reads masked whose sent
 * value is the masked text of the stored one: sending rows back as read keeps
 * the stored values, and a masked text sent back edited refuses the batch. The stored rows are read only when a sent field is one
 * she reads masked.
 */
const withoutBatchMaskedEchoes = <T extends { readonly id: string; readonly fields: StoredRow }>(
  input: BatchScope & { readonly records: readonly T[]; readonly linkReader: LinkReader }
): Effect.Effect<
  readonly T[],
  DatabaseError | DataProtectionBlockedError,
  TableRepository | OrganizationBoundary
> => {
  const callers = [{ role: input.linkReader.role, groups: input.userGroups ?? [] }]
  const masked = maskedFieldNamesFor(input.app, input.tableName, callers)
  const touches = input.records.some((record) =>
    Object.keys(record.fields).some((field) => masked.has(field))
  )
  if (!touches) return Effect.succeed(input.records)
  return Effect.forEach(input.records, (record) =>
    Effect.gen(function* () {
      const repo = yield* TableRepository
      const stored = yield* repo.getRecord(input.session, input.tableName, record.id)
      const write = { app: input.app, tableName: input.tableName, fields: record.fields }
      const writer = { userRole: input.linkReader.role, userGroups: input.userGroups ?? [] }
      const fields = yield* writerMaskedChange({ ...write, ...writer }, stored ?? undefined)
      return { ...record, fields }
    })
  )
}

/** A batch update's rows, without their masked echoes, checked as every write is. */
const checkedUpdateRows = <T extends { readonly id: string; readonly fields: StoredRow }>(
  input: BatchScope & { readonly records: readonly T[]; readonly linkReader: LinkReader }
) =>
  Effect.flatMap(withoutBatchMaskedEchoes(input), (records) =>
    Effect.map(
      checkedWriteRows(
        input.app,
        input.tableName,
        records.map((record) => record.fields)
      ),
      (rows) => records.map((record, index) => ({ id: record.id, fields: { ...rows[index] } }))
    )
  )

/** A batch update's records: each id with exactly the fields the caller may write. */
type BatchUpdateInput = EchoingBatch & {
  readonly records: readonly (AiComputeBatchWrite & { readonly id: string })[]
  /** Whether writing a waiting proposal accepts it: the records API's batch door only. */
  readonly acceptsProposals?: boolean
}

/** Update a batch of records and run the side effects a batch update carries. */
export function batchUpdateWithSideEffects(input: BatchUpdateInput) {
  const scope = { app: input.app, tableName: input.tableName, userGroups: input.userGroups }
  const accepting = input.acceptsProposals === true ? input.requester?.role : undefined
  const accepted = acceptedByRecordOf({ ...scope, userRole: accepting }, input.records)
  return Effect.flatMap(accepted, (byRecord) => batchUpdateAccepting(input, byRecord)).pipe(
    Effect.withSpan('tables.batch-update-with-side-effects-accepting', {
      attributes: { tableName: input.tableName },
    })
  )
}

/** {@link batchUpdateWithSideEffects} with the proposals each record accepts decided. */
function batchUpdateAccepting(
  input: BatchUpdateInput,
  acceptedProposals: Readonly<Record<string, readonly string[]>>
) {
  const { session, app, tableName, linkReader, filesNamedBy } = input
  const acceptedOf = (recordId: string): ReadonlySet<string> =>
    new Set(acceptedProposals[recordId] ?? [])
  const write = checkedUpdateRows(input).pipe(
    Effect.flatMap((recordsData) =>
      Effect.map(authorizeBatchUpdateRules(ruleScope(input), recordsData), (judge) => ({
        recordsData,
        judge,
      }))
    ),
    Effect.flatMap(({ recordsData, judge }) =>
      batchUpdateProgram({
        ...{ session, tableName, app, linkReader, recordsData, judge, acceptedProposals },
        ...{ filesNamedBy },
        ...(input.returnRecords === undefined ? {} : { returnRecords: input.returnRecords }),
      })
    ),
    outboxed(input, 'write', incomingById(input.records), acceptedOf),
    // SQLite refines in process: each record whose source changed is refined, as a single update
    // is, once the write committed (after the enclosing unit's commit when it joined one).
    Effect.tap(({ changes }) =>
      signalOnceCommitted(
        signalAiComputeForBatchUpdate({
          ...input,
          changes,
          requesterId: refinementRequesterOf(input.session.userId, input.requester?.id),
          acceptedOf,
        })
      )
    )
  )
  const fields = fieldsOfRows(input.records.map((record) => record.fields))
  const updated = refusedPastDepth(
    input,
    [{ event: 'update', fields }],
    // A value typed into an AI field reads `skipped` through the write's own
    // marks and `signalAiComputeForBatchUpdate`, both comparing it with the row
    // as it stood: a value sent back unchanged is not typed.
    orchestrateBulkWrite(bulkInput(input), boundSteps(input, write))
  )
  // The records its table's date dependencies move, in the same write.
  return withBatchDependencyMoves(input, updated, (event) =>
    startRecordEventAutomationsInBackground([event])
  ).pipe(Effect.withSpan('tables.batch-update-with-side-effects', { attributes: { tableName } }))
}

/** Delete a batch of records — to the trash, or for good — and log a failure. */
export function batchDeleteWithSideEffects(
  input: BatchScope & { readonly ids: readonly string[]; readonly permanent: boolean }
) {
  const { session, app, tableName, ids, permanent } = input
  const write = authorizeBatchDeleteRules(ruleScope(input), ids, permanent).pipe(
    Effect.flatMap((judge) =>
      batchDeleteProgram(session, tableName, ids, { permanent, app, judge })
    ),
    outboxed(input)
  )
  return refusedPastDepth(
    input,
    [{ event: 'delete' }],
    orchestrateBulkWrite(bulkInput(input), {
      ...boundSteps(input, write),
      // A rule refusing the delete is the caller's answer, not a failure to log.
      reportFailure: (error: unknown) =>
        isBusinessRuleViolationError(error)
          ? Effect.void
          : Effect.sync(() =>
              logError(`[tables] batch ${permanent ? 'hard-' : 'soft-'}delete failed`, error)
            ),
    })
  ).pipe(Effect.withSpan('tables.batch-delete-with-side-effects', { attributes: { tableName } }))
}

/** Restore a batch of records from the trash: one `restore` event per record brought back. */
export function batchRestoreWithSideEffects(
  input: BatchScope & { readonly ids: readonly string[] }
) {
  const { session, app, tableName, ids } = input
  const write = Effect.flatMap(authorizeBatchRestoreRules(ruleScope(input), ids), (judge) =>
    batchRestoreProgram(session, tableName, ids, { app, judge })
  ).pipe(outboxed(input, 'restore'))
  return refusedPastDepth(
    input,
    [{ event: 'restore' }],
    orchestrateBulkWrite(bulkInput(input, 'restore'), boundSteps(input, write))
  ).pipe(Effect.withSpan('tables.batch-restore-with-side-effects', { attributes: { tableName } }))
}

/**
 * On SQLite, each upsert row's AI first drafts, merged into the row against
 * the record it matched as a single create or update merges them: a source
 * the row changes gets a new draft, an unchanged one keeps the stored value.
 * PostgreSQL drafts in its trigger.
 */
const upsertDrafter = (scope: BatchScope, isSqlite: boolean): UpsertRowDrafter | undefined =>
  isSqlite
    ? (fields, matched) =>
        matched === undefined
          ? mergeCreateAiBaseline(scope, { ...fields }, true)
          : mergeAiBaseline(scope, { ...fields }, { ...matched }, true)
    : undefined

/** The merge an upsert's rows are written under, the rows as written. */
const upsertMergeOf =
  (input: {
    readonly fieldsToMergeOn: readonly string[]
    readonly hiddenIds?: readonly string[]
  }) =>
  (recordsData: readonly StoredRow[]) => ({
    recordsData: recordsData.map((row) => ({ ...row })),
    fieldsToMergeOn: input.fieldsToMergeOn,
    ...(input.hiddenIds === undefined ? {} : { hiddenIds: input.hiddenIds }),
  })

/** Each upsert row's caller fields, found by its merge values in their stored form. */
const upsertIncomingOf = (
  input: BatchScope & {
    readonly recordsData: readonly Record<string, unknown>[]
    readonly fieldsToMergeOn: readonly string[]
  }
) =>
  incomingByMergeFields(
    input.recordsData,
    input.fieldsToMergeOn,
    findTableByName(input.app.tables, input.tableName)?.fields ?? []
  )

/**
 * Create or update each row by its merge fields: a `create` event for a row
 * inserted, an `update` event — with the row as it stood — for a row matched,
 * even when its values did not change, as a `PATCH` with the same values does.
 */
export function upsertWithSideEffects(
  input: BatchScope & {
    readonly recordsData: readonly Record<string, unknown>[]
    readonly fieldsToMergeOn: readonly string[]
    /** Rows the caller's row-level read rule hides: never a match. */
    readonly hiddenIds?: readonly string[]
    readonly returnRecords: boolean
    readonly linkReader?: LinkReader
    readonly filesNamedBy: FilesNamedBy // as on a batch create
  }
) {
  const { session, app, tableName } = input
  const mergeOf = upsertMergeOf(input)
  const incomingOf = upsertIncomingOf(input)
  // A masked text sent back keeps the stored value, one edited refuses the write, judged again inside it.
  const write = upsertRowsAsWritten(input).pipe(
    Effect.zipWith(engineMergesAiBaseline, ({ rows, maskJudge }, isSqlite) => ({
      ...{ merge: mergeOf(rows), maskJudge, drafted: upsertDrafter(input, isSqlite) },
    })),
    Effect.flatMap(({ merge, maskJudge, drafted }) =>
      Effect.flatMap(authorizeUpsertRules(ruleScope(input), merge), (rules) =>
        upsertProgram(session, tableName, {
          ...{ ...merge, judge: bothJudges(rules, maskJudge), app, drafted },
          ...{ returnRecords: input.returnRecords, filesNamedBy: input.filesNamedBy },
          ...(input.linkReader === undefined ? {} : { linkReader: input.linkReader }),
        })
      )
    ),
    outboxed(input, 'write', incomingOf),
    // SQLite refines in process: each row the upsert created or rewrote, as a single write does, once committed.
    Effect.tap(({ changes }) =>
      signalOnceCommitted(
        signalAiComputeForRows({
          ...input,
          changes,
          incomingOf,
          requesterId: refinementRequesterOf(input.session.userId, input.requester?.id),
        })
      )
    )
  )
  // A row may be inserted or matched: refused when either event would start a run past the limit.
  const candidates = [
    { event: 'create' as const },
    { event: 'update' as const, fields: fieldsOfRows(input.recordsData) },
  ]
  return refusedPastDepth(
    input,
    candidates,
    orchestrateBulkWrite(bulkInput(input), boundSteps(input, write))
  ).pipe(Effect.withSpan('tables.upsert-with-side-effects', { attributes: { tableName } }))
}
