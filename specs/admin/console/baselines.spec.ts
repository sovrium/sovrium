/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { bootAndSignInConsole, consolePath } from '@/specs/admin/console/_helpers'
import { test, expect } from '@/specs/fixtures'
import { requireSnapshotGate, settleForSnapshot } from '@/specs/fixtures/snapshots'
import type { AppEncoded } from '@/domain/models/app'
import type { Page } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * Committed ARIA baselines for the OPERATOR CONSOLE.
 *
 * User Story: US-ADMIN-CONSOLE-BASELINES
 * Source: src/admin/config/pages/** (the console, built from library blocks)
 *
 * The console carries no pixel baselines: it renders on the binary's default (it
 * declares no `design`), so its pixels are the component types' pixels, already locked
 * by the design-system surfaces. What is the console's own is its STRUCTURE — which
 * landmarks, headings, rows and labels an operator reaches — and that is what these
 * ARIA baselines lock.
 *
 * The regions captured are the ones whose content is a function of the config
 * alone: the shell's `Console` navigation, and the `main` region of the
 * design-system section's pages. Pages that print the clock, the boot time or
 * the release (the home dashboard, the changelog) are deliberately absent — a
 * baseline that moves on every run is noise, not a contract.
 *
 * Every test is behind the snapshot gate (`SOVRIUM_SNAPSHOTS=1`).
 */

const ADMIN = {
  email: 'console-baselines-admin@example.com',
  password: 'AdminPass123!',
  name: 'Console Baselines Admin',
}

/**
 * A small operator app: two tables, so the Data group has rows to draw, and a
 * `design` declaring imagery and a voice, so the Brand and Voice pages EXIST —
 * each is served only where the app declares its subject. The baselines are minted by
 * the Linux regenerator, never locally.
 */
const CONSOLE_APP = {
  name: 'console-baselines-app',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  tables: [
    { name: 'contacts', fields: [{ name: 'full_name', type: 'single-line-text' }] },
    { name: 'deals', fields: [{ name: 'title', type: 'single-line-text' }] },
  ],
  design: {
    imagery: { principles: ['Real people at work, never staged.'] },
    voice: { pronoun: 'you' },
  },
} as unknown as AppEncoded

/** The design-system section's pages whose `main` region is baselined, by slug. */
const DESIGN_SYSTEM_PAGES = ['foundations', 'brand', 'voice'] as const

/**
 * Open each design-system page and match its `main` region against the ARIA
 * baseline. Named `expect*` on purpose: the progress validator counts a spec as
 * asserting only when its body calls something named `expect…`.
 */
async function expectDesignSystemPagesStructure(page: Page): Promise<void> {
  for (const slug of DESIGN_SYSTEM_PAGES) {
    await page.goto(consolePath('design-system', slug))
    const main = page.getByRole('main')
    await expect(main).toBeVisible()
    await settleForSnapshot(page)
    await expect(main).toMatchAriaSnapshot({ name: `design-system-${slug}.aria.yml` })
  }
}

test.describe('US-ADMIN-CONSOLE-BASELINES: console ARIA baselines', () => {
  requireSnapshotGate()

  test(
    'APP-ADMIN-CONSOLE-BASELINES-001: the console’s navigation matches its committed accessible-structure baseline',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: an operator app with two tables, and its admin signed in
      await bootAndSignInConsole({ startServerWithSchema, signIn }, CONSOLE_APP, ADMIN)

      // WHEN: the console's tables page is opened
      await page.goto(consolePath('records'))
      const dataNav = page.getByRole('navigation', { name: 'Console' })
      await expect(dataNav).toBeVisible()
      await settleForSnapshot(page)

      // THEN: the navigation's rows and labels equal the committed ARIA baseline
      await expect(dataNav).toMatchAriaSnapshot({ name: 'data-navigation.aria.yml' })
    }
  )

  test(
    'APP-ADMIN-CONSOLE-BASELINES-002: each design-system page’s main region matches its committed accessible-structure baseline',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: the same operator app, admin signed in
      await bootAndSignInConsole({ startServerWithSchema, signIn }, CONSOLE_APP, ADMIN)

      // WHEN: Foundations, Brand and Voice are opened in turn
      // THEN: each page's main region equals its committed ARIA baseline
      await expectDesignSystemPagesStructure(page)
    }
  )

  test(
    'APP-ADMIN-CONSOLE-BASELINES-REGRESSION: the console’s navigation and design-system pages match their structure baselines',
    { tag: ['@regression', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: the operator app, booted once, admin signed in
      await test.step('Setup: boot the operator app and sign in', async () => {
        await bootAndSignInConsole({ startServerWithSchema, signIn }, CONSOLE_APP, ADMIN)
      })

      await test.step('APP-ADMIN-CONSOLE-BASELINES-001: the console navigation', async () => {
        await page.goto(consolePath('records'))
        const dataNav = page.getByRole('navigation', { name: 'Console' })
        await expect(dataNav).toBeVisible()
        await settleForSnapshot(page)
        await expect(dataNav).toMatchAriaSnapshot({ name: 'data-navigation.aria.yml' })
      })

      await test.step('APP-ADMIN-CONSOLE-BASELINES-002: the design-system pages', async () => {
        await expectDesignSystemPagesStructure(page)
      })
    }
  )
})
