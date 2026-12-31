/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * E2E specs for a missing console page answered inside the console shell
 * (US-ADMIN-CONSOLE-DASHBOARD-NOT-FOUND-IN-SHELL).
 *
 * Source story: docs/user-stories/as-business-admin/admin/console/dashboard/not-found-in-shell.md
 *
 * A signed-in admin who opens a console address matching no page gets the
 * console's own `/404` page — shell, "Page not found", and two ways on: a link
 * back to the Overview and the search that opens the command palette — with
 * status 404. An anonymous caller keeps the bare 404 of
 * standing rule S1, with no console chrome to tell a console path from a
 * missing one.
 */

import { bootAndSignInConsole, bootConsole } from '@/specs/admin/console/_helpers'
import { test, expect } from '@/specs/fixtures'
import type { Page } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/** An ordinary operator app; the console mounts onto it at `/_admin`. */
const OPERATOR_APP = {
  name: 'atelier-dupont',
  displayName: 'Atelier Dupont',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  tables: [
    { id: 1, name: 'invoices', fields: [{ id: 1, name: 'number', type: 'single-line-text' }] },
  ],
} as const

const ADMIN = {
  email: 'claire@atelier-dupont.example',
  password: 'AdminPass123!',
  name: 'Claire Dupont',
} as const

/** The address of a console page that was never declared — a stale bookmark. */
const STALE_ADDRESS = '/_admin/reports/quarterly'

const consoleNav = (page: Page) => page.getByRole('navigation', { name: 'Console' })

/**
 * The bare 404 a signed-in member or viewer gets on any console address: the
 * same status and nothing of the console, its actions fitting a session that
 * exists — Go to the app and Sign out, never Sign in (DEC-870).
 */
const expectSignedInNotFound = async (page: Page, address: string): Promise<string> => {
  const response = await page.goto(address)
  expect(response?.status(), address).toBe(404)
  await expect(consoleNav(page), address).toHaveCount(0)
  await expect(page.locator('body'), address).not.toContainText('Atelier Dupont')
  const toApp = page.getByRole('link', { name: 'Go to the app' })
  await expect(toApp, address).toBeVisible()
  await expect(toApp, address).not.toHaveAttribute('href', /\/_admin/)
  await expect(page.getByRole('button', { name: 'Sign out' }), address).toBeVisible()
  await expect(page.getByRole('link', { name: 'Sign in' }), address).toHaveCount(0)
  return (await page.locator('body').innerText()).trim()
}

test.describe('US-ADMIN-CONSOLE-DASHBOARD-NOT-FOUND-IN-SHELL: Answer a missing console page inside the console shell', () => {
  test(
    'ADMIN-DASHBOARD-NOT-FOUND-001: A signed-in admin opening a console address that matches no page gets 404 inside the console shell, with a Page not found heading and two ways on: a Back to Overview link and a Search button that opens the command palette',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: an operator signed in to the console of their app
      await bootAndSignInConsole({ startServerWithSchema, signIn }, OPERATOR_APP, ADMIN)

      // WHEN: they open a console address that no page declares
      const response = await page.goto(STALE_ADDRESS)

      // THEN: the answer is still a 404
      expect(response?.status()).toBe(404)

      // AND: it is drawn inside the console — its sidebar navigation is there
      await expect(consoleNav(page)).toBeVisible()

      // AND: it says the page was not found, and offers two ways on
      const notFound = page.getByRole('region', { name: 'Page not found' })
      await expect(notFound.getByRole('heading', { name: 'Page not found' })).toBeVisible()
      const back = notFound.getByRole('link', { name: 'Back to Overview' })
      await expect(back).toHaveAttribute('href', '/_admin')

      // WHEN: they take the second way on, the page's own Search
      await notFound.getByRole('button', { name: 'Search', exact: true }).click()

      // THEN: the command palette opens, so the page they meant is one query away
      const palette = page.getByRole('dialog', { name: 'Search' })
      await expect(palette).toBeVisible()
      await page.keyboard.press('Escape')
      await expect(palette).toHaveCount(0)

      // WHEN: they follow the link back instead
      await back.click()

      // THEN: they are on the Overview, still inside the console
      await expect(page).toHaveURL(/\/_admin$/)
      await expect(consoleNav(page)).toBeVisible()
    }
  )

  test(
    'ADMIN-DASHBOARD-NOT-FOUND-002: An anonymous visitor opening the same address gets the bare 404, with no console navigation and no console text',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the same app, and a visitor with no session
      await bootConsole({ startServerWithSchema }, OPERATOR_APP, ADMIN)

      // WHEN: the visitor opens the same console address
      const response = await page.goto(STALE_ADDRESS)

      // THEN: 404, as for any address that does not exist
      expect(response?.status()).toBe(404)

      // AND: nothing of the console shows — no sidebar, no way to the
      // Overview, and not even the name of the app the console administers
      await expect(consoleNav(page)).toHaveCount(0)
      await expect(page.getByRole('link', { name: 'Back to Overview' })).toHaveCount(0)
      await expect(page.locator('body')).not.toContainText('Atelier Dupont')

      // AND: a real console page answers the same visitor identically, so the
      // two cannot be told apart
      const consoleRoot = await page.goto('/_admin/tables')
      expect(consoleRoot?.status()).toBe(404)
      await expect(consoleNav(page)).toHaveCount(0)
    }
  )

  test(
    'ADMIN-DASHBOARD-NOT-FOUND-003: A direct request for the console not-found page by its own address answers 404, never 200',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: an operator signed in to the console
      await bootAndSignInConsole({ startServerWithSchema, signIn }, OPERATOR_APP, ADMIN)

      // WHEN: they request the console's not-found page by its own address
      const response = await page.request.get('/_admin/404')

      // THEN: it answers 404 — a not-found page never reports success
      expect(response.status()).toBe(404)

      // AND: the console itself answers, which is what makes the 404 meaningful
      expect((await page.request.get('/_admin')).status()).toBe(200)
    }
  )

  test(
    'ADMIN-DASHBOARD-NOT-FOUND-004: The console 404 draws the same resolved chrome as any console page — the engine version in the sidebar and the operator in the account footer — and shows an administrator no read-only notice',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: an administrator signed in to the console, on a page that exists
      await bootAndSignInConsole({ startServerWithSchema, signIn }, OPERATOR_APP, ADMIN)
      await page.goto('/_admin')
      // The account footer: the operator menu at the sidebar's foot (the
      // sidebar's `Console` landmark holds the navigation only).
      const accountFooter = page.getByRole('button', { name: 'Account' })
      const versionLine = page.getByText(/^Sovrium v\d+\.\d+\.\d+/)
      await expect(versionLine).toBeVisible()
      const resolvedVersion = (await versionLine.textContent())?.trim()

      // WHEN: they open a console address no page declares
      const response = await page.goto(STALE_ADDRESS)
      expect(response?.status()).toBe(404)

      // THEN: the sidebar reads the same engine version as the Overview did
      await expect(page.getByText(/^Sovrium v\d+\.\d+\.\d+/)).toHaveText(resolvedVersion ?? '')

      // AND: the account footer names the operator, as on every console page
      await expect(accountFooter).toContainText(ADMIN.name)

      // AND: no token is printed raw, and no optional segment keeps its brackets
      const body = page.locator('body')
      await expect(body).not.toContainText('$app.')
      await expect(body).not.toContainText('$session.')
      await expect(body).not.toContainText('[ —')

      // AND: an administrator is never told they may only read
      await expect(page.getByText('You can read, not change')).toHaveCount(0)
    }
  )

  test(
    'ADMIN-DASHBOARD-NOT-FOUND-005: A signed-in member opening a console address gets the same bare 404 on a real console page as on a missing one, revealing nothing of the console, with Go to the app and Sign out instead of Sign in',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, createAuthenticatedMember }) => {
      // GIVEN: the operator app, and Lucie signed in to it as a member
      await bootConsole({ startServerWithSchema }, OPERATOR_APP, ADMIN)
      await createAuthenticatedMember({
        email: 'lucie@atelier-dupont.example',
        password: 'MemberPass123!',
        name: 'Lucie Fabre',
      })

      // WHEN: she opens a console page that exists, and one that does not
      const real = await expectSignedInNotFound(page, '/_admin/users')
      const missing = await expectSignedInNotFound(page, STALE_ADDRESS)

      // THEN: both answer the same page, so a member cannot tell a console
      // address from a missing one
      expect(real).toBe(missing)

      // WHEN: she signs out from it
      await page.getByRole('button', { name: 'Sign out' }).click()

      // THEN: the session is gone
      await expect
        .poll(async () => {
          const session = await (await page.request.get('/api/auth/get-session')).json()
          return session === null || session?.user === undefined
        })
        .toBe(true)

      // AND (control): signed out, the same address offers Sign in again, as
      // to any anonymous visitor, and no Sign out
      expect((await page.goto(STALE_ADDRESS))?.status()).toBe(404)
      await expect(page.getByRole('link', { name: 'Sign in' })).toBeVisible()
      await expect(page.getByRole('button', { name: 'Sign out' })).toHaveCount(0)
    }
  )

  test(
    'ADMIN-DASHBOARD-NOT-FOUND-REGRESSION: An operator follows a stale console link, lands on Page not found inside the shell, opens the search from it, returns to the Overview, while a stranger sees no console',
    { tag: ['@regression', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn, signOut, createAuthenticatedMember }) => {
      await bootAndSignInConsole({ startServerWithSchema, signIn }, OPERATOR_APP, ADMIN)

      await test.step('ADMIN-DASHBOARD-NOT-FOUND-001: A signed-in admin opening a console address that matches no page gets 404 inside the console shell, with a Page not found heading and two ways on: a Back to Overview link and a Search button that opens the command palette', async () => {
        const response = await page.goto(STALE_ADDRESS)
        expect(response?.status()).toBe(404)
        await expect(consoleNav(page)).toBeVisible()
        const notFound = page.getByRole('region', { name: 'Page not found' })
        await expect(notFound.getByRole('heading', { name: 'Page not found' })).toBeVisible()
        await notFound.getByRole('button', { name: 'Search', exact: true }).click()
        await expect(page.getByRole('dialog', { name: 'Search' })).toBeVisible()
        await page.keyboard.press('Escape')
        await expect(page.getByRole('dialog', { name: 'Search' })).toHaveCount(0)
        await notFound.getByRole('link', { name: 'Back to Overview' }).click()
        await expect(page).toHaveURL(/\/_admin$/)
      })

      await test.step('ADMIN-DASHBOARD-NOT-FOUND-003: A direct request for the console not-found page by its own address answers 404, never 200', async () => {
        expect((await page.request.get('/_admin/404')).status()).toBe(404)
      })

      await test.step('ADMIN-DASHBOARD-NOT-FOUND-004: The console 404 draws the same resolved chrome as any console page — the engine version in the sidebar and the operator in the account footer — and shows an administrator no read-only notice', async () => {
        const version = page.getByText(/^Sovrium v\d+\.\d+\.\d+/)
        await expect(version).toBeVisible()
        const resolvedVersion = (await version.textContent())?.trim()
        expect((await page.goto(STALE_ADDRESS))?.status()).toBe(404)
        await expect(page.getByText(/^Sovrium v\d+\.\d+\.\d+/)).toHaveText(resolvedVersion ?? '')
        await expect(page.getByRole('button', { name: 'Account' })).toContainText(ADMIN.name)
        await expect(page.locator('body')).not.toContainText('$app.')
        await expect(page.locator('body')).not.toContainText('$session.')
        await expect(page.getByText('You can read, not change')).toHaveCount(0)
      })

      await test.step('ADMIN-DASHBOARD-NOT-FOUND-002: An anonymous visitor opening the same address gets the bare 404, with no console navigation and no console text', async () => {
        await signOut()
        const response = await page.goto(STALE_ADDRESS)
        expect(response?.status()).toBe(404)
        await expect(consoleNav(page)).toHaveCount(0)
        await expect(page.locator('body')).not.toContainText('Atelier Dupont')
      })

      await test.step('ADMIN-DASHBOARD-NOT-FOUND-005: A signed-in member gets the same bare 404 on a real and a missing console page, with Go to the app and Sign out instead of Sign in', async () => {
        await createAuthenticatedMember({
          email: 'lucie@atelier-dupont.example',
          password: 'MemberPass123!',
          name: 'Lucie Fabre',
        })
        const real = await expectSignedInNotFound(page, '/_admin/users')
        expect(await expectSignedInNotFound(page, STALE_ADDRESS)).toBe(real)
      })
    }
  )
})
