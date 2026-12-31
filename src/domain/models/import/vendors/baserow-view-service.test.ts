/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { baserowField } from './baserow-field-service'
import { baserowView } from './baserow-view-service'
import type { CanonicalField } from '../canonical-base'

const field = (raw: Record<string, unknown>): CanonicalField => {
  const read = baserowField({ id: 1, name: 'F', ...raw })
  if (read === undefined) throw new Error('no field')
  return read
}

describe('baserowView', () => {
  test('reads a grid view: filters, sorts, and the fields it does not hide', () => {
    const fields = [
      field({ type: 'text', primary: true }),
      { ...field({ type: 'text' }), sourceId: '2' },
    ]
    expect(
      baserowView(
        {
          id: 5,
          type: 'grid',
          name: 'Grid',
          filters: [{ field: 2, type: 'equal', value: 'x' }],
          sortings: [{ field: 2, order: 'DESC' }],
          field_options: [{ field_id: 2, hidden: true }],
        },
        fields
      )
    ).toEqual({
      sourceId: '5',
      name: 'Grid',
      kind: 'grid',
      filters: [{ field: '2', operator: 'equal', value: 'x' }],
      sorts: [{ field: '2', direction: 'desc' }],
      visibleFields: ['1'],
    })
  })

  test('is nothing for a view without an id', () => {
    expect(baserowView({ type: 'grid', name: 'Grid' }, [])).toBeUndefined()
  })

  test('names an unnamed view by its id and reads a type it does not know as other', () => {
    const kanban = baserowView({ id: 7, type: 'kanban', name: '' }, [])
    const pivot = baserowView({ id: 8, type: 'pivot', name: 'Pivot' }, [])
    expect([kanban?.name, kanban?.kind]).toEqual(['7', 'kanban'])
    expect(pivot?.kind).toBe('other')
  })

  test('drops a filter or a sort naming no field, and sorts ascending unless told DESC', () => {
    const view = baserowView(
      {
        id: 5,
        type: 'grid',
        filters: [{ type: 'equal', value: 'x' }],
        sortings: [{ field: 2 }, { order: 'DESC' }],
      },
      []
    )
    expect([view?.filters, view?.sorts]).toEqual([[], [{ field: '2', direction: 'asc' }]])
  })

  test('shows the primary field first, then the others by their order, untouched ones at the default, ties in table order', () => {
    const fields = [
      { ...field({ type: 'text' }), sourceId: '2' },
      { ...field({ type: 'text' }), sourceId: '3' },
      field({ type: 'text', primary: true }),
      { ...field({ type: 'text' }), sourceId: '4' },
      { ...field({ type: 'text' }), sourceId: '5' },
    ]
    const view = baserowView(
      {
        id: 5,
        type: 'grid',
        field_options: [
          { field_id: 1, hidden: true },
          { field_id: 2, order: 5 },
          { field_id: 4, order: 1 },
        ],
      },
      fields
    )
    expect(view?.visibleFields).toEqual(['1', '4', '2', '3', '5'])
  })
})
