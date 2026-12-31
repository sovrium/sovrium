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
import { generateSync } from 'otplib'
import { captureCliCommand, startCliWithConfigFile } from '@/specs/fixtures/cli'
import { expect, test } from '@/specs/fixtures/hermetic'
import { templateConfig } from '@/specs/fixtures/templates'
import { projectNotes, projectTemplateNotes } from '@/specs/helpers/project-notes'
import type { MailpitEmail, MailpitHelper } from '@/specs/fixtures/email'
import type { CliServerResult } from '@/specs/fixtures/types'
import type { APIRequestContext, Locator, Page } from '@playwright/test'

/**
 * The Larkspur Labs demo, shared by the specs of the projects template (one spec file per area,
 * `specs/templates/projects/*.spec.ts` beside `projects.spec.ts`, which keeps its own copy of
 * these helpers).
 *
 * Every spec boots the template's own `app.yaml`, seeds it from its own
 * `seed/` with `--today` set to the day the spec runs (the tasks are due and
 * the meetings held relative to it) into a private data directory, and signs
 * in with the two seeded accounts.
 */

export const CONFIG_PATH = templateConfig('projects')

const isoDay = (date: Date): string =>
  [date.getFullYear(), date.getMonth() + 1, date.getDate()]
    .map((part) => String(part).padStart(2, '0'))
    .join('-')

/** The seed's "today"; the tasks are due and the meetings held relative to it. */
const SEED_DAY = isoDay(new Date())

export const SEED_PASSWORD = 'Larkspur-Demo-Password-2026'
export const AMA = 'ama.owusu@larkspur.example'
export const LEO = 'leo.marchetti@larkspur.example'
/** A freelance illustrator the team works with: a guest, who must sign in in two steps. */
export const NOOR = 'noor.haddad@studio-haddad.example'

interface BootedApp {
  readonly server: CliServerResult
  readonly url: string
  readonly dataDir: string
}

/** The server environment of a booted copy: its own data, Ama as the first admin. */
const serverEnv = (dataDir: string): Record<string, string> => ({
  SOVRIUM_DATA_DIR: dataDir,
  DATABASE_URL: `file:${join(dataDir, 'database.db')}`,
  AUTH_SECRET: 'projects-spec-auth-secret-0123',
  AUTH_ADMIN_EMAIL: AMA,
  AUTH_ADMIN_PASSWORD: SEED_PASSWORD,
  AUTH_ADMIN_NAME: 'Ama Owusu',
  SOVRIUM_SEED_PASSWORD: SEED_PASSWORD,
})

async function bootSeededTemplate(extraEnv: Record<string, string>): Promise<BootedApp> {
  const dataDir = await mkdtemp(join(tmpdir(), 'sovrium-template-projects-parity-'))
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

/** Noor's backup codes, per boot, once her second step has been turned on there. */
const noorBackupCodes = new Map<string, string[]>()

/**
 * A fresh API client signed in as Noor, the guest, past her second step. The
 * first call on a boot turns two-step sign-in on with her password and a code
 * from her authenticator, as she must before anything opens for her, and keeps
 * her backup codes; a later call on the same boot signs in with one of them.
 * Turning it off is refused to a guest, so it stays on for the boot. The
 * caller disposes of the client.
 */
export async function signInNoor(url: string): Promise<APIRequestContext> {
  const noor = await request.newContext({ baseURL: url })
  const signedIn = await noor.post('/api/auth/sign-in/email', {
    data: { email: NOOR, password: SEED_PASSWORD },
  })
  expect(signedIn.status()).toBe(200)
  const { twoFactorRedirect } = (await signedIn.json()) as { twoFactorRedirect?: boolean }
  if (twoFactorRedirect === true) {
    const code = noorBackupCodes.get(url)?.shift()
    expect(code).toBeDefined()
    const verified = await noor.post('/api/auth/two-factor/verify-backup-code', {
      data: { code },
    })
    expect(verified.status()).toBe(200)
    return noor
  }
  const enabled = await noor.post('/api/auth/two-factor/enable', {
    data: { password: SEED_PASSWORD },
  })
  expect(enabled.status()).toBe(200)
  const { totpURI, backupCodes } = (await enabled.json()) as {
    totpURI: string
    backupCodes: string[]
  }
  noorBackupCodes.set(url, [...backupCodes])
  const secret = new URL(totpURI).searchParams.get('secret') ?? ''
  expect(secret).not.toBe('')
  const verified = await noor.post('/api/auth/two-factor/verify-totp', {
    data: { code: generateSync({ secret }) },
  })
  expect(verified.status()).toBe(200)
  return noor
}

/** Put a signed-in API client's session in the page's cookie jar. */
export async function useSession(page: Page, api: APIRequestContext): Promise<void> {
  await page.context().clearCookies()
  await page.context().addCookies((await api.storageState()).cookies)
}

/**
 * Every address inside the app that the page offers as a link, without its
 * hash: the hrefs starting with one slash, deduplicated.
 */
export async function internalLinks(page: Page): Promise<readonly string[]> {
  const hrefs = await page
    .locator('a[href^="/"]:not([href^="//"])')
    .evaluateAll((links) => links.map((link) => link.getAttribute('href') ?? ''))
  return [...new Set(hrefs.map((href) => href.split('#')[0] ?? '').filter((h) => h !== ''))]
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

/** The automations the app declares, as the Workflows page reads them. */
export async function workflows(
  url: string
): Promise<readonly { name: string; trigger: string; state: string }[]> {
  const response = await (await apiAs(url, AMA)).get('/api/admin/automations')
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

/** The sidebar's page tree. */
export const workspaceNav = (page: Page): Locator =>
  page.getByRole('navigation', { name: 'Workspace' })

/** The first data grid of the page. */
export const dataGrid = (page: Page): Locator =>
  page.locator('[data-component-type="data-table"]').first()

/** Open the project `name` in its drawer, from the Projects table. */
export async function openProject(page: Page, url: string, name: string): Promise<Locator> {
  await page.goto(`${url}/projects`)
  await recordRows(dataGrid(page))
    .locator('td[data-field="name"]')
    .filter({ hasText: name })
    .first()
    .click()
  const drawer = page.getByRole('dialog', { name })
  await expect(drawer).toBeVisible()
  return drawer
}

/** Scaffold the template into a fresh directory, with or without its demo. */
export async function scaffoldTemplate(options: { readonly demo: boolean }): Promise<{
  readonly dir: string
  readonly configPath: string
  readonly dataDir: string
  readonly cleanup: () => Promise<void>
}> {
  const parent = await mkdtemp(join(tmpdir(), 'sovrium-projects-scaffold-'))
  const dir = join(parent, 'app')
  const args = ['--template', 'projects', ...(options.demo ? [] : ['--no-demo']), dir]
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

/** The fields a table declares, as the table API describes them: name and type. */
export async function tableFields(
  url: string,
  table: string
): Promise<readonly { name: string; type: string }[]> {
  const response = await (await apiAs(url, AMA)).get(`/api/tables/${table}`)
  expect(response.status()).toBe(200)
  const body = (await response.json()) as {
    fields?: readonly { name: string; type: string }[]
    table?: { fields?: readonly { name: string; type: string }[] }
  }
  return body.fields ?? body.table?.fields ?? []
}

/** One request a receiver got: its path and its parsed JSON body (or raw text). */
interface ReceivedRequest {
  readonly path: string
  readonly body: unknown
}

/**
 * A local HTTP receiver standing in for an outside service (a chat webhook, an
 * integration): it answers 200 and keeps every request it gets.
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
      received.push({ path: req.url ?? '/', body })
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
