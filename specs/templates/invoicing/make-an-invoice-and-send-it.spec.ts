/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { rendererEnv } from '@/specs/fixtures/documents'
import { MailpitHelper } from '@/specs/fixtures/email'
import { expect, test } from '@/specs/fixtures/hermetic'
import {
  AGATHE,
  FINAL_MESSAGE,
  VISIT,
  acceptedQuote,
  add,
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
  pressRaw,
  saysOf,
  useOffice,
} from './fernoise'
import type { Line, Office } from './fernoise'
import type { Page } from '@playwright/test'

/**
 * E2E Tests for the invoicing template: make an invoice and send it
 *
 * Source: docs/user-stories/template-apps/invoicing/stories.md (US-TEMPLATE-INVOICING-003),
 * the second core job, from a draft to a final invoice that has a number and has left.
 *
 * Each criterion has its own test, and one regression replays them all.
 */

const mailpit = new MailpitHelper()

/** APP-TEMPLATE-INVOICING-011 */
async function expectInvoiceFromAQuote(office: Office): Promise<void> {
  const { assistant } = office
  const client = await newClient(office)
  const lines: readonly Line[] = [
    VISIT,
    { label: 'Kentia palm', quantity: 3, price: 90, vat_rate: '10' },
  ]
  const quote = await acceptedQuote(office, client.id, { lines })
  await press(assistant, ['quotes', quote], 'invoice_all')

  const invoices = await linkedTo(assistant, 'invoices', ['quote', quote])
  expect(invoices).toHaveLength(1)
  expect(invoices[0]!.fields).toMatchObject({
    client: client.id,
    kind: 'invoice',
    status: 'draft',
    number: null,
    issued_on: null,
  })
  const written = await linkedTo(assistant, 'invoice_lines', ['invoice', invoices[0]!.id])
  expect(written.map(saysOf)).toEqual(lines)
}

/** APP-TEMPLATE-INVOICING-012 */
async function expectDepositInvoice(office: Office): Promise<void> {
  const { assistant } = office
  const client = await newClient(office)
  const quote = await acceptedQuote(office, client.id, {
    deposit: 40,
    lines: [
      { label: 'Green wall', quantity: 1, price: 1000, vat_rate: '20' },
      { label: 'Ferns', quantity: 4, price: 50, vat_rate: '10' },
    ],
  })
  await press(assistant, ['quotes', quote], 'invoice_deposit')
  const [deposit] = await linkedTo(assistant, 'invoices', ['quote', quote])
  expect(deposit!.fields).toMatchObject({ kind: 'deposit', status: 'draft' })
  expect([deposit!.fields['before_tax'], deposit!.fields['total']].map(Number)).toEqual([480, 568])
}

/** APP-TEMPLATE-INVOICING-013 */
async function expectBalanceLessDeposits(office: Office): Promise<void> {
  const { assistant } = office
  const client = await newClient(office)
  const quote = await acceptedQuote(office, client.id, {
    lines: [{ label: 'Green wall', quantity: 1, price: 1000, vat_rate: '20' }],
  })
  await press(assistant, ['quotes', quote], 'invoice_deposit')
  const [deposit] = await linkedTo(assistant, 'invoices', ['quote', quote])
  const number = await makeFinal(office, deposit!.id)
  await press(assistant, ['quotes', quote], 'invoice_balance')

  const balance = (await linkedTo(assistant, 'invoices', ['quote', quote])).find(
    ({ fields }) => fields['kind'] === 'balance'
  )!
  expect(Number(balance.fields['before_tax'])).toBe(700)
  const taken = (await linkedTo(assistant, 'invoice_lines', ['invoice', balance.id])).find(
    ({ fields }) => Number(fields['price']) < 0
  )!
  expect(String(taken.fields['label'])).toContain(number)
  expect(String(taken.fields['label'])).toContain(day())
}

/** APP-TEMPLATE-INVOICING-014 */
async function expectMissingNamed(office: Office, page: Page): Promise<void> {
  const { owner } = office
  const client = await newClient(office, { address: null })
  const invoice = await draftInvoice(office, client.id, [])
  await openAs(page, office, AGATHE, `/invoices/${invoice}`)
  await expect(page.getByText(/missing.*address.*line/i).first()).toBeVisible()
  await expect(page.getByRole('button', { name: 'Make final', exact: true })).toBeDisabled()
  expect((await pressRaw(owner, ['invoices', invoice], 'make_final')).status()).toBe(409)
  expect(await fieldsOf(owner, 'invoices', invoice)).toMatchObject({
    status: 'draft',
    number: null,
  })

  await change(owner, ['companies', client.id], { address: '9 rue des Halles Rêveuses' })
  await add(owner, 'invoice_lines', { invoice, ...VISIT })
  await makeFinal(office, invoice)
}

/** APP-TEMPLATE-INVOICING-015 */
async function expectNextNumber(office: Office): Promise<void> {
  const { owner, assistant } = office
  const client = await newClient(office)
  const first = await makeFinal(office, await draftInvoice(office, client.id))
  const thrownAway = await draftInvoice(office, client.id)
  const kept = await draftInvoice(office, client.id)
  expect((await assistant.delete(`/api/tables/invoices/records/${thrownAway}`)).ok()).toBe(true)
  const second = await makeFinal(office, kept)

  expect(placeOf(second)).toBe(placeOf(first) + 1)
  const invoice = await fieldsOf(owner, 'invoices', kept)
  expect(String(invoice['issued_on'])).toContain(day())
  expect(invoice['due_on']).not.toBeNull()
}

/** APP-TEMPLATE-INVOICING-016 */
async function expectFinalInvoiceKept(office: Office): Promise<void> {
  const { owner } = office
  const client = await newClient(office)
  const other = await newClient(office)
  const invoice = await finalInvoice(office, client.id)
  const [line] = await linkedTo(owner, 'invoice_lines', ['invoice', invoice])
  const before = await fieldsOf(owner, 'invoices', invoice)

  for (const refused of [
    await change(owner, ['invoices', invoice], { client: other.id }),
    await change(owner, ['invoice_lines', line!.id], { price: 1 }),
    await owner.post('/api/tables/invoice_lines/records', {
      data: { fields: { invoice, ...VISIT } },
    }),
    await owner.delete(`/api/tables/invoice_lines/records/${line!.id}`),
    await owner.delete(`/api/tables/invoices/records/${invoice}`),
  ]) {
    expect(refused.status()).toBe(400)
    expect(((await refused.json()) as { readonly message: string }).message).toMatch(FINAL_MESSAGE)
  }
  expect((await change(owner, ['invoices', invoice], { status: 'draft' })).status()).toBe(400)
  expect(await fieldsOf(owner, 'invoices', invoice)).toEqual(before)
}

/** APP-TEMPLATE-INVOICING-017 */
async function expectIdentityKept(office: Office): Promise<void> {
  const { owner, assistant } = office
  const client = await newClient(office, { address: '1 place du Hérisson Poli' })
  const product = await add(assistant, 'products', {
    name: 'Moss frame',
    price: 60,
    vat_rate: '20',
  })
  const invoice = await add(assistant, 'invoices', { client: client.id })
  const line = await add(assistant, 'invoice_lines', { invoice, product, quantity: 1 })
  await expectRecord(assistant, ['invoice_lines', line], { amount: 60 })
  await makeFinal(office, invoice)

  await change(owner, ['companies', client.id], { name: 'Another name', address: 'Elsewhere' })
  await change(owner, ['products', product], { name: 'Moss picture', price: 75 })
  const kept = await fieldsOf(owner, 'invoices', invoice)
  expect(kept['client_name']).toBe(client.name)
  expect(String(kept['client_address'])).toContain('1 place du Hérisson Poli')
  expect(Number(kept['total'])).toBe(72)
  expect(saysOf((await linkedTo(owner, 'invoice_lines', ['invoice', invoice]))[0]!)).toMatchObject({
    label: 'Moss frame',
    price: 60,
  })
}

/** APP-TEMPLATE-INVOICING-018 */
async function expectPaper(office: Office, page: Page): Promise<void> {
  const { owner } = office
  const client = await newClient(office, { address: '7 quai de la Sirène Distraite' })
  const invoice = await finalInvoice(office, client.id, [
    VISIT,
    { label: 'Kentia palm', quantity: 2, price: 90, vat_rate: '10' },
  ])
  const { number, footer } = await fieldsOf(owner, 'invoices', invoice)
  expect(String(footer)).not.toBe('')

  await openAs(page, office, AGATHE, `/invoices/${invoice}/paper`)
  const paper = page.locator('main, body').first()
  for (const said of [
    String(number),
    'Fernoise',
    client.name,
    '7 quai de la Sirène Distraite',
    'Monthly visit',
    'Kentia palm',
    /20\s?%/,
    /10\s?%/,
    /280/,
    /318/,
    String(footer).split('\n')[0]!,
  ]) {
    await expect(paper, String(said)).toContainText(said)
  }
  await expect(page.getByRole('button', { name: 'Download PDF' })).toBeVisible()
}

/** APP-TEMPLATE-INVOICING-019 */
async function expectSentByHand(office: Office): Promise<void> {
  const { assistant } = office
  const invoice = await finalInvoice(office, (await newClient(office)).id)
  await press(assistant, ['invoices', invoice], 'mark_sent')
  const sent = await fieldsOf(assistant, 'invoices', invoice)
  expect(sent['status']).toBe('final')
  expect(String(sent['sent_on'])).toContain(day())
}

/** APP-TEMPLATE-INVOICING-020 */
async function expectOnlyTheOwnerMakesFinal(office: Office): Promise<void> {
  const { assistant } = office
  const invoice = await draftInvoice(office, (await newClient(office)).id)
  const pressed = await pressRaw(assistant, ['invoices', invoice], 'make_final')
  const stated = await change(assistant, ['invoices', invoice], { status: 'finalising' })
  const numbered = await change(assistant, ['invoices', invoice], { number: 'F-9999' })
  expect([pressed, stated, numbered].map((answer) => answer.status())).toEqual([404, 404, 404])
  expect(await fieldsOf(assistant, 'invoices', invoice)).toMatchObject({
    status: 'draft',
    number: null,
  })
}

/** APP-TEMPLATE-INVOICING-021 */
async function expectInvoiceEmailed(office: Office): Promise<void> {
  const { owner } = office
  const email = mailpit.email('aubepine')
  const client = await newClient(office, { email })
  const invoice = await finalInvoice(office, client.id)
  const { number } = await fieldsOf(owner, 'invoices', invoice)
  await press(owner, ['invoices', invoice], 'send')

  const message = await mailpit.waitForEmail((mail) => mail.To[0]?.Address === email)
  expect(message.Subject).toContain(String(number))
  const { Attachments } = (await mailpit.getEmailById(message.ID)) as unknown as {
    readonly Attachments: readonly { readonly ContentType: string; readonly Size: number }[]
  }
  expect(Attachments.map(({ ContentType }) => ContentType)).toEqual(['application/pdf'])
  expect(Attachments[0]?.Size).toBeGreaterThan(1000)
  expect(String((await fieldsOf(owner, 'invoices', invoice))['sent_on'])).toContain(day())
}

test.describe('US-TEMPLATE-INVOICING-003: Make an invoice and send it', () => {
  const office = useOffice({
    env: {
      ...mailpit.getSmtpEnv('agathe.ferrand@fernoise.example', { fromName: 'Fernoise' }),
      ...rendererEnv(),
    },
  })

  test(
    'APP-TEMPLATE-INVOICING-011: an accepted quote becomes a draft invoice with the same client and the same lines, and no number yet',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: an accepted quote of two lines
      // WHEN: Nils invoices all of it
      // THEN: one draft invoice says the same thing, without a number or a date
      await expectInvoiceFromAQuote(office())
    }
  )

  test(
    'APP-TEMPLATE-INVOICING-012: a deposit invoice asks for the share of the quote that was agreed, with its tax at each rate',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: an accepted quote of 1,000 euros at 20 per cent and 200 at 10 per cent, with a deposit of 40 per cent
      // WHEN: Nils invoices the deposit
      // THEN: the draft asks for 400 and 80 euros before tax, 568 in all
      await expectDepositInvoice(office())
    }
  )

  test(
    'APP-TEMPLATE-INVOICING-013: the balance invoice takes off each deposit already invoiced, by its number and its date',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: a quote of 1,000 euros whose deposit of 30 per cent is final
      // WHEN: Nils invoices the balance
      // THEN: the draft asks for the 700 euros left, and names the deposit
      await expectBalanceLessDeposits(office())
    }
  )

  test(
    'APP-TEMPLATE-INVOICING-014: what is missing before an invoice can go is named on its page, and it cannot be made final until it is there',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: a draft with no line, for a client with no address
      // WHEN: Agathe opens it, tries to make it final, then fills in what is missing
      // THEN: the page names both things, the invoice stays a draft, and becomes final once they are there
      await expectMissingNamed(office(), page)
    }
  )

  test(
    'APP-TEMPLATE-INVOICING-015: an invoice made final takes the number after the last one and the date of the day, and a draft thrown away leaves no hole',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: an invoice just made final, and two drafts
      // WHEN: Nils throws the first draft away and Agathe makes the second final
      // THEN: the two final invoices follow each other, and the second is dated today
      await expectNextNumber(office())
    }
  )

  test(
    'APP-TEMPLATE-INVOICING-016: a final invoice is changed, given a line or deleted by nobody, its owner included, and the refusal says to correct it with a credit note',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: a final invoice
      // WHEN: Agathe changes its client, changes and adds a line, then deletes it
      // THEN: each is refused in the same words, and the invoice says what it said
      await expectFinalInvoiceKept(office())
    }
  )

  test(
    'APP-TEMPLATE-INVOICING-017: a final invoice keeps the name, the address and the prices it was made with when the client moves and the product changes price',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: a final invoice for a client, of a product at 60 euros
      // WHEN: the client changes name and address, and the product its price
      // THEN: the invoice still says the old ones, and asks for the same amount
      await expectIdentityKept(office())
    }
  )

  test(
    'APP-TEMPLATE-INVOICING-018: the paper of a final invoice carries its number, its dates, both parties, each line, the tax at each rate, the totals and the lines the owner prints at the foot',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: a final invoice at two rates, and the text Agathe prints at the foot of hers
      // WHEN: she opens its paper
      // THEN: everything is on it, with a button to download it as a PDF
      await expectPaper(office(), page)
    }
  )

  test(
    'APP-TEMPLATE-INVOICING-019: an invoice the person sends herself is noted as sent with its day, and stays final',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: a final invoice, handed over in person
      // WHEN: Nils says he has sent it
      // THEN: the day is on the invoice, which stays final
      await expectSentByHand(office())
    }
  )

  test(
    'APP-TEMPLATE-INVOICING-020: the assistant prepares an invoice and cannot make it final, nor give it a number',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: a draft prepared by Nils, with nothing missing
      // WHEN: he presses Make final, then writes the state and the number himself
      // THEN: nothing answers, and the invoice is still a draft for Agathe to look at
      await expectOnlyTheOwnerMakesFinal(office())
    }
  )

  test(
    'APP-TEMPLATE-INVOICING-021: with a mailbox connected, Send emails the invoice to the client with its PDF and notes the day',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: a mailbox, a browser on the computer to draw the PDF, and a final invoice
      // WHEN: Agathe presses Send
      // THEN: the client has a message naming the invoice with one PDF, and the day is noted
      await expectInvoiceEmailed(office())
    }
  )

  test(
    'APP-TEMPLATE-INVOICING-MAKE-AN-INVOICE-AND-SEND-IT-REGRESSION: Make an invoice and send it',
    { tag: ['@regression', '@domain:templates'] },
    async ({ page }) => {
      test.setTimeout(300_000)

      await test.step('APP-TEMPLATE-INVOICING-011: an accepted quote becomes a draft invoice with the same client and the same lines, and no number yet', async () => {
        await expectInvoiceFromAQuote(office())
      })

      await test.step('APP-TEMPLATE-INVOICING-012: a deposit invoice asks for the share of the quote that was agreed, with its tax at each rate', async () => {
        await expectDepositInvoice(office())
      })

      await test.step('APP-TEMPLATE-INVOICING-013: the balance invoice takes off each deposit already invoiced, by its number and its date', async () => {
        await expectBalanceLessDeposits(office())
      })

      await test.step('APP-TEMPLATE-INVOICING-014: what is missing before an invoice can go is named on its page, and it cannot be made final until it is there', async () => {
        await expectMissingNamed(office(), page)
      })

      await test.step('APP-TEMPLATE-INVOICING-015: an invoice made final takes the number after the last one and the date of the day, and a draft thrown away leaves no hole', async () => {
        await expectNextNumber(office())
      })

      await test.step('APP-TEMPLATE-INVOICING-016: a final invoice is changed, given a line or deleted by nobody, its owner included, and the refusal says to correct it with a credit note', async () => {
        await expectFinalInvoiceKept(office())
      })

      await test.step('APP-TEMPLATE-INVOICING-017: a final invoice keeps the name, the address and the prices it was made with when the client moves and the product changes price', async () => {
        await expectIdentityKept(office())
      })

      await test.step('APP-TEMPLATE-INVOICING-018: the paper of a final invoice carries its number, its dates, both parties, each line, the tax at each rate, the totals and the lines the owner prints at the foot', async () => {
        await expectPaper(office(), page)
      })

      await test.step('APP-TEMPLATE-INVOICING-019: an invoice the person sends herself is noted as sent with its day, and stays final', async () => {
        await expectSentByHand(office())
      })

      await test.step('APP-TEMPLATE-INVOICING-020: the assistant prepares an invoice and cannot make it final, nor give it a number', async () => {
        await expectOnlyTheOwnerMakesFinal(office())
      })

      await test.step('APP-TEMPLATE-INVOICING-021: with a mailbox connected, Send emails the invoice to the client with its PDF and notes the day', async () => {
        await expectInvoiceEmailed(office())
      })
    }
  )
})
