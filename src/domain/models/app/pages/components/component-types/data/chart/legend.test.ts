/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { LegendPositionSchema, ChartLegendSchema } from './legend'

describe('LegendPositionSchema', () => {
  const decode = Schema.decodeUnknownSync(LegendPositionSchema)

  test('accepts valid positions', () => {
    expect(decode('top')).toBe('top')
    expect(decode('bottom')).toBe('bottom')
    expect(decode('left')).toBe('left')
    expect(decode('right')).toBe('right')
    expect(decode('none')).toBe('none')
  })

  test('rejects invalid position', () => {
    expect(() => decode('center')).toThrow()
  })
})

describe('ChartLegendSchema', () => {
  const decode = Schema.decodeUnknownSync(ChartLegendSchema)

  test('accepts empty legend', () => {
    expect(decode({})).toBeDefined()
  })

  test('accepts full legend config', () => {
    const result = decode({ position: 'bottom', visible: true })
    expect(result.position).toBe('bottom')
    expect(result.visible).toBe(true)
  })
})

describe('legend nameKey', () => {
  test('decodes a legend naming its entries from a field', () => {
    expect(Schema.decodeSync(ChartLegendSchema)({ nameKey: 'plan_name' })).toEqual({
      nameKey: 'plan_name',
    })
  })
})
