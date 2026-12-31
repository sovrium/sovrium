/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { existsSync } from 'node:fs'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { request } from '@playwright/test'
import { captureCliCommand, startCliWithConfigFile } from '@/specs/fixtures/cli'
import { expect, test } from '@/specs/fixtures/hermetic'
import { startImportVendorServer } from '@/specs/fixtures/import-vendor-server'
import { waitForIslandReady } from '@/specs/fixtures/island'
import { templateConfig } from '@/specs/fixtures/templates'
import { linkKeyAs, linksSentFor } from './harbor'
import type { CliServerResult } from '@/specs/fixtures/types'
import type { APIRequestContext, Locator, Page } from '@playwright/test'

/**
 * E2E Tests for the hiring template (the Harbor & Co demo)
 *
 * Source: docs/user-stories/template-apps/hiring/stories.md
 *
 * These specs boot the template's own `app.yaml`, seed it from its own `seed/`
 * with `--today 2026-11-09`, and sign in with the accounts that seed creates.
 * They assert the template's CONFIGURATION: its three public forms filled in
 * part from the link they were opened with, the rules on their questions, the
 * fit score, the pipeline the automations keep, the saved views per stage, the
 * summary and the roles. That a multi-step form advances, a formula computes or
 * an email action sends is proven by the platform's own specs; here it is
 * proven that this template wires them where its storyline needs them.
 *
 * Two criteria scaffold the template instead of booting it in place: the empty
 * scaffold (`sovrium init --template hiring --no-demo`) and the "my form
 * lands" proof, which imports the pinned Fillout sandbox form from the fake
 * vendor server into that empty scaffold. No spec calls a real vendor API.
 */

const CONFIG_PATH = templateConfig('hiring')

/** The seed's "today": every interview slot in `seed/` is counted from it. */
const SEED_DAY = '2026-11-09'

const SEED_PASSWORD = 'Harbor-Demo-Password-2026'
const ELISE = 'elise.moreau@harborandco.example'
const MARC = 'marc.duval@harborandco.example'

/** Any Fillout form id: the fake vendor server answers the sandbox capture for all of them. */
const FILLOUT_FORM_ID = 'F1XtUr3F1LL0'

const APPLICATION = '/forms/application'
/** A version-4 UUID: the shape of a key the engine drew at random for a mailed link. */
const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/
const REFERENCE = '/forms/reference'
const OFFER = '/forms/offer-acceptance'

interface BootedApp {
  readonly server: CliServerResult
  readonly url: string
  readonly dataDir: string
  /** Everything the server has written to stdout and stderr since it booted. */
  readonly output: () => string
}

/** The server environment of a booted copy: its own data, Elise as the first admin. */
const serverEnv = (dataDir: string): Record<string, string> => ({
  SOVRIUM_DATA_DIR: dataDir,
  DATABASE_URL: `file:${join(dataDir, 'database.db')}`,
  AUTH_SECRET: 'hiring-spec-auth-secret-0123',
  AUTH_ADMIN_EMAIL: ELISE,
  AUTH_ADMIN_PASSWORD: SEED_PASSWORD,
  AUTH_ADMIN_NAME: 'Elise Moreau',
  SOVRIUM_SEED_PASSWORD: SEED_PASSWORD,
  // No mail server: the template's reference request is written to the server log
  SMTP_HOST: '',
})

/**
 * Seed a private copy of the template's database, then boot the template on it.
 * The template closes sign-up, so its first administrator comes from
 * `AUTH_ADMIN_*`, exactly as the scaffolded `.env.example` says.
 */
async function bootSeededTemplate(): Promise<BootedApp> {
  const dataDir = await mkdtemp(join(tmpdir(), 'sovrium-template-hiring-'))
  const env = serverEnv(dataDir)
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

async function shutdown(app: BootedApp | undefined): Promise<void> {
  if (app === undefined) return
  await app.server.cleanup()
  await rm(app.dataDir, { recursive: true, force: true })
}

/** Open a session for `email` in the page's cookie jar. */
async function signIn(page: Page, url: string, email: string): Promise<void> {
  const response = await page.request.post(`${url}/api/auth/sign-in/email`, {
    data: { email, password: SEED_PASSWORD },
  })
  if (!response.ok()) {
    throw new Error(`sign-in as ${email} answered ${response.status()}: ${await response.text()}`)
  }
}

/** A standalone API client signed in as `email`. */
async function apiAs(url: string, email: string): Promise<APIRequestContext> {
  const api = await request.newContext({ baseURL: url })
  const response = await api.post('/api/auth/sign-in/email', {
    data: { email, password: SEED_PASSWORD },
  })
  if (!response.ok()) {
    throw new Error(`sign-in as ${email} answered ${response.status()}: ${await response.text()}`)
  }
  return api
}

interface RecordRow {
  readonly id: string | number
  readonly fields: Readonly<Record<string, unknown>>
}

async function listRecords(
  api: APIRequestContext,
  base: string,
  table: string
): Promise<readonly RecordRow[]> {
  const response = await api.get(`${base}/api/tables/${table}/records?limit=100`)
  if (!response.ok()) throw new Error(`GET ${table} records answered ${response.status()}`)
  return ((await response.json()) as { records: readonly RecordRow[] }).records
}

async function recordBy(
  api: APIRequestContext,
  base: string,
  table: string,
  [field, value]: readonly [string, string]
): Promise<RecordRow> {
  const row = (await listRecords(api, base, table)).find((r) => r.fields[field] === value)
  if (row === undefined) throw new Error(`no ${table} record with ${field} = ${value}`)
  return row
}

/** A relationship cell reads as the linked record's id, whatever shape the API gives it. */
const linkedId = (value: unknown): string => {
  if (value !== null && typeof value === 'object' && 'id' in value) {
    return String((value as { id: unknown }).id)
  }
  return String(value)
}

async function setStage(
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

/** The grid's record rows, without the trailing "+ New row" a writable grid adds. */
const recordRows = (grid: Locator): Locator =>
  grid.locator('table tbody tr:not([data-add-row]):has(td[data-field])')

const kpiCard = (page: Page, label: string): Locator =>
  page.locator('[data-component-type="kpi"]').filter({ hasText: label })

/** A figure's card reads its label followed by exactly `value`. */
async function expectFigure(page: Page, label: string, value: string): Promise<void> {
  await expect(kpiCard(page, label), label).toHaveText(
    new RegExp(`^\\s*${label}\\s*${value.replace('.', '\\.')}\\s*$`)
  )
}

// ── The forms, answered as a stranger answers them ────────────────────────────

/** The form's step on screen. */
const activeStep = (page: Page): Locator => page.locator('[data-step-active="true"]')

/** Press Next and wait until the form shows the step `id`. */
/** Press Start when a form opens on a welcome screen; nothing when it opens on its first step. */
async function pressStartIfWelcomed(page: Page): Promise<void> {
  const start = page.getByRole('button', { name: 'Start', exact: true })
  if (await start.isVisible()) await start.click()
}

/** Send a form from its last step, through Review answers when the form ends on a review page. */
async function pressSend(page: Page, submitLabel: string): Promise<void> {
  const review = activeStep(page).getByRole('button', { name: 'Review answers' })
  if (await review.isVisible()) {
    await review.click()
    await page.getByRole('button', { name: submitLabel }).click()
    return
  }
  await activeStep(page).getByRole('button', { name: submitLabel }).click()
}

/** Say where the applicant lives: in the parts of an address question, or in a city question. */
async function fillWhereSheLives(step: Locator, city: string): Promise<void> {
  const home = step.getByRole('group', { name: 'Where do you live?' })
  if ((await home.count()) > 0) {
    await home.getByLabel('City', { exact: true }).fill(city)
    return
  }
  await step.locator('[name="city"]').fill(city)
}

async function nextTo(page: Page, id: string): Promise<void> {
  await activeStep(page).getByRole('button', { name: 'Next', exact: true }).click()
  await expect(page.locator(`[data-step="${id}"][data-step-active="true"]`)).toBeVisible()
}

/** The trigger of a single-choice question (a Select). */
const choiceTrigger = (page: Page, name: string): Locator =>
  activeStep(page).locator(`[role="combobox"][data-name="${name}"]`)

/** Pick one answer of a choice question (a Select). */
async function pickChoice(page: Page, name: string, label: string): Promise<void> {
  const trigger = choiceTrigger(page, name)
  await expect(trigger).toBeEnabled()
  await trigger.click()
  await page.getByRole('option', { name: label, exact: true }).click()
  await expect(trigger).toContainText(label)
}

/** Pick several answers of the availability question, one after the other. */
async function pickAvailability(page: Page, labels: readonly string[]): Promise<void> {
  const input = page.getByRole('combobox', { name: 'When can you work?' })
  await waitForIslandReady(page, '[data-step-active="true"] [data-island="select"]')
  for (const label of labels) {
    if ((await page.getByRole('listbox').count()) === 0) await input.click()
    await page.getByRole('option', { name: label, exact: true }).click()
  }
  await page.keyboard.press('Escape')
  for (const label of labels) {
    await expect(
      activeStep(page).locator(`input[type="hidden"][name="availability"][value="${label}"]`)
    ).toHaveCount(1)
  }
}

const APPLICANT = {
  name: 'Ana Silva',
  email: 'ana.silva@mailbox.example',
  city: 'Porto',
  cvName: 'ana-silva-cv.pdf',
  availability: ['Weekday evenings', 'Weekends'],
  years: 8,
  why: 'I ran the morning bar of a busy café for eight summers and miss the harbour crowd.',
  refereeName: 'Rui Costa',
  refereeEmail: 'rui.costa@cafecentral.example',
} as const

/** Delete an application, and the candidate the automation made of it first (as the admin). */
async function removeApplication(api: APIRequestContext, url: string, email: string) {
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

/** Scaffold the template into a fresh directory with `--no-demo`. */
async function scaffoldWithoutDemo(): Promise<{
  readonly dir: string
  readonly configPath: string
  readonly dataDir: string
  readonly cleanup: () => Promise<void>
}> {
  const parent = await mkdtemp(join(tmpdir(), 'sovrium-hiring-no-demo-'))
  const dir = join(parent, 'app')
  const result = await captureCliCommand('init', ['--template', 'hiring', '--no-demo', dir], {
    timeout: 60_000,
  })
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

// ── The criteria, shared by the @spec tests and the @regression steps ─────────

/** APP-TEMPLATE-HIRING-001 */
async function expectValidatesAndGuardsItsPages(page: Page, url: string): Promise<void> {
  // The template validates as shipped
  const validated = await captureCliCommand('validate', [CONFIG_PATH], { timeout: 60_000 })
  expect(validated.exitCode, validated.stderr).toBe(0)

  // The sign-in page names the app
  await page.goto(`${url}/sign-in`)
  await expect(page.getByText('Harbor & Co').first()).toBeVisible()

  // Every team page sends an anonymous visitor to sign in
  for (const path of [
    '/',
    '/candidates',
    '/candidates/board',
    '/application_responses',
    '/reference_responses',
    '/offer_acceptance_responses',
  ]) {
    const response = await fetch(`${url}${path}`, { redirect: 'manual' })
    expect(response.status, path).toBeGreaterThanOrEqual(300)
    expect(response.status, path).toBeLessThan(400)
    expect(response.headers.get('location') ?? '', path).toContain('/sign-in')
  }

  // The records API lists no candidate to an anonymous caller
  for (const table of [
    'candidates',
    'application_responses',
    'reference_responses',
    'offer_acceptance_responses',
  ]) {
    const api = await fetch(`${url}/api/tables/${table}/records`)
    expect(api.status, table).not.toBe(200)
    expect(await api.text(), table).not.toContain('mailbox.example')
  }

  // And the three forms answer anyone, with no account
  for (const [path, title] of [
    [APPLICATION, 'Apply to Harbor &amp; Co'],
    [`${REFERENCE}?candidate=1`, 'A reference for Harbor &amp; Co'],
    [`${OFFER}?candidate=1`, 'Your offer from Harbor &amp; Co'],
  ] as const) {
    const form = await fetch(`${url}${path}`)
    expect(form.status, path).toBe(200)
    expect(await form.text(), path).toContain(title)
  }
}

/** APP-TEMPLATE-HIRING-002 */
async function expectSignsInToTheSummary(page: Page, url: string, email: string): Promise<void> {
  await page.goto(`${url}/sign-in`)
  await waitForIslandReady(page, '[data-island="auth-form"]')
  // The page offers a password form and a mailed-link form: sign in with the password
  const form = page.locator('#sign-in-form')
  await form.getByLabel(/email/i).fill(email)
  await form.getByLabel(/password/i).fill(SEED_PASSWORD)
  await form.getByRole('button', { name: /sign in/i }).click()
  await expect(page).toHaveURL(`${url}/`)
  await expect(page.getByRole('heading', { level: 1, name: 'Summary' })).toBeVisible()

  // The sidebar leads to the pipeline, then to each form's answers and the form itself
  const nav = page.getByRole('navigation').first()
  for (const label of [
    'Summary',
    'Candidates',
    'Board',
    'Applications',
    'References',
    'Offer answers',
  ]) {
    await expect(nav.getByRole('link', { name: new RegExp(`^${label}`) })).toBeVisible()
  }
  // And each form a person opens herself, through the All forms page the sidebar leads to
  const allForms = nav.getByRole('link', { name: /^All forms/ })
  await expect(allForms).toHaveAttribute('href', '/all-forms')
  await allForms.click()
  await expect(page).toHaveURL(`${url}/all-forms`)
  for (const href of [APPLICATION, '/forms/book-an-interview', '/forms/barista-quiz']) {
    await expect(page.locator(`main a[href="${href}"]`), href).toHaveCount(1)
  }
}

/** APP-TEMPLATE-HIRING-003 */
async function expectSummaryFigures(page: Page, url: string): Promise<void> {
  await page.goto(`${url}/`)
  await expect(page.getByRole('heading', { level: 1, name: 'Summary' })).toBeVisible()

  // Four figures read from the seeded applications and candidates
  await expect(page.locator('[data-component-type="kpi"]')).toHaveCount(4)
  await expectFigure(page, 'Applications', '8')
  await expectFigure(page, 'Waiting for screening', '1')
  // fit scores 7+10+0+5+8+5+9+6 = 50, over 8 applications = 6.25, one decimal
  await expectFigure(page, 'Average fit score', '6.3')
  await expectFigure(page, 'Hired', '1')

  // One chart per question worth counting, across the three forms
  for (const region of [
    'Candidates by stage',
    'Applications by role',
    'Where applicants came from',
    'Would referees rehire',
  ]) {
    await expect(
      page.getByRole('region', { name: region }).locator('[data-component-type="chart"]'),
      region
    ).toHaveCount(1)
  }

  // And the latest applications, a link away from the application form
  await expect(page.getByRole('region', { name: 'Latest applications' })).toBeVisible()
  await expect(page.getByRole('link', { name: 'Open the application form' })).toHaveAttribute(
    'href',
    APPLICATION
  )
}

/** APP-TEMPLATE-HIRING-004 */
async function expectCandidatesAndStageViews(page: Page, url: string): Promise<void> {
  await page.goto(`${url}/candidates`)
  await expect(page.getByRole('heading', { level: 1, name: 'Candidates' })).toBeVisible()
  const grid = page.locator('[data-component-type="data-table"]')

  // The grid lists the eight candidates, counted under the first column
  await expect(recordRows(grid)).toHaveCount(8)
  await expect(grid.locator('tfoot')).toContainText('Candidates: 8')

  // The toolbar searches, filters by stage, exports, imports and adds
  const toolbar = page.getByRole('group', { name: 'Candidate controls' })
  await expect(toolbar.getByRole('searchbox', { name: 'Search candidates' })).toBeVisible()
  await expect(toolbar.getByRole('combobox', { name: 'Stage' })).toBeVisible()
  for (const label of ['Export CSV', 'Import CSV', 'New candidate']) {
    await expect(toolbar.getByRole('button', { name: label })).toBeVisible()
  }

  // One saved view per stage: each keeps only the candidates at that stage
  const views = page.getByRole('group', { name: 'Views' })
  await expect(views.getByRole('button', { name: 'All candidates', exact: true })).toHaveAttribute(
    'aria-pressed',
    'true'
  )
  const stages: readonly (readonly [string, readonly string[], readonly string[]])[] = [
    ['New', ['Amara Diallo'], ['Noor Haddad', 'Mateo Rossi']],
    ['Screening', ['Lena Vogt'], ['Amara Diallo']],
    ['Interview', ['Noor Haddad', 'Hugo Lambert'], ['Lena Vogt']],
    ['Reference check', ['Grace Mensah'], ['Hugo Lambert']],
    ['Offer', ['Tomás Ferreira'], ['Mateo Rossi', 'Yuki Tanaka']],
  ]
  for (const [view, kept, left] of stages) {
    await views.getByRole('button', { name: view, exact: true }).click()
    await expect(views.getByRole('button', { name: view, exact: true })).toHaveAttribute(
      'aria-pressed',
      'true'
    )
    await expect(recordRows(grid), view).toHaveCount(kept.length)
    for (const name of kept) await expect(grid, `${view} keeps ${name}`).toContainText(name)
    for (const name of left) await expect(grid, `${view} leaves ${name}`).not.toContainText(name)
  }

  // By role groups the candidates under each role
  await views.getByRole('button', { name: 'By role', exact: true }).click()
  await expect(grid).toContainText('Barista (3)')
  await expect(grid).toContainText('Weekend server (2)')
}

/** APP-TEMPLATE-HIRING-005 */
async function expectApplicationJoinsThePipeline(
  page: Page,
  candidate: Page,
  url: string
): Promise<void> {
  // A stranger, signed out, opens the opening's link: the role is chosen, the source is not asked
  const opened = await candidate.goto(`${url}${APPLICATION}?role=Shift%20lead&source=flyer`)
  expect(opened?.status()).toBe(200)
  await pressStartIfWelcomed(candidate)
  const step = activeStep(candidate)
  await expect(candidate.locator('[data-step="you"][data-step-active="true"]')).toBeVisible()
  await step.locator('[name="full_name"]').fill(APPLICANT.name)
  await step.locator('[name="email"]').fill(APPLICANT.email)
  await fillWhereSheLives(step, APPLICANT.city)
  // The CV, asked on the first step
  await step.locator('input[type="file"][name="cv"]').setInputFiles({
    name: APPLICANT.cvName,
    mimeType: 'application/pdf',
    buffer: Buffer.from('%PDF-1.4\n% Ana Silva, curriculum vitae\n%%EOF\n'),
  })
  await expect(step).toContainText(APPLICANT.cvName)
  await nextTo(candidate, 'role')

  // The role arrives already chosen from the link
  await expect(choiceTrigger(candidate, 'role')).toContainText('Shift lead')
  await pickAvailability(candidate, APPLICANT.availability)
  await nextTo(candidate, 'experience')

  // The years are asked only once the café experience is ticked
  const years = activeStep(candidate).getByLabel('For how many years?')
  await expect(years).toBeHidden()
  await activeStep(candidate)
    .getByRole('checkbox', { name: /worked in a café or a restaurant/ })
    .check()
  await expect(years).toBeVisible()
  await years.fill(String(APPLICANT.years))
  await activeStep(candidate).locator('[name="why_us"]').fill(APPLICANT.why)
  await nextTo(candidate, 'reference')

  // The source is never asked: it rides as a hidden value
  await expect(activeStep(candidate).locator('input[type="hidden"][name="source"]')).toHaveValue(
    'flyer'
  )
  await activeStep(candidate).locator('[name="referee_name"]').fill(APPLICANT.refereeName)
  await activeStep(candidate).locator('[name="referee_email"]').fill(APPLICANT.refereeEmail)
  await pressSend(candidate, 'Send my application')
  await expect(candidate.getByRole('heading', { name: 'Thank you' })).toBeVisible()
  await expect(candidate.getByText('Your application is with the hiring team.')).toBeVisible()

  await signIn(page, url, ELISE)
  try {
    // The application holds the answers, the role and source from the link, the CV and its fit score
    await expect
      .poll(
        async () =>
          (await listRecords(page.request, url, 'application_responses')).some(
            (r) => r.fields['email'] === APPLICANT.email
          ),
        { timeout: 20_000 }
      )
      .toBe(true)
    const stored = await recordBy(page.request, url, 'application_responses', [
      'email',
      APPLICANT.email,
    ])
    expect(stored.fields['full_name']).toBe(APPLICANT.name)
    expect(stored.fields['role']).toBe('Shift lead')
    expect(stored.fields['source']).toBe('flyer')
    expect(stored.fields['availability']).toEqual(APPLICANT.availability)
    expect(stored.fields['worked_in_cafe']).toBe(true)
    expect(Number(stored.fields['years_experience'])).toBe(APPLICANT.years)
    expect(JSON.stringify(stored.fields['cv'])).toContain(APPLICANT.cvName)
    // 4 for café experience, plus the years capped at 6
    expect(Number(stored.fields['fit_score'])).toBe(10)

    // And the automation adds the candidate to the pipeline as New, linked to the application
    await expect
      .poll(
        async () => {
          const added = (await listRecords(page.request, url, 'candidates')).find(
            (r) => r.fields['email'] === APPLICANT.email
          )
          return added === undefined
            ? null
            : {
                stage: added.fields['stage'],
                role: added.fields['role'],
                source: added.fields['source'],
                referee: added.fields['referee_email'],
                application: linkedId(added.fields['application']),
              }
        },
        { timeout: 30_000 }
      )
      .toEqual({
        stage: 'New',
        role: 'Shift lead',
        source: 'flyer',
        referee: APPLICANT.refereeEmail,
        application: String(stored.id),
      })
  } finally {
    // Cleanup as the admin, so the other criteria sharing this app read the seed
    await removeApplication(page.request, url, APPLICANT.email)
  }
}

/** APP-TEMPLATE-HIRING-006 */
async function expectReferenceCheckEmailsTheReferee(app: BootedApp): Promise<void> {
  const elise = await apiAs(app.url, ELISE)
  const lena = await recordBy(elise, app.url, 'candidates', ['full_name', 'Lena Vogt'])
  try {
    // Nothing has been sent about Lena before she reaches Reference check
    expect(app.output()).not.toContain('A reference for Lena Vogt')

    // Lena, at Screening, is moved on to Reference check
    await setStage(elise, app.url, lena.id, 'Reference check')

    // With no mail server, the email to her referee is written to the server log, link included
    await expect
      .poll(() => app.output().includes('A reference for Lena Vogt'), { timeout: 30_000 })
      .toBe(true)
    const log = app.output()
    const message = log.slice(log.lastIndexOf('Email not sent'))
    expect(message).toContain('sami.rahal@lecomptoir.example')
    expect(message).toContain('A reference for Lena Vogt')
    // The link carries Lena's key alone: the key names her, so only her referee answers for her,
    // and the link shows nobody her id
    const key = /\/forms\/reference\?token=([0-9a-f-]{36})\b/.exec(message)?.[1] ?? ''
    expect(key).toMatch(UUID_V4)
    expect(message).not.toContain(`candidate=${lena.id}`)
    // The key is the link the template recorded as sent for Lena's reference
    expect(
      (await linksSentFor(elise, app.url, String(lena.id)))
        .filter((link) => link.fields['form'] === 'reference')
        .map((link) => String(link.id))
    ).toContain(key)
  } finally {
    // Back to Screening, so the other criteria sharing this app read the seed
    await setStage(elise, app.url, lena.id, 'Screening')
    await elise.dispose()
  }
}

/** APP-TEMPLATE-HIRING-007 */
async function expectReferenceLandsLinked(page: Page, referee: Page, url: string): Promise<void> {
  const elise = await apiAs(url, ELISE)
  const grace = await recordBy(elise, url, 'candidates', ['full_name', 'Grace Mensah'])
  try {
    // The referee, not signed in, opens the link the email carried: it holds Grace's key, which
    // rides hidden; the candidate is never asked
    const key = await linkKeyAs(elise, url, 'Grace Mensah', 'reference')
    await referee.goto(`${url}${REFERENCE}?token=${key}`)
    await expect(referee.locator('[data-step="you"][data-step-active="true"]')).toBeVisible()
    await expect(
      activeStep(referee).locator('input[type="hidden"][name="link_token"]')
    ).toHaveValue(key)
    await activeStep(referee).locator('[name="referee_name"]').fill('Olivier Roux')
    await activeStep(referee)
      .locator('[name="referee_email"]')
      .fill('olivier.roux@plagebleue.example')
    await pickChoice(referee, 'relationship', 'Manager')
    await pickChoice(referee, 'known_for', 'One to three years')
    await nextTo(referee, 'candidate')

    await activeStep(referee).getByRole('radio', { name: '4 of 5' }).check()

    // A referee who would rehire is not asked for a concern…
    const concern = activeStep(referee).getByLabel('What should we know?')
    await pickChoice(referee, 'would_rehire', 'Yes')
    await expect(concern).toBeHidden()

    // …one who is not sure is, and cannot send the reference without answering it
    await pickChoice(referee, 'would_rehire', 'Not sure')
    await expect(concern).toBeVisible()
    await activeStep(referee)
      .getByRole('button', { name: /^(Send the reference|Review answers)$/ })
      .click()
    await expect(activeStep(referee).getByText('This field is required')).toBeVisible()
    await expect(referee.getByRole('heading', { name: 'Thank you' })).toBeHidden()
    await concern.fill('Reliable on weekends, but asked to leave early most Fridays.')
    await pressSend(referee, 'Send the reference')
    await expect(referee.getByRole('heading', { name: 'Thank you' })).toBeVisible()

    // The reference lands linked to Grace
    await signIn(page, url, ELISE)
    await expect
      .poll(
        async () => {
          const reference = (await listRecords(page.request, url, 'reference_responses')).find(
            (r) => r.fields['referee_email'] === 'olivier.roux@plagebleue.example'
          )
          return reference === undefined
            ? null
            : {
                candidate: linkedId(reference.fields['candidate']),
                reliability: Number(reference.fields['reliability']),
                wouldRehire: reference.fields['would_rehire'],
                concern: reference.fields['rehire_concern'],
              }
        },
        { timeout: 20_000 }
      )
      .toEqual({
        candidate: String(grace.id),
        reliability: 4,
        wouldRehire: 'Not sure',
        concern: 'Reliable on weekends, but asked to leave early most Fridays.',
      })
  } finally {
    for (const reference of await listRecords(elise, url, 'reference_responses')) {
      if (reference.fields['referee_email'] === 'olivier.roux@plagebleue.example') {
        await elise.delete(`${url}/api/tables/reference_responses/records/${reference.id}`)
      }
    }
    await elise.dispose()
  }
}

/** APP-TEMPLATE-HIRING-008 */
async function expectOfferAcceptedHires(candidate: Page, url: string): Promise<void> {
  const elise = await apiAs(url, ELISE)
  const tomas = await recordBy(elise, url, 'candidates', ['full_name', 'Tomás Ferreira'])
  try {
    // Tomás, at Offer and not signed in, opens the offer link: it carries his key, nothing else
    const key = await linkKeyAs(elise, url, 'Tomás Ferreira', 'offer-acceptance')
    await candidate.goto(`${url}${OFFER}?token=${key}`)
    await expect(candidate.locator('[data-step="decision"][data-step-active="true"]')).toBeVisible()
    const start = activeStep(candidate).getByRole('textbox', { name: 'When can you start?' })
    const reason = activeStep(candidate).getByLabel('Could you tell us why? (optional)')

    // Declining asks for a reason; accepting asks for a start date and a uniform size instead
    await pickChoice(candidate, 'decision', 'Decline')
    await expect(reason).toBeVisible()
    await expect(start).toBeHidden()
    await pickChoice(candidate, 'decision', 'Accept')
    await expect(reason).toBeHidden()
    await expect(start).toBeVisible()
    await waitForIslandReady(candidate, '[data-step-active="true"] [data-island="form-field"]')
    await start.fill('12/01/2026')
    await expect(start).toHaveValue('12/01/2026')
    await pickChoice(candidate, 'uniform_size', 'L')
    await nextTo(candidate, 'confirm')
    await activeStep(candidate).locator('[name="signed_name"]').fill('Tomás Ferreira')
    await pressSend(candidate, 'Send my answer')
    await expect(candidate.getByRole('heading', { name: 'Thank you' })).toBeVisible()

    // The answer lands linked to Tomás, and the automation moves him to Hired
    await expect
      .poll(
        async () =>
          (await listRecords(elise, url, 'offer_acceptance_responses'))
            .filter((r) => r.fields['signed_name'] === 'Tomás Ferreira')
            .map((r) => ({
              candidate: linkedId(r.fields['candidate']),
              decision: r.fields['decision'],
              start: String(r.fields['start_date']).slice(0, 10),
              size: r.fields['uniform_size'],
            })),
        { timeout: 20_000 }
      )
      .toEqual([
        { candidate: String(tomas.id), decision: 'Accept', start: '2026-12-01', size: 'L' },
      ])
    await expect
      .poll(
        async () =>
          (await recordBy(elise, url, 'candidates', ['full_name', 'Tomás Ferreira'])).fields[
            'stage'
          ],
        { timeout: 30_000 }
      )
      .toBe('Hired')
  } finally {
    for (const answer of await listRecords(elise, url, 'offer_acceptance_responses')) {
      if (answer.fields['signed_name'] === 'Tomás Ferreira') {
        await elise.delete(`${url}/api/tables/offer_acceptance_responses/records/${answer.id}`)
      }
    }
    await setStage(elise, url, tomas.id, 'Offer')
    await elise.dispose()
  }
}

/** APP-TEMPLATE-HIRING-009 */
async function expectMemberCannotDelete(url: string): Promise<void> {
  const marc = await apiAs(url, MARC)
  try {
    const amara = await recordBy(marc, url, 'candidates', ['full_name', 'Amara Diallo'])

    // A member moves a candidate on and notes them…
    const edited = await marc.patch(`/api/tables/candidates/records/${amara.id}`, {
      data: { fields: { notes: 'Called back; free from next Monday.' } },
    })
    expect(edited.status()).toBe(200)

    // …but deleting a candidate or an application answers 404, never 403, and both stay
    expect((await marc.delete(`/api/tables/candidates/records/${amara.id}`)).status()).toBe(404)
    const application = await recordBy(marc, url, 'application_responses', [
      'full_name',
      'Amara Diallo',
    ])
    expect(
      (await marc.delete(`/api/tables/application_responses/records/${application.id}`)).status()
    ).toBe(404)
    expect((await listRecords(marc, url, 'candidates')).some((r) => r.id === amara.id)).toBe(true)
    expect(
      (await listRecords(marc, url, 'application_responses')).some((r) => r.id === application.id)
    ).toBe(true)

    // Put the note back, so the other criteria sharing this app read the seed
    await marc.patch(`/api/tables/candidates/records/${amara.id}`, {
      data: { fields: { notes: null } },
    })
  } finally {
    await marc.dispose()
  }
}

/** APP-TEMPLATE-HIRING-010 */
async function expectEmptyScaffoldGuides(page: Page): Promise<void> {
  const ws = await scaffoldWithoutDemo()
  try {
    // The scaffold carries no demo data and validates as it is
    expect(existsSync(join(ws.dir, 'seed')), 'the demo seed was scaffolded').toBe(false)
    const validated = await captureCliCommand('validate', [ws.configPath], { timeout: 60_000 })
    expect(validated.exitCode, validated.stderr).toBe(0)

    // It boots, and the first admin from the environment signs in
    const server = await startCliWithConfigFile(ws.configPath, {
      port: 0,
      dataDir: ws.dataDir,
      env: serverEnv(ws.dataDir),
    })
    try {
      await signIn(page, server.url, ELISE)

      // The pipeline says it is empty and where candidates come from
      await page.goto(`${server.url}/candidates`)
      await expect(page.getByText('No candidates yet.').first()).toBeVisible()
      await expect(
        page.getByText('Share the form at /forms/application', { exact: false }).first()
      ).toBeVisible()
      await expect(recordRows(page.locator('[data-component-type="data-table"]'))).toHaveCount(0)

      // Each form's answers page says what fills it
      await page.goto(`${server.url}/application_responses`)
      await expect(page.getByText('No applications yet.').first()).toBeVisible()
      await page.goto(`${server.url}/reference_responses`)
      await expect(page.getByText('No references yet.').first()).toBeVisible()
      await expect(
        page.getByText('Move a candidate to Reference check', { exact: false }).first()
      ).toBeVisible()
      await page.goto(`${server.url}/offer_acceptance_responses`)
      await expect(page.getByText('No offer answers yet.').first()).toBeVisible()

      // The summary reads zero and says what each chart waits for, rather than failing
      await page.goto(`${server.url}/`)
      await expectFigure(page, 'Applications', '0')
      await expectFigure(page, 'Hired', '0')
      await expect(
        page.getByText('Each stage fills in once applications come in.').first()
      ).toBeVisible()

      // And the three forms answer, ready for their first stranger
      for (const path of [APPLICATION, REFERENCE, OFFER]) {
        expect((await fetch(`${server.url}${path}`)).status, path).toBe(200)
      }
    } finally {
      await server.cleanup()
    }
  } finally {
    await ws.cleanup()
  }
}

/** APP-TEMPLATE-HIRING-011 */
async function expectFilloutLands(): Promise<void> {
  const vendor = await startImportVendorServer()
  const ws = await scaffoldWithoutDemo()
  try {
    // The form is fetched from the (fake) vendor into a snapshot
    const snapshot = join(ws.dir, '.sovrium-imports', 'fillout')
    const fetched = await captureCliCommand(
      'import',
      ['fetch', `fillout:${FILLOUT_FORM_ID}`, '--out', snapshot],
      { cwd: ws.dir, env: { ...vendor.env, FILLOUT_TOKEN: 'x' }, timeout: 90_000 }
    )
    expect(fetched.exitCode, fetched.stderr).toBe(0)

    // The dry run says what it would add: the form, as one page, and its table
    const env = serverEnv(ws.dataDir)
    const dryRun = await captureCliCommand('import', [snapshot, '--config', ws.configPath], {
      cwd: ws.dir,
      env,
      timeout: 90_000,
    })
    expect(dryRun.exitCode, dryRun.stderr).toBe(0)
    expect(dryRun.stdout).toContain('job_application_responses')
    expect(dryRun.stdout).toContain('job-application')

    // Written and applied, its responses are loaded
    const imported = await captureCliCommand(
      'import',
      [snapshot, '--config', ws.configPath, '--write', '--apply'],
      { cwd: ws.dir, env, timeout: 90_000 }
    )
    expect(imported.exitCode, imported.stderr).toBe(0)
    expect(imported.stdout).toContain('job_application_responses: 3 inserted')
    const validated = await captureCliCommand('validate', [ws.configPath], { timeout: 60_000 })
    expect(validated.exitCode, validated.stderr).toBe(0)

    const server = await startCliWithConfigFile(ws.configPath, {
      port: 0,
      dataDir: ws.dataDir,
      env,
    })
    try {
      // The imported form answers at its own address, beside the template's application
      expect((await fetch(`${server.url}/forms/job-application`)).status).toBe(200)
      expect((await fetch(`${server.url}${APPLICATION}`)).status).toBe(200)

      // And its three responses are in their table
      const api = await apiAs(server.url, ELISE)
      try {
        const records = await listRecords(api, server.url, 'job_application_responses')
        expect(records).toHaveLength(3)
        const text = JSON.stringify(records)
        for (const name of ['Alice', 'Bob', 'Chloe']) expect(text).toContain(name)
      } finally {
        await api.dispose()
      }
    } finally {
      await server.cleanup()
    }
  } finally {
    await ws.cleanup()
    await vendor.close()
  }
}

test.describe('US-TEMPLATE-HIRING-001: The Harbor & Co seasonal hiring demo', () => {
  let app: BootedApp | undefined

  test.beforeAll(async () => {
    test.setTimeout(180_000)
    app = await bootSeededTemplate()
  })

  test.afterAll(async () => {
    await shutdown(app)
  })

  const booted = (): BootedApp => {
    if (app === undefined) throw new Error('the template did not boot')
    return app
  }
  const url = (): string => booted().url

  test(
    'APP-TEMPLATE-HIRING-001: validates, boots, names Harbor & Co on sign-in, guards the team pages, and answers its three forms to anyone',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the template as scaffolded, booted on its seed
      // WHEN: it is validated, and its pages are requested without a session
      // THEN: it validates, the sign-in page names the app, every team page
      // redirects to sign-in, the records API lists nothing, and the application,
      // reference and offer forms answer 200
      await expectValidatesAndGuardsItsPages(page, url())
    }
  )

  test(
    'APP-TEMPLATE-HIRING-002: both seeded accounts sign in and land on the Summary, whose sidebar leads to the pipeline, each form and its answers',
    { tag: ['@spec', '@domain:templates'] },
    async ({ browser }) => {
      for (const email of [ELISE, MARC]) {
        const context = await browser.newContext()
        const page = await context.newPage()
        try {
          // GIVEN: the sign-in page
          // WHEN: a seeded account signs in with the seed password
          // THEN: it lands on the Summary, with the pipeline and the three forms in the sidebar
          await expectSignsInToTheSummary(page, url(), email)
        } finally {
          await context.close()
        }
      }
    }
  )

  test(
    'APP-TEMPLATE-HIRING-003: the Summary counts the seed: 12 applications, 3 waiting for screening, a 5.2 average fit score, 1 hired, and a chart per counted question',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: Elise, signed in
      await signIn(page, url(), ELISE)
      // WHEN: she opens the Summary
      // THEN: four figures, four charts and the latest applications
      await expectSummaryFigures(page, url())
    }
  )

  test(
    'APP-TEMPLATE-HIRING-004: the Candidates grid lists the eight candidates with a toolbar, and each stage view keeps only the candidates at that stage',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: Elise, signed in
      await signIn(page, url(), ELISE)
      // WHEN: she opens Candidates, then each stage view and By role
      // THEN: eight rows; New keeps one, Screening one, Interview two,
      // Reference check one, Offer one; By role groups them
      await expectCandidatesAndStageViews(page, url())
    }
  )

  test(
    'APP-TEMPLATE-HIRING-005: a stranger applies from a ?role=&source= link with a CV and café experience; the application keeps the role, the hidden source and a fit score of 10, and its candidate joins the pipeline as New',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page, browser }) => {
      const context = await browser.newContext()
      const candidate = await context.newPage()
      try {
        // GIVEN: a signed-out stranger on /forms/application?role=Shift lead&source=flyer
        // WHEN: they answer each step, attach a CV, tick café experience, give 8 years and send
        // THEN: Thank you; the application stores the role, source flyer, the CV and fit
        // score 10; a candidate with that email is New, linked to the application
        await expectApplicationJoinsThePipeline(page, candidate, url())
      } finally {
        await context.close()
      }
    }
  )

  test(
    "APP-TEMPLATE-HIRING-006: moving a candidate to Reference check emails their referee the reference form, its link carrying the candidate's key and not her id, written to the log with no mail server",
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: Lena Vogt at Screening, and no SMTP server configured
      // WHEN: Elise moves her to Reference check
      // THEN: the server log holds the email to her referee, its subject naming
      // Lena and the link /forms/reference?token=<her key>, with no candidate id in it
      await expectReferenceCheckEmailsTheReferee(booted())
    }
  )

  test(
    'APP-TEMPLATE-HIRING-007: a referee who is not signed in, opening the link mailed for a candidate (/forms/reference?token=<key>), is asked for a concern only when not sure they would rehire, and the reference lands linked to that candidate',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page, browser }) => {
      const context = await browser.newContext()
      const referee = await context.newPage()
      try {
        // GIVEN: a signed-out referee on the reference link mailed for Grace Mensah, carrying her key
        // WHEN: they answer "Yes", then "Not sure", try to send without the concern, then give it
        // THEN: the concern is hidden for Yes, shown and required for Not sure; the
        // reference is stored linked to Grace, reliability 4, with the concern
        await expectReferenceLandsLinked(page, referee, url())
      } finally {
        await context.close()
      }
    }
  )

  test(
    'APP-TEMPLATE-HIRING-008: a candidate who is not signed in, accepting an offer from the link mailed to her (/forms/offer-acceptance?token=<key>), gives a start date and a uniform size, and moves to Hired',
    { tag: ['@spec', '@domain:templates'] },
    async ({ browser }) => {
      const context = await browser.newContext()
      const candidate = await context.newPage()
      try {
        // GIVEN: Tomás Ferreira at Offer, signed out, on the offer link carrying his key
        // WHEN: he picks Decline then Accept, gives a start date and a size, signs and sends
        // THEN: Decline asks a reason, Accept a start date; the answer lands linked to
        // him, and the automation moves him to Hired
        await expectOfferAcceptedHires(candidate, url())
      } finally {
        await context.close()
      }
    }
  )

  test(
    'APP-TEMPLATE-HIRING-009: a member notes a candidate but cannot delete a candidate or an application: the request answers 404 and both stay',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: Marc, a member, and a candidate and an application he can read
      // WHEN: he edits the candidate's notes, then tries to delete each
      // THEN: the edit is accepted, both deletes answer 404, and both records are still there
      await expectMemberCannotDelete(url())
    }
  )
})

test.describe('US-TEMPLATE-HIRING-001: starting empty, and bringing a Fillout form', () => {
  test(
    'APP-TEMPLATE-HIRING-010: the --no-demo scaffold validates, boots, says each page is empty and what fills it, and its three forms answer',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      test.setTimeout(180_000)
      // GIVEN: the template scaffolded with sovrium init --template hiring --no-demo
      // WHEN: it is validated and started, and the admin opens each page
      // THEN: no seed was scaffolded, it validates, each page shows its empty message,
      // the summary reads zero with its charts' empty messages, and the forms answer 200
      await expectEmptyScaffoldGuides(page)
    }
  )

  test(
    'APP-TEMPLATE-HIRING-011: a Fillout form fetched and imported into the empty scaffold with --write --apply answers at its own address, its responses loaded, beside the template application',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      test.setTimeout(240_000)
      // GIVEN: the --no-demo scaffold, and the sandbox form served by the fake vendor
      // WHEN: sovrium import fetch fillout:<formId>, a dry run, then --write --apply, then start
      // THEN: the dry run names the form and its table, 3 responses are inserted,
      // /forms/job-application answers, the records API lists the three, and the
      // template's own application still answers
      await expectFilloutLands()
    }
  )
})

test.describe('the storyline', () => {
  let storyApp: BootedApp | undefined

  test.beforeAll(async () => {
    test.setTimeout(180_000)
    storyApp = await bootSeededTemplate()
  })

  test.afterAll(async () => {
    await shutdown(storyApp)
  })

  const booted = (): BootedApp => {
    if (storyApp === undefined) throw new Error('the template did not boot')
    return storyApp
  }
  const url = (): string => booted().url

  test(
    'APP-TEMPLATE-HIRING-REGRESSION: the Harbor & Co hiring storyline runs end to end, then starts empty and imports a Fillout form',
    { tag: ['@regression', '@domain:templates'] },
    async ({ page, browser }) => {
      test.setTimeout(600_000)

      await test.step('APP-TEMPLATE-HIRING-001: validates, guards its pages, answers its forms', async () => {
        await expectValidatesAndGuardsItsPages(page, url())
      })

      await test.step('APP-TEMPLATE-HIRING-002: Elise signs in to the Summary', async () => {
        await expectSignsInToTheSummary(page, url(), ELISE)
      })

      await test.step('APP-TEMPLATE-HIRING-003: the Summary figures', async () => {
        await expectSummaryFigures(page, url())
      })

      await test.step('APP-TEMPLATE-HIRING-004: candidates and their stage views', async () => {
        await expectCandidatesAndStageViews(page, url())
      })

      await test.step('APP-TEMPLATE-HIRING-005: a stranger applies and joins the pipeline', async () => {
        const context = await browser.newContext()
        try {
          await expectApplicationJoinsThePipeline(page, await context.newPage(), url())
        } finally {
          await context.close()
        }
      })

      await test.step('APP-TEMPLATE-HIRING-006: Reference check emails the referee', async () => {
        await expectReferenceCheckEmailsTheReferee(booted())
      })

      await test.step('APP-TEMPLATE-HIRING-007: the reference lands linked to its candidate', async () => {
        const context = await browser.newContext()
        try {
          await expectReferenceLandsLinked(page, await context.newPage(), url())
        } finally {
          await context.close()
        }
      })

      await test.step('APP-TEMPLATE-HIRING-008: an accepted offer hires the candidate', async () => {
        const context = await browser.newContext()
        try {
          await expectOfferAcceptedHires(await context.newPage(), url())
        } finally {
          await context.close()
        }
      })

      await test.step('APP-TEMPLATE-HIRING-009: Marc, a member, cannot delete', async () => {
        await expectMemberCannotDelete(url())
      })

      // Reboot: the empty scaffold, its own server
      await test.step('APP-TEMPLATE-HIRING-010: the --no-demo scaffold starts empty, with guidance', async () => {
        await expectEmptyScaffoldGuides(page)
      })

      // Reboot: the empty scaffold again, with a Fillout form imported into it
      await test.step('APP-TEMPLATE-HIRING-011: a Fillout form lands', async () => {
        await expectFilloutLands()
      })
    }
  )
})
