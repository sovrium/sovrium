/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, expect } from '@playwright/test'
import { captureCliCommand, startCliWithConfigFile } from '@/specs/fixtures/cli'
import { SqliteTestManager } from '@/specs/fixtures/database'
import { getTemplateManager, generateTestDatabaseName } from '@/specs/fixtures/server'

/**
 * E2E Tests for Seeding Data
 *
 * Source: docs/user-stories/as-developer/cli/seeding-data.md
 *
 * What `sovrium seed` WRITES: link resolution, dependency ordering, relative
 * dates, the three modes, and the refusal catalogue. The invocation contract
 * (flags, exit codes, help) lives in specs/cli/commands/seed.spec.ts.
 *
 * Every refusal here asserts BOTH the exit code AND that the database was left
 * untouched. A refusal that exits 1 after writing half a data set is worse than
 * no refusal at all: the operator retries, the second run sees a non-empty
 * table, and `if-empty` skips it forever.
 */

// ─── Fixtures ────────────────────────────────────────────────────────────────

/** An uptime monitor whose checks and settings are kept as json columns. */
const MONITORS_CONFIG = `name: seeding-json-test
tables:
  - id: 1
    name: monitors
    fields:
      - id: 1
        name: name
        type: single-line-text
        required: true
        unique: true
      - id: 2
        name: recent
        type: json
      - id: 3
        name: settings
        type: json
`

const MONITORS_SEED = `records:
  - key: shop
    fields:
      name: shop.example.com
      recent: [true, false, true]
      settings:
        interval: 60
        regions: [eu-west, us-east]
`

/**
 * The JSON type SQLite reads in each json column of the seeded monitor, with
 * one value from inside each: a string holding JSON would read as `text`, and
 * reach into nothing.
 */
const jsonShapes = async (ws: Workspace) =>
  ws.q.rows(
    `SELECT json_type(recent) AS recent, json_type(settings) AS settings,
            json_extract(recent, '$[0]') AS first,
            json_array_length(json_extract(settings, '$.regions')) AS regions
       FROM monitors`
  )

/**
 * One config exercising every relationship shape the seeder must handle:
 * a plain table, a many-to-one link, a many-to-many link, a unique column for
 * `upsert` to merge on, and a table with NO unique column so the ambiguous
 * case can be provoked.
 */
const APP_CONFIG = `name: seeding-data-test
tables:
  - id: 1
    name: companies
    fields:
      - id: 1
        name: name
        type: single-line-text
        required: true
        unique: true
      - id: 2
        name: tier
        type: single-line-text
  - id: 2
    name: tags
    fields:
      - id: 1
        name: label
        type: single-line-text
        required: true
        unique: true
  - id: 3
    name: contacts
    fields:
      - id: 1
        name: name
        type: single-line-text
        required: true
      - id: 2
        name: email
        type: email
        required: true
        unique: true
      - id: 3
        name: company
        type: relationship
        relatedTable: companies
        relationType: many-to-one
      - id: 4
        name: last_contacted
        type: date
  - id: 4
    name: deals
    fields:
      - id: 1
        name: name
        type: single-line-text
        required: true
      - id: 2
        name: company
        type: relationship
        relatedTable: companies
        relationType: many-to-one
      - id: 3
        name: tags
        type: relationship
        relatedTable: tags
        relationType: many-to-many
      - id: 4
        name: close_date
        type: date
`

const SEED_COMPANIES = `records:
  - key: acme
    fields:
      name: Acme Corporation
      tier: Enterprise
  - key: globex
    fields:
      name: Globex Industries
      tier: Growth
`

const SEED_TAGS = `records:
  - key: urgent
    fields:
      label: Urgent
  - key: renewal
    fields:
      label: Renewal
`

/** Deliberately references `companies`, whose file sorts AFTER it alphabetically. */
const SEED_CONTACTS = `mergeOn: [email]
records:
  - key: alice
    fields:
      name: Alice Okonjo
      email: alice@acme.example
      company: '@companies.acme'
      last_contacted: '{{today-14d}}'
  - key: ben
    fields:
      name: Ben Adeyemi
      email: ben@globex.example
      company: '@companies.globex'
      last_contacted: '{{today-3d}}'
`

const SEED_DEALS = `records:
  - key: acme-renewal
    fields:
      name: Acme renewal
      company: '@companies.acme'
      tags: ['@tags.urgent', '@tags.renewal']
      close_date: '{{today+21d}}'
`

/**
 * A config whose fields carry DECLARED limits the database enforces with CHECK
 * constraints: a `single-select`'s option list and a `rating`'s maximum.
 *
 * Both limits are generated into DDL by `sql-check-constraints.ts`, so the
 * database is the only thing that decides a value is unacceptable. These specs
 * assert on what the operator is TOLD when it does.
 */
const VALIDATION_CONFIG = `name: seed-validation-test
tables:
  - id: 1
    name: companies
    fields:
      - id: 1
        name: name
        type: single-line-text
        required: true
      - id: 2
        name: size
        type: single-select
        options:
          - '1-10'
          - '11-50'
          - '51-200'
          - '201-1000'
          - '1000+'
      - id: 3
        name: priority
        type: rating
        max: 3
`

const ALL_SEEDS: Readonly<Record<string, string>> = {
  'companies.yaml': SEED_COMPANIES,
  'tags.yaml': SEED_TAGS,
  'contacts.yaml': SEED_CONTACTS,
  'deals.yaml': SEED_DEALS,
}

/**
 * A migration-shaped config: `campagnes` is a plain table merged on its source
 * code, `programmes` carries a `created-by` field. Both come from another system
 * whose rows already have a creation date — the date the seed must preserve.
 *
 * `auth` is declared because that is what makes a `created-by` column NOT NULL:
 * without it the column is nullable and the authorship gap reads as a silent
 * NULL rather than as the refusal an app with sign-in actually hits.
 */
const IMPORT_CONFIG = `name: seed-import-test
auth:
  strategies:
    - type: emailAndPassword
tables:
  - id: 1
    name: campagnes
    fields:
      - id: 1
        name: code
        type: single-line-text
        required: true
        unique: true
      - id: 2
        name: statut
        type: single-line-text
  - id: 2
    name: programmes
    fields:
      - id: 1
        name: code
        type: single-line-text
        required: true
        unique: true
      - id: 2
        name: nom
        type: single-line-text
      - id: 3
        name: created_by
        type: created-by
`

/** Two campaigns as the source system exported them, creation dates included. */
const SEED_CAMPAGNES = `mergeOn: [code]
records:
  - key: printemps
    fields:
      code: recj4t7RWB2FN5Kd3
      statut: active
      created_at: '2023-03-14T12:00:00Z'
  - key: automne
    fields:
      code: recQ2x7Lp0aZ4nB1c
      statut: active
      created_at: '2023-10-02T12:00:00Z'
`

/**
 * The same file after an edit in the source: the spring campaign was disabled,
 * and its exported `created_at` now differs (a re-export stamped it again). The
 * statut must follow the source; the creation date must not.
 */
const SEED_CAMPAGNES_EDITED = `mergeOn: [code]
records:
  - key: printemps
    fields:
      code: recj4t7RWB2FN5Kd3
      statut: disabled
      created_at: '2026-09-24T12:00:00Z'
  - key: automne
    fields:
      code: recQ2x7Lp0aZ4nB1c
      statut: active
      created_at: '2023-10-02T12:00:00Z'
`

const SEED_PROGRAMMES = `mergeOn: [code]
records:
  - key: reliure-fine
    fields:
      code: RELF
      nom: Reliure Fine
  - key: grand-vitrail
    fields:
      code: GVIT
      nom: Grand Vitrail
`

/**
 * The calendar day a timestamp column holds, as `YYYY-MM-DD`.
 *
 * PostgreSQL hands back a `Date`; SQLite hands back the stored text. Reading the
 * day rather than parsing the text keeps the assertion independent of the
 * machine's time zone — the seeded times are noon UTC, so no zone moves the day.
 */
const calendarDay = (value: unknown): string =>
  value instanceof Date ? value.toISOString().slice(0, 10) : String(value).slice(0, 10)

/** Each campaign's code beside the calendar day its row was created on, by code. */
const createdDays = async (ws: {
  readonly q: { rows: (sql: string) => Promise<readonly Record<string, unknown>[]> }
}): Promise<readonly (readonly string[])[]> =>
  (await ws.q.rows(`SELECT code, created_at FROM campagnes`))
    .map((row) => [String(row.code), calendarDay(row.created_at)])
    .toSorted((a, b) => (String(a[0]) < String(b[0]) ? -1 : 1))

/** Query surface shared by both dialects. */
interface Queryable {
  rows: (sql: string) => Promise<readonly Record<string, unknown>[]>
  close: () => Promise<void>
}

interface Workspace {
  readonly dir: string
  readonly configPath: string
  readonly seedDir: string
  readonly env: Record<string, string>
  readonly q: Queryable
}

const sqliteQueryable = (dbPath: string): Queryable => {
  const manager = new SqliteTestManager(dbPath)
  return {
    rows: async (sql) => (await manager.executeQuery(sql)).rows as Record<string, unknown>[],
    close: async () => undefined,
  }
}

const postgresQueryable = async (databaseUrl: string): Promise<Queryable> => {
  const pg = await import('pg')
  const client = new pg.default.Client({ connectionString: databaseUrl })
  await client.connect()
  return {
    rows: async (sql) => (await client.query(sql)).rows as Record<string, unknown>[],
    close: async () => {
      await client.end()
    },
  }
}

/**
 * Build a workspace on the requested dialect.
 *
 * SQLite is the zero-config default; Postgres is what production self-hosters
 * run. The seed write path reaches raw column encoding, where the two engines
 * differ, so the dialect is a parameter here rather than an assumption.
 */
const makeWorkspace = async (
  seedFiles: Readonly<Record<string, string>>,
  options: {
    readonly config?: string
    readonly dialect?: 'sqlite' | 'postgres'
    readonly testInfo?: { workerIndex: number }
  } = {}
): Promise<Workspace> => {
  const dir = await mkdtemp(join(tmpdir(), 'sovrium-seed-'))
  const configPath = join(dir, 'app.yaml')
  await writeFile(configPath, options.config ?? APP_CONFIG, 'utf-8')

  const seedDir = join(dir, 'seed')
  await mkdir(seedDir, { recursive: true })
  await Promise.all(
    Object.entries(seedFiles).map(([name, body]) => writeFile(join(seedDir, name), body, 'utf-8'))
  )

  const dataDir = join(dir, '.sovrium')
  await mkdir(dataDir, { recursive: true })

  if (options.dialect === 'postgres') {
    const templateManager = await getTemplateManager()
    const databaseUrl = await templateManager.duplicateTemplate(
      generateTestDatabaseName(options.testInfo ?? { workerIndex: 0 })
    )
    return {
      dir,
      configPath,
      seedDir,
      env: { DATABASE_URL: databaseUrl, SOVRIUM_DATA_DIR: dataDir },
      q: await postgresQueryable(databaseUrl),
    }
  }

  const dbPath = join(dataDir, 'database.db')
  return {
    dir,
    configPath,
    seedDir,
    env: { DATABASE_URL: `file:${dbPath}`, SOVRIUM_DATA_DIR: dataDir },
    q: sqliteQueryable(dbPath),
  }
}

const teardown = async (ws: Workspace): Promise<void> => {
  await ws.q.close()
  await rm(ws.dir, { recursive: true, force: true })
}

const seed = (ws: Workspace, args: readonly string[] = []) =>
  captureCliCommand('seed', [ws.configPath, ...args], { env: ws.env })

/**
 * Row count, treating a table that does not exist as zero rows.
 *
 * The tolerance is deliberate and load-bearing for the refusal specs. A
 * refusal raised while validating seed files — before any migration runs — is
 * a legitimate and arguably better implementation, and it leaves no table at
 * all. Letting the query throw would fail a correct implementation for the
 * wrong reason; "no table" and "empty table" are both "nothing was written",
 * which is the property under test.
 *
 * Both dialects are covered: SQLite says "no such table", PostgreSQL says
 * "does not exist".
 */
const count = async (ws: Workspace, table: string): Promise<number> => {
  try {
    const rows = await ws.q.rows(`SELECT COUNT(*) AS n FROM ${table}`)
    return Number(rows[0]?.n ?? 0)
  } catch (error) {
    const message = String(error)
    if (message.includes('no such table') || message.includes('does not exist')) return 0
    throw error
  }
}

/** `YYYY-MM-DD` in UTC, `offsetDays` from now — the expectation side of a token. */
const utcDate = (offsetDays: number): string =>
  new Date(Date.now() + offsetDays * 86_400_000).toISOString().slice(0, 10)

// ─── Fixtures: self-links, accounts, authorship, a pinned today ──────────────

/**
 * A config for the self-link, account and authorship specs.
 *
 * `auth` is on because a `user` field and signing in both need it. `employees`
 * links to itself through `manager`; `projects` carries a `user` owner, both
 * authorship columns — named `created_by` / `updated_by`, the column names the
 * write path stamps — and a date for the pinned-today spec.
 */
const PEOPLE_CONFIG = `name: seed-people-test
auth:
  strategies:
    - type: emailAndPassword
tables:
  - id: 1
    name: employees
    fields:
      - id: 1
        name: name
        type: single-line-text
        required: true
      - id: 2
        name: email
        type: email
        required: true
        unique: true
      - id: 3
        name: manager
        type: relationship
        relatedTable: employees
        relationType: many-to-one
  - id: 2
    name: projects
    fields:
      - id: 1
        name: name
        type: single-line-text
        required: true
        unique: true
      - id: 2
        name: owner
        type: user
      - id: 3
        name: created_by
        type: created-by
      - id: 4
        name: updated_by
        type: updated-by
      - id: 5
        name: due
        type: date
`

/**
 * An org chart with a forward self-link: `ahmed` names `ines` as manager
 * BEFORE `ines` is defined, so a single top-to-bottom pass cannot resolve it.
 * `lea` names `ahmed`, a row defined earlier, and `ines` names nobody.
 */
const SEED_EMPLOYEES = `records:
  - key: ahmed
    fields:
      name: Ahmed Benali
      email: ahmed@northwind.example
      manager: '@employees.ines'
  - key: ines
    fields:
      name: Inès Moreau
      email: ines@northwind.example
  - key: lea
    fields:
      name: Léa Fontaine
      email: lea@northwind.example
      manager: '@employees.ahmed'
`

/** Two sign-in accounts: one with a file password, one taking `SOVRIUM_SEED_PASSWORD`. */
const SEED_USERS = `users:
  - email: ines@northwind.example
    name: Inès Moreau
    role: admin
    password: 'Correct-Horse-Battery-42'
  - email: ahmed@northwind.example
    name: Ahmed Benali
    role: member
`

const INES_PASSWORD = 'Correct-Horse-Battery-42'
const SEED_PASSWORD = 'Seeded-Demo-Password-2026'

/** Projects owned by the two seeded accounts. */
const SEED_OWNED_PROJECTS = `records:
  - key: atlas
    fields:
      name: Atlas migration
      owner: '@user:ines@northwind.example'
  - key: beacon
    fields:
      name: Beacon onboarding
      owner: '@user:ahmed@northwind.example'
`

/** Projects that name no owner — authorship comes from the run alone. */
const SEED_PLAIN_PROJECTS = `records:
  - key: atlas
    fields:
      name: Atlas migration
  - key: beacon
    fields:
      name: Beacon onboarding
`

const AUTH_ENV: Readonly<Record<string, string>> = {
  AUTH_SECRET: 'seed-spec-auth-secret-at-least-16-chars',
}

/** `seed` with the auth secret and any extra variables layered on the workspace env. */
const seedWithEnv = (
  ws: Workspace,
  args: readonly string[],
  env: Readonly<Record<string, string>> = {}
) =>
  captureCliCommand('seed', [ws.configPath, ...args], { env: { ...ws.env, ...AUTH_ENV, ...env } })

/** Create a sign-in account the way an operator bootstraps one: `sovrium admin create`. */
const createAccount = (ws: Workspace, email: string, password: string) =>
  captureCliCommand('admin', ['create', email, ws.configPath, '--password', password], {
    env: { ...ws.env, ...AUTH_ENV },
  })

/** The auth user id behind an email (SQLite physical name `auth_user`). */
const accountId = async (ws: Workspace, email: string): Promise<unknown> =>
  (await ws.q.rows(`SELECT id FROM auth_user WHERE email = '${email}'`))[0]?.id

/** Each employee beside the name of the manager its self-link points at. */
const orgChart = (ws: Workspace) =>
  ws.q.rows(
    `SELECT e.name AS name, m.name AS manager FROM employees e
       LEFT JOIN employees m ON m.id = e.manager
      ORDER BY e.name`
  )

const EXPECTED_ORG_CHART = [
  { name: 'Ahmed Benali', manager: 'Inès Moreau' },
  { name: 'Inès Moreau', manager: null },
  { name: 'Léa Fontaine', manager: 'Ahmed Benali' },
]

// ─── Fixtures: file lists and a time of day ──────────────────────────────────

/**
 * A photographed event: `photos` holds several files, `starts_at` is a moment
 * of a day.
 */
/**
 * A leave register whose return date and sign-off moment are optional. An export
 * from a spreadsheet writes an unknown date as an empty cell, which the YAML
 * carries as `''`.
 */
const LEAVE_CONFIG = `name: seed-leave-test
tables:
  - id: 1
    name: leave_requests
    fields:
      - { id: 1, name: employee, type: single-line-text, required: true }
      - { id: 2, name: starts_on, type: date }
      - { id: 3, name: returns_on, type: date }
      - { id: 4, name: approved_at, type: datetime }
`

const LEAVE_SEED = `records:
  - key: nadia
    fields:
      employee: Nadia Ferreira
      starts_on: '2026-10-12'
      returns_on: ''
      approved_at: ''
  - key: tomas
    fields:
      employee: Tomas Lindqvist
      starts_on: '2026-10-19'
      returns_on: '2026-10-23'
      approved_at: '2026-10-01T09:30:00Z'
`

const EVENTS_CONFIG = `name: seed-events-test
tables:
  - id: 1
    name: events
    fields:
      - id: 1
        name: name
        type: single-line-text
        required: true
        unique: true
      - id: 2
        name: photos
        type: multiple-attachments
      - id: 3
        name: starts_at
        type: datetime
`

/** The smallest valid PNG, written under two names. */
const ONE_PIXEL_PNG = Buffer.from(
  '89504e470d0a1a0a0000000d4948445200000001000000010806000000' +
    '1f15c4890000000d49444154789c62000100000500010d0a2db40000000049454e44ae426082',
  'hex'
)

/** The Design Review Jam event, its photos written as the given YAML list. */
const jamPhotosSeed = (refs: string): string =>
  `records:\n  - key: jam\n    fields:\n      name: Design Review Jam\n      photos: ${refs}\n`

/** Write `names` into the workspace's `seed/assets/`. */
/**
 * A publication whose covers live in a public bucket of their own (CLI-SEED-024).
 * The file a seed uploads must land where the field says, or the app reads it
 * back from a bucket that does not hold it.
 */
const COVERS_CONFIG = `name: field-notes
auth:
  strategies:
    - type: emailAndPassword
buckets:
  - name: covers
    public: true
tables:
  - id: 1
    name: posts
    permissions:
      read: all
    fields:
      - id: 1
        name: title
        type: single-line-text
        required: true
      - id: 2
        name: slug
        type: single-line-text
        required: true
      - id: 3
        name: cover
        type: single-attachment
        bucket: covers
`

const COVER_SEED = `records:
  - key: config
    fields:
      title: Your app is a config file, and that changes the argument
      slug: your-app-is-a-config-file
      cover: '@asset:cover-config-file.png'
`

const writeAssets = async (ws: Workspace, names: readonly string[]): Promise<void> => {
  const assetsDir = join(ws.seedDir, 'assets')
  await mkdir(assetsDir, { recursive: true })
  await Promise.all(names.map((name) => writeFile(join(assetsDir, name), ONE_PIXEL_PNG)))
}

/** The storage keys a `multiple-attachments` cell holds, whatever its JSON shape. */
const attachmentKeys = (cell: unknown): readonly string[] => {
  const parsed: unknown = typeof cell === 'string' ? JSON.parse(cell) : cell
  if (!Array.isArray(parsed)) return []
  return parsed.map((entry: unknown) => {
    if (typeof entry === 'string') return entry
    if (typeof entry === 'object' && entry !== null) {
      const { key, url } = entry as { key?: unknown; url?: unknown }
      return String(key ?? url)
    }
    return String(entry)
  })
}

// ─── Specs ───────────────────────────────────────────────────────────────────

test.describe('US-CLI-SEEDING-DATA: Load Relational Sample Data From Files', () => {
  test(
    'CLI-SEED-001: a table with no links seeds its rows with the declared values',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(90_000)
      // GIVEN: a single seed file with two rows
      const ws = await makeWorkspace({ 'companies.yaml': SEED_COMPANIES })
      try {
        // WHEN: seed runs restricted to that table
        const { exitCode } = await seed(ws, ['--table', 'companies'])

        // THEN: both rows exist with the values from the file — not merely a
        // row count, which a seeder writing two empty rows would also satisfy
        expect(exitCode).toBe(0)
        const rows = await ws.q.rows(`SELECT name, tier FROM companies ORDER BY name`)
        expect(rows).toEqual([
          { name: 'Acme Corporation', tier: 'Enterprise' },
          { name: 'Globex Industries', tier: 'Growth' },
        ])
      } finally {
        await teardown(ws)
      }
    }
  )

  test(
    "CLI-SEED-002: a @table.key reference resolves to the linked row's real id",
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(90_000)
      // GIVEN: contacts referencing companies by natural key
      const ws = await makeWorkspace(ALL_SEEDS)
      try {
        // WHEN: seed runs
        expect((await seed(ws)).exitCode).toBe(0)

        // THEN: the foreign key holds the id of the row named by the key, and
        // the join resolves to the right company. Asserting "company IS NOT
        // NULL" would pass even if every contact pointed at the same row.
        const rows = await ws.q.rows(
          `SELECT c.name AS contact, co.name AS company
             FROM contacts c JOIN companies co ON co.id = c.company
            ORDER BY c.name`
        )
        expect(rows).toEqual([
          { contact: 'Alice Okonjo', company: 'Acme Corporation' },
          { contact: 'Ben Adeyemi', company: 'Globex Industries' },
        ])
      } finally {
        await teardown(ws)
      }
    }
  )

  test(
    'CLI-SEED-003: tables are written parent-first regardless of file order',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(90_000)
      // GIVEN: `contacts.yaml` sorts BEFORE `companies.yaml` alphabetically and
      // depends on it. A seeder that walked the directory in name order would
      // insert contacts first and fail — or, worse, null the link and succeed.
      const ws = await makeWorkspace(ALL_SEEDS)
      try {
        // WHEN: seed runs with no ordering hint from the operator
        expect((await seed(ws)).exitCode).toBe(0)

        // THEN: every contact carries a resolved link
        const orphans = await ws.q.rows(`SELECT id FROM contacts WHERE company IS NULL`)
        expect(orphans).toEqual([])
      } finally {
        await teardown(ws)
      }
    }
  )

  test(
    'CLI-SEED-004: a many-to-many reference list writes junction rows',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(90_000)
      // GIVEN: a deal tagged with two tags by key
      const ws = await makeWorkspace(ALL_SEEDS)
      try {
        // WHEN: seed runs
        expect((await seed(ws)).exitCode).toBe(0)

        // THEN: the junction table holds one row per tag, pointing at the real
        // tag rows. `batchCreateProgram` does not split many-to-many fields —
        // only `createRecordProgram` does — so a seeder wired to the batch
        // program produces a green run and zero junction rows.
        const rows = await ws.q.rows(
          `SELECT t.label FROM deals_tags dt
             JOIN tags t ON t.id = dt.tag_id
             JOIN deals d ON d.id = dt.deal_id
            WHERE d.name = 'Acme renewal'
            ORDER BY t.label`
        )
        expect(rows).toEqual([{ label: 'Renewal' }, { label: 'Urgent' }])
      } finally {
        await teardown(ws)
      }
    }
  )

  test(
    'CLI-SEED-005: {{today+Nd}} renders a real date relative to the run',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(90_000)
      // GIVEN: a deal whose close date is 21 days out and contacts at -14/-3
      const ws = await makeWorkspace(ALL_SEEDS)
      try {
        // WHEN: seed runs
        expect((await seed(ws)).exitCode).toBe(0)

        // THEN: the stored values are real dates at the right offsets — not the
        // literal token text, which is the failure that renders braces on a
        // live demo page
        const deal = await ws.q.rows(`SELECT close_date FROM deals WHERE name = 'Acme renewal'`)
        expect(String(deal[0]?.close_date)).toContain(utcDate(21))

        const contact = await ws.q.rows(
          `SELECT last_contacted FROM contacts WHERE name = 'Alice Okonjo'`
        )
        expect(String(contact[0]?.last_contacted)).toContain(utcDate(-14))
      } finally {
        await teardown(ws)
      }
    }
  )

  test(
    'CLI-SEED-006: every row in one run shares one anchor instant',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(90_000)
      // GIVEN: two tables whose seed files each carry a bare {{today}} token
      const ws = await makeWorkspace({
        'companies.yaml': SEED_COMPANIES,
        'contacts.yaml': `records:
  - key: alice
    fields:
      name: Alice Okonjo
      email: alice@acme.example
      company: '@companies.acme'
      last_contacted: '{{today}}'
  - key: ben
    fields:
      name: Ben Adeyemi
      email: ben@globex.example
      company: '@companies.globex'
      last_contacted: '{{today}}'
`,
      })
      try {
        // WHEN: seed runs
        expect((await seed(ws)).exitCode).toBe(0)

        // THEN: both rows agree. Reading the clock per row would let two rows
        // straddle midnight and disagree by a day — a defect that reproduces
        // for about one second out of every 86,400.
        const rows = await ws.q.rows(`SELECT DISTINCT last_contacted FROM contacts`)
        expect(rows).toHaveLength(1)
      } finally {
        await teardown(ws)
      }
    }
  )

  test(
    'CLI-SEED-007: if-empty skips a table that already has rows, leaving them untouched',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(120_000)
      // GIVEN: a seeded database whose data has since been edited
      const ws = await makeWorkspace(ALL_SEEDS)
      try {
        expect((await seed(ws)).exitCode).toBe(0)
        await ws.q.rows(`UPDATE companies SET tier = 'EDITED' WHERE name = 'Acme Corporation'`)

        // WHEN: the default mode runs again
        const { stdout, exitCode } = await seed(ws)

        // THEN: it exits 0, reports the skip, and the edit survives. The value
        // check is the real assertion — a re-seed that overwrote the row would
        // still leave the row COUNT unchanged.
        expect(exitCode).toBe(0)
        expect(stdout.toLowerCase()).toContain('skip')
        const rows = await ws.q.rows(`SELECT tier FROM companies WHERE name = 'Acme Corporation'`)
        expect(rows[0]?.tier).toBe('EDITED')
        expect(await count(ws, 'companies')).toBe(2)
      } finally {
        await teardown(ws)
      }
    }
  )

  test(
    'CLI-SEED-008: if-empty treats a table holding only soft-deleted rows as non-empty',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(120_000)
      // GIVEN: a seeded table whose rows have all been soft-deleted
      const ws = await makeWorkspace({ 'companies.yaml': SEED_COMPANIES })
      try {
        expect((await seed(ws, ['--table', 'companies'])).exitCode).toBe(0)
        await ws.q.rows(`UPDATE companies SET deleted_at = '2026-01-01T00:00:00.000Z'`)

        // WHEN: if-empty runs again
        expect((await seed(ws, ['--table', 'companies'])).exitCode).toBe(0)

        // THEN: nothing was added. Counting only live rows would see zero, re-seed
        // alongside the deleted ones, and the duplicates appear the moment
        // anybody restores a record.
        expect(await count(ws, 'companies')).toBe(2)
      } finally {
        await teardown(ws)
      }
    }
  )

  test(
    'CLI-SEED-009: upsert run twice produces the same row count',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(120_000)
      // GIVEN: contacts declaring `mergeOn: [email]`
      const ws = await makeWorkspace({
        'companies.yaml': SEED_COMPANIES,
        'contacts.yaml': SEED_CONTACTS,
      })
      try {
        // WHEN: upsert runs twice
        expect((await seed(ws, ['--mode', 'upsert'])).exitCode).toBe(0)
        const afterFirst = await count(ws, 'contacts')
        expect((await seed(ws, ['--mode', 'upsert'])).exitCode).toBe(0)

        // THEN: the second run created nothing. This is the property the nightly
        // reset depends on; without it every run doubles the data set.
        expect(afterFirst).toBe(2)
        expect(await count(ws, 'contacts')).toBe(2)
      } finally {
        await teardown(ws)
      }
    }
  )

  test(
    'CLI-SEED-010: upsert updates a changed field on an existing row rather than inserting',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(120_000)
      // GIVEN: a seeded contact whose name has since drifted in the database
      const ws = await makeWorkspace({
        'companies.yaml': SEED_COMPANIES,
        'contacts.yaml': SEED_CONTACTS,
      })
      try {
        expect((await seed(ws, ['--mode', 'upsert'])).exitCode).toBe(0)
        await ws.q.rows(`UPDATE contacts SET name = 'STALE' WHERE email = 'alice@acme.example'`)

        // WHEN: upsert replays the same file
        expect((await seed(ws, ['--mode', 'upsert'])).exitCode).toBe(0)

        // THEN: the row was MATCHED and corrected, not duplicated. Asserting the
        // count alone cannot distinguish an update from a no-op.
        const rows = await ws.q.rows(`SELECT name FROM contacts WHERE email = 'alice@acme.example'`)
        expect(rows).toEqual([{ name: 'Alice Okonjo' }])
      } finally {
        await teardown(ws)
      }
    }
  )

  test(
    'CLI-SEED-011: replace removes pre-existing rows before inserting',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(120_000)
      // GIVEN: a seeded table carrying an extra row a visitor created
      const ws = await makeWorkspace({ 'companies.yaml': SEED_COMPANIES })
      try {
        expect((await seed(ws, ['--table', 'companies'])).exitCode).toBe(0)
        await ws.q.rows(`INSERT INTO companies (name, tier) VALUES ('Visitor Co', 'Free')`)
        expect(await count(ws, 'companies')).toBe(3)

        // WHEN: replace runs — what the nightly demo reset does
        expect((await seed(ws, ['--table', 'companies', '--mode', 'replace'])).exitCode).toBe(0)

        // THEN: the table holds exactly the seed data and nothing else
        const rows = await ws.q.rows(`SELECT name FROM companies ORDER BY name`)
        expect(rows).toEqual([{ name: 'Acme Corporation' }, { name: 'Globex Industries' }])
      } finally {
        await teardown(ws)
      }
    }
  )

  test(
    'CLI-SEED-012: replace removes soft-deleted rows too',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(120_000)
      // GIVEN: a table containing a soft-deleted visitor row
      const ws = await makeWorkspace({ 'companies.yaml': SEED_COMPANIES })
      try {
        expect((await seed(ws, ['--table', 'companies'])).exitCode).toBe(0)
        await ws.q.rows(
          `INSERT INTO companies (name, tier, deleted_at)
           VALUES ('Ghost Co', 'Free', '2026-01-01T00:00:00.000Z')`
        )

        // WHEN: replace runs
        expect((await seed(ws, ['--table', 'companies', '--mode', 'replace'])).exitCode).toBe(0)

        // THEN: the ghost is gone. A soft delete would leave it recoverable, and
        // a demo visitor restoring records would surface another visitor's data.
        expect(await count(ws, 'companies')).toBe(2)
      } finally {
        await teardown(ws)
      }
    }
  )

  test(
    'CLI-SEED-013: an unresolvable @table.key exits 1, naming the file, row and available keys',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(90_000)
      // GIVEN: a contact pointing at a company key that does not exist
      const ws = await makeWorkspace({
        'companies.yaml': SEED_COMPANIES,
        'contacts.yaml': `records:
  - key: alice
    fields:
      name: Alice Okonjo
      email: alice@acme.example
      company: '@companies.initech'
`,
      })
      try {
        // WHEN: seed runs
        const { stderr, exitCode } = await seed(ws)

        // THEN: it refuses, naming the row and what WAS available
        expect(exitCode).toBe(1)
        expect(stderr).toContain('contacts')
        expect(stderr).toContain('initech')
        expect(stderr).toContain('acme')

        // AND: nothing was written — not even the companies it could resolve.
        // A partial write here means the retry sees a non-empty table and
        // `if-empty` skips it forever.
        expect(await count(ws, 'companies')).toBe(0)
        expect(await count(ws, 'contacts')).toBe(0)
      } finally {
        await teardown(ws)
      }
    }
  )

  test(
    'CLI-SEED-014: a field the table does not declare exits 1 and lists the fields',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(90_000)
      // GIVEN: a seed row using a field name the config never declares
      const ws = await makeWorkspace({
        'companies.yaml': `records:
  - key: acme
    fields:
      name: Acme Corporation
      revenue: 4200000
`,
      })
      try {
        // WHEN: seed runs
        const { stderr, exitCode } = await seed(ws, ['--table', 'companies'])

        // THEN: the message names the seed file's field and the table's real
        // ones. Letting it reach the driver instead reports "column does not
        // exist", which names a column rather than the file that wrote it.
        expect(exitCode).toBe(1)
        expect(stderr).toContain('revenue')
        expect(stderr).toContain('tier')
        expect(await count(ws, 'companies')).toBe(0)
      } finally {
        await teardown(ws)
      }
    }
  )

  test(
    'CLI-SEED-015: a seed file for a table the config lacks exits 1 and lists the tables',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(90_000)
      // GIVEN: a stray seed file left behind after a table was renamed
      const ws = await makeWorkspace({
        'companies.yaml': SEED_COMPANIES,
        'invoices.yaml': `records:
  - key: inv-1
    fields:
      total: 100
`,
      })
      try {
        // WHEN: seed runs
        const { stderr, exitCode } = await seed(ws)

        // THEN: it refuses. Skipping the unknown file and exiting 0 is how a
        // renamed table silently stops being seeded.
        expect(exitCode).toBe(1)
        expect(stderr).toContain('invoices')
        expect(stderr).toContain('companies')
      } finally {
        await teardown(ws)
      }
    }
  )

  test(
    'CLI-SEED-016: a dependency cycle exits 1 and names the cycle',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(90_000)
      // GIVEN: two tables each holding a many-to-one link to the other
      const cyclicConfig = `name: cyclic-app
tables:
  - id: 1
    name: orders
    fields:
      - id: 1
        name: reference
        type: single-line-text
        required: true
      - id: 2
        name: invoice
        type: relationship
        relatedTable: invoices
        relationType: many-to-one
  - id: 2
    name: invoices
    fields:
      - id: 1
        name: reference
        type: single-line-text
        required: true
      - id: 2
        name: source_order
        type: relationship
        relatedTable: orders
        relationType: many-to-one
`
      const ws = await makeWorkspace(
        {
          'orders.yaml': `records:
  - key: o1
    fields:
      reference: ORD-1
      invoice: '@invoices.i1'
`,
          'invoices.yaml': `records:
  - key: i1
    fields:
      reference: INV-1
      source_order: '@orders.o1'
`,
        },
        { config: cyclicConfig }
      )
      try {
        // WHEN: seed runs
        const { stderr, exitCode } = await seed(ws)

        // THEN: it names both tables in the cycle. Picking an arbitrary order
        // would insert one side with a null link and exit 0 — the demo then
        // shows a broken relationship and nothing reported a problem.
        expect(exitCode).toBe(1)
        expect(stderr).toContain('orders')
        expect(stderr).toContain('invoices')
        expect(await count(ws, 'orders')).toBe(0)
      } finally {
        await teardown(ws)
      }
    }
  )

  test(
    'CLI-SEED-017: a duplicate key within one file exits 1 and names the key',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(90_000)
      // GIVEN: two rows competing for the same natural key
      const ws = await makeWorkspace({
        'companies.yaml': `records:
  - key: acme
    fields:
      name: Acme Corporation
  - key: acme
    fields:
      name: Acme Holdings
`,
      })
      try {
        // WHEN: seed runs
        const { stderr, exitCode } = await seed(ws, ['--table', 'companies'])

        // THEN: it refuses and names the key. Last-one-wins would make every
        // `@companies.acme` elsewhere a coin flip between two different rows.
        expect(exitCode).toBe(1)
        expect(stderr).toContain('acme')
        expect(await count(ws, 'companies')).toBe(0)
      } finally {
        await teardown(ws)
      }
    }
  )

  test(
    'CLI-SEED-018: an unparseable seed file exits 1 and names the file',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(90_000)
      // GIVEN: a seed file with broken YAML indentation
      const ws = await makeWorkspace({
        'companies.yaml': `records:
  - key: acme
   fields:
        name: Acme Corporation
      tier: Enterprise
`,
      })
      try {
        // WHEN: seed runs
        const { stderr, exitCode } = await seed(ws, ['--table', 'companies'])

        // THEN: the message names the file, so the operator does not have to
        // bisect a directory to find which one failed to parse
        expect(exitCode).toBe(1)
        expect(stderr).toContain('companies.yaml')
      } finally {
        await teardown(ws)
      }
    }
  )

  test(
    'CLI-SEED-019: upsert with no mergeOn and no single unique field exits 1',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(90_000)
      // GIVEN: `deals` declares no unique field, and its seed file no mergeOn
      const ws = await makeWorkspace({
        'companies.yaml': SEED_COMPANIES,
        'tags.yaml': SEED_TAGS,
        'deals.yaml': SEED_DEALS,
      })
      try {
        // WHEN: upsert runs
        const { stderr, exitCode } = await seed(ws, ['--table', 'deals', '--mode', 'upsert'])

        // THEN: it refuses and names the table and the missing declaration.
        // Degrading to create would duplicate the whole data set on run two;
        // guessing a merge column would overwrite unrelated rows.
        expect(exitCode).toBe(1)
        expect(stderr).toContain('deals')
        expect(stderr).toContain('mergeOn')
      } finally {
        await teardown(ws)
      }
    }
  )

  test(
    'CLI-SEED-020: a malformed {{...}} token exits 1 rather than storing braces',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(90_000)
      // GIVEN: an offset with no unit — the likeliest real typo
      const ws = await makeWorkspace({
        'companies.yaml': SEED_COMPANIES,
        'contacts.yaml': `records:
  - key: alice
    fields:
      name: Alice Okonjo
      email: alice@acme.example
      company: '@companies.acme'
      last_contacted: '{{today+7}}'
`,
      })
      try {
        // WHEN: seed runs
        const { stderr, exitCode } = await seed(ws)

        // THEN: it refuses, naming the token. Passing it through renders literal
        // braces on a live demo page with a green exit code.
        expect(exitCode).toBe(1)
        expect(stderr).toContain('{{today+7}}')
        expect(await count(ws, 'contacts')).toBe(0)
      } finally {
        await teardown(ws)
      }
    }
  )

  test(
    'CLI-SEED-021: --dry-run reports counts and leaves every table empty',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(90_000)
      // GIVEN: a full four-table data set
      const ws = await makeWorkspace(ALL_SEEDS)
      try {
        // WHEN: seed runs with --dry-run
        const { stdout, exitCode } = await seed(ws, ['--dry-run'])

        // THEN: it reports every table it would touch
        expect(exitCode).toBe(0)
        expect(stdout).toContain('companies')
        expect(stdout).toContain('deals')

        // AND: writes nothing anywhere, including the junction table — the
        // easiest place for a dry run to leak, because links are written on a
        // separate pass from the rows that own them
        expect(await count(ws, 'companies')).toBe(0)
        expect(await count(ws, 'contacts')).toBe(0)
        expect(await count(ws, 'deals')).toBe(0)
        expect(await count(ws, 'deals_tags')).toBe(0)
      } finally {
        await teardown(ws)
      }
    }
  )

  test(
    'CLI-SEED-022: seeding works identically on PostgreSQL and SQLite',
    { tag: ['@spec', '@domain:cli'] },
    async ({}, testInfo) => {
      test.setTimeout(180_000)
      // GIVEN: the same data set on each dialect. PostgreSQL is what production
      // self-hosters run; SQLite is the zero-config default. The seed write path
      // reaches raw column encoding, where the two engines differ.
      const pg = await makeWorkspace(ALL_SEEDS, { dialect: 'postgres', testInfo })
      const sqlite = await makeWorkspace(ALL_SEEDS)
      try {
        // WHEN: seed runs against each
        expect((await seed(pg)).exitCode).toBe(0)
        expect((await seed(sqlite)).exitCode).toBe(0)

        // THEN: the observable result is the same — row counts, resolved links,
        // and junction rows
        for (const ws of [pg, sqlite]) {
          expect(await count(ws, 'companies')).toBe(2)
          expect(await count(ws, 'contacts')).toBe(2)
          expect(await count(ws, 'deals')).toBe(1)
          expect(await count(ws, 'deals_tags')).toBe(2)

          const linked = await ws.q.rows(
            `SELECT co.name AS company FROM contacts c
               JOIN companies co ON co.id = c.company
              WHERE c.name = 'Alice Okonjo'`
          )
          expect(linked).toEqual([{ company: 'Acme Corporation' }])
        }
      } finally {
        await teardown(pg)
        await teardown(sqlite)
      }
    }
  )

  test(
    'CLI-SEED-023: @asset:<file> uploads from seed/assets/ and stores the storage key',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(90_000)
      // GIVEN: a config with an attachment field and a real binary in
      // seed/assets/ (a 1x1 PNG — the smallest valid one)
      const attachmentConfig = `name: seed-attachment-test
tables:
  - id: 1
    name: companies
    fields:
      - id: 1
        name: name
        type: single-line-text
        required: true
      - id: 2
        name: logo
        type: single-attachment
`
      const ws = await makeWorkspace(
        {
          'companies.yaml': `records:
  - key: acme
    fields:
      name: Acme Corporation
      logo: '@asset:logo.png'
`,
        },
        { config: attachmentConfig }
      )
      const assetsDir = join(ws.seedDir, 'assets')
      await mkdir(assetsDir, { recursive: true })
      await writeFile(
        join(assetsDir, 'logo.png'),
        Buffer.from(
          '89504e470d0a1a0a0000000d4948445200000001000000010806000000' +
            '1f15c4890000000d49444154789c62000100000500010d0a2db40000000049454e44ae426082',
          'hex'
        )
      )
      try {
        // WHEN: seed runs
        const { exitCode } = await seed(ws, ['--table', 'companies'])

        // THEN: the column holds a storage KEY, not a filename and not a URL.
        // A `single-attachment` column stores the bare key; storing the source
        // filename produces a row that renders a broken image forever.
        expect(exitCode).toBe(0)
        const rows = await ws.q.rows(`SELECT logo FROM companies WHERE name = 'Acme Corporation'`)
        const logo = String(rows[0]?.logo)
        expect(logo).not.toBe('logo.png')
        expect(logo).not.toContain('@asset:')
        expect(logo).not.toContain('http')
        expect(logo).toMatch(/logo\.png$/)
      } finally {
        await teardown(ws)
      }
    }
  )

  test(
    'CLI-SEED-024: an attachment field declaring a bucket seeds its file into that bucket, served to a reader with no session when the bucket is public',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(120_000)
      // GIVEN: a publication whose covers live in a public `covers` bucket, and
      // one essay whose cover is a file in seed/assets/
      const ws = await makeWorkspace({ 'posts.yaml': COVER_SEED }, { config: COVERS_CONFIG })
      await writeAssets(ws, ['cover-config-file.png'])
      try {
        // WHEN: seed runs
        const { stderr, exitCode } = await seed(ws, ['--table', 'posts'])

        // THEN: it succeeds, and the column holds the stored file's key
        expect(stderr).not.toContain('targets bucket')
        expect(exitCode).toBe(0)
        const key = String(
          (await ws.q.rows(`SELECT cover FROM posts WHERE slug = 'your-app-is-a-config-file'`))[0]
            ?.cover
        )
        expect(key).toMatch(/cover-config-file\.png$/)

        // AND: the app served from that database hands the file to a reader
        // with no session, from the bucket the field declares
        const server = await startCliWithConfigFile(ws.configPath, {
          port: 0,
          dataDir: ws.env.SOVRIUM_DATA_DIR,
          env: { ...ws.env, ...AUTH_ENV },
        })
        try {
          const file = await fetch(`${server.url}/api/buckets/covers/files/${key}`)
          expect(file.status).toBe(200)
          expect(file.headers.get('content-type') ?? '').toContain('image/png')

          // AND (control): it is not in the built-in bucket instead
          expect((await fetch(`${server.url}/api/buckets/system/files/${key}`)).status).toBe(404)
        } finally {
          await server.cleanup()
        }
      } finally {
        await teardown(ws)
      }
    }
  )

  test(
    "CLI-SEED-025: upsert on a table with many-to-many seed data writes each row's links, replacing the links it had",
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(90_000)
      // GIVEN: deals carrying many-to-many tags, merged on their name
      const ws = await makeWorkspace({
        'companies.yaml': SEED_COMPANIES,
        'tags.yaml': SEED_TAGS,
        'deals.yaml': `mergeOn: [name]
${SEED_DEALS}`,
      })
      const dealTags = async () =>
        ws.q.rows(
          `SELECT t.label FROM deals_tags dt
             JOIN tags t ON t.id = dt.tag_id
             JOIN deals d ON d.id = dt.deal_id
            WHERE d.name = 'Acme renewal'
            ORDER BY t.label`
        )
      try {
        // WHEN: upsert runs
        const first = await seed(ws, ['--mode', 'upsert'])

        // THEN: the deal is written with both of its tags
        expect(first.exitCode, first.stderr).toBe(0)
        expect(await dealTags()).toEqual([{ label: 'Renewal' }, { label: 'Urgent' }])

        // WHEN: the seed file drops one tag, and upsert runs again
        await writeFile(
          join(ws.seedDir, 'deals.yaml'),
          `mergeOn: [name]
${SEED_DEALS.replace("['@tags.urgent', '@tags.renewal']", "['@tags.renewal']")}`,
          'utf-8'
        )
        const second = await seed(ws, ['--mode', 'upsert'])

        // THEN: the deal's links are exactly the seed's: the dropped tag is unlinked, the tag row itself kept
        expect(second.exitCode, second.stderr).toBe(0)
        expect(await dealTags()).toEqual([{ label: 'Renewal' }])
        expect(await ws.q.rows(`SELECT label FROM tags ORDER BY label`)).toEqual([
          { label: 'Renewal' },
          { label: 'Urgent' },
        ])

        // AND: a third run with the same file changes no link
        const third = await seed(ws, ['--mode', 'upsert'])
        expect(third.exitCode).toBe(0)
        expect(await dealTags()).toEqual([{ label: 'Renewal' }])
      } finally {
        await teardown(ws)
      }
    }
  )

  test(
    'CLI-SEED-026: a value the database rejects names the field, the value and the limit',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(90_000)
      // GIVEN: a rating field capped at 3, and a seed row asking for 4
      const ws = await makeWorkspace(
        {
          'companies.yaml': `records:
  - key: northwind
    fields:
      name: Northwind Trading
      priority: 4
`,
        },
        { config: VALIDATION_CONFIG }
      )
      try {
        // WHEN: seed runs
        const { stderr, exitCode } = await seed(ws, ['--table', 'companies'])

        // THEN: it refuses AND says what was wrong. The database CHECK constraint is
        // what refuses; what this pins is that the REASON reaches the operator: the
        // reason lives on the driver error's `cause`, and reporting only the outer
        // wrapper ("Failed to create record in companies") is a correct answer nobody
        // can act on.
        expect(exitCode).toBe(1)
        expect(stderr).toContain('companies.yaml')
        expect(stderr).toContain('field "priority"')
        expect(stderr).toMatch(/\b4\b/)
        expect(stderr).toContain('3')

        // AND: the generic wrapper is not the whole message. This is the assertion
        // that fails if the cause is swallowed: the three above would still pass on a
        // message that merely echoed the field name.
        expect(stderr).not.toContain('Failed to create record')

        // AND: nothing was written
        expect(await count(ws, 'companies')).toBe(0)
      } finally {
        await teardown(ws)
      }
    }
  )

  test(
    "CLI-SEED-027: a value outside a select's options names the value and lists the options",
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(90_000)
      // GIVEN: `size: 201` written UNQUOTED — a bare integer, so `Bun.YAML.parse`
      // returns the NUMBER 201. Every option this field declares is a STRING, and
      // a number matches none of them. The seed file reads like it names a size;
      // the value it carries is not one the field accepts.
      const ws = await makeWorkspace(
        {
          'companies.yaml': `records:
  - key: northwind
    fields:
      name: Northwind Trading
      size: 201
`,
        },
        { config: VALIDATION_CONFIG }
      )
      try {
        // WHEN: seed runs
        const { stderr, exitCode } = await seed(ws, ['--table', 'companies'])

        // THEN: it refuses, naming the field, the value it actually submitted,
        // and the options it was measured against. Printing the declared list
        // beside a bare `201` is what makes the coercion self-evident; without
        // it the operator sees a correct refusal of a value they never
        // knowingly wrote.
        expect(exitCode).toBe(1)
        expect(stderr).toContain('field "size"')
        expect(stderr).toMatch(/\b201\b/)
        expect(stderr).toContain("'201-1000'")
        expect(stderr).toContain("'1-10'")
        expect(stderr).not.toContain('Failed to create record')
        expect(await count(ws, 'companies')).toBe(0)
      } finally {
        await teardown(ws)
      }
    }
  )

  test(
    'CLI-SEED-028: a seed run writes no audit entry in any mode — no activity-log entry for a row it creates, updates or deletes, and no audit-trail entry',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(120_000)
      // GIVEN: two companies to seed on the zero-config SQLite engine
      const ws = await makeWorkspace({ 'companies.yaml': SEED_COMPANIES })
      try {
        const activity = () =>
          ws.q.rows(`SELECT action FROM system_activity_logs WHERE table_name = 'companies'`)

        // WHEN: seed runs in the default mode, which creates both rows
        const created = await seed(ws, ['--table', 'companies'])

        // THEN: the rows landed — the positive control that makes the absences
        // below mean something
        expect(created.exitCode).toBe(0)
        expect(await count(ws, 'companies')).toBe(2)

        // AND: no activity-log entry names them, and the audit trail is empty
        expect(await activity()).toEqual([])
        expect(await count(ws, 'system_audit_log')).toBe(0)

        // WHEN: a row drifts and `--mode upsert` corrects it
        await ws.q.rows(`UPDATE companies SET tier = 'Drifted' WHERE name = 'Acme Corporation'`)
        const upserted = await seed(ws, ['--table', 'companies', '--mode', 'upsert'])
        expect(upserted.exitCode).toBe(0)
        expect(
          await ws.q.rows(`SELECT tier FROM companies WHERE name = 'Acme Corporation'`)
        ).toEqual([{ tier: 'Enterprise' }])

        // AND: a visitor's row is added and `--mode replace` puts the seed back
        await ws.q.rows(`INSERT INTO companies (name, tier) VALUES ('Visitor Co', 'Free')`)
        const replaced = await seed(ws, ['--table', 'companies', '--mode', 'replace'])
        expect(replaced.exitCode).toBe(0)
        expect(await count(ws, 'companies')).toBe(2)

        // THEN: neither the update nor the deletes and inserts left an entry
        expect(await activity()).toEqual([])
        expect(await count(ws, 'system_audit_log')).toBe(0)
      } finally {
        await teardown(ws)
      }
    }
  )

  test(
    'CLI-SEED-029: on PostgreSQL a seed run writes no activity-log entry for the rows it creates or updates, and no audit-trail entry',
    { tag: ['@spec', '@domain:cli'] },
    async ({}, testInfo) => {
      test.setTimeout(120_000)
      // GIVEN: the same two companies, on PostgreSQL, where the activity log
      // lives in the `system` schema
      const ws = await makeWorkspace(
        { 'companies.yaml': SEED_COMPANIES },
        { dialect: 'postgres', testInfo }
      )
      try {
        const activity = () =>
          ws.q.rows(`SELECT action FROM system.activity_logs WHERE table_name = 'companies'`)

        // WHEN: seed creates both rows, then `--mode upsert` corrects a drifted one
        expect((await seed(ws, ['--table', 'companies'])).exitCode).toBe(0)
        await ws.q.rows(`UPDATE companies SET tier = 'Drifted' WHERE name = 'Globex Industries'`)
        expect((await seed(ws, ['--table', 'companies', '--mode', 'upsert'])).exitCode).toBe(0)

        // THEN: the rows hold the seed (positive control)
        expect(await ws.q.rows(`SELECT name, tier FROM companies ORDER BY name`)).toEqual([
          { name: 'Acme Corporation', tier: 'Enterprise' },
          { name: 'Globex Industries', tier: 'Growth' },
        ])

        // AND: no activity-log entry names them, and the audit trail is empty
        expect(await activity()).toEqual([])
        expect(await count(ws, 'system.audit_log')).toBe(0)
      } finally {
        await teardown(ws)
      }
    }
  )

  test(
    'CLI-SEED-035: a row links to another row of the same table, even one defined later in the file',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(90_000)
      // GIVEN: an org chart whose `manager` field points back into `employees`,
      // with `ahmed` naming `ines` before `ines` is defined — the case a single
      // pass cannot resolve, so it proves the second pass exists.
      const ws = await makeWorkspace(
        { 'employees.yaml': SEED_EMPLOYEES },
        { config: PEOPLE_CONFIG }
      )
      try {
        // WHEN: seed runs
        const { stderr, exitCode } = await seedWithEnv(ws, ['--table', 'employees'])

        // THEN: the run succeeds instead of refusing the self-link
        expect(stderr).not.toContain('Self-referencing links are not supported')
        expect(exitCode).toBe(0)

        // AND: every self-link points at the row it named — forward, backward
        // and absent alike. An empty `manager` on Ahmed would mean the patch
        // pass never ran and the run still reported success.
        expect(await orgChart(ws)).toEqual(EXPECTED_ORG_CHART)
      } finally {
        await teardown(ws)
      }
    }
  )

  test(
    'CLI-SEED-036: upsert replayed on a self-linked table keeps one row per key and the same link',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(120_000)
      // GIVEN: the same org chart; `email` is the table's single unique field,
      // so upsert matches on it without a `mergeOn`
      const ws = await makeWorkspace(
        { 'employees.yaml': SEED_EMPLOYEES },
        { config: PEOPLE_CONFIG }
      )
      try {
        // WHEN: upsert runs once
        const first = await seedWithEnv(ws, ['--table', 'employees', '--mode', 'upsert'])
        expect(first.stderr).not.toContain('Self-referencing links are not supported')
        expect(first.exitCode).toBe(0)
        const firstIds = await ws.q.rows(`SELECT email, id FROM employees ORDER BY email`)

        // AND: runs again, as the nightly reset would
        const { stderr, exitCode } = await seedWithEnv(ws, [
          '--table',
          'employees',
          '--mode',
          'upsert',
        ])

        // THEN: the replay succeeds and the table still holds exactly three rows,
        // with the ids the first run gave them — the second pass updated, it did
        // not insert a duplicate to point at
        expect(stderr).not.toContain('Self-referencing links are not supported')
        expect(exitCode).toBe(0)
        expect(await count(ws, 'employees')).toBe(3)
        expect(await ws.q.rows(`SELECT email, id FROM employees ORDER BY email`)).toEqual(firstIds)

        // AND: the links survived the replay unchanged
        expect(await orgChart(ws)).toEqual(EXPECTED_ORG_CHART)
      } finally {
        await teardown(ws)
      }
    }
  )

  test(
    'CLI-SEED-037: --as stamps created-by and updated-by with that account; without it they stay system',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(120_000)
      // GIVEN: an existing account for Inès, bootstrapped the way an operator
      // would, and two projects that say nothing about who created them
      const ws = await makeWorkspace(
        { 'projects.yaml': SEED_PLAIN_PROJECTS },
        { config: PEOPLE_CONFIG }
      )
      try {
        expect((await createAccount(ws, 'ines@northwind.example', INES_PASSWORD)).exitCode).toBe(0)
        const inesId = await accountId(ws, 'ines@northwind.example')
        expect(typeof inesId).toBe('string')

        // WHEN: the projects are seeded WITHOUT --as
        expect((await seedWithEnv(ws, ['--table', 'projects'])).exitCode).toBe(0)

        // THEN: the default author is unchanged — the positive control that
        // makes the stamp below mean the flag, not a changed default
        expect(await ws.q.rows(`SELECT DISTINCT created_by, updated_by FROM projects`)).toEqual([
          { created_by: 'system', updated_by: 'system' },
        ])

        // WHEN: the same projects are reseeded AS Inès
        const { exitCode } = await seedWithEnv(ws, [
          '--table',
          'projects',
          '--mode',
          'replace',
          '--as',
          'ines@northwind.example',
        ])

        // THEN: every row carries her id in both authorship columns
        expect(exitCode).toBe(0)
        expect(
          await ws.q.rows(`SELECT name, created_by, updated_by FROM projects ORDER BY name`)
        ).toEqual([
          { name: 'Atlas migration', created_by: inesId, updated_by: inesId },
          { name: 'Beacon onboarding', created_by: inesId, updated_by: inesId },
        ])
      } finally {
        await teardown(ws)
      }
    }
  )

  test(
    'CLI-SEED-038: seed/users.yaml creates accounts that can sign in, with a file password or SOVRIUM_SEED_PASSWORD',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(150_000)
      // GIVEN: two accounts in `seed/users.yaml` — Inès with a password in the
      // file, Ahmed with none, so he takes `SOVRIUM_SEED_PASSWORD`
      const ws = await makeWorkspace({ 'users.yaml': SEED_USERS }, { config: PEOPLE_CONFIG })
      try {
        // WHEN: seed runs with the fallback password set
        const { stderr, exitCode } = await seedWithEnv(ws, [], {
          SOVRIUM_SEED_PASSWORD: SEED_PASSWORD,
        })

        // THEN: the run succeeds and both accounts exist with their roles
        expect(stderr).toBe('')
        expect(exitCode).toBe(0)
        expect(await ws.q.rows(`SELECT email, name, role FROM auth_user ORDER BY email`)).toEqual([
          { email: 'ahmed@northwind.example', name: 'Ahmed Benali', role: 'member' },
          { email: 'ines@northwind.example', name: 'Inès Moreau', role: 'admin' },
        ])

        // AND: both can sign in against the app served from that database — a
        // row written straight into the user table would exist and still fail
        // here, because it carries no credential
        const server = await startCliWithConfigFile(ws.configPath, {
          port: 0,
          dataDir: ws.env.SOVRIUM_DATA_DIR,
          env: { ...ws.env, ...AUTH_ENV },
        })
        try {
          for (const [email, password] of [
            ['ines@northwind.example', INES_PASSWORD],
            ['ahmed@northwind.example', SEED_PASSWORD],
          ] as const) {
            const response = await fetch(`${server.url}/api/auth/sign-in/email`, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json', Origin: server.url },
              body: JSON.stringify({ email, password }),
            })
            expect(response.status).toBe(200)
            const body = (await response.json()) as { user?: { email?: string } }
            expect(body.user?.email).toBe(email)
          }
        } finally {
          await server.cleanup()
        }
      } finally {
        await teardown(ws)
      }
    }
  )

  test(
    'CLI-SEED-039: @user:<email> fills a user field with that account id',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(120_000)
      // GIVEN: accounts for Inès and Ahmed that already exist — bootstrapped with
      // `sovrium admin create`, so this spec rests on `@user:` alone and not on
      // `users.yaml` (CLI-SEED-038) — and two projects owned by them
      const ws = await makeWorkspace(
        { 'projects.yaml': SEED_OWNED_PROJECTS },
        { config: PEOPLE_CONFIG }
      )
      try {
        expect((await createAccount(ws, 'ines@northwind.example', INES_PASSWORD)).exitCode).toBe(0)
        expect((await createAccount(ws, 'ahmed@northwind.example', SEED_PASSWORD)).exitCode).toBe(0)

        // WHEN: seed runs
        const { stderr, exitCode } = await seedWithEnv(ws, ['--table', 'projects'])

        // THEN: it succeeds instead of refusing `@user:` as an unknown reference
        expect(stderr).not.toContain('Unrecognised reference')
        expect(exitCode).toBe(0)

        // AND: each owner column holds the id of the account its email names
        expect(
          await ws.q.rows(
            `SELECT p.name AS project, u.email AS owner FROM projects p
               JOIN auth_user u ON u.id = p.owner
              ORDER BY p.name`
          )
        ).toEqual([
          { project: 'Atlas migration', owner: 'ines@northwind.example' },
          { project: 'Beacon onboarding', owner: 'ahmed@northwind.example' },
        ])
      } finally {
        await teardown(ws)
      }
    }
  )

  test(
    'CLI-SEED-040: @user:<email> naming no account exits 1, naming the file, row, field and email',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(90_000)
      // GIVEN: an account for Inès, and a project owned by a misspelling of her
      // email that no account carries
      const ws = await makeWorkspace(
        {
          'projects.yaml': `records:
  - key: atlas
    fields:
      name: Atlas migration
      owner: '@user:ines@northwnd.example'
`,
        },
        { config: PEOPLE_CONFIG }
      )
      try {
        expect((await createAccount(ws, 'ines@northwind.example', INES_PASSWORD)).exitCode).toBe(0)

        // WHEN: seed runs
        const { stderr, exitCode } = await seedWithEnv(ws, ['--table', 'projects'])

        // THEN: it refuses, naming the file, the row key, the field and the email
        // that matched nothing. It is refused as an unknown ACCOUNT — not as an
        // unrecognised reference, which is what a seeder with no `@user:`
        // vocabulary says about every value of this shape.
        expect(exitCode).toBe(1)
        expect(stderr).not.toContain('Unrecognised reference')
        expect(stderr).toContain('projects.yaml')
        expect(stderr).toContain('atlas')
        expect(stderr).toContain('"owner"')
        expect(stderr).toContain('ines@northwnd.example')

        // AND: nothing was written — the owner is checked before any row lands
        expect(await count(ws, 'projects')).toBe(0)
      } finally {
        await teardown(ws)
      }
    }
  )

  test(
    'CLI-SEED-041: --today or SOVRIUM_SEED_TODAY pins every relative date to that day',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(120_000)
      // GIVEN: a project due `{{today+12d}}` — a relative date that would read a
      // different day on every run if nothing pinned it
      const ws = await makeWorkspace(
        {
          'projects.yaml': `records:
  - key: atlas
    fields:
      name: Atlas migration
      due: '{{today+12d}}'
`,
        },
        { config: PEOPLE_CONFIG }
      )
      try {
        // WHEN: seed runs with `--today 2026-09-24`
        const flagged = await seedWithEnv(ws, ['--table', 'projects', '--today', '2026-09-24'])

        // THEN: the date is twelve days after the pinned day, whatever today is
        expect(flagged.stderr).not.toContain('--today')
        expect(flagged.exitCode).toBe(0)
        const due = await ws.q.rows(`SELECT due FROM projects WHERE name = 'Atlas migration'`)
        expect(String(due[0]?.due)).toContain('2026-10-06')

        // WHEN: it is replayed with the day pinned by `SOVRIUM_SEED_TODAY` instead
        const viaEnv = await seedWithEnv(ws, ['--table', 'projects', '--mode', 'replace'], {
          SOVRIUM_SEED_TODAY: '2026-02-20',
        })

        // THEN: the variable pins it the same way — across a month end, and
        // in a non-leap February, so an off-by-one in the arithmetic shows
        expect(viaEnv.exitCode).toBe(0)
        const replayed = await ws.q.rows(`SELECT due FROM projects WHERE name = 'Atlas migration'`)
        expect(String(replayed[0]?.due)).toContain('2026-03-04')
      } finally {
        await teardown(ws)
      }
    }
  )

  // ==========================================================================
  // System columns a seed file may set (created_at, insert-only) and the
  // authorship an upsert must stamp.
  // ==========================================================================

  test(
    'CLI-SEED-030: upsert writes a row created_at from the seed file when it inserts the row, on both engines',
    { tag: ['@spec', '@domain:cli'] },
    async ({}, testInfo) => {
      test.setTimeout(120_000)
      for (const dialect of ['sqlite', 'postgres'] as const) {
        // GIVEN: an empty `campagnes` table and a seed file whose rows carry the
        // creation date the source system recorded for them.
        const ws = await makeWorkspace(
          { 'campagnes.yaml': SEED_CAMPAGNES },
          { config: IMPORT_CONFIG, dialect, testInfo }
        )
        try {
          // WHEN: the operator imports it with upsert.
          const { exitCode, stderr } = await seed(ws, ['--mode', 'upsert'])

          // THEN: both rows are inserted carrying the SOURCE dates, not the import
          // date. `created_at` is a system column, not a declared field, and is
          // the one the seed checks admit.
          expect(stderr).not.toContain('declares no field "created_at"')
          expect(exitCode).toBe(0)
          // Sorted here rather than by `ORDER BY`: PostgreSQL's locale collation
          // puts `recj…` before `recQ…`, SQLite's byte order the other way round.
          const rows = await ws.q.rows(`SELECT code, created_at FROM campagnes`)
          const byCode = rows.toSorted((a, b) => (String(a.code) < String(b.code) ? -1 : 1))
          expect(byCode.map((row) => [row.code, calendarDay(row.created_at)])).toEqual([
            ['recQ2x7Lp0aZ4nB1c', '2023-10-02'],
            ['recj4t7RWB2FN5Kd3', '2023-03-14'],
          ])
        } finally {
          await teardown(ws)
        }
      }
    }
  )

  // A seed written for one day and read under a pinned development clock: a
  // row the file gives no creation date is created on the pinned day, as the
  // runs and conversations of that host are, so a list sorted or filtered by
  // creation reads the day the data set was drawn for. A date the file writes
  // is the source's own, and wins.
  const SEED_CAMPAGNES_UNSTAMPED = `mergeOn: [code]
records:
  - key: printemps
    fields:
      code: recj4t7RWB2FN5Kd3
      statut: active
      created_at: '2023-03-14T12:00:00Z'
  - key: rentree
    fields:
      code: recR3nTr33s2026aa
      statut: active
`

  test(
    'CLI-SEED-045: with SOVRIUM_DEV_CLOCK set, a seeded row the seed file gives no creation date is created on the pinned day, a creation date the file writes wins, and an unpinned seed stamps the real day, on both engines',
    { tag: ['@spec', '@domain:cli'] },
    async ({}, testInfo) => {
      test.setTimeout(180_000)
      const PINNED = '2026-09-24T10:00:00+02:00'
      for (const dialect of ['sqlite', 'postgres'] as const) {
        // GIVEN: two campaigns, one carrying the date its source recorded and
        // one written today with no date at all
        const pinned = await makeWorkspace(
          { 'campagnes.yaml': SEED_CAMPAGNES_UNSTAMPED },
          { config: IMPORT_CONFIG, dialect, testInfo }
        )
        try {
          // WHEN: the operator seeds them for a host pinned on 24 September
          const { exitCode, stderr } = await captureCliCommand(
            'seed',
            [pinned.configPath, '--today', '2026-09-24'],
            { env: { ...pinned.env, SOVRIUM_DEV_CLOCK: PINNED } }
          )
          expect(exitCode, stderr).toBe(0)

          // THEN: the undated campaign is created on the pinned day, and the
          // dated one keeps its source date
          expect(await createdDays(pinned), dialect).toEqual([
            ['recR3nTr33s2026aa', '2026-09-24'],
            ['recj4t7RWB2FN5Kd3', '2023-03-14'],
          ])
        } finally {
          await teardown(pinned)
        }

        // GIVEN: the same file, on a host whose clock is not pinned
        const unpinned = await makeWorkspace(
          { 'campagnes.yaml': SEED_CAMPAGNES_UNSTAMPED },
          { config: IMPORT_CONFIG, dialect, testInfo }
        )
        try {
          // WHEN: it is seeded with no development clock
          const before = new Date().toISOString().slice(0, 10)
          expect((await seed(unpinned)).exitCode).toBe(0)
          const after = new Date().toISOString().slice(0, 10)

          // THEN: the undated campaign is created on the real day
          const undated = (await createdDays(unpinned)).find(
            ([code]) => code === 'recR3nTr33s2026aa'
          )
          expect(undated?.[0]).toBe('recR3nTr33s2026aa')
          expect([before, after], dialect).toContain(undated?.[1])
        } finally {
          await teardown(unpinned)
        }
      }
    }
  )

  // A joinery workshop's sample data, drawn for one day: clients carrying site
  // photos and counting the quotes made out to them, those quotes, and the site
  // visits booked against both. Every table the seed writes reads as created on
  // the pinned day — a table with a count or attachments as much as a plain one.
  const WORKSHOP_CONFIG = `name: atelier-nord-sample
auth:
  strategies:
    - type: emailAndPassword
tables:
  - id: 1
    name: clients
    fields:
      - id: 1
        name: name
        type: single-line-text
        required: true
        unique: true
      - id: 2
        name: photos
        type: multiple-attachments
      - id: 3
        name: quotes
        type: relationship
        relatedTable: quotes
        relationType: one-to-many
        reciprocalField: client
      - id: 4
        name: quote_count
        type: count
        relationshipField: quotes
  - id: 2
    name: quotes
    fields:
      - id: 1
        name: reference
        type: single-line-text
        required: true
        unique: true
      - id: 2
        name: client
        type: relationship
        relatedTable: clients
        relationType: many-to-one
  - id: 3
    name: site_visits
    fields:
      - id: 1
        name: title
        type: single-line-text
        required: true
      - id: 2
        name: starts_at
        type: datetime
      - id: 3
        name: client
        type: relationship
        relatedTable: clients
        relationType: many-to-one
`

  const WORKSHOP_SEED = {
    'clients.yaml': `records:
  - key: lefevre
    fields:
      name: 'Lefèvre, Julien'
      photos: ['@asset:lefevre-cuisine.png']
  - key: andre
    fields:
      name: 'André, Emma'
`,
    'quotes.yaml': `records:
  - key: dv0142
    fields:
      reference: DV-2026-0142
      client: '@clients.lefevre'
`,
    'site_visits.yaml': `records:
  - key: v01
    fields:
      title: 'Lefèvre — métré cuisine'
      starts_at: '{{today-14d 08:00}}'
      client: '@clients.lefevre'
`,
  } as const

  test(
    'CLI-SEED-046: with SOVRIUM_DEV_CLOCK set, every table a seed writes is created on the pinned day — a table counting its links or holding attachments as much as the tables linking to it, on both engines',
    { tag: ['@spec', '@domain:cli'] },
    async ({}, testInfo) => {
      test.setTimeout(180_000)
      const PINNED = '2026-10-15T10:00:00Z'
      for (const dialect of ['sqlite', 'postgres'] as const) {
        // GIVEN: the workshop's clients — Lefèvre with a site photo, André with
        // none — a quote made out to Lefèvre, and a visit booked at his house,
        // none of them carrying a creation date
        const ws = await makeWorkspace(WORKSHOP_SEED, {
          config: WORKSHOP_CONFIG,
          dialect,
          testInfo,
        })
        await writeAssets(ws, ['lefevre-cuisine.png'])
        try {
          // WHEN: the operator seeds them for a host pinned on 15 October
          const { exitCode, stderr } = await captureCliCommand(
            'seed',
            [ws.configPath, '--today', '2026-10-15'],
            { env: { ...ws.env, SOVRIUM_DEV_CLOCK: PINNED } }
          )
          expect(exitCode, stderr).toBe(0)

          // CONTROL: the photo was stored, so the client row went in with its file
          const lefevre = await ws.q.rows(
            `SELECT photos FROM clients WHERE name = 'Lefèvre, Julien'`
          )
          expect(attachmentKeys(lefevre[0]?.photos), dialect).toHaveLength(1)

          // THEN: every client, quote and visit is created on the pinned day
          const created = async (table: string, label: string) =>
            (await ws.q.rows(`SELECT ${label} AS label, created_at FROM ${table}`))
              .map((row) => [table, String(row.label), calendarDay(row.created_at)])
              .toSorted((a, b) => (String(a[1]) < String(b[1]) ? -1 : 1))
          expect(
            [
              ...(await created('clients', 'name')),
              ...(await created('quotes', 'reference')),
              ...(await created('site_visits', 'title')),
            ],
            dialect
          ).toEqual([
            ['clients', 'André, Emma', '2026-10-15'],
            ['clients', 'Lefèvre, Julien', '2026-10-15'],
            ['quotes', 'DV-2026-0142', '2026-10-15'],
            ['site_visits', 'Lefèvre — métré cuisine', '2026-10-15'],
          ])
        } finally {
          await teardown(ws)
        }
      }
    }
  )

  test(
    'CLI-SEED-031: a second upsert after a source edit updates the edited field and leaves created_at untouched',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(120_000)
      // GIVEN: the two campaigns imported once, with their source creation dates.
      const ws = await makeWorkspace(
        { 'campagnes.yaml': SEED_CAMPAGNES },
        { config: IMPORT_CONFIG }
      )
      try {
        expect((await seed(ws, ['--mode', 'upsert'])).exitCode).toBe(0)

        // WHEN: the source disabled the spring campaign and the re-export stamped it
        // with a new `created_at`; the operator upserts the new file.
        await writeFile(join(ws.seedDir, 'campagnes.yaml'), SEED_CAMPAGNES_EDITED, 'utf-8')
        const { exitCode, stdout } = await seed(ws, ['--mode', 'upsert'])

        // THEN: the row was matched and its `statut` follows the source...
        expect(exitCode).toBe(0)
        expect(stdout).toMatch(/campagnes: created 0, updated /)
        const rows = await ws.q.rows(`SELECT code, statut, created_at FROM campagnes ORDER BY code`)
        expect(rows.map((row) => [row.code, row.statut])).toEqual([
          ['recQ2x7Lp0aZ4nB1c', 'active'],
          ['recj4t7RWB2FN5Kd3', 'disabled'],
        ])

        // ...and its creation date is still the one the FIRST import wrote. A row is
        // created once: `created_at` is insert-only, so an update never rewrites it,
        // whatever the file says.
        expect(rows.map((row) => calendarDay(row.created_at))).toEqual(['2023-10-02', '2023-03-14'])
      } finally {
        await teardown(ws)
      }
    }
  )

  test(
    'CLI-SEED-032: upsert into a table with a created-by field succeeds and records the system as author',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(120_000)
      // GIVEN: `programmes` declares a `created-by` field, and a seed file with two
      // programmes that says nothing about who created them.
      const ws = await makeWorkspace(
        { 'programmes.yaml': SEED_PROGRAMMES },
        { config: IMPORT_CONFIG }
      )
      try {
        // WHEN: the operator upserts it.
        const { exitCode, stderr } = await seed(ws, ['--mode', 'upsert'])

        // THEN: both rows are written and attributed to `system` — the same author
        // the if-empty create path records. Without it the NOT NULL `created_by`
        // column cannot be filled and the batch is refused.
        expect(stderr).not.toContain('Batch validation failed')
        expect(exitCode).toBe(0)
        const rows = await ws.q.rows(`SELECT code, created_by FROM programmes ORDER BY code`)
        expect(rows).toEqual([
          { code: 'GVIT', created_by: 'system' },
          { code: 'RELF', created_by: 'system' },
        ])

        // AND: a replay updates in place and keeps the author.
        expect((await seed(ws, ['--mode', 'upsert'])).exitCode).toBe(0)
        expect(await count(ws, 'programmes')).toBe(2)
        expect(await ws.q.rows(`SELECT DISTINCT created_by FROM programmes`)).toEqual([
          { created_by: 'system' },
        ])
      } finally {
        await teardown(ws)
      }
    }
  )

  test(
    'CLI-SEED-033: if-empty also writes created_at from the seed file when it inserts',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(120_000)
      // GIVEN: the same two campaigns and an empty table.
      const ws = await makeWorkspace(
        { 'campagnes.yaml': SEED_CAMPAGNES },
        { config: IMPORT_CONFIG }
      )
      try {
        // WHEN: the operator seeds with the default mode.
        const { exitCode } = await seed(ws)

        // THEN: the rows carry the source dates too. This is the control for
        // CLI-SEED-030: `created_at` is admitted for every mode that inserts, not
        // special-cased into upsert.
        expect(exitCode).toBe(0)
        const rows = await ws.q.rows(`SELECT code, created_at FROM campagnes ORDER BY code`)
        expect(rows.map((row) => [row.code, calendarDay(row.created_at)])).toEqual([
          ['recQ2x7Lp0aZ4nB1c', '2023-10-02'],
          ['recj4t7RWB2FN5Kd3', '2023-03-14'],
        ])
      } finally {
        await teardown(ws)
      }
    }
  )

  test(
    'CLI-SEED-034: --dry-run in upsert mode does not claim it would create rows that already exist',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(120_000)
      // GIVEN: two programmes already upserted.
      const ws = await makeWorkspace(
        { 'programmes.yaml': SEED_PROGRAMMES },
        { config: IMPORT_CONFIG }
      )
      try {
        expect((await seed(ws, ['--mode', 'upsert'])).exitCode).toBe(0)

        // WHEN: the operator dry-runs the same file in upsert mode.
        const { exitCode, stdout } = await seed(ws, ['--mode', 'upsert', '--dry-run'])

        // THEN: the report names the table and the mode, and does not say it would
        // CREATE two records — a replay creates none.
        expect(exitCode).toBe(0)
        // The renderer turns the `[dry-run]` marker into the ⚠ header, so the row
        // itself reads without it.
        expect(stdout).toMatch(/programmes: would write 2 records \(mode: upsert\)/)
        expect(stdout).not.toMatch(/would create 2 records/)
        expect(await count(ws, 'programmes')).toBe(2)
      } finally {
        await teardown(ws)
      }
    }
  )

  // ==========================================================================
  // REGRESSION TEST (@regression) ONE optimized test covering the seeding workflow
  // end to end. See the `@spec` tests above for the exhaustive criteria. Refusals
  // that need a conflicting config get their own workspace inside the step that
  // provokes them; everything else reuses one seeded database, so the modes are
  // exercised in the order an operator actually hits them.
  // ==========================================================================

  test(
    'CLI-SEED-REGRESSION: a template data set replays correctly across modes, links and dates',
    { tag: ['@regression', '@domain:cli'] },
    async ({}, testInfo) => {
      test.setTimeout(300_000)
      const opened: Workspace[] = []
      const track = async (...args: Parameters<typeof makeWorkspace>): Promise<Workspace> => {
        const ws = await makeWorkspace(...args)
        opened.push(ws)
        return ws
      }

      try {
        const ws = await track(ALL_SEEDS)

        await test.step('CLI-SEED-021: --dry-run reports counts and writes nothing', async () => {
          const { stdout, exitCode } = await seed(ws, ['--dry-run'])
          expect(exitCode).toBe(0)
          expect(stdout).toContain('companies')
          expect(await count(ws, 'companies')).toBe(0)
          expect(await count(ws, 'deals_tags')).toBe(0)
        })

        await test.step('CLI-SEED-001 + CLI-SEED-003: rows land with real values, parent-first', async () => {
          expect((await seed(ws)).exitCode).toBe(0)
          const rows = await ws.q.rows(`SELECT name, tier FROM companies ORDER BY name`)
          expect(rows).toEqual([
            { name: 'Acme Corporation', tier: 'Enterprise' },
            { name: 'Globex Industries', tier: 'Growth' },
          ])
          expect(await ws.q.rows(`SELECT id FROM contacts WHERE company IS NULL`)).toEqual([])
        })

        await test.step('CLI-SEED-028: the seeded rows left no activity-log or audit-trail entry', async () => {
          expect(
            await ws.q.rows(
              `SELECT action FROM system_activity_logs
                WHERE table_name IN ('companies', 'contacts', 'deals', 'tags')`
            )
          ).toEqual([])
          expect(await count(ws, 'system_audit_log')).toBe(0)
        })

        await test.step('CLI-SEED-002: @table.key resolves to the linked row', async () => {
          const rows = await ws.q.rows(
            `SELECT co.name AS company FROM contacts c
               JOIN companies co ON co.id = c.company
              WHERE c.name = 'Alice Okonjo'`
          )
          expect(rows).toEqual([{ company: 'Acme Corporation' }])
        })

        await test.step('CLI-SEED-004: many-to-many references write junction rows', async () => {
          const rows = await ws.q.rows(
            `SELECT t.label FROM deals_tags dt
               JOIN tags t ON t.id = dt.tag_id
              ORDER BY t.label`
          )
          expect(rows).toEqual([{ label: 'Renewal' }, { label: 'Urgent' }])
        })

        await test.step('CLI-SEED-005 + CLI-SEED-006: relative dates render, sharing one anchor', async () => {
          const deal = await ws.q.rows(`SELECT close_date FROM deals WHERE name = 'Acme renewal'`)
          expect(String(deal[0]?.close_date)).toContain(utcDate(21))
          const contact = await ws.q.rows(
            `SELECT last_contacted FROM contacts WHERE name = 'Alice Okonjo'`
          )
          expect(String(contact[0]?.last_contacted)).toContain(utcDate(-14))
        })

        await test.step('CLI-SEED-007: if-empty skips a populated table, preserving edits', async () => {
          await ws.q.rows(`UPDATE companies SET tier = 'EDITED' WHERE name = 'Acme Corporation'`)
          const { stdout, exitCode } = await seed(ws)
          expect(exitCode).toBe(0)
          expect(stdout.toLowerCase()).toContain('skip')
          const rows = await ws.q.rows(`SELECT tier FROM companies WHERE name = 'Acme Corporation'`)
          expect(rows[0]?.tier).toBe('EDITED')
        })

        await test.step('CLI-SEED-008: a table holding only soft-deleted rows is not empty', async () => {
          const soft = await track({ 'companies.yaml': SEED_COMPANIES })
          expect((await seed(soft, ['--table', 'companies'])).exitCode).toBe(0)
          await soft.q.rows(`UPDATE companies SET deleted_at = '2026-01-01T00:00:00.000Z'`)
          expect((await seed(soft, ['--table', 'companies'])).exitCode).toBe(0)
          expect(await count(soft, 'companies')).toBe(2)
        })

        await test.step('CLI-SEED-009 + CLI-SEED-010: upsert is idempotent and corrects drift', async () => {
          const up = await track({
            'companies.yaml': SEED_COMPANIES,
            'contacts.yaml': SEED_CONTACTS,
          })
          expect((await seed(up, ['--mode', 'upsert'])).exitCode).toBe(0)
          expect(await count(up, 'contacts')).toBe(2)

          await up.q.rows(`UPDATE contacts SET name = 'STALE' WHERE email = 'alice@acme.example'`)
          expect((await seed(up, ['--mode', 'upsert'])).exitCode).toBe(0)

          expect(await count(up, 'contacts')).toBe(2)
          expect(
            await up.q.rows(`SELECT name FROM contacts WHERE email = 'alice@acme.example'`)
          ).toEqual([{ name: 'Alice Okonjo' }])
        })

        await test.step("CLI-SEED-025: upsert replaces each row's many-to-many links, and a replay changes none", async () => {
          const links = await track({
            'companies.yaml': SEED_COMPANIES,
            'tags.yaml': SEED_TAGS,
            'deals.yaml': `mergeOn: [name]\n${SEED_DEALS}`,
          })
          const dealTags = () =>
            links.q.rows(
              `SELECT t.label FROM deals_tags dt JOIN tags t ON t.id = dt.tag_id
                 JOIN deals d ON d.id = dt.deal_id WHERE d.name = 'Acme renewal' ORDER BY t.label`
            )
          expect((await seed(links, ['--mode', 'upsert'])).exitCode).toBe(0)
          expect(await dealTags()).toEqual([{ label: 'Renewal' }, { label: 'Urgent' }])
          await writeFile(
            join(links.seedDir, 'deals.yaml'),
            `mergeOn: [name]\n${SEED_DEALS.replace("['@tags.urgent', '@tags.renewal']", "['@tags.renewal']")}`,
            'utf-8'
          )
          expect((await seed(links, ['--mode', 'upsert'])).exitCode).toBe(0)
          expect(await dealTags()).toEqual([{ label: 'Renewal' }])
          const replay = await seed(links, ['--mode', 'upsert'])
          expect(replay.stdout).toMatch(/deals: created 0, updated 0, unchanged \d+/)
          expect(await dealTags()).toEqual([{ label: 'Renewal' }])
        })

        await test.step('CLI-SEED-011 + CLI-SEED-012: replace clears live and soft-deleted rows', async () => {
          const rep = await track({ 'companies.yaml': SEED_COMPANIES })
          expect((await seed(rep, ['--table', 'companies'])).exitCode).toBe(0)
          await rep.q.rows(`INSERT INTO companies (name, tier) VALUES ('Visitor Co', 'Free')`)
          await rep.q.rows(
            `INSERT INTO companies (name, tier, deleted_at)
             VALUES ('Ghost Co', 'Free', '2026-01-01T00:00:00.000Z')`
          )
          expect((await seed(rep, ['--table', 'companies', '--mode', 'replace'])).exitCode).toBe(0)
          expect(await rep.q.rows(`SELECT name FROM companies ORDER BY name`)).toEqual([
            { name: 'Acme Corporation' },
            { name: 'Globex Industries' },
          ])
        })

        await test.step('CLI-SEED-022 + CLI-SEED-029: PostgreSQL produces the same observable result, with no audit entry', async () => {
          const pg = await track(ALL_SEEDS, { dialect: 'postgres', testInfo })
          const { exitCode } = await seed(pg)
          expect(exitCode).toBe(0)
          expect(await count(pg, 'companies')).toBe(2)
          expect(await count(pg, 'contacts')).toBe(2)
          expect(await count(pg, 'deals_tags')).toBe(2)
          expect(
            await pg.q.rows(
              `SELECT co.name AS company FROM contacts c
                 JOIN companies co ON co.id = c.company
                WHERE c.name = 'Alice Okonjo'`
            )
          ).toEqual([{ company: 'Acme Corporation' }])
          expect(
            await pg.q.rows(
              `SELECT action FROM system.activity_logs
                WHERE table_name IN ('companies', 'contacts', 'deals', 'tags')`
            )
          ).toEqual([])
          expect(await count(pg, 'system.audit_log')).toBe(0)
        })

        await test.step('CLI-SEED-013: an unresolvable reference refuses and writes nothing', async () => {
          const bad = await track({
            'companies.yaml': SEED_COMPANIES,
            'contacts.yaml': `records:
  - key: alice
    fields:
      name: Alice Okonjo
      email: alice@acme.example
      company: '@companies.initech'
`,
          })
          const { stderr, exitCode } = await seed(bad)
          expect(exitCode).toBe(1)
          expect(stderr).toContain('initech')
          expect(await count(bad, 'companies')).toBe(0)
        })

        await test.step('CLI-SEED-014 + CLI-SEED-017: undeclared field and duplicate key refuse', async () => {
          const undeclared = await track({
            'companies.yaml': `records:
  - key: acme
    fields:
      name: Acme Corporation
      revenue: 4200000
`,
          })
          const first = await seed(undeclared, ['--table', 'companies'])
          expect(first.exitCode).toBe(1)
          expect(first.stderr).toContain('revenue')

          const dupe = await track({
            'companies.yaml': `records:
  - key: acme
    fields:
      name: Acme Corporation
  - key: acme
    fields:
      name: Acme Holdings
`,
          })
          const second = await seed(dupe, ['--table', 'companies'])
          expect(second.exitCode).toBe(1)
          expect(second.stderr).toContain('acme')
        })

        await test.step('CLI-SEED-015 + CLI-SEED-018: unknown table and unparseable file refuse', async () => {
          const stray = await track({
            'companies.yaml': SEED_COMPANIES,
            'invoices.yaml': `records:
  - key: inv-1
    fields:
      total: 100
`,
          })
          const first = await seed(stray)
          expect(first.exitCode).toBe(1)
          expect(first.stderr).toContain('invoices')

          const broken = await track({
            'companies.yaml': `records:
  - key: acme
   fields:
        name: Acme Corporation
      tier: Enterprise
`,
          })
          const second = await seed(broken, ['--table', 'companies'])
          expect(second.exitCode).toBe(1)
          expect(second.stderr).toContain('companies.yaml')
        })

        await test.step('CLI-SEED-016: a dependency cycle refuses and names both tables', async () => {
          const cyclic = await track(
            {
              'orders.yaml': `records:
  - key: o1
    fields:
      reference: ORD-1
      invoice: '@invoices.i1'
`,
              'invoices.yaml': `records:
  - key: i1
    fields:
      reference: INV-1
      source_order: '@orders.o1'
`,
            },
            {
              config: `name: cyclic-app
tables:
  - id: 1
    name: orders
    fields:
      - id: 1
        name: reference
        type: single-line-text
        required: true
      - id: 2
        name: invoice
        type: relationship
        relatedTable: invoices
        relationType: many-to-one
  - id: 2
    name: invoices
    fields:
      - id: 1
        name: reference
        type: single-line-text
        required: true
      - id: 2
        name: source_order
        type: relationship
        relatedTable: orders
        relationType: many-to-one
`,
            }
          )
          const { stderr, exitCode } = await seed(cyclic)
          expect(exitCode).toBe(1)
          expect(stderr).toContain('orders')
          expect(stderr).toContain('invoices')
        })

        await test.step('CLI-SEED-020: a malformed template token refuses', async () => {
          const token = await track({
            'companies.yaml': SEED_COMPANIES,
            'contacts.yaml': `records:
  - key: alice
    fields:
      name: Alice Okonjo
      email: alice@acme.example
      company: '@companies.acme'
      last_contacted: '{{today+7}}'
`,
          })
          const { stderr, exitCode } = await seed(token)
          expect(exitCode).toBe(1)
          expect(stderr).toContain('{{today+7}}')
        })

        await test.step('CLI-SEED-019: upsert refuses without mergeOn', async () => {
          const noMerge = await track({
            'companies.yaml': SEED_COMPANIES,
            'tags.yaml': SEED_TAGS,
            'deals.yaml': SEED_DEALS,
          })
          const first = await seed(noMerge, ['--table', 'deals', '--mode', 'upsert'])
          expect(first.exitCode).toBe(1)
          expect(first.stderr).toContain('mergeOn')
        })

        await test.step('CLI-SEED-026 + CLI-SEED-027: a rejected value names the field, the value and the limit', async () => {
          const rejected = await track(
            {
              'companies.yaml': `records:
  - key: northwind
    fields:
      name: Northwind Trading
      priority: 4
`,
            },
            { config: VALIDATION_CONFIG }
          )
          const rating = await seed(rejected, ['--table', 'companies'])
          expect(rating.exitCode).toBe(1)
          expect(rating.stderr).toContain('field "priority"')
          expect(rating.stderr).not.toContain('Failed to create record')

          const coerced = await track(
            {
              'companies.yaml': `records:
  - key: northwind
    fields:
      name: Northwind Trading
      size: 201
`,
            },
            { config: VALIDATION_CONFIG }
          )
          const select = await seed(coerced, ['--table', 'companies'])
          expect(select.exitCode).toBe(1)
          expect(select.stderr).toContain('field "size"')
          expect(select.stderr).toContain("'201-1000'")
          expect(select.stderr).not.toContain('Failed to create record')
        })

        await test.step('CLI-SEED-023: assets upload by key', async () => {
          const attachmentConfig = `name: seed-attachment-test
tables:
  - id: 1
    name: companies
    fields:
      - id: 1
        name: name
        type: single-line-text
        required: true
      - id: 2
        name: logo
        type: single-attachment
`
          const seedBody = `records:
  - key: acme
    fields:
      name: Acme Corporation
      logo: '@asset:logo.png'
`
          const withAsset = await track(
            { 'companies.yaml': seedBody },
            { config: attachmentConfig }
          )
          const assetsDir = join(withAsset.seedDir, 'assets')
          await mkdir(assetsDir, { recursive: true })
          await writeFile(
            join(assetsDir, 'logo.png'),
            Buffer.from(
              '89504e470d0a1a0a0000000d4948445200000001000000010806000000' +
                '1f15c4890000000d49444154789c62000100000500010d0a2db40000000049454e44ae426082',
              'hex'
            )
          )
          expect((await seed(withAsset, ['--table', 'companies'])).exitCode).toBe(0)
          const stored = String((await withAsset.q.rows(`SELECT logo FROM companies`))[0]?.logo)
          expect(stored).not.toBe('logo.png')
          expect(stored).toMatch(/logo\.png$/)
        })
      } finally {
        await Promise.all(opened.map((ws) => teardown(ws)))
      }

      {
        const track = async (...args: Parameters<typeof makeWorkspace>): Promise<Workspace> => {
          const ws = await makeWorkspace(...args)
          opened.push(ws)
          return ws
        }

        const { opened } =
          await test.step('CLI-SEED-REGRESSION-3: a template reproduces a drawn fixture — accounts, owners, authors, self-links and a pinned today', async () => {
            const opened: Workspace[] = []

            return { opened }
          })

        try {
          const ws = await track(
            {
              'users.yaml': SEED_USERS,
              'employees.yaml': SEED_EMPLOYEES,
              'projects.yaml': `records:
    - key: atlas
      fields:
        name: Atlas migration
        owner: '@user:ines@northwind.example'
        due: '{{today+12d}}'
    - key: beacon
      fields:
        name: Beacon onboarding
        owner: '@user:ahmed@northwind.example'
  `,
            },
            { config: PEOPLE_CONFIG }
          )

          await test.step('CLI-SEED-035 + CLI-SEED-038 + CLI-SEED-039 + CLI-SEED-041: one run seeds accounts, self-links, owners and pinned dates', async () => {
            const { stderr, exitCode } = await seedWithEnv(ws, ['--today', '2026-09-24'], {
              SOVRIUM_SEED_PASSWORD: SEED_PASSWORD,
            })
            expect(stderr).toBe('')
            expect(exitCode).toBe(0)
            expect(await ws.q.rows(`SELECT email, role FROM auth_user ORDER BY email`)).toEqual([
              { email: 'ahmed@northwind.example', role: 'member' },
              { email: 'ines@northwind.example', role: 'admin' },
            ])
            expect(await orgChart(ws)).toEqual(EXPECTED_ORG_CHART)
            expect(
              await ws.q.rows(
                `SELECT p.name AS project, u.email AS owner FROM projects p
                   JOIN auth_user u ON u.id = p.owner
                  ORDER BY p.name`
              )
            ).toEqual([
              { project: 'Atlas migration', owner: 'ines@northwind.example' },
              { project: 'Beacon onboarding', owner: 'ahmed@northwind.example' },
            ])
            const due = await ws.q.rows(`SELECT due FROM projects WHERE name = 'Atlas migration'`)
            expect(String(due[0]?.due)).toContain('2026-10-06')
            expect(await ws.q.rows(`SELECT DISTINCT created_by, updated_by FROM projects`)).toEqual(
              [{ created_by: 'system', updated_by: 'system' }]
            )
          })

          await test.step('CLI-SEED-036: an upsert replay keeps one row per employee and the same links', async () => {
            const before = await ws.q.rows(`SELECT email, id FROM employees ORDER BY email`)
            expect(
              (await seedWithEnv(ws, ['--table', 'employees', '--mode', 'upsert'])).exitCode
            ).toBe(0)
            expect(await ws.q.rows(`SELECT email, id FROM employees ORDER BY email`)).toEqual(
              before
            )
            expect(await orgChart(ws)).toEqual(EXPECTED_ORG_CHART)
          })

          await test.step('CLI-SEED-037: reseeding as Inès stamps both authorship columns with her id', async () => {
            const inesId = await accountId(ws, 'ines@northwind.example')
            const { exitCode } = await seedWithEnv(ws, [
              '--table',
              'projects',
              '--mode',
              'replace',
              '--as',
              'ines@northwind.example',
              '--today',
              '2026-09-24',
            ])
            expect(exitCode).toBe(0)
            expect(await ws.q.rows(`SELECT DISTINCT created_by, updated_by FROM projects`)).toEqual(
              [{ created_by: inesId, updated_by: inesId }]
            )
          })

          await test.step('CLI-SEED-038: a seeded account signs in', async () => {
            const server = await startCliWithConfigFile(ws.configPath, {
              port: 0,
              dataDir: ws.env.SOVRIUM_DATA_DIR,
              env: { ...ws.env, ...AUTH_ENV },
            })
            try {
              const response = await fetch(`${server.url}/api/auth/sign-in/email`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', Origin: server.url },
                body: JSON.stringify({ email: 'ahmed@northwind.example', password: SEED_PASSWORD }),
              })
              expect(response.status).toBe(200)
            } finally {
              await server.cleanup()
            }
          })

          await test.step('CLI-SEED-040: an owner email with no account is refused and writes nothing', async () => {
            const typo = await track(
              {
                'projects.yaml': `records:
    - key: atlas
      fields:
        name: Atlas migration
        owner: '@user:ines@northwnd.example'
  `,
              },
              { config: PEOPLE_CONFIG }
            )
            const { stderr, exitCode } = await seedWithEnv(typo, ['--table', 'projects'])
            expect(exitCode).toBe(1)
            expect(stderr).not.toContain('Unrecognised reference')
            expect(stderr).toContain('projects.yaml')
            expect(stderr).toContain('"owner"')
            expect(stderr).toContain('ines@northwnd.example')
            expect(await count(typo, 'projects')).toBe(0)
          })
        } finally {
          await Promise.all(opened.map((ws) => teardown(ws)))
        }
      }

      {
        const { ws } =
          await test.step('CLI-SEED-REGRESSION-2: an operator re-imports a source export that keeps its creation dates and authorship', async () => {
            const ws = await makeWorkspace(
              { 'campagnes.yaml': SEED_CAMPAGNES, 'programmes.yaml': SEED_PROGRAMMES },
              { config: IMPORT_CONFIG }
            )

            return { ws }
          })

        try {
          await test.step('CLI-SEED-030 + CLI-SEED-032: the first upsert keeps source dates and records the system as author', async () => {
            expect((await seed(ws, ['--mode', 'upsert'])).exitCode).toBe(0)
            const campagnes = await ws.q.rows(
              `SELECT code, created_at FROM campagnes ORDER BY code`
            )
            expect(campagnes.map((row) => [row.code, calendarDay(row.created_at)])).toEqual([
              ['recQ2x7Lp0aZ4nB1c', '2023-10-02'],
              ['recj4t7RWB2FN5Kd3', '2023-03-14'],
            ])
            expect(await ws.q.rows(`SELECT DISTINCT created_by FROM programmes`)).toEqual([
              { created_by: 'system' },
            ])
          })

          await test.step('CLI-SEED-034: a dry run of the replay does not claim to create rows', async () => {
            const { stdout } = await seed(ws, ['--mode', 'upsert', '--dry-run'])
            expect(stdout).toMatch(/would write 2 records \(mode: upsert\)/)
            expect(stdout).not.toMatch(/would create 2 records/)
          })

          await test.step('CLI-SEED-031: a replay after a source edit updates the field and keeps created_at', async () => {
            await writeFile(join(ws.seedDir, 'campagnes.yaml'), SEED_CAMPAGNES_EDITED, 'utf-8')
            expect((await seed(ws, ['--mode', 'upsert'])).exitCode).toBe(0)
            const rows = await ws.q.rows(
              `SELECT statut, created_at FROM campagnes WHERE code = 'recj4t7RWB2FN5Kd3'`
            )
            expect(rows.map((row) => [row.statut, calendarDay(row.created_at)])).toEqual([
              ['disabled', '2023-03-14'],
            ])
          })

          await test.step('CLI-SEED-033: if-empty writes created_at on insert as well', async () => {
            const fresh = await makeWorkspace(
              { 'campagnes.yaml': SEED_CAMPAGNES },
              { config: IMPORT_CONFIG }
            )
            try {
              expect((await seed(fresh)).exitCode).toBe(0)
              const rows = await fresh.q.rows(
                `SELECT created_at FROM campagnes WHERE code = 'recj4t7RWB2FN5Kd3'`
              )
              expect(rows.map((row) => calendarDay(row.created_at))).toEqual(['2023-03-14'])
            } finally {
              await teardown(fresh)
            }
          })

          await test.step('CLI-SEED-045: on a pinned host an undated seeded row is created on the pinned day, a dated one keeps its date, on both engines', async () => {
            for (const dialect of ['sqlite', 'postgres'] as const) {
              const pinned = await makeWorkspace(
                { 'campagnes.yaml': SEED_CAMPAGNES_UNSTAMPED },
                { config: IMPORT_CONFIG, dialect, testInfo }
              )
              try {
                const { exitCode, stderr } = await captureCliCommand(
                  'seed',
                  [pinned.configPath, '--today', '2026-09-24'],
                  { env: { ...pinned.env, SOVRIUM_DEV_CLOCK: '2026-09-24T10:00:00+02:00' } }
                )
                expect(exitCode, stderr).toBe(0)
                expect(await createdDays(pinned), dialect).toEqual([
                  ['recR3nTr33s2026aa', '2026-09-24'],
                  ['recj4t7RWB2FN5Kd3', '2023-03-14'],
                ])
              } finally {
                await teardown(pinned)
              }
            }
          })

          await test.step('CLI-SEED-046: on a pinned host a table counting its links is created on the pinned day too, on both engines', async () => {
            for (const dialect of ['sqlite', 'postgres'] as const) {
              const workshop = await makeWorkspace(WORKSHOP_SEED, {
                config: WORKSHOP_CONFIG,
                dialect,
                testInfo,
              })
              await writeAssets(workshop, ['lefevre-cuisine.png'])
              try {
                const { exitCode, stderr } = await captureCliCommand(
                  'seed',
                  [workshop.configPath, '--today', '2026-10-15'],
                  { env: { ...workshop.env, SOVRIUM_DEV_CLOCK: '2026-10-15T10:00:00Z' } }
                )
                expect(exitCode, stderr).toBe(0)
                const days = await Promise.all(
                  ['clients', 'quotes', 'site_visits'].map(async (table) =>
                    (await workshop.q.rows(`SELECT created_at FROM ${table}`)).map((row) =>
                      calendarDay(row.created_at)
                    )
                  )
                )
                expect(days.flat(), dialect).toEqual([
                  '2026-10-15',
                  '2026-10-15',
                  '2026-10-15',
                  '2026-10-15',
                ])
              } finally {
                await teardown(workshop)
              }
            }
          })
        } finally {
          await teardown(ws)
        }
      }

      {
        const { ws } =
          await test.step('CLI-SEED-REGRESSION-4: a template seeds an event with its photo wall and a start time that reads the same on every run', async () => {
            const ws = await makeWorkspace(
              {
                'events.yaml': `records:
      - key: jam
        fields:
          name: Design Review Jam
          photos:
            - '@asset:jam-wall.png'
            - '@asset:jam-crowd.png'
          starts_at: '{{today+13d 10:00}}'
    `,
              },
              { config: EVENTS_CONFIG }
            )
            await writeAssets(ws, ['jam-wall.png', 'jam-crowd.png'])
            return { ws }
          })

        try {
          const { exitCode } = await seedWithEnv(ws, ['--today', '2026-09-24'], { TZ: 'UTC' })
          expect(exitCode).toBe(0)
          const rows = await ws.q.rows(`SELECT photos, starts_at FROM events`)

          await test.step('CLI-SEED-042: both photos are stored', async () => {
            expect(attachmentKeys(rows[0]?.photos)).toHaveLength(2)
          })

          await test.step('CLI-SEED-043: the event starts on 7 October at 10:00', async () => {
            expect(String(rows[0]?.starts_at)).toMatch(/2026-10-07[T ]10:00/)
          })

          await test.step('CLI-SEED-047: an upsert replay stores the same keys and leaves the row unchanged', async () => {
            const replay = await seedWithEnv(ws, ['--mode', 'upsert', '--today', '2026-09-24'], {
              TZ: 'UTC',
            })
            expect(replay.exitCode, replay.stderr).toBe(0)
            expect(replay.stdout).toContain('events: created 0, updated 0, unchanged 1')
            const keys = attachmentKeys((await ws.q.rows(`SELECT photos FROM events`))[0]?.photos)
            expect(keys).toEqual(attachmentKeys(rows[0]?.photos))
          })

          await test.step('CLI-SEED-048: same-named files in two asset folders keep their own filename', async () => {
            const assetsDir = join(ws.seedDir, 'assets')
            await mkdir(join(assetsDir, 'wall'), { recursive: true })
            await mkdir(join(assetsDir, 'crowd'), { recursive: true })
            await writeFile(join(assetsDir, 'wall', 'photo.png'), ONE_PIXEL_PNG)
            await writeFile(
              join(assetsDir, 'crowd', 'photo.png'),
              Buffer.concat([ONE_PIXEL_PNG, Buffer.from([0])])
            )
            await writeFile(
              join(ws.seedDir, 'events.yaml'),
              jamPhotosSeed("['@asset:wall/photo.png', '@asset:crowd/photo.png']"),
              'utf-8'
            )
            expect((await seed(ws, ['--table', 'events', '--mode', 'replace'])).exitCode).toBe(0)
            const keys = attachmentKeys((await ws.q.rows(`SELECT photos FROM events`))[0]?.photos)
            expect(keys).toHaveLength(2)
            for (const key of keys) expect(key).toMatch(/^[0-9a-f-]{36}-photo\.png$/)
            expect(keys[0]).not.toBe(keys[1])

            await writeFile(
              join(ws.seedDir, 'events.yaml'),
              jamPhotosSeed("['@asset:../events.yaml']")
            )
            expect((await seed(ws, ['--table', 'events', '--mode', 'replace'])).exitCode).toBe(1)
          })
        } finally {
          await teardown(ws)
        }
      }

      {
        const { ws } =
          await test.step('CLI-SEED-REGRESSION-5: a publication seeds its covers into their own public bucket and a reader loads them', async () => {
            const ws = await makeWorkspace({ 'posts.yaml': COVER_SEED }, { config: COVERS_CONFIG })
            await writeAssets(ws, ['cover-config-file.png'])
            return { ws }
          })

        try {
          await test.step('CLI-SEED-024: the cover is seeded into the covers bucket', async () => {
            expect((await seed(ws, ['--table', 'posts'])).exitCode).toBe(0)
            const key = String((await ws.q.rows(`SELECT cover FROM posts`))[0]?.cover)
            const server = await startCliWithConfigFile(ws.configPath, {
              port: 0,
              dataDir: ws.env.SOVRIUM_DATA_DIR,
              env: { ...ws.env, ...AUTH_ENV },
            })
            try {
              expect((await fetch(`${server.url}/api/buckets/covers/files/${key}`)).status).toBe(
                200
              )
            } finally {
              await server.cleanup()
            }
          })
        } finally {
          await teardown(ws)
        }
      }

      {
        const ws = await makeWorkspace(
          { 'monitors.yaml': MONITORS_SEED },
          { config: MONITORS_CONFIG }
        )
        try {
          await test.step('CLI-SEED-049: a YAML list and map seed into json columns as structures', async () => {
            expect((await seed(ws)).exitCode).toBe(0)
            expect(await jsonShapes(ws)).toEqual([
              { recent: 'array', settings: 'object', first: 1, regions: 2 },
            ])
          })
        } finally {
          await teardown(ws)
        }
      }

      {
        const { ws } =
          await test.step('CLI-SEED-REGRESSION-6: an HR team imports a leave register with dates not known yet into PostgreSQL', async () => {
            const ws = await makeWorkspace(
              { 'leave_requests.yaml': LEAVE_SEED },
              { config: LEAVE_CONFIG, dialect: 'postgres', testInfo }
            )
            return { ws }
          })

        try {
          await test.step('CLI-SEED-044: the empty dates seed as null', async () => {
            expect((await seed(ws)).exitCode).toBe(0)
            const rows = await ws.q.rows(
              `SELECT returns_on, approved_at FROM leave_requests WHERE employee = 'Nadia Ferreira'`
            )
            expect(rows[0]?.returns_on).toBeNull()
            expect(rows[0]?.approved_at).toBeNull()
          })
        } finally {
          await teardown(ws)
        }
      }
    }
  )

  test(
    'CLI-SEED-042: a list of @asset tokens seeds every file into a multiple-attachments field',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(90_000)
      // GIVEN: an event whose photos are two files in seed/assets/, listed as
      // one `@asset:` token each
      const ws = await makeWorkspace(
        {
          'events.yaml': `records:
  - key: jam
    fields:
      name: Design Review Jam
      photos:
        - '@asset:jam-wall.png'
        - '@asset:jam-crowd.png'
`,
        },
        { config: EVENTS_CONFIG }
      )
      await writeAssets(ws, ['jam-wall.png', 'jam-crowd.png'])
      try {
        // WHEN: seed runs
        const { stderr, exitCode } = await seed(ws, ['--table', 'events'])

        // THEN: it succeeds, and the field holds two stored files, in order
        expect(stderr).not.toContain('malformed')
        expect(exitCode).toBe(0)
        const rows = await ws.q.rows(`SELECT photos FROM events WHERE name = 'Design Review Jam'`)
        const keys = attachmentKeys(rows[0]?.photos)
        expect(keys).toHaveLength(2)
        expect(keys[0]).toMatch(/jam-wall\.png$/)
        expect(keys[1]).toMatch(/jam-crowd\.png$/)
        expect(keys.join(' ')).not.toContain('@asset:')
      } finally {
        await teardown(ws)
      }
    }
  )

  test(
    'CLI-SEED-043: a relative date may carry a time of day, which is written as that time on the resolved day',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(90_000)
      // GIVEN: an event starting `{{today+6d 14:00}}` — six days out, at two in
      // the afternoon, whatever the clock reads when the seed runs
      const ws = await makeWorkspace(
        {
          'events.yaml': `records:
  - key: workshop
    fields:
      name: Migration Workshop
      starts_at: '{{today+6d 14:00}}'
`,
        },
        { config: EVENTS_CONFIG }
      )
      try {
        // WHEN: seed runs with the day pinned, in UTC
        const { stderr, exitCode } = await seedWithEnv(
          ws,
          ['--table', 'events', '--today', '2026-09-24'],
          { TZ: 'UTC' }
        )

        // THEN: the event starts on 30 September at 14:00, not at midnight and
        // not at the time the command happened to run
        expect(stderr).toBe('')
        expect(exitCode).toBe(0)
        const rows = await ws.q.rows(
          `SELECT starts_at FROM events WHERE name = 'Migration Workshop'`
        )
        expect(String(rows[0]?.starts_at)).toMatch(/2026-09-30[T ]14:00/)
      } finally {
        await teardown(ws)
      }
    }
  )

  test(
    'CLI-SEED-044: an empty string seeded into a date or a datetime stores null, on both engines',
    { tag: ['@spec', '@domain:cli'] },
    async ({}, testInfo) => {
      test.setTimeout(120_000)
      for (const dialect of ['sqlite', 'postgres'] as const) {
        // GIVEN: a seed file whose first request has no return date and no
        // sign-off yet, written as empty strings
        const ws = await makeWorkspace(
          { 'leave_requests.yaml': LEAVE_SEED },
          { config: LEAVE_CONFIG, dialect, testInfo }
        )
        try {
          // WHEN: the operator seeds it
          const { exitCode, stderr } = await seed(ws)

          // THEN: both rows land, and the empty values are null — not the empty text
          expect(stderr).not.toContain('invalid input syntax')
          expect(exitCode).toBe(0)
          const rows = await ws.q.rows(
            `SELECT employee, returns_on, approved_at FROM leave_requests WHERE employee = 'Nadia Ferreira'`
          )
          expect(rows).toHaveLength(1)
          expect(rows[0]?.returns_on).toBeNull()
          expect(rows[0]?.approved_at).toBeNull()

          // AND (control): the dated request keeps its date
          const dated = await ws.q.rows(
            `SELECT returns_on FROM leave_requests WHERE employee = 'Tomas Lindqvist'`
          )
          expect(calendarDay(dated[0]?.returns_on)).toBe('2026-10-23')
        } finally {
          await teardown(ws)
        }
      }
    }
  )

  test(
    'CLI-SEED-047: re-seeding a row in upsert mode with the same attachment file stores the same key, so the row is unchanged',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(90_000)
      // GIVEN: an event whose two photos are files in seed/assets/, already seeded in upsert mode
      const ws = await makeWorkspace(
        {
          'events.yaml': `records:
  - key: jam
    fields:
      name: Design Review Jam
      photos:
        - '@asset:jam-wall.png'
        - '@asset:jam-crowd.png'
`,
        },
        { config: EVENTS_CONFIG }
      )
      await writeAssets(ws, ['jam-wall.png', 'jam-crowd.png'])
      try {
        expect((await seed(ws, ['--mode', 'upsert'])).exitCode).toBe(0)
        const first = attachmentKeys(
          (await ws.q.rows(`SELECT photos FROM events WHERE name = 'Design Review Jam'`))[0]?.photos
        )

        // WHEN: the same seed runs again in upsert mode
        const { stdout, exitCode } = await seed(ws, ['--mode', 'upsert'])

        // THEN: the photos keep exactly the keys they had: a key depends on the row and the bytes, never on chance
        expect(exitCode).toBe(0)
        const second = attachmentKeys(
          (await ws.q.rows(`SELECT photos FROM events WHERE name = 'Design Review Jam'`))[0]?.photos
        )
        expect(first).toHaveLength(2)
        expect(second).toEqual(first)
        expect(stdout).toContain('events: created 0, updated 0, unchanged 1')

        // AND: the two photos, the same bytes in two slots, are still two stored files
        expect(new Set(second).size).toBe(2)
      } finally {
        await teardown(ws)
      }
    }
  )

  test(
    'CLI-SEED-048: an @asset reference into a folder of seed/assets stores the file under its own filename, the folder only telling same-named files apart',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(90_000)
      // GIVEN: two different files both named photo.png, in two folders of seed/assets/
      const ws = await makeWorkspace(
        {
          'events.yaml': `records:
  - key: jam
    fields:
      name: Design Review Jam
      photos:
        - '@asset:wall/photo.png'
        - '@asset:crowd/photo.png'
`,
        },
        { config: EVENTS_CONFIG }
      )
      const assetsDir = join(ws.seedDir, 'assets')
      await mkdir(join(assetsDir, 'wall'), { recursive: true })
      await mkdir(join(assetsDir, 'crowd'), { recursive: true })
      await writeFile(join(assetsDir, 'wall', 'photo.png'), ONE_PIXEL_PNG)
      await writeFile(
        join(assetsDir, 'crowd', 'photo.png'),
        Buffer.concat([ONE_PIXEL_PNG, Buffer.from([0])])
      )
      try {
        // WHEN: seed runs
        const { stderr, exitCode } = await seed(ws, ['--table', 'events'])

        // THEN: both files are stored, each under a key ending in its own filename, not the folder
        expect(exitCode, stderr).toBe(0)
        const keys = attachmentKeys(
          (await ws.q.rows(`SELECT photos FROM events WHERE name = 'Design Review Jam'`))[0]?.photos
        )
        expect(keys).toHaveLength(2)
        for (const key of keys) {
          expect(key).toMatch(/-photo\.png$/)
          expect(key).not.toContain('wall')
          expect(key).not.toContain('crowd')
        }
        expect(keys[0]).not.toBe(keys[1])

        // WHEN: a reference climbs out of seed/assets
        await writeFile(
          join(ws.seedDir, 'events.yaml'),
          `records:\n  - key: jam\n    fields:\n      name: Design Review Jam\n      photos:\n        - '@asset:../events.yaml'\n`,
          'utf-8'
        )
        const refused = await seed(ws, ['--table', 'events', '--mode', 'replace'])

        // THEN: it is refused, as any path outside seed/assets is
        expect(refused.exitCode).toBe(1)
      } finally {
        await teardown(ws)
      }
    }
  )

  test(
    'CLI-SEED-049: a json column seeded with a YAML list or map stores that structure, not its JSON text',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(90_000)
      // GIVEN: an uptime monitor whose `recent` json column the seed file
      // writes as a YAML list of check results, and whose `settings` it
      // writes as a YAML map
      const ws = await makeWorkspace(
        { 'monitors.yaml': MONITORS_SEED },
        { config: MONITORS_CONFIG }
      )
      try {
        // WHEN: the operator seeds it
        const { stderr, exitCode } = await seed(ws)
        expect(exitCode, stderr).toBe(0)

        // THEN: the columns hold a list and an object — the shape the records
        // API answers — not a string that happens to contain their JSON
        expect(await jsonShapes(ws)).toEqual([
          { recent: 'array', settings: 'object', first: 1, regions: 2 },
        ])
      } finally {
        await teardown(ws)
      }
    }
  )
})
