/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  formatColorValue,
  parseColorValue,
  parseCubicBezierValue,
  parseDimensionValue,
  parseDurationValue,
} from './token-value-dtcg-service'

describe('parseColorValue', () => {
  test('keeps a six-digit hex VERBATIM in `hex` — the round-trip fidelity contract', () => {
    // If the export ever re-serializes the operator's value, an agent reading
    // the document builds against a colour the app does not actually paint.
    const parsed = parseColorValue('#6b7f5e')

    expect(parsed?.hex).toBe('#6b7f5e')
    expect(parsed?.colorSpace).toBe('srgb')
    expect(parsed?.components).toEqual([0.419_608, 0.498_039, 0.368_627])
  })

  test('does not normalize the case of an authored hex', () => {
    expect(parseColorValue('#6B7F5E')?.hex).toBe('#6B7F5E')
  })

  test('expands a three-digit shorthand into the six-digit form', () => {
    expect(parseColorValue('#abc')?.hex).toBe('#aabbcc')
  })

  test('reads the alpha byte of an eight-digit hex, keeping `hex` to the colour', () => {
    const parsed = parseColorValue('#6b7f5e80')

    expect(parsed?.hex).toBe('#6b7f5e')
    expect(parsed?.alpha).toBeCloseTo(0.501_961, 5)
  })

  test('rescales `rgb()` channels from CSS 0-255 to the DTCG 0-1 range', () => {
    const parsed = parseColorValue('rgb(107, 127, 94)')

    expect(parsed?.colorSpace).toBe('srgb')
    expect(parsed?.components).toEqual([0.419_608, 0.498_039, 0.368_627])
    // Derived, because DTCG's `hex` is a serialization hint rather than a
    // record of what the author typed.
    expect(parsed?.hex).toBe('#6b7f5e')
  })

  test('reads the fourth comma channel of `rgba()` as alpha', () => {
    expect(parseColorValue('rgba(0, 0, 0, 0.5)')?.alpha).toBe(0.5)
  })

  test('carries `oklch()` components through untouched', () => {
    const parsed = parseColorValue('oklch(0.985 0 0)')

    expect(parsed?.colorSpace).toBe('oklch')
    expect(parsed?.components).toEqual([0.985, 0, 0])
    expect(parsed?.hex).toBeUndefined()
  })

  test('reads an oklch lightness PERCENTAGE relative to 1, not to 100', () => {
    expect(parseColorValue('oklch(50% 0.1 250)')?.components).toEqual([0.5, 0.1, 250])
  })

  test('keeps `hsl()` percentages as authored — DTCG hsl is 0-360 / 0-100 / 0-100', () => {
    expect(parseColorValue('hsl(90 20% 43%)')?.components).toEqual([90, 20, 43])
  })

  // CSS Color 4 gives each channel its own percentage reference range, and
  // DTCG 2025.10 carries the resolved number, so a percentage must be read at
  // the range of the channel it sits in, not at a blanket 100.
  test.each([
    ['oklch(50% 40% 250)', 'oklch', [0.5, 0.16, 250], 'C: 100% = 0.4'],
    ['oklch(0.5 0.16 250)', 'oklch', [0.5, 0.16, 250], 'bare-number control'],
    ['oklab(50% 40% -40%)', 'oklab', [0.5, 0.16, -0.16], 'a/b: 100% = 0.4'],
    ['oklab(0.5 0.16 -0.16)', 'oklab', [0.5, 0.16, -0.16], 'bare-number control'],
    ['lch(50% 40% 250)', 'lch', [50, 60, 250], 'L: 100% = 100, C: 100% = 150'],
    ['lch(50 60 250)', 'lch', [50, 60, 250], 'bare-number control'],
    ['lab(50% 40% -40%)', 'lab', [50, 50, -50], 'L: 100% = 100, a/b: 100% = 125'],
    ['lab(50 50 -50)', 'lab', [50, 50, -50], 'bare-number control'],
    ['hwb(90 20% 30%)', 'hwb', [90, 20, 30], 'W/B: 100% = 100'],
  ])('reads %s at its channel reference range (%s %j, %s)', (value, space, components) => {
    const parsed = parseColorValue(value)

    expect(parsed?.colorSpace).toBe(space)
    expect(parsed?.components).toEqual(components)
  })

  test.each(['hsl(50% 20% 43%)', 'oklch(0.5 0.1 50%)', 'lch(50 60 50%)', 'hwb(50% 20% 30%)'])(
    'refuses a percentage hue in %s — CSS has no percentage form for a hue',
    (value) => {
      expect(parseColorValue(value)).toBeUndefined()
    }
  )

  test('reads the slash alpha form', () => {
    expect(parseColorValue('oklch(0.5 0.1 250 / 0.25)')?.alpha).toBe(0.25)
  })

  test.each([
    ['rebeccapurple', 'a named colour has no component form'],
    ['color-mix(in srgb, red, blue)', 'a mix function is not a colour value'],
    ['var(--brand)', 'a variable reference resolves nowhere at export time'],
    ['#12345', 'a five-digit hex is not a hex colour'],
    ['oklch(0.5 0.1)', 'a two-component oklch is incomplete'],
  ])('refuses %s rather than guessing (%s)', (value) => {
    // The refusal is the feature: an approximated colour is a lie a conformant
    // consumer acts on. The caller records these as unmappable instead.
    expect(parseColorValue(value)).toBeUndefined()
  })
})

describe('parseDimensionValue', () => {
  test.each([
    ['4rem', 4, 'rem'],
    ['16px', 16, 'px'],
    ['0.5rem', 0.5, 'rem'],
    ['-2px', -2, 'px'],
  ])('reads %s as a DTCG dimension', (raw, value, unit) => {
    expect(parseDimensionValue(raw)).toEqual({ value, unit: unit as 'px' | 'rem' })
  })

  test('accepts the unitless zero CSS allows, which is unambiguous', () => {
    expect(parseDimensionValue('0')).toEqual({ value: 0, unit: 'px' })
  })

  test.each([['clamp(1rem, 2vw, 3rem)'], ['calc(100% - 2rem)'], ['2em'], ['50%'], ['3vw'], ['12']])(
    'refuses %s — DTCG has only px and rem',
    (raw) => {
      expect(parseDimensionValue(raw)).toBeUndefined()
    }
  )
})

describe('parseDurationValue', () => {
  test.each([
    ['200ms', 200, 'ms'],
    ['0.3s', 0.3, 's'],
  ])('reads %s as a DTCG duration', (raw, value, unit) => {
    expect(parseDurationValue(raw)).toEqual({ value, unit: unit as 'ms' | 's' })
  })

  test.each([['2min'], ['ease-in'], ['200']])('refuses %s', (raw) => {
    expect(parseDurationValue(raw)).toBeUndefined()
  })
})

describe('formatColorValue', () => {
  test('prefers the hex an operator recognises from their own config', () => {
    expect(formatColorValue({ colorSpace: 'srgb', components: [0, 0, 0], hex: '#6b7f5e' })).toBe(
      '#6b7f5e'
    )
  })

  test('falls back to the functional form rather than inventing a hex', () => {
    expect(formatColorValue({ colorSpace: 'oklch', components: [0.985, 0, 0] })).toBe(
      'oklch(0.985 0 0)'
    )
  })

  test('carries alpha through in the slash form', () => {
    expect(
      formatColorValue({ colorSpace: 'oklch', components: [0.5, 0.1, 250], alpha: 0.25 })
    ).toBe('oklch(0.5 0.1 250 / 0.25)')
  })
})

describe('parseCubicBezierValue', () => {
  test('reads the four control-point ratios in DTCG order', () => {
    expect(parseCubicBezierValue('cubic-bezier(0.4, 0, 0.2, 1)')).toEqual([0.4, 0, 0.2, 1])
  })

  test('accepts the whitespace and casing a real stylesheet carries', () => {
    expect(parseCubicBezierValue('  CUBIC-BEZIER(0.2,0,0,1)  ')).toEqual([0.2, 0, 0, 1])
  })

  test('keeps an overshoot rather than clamping it', () => {
    // `emphasized` is a curve the platform actually ships, and its y peaks
    // above 1. Clamping would silently rewrite a real easing into a different
    // one, which is the class of lie this whole module refuses.
    expect(parseCubicBezierValue('cubic-bezier(0.3, 0, 0.1, 1.1)')).toEqual([0.3, 0, 0.1, 1.1])
  })

  test('refuses a CSS keyword rather than translating it', () => {
    // `ease-in-out` HAS a bezier equivalent in the CSS spec, and substituting it
    // would be an interpretation rather than a projection. The caller files the
    // raw text under `unmappable`, where its author can still find it.
    expect(parseCubicBezierValue('ease-in-out')).toBeUndefined()
    expect(parseCubicBezierValue('linear')).toBeUndefined()
  })

  test('refuses a stepped timing function', () => {
    expect(parseCubicBezierValue('steps(4, end)')).toBeUndefined()
  })

  test('refuses an x ordinate outside 0..1, which is not a timing function', () => {
    // The browser rejects the declaration outright, so accepting it here would
    // publish a curve that never ran.
    expect(parseCubicBezierValue('cubic-bezier(1.5, 0, 0.2, 1)')).toBeUndefined()
    expect(parseCubicBezierValue('cubic-bezier(0.4, 0, -0.2, 1)')).toBeUndefined()
  })

  test('refuses the wrong arity and a non-numeric ordinate', () => {
    expect(parseCubicBezierValue('cubic-bezier(0.4, 0, 0.2)')).toBeUndefined()
    expect(parseCubicBezierValue('cubic-bezier(0.4, 0, 0.2, 1, 1)')).toBeUndefined()
    expect(parseCubicBezierValue('cubic-bezier(0.4, 0, 0.2, none)')).toBeUndefined()
  })
})
