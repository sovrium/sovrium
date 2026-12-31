/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { expect, test } from '@/specs/fixtures/hermetic'
import {
  NILS,
  VISIT,
  acceptedQuote,
  add,
  choose,
  day,
  expectRecord,
  fieldsOf,
  linkedTo,
  newClient,
  openAs,
  press,
  pressRaw,
  recordRows,
  useOffice,
} from './fernoise'
import type { Office } from './fernoise'
import type { Page } from '@playwright/test'

/**
 * E2E Tests for the invoicing template: write a quote and send it
 *
 * Source: docs/user-stories/template-apps/invoicing/stories.md (US-TEMPLATE-INVOICING-002),
 * the first core job, from a client and a line to the answer the client gave.
 *
 * Each criterion has its own test, and one regression replays them all.
 */

/** APP-TEMPLATE-INVOICING-005 */
async function expectQuoteFromTheList(office: Office, page: Page): Promise<void> {
  const client = await newClient(office)
  await openAs(page, office, NILS, '/quotes')
  await page
    .getByRole('button', { name: 'New quote' })
    .or(page.getByRole('link', { name: 'New quote' }))
    .first()
    .click()
  await choose(page, /^Client/, client.name)
  await page.getByLabel(/^What for/).fill('Plants for the terrace')
  await page.getByRole('button', { name: 'Write the lines' }).click()

  await expect(page).toHaveURL(/\/quotes\/\d+$/, { timeout: 15_000 })
  const quote = /(\d+)$/.exec(page.url())![1]!
  await expectRecord(office.assistant, ['quotes', quote], {
    client: client.id,
    subject: 'Plants for the terrace',
    status: 'draft',
  })
}

/** APP-TEMPLATE-INVOICING-006 */
async function expectLineTypedUnderItsQuote(office: Office, page: Page): Promise<void> {
  const client = await newClient(office)
  const quote = await add(office.assistant, 'quotes', { client: client.id, subject: 'Ferns' })
  await openAs(page, office, NILS, `/quotes/${quote}`)
  const loads = { count: 0 }
  page.on('request', (r) => {
    if (r.isNavigationRequest()) loads.count += 1
  })

  const blank = page.locator('tr[data-add-row]').first()
  await blank.getByRole('button').click()
  await blank.locator('td[data-field="label"] input').fill('Boston fern')
  await blank.locator('td[data-field="price"] input').fill('45')
  await blank.locator('td[data-field="price"] input').press('Enter')

  const lines = () => linkedTo(office.assistant, 'quote_lines', ['quote', quote])
  await expect.poll(async () => (await lines()).length, { timeout: 20_000 }).toBe(1)
  await expect(recordRows(page).filter({ hasText: 'Boston fern' })).toHaveCount(1)
  await expect(page.getByText(/Total\s.*45/).first()).toBeVisible()
  expect(loads.count).toBe(0)
}

/** APP-TEMPLATE-INVOICING-007 */
async function expectLineFilledFromTheProduct(office: Office): Promise<void> {
  const { assistant } = office
  const client = await newClient(office)
  const product = await add(assistant, 'products', {
    name: 'Care visit',
    kind: 'service',
    unit: 'visit',
    price: 120,
    vat_rate: '20',
  })
  const quote = await add(assistant, 'quotes', { client: client.id })
  const plain = await add(assistant, 'quote_lines', { quote, product, quantity: 2 })
  await expectRecord(assistant, ['quote_lines', plain], {
    label: 'Care visit',
    unit: 'visit',
    vat_rate: '20',
    amount: 240,
  })

  const typed = await add(assistant, 'quote_lines', { quote, product, quantity: 1, price: 95 })
  await expectRecord(assistant, ['quote_lines', typed], { label: 'Care visit', amount: 95 })
}

/** APP-TEMPLATE-INVOICING-008 */
async function expectTaxRoundedOnce(office: Office): Promise<void> {
  const { assistant } = office
  const client = await newClient(office)
  const quote = await add(assistant, 'quotes', { client: client.id })
  for (const vat_rate of ['20', '20', '20', '10']) {
    await add(assistant, 'quote_lines', {
      quote,
      label: 'Pot',
      quantity: 1,
      price: 33.33,
      vat_rate,
    })
  }
  const { before_tax, tax, total } = await fieldsOf(assistant, 'quotes', quote)
  expect([before_tax, tax, total].map(Number)).toEqual([133.32, 23.33, 156.65])
}

/** APP-TEMPLATE-INVOICING-009 */
async function expectQuoteWaitsThenExpires(office: Office): Promise<void> {
  const { assistant } = office
  const client = await newClient(office)
  for (const [valid_until, standing] of [
    [day(30), 'waiting'],
    [day(-1), 'expired'],
  ] as const) {
    const quote = await add(assistant, 'quotes', { client: client.id, valid_until })
    await add(assistant, 'quote_lines', { quote, ...VISIT })
    await press(assistant, ['quotes', quote], 'mark_sent')
    const sent = await fieldsOf(assistant, 'quotes', quote)
    expect(sent).toMatchObject({ status: 'sent', standing })
    expect(String(sent['sent_on'])).toContain(day())
  }
}

/** APP-TEMPLATE-INVOICING-010 */
async function expectAnswerNoted(office: Office): Promise<void> {
  const { assistant } = office
  const client = await newClient(office)
  const accepted = await acceptedQuote(office, client.id, {})
  const refused = await add(assistant, 'quotes', { client: client.id })
  await press(assistant, ['quotes', refused], 'mark_sent')
  await press(assistant, ['quotes', refused], 'refuse')

  for (const [quote, status] of [
    [accepted, 'accepted'],
    [refused, 'refused'],
  ] as const) {
    const answered = await fieldsOf(assistant, 'quotes', quote)
    expect(answered['status']).toBe(status)
    expect(String(answered['answered_on'])).toContain(day())
  }
  expect((await pressRaw(assistant, ['quotes', refused], 'invoice_all')).status()).toBe(404)
  expect(await linkedTo(assistant, 'invoices', ['quote', refused])).toEqual([])
}

test.describe('US-TEMPLATE-INVOICING-002: Write a quote and send it', () => {
  const office = useOffice()

  test(
    'APP-TEMPLATE-INVOICING-005: a quote starts from the list of quotes with a client and what it is for, and opens ready for its lines',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: Nils on the quotes
      // WHEN: he starts one for a client
      // THEN: the quote opens, a draft, with nothing to pay yet
      await expectQuoteFromTheList(office(), page)
    }
  )

  test(
    'APP-TEMPLATE-INVOICING-006: a line typed under a quote belongs to that quote, and its total follows without the page being loaded again',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: a new quote, open, with no line
      // WHEN: Nils types its first line in the grid
      // THEN: the line is that quote's, and the page shows the new total
      await expectLineTypedUnderItsQuote(office(), page)
    }
  )

  test(
    'APP-TEMPLATE-INVOICING-007: picking a product fills what the line says, its unit, its price and its tax, and what was typed is kept',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: a visit sold at 120 euros
      // WHEN: Nils picks it on two lines, having typed another price on the second
      // THEN: the first line is filled from the product, and the second keeps his price
      await expectLineFilledFromTheProduct(office())
    }
  )

  test(
    'APP-TEMPLATE-INVOICING-008: the tax is worked out for each rate on the sum of its lines and rounded once',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: three lines of 33.33 euros at 20 per cent and one at 10 per cent
      // WHEN: the quote adds itself up
      // THEN: the tax is 23.33 euros, where rounding line by line would give 23.34
      await expectTaxRoundedOnce(office())
    }
  )

  test(
    'APP-TEMPLATE-INVOICING-009: a quote sent by the person herself is noted with its day, waits for an answer until its last day, then says it has expired',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: two quotes, one good until next month, one until yesterday, and no mailbox connected
      // WHEN: Nils says he has sent both
      // THEN: the first is waiting, the second has expired, and both keep the day they left
      await expectQuoteWaitsThenExpires(office())
    }
  )

  test(
    'APP-TEMPLATE-INVOICING-010: the answer of the client is noted with its day, and only an accepted quote offers an invoice',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: two quotes sent
      // WHEN: one client says yes and the other no
      // THEN: both keep the day, and the refused one cannot be invoiced
      await expectAnswerNoted(office())
    }
  )

  test(
    'APP-TEMPLATE-INVOICING-WRITE-A-QUOTE-AND-SEND-IT-REGRESSION: Write a quote and send it',
    { tag: ['@regression', '@domain:templates'] },
    async ({ page }) => {
      test.setTimeout(300_000)

      await test.step('APP-TEMPLATE-INVOICING-005: a quote starts from the list of quotes with a client and what it is for, and opens ready for its lines', async () => {
        await expectQuoteFromTheList(office(), page)
      })

      await test.step('APP-TEMPLATE-INVOICING-006: a line typed under a quote belongs to that quote, and its total follows without the page being loaded again', async () => {
        await expectLineTypedUnderItsQuote(office(), page)
      })

      await test.step('APP-TEMPLATE-INVOICING-007: picking a product fills what the line says, its unit, its price and its tax, and what was typed is kept', async () => {
        await expectLineFilledFromTheProduct(office())
      })

      await test.step('APP-TEMPLATE-INVOICING-008: the tax is worked out for each rate on the sum of its lines and rounded once', async () => {
        await expectTaxRoundedOnce(office())
      })

      await test.step('APP-TEMPLATE-INVOICING-009: a quote sent by the person herself is noted with its day, waits for an answer until its last day, then says it has expired', async () => {
        await expectQuoteWaitsThenExpires(office())
      })

      await test.step('APP-TEMPLATE-INVOICING-010: the answer of the client is noted with its day, and only an accepted quote offers an invoice', async () => {
        await expectAnswerNoted(office())
      })
    }
  )
})
