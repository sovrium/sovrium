/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  SYNTHETIC_SEED_ROWS,
  syntheticCellText,
  syntheticRowsOf,
  syntheticTitleFieldOf,
  syntheticTitleOf,
} from './synthetic-seed-service'

describe('syntheticRowsOf', () => {
  test('makes the same rows from the same fields, named and numbered per row', () => {
    const fields = [
      { name: 'title', type: 'single-line-text' },
      { name: 'status', type: 'single-line-text' },
      { name: 'stage', type: 'single-select', options: ['Lead', { value: 'Won' }] },
      { name: 'amount', type: 'integer' },
      { name: 'owner', type: 'user' },
    ]
    const rows = syntheticRowsOf(fields)
    expect(rows).toHaveLength(SYNTHETIC_SEED_ROWS)
    expect(rows).toEqual(syntheticRowsOf(fields))
    expect(rows.map((row) => row['title'])).toEqual([
      'Sample title 1',
      'Sample title 2',
      'Sample title 3',
    ])
    expect(rows.map((row) => row['status'])).toEqual(['Open', 'In progress', 'Done'])
    expect(rows.map((row) => row['stage'])).toEqual(['Lead', 'Won', 'Lead'])
    expect(rows.map((row) => row['amount'])).toEqual([3, 6, 9])
    // A person cannot be typed honestly: the cell stays empty.
    expect(rows[0]).not.toHaveProperty('owner')
    expect(rows.map((row) => row['id'])).toEqual([1, 2, 3])
  })
})

describe('syntheticCellText', () => {
  test('prints a seeded value as a cell does', () => {
    expect(syntheticCellText('Open')).toBe('Open')
    expect(syntheticCellText(3)).toBe('3')
    expect(syntheticCellText(true)).toBe('Yes')
    expect(syntheticCellText(['a', 'b'])).toBe('a, b')
    expect(syntheticCellText(undefined)).toBe('')
    expect(syntheticCellText({ nested: true })).toBe('')
  })
})

describe('syntheticTitleOf', () => {
  test('titles a row by a field named like a title, else the first text field', () => {
    const named = [
      { name: 'status', type: 'single-line-text' },
      { name: 'name', type: 'single-line-text' },
    ]
    expect(syntheticTitleFieldOf(named)?.name).toBe('name')
    const unnamed = [
      { name: 'count', type: 'integer' },
      { name: 'summary', type: 'long-text' },
    ]
    expect(syntheticTitleFieldOf(unnamed)?.name).toBe('summary')
    expect(syntheticTitleFieldOf([])).toBeUndefined()
  })

  test("prints the row's title as its cell would", () => {
    const fields = [{ name: 'title', type: 'single-line-text' }]
    const [row] = syntheticRowsOf(fields)
    expect(syntheticTitleOf(fields, row ?? {})).toBe('Sample title 1')
    expect(syntheticTitleOf([], { id: 1 })).toBe('')
  })
})
