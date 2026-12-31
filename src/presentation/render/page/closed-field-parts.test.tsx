/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * What a page holds on a field closed to its reader, as each reader is served
 * it: a removals firm whose jobs she reads but for their profit, whose depots
 * she reads but for their gate code, and whose quotes only a view opens to her.
 */

import { describe, expect, test } from 'bun:test'
import { renderToStaticMarkup } from 'react-dom/server'
import { isAdminRole } from '@/domain/models/app/auth/permission-evaluation'
import { ComponentRenderer } from '@/presentation/render/elements/component-renderer'
import { resolvePageDataSources } from '@/presentation/render/resolve/data-source-resolver'
import { resolveFilterBarFieldsFrom } from '@/presentation/render/resolve/filter-bar-fields-from-resolver'
import { gatePageComponents } from './page-component-filters'
import { openedBoardFields, withDrawnFields } from './page-drawn-fields'
import { pagePayloadForReader } from './page-payload-for-reader'
import type { CallerTableView } from '@/application/ports/services/page-renderer'
import type { App } from '@/domain/models/app'
import type { SessionInfo } from '@/domain/models/app/auth/session-info'
import type { Page } from '@/domain/models/app/pages'
import type { Component } from '@/domain/models/app/pages/components'
import type { DataSourceDb } from '@/presentation/render/resolve/data-source-contracts'

const text = (id: number, name: string) => ({ id, name, type: 'single-line-text' })

const removals = {
  name: 'removals',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  tables: [
    {
      id: 1,
      name: 'depots',
      fields: [text(1, 'town'), text(2, 'gate_code')],
      permissions: {
        read: ['admin', 'member'],
        fields: [{ field: 'gate_code', read: ['admin'] }],
      },
    },
    {
      id: 2,
      name: 'jobs',
      fields: [
        text(1, 'client'),
        text(2, 'stage'),
        { id: 3, name: 'profit_left', type: 'integer' },
        text(4, 'crew_word'),
        {
          id: 5,
          name: 'depot',
          type: 'relationship',
          relatedTable: 'depots',
          relationType: 'many-to-one',
          displayField: 'town',
        },
        {
          id: 6,
          name: 'way_in',
          type: 'lookup',
          relationshipField: 'depot',
          relatedField: 'gate_code',
        },
      ],
      permissions: {
        read: ['admin', 'member'],
        create: ['admin'],
        update: ['admin', 'member'],
        fields: [
          { field: 'profit_left', read: ['admin'], write: ['admin'] },
          { field: 'crew_word', read: ['admin'], write: ['admin', 'member'] },
        ],
      },
    },
    {
      id: 3,
      name: 'quotes',
      fields: [text(1, 'client'), { id: 2, name: 'price_asked', type: 'integer' }],
      permissions: { read: ['admin'], update: ['admin', 'member'] },
      views: [
        {
          id: 'sent',
          name: 'Sent',
          fields: ['client'],
          permissions: { read: ['admin', 'member'] },
        },
      ],
    },
  ],
} as unknown as App

/** `held` is the role an assignment gives her on a record. */
const as = (role: string, held: readonly string[] = []): SessionInfo =>
  ({ userId: 'u1', role, effectiveRoles: [role, ...held] }) as SessionInfo

const CLOSED_TO_MEMBERS = new Set(['gate_code', 'profit_left', 'crew_word', 'way_in'])

/**
 * The table API's answer for a table: her map, or, for quotes, what the view
 * alone serves her. `opened` are the fields a role she has on one record opens.
 */
const answerFor = (
  role: string,
  tableName: string,
  view?: string,
  opened: readonly string[] = []
): CallerTableView => {
  const table = removals.tables?.find((candidate) => candidate.name === tableName)
  const bound = view === undefined ? {} : { boundView: { id: view, name: view } }
  if (tableName === 'quotes' && !isAdminRole(role)) {
    const through = view === undefined ? { refused: true } : { ...bound, viewFields: ['client'] }
    return { views: [], permissionMap: undefined, ...through } as unknown as CallerTableView
  }
  const fields = (table?.fields ?? [])
    .map((field) => field.name)
    .filter((name) => isAdminRole(role) || !CLOSED_TO_MEMBERS.has(name))
  return {
    views: [],
    ...bound,
    ...(opened.length > 0 && { recordRoleFields: opened }),
    permissionMap: {
      table: { read: true, create: isAdminRole(role), update: true, delete: false },
      fields: Object.fromEntries(fields.map((name) => [name, { read: true, write: true }])),
    },
  } as unknown as CallerTableView
}

/** The page's reads, each question put to the table API kept in `asked`. */
const dbFor = (
  rows: readonly Readonly<Record<string, unknown>>[] = [],
  opened: readonly string[] = []
) => {
  const asked: string[] = []
  const db = {
    fetchRecords: async () => rows,
    countRecords: async () => rows.length,
    // The view's own route: a record's id, and the one field the view lists.
    fetchSystemPage: async () => ({
      rows: rows.map((row) => ({ id: row['id'], fields: { client: row['client'] } })),
      total: rows.length,
    }),
    fetchSingleRecord: async () => rows[0],
    fetchUserAssignments: async () => [],
    readReaderRows: async () => ({ admission: { kind: 'every-row' }, grants: new Map() }),
    readTableAsCaller: async (
      _app: App,
      table: string,
      session: SessionInfo | undefined,
      view?: string
    ) => {
      asked.push(view === undefined ? table : `${table}/${view}`)
      return answerFor(session?.role ?? 'visitor', table, view, opened)
    },
  } as unknown as DataSourceDb
  return { db, asked }
}

const pageOf = (components: readonly object[]) =>
  ({ name: 'p', path: '/', components }) as unknown as Page

/** The components as `role` is served them: gated, their bars and bindings resolved. */
const servedTo = async (
  role: string,
  components: readonly object[],
  rows?: readonly object[],
  opened?: readonly string[]
) => {
  const session = as(role, opened && ['lead'])
  const { db, asked } = dbFor(rows as Parameters<typeof dbFor>[0], opened)
  const gated = gatePageComponents({
    rawPage: pageOf(components),
    app: removals,
    session,
    parentRecord: undefined,
  })
  const openedFields = await openedBoardFields(gated, { app: removals, session, db })
  const drawn = withDrawnFields(gated, { app: removals, session, openedFields })
  const page = { ...pageOf([]), components: drawn } as Page
  const bars = resolveFilterBarFieldsFrom(page, { app: removals, session, db })
  const resolved = (await resolvePageDataSources(bars, removals, {}, { session, db })) as Page
  return { components: (resolved.components ?? []) as readonly Component[], asked }
}

const htmlOf = (components: readonly Component[]): string =>
  components
    .map((component) =>
      renderToStaticMarkup(
        <ComponentRenderer
          component={component}
          tables={removals.tables}
        />
      )
    )
    .join('')
    .replaceAll('&quot;', '"')
    .replaceAll('&amp;', '&')

const servedHtml = async (role: string, components: readonly object[], rows?: readonly object[]) =>
  htmlOf((await servedTo(role, components, rows)).components)

/** The document as it leaves the server for `role`, its island payloads filtered for her. */
const sentTo = async (
  role: string,
  components: readonly object[],
  { rows, opened }: { rows?: readonly object[]; opened?: readonly string[] } = {}
): Promise<string> => {
  const served = (await servedTo(role, components, rows, opened)).components
  const html = served
    .map((component) =>
      renderToStaticMarkup(
        <ComponentRenderer
          component={component}
          tables={removals.tables}
        />
      )
    )
    .join('')
  const { db } = dbFor([], opened)
  const sent = await pagePayloadForReader(html, { app: removals, session: as(role), db })
  return sent.replaceAll('&quot;', '"').replaceAll('&amp;', '&').replaceAll('\\"', '"')
}

const jobs = { table: 'jobs' }
const button = (content: string, action: object) => ({
  type: 'button',
  content,
  action: { type: 'crud', table: 'jobs', operation: 'update', ...action },
})
const callIfProfitable = {
  type: 'text',
  content: 'Worth a call',
  visibility: { record: { field: 'profit_left', gt: 500 } },
}
const client = { type: 'text', content: '$record.client' }
const ROWS = [{ id: 1, client: 'Atelier Perrin', stage: 'planned', depot: 1 }]

const addressIn = (html: string) =>
  decodeURIComponent(/data-planned-read="([^"]*)"/.exec(html)?.[1] ?? '')

const bar = (...names: readonly string[]) => ({
  type: 'filter-bar',
  publishes: { bindTo: 'channel' },
  fields: names.map((name) => ({ name, label: `Label of ${name}`, kind: 'text' })),
})

const listening = (dataSource: object) => ({
  type: 'container',
  children: [
    {
      type: 'table',
      dataSource: { ...dataSource, bindTo: 'channel', sharedFilter: {} },
      columns: [{ field: 'client' }],
    },
  ],
})

const offeredTo = async (role: string, components: readonly object[]) => {
  const session = as(role)
  const page = resolveFilterBarFieldsFrom(pageOf(components), { app: removals, session })
  const drawn = (page.components ?? []).find((node) => (node as Component).type === 'filter-bar')
  return (drawn as { readonly fields?: readonly { name: string }[] } | undefined)?.fields?.map(
    ({ name }) => name
  )
}

const contentsFor = async (role: string, buttons: readonly object[]) => {
  const { components } = await servedTo(role, buttons)
  return components.map((component) => (component as { readonly content?: unknown }).content)
}

const quoteButton = (data: object) => button('Quote', { table: 'quotes', data })

const drawer = (...children: readonly object[]) => ({
  type: 'sheet',
  id: 'room',
  title: 'Room',
  dataSource: { table: 'depots' },
  children,
})

const heldBy = async (role: string, ...children: readonly object[]) => {
  const [sheet] = (await servedTo(role, [drawer(...children)])).components
  return (sheet?.children ?? []) as readonly Component[]
}

describe('the address of a planned read', () => {
  const grid = {
    type: 'table',
    dataSource: jobs,
    columns: [
      { field: 'client' },
      { field: 'depot', displayField: 'gate_code' },
      { field: 'way_in' },
    ],
    summary: [
      { field: 'client', function: 'count' },
      { field: 'profit_left', function: 'sum' },
    ],
  }
  test('asks a grid the totals and the linked names its reader is served', async () => {
    const address = addressIn(await servedHtml('member', [grid]))
    expect(address).toContain('aggregate={"count":true}')
    expect(address).toContain('fields=client,depot&')
    expect(address).not.toContain('labels')
    const whole = addressIn(await servedHtml('admin', [grid]))
    expect(whole).toContain('"sum":["profit_left"]')
    expect(whole).toContain('fields=client,depot,profit_left,way_in&')
    expect(whole).toContain('labels=depot:gate_code')
  })

  test('is one address, on the host, in the props and in the binding it reads', async () => {
    const html = await servedHtml('member', [grid])
    const told = decodeURIComponent(/"plannedRead":"([^"]*)"/.exec(html)?.[1] ?? '')
    expect(told).toBe(addressIn(html))
    expect(html).not.toMatch(/profit_left|gate_code|way_in/)
  })

  const kpi = (more: object) => ({
    type: 'kpi',
    label: 'Jobs',
    dataSource: jobs,
    kpiAggregate: { function: 'count' },
    ...more,
  })

  test('asks a KPI no sparkline over a closed field, and no ratio told by one', async () => {
    const sparkline = kpi({ sparkline: { field: 'profit_left', groupBy: 'client' } })
    const ratio = kpi({
      kpiAggregate: {
        function: 'ratio',
        numerator: { filter: [{ field: 'profit_left', operator: 'gt', value: 0 }] },
        denominator: { filter: [] },
      },
    })
    for (const one of [sparkline, ratio]) {
      expect(await servedHtml('member', [one])).not.toContain('profit_left')
      expect(await servedHtml('admin', [one])).toContain('profit_left')
    }
  })
})

describe('a filter bar with hand-written fields', () => {
  test('offers the fields the view of its channel serves the reader', async () => {
    const page = [bar('client', 'price_asked'), listening({ table: 'quotes', view: 'sent' })]
    expect(await offeredTo('member', page)).toEqual(['client'])
    expect(await offeredTo('admin', page)).toEqual(['client', 'price_asked'])
  })

  test('offers a field another table of its channel serves her', async () => {
    const page = [bar('client', 'price_asked'), listening({ table: 'quotes' }), listening(jobs)]
    expect(await offeredTo('member', page)).toEqual(['client'])
  })

  test('keeps a name no table of its channel declares', async () => {
    const page = [bar('season', 'profit_left'), listening(jobs)]
    expect(await offeredTo('member', page)).toEqual(['season'])
    expect(await offeredTo('member', [bar('profit_left')])).toEqual(['profit_left'])
  })

  test('opens on the conditions it offers, and leaves when it offers none', async () => {
    const conditions = [
      { field: 'client', operator: 'eq', value: 'a' },
      { field: 'profit_left', operator: 'gt', value: '1' },
    ]
    const opening = { ...bar('client', 'profit_left'), conditions }
    const page = resolveFilterBarFieldsFrom(pageOf([opening, listening(jobs)]), {
      app: removals,
      session: as('member'),
    })
    expect(page.components?.[0]).toMatchObject({ conditions: [{ field: 'client' }] })
    expect(await offeredTo('member', [bar('profit_left'), listening(jobs)])).toBeUndefined()
  })
})

const named = (field: string) => ({ field, operator: 'isNotEmpty' })

const gallery = (...children: readonly object[]) => ({
  type: 'gallery',
  dataSource: jobs,
  galleryCard: { children },
})
const jobBoard = (...children: readonly object[]) => ({
  type: 'kanban',
  dataSource: jobs,
  kanbanGroupBy: { field: 'stage' },
  card: { children },
})
const MARK = '"_onlyWhereCarried":[{"field":"profit_left"'
const OPENED = { opened: ['profit_left'] }

describe('a card part on a field a role on one record opens', () => {
  const nested = { type: 'flex', children: [callIfProfitable] }
  const searched = {
    type: 'list',
    dataSource: { ...jobs, mode: 'search' },
    children: [callIfProfitable],
  }

  test.each([
    ['a gallery', gallery(callIfProfitable)],
    ['a carousel', { ...gallery(callIfProfitable), type: 'carousel' }],
    ['a board', jobBoard(callIfProfitable)],
    ['a layout of a card', gallery(nested)],
    ['a search list', searched],
  ])('is marked in %s for her alone', async (_name, component) => {
    expect(await sentTo('member', [component], OPENED)).toContain(MARK)
    expect(await sentTo('member', [component])).not.toMatch(/Worth a call|_onlyWhereCarried/)
    const whole = await sentTo('admin', [component])
    expect(whole).toContain('Worth a call')
    expect(whole).not.toContain('_onlyWhereCarried')
  })

  test('is marked beside a part under a condition she reads everywhere, which is not', async () => {
    const planned = { ...client, visibility: { record: { field: 'stage', eq: 'planned' } } }
    const sent = await sentTo('member', [gallery(planned, callIfProfitable)], OPENED)
    expect(sent.split('_onlyWhereCarried')).toHaveLength(2)
  })

  test('stays without a mark in a drawer, whose parts the server draws once', async () => {
    const drawer = { type: 'sheet', id: 'job', dataSource: jobs, children: [callIfProfitable] }
    const served = JSON.stringify(await servedTo('member', [drawer], undefined, ['profit_left']))
    expect(served).toContain('Worth a call')
    expect(served).not.toContain('_onlyWhereCarried')
  })

  test('keeps no mark its author wrote', async () => {
    const written = { ...client, _onlyWhereCarried: [{ field: 'client', eq: 'x' }] }
    const sent = await sentTo('member', [gallery(written)], OPENED)
    expect(sent).toContain('$record.client')
    expect(sent).not.toContain('_onlyWhereCarried')
  })

  test('is asked for by a board whose reader has such a role, in one address', async () => {
    const board = jobBoard(client, callIfProfitable)
    const fieldsFor = async (role: string, more = {}) =>
      /fields=([^&]*)/.exec(addressIn(await sentTo(role, [board], more)))?.[1]
    expect(await fieldsFor('member', OPENED)).toBe('client,profit_left,stage')
    expect(await fieldsFor('member')).toBe('client,stage')
    expect(await fieldsFor('admin')).toBe('client,profit_left,stage')
  })

  test('is asked for once by two boards asking the same rows, only one naming it', async () => {
    const boards = [jobBoard(client), jobBoard(client, callIfProfitable)]
    const addressesFor = async (role: string, more = {}) => {
      const sent = await sentTo(role, boards, more)
      return [...sent.matchAll(/data-planned-read="([^"]*)"/g)].map(
        ([, address]) => /fields=([^&]*)/.exec(decodeURIComponent(address ?? ''))?.[1]
      )
    }
    const union = 'client,profit_left,stage'
    expect(await addressesFor('member', OPENED)).toEqual([union, union])
    expect(await addressesFor('admin')).toEqual([union, union])
    expect(await addressesFor('member')).toEqual(['client,stage', 'client,stage'])
  })

  test('costs one answer of its table, and none for a card without a condition', async () => {
    const own = gallery(callIfProfitable)
    const sorted = { ...own, dataSource: { ...jobs, sort: [{ field: 'client' }] } }
    expect((await servedTo('member', [own])).asked).toEqual(['jobs'])
    expect((await servedTo('member', [sorted])).asked).toEqual(['jobs'])
    expect((await servedTo('member', [jobBoard(callIfProfitable)])).asked).toEqual(['jobs'])
    expect((await servedTo('member', [gallery(client)])).asked).toEqual([])
  })
})

describe('a filter over components reading a view', () => {
  /** The jobs a member reads, which this view gives her without their stage. */
  const listed = {
    id: 'names',
    name: 'Names',
    fields: ['client'],
    permissions: { read: ['member'] },
  }
  const app = {
    ...removals,
    tables: removals.tables?.map((table) =>
      table.name === 'jobs' ? { ...table, views: [listed] } : table
    ),
  } as unknown as App
  const servedOf = (components: readonly object[], role = 'member') =>
    resolveFilterBarFieldsFrom(pageOf(components), { app, session: as(role) }).components
  const through = { ...jobs, view: 'names' }
  const opening = { ...bar('client', 'stage'), conditions: [named('client'), named('stage')] }

  test('is on a field the view lists, for a reader of its table as well', () => {
    const [offered] = servedOf([opening, listening(through)]) ?? []
    expect(offered).toMatchObject({ fields: [{ name: 'client' }], conditions: [named('client')] })
    expect(servedOf([bar('stage'), listening(through)])).toHaveLength(1)
  })

  test('is on any field another component of the channel is served', () => {
    const page = [opening, listening(through), listening(jobs)]
    expect(servedOf(page)?.[0]).toBe(page[0] as Component)
  })

  test('counts a tab under the fields its view lists', () => {
    const count = { ...through, filter: [named('stage')] }
    const tabs = { type: 'tabs', panels: [{ id: 'a', label: 'All', body: 'x', count }] }
    expect(servedOf([tabs])?.[0]).toMatchObject({ panels: [{ label: 'All' }] })
    expect(JSON.stringify(servedOf([tabs]))).not.toContain('stage')
  })

  test('is what an admin’s page declares', () => {
    const page = [opening, listening(through)]
    expect(servedOf(page, 'admin')?.[0]).toBe(page[0] as Component)
  })
})

describe('a filter bar taking its fields from a table', () => {
  const conditions = ['client', 'profit_left', 'profit_left.max', 'season'].map((field) => ({
    field,
    operator: 'eq',
    value: 'x',
  }))
  const derived = { ...bar(), fields: undefined, fieldsFrom: jobs, conditions }
  const openingFor = (role: string) => {
    const page = pageOf([derived, listening(jobs)])
    const [drawn] =
      resolveFilterBarFieldsFrom(page, { app: removals, session: as(role) }).components ?? []
    return (drawn as unknown as { conditions: typeof conditions }).conditions
  }

  test('opens on the conditions its reader is offered', () => {
    expect(openingFor('member').map(({ field }) => field)).toEqual(['client', 'season'])
    expect(openingFor('admin')).toEqual(conditions)
  })
})

describe('a part under a condition on a closed field', () => {
  const list = { type: 'list', dataSource: jobs, children: [client, callIfProfitable] }
  const gallery = {
    type: 'gallery',
    dataSource: jobs,
    galleryCard: { children: [client, callIfProfitable] },
  }
  const board = {
    type: 'kanban',
    dataSource: jobs,
    kanbanGroupBy: { field: 'stage' },
    card: { children: [client, callIfProfitable] },
  }

  test('leaves the card an island fills, for its reader', async () => {
    for (const component of [gallery, board]) {
      const html = await servedHtml('member', [component])
      expect(html).not.toMatch(/Worth a call|profit_left/)
      expect(html).toContain('$record.client')
      expect(await servedHtml('admin', [component])).toContain('Worth a call')
    }
  })

  test('leaves a row the server draws, whatever the condition says', async () => {
    const unset = {
      ...callIfProfitable,
      visibility: { record: { field: 'profit_left', isEmpty: true } },
    }
    const rows = [{ ...list, children: [client, unset] }]
    expect(await servedHtml('member', rows, ROWS)).toBe(
      await servedHtml('member', [{ ...list, children: [client] }], ROWS)
    )
    expect(await servedHtml('admin', rows, ROWS)).toContain('Worth a call')
  })

  test('asks the table only for a template holding such a part', async () => {
    const plain = { ...gallery, galleryCard: { children: [client] } }
    expect((await servedTo('member', [plain])).asked).toEqual([])
    expect((await servedTo('member', [gallery])).asked).toEqual(['jobs'])
    // A board is stamped with the table's answer, and judged on that one.
    expect((await servedTo('member', [board])).asked).toEqual(['jobs'])
  })
})

describe('a button writing a field', () => {
  test('she may neither read nor write is not drawn, at any depth', async () => {
    const loss = button('Close at a loss', { data: { stage: 'closed', profit_left: 0 } })
    expect(await contentsFor('member', [loss])).toEqual([])
    expect(await contentsFor('admin', [loss])).toEqual(['Close at a loss'])
    const html = await servedHtml('member', [{ type: 'container', children: [client, loss] }])
    expect(html).not.toMatch(/Close at a loss|profit_left/)
  })

  test('she may write is drawn, read or not, and so is one writing no declared field', async () => {
    const buttons = [
      button('Went well', { data: { stage: 'done', crew_word: 'Fine' } }),
      button('Tag', { data: { tag: 'x' } }),
      button('Open', {}),
    ]
    expect(await contentsFor('member', buttons)).toEqual(['Went well', 'Tag', 'Open'])
  })

  test('is judged on the view that lets her in: a field it lists is one she reads', async () => {
    expect(await contentsFor('member', [quoteButton({ client: 'x' })])).toEqual(['Quote'])
    expect(await contentsFor('member', [quoteButton({ price_asked: 0 })])).toEqual([])
  })
})

describe('inside a drawer bound to a table she reads', () => {
  const chart = {
    type: 'chart',
    dataSource: jobs,
    chartType: 'bar',
    xAxis: { field: 'profit_left' },
    chartAggregate: { function: 'count', groupBy: 'profit_left' },
  }
  test('a component is what it is at the top of the page', async () => {
    const grid = {
      type: 'table',
      dataSource: jobs,
      columns: [{ field: 'client' }, { field: 'profit_left' }],
    }
    for (const role of ['member', 'admin']) {
      for (const component of [chart, grid]) {
        expect(htmlOf(await heldBy(role, component))).toBe(await servedHtml(role, [component]))
      }
    }
    expect(await heldBy('member', chart)).toEqual([])
  })

  test('a section reading one record of a table closed to her prints none of it', async () => {
    const quote = {
      type: 'container',
      dataSource: { table: 'quotes', mode: 'single' },
      children: [{ type: 'text', content: '$record.price_asked' }],
    }
    expect(JSON.stringify(await heldBy('member', quote))).not.toContain('$record.')
    expect(JSON.stringify(await heldBy('admin', quote))).toContain('$record.price_asked')
  })

  test('a button creating a record is offered as the page offers it', async () => {
    const create = button('New job', { operation: 'create' })
    const nested = { type: 'container', children: [create] }
    expect(JSON.stringify(await heldBy('member', nested))).toContain('"display":"none"')
    expect(await heldBy('admin', create)).toEqual([create as unknown as Component])
  })

  test('a line about a closed field of the drawer’s own record leaves it', async () => {
    const lines = {
      type: 'description-list',
      items: [
        { term: 'Town', detail: '$record.town' },
        { term: 'Gate', detail: '$record.gate_code' },
      ],
    }
    expect(JSON.stringify(await heldBy('member', lines))).not.toContain('gate_code')
    expect(await heldBy('admin', lines)).toEqual([lines as unknown as Component])
  })
})

describe('a tab whose body leaves the page', () => {
  const tabs = {
    type: 'tabs',
    defaultTab: 'money',
    panels: [
      { id: 'money', label: 'Money' },
      { id: 'notes', label: 'Notes' },
    ],
    children: [
      {
        type: 'chart',
        dataSource: { table: 'quotes' },
        chartType: 'bar',
        xAxis: { field: 'client' },
      },
      { type: 'text', content: 'All notes' },
    ],
  }

  test('takes its label, and the set opens on one that is there', async () => {
    const html = await servedHtml('member', [tabs])
    expect(html).toContain('"defaultTab":"notes"')
    expect(html).not.toMatch(/Money|money/)
    expect(await servedHtml('admin', [tabs])).toContain('"defaultTab":"money"')
  })

  test('changes nothing of a set that names no opening tab', async () => {
    const { defaultTab: _named, ...unnamed } = tabs
    expect(await servedHtml('admin', [unnamed])).not.toContain('defaultTab')
  })
})

describe('a component asking for its own rows', () => {
  const filter = [{ field: 'profit_left', operator: 'gt', value: 500 }]
  const worth = { table: 'jobs', filter }
  const asking = {
    table: { type: 'table', columns: [{ field: 'client', label: 'Worth our while' }] },
    kanban: { type: 'kanban', kanbanGroupBy: { field: 'stage' }, card: { children: [client] } },
    list: { type: 'list', listDisplay: { itemTemplate: { title: '$record.client' } } },
    gallery: { type: 'gallery', galleryCard: { children: [client] } },
    carousel: { type: 'carousel', galleryCard: { children: [client] } },
    'event-calendar': { type: 'event-calendar', dateField: 'client', labelField: 'client' },
    timeline: { type: 'timeline', props: { startField: 'client', labelField: 'client' } },
    map: { type: 'map', locationField: 'client' },
    tree: { type: 'tree', parentField: 'depot', labelField: 'client' },
  }

  test.each(Object.entries(asking))(
    'a %s filtered on a closed field is left out, wherever it sits',
    async (type, component) => {
      const one = { ...component, dataSource: worth }
      for (const page of [[one], [{ type: 'container', children: [one] }]]) {
        const html = await servedHtml('member', page)
        expect(html).not.toMatch(/profit_left|data-planned-read|data-island|Worth our while/)
        expect(await servedHtml('admin', page)).toContain(type === 'table' ? 'Worth our' : 'island')
      }
    }
  )

  test('sorted on a closed field asks for its rows in their usual order', async () => {
    const sort = [
      { field: 'profit_left', direction: 'desc' },
      { field: 'client', direction: 'asc' },
    ]
    for (const component of [asking.table, asking.kanban, asking.list]) {
      const by = (rules: readonly object[]) => [
        { ...component, dataSource: { table: 'jobs', sort: rules } },
      ]
      const usual = await servedHtml('member', by(sort.slice(0, 1)))
      expect(usual).toContain('data-planned-read')
      expect(usual).not.toMatch(/profit_left|sort=/)
      const mixed = await servedHtml('member', by(sort))
      expect(addressIn(mixed)).toContain('sort=client:asc')
      expect(mixed).not.toContain('profit_left')
      expect(addressIn(await servedHtml('admin', by(sort)))).toContain(
        'sort=profit_left:desc,client'
      )
    }
  })

  test('a list the server fills keeps its rows', async () => {
    const list = { type: 'list', dataSource: worth, children: [client] }
    const page = [list, { type: 'container', children: [list] }]
    const html = await servedHtml('member', page, ROWS)
    expect(html.match(/Atelier Perrin/g)).toHaveLength(2)
    expect(html).not.toContain('profit_left')
  })
})

const step = (label: string, data: object) => ({ label, action: button('', { data }).action })

const grid = (more: object) => ({ type: 'table', dataSource: jobs, ...more })
const actions = (steps: readonly object[]) => ({
  columns: [{ field: 'client' }, { type: 'actions', label: 'Steps', actions: steps }],
})

describe('a step writing a field she may neither read nor write', () => {
  const both = [step('Called them', { stage: 'called' }), step('Write it off', { profit_left: 0 })]
  const refused = both.slice(1)
  const holders = {
    'row action': (steps: readonly object[]) => grid(actions(steps)),
    'bulk action': (steps: readonly object[]) =>
      grid({ selection: { mode: 'multiple' }, bulkActions: steps }),
    'dropdown menu item': (steps: readonly object[]) => ({
      type: 'dropdown-menu',
      triggerLabel: 'More',
      menuItems: steps,
    }),
    'context menu item': (steps: readonly object[]) => ({
      type: 'context-menu',
      children: [{ type: 'text', content: 'The job' }],
      menuItems: steps,
    }),
    'menu bar item': (steps: readonly object[]) => ({
      type: 'menubar',
      menus: [{ label: 'Job', items: steps }],
    }),
    'sheet action': (steps: readonly object[]) => ({
      ...drawer(),
      dataSource: jobs,
      actions: steps,
    }),
  }

  test.each(Object.entries(holders))('is not drawn as a %s', async (_name, holding) => {
    const page = [{ type: 'container', children: [holding(both)] }]
    const html = await servedHtml('member', page)
    expect(html).toContain('Called them')
    // What a step writes; a sheet's own field list is told apart by the page's payload.
    expect(html).not.toMatch(/Write it off|"data":\{"profit_left"/)
    expect(await servedHtml('admin', page)).toContain('Write it off')
  })

  test('takes with it the column or the menu it leaves empty', async () => {
    expect(await servedHtml('member', [grid(actions(refused))])).not.toContain('Steps')
    expect((await servedTo('member', [holders['dropdown menu item'](refused)])).components).toEqual(
      []
    )
    const area = await servedHtml('member', [holders['context menu item'](refused)])
    expect(area).toContain('The job')
    expect(area).not.toContain('data-island')
  })

  test('is drawn when she may write the field, read or not', async () => {
    const page = [grid(actions([step('Say it', { crew_word: 'Go' })]))]
    expect(await servedHtml('member', page)).toContain('Say it')
  })
})

const thank = (more: object) => ({
  type: 'gallery',
  dataSource: jobs,
  galleryCard: {
    children: [client, { ...button('Thank them warmly', { data: { stage: 'thanked' } }), ...more }],
  },
})

describe('a card button under a condition on a closed field', () => {
  const condition = { field: 'profit_left', gt: 500 }

  test('shown by it is left out; disabled by it is offered', async () => {
    const shown = [thank({ visibleWhen: condition })]
    expect(await servedHtml('member', shown)).not.toMatch(/Thank them warmly|profit_left/)
    expect(await servedHtml('admin', shown)).toContain('Thank them warmly')
    const disabled = [thank({ disabledWhen: condition })]
    expect(await servedHtml('member', disabled)).toContain('Thank them warmly')
  })
})

const pick = (field: string) => ({
  type: 'button',
  content: `Set ${field}`,
  editSelect: { field, label: 'New value', options: ['a', 'b'] },
  action: { type: 'fetch', url: '/api/x', method: 'POST' },
})

const gatedOn = (role: string, page: object) =>
  gatePageComponents({
    rawPage: page as Page,
    app: removals,
    session: as(role),
    parentRecord: undefined,
  })

describe('a step asking for a new value', () => {
  const picks = ['stage', 'crew_word', 'profit_left'].map(pick)
  const { content: _own, type: _type, ...asRowAction } = pick('profit_left')

  test.each([
    ['a card', { type: 'gallery', dataSource: jobs, galleryCard: { children: picks } }],
    ['a drawer', { ...drawer(...picks), dataSource: jobs }],
    [
      'a section of one record',
      { type: 'container', dataSource: { ...jobs, mode: 'single' }, children: picks },
    ],
  ])('in %s is drawn on a field she reads or may write', async (_where, holder) => {
    const gatedFor = (role: string) =>
      JSON.stringify(
        gatePageComponents({
          rawPage: pageOf([{ type: 'container', children: [holder] }]),
          app: removals,
          session: as(role),
          parentRecord: undefined,
        })
      )
    expect(gatedFor('member')).toContain('Set stage')
    expect(gatedFor('member')).toContain('Set crew_word')
    expect(gatedFor('member')).not.toContain('profit_left')
    expect(gatedFor('admin')).toContain('Set profit_left')
  })

  test('is judged on the record of the page, and on the row of a grid', () => {
    const bound = { ...pageOf([picks[2] ?? {}]), dataSource: { ...jobs, mode: 'single' } }
    expect(gatedOn('member', bound)).toEqual([])
    expect(gatedOn('admin', bound)).toHaveLength(1)
    const rows = pageOf([grid(actions([{ label: 'Set it', ...asRowAction }]))])
    expect(JSON.stringify(gatedOn('member', rows))).not.toContain('Set it')
    expect(JSON.stringify(gatedOn('admin', rows))).toContain('Set it')
  })
})

const ask = (data: object) => ({
  type: 'alert-dialog',
  title: 'Close this job?',
  trigger: { label: 'Close' },
  action: button('', { data }).action,
})

describe('a confirmation running a step', () => {
  test('that writes a field she may neither read nor write is not drawn', async () => {
    expect((await servedTo('member', [ask({ profit_left: 0 })])).components).toEqual([])
    expect((await servedTo('admin', [ask({ profit_left: 0 })])).components).toHaveLength(1)
    expect((await servedTo('member', [ask({ stage: 'closed' })])).components).toHaveLength(1)
  })
})

describe('a field a role on one record opens to its reader', () => {
  const opened = ['profit_left']
  const lines = {
    type: 'description-list',
    items: [
      { term: 'Left for us', field: 'profit_left' },
      { term: 'Said by', field: 'crew_word' },
    ],
  }
  const card = {
    type: 'gallery',
    dataSource: jobs,
    galleryCard: { children: [client, callIfProfitable] },
  }
  const room = { ...drawer(lines, callIfProfitable), dataSource: jobs }

  test('keeps the card part, the drawer line and the drawer part standing on it', async () => {
    const shown = await sentTo('member', [card], { opened })
    expect(shown).toMatch(/Worth a call.*profit_left|profit_left.*Worth a call/s)
    expect(await sentTo('member', [card])).not.toMatch(/Worth a call|profit_left/)
    const [sheet] = (await servedTo('member', [room], [], opened)).components
    const held = JSON.stringify(sheet?.children)
    expect(held).toContain('Left for us')
    expect(held).toContain('Worth a call')
    expect(held).not.toContain('Said by')
  })

  test('keeps the card text and the line printing it in what the browser is sent', async () => {
    const printed = { type: 'text', content: 'Left: $record.profit_left' }
    const told = { ...card, galleryCard: { children: [client, printed, lines] } }
    const shown = await sentTo('member', [told], { opened })
    expect(shown).toContain('Left: $record.profit_left')
    expect(shown).toContain('Left for us')
    expect(shown).not.toMatch(/Said by|crew_word/)
    expect(await sentTo('member', [told])).not.toMatch(/profit_left|Left for us/)
  })

  test('leaves totals, filters and sorts as they are', async () => {
    const summary = [{ field: 'profit_left', function: 'sum' }]
    const sort = [{ field: 'profit_left', direction: 'desc' }]
    const html = await sentTo('member', [grid({ summary, dataSource: { ...jobs, sort } })], {
      opened,
    })
    expect(addressIn(html)).not.toContain('profit_left')
    const filter = [{ field: 'profit_left', operator: 'gt', value: 1 }]
    expect(
      await sentTo('member', [grid({ dataSource: { ...jobs, filter } })], { opened })
    ).not.toMatch(/profit_left|data-planned-read/)
  })
})

describe('a condition whose value spells a closed field', () => {
  const spelled = [{ field: 'client', operator: 'neq', value: 'profit_left' }]

  test('filters the grid, its value in the address and in the payload', async () => {
    const page = [
      grid({ columns: [{ field: 'client' }], dataSource: { ...jobs, filter: spelled } }),
    ]
    const html = await sentTo('member', page)
    expect(addressIn(html)).toContain('"value":"profit_left"')
    expect(html).toContain(JSON.stringify({ filter: spelled }).slice(1, -1))
  })
})

const sentWith = (field: string) => ({
  table: 'quotes',
  view: 'sent',
  filter: [{ field, operator: 'isNotEmpty' }],
})

describe('a tab counting records', () => {
  const tabs = (count: object) => ({
    type: 'tabs',
    panels: [
      {
        id: 'good',
        label: 'Good jobs',
        body: 'x',
        count,
        countLabel: { one: 'job', other: 'jobs' },
      },
      { id: 'all', label: 'All jobs', body: 'y', count: jobs },
    ],
  })
  const panelsFor = async (role: string, count: object) => {
    const [set] = (await servedTo(role, [tabs(count)])).components
    return (set as unknown as { panels: readonly { label: string; count?: unknown }[] }).panels
  }
  const worth = { ...jobs, filter: [{ field: 'profit_left', operator: 'gt', value: 0 }] }

  test('under a condition on a closed field keeps its label, without the figure', async () => {
    const [good, all] = await panelsFor('member', worth)
    expect(good).toMatchObject({ label: 'Good jobs' })
    expect(good?.count).toBeUndefined()
    expect(all?.count).toEqual(jobs)
    expect(await sentTo('member', [tabs(worth)])).not.toContain('profit_left')
    expect((await panelsFor('admin', worth))[0]?.count).toEqual(worth)
  })

  test('under a condition she may read keeps its figure, through a view included', async () => {
    const planned = { ...jobs, filter: [{ field: 'stage', operator: 'eq', value: 'planned' }] }
    expect((await panelsFor('member', planned))[0]?.count).toEqual(planned)
    expect((await panelsFor('member', sentWith('client')))[0]?.count).toEqual(sentWith('client'))
    expect((await panelsFor('member', sentWith('price_asked')))[0]?.count).toBeUndefined()
  })
})

const publishing = (type: string, field: string) => ({
  type,
  label: 'Narrow',
  publishes: { bindTo: 'channel', field, operator: 'eq' },
})
const typesFor = async (role: string, control: object, listener = listening(jobs)) => {
  const { components } = await servedTo(role, [control, listener])
  return components.map(({ type }) => type)
}

describe('a control publishing one condition', () => {
  test.each(['select', 'toggle', 'slider', 'date-range-picker'])(
    'as a %s is offered on a field its channel serves her',
    async (type) => {
      expect(await typesFor('member', publishing(type, 'stage'))).toEqual([type, 'container'])
      expect(await typesFor('member', publishing(type, 'profit_left'))).toEqual(['container'])
      expect(await typesFor('admin', publishing(type, 'profit_left'))).toEqual([type, 'container'])
    }
  )

  test('is judged on the first part of a dotted field', async () => {
    expect(await typesFor('member', publishing('select', 'way_in.label'))).toEqual(['container'])
    expect(await typesFor('member', publishing('select', 'depot.town'))).toEqual([
      'select',
      'container',
    ])
  })

  test('as an address’s parameter, or on no field of its channel, stays', async () => {
    const parameter = { ...publishing('select', ''), publishes: { bindTo: 'channel', param: 'q' } }
    expect(await typesFor('member', parameter)).toEqual(['select', 'container'])
    expect(await typesFor('member', publishing('select', 'season'))).toEqual([
      'select',
      'container',
    ])
  })

  test('a data component publishing the record picked in it stays', async () => {
    const { publishes } = publishing('', 'profit_left')
    const board = {
      type: 'gallery',
      dataSource: jobs,
      publishes,
      galleryCard: { children: [client] },
    }
    expect(await typesFor('member', board)).toEqual(['gallery', 'container'])
  })
})

const linesOn = (open: string, closed: string) => ({
  type: 'description-list',
  items: [
    { term: 'Whose', detail: `$record.${open}` },
    { term: 'How much', detail: `$record.${closed}` },
    { term: 'Named', field: closed },
    { term: 'Both', detail: `$record.${open} / $record.${closed}` },
  ],
})

describe('the lines of a description list', () => {
  const read = {
    table: { dataSource: jobs, lines: linesOn('client', 'profit_left') },
    view: {
      dataSource: { table: 'quotes', view: 'sent' },
      lines: linesOn('client', 'price_asked'),
    },
  }

  test('say the same in a row, read from the table or through a view', async () => {
    const rowsOf = ({ dataSource, lines }: (typeof read)['table']) =>
      sentTo('member', [{ type: 'list', dataSource, children: [lines] }], { rows: ROWS })
    const row = await rowsOf(read.view)
    expect(row).toBe(await rowsOf(read.table))
    expect(row).toMatch(/Whose.*Both/s)
    expect(row).toContain('Atelier Perrin / ')
    expect(row).not.toMatch(/How much|Named/)
  })

  test('are told the same in a card, read from the table or through a view', async () => {
    const cardOf = async ({ dataSource, lines }: (typeof read)['table']) => {
      const card = { type: 'gallery', dataSource, galleryCard: { children: [lines] } }
      return /"items":\[.*?\]/.exec(await sentTo('member', [card]))?.[0]
    }
    const told = await cardOf(read.view)
    expect(told).toBe(await cardOf(read.table))
    expect(told).toContain('{"term":"Both","detail":"$record.client / "}')
    expect(told).not.toMatch(/How much|Named/)
  })

  test('leave a list with none of them undrawn, read through a view', async () => {
    const { dataSource, lines } = read.view
    const none = { ...lines, items: lines.items.slice(1, 3) }
    const page = (children: readonly object[]) => [{ type: 'list', dataSource, children }]
    const title = { type: 'text', content: '$record.client' }
    expect(await sentTo('member', page([title, none]), { rows: ROWS })).toBe(
      await sentTo('member', page([title]), { rows: ROWS })
    )
  })
})

describe('a list held by a drawer', () => {
  const list = { type: 'list', dataSource: jobs, children: [client, callIfProfitable] }

  test('loses the part of its rows under a condition on a closed field', async () => {
    const held = JSON.stringify(await heldBy('member', list))
    expect(held).toContain('$record.client')
    expect(held).not.toMatch(/Worth a call|profit_left/)
    expect(JSON.stringify(await heldBy('admin', list))).toContain('Worth a call')
  })
})
