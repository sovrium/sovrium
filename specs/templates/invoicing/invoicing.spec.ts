/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { expect, test } from '@/specs/fixtures/hermetic'
import {
  AGATHE,
  COLETTE,
  NILS,
  add,
  amount,
  day,
  expectRecord,
  fieldsOf,
  linkedTo,
  openAs,
  recordRows,
  useOffice,
} from './fernoise'
import type { Office } from './fernoise'
import type { Page } from '@playwright/test'

/**
 * E2E Tests for the invoicing template: the storyline
 *
 * Source: docs/user-stories/template-apps/invoicing/stories.md (US-TEMPLATE-INVOICING-001),
 * the storyline, one walk through the demo from what is owed to a deposit paid in part.
 *
 * Each criterion has its own test, and one regression replays them all.
 */

/** APP-TEMPLATE-INVOICING-001 */
async function expectWhoOwesMeOnOpening(office: Office, page: Page): Promise<void> {
  await openAs(page, office, AGATHE, '/')
  await expect(page.getByRole('heading', { level: 1, name: 'Who owes me' })).toBeVisible()
  await expect(page.getByText(amount(3240)).first()).toBeVisible()
  await expect(page.getByText(amount(1180)).first()).toBeVisible()
  const late = recordRows(page).filter({ hasText: /780|400/ })
  await expect(late).toHaveCount(2)
}

/** APP-TEMPLATE-INVOICING-002 */
async function expectEachPersonAtHome(office: Office, page: Page): Promise<void> {
  for (const [person, heading] of [
    [AGATHE, 'Who owes me'],
    [NILS, 'Quotes'],
    [COLETTE, 'The month'],
  ] as const) {
    await openAs(page, office, person, '/')
    await expect(page.getByRole('heading', { level: 1, name: heading }), person).toBeVisible()
  }
}

/** APP-TEMPLATE-INVOICING-003 */
async function expectNothingWithoutSigningIn({ url }: Office, page: Page): Promise<void> {
  await page.context().clearCookies()
  for (const path of ['/who-owes-me', '/quotes', '/invoices', '/bills', '/month', '/my-business']) {
    await page.goto(`${url}${path}`)
    await expect(page, path).toHaveURL(/\/sign-in/)
  }
  const answer = await page.request.get(`${url}/api/tables/invoices/records`)
  expect([401, 404]).toContain(answer.status())
}

/** APP-TEMPLATE-INVOICING-004 */
async function expectAWeekOfWork(office: Office, page: Page): Promise<void> {
  await openAs(page, office, AGATHE, '/quotes')
  await recordRows(page).filter({ hasText: 'Plants for the reception' }).first().click()
  await expect(page).toHaveURL(/\/quotes\/\d+$/)
  const quote = /(\d+)$/.exec(page.url())![1]!

  await page.getByRole('button', { name: 'The client said yes', exact: true }).click()
  await page.getByRole('button', { name: 'Invoice a deposit', exact: true }).click()
  const deposits = () => linkedTo(office.owner, 'invoices', ['quote', quote])
  // 30 per cent of 900 euros at 10 per cent and of 300 euros at 20 per cent
  await expect
    .poll(async () => (await deposits()).map(({ fields }) => Number(fields['total'])), {
      timeout: 20_000,
    })
    .toEqual([405])
  const deposit = (await deposits())[0]!.id

  // Made final, the draft takes the next number
  await page.goto(`${office.url}/invoices/${deposit}`)
  await page.getByRole('button', { name: 'Make final', exact: true }).click()
  await expectRecord(office.owner, ['invoices', deposit], { status: 'final' })
  const { number } = await fieldsOf(office.owner, 'invoices', deposit)
  await expect(page.getByText(String(number)).first()).toBeVisible()

  await add(office.owner, 'payments', { invoice: deposit, paid_on: day(), amount: 200 })
  await expect(page.getByText('part paid').first()).toBeVisible()
  await expect(page.getByText(/205/).first()).toBeVisible()
}

test.describe('US-TEMPLATE-INVOICING-001: Invoicing', () => {
  const office = useOffice()

  test(
    'APP-TEMPLATE-INVOICING-001: the demo opens on who owes the business money, with everything owed and the part that is late',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: Fernoise, owed 3,240 euros, of which 1,180 by two clients who are late
      // WHEN: Agathe opens her app
      // THEN: the page says both sums, and names the two clients who are late
      await expectWhoOwesMeOnOpening(office(), page)
    }
  )

  test(
    'APP-TEMPLATE-INVOICING-002: each of the three people of the demo lands on the page of their own work',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the owner, the assistant who prepares, and the accountant who reads
      // WHEN: each opens the app
      // THEN: the first sees who owes the money, the second the quotes, the third the month
      await expectEachPersonAtHome(office(), page)
    }
  )

  test(
    'APP-TEMPLATE-INVOICING-003: somebody who is not signed in is sent to the sign-in page, and reads no invoice',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: a visitor with no account
      // WHEN: she opens a page of the app, then asks for the invoices themselves
      // THEN: every page asks her to sign in, and no invoice is answered
      await expectNothingWithoutSigningIn(office(), page)
    }
  )

  test(
    'APP-TEMPLATE-INVOICING-004: a week of the business goes from a yes on the phone to a deposit paid in part, without leaving the pages',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: a quote the demo is waiting on, for 1,200 euros before tax, with a deposit of 30 per cent
      // WHEN: the client says yes, Agathe invoices the deposit, makes it final, and half of it is paid
      // THEN: the invoice has the next number, and says what is still left to pay
      await expectAWeekOfWork(office(), page)
    }
  )

  test(
    'APP-TEMPLATE-INVOICING-STORYLINE-REGRESSION: Invoicing',
    { tag: ['@regression', '@domain:templates'] },
    async ({ page }) => {
      test.setTimeout(300_000)

      await test.step('APP-TEMPLATE-INVOICING-001: the demo opens on who owes the business money, with everything owed and the part that is late', async () => {
        await expectWhoOwesMeOnOpening(office(), page)
      })

      await test.step('APP-TEMPLATE-INVOICING-002: each of the three people of the demo lands on the page of their own work', async () => {
        await expectEachPersonAtHome(office(), page)
      })

      await test.step('APP-TEMPLATE-INVOICING-003: somebody who is not signed in is sent to the sign-in page, and reads no invoice', async () => {
        await expectNothingWithoutSigningIn(office(), page)
      })

      await test.step('APP-TEMPLATE-INVOICING-004: a week of the business goes from a yes on the phone to a deposit paid in part, without leaving the pages', async () => {
        await expectAWeekOfWork(office(), page)
      })
    }
  )
})
