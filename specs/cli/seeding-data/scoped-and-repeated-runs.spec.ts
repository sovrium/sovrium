/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test } from '@/specs/fixtures'
import { captureCliCommand, startCliWithConfigFile } from '@/specs/fixtures/cli'
import { SqliteTestManager } from '@/specs/fixtures/database'
import { makeTestPng } from '@/specs/fixtures/image'
import { installEnvOf } from '@/specs/fixtures/install-env'
import { getTemplateManager, generateTestDatabaseName } from '@/specs/fixtures/server'
import type { AppEncoded } from '@/domain/models/app'
import type { ScenePerson, TenantAppOptions, TenantScene } from '@/specs/fixtures/organizations'

/**
 * E2E Tests for Scoped and Repeated Seed Runs
 *
 * Source: docs/user-stories/as-developer/cli/seeding-data/scoped-and-repeated-runs.md
 *
 * What `sovrium seed` does when a data set is seeded one table at a time
 * (`--table`) or replayed (`--mode upsert`): a translatable merge key matches
 * the row it identifies, a reference into a table seeded by an earlier run is
 * looked up on that file's `mergeOn`, a many-to-many link never closes a
 * dependency cycle, and a file outside `--table` is read for its keys only.
 *
 * A sub-story of US-CLI-SEEDING-DATA. The workspace helpers mirror the ones in
 * specs/cli/seeding-data.spec.ts.
 *
 * Every criterion that touches the database runs on BOTH engines: a
 * translatable value is JSON text on SQLite and jsonb on PostgreSQL, which is
 * exactly where a merge key bound as a parameter diverges.
 *
 * An app serving customer organisations seeds one of them at a time
 * (`--organization <id>`, -011 to -014). An organisation needs an owner with an
 * account, so those four run beside a server, on the database it serves.
 *
 * Records of which only some carry their number (-015 to -017) are numbered by
 * one rule on both engines, whichever road brings them: a load, a second one, an
 * import of the person's own list.
 *
 * No `serverMode`: like every file under specs/cli, this one drives the CLI as
 * a child process and boots its own server with `startCliWithConfigFile`.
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

/** The secret a config with `auth` needs to boot and to seed. */
const AUTH_SECRET = 'seed-runs-spec-auth-secret-at-least-16-chars'

/** A project directory with `config` as its `app.yaml`, `seedFiles` under `seed/`, on `dialect`. */
const makeWorkspace = async (
  config: string,
  seedFiles: Readonly<Record<string, string>>,
  dialect: Dialect,
  testInfo: { readonly workerIndex: number }
): Promise<Workspace> => {
  const dir = await mkdtemp(join(tmpdir(), 'sovrium-seed-runs-'))
  const configPath = join(dir, 'app.yaml')
  await writeFile(configPath, config, 'utf-8')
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

/** A stored translatable value as a map: JSON text on SQLite, an object on PostgreSQL. */
const languageMap = (raw: unknown): unknown => (typeof raw === 'string' ? JSON.parse(raw) : raw)

/** The output of one CLI run, for an assertion message that shows why it failed. */
const said = (run: { readonly stdout: string; readonly stderr: string }): string =>
  `${run.stdout}\n${run.stderr}`

// ─── Fixtures: a translatable merge key (one table) ──────────────────────────

const LANGUAGES_YAML = `languages:
  default: en
  supported:
    - { code: en, locale: en-GB, label: English }
    - { code: fr, locale: fr-FR, label: Français }
`

/** Job pages whose slug is translatable and unique within each language. */
const JOBS_CONFIG = `name: seed-translatable-merge
${LANGUAGES_YAML}tables:
  - id: 1
    name: jobs
    fields:
      - { id: 1, name: slug, type: single-line-text, translatable: true, required: true, unique: true }
      - { id: 2, name: title, type: single-line-text, translatable: true, required: true }
`

/** One job, merged on its translatable slug. */
const jobsSeed = (frenchTitle: string): string => `mergeOn: [slug]
records:
  - key: crm
    fields:
      slug: { en: crm, fr: gestion-clients }
      title: { en: Run your CRM, fr: ${frenchTitle} }
`

// ─── Fixtures: a reference into a table seeded by an earlier run ─────────────

/**
 * `jobs` carries a translatable unique `slug` beside a plain unique `code`;
 * `apps` points at a job. Seeding `jobs` and `apps` in two `--table` runs makes
 * the second run look the job up in the database.
 */
const JOBS_AND_APPS_CONFIG = `name: seed-cross-run-reference
${LANGUAGES_YAML}tables:
  - id: 1
    name: jobs
    fields:
      - { id: 1, name: slug, type: single-line-text, translatable: true, required: true, unique: true }
      - { id: 2, name: title, type: single-line-text, translatable: true, required: true }
      - { id: 3, name: code, type: single-line-text, required: true, unique: true }
  - id: 2
    name: apps
    fields:
      - { id: 1, name: slug, type: single-line-text, required: true, unique: true }
      - { id: 2, name: job, type: relationship, relatedTable: jobs, relationType: many-to-one }
`

/** The CRM job, with or without the `mergeOn: [code]` header. */
const crmJobSeed = (
  withMergeOn: boolean
): string => `${withMergeOn ? 'mergeOn: [code]\n' : ''}records:
  - key: crm
    fields:
      code: crm
      slug: { en: crm, fr: gestion-clients }
      title: { en: Run your CRM, fr: Votre CRM }
`

const CRM_APP_SEED = `mergeOn: [slug]
records:
  - key: crm-app
    fields:
      slug: crm-app
      job: '@jobs.crm'
`

/** The id of the CRM job, and the job the CRM app points at, as strings. */
const crmLink = async (ws: Workspace): Promise<{ jobId: string; appJob: string }> => {
  const jobs = await ws.q.rows(`SELECT id FROM jobs WHERE code = 'crm'`)
  const apps = await ws.q.rows(`SELECT job FROM apps WHERE slug = 'crm-app'`)
  return { jobId: String(jobs[0]?.id), appJob: String(apps[0]?.job) }
}

// ─── Fixtures: a many-to-many on one side, a many-to-one on the other ────────

/**
 * `jobs.apps` is a many-to-many to `apps`, and `apps.job` a many-to-one back to
 * `jobs`. Rows first (jobs, then apps), junction rows last, is a write order
 * that leaves no link dangling.
 */
const MIXED_LINKS_CONFIG = `name: seed-mixed-links
auth:
  strategies:
    - type: emailAndPassword
tables:
  - id: 1
    name: jobs
    permissions:
      read: all
    fields:
      - { id: 1, name: title, type: single-line-text, required: true }
      - { id: 2, name: apps, type: relationship, relatedTable: apps, relationType: many-to-many }
  - id: 2
    name: apps
    permissions:
      read: all
    fields:
      - { id: 1, name: slug, type: single-line-text, required: true, unique: true }
      - { id: 2, name: job, type: relationship, relatedTable: jobs, relationType: many-to-one }
`

const MIXED_LINKS_SEEDS = {
  'jobs.yaml': `mergeOn: [title]
records:
  - key: crm
    fields:
      title: CRM
      apps: ['@apps.crm-app']
`,
  'apps.yaml': `records:
  - key: crm-app
    fields:
      slug: crm-app
      job: '@jobs.crm'
`,
}

/** The ids a record's link field lists, whether the API answers ids or `{ id }` objects. */
const linkedIds = (value: unknown): readonly string[] =>
  (Array.isArray(value) ? value : []).map((entry) =>
    typeof entry === 'object' && entry !== null && 'id' in entry
      ? String((entry as { id: unknown }).id)
      : String(entry)
  )

// ─── Fixtures: a file outside `--table`, and the `\` escape ──────────────────

const NOTES_AND_TAGS_CONFIG = `name: seed-scope-and-escape
tables:
  - id: 1
    name: notes
    fields:
      - { id: 1, name: title, type: single-line-text, required: true }
      - { id: 2, name: body, type: long-text }
  - id: 2
    name: tags
    fields:
      - { id: 1, name: name, type: single-line-text, required: true }
`

/** A note whose body carries a loop expression, not a date token, unescaped. */
const MALFORMED_NOTES_SEED = `records:
  - key: loop
    fields:
      title: Loop
      body: 'Set {{item.name}} on each row'
`

const TAGS_SEED = `records:
  - key: ops
    fields:
      name: ops
`

/** The same loop expressions, escaped with a leading backslash. */
const ESCAPED_NOTES_SEED = `records:
  - key: placeholder
    fields:
      title: Placeholder
      body: '\\{{item.name}}'
  - key: sentence
    fields:
      title: Sentence
      body: '\\Set {{item.name}} on each row'
`

// ─── Criteria ────────────────────────────────────────────────────────────────
//
// Each criterion is one `expect*` helper, called by its @spec test and by a
// step of the file's regression, so the two can never drift apart.

type WorkerInfo = { readonly workerIndex: number }

/** CLI-SEED-RUNS-001: an upsert replay on a translatable merge key leaves the row unchanged. */
async function expectTranslatableMergeKeyReplayUnchanged(testInfo: WorkerInfo): Promise<void> {
  for (const dialect of DIALECTS) {
    // GIVEN: a job merged on its translatable slug, seeded once in upsert mode
    const ws = await makeWorkspace(
      JOBS_CONFIG,
      { 'jobs.yaml': jobsSeed('Votre CRM') },
      dialect,
      testInfo
    )
    try {
      const first = await seed(ws, ['--mode', 'upsert'])
      expect(first.exitCode, `${dialect}: ${said(first)}`).toBe(0)

      // WHEN: the same file is replayed
      const replay = await seed(ws, ['--mode', 'upsert'])

      // THEN: the replay matched the row the per-language unique index
      // identifies, counted it unchanged, and inserted nothing
      expect(replay.exitCode, `${dialect}: ${said(replay)}`).toBe(0)
      expect(replay.stdout, dialect).toContain('jobs: created 0, updated 0, unchanged 1')
      expect(await count(ws, 'jobs'), dialect).toBe(1)
    } finally {
      await teardown(ws)
    }
  }
}

/** CLI-SEED-RUNS-002: one language changed updates the matched row in place. */
async function expectTranslatableMergeKeyReplayUpdates(testInfo: WorkerInfo): Promise<void> {
  for (const dialect of DIALECTS) {
    // GIVEN: the job seeded once, then its French title edited in the file
    const ws = await makeWorkspace(
      JOBS_CONFIG,
      { 'jobs.yaml': jobsSeed('Votre CRM') },
      dialect,
      testInfo
    )
    try {
      const first = await seed(ws, ['--mode', 'upsert'])
      expect(first.exitCode, `${dialect}: ${said(first)}`).toBe(0)
      await writeSeedFiles(ws, { 'jobs.yaml': jobsSeed('Pilotez votre CRM') })

      // WHEN: the edited file is replayed
      const replay = await seed(ws, ['--mode', 'upsert'])

      // THEN: the one row was updated in place: its French title is the new
      // one, its English title is kept, and no second row exists
      expect(replay.exitCode, `${dialect}: ${said(replay)}`).toBe(0)
      expect(replay.stdout, dialect).toMatch(/jobs: created 0, updated 1\b/)
      const rows = await ws.q.rows(`SELECT title FROM jobs`)
      expect(
        rows.map((row) => languageMap(row.title)),
        dialect
      ).toEqual([{ en: 'Run your CRM', fr: 'Pilotez votre CRM' }])
    } finally {
      await teardown(ws)
    }
  }
}

/** CLI-SEED-RUNS-003: a cross-run reference resolves on the earlier file's mergeOn. */
async function expectCrossRunReferenceUsesMergeOn(testInfo: WorkerInfo): Promise<void> {
  for (const dialect of DIALECTS) {
    // GIVEN: jobs merged on `code`, seeded on its own first
    const ws = await makeWorkspace(
      JOBS_AND_APPS_CONFIG,
      { 'jobs.yaml': crmJobSeed(true), 'apps.yaml': CRM_APP_SEED },
      dialect,
      testInfo
    )
    try {
      const parents = await seed(ws, ['--mode', 'upsert', '--table', 'jobs'])
      expect(parents.exitCode, `${dialect}: ${said(parents)}`).toBe(0)

      // WHEN: apps is seeded in a second run, its `@jobs.crm` pointing at a
      // table this run does not write
      const children = await seed(ws, ['--mode', 'upsert', '--table', 'apps'])

      // THEN: the app points at the job the first run created, looked up on
      // `mergeOn: [code]` rather than on the translatable slug's map
      expect(children.stderr, dialect).not.toContain('Failed query')
      expect(children.exitCode, `${dialect}: ${said(children)}`).toBe(0)
      const { jobId, appJob } = await crmLink(ws)
      expect(appJob, dialect).toBe(jobId)
      expect(await count(ws, 'jobs'), dialect).toBe(1)
    } finally {
      await teardown(ws)
    }
  }
}

/** CLI-SEED-RUNS-004: without mergeOn, the plain unique column identifies the row. */
async function expectCrossRunFallbackSkipsTranslatable(testInfo: WorkerInfo): Promise<void> {
  for (const dialect of DIALECTS) {
    // GIVEN: jobs with no mergeOn (unique `code` and translatable unique
    // `slug`), seeded on its own in the default mode
    const ws = await makeWorkspace(
      JOBS_AND_APPS_CONFIG,
      { 'jobs.yaml': crmJobSeed(false), 'apps.yaml': CRM_APP_SEED },
      dialect,
      testInfo
    )
    try {
      const parents = await seed(ws, ['--table', 'jobs'])
      expect(parents.exitCode, `${dialect}: ${said(parents)}`).toBe(0)

      // WHEN: apps is seeded in a second run
      const children = await seed(ws, ['--table', 'apps'])

      // THEN: `code` alone identified the job and the query did not fail
      expect(children.stderr, dialect).not.toContain('Failed query')
      expect(children.exitCode, `${dialect}: ${said(children)}`).toBe(0)
      const { jobId, appJob } = await crmLink(ws)
      expect(appJob, dialect).toBe(jobId)
    } finally {
      await teardown(ws)
    }
  }
}

/** CLI-SEED-RUNS-005: no matching row is the named refusal, never a failed query. */
async function expectCrossRunMissIsRefusedByName(testInfo: WorkerInfo): Promise<void> {
  for (const dialect of DIALECTS) {
    // GIVEN: jobs never seeded, and apps pointing at `@jobs.crm`
    const ws = await makeWorkspace(
      JOBS_AND_APPS_CONFIG,
      { 'jobs.yaml': crmJobSeed(true), 'apps.yaml': CRM_APP_SEED },
      dialect,
      testInfo
    )
    try {
      // WHEN: apps alone is seeded
      const children = await seed(ws, ['--mode', 'upsert', '--table', 'apps'])

      // THEN: the refusal the command already has for a missing parent row
      // is printed, naming the reference, and nothing is written
      expect(children.exitCode, `${dialect}: ${said(children)}`).toBe(1)
      expect(children.stderr, dialect).not.toContain('Failed query')
      expect(children.stderr, dialect).toContain('@jobs.crm')
      expect(children.stderr, dialect).toContain('no existing row matches')
      expect(await count(ws, 'apps'), dialect).toBe(0)
    } finally {
      await teardown(ws)
    }
  }
}

/** CLI-SEED-RUNS-006: a many-to-many + many-to-one pair seeds, links included. */
async function expectManyToManyClosesNoCycle(testInfo: WorkerInfo): Promise<void> {
  for (const dialect of DIALECTS) {
    // GIVEN: jobs listing its app many-to-many, and the app pointing back
    // at its job many-to-one
    const ws = await makeWorkspace(MIXED_LINKS_CONFIG, MIXED_LINKS_SEEDS, dialect, testInfo)
    try {
      // WHEN: seed runs
      const run = await seed(ws)

      // THEN: it is not refused as a cycle: both tables and the junction row
      // are written, and the app's job is the job's real id
      expect(run.stderr, dialect).not.toContain('Dependency cycle')
      expect(run.exitCode, `${dialect}: ${said(run)}`).toBe(0)
      expect(await count(ws, 'jobs'), dialect).toBe(1)
      expect(await count(ws, 'apps'), dialect).toBe(1)
      expect(await count(ws, 'jobs_apps'), dialect).toBe(1)
      const job = await ws.q.rows(`SELECT id FROM jobs WHERE title = 'CRM'`)
      const app = await ws.q.rows(`SELECT id, job FROM apps WHERE slug = 'crm-app'`)
      expect(String(app[0]?.job), dialect).toBe(String(job[0]?.id))

      // AND: the app served from that database lists the app on the job
      const server = await startCliWithConfigFile(ws.configPath, {
        port: 0,
        dataDir: ws.env.SOVRIUM_DATA_DIR,
        env: ws.env,
      })
      try {
        const response = await fetch(`${server.url}/api/tables/jobs/records/${job[0]?.id}`)
        expect(response.status, dialect).toBe(200)
        const body = (await response.json()) as { fields: Record<string, unknown> }
        expect(linkedIds(body.fields.apps), dialect).toEqual([String(app[0]?.id)])
      } finally {
        await server.cleanup()
      }
    } finally {
      await teardown(ws)
    }
  }
}

/** CLI-SEED-RUNS-007: an upsert replay of the pair leaves every table unchanged. */
async function expectManyToManyPairReplayUnchanged(testInfo: WorkerInfo): Promise<void> {
  for (const dialect of DIALECTS) {
    // GIVEN: the pair seeded once in upsert mode
    const ws = await makeWorkspace(MIXED_LINKS_CONFIG, MIXED_LINKS_SEEDS, dialect, testInfo)
    try {
      const first = await seed(ws, ['--mode', 'upsert'])
      expect(first.exitCode, `${dialect}: ${said(first)}`).toBe(0)

      // WHEN: the same files are replayed
      const replay = await seed(ws, ['--mode', 'upsert'])

      // THEN: each table reports its row unchanged and the junction holds
      // the one link it held
      expect(replay.exitCode, `${dialect}: ${said(replay)}`).toBe(0)
      expect(replay.stdout, dialect).toContain('jobs: created 0, updated 0, unchanged 1')
      expect(replay.stdout, dialect).toContain('apps: created 0, updated 0, unchanged 1')
      expect(await count(ws, 'jobs_apps'), dialect).toBe(1)
    } finally {
      await teardown(ws)
    }
  }
}

/** CLI-SEED-RUNS-008: a malformed token outside --table does not refuse the run. */
async function expectOutOfScopeFileReadForKeysOnly(testInfo: WorkerInfo): Promise<void> {
  // GIVEN: a notes file carrying an unescaped `{{item.name}}`, and a sound
  // tags file
  const ws = await makeWorkspace(
    NOTES_AND_TAGS_CONFIG,
    { 'notes.yaml': MALFORMED_NOTES_SEED, 'tags.yaml': TAGS_SEED },
    'sqlite',
    testInfo
  )
  try {
    // WHEN: only tags is seeded
    const scoped = await seed(ws, ['--table', 'tags'])

    // THEN: tags is written; the notes file was read for its keys only, so
    // its value is not planned and does not refuse the run
    expect(scoped.exitCode, said(scoped)).toBe(0)
    expect(await count(ws, 'tags')).toBe(1)
    expect(await count(ws, 'notes')).toBe(0)

    // AND (control): a run that does write notes still refuses the token,
    // naming the file, and writes nothing more
    const everything = await seed(ws)
    expect(everything.exitCode, said(everything)).toBe(1)
    expect(everything.stderr).toContain('notes.yaml')
    expect(everything.stderr).toContain('{{item.name}}')
    expect(await count(ws, 'notes')).toBe(0)
  } finally {
    await teardown(ws)
  }
}

/** CLI-SEED-RUNS-009: a leading backslash stores the value literally, without it. */
async function expectBackslashEscapeStoredLiterally(testInfo: WorkerInfo): Promise<void> {
  // GIVEN: two notes whose bodies carry `{{item.name}}` escaped with `\`
  const ws = await makeWorkspace(
    NOTES_AND_TAGS_CONFIG,
    { 'notes.yaml': ESCAPED_NOTES_SEED },
    'sqlite',
    testInfo
  )
  try {
    // WHEN: seed runs
    const run = await seed(ws)

    // THEN: both bodies are stored as written, minus the leading backslash
    expect(run.exitCode, said(run)).toBe(0)
    const rows = await ws.q.rows(`SELECT title, body FROM notes ORDER BY title`)
    expect(rows).toEqual([
      { title: 'Placeholder', body: '{{item.name}}' },
      { title: 'Sentence', body: 'Set {{item.name}} on each row' },
    ])
  } finally {
    await teardown(ws)
  }
}

/** CLI-SEED-RUNS-010: the seeding article names every rule this story makes. */
async function expectArticleNamesTheRules(): Promise<void> {
  // GIVEN: the manual shipped in the binary
  // WHEN: the seeding article is read
  const run = await captureCliCommand('docs', ['cli-api/cli-seed'])

  // THEN: a reader can find each rule this story makes
  expect(run.exitCode, said(run)).toBe(0)
  const article = run.stdout
  // the escape, written beside the tokens
  expect(article).toContain('\\{{')
  // the `--table` bullet says out-of-scope files are read for their keys
  expect(article).toMatch(/--table <name>[^\n]*\bkeys?\b/)
  // a translatable merge key matches per language
  expect(article).toMatch(/mergeOn[^\n]*translatable|translatable[^\n]*mergeOn/)
  // a many-to-many link never closes a cycle
  expect(article).toMatch(/many-to-many[^\n]*cycle|cycle[^\n]*many-to-many/)
}

// ─── Specs ───────────────────────────────────────────────────────────────────

// ─── An app serving customer organisations ───────────────────────────────────

type StartTenantApp = (app: AppEncoded, options: TenantAppOptions) => Promise<TenantScene>

/** A printer's order book: each customer has its orders, and all read one price list. */
const PRINTER_APP: AppEncoded = {
  name: 'print-orders',
  auth: {
    strategies: [{ type: 'emailAndPassword' }],
    organizations: { sharedTables: ['papers'] },
  },
  tables: [
    {
      id: 1,
      name: 'orders',
      fields: [
        { id: 1, name: 'reference', type: 'single-line-text', required: true, unique: true },
        { id: 2, name: 'copies', type: 'integer' },
      ],
      permissions: { read: ['admin', 'organization:member'], create: ['organization:member'] },
    },
    {
      id: 2,
      name: 'papers',
      fields: [{ id: 1, name: 'label', type: 'single-line-text', required: true, unique: true }],
      permissions: { read: 'all' },
    },
  ],
}

const ordersSeed = (copies: number): string => `records:
  - key: poster
    fields:
      reference: CMD-0141
      copies: ${copies}
  - key: menu
    fields:
      reference: CMD-0142
      copies: 40
`

const PAPERS_SEED = `records:
  - key: matt
    fields:
      label: Matt 170 g
`

/** The two customers of the printer, and the folder their orders are seeded from. */
const printerScene = async (
  startTenantApp: StartTenantApp,
  dialect: Dialect,
  app: AppEncoded = PRINTER_APP,
  options: Pick<TenantAppOptions, 'useStorage' | 'env'> = {}
) => {
  const scene = await startTenantApp(app, {
    databaseEngine: dialect,
    freshDatabase: true,
    people: ['ownerA', 'ownerB', 'admin'],
    ...options,
  })
  const dir = await mkdtemp(join(tmpdir(), 'sovrium-seed-organization-'))
  const configPath = join(dir, 'app.json')
  await writeFile(configPath, JSON.stringify(app), 'utf-8')
  await writeSeedFiles({ dir }, { 'orders.yaml': ordersSeed(100), 'papers.yaml': PAPERS_SEED })
  const run = (args: readonly string[]) =>
    captureCliCommand('seed', [configPath, ...args], {
      env: { AUTH_SECRET, ...installEnvOf(scene.server) },
    })
  return { scene, dir, run, clean: () => rm(dir, { recursive: true, force: true }) }
}

/** What a person reads of the orders, `reference: copies`, sorted. */
const ordersSeenBy = async ({ request }: ScenePerson): Promise<readonly string[]> => {
  const answer = await request.get('/api/tables/orders/records')
  expect(answer.status(), await answer.text()).toBe(200)
  const { records } = (await answer.json()) as {
    readonly records: readonly {
      readonly fields: { readonly reference: string; readonly copies: number }
    }[]
  }
  return records.map(({ fields }) => `${fields.reference}: ${fields.copies}`).toSorted()
}

const seededFor = async (
  { scene }: { readonly scene: TenantScene },
  run: Promise<{
    readonly stdout: string
    readonly stderr: string
    readonly exitCode: number | null
  }>
) => {
  const result = await run
  expect(result.exitCode, `${scene.dialect}: ${said(result)}`).toBe(0)
}

/** CLI-SEED-RUNS-011: a run writes, matches and empties one customer's rows alone. */
async function expectSeedKeepsToOneOrganization(startTenantApp: StartTenantApp): Promise<void> {
  for (const dialect of DIALECTS) {
    const printer = await printerScene(startTenantApp, dialect)
    const { a, b } = printer.scene.organizations
    const { ownerA, ownerB } = printer.scene.people
    try {
      // The same file for each: a reference is unique inside one customer.
      await seededFor(printer, printer.run(['--organization', a.id]))
      expect(await ordersSeenBy(ownerA)).toEqual(['CMD-0141: 100', 'CMD-0142: 40'])
      expect(await ordersSeenBy(ownerB)).toEqual([])
      await seededFor(printer, printer.run(['--mode', 'upsert', '--organization', b.id]))
      expect(await ordersSeenBy(ownerB)).toEqual(['CMD-0141: 100', 'CMD-0142: 40'])

      // An upsert matches her rows, and never the other's of the same reference.
      await writeSeedFiles({ dir: printer.dir }, { 'orders.yaml': ordersSeed(250) })
      await seededFor(printer, printer.run(['--mode', 'upsert', '--organization', b.id]))
      expect(await ordersSeenBy(ownerB)).toEqual(['CMD-0141: 250', 'CMD-0142: 40'])
      expect(await ordersSeenBy(ownerA)).toEqual(['CMD-0141: 100', 'CMD-0142: 40'])

      // A replace empties hers alone.
      const added = await ownerA.request.post('/api/tables/orders/records', {
        data: { fields: { reference: 'CMD-0199', copies: 5 } },
      })
      expect(added.status(), await added.text()).toBe(201)
      await seededFor(
        printer,
        printer.run(['--mode', 'replace', '--table', 'orders', '--organization', b.id])
      )
      expect(await ordersSeenBy(ownerA)).toEqual(['CMD-0141: 100', 'CMD-0142: 40', 'CMD-0199: 5'])
      expect(await ordersSeenBy(ownerB)).toEqual(['CMD-0141: 250', 'CMD-0142: 40'])
      expect(await printer.scene.rows('papers')).toHaveLength(1)
    } finally {
      await printer.clean()
    }
  }
}

/** The printer's order book: its customers talk about each order, and a delivery goes with the one it brings. */
const PRINTER_WITH_DELIVERIES: AppEncoded = {
  ...PRINTER_APP,
  tables: [
    ...(PRINTER_APP.tables ?? []).map((table) =>
      table.name === 'orders'
        ? { ...table, permissions: { ...table.permissions, comment: ['organization:member'] } }
        : table
    ),
    {
      id: 3,
      name: 'deliveries',
      fields: [
        { id: 1, name: 'driver', type: 'single-line-text', required: true },
        {
          id: 2,
          name: 'order_ref',
          type: 'relationship',
          relatedTable: 'orders',
          relationType: 'many-to-one',
          onDelete: 'cascade',
        },
      ],
      permissions: { read: ['organization:member'], update: ['organization:member'] },
    },
  ],
}

/** An order book on one server, and the folder its files are stored in. */
type OrderBook = Awaited<ReturnType<typeof printerScene>> & { readonly files: string }

/** Judge criteria one after the other on the same order book, once per engine. */
async function onOrderBook(
  startTenantApp: StartTenantApp,
  ...criteria: readonly ((book: OrderBook) => Promise<void>)[]
): Promise<void> {
  for (const dialect of DIALECTS) {
    const files = await mkdtemp(join(tmpdir(), 'sovrium-seed-files-'))
    const printer = await printerScene(startTenantApp, dialect, PRINTER_WITH_DELIVERIES, {
      useStorage: false,
      env: { STORAGE_PROVIDER: 'local', STORAGE_LOCAL_DIRECTORY: files },
    })
    try {
      for (const holds of criteria) await holds({ ...printer, files })
    } finally {
      await printer.clean()
      await rm(files, { recursive: true, force: true })
    }
  }
}

/** CLI-SEED-RUNS-013: replacing one customer's rows takes no record of another along. */
async function expectReplaceSparesLinkedRecords(book: OrderBook): Promise<void> {
  const { scene, run } = book
  const { a, b } = scene.organizations
  const { ownerA, ownerB } = scene.people
  await seededFor(book, run(['--table', 'orders', '--organization', b.id]))
  const [order] = await scene.rows('orders', { reference: 'CMD-0141' })
  // A link from before the app told its customers apart.
  const delivery = await scene.seedRecord(
    'deliveries',
    { driver: 'Ada Lovelace', order_ref: order?.['id'] },
    a
  )
  await writeSeedFiles({ dir: book.dir }, { 'orders.yaml': ordersSeed(250) })
  const replace = ['--mode', 'replace', '--table', 'orders', '--organization', b.id]

  const refused = await run(replace)
  expect(refused.exitCode, said(refused)).toBe(1)
  expect(refused.stderr).toMatch(/deliveries\D+1\b|\b1\b\D+deliveries/)
  expect(await ordersSeenBy(ownerB), 'nothing replaced').toEqual(['CMD-0141: 100', 'CMD-0142: 40'])
  expect(await scene.rows('deliveries'), "the other's delivery").toMatchObject([
    { driver: 'Ada Lovelace', order_ref: order?.['id'] },
  ])

  // Its owner takes the link off, and the same run passes.
  const corrected = await ownerA.request.patch(`/api/tables/deliveries/records/${delivery}`, {
    data: { fields: { order_ref: null } },
  })
  expect(corrected.status(), await corrected.text()).toBe(200)
  await seededFor(book, run(replace))
  expect(await ordersSeenBy(ownerB)).toEqual(['CMD-0141: 250', 'CMD-0142: 40'])
  expect(await scene.rows('deliveries')).toHaveLength(1)
}

/** Post a comment with one photo on an order; answers the key its bytes are stored under. */
const photoOn = async (
  scene: TenantScene,
  owner: ScenePerson,
  organization: { readonly id: string }
): Promise<string> => {
  const [order] = await scene.rows('orders', {
    reference: 'CMD-0141',
    organization_id: organization.id,
  })
  const posted = await owner.request.post(
    `/api/tables/orders/records/${String(order?.['id'])}/comments`,
    {
      multipart: {
        content: 'The blue came out too dark, see the photo',
        files: { name: 'proof.png', mimeType: 'image/png', buffer: makeTestPng(8, 8) },
      },
    }
  )
  expect(posted.status(), await posted.text()).toBe(201)
  const { comment } = (await posted.json()) as { readonly comment: { readonly id: string } }
  const [file] = await scene.rows('system.record_comment_attachments', { comment_id: comment.id })
  expect(file?.['storage_key'], 'the photo is stored').toBeTruthy()
  return String(file?.['storage_key'])
}

/** CLI-SEED-RUNS-014: the files of the comments a replace takes along go with them. */
async function expectReplaceTakesCommentFiles(book: OrderBook): Promise<void> {
  const { scene, run, files } = book
  const { a, b } = scene.organizations
  const { ownerA, ownerB } = scene.people
  const listed = async (key: string): Promise<number> =>
    (await scene.rows('system.file_storage_metadata', { key })).length
  for (const { id } of [a, b]) {
    await seededFor(book, run(['--mode', 'upsert', '--table', 'orders', '--organization', id]))
  }
  const kept = await photoOn(scene, ownerA, a)
  const replaced = await photoOn(scene, ownerB, b)
  for (const key of [kept, replaced]) {
    expect(await listed(key), `${scene.dialect}: listed before`).toBe(1)
    expect(existsSync(join(files, key)), `${scene.dialect}: stored before`).toBe(true)
  }

  await seededFor(book, run(['--mode', 'replace', '--table', 'orders', '--organization', b.id]))

  expect(await scene.rows('system.record_comments'), `${scene.dialect}: comments`).toHaveLength(1)
  expect(await listed(replaced), `${scene.dialect}: the photo of the order replaced`).toBe(0)
  expect(existsSync(join(files, replaced)), `${scene.dialect}: its bytes`).toBe(false)
  expect(await listed(kept), `${scene.dialect}: the photo of the other`).toBe(1)
  expect(existsSync(join(files, kept)), `${scene.dialect}: its bytes`).toBe(true)
}

/** CLI-SEED-RUNS-012: no run writes a record of nobody, or of a customer that takes none. */
async function expectSeedRefusedWithoutOrganization(startTenantApp: StartTenantApp): Promise<void> {
  for (const dialect of DIALECTS) {
    const printer = await printerScene(startTenantApp, dialect)
    const { scene, run } = printer
    const { a, b } = scene.organizations
    try {
      const refused = async (args: readonly string[], ...names: readonly string[]) => {
        const result = await run(args)
        expect(result.exitCode, `${args.join(' ')}: ${said(result)}`).toBe(1)
        for (const name of names) expect(result.stderr, args.join(' ')).toContain(name)
      }
      await refused([], 'orders', '--organization <id>')
      await refused(['--organization', 'org-of-nobody'], 'org-of-nobody')
      await refused(['--mode', 'replace', '--organization', a.id], 'papers', '--table')
      await scene.underTest.close(scene.people.ownerB, b)
      await refused(['--organization', b.id], b.id, 'closed')
      expect(await scene.rows('orders')).toEqual([])
      expect(await scene.rows('papers')).toEqual([])

      // A shared table belongs to every customer: it names none.
      await seededFor(printer, run(['--table', 'papers']))
      expect(await scene.rows('papers')).toHaveLength(1)
    } finally {
      await printer.clean()
    }
  }
}

// ─── Fixtures: records of which only some carry their number ─────────────────

/**
 * A bike workshop. `orders` reads its customer's name, so it is served through a
 * view on PostgreSQL, where a number is given another way than in a plain table.
 */
const WORKSHOP_CONFIG = `name: seed-numbered-records
tables:
  - id: 1
    name: customers
    fields:
      - { id: 1, name: name, type: single-line-text, required: true, unique: true }
  - id: 2
    name: repairs
    fields:
      - { id: 1, name: work, type: single-line-text, required: true, unique: true }
      - { id: 2, name: ticket, type: autonumber }
  - id: 3
    name: loans
    fields:
      - { id: 1, name: bike, type: single-line-text, required: true, unique: true }
      - { id: 2, name: slip, type: autonumber }
  - id: 4
    name: orders
    fields:
      - { id: 1, name: part, type: single-line-text, required: true, unique: true }
      - { id: 2, name: reference, type: autonumber }
      - { id: 3, name: customer, type: relationship, relatedTable: customers, relationType: many-to-one, displayField: name }
      - { id: 4, name: customer_name, type: lookup, relationshipField: customer, relatedField: name }
`

/** What each table names its records by, and the field that numbers them. */
const WORKSHOP_NUMBERS = {
  repairs: { label: 'work', number: 'ticket' },
  loans: { label: 'bike', number: 'slip' },
  orders: { label: 'part', number: 'reference' },
} as const

type NumberedTable = keyof typeof WORKSHOP_NUMBERS

/** The number of every record of a table, by the record's name. */
const numbersIn = async (
  ws: Workspace,
  table: NumberedTable
): Promise<Readonly<Record<string, number>>> => {
  const { label, number } = WORKSHOP_NUMBERS[table]
  const rows = await ws.q.rows(`SELECT ${label} AS label, ${number} AS number FROM ${table}`)
  return Object.fromEntries(rows.map((row) => [String(row.label), Number(row.number)]))
}

/** The number a record is given when someone adds it in the app, naming no number. */
const numberOfNext = async (ws: Workspace, table: NumberedTable, name: string): Promise<number> => {
  await ws.q.rows(`INSERT INTO ${table} (${WORKSHOP_NUMBERS[table].label}) VALUES ('${name}')`)
  return (await numbersIn(ws, table))[name] ?? Number.NaN
}

/** Records loaded with some numbers missing: the numbers written are kept, the others follow the highest. */
const expectMissingNumbersFollowTheHighest = async (testInfo: {
  readonly workerIndex: number
}): Promise<void> => {
  for (const dialect of DIALECTS) {
    const ws = await makeWorkspace(
      WORKSHOP_CONFIG,
      {
        'customers.yaml': 'records:\n  - { key: ada, fields: { name: Ada Moreau } }\n',
        // The record without a number comes first, and the number written is the lowest there is.
        'repairs.yaml': `records:
  - { key: chain, fields: { work: New chain } }
  - { key: pads, fields: { work: Brake pads, ticket: 1 } }
`,
        // The number written is far above how many records there are; the other is left empty.
        'loans.yaml': `records:
  - { key: cargo, fields: { bike: Cargo bike, slip: 41 } }
  - { key: tandem, fields: { bike: Tandem, slip: } }
`,
        // One on each side of the number written, in a table that reads another.
        'orders.yaml': `records:
  - { key: tube, fields: { part: Inner tube, customer: '@customers.ada' } }
  - { key: cable, fields: { part: Brake cable, reference: 5, customer: '@customers.ada' } }
  - { key: saddle, fields: { part: Saddle, reference: '', customer: '@customers.ada' } }
`,
      },
      dialect,
      testInfo
    )
    const loaded = {
      repairs: { 'New chain': 2, 'Brake pads': 1 },
      loans: { 'Cargo bike': 41, Tandem: 42 },
      orders: { 'Inner tube': 6, 'Brake cable': 5, Saddle: 7 },
    }
    try {
      const first = await seed(ws)
      expect(first.exitCode, `${dialect}: ${said(first)}`).toBe(0)
      for (const table of ['repairs', 'loans', 'orders'] as const) {
        expect(await numbersIn(ws, table), `${dialect}: ${table}`).toEqual(loaded[table])
      }

      // The next record someone adds continues after the highest, in every table.
      expect(await numberOfNext(ws, 'repairs', 'Flat tyre'), `${dialect}: repairs`).toBe(3)
      expect(await numberOfNext(ws, 'loans', 'City bike'), `${dialect}: loans`).toBe(43)
      expect(await numberOfNext(ws, 'orders', 'Bell'), `${dialect}: orders`).toBe(8)

      // The same files loaded again from scratch give the same numbers.
      const again = await seed(ws, ['--mode', 'replace'])
      expect(again.exitCode, `${dialect}: ${said(again)}`).toBe(0)
      for (const table of ['repairs', 'loans', 'orders'] as const) {
        expect(await numbersIn(ws, table), `${dialect}: ${table}, replaced`).toEqual(loaded[table])
      }
    } finally {
      await teardown(ws)
    }
  }
}

/** The repairs a second and a third load add to the two the first one wrote, neither with a number. */
const repairsFile = (added: string): Readonly<Record<string, string>> => ({
  'repairs.yaml': `mergeOn: [work]
records:
  - { key: pads, fields: { work: Brake pads } }
  - { key: chain, fields: { work: New chain, ticket: } }
${added}`,
})

/** A table that already holds records: new ones follow the highest, and a number taken is refused. */
const expectNumbersGoOnInASecondLoad = async (testInfo: {
  readonly workerIndex: number
}): Promise<void> => {
  for (const dialect of DIALECTS) {
    const ws = await makeWorkspace(WORKSHOP_CONFIG, repairsFile(''), dialect, testInfo)
    try {
      const first = await seed(ws, ['--mode', 'upsert'])
      expect(first.exitCode, `${dialect}: ${said(first)}`).toBe(0)
      expect(await numbersIn(ws, 'repairs'), dialect).toEqual({ 'Brake pads': 1, 'New chain': 2 })

      const added = `  - { key: bell, fields: { work: Bell } }
  - { key: tyre, fields: { work: Flat tyre, ticket: 3 } }
`
      await writeSeedFiles(ws, repairsFile(added))
      const second = await seed(ws, ['--mode', 'upsert'])
      expect(second.exitCode, `${dialect}: ${said(second)}`).toBe(0)
      const held = { 'Brake pads': 1, 'New chain': 2, 'Flat tyre': 3, Bell: 4 }
      expect(await numbersIn(ws, 'repairs'), dialect).toEqual(held)

      // A number another record already has is refused, never replaced by one of its own.
      await writeSeedFiles(
        ws,
        repairsFile(`${added}  - { key: saddle, fields: { work: Saddle, ticket: 2 } }\n`)
      )
      const taken = await seed(ws, ['--mode', 'upsert'])
      expect(taken.exitCode, `${dialect}: ${said(taken)}`).toBe(1)
      expect(said(taken), dialect).toContain('repairs.yaml')
      expect(await numbersIn(ws, 'repairs'), `${dialect}: after the refusal`).toEqual(held)
      expect(await numberOfNext(ws, 'repairs', 'Mudguard'), dialect).toBe(5)
    } finally {
      await teardown(ws)
    }
  }
}

/** A person's own list, imported into the app's table: the numbers it has are kept, the others follow. */
const expectImportedListFollowsTheSameRule = async (testInfo: {
  readonly workerIndex: number
}): Promise<void> => {
  for (const dialect of DIALECTS) {
    const ws = await makeWorkspace(WORKSHOP_CONFIG, {}, dialect, testInfo)
    const importList = async (lines: readonly string[]) => {
      await writeFile(join(ws.dir, 'workshop.csv'), `Work,Number\n${lines.join('\n')}\n`, 'utf-8')
      return captureCliCommand(
        'import',
        ['./workshop.csv', '--config', ws.configPath, '--write', '--apply'],
        { cwd: ws.dir, env: ws.env }
      )
    }
    try {
      await writeFile(
        join(ws.dir, 'import.yaml'),
        'words: { repairs: { names: [workshop], fields: { ticket: [number] } } }\n',
        'utf-8'
      )
      const first = await importList(['New chain,', 'Brake pads,41'])
      expect(first.exitCode, `${dialect}: ${said(first)}`).toBe(0)
      expect(await numbersIn(ws, 'repairs'), dialect).toEqual({ 'Brake pads': 41, 'New chain': 42 })

      const second = await importList(['New chain,', 'Brake pads,41', 'Bell,', 'Flat tyre,43'])
      expect(second.exitCode, `${dialect}: ${said(second)}`).toBe(0)
      expect(await numbersIn(ws, 'repairs'), dialect).toEqual({
        'Brake pads': 41,
        'New chain': 42,
        'Flat tyre': 43,
        Bell: 44,
      })
      expect(await numberOfNext(ws, 'repairs', 'Saddle'), dialect).toBe(45)
    } finally {
      await teardown(ws)
    }
  }
}

test.describe('US-CLI-SEEDING-DATA-SCOPED-AND-REPEATED-RUNS: Scoped And Repeated Seed Runs', () => {
  test(
    'CLI-SEED-RUNS-001: an upsert replay merged on a translatable unique field leaves the row unchanged, on both engines',
    { tag: ['@spec', '@domain:cli'] },
    async ({}, testInfo) => {
      test.setTimeout(180_000)
      // GIVEN: a job merged on its translatable slug, seeded once
      // WHEN: the same file is replayed in upsert mode
      // THEN: the row is unchanged and no second row exists
      await expectTranslatableMergeKeyReplayUnchanged(testInfo)
    }
  )

  test(
    'CLI-SEED-RUNS-002: an upsert replay with one language of a translatable field changed updates the matched row, on both engines',
    { tag: ['@spec', '@domain:cli'] },
    async ({}, testInfo) => {
      test.setTimeout(180_000)
      // GIVEN: the job seeded once, then its French title edited in the file
      // WHEN: the file is replayed in upsert mode
      // THEN: the one row is updated in place
      await expectTranslatableMergeKeyReplayUpdates(testInfo)
    }
  )

  test(
    "CLI-SEED-RUNS-003: a reference into a table seeded by an earlier --table run resolves on that file's mergeOn, on both engines",
    { tag: ['@spec', '@domain:cli'] },
    async ({}, testInfo) => {
      test.setTimeout(180_000)
      // GIVEN: jobs merged on `code`, seeded alone with --table jobs
      // WHEN: apps is seeded alone with --table apps
      // THEN: the app points at the job the first run wrote
      await expectCrossRunReferenceUsesMergeOn(testInfo)
    }
  )

  test(
    'CLI-SEED-RUNS-004: without a mergeOn, the lookup falls back to the plain unique column and leaves the translatable one out, on both engines',
    { tag: ['@spec', '@domain:cli'] },
    async ({}, testInfo) => {
      test.setTimeout(180_000)
      // GIVEN: jobs with no mergeOn, a plain and a translatable unique column
      // WHEN: apps is seeded in a later run
      // THEN: the plain column identifies the job and the query does not fail
      await expectCrossRunFallbackSkipsTranslatable(testInfo)
    }
  )

  test(
    'CLI-SEED-RUNS-005: a reference into an earlier table that holds no matching row is refused by name, never a failed query, on both engines',
    { tag: ['@spec', '@domain:cli'] },
    async ({}, testInfo) => {
      test.setTimeout(180_000)
      // GIVEN: jobs never seeded, apps pointing at `@jobs.crm`
      // WHEN: apps alone is seeded
      // THEN: the "no existing row matches" refusal names the reference
      await expectCrossRunMissIsRefusedByName(testInfo)
    }
  )

  test(
    'CLI-SEED-RUNS-006: a many-to-many on one table and a many-to-one back from the other seed in one run, links included, on both engines',
    { tag: ['@spec', '@domain:cli'] },
    async ({}, testInfo) => {
      test.setTimeout(240_000)
      // GIVEN: jobs.apps many-to-many and apps.job many-to-one
      // WHEN: seed runs
      // THEN: both tables and the junction row are written, readable through the API
      await expectManyToManyClosesNoCycle(testInfo)
    }
  )

  test(
    'CLI-SEED-RUNS-007: an upsert replay of a many-to-many and many-to-one pair leaves every table unchanged and one junction row, on both engines',
    { tag: ['@spec', '@domain:cli'] },
    async ({}, testInfo) => {
      test.setTimeout(180_000)
      // GIVEN: the pair seeded once in upsert mode
      // WHEN: the same files are replayed
      // THEN: every table is unchanged and the junction holds one row
      await expectManyToManyPairReplayUnchanged(testInfo)
    }
  )

  test(
    'CLI-SEED-RUNS-008: --table seeds the tables it names when a file outside it holds a malformed token, which a run without --table still refuses',
    { tag: ['@spec', '@domain:cli'] },
    async ({}, testInfo) => {
      test.setTimeout(120_000)
      // GIVEN: a malformed token in notes.yaml and a sound tags.yaml
      // WHEN: --table tags runs, then a run without --table
      // THEN: tags is seeded; the unscoped run still refuses naming notes.yaml
      await expectOutOfScopeFileReadForKeysOnly(testInfo)
    }
  )

  test(
    'CLI-SEED-RUNS-009: a value that begins with a backslash is stored literally, without the backslash',
    { tag: ['@spec', '@domain:cli'] },
    async ({}, testInfo) => {
      test.setTimeout(90_000)
      // GIVEN: two notes whose bodies carry an escaped `{{item.name}}`
      // WHEN: seed runs
      // THEN: both bodies are stored without the backslash
      await expectBackslashEscapeStoredLiterally(testInfo)
    }
  )

  test(
    'CLI-SEED-RUNS-010: the seeding article names the backslash escape, the --table scope rule, translatable merge keys and many-to-many ordering',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: the manual shipped in the binary
      // WHEN: the seeding article is read
      // THEN: it names the escape, the scope rule, translatable keys and m2m ordering
      await expectArticleNamesTheRules()
    }
  )

  test(
    'CLI-SEED-RUNS-011: --organization seeds one customer organisation: a replay matches and a replace empties its rows alone, on both engines',
    { tag: ['@spec', '@domain:cli'] },
    async ({ startTenantApp }) => {
      test.setTimeout(240_000)
      // GIVEN: an app serving two organisations, and one seed file of orders
      // WHEN: it is seeded for each, replayed changed for the second, then replaced there
      // THEN: each owner reads her own rows, and the first's never change
      await expectSeedKeepsToOneOrganization(startTenantApp)
    }
  )

  test(
    'CLI-SEED-RUNS-012: an app serving organisations refuses a seed naming none, an unknown one or a closed one, and writes nothing, while a shared table needs none',
    { tag: ['@spec', '@domain:cli'] },
    async ({ startTenantApp }) => {
      test.setTimeout(240_000)
      // GIVEN: an app serving two organisations, one of them closed
      // WHEN: seed names no organisation, an unknown one, the closed one, or replaces a shared table
      // THEN: each exits 1 naming what to do, no row is written, and --table on the shared table seeds it
      await expectSeedRefusedWithoutOrganization(startTenantApp)
    }
  )

  test(
    'CLI-SEED-RUNS-013: replacing the rows of one organisation is refused while a record of another links to one of them',
    { tag: ['@spec', '@domain:cli'] },
    async ({ startTenantApp }) => {
      test.setTimeout(240_000)
      // GIVEN: an order of one organisation that a delivery of the other still names
      // WHEN: the orders of the first are replaced, then again once the link is gone
      // THEN: the first run names the deliveries and changes nothing, and the second replaces them
      await onOrderBook(startTenantApp, (book) => expectReplaceSparesLinkedRecords(book))
    }
  )

  test(
    'CLI-SEED-RUNS-014: replacing the rows of one organisation removes the files of the comments that go with them, on both engines',
    { tag: ['@spec', '@domain:cli'] },
    async ({ startTenantApp }) => {
      test.setTimeout(240_000)
      // GIVEN: an order of each of two organisations, with a comment carrying a photo
      // WHEN: the orders of one are replaced
      // THEN: its photo is no longer listed nor stored, and the other's still is
      await onOrderBook(startTenantApp, (book) => expectReplaceTakesCommentFiles(book))
    }
  )

  test(
    'CLI-SEED-RUNS-015: records of which only some carry a number keep it, and the others follow the highest, on both engines',
    { tag: ['@spec', '@domain:cli'] },
    async ({}, testInfo) => {
      test.setTimeout(180_000)
      // GIVEN: three tables whose files number one record and leave the others blank, before it or after it
      // WHEN: they are loaded, then loaded again from scratch
      // THEN: each number written is kept, each blank follows the highest, and so does the next record added
      await expectMissingNumbersFollowTheHighest(testInfo)
    }
  )

  test(
    'CLI-SEED-RUNS-016: a second load goes on numbering after the highest, and refuses a number already taken, on both engines',
    { tag: ['@spec', '@domain:cli'] },
    async ({}, testInfo) => {
      test.setTimeout(180_000)
      // GIVEN: a table holding repairs 1 and 2
      // WHEN: a replay adds one numbered 3 and one without a number, then one numbered 2
      // THEN: the first two are 3 and 4, and the last is refused with nothing written
      await expectNumbersGoOnInASecondLoad(testInfo)
    }
  )

  test(
    'CLI-SEED-RUNS-017: an imported list of which only some rows carry a number follows the same rule, on both engines',
    { tag: ['@spec', '@domain:cli'] },
    async ({}, testInfo) => {
      test.setTimeout(180_000)
      // GIVEN: a list exported from another tool, whose numbers are missing on some rows
      // WHEN: it is imported into the app's own table, then again with rows added
      // THEN: the numbers it has are kept, and the others follow the highest
      await expectImportedListFollowsTheSameRule(testInfo)
    }
  )

  // ============================================================================
  // REGRESSION TEST (@regression)
  // The file's ONE regression: a data set seeded one table at a time, with
  // translatable keys and a two-sided link, replayed.
  // Boots: CLI-SEED-RUNS-006's read, -011, -012, and -013 with -014, one per engine each: 8.
  // ============================================================================
  test(
    'CLI-SEED-RUNS-REGRESSION: a data set seeded one table at a time, with translatable keys and a two-sided link, replays unchanged',
    { tag: ['@regression', '@domain:cli'] },
    async ({ startTenantApp }, testInfo) => {
      test.setTimeout(900_000)

      await test.step('CLI-SEED-RUNS-001: a translatable merge key replays unchanged', async () => {
        await expectTranslatableMergeKeyReplayUnchanged(testInfo)
      })

      await test.step('CLI-SEED-RUNS-002: one changed language updates the matched row', async () => {
        await expectTranslatableMergeKeyReplayUpdates(testInfo)
      })

      await test.step("CLI-SEED-RUNS-003: a cross-run reference uses that file's mergeOn", async () => {
        await expectCrossRunReferenceUsesMergeOn(testInfo)
      })

      await test.step('CLI-SEED-RUNS-004: the fallback lookup leaves translatable columns out', async () => {
        await expectCrossRunFallbackSkipsTranslatable(testInfo)
      })

      await test.step('CLI-SEED-RUNS-005: a cross-run miss is refused by name', async () => {
        await expectCrossRunMissIsRefusedByName(testInfo)
      })

      await test.step('CLI-SEED-RUNS-006: a many-to-many link closes no cycle', async () => {
        await expectManyToManyClosesNoCycle(testInfo)
      })

      await test.step('CLI-SEED-RUNS-007: the two-sided pair replays unchanged', async () => {
        await expectManyToManyPairReplayUnchanged(testInfo)
      })

      await test.step('CLI-SEED-RUNS-008: a file outside --table is read for its keys only', async () => {
        await expectOutOfScopeFileReadForKeysOnly(testInfo)
      })

      await test.step('CLI-SEED-RUNS-009: a leading backslash stores the value literally', async () => {
        await expectBackslashEscapeStoredLiterally(testInfo)
      })

      await test.step('CLI-SEED-RUNS-010: the manual names every rule', async () => {
        await expectArticleNamesTheRules()
      })

      await test.step('CLI-SEED-RUNS-015: records without a number follow the highest', async () => {
        await expectMissingNumbersFollowTheHighest(testInfo)
      })

      await test.step('CLI-SEED-RUNS-016: a second load goes on after the highest, and a number taken is refused', async () => {
        await expectNumbersGoOnInASecondLoad(testInfo)
      })

      await test.step('CLI-SEED-RUNS-017: an imported list follows the same rule', async () => {
        await expectImportedListFollowsTheSameRule(testInfo)
      })

      await test.step('CLI-SEED-RUNS-011: one organisation is seeded, and the other never touched', async () => {
        await expectSeedKeepsToOneOrganization(startTenantApp)
      })

      await test.step('CLI-SEED-RUNS-012: no record of nobody is written', async () => {
        await expectSeedRefusedWithoutOrganization(startTenantApp)
      })

      await onOrderBook(
        startTenantApp,
        (book) =>
          test.step('CLI-SEED-RUNS-013: a replace takes no linked record along', async () => {
            await expectReplaceSparesLinkedRecords(book)
          }),
        (book) =>
          test.step('CLI-SEED-RUNS-014: a replace takes the files of its comments along', async () => {
            await expectReplaceTakesCommentFiles(book)
          })
      )
    }
  )
})
