/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import skeletonCss from '@fullcalendar/react/skeleton.css' with { type: 'text' }
import classicThemeCss from '@fullcalendar/react/themes/classic/theme.css' with { type: 'text' }
import { DAY_MORE_CSS } from './calendar-day-more-styles'

/**
 * FullCalendar 7's own stylesheets, delivered by the calendar island.
 *
 * Version 6 injected its stylesheet from JavaScript the first time a calendar
 * mounted; version 7 leaves delivery to the host. Doing it HERE, rather than in
 * the compiled site stylesheet, keeps the old cost model: the ~21 KB of
 * FullCalendar CSS rides in the lazy calendar chunk, so a page with no calendar
 * downloads none of it.
 *
 * The `<style>` is PREPENDED to `<head>`, ahead of the compiled Sovrium
 * stylesheet — the position version 6 used. The Sovrium theming in
 * `infrastructure/css/theme/calendar-styles.ts` then follows it in source order
 * and is written at a higher specificity besides, so it wins either way. The
 * classic theme's palette file is deliberately NOT loaded: its `--fc-classic-*`
 * variables are bound to the theme's roles by that same stylesheet, so
 * a calendar never paints FullCalendar's factory colours.
 *
 * What FullCalendar PAINTS sits in the components layer, under every utility,
 * so a `design.components.event-calendar` entry wins without `!`: the classic
 * theme whole, and the skeleton's painted resets (a border, a ground or an ink
 * it zeroes with `!important`) made ordinary declarations after it
 * ({@link splitPaintedResets}). The rest of the skeleton — layout, stacking,
 * scrolling, nearly all `!important` — stays unlayered as shipped: an
 * `!important` inside a layer would outrank every unlayered one, the
 * calendar's own day floor and an author's important `border-b` included. The style opens with the compiled
 * stylesheet's own layer order, so a layer it names first is not demoted.
 *
 * A day's "+N more" and its list follow them (`calendar-day-more-styles.ts`):
 * after the theme, and above its single hashed classes.
 *
 * Idempotent across islands: two calendars on one page share one element.
 */
const MARKER = 'data-sovrium-fullcalendar'

/** Tailwind's layer order, as the compiled stylesheet declares it. */
const LAYER_ORDER = '@layer properties, theme, base, components, utilities;'

/** A painted property: a border (not the table model's), a ground, an ink. */
const PAINTED = /^(?:border(?!-collapse|-spacing)(?:-[a-z]+)*|background(?:-[a-z]+)*|color)$/

const IMPORTANT = /\s*!important\s*$/

const isPaintedReset = (declaration: string): boolean => {
  const colon = declaration.indexOf(':')
  return (
    colon > 0 &&
    IMPORTANT.test(declaration) &&
    PAINTED.test(declaration.slice(0, colon).trim().toLowerCase())
  )
}

/** A top-level rule's painted resets, made ordinary; `undefined` when it has none. */
const paintedRuleOf = (selector: string, body: string): string | undefined => {
  const resets = body.split(';').filter(isPaintedReset)
  return resets.length === 0
    ? undefined
    : `${selector.trim()} { ${resets.map((reset) => reset.replace(IMPORTANT, '').trim()).join('; ')} }`
}

/** The rule without its painted resets: nothing left when they were all it held. */
const keptRuleOf = (selector: string, body: string): string => {
  const rest = body.split(';').filter((part) => part.trim() !== '' && !isPaintedReset(part))
  return rest.length === 0 ? '' : `${selector}{${rest.join(';')};}`
}

/** How many blocks are open at the end of `text`. */
const braces = (text: string): number => text.split('{').length - text.split('}').length

const RULE = /([^{}]+)\{([^{}]*)\}/g

/**
 * Split a stylesheet into what stays as written and its painted `!important`
 * resets, rewritten as ordinary rules on the same selectors. Only top-level
 * rules are split: a reset inside an at-rule keeps its context and its weight.
 */
export const splitPaintedResets = (
  css: string
): { readonly kept: string; readonly painted: string } => {
  const source = css.replace(/\/\*[\s\S]*?\*\//g, '')
  const rules = [...source.matchAll(RULE)].map((match) => ({
    match,
    topLevel: braces(source.slice(0, match.index)) === 0 && !match[1]!.trim().startsWith('@'),
  }))
  const split = rules.flatMap(({ match, topLevel }) => {
    const painted = topLevel ? paintedRuleOf(match[1]!, match[2]!) : undefined
    return painted === undefined ? [] : [{ match, painted }]
  })
  const kept = split.reduceRight(
    (text, { match }) =>
      text.slice(0, match.index) +
      keptRuleOf(match[1]!, match[2]!) +
      text.slice(match.index + match[0].length),
    source
  )
  return { kept, painted: split.map(({ painted }) => painted).join('\n') }
}

export function ensureCalendarStylesheet(): void {
  if (typeof document === 'undefined' || document.head.querySelector(`style[${MARKER}]`)) return
  const { kept, painted } = splitPaintedResets(skeletonCss)
  const style = document.createElement('style')
  style.setAttribute(MARKER, '')
  style.append(
    `${LAYER_ORDER}\n${kept}\n@layer components {\n${classicThemeCss}\n${painted}\n}\n${DAY_MORE_CSS}`
  )
  document.head.prepend(style)
}
