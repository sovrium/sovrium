/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { ImagerySchema } from './imagery'

const decode = (input: unknown) =>
  Schema.decodeUnknownSync(ImagerySchema)(input, { onExcessProperty: 'error' })

describe('ImagerySchema', () => {
  test('accepts all four sections together', () => {
    const imagery = {
      principles: ['Show the product working, never a metaphor for it.'],
      photography: ['No stock photography.', 'Natural light only.'],
      iconSet: 'Lucide',
      patterns: ['A single paper-grain texture at 4% opacity.'],
    }
    expect(decode(imagery)).toEqual(imagery)
  })

  test('accepts an icon rule alone — the commonest partial declaration', () => {
    expect(decode({ iconSet: 'Phosphor (regular weight)' })).toEqual({
      iconSet: 'Phosphor (regular weight)',
    })
  })

  test('accepts an empty declaration', () => {
    expect(decode({})).toEqual({})
  })

  test('keeps the four lists distinct — they answer four different questions', () => {
    const decoded = decode({
      principles: ['A register.'],
      photography: ['A rule.'],
      patterns: ['A texture.'],
    })
    expect(decoded.principles).toEqual(['A register.'])
    expect(decoded.photography).toEqual(['A rule.'])
    expect(decoded.patterns).toEqual(['A texture.'])
  })

  test('preserves rule order — a charter reads its rules in the order written', () => {
    const photography = ['No stock photography.', 'Natural light only.', 'Screenshots at 2x.']
    expect(decode({ photography }).photography).toEqual(photography)
  })

  describe('empty entries are refused wherever they can appear', () => {
    test.each([
      ['principles', { principles: ['Real.', ''] }],
      ['photography', { photography: [''] }],
      ['patterns', { patterns: ['Real.', '  '.trim()] }],
    ])('refuses a blank %s entry — it reaches the charter as an empty bullet', (_name, input) => {
      expect(() => decode(input)).toThrow()
    })

    test('refuses an empty iconSet, which names no set at all', () => {
      expect(() => decode({ iconSet: '' })).toThrow()
    })
  })

  test('iconSet is a single string, not a list — naming two sets is the drift it prevents', () => {
    expect(() => decode({ iconSet: ['Lucide', 'Heroicons'] })).toThrow()
  })

  /**
   * Guards the decision recorded in the module header: nothing in this key names
   * a FILE. A `patterns` entry is prose about a texture, and an asset path put
   * there would be a second, unrendered copy of an asset list that already lives
   * where the image is used. The schema cannot forbid a path-shaped STRING, but
   * it can refuse the field shape that would invite one.
   */
  test('carries no asset-reference field', () => {
    expect(Object.keys(ImagerySchema.fields).toSorted()).toEqual([
      'iconSet',
      'patterns',
      'photography',
      'principles',
    ])
  })

  test('refuses an unknown field rather than silently ignoring it', () => {
    expect(() => decode({ illustration: ['Line art.'] })).toThrow(/illustration/)
  })
})
