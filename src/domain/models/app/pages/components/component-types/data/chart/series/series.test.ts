/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { ChartSeriesSchema } from '.'

describe('ChartSeriesSchema', () => {
  const decode = Schema.decodeUnknownSync(ChartSeriesSchema)

  test('accepts minimal series', () => {
    const result = decode({ field: 'revenue' })
    expect(result.field).toBe('revenue')
  })

  test('accepts full series config', () => {
    const result = decode({
      field: 'onlineRevenue',
      label: 'Online',
      color: '#3b82f6',
      stack: 'revenue',
      fillOpacity: 0.3,
    })
    expect(result.field).toBe('onlineRevenue')
    expect(result.label).toBe('Online')
  })

  test('rejects fillOpacity > 1', () => {
    expect(() => decode({ field: 'x', fillOpacity: 1.5 })).toThrow()
  })

  test('rejects fillOpacity < 0', () => {
    expect(() => decode({ field: 'x', fillOpacity: -0.1 })).toThrow()
  })
})

describe('series icon and colour per scheme', () => {
  test('decodes an icon and a light/dark colour pair', () => {
    const series = { field: 'organic', icon: 'leaf', color: { light: '#1d4ed8', dark: '#93c5fd' } }
    expect(Schema.decodeSync(ChartSeriesSchema)(series)).toEqual(series)
  })

  test('refuses a colour pair missing one scheme', () => {
    expect(() =>
      Schema.decodeUnknownSync(ChartSeriesSchema)({ field: 'a', color: { light: '#000' } })
    ).toThrow()
  })
})
