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
import { PINNED_SAMPLES, RETOOL_SAMPLE, zipPinnedSample } from '@/specs/cli/import/_page-exports'
import { captureCliCommand, startCliWithConfigFile } from '@/specs/fixtures/cli'
import { expect, test } from '@/specs/fixtures/hermetic'
import { startRetoolDatabaseFixture } from '@/specs/fixtures/retool-database'
import { templateConfig } from '@/specs/fixtures/templates'
import type { CliServerResult } from '@/specs/fixtures/types'
import type { APIRequestContext, Locator, Page } from '@playwright/test'

/**
 * E2E Tests for the order-management template (the Alder & Pine Supply demo)
 *
 * Source: docs/user-stories/template-apps/order-management/stories.md
 *
 * These specs boot the template's own `app.yaml`, seed it from its own `seed/`
 * with `--today` set to the day the spec runs, and sign in with the three
 * accounts that seed creates. They assert the template's CONFIGURATION: its
 * master–detail pair, its order drawer that files a refund, its approval
 * workflow routed by the threshold in the settings row, its field permissions
 * on cost and margin, and its overview's period. A platform primitive on its
 * own is proven by the platform's own specs.
 *
 * Two criteria scaffold the template instead of booting it in place: the empty
 * scaffold (`--no-demo`) and the import proof, which brings the pinned Retool
 * workflow export, the pinned ToolScript sample and a Retool Database stand-in
 * into that empty scaffold. No spec calls Retool.
 */

const CONFIG_PATH = templateConfig('order-management')

const isoDay = (date: Date): string =>
  [date.getFullYear(), date.getMonth() + 1, date.getDate()]
    .map((part) => String(part).padStart(2, '0'))
    .join('-')

/** The seed's "today"; the orders are placed relative to it. */
const SEED_DAY = isoDay(new Date())

const SEED_PASSWORD = 'Alder-Pine-Demo-Password-2026'
const ROSA = 'rosa.lindqvist@alderpine.example'
const THEO = 'theo.marchand@alderpine.example'
const NINA = 'nina.okafor@alderpine.example'
const MIA = 'mia.kovac@alderpine.example'

interface BootedApp {
  readonly server: CliServerResult
  readonly url: string
  readonly dataDir: string
}

/** The server environment of a booted copy: its own data, Rosa as the first admin. */
const serverEnv = (dataDir: string): Record<string, string> => ({
  SOVRIUM_DATA_DIR: dataDir,
  DATABASE_URL: `file:${join(dataDir, 'database.db')}`,
  AUTH_SECRET: 'order-management-spec-auth-secret-0123',
  AUTH_ADMIN_EMAIL: ROSA,
  AUTH_ADMIN_PASSWORD: SEED_PASSWORD,
  AUTH_ADMIN_NAME: 'Rosa Lindqvist',
  SOVRIUM_SEED_PASSWORD: SEED_PASSWORD,
})

/** Seed a private copy of the template's database, then boot the template on it. */
async function bootSeededTemplate(): Promise<BootedApp> {
  const dataDir = await mkdtemp(join(tmpdir(), 'sovrium-template-order-management-'))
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
  await closeSessions(app.url)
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

/**
 * One signed-in API client per server and account, reused: the criteria poll the
 * approvals and the records, and a fresh sign-in per poll trips the sign-in rate limit.
 */
const sessions = new Map<string, Promise<APIRequestContext>>()

function sessionFor(url: string, email: string): Promise<APIRequestContext> {
  const key = `${url} ${email}`
  const known = sessions.get(key)
  if (known !== undefined) return known
  const opened = apiAs(url, email)
  sessions.set(key, opened)
  return opened
}

/** Close the sessions opened on `url`. */
async function closeSessions(url: string): Promise<void> {
  for (const [key, api] of sessions) {
    if (!key.startsWith(`${url} `)) continue
    sessions.delete(key)
    await (await api).dispose()
  }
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
  [field, value]: readonly [string, unknown]
): Promise<RecordRow> {
  const row = (await listRecords(api, table)).find((r) => r.fields[field] === value)
  if (row === undefined) throw new Error(`no ${table} record with ${field} = ${String(value)}`)
  return row
}

/** File a refund request as `email`: what the order drawer's related form sends. */
async function fileRefund(
  url: string,
  email: string,
  refund: { readonly order: string; readonly amount: number; readonly reason: string }
): Promise<void> {
  const api = await sessionFor(url, email)
  const order = await recordBy(api, 'orders', ['reference', refund.order])
  const created = await api.post('/api/tables/refunds/records', {
    data: { fields: { for_order: order.id, amount: refund.amount, reason: refund.reason } },
  })
  expect(created.status(), await created.text()).toBe(201)
}

interface PendingApproval {
  readonly approvalId: string
  readonly runId: string
  readonly message: string
}

/** The approval steps waiting on `email`, as the Approvals page reads them. */
async function pendingFor(url: string, email: string): Promise<readonly PendingApproval[]> {
  const api = await sessionFor(url, email)
  const response = await api.get('/api/automations/approvals?status=pending')
  expect(response.status()).toBe(200)
  return ((await response.json()) as { approvals: readonly PendingApproval[] }).approvals
}

/** Whether a request whose message names `reason` waits on `email`. */
const waitsFor = async (url: string, email: string, reason: string): Promise<boolean> =>
  (await pendingFor(url, email)).some((approval) => approval.message.includes(reason))

/** The refund request filed with `reason`, read as the admin. */
async function refundByReason(url: string, reason: string): Promise<RecordRow> {
  return recordBy(await sessionFor(url, ROSA), 'refunds', ['reason', reason])
}

async function orderStatus(url: string, orderRef: string): Promise<unknown> {
  return (await recordBy(await sessionFor(url, ROSA), 'orders', ['reference', orderRef])).fields[
    'status'
  ]
}

/** The table's record rows, without the trailing "+ New row" a writable table adds. */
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
  const parent = await mkdtemp(join(tmpdir(), 'sovrium-order-management-no-demo-'))
  const dir = join(parent, 'app')
  const result = await captureCliCommand(
    'init',
    ['--template', 'order-management', '--no-demo', dir],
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

/** APP-TEMPLATE-ORDER-MANAGEMENT-001 */
async function expectValidatesAndGuardsItsPages(page: Page, url: string): Promise<void> {
  const validated = await captureCliCommand('validate', [CONFIG_PATH], { timeout: 60_000 })
  expect(validated.exitCode, validated.stderr).toBe(0)

  // The sign-in page names the app and offers every way in the auth config declares
  await page.context().clearCookies()
  await page.goto(`${url}/sign-in`)
  await expect(page.getByText('Alder & Pine Supply').first()).toBeVisible()
  await expect(page.getByRole('button', { name: 'Sign in', exact: true })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Sign in with a passkey' })).toBeVisible()
  await expect(page.getByRole('link', { name: 'Email me a sign-in link' })).toBeVisible()
  await expect(page.getByRole('link', { name: 'Use single sign-on' })).toBeVisible()

  for (const path of [
    '/',
    '/customers',
    '/customers/1',
    '/orders',
    '/refunds',
    '/approvals',
    '/settings',
    '/workflows',
    '/runs',
  ]) {
    const response = await fetch(`${url}${path}`, { redirect: 'manual' })
    expect(response.status, path).toBeGreaterThanOrEqual(300)
    expect(response.status, path).toBeLessThan(400)
    expect(response.headers.get('location') ?? '', path).toContain('/sign-in')
  }

  // The records API lists nothing to a stranger
  for (const table of ['customers', 'orders', 'refunds', 'settings']) {
    const api = await fetch(`${url}/api/tables/${table}/records`)
    expect(api.status, table).not.toBe(200)
    expect(await api.text(), table).not.toContain('Alder & Pine Studio')
  }
}

/** APP-TEMPLATE-ORDER-MANAGEMENT-002 */
async function expectMasterDetail(page: Page, url: string): Promise<void> {
  await signIn(page, url, THEO)
  await page.goto(`${url}/customers`)
  await expect(page.getByRole('heading', { level: 1, name: 'Customers' })).toBeVisible()
  const grid = page.locator('[data-component-type="data-table"]')
  await expect(recordRows(grid)).toHaveCount(6)
  const detail = page.getByRole('complementary', { name: 'Customer detail' })
  await expect(detail).toContainText('No customer selected')

  // Choosing a row opens that customer beside the list, at its own address
  await recordRows(grid).getByRole('link', { name: 'Alder & Pine Studio' }).click()
  await expect(page).toHaveURL(new RegExp(`${url}/customers/[^/?]+$`))
  const aside = page.getByRole('complementary', { name: 'Alder & Pine Studio' })
  await expect(aside.getByRole('heading', { level: 2, name: 'Alder & Pine Studio' })).toBeVisible()
  await expect(aside).toContainText('Studio plan')
  await expect(kpiCard(page, 'Lifetime value')).toContainText('2,270')
  await expect(kpiCard(page, 'Orders')).toContainText('2')
  const latest = aside.getByRole('region', { name: 'Latest orders' })
  for (const ref of ['AP-1042', 'AP-1032']) await expect(latest).toContainText(ref)
  await expect(latest).not.toContainText('AP-1047')
  // The list stays beside it, and the address reopens the same customer
  await expect(recordRows(grid)).toHaveCount(6)
  const address = page.url()
  await page.goto(address)
  await expect(aside.getByRole('heading', { level: 2, name: 'Alder & Pine Studio' })).toBeVisible()
}

/** APP-TEMPLATE-ORDER-MANAGEMENT-003 */
async function expectRefundFiledFromTheDrawer(
  page: Page,
  url: string,
  reason: string
): Promise<void> {
  await signIn(page, url, THEO)
  await page.goto(`${url}/orders`)
  const grid = page.locator('[data-component-type="data-table"]')
  await recordRows(grid).filter({ hasText: 'AP-1042' }).locator('td').first().click()
  const drawer = page.getByRole('dialog', { name: 'AP-1042' })
  await expect(drawer).toBeVisible()
  const refunds = drawer.getByRole('region', { name: 'Refund requests' })
  await expect(refunds).toBeVisible()

  // Ops file the request under the order: the amount and the reason
  await refunds.getByRole('button', { name: 'New record' }).click()
  await refunds.getByRole('textbox', { name: 'Amount' }).fill('290')
  await refunds.getByRole('textbox', { name: 'Reason' }).fill(reason)
  await refunds.getByRole('button', { name: 'Save' }).click()
  await expect(refunds.getByRole('row').filter({ hasText: reason })).toContainText('€290.00')

  // It waits for a decision, linked to AP-1042, with the moment it came in
  await expect
    .poll(async () => (await refundByReason(url, reason)).fields['requested_at'], {
      timeout: 15_000,
    })
    .toMatch(/^\d{4}-\d{2}-\d{2}/)
  const filed = await refundByReason(url, reason)
  expect(filed.fields['decision']).toBe('Pending')
  expect(Number(filed.fields['amount'])).toBe(290)

  // The overview lists it as waiting
  await page.goto(`${url}/`)
  const waiting = page.getByRole('region', { name: 'Waiting for a decision', exact: true })
  await expect(waiting).toContainText(reason)
}

/** APP-TEMPLATE-ORDER-MANAGEMENT-004 */
async function expectThresholdRouting(
  url: string,
  smallReason: string,
  largeReason: string
): Promise<void> {
  // The 90 EUR request is within the 200 EUR threshold: ops decide it, or an admin
  await expect.poll(() => waitsFor(url, THEO, smallReason), { timeout: 20_000 }).toBe(true)
  await expect.poll(() => waitsFor(url, ROSA, smallReason), { timeout: 20_000 }).toBe(true)

  // The 290 EUR request is above it: only an admin
  await expect.poll(() => waitsFor(url, ROSA, largeReason), { timeout: 20_000 }).toBe(true)
  expect(await waitsFor(url, THEO, largeReason)).toBe(false)
}

/** Approve on the Approvals page, as the signed-in reader, the request named by `reason`. */
async function approveOnThePage(page: Page, url: string, reason: string): Promise<void> {
  await page.goto(`${url}/approvals`)
  await expect(page.getByRole('heading', { level: 1, name: 'Approvals' })).toBeVisible()
  const queue = page.getByRole('region', { name: 'Waiting for you' })
  const row = queue.getByRole('row').filter({ hasText: reason })
  await expect(row).toHaveCount(1)
  await row.getByRole('button', { name: 'Approve' }).click()
  const confirm = page
    .getByRole('alertdialog')
    .or(page.getByRole('dialog'))
    .filter({ hasText: 'Approve this refund?' })
  await confirm.getByRole('button', { name: 'Approve' }).click()
  await expect(queue.getByRole('row').filter({ hasText: reason })).toHaveCount(0)
}

/** APP-TEMPLATE-ORDER-MANAGEMENT-005 */
async function expectDecisionsWritten(
  page: Page,
  url: string,
  small: { readonly reason: string; readonly order: string },
  large: { readonly reason: string; readonly order: string }
): Promise<void> {
  // Ops decide the request within the threshold
  await signIn(page, url, THEO)
  await approveOnThePage(page, url, small.reason)

  // An admin decides the one above it
  await signIn(page, url, ROSA)
  await approveOnThePage(page, url, large.reason)

  for (const { reason, order } of [small, large]) {
    await expect
      .poll(async () => (await refundByReason(url, reason)).fields['decision'], {
        timeout: 20_000,
      })
      .toBe('Approved')
    const decided = await refundByReason(url, reason)
    expect(decided.fields['decided_by'], reason).toBeTruthy()
    expect(String(decided.fields['decided_at'] ?? ''), reason).toMatch(/^\d{4}-\d{2}-\d{2}/)
    await expect.poll(() => orderStatus(url, order), { timeout: 20_000 }).toBe('Refunded')
  }

  // The queue is empty of them, and Decided lists them
  await page.goto(`${url}/approvals`)
  const decidedList = page.getByRole('region', { name: 'Decided' })
  await expect(decidedList).toContainText(large.reason)
  await expect(page.getByRole('region', { name: 'Waiting for you' })).not.toContainText(
    large.reason
  )
}

/** APP-TEMPLATE-ORDER-MANAGEMENT-006 */
async function expectRolesSeeWhatTheyMay(page: Page, url: string): Promise<void> {
  // A viewer's orders: no cost, no margin, in the grid and through the API
  await signIn(page, url, NINA)
  await page.goto(`${url}/orders`)
  const grid = page.locator('[data-component-type="data-table"]')
  const headers = grid.locator('table thead th')
  await expect(headers.filter({ hasText: 'Total' })).toHaveCount(1)
  await expect(headers.filter({ hasText: 'Cost' })).toHaveCount(0)
  await expect(headers.filter({ hasText: 'Margin' })).toHaveCount(0)
  const nina = await apiAs(url, NINA)
  try {
    const order = await recordBy(nina, 'orders', ['reference', 'AP-1047'])
    expect(order.fields['total']).toBeDefined()
    expect(order.fields).not.toHaveProperty('cost')
    expect(order.fields).not.toHaveProperty('margin')
    expect((await nina.get('/approvals')).status()).toBe(404)
  } finally {
    await nina.dispose()
  }

  // Ops read the margins and open Approvals
  const theo = await apiAs(url, THEO)
  try {
    const order = await recordBy(theo, 'orders', ['reference', 'AP-1047'])
    expect(Number(order.fields['margin'])).toBe(420)
    expect((await theo.get('/approvals')).status()).toBe(200)
  } finally {
    await theo.dispose()
  }

  // Settings opens read-only to ops and a viewer: no Add settings, and a change is refused
  for (const email of [THEO, NINA]) {
    await signIn(page, url, email)
    expect((await page.goto(`${url}/settings`))?.status(), email).toBe(200)
    await expect(page.locator('main'), email).toContainText('Alder & Pine Supply')
    await expect(page.getByRole('button', { name: 'Add settings' }), email).toHaveCount(0)
    const reader = await apiAs(url, email)
    try {
      const row = (await listRecords(reader, 'settings'))[0]
      const change = await reader.patch(`/api/tables/settings/records/${String(row?.id)}`, {
        data: { fields: { company_name: 'Not allowed' } },
      })
      expect(change.ok(), email).toBe(false)
    } finally {
      await reader.dispose()
    }
  }

  // The admin owns the settings
  await signIn(page, url, ROSA)
  await page.goto(`${url}/settings`)
  await expect(page.getByRole('heading', { level: 1, name: 'Settings' })).toBeVisible()
  await expect(page.locator('main')).toContainText('Alder & Pine Supply')
}

/** APP-TEMPLATE-ORDER-MANAGEMENT-007 */
async function expectOverviewPeriod(page: Page, url: string): Promise<void> {
  await signIn(page, url, THEO)
  await page.goto(`${url}/`)
  await expect(page.getByRole('heading', { level: 1, name: 'Overview' })).toBeVisible()
  const period = page.getByRole('navigation', { name: 'Period' })
  // The default period is 30 days
  await expect(period.locator('[aria-current]')).toHaveText('30 days')
  await expect(kpiCard(page, 'Orders')).toHaveText(/Orders\s*5$/)

  for (const [label, orders] of [
    ['7 days', '4'],
    ['90 days', '7'],
    ['30 days', '5'],
  ] as const) {
    await period.getByRole('link', { name: label }).click()
    await expect(period.locator('[aria-current]'), label).toHaveText(label)
    await expect(kpiCard(page, 'Orders'), label).toHaveText(new RegExp(`Orders\\s*${orders}$`))
  }
  await expect(page).toHaveURL(/\?period=30d$/)
}

/** APP-TEMPLATE-ORDER-MANAGEMENT-008 */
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
      await signIn(page, server.url, ROSA)

      for (const [path, fact] of [
        ['/customers', 'No customers yet.'],
        ['/orders', 'No orders yet.'],
        ['/refunds', 'No refund requests yet.'],
        ['/approvals', 'Nothing is waiting for you.'],
        ['/settings', /^No settings yet\./],
        ['/', /^No refund request is waiting\./],
      ] as const) {
        await page.goto(`${server.url}${path}`)
        await expect(page.getByText(fact).first(), path).toBeVisible()
      }
      await page.goto(`${server.url}/orders`)
      await expect(recordRows(page.locator('[data-component-type="data-table"]'))).toHaveCount(0)
    } finally {
      await server.cleanup()
    }
  } finally {
    await ws.cleanup()
  }
}

/** APP-TEMPLATE-ORDER-MANAGEMENT-009 */
async function expectRetoolLands(page: Page): Promise<void> {
  const retoolDb = await startRetoolDatabaseFixture()
  const ws = await scaffoldWithoutDemo()
  try {
    const env = serverEnv(ws.dataDir)

    // A workflow exported to JSON
    const workflow = join(
      'scripts',
      'baselines',
      'import-sources',
      'retool-workflows',
      '2026-10-19',
      'samples',
      'workflow-export.real.json'
    )
    const flows = await captureCliCommand(
      'import',
      [join(process.cwd(), workflow), '--config', ws.configPath, '--write', '--apply'],
      { cwd: ws.dir, env, timeout: 90_000 }
    )
    expect(flows.exitCode, `${flows.stdout}\n${flows.stderr}`).toBe(0)

    // A classic app, as the ToolScript ZIP Retool writes
    const zip = await zipPinnedSample(PINNED_SAMPLES.retoolToolscript, ws.dir, 'app.zip')
    const pages = await captureCliCommand(
      'import',
      [zip, '--from', 'retool-classic', '--config', ws.configPath, '--write'],
      { cwd: ws.dir, env, timeout: 90_000 }
    )
    expect(pages.exitCode, `${pages.stdout}\n${pages.stderr}`).toBe(0)

    // The Retool Database, read through its connection URL, under a prefix beside the
    // template's own customers and orders
    const snapshot = join(ws.dir, '.sovrium-imports', 'retool')
    const fetched = await captureCliCommand(
      'import',
      ['fetch', 'retool-db:$env.RETOOL_DB_URL', '--out', snapshot],
      { cwd: ws.dir, env: { RETOOL_DB_URL: retoolDb.url }, timeout: 90_000 }
    )
    expect(fetched.exitCode, fetched.stderr).toBe(0)
    const tables = await captureCliCommand(
      'import',
      [snapshot, '--config', ws.configPath, '--prefix', 'retool_', '--write', '--apply', '--pages'],
      { cwd: ws.dir, env, timeout: 90_000 }
    )
    expect(tables.exitCode, `${tables.stdout}\n${tables.stderr}`).toBe(0)

    const validated = await captureCliCommand('validate', [ws.configPath], { timeout: 60_000 })
    expect(validated.exitCode, validated.stderr).toBe(0)

    const server = await startCliWithConfigFile(ws.configPath, {
      port: 0,
      dataDir: ws.dataDir,
      env,
    })
    try {
      await signIn(page, server.url, ROSA)

      // The workflow is listed switched off beside the template's own, which is on
      await page.goto(`${server.url}/workflows`)
      const workflows = page
        .getByRole('table', { name: 'Workflows' })
        .or(page.locator('[data-component-type="data-table"]'))
      // The row of Refund approval itself, not Refund approval failed
      await expect(
        workflows
          .getByRole('row')
          .filter({ has: page.getByRole('cell', { name: 'Refund approval', exact: true }) })
      ).toContainText('On')
      const imported = workflows
        .locator('tbody tr')
        .filter({ hasNotText: 'Refund approval' })
        .filter({ hasText: 'Off' })
      await expect(imported).toHaveCount(1)

      // The classic app's screens serve as pages
      for (const { path } of RETOOL_SAMPLE.pages) {
        const response = await page.goto(`${server.url}${path}`)
        expect(response?.status(), path).toBe(200)
      }

      // The database's tables have their pages and rows, and the template's own stay empty
      await page.goto(`${server.url}/retool_customers`)
      await expect(page.getByText('Acme Logistics').first()).toBeVisible()
      const api = await apiAs(server.url, ROSA)
      try {
        expect(await listRecords(api, 'retool_customers')).toHaveLength(3)
        expect(await listRecords(api, 'retool_orders')).toHaveLength(3)
        expect(await listRecords(api, 'customers')).toHaveLength(0)
      } finally {
        await api.dispose()
      }
    } finally {
      await server.cleanup()
    }
  } finally {
    await ws.cleanup()
    await retoolDb.close()
  }
}

test.describe('US-TEMPLATE-ORDER-MANAGEMENT-001: The Alder & Pine Supply back-office demo', () => {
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
    'APP-TEMPLATE-ORDER-MANAGEMENT-001: validates, boots, names Alder & Pine Supply on sign-in with every way in, and sends anonymous visitors to sign in',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the template as scaffolded, booted on its seed
      // WHEN: it is validated, and its pages and records are requested without a session
      // THEN: it validates, the sign-in page names the app and offers a password, a passkey,
      // a link by email and single sign-on, every page redirects to sign-in, and the
      // records API lists nothing
      await expectValidatesAndGuardsItsPages(page, url())
    }
  )

  test(
    'APP-TEMPLATE-ORDER-MANAGEMENT-002: ops choose a customer and read it beside the list, at its own address',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: Theo (ops), signed in, on Customers with no customer selected
      // WHEN: he chooses Alder & Pine Studio
      // THEN: it opens beside the list at /customers/<id>, with its plan, its lifetime value,
      // its order count and its latest orders
      await expectMasterDetail(page, url())
    }
  )

  test(
    'APP-TEMPLATE-ORDER-MANAGEMENT-003: ops file a refund from the order drawer, and it waits for a decision',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: Theo (ops) on Orders
      // WHEN: he opens AP-1042 and files 290 EUR under Refund requests
      // THEN: the request is listed in the drawer, waits for a decision with the moment it
      // came in, and the overview lists it as waiting
      await expectRefundFiledFromTheDrawer(page, url(), 'Spec 003: a sideboard arrived scratched.')
    }
  )

  test(
    'APP-TEMPLATE-ORDER-MANAGEMENT-004: a request within the threshold reaches ops and an admin; one above it reaches only the admin',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: the 200 EUR threshold of the settings row
      const small = 'Spec 004: one shelf bracket was missing.'
      const large = 'Spec 004: a dining table arrived split.'
      // WHEN: finance files 90 EUR on AP-1049 and ops 290 EUR on AP-1032
      await fileRefund(url(), MIA, { order: 'AP-1049', amount: 90, reason: small })
      await fileRefund(url(), THEO, { order: 'AP-1032', amount: 290, reason: large })
      // THEN: the 90 waits for Theo and Rosa, the 290 for Rosa only
      await expectThresholdRouting(url(), small, large)
    }
  )

  test(
    'APP-TEMPLATE-ORDER-MANAGEMENT-005: ops approve the small request and an admin the large one; each reads Approved and its order Refunded',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: a 90 EUR request Mia (finance) filed on AP-1047 and a 290 EUR one Theo filed on
      // AP-1044, both waiting: nobody decides a request of her own
      const small = { reason: 'Spec 005: a lamp shade was dented.', order: 'AP-1047' }
      const large = { reason: 'Spec 005: the desk top was the wrong oak.', order: 'AP-1044' }
      await fileRefund(url(), MIA, { ...small, amount: 90 })
      await fileRefund(url(), THEO, { ...large, amount: 290 })
      await expectThresholdRouting(url(), small.reason, large.reason)
      // WHEN: Theo approves the 90 and Rosa the 290 on Approvals
      // THEN: each reads Approved with who decided it and when, its order reads Refunded,
      // and Decided lists it
      await expectDecisionsWritten(page, url(), small, large)
    }
  )

  test(
    'APP-TEMPLATE-ORDER-MANAGEMENT-006: a viewer reads no cost and no margin and is answered 404 on Approvals, and Settings opens read-only to ops and a viewer, with no Add settings and a change refused',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: Nina (viewer), Theo (ops) and Rosa (admin)
      // WHEN: each reads the orders, Approvals and Settings
      // THEN: Nina's grid and API show no Cost and no Margin and Approvals answers her 404;
      // Theo reads the margin and Approvals; both read Settings with no Add settings and are
      // refused a change; Rosa reads Settings
      await expectRolesSeeWhatTheyMay(page, url())
    }
  )

  test(
    'APP-TEMPLATE-ORDER-MANAGEMENT-007: the overview reads 4, 5 and 7 orders over 7, 30 and 90 days, marking the current period',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: Theo, signed in, on the overview (30 days by default)
      // WHEN: he switches to 7 days, 90 days, then back to 30
      // THEN: the Orders figure reads 4, 7 and 5, and the chosen period is marked current
      await expectOverviewPeriod(page, url())
    }
  )
})

test.describe('US-TEMPLATE-ORDER-MANAGEMENT-001: starting empty, and bringing Retool across', () => {
  test(
    'APP-TEMPLATE-ORDER-MANAGEMENT-008: the --no-demo scaffold validates, boots, and says on each page that it is empty',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      test.setTimeout(180_000)
      // GIVEN: the template scaffolded with sovrium init --template order-management --no-demo
      // WHEN: it is validated and started, and the admin opens its pages
      // THEN: no seed, it validates, and customers, orders, refunds, approvals, settings
      // and the overview each say they are empty
      await expectEmptyScaffoldGuides(page)
    }
  )

  test(
    'APP-TEMPLATE-ORDER-MANAGEMENT-009: a Retool workflow, a classic app and a Retool Database land in the empty scaffold',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      test.setTimeout(300_000)
      // GIVEN: the --no-demo scaffold, the pinned Retool workflow export, the pinned
      // ToolScript sample packed as a ZIP, and a Retool Database stand-in
      // WHEN: each is imported, the database through sovrium import fetch and --prefix retool_
      // THEN: it validates, the workflow is listed Off, the app's screens serve, and the
      // database's rows land beside the template's own empty tables
      await expectRetoolLands(page)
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
    'APP-TEMPLATE-ORDER-MANAGEMENT-REGRESSION: the Alder & Pine Supply storyline runs end to end, then starts empty and imports Retool',
    { tag: ['@regression', '@domain:templates'] },
    async ({ page }) => {
      test.setTimeout(720_000)
      const large = { reason: 'A table arrived with a cracked leg.', order: 'AP-1042' }
      const small = { reason: 'Two chair glides were missing.', order: 'AP-1047' }

      await test.step('APP-TEMPLATE-ORDER-MANAGEMENT-001: validates, and guards its pages', async () => {
        await expectValidatesAndGuardsItsPages(page, url())
      })

      await test.step('APP-TEMPLATE-ORDER-MANAGEMENT-007: the overview period', async () => {
        await expectOverviewPeriod(page, url())
      })

      await test.step('APP-TEMPLATE-ORDER-MANAGEMENT-002: ops read a customer beside the list', async () => {
        await expectMasterDetail(page, url())
      })

      await test.step('APP-TEMPLATE-ORDER-MANAGEMENT-006: each role sees what it may', async () => {
        await expectRolesSeeWhatTheyMay(page, url())
      })

      await test.step('APP-TEMPLATE-ORDER-MANAGEMENT-003: ops file a refund from the drawer', async () => {
        await expectRefundFiledFromTheDrawer(page, url(), large.reason)
      })

      await test.step('APP-TEMPLATE-ORDER-MANAGEMENT-004: the threshold routes each request', async () => {
        // Mia files the small one, so Theo decides a request that is not his own
        await fileRefund(url(), MIA, { ...small, amount: 90 })
        await expectThresholdRouting(url(), small.reason, large.reason)
      })

      await test.step('APP-TEMPLATE-ORDER-MANAGEMENT-005: the decisions are written', async () => {
        await expectDecisionsWritten(page, url(), small, large)
      })

      // Reboot: the empty scaffold, its own server
      await test.step('APP-TEMPLATE-ORDER-MANAGEMENT-008: the --no-demo scaffold starts empty', async () => {
        await expectEmptyScaffoldGuides(page)
      })

      // Reboot: the empty scaffold again, with Retool's exports imported into it
      await test.step('APP-TEMPLATE-ORDER-MANAGEMENT-009: Retool lands', async () => {
        await expectRetoolLands(page)
      })
    }
  )
})
