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
import { captureCliCommand } from '@/specs/fixtures/cli'
import { SqliteTestManager } from '@/specs/fixtures/database'
import { getTemplateManager, generateTestDatabaseName } from '@/specs/fixtures/server'

/**
 * E2E Tests for the author a seed record names
 *
 * Source: docs/user-stories/as-developer/cli/seeding-data/record-authors.md
 *
 * A seed writes its rows as one actor, the system or the `--as` account, unless
 * a record names its author with `created_by: '@user:<email>'`, written on
 * insert to the row's `created-by` and `updated-by` fields; an unknown email
 * refuses the file; any other author value is skipped with a warning.
 *
 * A sub-story of US-CLI-SEEDING-DATA. The workspace helpers mirror the ones in
 * specs/cli/seeding-data/scoped-and-repeated-runs.spec.ts.
 *
 * Who wrote a row is compared with the row's own `owner`, a `user` field the
 * same `@user:` email fills, so no assertion depends on how either engine
 * names its account table.
 *
 * No `serverMode`: like every file under specs/cli, this one drives the CLI as
 * a child process.
 */

// ─── Workspace ───────────────────────────────────────────────────────────────

type Dialect = 'sqlite' | 'postgres'

const DIALECTS: readonly Dialect[] = ['sqlite', 'postgres']

/** Query surface shared by both dialects. */
interface Queryable {
  rows: (sql: string) => Promise<readonly Record<string, unknown>[]>
  close: () => Promise<void>
}

interface Workspace {
  readonly dir: string
  readonly configPath: string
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

/** The secret a config with `auth` needs to seed accounts. */
const AUTH_SECRET = 'seed-authors-spec-auth-secret-at-least-16-chars'

/** A project directory with the studio config, `seedFiles` under `seed/`, on `dialect`. */
const makeWorkspace = async (
  seedFiles: Readonly<Record<string, string>>,
  dialect: Dialect,
  testInfo: { readonly workerIndex: number }
): Promise<Workspace> => {
  const dir = await mkdtemp(join(tmpdir(), 'sovrium-seed-authors-'))
  const configPath = join(dir, 'app.yaml')
  await writeFile(configPath, STUDIO_CONFIG, 'utf-8')
  await writeSeedFiles({ dir }, seedFiles)

  const dataDir = join(dir, '.sovrium')
  await mkdir(dataDir, { recursive: true })

  if (dialect === 'postgres') {
    const templateManager = await getTemplateManager()
    const databaseUrl = await templateManager.duplicateTemplate(generateTestDatabaseName(testInfo))
    return {
      dir,
      configPath,
      env: { DATABASE_URL: databaseUrl, SOVRIUM_DATA_DIR: dataDir, AUTH_SECRET },
      q: await postgresQueryable(databaseUrl),
    }
  }

  const dbPath = join(dataDir, 'database.db')
  return {
    dir,
    configPath,
    env: { DATABASE_URL: `file:${dbPath}`, SOVRIUM_DATA_DIR: dataDir, AUTH_SECRET },
    q: sqliteQueryable(dbPath),
  }
}

/** (Re)write seed files, so a test can edit a file between two runs. */
const writeSeedFiles = async (
  ws: { readonly dir: string },
  seedFiles: Readonly<Record<string, string>>
): Promise<void> => {
  const seedDir = join(ws.dir, 'seed')
  await mkdir(seedDir, { recursive: true })
  await Promise.all(
    Object.entries(seedFiles).map(([name, body]) => writeFile(join(seedDir, name), body, 'utf-8'))
  )
}

const teardown = async (ws: Workspace): Promise<void> => {
  await ws.q.close()
  await rm(ws.dir, { recursive: true, force: true })
}

const seed = (ws: Workspace, args: readonly string[] = []) =>
  captureCliCommand('seed', [ws.configPath, ...args], { env: ws.env })

/** Row count, a table that does not exist reading as zero rows (both dialects' wording). */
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

// ─── Fixtures: a design studio whose apps are owned by two members ───────────

/**
 * A design studio's client apps. `owner` is a `user` field the same `@user:`
 * email fills, so each row's expected author is read off the row itself;
 * `created_by` and `updated_by` are the two authorship fields a seed stamps.
 */
const STUDIO_CONFIG = `name: studio-apps
auth:
  strategies:
    - type: emailAndPassword
tables:
  - id: 1
    name: apps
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
`

/** Camille and Ines, the studio's two members, created by the seed itself. */
const STUDIO_USERS = `users:
  - email: camille@studio.example
    name: Camille Laurent
    role: member
    password: 'Atelier-Lumiere-2026!'
  - email: ines@studio.example
    name: Ines Carvalho
    role: member
    password: 'Quai-Des-Brumes-2026!'
`

/**
 * Three apps: one Camille authored, one Ines authored, and one naming no author,
 * which the run's own actor writes.
 */
const AUTHORED_APPS = `records:
  - key: atelier
    fields:
      name: Atelier booking
      owner: '@user:camille@studio.example'
      created_by: '@user:camille@studio.example'
  - key: brasserie
    fields:
      name: Brasserie menu
      owner: '@user:ines@studio.example'
      created_by: '@user:ines@studio.example'
  - key: kiosk
    fields:
      name: Kiosk signage
`

/** Each app with its owner and its two authorship columns, by name. */
const authorship = (ws: Workspace) =>
  ws.q.rows(`SELECT name, owner, created_by, updated_by FROM apps ORDER BY name`)

test.describe('US-CLI-SEEDING-DATA-RECORD-AUTHORS: a seed record names its author', () => {
  test(
    "CLI-SEED-AUTHORS-001: created_by '@user:<email>' writes that account as the row's created-by and updated-by on insert, and a row naming no author keeps the system, on both engines",
    { tag: ['@spec', '@domain:cli'] },
    async ({}, testInfo) => {
      test.setTimeout(180_000)
      for (const dialect of DIALECTS) {
        // GIVEN: two members seeded from users.yaml, and three apps, two of
        // them naming their author
        const ws = await makeWorkspace(
          { 'users.yaml': STUDIO_USERS, 'apps.yaml': AUTHORED_APPS },
          dialect,
          testInfo
        )
        try {
          // WHEN: seed runs with no --as
          const { exitCode, stderr } = await seed(ws)

          // THEN: it succeeds, and each authored app carries its author, the
          // account its owner names, in both authorship columns
          expect(exitCode, `${dialect}: ${stderr}`).toBe(0)
          const rows = await authorship(ws)
          expect(
            rows.map((row) => row['name']),
            dialect
          ).toEqual(['Atelier booking', 'Brasserie menu', 'Kiosk signage'])
          const [atelier, brasserie, kiosk] = rows
          for (const row of [atelier, brasserie]) {
            expect(typeof row?.['owner'], dialect).toBe('string')
            expect(row?.['created_by'], dialect).toBe(row?.['owner'])
            expect(row?.['updated_by'], dialect).toBe(row?.['owner'])
          }
          expect(atelier?.['created_by'], dialect).not.toBe(brasserie?.['created_by'])

          // AND: the app naming no author is written by the run
          expect(kiosk?.['created_by'], dialect).toBe('system')
          expect(kiosk?.['updated_by'], dialect).toBe('system')
        } finally {
          await teardown(ws)
        }
      }
    }
  )

  test(
    'CLI-SEED-AUTHORS-002: a record that names its author keeps it under --as, while the rows naming none take the --as account',
    { tag: ['@spec', '@domain:cli'] },
    async ({}, testInfo) => {
      test.setTimeout(120_000)
      // GIVEN: the same studio data set
      const ws = await makeWorkspace(
        { 'users.yaml': STUDIO_USERS, 'apps.yaml': AUTHORED_APPS },
        'sqlite',
        testInfo
      )
      try {
        // WHEN: seed runs as Ines
        const { exitCode, stderr } = await seed(ws, ['--as', 'ines@studio.example'])

        // THEN: Camille's app is still Camille's
        expect(exitCode, stderr).toBe(0)
        const [atelier, brasserie, kiosk] = await authorship(ws)
        expect(atelier?.['created_by']).toBe(atelier?.['owner'])
        expect(atelier?.['updated_by']).toBe(atelier?.['owner'])

        // AND: the app naming no author is Ines's, the --as account, the one
        // her own app names
        expect(kiosk?.['created_by']).toBe(brasserie?.['owner'])
        expect(kiosk?.['updated_by']).toBe(brasserie?.['owner'])
      } finally {
        await teardown(ws)
      }
    }
  )

  test(
    'CLI-SEED-AUTHORS-003: an author naming no account exits 1, naming the file, the record, the field and the email, and writes nothing',
    { tag: ['@spec', '@domain:cli'] },
    async ({}, testInfo) => {
      test.setTimeout(90_000)
      // GIVEN: an app authored by a misspelling of Camille's email
      const ws = await makeWorkspace(
        {
          'users.yaml': STUDIO_USERS,
          'apps.yaml': `records:
  - key: atelier
    fields:
      name: Atelier booking
      created_by: '@user:camile@studio.example'
`,
        },
        'sqlite',
        testInfo
      )
      try {
        // WHEN: seed runs
        const { exitCode, stderr } = await seed(ws)

        // THEN: it refuses, naming where the email was written and the email
        expect(exitCode).toBe(1)
        expect(stderr).toContain('apps.yaml')
        expect(stderr).toContain('atelier')
        expect(stderr).toContain('"created_by"')
        expect(stderr).toContain('camile@studio.example')

        // AND: no app was written
        expect(await count(ws, 'apps')).toBe(0)
      } finally {
        await teardown(ws)
      }
    }
  )

  test(
    'CLI-SEED-AUTHORS-004: any other author value is skipped with a warning naming the file, the record and the field, and the row is written with the engine author',
    { tag: ['@spec', '@domain:cli'] },
    async ({}, testInfo) => {
      test.setTimeout(90_000)
      // GIVEN: an app whose created_by is a plain name, and one whose
      // updated_by names an account
      const ws = await makeWorkspace(
        {
          'users.yaml': STUDIO_USERS,
          'apps.yaml': `records:
  - key: atelier
    fields:
      name: Atelier booking
      created_by: Camille Laurent
  - key: brasserie
    fields:
      name: Brasserie menu
      updated_by: '@user:ines@studio.example'
`,
        },
        'sqlite',
        testInfo
      )
      try {
        // WHEN: seed runs
        const { exitCode, stdout, stderr } = await seed(ws)
        const output = `${stdout}\n${stderr}`

        // THEN: it succeeds, and says what it skipped, where
        expect(exitCode, output).toBe(0)
        const warnings = output.split('\n').filter((line) => line.includes('skipped'))
        expect(
          warnings.some(
            (line) =>
              line.includes('apps.yaml') && line.includes('atelier') && line.includes('created_by')
          ),
          output
        ).toBe(true)
        expect(
          warnings.some(
            (line) =>
              line.includes('apps.yaml') &&
              line.includes('brasserie') &&
              line.includes('updated_by')
          ),
          output
        ).toBe(true)

        // AND: both rows are written by the run's own actor
        expect(
          await ws.q.rows(`SELECT name, created_by, updated_by FROM apps ORDER BY name`)
        ).toEqual([
          { name: 'Atelier booking', created_by: 'system', updated_by: 'system' },
          { name: 'Brasserie menu', created_by: 'system', updated_by: 'system' },
        ])
      } finally {
        await teardown(ws)
      }
    }
  )

  test(
    'CLI-SEED-AUTHORS-005: an upsert replay that matches an existing row leaves its author unchanged and warns about nothing',
    { tag: ['@spec', '@domain:cli'] },
    async ({}, testInfo) => {
      test.setTimeout(120_000)
      // GIVEN: the studio seeded once, Camille authoring the atelier app
      const ws = await makeWorkspace(
        { 'users.yaml': STUDIO_USERS, 'apps.yaml': AUTHORED_APPS },
        'sqlite',
        testInfo
      )
      try {
        expect((await seed(ws)).exitCode).toBe(0)
        const [before] = await authorship(ws)
        expect(before?.['created_by']).toBe(before?.['owner'])

        // WHEN: the file now says Ines wrote it, and it is replayed in upsert mode
        await writeSeedFiles(ws, {
          'apps.yaml': AUTHORED_APPS.replace(
            "created_by: '@user:camille@studio.example'",
            "created_by: '@user:ines@studio.example'"
          ),
        })
        const { exitCode, stdout, stderr } = await seed(ws, ['--mode', 'upsert'])

        // THEN: the row keeps Camille as its author, as created_at keeps its
        // date: a row is created once
        expect(exitCode, stderr).toBe(0)
        const [after] = await authorship(ws)
        expect(after?.['created_by']).toBe(before?.['created_by'])
        expect(`${stdout}\n${stderr}`).not.toContain('skipped')
      } finally {
        await teardown(ws)
      }
    }
  )

  test(
    'CLI-SEED-AUTHORS-REGRESSION: a studio seeds apps owned by two members, under --as, and replays them unchanged',
    { tag: ['@regression', '@domain:cli'] },
    async ({}, testInfo) => {
      test.setTimeout(240_000)
      const ws = await makeWorkspace(
        { 'users.yaml': STUDIO_USERS, 'apps.yaml': AUTHORED_APPS },
        'sqlite',
        testInfo
      )
      try {
        await test.step('CLI-SEED-AUTHORS-001: each authored app carries its author in both columns', async () => {
          expect((await seed(ws)).exitCode).toBe(0)
          const [atelier, brasserie, kiosk] = await authorship(ws)
          for (const row of [atelier, brasserie]) {
            expect(row?.['created_by']).toBe(row?.['owner'])
            expect(row?.['updated_by']).toBe(row?.['owner'])
          }
          expect(kiosk?.['created_by']).toBe('system')
        })

        await test.step('CLI-SEED-AUTHORS-005: an upsert replay keeps every author and warns about nothing', async () => {
          const before = await authorship(ws)
          const { exitCode, stdout, stderr } = await seed(ws, ['--mode', 'upsert'])
          expect(exitCode, stderr).toBe(0)
          expect(await authorship(ws)).toEqual(before)
          expect(`${stdout}\n${stderr}`).not.toContain('skipped')
        })

        await test.step('CLI-SEED-AUTHORS-002: under --as, a named author wins and the others take the account', async () => {
          const { exitCode, stderr } = await seed(ws, [
            '--mode',
            'replace',
            '--as',
            'ines@studio.example',
          ])
          expect(exitCode, stderr).toBe(0)
          const [atelier, brasserie, kiosk] = await authorship(ws)
          expect(atelier?.['created_by']).toBe(atelier?.['owner'])
          expect(kiosk?.['created_by']).toBe(brasserie?.['owner'])
        })

        await test.step('CLI-SEED-AUTHORS-004: a plain author value is skipped with a warning', async () => {
          await writeSeedFiles(ws, {
            'apps.yaml': AUTHORED_APPS.replace(
              "created_by: '@user:camille@studio.example'",
              'created_by: Camille Laurent'
            ),
          })
          const { exitCode, stdout, stderr } = await seed(ws, ['--mode', 'replace'])
          expect(exitCode, stderr).toBe(0)
          expect(`${stdout}\n${stderr}`).toContain('skipped')
          const [atelier] = await authorship(ws)
          expect(atelier?.['created_by']).toBe('system')
        })

        await test.step('CLI-SEED-AUTHORS-003: an author naming no account refuses the file', async () => {
          await writeSeedFiles(ws, {
            'apps.yaml': AUTHORED_APPS.replace(
              "created_by: '@user:camille@studio.example'",
              "created_by: '@user:camile@studio.example'"
            ),
          })
          const { exitCode, stderr } = await seed(ws, ['--mode', 'replace'])
          expect(exitCode).toBe(1)
          expect(stderr).toContain('camile@studio.example')
        })
      } finally {
        await teardown(ws)
      }
    }
  )
})
