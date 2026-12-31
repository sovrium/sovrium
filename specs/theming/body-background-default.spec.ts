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
 * E2E Tests for the default page background
 *
 * User Story: US-THEMING-BODY-BACKGROUND-DEFAULT
 * Source: src/infrastructure/css/theme/theme-layer-generators.ts (`generateBaseLayer`)
 *         src/domain/models/app/design/index.ts (`colors.background`, `darkColors.background`)
 *
 * The page background is the theme's own: `body` paints the background token, so a page whose
 * components do not cover the viewport never shows the browser's white behind them, in the dark
 * scheme too (DEC-244 point 5).
 *
 * Oracle: a PROBE element carries `bg-background`, so its computed colour is
 * the token's resolved value in the current scheme; `body` must match it.
 * Authored fixtures use chromatic values (parchment, midnight blue), which the
 * achromatic platform ramp can never produce.
 */

/** The computed background colour of `selector`. */
const backgroundOf = (page: Page, selector: string): Promise<string> =>
  page.evaluate((sel) => {
    const element = document.querySelector(sel)
    if (!element) throw new Error(`element not found: ${sel}`)
    return getComputedStyle(element).backgroundColor
  }, selector)

/** A short welcome page — nothing on it paints a background — plus the token probe. */
const welcomePage = (): NonNullable<AppEncoded['pages']> => [
  {
    name: 'welcome',
    path: '/',
    meta: { lang: 'en-US', title: 'Welcome', description: 'The Halden staff site' },
    components: [
      { type: 'text', element: 'h1', content: 'Welcome to the Halden staff site' },
      { type: 'text', element: 'p', content: 'News, people and the handbook, in one place.' },
      {
        type: 'container',
        props: { className: 'sample-probe bg-background h-2 w-2' },
        children: [],
      },
    ],
  },
]

const TRANSPARENT = 'rgba(0, 0, 0, 0)'

test.describe('US-THEMING-BODY-BACKGROUND-DEFAULT: the page is painted in the theme background', () => {
  test(
    'APP-THEME-BODY-BG-001: a page with no background of its own is painted in the theme background colour',
    { tag: ['@spec', '@domain:theming'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a zero-config app whose welcome page paints no background
      await startServerWithSchema(
        { name: 'body-background-zero-config', pages: welcomePage() },
        { useDatabase: false }
      )

      // WHEN: a visitor opens it
      await page.goto('/')
      await expect(
        page.getByRole('heading', { name: 'Welcome to the Halden staff site' })
      ).toBeVisible()

      // THEN (control): the token resolves to a painted colour
      const token = await backgroundOf(page, '.sample-probe')
      expect(token).not.toBe(TRANSPARENT)

      // THEN: the body is painted in that colour, not left transparent
      expect(await backgroundOf(page, 'body'), 'body must paint --color-background').toBe(token)
    }
  )

  test(
    'APP-THEME-BODY-BG-002: an authored background colour paints the page, in light and in dark',
    { tag: ['@spec', '@domain:theming'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a parchment background with a midnight dark value
      await startServerWithSchema(
        {
          name: 'body-background-authored',
          design: {
            colors: { background: '#f5efe3' },
            darkColors: { background: '#1b2432' },
          },
          pages: welcomePage(),
        },
        { useDatabase: false }
      )

      // WHEN: the page is read in light mode
      await page.goto('/')
      await expect(
        page.getByRole('heading', { name: 'Welcome to the Halden staff site' })
      ).toBeVisible()

      // THEN (control): the probe resolves the authored parchment
      expect(await backgroundOf(page, '.sample-probe')).toBe('rgb(245, 239, 227)')

      // THEN: the body is parchment
      expect(await backgroundOf(page, 'body')).toBe('rgb(245, 239, 227)')

      // WHEN: the dark scheme is activated the way the no-FOUC script does it
      await page.evaluate(() => document.documentElement.classList.add('dark'))

      // THEN: the probe and the body both follow the dark value
      await expect.poll(() => backgroundOf(page, '.sample-probe')).toBe('rgb(27, 36, 50)')
      await expect.poll(() => backgroundOf(page, 'body')).toBe('rgb(27, 36, 50)')
    }
  )

  test(
    'APP-THEME-BODY-BG-003: a component that paints its own background still wins over the page default',
    { tag: ['@spec', '@domain:theming'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a parchment page whose sign-in panel paints the raised surface
      await startServerWithSchema(
        {
          name: 'body-background-override',
          design: { colors: { background: '#f5efe3', 'background-raised': '#ffffff' } },
          pages: [
            {
              name: 'sign-in',
              path: '/',
              meta: { lang: 'en-US', title: 'Sign in', description: 'Staff sign-in' },
              components: [
                {
                  type: 'container',
                  props: { className: 'sign-in-panel bg-card p-6' },
                  children: [{ type: 'text', element: 'h1', content: 'Sign in to Halden' }],
                },
              ],
            },
          ],
        },
        { useDatabase: false }
      )

      // WHEN: a visitor opens the sign-in page
      await page.goto('/')
      await expect(page.getByRole('heading', { name: 'Sign in to Halden' })).toBeVisible()

      // THEN: the panel keeps its own surface, and the page around it is parchment
      expect(await backgroundOf(page, '.sign-in-panel')).toBe('rgb(255, 255, 255)')
      expect(await backgroundOf(page, 'body')).toBe('rgb(245, 239, 227)')
    }
  )

  test(
    'APP-THEME-BODY-BG-REGRESSION: the page follows the theme background in both schemes and yields to a painted component',
    { tag: ['@regression', '@domain:theming'] },
    async ({ page, startServerWithSchema }) => {
      await test.step('APP-THEME-BODY-BG-001: the zero-config page is painted in the token', async () => {
        await startServerWithSchema(
          { name: 'body-background-zero-config', pages: welcomePage() },
          { useDatabase: false }
        )
        await page.goto('/')
        const token = await backgroundOf(page, '.sample-probe')
        expect(token).not.toBe(TRANSPARENT)
        expect(await backgroundOf(page, 'body')).toBe(token)
      })

      await test.step('APP-THEME-BODY-BG-002: the authored background paints the page in both schemes', async () => {
        await startServerWithSchema(
          {
            name: 'body-background-authored',
            design: {
              colors: { background: '#f5efe3' },
              darkColors: { background: '#1b2432' },
            },
            pages: welcomePage(),
          },
          { useDatabase: false }
        )
        await page.goto('/')
        expect(await backgroundOf(page, 'body')).toBe('rgb(245, 239, 227)')
        await page.evaluate(() => document.documentElement.classList.add('dark'))
        await expect.poll(() => backgroundOf(page, 'body')).toBe('rgb(27, 36, 50)')
      })

      await test.step('APP-THEME-BODY-BG-003: a painted panel keeps its own surface', async () => {
        await startServerWithSchema(
          {
            name: 'body-background-override',
            design: { colors: { background: '#f5efe3', 'background-raised': '#ffffff' } },
            pages: [
              {
                name: 'sign-in',
                path: '/',
                meta: { lang: 'en-US', title: 'Sign in', description: 'Staff sign-in' },
                components: [
                  {
                    type: 'container',
                    props: { className: 'sign-in-panel bg-card p-6' },
                    children: [{ type: 'text', element: 'h1', content: 'Sign in to Halden' }],
                  },
                ],
              },
            ],
          },
          { useDatabase: false }
        )
        await page.goto('/')
        expect(await backgroundOf(page, '.sign-in-panel')).toBe('rgb(255, 255, 255)')
        expect(await backgroundOf(page, 'body')).toBe('rgb(245, 239, 227)')
      })
    }
  )
})
