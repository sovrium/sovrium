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
import { MailpitHelper } from '@/specs/fixtures/email'
import { expect, test } from '@/specs/fixtures/hermetic'
import { startImportVendorServer } from '@/specs/fixtures/import-vendor-server'
import { waitForIslandReady } from '@/specs/fixtures/island'
import { templateConfig } from '@/specs/fixtures/templates'
import type { CliServerResult } from '@/specs/fixtures/types'
import type { APIRequestContext, Locator, Page } from '@playwright/test'

/**
 * E2E Tests for the registrations template (the Riverside Makers demo)
 *
 * Source: docs/user-stories/template-apps/registrations/stories.md
 *
 * These specs boot the template's own `app.yaml`, seed it from its own `seed/`
 * with `--today 2026-11-09`, and sign in with the accounts that seed creates.
 * They assert the template's CONFIGURATION — its sectioned registration form,
 * the branch that skips the other track's questions, the dates offered with
 * their seats left, the automation that waitlists a full date, its summary,
 * its sheet and its views — never a platform primitive on its own: that a
 * multi-step form jumps, a rollup counts or a chart groups is proven by the
 * platform's own specs; here it is proven that this template wires them where
 * its storyline needs them.
 *
 * Three criteria scaffold the template instead of booting it in place: the empty
 * scaffold (`sovrium init --template registrations --no-demo`) and the "my form
 * lands" proof, which imports a pinned form capture (one of Google Forms, one of
 * Tally) from the fake vendor server into that empty scaffold. No spec calls a
 * real vendor API. The seeded copies send their mail to the shared mail catcher.
 */

const CONFIG_PATH = templateConfig('registrations')

/** The seed's "today": every workshop date in `seed/` is counted from it (a Monday). */
const SEED_DAY = '2026-11-09'
const SEED_CLOCK = new Date('2026-11-09T10:00:00')

const SEED_PASSWORD = 'Riverside-Demo-Password-2026'
const SAM = 'sam.achebe@riverside-makers.example'
const PRIYA = 'priya.nair@riverside-makers.example'

/** Any Google Forms id: the fake vendor server answers the pinned capture for all of them. */
const GOOGLE_FORM_ID = '1FAIpQLSeRiversideMakersWorkshop'

/** The Tally form of the pinned capture, a sign-up form for an event. */
const TALLY_FORM_ID = 'F1XT0R'

const mailpit = new MailpitHelper()

const FORM = '/forms/workshop-registration'
const RESPONSES = 'workshop_registration_responses'

/** The four dates the seed plans, as the form offers them on 2026-11-09. */
const DATE_CHOICES = [
  'Woodworking basics · 14 Nov · 5 seats left',
  'Intro to electronics · 14 Nov · full, join the waitlist',
  'Woodworking basics · 21 Nov · 7 seats left',
  'Soldering for beginners · 28 Nov · 8 seats left',
] as const

interface BootedApp {
  readonly server: CliServerResult
  readonly url: string
  readonly dataDir: string
}

/** The server environment of a booted copy: its own data, Sam as the first admin. */
const serverEnv = (dataDir: string): Record<string, string> => ({
  SOVRIUM_DATA_DIR: dataDir,
  DATABASE_URL: `file:${join(dataDir, 'database.db')}`,
  AUTH_SECRET: 'registrations-spec-auth-secret-01',
  AUTH_ADMIN_EMAIL: SAM,
  AUTH_ADMIN_PASSWORD: SEED_PASSWORD,
  AUTH_ADMIN_NAME: 'Sam Achebe',
  SOVRIUM_SEED_PASSWORD: SEED_PASSWORD,
})

/**
 * Seed a private copy of the template's database, then boot the template on it.
 * The template closes sign-up, so its first administrator comes from
 * `AUTH_ADMIN_*`, exactly as the scaffolded `.env.example` says.
 */
async function bootSeededTemplate(): Promise<BootedApp> {
  const dataDir = await mkdtemp(join(tmpdir(), 'sovrium-template-registrations-'))
  const env = { ...serverEnv(dataDir), ...mailpit.getSmtpEnv('noreply@sovrium.example') }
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

/** A workshop, found by the label the sheet and the calendar give it. */
const workshopNamed = (api: APIRequestContext, base: string, sessionName: string) =>
  recordBy(api, base, 'workshops', ['session_name', sessionName])

/** A relationship cell holds the related record's id, alone or wrapped. */
const relatedId = (value: unknown): string => {
  if (Array.isArray(value)) return String(value[0])
  if (value !== null && typeof value === 'object' && 'id' in value) {
    return String((value as { id: unknown }).id)
  }
  return String(value)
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

// ── The form, answered as a respondent answers it ─────────────────────────────

/** The form's step on screen. */
const activeStep = (page: Page): Locator => page.locator('[data-step-active="true"]')

/** Press Next and wait until the form shows the step `id`. */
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
async function pickComponents(page: Page, labels: readonly string[]): Promise<void> {
  const input = page.getByRole('combobox', { name: 'Which of these do you already own?' })
  await waitForIslandReady(page, '[data-step-active="true"] [data-island="select"]')
  for (const label of labels) {
    if ((await page.getByRole('listbox').count()) === 0) await input.click()
    await page.getByRole('option', { name: label, exact: true }).click()
  }
  await page.keyboard.press('Escape')
  for (const label of labels) {
    await expect(
      activeStep(page).locator(`input[type="hidden"][name="components_owned"][value="${label}"]`)
    ).toHaveCount(1)
  }
}

/** Fill the first step and pick a track. */
async function answerAboutYou(
  page: Page,
  person: { readonly email: string; readonly name: string; readonly track: string }
): Promise<void> {
  await expect(page.locator('[data-step="about-you"][data-step-active="true"]')).toBeVisible()
  await activeStep(page).locator('[name="email"]').fill(person.email)
  await activeStep(page).locator('[name="full_name"]').fill(person.name)
  await pickChoice(page, 'track', person.track)
}

/** Delete a registration by its email (as the admin), if it is there. */
async function removeRegistration(api: APIRequestContext, url: string, email: string) {
  for (const row of await listRecords(api, url, RESPONSES)) {
    if (row.fields['email'] === email) {
      await api.delete(`${url}/api/tables/${RESPONSES}/records/${row.id}`)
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
  const parent = await mkdtemp(join(tmpdir(), 'sovrium-registrations-no-demo-'))
  const dir = join(parent, 'app')
  const result = await captureCliCommand(
    'init',
    ['--template', 'registrations', '--no-demo', dir],
    {
      timeout: 60_000,
    }
  )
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

/** APP-TEMPLATE-REGISTRATIONS-001 */
async function expectValidatesAndGuardsItsPages(page: Page, url: string): Promise<void> {
  // The template validates as shipped
  const validated = await captureCliCommand('validate', [CONFIG_PATH], { timeout: 60_000 })
  expect(validated.exitCode, validated.stderr).toBe(0)

  // The sign-in page names the app
  await page.goto(`${url}/sign-in`)
  await expect(page.getByText('Riverside Makers').first()).toBeVisible()

  // Every team page sends an anonymous visitor to sign in
  for (const path of ['/', `/${RESPONSES}`, '/workshops', '/workshops/calendar']) {
    const response = await fetch(`${url}${path}`, { redirect: 'manual' })
    expect(response.status, path).toBeGreaterThanOrEqual(300)
    expect(response.status, path).toBeLessThan(400)
    expect(response.headers.get('location') ?? '', path).toContain('/sign-in')
  }

  // The records API lists no registration to an anonymous caller
  const api = await fetch(`${url}/api/tables/${RESPONSES}/records`)
  expect(api.status).not.toBe(200)
  expect(await api.text()).not.toContain('marcus.hale@mail.example')

  // And the form itself answers anyone, with no account
  const form = await fetch(`${url}${FORM}`)
  expect(form.status).toBe(200)
  expect(await form.text()).toContain('Register for a workshop')
}

/** APP-TEMPLATE-REGISTRATIONS-002 */
async function expectSignsInToTheSummary(page: Page, url: string, email: string): Promise<void> {
  await page.goto(`${url}/sign-in`)
  await waitForIslandReady(page, '[data-island="auth-form"]')
  await page.getByLabel(/email/i).fill(email)
  await page.getByLabel(/password/i).fill(SEED_PASSWORD)
  await page.getByRole('button', { name: /sign in/i }).click()
  await expect(page).toHaveURL(`${url}/`)
  await expect(page.getByRole('heading', { level: 1, name: 'Summary' })).toBeVisible()

  // The sidebar leads to the registrations, the workshops and their calendar
  const nav = page.getByRole('navigation').first()
  for (const label of ['Summary', 'Registrations', 'Workshops', 'Calendar']) {
    await expect(nav.getByRole('link', { name: new RegExp(`^${label}`) })).toBeVisible()
  }
  // The public form opens from the Summary's header, in a new tab, never from the
  // sidebar: the app's navigation keeps a signed-in person inside the app
  await expect(nav.getByRole('link', { name: /Open the form/ })).toHaveCount(0)
  const openForm = page.getByRole('link', { name: 'Open the form (opens in a new tab)' })
  await expect(openForm).toHaveAttribute('href', FORM)
  await expect(openForm).toHaveAttribute('target', '_blank')
}

/** APP-TEMPLATE-REGISTRATIONS-003 */
async function expectSummaryFigures(page: Page, url: string): Promise<void> {
  await page.goto(`${url}/`)
  await expect(page.getByRole('heading', { level: 1, name: 'Summary' })).toBeVisible()

  // Four figures read from the seven registrations and the four sessions
  await expect(page.locator('[data-component-type="kpi"]')).toHaveCount(4)
  await expectFigure(page, 'Registrations', '7')
  await expectFigure(page, 'Confirmed', '6')
  await expectFigure(page, 'On the waitlist', '1')
  // 5 + 0 + 7 + 8 seats left on the four open sessions
  await expectFigure(page, 'Seats left', '20')

  // The seats of each session, counted from its confirmed registrations
  const seats = page.getByRole('region', { name: 'Seats by session' })
  await expect(seats).toContainText('3 of 8 seats taken')
  await expect(seats).toContainText('2 of 2 seats taken · 1 waiting')
  await expect(seats).toContainText('Soldering for beginners · 28 Nov')

  // One chart for the track, one per row of the tool-experience grid
  await expect(
    page
      .getByRole('region', { name: 'Registrations by track' })
      .locator('[data-component-type="chart"]')
  ).toHaveCount(1)
  const tools = page.getByRole('region', { name: 'Tool experience' })
  for (const tool of ['Hand saw', 'Chisel', 'Router']) {
    await expect(
      tools.getByRole('region', { name: tool }).locator('[data-component-type="chart"]'),
      tool
    ).toHaveCount(1)
  }

  // The accessibility notes nobody has read yet: Marcus's, not Tomasz's, already read
  const notes = page.getByRole('region', { name: 'Accessibility notes to read' })
  await expect(notes).toContainText('a bench at sitting height would help')
  await expect(notes).toContainText('Marcus Hale')
  await expect(notes).not.toContainText('lip-read')
}

/** APP-TEMPLATE-REGISTRATIONS-004 */
async function expectSheetAndViews(page: Page, url: string): Promise<void> {
  await page.goto(`${url}/${RESPONSES}`)
  await expect(page.getByRole('heading', { level: 1, name: 'Registrations' })).toBeVisible()
  const grid = page.locator('[data-component-type="data-table"]')

  // The sheet lists the seven registrations, counted under the first column
  await expect(recordRows(grid)).toHaveCount(7)
  await expect(grid.locator('tfoot')).toContainText('Registrations: 7')

  // The Views switcher: All registrations by default
  const views = page.getByRole('group', { name: 'Views' })
  await expect(
    views.getByRole('button', { name: 'All registrations', exact: true })
  ).toHaveAttribute('aria-pressed', 'true')

  // Waitlist keeps only the person waiting for the full electronics bench
  await views.getByRole('button', { name: 'Waitlist', exact: true }).click()
  await expect(recordRows(grid)).toHaveCount(1)
  await expect(grid).toContainText('Kwame Boateng')

  // Accessibility notes keeps the two registrations that left one
  await views.getByRole('button', { name: 'Accessibility notes', exact: true }).click()
  await expect(recordRows(grid)).toHaveCount(2)
  await expect(grid).toContainText('Marcus Hale')
  await expect(grid).toContainText('Tomasz Wrona')

  // By session groups the registrations under each session
  await views.getByRole('button', { name: 'By session', exact: true }).click()
  await expect(views.getByRole('button', { name: 'By session', exact: true })).toHaveAttribute(
    'aria-pressed',
    'true'
  )
  await expect(recordRows(grid)).toHaveCount(7)
  await expect(grid).toContainText('(3)')
  await expect(grid).toContainText('(1)')
}

/** APP-TEMPLATE-REGISTRATIONS-005 */
async function expectDrawerTitledByName(page: Page, url: string): Promise<void> {
  await page.goto(`${url}/${RESPONSES}`)
  const grid = page.locator('[data-component-type="data-table"]')
  await expect(recordRows(grid)).toHaveCount(7)

  // A row opens the whole registration, titled by the person's name
  await recordRows(grid)
    .filter({ hasText: 'Marcus Hale' })
    .locator('td[data-field="full_name"]')
    .click()
  const drawer = page.getByRole('dialog')
  await expect(drawer.getByRole('heading', { name: 'Marcus Hale' })).toBeVisible()
  await expect(drawer).toContainText(/\d+ of 7/)

  // Next steps to the following registration, Previous back to Marcus
  await drawer.getByRole('button', { name: 'Next', exact: true }).click()
  await expect(drawer.getByRole('heading', { name: 'Marcus Hale' })).toBeHidden()
  await drawer.getByRole('button', { name: 'Previous', exact: true }).click()
  await expect(drawer.getByRole('heading', { name: 'Marcus Hale' })).toBeVisible()
}

/** APP-TEMPLATE-REGISTRATIONS-006 */
async function expectSessionsAndCalendar(page: Page, url: string): Promise<void> {
  await page.goto(`${url}/workshops`)
  await expect(page.getByRole('heading', { level: 1, name: 'Workshops' })).toBeVisible()
  const grid = page.locator('[data-component-type="data-table"]')
  await expect(recordRows(grid)).toHaveCount(4)
  // The seats taken and waiting are counted, never typed: 3 + 2 + 1 + 0 taken, 1 waiting
  const footer = grid.locator('tfoot')
  await expect(footer).toContainText('Sessions: 4')
  await expect(footer).toContainText('Taken: 6')
  await expect(footer).toContainText('Waiting: 1')

  // The calendar opens on the seed day's month with the four sessions in it
  await page.clock.setFixedTime(SEED_CLOCK)
  await page.goto(`${url}/workshops/calendar`)
  await expect(page.getByRole('heading', { level: 1, name: 'Calendar' })).toBeVisible()
  const calendar = page.locator('[data-component-type="event-calendar"]')
  for (const session of [
    'Woodworking basics · 14 Nov',
    'Intro to electronics · 14 Nov',
    'Woodworking basics · 21 Nov',
    'Soldering for beginners · 28 Nov',
  ]) {
    await expect(calendar, session).toContainText(session)
  }
}

/** APP-TEMPLATE-REGISTRATIONS-007 */
async function expectTheBranch(respondent: Page, url: string): Promise<void> {
  // Electronics jumps past the woodworking step to the kit question
  await respondent.goto(`${url}${FORM}`)
  await answerAboutYou(respondent, {
    email: 'branch.electronics@mail.example',
    name: 'Branch Electronics',
    track: 'Electronics',
  })
  await nextTo(respondent, 'electronics')
  await expect(
    respondent.getByRole('combobox', { name: 'Which of these do you already own?' })
  ).toBeVisible()
  await expect(
    respondent.locator('[data-step="woodworking"][data-step-active="true"]')
  ).toHaveCount(0)

  // Woodworking shows the grid instead: one question per tool, the same three answers each
  await respondent.goto(`${url}${FORM}`)
  await answerAboutYou(respondent, {
    email: 'branch.woodworking@mail.example',
    name: 'Branch Woodworking',
    track: 'Woodworking',
  })
  await nextTo(respondent, 'woodworking')
  for (const tool of ['saw_experience', 'chisel_experience', 'router_experience']) {
    await expect(
      activeStep(respondent).locator(`[role="combobox"][data-name="${tool}"]`)
    ).toBeVisible()
  }
  await pickChoice(respondent, 'saw_experience', 'Confident')
  const chisel = activeStep(respondent).locator('[role="combobox"][data-name="chisel_experience"]')
  await chisel.click()
  for (const answer of ['Never used', 'Some', 'Confident']) {
    await expect(respondent.getByRole('option', { name: answer, exact: true })).toBeVisible()
  }
  await respondent.keyboard.press('Escape')

  // Each row is required of the woodworking track: Next stays on the grid until all three are answered
  await activeStep(respondent).getByRole('button', { name: 'Next', exact: true }).click()
  await expect(
    respondent.locator('[data-step="woodworking"][data-step-active="true"]')
  ).toBeVisible()
  await pickChoice(respondent, 'chisel_experience', 'Some')
  await pickChoice(respondent, 'router_experience', 'Never used')
  await nextTo(respondent, 'date')
}

/** APP-TEMPLATE-REGISTRATIONS-008 */
async function expectDatesCarryTheirSeats(respondent: Page, url: string): Promise<void> {
  await respondent.goto(`${url}${FORM}`)
  await answerAboutYou(respondent, {
    email: 'dates.reader@mail.example',
    name: 'Dates Reader',
    track: 'Electronics',
  })
  await nextTo(respondent, 'electronics')
  await nextTo(respondent, 'date')

  // The date question offers each open session, soonest first, with the seats it has left
  const trigger = activeStep(respondent).locator('[role="combobox"][data-name="session"]')
  await expect(trigger).toBeEnabled()
  await trigger.click()
  await expect(respondent.getByRole('option')).toHaveText([...DATE_CHOICES])
  await respondent.keyboard.press('Escape')
}

interface Registration {
  readonly email: string
  readonly name: string
  readonly track: 'Woodworking' | 'Electronics'
  readonly grid?: readonly [string, string, string]
  readonly components?: readonly string[]
  readonly date: string
  readonly note?: string
}

/** Answer every step of the form, then press Register. */
async function register(respondent: Page, url: string, who: Registration): Promise<void> {
  const opened = await respondent.goto(`${url}${FORM}`)
  expect(opened?.status()).toBe(200)
  await answerAboutYou(respondent, who)
  if (who.track === 'Woodworking') {
    await nextTo(respondent, 'woodworking')
    const [saw, chisel, router] = who.grid ?? ['Some', 'Some', 'Some']
    await pickChoice(respondent, 'saw_experience', saw)
    await pickChoice(respondent, 'chisel_experience', chisel)
    await pickChoice(respondent, 'router_experience', router)
  } else {
    await nextTo(respondent, 'electronics')
    await pickComponents(respondent, who.components ?? [])
  }
  await nextTo(respondent, 'date')
  await pickChoice(respondent, 'session', who.date)
  if (who.note !== undefined) {
    await activeStep(respondent).locator('[name="accessibility_needs"]').fill(who.note)
  }
  await activeStep(respondent).getByRole('button', { name: 'Register', exact: true }).click()
  await expect(respondent.getByRole('heading', { name: 'You are registered' })).toBeVisible()
}

const LATE_FOR_ELECTRONICS: Registration = {
  email: 'noor.haddad@mail.example',
  name: 'Noor Haddad',
  track: 'Electronics',
  components: ['Multimeter'],
  date: 'Intro to electronics · 14 Nov · full, join the waitlist',
}

/** APP-TEMPLATE-REGISTRATIONS-009 */
async function expectFullDateWaitlists(page: Page, respondent: Page, url: string): Promise<void> {
  // A stranger, signed out, picks the full electronics bench anyway: the form takes them
  await register(respondent, url, LATE_FOR_ELECTRONICS)

  await signIn(page, url, SAM)
  try {
    const bench = await workshopNamed(page.request, url, 'Intro to electronics · 14 Nov')
    // The registration was written, then the automation moved it to the waitlist
    await expect
      .poll(
        async () =>
          (await listRecords(page.request, url, RESPONSES)).find(
            (r) => r.fields['email'] === LATE_FOR_ELECTRONICS.email
          )?.fields['status'] ?? null,
        { timeout: 30_000 }
      )
      .toBe('Waitlisted')
    const stored = await recordBy(page.request, url, RESPONSES, [
      'email',
      LATE_FOR_ELECTRONICS.email,
    ])
    expect(stored.fields['full_name']).toBe('Noor Haddad')
    expect(stored.fields['track']).toBe('Electronics')
    expect(stored.fields['components_owned']).toEqual(['Multimeter'])
    expect(relatedId(stored.fields['session'])).toBe(String(bench.id))

    // The bench still counts two seats taken, and now two people waiting
    const after = await workshopNamed(page.request, url, 'Intro to electronics · 14 Nov')
    expect(Number(after.fields['seats_taken'])).toBe(2)
    expect(Number(after.fields['on_waitlist'])).toBe(2)
  } finally {
    // Cleanup as the admin, so the other criteria sharing this app read the seed
    await removeRegistration(page.request, url, LATE_FOR_ELECTRONICS.email)
  }
}

const NEW_WOODWORKER: Registration = {
  email: 'bea.lindahl@mail.example',
  name: 'Bea Lindahl',
  track: 'Woodworking',
  grid: ['Some', 'Never used', 'Confident'],
  date: 'Woodworking basics · 21 Nov · 7 seats left',
  note: 'Left-handed: a left-handed chisel would help.',
}

/** APP-TEMPLATE-REGISTRATIONS-010 */
async function expectOpenDateConfirms(page: Page, respondent: Page, url: string): Promise<void> {
  await register(respondent, url, NEW_WOODWORKER)

  await signIn(page, url, SAM)
  try {
    // The session counts one more seat taken: the registration holds a seat
    await expect
      .poll(
        async () =>
          Number(
            (await workshopNamed(page.request, url, 'Woodworking basics · 21 Nov')).fields[
              'seats_taken'
            ]
          ),
        { timeout: 30_000 }
      )
      .toBe(2)
    const stored = await recordBy(page.request, url, RESPONSES, ['email', NEW_WOODWORKER.email])
    expect(stored.fields['status']).toBe('Confirmed')
    // The grid answers, one per tool
    expect(stored.fields['saw_experience']).toBe('Some')
    expect(stored.fields['chisel_experience']).toBe('Never used')
    expect(stored.fields['router_experience']).toBe('Confident')
    expect(stored.fields['accessibility_needs']).toBe(NEW_WOODWORKER.note)

    // Its note joins the summary's notes to read
    await page.goto(`${url}/`)
    await expect(page.getByRole('region', { name: 'Accessibility notes to read' })).toContainText(
      'a left-handed chisel would help'
    )
  } finally {
    await removeRegistration(page.request, url, NEW_WOODWORKER.email)
  }
}

/** APP-TEMPLATE-REGISTRATIONS-011 */
async function expectOnlyAnAdminDeletes(url: string): Promise<void> {
  const priya = await apiAs(url, PRIYA)
  const sam = await apiAs(url, SAM)
  try {
    const marcus = await recordBy(priya, url, RESPONSES, ['email', 'marcus.hale@mail.example'])

    // A member checks someone in at the door…
    const edited = await priya.patch(`/api/tables/${RESPONSES}/records/${marcus.id}`, {
      data: { fields: { checked_in: true } },
    })
    expect(edited.status()).toBe(200)

    // …but deleting a registration answers 404, never 403, and it stays
    expect((await priya.delete(`/api/tables/${RESPONSES}/records/${marcus.id}`)).status()).toBe(404)
    expect((await listRecords(priya, url, RESPONSES)).some((r) => r.id === marcus.id)).toBe(true)

    // Put the check-in back, so the other criteria sharing this app read the seed
    await priya.patch(`/api/tables/${RESPONSES}/records/${marcus.id}`, {
      data: { fields: { checked_in: false } },
    })

    // An admin deletes a registration: a duplicate typed in by hand, then removed
    const soldering = await workshopNamed(sam, url, 'Soldering for beginners · 28 Nov')
    const created = await sam.post(`/api/tables/${RESPONSES}/records`, {
      data: {
        fields: {
          email: 'tomasz.wrona.duplicate@mail.example',
          full_name: 'Tomasz Wrona',
          track: 'Electronics',
          session: soldering.id,
        },
      },
    })
    expect(created.status()).toBe(201)
    const duplicate = await recordBy(sam, url, RESPONSES, [
      'email',
      'tomasz.wrona.duplicate@mail.example',
    ])
    const removed = await sam.delete(`/api/tables/${RESPONSES}/records/${duplicate.id}`)
    expect(removed.status()).toBeLessThan(300)
    expect((await listRecords(sam, url, RESPONSES)).some((r) => r.id === duplicate.id)).toBe(false)
  } finally {
    await priya.dispose()
    await sam.dispose()
  }
}

/** APP-TEMPLATE-REGISTRATIONS-012 */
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
      await signIn(page, server.url, SAM)

      // The sheet says it is empty and where registrations come from
      await page.goto(`${server.url}/${RESPONSES}`)
      await expect(page.getByText('No registrations yet.').first()).toBeVisible()
      await expect(
        page.getByText('Share the form at /forms/workshop-registration', { exact: false }).first()
      ).toBeVisible()
      await expect(recordRows(page.locator('[data-component-type="data-table"]'))).toHaveCount(0)

      // The sessions page says there is no workshop yet, and how to add one
      await page.goto(`${server.url}/workshops`)
      await expect(page.getByText('No workshops yet.').first()).toBeVisible()

      // The summary reads zero and says what each part waits for, rather than failing
      await page.goto(`${server.url}/`)
      await expectFigure(page, 'Registrations', '0')
      await expectFigure(page, 'Seats left', '0')
      await expect(
        page.getByText('Each track appears here once someone registers.').first()
      ).toBeVisible()
      await expect(page.getByText(/^No note to read\./).first()).toBeVisible()

      // And the form answers, ready for its first respondent
      const form = await fetch(`${server.url}${FORM}`)
      expect(form.status).toBe(200)
    } finally {
      await server.cleanup()
    }
  } finally {
    await ws.cleanup()
  }
}

const ELECTRONICS_BENCH = 'Intro to electronics · 14 Nov'

/** How many presses of the button have run to their end. */
const offersDone = async (admin: APIRequestContext, base: string): Promise<number> => {
  const response = await admin.get(`${base}/api/admin/automations/runs`)
  if (!response.ok()) throw new Error(`GET runs answered ${response.status()}`)
  const { items } = (await response.json()) as {
    items: readonly { readonly automationName: string; readonly status: string }[]
  }
  return items.filter(
    (run) => run.automationName === 'offer-free-seat' && !['queued', 'running'].includes(run.status)
  ).length
}

/** APP-TEMPLATE-REGISTRATIONS-070 */
async function expectFreedSeatOffered(page: Page, url: string): Promise<void> {
  const sam = await apiAs(url, SAM)
  const kwameNow = mailpit.email('kwame-boateng')
  const later = mailpit.email('ines-duval')
  const statusOf = async (email: string) =>
    (await recordBy(sam, url, RESPONSES, ['email', email])).fields['status']
  const bench = await workshopNamed(sam, url, ELECTRONICS_BENCH)
  const kwame = await recordBy(sam, url, RESPONSES, ['full_name', 'Kwame Boateng'])
  const grace = await recordBy(sam, url, RESPONSES, ['full_name', 'Grace Liu'])
  const change = async (id: string | number, fields: Readonly<Record<string, unknown>>) => {
    const changed = await sam.patch(`/api/tables/${RESPONSES}/records/${id}`, { data: { fields } })
    expect(changed.status()).toBe(200)
  }
  await signIn(page, url, PRIYA)
  try {
    // The bench is full and Kwame waits for it; Ines joined the waitlist after him
    expect(Number(bench.fields['seats_left'])).toBe(0)
    expect(kwame.fields['status']).toBe('Waitlisted')
    await change(kwame.id, { email: kwameNow })
    const joined = await sam.post(`/api/tables/${RESPONSES}/records`, {
      data: {
        fields: {
          email: later,
          full_name: 'Ines Duval',
          track: 'Electronics',
          session: bench.id,
          status: 'Waitlisted',
        },
      },
    })
    expect(joined.status()).toBe(201)

    // Pressed while no seat is free, the button changes nothing
    const before = await offersDone(sam, url)
    const pressed = await page.request.post(
      `${url}/api/tables/workshops/records/${bench.id}/buttons/offer_free_seat`
    )
    expect(pressed.status()).toBeLessThan(300)
    await expect.poll(() => offersDone(sam, url), { timeout: 30_000 }).toBe(before + 1)
    expect(await statusOf(kwameNow)).toBe('Waitlisted')
    expect(await statusOf(later)).toBe('Waitlisted')

    // Grace cancels: Priya, a member, frees her seat, opens the workshop and offers it
    const freed = await page.request.patch(`${url}/api/tables/${RESPONSES}/records/${grace.id}`, {
      data: { fields: { status: 'Cancelled' } },
    })
    expect(freed.status()).toBe(200)
    await page.goto(`${url}/workshops?record=${bench.id}`)
    // The action at the foot of the drawer, which asks first, not the field's own button
    await page
      .getByRole('dialog')
      .locator('[data-component-type="button"]')
      .filter({ hasText: 'Offer the free seat' })
      .click()
    const confirm = page.getByRole('alertdialog')
    await expect(confirm).toContainText(`Give the free seat of ${ELECTRONICS_BENCH}`)
    await confirm.getByRole('button').last().click()

    // Kwame, who has waited longest, has the seat; Ines still waits
    await expect.poll(() => statusOf(kwameNow), { timeout: 30_000 }).toBe('Confirmed')
    expect(await statusOf(later)).toBe('Waitlisted')
    // And he is told by email
    const told = await mailpit.waitForEmail(
      (mail) =>
        mail.To.some((to) => to.Address === kwameNow) && mail.Subject.startsWith('A seat is free'),
      { timeout: 30_000 }
    )
    expect(told.Subject).toBe(`A seat is free: ${ELECTRONICS_BENCH}`)
  } finally {
    // Put the seed back, so the other criteria sharing this app read it
    await removeRegistration(sam, url, later)
    await change(kwame.id, { email: kwame.fields['email'], status: 'Waitlisted' })
    await change(grace.id, { status: 'Confirmed' })
    await sam.dispose()
  }
}

/** A form kept in another tool: how it is fetched, and what it becomes here. */
interface FormElsewhere {
  /** Where `sovrium import fetch` reads it, and the credential that opens it. */
  readonly source: string
  readonly credential: Readonly<Record<string, string>>
  /** The directory its snapshot is written to, under `.sovrium-imports/`. */
  readonly snapshot: string
  /** The imported form, the table its answers land in, and the people who answered. */
  readonly form: string
  readonly table: string
  readonly people: readonly string[]
}

const GOOGLE_FORM: FormElsewhere = {
  source: `gforms:${GOOGLE_FORM_ID}`,
  credential: { GOOGLE_TOKEN: 'x' },
  snapshot: 'google-forms',
  form: 'workshop-sign-up',
  table: 'workshop_sign_up_responses',
  people: ['Ada Example', 'Bob Sample', 'Chloe Demo'],
}

const TALLY_FORM: FormElsewhere = {
  source: `tally:${TALLY_FORM_ID}`,
  credential: { TALLY_TOKEN: 'tly-spec-token' },
  snapshot: 'tally',
  form: 'event-registration',
  table: 'event_registration_responses',
  people: ['Alice Example', 'Bob Example', 'Chloe Example'],
}

/** APP-TEMPLATE-REGISTRATIONS-013 and -071 */
async function expectFormLands(brought: FormElsewhere): Promise<void> {
  const vendor = await startImportVendorServer()
  const ws = await scaffoldWithoutDemo()
  try {
    // The form and its responses are fetched from the (fake) vendor into a snapshot
    const snapshot = join(ws.dir, '.sovrium-imports', brought.snapshot)
    const fetched = await captureCliCommand(
      'import',
      ['fetch', brought.source, '--out', snapshot],
      { cwd: ws.dir, env: { ...vendor.env, ...brought.credential }, timeout: 90_000 }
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
    expect(dryRun.stdout).toContain(brought.table)
    expect(dryRun.stdout).toContain(brought.form)

    // Written and applied, its responses are loaded
    const imported = await captureCliCommand(
      'import',
      [snapshot, '--config', ws.configPath, '--write', '--apply'],
      { cwd: ws.dir, env, timeout: 90_000 }
    )
    expect(imported.exitCode, imported.stderr).toBe(0)
    expect(imported.stdout).toContain(`${brought.table}: 3 inserted`)
    const validated = await captureCliCommand('validate', [ws.configPath], { timeout: 60_000 })
    expect(validated.exitCode, validated.stderr).toBe(0)

    const server = await startCliWithConfigFile(ws.configPath, {
      port: 0,
      dataDir: ws.dataDir,
      env,
    })
    try {
      // The imported form answers at its own address, beside the template's form
      expect((await fetch(`${server.url}/forms/${brought.form}`)).status).toBe(200)
      expect((await fetch(`${server.url}${FORM}`)).status).toBe(200)

      // And its three responses are in their table
      const api = await apiAs(server.url, SAM)
      try {
        const records = await listRecords(api, server.url, brought.table)
        expect(records).toHaveLength(3)
        const text = JSON.stringify(records)
        for (const name of brought.people) {
          expect(text).toContain(name)
        }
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

test.describe('US-TEMPLATE-REGISTRATIONS-001: The Riverside Makers workshop registration demo', () => {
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
    'APP-TEMPLATE-REGISTRATIONS-001: validates, boots, names Riverside Makers on sign-in, guards the team pages, and answers the form to anyone',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the template as scaffolded, booted on its seed
      // WHEN: it is validated, and its pages are requested without a session
      // THEN: it validates, the sign-in page names the app, every team page
      // redirects to sign-in, the records API lists nothing, and the form answers 200
      await expectValidatesAndGuardsItsPages(page, url())
    }
  )

  test(
    'APP-TEMPLATE-REGISTRATIONS-002: Sam and Priya each sign in and land on the Summary, whose sidebar leads to the registrations, the workshops and the calendar, and whose header opens the form in a new tab',
    { tag: ['@spec', '@domain:templates'] },
    async ({ browser }) => {
      for (const email of [SAM, PRIYA]) {
        const context = await browser.newContext()
        const page = await context.newPage()
        try {
          // GIVEN: the sign-in page
          // WHEN: a seeded account signs in with the seed password
          // THEN: it lands on the Summary, with its four sidebar entries and the form opened from the header
          await expectSignsInToTheSummary(page, url(), email)
        } finally {
          await context.close()
        }
      }
    }
  )

  test(
    'APP-TEMPLATE-REGISTRATIONS-003: the Summary counts 7 registrations, 6 confirmed, 1 waiting and 20 seats left, shows the seats by session, a chart for the track and per tool, and the one unread note',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: Sam, signed in
      await signIn(page, url(), SAM)
      // WHEN: he opens the Summary
      // THEN: four figures, the seats per session, four charts and Marcus's unread note
      await expectSummaryFigures(page, url())
    }
  )

  test(
    'APP-TEMPLATE-REGISTRATIONS-004: the Registrations sheet lists the seven answers, its Waitlist view keeps only the one person waiting, Accessibility notes keeps the two notes and By session groups the rows',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: Sam, signed in
      await signIn(page, url(), SAM)
      // WHEN: he opens Registrations, then the Waitlist, Accessibility notes and By session views
      // THEN: seven rows, Kwame alone on the waitlist, two notes, the rows grouped by session
      await expectSheetAndViews(page, url())
    }
  )

  test(
    'APP-TEMPLATE-REGISTRATIONS-005: a registration opens in a drawer titled by the person name, and Next and Previous step through its neighbours',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: Sam, signed in, on Registrations
      await signIn(page, url(), SAM)
      // WHEN: he opens Marcus Hale's row, presses Next, then Previous
      // THEN: the drawer is titled Marcus Hale, moves to another person, and comes back
      await expectDrawerTitledByName(page, url())
    }
  )

  test(
    'APP-TEMPLATE-REGISTRATIONS-006: the Sessions grid lists the four workshops with their seats taken and waiting counted, and the Calendar shows them in their month',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: Sam, signed in, on the seed day
      await signIn(page, url(), SAM)
      // WHEN: he opens Sessions, then Calendar
      // THEN: four sessions, 6 seats taken and 1 waiting, the four sessions on the calendar
      await expectSessionsAndCalendar(page, url())
    }
  )

  test(
    'APP-TEMPLATE-REGISTRATIONS-007: picking Electronics skips the woodworking step, and picking Woodworking asks the tool grid, one required question per tool',
    { tag: ['@spec', '@domain:templates'] },
    async ({ browser }) => {
      const context = await browser.newContext()
      try {
        // GIVEN: a signed-out stranger on /forms/workshop-registration
        // WHEN: they pick Electronics and press Next; then, anew, Woodworking
        // THEN: Electronics lands on the kit question; Woodworking shows the
        // three tool questions and holds Next until each is answered
        await expectTheBranch(await context.newPage(), url())
      } finally {
        await context.close()
      }
    }
  )

  test(
    'APP-TEMPLATE-REGISTRATIONS-008: the date question offers each open session, soonest first, with the seats it has left or that it is full',
    { tag: ['@spec', '@domain:templates'] },
    async ({ browser }) => {
      const context = await browser.newContext()
      try {
        // GIVEN: a signed-out stranger who reached the date step
        // WHEN: they open the date question
        // THEN: four choices, each saying its seats left, the full bench saying so
        await expectDatesCarryTheirSeats(await context.newPage(), url())
      } finally {
        await context.close()
      }
    }
  )

  test(
    'APP-TEMPLATE-REGISTRATIONS-009: a respondent who picks the full electronics bench is registered, then put on its waitlist',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page, browser }) => {
      const context = await browser.newContext()
      try {
        // GIVEN: a signed-out stranger, and the 14 Nov electronics bench full
        // WHEN: they register for it through the form
        // THEN: "You are registered"; the registration keeps every answer and is
        // Waitlisted; the bench still counts 2 seats taken, and 2 waiting
        await expectFullDateWaitlists(page, await context.newPage(), url())
      } finally {
        await context.close()
      }
    }
  )

  test(
    'APP-TEMPLATE-REGISTRATIONS-010: a respondent who picks a session with seats left is Confirmed, the session counts one more seat taken, and their note joins the notes to read',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page, browser }) => {
      const context = await browser.newContext()
      try {
        // GIVEN: a signed-out stranger, and the 21 Nov woodworking session with seven seats left
        // WHEN: they answer the tool grid, pick that date, leave a note and register
        // THEN: the registration is Confirmed with its three grid answers, the
        // session counts 2 seats taken, and the note shows on the Summary
        await expectOpenDateConfirms(page, await context.newPage(), url())
      } finally {
        await context.close()
      }
    }
  )

  test(
    'APP-TEMPLATE-REGISTRATIONS-011: a member checks someone in but cannot delete a registration (404), and an admin deletes one',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: Priya, a member, and Sam, the admin
      // WHEN: Priya ticks Checked in, then tries to delete; Sam deletes a duplicate
      // THEN: the edit is accepted, Priya's delete answers 404 and the row stays,
      // Sam's delete succeeds and the row is gone
      await expectOnlyAnAdminDeletes(url())
    }
  )

  test(
    'APP-TEMPLATE-REGISTRATIONS-070: when someone cancels, a member presses Offer the free seat on the workshop and the person who has waited longest is confirmed and told by email; with no free seat the press changes nothing',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the full electronics bench, Kwame waiting for it and Ines waiting after him
      // WHEN: Priya presses Offer the free seat, then sets a registration to Cancelled and presses it again
      // THEN: the first press changes nothing; the second confirms Kwame, emails him, and leaves Ines waiting
      await expectFreedSeatOffered(page, url())
    }
  )
})

test.describe('US-TEMPLATE-REGISTRATIONS-001: starting empty, and bringing a form from another tool', () => {
  test(
    'APP-TEMPLATE-REGISTRATIONS-012: the --no-demo scaffold validates, boots, says each page is empty and where registrations come from, and the form answers',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      test.setTimeout(180_000)
      // GIVEN: the template scaffolded with sovrium init --template registrations --no-demo
      // WHEN: it is validated and started, and the admin opens Registrations, Workshops and the Summary
      // THEN: no seed was scaffolded, it validates, each page shows its empty message, the
      // summary reads zero, and /forms/workshop-registration answers 200
      await expectEmptyScaffoldGuides(page)
    }
  )

  test(
    'APP-TEMPLATE-REGISTRATIONS-013: a Google form fetched and imported into the empty scaffold with --write --apply answers at its own address, its responses loaded, beside the template form',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      test.setTimeout(240_000)
      // GIVEN: the --no-demo scaffold, and the pinned form served by the fake vendor
      // WHEN: sovrium import fetch gforms:<formId>, a dry run, then --write --apply, then start
      // THEN: the dry run names the form and its table, 3 responses are inserted,
      // /forms/workshop-sign-up answers, the records API lists the three, and the
      // template's own form still answers
      await expectFormLands(GOOGLE_FORM)
    }
  )

  test(
    'APP-TEMPLATE-REGISTRATIONS-071: a Tally form fetched and imported into the empty scaffold with --write --apply answers at its own address, its three submissions loaded, beside the template form',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      test.setTimeout(240_000)
      // GIVEN: the --no-demo scaffold, and the pinned Tally form served by the fake vendor
      // WHEN: sovrium import fetch tally:<formId>, a dry run, then --write --apply, then start
      // THEN: the dry run names the form and its table, 3 submissions are inserted,
      // /forms/event-registration answers, the records API lists the three, and the
      // template's own form still answers
      await expectFormLands(TALLY_FORM)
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
    'APP-TEMPLATE-REGISTRATIONS-REGRESSION: the Riverside Makers storyline runs end to end, then starts empty and imports a form from Google Forms and one from Tally',
    { tag: ['@regression', '@domain:templates'] },
    async ({ page, browser }) => {
      test.setTimeout(600_000)

      /** Run `criterion` as a signed-out stranger, in a browser context of their own. */
      const asStranger = async (criterion: (respondent: Page) => Promise<void>) => {
        const context = await browser.newContext()
        try {
          await criterion(await context.newPage())
        } finally {
          await context.close()
        }
      }

      await test.step('APP-TEMPLATE-REGISTRATIONS-001: validates, guards its pages, answers the form', async () => {
        await expectValidatesAndGuardsItsPages(page, url())
      })

      await test.step('APP-TEMPLATE-REGISTRATIONS-002: Sam signs in to the Summary', async () => {
        await expectSignsInToTheSummary(page, url(), SAM)
      })

      await test.step('APP-TEMPLATE-REGISTRATIONS-003: the Summary figures and the note to read', async () => {
        await expectSummaryFigures(page, url())
      })

      await test.step('APP-TEMPLATE-REGISTRATIONS-004: the sheet and its views', async () => {
        await expectSheetAndViews(page, url())
      })

      await test.step('APP-TEMPLATE-REGISTRATIONS-005: the drawer, titled by name', async () => {
        await expectDrawerTitledByName(page, url())
      })

      await test.step('APP-TEMPLATE-REGISTRATIONS-006: the sessions and their calendar', async () => {
        await expectSessionsAndCalendar(page, url())
      })

      await test.step('APP-TEMPLATE-REGISTRATIONS-007: the branch on the track', async () => {
        await asStranger((respondent) => expectTheBranch(respondent, url()))
      })

      await test.step('APP-TEMPLATE-REGISTRATIONS-008: the dates carry their seats', async () => {
        await asStranger((respondent) => expectDatesCarryTheirSeats(respondent, url()))
      })

      await test.step('APP-TEMPLATE-REGISTRATIONS-009: a full date waitlists', async () => {
        await asStranger((respondent) => expectFullDateWaitlists(page, respondent, url()))
      })

      await test.step('APP-TEMPLATE-REGISTRATIONS-010: an open date confirms', async () => {
        await asStranger((respondent) => expectOpenDateConfirms(page, respondent, url()))
      })

      await test.step('APP-TEMPLATE-REGISTRATIONS-011: only an admin deletes', async () => {
        await expectOnlyAnAdminDeletes(url())
      })

      await test.step('APP-TEMPLATE-REGISTRATIONS-070: a freed seat goes to the longest waiting', async () => {
        await expectFreedSeatOffered(page, url())
      })

      // Reboot: the empty scaffold, its own server
      await test.step('APP-TEMPLATE-REGISTRATIONS-012: the --no-demo scaffold starts empty, with guidance', async () => {
        await expectEmptyScaffoldGuides(page)
      })

      // Reboot: the empty scaffold again, with a Google form imported into it
      await test.step('APP-TEMPLATE-REGISTRATIONS-013: a Google form lands', async () => {
        await expectFormLands(GOOGLE_FORM)
      })

      // Reboot: the empty scaffold again, with a Tally form imported into it
      await test.step('APP-TEMPLATE-REGISTRATIONS-071: a Tally form lands', async () => {
        await expectFormLands(TALLY_FORM)
      })
    }
  )
})
