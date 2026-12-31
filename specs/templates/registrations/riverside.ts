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
import type { APIRequestContext, Browser, Locator, Page } from '@playwright/test'

/**
 * The Riverside Makers demo, shared by the specs of the registrations template (one spec file per
 * area, `specs/templates/registrations/*.spec.ts` beside `registrations.spec.ts`, which keeps its
 * own copy of these helpers).
 *
 * Every spec boots the template's own `app.yaml`, seeds it from its own
 * `seed/` with `--today 2026-11-09` into a private data
 * directory, and signs in with the accounts that seed creates.
 */

export const CONFIG_PATH = templateConfig('registrations')

/** The seed's "today": every workshop date in `seed/` is counted from it. */
export const SEED_DAY = '2026-11-09'

export const SEED_PASSWORD = 'Riverside-Demo-Password-2026'
export const SAM = 'sam.achebe@riverside-makers.example'
export const PRIYA = 'priya.nair@riverside-makers.example'

/** The public registration form, and the table it writes. */
export const FORM = '/forms/workshop-registration'
export const RESPONSES = 'workshop_registration_responses'

export interface BootedApp {
  readonly server: CliServerResult
  readonly url: string
  readonly dataDir: string
}

/**
 * The server environment of a booted copy: its own data, Sam as the first admin,
 * and one proxy hop in front of it. A form takes ten answers per visitor address
 * a minute, and a spec file has many strangers answer the registration form in
 * one booted copy, so each stranger arrives from an address of her own (see
 * {@link strangerAddress}). A request that forwards no address, a sign-in among
 * them, is placed by its own socket.
 */
export const serverEnv = (dataDir: string): Record<string, string> => ({
  SOVRIUM_DATA_DIR: dataDir,
  DATABASE_URL: `file:${join(dataDir, 'database.db')}`,
  AUTH_SECRET: 'registrations-template-spec-secret-0123',
  AUTH_ADMIN_EMAIL: SAM,
  AUTH_ADMIN_PASSWORD: SEED_PASSWORD,
  AUTH_ADMIN_NAME: 'Sam Achebe',
  SOVRIUM_SEED_PASSWORD: SEED_PASSWORD,
  TRUSTED_PROXY_HOPS: '1',
})

const strangersSeen = { count: 0 }

/**
 * The address of the next stranger, as the proxy forwards it: a new one on every
 * call, from the benchmarking range no real visitor uses. One stranger answers the
 * form once or twice, never ten times, so no criterion leans on the answer limit;
 * the limit itself is the engine's, specified in `specs/forms/anti-spam.spec.ts`.
 */
export function strangerAddress(): string {
  strangersSeen.count += 1
  const n = strangersSeen.count
  return `198.18.${String(Math.floor(n / 250) % 250)}.${String((n % 250) + 1)}`
}

/** Run `visit` as a signed-out stranger: a browser context and an address of her own. */
export async function asStranger(
  browser: Browser,
  visit: (page: Page) => Promise<void>
): Promise<void> {
  const context = await browser.newContext({
    extraHTTPHeaders: { 'X-Forwarded-For': strangerAddress() },
  })
  try {
    await visit(await context.newPage())
  } finally {
    await context.close()
  }
}

/** A port nothing listens on, for a copy that must know its own address before it boots. */
async function freePort(): Promise<number> {
  const probe = Bun.serve({ port: 0, hostname: '127.0.0.1', fetch: () => new Response() })
  const { port } = probe
  await probe.stop(true)
  if (port === undefined) throw new Error('no free port')
  return port
}

/**
 * Seed a private copy of the template's database, then boot the template on it. With
 * `ownAddress` the copy is told its own address in `BASE_URL`, as an operator's is, so
 * a link it mails leads back to it.
 */
async function bootSeededTemplate(
  extraEnv: Record<string, string>,
  ownAddress: boolean
): Promise<BootedApp> {
  const port = ownAddress ? await freePort() : 0
  const dataDir = await mkdtemp(join(tmpdir(), 'sovrium-template-registrations-parity-'))
  const env = {
    ...serverEnv(dataDir),
    ...(ownAddress ? { BASE_URL: `http://127.0.0.1:${port}` } : {}),
    ...extraEnv,
  }
  const seeded = await captureCliCommand('seed', [CONFIG_PATH, '--today', SEED_DAY], {
    env,
    timeout: 90_000,
  })
  if (seeded.exitCode !== 0) {
    throw new Error(`sovrium seed exited ${seeded.exitCode}:\n${seeded.stderr}\n${seeded.stdout}`)
  }
  const server = await startCliWithConfigFile(CONFIG_PATH, { port, dataDir, env })
  return { server, url: server.url, dataDir }
}

/**
 * Boot one seeded copy for the whole `describe` it is called in, and return
 * accessors to it. Criteria that write put the seed back, since they share it.
 */
export function useSeededTemplate(
  extraEnv: Record<string, string> | (() => Record<string, string>) = {},
  { ownAddress = false }: { readonly ownAddress?: boolean } = {}
): {
  readonly url: () => string
  readonly dataDir: () => string
} {
  const booted: { app: BootedApp | undefined } = { app: undefined }

  test.beforeAll(async () => {
    test.setTimeout(180_000)
    booted.app = await bootSeededTemplate(
      typeof extraEnv === 'function' ? extraEnv() : extraEnv,
      ownAddress
    )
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
 * signs the seeded accounts in before every test and again inside some criteria,
 * all from one address, so a whole-file run can reach the per-address sign-in
 * budget: a 429 is waited out for its `Retry-After` (at most a minute, three
 * times), never ignored. Any other refusal, a wrong password included, throws at
 * once, and so does a 429 asking for a longer wait or one that outlasts the retries.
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
  [field, value]: readonly [string, string]
): Promise<RecordRow> {
  const row = (await listRecords(api, base, table)).find((r) => r.fields[field] === value)
  if (row === undefined) throw new Error(`no ${table} record with ${field} = ${value}`)
  return row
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

/** The grid's record rows, without the trailing "+ New row" a writable grid adds. */
export const recordRows = (grid: Locator): Locator =>
  grid.locator('table tbody tr:not([data-add-row]):has(td[data-field])')

/** The first data grid of the page. */
export const dataGrid = (page: Page): Locator =>
  page.locator('[data-component-type="data-table"]').first()

/** Scaffold the template into a fresh directory, with or without its demo. */
export async function scaffoldTemplate(options: { readonly demo: boolean }): Promise<{
  readonly dir: string
  readonly configPath: string
  readonly dataDir: string
  readonly cleanup: () => Promise<void>
}> {
  const parent = await mkdtemp(join(tmpdir(), 'sovrium-registrations-scaffold-'))
  const dir = join(parent, 'app')
  const args = ['--template', 'registrations', ...(options.demo ? [] : ['--no-demo']), dir]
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

/**
 * Send the registration form through its API, as the page does, with no session,
 * as a stranger: from an address of her own unless `from` names one she used before.
 */
export const sendRegistration = (
  url: string,
  fields: Readonly<Record<string, unknown>>,
  from: string = strangerAddress()
): Promise<Response> =>
  fetch(`${url}/api/forms/workshop-registration/submissions`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-forwarded-for': from },
    body: JSON.stringify(fields),
  })

/** Delete every registration sent from `email` (a criterion puts the seed back). */
export async function removeRegistrations(
  api: APIRequestContext,
  base: string,
  email: string
): Promise<void> {
  for (const row of (await listRecords(api, base, RESPONSES)).filter(
    (r) => r.fields['email'] === email
  )) {
    await api.delete(`${base}/api/tables/${RESPONSES}/records/${row.id}`)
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

/** Fill the first step of the form and pick a track. */
export async function answerAboutYou(
  page: Page,
  person: { readonly email: string; readonly name: string; readonly track: string }
): Promise<void> {
  await expect(page.locator('[data-step="about-you"][data-step-active="true"]')).toBeVisible()
  await activeStep(page).locator('[name="email"]').fill(person.email)
  await activeStep(page).locator('[name="full_name"]').fill(person.name)
  await pickChoice(page, 'track', person.track)
}

/** A seeded workshop, by the session name its formula builds (`Woodworking basics · 21 Nov`). */
export async function workshopNamed(
  api: APIRequestContext,
  base: string,
  name: string
): Promise<RecordRow> {
  const row = (await listRecords(api, base, 'workshops')).find(
    (r) => r.fields['session_name'] === name
  )
  if (row === undefined) throw new Error(`no workshop ${name}`)
  return row
}
