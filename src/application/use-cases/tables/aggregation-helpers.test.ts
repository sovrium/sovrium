/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { emptyAggregations } from './aggregation-helpers'

describe('emptyAggregations', () => {
  test('answers a zero count and a null figure per named field', () => {
    expect(emptyAggregations({ count: true, sum: ['amount'], max: ['due', 'amount'] })).toEqual({
      count: '0',
      sum: { amount: null },
      max: { due: null, amount: null },
    })
  })

  test('answers percentiles per field', () => {
    expect(emptyAggregations({ p95: ['ms'] })).toEqual({ p95: { ms: null } })
  })

  test('flattens the shortcut form over one field', () => {
    expect(emptyAggregations({ count: true, sum: ['amount'], shortcut: true })).toEqual({
      count: 0,
      sum: null,
    })
  })

  test('answers nothing for an aggregate that names nothing', () => {
    expect(emptyAggregations({})).toEqual({})
  })
})
