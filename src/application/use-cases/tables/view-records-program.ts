/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * `GET /api/tables/:table/views/:view/records` — the rows of one declared view.
 *
 * A view is a saved projection, and this program is the paged records read
 * with the projection applied on the server, never after it:
 *  - the view's `filters` come first and the caller's filter is AND-merged
 *    behind them, so a caller narrows a view and never un-applies it;
 *  - the caller's `?fields=` is intersected with the view's `fields`, and the
 *    reader's own field grants still narrow inside that (the list program
 *    strips what the role may not read);
 *  - the caller's sort wins over the view's, which is the default order;
 *  - the view's `groupBy` is applied whatever the caller asks: the response
 *    carries the whole-view count (and the asked totals) of every group at
 *    every level, as the records list does for `?groupBy=`; a reader the view
 *    does not serve the field of every level gets it ungrouped;
 *  - deleted rows stay out whatever the request says — the trash is a privilege
 *    of the records route.
 *
 * It delegates to the records list program rather than reading on its own, so
 * a view's page carries the same `pagination` envelope, the same relationship
 * labels (resolved for THIS reader: a visitor gets a label only from a table
 * everyone may read) and the same attachment URLs as the table's own list.
 *
 * A view that declares a grant is checked on it, not on the table's read —
 * that is what lets a public view serve a visitor from a private table. A view
 * that declares none inherits its table's read, the records route's own gate.
 * The route folds the table's row-level read rule into the query, for a
 * visitor on a public view as for a signed-in reader.
 */

import { Effect, identity } from 'effect'
import { ProcessEnv } from '@/application/ports/services/process-env'
import { findUserAttributesById } from '@/application/use-cases/auth/find-user-attributes'
import { ForbiddenError } from '@/domain/errors'
import { isGuestSession } from '@/domain/models/app/auth/guest-session'
import { relativeDateClockAt } from '@/domain/models/app/pages/components/relative-date-filter'
import { findTableByIdOrName } from '@/domain/models/app/tables/table-lookup-service'
import {
  findViewByKey,
  mergeViewFilter,
  viewGroupByParam,
  viewFiltersForReader,
  viewReadFields,
  viewReader,
  viewSortParam,
} from '@/domain/models/app/tables/views/view-read-service'
import { serverNow } from '@/domain/models/process-env/dev-clock'
import { instanceZoneId } from '@/domain/models/process-env/timezone'
import { createAggregateRecordsProgram, type AggregateRatio } from './aggregate-records-program'
import { createListRecordsProgram } from './list-records-program'
import {
  tableReadAdmits,
  TableNotFoundError,
  viewReadAdmits,
  type TableCaller,
} from './table-operations'
import { viewGroupingFor } from './view-definition-program'
import {
  colourReadFields,
  readScaleBounds,
  viewColouringFor,
  withViewColors,
} from './view-record-colors'
import type { AggregateConfig } from './aggregation-helpers'
import type { DayWindowRequest } from './calendar-day-window'
import type { RequestedLabel } from './relationship-display-fields'
import type { UserSession } from '@/application/ports/contracts/user-session'
import type { AuthRepository } from '@/application/ports/repositories/auth/auth-repository'
import type { DataSourceRepository } from '@/application/ports/repositories/tables/data-source-repository'
import type {
  TableReadError,
  QueryFilter,
  TableRepository,
} from '@/application/ports/repositories/tables/table-repository'
import type { OrganizationBoundary } from '@/application/ports/services/organization-boundary'
import type { AiComputeProjectionServices } from '@/application/use-cases/ai/status-projection'
import type { ValidationError } from '@/domain/errors'
import type { ListRecordsResponse } from '@/domain/models/api/tables/tables'
import type { App } from '@/domain/models/app'

/** What the caller asked of the view, already parsed and checked by the route. */
export interface ViewRecordsQuery {
  readonly filter?: QueryFilter
  readonly sort?: string
  readonly fields?: string
  readonly limit?: number
  readonly offset?: number
  readonly labels?: readonly RequestedLabel[]
  /**
   * `?aggregate=` — the whole-view totals a grid's summary row asks for,
   * computed over the rows the view returns (its filters included).
   */
  readonly aggregate?: AggregateConfig
  /**
   * `?numerator=` and `?denominator=` — a ratio's two sides, each counted over
   * every row the view returns (its filters, the caller's and the row rule).
   */
  readonly ratio?: { readonly numerator?: QueryFilter; readonly denominator?: QueryFilter }
  /** The language translatable fields are served in: a declared code, or `*`. */
  readonly language?: string | undefined
  /** The language of the page that reads: what the rules lock is said in it (`locksBlock`). */
  readonly pageLanguage?: string | undefined
  /** The days a calendar draws over the view (`calendar-day-window.ts`). */
  readonly dayWindow?: DayWindowRequest | undefined
}

interface ViewRecordsConfig {
  readonly tableId: string
  readonly viewId: string
  readonly app: App
  readonly userRole: string
  readonly userGroups?: readonly string[]
  /**
   * The `user_access` roles the caller holds, which the records route adds on
   * a table with row-level rules — so a view inheriting that table's read
   * admits exactly whom its records admit.
   */
  readonly accessRoles?: readonly string[]
  /** The table passwords a visitor unlocked on a page, which the table's read verdict counts. */
  readonly unlockedReadPasswords?: ReadonlySet<string>
  readonly session: Readonly<UserSession>
  readonly query?: ViewRecordsQuery
  /** Request origin, so attachment values carry URLs that round-trip to this server. */
  readonly origin?: string
  /** Whether reviewed AI proposals' text is carried: the records API's view route only. */
  readonly withProposals?: boolean
}

/** The caller the view's grant — or, without one, its table's read — is asked about. */
const callerOf = (config: ViewRecordsConfig): TableCaller => ({
  role: config.userRole,
  groups: config.userGroups ?? [],
  accessRoles: config.accessRoles ?? [],
  anonymous: isGuestSession(config.session.userId),
  unlockedReadPasswords: config.unlockedReadPasswords,
})

/** Who a view's filters are read for: the caller's session, role and app. */
type ViewReaderConfig = Pick<ViewRecordsConfig, 'session' | 'userRole' | 'app'>

/** The reader the view's filters name: none for a visitor with no account. */
const readerOf = (config: ViewReaderConfig) =>
  viewReader(config.session.userId, config.userRole, isGuestSession(config.session.userId))

/**
 * The reader with the values an administrator set on her account, on an app
 * declaring `auth.attributes`: read fresh, as a row rule reads them.
 */
export const readerWithAttributes = Effect.fn('tables.view-reader-with-attributes')(function* (
  config: ViewReaderConfig
) {
  const reader = readerOf(config)
  if (reader === undefined || (config.app.auth?.attributes ?? []).length === 0) return reader
  return { ...reader, attributes: yield* findUserAttributesById(reader.userId) }
})

/** Both conditions of a filter, ANDed: the read's own and one ratio side's. */
const andFilters = (
  left: QueryFilter | undefined,
  right: QueryFilter | undefined
): QueryFilter => ({ and: [...(left?.and ?? []), ...(right?.and ?? [])] })

/** A reader who may read no row of the table is answered as if it did not exist. */
const failTableNotFound = () => Effect.fail(new TableNotFoundError({ message: 'Table not found' }))

/**
 * A ratio's two counts over every row the view returns, read by the aggregate
 * read's own counting (reader rows and related-text rules included); nothing
 * when no ratio was asked.
 */
const readViewRatio = (
  config: ViewRecordsConfig,
  input: { readonly tableName: string; readonly filter: QueryFilter | undefined }
): Effect.Effect<
  { readonly ratio?: AggregateRatio },
  TableReadError | ValidationError | TableNotFoundError,
  TableRepository | AuthRepository | DataSourceRepository | OrganizationBoundary
> => {
  const sides = config.query?.ratio
  if (sides === undefined) return Effect.succeed({})
  return createAggregateRecordsProgram({
    session: config.session,
    tableName: input.tableName,
    app: config.app,
    userRole: config.userRole,
    userGroups: config.userGroups,
    filter: input.filter,
    includeDeleted: false,
    ratio: {
      numerator: andFilters(input.filter, sides.numerator),
      denominator: andFilters(input.filter, sides.denominator),
    },
  }).pipe(
    Effect.map(({ ratio }) => (ratio === undefined ? {} : { ratio })),
    // A reader who may read no row of the table is answered as if it did not exist.
    Effect.catchTag('NotFoundError', failTableNotFound),
    Effect.withSpan('tables.read-view-ratio')
  )
}

/**
 * The view's grouping and its colouring as this reader is served them, and the
 * read that serves both: the field she is served groups of comes with the rows,
 * the fields her colour rules read ride along and come back off the page.
 */
const colouredRead = (
  config: ViewRecordsConfig,
  table: Parameters<typeof viewColouringFor>[1],
  view: Parameters<typeof viewColouringFor>[2]
) => {
  const caller = callerOf(config)
  const colouring = viewColouringFor(config.app, table, view, caller)
  const groupBy = viewGroupingFor(config.app, table, view, caller)
  return {
    colouring,
    groupBy: viewGroupByParam(groupBy),
    ...colourReadFields(
      viewReadFields({ fields: view.fields, groupBy }, config.query?.fields),
      colouring
    ),
  }
}

/**
 * The page's records with the view's colours for this reader: the scales'
 * ends read over her rows of the view first, when a scale needs them.
 */
const colourPage = (
  config: ViewRecordsConfig,
  input: Omit<
    Parameters<typeof withViewColors>[1],
    'bounds' | 'colouring' | 'extras' | 'tables'
  > & {
    readonly coloured: ReturnType<typeof colouredRead>
    readonly filter: QueryFilter | undefined
    readonly page: ListRecordsResponse
  }
) =>
  Effect.map(
    readScaleBounds({
      ...{ app: config.app, tableName: input.table.name, session: config.session },
      ...{ userRole: config.userRole, userGroups: config.userGroups, filter: input.filter },
      scales: input.coloured.colouring.scales,
    }),
    (bounds) =>
      withViewColors(input.page.records, {
        ...input.coloured,
        table: input.table,
        tables: config.app.tables,
        reader: input.reader,
        clock: input.clock,
        bounds,
      })
  )

/** What serving a view to a reader needs. */
type ViewRequirements =
  | TableRepository
  | AuthRepository
  | DataSourceRepository
  | AiComputeProjectionServices
  | OrganizationBoundary

/**
 * The records of a view as one reader is served them. A relative date in its
 * filters (`$today`, `$now-1h`) reads as of this request, its day in the
 * instance zone: one clock reading for all of it.
 */
export function getViewRecordsProgram(config: ViewRecordsConfig): Effect.Effect<
  Pick<ListRecordsResponse, 'records' | 'pagination' | 'aggregations' | 'groups'> & {
    readonly ratio?: AggregateRatio
  },
  TableNotFoundError | ForbiddenError | TableReadError | ValidationError,
  ViewRequirements
> {
  return Effect.gen(function* () {
    const { tableId, viewId, app, userRole, session, query = {} } = config
    const table = findTableByIdOrName(app.tables, tableId)
    if (!table) return yield* new TableNotFoundError({ message: 'Table not found' })

    const view = findViewByKey(table.views, viewId)
    if (!view) return yield* new TableNotFoundError({ message: 'View not found' })

    if (!viewReadAdmits(app, table, view, callerOf(config))) {
      return yield* Effect.fail(
        new ForbiddenError('You do not have permission to access this view')
      )
    }

    // A condition naming the reader (`owner equals $currentUser.id`, a value of hers) reads as theirs.
    const reader = yield* readerWithAttributes(config)
    const env = yield* ProcessEnv
    const clock = relativeDateClockAt(serverNow(env), instanceZoneId(env))
    const readerFilters = viewFiltersForReader(view.filters, reader, clock, table, app.tables)
    const filter = mergeViewFilter(readerFilters, query.filter)
    const coloured = colouredRead(config, table, view)
    const page = yield* createListRecordsProgram({
      ...{ session, tableName: table.name, withProposals: config.withProposals === true },
      ...{ app, userRole },
      userGroups: config.userGroups,
      labels: query.labels,
      filter,
      includeDeleted: false,
      sort: query.sort ?? viewSortParam(view.sorts),
      sortByOptionOrder: true,
      fields: coloured.read,
      ...{ limit: query.limit, offset: query.offset },
      ...(query.aggregate !== undefined && { aggregate: query.aggregate }),
      ...(coloured.groupBy !== undefined && { groupBy: coloured.groupBy }),
      origin: config.origin,
      ...{ language: query.language, pageLanguage: query.pageLanguage },
      dayWindow: query.dayWindow,
    }).pipe(
      // A reader who may read no row of the table is answered as if it did not exist.
      Effect.catchTag('NotFoundError', failTableNotFound)
    )

    const ratio = yield* readViewRatio(config, { tableName: table.name, filter })
    const rows = yield* colourPage(config, { coloured, table, reader, clock, filter, page })
    const records = rows.map(withServedPresence(config, table, view))
    return { ...servedPage({ ...page, records }), ...ratio }
  }).pipe(Effect.withSpan('tables.get-view-records-program'))
}

type ViewRecord = ListRecordsResponse['records'][number]

/** The list program's page as this route answers it. */
const servedPage = (
  page: ListRecordsResponse
): Pick<ListRecordsResponse, 'records' | 'pagination' | 'aggregations' | 'groups' | 'days'> => ({
  records: page.records.map(withServedAiCompute),
  pagination: page.pagination,
  ...(page.aggregations !== undefined && { aggregations: page.aggregations }),
  ...(page.groups !== undefined && { groups: page.groups }),
  ...(page.days !== undefined && { days: page.days }),
})

/**
 * A record's `_aiCompute` block narrowed to the columns the record carries.
 *
 * The list program attaches one status entry per AI-compute field of the
 * TABLE, whatever the read selected — so through a view it would name a
 * column the view withholds, with its provider error text, to a reader the
 * view exists to keep from it. What survives is exactly what `fields` holds,
 * which is already the view's whitelist narrowed by the reader's grants.
 */
const withServedAiCompute = (record: ViewRecord): ViewRecord => {
  const { _aiCompute: aiCompute, ...rest } = record
  if (aiCompute === undefined) return record
  const served = Object.entries(aiCompute).filter(([field]) => field in record.fields)
  return served.length === 0 ? rest : { ...rest, _aiCompute: Object.fromEntries(served) }
}

/**
 * A record's `_writeOnly` flags as the view serves them. Someone who reads the
 * table is given every flag her field rules allow; someone the view alone lets
 * in is given those of the fields it lists (every one, when it lists none).
 */
const withServedPresence = (
  config: ViewRecordsConfig,
  table: Parameters<typeof tableReadAdmits>[1],
  { fields: listed = [] }: { readonly fields?: readonly string[] | undefined }
): ((record: ViewRecord) => ViewRecord) => {
  if (listed.length === 0 || tableReadAdmits(config.app, table, callerOf(config))) return identity
  return (record) => {
    const { _writeOnly: flags, ...rest } = record
    if (flags === undefined) return record
    const served = Object.entries(flags).filter(([field]) => listed.includes(field))
    return served.length === 0 ? rest : { ...rest, _writeOnly: Object.fromEntries(served) }
  }
}
