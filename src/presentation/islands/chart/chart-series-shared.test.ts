/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { aggregateStylingSeries } from './chart-series-shared'

describe('aggregateStylingSeries', () => {
  test('a declared series wins', () => {
    expect(aggregateStylingSeries([{ field: 'x', color: 'red' }], 'blue', 'area')).toEqual([
      { field: 'x', color: 'red' },
    ])
  })

  test('chartAggregate.color paints the one series', () => {
    expect(aggregateStylingSeries(undefined, 'blue', 'bar')).toEqual([{ field: '', color: 'blue' }])
  })

  test('an area with no colour is still drawn as one series', () => {
    expect(aggregateStylingSeries(undefined, undefined, 'area')).toEqual([{ field: '' }])
  })

  test('a bar with no colour has no styling series', () => {
    expect(aggregateStylingSeries(undefined, undefined, 'bar')).toBeUndefined()
  })
})
