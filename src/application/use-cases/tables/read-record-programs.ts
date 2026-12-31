/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The single-record reads, and the trash listing that shares their shape.
 *
 * Three programs: `GET /records/:recordId` (permission-filtered, enriched, and
 * optionally collapsed to display strings), the same read WITHOUT any filtering
 * for internal callers, and the soft-deleted listing. The trash listing sits
 * here rather than beside the live listing because it is a different question —
 * it joins `deleted_by_user` and pages in memory, and shares none of the
 * pushdown / aggregation / grouping machinery `list-records-program.ts` owns.
 */

import { Effect } from 'effect'
import { TableRepository } from '@/application/ports/repositories/tables/table-repository'
import { ProcessEnv } from '@/application/ports/services/process-env'
import {
  buildAiComputeProjections,
  projectionCallerOf,
} from '@/application/use-cases/ai/status-projection'
import { withRuledLinksStripped } from '@/application/use-cases/buckets/attachment-link-withholding'
import { NotFoundError } from '@/domain/errors'
import { sheetFieldSetOf } from '@/domain/models/app/tables/fields/field-types/advanced/sheet-document-service'
import { transformRecord } from '@/domain/models/app/tables/record-transformer-service'
import { enrichRecordWithAttachmentUrls } from './attachment-url-enricher'
import { storedRowBlocks } from './disabled-controls-block'
import { expandRelatedRecords, withExpandedBlocks } from './expand-related-records'
import { omitHiddenRecordLookups } from './hidden-lookup-omission'
import { relatedReaderOf } from './linked-row-visibility'
import { processRecords, applyPagination } from './list-helpers'
import { locksReaderContext } from './locks-block'
import { lookupReadMasks, withReaderLinkConditions } from './lookup-read-masks'
import { preserveIdType } from './preserve-id-type'
import { displayedFieldsOf, displayZoneOf } from './record-display-fields'
import { enrichRecordsWithRelatedLabels, mergeManyToManyFields } from './record-link-enrichment'
import { toGetRecordResponse } from './record-read-response'
import { filterToReaderRows, grantsForReadableRow, readerRowsOf } from './row-read-admission'
import { rowsAsReaderReads, type ReaderRow } from './rows-as-reader-reads'
import { sheetColumnsOf, withRecordedSheetSummaries } from './sheet-list-summaries'
import { logUnreadableSheetsOf } from './sheet-read-log'
import { refuseWhenNoSingleIdAddress } from './single-record-address-refusal'
import { readManyToManyLinks } from './to-many-link-reads'
import type { UserSession } from '@/application/ports/contracts/user-session'
import type { AuthRepository } from '@/application/ports/repositories/auth/auth-repository'
import type { DataSourceRepository } from '@/application/ports/repositories/tables/data-source-repository'
import type {
  TableReadError,
  QueryFilter,
} from '@/application/ports/repositories/tables/table-repository'
import type { OrganizationBoundary } from '@/application/ports/services/organization-boundary'
import type {
  AiComputeProjection,
  AiComputeProjectionServices,
} from '@/application/use-cases/ai/status-projection'
import type { DatabaseError, ValidationError } from '@/domain/errors'
import type { ListRecordsResponse, GetRecordResponse } from '@/domain/models/api/tables/tables'
import type { App } from '@/domain/models/app'
import type { TransformedRecord } from '@/domain/models/app/tables/record-transformer-service'
import type { ReaderFacts } from '@/domain/models/app/tables/row-level-evaluator-service'
import type { RowGrants } from '@/domain/models/app/tables/row-read-admission-service'

interface ListTrashConfig {
  readonly session: Readonly<UserSession>
  readonly tableName: string
  readonly app: App
  readonly userRole: string
  /** The caller's groups: a field read grant may name a group. */
  readonly userGroups?: readonly string[]
  readonly filter?: QueryFilter
  readonly sort?: string
  readonly limit?: number
  readonly offset?: number
  readonly pageLanguage?: string | undefined // see `processRecords`
}

/** The deleting user's id from a raw trash record's joined `deleted_by_user`, as a flat string. */
function extractDeletedByUserId(rawRecord: Readonly<Record<string, unknown>>): string | undefined {
  const deletedByUser = rawRecord['deleted_by_user']
  if (!deletedByUser || typeof deletedByUser !== 'object') return undefined
  const userObj = deletedByUser as Record<string, unknown>
  if (!userObj['id']) return undefined
  return String(userObj['id'])
}

export function createListTrashProgram(
  config: ListTrashConfig
): Effect.Effect<
  ListRecordsResponse,
  TableReadError | NotFoundError,
  TableRepository | DataSourceRepository | AuthRepository | OrganizationBoundary
> {
  return Effect.gen(function* () {
    const repo = yield* TableRepository
    const { session, tableName, app, userRole, sort, limit, offset } = config
    // Only the removed rows her list would admit; none refuses as a missing table.
    const reader = { session, role: userRole, groups: config.userGroups ?? [] }
    const { admission, grants } = yield* readerRowsOf(app, tableName, reader)
    const linked = yield* withReaderLinkConditions(config, reader)
    const filter = yield* filterToReaderRows(linked, admission)
    // A lookup through a row hidden from her reads as empty where the filter or sort names it.
    const lookupMasks = yield* lookupReadMasks(app, tableName, reader, { filter, sort })
    // A sheet is listed by the summary recorded beside it, never by its document.
    const omitColumns = sheetColumnsOf(app, tableName)
    const trashed = withRecordedSheetSummaries(
      app,
      tableName,
      yield* repo.listTrash({ session, tableName, filter, sort, lookupMasks, omitColumns })
    )
    // As the live list reads them, every lookup road judged (no junction is read after).
    const rows = yield* rowsAsReaderReads({ app, tableName, reader, grants }, trashed, {
      everyRoad: true,
    })
    const records = rows.map(({ stored }) => stored)
    const userGroups = config.userGroups ?? []
    const reading = { app, tableName, userRole, userGroups, pageLanguage: config.pageLanguage }
    const processedRecords = processRecords({ rows, ...reading })

    // Attach the deletedBy user from the joined query results. The id stays the
    // string `transformRecord` produced, as on every records-API response.
    const recordsWithDeletedBy = processedRecords.map((record) => {
      const rawRecord = records.find((r) => String(r.id) === String(record.id))
      const deletedBy = rawRecord ? extractDeletedByUserId(rawRecord) : undefined
      return deletedBy ? { ...record, deletedBy } : record
    })

    const { paginatedRecords, pagination } = applyPagination(
      recordsWithDeletedBy,
      records.length,
      limit,
      offset
    )

    return {
      records: [...paginatedRecords] as TransformedRecord[],
      pagination,
    }
  }).pipe(Effect.withSpan('tables.create-list-trash-program'))
}

interface GetRecordConfig {
  readonly session: Readonly<UserSession>
  readonly tableName: string
  readonly recordId: string
  readonly app: App
  readonly userRole: string
  readonly includeDeleted?: boolean
  readonly format?: 'display'
  /** See `ListRecordsConfig.timezone` (and `.language`, `.pageLanguage`) in `list-records-program.ts`. */
  readonly timezone?: string
  readonly language?: string | undefined
  readonly pageLanguage?: string | undefined
  /** See `ListRecordsConfig.origin` in `list-records-program.ts`. */
  readonly origin?: string
  /** The caller's groups, which decide which fields and relationship labels they may read. */
  readonly userGroups?: readonly string[]
  /** `?expand=`: relationship fields whose linked records are embedded under `_expanded`. */
  readonly expand?: readonly string[]
  /**
   * Whether the caller's row-level read rule admits the STORED row — asked
   * before any column she may not read is stripped, so a rule on such a column
   * judges the value the list judges in SQL. A row it refuses answers exactly
   * as a missing one.
   */
  readonly admits?: (stored: Readonly<Record<string, unknown>>) => boolean
  /** Carry a reviewed AI field's proposal text (the records API's read routes only). */
  readonly withProposals?: boolean
}

/** What shaping a stored row needs to know about its reader — no address of its own. */
type RecordReaderConfig = Omit<GetRecordConfig, 'recordId' | 'includeDeleted' | 'admits'> & {
  /** The context the business rules are judged in, their hops loaded (`locks-block.ts`). */
  readonly rulesContext?: ReaderFacts | undefined
  /** Keep write-only values: an automation run nobody started, and no other reader. */
  readonly readsWriteOnly?: boolean
  readonly readsProtected?: boolean // `mask` values read whole: an automation acts for the app
  /** The rows a scope grant names, each read under the roles it gives as well. */
  readonly grants?: RowGrants
  readonly fields?: string // a field selection: the to-many lists it does not name are not read
}

/** The row a single read answers from, as its reader reads it (`rowsAsReaderReads`). */
const readReaderRow = (config: GetRecordConfig) =>
  Effect.gen(function* () {
    const { session, tableName, recordId, app, userRole, includeDeleted } = config
    const repo = yield* TableRepository
    const found = yield* repo.getRecord(session, tableName, recordId, includeDeleted)
    if (!found || config.admits?.(found) === false) {
      return yield* Effect.fail(new NotFoundError('Record not found'))
    }
    const reader = { session, role: userRole, groups: config.userGroups ?? [] }
    const grants = yield* grantsForReadableRow(app, tableName, reader, found['id'])
    const [row] = yield* rowsAsReaderReads({ app, tableName, reader, grants }, [found])
    if (row === undefined) return yield* Effect.fail(new NotFoundError('Record not found'))
    return { row, grants }
  })

/** One stored row, filtered to its reader's fields and transformed — the pure half of the shape. */
const transformForReader = (
  config: RecordReaderConfig & { readonly env: Readonly<Record<string, string | undefined>> },
  { stored: record, readable: filteredRecord }: ReaderRow
) => {
  const { tableName, app } = config
  const transformedRaw = transformRecord(filteredRecord, {
    app,
    tableName,
    format: config.format,
    timezone: config.timezone,
    ...displayZoneOf(config.format, config.env),
    language: config.language,
  })
  // B-01: same attachment-URL enrichment as the list path.
  const transformed = enrichRecordWithAttachmentUrls(transformedRaw, {
    app,
    tableName,
    origin: config.origin ?? '',
    env: config.env,
  })
  const fields = displayedFieldsOf(transformed.fields, config)
  // TEXT primary keys (`auth.scopeTables`) stay strings; only a numeric-looking id is coerced.
  const id = preserveIdType(record['id'] as string | number)
  const writeOnly = storedRowBlocks({ ...config, record, readable: filteredRecord })
  return { transformed, fields, id, writeOnly }
}

/** {@link transformForReader}, curried for a `map` over the rows. */
const transformFor = (reading: Parameters<typeof transformForReader>[0]) => (row: ReaderRow) =>
  transformForReader(reading, row)

/** `answered`, each with the linked records `?expand=` names embedded as the list read embeds them. */
const withExpansions = (config: RecordReaderConfig, answered: readonly GetRecordResponse[]) =>
  expandRelatedRecords({
    ...{ app: config.app, tableName: config.tableName, records: answered },
    ...{ expand: config.expand ?? [], reader: config, fields: config.fields },
  }).pipe(Effect.map((expanded) => withExpandedBlocks(answered, expanded)))

/** What shaping records for a reader needs. */
type ShapeRequirements =
  | TableRepository
  | AuthRepository
  | DataSourceRepository
  | AiComputeProjectionServices
  | OrganizationBoundary

/**
 * The records API's single-record answer for each stored row, as `config`'s
 * reader sees it: the fields they may read, transformed and flattened to the
 * top level as well as under `fields`, their many-to-many links (narrowed to
 * the linked rows they may read, without the lookups through a link they may
 * not read — the many-to-many junction-write rule), the `_display` labels and the timestamps. The
 * rows are expected to have been judged already — their row-level rule and
 * their lookups through a key column.
 *
 * Shared by `GET /records/:id` (one row) and the automation read and list
 * steps (every row a step returns), which hand a run each record exactly as
 * this route would answer the run's caller. The reads behind the links, the
 * lookups, the labels and the AI-compute block are each ONE query for the
 * whole set, never one per row: a list step of N records costs what a list
 * route page of N records costs.
 */
export const shapeRecordsForReader = (
  config: RecordReaderConfig,
  /** Each row as the reader reads it (`rowsAsReaderReads`, or `asReaderRow` once judged). */
  records: readonly ReaderRow[],
  /** `_aiCompute` statuses the caller read BEFORE the rows, when it could. */
  first?: ReadonlyMap<string, AiComputeProjection>
): Effect.Effect<readonly GetRecordResponse[], TableReadError, ShapeRequirements> =>
  Effect.gen(function* () {
    if (records.length === 0) return []
    const { app, tableName, session, userRole: role } = config
    const reader = { session, role, groups: config.userGroups ?? [] }
    // The business rules are judged with their relationship hops loaded once.
    const rulesContext = yield* locksReaderContext(config)
    const reading = { ...config, rulesContext, env: yield* ProcessEnv }
    const shaped = yield* withRuledLinksStripped(config, records.map(transformFor(reading)))
    const ids = shaped.map(({ id }) => id)
    const links = yield* readManyToManyLinks(app, tableName, ids, { reader, fields: config.fields })
    const linked = shaped.map(({ id, fields }) => ({
      id,
      fields: mergeManyToManyFields(fields, id, links),
    }))
    // A lookup through a many-to-many link to a row the reader may not read is
    // left out; one through a key column was judged on the raw row.
    const narrowed = yield* omitHiddenRecordLookups(app, tableName, linked, reader)
    const enriched = narrowed.map(({ fields }) => fields as TransformedRecord['fields'])
    const aiCompute =
      first ?? (yield* buildAiComputeProjections(app, tableName, ids, projectionCallerOf(config)))
    const labelled = yield* enrichRecordsWithRelatedLabels(
      app,
      tableName,
      shaped.map(({ id, transformed }, index) => ({
        ...transformed,
        id: String(id),
        fields: enriched[index] ?? {},
      })),
      { reader: relatedReaderOf(reader), linkReader: reader, language: config.language }
    )

    const sheets = sheetFieldSetOf(app.tables, tableName)
    const answered = shaped.map(({ transformed, id, writeOnly }, index) =>
      toGetRecordResponse({
        id,
        transformed,
        writeOnly,
        sheets,
        fields: enriched[index] ?? {},
        aiCompute: aiCompute.get(String(id)),
        display: (labelled[index] as { readonly _display?: unknown } | undefined)?._display,
      })
    )
    return yield* withExpansions(config, answered)
  }).pipe(Effect.withSpan('tables.shape-records-for-reader'))

export function createGetRecordProgram(
  config: GetRecordConfig
): Effect.Effect<
  GetRecordResponse,
  TableReadError | NotFoundError | ValidationError,
  ShapeRequirements
> {
  return Effect.gen(function* () {
    yield* refuseWhenNoSingleIdAddress(config.app, config.tableName)
    // Statuses BEFORE the row: `refined` commits after its value, so it never meets an older one.
    const { app, tableName, recordId } = config
    const first = yield* buildAiComputeProjections(
      app,
      tableName,
      [recordId],
      projectionCallerOf(config)
    )
    const { row, grants } = yield* readReaderRow(config)
    // A sheet whose stored value is not a document is served as null, and said once.
    yield* Effect.sync(() => logUnreadableSheetsOf(app, tableName, [row.stored]))
    const [shaped] = yield* shapeRecordsForReader({ ...config, grants }, [row], first)
    // One row in, one record out — `shapeRecordsForReader` maps row for row.
    if (shaped === undefined) return yield* Effect.fail(new NotFoundError('Record not found'))
    return shaped
  }).pipe(Effect.withSpan('tables.create-get-record-program'))
}

/**
 * Raw record retrieval (no permission filtering) — used for internal checks.
 *
 * `app` is optional and buys ONE thing: the single-value-address refusal above.
 * It matters because the delete routes pre-fetch the row through this program
 * to build the delete-event trigger payload, so on a composite-keyed table this
 * read — not the delete itself — is the first statement to name the missing
 * `id` column, and it would answer 500 before the delete program could refuse.
 * Callers with no config in scope pass nothing and are unchanged.
 */
export function rawGetRecordProgram(
  session: Readonly<UserSession>,
  tableName: string,
  recordId: string,
  app?: App
): Effect.Effect<
  Record<string, unknown> | null,
  DatabaseError | ValidationError,
  TableRepository | OrganizationBoundary
> {
  return Effect.gen(function* () {
    const repo = yield* TableRepository
    yield* refuseWhenNoSingleIdAddress(app, tableName)
    return yield* repo.getRecord(session, tableName, recordId)
  }).pipe(Effect.withSpan('tables.raw-get-record-program'))
}

/**
 * {@link rawGetRecordProgram}, reaching a row in the trash as well as a live
 * one: the row a permanent delete or a purge removes, whichever it is.
 */
export function rawGetRecordIncludingTrashProgram(
  session: Readonly<UserSession>,
  tableName: string,
  recordId: string,
  app: App
): Effect.Effect<
  Record<string, unknown> | null,
  DatabaseError | ValidationError,
  TableRepository | OrganizationBoundary
> {
  return Effect.gen(function* () {
    const repo = yield* TableRepository
    yield* refuseWhenNoSingleIdAddress(app, tableName)
    return yield* repo.getRecord(session, tableName, recordId, true)
  }).pipe(Effect.withSpan('tables.raw-get-record-including-trash-program'))
}
