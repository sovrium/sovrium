/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { expect, test } from '@/specs/fixtures/hermetic'
import { SEED_DAY, TOM, listRecords, signIn, useSeededTemplate } from './harbourline'
import type { Page } from '@playwright/test'

/**
 * E2E Tests for the expenses template: forms and intake (area FRM)
 *
 * Source: docs/user-stories/template-apps/expenses/stories.md (US-TEMPLATE-EXPENSES-005)
 * Rows: docs/user-stories/template-apps/expenses/stories.md, FRM-01
 *
 * The one row in scope has a criterion asserting what the template does, and
 * the regression folds it.
 */

// ── The criteria ──────────────────────────────────────────────────────────────

/** APP-TEMPLATE-EXPENSES-043 — FRM-01 */
async function expectSubmitExpenseForm(page: Page, url: string): Promise<void> {
  // Tom sends an expense through a form, and it lands as a row of the expense sheet
  await signIn(page, url, TOM)
  // The form is reached from the expense sheet's header
  await page.goto(`${url}/expenses`)
  await page.getByRole('link', { name: 'Submit an expense', exact: true }).click()
  await expect(page).toHaveURL(`${url}/submit-expense`)
  await expect(page.getByRole('heading', { level: 1, name: 'Submit an expense' })).toBeVisible()
  // Date, merchant, budget line and amount are required, as on the sheet
  await page.getByLabel(/^Date/).fill(SEED_DAY)
  await page.getByLabel(/^Merchant/).fill('Kiosque Gare Saint-Charles')
  const budgetLine = page.getByLabel(/^Budget line/)
  if ((await budgetLine.evaluate((el) => el.tagName)) === 'SELECT') {
    await budgetLine.selectOption({ label: 'Travel' })
  } else {
    await budgetLine.click()
    await page.getByRole('option', { name: 'Travel', exact: true }).click()
  }
  await page.getByLabel(/^Amount/).fill('7.80')
  await page.getByRole('button', { name: 'Submit expense', exact: true }).click()
  try {
    await expect
      .poll(
        async () =>
          (await listRecords(page.request, url, 'expenses')).find(
            (r) => r.fields['merchant'] === 'Kiosque Gare Saint-Charles'
          )?.fields['status']
      )
      .toBe('Submitted')
  } finally {
    for (const row of (await listRecords(page.request, url, 'expenses')).filter(
      (r) => r.fields['merchant'] === 'Kiosque Gare Saint-Charles'
    )) {
      await page.request.delete(`${url}/api/tables/expenses/records/${row.id}`)
    }
  }
}

test.describe('US-TEMPLATE-EXPENSES-005: Forms and intake', () => {
  const app = useSeededTemplate()

  test(
    'APP-TEMPLATE-EXPENSES-043: FRM-01 · Submit an expense, reached from the expense sheet, lands each answer as a Submitted row of the sheet',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the template, where /submit-expense holds a form writing into expenses, linked from the expense sheet header
      // WHEN: Tom follows the link and sends a station kiosk receipt through it, dated, under Travel
      // THEN: the expense sheet holds it, Submitted
      await expectSubmitExpenseForm(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-EXPENSES-FRM-REGRESSION: a form feeds the expense sheet',
    { tag: ['@regression', '@domain:templates'] },
    async ({ page }) => {
      await test.step('APP-TEMPLATE-EXPENSES-043: the expense form', async () => {
        await expectSubmitExpenseForm(page, app.url())
      })
    }
  )
})
