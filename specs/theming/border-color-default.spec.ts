/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import type { AppEncoded } from '@/domain/models/app'
import type { Page } from '@playwright/test'

/**
 * E2E Tests for the default border colour
 *
 * User Story: US-THEMING-BORDER-COLOR-DEFAULT
 * Source: src/infrastructure/css/theme/theme-layer-generators.ts (`generateBaseLayer`)
 *         src/domain/models/app/design/index.ts (`colors.border`, `darkColors.border`)
 *
 * The bare Tailwind class `border` sets a width and a style, never a colour.
 * Tailwind v4's preflight resets `border-color` to `currentColor`, so unless the
 * base layer re-points it, a plain `border` paints in the element's TEXT colour.
 * The contract: every element's border colour starts at the theme's border
 * token (`--color-border`), inside `@layer base`, so any colour utility still
 * wins over it.
 *
 * Oracles:
 * - A PROBE element carries `border border-border`: the utility resolves the
 *   token on its own, so the probe's computed colour is the token's resolved
 *   value in the current scheme. The bare element must match it.
 * - Every fixture gives the text a colour different from the border token, so
 *   "the border took the text colour" is always a distinguishable reading.
 * - Authored fixtures use CHROMATIC values (sand, navy, amber, steel blue);
 *   the platform neutral ramp is achromatic, so r != g != b can only come from
 *   the authored token.
 */

/** Switch the document to the dark scheme the way the no-FOUC script does. */
async function enableDarkScheme(page: Page): Promise<void> {
  await page.evaluate(() => document.documentElement.classList.add('dark'))
}

interface BorderReading {
  readonly borderColor: string
  readonly textColor: string
}

/** Read the computed top border colour and text colour of a sample element. */
async function readBorder(page: Page, selector: string): Promise<BorderReading> {
  return page.evaluate((sel) => {
    const el = document.querySelector(sel)
    if (!el) throw new Error(`sample element not found: ${sel}`)
    const style = getComputedStyle(el)
    return { borderColor: style.borderTopColor, textColor: style.color }
  }, selector)
}

/** A card with a plain `border` class plus the probe that resolves the token. */
const cardPage = (extraCard?: {
  readonly className: string
  readonly content: string
}): NonNullable<AppEncoded['pages']> => [
  {
    name: 'home',
    path: '/',
    components: [
      {
        type: 'container',
        props: { className: 'flex flex-col gap-4 p-8' },
        children: [
          {
            type: 'container',
            props: { className: 'sample-plain border rounded p-4' },
            children: [
              {
                type: 'text',
                element: 'p',
                content: 'Quarterly report — drawn with a plain border class',
              },
            ],
          },
          {
            type: 'container',
            props: { className: 'sample-probe border border-border rounded p-4' },
            children: [{ type: 'text', element: 'p', content: 'Probe — the theme border token' }],
          },
          ...(extraCard
            ? [
                {
                  type: 'container',
                  props: { className: `sample-explicit ${extraCard.className} rounded p-4` },
                  children: [{ type: 'text', element: 'p', content: extraCard.content }],
                },
              ]
            : []),
        ],
      },
    ],
  },
]

test.describe('US-THEMING-BORDER-COLOR-DEFAULT: plain borders use the theme border colour', () => {
  test(
    'APP-THEME-BORDER-001: a plain border class paints in the theme border colour, not the text colour',
    { tag: ['@spec', '@domain:theming'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a zero-config app (platform palette) with a card drawn by `border`
      await startServerWithSchema(
        { name: 'border-default-zero-config', pages: cardPage() },
        { useDatabase: false }
      )

      // WHEN: the page is opened
      await page.goto('/')
      await expect(
        page.getByText('Quarterly report — drawn with a plain border class')
      ).toBeVisible()
      const plain = await readBorder(page, '.sample-plain')
      const probe = await readBorder(page, '.sample-probe')

      // THEN: the probe proves the token and the text colour differ, so the
      // reading below can tell them apart
      expect(probe.borderColor).not.toBe(plain.textColor)

      // THEN: the plain border is the theme border token, not currentColor
      expect(plain.borderColor, 'a plain `border` must paint in --color-border').toBe(
        probe.borderColor
      )
      expect(plain.borderColor, 'a plain `border` must not paint in the text colour').not.toBe(
        plain.textColor
      )
    }
  )

  test(
    'APP-THEME-BORDER-002: an explicit border colour class still wins over the default',
    { tag: ['@spec', '@domain:theming'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: an authored palette where the border token (sand), the foreground
      // (navy) and the card's text colour (amber) are three different colours,
      // and a card that asks for `border-foreground` explicitly
      await startServerWithSchema(
        {
          name: 'border-default-explicit',
          design: {
            colors: { border: '#c8b99a', foreground: '#1e3a8a', accent: '#b45309' },
          },
          pages: cardPage({
            className: 'border border-foreground text-accent',
            content: 'Highlighted card with an explicit border colour',
          }),
        },
        { useDatabase: false }
      )

      // WHEN: the page is opened
      await page.goto('/')
      await expect(page.getByText('Highlighted card with an explicit border colour')).toBeVisible()
      const explicit = await readBorder(page, '.sample-explicit')

      // THEN: the explicit utility wins — navy, neither the sand default nor
      // the card's amber text colour
      expect(explicit.textColor).toBe('rgb(180, 83, 9)')
      expect(explicit.borderColor, '`border-foreground` must beat the base default').toBe(
        'rgb(30, 58, 138)'
      )
    }
  )

  test(
    'APP-THEME-BORDER-003: in dark mode a plain border paints in the dark palette border colour',
    { tag: ['@spec', '@domain:theming'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: an authored border token with a separate dark value, and text
      // colours distinct from both
      await startServerWithSchema(
        {
          name: 'border-default-dark',
          design: {
            colors: { border: '#c8b99a', foreground: '#1e3a8a' },
            darkColors: { border: '#3d5a80', foreground: '#e8dcc8' },
          },
          pages: cardPage(),
        },
        { useDatabase: false }
      )
      await page.goto('/')
      await expect(
        page.getByText('Quarterly report — drawn with a plain border class')
      ).toBeVisible()

      // WHEN: the page is read in light mode
      const light = await readBorder(page, '.sample-plain')

      // THEN: the plain border is the light border token (sand)
      expect(light.borderColor, 'light: plain border must be colors.border').toBe(
        'rgb(200, 185, 154)'
      )

      // WHEN: the dark scheme is activated
      await enableDarkScheme(page)

      // THEN: the probe confirms the dark token resolves to steel blue …
      await expect
        .poll(async () => (await readBorder(page, '.sample-probe')).borderColor)
        .toBe('rgb(61, 90, 128)')

      // THEN: … and the plain border follows it, not the dark text colour
      const dark = await readBorder(page, '.sample-plain')
      expect(dark.textColor).not.toBe('rgb(61, 90, 128)')
      expect(dark.borderColor, 'dark: plain border must be darkColors.border').toBe(
        'rgb(61, 90, 128)'
      )
    }
  )

  test(
    'APP-THEME-BORDER-REGRESSION: plain borders follow the theme border colour in both schemes and yield to explicit classes',
    { tag: ['@regression', '@domain:theming'] },
    async ({ page, startServerWithSchema }) => {
      await startServerWithSchema(
        {
          name: 'border-default-regression',
          design: {
            colors: { border: '#c8b99a', foreground: '#1e3a8a', accent: '#b45309' },
            darkColors: { border: '#3d5a80', foreground: '#e8dcc8' },
          },
          pages: cardPage({
            className: 'border border-foreground text-accent',
            content: 'Highlighted card with an explicit border colour',
          }),
        },
        { useDatabase: false }
      )
      await page.goto('/')
      await expect(
        page.getByText('Quarterly report — drawn with a plain border class')
      ).toBeVisible()

      await test.step('APP-THEME-BORDER-001: a plain border paints in the theme border colour', async () => {
        const plain = await readBorder(page, '.sample-plain')
        const probe = await readBorder(page, '.sample-probe')
        expect(plain.borderColor).toBe(probe.borderColor)
        expect(plain.borderColor).toBe('rgb(200, 185, 154)')
        expect(plain.borderColor).not.toBe(plain.textColor)
      })

      await test.step('APP-THEME-BORDER-002: an explicit border colour class still wins', async () => {
        const explicit = await readBorder(page, '.sample-explicit')
        expect(explicit.borderColor).toBe('rgb(30, 58, 138)')
      })

      await test.step('APP-THEME-BORDER-003: in dark mode a plain border follows the dark palette', async () => {
        await enableDarkScheme(page)
        await expect
          .poll(async () => (await readBorder(page, '.sample-plain')).borderColor)
          .toBe('rgb(61, 90, 128)')
      })
    }
  )
})
