/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { validateCodeTokenColors } from './code-token-validation'

/** A palette whose every colour reaches 4.8:1 on each ground a code token is drawn on. */
const BRAND = {
  colors: { clay: '#9a3b1f', lichen: '#4a6b5c', primary: '#3b82f6' },
  darkColors: { clay: '#f0a487', lichen: '#a8b5ad' },
} as const

const withComment = (light: string, dark?: string) => ({
  colors: { ...BRAND.colors, mist: light },
  darkColors: dark === undefined ? BRAND.darkColors : { ...BRAND.darkColors, mist: dark },
  code: { tokens: { comment: 'mist' } },
})

/** The lowest `N.NN:1` a message names. */
const ratioIn = (message: string | true): number =>
  Math.min(...[...String(message).matchAll(/(\d+\.\d+):1/g)].map((match) => Number(match[1])))

describe('validateCodeTokenColors', () => {
  test('accepts a design with no code key, and one whose roles are legible', () => {
    expect(validateCodeTokenColors(undefined)).toBe(true)
    expect(validateCodeTokenColors(BRAND)).toBe(true)
    expect(
      validateCodeTokenColors({
        ...BRAND,
        code: { tokens: { comment: 'lichen', keyword: 'clay' } },
      })
    ).toBe(true)
  })

  test('refuses a literal colour as a role value, naming the role and the declared colours', () => {
    const message = validateCodeTokenColors({ ...BRAND, code: { tokens: { comment: '#4a6b5c' } } })
    expect(message).toContain('`design.code.tokens.comment`')
    expect(message).toContain("'#4a6b5c'")
    expect(message).toContain('Declared colours: clay, lichen, primary')
  })

  test('refuses a token the design never declares', () => {
    const message = validateCodeTokenColors({ ...BRAND, code: { tokens: { tag: 'moss' } } })
    expect(message).toContain('`design.code.tokens.tag`')
    expect(message).toContain("'moss'")
  })

  test('refuses a light colour under 4.5:1 on the bare light block', () => {
    const message = validateCodeTokenColors(withComment('#7c8a82', '#a8b5ad'))
    expect(message).toContain('light scheme')
    expect(ratioIn(message)).toBeLessThan(4.5)
  })

  test('refuses a light colour that clears the bare block but not the highlighted-line tint', () => {
    const message = validateCodeTokenColors(withComment('#62716a', '#a8b5ad'))
    expect(message).toContain('light scheme')
    expect(ratioIn(message)).toBe(4.23)
  })

  test('refuses a dark scheme that keeps a light value too dim for the dark block', () => {
    const message = validateCodeTokenColors(withComment('#4a6b5c'))
    expect(message).toContain('dark scheme')
    expect(ratioIn(message)).toBeLessThan(4.5)
  })

  test('refuses a declared dark value that is too dim', () => {
    expect(validateCodeTokenColors(withComment('#4a6b5c', '#5b4a8a'))).toContain('dark scheme')
  })

  test('measures the light block against the design muted and foreground', () => {
    // On a darker muted ground the same comment no longer clears the floor.
    const design = {
      ...withComment('#4a6b5c', '#a8b5ad'),
      colors: { mist: '#4a6b5c', muted: '#b0b0b0' },
    }
    expect(validateCodeTokenColors(design)).toContain('light scheme')
  })

  test('reads an hsl() colour, and a muted ground a role defines through a ramp step', () => {
    expect(validateCodeTokenColors(withComment('hsl(153 18% 35%)', '#a8b5ad'))).toBe(true)
    const dimRamp = {
      ...withComment('#4a6b5c', '#a8b5ad'),
      colorRoles: { muted: { value: 'neutral-300' } },
      ramps: { neutral: { '300': '#b0b0b0' } },
    }
    expect(validateCodeTokenColors(dimRamp)).toContain('light scheme')
  })

  test('refuses a colour it cannot measure rather than guessing', () => {
    const message = validateCodeTokenColors(withComment('#4a6b5c80', '#a8b5ad'))
    expect(message).toContain('cannot be measured')
  })
})
