/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { contrastRatio, measureContrast } from '@/domain/kernel/color/color-contrast'
import { DEFAULT_SHADCN_DARK_VALUES, DEFAULT_SHADCN_LIGHT_VALUES } from './default-design.generated'
import {
  derivedDarkSubtleInk,
  derivedLightSubtleInk,
  derivedSubtleInk,
  subtleInkFor,
} from './subtle-ink-service'

const ratio = (ink: string | undefined, ground: string): number => {
  expect(ink).toBeDefined()
  return measureContrast(ink!, ground)!.ratio
}

describe('subtleInkFor', () => {
  test('a muted ink well above AA is mixed toward the ground, landing just above 4.5:1', () => {
    const subtle = subtleInkFor('#57504b', '#e6e1da')
    expect(subtle).toMatch(/^#[0-9A-F]{6}$/)
    expect(ratio(subtle, '#e6e1da')).toBeGreaterThanOrEqual(4.5)
    expect(ratio(subtle, '#e6e1da')).toBeLessThan(4.8)
    expect(ratio(subtle, '#e6e1da')).toBeLessThanOrEqual(ratio('#57504b', '#e6e1da'))
  })

  test('works on a dark ground too, mixing a light muted ink down toward it', () => {
    const subtle = subtleInkFor('#b5aca5', '#2a2523')
    expect(ratio(subtle, '#2a2523')).toBeGreaterThanOrEqual(4.5)
    expect(ratio(subtle, '#2a2523')).toBeLessThanOrEqual(ratio('#b5aca5', '#2a2523'))
  })

  test('a muted ink that reaches AA but not the margin is used as it is', () => {
    // #767676 on white reads at 4.54:1.
    expect(ratio('#767676', '#ffffff')).toBeGreaterThanOrEqual(4.5)
    expect(subtleInkFor('#767676', '#ffffff')).toBe('#767676')
  })

  test('a muted ink under AA cannot also be out-shouted: the subtle ink reaches 4.5:1 anyway', () => {
    // #999999 on white reads at 2.85:1, so no ink quieter than it can reach AA.
    const subtle = subtleInkFor('#999999', '#ffffff')
    expect(ratio(subtle, '#ffffff')).toBeGreaterThanOrEqual(4.5)
    expect(ratio(subtle, '#ffffff')).toBeLessThan(4.8)
  })

  test('an unreadable colour derives nothing', () => {
    expect(subtleInkFor('not-a-colour', '#ffffff')).toBeUndefined()
    expect(subtleInkFor('#57504b', 'var(--page)')).toBeUndefined()
    expect(subtleInkFor('oklch(0.9 0.4 140)', '#ffffff')).toBeUndefined()
    expect(subtleInkFor('#57504b', '#e6e1da80')).toBeUndefined()
  })

  test('a translucent colour derives nothing: its ratio depends on what lies under it', () => {
    expect(subtleInkFor('#57504b', 'rgba(0, 0, 0, 0.5)')).toBeUndefined()
    expect(subtleInkFor('rgb(87 80 75 / 30%)', '#ffffff')).toBeUndefined()
    expect(subtleInkFor('#57504b', 'transparent')).toBeUndefined()
    expect(subtleInkFor('rgba(87, 80, 75, 1)', '#e6e1da')).toBe(
      subtleInkFor('#57504b', '#e6e1da') as string
    )
  })

  test('a muted ink whose ratio only ROUNDS to 4.5 is not taken as reaching it', () => {
    // #808080 on #181818 reads 4.497:1: a "4.5" badge, but a WCAG fail.
    const subtle = subtleInkFor('#808080', '#181818')
    expect(subtle).not.toBe('#808080')
    expect(contrastRatio(subtle!, '#181818')).toBeGreaterThanOrEqual(4.5)
  })

  test('every notation of one pair derives the same ink', () => {
    const hex = subtleInkFor('#57504b', '#e6e1da') as string
    expect(subtleInkFor('rgb(87, 80, 75)', 'rgb(230 225 218)')).toBe(hex)
    expect(subtleInkFor('#57504B', '#E6E1DA')).toBe(hex)
  })

  test('on any grey ground, with any muted ink, the derived ink clears 4.5:1 unrounded', () => {
    const greys = Array.from({ length: 52 }, (_, step) => {
      const byte = Math.min(255, step * 5)
        .toString(16)
        .padStart(2, '0')
      return `#${byte}${byte}${byte}`
    })
    const misses = greys.flatMap((ground) =>
      ['#000000', '#ffffff', '#808080', ground].flatMap((muted) => {
        const subtle = subtleInkFor(muted, ground)
        const reached = subtle === undefined ? 0 : (contrastRatio(subtle, ground) ?? 0)
        return reached >= 4.5 ? [] : [`${muted} on ${ground}: ${subtle} at ${reached}`]
      })
    )
    expect(misses).toEqual([])
  })
})

describe('derivedSubtleInk', () => {
  test('a scheme declaring neither colour keeps the platform’s subtle ink', () => {
    expect(derivedLightSubtleInk(undefined)).toBeUndefined()
    expect(derivedLightSubtleInk({ primary: '#3b82f6' })).toBeUndefined()
    expect(derivedDarkSubtleInk({})).toBeUndefined()
  })

  test('a declared subtle ink wins over the derivation', () => {
    expect(
      derivedLightSubtleInk({ background: '#e6e1da', 'foreground-subtle': '#6b6b6b' })
    ).toBeUndefined()
  })

  test('a declared background alone reads the platform’s muted ink for the scheme', () => {
    const ground = '#e6e1da'
    const subtle = derivedLightSubtleInk({ background: ground })
    expect(subtle).toBe(
      subtleInkFor(DEFAULT_SHADCN_LIGHT_VALUES['muted-foreground']!, ground) as string
    )
    expect(ratio(subtle, ground)).toBeGreaterThanOrEqual(4.5)
  })

  test('a declared muted ink alone reads the platform’s ground for the scheme', () => {
    const subtle = derivedDarkSubtleInk({ 'muted-foreground': '#b5aca5' })
    expect(subtle).toBe(
      subtleInkFor('#b5aca5', DEFAULT_SHADCN_DARK_VALUES['background']!) as string
    )
  })

  test('light and dark are derived independently, each from its own palette', () => {
    const light = { background: '#e6e1da', 'muted-foreground': '#57504b' }
    const dark = { background: '#2a2523', 'muted-foreground': '#b5aca5' }
    expect(derivedLightSubtleInk(light)).toBe(subtleInkFor('#57504b', '#e6e1da') as string)
    expect(derivedDarkSubtleInk(dark)).toBe(subtleInkFor('#b5aca5', '#2a2523') as string)
    expect(derivedDarkSubtleInk(undefined)).toBeUndefined()
  })

  test('takes the defaults it is given for whichever colour the palette leaves out', () => {
    expect(derivedSubtleInk({ background: '#ffffff' }, { 'muted-foreground': '#57504b' })).toBe(
      subtleInkFor('#57504b', '#ffffff') as string
    )
    expect(derivedSubtleInk({ background: '#ffffff' }, {})).toBeUndefined()
  })
})
