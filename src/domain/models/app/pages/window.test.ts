/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import {
  PAGE_WINDOW_DEFAULT_PARAM,
  PAGE_WINDOW_PRESET_ID,
  PageWindowGranularitySchema,
  PageWindowPresetSchema,
  PageWindowSchema,
} from './window'

describe('PageWindowPresetSchema', () => {
  test('decodes the minimal preset — an id and nothing else', () => {
    const preset = Schema.decodeSync(PageWindowPresetSchema)({ id: '7d' })
    expect(preset.id).toBe('7d')
    expect(preset.granularity).toBeUndefined()
    expect(preset.label).toBeUndefined()
  })

  test('decodes a preset overriding both derivations', () => {
    const preset = Schema.decodeSync(PageWindowPresetSchema)({
      id: '24h',
      granularity: 'hour',
      label: 'last 24 hours',
    })
    expect(preset.granularity).toBe('hour')
    expect(preset.label).toBe('last 24 hours')
  })

  test('rejects an empty id — a window with no span', () => {
    expect(() => Schema.decodeSync(PageWindowPresetSchema)({ id: '' })).toThrow()
  })

  test('rejects a granularity outside the analytics readers own vocabulary', () => {
    expect(() =>
      Schema.decodeUnknownSync(PageWindowPresetSchema)({ id: '7d', granularity: 'fortnight' })
    ).toThrow()
  })

  test('accepts every granularity the analytics readers accept', () => {
    for (const granularity of ['hour', 'day', 'week', 'month'] as const) {
      expect(Schema.decodeSync(PageWindowGranularitySchema)(granularity)).toBe(granularity)
    }
  })
})

describe('PAGE_WINDOW_PRESET_ID', () => {
  test('accepts a positive integer followed by h, d or w', () => {
    for (const id of ['1h', '24h', '7d', '30d', '2w', '90d']) {
      expect(PAGE_WINDOW_PRESET_ID.test(id)).toBe(true)
    }
  })

  test('refuses months and years — neither has a fixed length', () => {
    expect(PAGE_WINDOW_PRESET_ID.test('1m')).toBe(false)
    expect(PAGE_WINDOW_PRESET_ID.test('1y')).toBe(false)
  })

  test('refuses a leading zero, a bare number, a bare unit and a zero span', () => {
    for (const id of ['07d', '7', 'd', '0d', '-7d', '7 d', 'all']) {
      expect(PAGE_WINDOW_PRESET_ID.test(id)).toBe(false)
    }
  })
})

describe('PageWindowSchema', () => {
  test('decodes a window whose param falls back to the default key', () => {
    const window = Schema.decodeSync(PageWindowSchema)({
      default: '7d',
      presets: [{ id: '24h' }, { id: '7d' }, { id: '30d' }],
    })
    expect(window.param).toBeUndefined()
    expect(PAGE_WINDOW_DEFAULT_PARAM).toBe('period')
    expect(window.presets).toHaveLength(3)
  })

  test('decodes a window declaring its own URL key', () => {
    const window = Schema.decodeSync(PageWindowSchema)({
      param: 'range',
      default: '30d',
      presets: [{ id: '30d' }],
    })
    expect(window.param).toBe('range')
  })

  test('rejects a window with no presets — nothing would be selectable', () => {
    expect(() => Schema.decodeSync(PageWindowSchema)({ default: '7d', presets: [] })).toThrow()
  })

  test('rejects a window with no default — an absent parameter would select nothing', () => {
    expect(() => Schema.decodeUnknownSync(PageWindowSchema)({ presets: [{ id: '7d' }] })).toThrow()
  })

  test('a bad preset id decodes here and is refused by the page rule instead', () => {
    // The grammar is enforced by `collectPageBindingViolations`, not by a check
    // on this node — wrapping the struct would re-key the published property
    // universe. This test pins that split so nobody "fixes" it in one place and
    // leaves the other reporting nothing.
    const window = Schema.decodeSync(PageWindowSchema)({
      default: 'all',
      presets: [{ id: 'all' }],
    })
    expect(window.presets[0]?.id).toBe('all')
    expect(PAGE_WINDOW_PRESET_ID.test('all')).toBe(false)
  })
})
