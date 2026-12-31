/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { createHmac, randomUUID } from 'node:crypto'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { createServer as createNetServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { request } from '@playwright/test'
import { Pool } from 'pg'
import { captureCliCommand, startCliWithConfigFile } from '@/specs/fixtures/cli'
import { expect, test } from '@/specs/fixtures/hermetic'
import { templateConfig, templatePath } from '@/specs/fixtures/templates'
import { projectNotes, projectTemplateNotes } from '@/specs/helpers/project-notes'
import type { CliServerResult } from '@/specs/fixtures/types'
import type { APIRequestContext, Page } from '@playwright/test'

/**
 * The Wrenfield demo, shared by the specs of the backend template (one spec file per area,
 * `specs/templates/backend/*.spec.ts` beside `backend.spec.ts`, which keeps its own copy of these
 * helpers).
 *
 * The template is headless: a backend of tables behind a REST API, a private
 * bucket, a signed webhook and one landing page. Every spec boots the
 * template's own `app.yaml`, seeds it from its own `seed/` into a private data
 * directory with local file storage, and calls it as the seeded accounts do,
 * through a session or an API key.
 */

export const CONFIG_PATH = templateConfig('backend')

export const SEED_PASSWORD = 'Wrenfield-Demo-Password-2026'
export const INES = 'ines.moreau@wrenfield.example'
export const SAM = 'sam.okafor@wrenfield.example'
export const PRIYA = 'priya.nair@wrenfield.example'
/** The survey lead: the `reviewer` role, reads every note and writes none. */
export const MARTA = 'marta.lind@wrenfield.example'

/**
 * The second entry file the template ships for PostgreSQL: the same `$ref`s as
 * `app.yaml` plus a `postgres` block (a database function, a trigger, a column
 * type, an extension, a table read in place from another database), started
 * with `DATABASE_URL` naming a PostgreSQL database.
 */
export const POSTGRES_CONFIG_PATH = templatePath('backend', 'app.postgres.yaml')

/** The secret the webhook is booted with; a caller signs the raw body with it. */
export const WEBHOOK_SECRET = 'wrenfield-spec-webhook-secret-0123456789'

/** A one-pixel PNG: the sketch a field note carries. */
export const SKETCH_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
  'base64'
)

interface BootedApp {
  readonly server: CliServerResult
  readonly url: string
  readonly dataDir: string
}

/** The server environment of a booted copy: its own data and files, Ines as the first admin. */
const serverEnv = (dataDir: string): Record<string, string> => ({
  SOVRIUM_DATA_DIR: dataDir,
  DATABASE_URL: `file:${join(dataDir, 'database.db')}`,
  AUTH_SECRET: 'backend-spec-auth-secret-0123',
  AUTH_ADMIN_EMAIL: INES,
  AUTH_ADMIN_PASSWORD: SEED_PASSWORD,
  AUTH_ADMIN_NAME: 'Ines Moreau',
  SOVRIUM_SEED_PASSWORD: SEED_PASSWORD,
  STORAGE_PROVIDER: 'local',
  STORAGE_LOCAL_DIRECTORY: join(dataDir, 'storage'),
  WRENFIELD_WEBHOOK_SECRET: WEBHOOK_SECRET,
})

async function bootSeededTemplate(
  extraEnv: Record<string, string>,
  configPath: string = CONFIG_PATH,
  port = 0
): Promise<BootedApp> {
  const dataDir = await mkdtemp(join(tmpdir(), 'sovrium-template-backend-parity-'))
  const env = { ...serverEnv(dataDir), ...extraEnv }
  const seeded = await captureCliCommand('seed', [configPath], { env, timeout: 90_000 })
  if (seeded.exitCode !== 0) {
    throw new Error(`sovrium seed exited ${seeded.exitCode}:\n${seeded.stderr}\n${seeded.stdout}`)
  }
  const server = await startCliWithConfigFile(configPath, { port, dataDir, env })
  return { server, url: server.url, dataDir }
}

/** A loopback port free right now, so a boot can know its own address (BASE_URL) in advance. */
export async function freePort(): Promise<number> {
  const probe = createNetServer()
  await new Promise<void>((resolve) => probe.listen(0, '127.0.0.1', resolve))
  const address = probe.address()
  const port = typeof address === 'object' && address !== null ? address.port : 0
  await new Promise<void>((resolve) => probe.close(() => resolve()))
  return port
}

/** The six-digit code an authenticator app shows now for a base32 secret (RFC 6238, SHA-1, 30 s). */
export function totpNow(secretBase32: string, at = Date.now()): string {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'
  const bits = secretBase32
    .replace(/=+$/u, '')
    .toUpperCase()
    .split('')
    .map((c) => alphabet.indexOf(c).toString(2).padStart(5, '0'))
    .join('')
  const key = Buffer.from((bits.match(/.{8}/gu) ?? []).map((byte) => Number.parseInt(byte, 2)))
  const counter = Buffer.alloc(8)
  counter.writeBigUInt64BE(BigInt(Math.floor(at / 30_000)))
  const mac = createHmac('sha1', key).update(counter).digest()
  const offset = (mac[mac.length - 1] ?? 0) & 0xf
  const value = (mac.readUInt32BE(offset) & 0x7f_ff_ff_ff) % 1_000_000
  return value.toString().padStart(6, '0')
}

/** The test PostgreSQL container, started by global setup. */
const containerUrl = (): string => {
  const url = process.env['TEST_DATABASE_CONTAINER_URL']
  if (url === undefined || url === '') {
    throw new Error(
      'TEST_DATABASE_CONTAINER_URL is unset: the PostgreSQL container starts in global setup'
    )
  }
  return url
}

/**
 * A pool on the test container that survives losing an idle connection.
 *
 * A connection waiting in a `pg` pool can be ended by the server at any time
 * (`terminating connection due to administrator command`). The pool then drops
 * it and opens a new one for the next query, but it also emits `error`, and an
 * `error` event with no listener is thrown as an uncaught exception: the worker
 * fails whichever test is running, with a stack made only of `pg-protocol`
 * frames. A query in flight still rejects on its own promise, so a real
 * failure is not hidden by this listener.
 */
function resilientPool(connectionString: string): Pool {
  const pool = new Pool({ connectionString, max: 1 })
  pool.on('error', () => {
    // The pool has already discarded the connection; the next query reconnects.
  })
  return pool
}

/**
 * A scratch database on the test PostgreSQL container, created empty, with
 * its URL and a pool on it; `drop()` removes it. Always drop it in a `finally`.
 */
export async function scratchDatabase(prefix: string): Promise<{
  readonly url: string
  readonly query: (
    sql: string,
    values?: readonly unknown[]
  ) => Promise<readonly Record<string, unknown>[]>
  readonly drop: () => Promise<void>
}> {
  const name = `${prefix}_${randomUUID().replaceAll('-', '').slice(0, 16)}`
  const admin = resilientPool(containerUrl())
  await admin.query(`CREATE DATABASE "${name}"`)
  const url = new URL(containerUrl())
  url.pathname = `/${name}`
  const pool = resilientPool(url.toString())
  return {
    url: url.toString(),
    query: async (sql, values) => (await pool.query(sql, values as unknown[] | undefined)).rows,
    drop: async () => {
      await pool.end()
      await admin.query(`DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`)
      await admin.end()
    },
  }
}

/**
 * Boot the template's PostgreSQL entry file (`app.postgres.yaml`) on a scratch
 * database, seeded from the same `seed/`, for the whole `describe`. The
 * accessors also hand the database, so a criterion can read what the app
 * wrote there.
 */
/**
 * An operator's edit of a scaffolded file: `from` is a line the template
 * ships with an example value, `to` the value this machine needs.
 */
export interface OperatorEdit {
  readonly file: string
  readonly from: string
  readonly to: string
}

/**
 * Scaffold the template with its demo and apply the operator's edits, as a
 * person replacing the template's example values would. Each `from` must be
 * in its file as shipped, so a criterion fails when the template stops
 * shipping the line it edits.
 */
async function editedCopy(
  entry: string,
  edits: readonly OperatorEdit[]
): Promise<{ readonly configPath: string; readonly cleanup: () => Promise<void> }> {
  const scaffold = await scaffoldTemplate({ demo: true })
  for (const edit of edits) {
    const path = join(scaffold.dir, edit.file)
    const text = await readFile(path, 'utf8')
    if (!text.includes(edit.from)) {
      await scaffold.cleanup()
      throw new Error(`${edit.file} no longer ships ${edit.from}`)
    }
    await writeFile(path, text.replace(edit.from, edit.to))
  }
  return { configPath: join(scaffold.dir, entry), cleanup: scaffold.cleanup }
}

export function usePostgresTemplate(
  extraEnv: Record<string, string> | (() => Record<string, string>) = {},
  edits: () => readonly OperatorEdit[] = () => []
): {
  readonly url: () => string
  readonly db: () => Awaited<ReturnType<typeof scratchDatabase>>
} {
  const booted: {
    app: BootedApp | undefined
    db: Awaited<ReturnType<typeof scratchDatabase>> | undefined
    copy: Awaited<ReturnType<typeof editedCopy>> | undefined
  } = { app: undefined, db: undefined, copy: undefined }

  test.beforeAll(async () => {
    test.setTimeout(240_000)
    booted.db = await scratchDatabase('wrenfield')
    const wanted = edits()
    booted.copy = wanted.length > 0 ? await editedCopy('app.postgres.yaml', wanted) : undefined
    booted.app = await bootSeededTemplate(
      {
        DATABASE_URL: booted.db.url,
        ...(typeof extraEnv === 'function' ? extraEnv() : extraEnv),
      },
      booted.copy?.configPath ?? POSTGRES_CONFIG_PATH
    )
  })

  test.afterAll(async () => {
    if (booted.app !== undefined) {
      await closeSessions(booted.app.url)
      await booted.app.server.cleanup()
      await rm(booted.app.dataDir, { recursive: true, force: true })
    }
    await booted.copy?.cleanup()
    await booted.db?.drop()
  })

  return {
    url: () => {
      if (booted.app === undefined) throw new Error('the PostgreSQL template did not boot')
      return booted.app.url
    },
    db: () => {
      if (booted.db === undefined) throw new Error('the scratch database was not created')
      return booted.db
    },
  }
}

/**
 * Boot a scaffolded copy of `app.yaml` after the operator's edits, seeded, for
 * the whole `describe`: for a setting the template ships as an example value
 * the operator replaces (an identity provider's address).
 */
export function useEditedTemplate(
  edits: () => readonly OperatorEdit[],
  extraEnv: () => Record<string, string> = () => ({})
): { readonly url: () => string } {
  const booted: {
    app: BootedApp | undefined
    copy: Awaited<ReturnType<typeof editedCopy>> | undefined
  } = { app: undefined, copy: undefined }

  // eslint-disable-next-line playwright/no-duplicate-hooks, playwright/prefer-hooks-in-order -- each helper registers the hooks of the describe that calls it
  test.beforeAll(async () => {
    test.setTimeout(240_000)
    booted.copy = await editedCopy('app.yaml', edits())
    booted.app = await bootSeededTemplate(extraEnv(), booted.copy.configPath)
  })

  // eslint-disable-next-line playwright/no-duplicate-hooks -- each helper registers the hooks of the describe that calls it
  test.afterAll(async () => {
    if (booted.app !== undefined) {
      await closeSessions(booted.app.url)
      await booted.app.server.cleanup()
      await rm(booted.app.dataDir, { recursive: true, force: true })
    }
    await booted.copy?.cleanup()
  })

  return {
    url: () => {
      if (booted.app === undefined) throw new Error('the edited template did not boot')
      return booted.app.url
    },
  }
}

/**
 * Boot a scaffolded copy of `app.yaml` after the operator's edits, seeded, for
 * one regression step: the step stops it in a `finally`.
 */
export async function startEditedTemplate(
  edits: readonly OperatorEdit[],
  extraEnv: Record<string, string> = {}
): Promise<{ readonly url: string; readonly stop: () => Promise<void> }> {
  const copy = await editedCopy('app.yaml', edits)
  try {
    const app = await bootSeededTemplate(extraEnv, copy.configPath)
    return {
      url: app.url,
      stop: async () => {
        await closeSessions(app.url)
        await app.server.cleanup()
        await rm(app.dataDir, { recursive: true, force: true })
        await copy.cleanup()
      },
    }
  } catch (error) {
    await copy.cleanup()
    throw error
  }
}

/** Open a session for `email` in the page's cookie jar, as the sign-in page would. */
export async function signInPage(page: Page, url: string, email: string): Promise<void> {
  const response = await page.request.post(`${url}/api/auth/sign-in/email`, {
    data: { email, password: SEED_PASSWORD },
  })
  if (!response.ok()) {
    throw new Error(`sign-in as ${email} answered ${response.status()}: ${await response.text()}`)
  }
}

/** The first records grid of a page, and its record rows (without a trailing add row). */
export const notesGrid = (page: Page) => page.locator('[data-component-type="data-table"]').first()
export const gridRows = (page: Page) =>
  notesGrid(page).locator('table tbody tr:not([data-add-row]):has(td[data-field])')

/** One signed-in session per server and account, reused so no criterion trips the sign-in limit. */
const sessions = new Map<string, Promise<APIRequestContext>>()

/** A client signed in as `email` through a session cookie, cached for the server's life. */
export function sessionAs(url: string, email: string): Promise<APIRequestContext> {
  const key = `${url} ${email}`
  const known = sessions.get(key)
  if (known !== undefined) return stillSignedIn(url, email, key, known)
  const opened = (async () => {
    const api = await request.newContext({ baseURL: url })
    const response = await api.post('/api/auth/sign-in/email', {
      data: { email, password: SEED_PASSWORD },
    })
    if (!response.ok()) {
      throw new Error(`sign-in as ${email} answered ${response.status()}: ${await response.text()}`)
    }
    return api
  })()
  sessions.set(key, opened)
  return opened
}

/**
 * The template keeps one session per account, so a sign-in elsewhere (a page,
 * a link, a code) ends a cached session: it is checked, and opened again when
 * it has ended.
 */
async function stillSignedIn(
  url: string,
  email: string,
  key: string,
  known: Promise<APIRequestContext>
): Promise<APIRequestContext> {
  const api = await known
  const current = await api.get('/api/auth/get-session')
  const body = current.ok() ? ((await current.json()) as { user?: unknown } | null) : null
  if (body?.user !== undefined) return api
  if (sessions.get(key) === known) sessions.delete(key)
  await api.dispose()
  return sessionAs(url, email)
}

/** A cookie-less client carrying only an API key minted for `email`, as the app's clients call. */
export async function keyClientAs(url: string, email: string): Promise<APIRequestContext> {
  const created = await (
    await sessionAs(url, email)
  ).post('/api/auth/api-key/create', {
    data: { name: 'parity spec key' },
  })
  if (!created.ok()) throw new Error(`creating a key for ${email} answered ${created.status()}`)
  const { key } = (await created.json()) as { key: string }
  return request.newContext({ baseURL: url, extraHTTPHeaders: { 'x-api-key': key } })
}

/** A client with no session and no key: a visitor of the API. */
export const anonymousClient = (url: string): Promise<APIRequestContext> =>
  request.newContext({ baseURL: url })

async function closeSessions(url: string): Promise<void> {
  for (const [key, api] of sessions) {
    if (!key.startsWith(`${url} `)) continue
    sessions.delete(key)
    await (await api).dispose()
  }
}

/**
 * Boot one seeded copy for the whole `describe` it is called in, and return
 * accessors to it. Criteria that write put the seed back, since they share it.
 */
export function useSeededTemplate(
  extraEnv: Record<string, string> | (() => Record<string, string>) = {},
  port: () => number = () => 0
): {
  readonly url: () => string
  readonly dataDir: () => string
} {
  const booted: { app: BootedApp | undefined } = { app: undefined }

  // eslint-disable-next-line playwright/no-duplicate-hooks -- each helper registers the hooks of the describe that calls it
  test.beforeAll(async () => {
    test.setTimeout(180_000)
    booted.app = await bootSeededTemplate(
      typeof extraEnv === 'function' ? extraEnv() : extraEnv,
      CONFIG_PATH,
      port()
    )
  })

  // eslint-disable-next-line playwright/no-duplicate-hooks -- each helper registers the hooks of the describe that calls it
  test.afterAll(async () => {
    if (booted.app === undefined) return
    await closeSessions(booted.app.url)
    await booted.app.server.cleanup()
    await rm(booted.app.dataDir, { recursive: true, force: true })
  })

  const current = (): BootedApp => {
    if (booted.app === undefined) throw new Error('the template did not boot')
    return booted.app
  }
  return { url: () => current().url, dataDir: () => current().dataDir }
}

interface RecordRow {
  readonly id: string | number
  readonly fields: Readonly<Record<string, unknown>>
}

export async function listRecords(
  api: APIRequestContext,
  table: string,
  query = ''
): Promise<readonly RecordRow[]> {
  const response = await api.get(`/api/tables/${table}/records?limit=100${query}`)
  if (!response.ok()) throw new Error(`GET ${table} records answered ${response.status()}`)
  return ((await response.json()) as { records: readonly RecordRow[] }).records
}

export async function recordBy(
  api: APIRequestContext,
  table: string,
  [field, value]: readonly [string, unknown]
): Promise<RecordRow> {
  const row = (await listRecords(api, table)).find((r) => r.fields[field] === value)
  if (row === undefined) throw new Error(`no ${table} record with ${field} = ${String(value)}`)
  return row
}

/** The fields a table declares, as the table API describes them to an admin. */
export async function tableFields(
  url: string,
  table: string
): Promise<readonly { name: string; type: string }[]> {
  const response = await (await sessionAs(url, INES)).get(`/api/tables/${table}`)
  expect(response.status()).toBe(200)
  const body = (await response.json()) as {
    fields?: readonly { name: string; type: string }[]
    table?: { fields?: readonly { name: string; type: string }[] }
  }
  return body.fields ?? body.table?.fields ?? []
}

/** The automations the app declares, as the console reads them. */
export async function workflows(
  url: string
): Promise<readonly { name: string; trigger: string; state: string }[]> {
  const response = await (await sessionAs(url, INES)).get('/api/admin/automations')
  expect(response.status()).toBe(200)
  return (
    (await response.json()) as {
      items: readonly { name: string; trigger: string; state: string }[]
    }
  ).items
}

/** Sign a raw body the way the template's webhook expects: `sha256=<hex HMAC>`. */
export const signatureOf = (body: string, secret: string): string =>
  `sha256=${createHmac('sha256', secret).update(body).digest('hex')}`

/** Scaffold the template into a fresh directory, with or without its demo. */
export async function scaffoldTemplate(options: { readonly demo: boolean }): Promise<{
  readonly dir: string
  readonly configPath: string
  readonly cleanup: () => Promise<void>
}> {
  const parent = await mkdtemp(join(tmpdir(), 'sovrium-backend-scaffold-'))
  const dir = join(parent, 'app')
  const args = ['--template', 'backend', ...(options.demo ? [] : ['--no-demo']), dir]
  const result = await captureCliCommand('init', args, { timeout: 60_000 })
  if (result.exitCode !== 0) {
    throw new Error(`sovrium init exited ${result.exitCode}:\n${result.stderr}\n${result.stdout}`)
  }
  return {
    dir,
    configPath: join(dir, 'app.yaml'),
    cleanup: () => rm(parent, { recursive: true, force: true }),
  }
}

/**
 * The scaffold's notes: everything its AI reads at the start, the part the
 * template writes about itself (from `template.yaml`), and its `.env.example`.
 */
export async function scaffoldNotes(): Promise<{
  readonly template: string
  readonly all: string
  readonly env: string
}> {
  const scaffold = await scaffoldTemplate({ demo: false })
  try {
    const all = await projectNotes(scaffold.dir)
    const env = await readFile(join(scaffold.dir, '.env.example'), 'utf8')
    return { template: await projectTemplateNotes(scaffold.dir), all, env }
  } finally {
    await scaffold.cleanup()
  }
}

/** A local HTTP receiver standing in for an outside service: it answers 200 and keeps every body. */
export async function startReceiver(): Promise<{
  readonly url: string
  readonly received: readonly string[]
  readonly close: () => Promise<void>
}> {
  const received: string[] = []
  const server = createServer((req, res) => {
    const chunks: Buffer[] = []
    req.on('data', (chunk: Buffer) => chunks.push(chunk))
    req.on('end', () => {
      received.push(`${req.url ?? '/'} ${Buffer.concat(chunks).toString('utf8')}`)
      res.writeHead(200, { 'content-type': 'application/json' })
      res.end('{"ok":true}')
    })
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const address = server.address()
  const port = typeof address === 'object' && address !== null ? address.port : 0
  return {
    url: `http://127.0.0.1:${port}`,
    received,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  }
}
