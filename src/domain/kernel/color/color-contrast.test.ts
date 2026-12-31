/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  alphaOf,
  contrastRatio,
  formatContrast,
  measureContrast,
  oklchOf,
  overlayColor,
  srgbHex,
} from './color-contrast'

/**
 * The light default palette, in the Oklch the platform mints.
 *
 * These are the exact values `inherited-tokens.ts` emits. The reference ratios
 * beside them are derived independently of this implementation, so they check
 * the whole Oklch → Oklab → LMS → linear-sRGB chain rather than its arithmetic
 * alone.
 */
const BACKGROUND = 'oklch(0.985 0 0)'

describe('measureContrast — the ADR-024 light defaults against the page ground', () => {
  test.each([
    ['foreground', 'oklch(0.14 0 0)', 19.07, 'AAA'],
    ['foreground-muted', 'oklch(0.445 0 0)', 7.28, 'AAA'],
    ['foreground-subtle', 'oklch(0.54 0 0)', 4.85, 'AA'],
    ['primary', 'oklch(0.205 0 0)', 17.16, 'AAA'],
    ['foreground-disabled', 'oklch(0.71 0 0)', 2.47, 'fail'],
    ['error', 'oklch(0.53 0.195 25)', 5.6, 'AA'],
  ])('%s reads %s at %d:1', (_name, value, ratio, level) => {
    const measurement = measureContrast(value as string, BACKGROUND)
    expect(measurement?.ratio).toBeCloseTo(ratio as number, 1)
    expect(measurement?.level).toBe(level as 'AAA' | 'AA' | 'fail')
  })

  /**
   * `foreground-disabled` FAILS AA, and that is correct rather than a defect to
   * hide: disabled text is exempt from the contrast minimum by design. The
   * console must render it as a failing badge — suppressing it would make the
   * page lie by omission about the one token whose grade a reader is most
   * likely to check.
   */
  test('grades a legitimately-failing token as failing rather than omitting it', () => {
    expect(measureContrast('oklch(0.71 0 0)', BACKGROUND)?.level).toBe('fail')
  })
})

describe('measureContrast — the three colour forms this platform declares', () => {
  test('measures hex, the form an app declares its brand accent in', () => {
    // The shape of `signature: '#5a6b4f'` in an app's `design`.
    expect(measureContrast('#5a6b4f', '#ffffff')?.ratio).toBeCloseTo(5.75, 1)
  })

  test('expands three-digit hex shorthand rather than refusing it', () => {
    expect(measureContrast('#000', '#fff')?.ratio).toBeCloseTo(21, 1)
  })

  test('measures rgb(), space- and comma-separated alike', () => {
    const spaced = measureContrast('rgb(17 17 17)', 'rgb(255 255 255)')
    const commas = measureContrast('rgba(17, 17, 17, 1)', 'rgb(255, 255, 255)')
    expect(spaced?.ratio).toBeCloseTo(18.88, 1)
    expect(commas?.ratio).toBe(spaced?.ratio as number)
  })

  test('resolves the CSS keyword a pairsWith target realistically names', () => {
    // An app may well declare `pairsWith: 'white'`.
    expect(measureContrast('#000000', 'white')?.ratio).toBeCloseTo(21, 1)
  })

  test('measures ACROSS forms, which is the case the console is built for', () => {
    // A hex brand accent on the platform's Oklch page ground.
    const mixed = measureContrast('#5a6b4f', BACKGROUND)
    expect(mixed?.ratio).toBeGreaterThan(4)
    expect(mixed?.ratio).toBeLessThan(6)
  })

  test('is symmetric — the lighter of the pair is found, not assumed', () => {
    expect(measureContrast('#ffffff', '#111111')?.ratio).toBe(
      measureContrast('#111111', '#ffffff')?.ratio as number
    )
  })
})

describe('measureContrast — hsl(), the fourth form a design colour may take', () => {
  test('measures hsl() as the hex it spells, to the rounding of that hex', () => {
    expect(measureContrast('hsl(0 0% 100%)', '#000000')?.ratio).toBe(21)
    const direct = measureContrast('hsl(153, 39%, 30%)', '#f5f5f5')?.ratio ?? 0
    const viaHex = measureContrast(srgbHex('hsl(153, 39%, 30%)') ?? '', '#f5f5f5')?.ratio ?? 0
    expect(Math.abs(direct - viaHex)).toBeLessThan(0.05)
    expect(srgbHex('hsl(14 66% 36%)')).toBe('#983B1F')
  })

  test('reads hsla() and a hue past a full turn', () => {
    expect(srgbHex('hsla(360, 100%, 50%, 0.5)')).toBe('#FF0000')
    expect(srgbHex('hsl(480 100% 50%)')).toBe(srgbHex('hsl(120 100% 50%)'))
  })

  test('refuses an hsl() whose channels are not numbers', () => {
    expect(measureContrast('hsl(red 10% 10%)', '#ffffff')).toBeUndefined()
  })
})

describe('overlayColor — a translucent tint laid over a ground', () => {
  test('composites in gamma-encoded sRGB, the way a browser paints a 5 % band', () => {
    expect(overlayColor('oklch(0.97 0 0)', 'oklch(0.145 0 0)', 0.05)).toBe('#E9E9E9')
    expect(overlayColor('#0d0d0d', '#e1e4e8', 0.05)).toBe('#181818')
  })

  test('is the ground at alpha 0 and the ink at alpha 1', () => {
    expect(overlayColor('#123456', '#abcdef', 0)).toBe('#123456')
    expect(overlayColor('#123456', '#abcdef', 1)).toBe('#ABCDEF')
  })

  test('has no answer for a colour it cannot read', () => {
    expect(overlayColor('var(--x)', '#000000', 0.05)).toBeUndefined()
  })
})

describe('measureContrast — refuses rather than guesses', () => {
  /**
   * The load-bearing property: a ratio computed from a half-understood colour
   * is indistinguishable on the page from one that is right, so an
   * unrecognised form must produce no badge at all.
   */
  test.each([
    ['an unsupported colour space', 'lab(50% 40 59.5)'],
    ['a gradient', 'linear-gradient(#fff, #000)'],
    ['a var() indirection this module cannot resolve', 'var(--color-primary)'],
    ['an unknown keyword', 'rebeccapurple'],
    ['a malformed hex', '#12345'],
    ['an empty string', '   '],
    ['non-numeric components', 'oklch(dark 0 0)'],
  ])('returns undefined for %s', (_case, value) => {
    expect(measureContrast(value as string, BACKGROUND)).toBeUndefined()
    expect(measureContrast(BACKGROUND, value as string)).toBeUndefined()
  })
})

describe('contrastRatio — the unrounded ratio a threshold is checked against', () => {
  test('a pair whose badge reads 4.5 can still fall short of 4.5', () => {
    expect(measureContrast('#808080', '#181818')?.ratio).toBe(4.5)
    expect(contrastRatio('#808080', '#181818')).toBeLessThan(4.5)
  })

  test('refuses what measureContrast refuses', () => {
    expect(contrastRatio('var(--x)', '#ffffff')).toBeUndefined()
  })
})

describe('alphaOf', () => {
  test.each([
    ['#57504b', 1],
    ['#fff', 1],
    ['white', 1],
    ['transparent', 0],
    ['rgb(87 80 75)', 1],
    ['rgba(87, 80, 75, 0.3)', 0.3],
    ['rgb(87 80 75 / 50%)', 0.5],
    ['hsla(25, 7%, 32%, 1)', 1],
    ['oklch(0.45 0.01 50 / 0.25)', 0.25],
  ])('%s has alpha %d', (value, alpha) => {
    expect(alphaOf(value as string)).toBe(alpha as number)
  })

  test('a colour it cannot read has no alpha', () => {
    expect(alphaOf('#57504b80')).toBeUndefined()
    expect(alphaOf('navy')).toBeUndefined()
  })
})

describe('formatContrast', () => {
  test('prints two decimals and the grade an operator acts on', () => {
    expect(formatContrast({ ratio: 19.07, level: 'AAA' })).toBe('19.07:1 AAA')
    expect(formatContrast({ ratio: 4.85, level: 'AA' })).toBe('4.85:1 AA')
  })

  /**
   * A failing badge says it FAILS in words. `2.47:1 fail` reads as a status
   * code; `2.47:1 fails AA` names the standard the pair missed, which is the
   * half an operator needs to decide whether they care.
   */
  test('names the standard a failing pair missed', () => {
    expect(formatContrast({ ratio: 2.47, level: 'fail' })).toBe('2.47:1 fails AA')
  })
})

/**
 * The sRGB RETURN path: Oklch back out to the hex an operator pastes.
 *
 * The oracle is a round trip: a hex is right when its WCAG luminance reproduces
 * the published ratio of the pair. That is independent of this implementation
 * in a way a table of expected strings is not: a wrong transfer function fails
 * it, and it does not encode a second copy of the conversion being tested.
 */
const ARTIFACT_RATIOS = [
  { ink: 'oklch(0.14 0 0)', ground: 'oklch(0.985 0 0)', published: 19.07 },
  { ink: 'oklch(0.445 0 0)', ground: 'oklch(0.985 0 0)', published: 7.28 },
  { ink: 'oklch(0.54 0 0)', ground: 'oklch(0.985 0 0)', published: 4.85 },
] as const

/** WCAG luminance of a hex, written out so it shares nothing with the subject. */
const luminanceOfHex = (hex: string): number => {
  const channels = [1, 3, 5].map((offset) => {
    const value = Number.parseInt(hex.slice(offset, offset + 2), 16) / 255
    return value <= 0.040_45 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4
  })
  return 0.2126 * (channels[0] ?? 0) + 0.7152 * (channels[1] ?? 0) + 0.0722 * (channels[2] ?? 0)
}

describe('the sRGB hex a colour spells', () => {
  test('produces hexes whose measured contrast reproduces the published ratios', () => {
    for (const { ink, ground, published } of ARTIFACT_RATIOS) {
      const inkHex = srgbHex(ink)
      const groundHex = srgbHex(ground)
      expect(inkHex, `no hex for ${ink}`).toBeDefined()
      expect(groundHex, `no hex for ${ground}`).toBeDefined()

      const [lighter, darker] = [
        luminanceOfHex(inkHex ?? ''),
        luminanceOfHex(groundHex ?? ''),
      ].toSorted((a, b) => b - a)
      const ratio = ((lighter ?? 0) + 0.05) / ((darker ?? 0) + 0.05)
      expect(ratio, `${ink} on ${ground}`).toBeCloseTo(published, 1)
    }
  })

  test('agrees with the artifact on the two hexes the artifact got right', () => {
    // Kept as literals rather than folded into the ratio check above: these two
    // are the corroboration that the round-trip oracle is not merely
    // self-consistent, and losing them would leave the byte formatting untested.
    expect(srgbHex('oklch(0.985 0 0)')).toBe('#FAFAFA')
    expect(srgbHex('oklch(0.71 0 0)')).toBe('#A1A1A1')
  })

  test('spells the result upper-case, because the console prints it that way', () => {
    // Not cosmetic. A hex an operator copies out of the console and pastes into
    // a stylesheet beside Sovrium's own must not arrive in a third spelling.
    expect(srgbHex('oklch(0.53 0.195 25)')).toMatch(/^#[\dA-F]{6}$/)
  })

  test('REFUSES a hex for a colour sRGB cannot hold', () => {
    // THE CLAUSE THIS FUNCTION EXISTS FOR. The conversion clamps on the contrast
    // path, so the naive implementation — clamp, then format — prints a pure
    // green here and presents it as this colour's hex. Two of the three linear
    // channels are negative for this value (-0.279 and -0.065), so the clamped
    // result is a genuinely different colour rather than a rounding artefact.
    expect(srgbHex('oklch(0.7 0.37 150)')).toBeUndefined()
  })

  test('still MEASURES the contrast of a colour it will not spell', () => {
    // The two decisions are deliberately opposite, and the split is the point:
    // refusing to grade an out-of-gamut palette leaves an operator with no
    // accessibility answer at all, while showing a clamped hex hands them a
    // colour they never declared. Approximating a ratio is useful; asserting an
    // equivalence is not.
    expect(measureContrast('oklch(0.7 0.37 150)', 'oklch(0.14 0 0)')).toBeDefined()
  })

  test('does not refuse a colour sitting exactly on the gamut boundary', () => {
    // Pure white and pure black land a hair either side of 0 and 1 after the
    // matrix multiply. Refusing them on a rounding artefact would make the
    // in-gamut case unreachable for the two colours most likely to be declared.
    expect(srgbHex('oklch(1 0 0)')).toBe('#FFFFFF')
    expect(srgbHex('oklch(0 0 0)')).toBe('#000000')
  })

  test('round-trips a colour that was already a hex', () => {
    expect(srgbHex('#4a5c3f')).toBe('#4A5C3F')
  })

  test('returns undefined for anything it cannot read, rather than guessing', () => {
    // The Foundations panel prints this exact sentence for a platform role in
    // dark, so the guard is load-bearing rather than defensive.
    expect(srgbHex('set by the platform dark cascade')).toBeUndefined()
    expect(srgbHex('')).toBeUndefined()
  })
})

describe('oklchOf', () => {
  test('reads an oklch() value as written', () => {
    expect(oklchOf('oklch(0.205 0 0)')).toEqual({ l: 0.205, c: 0, h: 0 })
  })

  test('converts a hex to the Oklch it spells', () => {
    const white = oklchOf('#ffffff')
    expect(white?.l).toBeCloseTo(1, 3)
    expect(white?.c).toBeCloseTo(0, 3)
    const brown = oklchOf('#7c4a1e')
    expect(brown?.l).toBeCloseTo(0.4612, 2)
    expect(brown?.h).toBeGreaterThan(50)
    expect(brown?.h).toBeLessThan(70)
  })

  test('answers undefined for a colour it cannot read', () => {
    expect(oklchOf('not-a-colour')).toBeUndefined()
  })
})
