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
import { AiTestHelper } from '@/specs/fixtures/ai'
import { captureCliCommand, startCliWithConfigFile } from '@/specs/fixtures/cli'
import { expect, test } from '@/specs/fixtures/hermetic'
import { startImportVendorServer } from '@/specs/fixtures/import-vendor-server'
import { waitForIslandReady } from '@/specs/fixtures/island'
import { templateConfig } from '@/specs/fixtures/templates'
import type { CliServerResult } from '@/specs/fixtures/types'
import type { APIRequestContext, Locator, Page } from '@playwright/test'

/**
 * E2E Tests for the equipment-loans template (the Fieldnote Studios demo)
 *
 * Source: docs/user-stories/template-apps/equipment-loans/stories.md
 *
 * These specs boot the template's own `app.yaml`, seed it from its own `seed/`
 * with `--today` set to the day the spec runs (the late returns are read
 * against the server's `$today`), and sign in with the accounts that seed
 * creates. They assert the template's CONFIGURATION — its pages, saved views,
 * seed, roles, automations and form — never a platform primitive on its own.
 *
 * The E2E AI mock's environment is passed to every boot, so the Assistant page
 * renders its composer rather than the "not configured" notice (template-apps
 * README, "Spec conventions").
 *
 * Two criteria scaffold the template instead of booting it in place: the empty
 * scaffold (`--no-demo`) and the import proof, which fetches a database from
 * the fake vendor server into that empty scaffold. No spec calls Zite.
 */

const CONFIG_PATH = templateConfig('equipment-loans')

const isoDay = (date: Date): string =>
  [date.getFullYear(), date.getMonth() + 1, date.getDate()]
    .map((part) => String(part).padStart(2, '0'))
    .join('-')

/** The seed's "today"; the loans are due back relative to it. */
const SEED_DAY = isoDay(new Date())
/** A "back by" date for the request the form sends: three days on. */
const BACK_BY = isoDay(new Date(Date.now() + 3 * 24 * 60 * 60 * 1000))

const SEED_PASSWORD = 'Fieldnote-Demo-Password-2026'
const MARCO = 'marco.bellini@fieldnote.example'
const ANA = 'ana.ruiz@fieldnote.example'

/** The two loans out past their due date: due two days and one day ago. */
const LATE = ['Shotgun microphone', 'LED panel kit'] as const
/** The request waiting for an admin. The same item also has a hire, returned since. */
const REQUESTED = 'Mirrorless camera body B'

/** An item in repair and a retired one: the demo holds neither, so the test adds its own. */
const OFF_THE_SHELF = [
  { asset_tag: 'FN-LEN-909', name: '85 mm prime lens', category: 'Lens', condition: 'In repair' },
  { asset_tag: 'FN-LGT-908', name: 'Light stand set', category: 'Lighting', condition: 'Retired' },
] as const

interface BootedApp {
  readonly server: CliServerResult
  readonly url: string
  readonly dataDir: string
}

/** The server environment of a booted copy: its own data, Marco as the first admin, the AI mock. */
const serverEnv = (dataDir: string): Record<string, string> => ({
  SOVRIUM_DATA_DIR: dataDir,
  DATABASE_URL: `file:${join(dataDir, 'database.db')}`,
  AUTH_SECRET: 'equipment-loans-spec-auth-secret-0123',
  AUTH_ADMIN_EMAIL: MARCO,
  AUTH_ADMIN_PASSWORD: SEED_PASSWORD,
  AUTH_ADMIN_NAME: 'Marco Bellini',
  SOVRIUM_SEED_PASSWORD: SEED_PASSWORD,
  ...new AiTestHelper().getEnv(),
})

/** Seed a private copy of the template's database, then boot the template on it. */
async function bootSeededTemplate(): Promise<BootedApp> {
  const dataDir = await mkdtemp(join(tmpdir(), 'sovrium-template-equipment-loans-'))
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

interface RecordRow {
  readonly id: string | number
  readonly fields: Readonly<Record<string, unknown>>
}

async function listRecords(
  api: APIRequestContext,
  table: string,
  base = ''
): Promise<readonly RecordRow[]> {
  const response = await api.get(`${base}/api/tables/${table}/records?limit=100`)
  if (!response.ok()) throw new Error(`GET ${table} records answered ${response.status()}`)
  return ((await response.json()) as { records: readonly RecordRow[] }).records
}

async function recordBy(
  api: APIRequestContext,
  table: string,
  [field, value]: readonly [string, unknown],
  base = ''
): Promise<RecordRow> {
  const row = (await listRecords(api, table, base)).find((r) => r.fields[field] === value)
  if (row === undefined) throw new Error(`no ${table} record with ${field} = ${String(value)}`)
  return row
}

async function readRecord(api: APIRequestContext, table: string, id: string | number) {
  const response = await api.get(`/api/tables/${table}/records/${id}`)
  if (!response.ok()) throw new Error(`GET ${table}/${id} answered ${response.status()}`)
  const body = (await response.json()) as RecordRow & { record?: RecordRow }
  return (body.record ?? body).fields
}

/** The id a relationship field holds, whether it is returned bare or as `{ id }`. */
const linkedId = (value: unknown): string =>
  String(
    typeof value === 'object' && value !== null && 'id' in value
      ? (value as { id: unknown }).id
      : value
  )

/** The request waiting for the item named `itemName`. */
async function requestOf(api: APIRequestContext, itemName: string): Promise<RecordRow> {
  const item = await recordBy(api, 'equipment', ['name', itemName])
  const loan = (await listRecords(api, 'loans')).find(
    (r) => linkedId(r.fields['equipment']) === String(item.id) && r.fields['status'] === 'Requested'
  )
  if (loan === undefined) throw new Error(`no request for ${itemName}`)
  return loan
}

/** The record drawer: the sheet a row, a card or a list item opens. */
const openedDrawer = (page: Page): Locator => page.locator('[role="dialog"]').last()

/** Wait until a drawer shows `value`, as text or as the value of one of its controls. */
async function expectDrawerToShow(drawer: Locator, value: string): Promise<void> {
  await expect
    .poll(
      async () => {
        const text = await drawer.innerText().catch(() => '')
        const values = await drawer
          .locator('input, textarea, select')
          .evaluateAll((els) => els.map((el) => (el as HTMLInputElement).value))
          .catch(() => [] as string[])
        return [text, ...values].join('\n')
      },
      { timeout: 15_000 }
    )
    .toContain(value)
}

/** The grid's record rows, without the trailing "+ New row" a writable grid adds. */
const recordRows = (grid: Locator): Locator =>
  grid.locator('table tbody tr:not([data-add-row]):has(td[data-field])')

const kpiCard = (page: Page, label: string): Locator =>
  page.locator('[data-component-type="kpi"]').filter({ hasText: label })

const dataTable = (page: Page): Locator => page.locator('[data-component-type="data-table"]')

/** Pick one of the grid's saved views in its Views switcher. */
async function pickView(page: Page, name: string): Promise<void> {
  const views = page.getByRole('group', { name: 'Views' })
  await views.getByRole('button', { name, exact: true }).click()
  await expect(views.getByRole('button', { name, exact: true })).toHaveAttribute(
    'aria-pressed',
    'true'
  )
}

/** The availability cell of the equipment row whose asset tag is `tag`. */
const availabilityOf = (grid: Locator, tag: string): Locator =>
  recordRows(grid).filter({ hasText: tag }).locator('td[data-field="availability"]')

/** Scaffold the template into a fresh directory with `--no-demo`. */
async function scaffoldWithoutDemo(): Promise<{
  readonly dir: string
  readonly configPath: string
  readonly dataDir: string
  readonly cleanup: () => Promise<void>
}> {
  const parent = await mkdtemp(join(tmpdir(), 'sovrium-equipment-loans-no-demo-'))
  const dir = join(parent, 'app')
  const result = await captureCliCommand(
    'init',
    ['--template', 'equipment-loans', '--no-demo', dir],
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

/** APP-TEMPLATE-EQUIPMENT-LOANS-001 */
async function expectValidatesAndGuardsItsPages(page: Page, url: string): Promise<void> {
  const validated = await captureCliCommand('validate', [CONFIG_PATH], { timeout: 60_000 })
  expect(validated.exitCode, validated.stderr).toBe(0)

  await page.context().clearCookies()
  await page.goto(`${url}/sign-in`)
  await expect(page.getByText('Fieldnote Studios').first()).toBeVisible()

  for (const path of [
    '/',
    '/overview',
    '/my-loans',
    '/assistant',
    '/equipment',
    '/equipment/catalogue',
    '/loans',
    '/loans/board',
    '/loans/late',
    '/crew',
    '/locations',
  ]) {
    const response = await fetch(`${url}${path}`, { redirect: 'manual' })
    expect(response.status, path).toBeGreaterThanOrEqual(300)
    expect(response.status, path).toBeLessThan(400)
    expect(response.headers.get('location') ?? '', path).toContain('/sign-in')
  }

  // The request form is for the team only: a stranger is not shown it
  const form = await fetch(`${url}/forms/request-gear`, { redirect: 'manual' })
  expect(form.status).not.toBe(200)
  expect(await form.text()).not.toContain('Send request')

  const api = await fetch(`${url}/api/tables/equipment/records`)
  expect(api.status).not.toBe(200)
  expect(await api.text()).not.toContain('Cinema camera kit')
}

/** APP-TEMPLATE-EQUIPMENT-LOANS-002 */
async function expectSignsInToTheOverview(page: Page, url: string, email: string): Promise<void> {
  await page.context().clearCookies()
  await page.goto(`${url}/sign-in`)
  await waitForIslandReady(page, '[data-island="auth-form"]')
  await page.getByLabel(/email/i).fill(email)
  await page.getByLabel(/password/i).fill(SEED_PASSWORD)
  await page.getByRole('button', { name: /sign in/i }).click()
  await expect(page).toHaveURL(`${url}/overview`)
  await expect(page.getByRole('heading', { level: 1, name: 'Overview' })).toBeVisible()

  const nav = page.getByRole('navigation').first()
  for (const label of [
    'Overview',
    'My loans',
    'Assistant',
    'All equipment',
    'Catalogue',
    'All loans',
    'Loan board',
    'Late returns',
    'Request gear',
    'All crew',
    'All locations',
  ]) {
    await expect(nav.getByRole('link', { name: new RegExp(`^${label}`) })).toBeVisible()
  }
}

/** APP-TEMPLATE-EQUIPMENT-LOANS-003 */
async function expectOverviewFigures(page: Page, url: string): Promise<void> {
  await page.goto(`${url}/overview`)
  await expect(page.getByRole('heading', { level: 1, name: 'Overview' })).toBeVisible()

  await expect(page.locator('[data-component-type="kpi"]')).toHaveCount(4)
  await expect(kpiCard(page, 'Out now')).toContainText('4')
  await expect(kpiCard(page, 'Late returns')).toContainText('2')
  await expect(kpiCard(page, 'Requests to approve')).toContainText('1')
  await expect(kpiCard(page, 'Kit value')).toContainText(/11,430/)

  // The request waiting, and only that one
  const requests = page.getByRole('region', { name: 'Requests to approve' })
  await expect(requests).toContainText(REQUESTED)
  await expect(requests).not.toContainText('Cinema camera kit')

  // The two loans past their due date, and not the ones out but still in time
  const late = page.getByRole('region', { name: 'Late returns' })
  for (const name of LATE) await expect(late).toContainText(name)
  await expect(late).not.toContainText('Cinema camera kit')
  await expect(late).not.toContainText('24–70 mm zoom lens')

  // The kit counted by category
  await expect(
    page.getByRole('region', { name: 'Kit by category' }).locator('[data-component-type="chart"]')
  ).toHaveCount(1)
}

/** APP-TEMPLATE-EQUIPMENT-LOANS-004 */
async function expectEquipmentViewsAndAvailability(page: Page, url: string): Promise<void> {
  await page.goto(`${url}/equipment`)
  await expect(page.getByRole('heading', { level: 1, name: 'Equipment' })).toBeVisible()
  const grid = dataTable(page)

  // All equipment: the six items, each with its availability worked out
  await expect(recordRows(grid)).toHaveCount(6)
  await expect(grid.locator('tfoot')).toContainText('Items: 6')
  await expect(availabilityOf(grid, 'FN-AUD-005')).toHaveText(/^\s*Checked out\s*$/)
  await expect(availabilityOf(grid, 'FN-AUD-002')).toHaveText(/^\s*Available\s*$/)

  // Available now: the two on the shelf, and none of the four that are out
  await pickView(page, 'Available now')
  await expect(recordRows(grid)).toHaveCount(2)
  await expect(grid).toContainText('Field recorder')
  await expect(grid).not.toContainText('Shotgun microphone')

  // Grouped by category: a group per category, with its count
  await pickView(page, 'Grouped by category')
  for (const group of ['Camera (2)', 'Lens (1)', 'Audio (2)', 'Lighting (1)']) {
    await expect(grid).toContainText(group)
  }

  // The catalogue: a card per item, each saying whether it is available, a card opening its record
  await page.goto(`${url}/equipment/catalogue`)
  const gallery = page.locator('[data-component-type="gallery"]')
  await expect(gallery.locator('[data-role="gallery-card"]')).toHaveCount(6)
  const recorder = gallery
    .locator('[data-role="gallery-card"]')
    .filter({ hasText: 'Field recorder' })
  await expect(recorder).toContainText('Available')
  await recorder.click()
  await expectDrawerToShow(openedDrawer(page), 'FN-AUD-002')

  await expectOffTheShelfItems(page, url)
}

/** An item in repair and a retired one read so, and are not among the items available now. */
async function expectOffTheShelfItems(page: Page, url: string): Promise<void> {
  const added: (string | number)[] = []
  try {
    for (const fields of OFF_THE_SHELF) {
      const created = await page.request.post(`${url}/api/tables/equipment/records`, {
        data: { fields },
      })
      expect(created.status(), await created.text()).toBeLessThan(300)
      added.push((await recordBy(page.request, 'equipment', ['name', fields.name], url)).id)
    }
    await page.goto(`${url}/equipment`)
    const grid = dataTable(page)
    await expect(recordRows(grid)).toHaveCount(8)
    for (const { asset_tag: tag, condition } of OFF_THE_SHELF) {
      await expect(availabilityOf(grid, tag)).toHaveText(new RegExp(`^\\s*${condition}\\s*$`))
    }
    await pickView(page, 'Available now')
    await expect(recordRows(grid)).toHaveCount(2)
    for (const { name } of OFF_THE_SHELF) await expect(grid).not.toContainText(name)
  } finally {
    // Take the two items back off the kit, so the other criteria read the seed
    for (const id of added) await page.request.delete(`${url}/api/tables/equipment/records/${id}`)
  }
}

/** APP-TEMPLATE-EQUIPMENT-LOANS-005 */
async function expectLoanPages(page: Page, url: string): Promise<void> {
  // The late returns: the two loans out past their due date, oldest first
  await page.goto(`${url}/loans/late`)
  await expect(page.getByRole('heading', { level: 1, name: 'Late returns' })).toBeVisible()
  const late = dataTable(page)
  await expect(recordRows(late)).toHaveCount(2)
  await expect(recordRows(late).first()).toContainText(LATE[0])
  await expect(recordRows(late).nth(1)).toContainText(LATE[1])

  // The loan board: a column per status
  await page.goto(`${url}/loans/board`)
  await expect(page.getByRole('heading', { level: 1, name: 'Loan board' })).toBeVisible()
  const board = page.locator('[data-component-type="kanban"]')
  await expect(board.locator('[data-column="Requested"] [data-card]')).toHaveCount(1)
  await expect(board.locator('[data-column="Out"] [data-card]')).toHaveCount(4)
  // One return: the hire Harbour Films brought back
  await expect(board.locator('[data-column="Returned"] [data-card]')).toHaveCount(1)

  // The loans grid opens on the open loans; its views name the requests and the returns
  await page.goto(`${url}/loans`)
  await expect(page.getByRole('heading', { level: 1, name: 'Loans' })).toBeVisible()
  const grid = dataTable(page)
  await expect(recordRows(grid)).toHaveCount(5)
  await pickView(page, 'Requests to approve')
  await expect(recordRows(grid)).toHaveCount(1)
  await pickView(page, 'Returned')
  await expect(recordRows(grid)).toHaveCount(1)
  await pickView(page, 'All loans')
  await expect(recordRows(grid)).toHaveCount(6)
}

/** APP-TEMPLATE-EQUIPMENT-LOANS-006 */
async function expectApprovalStampsAndFlips(url: string): Promise<void> {
  const ana = await apiAs(url, ANA)
  const marco = await apiAs(url, MARCO)
  try {
    const loan = await requestOf(marco, REQUESTED)
    const item = await recordBy(marco, 'equipment', ['name', REQUESTED])
    expect(loan.fields['status']).toBe('Requested')

    // A member cannot approve: the status is the admin's, and the loan stays a request
    const refused = await ana.patch(`/api/tables/loans/records/${loan.id}`, {
      data: { fields: { status: 'Out' } },
    })
    expect(refused.status()).toBe(404)
    expect((await readRecord(marco, 'loans', loan.id))['status']).toBe('Requested')

    try {
      // The admin approves: the loan is stamped out, and the item reads Checked out
      const approved = await marco.patch(`/api/tables/loans/records/${loan.id}`, {
        data: { fields: { status: 'Out' } },
      })
      expect(approved.status()).toBe(200)
      await expect
        .poll(async () => (await readRecord(marco, 'loans', loan.id))['out_on'] ?? null, {
          timeout: 15_000,
        })
        .not.toBeNull()
      await expect
        .poll(async () => (await readRecord(marco, 'equipment', item.id))['availability'], {
          timeout: 15_000,
        })
        .toBe('Checked out')

      // The item comes back: the loan is stamped returned, and the item is available again
      const returned = await marco.patch(`/api/tables/loans/records/${loan.id}`, {
        data: { fields: { status: 'Returned' } },
      })
      expect(returned.status()).toBe(200)
      await expect
        .poll(async () => (await readRecord(marco, 'loans', loan.id))['returned_on'] ?? null, {
          timeout: 15_000,
        })
        .not.toBeNull()
      await expect
        .poll(async () => (await readRecord(marco, 'equipment', item.id))['availability'], {
          timeout: 15_000,
        })
        .toBe('Available')
    } finally {
      // Put the request back as the seed left it, so the other criteria read the seed
      await marco.patch(`/api/tables/loans/records/${loan.id}`, {
        data: { fields: { status: 'Requested', out_on: null, returned_on: null } },
      })
    }
  } finally {
    await ana.dispose()
    await marco.dispose()
  }
}

/** APP-TEMPLATE-EQUIPMENT-LOANS-007 */
async function expectMyLoansAreTheReaders(page: Page, url: string): Promise<void> {
  // Ana: her lens, nobody else's
  await signIn(page, url, ANA)
  await page.goto(`${url}/my-loans`)
  await expect(page.getByRole('heading', { level: 1, name: 'My loans' })).toBeVisible()
  const mine = page.getByRole('region', { name: 'Your loans' })
  await expect(mine).toContainText('24–70 mm zoom lens')
  await expect(mine).not.toContainText('Shotgun microphone')
  await expect(mine).not.toContainText('Cinema camera kit')

  // Marco: the loans he asked for, not Ana's
  await signIn(page, url, MARCO)
  await page.goto(`${url}/my-loans`)
  const his = page.getByRole('region', { name: 'Your loans' })
  await expect(his).toContainText('Shotgun microphone')
  await expect(his).toContainText('Cinema camera kit')
  await expect(his).not.toContainText('24–70 mm zoom lens')
}

/** Pick `option` in the form's select labelled `label` (a listbox opened from its trigger). */
async function choose(page: Page, label: RegExp, option: string): Promise<void> {
  const trigger = page.getByLabel(label)
  await expect(trigger).toBeEnabled({ timeout: 15_000 })
  await trigger.click()
  await page.getByRole('option', { name: option, exact: true }).click()
  await expect(trigger).toContainText(option)
}

/** APP-TEMPLATE-EQUIPMENT-LOANS-008 */
async function expectRequestFormSendsARequest(page: Page, url: string): Promise<void> {
  // Ana, a member, asks for the field recorder for herself
  await signIn(page, url, ANA)
  await page.goto(`${url}/forms/request-gear`)
  await expect(page.getByText('Request gear').first()).toBeVisible()
  await choose(page, /^Item/, 'Field recorder')
  await choose(page, /^For/, 'Ana Ruiz')
  await page.getByLabel(/^Back by/).fill(BACK_BY)
  await page.getByLabel(/^Note/).fill('Street interviews, day one')
  await page.getByRole('button', { name: 'Send request', exact: true }).click()

  const marco = await apiAs(url, MARCO)
  try {
    // She lands on her own loans, the request among them
    await expect(page).toHaveURL(`${url}/my-loans`)
    await expect(page.getByRole('region', { name: 'Your loans' })).toContainText('Field recorder')

    // The loan waits for approval, asked for by her
    const loan = await recordBy(marco, 'loans', ['note', 'Street interviews, day one'])
    expect(loan.fields['status']).toBe('Requested')
    const anaCrew = await recordBy(marco, 'crew', ['name', 'Ana Ruiz'])
    const anaAccount = linkedId((await readRecord(marco, 'crew', anaCrew.id))['account'])
    expect(anaAccount).not.toMatch(/^(undefined|null|)$/)
    expect(linkedId(loan.fields['requested_by'])).toBe(anaAccount)
  } finally {
    // Take the request back off the loans, so the other criteria read the seed
    const loan = (await listRecords(marco, 'loans')).find(
      (r) => r.fields['note'] === 'Street interviews, day one'
    )
    if (loan !== undefined) await marco.delete(`/api/tables/loans/records/${loan.id}`)
    await marco.dispose()
  }
}

/** APP-TEMPLATE-EQUIPMENT-LOANS-009 */
async function expectAssistantComposer(page: Page, url: string): Promise<void> {
  await page.goto(`${url}/assistant`)
  await expect(page.getByRole('heading', { level: 1, name: 'Assistant' })).toBeVisible()
  await expect(page.locator('[data-component-type="ai-chat"]')).toHaveCount(1)
  await expect(
    page.getByPlaceholder('Ask what is available, who has an item, or what is late')
  ).toBeVisible()
  await expect(page.getByText('AI chat is not configured here')).toHaveCount(0)
}

/** APP-TEMPLATE-EQUIPMENT-LOANS-010 */
async function expectEmptyScaffoldGuides(page: Page): Promise<void> {
  const ws = await scaffoldWithoutDemo()
  try {
    expect(existsSync(join(ws.dir, 'seed')), 'the demo seed was scaffolded').toBe(false)
    const validated = await captureCliCommand('validate', [ws.configPath], { timeout: 60_000 })
    expect(validated.exitCode, validated.stderr).toBe(0)

    const server = await startCliWithConfigFile(ws.configPath, {
      port: 0,
      dataDir: ws.dataDir,
      env: serverEnv(ws.dataDir),
    })
    try {
      await signIn(page, server.url, MARCO)

      const empty = [
        ['/equipment', 'No equipment yet.'],
        ['/loans', 'No loans yet.'],
        ['/loans/late', 'Nothing is late.'],
        ['/crew', 'No crew yet.'],
        ['/locations', 'No locations yet.'],
      ] as const
      for (const [path, fact] of empty) {
        await page.goto(`${server.url}${path}`)
        await expect(page.getByText(fact).first(), path).toBeVisible()
        await expect(recordRows(dataTable(page)), path).toHaveCount(0)
      }

      // My loans says how to fill it
      await page.goto(`${server.url}/my-loans`)
      await expect(
        page.getByText('No loans yet. Browse the catalogue, then send a request with Request gear.')
      ).toBeVisible()

      // The overview reads zero and says what fills each list
      await page.goto(`${server.url}/overview`)
      await expect(kpiCard(page, 'Out now')).toContainText('0')
      await expect(page.getByText(/^No requests waiting\./).first()).toBeVisible()
      await expect(page.getByText(/^Nothing is late\./).first()).toBeVisible()
    } finally {
      await server.cleanup()
    }
  } finally {
    await ws.cleanup()
  }
}

/** APP-TEMPLATE-EQUIPMENT-LOANS-011 */
async function expectZiteDatabaseLands(page: Page): Promise<void> {
  const vendor = await startImportVendorServer()
  const ws = await scaffoldWithoutDemo()
  try {
    const snapshot = join(ws.dir, '.sovrium-imports', 'zite')
    const fetched = await captureCliCommand(
      'import',
      ['fetch', 'zite:db_northwind_ops', '--out', snapshot],
      { cwd: ws.dir, env: { ...vendor.env, ZITE_TOKEN: 'x' }, timeout: 90_000 }
    )
    expect(fetched.exitCode, fetched.stderr).toBe(0)

    const env = serverEnv(ws.dataDir)
    const imported = await captureCliCommand(
      'import',
      [snapshot, '--config', ws.configPath, '--write', '--apply', '--pages'],
      { cwd: ws.dir, env, timeout: 90_000 }
    )
    expect(imported.exitCode, imported.stderr).toBe(0)
    const validated = await captureCliCommand('validate', [ws.configPath], { timeout: 60_000 })
    expect(validated.exitCode, validated.stderr).toBe(0)

    const server = await startCliWithConfigFile(ws.configPath, {
      port: 0,
      dataDir: ws.dataDir,
      env,
    })
    try {
      await signIn(page, server.url, MARCO)

      // Each imported table has its page, listing the fetched rows
      await page.goto(`${server.url}/orders`)
      await expect(recordRows(dataTable(page))).toHaveCount(3)
      await page.goto(`${server.url}/customers`)
      await expect(recordRows(dataTable(page))).toHaveCount(3)
      for (const name of ['Acme Logistics', 'Blue Harbor']) {
        await expect(page.getByText(name).first()).toBeVisible()
      }

      // A row opens its record in the drawer
      await page.getByText('Acme Logistics').first().click()
      await expectDrawerToShow(openedDrawer(page), 'Acme Logistics')

      // And the template's own pages are still there beside them
      await page.goto(`${server.url}/equipment`)
      await expect(page.getByRole('heading', { level: 1, name: 'Equipment' })).toBeVisible()
    } finally {
      await server.cleanup()
    }
  } finally {
    await ws.cleanup()
    await vendor.close()
  }
}

test.describe('US-TEMPLATE-EQUIPMENT-LOANS-001: The Fieldnote Studios equipment loans demo', () => {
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
    'APP-TEMPLATE-EQUIPMENT-LOANS-001: validates, boots, names Fieldnote Studios on sign-in, and sends anonymous visitors to sign in',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the template as scaffolded, booted on its seed
      // WHEN: it is validated, and its pages, form and records are requested without a session
      // THEN: it validates, the sign-in page names the app, every page redirects to
      // sign-in, the form is not shown and the records API lists nothing
      await expectValidatesAndGuardsItsPages(page, url())
    }
  )

  test(
    'APP-TEMPLATE-EQUIPMENT-LOANS-002: both seeded accounts sign in and land on the Overview, whose sidebar offers every page',
    { tag: ['@spec', '@domain:templates'] },
    async ({ browser }) => {
      for (const email of [MARCO, ANA]) {
        const context = await browser.newContext()
        const page = await context.newPage()
        try {
          // GIVEN: the sign-in page
          // WHEN: a seeded account signs in with the seed password
          // THEN: it lands on the Overview, every page of the template in the sidebar
          await expectSignsInToTheOverview(page, url(), email)
        } finally {
          await context.close()
        }
      }
    }
  )

  test(
    'APP-TEMPLATE-EQUIPMENT-LOANS-003: the Overview reads what is out, what is late, what waits for approval and the kit value from the tables',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: Marco, signed in
      await signIn(page, url(), MARCO)
      // WHEN: he opens the Overview
      // THEN: 4 out, 2 late, 1 request, €11,430 of kit; the request and the two late loans
      await expectOverviewFigures(page, url())
    }
  )

  test(
    'APP-TEMPLATE-EQUIPMENT-LOANS-004: each item reads its availability from its loans, the saved views answer what is available, and the catalogue shows a card per item',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: Marco, signed in
      await signIn(page, url(), MARCO)
      // WHEN: he opens the equipment grid, picks Available now and Grouped by category,
      // then opens the catalogue, then adds an item in repair and a retired one
      // THEN: 6 items with their availability, 2 available, a group per category,
      // 6 cards, a card opening its record; the two added read In repair and Retired
      await expectEquipmentViewsAndAvailability(page, url())
    }
  )

  test(
    'APP-TEMPLATE-EQUIPMENT-LOANS-005: the late returns list the two loans past due, the board holds a column per status, and the loans views answer named questions',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: Marco, signed in
      await signIn(page, url(), MARCO)
      // WHEN: he opens the late returns, the loan board and the loans grid's views
      // THEN: 2 late loans, oldest first; 1 requested, 4 out, 1 returned; 5 open, 1 request,
      // 1 returned, 6 loans
      await expectLoanPages(page, url())
    }
  )

  test(
    'APP-TEMPLATE-EQUIPMENT-LOANS-006: a member cannot approve a loan; an admin approval stamps it out and the item reads Checked out, and its return stamps it returned',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: Ana (member), Marco (admin), and the request for the mirrorless camera body B
      // WHEN: Ana moves it to Out, then Marco does, then Marco moves it to Returned
      // THEN: Ana's write answers 404; Marco's stamps Out on and flips the item to
      // Checked out; the return stamps Returned on and the item is Available again
      await expectApprovalStampsAndFlips(url())
    }
  )

  test(
    "APP-TEMPLATE-EQUIPMENT-LOANS-007: My loans shows each reader their own loans and nobody else's",
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: Ana and Marco, each with loans of their own
      // WHEN: each opens /my-loans
      // THEN: Ana sees her lens only; Marco sees his loans and not hers
      await expectMyLoansAreTheReaders(page, url())
    }
  )

  test(
    'APP-TEMPLATE-EQUIPMENT-LOANS-008: a member who sends the request form lands on My loans with a new request, asked for by her',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: Ana, a member, on /forms/request-gear
      // WHEN: she asks for the field recorder for herself, back in three days
      // THEN: she lands on /my-loans with the request listed, and the loan is
      // Requested, with her as the requester
      await expectRequestFormSendsARequest(page, url())
    }
  )

  test(
    'APP-TEMPLATE-EQUIPMENT-LOANS-009: the Assistant page offers the kit assistant',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: Marco, signed in, on a server with an AI provider
      await signIn(page, url(), MARCO)
      // WHEN: he opens the Assistant page
      // THEN: the chat composer prompts about the kit
      await expectAssistantComposer(page, url())
    }
  )
})

test.describe('US-TEMPLATE-EQUIPMENT-LOANS-001: starting empty, and bringing a Zite database', () => {
  test(
    'APP-TEMPLATE-EQUIPMENT-LOANS-010: the --no-demo scaffold validates, boots, and each page says it is empty',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      test.setTimeout(180_000)
      // GIVEN: the template scaffolded with sovrium init --template equipment-loans --no-demo
      // WHEN: it is validated and started, and the admin opens its pages
      // THEN: no seed, it validates, each grid shows its empty message, My loans says
      // how to fill it, and the overview reads zero
      await expectEmptyScaffoldGuides(page)
    }
  )

  test(
    'APP-TEMPLATE-EQUIPMENT-LOANS-011: a Zite database fetched and imported with --pages lands in the empty scaffold, a page per table',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      test.setTimeout(240_000)
      // GIVEN: the --no-demo scaffold, and a database served by the fake vendor
      // WHEN: sovrium import fetch zite:<databaseId>, then sovrium import <snapshot>
      // --write --apply --pages, then the app is started
      // THEN: /customers and /orders list the fetched rows, a row opens its drawer,
      // and the template's own pages are still served
      await expectZiteDatabaseLands(page)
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
    'APP-TEMPLATE-EQUIPMENT-LOANS-REGRESSION: the Fieldnote Studios storyline runs end to end, then starts empty and imports a database',
    { tag: ['@regression', '@domain:templates'] },
    async ({ page }) => {
      test.setTimeout(600_000)

      await test.step('APP-TEMPLATE-EQUIPMENT-LOANS-001: validates, and guards its pages', async () => {
        await expectValidatesAndGuardsItsPages(page, url())
      })

      await test.step('APP-TEMPLATE-EQUIPMENT-LOANS-002: Marco signs in to the Overview', async () => {
        await expectSignsInToTheOverview(page, url(), MARCO)
      })

      await test.step('APP-TEMPLATE-EQUIPMENT-LOANS-003: the Overview figures', async () => {
        await expectOverviewFigures(page, url())
      })

      await test.step('APP-TEMPLATE-EQUIPMENT-LOANS-004: availability, saved views and the catalogue', async () => {
        await expectEquipmentViewsAndAvailability(page, url())
      })

      await test.step('APP-TEMPLATE-EQUIPMENT-LOANS-005: late returns, the board and the loans views', async () => {
        await expectLoanPages(page, url())
      })

      await test.step('APP-TEMPLATE-EQUIPMENT-LOANS-009: the assistant', async () => {
        await expectAssistantComposer(page, url())
      })

      await test.step('APP-TEMPLATE-EQUIPMENT-LOANS-007: each reader sees their own loans', async () => {
        await expectMyLoansAreTheReaders(page, url())
      })

      // The writes come last on the seeded app; each one puts the seed back
      await test.step('APP-TEMPLATE-EQUIPMENT-LOANS-006: approval and return stamp themselves', async () => {
        await expectApprovalStampsAndFlips(url())
      })

      await test.step('APP-TEMPLATE-EQUIPMENT-LOANS-008: a request sent with the form', async () => {
        await expectRequestFormSendsARequest(page, url())
      })

      // Reboot: the empty scaffold, its own server
      await test.step('APP-TEMPLATE-EQUIPMENT-LOANS-010: the --no-demo scaffold starts empty', async () => {
        await expectEmptyScaffoldGuides(page)
      })

      // Reboot: the empty scaffold again, with a Zite database imported into it
      await test.step('APP-TEMPLATE-EQUIPMENT-LOANS-011: a Zite database lands with --pages', async () => {
        await expectZiteDatabaseLands(page)
      })
    }
  )
})
