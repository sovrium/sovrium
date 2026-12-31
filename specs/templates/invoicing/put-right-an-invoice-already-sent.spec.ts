/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { expect, test } from '@/specs/fixtures/hermetic'
import {
  AGATHE,
  FINAL_MESSAGE,
  VISIT,
  add,
  broughtIn,
  change,
  day,
  draftInvoice,
  expectRecord,
  fieldsOf,
  finalInvoice,
  linkedTo,
  makeFinal,
  newClient,
  openAs,
  placeOf,
  press,
  saysOf,
  useOffice,
} from './fernoise'
import type { Line, Office } from './fernoise'
import type { Page } from '@playwright/test'

/**
 * E2E Tests for the invoicing template: put right an invoice already sent
 *
 * Source: docs/user-stories/template-apps/invoicing/stories.md (US-TEMPLATE-INVOICING-006),
 * the fifth core job, by a credit note, never by changing the invoice.
 *
 * Each criterion has its own test, and one regression replays them all.
 */

/** APP-TEMPLATE-INVOICING-032 */
async function expectCorrectionPrepared(office: Office): Promise<void> {
  const { owner } = office
  const client = await newClient(office)
  const lines: readonly Line[] = [VISIT, { label: 'Ferns', quantity: 5, price: 12, vat_rate: '10' }]
  const wrong = await finalInvoice(office, client.id, lines)
  await press(owner, ['invoices', wrong], 'correct')

  const [note] = await linkedTo(owner, 'invoices', ['corrects', wrong])
  expect(note!.fields).toMatchObject({ kind: 'credit-note', status: 'draft', client: client.id })
  const again = (await linkedTo(owner, 'invoices', ['client', client.id])).find(
    ({ id, fields }) => id !== wrong && fields['kind'] === 'invoice'
  )!
  expect(again.fields).toMatchObject({ status: 'draft', number: null })
  for (const paper of [note!.id, again.id]) {
    const written = await linkedTo(owner, 'invoice_lines', ['invoice', paper])
    expect(written.map(saysOf)).toEqual(lines)
  }
  await expectRecord(owner, ['invoices', wrong], { standing: 'to pay' })
}

/** APP-TEMPLATE-INVOICING-033 */
async function expectCreditNoteNumbered(office: Office): Promise<void> {
  const { owner } = office
  const client = await newClient(office)
  const wrong = await finalInvoice(office, client.id)
  const { number: wrongNumber } = await fieldsOf(owner, 'invoices', wrong)
  await press(owner, ['invoices', wrong], 'correct')
  const [note] = await linkedTo(owner, 'invoices', ['corrects', wrong])
  const noteNumber = await makeFinal(office, note!.id)
  await expectRecord(owner, ['invoices', wrong], { standing: 'corrected', still_due: 0 })
  await expectRecord(owner, ['companies', client.id], { owed: 0 })

  const next = await makeFinal(office, await draftInvoice(office, client.id))
  expect(placeOf(next)).toBe(placeOf(wrongNumber) + 1)
  expect(noteNumber.replace(/\d+$/, '')).not.toBe(next.replace(/\d+$/, ''))
}

/** APP-TEMPLATE-INVOICING-034 */
async function expectPartCredited(office: Office): Promise<void> {
  const { owner } = office
  const client = await newClient(office)
  const invoice = await finalInvoice(office, client.id, [{ ...VISIT, quantity: 3 }])
  await add(owner, 'payments', { invoice, paid_on: day(), amount: 100 })
  await press(owner, ['invoices', invoice], 'correct')
  const [note] = await linkedTo(owner, 'invoices', ['corrects', invoice])
  const [line] = await linkedTo(owner, 'invoice_lines', ['invoice', note!.id])
  expect((await change(owner, ['invoice_lines', line!.id], { quantity: 1 })).ok()).toBe(true)
  await makeFinal(office, note!.id)
  await expectRecord(owner, ['invoices', invoice], { standing: 'part paid', still_due: 140 })
}

/** APP-TEMPLATE-INVOICING-035 */
async function expectOldInvoiceCorrected(office: Office, page: Page): Promise<void> {
  const { owner } = office
  const client = await newClient(office)
  const old = await broughtIn(office, client)
  await press(owner, ['invoices', old.id], 'correct')
  const [note] = await linkedTo(owner, 'invoices', ['corrects', old.id])
  const number = await makeFinal(office, note!.id)
  const { before_tax, tax, total } = await fieldsOf(owner, 'invoices', note!.id)
  expect([before_tax, tax, total].map(Number)).toEqual([200, 40, 240])
  await expectRecord(owner, ['invoices', old.id], { standing: 'corrected', number: old.number })

  await openAs(page, office, AGATHE, `/invoices/${note!.id}/paper`)
  await expect(page.getByText(number).first()).toBeVisible()
  await expect(page.getByText(old.number).first()).toBeVisible()
}

/** APP-TEMPLATE-INVOICING-036 */
async function expectWayOutShown(office: Office, page: Page): Promise<void> {
  const invoice = await finalInvoice(office, (await newClient(office)).id)
  await openAs(page, office, AGATHE, `/invoices/${invoice}`)
  await expect(page.getByText(FINAL_MESSAGE).first()).toBeVisible()
  await expect(
    page.getByRole('button', { name: 'Correct this invoice', exact: true })
  ).toBeVisible()
  await expect(page.getByRole('button', { name: 'Make final', exact: true })).toHaveCount(0)
}

test.describe('US-TEMPLATE-INVOICING-006: Put right an invoice already sent', () => {
  const office = useOffice()

  test(
    'APP-TEMPLATE-INVOICING-032: correcting an invoice prepares a credit note that names it and a new draft with the same lines',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: a final invoice of two lines
      // WHEN: Agathe presses Correct this invoice
      // THEN: a draft credit note names the invoice, a draft invoice says the same lines, and the old one has not moved
      await expectCorrectionPrepared(office())
    }
  )

  test(
    'APP-TEMPLATE-INVOICING-033: a credit note made final takes a number in a series of its own, and the invoice it corrects asks for nothing more',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: a final invoice, and the credit note for all of it
      // WHEN: Agathe makes the credit note final, then two more invoices
      // THEN: the invoice reads corrected with nothing due, and the numbers of the invoices still follow each other
      await expectCreditNoteNumbered(office())
    }
  )

  test(
    'APP-TEMPLATE-INVOICING-034: a credit note for a part of an invoice lowers what is left by that part',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: an invoice of 360 euros for three visits, 100 euros of it paid
      // WHEN: Agathe credits one visit and leaves the other two
      // THEN: 140 euros are left to pay
      await expectPartCredited(office())
    }
  )

  test(
    'APP-TEMPLATE-INVOICING-035: an invoice brought in from another tool is corrected here, by a credit note with a number of this app that names the old one',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: an invoice of 240 euros brought in without its lines
      // WHEN: Agathe corrects it and makes the credit note final
      // THEN: the credit note takes back the whole amount with its tax, and its paper names the old number
      await expectOldInvoiceCorrected(office(), page)
    }
  )

  test(
    'APP-TEMPLATE-INVOICING-036: the page of a final invoice says that it can no longer change and offers to correct it',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: a final invoice
      // WHEN: Agathe opens it
      // THEN: the page says why it is closed, offers the correction, and no longer offers to make it final
      await expectWayOutShown(office(), page)
    }
  )

  test(
    'APP-TEMPLATE-INVOICING-PUT-RIGHT-AN-INVOICE-ALREADY-SENT-REGRESSION: Put right an invoice already sent',
    { tag: ['@regression', '@domain:templates'] },
    async ({ page }) => {
      test.setTimeout(300_000)

      await test.step('APP-TEMPLATE-INVOICING-032: correcting an invoice prepares a credit note that names it and a new draft with the same lines', async () => {
        await expectCorrectionPrepared(office())
      })

      await test.step('APP-TEMPLATE-INVOICING-033: a credit note made final takes a number in a series of its own, and the invoice it corrects asks for nothing more', async () => {
        await expectCreditNoteNumbered(office())
      })

      await test.step('APP-TEMPLATE-INVOICING-034: a credit note for a part of an invoice lowers what is left by that part', async () => {
        await expectPartCredited(office())
      })

      await test.step('APP-TEMPLATE-INVOICING-035: an invoice brought in from another tool is corrected here, by a credit note with a number of this app that names the old one', async () => {
        await expectOldInvoiceCorrected(office(), page)
      })

      await test.step('APP-TEMPLATE-INVOICING-036: the page of a final invoice says that it can no longer change and offers to correct it', async () => {
        await expectWayOutShown(office(), page)
      })
    }
  )
})
