/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * E2E specs for the console's "Report a problem" page, at `/_admin/report`,
 * and its entry in the `⌘K` palette's Help group.
 *
 * Source story: docs/user-stories/as-business-admin/admin/console/dashboard/problem-reporting.md
 * Validates: US-ADMIN-CONSOLE-DASHBOARD-PROBLEM-REPORTING
 * Reads: GET /api/admin/reports/installation, GET /api/admin/reports/latest
 *        (wire: src/domain/models/api/admin/reports/report-latest.ts)
 *
 * The specs pin behaviour and accessible names, never placement — the page's
 * layout is the console copy's and design's to choose.
 *
 * The kept failures are REAL ones: the non-production `GET /test/error` page
 * route throws, and the server keeps that internal error under the id its
 * `X-Request-Id` header names. Two answers of the last-error read are given at
 * the browser: its FAILURE (`-006`), which no real fault produces, and its
 * "nothing kept" 404 (`-005`), because every boot of a test run shares the
 * data directory the server keeps its failures in.
 */

import {
  bootAndSignInConsole,
  consolePath,
  saveConsoleLanguage,
} from '@/specs/admin/console/_helpers'
import { test, expect } from '@/specs/fixtures'
import type { APIRequestContext, Locator, Page } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

const ADMIN = { email: 'ines@example.com', password: 'AdminPass123!', name: 'Inès Moreau' }
const MEMBER = { email: 'tom@example.com', password: 'MemberPass123!', name: 'Tom Rivers' }

/** A bilingual operator app, so the page and its palette group can be read in French. */
const reportingApp = {
  name: 'console-problem-reporting-app',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  languages: {
    default: 'en',
    supported: [
      { code: 'en', locale: 'en-US', label: 'English', direction: 'ltr' },
      { code: 'fr', locale: 'fr-FR', label: 'Français', direction: 'ltr' },
    ],
  },
  tables: [
    {
      id: 1,
      name: 'shipments',
      fields: [{ id: 1, name: 'reference', type: 'single-line-text' }],
    },
  ],
} as const

/** The page's address under the console mount. */
const REPORT_PAGE = consolePath('report')

/** The installation link's whole accessible name: its label, then where it opens. */
const INSTALLATION_LINK_NAME = 'Report on GitHub (opens GitHub in a new tab)'

/** The line describing where a report link goes. */
const REPORT_HINT =
  'Opens a prefilled GitHub issue — nothing is sent until you submit it; review it first.'

const installationLinkIn = (scope: Locator): Locator =>
  scope.getByRole('link', { name: INSTALLATION_LINK_NAME, exact: true })

const lastErrorLinkIn = (scope: Locator): Locator =>
  scope.getByRole('link', { name: /^Report the last internal error/ })

/** Open the palette and type `words` into it. */
async function searchPalette(page: Page, words: string): Promise<Locator> {
  await page.keyboard.press('ControlOrMeta+k')
  const dialog = page.getByRole('dialog')
  await expect(dialog.getByRole('combobox')).toBeFocused()
  await dialog.getByRole('combobox').fill(words)
  return dialog
}

/** Make the server answer one internal error, and return the request id it names. */
async function recordInternalError(request: APIRequestContext): Promise<string> {
  const thrown = await request.get('/test/error', { headers: { Accept: 'text/html' } })
  expect(thrown.status()).toBe(500)
  const requestId = thrown.headers()['x-request-id'] ?? ''
  expect(requestId).not.toBe('')
  return requestId
}

/**
 * Answer the last-error read with the 404 a server that kept nothing gives.
 * The kept failures live in a data directory shared by every boot of a test
 * run, so a "nothing kept" server cannot be booted; the page reads the
 * last-error report from the browser, where its answer can be given.
 */
async function answerNothingKept(page: Page): Promise<void> {
  await page.route('**/api/admin/reports/latest', (route) =>
    route.fulfill({
      status: 404,
      contentType: 'application/json',
      body: '{"success":false,"code":"NOT_FOUND"}',
    })
  )
}

/** The address a report read answers, asserting its 200. */
async function addressOf(request: APIRequestContext, path: string): Promise<string> {
  const response = await request.get(path)
  expect(response.status()).toBe(200)
  return ((await response.json()) as { readonly url: string }).url
}

test.describe('US-ADMIN-CONSOLE-DASHBOARD-PROBLEM-REPORTING: A page to report a problem from anywhere in the console', () => {
  test(
    'ADMIN-DASHBOARD-PROBLEM-REPORTING-001: typing "report" in the palette lists Report a problem in the Help group, and choosing it opens the Report a problem page, which the sidebar does not list',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, signIn, page }) => {
      // GIVEN: an admin on a console page that has nothing to do with reports
      await bootAndSignInConsole({ startServerWithSchema, signIn }, reportingApp, ADMIN)
      await page.goto(consolePath('users'))

      // WHEN: the admin types "report" in the palette
      const dialog = await searchPalette(page, 'report')

      // THEN: "Report a problem" is listed, in the Help group
      const entry = dialog
        .getByRole('group', { name: 'Help' })
        .getByRole('option', { name: 'Report a problem' })
      await expect(entry).toHaveCount(1)

      // WHEN: the admin chooses it
      await entry.click()

      // THEN: the Report a problem page is open, titled as it is named
      await expect(page).toHaveURL(/\/_admin\/report$/)
      await expect(page.getByRole('heading', { level: 1, name: 'Report a problem' })).toBeVisible()
      await expect(page).toHaveTitle(/Report a problem/)

      // AND: the sidebar does not list it — the palette is its way in
      await expect(
        page.getByRole('navigation', { name: 'Console' }).locator('a[href$="/_admin/report"]')
      ).toHaveCount(0)
    }
  )

  // Matching a GROUP's name is the command palette's own behaviour, specified
  // for every app in `specs/pages/navigation/command-palette-config.spec.ts`;
  // this criterion reads it through the console's Help group.
  test(
    'ADMIN-DASHBOARD-PROBLEM-REPORTING-002: typing "help" in the palette lists the Help group with Report a problem in it',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, signIn, page }) => {
      // GIVEN: an admin in the console
      await bootAndSignInConsole({ startServerWithSchema, signIn }, reportingApp, ADMIN)
      await page.goto(consolePath())

      // WHEN: the admin types "help", which no item label contains
      const dialog = await searchPalette(page, 'help')

      // THEN: the Help group is listed, with "Report a problem" in it
      await expect(
        dialog
          .getByRole('group', { name: 'Help' })
          .getByRole('option', { name: 'Report a problem' })
      ).toHaveCount(1)
    }
  )

  test(
    'ADMIN-DASHBOARD-PROBLEM-REPORTING-003: the page links Report on GitHub, in a new tab, to the installation report address the server answers, described as a public issue sent only on submit',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, signIn, page }) => {
      // GIVEN: an admin, and the installation report the server answers
      await bootAndSignInConsole({ startServerWithSchema, signIn }, reportingApp, ADMIN)
      const installation = await addressOf(page.request, '/api/admin/reports/installation')

      // WHEN: the admin opens the page
      await page.goto(REPORT_PAGE)

      // THEN: a Report on GitHub link, saying it opens GitHub in a new tab,
      // goes to exactly that address — the page links it, it does not build one
      const content = page.locator('#admin-surface-content')
      const link = installationLinkIn(content)
      await expect(link).toHaveAttribute('href', installation)
      await expect(link).toHaveAttribute('target', '_blank')
      await expect(link).toHaveAttribute('rel', /noopener/)

      // AND: it is described by where it goes, a public issue sent on submit
      await expect(link).toHaveAccessibleDescription(REPORT_HINT)
    }
  )

  test(
    'ADMIN-DASHBOARD-PROBLEM-REPORTING-004: when the server kept an internal error, the page links Report the last internal error to its report address, in a new tab, and shows its request id with a control that copies it',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, signIn, page, context }) => {
      // GIVEN: an admin, and an internal error the server answered and kept
      await bootAndSignInConsole({ startServerWithSchema, signIn }, reportingApp, ADMIN)
      const requestId = await recordInternalError(page.request)
      const lastError = await addressOf(page.request, `/api/admin/reports/requests/${requestId}`)

      // WHEN: the admin opens the page
      await page.goto(REPORT_PAGE)

      // THEN: a second link reports that error, in a new tab
      const content = page.locator('#admin-surface-content')
      const link = lastErrorLinkIn(content)
      await expect(link).toHaveAttribute('href', lastError)
      await expect(link).toHaveAttribute('target', '_blank')
      await expect(link).toHaveAttribute('rel', /noopener/)

      // AND: the request id it reports is on the page, and copies
      await expect(content.getByText(requestId, { exact: true })).toBeVisible()
      await context.grantPermissions(['clipboard-read', 'clipboard-write'])
      await content.getByRole('button', { name: 'Copy request ID', exact: true }).click()
      expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(requestId)

      // AND: the installation link is still offered beside it
      await expect(installationLinkIn(content)).toBeVisible()
    }
  )

  test(
    'ADMIN-DASHBOARD-PROBLEM-REPORTING-005: when the server kept no internal error, the page says so, offers no last-error link, and keeps Report on GitHub',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, signIn, page }) => {
      // GIVEN: an admin, and a last-error read answering that nothing is kept.
      // Answered at the browser: the server keeps its failures in a data
      // directory every boot of a test run shares, so no boot here can be
      // trusted to have kept nothing.
      await bootAndSignInConsole({ startServerWithSchema, signIn }, reportingApp, ADMIN)
      await answerNothingKept(page)

      // WHEN: the admin opens the page
      await page.goto(REPORT_PAGE)

      // THEN: a calm line says no internal error has been kept
      const content = page.locator('#admin-surface-content')
      await expect(content.getByText(/no internal error has been kept/i)).toBeVisible()

      // AND: no link to a report that does not exist
      await expect(lastErrorLinkIn(content)).toHaveCount(0)

      // AND: the installation report is still offered — the page is never empty
      await expect(installationLinkIn(content)).toBeVisible()
    }
  )

  test(
    'ADMIN-DASHBOARD-PROBLEM-REPORTING-006: when the last-error read itself fails, the page says the report couldn’t be prepared, offers no last-error link, and keeps Report on GitHub',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, signIn, page }) => {
      // GIVEN: an admin, and a server that kept an internal error
      await bootAndSignInConsole({ startServerWithSchema, signIn }, reportingApp, ADMIN)
      await recordInternalError(page.request)

      // AND: the last-error read fails on its way to the browser
      await page.route('**/api/admin/reports/latest', (route) =>
        route.fulfill({
          status: 503,
          contentType: 'application/json',
          body: '{"success":false,"code":"SERVICE_UNAVAILABLE"}',
        })
      )

      // WHEN: the admin opens the page
      await page.goto(REPORT_PAGE)

      // THEN: the page says the report couldn't be prepared — not that nothing
      // went wrong
      const content = page.locator('#admin-surface-content')
      await expect(content.getByText(/Couldn’t prepare the report/)).toBeVisible()
      await expect(content.getByText(/no internal error has been kept/i)).toHaveCount(0)

      // AND: no last-error link, and the installation report still offered
      await expect(lastErrorLinkIn(content)).toHaveCount(0)
      await expect(installationLinkIn(content)).toBeVisible()
    }
  )

  test(
    'ADMIN-DASHBOARD-PROBLEM-REPORTING-007: in French, the page is titled Signaler un problème and its palette group is Aide',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, signIn, page }) => {
      // GIVEN: an admin who reads the console in French
      await bootAndSignInConsole({ startServerWithSchema, signIn }, reportingApp, ADMIN)
      await page.goto(consolePath('profile'))
      await saveConsoleLanguage(page, 'fr-FR')

      // WHEN: the admin opens the page
      await page.goto(REPORT_PAGE)

      // THEN: it is titled in French
      await expect(
        page.getByRole('heading', { level: 1, name: 'Signaler un problème' })
      ).toBeVisible()
      await expect(page).toHaveTitle(/Signaler un problème/)

      // WHEN: the admin types "aide" in the palette
      const dialog = await searchPalette(page, 'aide')

      // THEN: the French Help group offers the French entry
      await expect(
        dialog
          .getByRole('group', { name: 'Aide' })
          .getByRole('option', { name: 'Signaler un problème' })
      ).toHaveCount(1)
    }
  )

  test(
    'ADMIN-DASHBOARD-PROBLEM-REPORTING-008: a signed-in member opening the page gets 404, with no console navigation',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, signIn, signUp, page }) => {
      // GIVEN: the page answering its admin — a missing route would answer 404 too
      await bootAndSignInConsole({ startServerWithSchema, signIn }, reportingApp, ADMIN)
      expect((await page.goto(REPORT_PAGE))?.status()).toBe(200)

      // AND: a member, signed in
      await page.request.post('/api/auth/sign-out')
      await signUp(MEMBER)
      await signIn({ email: MEMBER.email, password: MEMBER.password })

      // WHEN: the member opens the page
      const response = await page.goto(REPORT_PAGE)

      // THEN: 404, and nothing of the console
      expect(response?.status()).toBe(404)
      await expect(page.getByRole('navigation', { name: 'Console' })).toHaveCount(0)
    }
  )

  // ── @regression ──────────────────────────────────────────────────────────
  //
  // ONE boot. The empty state is read before any error is kept, the last-error
  // link after; the language switch changes every later string, so it runs
  // after the English steps, and the member's refusal runs last.

  test(
    'ADMIN-DASHBOARD-PROBLEM-REPORTING-REGRESSION: an operator finds Report a problem by typing report and help, opens the installation report, then the last internal error’s once the server keeps one, and reads it in French, while a member is refused',
    { tag: ['@regression', '@domain:admin'] },
    async ({ startServerWithSchema, signIn, signUp, page, context }) => {
      await bootAndSignInConsole({ startServerWithSchema, signIn }, reportingApp, ADMIN)
      const content = page.locator('#admin-surface-content')

      await test.step('ADMIN-DASHBOARD-PROBLEM-REPORTING-001: "report" finds the entry in the Help group, and it opens the page', async () => {
        await page.goto(consolePath('users'))
        const dialog = await searchPalette(page, 'report')
        await dialog
          .getByRole('group', { name: 'Help' })
          .getByRole('option', { name: 'Report a problem' })
          .click()
        await expect(page).toHaveURL(/\/_admin\/report$/)
        await expect(
          page.getByRole('heading', { level: 1, name: 'Report a problem' })
        ).toBeVisible()
        await expect(
          page.getByRole('navigation', { name: 'Console' }).locator('a[href$="/_admin/report"]')
        ).toHaveCount(0)
      })

      await test.step('ADMIN-DASHBOARD-PROBLEM-REPORTING-002: "help" finds the Help group', async () => {
        const dialog = await searchPalette(page, 'help')
        await expect(
          dialog
            .getByRole('group', { name: 'Help' })
            .getByRole('option', { name: 'Report a problem' })
        ).toHaveCount(1)
        await page.keyboard.press('Escape')
      })

      await test.step('ADMIN-DASHBOARD-PROBLEM-REPORTING-005: with nothing kept, a calm line and the installation link', async () => {
        await answerNothingKept(page)
        await page.goto(REPORT_PAGE)
        await expect(content.getByText(/no internal error has been kept/i)).toBeVisible()
        await expect(lastErrorLinkIn(content)).toHaveCount(0)
        await expect(installationLinkIn(content)).toBeVisible()
        await page.unroute('**/api/admin/reports/latest')
      })

      await test.step('ADMIN-DASHBOARD-PROBLEM-REPORTING-003: Report on GitHub links the installation address', async () => {
        const installation = await addressOf(page.request, '/api/admin/reports/installation')
        const link = installationLinkIn(content)
        await expect(link).toHaveAttribute('href', installation)
        await expect(link).toHaveAttribute('target', '_blank')
        await expect(link).toHaveAccessibleDescription(REPORT_HINT)
      })

      await test.step('ADMIN-DASHBOARD-PROBLEM-REPORTING-004: a kept error adds its report and its copyable request id', async () => {
        const requestId = await recordInternalError(page.request)
        const lastError = await addressOf(page.request, `/api/admin/reports/requests/${requestId}`)
        await page.goto(REPORT_PAGE)
        await expect(lastErrorLinkIn(content)).toHaveAttribute('href', lastError)
        await expect(content.getByText(requestId, { exact: true })).toBeVisible()
        await context.grantPermissions(['clipboard-read', 'clipboard-write'])
        await content.getByRole('button', { name: 'Copy request ID', exact: true }).click()
        expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(requestId)
      })

      await test.step('ADMIN-DASHBOARD-PROBLEM-REPORTING-006: a failed last-error read says the report couldn’t be prepared', async () => {
        await page.route('**/api/admin/reports/latest', (route) =>
          route.fulfill({ status: 503, contentType: 'application/json', body: '{}' })
        )
        await page.goto(REPORT_PAGE)
        await expect(content.getByText(/Couldn’t prepare the report/)).toBeVisible()
        await expect(lastErrorLinkIn(content)).toHaveCount(0)
        await expect(installationLinkIn(content)).toBeVisible()
        await page.unroute('**/api/admin/reports/latest')
      })

      await test.step('ADMIN-DASHBOARD-PROBLEM-REPORTING-007: in French, Signaler un problème under Aide', async () => {
        await page.goto(consolePath('profile'))
        await saveConsoleLanguage(page, 'fr-FR')
        await page.goto(REPORT_PAGE)
        await expect(
          page.getByRole('heading', { level: 1, name: 'Signaler un problème' })
        ).toBeVisible()
        const dialog = await searchPalette(page, 'aide')
        await expect(
          dialog
            .getByRole('group', { name: 'Aide' })
            .getByRole('option', { name: 'Signaler un problème' })
        ).toHaveCount(1)
        await page.keyboard.press('Escape')
      })

      await test.step('ADMIN-DASHBOARD-PROBLEM-REPORTING-008: a member gets 404', async () => {
        await page.request.post('/api/auth/sign-out')
        await signUp(MEMBER)
        await signIn({ email: MEMBER.email, password: MEMBER.password })
        expect((await page.goto(REPORT_PAGE))?.status()).toBe(404)
        await expect(page.getByRole('navigation', { name: 'Console' })).toHaveCount(0)
      })
    }
  )
})
