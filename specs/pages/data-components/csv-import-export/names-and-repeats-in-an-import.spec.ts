/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { readFile } from 'node:fs/promises'
import { test, expect, emptyAppTables } from '@/specs/fixtures'
import type { AppEncoded } from '@/domain/models/app'
import type { AuthResult, ServerFixtures, SignUpData } from '@/specs/fixtures'
import type { TenantAppOptions, TenantScene } from '@/specs/fixtures/organizations'
import type { APIRequestContext, Page } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * E2E specs for a spreadsheet imported from the app's own Import button: the
 * names it gives become links, and importing it again adds nobody twice.
 *
 * Source story: docs/user-stories/as-end-user/pages/data-components/csv-import-export.md
 *   → US-PAGES-DATA-COMPONENTS-CSV-IMPORT-EXPORT-005
 * Decision: DEC-2124
 *
 * The wizard itself (its steps, mapping, errors and the choices a reader makes
 * by hand) is `import-workflow.spec.ts`'s. This file is a story of its own and
 * takes the wizard's default: no spec here touches the three choices.
 *
 * Each body is hoisted, so that its @spec and its step in the regression are the
 * same assertions. The check step and the result are read through
 * `data-import-outcome` and `data-import-link`, never through their words.
 */

// ─── An address book: contacts tied to companies ────────────────────────────

/** What a criterion about a contacts file is given. */
interface AddressBookContext {
  readonly page: Page
  readonly startServerWithSchema: ServerFixtures['startServerWithSchema']
  readonly createAuthenticatedUser: (data?: Partial<SignUpData>) => Promise<AuthResult>
  readonly executeQuery: ServerFixtures['executeQuery']
}

/** What a reader whose rights are the subject is given. */
interface MemberContext extends Pick<
  AddressBookContext,
  'page' | 'startServerWithSchema' | 'executeQuery'
> {
  readonly createAuthenticatedMember: ServerFixtures['createAuthenticatedMember']
}

type TableConfig = NonNullable<AppEncoded['tables']>[number]
type FieldConfig = TableConfig['fields'][number]

const SIGNED_IN = {
  read: 'authenticated',
  create: 'authenticated',
  update: 'authenticated',
  delete: 'authenticated',
} as const

/** A page holding an Import button and the grid of the table it fills. */
const importPage = (table: string, title: string) => ({
  name: table,
  path: `/${table}`,
  meta: { lang: 'en-GB', title, description: `${title} of the workshop` },
  components: [
    {
      type: 'button' as const,
      content: 'Import',
      action: { action: 'openImport' as const, table },
    },
    { type: 'table' as const, dataSource: { table, mode: 'list' as const } },
  ],
})

/**
 * A workshop's address book. No field is unique and none but the name is
 * required, as in an app where a contact may have no email.
 */
const addressBookApp = ({
  companyFields = [],
  companyRules = {},
  contactFields = [],
  contactRules = {},
}: {
  readonly companyFields?: readonly FieldConfig[]
  readonly companyRules?: Partial<TableConfig>
  readonly contactFields?: readonly FieldConfig[]
  readonly contactRules?: Partial<TableConfig>
} = {}) => ({
  name: 'workshop-address-book',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [
    {
      id: 1,
      name: 'companies',
      label: 'Company',
      labelPlural: 'Companies',
      permissions: SIGNED_IN,
      fields: [
        { id: 1, name: 'name', type: 'single-line-text' as const, label: 'Name', required: true },
        { id: 2, name: 'city', type: 'single-line-text' as const, label: 'City' },
        { id: 3, name: 'website', type: 'single-line-text' as const, label: 'Website' },
        ...companyFields,
      ],
      ...companyRules,
    },
    {
      id: 2,
      name: 'contacts',
      label: 'Contact',
      labelPlural: 'Contacts',
      permissions: SIGNED_IN,
      fields: [
        { id: 1, name: 'name', type: 'single-line-text' as const, label: 'Name', required: true },
        { id: 2, name: 'email', type: 'email' as const, label: 'Email' },
        { id: 3, name: 'job', type: 'single-line-text' as const, label: 'Job' },
        {
          id: 4,
          name: 'company',
          type: 'relationship' as const,
          label: 'Company',
          relatedTable: 'companies',
          relationType: 'many-to-one' as const,
          displayField: 'name',
        },
        ...contactFields,
      ],
      ...contactRules,
    },
  ],
  pages: [importPage('contacts', 'Contacts'), importPage('companies', 'Companies')],
})

/** An app where a member adds contacts, and only an admin companies or changes. */
const ADDS_CONTACTS_ONLY = addressBookApp({
  companyRules: { permissions: { ...SIGNED_IN, create: ['admin'] } },
  contactRules: { permissions: { ...SIGNED_IN, update: ['admin'] } },
})

const SHARED_OPENLY = {
  rowLevelPermissions: {
    read: { when: { field: 'sharing', operator: 'eq', value: 'open' } },
  },
} as const

/** An app whose rule hides from everybody a company or a contact not shared openly. */
const HIDES_SOME_RECORDS = addressBookApp({
  companyFields: [
    { id: 4, name: 'sharing', type: 'single-line-text', label: 'Sharing', default: 'open' },
  ],
  companyRules: SHARED_OPENLY,
  contactFields: [
    { id: 5, name: 'sharing', type: 'single-line-text', label: 'Sharing', default: 'open' },
    { id: 6, name: 'badge', type: 'single-line-text', label: 'Badge', unique: true },
  ],
  contactRules: SHARED_OPENLY,
})

const OFFICE = { email: 'office@workshop.example', password: 'Pass1234!' }

const importDialog = (page: Page) => page.getByRole('dialog')

/** Open a table's page, drop a file into its import and stop on the check step. */
async function checkFile(page: Page, table: string, csv: string): Promise<void> {
  await page.goto(`/${table}`)
  await page.getByRole('button', { name: 'Import' }).click()
  const dialog = importDialog(page)
  const chooser = page.waitForEvent('filechooser')
  await dialog.getByText(/^browse/i).click()
  await (
    await chooser
  ).setFiles({ name: `${table}.csv`, mimeType: 'text/csv', buffer: Buffer.from(csv) })
  await dialog.getByRole('button', { name: 'Next' }).click()
  await expect(dialog.getByRole('table', { name: 'Column mapping' })).toBeVisible()
  await dialog.getByRole('button', { name: 'Next' }).click()
  await expect(dialog.getByRole('radio').first()).toBeVisible()
}

/** Import what the check step shows, choosing nothing, and wait for the result. */
async function importChecked(page: Page): Promise<void> {
  const dialog = importDialog(page)
  await dialog.getByRole('button', { name: /^import/i }).click()
  await expect(dialog.getByRole('button', { name: 'Done' })).toBeVisible({ timeout: 20_000 })
}

/** Import a file from end to end, choosing nothing. */
async function importFile(page: Page, table: string, csv: string): Promise<void> {
  await checkFile(page, table, csv)
  await importChecked(page)
}

/** One count of the check step or of the result. */
const outcome = (
  page: Page,
  name: 'added' | 'already-here' | 'completed' | 'kept' | 'left-out' | 'failed'
) => importDialog(page).locator(`[data-import-outcome="${name}"]`)

/** What the check step or the result says of one link. */
const linkOutcome = (page: Page, field: string) =>
  importDialog(page).locator(`[data-import-link="${field}"]`)

/** The lines of the report offered beside the result, its header left out. */
async function reportedRows(page: Page): Promise<readonly string[]> {
  const download = page.waitForEvent('download')
  await importDialog(page)
    .getByRole('link', { name: /download.*report/i })
    .click()
  const report = await (await download).path().then((path) => readFile(path!, 'utf-8'))
  return report.trim().split('\n').slice(1)
}

type Query = ServerFixtures['executeQuery']

/** Every contact with the name of its company, as `Claire Fontaine: Durand & Fils`. */
async function contactsWithCompany(executeQuery: Query): Promise<readonly string[]> {
  const { rows } = await executeQuery(
    'SELECT p.name AS person, c.name AS company FROM contacts p ' +
      'LEFT JOIN companies c ON c.id = p.company'
  )
  return rows
    .map((row: Record<string, unknown>) => `${row['person']}: ${row['company'] ?? 'none'}`)
    .sort()
}

/** Every contact with its email and job, as `Claire Fontaine, claire@…, Buyer`. */
async function contactsWithDetails(executeQuery: Query): Promise<readonly string[]> {
  const { rows } = await executeQuery('SELECT name, email, job FROM contacts')
  return rows
    .map(
      (row: Record<string, unknown>) =>
        `${row['name']}, ${row['email'] || 'none'}, ${row['job'] || 'none'}`
    )
    .sort()
}

async function namesIn(executeQuery: Query, table: string): Promise<readonly string[]> {
  const { rows } = await executeQuery(`SELECT name FROM ${table}`)
  return rows.map((row: Record<string, unknown>) => String(row['name'])).sort()
}

const expectNamesTiedToCompanies = async ({
  page,
  startServerWithSchema,
  createAuthenticatedUser,
  executeQuery,
}: AddressBookContext): Promise<void> => {
  // GIVEN: three companies, and a contacts file that writes them its own way
  await startServerWithSchema(addressBookApp())
  await createAuthenticatedUser(OFFICE)
  await executeQuery(
    "INSERT INTO companies (name, city) VALUES ('Électricité Moreau', 'Lille'), ('Durand & Fils', 'Rennes'), ('Nordic Timber', 'Oslo')"
  )
  await checkFile(
    page,
    'contacts',
    'Name,Email,Company\n' +
      'Claire Fontaine,claire@moreau.example,electricite  MOREAU\n' +
      'Hugo Petit,hugo@durand.example,Durand-Fils\n' +
      'Ingrid Solberg,ingrid@timber.example,Nordic Timber'
  )
  const documents: string[] = []
  page.on('request', (request) => {
    if (request.resourceType() === 'document') documents.push(request.url())
  })

  // WHEN: she imports it as mapped
  await importChecked(page)

  // THEN: each contact is tied to its company, and no company was added
  await expect
    .poll(() => contactsWithCompany(executeQuery))
    .toEqual([
      'Claire Fontaine: Électricité Moreau',
      'Hugo Petit: Durand & Fils',
      'Ingrid Solberg: Nordic Timber',
    ])
  expect(await namesIn(executeQuery, 'companies')).toHaveLength(3)

  // AND: the grid behind shows it, on the page she was already on
  await importDialog(page).getByRole('button', { name: 'Done' }).click()
  await expect(page.getByRole('row').filter({ hasText: 'Claire Fontaine' })).toContainText(
    'Électricité Moreau'
  )
  expect(documents).toEqual([])
}

const expectUnknownCompanyAddedOnce = async ({
  page,
  startServerWithSchema,
  createAuthenticatedUser,
  executeQuery,
}: AddressBookContext): Promise<void> => {
  // GIVEN: one company in the app, and a file naming another on two rows, in
  // two spellings, beside a contact with no company
  await startServerWithSchema(addressBookApp())
  await createAuthenticatedUser(OFFICE)
  await executeQuery("INSERT INTO companies (name, city) VALUES ('Nordic Timber', 'Oslo')")

  // WHEN: she imports the file
  await importFile(
    page,
    'contacts',
    'Name,Email,Company\n' +
      'Claire Fontaine,claire@moreau.example,Électricité Moreau\n' +
      'Hugo Petit,hugo@moreau.example,electricite moreau\n' +
      'Ingrid Solberg,ingrid@timber.example,Nordic Timber\n' +
      'Yanis Haddad,yanis@home.example,'
  )

  // THEN: three contacts are tied, and the one with an empty cell to none
  await expect
    .poll(() => contactsWithCompany(executeQuery))
    .toEqual([
      'Claire Fontaine: Électricité Moreau',
      'Hugo Petit: Électricité Moreau',
      'Ingrid Solberg: Nordic Timber',
      'Yanis Haddad: none',
    ])

  // AND: the company was added once, as first written, by its name only
  const { rows } = await executeQuery('SELECT name, city, website FROM companies ORDER BY id')
  expect(rows).toEqual([
    { name: 'Nordic Timber', city: 'Oslo', website: null },
    { name: 'Électricité Moreau', city: null, website: null },
  ])

  // AND: the result counts three contacts tied and one company added
  await expect(linkOutcome(page, 'company')).toContainText('3')
  await expect(linkOutcome(page, 'company')).toContainText('1')
}

const expectSharedNameTiesNeither = async ({
  page,
  startServerWithSchema,
  createAuthenticatedUser,
  executeQuery,
}: AddressBookContext): Promise<void> => {
  // GIVEN: two companies called Horizon, in two cities
  await startServerWithSchema(addressBookApp())
  await createAuthenticatedUser(OFFICE)
  await executeQuery(
    "INSERT INTO companies (name, city) VALUES ('Horizon', 'Lyon'), ('Horizon', 'Nantes'), ('Nordic Timber', 'Oslo')"
  )

  // WHEN: a file names Horizon for one contact and Nordic Timber for another
  await importFile(
    page,
    'contacts',
    'Name,Email,Company\n' +
      'Claire Fontaine,claire@horizon.example,Horizon\n' +
      'Ingrid Solberg,ingrid@timber.example,Nordic Timber'
  )

  // THEN: both contacts land, and only the one named without doubt is tied
  await expect
    .poll(() => contactsWithCompany(executeQuery))
    .toEqual(['Claire Fontaine: none', 'Ingrid Solberg: Nordic Timber'])
  expect(await namesIn(executeQuery, 'companies')).toEqual(['Horizon', 'Horizon', 'Nordic Timber'])

  // AND: the report keeps the name and says that two companies share it
  const reported = await reportedRows(page)
  expect(reported).toHaveLength(1)
  expect(reported[0]).toContain('Claire Fontaine')
  expect(reported[0]).toContain('Horizon')
  expect(reported[0]).toMatch(/\b(two|2)\b/i)
}

const expectPeopleOfTheFileTiedToEachOther = async ({
  page,
  startServerWithSchema,
  createAuthenticatedUser,
  executeQuery,
}: AddressBookContext): Promise<void> => {
  // GIVEN: contacts whose manager is another contact, and an empty app
  await startServerWithSchema(
    addressBookApp({
      contactFields: [
        {
          id: 5,
          name: 'manager',
          type: 'relationship',
          label: 'Manager',
          relatedTable: 'contacts',
          relationType: 'many-to-one',
          displayField: 'name',
        },
      ],
    })
  )
  await createAuthenticatedUser(OFFICE)

  // WHEN: a file names a manager who stands further down, and one further up
  await importFile(
    page,
    'contacts',
    'Name,Email,Manager\n' +
      'Karim Benali,karim@workshop.example,Sophie Lambert\n' +
      'Sophie Lambert,sophie@workshop.example,\n' +
      'Tom Keller,tom@workshop.example,SOPHIE LAMBERT'
  )

  // THEN: each is tied to the person of that row, and three people are stored
  await expect
    .poll(async () => {
      const { rows } = await executeQuery(
        'SELECT p.name AS person, m.name AS manager, m.email AS email FROM contacts p ' +
          'LEFT JOIN contacts m ON m.id = p.manager ORDER BY p.name'
      )
      return rows
    })
    .toEqual([
      { person: 'Karim Benali', manager: 'Sophie Lambert', email: 'sophie@workshop.example' },
      { person: 'Sophie Lambert', manager: null, email: null },
      { person: 'Tom Keller', manager: 'Sophie Lambert', email: 'sophie@workshop.example' },
    ])
}

const expectCheckNamesTheCompaniesToAdd = async ({
  page,
  startServerWithSchema,
  createAuthenticatedUser,
  executeQuery,
}: AddressBookContext): Promise<void> => {
  // GIVEN: one company in the app, and a file naming it twice and two others
  await startServerWithSchema(addressBookApp())
  await createAuthenticatedUser(OFFICE)
  await executeQuery("INSERT INTO companies (name, city) VALUES ('Nordic Timber', 'Oslo')")

  // WHEN: she reaches the check step
  await checkFile(
    page,
    'contacts',
    'Name,Email,Company\n' +
      'Ingrid Solberg,ingrid@timber.example,Nordic Timber\n' +
      'Lars Dahl,lars@timber.example,Nordic Timber\n' +
      'Claire Fontaine,claire@moreau.example,Électricité Moreau\n' +
      'Paulo Reis,paulo@port.example,Brasserie du Port'
  )

  // THEN: it counts the four contacts tied and names the two companies to add
  const link = linkOutcome(page, 'company')
  await expect(link).toContainText('4')
  await expect(link).toContainText('Électricité Moreau')
  await expect(link).toContainText('Brasserie du Port')
  // AND: the company the app holds is not among them
  await expect(link).not.toContainText('Nordic Timber')

  // WHEN: she leaves there
  await importDialog(page).getByRole('button', { name: 'Cancel' }).click()
  await expect(importDialog(page)).toHaveCount(0)

  // THEN: nothing was written
  expect(await namesIn(executeQuery, 'companies')).toEqual(['Nordic Timber'])
  expect(await namesIn(executeQuery, 'contacts')).toEqual([])
}

const expectNoCompanyAddedWithoutTheRight = async ({
  page,
  startServerWithSchema,
  createAuthenticatedMember,
  executeQuery,
}: MemberContext): Promise<void> => {
  // GIVEN: an app where only an admin adds companies, and a member at work
  await startServerWithSchema(ADDS_CONTACTS_ONLY)
  await executeQuery("INSERT INTO companies (name, city) VALUES ('Nordic Timber', 'Oslo')")
  await createAuthenticatedMember(OFFICE)

  // WHEN: she imports a contact of a company the app holds and one of another
  await importFile(
    page,
    'contacts',
    'Name,Email,Company\n' +
      'Ingrid Solberg,ingrid@timber.example,Nordic Timber\n' +
      'Paulo Reis,paulo@port.example,Brasserie du Port'
  )

  // THEN: both contacts land, the first tied, and no company was added
  await expect
    .poll(() => contactsWithCompany(executeQuery))
    .toEqual(['Ingrid Solberg: Nordic Timber', 'Paulo Reis: none'])
  expect(await namesIn(executeQuery, 'companies')).toEqual(['Nordic Timber'])

  // AND: the report keeps the name of the company she may not add
  const reported = await reportedRows(page)
  expect(reported).toHaveLength(1)
  expect(reported[0]).toContain('Paulo Reis')
  expect(reported[0]).toContain('Brasserie du Port')
}

const expectHiddenCompanyReadsAsUnknown = async ({
  page,
  startServerWithSchema,
  createAuthenticatedMember,
  executeQuery,
}: MemberContext): Promise<void> => {
  // GIVEN: a company under a rule that hides it from everybody, and one shown
  await startServerWithSchema(HIDES_SOME_RECORDS)
  await executeQuery(
    "INSERT INTO companies (id, name, sharing) VALUES (901, 'Falcon Holdings', 'closed'), (902, 'Nordic Timber', 'open')"
  )
  await createAuthenticatedMember(OFFICE)

  // WHEN: a member's file names the hidden one, the shown one and one no app holds
  await checkFile(
    page,
    'contacts',
    'Name,Email,Company\n' +
      'Ingrid Solberg,ingrid@timber.example,Nordic Timber\n' +
      'Rita Alves,rita@falcon.example,Falcon Holdings\n' +
      'Paulo Reis,paulo@port.example,Brasserie du Port'
  )

  // THEN: the check names both among the companies to add, and says no more of
  // the hidden one than of the other
  const link = linkOutcome(page, 'company')
  await expect(link).toContainText('Falcon Holdings')
  await expect(link).toContainText('Brasserie du Port')
  await expect(link).not.toContainText('Nordic Timber')

  // WHEN: she imports
  await importChecked(page)

  // THEN: her contact is tied to a company of her own, never to the hidden one
  await expect.poll(() => namesIn(executeQuery, 'contacts')).toHaveLength(3)
  const { rows } = await executeQuery(
    "SELECT company FROM contacts WHERE name IN ('Rita Alves', 'Paulo Reis')"
  )
  expect(rows).toHaveLength(2)
  for (const row of rows) {
    expect(row['company']).not.toBeNull()
    expect(Number(row['company'])).not.toBe(901)
  }
}

const expectCompanyMissingAFieldNotAdded = async ({
  page,
  startServerWithSchema,
  createAuthenticatedUser,
  executeQuery,
}: AddressBookContext): Promise<void> => {
  // GIVEN: companies that must carry a registration number
  await startServerWithSchema(
    addressBookApp({
      companyFields: [
        {
          id: 4,
          name: 'registration',
          type: 'single-line-text',
          label: 'Registration number',
          required: true,
        },
      ],
    })
  )
  await createAuthenticatedUser(OFFICE)
  await executeQuery(
    "INSERT INTO companies (name, registration) VALUES ('Nordic Timber', 'NO-918-204')"
  )

  // WHEN: she imports a contact of that company and one of a company nobody holds
  await importFile(
    page,
    'contacts',
    'Name,Email,Company\n' +
      'Ingrid Solberg,ingrid@timber.example,Nordic Timber\n' +
      'Paulo Reis,paulo@port.example,Brasserie du Port'
  )

  // THEN: both contacts land and no company without its number was added
  await expect
    .poll(() => contactsWithCompany(executeQuery))
    .toEqual(['Ingrid Solberg: Nordic Timber', 'Paulo Reis: none'])
  expect(await namesIn(executeQuery, 'companies')).toEqual(['Nordic Timber'])

  // AND: the report keeps the name and says which field is missing
  const reported = await reportedRows(page)
  expect(reported).toHaveLength(1)
  expect(reported[0]).toContain('Brasserie du Port')
  expect(reported[0]).toMatch(/registration/i)
}

/** An address book where a contact also looks after several companies. */
const LOOKS_AFTER_COMPANIES = addressBookApp({
  contactFields: [
    {
      id: 5,
      name: 'looks_after',
      type: 'relationship',
      label: 'Looks after',
      relatedTable: 'companies',
      relationType: 'many-to-many',
      displayField: 'name',
    },
  ],
})

/** Every contact with the names of the companies she looks after. */
async function contactsLookingAfter(page: Page): Promise<Readonly<Record<string, string>>> {
  const listed = async (table: string) => {
    const answer = await page.request.get(`/api/tables/${table}/records`)
    expect(answer.status(), await answer.text()).toBe(200)
    const { records } = (await answer.json()) as {
      readonly records: readonly {
        readonly id: string
        readonly fields: Readonly<Record<string, unknown>>
      }[]
    }
    return records
  }
  const companies = new Map(
    (await listed('companies')).map(({ id, fields }) => [String(id), String(fields['name'])])
  )
  return Object.fromEntries(
    (await listed('contacts')).map(({ fields }) => [
      String(fields['name']),
      ((fields['looks_after'] ?? []) as readonly unknown[])
        .map((id) => companies.get(String(id)) ?? `unknown ${String(id)}`)
        .sort()
        .join(' + '),
    ])
  )
}

const expectSeveralNamesInOneCellTied = async ({
  page,
  startServerWithSchema,
  createAuthenticatedUser,
  executeQuery,
}: AddressBookContext): Promise<void> => {
  // GIVEN: three companies, one whose own name holds a comma
  await startServerWithSchema(LOOKS_AFTER_COMPANIES)
  await createAuthenticatedUser(OFFICE)
  await executeQuery(
    "INSERT INTO companies (name, city) VALUES ('Nordic Timber', 'Oslo'), ('Moreau', 'Lille'), ('Durand, Petit & Fils', 'Rennes')"
  )

  // WHEN: she imports a file that names two companies in one cell, cut by a
  // comma as the export of this app cuts them, or by a semicolon
  await importFile(
    page,
    'contacts',
    'Name,Email,Looks after\n' +
      'Claire Fontaine,claire@workshop.example,"Nordic Timber, Moreau"\n' +
      'Hugo Petit,hugo@workshop.example,Moreau; Brasserie du Port\n' +
      'Ingrid Solberg,ingrid@workshop.example,"Durand, Petit & Fils"'
  )

  // THEN: each contact looks after every company of its cell, and a name that
  // holds a comma stays one name
  await expect
    .poll(() => contactsLookingAfter(page))
    .toEqual({
      'Claire Fontaine': 'Moreau + Nordic Timber',
      'Hugo Petit': 'Brasserie du Port + Moreau',
      'Ingrid Solberg': 'Durand, Petit & Fils',
    })

  // AND: only the company nobody held was added, under its own name
  expect(await namesIn(executeQuery, 'companies')).toEqual([
    'Brasserie du Port',
    'Durand, Petit & Fils',
    'Moreau',
    'Nordic Timber',
  ])
}

/**
 * The same address book, read in English or in French, where a company also
 * needs its registration number. Nothing on screen may show a technical name.
 */
const BILINGUAL_ADDRESS_BOOK = {
  ...addressBookApp({
    companyFields: [
      {
        id: 4,
        name: 'reg_no',
        type: 'single-line-text',
        label: '$t:companies.registration',
        required: true,
      },
    ],
    companyRules: { label: '$t:companies.one', labelPlural: '$t:companies.many' },
  }),
  languages: {
    default: 'en',
    supported: [
      { code: 'en', locale: 'en-GB', label: 'English', direction: 'ltr' as const },
      { code: 'fr', locale: 'fr-FR', label: 'Français', direction: 'ltr' as const },
    ],
    translations: {
      en: {
        'companies.one': 'Company',
        'companies.many': 'Companies',
        'companies.registration': 'Registration number',
      },
      fr: {
        'companies.one': 'Entreprise',
        'companies.many': 'Entreprises',
        'companies.registration': 'Numéro d’immatriculation',
      },
    },
  },
  pages: [
    {
      ...importPage('contacts', 'Contacts'),
      meta: { title: 'Contacts', description: 'Contacts of the workshop' },
    },
  ],
}

const expectTableAndFieldNamedAsThePageReads = async ({
  page,
  startServerWithSchema,
  createAuthenticatedUser,
}: Omit<AddressBookContext, 'executeQuery'>): Promise<void> => {
  // GIVEN: a French page, and companies that also need a registration number
  await startServerWithSchema(BILINGUAL_ADDRESS_BOOK)
  await createAuthenticatedUser(OFFICE)
  await page.goto('/fr/contacts')
  await page.getByRole('button', { name: 'Import' }).click()
  const dialog = importDialog(page)

  // WHEN: a file names a company the app does not hold, and she reaches the check
  await dialog.locator('input[type="file"]').setInputFiles({
    name: 'contacts.csv',
    mimeType: 'text/csv',
    buffer: Buffer.from('Name,Company\nClaire Fontaine,Électricité Moreau'),
  })
  await dialog.getByRole('button', { name: 'Suivant' }).click()
  await dialog.getByRole('button', { name: 'Suivant' }).click()
  const untied = linkOutcome(page, 'company').locator('[data-import-untied="missing-field"]')
  await expect(untied).toContainText('Électricité Moreau')

  // THEN: the table and the field it lacks are named as the page reads
  await expect(untied).toContainText('Entreprises')
  await expect(untied).toContainText('Numéro d’immatriculation')
  await expect(untied).not.toContainText('reg_no')

  // AND: the report names the field the same way
  await dialog.getByRole('button', { name: 'Importer' }).click()
  const download = page.waitForEvent('download')
  await dialog.getByRole('link', { name: /rapport/i }).click()
  const report = await (await download).path().then((path) => readFile(path!, 'utf-8'))
  expect(report).toContain('Numéro d’immatriculation')
  expect(report).not.toContain('reg_no')
}

/** The address book of several organisations, whose trades are common to all. */
const organizationsAddressBookApp = () => {
  const app = addressBookApp({
    contactFields: [
      {
        id: 5,
        name: 'trade',
        type: 'relationship',
        label: 'Trade',
        relatedTable: 'trades',
        relationType: 'many-to-one',
        displayField: 'name',
      },
    ],
  })
  return {
    ...app,
    auth: { ...app.auth, organizations: { sharedTables: ['trades'] } },
    tables: [
      ...app.tables,
      {
        id: 3,
        name: 'trades',
        // What every organisation reads, only the app's staff may write
        permissions: {
          read: 'authenticated' as const,
          create: ['admin'],
          update: ['admin'],
          delete: ['admin'],
        },
        fields: [{ id: 1, name: 'name', type: 'single-line-text' as const }],
      },
    ],
  } as unknown as AppEncoded
}

const expectNamesStayInTheirOrganization = async ({
  startTenantApp,
}: {
  readonly startTenantApp: (app: AppEncoded, options?: TenantAppOptions) => Promise<TenantScene>
}): Promise<void> => {
  // GIVEN: a company only the other organisation holds, and one shared trade
  const scene = await startTenantApp(organizationsAddressBookApp(), {
    people: ['memberA', 'ownerB'],
  })
  const { memberA, ownerB } = scene.people
  const hidden = await scene.seedRecord(
    'companies',
    { name: 'Nordic Timber', city: 'Oslo' },
    scene.organizations.b
  )
  await scene.seedRecord('trades', { name: 'Joinery' })

  // WHEN: a member of the first names that company, that trade and a new trade
  const imported = await memberA.request.post('/api/tables/contacts/records/import', {
    data: {
      strategy: 'create',
      records: [
        { fields: { name: 'Ingrid Solberg', company: 'Nordic Timber', trade: 'joinery' } },
        { fields: { name: 'Lars Dahl', company: 'Nordic Timber', trade: 'Boat building' } },
      ],
    },
  })

  // THEN: both contacts are accepted
  expect(imported.status(), await imported.text()).toBe(200)

  // AND: her organisation holds a company of its own by that name, both tied to it
  const read = async (person: typeof memberA, table: string) =>
    (
      (await (await person.request.get(`/api/tables/${table}/records`)).json()) as {
        records: readonly { id: string | number; fields: Record<string, unknown> }[]
      }
    ).records
  const companies = await read(memberA, 'companies')
  expect(companies.map((company) => company.fields['name'])).toEqual(['Nordic Timber'])
  expect(String(companies[0]?.id)).not.toBe(String(hidden))
  const contacts = await read(memberA, 'contacts')
  expect(contacts.map((contact) => String(contact.fields['company']))).toEqual([
    String(companies[0]?.id),
    String(companies[0]?.id),
  ])

  // AND: the other organisation still holds one company and no contact
  expect(await read(ownerB, 'companies')).toHaveLength(1)
  expect(await read(ownerB, 'contacts')).toHaveLength(0)

  // AND: the trade everybody shares ties, and nothing was added beside it
  expect((await read(memberA, 'trades')).map((trade) => trade.fields['name'])).toEqual(['Joinery'])
  const lars = contacts.find((contact) => contact.fields['name'] === 'Lars Dahl')
  expect(lars?.fields['trade'] ?? null).toBeNull()
  const ingrid = contacts.find((contact) => contact.fields['name'] === 'Ingrid Solberg')
  expect(ingrid?.fields['trade'] ?? null).not.toBeNull()
}

const expectNamesLookedUpTogether = async ({
  request,
  startServerWithSchema,
  createAuthenticatedUser,
}: Pick<AddressBookContext, 'startServerWithSchema' | 'createAuthenticatedUser'> & {
  readonly request: APIRequestContext
}): Promise<void> => {
  // GIVEN: an app that says how many statements each request cost
  await startServerWithSchema(addressBookApp(), {
    env: { SOVRIUM_DB_QUERY_HEADER: 'on' },
    mode: 'spawn',
  })
  await createAuthenticatedUser(OFFICE)
  const importForty = async (part: string, companies: number): Promise<number> => {
    const answer = await request.post('/api/tables/contacts/records/import', {
      data: {
        strategy: 'create',
        records: Array.from({ length: 40 }, (_, index) => ({
          fields: {
            name: `Contact ${part}${index}`,
            company: `Company ${part}${index % companies}`,
          },
        })),
      },
    })
    expect(answer.status(), await answer.text()).toBe(200)
    const cost = answer.headers()['x-sovrium-db-queries']
    expect(cost, 'the answer does not say what it cost, so this proves nothing').toBeDefined()
    return Number(cost)
  }

  // WHEN: forty contacts name two companies, then forty others name forty, the
  // process having answered one such request before
  await importForty('W', 2)
  const few = await importForty('F', 2)
  const many = await importForty('M', 40)

  // THEN: the second part costs no more, within two statements
  expect(few).toBeGreaterThan(0)
  expect(many).toBeLessThanOrEqual(few + 2)
}

/** Three contacts as a spreadsheet holds them. */
const THREE_CONTACTS =
  'Name,Email,Job\n' +
  'Claire Fontaine,claire@moreau.example,Buyer\n' +
  'Hugo Petit,hugo@durand.example,Site manager\n' +
  'Ingrid Solberg,ingrid@timber.example,Sales lead'

const THREE_CONTACTS_STORED = [
  'Claire Fontaine, claire@moreau.example, Buyer',
  'Hugo Petit, hugo@durand.example, Site manager',
  'Ingrid Solberg, ingrid@timber.example, Sales lead',
]

const expectSecondImportAddsNobody = async ({
  page,
  startServerWithSchema,
  createAuthenticatedUser,
  executeQuery,
}: AddressBookContext): Promise<void> => {
  // GIVEN: an app where no field is unique, and three contacts imported into it
  await startServerWithSchema(addressBookApp())
  await createAuthenticatedUser(OFFICE)
  await importFile(page, 'contacts', THREE_CONTACTS)
  expect(await contactsWithDetails(executeQuery)).toEqual(THREE_CONTACTS_STORED)

  // WHEN: she imports the same file again, choosing nothing
  await importFile(page, 'contacts', THREE_CONTACTS)

  // THEN: the three contacts are there once, as they were
  expect(await contactsWithDetails(executeQuery)).toEqual(THREE_CONTACTS_STORED)

  // AND: the result says the three were already here
  await expect(outcome(page, 'already-here')).toContainText('3')
}

const expectEachOutcomeCountedBeforeWriting = async ({
  page,
  startServerWithSchema,
  createAuthenticatedUser,
  executeQuery,
}: AddressBookContext): Promise<void> => {
  // GIVEN: two contacts as the file has them, two without a job, and one whose
  // email is another
  await startServerWithSchema(addressBookApp())
  await createAuthenticatedUser(OFFICE)
  await executeQuery(
    'INSERT INTO contacts (name, email, job) VALUES ' +
      "('Claire Fontaine', 'claire@moreau.example', 'Buyer'), " +
      "('Lars Dahl', 'lars@timber.example', 'Sawyer'), " +
      "('Hugo Petit', 'hugo@durand.example', NULL), " +
      "('Yanis Haddad', 'yanis@home.example', NULL), " +
      "('Ingrid Solberg', 'ingrid@newplace.example', 'Sales lead')"
  )
  const before = await contactsWithDetails(executeQuery)

  // WHEN: she reaches the check step with these five and four new people
  await checkFile(
    page,
    'contacts',
    `${THREE_CONTACTS}\n` +
      'Lars Dahl,lars@timber.example,Sawyer\n' +
      'Yanis Haddad,yanis@home.example,Roofer\n' +
      'Karim Benali,karim@port.example,Cook\n' +
      'Paulo Reis,paulo@port.example,Brewer\n' +
      'Rita Alves,rita@port.example,Host\n' +
      'Tom Keller,tom@port.example,Driver'
  )

  // THEN: each kind is counted apart
  await expect(outcome(page, 'added')).toContainText('4')
  await expect(outcome(page, 'already-here')).toContainText('2')
  await expect(outcome(page, 'completed')).toContainText('2')
  await expect(outcome(page, 'kept')).toContainText('1')
  // AND: what does not happen is not drawn
  await expect(outcome(page, 'left-out')).toHaveCount(0)

  // WHEN: she leaves there
  await importDialog(page).getByRole('button', { name: 'Cancel' }).click()
  await expect(importDialog(page)).toHaveCount(0)

  // THEN: nothing was written
  expect(await contactsWithDetails(executeQuery)).toEqual(before)
}

const expectEditMadeInTheAppStays = async ({
  page,
  startServerWithSchema,
  createAuthenticatedUser,
  executeQuery,
}: AddressBookContext): Promise<void> => {
  // GIVEN: an imported file, and one email changed in the app since
  await startServerWithSchema(addressBookApp())
  await createAuthenticatedUser(OFFICE)
  await importFile(page, 'contacts', THREE_CONTACTS)
  await executeQuery(
    "UPDATE contacts SET email = 'ingrid@newplace.example' WHERE name = 'Ingrid Solberg'"
  )

  // WHEN: the same file is imported again
  await importFile(page, 'contacts', THREE_CONTACTS)

  // THEN: nobody is added and the app's email stays
  expect(await contactsWithDetails(executeQuery)).toEqual([
    'Claire Fontaine, claire@moreau.example, Buyer',
    'Hugo Petit, hugo@durand.example, Site manager',
    'Ingrid Solberg, ingrid@newplace.example, Sales lead',
  ])

  // AND: the report lists her, with the field and what the file gave
  await expect(outcome(page, 'kept')).toContainText('1')
  const reported = await reportedRows(page)
  expect(reported).toHaveLength(1)
  expect(reported[0]).toContain('Ingrid Solberg')
  expect(reported[0]).toContain('ingrid@timber.example')
  expect(reported[0]).toMatch(/email/i)
}

const expectCompanyAddedByNameReceivesItsDetails = async ({
  page,
  startServerWithSchema,
  createAuthenticatedUser,
  executeQuery,
}: AddressBookContext): Promise<void> => {
  // GIVEN: a company the app knows by its name alone, as a contacts file adds
  // it, with a contact tied to it
  await startServerWithSchema(addressBookApp())
  await createAuthenticatedUser(OFFICE)
  await executeQuery("INSERT INTO companies (id, name) VALUES (901, 'Électricité Moreau')")
  await executeQuery("INSERT INTO contacts (name, company) VALUES ('Claire Fontaine', 901)")

  // WHEN: the companies file arrives
  await importFile(
    page,
    'companies',
    'Name,City,Website\n' +
      'Électricité Moreau,Lille,https://moreau.example\n' +
      'Nordic Timber,Oslo,https://timber.example'
  )

  // THEN: that company has its city and website, and is still one company
  const { rows } = await executeQuery('SELECT name, city, website FROM companies ORDER BY city')
  expect(rows).toEqual([
    { name: 'Électricité Moreau', city: 'Lille', website: 'https://moreau.example' },
    { name: 'Nordic Timber', city: 'Oslo', website: 'https://timber.example' },
  ])
  // AND: the contact is still tied to it
  expect(await contactsWithCompany(executeQuery)).toEqual(['Claire Fontaine: Électricité Moreau'])
}

/** 130 contacts, two of whom are called Marie Dubois, on rows 6 and 121. */
const contactsWithTwoMaries = (): string => {
  const first = ['Adam', 'Bianca', 'Carl', 'Dina', 'Emil', 'Fanny', 'Gil', 'Hana', 'Igor', 'Jade']
  const last = 'Abel,Bauer,Costa,Diaz,Evans,Faure,Garcia,Hansen,Ito,Jensen,Klein,Lopez,Meyer'
  const people = last
    .split(',')
    .flatMap((family) => first.map((given) => `${given} ${family}`))
    .map((name) => `${name},${name.toLowerCase().replace(' ', '.')}@fair.example,Visitor`)
  return [
    'Name,Email,Job',
    ...people
      .with(5, 'Marie Dubois,marie@clinic.example,Nurse')
      .with(120, 'Marie Dubois,m.dubois@studio.example,Architect'),
  ].join('\n')
}

const expectNamesakesFarApartBothLand = async ({
  page,
  startServerWithSchema,
  createAuthenticatedUser,
  executeQuery,
}: AddressBookContext): Promise<void> => {
  // GIVEN: an empty app, and a file longer than one part of an import
  await startServerWithSchema(addressBookApp())
  await createAuthenticatedUser(OFFICE)
  const maries = async () =>
    (await contactsWithDetails(executeQuery)).filter((contact) => contact.startsWith('Marie'))
  const bothMaries = [
    'Marie Dubois, m.dubois@studio.example, Architect',
    'Marie Dubois, marie@clinic.example, Nurse',
  ]

  // WHEN: it is imported a first time
  await importFile(page, 'contacts', contactsWithTwoMaries())

  // THEN: the 130 people are there, both Marie Dubois among them
  expect(await namesIn(executeQuery, 'contacts')).toHaveLength(130)
  expect(await maries()).toEqual(bothMaries)

  // WHEN: it is imported again
  await importFile(page, 'contacts', contactsWithTwoMaries())

  // THEN: nobody was added
  expect(await namesIn(executeQuery, 'contacts')).toHaveLength(130)
  expect(await maries()).toEqual(bothMaries)
}

const expectRowThatCouldBeTwoLeftOut = async ({
  page,
  startServerWithSchema,
  createAuthenticatedUser,
  executeQuery,
}: AddressBookContext): Promise<void> => {
  // GIVEN: two people called Marie Dubois in the app
  await startServerWithSchema(addressBookApp())
  await createAuthenticatedUser(OFFICE)
  await executeQuery(
    'INSERT INTO contacts (name, email, job) VALUES ' +
      "('Marie Dubois', 'm.dubois@studio.example', 'Architect'), " +
      "('Marie Dubois', 'marie@clinic.example', 'Nurse')"
  )

  // WHEN: a file gives that name with a job neither has, beside somebody new
  await importFile(
    page,
    'contacts',
    'Name,Email,Job\nMarie Dubois,,Midwife\nHugo Petit,hugo@durand.example,Site manager'
  )

  // THEN: the new contact lands and neither Marie Dubois changed
  expect(await contactsWithDetails(executeQuery)).toEqual([
    'Hugo Petit, hugo@durand.example, Site manager',
    'Marie Dubois, m.dubois@studio.example, Architect',
    'Marie Dubois, marie@clinic.example, Nurse',
  ])

  // AND: the row left out is counted, and reported with the reason
  await expect(outcome(page, 'left-out')).toContainText('1')
  const reported = await reportedRows(page)
  expect(reported).toHaveLength(1)
  expect(reported[0]).toContain('Midwife')
  expect(reported[0]).toMatch(/\b(two|2)\b/i)
}

const expectRecognisingFieldProposed = async ({
  page,
  startServerWithSchema,
  createAuthenticatedUser,
  executeQuery,
}: AddressBookContext): Promise<void> => {
  // GIVEN: contacts where nothing is unique, and companies whose VAT number is
  await startServerWithSchema(
    addressBookApp({
      companyFields: [
        { id: 4, name: 'vat', type: 'single-line-text', label: 'VAT number', unique: true },
      ],
    })
  )
  await createAuthenticatedUser(OFFICE)
  await executeQuery(
    "INSERT INTO contacts (name, email, job) VALUES ('Claire Roux', 'claire@moreau.example', 'Buyer')"
  )
  await executeQuery("INSERT INTO companies (name, vat) VALUES ('Nordic Timber', 'NO918204')")
  const recognisedBy = importDialog(page).getByRole('combobox')

  // WHEN: a file gives Claire under another surname
  await checkFile(page, 'contacts', 'Name,Email,Job\nClaire Fontaine,claire@moreau.example,Buyer')

  // THEN: rows are recognised by name, and she counts as new
  await expect(recognisedBy).toHaveValue('name')
  await expect(outcome(page, 'added')).toContainText('1')

  // WHEN: she chooses the email instead
  await recognisedBy.selectOption('email')

  // THEN: the row is recognised as the contact the app holds
  await expect(outcome(page, 'kept')).toContainText('1')
  await expect(outcome(page, 'added')).toHaveCount(0)
  expect(await contactsWithDetails(executeQuery)).toEqual([
    'Claire Roux, claire@moreau.example, Buyer',
  ])

  // WHEN: a companies file fills the field the app keeps unique
  await checkFile(page, 'companies', 'Name,VAT number\nNordic Timber AS,NO918204')

  // THEN: rows are recognised by that field, without her choosing it
  await expect(recognisedBy).toHaveValue('vat')
  await expect(outcome(page, 'kept')).toContainText('1')
}

const expectHiddenContactCountsAsNew = async ({
  page,
  startServerWithSchema,
  createAuthenticatedMember,
  executeQuery,
}: MemberContext): Promise<void> => {
  // GIVEN: a contact under a rule that hides it, and one shown
  await startServerWithSchema(HIDES_SOME_RECORDS)
  await executeQuery(
    'INSERT INTO contacts (name, email, job, sharing) VALUES ' +
      "('Claire Fontaine', 'claire@moreau.example', NULL, 'closed'), " +
      "('Ingrid Solberg', 'ingrid@timber.example', 'Sales lead', 'open')"
  )
  await createAuthenticatedMember(OFFICE)

  // WHEN: a member's file holds both, and somebody the app has never held
  await checkFile(page, 'contacts', THREE_CONTACTS)

  // THEN: the hidden one counts as new, as the unknown one does
  await expect(outcome(page, 'added')).toContainText('2')
  await expect(outcome(page, 'already-here')).toContainText('1')
  await expect(outcome(page, 'completed')).toHaveCount(0)
  await expect(outcome(page, 'kept')).toHaveCount(0)

  // WHEN: she imports
  await importChecked(page)

  // THEN: the hidden contact is as it was, and hers stands beside it
  const { rows } = await executeQuery(
    "SELECT job, sharing FROM contacts WHERE name = 'Claire Fontaine' ORDER BY sharing"
  )
  expect(rows).toEqual([
    { job: null, sharing: 'closed' },
    { job: 'Buyer', sharing: 'open' },
  ])
}

const expectNothingChangedWithoutTheRight = async ({
  page,
  startServerWithSchema,
  createAuthenticatedMember,
  executeQuery,
}: MemberContext): Promise<void> => {
  // GIVEN: an app where only an admin changes a contact, one of them without a job
  await startServerWithSchema(ADDS_CONTACTS_ONLY)
  await executeQuery(
    "INSERT INTO contacts (name, email) VALUES ('Hugo Petit', 'hugo@durand.example')"
  )
  await createAuthenticatedMember(OFFICE)

  // WHEN: a member imports a file that gives his job, and two new contacts
  await importFile(page, 'contacts', THREE_CONTACTS)

  // THEN: the two land, and his record is as it was
  expect(await contactsWithDetails(executeQuery)).toEqual([
    'Claire Fontaine, claire@moreau.example, Buyer',
    'Hugo Petit, hugo@durand.example, none',
    'Ingrid Solberg, ingrid@timber.example, Sales lead',
  ])

  // AND: the report lists what she may not write
  await expect(outcome(page, 'completed')).toHaveCount(0)
  const reported = await reportedRows(page)
  expect(reported).toHaveLength(1)
  expect(reported[0]).toContain('Hugo Petit')
  expect(reported[0]).toContain('Site manager')
}

const expectARepeatedLineKeptAsTheFileHasIt = async ({
  page,
  startServerWithSchema,
  createAuthenticatedUser,
  executeQuery,
}: AddressBookContext): Promise<void> => {
  // GIVEN: a list of expenses in which the same toll was paid twice in a day
  await startServerWithSchema({
    name: 'workshop-expenses',
    auth: { strategies: [{ type: 'emailAndPassword' }] },
    tables: [
      {
        id: 1,
        name: 'expenses',
        permissions: SIGNED_IN,
        fields: [
          { id: 1, name: 'label', type: 'single-line-text', label: 'Label' },
          { id: 2, name: 'spent', type: 'date', label: 'Spent' },
          { id: 3, name: 'amount', type: 'currency', label: 'Amount', currency: 'EUR' },
        ],
      },
    ],
    pages: [importPage('expenses', 'Expenses')],
  })
  await createAuthenticatedUser(OFFICE)
  const expenses =
    'Label,Spent,Amount\n' +
    'Toll A6,2026-03-12,18.40\n' +
    'Toll A6,2026-03-12,18.40\n' +
    'Fuel,2026-03-12,74.10'
  const stored = async () =>
    (await executeQuery('SELECT label, amount FROM expenses ORDER BY label')).rows.map(
      (row: Record<string, unknown>) => `${row['label']} ${Number(row['amount'])}`
    )

  // WHEN: it is imported a first time
  await importFile(page, 'expenses', expenses)

  // THEN: both lines are kept
  expect(await stored()).toEqual(['Fuel 74.1', 'Toll A6 18.4', 'Toll A6 18.4'])

  // WHEN: it is imported again
  await importFile(page, 'expenses', expenses)

  // THEN: nothing was added
  expect(await stored()).toEqual(['Fuel 74.1', 'Toll A6 18.4', 'Toll A6 18.4'])
}

// ─── One server for the criteria that share an app ──────────────────────────

/**
 * What the criteria are given in the regression: a boot only where the app
 * differs from the one running, the tables emptied in between, and one person
 * of each kind per boot.
 */
const sharingBoots = ({
  startServerWithSchema,
  createAuthenticatedUser,
  createAuthenticatedMember,
  executeQuery,
}: Omit<AddressBookContext & MemberContext, 'page'>) => {
  type Server = Awaited<ReturnType<AddressBookContext['startServerWithSchema']>>
  let boots = 0
  let running: { readonly app: string; readonly server: Server } | undefined
  let signedIn: Promise<AuthResult> | undefined
  const start: AddressBookContext['startServerWithSchema'] = async (app, options) => {
    if (running !== undefined) await emptyAppTables(executeQuery)
    const wanted = JSON.stringify(app)
    if (running?.app !== wanted) {
      boots += 1
      running = { app: wanted, server: await startServerWithSchema(app, options) }
      signedIn = undefined
    }
    return running.server
  }
  const once =
    (signUp: AddressBookContext['createAuthenticatedUser']) =>
    (data?: Partial<SignUpData>): Promise<AuthResult> => {
      signedIn ??= signUp({ ...data, email: `office-${boots}@workshop.example` })
      return signedIn
    }
  return {
    startServerWithSchema: start,
    createAuthenticatedUser: once(createAuthenticatedUser),
    createAuthenticatedMember: once(createAuthenticatedMember),
  }
}

const expectSignsInsideANumberTellNamesApart = async ({
  page,
  startServerWithSchema,
  createAuthenticatedUser,
  executeQuery,
}: AddressBookContext): Promise<void> => {
  // GIVEN: two branches that only a sign inside a number tells apart, and two
  // more companies
  await startServerWithSchema(addressBookApp())
  await createAuthenticatedUser(OFFICE)
  await executeQuery(
    "INSERT INTO companies (name) VALUES ('Branch 15'), ('Branch 1.5'), ('Durand & Fils'), ('Canal')"
  )

  // WHEN: a file names both, in its own spelling, one company with the point of
  // its legal form, and one that is not in the app for a sign that is its own
  await checkFile(
    page,
    'contacts',
    'Name,Email,Company\n' +
      'Claire Fontaine,claire@branch.example,"BRANCH 1,5"\n' +
      'Hugo Petit,hugo@branch.example,branch 15\n' +
      'Ingrid Solberg,ingrid@durand.example,Durand & Fils.\n' +
      'Yanis Haddad,yanis@canal.example,Canal+'
  )

  // THEN: the check ties four contacts and names the one company to add
  await expect(linkOutcome(page, 'company')).toContainText('4')
  await expect(linkOutcome(page, 'company')).toContainText('Canal+')
  await expect(linkOutcome(page, 'company').locator('[data-import-untied]')).toHaveCount(0)

  // WHEN: she imports it
  await importChecked(page)

  // THEN: each contact is tied to the company of that very name
  await expect
    .poll(() => contactsWithCompany(executeQuery))
    .toEqual([
      'Claire Fontaine: Branch 1.5',
      'Hugo Petit: Branch 15',
      'Ingrid Solberg: Durand & Fils',
      'Yanis Haddad: Canal+',
    ])
  expect(await namesIn(executeQuery, 'companies')).toHaveLength(5)
}

const expectANumberNobodyHasAddsNothing = async ({
  page,
  startServerWithSchema,
  createAuthenticatedUser,
  executeQuery,
}: AddressBookContext): Promise<void> => {
  // GIVEN: a company whose name is a number
  await startServerWithSchema(addressBookApp())
  await createAuthenticatedUser(OFFICE)
  await executeQuery("INSERT INTO companies (name) VALUES ('365')")

  // WHEN: a file names it, a number that is no company's name nor id, and a name
  // that only begins with a number
  await checkFile(
    page,
    'contacts',
    'Name,Email,Company\n' +
      'Claire Fontaine,claire@days.example,365\n' +
      'Hugo Petit,hugo@number.example,90817\n' +
      'Ingrid Solberg,ingrid@sisters.example,3 Sisters'
  )

  // THEN: the check says that the number could not be linked, and adds the name alone
  await expect(linkOutcome(page, 'company')).toContainText('3 Sisters')
  await expect(
    linkOutcome(page, 'company').locator('[data-import-untied="not-tied"]')
  ).toContainText('90817')

  // WHEN: she imports it
  await importChecked(page)

  // THEN: all three contacts land, and no company is called by that number
  await expect
    .poll(() => contactsWithCompany(executeQuery))
    .toEqual(['Claire Fontaine: 365', 'Hugo Petit: none', 'Ingrid Solberg: 3 Sisters'])
  expect(await namesIn(executeQuery, 'companies')).toEqual(['3 Sisters', '365'])

  // AND: the report keeps the number beside the contact it was given for
  const reported = await reportedRows(page)
  expect(reported).toHaveLength(1)
  expect(reported[0]).toContain('Hugo Petit')
  expect(reported[0]).toContain('90817')
}

const expectAValueTakenOutOfSightCostsItsRowOnly = async ({
  page,
  startServerWithSchema,
  createAuthenticatedMember,
  executeQuery,
}: MemberContext): Promise<void> => {
  // GIVEN: badges no two contacts share, one of them held by a contact the reader may not read
  await startServerWithSchema(HIDES_SOME_RECORDS)
  await executeQuery(
    "INSERT INTO contacts (name, badge, sharing) VALUES ('Rita Alves', 'B-204', 'closed')"
  )
  await createAuthenticatedMember(OFFICE)

  // WHEN: her file gives that badge to somebody else, between two others
  await checkFile(
    page,
    'contacts',
    'Name,Email,Badge\n' +
      'Claire Fontaine,claire@moreau.example,B-201\n' +
      'Hugo Petit,hugo@durand.example,B-204\n' +
      'Ingrid Solberg,ingrid@timber.example,B-203'
  )

  // THEN: the check tells nothing of it: the three rows are new to her
  await expect(outcome(page, 'added')).toHaveText(/^3\s/)
  await expect(outcome(page, 'failed')).toHaveCount(0)

  // WHEN: she imports
  await importChecked(page)

  // THEN: the two others are in the app, and the hidden contact is as it was
  await expect(outcome(page, 'added')).toHaveText(/^2\s/)
  await expect(outcome(page, 'failed')).toHaveText(/^1\s/)
  const { rows } = await executeQuery('SELECT name, badge, sharing FROM contacts ORDER BY badge')
  expect(rows).toEqual([
    { name: 'Claire Fontaine', badge: 'B-201', sharing: 'open' },
    { name: 'Ingrid Solberg', badge: 'B-203', sharing: 'open' },
    { name: 'Rita Alves', badge: 'B-204', sharing: 'closed' },
  ])

  // AND: she is told that a value may already be used, not that the server was
  // busy, and neither which value nor whose
  const told = await outcome(page, 'failed').innerText()
  expect(told).toMatch(/may already be used/i)
  expect(told).not.toMatch(/busy/i)
  expect(told).not.toMatch(/B-204|Badge|Rita|Alves/i)

  // AND: the report gives her own row back, with that same sentence
  const reported = await reportedRows(page)
  expect(reported).toHaveLength(1)
  expect(reported[0]).toMatch(/^Hugo Petit,hugo@durand\.example,B-204,/)
  expect(reported[0]).toMatch(/may already be used/i)
  expect(reported[0]).not.toMatch(/Rita|Alves/)
}

test.describe('US-PAGES-DATA-COMPONENTS-CSV-IMPORT-EXPORT-005: Names and repeats in an import', () => {
  // ============================================================================
  // A name ties a row to its record (APP-CSV-LINKS-001..012)
  // ============================================================================

  test(
    'APP-CSV-LINKS-001: should tie each contact to the company its row names, whatever the case, accents, spaces and punctuation',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, createAuthenticatedUser, executeQuery }) => {
      // GIVEN: companies in the app and a contacts file spelling their names its own way
      // WHEN: the company column is imported into the link
      // THEN: each contact is tied to its company and the grid shows it without loading the page again, as expectNamesTiedToCompanies asserts
      await expectNamesTiedToCompanies({
        page,
        startServerWithSchema,
        createAuthenticatedUser,
        executeQuery,
      })
    }
  )

  test(
    'APP-CSV-LINKS-002: should add a company the app does not hold once, by its name only, and tie every contact naming it',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, createAuthenticatedUser, executeQuery }) => {
      // GIVEN: a file naming on two rows, in two spellings, a company the app does not hold
      // WHEN: it is imported
      // THEN: the company is added once, both contacts are tied to it, and an empty cell ties nothing, as expectUnknownCompanyAddedOnce asserts
      await expectUnknownCompanyAddedOnce({
        page,
        startServerWithSchema,
        createAuthenticatedUser,
        executeQuery,
      })
    }
  )

  test(
    'APP-CSV-LINKS-003: should tie a contact to neither of two companies that share the name it gives, and report it',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, createAuthenticatedUser, executeQuery }) => {
      // GIVEN: two companies of the same name
      // WHEN: a contact naming it is imported
      // THEN: the contact lands untied and the report keeps the name with the reason, as expectSharedNameTiesNeither asserts
      await expectSharedNameTiesNeither({
        page,
        startServerWithSchema,
        createAuthenticatedUser,
        executeQuery,
      })
    }
  )

  test(
    'APP-CSV-LINKS-004: should tie the people of a file to each other, whatever the order of their rows',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, createAuthenticatedUser, executeQuery }) => {
      // GIVEN: contacts whose manager is another contact of the same file
      // WHEN: the file is imported
      // THEN: each is tied to the person of that row and nobody is added twice, as expectPeopleOfTheFileTiedToEachOther asserts
      await expectPeopleOfTheFileTiedToEachOther({
        page,
        startServerWithSchema,
        createAuthenticatedUser,
        executeQuery,
      })
    }
  )

  test(
    'APP-CSV-LINKS-005: should count the contacts that will be tied and name the companies that will be added at the check step, before anything is written',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, createAuthenticatedUser, executeQuery }) => {
      // GIVEN: a file naming one company the app holds and two it does not
      // WHEN: the reader reaches the check step, then leaves
      // THEN: the two are named, the ties are counted and nothing was written, as expectCheckNamesTheCompaniesToAdd asserts
      await expectCheckNamesTheCompaniesToAdd({
        page,
        startServerWithSchema,
        createAuthenticatedUser,
        executeQuery,
      })
    }
  )

  test(
    'APP-CSV-LINKS-006: should add no company for a reader who may not add one, and report the name',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, createAuthenticatedMember, executeQuery }) => {
      // GIVEN: a member who may add contacts and not companies
      // WHEN: her file names a company the app does not hold
      // THEN: the contact lands untied, no company is added and the report keeps the name, as expectNoCompanyAddedWithoutTheRight asserts
      await expectNoCompanyAddedWithoutTheRight({
        page,
        startServerWithSchema,
        createAuthenticatedMember,
        executeQuery,
      })
    }
  )

  test(
    'APP-CSV-LINKS-007: should treat a company the reader may not read as a name no company has',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, createAuthenticatedMember, executeQuery }) => {
      // GIVEN: a company hidden from the member
      // WHEN: her file names it beside a name no company has
      // THEN: the check says the same of both and her contact is never tied to the hidden one, as expectHiddenCompanyReadsAsUnknown asserts
      await expectHiddenCompanyReadsAsUnknown({
        page,
        startServerWithSchema,
        createAuthenticatedMember,
        executeQuery,
      })
    }
  )

  test(
    'APP-CSV-LINKS-008: should add no company that would lack a required field, and report which',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, createAuthenticatedUser, executeQuery }) => {
      // GIVEN: companies that must carry a registration number
      // WHEN: a file names one the app does not hold
      // THEN: no company is added, the contact lands untied and the report names the missing field, as expectCompanyMissingAFieldNotAdded asserts
      await expectCompanyMissingAFieldNotAdded({
        page,
        startServerWithSchema,
        createAuthenticatedUser,
        executeQuery,
      })
    }
  )

  test(
    "APP-CSV-LINKS-009: should keep an import's names inside the reader's organisation and add nothing to a shared table",
    { tag: ['@spec', '@domain:pages'] },
    async ({ startTenantApp }) => {
      // GIVEN: a company only another organisation holds and a table all share
      // WHEN: a member's import names that company and an entry the shared table lacks
      // THEN: her organisation gets a company of its own and the shared table gets nothing, as expectNamesStayInTheirOrganization asserts
      await expectNamesStayInTheirOrganization({ startTenantApp })
    }
  )

  test(
    'APP-CSV-LINKS-010: should cost the database no more statements for a part of a file naming forty companies than for one naming two',
    { tag: ['@spec', '@domain:pages'] },
    async ({ request, startServerWithSchema, createAuthenticatedUser }) => {
      // GIVEN: an app that says what each request cost its database
      // WHEN: forty contacts name two companies, then forty others name forty
      // THEN: the second part costs no more statements than the first, as expectNamesLookedUpTogether asserts
      await expectNamesLookedUpTogether({ request, startServerWithSchema, createAuthenticatedUser })
    }
  )

  test(
    'APP-CSV-LINKS-011: should name the table a record is added to, and the field it lacks, as the page reads them',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, createAuthenticatedUser }) => {
      // GIVEN: a page in French, and companies that also need a registration number
      // WHEN: a file names one the app does not hold
      // THEN: the check and the report say « Entreprises » and the field's French label, as expectTableAndFieldNamedAsThePageReads asserts
      await expectTableAndFieldNamedAsThePageReads({
        page,
        startServerWithSchema,
        createAuthenticatedUser,
      })
    }
  )

  // ============================================================================
  // What makes a row the same record (APP-CSV-DUPLICATES-005..015)
  // ============================================================================

  test(
    'APP-CSV-DUPLICATES-005: should add nobody when the same file is imported twice and no field is unique',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, createAuthenticatedUser, executeQuery }) => {
      // GIVEN: three contacts imported into an app where no field is unique
      // WHEN: the same file is imported again, choosing nothing
      // THEN: the three contacts are there once, as they were, as expectSecondImportAddsNobody asserts
      await expectSecondImportAddsNobody({
        page,
        startServerWithSchema,
        createAuthenticatedUser,
        executeQuery,
      })
    }
  )

  test(
    'APP-CSV-DUPLICATES-006: should count new, known, completed and differing rows apart before anything is written',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, createAuthenticatedUser, executeQuery }) => {
      // GIVEN: a file holding each of the four kinds of row
      // WHEN: the reader reaches the check step, then leaves
      // THEN: each kind is counted apart and nothing was written, as expectEachOutcomeCountedBeforeWriting asserts
      await expectEachOutcomeCountedBeforeWriting({
        page,
        startServerWithSchema,
        createAuthenticatedUser,
        executeQuery,
      })
    }
  )

  test(
    "APP-CSV-DUPLICATES-007: should keep a value changed in the app since, and report the file's",
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, createAuthenticatedUser, executeQuery }) => {
      // GIVEN: an imported contact whose email was changed in the app
      // WHEN: the same file is imported again
      // THEN: the app's email stays, nobody is added and the report gives the file's value, as expectEditMadeInTheAppStays asserts
      await expectEditMadeInTheAppStays({
        page,
        startServerWithSchema,
        createAuthenticatedUser,
        executeQuery,
      })
    }
  )

  test(
    'APP-CSV-DUPLICATES-008: should give a company added by its name alone the details of its own file',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, createAuthenticatedUser, executeQuery }) => {
      // GIVEN: a company the app knows by its name alone, as a contacts file adds it
      // WHEN: the companies file is imported
      // THEN: the company receives its city and website and is still one company, as expectCompanyAddedByNameReceivesItsDetails asserts
      await expectCompanyAddedByNameReceivesItsDetails({
        page,
        startServerWithSchema,
        createAuthenticatedUser,
        executeQuery,
      })
    }
  )

  test(
    'APP-CSV-DUPLICATES-009: should keep two people of one name who stand far apart in a file, and add neither again',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, createAuthenticatedUser, executeQuery }) => {
      test.setTimeout(90_000)
      // GIVEN: a file of 130 contacts holding two people of the same name
      // WHEN: it is imported twice
      // THEN: the first import adds both and the second adds nobody, as expectNamesakesFarApartBothLand asserts
      await expectNamesakesFarApartBothLand({
        page,
        startServerWithSchema,
        createAuthenticatedUser,
        executeQuery,
      })
    }
  )

  test(
    'APP-CSV-DUPLICATES-010: should leave out a row that could be either of two contacts, and report it',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, createAuthenticatedUser, executeQuery }) => {
      // GIVEN: two contacts of the same name
      // WHEN: a file gives that name with a value neither holds
      // THEN: neither contact changes, the row is reported and the other rows land, as expectRowThatCouldBeTwoLeftOut asserts
      await expectRowThatCouldBeTwoLeftOut({
        page,
        startServerWithSchema,
        createAuthenticatedUser,
        executeQuery,
      })
    }
  )

  test(
    'APP-CSV-DUPLICATES-011: should propose the field that recognises a row, and count again when another is chosen',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, createAuthenticatedUser, executeQuery }) => {
      // GIVEN: a table with no unique field and a table with one
      // WHEN: the reader reaches the check step of each
      // THEN: rows are recognised by the name in the first and by the unique field in the second, and her choice changes the counts, as expectRecognisingFieldProposed asserts
      await expectRecognisingFieldProposed({
        page,
        startServerWithSchema,
        createAuthenticatedUser,
        executeQuery,
      })
    }
  )

  test(
    'APP-CSV-DUPLICATES-012: should count a contact the reader may not read as somebody new',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, createAuthenticatedMember, executeQuery }) => {
      // GIVEN: a contact hidden from the member
      // WHEN: her file holds the same person
      // THEN: the row counts as new and the hidden contact does not change, as expectHiddenContactCountsAsNew asserts
      await expectHiddenContactCountsAsNew({
        page,
        startServerWithSchema,
        createAuthenticatedMember,
        executeQuery,
      })
    }
  )

  test(
    'APP-CSV-DUPLICATES-013: should change no contact for a reader who may only add them, and report it',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, createAuthenticatedMember, executeQuery }) => {
      // GIVEN: a member who may add contacts and not change them
      // WHEN: her file would complete one
      // THEN: that contact does not change, the report lists it and the new ones land, as expectNothingChangedWithoutTheRight asserts
      await expectNothingChangedWithoutTheRight({
        page,
        startServerWithSchema,
        createAuthenticatedMember,
        executeQuery,
      })
    }
  )

  test(
    'APP-CSV-DUPLICATES-014: should keep a line the file holds twice, and add neither again',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, createAuthenticatedUser, executeQuery }) => {
      // GIVEN: a list of expenses holding the same line twice
      // WHEN: it is imported twice
      // THEN: the first import keeps both lines and the second adds none, as expectARepeatedLineKeptAsTheFileHasIt asserts
      await expectARepeatedLineKeptAsTheFileHasIt({
        page,
        startServerWithSchema,
        createAuthenticatedUser,
        executeQuery,
      })
    }
  )

  test(
    'APP-CSV-LINKS-012: should tell two names apart by a sign inside a number or closing a word, and by no other sign',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, createAuthenticatedUser, executeQuery }) => {
      // GIVEN: companies called Branch 15, Branch 1.5, Durand & Fils and Canal
      // WHEN: a file names both branches, Durand & Fils. and Canal+
      // THEN: each contact is tied to the company of that very name, as expectSignsInsideANumberTellNamesApart asserts
      await expectSignsInsideANumberTellNamesApart({
        page,
        startServerWithSchema,
        createAuthenticatedUser,
        executeQuery,
      })
    }
  )

  test(
    'APP-CSV-DUPLICATES-015: should leave out that row alone when a contact the reader may not read holds its unique value, and say only that one of its values may already be used',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, createAuthenticatedMember, executeQuery }) => {
      // GIVEN: a badge held by a contact the reader may not read
      // WHEN: her file gives it to somebody else, between two others
      // THEN: the two others land, and she learns nothing of the contact, as expectAValueTakenOutOfSightCostsItsRowOnly asserts
      await expectAValueTakenOutOfSightCostsItsRowOnly({
        page,
        startServerWithSchema,
        createAuthenticatedMember,
        executeQuery,
      })
    }
  )

  test(
    'APP-CSV-LINKS-013: should tie a row to every record its cell names when the link takes several, cut at a comma or a semicolon, and keep whole a name that holds a comma',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, createAuthenticatedUser, executeQuery }) => {
      // GIVEN: companies called Nordic Timber, Moreau and Durand, Petit & Fils
      // WHEN: a file names one, or two, in the cell of a link to several
      // THEN: each contact is tied to every company named, as expectSeveralNamesInOneCellTied asserts
      await expectSeveralNamesInOneCellTied({
        page,
        startServerWithSchema,
        createAuthenticatedUser,
        executeQuery,
      })
    }
  )

  test(
    'APP-CSV-LINKS-014: should add no record for a number that is neither the name nor the id of one, and report it',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, createAuthenticatedUser, executeQuery }) => {
      // GIVEN: a company called 365
      // WHEN: a file names 365, 90817 and 3 Sisters
      // THEN: the first is tied, the third is added, and the second is reported and adds nothing, as expectANumberNobodyHasAddsNothing asserts
      await expectANumberNobodyHasAddsNothing({
        page,
        startServerWithSchema,
        createAuthenticatedUser,
        executeQuery,
      })
    }
  )

  // ============================================================================
  // REGRESSION TEST (@regression). Eleven boots: the criteria that share an app
  // share its server, and the last two need a server of their own.
  // ============================================================================

  test(
    'APP-CSV-NAMES-AND-REPEATS-REGRESSION: a spreadsheet of contacts is tied to its companies and imported twice without doubles',
    { tag: ['@regression', '@domain:pages'] },
    async ({
      page,
      request,
      startServerWithSchema,
      startTenantApp,
      createAuthenticatedUser,
      createAuthenticatedMember,
      executeQuery,
    }) => {
      test.setTimeout(300_000)
      const shared = sharingBoots({
        startServerWithSchema,
        createAuthenticatedUser,
        createAuthenticatedMember,
        executeQuery,
      })
      const office = { ...shared, page, executeQuery }
      const member = office

      await test.step('APP-CSV-LINKS-001: tie each contact to the company its row names, whatever the case, accents, spaces and punctuation', async () => {
        await expectNamesTiedToCompanies(office)
      })

      await test.step('APP-CSV-LINKS-002: add a company the app does not hold once, by its name only, and tie every contact naming it', async () => {
        await expectUnknownCompanyAddedOnce(office)
      })

      await test.step('APP-CSV-LINKS-003: tie a contact to neither of two companies that share the name it gives, and report it', async () => {
        await expectSharedNameTiesNeither(office)
      })

      await test.step('APP-CSV-LINKS-012: tell two names apart by a sign inside a number or closing a word, and by no other sign', async () => {
        await expectSignsInsideANumberTellNamesApart(office)
      })

      await test.step('APP-CSV-LINKS-014: add no record for a number that is neither the name nor the id of one, and report it', async () => {
        await expectANumberNobodyHasAddsNothing(office)
      })

      await test.step('APP-CSV-LINKS-005: count the contacts that will be tied and name the companies that will be added at the check step, before anything is written', async () => {
        await expectCheckNamesTheCompaniesToAdd(office)
      })

      await test.step('APP-CSV-DUPLICATES-005: add nobody when the same file is imported twice and no field is unique', async () => {
        await expectSecondImportAddsNobody(office)
      })

      await test.step('APP-CSV-DUPLICATES-006: count new, known, completed and differing rows apart before anything is written', async () => {
        await expectEachOutcomeCountedBeforeWriting(office)
      })

      await test.step("APP-CSV-DUPLICATES-007: keep a value changed in the app since, and report the file's", async () => {
        await expectEditMadeInTheAppStays(office)
      })

      await test.step('APP-CSV-DUPLICATES-008: give a company added by its name alone the details of its own file', async () => {
        await expectCompanyAddedByNameReceivesItsDetails(office)
      })

      await test.step('APP-CSV-DUPLICATES-009: keep two people of one name who stand far apart in a file, and add neither again', async () => {
        await expectNamesakesFarApartBothLand(office)
      })

      await test.step('APP-CSV-DUPLICATES-010: leave out a row that could be either of two contacts, and report it', async () => {
        await expectRowThatCouldBeTwoLeftOut(office)
      })

      await test.step('APP-CSV-LINKS-004: tie the people of a file to each other, whatever the order of their rows', async () => {
        await expectPeopleOfTheFileTiedToEachOther(office)
      })

      await test.step('APP-CSV-LINKS-013: tie a row to every record its cell names when the link takes several, and keep whole a name that holds a comma', async () => {
        await expectSeveralNamesInOneCellTied(office)
      })

      await test.step('APP-CSV-LINKS-006: add no company for a reader who may not add one, and report the name', async () => {
        await expectNoCompanyAddedWithoutTheRight(member)
      })

      await test.step('APP-CSV-DUPLICATES-013: change no contact for a reader who may only add them, and report it', async () => {
        await expectNothingChangedWithoutTheRight(member)
      })

      await test.step('APP-CSV-LINKS-007: treat a company the reader may not read as a name no company has', async () => {
        await expectHiddenCompanyReadsAsUnknown(member)
      })

      await test.step('APP-CSV-DUPLICATES-012: count a contact the reader may not read as somebody new', async () => {
        await expectHiddenContactCountsAsNew(member)
      })

      await test.step('APP-CSV-DUPLICATES-015: leave out alone a row whose unique value a contact the reader may not read holds, and say only that it may be used', async () => {
        await expectAValueTakenOutOfSightCostsItsRowOnly(member)
      })

      await test.step('APP-CSV-LINKS-008: add no company that would lack a required field, and report which', async () => {
        await expectCompanyMissingAFieldNotAdded(office)
      })

      await test.step('APP-CSV-LINKS-011: name the table a record is added to, and the field it lacks, as the page reads them', async () => {
        await expectTableAndFieldNamedAsThePageReads(office)
      })

      await test.step('APP-CSV-DUPLICATES-011: propose the field that recognises a row, and count again when another is chosen', async () => {
        await expectRecognisingFieldProposed(office)
      })

      await test.step('APP-CSV-DUPLICATES-014: keep a line the file holds twice, and add neither again', async () => {
        await expectARepeatedLineKeptAsTheFileHasIt(office)
      })

      await test.step('APP-CSV-LINKS-010: cost the database no more statements for a part of a file naming forty companies than for one naming two', async () => {
        await emptyAppTables(executeQuery)
        await expectNamesLookedUpTogether({
          request,
          startServerWithSchema,
          createAuthenticatedUser,
        })
      })

      await test.step("APP-CSV-LINKS-009: keep an import's names inside the reader's organisation and add nothing to a shared table", async () => {
        await emptyAppTables(executeQuery)
        await expectNamesStayInTheirOrganization({ startTenantApp })
      })
    }
  )
})
