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
import { captureCliCommand, startCliWithConfigFile } from '@/specs/fixtures/cli'
import { expect, test } from '@/specs/fixtures/hermetic'
import { startImportVendorServer } from '@/specs/fixtures/import-vendor-server'
import { waitForIslandReady } from '@/specs/fixtures/island'
import { templateConfig } from '@/specs/fixtures/templates'
import { apiAs, signIn } from './northlight'
import type { CliServerResult } from '@/specs/fixtures/types'
import type { APIRequestContext, Locator, Page } from '@playwright/test'

/**
 * E2E Tests for the survey template (the Northlight demo)
 *
 * Source: docs/user-stories/template-apps/survey/stories.md
 *
 * These specs boot the template's own `app.yaml`, seed it from its own `seed/`
 * with `--today 2026-11-09`, and sign in with the accounts that seed creates.
 * They assert the template's CONFIGURATION — its public survey, its rule on
 * the email question, its hidden source field, its score, its summary, its
 * views and its automation — never a platform primitive on its own: that a
 * multi-step form advances, a formula computes or a chart counts is proven by
 * the platform's own specs; here it is proven that this template wires them
 * where its storyline needs them.
 *
 * Two criteria scaffold the template instead of booting it in place: the empty
 * scaffold (`sovrium init --template survey --no-demo`) and the "my survey
 * lands" proof, which imports the pinned Typeform sandbox form from the fake
 * vendor server into that empty scaffold. No spec calls a real vendor API.
 */

const CONFIG_PATH = templateConfig('survey')

/** The seed's "today": every interview slot in `seed/` is counted from it (a Monday). */
const SEED_DAY = '2026-11-09'
const SEED_CLOCK = new Date('2026-11-09T10:00:00')

const SEED_PASSWORD = 'Northlight-Demo-Password-2026'
const IRIS = 'iris.okafor@northlight.example'
const KOFI = 'kofi.mensah@northlight.example'

/** Any Typeform form id: the fake vendor server answers the sandbox capture for all of them. */
const TYPEFORM_FORM_ID = 'lT4Z3j'

const SURVEY = '/forms/research-survey'

interface BootedApp {
  readonly server: CliServerResult
  readonly url: string
  readonly dataDir: string
}

/** The server environment of a booted copy: its own data, Iris as the first admin. */
const serverEnv = (dataDir: string): Record<string, string> => ({
  SOVRIUM_DATA_DIR: dataDir,
  DATABASE_URL: `file:${join(dataDir, 'database.db')}`,
  AUTH_SECRET: 'survey-spec-auth-secret-0123',
  AUTH_ADMIN_EMAIL: IRIS,
  AUTH_ADMIN_PASSWORD: SEED_PASSWORD,
  AUTH_ADMIN_NAME: 'Iris Okafor',
  SOVRIUM_SEED_PASSWORD: SEED_PASSWORD,
  // The harness's own sign-in window (specs/fixtures/server.ts), so the criteria sharing a
  // booted copy never meet the production one-minute window on a quiet machine
  RATE_LIMIT_WINDOW_SECONDS: '10',
})

/**
 * Seed a private copy of the template's database, then boot the template on it.
 * The template closes sign-up, so its first administrator comes from
 * `AUTH_ADMIN_*`, exactly as the scaffolded `.env.example` says.
 */
async function bootSeededTemplate(): Promise<BootedApp> {
  const dataDir = await mkdtemp(join(tmpdir(), 'sovrium-template-survey-'))
  const env = serverEnv(dataDir)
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

async function shutdown(app: BootedApp | undefined): Promise<void> {
  if (app === undefined) return
  await app.server.cleanup()
  await rm(app.dataDir, { recursive: true, force: true })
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

// ── The survey, answered as a respondent answers it ───────────────────────────

/** The survey's step on screen. */
const activeStep = (page: Page): Locator => page.locator('[data-step-active="true"]')

/** Press Next and wait until the survey shows the step `id`. */
async function nextTo(page: Page, id: string): Promise<void> {
  await activeStep(page).getByRole('button', { name: 'Next', exact: true }).click()
  await expect(page.locator(`[data-step="${id}"][data-step-active="true"]`)).toBeVisible()
}

/** Pick one answer of a choice question (a Select). */
async function pickChoice(page: Page, name: string, label: string): Promise<void> {
  const trigger = activeStep(page).locator(`[role="combobox"][data-name="${name}"]`)
  await expect(trigger).toBeEnabled()
  await trigger.click()
  await page.getByRole('option', { name: label, exact: true }).click()
  await expect(trigger).toContainText(label)
}

/** Pick several answers of the multi-select question, one after the other. */
async function pickMethods(page: Page, labels: readonly string[]): Promise<void> {
  const input = page.getByRole('combobox', { name: 'Which methods do you use?' })
  await waitForIslandReady(page, '[data-step-active="true"] [data-island="select"]')
  for (const label of labels) {
    if ((await page.getByRole('listbox').count()) === 0) await input.click()
    await page.getByRole('option', { name: label, exact: true }).click()
  }
  await page.keyboard.press('Escape')
  // The list animates out: wait until it is closed, so the next click lands on the step
  await expect(page.getByRole('listbox')).toHaveCount(0)
  for (const label of labels) {
    await expect(
      activeStep(page).locator(`input[type="hidden"][name="methods"][value="${label}"]`)
    ).toHaveCount(1)
  }
}

interface SurveyAnswers {
  readonly role: string
  readonly teamSize: string
  readonly frequency: number
  readonly methods: readonly string[]
  readonly pain: string
  readonly satisfaction: number
  readonly recommend: number
  /** The address given to the follow-up question; absent means "no interview". */
  readonly volunteerEmail?: string
  /** The name a volunteer gives beside her address. */
  readonly volunteerName?: string
}

/**
 * Answer the questions a respondent answers, up to the interview question. The
 * date of the last study, the interview setting, the ranking and the tools grid
 * are optional, so they are passed unanswered.
 */
async function answerUpToThePanelQuestion(page: Page, answers: SurveyAnswers): Promise<void> {
  await expect(page.locator('[data-step="role"][data-step-active="true"]')).toBeVisible()
  await pickChoice(page, 'role', answers.role)
  await nextTo(page, 'team-size')
  await pickChoice(page, 'team_size', answers.teamSize)
  await nextTo(page, 'frequency')
  // The frequency is a scale of seven numbers, 1 to 7
  await activeStep(page)
    .getByRole('radio', { name: String(answers.frequency), exact: true })
    .check()
  await nextTo(page, 'last-study')
  await nextTo(page, 'methods')
  await pickMethods(page, answers.methods)
  await nextTo(page, 'setting')
  await nextTo(page, 'priorities')
  await nextTo(page, 'tools')
  await nextTo(page, 'pain')
  await activeStep(page).locator('[name="biggest_pain"]').fill(answers.pain)
  await nextTo(page, 'satisfaction')
  await activeStep(page)
    .getByRole('radio', { name: `${answers.satisfaction} of 5` })
    .check()
  await nextTo(page, 'recommend')
  // The recommendation is a scale of eleven numbers, 0 to 10
  await activeStep(page)
    .getByRole('radio', { name: String(answers.recommend), exact: true })
    .check()
  await nextTo(page, 'panel')
}

/** Delete a response, and its panelist first when it has one (as the admin). */
async function removeResponse(api: APIRequestContext, url: string, pain: string): Promise<void> {
  const response = (await listRecords(api, url, 'research_survey_responses')).find(
    (r) => r.fields['biggest_pain'] === pain
  )
  if (response === undefined) return
  for (const panelist of await listRecords(api, url, 'panel')) {
    if (String(panelist.fields['response']) === String(response.id)) {
      await api.delete(`${url}/api/tables/panel/records/${panelist.id}`)
    }
  }
  await api.delete(`${url}/api/tables/research_survey_responses/records/${response.id}`)
}

/** Scaffold the template into a fresh directory with `--no-demo`. */
async function scaffoldWithoutDemo(): Promise<{
  readonly dir: string
  readonly configPath: string
  readonly dataDir: string
  readonly cleanup: () => Promise<void>
}> {
  const parent = await mkdtemp(join(tmpdir(), 'sovrium-survey-no-demo-'))
  const dir = join(parent, 'app')
  const result = await captureCliCommand('init', ['--template', 'survey', '--no-demo', dir], {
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

/** APP-TEMPLATE-SURVEY-001 */
async function expectValidatesAndGuardsItsPages(page: Page, url: string): Promise<void> {
  // The template validates as shipped
  const validated = await captureCliCommand('validate', [CONFIG_PATH], { timeout: 60_000 })
  expect(validated.exitCode, validated.stderr).toBe(0)

  // The sign-in page names the app
  await page.goto(`${url}/sign-in`)
  await expect(page.getByText('Northlight').first()).toBeVisible()

  // Every team page sends an anonymous visitor to sign in
  for (const path of ['/', '/research_survey_responses', '/panel', '/panel/calendar']) {
    const response = await fetch(`${url}${path}`, { redirect: 'manual' })
    expect(response.status, path).toBeGreaterThanOrEqual(300)
    expect(response.status, path).toBeLessThan(400)
    expect(response.headers.get('location') ?? '', path).toContain('/sign-in')
  }

  // The records API lists no answer to an anonymous caller
  for (const table of ['research_survey_responses', 'panel']) {
    const api = await fetch(`${url}/api/tables/${table}/records`)
    expect(api.status, table).not.toBe(200)
    expect(await api.text(), table).not.toContain('harbourline.example')
  }

  // And the survey itself answers anyone, with no account
  const survey = await fetch(`${url}${SURVEY}`)
  expect(survey.status).toBe(200)
  expect(await survey.text()).toContain('How does your team run research?')
}

/** APP-TEMPLATE-SURVEY-002 */
async function expectSignsInToTheSummary(page: Page, url: string, email: string): Promise<void> {
  await page.goto(`${url}/sign-in`)
  await waitForIslandReady(page, '[data-island="auth-form"]')
  await page.getByLabel(/email/i).fill(email)
  await page.getByLabel(/password/i).fill(SEED_PASSWORD)
  await page.getByRole('button', { name: /sign in/i }).click()
  await expect(page).toHaveURL(`${url}/`)
  await expect(page.getByRole('heading', { level: 1, name: 'Summary' })).toBeVisible()

  // The sidebar leads to the responses, the forms, the study page placing the survey, the
  // panel, its calendar and the bookings
  const nav = page.getByRole('navigation').first()
  for (const label of [
    'Summary',
    'Responses',
    'All forms',
    'Study page',
    'Panelists',
    'Interviews',
    'Bookings',
  ]) {
    await expect(nav.getByRole('link', { name: new RegExp(`^${label}`) })).toBeVisible()
  }
  await expect(nav.getByRole('link', { name: 'Study page' })).toHaveAttribute('href', '/study')
}

/** APP-TEMPLATE-SURVEY-003 */
async function expectSummaryFigures(page: Page, url: string): Promise<void> {
  await page.goto(`${url}/`)
  await expect(page.getByRole('heading', { level: 1, name: 'Summary' })).toBeVisible()

  // Four figures read from the six seeded responses, beside the three of the funnel
  const funnel = page.getByRole('region', { name: 'From response to interview' })
  await expect(funnel.locator('[data-component-type="kpi"]')).toHaveCount(3)
  await expect(page.locator('[data-component-type="kpi"]')).toHaveCount(7)
  await expectFigure(page, 'Responses', '6')
  // satisfaction 20 / 6 = 3.33, one decimal
  await expectFigure(page, 'Average satisfaction', '3.3')
  // likely to recommend 44 / 6 = 7.33, one decimal
  await expectFigure(page, 'Likely to recommend', '7.3')
  await expectFigure(page, 'Joined the panel', '4')

  // One chart per question worth counting
  for (const region of [
    'Responses by role',
    'Responses by team size',
    'Likely to recommend, 0 to 10',
    'Where respondents came from',
  ]) {
    await expect(
      page.getByRole('region', { name: region }).locator('[data-component-type="chart"]'),
      region
    ).toHaveCount(1)
  }

  // The written answers to the open question, and only written ones
  const hardest = page.getByRole('region', { name: 'What makes research hardest' })
  await expect(hardest).toContainText('No time between releases.')
  await expect(hardest).toContainText('Turning ten interviews into one decision.')
}

/** APP-TEMPLATE-SURVEY-004 */
async function expectResponsesAndViews(page: Page, url: string): Promise<void> {
  await page.goto(`${url}/research_survey_responses`)
  await expect(page.getByRole('heading', { level: 1, name: 'Responses' })).toBeVisible()
  const grid = page.locator('[data-component-type="data-table"]')

  // The grid lists the six responses, counted under the first column
  await expect(recordRows(grid)).toHaveCount(6)
  await expect(grid.locator('tfoot')).toContainText('Responses: 6')

  // The toolbar searches, filters by role, exports, imports and adds
  const toolbar = page.getByRole('group', { name: 'Response controls' })
  await expect(toolbar.getByRole('searchbox', { name: 'Search responses' })).toBeVisible()
  await expect(toolbar.getByRole('combobox', { name: 'Role' })).toBeVisible()
  for (const label of ['Export CSV', 'Import CSV', 'New response']) {
    await expect(toolbar.getByRole('button', { name: label })).toBeVisible()
  }

  // The Views switcher: All responses by default, Joined the panel keeps the four volunteers
  const views = page.getByRole('group', { name: 'Views' })
  await expect(views.getByRole('button', { name: 'All responses', exact: true })).toHaveAttribute(
    'aria-pressed',
    'true'
  )
  // A view is pressed again while its island has not attached the handler yet (pressing it twice keeps it)
  await expect(async () => {
    await views
      .getByRole('button', { name: 'Joined the panel', exact: true })
      .click({ timeout: 2000 })
    await expect(recordRows(grid)).toHaveCount(4, { timeout: 2000 })
  }).toPass({ timeout: 30_000 })
  await expect(grid).toContainText('maya.lindgren@harbourline.example')
  await expect(grid).not.toContainText('Analytics')

  // By role groups the responses under each role
  await views.getByRole('button', { name: 'By role', exact: true }).click()
  await expect(views.getByRole('button', { name: 'By role', exact: true })).toHaveAttribute(
    'aria-pressed',
    'true'
  )
  await expect(grid).toContainText('Product designer (1)')
  await expect(grid).toContainText('UX researcher (2)')
}

/** APP-TEMPLATE-SURVEY-005 */
async function expectPanelAndInterviews(page: Page, url: string): Promise<void> {
  await page.goto(`${url}/panel`)
  await expect(page.getByRole('heading', { level: 1, name: 'Panelists' })).toBeVisible()
  const grid = page.locator('[data-component-type="data-table"]')
  await expect(recordRows(grid)).toHaveCount(4)

  const views = page.getByRole('group', { name: 'Views' })
  await expect(views.getByRole('button', { name: 'All panelists', exact: true })).toHaveAttribute(
    'aria-pressed',
    'true'
  )
  await expect(async () => {
    await views.getByRole('button', { name: 'By status', exact: true }).click({ timeout: 2000 })
    await expect(grid).toContainText('Scheduled (2)', { timeout: 2000 })
  }).toPass({ timeout: 30_000 })
  await expect(grid).toContainText('Invited (1)')

  // The Interviews calendar opens on the seed day's month, every interview with a slot on it
  await page.clock.setFixedTime(SEED_CLOCK)
  await page.goto(`${url}/panel/calendar`)
  await expect(page.getByRole('heading', { level: 1, name: 'Interviews' })).toBeVisible()
  const calendar = page.locator('[data-component-type="event-calendar"]')
  await expect(calendar.locator('.sv-calendar-title')).toContainText('November 2026')
  // Each interview is labelled by the panelist's name
  for (const name of ['Maya Lindgren', 'Luca Ferri', 'Tomas Reyes']) {
    await expect(calendar, name).toContainText(name)
  }
  // A panelist still waiting for a slot is not on it
  await expect(calendar).not.toContainText('Hana Sato')
}

const VOLUNTEER: SurveyAnswers = {
  role: 'UX researcher',
  teamSize: '21–100',
  frequency: 5,
  methods: ['Interviews', 'Usability tests'],
  pain: 'Our interview notes never reach the roadmap meeting.',
  satisfaction: 4,
  recommend: 9,
  volunteerEmail: 'sam.ito@quietfield.example',
  volunteerName: 'Sam Ito',
}

/** APP-TEMPLATE-SURVEY-006 */
async function expectVolunteerLandsOnThePanel(
  page: Page,
  respondent: Page,
  url: string
): Promise<void> {
  // A stranger, signed out, opens the survey from the community link, whose page answers here
  await respondent.route('https://community.northlight.example/**', (route) =>
    route.fulfill({ status: 200, body: 'community' })
  )
  const opened = await respondent.goto(`${url}${SURVEY}?utm_source=community`)
  expect(opened?.status()).toBe(200)
  await answerUpToThePanelQuestion(respondent, VOLUNTEER)

  // Saying yes to the interview brings her name and email questions, in place on the same step
  const email = activeStep(respondent).getByLabel(/Where can we reach you/)
  const name = activeStep(respondent).getByLabel('Your name')
  await expect(email).toBeHidden()
  await activeStep(respondent)
    .getByRole('checkbox', { name: /follow-up interview/ })
    .check()
  await expect(email).toBeVisible()
  await name.fill(VOLUNTEER.volunteerName ?? '')
  await email.fill(VOLUNTEER.volunteerEmail ?? '')
  // The consent is asked on the same step, and optional; this step is the last, and it sends.
  // The community ending takes her back to the community page
  await activeStep(respondent).getByRole('button', { name: 'Send my answers', exact: true }).click()
  await respondent.waitForURL(/^https:\/\/community\.northlight\.example\//)

  // The response holds every answer, the source of the link and its score
  await signIn(page, url, IRIS)
  try {
    await expect
      .poll(
        async () =>
          (await listRecords(page.request, url, 'research_survey_responses')).some(
            (r) => r.fields['biggest_pain'] === VOLUNTEER.pain
          ),
        { timeout: 20_000 }
      )
      .toBe(true)
    const stored = await recordBy(page.request, url, 'research_survey_responses', [
      'biggest_pain',
      VOLUNTEER.pain,
    ])
    expect(stored.fields['role']).toBe('UX researcher')
    expect(stored.fields['team_size']).toBe('21–100')
    expect(Number(stored.fields['research_frequency'])).toBe(5)
    expect(stored.fields['methods']).toEqual(['Interviews', 'Usability tests'])
    expect(Number(stored.fields['satisfaction'])).toBe(4)
    expect(Number(stored.fields['likely_to_recommend'])).toBe(9)
    expect(stored.fields['join_panel']).toBe(true)
    expect(stored.fields['email']).toBe(VOLUNTEER.volunteerEmail)
    expect(stored.fields['volunteer_name']).toBe(VOLUNTEER.volunteerName)
    expect(stored.fields['utm_source']).toBe('community')
    // research frequency + 2 × satisfaction = 5 + 8
    expect(Number(stored.fields['score'])).toBe(13)

    // And the automation adds the volunteer to the panel, as Invited, linked to the response
    await expect
      .poll(
        async () => {
          const panelist = (await listRecords(page.request, url, 'panel')).find(
            (r) => r.fields['email'] === VOLUNTEER.volunteerEmail
          )
          return panelist === undefined
            ? null
            : { status: panelist.fields['status'], response: String(panelist.fields['response']) }
        },
        { timeout: 30_000 }
      )
      .toEqual({ status: 'Invited', response: String(stored.id) })
  } finally {
    // Cleanup as the admin, so the other criteria sharing this app read the seed
    await removeResponse(page.request, url, VOLUNTEER.pain)
  }
}

const NO_INTERVIEW: SurveyAnswers = {
  role: 'Engineer',
  teamSize: '1–5',
  frequency: 2,
  methods: ['Analytics'],
  pain: 'Nobody owns research between releases.',
  satisfaction: 2,
  recommend: 4,
}

/** APP-TEMPLATE-SURVEY-007 */
async function expectNoVolunteerSkipsTheEmail(
  page: Page,
  respondent: Page,
  url: string
): Promise<void> {
  await respondent.goto(`${url}${SURVEY}?utm_source=newsletter`)
  await answerUpToThePanelQuestion(respondent, NO_INTERVIEW)

  // Leaving the interview question unticked, the survey ends on this step: the email is never asked
  await expect(
    activeStep(respondent).getByRole('checkbox', { name: /follow-up interview/ })
  ).not.toBeChecked()
  await expect(activeStep(respondent).getByLabel(/Where can we reach you/)).toBeHidden()
  // The panel is the last step for everyone: a decliner sends her answers from it
  await activeStep(respondent).getByRole('button', { name: 'Send my answers', exact: true }).click()
  await expect(respondent.getByRole('heading', { name: 'Thanks for your time' })).toBeVisible()

  // The response is stored without an email, and nobody joins the panel
  await signIn(page, url, IRIS)
  try {
    await expect
      .poll(
        async () =>
          (await listRecords(page.request, url, 'research_survey_responses')).find(
            (r) => r.fields['biggest_pain'] === NO_INTERVIEW.pain
          )?.fields['utm_source'] ?? null,
        { timeout: 20_000 }
      )
      .toBe('newsletter')
    const stored = await recordBy(page.request, url, 'research_survey_responses', [
      'biggest_pain',
      NO_INTERVIEW.pain,
    ])
    expect(stored.fields['join_panel'] ?? false).toBe(false)
    expect(stored.fields['email'] ?? null).toBeNull()
    expect(Number(stored.fields['score'])).toBe(6)
    // The panel still holds the four seeded volunteers, none more
    await expect.poll(async () => (await listRecords(page.request, url, 'panel')).length).toBe(4)
  } finally {
    await removeResponse(page.request, url, NO_INTERVIEW.pain)
  }
}

/** APP-TEMPLATE-SURVEY-008 */
async function expectMemberCannotDelete(url: string): Promise<void> {
  const kofi = await apiAs(url, KOFI)
  try {
    const panelist = await recordBy(kofi, url, 'panel', ['email', 'hana.sato@meridianbank.example'])

    // A member books an interview for a panelist…
    const edited = await kofi.patch(`/api/tables/panel/records/${panelist.id}`, {
      data: { fields: { notes: 'Prefers mornings.' } },
    })
    expect(edited.status()).toBe(200)

    // …but deleting a panelist or a response answers 404, never 403, and both stay
    expect((await kofi.delete(`/api/tables/panel/records/${panelist.id}`)).status()).toBe(404)
    const response = await recordBy(kofi, url, 'research_survey_responses', [
      'email',
      'hana.sato@meridianbank.example',
    ])
    expect(
      (await kofi.delete(`/api/tables/research_survey_responses/records/${response.id}`)).status()
    ).toBe(404)
    expect((await listRecords(kofi, url, 'panel')).some((r) => r.id === panelist.id)).toBe(true)
    expect(
      (await listRecords(kofi, url, 'research_survey_responses')).some((r) => r.id === response.id)
    ).toBe(true)

    // Put the note back, so the other criteria sharing this app read the seed
    await kofi.patch(`/api/tables/panel/records/${panelist.id}`, {
      data: { fields: { notes: null } },
    })
  } finally {
    await kofi.dispose()
  }
}

/** APP-TEMPLATE-SURVEY-009 */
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
      await signIn(page, server.url, IRIS)

      // The responses grid says it is empty and where answers come from
      await page.goto(`${server.url}/research_survey_responses`)
      await expect(page.getByText('No responses yet.').first()).toBeVisible()
      await expect(
        page.getByText('Share the survey at /forms/research-survey', { exact: false }).first()
      ).toBeVisible()
      await expect(recordRows(page.locator('[data-component-type="data-table"]'))).toHaveCount(0)

      // The panel says nobody is on it yet
      await page.goto(`${server.url}/panel`)
      await expect(page.getByText('Nobody on the panel yet.').first()).toBeVisible()

      // The summary reads zero and says what each chart waits for, rather than failing
      await page.goto(`${server.url}/`)
      await expectFigure(page, 'Responses', '0')
      await expect(
        page.getByText('Each role appears here once someone answers.').first()
      ).toBeVisible()

      // And the survey answers, ready for its first respondent
      const survey = await fetch(`${server.url}${SURVEY}`)
      expect(survey.status).toBe(200)
    } finally {
      await server.cleanup()
    }
  } finally {
    await ws.cleanup()
  }
}

/** APP-TEMPLATE-SURVEY-010 */
async function expectTypeformLands(): Promise<void> {
  const vendor = await startImportVendorServer()
  const ws = await scaffoldWithoutDemo()
  try {
    // The form is fetched from the (fake) vendor into a snapshot
    const snapshot = join(ws.dir, '.sovrium-imports', 'typeform')
    const fetched = await captureCliCommand(
      'import',
      ['fetch', `typeform:${TYPEFORM_FORM_ID}`, '--out', snapshot],
      { cwd: ws.dir, env: { ...vendor.env, TYPEFORM_TOKEN: 'x' }, timeout: 90_000 }
    )
    expect(fetched.exitCode, fetched.stderr).toBe(0)

    // The dry run says what it would add: the form and the table its answers land in
    const env = serverEnv(ws.dataDir)
    const dryRun = await captureCliCommand('import', [snapshot, '--config', ws.configPath], {
      cwd: ws.dir,
      env,
      timeout: 90_000,
    })
    expect(dryRun.exitCode, dryRun.stderr).toBe(0)
    expect(dryRun.stdout).toContain('where_do_you_live_responses')
    expect(dryRun.stdout).toContain('where-do-you-live')

    // Written and applied, its responses are loaded
    const imported = await captureCliCommand(
      'import',
      [snapshot, '--config', ws.configPath, '--write', '--apply'],
      { cwd: ws.dir, env, timeout: 90_000 }
    )
    expect(imported.exitCode, imported.stderr).toBe(0)
    expect(imported.stdout).toContain('where_do_you_live_responses: 4 inserted')
    const validated = await captureCliCommand('validate', [ws.configPath], { timeout: 60_000 })
    expect(validated.exitCode, validated.stderr).toBe(0)

    const server = await startCliWithConfigFile(ws.configPath, {
      port: 0,
      dataDir: ws.dataDir,
      env,
    })
    try {
      // The imported form answers at its own address, beside the template's survey
      expect((await fetch(`${server.url}/forms/where-do-you-live`)).status).toBe(200)
      expect((await fetch(`${server.url}${SURVEY}`)).status).toBe(200)

      // And its four responses are in their table
      const api = await apiAs(server.url, IRIS)
      try {
        const records = await listRecords(api, server.url, 'where_do_you_live_responses')
        expect(records).toHaveLength(4)
        const text = JSON.stringify(records)
        for (const name of ['Paolo', 'Sarah', 'Lian']) expect(text).toContain(name)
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

test.describe('US-TEMPLATE-SURVEY-001: The Northlight research survey demo', () => {
  let app: BootedApp | undefined

  test.beforeAll(async () => {
    test.setTimeout(180_000)
    app = await bootSeededTemplate()
  })

  test.afterAll(async () => {
    await shutdown(app)
  })

  const url = (): string => {
    if (app === undefined) throw new Error('the template did not boot')
    return app.url
  }

  test(
    'APP-TEMPLATE-SURVEY-001: validates, boots, names Northlight on sign-in, guards the team pages, and answers the survey to anyone',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the template as scaffolded, booted on its seed
      // WHEN: it is validated, and its pages are requested without a session
      // THEN: it validates, the sign-in page names the app, every team page
      // redirects to sign-in, the records API lists nothing, and the survey answers 200
      await expectValidatesAndGuardsItsPages(page, url())
    }
  )

  test(
    'APP-TEMPLATE-SURVEY-002: both seeded accounts sign in and land on the Summary, whose sidebar leads to the responses, the survey, the panel and the interviews',
    { tag: ['@spec', '@domain:templates'] },
    async ({ browser }) => {
      for (const email of [IRIS, KOFI]) {
        const context = await browser.newContext()
        const page = await context.newPage()
        try {
          // GIVEN: the sign-in page
          // WHEN: a seeded account signs in with the seed password
          // THEN: it lands on the Summary, with its seven sidebar entries
          await expectSignsInToTheSummary(page, url(), email)
        } finally {
          await context.close()
        }
      }
    }
  )

  test(
    'APP-TEMPLATE-SURVEY-003: the Summary counts the seeded answers: 6 responses, 3.3 satisfaction, 7.3 to recommend, 4 on the panel, a chart per counted question and the written pains',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: Iris, signed in
      await signIn(page, url(), IRIS)
      // WHEN: she opens the Summary
      // THEN: four figures, four charts and the latest written answers
      await expectSummaryFigures(page, url())
    }
  )

  test(
    'APP-TEMPLATE-SURVEY-004: the Responses grid lists the six answers with a toolbar, and its views keep the four volunteers or group by role',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: Iris, signed in
      await signIn(page, url(), IRIS)
      // WHEN: she opens Responses, then the Joined the panel and By role views
      // THEN: six rows, four volunteers, the rows grouped by role
      await expectResponsesAndViews(page, url())
    }
  )

  test(
    'APP-TEMPLATE-SURVEY-005: the Panelists grid lists the four volunteers grouped by status on demand, and the Interviews calendar opens on the month with every interview that has a slot',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: Iris, signed in, on the seed day
      await signIn(page, url(), IRIS)
      // WHEN: she opens Panelists, its By status view, then Interviews
      // THEN: four panelists, two Scheduled and one Invited, and November 2026 with its three interviews, none for a panelist without a slot
      await expectPanelAndInterviews(page, url())
    }
  )

  test(
    'APP-TEMPLATE-SURVEY-006: a respondent from a community link answers every question, volunteers and gives an email; the response keeps the source and its score, and the volunteer joins the panel as Invited',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page, browser }) => {
      const context = await browser.newContext()
      const respondent = await context.newPage()
      try {
        // GIVEN: a signed-out stranger on /forms/research-survey?utm_source=community
        // WHEN: they answer each step, say yes to the interview, give a name and an email on the same step and send
        // THEN: back on the community page; the response stores every answer, utm_source community and
        // score 13; a panelist with that email is Invited, linked to the response
        await expectVolunteerLandsOnThePanel(page, respondent, url())
      } finally {
        await context.close()
      }
    }
  )

  test(
    'APP-TEMPLATE-SURVEY-007: a respondent who does not volunteer is never asked for an email, their response is stored without one, and nobody joins the panel',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page, browser }) => {
      const context = await browser.newContext()
      const respondent = await context.newPage()
      try {
        // GIVEN: a signed-out stranger on /forms/research-survey?utm_source=newsletter
        // WHEN: they answer each step and leave the interview question unticked
        // THEN: the survey ends on Thanks for your time from the interview step, never showing the email; the response
        // has no email and score 6; the panel still holds four people
        await expectNoVolunteerSkipsTheEmail(page, respondent, url())
      } finally {
        await context.close()
      }
    }
  )

  test(
    'APP-TEMPLATE-SURVEY-008: a member notes a panelist but cannot delete a panelist or a response: the request answers 404 and both stay',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: Kofi, a member, and a panelist and a response he can read
      // WHEN: he edits the panelist's notes, then tries to delete each
      // THEN: the edit is accepted, both deletes answer 404, and both records are still there
      await expectMemberCannotDelete(url())
    }
  )
})

test.describe('US-TEMPLATE-SURVEY-001: starting empty, and bringing a Typeform survey', () => {
  test(
    'APP-TEMPLATE-SURVEY-009: the --no-demo scaffold validates, boots, says each page is empty and where answers come from, and the survey answers',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      test.setTimeout(180_000)
      // GIVEN: the template scaffolded with sovrium init --template survey --no-demo
      // WHEN: it is validated and started, and the admin opens Responses, Panelists and the Summary
      // THEN: no seed was scaffolded, it validates, each page shows its empty message, the
      // summary reads zero, and /forms/research-survey answers 200
      await expectEmptyScaffoldGuides(page)
    }
  )

  test(
    'APP-TEMPLATE-SURVEY-010: a Typeform form fetched and imported into the empty scaffold with --write --apply answers at its own address, its responses loaded, beside the template survey',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      test.setTimeout(240_000)
      // GIVEN: the --no-demo scaffold, and the sandbox form served by the fake vendor
      // WHEN: sovrium import fetch typeform:<formId>, a dry run, then --write --apply, then start
      // THEN: the dry run names the form and its table, 4 responses are inserted,
      // /forms/where-do-you-live answers, the records API lists the four, and the
      // template's own survey still answers
      await expectTypeformLands()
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

  const url = (): string => {
    if (storyApp === undefined) throw new Error('the template did not boot')
    return storyApp.url
  }

  test(
    'APP-TEMPLATE-SURVEY-REGRESSION: the Northlight storyline runs end to end, then starts empty and imports a Typeform survey',
    { tag: ['@regression', '@domain:templates'] },
    async ({ page, browser }) => {
      test.setTimeout(600_000)

      await test.step('APP-TEMPLATE-SURVEY-001: validates, guards its pages, answers the survey', async () => {
        await expectValidatesAndGuardsItsPages(page, url())
      })

      await test.step('APP-TEMPLATE-SURVEY-002: Iris signs in to the Summary', async () => {
        await expectSignsInToTheSummary(page, url(), IRIS)
      })

      await test.step('APP-TEMPLATE-SURVEY-003: the Summary figures', async () => {
        await expectSummaryFigures(page, url())
      })

      await test.step('APP-TEMPLATE-SURVEY-004: responses and their views', async () => {
        await expectResponsesAndViews(page, url())
      })

      await test.step('APP-TEMPLATE-SURVEY-005: the panel and the interviews calendar', async () => {
        await expectPanelAndInterviews(page, url())
      })

      await test.step('APP-TEMPLATE-SURVEY-006: a volunteer answers and joins the panel', async () => {
        const context = await browser.newContext()
        try {
          await expectVolunteerLandsOnThePanel(page, await context.newPage(), url())
        } finally {
          await context.close()
        }
      })

      await test.step('APP-TEMPLATE-SURVEY-007: a respondent who declines is never asked for an email', async () => {
        const context = await browser.newContext()
        try {
          await expectNoVolunteerSkipsTheEmail(page, await context.newPage(), url())
        } finally {
          await context.close()
        }
      })

      await test.step('APP-TEMPLATE-SURVEY-008: Kofi, a member, cannot delete', async () => {
        await expectMemberCannotDelete(url())
      })

      // Reboot: the empty scaffold, its own server
      await test.step('APP-TEMPLATE-SURVEY-009: the --no-demo scaffold starts empty, with guidance', async () => {
        await expectEmptyScaffoldGuides(page)
      })

      // Reboot: the empty scaffold again, with a Typeform survey imported into it
      await test.step('APP-TEMPLATE-SURVEY-010: a Typeform survey lands', async () => {
        await expectTypeformLands()
      })
    }
  )
})
