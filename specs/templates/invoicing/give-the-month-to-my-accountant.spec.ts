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
  VISIT,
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
  press,
  pressRaw,
  recordRows,
  remindButton,
  useOffice,
} from './fernoise'
import type { Office, Row } from './fernoise'
import type { Locator, Page } from '@playwright/test'

/**
 * E2E Tests for the invoicing template: give the month to my accountant
 *
 * Source: docs/user-stories/template-apps/invoicing/stories.md (US-TEMPLATE-INVOICING-008),
 * the seventh core job: one sheet, one archive, and an account that only reads.
 *
 * Each criterion has its own test, and one regression replays them all.
 */

/** The month these invoices are in, as the app writes it. */
const THIS_MONTH = day().slice(0, 7)

/** Prepare this month, and answer what was made. */
async function prepareMonth({ owner }: Office): Promise<Row['fields']> {
  const month = await add(owner, 'months', { month: THIS_MONTH })
  await press(owner, ['months', month], 'prepare')
  return fieldsOf(owner, 'months', month)
}

/** Download a file of the month, through the link the accountant is given. */
async function download({ accountant }: Office, file: unknown): Promise<Buffer> {
  const { pathname, search } = new URL((file as { readonly signedUrl: string }).signedUrl)
  const response = await accountant.get(`${pathname}${search}`)
  expect(response.status()).toBe(200)
  return response.body()
}

/** APP-TEMPLATE-INVOICING-041 */
async function expectSheetOfTheMonth(office: Office): Promise<void> {
  const { owner } = office
  const client = await newClient(office)
  const invoice = await finalInvoice(office, client.id)
  const { number } = await fieldsOf(owner, 'invoices', invoice)
  await press(owner, ['invoices', invoice], 'correct')
  const [note] = await linkedTo(owner, 'invoices', ['corrects', invoice])
  const noteNumber = await makeFinal(office, note!.id)

  const month = await prepareMonth(office)
  const sheet = (await download(office, month['sheet'])).toString('utf8').split(/\r?\n/)
  const mine = sheet.filter((row) => row.includes(client.name))
  expect(mine).toHaveLength(2)
  const plus = mine.find((row) => row.includes(number as string))!
  const minus = mine.find((row) => row.includes(noteNumber))!
  expect(plus).toContain(day())
  expect(plus).toMatch(/[,;]100(\.00)?[,;]20(\.00)?[,;]120/)
  expect(minus).toMatch(/-100(\.00)?[,;]-20(\.00)?[,;]-120/)
}

/** APP-TEMPLATE-INVOICING-042 */
async function expectPapersOfTheMonth(office: Office): Promise<void> {
  const { assistant } = office
  const supplier = await newClient(office)
  const bill = { supplier: supplier.id, received_on: day(), due_on: day(30), total: 60 }
  await add(assistant, 'bills', {
    ...bill,
    number: 'WITH-SCAN',
    scan: { name: 'soil.pdf', content: Buffer.from('%PDF-1.7 soil').toString('base64') },
  })
  const before = await prepareMonth(office)
  await add(assistant, 'bills', { ...bill, number: 'NO-SCAN' })
  const after = await prepareMonth(office)

  expect(Number(after['missing_files'])).toBe(Number(before['missing_files']) + 1)
  const papers = await download(office, after['papers'])
  expect(papers.subarray(0, 2).toString('latin1')).toBe('PK')
  expect(papers.toString('latin1')).toContain('soil.pdf')
}

/** What Nils is offered on a page and Colette is not, both reading the same words on it. */
async function expectOfferedToNilsAlone(
  office: Office,
  page: Page,
  [path, words, offer]: readonly [string, string, (page: Page) => Locator]
): Promise<void> {
  await openAs(page, office, NILS, path)
  await expect(offer(page).first(), `${path}, for Nils`).toBeVisible()
  await openAs(page, office, COLETTE, path)
  await expect(page.getByText(words).first(), `${path}, for Colette`).toBeVisible()
  await expect(offer(page), `${path}, for Colette`).toHaveCount(0)
}

/** APP-TEMPLATE-INVOICING-043 */
async function expectAccountantReads(office: Office, page: Page): Promise<void> {
  const { accountant } = office
  const client = await newClient(office)
  const invoice = await draftInvoice(office, client.id)
  await openAs(page, office, COLETTE, '/invoices')
  await expect(recordRows(page).filter({ hasText: client.name })).toHaveCount(1)
  await expect(page.locator('tr[data-add-row]')).toHaveCount(0)

  const quote = await add(office.assistant, 'quotes', { client: client.id, subject: 'Two ferns' })
  await add(office.assistant, 'quote_lines', { quote, ...VISIT })
  const typingRow = (at: Page) => at.locator('tr[data-add-row]')
  const lineMenu = (at: Page) => at.getByRole('button', { name: /^Actions for/ })
  for (const path of [`/invoices/${invoice}`, `/quotes/${quote}`]) {
    await expectOfferedToNilsAlone(office, page, [path, VISIT.label, typingRow])
    await expectOfferedToNilsAlone(office, page, [path, VISIT.label, lineMenu])
  }
  const bill = `FERN-${client.id}`
  await add(office.assistant, 'bills', { supplier: client.id, number: bill, total: 45 })
  await expectOfferedToNilsAlone(office, page, [
    '/bills',
    bill,
    (at) =>
      recordRows(at).filter({ hasText: bill }).getByRole('button', { name: 'Paid', exact: true }),
  ])
  const late = await newClient(office)
  await broughtIn(office, late)
  await expectOfferedToNilsAlone(office, page, [
    '/who-owes-me',
    late.name,
    (at) => remindButton(at, late.name),
  ])

  for (const refused of [
    await change(accountant, ['invoices', invoice], { subject: 'Mine' }),
    await change(accountant, ['companies', client.id], { name: 'Mine' }),
    await accountant.post('/api/tables/payments/records', { data: { fields: { invoice } } }),
    await accountant.post('/api/tables/bills/records', {
      data: { fields: { supplier: client.id, total: 1 } },
    }),
    await pressRaw(accountant, ['invoices', invoice], 'make_final'),
  ]) {
    expect(refused.status()).toBe(404)
  }
}

test.describe('US-TEMPLATE-INVOICING-008: Give the month to my accountant', () => {
  const office = useOffice()

  test(
    'APP-TEMPLATE-INVOICING-041: the sheet of a month holds each final invoice and each credit note with its number, date, client and amounts, credit notes counted as less, and no draft',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: an invoice of 100 euros before tax, its credit note, and a draft, all of this month
      // WHEN: Agathe prepares the month
      // THEN: the sheet has the first two, one plus and one minus, and not the draft
      await expectSheetOfTheMonth(office())
    }
  )

  test(
    'APP-TEMPLATE-INVOICING-042: the papers of a month come in one download, and a bill with no file is counted before the month is sent',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: this month, one supplier bill with its scan and one without
      // WHEN: Agathe prepares the month
      // THEN: one archive holds the scan, and one more missing file is counted than before
      await expectPapersOfTheMonth(office())
    }
  )

  test(
    'APP-TEMPLATE-INVOICING-043: the accountant reads everything and changes nothing',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: Colette, who keeps the accounts of the business elsewhere
      // WHEN: she opens the invoices, a draft, a quote and who owes money, then tries to write in each list
      // THEN: she reads them with no row to type in, no menu and no Remind, and nothing she writes is taken
      await expectAccountantReads(office(), page)
    }
  )

  test(
    'APP-TEMPLATE-INVOICING-GIVE-THE-MONTH-TO-MY-ACCOUNTANT-REGRESSION: Give the month to my accountant',
    { tag: ['@regression', '@domain:templates'] },
    async ({ page }) => {
      test.setTimeout(300_000)

      await test.step('APP-TEMPLATE-INVOICING-041: the sheet of a month holds each final invoice and each credit note with its number, date, client and amounts, credit notes counted as less, and no draft', async () => {
        await expectSheetOfTheMonth(office())
      })

      await test.step('APP-TEMPLATE-INVOICING-042: the papers of a month come in one download, and a bill with no file is counted before the month is sent', async () => {
        await expectPapersOfTheMonth(office())
      })

      await test.step('APP-TEMPLATE-INVOICING-043: the accountant reads everything and changes nothing', async () => {
        await expectAccountantReads(office(), page)
      })
    }
  )
})
