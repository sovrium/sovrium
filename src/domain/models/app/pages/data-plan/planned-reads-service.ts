/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { MAX_PAGE_SIZE } from '@/domain/kernel/sql/page-window'
import { readKeyOf, readOfKey, type ReadQuery } from '@/domain/models/api/tables/read-key'
import {
  cappedPageSize,
  figureAggregateParam,
  figureFilterParam,
  gridFilterParam,
  gridPagination,
  labelsParam,
  sortParam,
  summaryAggregateParam,
} from '@/domain/models/api/tables/records-read-query'
import { boardCountsQuery } from './board-counts-service'
import {
  isReadModelEndpoint,
  readModelSystemSource,
  type ReadModelBindingValue,
} from './read-model-read-service'
import type {
  DataTableColumn,
  DataTablePagination,
  DataTableSummaryItem,
} from '@/domain/models/app/pages/components/component-types/data/table/schema'
import type { DataFilter, DataSort } from '@/domain/models/app/pages/components/data-source'

/**
 * How many reads one page runs at once: its planned reads, and the reads of the
 * sections the server draws from a source. The next starts when one is answered.
 */
export const PAGE_DATA_PLAN_WIDTH = 6

/**
 * The page data plan's cases: for each island that reads at mount, the one GET
 * it sends first, as a key.
 *
 * A case reads what the island itself is handed (its decoded binding and the
 * props the renderer gives it), never the request: the same island on the same
 * page always plans the same key, for every reader. Who may read what is the
 * GET's own business when the plan runs it as the reader
 * (`application/use-cases/pages/run-page-data-plan.ts`), so a case decides
 * only WHICH question an island asks, and answers `undefined` for an island
 * whose first question depends on something only the browser knows (a control
 * it is bound to, a view the reader picks, a system endpoint): that island
 * reads after mount, as before.
 */

/** One planned read: the key the island looks its answer up by, and the GET it names. */
export interface PlannedRead {
  readonly key: string
  readonly path: string
  readonly query: ReadQuery
}

/** The parts of a table binding a case reads. */
export interface PlannedBinding {
  readonly table?: unknown
  readonly view?: unknown
  readonly system?: unknown
  /** A binding to a read model: its name, and its params as written. */
  readonly readModel?: unknown
  readonly params?: unknown
  readonly bindTo?: unknown
  readonly sharedFilter?: unknown
  readonly filter?: readonly DataFilter[]
  readonly sort?: readonly DataSort[]
  readonly limit?: number
  readonly lang?: unknown
  readonly pagination?: { readonly pageSize?: number }
  /** The fields the element draws, stamped by its renderer (`drawn-fields-service.ts`). */
  readonly readFields?: unknown
}

/** Defined: the value; undefined: no parameter. */
const param = (name: string, value: string | undefined): ReadQuery =>
  value === undefined ? {} : { [name]: value }

/**
 * A rows read's `fields`: the ones its element draws, when its renderer stamped
 * them, each row answered with only its id and the envelope keys those fields
 * name (`envelope=lean`).
 */
const fieldsQuery = (binding: PlannedBinding | undefined): ReadQuery =>
  typeof binding?.readFields === 'string' ? { fields: binding.readFields, envelope: 'lean' } : {}

const planned = (path: string, query: ReadQuery): PlannedRead => ({
  key: readKeyOf(path, query),
  path,
  query,
})

/**
 * The table a binding reads by itself, or `undefined` when its first question
 * waits on the browser: a control it is bound to (`bindTo`, `sharedFilter`) or
 * a source that is not a table (`system`).
 */
const ownTableOf = (binding: PlannedBinding | undefined): string | undefined =>
  binding !== undefined &&
  typeof binding.table === 'string' &&
  binding.system === undefined &&
  binding.bindTo === undefined &&
  binding.sharedFilter === undefined
    ? binding.table
    : undefined

const aggregatePath = (table: string): string =>
  `/api/tables/${encodeURIComponent(table)}/aggregate`

/** What a grid is handed that its first read depends on. */
export interface PlannedGridInputs {
  readonly dataSource?: PlannedBinding
  readonly isViewBound?: unknown
  readonly viewSwitcher?: unknown
  readonly groupBy?: unknown
  readonly pagination?: DataTablePagination
  readonly summary?: readonly DataTableSummaryItem[]
  readonly columns?: readonly DataTableColumn[]
}

/**
 * The view a grid opens on, as its island picks it before the reader does:
 * the view it is bound to; else, with a switcher, the default view the server
 * resolved for this reader (`null`: none, so the table itself). `undefined`
 * when the opening view is not known here (a switcher whose default the server
 * could not resolve): the island then decides in the browser.
 */
const openingViewOf = (inputs: PlannedGridInputs): { readonly view?: string } | undefined => {
  const bound = inputs.dataSource?.view
  if (typeof bound === 'string') return { view: bound }
  if (inputs.viewSwitcher === undefined) return {}
  const opening = (inputs.viewSwitcher as { readonly defaultView?: unknown }).defaultView
  if (opening === null) return {}
  return typeof opening === 'string' ? { view: opening } : undefined
}

/** The records route a grid's first page reads: its table's, or the view's it is bound to. */
const gridRecordsPath = (table: string, view: string | undefined): string =>
  typeof view === 'string'
    ? `/api/tables/${encodeURIComponent(table)}/views/${encodeURIComponent(view)}/records`
    : `/api/tables/${encodeURIComponent(table)}/records`

/** Whether a grid reads as a feed from an offset (`loadMore`, `infinite`). */
const readsAsFeed = (pagination: DataTablePagination | undefined): boolean =>
  pagination?.style === 'loadMore' || pagination?.style === 'infinite'

/** The query of a grid's first page. */
const gridFirstPageQuery = (
  inputs: PlannedGridInputs,
  pagination: DataTablePagination | undefined
): ReadQuery => {
  const binding = inputs.dataSource
  return {
    page: '1',
    limit: String(cappedPageSize(binding?.limit, pagination?.pageSize)),
    ...param('sort', sortParam(binding?.sort)),
    ...param('filter', gridFilterParam(binding?.filter)),
    ...param('aggregate', summaryAggregateParam(inputs.summary)),
    ...param('labels', labelsParam(inputs.columns)),
    ...param('lang', typeof binding?.lang === 'string' ? binding.lang : undefined),
    ...fieldsQuery(binding),
  }
}

/**
 * A grid's first page, from its table's records route or, opening on a view
 * (the one it is bound to, or its switcher's default), from the view's own
 * records route (the view's read grant). Not planned when it groups, when its
 * opening view is not known on the server, or when it reads as a feed
 * (`loadMore`, `infinite`) from an offset.
 */
export function planGridRead(inputs: PlannedGridInputs): PlannedRead | undefined {
  const model = readModelReadOf(inputs.dataSource, 'table')
  if (model !== undefined) return model.read && planReadModelPage(model.read, inputs.pagination)
  const table = ownTableOf(inputs.dataSource)
  const opening = openingViewOf(inputs)
  if (table === undefined || opening === undefined || inputs.groupBy !== undefined) return undefined
  const pagination = gridPagination(inputs.pagination, inputs.dataSource ?? {})
  if (readsAsFeed(pagination)) return undefined
  return planned(gridRecordsPath(table, opening.view), gridFirstPageQuery(inputs, pagination))
}

/** One side of a ratio figure. */
interface PlannedRatioSide {
  readonly filter?: readonly DataFilter[]
}

/** What a KPI is handed that its first read depends on. */
export interface PlannedKpiInputs {
  readonly dataSource?: PlannedBinding
  readonly kpiAggregate?: {
    readonly function: string
    readonly field?: string
    readonly numerator?: PlannedRatioSide
    readonly denominator?: PlannedRatioSide
  }
  readonly aggregateRead?: unknown
  readonly sparkline?: {
    readonly field: string
    readonly groupBy: string
    readonly interval: string
  }
  readonly sparklineRead?: unknown
}

/**
 * A KPI's figure: the GET of its system endpoint, or one aggregate over its
 * table. Not planned when the KPI reduces a page of records in the browser (no
 * aggregate read, or a sparkline it draws from records).
 */
export function planKpiRead(inputs: PlannedKpiInputs): PlannedRead | undefined {
  const model = readModelReadOf(inputs.dataSource, 'kpi')
  if (model !== undefined) return model.read
  return inputs.dataSource?.system === undefined
    ? planKpiAggregateRead(inputs)
    : planSystemRead(inputs.dataSource.system as PlannedSystemSource)
}

/** A KPI's figure over its table: one aggregate, when it is not reduced in the browser. */
function planKpiAggregateRead(inputs: PlannedKpiInputs): PlannedRead | undefined {
  const table = ownTableOf(inputs.dataSource)
  const sparklineFromRecords = inputs.sparkline !== undefined && inputs.sparklineRead !== true
  if (table === undefined || inputs.aggregateRead !== true || sparklineFromRecords) return undefined
  const aggregate = inputs.kpiAggregate ?? { function: 'count' }
  const { view } = inputs.dataSource ?? {}
  return planned(aggregatePath(table), {
    ...param('filter', figureFilterParam(inputs.dataSource?.filter)),
    ...param('aggregate', figureAggregateParam(aggregate)),
    ...ratioQuery(aggregate),
    ...param('view', typeof view === 'string' ? view : undefined),
  })
}

/**
 * A KPI's sparkline: one grouped aggregate, the sum of its field per bucket of
 * its date field, planned beside its figure when both are aggregate reads.
 */
export function planSparklineRead(inputs: PlannedKpiInputs): PlannedRead | undefined {
  const table = ownTableOf(inputs.dataSource)
  const { sparkline } = inputs
  if (table === undefined || sparkline === undefined || inputs.sparklineRead !== true)
    return undefined
  if (planKpiRead(inputs) === undefined) return undefined
  const { view } = inputs.dataSource ?? {}
  return planned(aggregatePath(table), {
    ...param('filter', figureFilterParam(inputs.dataSource?.filter)),
    aggregate: `${sparkline.field}:sum`,
    groupBy: sparkline.groupBy,
    interval: sparkline.interval,
    ...param('view', typeof view === 'string' ? view : undefined),
  })
}

/** A ratio figure's two filters, sent only when both sides filter. */
const ratioQuery = (aggregate: NonNullable<PlannedKpiInputs['kpiAggregate']>): ReadQuery => {
  const numerator = figureFilterParam(aggregate.numerator?.filter)
  const denominator = figureFilterParam(aggregate.denominator?.filter)
  return aggregate.function === 'ratio' && numerator !== undefined && denominator !== undefined
    ? { numerator, denominator }
    : {}
}

/** What a chart is handed that its first read depends on. */
export interface PlannedChartInputs {
  readonly dataSource?: PlannedBinding
  readonly chartAggregate?: {
    readonly function: string
    readonly field?: string
    readonly groupBy: string
    readonly interval?: string
    readonly bins?: { readonly width: number } | { readonly count: number }
  }
  readonly aggregateRead?: unknown
}

const binsParam = (bins: NonNullable<PlannedChartInputs['chartAggregate']>['bins']): ReadQuery =>
  bins === undefined
    ? {}
    : 'width' in bins
      ? { binWidth: String(bins.width) }
      : { binCount: String(bins.count) }

/**
 * A chart's groups: the GET of its system endpoint, or one grouped aggregate
 * over its table or the view it is bound to. Not planned when the chart groups
 * records in the browser.
 */
export function planChartRead(inputs: PlannedChartInputs): PlannedRead | undefined {
  const model = readModelReadOf(inputs.dataSource, 'chart')
  if (model !== undefined) return model.read
  if (inputs.dataSource?.system !== undefined)
    return planSystemRead(inputs.dataSource.system as PlannedSystemSource)
  return planChartAggregateRead(inputs)
}

/** A chart's groups over its table: one grouped aggregate. */
function planChartAggregateRead(inputs: PlannedChartInputs): PlannedRead | undefined {
  const table = ownTableOf(inputs.dataSource)
  const config = inputs.chartAggregate
  if (table === undefined || config === undefined || inputs.aggregateRead !== true) return undefined
  const { view } = inputs.dataSource ?? {}
  return planned(aggregatePath(table), {
    ...param('filter', figureFilterParam(inputs.dataSource?.filter)),
    ...param('aggregate', figureAggregateParam(config)),
    groupBy: config.groupBy,
    ...param('interval', config.interval),
    ...binsParam(config.bins),
    ...param('view', typeof view === 'string' ? view : undefined),
  })
}

/** What a board is handed that its first read depends on. */
export interface PlannedBoardInputs {
  readonly dataSource?: PlannedBinding
  /** Its column axis: what each column's badge counts, server-side. */
  readonly kanbanGroupBy?: unknown
  /** Its lane axis, when it has one. */
  readonly swimlanes?: unknown
  /** The column field's declared options: without them its columns are bounded. */
  readonly columnOptions?: unknown
}

/**
 * A board's cards: the first page of its table's records route (or of the view
 * it is bound to), every card at once, as the largest page the API serves, in
 * its binding's sort and filter. Over its table, the read also asks the
 * database to count each column (`groupBy`), so a badge is the number of
 * records of its column the reader may read, never the cards held. Not planned
 * when a control it is bound to or a system endpoint decides its question.
 */
export function planBoardRead(inputs: PlannedBoardInputs): PlannedRead | undefined {
  return planReadModelRows(inputs.dataSource, 'kanban') ?? planTableBoardRead(inputs)
}

/** A board's cards over its table. */
function planTableBoardRead(inputs: PlannedBoardInputs): PlannedRead | undefined {
  const table = ownTableOf(inputs.dataSource)
  if (table === undefined) return undefined
  const binding = inputs.dataSource
  const view = typeof binding?.view === 'string' ? binding.view : undefined
  return planned(gridRecordsPath(table, view), {
    ...param('lang', typeof binding?.lang === 'string' ? binding.lang : undefined),
    page: '1',
    limit: String(MAX_PAGE_SIZE),
    ...param('sort', sortParam(binding?.sort)),
    ...param('filter', gridFilterParam(binding?.filter)),
    // A view groups by its own declaration: its columns count the cards it answers.
    ...(view === undefined ? boardCountsQuery(inputs) : undefined),
    ...fieldsQuery(binding),
  })
}

/** What a list is handed that its first read depends on. */
export interface PlannedListInputs {
  readonly dataSource?: PlannedBinding
  /** The field whose body each row draws, prepared by the server (`?listBody=`). */
  readonly listBody?: unknown
}

/** A list's page size: its binding's `limit`, never past the largest page the API serves. */
const listPageSize = (limit: number | undefined): number =>
  limit !== undefined && limit > 0 ? Math.min(Math.floor(limit), MAX_PAGE_SIZE) : MAX_PAGE_SIZE

/**
 * A list's first page: its table's records route (or the view's it is bound
 * to), its binding's `limit` as the page size, its sort and filter, the body
 * it draws under each row and the fields it draws. The server draws its first
 * page in the HTML from this same read, and the entry is what its island
 * starts from. Not planned when a control or a system endpoint decides its
 * question.
 */
export function planListRead(inputs: PlannedListInputs): PlannedRead | undefined {
  return planReadModelRows(inputs.dataSource, 'list') ?? planTableListRead(inputs)
}

/** A list's first page over its table. */
function planTableListRead(inputs: PlannedListInputs): PlannedRead | undefined {
  const table = ownTableOf(inputs.dataSource)
  if (table === undefined) return undefined
  const binding = inputs.dataSource
  const view = typeof binding?.view === 'string' ? binding.view : undefined
  return planned(gridRecordsPath(table, view), {
    ...param('lang', typeof binding?.lang === 'string' ? binding.lang : undefined),
    ...param('listBody', typeof inputs.listBody === 'string' ? inputs.listBody : undefined),
    page: '1',
    limit: String(listPageSize(binding?.limit)),
    ...param('sort', sortParam(binding?.sort)),
    ...param('filter', gridFilterParam(binding?.filter)),
    ...fieldsQuery(binding),
  })
}

/**
 * The read of a binding to a read model: the one its request bound it to (the
 * `endpoint` of its `system` source, its params resolved), or, read off the
 * config alone (the read bound), the one its name and its params as written
 * make. `undefined` for a binding that names no read model; with no `read`
 * for one whose read was refused (a param that resolved to no value), which
 * reads nothing.
 */
const readModelReadOf = (
  binding: PlannedBinding | undefined,
  type: string
): { readonly read?: PlannedRead } | undefined => {
  if (typeof binding?.readModel !== 'string') return undefined
  const bound = (binding.system as { readonly endpoint?: unknown } | undefined)?.endpoint
  const endpoint =
    binding.system === undefined
      ? readModelSystemSource(binding.readModel, {
          params: binding.params as Readonly<Record<string, ReadModelBindingValue>> | undefined,
          type,
        })?.endpoint
      : bound
  if (typeof endpoint !== 'string' || !isReadModelEndpoint(endpoint)) return {}
  const { path, query } = readOfKey(endpoint)
  return { read: planned(path, query) }
}

/**
 * The rows an element drawing every row it is given reads of a read model: the
 * read model's read, through the window its type asks for. `undefined` for a
 * binding that names no read model, or whose read was refused.
 */
function planReadModelRows(
  binding: PlannedBinding | undefined,
  type: string
): PlannedRead | undefined {
  return readModelReadOf(binding, type)?.read
}

/**
 * A grid's first page of a read model: the read model's read, with the page
 * size the grid numbers its pages by as its `limit`.
 */
function planReadModelPage(
  read: PlannedRead,
  pagination: DataTablePagination | undefined
): PlannedRead {
  return planned(read.path, {
    ...read.query,
    limit: String(cappedPageSize(undefined, pagination?.pageSize)),
  })
}

/** The component types whose island the plan answers, and the case each runs. */
export const PLANNED_ISLAND_CASES = {
  table: (inputs: Readonly<Record<string, unknown>>) => planGridRead(inputs as PlannedGridInputs),
  kpi: (inputs: Readonly<Record<string, unknown>>) => planKpiRead(inputs as PlannedKpiInputs),
  chart: (inputs: Readonly<Record<string, unknown>>) => planChartRead(inputs as PlannedChartInputs),
  kanban: (inputs: Readonly<Record<string, unknown>>) =>
    planBoardRead(inputs as PlannedBoardInputs),
  list: (inputs: Readonly<Record<string, unknown>>) => planListRead(inputs as PlannedListInputs),
} as const

/** The read the island of a component `type` sends first, when the plan can answer it. */
export const plannedReadOf = (
  type: string,
  inputs: Readonly<Record<string, unknown>>
): PlannedRead | undefined =>
  type in PLANNED_ISLAND_CASES
    ? PLANNED_ISLAND_CASES[type as keyof typeof PLANNED_ISLAND_CASES](inputs)
    : undefined

/**
 * The list of views a grid's switcher reads at mount: planned beside the
 * grid's first page whenever that page is, so the switcher draws with no read.
 */
export function planViewsListRead(inputs: PlannedGridInputs): PlannedRead | undefined {
  const table = ownTableOf(inputs.dataSource)
  if (table === undefined || inputs.viewSwitcher === undefined) return undefined
  if (planGridRead(inputs) === undefined) return undefined
  return planned(`/api/tables/${encodeURIComponent(table)}/views`, {})
}

/**
 * The other reads an island sends at mount beside its first one, each its
 * own key: a grid's switcher's views list, a KPI's sparkline.
 */
const PLANNED_SIDE_CASES: Readonly<
  Record<
    string,
    (inputs: Readonly<Record<string, unknown>>) => readonly (PlannedRead | undefined)[]
  >
> = {
  table: (inputs) => [planViewsListRead(inputs as PlannedGridInputs)],
  kpi: (inputs) => [planSparklineRead(inputs as PlannedKpiInputs)],
}

/** Every read the island of a component `type` sends at mount that the plan answers, first one first. */
export const plannedReadsOf = (
  type: string,
  inputs: Readonly<Record<string, unknown>>
): readonly PlannedRead[] =>
  [plannedReadOf(type, inputs), ...(PLANNED_SIDE_CASES[type]?.(inputs) ?? [])].filter(
    (read): read is PlannedRead => read !== undefined
  )

/** A system endpoint the plan may read: a path of the app's own API, no placeholder left. */
const PLANNABLE_ENDPOINT = /^\/api\/[A-Za-z0-9_-]+(?:\/[A-Za-z0-9_.-]+)*$/

/** The endpoint, when the plan may read it; `undefined` for anything else. */
export const plannableEndpoint = (endpoint: unknown): string | undefined =>
  typeof endpoint === 'string' && PLANNABLE_ENDPOINT.test(endpoint) && !endpoint.includes('..')
    ? endpoint
    : undefined

/** A system source: an endpoint of the app's own API, and the static query it is read with. */
export interface PlannedSystemSource {
  readonly endpoint?: unknown
  readonly query?: Readonly<Record<string, string | number | boolean>>
}

/**
 * The read of a system source: the GET its island sends, its endpoint with its
 * static query (every value as text, as the browser writes it). Not planned for
 * an endpoint that still holds a placeholder or names anything but the app's
 * own API.
 */
export function planSystemRead(system: PlannedSystemSource | undefined): PlannedRead | undefined {
  const endpoint = plannableEndpoint(system?.endpoint)
  if (endpoint === undefined) return undefined
  const query = Object.fromEntries(
    Object.entries(system?.query ?? {}).map(([name, value]) => [name, String(value)] as const)
  )
  return planned(endpoint, query)
}

/** The objects a walk over a decoded config visits: every object, at any depth. */
const objectsIn = (value: unknown): readonly Readonly<Record<string, unknown>>[] => {
  if (Array.isArray(value)) return value.flatMap(objectsIn)
  if (typeof value !== 'object' || value === null) return []
  const record = value as Readonly<Record<string, unknown>>
  return [record, ...Object.values(record).flatMap(objectsIn)]
}

/**
 * The system endpoints a decoded config declares a plannable read of (every
 * `system: { endpoint }` it holds): the only addresses besides the record
 * reads a planned key may name, so a key read off a drawn page can never make
 * the plan read any other route.
 */
export function declaredSystemEndpoints(config: unknown): ReadonlySet<string> {
  return new Set(
    objectsIn(config).flatMap((object) => {
      const { system } = object
      const endpoint =
        typeof system === 'object' && system !== null
          ? plannableEndpoint((system as { readonly endpoint?: unknown }).endpoint)
          : undefined
      return endpoint === undefined ? [] : [endpoint]
    })
  )
}

/** The most a page's data block carries, in bytes of JSON. */
export const PAGE_DATA_CEILING_BYTES = 64 * 1024

/** An answered read, as the page's data block carries it. */
export interface PlannedAnswer {
  readonly key: string
  readonly status: number
  readonly body: unknown
}

/** The data block's own JSON overhead: `{"answers":{}}`. */
const BLOCK_OVERHEAD = JSON.stringify({ answers: {} }).length

const entryBytes = ({ key, status, body }: PlannedAnswer): number =>
  // `"key":{"status":n,"body":…}` and its separating comma.
  JSON.stringify({ [key]: { status, body } }).length - 1

/**
 * The answers a page's data block carries: in page order, each while it still
 * fits under {@link PAGE_DATA_CEILING_BYTES}; one that does not is left out, and
 * the ones after it are still tried. A key asked twice is carried once.
 */
export function answersUnderCeiling(
  answers: readonly PlannedAnswer[],
  ceiling: number = PAGE_DATA_CEILING_BYTES
): Readonly<Record<string, { readonly status: number; readonly body: unknown }>> {
  const kept = answers.reduce<{
    readonly bytes: number
    readonly entries: readonly PlannedAnswer[]
  }>(
    (acc, answer) => {
      if (acc.entries.some((entry) => entry.key === answer.key)) return acc
      const bytes = acc.bytes + entryBytes(answer)
      return bytes > ceiling ? acc : { bytes, entries: [...acc.entries, answer] }
    },
    { bytes: BLOCK_OVERHEAD, entries: [] }
  )
  return Object.fromEntries(
    kept.entries.map(({ key, status, body }) => [key, { status, body }] as const)
  )
}
