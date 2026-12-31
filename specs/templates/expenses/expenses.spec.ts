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
import type { CliServerResult } from '@/specs/fixtures/types'
import type { APIRequestContext, Locator, Page } from '@playwright/test'

/**
 * E2E Tests for the expenses template (the Harbourline Studio demo)
 *
 * Source: docs/user-stories/template-apps/expenses/stories.md
 *
 * These specs boot the template's own `app.yaml`, seed it from its own `seed/`
 * with `--today 2026-11-09`, and sign in with the accounts that seed creates.
 * They assert the template's CONFIGURATION — its sheets, views, formula and
 * dropdown columns, budget state, summary, row access and empty states —
 * never a platform primitive on its own: that a grid sums a column or that a
 * row-level rule filters a list is proven by the platform's own specs; here it
 * is proven that this template wires them where its storyline needs them.
 *
 * Two criteria scaffold the template instead of booting it in place: the empty
 * scaffold (`sovrium init --template expenses --no-demo`) and the "my data
 * lands" proof, which imports the pinned Google Sheets sandbox spreadsheet
 * (Contacts and Deals) from the fake vendor server into that empty scaffold.
 * No spec calls a real vendor API.
 */

const CONFIG_PATH = templateConfig('expenses')

/** The seed's "today": every relative date in `seed/` is counted from it. */
const SEED_DAY = '2026-11-09'

const SEED_PASSWORD = 'Harbourline-Demo-Password-2026'
const NADIA = 'nadia.okafor@harbourline.example'
const TOM = 'tom.berger@harbourline.example'

/** Any spreadsheet id: the fake vendor server answers the sandbox capture for all of them. */
const SPREADSHEET_ID = '1AbCdEfGhIjKlMnOpQrStUvWxYz0123456789'

const CATEGORIES = ['Travel', 'Meals', 'Office', 'Software', 'Equipment'] as const

/** The three rows Tom paid for: all a member may read. */
const TOM_MERCHANTS = ['Ligne Ouest rail', 'Bureau Plus', 'Typeforge'] as const

/**
 * A euro amount as any of the page's number formats may print it: `€1,649.80`,
 * `1 649,80 €`, `-€81` (whole euros may drop their cents), with a plain, narrow
 * or no-break space or none.
 */
const euros = (amount: number): RegExp => {
  const negative = amount < 0
  const [whole = '0', cents = '00'] = Math.abs(amount).toFixed(2).split('.')
  const groups = whole.replace(/\B(?=(\d{3})+(?!\d))/g, ' ').split(' ')
  const fraction = cents === '00' ? '([.,]00)?' : `[.,]${cents}`
  const number = `${groups.join('[\\s,.\\u202f\\u00a0]?')}${fraction}`
  const minus = negative ? '[-\\u2212]\\s?' : ''
  return new RegExp(`(${minus}€\\s?${number}|€\\s?${minus}${number}|${minus}${number}\\s?€)`)
}

interface BootedApp {
  readonly server: CliServerResult
  readonly url: string
  readonly dataDir: string
}

/** The server environment of a booted copy: its own data, Nadia as the first admin. */
const serverEnv = (dataDir: string): Record<string, string> => ({
  SOVRIUM_DATA_DIR: dataDir,
  DATABASE_URL: `file:${join(dataDir, 'database.db')}`,
  AUTH_SECRET: 'expenses-spec-auth-secret-01',
  AUTH_ADMIN_EMAIL: NADIA,
  AUTH_ADMIN_PASSWORD: SEED_PASSWORD,
  AUTH_ADMIN_NAME: 'Nadia Okafor',
  SOVRIUM_SEED_PASSWORD: SEED_PASSWORD,
})

/**
 * Seed a private copy of the template's database, then boot the template on it.
 * The template closes sign-up, so its first administrator comes from
 * `AUTH_ADMIN_*`, exactly as the scaffolded `.env.example` says.
 */
async function bootSeededTemplate(): Promise<BootedApp> {
  const dataDir = await mkdtemp(join(tmpdir(), 'sovrium-template-expenses-'))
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

async function listRecords(api: APIRequestContext, table: string): Promise<readonly RecordRow[]> {
  const response = await api.get(`/api/tables/${table}/records?limit=100`)
  if (!response.ok()) throw new Error(`GET ${table} records answered ${response.status()}`)
  return ((await response.json()) as { records: readonly RecordRow[] }).records
}

async function recordBy(
  api: APIRequestContext,
  table: string,
  match: (row: RecordRow) => boolean,
  what: string
): Promise<RecordRow> {
  const row = (await listRecords(api, table)).find(match)
  if (row === undefined) throw new Error(`no ${table} record: ${what}`)
  return row
}

const byField =
  (field: string, value: unknown) =>
  (row: RecordRow): boolean =>
    row.fields[field] === value

async function readRecord(api: APIRequestContext, table: string, id: RecordRow['id']) {
  const response = await api.get(`/api/tables/${table}/records/${id}`)
  if (!response.ok()) throw new Error(`GET ${table}/${id} answered ${response.status()}`)
  const body = (await response.json()) as RecordRow | { record: RecordRow }
  return 'record' in body ? body.record : body
}

/** The id of the account `api` is signed in as. */
async function sessionUserId(api: APIRequestContext): Promise<string> {
  const response = await api.get('/api/auth/get-session')
  return ((await response.json()) as { user: { id: string } }).user.id
}

/** The record drawer, whichever surface it uses: a modal dialog or a region portaled to body. */
const openedDrawer = (page: Page): Locator =>
  page.locator('[role="dialog"], body > section[role="region"]').last()

/**
 * Wait until a drawer shows `value`, as text or as the value of one of its
 * controls, since an editable drawer renders its fields as inputs.
 */
async function expectDrawerToShow(drawer: Locator, value: string): Promise<void> {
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

/** The page's sheet: its first data grid outside the Month-end review section above the expenses. */
const sheet = (page: Page): Locator =>
  page
    .locator(
      '[data-component-type="data-table"]:not(section[aria-label="Month-end review"] [data-component-type="data-table"])'
    )
    .first()

/** The grid's record rows, without the trailing blank row a writable grid adds. */
const recordRows = (grid: Locator): Locator =>
  grid.locator('table tbody tr:not([data-add-row]):has(td[data-field])')

const kpiCard = (page: Page, label: string): Locator =>
  page.locator('[data-component-type="kpi"]').filter({ hasText: label })

/** Scaffold the template into a fresh directory with `--no-demo`. */
async function scaffoldWithoutDemo(): Promise<{
  readonly dir: string
  readonly configPath: string
  readonly dataDir: string
  readonly cleanup: () => Promise<void>
}> {
  const parent = await mkdtemp(join(tmpdir(), 'sovrium-expenses-no-demo-'))
  const dir = join(parent, 'app')
  const result = await captureCliCommand('init', ['--template', 'expenses', '--no-demo', dir], {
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

/** APP-TEMPLATE-EXPENSES-001 */
async function expectValidatesAndGuardsItsPages(page: Page, url: string): Promise<void> {
  // The template validates as shipped
  const validated = await captureCliCommand('validate', [CONFIG_PATH], { timeout: 60_000 })
  expect(validated.exitCode, validated.stderr).toBe(0)

  // The sign-in page names the app
  await page.goto(`${url}/sign-in`)
  await expect(page.getByText('Harbourline Studio').first()).toBeVisible()

  // Every working page sends an anonymous visitor to sign in
  for (const path of ['/', '/expenses', '/budgets']) {
    const response = await fetch(`${url}${path}`, { redirect: 'manual' })
    expect(response.status, path).toBeGreaterThanOrEqual(300)
    expect(response.status, path).toBeLessThan(400)
    expect(response.headers.get('location') ?? '', path).toContain('/sign-in')
  }

  // The records API lists no expense to an anonymous caller
  const api = await fetch(`${url}/api/tables/expenses/records`)
  expect(api.status).not.toBe(200)
  expect(await api.text()).not.toContain('Skylane Air')
}

/** APP-TEMPLATE-EXPENSES-002 */
async function expectSignsInToTheSummary(
  page: Page,
  url: string,
  email: string,
  waiting: number
): Promise<void> {
  await page.goto(`${url}/sign-in`)
  await waitForIslandReady(page, '[data-island="auth-form"]')
  await page.getByLabel(/email/i).fill(email)
  await page.getByLabel(/password/i).fill(SEED_PASSWORD)
  await page.getByRole('button', { name: /sign in/i }).click()
  await expect(page).toHaveURL(`${url}/`)
  await expect(page.getByRole('heading', { level: 1, name: 'Summary' })).toBeVisible()

  // The sidebar holds one entry per sheet, the summary first
  const nav = page.getByRole('navigation').first()
  for (const label of ['Summary', 'Expenses', 'Budgets']) {
    await expect(nav.getByRole('link', { name: new RegExp(`^${label}`) })).toBeVisible()
  }

  // Beside Expenses, the count of the rows this account sees that wait for approval
  await expect(nav.getByRole('link', { name: /^Expenses/ })).toContainText(String(waiting), {
    timeout: 15_000,
  })
}

/** APP-TEMPLATE-EXPENSES-003 */
async function expectSummaryFigures(page: Page, url: string): Promise<void> {
  await page.goto(`${url}/`)
  await expect(page.getByRole('heading', { level: 1, name: 'Summary' })).toBeVisible()

  // Four headline figures read from the sheets (the Expense amounts section has its own)
  await expect(
    page.locator(
      '[data-component-type="kpi"]:not(section[aria-label="Expense amounts"] [data-component-type="kpi"])'
    )
  ).toHaveCount(4)
  await expect(kpiCard(page, 'Spent')).toContainText(euros(807.8))
  await expect(kpiCard(page, 'Waiting for approval')).toContainText('2')
  await expect(kpiCard(page, 'To repay')).toContainText(euros(233.5))
  await expect(kpiCard(page, 'Reclaimable VAT')).toContainText(euros(58.13))

  // The spend by category, as a chart
  await expect(
    page.getByRole('region', { name: 'Spend by category' }).locator('[data-component-type="chart"]')
  ).toHaveCount(1)

  // Each budget line with its state, Travel over budget
  const lines = page.getByRole('region', { name: 'Budget lines' })
  for (const category of CATEGORIES) await expect(lines).toContainText(category)
  await expect(lines.locator('tr').filter({ hasText: 'Travel' })).toContainText('Over budget')
  await expect(lines.locator('tr').filter({ hasText: 'Meals' })).toContainText('Within budget')

  // The six expenses of the demo, the oldest among them
  const latest = page.getByRole('region', { name: 'Latest expenses' })
  await expect(latest).toContainText('Casa do Rio')
  await expect(latest).toContainText('Skylane Air')
  await expect(latest).toContainText('Ligne Ouest rail')

  await expectOnlyTheSixNewest(page, url)
}

/** A seventh expense takes its place in the Latest expenses, and the oldest leaves the list. */
async function expectOnlyTheSixNewest(page: Page, url: string): Promise<void> {
  const nadia = await apiAs(url, NADIA)
  const merchant = 'Quincaillerie du Port'
  try {
    const equipment = await recordBy(
      nadia,
      'budgets',
      byField('category', 'Equipment'),
      'Equipment'
    )
    const created = await nadia.post('/api/tables/expenses/records', {
      data: { fields: { date: SEED_DAY, merchant, category: equipment.id, amount: 42 } },
    })
    expect(created.status()).toBe(201)
    await page.goto(`${url}/`)
    const latest = page.getByRole('region', { name: 'Latest expenses' })
    await expect(latest).toContainText(merchant)
    await expect(latest).toContainText('Skylane Air')
    await expect(latest).not.toContainText('Ligne Ouest rail')
  } finally {
    // Take it back off the sheet, so the other criteria sharing this app read the seed
    for (const row of await listRecords(nadia, 'expenses')) {
      if (row.fields['merchant'] === merchant) {
        await nadia.delete(`/api/tables/expenses/records/${row.id}`)
      }
    }
    await nadia.dispose()
  }
}

/** APP-TEMPLATE-EXPENSES-004 */
async function expectExpenseSheetAndViews(page: Page, url: string): Promise<void> {
  await page.goto(`${url}/expenses`)
  await expect(page.getByRole('heading', { level: 1, name: 'Expenses' })).toBeVisible()
  const grid = sheet(page)

  // Every expense, numbered, with the totals under the columns
  await expect(recordRows(grid)).toHaveCount(6)
  await expect(grid.locator('tbody [data-row-number]').first()).toHaveText('1')
  const totals = grid.locator('tfoot')
  await expect(totals).toContainText(/Rows:?\s*6(?!\d)/)
  await expect(totals).toContainText(euros(865.8))
  await expect(totals).toContainText(euros(233.5))

  // The toolbar searches, filters by status, exports, imports and adds
  // (the block declares role=toolbar; the page exposes it as a named group)
  const toolbar = page.getByRole('group', { name: 'Expense controls' })
  await expect(toolbar.getByRole('searchbox', { name: 'Search expenses' })).toBeVisible()
  await expect(toolbar.getByRole('combobox', { name: 'Status' })).toBeVisible()
  for (const label of ['Export CSV', 'Import CSV', 'New expense']) {
    await expect(toolbar.getByRole('button', { name: label })).toBeVisible()
  }

  // The saved views are tabs above the rows; To approve keeps the two
  // submitted rows, grouped by the person who paid
  const views = page.getByRole('group', { name: 'Views' })
  await expect(views.getByRole('button', { name: 'All expenses', exact: true })).toHaveAttribute(
    'aria-pressed',
    'true'
  )
  await views.getByRole('button', { name: 'To approve', exact: true }).click()
  await expect(views.getByRole('button', { name: 'To approve', exact: true })).toHaveAttribute(
    'aria-pressed',
    'true'
  )
  await expect(recordRows(grid)).toHaveCount(2)
  await expect(grid).toContainText('Tom Berger')
  await expect(grid).toContainText('Ines Marchal')
  await expect(grid).not.toContainText('Typeforge')

  // To repay keeps the approved rows, whose To repay column adds up
  await views.getByRole('button', { name: 'To repay', exact: true }).click()
  await expect(recordRows(grid)).toHaveCount(2)
  await expect(grid.locator('tfoot')).toContainText(euros(233.5))
}

/** APP-TEMPLATE-EXPENSES-005 */
async function expectRowNumberOpensTheDrawer(page: Page, url: string): Promise<void> {
  await page.goto(`${url}/expenses`)
  const grid = sheet(page)
  await expect(recordRows(grid)).toHaveCount(6)

  // Clicking an editable cell moves the cell cursor onto it, and opens nothing
  const cell = grid.locator('tbody td[data-field="merchant"]').filter({ hasText: 'Bureau Plus' })
  await cell.click()
  await expect(cell).toHaveAttribute('aria-selected', 'true')
  await expect(page).not.toHaveURL(/[?&]record=/)

  // Clicking a row's number opens the whole row in the drawer
  await grid
    .locator('tbody tr')
    .filter({ hasText: 'Typeforge' })
    .locator('[data-row-number]')
    .click()
  await expect(page).toHaveURL(/[?&]record=/)
  await expectDrawerToShow(openedDrawer(page), 'Typeforge')
}

/** APP-TEMPLATE-EXPENSES-006 */
async function expectFormulaAndDropdownColumns(url: string): Promise<void> {
  const nadia = await apiAs(url, NADIA)
  try {
    const row = await recordBy(nadia, 'expenses', byField('merchant', 'Bureau Plus'), 'Bureau Plus')
    const amount = Number(row.fields['amount'])
    const rate = Number(row.fields['vat_rate'])

    // The VAT column is worked out from the amount and its rate
    expect(Number(row.fields['vat'])).toBeCloseTo(
      Math.round(((amount * rate) / (100 + rate)) * 100) / 100,
      2
    )
    // Nothing is owed back on a submitted row
    expect(Number(row.fields['to_repay'])).toBe(0)

    try {
      // Approving it puts its amount in the To repay column
      const approved = await nadia.patch(`/api/tables/expenses/records/${row.id}`, {
        data: { fields: { status: 'Approved' } },
      })
      expect(approved.status()).toBe(200)
      await expect
        .poll(async () => Number((await readRecord(nadia, 'expenses', row.id)).fields['to_repay']))
        .toBeCloseTo(amount, 2)

      // The Status column only takes its four values
      const refused = await nadia.patch(`/api/tables/expenses/records/${row.id}`, {
        data: { fields: { status: 'Paid' } },
      })
      expect(refused.status()).toBeGreaterThanOrEqual(400)
      expect(refused.status()).toBeLessThan(500)
      expect((await readRecord(nadia, 'expenses', row.id)).fields['status']).toBe('Approved')
    } finally {
      // Put the row back, so the other criteria sharing this app read the seed
      await nadia.patch(`/api/tables/expenses/records/${row.id}`, {
        data: { fields: { status: 'Submitted' } },
      })
    }
  } finally {
    await nadia.dispose()
  }
}

/** APP-TEMPLATE-EXPENSES-007 */
async function expectBudgetsShowOverBudget(page: Page, url: string): Promise<void> {
  await page.goto(`${url}/budgets`)
  await expect(page.getByRole('heading', { level: 1, name: 'Budgets' })).toBeVisible()
  const grid = sheet(page)
  await expect(recordRows(grid)).toHaveCount(5)

  // Travel has spent more than its budget: its state is painted as an error
  const travel = grid.locator('tbody tr').filter({ hasText: 'Travel' })
  await expect(travel).toContainText(euros(634.9))
  await expect(travel).toContainText(euros(-35))
  const travelState = travel.locator('td[data-field="state"]')
  await expect(travelState).toContainText('Over budget')
  await expect(travelState).toHaveClass(/\btext-error\b/)

  // The other lines are within budget, in the ordinary ink
  const meals = grid
    .locator('tbody tr')
    .filter({ hasText: 'Meals' })
    .locator('td[data-field="state"]')
  await expect(meals).toContainText('Within budget')
  await expect(meals).not.toHaveClass(/\btext-error\b/)

  // Raising Travel's monthly budget brings it back within budget
  const nadia = await apiAs(url, NADIA)
  const travelLine = await recordBy(nadia, 'budgets', byField('category', 'Travel'), 'Travel')
  try {
    const raised = await nadia.patch(`/api/tables/budgets/records/${travelLine.id}`, {
      data: { fields: { monthly_budget: 800 } },
    })
    expect(raised.status()).toBe(200)
    await expect
      .poll(async () => (await readRecord(nadia, 'budgets', travelLine.id)).fields['state'])
      .toBe('Within budget')
  } finally {
    await nadia.patch(`/api/tables/budgets/records/${travelLine.id}`, {
      data: { fields: { monthly_budget: 600 } },
    })
    await nadia.dispose()
  }
}

/** APP-TEMPLATE-EXPENSES-008 */
async function expectMemberSeesOnlyTheirRows(page: Page, url: string): Promise<void> {
  const nadia = await apiAs(url, NADIA)
  const tom = await apiAs(url, TOM)
  try {
    // Tom reads only the three rows he paid for
    const mine = await listRecords(tom, 'expenses')
    expect(mine).toHaveLength(3)
    expect(new Set(mine.map((r) => r.fields['merchant']))).toEqual(new Set(TOM_MERCHANTS))

    // The same rule holds on his expense sheet and on his summary
    await signIn(page, url, TOM)
    await page.goto(`${url}/expenses`)
    await expect(recordRows(sheet(page))).toHaveCount(3)
    await expect(sheet(page)).not.toContainText('Skylane Air')
    await page.goto(`${url}/`)
    await expect(kpiCard(page, 'Spent')).toContainText(euros(257.4))
    await expect(kpiCard(page, 'Waiting for approval')).toContainText('1')
    await expect(kpiCard(page, 'To repay')).toContainText(euros(233.5))
    await expect(kpiCard(page, 'Reclaimable VAT')).toContainText(euros(36.49))

    // A row Ines paid for does not exist for him
    const skylane = await recordBy(nadia, 'expenses', byField('merchant', 'Skylane Air'), 'Skylane')
    expect((await tom.get(`/api/tables/expenses/records/${skylane.id}`)).status()).toBe(404)

    // He cannot approve his own row: the request answers 404 and the status stays
    const bureau = await recordBy(
      tom,
      'expenses',
      byField('merchant', 'Bureau Plus'),
      'Bureau Plus'
    )
    const approve = await tom.patch(`/api/tables/expenses/records/${bureau.id}`, {
      data: { fields: { status: 'Approved' } },
    })
    expect(approve.status()).toBe(404)
    expect((await readRecord(nadia, 'expenses', bureau.id)).fields['status']).toBe('Submitted')

    // A row he adds is his and waits for approval
    const travel = await recordBy(nadia, 'budgets', byField('category', 'Travel'), 'Travel')
    const created = await tom.post('/api/tables/expenses/records', {
      data: {
        fields: {
          date: SEED_DAY,
          merchant: 'Gare du Nord kiosk',
          category: travel.id,
          amount: 12.4,
        },
      },
    })
    expect(created.status()).toBe(201)
    const body = (await created.json()) as RecordRow | { record: RecordRow }
    const added = 'record' in body ? body.record : body
    const tomId = await sessionUserId(tom)
    expect(JSON.stringify(added.fields['paid_by'])).toContain(tomId)
    expect(added.fields['status']).toBe('Submitted')

    // The admin approves it, then deletes it
    const approved = await nadia.patch(`/api/tables/expenses/records/${added.id}`, {
      data: { fields: { status: 'Approved' } },
    })
    expect(approved.status()).toBe(200)
    const deleted = await nadia.delete(`/api/tables/expenses/records/${added.id}`)
    expect(deleted.status()).toBe(204)
  } finally {
    await nadia.dispose()
    await tom.dispose()
  }
}

/** APP-TEMPLATE-EXPENSES-009 */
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
      await signIn(page, server.url, NADIA)

      // Each sheet says it is empty and how to fill it
      const empty = [
        ['/expenses', 'No expenses yet.', 'bring your spreadsheet in with sovrium import'],
        ['/budgets', 'No budget lines yet.', 'each expense then picks one as its category'],
      ] as const
      for (const [path, fact, guidance] of empty) {
        await page.goto(`${server.url}${path}`)
        await expect(page.getByText(fact).first(), path).toBeVisible()
        await expect(page.getByText(guidance, { exact: false }).first(), path).toBeVisible()
        await expect(recordRows(sheet(page))).toHaveCount(0)
      }

      // And the summary reads zero rather than failing
      await page.goto(`${server.url}/`)
      await expect(kpiCard(page, 'Spent')).toContainText(euros(0))
      await expect(kpiCard(page, 'Waiting for approval')).toContainText('0')
      await expect(
        page.getByText('Spend appears here by category. Add an expense to start.').first()
      ).toBeVisible()
    } finally {
      await server.cleanup()
    }
  } finally {
    await ws.cleanup()
  }
}

/** APP-TEMPLATE-EXPENSES-010 */
async function expectSpreadsheetLands(page: Page): Promise<void> {
  const vendor = await startImportVendorServer()
  const ws = await scaffoldWithoutDemo()
  try {
    // The spreadsheet is fetched from the (fake) vendor into a snapshot
    const snapshot = join(ws.dir, '.sovrium-imports', 'sheets')
    const fetched = await captureCliCommand(
      'import',
      ['fetch', `sheets:${SPREADSHEET_ID}`, '--out', snapshot],
      {
        cwd: ws.dir,
        env: { ...vendor.env, GOOGLE_TOKEN: 'x' },
        timeout: 90_000,
      }
    )
    expect(fetched.exitCode, fetched.stderr).toBe(0)

    // It is written into the empty scaffold, its rows loaded, a page per sheet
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
      await signIn(page, server.url, NADIA)

      // The imported sheets have their pages, listing the captured rows
      await page.goto(`${server.url}/contacts`)
      for (const name of ['Ada Example', 'Grace Example', 'Linus Example']) {
        await expect(page.getByText(name).first()).toBeVisible()
      }
      await page.goto(`${server.url}/deals`)
      for (const name of ['Acme renewal', 'Blue Harbor pilot', 'Cedar expansion']) {
        await expect(page.getByText(name).first()).toBeVisible()
      }

      // A row opens its record in the drawer
      await page.getByText('Acme renewal', { exact: true }).first().click()
      await expect(page).toHaveURL(/[?&]record=/)
      await expectDrawerToShow(openedDrawer(page), 'Acme renewal')

      // And the template's own sheets are still there beside them
      await page.goto(`${server.url}/expenses`)
      await expect(page.getByRole('heading', { level: 1, name: 'Expenses' })).toBeVisible()
    } finally {
      await server.cleanup()
    }
  } finally {
    await ws.cleanup()
    await vendor.close()
  }
}

test.describe('US-TEMPLATE-EXPENSES-001: The Harbourline Studio expense sheet', () => {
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
    'APP-TEMPLATE-EXPENSES-001: validates, boots, names Harbourline Studio on sign-in, and sends anonymous visitors to sign in',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the template as scaffolded, booted on its seed
      // WHEN: it is validated, and its pages are requested without a session
      // THEN: it validates, the sign-in page names the app, every working page
      // redirects to sign-in and the records API lists nothing
      await expectValidatesAndGuardsItsPages(page, url())
    }
  )

  test(
    'APP-TEMPLATE-EXPENSES-002: the admin and a member sign in to the Summary, with a sidebar entry per sheet and the rows waiting for approval counted beside Expenses',
    { tag: ['@spec', '@domain:templates'] },
    async ({ browser }) => {
      for (const [email, waiting] of [
        [NADIA, 2],
        [TOM, 1],
      ] as const) {
        const context = await browser.newContext()
        const page = await context.newPage()
        try {
          // GIVEN: the sign-in page
          // WHEN: a seeded account signs in with the seed password
          // THEN: it lands on the Summary; Expenses counts the submitted rows it may read
          await expectSignsInToTheSummary(page, url(), email, waiting)
        } finally {
          await context.close()
        }
      }
    }
  )

  test(
    'APP-TEMPLATE-EXPENSES-003: the Summary reads the seeded spend, the rows waiting, what is owed back, the VAT, and each budget line with its state',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: Nadia, the admin, signed in
      await signIn(page, url(), NADIA)
      // WHEN: she opens the Summary
      // THEN: €807.80 spent, 2 waiting, €233.50 to repay, €58.13 VAT, the
      // chart by category, Travel over budget, and the six latest expenses
      await expectSummaryFigures(page, url())
    }
  )

  test(
    'APP-TEMPLATE-EXPENSES-004: the expense sheet lists every row numbered with totals under the columns, a toolbar, and saved views as tabs',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: Nadia, signed in
      await signIn(page, url(), NADIA)
      // WHEN: she opens Expenses, then the To approve and To repay views
      // THEN: six rows and their totals; two submitted rows grouped by
      // person; two approved rows adding up to €233.50
      await expectExpenseSheetAndViews(page, url())
    }
  )

  test(
    'APP-TEMPLATE-EXPENSES-005: a row number opens the row in the drawer, while a click on an editable cell only moves the cell cursor',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: Nadia on the expense sheet
      await signIn(page, url(), NADIA)
      // WHEN: she clicks a Merchant cell, then the number of the Typeforge row
      // THEN: the cell click opens nothing; the number opens Typeforge in the drawer
      await expectRowNumberOpensTheDrawer(page, url())
    }
  )

  test(
    'APP-TEMPLATE-EXPENSES-006: the VAT and To repay columns are worked out from the row, and Status only takes its four values',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: the submitted Bureau Plus row, read by the admin
      // WHEN: she approves it, then tries a status outside the dropdown
      // THEN: its VAT matches its rate, To repay becomes its amount, and the
      // unknown status is refused
      await expectFormulaAndDropdownColumns(url())
    }
  )

  test(
    'APP-TEMPLATE-EXPENSES-007: the budget sheet adds up what each category spent, paints an over-budget line as an error, and a raised budget brings it back',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: Nadia on the budget sheet
      await signIn(page, url(), NADIA)
      // WHEN: she reads the Travel line, then raises its monthly budget
      // THEN: €634.90 spent, -€35 left, "Over budget" in the error tone; then
      // "Within budget"
      await expectBudgetsShowOverBudget(page, url())
    }
  )

  test(
    'APP-TEMPLATE-EXPENSES-008: a member reads and adds only their own rows and cannot approve one; the admin approves and deletes',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: Tom, a member, and Nadia, the admin
      // WHEN: Tom lists the expenses, opens Ines's row, approves his own and adds one
      // THEN: three rows and his own figures; 404 for her row and for the approval;
      // his new row is his, Submitted; Nadia approves it (200) and deletes it (204)
      await expectMemberSeesOnlyTheirRows(page, url())
    }
  )
})

test.describe('US-TEMPLATE-EXPENSES-001: starting empty, and bringing a spreadsheet', () => {
  test(
    'APP-TEMPLATE-EXPENSES-009: the --no-demo scaffold validates, boots, and each sheet says it is empty and how to fill it',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      test.setTimeout(180_000)
      // GIVEN: the template scaffolded with sovrium init --template expenses --no-demo
      // WHEN: it is validated and started, and the admin opens its sheets and summary
      // THEN: no seed was scaffolded, each sheet shows its empty message with the
      // next step, and the summary reads zero with the chart's invitation
      await expectEmptyScaffoldGuides(page)
    }
  )

  test(
    'APP-TEMPLATE-EXPENSES-010: a spreadsheet fetched and imported with --pages lands in the empty scaffold, a page per sheet listing its rows',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      test.setTimeout(240_000)
      // GIVEN: the --no-demo scaffold, and the sandbox spreadsheet served by the fake vendor
      // WHEN: sovrium import fetch sheets:<id>, then sovrium import <snapshot>
      // --write --apply --pages, then the app is started
      // THEN: /contacts and /deals list the captured rows, a row opens its
      // drawer, and the template's own sheets are still served
      await expectSpreadsheetLands(page)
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
    'APP-TEMPLATE-EXPENSES-REGRESSION: the Harbourline Studio storyline runs end to end, then starts empty and imports a spreadsheet',
    { tag: ['@regression', '@domain:templates'] },
    async ({ page, browser }) => {
      test.setTimeout(600_000)

      await test.step('APP-TEMPLATE-EXPENSES-001: validates, and guards its pages', async () => {
        await expectValidatesAndGuardsItsPages(page, url())
      })

      await test.step('APP-TEMPLATE-EXPENSES-002: Nadia signs in to the Summary', async () => {
        await expectSignsInToTheSummary(page, url(), NADIA, 2)
      })

      await test.step('APP-TEMPLATE-EXPENSES-003: the Summary figures', async () => {
        await expectSummaryFigures(page, url())
      })

      await test.step('APP-TEMPLATE-EXPENSES-004: the expense sheet and its views', async () => {
        await expectExpenseSheetAndViews(page, url())
      })

      await test.step('APP-TEMPLATE-EXPENSES-005: a row number opens the drawer', async () => {
        await expectRowNumberOpensTheDrawer(page, url())
      })

      await test.step('APP-TEMPLATE-EXPENSES-006: formula and dropdown columns', async () => {
        await expectFormulaAndDropdownColumns(url())
      })

      await test.step('APP-TEMPLATE-EXPENSES-007: Travel over budget, then back', async () => {
        await expectBudgetsShowOverBudget(page, url())
      })

      await test.step('APP-TEMPLATE-EXPENSES-008: Tom, a member, sees only his rows', async () => {
        const context = await browser.newContext()
        try {
          await expectMemberSeesOnlyTheirRows(await context.newPage(), url())
        } finally {
          await context.close()
        }
      })

      // Reboot: the empty scaffold, its own server
      await test.step('APP-TEMPLATE-EXPENSES-009: the --no-demo scaffold starts empty, with guidance', async () => {
        await expectEmptyScaffoldGuides(page)
      })

      // Reboot: the empty scaffold again, with a spreadsheet imported into it
      await test.step('APP-TEMPLATE-EXPENSES-010: a spreadsheet lands with --pages', async () => {
        await expectSpreadsheetLands(page)
      })
    }
  )
})
