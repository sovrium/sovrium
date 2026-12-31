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
import { waitForIslandReady } from '@/specs/fixtures/island'
import { templateConfig } from '@/specs/fixtures/templates'
import { projectNotes } from '@/specs/helpers/project-notes'
import type { CliServerResult } from '@/specs/fixtures/types'
import type { APIRequestContext, Browser, Locator, Page } from '@playwright/test'

/**
 * The Brightwell Clinic demo, shared by the specs of the client-intake template (one spec file per
 * area, `specs/templates/client-intake/*.spec.ts` beside `client-intake.spec.ts`, which keeps its
 * own copy of these helpers).
 *
 * Every spec boots the template's own `app.yaml`, seeds it from its own
 * `seed/` with `--today 2026-11-09` into a private data directory, and signs in
 * with the seeded accounts. No mail server is set unless a spec passes one: an
 * email the template sends is written to the server's own output, which
 * `output()` returns.
 */

export const CONFIG_PATH = templateConfig('client-intake')

/** The seed's "today": every appointment in `seed/` is counted from it. */
export const SEED_DAY = '2026-11-09'
export const SEED_CLOCK = new Date('2026-11-09T10:00:00')

export const SEED_PASSWORD = 'Brightwell-Demo-Password-2026'
export const INES = 'ines.marchetti@brightwell.example'
export const TOMAS = 'tomas.berg@brightwell.example'
export const AMARA = 'amara.osei@brightwell.example'
/** The receptionist, a read-only seat the template adds (criteria 108, 109). */
export const NOOR = 'noor.haddad@brightwell.example'

export const INTAKE = '/forms/patient-intake'

/**
 * The password the clinic shares with partner doctors for its referral form,
 * read from `BRIGHTWELL_GP_PASSWORD`. A variable the app declares with no
 * default must be set for it to start, so every boot below carries it.
 */
export const GP_PASSWORD = 'partner-referrals-2026'

export interface BootedApp {
  readonly server: CliServerResult
  readonly url: string
  readonly dataDir: string
  /** Everything the server has written to stdout and stderr since it booted. */
  readonly output: () => string
}

/**
 * The server environment of a booted copy: its own data, Ines as the first admin.
 * It declares no proxy: a server on a loopback origin with no proxy in front writes
 * each email it cannot send whole into its log, where the criteria read them, and a
 * declared proxy turns that off. A copy that must place strangers at addresses of
 * their own adds {@link BEHIND_ONE_PROXY} and reads its mail from a mail catcher.
 */
export const serverEnv = (dataDir: string): Record<string, string> => ({
  SOVRIUM_DATA_DIR: dataDir,
  DATABASE_URL: `file:${join(dataDir, 'database.db')}`,
  AUTH_SECRET: 'client-intake-spec-auth-secret-0123',
  AUTH_ADMIN_EMAIL: INES,
  AUTH_ADMIN_PASSWORD: SEED_PASSWORD,
  AUTH_ADMIN_NAME: 'Ines Marchetti',
  SOVRIUM_SEED_PASSWORD: SEED_PASSWORD,
  BRIGHTWELL_GP_PASSWORD: GP_PASSWORD,
  // No mail server: every email the template sends is written to the server log
  SMTP_HOST: '',
})

/** Seed a private copy of the template's database, then boot the template on it. */
export async function bootSeededTemplate(extraEnv: Record<string, string>): Promise<BootedApp> {
  const dataDir = await mkdtemp(join(tmpdir(), 'sovrium-template-client-intake-parity-'))
  const env = { ...serverEnv(dataDir), ...extraEnv }
  const seeded = await captureCliCommand('seed', [CONFIG_PATH, '--today', SEED_DAY], {
    env,
    timeout: 90_000,
  })
  if (seeded.exitCode !== 0) {
    throw new Error(`sovrium seed exited ${seeded.exitCode}:\n${seeded.stderr}\n${seeded.stdout}`)
  }
  const server = await startCliWithConfigFile(CONFIG_PATH, { port: 0, dataDir, env })
  const chunks: string[] = []
  server.process.stdout?.on('data', (data: Buffer) => chunks.push(data.toString()))
  server.process.stderr?.on('data', (data: Buffer) => chunks.push(data.toString()))
  return { server, url: server.url, dataDir, output: () => chunks.join('') }
}

/**
 * Boot a second seeded copy with its own environment for one regression step (a reboot
 * step), run `run` against it, then stop it and throw its data away.
 */
export async function withSeededCopy(
  extraEnv: Record<string, string>,
  run: (copy: BootedApp) => Promise<void>
): Promise<void> {
  const copy = await bootSeededTemplate(extraEnv)
  try {
    await run(copy)
  } finally {
    await copy.server.cleanup()
    await rm(copy.dataDir, { recursive: true, force: true })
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
  readonly output: () => string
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
  return {
    url: () => current().url,
    dataDir: () => current().dataDir,
    output: () => current().output(),
  }
}

/**
 * Open a session for `email` in the page's cookie jar. It sends the app's own
 * `Origin`, as a browser does: a copy booted behind a proxy is strict, and refuses
 * a cookie-bearing sign-in (a second account in the same jar) that names none.
 */
export async function signIn(page: Page, url: string, email: string): Promise<void> {
  const response = await page.request.post(`${url}/api/auth/sign-in/email`, {
    // The proxy these suites declare (BEHIND_ONE_PROXY) relays plain http, and says so.
    headers: { origin: url, 'x-forwarded-proto': 'http' },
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
  table: string
): Promise<readonly RecordRow[]> {
  const response = await api.get(`${base}/api/tables/${table}/records?limit=100`)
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

/** Create a record through the API and return it. */
export async function createRecord(
  api: APIRequestContext,
  base: string,
  table: string,
  fields: Readonly<Record<string, unknown>>
): Promise<RecordRow> {
  const response = await api.post(`${base}/api/tables/${table}/records`, { data: { fields } })
  if (!response.ok()) {
    throw new Error(`POST ${table} answered ${response.status()}: ${await response.text()}`)
  }
  const body = (await response.json()) as RecordRow & { record?: RecordRow }
  return body.record ?? body
}

/** A relationship cell reads as the linked record's id, whatever shape the API gives it. */
export const linkedId = (value: unknown): string => {
  if (value !== null && typeof value === 'object' && 'id' in value) {
    return String((value as { id: unknown }).id)
  }
  return String(value)
}

/** An intake as the API takes it: the answers of a patient who sent the form. */
export const intakeFields = (
  email: string,
  extra: Readonly<Record<string, unknown>> = {}
): Readonly<Record<string, unknown>> => ({
  full_name: 'Nadia Benali',
  date_of_birth: '1988-06-02',
  email,
  phone: '+44 20 7946 0177',
  reason: 'Physiotherapy',
  pain_level: 4,
  ...extra,
})

/** Delete the intakes sent from `email`, and the appointments made of them first (as the admin). */
export async function removeIntakesOf(
  api: APIRequestContext,
  url: string,
  email: string
): Promise<void> {
  const intakes = (await listRecords(api, url, 'patient_intake_responses')).filter(
    (r) => r.fields['email'] === email
  )
  for (const appointment of await listRecords(api, url, 'appointments')) {
    if (intakes.some((i) => String(i.id) === linkedId(appointment.fields['intake']))) {
      await api.delete(`${url}/api/tables/appointments/records/${appointment.id}`)
    }
  }
  for (const intake of intakes) {
    await api.delete(`${url}/api/tables/patient_intake_responses/records/${intake.id}`)
  }
}

/** Put fields of an intake back to their seeded values, as the admin. */
export async function restoreIntake(
  api: APIRequestContext,
  base: string,
  id: string | number,
  fields: Readonly<Record<string, unknown>>
): Promise<void> {
  const restored = await api.patch(`${base}/api/tables/patient_intake_responses/records/${id}`, {
    data: { fields },
  })
  expect(restored.ok(), `restoring intake ${id}`).toBe(true)
}

/** The grid's record rows, without the trailing "+ New row" a writable grid adds. */
export const recordRows = (grid: Locator): Locator =>
  grid.locator('table tbody tr:not([data-add-row]):has(td[data-field])')

/** The first data grid of the page. */
export const dataGrid = (page: Page): Locator =>
  page.locator('[data-component-type="data-table"]').first()

export const kpiCard = (page: Page, label: string): Locator =>
  page.locator('[data-component-type="kpi"]').filter({ hasText: label })

/** A grid cell the reader clicks to open its row: the first column, never a link cell. */
export const rowOpener = (grid: Locator, field: string, text: string): Locator =>
  grid.locator(`tbody tr td[data-field="${field}"]`).filter({ hasText: text }).first()

/**
 * Wait until the page's `island` (a `data-island` value the page is known to draw) has
 * attached its handlers: a click that lands before that does nothing.
 */
export const islandReady = (page: Page, island: string): Promise<void> =>
  waitForIslandReady(page, `[data-island="${island}"]`)

/**
 * Open a row of the page's first grid in its drawer, once the grid can answer the click, and
 * wait until the drawer shows the row.
 */
export async function openRowDrawer(page: Page, field: string, text: string): Promise<Locator> {
  await islandReady(page, 'table')
  const drawer = openedDrawer(page)
  await expect(async () => {
    await rowOpener(dataGrid(page), field, text).click()
    await expect(drawer).toBeVisible({ timeout: 3000 })
  }).toPass({ timeout: 30_000 })
  await expectDrawerToShow(drawer, text)
  return drawer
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
          .locator('input, textarea')
          .evaluateAll((els) => els.map((el) => (el as HTMLInputElement).value))
          .catch(() => [] as string[])
        return [text, ...values].join('\n')
      },
      { timeout: 15_000 }
    )
    .toContain(value)
}

// ── The intake, answered as a patient answers it ──────────────────────────────

/** The intake's step on screen. */
export const activeStep = (page: Page): Locator => page.locator('[data-step-active="true"]')

/** Press Next and wait until the intake shows the step `id`. */
export async function nextTo(page: Page, id: string): Promise<void> {
  await activeStep(page).getByRole('button', { name: 'Next', exact: true }).click()
  await expect(page.locator(`[data-step="${id}"][data-step-active="true"]`)).toBeVisible()
}

/** The trigger of a single-choice question (a Select). */
export const choiceTrigger = (page: Page, name: string): Locator =>
  activeStep(page).locator(`[role="combobox"][data-name="${name}"]`)

/** Pick one answer of a choice question (a Select). */
export async function pickChoice(page: Page, name: string, label: string): Promise<void> {
  const trigger = choiceTrigger(page, name)
  await expect(trigger).toBeEnabled()
  await trigger.click()
  await page.getByRole('option', { name: label, exact: true }).click()
  await expect(trigger).toContainText(label)
}

/**
 * Close an open option list with Escape and wait until it is closed: under
 * load the list is redrawn, and the next pick lands on a detached option if it
 * starts before the list is gone.
 */
export async function closeOptionList(page: Page, trigger: Locator): Promise<void> {
  await page.keyboard.press('Escape')
  await expect(trigger).toHaveAttribute('aria-expanded', 'false')
  await expect(page.getByRole('listbox')).toHaveCount(0)
}

/** Fill the intake's first step and move on to the visit step. */
export async function answerAboutYou(
  page: Page,
  url: string,
  patient: { readonly name: string; readonly email: string },
  query = ''
): Promise<void> {
  await page.goto(`${url}${INTAKE}${query}`)
  await expect(page.locator('[data-step="about-you"][data-step-active="true"]')).toBeVisible()
  const step = activeStep(page)
  await step.locator('[name="full_name"]').fill(patient.name)
  await step.getByRole('textbox', { name: 'Date of birth' }).fill('06/02/1988')
  await step.locator('[name="email"]').fill(patient.email)
  await step.locator('[name="phone"]').fill('+44 20 7946 0177')
  await nextTo(page, 'visit')
}

/**
 * One proxy hop in front of a copy, which then places each stranger at the address
 * she forwards. A form takes ten answers per visitor address a minute, a saved draft
 * included, so a file that has more patients than that answer the intake in one
 * booted copy declares it. A request that forwards no address, a sign-in among them,
 * is placed by its own socket.
 */
export const BEHIND_ONE_PROXY: Readonly<Record<string, string>> = { TRUSTED_PROXY_HOPS: '1' }

const strangersSeen = { count: 0 }

/**
 * The address of the next stranger, as a proxy forwards it: a new one on every call,
 * from the benchmarking range no real visitor uses. Only a copy booted
 * {@link BEHIND_ONE_PROXY} reads it. No criterion leans on the answer limit; the limit
 * itself is the engine's, specified in `specs/forms/anti-spam.spec.ts`.
 */
export function strangerAddress(): string {
  strangersSeen.count += 1
  const n = strangersSeen.count
  return `198.18.${String(Math.floor(n / 250) % 250)}.${String((n % 250) + 1)}`
}

/**
 * A fresh, signed-out browser for a patient or a visitor, arriving from an address
 * of her own, closed once `run` is done.
 */
export async function asStranger(
  browser: Browser,
  run: (page: Page) => Promise<void>
): Promise<void> {
  const context = await browser.newContext({
    extraHTTPHeaders: { 'X-Forwarded-For': strangerAddress() },
  })
  try {
    await run(await context.newPage())
  } finally {
    await context.close()
  }
}

// ── The scaffold ──────────────────────────────────────────────────────────────

/** Scaffold the template into a fresh directory, with or without its demo. */
export async function scaffoldTemplate(options: { readonly demo: boolean }): Promise<{
  readonly dir: string
  readonly configPath: string
  readonly dataDir: string
  readonly cleanup: () => Promise<void>
}> {
  const parent = await mkdtemp(join(tmpdir(), 'sovrium-client-intake-scaffold-'))
  const dir = join(parent, 'app')
  const args = ['--template', 'client-intake', ...(options.demo ? [] : ['--no-demo']), dir]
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

/** A file of the scaffold (its notes, its .env.example), read once and thrown away. */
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

// ── An outside service ────────────────────────────────────────────────────────

/** One request a receiver got: its path and its parsed JSON body (or raw text). */
export interface ReceivedRequest {
  readonly path: string
  readonly body: unknown
}

/**
 * A local HTTP receiver standing in for an outside service (a webhook, an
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
