/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Unit tests for the `matrix` projection.
 *
 * ─── WHAT THESE COVER THAT THE E2E SPECS CANNOT ────────────────────────────
 *
 * `specs/pages/data-components/data-matrix/` already pins the ladder, the four
 * states and the twin against the ONE shipped consumer — a real graph read from
 * a real endpoint. That is the right test for those, and it is not repeated
 * here. What it cannot reach is everything the shipped projection happens not
 * to emit: an `asc` axis, an axis with no `kinds` at all, a row node missing the
 * group field, an edge pointing the other way round, and the row/column CEILING,
 * which needs 151 nodes to fire and would be a minute of boot to arrange.
 *
 * `columns.groupBy` is the sharpest of these. The shipped board's column kinds
 * arrive already clustered, so banding never re-orders that axis and the E2E
 * spec cannot tell a correct implementation from one that bands the heads while
 * leaving the cells where they were. An INTERLEAVED axis can, and does below.
 *
 * Each of those is a branch a second bound endpoint would take on its first
 * render, which is the whole reason the schema left those keys open.
 */

import { describe, expect, test } from 'bun:test'
import {
  MAX_MATRIX_COLUMNS,
  MAX_MATRIX_ROWS,
  projectMatrix,
  type MatrixGridView,
} from './matrix-projection'

const node = (id: string, kind: string, extra: Record<string, unknown> = {}) => ({
  id,
  kind,
  label: id,
  ...extra,
})

const gridOf = (view: ReturnType<typeof projectMatrix>): MatrixGridView => {
  expect(view.kind).toBe('grid')
  return view as MatrixGridView
}

/** The one cell of a one-by-one grid, drawn from ONE declared glyph and ONE ops shape. */
const drawnCell = (glyph: 'quadrant' | 'filled' | 'ops-label', ops: string | undefined) => {
  const view = gridOf(
    projectMatrix(
      {
        nodes: [node('r', 'table'), node('c', 'role')],
        edges: [
          { id: 'e', from: 'c', to: 'r', kind: 'grant', ...(ops === undefined ? {} : { ops }) },
        ],
      },
      {
        rows: { kinds: ['table'] },
        columns: { kinds: ['role'] },
        cell: { kind: 'grant', glyph, opsField: 'ops' },
      }
    )
  )
  return view.groups[0]?.rows[0]?.cells[0]
}

describe('projectMatrix', () => {
  test('admits only the declared kinds on each axis', () => {
    const view = gridOf(
      projectMatrix(
        { nodes: [node('r1', 'table'), node('c1', 'role'), node('x1', 'automation')], edges: [] },
        { rows: { kinds: ['table'] }, columns: { kinds: ['role'] } }
      )
    )
    expect(view.groups.flatMap((group) => group.rows).map((row) => row.id)).toEqual(['r1'])
    expect(view.columns.map((column) => column.id)).toEqual(['c1'])
  })

  test('an absent `kinds` admits every node the graph returned', () => {
    const view = gridOf(
      projectMatrix({ nodes: [node('a', 'table'), node('b', 'role')], edges: [] }, {})
    )
    expect(view.columns.map((column) => column.id)).toEqual(['a', 'b'])
  })

  test('orders ascending by default and descending when asked', () => {
    const nodes = [node('low', 'role', { level: 10 }), node('high', 'role', { level: 90 })]
    const asc = gridOf(
      projectMatrix({ nodes, edges: [] }, { columns: { kinds: ['role'], sortBy: 'level' } })
    )
    const desc = gridOf(
      projectMatrix(
        { nodes, edges: [] },
        { columns: { kinds: ['role'], sortBy: 'level', sortDirection: 'desc' } }
      )
    )
    expect(asc.columns.map((column) => column.id)).toEqual(['low', 'high'])
    expect(desc.columns.map((column) => column.id)).toEqual(['high', 'low'])
  })

  test('a node not carrying `sortBy` keeps its source order AFTER those that do', () => {
    const view = gridOf(
      projectMatrix(
        {
          nodes: [
            node('unranked', 'role'),
            node('low', 'role', { level: 10 }),
            node('high', 'role', { level: 90 }),
          ],
          edges: [],
        },
        { columns: { kinds: ['role'], sortBy: 'level', sortDirection: 'desc' } }
      )
    )
    expect(view.columns.map((column) => column.id)).toEqual(['high', 'low', 'unranked'])
  })

  test('a row missing the group field lands in an UNNAMED band', () => {
    const view = gridOf(
      projectMatrix(
        {
          nodes: [node('t', 'table', { family: 'tables' }), node('u', 'table'), node('c', 'role')],
          edges: [],
        },
        { rows: { kinds: ['table'], groupBy: 'family' }, columns: { kinds: ['role'] } }
      )
    )
    expect(view.groups.map((group) => group.value)).toEqual(['tables', undefined])
  })

  test('a band is headed by the word its nodes carry for the grouped field, else its value', () => {
    const view = gridOf(
      projectMatrix(
        {
          nodes: [
            node('t', 'table', { family: 'tables', familyLabel: 'Tables' }),
            node('f', 'form', { family: 'forms', familyLabel: 'Formulaires' }),
            node('b', 'bucket', { family: 'buckets' }),
            node('c', 'role'),
          ],
          edges: [],
        },
        {
          rows: { kinds: ['table', 'form', 'bucket'], groupBy: 'family' },
          columns: { kinds: ['role'] },
        }
      )
    )
    expect(view.groups.map((group) => [group.value, group.label])).toEqual([
      ['tables', 'Tables'],
      ['forms', 'Formulaires'],
      ['buckets', undefined],
    ])
  })

  test('a row carries its node’s `detail` line, and none when the node has none', () => {
    const view = gridOf(
      projectMatrix(
        {
          nodes: [
            node('p', 'page', { detail: '/products/board' }),
            node('t', 'table'),
            node('c', 'role'),
          ],
          edges: [],
        },
        { rows: { kinds: ['page', 'table'] }, columns: { kinds: ['role'] } }
      )
    )
    const rows = view.groups.flatMap((group) => group.rows)
    expect(rows.map((row) => row.detail)).toEqual(['/products/board', undefined])
  })

  // ── `columns.groupBy` ────────────────────────────────────────────────────
  //
  // The E2E spec pins the shipped board, whose three column kinds happen to
  // arrive already clustered. What it cannot reach is the case that makes the
  // banding dangerous: an axis whose kinds INTERLEAVE, where banding genuinely
  // re-orders the column list and a cell could end up under the wrong heading.

  test('an UNGROUPED column axis is one unnamed band holding every column', () => {
    const view = gridOf(
      projectMatrix(
        { nodes: [node('r', 'table'), node('c1', 'role'), node('c2', 'role')], edges: [] },
        { rows: { kinds: ['table'] }, columns: { kinds: ['role'] } }
      )
    )
    expect(view.columnGroups).toHaveLength(1)
    expect(view.columnGroups[0]?.value).toBeUndefined()
    expect(view.columnGroups[0]?.columns.map((column) => column.id)).toEqual(['c1', 'c2'])
    // The flat list the cells are addressed by is exactly the band's contents.
    expect(view.columns.map((column) => column.id)).toEqual(['c1', 'c2'])
  })

  test('a column missing the group field lands in an UNNAMED band', () => {
    const view = gridOf(
      projectMatrix(
        {
          nodes: [node('r', 'table'), node('c', 'role', { tier: 'staff' }), node('d', 'role')],
          edges: [],
        },
        { rows: { kinds: ['table'] }, columns: { kinds: ['role'], groupBy: 'tier' } }
      )
    )
    expect(view.columnGroups.map((group) => group.value)).toEqual(['staff', undefined])
  })

  test('banding INTERLEAVED columns re-orders the axis and carries the cells with it', () => {
    // `b` sits between the two roles in source order, so banding must move it —
    // which is the whole hazard: the flat `columns` array is positional, so a
    // band order that disagreed with it would draw `a`'s grant under `c`.
    const view = gridOf(
      projectMatrix(
        {
          nodes: [node('r', 'table'), node('a', 'role'), node('b', 'team'), node('c', 'role')],
          edges: [{ id: 'e', from: 'c', to: 'r', kind: 'grant', ops: 'R' }],
        },
        {
          rows: { kinds: ['table'] },
          columns: { kinds: ['role', 'team'], groupBy: 'kind' },
          cell: { kind: 'grant', opsField: 'ops' },
        }
      )
    )
    expect(view.columnGroups.map((group) => group.value)).toEqual(['role', 'team'])
    expect(view.columns.map((column) => column.id)).toEqual(['a', 'c', 'b'])

    // The ONE granted cell is the one under `c`, at its BANDED index — not at
    // the index `c` held before the bands re-ordered the axis.
    const cells = view.groups[0]?.rows[0]?.cells ?? []
    expect(cells.map((cell) => cell.glyph)).toEqual([undefined, 'filled', undefined])

    // And the twin, which reads the same array by index, names `c` too.
    expect(view.twinRows.map((twin) => twin.columnLabel)).toEqual(['c'])
  })

  test('an edge fills its cell whichever way round it points', () => {
    const nodes = [node('r', 'table'), node('c', 'role')]
    const forward = gridOf(
      projectMatrix(
        { nodes, edges: [{ id: 'e', from: 'c', to: 'r', kind: 'grant', ops: 'R' }] },
        { rows: { kinds: ['table'] }, columns: { kinds: ['role'] }, cell: { kind: 'grant' } }
      )
    )
    const reversed = gridOf(
      projectMatrix(
        { nodes, edges: [{ id: 'e', from: 'r', to: 'c', kind: 'grant', ops: 'R' }] },
        { rows: { kinds: ['table'] }, columns: { kinds: ['role'] }, cell: { kind: 'grant' } }
      )
    )
    expect(forward.groups[0]?.rows[0]?.cells[0]?.glyph).toBe('filled')
    expect(reversed.groups[0]?.rows[0]?.cells[0]?.glyph).toBe('filled')
  })

  describe('the degradation ladder', () => {
    test('rung 1: a shape the declared glyph can express is drawn in it', () => {
      expect(drawnCell('quadrant', 'RCUD')?.glyph).toBe('quadrant')
      expect(drawnCell('quadrant', 'R')?.glyph).toBe('quadrant')
    })

    test('rung 2: a shape it cannot degrades to the letters rather than losing them', () => {
      expect(drawnCell('quadrant', 'RW')?.glyph).toBe('ops-label')
      expect(drawnCell('quadrant', 'AI')?.glyph).toBe('ops-label')
      expect(drawnCell('quadrant', 'RW')?.ops).toBe('RW')
    })

    test('rung 3: an edge carrying no ops at all renders filled', () => {
      expect(drawnCell('quadrant', undefined)?.glyph).toBe('filled')
      expect(drawnCell('ops-label', undefined)?.glyph).toBe('filled')
    })

    test('`filled` claims nothing, so the ladder never fires for it', () => {
      expect(drawnCell('filled', 'RCUD')?.glyph).toBe('filled')
      expect(drawnCell('filled', 'RW')?.glyph).toBe('filled')
    })

    test('a quadrant lights exactly the corners its ops name', () => {
      expect(drawnCell('quadrant', 'RD')?.corners).toEqual([
        { letter: 'R', lit: true },
        { letter: 'C', lit: false },
        { letter: 'U', lit: false },
        { letter: 'D', lit: true },
      ])
    })
  })

  test('an axis admitting nothing is EMPTY, and an axis with no edges is a SPARSE grid', () => {
    const nodes = [node('r', 'table'), node('c', 'role')]
    const empty = projectMatrix({ nodes, edges: [] }, { rows: { kinds: ['form'] } })
    const sparse = gridOf(
      projectMatrix(
        { nodes, edges: [{ id: 'e', from: 'c', to: 'r', kind: 'trigger' }] },
        { rows: { kinds: ['table'] }, columns: { kinds: ['role'] }, cell: { kind: 'grant' } }
      )
    )
    expect(empty.kind).toBe('empty')
    expect(sparse.groups[0]?.rows[0]?.cells[0]?.glyph).toBeUndefined()
    expect(sparse.twinRows).toEqual([])
  })

  test('the twin enumerates populated cells only, and names the flag once', () => {
    const view = gridOf(
      projectMatrix(
        {
          nodes: [node('r1', 'table'), node('r2', 'table'), node('c', 'role')],
          edges: [{ id: 'e', from: 'c', to: 'r1', kind: 'grant', ops: 'R', open: true }],
        },
        {
          rows: { kinds: ['table'] },
          columns: { kinds: ['role'] },
          cell: { kind: 'grant', opsField: 'ops', flag: { field: 'open', label: 'open rung' } },
        }
      )
    )
    expect(view.twinRows).toEqual([
      { rowLabel: 'r1', columnLabel: 'c', ops: 'R', flagLabel: 'open rung' },
    ])
  })

  test('carries the envelope’s own `degraded[]` through, and reports a truncated axis', () => {
    const rows = Array.from({ length: MAX_MATRIX_ROWS + 1 }, (_, index) =>
      node(`r${String(index)}`, 'table')
    )
    const view = gridOf(
      projectMatrix(
        { nodes: [...rows, node('c', 'role')], edges: [], degraded: ['automation-state'] },
        { rows: { kinds: ['table'] }, columns: { kinds: ['role'] } }
      )
    )
    expect(view.degraded).toEqual(['automation-state'])
    expect(view.truncated).toBe(true)
    expect(view.groups.flatMap((group) => group.rows)).toHaveLength(MAX_MATRIX_ROWS)
    expect(MAX_MATRIX_COLUMNS).toBeGreaterThan(0)
  })
})
