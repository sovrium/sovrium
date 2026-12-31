/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { createServer, type Server } from 'node:http'
import { join } from 'node:path'
import { generateSync } from 'otplib'
import { test, expect } from '@/specs/fixtures'
import { captureCliCommand, startCliWithConfigFile } from '@/specs/fixtures/cli'
import { SqliteTestManager } from '@/specs/fixtures/database'
import { ALLOW_PRIVATE_OUTBOUND, writeAssetProject } from '@/specs/fixtures/documents'
import {
  CLOUD_PROVIDER_ID,
  OWNER,
  platformSsoEnv,
  startStandInCloud,
} from '@/specs/fixtures/platform-sso'
import { signInToProject, uploadToProjectBucket } from '@/specs/fixtures/project-session'
import { generateTestDatabaseName, getTemplateManager } from '@/specs/fixtures/server'
import type { AppEncoded } from '@/domain/models/app'
import type { AssetProject } from '@/specs/fixtures/documents'
import type { ProjectSession } from '@/specs/fixtures/project-session'
import type { CliServerResult } from '@/specs/fixtures/types'
import type { Page } from '@playwright/test'

/**
 * E2E Tests for app/seed — an app seeding or resetting ITSELF from its own seed files
 *
 * User Story: US-AUTOMATIONS-ACTIONS-APP
 * Source: docs/user-stories/as-developer/automations/actions/app.md
 * Schema: src/domain/models/app/automations/actions/app/seed.ts
 * Report shape: src/domain/models/api/automations/steps/app-seed.ts (appSeedReportSchema)
 *
 * Every data spec runs a real project laid out on disk — `app.json` with a
 * `seed/` folder beside it — through `sovrium start`, because the step reads
 * the seed folder beside the config the server was started with, and
 * `startServerWithSchema` boots a config with no directory. The demo is first
 * filled by the real `sovrium seed`, then lived in for a day (a visitor signs
 * up, rows are added, renamed, a note is written, a file uploaded), then reset.
 *
 * The authentication fixtures are bound to the `startServerWithSchema` server,
 * so the project's seeded admin signs in through `signInToProject`, and a reset
 * removes that session like every other one.
 *
 * The two gate specs (`-002`, `-003`) need no seed folder: the gate is decided
 * at boot. They boot through `startServerWithSchema` on a spawned server so the
 * boot log can be read with `serverOutput()`.
 */

// ─── The demo ────────────────────────────────────────────────────────────────

/** Inès is the demo's admin, with a password of her own in `seed/users.yaml`. */
const INES = { email: 'ines@atelier-crm.example', password: 'Correct-Horse-Battery-42' }
/** Ahmed is a member with no password in the file: he takes `SOVRIUM_SEED_PASSWORD`. */
const AHMED = { email: 'ahmed@atelier-crm.example' }
const SEED_PASSWORD = 'Seeded-Demo-Password-2026'
/** A visitor who signs up during the day; the seed does not list him. */
const PAUL = {
  email: 'paul@visitor.example',
  password: 'Visitor-Pass-2026!',
  name: 'Paul Visiteur',
}

const AUTH_SECRET = 'self-seed-spec-auth-secret-at-least-32-chars'

/** The nightly reset exactly as a template declares it. */
const nightlyReset = {
  name: 'nightly-reset',
  triggers: [{ type: 'cron' as const, expression: '7 4 * * *', history: 'minimal' as const }],
  actions: [
    {
      name: 'reset',
      type: 'app' as const,
      operator: 'seed' as const,
      props: { mode: 'reset' as const },
    },
  ],
}

/**
 * A small CRM: companies (seeded, forwarded to a partner on create and delete,
 * and watched by a record automation), contacts (seeded, linked to companies)
 * and notes (no seed file — a reset leaves it empty), plus an uploads bucket.
 */
const demoCrm = (receiverUrl: string): AppEncoded => ({
  name: 'atelier-crm',
  auth: { allowSignUp: true, strategies: [{ type: 'emailAndPassword' }] },
  buckets: [{ name: 'uploads' }],
  tables: [
    {
      id: 1,
      name: 'companies',
      fields: [
        { id: 1, name: 'name', type: 'single-line-text', required: true, unique: true },
        { id: 2, name: 'city', type: 'single-line-text' },
      ],
      webhooks: [
        { name: 'partner-sync', url: receiverUrl, events: ['create', 'delete'], enabled: true },
      ],
    },
    {
      id: 2,
      name: 'contacts',
      fields: [
        { id: 1, name: 'name', type: 'single-line-text', required: true, unique: true },
        {
          id: 2,
          name: 'company',
          type: 'relationship',
          relatedTable: 'companies',
          relationType: 'many-to-one',
        },
      ],
    },
    {
      id: 3,
      name: 'notes',
      fields: [{ id: 1, name: 'body', type: 'long-text', required: true }],
    },
  ],
  automations: [
    nightlyReset,
    {
      name: 'welcome-company',
      trigger: { type: 'record', table: 'companies', events: ['create', 'delete'] },
      actions: [
        {
          name: 'greet',
          type: 'code',
          operator: 'runTypescript',
          props: { code: 'async function execute() { return { greeted: true } }' },
        },
      ],
    },
  ],
})

const SEED_FILES: Readonly<Record<string, string>> = {
  'seed/users.yaml': [
    'users:',
    `  - email: ${INES.email}`,
    '    name: Inès Moreau',
    '    role: admin',
    `    password: '${INES.password}'`,
    `  - email: ${AHMED.email}`,
    '    name: Ahmed Benali',
    '    role: member',
    '',
  ].join('\n'),
  'seed/companies.yaml': [
    'records:',
    '  - key: lumen',
    '    fields:',
    '      name: Lumen Ateliers',
    '      city: Lyon',
    '  - key: ferro',
    '    fields:',
    '      name: Ferro & Fils',
    '      city: Nantes',
    '',
  ].join('\n'),
  'seed/contacts.yaml': [
    'records:',
    '  - key: claire',
    '    fields:',
    '      name: Claire Dubois',
    "      company: '@companies.lumen'",
    '',
  ].join('\n'),
}

/** The seed state, as the database must hold it after every reset. */
const SEEDED_COMPANIES = [
  { name: 'Ferro & Fils', city: 'Nantes' },
  { name: 'Lumen Ateliers', city: 'Lyon' },
]
const SEEDED_CONTACTS = [{ contact: 'Claire Dubois', company: 'Lumen Ateliers' }]
const SEEDED_EMAILS = [AHMED.email, INES.email]

// ─── Dialect-aware access to the demo's database ────────────────────────────

type Dialect = 'sqlite' | 'postgres'

/** The system tables each engine names differently. */
interface SystemTables {
  readonly users: string
  readonly sessions: string
  readonly activity: string
  readonly comments: string
  readonly favorites: string
  readonly accounts: string
}

const SYSTEM_TABLES: Readonly<Record<Dialect, SystemTables>> = {
  sqlite: {
    users: 'auth_user',
    sessions: 'auth_session',
    activity: 'system_activity_logs',
    comments: 'system_record_comments',
    favorites: 'system_user_favorites',
    accounts: 'auth_account',
  },
  postgres: {
    users: 'auth."user"',
    sessions: 'auth.session',
    activity: 'system.activity_logs',
    comments: 'system.record_comments',
    favorites: 'system.user_favorites',
    accounts: 'auth.account',
  },
}

interface Queryable {
  readonly rows: (sql: string) => Promise<readonly Record<string, unknown>[]>
  readonly close: () => Promise<void>
}

const sqliteQueryable = (path: string): Queryable => {
  const manager = new SqliteTestManager(path)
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

/** A demo project on disk, its database, and the env every process it runs shares. */
interface Demo {
  readonly project: AssetProject
  readonly dialect: Dialect
  readonly env: Record<string, string>
  readonly q: Queryable
  readonly sys: SystemTables
}

const openDemo = async (
  config: AppEncoded,
  files: Readonly<Record<string, string>>,
  dialect: Dialect,
  testInfo: { workerIndex: number }
): Promise<Demo> => {
  const project = await writeAssetProject(config, files)
  const dataDir = join(project.dir, '.sovrium')
  const base = {
    SOVRIUM_DATA_DIR: dataDir,
    AUTH_SECRET,
    STORAGE_PROVIDER: 'local',
    STORAGE_LOCAL_DIRECTORY: join(project.dir, 'storage'),
    ...ALLOW_PRIVATE_OUTBOUND,
  }
  if (dialect === 'postgres') {
    const databaseUrl = await (
      await getTemplateManager()
    ).duplicateTemplate(generateTestDatabaseName(testInfo))
    return {
      project,
      dialect,
      env: { ...base, DATABASE_URL: databaseUrl },
      q: await postgresQueryable(databaseUrl),
      sys: SYSTEM_TABLES.postgres,
    }
  }
  const dbPath = join(dataDir, 'database.db')
  return {
    project,
    dialect,
    env: { ...base, DATABASE_URL: `file:${dbPath}` },
    q: sqliteQueryable(dbPath),
    sys: SYSTEM_TABLES.sqlite,
  }
}

const closeDemo = async (demo: Demo): Promise<void> => {
  await demo.q.close()
  await demo.project.cleanup()
}

/** Fill the demo the way its operator first did: `sovrium seed`. */
const seedDemo = async (demo: Demo): Promise<void> => {
  const { stderr, exitCode } = await captureCliCommand('seed', [demo.project.configPath], {
    env: { ...demo.env, SOVRIUM_SEED_PASSWORD: SEED_PASSWORD },
    timeout: 90_000,
  })
  expect(stderr).toBe('')
  expect(exitCode).toBe(0)
}

/** Serve the demo, with the host's self-seed switch and seed password as given. */
const serveDemo = (
  demo: Demo,
  host: { readonly selfSeed: string; readonly seedPassword: string }
): Promise<CliServerResult> =>
  startCliWithConfigFile(demo.project.configPath, {
    port: 0,
    dataDir: demo.env.SOVRIUM_DATA_DIR,
    env: {
      ...demo.env,
      SOVRIUM_SELF_SEED: host.selfSeed,
      SOVRIUM_SEED_PASSWORD: host.seedPassword,
    },
  })

/**
 * One JSON request on the project server, as the session's user. `request` is
 * the method and the path, `'POST /api/tables/notes/records'`.
 */
const call = async (
  server: CliServerResult,
  session: ProjectSession,
  request: string,
  body?: unknown
): Promise<{
  readonly status: number
  readonly json: Record<string, unknown>
  readonly receipt: string | null
}> => {
  const [method, path] = request.split(' ')
  const response = await fetch(`${server.url}${String(path)}`, {
    method,
    headers: { cookie: session.cookie, Origin: server.url, 'Content-Type': 'application/json' },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  })
  const text = await response.text()
  const json = (() => {
    try {
      return JSON.parse(text) as Record<string, unknown>
    } catch {
      return {}
    }
  })()
  return { status: response.status, json, receipt: response.headers.get('x-sovrium-wrote') }
}

/**
 * Listen to a table's change stream on the project server as the session's
 * user, until `signal` aborts; `frames()` is every `data:` frame heard so far.
 */
const listenTo = async (
  server: CliServerResult,
  session: ProjectSession,
  table: string,
  signal: AbortSignal
) => {
  const stream = await fetch(`${server.url}/api/tables/${table}/subscribe/sse`, {
    headers: { cookie: session.cookie, Origin: server.url, Accept: 'text/event-stream' },
    signal,
  })
  expect(stream.status).toBe(200)
  let received = ''
  void (async () => {
    const reader = stream.body!.getReader()
    const decoder = new TextDecoder()
    try {
      for (;;) {
        const { value, done } = await reader.read()
        if (done) return
        received += decoder.decode(value)
      }
    } catch {
      // the stream is aborted when the criterion ends
    }
  })()
  await expect.poll(() => received).toContain('"type":"subscribed"')
  const frames = () =>
    received
      .split('\n')
      .filter((line) => line.startsWith('data:'))
      .map((line) => JSON.parse(line.slice('data:'.length).trim()) as Record<string, unknown>)
  const told = () => frames().filter((frame) => frame['type'] === 'resync')
  const changes = () => frames().filter((frame) => frame['type'] === 'change')
  return { told, changes }
}

/** Whether a session cookie still opens a session. */
const sessionIsLive = async (
  server: CliServerResult,
  session: ProjectSession
): Promise<boolean> => {
  const { json } = await call(server, session, 'GET /api/auth/get-session')
  return typeof json === 'object' && json !== null && 'user' in json && json.user !== null
}

/** What a day on the demo leaves behind, for the assertions after the reset. */
interface DayOnTheDemo {
  readonly ines: ProjectSession
  readonly paul: ProjectSession
  readonly bruneauId: string
}

/**
 * A day on the demo: a visitor signs up, Inès adds a company, renames a seeded
 * one and writes a note. Each change is asserted, so the reset has something to
 * undo.
 */
const liveADay = async (demo: Demo, server: CliServerResult): Promise<DayOnTheDemo> => {
  const ines = await signInToProject(server.url, INES)

  const signUp = await fetch(`${server.url}/api/auth/sign-up/email`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Origin: server.url },
    body: JSON.stringify(PAUL),
  })
  expect(signUp.status).toBe(200)
  const paul = await signInToProject(server.url, { email: PAUL.email, password: PAUL.password })

  const created = await call(server, ines, 'POST /api/tables/companies/records', {
    fields: { name: 'Atelier Brun', city: 'Lille' },
  })
  expect(created.status).toBe(201)

  const [ferro] = await demo.q.rows(`SELECT id FROM companies WHERE name = 'Ferro & Fils'`)
  const renamed = await call(
    server,
    ines,
    `PATCH /api/tables/companies/records/${String(ferro?.id)}`,
    {
      fields: { name: 'Ferro Industries' },
    }
  )
  expect(renamed.status).toBe(200)

  const noted = await call(server, ines, 'POST /api/tables/notes/records', {
    fields: { body: 'Call Lumen back on Monday' },
  })
  expect(noted.status).toBe(201)

  // The visitor leaves traces the engine keeps beside the records: a comment
  // on a seeded company and a favourite of it
  const [lumen] = await demo.q.rows(`SELECT id FROM companies WHERE name = 'Lumen Ateliers'`)
  const commented = await call(
    server,
    paul,
    `POST /api/tables/companies/records/${String(lumen?.id)}/comments`,
    { content: 'Lovely workshop, I will visit on Saturday' }
  )
  expect(commented.status).toBe(201)
  const favourited = await call(server, paul, 'POST /api/favorites', {
    entityType: 'record',
    entityId: String(lumen?.id),
    tableName: 'companies',
  })
  expect(favourited.status).toBe(201)
  expect(await count(demo, demo.sys.comments)).toBe(1)
  expect(await count(demo, demo.sys.favorites)).toBe(1)

  return { ines, paul, bruneauId: String(created.json.id) }
}

/**
 * Sign in to a project server with Sovrium Cloud the way the console button
 * does — `POST /api/auth/sign-in/social` from the page's own context, so the
 * state cookie lands in its jar — then follow the browser to the stand-in Cloud
 * and back. The `platform-sso` fixture's own helper is bound to the
 * `startServerWithSchema` server; this is the same flow at an absolute address.
 */
const signInThroughCloud = async (
  page: Page,
  appUrl: string
): Promise<{ readonly path: string }> => {
  await page.goto(`${appUrl}/_admin/login`)
  const response = await page.request.post(`${appUrl}/api/auth/sign-in/social`, {
    data: {
      provider: CLOUD_PROVIDER_ID,
      callbackURL: '/_admin',
      errorCallbackURL: '/_admin/login',
    },
  })
  expect(response.status(), await response.text()).toBe(200)
  const { url } = (await response.json()) as { readonly url: string }
  const appOrigin = new URL(appUrl).origin
  await page.goto(url)
  await page.waitForURL(
    (current) => current.origin === appOrigin && !current.pathname.startsWith('/api/auth/'),
    { timeout: 15_000 }
  )
  return { path: new URL(page.url()).pathname }
}

/** The user the page's session on a project server names, or `null`. */
const sessionUserAt = async (
  page: Page,
  appUrl: string
): Promise<{ readonly id: string; readonly role?: string } | null> => {
  const response = await page.request.get(`${appUrl}/api/auth/get-session`)
  if (!response.ok()) return null
  const body = (await response.json()) as { readonly user?: { id: string; role?: string } } | null
  return body?.user ?? null
}

/** A password sign-in by fetch: what the answer says about a second factor and the user. */
const passwordSignIn = async (
  server: CliServerResult,
  credentials: { readonly email: string; readonly password: string }
): Promise<{
  readonly twoFactorRedirect?: boolean
  readonly user?: { readonly email?: string }
}> => {
  const response = await fetch(`${server.url}/api/auth/sign-in/email`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Origin: server.url },
    body: JSON.stringify(credentials),
  })
  expect(response.status).toBe(200)
  return (await response.json()) as {
    readonly twoFactorRedirect?: boolean
    readonly user?: { readonly email?: string }
  }
}

/** Read a stored file of the uploads bucket as the session's user. */
const readFile = (server: CliServerResult, session: ProjectSession, key: string) =>
  fetch(`${server.url}/api/buckets/uploads/files/${key}`, {
    headers: { cookie: session.cookie, Origin: server.url },
  })

/** Run the nightly reset now, as the admin, the way an operator checks it. */
const resetNow = (server: CliServerResult, admin: ProjectSession) =>
  call(server, admin, 'POST /api/automations/nightly-reset/trigger', {})

const companies = (demo: Demo) => demo.q.rows(`SELECT name, city FROM companies ORDER BY name`)
const contacts = (demo: Demo) =>
  demo.q.rows(
    `SELECT k.name AS contact, c.name AS company FROM contacts k
       LEFT JOIN companies c ON c.id = k.company
      ORDER BY k.name`
  )
const count = async (demo: Demo, table: string): Promise<number> =>
  Number((await demo.q.rows(`SELECT COUNT(*) AS n FROM ${table}`))[0]?.n ?? 0)
const emails = async (demo: Demo): Promise<readonly string[]> =>
  (await demo.q.rows(`SELECT email FROM ${demo.sys.users} ORDER BY email`)).map((row) =>
    String(row.email)
  )
/** The ids of every activity-log entry about the demo's tables. */
const activityIds = async (demo: Demo): Promise<ReadonlySet<string>> =>
  new Set(
    (
      await demo.q.rows(
        `SELECT id FROM ${demo.sys.activity} WHERE table_name IN ('companies', 'contacts', 'notes')`
      )
    ).map((row) => String(row.id))
  )

/** The demo holds exactly its seed: rows, accounts, no session, and no comment or favourite. */
const expectSeedState = async (demo: Demo): Promise<void> => {
  expect(await companies(demo)).toEqual(SEEDED_COMPANIES)
  expect(await contacts(demo)).toEqual(SEEDED_CONTACTS)
  expect(await count(demo, 'notes')).toBe(0)
  expect(await emails(demo)).toEqual(SEEDED_EMAILS)
  expect(await count(demo, demo.sys.sessions)).toBe(0)
  expect(await count(demo, demo.sys.comments)).toBe(0)
  expect(await count(demo, demo.sys.favorites)).toBe(0)
}

// ─── A partner receiving the companies webhook ──────────────────────────────

interface PartnerReceiver {
  readonly url: string
  /** `<event> <company name>` for each delivery, in arrival order. */
  readonly received: () => readonly string[]
  readonly stop: () => Promise<void>
}

const startPartnerReceiver = async (): Promise<PartnerReceiver> => {
  const received: string[] = []
  const server: Server = createServer((req, res) => {
    const chunks: Buffer[] = []
    req.on('data', (chunk: Buffer) => chunks.push(chunk))
    req.on('end', () => {
      try {
        const body = JSON.parse(Buffer.concat(chunks).toString('utf-8')) as {
          readonly event?: string
          readonly data?: { readonly record?: { readonly name?: string } }
        }
        received.push(`${String(body.event)} ${String(body.data?.record?.name)}`)
      } catch {
        received.push('unreadable delivery')
      }
      res.writeHead(200, { 'Content-Type': 'application/json' })
      res.end('{"received":true}')
    })
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const address = server.address()
  if (address === null || typeof address === 'string') throw new Error('receiver did not bind')
  return {
    url: `http://127.0.0.1:${String(address.port)}/partner/companies`,
    received: () => [...received],
    stop: () => new Promise<void>((resolve) => server.close(() => resolve())),
  }
}

/** How many runs an automation has recorded, read through the runs API. */
const runCount = async (
  server: CliServerResult,
  admin: ProjectSession,
  automationName: string
): Promise<number> => {
  const { status, json } = await call(
    server,
    admin,
    `GET /api/automations/runs?automationName=${automationName}`
  )
  if (status !== 200) return -1
  return ((json.runs as unknown[] | undefined) ?? []).length
}

// ─── Gate configs (no seed folder needed) ───────────────────────────────────

/** A weekly digest beside the reset: an ordinary cron, the listing's positive control. */
const weeklyDigest = {
  name: 'weekly-digest',
  trigger: { type: 'cron' as const, expression: '0 8 * * 1' },
  actions: [
    {
      name: 'compose',
      type: 'code' as const,
      operator: 'runTypescript' as const,
      props: { code: 'async function execute() { return { composed: true } }' },
    },
  ],
}

/** A weekly step that rewrites the contacts from their seed file (replace). */
const refreshContacts = {
  name: 'refresh-contacts',
  triggers: [{ type: 'cron' as const, expression: '0 6 * * 1' }],
  actions: [
    {
      name: 'refresh',
      type: 'app' as const,
      operator: 'seed' as const,
      props: { mode: 'replace' as const, tables: ['contacts'] },
    },
  ],
}

/** A run that writes the companies again from their seed file, emptying them first. */
const refreshCompanies = {
  name: 'refresh-companies',
  triggers: [{ type: 'cron' as const, expression: '0 6 1 * *' }],
  actions: [
    {
      name: 'refresh',
      type: 'app' as const,
      operator: 'seed' as const,
      props: { mode: 'replace' as const, tables: ['companies'] },
    },
  ],
}

/**
 * The demo with the companies refresh, its contacts keeping their row when
 * their company goes (the link is emptied), so a replace of the companies
 * alone can clear them.
 */
const withCompaniesRefresh = (base: AppEncoded): AppEncoded => ({
  ...base,
  tables: (base.tables ?? []).map((table) =>
    table.name === 'contacts'
      ? {
          ...table,
          fields: table.fields.map((field) =>
            field.name === 'company' ? { ...field, onDelete: 'set-null' } : field
          ),
        }
      : table
  ),
  automations: [...(base.automations ?? []), refreshCompanies],
})

/** The reset kept as an action template, for automations that run it by name. */
const wipeTemplate = {
  name: 'wipe-to-seed',
  action: {
    name: 'wipe',
    type: 'app' as const,
    operator: 'seed' as const,
    props: { mode: 'reset' as const },
  },
}

/** A nightly reset that runs the template instead of writing the step. */
const resetByTemplate = {
  name: 'nightly-reset-by-template',
  trigger: { type: 'cron' as const, expression: '7 4 * * *' },
  actions: [{ name: 'reset', $ref: 'wipe-to-seed' }],
}

/** A reset only an administrator starts, holding the step itself. */
const resetByHand = {
  name: 'reset-by-hand',
  trigger: { type: 'manual' as const, requiredRole: 'admin' },
  actions: [
    {
      name: 'reset',
      type: 'app' as const,
      operator: 'seed' as const,
      props: { mode: 'reset' as const },
    },
  ],
}

/** A nightly run that hands the reset to the administrators' automation. */
const resetByCall = {
  name: 'nightly-reset-by-call',
  trigger: { type: 'cron' as const, expression: '9 4 * * *' },
  actions: [
    {
      name: 'handOver',
      type: 'automation' as const,
      operator: 'call' as const,
      props: { name: 'reset-by-hand', mode: 'sync' as const },
    },
  ],
}

/** A top-up that only fills empty tables: allowed by any non-empty switch. */
const morningTopUp = {
  name: 'morning-top-up',
  trigger: { type: 'cron' as const, expression: '0 6 * * *' },
  actions: [
    {
      name: 'topUp',
      type: 'app' as const,
      operator: 'seed' as const,
      props: { mode: 'if-empty' as const },
    },
  ],
}

const gatedDemo = (automations: AppEncoded['automations']): AppEncoded => ({
  name: 'atelier-crm',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  tables: [
    {
      id: 1,
      name: 'companies',
      fields: [{ id: 1, name: 'name', type: 'single-line-text', required: true }],
    },
  ],
  automations,
})

interface ListedAutomation {
  readonly name: string
  readonly trigger?: { readonly nextRunAt?: string }
}

// ─── The shared account of a public demo ────────────────────────────────────

/**
 * The host's operator account a public demo shares with every visitor: the
 * host bootstraps it with `AUTH_ADMIN_EMAIL` / `AUTH_ADMIN_PASSWORD`, and the
 * demo's sign-in page shows that password to anyone.
 */
const SHARED = { email: 'demo@demo-host.example', password: 'Shared-Demo-Pass-2026!' }

/** The demo CRM offering every sign-in method a visitor could add to the shared account. */
const sharedAccountCrm = (receiverUrl: string): AppEncoded => ({
  ...demoCrm(receiverUrl),
  auth: {
    strategies: [{ type: 'emailAndPassword' }],
    apiKeys: true,
    twoFactor: true,
    passkeys: true,
  },
})

/** The host env of the shared demo: the switch, the seed password and the operator pair. */
const sharedHostEnv = (demo: Demo): Record<string, string> => ({
  ...demo.env,
  SOVRIUM_SELF_SEED: 'reset',
  SOVRIUM_SEED_PASSWORD: SEED_PASSWORD,
  AUTH_ADMIN_EMAIL: SHARED.email,
  AUTH_ADMIN_PASSWORD: SHARED.password,
})

/** A shared demo, served: its database, its server, the operator account's id and the host env. */
interface SharedDemo {
  readonly demo: Demo
  readonly server: CliServerResult
  readonly operatorId: string
  /** The env the server runs with, for a host command such as `sovrium seed --baseline`. */
  readonly hostEnv: Record<string, string>
}

/** A variant of the shared demo: another config built on the same CRM, extra host variables. */
interface SharedDemoVariant {
  readonly config?: (receiverUrl: string) => AppEncoded
  readonly env?: Readonly<Record<string, string>>
}

/**
 * Boot the shared demo on an EMPTY database — the server bootstraps the
 * operator only while the database holds no account — run `body`, and clean up.
 */
const withSharedDemo = async (
  dialect: Dialect,
  testInfo: { workerIndex: number },
  body: (shared: SharedDemo) => Promise<void>,
  variant: SharedDemoVariant = {}
): Promise<void> => {
  const partner = await startPartnerReceiver()
  const config = (variant.config ?? sharedAccountCrm)(partner.url)
  const demo = await openDemo(config, SEED_FILES, dialect, testInfo)
  try {
    const hostEnv = { ...sharedHostEnv(demo), ...variant.env }
    const server = await startCliWithConfigFile(demo.project.configPath, {
      port: 0,
      dataDir: demo.env.SOVRIUM_DATA_DIR,
      env: hostEnv,
    })
    try {
      const [operator] = await demo.q.rows(
        `SELECT id FROM ${demo.sys.users} WHERE email = '${SHARED.email}'`
      )
      expect(operator?.id).toBeDefined()
      await body({ demo, server, operatorId: String(operator?.id), hostEnv })
    } finally {
      await server.cleanup()
    }
  } finally {
    await closeDemo(demo)
    await partner.stop()
  }
}

/** An auth table, as each engine names it. */
const authTable = (demo: Demo, table: string): string =>
  demo.dialect === 'sqlite' ? `auth_${table}` : `auth.${table}`

/** "Now", written as each engine stores an auth timestamp. */
const storedNow = (demo: Demo): string => (demo.dialect === 'sqlite' ? String(Date.now()) : 'now()')

/** Whether an API key opens the companies table: the status it answers with. */
const keyOpens = async (server: CliServerResult, key: string): Promise<number> =>
  (
    await fetch(`${server.url}/api/tables/companies/records`, {
      headers: { 'x-api-key': key },
    })
  ).status

/** Create an API key as the session's user, and answer the key. */
const createApiKey = async (
  server: CliServerResult,
  session: ProjectSession,
  name: string
): Promise<string> => {
  const created = await call(server, session, 'POST /api/auth/api-key/create', { name })
  expect(created.status).toBe(200)
  return String(created.json.key)
}

/** Turn two-step verification on for the session's user, and answer its TOTP secret. */
const enableSecondFactor = async (
  server: CliServerResult,
  session: ProjectSession,
  password: string
): Promise<string> => {
  const enabled = await call(server, session, 'POST /api/auth/two-factor/enable', { password })
  expect(enabled.status).toBe(200)
  const secret = String(enabled.json.totpURI).match(/secret=([A-Z2-7]+)/)?.[1] ?? ''
  const verified = await call(server, session, 'POST /api/auth/two-factor/verify-totp', {
    code: generateSync({ secret }),
  })
  expect(verified.status).toBe(200)
  return secret
}

/** The cookies a response sets, as one `cookie` header. */
const cookiesOf = (response: Response): string =>
  response.headers
    .getSetCookie()
    .map((cookie) => cookie.split(';')[0])
    .join('; ')

/**
 * Sign in with a password and then a TOTP code, the way the login form does
 * once two-step verification is on, and answer the session it opens.
 */
const signInWithSecondFactor = async (
  server: CliServerResult,
  credentials: { readonly email: string; readonly password: string },
  secret: string
): Promise<ProjectSession> => {
  const first = await fetch(`${server.url}/api/auth/sign-in/email`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Origin: server.url },
    body: JSON.stringify(credentials),
  })
  expect(first.status).toBe(200)
  expect(((await first.json()) as { twoFactorRedirect?: boolean }).twoFactorRedirect).toBe(true)
  const verified = await fetch(`${server.url}/api/auth/two-factor/verify-totp`, {
    method: 'POST',
    headers: { cookie: cookiesOf(first), 'Content-Type': 'application/json', Origin: server.url },
    body: JSON.stringify({ code: generateSync({ secret }) }),
  })
  expect(verified.status).toBe(200)
  return { cookie: cookiesOf(verified) }
}

/** A passkey of `userId`, written as the passkey plugin stores a saved authenticator. */
const savePasskeyRow = (
  demo: Demo,
  userId: string,
  passkey: { readonly id: string; readonly name: string }
) =>
  demo.q.rows(
    `INSERT INTO ${authTable(demo, 'passkey')}
       (id, name, public_key, user_id, credential_id, counter, device_type, backed_up, transports, created_at)
     VALUES ('${passkey.id}', '${passkey.name}', 'pQECAyYgASFYIA${passkey.id}', '${userId}',
             'cred-${passkey.id}', 0, 'singleDevice', ${demo.dialect === 'sqlite' ? '0' : 'false'},
             'internal', ${storedNow(demo)})`
  )

/** A sign-in account linked to `userId`, written as a social sign-in links one to an existing user. */
const linkSignInRow = (
  demo: Demo,
  userId: string,
  link: { readonly id: string; readonly provider: string; readonly accountId: string }
) =>
  demo.q.rows(
    `INSERT INTO ${demo.sys.accounts} (id, account_id, provider_id, user_id, created_at, updated_at)
     VALUES ('${link.id}', '${link.accountId}', '${link.provider}', '${userId}',
             ${storedNow(demo)}, ${storedNow(demo)})`
  )

/** The sign-in material `userId` holds beside its sessions, named so a test can compare it. */
const signInMaterialOf = async (
  demo: Demo,
  userId: string
): Promise<{
  readonly apiKeys: readonly string[]
  readonly secondFactors: number
  readonly passkeys: readonly string[]
  readonly providers: readonly string[]
}> => {
  const names = async (sql: string, column: string) =>
    (await demo.q.rows(sql)).map((row) => String(row[column]))
  return {
    apiKeys: await names(
      `SELECT name FROM ${authTable(demo, 'api_key')} WHERE reference_id = '${userId}' ORDER BY name`,
      'name'
    ),
    secondFactors: Number(
      (
        await demo.q.rows(
          `SELECT COUNT(*) AS n FROM ${authTable(demo, 'two_factor')} WHERE user_id = '${userId}'`
        )
      )[0]?.n ?? 0
    ),
    passkeys: await names(
      `SELECT name FROM ${authTable(demo, 'passkey')} WHERE user_id = '${userId}' ORDER BY name`,
      'name'
    ),
    providers: await names(
      `SELECT provider_id FROM ${demo.sys.accounts} WHERE user_id = '${userId}' ORDER BY provider_id`,
      'provider_id'
    ),
  }
}

/**
 * What a visitor signed in with the public password adds to the shared
 * account during a day: an API key and two-step verification through the
 * app, a passkey and a GitHub sign-in as those features store them. Each is
 * asserted to work, so the reset has something real to take away.
 *
 * Turning two-step verification on signs out every session the account held,
 * so the caller runs the reset from a session opened afterwards: it is
 * answered beside the key, signed in with the password and the second factor.
 */
const visitorAddsSignInMethods = async (
  shared: SharedDemo,
  tag: string
): Promise<{ readonly apiKey: string; readonly desk: ProjectSession }> => {
  const { demo, server, operatorId } = shared
  const visitor = await signInToProject(server.url, SHARED)
  const apiKey = await createApiKey(server, visitor, `visitor-script-${tag}`)
  expect(await keyOpens(server, apiKey)).toBe(200)
  await savePasskeyRow(demo, operatorId, { id: `visitor-${tag}`, name: `Visitor phone ${tag}` })
  await linkSignInRow(demo, operatorId, {
    id: `visitor-github-${tag}`,
    provider: 'github',
    accountId: `visitor-gh-${tag}`,
  })
  const secret = await enableSecondFactor(server, visitor, SHARED.password)
  // (control: the public password alone no longer finishes a sign-in)
  expect((await passwordSignIn(server, SHARED)).twoFactorRedirect).toBe(true)
  return { apiKey, desk: await signInWithSecondFactor(server, SHARED, secret) }
}

/**
 * The shared account holds only its password: the visitor's key no longer
 * opens anything, the password signs in with no second factor, and no
 * passkey, key or linked sign-in is left on it.
 */
const expectOnlyThePassword = async (shared: SharedDemo, apiKey: string): Promise<void> => {
  const { demo, server, operatorId } = shared
  expect(await keyOpens(server, apiKey)).toBe(401)
  const signedIn = await passwordSignIn(server, SHARED)
  expect(signedIn.twoFactorRedirect).toBeUndefined()
  expect(signedIn.user?.email).toBe(SHARED.email)
  expect(await signInMaterialOf(demo, operatorId)).toEqual({
    apiKeys: [],
    secondFactors: 0,
    passkeys: [],
    providers: ['credential'],
  })
}

/**
 * `-016`, as the regression walks it: on the very first reset — no baseline
 * recorded yet — what a visitor added to the shared account goes.
 */
const expectFirstResetLeavesOnlyThePassword = async (shared: SharedDemo): Promise<void> => {
  // GIVEN: before any reset ever ran, a visitor added sign-in methods to the
  // account. Turning two-step verification on signed out every session it held,
  // so the reset runs from a desk session opened afterwards.
  const { apiKey, desk } = await visitorAddsSignInMethods(shared, 'day-one')

  // WHEN: the first reset runs
  expect((await resetNow(shared.server, desk)).json.status).toBe('completed')

  // THEN: the account keeps only its password
  await expectOnlyThePassword(shared, apiKey)
}

/**
 * `-012`, as the regression walks it: once a reset has recorded the shared
 * account's baseline, what a visitor adds after it goes at the next one.
 * Expects a reset to have run already.
 */
const expectNextResetRemovesWhatWasAdded = async (shared: SharedDemo): Promise<void> => {
  // GIVEN: a visitor added sign-in methods since the previous reset. Turning
  // two-step verification on signed out every session it held, so the reset
  // runs from a desk session opened afterwards.
  const { apiKey, desk } = await visitorAddsSignInMethods(shared, 'day-two')

  // WHEN: the next reset runs
  expect((await resetNow(shared.server, desk)).json.status).toBe('completed')

  // THEN: the account is back to the baseline the previous reset recorded: its password only
  await expectOnlyThePassword(shared, apiKey)
}

/**
 * `-015`, as the regression walks it: what a visitor changed on the shared
 * account — its email, name, avatar and password — is put back by the next
 * reset, on the same account. Runs a first reset itself, to record the baseline.
 */
const expectResetPutsBackChangedProfile = async (shared: SharedDemo): Promise<void> => {
  // GIVEN: the public demo's shared account, recorded by a reset
  const { demo, server, operatorId } = shared
  const desk = await signInToProject(server.url, SHARED)
  expect((await resetNow(server, desk)).json.status).toBe('completed')
  const profile = () =>
    demo.q.rows(`SELECT id, name, email, image FROM ${demo.sys.users} WHERE id = '${operatorId}'`)
  const [recorded] = await profile()

  // AND: a visitor signed in with the public password renamed the
  // account and changed its password, then its email and avatar were
  // changed as the profile page's email change and avatar upload leave them
  const visitor = await signInToProject(server.url, SHARED)
  const renamed = await call(server, visitor, 'POST /api/auth/update-user', {
    name: 'Taken Over',
  })
  expect(renamed.status).toBe(200)
  const takenPassword = 'Visitor-Took-It-2026!'
  const changed = await call(server, visitor, 'POST /api/auth/change-password', {
    currentPassword: SHARED.password,
    newPassword: takenPassword,
  })
  expect(changed.status).toBe(200)
  await demo.q.rows(
    `UPDATE ${demo.sys.users}
        SET email = 'visitor@takeover.example', image = 'avatars/visitor-face.webp'
      WHERE id = '${operatorId}'`
  )
  // (control: the public password no longer signs in)
  const locked = await fetch(`${server.url}/api/auth/sign-in/email`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Origin: server.url },
    body: JSON.stringify({ email: 'visitor@takeover.example', password: SHARED.password }),
  })
  expect(locked.status).toBe(401)

  // WHEN: the nightly reset runs
  const desk2 = await signInToProject(server.url, {
    email: 'visitor@takeover.example',
    password: takenPassword,
  })
  expect((await resetNow(server, desk2)).json.status).toBe('completed')

  // THEN: it is the same account, with the email, name and avatar it had
  // at the previous reset — it was kept, not erased as an unlisted stranger
  expect(await profile()).toEqual([recorded])
  expect(await emails(demo)).toContain(SHARED.email)
  expect(await emails(demo)).not.toContain('visitor@takeover.example')

  // AND: the public password signs in again, and the visitor's does not
  expect((await passwordSignIn(server, SHARED)).user?.email).toBe(SHARED.email)
  const refused = await fetch(`${server.url}/api/auth/sign-in/email`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Origin: server.url },
    body: JSON.stringify({ email: SHARED.email, password: takenPassword }),
  })
  expect(refused.status).toBe(401)
}

/**
 * `-017`, as the regression walks it: two kept accounts whose addresses a
 * visitor swapped, and a ban and a scheduled erasure put on the shared one,
 * are all undone by the next reset. Runs a first reset itself, to record the
 * baselines.
 */
const expectResetUndoesSwapAndBan = async (shared: SharedDemo): Promise<void> => {
  // GIVEN: the shared account and Inès, both recorded by a reset
  const { demo, server, operatorId } = shared
  const desk = await signInToProject(server.url, SHARED)
  expect((await resetNow(server, desk)).json.status).toBe('completed')
  const [ines] = await demo.q.rows(`SELECT id FROM ${demo.sys.users} WHERE email = '${INES.email}'`)
  const inesId = String(ines?.id)
  const inesDesk = await signInToProject(server.url, INES)

  // AND: a visitor holding the public password gave each account the other's
  // address, banned the shared account and scheduled it for erasure, as the
  // admin's user edit, ban and an erasure request leave them
  const yes = demo.dialect === 'sqlite' ? '1' : 'true'
  const tomorrow =
    demo.dialect === 'sqlite' ? String(Date.now() + 86_400_000) : `now() + interval '1 day'`
  await demo.q.rows(
    `UPDATE ${demo.sys.users} SET email = 'swap@takeover.example' WHERE id = '${operatorId}'`
  )
  await demo.q.rows(`UPDATE ${demo.sys.users} SET email = '${SHARED.email}' WHERE id = '${inesId}'`)
  await demo.q.rows(
    `UPDATE ${demo.sys.users}
        SET email = '${INES.email}', banned = ${yes}, ban_reason = 'taken over',
            "scheduledErasureAt" = ${tomorrow}
      WHERE id = '${operatorId}'`
  )
  // (control: the public password no longer signs in to the shared account)
  const locked = await fetch(`${server.url}/api/auth/sign-in/email`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Origin: server.url },
    body: JSON.stringify(SHARED),
  })
  expect(locked.status).not.toBe(200)

  // WHEN: the nightly reset runs
  expect((await resetNow(server, inesDesk)).json.status).toBe('completed')

  // THEN: each account has its own address back, under its own id, and the
  // shared one is neither banned nor scheduled for erasure
  const after = await demo.q.rows(
    `SELECT id, email, banned, ban_reason, "scheduledErasureAt" AS erasure
       FROM ${demo.sys.users} WHERE id IN ('${operatorId}', '${inesId}') ORDER BY email`
  )
  expect(after.map((row) => [String(row.id), String(row.email)])).toEqual(
    [
      [operatorId, SHARED.email],
      [inesId, INES.email],
    ].sort((a, b) => a[1]!.localeCompare(b[1]!))
  )
  const operatorRow = after.find((row) => String(row.id) === operatorId)
  expect(Number(operatorRow?.banned ?? 0)).toBe(0)
  expect(operatorRow?.ban_reason ?? null).toBeNull()
  expect(operatorRow?.erasure ?? null).toBeNull()

  // AND: each password signs in to its own account again
  expect((await passwordSignIn(server, SHARED)).user?.email).toBe(SHARED.email)
  expect((await passwordSignIn(server, INES)).user?.email).toBe(INES.email)
}

/**
 * `-014`, as the regression walks it: the sign-in methods the operator recorded
 * with `sovrium seed --baseline` survive the next reset and keep working, and
 * what was added after the baseline goes.
 */
const expectBaselineKeepsOperatorMaterial = async (shared: SharedDemo): Promise<void> => {
  // GIVEN: an account reset every night, recorded by a reset
  const { demo, server, operatorId } = shared
  const desk = await signInToProject(server.url, SHARED)
  expect((await resetNow(server, desk)).json.status).toBe('completed')

  // AND: the operator set up its own sign-in methods: two-step verification,
  // then an API key for a deploy script, a passkey and a GitHub sign-in. The
  // second factor comes first: turning it on signs out every session and
  // revokes every API key the account held, so the key is minted after it.
  const operator = await signInToProject(server.url, SHARED)
  const secret = await enableSecondFactor(server, operator, SHARED.password)
  const operatorDesk = await signInWithSecondFactor(server, SHARED, secret)
  const deployKey = await createApiKey(server, operatorDesk, 'deploy-script')
  await savePasskeyRow(demo, operatorId, { id: 'ops-laptop', name: 'Operator laptop' })
  await linkSignInRow(demo, operatorId, {
    id: 'ops-github',
    provider: 'github',
    accountId: 'ops-gh-4721',
  })

  // AND: recorded them as the account's baseline from the host
  const recorded = await captureCliCommand('seed', [demo.project.configPath, '--baseline'], {
    env: sharedHostEnv(demo),
    timeout: 90_000,
  })
  expect(recorded.exitCode).toBe(0)
  expect(recorded.stdout).toContain(SHARED.email)

  // AND: one more API key was created after the baseline
  const desk2 = await signInWithSecondFactor(server, SHARED, secret)
  const laterKey = await createApiKey(server, desk2, 'added-after-baseline')
  expect(await keyOpens(server, laterKey)).toBe(200)

  // WHEN: the nightly reset runs
  expect((await resetNow(server, desk2)).json.status).toBe('completed')

  // THEN: the key added after the baseline is gone, and the deploy key still opens the app
  expect(await keyOpens(server, laterKey)).toBe(401)
  expect(await keyOpens(server, deployKey)).toBe(200)

  // AND: the password still asks for the second factor, and the
  // operator's own code completes the sign-in
  expect((await passwordSignIn(server, SHARED)).twoFactorRedirect).toBe(true)
  const back = await signInWithSecondFactor(server, SHARED, secret)
  expect(await sessionIsLive(server, back)).toBe(true)

  // AND: the passkey and the GitHub sign-in are still on the account,
  // and the sessions opened before the reset are gone
  expect(await signInMaterialOf(demo, operatorId)).toEqual({
    apiKeys: ['deploy-script'],
    secondFactors: 1,
    passkeys: ['Operator laptop'],
    providers: ['credential', 'github'],
  })
  expect(await sessionIsLive(server, desk2)).toBe(false)
}

/** A system table, as each engine names it. */
const systemTable = (demo: Demo, table: string): string =>
  demo.dialect === 'sqlite' ? `system_${table}` : `system.${table}`

/** Record every kept account's current state as its baseline, from the host. */
const recordBaseline = async (shared: SharedDemo): Promise<void> => {
  const recorded = await captureCliCommand('seed', [shared.demo.project.configPath, '--baseline'], {
    env: shared.hostEnv,
    timeout: 90_000,
  })
  expect(recorded.exitCode).toBe(0)
  expect(recorded.stdout).toContain(SHARED.email)
}

/** Register an OAuth client the way an MCP client does, signed in or not, and answer its id. */
const registerOAuthClient = async (
  server: CliServerResult,
  session: ProjectSession | undefined,
  name: string
): Promise<string> => {
  const response = await fetch(`${server.url}/api/auth/oauth2/register`, {
    method: 'POST',
    headers: {
      ...(session === undefined ? {} : { cookie: session.cookie }),
      Origin: server.url,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      client_name: name,
      redirect_uris: ['http://127.0.0.1:33418/callback'],
      application_type: 'native',
      token_endpoint_auth_method: 'none',
    }),
  })
  expect(response.status, await response.clone().text()).toBe(201)
  return String(((await response.json()) as { client_id?: string }).client_id)
}

/**
 * `-018`, as the regression walks it: the OAuth client the operator
 * registered before `sovrium seed --baseline` stays with its resource links;
 * a client registered by the account after it, an ownerless client and the
 * client-assertion ledger go, and so does a resource only a removed client
 * linked. Runs a first reset itself.
 */
const expectBaselineKeepsOAuthClients = async (shared: SharedDemo): Promise<void> => {
  const { demo, server, operatorId } = shared
  const clients = authTable(demo, 'oauth_client')
  const links = authTable(demo, 'oauth_client_resource')
  const resources = authTable(demo, 'oauth_resource')
  const assertions = authTable(demo, 'oauth_client_assertion')

  // GIVEN: the shared account, recorded by a first reset
  const desk = await signInToProject(server.url, SHARED)
  expect((await resetNow(server, desk)).json.status).toBe('completed')

  // AND: the operator registered the deploy CLI as an OAuth client, and
  // recorded it as the account's baseline from the host
  const operator = await signInToProject(server.url, SHARED)
  const opsClient = await registerOAuthClient(server, operator, 'Ops deploy CLI')
  await recordBaseline(shared)
  const opsRow = () =>
    demo.q.rows(
      `SELECT client_id, user_id, name, redirect_uris, token_endpoint_auth_method
         FROM ${clients} WHERE client_id = '${opsClient}'`
    )
  const opsLinks = () =>
    demo.q.rows(
      `SELECT resource_id FROM ${links} WHERE client_id = '${opsClient}' ORDER BY resource_id`
    )
  const [recordedRow] = await opsRow()
  expect(recordedRow?.user_id).toBe(operatorId)
  const recordedLinks = await opsLinks()
  expect(recordedLinks.length).toBeGreaterThan(0)
  const engineResources = (
    await demo.q.rows(`SELECT identifier FROM ${resources} ORDER BY identifier`)
  ).map((row) => String(row.identifier))

  // AND: since then a visitor signed in with the public password registered
  // a scraper as a client of the shared account, an MCP client registered
  // with no account at all, a client assertion was spent, and a resource was
  // registered and linked to the visitor's client — as those endpoints store them
  const visitor = await signInToProject(server.url, SHARED)
  const visitorClient = await registerOAuthClient(server, visitor, 'Visitor scraper')
  const ownerless = await registerOAuthClient(server, undefined, 'Unnamed MCP client')
  await demo.q.rows(
    `INSERT INTO ${assertions} (id, expires_at)
     VALUES ('jti-visitor-assertion-1', ${storedNow(demo)})`
  )
  await demo.q.rows(
    `INSERT INTO ${resources} (id, identifier, name)
     VALUES ('visitor-resource', 'https://visitor.example/api', 'Visitor API')`
  )
  await demo.q.rows(
    `INSERT INTO ${links} (id, client_id, resource_id)
     VALUES ('visitor-link', '${visitorClient}', 'https://visitor.example/api')`
  )
  // (control: both new clients exist, one owned by the shared account and one by nobody)
  expect(
    await demo.q.rows(
      `SELECT client_id, user_id FROM ${clients}
        WHERE client_id IN ('${visitorClient}', '${ownerless}') ORDER BY name`
    )
  ).toEqual([
    { client_id: ownerless, user_id: null },
    { client_id: visitorClient, user_id: operatorId },
  ])

  // WHEN: the nightly reset runs
  expect((await resetNow(server, visitor)).json.status).toBe('completed')

  // THEN: the operator's client is the only one left, exactly as recorded,
  // with the resource links it had
  expect(
    (await demo.q.rows(`SELECT client_id FROM ${clients}`)).map((row) => row.client_id)
  ).toEqual([opsClient])
  expect(await opsRow()).toEqual([recordedRow])
  expect(await opsLinks()).toEqual(recordedLinks)

  // AND: the assertion ledger is empty, and the visitor's resource went with
  // the only client that linked it, while the engine's own resources stay
  expect(await count(demo, assertions)).toBe(0)
  expect(
    (await demo.q.rows(`SELECT identifier FROM ${resources} ORDER BY identifier`)).map((row) =>
      String(row.identifier)
    )
  ).toEqual(engineResources)
}

/** One third-party connection, written as the connection list stores one. */
const saveConnection = (
  demo: Demo,
  connection: { readonly id: string; readonly name: string; readonly provider: string }
) =>
  demo.q.rows(
    `INSERT INTO ${systemTable(demo, 'connections')}
       (id, name, provider, type, credentials, created_at, updated_at)
     VALUES ('${connection.id}', '${connection.name}', '${connection.provider}', 'oauth2',
             '{"clientId":"public-client-id"}', ${storedNow(demo)}, ${storedNow(demo)})`
  )

/** A person's connected account, written as the consent callback stores it (sealed tokens). */
const saveUserToken = (
  demo: Demo,
  token: {
    readonly id: string
    readonly connectionId: string
    readonly userId: string
    readonly access: string
  }
) =>
  demo.q.rows(
    `INSERT INTO ${systemTable(demo, 'connection_tokens')}
       (id, connection_id, user_id, access_token, refresh_token, created_at, updated_at)
     VALUES ('${token.id}', '${token.connectionId}', '${token.userId}', '${token.access}',
             'v1:sealed-refresh-${token.id}', ${storedNow(demo)}, ${storedNow(demo)})`
  )

/**
 * The app's shared credential for a connection, written as the store keeps
 * one: consented by an operator, or — with a grant fingerprint — obtained
 * with the connection's own client credentials.
 */
const saveAppToken = (
  demo: Demo,
  token: {
    readonly id: string
    readonly connectionId: string
    readonly access: string
    readonly fingerprint?: string
  }
) =>
  demo.q.rows(
    `INSERT INTO ${systemTable(demo, 'connection_app_tokens')}
       (id, connection_id, access_token, grant_fingerprint, created_at, updated_at)
     VALUES ('${token.id}', '${token.connectionId}', '${token.access}',
             ${token.fingerprint === undefined ? 'NULL' : `'${token.fingerprint}'`},
             ${storedNow(demo)}, ${storedNow(demo)})`
  )

/**
 * `-019`, as the regression walks it: a connected third-party account the
 * operator recorded with `sovrium seed --baseline` stays — with the tokens
 * it holds now, refreshed since — and one deleted since comes back; a
 * connection made after the baseline, by any kept account or for the whole
 * app, goes, and a token the app obtained with its own client credentials is
 * cleared. Runs a first reset itself.
 */
const expectBaselineKeepsConnectedAccounts = async (shared: SharedDemo): Promise<void> => {
  const { demo, server, operatorId } = shared
  const userTokens = systemTable(demo, 'connection_tokens')
  const appTokens = systemTable(demo, 'connection_app_tokens')

  // GIVEN: the shared account, recorded by a first reset, on an app with
  // four connections
  const desk = await signInToProject(server.url, SHARED)
  expect((await resetNow(server, desk)).json.status).toBe('completed')
  await saveConnection(demo, { id: 'conn-hubspot', name: 'hubspot', provider: 'hubspot' })
  await saveConnection(demo, { id: 'conn-notion', name: 'notion', provider: 'notion' })
  await saveConnection(demo, { id: 'conn-slack', name: 'team-slack', provider: 'slack' })
  await saveConnection(demo, { id: 'conn-github', name: 'github-org', provider: 'github' })
  await saveConnection(demo, { id: 'conn-billing', name: 'billing-api', provider: 'stripe' })

  // AND: the operator connected their HubSpot account and the team's Slack
  // workspace for the whole app, the app obtained its billing token with its
  // own client credentials, and the operator recorded the baseline
  await saveUserToken(demo, {
    id: 'tok-ops-hubspot',
    connectionId: 'conn-hubspot',
    userId: operatorId,
    access: 'v1:sealed-ops-hubspot-1',
  })
  await saveAppToken(demo, {
    id: 'app-slack',
    connectionId: 'conn-slack',
    access: 'v1:sealed-team-slack-1',
  })
  await saveAppToken(demo, {
    id: 'app-billing',
    connectionId: 'conn-billing',
    access: 'v1:sealed-billing-cc-1',
    fingerprint: 'cc-fingerprint-billing',
  })
  await recordBaseline(shared)

  // AND: since then HubSpot rotated the operator's token on a refresh
  await demo.q.rows(
    `UPDATE ${userTokens} SET access_token = 'v1:sealed-ops-hubspot-2'
      WHERE id = 'tok-ops-hubspot'`
  )

  // AND: a visitor signed in as Inès connected her HubSpot account, one
  // signed in as the shared account connected its Notion, connected the
  // app's GitHub organisation to their own, and disconnected the team's Slack
  const [ines] = await demo.q.rows(`SELECT id FROM ${demo.sys.users} WHERE email = '${INES.email}'`)
  await saveUserToken(demo, {
    id: 'tok-ines-hubspot',
    connectionId: 'conn-hubspot',
    userId: String(ines?.id),
    access: 'v1:sealed-visitor-hubspot',
  })
  await saveUserToken(demo, {
    id: 'tok-ops-notion',
    connectionId: 'conn-notion',
    userId: operatorId,
    access: 'v1:sealed-visitor-notion',
  })
  await saveAppToken(demo, {
    id: 'app-github',
    connectionId: 'conn-github',
    access: 'v1:sealed-visitor-github',
  })
  await demo.q.rows(`DELETE FROM ${appTokens} WHERE id = 'app-slack'`)

  // WHEN: the nightly reset runs
  expect((await resetNow(server, await signInToProject(server.url, SHARED))).json.status).toBe(
    'completed'
  )

  // THEN: the only connected account left is the operator's HubSpot, holding
  // its refreshed token rather than the one the baseline copied
  expect(
    await demo.q.rows(
      `SELECT connection_id, user_id, access_token FROM ${userTokens} ORDER BY connection_id`
    )
  ).toEqual([
    { connection_id: 'conn-hubspot', user_id: operatorId, access_token: 'v1:sealed-ops-hubspot-2' },
  ])

  // AND: the team's Slack is connected again as the baseline holds it, the
  // visitor's GitHub organisation is gone, and so is the billing token, which
  // the app obtains again from its own credentials when it next needs one
  expect(
    await demo.q.rows(`SELECT connection_id, access_token FROM ${appTokens} ORDER BY connection_id`)
  ).toEqual([{ connection_id: 'conn-slack', access_token: 'v1:sealed-team-slack-1' }])
}

/** The demo CRM with two declared groups and one notification kind. */
const organisedCrm = (receiverUrl: string): AppEncoded => {
  const base = sharedAccountCrm(receiverUrl)
  return {
    ...base,
    auth: {
      ...base.auth,
      strategies: [{ type: 'emailAndPassword' }],
      groups: [
        { name: 'sales', description: 'Account managers' },
        { name: 'support', description: 'Customer support' },
      ],
    },
    notifications: {
      kinds: [{ name: 'mention', label: 'Mentions', channels: { inApp: true, email: true } }],
    },
  }
}

/** The organisation's memberships, by email, with their role and row id. */
const membershipsOf = async (demo: Demo) =>
  demo.q.rows(
    `SELECT u.email, m.id, m.role FROM ${authTable(demo, 'member')} m
       JOIN ${demo.sys.users} u ON u.id = m.user_id
      ORDER BY u.email`
  )

/**
 * `-020`, as the regression walks it: a reset rebuilds the organisation like
 * every other table — no pending invitation, only the declared groups' teams,
 * no team member, each listed account a member as a seed run makes it, the
 * host administrator's own membership kept. Runs a first reset itself.
 */
const expectResetRebuildsOrganisation = async (shared: SharedDemo): Promise<void> => {
  const { demo, server, operatorId } = shared
  const teams = authTable(demo, 'team')
  const teamMembers = authTable(demo, 'team_member')
  const invitations = authTable(demo, 'invitation')
  const organisation = authTable(demo, 'organization')

  // GIVEN: the shared account, recorded by a first reset, on an app declaring
  // the groups sales and support
  const desk = await signInToProject(server.url, SHARED)
  expect((await resetNow(server, desk)).json.status).toBe('completed')
  const declaredTeams = await demo.q.rows(`SELECT id, name FROM ${teams} ORDER BY name`)
  expect(declaredTeams.map((team) => team.name)).toEqual(['sales', 'support'])
  // (the memberships the seed gave the listed accounts, and the shared account's own)
  const seededMemberships = await membershipsOf(demo)
  expect(seededMemberships.map((row) => row.email)).toEqual([AHMED.email, SHARED.email, INES.email])
  const sharedMembership = seededMemberships.find((row) => row.email === SHARED.email)
  const [ines] = await demo.q.rows(`SELECT id FROM ${demo.sys.users} WHERE email = '${INES.email}'`)
  const [ahmed] = await demo.q.rows(
    `SELECT id FROM ${demo.sys.users} WHERE email = '${AHMED.email}'`
  )
  const salesId = String(declaredTeams[0]?.id)
  const now = storedNow(demo)

  // AND: during the day a visitor holding the public password invited a
  // friend, created a team of their own, put Ahmed in it and in sales and
  // the shared account in support, made Ahmed an admin of the organisation,
  // removed Inès from it and renamed it — as the organisation endpoints leave them
  await demo.q.rows(
    `INSERT INTO ${invitations} (id, organization_id, email, role, status, inviter_id, created_at)
     VALUES ('inv-friend', 'sovrium-org', 'friend@visitor.example', 'admin', 'pending',
             '${operatorId}', ${now})`
  )
  await demo.q.rows(
    `INSERT INTO ${teams} (id, name, organization_id, member_count, created_at, updated_at)
     VALUES ('team-visitors', 'Visitors club', 'sovrium-org', 1, ${now}, ${now})`
  )
  const supportId = String(declaredTeams[1]?.id)
  for (const [id, team, user] of [
    ['tm-ahmed-visitors', 'team-visitors', String(ahmed?.id)],
    ['tm-ahmed-sales', salesId, String(ahmed?.id)],
    ['tm-ops-support', supportId, operatorId],
  ] as const) {
    await demo.q.rows(
      `INSERT INTO ${teamMembers} (id, team_id, user_id, created_at)
       VALUES ('${id}', '${team}', '${user}', ${now})`
    )
  }
  await demo.q.rows(
    `UPDATE ${authTable(demo, 'member')} SET role = 'admin' WHERE user_id = '${String(ahmed?.id)}'`
  )
  await demo.q.rows(
    `DELETE FROM ${authTable(demo, 'member')} WHERE user_id = '${String(ines?.id)}'`
  )
  await demo.q.rows(`UPDATE ${organisation} SET name = 'Taken Over Ltd' WHERE id = 'sovrium-org'`)

  // WHEN: the nightly reset runs
  expect((await resetNow(server, await signInToProject(server.url, SHARED))).json.status).toBe(
    'completed'
  )

  // THEN: no invitation is pending, and the teams are the declared groups,
  // under the ids they had, with no member
  expect(await count(demo, invitations)).toBe(0)
  expect(await demo.q.rows(`SELECT id, name FROM ${teams} ORDER BY name`)).toEqual(declaredTeams)
  expect(await count(demo, teamMembers)).toBe(0)

  // AND: Inès and Ahmed are members again with the role the seed gave them,
  // and the shared account keeps its own membership, under the same row
  const after = await membershipsOf(demo)
  expect(after.map((row) => [row.email, row.role])).toEqual(
    seededMemberships.map((row) => [row.email, row.role])
  )
  expect(after.find((row) => row.email === SHARED.email)).toEqual(sharedMembership)

  // AND: the organisation carries the app's name again
  expect(
    (await demo.q.rows(`SELECT name FROM ${organisation} WHERE id = 'sovrium-org'`))[0]?.name
  ).toBe('atelier-crm')
}

/**
 * `-021`, as the regression walks it: the small settings a kept account
 * gathers — notification channels, page favourites and recently viewed
 * pages, read state, presence, its notifications — are back to their
 * defaults after every reset. Runs a first reset itself.
 */
const expectResetClearsPersonalSettings = async (shared: SharedDemo): Promise<void> => {
  const { demo, server, operatorId } = shared

  // GIVEN: the shared account and Inès, recorded by a first reset, on an app
  // declaring a mention notification
  const desk = await signInToProject(server.url, SHARED)
  expect((await resetNow(server, desk)).json.status).toBe('completed')
  const [ines] = await demo.q.rows(`SELECT id FROM ${demo.sys.users} WHERE email = '${INES.email}'`)
  const inesId = String(ines?.id)
  const now = storedNow(demo)

  // AND: during the day a visitor signed in as the shared account turned
  // every mention channel off, starred the pipeline page and opened it
  const visitor = await signInToProject(server.url, SHARED)
  const muted = await call(server, visitor, 'PUT /api/notifications/preferences', {
    preferences: [{ kind: 'mention', channels: { inApp: false, email: false } }],
  })
  expect(muted.status).toBe(200)
  const starred = await call(server, visitor, 'POST /api/favorites', {
    entityType: 'page',
    entityId: '/pipeline',
  })
  expect(starred.status).toBe(201)
  const opened = await call(server, visitor, 'POST /api/recent', {
    entityType: 'page',
    entityId: '/pipeline',
  })
  expect(opened.status).toBe(201)

  // AND: Inès was mentioned, read a company, and both accounts were seen
  // online — as the notification action, the record view and the realtime
  // heartbeat store them
  const [lumen] = await demo.q.rows(`SELECT id FROM companies WHERE name = 'Lumen Ateliers'`)
  await demo.q.rows(
    `INSERT INTO ${systemTable(demo, 'notifications')}
       (id, recipient_id, kind, title, source_table, source_record_id, in_app, digest, created_at)
     VALUES ('notif-ines-1', '${inesId}', 'mention', 'Paul mentioned you on Lumen Ateliers',
             'companies', '${String(lumen?.id)}', ${demo.dialect === 'sqlite' ? '1' : 'true'},
             ${demo.dialect === 'sqlite' ? '0' : 'false'}, ${now})`
  )
  await demo.q.rows(
    `INSERT INTO ${systemTable(demo, 'read_state')} (id, user_id, table_name, record_id, last_read_at)
     VALUES ('read-ines-lumen', '${inesId}', 'companies', '${String(lumen?.id)}', ${now})`
  )
  for (const userId of [operatorId, inesId]) {
    await demo.q.rows(
      `INSERT INTO ${systemTable(demo, 'user_presence')} (user_id, last_seen_at)
       VALUES ('${userId}', ${now})`
    )
  }
  // (control: the shared account's mention channels are off)
  const before = await call(server, visitor, 'GET /api/notifications/preferences')
  expect(before.json.preferences).toEqual([
    { kind: 'mention', label: 'Mentions', channels: { inApp: false, email: false, digest: false } },
  ])

  // WHEN: the nightly reset runs
  expect((await resetNow(server, visitor)).json.status).toBe('completed')

  // THEN: none of those settings is left on any kept account
  for (const table of [
    'notification_preferences',
    'notifications',
    'user_favorites',
    'user_recent_items',
    'read_state',
    'user_presence',
  ]) {
    expect({ table, rows: await count(demo, systemTable(demo, table)) }).toEqual({
      table,
      rows: 0,
    })
  }

  // AND: signed in again, the shared account finds the kind's default
  // channels, no favourite and no recently viewed page
  const back = await signInToProject(server.url, SHARED)
  expect((await call(server, back, 'GET /api/notifications/preferences')).json.preferences).toEqual(
    [{ kind: 'mention', label: 'Mentions', channels: { inApp: true, email: true, digest: false } }]
  )
  expect((await call(server, back, 'GET /api/favorites')).json).toEqual([])
}

/**
 * `-013`, as the regression walks it: form submissions and conversations go
 * with their files, and the file a kept automation run names stays.
 */
const visitorDataLeavesWithItsFiles = async (testInfo: { workerIndex: number }): Promise<void> => {
  // GIVEN: the seeded demo with an automation that archives a brief by its
  // key — its run, which the reset keeps, names that key
  const partner = await startPartnerReceiver()
  const base = demoCrm(partner.url)
  const archiveBrief = {
    name: 'archive-brief',
    trigger: { type: 'manual' as const, requiredRole: 'admin' },
    actions: [
      {
        name: 'archived',
        type: 'data' as const,
        operator: 'set' as const,
        props: { fields: { archivedKey: '{{trigger.data.key}}' } },
      },
    ],
  }
  const config: AppEncoded = {
    ...base,
    automations: [...(base.automations ?? []), archiveBrief],
  }
  const demo = await openDemo(config, SEED_FILES, 'sqlite', testInfo)
  try {
    await seedDemo(demo)
    const server = await serveDemo(demo, { selfSeed: 'reset', seedPassword: SEED_PASSWORD })
    try {
      const ines = await signInToProject(server.url, INES)
      const upload = (name: string) =>
        uploadToProjectBucket(server.url, ines, {
          bucket: 'uploads',
          name,
          bytes: Buffer.from(`${name} — Lumen Ateliers spring catalogue\n`),
          mimeType: 'text/plain',
        })
      const submitted = await upload('submitted-brief.txt')
      const attached = await upload('chat-brief.txt')
      const archived = await upload('archived-brief.txt')

      // AND: during the day a visitor's form submission named the first file
      // and a chat with an assistant carried the second — the rows those
      // features leave, written as they store them
      const [inesRow] = await demo.q.rows(
        `SELECT id FROM ${demo.sys.users} WHERE email = '${INES.email}'`
      )
      const now = Date.now()
      await demo.q.rows(
        `INSERT INTO system_form_submissions (id, form_name, status, data, submitted_at)
         VALUES ('visit-request-1', 'visit-request', 'done',
                 '{"name":"Paul Visiteur","brief":"${submitted}"}', ${String(now)})`
      )
      await demo.q.rows(
        `INSERT INTO system_ai_conversations (id, user_id, title, created_at, updated_at)
         VALUES ('chat-1', '${String(inesRow?.id)}', 'Spring catalogue', ${String(now)}, ${String(now)})`
      )
      await demo.q.rows(
        `INSERT INTO system_ai_chat_attachments
           (id, user_id, chat_id, bucket, storage_key, name, size, mime_type, created_at)
         VALUES ('attachment-1', '${String(inesRow?.id)}', 'chat-1', 'uploads', '${attached}',
                 'chat-brief.txt', 48, 'text/plain', ${String(now)})`
      )

      // AND: the third file was archived by the automation
      const archivedRun = await call(server, ines, 'POST /api/automations/archive-brief/trigger', {
        key: archived,
      })
      expect(archivedRun.json.status).toBe('completed')
      for (const key of [submitted, attached, archived]) {
        expect((await readFile(server, ines, key)).status).toBe(200)
      }

      // WHEN: the reset runs
      expect((await resetNow(server, ines)).json.status).toBe('completed')

      // THEN: the form submission and the conversation are gone
      expect(await count(demo, 'system_form_submissions')).toBe(0)
      expect(await count(demo, 'system_ai_conversations')).toBe(0)
      expect(await count(demo, 'system_ai_chat_attachments')).toBe(0)

      // AND: their files went with them, and the file the kept run names stayed
      const admin = await signInToProject(server.url, INES)
      expect((await readFile(server, admin, submitted)).status).toBe(404)
      expect((await readFile(server, admin, attached)).status).toBe(404)
      expect((await readFile(server, admin, archived)).status).toBe(200)
      expect(await runCount(server, admin, 'archive-brief')).toBe(1)
    } finally {
      await server.cleanup()
    }
  } finally {
    await closeDemo(demo)
    await partner.stop()
  }
}

/**
 * `-010`: the operator the host bootstraps with AUTH_ADMIN_EMAIL survives two
 * resets — same id, admin role, own password — and only its sessions go.
 */
const operatorSurvivesResets = async (testInfo: { workerIndex: number }): Promise<void> => {
  // GIVEN: the demo CRM served on an EMPTY database with the host's operator
  // admin — the server bootstraps AUTH_ADMIN_EMAIL only while the database
  // holds no account — and the switch on. seed/users.yaml lists Inès and
  // Ahmed, not the operator.
  const operator = { email: 'operator@demo-host.example', password: 'Operator-Pass-2026!' }
  const partner = await startPartnerReceiver()
  const demo = await openDemo(demoCrm(partner.url), SEED_FILES, 'sqlite', testInfo)
  try {
    const server = await startCliWithConfigFile(demo.project.configPath, {
      port: 0,
      dataDir: demo.env.SOVRIUM_DATA_DIR,
      env: {
        ...demo.env,
        SOVRIUM_SELF_SEED: 'reset',
        SOVRIUM_SEED_PASSWORD: SEED_PASSWORD,
        AUTH_ADMIN_EMAIL: operator.email,
        AUTH_ADMIN_PASSWORD: operator.password,
      },
    })
    try {
      const admin = async () =>
        demo.q.rows(`SELECT id, role FROM ${demo.sys.users} WHERE email = '${operator.email}'`)
      const [bootstrapped] = await admin()
      expect(bootstrapped?.role).toBe('admin')
      const firstSession = await signInToProject(server.url, operator)

      // WHEN: the operator runs the reset, then — the next night — it runs again
      expect((await resetNow(server, firstSession)).json.status).toBe('completed')
      const secondSession = await signInToProject(server.url, operator)
      expect((await resetNow(server, secondSession)).json.status).toBe('completed')

      // THEN: the seed is in place: its rows and the accounts users.yaml lists,
      // plus the operator, kept with the same id and the admin role
      expect(await companies(demo)).toEqual(SEEDED_COMPANIES)
      expect(await emails(demo)).toEqual([AHMED.email, INES.email, operator.email].toSorted())
      expect(await admin()).toEqual([{ id: bootstrapped?.id, role: 'admin' }])

      // AND: the operator's sessions went with everyone's
      expect(await sessionIsLive(server, firstSession)).toBe(false)
      expect(await sessionIsLive(server, secondSession)).toBe(false)
      expect(await count(demo, demo.sys.sessions)).toBe(0)

      // AND: the operator still signs in with its own password, as an admin
      const back = await signInToProject(server.url, operator)
      const { json } = await call(server, back, 'GET /api/auth/get-session')
      expect((json.user as { readonly role?: string } | undefined)?.role).toBe('admin')
    } finally {
      await server.cleanup()
    }
  } finally {
    await closeDemo(demo)
    await partner.stop()
  }
}

/**
 * `-011`: the owner bound to SOVRIUM_PLATFORM_SSO_ADMIN_SUBJECT survives a
 * reset — same id, admin role, Cloud link — and signs back in through the Cloud.
 */
const cloudOwnerSurvivesReset = async (
  page: Page,
  testInfo: { workerIndex: number }
): Promise<void> => {
  // GIVEN: the demo CRM hosted on Sovrium Cloud, booted on an EMPTY database
  // with the platform sign-in and its owner as admin subject — the boot seeds
  // that admin with no password, bound by Cloud user id — and the switch on.
  // seed/users.yaml does not list the owner.
  const cloud = await startStandInCloud()
  const partner = await startPartnerReceiver()
  const demo = await openDemo(demoCrm(partner.url), SEED_FILES, 'sqlite', testInfo)
  try {
    const server = await startCliWithConfigFile(demo.project.configPath, {
      port: 0,
      dataDir: demo.env.SOVRIUM_DATA_DIR,
      env: {
        ...demo.env,
        SOVRIUM_SELF_SEED: 'reset',
        SOVRIUM_SEED_PASSWORD: SEED_PASSWORD,
        AUTH_ADMIN_EMAIL: OWNER.email,
        ...platformSsoEnv(cloud, { adminSubject: OWNER.sub }),
      },
    })
    try {
      const ownerRow = () =>
        demo.q.rows(`SELECT id, role FROM ${demo.sys.users} WHERE email = '${OWNER.email}'`)
      const cloudLinks = () =>
        demo.q.rows(
          `SELECT a.user_id, a.account_id FROM ${demo.sys.accounts} a
            WHERE a.provider_id = '${CLOUD_PROVIDER_ID}'`
        )
      const [seeded] = await ownerRow()
      expect(seeded?.role).toBe('admin')
      expect(await cloudLinks()).toEqual([{ user_id: seeded?.id, account_id: OWNER.sub }])

      // AND: the owner is signed in through the Cloud
      cloud.signInAs(OWNER)
      expect((await signInThroughCloud(page, server.url)).path).not.toBe('/_admin/login')
      expect((await sessionUserAt(page, server.url))?.id).toBe(seeded?.id)

      // WHEN: the owner runs the reset
      const reset = await page.request.post(`${server.url}/api/automations/nightly-reset/trigger`, {
        data: {},
      })
      expect(((await reset.json()) as { readonly status?: string }).status).toBe('completed')

      // THEN: the seed is in place beside the owner, who keeps its id, the
      // admin role and its link to the Cloud user
      expect(await companies(demo)).toEqual(SEEDED_COMPANIES)
      expect(await emails(demo)).toEqual([AHMED.email, INES.email, OWNER.email].toSorted())
      expect(await ownerRow()).toEqual([{ id: seeded?.id, role: 'admin' }])
      expect(await cloudLinks()).toEqual([{ user_id: seeded?.id, account_id: OWNER.sub }])

      // AND: the owner's session went with everyone's
      expect(await sessionUserAt(page, server.url)).toBeNull()

      // AND: signing in with Sovrium Cloud again lands the owner as the same admin
      expect((await signInThroughCloud(page, server.url)).path).not.toBe('/_admin/login')
      const back = await sessionUserAt(page, server.url)
      expect(back?.id).toBe(seeded?.id)
      expect(back?.role).toBe('admin')
    } finally {
      await server.cleanup()
    }
  } finally {
    await closeDemo(demo)
    await partner.stop()
    await cloud.close()
  }
}

test.describe('US-AUTOMATIONS-ACTIONS-APP: Seed or reset the app from its own seed files', () => {
  test(
    'APP-AUTOMATION-ACTION-APP-SEED-001: with SOVRIUM_SELF_SEED=reset, a reset leaves every seeded table holding exactly its seed rows, every other table empty, only the accounts seed/users.yaml lists, and no session',
    { tag: ['@spec', '@domain:automations'] },
    async ({}, testInfo) => {
      test.setTimeout(180_000)
      // GIVEN: a seeded demo CRM served with the switch on and the seed password
      // set, after a day of use: a visitor signed up, a company was added and a
      // seeded one renamed, a note was written
      const partner = await startPartnerReceiver()
      const demo = await openDemo(demoCrm(partner.url), SEED_FILES, 'sqlite', testInfo)
      try {
        await seedDemo(demo)
        const server = await serveDemo(demo, { selfSeed: 'reset', seedPassword: SEED_PASSWORD })
        try {
          const day = await liveADay(demo, server)
          expect(await count(demo, 'companies')).toBe(3)
          expect(await emails(demo)).toContain(PAUL.email)

          // WHEN: the nightly reset runs (now, at the admin's request)
          const reset = await resetNow(server, day.ines)

          // THEN: the run completed, and its report says every table was handled —
          // the notes table, which has no seed file, emptied — and one account removed
          expect(reset.status).toBe(200)
          expect(reset.json.status).toBe('completed')
          const report = reset.json.output as {
            readonly mode: string
            readonly tables: readonly { readonly table: string; readonly outcome: string }[]
            readonly removed: { readonly accounts: number }
          }
          expect(report.mode).toBe('reset')
          expect(report.tables.find((t) => t.table === 'notes')?.outcome).toBe('emptied')
          expect(report.tables.find((t) => t.table === 'companies')?.outcome).toBe('seeded')
          expect(report.removed.accounts).toBe(1)

          // AND: every seeded table holds exactly its seed rows, the notes table is
          // empty, only Inès and Ahmed remain, and no session is left
          await expectSeedState(demo)

          // AND: the cookies of the day no longer open a session
          expect(await sessionIsLive(server, day.ines)).toBe(false)
          expect(await sessionIsLive(server, day.paul)).toBe(false)

          // AND: both listed accounts sign in with their seed passwords
          await signInToProject(server.url, INES)
          await signInToProject(server.url, { email: AHMED.email, password: SEED_PASSWORD })
        } finally {
          await server.cleanup()
        }
      } finally {
        await closeDemo(demo)
        await partner.stop()
      }
    }
  )

  test(
    'APP-AUTOMATION-ACTION-APP-SEED-002: with SOVRIUM_SELF_SEED unset, an automation holding the step is not scheduled: it is absent from the automation list, cannot be triggered, and never records a run',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, serverOutput }) => {
      // GIVEN: an app declaring the nightly reset beside an ordinary weekly
      // digest, on a host that never set the switch
      await startServerWithSchema(gatedDemo([nightlyReset, weeklyDigest]), {
        env: { SOVRIUM_SELF_SEED: '' },
      })
      await createAuthenticatedAdmin()

      // WHEN: an admin lists the automations
      const listing = await request.get('/api/automations')
      expect(listing.status()).toBe(200)
      const automations = (await listing.json()) as readonly ListedAutomation[]

      // THEN: the weekly digest is scheduled — the listing works — and the
      // nightly reset is not there at all
      const digest = automations.find((a) => a.name === 'weekly-digest')
      expect(typeof digest?.trigger?.nextRunAt).toBe('string')
      expect(automations.map((a) => a.name)).not.toContain('nightly-reset')

      // AND: asking for it by name answers as for an automation that does not exist
      const triggered = await request.post('/api/automations/nightly-reset/trigger', { data: {} })
      expect(triggered.status()).toBe(404)
      const unknown = await request.post('/api/automations/no-such-automation/trigger', {
        data: {},
      })
      expect(triggered.status()).toBe(unknown.status())

      // AND: it has never recorded a run
      const runs = await request.get('/api/automations/runs?automationName=nightly-reset')
      expect(runs.status()).toBe(200)
      expect(((await runs.json()) as { runs: unknown[] }).runs).toEqual([])

      // AND: the boot log said why, once, naming the automation and the variable
      const notices = serverOutput()
        .split('\n')
        .filter((line) => line.includes('SOVRIUM_SELF_SEED'))
      expect(notices).toHaveLength(1)
      expect(notices[0]).toContain('nightly-reset')
    }
  )

  test(
    'APP-AUTOMATION-ACTION-APP-SEED-003: with SOVRIUM_SELF_SEED=upsert, an automation whose step asks for reset is not scheduled and the boot log names the variable once, while an if-empty automation is scheduled',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, serverOutput }) => {
      // GIVEN: an app declaring the nightly reset and a morning top-up in mode
      // if-empty, on a host whose switch allows the modes that never delete
      await startServerWithSchema(gatedDemo([nightlyReset, morningTopUp]), {
        env: { SOVRIUM_SELF_SEED: 'upsert' },
      })
      await createAuthenticatedAdmin()

      // WHEN: an admin lists the automations
      const automations = (await (
        await request.get('/api/automations')
      ).json()) as readonly ListedAutomation[]

      // THEN: the top-up is scheduled, and the reset is not
      const topUp = automations.find((a) => a.name === 'morning-top-up')
      expect(typeof topUp?.trigger?.nextRunAt).toBe('string')
      expect(automations.map((a) => a.name)).not.toContain('nightly-reset')
      expect(
        (await request.post('/api/automations/nightly-reset/trigger', { data: {} })).status()
      ).toBe(404)

      // AND: the boot log says so exactly once, naming the automation and the variable
      const notices = serverOutput()
        .split('\n')
        .filter((line) => line.includes('SOVRIUM_SELF_SEED'))
      expect(notices).toHaveLength(1)
      expect(notices[0]).toContain('nightly-reset')
      expect(notices.join('\n')).not.toContain('morning-top-up')
    }
  )

  test(
    'APP-AUTOMATION-ACTION-APP-SEED-004: a reset fires no record automation, no table webhook and no activity-log entry for the rows it deletes or writes',
    { tag: ['@spec', '@domain:automations'] },
    async ({}, testInfo) => {
      test.setTimeout(180_000)
      // GIVEN: the demo after a day of use, where adding Atelier Brun reached the
      // partner, ran the record automation once and wrote an activity entry —
      // each channel proven live before its absence is asserted
      const partner = await startPartnerReceiver()
      const demo = await openDemo(demoCrm(partner.url), SEED_FILES, 'sqlite', testInfo)
      try {
        await seedDemo(demo)
        const server = await serveDemo(demo, { selfSeed: 'reset', seedPassword: SEED_PASSWORD })
        try {
          const day = await liveADay(demo, server)
          await expect.poll(() => partner.received()).toEqual(['record.create Atelier Brun'])
          await expect.poll(() => runCount(server, day.ines, 'welcome-company')).toBe(1)
          const before = await activityIds(demo)
          const bruneauEntries = await demo.q.rows(
            `SELECT id FROM ${demo.sys.activity}
              WHERE table_name = 'companies' AND action = 'create' AND record_id = '${day.bruneauId}'`
          )
          expect(bruneauEntries).toHaveLength(1)

          // WHEN: the reset runs, deleting four companies, a contact and a note,
          // and writing two companies and a contact
          const reset = await resetNow(server, day.ines)
          expect(reset.json.status).toBe('completed')

          // THEN: no activity entry was written about any of those rows
          const after = await activityIds(demo)
          expect([...after].filter((id) => !before.has(id))).toEqual([])

          // AND: once a company is added after the reset — which must reach the
          // partner and run the automation, closing the window — the partner got
          // that one and the day's, and the automation ran for those two only
          const admin = await signInToProject(server.url, INES)
          const sentinel = await call(server, admin, 'POST /api/tables/companies/records', {
            fields: { name: 'Sentinel Conseil', city: 'Rennes' },
          })
          expect(sentinel.status).toBe(201)
          await expect
            .poll(() => partner.received())
            .toEqual(['record.create Atelier Brun', 'record.create Sentinel Conseil'])
          await expect.poll(() => runCount(server, admin, 'welcome-company')).toBe(2)
        } finally {
          await server.cleanup()
        }
      } finally {
        await closeDemo(demo)
        await partner.stop()
      }
    }
  )

  test(
    'APP-AUTOMATION-ACTION-APP-SEED-005: a reset started by a trigger with history: minimal keeps the run status and timings, and stores neither its trigger data nor its step output',
    { tag: ['@spec', '@domain:automations'] },
    async ({}, testInfo) => {
      test.setTimeout(180_000)
      // GIVEN: the seeded demo, whose nightly reset keeps minimal history
      const partner = await startPartnerReceiver()
      const demo = await openDemo(demoCrm(partner.url), SEED_FILES, 'sqlite', testInfo)
      try {
        await seedDemo(demo)
        const server = await serveDemo(demo, { selfSeed: 'reset', seedPassword: SEED_PASSWORD })
        try {
          const ines = await signInToProject(server.url, INES)

          // WHEN: the reset runs
          const reset = await resetNow(server, ines)
          expect(reset.json.status).toBe('completed')

          // THEN: the run history holds one completed run with its timings
          const admin = await signInToProject(server.url, INES)
          const listed = await call(
            server,
            admin,
            'GET /api/automations/runs?automationName=nightly-reset'
          )
          expect(listed.status).toBe(200)
          const runs = listed.json.runs as readonly {
            readonly id: string
            readonly status: string
            readonly startedAt?: string | null
            readonly completedAt?: string | null
          }[]
          expect(runs).toHaveLength(1)
          expect(runs[0]?.status).toBe('completed')
          expect(runs[0]?.startedAt).toBeTruthy()
          expect(runs[0]?.completedAt).toBeTruthy()

          // AND: the run keeps no step — the per-table report is not stored
          const detail = await call(
            server,
            admin,
            `GET /api/automations/runs/${String(runs[0]?.id)}`
          )
          expect(detail.status).toBe(200)
          expect(detail.json.steps).toEqual([])
          expect(JSON.stringify(detail.json)).not.toContain('emptied')
        } finally {
          await server.cleanup()
        }
      } finally {
        await closeDemo(demo)
        await partner.stop()
      }
    }
  )

  test(
    'APP-AUTOMATION-ACTION-APP-SEED-006: without SOVRIUM_SEED_PASSWORD, while seed/users.yaml lists an account with no password, the reset fails with the seeder own message and deletes nothing',
    { tag: ['@spec', '@domain:automations'] },
    async ({}, testInfo) => {
      test.setTimeout(180_000)
      // GIVEN: the demo after a day of use, served with the switch on but
      // WITHOUT the seed password Ahmed's account needs
      const partner = await startPartnerReceiver()
      const demo = await openDemo(demoCrm(partner.url), SEED_FILES, 'sqlite', testInfo)
      try {
        await seedDemo(demo)
        const server = await serveDemo(demo, { selfSeed: 'reset', seedPassword: '' })
        try {
          const day = await liveADay(demo, server)

          // WHEN: the reset runs
          const reset = await resetNow(server, day.ines)

          // THEN: the run failed with the seeder's own words, naming the account
          // and the variable
          expect(reset.json.status).toBe('failed')
          expect(String(reset.json.error)).toContain(`"${AHMED.email}" has no password`)
          expect(String(reset.json.error)).toContain('SOVRIUM_SEED_PASSWORD')

          // AND: nothing was deleted: the day's rows, the visitor, and the sessions
          // are all still there
          expect(await companies(demo)).toEqual([
            { name: 'Atelier Brun', city: 'Lille' },
            { name: 'Ferro Industries', city: 'Nantes' },
            { name: 'Lumen Ateliers', city: 'Lyon' },
          ])
          expect(await count(demo, 'notes')).toBe(1)
          expect(await emails(demo)).toContain(PAUL.email)
          expect(await sessionIsLive(server, day.ines)).toBe(true)
          expect(await sessionIsLive(server, day.paul)).toBe(true)
        } finally {
          await server.cleanup()
        }
      } finally {
        await closeDemo(demo)
        await partner.stop()
      }
    }
  )

  test(
    'APP-AUTOMATION-ACTION-APP-SEED-007: on PostgreSQL, the reset refuses without the seed password and deletes nothing, then resets rows, accounts and sessions to the seed without writing an activity-log entry',
    { tag: ['@spec', '@domain:automations'] },
    async ({}, testInfo) => {
      test.setTimeout(240_000)
      // GIVEN: the demo on PostgreSQL after a day of use, served first without
      // the seed password
      const partner = await startPartnerReceiver()
      const demo = await openDemo(demoCrm(partner.url), SEED_FILES, 'postgres', testInfo)
      try {
        await seedDemo(demo)
        const withoutPassword = await serveDemo(demo, { selfSeed: 'reset', seedPassword: '' })
        const day = await (async () => {
          try {
            const lived = await liveADay(demo, withoutPassword)

            // WHEN: the reset runs without the password
            const refused = await resetNow(withoutPassword, lived.ines)

            // THEN: it fails with the seeder's message and deletes nothing
            expect(refused.json.status).toBe('failed')
            expect(String(refused.json.error)).toContain('SOVRIUM_SEED_PASSWORD')
            expect(await count(demo, 'companies')).toBe(3)
            expect(await count(demo, 'notes')).toBe(1)
            expect(await emails(demo)).toContain(PAUL.email)
            return lived
          } finally {
            await withoutPassword.cleanup()
          }
        })()
        expect(day.bruneauId).not.toBe('')

        // WHEN: the host restarts with the password and the reset runs again
        const server = await serveDemo(demo, { selfSeed: 'reset', seedPassword: SEED_PASSWORD })
        try {
          const before = await activityIds(demo)
          expect(before.size).toBeGreaterThan(0)
          const ines = await signInToProject(server.url, INES)
          const reset = await resetNow(server, ines)
          expect(reset.json.status).toBe('completed')

          // THEN: the demo holds exactly its seed, and no activity entry was written
          await expectSeedState(demo)
          const after = await activityIds(demo)
          expect([...after].filter((id) => !before.has(id))).toEqual([])
        } finally {
          await server.cleanup()
        }
      } finally {
        await closeDemo(demo)
        await partner.stop()
      }
    }
  )

  test(
    'APP-AUTOMATION-ACTION-APP-SEED-008: a reset removes a locally stored upload that no seeded row references',
    { tag: ['@spec', '@domain:automations'] },
    async ({}, testInfo) => {
      test.setTimeout(180_000)
      // GIVEN: the seeded demo, where Inès uploaded a brief during the day, on
      // local storage
      const partner = await startPartnerReceiver()
      const demo = await openDemo(demoCrm(partner.url), SEED_FILES, 'sqlite', testInfo)
      try {
        await seedDemo(demo)
        const server = await serveDemo(demo, { selfSeed: 'reset', seedPassword: SEED_PASSWORD })
        try {
          const ines = await signInToProject(server.url, INES)
          const key = await uploadToProjectBucket(server.url, ines, {
            bucket: 'uploads',
            name: 'brief-lumen.txt',
            bytes: Buffer.from('Lumen Ateliers — brief for the spring catalogue\n'),
            mimeType: 'text/plain',
          })
          const readBefore = await fetch(`${server.url}/api/buckets/uploads/files/${key}`, {
            headers: { cookie: ines.cookie, Origin: server.url },
          })
          expect(readBefore.status).toBe(200)

          // WHEN: the reset runs
          const reset = await resetNow(server, ines)
          expect(reset.json.status).toBe('completed')
          expect((reset.json.output as { removed: { files: number } }).removed.files).toBe(1)

          // THEN: the upload is gone
          const admin = await signInToProject(server.url, INES)
          const readAfter = await fetch(`${server.url}/api/buckets/uploads/files/${key}`, {
            headers: { cookie: admin.cookie, Origin: server.url },
          })
          expect(readAfter.status).toBe(404)
        } finally {
          await server.cleanup()
        }
      } finally {
        await closeDemo(demo)
        await partner.stop()
      }
    }
  )

  test(
    'APP-AUTOMATION-ACTION-APP-SEED-009: a reset of an app with no seed folder empties its tables and keeps its accounts and their sessions',
    { tag: ['@spec', '@domain:automations'] },
    async ({}, testInfo) => {
      test.setTimeout(180_000)
      // GIVEN: a landing page with a contact-request table and no seed folder,
      // whose admin is bootstrapped by the host, after two requests came in
      const landing: AppEncoded = {
        name: 'landing-page',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 1,
            name: 'contact_requests',
            fields: [
              { id: 1, name: 'email', type: 'email', required: true },
              { id: 2, name: 'message', type: 'long-text' },
            ],
          },
        ],
        automations: [nightlyReset],
      }
      const demo = await openDemo(landing, {}, 'sqlite', testInfo)
      const admin = { email: 'owner@landing.example', password: 'Owner-Pass-2026!' }
      try {
        const server = await startCliWithConfigFile(demo.project.configPath, {
          port: 0,
          dataDir: demo.env.SOVRIUM_DATA_DIR,
          env: {
            ...demo.env,
            SOVRIUM_SELF_SEED: 'reset',
            AUTH_ADMIN_EMAIL: admin.email,
            AUTH_ADMIN_PASSWORD: admin.password,
          },
        })
        try {
          const owner = await signInToProject(server.url, admin)
          for (const email of ['lea@example.org', 'marc@example.org']) {
            const created = await call(server, owner, 'POST /api/tables/contact_requests/records', {
              fields: { email, message: 'Please call me back' },
            })
            expect(created.status).toBe(201)
          }

          // WHEN: the reset runs
          const reset = await resetNow(server, owner)
          expect(reset.json.status).toBe('completed')

          // THEN: the table is empty, and the owner's account and session are kept
          expect(await count(demo, 'contact_requests')).toBe(0)
          expect(await emails(demo)).toEqual([admin.email])
          expect(await sessionIsLive(server, owner)).toBe(true)
        } finally {
          await server.cleanup()
        }
      } finally {
        await closeDemo(demo)
      }
    }
  )

  test(
    'APP-AUTOMATION-ACTION-APP-SEED-010: a reset keeps the administrator the host bootstraps with AUTH_ADMIN_EMAIL, with its id, role and password, even though seed/users.yaml does not list it, and removes its sessions',
    { tag: ['@spec', '@domain:automations'] },
    async ({}, testInfo) => {
      test.setTimeout(180_000)
      // GIVEN: the demo CRM served on an EMPTY database with the host's operator
      // admin — the server bootstraps AUTH_ADMIN_EMAIL only while the database
      // holds no account — and the switch on. seed/users.yaml lists Inès and
      // Ahmed, not the operator.
      const operator = { email: 'operator@demo-host.example', password: 'Operator-Pass-2026!' }
      const partner = await startPartnerReceiver()
      const demo = await openDemo(demoCrm(partner.url), SEED_FILES, 'sqlite', testInfo)
      try {
        const server = await startCliWithConfigFile(demo.project.configPath, {
          port: 0,
          dataDir: demo.env.SOVRIUM_DATA_DIR,
          env: {
            ...demo.env,
            SOVRIUM_SELF_SEED: 'reset',
            SOVRIUM_SEED_PASSWORD: SEED_PASSWORD,
            AUTH_ADMIN_EMAIL: operator.email,
            AUTH_ADMIN_PASSWORD: operator.password,
          },
        })
        try {
          const admin = async () =>
            demo.q.rows(`SELECT id, role FROM ${demo.sys.users} WHERE email = '${operator.email}'`)
          const [bootstrapped] = await admin()
          expect(bootstrapped?.role).toBe('admin')
          const firstSession = await signInToProject(server.url, operator)

          // WHEN: the operator runs the reset, then — the next night — it runs again
          expect((await resetNow(server, firstSession)).json.status).toBe('completed')
          const secondSession = await signInToProject(server.url, operator)
          expect((await resetNow(server, secondSession)).json.status).toBe('completed')

          // THEN: the seed is in place: its rows and the accounts users.yaml lists,
          // plus the operator, kept with the same id and the admin role
          expect(await companies(demo)).toEqual(SEEDED_COMPANIES)
          expect(await emails(demo)).toEqual([AHMED.email, INES.email, operator.email].toSorted())
          expect(await admin()).toEqual([{ id: bootstrapped?.id, role: 'admin' }])

          // AND: the operator's sessions went with everyone's
          expect(await sessionIsLive(server, firstSession)).toBe(false)
          expect(await sessionIsLive(server, secondSession)).toBe(false)
          expect(await count(demo, demo.sys.sessions)).toBe(0)

          // AND: the operator still signs in with its own password, as an admin
          const back = await signInToProject(server.url, operator)
          const { json } = await call(server, back, 'GET /api/auth/get-session')
          expect((json.user as { readonly role?: string } | undefined)?.role).toBe('admin')
        } finally {
          await server.cleanup()
        }
      } finally {
        await closeDemo(demo)
        await partner.stop()
      }
    }
  )

  test(
    'APP-AUTOMATION-ACTION-APP-SEED-011: a reset keeps the administrator bound to SOVRIUM_PLATFORM_SSO_ADMIN_SUBJECT, with its id, role and Cloud link, so its owner still signs in with Sovrium Cloud as an admin',
    { tag: ['@spec', '@domain:automations'] },
    async ({ page }, testInfo) => {
      test.setTimeout(180_000)
      // GIVEN: the demo CRM hosted on Sovrium Cloud, booted on an EMPTY database
      // with the platform sign-in and its owner as admin subject — the boot seeds
      // that admin with no password, bound by Cloud user id — and the switch on.
      // seed/users.yaml does not list the owner.
      const cloud = await startStandInCloud()
      const partner = await startPartnerReceiver()
      const demo = await openDemo(demoCrm(partner.url), SEED_FILES, 'sqlite', testInfo)
      try {
        const server = await startCliWithConfigFile(demo.project.configPath, {
          port: 0,
          dataDir: demo.env.SOVRIUM_DATA_DIR,
          env: {
            ...demo.env,
            SOVRIUM_SELF_SEED: 'reset',
            SOVRIUM_SEED_PASSWORD: SEED_PASSWORD,
            AUTH_ADMIN_EMAIL: OWNER.email,
            ...platformSsoEnv(cloud, { adminSubject: OWNER.sub }),
          },
        })
        try {
          const ownerRow = () =>
            demo.q.rows(`SELECT id, role FROM ${demo.sys.users} WHERE email = '${OWNER.email}'`)
          const cloudLinks = () =>
            demo.q.rows(
              `SELECT a.user_id, a.account_id FROM ${demo.sys.accounts} a
                WHERE a.provider_id = '${CLOUD_PROVIDER_ID}'`
            )
          const [seeded] = await ownerRow()
          expect(seeded?.role).toBe('admin')
          expect(await cloudLinks()).toEqual([{ user_id: seeded?.id, account_id: OWNER.sub }])

          // AND: the owner is signed in through the Cloud
          cloud.signInAs(OWNER)
          expect((await signInThroughCloud(page, server.url)).path).not.toBe('/_admin/login')
          expect((await sessionUserAt(page, server.url))?.id).toBe(seeded?.id)

          // WHEN: the owner runs the reset
          const reset = await page.request.post(
            `${server.url}/api/automations/nightly-reset/trigger`,
            { data: {} }
          )
          expect(((await reset.json()) as { readonly status?: string }).status).toBe('completed')

          // THEN: the seed is in place beside the owner, who keeps its id, the
          // admin role and its link to the Cloud user
          expect(await companies(demo)).toEqual(SEEDED_COMPANIES)
          expect(await emails(demo)).toEqual([AHMED.email, INES.email, OWNER.email].toSorted())
          expect(await ownerRow()).toEqual([{ id: seeded?.id, role: 'admin' }])
          expect(await cloudLinks()).toEqual([{ user_id: seeded?.id, account_id: OWNER.sub }])

          // AND: the owner's session went with everyone's
          expect(await sessionUserAt(page, server.url)).toBeNull()

          // AND: signing in with Sovrium Cloud again lands the owner as the same admin
          expect((await signInThroughCloud(page, server.url)).path).not.toBe('/_admin/login')
          const back = await sessionUserAt(page, server.url)
          expect(back?.id).toBe(seeded?.id)
          expect(back?.role).toBe('admin')
        } finally {
          await server.cleanup()
        }
      } finally {
        await closeDemo(demo)
        await partner.stop()
        await cloud.close()
      }
    }
  )

  test(
    'APP-AUTOMATION-ACTION-APP-SEED-012: a reset removes every sign-in method added to a kept account since the previous reset — its second factor, passkeys, API keys and linked sign-in accounts — so its password signs in again with no second factor',
    { tag: ['@spec', '@domain:automations'] },
    async ({}, testInfo) => {
      test.setTimeout(180_000)
      // GIVEN: a public demo whose shared account is the host's operator
      // admin, on an app offering API keys, two-step verification and passkeys
      await withSharedDemo('sqlite', testInfo, async (shared) => {
        // AND: a first reset ran, recording the account as it stood: its password only
        const desk = await signInToProject(shared.server.url, SHARED)
        expect((await resetNow(shared.server, desk)).json.status).toBe('completed')

        // AND: since then a visitor signed in with the public password, created
        // an API key, saved a passkey, linked a GitHub sign-in and turned
        // two-step verification on — locking the account behind a code only
        // the visitor holds
        // WHEN: the next reset runs
        // THEN: none of it is left, and the public password signs in alone
        await expectNextResetRemovesWhatWasAdded(shared)
      })
    }
  )

  test(
    'APP-AUTOMATION-ACTION-APP-SEED-013: a reset clears form submissions and AI conversations, and removes a stored file only when no surviving row names it',
    { tag: ['@spec', '@domain:automations'] },
    async ({}, testInfo) => {
      test.setTimeout(180_000)
      // GIVEN: the seeded demo with an automation that archives a brief by its
      // key — its run, which the reset keeps, names that key
      const partner = await startPartnerReceiver()
      const base = demoCrm(partner.url)
      const archiveBrief = {
        name: 'archive-brief',
        trigger: { type: 'manual' as const, requiredRole: 'admin' },
        actions: [
          {
            name: 'archived',
            type: 'data' as const,
            operator: 'set' as const,
            props: { fields: { archivedKey: '{{trigger.data.key}}' } },
          },
        ],
      }
      const config: AppEncoded = {
        ...base,
        automations: [...(base.automations ?? []), archiveBrief],
      }
      const demo = await openDemo(config, SEED_FILES, 'sqlite', testInfo)
      try {
        await seedDemo(demo)
        const server = await serveDemo(demo, { selfSeed: 'reset', seedPassword: SEED_PASSWORD })
        try {
          const ines = await signInToProject(server.url, INES)
          const upload = (name: string) =>
            uploadToProjectBucket(server.url, ines, {
              bucket: 'uploads',
              name,
              bytes: Buffer.from(`${name} — Lumen Ateliers spring catalogue\n`),
              mimeType: 'text/plain',
            })
          const submitted = await upload('submitted-brief.txt')
          const attached = await upload('chat-brief.txt')
          const archived = await upload('archived-brief.txt')

          // AND: during the day a visitor's form submission named the first file
          // and a chat with an assistant carried the second — the rows those
          // features leave, written as they store them
          const [inesRow] = await demo.q.rows(
            `SELECT id FROM ${demo.sys.users} WHERE email = '${INES.email}'`
          )
          const now = Date.now()
          await demo.q.rows(
            `INSERT INTO system_form_submissions (id, form_name, status, data, submitted_at)
             VALUES ('visit-request-1', 'visit-request', 'done',
                     '{"name":"Paul Visiteur","brief":"${submitted}"}', ${String(now)})`
          )
          await demo.q.rows(
            `INSERT INTO system_ai_conversations (id, user_id, title, created_at, updated_at)
             VALUES ('chat-1', '${String(inesRow?.id)}', 'Spring catalogue', ${String(now)}, ${String(now)})`
          )
          await demo.q.rows(
            `INSERT INTO system_ai_chat_attachments
               (id, user_id, chat_id, bucket, storage_key, name, size, mime_type, created_at)
             VALUES ('attachment-1', '${String(inesRow?.id)}', 'chat-1', 'uploads', '${attached}',
                     'chat-brief.txt', 48, 'text/plain', ${String(now)})`
          )

          // AND: the third file was archived by the automation
          const archivedRun = await call(
            server,
            ines,
            'POST /api/automations/archive-brief/trigger',
            {
              key: archived,
            }
          )
          expect(archivedRun.json.status).toBe('completed')
          for (const key of [submitted, attached, archived]) {
            expect((await readFile(server, ines, key)).status).toBe(200)
          }

          // WHEN: the reset runs
          expect((await resetNow(server, ines)).json.status).toBe('completed')

          // THEN: the form submission and the conversation are gone
          expect(await count(demo, 'system_form_submissions')).toBe(0)
          expect(await count(demo, 'system_ai_conversations')).toBe(0)
          expect(await count(demo, 'system_ai_chat_attachments')).toBe(0)

          // AND: their files went with them, and the file the kept run names stayed
          const admin = await signInToProject(server.url, INES)
          expect((await readFile(server, admin, submitted)).status).toBe(404)
          expect((await readFile(server, admin, attached)).status).toBe(404)
          expect((await readFile(server, admin, archived)).status).toBe(200)
          expect(await runCount(server, admin, 'archive-brief')).toBe(1)
        } finally {
          await server.cleanup()
        }
      } finally {
        await closeDemo(demo)
        await partner.stop()
      }
    }
  )

  test(
    'APP-AUTOMATION-ACTION-APP-SEED-014: a reset keeps the sign-in methods a kept account held when its baseline was recorded with `sovrium seed --baseline` — its second factor, passkey, API key and linked sign-in keep working — and removes only what was added after, on SQLite and PostgreSQL',
    { tag: ['@spec', '@domain:automations'] },
    async ({}, testInfo) => {
      test.setTimeout(360_000)
      for (const dialect of ['sqlite', 'postgres'] as const) {
        // GIVEN: a staging app whose operator account is private, reset every
        // night, on each engine
        await withSharedDemo(dialect, testInfo, async (shared) => {
          // AND: the operator set up an API key, two-step verification, a
          // passkey and a GitHub sign-in, recorded them with `sovrium seed
          // --baseline`, and created one more API key after
          // WHEN: the nightly reset runs
          // THEN: the recorded methods keep working and the later key is gone
          await expectBaselineKeepsOperatorMaterial(shared)
        })
      }
    }
  )

  test(
    'APP-AUTOMATION-ACTION-APP-SEED-015: a reset puts back what a visitor changed on a kept account since the previous reset — its email, name, avatar and password — and keeps it as the same account',
    { tag: ['@spec', '@domain:automations'] },
    async ({}, testInfo) => {
      test.setTimeout(180_000)
      // GIVEN: the public demo's shared account, recorded by a first reset
      await withSharedDemo('sqlite', testInfo, async (shared) => {
        // AND: a visitor renamed it, changed its password, its email and its avatar
        // WHEN: the nightly reset runs
        // THEN: it is the same account with what it had, and the public password signs in
        await expectResetPutsBackChangedProfile(shared)
      })
    }
  )

  test(
    'APP-AUTOMATION-ACTION-APP-SEED-016: on the first reset, when no baseline has been recorded yet, a kept account keeps only its password: a second factor, passkey, API key and linked sign-in added before it are removed',
    { tag: ['@spec', '@domain:automations'] },
    async ({}, testInfo) => {
      test.setTimeout(180_000)
      // GIVEN: a public demo just deployed: its shared account was bootstrapped
      // at boot and no reset has run yet, so no baseline exists
      await withSharedDemo('sqlite', testInfo, async (shared) => {
        // AND: before the first reset, a visitor added an API key, a passkey,
        // a GitHub sign-in and two-step verification to the account
        // WHEN: the first reset runs
        // THEN: the account keeps only its password, which signs in alone
        await expectFirstResetLeavesOnlyThePassword(shared)
      })
    }
  )

  test(
    "APP-AUTOMATION-ACTION-APP-SEED-017: a reset undoes what a visitor did to a kept account beyond its sign-in methods — two kept accounts given each other's address, a ban and a scheduled erasure — and keeps each as the same account",
    { tag: ['@spec', '@domain:automations'] },
    async ({}, testInfo) => {
      test.setTimeout(180_000)
      // GIVEN: the public demo's shared account and Inès, a listed admin, recorded by a reset
      await withSharedDemo('sqlite', testInfo, async (shared) => {
        // AND: a visitor holding the public password gave each account the
        // other's address, banned the shared account and scheduled its erasure
        // WHEN: the nightly reset runs
        // THEN: each account has its own address back under its own id, the
        // shared one is neither banned nor scheduled for erasure, and both
        // passwords sign in to their own account
        await expectResetUndoesSwapAndBan(shared)
      })
    }
  )

  test(
    'APP-AUTOMATION-ACTION-APP-SEED-018: a reset keeps the OAuth clients a kept account held when `sovrium seed --baseline` recorded it, with their resource links, and removes a client it registered after, every client with no owner and every spent client assertion, on SQLite and PostgreSQL',
    { tag: ['@spec', '@domain:automations'] },
    async ({}, testInfo) => {
      test.setTimeout(360_000)
      for (const dialect of ['sqlite', 'postgres'] as const) {
        // GIVEN: a staging app on each engine, open to anonymous client
        // registration for its MCP server, whose operator account is reset every night
        await withSharedDemo(
          dialect,
          testInfo,
          async (shared) => {
            // AND: the operator registered a deploy CLI as an OAuth client and
            // recorded it with `sovrium seed --baseline`
            // AND: since then a visitor registered a client on the shared
            // account, a client registered with no account, an assertion was
            // spent and a resource was linked to the visitor's client
            // WHEN: the nightly reset runs
            // THEN: only the operator's client is left, as recorded, with its
            // links; the ledger is empty and the engine's resources alone remain
            await expectBaselineKeepsOAuthClients(shared)
          },
          { env: { SOVRIUM_OAUTH_ANONYMOUS_CLIENT_REGISTRATION: 'true' } }
        )
      }
    }
  )

  test(
    'APP-AUTOMATION-ACTION-APP-SEED-019: a reset keeps the third-party accounts a kept account had connected when its baseline was recorded, with the tokens they hold now, and the app-wide connections the baseline holds, and removes every connection made since and every token the app obtained with its own client credentials',
    { tag: ['@spec', '@domain:automations'] },
    async ({}, testInfo) => {
      test.setTimeout(180_000)
      // GIVEN: the public demo's shared account, on an app with HubSpot,
      // Notion, Slack, GitHub and billing connections
      await withSharedDemo('sqlite', testInfo, async (shared) => {
        // AND: the operator connected HubSpot and the team's Slack, the app
        // obtained a billing token, and the operator recorded the baseline;
        // HubSpot then rotated the operator's token
        // AND: visitors connected Inès's HubSpot, the shared account's Notion
        // and the app's GitHub, and disconnected the team's Slack
        // WHEN: the nightly reset runs
        // THEN: the operator's HubSpot stays with its rotated token, the
        // team's Slack is back, and nothing else is connected
        await expectBaselineKeepsConnectedAccounts(shared)
      })
    }
  )

  test(
    'APP-AUTOMATION-ACTION-APP-SEED-020: a reset rebuilds the organisation from the seed: no pending invitation, only the teams of the declared groups and no team member, each listed account a member with the role the seed gives it, and the host administrator keeping its own membership',
    { tag: ['@spec', '@domain:automations'] },
    async ({}, testInfo) => {
      test.setTimeout(180_000)
      // GIVEN: the public demo's shared account, on an app declaring the
      // groups sales and support, recorded by a first reset
      await withSharedDemo(
        'sqlite',
        testInfo,
        async (shared) => {
          // AND: a visitor invited a friend, created a team, put members in
          // teams, promoted Ahmed, removed Inès and renamed the organisation
          // WHEN: the nightly reset runs
          // THEN: the organisation is as the seed and the host make it
          await expectResetRebuildsOrganisation(shared)
        },
        { config: organisedCrm }
      )
    }
  )

  test(
    'APP-AUTOMATION-ACTION-APP-SEED-021: a reset returns the small settings of every kept account to their defaults: notification channels, favourite and recently viewed pages, read state, presence and notifications',
    { tag: ['@spec', '@domain:automations'] },
    async ({}, testInfo) => {
      test.setTimeout(180_000)
      // GIVEN: the public demo's shared account and Inès, on an app declaring
      // a mention notification, recorded by a first reset
      await withSharedDemo(
        'sqlite',
        testInfo,
        async (shared) => {
          // AND: a visitor muted mentions, starred and opened a page; Inès was
          // mentioned and read a company; both were seen online
          // WHEN: the nightly reset runs
          // THEN: no such setting is left, and the shared account finds the
          // default channels and no favourite
          await expectResetClearsPersonalSettings(shared)
        },
        { config: organisedCrm }
      )
    }
  )

  test(
    'APP-AUTOMATION-ACTION-APP-SEED-022: a seed run inside the server tells a page open on a table it rewrote to read it again by one notice, and sends it no change per row',
    { tag: ['@spec', '@domain:automations'] },
    async ({}, testInfo) => {
      test.setTimeout(180_000)
      // GIVEN: the demo, with a step that rewrites the contacts from their
      // seed file (replace), and a contact added during the day
      const partner = await startPartnerReceiver()
      const base = demoCrm(partner.url)
      const config: AppEncoded = {
        ...base,
        automations: [...(base.automations ?? []), refreshContacts],
      }
      const demo = await openDemo(config, SEED_FILES, 'sqlite', testInfo)
      const controller = new AbortController()
      try {
        await seedDemo(demo)
        const server = await serveDemo(demo, { selfSeed: 'reset', seedPassword: SEED_PASSWORD })
        try {
          const ines = await signInToProject(server.url, INES)
          const [lumen] = await demo.q.rows(
            `SELECT id FROM companies WHERE name = 'Lumen Ateliers'`
          )
          const added = await call(server, ines, 'POST /api/tables/contacts/records', {
            fields: { name: 'Marc Petit', company: lumen?.id },
          })
          expect(added.status).toBe(201)

          // AND: Inès has the contacts open on a second device, listening to the table
          const viewer = await signInToProject(server.url, INES)
          const stream = await fetch(`${server.url}/api/tables/contacts/subscribe/sse`, {
            headers: { cookie: viewer.cookie, Origin: server.url, Accept: 'text/event-stream' },
            signal: controller.signal,
          })
          expect(stream.status).toBe(200)
          let received = ''
          void (async () => {
            const reader = stream.body!.getReader()
            const decoder = new TextDecoder()
            try {
              for (;;) {
                const { value, done } = await reader.read()
                if (done) return
                received += decoder.decode(value)
              }
            } catch {
              // the stream is aborted when the spec ends
            }
          })()
          await expect.poll(() => received).toContain('"type":"subscribed"')

          // WHEN: the step rewrites the contacts, removing Marc and writing Claire again
          const run = await call(server, ines, 'POST /api/automations/refresh-contacts/trigger', {})
          expect(run.json.status).toBe('completed')
          expect((await contacts(demo)).map((row) => row.contact)).toEqual(['Claire Dubois'])

          // THEN: the open stream is told once to read the contacts again
          const frames = () =>
            received
              .split('\n')
              .filter((line) => line.startsWith('data:'))
              .map(
                (line) => JSON.parse(line.slice('data:'.length).trim()) as Record<string, unknown>
              )
          await expect
            .poll(() =>
              frames().filter(
                (frame) => frame['type'] === 'resync' && frame['table'] === 'contacts'
              )
            )
            .toHaveLength(1)

          // AND: it carries no row change, neither for the removed contact nor the written one
          expect(frames().filter((frame) => frame['type'] === 'change')).toEqual([])
          expect(received).not.toContain('Claire Dubois')
        } finally {
          controller.abort()
          await server.cleanup()
        }
      } finally {
        await closeDemo(demo)
        await partner.stop()
      }
    }
  )

  test(
    'APP-AUTOMATION-ACTION-APP-SEED-023: a seed run that fails still tells a page open on each table of the app to read it again, and sends it no change per row',
    { tag: ['@spec', '@domain:automations'] },
    async ({}, testInfo) => {
      test.setTimeout(180_000)
      // GIVEN: the demo, served without the seed password while seed/users.yaml
      // lists an account with none, so a reset cannot finish
      const partner = await startPartnerReceiver()
      const demo = await openDemo(demoCrm(partner.url), SEED_FILES, 'sqlite', testInfo)
      const controller = new AbortController()
      try {
        await seedDemo(demo)
        const server = await serveDemo(demo, { selfSeed: 'reset', seedPassword: '' })
        try {
          // AND: Inès has the companies and the notes open on a second device
          const ines = await signInToProject(server.url, INES)
          const viewer = await signInToProject(server.url, INES)
          const openCompanies = await listenTo(server, viewer, 'companies', controller.signal)
          const openNotes = await listenTo(server, viewer, 'notes', controller.signal)

          // WHEN: she runs the reset, which fails
          const run = await resetNow(server, ines)
          expect(run.json.status).toBe('failed')
          expect(String(run.json.error)).toContain(`"${AHMED.email}" has no password`)

          // THEN: each open table is told once to read it again, since a failed run
          // may have committed part of its work
          await expect.poll(() => openCompanies.told()).toHaveLength(1)
          await expect.poll(() => openNotes.told()).toHaveLength(1)

          // AND: neither is sent a change per row
          expect([...openCompanies.changes(), ...openNotes.changes()]).toEqual([])
        } finally {
          controller.abort()
          await server.cleanup()
        }
      } finally {
        await closeDemo(demo)
        await partner.stop()
      }
    }
  )

  test(
    'APP-AUTOMATION-ACTION-APP-SEED-024: a replace also tells a page open on a table linking to the rewritten one, leaves a page on an unrelated table untold, and its answer lists the tables it told with no record id',
    { tag: ['@spec', '@domain:automations'] },
    async ({}, testInfo) => {
      test.setTimeout(180_000)
      // GIVEN: the demo, with a step that rewrites the companies from their seed
      // file; a contact's company is emptied when its company goes, and the
      // notes link to nothing
      const partner = await startPartnerReceiver()
      const config = withCompaniesRefresh(demoCrm(partner.url))
      const demo = await openDemo(config, SEED_FILES, 'sqlite', testInfo)
      const controller = new AbortController()
      try {
        await seedDemo(demo)
        const server = await serveDemo(demo, { selfSeed: 'reset', seedPassword: SEED_PASSWORD })
        try {
          // AND: Inès has the contacts and the notes open on a second device
          const ines = await signInToProject(server.url, INES)
          const viewer = await signInToProject(server.url, INES)
          const openContacts = await listenTo(server, viewer, 'contacts', controller.signal)
          const openNotes = await listenTo(server, viewer, 'notes', controller.signal)

          // WHEN: the step rewrites the companies
          const run = await call(
            server,
            ines,
            'POST /api/automations/refresh-companies/trigger',
            {}
          )
          expect(run.json.status, JSON.stringify(run.json)).toBe('completed')

          // THEN: the page on the contacts, which link to the companies, is told once
          await expect.poll(() => openContacts.told()).toHaveLength(1)
          expect(openContacts.changes()).toEqual([])

          // AND: the answer lists the companies and the contacts, each with its
          // generation and no record id
          expect(JSON.parse(String(run.receipt))).toEqual({
            tables: [
              { table: 'companies', generation: expect.any(Number) },
              { table: 'contacts', generation: expect.any(Number) },
            ],
          })

          // WHEN (control): she then writes a note
          const noted = await call(server, ines, 'POST /api/tables/notes/records', {
            fields: { body: 'Call Ferro back about the spring order' },
          })
          expect(noted.status).toBe(201)

          // THEN: the note reaches the notes page as a change, and that page,
          // which the run did not write, was told nothing before it
          await expect.poll(() => openNotes.changes()).toHaveLength(1)
          expect(openNotes.told()).toEqual([])
        } finally {
          controller.abort()
          await server.cleanup()
        }
      } finally {
        await closeDemo(demo)
        await partner.stop()
      }
    }
  )

  test(
    'APP-AUTOMATION-ACTION-APP-SEED-025: with SOVRIUM_SELF_SEED unset, an automation that reaches the step through an action template or through a call to another automation is not scheduled, like one holding it, and the boot log names each such automation once',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, serverOutput }) => {
      // GIVEN: the reset kept as a template, a nightly run of that template,
      // a nightly run calling an administrators' automation that resets, and
      // the weekly digest, on a host that never set the switch
      await startServerWithSchema(
        {
          ...gatedDemo([resetByTemplate, resetByCall, resetByHand, weeklyDigest]),
          actions: [wipeTemplate],
        },
        { env: { SOVRIUM_SELF_SEED: '' } }
      )
      await createAuthenticatedAdmin()

      // WHEN: an admin lists the automations
      const listing = await request.get('/api/automations')
      expect(listing.status()).toBe(200)
      const names = ((await listing.json()) as readonly ListedAutomation[]).map((a) => a.name)

      // THEN: the weekly digest is scheduled, so the listing works
      expect(names).toContain('weekly-digest')

      // AND: neither the run of the template nor the run of the call is
      // there, nor the automation holding the step
      expect(names).not.toContain('nightly-reset-by-template')
      expect(names).not.toContain('nightly-reset-by-call')
      expect(names).not.toContain('reset-by-hand')

      // AND: the boot log names each of them once, beside the variable
      const notices = serverOutput()
        .split('\n')
        .filter((line) => line.includes('SOVRIUM_SELF_SEED'))
      for (const name of ['nightly-reset-by-template', 'nightly-reset-by-call', 'reset-by-hand']) {
        expect(
          notices.filter((line) => line.includes(`'${name}'`)),
          name
        ).toHaveLength(1)
      }
      expect(notices.join('\n')).not.toContain('weekly-digest')
    }
  )

  // ── @regression ──────────────────────────────────────────────────────────

  test(
    'APP-AUTOMATION-ACTION-APP-SEED-REGRESSION: a demo app resets itself to its seed on SQLite and PostgreSQL, and stays unscheduled wherever the host has not switched it on',
    { tag: ['@regression', '@domain:automations'] },
    async (
      { page, request, startServerWithSchema, createAuthenticatedAdmin, serverOutput },
      testInfo
    ) => {
      test.setTimeout(600_000)
      const partner = await startPartnerReceiver()
      try {
        // The demo also declares the weekly contacts refresh -022 triggers by hand,
        // and the monthly companies refresh -024 triggers (a contact's company
        // emptied when its company goes).
        const crm = withCompaniesRefresh(demoCrm(partner.url))
        const sqlite = await openDemo(
          { ...crm, automations: [...(crm.automations ?? []), refreshContacts] },
          SEED_FILES,
          'sqlite',
          testInfo
        )
        try {
          await seedDemo(sqlite)

          // Boot 1 — one server serves -001, -004, -005, -008, -022 and -024, in
          // that order: each step reads the state the previous one left.
          const server = await serveDemo(sqlite, { selfSeed: 'reset', seedPassword: SEED_PASSWORD })
          try {
            const { day, before, uploadKey } =
              await test.step('APP-AUTOMATION-ACTION-APP-SEED-001: a reset leaves exactly the seed, the listed accounts and no session', async () => {
                const lived = await liveADay(sqlite, server)
                await expect.poll(() => partner.received()).toEqual(['record.create Atelier Brun'])
                await expect.poll(() => runCount(server, lived.ines, 'welcome-company')).toBe(1)
                const key = await uploadToProjectBucket(server.url, lived.ines, {
                  bucket: 'uploads',
                  name: 'brief-lumen.txt',
                  bytes: Buffer.from('Lumen Ateliers — brief for the spring catalogue\n'),
                  mimeType: 'text/plain',
                })
                const activityBefore = await activityIds(sqlite)
                const reset = await resetNow(server, lived.ines)
                expect(reset.json.status).toBe('completed')
                expect((reset.json.output as { mode: string }).mode).toBe('reset')
                await expectSeedState(sqlite)
                expect(await sessionIsLive(server, lived.ines)).toBe(false)
                expect(await sessionIsLive(server, lived.paul)).toBe(false)
                return { day: lived, before: activityBefore, uploadKey: key }
              })

            const admin = await signInToProject(server.url, INES)

            await test.step('APP-AUTOMATION-ACTION-APP-SEED-004: the reset fired no record automation, webhook or activity entry', async () => {
              const after = await activityIds(sqlite)
              expect([...after].filter((id) => !before.has(id))).toEqual([])
              const sentinel = await call(server, admin, 'POST /api/tables/companies/records', {
                fields: { name: 'Sentinel Conseil', city: 'Rennes' },
              })
              expect(sentinel.status).toBe(201)
              await expect
                .poll(() => partner.received())
                .toEqual(['record.create Atelier Brun', 'record.create Sentinel Conseil'])
              await expect.poll(() => runCount(server, admin, 'welcome-company')).toBe(2)
              expect(day.bruneauId).not.toBe('')
            })

            await test.step('APP-AUTOMATION-ACTION-APP-SEED-005: the minimal-history run kept its status and timings and no step', async () => {
              const listed = await call(
                server,
                admin,
                'GET /api/automations/runs?automationName=nightly-reset'
              )
              const runs = listed.json.runs as readonly {
                readonly id: string
                readonly status: string
              }[]
              expect(runs.map((run) => run.status)).toEqual(['completed'])
              const detail = await call(
                server,
                admin,
                `GET /api/automations/runs/${String(runs[0]?.id)}`
              )
              expect(detail.json.steps).toEqual([])
            })

            await test.step('APP-AUTOMATION-ACTION-APP-SEED-008: the day upload is gone', async () => {
              const read = await fetch(`${server.url}/api/buckets/uploads/files/${uploadKey}`, {
                headers: { cookie: admin.cookie, Origin: server.url },
              })
              expect(read.status).toBe(404)
            })

            await test.step('APP-AUTOMATION-ACTION-APP-SEED-022: a contacts rewrite tells an open stream once to read again, and sends no row', async () => {
              const [lumen] = await sqlite.q.rows(
                `SELECT id FROM companies WHERE name = 'Lumen Ateliers'`
              )
              const added = await call(server, admin, 'POST /api/tables/contacts/records', {
                fields: { name: 'Marc Petit', company: lumen?.id },
              })
              expect(added.status).toBe(201)
              const controller = new AbortController()
              try {
                const viewer = await signInToProject(server.url, INES)
                const stream = await fetch(`${server.url}/api/tables/contacts/subscribe/sse`, {
                  headers: {
                    cookie: viewer.cookie,
                    Origin: server.url,
                    Accept: 'text/event-stream',
                  },
                  signal: controller.signal,
                })
                expect(stream.status).toBe(200)
                let received = ''
                void (async () => {
                  const reader = stream.body!.getReader()
                  const decoder = new TextDecoder()
                  try {
                    for (;;) {
                      const { value, done } = await reader.read()
                      if (done) return
                      received += decoder.decode(value)
                    }
                  } catch {
                    // the stream is aborted when the step ends
                  }
                })()
                await expect.poll(() => received).toContain('"type":"subscribed"')

                const run = await call(
                  server,
                  admin,
                  'POST /api/automations/refresh-contacts/trigger',
                  {}
                )
                expect(run.json.status).toBe('completed')
                expect((await contacts(sqlite)).map((row) => row.contact)).toEqual([
                  'Claire Dubois',
                ])

                const frames = () =>
                  received
                    .split('\n')
                    .filter((line) => line.startsWith('data:'))
                    .map(
                      (line) =>
                        JSON.parse(line.slice('data:'.length).trim()) as Record<string, unknown>
                    )
                await expect
                  .poll(() =>
                    frames().filter(
                      (frame) => frame['type'] === 'resync' && frame['table'] === 'contacts'
                    )
                  )
                  .toHaveLength(1)
                expect(frames().filter((frame) => frame['type'] === 'change')).toEqual([])
                expect(received).not.toContain('Claire Dubois')
              } finally {
                controller.abort()
              }
            })

            await test.step('APP-AUTOMATION-ACTION-APP-SEED-024: a replace tells the linking table too, and lists both without ids', async () => {
              const controller = new AbortController()
              try {
                const viewer = await signInToProject(server.url, INES)
                const open = await listenTo(server, viewer, 'contacts', controller.signal)
                const run = await call(
                  server,
                  admin,
                  'POST /api/automations/refresh-companies/trigger',
                  {}
                )
                expect(run.json.status).toBe('completed')
                await expect.poll(() => open.told()).toHaveLength(1)
                expect(JSON.parse(String(run.receipt))).toEqual({
                  tables: [
                    { table: 'companies', generation: expect.any(Number) },
                    { table: 'contacts', generation: expect.any(Number) },
                  ],
                })
              } finally {
                controller.abort()
              }
            })
          } finally {
            await server.cleanup()
          }

          // Boot 2 — the same database, restarted without the seed password:
          // serves -006, then -023 on the reset that still cannot finish.
          const unprotected = await serveDemo(sqlite, { selfSeed: 'reset', seedPassword: '' })
          try {
            const lived =
              await test.step('APP-AUTOMATION-ACTION-APP-SEED-006: without the seed password the reset fails and deletes nothing', async () => {
                const day = await liveADay(sqlite, unprotected)
                const refused = await resetNow(unprotected, day.ines)
                expect(refused.json.status).toBe('failed')
                expect(String(refused.json.error)).toContain(`"${AHMED.email}" has no password`)
                expect(await count(sqlite, 'notes')).toBe(1)
                expect(await emails(sqlite)).toContain(PAUL.email)
                expect(await sessionIsLive(unprotected, day.ines)).toBe(true)
                return day
              })

            await test.step('APP-AUTOMATION-ACTION-APP-SEED-023: a failed run still tells an open page to read again', async () => {
              const controller = new AbortController()
              try {
                const viewer = await signInToProject(unprotected.url, INES)
                const open = await listenTo(unprotected, viewer, 'notes', controller.signal)
                const refused = await resetNow(unprotected, lived.ines)
                expect(refused.json.status).toBe('failed')
                await expect.poll(() => open.told()).toHaveLength(1)
                expect(open.changes()).toEqual([])
              } finally {
                controller.abort()
              }
            })
          } finally {
            await unprotected.cleanup()
          }
        } finally {
          await closeDemo(sqlite)
        }

        // Boot 3 — the landing page with no seed folder.
        await test.step('APP-AUTOMATION-ACTION-APP-SEED-009: an app with no seed folder is only emptied', async () => {
          const landing = await openDemo(
            {
              name: 'landing-page',
              auth: { strategies: [{ type: 'emailAndPassword' }] },
              tables: [
                {
                  id: 1,
                  name: 'contact_requests',
                  fields: [{ id: 1, name: 'email', type: 'email', required: true }],
                },
              ],
              automations: [nightlyReset],
            },
            {},
            'sqlite',
            testInfo
          )
          const owner = { email: 'owner@landing.example', password: 'Owner-Pass-2026!' }
          try {
            const server = await startCliWithConfigFile(landing.project.configPath, {
              port: 0,
              dataDir: landing.env.SOVRIUM_DATA_DIR,
              env: {
                ...landing.env,
                SOVRIUM_SELF_SEED: 'reset',
                AUTH_ADMIN_EMAIL: owner.email,
                AUTH_ADMIN_PASSWORD: owner.password,
              },
            })
            try {
              const session = await signInToProject(server.url, owner)
              const created = await call(
                server,
                session,
                'POST /api/tables/contact_requests/records',
                {
                  fields: { email: 'lea@example.org' },
                }
              )
              expect(created.status).toBe(201)
              expect((await resetNow(server, session)).json.status).toBe('completed')
              expect(await count(landing, 'contact_requests')).toBe(0)
              expect(await sessionIsLive(server, session)).toBe(true)
            } finally {
              await server.cleanup()
            }
          } finally {
            await closeDemo(landing)
          }
        })

        // Boot 4 — an empty database with the host's operator: it outlives two resets.
        await test.step('APP-AUTOMATION-ACTION-APP-SEED-010: the AUTH_ADMIN_EMAIL administrator outlives the reset', async () => {
          await operatorSurvivesResets(testInfo)
        })

        // Boot 5 — the Cloud-hosted demo: its owner outlives the reset and signs back in.
        await test.step('APP-AUTOMATION-ACTION-APP-SEED-011: the Cloud admin subject outlives the reset', async () => {
          await cloudOwnerSurvivesReset(page, testInfo)
        })

        // Boot 6 — the shared operator account: what a visitor added to it goes,
        // at the first reset (-016) and at the next one (-012); what a visitor
        // changed comes back (-015); and what the operator recorded with
        // `sovrium seed --baseline` stays (-014). Each reads the baseline the
        // reset before it recorded.
        await withSharedDemo('sqlite', testInfo, async (shared) => {
          await test.step('APP-AUTOMATION-ACTION-APP-SEED-016: the first reset leaves the shared account only its password', async () => {
            await expectFirstResetLeavesOnlyThePassword(shared)
          })

          await test.step('APP-AUTOMATION-ACTION-APP-SEED-012: the next reset removes what a visitor added since', async () => {
            await expectNextResetRemovesWhatWasAdded(shared)
          })

          await test.step('APP-AUTOMATION-ACTION-APP-SEED-015: the next reset puts back a changed email, name, avatar and password', async () => {
            await expectResetPutsBackChangedProfile(shared)
          })

          await test.step('APP-AUTOMATION-ACTION-APP-SEED-014: what the operator recorded with --baseline outlives the reset', async () => {
            await expectBaselineKeepsOperatorMaterial(shared)
          })
        })

        // Boot 6b — a fresh shared demo, so its sign-ins stay under the rate limit:
        // two kept accounts' swapped addresses, a ban and a scheduled erasure are undone.
        await withSharedDemo('sqlite', testInfo, async (shared) => {
          await test.step('APP-AUTOMATION-ACTION-APP-SEED-017: the next reset undoes a swapped address, a ban and a scheduled erasure', async () => {
            await expectResetUndoesSwapAndBan(shared)
          })
        })

        // Boot 6c — a fresh shared demo open to anonymous client registration, so
        // its sign-ins stay under the rate limit: the operator's recorded OAuth
        // client and connected accounts stay, what was added since goes.
        await withSharedDemo(
          'sqlite',
          testInfo,
          async (shared) => {
            await test.step('APP-AUTOMATION-ACTION-APP-SEED-018: the recorded OAuth client stays, later and ownerless clients go', async () => {
              await expectBaselineKeepsOAuthClients(shared)
            })

            await test.step('APP-AUTOMATION-ACTION-APP-SEED-019: the recorded connections stay with their live tokens, later ones go', async () => {
              await expectBaselineKeepsConnectedAccounts(shared)
            })
          },
          { env: { SOVRIUM_OAUTH_ANONYMOUS_CLIENT_REGISTRATION: 'true' } }
        )

        // Boot 6d — a fresh shared demo declaring groups and a notification kind:
        // the organisation is rebuilt and the small settings go back to their defaults.
        await withSharedDemo(
          'sqlite',
          testInfo,
          async (shared) => {
            await test.step('APP-AUTOMATION-ACTION-APP-SEED-020: the organisation is rebuilt from the config and the seed', async () => {
              await expectResetRebuildsOrganisation(shared)
            })

            await test.step('APP-AUTOMATION-ACTION-APP-SEED-021: the small settings of every kept account are back to their defaults', async () => {
              await expectResetClearsPersonalSettings(shared)
            })
          },
          { config: organisedCrm }
        )

        // Boot 7 — visitor data and the files only it named go; a kept run's file stays.
        await test.step('APP-AUTOMATION-ACTION-APP-SEED-013: form submissions and conversations go, a file a kept row names stays', async () => {
          await visitorDataLeavesWithItsFiles(testInfo)
        })

        // Boot 8 — PostgreSQL: the refusal, then the reset, on the other engine.
        await test.step('APP-AUTOMATION-ACTION-APP-SEED-007: on PostgreSQL the reset refuses without the password, then resets to the seed silently', async () => {
          const pg = await openDemo(demoCrm(partner.url), SEED_FILES, 'postgres', testInfo)
          try {
            await seedDemo(pg)
            const unprotected = await serveDemo(pg, { selfSeed: 'reset', seedPassword: '' })
            try {
              const lived = await liveADay(pg, unprotected)
              expect((await resetNow(unprotected, lived.ines)).json.status).toBe('failed')
              expect(await count(pg, 'notes')).toBe(1)
            } finally {
              await unprotected.cleanup()
            }
            const server = await serveDemo(pg, { selfSeed: 'reset', seedPassword: SEED_PASSWORD })
            try {
              const before = await activityIds(pg)
              const ines = await signInToProject(server.url, INES)
              expect((await resetNow(server, ines)).json.status).toBe('completed')
              await expectSeedState(pg)
              const after = await activityIds(pg)
              expect([...after].filter((id) => !before.has(id))).toEqual([])
            } finally {
              await server.cleanup()
            }
          } finally {
            await closeDemo(pg)
          }
        })

        // Boot 9 — the switch unset: the reset is not scheduled.
        await test.step('APP-AUTOMATION-ACTION-APP-SEED-002: unset, the reset is not scheduled', async () => {
          await startServerWithSchema(gatedDemo([nightlyReset, weeklyDigest]), {
            env: { SOVRIUM_SELF_SEED: '' },
          })
          await createAuthenticatedAdmin()
          const automations = (await (
            await request.get('/api/automations')
          ).json()) as readonly ListedAutomation[]
          expect(
            typeof automations.find((a) => a.name === 'weekly-digest')?.trigger?.nextRunAt
          ).toBe('string')
          expect(automations.map((a) => a.name)).not.toContain('nightly-reset')
          expect(
            (await request.post('/api/automations/nightly-reset/trigger', { data: {} })).status()
          ).toBe(404)
        })

        // Boot 10 — still unset: a reset reached through a template or a call is not scheduled either.
        await test.step('APP-AUTOMATION-ACTION-APP-SEED-025: unset, a reset reached through a template or a call is not scheduled', async () => {
          // serverOutput() accumulates every server this test spawned: read from here on
          const offset = serverOutput().length
          await startServerWithSchema(
            {
              ...gatedDemo([resetByTemplate, resetByCall, resetByHand, weeklyDigest]),
              actions: [wipeTemplate],
            },
            { env: { SOVRIUM_SELF_SEED: '' }, freshDatabase: true }
          )
          await createAuthenticatedAdmin()
          const names = (
            (await (await request.get('/api/automations')).json()) as readonly ListedAutomation[]
          ).map((a) => a.name)
          expect(names).toContain('weekly-digest')
          for (const name of [
            'nightly-reset-by-template',
            'nightly-reset-by-call',
            'reset-by-hand',
          ]) {
            expect(names).not.toContain(name)
          }
          const notices = serverOutput()
            .slice(offset)
            .split('\n')
            .filter((line) => line.includes('SOVRIUM_SELF_SEED'))
          for (const name of [
            'nightly-reset-by-template',
            'nightly-reset-by-call',
            'reset-by-hand',
          ]) {
            expect(
              notices.filter((line) => line.includes(`'${name}'`)),
              name
            ).toHaveLength(1)
          }
          expect(notices.join('\n')).not.toContain('weekly-digest')
        })

        // Boot 11 — the switch set to an additive value: reset refused at boot, if-empty scheduled.
        await test.step('APP-AUTOMATION-ACTION-APP-SEED-003: an additive switch schedules if-empty, not reset, and says so once', async () => {
          // serverOutput() accumulates every server this test spawned: read from here on
          const offset = serverOutput().length
          await startServerWithSchema(gatedDemo([nightlyReset, morningTopUp]), {
            env: { SOVRIUM_SELF_SEED: 'upsert' },
            freshDatabase: true,
          })
          await createAuthenticatedAdmin()
          const automations = (await (
            await request.get('/api/automations')
          ).json()) as readonly ListedAutomation[]
          expect(
            typeof automations.find((a) => a.name === 'morning-top-up')?.trigger?.nextRunAt
          ).toBe('string')
          expect(automations.map((a) => a.name)).not.toContain('nightly-reset')
          const notices = serverOutput()
            .slice(offset)
            .split('\n')
            .filter((line) => line.includes('SOVRIUM_SELF_SEED'))
          expect(notices).toHaveLength(1)
          expect(notices[0]).toContain('nightly-reset')
        })
      } finally {
        await partner.stop()
      }
    }
  )
})
