/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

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
import type { APIRequestContext, Cookie, Locator, Page } from '@playwright/test'

/**
 * The Kestrel & Finch demo, shared by the specs of the website template (one spec file per area,
 * `specs/templates/website/*.spec.ts` beside `website.spec.ts`, which keeps its own copy of these
 * helpers).
 *
 * Every spec boots the template's own `app.yaml`, seeds it from its own
 * `seed/` with `--today 2026-11-09` into a private data
 * directory, and signs in with the two seeded accounts.
 */

export const CONFIG_PATH = templateConfig('website')

/** The seed's "today": every post date in `seed/` is counted from it. */
export const SEED_DAY = '2026-11-09'

export const SEED_PASSWORD = 'Kestrel-Finch-Demo-Password-2026'
export const MINA = 'mina.sato@kestrel-finch.example'
export const JONAH = 'jonah.reyes@kestrel-finch.example'

/** The five tables of the template, with the number of records the seed writes. */
export const SEEDED_TABLES = [
  ['posts', 6],
  ['case_studies', 6],
  ['team', 5],
  ['messages', 5],
] as const

/** The four posts a visitor reads, newest first. */
export const PUBLISHED = [
  'Shipping a calmer onboarding',
  'User research in one week, without cutting corners',
  'A handover developers can actually use',
  'Empty states are onboarding',
] as const

export interface BootedApp {
  readonly server: CliServerResult
  readonly url: string
  readonly dataDir: string
}

/** The server environment of a booted copy: its own data, Mina as the first admin. */
export const serverEnv = (dataDir: string): Record<string, string> => ({
  SOVRIUM_DATA_DIR: dataDir,
  DATABASE_URL: `file:${join(dataDir, 'database.db')}`,
  AUTH_SECRET: 'website-template-spec-auth-secret-0012',
  AUTH_ADMIN_EMAIL: MINA,
  AUTH_ADMIN_PASSWORD: SEED_PASSWORD,
  AUTH_ADMIN_NAME: 'Mina Sato',
  SOVRIUM_SEED_PASSWORD: SEED_PASSWORD,
})

/** Seed a private copy of the template's database, then boot the template on it. */
async function bootSeededTemplate(extraEnv: Record<string, string>): Promise<BootedApp> {
  const dataDir = await mkdtemp(join(tmpdir(), 'sovrium-template-website-parity-'))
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

/**
 * The session cookies of each account on each booted copy, signed in once. The
 * engine allows 20 sign-ins a minute from one address, which a regression signing
 * in at every step would pass on a quiet machine; a criterion that is not about
 * signing in reuses the session instead of opening a new one.
 */
const sessions = new Map<string, readonly Cookie[]>()

/** The cookies a sign-in left that carry the session. */
const sessionCookiesOf = (cookies: readonly Cookie[]): readonly Cookie[] =>
  cookies.filter((cookie) => cookie.name.includes('session'))

/**
 * Whether kept cookies still open `email`'s session: a criterion may have ended
 * it (two-step sign-in turned on or off, a session revoked). Reading the session
 * is no sign-in, so it spends none of the budget.
 */
async function stillSignedIn(
  url: string,
  email: string,
  cookies: readonly Cookie[]
): Promise<boolean> {
  const api = await request.newContext({
    baseURL: url,
    storageState: { cookies: [...cookies], origins: [] },
  })
  try {
    const response = await api.get('/api/auth/get-session')
    if (!response.ok()) return false
    const body = (await response.json().catch(() => null)) as {
      user?: { email?: string }
    } | null
    return body?.user?.email === email
  } finally {
    await api.dispose()
  }
}

/** Sign `email` in once through the API, and keep its session cookies while they hold. */
async function sessionOf(url: string, email: string): Promise<readonly Cookie[]> {
  const key = `${url} ${email}`
  const cached = sessions.get(key)
  if (cached !== undefined && (await stillSignedIn(url, email, cached))) return cached
  const api = await request.newContext({ baseURL: url })
  try {
    const response = await api.post('/api/auth/sign-in/email', {
      data: { email, password: SEED_PASSWORD },
    })
    if (!response.ok()) {
      throw new Error(`sign-in as ${email} answered ${response.status()}: ${await response.text()}`)
    }
    const cookies = sessionCookiesOf((await api.storageState()).cookies)
    sessions.set(key, cookies)
    return cookies
  } finally {
    await api.dispose()
  }
}

/** Open a session for `email` in the page's cookie jar, signed in once per copy. */
export async function signIn(page: Page, url: string, email: string): Promise<void> {
  await page.context().addCookies([...(await sessionOf(url, email))])
}

/** A standalone API client signed in as `email`, on the session opened once per copy. */
export async function apiAs(url: string, email: string): Promise<APIRequestContext> {
  return request.newContext({
    baseURL: url,
    storageState: { cookies: [...(await sessionOf(url, email))], origins: [] },
  })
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
  const parent = await mkdtemp(join(tmpdir(), 'sovrium-website-scaffold-'))
  const dir = join(parent, 'app')
  const args = ['--template', 'website', ...(options.demo ? [] : ['--no-demo']), dir]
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

/** One request a receiver got: its path, its headers and its parsed JSON body (or raw text). */
export interface ReceivedRequest {
  readonly path: string
  readonly headers: Readonly<Record<string, string | string[] | undefined>>
  readonly body: unknown
}

/**
 * A local HTTP receiver standing in for an outside service (a CRM, a site
 * webhook): it answers 200 and keeps every request it gets.
 */
export async function startReceiver(): Promise<{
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
      received.push({ path: req.url ?? '/', headers: req.headers, body })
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

/** The cards a gallery has drawn, once its island has loaded the table. */
export const galleryCards = (gallery: Locator): Locator => gallery.locator('[data-slot="card"]')

/**
 * The whole text of every card of the gallery a page lists, page by page
 * through its numbered pager: for a list whose cards carry more than a title.
 */
export async function galleryCardTexts(page: Page): Promise<string[]> {
  const gallery = page.locator('main [data-component-type="gallery"]').first()
  await expect(galleryCards(gallery).locator('h2').first()).toBeVisible()
  const pager = page.getByRole('navigation', { name: /pagination/i })
  const pages =
    (await pager.count()) === 0 ? 1 : await pager.getByRole('button', { name: /^\d+$/ }).count()
  const texts: string[] = []
  for (let n = 1; n <= pages; n += 1) {
    if (n > 1) {
      await pager.getByRole('button', { name: String(n), exact: true }).click()
      await expect(pager.locator('[aria-current="page"]')).toHaveText(String(n))
      await expect(galleryCards(gallery).locator('h2').first()).toBeVisible()
    }
    texts.push(...(await galleryCards(gallery).allInnerTexts()))
  }
  return texts
}

/**
 * The titles of every card the blog lists, page by page through its numbered
 * pager (six posts a page), in the order a visitor reads them.
 */
export async function blogCardTitles(page: Page): Promise<string[]> {
  const gallery = page.locator('[data-component-type="gallery"]').first()
  // The island draws skeleton cards first: wait for the titles of the loaded ones
  await expect(galleryCards(gallery).locator('h2').first()).toBeVisible()
  const pager = page.getByRole('navigation', { name: /pagination/i })
  const pages =
    (await pager.count()) === 0 ? 1 : await pager.getByRole('button', { name: /^\d+$/ }).count()
  const titles: string[] = []
  for (let n = 1; n <= pages; n += 1) {
    if (n > 1) {
      await pager.getByRole('button', { name: String(n), exact: true }).click()
      await expect(pager.locator('[aria-current="page"]')).toHaveText(String(n))
      await expect(galleryCards(gallery).locator('h2').first()).toBeVisible()
    }
    titles.push(...(await galleryCards(gallery).locator('h2').allInnerTexts()).map((t) => t.trim()))
  }
  return titles
}

/** Send the contact form through its API, as the page does, with no session. */
export const sendContact = (
  url: string,
  fields: { readonly name: string; readonly email: string; readonly message: string }
): Promise<Response> =>
  fetch(`${url}/api/forms/contact/submissions`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(fields),
  })

/** Delete every message sent from `email` (a criterion puts the seed back). */
export async function removeMessages(
  api: APIRequestContext,
  base: string,
  email: string
): Promise<void> {
  for (const row of (await listRecords(api, base, 'messages')).filter(
    (r) => r.fields['email'] === email
  )) {
    await api.delete(`${base}/api/tables/messages/records/${row.id}`)
  }
}

/** A visitor, in a browser of her own, writes in through the contact page, a PDF brief attached or not. */
export async function writeInOnTheContactPage(
  visitor: Page,
  url: string,
  fields: { readonly name: string; readonly email: string; readonly message: string },
  brief?: { readonly name: string; readonly content: string }
): Promise<void> {
  await visitor.goto(`${url}/contact`)
  await expect(visitor.getByRole('heading', { level: 1, name: 'Talk to the studio' })).toBeVisible()
  // The form the page places, under its own heading; a required label carries its asterisk
  const form = visitor
    .locator('form')
    .filter({ has: visitor.getByRole('button', { name: 'Send message' }) })
  await expect(visitor.getByText('Tell us about your project').first()).toBeVisible()
  await form.getByLabel('Name', { exact: false }).first().fill(fields.name)
  await form.getByLabel('Email', { exact: false }).first().fill(fields.email)
  await form.getByLabel('What are you working on?', { exact: false }).first().fill(fields.message)
  if (brief !== undefined) {
    // The Brief question takes a PDF through its file picker
    await form.locator('input[type="file"]').setInputFiles({
      name: brief.name,
      mimeType: 'application/pdf',
      buffer: Buffer.from(brief.content),
    })
    await expect(visitor.getByText(brief.name).first()).toBeVisible()
  }
  await form.getByRole('button', { name: 'Send message' }).click()
  await expect(visitor.getByText('Message sent').first()).toBeVisible()
}

/** A file an attachment field keeps. */
export interface StoredFile {
  readonly name: string
  readonly url: string
  readonly mimeType: string
}

/** A message's brief: the stored file of its `brief` attachment field, or undefined. */
export function briefOf(message: RecordRow | undefined): StoredFile | undefined {
  const brief = message?.fields['brief'] as StoredFile | readonly StoredFile[] | null | undefined
  if (brief === undefined || brief === null) return undefined
  return 'url' in brief ? brief : brief[0]
}
