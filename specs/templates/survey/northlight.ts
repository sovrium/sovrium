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
 * The Northlight demo, shared by the specs of the survey template (one spec file per area,
 * `specs/templates/survey/*.spec.ts` beside `survey.spec.ts`, which keeps its own boot helpers but
 * signs in through `signIn` and `apiAs` here, so every file shares one session cache).
 *
 * Every spec boots the template's own `app.yaml`, seeds it from its own
 * `seed/` with `--today 2026-11-09` into a private data directory, and signs in
 * with the seeded accounts. No mail server is set unless a spec passes one: an
 * email the template sends is written to the server's own output, which
 * `output()` returns.
 */

export const CONFIG_PATH = templateConfig('survey')

/** The seed's "today": every interview slot in `seed/` is counted from it. */
export const SEED_DAY = '2026-11-09'

export const SEED_PASSWORD = 'Northlight-Demo-Password-2026'
export const IRIS = 'iris.okafor@northlight.example'
export const KOFI = 'kofi.mensah@northlight.example'

export const SURVEY = '/forms/research-survey'

export interface BootedApp {
  readonly server: CliServerResult
  readonly url: string
  readonly dataDir: string
  /** Everything the server has written to stdout and stderr since it booted. */
  readonly output: () => string
}

/** The server environment of a booted copy: its own data, Iris as the first admin. */
export const serverEnv = (dataDir: string): Record<string, string> => ({
  SOVRIUM_DATA_DIR: dataDir,
  DATABASE_URL: `file:${join(dataDir, 'database.db')}`,
  AUTH_SECRET: 'survey-spec-auth-secret-0123',
  AUTH_ADMIN_EMAIL: IRIS,
  AUTH_ADMIN_PASSWORD: SEED_PASSWORD,
  AUTH_ADMIN_NAME: 'Iris Okafor',
  SOVRIUM_SEED_PASSWORD: SEED_PASSWORD,
  // No mail server: every email the template sends is written to the server log
  SMTP_HOST: '',
  // The harness's own sign-in window (specs/fixtures/server.ts): twenty sign-ins per address
  // per ten seconds, not per minute. A booted copy is shared by every criterion of its file
  // and its regression, which together sign in more than twenty times; on a quiet machine
  // they land inside one minute and the production window answers 429.
  RATE_LIMIT_WINDOW_SECONDS: '10',
})

/** Seed a private copy of the template's database, then boot the template on it. */
async function bootSeededTemplate(extraEnv: Record<string, string>): Promise<BootedApp> {
  const dataDir = await mkdtemp(join(tmpdir(), 'sovrium-template-survey-parity-'))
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

type SessionCookies = Awaited<ReturnType<APIRequestContext['storageState']>>['cookies']

/**
 * Each account's session, kept per booted copy. The engine allows twenty sign-ins per route and
 * address in a window, and a file's criteria plus its regression would otherwise sign the same
 * three accounts in again and again: a kept session is checked with `get-session`, which the
 * limiter does not count, and reused while it still names the account. Only a criterion that is
 * about the sign-in form or the second step signs in through them.
 */
const keptSessions = new Map<string, SessionCookies>()
const sessionKey = (url: string, email: string): string => `${url}|${email}`

/** Whether a client's own session names `email` (a null body means no session). */
async function holdsSessionOf(
  api: APIRequestContext,
  url: string,
  email: string
): Promise<boolean> {
  const answer = await api.get(`${url}/api/auth/get-session`)
  if (!answer.ok()) return false
  const session = (await answer.json()) as { user?: { email?: string } } | null
  return session?.user?.email === email
}

/** Sign `email` in on `api`, failing on any refusal, and keep the session it opens. */
async function signInAndKeep(api: APIRequestContext, url: string, email: string): Promise<void> {
  const response = await api.post(`${url}/api/auth/sign-in/email`, {
    data: { email, password: SEED_PASSWORD },
  })
  if (!response.ok()) {
    throw new Error(`sign-in as ${email} answered ${response.status()}: ${await response.text()}`)
  }
  keptSessions.set(sessionKey(url, email), (await api.storageState()).cookies)
}

/** Open a session for `email` in the page's cookie jar, reusing the kept one while it holds. */
export async function signIn(page: Page, url: string, email: string): Promise<void> {
  const kept = keptSessions.get(sessionKey(url, email))
  if (kept !== undefined) {
    await page.context().addCookies([...kept])
    if (await holdsSessionOf(page.request, url, email)) return
  }
  await signInAndKeep(page.request, url, email)
}

/** A standalone API client signed in as `email`, reusing the kept session while it holds. */
export async function apiAs(url: string, email: string): Promise<APIRequestContext> {
  const kept = keptSessions.get(sessionKey(url, email))
  if (kept !== undefined) {
    const reused = await request.newContext({
      baseURL: url,
      storageState: { cookies: [...kept], origins: [] },
    })
    if (await holdsSessionOf(reused, url, email)) return reused
    await reused.dispose()
  }
  const api = await request.newContext({ baseURL: url })
  await signInAndKeep(api, url, email)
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

/** A response as the API takes it: the answers of a respondent who sent the survey. */
export const responseFields = (
  pain: string,
  extra: Readonly<Record<string, unknown>> = {}
): Readonly<Record<string, unknown>> => ({
  role: 'Product manager',
  team_size: '6–20',
  research_frequency: 3,
  satisfaction: 3,
  likely_to_recommend: 6,
  biggest_pain: pain,
  join_panel: false,
  ...extra,
})

/** Delete the responses whose pain reads `pain`, and their panelists first (as the admin). */
export async function removeResponses(
  api: APIRequestContext,
  url: string,
  pain: string
): Promise<void> {
  const responses = (await listRecords(api, url, 'research_survey_responses')).filter(
    (r) => r.fields['biggest_pain'] === pain
  )
  for (const panelist of await listRecords(api, url, 'panel')) {
    if (responses.some((r) => String(r.id) === linkedId(panelist.fields['response']))) {
      await api.delete(`${url}/api/tables/panel/records/${panelist.id}`)
    }
  }
  for (const response of responses) {
    await api.delete(`${url}/api/tables/research_survey_responses/records/${response.id}`)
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

/**
 * Press a button an island draws until what it opens is visible. Right after a
 * page load the server-rendered button is on the page before its island has
 * attached the handler, and a press in that window does nothing; the press is
 * repeated only while `opened` is still hidden, so it never fires twice once
 * the island has answered it.
 */
export async function pressUntilOpen(button: Locator, opened: Locator): Promise<void> {
  await expect(async () => {
    if (!(await opened.isVisible())) await button.click({ timeout: 2000 })
    await expect(opened).toBeVisible({ timeout: 2000 })
  }).toPass({ timeout: 30_000 })
}

// ── The survey, answered as a respondent answers it ───────────────────────────

/** The survey's step on screen. */
export const activeStep = (page: Page): Locator => page.locator('[data-step-active="true"]')

/** Press Next and wait until the survey shows the step `id`. */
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
 * The survey's twelve steps, one question each, in order. The last-study,
 * setting, priorities and tools questions are optional, so a respondent passes
 * them unanswered. The panel is the last step for everyone: a volunteer's name,
 * address and consent signature are asked on it, in place.
 */
export const STEPS = [
  'role',
  'team-size',
  'frequency',
  'last-study',
  'methods',
  'setting',
  'priorities',
  'tools',
  'pain',
  'satisfaction',
  'recommend',
  'panel',
] as const

/** Answer the survey's questions up to the step `to` (the panel at the latest), opened with `query`. */
export async function answerUpTo(
  page: Page,
  url: string,
  to: (typeof STEPS)[number],
  query = ''
): Promise<void> {
  await page.goto(`${url}${SURVEY}${query}`)
  await expect(page.locator('[data-step="role"][data-step-active="true"]')).toBeVisible()
  const answer: Readonly<Record<string, () => Promise<void>>> = {
    role: () => pickChoice(page, 'role', 'Product manager'),
    'team-size': () => pickChoice(page, 'team_size', '6–20'),
    // The frequency is a scale from 1 to 7: its "3" picked
    frequency: () => activeStep(page).getByRole('radio', { name: '3', exact: true }).check(),
    satisfaction: () => activeStep(page).getByRole('radio', { name: '3 of 5' }).check(),
    recommend: () => activeStep(page).getByRole('radio', { name: '6', exact: true }).check(),
  }
  for (const [index, step] of STEPS.entries()) {
    if (step === to) return
    await answer[step]?.()
    await nextTo(page, STEPS[index + 1] ?? 'panel')
  }
}

/** Send the survey from its last step, its pain answered and the interview left unticked. */
export async function sendSurvey(page: Page, url: string, pain: string, query = ''): Promise<void> {
  await answerUpTo(page, url, 'pain', query)
  await activeStep(page).locator('[name="biggest_pain"]').fill(pain)
  await nextTo(page, 'satisfaction')
  await activeStep(page).getByRole('radio', { name: '3 of 5' }).check()
  await nextTo(page, 'recommend')
  await activeStep(page).getByRole('radio', { name: '6', exact: true }).check()
  await nextTo(page, 'panel')
  // The panel is the last step for everyone, a decliner included: its button sends the answers
  await activeStep(page).getByRole('button', { name: 'Send my answers', exact: true }).click()
}

/** A volunteer as she answers the panel step: her name, her address and her company's. */
export interface Volunteer {
  readonly name: string
  readonly email: string
  readonly pain: string
  readonly street: string
  readonly city: string
  readonly country: string
}

/** The words of the interview consent, as the survey shows them and stores them. */
export const CONSENT_STATEMENT =
  'I agree that Northlight records my interview and deletes the recording after a year.'

/** A research plan, the PDF a volunteer may attach on the pain step. */
export const RESEARCH_PLAN = {
  name: 'research-plan-q4.pdf',
  mimeType: 'application/pdf',
  buffer: Buffer.from('%PDF-1.4\n% Q4 research plan, onboarding interviews\n%%EOF\n'),
}

/** A short video answer: a WebM file, its header naming the format. */
export const VIDEO_ANSWER = {
  name: 'how-we-synthesise.webm',
  mimeType: 'video/webm',
  buffer: Buffer.from([
    0x1a, 0x45, 0xdf, 0xa3, 0x9f, 0x42, 0x86, 0x81, 0x01, 0x42, 0xf7, 0x81, 0x01, 0x42, 0xf2, 0x81,
    0x04, 0x42, 0xf3, 0x81, 0x08, 0x42, 0x82, 0x84, 0x77, 0x65, 0x62, 0x6d, 0x42, 0x87, 0x81, 0x04,
    0x42, 0x85, 0x81, 0x02,
  ]),
}

/** Draw a mark across the signature pad of the step on screen. */
export async function drawSignature(page: Page): Promise<void> {
  // The pad takes a stroke only once its island has mounted
  await waitForIslandReady(page, '[data-step-active="true"] [data-island="signature-pad-form"]')
  const canvas = activeStep(page).locator('canvas').first()
  await expect(canvas).toBeVisible()
  // The pad sits low on the panel step: brought into the viewport, where the pointer reaches it
  await canvas.scrollIntoViewIfNeeded()
  const box = await canvas.boundingBox()
  if (box === null) throw new Error('the signature pad has no box')
  await page.mouse.move(box.x + 12, box.y + box.height / 2)
  await page.mouse.down()
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 3, { steps: 8 })
  await page.mouse.move(box.x + box.width - 12, box.y + (2 * box.height) / 3, { steps: 8 })
  await page.mouse.up()
  // The stroke's end hands the drawing to the field's file input
  await expect
    .poll(() =>
      activeStep(page)
        .locator('[data-form-signature] input[type="file"]')
        .evaluate((input) => (input as HTMLInputElement).files?.length ?? 0)
    )
    .toBe(1)
}

/**
 * Send the survey in a browser as a volunteer: her pain answered (with a research plan and a
 * video when `files` is set), the interview ticked, her name, email and company address
 * typed, the consent signed by drawing it, and Send my answers pressed on the panel step.
 */
export async function sendAsVolunteer(
  page: Page,
  url: string,
  volunteer: Volunteer,
  options: {
    readonly files?: boolean
    /**
     * Read the panel step before ticking the interview, as a person does: the step's
     * signature pad has mounted (hidden behind the question) before the tick shows it.
     */
    readonly readsThePanelStepFirst?: boolean
  } = {}
): Promise<void> {
  await answerUpTo(page, url, 'pain')
  await activeStep(page).locator('[name="biggest_pain"]').fill(volunteer.pain)
  if (options.files === true) {
    await activeStep(page)
      .locator('input[type="file"][name="research_plan"]')
      .setInputFiles(RESEARCH_PLAN)
    await activeStep(page)
      .locator('input[type="file"][name="video_answer"]')
      .setInputFiles(VIDEO_ANSWER)
  }
  await nextTo(page, 'satisfaction')
  await activeStep(page).getByRole('radio', { name: '3 of 5' }).check()
  await nextTo(page, 'recommend')
  await activeStep(page).getByRole('radio', { name: '6', exact: true }).check()
  await nextTo(page, 'panel')
  const step = activeStep(page)
  if (options.readsThePanelStepFirst === true) {
    await waitForIslandReady(page, '[data-step-active="true"] [data-island="signature-pad-form"]')
  }
  await step.getByRole('checkbox', { name: /follow-up interview/ }).check()
  await step.getByLabel('Your name').fill(volunteer.name)
  await step.getByLabel(/Where can we reach you/).fill(volunteer.email)
  await step.locator('input[name="company_street"]').fill(volunteer.street)
  await step.locator('input[name="company_city"]').fill(volunteer.city)
  await step.locator('input[name="company_country"]').fill(volunteer.country)
  // The consent is shown with its words, and signed by drawing on the pad
  await expect(step.getByText(CONSENT_STATEMENT)).toBeVisible()
  await drawSignature(page)
  await step.getByRole('button', { name: 'Send my answers', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'Thank you', exact: true })).toBeVisible()
}

/** A stored signature cell, whatever shape the API gives it: its statement, signer, method and image. */
export interface StoredSignature {
  readonly statement?: unknown
  readonly signerName?: unknown
  readonly method?: unknown
  readonly image?: unknown
}
export const signatureOf = (value: unknown): StoredSignature => {
  const parsed = typeof value === 'string' ? (JSON.parse(value) as unknown) : value
  return parsed !== null && typeof parsed === 'object' ? (parsed as StoredSignature) : {}
}

/** A fresh, signed-out browser for a patient or a visitor, closed once `run` is done. */
export async function asStranger(
  browser: Browser,
  run: (page: Page) => Promise<void>
): Promise<void> {
  const context = await browser.newContext()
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
  const parent = await mkdtemp(join(tmpdir(), 'sovrium-survey-scaffold-'))
  const dir = join(parent, 'app')
  const args = ['--template', 'survey', ...(options.demo ? [] : ['--no-demo']), dir]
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

/** The HTML of one step of the survey (or of another form), as the form loads it. */
export async function stepHtml(
  url: string,
  step: string,
  form = 'research-survey'
): Promise<string> {
  const response = await fetch(`${url}/api/forms/${form}/steps/${step}`)
  return response.ok ? response.text() : ''
}
