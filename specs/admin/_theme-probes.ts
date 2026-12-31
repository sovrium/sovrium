/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Shared probes for asserting WHOSE theme is painting a given document.
 *
 * The channels were established by MEASURING a running console rather than by reasoning about
 * the cascade, because the obvious probe is wrong, and a second spec file re-deriving it would
 * land on the same wrong answer. `specs/admin/dashboard/console-design-cascade.spec.ts` is
 * their first reader.
 *
 * ─── WHICH CHANNELS ARE HONEST, AND WHICH LOOK HONEST AND ARE NOT ───────────
 *
 * Measured on `/_admin` and `/_admin/analytics` with an app declaring
 * `background: #ff0000`, `foreground: #0000ff`, `primary: #ff00ff`:
 *
 *   getComputedStyle(document.documentElement)
 *     --background  = #ff0000            ← operator's, repointed
 *     --foreground  = #0000ff            ← operator's, repointed
 *     --primary     = #ff00ff            ← operator's, repointed
 *     --card        = oklch(0.995 0 0)   ← platform default (undeclared)
 *   body   → background rgba(0,0,0,0)      ← TRANSPARENT. PROVES NOTHING.
 *   body   → color      rgb(0,0,255)       ← honest
 *   main   → color      rgb(0,0,255)       ← honest
 *   main > div → background rgb(255,0,0)   ← honest, genuinely painted
 *
 * **Never assert a console surface's `body` background.** The console puts no
 * background utility on `body`, so the value is transparent whatever the theme
 * does, and the assertion passes forever.
 *
 * The three honest channels are the RESOLVED ROLE TOKEN, the INHERITED TEXT
 * COLOUR, and a GENUINELY PAINTED element.
 *
 * ─── WHY A CUSTOM PROPERTY IS ADMISSIBLE HERE ───────────────────────────────
 *
 * `getComputedStyle().getPropertyValue()` returns the RESOLVED CASCADE VALUE,
 * not served stylesheet text. It is computed style, and it is the most direct
 * statement of the mechanism `COLOR_TO_SV_TOKEN` drives — which is why it is
 * preferred over a `toContain` over the CSS body, an assertion that can pass
 * while the browser still paints the wrong colour.
 */

import { expect } from '@/specs/fixtures'
import type { Page } from '@playwright/test'

/**
 * The loud override, as authored (`#rrggbb`) and as the browser reports it
 * (`rgb(...)`). Both spellings are needed: CSS custom properties resolve to
 * the authored token text, while painted colours come back normalised.
 */
export const LOUD_BACKGROUND_HEX = '#ff0000'
export const LOUD_FOREGROUND_HEX = '#0000ff'
export const LOUD_PRIMARY_HEX = '#ff00ff'
export const LOUD_BACKGROUND_RGB = 'rgb(255, 0, 0)'
export const LOUD_FOREGROUND_RGB = 'rgb(0, 0, 255)'

/** A resolved CSS custom property on the document root. */
export const resolvedToken = (page: Page, token: string): Promise<string> =>
  page.evaluate(
    (name) => globalThis.getComputedStyle(document.documentElement).getPropertyValue(name).trim(),
    token
  )

/**
 * The marker on the subtree that carries the OPERATOR's design system inside a
 * console document.
 *
 * ─── WHY A DATA ATTRIBUTE AND NOT THE `.ds-app-scope` CLASS ─────────────────
 *
 * The class is the CSS mechanism — the selector the scoped token layer is
 * emitted under. A spec that addressed it would be asserting how the theming
 * is implemented, and would go red the day the layer is emitted under a
 * different selector while behaving identically. The data attribute is the
 * page's own statement of "the operator's system is drawn from here down",
 * which is the fact every assertion in this file actually needs.
 */
export const APP_SCOPE = '[data-design-app-scope]'

/**
 * A resolved CSS custom property ON AN ELEMENT rather than on the document
 * root.
 *
 * ─── THIS IS THE PROBE THAT DISTINGUISHES THEMED FROM HALF-THEMED ───────────
 *
 * The chrome and the preview share ONE document: there is ONE root and two subtrees, so
 * "whose theme is this" is a question about a NODE.
 *
 * The failure this exists to catch shows on `/_admin` itself with a wrapper that
 * re-declares only `--background` around an element classed `bg-background`:
 *
 *   --background          read on the wrapper → "#ff0000"          (looks correct)
 *   class="bg-background" painted         → oklch(0.985 0 0)   (STALE)
 *   --color-background at :root           → oklch(0.985 0 0)
 *   --color-background on the wrapper     → oklch(0.985 0 0)   (BYTE-IDENTICAL)
 *
 * `src/infrastructure/css/theme/default-theme-layer.ts` is why: it declares
 * `--color-<role>: var(--<role>)` once at `:root`, so the role variable RESOLVES
 * there and inherits into the wrapper as a literal. Every Tailwind utility
 * reads `--color-*`, so every utility inside a role-variable-only wrapper paints the
 * chrome's colours under a correct-looking token readback.
 *
 * A scope is therefore correct only when `--color-*` read ON IT differs from
 * `--color-*` read at `:root`. That is this probe's whole reason to exist.
 */
export const resolvedTokenOn = (page: Page, selector: string, token: string): Promise<string> =>
  page
    .locator(selector)
    .first()
    .evaluate(
      (element, name) => globalThis.getComputedStyle(element).getPropertyValue(name).trim(),
      token
    )

/** The computed text colour of the first element matching `selector`. */
export const computedColor = (page: Page, selector: string): Promise<string> =>
  page
    .locator(selector)
    .first()
    .evaluate((element) => globalThis.getComputedStyle(element).color)

/** The computed background colour of the first element matching `selector`. */
export const computedBackground = (page: Page, selector: string): Promise<string> =>
  page
    .locator(selector)
    .first()
    .evaluate((element) => globalThis.getComputedStyle(element).backgroundColor)

/**
 * The computed background colour of the admin shell's content column — the
 * CHROME's counterpart to `[data-testid="preview-surface"]`.
 *
 * ─── WHY THIS ELEMENT ───────────────────────────────────────────────────────
 *
 * The content column of the `console-shell` block (`#admin-surface-content`,
 * the SPA swap target and the console's scroll container) carries
 * `bg-background` — the SAME utility as the preview surface
 * (`design-system-preview-surface.ts`). The preview renders flat inside the console
 * document, so one page holds two elements with identical classes that must resolve to
 * DIFFERENT colours. That is the two-subtree claim in the strongest form available, and
 * it needs no new markup to assert.
 *
 * It is not read off the PARENT of `#admin-surface-content`: the block's root is a bare
 * flex row with no background of its own (measured `rgba(0, 0, 0, 0)`); the column is
 * the outermost element that paints the console's ground beside the sidebar, which
 * paints its own (`bg-sidebar`). Asserting a class list instead would be asserting the
 * styling, which is the thing under test.
 *
 * Never substitute `body`: measured `rgba(0, 0, 0, 0)`, because the console
 * puts no background utility on it. See the channel table above.
 */
export const computedShellBackground = (page: Page): Promise<string> =>
  page
    .locator('#admin-surface-content')
    .evaluate((element) => globalThis.getComputedStyle(element).backgroundColor)

/**
 * Assert the operator's own page still renders in the operator's theme.
 *
 * THE POSITIVE CONTROL every isolation assertion needs. Without it, "the
 * console is not red" is also satisfied by a build where authored theming
 * stopped reaching the browser at all — the assertion passes for the worst
 * possible reason. Any spec asserting an absence of the operator's colours
 * must pair it with this.
 */
export const expectOperatorPageStillThemed = async (page: Page): Promise<void> => {
  await page.goto('/')
  await expect(page.getByTestId('operator-surface')).toBeVisible()
  expect(await computedBackground(page, '[data-testid="operator-surface"]')).toBe(
    LOUD_BACKGROUND_RGB
  )
}

/**
 * An auth-enabled app declaring the loud palette at `design.colors`
 * position, plus one operator page painting from the same role tokens.
 *
 * All three colour keys are entries in `COLOR_TO_SV_TOKEN` — which is exactly
 * why they reach the console's chrome. A non-role accent like `signature`
 * would prove nothing: it mints only `--color-signature`, which the console
 * never reads.
 *
 * ─── THE LOUDNESS IS THE ANTI-VACUITY DEVICE, NOT A JOKE ────────────────────
 *
 * Pure red, pure blue, pure magenta are chosen because no Sovrium default is
 * within a mile of them. A fixture that declared a role the platform happens to
 * inherit unchanged would let "the scope resolves the operator's value" pass
 * against a scope that resolves nothing at all — the two values would simply
 * coincide. A real app may keep the platform's own primary, so it is exactly the wrong
 * fixture for a theming assertion. Any new channel added here must keep that property:
 * assert on a token whose declared value cannot be reached by inheriting.
 *
 * `name` is a parameter so two spec files can boot structurally identical apps
 * without sharing a database identity.
 */
export const buildLoudlyThemedApp = (name: string) => ({
  name,
  auth: { strategies: [{ type: 'emailAndPassword' }] as const },
  design: {
    colors: {
      background: LOUD_BACKGROUND_HEX,
      foreground: LOUD_FOREGROUND_HEX,
      primary: LOUD_PRIMARY_HEX,
    },
  },
  pages: [
    {
      id: '1',
      name: 'home',
      path: '/',
      components: [
        {
          type: 'text' as const,
          element: 'p' as const,
          props: { className: 'bg-background text-foreground', 'data-testid': 'operator-surface' },
          content: 'Operator surface',
        },
      ],
    },
  ],
})
