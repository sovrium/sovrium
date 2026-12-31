/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { expect, test } from '@/specs/fixtures/hermetic'
import {
  COLETTE,
  NILS,
  add,
  broughtIn,
  change,
  day,
  draftInvoice,
  fieldsOf,
  finalInvoice,
  linkedTo,
  makeFinal,
  newClient,
  openAs,
  paperDay,
  placeOf,
  useOffice,
} from './fernoise'
import type { Office } from './fernoise'
import type { Page } from '@playwright/test'

/**
 * E2E Tests for the invoicing template: bring in my past invoices
 *
 * Source: docs/user-stories/template-apps/invoicing/stories.md (US-TEMPLATE-INVOICING-011),
 * what comes from the files the tool used before gives.
 *
 * Each criterion has its own test, and one regression replays them all.
 */

/** The words of the import, in the two languages of the app. */
const IMPORT_WORDS = {
  '/invoices': { import: 'Import', next: 'Next', done: 'Done' },
  '/fr/invoices': { import: 'Importer', next: 'Suivant', done: 'Terminé' },
} as const

/** Nils brings a file in from the button of the page, and changes nothing it proposes. */
async function importThroughThePage(
  office: Office,
  page: Page,
  [path, rows, outcome = 'added']: readonly [
    keyof typeof IMPORT_WORDS,
    readonly string[],
    ('added' | 'completed')?,
  ]
): Promise<void> {
  const words = IMPORT_WORDS[path]
  await openAs(page, office, NILS, path)
  await page.getByRole('button', { name: words.import, exact: true }).click()
  const dialog = page.getByRole('dialog')
  await dialog.locator('input[type="file"]').setInputFiles({
    name: 'invoices.csv',
    mimeType: 'text/csv',
    buffer: Buffer.from(rows.join('\n'), 'utf8'),
  })
  await dialog.getByRole('button', { name: words.next, exact: true }).click()
  await expect(dialog.locator('select, [role="combobox"]').first()).toBeVisible()
  await dialog.getByRole('button', { name: words.next, exact: true }).click()
  await expect(dialog.locator(`[data-import-outcome="${outcome}"]`)).toBeVisible()
  await dialog.getByRole('button', { name: new RegExp(`^${words.import}`) }).click()
  await dialog.getByRole('button', { name: words.done, exact: true }).click({ timeout: 20_000 })
}

/** APP-TEMPLATE-INVOICING-049 */
async function expectPastInvoiceAsItWas(office: Office): Promise<void> {
  const { owner } = office
  const client = await newClient(office)
  const old = await broughtIn(office, client, { before_tax: 100, tax: 19.99, total: 119.99 })
  const invoice = await fieldsOf(owner, 'invoices', old.id)
  expect(invoice).toMatchObject({
    client: client.id,
    client_name: client.name,
    status: 'final',
    origin: 'imported',
    came_from: 'the tool used before',
  })
  expect([invoice['tax'], invoice['total']].map(Number)).toEqual([19.99, 119.99])
  expect(String(invoice['issued_on'])).toContain(day(-60))
  expect((await change(owner, ['invoices', old.id], { number: 'F-1' })).status()).toBe(400)
}

/** APP-TEMPLATE-INVOICING-050 */
async function expectBroughtInOnce(office: Office, page: Page): Promise<void> {
  const { owner } = office
  const tag = `${process.pid}-${Date.now()}`
  const [first, second] = [`Pharmacie Lauze ${tag}`, `Hôtel des Lices ${tag}`]
  const row = (client_name: string, n: number, paid_on: string | null) => ({
    fields: { client_name, number: `OLD-${tag}-${n}`, issued_on: day(-90), total: 60, paid_on },
  })
  const records = [row(first, 1, day(-80)), row(first, 2, null), row(second, 3, null)]
  for (const _ of ['the first time', 'again']) {
    const taken = await owner.post('/api/tables/past_invoices/records/batch', { data: { records } })
    expect(taken.ok(), await taken.text()).toBe(true)
  }

  // Lines are read in the order they came: once one sent after both files is in, they all are
  await broughtIn(office, await newClient(office))
  const numbers = async () =>
    (
      await Promise.all(
        [1, 2, 3].map((n) => linkedTo(owner, 'invoices', ['number', `OLD-${tag}-${n}`]))
      )
    ).map((found) => found.length)
  await expect.poll(numbers, { timeout: 20_000 }).toEqual([1, 1, 1])
  for (const name of [first, second]) {
    expect(await linkedTo(owner, 'companies', ['name', name]), name).toHaveLength(1)
  }
  const [paid] = await linkedTo(owner, 'invoices', ['number', `OLD-${tag}-1`])
  expect(paid!.fields['standing']).toBe('paid')
  expect(await linkedTo(owner, 'payments', ['invoice', paid!.id])).toHaveLength(1)

  // The same from the page: next month's file holds the invoice already here, whose last
  // day has moved, and one more. A line is recognised by its number alone
  const client = await newClient(office)
  const known = (due: string) => `${client.name},WEB-${tag}-1,${day(-70)},${due},100,20,120`
  const added = `${client.name},WEB-${tag}-2,${day(-10)},${day(20)},50,10,60`
  const headings =
    'Client,Invoice number,Invoice date,Due date,Total before tax,Total tax,Total with tax'
  await importThroughThePage(office, page, ['/invoices', [headings, known(day(-40))]])
  await importThroughThePage(office, page, ['/invoices', [headings, known(day(-35)), added]])
  const totals = async () =>
    (await linkedTo(owner, 'invoices', ['client', client.id])).map(({ fields }) =>
      Number(fields['total'])
    )
  await expect.poll(totals, { timeout: 20_000 }).toEqual([120, 60])
  const lines = await linkedTo(owner, 'past_invoices', ['client_name', client.name])
  expect(lines.map(({ fields }) => fields['number'])).toEqual([`WEB-${tag}-1`, `WEB-${tag}-2`])
  await expectPaidSinceOnce(office, page)
}

/**
 * APP-TEMPLATE-INVOICING-050, where the same file says later that invoices were paid since:
 * what is left on each is one payment, and none where Nils had noted it here.
 */
async function expectPaidSinceOnce(office: Office, page: Page): Promise<void> {
  const { owner, assistant } = office
  const client = await newClient(office)
  const number = (n: number) => `SINCE-${process.pid}-${client.id}-${n}`
  const file = (paidOn: string) => [
    'Client,Invoice number,Invoice date,Total before tax,Total tax,Total with tax,Paid on',
    ...[1, 2, 3].map((n) => `${client.name},${number(n)},${day(-70)},100,20,120,${paidOn}`),
  ]
  await importThroughThePage(office, page, ['/invoices', file('')])
  const invoices = () => linkedTo(owner, 'invoices', ['client', client.id])
  await expect.poll(async () => (await invoices()).length, { timeout: 20_000 }).toBe(3)
  const [settled, partly, unpaid] = [1, 2, 3].map((n) => number(n))
  const idOf = async (wanted: string) =>
    (await invoices()).find(({ fields }) => fields['number'] === wanted)!.id
  const payments = async (wanted: string) =>
    (await linkedTo(owner, 'payments', ['invoice', await idOf(wanted)])).map(({ fields }) => [
      Number(fields['amount']),
      String(fields['paid_on']).slice(0, 10),
    ])
  for (const [wanted, amount] of [
    [settled!, 120],
    [partly!, 50],
  ] as const) {
    await add(assistant, 'payments', {
      invoice: await idOf(wanted),
      paid_on: day(-20),
      amount,
      method: 'transfer',
    })
  }

  await importThroughThePage(office, page, ['/invoices', file(day(-5)), 'completed'])
  await expect.poll(() => payments(unpaid!), { timeout: 20_000 }).toEqual([[120, day(-5)]])
  const both = [
    [50, day(-20)],
    [70, day(-5)],
  ]
  await expect
    .poll(async () => (await payments(partly!)).toSorted(), { timeout: 20_000 })
    .toEqual(both)
  expect(await payments(settled!)).toEqual([[120, day(-20)]])

  // Another day for the same invoices adds nothing. The changes are read one at a time, in
  // the order they came: once an invoice sent after them has its payment, they were read
  const last = await broughtIn(office, client, { total: 60 })
  const linesOf = async (wanted: string) => linkedTo(owner, 'past_invoices', ['number', wanted])
  for (const wanted of [settled!, partly!, unpaid!, last.number]) {
    const [line] = await linesOf(wanted)
    const moved = await change(assistant, ['past_invoices', line!.id], { paid_on: day(-3) })
    expect(moved.ok(), await moved.text()).toBe(true)
  }
  await expect.poll(() => payments(last.number), { timeout: 20_000 }).toEqual([[60, day(-3)]])
  expect(await payments(unpaid!)).toEqual([[120, day(-5)]])
  expect((await payments(partly!)).toSorted()).toEqual(both)
  expect(await payments(settled!)).toEqual([[120, day(-20)]])
}

/** APP-TEMPLATE-INVOICING-051 */
async function expectMistakenImportTakenOut(office: Office): Promise<void> {
  const { owner, assistant } = office
  const client = await newClient(office)
  const old = await broughtIn(office, client)
  const here = await finalInvoice(office, client.id)
  for (const invoice of [old.id, here]) {
    expect((await assistant.delete(`/api/tables/invoices/records/${invoice}`)).ok()).toBe(false)
  }
  expect((await owner.delete(`/api/tables/invoices/records/${here}`)).status()).toBe(400)
  expect((await owner.delete(`/api/tables/invoices/records/${old.id}`)).ok()).toBe(true)
  expect(await linkedTo(owner, 'invoices', ['number', old.number])).toEqual([])
}

/** APP-TEMPLATE-INVOICING-052 */
async function expectOldNumbersKeptApart(office: Office): Promise<void> {
  const client = await newClient(office)
  const before = await makeFinal(office, await draftInvoice(office, client.id))
  await broughtIn(office, client, { number: 'F-99990', issued_on: day(-1) })
  const after = await makeFinal(office, await draftInvoice(office, client.id))
  expect(placeOf(after)).toBe(placeOf(before) + 1)
}

/** APP-TEMPLATE-INVOICING-053 */
async function expectOriginalAskedFor(office: Office, page: Page): Promise<void> {
  const { assistant } = office
  const old = await broughtIn(office, await newClient(office))
  await openAs(page, office, NILS, `/invoices/${old.id}`)
  const asked = page.getByText(/original is in the tool it came from/i)
  await expect(asked).toBeVisible()
  const file = { name: 'old.pdf', content: Buffer.from('%PDF-1.7 old').toString('base64') }
  expect((await change(assistant, ['invoices', old.id], { file })).ok()).toBe(true)
  await page.reload()
  await expect(asked).toHaveCount(0)
}

/** APP-TEMPLATE-INVOICING-054 */
async function expectImportOffered(office: Office, page: Page): Promise<void> {
  for (const [person, offered] of [
    [NILS, 1],
    [COLETTE, 0],
  ] as const) {
    for (const path of ['/clients', '/products', '/invoices']) {
      await openAs(page, office, person, path)
      await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
      await expect(page.getByRole('button', { name: 'Import', exact: true }), path).toHaveCount(
        offered
      )
    }
  }

  // A file headed in French fills the invoices, and nobody says what its columns are.
  // Its two invoices are thirteen days apart, so one of the days is past the twelfth:
  // that is what tells a day from a month
  const client = await newClient(office)
  const tag = `FA-${process.pid}-${Date.now()}`
  await importThroughThePage(office, page, [
    '/fr/invoices',
    [
      'Client;Numéro de facture;Date de facture;Échéance;Total HT;Total TVA;Total TTC',
      `${client.name};${tag}-1;${paperDay(-60)};${paperDay(-30)};1000,50;200,10;1200,60`,
      `${client.name};${tag}-2;${paperDay(-47)};${paperDay(-17)};80;16;96`,
    ],
  ])
  const kept = () => linkedTo(office.owner, 'invoices', ['client', client.id])
  await expect.poll(async () => (await kept()).length, { timeout: 20_000 }).toBe(2)
  const { fields } = (await kept())[0]!
  expect(fields['number']).toBe(`${tag}-1`)
  expect([fields['before_tax'], fields['tax'], fields['total']].map(Number)).toEqual([
    1000.5, 200.1, 1200.6,
  ])
  expect(String(fields['issued_on'])).toContain(day(-60))
  expect(String(fields['due_on'])).toContain(day(-30))
}

test.describe('US-TEMPLATE-INVOICING-011: Bring in my past invoices', () => {
  const office = useOffice()

  test(
    'APP-TEMPLATE-INVOICING-049: an invoice made by another tool comes in with its own number, date and amounts, says where it comes from, and is final from the start',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: one line of the file the old tool gave, whose tax is a cent away from what the lines would give
      // WHEN: it is brought in
      // THEN: the invoice says what the file says, and is changed by nobody
      await expectPastInvoiceAsItWas(office())
    }
  )

  test(
    'APP-TEMPLATE-INVOICING-050: bringing the same file in again adds no invoice, no payment and no client',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: three invoices of two clients the app does not know, one of them paid
      // WHEN: the file is brought in twice, then a file of one invoice and the same file with one more, from the page, then a file that says its invoices were paid since
      // THEN: there are three invoices, one payment, and each client once, only the new line of the page's file is added, and what was left on a paid invoice is one payment
      await expectBroughtInOnce(office(), page)
    }
  )

  test(
    'APP-TEMPLATE-INVOICING-051: an invoice brought in by mistake is taken out again by the owner, and one made here is not',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: an invoice brought in and an invoice made here, both final
      // WHEN: Nils, then Agathe, delete each
      // THEN: only Agathe takes out the first, and the second stays
      await expectMistakenImportTakenOut(office())
    }
  )

  test(
    'APP-TEMPLATE-INVOICING-052: an invoice brought in keeps out of the numbers of this app',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: an invoice of this app just made final
      // WHEN: an old invoice numbered far above it is brought in, and another one is made final
      // THEN: the new one follows the last of this app
      await expectOldNumbersKeptApart(office())
    }
  )

  test(
    'APP-TEMPLATE-INVOICING-053: an invoice brought in without its paper says where the original is, and takes the file when it is found',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: an invoice brought in without its file
      // WHEN: Nils opens it, then adds the file
      // THEN: the page asked for it, and no longer does
      await expectOriginalAskedFor(office(), page)
    }
  )

  test(
    'APP-TEMPLATE-INVOICING-054: clients, products and past invoices each come in from a spreadsheet, from a button on their own page, for those who may add them',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: Nils, who may add, and Colette, who reads
      // WHEN: each opens the three pages, then he brings in a file headed in French
      // THEN: he is offered the import on each and she on none, and the file fills the invoice as it is
      await expectImportOffered(office(), page)
    }
  )

  test(
    'APP-TEMPLATE-INVOICING-BRING-IN-MY-PAST-INVOICES-REGRESSION: Bring in my past invoices',
    { tag: ['@regression', '@domain:templates'] },
    async ({ page }) => {
      test.setTimeout(300_000)

      await test.step('APP-TEMPLATE-INVOICING-049: an invoice made by another tool comes in with its own number, date and amounts, says where it comes from, and is final from the start', async () => {
        await expectPastInvoiceAsItWas(office())
      })

      await test.step('APP-TEMPLATE-INVOICING-050: bringing the same file in again adds no invoice, no payment and no client', async () => {
        await expectBroughtInOnce(office(), page)
      })

      await test.step('APP-TEMPLATE-INVOICING-051: an invoice brought in by mistake is taken out again by the owner, and one made here is not', async () => {
        await expectMistakenImportTakenOut(office())
      })

      await test.step('APP-TEMPLATE-INVOICING-052: an invoice brought in keeps out of the numbers of this app', async () => {
        await expectOldNumbersKeptApart(office())
      })

      await test.step('APP-TEMPLATE-INVOICING-053: an invoice brought in without its paper says where the original is, and takes the file when it is found', async () => {
        await expectOriginalAskedFor(office(), page)
      })

      await test.step('APP-TEMPLATE-INVOICING-054: clients, products and past invoices each come in from a spreadsheet, from a button on their own page, for those who may add them', async () => {
        await expectImportOffered(office(), page)
      })
    }
  )
})
