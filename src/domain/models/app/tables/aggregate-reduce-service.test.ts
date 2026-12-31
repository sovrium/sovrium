/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { reduceAggregate } from './aggregate-reduce-service'

describe('reduceAggregate', () => {
  const values = [1200, 800, 400]

  test('counts the values', () => {
    expect(reduceAggregate('count', values)).toBe(3)
  })

  test('sums, averages and picks the extremes', () => {
    expect(reduceAggregate('sum', values)).toBe(2400)
    expect(reduceAggregate('avg', values)).toBe(800)
    expect(reduceAggregate('min', values)).toBe(400)
    expect(reduceAggregate('max', values)).toBe(1200)
  })

  test('interpolates a percentile between the values around its rank', () => {
    expect(reduceAggregate('p50', values)).toBe(800)
    expect(reduceAggregate('p75', [1, 2, 3, 4])).toBe(3.25)
  })

  test('answers 0 over no values, a count included', () => {
    expect(reduceAggregate('sum', [])).toBe(0)
    expect(reduceAggregate('count', [])).toBe(0)
  })
})
