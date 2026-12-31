/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import {
  DEFAULT_SHADCN_DARK_VALUES,
  DEFAULT_SHADCN_LIGHT_VALUES,
} from '@/domain/models/app/design/default-design.generated'
import { test, expect } from '@/specs/fixtures'
import { expectTokenBound, expectTokenNotBound } from '@/specs/fixtures/token-contract'
import type { Page } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * E2E specs for the DEFAULT theme minting the shadcn-convention alias utilities.
 *
 * Source story: docs/user-stories/as-developer/theming/default-theme-alias-utilities.md
 *   → US-THEMING-DEFAULT-THEME-ALIAS-UTILITIES
 * Decision: DEC-060
 *
 * An author's `design.colors` accepts shadcn-convention keys (`primary-foreground`, `card`,
 * `muted-foreground`, …). The DEFAULT theme layer mints the same shadcn-convention utilities
 * (`text-primary-foreground`, `bg-card`, `text-muted-foreground`, …) on the same role tokens —
 * shadcn's own variables (`--primary`, `--card`, …) — so they resolve in both modes. A utility
 * that minted nothing would leave a button's text inheriting `--foreground`, which in dark is
 * near-white on a near-white `--primary`.
 *
 * These specs render a page on the DEFAULT theme (no `theme` block) and measure the
 * REAL browser-computed contrast (canvas → sRGB → WCAG relative-luminance ratio),
 * the same colour-format-agnostic harness as `theme-token-contrast.spec.ts`.
 */

const AA_SMALL_TEXT_RATIO = 4.5

// A page on the DEFAULT theme exercising shadcn-convention utilities. The marker
// classes (`page-bg`, `primary-surface`, `primary-fg`, `control-primary-fg`,
// `card-surface`, `card-fg`) are DOM hooks only — they are not Tailwind utilities.
const ALIAS_APP = {
  name: 'default-theme-alias-utilities',
  pages: [
    {
      id: '1',
      name: 'home',
      path: '/',
      components: [
        {
          type: 'container',
          props: { className: 'bg-background page-bg p-8' },
          children: [
            // Primary "button" surface authored with shadcn names.
            {
              type: 'container',
              props: { className: 'bg-primary primary-surface px-4 py-2 rounded-md' },
              children: [
                {
                  type: 'text',
                  element: 'span',
                  props: { className: 'text-primary-foreground primary-fg text-sm' },
                  content: 'New post',
                },
              ],
            },
            // Control: the v1 name `text-primary-foreground` — the alias must resolve to the
            // SAME computed colour as this.
            {
              type: 'text',
              element: 'span',
              props: { className: 'text-primary-foreground control-primary-fg text-sm' },
              content: 'New post',
            },
            // Card surface with a foreground label (the "Sign out" surface).
            {
              type: 'container',
              props: { className: 'bg-card card-surface p-4 rounded-md' },
              children: [
                {
                  type: 'text',
                  element: 'span',
                  props: { className: 'text-foreground card-fg text-sm' },
                  content: 'Sign out',
                },
              ],
            },
          ],
        },
      ],
    },
  ],
} as const

interface ContrastReading {
  readonly ratio: number
  readonly fg: string
  readonly bg: string
}

/**
 * Reads the real, browser-computed contrast ratio between a foreground element's
 * text `color` and a background element's `background-color`.
 */
async function readContrast(
  page: Page,
  fgSelector: string,
  bgSelector: string
): Promise<ContrastReading> {
  return page.evaluate(
    ({ fgSelector, bgSelector }) => {
      // Paint a CSS colour string on a 1x1 canvas and read back the sRGB bytes —
      // Chromium parses oklch()/color() as fillStyle, so this resolves ANY computed
      // colour format into sRGB.
      const toSrgb = (colorStr: string): [number, number, number] => {
        const canvas = document.createElement('canvas')
        canvas.width = 1
        canvas.height = 1
        const ctx = canvas.getContext('2d')
        if (!ctx) throw new Error('2d canvas context unavailable')
        ctx.fillStyle = 'rgb(1, 2, 3)'
        ctx.fillStyle = colorStr
        ctx.fillRect(0, 0, 1, 1)
        const data = ctx.getImageData(0, 0, 1, 1).data
        return [data[0] ?? 0, data[1] ?? 0, data[2] ?? 0]
      }

      // eslint-disable-next-line unicorn/consistent-function-scoping
      const relativeLuminance = ([r, g, b]: [number, number, number]): number => {
        // eslint-disable-next-line unicorn/consistent-function-scoping
        const channel = (v: number): number => {
          const s = v / 255
          // eslint-disable-next-line unicorn/numeric-separators-style -- WCAG constant
          return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4)
        }
        return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b)
      }

      const fgEl = document.querySelector(fgSelector)
      const bgEl = document.querySelector(bgSelector)
      if (!fgEl || !bgEl) throw new Error('contrast sample elements not found')

      const fg = getComputedStyle(fgEl).color
      const bg = getComputedStyle(bgEl).backgroundColor
      const l1 = relativeLuminance(toSrgb(fg))
      const l2 = relativeLuminance(toSrgb(bg))
      const [lighter, darker] = l1 >= l2 ? [l1, l2] : [l2, l1]
      return { ratio: (lighter + 0.05) / (darker + 0.05), fg, bg }
    },
    { fgSelector, bgSelector }
  )
}

/**
 * The computed background colour a CSS custom property resolves to on this
 * page, read through a throwaway probe — so a surface is compared against the
 * token contract in the browser's own serialization, never a copied literal.
 */
async function readVarBackground(page: Page, variable: string): Promise<string> {
  return page.evaluate((name) => {
    const probe = document.createElement('span')
    probe.style.backgroundColor = `var(${name})`
    document.body.append(probe)
    const colour = getComputedStyle(probe).backgroundColor
    probe.remove()
    return colour
  }, variable)
}

/**
 * Whether the pinned registry snapshot paints `card` apart from `background`
 * in a scheme. base-nova neutral ships the two EQUAL in light (both white) and
 * apart in dark, so "the card is distinct" is a property of the snapshot, not
 * of the alias — the specs below assert distinctness exactly where the
 * snapshot declares it, and equality where it does not.
 */
const SNAPSHOT_CARD_IS_DISTINCT = {
  light: DEFAULT_SHADCN_LIGHT_VALUES['card'] !== DEFAULT_SHADCN_LIGHT_VALUES['background'],
  dark: DEFAULT_SHADCN_DARK_VALUES['card'] !== DEFAULT_SHADCN_DARK_VALUES['background'],
} as const

/** Reads one computed style property from a selector. */
async function readComputed(page: Page, selector: string, prop: string): Promise<string> {
  return page.evaluate(
    ({ selector, prop }) => {
      const el = document.querySelector(selector)
      if (!el) throw new Error(`element not found: ${selector}`)
      return getComputedStyle(el).getPropertyValue(prop)
    },
    { selector, prop }
  )
}

test.describe('US-THEMING-DEFAULT-THEME-ALIAS-UTILITIES: default theme mints shadcn-convention alias utilities', () => {
  // ==========================================================================
  // @spec tests
  // ==========================================================================

  test(
    'APP-THEME-ALIAS-001: bg-primary + text-primary-foreground meets WCAG AA in LIGHT mode on the default theme',
    { tag: ['@spec', '@domain:theming'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a page on the default theme in light mode
      await startServerWithSchema(ALIAS_APP)
      await page.goto('/')

      // WHEN: the contrast between the primary-foreground text and the primary surface is measured
      const light = await readContrast(page, '.primary-fg', '.primary-surface')

      // THEN: the shadcn `text-primary-foreground` resolves and the button clears AA
      expect(
        light.ratio,
        `text-primary-foreground (${light.fg}) on bg-primary (${light.bg}) must meet WCAG AA ` +
          `(>= ${AA_SMALL_TEXT_RATIO}:1) in LIGHT mode — measured ${light.ratio.toFixed(2)}:1`
      ).toBeGreaterThanOrEqual(AA_SMALL_TEXT_RATIO)
    }
  )

  test(
    'APP-THEME-ALIAS-002: bg-primary + text-primary-foreground meets WCAG AA in DARK mode on the default theme',
    { tag: ['@spec', '@domain:theming'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a page on the default theme switched to dark mode
      await startServerWithSchema(ALIAS_APP)
      await page.goto('/')
      await page.evaluate(() => document.documentElement.classList.add('dark'))

      // WHEN: the primary-button contrast is measured
      const dark = await readContrast(page, '.primary-fg', '.primary-surface')

      // THEN: it clears AA: the text is not the inherited near-white on the near-white dark primary
      // surface
      expect(
        dark.ratio,
        `text-primary-foreground (${dark.fg}) on bg-primary (${dark.bg}) must meet WCAG AA ` +
          `(>= ${AA_SMALL_TEXT_RATIO}:1) in DARK mode — measured ${dark.ratio.toFixed(2)}:1`
      ).toBeGreaterThanOrEqual(AA_SMALL_TEXT_RATIO)
    }
  )

  test(
    'APP-THEME-ALIAS-003: text-primary-foreground mints a computed colour equal to text-primary-foreground (the alias resolves, not no-op)',
    { tag: ['@spec', '@domain:theming'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a page on the default theme with both the shadcn name and the v1 name
      await startServerWithSchema(ALIAS_APP)
      await page.goto('/')

      // WHEN: the two computed text colours are read
      const aliasColor = await readComputed(page, '.primary-fg', 'color')
      const v1Color = await readComputed(page, '.control-primary-fg', 'color')

      // THEN: `text-primary-foreground` mints a non-empty colour equal to the v1
      // `text-primary-foreground` — proving the utility resolves to the same role token,
      // rather than no-op-ing (which would leave the two colours different because
      // the alias element falls back to the inherited foreground).
      expect(aliasColor.trim().length).toBeGreaterThan(0)
      expect(aliasColor).toBe(v1Color)
    }
  )

  test(
    'APP-THEME-ALIAS-004: bg-card mints the --card surface, set apart from bg-background wherever the snapshot sets it apart, and its foreground meets AA in dark mode',
    { tag: ['@spec', '@domain:theming'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a page on the default theme with a bg-card surface and a bg-background page
      await startServerWithSchema(ALIAS_APP)
      await page.goto('/')

      // WHEN: the card and page backgrounds are read, beside what `--card` resolves to
      const cardBg = await readComputed(page, '.card-surface', 'background-color')
      const pageBg = await readComputed(page, '.page-bg', 'background-color')
      const cardToken = await readVarBackground(page, '--card')

      // THEN: `bg-card` mints a non-transparent surface painted from `--card`
      expect(cardBg).not.toBe('rgba(0, 0, 0, 0)')
      expect(cardBg).not.toBe('transparent')
      expect(cardBg).toBe(cardToken)

      // AND: in light, the card sits apart from the page exactly when the
      // registry snapshot sets `card` apart from `background` — base-nova
      // neutral paints both white, so the truthful reading there is equality.
      expect(
        cardBg !== pageBg,
        `light: bg-card (${cardBg}) vs bg-background (${pageBg}) must be apart iff the snapshot sets them apart`
      ).toBe(SNAPSHOT_CARD_IS_DISTINCT.light)

      // WHEN: the dark scheme is activated
      await page.evaluate(() => document.documentElement.classList.add('dark'))
      const darkCardBg = await readComputed(page, '.card-surface', 'background-color')
      const darkPageBg = await readComputed(page, '.page-bg', 'background-color')

      // THEN: the card follows `--card` into dark, and is set apart from the
      // page wherever the snapshot sets it apart (base-nova neutral: in dark).
      expect(darkCardBg).toBe(await readVarBackground(page, '--card'))
      expect(
        darkCardBg !== darkPageBg,
        `dark: bg-card (${darkCardBg}) vs bg-background (${darkPageBg}) must be apart iff the snapshot sets them apart`
      ).toBe(SNAPSHOT_CARD_IS_DISTINCT.dark)

      // AND: the card foreground clears AA against the card surface in dark mode
      const dark = await readContrast(page, '.card-fg', '.card-surface')
      expect(
        dark.ratio,
        `text-foreground (${dark.fg}) on bg-card (${dark.bg}) must meet WCAG AA ` +
          `(>= ${AA_SMALL_TEXT_RATIO}:1) in DARK mode — measured ${dark.ratio.toFixed(2)}:1`
      ).toBeGreaterThanOrEqual(AA_SMALL_TEXT_RATIO)
    }
  )

  test(
    'APP-THEME-ALIAS-005: the default theme mints every status colour at its readable ink — success, warning and info at their `-fg` strength, error as destructive — in light and dark',
    { tag: ['@spec', '@domain:theming'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a deployment-status panel on the default theme, one line per
      // status written with the bare status utilities, and a banner painted
      // with the info colour
      const statusLine = (className: string, content: string) => ({
        type: 'text' as const,
        element: 'span' as const,
        props: { 'data-testid': className, className },
        content,
      })
      await startServerWithSchema({
        name: 'deploy-status',
        pages: [
          {
            name: 'status',
            path: '/',
            meta: { lang: 'en-US', title: 'Deploys', description: 'Deployment status' },
            components: [
              statusLine('text-success', 'Production deploy succeeded'),
              statusLine('text-warning', 'Staging certificate expires in 6 days'),
              statusLine('text-error', 'Preview build failed'),
              statusLine('text-info', 'Maintenance window on Sunday at 02:00'),
              {
                type: 'container' as const,
                props: { 'data-testid': 'bg-info', className: 'bg-info h-4 w-32' },
              },
            ],
          },
        ],
      })
      await page.goto('/')

      for (const scheme of ['light', 'dark'] as const) {
        // WHEN: the panel is read in each colour scheme
        if (scheme === 'dark') {
          await page.evaluate(() => document.documentElement.classList.add('dark'))
        }
        const message = (what: string) => `${what} (${scheme})`

        // THEN: success and warning ink in their readable `-fg` strength, not
        // the `-solid` strength that fills a button — one rule for every
        // status colour, the one a chart bar in the same tone follows
        await expectTokenBound(page.getByTestId('text-success'), 'color', ['--color-success-fg'], {
          message: message('text-success paints --color-success-fg'),
        })
        await expectTokenNotBound(
          page.getByTestId('text-success'),
          'color',
          ['--color-success-solid'],
          { message: message('text-success does not paint --color-success-solid') }
        )
        await expectTokenBound(page.getByTestId('text-warning'), 'color', ['--color-warning-fg'], {
          message: message('text-warning paints --color-warning-fg'),
        })

        // AND: error keeps aliasing the destructive role
        await expectTokenBound(page.getByTestId('text-error'), 'color', ['--destructive'], {
          message: message('text-error paints --destructive'),
        })

        // AND: info follows the same rule — the utility resolves, to its `-fg` ink
        await expectTokenBound(page.getByTestId('text-info'), 'color', ['--color-info-fg'], {
          message: message('text-info paints --color-info-fg'),
        })
        await expectTokenBound(
          page.getByTestId('bg-info'),
          'background-color',
          ['--color-info-fg'],
          {
            message: message('bg-info paints --color-info-fg'),
          }
        )
      }
    }
  )

  // ==========================================================================
  // @regression — alias utilities resolve and clear AA in both modes
  // ==========================================================================

  test(
    'APP-THEME-ALIAS-REGRESSION: default-theme shadcn utilities resolve and clear WCAG AA in both light and dark',
    { tag: ['@regression', '@domain:theming'] },
    async ({ page, startServerWithSchema }) => {
      await startServerWithSchema(ALIAS_APP)
      await page.goto('/')

      await test.step('APP-THEME-ALIAS-003: text-primary-foreground resolves to the primary-fg token', async () => {
        const aliasColor = await readComputed(page, '.primary-fg', 'color')
        const v1Color = await readComputed(page, '.control-primary-fg', 'color')
        expect(aliasColor).toBe(v1Color)
      })

      await test.step('APP-THEME-ALIAS-001: primary button clears AA in light mode', async () => {
        const light = await readContrast(page, '.primary-fg', '.primary-surface')
        expect(light.ratio, `LIGHT ${light.ratio.toFixed(2)}:1`).toBeGreaterThanOrEqual(
          AA_SMALL_TEXT_RATIO
        )
      })

      await test.step('APP-THEME-ALIAS-004: bg-card mints the --card surface, apart from the page where the snapshot sets it apart', async () => {
        const cardBg = await readComputed(page, '.card-surface', 'background-color')
        const pageBg = await readComputed(page, '.page-bg', 'background-color')
        expect(cardBg).not.toBe('rgba(0, 0, 0, 0)')
        expect(cardBg).toBe(await readVarBackground(page, '--card'))
        expect(cardBg !== pageBg).toBe(SNAPSHOT_CARD_IS_DISTINCT.light)
      })

      await test.step('APP-THEME-ALIAS-002: primary button clears AA in dark mode', async () => {
        await page.evaluate(() => document.documentElement.classList.add('dark'))
        const dark = await readContrast(page, '.primary-fg', '.primary-surface')
        expect(dark.ratio, `DARK ${dark.ratio.toFixed(2)}:1`).toBeGreaterThanOrEqual(
          AA_SMALL_TEXT_RATIO
        )
      })

      await test.step('APP-THEME-ALIAS-005: every status colour mints its readable ink — `-fg` for success, warning and info, destructive for error', async () => {
        // Reboot: a status panel written with the bare status utilities
        const line = (className: string) => ({
          type: 'text' as const,
          element: 'span' as const,
          props: { 'data-testid': className, className },
          content: className,
        })
        await startServerWithSchema(
          {
            name: 'deploy-status',
            pages: [
              {
                name: 'status',
                path: '/',
                meta: { lang: 'en-US', title: 'Deploys', description: 'Deployment status' },
                components: [
                  line('text-success'),
                  line('text-warning'),
                  line('text-error'),
                  line('text-info'),
                  {
                    type: 'container' as const,
                    props: { 'data-testid': 'bg-info', className: 'bg-info h-4 w-32' },
                  },
                ],
              },
            ],
          },
          { freshDatabase: true }
        )
        await page.goto('/')
        for (const scheme of ['light', 'dark'] as const) {
          if (scheme === 'dark') {
            await page.evaluate(() => document.documentElement.classList.add('dark'))
          }
          const at = (what: string) => ({ message: `${what} (${scheme})` })
          await expectTokenBound(
            page.getByTestId('text-success'),
            'color',
            ['--color-success-fg'],
            at('text-success')
          )
          await expectTokenNotBound(
            page.getByTestId('text-success'),
            'color',
            ['--color-success-solid'],
            at('text-success is not solid')
          )
          await expectTokenBound(
            page.getByTestId('text-warning'),
            'color',
            ['--color-warning-fg'],
            at('text-warning')
          )
          await expectTokenBound(
            page.getByTestId('text-error'),
            'color',
            ['--destructive'],
            at('text-error')
          )
          await expectTokenBound(
            page.getByTestId('text-info'),
            'color',
            ['--color-info-fg'],
            at('text-info')
          )
          await expectTokenBound(
            page.getByTestId('bg-info'),
            'background-color',
            ['--color-info-fg'],
            at('bg-info')
          )
        }
      })
    }
  )
})
