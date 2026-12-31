/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { decodeSafe } from '@/domain/kernel/config-parsing/decode'
import { SOVRIUM_EXTENSION_KEY } from './design-system-extension'
import {
  dtcgColorAliasTokenSchema,
  dtcgColorTokenSchema,
  dtcgDimensionTokenSchema,
  dtcgDurationTokenSchema,
  dtcgFontFamilyTokenSchema,
  dtcgTypographyTokenSchema,
} from './design-system-tokens'

describe('DTCG token value shapes', () => {
  test('a colour token carries an OBJECT value, not a hex string', () => {
    // The single most consequential detail in this contract, and the one a
    // from-memory implementation gets wrong: DTCG 2025.10 replaced the bare
    // `"#6b7f5e"` string with a `{colorSpace, components}` object.
    expect(
      decodeSafe(dtcgColorTokenSchema)({
        $type: 'color',
        $value: { colorSpace: 'srgb', components: [0.42, 0.498, 0.369], hex: '#6b7f5e' },
      }).success
    ).toBe(true)

    expect(decodeSafe(dtcgColorTokenSchema)({ $type: 'color', $value: '#6b7f5e' }).success).toBe(
      false
    )
  })

  test('a colour token may omit the hex hint but never the required pair', () => {
    expect(
      decodeSafe(dtcgColorTokenSchema)({
        $type: 'color',
        $value: { colorSpace: 'oklch', components: [0.62, 0.05, 132] },
      }).success
    ).toBe(true)

    expect(
      decodeSafe(dtcgColorTokenSchema)({ $type: 'color', $value: { hex: '#6b7f5e' } }).success
    ).toBe(false)
  })

  test('a dimension value is a number plus px or rem — never a raw CSS string', () => {
    expect(
      decodeSafe(dtcgDimensionTokenSchema)({
        $type: 'dimension',
        $value: { value: 4, unit: 'rem' },
      }).success
    ).toBe(true)

    // `'4rem'`, `'2vw'` and `'clamp(...)'` all fail here BY DESIGN. A value
    // with no faithful DTCG form belongs in `$extensions.unmappable`, not bent
    // into a malformed dimension a conformant tool would act on.
    expect(
      decodeSafe(dtcgDimensionTokenSchema)({ $type: 'dimension', $value: '4rem' }).success
    ).toBe(false)
    expect(
      decodeSafe(dtcgDimensionTokenSchema)({ $type: 'dimension', $value: { value: 2, unit: 'vw' } })
        .success
    ).toBe(false)
  })

  test('a duration value permits only ms and s', () => {
    expect(
      decodeSafe(dtcgDurationTokenSchema)({ $type: 'duration', $value: { value: 100, unit: 'ms' } })
        .success
    ).toBe(true)
    expect(
      decodeSafe(dtcgDurationTokenSchema)({ $type: 'duration', $value: { value: 100, unit: 'x' } })
        .success
    ).toBe(false)
  })

  test('a merged-ladder token may say who chose it, and says nothing else there', () => {
    const step = (extension: unknown) =>
      decodeSafe(dtcgDimensionTokenSchema)({
        $type: 'dimension',
        $value: { value: 4, unit: 'px' },
        $extensions: extension,
      }).success

    expect(step({ [SOVRIUM_EXTENSION_KEY]: { provenance: 'inherited' } })).toBe(true)
    expect(step({ [SOVRIUM_EXTENSION_KEY]: { provenance: 'declared' } })).toBe(true)
    expect(step({ [SOVRIUM_EXTENSION_KEY]: { provenance: 'default' } })).toBe(false)
    expect(step({ [SOVRIUM_EXTENSION_KEY]: { provenance: 'declared', note: 'x' } })).toBe(false)
    expect(
      decodeSafe(dtcgDurationTokenSchema)({
        $type: 'duration',
        $value: { value: 180, unit: 'ms' },
        $extensions: { [SOVRIUM_EXTENSION_KEY]: { provenance: 'inherited' } },
      }).success
    ).toBe(true)
    // A document from a build that reports no provenance still decodes.
    expect(
      decodeSafe(dtcgDimensionTokenSchema)({ $type: 'dimension', $value: { value: 4, unit: 'px' } })
        .success
    ).toBe(true)
  })

  test('a fontFamily value is a single name OR an ordered stack', () => {
    expect(
      decodeSafe(dtcgFontFamilyTokenSchema)({ $type: 'fontFamily', $value: 'Inter' }).success
    ).toBe(true)
    expect(
      decodeSafe(dtcgFontFamilyTokenSchema)({
        $type: 'fontFamily',
        $value: ['Inter', 'system-ui', 'sans-serif'],
      }).success
    ).toBe(true)
  })

  test('every token type rejects an unknown sibling key', () => {
    // `.strict()` is the confidentiality bound in miniature: an implementer
    // cannot smuggle an extra field into the payload.
    expect(
      decodeSafe(dtcgColorTokenSchema)({
        $type: 'color',
        $value: { colorSpace: 'srgb', components: [1, 0, 0] },
        $secret: 'leaked',
      }).success
    ).toBe(false)
  })
})

const step = (value: Record<string, unknown>) =>
  decodeSafe(dtcgTypographyTokenSchema)({ $type: 'typography', $value: value })

describe('dtcgTypographyTokenSchema — the type-scale composite', () => {
  test('accepts a fully specified step', () => {
    expect(
      step({
        fontFamily: ['Bely Display', 'Georgia', 'serif'],
        fontSize: { value: 3, unit: 'rem' },
        fontWeight: 700,
        letterSpacing: { value: -0.5, unit: 'px' },
        lineHeight: 1.1,
      }).success
    ).toBe(true)
  })

  test('accepts a step carrying nothing but a size — the rest inherit', () => {
    expect(step({ fontSize: { value: 1, unit: 'rem' } }).success).toBe(true)
  })

  test('requires `fontSize` — a composite with no size is a malformed token', () => {
    expect(step({ lineHeight: 1.5 }).success).toBe(false)
  })

  /**
   * THE MEMBER MOST LIKELY TO BE GOT WRONG. DTCG types `lineHeight` as a
   * NUMBER, not a dimension: a unitless ratio, per the published draft.
   */
  test('types `lineHeight` as a number, never a dimension', () => {
    expect(step({ fontSize: { value: 1, unit: 'rem' }, lineHeight: 1.5 }).success).toBe(true)
    expect(
      step({ fontSize: { value: 1, unit: 'rem' }, lineHeight: { value: 24, unit: 'px' } }).success
    ).toBe(false)
  })

  test('types `letterSpacing` as a dimension, never a raw CSS string', () => {
    expect(
      step({ fontSize: { value: 1, unit: 'rem' }, letterSpacing: { value: -0.5, unit: 'px' } })
        .success
    ).toBe(true)
    expect(step({ fontSize: { value: 1, unit: 'rem' }, letterSpacing: '-0.02em' }).success).toBe(
      false
    )
  })

  test('holds `fontWeight` to DTCG’s 1–1000 range', () => {
    expect(step({ fontSize: { value: 1, unit: 'rem' }, fontWeight: 700 }).success).toBe(true)
    expect(step({ fontSize: { value: 1, unit: 'rem' }, fontWeight: 1200 }).success).toBe(false)
  })

  test('refuses an invented member — `.strict()` is part of the bound, not tidiness', () => {
    expect(step({ fontSize: { value: 1, unit: 'rem' }, fontStyle: 'italic' }).success).toBe(false)
  })
})

describe('dtcgColorAliasTokenSchema', () => {
  test('accepts an alias of a colour token', () => {
    expect(
      decodeSafe(dtcgColorAliasTokenSchema)({ $type: 'color', $value: '{color.clay}' }).success
    ).toBe(true)
  })

  test('rejects a literal colour or an alias outside the colour group', () => {
    expect(
      decodeSafe(dtcgColorAliasTokenSchema)({ $type: 'color', $value: '#9a3b1f' }).success
    ).toBe(false)
    expect(
      decodeSafe(dtcgColorAliasTokenSchema)({ $type: 'color', $value: '{spacing.section}' }).success
    ).toBe(false)
  })
})
