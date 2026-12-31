/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test } from '@/specs/fixtures'
import { startCliWithConfigFile } from '@/specs/fixtures/cli'
import type { CliServerResult } from '@/specs/fixtures/cli'
import type { ServerFixtures } from '@/specs/fixtures/types'
import type { APIResponse, Page } from '@playwright/test'

/**
 * E2E specs for a file whose columns have the names another tool gave them: the
 * Import button proposes what the app's `import.yaml` says they are.
 *
 * Source story: docs/user-stories/as-end-user/pages/data-components/csv-import-export.md
 *   → US-PAGES-DATA-COMPONENTS-CSV-IMPORT-EXPORT-008
 * Decision: DEC-2163
 *
 * The words live in a file beside the config, so their scenes start `sovrium
 * start` on a folder of its own; the wizard itself is `import-workflow.spec.ts`'s.
 * The labels of the fields, in each language, are in the config: those scenes
 * (`APP-CSV-MAPPING-010` to `-013`) share one app.
 * Each body is hoisted, so that its @spec and its step in the regression are the
 * same assertions.
 */

const OWNER = 'maud.ferrand@bakery.example'
const ASSISTANT = 'ilias.benali@bakery.example'
const PASSWORD = 'Sourdough-2026!'

/**
 * A bakery's customers, laid out as a project is: a person has ONE name, a
 * credit note only the owner reads, and a balance the team reads and only the
 * owner changes. The team adds customers; suppliers are the owner's alone.
 */
const APP = `name: bakery-customers
auth:
  allowSignUp: true
  strategies:
    - type: emailAndPassword
tables:
  - id: 1
    name: customers
    label: Customer
    labelPlural: Customers
    fields:
      - { id: 1, name: name, type: single-line-text, label: Name, required: true }
      - { id: 2, name: company, type: single-line-text, label: Company }
      - { id: 3, name: email, type: email, label: Email }
      - { id: 4, name: source, type: single-select, label: How we met, options: [Trade fair, Website, Word of mouth] }
      - { id: 5, name: notes, type: long-text, label: Notes }
      - { id: 6, name: birthday, type: date, label: Birthday }
      - { id: 7, name: credit_note, type: long-text, label: Credit note }
      - { id: 8, name: balance, type: integer, label: Balance }
    permissions:
      read: [admin, member]
      create: [admin, member]
      fields:
        - { field: credit_note, read: [admin], write: [admin] }
        - { field: balance, read: [admin, member], write: [admin] }
  - id: 2
    name: suppliers
    label: Supplier
    labelPlural: Suppliers
    fields:
      - { id: 1, name: name, type: single-line-text, label: Name }
    permissions: { read: [admin, member], create: [admin] }
pages:
  - name: customers
    path: /customers
    access: authenticated
    meta: { lang: en-GB, title: Customers, description: The people we bake for }
    components:
      - { type: button, content: Import, action: { action: openImport, table: customers } }
      - { type: table, dataSource: { table: customers } }
  - name: clients
    path: /clients
    access: authenticated
    meta: { lang: fr-FR, title: Clients, description: Les personnes pour qui nous cuisons }
    components:
      - { type: button, content: Importer, action: { action: openImport, table: customers } }
      - { type: table, dataSource: { table: customers } }
`

const WORDS = `# What our tables may be called elsewhere, in English and in French.
words:
  customers:
    names: [clients, contacts]
    fields:
      name: [full name, nom complet, first name + last name, prénom + nom]
      company: [société, entreprise]
      email: [courriel, adresse mail]
      source: [origine]
      notes: [remarques]
      birthday: [date de naissance]
      credit_note: [encours]
      balance: [solde]
    choices:
      source:
        Trade fair: [salon, foire]
        Word of mouth: [bouche à oreille]
`

interface Bakery {
  readonly page: Page
  readonly url: string
  /** The app's folder, where its `import.yaml` stands. */
  readonly dir: string
}

/** Start the bakery's app in a folder of its own, use it signed in as its owner, and stop it. */
const withBakery = async (page: Page, use: (bakery: Bakery) => Promise<void>): Promise<void> => {
  const dir = await mkdtemp(join(tmpdir(), 'sovrium-other-names-'))
  let server: CliServerResult | undefined
  try {
    await writeFile(join(dir, 'app.yaml'), APP, 'utf-8')
    await writeFile(join(dir, 'import.yaml'), WORDS, 'utf-8')
    server = await startCliWithConfigFile(join(dir, 'app.yaml'), {
      port: 0,
      env: {
        DATABASE_URL: `file:${join(dir, 'database.db')}`,
        AUTH_SECRET: 'other-names-spec-auth-secret-0123',
        AUTH_ADMIN_EMAIL: OWNER,
        AUTH_ADMIN_PASSWORD: PASSWORD,
        AUTH_ADMIN_NAME: 'Maud Ferrand',
      },
    })
    await page.goto('about:blank')
    await page.context().clearCookies()
    const bakery = { page, url: server.url, dir }
    await signInAs(bakery, OWNER)
    await use(bakery)
  } finally {
    await page.goto('about:blank')
    await server?.cleanup()
    await rm(dir, { recursive: true, force: true })
  }
}

const signInAs = async ({ page, url }: Bakery, email: string): Promise<void> => {
  const response = await page.request.post(`${url}/api/auth/sign-in/email`, {
    data: { email, password: PASSWORD },
    headers: { origin: url },
  })
  expect(response.ok(), `${email}: ${await response.text()}`).toBe(true)
}

const importDialog = (page: Page) => page.getByRole('dialog')

/** The line of the columns step for one column of the file. */
const columnOf = (page: Page, column: string) =>
  importDialog(page).locator(`[data-column="${column}"]`)

/** The field a column goes to, by the column's name in the file. */
const fieldOf = (page: Page, column: string) => columnOf(page, column).getByRole('combobox')

/** The value of a column that fills no field. */
const SKIPPED = ''

/** Open the import on a file, at its columns. */
const showColumns = async (
  { page, url }: Bakery,
  csv: string,
  words: { readonly path: string; readonly open: string; readonly next: string } = {
    path: '/customers',
    open: 'Import',
    next: 'Next',
  }
): Promise<void> => {
  await page.goto(`${url}${words.path}`)
  await page.getByRole('button', { name: words.open, exact: true }).click()
  await importDialog(page)
    .locator('input[type="file"]')
    .setInputFiles({ name: 'clients.csv', mimeType: 'text/csv', buffer: Buffer.from(csv) })
  await importDialog(page).getByRole('button', { name: words.next, exact: true }).click()
  await expect(importDialog(page).locator('[data-column]').first()).toBeVisible()
}

/** Check the file and import it, and wait until every row is added. */
const importRows = async (page: Page, count: number): Promise<void> => {
  const press = (name: string) =>
    importDialog(page).getByRole('button', { name, exact: true }).click()
  await press('Next')
  await press('Import')
  await expect(importDialog(page)).toContainText(
    `${count} ${count === 1 ? 'record' : 'records'} imported`
  )
  await press('Done')
}

/** What the app holds of each customer, by name. */
const customers = async ({ page, url }: Bakery) => {
  const response = await page.request.get(`${url}/api/tables/customers/records?limit=100`)
  expect(response.status(), await response.text()).toBe(200)
  const { records } = (await response.json()) as {
    readonly records: readonly { readonly fields: Readonly<Record<string, unknown>> }[]
  }
  return new Map(records.map(({ fields }) => [String(fields['name']), fields]))
}

const askColumns = (
  { page, url }: Bakery,
  table: string,
  columns: readonly string[]
): Promise<APIResponse> =>
  page.request.post(`${url}/api/tables/${table}/records/import/columns`, { data: { columns } })

/** APP-CSV-MAPPING-024 */
const expectAppsWordsProposed = async (bakery: Bakery): Promise<void> => {
  const { page } = bakery
  // GIVEN: a list headed as the old tool heads it, in capitals and without its accents for one
  await showColumns(
    bakery,
    [
      'Nom complet,SOCIETE,Courriel,Origine,Remarques,Pointure',
      'Odile Marchetti,Hôtel du Lac,odile@lac.example,salon,Livrer avant 7 h,38',
      'Bruno Keller,Kiosque Vert,bruno@kiosque.example,Bouche à oreille,,44',
      'Ana Ruiz,,ana@ruiz.example,Website,,40',
    ].join('\n')
  )

  // THEN: each column is proposed for the field the app says it is, and a size of shoe for none
  await expect(fieldOf(page, 'Nom complet')).toHaveValue('name')
  await expect(fieldOf(page, 'SOCIETE')).toHaveValue('company')
  await expect(fieldOf(page, 'Courriel')).toHaveValue('email')
  await expect(fieldOf(page, 'Origine')).toHaveValue('source')
  await expect(fieldOf(page, 'Remarques')).toHaveValue('notes')
  await expect(fieldOf(page, 'Pointure')).toHaveValue(SKIPPED)

  // AND: each value of the choice is already set to the option its word means
  const met = importDialog(page).getByRole('group', { name: /How we met/ })
  await expect(met.getByRole('combobox', { name: 'salon' })).toHaveValue('Trade fair')
  await expect(met.getByRole('combobox', { name: 'Bouche à oreille' })).toHaveValue('Word of mouth')

  // WHEN: she decides otherwise for one column and one value, then imports
  await fieldOf(page, 'Remarques').selectOption(SKIPPED)
  await met.getByRole('combobox', { name: 'salon' }).selectOption('Website')
  await importRows(page, 3)

  // THEN: the rest is as proposed, and her two choices are followed
  const held = await customers(bakery)
  expect(held.get('Odile Marchetti')).toMatchObject({
    company: 'Hôtel du Lac',
    email: 'odile@lac.example',
    source: 'Website',
  })
  expect(held.get('Odile Marchetti')?.['notes'] ?? '').toBe('')
  expect(held.get('Bruno Keller')).toMatchObject({ source: 'Word of mouth' })
  expect(held.get('Ana Ruiz')).toMatchObject({ source: 'Website' })
}

/** APP-CSV-MAPPING-025 */
const expectWholeNames = async (bakery: Bakery): Promise<void> => {
  const { page } = bakery
  // GIVEN: a list that keeps the last name first, with one person known by each half alone
  const file = [
    'Nom,Société,Prénom',
    'Marchetti,Hôtel du Lac,Odile',
    'Keller,Kiosque Vert,',
    ',Halles Saint-Just,Ana',
  ].join('\n')

  // WHEN: she reaches the columns
  await showColumns(bakery, file)

  // THEN: both halves go to the one name, which says the order they are put together in
  await expect(fieldOf(page, 'Nom')).toHaveValue('name')
  await expect(fieldOf(page, 'Prénom')).toHaveValue('name')
  await expect(columnOf(page, 'Nom')).toContainText('Put together: Prénom + Nom')
  await expect(columnOf(page, 'Prénom')).toContainText('Put together: Prénom + Nom')
  await expect(columnOf(page, 'Société')).not.toContainText('Put together')

  // WHEN: she imports as proposed
  await importRows(page, 3)

  // THEN: everybody has their whole name, and a lone half has no stray space
  expect([...(await customers(bakery)).keys()].toSorted()).toEqual([
    'Ana',
    'Keller',
    'Odile Marchetti',
  ])

  // WHEN: the same file is read on the French page
  await showColumns(bakery, file, { path: '/clients', open: 'Importer', next: 'Suivant' })

  // THEN: it says it in French
  await expect(columnOf(page, 'Prénom')).toContainText('Réunis : Prénom + Nom')

  // WHEN: a file has the whole name beside its halves
  await showColumns(bakery, 'Prénom,Nom,Nom complet\nOdile,Marchetti,Dr Odile Marchetti')

  // THEN: the whole name is taken, and the halves are left on Skip
  await expect(fieldOf(page, 'Nom complet')).toHaveValue('name')
  await expect(fieldOf(page, 'Prénom')).toHaveValue(SKIPPED)
  await expect(fieldOf(page, 'Nom')).toHaveValue(SKIPPED)
}

/** APP-CSV-MAPPING-026 */
const expectColumnsPutTogetherByHand = async (bakery: Bakery): Promise<void> => {
  const { page } = bakery
  // GIVEN: a file with two remarks and two days
  await showColumns(
    bakery,
    [
      'Name,Allergies,Delivery,First order,Born on',
      'Odile Marchetti,No nuts,Back door,2026-01-05,1980-04-12',
    ].join('\n')
  )

  // WHEN: she gives both remarks to the notes, and both days to the birthday
  await fieldOf(page, 'Allergies').selectOption('notes')
  await fieldOf(page, 'Delivery').selectOption('notes')
  await fieldOf(page, 'First order').selectOption('birthday')
  await fieldOf(page, 'Born on').selectOption('birthday')

  // THEN: the notes take both, in the order of the file, and the birthday only the last one given
  await expect(columnOf(page, 'Delivery')).toContainText('Put together: Allergies + Delivery')
  await expect(fieldOf(page, 'First order')).toHaveValue(SKIPPED)
  await expect(fieldOf(page, 'Born on')).toHaveValue('birthday')

  // AND: the customer is imported so
  await importRows(page, 1)
  const odile = (await customers(bakery)).get('Odile Marchetti')
  expect(odile?.['notes']).toBe('No nuts Back door')
  expect(String(odile?.['birthday'])).toContain('1980-04-12')
}

/** APP-CSV-MAPPING-027 */
const expectOnlyHerFieldsNamed = async (bakery: Bakery): Promise<void> => {
  const { page, url } = bakery
  const columns = ['Nom complet', 'Encours', 'Solde', 'credit_note', 'Credit note', 'Balance']

  // GIVEN: the owner, who may fill every field, is told of each
  const toOwner = await askColumns(bakery, 'customers', columns.slice(0, 3))
  expect(toOwner.status(), await toOwner.text()).toBe(200)
  expect(((await toOwner.json()) as { columns: unknown }).columns).toEqual([
    { field: 'name' },
    { field: 'credit_note' },
    { field: 'balance' },
  ])
  const ownerRefused = await askColumns(bakery, 'nothing-here', ['Nom'])
  expect(ownerRefused.status()).toBe(404)

  // WHEN: the assistant, who reads no credit note and changes no balance, asks
  await page.context().clearCookies()
  const joined = await page.request.post(`${url}/api/auth/sign-up/email`, {
    data: { email: ASSISTANT, password: PASSWORD, name: 'Ilias Benali' },
    headers: { origin: url },
  })
  expect(joined.ok(), await joined.text()).toBe(true)
  await signInAs(bakery, ASSISTANT)
  const toAssistant = await askColumns(bakery, 'customers', columns)

  // THEN: she is told of the name and of neither other field, however the column spells it
  expect(toAssistant.status(), await toAssistant.text()).toBe(200)
  expect(await toAssistant.json()).toEqual({
    columns: [{ field: 'name' }, {}, {}, {}, {}, {}],
    options: [],
  })

  // AND: about a table she may not add to, she is answered as her import would be
  const asked = await askColumns(bakery, 'suppliers', ['Name'])
  const imported = await page.request.post(`${url}/api/tables/suppliers/records/import`, {
    data: { records: [{ fields: { name: 'Moulin Bleu' } }] },
  })
  expect(imported.ok()).toBe(false)
  expect(asked.status()).toBe(imported.status())
  expect(await asked.text()).not.toContain('"field"')
}

/** APP-CSV-MAPPING-028 */
const expectWordsReadEachTime = async (bakery: Bakery): Promise<void> => {
  const { page, dir } = bakery
  const file =
    'Raison du contact,Société,Email Address\nGâteau de mariage,Hôtel du Lac,a@lac.example'

  // GIVEN: a column no word names
  await showColumns(bakery, file)
  await expect(fieldOf(page, 'Raison du contact')).toHaveValue(SKIPPED)
  await expect(fieldOf(page, 'Société')).toHaveValue('company')

  // WHEN: its word is added to the file while the app runs
  await writeFile(
    join(dir, 'import.yaml'),
    WORDS.replace('notes: [remarques]', 'notes: [remarques, raison du contact]'),
    'utf-8'
  )
  await showColumns(bakery, file)

  // THEN: the next import proposes it
  await expect(fieldOf(page, 'Raison du contact')).toHaveValue('notes')

  // WHEN: the file is broken by a slip of the hand
  await writeFile(join(dir, 'import.yaml'), 'words: [this is, not: a list of words', 'utf-8')
  await showColumns(bakery, file)

  // THEN: the columns are matched by the names and labels of the fields, and the import still works
  await expect(fieldOf(page, 'Email Address')).toHaveValue('email')
  await expect(fieldOf(page, 'Raison du contact')).toHaveValue(SKIPPED)
  await expect(fieldOf(page, 'Société')).toHaveValue(SKIPPED)
}

// ─── The labels of the fields, in every language of the app ──────────────────

/** A joinery's quotes: each field named in English for the database, and labelled in two languages. */
const QUOTES_APP = {
  name: 'atelier-nord-quotes',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  languages: {
    default: 'en',
    supported: [
      { code: 'en', locale: 'en-GB', label: 'English', direction: 'ltr' },
      { code: 'fr', locale: 'fr-FR', label: 'Français', direction: 'ltr' },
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
        { id: 1, name: 'number', type: 'single-line-text', label: '$t:quotes.number' },
        {
          id: 2,
          name: 'amount_excl_tax',
          type: 'currency',
          label: '$t:quotes.amount',
          currency: 'EUR',
        },
        {
          id: 3,
          name: 'status',
          type: 'single-select',
          label: '$t:quotes.status',
          options: ['Draft', 'Sent', 'Signed'],
        },
        { id: 4, name: 'sent_on', type: 'date', label: '$t:quotes.sent' },
        { id: 5, name: 'sales_rep', type: 'single-line-text', label: '$t:quotes.rep' },
        { id: 6, name: 'notes', type: 'long-text', label: '$t:quotes.notes' },
      ],
    },
  ],
  pages: [
    {
      name: 'quotes',
      path: '/quotes',
      meta: { title: 'Quotes', description: 'Workshop quotes' },
      components: [
        { type: 'button', content: 'Import', action: { action: 'openImport', table: 'quotes' } },
        { type: 'table', dataSource: { table: 'quotes' } },
      ],
    },
  ],
} as const

/** Start the joinery's app and sign somebody in to it. */
const openJoinery = async ({
  startServerWithSchema,
  createAuthenticatedUser,
}: Pick<ServerFixtures, 'startServerWithSchema'> & {
  readonly createAuthenticatedUser: (data: { email: string; password: string }) => Promise<unknown>
}): Promise<void> => {
  await startServerWithSchema(QUOTES_APP)
  await createAuthenticatedUser({ email: 'camille@atelier-nord.example', password: PASSWORD })
}

/** Import one quote as proposed, expecting `fields` for its columns, and read it back by its number. */
const importedAsProposed = async (
  page: Page,
  [headers, row]: readonly [string, string],
  fields: readonly string[]
): Promise<Readonly<Record<string, unknown>>> => {
  await showColumns({ page, url: '', dir: '' }, `${headers}\n${row}`, {
    path: '/quotes',
    open: 'Import',
    next: 'Next',
  })
  for (const [index, header] of headers.split(',').entries()) {
    await expect(fieldOf(page, header), header).toHaveValue(fields[index]!)
  }
  await importRows(page, 1)
  const listed = await page.request.get('/api/tables/quotes/records?limit=100')
  const { records } = (await listed.json()) as {
    readonly records: readonly { readonly fields: Readonly<Record<string, unknown>> }[]
  }
  const stored = records.find((record) => record.fields['number'] === row.split(',')[0])
  expect(stored, `${row} is stored`).toBeDefined()
  return stored!.fields
}

/** APP-CSV-MAPPING-010 */
const expectLabelsOfAnyLanguage = async (page: Page): Promise<void> => {
  const stored = await importedAsProposed(
    page,
    [
      'Numéro,Montant HT,Statut,Date envoi,Commercial,Remarques',
      'DV-2025-0418,12480,Signed,2025-10-14,Camille Roux,Pose prévue en novembre',
    ],
    ['number', 'amount_excl_tax', 'status', 'sent_on', 'sales_rep', 'notes']
  )
  expect(Number(stored['amount_excl_tax'])).toBe(12_480)
  expect(String(stored['sent_on'])).toContain('2025-10-14')
  expect(stored).toMatchObject({
    status: 'Signed',
    sales_rep: 'Camille Roux',
    notes: 'Pose prévue en novembre',
  })
}

/** APP-CSV-MAPPING-011 */
const expectLabelWithoutItsAccents = async (page: Page): Promise<void> => {
  const stored = await importedAsProposed(
    page,
    ['Numero,Statut', 'DV-2025-0419,Sent'],
    ['number', 'status']
  )
  expect(stored['status']).toBe('Sent')
}

/** APP-CSV-MAPPING-012 */
const expectLabelInAnotherCase = async (page: Page): Promise<void> => {
  const stored = await importedAsProposed(
    page,
    ['NUMÉRO,montant ht,date ENVOI', 'DV-2025-0421,3150,2025-11-03'],
    ['number', 'amount_excl_tax', 'sent_on']
  )
  expect(Number(stored['amount_excl_tax'])).toBe(3150)
  expect(String(stored['sent_on'])).toContain('2025-11-03')
}

/** APP-CSV-MAPPING-013 */
const expectUnknownColumnSkipped = async (page: Page): Promise<void> => {
  const stored = await importedAsProposed(
    page,
    ['Numéro,Code chantier', 'DV-2025-0422,CH-7781'],
    ['number', SKIPPED]
  )
  expect(Object.values(stored)).not.toContain('CH-7781')
}

test.describe('US-PAGES-DATA-COMPONENTS-CSV-IMPORT-EXPORT-008: Columns known by other names', () => {
  test(
    'APP-CSV-MAPPING-010: a CSV header equal to a field’s label in any language the app declares is mapped to that field, even on a page in another language',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, createAuthenticatedUser }) => {
      // GIVEN: An English page of a bilingual app and headers that are the French labels
      // WHEN: The reader reaches the columns and imports
      // THEN: Every column maps to the field its label names, and the record stores each value
      await openJoinery({ startServerWithSchema, createAuthenticatedUser })
      await expectLabelsOfAnyLanguage(page)
    }
  )

  test(
    'APP-CSV-MAPPING-011: a CSV header that spells a field’s label without its accents is mapped to that field',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, createAuthenticatedUser }) => {
      // GIVEN: A header "Numero" for the field labelled "Numéro"
      // WHEN: The reader reaches the columns and imports
      // THEN: The column maps to that field and both quotes keep their number
      await openJoinery({ startServerWithSchema, createAuthenticatedUser })
      await expectLabelWithoutItsAccents(page)
    }
  )

  test(
    'APP-CSV-MAPPING-012: a CSV header that spells a field’s label in another case is mapped to that field',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, createAuthenticatedUser }) => {
      // GIVEN: Headers "NUMÉRO", "montant ht" and "date ENVOI"
      // WHEN: The reader reaches the columns and imports
      // THEN: Each column maps to the field whose label it spells
      await openJoinery({ startServerWithSchema, createAuthenticatedUser })
      await expectLabelInAnotherCase(page)
    }
  )

  test(
    'APP-CSV-MAPPING-013: a CSV header matching no field name and no field label in any language stays on Skip, beside a labelled header that maps',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, createAuthenticatedUser }) => {
      // GIVEN: Headers "Numéro" and "Code chantier"
      // WHEN: The reader reaches the columns and imports
      // THEN: "Numéro" maps, "Code chantier" stays on Skip and its value is stored nowhere
      await openJoinery({ startServerWithSchema, createAuthenticatedUser })
      await expectUnknownColumnSkipped(page)
    }
  )

  test(
    'APP-CSV-MAPPING-024: should propose each column for the field the app says it is, and each value of a choice for its option',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page }) => {
      // GIVEN: an app that says what its fields and choices are called elsewhere, and a file headed with those words
      // WHEN: the reader reaches the columns, changes two matches and imports
      // THEN: every match is proposed, hers are followed and an unknown column is left out, as expectAppsWordsProposed asserts
      await withBakery(page, (bakery) => expectAppsWordsProposed(bakery))
    }
  )

  test(
    'APP-CSV-MAPPING-025: should put a first and a last name together in the order the app gives, and take the whole name when the file has it',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page }) => {
      // GIVEN: an app whose people have one name, and a file with the last name first
      // WHEN: the reader reaches the columns and imports as proposed
      // THEN: everybody is filed under their whole name, as expectWholeNames asserts
      await withBakery(page, (bakery) => expectWholeNames(bakery))
    }
  )

  test(
    'APP-CSV-MAPPING-026: should join two columns given to one text, and keep one column for any other field',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page }) => {
      // GIVEN: a file with two remarks and two days
      // WHEN: the reader gives both remarks to the notes and both days to the birthday
      // THEN: the notes hold both and the birthday the last one given, as expectColumnsPutTogetherByHand asserts
      await withBakery(page, (bakery) => expectColumnsPutTogetherByHand(bakery))
    }
  )

  test(
    'APP-CSV-MAPPING-027: should name to a member only the fields she may fill, and answer about a table she may not add to as her import would be',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page }) => {
      // GIVEN: a field the assistant may not read, another she may not change, and words naming both
      // WHEN: she asks what the columns of a file are
      // THEN: neither is in the answer, as expectOnlyHerFieldsNamed asserts
      await withBakery(page, (bakery) => expectOnlyHerFieldsNamed(bakery))
    }
  )

  test(
    'APP-CSV-MAPPING-028: should follow the words as they stand at each import, and do without a file it cannot read',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page }) => {
      // GIVEN: a running app, and a column none of its words names
      // WHEN: the word is added, then the file is broken
      // THEN: the next import follows each change with no restart, as expectWordsReadEachTime asserts
      await withBakery(page, (bakery) => expectWordsReadEachTime(bakery))
    }
  )

  test(
    'APP-CSV-OTHER-NAMES-REGRESSION: a list headed in the words of another tool is brought in with everyone’s whole name',
    { tag: ['@regression', '@domain:pages'] },
    async ({ page, startServerWithSchema, createAuthenticatedUser }) => {
      test.setTimeout(180_000)

      // Each step counts the people of an app nobody has imported into yet
      await test.step('APP-CSV-MAPPING-024: propose the fields and the options the app’s words name', async () => {
        await withBakery(page, expectAppsWordsProposed)
      })

      await test.step('APP-CSV-MAPPING-025: put a first and a last name together', async () => {
        await withBakery(page, expectWholeNames)
      })

      await test.step('APP-CSV-MAPPING-026: join two columns given to one text', async () => {
        await withBakery(page, expectColumnsPutTogetherByHand)
      })

      await test.step('APP-CSV-MAPPING-027: name only the fields she may fill', async () => {
        await withBakery(page, expectOnlyHerFieldsNamed)
      })

      await test.step('APP-CSV-MAPPING-028: follow the words as they stand at each import', async () => {
        await withBakery(page, expectWordsReadEachTime)
      })

      // The labels are in the config: four files into one app
      await openJoinery({ startServerWithSchema, createAuthenticatedUser })

      await test.step('APP-CSV-MAPPING-010: match a header to a label in any language of the app', () =>
        expectLabelsOfAnyLanguage(page))

      await test.step('APP-CSV-MAPPING-011: match a label typed without its accents', () =>
        expectLabelWithoutItsAccents(page))

      await test.step('APP-CSV-MAPPING-012: match a label typed in another case', () =>
        expectLabelInAnotherCase(page))

      await test.step('APP-CSV-MAPPING-013: leave a column nothing names on Skip', () =>
        expectUnknownColumnSkipped(page))
    }
  )
})
