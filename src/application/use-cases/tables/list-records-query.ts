/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The query half of the paged record read: which rows match a list request, in
 * what window, how many overall, and the whole-view figures and groups beside
 * them — each a statement over the same filter (see `list-records-program.ts`).
 *
 *   - {@link readListRows} pushes the page window into SQL, and reports it as
 *     `preSliced` so nothing downstream slices a window twice.
 *   - {@link listGroups} answers `groups` with one `GROUP BY` per level.
 *   - `countMatchingRecords` takes the total from the SAME filter the page
 *     used, never from `records.length` (one window under pushdown).
 */

import { Effect } from 'effect'
import { ProcessEnv } from '@/application/ports/services/process-env'
import { projectionsWithRows } from '@/application/use-cases/ai/status-projection'
import { sheetFieldNamesOf } from '@/domain/models/app/tables/fields/field-types/advanced/sheet-document-service'
import { findTableByName } from '@/domain/models/app/tables/table-lookup-service'
import { caseFoldedSortFieldsOf } from '@/domain/models/app/tables/text-sort-service'
import {
  answerOrderedAggregations,
  reshapeShortcutAggregations,
  type AggregateConfig,
} from './aggregation-helpers'
import { readCalendarDays, type DayWindowRequest } from './calendar-day-window'
import { buildProjectionColumns } from './field-projection'
import { withLookupKeyColumns } from './hidden-lookup-omission'
import { DEFAULT_PAGE_SIZE } from './list-helpers'
import { lookupReadMasks } from './lookup-read-masks'
import { orderedAnswerFor, readRecordGroups } from './record-groups'
import { countRowsOnce } from './shared-plain-count'
import { withRecordedSheetSummaries } from './sheet-list-summaries'
import type { RequestedLabel } from './relationship-display-fields'
import type { UserSession } from '@/application/ports/contracts/user-session'
import type {
  TableReadError,
  LookupReadMask,
  QueryFilter,
  TableRepository,
} from '@/application/ports/repositories/tables/table-repository'
import type { OrganizationBoundary } from '@/application/ports/services/organization-boundary'
import type { App } from '@/domain/models/app'
import type { RowGrants } from '@/domain/models/app/tables/row-read-admission-service'

export interface ListRecordsConfig {
  /**
   * Whether a reviewed AI field's waiting proposal TEXT is carried (to a
   * reader of the field and every source). Set by the records API's list and
   * view routes only; every other caller gets the status without it.
   */
  readonly withProposals?: boolean
  readonly session: Readonly<UserSession>
  readonly tableName: string
  readonly app: App
  readonly userRole: string
  /**
   * Group names the caller belongs to (un-prefixed). Read by the relationship
   * labels, which are shown only to a reader who may read the related column —
   * a `group:<name>` grant there has to be matched like it is on a direct read.
   */
  readonly userGroups?: readonly string[]
  /** `?labels=` — relationship labels a page column asked for (see `_display`). */
  readonly labels?: readonly RequestedLabel[]
  /** `?expand=` — relationship fields whose linked records are embedded under `_expanded`. */
  readonly expand?: readonly string[]
  readonly filter?: QueryFilter
  /**
   * The records shared with the caller that her list holds beside her own
   * (`filter` already names them): admitted as rows she may read.
   */
  readonly sharedIds?: readonly string[]
  readonly includeDeleted?: boolean
  readonly format?: 'display'
  readonly timezone?: string
  /** The language translatable fields are served in: a declared code, or `*`. */
  readonly language?: string | undefined
  /** The language of the page that reads: what the rules lock is said in it (`locksBlock`). */
  readonly pageLanguage?: string | undefined
  readonly sort?: string
  /**
   * Order a single-select by its DECLARED option order rather than by value.
   *
   * The view-records route has always sorted this way (a view sorted by
   * `priority: desc` lists high, medium, low), while the records list sorts by
   * value — and the repository port keeps the two apart on purpose (see its
   * `primaryKey` doc). So it is a switch the caller turns on, not a default.
   */
  readonly sortByOptionOrder?: boolean
  readonly fields?: string
  readonly limit?: number
  readonly offset?: number
  readonly aggregate?: AggregateConfig
  readonly groupBy?: string
  /** With `groupBy`: the first level's first groups by value, and how many it holds. */
  readonly groupLimit?: number
  /** The days a calendar draws: each day's first records and count (`calendar-day-window.ts`). */
  readonly dayWindow?: DayWindowRequest | undefined
  /**
   * Absolute origin (e.g. `http://127.0.0.1:3000`) of the incoming request.
   * Threaded through so `'attachment'` field values can be decorated with
   * absolute signed-download URLs that round-trip against the same server
   * (B-01). Empty string falls back to root-relative URLs.
   */
  readonly origin?: string
  /** The rows a scope grant names, each read under the roles it gives as well. */
  readonly grants?: RowGrants
  /**
   * An internal read that never answers its total (the records `?expand=`
   * embeds) skips the `COUNT(*)`: `pagination.total` is then the page's length.
   */
  readonly withoutTotal?: boolean
}

/**
 * The grouping levels a `?groupBy=` names, outermost first.
 *
 * One field is the whole parameter as it has always been; a comma-separated list
 * names the nested levels beneath it (`region,stage,owner`). Blank entries are
 * dropped so a trailing comma degrades to the levels that were actually named
 * rather than partitioning on a field called `''`.
 */
export function parseGroupByLevels(groupBy: string | undefined): readonly string[] {
  if (!groupBy) return []
  return groupBy
    .split(',')
    .map((field) => field.trim())
    .filter((field) => field.length > 0)
}

/** The whole-view figures of `?aggregate=`, over the same filter the page and the total use. */
export function computeListRecordsAggregations(params: {
  readonly repo: TableRepository['Service']
  readonly session: Readonly<UserSession>
  readonly tableName: string
  readonly filter?: ListRecordsConfig['filter']
  readonly includeDeleted?: boolean
  readonly aggregate: AggregateConfig
  readonly lookupMasks: readonly LookupReadMask[]
  readonly app: ListRecordsConfig['app']
}) {
  return Effect.gen(function* () {
    const { repo, session, tableName, filter, includeDeleted, aggregate } = params
    const computed = yield* repo.computeAggregations({
      session,
      tableName,
      filter,
      includeDeleted,
      aggregate,
      lookupMasks: params.lookupMasks,
      // A table with computed columns: its figures are computed on its stored rows.
      tables: params.app.tables,
    })
    const raw = answerOrderedAggregations(computed, orderedAnswerFor(params.app, tableName))
    return aggregate.shortcut ? reshapeShortcutAggregations(raw, aggregate) : raw
  }).pipe(
    Effect.withSpan('tables.records-list-aggregations', {
      attributes: { tableName: params.tableName },
    })
  )
}

/**
 * The `groups` of a grouped listing, computed by the database: one `GROUP BY`
 * per level, each group counted (and totalled, with `?aggregate=`) over every
 * row the filter matches, in the order the list's sort first meets it. The
 * page itself is still one `LIMIT`/`OFFSET` window — grouping and aggregating
 * are two questions about the same view, not two modes, and neither reads the
 * rows it does not return. With `groupLimit`, the first level is its first
 * groups by value, and `groupTotal` says how many it holds.
 */
export const listGroups = (
  config: ListRecordsConfig,
  levels: readonly string[],
  lookupMasks: readonly LookupReadMask[]
) => {
  const primaryKey = findTableByName(config.app.tables, config.tableName)?.primaryKey
  return readRecordGroups({
    app: config.app,
    tableName: config.tableName,
    filter: config.filter,
    includeDeleted: config.includeDeleted,
    lookupMasks,
    levels: levels.map((field) => ({ field })),
    ...(config.aggregate === undefined ? {} : { aggregate: config.aggregate }),
    ...(config.groupLimit === undefined ? {} : { firstLevelLimit: config.groupLimit }),
    order: {
      kind: 'first-seen',
      sort: config.sort,
      caseFoldedSortFields: caseFoldedSortFieldsOf(config.app, config.tableName),
      ...(config.sortByOptionOrder === true && { app: config.app }),
      ...(primaryKey ? { primaryKey } : {}),
    },
  }).pipe(
    Effect.map(({ groups, levelTotal }) => ({
      groups,
      ...(config.groupLimit === undefined ? {} : { groupTotal: levelTotal ?? 0 }),
    })),
    Effect.withSpan('tables.records-list-groups', { attributes: { tableName: config.tableName } })
  )
}

/** The many-to-many read of a page: the fields asked for, narrowed to what this reader may read. */
export const linkReadOptions = (config: ListRecordsConfig) => ({
  fields: config.fields,
  reader: { session: config.session, role: config.userRole, groups: config.userGroups ?? [] },
})

/**
 * How many rows match a list request, independent of the page it asked for.
 *
 * Under SQL pushdown the returned array is one window, so `records.length` no
 * longer answers `pagination.total`. `computeAggregations` already emits
 * `SELECT COUNT(*) … WHERE …` through the exact same filter and soft-delete
 * clause the listing uses, so the count and the page cannot describe different
 * row sets — which is why this reuses it instead of adding a second count query
 * with its own copy of the WHERE builder.
 *
 * A count that fails to parse falls back to the page length, never to 0: a
 * total of zero beside visible rows would contradict itself.
 */
const countMatchingRecords = (
  repo: TableRepository['Service'],
  params: {
    readonly session: Readonly<UserSession>
    readonly tableName: string
    readonly filter?: QueryFilter
    readonly includeDeleted?: boolean
    readonly lookupMasks: readonly LookupReadMask[]
    readonly tables?: App['tables']
  },
  fallback: number
): Effect.Effect<number, TableReadError, OrganizationBoundary> =>
  Effect.gen(function* () {
    const rows = { ...params, aggregate: { count: true } }
    // A figure counting the same rows within the same page plan reads this same statement.
    const result = yield* countRowsOnce(rows, repo.computeAggregations(rows))
    const total = Number(result.count)
    return Number.isFinite(total) ? total : fallback
  })

/** The repository's question for a list's window. */
type ListWindow = Parameters<TableRepository['Service']['listRecords']>[0]

/**
 * The rows of a list's window: a calendar's days (each day's first records,
 * each day counted, in one read), else its page.
 */
const readWindowRows = (
  config: ListRecordsConfig,
  repo: TableRepository['Service'],
  window: ListWindow
) =>
  Effect.gen(function* () {
    if (config.dayWindow === undefined) return { rows: yield* repo.listRecords(window) }
    const env = yield* ProcessEnv
    // One day is read on from the list's own offset, a page at most the asked limit.
    const request = { ...config.dayWindow, offset: config.offset, limit: config.limit }
    const days = yield* readCalendarDays(repo, { app: config.app, env, request }, window)
    return { rows: days.rows, days, page: days.page }
  })

/** How many records the list's filter matches: the page's length when none is asked. */
const listTotal = (
  config: ListRecordsConfig,
  repo: TableRepository['Service'],
  counted: Parameters<typeof countMatchingRecords>[1],
  pageLength: number
) =>
  config.withoutTotal === true
    ? Effect.succeed(pageLength)
    : countMatchingRecords(repo, counted, pageLength)

/**
 * Read the page a list request needs, and say how many matched overall.
 *
 * `LIMIT`/`OFFSET` are pushed into SQL and `total` comes from a separate
 * `COUNT(*)` over the same filter, whether or not the request groups: the
 * groups are their own `GROUP BY` statements ({@link listGroups}), so a grouped
 * listing never needs the whole result set in memory. `preSliced` is therefore
 * always true and nothing downstream may slice again.
 *
 * Pushing `limit ?? DEFAULT_PAGE_SIZE` rather than a bare `limit` is
 * load-bearing on both counts — an absent limit would otherwise fetch the whole
 * table, and an `OFFSET` with no `LIMIT` beside it is a syntax error on SQLite.
 */
export const readListRows = (config: ListRecordsConfig, repo: TableRepository['Service']) =>
  Effect.gen(function* () {
    const { app, session, tableName, filter, includeDeleted, groupBy } = config
    // A lookup the query steers on reads as empty where its linked record is
    // hidden from this reader: in the page, the count, aggregates, group names.
    const lookupMasks = yield* lookupReadMasks(
      config.app,
      tableName,
      linkReadOptions(config).reader,
      {
        filter,
        sort: config.sort,
        aggregate: config.aggregate as Readonly<Record<string, unknown>> | undefined,
        groupBy,
      }
    )
    const primaryKey = findTableByName(config.app.tables, tableName)?.primaryKey
    const window = {
      session,
      tableName,
      filter,
      includeDeleted,
      lookupMasks,
      sort: config.sort,
      caseFoldedSortFields: caseFoldedSortFieldsOf(config.app, tableName),
      ...(config.sortByOptionOrder === true && { app: config.app }),
      limit: config.limit ?? DEFAULT_PAGE_SIZE,
      offset: config.offset,
      columns: buildProjectionColumns({
        app: config.app,
        tableName,
        // A selected lookup brings its key, so it can be judged below.
        fields: withLookupKeyColumns(config.app, tableName, config.fields),
        groupBy,
      }),
      // The default sort key for an unsorted request: a composite key may have no `id` column.
      ...(primaryKey ? { primaryKey } : {}),
      // A sheet's document is never read by a list: the summary recorded beside it is.
      omitColumns: sheetFieldNamesOf(findTableByName(config.app.tables, tableName)?.fields ?? []),
      // A table with computed columns: the window and the total are chosen on its stored rows.
      tables: config.app.tables,
    }
    // AI values and statuses from one statement after the rows: they agree, and no second pass.
    const { rows: listed, days, page } = yield* readWindowRows(config, repo, window)
    const rows = withRecordedSheetSummaries(config.app, tableName, listed)
    const { reader } = linkReadOptions(config)
    const withProposals = config.withProposals === true
    const ai = yield* projectionsWithRows(app, tableName, { ...reader, withProposals }, rows)
    const counted = { session, tableName, filter, includeDeleted, lookupMasks, tables: app.tables }
    const total = days?.total ?? (yield* listTotal(config, repo, counted, ai.rows.length))
    const first = ai.projections
    const read = { records: ai.rows, total, preSliced: true, lookupMasks, first, days: days?.days }
    // A day window's answer says the page it is (`dayWindowPage`), never the list's default page.
    return { ...read, page }
  }).pipe(Effect.withSpan('tables.read-list-rows', { attributes: { tableName: config.tableName } }))
