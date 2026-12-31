/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The subtle ink (`foreground-subtle`, the quietest text step) of an app that
 * declares its own ground or muted ink.
 *
 * The platform's subtle grey is tuned against the platform's own grounds: on a
 * warm stone page it reads at 3.9:1, under the 4.5:1 WCAG asks of body text.
 * So when a scheme of the app declares `background` and/or `muted-foreground`,
 * its subtle ink is derived from the pair it will actually be read against:
 *
 *  - it reaches 4.5:1 on the background (with a small margin, so the colour
 *    still clears it once written as a hex), and
 *  - it is no louder than the muted ink, so the subtle step stays below muted
 *    rather than becoming a copy of it.
 *
 * It is the muted ink mixed toward the background as far as the first rule
 * allows. When the muted ink itself sits between 4.5:1 and the margin, the
 * subtle ink is the muted ink. When the muted ink misses 4.5:1, the two rules
 * cannot both hold, and readability wins: the subtle ink is the muted ink moved
 * away from the ground, toward black or white, just far enough to reach it.
 *
 * Nothing is derived for a scheme that declares neither colour (it keeps the
 * platform's subtle ink, tuned for the platform's grounds), that declares its
 * own subtle ink (the author's word wins), or whose colours this module cannot
 * read (an out-of-gamut or unknown notation, or a translucent colour).
 */

import { alphaOf, contrastRatio, overlayColor } from '@/domain/kernel/color/color-contrast'
import { WCAG_AA_TEXT_RATIO } from '@/domain/kernel/color/wcag-levels'
import {
  COLOR_TO_SV_TOKEN,
  DEFAULT_SHADCN_DARK_VALUES,
  DEFAULT_SHADCN_LIGHT_VALUES,
  DESIGN_COLOR_VARS,
} from './default-design.generated'

/** One scheme's authored colours: colour name to CSS colour. */
export type Palette = Readonly<Record<string, unknown>>

/** The ratio aimed for: AA plus a margin the 8-bit hex can lose without missing AA. */
const TARGET_RATIO = 4.6

/** Halvings of the mix search: 2^-16 is far finer than an 8-bit channel. */
const SEARCH_STEPS = 16

/** A colour the author declared, under the key they wrote. */
export interface DeclaredColour {
  readonly key: string
  readonly value: string
}

/**
 * The last declaration a palette gives the shadcn variable `variable`, under
 * any key that repaints it, with the key the author wrote. The one reader of a
 * palette's colour keys: the muted-text warning names the same declaration this
 * module derives from.
 */
export const declaredColourFor = (
  palette: Palette | undefined,
  variable: string
): DeclaredColour | undefined =>
  Object.entries(palette ?? {})
    .filter(
      (entry): entry is [string, string] =>
        (DESIGN_COLOR_VARS[entry[0]] ?? entry[0]) === variable &&
        typeof entry[1] === 'string' &&
        entry[1] !== ''
    )
    .map(([key, value]) => ({ key, value }))
    .at(-1)

/** The colour a palette gives the shadcn variable `variable`, under any key that repaints it. */
const colourFor = (palette: Palette | undefined, variable: string): string | undefined =>
  declaredColourFor(palette, variable)?.value

/** Whether the palette writes the subtle ink itself. */
const declaresSubtle = (palette: Palette | undefined): boolean =>
  Object.keys(palette ?? {}).some(
    (key) => key === 'foreground-subtle' || COLOR_TO_SV_TOKEN[key] === 'fg-subtle'
  )

/**
 * The UNROUNDED ratio of `ink` on `ground`; `undefined` when either is
 * unreadable or translucent, since a translucent colour's ratio depends on
 * what lies under it, which no stylesheet knows.
 */
export const ratioOn = (ink: string, ground: string): number | undefined =>
  alphaOf(ink) === 1 && alphaOf(ground) === 1 ? contrastRatio(ink, ground) : undefined

/**
 * `from` mixed toward `to` as far as it can go while still reading at `target`
 * on `ground`, as a hex. The ratio falls monotonically along the mix, so the
 * furthest mix is found by halving; `from` itself must already reach `target`.
 */
const furthestMix = (from: string, to: string, ground: string, target: number) => {
  const reaches = (t: number): boolean => {
    const mix = overlayColor(from, to, t)
    const ratio = mix === undefined ? undefined : ratioOn(mix, ground)
    return ratio !== undefined && ratio >= target
  }
  const { low } = Array.from({ length: SEARCH_STEPS }).reduce<{ low: number; high: number }>(
    ({ low: lo, high: hi }) => {
      const middle = (lo + hi) / 2
      return reaches(middle) ? { low: middle, high: hi } : { low: lo, high: middle }
    },
    { low: 0, high: 1 }
  )
  return overlayColor(from, to, low)
}

/** Black or white, whichever reads louder on `ground`. */
const loudestExtreme = (ground: string): string =>
  (ratioOn('#000000', ground) ?? 0) >= (ratioOn('#FFFFFF', ground) ?? 0) ? '#000000' : '#FFFFFF'

/**
 * The subtle ink for one muted ink on one ground, by the rules of the module
 * header, as an `#RRGGBB` hex; `undefined` when either colour is unreadable.
 *
 * @param muted - the muted ink the scheme paints.
 * @param ground - the background the scheme paints.
 */
export const subtleInkFor = (muted: string, ground: string): string | undefined => {
  const mutedRatio = ratioOn(muted, ground)
  if (mutedRatio === undefined) return undefined
  if (mutedRatio >= TARGET_RATIO) return furthestMix(muted, ground, ground, TARGET_RATIO)
  if (mutedRatio >= WCAG_AA_TEXT_RATIO) return overlayColor(muted, ground, 0)
  return furthestMix(loudestExtreme(ground), muted, ground, TARGET_RATIO)
}

/**
 * The subtle ink one scheme derives, or `undefined` when it derives none.
 *
 * @param palette - the scheme's authored colours (`design.colors` or `design.darkColors`).
 * @param defaults - the platform's colours for that scheme, read for whichever
 *   of the two colours the palette leaves out.
 */
export const derivedSubtleInk = (
  palette: Palette | undefined,
  defaults: Readonly<Record<string, string>>
): string | undefined => {
  if (declaresSubtle(palette)) return undefined
  const ground = colourFor(palette, 'background')
  const muted = colourFor(palette, 'muted-foreground')
  if (ground === undefined && muted === undefined) return undefined
  const resolvedGround = ground ?? defaults['background']
  const resolvedMuted = muted ?? defaults['muted-foreground']
  return resolvedGround === undefined || resolvedMuted === undefined
    ? undefined
    : subtleInkFor(resolvedMuted, resolvedGround)
}

/** The light scheme's subtle ink, from `design.colors`. */
export const derivedLightSubtleInk = (colors: Palette | undefined): string | undefined =>
  derivedSubtleInk(colors, DEFAULT_SHADCN_LIGHT_VALUES)

/**
 * The dark scheme's subtle ink, from `design.darkColors` alone: a light ground
 * or muted ink is not kept in dark (`dark-palette-service.ts`), so only what
 * the app declares for dark decides the dark subtle ink.
 */
export const derivedDarkSubtleInk = (darkColors: Palette | undefined): string | undefined =>
  derivedSubtleInk(darkColors, DEFAULT_SHADCN_DARK_VALUES)
