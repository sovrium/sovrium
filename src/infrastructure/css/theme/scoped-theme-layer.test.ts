/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  NEUTRAL_FLOOR_ROOT_DARK,
  NEUTRAL_FLOOR_ROOT_LIGHT,
  ROLE_TOKEN_BRIDGE,
  V1_ROOT_DARK,
  V1_ROOT_LIGHT,
  V1_THEME_COLOR_REGISTRATIONS,
} from './default-theme-layer'
import {
  blockBody,
  DESIGN_SCOPE_DARK_SELECTOR,
  DESIGN_SCOPE_SELECTOR,
  scopedTokenLayer,
} from './scoped-theme-layer'

/** Every shipped block this module re-emits under a scope selector. */
const SCOPED_SOURCE_BLOCKS = {
  V1_ROOT_LIGHT,
  V1_ROOT_DARK,
  ROLE_TOKEN_BRIDGE,
  V1_THEME_COLOR_REGISTRATIONS,
  NEUTRAL_FLOOR_ROOT_LIGHT,
  NEUTRAL_FLOOR_ROOT_DARK,
}

/** Count of a single character, so brace balance can be asserted directly. */
const count = (text: string, char: string): number => [...text].filter((c) => c === char).length

describe('scoped theme layer', () => {
  describe('blockBody', () => {
    // THE INVARIANT THE SLICE DEPENDS ON, pinned at build time rather than
    // guarded at runtime. `blockBody` takes everything between the FIRST `{`
    // and the LAST `}`, which is only the block's declarations while the block
    // is flat. Nest one and the scoped stylesheet loses its brace balance and
    // stops parsing — a page rendered unstyled, with no error anywhere.
    test.each(Object.entries(SCOPED_SOURCE_BLOCKS))(
      '%s is a FLAT block, so scoping it cannot unbalance the output',
      (_name, block) => {
        expect(count(block, '{')).toBe(1)
        expect(count(block, '}')).toBe(1)
        expect(blockBody(block)).not.toContain('{')
        expect(blockBody(block)).not.toContain('}')
      }
    )

    test('keeps every declaration of the block it strips', () => {
      const body = blockBody(V1_ROOT_LIGHT)
      expect(body).toContain('color-scheme: light;')
      expect(body).toContain('--sv-neutral-50:')
      expect(body).not.toContain(':root')
    })
  })

  describe('scopedTokenLayer', () => {
    const layer = scopedTokenLayer({
      design: { colors: { background: '#ff0000' }, darkColors: { background: '#001133' } },
    })

    test('emits balanced CSS', () => {
      expect(count(layer, '{')).toBe(count(layer, '}'))
      expect(count(layer, '{')).toBeGreaterThan(0)
    })

    test('never emits a :root block — the host document is what it must stay out of', () => {
      expect(layer).not.toContain(':root')
      // `@theme` is hoisted to `:root` by Tailwind, so it is the same defect
      // wearing a different spelling.
      expect(layer).not.toContain('@theme')
    })

    test('carries all THREE tiers, because the first two alone read back correctly and paint nothing', () => {
      // The ramp…
      expect(layer).toContain('--sv-neutral-50:')
      // …the role var…
      expect(layer).toContain('--background:')
      // …and the REGISTRATION every Tailwind utility actually reads. Without it
      // the role var would resolve on the scope while `--color-*` stayed
      // byte-identical to `:root`.
      expect(layer).toContain('--color-background: var(--background);')
    })

    test('re-declares color-scheme in both arms, for the native controls tokens cannot reach', () => {
      expect(layer).toContain('color-scheme: light;')
      expect(layer).toContain('color-scheme: dark;')
    })

    test('binds the author’s colours to the scope, and its dark arm to the document’s one scheme class', () => {
      expect(layer).toContain(`${DESIGN_SCOPE_SELECTOR} {`)
      expect(layer).toContain(`${DESIGN_SCOPE_DARK_SELECTOR} {`)
      expect(layer).toContain('--background: #ff0000;')
      expect(layer).toContain('--background: #001133;')
      // ONE axis: the dark arm keys off the same `.dark` class the chrome and
      // every `dark:` utility read, so chrome and scope cannot disagree. A
      // class ON the scope would let them disagree — see the module header for
      // the eighty-five light cards that produces.
      expect(DESIGN_SCOPE_DARK_SELECTOR).toBe(`.dark ${DESIGN_SCOPE_SELECTOR}`)
      // And it is the CLASS alone, never the platform's `html:is(...)` root
      // selector: that one matches `<html>` and would repaint the whole console
      // in the operator's tokens.
      expect(layer).not.toContain("html:is(.dark, [data-theme='dark'])")
    })

    test('gives the dark arm the higher specificity, so it beats the light block on the same element', () => {
      // `.dark [attr]` is (0,2,0) against the light block's (0,1,0): the dark
      // arm wins on the scope element whatever the source order.
      expect(DESIGN_SCOPE_DARK_SELECTOR.endsWith(DESIGN_SCOPE_SELECTOR)).toBe(true)
      expect(DESIGN_SCOPE_DARK_SELECTOR.length).toBeGreaterThan(DESIGN_SCOPE_SELECTOR.length)
    })

    test('swaps in the neutral floor when the theme replaces the baseline', () => {
      const replaced = scopedTokenLayer({ design: { baseline: 'replace' } })
      // The grayscale ramp's own literal, absent from the v1 warm ramp.
      expect(replaced).toContain('--sv-neutral-50: #fafafa;')
      expect(layer).not.toContain('--sv-neutral-50: #fafafa;')
    })

    test('emits nothing but the platform floor for an app that declares no theme', () => {
      const bare = scopedTokenLayer({})
      expect(bare).toContain('--color-background: var(--background);')
      expect(bare).toContain(`${DESIGN_SCOPE_SELECTOR} {`)
    })
  })

  describe('a step’s narrow-screen size', () => {
    test('emits no media query for a design whose steps declare no below', () => {
      const css = scopedTokenLayer({
        design: { typeScale: { steps: { display: { size: '56px', lineHeight: 1.1 } } } },
      })
      expect(css).not.toContain('@media')
    })

    test('rebinds the step under the scope selector, after the scope’s own rule', () => {
      const css = scopedTokenLayer({
        design: {
          typeScale: {
            steps: {
              display: {
                size: '56px',
                lineHeight: 1.1,
                below: { sm: { size: '40px', lineHeight: 1.4 } },
              },
            },
          },
          breakpoints: { sm: '600px' },
        },
      })
      const query = css.slice(css.indexOf('@media (width < 600px) {'))
      expect(css).toContain('@media (width < 600px) {')
      expect(query).toContain(`${DESIGN_SCOPE_SELECTOR} {\n      --text-display: 40px;`)
      expect(query).toContain('--text-display--line-height: 1.4;')
      expect(query).not.toContain(':root')
      expect(css.indexOf('@media')).toBeGreaterThan(css.indexOf(`${DESIGN_SCOPE_SELECTOR} {`))
    })
  })
})
