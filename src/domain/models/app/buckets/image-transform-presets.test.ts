/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  isValidPresetName,
  parsePresetEnv,
  resolvePresetTransform,
} from './image-transform-presets'
import type { PresetMap } from './image-transform-presets'

describe('isValidPresetName', () => {
  test('accepts plain alphanumeric names', () => {
    expect(isValidPresetName('thumbnail')).toBe(true)
    expect(isValidPresetName('thumb2x')).toBe(true)
  })

  test('accepts hyphenated names', () => {
    expect(isValidPresetName('hero-banner')).toBe(true)
    expect(isValidPresetName('a-b-c')).toBe(true)
  })

  test('rejects names with spaces or special characters', () => {
    expect(isValidPresetName('invalid name!')).toBe(false)
    expect(isValidPresetName('thumb_nail')).toBe(false)
    expect(isValidPresetName('thumb.nail')).toBe(false)
  })

  test('rejects empty, leading-hyphen, and trailing-hyphen names', () => {
    expect(isValidPresetName('')).toBe(false)
    expect(isValidPresetName('-thumb')).toBe(false)
    expect(isValidPresetName('thumb-')).toBe(false)
  })
})

describe('parsePresetEnv', () => {
  test('returns an empty map for an absent or blank env var', () => {
    const absent = parsePresetEnv(undefined)
    expect(absent.ok).toBe(true)
    if (absent.ok) expect(absent.presets.size).toBe(0)

    const blank = parsePresetEnv('   ')
    expect(blank.ok).toBe(true)
    if (blank.ok) expect(blank.presets.size).toBe(0)
  })

  test('parses a valid preset object', () => {
    const result = parsePresetEnv(
      '{"thumbnail":{"width":150,"height":150,"fit":"inside","quality":70}}'
    )
    expect(result.ok).toBe(true)
    if (result.ok) {
      const preset = result.presets.get('thumbnail')
      expect(preset).toEqual({ width: 150, height: 150, fit: 'inside', quality: 70 })
    }
  })

  // Unknown keys must not be dropped silently. A `crop` preset would boot and
  // quietly crop nothing. Naming the key makes it one startup failure, fixed
  // once.
  test.each(['crop', 'bogus'])('rejects the unknown preset key %s', (key) => {
    const result = parsePresetEnv(`{"t":{"width":100,"${key}":"x"}}`)
    expect(result.ok).toBe(false)
    if (!result.ok) {
      expect(result.error).toContain(key)
      expect(result.error).toContain('t')
    }
  })

  test('drops a wrongly-typed value on a KNOWN key', () => {
    const result = parsePresetEnv('{"t":{"width":"big","height":64}}')
    expect(result.ok).toBe(true)
    if (result.ok) expect(result.presets.get('t')).toEqual({ height: 64 })
  })

  test('rejects malformed JSON', () => {
    const result = parsePresetEnv('{not json')
    expect(result.ok).toBe(false)
    if (!result.ok) expect(result.error).toContain('not valid JSON')
  })

  test('rejects a non-object JSON value', () => {
    expect(parsePresetEnv('[1,2,3]').ok).toBe(false)
    expect(parsePresetEnv('"thumbnail"').ok).toBe(false)
    expect(parsePresetEnv('null').ok).toBe(false)
  })

  test('rejects an invalid preset name', () => {
    const result = parsePresetEnv('{"invalid name!":{"width":100}}')
    expect(result.ok).toBe(false)
    if (!result.ok) expect(result.error).toContain('invalid name!')
  })

  test('tolerates a non-object preset value as an empty config', () => {
    const result = parsePresetEnv('{"thumbnail":42}')
    expect(result.ok).toBe(true)
    if (result.ok) expect(result.presets.get('thumbnail')).toEqual({})
  })
})

describe('resolvePresetTransform', () => {
  const presets: PresetMap = new Map([['thumbnail', { width: 150, height: 150, fit: 'inside' }]])

  test('parses explicit query params when no preset is requested', () => {
    const result = resolvePresetTransform({ width: '200' }, presets)
    expect(result.ok).toBe(true)
    if (result.ok) expect(result.params.width).toBe(200)
  })

  test('applies a known preset', () => {
    const result = resolvePresetTransform({ preset: 'thumbnail' }, presets)
    expect(result.ok).toBe(true)
    if (result.ok) {
      expect(result.params.width).toBe(150)
      expect(result.params.height).toBe(150)
      expect(result.params.fit).toBe('inside')
    }
  })

  test('lets explicit query params override preset values', () => {
    const result = resolvePresetTransform({ preset: 'thumbnail', width: '300' }, presets)
    expect(result.ok).toBe(true)
    if (result.ok) {
      expect(result.params.width).toBe(300)
      expect(result.params.height).toBe(150)
    }
  })

  test('rejects an unknown preset name', () => {
    const result = resolvePresetTransform({ preset: 'nope' }, presets)
    expect(result.ok).toBe(false)
    if (!result.ok) expect(result.error).toContain('Unknown transform preset')
  })

  test('rejects a preset request when no presets are configured', () => {
    const result = resolvePresetTransform({ preset: 'thumbnail' }, new Map())
    expect(result.ok).toBe(false)
    if (!result.ok) expect(result.error).toContain('No transform presets')
  })

  test('treats an empty preset value as absent', () => {
    const result = resolvePresetTransform({ preset: '' }, presets)
    expect(result.ok).toBe(true)
  })
})
