/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { MailpitHelper } from '@/specs/fixtures/email'
import { expect, test } from '@/specs/fixtures/hermetic'
import { NADIA, TOM, dataGrid, recordRows, signIn, useSeededTemplate } from './harbourline'
import type { Page } from '@playwright/test'

/**
 * E2E Tests for the expenses template: pages and publishing (area APP)
 *
 * Source: docs/user-stories/template-apps/expenses/stories.md (US-TEMPLATE-EXPENSES-007)
 * Rows: docs/user-stories/template-apps/expenses/stories.md, APP-01 to APP-04
 *
 * Each criterion asserts what the template does, and the regression folds them
 * all.
 *
 * The app boots with mail pointed at the shared mail catcher.
 */

const mailpit = new MailpitHelper()

// ── The criteria ──────────────────────────────────────────────────────────────

/** APP-TEMPLATE-EXPENSES-047 — APP-04 */
async function expectSheetsAsAnApp(page: Page, url: string): Promise<void> {
  // The sheets are pages of an app, reached from a sidebar that starts at the Summary
  await page.goto(`${url}/`)
  const nav = page.getByRole('navigation').first()
  for (const [label, path, heading] of [
    ['Expenses', '/expenses', 'Expenses'],
    ['Budgets', '/budgets', 'Budgets'],
    ['Summary', '/', 'Summary'],
  ] as const) {
    await nav.getByRole('link', { name: new RegExp(`^${label}`) }).click()
    await expect(page).toHaveURL(`${url}${path}`)
    await expect(page.getByRole('heading', { level: 1, name: heading })).toBeVisible()
  }
  await page.goto(`${url}/expenses`)
  await expect(recordRows(dataGrid(page))).toHaveCount(6)
}

/** APP-TEMPLATE-EXPENSES-048 — APP-01 */
async function expectPublishedBudgets(page: Page, visitor: Page, url: string): Promise<void> {
  // A visitor who is not signed in opens the published page by its link
  await visitor.goto(`${url}/shared/budgets`)
  await expect(visitor).toHaveURL(`${url}/shared/budgets`)
  await expect(visitor.getByRole('heading', { level: 1, name: 'Budget by category' })).toBeVisible()
  const chart = visitor
    .getByRole('region', { name: 'Budget by category' })
    .locator('[data-component-type="chart"]')
  await expect(chart.locator('.recharts-bar-rectangle')).toHaveCount(5)
  // Only the published view is open to her: the budget lines and their monthly budget
  const view = await visitor.request.get(`${url}/api/tables/budgets/views/published_spend/records`)
  expect(view.status()).toBe(200)
  const lines = ((await view.json()) as { records: readonly { fields: Record<string, unknown> }[] })
    .records
  expect(lines).toHaveLength(5)
  for (const line of lines) {
    expect(Object.keys(line.fields).sort()).toEqual(['category', 'monthly_budget'])
  }
  // Nothing of an expense is published, and the sheets stay closed to her
  await expect(visitor.locator('body')).not.toContainText('Skylane Air')
  expect((await visitor.request.get(`${url}/api/tables/expenses/records`)).ok()).toBe(false)
  // The page is reached by its link, never from the app's sidebar
  await page.goto(`${url}/`)
  await expect(
    page.getByRole('navigation').first().locator('a[href="/shared/budgets"]')
  ).toHaveCount(0)
}

/** APP-TEMPLATE-EXPENSES-049 — APP-02 */
async function expectExpensesPrinted(page: Page, url: string): Promise<void> {
  await page.goto(`${url}/expenses`)
  const print = page
    .getByRole('group', { name: 'Sheet actions' })
    .getByRole('link', { name: /^Print/ })
  await expect(print).toHaveAccessibleName('Print (opens in a new tab)')
  // Print opens the print document of the sheet in a new tab, every row under its header
  const [document] = await Promise.all([page.context().waitForEvent('page'), print.click()])
  await document.waitForLoadState()
  expect(new URL(document.url()).pathname).toBe('/api/tables/expenses/print')
  await expect(document.locator('[data-print-table] tbody tr')).toHaveCount(6)
  await expect(document.locator('[data-print-table]')).toContainText('Skylane Air')
  await expect(document.getByRole('button', { name: 'Print' })).toBeVisible()
  await document.close()
}

/** APP-TEMPLATE-EXPENSES-050 — APP-03 */
async function expectSheetEmailedToTheAccountant(page: Page, url: string): Promise<void> {
  const accountant = mailpit.email('accountant')
  await page.goto(`${url}/expenses`)
  // Nadia emails the sheet to the accountant as a CSV file, with a message
  await page.getByRole('button', { name: 'Email to accountant', exact: true }).click()
  const dialog = page.getByRole('dialog')
  await dialog.getByLabel('To').fill(accountant)
  await dialog.getByRole('radio', { name: 'CSV' }).check()
  await dialog.getByLabel('Message').fill('The November expenses, as promised.')
  await dialog.getByRole('button', { name: 'Send' }).click()
  // The accountant receives one mail carrying the expenses as a file, and the message
  const mail = await mailpit.waitForEmail((m) => m.To.some((to) => to.Address === accountant))
  expect(mail.Text).toContain('The November expenses, as promised.')
  const full = (await mailpit.getEmailById(mail.ID)) as {
    Attachments?: readonly { FileName: string }[]
  }
  expect(full.Attachments?.map((a) => a.FileName)).toEqual([
    expect.stringMatching(/^expenses-\d{4}-\d{2}-\d{2}\.csv$/),
  ])
}

/** APP-TEMPLATE-EXPENSES-049 and 050 — a member sees neither button */
async function expectMemberHasNoPrintNorEmail(page: Page, url: string): Promise<void> {
  await signIn(page, url, TOM)
  await page.goto(`${url}/expenses`)
  await expect(recordRows(dataGrid(page))).toHaveCount(3)
  await expect(
    page.getByRole('group', { name: 'Sheet actions' }).getByRole('link', { name: /^Print/ })
  ).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Email to accountant' })).toHaveCount(0)
}

test.describe('US-TEMPLATE-EXPENSES-007: Pages and publishing', () => {
  const app = useSeededTemplate(() =>
    mailpit.getSmtpEnv('accounts@harbourline.example', { fromName: 'Harbourline Studio' })
  )

  test.beforeEach(async ({ page }) => {
    await signIn(page, app.url(), NADIA)
  })

  test(
    'APP-TEMPLATE-EXPENSES-047: APP-04 · the sheets are pages of an app, reached from a sidebar that starts at the Summary',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: Nadia on the Summary
      // WHEN: she follows Expenses, Budgets and Summary in the sidebar
      // THEN: each page opens, the expense sheet with its six rows
      await expectSheetsAsAnApp(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-EXPENSES-048: APP-01 · the template publishes the budget by category at /shared/budgets, read by anyone with its link and named in no sidebar',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page, browser }) => {
      // GIVEN: the template, where /shared/budgets charts the public view Published budgets of the budget lines
      // WHEN: a visitor who is not signed in opens it, and Nadia reads her sidebar
      // THEN: five bars, only the category and monthly budget published, no expense, and no sidebar link to it
      const context = await browser.newContext()
      try {
        await expectPublishedBudgets(page, await context.newPage(), app.url())
      } finally {
        await context.close()
      }
    }
  )

  test(
    'APP-TEMPLATE-EXPENSES-049: APP-02 · Print, in the Sheet actions above the expense sheet, opens its print document with every row under its header, for the admin alone; a member is offered no Print',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the template, where the Sheet actions group of /expenses carries a Print link beside Email to accountant, and only the admin may take the rows out
      // WHEN: Nadia presses Print, then Tom opens the sheet
      // THEN: a new tab prints the six rows, and Tom has no Print
      await expectExpensesPrinted(page, app.url())
      await expectMemberHasNoPrintNorEmail(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-EXPENSES-050: APP-03 · Email to accountant sends the expense sheet as a CSV file with a message, a button only the admin has',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the template, where the expense page carries an Email to accountant button
      // WHEN: Nadia emails the sheet as CSV to the accountant, then Tom opens the sheet
      // THEN: the accountant receives the file and the message, and Tom has no such button
      await expectSheetEmailedToTheAccountant(page, app.url())
      await expectMemberHasNoPrintNorEmail(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-EXPENSES-APP-REGRESSION: the sheets are pages of one app',
    { tag: ['@regression', '@domain:templates'] },
    async ({ page, browser }) => {
      test.setTimeout(300_000)
      const url = app.url()

      await test.step('APP-TEMPLATE-EXPENSES-050: the sheet emailed to the accountant', async () => {
        await expectSheetEmailedToTheAccountant(page, url)
        await expectMemberHasNoPrintNorEmail(page, url)
      })

      await test.step('APP-TEMPLATE-EXPENSES-049: the sheet printed', async () => {
        await signIn(page, url, NADIA)
        await expectExpensesPrinted(page, url)
        await expectMemberHasNoPrintNorEmail(page, url)
      })

      await test.step('APP-TEMPLATE-EXPENSES-048: the budgets published', async () => {
        const context = await browser.newContext()
        try {
          await expectPublishedBudgets(page, await context.newPage(), url)
        } finally {
          await context.close()
        }
      })

      await test.step('APP-TEMPLATE-EXPENSES-047: an app of pages', async () => {
        await signIn(page, url, NADIA)
        await expectSheetsAsAnApp(page, url)
      })
    }
  )
})
