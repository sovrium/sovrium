/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { DEFAULT_SHADCN_LIGHT_VALUES } from './default-design.generated'
import { mutedContrastWarning, mutedContrastWarnings } from './muted-contrast-service'

describe('mutedContrastWarnings', () => {
  test('names the declared muted ink, both colours and the floored ratio', () => {
    expect(
      mutedContrastWarnings({ colors: { background: '#e6e1da', 'muted-foreground': '#8a827c' } })
    ).toEqual([
      'design.colors.muted-foreground (#8a827c) reads 2.90:1 on the background #e6e1da, under the 4.5:1 WCAG AA asks of body text. Darken it, or lighten the background.',
    ])
  })

  test('tells a dark scheme to lighten its ink', () => {
    expect(
      mutedContrastWarnings({
        darkColors: { background: '#1c1a19', 'muted-foreground': '#5e5955' },
      })
    ).toEqual([
      'design.darkColors.muted-foreground (#5e5955) reads 2.50:1 on the background #1c1a19, under the 4.5:1 WCAG AA asks of body text. Lighten it, or darken the background.',
    ])
  })

  test('names the colour to declare when only the background is declared', () => {
    expect(mutedContrastWarnings({ colors: { background: '#d9d2c8' } })).toEqual([
      'design.colors.background (#d9d2c8) leaves the default muted text (oklch(0.52 0 0)) at 3.67:1, under the 4.5:1 WCAG AA asks of body text. Declare a darker design.colors.muted-foreground.',
    ])
  })

  test('says "the default background" when only the muted ink is declared', () => {
    const [warning] = mutedContrastWarnings({ colors: { 'muted-foreground': '#cccccc' } })
    expect(warning).toContain(
      `on the default background ${DEFAULT_SHADCN_LIGHT_VALUES['background']}`
    )
    expect(warning).toContain('Darken it, or lighten the background.')
  })

  test('reads a key that repaints the muted variable under the key the author wrote', () => {
    const [warning] = mutedContrastWarnings({
      colors: { background: '#e6e1da', 'foreground-muted': '#8a827c' },
    })
    expect(warning).toStartWith('design.colors.foreground-muted (#8a827c)')
  })

  test('is silent on a readable pair, a palette declaring neither colour, and no design', () => {
    expect(
      mutedContrastWarnings({ colors: { background: '#e6e1da', 'muted-foreground': '#5b5550' } })
    ).toEqual([])
    expect(mutedContrastWarnings({ colors: { primary: '#2f5a2a' } })).toEqual([])
    expect(mutedContrastWarnings(undefined)).toEqual([])
  })

  test('does not measure an unreadable or translucent colour', () => {
    const defaults = DEFAULT_SHADCN_LIGHT_VALUES
    expect(
      mutedContrastWarning({ 'muted-foreground': 'color-mix(in srgb, red, blue)' }, defaults, 'p')
    ).toBeUndefined()
    expect(
      mutedContrastWarning({ 'muted-foreground': 'rgba(200, 200, 200, 0.5)' }, defaults, 'p')
    ).toBeUndefined()
  })
})
