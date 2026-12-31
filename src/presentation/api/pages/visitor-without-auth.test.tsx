/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * What a page of an app with no `auth` block names to its visitor, from the
 * answers the records API gives her: an allotment society's plots, the state of
 * a tenant's rent kept to a committee nobody can sign in to. Its sheds are the
 * control, every field and view of theirs open.
 */

import { describe, expect, test } from 'bun:test'
import { renderToStaticMarkup } from 'react-dom/server'
import { ComponentRenderer } from '@/presentation/render/elements/component-renderer'
import { gatePageComponents } from '@/presentation/render/page/page-component-filters'
import { pagePayloadForReader } from '@/presentation/render/page/page-payload-for-reader'
import { isAnsweredByTable } from '@/presentation/render/resolve/caller-table-stamp'
import { resolvePageDataSources } from '@/presentation/render/resolve/data-source-resolver'
import { routesAnswerFor } from './caller-table-reader'
import type { ReadTableAsCaller } from '@/application/ports/services/page-renderer'
import type { App } from '@/domain/models/app'
import type { Page } from '@/domain/models/app/pages'
import type { Component } from '@/domain/models/app/pages/components'
import type { DataSourceDb } from '@/presentation/render/resolve/data-source-contracts'

const RENTS = [
  { value: 'paid-up', label: 'Paid up' },
  { value: 'two-letters', label: 'Two letters sent' },
]

const tableOf = (id: number, name: string, committee: string) => ({
  id,
  name,
  fields: [
    { id: 1, name: 'plot', type: 'single-line-text' },
    { id: 2, name: 'state', type: 'single-select', options: ['free', 'let'] },
    { id: 3, name: 'rent_state', type: 'single-select', options: RENTS },
  ],
  permissions: {
    read: 'all',
    update: 'all',
    fields: [{ field: 'rent_state', read: committee, write: committee }],
  },
  views: [
    { id: `${name}-to-rent`, name: 'To rent', permissions: { read: 'all' } },
    { id: `${name}-reminders`, name: 'Committee round', permissions: { read: committee } },
  ],
})

const allotments = (more: object = {}) =>
  ({
    name: 'allotments',
    tables: [tableOf(1, 'plots', 'authenticated'), tableOf(2, 'sheds', 'all')],
    ...more,
  }) as unknown as App

const ROWS = [{ id: 1, plot: 'Plot 12, by the pump', state: 'let' }]

const db = {
  fetchRecords: async () => ROWS,
  countRecords: async () => ROWS.length,
  fetchSystemPage: async () => ({ rows: [], total: 0 }),
  fetchUserAssignments: async () => [],
  readReaderRows: async () => ({ admission: { kind: 'every-row' }, grants: new Map() }),
  readTableAsCaller: ((app, table, session, view) =>
    routesAnswerFor(app, table, session, { view })) as ReadTableAsCaller,
} as unknown as DataSourceDb

/** The components a visitor of `app` is drawn. */
const drawnFor = async (app: App, components: readonly object[]) => {
  const rawPage = { name: 'p', path: '/', components } as unknown as Page
  const gated = gatePageComponents({ rawPage, app, session: undefined, parentRecord: undefined })
  const page = { ...rawPage, components: gated } as Page
  const resolved = (await resolvePageDataSources(page, app, {}, { session: undefined, db })) as Page
  return (resolved.components ?? []) as readonly Component[]
}

const markupOf = (app: App, components: readonly Component[]) =>
  components
    .map((component) =>
      renderToStaticMarkup(
        <ComponentRenderer
          component={component}
          tables={app.tables}
        />
      )
    )
    .join('')

/** The page as it leaves the server for a visitor of `app`. */
const sentTo = async (app: App, components: readonly object[]) =>
  pagePayloadForReader(markupOf(app, await drawnFor(app, components)), {
    app,
    session: undefined,
    db,
  })

const COMPONENTS: Readonly<Record<string, (table: string) => object>> = {
  'a grid naming no column': (table) => ({ type: 'table', dataSource: { table } }),
  'a column': (table) => ({
    type: 'table',
    dataSource: { table },
    columns: [{ field: 'plot' }, { field: 'rent_state', label: 'Rent so far' }],
  }),
  'the colour of a board card': (table) => ({
    type: 'kanban',
    dataSource: { table },
    kanbanGroupBy: { field: 'state' },
    card: { colorField: 'rent_state', children: [{ type: 'text', content: '$record.plot' }] },
  }),
  'the axis of a chart': (table) => ({
    type: 'chart',
    dataSource: { table },
    chartType: 'bar',
    xAxis: { field: 'rent_state' },
    chartAggregate: { function: 'count', groupBy: 'rent_state' },
  }),
  'a line of a gallery card': (table) => ({
    type: 'gallery',
    dataSource: { table },
    galleryCard: {
      children: [
        { type: 'text', content: '$record.plot' },
        {
          type: 'text',
          content: 'Ring the tenant',
          visibility: { record: { field: 'rent_state', eq: 'two-letters' } },
        },
      ],
    },
  }),
}

const ofRent = (html: string) =>
  ['rent_state', 'two-letters', 'Two letters sent', 'Rent so far', 'Ring the tenant'].filter(
    (word) => html.includes(word)
  )

/** A list printing the state of the rent under each plot. */
const list = (table: string) => ({
  type: 'list',
  dataSource: { table },
  listDisplay: { itemTemplate: { title: '$record.plot', subtitle: '$record.rent_state' } },
})

/** A grid reading the committee's view of a table. */
const through = (table: string) => [
  { type: 'table', dataSource: { table, view: `${table}-reminders` } },
]

/** A drawer over a plot, holding a form that edits it. */
const drawer = (form: object) => ({
  type: 'sheet',
  id: 'plot',
  title: 'Plot',
  children: [
    { type: 'form', dataSource: { table: 'plots', mode: 'single', param: 'id' }, ...form },
  ],
})

describe('a page of an app with no sign-in', () => {
  test.each(Object.keys(COMPONENTS))('%s names a field its visitor reads, alone', async (name) => {
    const component = COMPONENTS[name]!
    expect(ofRent(await sentTo(allotments(), [component('sheds')]))).toContain('rent_state')
    expect(ofRent(await sentTo(allotments(), [component('plots')]))).toEqual([])
  })

  test('a view opens to her by its own grant', async () => {
    expect(await sentTo(allotments(), through('sheds'))).toContain('sheds-reminders')
    expect(await sentTo(allotments(), through('plots'))).not.toContain('plots-reminders')
  })

  test('a table opened to her by one of its views alone does not answer her itself', async () => {
    const { permissions, ...rest } = tableOf(3, 'waiting', 'all')
    const waiting = { ...rest, permissions: { ...permissions, read: 'authenticated' } }
    const reader = { app: allotments({ tables: [tableOf(2, 'sheds', 'all'), waiting] }), db }
    const answered = (table: string, app = reader.app) =>
      isAnsweredByTable(
        { type: 'table', dataSource: { table, view: `${table}-to-rent` } } as unknown as Component,
        { ...reader, app, session: undefined }
      )
    expect(await answered('sheds')).toBe(true)
    expect(await answered('waiting')).toBe(false)
    expect(await answered('waiting', { ...reader.app, mountBasePath: '/_admin' } as App)).toBe(true)
  })

  test('a table she reads whole is drawn as declared, with nothing of her in it', async () => {
    const grid = COMPONENTS['a column']!
    const [whole] = await drawnFor(allotments(), [grid('sheds')])
    expect(whole?.props).not.toHaveProperty('_callerTable')
    const [partly] = await drawnFor(allotments(), [grid('plots')])
    expect(partly?.props).toHaveProperty('_callerTable')
  })

  test('a list leaves out the line printing a field kept from her', async () => {
    expect(await sentTo(allotments(), [list('sheds')])).toContain('rent_state')
    const sent = await sentTo(allotments(), [list('plots')])
    expect(sent).toContain('$record.plot')
    expect(sent).not.toContain('rent_state')
  })

  test('a form its author wrote keeps the names its answers are sent under', async () => {
    const plotsAlone = allotments({ tables: [tableOf(1, 'plots', 'authenticated')] })
    const question = (
      <div
        data-island="select"
        data-island-props={JSON.stringify({ name: 'rent_state', options: RENTS })}
      />
    )
    const sent = (html: string) =>
      pagePayloadForReader(html, { app: plotsAlone, session: undefined, db })
    const hosted = renderToStaticMarkup(<form data-form-name="leave-a-word">{question}</form>)
    const endpoint = renderToStaticMarkup(<form data-action-type="endpoint">{question}</form>)
    const alone = renderToStaticMarkup(question)
    expect(await sent(hosted)).toBe(hosted)
    expect(await sent(endpoint)).toBe(endpoint)
    expect(await sent(alone)).not.toContain('rent_state')
    // Around the forms of a page, and in what a window holds, the rest is told as anywhere.
    const page = await sent(`${alone}${hosted}${alone}${endpoint}`)
    expect(page.split('rent_state')).toHaveLength(3)
    const held = renderToStaticMarkup(
      <div
        data-island="dialog"
        data-island-props={JSON.stringify({ content: `${alone}${hosted}` })}
      />
    )
    expect((await sent(held)).split('rent_state')).toHaveLength(2)
  })

  test('a step and a form over a record keep a field she may write and not read', async () => {
    const { permissions, fields, ...rest } = tableOf(1, 'plots', 'authenticated')
    const word = { field: 'word_left', read: 'authenticated', write: 'all' }
    const plots = {
      ...rest,
      fields: [...fields, { id: 4, name: 'word_left', type: 'single-line-text' }],
      permissions: { ...permissions, fields: [...permissions.fields, word] },
    }
    const app = allotments({ tables: [plots] })
    const asking = drawer({ fields: [{ field: 'plot' }, { field: 'word_left', label: 'A word' }] })
    const asked = await sentTo(app, [asking])
    expect(asked).toContain('word_left')
    expect(asked).toContain('A word')
    expect(await sentTo(app, [drawer({})])).not.toContain('word_left')
    const action = { type: 'crud', operation: 'update', table: 'plots' }
    const grid = (data: object) => ({
      type: 'table',
      dataSource: { table: 'plots' },
      columns: [
        { field: 'plot' },
        { type: 'actions', actions: [{ label: 'Tell', action: { ...action, data } }] },
      ],
    })
    expect(await sentTo(app, [grid({ word_left: 'Please call me' })])).toContain('Please call me')
  })

  test('a step over a view that alone admits her sends what its author wrote', async () => {
    const { permissions: _open, ...rest } = tableOf(3, 'waiting', 'all')
    const closed = { field: 'rent_state', read: 'authenticated', write: 'all' }
    const waiting = {
      ...rest,
      permissions: { read: 'authenticated', create: 'all', fields: [closed] },
    }
    const data = { rent_state: 'Asked for a plot' }
    const action = { type: 'crud', operation: 'create', table: 'waiting', data }
    const gallery = {
      type: 'gallery',
      dataSource: { table: 'waiting', view: 'waiting-to-rent' },
      galleryCard: { children: [{ type: 'button', content: 'Ask', action }] },
    }
    const sent = await sentTo(allotments({ tables: [waiting] }), [gallery])
    expect(sent).toContain('Asked for a plot')
  })

  test('a mounted console names every field its tables declare', async () => {
    const mounted = allotments({ mountBasePath: '/_admin' })
    const html = markupOf(mounted, [COMPONENTS['a column']!('plots') as Component])
    const sent = await pagePayloadForReader(html, { app: mounted, session: undefined, db })
    expect(sent).toBe(html)
    expect(ofRent(sent)).toContain('rent_state')
  })
})
