/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  gridKeysOf,
  namesDeclaredGrid,
  stampedGridKeyOf,
  VIEW_STATE_KEY_PROP,
  withGridKeys,
} from './view-state-key-service'

const grid = (dataSource: unknown, id?: string) => ({
  type: 'table',
  ...(id === undefined ? {} : { props: { id } }),
  dataSource,
})

describe('gridKeysOf', () => {
  test('names a grid by its page path and its id', () => {
    const page = { path: '/tasks', components: [grid({ table: 'tasks' }, 'task-grid')] }
    expect([...gridKeysOf(page).values()]).toEqual(['/tasks#task-grid'])
  })

  test('names a grid without an id by its binding and its rank among the same-bound grids', () => {
    const page = {
      path: '/projects/:id',
      components: [
        grid({ table: 'tasks' }),
        { type: 'section', children: [grid({ table: 'tasks' }, 'mine'), grid({ table: 'tasks' })] },
        grid({ table: 'tasks', view: 'open' }),
        grid({ system: { endpoint: '/api/admin/runs' } }),
      ],
    }
    expect([...gridKeysOf(page).values()]).toEqual([
      '/projects/:id#tasks@1',
      '/projects/:id#mine',
      '/projects/:id#tasks@3',
      '/projects/:id#tasks.open@1',
      '/projects/:id#/api/admin/runs@1',
    ])
  })

  test('gives no key to a grid with neither an id nor a binding, nor on a page without a path', () => {
    expect(gridKeysOf({ path: '/x', components: [{ type: 'table', rows: [] }] }).size).toBe(0)
    expect(gridKeysOf({ components: [grid({ table: 'tasks' }, 'a')] }).size).toBe(0)
  })

  test('gives no key past the longest a key may be', () => {
    const page = { path: '/x', components: [grid({ table: 'tasks' }, 'g'.repeat(600))] }
    expect(gridKeysOf(page).size).toBe(0)
  })
})

describe('namesDeclaredGrid', () => {
  const pages = [{ path: '/tasks', components: [grid({ table: 'tasks' }, 'task-grid')] }]
  test('holds for a key naming a grid of one of the pages, and only then', () => {
    expect(namesDeclaredGrid(pages, '/tasks#task-grid')).toBe(true)
    expect(namesDeclaredGrid(pages, '/tasks#other')).toBe(false)
    expect(namesDeclaredGrid(pages, '/nowhere#task-grid')).toBe(false)
  })
})

describe('withGridKeys', () => {
  test('stamps each keyed grid and leaves every other branch as it was', () => {
    const heading = { type: 'heading', content: 'Tasks' }
    const page = { path: '/tasks', components: [heading, grid({ table: 'tasks' }, 'task-grid')] }
    const stamped = withGridKeys(page)
    const [first, second] = stamped.components as readonly Record<string, unknown>[]
    expect(first).toBe(heading)
    expect(stampedGridKeyOf(second?.['props'])).toBe('/tasks#task-grid')
    expect((second?.['props'] as Record<string, unknown>)['id']).toBe('task-grid')
    const declared = page.components[1] as { readonly props?: object }
    expect(VIEW_STATE_KEY_PROP in (declared.props ?? {})).toBe(false)
  })

  test('returns the page itself when it holds no keyed grid', () => {
    const page = { path: '/about', components: [{ type: 'heading', content: 'About' }] }
    expect(withGridKeys(page)).toBe(page)
  })
})
