/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { readFile } from 'node:fs/promises'
import { test, expect } from '@/specs/fixtures'
import { waitForIslandReady } from '@/specs/fixtures/island'
import { holdInsertsOn, waitForHeldInserts } from '@/specs/helpers/held-database-writes'
import type { AuthResult, ServerFixtures, SignUpData } from '@/specs/fixtures'
import type { Page } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for CSV Import Workflow (Records, Mapping, Duplicates, Errors)
 *
 * Source: docs/user-stories/as-end-user/pages/data-components/csv-import-export.md
 * User Story: US-PAGES-DATA-COMPONENTS-CSV-IMPORT-EXPORT-001
 *
 * A grid draws no Import button of its own: each page places one
 * beside the grid, `{ action: openImport, table }`, which opens the same CSV
 * wizard for that table.
 */

/**
 * Bodies for the criteria listed below, hoisted to module scope so the
 * @regression test runs the SAME assertions as each @spec instead of a
 * paraphrase. Each boots its own schema, which is what a regression step is
 * allowed to do.
 */
interface SpecContext {
  readonly startServerWithSchema: ServerFixtures['startServerWithSchema']
  readonly page: Page
  readonly createAuthenticatedUser: (data?: Partial<SignUpData>) => Promise<AuthResult>
}

const importDialog = (page: Page) => page.getByRole('dialog')

/** The field a CSV column fills, by the column's header. */
const fieldOf = (page: Page, column: string) =>
  importDialog(page).locator(`[data-column="${column}"]`).getByRole('combobox')

/** The value of a column that fills no field. */
const SKIPPED = ''

/** Import from the Columns step, without looking at the Check step. */
const importUnchecked = (page: Page): Promise<void> =>
  importDialog(page)
    .getByRole('button', { name: /^import without/i })
    .click()

const currentStep = (page: Page) => importDialog(page).locator('[aria-current="step"]')

/**
 * The wizard is on its Columns step. The server says which field each column is,
 * so a second press of Next before its answer would ask again, not go on.
 */
const expectColumnsStep = (page: Page): Promise<void> =>
  expect(currentStep(page)).toContainText('Columns')

/** Go on from the file or from the columns, and wait until the step after is there. */
const goNext = async (page: Page, next = 'Next'): Promise<void> => {
  const before = (await currentStep(page).textContent()) ?? ''
  await importDialog(page).getByRole('button', { name: next, exact: true }).click()
  await expect(currentStep(page)).not.toHaveText(before)
}

/** Import from the Check step. */
const importChecked = (page: Page): Promise<void> =>
  importDialog(page).getByRole('button', { name: 'Import', exact: true }).click()

/** What becomes of a row already in the app: one of the three choices. */
const choiceOf = (page: Page, choice: 'skip' | 'overwrite' | 'create') =>
  importDialog(page).locator(`input[type="radio"][value="${choice}"]`)

/** The field a row already in the app is recognised by. */
const recognisingField = (page: Page) =>
  importDialog(page).getByRole('combobox', { name: /recognises a row/i })

/** One outcome of the check or of the result, by the name its line carries. */
const outcomeOf = (page: Page, outcome: 'added' | 'updated' | 'kept' | 'failed') =>
  importDialog(page).locator(`[data-import-outcome="${outcome}"]`)

const expectCount = (
  page: Page,
  outcome: Parameters<typeof outcomeOf>[1],
  count: number
): Promise<void> => expect(outcomeOf(page, outcome)).toHaveText(new RegExp(`^${count}\\s`))

const reportLink = (page: Page) =>
  importDialog(page).getByRole('link', { name: /download.*report/i })

/** The three choices, each named and each saying beside its name what it costs. */
async function expectThreeChoices(page: Page): Promise<void> {
  for (const [choice, name] of [
    ['skip', 'Keep what the app has'],
    ['overwrite', 'Use what the file has'],
    ['create', 'Add the row anyway'],
  ] as const) {
    await expect(choiceOf(page, choice)).toHaveAccessibleName(name)
    await expect(choiceOf(page, choice)).toHaveAccessibleDescription(/\w+ \w+/)
  }
}

const runCsvImport006 = async ({
  page,
  startServerWithSchema,
  createAuthenticatedUser,
}: SpecContext): Promise<void> => {
  // GIVEN: Import in progress with multiple records
  await startServerWithSchema({
    name: 'test-app',
    auth: { strategies: [{ type: 'emailAndPassword' }] },
    tables: [
      {
        name: 'contacts',
        fields: [
          { name: 'name', type: 'single-line-text' },
          { name: 'email', type: 'single-line-text' },
        ],
      },
    ],
    pages: [
      {
        name: 'contacts-list',
        path: '/contacts',
        meta: { lang: 'en-US', title: 'Contacts', description: 'Contacts list' },
        components: [
          {
            type: 'button',
            content: 'Import',
            action: { action: 'openImport', table: 'contacts' },
          },
          {
            type: 'table',
            props: { id: 'contacts-table' },
            dataSource: { table: 'contacts', mode: 'list' },
          },
        ],
      },
    ],
  })

  await createAuthenticatedUser({ email: 'user@test.example', password: 'Pass1234!' })

  // Build a CSV with 20 rows
  const rows = Array.from({ length: 20 }, (_, i) => `Contact ${i + 1},contact${i + 1}@example.com`)
  const csvContent = 'name,email\n' + rows.join('\n')

  await page.goto('/contacts')
  await page.getByRole('button', { name: /import/i }).click()

  const fileChooserPromise = page.waitForEvent('filechooser')
  await page.getByText(/upload.*csv|browse/i).click()
  const fileChooser = await fileChooserPromise
  await fileChooser.setFiles({
    name: 'contacts.csv',
    mimeType: 'text/csv',
    buffer: Buffer.from(csvContent),
  })

  await page.getByRole('button', { name: /^(next|continue)$/i }).click()

  // WHEN: Records are being created
  await importUnchecked(page)

  // THEN: A progress bar shows completion percentage
  await expect(page.getByRole('progressbar')).toBeVisible()
}

/** Hold the parts of an import at the door, and let them through a few at a time. */
const holdParts = async (page: Page) => {
  const waiting: (() => void)[] = []
  let passes = 0
  const asked: string[] = []
  page.on('request', (request) => {
    const { pathname } = new URL(request.url())
    if (pathname.startsWith('/api/')) asked.push(pathname)
  })
  await page.route('**/records/import', async (route) => {
    if (passes > 0) passes -= 1
    else await new Promise<void>((resolve) => waiting.push(resolve))
    await route.continue()
  })
  return {
    /** What the page has asked the server since the last look. */
    asked: () => asked.splice(0),
    /** Let the next `count` parts through. */
    letThrough: (count: number): void => {
      const now = waiting.splice(0, count)
      passes += count - now.length
      now.forEach((go) => go())
    },
  }
}

const expectRunningImportCounted = async ({
  page,
  startServerWithSchema,
  createAuthenticatedUser,
}: SpecContext): Promise<void> => {
  const quotes = Array.from({ length: 1250 }, (_, i) => `DV-${10_000 + i},${100 + i}`)
  const csv = ['quote,amount', ...quotes].join('\n')
  for (const words of [
    {
      lang: 'en-GB' as const,
      next: 'Next',
      run: 'Import',
      said: (done: string) => `Importing: ${done.replace(' ', ',')} of 1,250 rows`,
      end: /1,?250 records imported/,
    },
    {
      lang: 'fr-FR' as const,
      next: 'Suivant',
      run: 'Importer',
      said: (done: string) => `Import en cours : ${done} lignes sur 1 250`,
      end: /1\s?250 enregistrements importés/,
    },
  ]) {
    // GIVEN: 1,250 quotes in a file, checked, on a page in one language, then in the other
    await startServerWithSchema(quotesImportApp(words.lang), { freshDatabase: true })
    await dropQuotesCsv(page, createAuthenticatedUser, csv)
    const dialog = importDialog(page)
    const press = (name: string) => dialog.getByRole('button', { name, exact: true }).click()
    await goNext(page, words.next)
    await goNext(page, words.next)
    await expect(outcomeOf(page, 'added')).toHaveText(/^1\D?250\s/)
    const parts = await holdParts(page)

    // WHEN: she imports it, the server having answered for nothing yet
    await press(words.run)
    const bar = dialog.getByRole('progressbar')

    // THEN: a sentence beside the bar says that it is running, and how far it is
    await expect(dialog).toContainText(words.said('0'))
    await expect(bar).toHaveAccessibleName(words.said('0'))

    // WHEN: the server answers for one part, then for ten more
    parts.letThrough(1)
    await expect(dialog).toContainText(words.said('100'))
    parts.letThrough(10)

    // THEN: the count and the bar have moved with its answers
    await expect(dialog).toContainText(words.said('1 100'))
    expect(await bar.evaluate((el: HTMLProgressElement) => el.position)).toBeCloseTo(0.88, 2)

    // AND: the page asked for nothing but the parts, the one it waits for included
    expect(parts.asked()).toEqual(
      Array.from({ length: 12 }, () => '/api/tables/quotes/records/import')
    )

    // WHEN: the last parts are answered
    parts.letThrough(2)

    // THEN: the result takes the place of the count
    await expect(dialog).toContainText(words.end)
    await expect(bar).toHaveCount(0)
    await page.unrouteAll({ behavior: 'wait' })
  }
}

const runCsvMapping003 = async ({
  page,
  startServerWithSchema,
  createAuthenticatedUser,
}: SpecContext): Promise<void> => {
  // GIVEN: A required table field with no CSV column mapped
  await startServerWithSchema({
    name: 'test-app',
    auth: { strategies: [{ type: 'emailAndPassword' }] },
    tables: [
      {
        name: 'contacts',
        fields: [
          { name: 'name', type: 'single-line-text', required: true },
          { name: 'email', type: 'single-line-text', required: true },
          { name: 'company', type: 'single-line-text' },
        ],
      },
    ],
    pages: [
      {
        name: 'contacts-list',
        path: '/contacts',
        meta: { lang: 'en-US', title: 'Contacts', description: 'Contacts list' },
        components: [
          {
            type: 'button',
            content: 'Import',
            action: { action: 'openImport', table: 'contacts' },
          },
          {
            type: 'table',
            props: { id: 'contacts-table' },
            dataSource: { table: 'contacts', mode: 'list' },
          },
        ],
      },
    ],
  })

  await createAuthenticatedUser({ email: 'user@test.example', password: 'Pass1234!' })

  await page.goto('/contacts')
  await page.getByRole('button', { name: /import/i }).click()

  // CSV only has "name" column, missing required "email"
  const csvContent = 'name,company\nAlice Martin,Acme Corp\nBob Wilson,Globex Inc'
  const fileChooserPromise = page.waitForEvent('filechooser')
  await page.getByText(/upload.*csv|browse/i).click()
  const fileChooser = await fileChooserPromise
  await fileChooser.setFiles({
    name: 'contacts.csv',
    mimeType: 'text/csv',
    buffer: Buffer.from(csvContent),
  })

  await page.getByRole('button', { name: /^(next|continue)$/i }).click()

  // WHEN: The mapping validates
  // THEN: A warning shows about the unmapped required field
  await expect(
    page.getByText(/required field.*email.*no mapping|email.*required.*not mapped/i)
  ).toBeVisible()
}

/**
 * A joinery's quotes, the table a year of quotes is brought in from a
 * spreadsheet: a quote number, an amount in euros, a status chosen from five
 * options, and the date it was sent.
 */
const quotesImportApp = (lang: 'en-GB' | 'fr-FR') => ({
  name: 'atelier-nord-quotes-import',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [
    {
      id: 1,
      name: 'quotes',
      label: 'Quote',
      labelPlural: 'Quotes',
      fields: [
        { id: 1, name: 'quote', type: 'single-line-text' as const, label: 'Quote' },
        { id: 2, name: 'amount', type: 'currency' as const, label: 'Amount', currency: 'EUR' },
        {
          id: 3,
          name: 'status',
          type: 'single-select' as const,
          label: 'Status',
          options: ['Draft', 'Sent', 'Signed', 'Declined', 'Expired'],
        },
        { id: 4, name: 'sent', type: 'date' as const, label: 'Sent' },
      ],
    },
  ],
  pages: [
    {
      name: 'quotes',
      path: '/quotes',
      meta: { lang, title: 'Quotes', description: 'Workshop quotes' },
      components: [
        {
          type: 'button' as const,
          content: 'Import',
          action: { action: 'openImport' as const, table: 'quotes' },
        },
        { type: 'table' as const, dataSource: { table: 'quotes', mode: 'list' as const } },
      ],
    },
  ],
})

/** Sign in as the workshop's admin, open the quotes page and drop `csv` into the import wizard. */
async function dropQuotesCsv(
  page: Page,
  createAuthenticatedUser: SpecContext['createAuthenticatedUser'],
  csv: string,
  { openButton = /import/i, path = '/quotes' }: { openButton?: RegExp; path?: string } = {}
): Promise<void> {
  await createAuthenticatedUser({ email: 'camille@atelier-nord.example', password: 'Pass1234!' })
  await page.goto(path)
  await page.getByRole('button', { name: openButton }).click()
  const chooser = page.waitForEvent('filechooser')
  await page
    .getByRole('dialog')
    .getByText(/^(browse|parcourir)/i)
    .click()
  await (
    await chooser
  ).setFiles({
    name: 'devis-2025.csv',
    mimeType: 'text/csv',
    buffer: Buffer.from(csv),
  })
}

const runCsvMapping005 = async ({
  page,
  startServerWithSchema,
  createAuthenticatedUser,
}: SpecContext): Promise<void> => {
  // GIVEN: the quotes page of a joinery, in English
  await startServerWithSchema(quotesImportApp('en-GB'))

  // WHEN: Camille opens the import and drops a year of quotes into it
  await dropQuotesCsv(
    page,
    createAuthenticatedUser,
    'quote,amount,status,sent\nDV-2025-0418,12480,Signed,2025-10-14\nDV-2025-0419,4780,Sent,2025-10-15'
  )
  const dialog = page.getByRole('dialog')
  const steps = dialog.getByRole('list', { name: 'Import steps' }).getByRole('listitem')

  // THEN: the three steps are named in order
  await expect(steps).toHaveText([/File/, /Columns/, /Check/])

  // WHEN: she moves on to the columns
  await dialog.getByRole('button', { name: 'Next' }).click()

  // THEN: Columns is the step she is on, and only it
  await expect(steps.nth(1)).toHaveAttribute('aria-current', 'step')
  await expect(steps.nth(0)).not.toHaveAttribute('aria-current', 'step')
  await expect(steps.nth(2)).not.toHaveAttribute('aria-current', 'step')
}

const runCsvMapping006 = async ({
  page,
  startServerWithSchema,
  createAuthenticatedUser,
}: SpecContext): Promise<void> => {
  // GIVEN: a year of quotes dropped into the import wizard
  await startServerWithSchema(quotesImportApp('en-GB'))
  await dropQuotesCsv(
    page,
    createAuthenticatedUser,
    'quote,amount,status,sent,internal code\nDV-2025-0418,12480,Signed,2025-10-14,X-4471'
  )
  const dialog = page.getByRole('dialog')

  // WHEN: Camille reaches the columns
  await dialog.getByRole('button', { name: 'Next' }).click()

  // THEN: the mapping is a table with the four headings
  const mapping = dialog.getByRole('table', { name: 'Column mapping' })
  for (const heading of ['CSV column', 'First row', 'Field', 'How it is read']) {
    await expect(mapping.getByRole('columnheader', { name: heading, exact: true })).toBeVisible()
  }

  // AND: the amount column shows its first value, the Amount field it fills,
  // and that the field reads it as euros
  const amount = mapping.locator('[data-column="amount"]')
  await expect(amount.getByRole('cell').nth(1)).toHaveText('12480')
  await expect(fieldOf(page, 'amount')).toHaveValue('amount')
  await expect(amount.getByRole('cell').nth(3)).toContainText('Currency')
  await expect(amount.getByRole('cell').nth(3)).toContainText('EUR')

  // AND: the status reads as a choice among the field's options
  const status = mapping.getByRole('row').filter({ hasText: 'Signed' })
  await expect(status.getByRole('cell').nth(3)).toContainText('Single select')

  // AND: a column no field matches has a row of its own, with its first value
  await expect(mapping.getByRole('row').filter({ hasText: 'X-4471' })).toHaveCount(1)
}

const runCsvMapping007 = async ({
  page,
  startServerWithSchema,
  createAuthenticatedUser,
}: SpecContext): Promise<void> => {
  // GIVEN: the quotes export of a French spreadsheet, separated by semicolons
  await startServerWithSchema(quotesImportApp('en-GB'))
  await dropQuotesCsv(
    page,
    createAuthenticatedUser,
    'quote;amount;status\nDV-2025-0418;12480;Signed\nDV-2025-0419;4780;Sent'
  )
  const dialog = page.getByRole('dialog')

  // THEN: the file line names the file, its rows and the separator it found
  await expect(dialog).toContainText('devis-2025.csv')
  await expect(dialog).toContainText('2 rows')
  await expect(dialog).toContainText('separator ;')

  // WHEN: Camille reaches the columns
  await dialog.getByRole('button', { name: 'Next' }).click()

  // THEN: there is one mapping row per column — not one column holding the whole line
  const mapping = dialog.getByRole('table', { name: 'Column mapping' })
  await expect(mapping.locator('tbody').getByRole('row')).toHaveCount(3)
  await expect(dialog).not.toContainText('quote;amount;status')

  // WHEN: she imports with the mapping the wizard proposed
  await dialog.getByRole('button', { name: 'Next' }).click()
  await dialog.getByRole('button', { name: /^import/i }).click()

  // THEN: both quotes are stored with their own values
  await expect
    .poll(async () => {
      const listed = await page.request.get('/api/tables/quotes/records')
      const { records } = (await listed.json()) as {
        records: ReadonlyArray<{ fields: { quote: string; status: string } }>
      }
      return records.map((record) => `${record.fields.quote} ${record.fields.status}`).sort()
    })
    .toEqual(['DV-2025-0418 Signed', 'DV-2025-0419 Sent'])
}

const runCsvMapping008 = async ({
  page,
  startServerWithSchema,
  createAuthenticatedUser,
}: SpecContext): Promise<void> => {
  // GIVEN: the quotes page of a joinery, in French
  await startServerWithSchema(quotesImportApp('fr-FR'))
  await dropQuotesCsv(page, createAuthenticatedUser, 'quote,amount\nDV-2025-0418,12480', {
    openButton: /importer|import/i,
  })
  const dialog = page.getByRole('dialog')

  // THEN: the steps are named in French
  const steps = dialog.getByRole('list', { name: 'Étapes de l’import' }).getByRole('listitem')
  await expect(steps).toHaveText([/Fichier/, /Colonnes/, /Vérification/])

  // WHEN: Camille moves on with the French button
  await dialog.getByRole('button', { name: 'Suivant' }).click()

  // THEN: the mapping is headed in French, and no English heading is left
  const mapping = dialog.getByRole('table', { name: 'Correspondance des colonnes' })
  for (const heading of ['Colonne du CSV', 'Première ligne', 'Champ', 'Lecture']) {
    await expect(mapping.getByRole('columnheader', { name: heading, exact: true })).toBeVisible()
  }
  await expect(dialog).not.toContainText('Column mapping')
  await expect(dialog).not.toContainText('First row')
}

const runCsvMapping009 = async ({
  page,
  startServerWithSchema,
  createAuthenticatedUser,
}: SpecContext): Promise<void> => {
  // GIVEN: quotes whose status was written in French in the spreadsheet
  await startServerWithSchema(quotesImportApp('en-GB'))
  await dropQuotesCsv(
    page,
    createAuthenticatedUser,
    'quote,status\nDV-2025-0418,Signé\nDV-2025-0419,Envoyé\nDV-2025-0420,Signed'
  )
  const dialog = page.getByRole('dialog')
  await dialog.getByRole('button', { name: 'Next' }).click()

  // THEN: the wizard names the two values Status has no option for, and asks where each goes
  const values = dialog.getByRole('group', { name: /Status/ })
  await expect(values).toContainText('Signé')
  await expect(values).toContainText('Envoyé')
  await expect(values).not.toContainText('Signed →')

  // WHEN: Camille maps Signé to Signed and Envoyé to Sent, then imports
  await values.getByRole('combobox', { name: 'Signé' }).selectOption('Signed')
  await values.getByRole('combobox', { name: 'Envoyé' }).selectOption('Sent')
  await dialog.getByRole('button', { name: 'Next' }).click()
  await dialog.getByRole('button', { name: /^import/i }).click()

  // THEN: every quote stores an option of the field, never the spreadsheet's word
  await expect
    .poll(async () => {
      const listed = await page.request.get('/api/tables/quotes/records')
      const { records } = (await listed.json()) as {
        records: ReadonlyArray<{ fields: { quote: string; status: string } }>
      }
      return records.map((record) => `${record.fields.quote} ${record.fields.status}`).sort()
    })
    .toEqual(['DV-2025-0418 Signed', 'DV-2025-0419 Sent', 'DV-2025-0420 Signed'])
}

/**
 * The same joinery's quotes in a bilingual app: every field is named in
 * English for the database, and labelled through a `$t:` key that reads in
 * English or in French. A spreadsheet kept in French carries the French
 * labels as its headers, none of which shares a word with a field name.
 */
const bilingualQuotesImportApp = () => ({
  name: 'atelier-nord-bilingual-quotes-import',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  languages: {
    default: 'en',
    supported: [
      { code: 'en', locale: 'en-GB', label: 'English', direction: 'ltr' as const },
      { code: 'fr', locale: 'fr-FR', label: 'Français', direction: 'ltr' as const },
    ],
    translations: {
      en: {
        'quotes.number': 'Quote number',
        'quotes.amount': 'Amount excl. tax',
        'quotes.status': 'Status',
        'quotes.sent': 'Sent on',
        'quotes.rep': 'Sales rep',
        'quotes.notes': 'Notes',
      },
      fr: {
        'quotes.number': 'Numéro',
        'quotes.amount': 'Montant HT',
        'quotes.status': 'Statut',
        'quotes.sent': 'Date envoi',
        'quotes.rep': 'Commercial',
        'quotes.notes': 'Remarques',
      },
    },
  },
  tables: [
    {
      id: 1,
      name: 'quotes',
      fields: [
        { id: 1, name: 'number', type: 'single-line-text' as const, label: '$t:quotes.number' },
        {
          id: 2,
          name: 'amount_excl_tax',
          type: 'currency' as const,
          label: '$t:quotes.amount',
          currency: 'EUR',
        },
        {
          id: 3,
          name: 'status',
          type: 'single-select' as const,
          label: '$t:quotes.status',
          options: ['Draft', 'Sent', 'Signed', 'Declined', 'Expired'],
        },
        { id: 4, name: 'sent_on', type: 'date' as const, label: '$t:quotes.sent' },
        { id: 5, name: 'sales_rep', type: 'single-line-text' as const, label: '$t:quotes.rep' },
        { id: 6, name: 'notes', type: 'long-text' as const, label: '$t:quotes.notes' },
      ],
    },
  ],
  pages: [
    {
      name: 'quotes',
      path: '/quotes',
      meta: { title: 'Quotes', description: 'Workshop quotes' },
      components: [
        {
          type: 'button' as const,
          content: 'Import',
          action: { action: 'openImport' as const, table: 'quotes' },
        },
        { type: 'table' as const, dataSource: { table: 'quotes', mode: 'list' as const } },
      ],
    },
  ],
})

/** The fields of every stored quote, read back through the records API. */
async function storedQuotes(page: Page): Promise<ReadonlyArray<Record<string, unknown>>> {
  const listed = await page.request.get('/api/tables/quotes/records')
  const { records } = (await listed.json()) as {
    records: ReadonlyArray<{ fields: Record<string, unknown> }>
  }
  return records.map((record) => record.fields)
}

/** Workshop notes of at least `bytes` bytes, on one line and with no separator. */
const quoteNotes = (bytes: number) => 'Oiled oak in two coats. '.repeat(Math.ceil(bytes / 24))

/** The number of the n-th quote of the year, as the workshop writes it. */
const quoteNumber = (n: number) => `DV-2026-${String(n).padStart(4, '0')}`

/** The quotes written: how many, how many with long notes, and the last number. */
const quotesWritten = async (executeQuery: ServerFixtures['executeQuery']) => {
  const { rows } = await executeQuery(
    'SELECT count(*) AS quotes, count(*) FILTER (WHERE length(notes) > 14000) AS long, max(quote) AS last FROM quotes'
  )
  const [row] = rows
  return { quotes: Number(row?.['quotes']), long: Number(row?.['long']), last: row?.['last'] }
}

/** Move from the columns to the check step, import, and wait for the summary. */
async function importAsMapped(page: Page): Promise<void> {
  const dialog = page.getByRole('dialog')
  await dialog.getByRole('button', { name: 'Next' }).click()
  await dialog.getByRole('button', { name: /^import/i }).click()
}

/**
 * The bilingual quotes, with the Status options labelled in both languages
 * through `$t:` keys. The stored values stay English (`Signed`, `Sent`); the
 * English labels are not the values (`Signed off`, `Sent to client`), so a CSV
 * cell spelling an English label can only find its option through that label,
 * never by spelling the value in another case.
 */
const labelledStatusQuotesImportApp = () => {
  const app = bilingualQuotesImportApp()
  const statusLabels = {
    en: {
      'quotes.status.draft': 'Draft',
      'quotes.status.sent': 'Sent to client',
      'quotes.status.signed': 'Signed off',
      'quotes.status.declined': 'Declined',
      'quotes.status.expired': 'Expired',
    },
    fr: {
      'quotes.status.draft': 'Brouillon',
      'quotes.status.sent': 'Envoyé',
      'quotes.status.signed': 'Signé',
      'quotes.status.declined': 'Refusé',
      'quotes.status.expired': 'Expiré',
    },
  }
  const [table] = app.tables
  return {
    ...app,
    name: 'atelier-nord-labelled-status-quotes-import',
    languages: {
      ...app.languages,
      translations: {
        en: { ...app.languages.translations.en, ...statusLabels.en },
        fr: { ...app.languages.translations.fr, ...statusLabels.fr },
      },
    },
    tables: [
      {
        ...table!,
        fields: table!.fields.map((field) =>
          field.name === 'status'
            ? {
                ...field,
                options: [
                  { value: 'Draft', label: '$t:quotes.status.draft' },
                  { value: 'Sent', label: '$t:quotes.status.sent' },
                  { value: 'Signed', label: '$t:quotes.status.signed' },
                  { value: 'Declined', label: '$t:quotes.status.declined' },
                  { value: 'Expired', label: '$t:quotes.status.expired' },
                ],
              }
            : field
        ),
      },
    ],
  }
}

/** The status each stored quote holds, by quote number, sorted. */
async function storedStatuses(page: Page): Promise<readonly string[]> {
  return (await storedQuotes(page))
    .map((quote) => `${String(quote.number)} ${String(quote.status ?? '—')}`)
    .sort()
}

const runCsvMapping014 = async ({
  page,
  startServerWithSchema,
  createAuthenticatedUser,
}: SpecContext): Promise<void> => {
  // GIVEN: the English quotes page of a bilingual app whose Status options are
  // labelled in English and in French, and a spreadsheet whose status column
  // holds those labels — French as written, French without its accents in
  // lower case, English in capitals — beside one word no option is labelled
  await startServerWithSchema(labelledStatusQuotesImportApp())
  await dropQuotesCsv(
    page,
    createAuthenticatedUser,
    'Numéro,Statut\n' +
      'DV-2025-0418,Signé\n' +
      'DV-2025-0419,envoye\n' +
      'DV-2025-0420,SIGNED OFF\n' +
      'DV-2025-0421,En attente'
  )
  const dialog = page.getByRole('dialog')

  // WHEN: Camille reaches the columns
  await dialog.getByRole('button', { name: 'Next' }).click()

  // THEN: each value spelling an option's label in any language, whatever its
  // case or accents, is already set to that option
  const values = dialog.getByRole('group', { name: /Status/ })
  await expect(values.getByRole('combobox', { name: 'Signé', exact: true })).toHaveValue('Signed')
  await expect(values.getByRole('combobox', { name: 'envoye', exact: true })).toHaveValue('Sent')
  await expect(values.getByRole('combobox', { name: 'SIGNED OFF', exact: true })).toHaveValue(
    'Signed'
  )

  // AND (control): the word no option is labelled stays on Leave empty
  await expect(values.getByRole('combobox', { name: 'En attente', exact: true })).toHaveValue('')

  // WHEN: she imports with the values as the wizard proposed them
  await importAsMapped(page)

  // THEN: each quote stores the option its label named, and the unmatched one stays empty
  await expect
    .poll(() => storedStatuses(page))
    .toEqual(['DV-2025-0418 Signed', 'DV-2025-0419 Sent', 'DV-2025-0420 Signed', 'DV-2025-0421 —'])
}

const runCsvMapping015 = async ({
  page,
  startServerWithSchema,
  createAuthenticatedUser,
}: SpecContext): Promise<void> => {
  // GIVEN: the French quotes page of the same bilingual app, and a spreadsheet
  // whose status column holds a word no option is labelled
  await startServerWithSchema(labelledStatusQuotesImportApp())
  await dropQuotesCsv(page, createAuthenticatedUser, 'Numéro,Statut\nDV-2025-0422,En attente', {
    openButton: /importer|import/i,
    path: '/fr/quotes',
  })
  const dialog = page.getByRole('dialog')

  // WHEN: Camille reaches the columns
  await dialog.getByRole('button', { name: 'Suivant' }).click()

  // THEN: the value step names the field and every option in French — never
  // the English label, the stored value or the translation key
  const values = dialog.getByRole('group', { name: /Statut/ })
  const choice = values.getByRole('combobox', { name: 'En attente', exact: true })
  await expect(choice.locator('option')).toHaveText([
    'Laisser vide',
    'Brouillon',
    'Envoyé',
    'Signé',
    'Refusé',
    'Expiré',
  ])
  await expect(dialog).not.toContainText('$t:')
  await expect(dialog).not.toContainText('Signed off')

  // WHEN: she picks Envoyé for it and imports
  await choice.selectOption({ label: 'Envoyé' })
  await dialog.getByRole('button', { name: 'Suivant' }).click()
  await dialog.getByRole('button', { name: /^importer/i }).click()

  // THEN: the quote stores the option's value, not its French label
  await expect.poll(() => storedStatuses(page)).toEqual(['DV-2025-0422 Sent'])
}

/**
 * A linen shop's catalogue in English and French: a SKU, and a product name
 * that is translatable — one value per language in one field. A spreadsheet
 * keeps each language of the name in its own column, `name` for the default
 * language and `name.fr` for French, the columns the CSV export writes.
 */
const translatableCatalogueImportApp = () => ({
  name: 'atelier-lin-catalogue-import',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  languages: {
    default: 'en',
    supported: [
      { code: 'en', locale: 'en-GB', label: 'English' },
      { code: 'fr', locale: 'fr-FR', label: 'Français' },
    ],
  },
  tables: [
    {
      id: 1,
      name: 'products',
      fields: [
        { id: 1, name: 'sku', type: 'single-line-text' as const, required: true },
        { id: 2, name: 'name', type: 'single-line-text' as const, translatable: true },
      ],
    },
  ],
  pages: [
    {
      name: 'products',
      path: '/products',
      meta: { title: 'Products', description: 'Linen catalogue' },
      components: [
        {
          type: 'button' as const,
          content: 'Import',
          action: { action: 'openImport' as const, table: 'products' },
        },
        { type: 'table' as const, dataSource: { table: 'products', mode: 'list' as const } },
      ],
    },
  ],
})

/** APP-CSV-MAPPING-017: a file lacking a column for a defaulted required field imports, each row taking the default. */
const runCsvMapping017 = async ({
  page,
  startServerWithSchema,
  createAuthenticatedUser,
}: SpecContext): Promise<void> => {
  // GIVEN: quotes whose status is required and starts as Draft
  const app = quotesImportApp('en-GB')
  await startServerWithSchema({
    ...app,
    tables: app.tables.map((table) => ({
      ...table,
      fields: table.fields.map((field) =>
        field.name === 'status' ? { ...field, required: true, default: 'Draft' } : field
      ),
    })),
  })

  // WHEN: the reader drops a file with no status column into the import
  await dropQuotesCsv(
    page,
    createAuthenticatedUser,
    'Quote,Amount\nDV-2026-0142,12480\nDV-2026-0143,6320\n'
  )
  const dialog = page.getByRole('dialog')
  await dialog.getByRole('button', { name: 'Next' }).click()
  await expect(dialog.getByRole('table', { name: 'Column mapping' })).toBeVisible()

  // THEN: no warning says the status has no mapping
  await expect(dialog.getByText(/has no mapping/)).toHaveCount(0)

  // WHEN: she imports the rows as mapped
  await importAsMapped(page)

  // THEN: both quotes are stored, each with the status it starts as
  await expect
    .poll(async () =>
      (await storedQuotes(page)).map((fields) => [fields['quote'], fields['status']])
    )
    .toEqual(
      expect.arrayContaining([
        ['DV-2026-0142', 'Draft'],
        ['DV-2026-0143', 'Draft'],
      ])
    )
}

const runCsvMapping016 = async ({
  page,
  startServerWithSchema,
  createAuthenticatedUser,
}: SpecContext): Promise<void> => {
  // GIVEN: the English products page of a bilingual catalogue, and a
  // spreadsheet holding each product's name in English and in French
  await startServerWithSchema(translatableCatalogueImportApp())
  await dropQuotesCsv(
    page,
    createAuthenticatedUser,
    'sku,name,name.fr\nLIN-001,Linen shirt,Chemise en lin\nLIN-002,Linen apron,Tablier en lin',
    { path: '/products' }
  )
  const dialog = page.getByRole('dialog')

  // WHEN: Camille reaches the columns
  await dialog.getByRole('button', { name: 'Next' }).click()

  // THEN: the French column is proposed the name's French value, by its
  // header, and the plain one the name itself
  await expect(fieldOf(page, 'name.fr')).toHaveValue('name.fr')
  await expect(fieldOf(page, 'name.fr').locator('option:checked')).toHaveText(/name \(Français\)/)
  await expect(fieldOf(page, 'name')).toHaveValue('name')

  // WHEN: she imports with the mapping the wizard proposed
  await importAsMapped(page)

  // THEN: each product holds its English name and its French one, the French
  // column never written over the English value
  await expect
    .poll(async () => {
      const listed = await page.request.get('/api/tables/products/records?lang=*')
      const { records } = (await listed.json()) as {
        records: ReadonlyArray<{ fields: { sku: string; name?: unknown } }>
      }
      return Object.fromEntries(records.map((record) => [record.fields.sku, record.fields.name]))
    })
    .toEqual({
      'LIN-001': { en: 'Linen shirt', fr: 'Chemise en lin' },
      'LIN-002': { en: 'Linen apron', fr: 'Tablier en lin' },
    })
}

/** A joinery's orders: a reference and a whole number of pieces. */
const ordersImportApp = {
  name: 'atelier-nord-orders-import',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [
    {
      id: 1,
      name: 'orders',
      fields: [
        { id: 1, name: 'reference', type: 'single-line-text' as const, label: 'Reference' },
        { id: 2, name: 'pieces', type: 'integer' as const, label: 'Pieces', min: 0 },
      ],
    },
  ],
  pages: [
    {
      name: 'orders',
      path: '/orders',
      meta: { lang: 'en-GB', title: 'Orders', description: 'Workshop orders' },
      components: [
        {
          type: 'button' as const,
          content: 'Import',
          action: { action: 'openImport' as const, table: 'orders' },
        },
        { type: 'table' as const, dataSource: { table: 'orders', mode: 'list' as const } },
      ],
    },
  ],
}

const expectRefusedChunkWrittenRowByRow = async ({
  page,
  startServerWithSchema,
  createAuthenticatedUser,
  executeQuery,
}: SpecContext & { readonly executeQuery: ServerFixtures['executeQuery'] }): Promise<void> => {
  // GIVEN: the orders page, and a spreadsheet of three orders whose second one
  // counts two and a half pieces, which only the server refuses
  await startServerWithSchema(ordersImportApp)
  await dropQuotesCsv(
    page,
    createAuthenticatedUser,
    'reference,pieces\nCMD-101,4\nCMD-102,2.5\nCMD-103,6',
    { path: '/orders' }
  )

  // WHEN: Camille imports the file as mapped
  await page.getByRole('dialog').getByRole('button', { name: 'Next' }).click()
  await importAsMapped(page)

  // THEN: the two whole orders are written, the refused one is not
  await expect
    .poll(async () =>
      (await executeQuery('SELECT reference FROM orders ORDER BY reference')).rows.map(
        (row: { reference: string }) => row.reference
      )
    )
    .toEqual(['CMD-101', 'CMD-103'])

  // AND: the result counts the refused order as not imported
  await expectCount(page, 'added', 2)
  await expectCount(page, 'failed', 1)
}

/** The same orders, no two of which may be collected at the same dock at the same hour. */
const ordersCollectedOneAtATime = {
  ...ordersImportApp,
  tables: ordersImportApp.tables.map((table) => ({
    ...table,
    fields: [
      ...table.fields,
      { id: 3, name: 'dock', type: 'single-line-text' as const, label: 'Dock' },
      { id: 4, name: 'hour', type: 'single-line-text' as const, label: 'Hour' },
    ],
    unique: [{ name: 'uq_orders_dock_hour', fields: ['dock', 'hour'] }],
  })),
}

const expectSpentBudgetLeavesNoRowUncounted = async ({
  page,
  startServerWithSchema,
  createAuthenticatedUser,
  executeQuery,
}: SpecContext & { readonly executeQuery: ServerFixtures['executeQuery'] }): Promise<void> => {
  // GIVEN: the orders page on an instance whose operator allows one record
  // write a minute, and a spreadsheet of three orders, one of them at the dock
  // and hour of another order, which the import refuses and the check does not foresee
  await startServerWithSchema(ordersCollectedOneAtATime, {
    rateLimitWindowSeconds: 60,
    env: { RATE_LIMIT_WRITES: '1' },
  })
  await executeQuery(
    "INSERT INTO orders (reference, pieces, dock, hour) VALUES ('CMD-100', 1, 'North', '09:30')"
  )
  await dropQuotesCsv(
    page,
    createAuthenticatedUser,
    'reference,pieces,dock,hour\nCMD-101,4,North,08:30\nCMD-102,2,North,09:30\nCMD-103,6,South,08:30',
    { path: '/orders' }
  )

  // WHEN: Camille imports the file and the server runs out of writes while the
  // refused chunk is being sent again
  await page.getByRole('dialog').getByRole('button', { name: 'Next' }).click()
  await importAsMapped(page)

  // THEN: every row is counted, as added or as not imported, and none vanishes
  await expect(reportLink(page)).toBeVisible()
  const written = (await executeQuery("SELECT reference FROM orders WHERE reference <> 'CMD-100'"))
    .rows.length
  await expectCount(page, 'failed', 3 - written)

  // AND: the error report lists each row never confirmed with the busy reason,
  // which says nothing is wrong with the row, ready to be imported again as it is
  const downloadPromise = page.waitForEvent('download')
  await reportLink(page).click()
  const report = await (await downloadPromise).path().then((path) => readFile(path!, 'utf-8'))
  expect(report).toContain('Not imported: the server was busy. Import this row again later.')
  expect(report.trim().split('\n')).toHaveLength(1 + 3 - written)
}

/** A workshop's contacts, as somebody leaving another tool brings them. */
const contactsImportApp = {
  name: 'workshop-contacts-import',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [
    {
      id: 1,
      name: 'contacts',
      label: 'Contact',
      labelPlural: 'Contacts',
      fields: [
        { id: 1, name: 'name', type: 'single-line-text' as const, label: 'Name', required: true },
        { id: 2, name: 'email', type: 'email' as const, label: 'Email' },
        { id: 3, name: 'phone', type: 'single-line-text' as const, label: 'Phone' },
        { id: 4, name: 'job', type: 'single-line-text' as const, label: 'Job' },
        { id: 5, name: 'notes', type: 'long-text' as const, label: 'Notes' },
      ],
    },
  ],
  pages: [
    {
      name: 'contacts',
      path: '/contacts',
      meta: { lang: 'en-GB', title: 'Contacts', description: 'Workshop contacts' },
      components: [
        {
          type: 'button' as const,
          content: 'Import',
          action: { action: 'openImport' as const, table: 'contacts' },
        },
        { type: 'table' as const, dataSource: { table: 'contacts', mode: 'list' as const } },
      ],
    },
  ],
}

/** The contacts app, booted: what every scene below starts from and none of them restarts. */
interface ContactsScene {
  readonly page: Page
  readonly executeQuery: ServerFixtures['executeQuery']
}

const startContacts = async ({
  page,
  startServerWithSchema,
  createAuthenticatedUser,
  executeQuery,
}: SpecContext & Pick<ServerFixtures, 'executeQuery'>): Promise<ContactsScene> => {
  await startServerWithSchema(contactsImportApp)
  await createAuthenticatedUser({ email: 'camille@workshop.example', password: 'Pass1234!' })
  return { page, executeQuery }
}

/** The page's own Import button, which the dialog hides while it is open. */
const openImportButton = (page: Page) => page.getByRole('button', { name: 'Import', exact: true })

/** The contacts page, holding no contact, with its import open. */
async function openContactsImport({ page, executeQuery }: ContactsScene): Promise<void> {
  await executeQuery('DELETE FROM contacts')
  await page.goto('/contacts')
  await openImportButton(page).click()
  await expect(importDialog(page)).toBeVisible()
}

/** Choose a file, given as its text in UTF-8 or as the very bytes another program wrote. */
const chooseCsv = (page: Page, csv: string | Buffer): Promise<void> =>
  importDialog(page)
    .locator('input[type="file"]')
    .setInputFiles({
      name: 'contacts.csv',
      mimeType: 'text/csv',
      buffer: typeof csv === 'string' ? Buffer.from(csv) : csv,
    })

const goBack = (page: Page): Promise<void> =>
  importDialog(page).getByRole('button', { name: 'Back', exact: true }).click()

async function contactNames({ executeQuery }: ContactsScene): Promise<readonly string[]> {
  const { rows } = await executeQuery('SELECT name FROM contacts ORDER BY name')
  return rows.map((row: Record<string, unknown>) => String(row['name']))
}

const expectBadValueLeavesTheOthersIn = async (scene: ContactsScene): Promise<void> => {
  const { page } = scene
  // GIVEN: a file of two contacts, one of whom has an address that is not one
  await openContactsImport(scene)
  await chooseCsv(
    page,
    'Name,Email,Job\nClaire Fontaine,claire@moreau.example,Buyer\nHugo Petit,hugo-at-durand,Fitter'
  )

  // WHEN: Camille goes through the steps and imports it
  await goNext(page)
  await goNext(page)
  await importChecked(page)

  // THEN: the good contact is in the app, and the other one alone is not
  await expectCount(page, 'added', 1)
  await expectCount(page, 'failed', 1)
  expect(await contactNames(scene)).toEqual(['Claire Fontaine'])

  // AND: she is told what is wrong with the value, not that the server was busy
  await expect(outcomeOf(page, 'failed')).toContainText(/email/i)
  await expect(outcomeOf(page, 'failed')).not.toContainText(/busy/i)
}

/** Drop a CSV on the words that invite it, as a reader dragging it from a folder does. */
async function dropCsv(page: Page, csv: string): Promise<void> {
  const taken = await importDialog(page)
    .getByText(/^drag and drop/i)
    .evaluate((words, content) => {
      const dataTransfer = new DataTransfer()
      dataTransfer.items.add(new File([content], 'contacts.csv', { type: 'text/csv' }))
      const isTaken = (type: string): boolean =>
        !words.dispatchEvent(new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer }))
      isTaken('dragenter')
      return { over: isTaken('dragover'), drop: isTaken('drop') }
    }, csv)
  expect(taken, 'a file the dialog does not take is opened by the browser, over the app').toEqual({
    over: true,
    drop: true,
  })
}

const expectDroppedFileReadLikeAChosenOne = async (scene: ContactsScene): Promise<void> => {
  const { page } = scene
  // GIVEN: the import open on its first step
  await openContactsImport(scene)

  // WHEN: Camille drops a file that has headings and no row
  await dropCsv(page, 'Name,Email')

  // THEN: she is told so, and stays where she can give another
  await expect(importDialog(page).getByRole('alert')).toBeVisible()

  // WHEN: she drops the right one
  await dropCsv(page, 'Name,Email\nClaire Fontaine,claire@moreau.example')

  // THEN: it is read as a chosen file is, and its columns find their fields
  await expect(importDialog(page).getByRole('alert')).toHaveCount(0)
  await expect(importDialog(page)).toContainText('Claire Fontaine')
  await goNext(page)
  await expect(fieldOf(page, 'Email')).toHaveValue('email')
}

/** Where the keyboard is: in the dialog, on the page behind it, or on nothing. */
const keyboardIsOn = (page: Page): Promise<'dialog' | 'page' | 'nothing'> =>
  importDialog(page).evaluate((dialog) => {
    const { activeElement, body } = document
    if (dialog.contains(activeElement)) return 'dialog'
    return activeElement === body || activeElement === null ? 'nothing' : 'page'
  })

const expectKeyboardStaysInTheDialog = async (scene: ContactsScene): Promise<void> => {
  const { page, executeQuery } = scene
  // GIVEN: a reader who works with the keyboard, on the Import button
  await executeQuery('DELETE FROM contacts')
  await page.goto('/contacts')
  await waitForIslandReady(page, '[data-island="open-import"]')
  await openImportButton(page).focus()

  // WHEN: she presses Enter
  await page.keyboard.press('Enter')
  await expect(importDialog(page)).toBeVisible()

  // THEN: the keyboard is in the dialog
  await expect.poll(() => keyboardIsOn(page)).toBe('dialog')

  // AND: it never reaches the page behind, whichever way she goes round
  const visited: string[] = []
  for (const key of [...Array(8).fill('Tab'), ...Array(8).fill('Shift+Tab')]) {
    await page.keyboard.press(key)
    visited.push(await keyboardIsOn(page))
  }
  expect(visited).not.toContain('page')
  expect(visited.filter((place) => place === 'dialog').length).toBeGreaterThan(8)

  // WHEN: she moves on to the columns with the keyboard
  await chooseCsv(page, 'Name,Email\nClaire Fontaine,claire@moreau.example')
  await importDialog(page).getByRole('button', { name: 'Next', exact: true }).press('Enter')
  await expect(currentStep(page)).toContainText('Columns')

  // THEN: the keyboard is still in the dialog, though the button she pressed is gone
  await expect.poll(() => keyboardIsOn(page)).toBe('dialog')

  // WHEN: she presses Escape
  await page.keyboard.press('Escape')

  // THEN: the dialog closes, and she is back on the button she came from
  await expect(importDialog(page)).toHaveCount(0)
  await expect(openImportButton(page)).toBeFocused()
}

const expectImportOpensAfresh = async (scene: ContactsScene): Promise<void> => {
  const { page } = scene
  // GIVEN: a first file, imported to the end
  await openContactsImport(scene)
  await chooseCsv(page, 'Name,Email\nClaire Fontaine,claire@moreau.example')
  await goNext(page)
  await importUnchecked(page)
  await expectCount(page, 'added', 1)
  await importDialog(page).getByRole('button', { name: 'Done', exact: true }).click()

  // WHEN: Camille opens the import again
  await openImportButton(page).click()

  // THEN: it waits for a file, and says nothing of the first one
  await expect(currentStep(page)).toContainText('File')
  await expect(importDialog(page).locator('[data-import-outcome]')).toHaveCount(0)
  await expect(importDialog(page)).not.toContainText('Claire Fontaine')

  // WHEN: she gives it a second file, changes her mind, and opens it once more
  await chooseCsv(page, 'Name,Email\nHugo Petit,hugo@durand.example')
  await goNext(page)
  await importDialog(page).getByRole('button', { name: 'Cancel', exact: true }).click()
  await openImportButton(page).click()

  // THEN: the file she gave up is gone too, and a third one is imported
  await expect(currentStep(page)).toContainText('File')
  await chooseCsv(page, 'Name,Email\nIngrid Solberg,ingrid@timber.example')
  await goNext(page)
  await expect(currentStep(page)).toContainText('Columns')
  await importUnchecked(page)
  await expectCount(page, 'added', 1)
  expect(await contactNames(scene)).toEqual(['Claire Fontaine', 'Ingrid Solberg'])
}

const expectBackKeepsTheChoices = async (scene: ContactsScene): Promise<void> => {
  const { page, executeQuery } = scene
  // GIVEN: a column no field matches, which Camille gives a field, and the
  // choice she makes on the check step
  await openContactsImport(scene)
  await chooseCsv(
    page,
    'Name,Email,Remarks\nClaire Fontaine,claire@moreau.example,Prefers to be called in the morning'
  )
  await goNext(page)
  await expect(fieldOf(page, 'Remarks')).toHaveValue(SKIPPED)
  await fieldOf(page, 'Remarks').selectOption('notes')
  await goNext(page)
  await choiceOf(page, 'create').check()

  // WHEN: she goes back to the columns, and forward again
  await goBack(page)

  // THEN: the column still has the field she gave it, and her choice still stands
  await expect(currentStep(page)).toContainText('Columns')
  await expect(fieldOf(page, 'Remarks')).toHaveValue('notes')
  await goNext(page)
  await expect(choiceOf(page, 'create')).toBeChecked()

  // WHEN: she goes back to her file, two steps before, and forward again
  await goBack(page)
  await goBack(page)
  await expect(currentStep(page)).toContainText('File')
  await expect(importDialog(page)).toContainText('Claire Fontaine')
  await goNext(page)

  // THEN: nothing she chose is lost, and the import does it
  await expect(fieldOf(page, 'Remarks')).toHaveValue('notes')
  await goNext(page)
  await importChecked(page)
  await expectCount(page, 'added', 1)
  const { rows } = await executeQuery('SELECT notes FROM contacts')
  expect(rows).toEqual([{ notes: 'Prefers to be called in the morning' }])

  // AND: a finished import has nothing to go back to
  await expect(importDialog(page).getByRole('button', { name: 'Back', exact: true })).toHaveCount(0)
}

/** The cells of one line of a semicolon-separated file, none of which holds a semicolon. */
const cellsOf = (line = ''): readonly string[] =>
  line.split(';').map((cell) => cell.replace(/^"(.*)"$/, '$1').replaceAll('""', '"'))

const expectReportFixedAndImportedAgain = async (scene: ContactsScene): Promise<void> => {
  const { page, executeQuery } = scene
  // GIVEN: a file separated by semicolons, as a French spreadsheet saves it,
  // one row of which has no name
  await openContactsImport(scene)
  await chooseCsv(
    page,
    'Name;Email;Phone;Job\n' +
      'Claire Fontaine;claire@moreau.example;+33 6 39 98 56 78;Buyer\n' +
      ';hugo@durand.example;+33 6 39 98 54 32;Fitter'
  )
  await goNext(page)
  await importUnchecked(page)
  await expectCount(page, 'failed', 1)

  // WHEN: Camille downloads the report
  const download = page.waitForEvent('download')
  await reportLink(page).click()
  const report = await (await download).path().then((path) => readFile(path!, 'utf-8'))
  const [header, ...reported] = report
    .replace(/^\uFEFF/, '')
    .trim()
    .split(/\r?\n/)
    .map((line) => cellsOf(line))

  // THEN: it has the file's own columns, then one more
  expect(header?.slice(0, -1)).toEqual(['Name', 'Email', 'Phone', 'Job'])

  // AND: the row stands in them as the file had it, the number a spreadsheet
  // would take for a formula marked as text, and the reason comes last
  expect(reported).toHaveLength(1)
  expect(reported[0]?.slice(0, -1)).toEqual([
    '',
    'hugo@durand.example',
    "'+33 6 39 98 54 32",
    'Fitter',
  ])
  expect(reported[0]?.at(-1)).toContain('Name')

  // WHEN: she writes the missing name in the report and imports that file as it is
  await page.goto('/contacts')
  await openImportButton(page).click()
  await chooseCsv(
    page,
    [header ?? [], ['Hugo Petit', ...(reported[0]?.slice(1) ?? [])]]
      .map((cells) => cells.join(';'))
      .join('\n')
  )
  await goNext(page)

  // THEN: the reasons go into no field
  await expect(fieldOf(page, header?.at(-1) ?? '')).toHaveValue(SKIPPED)

  // AND: the contact lands with the number she has, without the mark
  await importUnchecked(page)
  await expectCount(page, 'added', 1)
  const { rows } = await executeQuery('SELECT name, phone FROM contacts ORDER BY name')
  expect(rows).toEqual([
    { name: 'Claire Fontaine', phone: '+33 6 39 98 56 78' },
    { name: 'Hugo Petit', phone: '+33 6 39 98 54 32' },
  ])
}

const expectQuotedCellsReadWhole = async (scene: ContactsScene): Promise<void> => {
  const { page, executeQuery } = scene
  // GIVEN: a file whose cells hold a comma, quotation marks and a line break,
  // each in quotation marks as every spreadsheet writes them
  await openContactsImport(scene)
  await chooseCsv(
    page,
    'Name,Email,Job,Notes\n' +
      '"Fontaine, Claire",claire@moreau.example,"Buyer, ""North"" region","Met at the fair\nCall back in May"\n' +
      'Hugo Petit,hugo@durand.example,Fitter,'
  )

  // WHEN: Camille imports it as mapped
  await goNext(page)
  await importUnchecked(page)

  // THEN: two contacts are added, each value whole and in its own field
  await expectCount(page, 'added', 2)
  const { rows } = await executeQuery('SELECT name, email, job, notes FROM contacts ORDER BY name')
  expect(rows).toEqual([
    {
      name: 'Fontaine, Claire',
      email: 'claire@moreau.example',
      job: 'Buyer, "North" region',
      notes: 'Met at the fair\nCall back in May',
    },
    expect.objectContaining({ name: 'Hugo Petit', email: 'hugo@durand.example', job: 'Fitter' }),
  ])
}

/**
 * The bytes an older spreadsheet writes on a French machine: Windows-1252, one
 * byte for each character, `€` and `œ` among those it places where UTF-8 has none.
 */
const inWindows1252 = (text: string): Buffer =>
  Buffer.from([...text].map((c) => ({ '€': 0x80, '’': 0x92, œ: 0x9c })[c] ?? c.charCodeAt(0)))

const expectOlderSpreadsheetKeepsItsAccents = async (scene: ContactsScene): Promise<void> => {
  const { page, executeQuery } = scene
  const jobs = async (): Promise<readonly unknown[]> =>
    (await executeQuery('SELECT name, job FROM contacts ORDER BY email')).rows

  // GIVEN: a list saved by an older spreadsheet on a French machine
  await openContactsImport(scene)
  await chooseCsv(
    page,
    inWindows1252(
      'Name;Email;Job\r\n' +
        'Élodie Lefèvre;elodie@moreau.example;Gérante\r\n' +
        'François Cœur;francois@durand.example;Façadier, 45 € de l’heure\r\n'
    )
  )

  // THEN: the dialog shows the names as they are written
  await expect(importDialog(page)).toContainText('Élodie Lefèvre')
  await expect(importDialog(page)).toContainText('François Cœur')

  // WHEN: Camille imports it
  await goNext(page)
  await importUnchecked(page)
  await expectCount(page, 'added', 2)

  // THEN: every accent and sign is in the app
  expect(await jobs()).toEqual([
    { name: 'Élodie Lefèvre', job: 'Gérante' },
    { name: 'François Cœur', job: 'Façadier, 45 € de l’heure' },
  ])

  // WHEN: she imports the same names saved as Unicode text, two bytes for each character
  await openContactsImport(scene)
  await chooseCsv(
    page,
    Buffer.from(
      '\uFEFFName\tEmail\tJob\r\nÉlodie Lefèvre\telodie@moreau.example\tGérante',
      'utf16le'
    )
  )
  await goNext(page)
  await importUnchecked(page)
  await expectCount(page, 'added', 1)

  // THEN: they are as right
  expect(await jobs()).toEqual([{ name: 'Élodie Lefèvre', job: 'Gérante' }])
}

const expectCheckForeseesARefusedValue = async (scene: ContactsScene): Promise<void> => {
  const { page } = scene
  // GIVEN: a file of six contacts, one of whom has an address that is not one
  await openContactsImport(scene)
  await chooseCsv(
    page,
    'Name,Email,Job\n' +
      'Claire Fontaine,claire@moreau.example,Buyer\n' +
      'Hugo Petit,hugo-at-durand,Fitter\n' +
      'Ingrid Solberg,ingrid@timber.example,Sales lead\n' +
      'Karim Benali,karim@workshop.example,Driver\n' +
      'Rita Alves,rita@port.example,Cook\n' +
      'Tom Keller,tom@keller.example,Joiner'
  )
  await goNext(page)

  // WHEN: Camille reaches the check step
  await goNext(page)

  // THEN: five are to be added, and the sixth is not, with what is wrong with it
  await expectCount(page, 'added', 5)
  await expectCount(page, 'failed', 1)
  await expect(outcomeOf(page, 'failed')).toContainText('hugo-at-durand')
  const announced = await outcomeOf(page, 'failed').textContent()

  // AND: nothing is written yet
  expect(await contactNames(scene)).toEqual([])

  // WHEN: she imports
  await importChecked(page)
  await expect(reportLink(page)).toBeVisible()

  // THEN: the import did what was announced, in the same words
  await expectCount(page, 'added', 5)
  await expect(outcomeOf(page, 'failed')).toHaveText(announced!)
  expect(await contactNames(scene)).toEqual([
    'Claire Fontaine',
    'Ingrid Solberg',
    'Karim Benali',
    'Rita Alves',
    'Tom Keller',
  ])
}

/** A workshop's orders, as a spreadsheet keeps them: numbers, days and moments. */
const workshopOrdersApp = {
  name: 'workshop-orders-import',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [
    {
      id: 1,
      name: 'orders',
      label: 'Order',
      labelPlural: 'Orders',
      fields: [
        {
          id: 1,
          name: 'reference',
          type: 'single-line-text' as const,
          label: 'Reference',
          required: true,
          unique: true,
        },
        { id: 2, name: 'weight', type: 'decimal' as const, label: 'Weight' },
        { id: 3, name: 'price', type: 'currency' as const, label: 'Price', currency: 'EUR' },
        { id: 4, name: 'discount', type: 'percentage' as const, label: 'Discount' },
        { id: 5, name: 'boxes', type: 'integer' as const, label: 'Boxes' },
        { id: 6, name: 'ordered', type: 'date' as const, label: 'Ordered' },
        { id: 7, name: 'collected', type: 'datetime' as const, label: 'Collected' },
      ],
      rules: [
        {
          name: 'an-order-has-boxes',
          kind: 'validate' as const,
          if: { field: 'boxes', operator: 'eq' as const, value: 0 },
          require: { field: 'boxes', operator: 'neq' as const, value: 0 },
          message: 'An order needs at least one box.',
        },
      ],
    },
  ],
  pages: [
    {
      name: 'orders',
      path: '/orders',
      meta: { lang: 'en-GB', title: 'Orders', description: 'Workshop orders' },
      components: [
        {
          type: 'button' as const,
          content: 'Import',
          action: { action: 'openImport' as const, table: 'orders' },
        },
        { type: 'table' as const, dataSource: { table: 'orders', mode: 'list' as const } },
      ],
    },
  ],
}

/** The orders app, booted: the scenes below start from an empty table and restart nothing. */
const startOrders = async ({
  page,
  startServerWithSchema,
  createAuthenticatedUser,
  executeQuery,
}: SpecContext & Pick<ServerFixtures, 'executeQuery'>): Promise<ContactsScene> => {
  await startServerWithSchema(workshopOrdersApp)
  await createAuthenticatedUser({ email: 'camille@workshop.example', password: 'Pass1234!' })
  return { page, executeQuery }
}

/** Drop a file of orders into the import, and stop on the check step. */
async function checkOrders(page: Page, csv: string | Buffer): Promise<void> {
  await page.goto('/orders')
  await openImportButton(page).click()
  await chooseCsv(page, csv)
  await goNext(page)
  await goNext(page)
}

const expectCheckForeseesTakenValuesAndRules = async (scene: ContactsScene): Promise<void> => {
  const { page, executeQuery } = scene
  const taken = 'One of its values must be unique, and another record already has it'
  // GIVEN: an order in the app, which must have a reference of its own
  await executeQuery('DELETE FROM orders')
  await executeQuery("INSERT INTO orders (reference, boxes) VALUES ('CMD-1001', 4)")

  // WHEN: Camille's file gives that reference, another one twice, and an order
  // with no box, and she asks for every row to be added
  await checkOrders(
    page,
    'Reference,Boxes\nCMD-1001,2\nCMD-1002,6\nCMD-1003,1\nCMD-1003,3\nCMD-1004,0\n'
  )
  await choiceOf(page, 'create').check()

  // THEN: the check says which it cannot add: the reference in the app, the
  // second row of the one repeated, and the order the app's own rule refuses
  await expectCount(page, 'added', 2)
  await expectCount(page, 'failed', 3)
  await expect(outcomeOf(page, 'failed')).toContainText(taken)
  await expect(outcomeOf(page, 'failed')).toContainText('An order needs at least one box.')
  const announced = await outcomeOf(page, 'failed').textContent()

  // WHEN: she imports
  await importChecked(page)
  await expect(reportLink(page)).toBeVisible()

  // THEN: the result says the same, and the report gives each row its own reason
  await expectCount(page, 'added', 2)
  await expect(outcomeOf(page, 'failed')).toHaveText(announced!)
  const download = page.waitForEvent('download')
  await reportLink(page).click()
  const report = await (await download).path().then((path) => readFile(path!, 'utf-8'))
  const lines = report.trim().split('\n').slice(1)
  expect(lines).toHaveLength(3)
  expect(lines.find((line) => line.startsWith('CMD-1001'))).toContain(taken)
  expect(lines.find((line) => line.startsWith('CMD-1003'))).toContain(taken)
  expect(lines.find((line) => line.startsWith('CMD-1004'))).toContain('at least one box')

  // AND: the first row of the one repeated is the one kept
  const { rows } = await executeQuery('SELECT reference, boxes FROM orders ORDER BY reference')
  expect(rows).toEqual([
    { reference: 'CMD-1001', boxes: 4 },
    { reference: 'CMD-1002', boxes: 6 },
    { reference: 'CMD-1003', boxes: 1 },
  ])
}

const TWO_WAYS = /can be read (in )?two ways/i

const expectNumbersReadAsTheColumnWritesThem = async (scene: ContactsScene): Promise<void> => {
  const { page, executeQuery } = scene
  const numbers = async (): Promise<readonly (readonly unknown[])[]> => {
    const { rows } = await executeQuery(
      'SELECT reference, weight, price, discount, boxes FROM orders ORDER BY reference'
    )
    return rows.map(({ reference, ...read }: Record<string, unknown>) => [
      reference,
      ...['weight', 'price', 'discount', 'boxes'].map((field) =>
        read[field] === null ? null : Number(read[field])
      ),
    ])
  }
  // GIVEN: orders saved by a French spreadsheet: a comma before the decimals, a
  // space between the thousands, plain, no-break or narrow, and the signs beside
  await executeQuery('DELETE FROM orders')
  await checkOrders(
    page,
    'Reference;Weight;Price;Discount;Boxes\n' +
      'CMD-2001;12,5;1 250,50 €;12,5 %;1 250\n' +
      'CMD-2002;1,250;3,20\u00a0€;5\u00a0%;12\n' +
      'CMD-2003;0,75;1\u202f000\u202f000,00;0,5;1\u00a0000\n'
  )

  // THEN: the check foresees every row, `1,250` included: the rest of its
  // column says that the comma comes before the decimals
  await expectCount(page, 'added', 3)
  await expect(outcomeOf(page, 'failed')).toHaveCount(0)

  // WHEN: Camille imports it
  await importChecked(page)
  await expect(importDialog(page).getByRole('button', { name: 'Done' })).toBeVisible()

  // THEN: each number is the one she reads in her spreadsheet
  expect(await numbers()).toEqual([
    ['CMD-2001', 12.5, 1250.5, 12.5, 1250],
    ['CMD-2002', 1.25, 3.2, 5, 12],
    ['CMD-2003', 0.75, 1_000_000, 0.5, 1000],
  ])

  // GIVEN: an English file, where the comma stands between the thousands
  await executeQuery('DELETE FROM orders')
  await checkOrders(
    page,
    'Reference,Weight,Price\nCMD-3001,"1,250","1,250.50"\nCMD-3002,2.5,"1,250"\nCMD-3003,3,"$4,800"\n'
  )

  // THEN: a point elsewhere in each column says so, and no row is left out
  await expectCount(page, 'added', 3)
  await importChecked(page)
  await expect(importDialog(page).getByRole('button', { name: 'Done' })).toBeVisible()
  expect(await numbers()).toEqual([
    ['CMD-3001', 1250, 1250.5, null, null],
    ['CMD-3002', 2.5, 1250, null, null],
    ['CMD-3003', 3, 4800, null, null],
  ])

  // GIVEN: a column where nothing says what the comma is
  await executeQuery('DELETE FROM orders')
  await checkOrders(page, 'Reference;Weight\nCMD-4001;1,250\nCMD-4002;12\n')

  // THEN: it is not guessed, and the reader is told why
  await expectCount(page, 'added', 1)
  await expectCount(page, 'failed', 1)
  await expect(outcomeOf(page, 'failed')).toContainText('1,250')
  await expect(outcomeOf(page, 'failed')).toContainText(TWO_WAYS)
}

/** A day or a month as a spreadsheet writes it, in two digits. */
const two = (value: number): string => String(value).padStart(2, '0')

const expectDaysReadAsTheColumnWritesThem = async (scene: ContactsScene): Promise<void> => {
  const { page, executeQuery } = scene
  // GIVEN: 130 orders of a French spreadsheet, whose days could be read either
  // way round for as long as one call carries, and only the last ones settle it
  await executeQuery('DELETE FROM orders')
  const days = Array.from({ length: 130 }, (_, index) => ({
    reference: `CMD-${5001 + index}`,
    day: index < 120 ? (index % 12) + 1 : 13 + (index % 12),
    month: Math.floor(index / 12) + 1 > 12 ? 12 : Math.floor(index / 12) + 1,
  }))
  await checkOrders(
    page,
    [
      'Reference;Ordered;Collected',
      ...days.map(
        ({ reference, day, month }) =>
          `${reference};${two(day)}/${two(month)}/2026;${two(day)}/${two(month)}/2026 14:30`
      ),
    ].join('\r\n')
  )

  // THEN: the check foresees them all
  await expectCount(page, 'added', 130)
  await expect(outcomeOf(page, 'failed')).toHaveCount(0)

  // WHEN: Camille imports it
  await importChecked(page)
  await expect(importDialog(page).getByRole('button', { name: 'Done' })).toBeVisible({
    timeout: 20_000,
  })

  // THEN: every day and every moment is the one she reads, in the first call as in the last
  const { rows } = await executeQuery(
    'SELECT reference, CAST(ordered AS text) AS ordered, collected FROM orders ORDER BY reference'
  )
  expect(
    rows.map(({ reference, ordered, collected }: Record<string, unknown>) => [
      reference,
      ordered,
      new Date(String(collected)).toISOString().slice(0, 16),
    ])
  ).toEqual(
    days.map(({ reference, day, month }) => [
      reference,
      `2026-${two(month)}-${two(day)}`,
      `2026-${two(month)}-${two(day)}T14:30`,
    ])
  )

  // GIVEN: two days that nothing settles
  await executeQuery('DELETE FROM orders')
  await checkOrders(page, 'Reference;Ordered\nCMD-6001;03/04/2026\nCMD-6002;05/06/2026\n')

  // THEN: neither is guessed, and the reader is told why
  await expectCount(page, 'failed', 2)
  await expect(outcomeOf(page, 'failed')).toContainText('03/04/2026')
  await expect(outcomeOf(page, 'failed')).toContainText(TWO_WAYS)
}

/**
 * The workshop's contacts, each with a job rate everybody reads and only an
 * admin sets. Its heading shares a word with the Job field beside it.
 */
const contactsWithARateOnlyAdminsSet = {
  ...contactsImportApp,
  name: 'workshop-contacts-rates-import',
  tables: contactsImportApp.tables.map((table) => ({
    ...table,
    fields: [
      ...table.fields,
      { id: 6, name: 'job_rate', type: 'integer' as const, label: 'Job rate' },
    ],
    permissions: {
      read: 'authenticated' as const,
      create: 'authenticated' as const,
      fields: [{ field: 'job_rate', read: 'authenticated' as const, write: ['admin'] }],
    },
  })),
}

/** The fields the list of a CSV column offers, by name. */
const fieldsOfferedFor = (page: Page, column: string): Promise<readonly string[]> =>
  fieldOf(page, column)
    .locator('option')
    .evaluateAll((options) =>
      options.map((option) => (option as HTMLOptionElement).value).filter((value) => value !== '')
    )

/**
 * A column for a field the reader may read and not change is offered in no list and stays on Skip,
 * so that the check and the import agree on which rows are added.
 */
const expectFieldSheMayNotChangeNotOffered = async ({
  page,
  startServerWithSchema,
  createAuthenticatedAdmin,
  createAuthenticatedMember,
  executeQuery,
}: Pick<
  ServerFixtures,
  | 'startServerWithSchema'
  | 'createAuthenticatedAdmin'
  | 'createAuthenticatedMember'
  | 'executeQuery'
> & { readonly page: Page }): Promise<void> => {
  // GIVEN: a list of two contacts that gives each one's rate
  await startServerWithSchema(contactsWithARateOnlyAdminsSet)
  const file =
    'Name,Email,Job rate\nClaire Fontaine,claire@moreau.example,45\nHugo Petit,hugo@durand.example,38'
  const openOnColumns = async (): Promise<void> => {
    await page.goto('/contacts')
    await openImportButton(page).click()
    await chooseCsv(page, file)
    await goNext(page)
  }

  // WHEN: an admin, who sets the rates, reaches the columns
  await createAuthenticatedAdmin({ email: 'camille@workshop.example' })
  await openOnColumns()

  // THEN: the rate goes to its field
  await expect(fieldOf(page, 'Job rate')).toHaveValue('job_rate')

  // WHEN: a member, who only reads them, brings in the same file
  await createAuthenticatedMember({ email: 'nora@workshop.example' })
  await openOnColumns()

  // THEN: the columns she may fill go to their fields, and the rate stays on
  // Skip, not guessed into the Job field for the word they share
  await expect(fieldOf(page, 'Name')).toHaveValue('name')
  await expect(fieldOf(page, 'Email')).toHaveValue('email')
  await expect(fieldOf(page, 'Job rate')).toHaveValue(SKIPPED)

  // AND: no list offers her the rate
  expect((await fieldsOfferedFor(page, 'Job rate')).toSorted()).toEqual([
    'email',
    'job',
    'name',
    'notes',
    'phone',
  ])

  // WHEN: she imports the file as the dialog proposes
  await goNext(page)
  await expectCount(page, 'added', 2)
  await importChecked(page)
  await expect(importDialog(page).getByRole('button', { name: 'Done' })).toBeVisible()

  // THEN: both contacts are in, as the check announced, with no rate and no job
  await expect(outcomeOf(page, 'failed')).toHaveCount(0)
  const { rows } = await executeQuery(
    'SELECT name, email, job, job_rate FROM contacts ORDER BY name'
  )
  expect(rows).toEqual([
    { name: 'Claire Fontaine', email: 'claire@moreau.example', job: null, job_rate: null },
    { name: 'Hugo Petit', email: 'hugo@durand.example', job: null, job_rate: null },
  ])
}

test.describe('US-PAGES-DATA-COMPONENTS-CSV-IMPORT-EXPORT-001: Import Workflow', () => {
  // ============================================================================
  // Sub-feature: Import CSV Records (APP-CSV-IMPORT-001..008)
  // ============================================================================

  test(
    'APP-CSV-IMPORT-001: should open import wizard dialog with file upload dropzone',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, createAuthenticatedUser }) => {
      // GIVEN: A table page
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            name: 'contacts',
            fields: [
              { name: 'name', type: 'single-line-text' },
              { name: 'email', type: 'single-line-text' },
            ],
          },
        ],
        pages: [
          {
            name: 'contacts-list',
            path: '/contacts',
            meta: { lang: 'en-US', title: 'Contacts', description: 'Contacts list' },
            components: [
              {
                type: 'button',
                content: 'Import',
                action: { action: 'openImport', table: 'contacts' },
              },
              {
                type: 'table',
                props: { id: 'contacts-table' },
                dataSource: { table: 'contacts', mode: 'list' },
              },
            ],
          },
        ],
      })

      await createAuthenticatedUser({ email: 'user@test.example', password: 'Pass1234!' })

      // WHEN: The user clicks "Import" in the toolbar
      await page.goto('/contacts')
      await page.getByRole('button', { name: /import/i }).click()

      // THEN: An import wizard dialog opens with a file upload dropzone
      await expect(page.getByRole('dialog', { name: /import/i })).toBeVisible()
      await expect(page.getByText(/upload.*csv|drop.*csv|drag.*csv/i)).toBeVisible()
    }
  )

  test(
    'APP-CSV-IMPORT-002: should show preview of first 10 rows with detected columns after CSV upload',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, createAuthenticatedUser }) => {
      // GIVEN: A CSV file uploaded to the import wizard
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            name: 'contacts',
            fields: [
              { name: 'name', type: 'single-line-text' },
              { name: 'email', type: 'single-line-text' },
              { name: 'phone', type: 'single-line-text' },
            ],
          },
        ],
        pages: [
          {
            name: 'contacts-list',
            path: '/contacts',
            meta: { lang: 'en-US', title: 'Contacts', description: 'Contacts list' },
            components: [
              {
                type: 'button',
                content: 'Import',
                action: { action: 'openImport', table: 'contacts' },
              },
              {
                type: 'table',
                props: { id: 'contacts-table' },
                dataSource: { table: 'contacts', mode: 'list' },
              },
            ],
          },
        ],
      })

      await createAuthenticatedUser({ email: 'user@test.example', password: 'Pass1234!' })

      await page.goto('/contacts')
      await page.getByRole('button', { name: /import/i }).click()

      // WHEN: The wizard parses the uploaded CSV
      const csvContent =
        'name,email,phone\nAlice Martin,alice@acme.example,555-0101\nBob Wilson,bob@globex.example,555-0102\nClara Lee,clara@initech.example,555-0103\nDave Brown,dave@wayne.example,555-0104\nEve Davis,eve@stark.example,555-0105'
      const fileChooserPromise = page.waitForEvent('filechooser')
      await page.getByText(/upload.*csv|browse/i).click()
      const fileChooser = await fileChooserPromise
      await fileChooser.setFiles({
        name: 'contacts.csv',
        mimeType: 'text/csv',
        buffer: Buffer.from(csvContent),
      })

      // THEN: A preview shows the first rows with detected columns
      // (within the dialog: the grid of contacts beside it names the same columns)
      const preview = page.getByRole('dialog')
      await expect(preview.getByText('name')).toBeVisible()
      await expect(preview.getByText('email')).toBeVisible()
      await expect(preview.getByText('phone')).toBeVisible()
      await expect(preview.getByText('Alice Martin')).toBeVisible()
      await expect(preview.getByText('Bob Wilson')).toBeVisible()
    }
  )

  test(
    'APP-CSV-IMPORT-003: should auto-map CSV columns to table fields by header name match',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, createAuthenticatedUser }) => {
      // GIVEN: A parsed CSV with matching header names
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            name: 'contacts',
            fields: [
              { name: 'name', type: 'single-line-text' },
              { name: 'email', type: 'single-line-text' },
            ],
          },
        ],
        pages: [
          {
            name: 'contacts-list',
            path: '/contacts',
            meta: { lang: 'en-US', title: 'Contacts', description: 'Contacts list' },
            components: [
              {
                type: 'button',
                content: 'Import',
                action: { action: 'openImport', table: 'contacts' },
              },
              {
                type: 'table',
                props: { id: 'contacts-table' },
                dataSource: { table: 'contacts', mode: 'list' },
              },
            ],
          },
        ],
      })

      await createAuthenticatedUser({ email: 'user@test.example', password: 'Pass1234!' })

      await page.goto('/contacts')
      await page.getByRole('button', { name: /import/i }).click()

      const csvContent =
        'name,email\nAlice Martin,alice@acme.example\nBob Wilson,bob@globex.example'
      const fileChooserPromise = page.waitForEvent('filechooser')
      await page.getByText(/upload.*csv|browse/i).click()
      const fileChooser = await fileChooserPromise
      await fileChooser.setFiles({
        name: 'contacts.csv',
        mimeType: 'text/csv',
        buffer: Buffer.from(csvContent),
      })

      // WHEN: The mapping step renders
      await page.getByRole('button', { name: /^(next|continue)$/i }).click()

      // THEN: Each CSV column is auto-mapped to a table field by header name match
      await expect(fieldOf(page, 'name')).toHaveValue('name')
      await expect(fieldOf(page, 'email')).toHaveValue('email')
    }
  )

  test(
    'APP-CSV-IMPORT-004: should allow manual mapping or skipping of unmapped columns',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, createAuthenticatedUser }) => {
      // GIVEN: Unmapped CSV columns
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            name: 'contacts',
            fields: [
              { name: 'name', type: 'single-line-text' },
              { name: 'email', type: 'single-line-text' },
            ],
          },
        ],
        pages: [
          {
            name: 'contacts-list',
            path: '/contacts',
            meta: { lang: 'en-US', title: 'Contacts', description: 'Contacts list' },
            components: [
              {
                type: 'button',
                content: 'Import',
                action: { action: 'openImport', table: 'contacts' },
              },
              {
                type: 'table',
                props: { id: 'contacts-table' },
                dataSource: { table: 'contacts', mode: 'list' },
              },
            ],
          },
        ],
      })

      await createAuthenticatedUser({ email: 'user@test.example', password: 'Pass1234!' })

      await page.goto('/contacts')
      await page.getByRole('button', { name: /import/i }).click()

      // CSV has an extra column "phone" that doesn't exist in the table
      const csvContent =
        'name,email,phone\nAlice Martin,alice@acme.example,555-0101\nBob Wilson,bob@globex.example,555-0102'
      const fileChooserPromise = page.waitForEvent('filechooser')
      await page.getByText(/upload.*csv|browse/i).click()
      const fileChooser = await fileChooserPromise
      await fileChooser.setFiles({
        name: 'contacts.csv',
        mimeType: 'text/csv',
        buffer: Buffer.from(csvContent),
      })

      await page.getByRole('button', { name: /^(next|continue)$/i }).click()

      // WHEN: The user reviews the mapping
      // THEN: The column no field matches is skipped, and she can give it a field
      const phoneMapping = fieldOf(page, 'phone')
      await expect(phoneMapping).toHaveValue(SKIPPED)
      await phoneMapping.selectOption('email')
      await expect(phoneMapping).toHaveValue('email')

      // AND: she can skip a column the wizard mapped
      await fieldOf(page, 'email').selectOption(SKIPPED)
      await expect(fieldOf(page, 'email')).toHaveValue(SKIPPED)
    }
  )

  test(
    'APP-CSV-IMPORT-005: should create records via batch API when user clicks Import',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, createAuthenticatedUser, executeQuery }) => {
      // GIVEN: A valid mapping in the import wizard
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            name: 'contacts',
            fields: [
              { name: 'name', type: 'single-line-text' },
              { name: 'email', type: 'single-line-text' },
            ],
          },
        ],
        pages: [
          {
            name: 'contacts-list',
            path: '/contacts',
            meta: { lang: 'en-US', title: 'Contacts', description: 'Contacts list' },
            components: [
              {
                type: 'button',
                content: 'Import',
                action: { action: 'openImport', table: 'contacts' },
              },
              {
                type: 'table',
                props: { id: 'contacts-table' },
                dataSource: { table: 'contacts', mode: 'list' },
              },
            ],
          },
        ],
      })

      await createAuthenticatedUser({ email: 'user@test.example', password: 'Pass1234!' })

      await page.goto('/contacts')
      await page.getByRole('button', { name: /import/i }).click()

      const csvContent =
        'name,email\nAlice Martin,alice@acme.example\nBob Wilson,bob@globex.example'
      const fileChooserPromise = page.waitForEvent('filechooser')
      await page.getByText(/upload.*csv|browse/i).click()
      const fileChooser = await fileChooserPromise
      await fileChooser.setFiles({
        name: 'contacts.csv',
        mimeType: 'text/csv',
        buffer: Buffer.from(csvContent),
      })

      await page.getByRole('button', { name: /^(next|continue)$/i }).click()

      // WHEN: The user clicks "Import"
      await importUnchecked(page)

      // THEN: Records are created via the batch API
      await expect(page.getByText(/2.*records.*imported|imported.*2/i)).toBeVisible()

      const result = await executeQuery('SELECT count(*) as cnt FROM contacts')
      expect(Number(result.rows[0].cnt)).toBe(2)
    }
  )

  test(
    'APP-CSV-IMPORT-006: should show progress bar during import',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, createAuthenticatedUser }) => {
      // GIVEN: Import in progress with multiple records
      // WHEN: Records are being created
      // THEN: A progress bar shows completion percentage
      await runCsvImport006({ page, startServerWithSchema, createAuthenticatedUser })
      // The workflow ends with the import wizard still on screen.
      await expect(page.getByRole('dialog')).toBeVisible()
    }
  )

  test(
    'APP-CSV-IMPORT-019: should say how many rows of how many are done while an import runs, and ask the server nothing more',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, createAuthenticatedUser }) => {
      // GIVEN: a file of 1,250 rows, on a page in English, then on one in French
      // WHEN: it is imported and the server answers part after part
      // THEN: the count and the bar move with the answers and nothing else is asked, as expectRunningImportCounted asserts
      await expectRunningImportCounted({ page, startServerWithSchema, createAuthenticatedUser })
    }
  )

  test(
    'APP-CSV-IMPORT-007: should count the records imported in the result when the wizard completes',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, createAuthenticatedUser }) => {
      // GIVEN: A successful import
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            name: 'contacts',
            fields: [
              { name: 'name', type: 'single-line-text' },
              { name: 'email', type: 'single-line-text' },
            ],
          },
        ],
        pages: [
          {
            name: 'contacts-list',
            path: '/contacts',
            meta: { lang: 'en-US', title: 'Contacts', description: 'Contacts list' },
            components: [
              {
                type: 'button',
                content: 'Import',
                action: { action: 'openImport', table: 'contacts' },
              },
              {
                type: 'table',
                props: { id: 'contacts-table' },
                dataSource: { table: 'contacts', mode: 'list' },
              },
            ],
          },
        ],
      })

      await createAuthenticatedUser({ email: 'user@test.example', password: 'Pass1234!' })

      const csvContent =
        'name,email\nAlice Martin,alice@acme.example\nBob Wilson,bob@globex.example\nClara Lee,clara@initech.example'

      await page.goto('/contacts')
      await page.getByRole('button', { name: /import/i }).click()

      const fileChooserPromise = page.waitForEvent('filechooser')
      await page.getByText(/upload.*csv|browse/i).click()
      const fileChooser = await fileChooserPromise
      await fileChooser.setFiles({
        name: 'contacts.csv',
        mimeType: 'text/csv',
        buffer: Buffer.from(csvContent),
      })

      await page.getByRole('button', { name: /^(next|continue)$/i }).click()

      // WHEN: The wizard completes
      await importUnchecked(page)

      // THEN: A summary counts the imported records (its exact wording is
      // APP-CSV-IMPORT-009's)
      await expect(page.getByText(/3 records imported/i)).toBeVisible()
    }
  )

  test(
    'APP-CSV-IMPORT-008: should show error when CSV has headers but no data rows',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, createAuthenticatedUser }) => {
      // GIVEN: A CSV with headers but no data rows
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            name: 'contacts',
            fields: [
              { name: 'name', type: 'single-line-text' },
              { name: 'email', type: 'single-line-text' },
            ],
          },
        ],
        pages: [
          {
            name: 'contacts-list',
            path: '/contacts',
            meta: { lang: 'en-US', title: 'Contacts', description: 'Contacts list' },
            components: [
              {
                type: 'button',
                content: 'Import',
                action: { action: 'openImport', table: 'contacts' },
              },
              {
                type: 'table',
                props: { id: 'contacts-table' },
                dataSource: { table: 'contacts', mode: 'list' },
              },
            ],
          },
        ],
      })

      await createAuthenticatedUser({ email: 'user@test.example', password: 'Pass1234!' })

      await page.goto('/contacts')
      await page.getByRole('button', { name: /import/i }).click()

      const csvContent = 'name,email'
      const fileChooserPromise = page.waitForEvent('filechooser')
      await page.getByText(/upload.*csv|browse/i).click()
      const fileChooser = await fileChooserPromise
      await fileChooser.setFiles({
        name: 'empty.csv',
        mimeType: 'text/csv',
        buffer: Buffer.from(csvContent),
      })

      // WHEN: The import wizard processes it
      // THEN: It shows "No data rows found"
      await expect(page.getByText(/no data rows found/i)).toBeVisible()
    }
  )

  test(
    'APP-CSV-IMPORT-009: should confirm an import on an English page with the plain line "N records imported", without "successfully"',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, createAuthenticatedUser }) => {
      // GIVEN: an English contacts page whose grid takes a CSV import
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            name: 'contacts',
            fields: [
              { name: 'name', type: 'single-line-text' },
              { name: 'email', type: 'single-line-text' },
            ],
          },
        ],
        pages: [
          {
            name: 'contacts-list',
            path: '/contacts',
            meta: { lang: 'en-US', title: 'Contacts', description: 'Contacts list' },
            components: [
              {
                type: 'button',
                content: 'Import',
                action: { action: 'openImport', table: 'contacts' },
              },
              {
                type: 'table',
                props: { id: 'contacts-table' },
                dataSource: { table: 'contacts', mode: 'list' },
              },
            ],
          },
        ],
      })
      await createAuthenticatedUser({ email: 'user@test.example', password: 'Pass1234!' })

      // WHEN: two contacts are imported from a file
      await page.goto('/contacts')
      await page.getByRole('button', { name: /import/i }).click()
      const fileChooserPromise = page.waitForEvent('filechooser')
      await page.getByText(/upload.*csv|browse/i).click()
      await (
        await fileChooserPromise
      ).setFiles({
        name: 'contacts.csv',
        mimeType: 'text/csv',
        buffer: Buffer.from(
          'name,email\nAlice Martin,alice@acme.example\nBob Wilson,bob@globex.example'
        ),
      })
      await page.getByRole('button', { name: /^(next|continue)$/i }).click()
      await importUnchecked(page)

      // THEN: the result line is the plain confirmation the French page reads
      // as « 2 enregistrements importés »
      const dialog = page.getByRole('dialog')
      await expect(dialog.getByText('2 records imported', { exact: true })).toBeVisible()
      await expect(dialog).not.toContainText('successfully')
    }
  )

  // ============================================================================
  // Sub-feature: Import Field Mapping (APP-CSV-MAPPING-001..004)
  // ============================================================================

  test(
    'APP-CSV-MAPPING-001: should auto-map CSV headers to table fields via fuzzy matching',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, createAuthenticatedUser }) => {
      // GIVEN: A CSV with header "Email Address" and a table with field "email"
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            name: 'contacts',
            fields: [
              { name: 'name', type: 'single-line-text' },
              { name: 'email', type: 'single-line-text' },
              { name: 'company', type: 'single-line-text' },
            ],
          },
        ],
        pages: [
          {
            name: 'contacts-list',
            path: '/contacts',
            meta: { lang: 'en-US', title: 'Contacts', description: 'Contacts list' },
            components: [
              {
                type: 'button',
                content: 'Import',
                action: { action: 'openImport', table: 'contacts' },
              },
              {
                type: 'table',
                props: { id: 'contacts-table' },
                dataSource: { table: 'contacts', mode: 'list' },
              },
            ],
          },
        ],
      })

      await createAuthenticatedUser({ email: 'user@test.example', password: 'Pass1234!' })

      await page.goto('/contacts')
      await page.getByRole('button', { name: /import/i }).click()

      // CSV headers differ from field names but are similar
      const csvContent =
        'Full Name,Email Address,Company Name\nAlice Martin,alice@acme.example,Acme Corp\nBob Wilson,bob@globex.example,Globex Inc'
      const fileChooserPromise = page.waitForEvent('filechooser')
      await page.getByText(/upload.*csv|browse/i).click()
      const fileChooser = await fileChooserPromise
      await fileChooser.setFiles({
        name: 'contacts.csv',
        mimeType: 'text/csv',
        buffer: Buffer.from(csvContent),
      })

      await page.getByRole('button', { name: /^(next|continue)$/i }).click()

      // WHEN: The wizard auto-maps via fuzzy matching
      // THEN: "Email Address" is mapped to "email" field
      await expect(fieldOf(page, 'Email Address')).toHaveValue('email')
      await expect(fieldOf(page, 'Full Name')).toHaveValue('name')
    }
  )

  test(
    'APP-CSV-MAPPING-002: should leave a CSV column no field matches out of the import',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, createAuthenticatedUser }) => {
      // GIVEN: A CSV column that doesn't match any field
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            name: 'contacts',
            fields: [
              { name: 'name', type: 'single-line-text' },
              { name: 'email', type: 'single-line-text' },
            ],
          },
        ],
        pages: [
          {
            name: 'contacts-list',
            path: '/contacts',
            meta: { lang: 'en-US', title: 'Contacts', description: 'Contacts list' },
            components: [
              {
                type: 'button',
                content: 'Import',
                action: { action: 'openImport', table: 'contacts' },
              },
              {
                type: 'table',
                props: { id: 'contacts-table' },
                dataSource: { table: 'contacts', mode: 'list' },
              },
            ],
          },
        ],
      })

      await createAuthenticatedUser({ email: 'user@test.example', password: 'Pass1234!' })

      await page.goto('/contacts')
      await page.getByRole('button', { name: /import/i }).click()

      // CSV has "Twitter Handle" which doesn't match any table field
      const csvContent =
        'name,email,Twitter Handle\nAlice Martin,alice@acme.example,@alice_m\nBob Wilson,bob@globex.example,@bob_w'
      const fileChooserPromise = page.waitForEvent('filechooser')
      await page.getByText(/upload.*csv|browse/i).click()
      const fileChooser = await fileChooserPromise
      await fileChooser.setFiles({
        name: 'contacts.csv',
        mimeType: 'text/csv',
        buffer: Buffer.from(csvContent),
      })

      await page.getByRole('button', { name: /^(next|continue)$/i }).click()

      // WHEN: The mapping step renders
      // THEN: The matched columns have their field, and the unmatched one is skipped
      await expect(fieldOf(page, 'name')).toHaveValue('name')
      await expect(fieldOf(page, 'Twitter Handle')).toHaveValue(SKIPPED)
    }
  )

  test(
    'APP-CSV-MAPPING-003: should warn when required table field has no CSV column mapped',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, createAuthenticatedUser }) => {
      // GIVEN: A required table field with no CSV column mapped
      // WHEN: The mapping validates
      // THEN: A warning shows about the unmapped required field
      await runCsvMapping003({ page, startServerWithSchema, createAuthenticatedUser })
      // The workflow ends with the wizard still holding the deficient upload.
      await expect(page.getByRole('dialog')).toBeVisible()
    }
  )

  test(
    'APP-CSV-MAPPING-004: should show sample values tooltip when hovering mapped pair',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, createAuthenticatedUser }) => {
      // GIVEN: A mapping preview with mapped columns
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            name: 'contacts',
            fields: [
              { name: 'name', type: 'single-line-text' },
              { name: 'email', type: 'single-line-text' },
            ],
          },
        ],
        pages: [
          {
            name: 'contacts-list',
            path: '/contacts',
            meta: { lang: 'en-US', title: 'Contacts', description: 'Contacts list' },
            components: [
              {
                type: 'button',
                content: 'Import',
                action: { action: 'openImport', table: 'contacts' },
              },
              {
                type: 'table',
                props: { id: 'contacts-table' },
                dataSource: { table: 'contacts', mode: 'list' },
              },
            ],
          },
        ],
      })

      await createAuthenticatedUser({ email: 'user@test.example', password: 'Pass1234!' })

      await page.goto('/contacts')
      await page.getByRole('button', { name: /import/i }).click()

      const csvContent =
        'name,email\nAlice Martin,alice@acme.example\nBob Wilson,bob@globex.example\nClara Lee,clara@initech.example'
      const fileChooserPromise = page.waitForEvent('filechooser')
      await page.getByText(/upload.*csv|browse/i).click()
      const fileChooser = await fileChooserPromise
      await fileChooser.setFiles({
        name: 'contacts.csv',
        mimeType: 'text/csv',
        buffer: Buffer.from(csvContent),
      })

      await page.getByRole('button', { name: /^(next|continue)$/i }).click()

      // WHEN: The user hovers over a mapped pair
      await page.locator('[data-column="email"]').hover()

      // THEN: A tooltip shows sample values from the CSV for that column
      await expect(page.getByText('alice@acme.example')).toBeVisible()
      await expect(page.getByText('bob@globex.example')).toBeVisible()
    }
  )

  // ============================================================================
  // Sub-feature: Import Duplicate Handling (APP-CSV-DUPLICATES-001..004)
  // ============================================================================

  test(
    'APP-CSV-DUPLICATES-001: should let the reader choose on the check step what becomes of a row already in the app, and say what each choice costs',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, createAuthenticatedUser }) => {
      // GIVEN: The import wizard at the duplicate handling step
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            name: 'contacts',
            fields: [
              { name: 'name', type: 'single-line-text' },
              { name: 'email', type: 'single-line-text' },
              { name: 'company', type: 'single-line-text' },
            ],
          },
        ],
        pages: [
          {
            name: 'contacts-list',
            path: '/contacts',
            meta: { lang: 'en-US', title: 'Contacts', description: 'Contacts list' },
            components: [
              {
                type: 'button',
                content: 'Import',
                action: { action: 'openImport', table: 'contacts' },
              },
              {
                type: 'table',
                props: { id: 'contacts-table' },
                dataSource: { table: 'contacts', mode: 'list' },
              },
            ],
          },
        ],
      })

      await createAuthenticatedUser({ email: 'user@test.example', password: 'Pass1234!' })

      await page.goto('/contacts')
      await page.getByRole('button', { name: /import/i }).click()

      const csvContent =
        'name,email,company\nAlice Martin,alice@acme.example,Acme Corp\nBob Wilson,bob@globex.example,Globex Inc'
      const fileChooserPromise = page.waitForEvent('filechooser')
      await page.getByText(/upload.*csv|browse/i).click()
      const fileChooser = await fileChooserPromise
      await fileChooser.setFiles({
        name: 'contacts.csv',
        mimeType: 'text/csv',
        buffer: Buffer.from(csvContent),
      })

      await page.getByRole('button', { name: /^(next|continue)$/i }).click() // preview
      await expectColumnsStep(page)
      await page.getByRole('button', { name: /^(next|continue)$/i }).click() // mapping

      // WHEN: The user reaches the "Duplicate handling" step
      // THEN: Three choices say what becomes of a row already in the app, and what each costs
      await expectThreeChoices(page)
    }
  )

  test(
    'APP-CSV-DUPLICATES-002: should leave what the app has when a row is already there and the reader keeps it',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, createAuthenticatedUser, executeQuery }) => {
      // GIVEN: a contact the file gives another name for the same email
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            name: 'contacts',
            fields: [
              { name: 'name', type: 'single-line-text' },
              { name: 'email', type: 'single-line-text' },
            ],
          },
        ],
        pages: [
          {
            name: 'contacts-list',
            path: '/contacts',
            meta: { lang: 'en-US', title: 'Contacts', description: 'Contacts list' },
            components: [
              {
                type: 'button',
                content: 'Import',
                action: { action: 'openImport', table: 'contacts' },
              },
              {
                type: 'table',
                props: { id: 'contacts-table' },
                dataSource: { table: 'contacts', mode: 'list' },
              },
            ],
          },
        ],
      })

      await createAuthenticatedUser({ email: 'user@test.example', password: 'Pass1234!' })

      // Pre-existing record
      await executeQuery([
        "INSERT INTO contacts (name, email) VALUES ('Alice Martin', 'alice@acme.example')",
      ])

      // CSV contains a row with existing email and a new row
      const csvContent =
        'name,email\nAlice Updated,alice@acme.example\nBob Wilson,bob@globex.example\nClara Lee,clara@initech.example'

      await page.goto('/contacts')
      await page.getByRole('button', { name: /import/i }).click()

      const fileChooserPromise = page.waitForEvent('filechooser')
      await page.getByText(/upload.*csv|browse/i).click()
      const fileChooser = await fileChooserPromise
      await fileChooser.setFiles({
        name: 'contacts.csv',
        mimeType: 'text/csv',
        buffer: Buffer.from(csvContent),
      })

      await page.getByRole('button', { name: /^(next|continue)$/i }).click() // preview
      await expectColumnsStep(page)
      await page.getByRole('button', { name: /^(next|continue)$/i }).click() // mapping

      // WHEN: She keeps what the app has, a contact being recognised by its email
      await choiceOf(page, 'skip').check()
      await recognisingField(page).selectOption('email')
      await importChecked(page)

      // THEN: The row already there is counted as kept, the two others as added
      await expectCount(page, 'kept', 1)
      await expectCount(page, 'added', 2)

      // Original record should not be updated
      const result = await executeQuery(
        "SELECT name FROM contacts WHERE email = 'alice@acme.example'"
      )
      expect(result.rows[0].name).toBe('Alice Martin') // Not "Alice Updated"
    }
  )

  test(
    'APP-CSV-DUPLICATES-003: should replace what the app has when the reader uses what the file has',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, createAuthenticatedUser, executeQuery }) => {
      // GIVEN: a contact the file gives a new name and company for the same email
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            name: 'contacts',
            fields: [
              { name: 'name', type: 'single-line-text' },
              { name: 'email', type: 'single-line-text' },
              { name: 'company', type: 'single-line-text' },
            ],
          },
        ],
        pages: [
          {
            name: 'contacts-list',
            path: '/contacts',
            meta: { lang: 'en-US', title: 'Contacts', description: 'Contacts list' },
            components: [
              {
                type: 'button',
                content: 'Import',
                action: { action: 'openImport', table: 'contacts' },
              },
              {
                type: 'table',
                props: { id: 'contacts-table' },
                dataSource: { table: 'contacts', mode: 'list' },
              },
            ],
          },
        ],
      })

      await createAuthenticatedUser({ email: 'user@test.example', password: 'Pass1234!' })

      await executeQuery([
        "INSERT INTO contacts (name, email, company) VALUES ('Alice Martin', 'alice@acme.example', 'Old Company')",
      ])

      // CSV has updated data for existing email and a new contact
      const csvContent =
        'name,email,company\nAlice Updated,alice@acme.example,Acme Corp\nBob Wilson,bob@globex.example,Globex Inc'

      await page.goto('/contacts')
      await page.getByRole('button', { name: /import/i }).click()

      const fileChooserPromise = page.waitForEvent('filechooser')
      await page.getByText(/upload.*csv|browse/i).click()
      const fileChooser = await fileChooserPromise
      await fileChooser.setFiles({
        name: 'contacts.csv',
        mimeType: 'text/csv',
        buffer: Buffer.from(csvContent),
      })

      await page.getByRole('button', { name: /^(next|continue)$/i }).click()
      await expectColumnsStep(page)
      await page.getByRole('button', { name: /^(next|continue)$/i }).click()

      // WHEN: She uses what the file has
      await choiceOf(page, 'overwrite').check()
      await recognisingField(page).selectOption('email')
      await importChecked(page)

      // THEN: The existing record is updated via the upsert API
      await expectCount(page, 'updated', 1)
      await expectCount(page, 'added', 1)

      const result = await executeQuery(
        "SELECT name, company FROM contacts WHERE email = 'alice@acme.example'"
      )
      expect(result.rows[0].name).toBe('Alice Updated')
      expect(result.rows[0].company).toBe('Acme Corp')
    }
  )

  test(
    'APP-CSV-DUPLICATES-004: should count the rows added, replaced and not imported apart',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, createAuthenticatedUser, executeQuery }) => {
      // GIVEN: A mix of new, duplicate, and invalid records
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            name: 'contacts',
            fields: [
              { name: 'name', type: 'single-line-text', required: true },
              { name: 'email', type: 'single-line-text', required: true },
            ],
          },
        ],
        pages: [
          {
            name: 'contacts-list',
            path: '/contacts',
            meta: { lang: 'en-US', title: 'Contacts', description: 'Contacts list' },
            components: [
              {
                type: 'button',
                content: 'Import',
                action: { action: 'openImport', table: 'contacts' },
              },
              {
                type: 'table',
                props: { id: 'contacts-table' },
                dataSource: { table: 'contacts', mode: 'list' },
              },
            ],
          },
        ],
      })

      await createAuthenticatedUser({ email: 'user@test.example', password: 'Pass1234!' })

      await executeQuery([
        "INSERT INTO contacts (name, email) VALUES ('Alice Martin', 'alice@acme.example')",
      ])

      // CSV: 1 existing (overwrite), 1 new, 1 invalid (missing required email)
      const csvContent =
        'name,email\nAlice Updated,alice@acme.example\nBob Wilson,bob@globex.example\nMissing Email,'

      await page.goto('/contacts')
      await page.getByRole('button', { name: /import/i }).click()

      const fileChooserPromise = page.waitForEvent('filechooser')
      await page.getByText(/upload.*csv|browse/i).click()
      const fileChooser = await fileChooserPromise
      await fileChooser.setFiles({
        name: 'contacts.csv',
        mimeType: 'text/csv',
        buffer: Buffer.from(csvContent),
      })

      await page.getByRole('button', { name: /^(next|continue)$/i }).click()
      await expectColumnsStep(page)
      await page.getByRole('button', { name: /^(next|continue)$/i }).click()

      await choiceOf(page, 'overwrite').check()
      await recognisingField(page).selectOption('email')

      // WHEN: The import summary renders
      await importChecked(page)

      // THEN: The row added, the one replaced and the one not imported are counted apart
      await expectCount(page, 'added', 1)
      await expectCount(page, 'updated', 1)
      await expectCount(page, 'failed', 1)
    }
  )

  // ============================================================================
  // Sub-feature: Import Error Handling (APP-CSV-ERRORS-001..004)
  // ============================================================================

  test(
    'APP-CSV-ERRORS-001: should show failed count and downloadable error report after import with invalid data',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, createAuthenticatedUser }) => {
      // GIVEN: A CSV with invalid data (missing required fields, wrong types)
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            name: 'employees',
            fields: [
              { name: 'name', type: 'single-line-text', required: true },
              { name: 'email', type: 'single-line-text', required: true },
              { name: 'age', type: 'number' },
            ],
          },
        ],
        pages: [
          {
            name: 'employees-list',
            path: '/employees',
            meta: { lang: 'en-US', title: 'Employees', description: 'Employees list' },
            components: [
              {
                type: 'button',
                content: 'Import',
                action: { action: 'openImport', table: 'employees' },
              },
              {
                type: 'table',
                props: { id: 'employees-table' },
                dataSource: { table: 'employees', mode: 'list' },
              },
            ],
          },
        ],
      })

      await createAuthenticatedUser({ email: 'user@test.example', password: 'Pass1234!' })

      // CSV with some invalid rows: missing name (required), non-numeric age
      const csvContent = [
        'name,email,age',
        'Alice Martin,alice@acme.example,28',
        ',bob@globex.example,32', // missing required name
        'Clara Lee,clara@initech.example,not-a-number', // invalid age
        'Dave Brown,dave@wayne.example,45',
        ',,,', // completely empty row
      ].join('\n')

      await page.goto('/employees')
      await page.getByRole('button', { name: /import/i }).click()

      const fileChooserPromise = page.waitForEvent('filechooser')
      await page.getByText(/upload.*csv|browse/i).click()
      const fileChooser = await fileChooserPromise
      await fileChooser.setFiles({
        name: 'employees.csv',
        mimeType: 'text/csv',
        buffer: Buffer.from(csvContent),
      })

      await page.getByRole('button', { name: /^(next|continue)$/i }).click()

      // WHEN: Import completes with validation errors
      await importUnchecked(page)

      // THEN: The rows not imported are counted, and their report can be downloaded
      await expect(outcomeOf(page, 'failed')).toBeVisible()
      await expect(reportLink(page)).toBeVisible()
    }
  )

  test(
    'APP-CSV-ERRORS-002: should list each row not imported in the report, with its data and the reason',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, createAuthenticatedUser }) => {
      // GIVEN: An import with validation errors that produces an error report
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            name: 'employees',
            fields: [
              { name: 'name', type: 'single-line-text', required: true },
              { name: 'email', type: 'single-line-text', required: true },
              { name: 'department', type: 'single-line-text' },
            ],
          },
        ],
        pages: [
          {
            name: 'employees-list',
            path: '/employees',
            meta: { lang: 'en-US', title: 'Employees', description: 'Employees list' },
            components: [
              {
                type: 'button',
                content: 'Import',
                action: { action: 'openImport', table: 'employees' },
              },
              {
                type: 'table',
                props: { id: 'employees-table' },
                dataSource: { table: 'employees', mode: 'list' },
              },
            ],
          },
        ],
      })

      await createAuthenticatedUser({ email: 'user@test.example', password: 'Pass1234!' })

      const csvContent = [
        'name,email,department',
        'Alice Martin,alice@acme.example,Engineering',
        ',bob@globex.example,Sales', // missing required name
        'Clara Lee,,Marketing', // missing required email
      ].join('\n')

      await page.goto('/employees')
      await page.getByRole('button', { name: /import/i }).click()

      const fileChooserPromise = page.waitForEvent('filechooser')
      await page.getByText(/upload.*csv|browse/i).click()
      const fileChooser = await fileChooserPromise
      await fileChooser.setFiles({
        name: 'employees.csv',
        mimeType: 'text/csv',
        buffer: Buffer.from(csvContent),
      })

      await page.getByRole('button', { name: /^(next|continue)$/i }).click()
      await importUnchecked(page)

      // WHEN: The user downloads the error report CSV
      const downloadPromise = page.waitForEvent('download')
      await reportLink(page).click()
      const download = await downloadPromise

      // THEN: each row that was not imported is there with its data and the
      // reason, and the row that was imported is not
      const content = await download.path().then((p) => readFile(p!, 'utf-8'))
      expect(content).toContain('bob@globex.example')
      expect(content).toContain('Clara Lee')
      expect(content).not.toContain('Alice Martin')
      expect(content).toMatch(/required|missing/i)
    }
  )

  test(
    'APP-CSV-ERRORS-003: should commit successful rows and report failures independently (no all-or-nothing)',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, createAuthenticatedUser, executeQuery }) => {
      // GIVEN: A CSV where 3 of 5 rows are valid
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            name: 'tasks',
            fields: [
              { name: 'title', type: 'single-line-text', required: true },
              { name: 'priority', type: 'single-line-text' },
            ],
          },
        ],
        pages: [
          {
            name: 'tasks-list',
            path: '/tasks',
            meta: { lang: 'en-US', title: 'Tasks', description: 'Tasks list' },
            components: [
              {
                type: 'button',
                content: 'Import',
                action: { action: 'openImport', table: 'tasks' },
              },
              {
                type: 'table',
                props: { id: 'tasks-table' },
                dataSource: { table: 'tasks', mode: 'list' },
              },
            ],
          },
        ],
      })

      await createAuthenticatedUser({ email: 'user@test.example', password: 'Pass1234!' })

      const csvContent = [
        'title,priority',
        'Fix login bug,high',
        ',medium', // missing required title
        'Design dashboard,low',
        ',critical', // missing required title
        'Write API docs,medium',
      ].join('\n')

      await page.goto('/tasks')
      await page.getByRole('button', { name: /import/i }).click()

      const fileChooserPromise = page.waitForEvent('filechooser')
      await page.getByText(/upload.*csv|browse/i).click()
      const fileChooser = await fileChooserPromise
      await fileChooser.setFiles({
        name: 'tasks.csv',
        mimeType: 'text/csv',
        buffer: Buffer.from(csvContent),
      })

      await page.getByRole('button', { name: /^(next|continue)$/i }).click()

      // WHEN: Import completes with partial failure
      await importUnchecked(page)

      // THEN: The 3 valid rows are committed and the 2 failures are reported
      await expectCount(page, 'added', 3)
      await expectCount(page, 'failed', 2)

      const result = await executeQuery('SELECT count(*) as cnt FROM tasks')
      expect(Number(result.rows[0].cnt)).toBe(3)
    }
  )

  test(
    'APP-CSV-ERRORS-005: should write every row the server accepts and count each row it refuses as failed, when the server refuses a chunk the wizard sent',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, createAuthenticatedUser, executeQuery }) => {
      // GIVEN: an orders page and a spreadsheet one of whose rows only the server refuses
      // WHEN: the spreadsheet is imported as mapped
      // THEN: the accepted rows are written and the refused one counted failed, as expectRefusedChunkWrittenRowByRow asserts
      await expectRefusedChunkWrittenRowByRow({
        page,
        startServerWithSchema,
        createAuthenticatedUser,
        executeQuery,
      })
    }
  )

  test(
    'APP-CSV-ERRORS-006: should count every row of a refused chunk as imported or failed when the write budget runs out while it is sent again, each unconfirmed row reported as not imported because the server was busy',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, createAuthenticatedUser, executeQuery }) => {
      // GIVEN: an instance allowing one record write a minute, and a spreadsheet one of whose rows the server refuses
      // WHEN: the spreadsheet is imported and the budget runs out during the retry
      // THEN: no row vanishes, as expectSpentBudgetLeavesNoRowUncounted asserts
      await expectSpentBudgetLeavesNoRowUncounted({
        page,
        startServerWithSchema,
        createAuthenticatedUser,
        executeQuery,
      })
    }
  )

  test(
    'APP-CSV-ERRORS-004: should import only previously failed rows when error CSV is re-uploaded',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, createAuthenticatedUser, executeQuery }) => {
      // GIVEN: Import errors that the user has fixed in the error CSV
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            name: 'contacts',
            fields: [
              { name: 'name', type: 'single-line-text', required: true },
              { name: 'email', type: 'single-line-text', required: true },
            ],
          },
        ],
        pages: [
          {
            name: 'contacts-list',
            path: '/contacts',
            meta: { lang: 'en-US', title: 'Contacts', description: 'Contacts list' },
            components: [
              {
                type: 'button',
                content: 'Import',
                action: { action: 'openImport', table: 'contacts' },
              },
              {
                type: 'table',
                props: { id: 'contacts-table' },
                dataSource: { table: 'contacts', mode: 'list' },
              },
            ],
          },
        ],
      })

      await createAuthenticatedUser({ email: 'user@test.example', password: 'Pass1234!' })

      // First import: some rows fail
      await executeQuery([
        "INSERT INTO contacts (name, email) VALUES ('Alice Martin', 'alice@acme.example')",
      ])

      // WHEN: The user fixes the error CSV and re-uploads (now with corrected data)
      const fixedCsvContent =
        'name,email\nBob Wilson,bob@globex.example\nClara Lee,clara@initech.example'

      await page.goto('/contacts')
      await page.getByRole('button', { name: /import/i }).click()

      const fileChooserPromise = page.waitForEvent('filechooser')
      await page.getByText(/upload.*csv|browse/i).click()
      const fileChooser = await fileChooserPromise
      await fileChooser.setFiles({
        name: 'contacts-fixed.csv',
        mimeType: 'text/csv',
        buffer: Buffer.from(fixedCsvContent),
      })

      await page.getByRole('button', { name: /^(next|continue)$/i }).click()
      await importUnchecked(page)

      // THEN: Only the previously failed rows are imported
      await expect(page.getByText(/2.*records.*imported/i)).toBeVisible()

      const result = await executeQuery('SELECT count(*) as cnt FROM contacts')
      expect(Number(result.rows[0].cnt)).toBe(3) // 1 existing + 2 new
    }
  )

  test(
    'APP-CSV-MAPPING-005: the import wizard shows its three steps — File, Columns, Check — and marks the one the reader is on',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, createAuthenticatedUser }) => {
      // GIVEN: A year of quotes dropped into the import wizard
      // WHEN: The reader moves on to the columns
      // THEN: The three steps are named and Columns is marked current
      await runCsvMapping005({ page, startServerWithSchema, createAuthenticatedUser })
      // The workflow ends on the quotes page it started from.
      await expect(page).toHaveURL(/\/quotes/)
    }
  )

  test(
    'APP-CSV-MAPPING-006: the column mapping is a table — each CSV column, its first row, the field it goes into and how that field reads it',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, createAuthenticatedUser }) => {
      // GIVEN: A year of quotes dropped into the import wizard
      // WHEN: The reader reaches the columns
      // THEN: The mapping is a table of column, first row, field and reading
      await runCsvMapping006({ page, startServerWithSchema, createAuthenticatedUser })
      // The workflow ends on the quotes page it started from.
      await expect(page).toHaveURL(/\/quotes/)
    }
  )

  test(
    'APP-CSV-MAPPING-007: a file separated by semicolons is read column by column, the wizard names the separator it found, and its rows are imported',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, createAuthenticatedUser }) => {
      // GIVEN: A semicolon-separated export dropped into the wizard
      // WHEN: The reader imports with the proposed mapping
      // THEN: Both quotes are stored with their own values
      await runCsvMapping007({ page, startServerWithSchema, createAuthenticatedUser })
      // The workflow ends on the quotes page it started from.
      await expect(page).toHaveURL(/\/quotes/)
    }
  )

  test(
    'APP-CSV-MAPPING-008: on a French page the import wizard reads in French — its steps, its mapping headings and its buttons',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, createAuthenticatedUser }) => {
      // GIVEN: The quotes page in French with a file dropped into the wizard
      // WHEN: The reader moves on to the columns
      // THEN: The steps, headings and buttons read in French
      await runCsvMapping008({ page, startServerWithSchema, createAuthenticatedUser })
      // The workflow ends on the quotes page it started from.
      await expect(page).toHaveURL(/\/quotes/)
    }
  )

  test(
    'APP-CSV-MAPPING-009: values of a choice column that are not among the field’s options are mapped to options before import, and the record stores the option chosen',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, createAuthenticatedUser }) => {
      // GIVEN: Quotes whose status was written in French in the spreadsheet
      // WHEN: The reader maps each unknown value to an option and imports
      // THEN: Every quote stores an option of the field
      await runCsvMapping009({ page, startServerWithSchema, createAuthenticatedUser })
      // The workflow ends on the quotes page it started from.
      await expect(page).toHaveURL(/\/quotes/)
    }
  )

  test(
    'APP-CSV-MAPPING-014: a CSV value of a choice column that spells an option’s label in any language the app declares, whatever its case or accents, is set to that option before import',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, createAuthenticatedUser }) => {
      // GIVEN: An English page of a bilingual app and status values that are option labels
      // WHEN: The reader reaches the columns and imports
      // THEN: Each value is set to the option its label names, and an unlabelled word stays empty
      await runCsvMapping014({ page, startServerWithSchema, createAuthenticatedUser })
      // The workflow ends on the quotes page it started from.
      await expect(page).toHaveURL(/\/quotes/)
    }
  )

  test(
    'APP-CSV-MAPPING-015: on a French page the value step names a choice field’s options by their French labels, and the record stores the option’s value',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, createAuthenticatedUser }) => {
      // GIVEN: The French quotes page of a bilingual app and a status value no option is labelled
      // WHEN: The reader reaches the columns, picks an option and imports
      // THEN: The options read in French and the record stores the option’s value
      await runCsvMapping015({ page, startServerWithSchema, createAuthenticatedUser })
      // The workflow ends on the quotes page it started from.
      await expect(page).toHaveURL(/\/quotes/)
    }
  )

  test(
    'APP-CSV-MAPPING-016: a CSV column headed with a translatable field’s name and a language, name.fr, maps to that language of the field, and the import stores it beside the default-language value its plain name column fills',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, createAuthenticatedUser }) => {
      // GIVEN: A bilingual catalogue and a spreadsheet with name and name.fr columns
      // WHEN: The reader reaches the columns and imports
      // THEN: name.fr maps to the French value, and each product keeps both languages
      await runCsvMapping016({ page, startServerWithSchema, createAuthenticatedUser })
      // The workflow ends on the products page it started from.
      await expect(page).toHaveURL(/\/products/)
    }
  )

  test(
    'APP-CSV-IMPORT-010: a chunk of an import answered 504 writes none of its rows once the answer is sent',
    { tag: ['@spec', '@domain:pages'] },
    async ({ request, startServerWithSchema, createAuthenticatedUser, executeQuery }) => {
      test.setTimeout(60_000)
      // GIVEN: a contacts table on an instance whose API deadline is 2 seconds
      await startServerWithSchema(
        {
          name: 'late-import-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          tables: [
            {
              id: 1,
              name: 'contacts',
              fields: [
                { id: 1, name: 'name', type: 'single-line-text', required: true },
                { id: 2, name: 'email', type: 'single-line-text', required: true },
              ],
            },
          ],
        },
        { env: { API_TIMEOUT_MS: '2000' }, mode: 'spawn' }
      )
      await createAuthenticatedUser({ email: 'office@agency.example', password: 'Pass1234!' })
      // AND: a database slow enough that writing a contact takes 4 seconds
      await holdInsertsOn(executeQuery, 'contacts', 4)

      // WHEN: the import sends a chunk of two contacts from the spreadsheet
      const cut = await request.post('/api/tables/contacts/records/import', {
        timeout: 20_000,
        data: {
          strategy: 'create',
          records: [
            { fields: { name: 'Amina Diallo', email: 'amina.diallo@agency.example' } },
            { fields: { name: 'Lucas Bernard', email: 'lucas.bernard@agency.example' } },
          ],
        },
      })

      // THEN: the API deadline answers 504
      expect(cut.status(), await cut.text()).toBe(504)

      // AND: once the database has finished, no row of that chunk was written
      await waitForHeldInserts(executeQuery)
      const written = await executeQuery('SELECT count(*)::int AS n FROM contacts')
      expect(written.rows[0]?.['n']).toBe(0)
    }
  )

  test(
    'APP-CSV-IMPORT-011: rows too long to travel together in one call are all imported, and a row over the API limit on its own is listed in the error report with the reason while the others are written',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, createAuthenticatedUser, executeQuery }) => {
      // GIVEN: the quotes page, whose quotes also keep the workshop's notes
      const app = quotesImportApp('en-GB')
      await startServerWithSchema({
        ...app,
        tables: app.tables.map((table) => ({
          ...table,
          fields: [
            ...table.fields,
            { id: 5, name: 'notes', type: 'long-text' as const, label: 'Notes' },
          ],
        })),
      })

      // AND: a spreadsheet of 100 quotes, ninety of them with 14 KB of notes each
      // and so over 1 MiB in all, then one quote whose notes alone are over 1 MiB
      const csv = [
        'Quote,Notes',
        ...Array.from({ length: 10 }, (_, i) => `${quoteNumber(i + 1)},Oiled oak`),
        ...Array.from({ length: 90 }, (_, i) => `${quoteNumber(i + 11)},${quoteNotes(14 * 1024)}`),
        `${quoteNumber(101)},${quoteNotes(1200 * 1024)}`,
      ].join('\n')
      await dropQuotesCsv(page, createAuthenticatedUser, csv)

      // WHEN: Camille imports the file as mapped
      await page.getByRole('dialog').getByRole('button', { name: 'Next' }).click()
      await importAsMapped(page)

      // THEN: the summary counts the hundred quotes as added and one as not imported
      await expectCount(page, 'added', 100)
      await expectCount(page, 'failed', 1)

      // AND: those hundred are the ones written, notes and all
      expect(await quotesWritten(executeQuery)).toEqual({
        quotes: 100,
        long: 90,
        last: quoteNumber(100),
      })

      // AND: the error report names the quote left out, and why
      const downloadPromise = page.waitForEvent('download')
      await reportLink(page).click()
      const report = await (await downloadPromise).path().then((path) => readFile(path!, 'utf-8'))
      expect(report).toContain(quoteNumber(101))
      expect(report).toContain('Payload too large')
    }
  )

  // ============================================================================
  // One address book, seven criteria: every scene starts from startContacts and
  // restarts nothing, so in the regression they share a single boot.
  // ============================================================================

  test(
    'APP-CSV-IMPORT-012: should read a CSV dropped into the dialog as a chosen one, also after a file that had no row',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, createAuthenticatedUser, executeQuery }) => {
      // GIVEN: the import open on its File step
      // WHEN: a file with no row is dropped, then the right one
      // THEN: the first is refused with its reason and the second is read, as expectDroppedFileReadLikeAChosenOne asserts
      await expectDroppedFileReadLikeAChosenOne(
        await startContacts({ page, startServerWithSchema, createAuthenticatedUser, executeQuery })
      )
    }
  )

  test(
    'APP-CSV-IMPORT-013: should keep the keyboard in the dialog from its opening to Escape, then give it back to the button',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, createAuthenticatedUser, executeQuery }) => {
      // GIVEN: a reader who works with the keyboard
      // WHEN: she opens the import, goes round it, moves a step on and presses Escape
      // THEN: the keyboard never reaches the page behind and comes back to the Import button, as expectKeyboardStaysInTheDialog asserts
      await expectKeyboardStaysInTheDialog(
        await startContacts({ page, startServerWithSchema, createAuthenticatedUser, executeQuery })
      )
    }
  )

  test(
    'APP-CSV-IMPORT-014: should open on an empty File step each time, after an import that is done or given up',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, createAuthenticatedUser, executeQuery }) => {
      // GIVEN: a file imported to the end, then another given up
      // WHEN: the reader opens the import again
      // THEN: nothing of the earlier file is left and another can be imported, as expectImportOpensAfresh asserts
      await expectImportOpensAfresh(
        await startContacts({ page, startServerWithSchema, createAuthenticatedUser, executeQuery })
      )
    }
  )

  test(
    'APP-CSV-IMPORT-015: should go back a step, to the columns and to the file, without losing a choice',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, createAuthenticatedUser, executeQuery }) => {
      // GIVEN: a mapping and a choice the reader made by hand
      // WHEN: she goes back to the columns, to the file, and forward again
      // THEN: both still stand and the import does what they say, as expectBackKeepsTheChoices asserts
      await expectBackKeepsTheChoices(
        await startContacts({ page, startServerWithSchema, createAuthenticatedUser, executeQuery })
      )
    }
  )

  test(
    'APP-CSV-MAPPING-018: should read a cell in quotation marks as one value, whatever comma, quotation mark or line break it holds',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, createAuthenticatedUser, executeQuery }) => {
      // GIVEN: cells holding the separator, quotation marks and a line break
      // WHEN: the file is imported as mapped
      // THEN: each value is stored whole in its own field, as expectQuotedCellsReadWhole asserts
      await expectQuotedCellsReadWhole(
        await startContacts({ page, startServerWithSchema, createAuthenticatedUser, executeQuery })
      )
    }
  )

  test(
    'APP-CSV-ERRORS-007: should import the good rows beside a value its field refuses, and say what is wrong with that value',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, createAuthenticatedUser, executeQuery }) => {
      // GIVEN: a good contact and one with an invalid email
      // WHEN: the file is imported
      // THEN: the first is in the app, and the second is not, with the reason, as expectBadValueLeavesTheOthersIn asserts
      await expectBadValueLeavesTheOthersIn(
        await startContacts({ page, startServerWithSchema, createAuthenticatedUser, executeQuery })
      )
    }
  )

  test(
    'APP-CSV-ERRORS-008: should give a report with the file’s own columns and a last one for the reason, which can be fixed and imported again',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, createAuthenticatedUser, executeQuery }) => {
      // GIVEN: a file one row of which lacks a required value
      // WHEN: the reader fixes that row in the report and imports the report
      // THEN: the row lands in the right fields and nothing the report added is stored, as expectReportFixedAndImportedAgain asserts
      await expectReportFixedAndImportedAgain(
        await startContacts({ page, startServerWithSchema, createAuthenticatedUser, executeQuery })
      )
    }
  )

  test(
    'APP-CSV-ERRORS-009: should announce at the check step a row whose value its field refuses, with the reason the result gives',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, createAuthenticatedUser, executeQuery }) => {
      // GIVEN: six contacts, one of whom has an address that is not one
      // WHEN: the reader reaches the check step, then imports
      // THEN: both say five added and one not imported, for the same reason, as expectCheckForeseesARefusedValue asserts
      await expectCheckForeseesARefusedValue(
        await startContacts({ page, startServerWithSchema, createAuthenticatedUser, executeQuery })
      )
    }
  )

  test(
    'APP-CSV-ERRORS-010: should announce at the check step a unique value already taken and a rule of the app that is broken, as the result does',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, createAuthenticatedUser, executeQuery }) => {
      // GIVEN: a file repeating a reference of the app, one of its own, and an order with no box
      // WHEN: the reader asks for every row to be added
      // THEN: the check and the result name the same three rows and reasons, as expectCheckForeseesTakenValuesAndRules asserts
      await expectCheckForeseesTakenValuesAndRules(
        await startOrders({ page, startServerWithSchema, createAuthenticatedUser, executeQuery })
      )
    }
  )

  test(
    'APP-CSV-IMPORT-016: should keep every accent of a file an older spreadsheet saved',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, createAuthenticatedUser, executeQuery }) => {
      // GIVEN: a contacts file in Windows-1252, then one in UTF-16
      // WHEN: the reader imports each
      // THEN: every accent and sign is stored as she wrote it, as expectOlderSpreadsheetKeepsItsAccents asserts
      await expectOlderSpreadsheetKeepsItsAccents(
        await startContacts({ page, startServerWithSchema, createAuthenticatedUser, executeQuery })
      )
    }
  )

  test(
    'APP-CSV-MAPPING-019: should read the numbers of a column as that column writes them, and never guess one that has two readings',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, createAuthenticatedUser, executeQuery }) => {
      // GIVEN: orders with a decimal comma, then with a comma between the thousands, then with nothing to tell
      // WHEN: the reader checks and imports each
      // THEN: each number is the one she reads, and the last is told apart instead of guessed, as expectNumbersReadAsTheColumnWritesThem asserts
      await expectNumbersReadAsTheColumnWritesThem(
        await startOrders({ page, startServerWithSchema, createAuthenticatedUser, executeQuery })
      )
    }
  )

  test(
    'APP-CSV-MAPPING-020: should read the days of a column in the order that column shows, and never guess one that has two readings',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, createAuthenticatedUser, executeQuery }) => {
      // GIVEN: 130 orders dated day first, only the last of which show it, then two that show nothing
      // WHEN: the reader checks and imports them
      // THEN: each day is the one she reads, and the last two are told apart instead of guessed, as expectDaysReadAsTheColumnWritesThem asserts
      await expectDaysReadAsTheColumnWritesThem(
        await startOrders({ page, startServerWithSchema, createAuthenticatedUser, executeQuery })
      )
    }
  )

  test(
    'APP-CSV-MAPPING-023: should leave on Skip a column for a field the reader may read and not change, and offer it in no list',
    { tag: ['@spec', '@domain:pages'] },
    async ({
      page,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      executeQuery,
    }) => {
      // GIVEN: contacts whose rate everybody reads and only an admin sets, and a file giving it
      // WHEN: an admin reaches the columns, then a member does and imports as proposed
      // THEN: the rate is the admin's to fill, the member's is on Skip and her two contacts are added, as expectFieldSheMayNotChangeNotOffered asserts
      await expectFieldSheMayNotChangeNotOffered({
        page,
        startServerWithSchema,
        createAuthenticatedAdmin,
        createAuthenticatedMember,
        executeQuery,
      })
    }
  )

  // ============================================================================
  // REGRESSION TEST (@regression) — multi-server, per-step resetPublicSchema
  // Covers all four sub-features end-to-end:
  //   - Records (APP-CSV-IMPORT-001..016, 019)
  //   - Mapping (APP-CSV-MAPPING-001..020)
  //   - Duplicates (APP-CSV-DUPLICATES-001..004)
  //   - Errors (APP-CSV-ERRORS-001..010)
  // ============================================================================

  test(
    'APP-CSV-IMPORT-WORKFLOW-REGRESSION: user can complete full CSV import workflow end-to-end',
    { tag: ['@regression', '@domain:pages'] },
    async ({
      page,
      request,
      startServerWithSchema,
      createAuthenticatedUser,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      executeQuery,
    }) => {
      test.setTimeout(225_000)

      // The regression cycles through multiple server processes to exercise
      // independent sub-features (records / mapping / duplicates / errors).
      // Reset the public schema between restarts to avoid session/auth/data
      // leaking between scenarios.
      const resetPublicSchema = async () => {
        await executeQuery([
          `DROP SCHEMA IF EXISTS public CASCADE`,
          `CREATE SCHEMA public`,
          `GRANT ALL ON SCHEMA public TO public`,
          `TRUNCATE system.schema_checksum`,
          `DO $$ BEGIN IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = 'auth' AND table_name = 'user') THEN EXECUTE 'TRUNCATE TABLE auth."user" CASCADE'; END IF; END $$;`,
        ])
      }

      // ── Server A: Records (APP-CSV-IMPORT-001..008) ──

      await test.step('APP-CSV-IMPORT-001: Open import wizard dialog', async () => {
        await resetPublicSchema()
        await startServerWithSchema({
          name: 'import-regression-records',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          tables: [
            {
              name: 'contacts',
              fields: [
                { name: 'name', type: 'single-line-text' },
                { name: 'email', type: 'single-line-text' },
                { name: 'phone', type: 'single-line-text' },
              ],
            },
          ],
          pages: [
            {
              name: 'contacts-list',
              path: '/contacts',
              meta: { lang: 'en-US', title: 'Contacts', description: 'Contacts list' },
              components: [
                {
                  type: 'button',
                  content: 'Import',
                  action: { action: 'openImport', table: 'contacts' },
                },
                {
                  type: 'table',
                  props: { id: 'contacts-table' },
                  dataSource: { table: 'contacts', mode: 'list' },
                },
              ],
            },
          ],
        })
        await createAuthenticatedUser({ email: 'user@test.example', password: 'Pass1234!' })

        await page.goto('/contacts')
        await page.getByRole('button', { name: /import/i }).click()
        await expect(page.getByRole('dialog', { name: /import/i })).toBeVisible()
      })

      await test.step('APP-CSV-IMPORT-002: Show preview after CSV upload', async () => {
        const csvContent =
          'name,email,phone\nAlice Martin,alice@acme.example,555-0101\nBob Wilson,bob@globex.example,555-0102'
        const fileChooserPromise = page.waitForEvent('filechooser')
        await page.getByText(/upload.*csv|browse/i).click()
        const fileChooser = await fileChooserPromise
        await fileChooser.setFiles({
          name: 'contacts.csv',
          mimeType: 'text/csv',
          buffer: Buffer.from(csvContent),
        })
        await expect(page.getByText('Alice Martin')).toBeVisible()
      })

      await test.step('APP-CSV-IMPORT-003: Auto-map columns by header name', async () => {
        await page.getByRole('button', { name: /^(next|continue)$/i }).click()
        await expect(fieldOf(page, 'name')).toHaveValue('name')
      })

      await test.step('APP-CSV-IMPORT-004: Manual mapping via dropdown', async () => {
        const phoneMapping = fieldOf(page, 'phone')
        await phoneMapping.selectOption(SKIPPED)
        await expect(phoneMapping).toHaveValue(SKIPPED)
        await phoneMapping.selectOption('phone')
        await expect(phoneMapping).toHaveValue('phone')
      })

      await test.step('APP-CSV-IMPORT-005: Create records via batch API', async () => {
        await importUnchecked(page)
        await expect(page.getByText(/2.*records.*imported|imported.*2/i)).toBeVisible()
        const result = await executeQuery('SELECT count(*) as cnt FROM contacts')
        expect(Number(result.rows[0].cnt)).toBe(2)
      })

      await test.step('APP-CSV-IMPORT-007: Show success summary', async () => {
        await expect(page.getByText(/2.*records.*imported/i)).toBeVisible()
      })

      await test.step('APP-CSV-IMPORT-009: should confirm an import on an English page with the plain line "N records imported", without "successfully"', async () => {
        const dialog = page.getByRole('dialog')
        await expect(dialog.getByText('2 records imported', { exact: true })).toBeVisible()
        await expect(dialog).not.toContainText('successfully')
      })

      await test.step('APP-CSV-IMPORT-008: Show error for empty CSV', async () => {
        await page.goto('/contacts')
        await page.getByRole('button', { name: /import/i }).click()

        const fileChooserPromise = page.waitForEvent('filechooser')
        await page.getByText(/upload.*csv|browse/i).click()
        const fileChooser = await fileChooserPromise
        await fileChooser.setFiles({
          name: 'empty.csv',
          mimeType: 'text/csv',
          buffer: Buffer.from('name,email'),
        })
        await expect(page.getByText(/no data rows found/i)).toBeVisible()
      })

      // ── Server B: Mapping (APP-CSV-MAPPING-001..004) ──

      await test.step('APP-CSV-MAPPING-001: Fuzzy match CSV headers to fields', async () => {
        await resetPublicSchema()
        await startServerWithSchema({
          name: 'import-regression-mapping',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          tables: [
            {
              name: 'contacts',
              fields: [
                { name: 'name', type: 'single-line-text', required: true },
                { name: 'email', type: 'single-line-text', required: true },
                { name: 'company', type: 'single-line-text' },
              ],
            },
          ],
          pages: [
            {
              name: 'contacts-list',
              path: '/contacts',
              meta: { lang: 'en-US', title: 'Contacts', description: 'Contacts list' },
              components: [
                {
                  type: 'button',
                  content: 'Import',
                  action: { action: 'openImport', table: 'contacts' },
                },
                {
                  type: 'table',
                  props: { id: 'contacts-table' },
                  dataSource: { table: 'contacts', mode: 'list' },
                },
              ],
            },
          ],
        })
        await createAuthenticatedUser({ email: 'user@test.example', password: 'Pass1234!' })

        await page.goto('/contacts')
        await page.getByRole('button', { name: /import/i }).click()

        const csvContent =
          'Full Name,Email Address,Company Name,Twitter\nAlice,alice@acme.example,Acme,@alice'
        const fileChooserPromise = page.waitForEvent('filechooser')
        await page.getByText(/upload.*csv|browse/i).click()
        const fileChooser = await fileChooserPromise
        await fileChooser.setFiles({
          name: 'contacts.csv',
          mimeType: 'text/csv',
          buffer: Buffer.from(csvContent),
        })

        await page.getByRole('button', { name: /^(next|continue)$/i }).click()
        await expect(fieldOf(page, 'Email Address')).toHaveValue('email')
      })

      await test.step('APP-CSV-MAPPING-002: Leave a column no field matches out of the import', async () => {
        await expect(fieldOf(page, 'Twitter')).toHaveValue(SKIPPED)
      })

      await test.step('APP-CSV-MAPPING-004: Show sample values on hover', async () => {
        await page.locator('[data-column="Email Address"]').hover()
        await expect(page.getByText('alice@acme.example')).toBeVisible()
      })

      // ── Server C: Duplicates (APP-CSV-DUPLICATES-001..004) ──

      await test.step('APP-CSV-DUPLICATES-001: Offer the three choices for a row already in the app', async () => {
        await resetPublicSchema()
        await startServerWithSchema({
          name: 'import-regression-duplicates',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          tables: [
            {
              name: 'contacts',
              fields: [
                { name: 'name', type: 'single-line-text', required: true },
                { name: 'email', type: 'single-line-text', required: true },
                { name: 'company', type: 'single-line-text' },
              ],
            },
          ],
          pages: [
            {
              name: 'contacts-list',
              path: '/contacts',
              meta: { lang: 'en-US', title: 'Contacts', description: 'Contacts list' },
              components: [
                {
                  type: 'button',
                  content: 'Import',
                  action: { action: 'openImport', table: 'contacts' },
                },
                {
                  type: 'table',
                  props: { id: 'contacts-table' },
                  dataSource: { table: 'contacts', mode: 'list' },
                },
              ],
            },
          ],
        })
        await createAuthenticatedUser({ email: 'user@test.example', password: 'Pass1234!' })

        await executeQuery([
          "INSERT INTO contacts (name, email, company) VALUES ('Alice Martin', 'alice@acme.example', 'Acme Corp')",
        ])

        const csvContent = 'name,email,company\nAlice Updated,alice@acme.example,New Acme'
        await page.goto('/contacts')
        await page.getByRole('button', { name: /import/i }).click()

        const fileChooserPromise = page.waitForEvent('filechooser')
        await page.getByText(/upload.*csv|browse/i).click()
        const fileChooser = await fileChooserPromise
        await fileChooser.setFiles({
          name: 'contacts.csv',
          mimeType: 'text/csv',
          buffer: Buffer.from(csvContent),
        })

        await page.getByRole('button', { name: /^(next|continue)$/i }).click()
        await expectColumnsStep(page)
        await page.getByRole('button', { name: /^(next|continue)$/i }).click()

        await expectThreeChoices(page)
      })

      await test.step('APP-CSV-DUPLICATES-002: Keep what the app has', async () => {
        await choiceOf(page, 'skip').check()
        await recognisingField(page).selectOption('email')
        await importChecked(page)
        await expectCount(page, 'kept', 1)

        const result = await executeQuery(
          "SELECT name FROM contacts WHERE email = 'alice@acme.example'"
        )
        expect(result.rows[0].name).toBe('Alice Martin')
      })

      await test.step('APP-CSV-DUPLICATES-003: Use what the file has', async () => {
        const csvContent = 'name,email,company\nAlice Overwritten,alice@acme.example,New Acme'
        await page.goto('/contacts')
        await page.getByRole('button', { name: /import/i }).click()

        const fileChooserPromise = page.waitForEvent('filechooser')
        await page.getByText(/upload.*csv|browse/i).click()
        const fileChooser = await fileChooserPromise
        await fileChooser.setFiles({
          name: 'contacts.csv',
          mimeType: 'text/csv',
          buffer: Buffer.from(csvContent),
        })

        await page.getByRole('button', { name: /^(next|continue)$/i }).click()
        await expectColumnsStep(page)
        await page.getByRole('button', { name: /^(next|continue)$/i }).click()
        await choiceOf(page, 'overwrite').check()
        await recognisingField(page).selectOption('email')
        await importChecked(page)

        await expectCount(page, 'updated', 1)

        const result = await executeQuery(
          "SELECT name FROM contacts WHERE email = 'alice@acme.example'"
        )
        expect(result.rows[0].name).toBe('Alice Overwritten')
      })

      await test.step('APP-CSV-DUPLICATES-004: Show separate counts in summary', async () => {
        await expectCount(page, 'updated', 1)
      })

      // ── Server D: Errors (APP-CSV-ERRORS-001..004) ──

      await test.step('APP-CSV-ERRORS-001: Show failed count and error report download', async () => {
        await resetPublicSchema()
        await startServerWithSchema({
          name: 'import-regression-errors',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          tables: [
            {
              name: 'tasks',
              fields: [
                { name: 'title', type: 'single-line-text', required: true },
                { name: 'priority', type: 'single-line-text' },
              ],
            },
          ],
          pages: [
            {
              name: 'tasks-list',
              path: '/tasks',
              meta: { lang: 'en-US', title: 'Tasks', description: 'Tasks list' },
              components: [
                {
                  type: 'button',
                  content: 'Import',
                  action: { action: 'openImport', table: 'tasks' },
                },
                {
                  type: 'table',
                  props: { id: 'tasks-table' },
                  dataSource: { table: 'tasks', mode: 'list' },
                },
              ],
            },
          ],
        })
        await createAuthenticatedUser({ email: 'user@test.example', password: 'Pass1234!' })

        const csvContent = 'title,priority\nFix bug,high\n,medium\nWrite docs,low'
        await page.goto('/tasks')
        await page.getByRole('button', { name: /import/i }).click()

        const fileChooserPromise = page.waitForEvent('filechooser')
        await page.getByText(/upload.*csv|browse/i).click()
        const fileChooser = await fileChooserPromise
        await fileChooser.setFiles({
          name: 'tasks.csv',
          mimeType: 'text/csv',
          buffer: Buffer.from(csvContent),
        })

        await page.getByRole('button', { name: /^(next|continue)$/i }).click()
        await importUnchecked(page)

        await expectCount(page, 'added', 2)
        await expectCount(page, 'failed', 1)
        await expect(reportLink(page)).toBeVisible()
      })

      await test.step('APP-CSV-ERRORS-002: The report lists the row not imported, with its data and the reason', async () => {
        const downloadPromise = page.waitForEvent('download')
        await reportLink(page).click()
        const download = await downloadPromise
        const content = await download.path().then((p) => readFile(p!, 'utf-8'))
        expect(content).toContain('medium')
        expect(content).toMatch(/required|missing/i)
        expect(content).not.toContain('Fix bug')
      })

      await test.step('APP-CSV-ERRORS-003: Commit successful rows independently', async () => {
        const result = await executeQuery('SELECT count(*) as cnt FROM tasks')
        expect(Number(result.rows[0].cnt)).toBe(2) // 2 valid rows imported
      })

      await test.step('APP-CSV-ERRORS-004: Re-upload fixed CSV to import failed rows', async () => {
        const fixedCsv = 'title,priority\nFixed task,medium'
        await page.goto('/tasks')
        await page.getByRole('button', { name: /import/i }).click()

        const fileChooserPromise = page.waitForEvent('filechooser')
        await page.getByText(/upload.*csv|browse/i).click()
        const fileChooser = await fileChooserPromise
        await fileChooser.setFiles({
          name: 'tasks-fixed.csv',
          mimeType: 'text/csv',
          buffer: Buffer.from(fixedCsv),
        })

        await page.getByRole('button', { name: /^(next|continue)$/i }).click()
        await importUnchecked(page)
        await expect(outcomeOf(page, 'added')).toBeVisible()

        const result = await executeQuery('SELECT count(*) as cnt FROM tasks')
        expect(Number(result.rows[0].cnt)).toBe(3)
      })

      await test.step('APP-CSV-ERRORS-005: a chunk the server refuses is written row by row, each refused row failed', async () => {
        await resetPublicSchema()
        await expectRefusedChunkWrittenRowByRow({
          page,
          startServerWithSchema,
          createAuthenticatedUser,
          executeQuery,
        })
      })

      await test.step('APP-CSV-ERRORS-006: a write budget spent during the retry leaves no row uncounted', async () => {
        await resetPublicSchema()
        await expectSpentBudgetLeavesNoRowUncounted({
          page,
          startServerWithSchema,
          createAuthenticatedUser,
          executeQuery,
        })
      })

      await test.step('APP-CSV-IMPORT-006: a running import surfaces a progress bar', async () => {
        await resetPublicSchema()
        await runCsvImport006({ page, startServerWithSchema, createAuthenticatedUser })
      })

      await test.step('APP-CSV-MAPPING-003: a CSV missing a required column is flagged before import', async () => {
        await resetPublicSchema()
        await runCsvMapping003({ page, startServerWithSchema, createAuthenticatedUser })
      })

      await test.step('APP-CSV-MAPPING-005: the import wizard shows its three steps and marks the one the reader is on', async () => {
        await resetPublicSchema()
        await runCsvMapping005({ page, startServerWithSchema, createAuthenticatedUser })
      })

      await test.step('APP-CSV-MAPPING-006: the column mapping is a table of column, first row, field and reading', async () => {
        await resetPublicSchema()
        await runCsvMapping006({ page, startServerWithSchema, createAuthenticatedUser })
      })

      await test.step('APP-CSV-MAPPING-007: a semicolon-separated file is read column by column and imported', async () => {
        await resetPublicSchema()
        await runCsvMapping007({ page, startServerWithSchema, createAuthenticatedUser })
      })

      await test.step('APP-CSV-MAPPING-008: on a French page the import wizard reads in French', async () => {
        await resetPublicSchema()
        await runCsvMapping008({ page, startServerWithSchema, createAuthenticatedUser })
      })

      await test.step('APP-CSV-MAPPING-009: choice values with no matching option are mapped to options before import', async () => {
        await resetPublicSchema()
        await runCsvMapping009({ page, startServerWithSchema, createAuthenticatedUser })
      })

      await test.step('APP-CSV-MAPPING-014: a choice value spelling an option’s label in any declared language, case and accents aside, is set to that option', async () => {
        await resetPublicSchema()
        await runCsvMapping014({ page, startServerWithSchema, createAuthenticatedUser })
      })

      await test.step('APP-CSV-MAPPING-015: on a French page the value step names a choice field’s options by their French labels', async () => {
        await resetPublicSchema()
        await runCsvMapping015({ page, startServerWithSchema, createAuthenticatedUser })
      })

      await test.step('APP-CSV-MAPPING-016: a name.fr column fills the French value of a translatable field and keeps its English one', async () => {
        await resetPublicSchema()
        await runCsvMapping016({ page, startServerWithSchema, createAuthenticatedUser })
      })

      await test.step('APP-CSV-MAPPING-017: a file lacking a column for a required field with a default imports, each row taking the default', async () => {
        await resetPublicSchema()
        await runCsvMapping017({ page, startServerWithSchema, createAuthenticatedUser })
      })

      // One boot for the nine steps below: each starts from an empty table and restarts nothing.
      const contacts: ContactsScene = { page, executeQuery }

      await test.step('APP-CSV-IMPORT-012: a CSV dropped into the dialog is read as a chosen one, also after a file that had no row', async () => {
        await resetPublicSchema()
        await startContacts({ page, startServerWithSchema, createAuthenticatedUser, executeQuery })
        await expectDroppedFileReadLikeAChosenOne(contacts)
      })

      await test.step('APP-CSV-IMPORT-013: the keyboard stays in the dialog from its opening to Escape, then goes back to the button', async () => {
        await expectKeyboardStaysInTheDialog(contacts)
      })

      await test.step('APP-CSV-IMPORT-014: the import opens on an empty File step each time, after one that is done or given up', async () => {
        await expectImportOpensAfresh(contacts)
      })

      await test.step('APP-CSV-IMPORT-015: the reader goes back a step, to the columns and to the file, without losing a choice', async () => {
        await expectBackKeepsTheChoices(contacts)
      })

      await test.step('APP-CSV-MAPPING-018: a cell in quotation marks is read as one value, whatever it holds', async () => {
        await expectQuotedCellsReadWhole(contacts)
      })

      await test.step('APP-CSV-ERRORS-007: the good rows beside a value its field refuses are imported, and the reader is told what is wrong with it', async () => {
        await expectBadValueLeavesTheOthersIn(contacts)
      })

      await test.step('APP-CSV-ERRORS-008: the report has the file’s own columns and a last one for the reason, and is imported again once fixed', async () => {
        await expectReportFixedAndImportedAgain(contacts)
      })

      await test.step('APP-CSV-IMPORT-016: every accent of a file an older spreadsheet saved is kept', async () => {
        await expectOlderSpreadsheetKeepsItsAccents(contacts)
      })

      await test.step('APP-CSV-ERRORS-009: the check announces a row whose value its field refuses, with the reason the result gives', async () => {
        await expectCheckForeseesARefusedValue(contacts)
      })

      // One app and one server for the three steps below: each starts from an empty table
      await resetPublicSchema()
      const orders = await startOrders({
        page,
        startServerWithSchema,
        createAuthenticatedUser,
        executeQuery,
      })

      await test.step('APP-CSV-ERRORS-010: the check announces a unique value already taken and a broken rule of the app, as the result does', async () => {
        await expectCheckForeseesTakenValuesAndRules(orders)
      })

      await test.step('APP-CSV-MAPPING-019: the numbers of a column are read as that column writes them, and one with two readings is never guessed', async () => {
        await expectNumbersReadAsTheColumnWritesThem(orders)
      })

      await test.step('APP-CSV-MAPPING-020: the days of a column are read in the order that column shows, and one with two readings is never guessed', async () => {
        await expectDaysReadAsTheColumnWritesThem(orders)
      })

      await test.step('APP-CSV-IMPORT-019: a running import says how many rows of how many are done, and asks the server nothing more', async () => {
        await resetPublicSchema()
        await expectRunningImportCounted({ page, startServerWithSchema, createAuthenticatedUser })
      })

      await test.step('APP-CSV-IMPORT-010: a chunk of an import answered 504 writes none of its rows once the answer is sent', async () => {
        await resetPublicSchema()
        // A spawned server: its 2-second API deadline is read at boot.
        await startServerWithSchema(
          {
            name: 'late-import-app',
            auth: { strategies: [{ type: 'emailAndPassword' }] },
            tables: [
              {
                id: 1,
                name: 'contacts',
                fields: [
                  { id: 1, name: 'name', type: 'single-line-text', required: true },
                  { id: 2, name: 'email', type: 'single-line-text', required: true },
                ],
              },
            ],
          },
          { env: { API_TIMEOUT_MS: '2000' }, mode: 'spawn' }
        )
        await createAuthenticatedUser({ email: 'office@agency.example', password: 'Pass1234!' })
        await holdInsertsOn(executeQuery, 'contacts', 4)
        const cut = await request.post('/api/tables/contacts/records/import', {
          timeout: 20_000,
          data: {
            strategy: 'create',
            records: [
              { fields: { name: 'Amina Diallo', email: 'amina.diallo@agency.example' } },
              { fields: { name: 'Lucas Bernard', email: 'lucas.bernard@agency.example' } },
            ],
          },
        })
        expect(cut.status(), await cut.text()).toBe(504)
        await waitForHeldInserts(executeQuery)
        const written = await executeQuery('SELECT count(*)::int AS n FROM contacts')
        expect(written.rows[0]?.['n']).toBe(0)
      })

      await test.step('APP-CSV-IMPORT-011: rows too long to travel together are all imported, and a row over the API limit alone is in the error report', async () => {
        await resetPublicSchema()
        const app = quotesImportApp('en-GB')
        const notes = { id: 5, name: 'notes', type: 'long-text' as const, label: 'Notes' }
        await startServerWithSchema({
          ...app,
          tables: app.tables.map((table) => ({ ...table, fields: [...table.fields, notes] })),
        })
        const long = quoteNotes(14 * 1024)
        const csv = [
          'Quote,Notes',
          ...Array.from({ length: 10 }, (_, i) => `${quoteNumber(i + 1)},Oiled oak`),
          ...Array.from({ length: 90 }, (_, i) => `${quoteNumber(i + 11)},${long}`),
          `${quoteNumber(101)},${quoteNotes(1200 * 1024)}`,
        ].join('\n')
        await dropQuotesCsv(page, createAuthenticatedUser, csv)
        await page.getByRole('dialog').getByRole('button', { name: 'Next' }).click()
        await importAsMapped(page)
        await expectCount(page, 'added', 100)
        await expectCount(page, 'failed', 1)
        expect(await quotesWritten(executeQuery)).toEqual({
          quotes: 100,
          long: 90,
          last: quoteNumber(100),
        })
        const downloadPromise = page.waitForEvent('download')
        await reportLink(page).click()
        const report = await (await downloadPromise).path().then((path) => readFile(path!, 'utf-8'))
        expect(report).toContain(quoteNumber(101))
        expect(report).toContain('Payload too large')
      })

      await test.step('APP-CSV-MAPPING-023: a column for a field she may read and not change stays on Skip, and no list offers it', async () => {
        await resetPublicSchema()
        await expectFieldSheMayNotChangeNotOffered({
          page,
          startServerWithSchema,
          createAuthenticatedAdmin,
          createAuthenticatedMember,
          executeQuery,
        })
      })
    }
  )

  test(
    'APP-CSV-MAPPING-017: a file lacking a column for a required field that has a default imports, each row taking the default, with no warning that the field is unmapped',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, createAuthenticatedUser }) => {
      // GIVEN: quotes whose status is required and starts as Draft
      const app = quotesImportApp('en-GB')
      await startServerWithSchema({
        ...app,
        tables: app.tables.map((table) => ({
          ...table,
          fields: table.fields.map((field) =>
            field.name === 'status' ? { ...field, required: true, default: 'Draft' } : field
          ),
        })),
      })

      // WHEN: the reader drops a file with no status column into the import
      await dropQuotesCsv(
        page,
        createAuthenticatedUser,
        'Quote,Amount\nDV-2026-0142,12480\nDV-2026-0143,6320\n'
      )
      const dialog = page.getByRole('dialog')
      await dialog.getByRole('button', { name: 'Next' }).click()
      await expect(dialog.getByRole('table', { name: 'Column mapping' })).toBeVisible()

      // THEN: no warning says the status has no mapping
      await expect(dialog.getByText(/has no mapping/)).toHaveCount(0)

      // WHEN: she imports the rows as mapped
      await importAsMapped(page)

      // THEN: both quotes are stored, each with the status it starts as
      await expect
        .poll(async () =>
          (await storedQuotes(page)).map((fields) => [fields['quote'], fields['status']])
        )
        .toEqual(
          expect.arrayContaining([
            ['DV-2026-0142', 'Draft'],
            ['DV-2026-0143', 'Draft'],
          ])
        )
    }
  )
})
