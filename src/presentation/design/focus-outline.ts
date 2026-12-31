/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Whether a layer's classes draw a keyboard outline anyone can see: the
 * question the accessibility floor asks before it lets that outline replace
 * its ring (`floorGivingWayTo` in `component-floor.ts`).
 */

import { cn } from './class-merge'

/** The variant chain of a token that applies under keyboard focus and nothing else. */
const KEYBOARD = 'focus-visible:'

/** One outline token of the layers: its variant chain, what it sets, and whether it hides the line. */
interface OutlineToken {
  readonly variants: string
  readonly facet: 'style' | 'width' | 'colour'
  readonly hides: boolean
}

/** Where a token's variant chain ends: its last colon outside a bracket. */
const variantEnd = (token: string): number =>
  [...token].reduce(
    (state, char, index) => ({
      depth: state.depth + Number(char === '[') - Number(char === ']'),
      end: char === ':' && state.depth === 0 ? index + 1 : state.end,
    }),
    { depth: 0, end: 0 }
  ).end

/**
 * One token read as an outline utility, or `undefined` for any other. A style
 * hides the line when it is `none` or `hidden`, a width when it is zero, and
 * a colour when it is transparent, fully see-through or the page's own ground.
 */
const outlineTokenOf = (token: string): OutlineToken | undefined => {
  const end = variantEnd(token)
  const utility = token.slice(end).replace(/^!|!$/g, '')
  if (utility !== 'outline' && !/^outline-(?!offset-)/.test(utility)) return undefined
  const value = utility.slice('outline-'.length)
  const variants = token.slice(0, end)
  if (/^(?:none|hidden|solid|dashed|dotted|double)$/.test(value))
    return { variants, facet: 'style', hides: value === 'none' || value === 'hidden' }
  if (utility === 'outline' || /^(?:[\d.]+|\[(?:length:)?[\d.]+[a-z%]*\])$/.test(value))
    return { variants, facet: 'width', hides: !/[1-9]/.test(value) && utility !== 'outline' }
  return {
    variants,
    facet: 'colour',
    hides: /^(?:transparent|background|\[(?:color:)?transparent\])$|\/(?:0|\[0%?\])$/.test(value),
  }
}

/**
 * Whether the layers above draw their own keyboard outline. That outline is
 * then the one focus indicator: the ring leaves with it, so no second mark,
 * and no band of the page's ground, surrounds the element.
 *
 * Fail-safe: the ring holds unless a width or a style under the keyboard
 * variant alone draws a line and no token anywhere hides it. A hiding token
 * under any variant counts, and so does a bare one (a bare style removal
 * zeroes the style variable a keyboard width reads) unless a keyboard token of
 * the same kind sets it back. A colour that merely matches a surface other
 * than the page's ground cannot be judged from the class list.
 *
 * Class names are described here, never spelled: the build-time candidate
 * scan reads comments too.
 */
export const drawsFocusOutline = (setters: ReadonlyArray<string | undefined>): boolean => {
  const tokens = cn(...setters)
    .split(' ')
    .map(outlineTokenOf)
    .filter((token): token is OutlineToken => token !== undefined)
  const restores = (facet: OutlineToken['facet']): boolean =>
    tokens.some((token) => token.variants === KEYBOARD && token.facet === facet && !token.hides)
  return (
    tokens.some(
      (token) => token.variants === KEYBOARD && token.facet !== 'colour' && !token.hides
    ) && !tokens.some((token) => token.hides && (token.variants !== '' || !restores(token.facet)))
  )
}
