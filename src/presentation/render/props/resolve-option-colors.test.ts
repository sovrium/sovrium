/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { chartSeriesOf, resolveRecordViewOptionColors } from './resolve-option-colors'
import type { Tables } from '@/domain/models/app/tables'

const table = (options: readonly unknown[]): Tables[number] =>
  ({
    id: 1,
    name: 'deliveries',
    fields: [{ id: 1, name: 'stage', type: 'status', options }],
  }) as unknown as Tables[number]

const SERIES = ['#111111', '#222222', '#333333', '#444444', '#555555'] as const

describe('chartSeriesOf', () => {
  test('reads the design chart slots, the default series for a missing one', () => {
    const series = chartSeriesOf({ 'chart-2': '#1d4ed8' })
    expect(series).toHaveLength(5)
    expect(series[1]).toBe('#1D4ED8')
    expect(series[0]).toBe('#d4d4d4')
  })

  test('falls back on the default series when there is no design', () => {
    expect(chartSeriesOf(undefined)).toEqual([
      '#d4d4d4',
      '#737373',
      '#525252',
      '#404040',
      '#262626',
    ])
  })
})

describe('resolveRecordViewOptionColors', () => {
  test('an uncoloured option takes the chart colour of its place, a declared one its own', () => {
    const colors = resolveRecordViewOptionColors(
      table([{ value: 'queued' }, 'packed', { value: 'shipped', color: '#0F766E' }]),
      'stage',
      SERIES
    )
    expect(colors).toEqual({ queued: '#111111', packed: '#222222', shipped: '#0F766E' })
  })

  test('the series wraps after its fifth colour', () => {
    const colors = resolveRecordViewOptionColors(
      table(['a', 'b', 'c', 'd', 'e', 'f']),
      'stage',
      SERIES
    )
    expect(colors?.['f']).toBe('#111111')
  })

  test('no field, or a field without options, resolves nothing', () => {
    expect(resolveRecordViewOptionColors(table([]), undefined, SERIES)).toBeUndefined()
    expect(resolveRecordViewOptionColors(table([]), 'stage', SERIES)).toBeUndefined()
    expect(resolveRecordViewOptionColors(table(['a']), 'missing', SERIES)).toBeUndefined()
  })
})
