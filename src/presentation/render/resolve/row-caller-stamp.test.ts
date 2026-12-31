/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { renderPage } from '@/presentation/render/page/render-page'
import type { DataSourceDb } from './data-source-contracts'
import type { App } from '@/domain/models/app'
import type { SessionInfo } from '@/domain/models/app/auth/session-info'

/**
 * A component a section draws in its rows names nothing of a field its reader
 * may read the table of but not that field, as among children: no board
 * column, no chart category and no edit-form input for it.
 */

const app = {
  name: 'rows',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  tables: [
    {
      id: 1,
      name: 'cases',
      fields: [
        { id: 1, name: 'heading', type: 'single-line-text' },
        { id: 2, name: 'secret_band', type: 'single-select', options: ['Hidden band'] },
      ],
      permissions: { read: ['admin', 'member'], update: ['admin', 'member'] },
    },
    {
      id: 2,
      name: 'notices',
      fields: [{ id: 1, name: 'title', type: 'single-line-text' }],
      permissions: { read: 'all' },
    },
  ],
} as unknown as App

/** The fields of `cases` the reader may read and write, as the table API answers her. */
const dbFor = (fields: readonly string[]): DataSourceDb =>
  ({
    fetchRecords: () => Promise.resolve([{ id: 1, title: 'Row' }]),
    countRecords: () => Promise.resolve(1),
    fetchSingleRecord: () => Promise.resolve({ id: 1, title: 'Row' }),
    fetchUserAssignments: () => Promise.resolve([]),
    readReaderRows: async () => ({ admission: { kind: 'every-row' }, grants: new Map() }),
    readTableAsCaller: (_app: App, table: string) =>
      Promise.resolve({
        views: [],
        permissionMap: {
          table: { read: true, update: true },
          fields:
            table === 'cases'
              ? Object.fromEntries(fields.map((name) => [name, { read: true, write: true }]))
              : { title: { read: true, write: true } },
        },
      }),
  }) as unknown as DataSourceDb

const casesBound = [
  { type: 'kanban', dataSource: { table: 'cases' }, kanbanGroupBy: { field: 'secret_band' } },
  {
    type: 'chart',
    dataSource: { table: 'cases' },
    chartType: 'bar',
    xAxis: { field: 'secret_band' },
  },
  {
    type: 'form',
    fields: [{ field: 'heading' }, { field: 'secret_band' }],
    action: { type: 'crud', operation: 'update', table: 'cases' },
  },
]

const card = (footer: readonly unknown[]) => ({
  type: 'card',
  children: [{ type: 'text', content: 'k' }],
  footer,
})

const PLACEMENTS = [
  ['in a row', { type: 'container', dataSource: { table: 'notices' }, children: casesBound }],
  [
    "in a row's card footer",
    { type: 'container', dataSource: { table: 'notices' }, children: [card(casesBound)] },
  ],
  [
    'in a section bound to one record',
    {
      type: 'container',
      dataSource: { table: 'notices', mode: 'single', param: 'id' },
      children: casesBound,
    },
  ],
] as const

const drawn = async (section: unknown, db: DataSourceDb): Promise<string> => {
  const page = {
    name: 'p',
    path: '/p/:id',
    meta: { lang: 'en-US', title: 'P' },
    components: [section],
  }
  const member: SessionInfo = { userId: 'u1', role: 'member' }
  return String(
    (await renderPage({ ...app, pages: [page] } as unknown as App, '/p/1', {
      session: member,
      db,
    })) ?? ''
  )
}

describe('a component drawn in the rows of a section', () => {
  test.each(PLACEMENTS)('names no field its reader may not read, %s', async (_where, section) => {
    const html = await drawn(section, dbFor(['heading']))
    expect(['Hidden band', 'secret_band'].filter((term) => html.includes(term))).toEqual([])
  })

  test.each(PLACEMENTS)(
    'still names it to a reader who may read it, %s',
    async (_where, section) => {
      const html = await drawn(section, dbFor(['heading', 'secret_band']))
      expect(html.includes('Hidden band')).toBe(true)
    }
  )
})
