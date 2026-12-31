/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { categoryConfig, paletteColor, resolveSeriesColor, seriesConfig } from './chart-config'

describe('resolveSeriesColor', () => {
  test('a hex wins, a theme role resolves to its variable, anything else takes the slot', () => {
    expect(resolveSeriesColor('#3b82f6', 2)).toBe('#3b82f6')
    expect(resolveSeriesColor('primary', 2)).toBe('var(--color-primary)')
    expect(resolveSeriesColor('primry', 2)).toBe('var(--chart-3)')
    expect(resolveSeriesColor(undefined, 0)).toBe('var(--chart-1)')
    expect(resolveSeriesColor({ light: '#1d4ed8', dark: 'primary' }, 0)).toBe(
      'light-dark(#1d4ed8, var(--color-primary))'
    )
  })

  test('a sixth series wraps to the first slot', () => {
    expect(paletteColor(5)).toBe('var(--chart-1)')
  })
})

describe('seriesConfig', () => {
  test('keys each series by position, never by its field', () => {
    expect(seriesConfig([{ field: 'primary' }, { field: 'b', label: 'B', color: '#000' }])).toEqual(
      {
        'series-0': { label: 'primary', color: 'var(--chart-1)' },
        'series-1': { label: 'B', color: '#000' },
      }
    )
  })
})

describe('categoryConfig', () => {
  test("a category keeps its own colour, else takes the fallback's", () => {
    expect(
      categoryConfig(
        [
          { key: 'a', color: 'red' },
          { key: 'b', label: 'Bee' },
        ],
        paletteColor
      )
    ).toEqual({
      'category-0': { label: 'a', color: 'red' },
      'category-1': { label: 'Bee', color: 'var(--chart-2)' },
    })
  })
})
