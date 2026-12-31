/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { conditionKey } from '@/domain/models/app/pages/shared-filter-condition-service'
import { narrowByPublishedConditions } from './published-conditions'

const rows = [
  { key: 'A', isSet: true, required: true, amount: 5 },
  { key: 'B', isSet: false, required: true, amount: 15 },
  { key: 'C', isSet: false, required: false, amount: 25 },
]

const keys = (bag: Record<string, string>) =>
  narrowByPublishedConditions(rows, bag).map((row) => row['key'])

describe('narrowByPublishedConditions', () => {
  test('returns the same rows when the bag holds no condition', () => {
    expect(narrowByPublishedConditions(rows, { q: 'x' })).toBe(rows)
  })

  test('reads a published boolean string against a boolean cell, ANDing conditions', () => {
    expect(keys({ [conditionKey('eq', 'isSet')]: 'false' })).toEqual(['B', 'C'])
    expect(
      keys({ [conditionKey('eq', 'isSet')]: 'false', [conditionKey('eq', 'required')]: 'true' })
    ).toEqual(['B'])
  })

  test('a withdrawn condition narrows nothing', () => {
    expect(keys({ [conditionKey('eq', 'isSet')]: '' })).toEqual(['A', 'B', 'C'])
  })

  test('applies list and range operators', () => {
    expect(keys({ [conditionKey('in', 'key')]: 'A,C' })).toEqual(['A', 'C'])
    expect(keys({ [conditionKey('between', 'amount')]: '10,20' })).toEqual(['B'])
  })
})
