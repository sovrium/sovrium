/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { MailpitHelper } from '@/specs/fixtures/email'
import { expect, test } from '@/specs/fixtures/hermetic'
import {
  NADIA,
  SEED_DAY,
  TOM,
  apiAs,
  dataGrid,
  listRecords,
  recordBy,
  signIn,
  useSeededTemplate,
} from './harbourline'
import type { APIRequestContext, Page } from '@playwright/test'

/**
 * E2E Tests for the expenses template: automations (area AUT)
 *
 * Source: docs/user-stories/template-apps/expenses/stories.md (US-TEMPLATE-EXPENSES-006)
 * Rows: docs/user-stories/template-apps/expenses/stories.md, AUT-01 to AUT-04
 *
 * Each criterion asserts what the template does, and the regression folds them
 * all.
 *
 * The app boots with mail pointed at the shared mail catcher.
 */

const mailpit = new MailpitHelper()

/** Tom adds an expense of `amount` at `merchant`; the caller removes it. */
async function tomAdds(url: string, merchant: string, amount: number): Promise<APIRequestContext> {
  const tom = await apiAs(url, TOM)
  const travel = await recordBy(tom, url, 'budgets', ['category', 'Travel'])
  const created = await tom.post('/api/tables/expenses/records', {
    data: { fields: { date: SEED_DAY, merchant, category: travel.id, amount } },
  })
  expect(created.status()).toBe(201)
  return tom
}

async function removeExpense(page: Page, url: string, merchant: string): Promise<void> {
  for (const row of (await listRecords(page.request, url, 'expenses')).filter(
    (r) => r.fields['merchant'] === merchant
  )) {
    await page.request.delete(`${url}/api/tables/expenses/records/${row.id}`)
  }
}

// ── The criteria ──────────────────────────────────────────────────────────────

/** APP-TEMPLATE-EXPENSES-044 — AUT-01 */
async function expectSubmittedExpenseEmailsNadia(page: Page, url: string): Promise<void> {
  // Nadia's address is the template's own, not one of the catcher's per-test addresses, so the
  // whole mailbox is read and the expense is told apart by a merchant no other run uses
  const merchant = `Gare de Lyon café ${mailpit.testId}`
  const tom = await tomAdds(url, merchant, 6.4)
  try {
    await expect
      .poll(
        async () =>
          (await mailpit.getAllEmails())
            .filter((e) => e.To.some((to) => to.Address === NADIA) && e.Subject.includes(merchant))
            .map((e) => e.Subject),
        { timeout: 20_000 }
      )
      .toEqual([expect.stringMatching(/to approve/i)])
  } finally {
    await tom.dispose()
    await removeExpense(page, url, merchant)
  }
}

/** APP-TEMPLATE-EXPENSES-045 — AUT-03 */
async function expectReferenceFromCode(page: Page, url: string): Promise<void> {
  const tom = await tomAdds(url, 'Night bus 31', 3.2)
  try {
    // A code step numbers the new expense from its id: EXP and four digits
    await expect
      .poll(async () => {
        const bus = await recordBy(page.request, url, 'expenses', ['merchant', 'Night bus 31'])
        return String(bus.fields['reference'] ?? '') === `EXP${String(bus.id).padStart(4, '0')}`
      })
      .toBe(true)
  } finally {
    await tom.dispose()
    await removeExpense(page, url, 'Night bus 31')
  }
}

/** The reviews raised on a sheet, as the sheet lists them. */
async function reviewsOn(page: Page, url: string, table: string) {
  const response = await page.request.get(`${url}/api/tables/${table}/approvals`)
  expect(response.status()).toBe(200)
  return (
    (await response.json()) as {
      approvals: readonly {
        id: string
        status: string
        locked: boolean
        tables?: readonly string[]
      }[]
    }
  ).approvals
}

/** APP-TEMPLATE-EXPENSES-046 — AUT-04 */
async function expectMonthClosedForApproval(page: Page, url: string): Promise<void> {
  const tomPage = await apiAs(url, TOM)
  try {
    // Nadia starts the month-end close from the expense sheet
    await page.goto(`${url}/expenses`)
    await page.getByRole('button', { name: 'Close the month', exact: true }).click()
    // A freeze of both sheets is confirmed first
    const confirm = page.getByRole('alertdialog')
    await expect(confirm).toContainText(
      'Freeze the expense and budget sheets for the month-end review? Nobody can change them until it is decided.'
    )
    await confirm.getByRole('button', { name: 'Close the month', exact: true }).click()

    // One review waits on both sheets, locking them, and the expense sheet says so
    await expect
      .poll(async () => (await reviewsOn(page, url, 'expenses')).map((r) => [r.status, r.locked]))
      .toEqual([['pending', true]])
    const [onBudgets] = await reviewsOn(page, url, 'budgets')
    expect(onBudgets?.tables).toEqual(['expenses', 'budgets'])
    // The review waits in Month-end review, above the expense sheet, saying what it holds back
    await page.reload()
    const review = page.getByRole('region', { name: 'Month-end review' })
    await expect(review).toContainText(
      "The month's expenses and budgets are ready for review. Nothing can be changed until you approve or reject it in Month-end review, above the expense sheet."
    )

    // While it waits, nobody adds or changes a row of either sheet, the admin included
    const travel = await recordBy(page.request, url, 'budgets', ['category', 'Travel'])
    const budgetBefore = travel.fields['monthly_budget']
    const refused = await tomPage.post('/api/tables/expenses/records', {
      data: { fields: { date: SEED_DAY, merchant: 'Late taxi', category: travel.id, amount: 18 } },
    })
    expect(refused.status()).toBe(409)
    expect(
      (
        await page.request.patch(`${url}/api/tables/budgets/records/${travel.id}`, {
          data: { fields: { monthly_budget: 700 } },
        })
      ).status()
    ).toBe(409)

    // Nadia approves the review in Month-end review, and confirms
    await review.getByRole('button', { name: 'Approve', exact: true }).click()
    const decision = page.getByRole('alertdialog')
    await expect(decision).toContainText(
      'Approve the month-end review? The expense and budget sheets open again.'
    )
    await decision.getByRole('button', { name: 'Approve', exact: true }).click()
    await expect(page.getByText('Review approved. The sheets are open again.')).toBeVisible()
    await expect(review).toContainText(
      'No review waiting. Close the month when the expenses are in.'
    )

    // The sheets are open again: Tom's expense goes in, and Nadia's budget change is kept
    await expect
      .poll(async () => (await reviewsOn(page, url, 'expenses')).map((r) => r.locked))
      .toEqual([false])
    const after = await tomPage.post('/api/tables/expenses/records', {
      data: { fields: { date: SEED_DAY, merchant: 'Late taxi', category: travel.id, amount: 18 } },
    })
    expect(after.status()).toBe(201)
    try {
      const raised = await page.request.patch(`${url}/api/tables/budgets/records/${travel.id}`, {
        data: { fields: { monthly_budget: 700 } },
      })
      expect(raised.status()).toBe(200)
    } finally {
      await page.request.patch(`${url}/api/tables/budgets/records/${travel.id}`, {
        data: { fields: { monthly_budget: budgetBefore } },
      })
    }
  } finally {
    await tomPage.dispose()
    await removeExpense(page, url, 'Late taxi')
  }
}

/** APP-TEMPLATE-EXPENSES-046 — a member has no Close the month, nor the review it raises */
async function expectMemberCannotCloseTheMonth(page: Page, url: string): Promise<void> {
  await signIn(page, url, TOM)
  await page.goto(`${url}/expenses`)
  await expect(dataGrid(page)).toBeVisible()
  await expect(page.getByRole('button', { name: 'Close the month' })).toHaveCount(0)
  await expect(page.getByRole('region', { name: 'Month-end review' })).toHaveCount(0)
  await signIn(page, url, NADIA)
}

test.describe('US-TEMPLATE-EXPENSES-006: Automations', () => {
  // Mail goes to the shared catcher, and the approvals inbox the operator names is Nadia's
  const app = useSeededTemplate(() => ({
    ...mailpit.getSmtpEnv('accounts@harbourline.example', { fromName: 'Harbourline Studio' }),
    APPROVALS_INBOX: NADIA,
  }))

  test.beforeEach(async ({ page }) => {
    await signIn(page, app.url(), NADIA)
  })

  test(
    'APP-TEMPLATE-EXPENSES-044: AUT-01 · the template emails the admin each expense submitted, to approve',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the template, where an automation on created expenses emails the APPROVALS_INBOX the operator names, here Nadia's address
      // WHEN: Tom adds a café receipt
      // THEN: Nadia receives an email naming it
      await expectSubmittedExpenseEmailsNadia(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-EXPENSES-045: AUT-03 · the template gives each new expense a reference, EXP and its number on four digits, written by a code step',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the template, where expenses carry reference and a code step writes it
      // WHEN: Tom adds a night bus ticket
      // THEN: its reference reads EXP and its id on four digits
      await expectReferenceFromCode(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-EXPENSES-046: AUT-04 · Close the month raises one review on the expense and budget sheets that freezes both until the admin approves it in Month-end review, a section above the expense sheet that a member does not see',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the template, where /expenses carries Close the month and a Month-end review section for the admin only
      // WHEN: Nadia closes the month, Tom adds an expense and Nadia raises a budget, then she presses Approve in Month-end review and confirms
      // THEN: Tom sees neither, the review is listed on both sheets and in the section, both writes are refused 409, and once approved the section is empty and both writes go in
      await expectMemberCannotCloseTheMonth(page, app.url())
      await expectMonthClosedForApproval(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-EXPENSES-AUT-REGRESSION: the automations that follow the expenses',
    { tag: ['@regression', '@domain:templates'] },
    async ({ page }) => {
      test.setTimeout(300_000)
      const url = app.url()

      await test.step('APP-TEMPLATE-EXPENSES-044: an email to approve', async () => {
        await expectSubmittedExpenseEmailsNadia(page, url)
      })

      await test.step('APP-TEMPLATE-EXPENSES-045: a computed reference', async () => {
        await expectReferenceFromCode(page, url)
      })

      await test.step('APP-TEMPLATE-EXPENSES-046: the month-end close, decided in Month-end review', async () => {
        await expectMemberCannotCloseTheMonth(page, url)
        await expectMonthClosedForApproval(page, url)
      })
    }
  )
})
