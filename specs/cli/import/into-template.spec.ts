/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { existsSync } from 'node:fs'
import { cp, mkdir, mkdtemp, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, posix } from 'node:path'
import { decodeOrThrow } from '@/domain/kernel/config-parsing/decode'
import {
  importMatchFileSchema,
  type ImportMatchFile,
} from '@/domain/models/import/import-match-file'
import { importReportSchema, type ImportReport } from '@/domain/models/import/import-report'
import {
  addDeliveredWith,
  newRecord,
  SALES_BASE,
  SALES_BASE_WITH_MORE_LINKS,
  SALES_IDS,
  SALES_SOURCE,
  SALES_WORDS,
  splitContactName,
  TWO_NAMES_WORDS,
  withCells,
  withoutField,
  withRecords,
  writeSalesApp,
  writeVendorRoot,
  type AirtableTable,
} from '@/specs/cli/import/_sales-app'
import { expect, test } from '@/specs/fixtures'
import { captureCliCommand } from '@/specs/fixtures/cli'
import { SqliteTestManager } from '@/specs/fixtures/database'
import { startImportVendorServer } from '@/specs/fixtures/import-vendor-server'
import { installEnvOf } from '@/specs/fixtures/install-env'
import { templatePath } from '@/specs/fixtures/templates'
import type { AppEncoded } from '@/domain/models/app'
import type { TenantAppOptions, TenantScene } from '@/specs/fixtures/organizations'

/**
 * E2E Tests for `sovrium import` into an app that says what its tables are
 * called elsewhere
 *
 * Source: docs/user-stories/as-developer/cli/import/into-template.md
 *
 * An app that holds an `import.yaml` beside its config receives the records of the tool
 * being left in its OWN tables: a person who starts from a sales template finds her
 * contacts on the Contacts page, not beside it. An app without the file receives new
 * tables of its own (CLI-IMPORT-TABLES-005 holds the refusal of a table of the same
 * name).
 *
 * TWO GROUPS. 001 to 017, 026 to 031, 033 and 034 are what one import does; 018 to 025,
 * 032 and 035 to 038 are what the next one does when something moved in between.
 *
 * What the app holds is read from its database, and what the person or her AI
 * can correct is read from `import.yaml` through its own schema. The base is
 * invented (`_sales-app.ts`) and served by the fake vendor server: no spec
 * calls a real vendor API.
 */

/** The one place this file names a template or a tool's own: a rename is a change here. */
const TEMPLATES = {
  /** The tool whose default template holds Contacts, Companies and Deals. */
  sales: { slug: 'crm', source: SALES_SOURCE },
  /** A source holding a Projects table, whose default template has one and ships no words. */
  withoutWords: {
    source: 'notion:7d1e2f3a-4b5c-4d6e-8f90-a1b2c3d4e5f6',
    env: { NOTION_TOKEN: 'ntn_EXAMPLE_not_a_real_token' },
    table: 'projects',
  },
} as const

const AIRTABLE_ENV = { AIRTABLE_TOKEN: 'patEXAMPLE.not-a-real-token' }

/** Past the JSON Lines threshold of the seed files (5,000). */
const MANY_CONTACTS = 5200

interface Workspace {
  readonly dir: string
  /** The files the app came with, before any import. */
  readonly ownFiles: readonly string[]
  readonly db: SqliteTestManager
  readonly env: Readonly<Record<string, string>>
  readonly cleanup: () => Promise<void>
}

/** What a command needs of a project: its folder, and the install it works on. */
type Project = Pick<Workspace, 'dir' | 'env'>

/** The sales app in a scratch project with its own SQLite file; `words` is its `import.yaml`. */
async function workspace(words: string | undefined = SALES_WORDS): Promise<Workspace> {
  const parent = await mkdtemp(join(tmpdir(), 'sovrium-import-into-'))
  const dir = join(parent, 'app')
  await writeSalesApp(dir, words)
  // The database sits outside the project, so a copy of the project can reach it too.
  const dbPath = join(parent, 'database.db')
  return {
    dir,
    ownFiles: (await readdir(dir, { recursive: true })).map(String),
    db: new SqliteTestManager(dbPath),
    env: {
      DATABASE_URL: `file:${dbPath}`,
      SOVRIUM_DATA_DIR: join(dir, '.sovrium'),
      AUTH_SECRET: 'spec-auth-secret-at-least-16-chars',
    },
    cleanup: () => rm(parent, { recursive: true, force: true }),
  }
}

/** Read the base from the fake vendor into `<project>/<folder>`, as the person's own fetch does. */
async function fetchBase(
  ws: Workspace,
  base: readonly AirtableTable[] = SALES_BASE,
  folder = 'snapshot'
): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), 'sovrium-import-vendor-'))
  const vendor = await startImportVendorServer({
    root: await writeVendorRoot(root, base),
    pageSize: 100,
  })
  try {
    const fetched = await captureCliCommand(
      'import',
      ['fetch', SALES_SOURCE, '--out', join(ws.dir, folder)],
      { cwd: ws.dir, env: { ...ws.env, ...vendor.env, ...AIRTABLE_ENV } }
    )
    expect(fetched.exitCode, fetched.stderr).toBe(0)
    return folder
  } finally {
    await vendor.close()
    await rm(root, { recursive: true, force: true })
  }
}

const runImport = (ws: Project, args: readonly string[]) =>
  captureCliCommand('import', [...args], { cwd: ws.dir, env: { ...ws.env }, timeout: 120_000 })

/** Import and seed `input`, returning the report the desktop app reads. */
async function expectImported(
  ws: Project,
  input: string,
  flags: readonly string[] = ['--write', '--apply']
): Promise<ImportReport> {
  const result = await runImport(ws, [input, ...flags, '--json'])
  expect(result.exitCode, result.stderr).toBe(0)
  return decodeOrThrow(importReportSchema)(JSON.parse(result.stdout))
}

/** Import and seed `input`, returning what the text report says of where the records are. */
async function importInWords(
  ws: Project,
  input: string,
  flags: readonly string[] = ['--write', '--apply']
): Promise<string> {
  const result = await runImport(ws, [input, ...flags])
  expect(result.exitCode, result.stderr).toBe(0)
  const section = /Your records \(\d+\):\n((?: {2}.*\n)+)/.exec(result.stdout)?.[1] ?? ''
  expect(section, result.stdout).not.toBe('')
  return section
}

type Row = Readonly<Record<string, unknown>>

async function rows(ws: Workspace, sql: string): Promise<readonly Row[]> {
  return (await ws.db.executeQuery(sql)).rows as readonly Row[]
}

/** The rows of a table a person sees, by one of its columns. */
async function column(ws: Workspace, table: string, name: string): Promise<readonly unknown[]> {
  const found = await rows(
    ws,
    `SELECT ${name} AS value FROM ${table} WHERE deleted_at IS NULL ORDER BY ${name}`
  )
  return found.map((row) => row['value'])
}

/** One contact as the app holds it now, by the name it shows. */
async function contact(ws: Workspace, name: string): Promise<Row> {
  const found = await rows(ws, `SELECT * FROM contacts WHERE name = '${name}'`)
  expect(found, `contacts named ${name}`).toHaveLength(1)
  return found[0] ?? {}
}

interface TableConfig {
  readonly name: string
  readonly fields: readonly (Row & { readonly name: string })[]
}

/** One table of the app, from the file it is written in. */
async function tableConfig(ws: Workspace, table: string): Promise<TableConfig> {
  const text = await readFile(join(ws.dir, 'config', 'tables', `${table}.yaml`), 'utf-8')
  return Bun.YAML.parse(text) as TableConfig
}

const fieldOf = (table: TableConfig, name: string): Row => {
  const field = table.fields.find((one) => one.name === name)
  expect(field, `${table.name} has no field ${name}`).toBeDefined()
  return field ?? {}
}

const optionsOf = (field: Row): readonly string[] =>
  ((field['options'] ?? []) as readonly (string | { readonly value: string })[]).map((option) =>
    typeof option === 'string' ? option : option.value
  )

/** The tables and pages the import added to the app: those written in no file the app came with. */
async function addedEntries(ws: Workspace): Promise<{
  readonly tables: readonly string[]
  readonly pages: readonly string[]
}> {
  const app = Bun.YAML.parse(await readFile(join(ws.dir, 'app.yaml'), 'utf-8')) as {
    readonly tables: readonly { readonly $ref?: string }[]
    readonly pages: readonly { readonly $ref?: string }[]
  }
  const added = async (entries: readonly { readonly $ref?: string }[], key: string) =>
    Promise.all(
      entries
        .filter(({ $ref = '' }) => !ws.ownFiles.includes(posix.normalize($ref)))
        .map(async (entry) => {
          const part = (
            entry.$ref === undefined
              ? entry
              : Bun.YAML.parse(await readFile(join(ws.dir, entry.$ref), 'utf-8'))
          ) as Row
          return String(part[key])
        })
    )
  return { tables: await added(app.tables, 'name'), pages: await added(app.pages, 'path') }
}

const matchFileText = (ws: Workspace): Promise<string> =>
  readFile(join(ws.dir, 'import.yaml'), 'utf-8')

async function matchFile(ws: Workspace): Promise<ImportMatchFile> {
  return decodeOrThrow(importMatchFileSchema)(Bun.YAML.parse(await matchFileText(ws)))
}

/** Every file of the project with its text, the snapshots and local state aside. */
async function projectFiles(dir: string): Promise<Readonly<Record<string, string>>> {
  const paths = (await readdir(dir, { recursive: true }))
    .map(String)
    .filter((path) => !/^(?:\.sovrium|snapshot)/.test(path))
    .toSorted()
  const files = await Promise.all(
    paths.map(async (path) =>
      (await stat(join(dir, path))).isFile()
        ? ([path, await readFile(join(dir, path), 'utf-8')] as const)
        : undefined
    )
  )
  return Object.fromEntries(files.filter((file) => file !== undefined))
}

/** What one import of the sales base left: the app, the report, and the files as they were before. */
interface Imported {
  readonly ws: Workspace
  readonly report: ImportReport
  readonly match: NonNullable<ImportReport['match']>
  readonly before: Readonly<Record<string, string>>
}

/** Import the sales base into the sales app, then run `check` on what it left. */
async function afterImport(check: (imported: Imported) => Promise<void>): Promise<void> {
  const ws = await workspace()
  try {
    const before = await projectFiles(ws.dir)
    const report = await expectImported(ws, await fetchBase(ws))
    expect(report.match, 'the report says nothing of where the records went').toBeDefined()
    await check({ ws, report, match: report.match!, before })
  } finally {
    await ws.cleanup()
  }
}

/** Where the report says the records of one source table are. */
function placeOf(match: ImportReport['match'], source: string) {
  expect(match, 'the report says nothing of where the records went').toBeDefined()
  return match?.tables.find((table) => table.source === source)
}

/** CLI-IMPORT-INTO-TEMPLATE-001 */
async function expectTablesFilled({ ws, match, before }: Imported): Promise<void> {
  // The app's own Contacts, Companies and Deals hold the base's records, each value in its field
  expect(await column(ws, 'contacts', 'name')).toEqual([
    'Ahmed Benali',
    'Clara Vogt',
    'Inès Moreau',
    'Marc Lefèvre',
  ])
  expect(await contact(ws, 'Ahmed Benali')).toMatchObject({
    email: 'ahmed@harbour-logistics.example',
    phone: '+33 2 61 91 00 03',
    source_id: SALES_IDS.contacts.ahmed,
  })
  expect(await column(ws, 'companies', 'city')).toEqual(['Saint-Malo', 'Zürich'])
  expect(await column(ws, 'deals', 'name')).toEqual(['Autumn menu', 'Summer terrace', 'Trial week'])

  // No second table and no second page was written for them, and the app's own page is untouched
  const added = await addedEntries(ws)
  expect(added.tables.toSorted()).toEqual(['clients', 'suppliers'])
  expect(added.pages.toSorted()).toEqual(['/clients', '/suppliers'])
  const page = 'config/pages/contacts.yaml'
  expect(await readFile(join(ws.dir, page), 'utf-8')).toBe(before[page])

  // The report counts them where they are
  expect(placeOf(match, 'Contacts')).toMatchObject({
    table: 'contacts',
    label: 'Contacts',
    outcome: 'filled',
    records: 4,
  })
  expect(placeOf(match, 'Companies')).toMatchObject({ table: 'companies', outcome: 'filled' })
  expect(placeOf(match, 'Deals')).toMatchObject({ table: 'deals', outcome: 'filled' })
}

/** CLI-IMPORT-INTO-TEMPLATE-002 */
async function expectWholeWordsOnly(): Promise<void> {
  const ws = await workspace()
  try {
    // GIVEN: a French export of the companies, and an old list whose name only CONTAINS "contacts"
    await writeFile(
      join(ws.dir, 'Sociétés.csv'),
      'id,Raison sociale,VILLE,Site web\nsoc-1,Biscuiterie du Port,Roscoff,https://port.example\n'
    )
    await writeFile(
      join(ws.dir, 'Contacts archive.csv'),
      'id,Nom complet,Quitté en\nold-1,Jeanne Kervella,2019\n'
    )

    // WHEN: both are imported
    const companies = await expectImported(ws, 'Sociétés.csv')
    const archive = await expectImported(ws, 'Contacts archive.csv')

    // THEN: the French words found their place, whatever the case and the accents
    expect(placeOf(companies.match, 'Sociétés')).toMatchObject({
      table: 'companies',
      outcome: 'filled',
    })
    expect(await rows(ws, 'SELECT name, city, website FROM companies')).toEqual([
      { name: 'Biscuiterie du Port', city: 'Roscoff', website: 'https://port.example' },
    ])

    // AND: a name that only contains a word matched nothing: it is a list of its own
    expect(placeOf(archive.match, 'Contacts archive')).toMatchObject({ outcome: 'added' })
    expect(await column(ws, 'contacts', 'name')).toEqual([])
    expect((await addedEntries(ws)).tables).toEqual(['contacts_archive'])
  } finally {
    await ws.cleanup()
  }
}

/** CLI-IMPORT-INTO-TEMPLATE-003 */
async function expectLinksFollowTheirTable({ ws }: Imported): Promise<void> {
  // "Employer" is no word of the app: it points to Companies, so it is the contact's company
  const people = await rows(
    ws,
    `SELECT p.name AS person, c.name AS company FROM contacts p LEFT JOIN companies c ON c.id = p.company ORDER BY p.name`
  )
  expect(people).toEqual([
    { person: 'Ahmed Benali', company: 'Harbour Logistics' },
    { person: 'Clara Vogt', company: 'Vogt Design' },
    { person: 'Inès Moreau', company: null },
    { person: 'Marc Lefèvre', company: null },
  ])
  const contacts = await tableConfig(ws, 'contacts')
  expect(contacts.fields.map((field) => field.name)).not.toContain('employer')

  const deals = await rows(
    ws,
    `SELECT c.name AS company FROM deals d JOIN companies c ON c.id = d.company WHERE d.name = 'Autumn menu'`
  )
  expect(deals).toEqual([{ company: 'Harbour Logistics' }])
}

/** CLI-IMPORT-INTO-TEMPLATE-004 */
async function expectAmbiguousTableKeptApart({ ws, match }: Imported): Promise<void> {
  // "Clients" is a word of both Companies and Contacts: neither received them
  expect(await column(ws, 'clients', 'name')).toEqual(['Maison Brun', 'Odette Riou'])
  expect(await column(ws, 'companies', 'name')).toEqual(['Harbour Logistics', 'Vogt Design'])
  expect(await column(ws, 'contacts', 'name')).toHaveLength(4)

  // They have a page, and the report says what the import could not tell
  expect((await addedEntries(ws)).pages).toContain('/clients')
  expect(placeOf(match, 'Clients')).toMatchObject({
    table: 'clients',
    outcome: 'kept-apart',
    records: 2,
    couldBe: ['companies', 'contacts'],
    path: '/clients',
  })
}

/** CLI-IMPORT-INTO-TEMPLATE-005 */
async function expectNothingStopsTheImport({ ws, match }: Imported): Promise<void> {
  // A table the app has no place for is added beside, with its page, though --pages was not asked for
  expect(await column(ws, 'suppliers', 'delivers')).toEqual(['Flour', 'Salt'])
  expect(placeOf(match, 'Suppliers')).toMatchObject({
    table: 'suppliers',
    outcome: 'added',
    path: '/suppliers',
  })

  // A second list for a place already taken is kept apart under the next free name
  await writeFile(
    join(ws.dir, 'contacts.csv'),
    'id,Name,Email\nfair-1,Nolwenn Le Gall,nolwenn@fair.example\n'
  )
  const second = await expectImported(ws, 'contacts.csv')
  expect(placeOf(second.match, 'contacts')).toMatchObject({
    table: 'contacts_2',
    outcome: 'kept-apart',
    couldBe: ['contacts'],
    path: '/contacts_2',
  })
  expect(await column(ws, 'contacts_2', 'name')).toEqual(['Nolwenn Le Gall'])
  expect(await column(ws, 'contacts', 'name')).toHaveLength(4)
}

/** CLI-IMPORT-INTO-TEMPLATE-006 */
async function expectOwnDetailsCameToo({ ws, match }: Imported): Promise<void> {
  // The person's own field is now a field of the app's Contacts, with her values
  const contacts = await tableConfig(ws, 'contacts')
  expect(fieldOf(contacts, 'dietary_needs')).toMatchObject({ label: 'Dietary needs' })
  expect((await contact(ws, 'Inès Moreau'))['dietary_needs']).toBe('No shellfish')
  expect((await contact(ws, 'Marc Lefèvre'))['dietary_needs']).toBeNull()
  expect(match.addedFields).toContainEqual({
    table: 'contacts',
    field: 'dietary_needs',
    label: 'Dietary needs',
    source: 'Dietary needs',
  })

  // A field the base does not have stays, and stays empty
  expect(fieldOf(contacts, 'last_contacted')).toMatchObject({ type: 'date' })
  const dates = await rows(ws, 'SELECT name FROM contacts WHERE last_contacted IS NOT NULL')
  expect(dates).toEqual([])

  // The file was added to, not written over: the author's comments are still there
  const text = await readFile(join(ws.dir, 'config', 'tables', 'contacts.yaml'), 'utf-8')
  expect(text).toContain('# The people at those accounts.')
  expect(text).toContain('# One person, one record.')
}

/** CLI-IMPORT-INTO-TEMPLATE-007 */
async function expectChoicesCameToo({ ws, match }: Imported): Promise<void> {
  // The app's own stages come first with their colours, then the one only the base had
  const stage = fieldOf(await tableConfig(ws, 'deals'), 'stage')
  expect(optionsOf(stage)).toEqual(['Lead', 'Proposal', 'Won', 'Tasting'])
  expect((stage['options'] as readonly unknown[])[2]).toEqual({ value: 'Won', color: '#dcfce7' })
  expect(await rows(ws, 'SELECT name, stage FROM deals ORDER BY name')).toEqual([
    { name: 'Autumn menu', stage: 'Won' },
    { name: 'Summer terrace', stage: 'Tasting' },
    { name: 'Trial week', stage: 'Lead' },
  ])
  expect(match.addedChoices).toContainEqual({
    table: 'deals',
    field: 'stage',
    choices: ['Tasting'],
  })

  // A choice that is a listed word became the app's own: "Patron" is Owner, "Signed client" Customer
  expect((await contact(ws, 'Inès Moreau'))['role']).toBe('Owner')
  expect(optionsOf(fieldOf(await tableConfig(ws, 'contacts'), 'role'))).toEqual([
    'Owner',
    'Buyer',
    'Sommelier',
  ])
  const status = fieldOf(await tableConfig(ws, 'companies'), 'status')
  expect(optionsOf(status)).toEqual(['Prospect', 'Customer'])
}

/** CLI-IMPORT-INTO-TEMPLATE-008 */
async function expectValueWithNoPlaceKept({ ws, match }: Imported): Promise<void> {
  // Two amounts are amounts; the sentence is kept as written, in a field of its own
  expect(await rows(ws, 'SELECT name, amount, amount_original FROM deals ORDER BY name')).toEqual([
    { name: 'Autumn menu', amount: 4800, amount_original: null },
    { name: 'Summer terrace', amount: 1250.5, amount_original: null },
    { name: 'Trial week', amount: null, amount_original: 'around 300, to be agreed' },
  ])
  const deals = await tableConfig(ws, 'deals')
  expect(fieldOf(deals, 'amount')).toMatchObject({ type: 'currency', currency: 'EUR' })
  expect(fieldOf(deals, 'amount_original')).toMatchObject({ label: 'Amount (original)' })
  expect(match.keptValues).toEqual([
    { table: 'deals', field: 'amount', keptIn: 'amount_original', records: 1 },
  ])
}

/** CLI-IMPORT-INTO-TEMPLATE-009 */
async function expectOnlyBrokenRulesLifted({ ws, match }: Imported): Promise<void> {
  // Two people share an address and one deal has no company: both records are there
  const shared = await rows(
    ws,
    `SELECT name FROM contacts WHERE email = 'bonjour@lepetitnavire.example' ORDER BY name`
  )
  expect(shared).toEqual([{ name: 'Inès Moreau' }, { name: 'Marc Lefèvre' }])
  expect(await rows(ws, `SELECT company FROM deals WHERE name = 'Trial week'`)).toEqual([
    { company: null },
  ])

  // Those two rules are off, and the rules every record follows are still on
  const contacts = await tableConfig(ws, 'contacts')
  const deals = await tableConfig(ws, 'deals')
  expect(fieldOf(contacts, 'email')['unique'] ?? false).toBe(false)
  expect(fieldOf(deals, 'company')['required'] ?? false).toBe(false)
  expect(fieldOf(contacts, 'name')['required']).toBe(true)
  expect(fieldOf(deals, 'name')['required']).toBe(true)
  expect(match.liftedRules.toSorted((a, b) => a.table.localeCompare(b.table))).toEqual([
    { table: 'contacts', field: 'email', rule: 'unique', records: 2 },
    { table: 'deals', field: 'company', rule: 'required', records: 1 },
  ])
}

/** CLI-IMPORT-INTO-TEMPLATE-010 */
async function expectReportInPlainWords(): Promise<void> {
  const ws = await workspace()
  try {
    // GIVEN: the base, read; WHEN: it is imported and the report is printed as text
    const result = await runImport(ws, [await fetchBase(ws), '--write', '--apply'])
    expect(result.exitCode, result.stderr).toBe(0)

    // THEN: the report opens on where the records are, in the words the app shows
    const section = /Your records \(13\):\n((?: {2}.*\n)+)/.exec(result.stdout)?.[1] ?? ''
    expect(section, result.stdout).toMatch(/4 records are now in Contacts\b/)
    expect(section).toMatch(/2 records are now in Companies\b/)
    expect(section).toMatch(/3 records are now in Deals\b/)

    // AND: what came with them
    expect(section).toMatch(/Contacts.*Dietary needs/)
    expect(section).toMatch(/Stage.*Tasting/)
    expect(section).toMatch(/Amount \(original\)/)

    // AND: what was kept apart, why, and how to settle it
    expect(section).toMatch(/Clients.*\/clients.*Companies or Contacts.*import\.yaml/)
    expect(section).toMatch(/Suppliers.*\/suppliers/)

    // AND: which rules were lifted, by what they mean
    expect(section).toMatch(/Email.*Contacts.*2 records/)
    expect(section).toMatch(/Company.*Deals.*1 record\b/)

    // AND: none of it needs a word a business owner does not use
    expect(section).not.toMatch(/\b(?:unique|required|constraint|schema|source_id|upsert|seed)\b/i)

    // AND: nor does the rest of the report, down to its last line
    expect(result.stdout).not.toMatch(/source id|keyed by|upsert|seeded|inserted/i)
  } finally {
    await ws.cleanup()
  }
}

/** CLI-IMPORT-INTO-TEMPLATE-011 */
async function expectDecisionsRecorded({ ws }: Imported): Promise<void> {
  // The author's words are byte for byte what they were, and the decisions follow them
  const text = await matchFileText(ws)
  expect(text.startsWith(SALES_WORDS)).toBe(true)

  const { decisions = [] } = await matchFile(ws)
  expect(decisions.map((one) => [one.source, one.into])).toEqual([
    ['Companies', 'companies'],
    ['Contacts', 'contacts'],
    ['Deals', 'deals'],
    ['Clients', 'clients'],
    ['Suppliers', 'suppliers'],
  ])
  const contacts = decisions.find((one) => one.source === 'Contacts')
  expect(contacts).toMatchObject({
    from: SALES_SOURCE,
    id: 'tblContacts000001',
    fields: {
      'Full name': 'name',
      'E-mail': 'email',
      Mobile: 'phone',
      Employer: 'company',
      'Dietary needs': 'dietary_needs',
    },
    choices: { Role: { Patron: 'Owner', Buyer: 'Buyer', Sommelier: 'Sommelier' } },
  })
  expect(decisions.find((one) => one.source === 'Clients')?.couldBe).toEqual([
    'companies',
    'contacts',
  ])

  // The file is committed with the app, so it holds the name of no one
  expect(text).not.toMatch(/Inès|Benali|Vogt|Brun|@/)
}

/** CLI-IMPORT-INTO-TEMPLATE-012 */
async function expectCorrectionFollowed({ ws }: Imported): Promise<void> {
  // GIVEN: the person, or her AI, settles what the import could not tell
  const text = await matchFileText(ws)
  expect(text).toContain('into: clients')
  await writeFile(
    join(ws.dir, 'import.yaml'),
    text.replace('into: clients', 'into: companies'),
    'utf-8'
  )

  // WHEN: the same base is imported again
  const report = await expectImported(ws, 'snapshot')

  // THEN: the clients are companies, in the fields the app has for them
  expect(placeOf(report.match, 'Clients')).toMatchObject({
    table: 'companies',
    outcome: 'filled',
    records: 2,
  })
  expect(await rows(ws, `SELECT city FROM companies WHERE name = 'Maison Brun'`)).toEqual([
    { city: 'Cancale' },
  ])
  expect(await column(ws, 'companies', 'name')).toHaveLength(4)

  // AND: the correction is kept, and the first list is left for her to remove
  const { decisions = [] } = await matchFile(ws)
  expect(decisions.find((one) => one.source === 'Clients')?.into).toBe('companies')
  expect(await column(ws, 'clients', 'name')).toHaveLength(2)
}

/** CLI-IMPORT-INTO-TEMPLATE-013 */
async function expectPreviewWritesNothing(): Promise<void> {
  const ws = await workspace()
  try {
    // GIVEN: the base, read, and the project as it is
    const snapshot = await fetchBase(ws)
    const before = await projectFiles(ws.dir)

    // WHEN: the import is run without --write
    const preview = await expectImported(ws, snapshot, [])

    // THEN: no file changed, import.yaml included
    expect(await projectFiles(ws.dir)).toEqual(before)

    // AND: the preview says what the real run then says
    expect(preview.match?.tables).toHaveLength(5)
    const real = await expectImported(ws, snapshot)
    expect(preview.match).toEqual(real.match)
  } finally {
    await ws.cleanup()
  }
}

/** CLI-IMPORT-INTO-TEMPLATE-014 */
async function expectUnreadableFileRefused(): Promise<void> {
  // GIVEN: an import.yaml with a misspelt key
  const ws = await workspace(SALES_WORDS.replace('names: [person', 'name: [person'))
  try {
    const snapshot = await fetchBase(ws)
    const before = await projectFiles(ws.dir)

    // WHEN: the base is imported
    const result = await runImport(ws, [snapshot, '--write', '--apply'])

    // THEN: it is refused, naming the file and the place, and nothing was written
    expect(result.exitCode).toBe(1)
    expect(result.stderr).toContain('import.yaml')
    expect(result.stderr).toMatch(/words.*contacts.*name\b/s)
    expect(await projectFiles(ws.dir)).toEqual(before)
  } finally {
    await ws.cleanup()
  }
}

/** CLI-IMPORT-INTO-TEMPLATE-015 */
async function expectTemplateReceivesTheBase(): Promise<void> {
  const parent = await mkdtemp(join(tmpdir(), 'sovrium-import-start-'))
  const root = await writeVendorRoot(join(parent, 'vendor'), SALES_BASE)
  const vendor = await startImportVendorServer({ root, pageSize: 100 })
  const dir = join(parent, 'app')
  const dbPath = join(parent, 'database.db')
  try {
    // WHEN: an app is started from the base, in the template built for it
    const started = await captureCliCommand('init', [dir, '--from', TEMPLATES.sales.source], {
      env: { ...vendor.env, ...AIRTABLE_ENV, DATABASE_URL: `file:${dbPath}` },
      timeout: 180_000,
    })
    expect(started.exitCode, `${started.stdout}\n${started.stderr}`).toBe(0)

    // THEN: the template brought its own words, and the import wrote what it decided under them
    const shipped = await readFile(templatePath(TEMPLATES.sales.slug, 'import.yaml'), 'utf-8')
    const text = await readFile(join(dir, 'import.yaml'), 'utf-8')
    expect(text.startsWith(shipped.trimEnd())).toBe(true)
    const file = decodeOrThrow(importMatchFileSchema)(Bun.YAML.parse(text))
    expect(Object.keys(file.words ?? {})).toEqual(
      expect.arrayContaining(['companies', 'contacts', 'deals'])
    )
    const placed = Object.fromEntries((file.decisions ?? []).map((one) => [one.source, one.into]))
    expect(placed).toMatchObject({
      Companies: 'companies',
      Contacts: 'contacts',
      Deals: 'deals',
      Clients: 'clients',
    })

    // AND: the people are on the template's own Contacts, and the app validates
    const db = new SqliteTestManager(dbPath)
    const people = await db.executeQuery('SELECT name FROM contacts ORDER BY name')
    expect((people.rows as readonly Row[]).map((row) => row['name'])).toEqual([
      'Ahmed Benali',
      'Clara Vogt',
      'Inès Moreau',
      'Marc Lefèvre',
    ])
    const validated = await captureCliCommand('validate', [join(dir, 'app.yaml')])
    expect(validated.exitCode, validated.stderr).toBe(0)
  } finally {
    await vendor.close()
    await rm(parent, { recursive: true, force: true })
  }
}

/** CLI-IMPORT-INTO-TEMPLATE-016 */
async function expectPrintedCommandsFinish(): Promise<void> {
  const parent = await mkdtemp(join(tmpdir(), 'sovrium-import-resume-'))
  const vendor = await startImportVendorServer()
  const dir = join(parent, 'app')
  const env = {
    ...vendor.env,
    ...TEMPLATES.withoutWords.env,
    DATABASE_URL: `file:${join(parent, 'database.db')}`,
  }
  try {
    // GIVEN: a template with no words of its own, holding a table the source has too
    const stopped = await captureCliCommand(
      'init',
      [dir, '--from', TEMPLATES.withoutWords.source],
      {
        env,
        timeout: 180_000,
      }
    )
    expect(stopped.exitCode).toBe(1)
    expect(stopped.stderr).toContain(`"${TEMPLATES.withoutWords.table}"`)

    // WHEN: the import command it prints is run exactly as printed
    const printed = /^ {2}sovrium import (?!fetch)(.+)$/m.exec(stopped.stderr)?.[1] ?? ''
    expect(printed, stopped.stderr).toContain('--write --apply')
    const finished = await captureCliCommand('import', printed.trim().split(/\s+/), {
      cwd: dir,
      env,
      timeout: 120_000,
    })

    // THEN: it finishes the job
    expect(finished.exitCode, `sovrium import ${printed}\n${finished.stderr}`).toBe(0)
    expect(existsSync(join(dir, 'seed', 'import'))).toBe(true)
  } finally {
    await vendor.close()
    await rm(parent, { recursive: true, force: true })
  }
}

/** CLI-IMPORT-INTO-TEMPLATE-017 */
async function expectThousandsLand(): Promise<void> {
  const ws = await workspace()
  try {
    // GIVEN: an export of several thousand people: a cell in three empty, one address in ten shared,
    // accents throughout, and a note longer than a page
    const note = 'Prefers a call before nine. '.repeat(200).trim()
    const lines = Array.from({ length: MANY_CONTACTS }, (_, index) => {
      const phone = index % 3 === 0 ? '' : `+33 6 3998${String(index).padStart(4, '0')}`
      const email = index % 10 === 0 ? 'accueil@coop.example' : `p${String(index)}@coop.example`
      return `c-${String(index)},Zoë Le Guénédal ${String(index)},${email},${phone},${index === 7 ? note : ''}`
    })
    await writeFile(
      join(ws.dir, 'people.csv'),
      ['id,Full name,Email,Mobile,Remarks', ...lines, ''].join('\n')
    )

    // WHEN: it is imported
    const report = await expectImported(ws, 'people.csv')

    // THEN: every one of them is in the app's Contacts, whole
    expect(placeOf(report.match, 'people')).toMatchObject({
      table: 'contacts',
      outcome: 'filled',
      records: MANY_CONTACTS,
    })
    expect(await rows(ws, 'SELECT COUNT(*) AS n FROM contacts')).toEqual([{ n: MANY_CONTACTS }])
    expect(await contact(ws, 'Zoë Le Guénédal 7')).toMatchObject({
      email: 'p7@coop.example',
      phone: '+33 6 39980007',
      remarks: note,
    })
    expect((await contact(ws, 'Zoë Le Guénédal 9'))['phone']).toBeNull()
  } finally {
    await ws.cleanup()
  }
}

/** The app's Companies, with the public list of shops its author publishes on a website. */
const PUBLIC_VIEW = `views:
  - id: shop_list
    name: Shop list
    fields: [name, city]
    permissions: { public: true }
`

/** CLI-IMPORT-INTO-TEMPLATE-026 */
async function expectPublicTableTold(): Promise<void> {
  const ws = await workspace()
  try {
    // GIVEN: an app that shows one view of Companies to people who are not signed in
    const companies = join(ws.dir, 'config', 'tables', 'companies.yaml')
    await writeFile(companies, `${await readFile(companies, 'utf-8')}${PUBLIC_VIEW}`, 'utf-8')
    const snapshot = await fetchBase(ws)

    // WHEN: the import is previewed
    const preview = await expectImported(ws, snapshot, [])

    // THEN: the report says it before a record is written, and names that table only
    expect(placeOf(preview.match, 'Companies')).toMatchObject({ outcome: 'filled' })
    expect(preview.match?.shownToEveryone).toEqual([{ table: 'companies', view: 'Shop list' }])

    // AND: the text report says it in plain words
    const printed = await runImport(ws, [snapshot])
    expect(printed.exitCode, printed.stderr).toBe(0)
    expect(printed.stdout).toMatch(/Companies.*without signing in.*Shop list/)
  } finally {
    await ws.cleanup()
  }
}

/** CLI-IMPORT-INTO-TEMPLATE-027 */
async function expectOneFieldPerPlace(): Promise<void> {
  const ws = await workspace()
  const other = await workspace()
  try {
    // GIVEN: a sheet with two columns that are both words of the app's one Phone
    await writeFile(
      join(ws.dir, 'people.csv'),
      [
        'id,Nom complet,Téléphone,Portable',
        'p-1,Ahmed Benali,+33 2 61 91 00 03,+33 6 39 98 00 03',
        'p-2,Clara Vogt,,+44 7700 900004',
        '',
      ].join('\n')
    )

    // WHEN: it is imported
    const told = await importInWords(ws, 'people.csv')

    // THEN: the first of the two fills Phone, whole; the second is beside it, whole; no number is lost,
    // and none is moved from one column to the other
    expect(await rows(ws, 'SELECT name, phone, portable FROM contacts ORDER BY name')).toEqual([
      { name: 'Ahmed Benali', phone: '+33 2 61 91 00 03', portable: '+33 6 39 98 00 03' },
      { name: 'Clara Vogt', phone: null, portable: '+44 7700 900004' },
    ])
    expect(fieldOf(await tableConfig(ws, 'contacts'), 'portable')).toMatchObject({
      label: 'Portable',
    })
    expect((await matchFile(ws)).decisions?.[0]?.fields).toMatchObject({
      Téléphone: 'phone',
      Portable: 'portable',
    })

    // AND: the report says which one is in Phone, and where the other is
    expect(told).toMatch(/Phone in Contacts.*Téléphone.*Portable/)

    // GIVEN: the same in a sheet where the second column carries the app's own name
    await writeFile(
      join(other.dir, 'people.csv'),
      'id,Full name,Mobile,Phone\np-1,Ahmed Benali,+33 6 39 98 00 03,+33 2 61 91 00 03\n'
    )

    // WHEN: it is imported
    await expectImported(other, 'people.csv')

    // THEN: the app's own name wins over a listed word, wherever the column stands
    expect(await contact(other, 'Ahmed Benali')).toMatchObject({
      phone: '+33 2 61 91 00 03',
      mobile: '+33 6 39 98 00 03',
    })
  } finally {
    await ws.cleanup()
    await other.cleanup()
  }
}

/** CLI-IMPORT-INTO-TEMPLATE-028 */
async function expectTwoHalvesMakeAName(): Promise<void> {
  const ws = await workspace()
  const whole = await workspace()
  const split = await workspace(TWO_NAMES_WORDS)
  try {
    // GIVEN: an app with one Name, and a sheet with a last name before a first name, some cells empty
    await writeFile(
      join(ws.dir, 'people.csv'),
      'id,Nom,Prénom\np-1,Moreau,Inès\np-2,,Yann\np-3,Kervella,\n'
    )

    // WHEN: it is imported
    const told = await importInWords(ws, 'people.csv')

    // THEN: the two halves are one name, in the order the app's words give, with no stray space
    expect(await column(ws, 'contacts', 'name')).toEqual(['Inès Moreau', 'Kervella', 'Yann'])
    const contacts = await tableConfig(ws, 'contacts')
    expect(contacts.fields.map((field) => field.name)).not.toContain('prenom')
    expect(contacts.fields.map((field) => field.name)).not.toContain('nom')
    expect(fieldOf(contacts, 'name')['required']).toBe(true)

    // AND: the decision and the report say so
    expect((await matchFile(ws)).decisions?.[0]?.fields).toMatchObject({
      Prénom: 'name',
      Nom: 'name',
    })
    expect(told).toMatch(/Name in Contacts.*Prénom.*Nom/)

    // GIVEN: a sheet that has the whole name too
    await writeFile(
      join(whole.dir, 'people.csv'),
      'id,Prénom,Nom,Nom complet\np-1,Inès,Moreau,Dr Inès Moreau\n'
    )

    // WHEN: it is imported
    await expectImported(whole, 'people.csv')

    // THEN: the whole name is the name, and the two halves are kept beside it
    expect(await contact(whole, 'Dr Inès Moreau')).toMatchObject({ prenom: 'Inès', nom: 'Moreau' })

    // GIVEN: an app that has a first name and a last name
    await splitContactName(split.dir)
    await writeFile(join(split.dir, 'people.csv'), 'id,Nom,Prénom\np-1,Moreau,Inès\n')

    // WHEN: the sheet is imported there
    await expectImported(split, 'people.csv')

    // THEN: each half is in its own field
    expect(await rows(split, 'SELECT first_name, last_name FROM contacts')).toEqual([
      { first_name: 'Inès', last_name: 'Moreau' },
    ])
  } finally {
    await ws.cleanup()
    await whole.cleanup()
    await split.cleanup()
  }
}

/** CLI-IMPORT-INTO-TEMPLATE-029 */
async function expectUnsettledLinksPlacedByName(): Promise<void> {
  const ws = await workspace()
  const named = await workspace(
    SALES_WORDS.replace(
      '      website: [site,',
      '      delivered_with: [parent company]\n      website: [site,'
    )
  )
  try {
    // GIVEN: an app whose one link from a company to another is "Delivered with"
    await addDeliveredWith(ws.dir)

    // WHEN: a base is imported whose companies have a "Parent company", and whose contacts have two
    // links to a company, "Introduced by" and "Company"
    const told = await importInWords(ws, await fetchBase(ws, SALES_BASE_WITH_MORE_LINKS))

    // THEN: a parent is not taken for a delivery partner: it is a link of its own, still tied
    const companies = await rows(
      ws,
      `SELECT c.name AS company, c.delivered_with, p.name AS parent FROM companies c LEFT JOIN companies p ON p.id = c.parent_company ORDER BY c.name`
    )
    expect(companies).toEqual([
      { company: 'Harbour Logistics', delivered_with: null, parent: null },
      { company: 'Vogt Design', delivered_with: null, parent: 'Harbour Logistics' },
    ])
    expect(fieldOf(await tableConfig(ws, 'companies'), 'parent_company')).toMatchObject({
      label: 'Parent company',
      type: 'relationship',
      relatedTable: 'companies',
    })

    // AND: of the two links to a company, the one of that name fills Company, the other is beside it
    const clara = await rows(
      ws,
      `SELECT c.name AS company, i.name AS introduced_by FROM contacts p JOIN companies c ON c.id = p.company JOIN companies i ON i.id = p.introduced_by WHERE p.name = 'Clara Vogt'`
    )
    expect(clara).toEqual([{ company: 'Vogt Design', introduced_by: 'Harbour Logistics' }])

    // AND: the report says what the link could have been, and where to settle it
    expect(told).toMatch(/Parent company in Companies.*Delivered with.*import\.yaml/)

    // GIVEN: the same app, whose author says a parent company IS what it calls "Delivered with"
    await addDeliveredWith(named.dir)

    // WHEN: the same base is imported
    await expectImported(named, await fetchBase(named, SALES_BASE_WITH_MORE_LINKS))

    // THEN: the link fills the app's own, and no second one is added
    expect(
      await rows(
        named,
        `SELECT p.name AS partner FROM companies c JOIN companies p ON p.id = c.delivered_with WHERE c.name = 'Vogt Design'`
      )
    ).toEqual([{ partner: 'Harbour Logistics' }])
    const fields = (await tableConfig(named, 'companies')).fields.map((field) => field.name)
    expect(fields).not.toContain('parent_company')
  } finally {
    await ws.cleanup()
    await named.cleanup()
  }
}

/** Each contact with the company she is tied to, by the names the app shows. */
const peopleAndCompanies = (ws: Workspace): Promise<readonly Row[]> =>
  rows(
    ws,
    `SELECT p.name AS person, c.name AS company FROM contacts p LEFT JOIN companies c ON c.id = p.company ORDER BY p.name`
  )

/** A plain list of people, each with the name of her company: what most tools export. */
const PEOPLE_WITH_COMPANIES = `Prénom,Nom,E-mail,Société
Ahmed,Benali,ahmed@harbour-logistics.example,Harbour Logistics
Nolwenn,Le Gall,nolwenn@moulin.example,Moulin de la Rance
Yann,Le Gall,yann@moulin.example,moulin de la rance
Inès,Moreau,ines@moreau.example,
`

/** CLI-IMPORT-INTO-TEMPLATE-030 */
async function expectNamesBecomeLinks(): Promise<void> {
  const ws = await workspace()
  try {
    // GIVEN: an app with no record yet, and a plain list of people with the name of their company
    await writeFile(join(ws.dir, 'people.csv'), PEOPLE_WITH_COMPANIES)

    // WHEN: it is imported
    const told = await importInWords(ws, 'people.csv')

    // THEN: each person is tied to her company, written twice in two ways but there once
    expect(await peopleAndCompanies(ws)).toEqual([
      { person: 'Ahmed Benali', company: 'Harbour Logistics' },
      { person: 'Inès Moreau', company: null },
      { person: 'Nolwenn Le Gall', company: 'Moulin de la Rance' },
      { person: 'Yann Le Gall', company: 'Moulin de la Rance' },
    ])
    expect(await column(ws, 'companies', 'name')).toEqual([
      'Harbour Logistics',
      'Moulin de la Rance',
    ])

    // AND: no text field was added for it, and the report says what was tied and what was added
    const fields = (await tableConfig(ws, 'contacts')).fields.map((field) => field.name)
    expect(fields).not.toContain('societe')
    expect(fields).not.toContain('company_original')
    expect(told).toMatch(/3 records in Contacts.*Company.*Société/)
    expect(told).toMatch(/2 records.*added to Companies/)

    // AND: import.yaml, which is committed, names no company
    expect(await matchFileText(ws)).not.toMatch(/Harbour|Moulin/)

    // GIVEN: a company renamed in the app since, and a list of deals naming both
    await rows(
      ws,
      `UPDATE companies SET name = 'Moulin du Légué' WHERE name = 'Moulin de la Rance'`
    )
    await writeFile(
      join(ws.dir, 'deals.csv'),
      'id,Deal name,Company\nd-1,Autumn menu,HARBOUR LOGISTICS\nd-2,Flour contract,Moulin du Légué\n'
    )

    // WHEN: the deals are imported
    await expectImported(ws, 'deals.csv')

    // THEN: they are tied to the companies the app holds now, and none was added
    expect(
      await rows(
        ws,
        `SELECT d.name AS deal, c.name AS company FROM deals d LEFT JOIN companies c ON c.id = d.company ORDER BY d.name`
      )
    ).toEqual([
      { deal: 'Autumn menu', company: 'Harbour Logistics' },
      { deal: 'Flour contract', company: 'Moulin du Légué' },
    ])
    expect(await column(ws, 'companies', 'name')).toHaveLength(2)
  } finally {
    await ws.cleanup()
  }
}

/** CLI-IMPORT-INTO-TEMPLATE-031 */
async function expectNameOfTwoRecordsNotGuessed(): Promise<void> {
  const ws = await workspace()
  try {
    // GIVEN: an app that holds two companies of the same name, and one of another
    await writeFile(
      join(ws.dir, 'companies.csv'),
      'id,Name,Town\nc-1,Harbour Logistics,Saint-Malo\nc-2,Harbour Logistics,Le Havre\nc-3,Vogt Design,Zürich\n'
    )
    await expectImported(ws, 'companies.csv')
    expect(await column(ws, 'companies', 'name')).toHaveLength(3)

    // WHEN: a list of people naming them is imported
    await writeFile(
      join(ws.dir, 'people.csv'),
      'id,Full name,Company\np-1,Ahmed Benali,Harbour Logistics\np-2,Clara Vogt,Vogt Design\n'
    )
    const told = await importInWords(ws, 'people.csv')

    // THEN: the name only one company has is tied, the other is left empty rather than guessed
    expect(await peopleAndCompanies(ws)).toEqual([
      { person: 'Ahmed Benali', company: null },
      { person: 'Clara Vogt', company: 'Vogt Design' },
    ])
    expect(await column(ws, 'companies', 'name')).toHaveLength(3)

    // AND: the name is kept as written beside it, and the report says why
    expect((await contact(ws, 'Ahmed Benali'))['company_original']).toBe('Harbour Logistics')
    expect((await contact(ws, 'Clara Vogt'))['company_original']).toBeNull()
    expect(told).toMatch(/1 record in Contacts.*more than one.*Companies.*Company \(original\)/)
  } finally {
    await ws.cleanup()
  }
}

/** CLI-IMPORT-INTO-TEMPLATE-041 */
async function expectSignsInsideANumberTellNamesApart(): Promise<void> {
  const ws = await workspace()
  try {
    // GIVEN: an app holding a branch whose name differs from another by a sign inside its number
    await writeFile(join(ws.dir, 'companies.csv'), 'id,Name,Town\nc-1,Branch 15,Saint-Malo\n')
    await expectImported(ws, 'companies.csv')

    // WHEN: a list of people naming both is imported
    await writeFile(
      join(ws.dir, 'people.csv'),
      'id,Full name,Company\np-1,Ahmed Benali,branch 15\np-2,Clara Vogt,Branch 1.5\np-3,Yann Le Gall,"BRANCH 1,5"\n'
    )
    await expectImported(ws, 'people.csv')

    // THEN: the one the app holds is tied, and the other is added once as a company of its own
    expect(await peopleAndCompanies(ws)).toEqual([
      { person: 'Ahmed Benali', company: 'Branch 15' },
      { person: 'Clara Vogt', company: 'Branch 1.5' },
      { person: 'Yann Le Gall', company: 'Branch 1.5' },
    ])
    expect(await column(ws, 'companies', 'name')).toHaveLength(2)
  } finally {
    await ws.cleanup()
  }
}

/** An agency's app serving two customers: each has its companies and contacts, both read the regions. */
const TWO_CUSTOMERS_APP: AppEncoded = {
  name: 'fernhill-agency',
  auth: {
    strategies: [{ type: 'emailAndPassword' }],
    organizations: { sharedTables: ['regions'] },
  },
  tables: [
    {
      id: 1,
      name: 'regions',
      label: 'Region',
      labelPlural: 'Regions',
      fields: [{ id: 1, name: 'name', label: 'Name', type: 'single-line-text' }],
      permissions: { read: 'all' },
    },
    {
      id: 2,
      name: 'companies',
      label: 'Company',
      labelPlural: 'Companies',
      fields: [{ id: 1, name: 'name', label: 'Name', type: 'single-line-text' }],
      permissions: { read: ['admin', 'organization:member'] },
    },
    {
      id: 3,
      name: 'contacts',
      label: 'Contact',
      labelPlural: 'Contacts',
      fields: [
        { id: 1, name: 'name', label: 'Name', type: 'single-line-text' },
        {
          id: 2,
          name: 'company',
          label: 'Company',
          type: 'relationship',
          relatedTable: 'companies',
          relationType: 'many-to-one',
          displayField: 'name',
        },
        {
          id: 3,
          name: 'region',
          label: 'Region',
          type: 'relationship',
          relatedTable: 'regions',
          relationType: 'many-to-one',
          displayField: 'name',
        },
      ],
      permissions: { read: ['admin', 'organization:member'] },
    },
  ],
}

type StartTenantApp = (app: AppEncoded, options: TenantAppOptions) => Promise<TenantScene>

/** The agency's app running with its two customers, and its project on the same install. */
async function withTwoCustomers(
  startTenantApp: StartTenantApp,
  check: (served: { readonly scene: TenantScene; readonly project: Project }) => Promise<void>
): Promise<void> {
  const scene = await startTenantApp(TWO_CUSTOMERS_APP, {
    databaseEngine: 'sqlite',
    people: ['ownerA', 'ownerB'],
  })
  const dir = await mkdtemp(join(tmpdir(), 'sovrium-import-customers-'))
  try {
    await writeFile(join(dir, 'app.yaml'), Bun.YAML.stringify(TWO_CUSTOMERS_APP, null, 2))
    await writeFile(join(dir, 'import.yaml'), 'words:\n  contacts:\n    names: [person, people]\n')
    const env = {
      ...installEnvOf(scene.server),
      AUTH_SECRET: 'spec-auth-secret-at-least-16-chars',
    }
    await check({ scene, project: { dir, env } })
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}

/** CLI-IMPORT-INTO-TEMPLATE-033 */
async function expectOtherCustomersUnseen(startTenantApp: StartTenantApp): Promise<void> {
  await withTwoCustomers(startTenantApp, async ({ scene, project }) => {
    // GIVEN: a company only the second customer has, in a spelling of its own
    const { a, b } = scene.organizations
    await scene.seedRecord('companies', { name: 'Harbour LOGISTICS' }, b)
    await writeFile(
      join(project.dir, 'people.csv'),
      'id,Name,Company\np-1,Ahmed Benali,Harbour Logistics\n'
    )
    const before = await projectFiles(project.dir)

    // WHEN: the list is previewed for nobody in particular
    const refused = await runImport(project, ['people.csv'])

    // THEN: it is refused, saying how to name the customer, and nothing was written
    expect(refused.exitCode, refused.stdout).toBe(1)
    expect(refused.stderr).toContain('--organization <id>')
    expect(await projectFiles(project.dir)).toEqual(before)

    // WHEN: it is previewed, then imported, for the first customer
    const flags = ['--organization', a.id]
    const preview = await importInWords(project, 'people.csv', flags)
    const told = await importInWords(project, 'people.csv', ['--write', '--apply', ...flags])

    // THEN: both say the company is added, and neither says that somebody has it already
    expect(preview).toMatch(/1 record will be added to Companies/)
    expect(told).toMatch(/1 record was added to Companies/)
    expect(`${preview}${told}`).not.toContain('LOGISTICS')
    expect(`${preview}${told}`).not.toContain(b.name)

    // AND: the first customer has a company of its own, and Ahmed is tied to that one
    const mine = await scene.rows('companies', { organization_id: a.id })
    expect(mine.map((row) => row['name'])).toEqual(['Harbour Logistics'])
    const contacts = await scene.rows('contacts')
    expect(
      contacts.map((row) => [row['name'], row['organization_id'], String(row['company'])])
    ).toEqual([['Ahmed Benali', a.id, String(mine[0]?.['id'])]])

    // AND: the second customer's is as it was, alone
    const theirs = await scene.rows('companies', { organization_id: b.id })
    expect(theirs.map((row) => row['name'])).toEqual(['Harbour LOGISTICS'])
  })
}

/** CLI-IMPORT-INTO-TEMPLATE-034 */
async function expectSharedTableNeverAddedTo(startTenantApp: StartTenantApp): Promise<void> {
  await withTwoCustomers(startTenantApp, async ({ scene, project }) => {
    // GIVEN: the regions every customer reads, and a list naming one of them and one they lack
    const brittany = await scene.seedRecord('regions', { name: 'Brittany' })
    await writeFile(
      join(project.dir, 'people.csv'),
      'id,Name,Region\np-1,Ahmed Benali,brittany\np-2,Clara Vogt,Zürich Oberland\n'
    )

    // WHEN: the list is imported for the first customer
    const { a } = scene.organizations
    const flags = ['--write', '--apply', '--organization', a.id]
    const told = await importInWords(project, 'people.csv', flags)

    // THEN: the other customers read no new region
    const regions = await scene.rows('regions')
    expect(regions.map((row) => row['name'])).toEqual(['Brittany'])

    // AND: the known one is tied, the other left empty with its name kept as written
    const contacts = (await scene.rows('contacts')).toSorted((one, other) =>
      String(one['name']).localeCompare(String(other['name']))
    )
    expect(
      contacts.map((row) => [row['name'], String(row['region']), row['region_original']])
    ).toEqual([
      ['Ahmed Benali', String(brittany), null],
      ['Clara Vogt', 'null', 'Zürich Oberland'],
    ])

    // AND: the report says why
    expect(told).toMatch(
      /1 record in Contacts names a Region.*Every organisation shares Regions.*Region \(original\)/
    )
  })
}

/** The base as the old tool holds it later, imported once more. */
async function importLater(ws: Workspace, base: readonly AirtableTable[], folder: string) {
  const report = await expectImported(ws, await fetchBase(ws, base, folder))
  expect(report.match, 'the report says nothing of where the records went').toBeDefined()
  return report.match!
}

const AHMED_NEW_PHONE = '+33 2 61 91 11 11'

/** CLI-IMPORT-INTO-TEMPLATE-018 */
async function expectOnlySourceChangesWritten({ ws }: Imported): Promise<void> {
  // GIVEN: someone works in Sovrium: a role for Ahmed, a phone for Clara
  await rows(ws, `UPDATE contacts SET role = 'Owner' WHERE name = 'Ahmed Benali'`)
  await rows(ws, `UPDATE contacts SET phone = '+44 20 7946 0004' WHERE name = 'Clara Vogt'`)
  const untouched = await rows(
    ws,
    `SELECT * FROM contacts WHERE name <> 'Ahmed Benali' ORDER BY id`
  )

  // AND: in the old tool Ahmed's phone changed, and Théo was added
  const later = withRecords(SALES_BASE, 'Contacts', (records) => [
    ...withCells(records, SALES_IDS.contacts.ahmed, { Mobile: AHMED_NEW_PHONE }),
    newRecord('recContactTheo0001', { 'Full name': 'Théo Riou', 'E-mail': 'theo@riou.example' }),
  ])

  // WHEN: the base is imported again
  const match = await importLater(ws, later, 'snapshot-2')

  // THEN: Ahmed has the new phone and the role given in Sovrium
  expect(await contact(ws, 'Ahmed Benali')).toMatchObject({ phone: AHMED_NEW_PHONE, role: 'Owner' })

  // AND: Théo arrived, no one came twice, and nobody else was written to
  expect(await column(ws, 'contacts', 'name')).toEqual([
    'Ahmed Benali',
    'Clara Vogt',
    'Inès Moreau',
    'Marc Lefèvre',
    'Théo Riou',
  ])
  expect(
    await rows(
      ws,
      `SELECT * FROM contacts WHERE name NOT IN ('Ahmed Benali', 'Théo Riou') ORDER BY id`
    )
  ).toEqual(untouched)

  // AND: with nothing changed on both sides, the report has nothing to say about it
  expect(match.keptChanges ?? []).toEqual([])
}

const INES = {
  first: '+33 6 39 98 00 01',
  sovrium: '+33 6 39 98 77 77',
  source: '+33 6 39 98 00 09',
} as const

/** CLI-IMPORT-INTO-TEMPLATE-019 */
async function expectSovriumWinsADoubleChange({ ws }: Imported): Promise<void> {
  // GIVEN: Inès's phone is changed in Sovrium, and to another number in the old tool
  expect((await contact(ws, 'Inès Moreau'))['phone']).toBe(INES.first)
  await rows(ws, `UPDATE contacts SET phone = '${INES.sovrium}' WHERE name = 'Inès Moreau'`)
  const later = withRecords(SALES_BASE, 'Contacts', (records) =>
    withCells(records, SALES_IDS.contacts.ines, { Mobile: INES.source })
  )

  // WHEN: the base is imported again
  const match = await importLater(ws, later, 'snapshot-2')

  // THEN: the number given in Sovrium stays, and the report shows the other one
  expect((await contact(ws, 'Inès Moreau'))['phone']).toBe(INES.sovrium)
  expect(match.keptChanges).toEqual([
    {
      table: 'contacts',
      record: 'Inès Moreau',
      field: 'phone',
      kept: INES.sovrium,
      source: INES.source,
    },
  ])

  // AND: said once: the next import, with nothing new, neither writes it nor says it again
  const again = await importLater(ws, later, 'snapshot-3')
  expect((await contact(ws, 'Inès Moreau'))['phone']).toBe(INES.sovrium)
  expect(again.keptChanges ?? []).toEqual([])
}

/** CLI-IMPORT-INTO-TEMPLATE-020 */
async function expectDeletionsRespected({ ws }: Imported): Promise<void> {
  // GIVEN: Marc is deleted in Sovrium, then edited in the old tool, where Clara is deleted
  await rows(
    ws,
    `UPDATE contacts SET deleted_at = '2026-12-20T10:00:00.000Z' WHERE name = 'Marc Lefèvre'`
  )
  const withoutClara = withRecords(SALES_BASE, 'Contacts', (records) =>
    withCells(records, SALES_IDS.contacts.marc, { Mobile: '+33 6 39 98 55 02' }).filter(
      (one) => one.id !== SALES_IDS.contacts.clara
    )
  )
  const later = withRecords(withoutClara, 'Companies', (records) =>
    withCells(records, SALES_IDS.companies.vogt, { People: undefined })
  )

  // WHEN: the base is imported again
  const match = await importLater(ws, later, 'snapshot-2')

  // THEN: Marc did not come back, neither restored nor as a second record
  const marc = await rows(ws, `SELECT deleted_at FROM contacts WHERE name = 'Marc Lefèvre'`)
  expect(marc).toEqual([{ deleted_at: '2026-12-20T10:00:00.000Z' }])
  expect(match.leftDeleted).toEqual([{ table: 'contacts', records: 1 }])

  // AND: Clara is still there: an import never deletes
  expect((await contact(ws, 'Clara Vogt'))['deleted_at']).toBeNull()
  expect(match.goneFromSource).toEqual([{ table: 'contacts', records: 1 }])
}

const PEOPLE_SHEET = `Full name,Email,Mobile
Gwenn Tanguy,gwenn@tanguy.example,+33 6 39 98 10 01
Malo Prigent,malo@prigent.example,+33 6 39 98 10 02
`

/** The same sheet, sorted the other way, Malo's phone changed. */
const PEOPLE_SHEET_LATER = `Full name,Email,Mobile
Malo Prigent,malo@prigent.example,+33 6 39 98 20 02
Gwenn Tanguy,gwenn@tanguy.example,+33 6 39 98 10 01
`

/** CLI-IMPORT-INTO-TEMPLATE-021 */
async function expectAColumnTellsRowsApart(): Promise<void> {
  const ws = await workspace()
  try {
    // GIVEN: a sheet with no id, where every row has its own address, and the app keeps addresses unique
    await writeFile(join(ws.dir, 'people.csv'), PEOPLE_SHEET)
    const first = await expectImported(ws, 'people.csv')
    expect(placeOf(first.match, 'people')).toMatchObject({ outcome: 'filled', again: 'safe' })
    expect((await matchFile(ws)).decisions?.[0]).toMatchObject({
      from: 'people.csv',
      identifiedBy: 'Email',
    })
    const gwenn = await contact(ws, 'Gwenn Tanguy')
    const malo = await contact(ws, 'Malo Prigent')

    // WHEN: the sheet is imported again, sorted another way and with one phone changed
    await writeFile(join(ws.dir, 'people.csv'), PEOPLE_SHEET_LATER)
    await expectImported(ws, 'people.csv')

    // THEN: each person is still herself, and only the phone that changed did
    expect(await contact(ws, 'Gwenn Tanguy')).toEqual(gwenn)
    expect(await contact(ws, 'Malo Prigent')).toMatchObject({
      id: malo['id'],
      phone: '+33 6 39 98 20 02',
    })
    expect(await column(ws, 'contacts', 'name')).toHaveLength(2)
  } finally {
    await ws.cleanup()
  }
}

/** CLI-IMPORT-INTO-TEMPLATE-022 */
async function expectUnidentifiedRowsLeftAlone(): Promise<void> {
  const ws = await workspace()
  try {
    // GIVEN: a sheet where nothing tells one row from another
    await writeFile(join(ws.dir, 'visits.csv'), 'City,Guests\nDinard,4\nDinard,4\nCancale,2\n')
    const printed = await runImport(ws, ['visits.csv', '--write', '--apply'])
    expect(printed.exitCode, printed.stderr).toBe(0)
    expect(await rows(ws, 'SELECT city, guests FROM visits ORDER BY id')).toHaveLength(3)

    // AND: the first report already said that importing it again is not safe, and what would make it so
    expect(printed.stdout).toMatch(/visits.*cannot be imported again/i)
    const before = await rows(ws, 'SELECT * FROM visits ORDER BY id')

    // WHEN: the sheet is imported again with a row put in at the top
    await writeFile(
      join(ws.dir, 'visits.csv'),
      'City,Guests\nRoscoff,6\nDinard,4\nDinard,4\nCancale,2\n'
    )
    const later = await expectImported(ws, 'visits.csv')

    // THEN: no row was written over another, and the report says it was left out, and why
    expect(await rows(ws, 'SELECT * FROM visits ORDER BY id')).toEqual(before)
    expect(placeOf(later.match, 'visits')).toMatchObject({ again: 'unsafe', records: 3 })
    expect(later.match?.leftOut?.map((one) => one.source)).toEqual(['visits'])
  } finally {
    await ws.cleanup()
  }
}

/** CLI-IMPORT-INTO-TEMPLATE-023 */
async function expectComparedWithWhatReachedTheApp({ ws }: Imported): Promise<void> {
  // GIVEN: a later state of the base whose files were written but never put into the app
  const later = withRecords(SALES_BASE, 'Contacts', (records) =>
    withCells(records, SALES_IDS.contacts.ahmed, { Mobile: AHMED_NEW_PHONE })
  )
  const snapshot = await fetchBase(ws, later, 'snapshot-2')
  await expectImported(ws, snapshot, ['--write'])
  expect((await contact(ws, 'Ahmed Benali'))['phone']).toBe('+33 2 61 91 00 03')

  // WHEN: the same state is imported again, this time into the app
  const report = await expectImported(ws, snapshot)

  // THEN: the change arrives, and is not mistaken for one made in Sovrium
  expect((await contact(ws, 'Ahmed Benali'))['phone']).toBe(AHMED_NEW_PHONE)
  expect(report.match?.keptChanges ?? []).toEqual([])
}

/** CLI-IMPORT-INTO-TEMPLATE-024 */
async function expectNothingOverwrittenWithoutATrace({ ws }: Imported): Promise<void> {
  // GIVEN: the project as another machine has it: what is committed, and none of the records written
  const elsewhere = join(ws.dir, '..', 'elsewhere')
  await mkdir(elsewhere, { recursive: true })
  for (const path of ['app.yaml', 'import.yaml', 'config']) {
    await cp(join(ws.dir, path), join(elsewhere, path), { recursive: true })
  }
  const other: Workspace = {
    ...ws,
    dir: elsewhere,
    env: { ...ws.env, SOVRIUM_DATA_DIR: join(elsewhere, '.sovrium') },
  }

  // AND: a phone changed in Sovrium, another in the old tool, where Théo was added
  await rows(ws, `UPDATE contacts SET phone = '${INES.sovrium}' WHERE name = 'Inès Moreau'`)
  const later = withRecords(SALES_BASE, 'Contacts', (records) => [
    ...withCells(records, SALES_IDS.contacts.ahmed, { Mobile: AHMED_NEW_PHONE }),
    newRecord('recContactTheo0001', { 'Full name': 'Théo Riou', 'E-mail': 'theo@riou.example' }),
  ])

  // WHEN: the base is imported from there
  const match = await importLater(other, later, 'snapshot-2')

  // THEN: nothing says which side changed, so every value of the app stays and both are listed
  expect((await contact(ws, 'Inès Moreau'))['phone']).toBe(INES.sovrium)
  expect((await contact(ws, 'Ahmed Benali'))['phone']).toBe('+33 2 61 91 00 03')
  expect(match.keptChanges?.map((one) => [one.record, one.source]).toSorted()).toEqual([
    ['Ahmed Benali', AHMED_NEW_PHONE],
    ['Inès Moreau', INES.first],
  ])

  // AND: a record the app does not have still arrives
  expect(await column(ws, 'contacts', 'name')).toContain('Théo Riou')
}

/** CLI-IMPORT-INTO-TEMPLATE-025 */
async function expectRemovedFieldNotBroughtBack({ ws }: Imported): Promise<void> {
  // GIVEN: the person takes a field the import had added out of her app
  const path = join(ws.dir, 'config', 'tables', 'contacts.yaml')
  const table = await tableConfig(ws, 'contacts')
  expect(fieldOf(table, 'dietary_needs')).toBeDefined()
  const kept = table.fields.filter((field) => field.name !== 'dietary_needs')
  await writeFile(path, Bun.YAML.stringify({ ...table, fields: kept }, null, 2), 'utf-8')

  // WHEN: the base is imported again
  const report = await expectImported(ws, 'snapshot', ['--write'])

  // THEN: the field is not put back, and the report says what was left out
  const after = await tableConfig(ws, 'contacts')
  expect(after.fields.map((field) => field.name)).toEqual(kept.map((field) => field.name))
  expect(report.match?.leftOut?.map((one) => one.source)).toEqual(['Contacts.Dietary needs'])
}

/** CLI-IMPORT-INTO-TEMPLATE-032 */
async function expectLaterListCompletesTheNames(): Promise<void> {
  const ws = await workspace()
  try {
    // GIVEN: companies the app holds only because a list of people named them
    await writeFile(join(ws.dir, 'people.csv'), PEOPLE_WITH_COMPANIES)
    await expectImported(ws, 'people.csv')
    const before = await peopleAndCompanies(ws)
    expect(before[0]).toEqual({ person: 'Ahmed Benali', company: 'Harbour Logistics' })

    // AND: one of them deleted in Sovrium since
    await rows(
      ws,
      `UPDATE companies SET deleted_at = '2026-12-20T10:00:00.000Z' WHERE name = 'Moulin de la Rance'`
    )

    // WHEN: the list of the companies themselves is imported
    await writeFile(
      join(ws.dir, 'companies.csv'),
      'id,Name,Town\nc-1,Harbour Logistics,Saint-Malo\nc-2,Vogt Design,Zürich\nc-3,Moulin de la Rance,Dinan\n'
    )
    const report = await expectImported(ws, 'companies.csv')

    // THEN: the company already there received its details, the new one arrived, none is there
    // twice, and the deleted one was neither brought back nor written to
    expect(placeOf(report.match, 'companies')).toMatchObject({ outcome: 'filled', records: 2 })
    expect(await rows(ws, 'SELECT name, city FROM companies ORDER BY name')).toEqual([
      { name: 'Harbour Logistics', city: 'Saint-Malo' },
      { name: 'Moulin de la Rance', city: null },
      { name: 'Vogt Design', city: 'Zürich' },
    ])
    expect(await column(ws, 'companies', 'name')).toEqual(['Harbour Logistics', 'Vogt Design'])
    expect(report.match?.leftDeleted).toEqual([{ table: 'companies', records: 1 }])

    // AND: each person is still tied to the same company
    expect(await peopleAndCompanies(ws)).toEqual(before)

    // WHEN: another list names the deleted company
    await writeFile(
      join(ws.dir, 'deals.csv'),
      'id,Deal name,Company\nd-1,Flour contract,Moulin de la Rance\n'
    )
    await expectImported(ws, 'deals.csv')

    // THEN: it is not added a second time, and the deal is tied to it should it be restored
    expect(await rows(ws, 'SELECT name FROM companies')).toHaveLength(3)
    expect(
      await rows(
        ws,
        'SELECT d.name AS deal, c.name AS company FROM deals d LEFT JOIN companies c ON c.id = d.company'
      )
    ).toEqual([{ deal: 'Flour contract', company: 'Moulin de la Rance' }])
  } finally {
    await ws.cleanup()
  }
}

/** CLI-IMPORT-INTO-TEMPLATE-035 */
async function expectChoicesAndRulesLeftAsMade({ ws }: Imported): Promise<void> {
  // GIVEN: in Sovrium, Marc has an address and a role of his own, the role he had is taken
  // out of the choices, and the rule the first import had lifted is back
  await rows(
    ws,
    `UPDATE contacts SET role = 'Buyer', email = 'marc@lepetitnavire.example' WHERE name = 'Marc Lefèvre'`
  )
  const marc = await contact(ws, 'Marc Lefèvre')
  const table = await tableConfig(ws, 'contacts')
  expect(optionsOf(fieldOf(table, 'role'))).toEqual(['Owner', 'Buyer', 'Sommelier'])
  const fields = table.fields.map((field) => {
    if (field.name === 'role') return { ...field, options: ['Owner', 'Buyer'] }
    return field.name === 'email' ? { ...field, unique: true } : field
  })
  await writeFile(
    join(ws.dir, 'config', 'tables', 'contacts.yaml'),
    Bun.YAML.stringify({ ...table, fields }, null, 2),
    'utf-8'
  )

  // WHEN: the base is imported again, Marc as he was there and Théo added
  const withTheo = withRecords(SALES_BASE, 'Contacts', (records) => [
    ...records,
    newRecord('recContactTheo0001', { 'Full name': 'Théo Riou', Role: 'Buyer' }),
  ])
  const match = await importLater(ws, withTheo, 'snapshot-2')

  // THEN: Théo arrived, and the choices, the rule and Marc are as the person left them
  expect(await contact(ws, 'Théo Riou')).toMatchObject({ role: 'Buyer' })
  const after = await tableConfig(ws, 'contacts')
  expect(optionsOf(fieldOf(after, 'role'))).toEqual(['Owner', 'Buyer'])
  expect(fieldOf(after, 'email')['unique']).toBe(true)
  expect(await contact(ws, 'Marc Lefèvre')).toEqual(marc)
  expect(match.addedChoices).toEqual([])
  expect(match.liftedRules).toEqual([])

  // WHEN: a new contact has the choice taken out
  const withJeanne = withRecords(withTheo, 'Contacts', (records) => [
    ...records,
    newRecord('recContactJeanne01', { 'Full name': 'Jeanne Kerr', Role: 'Sommelier' }),
  ])
  await importLater(ws, withJeanne, 'snapshot-3')

  // THEN: the choice is back, since her record needs it
  expect(await contact(ws, 'Jeanne Kerr')).toMatchObject({ role: 'Sommelier' })
  expect(optionsOf(fieldOf(await tableConfig(ws, 'contacts'), 'role'))).toEqual([
    'Owner',
    'Buyer',
    'Sommelier',
  ])
}

/** CLI-IMPORT-INTO-TEMPLATE-036 */
async function expectOnlyEmptiedValuesEmptied({ ws }: Imported): Promise<void> {
  // GIVEN: Inès's phone is changed in Sovrium
  await rows(ws, `UPDATE contacts SET phone = '${INES.sovrium}' WHERE name = 'Inès Moreau'`)

  // AND: in the old tool her phone and Ahmed's are emptied, the "Dietary needs" field is
  // removed, and Clara's company is deleted, which unties Clara and a deal there
  const emptied = withRecords(SALES_BASE, 'Contacts', (records) =>
    withCells(
      withCells(
        withCells(records, SALES_IDS.contacts.ines, { Mobile: undefined }),
        SALES_IDS.contacts.ahmed,
        { Mobile: undefined }
      ),
      SALES_IDS.contacts.clara,
      { Employer: undefined }
    )
  )
  const withoutVogt = withRecords(emptied, 'Companies', (records) =>
    records.filter((one) => one.id !== SALES_IDS.companies.vogt)
  )
  const untied = withRecords(withoutVogt, 'Deals', (records) =>
    withCells(records, SALES_IDS.deals.summer, { Company: undefined })
  )
  const later = withoutField(untied, 'Contacts', 'Dietary needs')

  // WHEN: the base is imported again
  const match = await importLater(ws, later, 'snapshot-2')

  // THEN: Ahmed's phone is emptied, and the one given in Sovrium stays and is listed
  expect((await contact(ws, 'Ahmed Benali'))['phone']).toBeNull()
  expect((await contact(ws, 'Inès Moreau'))['phone']).toBe(INES.sovrium)
  expect(match.keptChanges).toEqual([
    { table: 'contacts', record: 'Inès Moreau', field: 'phone', kept: INES.sovrium, source: '' },
  ])

  // AND: the field gone from the old tool emptied nothing
  expect((await contact(ws, 'Inès Moreau'))['dietary_needs']).toBe('No shellfish')
  expect((await contact(ws, 'Clara Vogt'))['dietary_needs']).toBe('Vegetarian')

  // AND: Clara's company is still in the app, and she and the deal are still tied to it
  expect(match.goneFromSource).toEqual([{ table: 'companies', records: 1 }])
  expect(await peopleAndCompanies(ws)).toContainEqual({
    person: 'Clara Vogt',
    company: 'Vogt Design',
  })
  expect(
    await rows(
      ws,
      `SELECT c.name AS company FROM deals d JOIN companies c ON c.id = d.company WHERE d.name = 'Summer terrace'`
    )
  ).toEqual([{ company: 'Vogt Design' }])
}

/** CLI-IMPORT-INTO-TEMPLATE-037 */
async function expectANamedColumnTellsRowsApart(): Promise<void> {
  const ws = await workspace()
  try {
    // GIVEN: a sheet with no id, whose rows the import could not tell apart by itself
    await writeFile(
      join(ws.dir, 'companies.csv'),
      'Name,Town\nHarbour Logistics,Saint-Malo\nVogt Design,Zürich\n'
    )
    const first = await expectImported(ws, 'companies.csv')
    expect(placeOf(first.match, 'companies')).toMatchObject({ outcome: 'filled', again: 'unsafe' })
    const before = await rows(ws, 'SELECT id, name FROM companies ORDER BY name')

    // AND: a website given in Sovrium, and the person, or her AI, naming the column that does
    await rows(
      ws,
      `UPDATE companies SET website = 'https://harbour.example' WHERE name = 'Harbour Logistics'`
    )
    const text = await matchFileText(ws)
    expect(text).toMatch(/^( *)into: companies$/m)
    await writeFile(
      join(ws.dir, 'import.yaml'),
      text.replace(/^( *)into: companies$/m, '$1into: companies\n$1identifiedBy: Name'),
      'utf-8'
    )

    // WHEN: the sheet is imported again in another order, with a town changed and a row added
    await writeFile(
      join(ws.dir, 'companies.csv'),
      'Name,Town\nMaison Brun,Cancale\nVogt Design,Winterthur\nHarbour Logistics,Saint-Malo\n'
    )
    const later = await expectImported(ws, 'companies.csv')

    // THEN: each company is still itself, only the changed town changed, and one was added
    expect(placeOf(later.match, 'companies')).toMatchObject({ again: 'safe', records: 3 })
    expect(await rows(ws, 'SELECT name, city, website FROM companies ORDER BY name')).toEqual([
      { name: 'Harbour Logistics', city: 'Saint-Malo', website: 'https://harbour.example' },
      { name: 'Maison Brun', city: 'Cancale', website: null },
      { name: 'Vogt Design', city: 'Winterthur', website: null },
    ])
    expect(
      await rows(ws, `SELECT id, name FROM companies WHERE name <> 'Maison Brun' ORDER BY name`)
    ).toEqual(before)
  } finally {
    await ws.cleanup()
  }
}

/** CLI-IMPORT-INTO-TEMPLATE-038 */
async function expectEachDatabaseRemembered({ ws }: Imported): Promise<void> {
  // GIVEN: the same project pointed at a second database, which holds nothing
  const path = join(ws.dir, '..', 'production.db')
  const production: Workspace = {
    ...ws,
    db: new SqliteTestManager(path),
    env: { ...ws.env, DATABASE_URL: `file:${path}` },
  }

  // WHEN: the same base is imported there
  const moved = await expectImported(production, 'snapshot')

  // THEN: every record arrives: none is taken for one the person deleted
  const everyone = ['Ahmed Benali', 'Clara Vogt', 'Inès Moreau', 'Marc Lefèvre']
  expect(await column(production, 'contacts', 'name')).toEqual(everyone)
  expect(moved.match?.leftDeleted ?? []).toEqual([])

  // WHEN: a role is given in the first database, a phone changes in the old tool, and the
  // base is imported into the first again
  await rows(ws, `UPDATE contacts SET role = 'Owner' WHERE name = 'Ahmed Benali'`)
  const later = withRecords(SALES_BASE, 'Contacts', (records) =>
    withCells(records, SALES_IDS.contacts.ahmed, { Mobile: AHMED_NEW_PHONE })
  )
  const match = await importLater(ws, later, 'snapshot-2')

  // THEN: what it had received is still known: the phone arrives, and the role stays
  expect(await contact(ws, 'Ahmed Benali')).toMatchObject({ phone: AHMED_NEW_PHONE, role: 'Owner' })
  expect(match.keptChanges ?? []).toEqual([])

  // WHEN: the second database is emptied, and the base imported there once more
  for (const file of [path, `${path}-wal`, `${path}-shm`]) await rm(file, { force: true })
  await expectImported(production, 'snapshot-2')

  // THEN: every record is there again
  expect(await column(production, 'contacts', 'name')).toEqual(everyone)
  expect(await column(production, 'companies', 'name')).toEqual([
    'Harbour Logistics',
    'Vogt Design',
  ])
}

/** The app's Companies, on one line, with a town every company must have. */
const COMPANIES_ON_ONE_LINE =
  '{ id: 1, name: companies, label: Company, labelPlural: Companies, fields: [' +
  '{ id: 1, name: name, label: Name, type: single-line-text, required: true }, ' +
  '{ id: 2, name: city, label: City, type: single-line-text, required: true }, ' +
  '{ id: 3, name: website, label: Website, type: url }, ' +
  "{ id: 4, name: status, label: Status, type: single-select, options: [{ value: Prospect, color: '#e2e8f0' }, { value: Customer, color: '#dcfce7' }] }] }"

const COMPANIES_NOTE = '# The accounts we sell to.'

/** Where the app keeps its Companies, and in which layout: the files that change from the sales app's. */
const COMPANIES_LAYOUTS: Readonly<
  Record<string, { readonly path: string; readonly text: string; readonly root?: string }>
> = {
  'on one line of the list': {
    path: 'app.yaml',
    text: COMPANIES_NOTE,
    root: `- ${COMPANIES_ON_ONE_LINE} ${COMPANIES_NOTE}`,
  },
  'on one line of its own file': {
    path: 'config/tables/companies.yaml',
    text: `${COMPANIES_NOTE}\n${COMPANIES_ON_ONE_LINE}\n`,
  },
  'its fields on one line': {
    path: 'config/tables/companies.yaml',
    text: `${COMPANIES_NOTE}\n${COMPANIES_ON_ONE_LINE.slice(2, -2).replace(
      ', name: companies, label: Company, labelPlural: Companies, ',
      '\nname: companies\nlabel: Company\nlabelPlural: Companies\n'
    )}\n`,
  },
  'in a JSON file': {
    path: 'config/tables/companies.json',
    text: `${JSON.stringify(Bun.YAML.parse(COMPANIES_ON_ONE_LINE), undefined, 2)}\n`,
    root: '- $ref: ./config/tables/companies.json',
  },
}

/** The app's Companies, read from the file the layout keeps it in. */
async function companiesIn(ws: Workspace, path: string): Promise<TableConfig> {
  const text = await readFile(join(ws.dir, path), 'utf-8')
  // A JSON file must still be one: YAML would read more than JSON allows
  const parsed: unknown = path.endsWith('.json') ? JSON.parse(text) : Bun.YAML.parse(text)
  const table =
    path === 'app.yaml'
      ? (parsed as { readonly tables: readonly TableConfig[] }).tables.find(
          (one) => one.name === 'companies'
        )
      : (parsed as TableConfig)
  expect(table, `${path} has no companies`).toBeDefined()
  return table!
}

/** CLI-IMPORT-INTO-TEMPLATE-040 */
async function expectATableOnOneLineReceivesRecords(): Promise<void> {
  for (const [layout, { path, text, root }] of Object.entries(COMPANIES_LAYOUTS)) {
    await test.step(`Companies ${layout}`, async () => {
      const ws = await workspace()
      try {
        // GIVEN: the sales app, its Companies written in that layout
        if (path !== 'app.yaml') await writeFile(join(ws.dir, path), text, 'utf-8')
        if (root !== undefined) {
          const app = await readFile(join(ws.dir, 'app.yaml'), 'utf-8')
          await writeFile(
            join(ws.dir, 'app.yaml'),
            app.replace('- $ref: ./config/tables/companies.yaml', () => root),
            'utf-8'
          )
        }
        const before = await companiesIn(ws, path)

        // WHEN: a list with only the names of the app is imported
        await writeFile(
          join(ws.dir, 'companies.csv'),
          'id,Name,Town\nco-1,Harbour Logistics,Saint-Malo\n'
        )
        await expectImported(ws, 'companies.csv')

        // THEN: the table gained the one field that tells records apart, and nothing else moved
        const once = await companiesIn(ws, path)
        expect(once).toEqual({ ...before, fields: [...before.fields, fieldOf(once, 'source_id')] })

        // WHEN: the list comes back with a detail and a choice the app lacks, and a town left empty
        await writeFile(
          join(ws.dir, 'companies.csv'),
          'id,Name,Town,Status,Staff\nco-1,Harbour Logistics,Saint-Malo,Customer,48\nco-2,Vogt Design,,Paused,6\n'
        )
        await expectImported(ws, 'companies.csv')

        // THEN: the detail, the choice and the lifted rule are in the table, beside what it had
        const twice = await companiesIn(ws, path)
        expect(twice.fields.map((field) => field.name)).toEqual([
          ...once.fields.map((field) => field.name),
          'staff',
        ])
        expect(fieldOf(twice, 'city')).toEqual({ ...fieldOf(before, 'city'), required: false })
        expect(JSON.stringify(fieldOf(twice, 'status')['options'])).toContain('Paused')
        expect(fieldOf(twice, 'website')).toEqual(fieldOf(before, 'website'))
        if (!path.endsWith('.json')) {
          expect(await readFile(join(ws.dir, path), 'utf-8')).toContain(COMPANIES_NOTE)
        }

        // THEN: the records are in the app
        expect(
          await rows(ws, 'SELECT name, city, status, staff FROM companies ORDER BY name')
        ).toEqual([
          { name: 'Harbour Logistics', city: 'Saint-Malo', status: 'Customer', staff: 48 },
          { name: 'Vogt Design', city: null, status: 'Paused', staff: 6 },
        ])
      } finally {
        await ws.cleanup()
      }
    })
  }
}

test.describe('US-CLI-IMPORT-INTO-TEMPLATE: my records in the app’s own tables', () => {
  // ==========================================================================
  // FIRST GROUP: what one import does
  // ==========================================================================

  test(
    'CLI-IMPORT-INTO-TEMPLATE-001: should put the records of a table into the app’s own table of that name or of a listed word',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: a sales app that ships its words, and a base with Contacts, Companies and Deals
      // WHEN: the base is imported
      // THEN: the app's own three tables hold the records, and no second table or page was added for them
      await afterImport((imported) => expectTablesFilled(imported))
    }
  )

  test(
    'CLI-IMPORT-INTO-TEMPLATE-002: should match a name whole, in English or French, and never on a part of it',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: "Sociétés" and "Contacts archive", two exports
      // WHEN: both are imported
      // THEN: the first fills Companies, the second is a list of its own
      await expectWholeWordsOnly()
    }
  )

  test(
    'CLI-IMPORT-INTO-TEMPLATE-003: should follow a link to the table it points to, whatever the link is called',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: contacts linked to companies by a field called "Employer"
      // WHEN: the base is imported
      // THEN: each contact is linked to its company through the app's own field
      await afterImport((imported) => expectLinksFollowTheirTable(imported))
    }
  )

  test(
    'CLI-IMPORT-INTO-TEMPLATE-004: should keep apart, with its page, a table that could be two things, and say it could not tell',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: a table called "Clients", a word of both Companies and Contacts
      // WHEN: the base is imported
      // THEN: its records are in a list of their own, and the report names the two tables it could be
      await afterImport((imported) => expectAmbiguousTableKeptApart(imported))
    }
  )

  test(
    'CLI-IMPORT-INTO-TEMPLATE-005: should add beside, with its page, a table with no place, and never stop on a name already taken',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: a table the app has no place for, then a second list of contacts from a file
      // WHEN: each is imported
      // THEN: each has a list and a page of its own, and the first contacts are as they were
      await afterImport((imported) => expectNothingStopsTheImport(imported))
    }
  )

  test(
    'CLI-IMPORT-INTO-TEMPLATE-006: should add to the app’s table the fields only the person had, and leave the others empty',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: contacts with a "Dietary needs" field the app lacks, and no "Last contacted"
      // WHEN: the base is imported
      // THEN: the app's Contacts gained the first, with its values, and the second is empty
      await afterImport((imported) => expectOwnDetailsCameToo(imported))
    }
  )

  test(
    'CLI-IMPORT-INTO-TEMPLATE-007: should place each choice on the app’s own, and add after them those the app lacks',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: a "Tasting" stage the app lacks, and choices called by a listed word
      // WHEN: the base is imported
      // THEN: the stage is added after the app's own, and the listed words became the app's choices
      await afterImport((imported) => expectChoicesCameToo(imported))
    }
  )

  test(
    'CLI-IMPORT-INTO-TEMPLATE-008: should keep in an extra field a value the app’s field cannot take',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: a deal whose amount is a sentence
      // WHEN: the base is imported
      // THEN: the amounts are amounts, and the sentence is kept as written beside them
      await afterImport((imported) => expectValueWithNoPlaceKept(imported))
    }
  )

  test(
    'CLI-IMPORT-INTO-TEMPLATE-009: should lift a rule the real records break, say so, and keep every other rule',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: two contacts sharing an address the app keeps unique, and a deal without its required company
      // WHEN: the base is imported
      // THEN: every record is in the app, those two rules are off, and the others are on
      await afterImport((imported) => expectOnlyBrokenRulesLifted(imported))
    }
  )

  test(
    'CLI-IMPORT-INTO-TEMPLATE-010: should report in plain words where the records are, what came too, what was kept apart and which rule was lifted',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: the sales base
      // WHEN: it is imported with the report as text
      // THEN: the report says each of these in the words the app shows
      await expectReportInPlainWords()
    }
  )

  test(
    'CLI-IMPORT-INTO-TEMPLATE-011: should write what it decided into import.yaml, under the author’s words and without any record',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: an import.yaml holding the author's words
      // WHEN: the base is imported
      // THEN: the words are byte for byte the same, and the decisions follow them
      await afterImport((imported) => expectDecisionsRecorded(imported))
    }
  )

  test(
    'CLI-IMPORT-INTO-TEMPLATE-012: should follow a decision corrected in import.yaml on the next import',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: "Clients", kept apart, now said to be companies
      // WHEN: the base is imported again
      // THEN: its records are in Companies, and the correction is kept
      await afterImport((imported) => expectCorrectionFollowed(imported))
    }
  )

  test(
    'CLI-IMPORT-INTO-TEMPLATE-013: should preview the whole outcome without --write, changing no file',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: the sales base
      // WHEN: it is imported without --write
      // THEN: no file changed, and the report is the one the real run gives
      await expectPreviewWritesNothing()
    }
  )

  test(
    'CLI-IMPORT-INTO-TEMPLATE-014: should refuse an import.yaml it cannot read before writing anything, naming the place',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: an import.yaml with a misspelt key
      // WHEN: the base is imported
      // THEN: the import is refused, the file and the key are named, and nothing changed
      await expectUnreadableFileRefused()
    }
  )

  test(
    'CLI-IMPORT-INTO-TEMPLATE-015: should start an app from a tool with the records in the template’s own tables',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: the sales base, and the template its tool starts with
      // WHEN: an app is started from the base in one command
      // THEN: the people are on the template's own Contacts
      await expectTemplateReceivesTheBase()
    }
  )

  test(
    'CLI-IMPORT-INTO-TEMPLATE-016: should print, when a start stops on a name already taken, a command that finishes the import as printed',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: a start stopped because the template has a table of the same name and no words
      // WHEN: the import command it prints is run as printed
      // THEN: the import finishes
      await expectPrintedCommandsFinish()
    }
  )

  test(
    'CLI-IMPORT-INTO-TEMPLATE-017: should land several thousand records with empty cells, shared addresses, accents and long texts',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: an export of several thousand people as real lists are
      // WHEN: it is imported
      // THEN: every one is in the app's Contacts, whole
      await expectThousandsLand()
    }
  )

  test(
    'CLI-IMPORT-INTO-TEMPLATE-026: should say, before writing, that a table receiving records is shown to people who are not signed in',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: an app whose Companies has a public view
      // WHEN: the import of the base is previewed
      // THEN: the report names that table and that view
      await expectPublicTableTold()
    }
  )

  test(
    'CLI-IMPORT-INTO-TEMPLATE-027: should fill a field from one source field only, and add beside it the others that could be it',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: a sheet with "Téléphone" and "Portable", and an app with one Phone
      // WHEN: it is imported
      // THEN: the first is Phone, the second is a field of its own, and the report says which is where
      await expectOneFieldPerPlace()
    }
  )

  test(
    'CLI-IMPORT-INTO-TEMPLATE-028: should put a first and a last name together in an app with one name, and each in its own field in an app with two',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: a sheet with "Nom" and "Prénom"
      // WHEN: it is imported into an app with one Name, then into one with a first and a last name
      // THEN: the first app shows "Inès Moreau", the second holds each half in its field
      await expectTwoHalvesMakeAName()
    }
  )

  test(
    'CLI-IMPORT-INTO-TEMPLATE-029: should place a link by its name when the table it points to does not settle which of the app’s it is',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: a "Parent company", in an app whose one link between companies is "Delivered with"
      // WHEN: the base is imported
      // THEN: the parent is a link of its own, unless the app’s words say it is the same
      await expectUnsettledLinksPlacedByName()
    }
  )

  test(
    'CLI-IMPORT-INTO-TEMPLATE-030: should tie a record to the one its text names, adding that one when the app does not have it',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: a plain list of people with the name of their company, and an app with no record
      // WHEN: it is imported
      // THEN: each person is tied to her company, which is in Companies once
      await expectNamesBecomeLinks()
    }
  )

  test(
    'CLI-IMPORT-INTO-TEMPLATE-031: should not guess between two records of the same name, and keep the name as written',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: an app with two companies of the same name
      // WHEN: a list of people naming it is imported
      // THEN: the link is empty, the name is kept beside it, and the report says why
      await expectNameOfTwoRecordsNotGuessed()
    }
  )

  test(
    'CLI-IMPORT-INTO-TEMPLATE-041: should take a sign written tight between two digits as part of a name, and add Branch 1.5 once beside Branch 15',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: an app holding Branch 15
      // WHEN: a list of people naming Branch 15 and Branch 1.5 is imported
      // THEN: the second is a company of its own, added once
      await expectSignsInsideANumberTellNamesApart()
    }
  )

  test(
    'CLI-IMPORT-INTO-TEMPLATE-033: should look a name up among the records of the organisation the import is for, and refuse to look for nobody',
    { tag: ['@spec', '@domain:cli'] },
    async ({ startTenantApp }) => {
      // GIVEN: an app serving two customers, and a company only the second has
      // WHEN: a list naming it is previewed for nobody, then imported for the first
      // THEN: the preview is refused, and the first gets a company of its own, unaware of the other
      await expectOtherCustomersUnseen(startTenantApp)
    }
  )

  test(
    'CLI-IMPORT-INTO-TEMPLATE-034: should add nothing to a table every organisation shares, and keep the name it lacks as written',
    { tag: ['@spec', '@domain:cli'] },
    async ({ startTenantApp }) => {
      // GIVEN: regions every customer reads
      // WHEN: a list naming another region is imported for one customer
      // THEN: no region is added, the name is kept beside the link, and the report says why
      await expectSharedTableNeverAddedTo(startTenantApp)
    }
  )

  // ==========================================================================
  // SECOND GROUP: what the next import does
  // ==========================================================================

  test(
    'CLI-IMPORT-INTO-TEMPLATE-018: should write on a later import only what changed in the old tool, value by value',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: values changed in Sovrium, others in the old tool, and a record added there
      // WHEN: the base is imported again
      // THEN: both kinds of change are in the app, the new record too, and no one came twice
      await afterImport((imported) => expectOnlySourceChangesWritten(imported))
    }
  )

  test(
    'CLI-IMPORT-INTO-TEMPLATE-019: should keep the Sovrium value when both sides changed it, and show the old tool’s once',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: one phone changed on both sides since the last import
      // WHEN: the base is imported again
      // THEN: the Sovrium number stays, and the report shows the other one
      await afterImport((imported) => expectSovriumWinsADoubleChange(imported))
    }
  )

  test(
    'CLI-IMPORT-INTO-TEMPLATE-020: should not bring back a record deleted in Sovrium, nor delete one the old tool no longer has',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: one contact deleted in Sovrium, another in the old tool
      // WHEN: the base is imported again
      // THEN: the first stays deleted, the second stays, and the report counts both
      await afterImport((imported) => expectDeletionsRespected(imported))
    }
  )

  test(
    'CLI-IMPORT-INTO-TEMPLATE-021: should recognise the rows of a sheet with no id by a column that tells them apart',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: a sheet with no id column, each row with its own address
      // WHEN: it is imported again, sorted another way
      // THEN: each row is still the same record
      await expectAColumnTellsRowsApart()
    }
  )

  test(
    'CLI-IMPORT-INTO-TEMPLATE-022: should say a sheet whose rows nothing tells apart cannot be imported again, and then leave it as it is',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: a sheet with two identical rows and no id
      // WHEN: it is imported, then imported again with a row put in
      // THEN: the first report warned, and the second import wrote over no row
      await expectUnidentifiedRowsLeftAlone()
    }
  )

  test(
    'CLI-IMPORT-INTO-TEMPLATE-023: should compare with the last import that reached the app, not with one only written to files',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: a later state of the base written to files and never applied
      // WHEN: it is imported into the app
      // THEN: its changes arrive
      await afterImport((imported) => expectComparedWithWhatReachedTheApp(imported))
    }
  )

  test(
    'CLI-IMPORT-INTO-TEMPLATE-024: should overwrite nothing when no trace of the last import is left, and list every difference',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: the project on another machine, where no record was ever written
      // WHEN: the base is imported from there
      // THEN: the app's values stay, the differences are listed, and new records arrive
      await afterImport((imported) => expectNothingOverwrittenWithoutATrace(imported))
    }
  )

  test(
    'CLI-IMPORT-INTO-TEMPLATE-025: should not put back a field the person took out of her app',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: a field a first import added, taken out of the app since
      // WHEN: the base is imported again
      // THEN: the field stays out, and the report says so
      await afterImport((imported) => expectRemovedFieldNotBroughtBack(imported))
    }
  )

  test(
    'CLI-IMPORT-INTO-TEMPLATE-032: should give its details to a record added by its name alone when the list it belongs to is imported, and not add it twice',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: companies that are in the app because a list of people named them
      // WHEN: the list of the companies is imported
      // THEN: each has its details, none is there twice, and the people are still tied
      await expectLaterListCompletesTheNames()
    }
  )

  test(
    'CLI-IMPORT-INTO-TEMPLATE-035: should leave a choice taken out and a rule put back as the person made them, unless a record it writes needs otherwise',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: a choice taken out of the app and a rule put back on since the first import
      // WHEN: the base is imported again, then with a new record that has the choice
      // THEN: both stay as they were made, and the choice comes back with that record
      await afterImport((imported) => expectChoicesAndRulesLeftAsMade(imported))
    }
  )

  test(
    'CLI-IMPORT-INTO-TEMPLATE-036: should empty a value emptied in the old tool, and nothing else that went from there',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: values emptied, a field removed and a company deleted in the old tool
      // WHEN: the base is imported again
      // THEN: only the emptied value nobody changed in the app is empty
      await afterImport((imported) => expectOnlyEmptiedValuesEmptied(imported))
    }
  )

  test(
    'CLI-IMPORT-INTO-TEMPLATE-037: should recognise the records of a sheet already imported by the column a person names, adding none twice',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: a sheet with no id already in the app, and `identifiedBy` set for it
      // WHEN: it is imported again in another order, with a new row
      // THEN: each record is still itself, and only the new row was added
      await expectANamedColumnTellsRowsApart()
    }
  )

  test(
    'CLI-IMPORT-INTO-TEMPLATE-038: should remember what each database received, and bring everything into one that is new or was emptied',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: a base imported into one database
      // WHEN: it is imported into another, into the first again, and into the other once emptied
      // THEN: the other receives every record each time, and the first only what changed
      await afterImport((imported) => expectEachDatabaseRemembered(imported))
    }
  )

  test(
    'CLI-IMPORT-INTO-TEMPLATE-040: should add to a table of the app written on one line, in the file that holds it, as to any other',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: a sales app whose Companies is on one line, in the list, in its own file or in JSON
      // WHEN: a list is imported, then again with a detail, a choice and an empty town
      // THEN: the table has what they need beside what it had, and the records are in it
      await expectATableOnOneLineReceivesRecords()
    }
  )

  // ==========================================================================
  // REGRESSION
  // One import, read by every step that only looks at what it left; then the
  // two steps that import again into the same app; then those with an app of
  // their own, and last the ones where something moved between two imports.
  // ==========================================================================

  test(
    'CLI-IMPORT-INTO-TEMPLATE-REGRESSION: a person moves the records of the tool she leaves into her app’s own tables',
    { tag: ['@regression', '@domain:cli'] },
    async ({ startTenantApp }) => {
      test.setTimeout(600_000)

      await afterImport(async (imported) => {
        await test.step('CLI-IMPORT-INTO-TEMPLATE-001: the records are in the app’s own tables', async () => {
          await expectTablesFilled(imported)
        })

        await test.step('CLI-IMPORT-INTO-TEMPLATE-003: links follow the table they point to', async () => {
          await expectLinksFollowTheirTable(imported)
        })

        await test.step('CLI-IMPORT-INTO-TEMPLATE-004: a table that could be two is kept apart', async () => {
          await expectAmbiguousTableKeptApart(imported)
        })

        await test.step('CLI-IMPORT-INTO-TEMPLATE-006: the person’s own fields came too', async () => {
          await expectOwnDetailsCameToo(imported)
        })

        await test.step('CLI-IMPORT-INTO-TEMPLATE-007: choices are placed, and the missing added', async () => {
          await expectChoicesCameToo(imported)
        })

        await test.step('CLI-IMPORT-INTO-TEMPLATE-008: a value with no place is kept', async () => {
          await expectValueWithNoPlaceKept(imported)
        })

        await test.step('CLI-IMPORT-INTO-TEMPLATE-009: only the broken rules are lifted', async () => {
          await expectOnlyBrokenRulesLifted(imported)
        })

        await test.step('CLI-IMPORT-INTO-TEMPLATE-011: the decisions are in import.yaml', async () => {
          await expectDecisionsRecorded(imported)
        })

        await test.step('CLI-IMPORT-INTO-TEMPLATE-005: a name already taken stops nothing', async () => {
          await expectNothingStopsTheImport(imported)
        })

        await test.step('CLI-IMPORT-INTO-TEMPLATE-012: a corrected decision is followed', async () => {
          await expectCorrectionFollowed(imported)
        })
      })

      await test.step('CLI-IMPORT-INTO-TEMPLATE-002: a name matches whole or not at all', async () => {
        await expectWholeWordsOnly()
      })

      await test.step('CLI-IMPORT-INTO-TEMPLATE-010: the report is in plain words', async () => {
        await expectReportInPlainWords()
      })

      await test.step('CLI-IMPORT-INTO-TEMPLATE-013: a preview changes no file', async () => {
        await expectPreviewWritesNothing()
      })

      await test.step('CLI-IMPORT-INTO-TEMPLATE-014: an unreadable import.yaml is refused', async () => {
        await expectUnreadableFileRefused()
      })

      await test.step('CLI-IMPORT-INTO-TEMPLATE-015: a new app starts with the records in it', async () => {
        await expectTemplateReceivesTheBase()
      })

      await test.step('CLI-IMPORT-INTO-TEMPLATE-016: the printed command finishes the import', async () => {
        await expectPrintedCommandsFinish()
      })

      await test.step('CLI-IMPORT-INTO-TEMPLATE-017: several thousand records land whole', async () => {
        await expectThousandsLand()
      })

      await test.step('CLI-IMPORT-INTO-TEMPLATE-026: a table shown to everyone is told', async () => {
        await expectPublicTableTold()
      })

      await test.step('CLI-IMPORT-INTO-TEMPLATE-027: two fields for one place lose nothing', async () => {
        await expectOneFieldPerPlace()
      })

      await test.step('CLI-IMPORT-INTO-TEMPLATE-028: two halves make one name', async () => {
        await expectTwoHalvesMakeAName()
      })

      await test.step('CLI-IMPORT-INTO-TEMPLATE-029: an unsettled link goes by its name', async () => {
        await expectUnsettledLinksPlacedByName()
      })

      await test.step('CLI-IMPORT-INTO-TEMPLATE-030: a company’s name becomes a link', async () => {
        await expectNamesBecomeLinks()
      })

      await test.step('CLI-IMPORT-INTO-TEMPLATE-031: a name two records have is not guessed', async () => {
        await expectNameOfTwoRecordsNotGuessed()
      })

      await test.step('CLI-IMPORT-INTO-TEMPLATE-041: a sign inside a number tells two names apart', async () => {
        await expectSignsInsideANumberTellNamesApart()
      })

      await test.step('CLI-IMPORT-INTO-TEMPLATE-033: another customer’s records are not looked at', async () => {
        await expectOtherCustomersUnseen(startTenantApp)
      })

      await test.step('CLI-IMPORT-INTO-TEMPLATE-034: a table every customer shares gains nothing', async () => {
        // A reboot of the same app, without what the import before added to it
        await expectSharedTableNeverAddedTo((app, options) =>
          startTenantApp(app, { ...options, freshDatabase: true })
        )
      })

      await test.step('CLI-IMPORT-INTO-TEMPLATE-040: a table written on one line receives records as any other', async () => {
        await expectATableOnOneLineReceivesRecords()
      })

      await test.step('CLI-IMPORT-INTO-TEMPLATE-018: importing again writes only what changed there', async () => {
        await afterImport((imported) => expectOnlySourceChangesWritten(imported))
      })

      await test.step('CLI-IMPORT-INTO-TEMPLATE-019: a value changed on both sides stays as the app has it', async () => {
        await afterImport((imported) => expectSovriumWinsADoubleChange(imported))
      })

      await test.step('CLI-IMPORT-INTO-TEMPLATE-020: a deleted record is not brought back, nor deleted', async () => {
        await afterImport((imported) => expectDeletionsRespected(imported))
      })

      await test.step('CLI-IMPORT-INTO-TEMPLATE-021: a column tells the rows of a sheet apart', async () => {
        await expectAColumnTellsRowsApart()
      })

      await test.step('CLI-IMPORT-INTO-TEMPLATE-022: rows nothing tells apart are left as they are', async () => {
        await expectUnidentifiedRowsLeftAlone()
      })

      await test.step('CLI-IMPORT-INTO-TEMPLATE-023: the next import is compared with what reached the app', async () => {
        await afterImport((imported) => expectComparedWithWhatReachedTheApp(imported))
      })

      await test.step('CLI-IMPORT-INTO-TEMPLATE-024: with no trace left, nothing is overwritten', async () => {
        await afterImport((imported) => expectNothingOverwrittenWithoutATrace(imported))
      })

      await test.step('CLI-IMPORT-INTO-TEMPLATE-025: a field taken out of the app is not put back', async () => {
        await afterImport((imported) => expectRemovedFieldNotBroughtBack(imported))
      })

      await test.step('CLI-IMPORT-INTO-TEMPLATE-032: a list that comes later completes the names', async () => {
        await expectLaterListCompletesTheNames()
      })

      await test.step('CLI-IMPORT-INTO-TEMPLATE-035: choices and rules stay as the person made them', async () => {
        await afterImport((imported) => expectChoicesAndRulesLeftAsMade(imported))
      })

      await test.step('CLI-IMPORT-INTO-TEMPLATE-036: only a value emptied there is emptied', async () => {
        await afterImport((imported) => expectOnlyEmptiedValuesEmptied(imported))
      })

      await test.step('CLI-IMPORT-INTO-TEMPLATE-037: a column named later tells the rows apart', async () => {
        await expectANamedColumnTellsRowsApart()
      })

      await test.step('CLI-IMPORT-INTO-TEMPLATE-038: each database has its own memory', async () => {
        await afterImport((imported) => expectEachDatabaseRemembered(imported))
      })
    }
  )
})
