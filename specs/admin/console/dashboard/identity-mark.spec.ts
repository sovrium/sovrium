/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { test, expect } from '@/specs/fixtures'
import { measureSettled } from '@/specs/fixtures/settled-values'
import { expectTokenBound, expectTokenValue } from '@/specs/fixtures/token-contract'
import type { Page } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * E2E specs for the console naming and marking the app it administers.
 *
 * Source: src/domain/models/app/display-name.ts — the root `displayName`, read through `$app.label`
 * Source: src/domain/models/app/design/logo.ts — `design.logo`
 * Source: src/admin/config/components/console-shell.ts — the `console-shell` template's sidebar identity row
 *
 * The rule: the sidebar head draws the app's `design.logo` when one is
 * declared, otherwise a monogram of the display name (first letter of the first
 * and last words, split on spaces, `-` and `_`), always beside the display name
 * in text. The sign-in card draws the same mark in place of Sovrium's.
 *
 * The sidebar's brand tile is painted with `--sidebar-primary`, so it also
 * carries the app's colour: in both schemes the sidebar's primary and ring are
 * the app's own (`-005`), never the registry's stock values.
 */

const ADMIN = { email: 'admin@example.com', password: 'AdminPass123!', name: 'Identity Admin' }

/** An operator app whose people-facing name differs from its identifier, with no logo. */
const namedApp = {
  name: 'acme-crm',
  displayName: 'Acme Customer Desk',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  tables: [{ name: 'contacts', fields: [{ name: 'email', type: 'single-line-text' }] }],
} as const

/** The same app, declaring a logo with a dark-scheme variant. */
const loggedApp = {
  ...namedApp,
  design: {
    logo: {
      src: '/logos/acme-mark-ink.svg',
      srcDark: '/logos/acme-mark-paper.svg',
      alt: 'Acme Customer Desk',
    },
  },
} as const

/**
 * The identity row at the head of the console sidebar. Its name opens with the
 * visible app name and ends with the job, "Console home" (WCAG 2.5.3).
 */
const identityRow = (page: Page) => page.getByRole('link', { name: /Console home$/ })

/**
 * The same app declaring its own primary and ring in both schemes, chromatic on
 * purpose: base-nova's stock sidebar primary is a near-black in light and a
 * blue in dark, and its ring is a grey, so a reading that matches the app's
 * values cannot have come from the registry defaults.
 */
const colouredApp = {
  ...namedApp,
  design: {
    colors: { primary: '#0f766e', ring: '#14b8a6' },
    darkColors: { primary: '#5eead4', ring: '#2dd4bf' },
  },
} as const

/** The colours {@link colouredApp} declares, per scheme. */
const DECLARED = {
  light: { primary: '#0f766e', ring: '#14b8a6' },
  dark: { primary: '#5eead4', ring: '#2dd4bf' },
} as const

const SIDEBAR_PRIMARY = ['--color-sidebar-primary', '--sidebar-primary'] as const
const SIDEBAR_RING = ['--color-sidebar-ring', '--sidebar-ring'] as const

test.describe('US-ADMIN-CONSOLE-DASHBOARD-IDENTITY-MARK: console identity and mark', () => {
  test(
    'ADMIN-DASHBOARD-IDENTITY-MARK-001: with design.logo declared the sidebar head draws that logo, per scheme, beside the display name',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: an app declaring a logo with a dark-scheme variant
      await startServerWithSchema(loggedApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: an admin opens the console on a light scheme
      await page.emulateMedia({ colorScheme: 'light' })
      await page.goto('/_admin')

      // THEN: the identity row draws the light logo, named by its alt, beside
      // the display name in text
      const row = identityRow(page)
      await expect(row.locator('img[src="/logos/acme-mark-ink.svg"]')).toBeVisible()
      await expect(row.locator('img[src="/logos/acme-mark-ink.svg"]')).toHaveAttribute(
        'alt',
        'Acme Customer Desk'
      )
      await expect(row).toContainText('Acme Customer Desk')

      // WHEN: the scheme turns dark
      await page.emulateMedia({ colorScheme: 'dark' })

      // THEN: the dark variant is the one shown
      await expect(row.locator('img[src="/logos/acme-mark-paper.svg"]')).toBeVisible()
      await expect(row.locator('img[src="/logos/acme-mark-ink.svg"]')).toBeHidden()
    }
  )

  test(
    'ADMIN-DASHBOARD-IDENTITY-MARK-002: without design.logo the sidebar head draws a monogram of the display name, hidden from assistive technology',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: an app declaring a display name and no logo
      await startServerWithSchema(namedApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: an admin opens the console
      await page.goto('/_admin')

      // THEN: the monogram reads the first letters of the first and last words
      const monogram = identityRow(page).getByTestId('sidebar-monogram')
      await expect(monogram).toHaveText('AD')
      await expect(monogram).toHaveAttribute('aria-hidden', 'true')

      // AND: no image stands in for it
      await expect(identityRow(page).locator('img')).toHaveCount(0)
    }
  )

  test(
    'ADMIN-DASHBOARD-IDENTITY-MARK-003: the sidebar head and the breadcrumb root print the declared display name, and the title-cased name without one',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: an app declaring a display name
      await startServerWithSchema(namedApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: an admin opens a surface below the console root
      await page.goto('/_admin/users')

      // THEN: both name the app as people read it, and neither prints the slug
      await expect(identityRow(page)).toContainText('Acme Customer Desk')
      await expect(page.getByTestId('breadcrumb')).toContainText('Acme Customer Desk')
      await expect(identityRow(page)).not.toContainText('acme-crm')

      // WHEN: the same console is served by an app declaring no display name
      const { displayName: _omitted, ...unnamedApp } = namedApp
      await startServerWithSchema(unnamedApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await page.goto('/_admin/users')

      // THEN: the name is title-cased, as the console printed it before
      await expect(identityRow(page)).toContainText('Acme Crm')
      await expect(page.getByTestId('breadcrumb')).toContainText('Acme Crm')
    }
  )

  test(
    'ADMIN-DASHBOARD-IDENTITY-MARK-004: the sign-in card draws the same mark as the sidebar head and the display name, in place of the Sovrium mark',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: an app declaring a logo
      await startServerWithSchema(loggedApp, { adminBootstrap: ADMIN })

      // WHEN: an anonymous operator opens the sign-in page on a light scheme
      await page.emulateMedia({ colorScheme: 'light' })
      await page.goto('/_admin/login')

      // THEN: the card draws the app's logo and names the app
      await expect(page.locator('img[src="/logos/acme-mark-ink.svg"]')).toBeVisible()
      await expect(page.getByText('Acme Customer Desk').first()).toBeVisible()

      // AND: Sovrium's mark is not drawn on the card
      await expect(page.locator('img[src^="/assets/brand/sovrium/"]')).toHaveCount(0)

      // WHEN: the app declares no logo
      await startServerWithSchema(namedApp, { adminBootstrap: ADMIN })
      await page.goto('/_admin/login')

      // THEN: the card draws the same monogram the sidebar draws
      await expect(page.getByTestId('sidebar-monogram')).toHaveText('AD')
    }
  )

  test(
    'ADMIN-DASHBOARD-IDENTITY-MARK-005: the brand tile, the sidebar primary and the sidebar ring take the app primary and ring in both schemes, never the registry stock values',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: an app declaring no logo and its own primary and ring, light and dark
      await startServerWithSchema(colouredApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      for (const scheme of ['light', 'dark'] as const) {
        // WHEN: an admin opens the console in the scheme
        await page.emulateMedia({ colorScheme: scheme })
        await page.goto('/_admin')
        const monogram = identityRow(page).getByTestId('sidebar-monogram')
        await expect(monogram).toHaveText('AD')

        // THEN: the sidebar primary IS the app's primary of this scheme, and the
        // sidebar ring the app's ring — not base-nova's near-black and grey in
        // light, nor its stock blue in dark
        await expectTokenValue(monogram, SIDEBAR_PRIMARY, DECLARED[scheme].primary, {
          message: `${scheme}: the sidebar primary is the app primary`,
        })
        await expectTokenValue(monogram, SIDEBAR_RING, DECLARED[scheme].ring, {
          message: `${scheme}: the sidebar ring is the app ring`,
        })

        // AND: the monogram's tile is painted in that sidebar primary
        await expectTokenBound(monogram, 'background-color', SIDEBAR_PRIMARY, {
          message: `${scheme}: the brand tile paints the sidebar primary`,
        })
      }
    }
  )

  test(
    'ADMIN-DASHBOARD-IDENTITY-MARK-006: an app declaring no version draws no version node beside its name, and an app declaring one reads v and that version as text',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: an app declaring no version
      await startServerWithSchema(namedApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: an admin opens the console
      await page.goto('/_admin')

      // THEN: nothing is announced beside the name, not even a lone "v"
      await expect(page.getByTestId('sidebar-version')).toHaveCount(0)

      // WHEN: the same app boots declaring a version
      await startServerWithSchema({ ...namedApp, version: '2.4.0' }, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await page.goto('/_admin')

      // THEN: the version reads whole, its prefix in the text and not painted by CSS
      await expect(page.getByTestId('sidebar-version')).toHaveText('v2.4.0')
    }
  )

  test(
    'ADMIN-DASHBOARD-IDENTITY-MARK-007: with text at 200 % the role badge grows with its text instead of clipping it in a fixed box',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: an admin in the console
      await startServerWithSchema(namedApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await page.goto('/_admin')
      const badge = page
        .locator('[data-component-type="dropdown-menu"]')
        .getByText('Admin', { exact: true })
      await expect(badge).toBeVisible()
      const before = await measureSettled(badge, (element) => ({
        height: element.getBoundingClientRect().height,
        font: Number.parseFloat(getComputedStyle(element).fontSize),
      }))

      // WHEN: the reader doubles the root text size
      await page.evaluate(() => {
        document.documentElement.style.fontSize = '200%'
      })

      // THEN: the type follows, so it is not sized in pixels
      await expect
        .poll(() =>
          badge.evaluate((element) => Number.parseFloat(getComputedStyle(element).fontSize))
        )
        .toBeCloseTo(before.font * 2, 0)

      // AND: the box grows with it, and the whole text stays inside
      const after = await badge.evaluate((element) => ({
        height: element.getBoundingClientRect().height,
        clipped: element.scrollHeight > element.clientHeight,
      }))
      expect(after.height).toBeGreaterThan(before.height * 1.5)
      expect(after.clipped).toBe(false)
    }
  )

  test(
    'ADMIN-DASHBOARD-IDENTITY-MARK-008: the console config holds no arbitrary pixel or rem text size',
    { tag: ['@spec', '@domain:admin'] },
    async () => {
      // GIVEN: every file of the console's config
      const root = 'src/admin/config'
      const files = readdirSync(root, { recursive: true, encoding: 'utf8' }).filter((file) =>
        /\.(ts|json)$/.test(file)
      )
      expect(files.length).toBeGreaterThan(0)

      // WHEN: each is searched for a size outside the type scale
      const offLadder = files.filter((file) =>
        /text-\[[0-9.]+(px|rem)\]/.test(readFileSync(join(root, file), 'utf8'))
      )

      // THEN: none remains
      expect(offLadder).toEqual([])
    }
  )

  test(
    'ADMIN-DASHBOARD-IDENTITY-MARK-REGRESSION: an operator sees the app name and mark on the sign-in card, the sidebar head and the breadcrumb',
    { tag: ['@regression', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      await test.step('ADMIN-DASHBOARD-IDENTITY-MARK-004: the sign-in card draws the app logo', async () => {
        await startServerWithSchema(loggedApp, { adminBootstrap: ADMIN })
        await page.emulateMedia({ colorScheme: 'light' })
        await page.goto('/_admin/login')
        await expect(page.locator('img[src="/logos/acme-mark-ink.svg"]')).toBeVisible()
        await expect(page.locator('img[src^="/assets/brand/sovrium/"]')).toHaveCount(0)
      })

      await test.step('ADMIN-DASHBOARD-IDENTITY-MARK-001: the sidebar head draws the logo beside the name', async () => {
        await signIn({ email: ADMIN.email, password: ADMIN.password })
        await page.goto('/_admin')
        await expect(identityRow(page).locator('img[src="/logos/acme-mark-ink.svg"]')).toBeVisible()
        await expect(identityRow(page)).toContainText('Acme Customer Desk')
      })

      await test.step('ADMIN-DASHBOARD-IDENTITY-MARK-002: without a logo the head draws the monogram', async () => {
        await startServerWithSchema(namedApp, { adminBootstrap: ADMIN })
        await signIn({ email: ADMIN.email, password: ADMIN.password })
        await page.goto('/_admin/users')
        await expect(identityRow(page).getByTestId('sidebar-monogram')).toHaveText('AD')
      })

      await test.step('ADMIN-DASHBOARD-IDENTITY-MARK-003: the breadcrumb root prints the display name', async () => {
        await expect(page.getByTestId('breadcrumb')).toContainText('Acme Customer Desk')
      })

      await test.step('ADMIN-DASHBOARD-IDENTITY-MARK-006: an app declaring no version draws no version node beside its name, not even a lone v', async () => {
        await expect(page.getByTestId('sidebar-version')).toHaveCount(0)
      })

      await test.step('ADMIN-DASHBOARD-IDENTITY-MARK-005: the brand tile takes the app primary in both schemes', async () => {
        // The coloured app also declares a version, read by the step after this one.
        await startServerWithSchema({ ...colouredApp, version: '2.4.0' }, { adminBootstrap: ADMIN })
        await signIn({ email: ADMIN.email, password: ADMIN.password })
        for (const scheme of ['light', 'dark'] as const) {
          await page.emulateMedia({ colorScheme: scheme })
          await page.goto('/_admin')
          const monogram = identityRow(page).getByTestId('sidebar-monogram')
          await expectTokenValue(monogram, SIDEBAR_PRIMARY, DECLARED[scheme].primary)
          await expectTokenValue(monogram, SIDEBAR_RING, DECLARED[scheme].ring)
          await expectTokenBound(monogram, 'background-color', SIDEBAR_PRIMARY)
        }
      })

      await test.step('ADMIN-DASHBOARD-IDENTITY-MARK-006: an app declaring a version reads v and that version as text', async () => {
        await expect(page.getByTestId('sidebar-version')).toHaveText('v2.4.0')
      })

      await test.step('ADMIN-DASHBOARD-IDENTITY-MARK-007: with text at 200 % the role badge grows with its text instead of clipping it in a fixed box', async () => {
        // GIVEN: an admin in the console
        await startServerWithSchema(namedApp, { adminBootstrap: ADMIN })
        await signIn({ email: ADMIN.email, password: ADMIN.password })
        await page.goto('/_admin')
        const badge = page
          .locator('[data-component-type="dropdown-menu"]')
          .getByText('Admin', { exact: true })
        await expect(badge).toBeVisible()
        const before = await measureSettled(badge, (element) => ({
          height: element.getBoundingClientRect().height,
          font: Number.parseFloat(getComputedStyle(element).fontSize),
        }))

        // WHEN: the reader doubles the root text size
        await page.evaluate(() => {
          document.documentElement.style.fontSize = '200%'
        })

        // THEN: the type follows, so it is not sized in pixels
        await expect
          .poll(() =>
            badge.evaluate((element) => Number.parseFloat(getComputedStyle(element).fontSize))
          )
          .toBeCloseTo(before.font * 2, 0)

        // AND: the box grows with it, and the whole text stays inside
        const after = await badge.evaluate((element) => ({
          height: element.getBoundingClientRect().height,
          clipped: element.scrollHeight > element.clientHeight,
        }))
        expect(after.height).toBeGreaterThan(before.height * 1.5)
        expect(after.clipped).toBe(false)
      })

      await test.step('ADMIN-DASHBOARD-IDENTITY-MARK-008: the console config holds no arbitrary pixel or rem text size', async () => {
        // GIVEN: every file of the console's config
        const root = 'src/admin/config'
        const files = readdirSync(root, { recursive: true, encoding: 'utf8' }).filter((file) =>
          /\.(ts|json)$/.test(file)
        )
        expect(files.length).toBeGreaterThan(0)

        // WHEN: each is searched for a size outside the type scale
        const offLadder = files.filter((file) =>
          /text-\[[0-9.]+(px|rem)\]/.test(readFileSync(join(root, file), 'utf8'))
        )

        // THEN: none remains
        expect(offLadder).toEqual([])
      })
    }
  )
})
