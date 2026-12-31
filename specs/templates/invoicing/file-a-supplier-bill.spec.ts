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
  change,
  choose,
  day,
  expectRecord,
  fieldsOf,
  linkedTo,
  newClient,
  openAs,
  press,
  recordRows,
  useOffice,
} from './fernoise'
import type { Office } from './fernoise'
import type { Page } from '@playwright/test'

/**
 * E2E Tests for the invoicing template: file a supplier bill
 *
 * Source: docs/user-stories/template-apps/invoicing/stories.md (US-TEMPLATE-INVOICING-007),
 * the sixth core job, from the paper to the day it was paid.
 *
 * Each criterion has its own test, and one regression replays them all.
 */

/** APP-TEMPLATE-INVOICING-037 */
async function expectBillFiled(office: Office, page: Page): Promise<void> {
  const { assistant } = office
  const supplier = await newClient(office)
  const scan = Buffer.from('%PDF-1.7 bill for forty terracotta pots', 'utf8')
  await openAs(page, office, NILS, '/bills')
  await choose(page, /^Who from/, supplier.name)
  await page.getByLabel(/^How much, with tax/).fill('412.50')
  await page.getByLabel(/^To pay before/).fill(day(20))
  await page
    .locator('input[type="file"]')
    .first()
    .setInputFiles({ name: 'pots.pdf', mimeType: 'application/pdf', buffer: scan })
  await page.getByRole('button', { name: 'File it', exact: true }).click()

  const bills = () => linkedTo(assistant, 'bills', ['supplier', supplier.id])
  await expect.poll(async () => (await bills()).length, { timeout: 20_000 }).toBe(1)
  const [bill] = await bills()
  expect(bill!.fields).toMatchObject({ standing: 'to pay' })
  expect(Number(bill!.fields['total'])).toBe(412.5)
  const file = bill!.fields['scan'] as { readonly signedUrl: string }
  const { pathname, search } = new URL(file.signedUrl)
  expect(await (await assistant.get(`${pathname}${search}`)).body()).toEqual(scan)

  // The next one came without a paper, and does not take the one before
  await expect(page).toHaveURL(new RegExp(`filed=${bill!.id}$`))
  await choose(page, /^Who from/, supplier.name)
  await page.getByLabel(/^How much, with tax/).fill('80')
  await page.getByRole('button', { name: 'File it', exact: true }).click()
  await expect.poll(async () => (await bills()).length, { timeout: 20_000 }).toBe(2)
  const next = (await bills())[1]!
  expect(Number(next.fields['total'])).toBe(80)
  expect(next.fields['scan']).toBeNull()
}

/** APP-TEMPLATE-INVOICING-038 */
async function expectBillPaid(office: Office): Promise<void> {
  const { assistant } = office
  const supplier = await newClient(office)
  const bill = await add(assistant, 'bills', {
    supplier: supplier.id,
    number: 'B-17',
    received_on: day(-30),
    due_on: day(-3),
    total: 90,
  })
  await expectRecord(assistant, ['bills', bill], { standing: 'late' })
  await press(assistant, ['bills', bill], 'mark_paid')
  const paid = await fieldsOf(assistant, 'bills', bill)
  expect(paid['standing']).toBe('paid')
  expect(String(paid['paid_on'])).toContain(day())
}

/** APP-TEMPLATE-INVOICING-039 */
async function expectBillsToPayFirst(office: Office, page: Page): Promise<void> {
  const { assistant } = office
  const supplier = await newClient(office)
  const settled = { supplier: supplier.id, received_on: day(-9), due_on: day(-8), paid_on: day(-8) }
  await add(assistant, 'bills', { ...settled, number: 'SETTLED-1', total: 11 })
  await add(assistant, 'bills', {
    supplier: supplier.id,
    number: 'OPEN-1',
    received_on: day(-1),
    due_on: day(5),
    total: 222,
  })
  await openAs(page, office, NILS, '/bills')
  await expect(page.getByText(/to pay in all/i).first()).toBeVisible()
  const rows = recordRows(page)
  await expect(rows.filter({ hasText: 'OPEN-1' })).toContainText('222')
  const shown = await rows.allInnerTexts()
  const paidAt = shown.findIndex((row) => row.includes('SETTLED-1'))
  expect(shown.findIndex((row) => row.includes('OPEN-1'))).toBeLessThan(
    paidAt === -1 ? shown.length : paidAt
  )
}

/** APP-TEMPLATE-INVOICING-040 */
async function expectBillCorrected(office: Office): Promise<void> {
  const { owner, assistant } = office
  const supplier = await newClient(office)
  const fields = { supplier: supplier.id, received_on: day() }
  const bill = await add(assistant, 'bills', { ...fields, total: 9 })
  const double = await add(assistant, 'bills', { ...fields, total: 9 })
  expect((await change(assistant, ['bills', bill], { total: 90 })).ok()).toBe(true)
  expect(Number((await fieldsOf(assistant, 'bills', bill))['total'])).toBe(90)
  expect((await assistant.delete(`/api/tables/bills/records/${double}`)).status()).toBe(404)
  expect((await owner.delete(`/api/tables/bills/records/${double}`)).ok()).toBe(true)
}

test.describe('US-TEMPLATE-INVOICING-007: File a supplier bill', () => {
  const office = useOffice()

  test(
    'APP-TEMPLATE-INVOICING-037: a supplier bill is filed with its file, who it is from, how much and when to pay it, and joins what is to pay',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: Nils with a bill that came by post, and another without its paper
      // WHEN: he drops the scan of the first and fills in the three things asked, then files the second
      // THEN: the bill is to pay, its file opens again as it was, and the second has no file
      await expectBillFiled(office(), page)
    }
  )

  test(
    'APP-TEMPLATE-INVOICING-038: a bill past its day reads late, and once ticked as paid it keeps the day and is no longer to pay',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: a bill that was to be paid three days ago
      // WHEN: Nils pays it and says so
      // THEN: it goes from late to paid, with the day
      await expectBillPaid(office())
    }
  )

  test(
    'APP-TEMPLATE-INVOICING-039: the page of the bills says how much is to pay in all, and shows what is to pay first',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: a bill to pay and a bill already paid, of the same supplier
      // WHEN: Nils opens the page
      // THEN: the one to pay is there with its amount, before any bill already paid
      await expectBillsToPayFirst(office(), page)
    }
  )

  test(
    'APP-TEMPLATE-INVOICING-040: a mistake in a filed bill is put right by whoever files them, and only the owner takes one out',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: a bill filed twice, once with the wrong amount
      // WHEN: Nils types the right amount and deletes the double, then Agathe deletes it
      // THEN: the amount is corrected, and only Agathe takes the double out
      await expectBillCorrected(office())
    }
  )

  test(
    'APP-TEMPLATE-INVOICING-FILE-A-SUPPLIER-BILL-REGRESSION: File a supplier bill',
    { tag: ['@regression', '@domain:templates'] },
    async ({ page }) => {
      test.setTimeout(300_000)

      await test.step('APP-TEMPLATE-INVOICING-037: a supplier bill is filed with its file, who it is from, how much and when to pay it, and joins what is to pay', async () => {
        await expectBillFiled(office(), page)
      })

      await test.step('APP-TEMPLATE-INVOICING-038: a bill past its day reads late, and once ticked as paid it keeps the day and is no longer to pay', async () => {
        await expectBillPaid(office())
      })

      await test.step('APP-TEMPLATE-INVOICING-039: the page of the bills says how much is to pay in all, and shows what is to pay first', async () => {
        await expectBillsToPayFirst(office(), page)
      })

      await test.step('APP-TEMPLATE-INVOICING-040: a mistake in a filed bill is put right by whoever files them, and only the owner takes one out', async () => {
        await expectBillCorrected(office())
      })
    }
  )
})
