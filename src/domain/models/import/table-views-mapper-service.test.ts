/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */
import { describe, expect, test } from 'bun:test'
import { planViewIds, viewsEntry, viewsUnmapped } from './table-views-mapper-service'
import type { CanonicalTable } from './canonical-base'

const TABLE: CanonicalTable = {
  sourceId: 'tbl1',
  name: 'Projects',
  fields: [{ sourceId: 'f1', name: 'Name', sourceType: 'singleLineText' }],
  records: [],
  views: [
    {
      sourceId: 'v1',
      name: 'All work',
      kind: 'grid',
      filters: [{ field: 'f1', operator: 'isNotEmpty' }],
      sorts: [{ field: 'f1', direction: 'desc' }],
      visibleFields: ['f1', 'gone'],
    },
    { sourceId: 'v2', name: 'Board', kind: 'kanban', filters: [], sorts: [], visibleFields: [] },
  ],
}

const ROWS = [{ field: TABLE.fields[0]!, name: 'name' }]

describe('viewsEntry', () => {
  test('turns a grid view into a table view with its known fields and sorts', () => {
    expect(viewsEntry(TABLE, 'projects', ROWS)).toEqual({
      views: [
        {
          id: 'projects_all_work',
          name: 'All work',
          fields: ['name'],
          sorts: [{ field: 'name', direction: 'desc' }],
        },
      ],
    })
  })

  test('a grid naming no known field shows every field', () => {
    const empty = { ...TABLE, views: [{ ...TABLE.views[0]!, visibleFields: [] }] }
    expect(viewsEntry(empty, 'projects', ROWS)).toEqual({
      views: [
        {
          id: 'projects_all_work',
          name: 'All work',
          sorts: [{ field: 'name', direction: 'desc' }],
        },
      ],
    })
  })

  test('adds nothing when the table has no grid view', () => {
    expect(viewsEntry({ ...TABLE, views: [] }, 'projects', ROWS)).toEqual({})
  })
})

describe('viewsUnmapped', () => {
  test("reports a grid's filters and every other kind of view", () => {
    expect(viewsUnmapped(TABLE).map((line) => line.source)).toEqual([
      'Projects / All work (grid)',
      'Projects / Board (kanban)',
    ])
  })
})

const grid = (sourceId: string, name: string) => ({
  sourceId,
  name,
  kind: 'grid' as const,
  filters: [],
  sorts: [],
  visibleFields: [],
})

const withGrids = (name: string, grids: readonly string[]): CanonicalTable => ({
  sourceId: name,
  name,
  fields: [],
  records: [],
  views: grids.map((view, index) => grid(`v${String(index)}`, view)),
})

describe('planViewIds', () => {
  test('a view whose id a link table takes gains _view, and is listed as renamed', () => {
    const [alpha] = planViewIds([
      {
        table: withGrids('Alpha', ['Beta', 'Grid']),
        name: 'alpha',
        manyToMany: [{ name: 'beta', relatedTable: 'beta' }],
      },
      { table: withGrids('Beta', []), name: 'beta', manyToMany: [] },
    ])
    expect(alpha?.ids).toEqual(['alpha_beta_view', 'alpha_grid'])
    expect(alpha?.renamed).toEqual([{ view: 'Beta', from: 'alpha_beta', to: 'alpha_beta_view' }])
  })

  test('numbers the suffix when _view is taken too', () => {
    const [alpha] = planViewIds([
      {
        table: withGrids('Alpha', ['Beta', 'Beta view', 'Beta view 2']),
        name: 'alpha',
        manyToMany: [{ name: 'beta', relatedTable: 'beta' }],
      },
    ])
    // `alpha_beta_view` and `alpha_beta_view_2` are the other grids' own ids,
    // so the renamed grid moves past both.
    expect(alpha?.ids).toEqual(['alpha_beta_view_3', 'alpha_beta_view', 'alpha_beta_view_2'])
  })

  test('a view never takes a table name, a reserved name or another table view', () => {
    const plans = planViewIds([
      { table: withGrids('A', ['B']), name: 'a', manyToMany: [] },
      { table: withGrids('A b', []), name: 'a_b', manyToMany: [] },
      { table: withGrids('User', ['Access']), name: 'user', manyToMany: [] },
    ])
    expect(plans.map((plan) => plan.ids)).toEqual([['a_b_view'], [], ['user_access_view']])
  })

  test('the renamed id stays within 63 characters', () => {
    const long = 'x'.repeat(58)
    const [one] = planViewIds([
      {
        table: withGrids(long, ['Beta']),
        name: long,
        manyToMany: [{ name: 'beta', relatedTable: 'beta' }],
      },
    ])
    const id = one?.ids[0] ?? ''
    expect(id.length).toBeLessThanOrEqual(63)
    expect(id).not.toBe(`${long}_beta`)
    expect(id).toMatch(/^x+_[0-9a-f]{8}$/)
    expect(one?.renamed).toEqual([{ view: 'Beta', from: `${long}_beta`, to: id }])
  })
})
