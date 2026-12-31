/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { expect } from '@playwright/test'
import type { Locator } from '@playwright/test'

/**
 * Token-contract reads: "this element paints the colour role X", never "this
 * element paints rgb(22, 163, 74)".
 *
 * Why it exists: a spec asserts behaviour through `data-*` and ARIA, never through DOM
 * shape, class strings or resolved pixels. The one styling fact a spec may still assert is
 * the customisation contract: an element binds a design token, so an author's
 * `design.colors.*` reaches it. That fact survives a change of markup (the new markup
 * binds the same role) and a token's second name (the caller lists the `--color-*` theme
 * variable first and the shadcn variable as fallback), where a class string or a literal
 * colour would not.
 *
 * This module is the SINGLE sanctioned computed-style read in `specs/`. Spec
 * files call these helpers and hold no `getComputedStyle` of their own, which
 * keeps them out of the DOM-fragile grep
 * (`toHaveClass|toHaveCSS|getComputedStyle|:nth-child|\[class\*=`).
 *
 * Resolution:
 * - The first name in `tokens` whose value resolves non-empty AT THE ELEMENT
 *   wins. Custom properties inherit, so this covers every token declared on
 *   `:root`, and additionally honours a scoped theme layer that rebinds the
 *   token on an ancestor.
 * - Both sides are normalised through a scratch element placed beside the
 *   element (`style.color = var(<token>)` / `style.color = <painted>`, read
 *   back), so `oklch(...)`, hex, `rgb()` and `color-mix()` spellings compare
 *   equal.
 * - The whole read is ONE `evaluate`, wrapped in `expect.poll`, so a
 *   `transition-colors` still settling after hydration is retried, not failed.
 */

/** A colour-valued CSS property, in kebab-case longhand or shorthand form. */
type TokenBoundProperty =
  | 'color'
  | 'background-color'
  | 'border-color'
  | 'border-top-color'
  | 'border-right-color'
  | 'border-bottom-color'
  | 'border-left-color'
  | 'outline-color'
  | 'fill'
  | 'stroke'
  | 'caret-color'
  | 'text-decoration-color'

/** Options shared by the token-contract helpers. */
interface TokenContractOptions {
  /** Poll timeout in milliseconds (default 5000). */
  readonly timeout?: number
  /** Custom failure message prefix. */
  readonly message?: string
}

/** The outcome of one token-contract read, also the poll's comparison value. */
interface TokenBinding {
  /** The candidate token that resolved, or `null` when none did. */
  readonly token: string | null
  /** The token's colour, normalised. Empty when no candidate resolved. */
  readonly tokenColor: string
  /** The element's painted colour for `property`, normalised. */
  readonly painted: string
  /** True when a candidate resolved and the painted colour equals it. */
  readonly bound: boolean
}

/** Shorthands read through one longhand (they are only equal when all sides agree). */
const LONGHAND: Readonly<Record<string, string>> = {
  'border-color': 'border-top-color',
}

/**
 * Reads whether `locator`'s computed `property` paints the first of `tokens`
 * that resolves on it. Pure read: never asserts.
 */
async function readTokenBinding(
  locator: Locator,
  property: TokenBoundProperty,
  tokens: readonly string[]
): Promise<TokenBinding> {
  const longhand = LONGHAND[property] ?? property
  return locator.evaluate(
    (element, args) => {
      const host = element.parentElement ?? document.body
      const scratch = document.createElement('span')
      scratch.style.display = 'none'
      host.appendChild(scratch)
      try {
        const normalise = (value: string): string => {
          scratch.style.color = ''
          scratch.style.color = value
          return scratch.style.color === '' ? '' : getComputedStyle(scratch).color
        }
        const elementStyle = getComputedStyle(element)
        const token =
          args.tokens.find((name) => elementStyle.getPropertyValue(name).trim() !== '') ?? null
        const tokenColor = token === null ? '' : normalise(`var(${token})`)
        const painted = normalise(elementStyle.getPropertyValue(args.longhand))
        return {
          token,
          tokenColor,
          painted,
          bound: token !== null && tokenColor !== '' && painted === tokenColor,
        }
      } finally {
        scratch.remove()
      }
    },
    { longhand, tokens: [...tokens] }
  )
}

/** Convenience boolean form of `readTokenBinding`. */
export async function isTokenBound(
  locator: Locator,
  property: TokenBoundProperty,
  tokens: readonly string[]
): Promise<boolean> {
  return (await readTokenBinding(locator, property, tokens)).bound
}

/**
 * Asserts `locator`'s computed `property` equals the resolved value of the
 * first CSS custom property in `tokens` that resolves on it.
 *
 * @example
 * await expectTokenBound(checkbox, 'background-color', ['--color-primary', '--primary'])
 */
export async function expectTokenBound(
  locator: Locator,
  property: TokenBoundProperty,
  tokens: readonly string[],
  options: TokenContractOptions = {}
): Promise<void> {
  const prefix = options.message ?? `${property} binds one of ${tokens.join(', ')}`
  await expect
    .poll(async () => readTokenBinding(locator, property, tokens), {
      message: prefix,
      timeout: options.timeout ?? 5000,
    })
    .toMatchObject({ bound: true })
}

/**
 * Asserts `locator`'s computed `property` does NOT paint the first resolving
 * token in `tokens` (for example: an unchecked control does not paint
 * `--color-primary`). Fails when no candidate resolves, so a misspelt token
 * cannot make the negative pass vacuously.
 */
export async function expectTokenNotBound(
  locator: Locator,
  property: TokenBoundProperty,
  tokens: readonly string[],
  options: TokenContractOptions = {}
): Promise<void> {
  const prefix = options.message ?? `${property} does not bind ${tokens.join(', ')}`
  const read = async (): Promise<TokenBinding> => readTokenBinding(locator, property, tokens)
  await expect
    .poll(async () => (await read()).token !== null, {
      message: `${prefix} (no candidate token resolves)`,
      timeout: options.timeout ?? 5000,
    })
    .toBe(true)
  await expect
    .poll(async () => (await read()).bound, { message: prefix, timeout: options.timeout ?? 5000 })
    .toBe(false)
}

/**
 * Asserts the first resolving token in `tokens` resolves to `expected` (any
 * CSS colour spelling). This is the theming half of a retheme spec: the
 * author's `design.colors.*` reached the token; `expectTokenBound` then proves
 * the component paints that token.
 */
export async function expectTokenValue(
  locator: Locator,
  tokens: readonly string[],
  expected: string,
  options: TokenContractOptions = {}
): Promise<void> {
  const prefix = options.message ?? `${tokens.join(', ')} resolves to ${expected}`
  await expect
    .poll(
      async () =>
        locator.evaluate(
          (element, args) => {
            const host = element.parentElement ?? document.body
            const scratch = document.createElement('span')
            scratch.style.display = 'none'
            host.appendChild(scratch)
            try {
              const normalise = (value: string): string => {
                scratch.style.color = ''
                scratch.style.color = value
                return scratch.style.color === '' ? '' : getComputedStyle(scratch).color
              }
              const elementStyle = getComputedStyle(element)
              const token = args.tokens.find(
                (name) => elementStyle.getPropertyValue(name).trim() !== ''
              )
              const actual = token === undefined ? '' : normalise(`var(${token})`)
              return { matches: actual !== '' && actual === normalise(args.expected), actual }
            } finally {
              scratch.remove()
            }
          },
          { tokens: [...tokens], expected }
        ),
      { message: prefix, timeout: options.timeout ?? 5000 }
    )
    .toMatchObject({ matches: true })
}

/**
 * Reads whether `locator` draws a visible box shadow: at least one shadow
 * layer with a non-transparent colour and a non-zero offset, blur or spread.
 * Pure read: never asserts.
 *
 * Why it lives here: shadcn's surfaces (the card root, a popup) carry a
 * `ring-*` where the older recipe drew a border, and a ring IS a box shadow.
 * Box geometry cannot see it, so this is the one styling fact read off the
 * computed style beside the colour-token reads above. Tailwind composes every
 * ring and shadow layer, unset ones included, as transparent zero-width layers,
 * so "the property is not `none`" would pass on a bare element carrying any
 * ring or shadow utility at zero: each layer is judged on its own.
 */
async function readBoxShadowDrawn(locator: Locator): Promise<boolean> {
  return locator.evaluate((element) => {
    const value = getComputedStyle(element).boxShadow
    if (value === 'none' || value.trim() === '') return false
    // Split on the commas BETWEEN layers, never on those inside a colour function.
    const layers = value.split(/,(?![^(]*\))/)
    return layers.some((layer) => {
      const lengths = layer.match(/-?\d*\.?\d+px/g) ?? []
      const hasExtent = lengths.some((length) => Number.parseFloat(length) !== 0)
      const colour = layer
        .replace(/-?\d*\.?\d+px/g, '')
        .replace('inset', '')
        .trim()
      const transparent =
        colour === '' ||
        colour === 'transparent' ||
        /,\s*0(?:\.0+)?\)$/.test(colour) ||
        /\/\s*0(?:\.0+)?\)$/.test(colour)
      return hasExtent && !transparent
    })
  })
}

/**
 * Asserts `locator` draws a visible box shadow (`drawn: true`) or none at all
 * (`drawn: false`). Polled, so a surface still animating in is retried.
 *
 * @example
 * await expectBoxShadowDrawn(card, true) // the card's ring
 */
export async function expectBoxShadowDrawn(
  locator: Locator,
  drawn: boolean,
  options: TokenContractOptions = {}
): Promise<void> {
  const prefix = options.message ?? (drawn ? 'draws a box shadow' : 'draws no box shadow')
  await expect
    .poll(async () => readBoxShadowDrawn(locator), {
      message: prefix,
      timeout: options.timeout ?? 5000,
    })
    .toBe(drawn)
}
