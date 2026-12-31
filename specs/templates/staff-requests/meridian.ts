/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { mkdtemp, readFile, rm } from 'node:fs/promises'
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
 * The Meridian Desk demo, shared by the specs of the Microsoft Forms-alternative template (one
 * spec file per area, `specs/templates/staff-requests/*.spec.ts` beside `staff-requests.spec.ts`,
 * which keeps its own copy of these helpers).
 *
 * Every spec boots the template's own `app.yaml`, seeds it from its own
 * `seed/` with `--today` set to the day the spec runs into a private data
 * directory, and signs in with the two seeded accounts. The seed day is the
 * real day because the Summary's "decided in 30 days" figure is read against
 * the server's own clock, so no criterion asserts a literal date.
 */

export const CONFIG_PATH = templateConfig('staff-requests')

export const isoDay = (date: Date): string =>
  [date.getFullYear(), date.getMonth() + 1, date.getDate()]
    .map((part) => String(part).padStart(2, '0'))
    .join('-')

/** The seed's "today": every relative date in `seed/` is counted from it. */
export const SEED_DAY = isoDay(new Date())

export const SEED_PASSWORD = 'Meridian-Desk-Demo-Password-2026'
export const INES = 'ines.moreau@meridian.example'
export const HUGO = 'hugo.brandt@meridian.example'
export const KOFI = 'kofi.mensah@meridian.example'

export const TIME_OFF_FORM = '/forms/time-off'
export const EQUIPMENT_FORM = '/forms/equipment'
export const ONBOARDING_FORM = '/forms/onboarding-check'

export interface BootedApp {
  readonly server: CliServerResult
  readonly url: string
  readonly dataDir: string
}

/** The server environment of a booted copy: its own data, Ines as the first admin. */
export const serverEnv = (dataDir: string): Record<string, string> => ({
  SOVRIUM_DATA_DIR: dataDir,
  DATABASE_URL: `file:${join(dataDir, 'database.db')}`,
  AUTH_SECRET: 'meridian-template-spec-auth-secret-0123456',
  AUTH_ADMIN_EMAIL: INES,
  AUTH_ADMIN_PASSWORD: SEED_PASSWORD,
  AUTH_ADMIN_NAME: 'Ines Moreau',
  SOVRIUM_SEED_PASSWORD: SEED_PASSWORD,
})

/** Seed a private copy of the template's database, then boot the template on it. */
async function bootSeededTemplate(extraEnv: Record<string, string>): Promise<BootedApp> {
  const dataDir = await mkdtemp(join(tmpdir(), 'sovrium-template-staff-requests-parity-'))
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

/** The longest `Retry-After` a sign-in waits out, in seconds, before it counts as a refusal. */
const SIGN_IN_MAX_WAIT_SECONDS = 60

/** How many times a sign-in the limiter refused is tried again. */
const SIGN_IN_RETRIES = 3

/**
 * Sign `email` in through `client`, waiting out the sign-in limiter. A spec file
 * signs the seeded accounts in before every test and again inside many criteria,
 * all from one address, so a whole-file run (the @spec tests, then the long
 * regression on the same app) can reach the per-address sign-in budget: a 429 is
 * waited out for its `Retry-After` (at most a minute, three times), never ignored.
 * Any other refusal, a wrong password included, throws at once, and so does a 429
 * asking for a longer wait or one that outlasts the retries.
 */
async function signInThrough(
  client: APIRequestContext,
  path: string,
  email: string
): Promise<void> {
  for (let attempt = 0; ; attempt++) {
    const response = await client.post(path, { data: { email, password: SEED_PASSWORD } })
    if (response.ok()) return
    const wait = Number(response.headers()['retry-after'] ?? '')
    const waitable =
      response.status() === 429 &&
      attempt < SIGN_IN_RETRIES &&
      Number.isFinite(wait) &&
      wait >= 0 &&
      wait <= SIGN_IN_MAX_WAIT_SECONDS
    if (!waitable) {
      throw new Error(`sign-in as ${email} answered ${response.status()}: ${await response.text()}`)
    }
    await new Promise((resolve) => setTimeout(resolve, (wait + 1) * 1000))
  }
}

/** Open a session for `email` in the page's cookie jar. */
export async function signIn(page: Page, url: string, email: string): Promise<void> {
  await signInThrough(page.request, `${url}/api/auth/sign-in/email`, email)
}

/** A standalone API client signed in as `email`. */
export async function apiAs(url: string, email: string): Promise<APIRequestContext> {
  const api = await request.newContext({ baseURL: url })
  await signInThrough(api, '/api/auth/sign-in/email', email)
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
  [field, value]: readonly [string, unknown]
): Promise<RecordRow> {
  const row = (await listRecords(api, base, table)).find((r) => r.fields[field] === value)
  if (row === undefined) throw new Error(`no ${table} record with ${field} = ${String(value)}`)
  return row
}

/** The record sheet, whichever surface it uses: a modal dialog or a region portaled to body. */
export const openedDrawer = (page: Page): Locator =>
  page.locator('[role="dialog"], body > section[role="region"]').last()

/** The grid's record rows, without the trailing "+ New row" a writable grid adds. */
export const recordRows = (grid: Locator): Locator =>
  grid.locator('table tbody tr:not([data-add-row]):has(td[data-field])')

/** The id of the account `api` is signed in as. */
export async function sessionUserId(api: APIRequestContext, base: string): Promise<string> {
  const response = await api.get(`${base}/api/auth/get-session`)
  return ((await response.json()) as { user: { id: string } }).user.id
}

/** Delete every record of `table` whose `field` is `value`. */
export async function removeWhere(
  api: APIRequestContext,
  base: string,
  table: string,
  [field, value]: readonly [string, unknown]
): Promise<void> {
  for (const row of await listRecords(api, base, table)) {
    if (row.fields[field] === value)
      await api.delete(`${base}/api/tables/${table}/records/${row.id}`)
  }
}

/** The form's step on screen. */
export const activeStep = (page: Page): Locator => page.locator('[data-step-active="true"]')

/** Press Next and wait until the form shows the step `id`. */
export async function nextTo(page: Page, id: string): Promise<void> {
  await activeStep(page).getByRole('button', { name: 'Next', exact: true }).click()
  await expect(page.locator(`[data-step="${id}"][data-step-active="true"]`)).toBeVisible()
}

/** Pick one answer of a choice question (a Select). */
export async function pickChoice(page: Page, name: string, label: string): Promise<void> {
  const trigger = activeStep(page).locator(`[role="combobox"][data-name="${name}"]`)
  await expect(trigger).toBeEnabled()
  await trigger.click()
  await page.getByRole('option', { name: label, exact: true }).click()
  await expect(trigger).toContainText(label)
}

/** A question of the step on screen, by its column name. */
export const question = (page: Page, name: string): Locator =>
  activeStep(page).locator(`[name="${name}"]`).first()

/** The first data grid of the page. */
export const dataGrid = (page: Page): Locator =>
  page.locator('[data-component-type="data-table"]').first()

export const kpiCard = (page: Page, label: string): Locator =>
  page.locator('[data-component-type="kpi"]').filter({ hasText: label })

/** Scaffold the template into a fresh directory, with or without its demo. */
export async function scaffoldTemplate(options: { readonly demo: boolean }): Promise<{
  readonly dir: string
  readonly configPath: string
  readonly dataDir: string
  readonly cleanup: () => Promise<void>
}> {
  const parent = await mkdtemp(join(tmpdir(), 'sovrium-staff-requests-scaffold-'))
  const dir = join(parent, 'app')
  const args = ['--template', 'staff-requests', ...(options.demo ? [] : ['--no-demo']), dir]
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

/** A file of the scaffold (`.env.example`, a config file), read once. */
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
