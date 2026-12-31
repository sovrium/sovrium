/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { expect, test } from '@/specs/fixtures/hermetic'
import {
  NILS,
  add,
  day,
  draftInvoice,
  expectRecord,
  finalInvoice,
  linkedTo,
  newClient,
  openAs,
  useOffice,
} from './fernoise'
import type { Office } from './fernoise'
import type { Page } from '@playwright/test'

/**
 * E2E Tests for the invoicing template: record a payment
 *
 * Source: docs/user-stories/template-apps/invoicing/stories.md (US-TEMPLATE-INVOICING-004),
 * the third core job, whole or in part, and the mistake put right.
 *
 * Each criterion has its own test, and one regression replays them all.
 */

/** APP-TEMPLATE-INVOICING-022 */
async function expectPaymentInParts(office: Office): Promise<void> {
  const { assistant } = office
  const client = await newClient(office)
  const invoice = await finalInvoice(office, client.id)
  await add(assistant, 'payments', { invoice, paid_on: day(), amount: 50, method: 'transfer' })
  await expectRecord(assistant, ['invoices', invoice], { standing: 'part paid', still_due: 70 })
  await expectRecord(assistant, ['companies', client.id], { owed: 70 })

  await add(assistant, 'payments', { invoice, paid_on: day(), amount: 70, method: 'cheque' })
  await expectRecord(assistant, ['invoices', invoice], { standing: 'paid', still_due: 0 })
  await expectRecord(assistant, ['companies', client.id], { owed: 0 })
}

/** APP-TEMPLATE-INVOICING-023 */
async function expectPaymentProposed(office: Office, page: Page): Promise<void> {
  const { assistant } = office
  const invoice = await finalInvoice(office, (await newClient(office)).id)
  await add(assistant, 'payments', { invoice, paid_on: day(), amount: 50 })
  await openAs(page, office, NILS, `/invoices/${invoice}`)
  await page.getByRole('button', { name: 'Record a payment', exact: true }).click()

  const received = page.getByLabel(/^Amount received/).first()
  await expect(received).toHaveValue(/^70([.,]00)?$/)
  await page.getByRole('button', { name: 'Save the payment', exact: true }).click()
  await expectRecord(assistant, ['invoices', invoice], { standing: 'paid', still_due: 0 })
  const payments = await linkedTo(assistant, 'payments', ['invoice', invoice])
  expect(String(payments.at(-1)!.fields['paid_on'])).toContain(day())
}

/** APP-TEMPLATE-INVOICING-024 */
async function expectTooMuchSaid(office: Office, page: Page): Promise<void> {
  const { assistant } = office
  const invoice = await finalInvoice(office, (await newClient(office)).id)
  await add(assistant, 'payments', { invoice, paid_on: day(), amount: 150 })
  await expectRecord(assistant, ['invoices', invoice], {
    standing: 'paid',
    still_due: 0,
    overpaid: 30,
  })
  await openAs(page, office, NILS, `/invoices/${invoice}`)
  await expect(page.getByText(/30.*more than was due/i).first()).toBeVisible()
}

/** APP-TEMPLATE-INVOICING-025 */
async function expectPaymentTakenAway(office: Office): Promise<void> {
  const { assistant } = office
  const invoice = await finalInvoice(office, (await newClient(office)).id)
  const payment = await add(assistant, 'payments', { invoice, paid_on: day(), amount: 120 })
  await expectRecord(assistant, ['invoices', invoice], { standing: 'paid' })
  expect((await assistant.delete(`/api/tables/payments/records/${payment}`)).ok()).toBe(true)
  await expectRecord(assistant, ['invoices', invoice], { standing: 'to pay', still_due: 120 })
}

/** APP-TEMPLATE-INVOICING-026 */
async function expectNoPaymentOnADraft(office: Office): Promise<void> {
  const { assistant } = office
  const invoice = await draftInvoice(office, (await newClient(office)).id)
  const refused = await assistant.post('/api/tables/payments/records', {
    data: { fields: { invoice, paid_on: day(), amount: 10 } },
  })
  expect(refused.status()).toBe(400)
  expect(((await refused.json()) as { readonly message: string }).message).toMatch(/final invoice/i)
  expect(await linkedTo(assistant, 'payments', ['invoice', invoice])).toEqual([])
}

test.describe('US-TEMPLATE-INVOICING-004: Record a payment', () => {
  const office = useOffice()

  test(
    'APP-TEMPLATE-INVOICING-022: a payment in part leaves the invoice part paid and says what is left, and the rest makes it paid',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: a final invoice of 120 euros
      // WHEN: 50 euros come in, then the 70 left
      // THEN: it reads part paid with 70 left, then paid with nothing left, and leaves the list of who owes money
      await expectPaymentInParts(office())
    }
  )

  test(
    'APP-TEMPLATE-INVOICING-023: the page of an invoice proposes what is left as the amount of a payment, dated today',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: an invoice of 120 euros, 50 of them paid
      // WHEN: Nils opens it to record the rest
      // THEN: 70 euros and the day are already filled in, and sending them makes the invoice paid
      await expectPaymentProposed(office(), page)
    }
  )

  test(
    'APP-TEMPLATE-INVOICING-024: more money than was due is recorded as it came, and the invoice says by how much',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: a final invoice of 120 euros
      // WHEN: the client pays 150
      // THEN: the payment is kept whole, nothing is left to pay, and 30 euros too many are shown
      await expectTooMuchSaid(office(), page)
    }
  )

  test(
    'APP-TEMPLATE-INVOICING-025: a payment recorded by mistake is taken away, and the invoice is due again',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: an invoice paid by mistake
      // WHEN: Nils takes the payment away
      // THEN: the whole amount is due again
      await expectPaymentTakenAway(office())
    }
  )

  test(
    'APP-TEMPLATE-INVOICING-026: a payment is refused on an invoice that is still a draft, and the refusal says why',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: a draft invoice
      // WHEN: Nils records a payment on it
      // THEN: it is refused, and told that a payment goes on a final invoice
      await expectNoPaymentOnADraft(office())
    }
  )

  test(
    'APP-TEMPLATE-INVOICING-RECORD-A-PAYMENT-REGRESSION: Record a payment',
    { tag: ['@regression', '@domain:templates'] },
    async ({ page }) => {
      test.setTimeout(300_000)

      await test.step('APP-TEMPLATE-INVOICING-022: a payment in part leaves the invoice part paid and says what is left, and the rest makes it paid', async () => {
        await expectPaymentInParts(office())
      })

      await test.step('APP-TEMPLATE-INVOICING-023: the page of an invoice proposes what is left as the amount of a payment, dated today', async () => {
        await expectPaymentProposed(office(), page)
      })

      await test.step('APP-TEMPLATE-INVOICING-024: more money than was due is recorded as it came, and the invoice says by how much', async () => {
        await expectTooMuchSaid(office(), page)
      })

      await test.step('APP-TEMPLATE-INVOICING-025: a payment recorded by mistake is taken away, and the invoice is due again', async () => {
        await expectPaymentTakenAway(office())
      })

      await test.step('APP-TEMPLATE-INVOICING-026: a payment is refused on an invoice that is still a draft, and the refusal says why', async () => {
        await expectNoPaymentOnADraft(office())
      })
    }
  )
})
