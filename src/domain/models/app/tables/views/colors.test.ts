/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { MAX_VIEW_COLORS, ViewColorsSchema } from './colors'
import { ViewSchema } from './view'

const colors = (value: unknown) => Schema.decodeUnknownResult(ViewColorsSchema)(value)

const bigDeal = {
  when: { field: 'amount', operator: 'greaterThan', value: 10_000 },
  color: '#bbf7d0',
}

describe('ViewColorsSchema', () => {
  test('accepts a row rule, a cell rule and a scale', () => {
    expect(
      colors([
        bigDeal,
        {
          when: { field: 'status', operator: 'equals', value: 'late' },
          color: '#fecaca',
          target: 'due',
        },
        {
          target: 'amount',
          scale: { min: '#fee2e2', mid: '#fef9c3', max: '#bbf7d0', from: 0, to: 50_000 },
        },
      ])._tag
    ).toBe('Success')
  })

  test('accepts a rule whose condition is an and/or group', () => {
    expect(
      colors([
        {
          when: {
            and: [
              { field: 'stage', operator: 'equals', value: 'won' },
              {
                or: [
                  { field: 'amount', operator: 'greaterThan', value: 5000 },
                  { field: 'vip', operator: 'isTrue' },
                ],
              },
            ],
          },
          color: '#16a34a',
        },
      ])._tag
    ).toBe('Success')
  })

  test('refuses a colour that is not #rrggbb, on a rule and on a scale', () => {
    expect(colors([{ ...bigDeal, color: 'green' }])._tag).toBe('Failure')
    expect(colors([{ ...bigDeal, color: '#0f0' }])._tag).toBe('Failure')
    expect(colors([{ target: 'amount', scale: { min: '#fee2e2', max: 'red' } }])._tag).toBe(
      'Failure'
    )
  })

  test('refuses an unknown operator in a condition', () => {
    expect(
      colors([{ when: { field: 'amount', operator: 'biggerThan', value: 1 }, color: '#16a34a' }])
        ._tag
    ).toBe('Failure')
  })

  test('refuses a scale without both end colours', () => {
    expect(colors([{ target: 'amount', scale: { min: '#fee2e2' } }])._tag).toBe('Failure')
  })

  test(`refuses more than ${MAX_VIEW_COLORS} entries`, () => {
    expect(colors(Array.from({ length: MAX_VIEW_COLORS }, () => bigDeal))._tag).toBe('Success')
    expect(colors(Array.from({ length: MAX_VIEW_COLORS + 1 }, () => bigDeal))._tag).toBe('Failure')
  })

  test('is accepted on a view', () => {
    expect(
      Schema.decodeResult(ViewSchema)({
        id: 'open_deals',
        name: 'Open deals',
        colors: [bigDeal],
      })._tag
    ).toBe('Success')
  })
})
