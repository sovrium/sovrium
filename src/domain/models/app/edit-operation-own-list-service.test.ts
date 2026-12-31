/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { ownListLayout, pagesAbout } from './edit-operation-own-list-service'

const list = (columns: readonly unknown[], more: object = {}, source: object = {}) => ({
  type: 'table',
  dataSource: { table: 'tasks', ...source },
  columns,
  ...more,
})
const PICKED = { filter: [{ field: 'late', operator: 'eq', value: true }] }

const DOC = {
  components: [
    {
      ...list([{ field: 'title' }, { field: 'due' }]),
      name: 'grid',
      inputs: { rows: { kind: 'json' } },
      dataSource: '$rows',
    },
  ],
  pages: [
    { name: 'one', path: '/tasks/:id', components: [list([{ field: 'code' }])] },
    { name: 'home', path: '/', components: [list([{ field: 'title' }], {}, PICKED)] },
    {
      name: 'tasks',
      path: '/tasks',
      components: [{ children: [{ component: 'grid', vars: { rows: { table: 'tasks' } } }] }],
    },
    {
      name: 'people',
      path: '/people',
      components: [{ type: 'table', dataSource: { table: 'people' } }],
    },
  ],
}

describe('ownListLayout', () => {
  test('is the list of all the records, read through the shared part that draws it', () => {
    expect(ownListLayout(DOC, 'tasks')).toEqual({ columns: [{ field: 'title' }, { field: 'due' }] })
  })

  test('leaves out what is not on screen, and what opens another part of that page', () => {
    const opensPart = { action: 'openSheet', component: 'task-sheet' }
    const page = (more: object) => ({
      pages: [
        {
          path: '/tasks',
          components: [
            list(
              [
                { field: 'title' },
                { field: 'code', visible: 'hidden' },
                { field: 'key', visible: false },
                { type: 'actions', actions: [{ label: 'Open', action: opensPart }] },
              ],
              { phoneLayout: 'rows', ...more }
            ),
          ],
        },
      ],
    })
    const shown = { phoneLayout: 'rows', columns: [{ field: 'title' }] }
    expect(ownListLayout(page({ onRowClick: opensPart }), 'tasks')).toEqual(shown)
    const opensPage = { type: 'navigate', path: '/tasks/$record.id' }
    expect(ownListLayout(page({ onRowClick: opensPage }), 'tasks')).toEqual({
      ...shown,
      onRowClick: opensPage,
    })
  })

  test('is nothing when no page lists that kind of thing, or its columns', () => {
    expect(ownListLayout(DOC, 'people')).toEqual({})
    expect(ownListLayout({ pages: [DOC.pages[0]] }, 'tasks')).toEqual({})
  })
})

describe('pagesAbout', () => {
  test('gives the page that opens on all of them first, then those showing some, never one record', () => {
    expect(pagesAbout(DOC, 'tasks')).toEqual([new Set(['/tasks']), new Set(['/', '/tasks'])])
  })
})
