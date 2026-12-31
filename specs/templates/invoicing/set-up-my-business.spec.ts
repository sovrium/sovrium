/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { expect, test } from '@/specs/fixtures/hermetic'
import {
  add,
  change,
  draftInvoice,
  expectRecord,
  fieldsOf,
  finalInvoice,
  makeFinal,
  newClient,
  placeOf,
  useOffice,
} from './fernoise'
import type { Office, Row } from './fernoise'

/**
 * E2E Tests for the invoicing template: set up my business
 *
 * Source: docs/user-stories/template-apps/invoicing/stories.md (US-TEMPLATE-INVOICING-009),
 * what the owner says once about her business, and the clients her papers name.
 *
 * Each criterion has its own test, and one regression replays them all.
 */

/** Change the settings of the business for the time of `use`, then put them back. */
async function withBusiness(
  { owner }: Office,
  settings: Row['fields'],
  use: () => Promise<void>
): Promise<void> {
  const list = await owner.get('/api/tables/my_business/records?limit=2')
  const { records } = (await list.json()) as { readonly records: readonly Row[] }
  expect(records, 'one business').toHaveLength(1)
  const { id, fields } = records[0]!
  const before = Object.fromEntries(Object.keys(settings).map((name) => [name, fields[name]]))
  expect((await change(owner, ['my_business', String(id)], settings)).ok()).toBe(true)
  try {
    await use()
  } finally {
    await change(owner, ['my_business', String(id)], before)
  }
}

/** APP-TEMPLATE-INVOICING-044 */
async function expectNumbersGoOn(office: Office): Promise<void> {
  const client = await newClient(office)
  await withBusiness(office, { last_invoice_number: 4120 }, async () => {
    const number = await makeFinal(office, await draftInvoice(office, client.id))
    expect(placeOf(number)).toBe(4121)
  })
}

/** APP-TEMPLATE-INVOICING-045 */
async function expectNoVat(office: Office): Promise<void> {
  const { owner, assistant } = office
  const client = await newClient(office)
  const product = await add(assistant, 'products', {
    name: 'Repotting',
    price: 100,
    vat_rate: '20',
  })
  const settings = { charges_vat: 'no', no_vat_line: 'No VAT on this invoice, in our own words.' }
  await withBusiness(office, settings, async () => {
    const invoice = await add(assistant, 'invoices', { client: client.id })
    const line = await add(assistant, 'invoice_lines', { invoice, product, quantity: 1 })
    await expectRecord(assistant, ['invoice_lines', line], { amount: 100 })
    await makeFinal(office, invoice)
    const { tax, total, footer } = await fieldsOf(owner, 'invoices', invoice)
    expect([Number(tax), Number(total)]).toEqual([0, 100])
    expect(String(footer)).toContain('No VAT on this invoice, in our own words.')
  })
}

/** APP-TEMPLATE-INVOICING-046 */
async function expectPrivatePersonInvoiced(office: Office): Promise<void> {
  const client = await newClient(office, { kind: 'person', registration_number: null })
  const invoice = await finalInvoice(office, client.id)
  expect((await fieldsOf(office.owner, 'invoices', invoice))['client_name']).toBe(client.name)
}

/** APP-TEMPLATE-INVOICING-047 */
async function expectClientKept(office: Office): Promise<void> {
  const { owner } = office
  const client = await newClient(office)
  const invoice = await finalInvoice(office, client.id)
  expect((await owner.delete(`/api/tables/companies/records/${client.id}`)).ok()).toBe(false)
  expect((await fieldsOf(owner, 'invoices', invoice))['client']).toBe(client.id)
}

test.describe('US-TEMPLATE-INVOICING-009: Set up my business', () => {
  const office = useOffice()

  test(
    'APP-TEMPLATE-INVOICING-044: the numbers go on from the last invoice made elsewhere, which the owner types once',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: Agathe, whose last invoice in her old tool had the number 4120
      // WHEN: she types it, then makes an invoice final
      // THEN: the invoice is number 4121
      await expectNumbersGoOn(office())
    }
  )

  test(
    'APP-TEMPLATE-INVOICING-045: a business that says it charges no VAT makes invoices with no tax, which carry the line it wrote for that',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: Agathe says that she charges no VAT, and writes the line her invoices must carry
      // WHEN: she makes an invoice of 100 euros final
      // THEN: it asks for 100 euros, with no tax, and carries her line
      await expectNoVat(office())
    }
  )

  test(
    'APP-TEMPLATE-INVOICING-046: a private person is a client like any other, and her invoice needs no company number',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: a private person, with a name and an address
      // WHEN: Agathe makes her an invoice
      // THEN: it becomes final with her name on it
      await expectPrivatePersonInvoiced(office())
    }
  )

  test(
    'APP-TEMPLATE-INVOICING-047: a client named on an invoice or a quote is not deleted by mistake',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: a client with a final invoice
      // WHEN: Agathe deletes the client
      // THEN: it is refused, and the invoice still names the client
      await expectClientKept(office())
    }
  )

  test(
    'APP-TEMPLATE-INVOICING-SET-UP-MY-BUSINESS-REGRESSION: Set up my business',
    { tag: ['@regression', '@domain:templates'] },
    async () => {
      test.setTimeout(300_000)

      await test.step('APP-TEMPLATE-INVOICING-044: the numbers go on from the last invoice made elsewhere, which the owner types once', async () => {
        await expectNumbersGoOn(office())
      })

      await test.step('APP-TEMPLATE-INVOICING-045: a business that says it charges no VAT makes invoices with no tax, which carry the line it wrote for that', async () => {
        await expectNoVat(office())
      })

      await test.step('APP-TEMPLATE-INVOICING-046: a private person is a client like any other, and her invoice needs no company number', async () => {
        await expectPrivatePersonInvoiced(office())
      })

      await test.step('APP-TEMPLATE-INVOICING-047: a client named on an invoice or a quote is not deleted by mistake', async () => {
        await expectClientKept(office())
      })
    }
  )
})
