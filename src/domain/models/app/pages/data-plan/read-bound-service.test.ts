/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { DATA_PLAN_COVERAGE } from './coverage'
import { plannedReadsOf } from './planned-reads-service'
import {
  PAGE_READ_BOUND_MAX,
  pageReadBound as boundWith,
  pageReadBounds,
  type ReadBoundApp,
} from './read-bound-service'

const deals = { table: 'deals' }
const sparkline = { field: 'value', groupBy: 'closed_at', interval: 'day' }

/** The bound in an app whose tables declare no view, unless `app` says otherwise. */
const pageReadBound = (page: unknown, app: ReadBoundApp = {}): number =>
  boundWith(page, { tables: [], ...app })

/** An app whose `deals` table declares a view. */
const DEALS_WITH_VIEWS: ReadBoundApp = { tables: [{ name: 'deals', views: [{ id: 'won' }] }] }

const pageOf = (...components: readonly unknown[]) => ({ name: 'p', path: '/p', components })

/** The distinct keys a render in which every element draws names for these nodes, as handed to their islands. */
const keysARenderNames = (nodes: readonly Readonly<Record<string, unknown>>[]): number =>
  new Set(
    nodes.flatMap((node) =>
      plannedReadsOf(String(node['type']), {
        ...node,
        aggregateRead: true,
        sparklineRead: true,
      }).map((read) => read.key)
    )
  ).size

type ComponentType = keyof typeof DATA_PLAN_COVERAGE.componentTypes
type BindingKind = keyof typeof DATA_PLAN_COVERAGE.bindingKinds

/**
 * One element of each component type, bound the way the catalogue binds it.
 * Every type of the coverage manifest has a row, so a type cannot become
 * plan-capable without its bound being decided here.
 */
const COMPONENT_ROWS: Readonly<Record<ComponentType, Readonly<Record<string, unknown>>>> = {
  avatar: { type: 'avatar', dataSource: deals },
  button: { type: 'button', dataSource: deals },
  carousel: { type: 'carousel', dataSource: deals },
  chart: {
    type: 'chart',
    dataSource: deals,
    chartAggregate: { function: 'count', groupBy: 'stage' },
  },
  code: { type: 'code', contentFrom: { table: 'deals', field: 'body' } },
  combobox: { type: 'combobox', optionsFrom: deals },
  comments: { type: 'comments', dataSource: deals },
  container: { type: 'container', dataSource: deals },
  'description-list': { type: 'description-list', dataSource: deals },
  'event-calendar': { type: 'event-calendar', dataSource: deals },
  'filter-bar': { type: 'filter-bar', fieldsFrom: { table: 'deals' } },
  form: { type: 'form', dataSource: deals },
  gallery: { type: 'gallery', dataSource: deals },
  graph: { type: 'graph', dataSource: { tables: ['deals'] } },
  kanban: { type: 'kanban', dataSource: { ...deals, groupBy: 'stage' } },
  kpi: { type: 'kpi', dataSource: deals },
  list: { type: 'list', dataSource: deals },
  map: { type: 'map', dataSource: deals },
  matrix: { type: 'matrix', dataSource: deals },
  'message-scroller': { type: 'message-scroller', dataSource: deals },
  'native-select': { type: 'native-select', optionsFrom: deals },
  progress: { type: 'progress', dataSource: deals },
  'record-field': { type: 'record-field', dataSource: deals },
  'record-picker': { type: 'record-picker', source: deals },
  select: { type: 'select', optionsFrom: deals },
  sheet: { type: 'sheet', dataSource: deals },
  sidebar: { type: 'sidebar', dataSource: deals },
  spreadsheet: { type: 'spreadsheet', dataSource: deals },
  table: { type: 'table', dataSource: deals, columns: [{ field: 'name' }] },
  tabs: { type: 'tabs', dataSource: deals },
  timeline: { type: 'timeline', dataSource: deals },
  tree: { type: 'tree', dataSource: deals },
}

/** One element per binding kind of the manifest, bound by that kind. */
const BINDING_ROWS: Readonly<Record<BindingKind, Readonly<Record<string, unknown>>>> = {
  AuthSource: { type: 'text', dataSource: { auth: 'user' } },
  ChartDataSource: COMPONENT_ROWS.chart,
  CodeContentFrom: COMPONENT_ROWS.code,
  DataBoundComponentDataSource: COMPONENT_ROWS.kanban,
  DataSource: COMPONENT_ROWS.table,
  DataTableColumnsFrom: { type: 'table', columnsFrom: { table: 'deals' } },
  DataTableComponentDataSource: COMPONENT_ROWS.table,
  DescriptionListFieldsFromItem: COMPONENT_ROWS['description-list'],
  FilterBarFieldsFrom: COMPONENT_ROWS['filter-bar'],
  GraphDataSource: COMPONENT_ROWS.graph,
  GraphSystemDataSource: { type: 'graph', dataSource: { system: { endpoint: '/api/g' } } },
  GraphSystemSource: { type: 'graph', source: { system: { endpoint: '/api/g' } } },
  GraphTablesSource: { type: 'graph', source: { tables: ['deals'] } },
  KpiDataSource: COMPONENT_ROWS.kpi,
  KpiReadModelSource: { type: 'kpi', dataSource: { readModel: 'unpaid', value: 'total' } },
  ListComponentDataSource: COMPONENT_ROWS.list,
  MatrixDataSource: COMPONENT_ROWS.matrix,
  MatrixSystemDataSource: { type: 'matrix', dataSource: { system: { endpoint: '/api/m' } } },
  MatrixSystemSource: { type: 'matrix', source: { system: { endpoint: '/api/m' } } },
  PageCollection: { type: 'text', collection: deals },
  PageDataSourceBinding: { type: 'text', content: '$record.name' },
  PageSource: { type: 'text', content: '$record.name' },
  ReadModelSource: {
    type: 'table',
    dataSource: { readModel: 'unpaid' },
    columns: [{ field: 'client' }],
  },
  RecordDrawerDataSource: COMPONENT_ROWS.sheet,
  RecordDrawerDataSourceBinding: COMPONENT_ROWS.sheet,
  RecordFieldDataSource: COMPONENT_ROWS['record-field'],
  RecordPickerSource: COMPONENT_ROWS['record-picker'],
  SelectOptionSource: COMPONENT_ROWS.select,
  SelectOptionSourceBinding: COMPONENT_ROWS.select,
  SelectOptionsFrom: COMPONENT_ROWS.select,
  SelectSystemOptionSource: { type: 'select', optionsFrom: { system: { endpoint: '/api/o' } } },
  SidebarBadgeSource: COMPONENT_ROWS.sidebar,
  SidebarChildrenSource: COMPONENT_ROWS.sidebar,
  SidebarGroupSource: COMPONENT_ROWS.sidebar,
  SidebarItemSource: COMPONENT_ROWS.sidebar,
  table: COMPONENT_ROWS.gallery,
}

const isPlanned = (entry: unknown): boolean => typeof entry === 'function'

describe('pageReadBound: the component catalogue', () => {
  for (const [type, entry] of Object.entries(DATA_PLAN_COVERAGE.componentTypes)) {
    const node = COMPONENT_ROWS[type as ComponentType]
    test(`${type}: ${isPlanned(entry) ? 'planned, counted' : 'not planned, 0'}`, () => {
      const bound = pageReadBound(pageOf(node))
      if (!isPlanned(entry)) expect(bound).toBe(0)
      else {
        expect(bound).toBe(1)
        expect(bound).toBe(keysARenderNames([node]))
      }
    })
  }

  for (const [kind, entry] of Object.entries(DATA_PLAN_COVERAGE.bindingKinds)) {
    test(`binding ${kind}: ${isPlanned(entry) ? 'planned, counted' : 'not planned, 0'}`, () => {
      expect(pageReadBound(pageOf(BINDING_ROWS[kind as BindingKind]))).toBe(
        isPlanned(entry) ? 1 : 0
      )
    })
  }

  test('side reads count: a switcher’s views list, a figure’s sparkline', () => {
    const grid = { type: 'table', dataSource: deals }
    const figure = { type: 'kpi', dataSource: deals, sparkline }
    expect(pageReadBound(pageOf(grid), DEALS_WITH_VIEWS)).toBe(2)
    expect(pageReadBound(pageOf(figure))).toBe(2)
    expect(pageReadBound(pageOf(figure))).toBe(keysARenderNames([figure]))
  })

  test('a grid over a table with views opens a switcher unless it says not to', () => {
    const bound = { type: 'table', dataSource: { ...deals, view: 'won' } }
    expect(pageReadBound(pageOf(bound), DEALS_WITH_VIEWS)).toBe(2)
    expect(pageReadBound(pageOf({ ...bound, viewSwitcher: false }), DEALS_WITH_VIEWS)).toBe(1)
    expect(pageReadBound(pageOf(bound))).toBe(1)
    // Without the app's tables, every table may declare views: never fewer.
    expect(boundWith(pageOf(bound))).toBe(2)
  })

  test('a system source counts when its endpoint is the app’s own, and not with a placeholder left', () => {
    const tiles = { type: 'kpi', dataSource: { system: { endpoint: '/api/stats/open' } } }
    const filled = { type: 'kpi', dataSource: { system: { endpoint: '/api/stats/:id' } } }
    expect(pageReadBound(pageOf(tiles))).toBe(1)
    expect(pageReadBound(pageOf(filled))).toBe(0)
  })

  test('the variants left to the browser count nothing', () => {
    expect(pageReadBound(pageOf({ type: 'table', dataSource: { ...deals, bindTo: 's' } }))).toBe(0)
    expect(pageReadBound(pageOf({ type: 'table', dataSource: deals, groupBy: 'x' }))).toBe(0)
    expect(pageReadBound(pageOf({ type: 'chart', dataSource: deals }))).toBe(0)
  })
})

describe('pageReadBound: elements bound to a read model', () => {
  const unpaid = { readModel: 'unpaid', params: { client: '$param.client' } }

  test('a figure, a grid, a chart, a board and a list each count; a calendar and a gallery do not', () => {
    const one = (type: string, more: object = {}) =>
      pageReadBound(pageOf({ type, dataSource: unpaid, ...more }))
    expect(one('kpi', { dataSource: { ...unpaid, value: 'total' } })).toBe(1)
    expect(one('table')).toBe(1)
    expect(one('chart')).toBe(1)
    expect(one('kanban')).toBe(1)
    expect(one('list')).toBe(1)
    expect(one('event-calendar')).toBe(0)
    expect(one('timeline')).toBe(0)
    expect(one('gallery')).toBe(0)
    expect(one('container', { children: [{ type: 'text', content: '$record.name' }] })).toBe(0)
  })

  test('its params are resolved per request, so two elements are never proved one read', () => {
    const grid = { type: 'table', dataSource: unpaid }
    const chart = { type: 'chart', dataSource: unpaid }
    expect(pageReadBound(pageOf(grid, chart))).toBe(2)
    expect(pageReadBound(pageOf(grid, { ...grid, props: { id: 'again' } }))).toBe(1)
  })
})

describe('pageReadBound: where elements sit, and when two are one read', () => {
  const figure = { type: 'kpi', dataSource: deals, props: { 'data-testid': 'a' } }

  test('identical questions are one read; what only draws does not tell them apart', () => {
    expect(pageReadBound(pageOf(figure, { ...figure, props: { 'data-testid': 'b' } }))).toBe(1)
    const won = {
      ...figure,
      dataSource: { ...deals, filter: [{ field: 's', operator: 'eq', value: 'won' }] },
    }
    expect(pageReadBound(pageOf(figure, won))).toBe(2)
  })

  test('an element repeated per row counts once', () => {
    const perRow = {
      type: 'list',
      dataSource: deals,
      children: [
        {
          type: 'kpi',
          dataSource: {
            table: 'notes',
            filter: [{ field: 'deal', operator: 'eq', value: '$record.id' }],
          },
        },
      ],
    }
    expect(pageReadBound(pageOf(perRow))).toBe(2)
  })

  test('nested anywhere, layout included, counts', () => {
    const page = {
      ...pageOf({ type: 'container', children: [{ type: 'container', children: [figure] }] }),
      layout: { header: [{ ...figure, dataSource: { table: 'notes' } }] },
    }
    expect(pageReadBound(page)).toBe(2)
  })

  test('a template counts at each placement whose variables differ, once for identical ones', () => {
    const templates = [
      {
        name: 'tile',
        type: 'kpi',
        dataSource: {
          table: 'deals',
          filter: [{ field: 's', operator: 'eq', value: '$vars.stage' }],
        },
      },
    ]
    const open = { $ref: 'tile', vars: { stage: 'open' } }
    const won = { $ref: 'tile', vars: { stage: 'won' } }
    expect(pageReadBound(pageOf(open, won), { components: templates })).toBe(2)
    expect(pageReadBound(pageOf(open, { ...open }), { components: templates })).toBe(1)
    expect(pageReadBound(pageOf({ component: 'tile' }), { components: templates })).toBe(1)
  })

  test('a template taking its data source from a declared input counts where it is placed', () => {
    const templates = [
      {
        name: 'grid',
        type: 'table',
        inputs: { source: { kind: 'json', required: true } },
        dataSource: '$source',
      },
    ]
    const placed = { component: 'grid', vars: { source: { table: 'deals' } } }
    expect(pageReadBound(pageOf(placed), { components: templates })).toBe(
      pageReadBound(pageOf({ type: 'table', dataSource: { table: 'deals' } }))
    )
    expect(pageReadBound(pageOf(placed), { components: templates })).toBeGreaterThan(0)
  })

  test('a template that places itself is walked once per path and ends', () => {
    const templates = [{ name: 'loop', type: 'container', children: [figure, { $ref: 'loop' }] }]
    expect(pageReadBound(pageOf({ $ref: 'loop' }), { components: templates })).toBe(1)
  })

  test(`capped at ${String(PAGE_READ_BOUND_MAX)}`, () => {
    const many = Array.from({ length: 70 }, (_, n) => ({
      type: 'kpi',
      dataSource: { table: `t${String(n)}` },
    }))
    expect(pageReadBound(pageOf(...many))).toBe(PAGE_READ_BOUND_MAX)
  })

  test('a page that plans nothing is 0', () => {
    expect(pageReadBound(pageOf({ type: 'text', content: 'hello' }))).toBe(0)
    expect(pageReadBound(undefined)).toBe(0)
  })

  test('compiled once per app, the same for every request of a page', () => {
    const page = pageOf(figure)
    const bounds = pageReadBounds({ pages: [page, pageOf()], tables: [] })
    expect(bounds.get(page)).toBe(1)
    expect(pageReadBound(page)).toBe(pageReadBound(structuredClone(page)))
  })
})

describe('a grid over a system endpoint', () => {
  const people = {
    type: 'table',
    dataSource: { system: { endpoint: '/api/admin/people', totalKey: 'total' } },
    pagination: { pageSize: 25 },
  }
  const narrowed = {
    ...people,
    dataSource: { system: { ...people.dataSource.system, bindTo: 'people-filter' } },
  }

  test('counts once when it numbers its pages, not at all otherwise', () => {
    expect(pageReadBound(pageOf(people, people))).toBe(1)
    expect(pageReadBound(pageOf({ ...people, pagination: undefined }))).toBe(0)
  })

  test('on a channel its first read follows the address, so it is counted as a grid', () => {
    expect(pageReadBound(pageOf(narrowed))).toBe(1)
  })

  test('a plan running only some reads bounds only those', () => {
    const page = pageOf(people, { type: 'table', dataSource: deals })
    expect(boundWith(page, { tables: [] })).toBe(2)
    expect(boundWith(page, { tables: [] }, ({ path }) => path === '/api/admin/people')).toBe(1)
  })
})
