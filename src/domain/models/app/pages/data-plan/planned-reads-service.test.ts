/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  PAGE_DATA_PLAN_WIDTH,
  answersUnderCeiling,
  planBoardRead,
  planListRead,
  declaredSystemEndpoints,
  planChartRead,
  planGridRead,
  planKpiRead,
  plannedReadOf,
  plannedReadsOf,
  type PlannedBinding,
} from './planned-reads-service'
import { planSystemRead } from './system-read-service'

const deals = { table: 'deals' }
const sparkline = { field: 'value', groupBy: 'closed_at', interval: 'day' }

describe('PAGE_DATA_PLAN_WIDTH', () => {
  test('a page runs six reads at once', () => {
    expect(PAGE_DATA_PLAN_WIDTH).toBe(6)
  })
})

describe('planGridRead', () => {
  test("a grid's first page: page 1, its size, its sort and filter, keyed by sorted name", () => {
    const read = planGridRead({
      dataSource: {
        ...deals,
        filter: [{ field: 'stage', operator: 'eq', value: 'open' }],
        sort: [{ field: 'name', direction: 'asc' }],
      },
    })
    expect(read?.path).toBe('/api/tables/deals/records')
    expect(read?.query).toEqual({
      page: '1',
      limit: '25',
      sort: 'name:asc',
      filter: JSON.stringify({ and: [{ field: 'stage', operator: 'equals', value: 'open' }] }),
    })
    expect(read?.key.startsWith('/api/tables/deals/records?filter=')).toBe(true)
  })

  test('not planned when the browser decides its first question', () => {
    expect(planGridRead({ dataSource: { ...deals, bindTo: 'search' } })).toBeUndefined()
    expect(planGridRead({ dataSource: { system: { endpoint: '/x' } } })).toBeUndefined()
    expect(planGridRead({ dataSource: deals, viewSwitcher: {} })).toBeUndefined()
    expect(planGridRead({ dataSource: deals, groupBy: { field: 'stage' } })).toBeUndefined()
    expect(planGridRead({ dataSource: deals, pagination: { style: 'loadMore' } })).toBeUndefined()
  })

  test('a grid opening on a view reads the view’s records route', () => {
    expect(planGridRead({ dataSource: { ...deals, view: 'mine' } })?.path).toBe(
      '/api/tables/deals/views/mine/records'
    )
    expect(planGridRead({ dataSource: deals, viewSwitcher: { defaultView: 'open' } })?.path).toBe(
      '/api/tables/deals/views/open/records'
    )
    expect(planGridRead({ dataSource: deals, viewSwitcher: { defaultView: null } })?.path).toBe(
      '/api/tables/deals/records'
    )
  })

  test('a switcher’s views list is planned beside the grid’s first page', () => {
    const inputs = { dataSource: { ...deals, view: 'won' }, viewSwitcher: { defaultView: null } }
    expect(plannedReadsOf('table', inputs).map((read) => read.path)).toEqual([
      '/api/tables/deals/views/won/records',
      '/api/tables/deals/views',
    ])
  })
})

/** A binding to a read model as a request bound it: its name beside its system source. */
const bound = (system: unknown): PlannedBinding =>
  ({ readModel: 'unpaid-by-client', system }) as PlannedBinding

describe('a binding to a read model', () => {
  const endpoint = '/api/read-models/unpaid-by-client'

  test('a figure and a chart read the read model’s own read, its params resolved', () => {
    const figure = { endpoint: `${endpoint}?owner=u1`, rowsKey: 'rows', valuePath: 'rows.0.total' }
    expect(planKpiRead({ dataSource: bound(figure) })?.key).toBe(`${endpoint}?owner=u1`)
    const chart = { endpoint: `${endpoint}?limit=100&owner=u1`, rowsKey: 'rows' }
    expect(planChartRead({ dataSource: bound(chart) })?.key).toBe(`${endpoint}?limit=100&owner=u1`)
  })

  test('a grid reads its first page: the page size it numbers its pages by', () => {
    const dataSource = bound({ endpoint: `${endpoint}?owner=u1`, rowsKey: 'rows' })
    expect(planGridRead({ dataSource, pagination: { pageSize: 20 } })?.key).toBe(
      `${endpoint}?limit=20&owner=u1`
    )
    expect(planGridRead({ dataSource })?.query).toEqual({ owner: ['u1'], limit: '25' })
  })

  test('a board and a list read every row one read answers', () => {
    const dataSource = bound({ endpoint: `${endpoint}?limit=100`, rowsKey: 'rows' })
    expect(planBoardRead({ dataSource })?.key).toBe(`${endpoint}?limit=100`)
    expect(planListRead({ dataSource })?.key).toBe(`${endpoint}?limit=100`)
  })

  test('two elements asking the same model, params and window name one read', () => {
    const dataSource = bound({ endpoint: `${endpoint}?limit=100`, rowsKey: 'rows' })
    expect(planBoardRead({ dataSource })?.key).toBe(planChartRead({ dataSource })?.key)
  })

  test('read off the config alone, a binding still names a read: its params as written', () => {
    const binding: unknown = { readModel: 'unpaid-by-client', params: { owner: '$currentUser.id' } }
    const dataSource = binding as PlannedBinding
    expect(planGridRead({ dataSource })?.path).toBe(endpoint)
    expect(planKpiRead({ dataSource })?.query).toEqual({ owner: ['$currentUser.id'] })
    expect(planChartRead({ dataSource })?.key).toBe(`${endpoint}?limit=100&owner=%24currentUser.id`)
  })

  test('a binding whose param was refused plans no read', () => {
    const dataSource = bound({ endpoint: '/api/refused/..', rowsKey: 'rows' })
    expect(planGridRead({ dataSource })).toBeUndefined()
    expect(planKpiRead({ dataSource })).toBeUndefined()
    expect(planBoardRead({ dataSource })).toBeUndefined()
  })
})

describe('planKpiRead', () => {
  test('an aggregate figure, with its filter and view', () => {
    const read = planKpiRead({
      dataSource: { ...deals, view: 'won' },
      kpiAggregate: { function: 'sum', field: 'value' },
      aggregateRead: true,
    })
    expect(read?.key).toBe('/api/tables/deals/aggregate?aggregate=value%3Asum&view=won')
  })

  test('a count asks the aggregate route with no figure', () => {
    expect(planKpiRead({ dataSource: deals, aggregateRead: true })?.key).toBe(
      '/api/tables/deals/aggregate'
    )
  })

  test('not planned when the figure is reduced from records in the browser', () => {
    expect(planKpiRead({ dataSource: deals })).toBeUndefined()
    expect(planKpiRead({ dataSource: deals, aggregateRead: true, sparkline })).toBeUndefined()
  })

  test('a sparkline read as one grouped aggregate is a second key beside the figure', () => {
    const inputs = {
      dataSource: deals,
      aggregateRead: true,
      kpiAggregate: { function: 'sum', field: 'value' },
      sparkline,
      sparklineRead: true,
    }
    expect(plannedReadsOf('kpi', inputs).map((read) => read.key)).toEqual([
      '/api/tables/deals/aggregate?aggregate=value%3Asum',
      '/api/tables/deals/aggregate?aggregate=value%3Asum&groupBy=closed_at&interval=day',
    ])
  })
})

describe('planChartRead', () => {
  test('a grouped aggregate with its interval', () => {
    const read = planChartRead({
      dataSource: deals,
      chartAggregate: { function: 'count', groupBy: 'closed_at', interval: 'month' },
      aggregateRead: true,
    })
    expect(read?.key).toBe('/api/tables/deals/aggregate?groupBy=closed_at&interval=month')
  })

  test('bins by width or count', () => {
    const width = planChartRead({
      dataSource: deals,
      chartAggregate: { function: 'count', groupBy: 'value', bins: { width: 10 } },
      aggregateRead: true,
    })
    expect(width?.query).toEqual({ groupBy: 'value', binWidth: '10' })
  })

  test('not planned without a grouped aggregate read', () => {
    expect(planChartRead({ dataSource: deals, aggregateRead: true })).toBeUndefined()
  })
})

describe('plannedReadOf', () => {
  test('dispatches by component type, and answers nothing for a type it does not plan', () => {
    expect(plannedReadOf('kpi', { dataSource: deals, aggregateRead: true })?.path).toBe(
      '/api/tables/deals/aggregate'
    )
    expect(plannedReadOf('gallery', { dataSource: deals })).toBeUndefined()
  })
})

describe('answersUnderCeiling', () => {
  test('keeps answers in page order while they fit, leaves out one that does not', () => {
    const big = 'x'.repeat(200)
    const answers = answersUnderCeiling(
      [
        { key: '/a', status: 200, body: 1 },
        { key: '/b', status: 200, body: big },
        { key: '/c', status: 200, body: 2 },
      ],
      120
    )
    expect(Object.keys(answers)).toEqual(['/a', '/c'])
  })

  test('a key asked twice is carried once', () => {
    const answers = answersUnderCeiling([
      { key: '/a', status: 200, body: 1 },
      { key: '/a', status: 200, body: 1 },
    ])
    expect(Object.keys(answers)).toEqual(['/a'])
  })

  test('the whole block never exceeds the ceiling', () => {
    const answers = answersUnderCeiling(
      Array.from({ length: 50 }, (_, n) => ({
        key: `/k${String(n)}`,
        status: 200,
        body: 'y'.repeat(50),
      })),
      1000
    )
    expect(JSON.stringify({ answers }).length).toBeLessThanOrEqual(1000)
  })
})

describe('system sources', () => {
  test('a KPI bound to a system endpoint plans the GET of its endpoint and static query', () => {
    const system = { endpoint: '/api/admin/overview', query: { window: 7, live: true } }
    expect(planKpiRead({ dataSource: { system } })?.key).toBe(
      '/api/admin/overview?live=true&window=7'
    )
    expect(planChartRead({ dataSource: { system } })?.key).toBe(
      '/api/admin/overview?live=true&window=7'
    )
  })

  test('an endpoint with a placeholder, off the API or climbing out of it is not planned', () => {
    expect(planSystemRead({ endpoint: '/api/records/:id' })).toBeUndefined()
    expect(planSystemRead({ endpoint: '/api/x/$param.id' })).toBeUndefined()
    expect(planSystemRead({ endpoint: 'https://elsewhere.example/api/x' })).toBeUndefined()
    expect(planSystemRead({ endpoint: '/api/x/../auth/get-session' })).toBeUndefined()
    expect(planSystemRead({ endpoint: '/pages/home' })).toBeUndefined()
  })

  test('the system endpoints a config declares, at any depth, plannable ones only', () => {
    const pages = [
      {
        components: [{ type: 'kpi', dataSource: { system: { endpoint: '/api/admin/overview' } } }],
      },
      {
        components: [
          {
            type: 'container',
            children: [{ type: 'chart', dataSource: { system: { endpoint: '/api/a/b' } } }],
          },
          { type: 'kpi', dataSource: { system: { endpoint: '/api/x/:id' } } },
        ],
      },
    ]
    expect([...declaredSystemEndpoints(pages)].toSorted()).toEqual([
      '/api/a/b',
      '/api/admin/overview',
    ])
  })
})

describe('planBoardRead', () => {
  test('every card at once, from the table or the view, in its sort and filter', () => {
    expect(
      planBoardRead({ dataSource: { ...deals, sort: [{ field: 'name', direction: 'asc' }] } })?.key
    ).toBe('/api/tables/deals/records?limit=100&page=1&sort=name%3Aasc')
    expect(planBoardRead({ dataSource: { ...deals, view: 'won' } })?.path).toBe(
      '/api/tables/deals/views/won/records'
    )
  })

  test('over its table, the database counts each column, and each lane of it', () => {
    // Declared options draw every column; open values only the first, with their count.
    expect(
      planBoardRead({
        dataSource: deals,
        kanbanGroupBy: { field: 'stage' },
        columnOptions: ['Lead', 'Won'],
      })?.key
    ).toBe('/api/tables/deals/records?groupBy=stage&limit=100&page=1')
    expect(planBoardRead({ dataSource: deals, kanbanGroupBy: { field: 'stage' } })?.key).toBe(
      '/api/tables/deals/records?groupBy=stage&groupLimit=50&limit=100&page=1'
    )
    expect(
      planBoardRead({
        dataSource: deals,
        kanbanGroupBy: { field: 'stage' },
        swimlanes: { field: 'owner' },
      })?.query
    ).toMatchObject({ groupBy: 'stage,owner' })
    // A view groups by its own declaration.
    expect(
      planBoardRead({ dataSource: { ...deals, view: 'won' }, kanbanGroupBy: { field: 'stage' } })
        ?.query
    ).not.toHaveProperty('groupBy')
  })

  test('not planned when a control or a system endpoint decides its question', () => {
    expect(planBoardRead({ dataSource: { ...deals, bindTo: 'search' } })).toBeUndefined()
    expect(planBoardRead({ dataSource: { system: { endpoint: '/api/x' } } })).toBeUndefined()
  })
})

describe('planListRead', () => {
  test('the first page its island asks: its limit as page size, its body, from the view', () => {
    expect(
      planListRead({ dataSource: { ...deals, view: 'won', limit: 5 }, listBody: 'notes' })?.key
    ).toBe('/api/tables/deals/views/won/records?limit=5&listBody=notes&page=1')
    expect(planListRead({ dataSource: deals })?.key).toBe(
      '/api/tables/deals/records?limit=100&page=1'
    )
  })

  test('not planned when a control or a system endpoint decides its question', () => {
    expect(planListRead({ dataSource: { ...deals, sharedFilter: 'period' } })).toBeUndefined()
    expect(planListRead({ dataSource: { system: { endpoint: '/api/x' } } })).toBeUndefined()
  })
})
