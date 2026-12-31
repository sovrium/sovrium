/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { fieldsOutOfBounds } from './import-bounds-service'

const columns = [
  { name: 'pieces', type: 'integer', min: 1, max: 10 },
  { name: 'weight', type: 'decimal' },
  { name: 'done', type: 'progress' },
  { name: 'stars', type: 'rating', max: 5 },
  { name: 'stage', type: 'status', options: [{ value: 'open' }, { value: 'closed' }] },
  { name: 'size', type: 'single-select', options: ['S', 'M'] },
]

describe('fieldsOutOfBounds', () => {
  test('tells a number under or over the bounds its field declares', () => {
    expect(fieldsOutOfBounds(columns, { pieces: '0', weight: '-4' })).toEqual(['pieces'])
    expect(fieldsOutOfBounds(columns, { pieces: 11 })).toEqual(['pieces'])
    expect(fieldsOutOfBounds(columns, { pieces: '10' })).toEqual([])
  })

  test('knows the bounds a progress and a rating have without declaring them', () => {
    expect(fieldsOutOfBounds(columns, { done: '101', stars: '0' })).toEqual(['done', 'stars'])
    expect(fieldsOutOfBounds(columns, { done: '100', stars: '1' })).toEqual([])
  })

  test('tells a choice its field does not offer, and nothing of an empty value', () => {
    expect(fieldsOutOfBounds(columns, { stage: 'lost', size: 'M' })).toEqual(['stage'])
    expect(fieldsOutOfBounds(columns, { stage: '', size: undefined, pieces: '' })).toEqual([])
  })
})
