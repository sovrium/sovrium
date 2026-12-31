/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { request } from '@playwright/test'
import { captureCliCommand, startCliWithConfigFile } from '@/specs/fixtures/cli'
import { expect, test } from '@/specs/fixtures/hermetic'
import { templateConfig } from '@/specs/fixtures/templates'
import { projectNotes, projectTemplateNotes } from '@/specs/helpers/project-notes'
import type { MailpitEmail, MailpitHelper } from '@/specs/fixtures/email'
import type { CliServerResult } from '@/specs/fixtures/types'
import type { APIRequestContext, Locator, Page } from '@playwright/test'

/**
 * The Alder & Pine Supply demo, shared by the specs of the order-management template (one spec
 * file per area, `specs/templates/order-management/*.spec.ts` beside `order-management.spec.ts`,
 * which keeps its own copy of these helpers).
 *
 * Every spec boots the template's own `app.yaml`, seeds it from its own
 * `seed/` with `--today` set to the day the spec runs (the orders are placed
 * relative to it) into a private data directory, and signs in with the three
 * seeded accounts.
 */

export const CONFIG_PATH = templateConfig('order-management')

const isoDay = (date: Date): string =>
  [date.getFullYear(), date.getMonth() + 1, date.getDate()]
    .map((part) => String(part).padStart(2, '0'))
    .join('-')

/** The seed's "today"; the orders are placed relative to it. */
const SEED_DAY = isoDay(new Date())

export const SEED_PASSWORD = 'Alder-Pine-Demo-Password-2026'
export const ROSA = 'rosa.lindqvist@alderpine.example'
export const THEO = 'theo.marchand@alderpine.example'
export const NINA = 'nina.okafor@alderpine.example'
/** The finance lead: changes the settings and decides any refund, without being an admin. */
export const MIA = 'mia.kovac@alderpine.example'
/** A trade customer's contact, who signs in to the portal. */
export const JO = 'jo.whitfield@fjordhotels.example'
/** The account the scheduled and webhook workflows act as. */
export const AUTOMATION_ACCOUNT = 'automation@alderpine.example'

/** The four tables of the template, with the number of records the seed writes. */
export const SEEDED_TABLES = [
  ['customers', 6],
  ['orders', 7],
  ['refunds', 3],
  ['settings', 1],
] as const

interface BootedApp {
  readonly server: CliServerResult
  readonly url: string
  readonly dataDir: string
}

/** The server environment of a booted copy: its own data, Rosa as the first admin. */
export const serverEnv = (dataDir: string): Record<string, string> => ({
  SOVRIUM_DATA_DIR: dataDir,
  DATABASE_URL: `file:${join(dataDir, 'database.db')}`,
  AUTH_SECRET: 'order-management-spec-auth-secret-0123',
  AUTH_ADMIN_EMAIL: ROSA,
  AUTH_ADMIN_PASSWORD: SEED_PASSWORD,
  AUTH_ADMIN_NAME: 'Rosa Lindqvist',
  SOVRIUM_SEED_PASSWORD: SEED_PASSWORD,
})

async function bootSeededTemplate(extraEnv: Record<string, string>): Promise<BootedApp> {
  const dataDir = await mkdtemp(join(tmpdir(), 'sovrium-template-order-management-parity-'))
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
 * One signed-in API client per server and account, reused: a fresh sign-in per
 * call trips the sign-in rate limit.
 */
const sessions = new Map<string, Promise<APIRequestContext>>()

/** A standalone API client signed in as `email`, cached for the server's life. */
export function apiAs(url: string, email: string): Promise<APIRequestContext> {
  const key = `${url} ${email}`
  const known = sessions.get(key)
  if (known !== undefined) return known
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

async function closeSessions(url: string): Promise<void> {
  for (const [key, api] of sessions) {
    if (!key.startsWith(`${url} `)) continue
    sessions.delete(key)
    await (await api).dispose()
  }
}

/** A booted copy and what to remove once its `describe` is done. */
interface OwnedApp extends BootedApp {
  readonly removeFiles: () => Promise<void>
}

/** Boot one copy per `describe` with `boot`, and stop and remove it afterwards. */
function useBootedCopy(boot: () => Promise<OwnedApp>): {
  readonly url: () => string
  readonly dataDir: () => string
} {
  const booted: { app: OwnedApp | undefined } = { app: undefined }

  test.beforeAll(async () => {
    test.setTimeout(240_000)
    booted.app = await boot()
  })

  test.afterAll(async () => {
    if (booted.app === undefined) return
    await closeSessions(booted.app.url)
    await booted.app.server.cleanup()
    await booted.app.removeFiles()
  })

  const current = (): OwnedApp => {
    if (booted.app === undefined) throw new Error('the template did not boot')
    return booted.app
  }
  return { url: () => current().url, dataDir: () => current().dataDir }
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
  return useBootedCopy(() =>
    bootCopy({ env: typeof extraEnv === 'function' ? extraEnv() : extraEnv })
  )
}

/** One text replaced in a file of a scaffolded copy, `file` relative to its root. */
interface TemplateEdit {
  readonly file: string
  readonly from: string | RegExp
  readonly to: string
}

/**
 * Boot one seeded copy of the template scaffolded with its demo, after a few
 * edits only a test makes: an address or a port that only exists while the
 * test runs (an identity provider, an SSH server, a database). An edit whose
 * text the copy does not hold fails the boot, naming it, so a criterion never
 * runs against a copy it did not change.
 */
export function useEditedTemplate(
  prepare: () => Promise<{
    readonly edits: readonly TemplateEdit[]
    readonly env?: Record<string, string>
  }>
): { readonly url: () => string; readonly dataDir: () => string } {
  return useBootedCopy(async () => bootCopy(await prepare()))
}

/**
 * Boot one seeded copy: the template itself when there is no edit, else a
 * scaffolded copy carrying the edits (see `useEditedTemplate`).
 */
async function bootCopy(prepared: {
  readonly edits?: readonly TemplateEdit[]
  readonly env?: Record<string, string>
}): Promise<OwnedApp> {
  const { edits = [], env: extraEnv = {} } = prepared
  if (edits.length === 0) {
    const app = await bootSeededTemplate(extraEnv)
    return { ...app, removeFiles: () => rm(app.dataDir, { recursive: true, force: true }) }
  }
  const scaffold = await scaffoldTemplate({ demo: true })
  for (const edit of edits) {
    const path = join(scaffold.dir, edit.file)
    const text = await readFile(path, 'utf8')
    const found = typeof edit.from === 'string' ? text.includes(edit.from) : edit.from.test(text)
    if (!found) throw new Error(`${edit.file} holds no ${String(edit.from)}`)
    await writeFile(path, text.replace(edit.from, edit.to))
  }
  await mkdir(scaffold.dataDir, { recursive: true })
  const env = { ...serverEnv(scaffold.dataDir), ...extraEnv }
  const seeded = await captureCliCommand('seed', [scaffold.configPath, '--today', SEED_DAY], {
    env,
    timeout: 90_000,
  })
  if (seeded.exitCode !== 0) {
    throw new Error(`sovrium seed exited ${seeded.exitCode}:\n${seeded.stderr}\n${seeded.stdout}`)
  }
  const server = await startCliWithConfigFile(scaffold.configPath, {
    port: 0,
    dataDir: scaffold.dataDir,
    env,
  })
  return { server, url: server.url, dataDir: scaffold.dataDir, removeFiles: scaffold.cleanup }
}

/**
 * Boot one seeded copy for a single regression step, run `run` against it,
 * then stop it and remove its files, whatever `run` did: how a regression
 * reaches a criterion whose own describe boots another environment (the AI
 * mock, an outside database, an identity provider, no outside service).
 * Without edits it boots the template with `env`; with edits, a scaffolded
 * copy carrying them, as `useEditedTemplate` does.
 */
export async function withBootedCopy(
  prepare: () => Promise<{
    readonly edits?: readonly TemplateEdit[]
    readonly env?: Record<string, string>
  }>,
  run: (copy: { readonly url: string; readonly dataDir: string }) => Promise<void>
): Promise<void> {
  const copy = await bootCopy(await prepare())
  try {
    await run({ url: copy.url, dataDir: copy.dataDir })
  } finally {
    await closeSessions(copy.url)
    await copy.server.cleanup()
    await copy.removeFiles()
  }
}

/**
 * Run one workflow from the shell, `sovrium automations test`, on the data of
 * a booted copy: how a scheduled workflow is started in a spec. It acts as the
 * run its trigger would start (the workflow's `runAs` account included) and
 * answers the id of the run it recorded.
 */
export async function runFromShell(
  dataDir: string,
  automation: string,
  input: Record<string, unknown> = { trigger: {} }
): Promise<string> {
  const file = join(dataDir, `${automation}-input.json`)
  await writeFile(file, JSON.stringify(input))
  const result = await captureCliCommand(
    'automations',
    ['test', automation, CONFIG_PATH, '--input', file],
    { env: serverEnv(dataDir), timeout: 90_000 }
  )
  const id = /Test run (\S+?):/.exec(result.stdout)?.[1]
  if (id === undefined) {
    throw new Error(
      `automations test ${automation} printed no run:\n${result.stderr}\n${result.stdout}`
    )
  }
  return id
}

/** A run as the console reads it (its steps, their outputs, who it acted as), as text. */
export async function runRead(url: string, runId: string): Promise<string> {
  const response = await (await apiAs(url, ROSA)).get(`/api/admin/automations/runs/${runId}`)
  expect(response.status()).toBe(200)
  return JSON.stringify(await response.json())
}

/** The latest run of `automation`, once it has ended, as the console reads it. */
export async function latestRun(url: string, automation: string): Promise<string> {
  const rosa = await apiAs(url, ROSA)
  const ended = async (): Promise<{ id: string } | undefined> => {
    const response = await rosa.get(`/api/automations/${automation}/runs`)
    if (!response.ok()) return undefined
    // The list is answered as an array of runs, newest first (or wrapped as `{ runs }`)
    const body = (await response.json()) as
      | readonly { id: string; status: string }[]
      | { runs?: readonly { id: string; status: string }[] }
    const list = Array.isArray(body)
      ? body
      : ((body as { runs?: readonly { id: string; status: string }[] }).runs ?? [])
    return list.find((run) => !/running|queued|pending/.test(run.status))
  }
  await expect.poll(async () => (await ended()) !== undefined, { timeout: 30_000 }).toBe(true)
  const run = await ended()
  if (run === undefined) throw new Error(`no ended run of ${automation}`)
  return runRead(url, run.id)
}

/**
 * Open a session for `email` in the page's cookie jar, copied from the cached
 * API session so a test opens no new sign-in.
 */
export async function signIn(page: Page, url: string, email: string): Promise<void> {
  await page.context().clearCookies()
  const api = await apiAs(url, email)
  const { cookies } = await api.storageState()
  await page.context().addCookies(cookies)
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

/** The id of a relationship value, whether the API answers it as an id or as an object. */
export const linkedId = (value: unknown): string =>
  String(typeof value === 'object' && value !== null ? (value as { id: unknown }).id : value)

/**
 * File a refund request as `email`, what the order drawer's related form sends,
 * and return its id. The refund-approval workflow starts on it.
 */
export async function fileRefund(
  url: string,
  email: string,
  refund: { readonly order: string; readonly amount: number; readonly reason: string }
): Promise<string | number> {
  const api = await apiAs(url, email)
  const order = await recordBy(api, 'orders', ['reference', refund.order])
  const created = await api.post('/api/tables/refunds/records', {
    data: { fields: { for_order: order.id, amount: refund.amount, reason: refund.reason } },
  })
  expect(created.status(), await created.text()).toBe(201)
  return ((await created.json()) as { id: string | number }).id
}

interface PendingApproval {
  readonly approvalId: string
  readonly runId: string
  readonly message: string
}

/** The approval steps waiting on `email`, as the Approvals page reads them. */
export async function pendingFor(url: string, email: string): Promise<readonly PendingApproval[]> {
  const api = await apiAs(url, email)
  const response = await api.get('/api/automations/approvals?status=pending')
  expect(response.status()).toBe(200)
  return ((await response.json()) as { approvals: readonly PendingApproval[] }).approvals
}

/** Wait for the approval whose message names `reason` to wait on `email`. */
export async function approvalFor(
  url: string,
  email: string,
  reason: string
): Promise<PendingApproval> {
  await expect
    .poll(async () => (await pendingFor(url, email)).some((a) => a.message.includes(reason)), {
      timeout: 30_000,
    })
    .toBe(true)
  const found = (await pendingFor(url, email)).find((a) => a.message.includes(reason))
  if (found === undefined) throw new Error(`no approval names ${reason}`)
  return found
}

/**
 * Put the seed back after a refund was filed: reject what still waits, delete
 * the request, and set the order's status back to what it was.
 */
export async function withdrawRefund(
  url: string,
  refund: { readonly id: string | number; readonly reason: string; readonly order: string },
  orderStatus: string
): Promise<void> {
  const rosa = await apiAs(url, ROSA)
  for (const approval of await pendingFor(url, ROSA)) {
    if (!approval.message.includes(refund.reason)) continue
    await rosa.post(
      `/api/automations/runs/${approval.runId}/approvals/${approval.approvalId}/reject`
    )
  }
  await rosa.delete(`/api/tables/refunds/records/${refund.id}`)
  const order = await recordBy(rosa, 'orders', ['reference', refund.order])
  await rosa.patch(`/api/tables/orders/records/${order.id}`, {
    data: { fields: { status: orderStatus } },
  })
}

/** The automations the app declares, as the Workflows page reads them. */
export async function workflows(
  url: string
): Promise<readonly { name: string; trigger: string; state: string }[]> {
  const response = await (await apiAs(url, ROSA)).get('/api/admin/automations')
  expect(response.status()).toBe(200)
  return (
    (await response.json()) as {
      items: readonly { name: string; trigger: string; state: string }[]
    }
  ).items
}

/** The status `path` answers to `email`, or to nobody signed in. */
export async function pageStatus(url: string, path: string, email?: string): Promise<number> {
  if (email === undefined) return (await fetch(`${url}${path}`, { redirect: 'manual' })).status
  return (await (await apiAs(url, email)).get(path, { maxRedirects: 0 })).status()
}

/** The table's record rows, without the trailing "+ New row" a writable table adds. */
export const recordRows = (grid: Locator): Locator =>
  grid.locator('table tbody tr:not([data-add-row]):has(td[data-field])')

/** The first data grid of the page. */
export const dataGrid = (page: Page): Locator =>
  page.locator('[data-component-type="data-table"]').first()

export const kpiCard = (page: Page, label: string): Locator =>
  page.locator('[data-component-type="kpi"]').filter({ hasText: label })

/** Open the order `reference` in its drawer, from the Orders grid. */
export async function openOrder(page: Page, url: string, reference: string): Promise<Locator> {
  await page.goto(`${url}/orders`)
  await recordRows(dataGrid(page))
    .locator('td[data-field="reference"]')
    .filter({ hasText: reference })
    .first()
    .click()
  const drawer = page.getByRole('dialog', { name: reference })
  await expect(drawer).toBeVisible()
  return drawer
}

/**
 * Open the "Order actions" menu of `reference` on the orders grid (the team's
 * grid only: a viewer's has no such column), and answer the menu.
 */
export async function orderActions(page: Page, url: string, reference: string): Promise<Locator> {
  await page.goto(`${url}/orders`)
  await page.getByRole('button', { name: `Order actions for ${reference}` }).click()
  const menu = page.getByRole('menu')
  await expect(menu).toBeVisible()
  return menu
}

/** Scaffold the template into a fresh directory, with or without its demo. */
export async function scaffoldTemplate(options: { readonly demo: boolean }): Promise<{
  readonly dir: string
  readonly configPath: string
  readonly dataDir: string
  readonly cleanup: () => Promise<void>
}> {
  const parent = await mkdtemp(join(tmpdir(), 'sovrium-order-management-scaffold-'))
  const dir = join(parent, 'app')
  const args = ['--template', 'order-management', ...(options.demo ? [] : ['--no-demo']), dir]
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

/**
 * The first email sent to `address` since `since`, read from the shared Mailpit.
 * The seeded addresses are not namespaced by the helper's test id, so this
 * searches Mailpit by recipient and keeps what arrived after the criterion began.
 */
export async function emailTo(
  mailpit: MailpitHelper,
  address: string,
  since: number,
  timeout = 20_000
): Promise<MailpitEmail> {
  const fresh = async (): Promise<MailpitEmail | undefined> =>
    (await mailpit.searchMessages(`to:${address}`)).find(
      (email) => Date.parse(email.Created) >= since - 1000
    )
  await expect.poll(async () => (await fresh()) !== undefined, { timeout }).toBe(true)
  const found = await fresh()
  if (found === undefined) throw new Error(`no email to ${address}`)
  return mailpit.getEmailById(found.ID)
}

/**
 * Accept the invitation the shared Mailpit holds for `address` since `since`:
 * the token from its link, then the password, as the invitation page sends
 * them. The invitee then signs in with the seed password.
 */
export async function acceptInvitation(
  mailpit: MailpitHelper,
  url: string,
  address: string,
  since: number
): Promise<void> {
  const invitation = await emailTo(mailpit, address, since)
  const token = /[?&](?:token|invitation)=([^&"'\s<]+)/.exec(
    `${invitation.HTML ?? ''} ${invitation.Text ?? ''}`
  )?.[1]
  expect(token, 'the invitation carries a token').toBeDefined()
  const accepted = await fetch(`${url}/api/auth/admin/accept-invitation`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin: url },
    body: JSON.stringify({ token: decodeURIComponent(token ?? ''), password: SEED_PASSWORD }),
  })
  expect(accepted.status, await accepted.text()).toBeLessThan(300)
}
