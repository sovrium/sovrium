/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import type { AppEncoded } from '@/domain/models/app'
import type { Locator } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for the runtime theme toggle
 *
 * User Story: US-THEMING-THEME-TOGGLE
 * Source: src/domain/models/app/design/index.ts (theme.colorScheme),
 *         the `theme-toggle` component
 *
 * These tests lock the toggle, persistence, system-preference default,
 * no-FOUC, and colorScheme contract.
 *
 * APP-THEMING-THEME-TOGGLE-007: the no-FOUC detection
 * (`needsColorSchemeScript` in theme-color-scheme.ts) descends into referenced
 * `app.components` templates — a `theme-toggle` hosted inside a shared
 * site-header template triggers the color-scheme boot script, so a persisted
 * dark choice re-applies on the next page load.
 *
 * 008 and 009 pin the engine-wide default: EVERY page emits the boot script,
 * and an app that declares no `design.colorScheme` follows the visitor's system
 * scheme — onto the engine's default dark palette when it declares no
 * `darkColors` of its own. An app designed for light only says so with
 * `design.colorScheme: light`.
 */

const TOGGLE_APP: AppEncoded = {
  name: 'theme-toggle-app',
  pages: [
    {
      id: '1',
      name: 'home',
      path: '/',
      components: [{ type: 'theme-toggle' }, { type: 'text', element: 'h1', content: 'Welcome' }],
    },
    {
      id: '2',
      name: 'about',
      path: '/about',
      components: [{ type: 'theme-toggle' }, { type: 'text', element: 'h1', content: 'About' }],
    },
  ],
} as AppEncoded

/** A header pair: the text toggle and the icon toggle, neither styled by the author. */
const TOGGLE_VARIANTS_APP: AppEncoded = {
  name: 'theme-toggle-variants',
  pages: [
    {
      id: '1',
      name: 'home',
      path: '/',
      components: [
        { type: 'theme-toggle', props: { 'data-testid': 'text-toggle' } },
        { type: 'theme-toggle', variant: 'icon', props: { 'data-testid': 'icon-toggle' } },
        { type: 'text', element: 'h1', content: 'Opening hours' },
      ],
    },
  ],
} as AppEncoded

/** The rendered box of a control, in CSS pixels. */
const boxOf = async (locator: Locator) => {
  const box = await locator.boundingBox()
  if (box === null) throw new Error('the control has no box')
  return box
}

test.describe('US-THEMING-THEME-TOGGLE: runtime theme toggle', () => {
  test(
    'APP-THEMING-THEME-TOGGLE-001: the theme-toggle component renders a button',
    { tag: ['@spec', '@domain:theming'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a page with a theme-toggle component
      await startServerWithSchema(TOGGLE_APP)

      // WHEN: the page is opened
      await page.goto('/')

      // THEN: a toggle button is rendered
      await expect(page.getByRole('button', { name: /theme|dark|light/i })).toBeVisible()
    }
  )

  test(
    'APP-THEMING-THEME-TOGGLE-002: clicking the toggle flips the .dark class on <html>',
    { tag: ['@spec', '@domain:theming'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a light page with a theme toggle
      await startServerWithSchema(TOGGLE_APP)
      await page.goto('/')
      const html = page.locator('html')
      const before = await html.getAttribute('class')

      // WHEN: the toggle is clicked
      await page.getByRole('button', { name: /theme|dark|light/i }).click()

      // THEN: the .dark class state on <html> flips
      const after = await html.getAttribute('class')
      expect((before ?? '').includes('dark')).not.toBe((after ?? '').includes('dark'))
    }
  )

  test(
    'APP-THEMING-THEME-TOGGLE-003: the chosen theme persists in localStorage across navigation',
    { tag: ['@spec', '@domain:theming'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a page where the visitor has toggled to dark
      await startServerWithSchema(TOGGLE_APP)
      await page.goto('/')
      await page.getByRole('button', { name: /theme|dark|light/i }).click()
      await expect(page.locator('html')).toHaveClass(/dark/)

      // WHEN: navigating to another page
      await page.goto('/about')

      // THEN: the dark choice persists (localStorage-backed)
      await expect(page.locator('html')).toHaveClass(/dark/)
    }
  )

  test(
    'APP-THEMING-THEME-TOGGLE-004: <html> class is set by an inline head script before content (no FOUC)',
    { tag: ['@spec', '@domain:theming'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a stored dark preference seeded before navigation
      await startServerWithSchema(TOGGLE_APP)
      await page.addInitScript(() => {
        window.localStorage.setItem('theme', 'dark')
      })

      // WHEN: the page is requested fresh
      const response = await page.goto('/')
      const sourceHtml = (await response?.text()) ?? ''

      // THEN: an inline head script sets the theme before content renders
      // (no-FOUC) — the script is present in <head> ahead of <body>.
      const headEnd = sourceHtml.indexOf('</head>')
      const themeScriptIndex = sourceHtml.search(
        /<script[^>]*>[^<]*(localStorage|prefers-color-scheme)[^<]*classList/i
      )
      expect(themeScriptIndex).toBeGreaterThan(-1)
      expect(themeScriptIndex).toBeLessThan(headEnd)
      // AND: the applied theme is dark at runtime
      await expect(page.locator('html')).toHaveClass(/dark/)
    }
  )

  test(
    'APP-THEMING-THEME-TOGGLE-005: the default theme follows the visitor prefers-color-scheme',
    { tag: ['@spec', '@domain:theming'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a visitor whose system prefers dark and no stored choice
      await startServerWithSchema(TOGGLE_APP)
      await page.emulateMedia({ colorScheme: 'dark' })

      // WHEN: the page is opened with no prior toggle
      await page.goto('/')

      // THEN: the page defaults to dark to match the system preference
      await expect(page.locator('html')).toHaveClass(/dark/)
    }
  )

  test(
    "APP-THEMING-THEME-TOGGLE-006: design.colorScheme: 'dark' forces a dark default scheme",
    { tag: ['@spec', '@domain:theming'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: an app that forces a dark default, with a LIGHT system preference
      const forcedDark: AppEncoded = {
        name: 'theme-colorscheme-forced',
        design: { colorScheme: 'dark' },
        pages: [
          {
            id: '1',
            name: 'home',
            path: '/',
            components: [
              { type: 'theme-toggle' },
              { type: 'text', element: 'h1', content: 'Welcome' },
            ],
          },
        ],
      } as AppEncoded
      await startServerWithSchema(forcedDark)
      await page.emulateMedia({ colorScheme: 'light' })

      // WHEN: the page is opened
      await page.goto('/')

      // THEN: the forced dark default wins over the light system preference
      await expect(page.locator('html')).toHaveClass(/dark/)
    }
  )

  test(
    'APP-THEMING-THEME-TOGGLE-007: a theme-toggle hosted in a referenced component template emits the no-FOUC head script',
    { tag: ['@spec', '@domain:theming'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: the toggle lives ONLY inside a referenced app.components
      // template (the shared site-header pattern), and the visitor has a
      // persisted dark choice
      await startServerWithSchema({
        name: 'theme-toggle-template-app',
        components: [
          {
            name: 'site-header',
            type: 'container',
            element: 'header',
            children: [{ type: 'theme-toggle' }],
          },
        ],
        pages: [
          {
            id: '1',
            name: 'home',
            path: '/',
            components: [
              { component: 'site-header' },
              { type: 'text', element: 'h1', content: 'Welcome' },
            ],
          },
        ],
      } as AppEncoded)
      await page.addInitScript(() => {
        window.localStorage.setItem('theme', 'dark')
      })

      // WHEN: the page is requested fresh
      const response = await page.goto('/')
      const sourceHtml = (await response?.text()) ?? ''

      // THEN: the inline no-FOUC script is emitted in <head> — toggle
      // detection must descend into referenced component templates
      const headEnd = sourceHtml.indexOf('</head>')
      const themeScriptIndex = sourceHtml.search(
        /<script[^>]*>[^<]*(localStorage|prefers-color-scheme)[^<]*classList/i
      )
      expect(themeScriptIndex).toBeGreaterThan(-1)
      expect(themeScriptIndex).toBeLessThan(headEnd)

      // AND: the persisted dark choice re-applies on load (no reset to light)
      await expect(page.locator('html')).toHaveClass(/dark/)
    }
  )

  test(
    'APP-THEMING-THEME-TOGGLE-008: a page with no theme-toggle and no colorScheme still emits the color-scheme boot script in its head',
    { tag: ['@spec', '@domain:theming'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: an app with neither a theme-toggle (direct or template-hosted)
      // nor `design.colorScheme`. An unset scheme means "follow the system",
      // so the page needs the script that reads the system preference before
      // first paint, toggle or no toggle — otherwise a dark-system visitor sees
      // a light frame flash before the page turns dark.
      await startServerWithSchema({
        name: 'theme-no-toggle-app',
        components: [
          {
            name: 'site-header',
            type: 'container',
            element: 'header',
            children: [{ type: 'text', element: 'span', content: 'Acme' }],
          },
        ],
        pages: [
          {
            id: '1',
            name: 'home',
            path: '/',
            components: [
              { component: 'site-header' },
              { type: 'text', element: 'h1', content: 'Welcome' },
            ],
          },
        ],
      } as AppEncoded)

      // WHEN: the page is requested fresh
      const response = await page.goto('/')
      const sourceHtml = (await response?.text()) ?? ''

      // THEN: the color-scheme boot script is emitted, inside the head, so it
      // runs before the body paints
      const headEnd = sourceHtml.indexOf('</head>')
      const themeScriptIndex = sourceHtml.search(
        /<script[^>]*>[^<]*(localStorage|prefers-color-scheme)[^<]*classList/i
      )
      expect(themeScriptIndex).toBeGreaterThan(-1)
      expect(themeScriptIndex).toBeLessThan(headEnd)
    }
  )

  test(
    'APP-THEMING-THEME-TOGGLE-009: an app with no dark palette and no colorScheme follows a dark system preference, and stays light once it declares colorScheme: light',
    { tag: ['@spec', '@domain:theming'] },
    async ({ startServerWithSchema, page }) => {
      // The engine-wide default: an unset `design.colorScheme` is `system`.
      // An app that declares no `darkColors` follows a dark system onto the
      // engine's default dark palette, as a shadcn app does. An author whose
      // app is designed for light only declares `design.colorScheme: light`.

      // GIVEN: a single-palette app — light colours, no `darkColors`, no
      // `colorScheme`, no toggle
      await startServerWithSchema({
        name: 'theme-single-palette-app',
        design: { colors: { primary: '#1d4ed8', background: '#ffffff' } },
        pages: [
          {
            id: '1',
            name: 'home',
            path: '/',
            components: [{ type: 'text', element: 'h1', content: 'Opening hours' }],
          },
        ],
      } as AppEncoded)

      // WHEN: a visitor whose system is set to dark opens the page
      await page.emulateMedia({ colorScheme: 'dark' })
      const response = await page.goto('/')
      const sourceHtml = (await response?.text()) ?? ''

      // THEN: the page follows the system into the dark scheme, through the
      // boot script every page carries
      await expect(page.locator('html')).toHaveClass(/\bdark\b/)
      expect(
        sourceHtml.search(/<script[^>]*>[^<]*(localStorage|prefers-color-scheme)[^<]*classList/i)
      ).toBeGreaterThan(-1)

      // WHEN: the author declares the app light-only — the one key it takes
      await startServerWithSchema({
        name: 'theme-single-palette-app',
        design: {
          colorScheme: 'light',
          colors: { primary: '#1d4ed8', background: '#ffffff' },
        },
        pages: [
          {
            id: '1',
            name: 'home',
            path: '/',
            components: [{ type: 'text', element: 'h1', content: 'Opening hours' }],
          },
        ],
      } as AppEncoded)
      await page.goto('/')

      // THEN: the same dark-system visitor reads it light
      await expect(page.getByRole('heading', { name: 'Opening hours' })).toBeVisible()
      await expect(page.locator('html')).not.toHaveClass(/\bdark\b/)
    }
  )

  test(
    'APP-THEMING-THEME-TOGGLE-010: the toggle says whether the dark theme is on through aria-pressed, under one fixed name',
    { tag: ['@spec', '@domain:theming'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a light visitor on a page with a theme toggle
      await startServerWithSchema(TOGGLE_APP)
      await page.emulateMedia({ colorScheme: 'light' })
      await page.goto('/')
      const toggle = page.getByRole('button', { name: 'Toggle theme' })

      // THEN: the toggle is a toggle button, not pressed while the page is light
      await expect(toggle).toHaveAttribute('aria-pressed', 'false')

      // WHEN: the visitor presses it
      await toggle.click()
      await expect(page.locator('html')).toHaveClass(/\bdark\b/)

      // THEN: it reads pressed, and its name has not changed
      await expect(page.getByRole('button', { name: 'Toggle theme' })).toHaveAttribute(
        'aria-pressed',
        'true'
      )

      // WHEN: the next page loads on the stored dark choice
      await page.goto('/about')

      // THEN: its toggle reads pressed from the start
      await expect(page.getByRole('button', { name: 'Toggle theme' })).toHaveAttribute(
        'aria-pressed',
        'true'
      )

      // WHEN: it is pressed again
      await page.getByRole('button', { name: 'Toggle theme' }).click()

      // THEN: the page is light and the toggle reads not pressed
      await expect(page.locator('html')).not.toHaveClass(/\bdark\b/)
      await expect(page.getByRole('button', { name: 'Toggle theme' })).toHaveAttribute(
        'aria-pressed',
        'false'
      )
    }
  )

  test(
    'APP-THEMING-THEME-TOGGLE-011: both toggle variants offer a target of at least 24 by 24 pixels when the author sets no class',
    { tag: ['@spec', '@domain:theming'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a text toggle and an icon toggle, neither given a className
      await startServerWithSchema(TOGGLE_VARIANTS_APP)

      // WHEN: the page is opened
      await page.goto('/')

      // THEN: each draws a box at least 24 px wide and 24 px high (WCAG 2.5.8)
      for (const testId of ['text-toggle', 'icon-toggle']) {
        const box = await boxOf(page.getByTestId(testId))
        expect(box.width, `${testId} width`).toBeGreaterThanOrEqual(24)
        expect(box.height, `${testId} height`).toBeGreaterThanOrEqual(24)
      }
    }
  )

  // ── @regression test ─────────────────────────────────────────────────────

  test(
    'APP-THEMING-THEME-TOGGLE-REGRESSION: toggle, persist, and default the theme without a flash',
    { tag: ['@regression', '@domain:theming'] },
    async ({ startServerWithSchema, page }) => {
      await startServerWithSchema(TOGGLE_APP)

      await test.step('APP-THEMING-THEME-TOGGLE-001: toggle button renders', async () => {
        await page.goto('/')
        await expect(page.getByRole('button', { name: /theme|dark|light/i })).toBeVisible()
      })

      await test.step('APP-THEMING-THEME-TOGGLE-002: click flips the .dark class', async () => {
        const before = (await page.locator('html').getAttribute('class')) ?? ''
        await page.getByRole('button', { name: /theme|dark|light/i }).click()
        const after = (await page.locator('html').getAttribute('class')) ?? ''
        expect(before.includes('dark')).not.toBe(after.includes('dark'))
      })

      await test.step('APP-THEMING-THEME-TOGGLE-003: choice persists across navigation', async () => {
        // Start from a clean (light) baseline so this step mirrors the
        // isolated APP-THEMING-THEME-TOGGLE-003 test, which runs in a fresh
        // context. The prior step left a persisted 'dark' choice in
        // localStorage; clear it so the single click below toggles light→dark.
        await page.goto('/')
        await page.evaluate(() => window.localStorage.clear())
        await page.goto('/')
        await page.getByRole('button', { name: /theme|dark|light/i }).click()
        await expect(page.locator('html')).toHaveClass(/dark/)
        await page.goto('/about')
        await expect(page.locator('html')).toHaveClass(/dark/)
      })

      await test.step('APP-THEMING-THEME-TOGGLE-004: inline head script applies theme (no FOUC)', async () => {
        const sourceHtml = (await (await page.goto('/'))?.text()) ?? ''
        expect(sourceHtml).toMatch(/<script[^>]*>[^<]*(localStorage|prefers-color-scheme)/i)
      })

      await test.step('APP-THEMING-THEME-TOGGLE-005: defaults to prefers-color-scheme', async () => {
        await page.emulateMedia({ colorScheme: 'dark' })
        await page.context().clearCookies()
        await page.evaluate(() => window.localStorage.clear())
        await page.goto('/')
        await expect(page.locator('html')).toHaveClass(/dark/)
      })

      await test.step('APP-THEMING-THEME-TOGGLE-006: colorScheme:dark forces dark default', async () => {
        await startServerWithSchema({
          name: 'theme-colorscheme-forced-reg',
          design: { colorScheme: 'dark' },
          pages: [
            {
              id: '1',
              name: 'home',
              path: '/',
              components: [
                { type: 'theme-toggle' },
                { type: 'text', element: 'h1', content: 'Welcome' },
              ],
            },
          ],
        } as AppEncoded)
        await page.emulateMedia({ colorScheme: 'light' })
        await page.goto('/')
        await expect(page.locator('html')).toHaveClass(/dark/)
      })

      await test.step('APP-THEMING-THEME-TOGGLE-007: a toggle hosted only inside a referenced component template still emits the no-FOUC head script', async () => {
        await startServerWithSchema({
          name: 'theme-toggle-template-reg',
          components: [
            {
              name: 'site-header',
              type: 'container',
              element: 'header',
              children: [{ type: 'theme-toggle' }],
            },
          ],
          pages: [
            {
              id: '1',
              name: 'home',
              path: '/',
              components: [
                { component: 'site-header' },
                { type: 'text', element: 'h1', content: 'Welcome' },
              ],
            },
          ],
        } as AppEncoded)

        // Seed the persisted choice, then request the page fresh so the head
        // script is the thing that has to re-apply it.
        await page.emulateMedia({ colorScheme: 'light' })
        await page.goto('/')
        await page.evaluate(() => window.localStorage.setItem('theme', 'dark'))
        const response = await page.goto('/')
        const sourceHtml = (await response?.text()) ?? ''

        const headEnd = sourceHtml.indexOf('</head>')
        const themeScriptIndex = sourceHtml.search(
          /<script[^>]*>[^<]*(localStorage|prefers-color-scheme)[^<]*classList/i
        )
        expect(themeScriptIndex).toBeGreaterThan(-1)
        expect(themeScriptIndex).toBeLessThan(headEnd)
        await expect(page.locator('html')).toHaveClass(/dark/)
      })

      await test.step('APP-THEMING-THEME-TOGGLE-008: no toggle and no colorScheme still emits the boot script', async () => {
        await startServerWithSchema({
          name: 'theme-no-toggle-reg',
          pages: [
            {
              id: '1',
              name: 'home',
              path: '/',
              components: [{ type: 'text', element: 'h1', content: 'Welcome' }],
            },
          ],
        } as AppEncoded)
        const sourceHtml = (await (await page.goto('/'))?.text()) ?? ''
        expect(
          sourceHtml.search(/<script[^>]*>[^<]*(localStorage|prefers-color-scheme)[^<]*classList/i)
        ).toBeGreaterThan(-1)
      })

      await test.step('APP-THEMING-THEME-TOGGLE-009: a single-palette app follows a dark system, and stays light once it declares colorScheme: light', async () => {
        await startServerWithSchema({
          name: 'theme-single-palette-reg',
          design: { colors: { primary: '#1d4ed8', background: '#ffffff' } },
          pages: [
            {
              id: '1',
              name: 'home',
              path: '/',
              components: [{ type: 'text', element: 'h1', content: 'Opening hours' }],
            },
          ],
        } as AppEncoded)
        await page.emulateMedia({ colorScheme: 'dark' })
        await page.goto('/')
        await expect(page.locator('html')).toHaveClass(/\bdark\b/)
        await startServerWithSchema({
          name: 'theme-single-palette-reg',
          design: { colorScheme: 'light', colors: { primary: '#1d4ed8', background: '#ffffff' } },
          pages: [
            {
              id: '1',
              name: 'home',
              path: '/',
              components: [{ type: 'text', element: 'h1', content: 'Opening hours' }],
            },
          ],
        } as AppEncoded)
        await page.goto('/')
        await expect(page.locator('html')).not.toHaveClass(/\bdark\b/)
      })

      await test.step('APP-THEMING-THEME-TOGGLE-010: aria-pressed follows the dark theme under one fixed name', async () => {
        await startServerWithSchema(TOGGLE_APP)
        await page.emulateMedia({ colorScheme: 'light' })
        await page.goto('/')
        await page.evaluate(() => window.localStorage.clear())
        await page.goto('/')
        const toggle = page.getByRole('button', { name: 'Toggle theme' })
        await expect(toggle).toHaveAttribute('aria-pressed', 'false')
        await toggle.click()
        await expect(page.locator('html')).toHaveClass(/\bdark\b/)
        await expect(toggle).toHaveAttribute('aria-pressed', 'true')
        await page.goto('/about')
        await expect(page.getByRole('button', { name: 'Toggle theme' })).toHaveAttribute(
          'aria-pressed',
          'true'
        )
        await page.getByRole('button', { name: 'Toggle theme' }).click()
        await expect(page.locator('html')).not.toHaveClass(/\bdark\b/)
        await expect(page.getByRole('button', { name: 'Toggle theme' })).toHaveAttribute(
          'aria-pressed',
          'false'
        )
      })

      await test.step('APP-THEMING-THEME-TOGGLE-011: both variants offer a 24 by 24 px target without a class', async () => {
        await startServerWithSchema(TOGGLE_VARIANTS_APP)
        await page.goto('/')
        for (const testId of ['text-toggle', 'icon-toggle']) {
          const box = await boxOf(page.getByTestId(testId))
          expect(box.width, `${testId} width`).toBeGreaterThanOrEqual(24)
          expect(box.height, `${testId} height`).toBeGreaterThanOrEqual(24)
        }
      })
    }
  )
})
