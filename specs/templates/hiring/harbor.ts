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
import type { APIRequestContext, Locator, Page } from '@playwright/test'

/**
 * The Harbor & Co demo, shared by the specs of the hiring template (one spec file per area,
 * `specs/templates/hiring/*.spec.ts` beside `hiring.spec.ts`, which keeps its own copy of these
 * helpers).
 *
 * Every spec boots the template's own `app.yaml`, seeds it from its own
 * `seed/` with `--today 2026-11-09` into a private data directory, and signs in
 * with the two seeded accounts. No mail server is set: an email the template
 * sends is written to the server's own output, which `output()` returns.
 */

export const CONFIG_PATH = templateConfig('hiring')

/** The seed's "today": every interview slot in `seed/` is counted from it. */
export const SEED_DAY = '2026-11-09'

export const SEED_PASSWORD = 'Harbor-Demo-Password-2026'
export const ELISE = 'elise.moreau@harborandco.example'
export const MARC = 'marc.duval@harborandco.example'
/** A café manager with the `viewer` role: reads the shared hiring results, nothing else (VEW-06). */
export const SOFIA = 'sofia.lind@harborandco.example'
/** The group's accountant, in a role that must enrol a second factor before anything else (ACC-02). */
export const PAUL = 'paul.girard@harborandco.example'

export const APPLICATION = '/forms/application'
export const REFERENCE = '/forms/reference'
export const OFFER = '/forms/offer-acceptance'

export interface BootedApp {
  readonly server: CliServerResult
  readonly url: string
  readonly dataDir: string
  /** Everything the server has written to stdout and stderr since it booted. */
  readonly output: () => string
}

/** The server environment of a booted copy: its own data, Elise as the first admin. */
export const serverEnv = (dataDir: string): Record<string, string> => ({
  SOVRIUM_DATA_DIR: dataDir,
  DATABASE_URL: `file:${join(dataDir, 'database.db')}`,
  AUTH_SECRET: 'hiring-spec-auth-secret-0123',
  AUTH_ADMIN_EMAIL: ELISE,
  AUTH_ADMIN_PASSWORD: SEED_PASSWORD,
  AUTH_ADMIN_NAME: 'Elise Moreau',
  SOVRIUM_SEED_PASSWORD: SEED_PASSWORD,
  // No mail server: every email the template sends is written to the server log
  SMTP_HOST: '',
})

/** Seed a private copy of the template's database, then boot the template on it. */
async function bootSeededTemplate(extraEnv: Record<string, string>): Promise<BootedApp> {
  const dataDir = await mkdtemp(join(tmpdir(), 'sovrium-template-hiring-parity-'))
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
 * Boot a second seeded copy with its own environment for one step of a
 * regression (a criterion whose describe boots with a provider, a bucket or a
 * mail server), run `run` against it, and shut it down.
 */
export async function withSeededTemplate(
  extraEnv: Record<string, string>,
  run: (app: BootedApp) => Promise<void>
): Promise<void> {
  const app = await bootSeededTemplate(extraEnv)
  try {
    await run(app)
  } finally {
    await app.server.cleanup()
    await rm(app.dataDir, { recursive: true, force: true })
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

/** The two forms the template mails a link to. */
export type MailedForm = 'reference' | 'offer-acceptance'

/**
 * The key the latest link mailed for a candidate's `form` carries (`?token=`),
 * read as the admin from the links the template has sent: each link is one row
 * of `candidate_links`, and its key is that row's id.
 */
export async function candidateToken(
  url: string,
  fullName: string,
  form: MailedForm
): Promise<string> {
  const admin = await apiAs(url, ELISE)
  try {
    return await linkKeyAs(admin, url, fullName, form)
  } finally {
    await admin.dispose()
  }
}

/** {@link candidateToken} through an API client already signed in as the admin. */
export async function linkKeyAs(
  admin: APIRequestContext,
  url: string,
  fullName: string,
  form: MailedForm
): Promise<string> {
  const candidate = await recordBy(admin, url, 'candidates', ['full_name', fullName])
  const sent = (await linksSentFor(admin, url, String(candidate.id))).filter(
    (link) => link.fields['form'] === form
  )
  const latest = sent.at(-1)
  if (latest === undefined) throw new Error(`no ${form} link was mailed for ${fullName}`)
  return String(latest.id)
}

/** Every link the template has mailed for the candidate `candidateId`, oldest first. */
export async function linksSentFor(
  admin: APIRequestContext,
  url: string,
  candidateId: string
): Promise<readonly RecordRow[]> {
  return (await listRecords(admin, url, 'candidate_links'))
    .filter((link) => linkedId(link.fields['candidate']) === candidateId)
    .toSorted((a, b) => String(a.fields['sent_at']).localeCompare(String(b.fields['sent_at'])))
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

export async function setStage(
  api: APIRequestContext,
  base: string,
  id: string | number,
  stage: string
): Promise<void> {
  const response = await api.patch(`${base}/api/tables/candidates/records/${id}`, {
    data: { fields: { stage } },
  })
  if (!response.ok()) throw new Error(`moving candidate ${id} answered ${response.status()}`)
}

/** An application as the API takes it: the answers of a stranger who applied. */
export const applicationFields = (
  email: string,
  extra: Readonly<Record<string, unknown>> = {}
): Readonly<Record<string, unknown>> => ({
  full_name: 'Ines Marques',
  email,
  role: 'Barista',
  availability: ['Weekends'],
  worked_in_cafe: false,
  referee_name: 'Paulo Reis',
  referee_email: 'paulo.reis@barnorte.example',
  source: 'flyer',
  ...extra,
})

/** Delete an application, and the candidate the automation made of it first (as the admin). */
export async function removeApplication(
  api: APIRequestContext,
  url: string,
  email: string
): Promise<void> {
  for (const candidate of await listRecords(api, url, 'candidates')) {
    if (candidate.fields['email'] === email) {
      await api.delete(`${url}/api/tables/candidates/records/${candidate.id}`)
    }
  }
  for (const application of await listRecords(api, url, 'application_responses')) {
    if (application.fields['email'] === email) {
      await api.delete(`${url}/api/tables/application_responses/records/${application.id}`)
    }
  }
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

// ── The forms, answered as a stranger answers them ────────────────────────────

/** The form's step on screen. */
export const activeStep = (page: Page): Locator => page.locator('[data-step-active="true"]')

/** Press Next and wait until the form shows the step `id`. */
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
  const option = page.getByRole('option', { name: label, exact: true })
  await option.click()
  await expect(trigger).toContainText(label)
  // The list animates out after the pick: wait until it is gone, so the next pick opens its own
  await expect(option).toHaveCount(0)
}

/** Pick several answers of the availability question, one after the other. */
export async function pickAvailability(page: Page, labels: readonly string[]): Promise<void> {
  const input = page.getByRole('combobox', { name: 'When can you work?' })
  await waitForIslandReady(page, '[data-step-active="true"] [data-island="select"]')
  for (const label of labels) {
    // Open the list as a person does when it is shut; a list still animating out counts as shut
    if ((await input.getAttribute('aria-expanded')) !== 'true') await input.click()
    await expect(input).toHaveAttribute('aria-expanded', 'true')
    await page.getByRole('option', { name: label, exact: true }).click()
  }
  await page.keyboard.press('Escape')
  // Closed once its options have left the page, so a later pick reopens it rather than
  // clicking an option on its way out
  await expect(input).toHaveAttribute('aria-expanded', 'false')
  await expect(page.getByRole('option')).toHaveCount(0)
}

/**
 * Open the application as a stranger does, pressing Start first when the form
 * opens on a welcome screen (FRM-29), so a criterion reads the first step either way.
 */
export async function openApplicationForm(page: Page, url: string, query = ''): Promise<void> {
  await page.goto(`${url}${APPLICATION}${query}`)
  const start = page.getByRole('button', { name: 'Start', exact: true })
  if (await start.isVisible()) await start.click()
}

/**
 * Send a multi-step form from its last step: straight from the step, or, when
 * the form ends on a review page (FRM-30), through Review answers first. The
 * review sends with the form's own submit label.
 */
export async function pressSend(page: Page, submitLabel: string): Promise<void> {
  const review = activeStep(page).getByRole('button', { name: 'Review answers' })
  if (await review.isVisible()) {
    await review.click()
    await page.getByRole('button', { name: submitLabel }).click()
    return
  }
  await activeStep(page).getByRole('button', { name: submitLabel }).click()
}

/** A stranger, signed out, who applies: the four steps of the application, sent. */
export async function sendApplication(
  stranger: Page,
  url: string,
  applicant: { readonly name: string; readonly email: string },
  query = '?role=Barista&source=flyer'
): Promise<void> {
  await openApplicationForm(stranger, url, query)
  const step = activeStep(stranger)
  await expect(stranger.locator('[data-step="you"][data-step-active="true"]')).toBeVisible()
  await step.locator('[name="full_name"]').fill(applicant.name)
  await step.locator('[name="email"]').fill(applicant.email)
  await step.locator('input[type="file"][name="cv"]').setInputFiles({
    name: 'cv.pdf',
    mimeType: 'application/pdf',
    buffer: Buffer.from('%PDF-1.4\n% curriculum vitae\n%%EOF\n'),
  })
  await nextTo(stranger, 'role')
  await pickAvailability(stranger, ['Weekends'])
  await nextTo(stranger, 'experience')
  await nextTo(stranger, 'reference')
  await activeStep(stranger).locator('[name="referee_name"]').fill('Paulo Reis')
  await activeStep(stranger).locator('[name="referee_email"]').fill('paulo.reis@barnorte.example')
  await pressSend(stranger, 'Send my application')
  await expect(stranger.getByRole('heading', { name: 'Thank you' })).toBeVisible()
}

/** A stranger who declines an offer opened with no candidate in its link (no automation follows). */
export async function sendOfferDecline(stranger: Page, url: string, signedName: string) {
  await stranger.goto(`${url}${OFFER}`)
  await expect(stranger.locator('[data-step="decision"][data-step-active="true"]')).toBeVisible()
  await pickChoice(stranger, 'decision', 'Decline')
  await nextTo(stranger, 'confirm')
  await activeStep(stranger).locator('[name="signed_name"]').fill(signedName)
  await pressSend(stranger, 'Send my answer')
}

/** Delete the offer answers signed with `signedName` (as the admin). */
export async function removeOfferAnswers(api: APIRequestContext, url: string, signedName: string) {
  for (const answer of await listRecords(api, url, 'offer_acceptance_responses')) {
    if (answer.fields['signed_name'] === signedName) {
      await api.delete(`${url}/api/tables/offer_acceptance_responses/records/${answer.id}`)
    }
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
  const parent = await mkdtemp(join(tmpdir(), 'sovrium-hiring-scaffold-'))
  const dir = join(parent, 'app')
  const args = ['--template', 'hiring', ...(options.demo ? [] : ['--no-demo']), dir]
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

/** Take the barista quiz in the browser as `name`: two right answers out of three. */
export async function takeBaristaQuiz(
  stranger: Page,
  url: string,
  name: string,
  send: string | RegExp = QUIZ_SEND
): Promise<void> {
  const response = await stranger.goto(`${url}/forms/barista-quiz`)
  expect(response?.status()).toBe(200)
  await expect(stranger.getByRole('heading', { level: 1, name: 'The barista quiz' })).toBeVisible()
  const start = stranger.getByRole('button', { name: 'Start', exact: true })
  if (await start.isVisible()) await start.click()
  const active = stranger.locator('[data-question-active="true"]')
  await active.locator('[name="full_name"]').fill(name)
  await active.locator('[data-question-ok="true"]').click()
  // A double shot and whole milk are right; a fine grind for a filter is not
  await active.getByRole('radio', { name: 'A double shot', exact: true }).check()
  await active.getByRole('radio', { name: 'Whole milk', exact: true }).check()
  await active.getByRole('radio', { name: 'Fine', exact: true }).check()
  // The last screen sends the answers with a button that reads the form's submitLabel
  await stranger.getByRole('button', { name: send, exact: typeof send === 'string' }).click()
}

/** The barista quiz's send button: See my score, Send my answers or Submit. */
export const QUIZ_SEND = /^(See my score|Send my answers|Submit)$/

/** Delete the quiz answers given under `name`. */
export async function removeQuizAnswers(page: Page, url: string, name: string): Promise<void> {
  for (const r of await listRecords(page.request, url, 'barista_quiz_responses')) {
    if (r.fields['full_name'] === name) {
      await page.request.delete(`${url}/api/tables/barista_quiz_responses/records/${r.id}`)
    }
  }
}
