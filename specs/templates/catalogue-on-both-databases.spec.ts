/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { existsSync, readFileSync } from 'node:fs'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Database } from 'bun:sqlite'
import { Pool } from 'pg'
import { captureCliCommand, startCliWithConfigFile } from '@/specs/fixtures/cli'
import { expect, test } from '@/specs/fixtures/hermetic'
import { templateConfig, templatePath, templatesDir } from '@/specs/fixtures/templates'
import { createEmptyDatabase, dropReleasedBaseline } from '@/specs/helpers/released-baseline'

/**
 * Every template of the library works on both databases.
 *
 * User Story: US-TEMPLATES-CATALOGUE-ON-BOTH-DATABASES
 * Source: src/templates/catalog.json, src/templates/<slug>/
 *
 * Each template has specs of its own, and most of them run on SQLite alone. This
 * file asks one question of all of them: on an empty database of each kind, does
 * the template load, and does it hold the same records?
 *
 * The list comes from the catalogue, so a new template is covered with no edit
 * here. A template with samples is loaded with `sovrium seed`, which builds the
 * database first; one with none is started. A template is compared with ITSELF on
 * the other database, table by table, so no count is written in this file and a
 * change of samples never touches it. A table read in place from an outside
 * database is in neither, and needs no exception.
 */

const PASSWORD = 'Catalogue-Check-Password-2026'

/** How many templates load at the same time: each is one or two child processes. */
const AT_ONCE = 4

/** Every entry of the catalogue, by slug. */
const catalogueSlugs = (): readonly string[] =>
  Object.keys(JSON.parse(readFileSync(join(templatesDir(), 'catalog.json'), 'utf8')) as object)

/** The second entry file a template may ship for PostgreSQL, or `undefined`. */
const postgresConfig = (slug: string): string | undefined => {
  const path = templatePath(slug, 'app.postgres.yaml')
  return existsSync(path) ? path : undefined
}

/** The records of each table, by table name. */
type Counts = Readonly<Record<string, number>>

/** What one database holds once a template was loaded on it, or why it was not. */
type Outcome = { readonly counts: Counts } | { readonly error: string }

/** Bring one template up on one empty database; answers the command's own error, if any. */
async function load(
  slug: string,
  configPath: string,
  databaseUrl: string,
  dataDir: string
): Promise<string | undefined> {
  const env = {
    SOVRIUM_DATA_DIR: dataDir,
    DATABASE_URL: databaseUrl,
    AUTH_SECRET: 'template-catalogue-auth-secret-0123456789',
    SOVRIUM_SEED_PASSWORD: PASSWORD,
    SMTP_HOST: '',
  }
  if (!existsSync(templatePath(slug, 'seed'))) {
    try {
      const server = await startCliWithConfigFile(configPath, { port: 0, dataDir, env })
      await server.cleanup()
      return undefined
    } catch (error) {
      return `did not start: ${String(error)}`
    }
  }
  const seeded = await captureCliCommand('seed', [configPath], { env, timeout: 90_000 })
  return seeded.exitCode === 0
    ? undefined
    : `sovrium seed exited ${seeded.exitCode}: ${seeded.stderr.trim() || seeded.stdout.trim()}`
}

/**
 * The app's own tables in a SQLite file. The engine's are told by their prefix:
 * `auth_`, `system_`, and `fts__` for the search index PostgreSQL keeps otherwise.
 */
const countSqlite = (path: string): Counts => {
  const database = new Database(path, { readonly: true })
  try {
    const tables = database
      .query<{ name: string }, []>(
        `SELECT name FROM sqlite_master WHERE type = 'table'
         AND name NOT GLOB 'sqlite_*' AND name NOT GLOB 'auth_*'
         AND name NOT GLOB 'system_*' AND name NOT GLOB 'fts__*' AND name NOT GLOB '__drizzle*' ORDER BY name`
      )
      .all()
    return Object.fromEntries(
      tables.map(({ name }) => [
        name,
        Number(
          database.query<{ n: number }, []>(`SELECT COUNT(*) AS n FROM "${name}"`).get()?.n ?? 0
        ),
      ])
    )
  } finally {
    database.close()
  }
}

/** The app's own tables in PostgreSQL: the engine's are in schemas of their own. */
const countPostgres = async (databaseUrl: string): Promise<Counts> => {
  const pool = new Pool({ connectionString: databaseUrl, max: 1 })
  try {
    const tables = await pool.query<{ name: string }>(
      `SELECT tablename AS name FROM pg_tables WHERE schemaname = 'public' ORDER BY tablename`
    )
    const counts: Record<string, number> = {}
    for (const { name } of tables.rows) {
      const counted = await pool.query<{ n: number }>(`SELECT COUNT(*)::int AS n FROM "${name}"`)
      counts[name] = Number(counted.rows[0]?.n ?? 0)
    }
    return counts
  } finally {
    await pool.end()
  }
}

/** Load a template on an empty SQLite file and count what it holds. */
async function onSqlite(slug: string): Promise<Outcome> {
  const dataDir = await mkdtemp(join(tmpdir(), `sovrium-catalogue-${slug}-`))
  try {
    const path = join(dataDir, 'database.db')
    const error = await load(slug, templateConfig(slug), `file:${path}`, dataDir)
    return error === undefined ? { counts: countSqlite(path) } : { error }
  } finally {
    await rm(dataDir, { recursive: true, force: true })
  }
}

/** Load a template on an empty PostgreSQL database and count what it holds. */
async function onPostgres(slug: string, configPath: string): Promise<Outcome> {
  const dataDir = await mkdtemp(join(tmpdir(), `sovrium-catalogue-${slug}-pg-`))
  const databaseUrl = await createEmptyDatabase()
  try {
    const error = await load(slug, configPath, databaseUrl, dataDir)
    return error === undefined ? { counts: await countPostgres(databaseUrl) } : { error }
  } finally {
    await dropReleasedBaseline(databaseUrl)
    await rm(dataDir, { recursive: true, force: true })
  }
}

/** One line per table whose count differs, or that only one database has. */
const differences = (sqlite: Counts, postgres: Counts): readonly string[] =>
  [...new Set([...Object.keys(sqlite), ...Object.keys(postgres)])]
    .filter((table) => sqlite[table] !== postgres[table])
    .map(
      (table) =>
        `${table} holds ${sqlite[table] ?? 'no table'} on SQLite and ${postgres[table] ?? 'no table'} on PostgreSQL`
    )

/** What is wrong with one template under one entry file, each line naming it. */
async function problemsOf(slug: string, configPath: string): Promise<readonly string[]> {
  const [sqlite, postgres] = await Promise.all([onSqlite(slug), onPostgres(slug, configPath)])
  const entry = `${slug} (${configPath})`
  if ('error' in sqlite || 'error' in postgres) {
    return [
      ...('error' in sqlite ? [`${slug} on SQLite: ${sqlite.error}`] : []),
      ...('error' in postgres ? [`${entry} on PostgreSQL: ${postgres.error}`] : []),
    ]
  }
  const records = Object.values(sqlite.counts).reduce((sum, count) => sum + count, 0)
  return [
    // Two empty databases hold the same counts: samples that loaded nothing are a failure too.
    ...(existsSync(templatePath(slug, 'seed')) && records === 0
      ? [`${slug}: its samples loaded no record`]
      : []),
    ...differences(sqlite.counts, postgres.counts).map((line) => `${entry}: ${line}`),
  ]
}

/** Every template named, a few at a time, loads on both databases with the same records. */
async function expectTheSameOnBothDatabases(
  entries: readonly { readonly slug: string; readonly configPath: string }[]
): Promise<void> {
  expect(entries.length, 'the catalogue names no template to check').toBeGreaterThan(0)
  const waiting = [...entries]
  const problems: string[] = []
  const worker = async (): Promise<void> => {
    for (let entry = waiting.shift(); entry !== undefined; entry = waiting.shift()) {
      problems.push(...(await problemsOf(entry.slug, entry.configPath)))
    }
  }
  await Promise.all(Array.from({ length: AT_ONCE }, worker))
  expect(problems.toSorted().join('\n\n'), 'templates that do not load alike').toBe('')
}

const everyTemplate = () =>
  catalogueSlugs().map((slug) => ({ slug, configPath: templateConfig(slug) }))

const everyPostgresEntry = () =>
  catalogueSlugs().flatMap((slug) => {
    const configPath = postgresConfig(slug)
    return configPath === undefined ? [] : [{ slug, configPath }]
  })

test.describe('US-TEMPLATES-CATALOGUE-ON-BOTH-DATABASES: every template works on both databases', () => {
  test.setTimeout(300_000)

  test(
    'APP-TEMPLATES-CATALOGUE-001: every template of the catalogue loads on an empty SQLite and an empty PostgreSQL database, with the same number of records in each table',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: every template the catalogue names, and an empty database of each kind for it
      // WHEN: its samples are loaded, or the app is started when it has none
      // THEN: both work, and each table holds as many records on one as on the other
      await expectTheSameOnBothDatabases(everyTemplate())
    }
  )

  test(
    'APP-TEMPLATES-CATALOGUE-002: a template that ships a second entry file for PostgreSQL loads from it, with the same number of records in each table as its first one on SQLite',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: every template that ships an app.postgres.yaml beside its app.yaml
      // WHEN: its samples are loaded from that file on an empty PostgreSQL database
      // THEN: it works, and each table holds as many records as app.yaml gives on SQLite
      await expectTheSameOnBothDatabases(everyPostgresEntry())
    }
  )

  test(
    'APP-TEMPLATES-CATALOGUE-REGRESSION: the whole library loads on both databases with the same records',
    { tag: ['@regression', '@domain:templates'] },
    async () => {
      await test.step('APP-TEMPLATES-CATALOGUE-001: every template, from its app.yaml', async () => {
        await expectTheSameOnBothDatabases(everyTemplate())
      })

      await test.step('APP-TEMPLATES-CATALOGUE-002: from its app.postgres.yaml, when it has one', async () => {
        await expectTheSameOnBothDatabases(everyPostgresEntry())
      })
    }
  )
})
