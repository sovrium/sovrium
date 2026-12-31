/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * What a component read through a view hands its island, as a page serves it:
 * resolved for its reader, rendered, then its payload filtered for her. The
 * payload says which view it reads, so the maps the server keys by field name or
 * option value name only the fields she may read.
 */

import { describe, expect, test } from 'bun:test'
import { renderToStaticMarkup } from 'react-dom/server'
import { isAdminRole } from '@/domain/models/app/auth/permission-evaluation'
import { VIEW_READER_TYPES } from '@/domain/models/app/pages/data-source-view-validation'
import { pagePayloadForReader } from '@/presentation/render/page/page-payload-for-reader'
import { resolvePageDataSources } from '@/presentation/render/resolve/data-source-resolver'
import { ComponentRenderer } from '../elements/component-renderer'
import type { App } from '@/domain/models/app'
import type { SessionInfo } from '@/domain/models/app/auth/session-info'
import type { Page } from '@/domain/models/app/pages'
import type { Component } from '@/domain/models/app/pages/components'
import type { DataSourceDb } from '@/presentation/render/resolve/data-source-contracts'

const app = {
  name: 'desk',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  tables: [
    {
      id: 1,
      name: 'staff',
      fields: [
        { id: 1, name: 'full_name', type: 'single-line-text' },
        { id: 2, name: 'arrives_on', type: 'date', weekday: 'long' },
        { id: 3, name: 'review_on', type: 'date', weekday: 'short' },
        {
          id: 4,
          name: 'band',
          type: 'single-select',
          options: [{ value: 'b7', label: 'Band 7', color: '#ff0000' }],
        },
        { id: 5, name: 'office', type: 'geolocation' },
      ],
      views: [{ id: 'directory', name: 'Directory', permissions: { read: 'all' } }],
      permissions: {
        read: ['admin'],
        fields: [
          { field: 'band', read: ['admin'] },
          { field: 'review_on', read: ['admin'] },
        ],
      },
    },
  ],
} as unknown as App

const FIELDS = ['full_name', 'arrives_on', 'review_on', 'band', 'office']
const readable = ['full_name', 'arrives_on', 'office']

/** The table API's answer through the view: `viewFields`, her table answering no map. */
const dbTelling = (viewFields: readonly string[]) =>
  ({
    fetchRecords: async () => [{ id: 1, full_name: 'Ines Morel' }],
    countRecords: async () => 1,
    fetchSingleRecord: async () => undefined,
    fetchUserAssignments: async () => [],
    readReaderRows: async () => ({ admission: { kind: 'every-row' }, grants: new Map() }),
    readTableAsCaller: async () => ({
      views: [],
      permissionMap: undefined,
      boundView: { id: 'directory', name: 'Directory' },
      viewFields,
    }),
  }) as unknown as DataSourceDb

const dataSource = { table: 'staff', view: 'directory' }

/** The page of `from` with `component` alone, as a reader `db` answers is served it. */
const servedBy = async (component: object, role: string, from: App, db: DataSourceDb) => {
  const page = { name: 'p', path: '/', components: [component] } as unknown as Page
  const session = { userId: 'u1', role }
  const resolved = (await resolvePageDataSources(page, from, {}, { session, db })) as Page
  const [drawn] = resolved.components ?? []
  if (drawn === undefined) return ''
  const html = renderToStaticMarkup(
    <ComponentRenderer
      component={drawn as Component}
      tables={from.tables}
    />
  )
  return pagePayloadForReader(html, { app: from, session: session as SessionInfo, db })
}

/** The page with `component` alone, as a reader of that role is served it. */
const served = (component: object, role: 'member' | 'admin'): Promise<string> =>
  servedBy(component, role, app, dbTelling(isAdminRole(role) ? FIELDS : readable))

const payloadOf = (html: string, island: string): Record<string, unknown> => {
  const encoded = new RegExp(`data-island="${island}"\\s+[^>]*?data-island-props="([^"]*)"`).exec(
    html
  )?.[1]
  return JSON.parse((encoded ?? 'null').replaceAll('&quot;', '"').replaceAll('&amp;', '&'))
}

const act = (label: string, field?: string) => ({
  label,
  action: { type: 'navigate', path: '/x' },
  ...(field === undefined ? {} : { visibleWhen: { field, neq: 'b7' } }),
})

/** A condition comparing a field with several texts, one of them spelled like a closed field. */
const on = (field: string) => ({ field, in: ['b7', 'band'] })

const ratio = (field: string) => ({
  type: 'kpi',
  dataSource,
  kpiAggregate: {
    function: 'ratio',
    numerator: { filter: [{ field, operator: 'eq', value: 'band' }] },
    denominator: { filter: [] },
  },
})
const button = (field: string) => ({
  type: 'button',
  content: 'Greet',
  action: { type: 'navigate', path: '/x' },
  visibleWhen: on(field),
})
const grid = (field: string) => ({
  type: 'table',
  dataSource,
  columns: [
    { field, cellStyle: [{ when: { eq: 'band' }, tone: 'error' }] },
    { type: 'actions', actions: [{ ...act('Greet'), visibleWhen: on(field) }] },
  ],
})
const chart = (field: string) => ({
  type: 'chart',
  dataSource,
  chartType: 'bar',
  xAxis: { field: 'full_name' },
  yAxis: { field: 'full_name' },
  barColor: [{ when: on(field), tone: 'error' }],
})
const gallery = (field: string) => ({
  type: 'gallery',
  dataSource,
  galleryCard: { children: [button(field)] },
})

describe('a component read through a view', () => {
  test('a map is told no colour of a field its reader may not read', async () => {
    const map = { type: 'map', dataSource, locationField: 'office', colorField: 'band' }
    expect(payloadOf(await served(map, 'member'), 'map')['colors'] ?? {}).toEqual({})
    expect(payloadOf(await served(map, 'admin'), 'map')['colors']).toEqual({ b7: '#ff0000' })
  })

  test('a gallery is told only the weekdays of the dates its reader may read', async () => {
    const gallery = { type: 'gallery', dataSource, galleryCard: { children: [] } }
    expect(payloadOf(await served(gallery, 'member'), 'gallery')['weekdays']).toEqual({
      arrives_on: 'long',
    })
    expect(payloadOf(await served(gallery, 'admin'), 'gallery')['weekdays']).toEqual({
      arrives_on: 'long',
      review_on: 'short',
    })
  })

  test('a list is told only the weekdays and badge paints of what its reader may read', async () => {
    const itemTemplate = { title: '$record.full_name', badge: '$record.band' }
    const list = { type: 'list', dataSource, listDisplay: { itemTemplate } }
    const told = payloadOf(await served(list, 'member'), 'list')
    expect(told['weekdays']).toEqual({ arrives_on: 'long' })
    expect(told['badgePaints']).toBeUndefined()
    expect(payloadOf(await served(list, 'admin'), 'list')['badgePaints']).toBeDefined()
  })

  test('a search list names its view, in its payload alone', async () => {
    const list = {
      type: 'list',
      dataSource: { ...dataSource, mode: 'search', searchFields: ['full_name'] },
      listDisplay: { itemTemplate: { title: '$record.full_name' } },
    }
    const html = await served(list, 'member')
    expect(payloadOf(html, 'search-list')).toMatchObject(dataSource)
    expect(html).not.toContain('_search')
  })

  test('a grid offers no row action whose condition reads what its reader may not read', async () => {
    const actions = [
      act('Promote', 'band'),
      act('Review', 'band.label'),
      act('Greet', 'full_name'),
      act('Open'),
    ]
    const columns = [{ field: 'full_name' }, { type: 'actions', actions }]
    const offered = async (role: 'member' | 'admin') => {
      const told = payloadOf(await served({ type: 'table', dataSource, columns }, role), 'table')
      const [, column] = told['columns'] as readonly { readonly actions: typeof actions }[]
      return column?.actions.map(({ label }) => label)
    }
    expect(await offered('member')).toEqual(['Greet', 'Open'])
    expect(await offered('admin')).toEqual(['Promote', 'Review', 'Greet', 'Open'])
  })

  test('a part comparing an open field with a text spelled like a closed one is drawn whole', async () => {
    const parts = [
      ['kpi', ratio, '"value":"band"'],
      ['table', grid, '"visibleWhen":{"field":"full_name","in":["b7","band"]}'],
      ['table', grid, '"cellStyle":[{"when":{"eq":"band"},"tone":"error"}]'],
      ['chart', chart, '"when":{"field":"full_name","in":["b7","band"]}'],
      ['gallery', gallery, '"visibleWhen":{"field":"full_name","in":["b7","band"]}'],
    ] as const
    for (const [island, component, text] of parts) {
      const told = async (field: string) =>
        JSON.stringify(payloadOf(await served(component(field), 'member'), island))
      expect(await told('full_name')).toContain(text)
      expect(await told('band')).not.toContain('"band"')
    }
  })

  test('the panel a grid row opens names the view the grid reads', async () => {
    const grid = {
      type: 'table',
      dataSource,
      columns: [{ field: 'full_name' }],
      rowExpand: { title: 'Detail' },
    }
    expect(payloadOf(await served(grid, 'member'), 'record-drawer')).toMatchObject(dataSource)
  })
})

/** The fields the view `badges` lists, and those it leaves out: no rule closes any of them. */
const LISTED = ['full_name', 'team', 'starts_on', 'office', 'lead']
const LEFT_OUT = ['nickname', 'grade', 'left_on', 'seen_at', 'bonus', 'trips', 'home', 'mentor']
/** What the declaration says of the fields left out. */
const LEFT_OUT_WORDS = ['g7', 'Grade seven', '#A1B2C3', 'Pacific/Chatham', 'CHF']

const badgesApp = {
  name: 'desk',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  tables: [
    {
      id: 1,
      name: 'staff',
      fields: [
        { id: 1, name: 'full_name', type: 'single-line-text' },
        { id: 2, name: 'team', type: 'single-select', options: [{ value: 'ops', label: 'Ops' }] },
        { id: 3, name: 'starts_on', type: 'date', weekday: 'short' },
        { id: 4, name: 'office', type: 'geolocation' },
        { id: 5, name: 'lead', type: 'relationship', relatedTable: 'staff' },
        { id: 6, name: 'nickname', type: 'single-line-text' },
        {
          id: 7,
          name: 'grade',
          type: 'single-select',
          options: [{ value: 'g7', label: 'Grade seven', color: '#A1B2C3' }],
        },
        { id: 8, name: 'left_on', type: 'date', weekday: 'long' },
        { id: 9, name: 'seen_at', type: 'datetime', timeZone: 'Pacific/Chatham' },
        { id: 10, name: 'bonus', type: 'currency', currency: 'CHF' },
        { id: 11, name: 'trips', type: 'integer' },
        { id: 12, name: 'home', type: 'geolocation' },
        { id: 13, name: 'mentor', type: 'relationship', relatedTable: 'staff' },
      ],
      views: [
        { id: 'badges', name: 'Badges', fields: LISTED, permissions: { read: ['member'] } },
        { id: 'every', name: 'Every', permissions: { read: ['member'] } },
      ],
      permissions: { read: ['admin'] },
    },
  ],
} as unknown as App

const throughView = (view: string) => ({ dataSource: { table: 'staff', view } })
const nameLine = { type: 'text', content: '$record.full_name' }
/** A card: a line of a listed field, one of a field left out, one shown under a condition on one. */
const cardLines = [
  nameLine,
  { type: 'text', content: 'Called $record.nickname' },
  { type: 'text', content: 'Travels', visibility: { record: { field: 'trips', gt: 0 } } },
]
const aggregated = (field: string) => ({ function: 'sum', field })

/** A component of each type a view may be read by, with parts on the fields `badges` leaves out. */
const READ_THROUGH_BADGES: Readonly<Record<string, object>> = {
  table: {
    rowColorField: 'grade',
    columns: [
      { field: 'full_name' },
      { field: 'bonus' },
      {
        type: 'actions',
        actions: [
          { ...act('Book'), visibleWhen: { field: 'trips', gt: 0 } },
          { label: 'Call', action: { type: 'navigate', path: '/call/$record.nickname' } },
          act('Open'),
        ],
      },
    ],
    summary: [aggregated('trips')],
    groupBy: { field: 'grade' },
  },
  kanban: {
    kanbanGroupBy: { field: 'team', aggregate: aggregated('bonus') },
    swimlanes: { field: 'grade' },
    drag: {
      enabled: true,
      onDrop: [
        { when: { field: 'trips', value: '3' }, action: { type: 'navigate', path: '/x' } },
        { when: { value: 'ops' }, action: { type: 'fill', value: '$record.nickname' } },
      ],
    },
    card: { colorField: 'grade', footer: [{ field: 'seen_at' }], children: cardLines },
  },
  'event-calendar': {
    dateField: 'starts_on',
    endDateField: 'left_on',
    labelField: 'nickname',
    colorField: 'grade',
  },
  gallery: { galleryCard: { coverImage: '$record.nickname', children: cardLines } },
  carousel: { galleryCard: { children: cardLines } },
  list: {
    listDisplay: {
      itemTemplate: {
        title: '$record.full_name',
        subtitle: '$record.left_on',
        metadata: [{ field: 'team' }, { field: 'bonus', format: 'currency' }],
        badge: '$record.grade',
      },
    },
  },
  chart: {
    chartType: 'bar',
    xAxis: { field: 'full_name' },
    yAxis: { field: 'full_name' },
    series: [{ field: 'full_name' }, { field: 'trips' }],
    barColor: [{ when: { field: 'grade', eq: 'g7' }, tone: 'error' }],
  },
  kpi: {
    label: 'People',
    kpiAggregate: { function: 'count' },
    sparkline: { field: 'bonus', groupBy: 'left_on', interval: 'day', days: 30 },
  },
  map: { locationField: 'office', labelField: 'nickname', colorField: 'grade' },
  tree: { parentField: 'lead', labelField: 'nickname', sortBy: { field: 'trips' } },
}

/** The components that place, plot or total by a field `badges` leaves out. */
const NOT_DRAWN_WITHOUT: ReadonlyArray<readonly [string, object]> = [
  ['event-calendar', { dateField: 'left_on' }],
  ['chart', { chartType: 'bar', chartAggregate: { function: 'count', groupBy: 'grade' } }],
  ['kpi', { label: 'Paid out', kpiAggregate: aggregated('bonus') }],
  ['map', { locationField: 'home', labelField: 'full_name' }],
  ['tree', { parentField: 'mentor', labelField: 'full_name' }],
]

type Answer = 'the view alone' | 'the table' | 'nothing'

/** The table API's answers: a view alone, the table itself (through a view listing no field), or neither. */
const badgesDb = (answer: Answer) =>
  ({
    ...dbTelling(LISTED),
    readTableAsCaller: async () => ({
      views: [],
      permissionMap:
        answer === 'the table'
          ? {
              table: { read: true, create: false, update: false, delete: false },
              fields: Object.fromEntries(
                [...LISTED, ...LEFT_OUT].map((name) => [name, { read: true, write: false }])
              ),
            }
          : undefined,
      ...(answer === 'the table' && { boundView: { id: 'every', name: 'Every' } }),
      ...(answer === 'the view alone' && {
        boundView: { id: 'badges', name: 'Badges', fields: LISTED },
        viewFields: LISTED,
      }),
    }),
  }) as unknown as DataSourceDb

const answered = (type: string, parts: object, answer: Answer): Promise<string> =>
  servedBy(
    { type, ...throughView(answer === 'the table' ? 'every' : 'badges'), ...parts },
    answer === 'the table' ? 'admin' : 'member',
    badgesApp,
    badgesDb(answer)
  )

const namedIn = (html: string, words: readonly string[]): readonly string[] =>
  words.filter((word) => html.includes(word))

describe('a component read through a view that lists its fields', () => {
  for (const type of VIEW_READER_TYPES) {
    test(`a ${type} names the fields listed, and none left out`, async () => {
      const parts = READ_THROUGH_BADGES[type]
      if (parts === undefined) {
        throw new Error(
          `"${type}" may read through a view and has no component in READ_THROUGH_BADGES: ` +
            'add one with a part on each kind of field the view leaves out'
        )
      }
      const html = await answered(type, parts, 'the view alone')
      expect(html, type).toContain('data-island-props')
      expect(namedIn(html, [...LEFT_OUT, ...LEFT_OUT_WORDS]), type).toEqual([])
      expect(namedIn(html, ['Travels', 'Book', 'Call']), type).toEqual([])
      // Someone who reads the table is served every part its author wrote.
      const written = namedIn(JSON.stringify(parts), LEFT_OUT)
      expect(written, type).not.toEqual([])
      const whole = await answered(type, parts, 'the table')
      expect(namedIn(whole, LEFT_OUT), type).toEqual(expect.arrayContaining([...written]))
    })
  }

  test('one placed, plotted or totalled by a field left out is not drawn', async () => {
    for (const [type, parts] of NOT_DRAWN_WITHOUT) {
      const html = await answered(type, parts, 'the view alone')
      expect(html, type).not.toContain('data-island-props')
      expect(namedIn(html, LEFT_OUT), type).toEqual([])
      expect(html.includes('Paid out'), type).toBe(type === 'kpi')
      expect(await answered(type, parts, 'the table'), type).toContain('data-island-props')
    }
  })

  test('a view that does not admit its reader names none of its fields, listed ones included', async () => {
    for (const [type, parts] of Object.entries(READ_THROUGH_BADGES)) {
      const container = {
        type: 'container',
        children: [{ type, ...throughView('badges'), ...parts }],
      }
      const nested = await servedBy(container, 'member', badgesApp, badgesDb('nothing'))
      const html = await answered(type, parts, 'nothing')
      expect(namedIn(html + nested, [...LISTED, ...LEFT_OUT, 'badges']), type).toEqual([])
    }
  })
})

/** `badgesApp` with a table every reader is answered, whose records a drawer or a list draws. */
const sitesApp = {
  ...badgesApp,
  tables: [
    ...(badgesApp.tables ?? []),
    { id: 2, name: 'sites', fields: [{ id: 1, name: 'city', type: 'single-line-text' }] },
  ],
} as unknown as App

const sitesAnswer = {
  views: [],
  permissionMap: {
    table: { read: true, create: false, update: false, delete: false },
    fields: { city: { read: true, write: false } },
  },
}

/** The table API's answers with `sites` answered to everyone, and `staff` as {@link badgesDb} says. */
const sitesDb = (answer: Answer) => {
  const db = badgesDb(answer)
  return {
    ...db,
    fetchRecords: async () => [{ id: 1, city: 'Lyon' }],
    fetchSingleRecord: async () => ({ id: 1, city: 'Lyon' }),
    readTableAsCaller: async (...asked: Parameters<NonNullable<typeof db.readTableAsCaller>>) =>
      asked[1] === 'sites' ? sitesAnswer : db.readTableAsCaller?.(...asked),
  } as unknown as DataSourceDb
}

const site = { dataSource: { table: 'sites' } }
const drawer = (content: object) => ({
  type: 'sheet',
  id: 'site',
  title: 'Site',
  ...site,
  ...content,
})

/** Every place a component sits in a drawer or in a drawn row, below the binding of another table. */
const NESTINGS: Readonly<Record<string, (nested: object) => object>> = {
  'a drawer': (nested) => drawer({ children: [nested] }),
  'a drawer of a container': (nested) => ({
    type: 'container',
    children: [drawer({ children: [nested] })],
  }),
  'a container of a drawer': (nested) =>
    drawer({ children: [{ type: 'container', children: [nested] }] }),
  'the footer of a drawer': (nested) => drawer({ footer: [nested] }),
  'a drawer of a drawer': (nested) => drawer({ children: [drawer({ children: [nested] })] }),
  'the rows of a list': (nested) => ({ type: 'list', ...site, children: [nested] }),
  'a container bound to a record': (nested) => ({
    type: 'container',
    dataSource: { table: 'sites', mode: 'single', param: 'id' },
    children: [nested],
  }),
  'a drawer in the rows of a list': (nested) => ({
    type: 'list',
    ...site,
    children: [drawer({ children: [nested] })],
  }),
}

const nestedServed = (component: object, answer: Answer): Promise<string> =>
  servedBy(component, answer === 'the table' ? 'admin' : 'member', sitesApp, sitesDb(answer))

/** The page with its islands' props, and the HTML a drawer's props hold in turn, read as written. */
const readOut = (html: string): string => {
  const read = html.replaceAll('&quot;', '"').replaceAll('&amp;', '&').replaceAll('\\"', '"')
  return read === html ? html : readOut(read)
}

/** Whether the page holds a component of `type`: drawn, or framed. */
const holds = (html: string, type: string): boolean =>
  readOut(html).includes(`data-component-type="${type}"`)

describe('a component read through a view, in a drawer or in the rows of a list', () => {
  for (const [place, nest] of Object.entries(NESTINGS)) {
    test(`in ${place}, it names the fields the view lists, and none left out`, async () => {
      for (const [type, parts] of Object.entries(READ_THROUGH_BADGES)) {
        const nested = { type, ...throughView('badges'), ...parts }
        const html = await nestedServed(nest(nested), 'the view alone')
        expect(namedIn(html, [...LEFT_OUT, ...LEFT_OUT_WORDS]), type).toEqual([])
      }
    })

    test(`in ${place}, one placed or plotted by a field left out leaves the page`, async () => {
      for (const [type, parts] of NOT_DRAWN_WITHOUT.filter(([type]) => type !== 'kpi')) {
        const nested = { type, ...throughView('badges'), ...parts }
        expect(holds(await nestedServed(nest(nested), 'the view alone'), type), type).toBe(false)
        const read = { type, ...throughView('every'), ...parts }
        expect(holds(await nestedServed(nest(read), 'the table'), type), type).toBe(true)
      }
    })

    test(`in ${place}, one over a table that refuses its reader names nothing of it`, async () => {
      for (const [type, parts] of Object.entries(READ_THROUGH_BADGES)) {
        for (const dataSource of [{ table: 'staff' }, { table: 'staff', view: 'badges' }]) {
          const html = await nestedServed(nest({ type, dataSource, ...parts }), 'nothing')
          expect(namedIn(html, [...LISTED, ...LEFT_OUT, 'badges']), type).toEqual([])
        }
      }
    })
  }

  test('in the rows of a list, a chart on a field closed to someone who reads the table keeps its frame', async () => {
    const db = sitesDb('the table')
    const closedGrade = {
      ...db,
      readTableAsCaller: async (...asked: Parameters<NonNullable<typeof db.readTableAsCaller>>) => {
        const answer = await db.readTableAsCaller?.(...asked)
        const { grade: _grade, ...fields } = answer?.permissionMap?.fields ?? {}
        return { ...answer, permissionMap: { ...answer?.permissionMap, fields } }
      },
    } as unknown as DataSourceDb
    const chartAggregate = { function: 'count', groupBy: 'grade' }
    const chart = {
      type: 'chart',
      dataSource: { table: 'staff' },
      chartType: 'bar',
      chartAggregate,
    }
    const drawn = (component: object) => servedBy(component, 'admin', sitesApp, closedGrade)
    const inRows = await drawn({ type: 'list', ...site, children: [chart] })
    expect(inRows).toContain('data-island="chart"')
    expect(namedIn(inRows, ['grade'])).toEqual([])
    expect(await drawn(chart)).not.toContain('data-island="chart"')
  })

  test('a tab whose content leaves the page takes its label with it', async () => {
    const chart = {
      type: 'chart',
      chartType: 'bar',
      chartAggregate: { function: 'count', groupBy: 'grade' },
    }
    const tabs = {
      type: 'tabs',
      panels: [
        { id: 'a', label: 'By rank' },
        { id: 'b', label: 'By word' },
      ],
      children: [
        { ...chart, ...throughView('badges') },
        { type: 'text', content: 'A word' },
      ],
    }
    const html = await nestedServed(drawer({ children: [tabs] }), 'the view alone')
    expect(namedIn(html, ['By rank', 'By word', 'A word'])).toEqual(['By word', 'A word'])
  })
})

/** A grid read through `badges`, offering `action` on each row. */
const step = (action: object) => ({
  type: 'table',
  ...throughView('badges'),
  columns: [{ field: 'full_name' }, { type: 'actions', actions: [{ label: 'Drop', ...action }] }],
})

const deletion = { type: 'crud', operation: 'delete', table: 'staff' }

/** The question that row action asks its reader, as her grid is told it. */
const asked = async (action: object) => {
  const html = await servedBy(step(action), 'member', badgesApp, badgesDb('the view alone'))
  const [, column] = payloadOf(html, 'table')['columns'] as readonly {
    readonly actions: readonly { readonly confirm?: unknown }[]
  }[]
  return column?.actions[0]?.confirm
}

describe('the question a step asks, read through a view', () => {
  test('keeps its words, a field left out printing nothing in it', async () => {
    const written = 'Drop $record.nickname of $record.full_name?'
    const said = 'Drop  of $record.full_name?'
    expect(await asked({ action: deletion, confirm: written })).toBe(said)
    expect(await asked({ action: deletion, confirm: { message: written } })).toEqual({
      message: said,
    })
    expect(await asked({ action: { ...deletion, confirm: true, confirmMessage: written } })).toBe(
      said
    )
  })
})

describe('what a page says of a table read through a view', () => {
  /** The view serves the names alone: every date, with its weekday, is one it leaves out. */
  const db = {
    ...badgesDb('the view alone'),
    readTableAsCaller: async () => ({
      views: [],
      permissionMap: undefined,
      boundView: { id: 'badges', name: 'Badges', fields: ['full_name'] },
      viewFields: ['full_name'],
    }),
  } as unknown as DataSourceDb
  const told = async (island: string, component: object) =>
    payloadOf(
      await servedBy(
        { type: island, ...throughView('badges'), ...component },
        'member',
        badgesApp,
        db
      ),
      island
    )

  test('a gallery drawn from the fields served says nothing of a weekday on another', async () => {
    const payload = await told('gallery', { galleryCard: { children: [nameLine] } })
    expect(payload).toMatchObject({ galleryCard: { children: [nameLine] } })
    expect(Object.keys(payload)).not.toContain('weekdays')
  })

  test('a list built from the fields served says nothing of a weekday on another', async () => {
    const itemTemplate = { title: '$record.full_name' }
    const payload = await told('list', { listDisplay: { itemTemplate } })
    expect(payload).toMatchObject({ itemTemplate })
    expect(Object.keys(payload)).not.toContain('weekdays')
  })
})
