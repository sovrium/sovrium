/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  arrangedColumns,
  gridPageSizeOffer,
  reconcileViewState,
  reordersFirstPage,
} from './view-state-reconcile-service'

const frame = {
  fields: ['title', 'status', 'due'],
  pageSizes: [25, 50, 100],
  rowHeightFixed: false,
}

describe('gridPageSizeOffer', () => {
  test("offers the grid's own size, 25, 50 and 100, once each and in order", () => {
    expect(gridPageSizeOffer(10, undefined)).toEqual([10, 25, 50, 100])
    expect(gridPageSizeOffer(undefined, undefined)).toEqual([25, 50, 100])
  })

  test('offers none over the limit', () => {
    expect(gridPageSizeOffer(25, 60)).toEqual([25, 50])
  })
})

describe('reconcileViewState', () => {
  test('keeps an arrangement the grid still offers, member for member', () => {
    const state = {
      columnOrder: ['due', 'title'],
      columnVisibility: { status: false },
      columnSizing: { title: 320 },
      rowHeight: 'tall' as const,
      groupBy: 'status',
      sort: [{ field: 'due', direction: 'desc' as const }],
      pageSize: 50,
    }
    expect(reconcileViewState(state, frame)).toEqual(state)
  })

  test('drops every member naming a field the grid no longer draws, and empties nothing into place', () => {
    const state = {
      columnOrder: ['legacy_code', 'due', 'title'],
      columnVisibility: { legacy_code: true },
      columnSizing: { legacy_code: 200 },
      groupBy: 'legacy_code',
      sort: [{ field: 'legacy_code', direction: 'desc' as const }],
    }
    expect(reconcileViewState(state, frame)).toEqual({ columnOrder: ['due', 'title'] })
  })

  test('keeps a grouping turned off, and keeps every name when the columns are not known', () => {
    expect(reconcileViewState({ groupBy: null }, frame)).toEqual({ groupBy: null })
    const unknown = { ...frame, fields: undefined }
    expect(reconcileViewState({ columnOrder: ['a', 'b'] }, unknown)).toEqual({
      columnOrder: ['a', 'b'],
    })
  })

  test('drops a page size the grid does not offer and a row height its author fixed', () => {
    expect(
      reconcileViewState({ pageSize: 40, rowHeight: 'short' }, { ...frame, rowHeightFixed: true })
    ).toEqual({})
  })
})

describe('reordersFirstPage', () => {
  test('holds for a sort, a grouping or another page size', () => {
    expect(reordersFirstPage({ sort: [{ field: 'due', direction: 'asc' }] }, 25)).toBe(true)
    expect(reordersFirstPage({ groupBy: 'status' }, 25)).toBe(true)
    expect(reordersFirstPage({ pageSize: 50 }, 25)).toBe(true)
  })

  test('does not hold for columns alone, the same page size or no grouping', () => {
    expect(reordersFirstPage({ columnOrder: ['due'], pageSize: 25, groupBy: null }, 25)).toBe(false)
  })
})

describe('arrangedColumns', () => {
  const columns = [
    { field: 'title', label: 'Title' },
    { field: 'status', label: 'Status' },
    { field: 'priority', label: 'Priority' },
    { field: 'due', label: 'Due', visible: 'hidden' },
    { field: 'secret', label: 'Secret', visible: false },
  ]

  test('puts her columns first in her order, then the others in the author order', () => {
    const arranged = arrangedColumns(columns, { columnOrder: ['due', 'title'] })
    expect(arranged.map((column) => (column as { field: string }).field)).toEqual([
      'due',
      'title',
      'status',
      'priority',
      'secret',
    ])
  })

  test('shows and hides as she left them, never a column the author left out', () => {
    const arranged = arrangedColumns(columns, {
      columnVisibility: { priority: false, due: true, secret: true },
    }) as readonly { field: string; visible?: unknown }[]
    expect(arranged.find((column) => column.field === 'priority')?.visible).toBe('hidden')
    expect(arranged.find((column) => column.field === 'due')?.visible).toBe(true)
    expect(arranged.find((column) => column.field === 'secret')?.visible).toBe(false)
  })
})
