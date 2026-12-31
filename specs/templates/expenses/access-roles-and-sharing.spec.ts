/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { expect, test } from '@/specs/fixtures/hermetic'
import {
  NADIA,
  SEED_PASSWORD,
  TOM,
  apiAs,
  recordBy,
  signIn,
  useSeededTemplate,
} from './harbourline'
import type { Page } from '@playwright/test'

/**
 * E2E Tests for the expenses template: access, roles and sharing (area ACC)
 *
 * Source: docs/user-stories/template-apps/expenses/stories.md (US-TEMPLATE-EXPENSES-009)
 * Rows: docs/user-stories/template-apps/expenses/stories.md, ACC-01 to ACC-04
 *
 * Each criterion asserts what the template does, and the regression folds them
 * all, except a criterion that boots a copy of its own.
 */

// ── The criteria ──────────────────────────────────────────────────────────────

/** APP-TEMPLATE-EXPENSES-056 — ACC-01 */
async function expectEditorsAndTheAdmin(page: Page, url: string): Promise<void> {
  const tom = await apiAs(url, TOM)
  try {
    // Tom edits a row of his own, but deleting it answers 404; the admin can
    const bureau = await recordBy(tom, url, 'expenses', ['merchant', 'Bureau Plus'])
    expect(
      (
        await tom.patch(`/api/tables/expenses/records/${bureau.id}`, {
          data: { fields: { notes: 'Paper for the studio printer' } },
        })
      ).status()
    ).toBe(200)
    expect((await tom.delete(`/api/tables/expenses/records/${bureau.id}`)).status()).toBe(404)
    expect(
      (await recordBy(page.request, url, 'expenses', ['merchant', 'Bureau Plus'])).fields['notes']
    ).toBe('Paper for the studio printer')
    // On the budget sheet he reads and changes nothing
    const meals = await recordBy(tom, url, 'budgets', ['category', 'Meals'])
    expect(
      (
        await tom.patch(`/api/tables/budgets/records/${meals.id}`, {
          data: { fields: { monthly_budget: 400 } },
        })
      ).status()
    ).toBe(404)
    await page.request.patch(`${url}/api/tables/expenses/records/${bureau.id}`, {
      data: { fields: { notes: null } },
    })
  } finally {
    await tom.dispose()
  }
}

/** APP-TEMPLATE-EXPENSES-057 — ACC-02 */
async function expectProtectedFields(url: string): Promise<void> {
  // The Status and Paid by fields are protected: a member's write answers 404 and changes nothing
  const tom = await apiAs(url, TOM)
  const nadia = await apiAs(url, NADIA)
  try {
    const typeforge = await recordBy(tom, url, 'expenses', ['merchant', 'Typeforge'])
    const nadiaId = (
      (await (await nadia.get('/api/auth/get-session')).json()) as { user: { id: string } }
    ).user.id
    for (const fields of [{ status: 'Reimbursed' }, { paid_by: nadiaId }]) {
      expect(
        (
          await tom.patch(`/api/tables/expenses/records/${typeforge.id}`, { data: { fields } })
        ).status(),
        JSON.stringify(fields)
      ).toBe(404)
    }
    expect(
      (await recordBy(nadia, url, 'expenses', ['merchant', 'Typeforge'])).fields['status']
    ).toBe('Approved')
  } finally {
    await tom.dispose()
    await nadia.dispose()
  }
}

/** APP-TEMPLATE-EXPENSES-058 — ACC-04 */
async function expectTwoStepTurnedOnByTom(page: Page, url: string): Promise<void> {
  // Tom, a member, opens his own account page from the sidebar
  await signIn(page, url, TOM)
  await page.goto(`${url}/`)
  await page
    .getByRole('navigation')
    .first()
    .getByRole('link', { name: /^Account/ })
    .click()
  await expect(page).toHaveURL(`${url}/account`)
  // He turns two-step verification on himself, with his password
  await page.locator('input[type="password"]').first().fill(SEED_PASSWORD)
  await page.getByRole('button', { name: 'Turn on two-step verification', exact: true }).click()
  // He is shown the QR code and the key for his authenticator app
  await expect(page.getByRole('img', { name: 'QR code for your authenticator app' })).toBeVisible()
  await expect(page.getByTestId('totp-secret')).toBeVisible()
}

/** APP-TEMPLATE-EXPENSES-077 — ACC-03 */
async function expectExportKeptToTheAdmin(page: Page, url: string): Promise<void> {
  const tom = await apiAs(url, TOM)
  try {
    // Tom reads his expenses, but the bulk export answers as a table he may not export
    expect((await tom.get('/api/tables/expenses/records')).status()).toBe(200)
    const refused = await tom.get('/api/tables/expenses/export')
    expect(refused.status()).toBe(404)
    expect(await refused.text()).not.toContain('Bureau Plus')
  } finally {
    await tom.dispose()
  }
  // Nadia, the admin, downloads the sheet
  const csv = await page.request.get(`${url}/api/tables/expenses/export`)
  expect(csv.status()).toBe(200)
  expect(await csv.text()).toContain('Bureau Plus')
}

test.describe('US-TEMPLATE-EXPENSES-009: Access, roles and sharing', () => {
  const app = useSeededTemplate()

  test.beforeEach(async ({ page }) => {
    await signIn(page, app.url(), NADIA)
  })

  test(
    'APP-TEMPLATE-EXPENSES-056: ACC-01 · a member edits the rows they paid for but deletes none and leaves the budgets alone, the admin keeps the rest',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: Tom, a member, and Nadia, the admin
      // WHEN: Tom edits his Bureau Plus row, tries to delete it and to raise a budget
      // THEN: the edit goes through, the other two answer 404
      await expectEditorsAndTheAdmin(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-EXPENSES-057: ACC-02 · the Status and Paid by fields are protected, a member writing them answered 404',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: Tom and his approved Typeforge row
      // WHEN: he sets it to Reimbursed, then gives it to Nadia
      // THEN: both answer 404 and the row stays Approved
      await expectProtectedFields(app.url())
    }
  )

  test(
    'APP-TEMPLATE-EXPENSES-058: ACC-04 · a member turns on two-step verification herself, from the Account page of the sidebar',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the template, where /account carries an enableTwoFactor form for every signed-in person
      // WHEN: Tom opens Account from the sidebar and turns two-step verification on with his password
      // THEN: he is shown the QR code and the key for his authenticator app
      await expectTwoStepTurnedOnByTom(page, app.url())
    }
  )

  test(
    "APP-TEMPLATE-EXPENSES-077: ACC-03 · the template keeps the bulk export of the expenses to the admin: Tom's CSV export answers 404 while Nadia downloads the sheet",
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the template, where the expenses name the admin as their export audience
      // WHEN: Tom, a member, asks for the CSV export, then Nadia does
      // THEN: Tom's answers 404 with no expense in it, Nadia's holds the sheet
      await expectExportKeptToTheAdmin(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-EXPENSES-ACC-REGRESSION: the roles and the protected fields the template declares',
    { tag: ['@regression', '@domain:templates'] },
    async ({ page }) => {
      test.setTimeout(300_000)
      const url = app.url()

      await test.step('APP-TEMPLATE-EXPENSES-077: the template keeps the bulk export of the expenses to the admin: Tom’s', async () => {
        await expectExportKeptToTheAdmin(page, url)
      })

      await test.step('APP-TEMPLATE-EXPENSES-058: a member turns on two-step verification herself, from the Account page', async () => {
        await expectTwoStepTurnedOnByTom(page, url)
      })

      await test.step('APP-TEMPLATE-EXPENSES-056: members and the admin', async () => {
        await expectEditorsAndTheAdmin(page, app.url())
      })

      await test.step('APP-TEMPLATE-EXPENSES-057: protected fields', async () => {
        await expectProtectedFields(app.url())
      })
    }
  )
})
