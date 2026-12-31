/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { resolveTabTarget, type TabDirection, type TabTarget } from './tab-target'

/** Four rows, two editable columns — a read-only column sits between them in
 *  the rendered grid and deliberately never appears here: Tab is a commit
 *  gesture and visits only cells that can accept one. */
const ROW_IDS = ['1', '2', '3', '4'] as const
const EDITABLE = ['name', 'amount'] as const

const move = (from: TabTarget, direction: TabDirection): TabTarget | undefined =>
  resolveTabTarget({
    rowIds: ROW_IDS,
    editableFields: EDITABLE,
    from,
    direction,
  })

describe('resolveTabTarget — within a row', () => {
  test('Tab moves to the next editable column of the same record', () => {
    expect(move({ rowId: '2', field: 'name' }, 'next')).toEqual({ rowId: '2', field: 'amount' })
  })

  test('Shift-Tab moves to the previous editable column of the same record', () => {
    expect(move({ rowId: '2', field: 'amount' }, 'previous')).toEqual({
      rowId: '2',
      field: 'name',
    })
  })
})

describe('resolveTabTarget — off the end of a row', () => {
  test('Tab past the last editable column starts the NEXT record at its first', () => {
    // The property that lets a whole record be typed without the mouse.
    expect(move({ rowId: '2', field: 'amount' }, 'next')).toEqual({ rowId: '3', field: 'name' })
  })

  test('Shift-Tab before the first editable column returns to the PREVIOUS record at its last', () => {
    expect(move({ rowId: '3', field: 'name' }, 'previous')).toEqual({
      rowId: '2',
      field: 'amount',
    })
  })
})

describe('resolveTabTarget — the two directions are exact inverses', () => {
  test('every forward move is undone by a backward move, row wraps included', () => {
    // Walked as a property rather than as cases: the wrap is exactly where a
    // hand-written pair of traversals drifts apart.
    const origins = ROW_IDS.flatMap((rowId) => EDITABLE.map((field) => ({ rowId, field })))
    const roundTrips = origins.map((origin) => {
      const forward = move(origin, 'next')
      return forward === undefined ? origin : move(forward, 'previous')
    })
    expect(roundTrips).toEqual(origins.map((o) => ({ rowId: o.rowId, field: o.field })))
  })
})

describe('resolveTabTarget — the grid edges', () => {
  test('Tab out of the last editable cell of the last row leaves the grid', () => {
    // `undefined` means "let the browser have the key" — which is what makes
    // the grid a tab stop you can leave rather than a trap.
    expect(move({ rowId: '4', field: 'amount' }, 'next')).toBeUndefined()
  })

  test('Shift-Tab out of the first editable cell of the first row leaves the grid', () => {
    expect(move({ rowId: '1', field: 'name' }, 'previous')).toBeUndefined()
  })
})

describe('resolveTabTarget — nothing to move to', () => {
  test('an unknown row or field yields no target rather than a wrong one', () => {
    expect(move({ rowId: '99', field: 'name' }, 'next')).toBeUndefined()
    expect(move({ rowId: '1', field: 'company' }, 'next')).toBeUndefined()
  })

  test('a grid with a single editable column still walks row to row', () => {
    const single = resolveTabTarget({
      rowIds: ROW_IDS,
      editableFields: ['name'],
      from: { rowId: '1', field: 'name' },
      direction: 'next',
    })
    expect(single).toEqual({ rowId: '2', field: 'name' })
  })

  test('a grid with no editable column has nowhere for Tab to go', () => {
    const none = resolveTabTarget({
      rowIds: ROW_IDS,
      editableFields: [],
      from: { rowId: '1', field: 'name' },
      direction: 'next',
    })
    expect(none).toBeUndefined()
  })
})
