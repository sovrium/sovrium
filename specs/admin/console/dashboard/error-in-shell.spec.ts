/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * E2E specs for a console page that fails to draw: the console answers `500`
 * with its own error page inside the shell, naming the request and offering
 * the report, while a member and the app's visitors see nothing of it.
 *
 * Source story: docs/user-stories/as-business-admin/admin/console/dashboard/error-in-shell.md
 * Validates: US-ADMIN-CONSOLE-DASHBOARD-ERROR-IN-SHELL
 * Behaviour and accessible names only.
 *
 * The failures are REAL ones. A defect: the non-production fault seam
 * `SOVRIUM_FAULT_INJECTION=page:<path>` makes the render of the request at that
 * path throw, as a bug in a page's render would; the seam is read from the
 * server's environment, so those boots are spawned. A setup fault: the table a
 * console record page reads dropped under the running app, which the report read
 * answers with its fix code.
 */

import { consolePath } from '@/specs/admin/console/_helpers'
import { test, expect } from '@/specs/fixtures'
import { waitForIslandReady } from '@/specs/fixtures/island'
import type { Locator, Page } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

const ADMIN = { email: 'nora@example.com', password: 'AdminPass123!', name: 'Nora Lind' }
const MEMBER = { email: 'sam@example.com', password: 'MemberPass123!', name: 'Sam Okoro' }

/** An operator app: one table the console lists, and one public page a visitor reads. */
const internalErrorApp = {
  name: 'console-internal-error-app',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  tables: [
    {
      id: 1,
      name: 'invoices',
      fields: [
        { id: 1, name: 'customer', type: 'single-line-text' },
        { id: 2, name: 'total', type: 'integer' },
      ],
    },
  ],
  pages: [
    {
      id: 'about',
      name: 'about',
      path: '/about',
      meta: { lang: 'en-US', title: 'About', description: 'About this workshop' },
      components: [{ type: 'text', element: 'h1', content: 'About the workshop' }],
    },
  ],
} as const

/** The console page the defect seam breaks. */
const FAILING_PAGE = consolePath('records', 'invoices')

/** Boot spawned with the seam breaking the render of `path`, and sign the admin in. */
async function bootWithBrokenPage(
  fixtures: {
    readonly startServerWithSchema: (
      app: typeof internalErrorApp,
      options: Record<string, unknown>
    ) => Promise<unknown>
    readonly signIn: (data: { email: string; password: string }) => Promise<unknown>
  },
  path: string
): Promise<void> {
  await fixtures.startServerWithSchema(internalErrorApp, {
    mode: 'spawn',
    adminBootstrap: ADMIN,
    env: { SOVRIUM_FAULT_INJECTION: `page:${path}` },
  })
  await fixtures.signIn({ email: ADMIN.email, password: ADMIN.password })
}

const REPORT_LINK_NAME = 'Report on GitHub (opens GitHub in a new tab)'
const BLANK_ISSUE_LINK_NAME = 'Open a blank issue (opens GitHub in a new tab)'
const REPORT_HINT =
  'Opens a prefilled GitHub issue — nothing is sent until you submit it; review it first.'
const PAGE_SENTENCE =
  'Sovrium hit an internal error while drawing it. Your data is unchanged. Reload the page; if it fails again, report it so it gets fixed.'

/** The console's error page, found by its heading. */
const errorPage = (page: Page): Locator =>
  page.locator('#admin-surface-content').filter({
    has: page.getByRole('heading', { name: 'This page couldn’t load' }),
  })

/**
 * Insert one invoice, check its console page draws, then drop `invoices` under the
 * running app, and return that page's address. The invoice's own page reads its row
 * on the server while it draws, so the dropped table makes its render fail; the
 * table's list page loads its rows in the browser, so it does not fail on the server.
 */
async function dropInvoicesUnderAnInvoicePage(
  page: Page,
  executeQuery: (sql: string) => Promise<{ readonly rows: readonly Record<string, unknown>[] }>
): Promise<string> {
  const [invoice] = (
    await executeQuery(
      "INSERT INTO invoices (customer, total) VALUES ('Northwind Traders', 1200) RETURNING id"
    )
  ).rows
  const invoicePage = consolePath('records', 'invoices', String(invoice!.id))
  expect((await page.goto(invoicePage))?.status()).toBe(200)
  await executeQuery('DROP TABLE invoices')
  return invoicePage
}

/** Open the failing page, returning its status and the request id its header names. */
async function openFailing(page: Page, path: string): Promise<{ status: number; id: string }> {
  const response = await page.goto(path)
  return { status: response?.status() ?? 0, id: response?.headers()['x-request-id'] ?? '' }
}

test.describe('US-ADMIN-CONSOLE-DASHBOARD-ERROR-IN-SHELL: Answer a console page that fails to draw inside the console shell', () => {
  test(
    'ADMIN-DASHBOARD-INTERNAL-ERROR-001: a signed-in admin opening a console page whose render fails gets 500 inside the console shell, saying the page couldn’t load and the data is unchanged, with the request id to copy, Back to Overview and Reload',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, signIn, page, context }) => {
      // GIVEN: an admin, and a console page whose render throws
      await bootWithBrokenPage({ startServerWithSchema, signIn }, FAILING_PAGE)

      // WHEN: the admin opens it
      const { status, id } = await openFailing(page, FAILING_PAGE)

      // THEN: the answer is a 500, drawn inside the console
      expect(status).toBe(500)
      expect(id).not.toBe('')
      await expect(page.getByRole('navigation', { name: 'Console' })).toBeVisible()

      // AND: it says what happened, and that nothing was lost
      const failure = errorPage(page)
      await expect(failure.getByText('500', { exact: true })).toBeVisible()
      await expect(failure.getByRole('heading', { name: 'This page couldn’t load' })).toBeVisible()
      await expect(failure.getByText(PAGE_SENTENCE, { exact: true })).toBeVisible()

      // AND: it names the request its header names, and copies it
      await expect(failure.getByText(id, { exact: true })).toBeVisible()
      await context.grantPermissions(['clipboard-read', 'clipboard-write'])
      await failure.getByRole('button', { name: 'Copy request ID', exact: true }).click()
      expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(id)

      // AND: two ways on — back to the Overview, or try again
      await expect(failure.getByRole('link', { name: 'Back to Overview' })).toHaveAttribute(
        'href',
        consolePath()
      )
      await expect(failure.getByRole('button', { name: 'Reload', exact: true })).toBeVisible()
    }
  )

  test(
    'ADMIN-DASHBOARD-INTERNAL-ERROR-002: the console error page links Report on GitHub, in a new tab, to the report the request read answers for its request id',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, signIn, page }) => {
      // GIVEN: an admin, and a console page that cannot draw
      await bootWithBrokenPage({ startServerWithSchema, signIn }, FAILING_PAGE)

      // WHEN: the admin opens it
      const { id } = await openFailing(page, FAILING_PAGE)

      // AND: the report the server keeps for that request
      const answered = await page.request.get(`/api/admin/reports/requests/${id}`)
      expect(answered.status()).toBe(200)
      const { url } = (await answered.json()) as { readonly url: string }

      // THEN: the page links exactly that report, in a new tab
      const report = errorPage(page).getByRole('link', { name: REPORT_LINK_NAME, exact: true })
      await expect(report).toHaveAttribute('href', url)
      await expect(report).toHaveAttribute('target', '_blank')
      await expect(report).toHaveAttribute('rel', /noopener/)

      // AND: it is described as a GitHub issue that nothing sends until submitted
      await expect(report).toHaveAccessibleDescription(REPORT_HINT)
    }
  )

  test(
    'ADMIN-DASHBOARD-INTERNAL-ERROR-003: while the report is prepared the page holds a Preparing the report slot; a failed report read says it couldn’t be prepared and opens a blank issue; a 404 says the error is no longer kept',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, signIn, page }) => {
      // GIVEN: an admin, a console page that cannot draw, and its report read
      // held in flight
      await bootWithBrokenPage({ startServerWithSchema, signIn }, FAILING_PAGE)
      const gate: { open?: () => void } = {}
      const held = new Promise<void>((resolve) => {
        gate.open = resolve
      })
      await page.route('**/api/admin/reports/requests/**', async (route) => {
        await held
        await route.continue()
      })

      // WHEN: the admin opens the page
      await openFailing(page, FAILING_PAGE)

      // THEN: the report's place is held by a disabled slot that says so
      const failure = errorPage(page)
      const pending = failure.locator('[data-report-pending]')
      await expect(pending).toHaveText('Preparing the report…')
      await expect(pending).toHaveAttribute('aria-disabled', 'true')
      await expect(failure.getByRole('link', { name: REPORT_LINK_NAME })).toHaveCount(0)
      gate.open?.()
      await expect(failure.getByRole('link', { name: REPORT_LINK_NAME })).toBeVisible()
      await page.unroute('**/api/admin/reports/requests/**')

      // WHEN: the report read fails
      await page.route('**/api/admin/reports/requests/**', (route) =>
        route.fulfill({ status: 503, contentType: 'application/json', body: '{}' })
      )
      await openFailing(page, FAILING_PAGE)

      // THEN: the page says the report couldn't be prepared, and still opens a
      // blank issue at the installation report's address
      await expect(failure.locator('[data-report-unavailable]')).toHaveText(
        'Couldn’t prepare the report. Copy the request ID and include it when you open an issue.'
      )
      const installation = await page.request.get('/api/admin/reports/installation')
      expect(installation.status()).toBe(200)
      await expect(
        failure.getByRole('link', { name: BLANK_ISSUE_LINK_NAME, exact: true })
      ).toHaveAttribute('href', ((await installation.json()) as { readonly url: string }).url)
      await expect(failure.getByRole('link', { name: REPORT_LINK_NAME })).toHaveCount(0)
      await page.unroute('**/api/admin/reports/requests/**')

      // WHEN: the server no longer keeps the error
      await page.route('**/api/admin/reports/requests/**', (route) =>
        route.fulfill({ status: 404, contentType: 'application/json', body: '{}' })
      )
      await openFailing(page, FAILING_PAGE)

      // THEN: the page says so, and links nothing to report
      await expect(failure.locator('[data-report-expired]')).toHaveText(
        'This error is no longer kept on the server, so the report can’t be prefilled. Copy the request ID; the server log still has it.'
      )
      await expect(failure.getByRole('link', { name: REPORT_LINK_NAME })).toHaveCount(0)
      await expect(failure.getByRole('link', { name: BLANK_ISSUE_LINK_NAME })).toHaveCount(0)
    }
  )

  test(
    'ADMIN-DASHBOARD-INTERNAL-ERROR-004: a console page that fails because a table the app declares is missing from its database says what to do, keeps the request id and Reload, and offers no report and no sentence asking for one',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, signIn, page, executeQuery }) => {
      // GIVEN: an admin whose console lists `invoices`, one invoice whose page
      // reads its row while it draws, and that table dropped outside Sovrium
      // under the running app
      await startServerWithSchema(internalErrorApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      const invoicePage = await dropInvoicesUnderAnInvoicePage(page, executeQuery)

      // WHEN: the admin opens that invoice's console page
      const { status, id } = await openFailing(page, invoicePage)

      // THEN: the console's error page, naming the request
      expect(status).toBe(500)
      const failure = errorPage(page)
      await expect(failure.getByText(id, { exact: true })).toBeVisible()

      // AND: it says what to do about the missing table
      await expect(failure.locator('[data-report-fix="database-schema-drift"]')).toBeVisible()

      // AND: Reload stays, and nothing offers a bug report for a setup fault
      await expect(failure.getByRole('button', { name: 'Reload', exact: true })).toBeVisible()
      await expect(failure.getByRole('link', { name: REPORT_LINK_NAME })).toHaveCount(0)
      await expect(failure.getByRole('link', { name: BLANK_ISSUE_LINK_NAME })).toHaveCount(0)
      await expect(failure.getByText(REPORT_HINT, { exact: true })).toHaveCount(0)

      // AND: the page does not ask the operator to report what they can fix themselves
      // — the reload-and-report sentence is the one for an error with no known fix
      await expect(failure).not.toContainText('report it so it gets fixed')
      await expect(failure).not.toContainText(PAGE_SENTENCE)
    }
  )

  test(
    'ADMIN-DASHBOARD-INTERNAL-ERROR-005: a signed-in member opening the same failing console page gets 404, with no console navigation, no request id and no report',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, signIn, signUp, page }) => {
      // GIVEN: a console page that cannot draw — the admin meets its 500
      await bootWithBrokenPage({ startServerWithSchema, signIn }, FAILING_PAGE)
      expect((await openFailing(page, FAILING_PAGE)).status).toBe(500)

      // AND: a member, signed in
      await page.request.post('/api/auth/sign-out')
      await signUp(MEMBER)
      await signIn({ email: MEMBER.email, password: MEMBER.password })

      // WHEN: the member opens the same address
      const { status } = await openFailing(page, FAILING_PAGE)

      // THEN: the console does not exist for them: 404, and nothing of it
      expect(status).toBe(404)
      await expect(page.getByRole('navigation', { name: 'Console' })).toHaveCount(0)
      await expect(page.getByRole('heading', { name: 'This page couldn’t load' })).toHaveCount(0)
      expect(await page.content()).not.toContain('issues/new')
    }
  )

  test(
    'ADMIN-DASHBOARD-INTERNAL-ERROR-006: a visitor of the app whose page fails to draw still gets the app’s own error page, naming the request id and linking no issue tracker, with nothing of the console’s',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, signIn, page }) => {
      // GIVEN: the app's public page broken by the same seam, so a console error
      // page leaking to the public render would be served here
      await bootWithBrokenPage({ startServerWithSchema, signIn }, '/about')
      await page.request.post('/api/auth/sign-out')

      // WHEN: a visitor opens it
      const response = await page.goto('/about')

      // THEN: an internal error, naming the request so it can be quoted
      expect(response?.status()).toBe(500)
      const id = response?.headers()['x-request-id'] ?? ''
      expect(id).not.toBe('')
      const html = await page.content()
      expect(html).toContain(id)

      // AND: no issue tracker, no reporting command and nothing of the console
      expect(html).not.toContain('github.com/sovrium')
      expect(html).not.toContain('issues/new')
      expect(html).not.toContain('sovrium report')
      await expect(page.getByRole('heading', { name: 'This page couldn’t load' })).toHaveCount(0)
      await expect(page.getByRole('navigation', { name: 'Console' })).toHaveCount(0)
    }
  )

  // The console's error page asked for by its own address would be a success
  // reporting a failure that never happened. The console's not-found page
  // already answers its own address with 404; its error page follows the same
  // rule.
  test(
    'ADMIN-DASHBOARD-INTERNAL-ERROR-007: a direct request for the console error page by its own address answers 404, never 200',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, signIn, page }) => {
      // GIVEN: an admin signed in to a console whose pages all draw
      await startServerWithSchema(internalErrorApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: the admin requests the console's error page by its own address
      const response = await page.request.get(consolePath('500'))

      // THEN: it answers 404 — an error page never stands in for a failure
      // that did not happen
      expect(response.status()).toBe(404)

      // AND: the console itself answers, which is what makes the 404 meaningful
      expect((await page.request.get(consolePath())).status()).toBe(200)
    }
  )

  // The console's error page is the console's, so it is drawn
  // only for a caller the console admits. The sign-in page is public — a
  // member signed in to the app still reaches it — and a render failure there
  // must answer the bare error page: no console shell, no operator app name or
  // version, no report action.
  test(
    'ADMIN-DASHBOARD-INTERNAL-ERROR-008: a signed-in member whose console sign-in page fails to draw gets a 500 naming the request id, with no console shell and no report',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, signIn, signUp, page }) => {
      // GIVEN: the console's public sign-in page broken by the fault seam
      const signInPage = consolePath('login')
      await bootWithBrokenPage({ startServerWithSchema, signIn }, signInPage)

      // AND: a member signed in to the app instead of the admin
      await page.request.post('/api/auth/sign-out')
      await signUp(MEMBER)
      await signIn({ email: MEMBER.email, password: MEMBER.password })

      // WHEN: the member opens the sign-in page
      const response = await page.goto(signInPage)

      // THEN: an internal error, naming the request so it can be quoted
      expect(response?.status()).toBe(500)
      const id = response?.headers()['x-request-id'] ?? ''
      expect(id).not.toBe('')
      expect(await page.content()).toContain(id)

      // AND: nothing of the console — the member is not one of its operators
      await expect(page.getByRole('navigation', { name: 'Console' })).toHaveCount(0)
      await expect(page.getByRole('heading', { name: 'This page couldn’t load' })).toHaveCount(0)

      // AND: no report action
      expect(await page.content()).not.toContain('issues/new')
    }
  )

  // ── @regression ──────────────────────────────────────────────────────────
  //
  // Four boots. The first, spawned, breaks the console page with the seam:
  // the admin's steps, then the member's, who needs no reboot. The second
  // points the seam at the console's sign-in page for a member, the third at
  // the public page for the visitor. The setup fault needs the table dropped,
  // which breaks every later step, so it boots last.

  test(
    'ADMIN-DASHBOARD-INTERNAL-ERROR-009: the error page offers Back to Overview, Search and Report on GitHub in one row, and one line says a report sends nothing yet',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, signIn, page }) => {
      // GIVEN: an admin on a console page that cannot draw
      await bootWithBrokenPage({ startServerWithSchema, signIn }, FAILING_PAGE)
      await openFailing(page, FAILING_PAGE)
      const failure = errorPage(page)

      // THEN: the three ways out are together, Back first
      const back = failure.getByRole('link', { name: 'Back to Overview' })
      // The topbar draws a Search button of its own inside the surface: the
      // error page's is the one in the row that holds Back to Overview
      const search = back
        .locator('xpath=ancestor::*[.//button[starts-with(@aria-label, "Search")]][1]')
        .getByRole('button', { name: /^Search/ })
      const report = failure.getByRole('link', { name: REPORT_LINK_NAME })
      await expect(back).toBeVisible()
      await expect(search).toBeVisible()
      await expect(report).toBeVisible()
      // The report island redraws the section once it mounts (it adds the
      // request id and Reload, and the row moves), so the boxes are read only
      // after it has: all three from one layout
      await waitForIslandReady(page, '[data-island="admin-report-link"]')
      await expect(failure.getByRole('button', { name: 'Reload', exact: true })).toBeVisible()
      // One row: the three share a line, read by their vertical centres
      const boxes = await Promise.all([back, search, report].map((action) => action.boundingBox()))
      const middles = boxes.map((box) => Math.round(box!.y + box!.height / 2))
      expect(new Set(middles).size, JSON.stringify(boxes)).toBe(1)

      // AND: what Report does is said once, under them
      await expect(
        failure.getByText(
          'Opens a prefilled GitHub issue — nothing is sent until you submit it; review it first.',
          { exact: true }
        )
      ).toHaveCount(1)

      // WHEN: the admin presses Search
      await search.click()

      // THEN: the palette opens over the error page, which offers the 404's way out
      await expect(page.getByRole('dialog', { name: 'Search' })).toBeVisible()
    }
  )

  // The report island adds the request id line, Reload and its note to the
  // section after first paint. Read the heading's place twice on one viewport:
  // as the server drew it (a browser running no script, so nothing has mounted)
  // and once the island has mounted. Growth below the heading must not move it.
  test(
    'ADMIN-DASHBOARD-INTERNAL-ERROR-010: the error page is laid out once: its heading keeps its place when the report island adds the request id and Reload below it',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, signIn, page, browser }) => {
      // GIVEN: an admin on a console page that cannot draw, at a desktop size
      await page.setViewportSize({ width: 1280, height: 800 })
      await bootWithBrokenPage({ startServerWithSchema, signIn }, FAILING_PAGE)
      const { status } = await openFailing(page, FAILING_PAGE)
      expect(status).toBe(500)
      const heading = errorPage(page).getByRole('heading', { name: 'This page couldn’t load' })

      // WHEN: the same page is read as the server drew it — the admin's session
      // in a browser that runs no script, so no island mounts
      const firstPaint = await browser.newContext({
        javaScriptEnabled: false,
        storageState: await page.context().storageState(),
        viewport: { width: 1280, height: 800 },
      })
      const served = await firstPaint.newPage()
      await served.goto(page.url())
      const servedHeading = errorPage(served).getByRole('heading', {
        name: 'This page couldn’t load',
      })
      await expect(servedHeading).toBeVisible()
      // The control: the island really had not mounted there, so the reading
      // below compares two layouts and not one layout twice
      await expect(served.getByRole('button', { name: 'Reload', exact: true })).toHaveCount(0)
      const before = (await servedHeading.boundingBox())!.y
      await firstPaint.close()

      // AND: once the report island has mounted in the scripted page
      await waitForIslandReady(page, '[data-island="admin-report-link"]')
      await expect(
        errorPage(page).getByRole('button', { name: 'Reload', exact: true })
      ).toBeVisible()
      const after = (await heading.boundingBox())!.y

      // THEN: the heading did not move
      expect(
        Math.abs(after - before),
        `heading top ${String(before)} -> ${String(after)}`
      ).toBeLessThanOrEqual(1)
    }
  )

  test(
    'ADMIN-DASHBOARD-INTERNAL-ERROR-REGRESSION: an operator meets a console page that cannot draw, reads its request id, reports it, finds a setup fault’s fix instead of a report, and a member and a visitor see nothing of it',
    { tag: ['@regression', '@domain:admin'] },
    async ({ startServerWithSchema, signIn, signUp, page, executeQuery, browser }) => {
      await bootWithBrokenPage({ startServerWithSchema, signIn }, FAILING_PAGE)
      const failure = errorPage(page)

      const opened =
        await test.step('ADMIN-DASHBOARD-INTERNAL-ERROR-001: the console answers 500 inside its shell, naming the request', async () => {
          const result = await openFailing(page, FAILING_PAGE)
          expect(result.status).toBe(500)
          await expect(page.getByRole('navigation', { name: 'Console' })).toBeVisible()
          await expect(failure.getByText(PAGE_SENTENCE, { exact: true })).toBeVisible()
          await expect(failure.getByText(result.id, { exact: true })).toBeVisible()
          await expect(failure.getByRole('button', { name: 'Reload', exact: true })).toBeVisible()
          return result
        })

      await test.step('ADMIN-DASHBOARD-INTERNAL-ERROR-010: the heading keeps the place the server drew it at once the report island has mounted', async () => {
        await waitForIslandReady(page, '[data-island="admin-report-link"]')
        const viewport = page.viewportSize() ?? { width: 1280, height: 720 }
        const after = (await failure
          .getByRole('heading', { name: 'This page couldn’t load' })
          .boundingBox())!.y
        const firstPaint = await browser.newContext({
          javaScriptEnabled: false,
          storageState: await page.context().storageState(),
          viewport,
        })
        const served = await firstPaint.newPage()
        await served.goto(page.url())
        await expect(served.getByRole('button', { name: 'Reload', exact: true })).toHaveCount(0)
        const before = (await errorPage(served)
          .getByRole('heading', { name: 'This page couldn’t load' })
          .boundingBox())!.y
        await firstPaint.close()
        expect(Math.abs(after - before)).toBeLessThanOrEqual(1)
      })

      await test.step('ADMIN-DASHBOARD-INTERNAL-ERROR-009: Back to Overview, Search and Report sit in one row, one line says a report sends nothing yet, and Search opens the palette', async () => {
        const back = failure.getByRole('link', { name: 'Back to Overview' })
        const search = back
          .locator('xpath=ancestor::*[.//button[starts-with(@aria-label, "Search")]][1]')
          .getByRole('button', { name: /^Search/ })
        const report = failure.getByRole('link', { name: REPORT_LINK_NAME })
        // Read the boxes from one layout: after the report island has mounted
        // and redrawn the section, Report and Reload drawn
        await waitForIslandReady(page, '[data-island="admin-report-link"]')
        await expect(report).toBeVisible()
        await expect(failure.getByRole('button', { name: 'Reload', exact: true })).toBeVisible()
        const boxes = await Promise.all(
          [back, search, report].map((action) => action.boundingBox())
        )
        expect(new Set(boxes.map((box) => Math.round(box!.y + box!.height / 2))).size).toBe(1)
        await expect(
          failure.getByText(
            'Opens a prefilled GitHub issue — nothing is sent until you submit it; review it first.',
            { exact: true }
          )
        ).toHaveCount(1)
        await search.click()
        await expect(page.getByRole('dialog', { name: 'Search' })).toBeVisible()
        await page.keyboard.press('Escape')
        await expect(page.getByRole('dialog', { name: 'Search' })).toHaveCount(0)
      })

      await test.step('ADMIN-DASHBOARD-INTERNAL-ERROR-002: it links the report the request read answers', async () => {
        const answered = await page.request.get(`/api/admin/reports/requests/${opened.id}`)
        expect(answered.status()).toBe(200)
        await expect(
          failure.getByRole('link', { name: REPORT_LINK_NAME, exact: true })
        ).toHaveAttribute('href', ((await answered.json()) as { readonly url: string }).url)
      })

      await test.step('ADMIN-DASHBOARD-INTERNAL-ERROR-003: a failed report read opens a blank issue instead', async () => {
        await page.route('**/api/admin/reports/requests/**', (route) =>
          route.fulfill({ status: 503, contentType: 'application/json', body: '{}' })
        )
        await openFailing(page, FAILING_PAGE)
        await expect(failure.locator('[data-report-unavailable]')).toBeVisible()
        await expect(failure.getByRole('link', { name: BLANK_ISSUE_LINK_NAME })).toBeVisible()
        await page.unroute('**/api/admin/reports/requests/**')
      })

      await test.step('ADMIN-DASHBOARD-INTERNAL-ERROR-007: the console error page asked for by its own address answers 404', async () => {
        expect((await page.request.get(consolePath('500'))).status()).toBe(404)
        expect((await page.request.get(consolePath())).status()).toBe(200)
      })

      await test.step('ADMIN-DASHBOARD-INTERNAL-ERROR-005: a member gets 404 for the failing console page', async () => {
        await signUp(MEMBER)
        await signIn({ email: MEMBER.email, password: MEMBER.password })
        expect((await openFailing(page, FAILING_PAGE)).status).toBe(404)
        await expect(page.getByRole('navigation', { name: 'Console' })).toHaveCount(0)
      })

      await test.step('ADMIN-DASHBOARD-INTERNAL-ERROR-008: a member whose console sign-in page fails gets the bare error page, no console shell', async () => {
        // Reboot: the seam now breaks the console's public sign-in page
        const signInPage = consolePath('login')
        await startServerWithSchema(internalErrorApp, {
          mode: 'spawn',
          adminBootstrap: ADMIN,
          freshDatabase: true,
          env: { SOVRIUM_FAULT_INJECTION: `page:${signInPage}` },
        })
        await signUp(MEMBER)
        await signIn({ email: MEMBER.email, password: MEMBER.password })
        const response = await page.goto(signInPage)
        expect(response?.status()).toBe(500)
        expect(await page.content()).toContain(response?.headers()['x-request-id'] ?? 'no id')
        await expect(page.getByRole('navigation', { name: 'Console' })).toHaveCount(0)
        expect(await page.content()).not.toContain('issues/new')
      })

      await test.step('ADMIN-DASHBOARD-INTERNAL-ERROR-006: a visitor whose public page fails sees the app’s error page, no console and no tracker', async () => {
        // Reboot: the seam now breaks the public page instead
        await bootWithBrokenPage({ startServerWithSchema, signIn }, '/about')
        await page.request.post('/api/auth/sign-out')
        const response = await page.goto('/about')
        expect(response?.status()).toBe(500)
        const html = await page.content()
        expect(html).toContain(response?.headers()['x-request-id'] ?? 'no request id')
        expect(html).not.toContain('issues/new')
        await expect(page.getByRole('navigation', { name: 'Console' })).toHaveCount(0)
      })

      await test.step('ADMIN-DASHBOARD-INTERNAL-ERROR-004: a dropped table shows its fix and no report', async () => {
        await startServerWithSchema(internalErrorApp, {
          adminBootstrap: ADMIN,
          freshDatabase: true,
        })
        await signIn({ email: ADMIN.email, password: ADMIN.password })
        const invoicePage = await dropInvoicesUnderAnInvoicePage(page, executeQuery)
        expect((await openFailing(page, invoicePage)).status).toBe(500)
        await expect(failure.locator('[data-report-fix="database-schema-drift"]')).toBeVisible()
        await expect(failure.getByRole('link', { name: REPORT_LINK_NAME })).toHaveCount(0)
        await expect(failure).not.toContainText('report it so it gets fixed')
      })
    }
  )
})
