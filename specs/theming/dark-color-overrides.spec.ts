/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { DEFAULT_SHADCN_DARK_VALUES } from '@/domain/models/app/design/default-design.generated'
import { test, expect } from '@/specs/fixtures'
import type { Page } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for `theme.darkColors` — the authored dark-mode palette
 *
 * User Story: US-THEMING-DARK-COLOR-OVERRIDES
 * Source: src/domain/models/app/design/colors.ts (`darkColors`)
 *         src/infrastructure/css/theme/theme-generators.ts (emission)
 *
 * `theme.darkColors` mirrors `theme.colors` and supplies the values used when
 * the dark scheme is active. An authored token therefore has to re-point BOTH
 * channels the compiler emits for `theme.colors`:
 *
 *   1. `--color-X` — the Tailwind utility channel (`bg-X`, `text-X`), emitted
 *      into `@theme static`.
 *   2. `--Y`       — the role channel (shadcn's variable) consumed by the prestyled-by-default
 *      islands, emitted into a `:root` block for the subset of author keys that
 *      map to a v1 role slot (`background` -> `--background`, …).
 *
 * The role channel is the harder half: the always-present v1 token layer ships
 * its own dark cascade (`V1_ROOT_DARK`) that re-points every role variable
 * under `html:is(.dark, [data-theme='dark'])`. An author dark override that is
 * emitted at LOWER specificity (a bare `.dark {}`, or a plain `:root {}`) is
 * silently masked by it — the feature then looks implemented while changing
 * nothing. These specs therefore assert on the RENDERED computed colour, which
 * only passes if the authored value actually wins the cascade.
 *
 * The fixtures below use deliberately CHROMATIC dark values (navy, cream,
 * sage). Every value in the v1 neutral ramp is achromatic (r == g == b), so a
 * reading where the red and blue channels differ cannot have come from the
 * platform default — it can only be the authored override.
 */

/** WCAG 2.x AA threshold for normal-size text. */
const AA_SMALL_TEXT_RATIO = 4.5

/**
 * Accent fixture: a non-role accent stem
 * (`signature*`, which has no v1 role slot and so exercises the `--color-*`
 * channel only), declared with a light-optimised text value and a separate
 * dark-optimised one, over the PLATFORM dark page background.
 *
 * `signature` itself is deliberately absent from `darkColors`: a mode-invariant
 * brand fill is the documented reason a token is left out.
 */
const ACCENT_APP = {
  name: 'dark-color-overrides-accent',
  design: {
    colors: {
      signature: '#6b7f5e',
      'signature-fg': '#4a5c3f',
    },
    darkColors: {
      'signature-fg': '#b9c9ab',
    },
  },
  pages: [
    {
      id: '1',
      name: 'home',
      path: '/',
      components: [
        {
          type: 'container',
          props: { className: 'bg-background sample-bg p-8' },
          children: [
            {
              type: 'text',
              element: 'p',
              props: { className: 'text-signature-fg sample-accent-fg text-sm' },
              content: 'Accent eyebrow — contrast-safe accent TEXT role',
            },
            {
              type: 'text',
              element: 'p',
              props: { className: 'text-signature sample-accent-solid text-sm' },
              content: 'Mode-invariant brand fill',
            },
          ],
        },
      ],
    },
  ],
} as const

/**
 * Role fixture — overrides `background` / `foreground`, the two author keys
 * that DO map to v1 role slots (`--background` / `--foreground`). This is the fixture
 * that pins the cascade contract against `V1_ROOT_DARK`.
 */
const ROLE_APP = {
  name: 'dark-color-overrides-role',
  design: {
    colors: {
      background: '#ffffff',
      foreground: '#1a1a1a',
    },
    darkColors: {
      background: '#0d1b2a',
      foreground: '#e8dcc8',
    },
  },
  pages: [
    {
      id: '1',
      name: 'home',
      path: '/',
      components: [
        {
          type: 'container',
          props: { className: 'bg-background sample-bg p-8' },
          children: [
            {
              type: 'text',
              element: 'p',
              props: { className: 'text-foreground sample-fg text-sm' },
              content: 'Body copy on the authored dark surface',
            },
          ],
        },
      ],
    },
  ],
} as const

/**
 * A team workspace declaring its primary and ring in both schemes, beside a
 * sidebar. The four samples paint the sidebar's primary and ring next to the
 * app's own, through the utilities the sidebar recipe draws with. The values
 * are chromatic on purpose: base-nova's stock sidebar primary is a near-black
 * in light and a saturated blue in dark, and its ring a grey, so a reading that
 * matches the declared teal cannot have come from the registry defaults.
 */
const SIDEBAR_APP = {
  name: 'dark-color-overrides-sidebar',
  design: {
    colors: { primary: '#0f766e', ring: '#14b8a6' },
    darkColors: { primary: '#5eead4', ring: '#2dd4bf' },
  },
  pages: [
    {
      id: '1',
      name: 'home',
      path: '/',
      meta: { lang: 'en-US', title: 'Workspace', description: 'A team workspace' },
      components: [
        {
          type: 'sidebar',
          groups: [
            {
              label: 'Workspace',
              items: [
                { label: 'Inbox', href: '/' },
                { label: 'Projects', href: '/projects' },
              ],
            },
          ],
        },
        {
          type: 'container',
          children: [
            { type: 'container', props: { className: 'bg-primary sample-primary size-4' } },
            {
              type: 'container',
              props: { className: 'bg-sidebar-primary sample-sidebar-primary size-4' },
            },
            { type: 'container', props: { className: 'bg-ring sample-ring size-4' } },
            {
              type: 'container',
              props: { className: 'bg-sidebar-ring sample-sidebar-ring size-4' },
            },
          ],
        },
      ],
    },
  ],
} as const

/** The same workspace declaring no colour: the sidebar must follow the defaults. */
const UNCOLOURED_SIDEBAR_APP = {
  name: 'dark-color-overrides-sidebar-default',
  pages: SIDEBAR_APP.pages,
} as const

/** Switch the document to the dark scheme the way the no-FOUC script does. */
async function enableDarkScheme(page: Page): Promise<void> {
  await page.evaluate(() => document.documentElement.classList.add('dark'))
}

/** Read the computed `color` of a sample element as an `rgb(...)` string. */
async function readColor(page: Page, selector: string): Promise<string> {
  return page.evaluate((sel) => {
    const el = document.querySelector(sel)
    if (!el) throw new Error(`sample element not found: ${sel}`)
    return getComputedStyle(el).color
  }, selector)
}

/** Read the computed `background-color` of a sample element. */
async function readBackgroundColor(page: Page, selector: string): Promise<string> {
  return page.evaluate((sel) => {
    const el = document.querySelector(sel)
    if (!el) throw new Error(`sample element not found: ${sel}`)
    return getComputedStyle(el).backgroundColor
  }, selector)
}

/** Read a custom property off `<html>` — the role channel, read directly. */
async function readRootVar(page: Page, name: string): Promise<string> {
  return page.evaluate(
    (varName) => getComputedStyle(document.documentElement).getPropertyValue(varName).trim(),
    name
  )
}

interface ContrastReading {
  readonly ratio: number
  readonly fg: string
  readonly bg: string
}

/**
 * Read the real, browser-computed contrast ratio between two elements. Colours
 * are painted on a 1x1 canvas so the browser resolves oklch()/color() into
 * sRGB bytes, making the measurement colour-format agnostic — the same
 * approach as `specs/theming/theme-token-contrast.spec.ts`.
 */
async function measureContrast(
  page: Page,
  fgSelector: string,
  bgSelector: string
): Promise<ContrastReading> {
  return page.evaluate(
    ({ fgSel, bgSel }) => {
      const toSrgb = (colorStr: string): [number, number, number] => {
        const canvas = document.createElement('canvas')
        canvas.width = 1
        canvas.height = 1
        const ctx = canvas.getContext('2d')
        if (!ctx) throw new Error('2d canvas context unavailable')
        ctx.fillStyle = 'rgb(1, 2, 3)' // sentinel — overwritten if colorStr parses
        ctx.fillStyle = colorStr
        ctx.fillRect(0, 0, 1, 1)
        const data = ctx.getImageData(0, 0, 1, 1).data
        return [data[0] ?? 0, data[1] ?? 0, data[2] ?? 0]
      }

      // WCAG 2.x relative luminance. Defined inside the serialised callback
      // because it runs in the browser, not in the Node test process.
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

      const fgEl = document.querySelector(fgSel)
      const bgEl = document.querySelector(bgSel)
      if (!fgEl || !bgEl) throw new Error('contrast sample elements not found')

      const fg = getComputedStyle(fgEl).color
      const bg = getComputedStyle(bgEl).backgroundColor
      const l1 = relativeLuminance(toSrgb(fg))
      const l2 = relativeLuminance(toSrgb(bg))
      const [lighter, darker] = l1 >= l2 ? [l1, l2] : [l2, l1]

      return { ratio: (lighter + 0.05) / (darker + 0.05), fg, bg }
    },
    { fgSel: fgSelector, bgSel: bgSelector }
  )
}

test.describe('US-THEMING-DARK-COLOR-OVERRIDES: authored dark-mode palette', () => {
  // ============================================================================
  // SPECIFICATION TESTS (@spec)
  // ============================================================================

  test(
    'APP-THEME-DARK-COLORS-001: darkColors re-points the utility channel in dark mode and leaves light untouched',
    { tag: ['@spec', '@domain:theming'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: an app whose accent TEXT token has a separate dark value
      await startServerWithSchema(ACCENT_APP)
      await page.goto('/')

      // WHEN: the page is read in the light scheme
      const light = await readColor(page, '.sample-accent-fg')

      // THEN: the `colors` value renders — darkColors must not leak into light
      expect(light, 'light mode must render theme.colors["signature-fg"] (#4a5c3f)').toBe(
        'rgb(74, 92, 63)'
      )

      // WHEN: the dark scheme is activated
      await enableDarkScheme(page)
      const dark = await readColor(page, '.sample-accent-fg')

      // THEN: the `darkColors` value renders instead (#b9c9ab)
      expect(dark, 'dark mode must render theme.darkColors["signature-fg"] (#b9c9ab)').toBe(
        'rgb(185, 201, 171)'
      )

      // AND: the served stylesheet carries the override under the HTML-PREFIXED
      // dark selector. The computed readings above cannot distinguish selector
      // form for a token nothing else competes for — a bare `.dark {}` renders
      // identically here and only breaks once a role token is involved
      // (APP-THEME-DARK-COLORS-002). Pinning the emitted selector makes the
      // specificity contract explicit rather than incidental.
      const cssResponse = await page.request.get('/assets/output.css')
      expect(cssResponse.ok()).toBe(true)
      const css = await cssResponse.text()

      // The stylesheet contains MORE than one block with this selector — the
      // platform's own `V1_ROOT_DARK` cascade uses it too — so look for a block
      // that carries the authored token rather than the first match.
      const DARK_SELECTOR = "html:is(.dark, [data-theme='dark'])"
      const authoredBlocks = css
        .split(DARK_SELECTOR)
        .slice(1)
        .map((segment) => segment.slice(0, segment.indexOf('}')))
      expect(
        authoredBlocks.some((block) => block.includes('--color-signature-fg: #b9c9ab')),
        'the authored dark token must be emitted inside an html-prefixed dark block'
      ).toBe(true)

      // AND: it must come after the platform dark cascade. The two selectors tie
      // on specificity (0,1,1), so the authored value only wins on source order.
      // The platform dark block is found by the one declaration only it makes:
      // shadcn's `--background` at the registry snapshot's DARK value, read off
      // the generated token contract rather than copied (the light block
      // declares `--background` too, at its light value).
      const platformDarkMarker = `--background: ${DEFAULT_SHADCN_DARK_VALUES['background'] ?? ''}`
      expect(platformDarkMarker).not.toBe('--background: ')
      const platformDarkIndex = css.indexOf(platformDarkMarker)
      const authoredIndex = css.indexOf('--color-signature-fg: #b9c9ab')
      expect(platformDarkIndex, 'platform dark cascade must be present').toBeGreaterThan(-1)
      expect(
        authoredIndex,
        'the authored dark block must be emitted AFTER the platform dark cascade'
      ).toBeGreaterThan(platformDarkIndex)
    }
  )

  test(
    'APP-THEME-DARK-COLORS-002: a darkColors role key beats the platform dark cascade',
    { tag: ['@spec', '@domain:theming'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: an app overriding `background` / `foreground` — the author keys
      // that map onto the v1 role slots `--background` / `--foreground`, which the
      // always-present V1_ROOT_DARK cascade also re-points under the same
      // `html:is(.dark, [data-theme='dark'])` selector.
      await startServerWithSchema(ROLE_APP)
      await page.goto('/')
      await enableDarkScheme(page)

      // WHEN: the rendered surface and the role vars are read in dark mode
      const surface = await readBackgroundColor(page, '.sample-bg')
      const body = await readColor(page, '.sample-fg')
      const roleBg = await readRootVar(page, '--background')
      const roleFg = await readRootVar(page, '--foreground')

      // THEN: the utility channel renders the authored dark values, not the
      // platform's achromatic ramp. Every v1 ramp step has r == g == b, so a
      // chromatic reading can only be the author override.
      expect(surface, 'bg-background must render darkColors.background (#0d1b2a)').toBe(
        'rgb(13, 27, 42)'
      )
      expect(body, 'text-foreground must render darkColors.foreground (#e8dcc8)').toBe(
        'rgb(232, 220, 200)'
      )

      // THEN: the role channel is re-pointed too, so prestyled islands reading
      // `--background` / `--foreground` agree with the utility channel rather than
      // falling back to V1_ROOT_DARK's neutral ramp.
      expect(roleBg, '--background must carry the authored dark surface').toBe('#0d1b2a')
      expect(roleFg, '--foreground must carry the authored dark body colour').toBe('#e8dcc8')
    }
  )

  test(
    'APP-THEME-DARK-COLORS-003: a token omitted from darkColors keeps its light value in dark mode',
    { tag: ['@spec', '@domain:theming'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: an app whose `signature` fill is declared in `colors` but
      // deliberately NOT in `darkColors` — the documented way to express a
      // mode-invariant brand colour.
      await startServerWithSchema(ACCENT_APP)
      await page.goto('/')

      // WHEN: the dark scheme is activated
      await enableDarkScheme(page)

      // THEN: the omitted token still renders its light value, while its
      // overridden sibling has switched — proving the dark block is scoped to
      // the declared keys and does not blank the rest of the palette.
      const solid = await readColor(page, '.sample-accent-solid')
      const accentFg = await readColor(page, '.sample-accent-fg')
      expect(solid, 'signature is absent from darkColors, so it stays #6b7f5e').toBe(
        'rgb(107, 127, 94)'
      )
      expect(accentFg, 'its overridden sibling did switch, so the block is live').toBe(
        'rgb(185, 201, 171)'
      )
    }
  )

  test(
    'APP-THEME-DARK-COLORS-004: a dark-optimised accent text token meets WCAG AA on the dark page',
    { tag: ['@spec', '@domain:theming'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the accent palette — a light accent text
      // value tuned for a white page (#4a5c3f, 7.26:1 on white) and a separate
      // dark one (#b9c9ab). Reusing the light value in dark mode measures
      // 2.74:1 on the platform's dark surface, well under AA.
      await startServerWithSchema(ACCENT_APP)
      await page.goto('/')

      // WHEN: the real contrast is measured in light mode
      const light = await measureContrast(page, '.sample-accent-fg', '.sample-bg')

      // THEN: the light palette clears AA (the pairing it was tuned for)
      expect(
        light.ratio,
        `LIGHT: accent text ${light.fg} on ${light.bg} measured ${light.ratio.toFixed(2)}:1`
      ).toBeGreaterThanOrEqual(AA_SMALL_TEXT_RATIO)

      // WHEN: the dark scheme is activated and the contrast re-measured
      await enableDarkScheme(page)
      const dark = await measureContrast(page, '.sample-accent-fg', '.sample-bg')

      // THEN: the dark palette clears AA too — which is only possible if
      // `darkColors` actually reached the page. With the light value still in
      // force this reads 2.74:1 and fails.
      expect(
        dark.ratio,
        `DARK: accent text ${dark.fg} on ${dark.bg} measured ${dark.ratio.toFixed(2)}:1`
      ).toBeGreaterThanOrEqual(AA_SMALL_TEXT_RATIO)
    }
  )

  // ============================================================================
  // WHICH SCHEME A FIRST VISIT GETS
  //
  // A palette declared in `darkColors` reaches the page with no `colorScheme` line: the head script
  // that puts `.dark` on `<html>` is on every page. These specs set the system preference with
  // `emulateMedia` BEFORE the first request and never touch the class themselves — the scheme has
  // to be chosen by the page, not by the test.
  //
  // An unset `colorScheme` means `system` for EVERY app: one that declares no `darkColors` follows
  // a dark system too, onto the engine's default dark palette (`APP-THEMING-THEME-TOGGLE-009`). An
  // app designed for light only declares `colorScheme: light`, which `-007` pins against a dark
  // system.
  // ============================================================================

  test(
    'APP-THEME-DARK-COLORS-005: a declared dark palette renders under a dark system preference when no colorScheme is set',
    { tag: ['@spec', '@domain:theming'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: an app declaring a dark palette and saying nothing about which
      // scheme a visitor gets — no `colorScheme`, no `theme-toggle`
      await startServerWithSchema(ROLE_APP)

      // WHEN: a visitor whose system is set to dark opens the page
      await page.emulateMedia({ colorScheme: 'dark' })
      await page.goto('/')

      // THEN: the page runs in the dark scheme
      await expect(page.locator('html')).toHaveClass(/\bdark\b/)

      // AND: the authored dark surface is what paints, on both token channels
      expect(await readBackgroundColor(page, '.sample-bg')).toBe('rgb(13, 27, 42)')
      expect(await readRootVar(page, '--color-background')).toBe('#0d1b2a')
    }
  )

  test(
    'APP-THEME-DARK-COLORS-006: a declared dark palette stays light under a light system preference when no colorScheme is set',
    { tag: ['@spec', '@domain:theming'] },
    async ({ page, startServerWithSchema }) => {
      // The control for APP-THEME-DARK-COLORS-005: following the system must
      // mean following it BOTH ways, not switching every visitor to dark.

      // GIVEN: the same app — a dark palette, no `colorScheme`
      await startServerWithSchema(ROLE_APP)

      // WHEN: a visitor whose system is set to light opens the page
      await page.emulateMedia({ colorScheme: 'light' })
      await page.goto('/')

      // THEN: the page stays light, on the light palette
      await expect(page.locator('html')).not.toHaveClass(/\bdark\b/)
      expect(await readBackgroundColor(page, '.sample-bg')).toBe('rgb(255, 255, 255)')
    }
  )

  test(
    'APP-THEME-DARK-COLORS-007: an explicit light colorScheme keeps a declared dark palette off under a dark system preference',
    { tag: ['@spec', '@domain:theming'] },
    async ({ page, startServerWithSchema }) => {
      // Following the system is the DEFAULT, not a rule: an author who writes
      // `colorScheme: light` has decided, and the visitor system setting does
      // not overrule them.

      // GIVEN: a dark palette AND an explicit light scheme
      await startServerWithSchema({
        ...ROLE_APP,
        name: 'dark-color-overrides-forced-light',
        design: { ...ROLE_APP.design, colorScheme: 'light' },
      })

      // WHEN: a visitor whose system is set to dark opens the page
      await page.emulateMedia({ colorScheme: 'dark' })
      await page.goto('/')

      // THEN: the explicit line wins — the page stays on the light palette
      await expect(page.locator('html')).not.toHaveClass(/\bdark\b/)
      expect(await readBackgroundColor(page, '.sample-bg')).toBe('rgb(255, 255, 255)')
    }
  )

  test(
    'APP-THEME-DARK-COLORS-008: the sidebar primary and ring follow the app primary and ring — declared or default — in the light and the dark scheme',
    { tag: ['@spec', '@domain:theming'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a workspace declaring a teal primary and ring for each scheme,
      // and declaring nothing for the sidebar's own tokens
      await startServerWithSchema(SIDEBAR_APP)

      // WHEN: a visitor on a light system opens it
      await page.emulateMedia({ colorScheme: 'light' })
      await page.goto('/')

      // THEN (control): the app's own primary and ring are the declared ones
      expect(await readBackgroundColor(page, '.sample-primary')).toBe('rgb(15, 118, 110)')
      expect(await readBackgroundColor(page, '.sample-ring')).toBe('rgb(20, 184, 166)')

      // THEN: the sidebar's primary and ring are the same colours — not the
      // registry's near-black primary and grey ring
      expect(await readBackgroundColor(page, '.sample-sidebar-primary')).toBe('rgb(15, 118, 110)')
      expect(await readBackgroundColor(page, '.sample-sidebar-ring')).toBe('rgb(20, 184, 166)')

      // WHEN: the same visitor's system turns dark
      await page.emulateMedia({ colorScheme: 'dark' })
      await page.goto('/')
      await expect(page.locator('html')).toHaveClass(/\bdark\b/)

      // THEN: the sidebar follows the app's DARK primary and ring — not the
      // registry's stock blue
      expect(await readBackgroundColor(page, '.sample-primary')).toBe('rgb(94, 234, 212)')
      expect(await readBackgroundColor(page, '.sample-sidebar-primary')).toBe('rgb(94, 234, 212)')
      expect(await readBackgroundColor(page, '.sample-sidebar-ring')).toBe('rgb(45, 212, 191)')

      // WHEN: the same workspace declares no colour at all
      await startServerWithSchema(UNCOLOURED_SIDEBAR_APP)

      for (const scheme of ['light', 'dark'] as const) {
        await page.emulateMedia({ colorScheme: scheme })
        await page.goto('/')

        // THEN: the sidebar's primary and ring are the DEFAULT primary and ring
        // of the scheme — in dark, never the registry's stock blue
        expect(await readBackgroundColor(page, '.sample-sidebar-primary'), scheme).toBe(
          await readBackgroundColor(page, '.sample-primary')
        )
        expect(await readBackgroundColor(page, '.sample-sidebar-ring'), scheme).toBe(
          await readBackgroundColor(page, '.sample-ring')
        )
      }
    }
  )

  // A token the app declares with no dark value keeps its light value in dark
  // (the rule -003 states), and that must hold on BOTH channels and for the
  // PAIR: `bg-primary` and the raw `--primary` agree, in app pages and in the mounted console
  // alike. A surface kept in its light colour needs its light foreground too, or a beige accent
  // carries near-white text.

  /** A workshop's brand: a walnut primary and a linen accent, no dark palette. */
  const BRAND_ONLY_APP = {
    name: 'dark-color-overrides-brand-only',
    auth: { strategies: [{ type: 'emailAndPassword' as const }] },
    design: { colors: { primary: '#7c4a1e', accent: '#f5efe6' } },
    pages: [
      {
        id: '1',
        name: 'home',
        path: '/',
        meta: { lang: 'en-US', title: 'Workshop', description: 'A joinery workshop' },
        components: [
          { type: 'container' as const, props: { className: 'bg-primary sample-primary size-4' } },
          { type: 'container' as const, props: { className: 'bg-accent sample-accent size-4' } },
        ],
      },
    ],
  }

  /** The four role tokens of the two pairs, each read as the colour it paints. */
  const PAIR_TOKENS = [
    '--primary',
    '--primary-foreground',
    '--accent',
    '--accent-foreground',
  ] as const

  /** Paint one probe per token with the raw variable, and read each computed colour. */
  async function readTokenColors(page: Page): Promise<Record<string, string>> {
    return page.evaluate((tokens) => {
      const colors: Record<string, string> = {}
      for (const token of tokens) {
        const probe = document.createElement('div')
        probe.style.cssText = `width:4px;height:4px;background-color:var(${token})`
        document.body.append(probe)
        colors[token] = getComputedStyle(probe).backgroundColor
        probe.remove()
      }
      return colors
    }, PAIR_TOKENS)
  }

  test(
    'APP-THEME-DARK-COLORS-009: a primary and an accent declared in colors and left out of darkColors keep their light values in dark — utility, raw variable and foreground alike',
    { tag: ['@spec', '@domain:theming'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a workshop's site declaring a walnut primary and a linen accent,
      // and no dark palette
      await startServerWithSchema(BRAND_ONLY_APP)
      await page.goto('/')

      // (control) in light, the utilities and the raw variables paint the brand
      const light = await readTokenColors(page)
      expect(await readBackgroundColor(page, '.sample-primary')).toBe('rgb(124, 74, 30)')
      expect(light['--primary']).toBe('rgb(124, 74, 30)')
      expect(light['--accent']).toBe('rgb(245, 239, 230)')

      // WHEN: the dark scheme is activated
      await enableDarkScheme(page)

      // THEN: the utilities keep the brand colours — the rule stands
      expect(await readBackgroundColor(page, '.sample-primary')).toBe('rgb(124, 74, 30)')
      expect(await readBackgroundColor(page, '.sample-accent')).toBe('rgb(245, 239, 230)')

      // AND: each raw variable, and each pair's foreground, paints exactly what
      // it painted in light — never shadcn's default dark value
      expect(await readTokenColors(page)).toEqual(light)
    }
  )

  /** The workshop's admin, signed in to the console. */
  const BRAND_ADMIN = {
    email: 'atelier@example.com',
    password: 'Noyer2026!',
    name: 'Atelier Admin',
  }

  test(
    'APP-THEME-DARK-COLORS-010: in the mounted console, a primary and an accent the app declares without dark values keep their light values and their light foregrounds in dark',
    { tag: ['@spec', '@domain:theming'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: the same brand-only app, its admin signed in to the console
      await startServerWithSchema(BRAND_ONLY_APP, { adminBootstrap: BRAND_ADMIN })
      await signIn({ email: BRAND_ADMIN.email, password: BRAND_ADMIN.password })
      await page.goto('/_admin')
      await expect(page.getByTestId('welcome-greeting')).toBeVisible()

      // (control) in light, the console resolves the app's brand
      const light = await readTokenColors(page)
      expect(light['--primary']).toBe('rgb(124, 74, 30)')
      expect(light['--accent']).toBe('rgb(245, 239, 230)')

      // WHEN: the console is switched to dark
      await enableDarkScheme(page)

      // THEN: the four tokens of the two pairs paint what they painted in light
      expect(await readTokenColors(page)).toEqual(light)
    }
  )

  // ============================================================================
  // REGRESSION TEST (@regression)
  // ============================================================================

  test(
    'APP-THEME-DARK-COLORS-REGRESSION: an authored dark palette reaches both token channels and clears AA',
    { tag: ['@regression', '@domain:theming'] },
    async ({ page, startServerWithSchema, signIn }) => {
      test.setTimeout(60_000)

      await startServerWithSchema(ACCENT_APP)
      await page.goto('/')

      await test.step('APP-THEME-DARK-COLORS-001: utility channel switches in dark, light untouched', async () => {
        expect(await readColor(page, '.sample-accent-fg')).toBe('rgb(74, 92, 63)')
        await enableDarkScheme(page)
        expect(await readColor(page, '.sample-accent-fg')).toBe('rgb(185, 201, 171)')
      })

      await test.step('APP-THEME-DARK-COLORS-003: a token omitted from darkColors keeps its light value', async () => {
        expect(await readColor(page, '.sample-accent-solid')).toBe('rgb(107, 127, 94)')
      })

      await test.step('APP-THEME-DARK-COLORS-004: the dark accent text token clears WCAG AA', async () => {
        const dark = await measureContrast(page, '.sample-accent-fg', '.sample-bg')
        expect(
          dark.ratio,
          `DARK measured ${dark.ratio.toFixed(2)}:1 (fg ${dark.fg} / bg ${dark.bg})`
        ).toBeGreaterThanOrEqual(AA_SMALL_TEXT_RATIO)
      })

      await test.step('APP-THEME-DARK-COLORS-002: a role key beats the platform dark cascade', async () => {
        await startServerWithSchema(ROLE_APP)
        await page.goto('/')
        await enableDarkScheme(page)
        expect(await readBackgroundColor(page, '.sample-bg')).toBe('rgb(13, 27, 42)')
        expect(await readColor(page, '.sample-fg')).toBe('rgb(232, 220, 200)')
        expect(await readRootVar(page, '--background')).toBe('#0d1b2a')
      })

      await test.step('APP-THEME-DARK-COLORS-006: a dark palette with no colorScheme stays light for a light system', async () => {
        await page.emulateMedia({ colorScheme: 'light' })
        await page.goto('/')
        await expect(page.locator('html')).not.toHaveClass(/\bdark\b/)
        expect(await readBackgroundColor(page, '.sample-bg')).toBe('rgb(255, 255, 255)')
      })

      await test.step('APP-THEME-DARK-COLORS-007: an explicit light colorScheme wins over a dark system', async () => {
        await startServerWithSchema({
          ...ROLE_APP,
          name: 'dark-color-overrides-forced-light-reg',
          design: { ...ROLE_APP.design, colorScheme: 'light' },
        })
        await page.emulateMedia({ colorScheme: 'dark' })
        await page.goto('/')
        await expect(page.locator('html')).not.toHaveClass(/\bdark\b/)
        expect(await readBackgroundColor(page, '.sample-bg')).toBe('rgb(255, 255, 255)')
      })

      await test.step('APP-THEME-DARK-COLORS-008: the sidebar primary and ring follow the app colours in both schemes', async () => {
        await startServerWithSchema(SIDEBAR_APP)
        await page.emulateMedia({ colorScheme: 'light' })
        await page.goto('/')
        expect(await readBackgroundColor(page, '.sample-sidebar-primary')).toBe('rgb(15, 118, 110)')
        expect(await readBackgroundColor(page, '.sample-sidebar-ring')).toBe('rgb(20, 184, 166)')
        await page.emulateMedia({ colorScheme: 'dark' })
        await page.goto('/')
        expect(await readBackgroundColor(page, '.sample-sidebar-primary')).toBe('rgb(94, 234, 212)')
        expect(await readBackgroundColor(page, '.sample-sidebar-ring')).toBe('rgb(45, 212, 191)')
        await startServerWithSchema(UNCOLOURED_SIDEBAR_APP)
        await page.goto('/')
        expect(await readBackgroundColor(page, '.sample-sidebar-primary')).toBe(
          await readBackgroundColor(page, '.sample-primary')
        )
      })

      await test.step('APP-THEME-DARK-COLORS-009: a brand primary and accent without dark values keep their light values in dark, raw variables and foregrounds alike', async () => {
        await startServerWithSchema(BRAND_ONLY_APP, { adminBootstrap: BRAND_ADMIN })
        await page.emulateMedia({ colorScheme: 'light' })
        await page.goto('/')
        const light = await readTokenColors(page)
        expect(light['--primary']).toBe('rgb(124, 74, 30)')
        await enableDarkScheme(page)
        expect(await readBackgroundColor(page, '.sample-primary')).toBe('rgb(124, 74, 30)')
        expect(await readBackgroundColor(page, '.sample-accent')).toBe('rgb(245, 239, 230)')
        expect(await readTokenColors(page)).toEqual(light)
      })

      await test.step('APP-THEME-DARK-COLORS-010: the mounted console keeps the same brand pairs in dark', async () => {
        await signIn({ email: BRAND_ADMIN.email, password: BRAND_ADMIN.password })
        await page.goto('/_admin')
        await expect(page.getByTestId('welcome-greeting')).toBeVisible()
        const light = await readTokenColors(page)
        expect(light['--primary']).toBe('rgb(124, 74, 30)')
        expect(light['--accent']).toBe('rgb(245, 239, 230)')
        await enableDarkScheme(page)
        expect(await readTokenColors(page)).toEqual(light)
      })

      // ── Story: APP-THEME-DARK-COLORS-SCHEME-REGRESSION ──
      {
        // Page state outlives a story: start this one from the default viewport, media and routes.
        await page.setViewportSize({ width: 1280, height: 720 })
        await page.emulateMedia({ colorScheme: null, media: null, reducedMotion: null })
        await page.unrouteAll({ behavior: 'ignoreErrors' })

        await test.step('APP-THEME-DARK-COLORS-SCHEME-REGRESSION: a declared dark palette follows the visitor system scheme by default — APP-THEME-DARK-COLORS-005: a dark system preference renders the dark palette', async () => {
          await startServerWithSchema(ROLE_APP, { freshDatabase: true })
          await page.emulateMedia({ colorScheme: 'dark' })
          await page.goto('/')
          await expect(page.locator('html')).toHaveClass(/\bdark\b/)
          expect(await readBackgroundColor(page, '.sample-bg')).toBe('rgb(13, 27, 42)')
          expect(await readRootVar(page, '--color-background')).toBe('#0d1b2a')
        })
      }
    }
  )
})
