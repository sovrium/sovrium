/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { createHash } from 'node:crypto'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { request } from '@playwright/test'
import { captureCliCommand, startCliWithConfigFile } from '@/specs/fixtures/cli'
import { expect, test } from '@/specs/fixtures/hermetic'
import { templateConfig } from '@/specs/fixtures/templates'
import { projectNotes } from '@/specs/helpers/project-notes'
import type { CliServerResult } from '@/specs/fixtures/types'
import type { APIRequestContext, Locator, Page } from '@playwright/test'

/**
 * The Birch & Co demo, shared by the specs of the automations template (one spec file per area,
 * `specs/templates/automations/*.spec.ts` beside `automations.spec.ts`, which keeps its own copy
 * of these helpers).
 *
 * Every spec boots the template's own `app.yaml`, seeds it from its own
 * `seed/` with `--today <the UTC day of the run>` into a private data
 * directory, and signs in with the seeded accounts. The Overview reads the
 * last seven days from the server clock, so the seed follows the day of the run.
 */

export const CONFIG_PATH = templateConfig('automations')

/** The seed's "today", in UTC: every order date in `seed/` is counted from it. */
export const SEED_DAY = new Date().toISOString().slice(0, 10)

export const SEED_PASSWORD = 'Birch-Demo-Password-2026'
export const LOU = 'lou.martin@birchandco.example'
export const ARI = 'ari.cohen@birchandco.example'

/** The bearer token the shop sends to the order webhook. */
export const WEBHOOK_TOKEN = 'birch-parity-orders-webhook-token'
export const WEBHOOK = '/api/automations/capture-order/webhook'

/** Three tables the team reads, with the number of records the seed writes. */
export const SEEDED_TABLES = [
  ['orders', 6],
  ['digests', 5],
  ['failures', 2],
] as const

export interface BootedApp {
  readonly server: CliServerResult
  readonly url: string
  readonly dataDir: string
}

/** The server environment of a booted copy: its own data, Lou as the first admin, the token set. */
export const serverEnv = (dataDir: string): Record<string, string> => ({
  SOVRIUM_DATA_DIR: dataDir,
  DATABASE_URL: `file:${join(dataDir, 'database.db')}`,
  AUTH_SECRET: 'automations-spec-auth-secret-0123456789',
  AUTH_ADMIN_EMAIL: LOU,
  AUTH_ADMIN_PASSWORD: SEED_PASSWORD,
  AUTH_ADMIN_NAME: 'Lou Martin',
  SOVRIUM_SEED_PASSWORD: SEED_PASSWORD,
  ORDERS_WEBHOOK_TOKEN: WEBHOOK_TOKEN,
})

/** Seed a private copy of the template's database, then boot the template on it. */
async function bootSeededTemplate(extraEnv: Record<string, string>): Promise<BootedApp> {
  const dataDir = await mkdtemp(join(tmpdir(), 'sovrium-template-automations-parity-'))
  const env = { ...serverEnv(dataDir), ...extraEnv }
  const seeded = await captureCliCommand('seed', [CONFIG_PATH, '--today', SEED_DAY], {
    env,
    timeout: 90_000,
  })
  if (seeded.exitCode !== 0) {
    throw new Error(`sovrium seed exited ${seeded.exitCode}:\n${seeded.stderr}\n${seeded.stdout}`)
  }
  const server = await startCliWithConfigFile(CONFIG_PATH, { port: 0, dataDir, env })
  return { server, url: server.url, dataDir }
}

/**
 * Boot one seeded copy for the whole `describe` it is called in, and return
 * accessors to it. Criteria that write put the seed back, since they share it.
 */
export function useSeededTemplate(
  extraEnv: Record<string, string> | (() => Record<string, string>) = {}
): {
  readonly url: () => string
  readonly dataDir: () => string
} {
  const booted: { app: BootedApp | undefined } = { app: undefined }

  test.beforeAll(async () => {
    test.setTimeout(180_000)
    booted.app = await bootSeededTemplate(typeof extraEnv === 'function' ? extraEnv() : extraEnv)
  })

  test.afterAll(async () => {
    if (booted.app === undefined) return
    await booted.app.server.cleanup()
    await rm(booted.app.dataDir, { recursive: true, force: true })
  })

  const current = (): BootedApp => {
    if (booted.app === undefined) throw new Error('the template did not boot')
    return booted.app
  }
  return { url: () => current().url, dataDir: () => current().dataDir }
}

/** Open a session for `email` in the page's cookie jar. */
export async function signIn(page: Page, url: string, email: string): Promise<void> {
  const response = await page.request.post(`${url}/api/auth/sign-in/email`, {
    data: { email, password: SEED_PASSWORD },
  })
  if (!response.ok()) {
    throw new Error(`sign-in as ${email} answered ${response.status()}: ${await response.text()}`)
  }
}

/** A standalone API client signed in as `email`. */
export async function apiAs(url: string, email: string): Promise<APIRequestContext> {
  const api = await request.newContext({ baseURL: url })
  const response = await api.post('/api/auth/sign-in/email', {
    data: { email, password: SEED_PASSWORD },
  })
  if (!response.ok()) {
    throw new Error(`sign-in as ${email} answered ${response.status()}: ${await response.text()}`)
  }
  return api
}

export interface RecordRow {
  readonly id: string | number
  readonly fields: Readonly<Record<string, unknown>>
}

export async function listRecords(
  api: APIRequestContext,
  base: string,
  table: string,
  query = ''
): Promise<readonly RecordRow[]> {
  const response = await api.get(`${base}/api/tables/${table}/records?limit=100${query}`)
  if (!response.ok()) throw new Error(`GET ${table} records answered ${response.status()}`)
  return ((await response.json()) as { records: readonly RecordRow[] }).records
}

export async function recordBy(
  api: APIRequestContext,
  base: string,
  table: string,
  [field, value]: readonly [string, string]
): Promise<RecordRow> {
  const row = (await listRecords(api, base, table)).find((r) => r.fields[field] === value)
  if (row === undefined) throw new Error(`no ${table} record with ${field} = ${value}`)
  return row
}

/**
 * Delete every order whose reference is `ref`, and the order lines written for
 * it when the template has them (a criterion puts the seed back).
 */
export async function removeOrders(
  api: APIRequestContext,
  base: string,
  ref: string
): Promise<void> {
  for (const order of (await listRecords(api, base, 'orders')).filter(
    (r) => r.fields['order_ref'] === ref
  )) {
    await api.delete(`${base}/api/tables/orders/records/${order.id}`)
  }
  const lines = await api.get(`${base}/api/tables/order_lines/records?limit=100`)
  if (!lines.ok()) return
  for (const line of ((await lines.json()) as { records: readonly RecordRow[] }).records.filter(
    (r) => r.fields['order_ref'] === ref
  )) {
    await api.delete(`${base}/api/tables/order_lines/records/${line.id}`)
  }
}

/** The account id of a seeded person, read from her own session. */
export async function userIdOf(url: string, email: string): Promise<string> {
  const api = await apiAs(url, email)
  try {
    const session = (await (await api.get('/api/auth/get-session')).json()) as {
      readonly user?: { readonly id?: string }
    }
    if (session.user?.id === undefined) throw new Error(`no session for ${email}`)
    return session.user.id
  } finally {
    await api.dispose()
  }
}

/** POST a sale to the order webhook, as the shop would. */
export const sendSale = (
  url: string,
  body: Readonly<Record<string, unknown>>,
  token: string | null = WEBHOOK_TOKEN
): Promise<Response> =>
  fetch(`${url}${WEBHOOK}`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(token === null ? {} : { Authorization: `Bearer ${token}` }),
    },
    body: JSON.stringify(body),
  })

export interface RunStep {
  readonly name: string
  readonly status: string
  readonly output: unknown
  readonly paths?: readonly { readonly name: string; readonly steps: readonly RunStep[] }[]
}

export interface RunDetail {
  readonly id: string
  readonly automationName: string
  readonly status: string
  readonly startedAt: string
  readonly steps: readonly RunStep[]
}

export interface RunRow {
  readonly id: string
  readonly automationName: string
  readonly automationLabel?: string
  readonly status: string
  readonly triggerData?: { readonly body?: Readonly<Record<string, unknown>> }
}

export async function listRuns(api: APIRequestContext, base: string): Promise<readonly RunRow[]> {
  const response = await api.get(`${base}/api/admin/automations/runs`)
  if (!response.ok()) throw new Error(`GET runs answered ${response.status()}`)
  return ((await response.json()) as { items: readonly RunRow[] }).items
}

/** A run, step by step, with each step's output. */
export async function runDetail(
  api: APIRequestContext,
  base: string,
  id: string
): Promise<RunDetail> {
  const response = await api.get(`${base}/api/automations/runs/${id}`)
  if (!response.ok()) throw new Error(`GET run ${id} answered ${response.status()}`)
  return (await response.json()) as RunDetail
}

export interface WorkflowRow {
  readonly name: string
  readonly label: string
  readonly trigger: string
  readonly triggers: readonly { readonly type: string; readonly label: string }[]
  readonly state: string
}

export async function listWorkflows(
  api: APIRequestContext,
  base: string
): Promise<readonly WorkflowRow[]> {
  const response = await api.get(`${base}/api/admin/automations`)
  if (!response.ok()) throw new Error(`GET automations answered ${response.status()}`)
  return ((await response.json()) as { items: readonly WorkflowRow[] }).items
}

/** The record drawer, whichever surface it uses: a modal dialog or a region portaled to body. */
export const openedDrawer = (page: Page): Locator =>
  page.locator('[role="dialog"], body > section[role="region"]').last()

/**
 * Wait until a drawer shows `value`, as text or as the value of one of its
 * controls, since an editable drawer renders its fields as inputs.
 */
export async function expectDrawerToShow(drawer: Locator, value: string): Promise<void> {
  await expect
    .poll(
      async () => {
        const text = await drawer.innerText().catch(() => '')
        const values = await drawer
          .locator('input, textarea, select')
          .evaluateAll((els) => els.map((el) => (el as HTMLInputElement).value))
          .catch(() => [] as string[])
        return [text, ...values].join('\n')
      },
      { timeout: 15_000 }
    )
    .toContain(value)
}

/** The grid's record rows, without the trailing "+ New row" a writable grid adds. */
export const recordRows = (grid: Locator): Locator =>
  grid.locator('table tbody tr:not([data-add-row]):has(td[data-field])')

/** The first data grid of the page. */
export const dataGrid = (page: Page): Locator =>
  page.locator('[data-component-type="data-table"]').first()

/** A grid cell the reader clicks to open its row: the first column, never a link cell. */
export const rowOpener = (grid: Locator, field: string, text: string): Locator =>
  grid.locator(`tbody tr td[data-field="${field}"]`).filter({ hasText: text }).first()

/** Scaffold the template into a fresh directory, with or without its demo. */
export async function scaffoldTemplate(options: { readonly demo: boolean }): Promise<{
  readonly dir: string
  readonly configPath: string
  readonly dataDir: string
  readonly cleanup: () => Promise<void>
}> {
  const parent = await mkdtemp(join(tmpdir(), 'sovrium-automations-scaffold-'))
  const dir = join(parent, 'app')
  const args = ['--template', 'automations', ...(options.demo ? [] : ['--no-demo']), dir]
  const result = await captureCliCommand('init', args, { timeout: 60_000 })
  if (result.exitCode !== 0) {
    throw new Error(`sovrium init exited ${result.exitCode}:\n${result.stderr}\n${result.stdout}`)
  }
  return {
    dir,
    configPath: join(dir, 'app.yaml'),
    dataDir: join(parent, 'data'),
    cleanup: () => rm(parent, { recursive: true, force: true }),
  }
}

/** One file of the scaffold, read and the scaffold removed: `.env.example`, a config file. */
export async function scaffoldFile(name: string): Promise<string> {
  const scaffold = await scaffoldTemplate({ demo: false })
  try {
    return await readFile(join(scaffold.dir, name), 'utf8')
  } finally {
    await scaffold.cleanup()
  }
}

/** What the scaffold tells its AI at the start: its brief, then the PRODUCT.md it points at. */
export async function scaffoldNotes(): Promise<string> {
  const scaffold = await scaffoldTemplate({ demo: false })
  try {
    return await projectNotes(scaffold.dir)
  } finally {
    await scaffold.cleanup()
  }
}

/** Whether a stored moment is less than a minute from now. */
export const writtenJustNow = (moment: unknown): boolean =>
  Math.abs(Date.now() - Date.parse(String(moment))) < 60_000

/** The failures filed under a workflow's label since a moment, as `api` reads them. */
export const failuresSince = async (
  api: APIRequestContext,
  base: string,
  label: string,
  since: number
): Promise<readonly RecordRow[]> =>
  (await listRecords(api, base, 'failures')).filter(
    (row) =>
      row.fields['workflow'] === label && Date.parse(String(row.fields['failed_at'])) >= since
  )

/** One request a receiver got: its path, its headers and its parsed JSON body (or raw text). */
export interface ReceivedRequest {
  readonly path: string
  readonly headers: Readonly<Record<string, string | string[] | undefined>>
  readonly body: unknown
}

/** What a receiver answers one request: by default 200 and `{"ok":true}` as JSON. */
export interface ReceiverAnswer {
  readonly status?: number
  readonly contentType: string
  readonly body: string
}

/**
 * A local HTTP receiver standing in for an outside service (the warehouse, a
 * shop feed, the shop's pages): it keeps every request it gets and answers
 * what `answer` gives for its path, or 200 and `{"ok":true}`.
 */
export async function startReceiver(
  answer: (path: string) => ReceiverAnswer | undefined = () => undefined
): Promise<{
  readonly url: string
  readonly received: readonly ReceivedRequest[]
  readonly close: () => Promise<void>
}> {
  const received: ReceivedRequest[] = []
  const server = createServer((req, res) => {
    const chunks: Buffer[] = []
    req.on('data', (chunk: Buffer) => chunks.push(chunk))
    req.on('end', () => {
      const text = Buffer.concat(chunks).toString('utf8')
      const body = ((): unknown => {
        try {
          return JSON.parse(text) as unknown
        } catch {
          return text
        }
      })()
      const path = req.url ?? '/'
      received.push({ path, headers: req.headers, body })
      const answered = answer(path) ?? { contentType: 'application/json', body: '{"ok":true}' }
      res.writeHead(answered.status ?? 200, { 'content-type': answered.contentType })
      res.end(answered.body)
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

/** A local SSH server standing in for the shop's file server, and what it was asked to run. */
export interface FileServer {
  readonly port: number
  /** What the operator sets for it: its host, account, key and host key fingerprint. */
  readonly env: Readonly<Record<string, string>>
  /** Every command it was asked to run, oldest first. */
  readonly commands: readonly string[]
  readonly close: () => Promise<void>
}

/** The one key a parsed key text holds. */
const only = <T>(parsed: T | T[] | Error): T => {
  if (parsed instanceof Error) throw parsed
  return (Array.isArray(parsed) ? parsed[0] : parsed) as T
}

/**
 * Start a file server that signs in one account by its key and answers 0 to
 * every command. `ssh2` is loaded here only, for the one criterion that needs it.
 */
export async function startFileServer(username: string): Promise<FileServer> {
  const { Server, utils } = await import('ssh2')
  // ssh2 now and then draws a pair whose halves do not parse alike, hence the redraw
  const drawKey = (left = 32): { readonly private: string; readonly public: string } => {
    const pair = utils.generateKeyPairSync('ed25519')
    const [open, secret] = [utils.parseKey(pair.public), utils.parseKey(pair.private)]
    if (!(open instanceof Error) && !(secret instanceof Error)) {
      if (only(open).getPublicSSH().equals(only(secret).getPublicSSH())) return pair
    }
    if (left === 0) throw new Error('could not generate a well-formed ed25519 key pair')
    return drawKey(left - 1)
  }
  const hostKey = drawKey()
  const clientKey = drawKey()
  const accepted = only(utils.parseKey(clientKey.public))
  const commands: string[] = []
  const server = new Server({ hostKeys: [hostKey.private] }, (client) => {
    client.on('error', () => undefined)
    client.on('authentication', (ctx) => {
      if (
        ctx.method !== 'publickey' ||
        ctx.username !== username ||
        !ctx.key.data.equals(accepted.getPublicSSH())
      ) {
        ctx.reject(['publickey'])
        return
      }
      const signed =
        ctx.signature === undefined ||
        (ctx.blob !== undefined && accepted.verify(ctx.blob, ctx.signature, ctx.hashAlgo) === true)
      if (signed) ctx.accept()
      else ctx.reject(['publickey'])
    })
    client.on('session', (acceptSession) => {
      acceptSession().on('exec', (acceptExec, _reject, info) => {
        commands.push(info.command)
        const stream = acceptExec()
        stream.resume()
        stream.on('end', () => {
          stream.exit(0)
          stream.end()
        })
      })
    })
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()))
  const fingerprint = createHash('sha256')
    .update(only(utils.parseKey(hostKey.public)).getPublicSSH())
    .digest('base64')
    .replace(/=+$/, '')
  return {
    port: (server.address() as { readonly port: number }).port,
    env: {
      SHOP_FILES_HOST: '127.0.0.1',
      SHOP_FILES_USER: username,
      SHOP_FILES_KEY: clientKey.private,
      SHOP_FILES_FINGERPRINT: `SHA256:${fingerprint}`,
    },
    commands,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  }
}
