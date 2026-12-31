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
import { mailIdsOf } from '@/specs/signatures/_signing-app'
import type { CliServerResult } from '@/specs/fixtures/types'
import type { APIRequestContext, Browser, Locator, Page } from '@playwright/test'

/**
 * E2E Tests for the client-intake template (the Brightwell Clinic demo)
 *
 * Source: docs/user-stories/template-apps/client-intake/stories.md
 *
 * These specs boot the template's own `app.yaml`, seed it from its own `seed/`
 * with `--today 2026-11-09`, and sign in with the accounts that seed creates.
 * They assert the template's CONFIGURATION: its public intake and the two rules
 * written on it, its hidden referral and its card upload, the automation that
 * flags urgent intakes, the review queue and its decisions, the consent sent
 * for signature once an intake is approved, its roles, its appointments and
 * its summary. That a multi-step form advances, a view sorts or a signing flow
 * seals a PDF is proven by the platform's own specs; here it is proven that
 * this template wires them where its storyline needs them.
 *
 * Two criteria scaffold the template instead of booting it in place: the empty
 * scaffold (`sovrium init --template client-intake --no-demo`) and the "my form
 * lands" proof, which imports the pinned Jotform sandbox form from the fake
 * vendor server into that empty scaffold. No spec calls a real vendor API.
 */

const CONFIG_PATH = templateConfig('client-intake')

/** The seed's "today": every appointment in `seed/` is counted from it (a Monday). */
const SEED_DAY = '2026-11-09'
const SEED_CLOCK = new Date('2026-11-09T10:00:00')

const SEED_PASSWORD = 'Brightwell-Demo-Password-2026'
const INES = 'ines.marchetti@brightwell.example'
const TOMAS = 'tomas.berg@brightwell.example'

/** Any Jotform form id: the fake vendor server answers the sandbox capture for all of them. */
const JOTFORM_FORM_ID = '241000000000001'

const INTAKE = '/forms/patient-intake'

/**
 * The shared mail catcher, with an address space of this file's own: the
 * consent criterion points a seeded patient at it, so the signing link is read
 * from an address no other run sends to.
 */
const mailpit = new MailpitHelper()

interface BootedApp {
  readonly server: CliServerResult
  readonly url: string
  readonly dataDir: string
}

/** The server environment of a booted copy: its own data, Ines as the first admin, mail on. */
const serverEnv = (dataDir: string): Record<string, string> => ({
  SOVRIUM_DATA_DIR: dataDir,
  DATABASE_URL: `file:${join(dataDir, 'database.db')}`,
  AUTH_SECRET: 'client-intake-spec-auth-secret-0123',
  AUTH_ADMIN_EMAIL: INES,
  AUTH_ADMIN_PASSWORD: SEED_PASSWORD,
  AUTH_ADMIN_NAME: 'Ines Marchetti',
  SOVRIUM_SEED_PASSWORD: SEED_PASSWORD,
  ...mailpit.getSmtpEnv('intake@brightwell.example', { fromName: 'Brightwell Clinic' }),
})

/**
 * Seed a private copy of the template's database, then boot the template on it.
 * The template closes sign-up, so its first administrator comes from
 * `AUTH_ADMIN_*`, exactly as the scaffolded `.env.example` says.
 */
async function bootSeededTemplate(): Promise<BootedApp> {
  const dataDir = await mkdtemp(join(tmpdir(), 'sovrium-template-client-intake-'))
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

const intakeOf = (api: APIRequestContext, base: string, name: string): Promise<RecordRow> =>
  recordBy(api, base, 'patient_intake_responses', ['full_name', name])

/** Put fields of an intake back to their seeded values, as the admin. */
async function restoreIntake(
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
const recordRows = (grid: Locator): Locator =>
  grid.locator('table tbody tr:not([data-add-row]):has(td[data-field])')

const kpiCard = (page: Page, label: string): Locator =>
  page.locator('[data-component-type="kpi"]').filter({ hasText: label })

/** A figure's card reads its label followed by exactly `value`. */
async function expectFigure(page: Page, label: string, value: string): Promise<void> {
  await expect(kpiCard(page, label), label).toHaveText(new RegExp(`^\\s*${label}\\s*${value}\\s*$`))
}

// ── The intake, answered as a patient answers it ──────────────────────────────

/** The intake's step on screen. */
const activeStep = (page: Page): Locator => page.locator('[data-step-active="true"]')

/** Press Next and wait until the intake shows the step `id`. */
async function nextTo(page: Page, id: string): Promise<void> {
  await activeStep(page).getByRole('button', { name: 'Next', exact: true }).click()
  await expect(page.locator(`[data-step="${id}"][data-step-active="true"]`)).toBeVisible()
}

/** Pick the reason for the visit (a Select). */
async function pickReason(page: Page, label: string): Promise<void> {
  const trigger = activeStep(page).locator('[role="combobox"][data-name="reason"]')
  await expect(trigger).toBeEnabled()
  await trigger.click()
  await page.getByRole('option', { name: label, exact: true }).click()
  await expect(trigger).toContainText(label)
}

interface Patient {
  readonly name: string
  /** Typed as the date picker reads it, month first. */
  readonly birth: string
  readonly email: string
  readonly phone: string
}

/** A one-pixel PNG: what a phone photo of an insurance card is to the form. */
const CARD_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64'
)
const CARD_FILE = 'insurance-card-front.png'

/** Fill the first step, the card included when `withCard`, and move to the visit step. */
async function answerAboutYou(page: Page, patient: Patient, withCard: boolean): Promise<void> {
  await expect(page.locator('[data-step="about-you"][data-step-active="true"]')).toBeVisible()
  const step = activeStep(page)
  await step.locator('[name="full_name"]').fill(patient.name)
  await step.getByRole('textbox', { name: 'Date of birth' }).fill(patient.birth)
  await step.locator('[name="email"]').fill(patient.email)
  await step.locator('[name="phone"]').fill(patient.phone)
  if (withCard) {
    await step.locator('input[type="file"][name="insurance_card"]').setInputFiles({
      name: CARD_FILE,
      mimeType: 'image/png',
      buffer: CARD_PNG,
    })
  }
  await nextTo(page, 'visit')
}

/** Delete the intakes a criterion created, as the admin. */
async function removeIntakes(
  api: APIRequestContext,
  url: string,
  names: readonly string[]
): Promise<void> {
  for (const row of await listRecords(api, url, 'patient_intake_responses')) {
    if (names.includes(String(row.fields['full_name']))) {
      await api.delete(`${url}/api/tables/patient_intake_responses/records/${row.id}`)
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
  const parent = await mkdtemp(join(tmpdir(), 'sovrium-client-intake-no-demo-'))
  const dir = join(parent, 'app')
  const result = await captureCliCommand(
    'init',
    ['--template', 'client-intake', '--no-demo', dir],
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

const TEAM_PAGES = [
  '/',
  '/review',
  '/patient_intake_responses',
  '/appointments',
  '/appointments/calendar',
]

/** APP-TEMPLATE-CLIENT-INTAKE-001 */
async function expectValidatesAndGuardsItsPages(page: Page, url: string): Promise<void> {
  // The template validates as shipped
  const validated = await captureCliCommand('validate', [CONFIG_PATH], { timeout: 60_000 })
  expect(validated.exitCode, validated.stderr).toBe(0)

  // The sign-in page names the clinic
  await page.goto(`${url}/sign-in`)
  await expect(page.getByText('Brightwell Clinic').first()).toBeVisible()

  // Every team page sends an anonymous visitor to sign in
  for (const path of TEAM_PAGES) {
    const response = await fetch(`${url}${path}`, { redirect: 'manual' })
    expect(response.status, path).toBeGreaterThanOrEqual(300)
    expect(response.status, path).toBeLessThan(400)
    expect(response.headers.get('location') ?? '', path).toContain('/sign-in')
  }

  // The records API lists no patient to an anonymous caller
  for (const table of ['patient_intake_responses', 'appointments']) {
    const api = await fetch(`${url}/api/tables/${table}/records`)
    expect(api.status, table).not.toBe(200)
    expect(await api.text(), table).not.toContain('Lindqvist')
  }

  // The consent page names nobody without a valid link
  const consent = await fetch(`${url}/consent/not-a-real-token-0000000000`)
  expect(consent.status).toBe(404)
  expect(await consent.text()).not.toContain('Brandt')

  // And the intake itself answers anyone, with no account
  const intake = await fetch(`${url}${INTAKE}`)
  expect(intake.status).toBe(200)
  expect(await intake.text()).toContain('New patient intake')
}

/** APP-TEMPLATE-CLIENT-INTAKE-002 */
async function expectSignsInToTheSummary(page: Page, url: string, email: string): Promise<void> {
  await page.goto(`${url}/sign-in`)
  await waitForIslandReady(page, '[data-island="auth-form"]')
  await page.getByLabel(/email/i).fill(email)
  await page.getByLabel(/password/i).fill(SEED_PASSWORD)
  await page.getByRole('button', { name: /sign in/i }).click()
  await expect(page).toHaveURL(`${url}/`)
  await expect(page.getByRole('heading', { level: 1, name: 'Summary' })).toBeVisible()

  // The sidebar leads to the queue, every intake, the form itself, and the appointments
  const nav = page.getByRole('navigation').first()
  for (const label of [
    'Summary',
    'To review',
    'All intakes',
    'Open the intake form',
    'Appointments',
    'Calendar',
  ]) {
    await expect(nav.getByRole('link', { name: new RegExp(`^${label}`) })).toBeVisible()
  }
  await expect(nav.getByRole('link', { name: 'Open the intake form' })).toHaveAttribute(
    'href',
    INTAKE
  )
  // The queue's entry counts what still waits on someone: 3 waiting + 1 needing information
  await expect(nav.getByRole('link', { name: /^To review/ })).toContainText('4')
}

/** APP-TEMPLATE-CLIENT-INTAKE-003 */
async function expectSummaryFigures(page: Page, url: string): Promise<void> {
  await page.goto(`${url}/`)
  await expect(page.getByRole('heading', { level: 1, name: 'Summary' })).toBeVisible()

  // Four figures read from the six seeded intakes and the four appointments
  await expect(page.locator('[data-component-type="kpi"]')).toHaveCount(4)
  await expectFigure(page, 'Intakes', '6')
  await expectFigure(page, 'Waiting for review', '3')
  await expectFigure(page, 'Needs information', '1')
  await expectFigure(page, 'Visits booked', '2')

  // A chart by reason and a chart by status
  for (const region of ['Intakes by reason', 'Intakes by status']) {
    await expect(
      page.getByRole('region', { name: region }).locator('[data-component-type="chart"]'),
      region
    ).toHaveCount(1)
  }

  // The intakes still waiting, and only those
  const waiting = page.getByRole('region', { name: 'Waiting for review' })
  for (const name of ['Leila Haddad', 'Felix Brandt', 'Ana Costa']) {
    await expect(waiting, name).toContainText(name)
  }
  await expect(waiting).not.toContainText('Ruth Okonkwo')
  await expect(waiting).not.toContainText('Mara Lindqvist')
}

/** The review queue's patients, in the order the grid shows them. */
async function queueOrder(page: Page): Promise<readonly string[]> {
  const grid = page.locator('[data-component-type="data-table"]')
  // The name only: an unread row's first cell also says "Unread" to a screen reader, in a
  // visually hidden span, which is not part of the name
  return recordRows(grid)
    .locator('td[data-field="full_name"]')
    .evaluateAll((cells) =>
      cells.map((cell) => {
        const copy = cell.cloneNode(true) as HTMLElement
        for (const hidden of copy.querySelectorAll('.sr-only')) hidden.remove()
        return (copy.textContent ?? '').trim()
      })
    )
}

/** APP-TEMPLATE-CLIENT-INTAKE-004 */
async function expectReviewQueue(page: Page, url: string): Promise<void> {
  await page.goto(`${url}/review`)
  await expect(page.getByRole('heading', { level: 1, name: 'To review' })).toBeVisible()
  const grid = page.locator('[data-component-type="data-table"]')

  // Four intakes still wait on someone: the urgent two first, then the routine two, oldest first
  await expect(recordRows(grid)).toHaveCount(4)
  const order = await queueOrder(page)
  expect(order.slice(0, 2)).toEqual(['Leila Haddad', 'Ruth Okonkwo'])
  expect(order.slice(2)).toEqual(['Felix Brandt', 'Ana Costa'])

  // Each row decides in place
  const firstRow = recordRows(grid).first()
  await expect(firstRow.getByRole('button', { name: 'Approve' })).toBeVisible()
  await expect(firstRow.getByRole('button', { name: 'Decline' })).toBeVisible()

  // A row opens the whole intake in a read-only drawer, with the decisions in its footer
  await recordRows(grid)
    .filter({ hasText: 'Ruth Okonkwo' })
    .locator('td[data-field="reason"]')
    .click()
  const drawer = page.getByRole('dialog')
  await expect(drawer).toContainText('Ruth Okonkwo')
  await expect(drawer).toContainText("Asked the patient for the surgeon's discharge letter")
  // Ruth already waits on information: Approve and Decline remain, Ask for information does not
  await expect(drawer.getByRole('button', { name: 'Approve' })).toBeVisible()
  await expect(drawer.getByRole('button', { name: 'Decline' })).toBeVisible()
  await expect(drawer.getByRole('button', { name: 'Ask for information' })).toHaveCount(0)
  await expect(drawer.getByRole('button', { name: 'Edit' })).toBeVisible()

  // A decided intake shows no decision at all, only Edit, at its own address
  const mara = await intakeOf(page.request, url, 'Mara Lindqvist')
  await page.goto(`${url}/patient_intake_responses?record=${mara.id}`)
  const decided = page.getByRole('dialog')
  await expect(decided).toContainText('Mara Lindqvist')
  await expect(decided.getByRole('button', { name: 'Edit' })).toBeVisible()
  for (const label of ['Approve', 'Ask for information', 'Decline']) {
    await expect(decided.getByRole('button', { name: label }), label).toHaveCount(0)
  }
}

/** APP-TEMPLATE-CLIENT-INTAKE-005 */
async function expectDeclineLeavesTheQueue(page: Page, url: string): Promise<void> {
  const ana = await intakeOf(page.request, url, 'Ana Costa')
  try {
    await page.goto(`${url}/review`)
    const grid = page.locator('[data-component-type="data-table"]')
    await expect(recordRows(grid)).toHaveCount(4)
    await waitForIslandReady(page, '[data-island="table"]')

    // Decline asks first, then decides
    page.once('dialog', (dialog) => void dialog.accept())
    const row = recordRows(grid).filter({ hasText: 'Ana Costa' })
    await row.getByRole('button', { name: 'Decline' }).click()
    const confirm = page.getByRole('alertdialog')
    if (await confirm.isVisible().catch(() => false)) {
      await confirm.getByRole('button', { name: /decline|confirm|continue/i }).click()
    }

    // The intake is Declined and leaves the queue; it stays in All intakes
    await expect
      .poll(async () => (await intakeOf(page.request, url, 'Ana Costa')).fields['status'], {
        timeout: 15_000,
      })
      .toBe('Declined')
    await expect(recordRows(grid)).toHaveCount(3)
    await expect(grid).not.toContainText('Ana Costa')
  } finally {
    await restoreIntake(page.request, url, ana.id, { status: 'Waiting for review' })
  }
}

/** The signing link the consent mail carries, as a path. */
async function consentLinkFor(mailbox: string, seen: readonly string[]): Promise<string> {
  const email = await mailpit.waitForEmail(
    (e) => e.To[0]?.Address === mailpit.email(mailbox) && !seen.includes(e.ID)
  )
  const link = /\/consent\/[A-Za-z0-9_-]{20,}/.exec(email.Text)?.[0]
  expect(link, `no consent link in the mail to ${mailbox}`).toBeDefined()
  return link as string
}

/** APP-TEMPLATE-CLIENT-INTAKE-006 */
async function expectApprovalSendsTheConsent(
  page: Page,
  browser: Browser,
  url: string
): Promise<void> {
  // Tomas, a member, decides; Ines, the admin, sets the test inbox up and puts it back
  const ines = await apiAs(url, INES)
  const felix = await intakeOf(ines, url, 'Felix Brandt')
  try {
    expect(felix.fields['consent_form'], 'the seed attaches the consent PDF').toBeTruthy()
    expect(felix.fields['consent_status'] ?? null).toBeNull()
    await restoreIntake(ines, url, felix.id, { email: mailpit.email('felix') })
    const seen = await mailIdsOf(mailpit)

    // Tomas approves Felix from the intake's drawer in the queue
    await signIn(page, url, TOMAS)
    await page.goto(`${url}/review?record=${felix.id}`)
    const drawer = page.getByRole('dialog')
    await expect(drawer).toContainText('Felix Brandt')
    await drawer.getByRole('button', { name: 'Approve' }).click()
    await expect(page.getByText('Intake approved and its first visit booked.')).toBeVisible()

    // The consent is sent: the intake reads Sent to sign, and Felix receives his link
    await expect
      .poll(async () => (await intakeOf(ines, url, 'Felix Brandt')).fields['consent_status'], {
        timeout: 30_000,
      })
      .toBe('sent')
    const link = await consentLinkFor('felix', seen)

    // Felix opens the link with no account, reads whose consent it is, and signs by typing his name
    const context = await browser.newContext({ baseURL: url })
    try {
      const patient = await context.newPage()
      await patient.goto(link)
      await expect(
        patient.getByRole('heading', { level: 1, name: 'Consent to treatment' })
      ).toBeVisible()
      await expect(patient.getByText('For Felix Brandt.', { exact: false })).toBeVisible()
      const pad = patient.locator('[data-slot="signature-pad"]')
      await expect(pad.locator('[data-slot="signature-pad-statement"]')).toHaveText(
        'I, Felix Brandt, consent to assessment and treatment at Brightwell Clinic.'
      )
      await pad.getByRole('button', { name: 'Type your name instead' }).click()
      await pad.getByLabel('Full name').fill('Felix Brandt')
      const signed = patient.waitForResponse((answer) =>
        answer.url().endsWith('/api/signatures/sign')
      )
      await pad.getByRole('button', { name: 'Sign', exact: true }).click()
      expect((await signed).status()).toBe(200)
    } finally {
      await context.close()
    }

    // The intake comes back signed: completed, with the signed PDF and its proof file
    await expect
      .poll(async () => (await intakeOf(ines, url, 'Felix Brandt')).fields['consent_status'], {
        timeout: 60_000,
      })
      .toBe('completed')
    const done = (await intakeOf(ines, url, 'Felix Brandt')).fields
    expect(done['status']).toBe('Approved')
    for (const field of ['consent_signature', 'signed_consent', 'consent_proof']) {
      expect(done[field], `${field} after Felix signed`).toBeTruthy()
    }

    // And the drawer now shows the signed consent beside the proof
    await page.goto(`${url}/patient_intake_responses?record=${felix.id}`)
    const record = page.getByRole('dialog')
    await expect(record).toContainText('Signed consent')
    await expect(record).toContainText('Signature proof')
  } finally {
    // Put the decision and the address back; the signed consent stays, as a signature does
    await restoreIntake(ines, url, felix.id, {
      status: 'Waiting for review',
      email: 'felix.brandt@example.com',
    })
    await ines.dispose()
  }
}

/** APP-TEMPLATE-CLIENT-INTAKE-007 */
async function expectMemberCannotDelete(url: string): Promise<void> {
  const tomas = await apiAs(url, TOMAS)
  try {
    const ruth = await intakeOf(tomas, url, 'Ruth Okonkwo')
    const appointment = (await listRecords(tomas, url, 'appointments'))[0]
    if (appointment === undefined) throw new Error('the seed booked no appointment')

    // A member writes the review note…
    const edited = await tomas.patch(`/api/tables/patient_intake_responses/records/${ruth.id}`, {
      data: { fields: { review_note: 'Letter received by post, filed.' } },
    })
    expect(edited.status()).toBe(200)

    // …but deleting an intake or an appointment answers 404, never 403, and both stay
    expect(
      (await tomas.delete(`/api/tables/patient_intake_responses/records/${ruth.id}`)).status()
    ).toBe(404)
    expect(
      (await tomas.delete(`/api/tables/appointments/records/${appointment.id}`)).status()
    ).toBe(404)
    expect(
      (await listRecords(tomas, url, 'patient_intake_responses')).some((r) => r.id === ruth.id)
    ).toBe(true)
    expect(
      (await listRecords(tomas, url, 'appointments')).some((r) => r.id === appointment.id)
    ).toBe(true)

    // Put the note back, so the other criteria sharing this app read the seed
    await tomas.patch(`/api/tables/patient_intake_responses/records/${ruth.id}`, {
      data: { fields: { review_note: ruth.fields['review_note'] } },
    })
  } finally {
    await tomas.dispose()
  }
}

/** APP-TEMPLATE-CLIENT-INTAKE-008 */
async function expectAppointmentsAndCalendar(page: Page, url: string): Promise<void> {
  await page.goto(`${url}/appointments`)
  await expect(page.getByRole('heading', { level: 1, name: 'Appointments' })).toBeVisible()
  const grid = page.locator('[data-component-type="data-table"]')
  await expect(recordRows(grid)).toHaveCount(4)
  await expect(grid).toContainText('Lucas Moreau')

  // The week of the seed day on the calendar, each visit labelled with its patient
  await page.clock.setFixedTime(SEED_CLOCK)
  await page.goto(`${url}/appointments/calendar`)
  await expect(page.getByRole('heading', { level: 1, name: 'Calendar' })).toBeVisible()
  const calendar = page.locator('[data-component-type="event-calendar"]')
  const visits = calendar.locator('.fc-event')
  // Lucas today and on Thursday, Mara tomorrow
  await expect(visits.filter({ hasText: 'Lucas Moreau' })).toHaveCount(2)
  await expect(visits.filter({ hasText: 'Mara Lindqvist' })).toHaveCount(1)
  // Mara's first visit was last week, so it is not on this one
  await expect(visits).toHaveCount(3)
}

const NEW_PATIENT: Patient = {
  name: 'Noah Lindgren',
  birth: '03/14/1991',
  email: 'noah.lindgren@example.com',
  phone: '+44 20 7946 0101',
}

/** APP-TEMPLATE-CLIENT-INTAKE-009 */
async function expectSportsIntakeLandsUrgent(
  page: Page,
  patient: Page,
  url: string
): Promise<void> {
  // A stranger, signed out, opens the intake from a referring doctor's link
  const opened = await patient.goto(`${url}${INTAKE}?referral=GP-REF-17`)
  expect(opened?.status()).toBe(200)
  await answerAboutYou(patient, NEW_PATIENT, true)

  // A sports visit shows the pain scale, and it must be answered before going on
  const pain = activeStep(patient).getByLabel('How strong is the pain today?')
  await expect(pain).toBeHidden()
  await pickReason(patient, 'Sports injury')
  await expect(pain).toBeVisible()
  await activeStep(patient).getByRole('button', { name: 'Next', exact: true }).click()
  await expect(activeStep(patient).locator('[aria-invalid="true"][name="pain_level"]')).toHaveCount(
    1
  )
  await expect(patient.locator('[data-step="visit"][data-step-active="true"]')).toBeVisible()
  await pain.fill('9')

  // A new patient is asked about their health, then about their goals
  await nextTo(patient, 'history')
  await activeStep(patient).locator('[name="medications"]').fill('Ibuprofen 400 mg')
  await nextTo(patient, 'before-visit')
  await activeStep(patient).locator('[name="goals"]').fill('Running the half marathon in April')
  await activeStep(patient).getByRole('button', { name: 'Send my intake' }).click()
  await expect(patient.getByRole('heading', { name: 'Thank you, your intake is in' })).toBeVisible()

  await signIn(page, url, INES)
  try {
    // The intake holds every answer, the referral from the link and the card
    await expect
      .poll(
        async () =>
          (await listRecords(page.request, url, 'patient_intake_responses')).some(
            (r) => r.fields['full_name'] === NEW_PATIENT.name
          ),
        { timeout: 20_000 }
      )
      .toBe(true)
    const stored = (await intakeOf(page.request, url, NEW_PATIENT.name)).fields
    expect(stored['email']).toBe(NEW_PATIENT.email)
    expect(stored['date_of_birth']).toContain('1991-03-14')
    expect(stored['reason']).toBe('Sports injury')
    expect(Number(stored['pain_level'])).toBe(9)
    expect(stored['medications']).toBe('Ibuprofen 400 mg')
    expect(stored['referral']).toBe('GP-REF-17')
    expect(stored['status']).toBe('Waiting for review')
    expect(JSON.stringify(stored['insurance_card'] ?? null)).toContain(CARD_FILE)

    // The automation marks it Urgent, so it joins the urgent intakes at the top of the queue
    await expect
      .poll(async () => (await intakeOf(page.request, url, NEW_PATIENT.name)).fields['priority'], {
        timeout: 30_000,
      })
      .toBe('Urgent')
    await page.goto(`${url}/review`)
    await expect(recordRows(page.locator('[data-component-type="data-table"]'))).toHaveCount(5)
    expect((await queueOrder(page)).slice(0, 3)).toEqual([
      'Leila Haddad',
      'Ruth Okonkwo',
      NEW_PATIENT.name,
    ])
  } finally {
    await removeIntakes(page.request, url, [NEW_PATIENT.name])
  }
}

const RETURNING_PATIENT: Patient = {
  name: 'Greta Holm',
  birth: '07/02/1983',
  email: 'greta.holm@example.com',
  phone: '+44 20 7946 0102',
}

/** APP-TEMPLATE-CLIENT-INTAKE-010 */
async function expectReturningPatientSkipsHistory(
  page: Page,
  patient: Page,
  url: string
): Promise<void> {
  await patient.goto(`${url}${INTAKE}`)
  await answerAboutYou(patient, RETURNING_PATIENT, false)

  // A check-up asks no pain scale, so nothing holds the step
  const pain = activeStep(patient).getByLabel('How strong is the pain today?')
  await pickReason(patient, 'General check-up')
  await expect(pain).toBeHidden()

  // A returning patient goes straight from the visit to the last step, over the health questions
  await activeStep(patient)
    .getByRole('checkbox', { name: 'I have been treated at Brightwell before' })
    .check()
  await nextTo(patient, 'before-visit')
  await expect(patient.locator('[data-step="history"][data-step-active="true"]')).toHaveCount(0)
  await activeStep(patient).getByRole('button', { name: 'Send my intake' }).click()
  await expect(patient.getByRole('heading', { name: 'Thank you, your intake is in' })).toBeVisible()

  await signIn(page, url, INES)
  try {
    await expect
      .poll(
        async () =>
          (await listRecords(page.request, url, 'patient_intake_responses')).some(
            (r) => r.fields['full_name'] === RETURNING_PATIENT.name
          ),
        { timeout: 20_000 }
      )
      .toBe(true)
    const stored = (await intakeOf(page.request, url, RETURNING_PATIENT.name)).fields
    expect(stored['returning_patient']).toBe(true)
    expect(stored['reason']).toBe('General check-up')
    expect(stored['pain_level'] ?? null).toBeNull()
    expect(stored['medications'] ?? null).toBeNull()
    expect(stored['referral'] ?? null).toBeNull()
    // Neither rule of the urgent automation holds: the intake stays Routine
    expect(stored['priority']).toBe('Routine')
  } finally {
    await removeIntakes(page.request, url, [RETURNING_PATIENT.name])
  }
}

/** APP-TEMPLATE-CLIENT-INTAKE-011 */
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

      // Every grid says it is empty and where its rows come from
      await page.goto(`${server.url}/patient_intake_responses`)
      await expect(page.getByText('No intakes yet.').first()).toBeVisible()
      await expect(
        page.getByText('Share the form at /forms/patient-intake', { exact: false }).first()
      ).toBeVisible()
      await expect(recordRows(page.locator('[data-component-type="data-table"]'))).toHaveCount(0)

      await page.goto(`${server.url}/review`)
      await expect(page.getByText('Nothing waits for review.').first()).toBeVisible()

      await page.goto(`${server.url}/appointments`)
      await expect(page.getByText('No appointments booked yet.').first()).toBeVisible()

      // The summary reads zero and says what each chart waits for, rather than failing
      await page.goto(`${server.url}/`)
      await expectFigure(page, 'Intakes', '0')
      await expect(
        page.getByText('Each reason appears here once patients send their intake.').first()
      ).toBeVisible()
      await expect(
        page.getByText('Each decision appears here once the team reviews an intake.').first()
      ).toBeVisible()

      // And the intake answers, ready for its first patient
      expect((await fetch(`${server.url}${INTAKE}`)).status).toBe(200)
    } finally {
      await server.cleanup()
    }
  } finally {
    await ws.cleanup()
  }
}

/** APP-TEMPLATE-CLIENT-INTAKE-012 */
async function expectJotformLands(): Promise<void> {
  const vendor = await startImportVendorServer()
  const ws = await scaffoldWithoutDemo()
  try {
    // The form is fetched from the (fake) vendor into a snapshot
    const snapshot = join(ws.dir, '.sovrium-imports', 'jotform')
    const fetched = await captureCliCommand(
      'import',
      ['fetch', `jotform:${JOTFORM_FORM_ID}`, '--out', snapshot],
      {
        cwd: ws.dir,
        env: { ...vendor.env, JOTFORM_API_KEY: 'jf_spec_0123456789abcdef' },
        timeout: 90_000,
      }
    )
    expect(fetched.exitCode, fetched.stderr).toBe(0)

    // The dry run says what it would add, the form and its table, and reports the conditions
    const env = serverEnv(ws.dataDir)
    const dryRun = await captureCliCommand('import', [snapshot, '--config', ws.configPath], {
      cwd: ws.dir,
      env,
      timeout: 90_000,
    })
    expect(dryRun.exitCode, dryRun.stderr).toBe(0)
    expect(dryRun.stdout).toContain('event_registration_responses')
    expect(dryRun.stdout).toContain('event-registration')
    expect(dryRun.stdout).toMatch(/TODO/i)

    // Written and applied, its submissions are loaded
    const imported = await captureCliCommand(
      'import',
      [snapshot, '--config', ws.configPath, '--write', '--apply'],
      { cwd: ws.dir, env, timeout: 90_000 }
    )
    expect(imported.exitCode, imported.stderr).toBe(0)
    expect(imported.stdout).toContain('event_registration_responses: 3 inserted')
    const validated = await captureCliCommand('validate', [ws.configPath], { timeout: 60_000 })
    expect(validated.exitCode, validated.stderr).toBe(0)

    const server = await startCliWithConfigFile(ws.configPath, {
      port: 0,
      dataDir: ws.dataDir,
      env,
    })
    try {
      // The imported form answers at its own address, beside the template's intake
      expect((await fetch(`${server.url}/forms/event-registration`)).status).toBe(200)
      expect((await fetch(`${server.url}${INTAKE}`)).status).toBe(200)

      // And its three submissions are in their table
      const api = await apiAs(server.url, INES)
      try {
        const records = await listRecords(api, server.url, 'event_registration_responses')
        expect(records).toHaveLength(3)
        const text = JSON.stringify(records)
        for (const email of ['ada@example.com', 'bob@example.com', 'chloe@example.com']) {
          expect(text).toContain(email)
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

test.describe('US-TEMPLATE-CLIENT-INTAKE-001: The Brightwell Clinic patient intake demo', () => {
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
    'APP-TEMPLATE-CLIENT-INTAKE-001: validates, boots, names Brightwell Clinic on sign-in, guards the team pages and the consent page, and answers the intake to anyone',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the template as scaffolded, booted on its seed
      // WHEN: it is validated, and its pages are requested without a session
      // THEN: it validates, the sign-in page names the clinic, every team page redirects
      // to sign-in, the records API lists nothing, a consent link that is not one answers
      // 404, and the intake answers 200
      await expectValidatesAndGuardsItsPages(page, url())
    }
  )

  test(
    'APP-TEMPLATE-CLIENT-INTAKE-002: the admin and both members sign in and land on the Summary, whose sidebar leads to the queue with its count, every intake, the form, the appointments and the calendar',
    { tag: ['@spec', '@domain:templates'] },
    async ({ browser }) => {
      for (const email of [INES, TOMAS, 'amara.osei@brightwell.example']) {
        const context = await browser.newContext()
        const page = await context.newPage()
        try {
          // GIVEN: the sign-in page
          // WHEN: a seeded account signs in with the seed password
          // THEN: it lands on the Summary, with the six sidebar entries and 4 on To review
          await expectSignsInToTheSummary(page, url(), email)
        } finally {
          await context.close()
        }
      }
    }
  )

  test(
    'APP-TEMPLATE-CLIENT-INTAKE-003: the Summary counts the seed: 6 intakes, 3 waiting for review, 1 needing information, 2 visits booked, a chart by reason and by status, and the waiting intakes',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: Ines, signed in
      await signIn(page, url(), INES)
      // WHEN: she opens the Summary
      // THEN: four figures, two charts and the three intakes waiting for review
      await expectSummaryFigures(page, url())
    }
  )

  test(
    'APP-TEMPLATE-CLIENT-INTAKE-004: To review lists the four undecided intakes urgent first then oldest, with Approve and Decline on each row, and the drawer offers the decisions only while an intake waits',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: Ines, signed in
      await signIn(page, url(), INES)
      // WHEN: she opens To review, then Ruth's intake, then an approved intake at its address
      // THEN: Leila and Ruth (urgent) before Felix and Ana; Ruth's drawer offers Approve,
      // Decline and Edit but not Ask for information; an approved intake offers Edit only
      await expectReviewQueue(page, url())
    }
  )

  test(
    'APP-TEMPLATE-CLIENT-INTAKE-005: Decline on a queue row, once confirmed, marks the intake Declined and it leaves the queue',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: Ines, signed in, on To review
      await signIn(page, url(), INES)
      // WHEN: she declines Ana Costa from her row and confirms
      // THEN: Ana is Declined and the queue holds three intakes
      await expectDeclineLeavesTheQueue(page, url())
    }
  )

  test(
    'APP-TEMPLATE-CLIENT-INTAKE-006: a member approves an intake from its drawer, the patient is mailed a consent link, signs it with no account, and the intake reads completed with the signed PDF and its proof',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page, browser }) => {
      test.setTimeout(180_000)
      // GIVEN: Felix Brandt's intake, waiting, carrying the clinic's consent PDF
      // WHEN: Tomas, a member, approves it from the drawer, and Felix opens the mailed
      // /consent/<token> link and signs by typing his name
      // THEN: the request is sent, then completed; the intake holds the signature, the
      // signed consent and the proof file, and its drawer shows both files
      await expectApprovalSendsTheConsent(page, browser, url())
    }
  )

  test(
    'APP-TEMPLATE-CLIENT-INTAKE-007: a member writes a review note but cannot delete an intake or an appointment: each delete answers 404 and the record stays',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: Tomas, a member, and an intake and an appointment he can read
      // WHEN: he edits the intake's review note, then tries to delete each
      // THEN: the edit is accepted, both deletes answer 404, and both records are still there
      await expectMemberCannotDelete(url())
    }
  )

  test(
    'APP-TEMPLATE-CLIENT-INTAKE-008: Appointments lists the four seeded visits, and the Calendar opens on the current week with each visit labelled by its patient',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: Ines, signed in, on the seed day
      await signIn(page, url(), INES)
      // WHEN: she opens Appointments, then the Calendar
      // THEN: four rows; this week's three visits on the calendar, Mara's of last week not
      await expectAppointmentsAndCalendar(page, url())
    }
  )

  test(
    'APP-TEMPLATE-CLIENT-INTAKE-009: a new patient from a referral link uploads the card, must give the pain level of a sports visit, answers the health step and sends; the intake keeps the referral and the card, and is flagged Urgent',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page, browser }) => {
      const context = await browser.newContext()
      const patient = await context.newPage()
      try {
        // GIVEN: a signed-out stranger on /forms/patient-intake?referral=GP-REF-17
        // WHEN: they give their details and the card, pick Sports injury, try Next without
        // the pain level, give 9, answer the health step and the goals, and send
        // THEN: the pain scale appears and is required; Thank you; the intake holds every
        // answer, referral GP-REF-17 and the card; it turns Urgent and joins the top of the queue
        await expectSportsIntakeLandsUrgent(page, patient, url())
      } finally {
        await context.close()
      }
    }
  )

  test(
    'APP-TEMPLATE-CLIENT-INTAKE-010: a returning patient on a check-up is asked no pain level, skips the health step, and their intake stays Routine',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page, browser }) => {
      const context = await browser.newContext()
      const patient = await context.newPage()
      try {
        // GIVEN: a signed-out stranger on /forms/patient-intake
        // WHEN: they give their details, pick General check-up, tick the returning patient box
        // and press Next
        // THEN: no pain scale shows; the form goes straight to Before your visit; the intake
        // is stored as returning, with no pain, no medication and no referral, and Routine
        await expectReturningPatientSkipsHistory(page, patient, url())
      } finally {
        await context.close()
      }
    }
  )

  test.fixme(
    'APP-TEMPLATE-CLIENT-INTAKE-013: the consent is signed on the intake itself, with a signature field on the last step',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page, browser }) => {
      // RED: the template's intake form has no signature field, its consent being signed after
      // approval. A hosted form can hold one (APP-FORMS-412).
      // GIVEN: the intake with a required `kind: signature` consent field on its last step
      // WHEN: a signed-out patient draws their signature there and sends the intake
      // THEN: Thank you, and the intake holds the signature
      const context = await browser.newContext()
      const patient = await context.newPage()
      try {
        await patient.goto(`${url()}${INTAKE}`)
        await answerAboutYou(patient, RETURNING_PATIENT, false)
        await pickReason(patient, 'General check-up')
        await activeStep(patient)
          .getByRole('checkbox', { name: 'I have been treated at Brightwell before' })
          .check()
        await nextTo(patient, 'before-visit')
        const canvas = activeStep(patient).locator('canvas').first()
        await expect(canvas).toBeVisible()
        const box = await canvas.boundingBox()
        if (box === null) throw new Error('the signature canvas has no box')
        await patient.mouse.move(box.x + 10, box.y + box.height / 2)
        await patient.mouse.down()
        await patient.mouse.move(box.x + box.width - 10, box.y + box.height / 2)
        await patient.mouse.up()
        await activeStep(patient).getByRole('button', { name: 'Send my intake' }).click()
        await expect(
          patient.getByRole('heading', { name: 'Thank you, your intake is in' })
        ).toBeVisible()
        await signIn(page, url(), INES)
        const stored = (await intakeOf(page.request, url(), RETURNING_PATIENT.name)).fields
        expect(stored['consent_signature']).toBeTruthy()
      } finally {
        await context.close()
        await removeIntakes(page.request, url(), [RETURNING_PATIENT.name])
      }
    }
  )

  test.fixme(
    'APP-TEMPLATE-CLIENT-INTAKE-014: the insurance card is asked on the visit step, after the patient details, and lands in the intake',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page, browser }) => {
      // RED: the template's intake asks for the insurance card on its first step. A file question
      // on a later step is wired and sent (APP-FORMS-414).
      // GIVEN: the intake with the insurance card moved to the visit step
      // WHEN: a signed-out patient attaches the card there and sends the intake
      // THEN: the card shows as attached on the step, and the intake holds it
      const context = await browser.newContext()
      const patient = await context.newPage()
      try {
        await patient.goto(`${url()}${INTAKE}`)
        await answerAboutYou(patient, NEW_PATIENT, false)
        const card = activeStep(patient).locator('input[type="file"][name="insurance_card"]')
        await card.setInputFiles({ name: CARD_FILE, mimeType: 'image/png', buffer: CARD_PNG })
        await expect(activeStep(patient)).toContainText(CARD_FILE)
        await pickReason(patient, 'General check-up')
        await activeStep(patient)
          .getByRole('checkbox', { name: 'I have been treated at Brightwell before' })
          .check()
        await nextTo(patient, 'before-visit')
        await activeStep(patient).getByRole('button', { name: 'Send my intake' }).click()
        await signIn(page, url(), INES)
        const stored = (await intakeOf(page.request, url(), NEW_PATIENT.name)).fields
        expect(JSON.stringify(stored['insurance_card'] ?? null)).toContain(CARD_FILE)
      } finally {
        await context.close()
        await removeIntakes(page.request, url(), [NEW_PATIENT.name])
      }
    }
  )
})

test.describe('US-TEMPLATE-CLIENT-INTAKE-001: starting empty, and bringing a Jotform form', () => {
  test(
    'APP-TEMPLATE-CLIENT-INTAKE-011: the --no-demo scaffold validates, boots, says each page is empty and where intakes come from, and the intake answers',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      test.setTimeout(180_000)
      // GIVEN: the template scaffolded with sovrium init --template client-intake --no-demo
      // WHEN: it is validated and started, and the admin opens All intakes, To review,
      // Appointments and the Summary
      // THEN: no seed was scaffolded, it validates, each page shows its empty message, the
      // summary reads zero with its charts' empty messages, and /forms/patient-intake answers 200
      await expectEmptyScaffoldGuides(page)
    }
  )

  test(
    'APP-TEMPLATE-CLIENT-INTAKE-012: a Jotform form fetched and imported into the empty scaffold with --write --apply answers at its own address, its submissions loaded, beside the template intake',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      test.setTimeout(240_000)
      // GIVEN: the --no-demo scaffold, and the sandbox form served by the fake vendor
      // WHEN: sovrium import fetch jotform:<formId>, a dry run, then --write --apply, then start
      // THEN: the dry run names the form and its table and reports the conditions as TODOs,
      // 3 submissions are inserted, /forms/event-registration answers, the records API lists
      // the three, and the template's own intake still answers
      await expectJotformLands()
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
    'APP-TEMPLATE-CLIENT-INTAKE-REGRESSION: the Brightwell storyline runs end to end, then starts empty and imports a Jotform form',
    { tag: ['@regression', '@domain:templates'] },
    async ({ page, browser }) => {
      test.setTimeout(900_000)

      await test.step('APP-TEMPLATE-CLIENT-INTAKE-001: validates, guards its pages, answers the intake', async () => {
        await expectValidatesAndGuardsItsPages(page, url())
      })

      await test.step('APP-TEMPLATE-CLIENT-INTAKE-002: Ines signs in to the Summary', async () => {
        await expectSignsInToTheSummary(page, url(), INES)
      })

      await test.step('APP-TEMPLATE-CLIENT-INTAKE-003: the Summary figures', async () => {
        await expectSummaryFigures(page, url())
      })

      await test.step('APP-TEMPLATE-CLIENT-INTAKE-004: the review queue and its drawer', async () => {
        await expectReviewQueue(page, url())
      })

      await test.step('APP-TEMPLATE-CLIENT-INTAKE-005: a declined intake leaves the queue', async () => {
        await expectDeclineLeavesTheQueue(page, url())
      })

      await test.step('APP-TEMPLATE-CLIENT-INTAKE-008: the appointments and the calendar', async () => {
        await expectAppointmentsAndCalendar(page, url())
      })

      await test.step('APP-TEMPLATE-CLIENT-INTAKE-009: a sports intake from a referral lands Urgent', async () => {
        const context = await browser.newContext()
        try {
          await expectSportsIntakeLandsUrgent(page, await context.newPage(), url())
        } finally {
          await context.close()
        }
      })

      await test.step('APP-TEMPLATE-CLIENT-INTAKE-010: a returning patient skips the health step', async () => {
        const context = await browser.newContext()
        try {
          await expectReturningPatientSkipsHistory(page, await context.newPage(), url())
        } finally {
          await context.close()
        }
      })

      await test.step('APP-TEMPLATE-CLIENT-INTAKE-007: Tomas, a member, cannot delete', async () => {
        await expectMemberCannotDelete(url())
      })

      await test.step('APP-TEMPLATE-CLIENT-INTAKE-006: an approval sends the consent, the patient signs', async () => {
        await expectApprovalSendsTheConsent(page, browser, url())
      })

      // Reboot: the empty scaffold, its own server
      await test.step('APP-TEMPLATE-CLIENT-INTAKE-011: the --no-demo scaffold starts empty, with guidance', async () => {
        await expectEmptyScaffoldGuides(page)
      })

      // Reboot: the empty scaffold again, with a Jotform form imported into it
      await test.step('APP-TEMPLATE-CLIENT-INTAKE-012: a Jotform form lands', async () => {
        await expectJotformLands()
      })
    }
  )
})
