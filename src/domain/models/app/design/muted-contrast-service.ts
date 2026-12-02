/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The warning `sovrium validate` prints when an app's muted text reads under
 * 4.5:1 on its page background.
 *
 * The muted ink is the author's word: unlike the subtle ink
 * (`subtle-ink-service.ts`), the engine never moves it. So a pair that reads
 * poorly is told to the author, never corrected and never refused.
 *
 *  - Each scheme is measured on its page `background`, and only when it
 *    declares `background` or `muted-foreground` (under any key that repaints
 *    them). The colour it leaves out is the platform's own for that scheme.
 *  - The dark scheme reads `design.darkColors` alone: a light colour is not
 *    kept in dark, so it is never reported twice.
 *  - An unreadable or translucent colour is not measured.
 *  - The ratio is rounded DOWN to two decimals, so a pair just under the line
 *    never prints « 4.50:1 ».
 */

import { contrastRatio } from '@/domain/kernel/color/color-contrast'
import { WCAG_AA_TEXT_RATIO } from '@/domain/kernel/color/wcag-levels'
import { DEFAULT_SHADCN_DARK_VALUES, DEFAULT_SHADCN_LIGHT_VALUES } from './default-design.generated'
import { declaredColourFor, ratioOn } from './subtle-ink-service'
import type { DeclaredColour, Palette } from './subtle-ink-service'

/** The tail every warning ends its measurement with. */
const AA_LINE = 'under the 4.5:1 WCAG AA asks of body text.'

/** Whether `a` is the darker of the two colours: it reads louder against white. */
const isDarker = (a: string, b: string): boolean =>
  (contrastRatio(a, '#ffffff') ?? 0) > (contrastRatio(b, '#ffffff') ?? 0)

/** The ratio rounded DOWN to two decimals, as printed. */
const flooredRatio = (ratio: number): string => (Math.floor(ratio * 100) / 100).toFixed(2)

/** The measured pair of one scheme: what it declares, and what it reads. */
interface MeasuredPair {
  readonly ground: DeclaredColour | undefined
  readonly muted: DeclaredColour | undefined
  readonly groundValue: string
  readonly mutedValue: string
  readonly ratio: number
}

/** The pair one scheme is measured on, or `undefined` when it is not measured. */
const measuredPair = (
  palette: Palette | undefined,
  defaults: Readonly<Record<string, string>>
): MeasuredPair | undefined => {
  const ground = declaredColourFor(palette, 'background')
  const muted = declaredColourFor(palette, 'muted-foreground')
  if (ground === undefined && muted === undefined) return undefined
  const groundValue = ground?.value ?? defaults['background']
  const mutedValue = muted?.value ?? defaults['muted-foreground']
  if (groundValue === undefined || mutedValue === undefined) return undefined
  const ratio = ratioOn(mutedValue, groundValue)
  return ratio === undefined ? undefined : { ground, muted, groundValue, mutedValue, ratio }
}

/** The sentence for a pair whose muted ink is the author's. */
const declaredMutedSentence = (pair: MeasuredPair, muted: DeclaredColour, path: string): string => {
  const where =
    pair.ground === undefined
      ? `the default background ${pair.groundValue}`
      : `the background ${pair.groundValue}`
  const advice = isDarker(pair.mutedValue, pair.groundValue)
    ? 'Darken it, or lighten the background.'
    : 'Lighten it, or darken the background.'
  return `${path}.${muted.key} (${pair.mutedValue}) reads ${flooredRatio(pair.ratio)}:1 on ${where}, ${AA_LINE} ${advice}`
}

/** The sentence for a pair whose background alone is the author's. */
const declaredGroundSentence = (pair: MeasuredPair, path: string): string => {
  const direction = isDarker(pair.mutedValue, pair.groundValue) ? 'darker' : 'lighter'
  return `${path}.${pair.ground?.key ?? 'background'} (${pair.groundValue}) leaves the default muted text (${pair.mutedValue}) at ${flooredRatio(pair.ratio)}:1, ${AA_LINE} Declare a ${direction} ${path}.muted-foreground.`
}

/**
 * The warning for one scheme, without its `Warning:` prefix, or `undefined`
 * when the scheme is not measured or its muted text reads at 4.5:1 or more.
 *
 * @param palette - the scheme's authored colours.
 * @param defaults - the platform's colours for that scheme.
 * @param path - where the palette sits in the config (`design.colors`).
 */
export const mutedContrastWarning = (
  palette: Palette | undefined,
  defaults: Readonly<Record<string, string>>,
  path: string
): string | undefined => {
  const pair = measuredPair(palette, defaults)
  if (pair === undefined || pair.ratio >= WCAG_AA_TEXT_RATIO) return undefined
  return pair.muted === undefined
    ? declaredGroundSentence(pair, path)
    : declaredMutedSentence(pair, pair.muted, path)
}

/**
 * The muted-text warnings of an app's design, one per scheme that needs one,
 * light first.
 *
 * @param design - the app's `design`, or `undefined` when it declares none.
 */
export const mutedContrastWarnings = (
  design: { readonly colors?: Palette; readonly darkColors?: Palette } | undefined
): readonly string[] =>
  [
    mutedContrastWarning(design?.colors, DEFAULT_SHADCN_LIGHT_VALUES, 'design.colors'),
    mutedContrastWarning(design?.darkColors, DEFAULT_SHADCN_DARK_VALUES, 'design.darkColors'),
  ].filter((warning): warning is string => warning !== undefined)
