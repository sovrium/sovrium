/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, it } from 'bun:test'
import { contrastRatio } from './color-contrast'
import { deriveOptionChipColors, isHexColor } from './option-chip-color'

/** Five hues a stock template might declare on its options, plus the two extremes. */
const DECLARED = ['#6B7280', '#2563EB', '#F59E0B', '#16A34A', '#DC2626', '#FDE68A', '#1E3A8A']

describe('deriveOptionChipColors', () => {
  it('renders the declared hex as the fill, verbatim — never clamped', () => {
    expect(deriveOptionChipColors('#FDE68A')?.fill).toBe('#FDE68A')
    expect(deriveOptionChipColors('#1E3A8A')?.fill).toBe('#1E3A8A')
  })

  it('derives a dark foreground for a pale fill and a light one for a dark fill', () => {
    expect(deriveOptionChipColors('#FDE68A')?.foreground).toBe('#000000')
    expect(deriveOptionChipColors('#1E3A8A')?.foreground).toBe('#ffffff')
  })

  it('meets WCAG AA (4.5:1) against every declared fill', () => {
    for (const hex of DECLARED) {
      const derived = deriveOptionChipColors(hex)
      expect(derived).toBeDefined()
      expect(contrastRatio(hex, derived!.foreground)!).toBeGreaterThanOrEqual(4.5)
    }
  })

  it('never drops below the proven 4.58:1 floor, swept across the whole grey ramp', () => {
    // The crossover between black and white sits inside this sweep, which is
    // where a softer near-black would fail. Greys are the worst case: every
    // chromatic hue of the same luminance has the same contrast.
    for (let level = 0; level <= 255; level += 1) {
      const hex = `#${level.toString(16).padStart(2, '0').repeat(3)}`
      const derived = deriveOptionChipColors(hex)
      expect(contrastRatio(hex, derived!.foreground)!).toBeGreaterThanOrEqual(4.58)
    }
  })

  it('gives a coloured row an ink that reads at 4.5:1 on each stage colour and a dark custom hex', () => {
    // The six stage colours a CRM template fills its rows with, then a dark
    // custom one: every glyph on a filled row takes this foreground.
    const ROW_FILLS = {
      '#e0f2fe': '#000000',
      '#ede9fe': '#000000',
      '#fef3c7': '#000000',
      '#ffedd5': '#000000',
      '#dcfce7': '#000000',
      '#fee2e2': '#000000',
      '#1e3a8a': '#ffffff',
    } as const
    for (const [fill, ink] of Object.entries(ROW_FILLS)) {
      const derived = deriveOptionChipColors(fill)
      expect(derived?.foreground).toBe(ink)
      expect(contrastRatio(fill, derived!.foreground)!).toBeGreaterThanOrEqual(4.5)
    }
  })

  it('derives a border that is always distinct from the fill', () => {
    for (const hex of [...DECLARED, '#000000', '#ffffff']) {
      const derived = deriveOptionChipColors(hex)
      expect(derived!.border).not.toBe(derived!.fill.toLowerCase())
      expect(derived!.border).not.toBe(derived!.fill)
    }
  })

  it('darkens a pale fill and lightens a dark one, so the chip is delimited on either surface', () => {
    // Pale yellow → a darker edge; dark navy → a lighter edge.
    expect(deriveOptionChipColors('#FDE68A')?.border).toBe('#b6a663')
    expect(deriveOptionChipColors('#1E3A8A')?.border).toBe('#5d71ab')
  })

  it('rejects anything that is not a six-digit hex, rather than guessing a colour', () => {
    expect(deriveOptionChipColors('red')).toBeUndefined()
    expect(deriveOptionChipColors('#FFF')).toBeUndefined()
    expect(deriveOptionChipColors('#FDE68A80')).toBeUndefined()
    expect(deriveOptionChipColors('')).toBeUndefined()
  })
})

describe('isHexColor', () => {
  it('accepts the six-digit form the schema validates, in either case', () => {
    expect(isHexColor('#FDE68A')).toBe(true)
    expect(isHexColor('#fde68a')).toBe(true)
  })

  it('rejects everything the derivation would refuse to pair', () => {
    // Shorthand and alpha are both outside the grammar: a foreground cannot be
    // derived against a fill that composites with an unknown surface.
    expect(isHexColor('#FFF')).toBe(false)
    expect(isHexColor('#FDE68A80')).toBe(false)
    expect(isHexColor('rebeccapurple')).toBe(false)
    expect(isHexColor('FDE68A')).toBe(false)
    expect(isHexColor('')).toBe(false)
  })

  it('agrees with deriveOptionChipColors on what is paintable', () => {
    for (const hex of [...DECLARED, '#FFF', 'nope', '']) {
      expect(isHexColor(hex)).toBe(deriveOptionChipColors(hex) !== undefined)
    }
  })
})
