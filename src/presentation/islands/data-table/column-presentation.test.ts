/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  cellStyleOutsideChip,
  columnCompares,
  columnSortable,
  columnValueOf,
  drawsTextChip,
} from './column-presentation'

describe('drawsTextChip', () => {
  test('a text or formula column asking for a chip draws the text chip', () => {
    expect(drawsTextChip({ badgeForm: 'outline-dot' }, 'formula')).toBe(true)
    expect(drawsTextChip({ badgeForm: 'outline' }, 'single-line-text')).toBe(true)
  })

  test('an option field keeps its own chip, and no badgeForm means no chip', () => {
    expect(drawsTextChip({ badgeForm: 'filled' }, 'status')).toBe(false)
    expect(drawsTextChip({}, 'formula')).toBe(false)
  })
})

describe('cellStyleOutsideChip', () => {
  const rules = [{ when: { eq: 'Published' }, className: 'font-medium', tone: 'success' as const }]

  test('a chip column leaves the tone to the chip', () => {
    expect(cellStyleOutsideChip({ badgeForm: 'outline-dot', cellStyle: rules })).toEqual([
      { when: { eq: 'Published' }, className: 'font-medium' },
    ])
  })

  test('a plain column keeps its rules as written', () => {
    expect(cellStyleOutsideChip({ cellStyle: rules })).toBe(rules)
  })
})

describe('columnSortable', () => {
  const fieldMeta = {
    status: { type: 'status' },
    hours: { type: 'integer' },
    ship: { type: 'button' },
    notes: { type: 'rich-text' },
    vitals: { type: 'json' },
  }

  test('a column over a field that compares sorts, its field type deciding', () => {
    expect(columnSortable({ field: 'status' }, fieldMeta, 'Status')).toBe(true)
    expect(columnSortable({ field: 'hours' }, fieldMeta, 'Hours')).toBe(true)
    expect(columnSortable({ field: 'status' }, undefined, 'Status')).toBe(true)
  })

  test('a button, rich-text or JSON column never offers a sort: nothing there compares', () => {
    expect(columnSortable({ field: 'ship' }, fieldMeta, 'Ship')).toBe(false)
    expect(columnSortable({ field: 'notes' }, fieldMeta, 'Notes')).toBe(false)
    expect(columnSortable({ field: 'vitals' }, fieldMeta, 'Vitals')).toBe(false)
  })

  test('a column with no header text is never a sort control', () => {
    expect(columnSortable({ field: 'status' }, fieldMeta, '')).toBe(false)
  })

  test('an endpoint naming its sort keys offers a sort on those columns only', () => {
    expect(columnSortable({ field: 'email' }, undefined, 'Email', ['id', 'email'])).toBe(true)
    expect(columnSortable({ field: 'roleLabel' }, undefined, 'Role', ['id', 'email'])).toBe(false)
  })

  test('a column the server derived over an unordered value never sorts', () => {
    const derived = { field: 'body.name', _unordered: true } as { readonly field: string }
    expect(columnSortable(derived, undefined, 'Name')).toBe(false)
    expect(columnCompares(derived, undefined)).toBe(false)
  })
})

const read = (field: string, row: Readonly<Record<string, unknown>>) =>
  columnValueOf(field).accessorFn?.(row)

describe('columnValueOf', () => {
  test('a write-only field reads its flag, never a value left under its name', () => {
    expect(read('secret', { slug: 'atelier', _writeOnly: { secret: true } })).toBe(true)
    expect(read('secret', { _writeOnly: { secret: false } })).toBe(false)
    expect(read('secret', { secret: 'typed', _writeOnly: { secret: true } })).toBe(true)
  })

  test('any other field reads its own value, and a nested one its path', () => {
    expect(read('slug', { slug: 'atelier', _writeOnly: { secret: true } })).toBe('atelier')
    expect(read('slug', {})).toBeUndefined()
    expect(columnValueOf('slug')).toMatchObject({ id: 'slug' })
    expect(columnValueOf('actor.email')).toEqual({ accessorKey: 'actor.email' })
  })
})
