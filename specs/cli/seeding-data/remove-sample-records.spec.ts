/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { expect, test } from '@/specs/fixtures'
import { captureCliCommand } from '@/specs/fixtures/cli'
import { SqliteTestManager } from '@/specs/fixtures/database'
import { makeTestPng } from '@/specs/fixtures/image'
import { installEnvOf } from '@/specs/fixtures/install-env'
import { generateTestDatabaseName, getTemplateManager } from '@/specs/fixtures/server'
import type { AppEncoded } from '@/domain/models/app'
import type { TestType } from '@playwright/test'

/**
 * E2E Tests for Removing the Sample Records
 *
 * Source: docs/user-stories/as-developer/cli/seeding-data/remove-sample-records.md
 *
 * `sovrium seed --remove` takes out the records `sovrium seed` created, and
 * nothing a person added: what it counts, what it asks, what stays because a
 * record of hers is linked to it, and what goes along: comments, files, and the
 * sign-in accounts of the people the samples are about.
 *
 * A sub-story of US-CLI-SEEDING-DATA.
 *
 * The person's own records are written straight into the tables, as rows no
 * seed knows of. Whatever deletes or keeps a record runs on BOTH engines.
 */

// ─── Workspace ───────────────────────────────────────────────────────────────

type Dialect = 'sqlite' | 'postgres'
type Row = Record<string, unknown>

const DIALECTS: readonly Dialect[] = ['sqlite', 'postgres']
const AUTH_SECRET = 'seed-remove-spec-auth-secret-at-least-16'

interface Workspace {
  readonly dir: string
  readonly configPath: string
  readonly dialect: Dialect
  readonly env: Record<string, string>
  readonly rows: (sql: string) => Promise<readonly Row[]>
  readonly close: () => Promise<void>
}

const openDatabase = async (
  dialect: Dialect,
  url: string
): Promise<Pick<Workspace, 'rows' | 'close'>> => {
  if (dialect === 'sqlite') {
    const manager = new SqliteTestManager(url)
    return {
      rows: async (sql) => (await manager.executeQuery(sql)).rows as Row[],
      close: async () => undefined,
    }
  }
  const pg = await import('pg')
  const client = new pg.default.Client({ connectionString: url })
  await client.connect()
  return {
    rows: async (sql) => (await client.query(sql)).rows as Row[],
    close: () => client.end(),
  }
}

/** Write files of a project, each by its path under `dir`. */
const writeFiles = async (dir: string, files: Readonly<Record<string, string>>): Promise<void> => {
  for (const [path, body] of Object.entries(files)) {
    await mkdir(dirname(join(dir, path)), { recursive: true })
    await writeFile(join(dir, path), body, 'utf-8')
  }
}

/** A project holding the sales book and its sample records, not seeded yet. */
const makeWorkspace = async (
  dialect: Dialect,
  testInfo: { readonly workerIndex: number },
  files: Readonly<Record<string, string>> = {}
): Promise<Workspace> => {
  const dir = await mkdtemp(join(tmpdir(), 'sovrium-seed-remove-'))
  const configPath = join(dir, 'app.yaml')
  await writeFiles(dir, files['app.yaml'] === undefined ? { ...SALES_FILES, ...files } : files)
  await mkdir(join(dir, 'seed', 'assets'), { recursive: true })
  for (const photo of PHOTOS) await writeFile(join(dir, 'seed', 'assets', photo), makeTestPng(8, 8))
  const dataDir = join(dir, '.sovrium')
  await mkdir(dataDir, { recursive: true })
  const path = join(dataDir, 'database.db')
  const url =
    dialect === 'sqlite'
      ? path
      : await (await getTemplateManager()).duplicateTemplate(generateTestDatabaseName(testInfo))
  return {
    dir,
    configPath,
    dialect,
    env: {
      AUTH_SECRET,
      DATABASE_URL: dialect === 'sqlite' ? `file:${path}` : url,
      SOVRIUM_DATA_DIR: dataDir,
    },
    ...(await openDatabase(dialect, url)),
  }
}

const teardown = async (ws: Workspace): Promise<void> => {
  await ws.close()
  await rm(ws.dir, { recursive: true, force: true })
}

const said = (run: { readonly stdout: string; readonly stderr: string }): string =>
  `${run.stdout}\n${run.stderr}`

const seed = (ws: Workspace, args: readonly string[] = []) =>
  captureCliCommand('seed', [ws.configPath, ...args], { env: ws.env })

/** A `sovrium seed` run that must succeed. */
const seedOk = async (ws: Workspace, args: readonly string[] = []): Promise<string> => {
  const run = await seed(ws, args)
  expect(run.exitCode, `${ws.dialect}: seed ${args.join(' ')}\n${said(run)}`).toBe(0)
  return run.stdout
}

/** The names a table holds, the bin included, sorted. */
const namesIn = async (ws: Workspace, table: string): Promise<readonly string[]> =>
  (await ws.rows(`SELECT name FROM ${table}`)).map(({ name }) => String(name)).toSorted()

const idOf = async (ws: Workspace, table: string, name: string): Promise<string> => {
  const [row] = await ws.rows(`SELECT id FROM ${table} WHERE name = '${name}'`)
  expect(row, `${ws.dialect}: ${name} is in ${table}`).toBeDefined()
  return String(row?.['id'])
}

/** The photos the lettings book is seeded with: two small pictures. */
const PHOTOS = ['mill.png', 'barn.png'] as const

/** On both engines, in turn: a seeded sales book, handed to `check`, then cleaned up. */
const onBothEngines = async (
  testInfo: { readonly workerIndex: number },
  check: (ws: Workspace) => Promise<void>,
  files: Readonly<Record<string, string>> = {}
): Promise<void> => {
  for (const dialect of DIALECTS) {
    const ws = await makeWorkspace(dialect, testInfo, files)
    try {
      await seedOk(ws)
      await check(ws)
    } finally {
      await teardown(ws)
    }
  }
}

// ─── The app: a sales book ───────────────────────────────────────────────────

const SALES_BOOK = `name: sales-book
tables:
  - id: 1
    name: companies
    fields:
      - { id: 1, name: name, type: single-line-text, required: true, unique: true }
      - { id: 2, name: town, type: single-line-text }
  - id: 2
    name: people
    fields:
      - { id: 1, name: name, type: single-line-text, required: true }
      - { id: 2, name: company, type: relationship, relatedTable: companies, relationType: many-to-one }
  - id: 3
    name: deals
    fields:
      - { id: 1, name: name, type: single-line-text, required: true }
      - { id: 2, name: contact, type: relationship, relatedTable: people, relationType: many-to-one }
      - { id: 3, name: amount, type: integer }
  - id: 4
    name: vat_rates
    fields:
      - { id: 1, name: name, type: single-line-text, required: true }
`

const SAMPLES = {
  'seed/companies.yaml': `mergeOn: [name]
records:
  - { key: northwind, fields: { name: Northwind Trading, town: Leeds } }
  - { key: alder, fields: { name: Alder Joinery, town: York } }
  - { key: quay, fields: { name: Quayside Print, town: Hull } }
`,
  'seed/people.yaml': `records:
  - { key: priya, fields: { name: Priya Raman, company: '@companies.northwind' } }
  - { key: tom, fields: { name: Tom Ashby, company: '@companies.alder' } }
`,
  'seed/deals.yaml': `records:
  - { key: renewal, fields: { name: Yearly renewal, contact: '@people.priya', amount: 4200 } }
  - { key: doors, fields: { name: Twelve doors, contact: '@people.tom', amount: 1800 } }
`,
} as const

const SALES_FILES = { 'app.yaml': SALES_BOOK, ...SAMPLES }

/** One list of suppliers, for the activity log. */
const SUPPLIER_BOOK: AppEncoded = {
  name: 'supplier-book',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  tables: [
    {
      id: 1,
      name: 'suppliers',
      fields: [{ id: 1, name: 'name', type: 'single-line-text', required: true }],
      permissions: { read: ['admin'] },
    },
  ],
}

/** Orders kept apart, customer by customer. */
const ORDER_BOOK: AppEncoded = {
  name: 'print-orders',
  auth: { strategies: [{ type: 'emailAndPassword' }], organizations: {} },
  tables: [
    {
      id: 1,
      name: 'orders',
      fields: [
        { id: 1, name: 'reference', type: 'single-line-text', required: true, unique: true },
      ],
      permissions: { read: ['admin', 'organization:member'] },
    },
  ],
}

interface AuditItem {
  readonly action: string
  readonly actor: { readonly type: string }
}

/** What a test of this file may ask for. */
type Fixtures = typeof test extends TestType<infer Args, infer Worker> ? Args & Worker : never

// ─── What each criterion proves ──────────────────────────────────────────────

/** CLI-SEED-SAMPLE-001: every sample goes for good, nothing of hers does. */
const expectOnlySamplesGo = async (ws: Workspace): Promise<void> => {
  await ws.rows(`INSERT INTO companies (name, town) VALUES ('Mine and Sons', 'Selby')`)

  const removed = await seedOk(ws, ['--remove', '--yes'])

  expect(removed).toContain('Removed 7 sample records.')
  expect(await namesIn(ws, 'companies')).toEqual(['Mine and Sons'])
  expect(await namesIn(ws, 'people')).toEqual([])
  expect(await namesIn(ws, 'deals')).toEqual([])

  const again = await seedOk(ws, ['--remove', '--yes'])
  expect(again).toContain('No sample records to remove.')
  expect(await namesIn(ws, 'companies')).toEqual(['Mine and Sons'])
}

/** CLI-SEED-SAMPLE-002: the numbers first, and a dry run stops there. */
const expectNumbersFirst = async (ws: Workspace): Promise<void> => {
  // A change made after the seed, by an hour: the clock of a fast machine is no witness.
  await ws.rows(
    ws.dialect === 'postgres'
      ? `UPDATE deals SET amount = 5000, updated_at = now() + interval '1 hour' WHERE name = 'Yearly renewal'`
      : `UPDATE deals SET amount = 5000, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '+1 hour') WHERE name = 'Yearly renewal'`
  )

  const plan = await seedOk(ws, ['--remove', '--dry-run'])

  expect(plan).toContain('7 sample records')
  expect(plan).toMatch(/companies: 3\b/)
  expect(plan).toMatch(/people: 2\b/)
  expect(plan).toMatch(/deals: 2 \(1 changed since they were added\)/)
  expect(plan).toContain('sovrium backup')
  expect(await namesIn(ws, 'deals')).toEqual(['Twelve doors', 'Yearly renewal'])
}

/** CLI-SEED-SAMPLE-003: nobody to ask and no `--yes`: refused, and nothing goes. */
const expectAnAnswerIsNeeded = async (ws: Workspace): Promise<void> => {
  const run = await seed(ws, ['--remove'])
  expect(run.exitCode, said(run)).toBe(1)
  expect(run.stderr).toContain('--yes')
  expect(await namesIn(ws, 'companies')).toHaveLength(3)
}

/** CLI-SEED-SAMPLE-004: what a record of hers is linked to stays, and what that one is linked to. */
const expectLinkedSamplesStay = async (ws: Workspace): Promise<void> => {
  // Her own deal, with a sample contact, who works at a sample company.
  const priya = await idOf(ws, 'people', 'Priya Raman')
  await ws.rows(`INSERT INTO deals (name, contact) VALUES ('My first deal', ${priya})`)

  const plan = await seedOk(ws, ['--remove', '--dry-run'])
  expect(plan).toContain('5 sample records')
  expect(plan).toMatch(/2 stay, because records of yours are linked to them/)
  expect(plan).toMatch(/companies: 1\b[^\n]*people: 1\b|people: 1\b[^\n]*companies: 1\b/)

  await seedOk(ws, ['--remove', '--yes'])
  expect(await namesIn(ws, 'companies')).toEqual(['Northwind Trading'])
  expect(await namesIn(ws, 'people')).toEqual(['Priya Raman'])
  expect(await namesIn(ws, 'deals')).toEqual(['My first deal'])
  // Her deal still names its contact, and the contact its company.
  const [kept] = await ws.rows(`SELECT contact FROM deals`)
  expect(String(kept?.['contact'])).toBe(priya)

  // They are hers now: once her deal is gone, a second removal does not take them.
  await ws.rows(`DELETE FROM deals`)
  expect(await seedOk(ws, ['--remove', '--yes'])).toContain('No sample records to remove.')
  expect(await namesIn(ws, 'people')).toEqual(['Priya Raman'])
}

/** The app's own settings, beside its samples. */
const SETTINGS = {
  'seed/vat_rates.yaml': `sample: false
records:
  - { key: standard, fields: { name: Standard 20% } }
  - { key: reduced, fields: { name: Reduced 5% } }
`,
}

/** CLI-SEED-SAMPLE-005: the settings are not counted, and stay. */
const expectSettingsStay = async (ws: Workspace): Promise<void> => {
  const plan = await seedOk(ws, ['--remove', '--dry-run'])
  expect(plan).toContain('7 sample records')
  expect(plan).not.toContain('vat_rates')

  await seedOk(ws, ['--remove', '--yes'])
  expect(await namesIn(ws, 'vat_rates')).toEqual(['Reduced 5%', 'Standard 20%'])
  expect(await namesIn(ws, 'companies')).toEqual([])
}

/**
 * What a garden nursery publishes, and where. Two lists are settings: the
 * networks, which each post names, and the themes, which each name their posts.
 * A third one, the page they print from, points at a single post.
 */
const PLANNER_FILES = {
  'app.yaml': `name: post-planner
tables:
  - id: 1
    name: networks
    fields:
      - { id: 1, name: name, type: single-line-text, required: true }
  - id: 2
    name: posts
    fields:
      - { id: 1, name: name, type: single-line-text, required: true }
      - { id: 2, name: networks, type: relationship, relatedTable: networks, relationType: many-to-many }
  - id: 3
    name: themes
    fields:
      - { id: 1, name: name, type: single-line-text, required: true }
      - { id: 2, name: posts, type: relationship, relatedTable: posts, relationType: many-to-many }
  - id: 4
    name: front_page
    fields:
      - { id: 1, name: name, type: single-line-text, required: true }
      - { id: 2, name: pinned, type: relationship, relatedTable: posts, relationType: many-to-one }
`,
  'seed/networks.yaml': `sample: false
records:
  - { key: photo, fields: { name: Photo network } }
  - { key: village, fields: { name: Village group } }
`,
  'seed/posts.yaml': `records:
  - { key: roses, fields: { name: Roses are in, networks: ['@networks.photo', '@networks.village'] } }
  - { key: open, fields: { name: Open on Sunday, networks: ['@networks.village'] } }
  - { key: compost, fields: { name: Making compost } }
  - { key: welcome, fields: { name: Welcome, networks: ['@networks.photo'] } }
`,
  'seed/themes.yaml': `sample: false
records:
  - { key: advice, fields: { name: Advice, posts: ['@posts.compost'] } }
`,
  'seed/front_page.yaml': `sample: false
records:
  - { key: front, fields: { name: Front page, pinned: '@posts.welcome' } }
`,
}

/** CLI-SEED-SAMPLE-019: a setting keeps the sample it points at, and none it is only joined to. */
const expectSettingsHoldNothing = async (ws: Workspace): Promise<void> => {
  const plan = await seedOk(ws, ['--remove', '--dry-run'])
  expect(plan).toContain('3 sample records')
  expect(plan).toMatch(/1 stays?\b/)

  await seedOk(ws, ['--remove', '--yes'])

  // The post the front page points at is all that is left of them.
  expect(await namesIn(ws, 'posts')).toEqual(['Welcome'])
  const [front] = await ws.rows(`SELECT pinned FROM front_page`)
  expect(String(front?.['pinned'])).toBe(await idOf(ws, 'posts', 'Welcome'))
  // The settings are whole.
  expect(await namesIn(ws, 'networks')).toEqual(['Photo network', 'Village group'])
  expect(await namesIn(ws, 'themes')).toEqual(['Advice'])
}

/** CLI-SEED-SAMPLE-006: neither what was moved from another tool nor what a replay updated. */
const expectOwnDataIsNoSample = async (
  dialect: Dialect,
  testInfo: { readonly workerIndex: number }
): Promise<void> => {
  const ws = await makeWorkspace(dialect, testInfo)
  try {
    // Her company was there first, under the name a sample file also uses.
    await rm(join(ws.dir, 'seed'), { recursive: true })
    await writeFiles(ws.dir, {
      'seed/import/companies.yaml': `mergeOn: [name]
records:
  - { key: northwind, fields: { name: Northwind Trading, town: Selby } }
`,
    })
    await seedOk(ws)
    await rm(join(ws.dir, 'seed'), { recursive: true })
    await writeFiles(ws.dir, { 'seed/companies.yaml': SAMPLES['seed/companies.yaml'] })
    await seedOk(ws, ['--mode', 'upsert'])
    expect(await namesIn(ws, 'companies')).toHaveLength(3)

    expect(await seedOk(ws, ['--remove', '--yes'])).toContain('Removed 2 sample records.')
    expect(await namesIn(ws, 'companies')).toEqual(['Northwind Trading'])
  } finally {
    await teardown(ws)
  }
}

/** CLI-SEED-SAMPLE-007: the bin holds samples that go, and records of hers that still count. */
const expectBinIsRead = async (ws: Workspace): Promise<void> => {
  const tom = await idOf(ws, 'people', 'Tom Ashby')
  await ws.rows(`UPDATE companies SET deleted_at = '2026-01-05T09:00:00.000Z' WHERE town = 'Hull'`)
  await ws.rows(
    `INSERT INTO deals (name, contact, deleted_at) VALUES ('Put aside', ${tom}, '2026-01-05T09:00:00.000Z')`
  )

  await seedOk(ws, ['--remove', '--yes'])

  // Quayside Print was in the bin: it is gone from there too. Tom and his company stay for her deal.
  expect(await namesIn(ws, 'companies')).toEqual(['Alder Joinery'])
  expect(await namesIn(ws, 'people')).toEqual(['Tom Ashby'])
  expect(await namesIn(ws, 'deals')).toEqual(['Put aside'])
}

const COMMENTS = {
  'seed/comments.yaml': `comments:
  - record: '@deals.renewal'
    thread:
      - content: They asked for three years instead of one.
  - record: '@people.tom'
    thread:
      - content: Call him in the morning.
`,
}

/** CLI-SEED-SAMPLE-008, the comments: they go with their record, and stay with one that stays. */
const expectCommentsFollow = async (ws: Workspace): Promise<void> => {
  const tom = await idOf(ws, 'people', 'Tom Ashby')
  await ws.rows(`INSERT INTO deals (name, contact) VALUES ('My first deal', ${tom})`)
  const table = ws.dialect === 'postgres' ? 'system.record_comments' : 'system_record_comments'
  expect(await ws.rows(`SELECT content FROM ${table}`)).toHaveLength(2)

  await seedOk(ws, ['--remove', '--yes'])

  const left = await ws.rows(`SELECT content FROM ${table}`)
  expect(left.map(({ content }) => content)).toEqual(['Call him in the morning.'])
}

/** A lettings book: a photo on each property, and visits linked to them. */
const PROPERTIES = {
  'app.yaml': `name: lettings-book
tables:
  - id: 1
    name: properties
    fields:
      - { id: 1, name: name, type: single-line-text, required: true }
      - { id: 2, name: photo, type: single-attachment }
      - { id: 3, name: notes, type: rich-text }
  - id: 2
    name: visits
    fields:
      - { id: 1, name: name, type: single-line-text, required: true }
      - { id: 2, name: property, type: relationship, relatedTable: properties, relationType: many-to-one }
`,
  'seed/properties.yaml': `records:
  - { key: mill, fields: { name: Mill House, photo: '@asset:mill.png' } }
  - { key: barn, fields: { name: Long Barn, photo: '@asset:barn.png' } }
`,
}

/** CLI-SEED-SAMPLE-008, the files: the photo of a removed record leaves the store. */
const expectPhotosFollow = async (ws: Workspace): Promise<void> => {
  const barn = await idOf(ws, 'properties', 'Long Barn')
  await ws.rows(`INSERT INTO visits (name, property) VALUES ('Saturday visit', ${barn})`)
  const listed =
    ws.dialect === 'postgres' ? 'system.file_storage_metadata' : 'system_file_storage_metadata'
  const photos = await ws.rows(`SELECT name, photo FROM properties`)
  const keyOf = (name: string) => String(photos.find((row) => row['name'] === name)?.['photo'])
  const keysListed = async () => (await ws.rows(`SELECT key FROM ${listed}`)).map(({ key }) => key)
  expect((await keysListed()).toSorted()).toEqual(
    [keyOf('Mill House'), keyOf('Long Barn')].toSorted()
  )

  await seedOk(ws, ['--remove', '--yes'])

  expect(await namesIn(ws, 'properties')).toEqual(['Long Barn'])
  expect(await keysListed()).toEqual([keyOf('Long Barn')])
}

/** CLI-SEED-SAMPLE-017: a text that shows a picture does not make the picture its record's. */
const expectShownPictureStays = async (ws: Workspace): Promise<void> => {
  const listed =
    ws.dialect === 'postgres' ? 'system.file_storage_metadata' : 'system_file_storage_metadata'
  const files = async () => ws.rows(`SELECT key, bucket FROM ${listed}`)
  // The barn's picture is no record's any more: the notes of the mill only show it.
  const [barn] = await ws.rows(`SELECT photo FROM properties WHERE name = 'Long Barn'`)
  const key = String(barn?.['photo'])
  const bucket = (await files()).find((file) => file['key'] === key)?.['bucket']
  expect(bucket, `${ws.dialect}: the picture is in the store`).toBeDefined()
  await ws.rows(`UPDATE properties SET photo = NULL WHERE name = 'Long Barn'`)
  await ws.rows(
    `UPDATE properties SET notes = '<p>As at the barn:</p><img src="/api/buckets/${bucket}/files/${key}">' WHERE name = 'Mill House'`
  )

  expect(await seedOk(ws, ['--remove', '--yes'])).toContain('Removed 2 sample records.')

  expect(await namesIn(ws, 'properties')).toEqual([])
  expect((await files()).map((file) => file['key'])).toEqual([key])
}

/** CLI-SEED-SAMPLE-010: the same numbers, for a program. */
const expectReportSaysTheSame = async (ws: Workspace): Promise<void> => {
  const priya = await idOf(ws, 'people', 'Priya Raman')
  await ws.rows(`INSERT INTO deals (name, contact) VALUES ('My first deal', ${priya})`)
  const path = join(ws.dir, 'removal.json')

  await seedOk(ws, ['--remove', '--dry-run', '--report', path])
  expect(JSON.parse(await readFile(path, 'utf-8'))).toEqual({
    dryRun: true,
    removed: 5,
    changed: 0,
    staying: 2,
    tables: [
      { table: 'companies', removed: 2, changed: 0, staying: 1 },
      { table: 'people', removed: 1, changed: 0, staying: 1 },
      { table: 'deals', removed: 2, changed: 0, staying: 0 },
    ],
    accounts: { removed: 0, staying: 0, named: 0 },
  })

  await seedOk(ws, ['--remove', '--yes', '--report', path])
  expect(JSON.parse(await readFile(path, 'utf-8'))).toMatchObject({ dryRun: false, removed: 5 })
}

// ─── The people of the samples ───────────────────────────────────────────────

const TEAM_PASSWORD = 'Quill-And-Moor-2026!'

/** A sales team's book: each visit names who makes it, and who wrote it down. */
const TEAM_BOOK = `name: team-book
auth:
  strategies:
    - { type: emailAndPassword }
tables:
  - id: 1
    name: visits
    fields:
      - { id: 1, name: name, type: single-line-text, required: true }
      - { id: 2, name: seller, type: user }
      - { id: 3, name: created_by, type: created-by }
`

/** Nora runs the team, Tom sells: two accounts of the samples, and a visit each. */
const TEAM_FILES = {
  'app.yaml': TEAM_BOOK,
  'seed/users.yaml': `users:
  - { email: nora@quillmoor.example, name: Nora Quill, role: admin, password: '${TEAM_PASSWORD}' }
  - { email: tom@quillmoor.example, name: Tom Marsh, role: member, password: '${TEAM_PASSWORD}' }
`,
  'seed/visits.yaml': `records:
  - { key: mill, fields: { name: Mill Lane, seller: '@user:tom@quillmoor.example', created_by: '@user:tom@quillmoor.example' } }
  - { key: quay, fields: { name: The Quay, seller: '@user:nora@quillmoor.example' } }
`,
}

const usersTable = (ws: Workspace): string =>
  ws.dialect === 'postgres' ? 'auth."user"' : 'auth_user'

const accountsOf = async (ws: Workspace): Promise<readonly string[]> =>
  (await ws.rows(`SELECT email FROM ${usersTable(ws)}`))
    .map(({ email }) => String(email))
    .toSorted()

const accountId = async (ws: Workspace, email: string): Promise<string> =>
  String((await ws.rows(`SELECT id FROM ${usersTable(ws)} WHERE email = '${email}'`))[0]?.['id'])

/** A list of rounds, in an app that may lose its sign-in: no field names an account. */
const ROUNDS_BOOK = `name: rounds-book
tables:
  - id: 1
    name: visits
    fields:
      - { id: 1, name: name, type: single-line-text, required: true }
`
const SIGN_IN = `auth:
  strategies:
    - { type: emailAndPassword }
`
const ROUNDS_FILES = {
  'app.yaml': `${ROUNDS_BOOK}${SIGN_IN}`,
  'seed/users.yaml': TEAM_FILES['seed/users.yaml'],
  'seed/visits.yaml': `records:
  - { key: mill, fields: { name: Mill Lane } }
`,
}

/** A book whose person made her own administrator first, then loaded the samples. */
const onHerOwnBook = async (
  testInfo: { readonly workerIndex: number },
  seedArgs: readonly string[],
  check: (ws: Workspace) => Promise<void>,
  files: Readonly<Record<string, string>> = TEAM_FILES
): Promise<void> => {
  for (const dialect of DIALECTS) {
    const ws = await makeWorkspace(dialect, testInfo, files)
    try {
      const made = await captureCliCommand(
        'admin',
        ['create', 'claire@atelier.example', ws.configPath, '--password', TEAM_PASSWORD],
        { env: ws.env, cwd: ws.dir }
      )
      expect(made.exitCode, said(made)).toBe(0)
      await seedOk(ws, seedArgs)
      expect(await accountsOf(ws), ws.dialect).toHaveLength(3)
      await check(ws)
    } finally {
      await teardown(ws)
    }
  }
}

/** CLI-SEED-SAMPLE-014: an account she made somebody's stays, and no record of hers goes with one. */
const expectHerPeopleAndRecordsStay = async (ws: Workspace): Promise<void> => {
  const tom = await accountId(ws, 'tom@quillmoor.example')
  // A visit of her own that Tom makes, and that was written down in his session.
  await ws.rows(
    `INSERT INTO visits (name, seller, created_by) VALUES ('Harbour Road', '${tom}', '${tom}')`
  )
  // Nora's account became her colleague's.
  await ws.rows(
    `UPDATE ${usersTable(ws)} SET email = 'paul@atelier.example' WHERE email = 'nora@quillmoor.example'`
  )

  const plan = await seedOk(ws, ['--remove', '--dry-run'])
  expect(plan).toMatch(/accounts: 1 \(they can no longer sign in\)/)
  expect(plan).toContain('1 of your records names one of these people, and will name nobody')
  expect(await accountsOf(ws)).toHaveLength(3)

  expect(await seedOk(ws, ['--remove', '--yes'])).toContain(
    'Removed 2 sample records and 1 sample account.'
  )
  expect(await accountsOf(ws)).toEqual(['claire@atelier.example', 'paul@atelier.example'])
  expect(await ws.rows('SELECT name, seller, created_by FROM visits')).toEqual([
    { name: 'Harbour Road', seller: null, created_by: null },
  ])

  // Paul's account is hers now: a second removal has nothing left to take.
  expect(await seedOk(ws, ['--remove', '--yes'])).toContain('No sample records to remove.')
  expect(await accountsOf(ws)).toContain('paul@atelier.example')
}

/** CLI-SEED-SAMPLE-015: the last administrators stay until she has an account of her own. */
const expectAnAdministratorIsLeft = async (ws: Workspace): Promise<void> => {
  const plan = await seedOk(ws, ['--remove', '--dry-run'])
  expect(plan).toMatch(/accounts: 1 \(they can no longer sign in\)/)
  expect(plan).toContain('nora@quillmoor.example stays')
  expect(plan).toContain('sovrium admin create')

  await seedOk(ws, ['--remove', '--yes'])
  expect(await accountsOf(ws)).toEqual(['nora@quillmoor.example'])
  expect(await namesIn(ws, 'visits')).toEqual([])

  // With an administrator of her own, the same command takes the one that was left.
  const made = await captureCliCommand(
    'admin',
    ['create', 'claire@atelier.example', ws.configPath, '--password', TEAM_PASSWORD],
    { env: ws.env, cwd: ws.dir }
  )
  expect(made.exitCode, said(made)).toBe(0)
  expect(await seedOk(ws, ['--remove', '--yes'])).toContain('Removed 1 sample account.')
  expect(await accountsOf(ws)).toEqual(['claire@atelier.example'])
}

/** CLI-SEED-SAMPLE-016: what a load left behind goes, however little it is. */
const expectAPartGoes = async (ws: Workspace): Promise<void> => {
  // The load stopped after the accounts: no visit was written.
  await ws.rows('DELETE FROM visits')
  expect(await seedOk(ws, ['--remove', '--dry-run'])).toMatch(/accounts: 2\b/)
  expect(await seedOk(ws, ['--remove', '--yes'])).toContain('Removed 2 sample accounts.')
  expect(await accountsOf(ws)).toEqual(['claire@atelier.example'])
}

/** CLI-SEED-SAMPLE-018: accounts nobody can sign in to are told, and still found later. */
const expectAccountsKeptWithoutSignIn = async (ws: Workspace): Promise<void> => {
  const everyone = ['claire@atelier.example', 'nora@quillmoor.example', 'tom@quillmoor.example']
  const kept = '2 sample accounts stay: the app has no sign-in'

  // She takes sign-in out of her app, then its samples.
  await writeFiles(ws.dir, { 'app.yaml': ROUNDS_BOOK })
  const plan = await seedOk(ws, ['--remove', '--dry-run'])
  expect(plan).toContain('Remove 1 sample record?')
  expect(plan).toContain(kept)
  await seedOk(ws, ['--remove', '--yes'])
  expect(await namesIn(ws, 'visits')).toEqual([])
  expect(await accountsOf(ws)).toEqual(everyone)

  // Nothing else is left, and the run still says that they are there.
  const again = await seedOk(ws, ['--remove', '--yes'])
  expect(again).toContain('No sample records to remove.')
  expect(again).toContain(kept)

  // Sign-in comes back: the same command takes them, and leaves her own.
  await writeFiles(ws.dir, { 'app.yaml': ROUNDS_FILES['app.yaml'] })
  expect(await seedOk(ws, ['--remove', '--yes'])).toContain('Removed 2 sample accounts.')
  expect(await accountsOf(ws)).toEqual(['claire@atelier.example'])
}

/** CLI-SEED-SAMPLE-012: a flag of a seeding run is refused beside `--remove`. */
const expectOtherFlagsRefused = async (ws: Workspace): Promise<void> => {
  for (const [flag, ...value] of [
    ['--mode', 'replace'],
    ['--table', 'deals'],
    ['--as', 'priya@northwind.example'],
    ['--dir', 'seed'],
    ['--baseline'],
    ['--remote'],
    ['--app', 'sales-book'],
  ] as const) {
    const run = await seed(ws, ['--remove', '--yes', flag, ...value])
    expect(run.exitCode, `${flag}: ${said(run)}`).toBe(1)
    expect(run.stderr, flag).toContain('--remove')
    expect(run.stderr, flag).toContain(flag)
  }
  expect(await namesIn(ws, 'deals')).toEqual(['Twelve doors', 'Yearly renewal'])
}

/** CLI-SEED-SAMPLE-009: one entry for the whole act, and a running app that knows of it. */
const expectOneLogEntry = async ({
  startServerWithSchema,
  createAuthenticatedAdmin,
  request,
}: Pick<
  Fixtures,
  'startServerWithSchema' | 'createAuthenticatedAdmin' | 'request'
>): Promise<void> => {
  // GIVEN: a running app of an administrator, seeded with two samples
  const server = await startServerWithSchema(SUPPLIER_BOOK, { freshDatabase: true })
  await createAuthenticatedAdmin()
  const dir = await mkdtemp(join(tmpdir(), 'sovrium-seed-remove-log-'))
  try {
    await writeFiles(dir, {
      'app.json': JSON.stringify(SUPPLIER_BOOK),
      'seed/suppliers.yaml': `records:
  - { key: glass, fields: { name: Harbour Glass } }
  - { key: timber, fields: { name: Harbour Timber } }
`,
    })
    const run = (args: readonly string[]) =>
      captureCliCommand('seed', [join(dir, 'app.json'), ...args], {
        env: { AUTH_SECRET, ...installEnvOf(server) },
      })
    const seeded = await run([])
    expect(seeded.exitCode, said(seeded)).toBe(0)

    // WHEN: the samples are removed from the command line
    const removed = await run(['--remove', '--yes'])
    expect(removed.exitCode, said(removed)).toBe(0)

    // THEN: the log the administrator reads holds one entry for the whole act
    const log = await request.get('/api/admin/audit-log')
    expect(log.status(), await log.text()).toBe(200)
    const { items } = (await log.json()) as { readonly items: readonly AuditItem[] }
    const entries = items.filter(({ action }) => action === 'sample_records.removed')
    expect(entries).toHaveLength(1)
    // nobody's account is named, and the numbers are there to read
    expect(entries[0]?.actor.type).not.toBe('user')
    expect(JSON.stringify(entries[0])).toMatch(/"suppliers":2\b/)

    // AND: the running app shows the list empty
    const left = await request.get('/api/tables/suppliers/records')
    expect((await left.json()).records).toEqual([])
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}

/** CLI-SEED-SAMPLE-011: the organisation is asked for, and only its samples go. */
const expectOneOrganisationOnly = async ({
  startTenantApp,
}: Pick<Fixtures, 'startTenantApp'>): Promise<void> => {
  // GIVEN: two customers of one app, each seeded with the same samples
  const scene = await startTenantApp(ORDER_BOOK, {
    databaseEngine: 'sqlite',
    freshDatabase: true,
    people: ['ownerA', 'ownerB', 'admin'],
  })
  const { a, b } = scene.organizations
  const dir = await mkdtemp(join(tmpdir(), 'sovrium-seed-remove-organisation-'))
  try {
    await writeFiles(dir, {
      'app.json': JSON.stringify(ORDER_BOOK),
      'seed/orders.yaml': `records:
  - { key: poster, fields: { reference: CMD-0141 } }
  - { key: menu, fields: { reference: CMD-0142 } }
`,
    })
    const run = (args: readonly string[]) =>
      captureCliCommand('seed', [join(dir, 'app.json'), ...args], {
        env: { AUTH_SECRET, ...installEnvOf(scene.server) },
      })
    for (const { id } of [a, b]) {
      const seeded = await run(['--organization', id])
      expect(seeded.exitCode, said(seeded)).toBe(0)
    }

    // WHEN: the removal names no organisation
    const unnamed = await run(['--remove', '--yes'])
    // THEN: it is refused, and nothing goes
    expect(unnamed.exitCode, said(unnamed)).toBe(1)
    expect(unnamed.stderr).toContain('--organization')
    expect(await scene.rows('orders')).toHaveLength(4)

    // WHEN: it names the first
    const removed = await run(['--remove', '--yes', '--organization', a.id])
    // THEN: the samples of the first are gone, and the second keeps its own
    expect(removed.exitCode, said(removed)).toBe(0)
    expect(removed.stdout).toContain('Removed 2 sample records.')
    const left = await scene.rows('orders')
    expect(left.map((order) => order['organization_id'])).toEqual([b.id, b.id])
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}

/** CLI-SEED-SAMPLE-013: the people of the samples are signed out, and can no longer sign in. */
const expectPeopleSignedOut = async ({
  startServerWithSchema,
  createAuthenticatedAdmin,
  browser,
}: Pick<
  Fixtures,
  'startServerWithSchema' | 'createAuthenticatedAdmin' | 'browser'
>): Promise<void> => {
  // GIVEN: a running app of an administrator, and two people of the samples, one signed in
  const app = Bun.YAML.parse(TEAM_BOOK) as AppEncoded
  const server = await startServerWithSchema(app, { freshDatabase: true })
  await createAuthenticatedAdmin()
  const dir = await mkdtemp(join(tmpdir(), 'sovrium-seed-remove-people-'))
  const visitor = await browser.newContext({ baseURL: server.url })
  try {
    await writeFiles(dir, TEAM_FILES)
    const run = (args: readonly string[]) =>
      captureCliCommand('seed', [join(dir, 'app.yaml'), ...args], {
        env: { AUTH_SECRET, ...installEnvOf(server) },
      })
    const seeded = await run([])
    expect(seeded.exitCode, said(seeded)).toBe(0)
    const asTom = { data: { email: 'tom@quillmoor.example', password: TEAM_PASSWORD } }
    const signedIn = await visitor.request.post('/api/auth/sign-in/email', asTom)
    expect(signedIn.status(), await signedIn.text()).toBe(200)

    // WHEN: the samples are removed
    const removed = await run(['--remove', '--yes'])

    // THEN: the run says so, and his open session is over
    expect(removed.exitCode, said(removed)).toBe(0)
    expect(removed.stdout).toContain('Removed 2 sample records and 2 sample accounts.')
    const session = await visitor.request.get('/api/auth/get-session')
    expect(await session.json()).toBeNull()

    // AND: his password opens nothing any more
    const again = await visitor.request.post('/api/auth/sign-in/email', asTom)
    expect(again.status()).toBe(401)
  } finally {
    await visitor.close()
    await rm(dir, { recursive: true, force: true })
  }
}

// ─── Specs ───────────────────────────────────────────────────────────────────

test.describe('US-CLI-SEEDING-DATA-REMOVE-SAMPLE-RECORDS: Take Out the Sample Records, Keep Mine', () => {
  test(
    'CLI-SEED-SAMPLE-001: should delete for good every record the seed created and none a person added, on both engines',
    { tag: ['@spec', '@domain:cli'] },
    async ({}, testInfo) => {
      test.setTimeout(180_000)
      // GIVEN: a sales book seeded with seven sample records, and one company of hers
      // WHEN: the samples are removed, twice
      // THEN: hers alone is left, the run counts seven, and the second says there is none
      await onBothEngines(testInfo, (ws) => expectOnlySamplesGo(ws))
    }
  )

  test(
    'CLI-SEED-SAMPLE-002: should say how many records go, per table, and how many were changed, and write nothing on a dry run',
    { tag: ['@spec', '@domain:cli'] },
    async ({}, testInfo) => {
      test.setTimeout(180_000)
      // GIVEN: a sales book whose person changed one sample deal
      // WHEN: she asks what a removal would do
      // THEN: it says so in numbers, names the backup, and removes nothing
      await onBothEngines(testInfo, (ws) => expectNumbersFirst(ws))
    }
  )

  test(
    'CLI-SEED-SAMPLE-003: should remove nothing when nobody is there to answer and no --yes was given',
    { tag: ['@spec', '@domain:cli'] },
    async ({}, testInfo) => {
      test.setTimeout(120_000)
      // GIVEN: a seeded sales book, and a script: its input is no terminal
      const ws = await makeWorkspace('sqlite', testInfo)
      try {
        await seedOk(ws)
        // WHEN: the script asks for the removal without a yes
        // THEN: it is refused, told how to answer, and every sample is there
        await expectAnAnswerIsNeeded(ws)
      } finally {
        await teardown(ws)
      }
    }
  )

  test(
    "CLI-SEED-SAMPLE-004: should keep a sample record a person's own record is linked to, with what that one is linked to, on both engines",
    { tag: ['@spec', '@domain:cli'] },
    async ({}, testInfo) => {
      test.setTimeout(180_000)
      // GIVEN: her own deal, with a sample contact of a sample company
      // WHEN: the samples are removed
      // THEN: the contact and the company stay, counted apart, and are hers from then on
      await onBothEngines(testInfo, (ws) => expectLinkedSamplesStay(ws))
    }
  )

  test(
    'CLI-SEED-SAMPLE-005: should leave the records of a seed file marked sample: false, uncounted',
    { tag: ['@spec', '@domain:cli'] },
    async ({}, testInfo) => {
      test.setTimeout(180_000)
      // GIVEN: a seed folder whose VAT rates say `sample: false`
      // WHEN: the samples are removed
      // THEN: the rates are not counted and stay
      await onBothEngines(testInfo, (ws) => expectSettingsStay(ws), SETTINGS)
    }
  )

  test(
    'CLI-SEED-SAMPLE-006: should leave records moved from another tool, and records a replay only updated',
    { tag: ['@spec', '@domain:cli'] },
    async ({}, testInfo) => {
      test.setTimeout(180_000)
      // GIVEN: a company of hers moved from another tool, then updated by a replay of the samples
      // WHEN: the samples are removed
      // THEN: the two the replay created go, and hers stays
      for (const dialect of DIALECTS) await expectOwnDataIsNoSample(dialect, testInfo)
    }
  )

  test(
    "CLI-SEED-SAMPLE-007: should take the samples out of the bin, and count a person's own record there as hers",
    { tag: ['@spec', '@domain:cli'] },
    async ({}, testInfo) => {
      test.setTimeout(180_000)
      // GIVEN: a sample company in the bin, and there too a deal of hers with a sample contact
      // WHEN: the samples are removed
      // THEN: the company is gone from the bin, and her deal still holds its contact
      await onBothEngines(testInfo, (ws) => expectBinIsRead(ws))
    }
  )

  test(
    'CLI-SEED-SAMPLE-008: should take the comments and the files of a removed record along, and leave those of a record that stays',
    { tag: ['@spec', '@domain:cli'] },
    async ({}, testInfo) => {
      test.setTimeout(240_000)
      // GIVEN: a comment on a sample deal, and one on a sample contact her deal is linked to
      // WHEN: the samples are removed
      // THEN: the first goes with its record, the second stays with its own
      await onBothEngines(testInfo, (ws) => expectCommentsFollow(ws), COMMENTS)

      // GIVEN: two sample properties with a photo each, one linked to a visit of hers
      // WHEN: the samples are removed
      // THEN: the photo of the one that went is gone from the store, the other is there
      await onBothEngines(testInfo, (ws) => expectPhotosFollow(ws), PROPERTIES)
    }
  )

  test(
    'CLI-SEED-SAMPLE-009: should leave one entry in the activity log, by the command line, with the number of records per table',
    { tag: ['@spec', '@domain:cli'] },
    async ({ startServerWithSchema, createAuthenticatedAdmin, request }) => {
      test.setTimeout(120_000)
      // GIVEN: a running app with a seeded sales book
      // WHEN: the samples are removed from the command line
      // THEN: the log holds one entry with the number per table, and the list is empty
      await expectOneLogEntry({ startServerWithSchema, createAuthenticatedAdmin, request })
    }
  )

  test(
    'CLI-SEED-SAMPLE-010: should write the same numbers as JSON for a program',
    { tag: ['@spec', '@domain:cli'] },
    async ({}, testInfo) => {
      test.setTimeout(180_000)
      // GIVEN: a sales book with a deal of hers linked to a sample contact
      // WHEN: the removal is planned, then made, with --report
      // THEN: the file holds what goes, what was changed and what stays, in total and per table
      await onBothEngines(testInfo, (ws) => expectReportSaysTheSame(ws))
    }
  )

  test(
    'CLI-SEED-SAMPLE-011: should require --organization in an app serving several organisations, and remove the sample records of that organisation only',
    { tag: ['@spec', '@domain:cli'] },
    async ({ startTenantApp }) => {
      test.setTimeout(240_000)
      // GIVEN: an app serving two organisations, each with sample records
      // WHEN: the removal names neither, then one of them
      // THEN: it is refused, then empties that one and leaves the other whole
      await expectOneOrganisationOnly({ startTenantApp })
    }
  )

  test(
    'CLI-SEED-SAMPLE-012: should refuse the flags of a seeding run beside --remove, naming them',
    { tag: ['@spec', '@domain:cli'] },
    async ({}, testInfo) => {
      test.setTimeout(180_000)
      // GIVEN: a seeded sales book
      const ws = await makeWorkspace('sqlite', testInfo)
      try {
        await seedOk(ws)
        // WHEN: a removal is asked with a flag that says how to seed, or where else
        // THEN: it is refused, naming the flag, and nothing goes
        await expectOtherFlagsRefused(ws)
      } finally {
        await teardown(ws)
      }
    }
  )

  test(
    'CLI-SEED-SAMPLE-013: should sign out and delete the accounts the seed created, with the access given to them, and leave the account that was there',
    { tag: ['@spec', '@domain:cli'] },
    async ({ startServerWithSchema, createAuthenticatedAdmin, browser }) => {
      test.setTimeout(120_000)
      // GIVEN: a running app, and a person of the samples signed in to it
      // WHEN: the samples are removed
      // THEN: his session is over and his password opens nothing
      await expectPeopleSignedOut({ startServerWithSchema, createAuthenticatedAdmin, browser })
    }
  )

  test(
    "CLI-SEED-SAMPLE-014: should keep an account given another email address, and every record of the person's that a removed account wrote or is named in, naming nobody",
    { tag: ['@spec', '@domain:cli'] },
    async ({}, testInfo) => {
      test.setTimeout(240_000)
      // GIVEN: a visit of hers that names a sample person and was written by him, and a sample
      // account that became a colleague's
      // WHEN: the samples are removed
      // THEN: the visit stays and names nobody, counted before the yes, and the colleague stays
      await onHerOwnBook(testInfo, [], (ws) => expectHerPeopleAndRecordsStay(ws))
    }
  )

  test(
    'CLI-SEED-SAMPLE-015: should keep the administrators among the sample accounts while the app has no other, saying how to make one',
    { tag: ['@spec', '@domain:cli'] },
    async ({}, testInfo) => {
      test.setTimeout(240_000)
      // GIVEN: an app whose only administrator came with the samples
      // WHEN: the samples are removed, then again once she has an account of her own
      // THEN: that administrator stays the first time, and goes the second
      await onBothEngines(testInfo, (ws) => expectAnAdministratorIsLeft(ws), TEAM_FILES)
    }
  )

  test(
    'CLI-SEED-SAMPLE-016: should take what a stopped load left as it takes a whole one, the accounts alone included',
    { tag: ['@spec', '@domain:cli'] },
    async ({}, testInfo) => {
      test.setTimeout(240_000)
      // GIVEN: a load of which only the accounts are left
      // WHEN: the samples are removed
      // THEN: they are counted, and go
      await onHerOwnBook(testInfo, [], (ws) => expectAPartGoes(ws))
    }
  )

  test(
    'CLI-SEED-SAMPLE-017: should take only the files attached to a removed record, and leave one that its text merely shows',
    { tag: ['@spec', '@domain:cli'] },
    async ({}, testInfo) => {
      test.setTimeout(240_000)
      // GIVEN: a sample property whose notes show a picture attached to no record
      // WHEN: the samples are removed
      // THEN: its own photo is gone from the store, and the picture is still there
      await onBothEngines(testInfo, (ws) => expectShownPictureStays(ws), PROPERTIES)
    }
  )

  test(
    'CLI-SEED-SAMPLE-018: should leave the sample accounts of an app without sign-in, say so, and take them once sign-in is back',
    { tag: ['@spec', '@domain:cli'] },
    async ({}, testInfo) => {
      test.setTimeout(240_000)
      // GIVEN: an app with sample accounts, whose sign-in was taken out
      // WHEN: the samples are removed, then again once sign-in is back
      // THEN: the accounts are said to stay the first time, and go the second
      await onHerOwnBook(testInfo, [], (ws) => expectAccountsKeptWithoutSignIn(ws), ROUNDS_FILES)
    }
  )

  test(
    'CLI-SEED-SAMPLE-019: should remove a sample that a setting is only joined to, from either side, and keep the one a setting points at',
    { tag: ['@spec', '@domain:cli'] },
    async ({}, testInfo) => {
      test.setTimeout(180_000)
      // GIVEN: sample posts joined to networks and to a theme, both settings, and one that a
      // setting points at
      // WHEN: the samples are removed
      // THEN: all go but the one pointed at, and the settings stay
      await onBothEngines(testInfo, (ws) => expectSettingsHoldNothing(ws), PLANNER_FILES)
    }
  )

  test(
    'CLI-SEED-SAMPLE-REGRESSION: a person tries an app with its samples, adds her own, reads what will go, and removes the samples in one go',
    { tag: ['@regression', '@domain:cli'] },
    async (
      { startServerWithSchema, startTenantApp, createAuthenticatedAdmin, request, browser },
      testInfo
    ) => {
      test.setTimeout(600_000)

      for (const dialect of DIALECTS) {
        const inWorkspace = async (
          check: (ws: Workspace) => Promise<void>,
          files: Readonly<Record<string, string>> = {}
        ): Promise<void> => {
          const ws = await makeWorkspace(dialect, testInfo, files)
          try {
            await seedOk(ws)
            await check(ws)
          } finally {
            await teardown(ws)
          }
        }
        const book = await makeWorkspace(dialect, testInfo)
        try {
          await seedOk(book)

          await test.step(`CLI-SEED-SAMPLE-003: without an answer, nothing goes (${dialect})`, () =>
            expectAnAnswerIsNeeded(book))

          await test.step(`CLI-SEED-SAMPLE-012: a flag of a seeding run is refused, named (${dialect})`, () =>
            expectOtherFlagsRefused(book))

          await test.step(`CLI-SEED-SAMPLE-002: the numbers come first, a changed one counted (${dialect})`, () =>
            expectNumbersFirst(book))

          await test.step(`CLI-SEED-SAMPLE-001: then every sample goes, and nothing of hers (${dialect})`, () =>
            expectOnlySamplesGo(book))
        } finally {
          await teardown(book)
        }

        await test.step(`CLI-SEED-SAMPLE-010: a program reads the same numbers (${dialect})`, () =>
          inWorkspace(expectReportSaysTheSame))

        await test.step(`CLI-SEED-SAMPLE-004: what her deal is linked to stays (${dialect})`, () =>
          inWorkspace(expectLinkedSamplesStay))

        await test.step(`CLI-SEED-SAMPLE-005: the app's own settings stay (${dialect})`, () =>
          inWorkspace(expectSettingsStay, SETTINGS))

        await test.step(`CLI-SEED-SAMPLE-019: a setting holds what it points at, not what it is joined to (${dialect})`, () =>
          inWorkspace(expectSettingsHoldNothing, PLANNER_FILES))

        await test.step(`CLI-SEED-SAMPLE-006: what she moved from another tool stays (${dialect})`, () =>
          expectOwnDataIsNoSample(dialect, testInfo))

        await test.step(`CLI-SEED-SAMPLE-007: the bin is read as the rest (${dialect})`, () =>
          inWorkspace(expectBinIsRead))

        await test.step(`CLI-SEED-SAMPLE-008: comments and files go with their record (${dialect})`, async () => {
          await inWorkspace(expectCommentsFollow, COMMENTS)
          await inWorkspace(expectPhotosFollow, PROPERTIES)
        })

        await test.step(`CLI-SEED-SAMPLE-017: a picture a text merely shows stays (${dialect})`, () =>
          inWorkspace(expectShownPictureStays, PROPERTIES))

        await test.step(`CLI-SEED-SAMPLE-015: the people of the samples go, an administrator last (${dialect})`, () =>
          inWorkspace(expectAnAdministratorIsLeft, TEAM_FILES))
      }

      await test.step('CLI-SEED-SAMPLE-014: no record of hers goes with an account, on both engines', () =>
        onHerOwnBook(testInfo, [], expectHerPeopleAndRecordsStay))

      await test.step('CLI-SEED-SAMPLE-016: what a stopped load left goes too, on both engines', () =>
        onHerOwnBook(testInfo, [], expectAPartGoes))

      await test.step('CLI-SEED-SAMPLE-018: without sign-in the accounts stay, and are found again, on both engines', () =>
        onHerOwnBook(testInfo, [], expectAccountsKeptWithoutSignIn, ROUNDS_FILES))

      await test.step('CLI-SEED-SAMPLE-009: a running app logs one entry, and shows the list empty', () =>
        expectOneLogEntry({ startServerWithSchema, createAuthenticatedAdmin, request }))

      await test.step('CLI-SEED-SAMPLE-013: a person of the samples is signed out of a running app', () =>
        expectPeopleSignedOut({ startServerWithSchema, createAuthenticatedAdmin, browser }))

      await test.step('CLI-SEED-SAMPLE-011: with several organisations, only the named one is emptied', () =>
        expectOneOrganisationOnly({ startTenantApp }))
    }
  )
})
