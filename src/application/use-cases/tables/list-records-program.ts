/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The paged record read — `GET /api/tables/:table/records`, and the one program
 * in the package that answers a QUESTION ABOUT A SET rather than about a row.
 *
 * That is the seam. Every other program here addresses one record by id; this
 * one is a query, whose whole difficulty is that four things must agree about
 * which rows they describe — page, total, aggregations, groups. They agree
 * because each is a statement over the same filter:
 *
 *   - the query half — the page window, the total, the whole-view figures and
 *     the groups — lives in `list-records-query.ts`;
 *   - {@link buildRecordPage} runs the enrichment ladder in the ONE order that
 *     works, after pagination so each enricher covers one page (its many-to-many
 *     and related-label enrichers live in `record-link-enrichment.ts`).
 */

import { Effect } from 'effect'
import { TableRepository } from '@/application/ports/repositories/tables/table-repository'
import { ProcessEnv } from '@/application/ports/services/process-env'
import {
  attachmentLinkStripFor,
  attachmentReaderOf,
} from '@/application/use-cases/buckets/attachment-link-withholding'
import { isGuestSession } from '@/domain/models/app/auth/guest-session'
import { type TransformedRecord } from '@/domain/models/app/tables/record-transformer-service'
import { enrichRecordsWithAttachmentUrls } from './attachment-url-enricher'
import { expandRelatedRecords, withExpandedBlocks } from './expand-related-records'
import { omitHiddenRecordLookups } from './hidden-lookup-omission'
import { listFilterForReader } from './list-filter-for-reader'
import { processRecordsInChunks, buildPaginationMeta, type PaginationMeta } from './list-helpers'
import {
  computeListRecordsAggregations,
  linkReadOptions,
  listGroups,
  parseGroupByLevels,
  readListRows,
  type ListRecordsConfig,
} from './list-records-query'
import { displayZoneOf } from './record-display-fields'
import { labelRecordGroups } from './record-group-labels'
import {
  enrichRecordsWithManyToMany,
  enrichRecordsWithRelatedLabels,
} from './record-link-enrichment'
import { filterToReaderRows, readerRowsOf } from './row-read-admission'
import { rowsAsReaderReads } from './rows-as-reader-reads'
import type { AuthRepository } from '@/application/ports/repositories/auth/auth-repository'
import type { DataSourceRepository } from '@/application/ports/repositories/tables/data-source-repository'
import type { TableReadError } from '@/application/ports/repositories/tables/table-repository'
import type { OrganizationBoundary } from '@/application/ports/services/organization-boundary'
import type {
  AiComputeProjection as Projection,
  AiComputeProjectionServices,
} from '@/application/use-cases/ai/status-projection'
import type { NotFoundError } from '@/domain/errors'
import type { ListRecordsResponse } from '@/domain/models/api/tables/tables'

type Statuses = ReadonlyMap<string, Projection>

/**
 * A page with its many-to-many links resolved, then every lookup
 * through such a link to a row the reader may not read left out — lookups
 * through a key column were judged on the raw rows.
 */
const withReadableLinks = (config: ListRecordsConfig, records: readonly TransformedRecord[]) =>
  enrichRecordsWithManyToMany(config.app, config.tableName, records, linkReadOptions(config)).pipe(
    Effect.flatMap((page) =>
      omitHiddenRecordLookups(config.app, config.tableName, page, linkReadOptions(config).reader)
    )
  )

/** Who the relationship labels are resolved for, and which ones the request asked for. */
const labelAudience = (config: ListRecordsConfig) => ({
  reader: {
    role: config.userRole,
    groups: config.userGroups ?? [],
    signedOut: isGuestSession(config.session.userId),
  },
  requested: config.labels ?? [],
  linkReader: linkReadOptions(config).reader,
  language: config.language,
})

/** What a list's read says of its page: its total, and a day window's own page. */
interface ReadPage {
  readonly total: number
  readonly preSliced: boolean
  readonly first: Statuses
  /** The page a day window's answer is, which its `pagination` says (`dayWindowPage`). */
  readonly answered?: PaginationMeta | undefined
}

/**
 * Build the response page of records from the RAW rows: each read as its reader
 * reads it (`rowsAsReaderReads`: lookups judged before a field rule or
 * `?fields=` drops a key, then her fields) → `processRecordsInChunks` → attachment-url enrich
 * → paginate → many-to-many enrich → relationship labels → `_expanded`.
 *
 * `page.total` is passed in: under SQL pushdown `records` is ONE window and the
 * count a separate `COUNT(*)` over the same filter. `page.preSliced` says the
 * engine already cut the window — slicing it again with the same offset would
 * leave page 1 perfect and every later page empty.
 */
const buildRecordPage = (
  config: ListRecordsConfig,
  records: readonly Readonly<Record<string, unknown>>[],
  page: ReadPage
) =>
  Effect.gen(function* () {
    const env = yield* ProcessEnv
    const { tableName, grants } = config
    const { reader } = linkReadOptions(config)
    const rows = yield* rowsAsReaderReads({ app: config.app, tableName, reader, grants }, records)
    const processed = yield* processRecordsInChunks({
      rows,
      ...{ app: config.app, tableName: config.tableName, userRole: config.userRole },
      userGroups: config.userGroups ?? [],
      ...{ format: config.format, timezone: config.timezone, language: config.language },
      ...displayZoneOf(config.format, env),
      ...{ fields: config.fields, pageLanguage: config.pageLanguage },
    })
    // Signed or direct URLs on `'attachment'` JSONB field values.
    const enriched = enrichRecordsWithAttachmentUrls(processed, {
      ...{ app: config.app, tableName: config.tableName, origin: config.origin ?? '' },
      env,
    })
    const pagination = page.answered ?? buildPaginationMeta(page.total, config.limit, config.offset)
    const window = page.preSliced
      ? enriched
      : enriched.slice(pagination.offset, pagination.offset + pagination.limit)
    // An attachment's link follows its bucket's download condition, for this reader.
    const strip = yield* attachmentLinkStripFor(window, attachmentReaderOf(config))
    const paginatedRecords = window.map((record) => ({ ...record, fields: strip(record.fields) }))
    const withM2m = yield* withReadableLinks(config, paginatedRecords)
    // Labels for every relationship column that declared one — or that the
    // request asked for — narrowed to what this reader may read. Enriched after
    // pagination and after the junction read, so the lookup covers ONE page of
    // keys and can see the many-to-many values it needs to label.
    const withLabels = yield* enrichRecordsWithRelatedLabels(
      config.app,
      config.tableName,
      withM2m,
      labelAudience(config)
    )
    // `_aiCompute`, narrowed to the fields this reader may read, was read BEFORE the rows.
    const withAiCompute =
      page.first.size === 0
        ? withLabels
        : withLabels.map((record) => {
            const aiCompute = page.first.get(String(record.id))
            return (aiCompute ? { ...record, _aiCompute: aiCompute } : record) as TransformedRecord
          })
    // `?expand=`: the linked records, one read per related table for the whole page.
    const expanded = yield* expandRelatedRecords({
      ...{ app: config.app, tableName: config.tableName, records: withAiCompute },
      ...{ expand: config.expand ?? [], reader: config, fields: config.fields },
      includeDeleted: config.includeDeleted,
    })
    return { records: withExpandedBlocks(withAiCompute, expanded), pagination }
  })

/** The groups of a grouped listing, each over a relationship or a user field titled as its records print the value. */
const titledGroups = (
  config: ListRecordsConfig,
  levels: readonly string[],
  lookupMasks: Parameters<typeof listGroups>[2]
) =>
  listGroups(config, levels, lookupMasks).pipe(
    Effect.flatMap((grouped) =>
      labelRecordGroups({
        ...{ app: config.app, tableName: config.tableName, levels, groups: grouped.groups },
        audience: labelAudience(config),
      }).pipe(Effect.map((groups) => ({ ...grouped, groups })))
    )
  )

/** What listing records for a reader needs. */
type ListRequirements =
  | TableRepository
  | AuthRepository
  | DataSourceRepository
  | AiComputeProjectionServices
  | OrganizationBoundary

export function createListRecordsProgram(
  input: ListRecordsConfig
): Effect.Effect<ListRecordsResponse, TableReadError | NotFoundError, ListRequirements> {
  return Effect.gen(function* () {
    const repo = yield* TableRepository
    const { reader } = linkReadOptions(input)
    // Only the rows the reader may read: refused whole when she may read none.
    const { admission, grants } = yield* readerRowsOf(input.app, input.tableName, reader)
    const ruled = yield* listFilterForReader(input, reader)
    const config = {
      ...input,
      grants,
      filter: yield* filterToReaderRows(ruled, admission, input.sharedIds),
    }
    const { session, tableName, filter, includeDeleted, aggregate, groupBy } = config
    const { total, preSliced, lookupMasks, first, ...read } = yield* readListRows(config, repo)
    const { records: pageRecords, pagination } = yield* buildRecordPage(config, read.records, {
      total,
      preSliced,
      first,
      answered: read.page,
    })

    const aggregationsBlock = aggregate
      ? {
          aggregations: yield* computeListRecordsAggregations({
            repo,
            session,
            tableName,
            filter,
            includeDeleted,
            aggregate,
            lookupMasks,
            app: config.app,
          }),
        }
      : {}
    const levels = parseGroupByLevels(groupBy)
    const groupsBlock = levels.length > 0 ? yield* titledGroups(config, levels, lookupMasks) : {}

    return {
      records: [...pageRecords] as TransformedRecord[],
      pagination,
      ...aggregationsBlock,
      ...groupsBlock,
      ...(read.days === undefined ? {} : { days: read.days }),
    } as ListRecordsResponse
  }).pipe(Effect.withSpan('tables.create-list-records-program'))
}
