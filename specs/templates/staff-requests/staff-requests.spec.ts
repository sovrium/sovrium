/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { existsSync } from 'node:fs'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { request } from '@playwright/test'
import { captureCliCommand, startCliWithConfigFile } from '@/specs/fixtures/cli'
import { expect, test } from '@/specs/fixtures/hermetic'
import { waitForIslandReady } from '@/specs/fixtures/island'
import { buildXlsx } from '@/specs/fixtures/office'
import { templateConfig } from '@/specs/fixtures/templates'
import type { XlsxCell } from '@/specs/fixtures/office'
import type { CliServerResult } from '@/specs/fixtures/types'
import type { APIRequestContext, Locator, Page } from '@playwright/test'

/**
 * E2E Tests for the staff-requests template (the Meridian Desk demo)
 *
 * Source: docs/user-stories/template-apps/staff-requests/stories.md
 *
 * These specs boot the template's own `app.yaml`, seed it from its own `seed/`
 * (every date there is relative to the day the seed runs, and the server reads
 * the same day, so the figures do not depend on the calendar), and sign in with
 * the accounts that seed creates. They assert the template's CONFIGURATION —
 * forms only staff can fill in, the questions that follow an answer, the row
 * rule that keeps a member to their own requests, the manager's approvals list
 * and the automation that dates a decision, the scored onboarding check —
 * never a platform primitive on its own.
 *
 * Two criteria scaffold the template instead of booting it in place: the empty
 * scaffold (`sovrium init --template staff-requests --no-demo`) and the "my
 * form lands" proof, which imports a responses workbook built in the test with
 * `sovrium import ./Responses.xlsx --from microsoft-forms`. Microsoft Forms has
 * no API a migration can read, so the import is file-based: no fetch, no vendor
 * server.
 */

const CONFIG_PATH = templateConfig('staff-requests')

const SEED_PASSWORD = 'Meridian-Desk-Demo-Password-2026'
const INES = 'ines.moreau@meridian.example'
const HUGO = 'hugo.brandt@meridian.example'
const KOFI = 'kofi.mensah@meridian.example'

const TIME_OFF_FORM = '/forms/time-off'
const EQUIPMENT_FORM = '/forms/equipment'
const ONBOARDING_FORM = '/forms/onboarding-check'

interface BootedApp {
  readonly server: CliServerResult
  readonly url: string
  readonly dataDir: string
}

/** The server environment of a booted copy: its own data, Ines as the first admin. */
const serverEnv = (dataDir: string): Record<string, string> => ({
  SOVRIUM_DATA_DIR: dataDir,
  DATABASE_URL: `file:${join(dataDir, 'database.db')}`,
  AUTH_SECRET: 'meridian-template-spec-auth-secret-0123456',
  AUTH_ADMIN_EMAIL: INES,
  AUTH_ADMIN_PASSWORD: SEED_PASSWORD,
  AUTH_ADMIN_NAME: 'Ines Moreau',
  SOVRIUM_SEED_PASSWORD: SEED_PASSWORD,
})

/**
 * Seed a private copy of the template's database, then boot the template on it.
 * Sign-up is closed, so the first administrator comes from `AUTH_ADMIN_*`.
 */
async function bootSeededTemplate(): Promise<BootedApp> {
  const dataDir = await mkdtemp(join(tmpdir(), 'sovrium-template-staff-requests-'))
  const env = serverEnv(dataDir)
  const seeded = await captureCliCommand('seed', [CONFIG_PATH], { env, timeout: 90_000 })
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

/** Open a session for `email` in the page's cookie jar, replacing any other. */
async function signIn(page: Page, url: string, email: string): Promise<void> {
  await page.context().clearCookies()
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

/** The user id of the account an API client is signed in as. */
async function userIdOf(api: APIRequestContext): Promise<string> {
  const session = (await (await api.get('/api/auth/get-session')).json()) as {
    user: { id: string }
  }
  return session.user.id
}

interface RecordRow {
  readonly id: string | number
  readonly fields: Readonly<Record<string, unknown>>
}

async function listRecords(api: APIRequestContext, table: string): Promise<readonly RecordRow[]> {
  const response = await api.get(`/api/tables/${table}/records?limit=100`)
  if (!response.ok()) throw new Error(`GET ${table} records answered ${response.status()}`)
  return ((await response.json()) as { records: readonly RecordRow[] }).records
}

async function findRecord(
  api: APIRequestContext,
  table: string,
  [field, value]: readonly [string, unknown]
): Promise<RecordRow | undefined> {
  return (await listRecords(api, table)).find((row) => row.fields[field] === value)
}

/** Delete every record of `table` whose `field` holds `value` (as the admin). */
async function removeWhere(
  api: APIRequestContext,
  table: string,
  [field, value]: readonly [string, unknown]
): Promise<void> {
  for (const row of await listRecords(api, table)) {
    if (row.fields[field] === value) await api.delete(`/api/tables/${table}/records/${row.id}`)
  }
}

/** Today as the server writes a date: its local day, or the UTC day near midnight. */
const todayCandidates = (): readonly string[] => {
  const now = new Date()
  const local = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`
  return [local, now.toISOString().slice(0, 10)]
}

/** A grid's record rows. */
const recordRows = (grid: Locator): Locator =>
  grid.locator('table tbody tr:not([data-add-row]):has(td[data-field])')

const kpiCard = (page: Page, label: string): Locator =>
  page.locator('[data-component-type="kpi"]').filter({ hasText: label })

/** `raw` as a literal inside a regular expression. */
const escaped = (raw: string): string => raw.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/** A figure's card reads its label followed by exactly `value`. */
async function expectFigure(page: Page, label: string, value: string): Promise<void> {
  await expect(kpiCard(page, label), label).toHaveText(
    new RegExp(`^\\s*${escaped(label)}\\s*${escaped(value)}\\s*$`)
  )
}

// ── The forms, filled in as a member of staff fills them in ──────────────────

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

/** A question of the step on screen, by its column name. */
const question = (page: Page, name: string): Locator =>
  activeStep(page).locator(`[name="${name}"]`).first()

/** Scaffold the template into a fresh directory with `--no-demo`. */
async function scaffoldWithoutDemo(): Promise<{
  readonly dir: string
  readonly configPath: string
  readonly dataDir: string
  readonly cleanup: () => Promise<void>
}> {
  const parent = await mkdtemp(join(tmpdir(), 'sovrium-staff-requests-no-demo-'))
  const dir = join(parent, 'app')
  const result = await captureCliCommand(
    'init',
    ['--template', 'staff-requests', '--no-demo', dir],
    { timeout: 60_000 }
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

/** APP-TEMPLATE-STAFF-REQUESTS-001 */
async function expectValidatesAndKeepsStrangersOut(page: Page, url: string): Promise<void> {
  // The template validates as shipped
  const validated = await captureCliCommand('validate', [CONFIG_PATH], { timeout: 60_000 })
  expect(validated.exitCode, validated.stderr).toBe(0)

  // The sign-in page names the desk
  await page.goto(`${url}/sign-in`)
  await expect(page.getByText('Meridian Desk').first()).toBeVisible()

  // Every page of the desk sends an anonymous visitor to sign in
  for (const path of [
    '/',
    '/approvals',
    '/my-requests',
    '/time_off_responses',
    '/equipment_responses',
    '/onboarding_check_responses',
  ]) {
    const response = await fetch(`${url}${path}`, { redirect: 'manual' })
    expect(response.status, path).toBeGreaterThanOrEqual(300)
    expect(response.status, path).toBeLessThan(400)
    expect(response.headers.get('location') ?? '', path).toContain('/sign-in')
  }

  // The records API lists no request to an anonymous caller
  for (const table of ['time_off_responses', 'equipment_responses', 'onboarding_check_responses']) {
    const api = await fetch(`${url}/api/tables/${table}/records`)
    expect(api.status, table).toBe(401)
    expect(await api.text(), table).not.toContain('meridian.example')
  }

  // And no form is filled in by a stranger: each form's redirectTo sends a signed-out
  // visitor to sign in, with the form as the way back
  for (const form of [TIME_OFF_FORM, EQUIPMENT_FORM, ONBOARDING_FORM]) {
    const response = await fetch(`${url}${form}`, { redirect: 'manual' })
    expect(response.status, form).toBe(302)
    expect(response.headers.get('location'), form).toBe(
      `/sign-in?redirect=${encodeURIComponent(form)}`
    )
    expect(await response.text(), form).not.toContain('Send the request')
  }
}

/** APP-TEMPLATE-STAFF-REQUESTS-002 */
async function expectSignsInToTheSummary(page: Page, url: string, email: string): Promise<void> {
  await page.context().clearCookies()
  await page.goto(`${url}/sign-in`)
  await waitForIslandReady(page, '[data-island="auth-form"]')
  await page.getByLabel(/email/i).fill(email)
  await page.getByLabel(/password/i).fill(SEED_PASSWORD)
  // The email form's own button: the page also offers Sign in with Microsoft
  await page.getByRole('button', { name: /^sign in$/i }).click()
  await expect(page).toHaveURL(`${url}/`)
  await expect(page.getByRole('heading', { level: 1, name: 'Summary' })).toBeVisible()

  const nav = page.getByRole('navigation').first()
  await expect(nav.getByRole('link', { name: /^Summary/ })).toBeVisible()
  await expect(nav.getByRole('link', { name: /^My requests/ })).toBeVisible()
  if (email === INES) {
    // A manager's sidebar leads to the approvals and to every form's responses
    await expect(nav.getByRole('link', { name: /^Approvals/ })).toHaveAttribute(
      'href',
      '/approvals'
    )
    for (const href of [
      '/time_off_responses',
      '/equipment_responses',
      '/onboarding_check_responses',
    ]) {
      await expect(nav.locator(`a[href="${href}"]`), href).toBeVisible()
    }
  } else {
    // A member's sidebar leads to the three forms, and to no page they may not open.
    // It opens each form on a desk page that places it, so a signed-in person keeps the
    // sidebar; the hosted /forms/<name> addresses stay for a QR code or an email link
    await expect(nav.getByRole('link', { name: /^Time off/ })).toHaveAttribute(
      'href',
      '/ask/time-off'
    )
    await expect(nav.getByRole('link', { name: /^Equipment/ })).toHaveAttribute(
      'href',
      '/ask/equipment'
    )
    await expect(nav.getByRole('link', { name: /^Onboarding check/ })).toHaveAttribute(
      'href',
      '/ask/onboarding-check'
    )
    await expect(page.locator('a[href="/approvals"]')).toHaveCount(0)
    await expect(page.locator('a[href="/time_off_responses"]')).toHaveCount(0)
  }
}

/** The day `days` days before today, as a date field takes it. */
const daysAgo = (days: number): string =>
  new Date(Date.now() - days * 24 * 60 * 60 * 1000).toISOString().slice(0, 10)

/** APP-TEMPLATE-STAFF-REQUESTS-003 */
async function expectSummaryFigures(page: Page, url: string): Promise<void> {
  // One more leave, decided 55 days ago: too old for the thirty-day figure
  await signIn(page, url, INES)
  const old = await page.request.post(`${url}/api/tables/time_off_responses/records`, {
    data: {
      fields: {
        team: 'Finance',
        leave_type: 'Annual leave',
        start_date: daysAgo(50),
        end_date: daysAgo(46),
        status: 'Approved',
        decided_on: daysAgo(55),
      },
    },
  })
  expect(old.status(), await old.text()).toBe(201)
  const { id: oldId } = (await old.json()) as { id: string | number }
  try {
    await expectSummaryFiguresOfTheDesk(page, url)
  } finally {
    const ines = await apiAs(url, INES)
    await ines.delete(`/api/tables/time_off_responses/records/${oldId}`)
    await ines.dispose()
  }
}

/** What the manager, then a member, read on the Summary (003). */
async function expectSummaryFiguresOfTheDesk(page: Page, url: string): Promise<void> {
  // The manager reads the whole desk
  await page.goto(`${url}/`)
  await expect(page.getByRole('heading', { level: 1, name: 'Summary' })).toBeVisible()
  await expect(page.locator('[data-component-type="kpi"]')).toHaveCount(5)
  await expectFigure(page, 'Time off waiting', '2')
  await expectFigure(page, 'Equipment waiting', '3')
  // Decided in the last thirty days: the four seeded decisions, not the one 55 days old
  await expectFigure(page, 'Time off decided, 30 days', '4')
  // 890 + 520, the two approved equipment requests
  await expectFigure(page, 'Equipment approved', '€1,410')
  // (4 + 3 + 2) / 3
  await expectFigure(page, 'Average check score', '3')

  for (const region of [
    'Time off by type',
    'Equipment by item',
    'Decisions on time off',
    'Onboarding check results',
  ]) {
    await expect(
      page.getByRole('region', { name: region }).locator('[data-component-type="chart"]'),
      region
    ).toHaveCount(1)
  }

  // Leave starting soon: the approved leave not yet over, the earliest first. Hugo's
  // approved sick leave is over, and his next leave still waits
  const soon = page.getByRole('region', { name: 'Leave starting soon' })
  await expect(soon).toContainText('Kofi Mensah')
  await expect(soon).toContainText('Sara Lindqvist')
  await expect(soon).not.toContainText('Hugo Brandt')
  const text = (await soon.textContent()) ?? ''
  expect(text.indexOf('Kofi Mensah')).toBeLessThan(text.indexOf('Sara Lindqvist'))

  // The same page, read by a member, counts that member's own requests only
  await signIn(page, url, HUGO)
  await page.goto(`${url}/`)
  await expectFigure(page, 'Time off waiting', '1')
  await expectFigure(page, 'Equipment waiting', '1')
}

/** APP-TEMPLATE-STAFF-REQUESTS-004 */
async function expectMemberReadsOwnRequestsOnly(page: Page, url: string): Promise<void> {
  const hugo = await apiAs(url, HUGO)
  try {
    const hugoId = await userIdOf(hugo)

    // Hugo reads his three time-off requests and two equipment requests, and nobody else's
    const timeOff = await listRecords(hugo, 'time_off_responses')
    expect(timeOff).toHaveLength(3)
    expect(timeOff.every((row) => row.fields['requester'] === hugoId)).toBe(true)
    const equipment = await listRecords(hugo, 'equipment_responses')
    expect(equipment).toHaveLength(2)
    expect(equipment.every((row) => row.fields['requester'] === hugoId)).toBe(true)
    const checks = await listRecords(hugo, 'onboarding_check_responses')
    expect(checks).toHaveLength(1)

    // He cannot approve his own request: the write answers 404 and the request still waits
    const pending = timeOff.find((row) => row.fields['status'] === 'Pending')
    if (pending === undefined) throw new Error('Hugo has no pending time off in the seed')
    const approved = await hugo.patch(`/api/tables/time_off_responses/records/${pending.id}`, {
      data: { fields: { status: 'Approved' } },
    })
    expect(approved.status()).toBe(404)
    expect(
      (await findRecord(hugo, 'time_off_responses', ['note', pending.fields['note']]))?.fields[
        'status'
      ]
    ).toBe('Pending')

    // Nor delete it
    expect(
      (await hugo.delete(`/api/tables/time_off_responses/records/${pending.id}`)).status()
    ).toBe(404)

    // Another member's request or check, asked for by its id, answers as nothing
    const ines = await apiAs(url, INES)
    try {
      for (const table of [
        'time_off_responses',
        'equipment_responses',
        'onboarding_check_responses',
      ]) {
        const other = (await listRecords(ines, table)).find(
          (row) => row.fields['requester'] !== hugoId
        )
        if (other === undefined) throw new Error(`no ${table} row of another member in the seed`)
        expect((await hugo.get(`/api/tables/${table}/records/${other.id}`)).status(), table).toBe(
          404
        )
      }
    } finally {
      await ines.dispose()
    }

    // The staff survey's answers and the drafted check explanations are not his to read
    for (const table of ['staff_survey_responses', 'onboarding_check_explanations']) {
      expect((await hugo.get(`/api/tables/${table}/records`)).status(), table).toBe(404)
    }
  } finally {
    await hugo.dispose()
  }

  // The manager's pages answer 404 to a member, never 403
  await signIn(page, url, HUGO)
  for (const path of [
    '/approvals',
    '/time_off_responses',
    '/equipment_responses',
    '/onboarding_check_responses',
  ]) {
    expect((await page.request.get(`${url}${path}`)).status(), path).toBe(404)
  }
}

/** APP-TEMPLATE-STAFF-REQUESTS-005 */
async function expectTimeOffAsksWhatTheLeaveNeeds(page: Page, url: string): Promise<void> {
  const note = 'Spec time off: a week in the mountains.'
  await signIn(page, url, HUGO)
  try {
    await page.goto(`${url}${TIME_OFF_FORM}`)
    await expect(page.locator('[data-step="dates"][data-step-active="true"]')).toBeVisible()
    await pickChoice(page, 'team', 'Engineering')

    // Annual leave asks who covers, and holds the step until it is answered
    await expect(question(page, 'cover')).toBeHidden()
    await pickChoice(page, 'leave_type', 'Annual leave')
    await expect(question(page, 'cover')).toBeVisible()
    await expect(question(page, 'doctor_note')).toBeHidden()
    await activeStep(page).getByRole('textbox', { name: 'First day off' }).fill('12/14/2026')
    await activeStep(page).getByRole('textbox', { name: 'Last day off' }).fill('12/18/2026')
    await activeStep(page).getByRole('button', { name: 'Next', exact: true }).click()
    await expect(activeStep(page).getByText('This field is required').first()).toBeVisible()
    await expect(page.locator('[data-step="dates"][data-step-active="true"]')).toBeVisible()

    // Sick leave asks for a doctor's note instead
    await pickChoice(page, 'leave_type', 'Sick leave')
    await expect(question(page, 'doctor_note')).toBeVisible()
    await expect(question(page, 'cover')).toBeHidden()

    // Back to annual leave, answered, sent
    await pickChoice(page, 'leave_type', 'Annual leave')
    await question(page, 'cover').fill('Kofi Mensah')
    await nextTo(page, 'details')
    await question(page, 'note').fill(note)
    await activeStep(page).getByRole('button', { name: 'Send the request' }).click()
    await expect(page.getByRole('heading', { name: 'Your request is sent' })).toBeVisible()

    // The request names Hugo without asking, and waits
    const hugo = await apiAs(url, HUGO)
    const [stored, hugoId] = await Promise.all([
      findRecord(hugo, 'time_off_responses', ['note', note]),
      userIdOf(hugo),
    ]).finally(() => hugo.dispose())
    expect(stored).toBeDefined()
    expect(stored?.fields['requester']).toBe(hugoId)
    expect(stored?.fields['leave_type']).toBe('Annual leave')
    expect(stored?.fields['cover']).toBe('Kofi Mensah')
    expect(stored?.fields['start_date']).toBe('2026-12-14')
    expect(stored?.fields['status']).toBe('Pending')
  } finally {
    const ines = await apiAs(url, INES)
    try {
      await removeWhere(ines, 'time_off_responses', ['note', note])
    } finally {
      await ines.dispose()
    }
  }
}

const LAPTOP_REASON = 'Spec laptop: the build takes forty minutes on the current one.'

/** APP-TEMPLATE-STAFF-REQUESTS-006 — leaves the request in place when `keep` is set. */
async function expectEquipmentLaptopRequest(page: Page, url: string, keep = false): Promise<void> {
  await signIn(page, url, HUGO)
  try {
    await page.goto(`${url}${EQUIPMENT_FORM}`)
    await pickChoice(page, 'team', 'Engineering')

    // A software licence asks which software; a laptop asks for a quote instead
    await pickChoice(page, 'item', 'Software licence')
    await expect(question(page, 'software_name')).toBeVisible()
    await expect(question(page, 'quote')).toBeHidden()
    await pickChoice(page, 'item', 'Laptop')
    await expect(question(page, 'quote')).toBeVisible()
    await expect(question(page, 'software_name')).toBeHidden()

    await nextTo(page, 'why')
    await activeStep(page).getByRole('textbox', { name: 'Needed by' }).fill('12/01/2026')
    await question(page, 'estimated_cost').fill('1890')
    await question(page, 'justification').fill(LAPTOP_REASON)
    await activeStep(page).getByRole('radio', { name: '5 of 5' }).check()
    await activeStep(page).getByRole('button', { name: 'Send the request' }).click()
    await expect(page.getByRole('heading', { name: 'Your request is sent' })).toBeVisible()

    // My requests lists it, Pending, beside his earlier ones
    await page.goto(`${url}/my-requests`)
    const mine = page.getByRole('region', { name: 'My equipment' })
    const row = mine.locator('tbody tr').filter({ hasText: '€1,890' })
    await expect(row).toHaveCount(1)
    await expect(row).toContainText('Laptop')
    await expect(row).toContainText('Pending')
    await expect(mine.locator('tbody tr').filter({ hasText: 'Software licence' })).toHaveCount(1)
  } finally {
    if (!keep) {
      const ines = await apiAs(url, INES)
      try {
        await removeWhere(ines, 'equipment_responses', ['justification', LAPTOP_REASON])
      } finally {
        await ines.dispose()
      }
    }
  }
}

/**
 * APP-TEMPLATE-STAFF-REQUESTS-007 — Ines approves Hugo's laptop request on
 * /approvals. The request is the one the form filed (006), or one filed through
 * the API when it does not exist yet.
 */
async function expectManagerApproves(page: Page, url: string): Promise<void> {
  const ines = await apiAs(url, INES)
  try {
    if (
      (await findRecord(ines, 'equipment_responses', ['justification', LAPTOP_REASON])) ===
      undefined
    ) {
      const hugo = await apiAs(url, HUGO)
      try {
        const created = await hugo.post('/api/tables/equipment_responses/records', {
          data: {
            fields: {
              requester: await userIdOf(hugo),
              team: 'Engineering',
              item: 'Laptop',
              needed_by: '2026-12-01',
              estimated_cost: 1890,
              justification: LAPTOP_REASON,
              urgency: 5,
            },
          },
        })
        expect(created.status(), await created.text()).toBe(201)
      } finally {
        await hugo.dispose()
      }
    }
    const filed = await findRecord(ines, 'equipment_responses', ['justification', LAPTOP_REASON])
    if (filed === undefined) throw new Error('the laptop request was not filed')
    expect(filed.fields['status']).toBe('Pending')

    // The request waits on the manager's list, with Approve and Decline on its row
    await signIn(page, url, INES)
    await page.goto(`${url}/approvals`)
    await expect(page.getByRole('heading', { level: 1, name: 'Approvals' })).toBeVisible()
    const queue = page.getByRole('region', { name: 'Equipment to decide' })
    const row = queue.locator(`tr[data-row-id="${filed.id}"]`)
    await expect(row).toContainText('Hugo Brandt')
    await expect(row.getByRole('button', { name: 'Decline' })).toBeVisible()

    // Approved, it leaves the list
    await row.getByRole('button', { name: 'Approve' }).click()
    await expect(page.getByText('Equipment approved').first()).toBeVisible()
    await expect(row).toHaveCount(0)

    // And the automation writes the day of the decision beside it
    await expect
      .poll(
        async () =>
          (await findRecord(ines, 'equipment_responses', ['justification', LAPTOP_REASON]))?.fields[
            'decided_on'
          ] ?? null,
        { timeout: 30_000 }
      )
      .not.toBeNull()
    const decided = await findRecord(ines, 'equipment_responses', ['justification', LAPTOP_REASON])
    expect(decided?.fields['status']).toBe('Approved')
    expect(todayCandidates()).toContain(String(decided?.fields['decided_on']).slice(0, 10))
  } finally {
    await removeWhere(ines, 'equipment_responses', ['justification', LAPTOP_REASON])
    await ines.dispose()
  }
}

/** APP-TEMPLATE-STAFF-REQUESTS-008 */
async function expectOnboardingCheckIsScored(page: Page, url: string): Promise<void> {
  const ines = await apiAs(url, INES)
  try {
    // Hugo takes the check again and gets one right answer out of four
    const hugo = await apiAs(url, HUGO)
    try {
      const low = await hugo.post('/api/tables/onboarding_check_responses/records', {
        data: {
          fields: {
            requester: await userIdOf(hugo),
            team: 'Finance',
            who_approves: 'Nobody, it is automatic',
            new_laptop: 'An email to a colleague',
            old_laptop: 'Keep it as a spare',
            client_files: 'The company drive',
          },
        },
      })
      expect(low.status(), await low.text()).toBe(201)
    } finally {
      await hugo.dispose()
    }

    // Kofi takes it again too, three right answers out of four
    await signIn(page, url, KOFI)
    await page.goto(`${url}${ONBOARDING_FORM}`)
    await pickChoice(page, 'team', 'Sales')
    await activeStep(page).getByRole('radio', { name: '4 of 5' }).check()
    await nextTo(page, 'questions')
    await pickChoice(page, 'who_approves', 'Your manager')
    await pickChoice(page, 'new_laptop', 'The equipment request form')
    await pickChoice(page, 'old_laptop', 'Pass it to a colleague')
    await pickChoice(page, 'client_files', 'The company drive')
    await activeStep(page).getByRole('button', { name: 'Send my answers' }).click()
    await expect(page.getByRole('heading', { name: 'Thank you' })).toBeVisible()

    // The table scores it from the answers: 3 out of 4, Passed
    const stored = await findRecord(ines, 'onboarding_check_responses', ['team', 'Sales'])
    expect(stored).toBeDefined()
    expect(Number(stored?.fields['score'])).toBe(3)
    expect(stored?.fields['result']).toBe('Passed')

    // The manager's To go over view keeps the two checks below three, lowest first
    await signIn(page, url, INES)
    await page.goto(`${url}/onboarding_check_responses`)
    await expect(page.getByRole('heading', { level: 1, name: 'Onboarding checks' })).toBeVisible()
    const grid = page.locator('[data-component-type="data-table"]')
    await expect(recordRows(grid)).toHaveCount(5)
    await page
      .getByRole('group', { name: 'Views' })
      .getByRole('button', { name: 'To go over', exact: true })
      .click()
    await expect(recordRows(grid)).toHaveCount(2)
    await expect(recordRows(grid).nth(0)).toContainText('Hugo Brandt')
    await expect(recordRows(grid).nth(0)).toContainText('To go over')
    await expect(recordRows(grid).nth(1)).toContainText('Kofi Mensah')
    await expect(grid).not.toContainText('Sales')
  } finally {
    await removeWhere(ines, 'onboarding_check_responses', ['team', 'Sales'])
    await removeWhere(ines, 'onboarding_check_responses', ['team', 'Finance'])
    await ines.dispose()
  }
}

/** APP-TEMPLATE-STAFF-REQUESTS-009 */
async function expectResponsesGrids(page: Page, url: string): Promise<void> {
  await signIn(page, url, INES)

  // Time off: every request, counted, with its controls and its views by decision
  await page.goto(`${url}/time_off_responses`)
  await expect(page.getByRole('heading', { level: 1, name: 'Time off' })).toBeVisible()
  const grid = page.locator('[data-component-type="data-table"]')
  await expect(recordRows(grid)).toHaveCount(6)
  await expect(grid.locator('tfoot')).toContainText('Requests: 6')
  const controls = page.getByRole('group', { name: 'Time-off controls' })
  await expect(controls.getByRole('button', { name: 'Export CSV' })).toBeVisible()
  await expect(controls.getByRole('searchbox', { name: 'Search time off' })).toBeVisible()
  await expect(controls.getByRole('combobox', { name: 'Decision' })).toBeVisible()
  const views = page.getByRole('group', { name: 'Views' })
  await views.getByRole('button', { name: 'Pending', exact: true }).click()
  await expect(recordRows(grid)).toHaveCount(2)
  await views.getByRole('button', { name: 'Declined', exact: true }).click()
  await expect(recordRows(grid)).toHaveCount(1)
  await expect(recordRows(grid).first()).toContainText('Hugo Brandt')

  // A row opens the whole request, the reason for the decline included
  await recordRows(grid).first().locator('td[data-field="requester"]').click()
  const sheet = page.getByRole('dialog')
  await expect(sheet).toBeVisible()
  await expect(sheet).toContainText('The audit runs that week.')

  // Equipment: six requests, the cost added up in the footer
  await page.goto(`${url}/equipment_responses`)
  await expect(page.getByRole('heading', { level: 1, name: 'Equipment' })).toBeVisible()
  await expect(recordRows(grid)).toHaveCount(6)
  await expect(grid.locator('tfoot')).toContainText('Requests: 6')
  // 1450 + 240 + 320 + 890 + 520 + 780
  await expect(grid.locator('tfoot')).toContainText('4,200')
}

/** APP-TEMPLATE-STAFF-REQUESTS-010 */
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
      await signIn(page, server.url, INES)

      // The approvals say nothing waits, and when something will
      await page.goto(`${server.url}/approvals`)
      await expect(page.getByText('No time off waits for you.').first()).toBeVisible()
      await expect(page.getByText('No equipment request waits for you.').first()).toBeVisible()

      // Each responses grid says it is empty and where its requests come from
      await page.goto(`${server.url}/equipment_responses`)
      await expect(page.getByText('No equipment requests yet.').first()).toBeVisible()
      await expect(
        page.getByText('Share the form at /forms/equipment', { exact: false }).first()
      ).toBeVisible()
      await expect(recordRows(page.locator('[data-component-type="data-table"]'))).toHaveCount(0)

      // The summary reads zero and says what each chart waits for
      await page.goto(`${server.url}/`)
      await expectFigure(page, 'Time off waiting', '0')
      await expectFigure(page, 'Equipment waiting', '0')
      await expect(
        page.getByText('Each type of leave appears here once someone asks for time off.').first()
      ).toBeVisible()
      await expect(
        page.getByText('No approved leave ahead.', { exact: false }).first()
      ).toBeVisible()

      // And the forms answer the signed-in admin, ready for the first request
      for (const form of [TIME_OFF_FORM, EQUIPMENT_FORM, ONBOARDING_FORM]) {
        expect((await page.request.get(`${server.url}${form}`)).status(), form).toBe(200)
      }
    } finally {
      await server.cleanup()
    }
  } finally {
    await ws.cleanup()
  }
}

const text = (value: string): XlsxCell => ({ value })

/**
 * A responses workbook laid out as Microsoft Forms' "Open results in Excel"
 * lays it out: the response details first, then a column per question. The
 * tools column holds a multiple choice, its answers joined by `;`.
 */
const responsesWorkbook = (): Buffer =>
  buildXlsx([
    {
      name: 'Sheet1',
      rows: [
        [
          'ID',
          'Start time',
          'Completion time',
          'Email',
          'Name',
          'Which office do you work from?',
          'Which tools did you need set up?',
          'How many days did setup take?',
        ].map(text),
        [
          { value: 1 },
          text('10/6/26 9:02:11'),
          text('10/6/26 9:05:40'),
          text('amara.okafor@meridian.example'),
          text('Amara Okafor'),
          text('Lyon'),
          text('Laptop;Monitor;'),
          { value: 2 },
        ],
        [
          { value: 2 },
          text('10/7/26 14:11:03'),
          text('10/7/26 14:13:27'),
          text('jonas.berg@meridian.example'),
          text('Jonas Berg'),
          text('Rotterdam'),
          text('Laptop;Phone;'),
          { value: 1 },
        ],
        [
          { value: 3 },
          text('10/9/26 10:44:52'),
          text('10/9/26 10:47:09'),
          text('mei.tanaka@meridian.example'),
          text('Mei Tanaka'),
          text('Lyon'),
          text('Monitor;'),
          { value: 3 },
        ],
      ],
    },
  ])

/** APP-TEMPLATE-STAFF-REQUESTS-011 */
async function expectResponsesWorkbookLands(): Promise<void> {
  const ws = await scaffoldWithoutDemo()
  try {
    await writeFile(join(ws.dir, 'Responses.xlsx'), responsesWorkbook())
    const env = serverEnv(ws.dataDir)

    // The dry run says the form was inferred from the responses, and what it would add
    const dryRun = await captureCliCommand(
      'import',
      ['./Responses.xlsx', '--from', 'microsoft-forms', '--config', 'app.yaml'],
      { cwd: ws.dir, env, timeout: 90_000 }
    )
    expect(dryRun.exitCode, dryRun.stderr).toBe(0)
    expect(dryRun.stdout).toContain('responses_responses')
    expect(dryRun.stdout).toMatch(/inferred from the response/i)

    // Written and applied, its three responses are loaded
    const imported = await captureCliCommand(
      'import',
      [
        './Responses.xlsx',
        '--from',
        'microsoft-forms',
        '--config',
        'app.yaml',
        '--write',
        '--apply',
      ],
      { cwd: ws.dir, env, timeout: 90_000 }
    )
    expect(imported.exitCode, imported.stderr).toBe(0)
    expect(imported.stdout).toContain('responses_responses: 3 inserted')
    const validated = await captureCliCommand('validate', [ws.configPath], { timeout: 60_000 })
    expect(validated.exitCode, validated.stderr).toBe(0)

    const server = await startCliWithConfigFile(ws.configPath, {
      port: 0,
      dataDir: ws.dataDir,
      env,
    })
    try {
      const api = await apiAs(server.url, INES)
      try {
        // The inferred form answers at its own address, named after the file
        expect((await api.get('/forms/responses')).status()).toBe(200)

        // Its three responses are in their table, with the respondents and the multiple choice
        const records = await listRecords(api, 'responses_responses')
        expect(records).toHaveLength(3)
        const all = JSON.stringify(records)
        for (const name of ['Amara Okafor', 'Jonas Berg', 'Mei Tanaka']) {
          expect(all).toContain(name)
        }
        expect(all).toContain('Rotterdam')
        expect(all).toContain('Phone')

        // And the template's own forms still answer beside it
        for (const form of [TIME_OFF_FORM, EQUIPMENT_FORM, ONBOARDING_FORM]) {
          expect((await api.get(form)).status(), form).toBe(200)
        }
      } finally {
        await api.dispose()
      }
    } finally {
      await server.cleanup()
    }
  } finally {
    await ws.cleanup()
  }
}

test.describe('US-TEMPLATE-STAFF-REQUESTS-001: The Meridian Desk requests demo', () => {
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
    'APP-TEMPLATE-STAFF-REQUESTS-001: validates, boots, names Meridian Desk on sign-in, and sends strangers to sign in from every page and every form',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the template as scaffolded, booted on its seed
      // WHEN: it is validated, and its pages, records and forms are requested without a session
      // THEN: it validates, the sign-in page names the desk, every page and every form
      // redirects to sign-in, and the records API answers 401
      await expectValidatesAndKeepsStrangersOut(page, url())
    }
  )

  test(
    'APP-TEMPLATE-STAFF-REQUESTS-002: the manager and a member sign in to the Summary; the manager is led to the approvals and the responses, the member to the three forms only',
    { tag: ['@spec', '@domain:templates'] },
    async ({ browser }) => {
      for (const email of [INES, HUGO]) {
        const context = await browser.newContext()
        const page = await context.newPage()
        try {
          // GIVEN: the sign-in page
          // WHEN: a seeded account signs in with the seed password
          // THEN: it lands on the Summary, with the sidebar of its role
          await expectSignsInToTheSummary(page, url(), email)
        } finally {
          await context.close()
        }
      }
    }
  )

  test(
    'APP-TEMPLATE-STAFF-REQUESTS-003: the Summary counts the desk for the manager (2 and 3 waiting, 4 decided, €1,410 approved, 3 average) and only their own requests for a member',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the seeded desk, and one more leave decided 55 days ago
      // WHEN: Ines, then Hugo, open the Summary
      // THEN: Ines reads five figures, four charts and the leave starting soon;
      // Hugo reads one time-off and one equipment request waiting, his own
      await expectSummaryFigures(page, url())
    }
  )

  test(
    'APP-TEMPLATE-STAFF-REQUESTS-004: a member reads only their own requests, another member request by id, the survey answers and the drafted explanations answer them 404, they cannot decide or delete one (404), and the manager pages answer them 404',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: Hugo, a member with three time-off and two equipment requests
      // WHEN: he lists each table, asks for another member's rows by id, lists the survey and the explanations, tries to approve and delete his pending leave, and opens the manager pages
      // THEN: he reads only his own rows, every other read answers 404, both writes answer 404 and the request still waits,
      // and /approvals and the three grids answer 404
      await expectMemberReadsOwnRequestsOnly(page, url())
    }
  )

  test(
    'APP-TEMPLATE-STAFF-REQUESTS-005: the time-off form asks who covers planned leave and holds the step until answered, asks for a doctor note on sick leave, and files the request in the member name, Pending',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: Hugo, signed in, on /forms/time-off
      // WHEN: he picks Annual leave and presses Next without a cover, switches to Sick leave,
      // then back, names his cover and sends the request
      // THEN: the cover question appears and is required, the doctor's note replaces it on
      // sick leave, and the stored request names Hugo as requester and is Pending
      await expectTimeOffAsksWhatTheLeaveNeeds(page, url())
    }
  )

  test(
    'APP-TEMPLATE-STAFF-REQUESTS-006: the equipment form asks which software for a licence and for a quote for a laptop; the laptop request appears under My requests as Pending',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: Hugo, signed in, on /forms/equipment
      // WHEN: he picks Software licence, then Laptop, and sends a €1,890 laptop request
      // THEN: the software question, then the quote question, show in turn, and
      // My requests lists the laptop as Pending beside his approved licence
      await expectEquipmentLaptopRequest(page, url())
    }
  )

  test(
    'APP-TEMPLATE-STAFF-REQUESTS-007: the manager approves a laptop request on /approvals; it leaves the list and the day of the decision is written beside it',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: Hugo's pending laptop request
      // WHEN: Ines presses Approve on its row of Equipment to decide
      // THEN: the row leaves the list, the request is Approved, and the
      // date-equipment-decision automation writes today under decided_on
      await expectManagerApproves(page, url())
    }
  )

  test(
    'APP-TEMPLATE-STAFF-REQUESTS-008: the onboarding check is scored from its answers (three right is 3, Passed), and To go over keeps the two checks below three, lowest first',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: a check Hugo sent with one right answer, and Kofi, a member, on /forms/onboarding-check
      // WHEN: he answers three of the four questions right, then Ines opens the To go over view
      // THEN: the stored check scores 3 and reads Passed, and To go over lists Hugo's
      // new check (1) before Kofi's seeded one (2) and not the one that passed
      await expectOnboardingCheckIsScored(page, url())
    }
  )

  test(
    'APP-TEMPLATE-STAFF-REQUESTS-009: the responses grids list every request with a count, their controls and views by decision, and a row opens the whole request',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: Ines, signed in
      // WHEN: she opens Time off, picks the Pending then Declined views and a row, then Equipment
      // THEN: six requests counted, two pending, the declined one opens with its
      // reason, and the equipment footer counts six requests and adds up their cost
      await expectResponsesGrids(page, url())
    }
  )
})

test.describe('US-TEMPLATE-STAFF-REQUESTS-001: starting empty, and bringing a responses workbook', () => {
  test(
    'APP-TEMPLATE-STAFF-REQUESTS-010: the --no-demo scaffold validates, boots, says each page is empty and where requests come from, and its forms answer',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      test.setTimeout(180_000)
      // GIVEN: the template scaffolded with sovrium init --template staff-requests --no-demo
      // WHEN: it is validated and started, and the admin opens Approvals, Equipment and the Summary
      // THEN: no seed was scaffolded, it validates, each page shows its empty message,
      // the summary reads zero, and the three forms answer 200
      await expectEmptyScaffoldGuides(page)
    }
  )

  test(
    'APP-TEMPLATE-STAFF-REQUESTS-011: a Microsoft Forms responses workbook imported into the empty scaffold with --from microsoft-forms --write --apply answers as an inferred form with its responses loaded',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      test.setTimeout(240_000)
      // GIVEN: the --no-demo scaffold, and a Responses.xlsx with three responses
      // WHEN: sovrium import ./Responses.xlsx --from microsoft-forms, a dry run, then --write --apply
      // THEN: the dry run says the form was inferred, 3 responses are inserted, /forms/responses
      // answers, the records API lists the three, and the template's own forms still answer
      await expectResponsesWorkbookLands()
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
    'APP-TEMPLATE-STAFF-REQUESTS-REGRESSION: the Meridian Desk storyline runs end to end, then starts empty and imports a responses workbook',
    { tag: ['@regression', '@domain:templates'] },
    async ({ page }) => {
      test.setTimeout(600_000)

      await test.step('APP-TEMPLATE-STAFF-REQUESTS-001: validates, keeps strangers out, forms send them to sign in', async () => {
        await expectValidatesAndKeepsStrangersOut(page, url())
      })

      await test.step('APP-TEMPLATE-STAFF-REQUESTS-002: Hugo signs in to the Summary', async () => {
        await expectSignsInToTheSummary(page, url(), HUGO)
      })

      await test.step('APP-TEMPLATE-STAFF-REQUESTS-003: the Summary figures, desk-wide and scoped', async () => {
        await expectSummaryFigures(page, url())
      })

      await test.step('APP-TEMPLATE-STAFF-REQUESTS-004: a member reads only their own requests', async () => {
        await expectMemberReadsOwnRequestsOnly(page, url())
      })

      await test.step('APP-TEMPLATE-STAFF-REQUESTS-005: the time-off form follows the leave type', async () => {
        await expectTimeOffAsksWhatTheLeaveNeeds(page, url())
      })

      await test.step('APP-TEMPLATE-STAFF-REQUESTS-006: Hugo asks for a laptop, Pending under My requests', async () => {
        await expectEquipmentLaptopRequest(page, url(), true)
      })

      await test.step('APP-TEMPLATE-STAFF-REQUESTS-007: Ines approves it, the decision is dated', async () => {
        await expectManagerApproves(page, url())
      })

      await test.step('APP-TEMPLATE-STAFF-REQUESTS-008: the onboarding check is scored', async () => {
        await expectOnboardingCheckIsScored(page, url())
      })

      await test.step('APP-TEMPLATE-STAFF-REQUESTS-009: the responses grids and their views', async () => {
        await expectResponsesGrids(page, url())
      })

      // Reboot: the empty scaffold, its own server
      await test.step('APP-TEMPLATE-STAFF-REQUESTS-010: the --no-demo scaffold starts empty, with guidance', async () => {
        await expectEmptyScaffoldGuides(page)
      })

      // Reboot: the empty scaffold again, with a responses workbook imported into it
      await test.step('APP-TEMPLATE-STAFF-REQUESTS-011: a responses workbook lands', async () => {
        await expectResponsesWorkbookLands()
      })
    }
  )
})
