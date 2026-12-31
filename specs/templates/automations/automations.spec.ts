/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { existsSync, readdirSync } from 'node:fs'
import { copyFile, mkdtemp, rm } from 'node:fs/promises'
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
 * E2E Tests for the automations template (the Birch & Co demo)
 *
 * Source: docs/user-stories/template-apps/automations/stories.md
 *
 * These specs boot the template's own `app.yaml`, seed it from its own `seed/`
 * and sign in with the accounts that seed creates. They assert the template's
 * CONFIGURATION — the order webhook and the token it requires, the condition
 * that drops the shop's test orders, the branches that route an order by size
 * and channel, the morning digest it keeps, the Workflows and Run history pages
 * it gives an admin only — never a platform primitive on its own: that a
 * webhook authenticates, a filter stops a run or a run is recorded is proven by
 * the platform's own specs; here it is proven that this template wires them
 * where its storyline needs them.
 *
 * Four criteria scaffold the template instead of booting it in place: the empty
 * scaffold (`sovrium init --template automations --no-demo`) and the three "my
 * workflows land" proofs, which import into that empty scaffold the pinned
 * synthetic Zapier export, then a pinned Make blueprint and a Make team, then a
 * sample n8n export and an n8n instance, the last two served by the fake vendor
 * server. No spec calls Zapier, Make or n8n.
 */

const CONFIG_PATH = templateConfig('automations')

/**
 * The seed's "today", in UTC: every order date in `seed/` is counted from it.
 * The Overview reads the last seven days from the server's clock, so the seed is
 * pinned to the day the spec runs rather than to a fixed date that would leave
 * the window a week later.
 */
const SEED_DAY = new Date().toISOString().slice(0, 10)

const SEED_PASSWORD = 'Birch-Demo-Password-2026'
const LOU = 'lou.martin@birchandco.example'
const ARI = 'ari.cohen@birchandco.example'

/** The bearer token the shop sends to the order webhook. */
const WEBHOOK_TOKEN = 'birch-spec-orders-webhook-token'
const WEBHOOK = '/api/automations/capture-order/webhook'

/** The pinned synthetic Zapier export and Zapier Tables CSV. */
const ZAPFILE_SAMPLE =
  'scripts/baselines/import-sources/zapier/2026-10-19/samples/zap-export.synthetic.json'
const TABLE_CSV_SAMPLE =
  'scripts/baselines/import-sources/zapier-tables/2026-10-19/samples/table-export.synthetic.csv'

/** The pinned real Make blueprint (Export blueprint), and the Make team the fake API serves. */
const BLUEPRINT_SAMPLE =
  'scripts/baselines/import-sources/make/2026-10-19/samples/export-blueprint.real.json'
const MAKE_TEAM = 'make:eu1/123456'
const FETCHED_SCENARIOS = [
  'sovrium-fixture-lead-routing',
  'sovrium-fixture-lead-routing-2',
  'sovrium-fixture-lead-routing-3',
] as const

/** A sample in the shape `n8n export:workflow --all` gives, and the n8n instance the fake API serves. */
const N8N_EXPORT_SAMPLE =
  'scripts/baselines/import-sources/n8n/api-v1-2026-10-19/samples/export-all-workflows.synthetic.json'
const N8N_INSTANCE = 'n8n:studio.example.com'
const EXPORTED_WORKFLOWS = ['sort-new-contacts', 'post-a-task'] as const
const FETCHED_WORKFLOWS = [
  'new-lead-triage',
  'nightly-invoice-export',
  'manual-cleanup',
  'legacy-invoice-sync',
] as const

interface BootedApp {
  readonly server: CliServerResult
  readonly url: string
  readonly dataDir: string
}

/** The server environment of a booted copy: its own data, Lou as the first admin, the token set. */
const serverEnv = (dataDir: string): Record<string, string> => ({
  SOVRIUM_DATA_DIR: dataDir,
  DATABASE_URL: `file:${join(dataDir, 'database.db')}`,
  AUTH_SECRET: 'automations-spec-auth-secret-0123456',
  AUTH_ADMIN_EMAIL: LOU,
  AUTH_ADMIN_PASSWORD: SEED_PASSWORD,
  AUTH_ADMIN_NAME: 'Lou Martin',
  SOVRIUM_SEED_PASSWORD: SEED_PASSWORD,
  ORDERS_WEBHOOK_TOKEN: WEBHOOK_TOKEN,
})

/**
 * Seed a private copy of the template's database, then boot the template on it.
 * The template closes sign-up and requires `ORDERS_WEBHOOK_TOKEN`, exactly as the
 * scaffolded `.env.example` says.
 */
async function bootSeededTemplate(): Promise<BootedApp> {
  const dataDir = await mkdtemp(join(tmpdir(), 'sovrium-template-automations-'))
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

const orderByRef = async (api: APIRequestContext, ref: string): Promise<RecordRow | undefined> =>
  (await listRecords(api, 'orders')).find((r) => r.fields['order_ref'] === ref)

interface RunRow {
  readonly id: string
  readonly automationName: string
  readonly status: string
  /** What the record that started the run is called, for a run a record started. */
  readonly recordLabel?: string | null
}

async function listRuns(api: APIRequestContext): Promise<readonly RunRow[]> {
  const response = await api.get('/api/admin/automations/runs')
  if (!response.ok()) throw new Error(`GET runs answered ${response.status()}`)
  return ((await response.json()) as { items: readonly RunRow[] }).items
}

interface RunStep {
  readonly name: string
  readonly status: string
  readonly output: unknown
  readonly paths?: readonly { readonly name: string; readonly steps: readonly RunStep[] }[]
}

/** A run, step by step, with the paths each branch took. */
async function runSteps(api: APIRequestContext, id: string): Promise<readonly RunStep[]> {
  const response = await api.get(`/api/automations/runs/${id}`)
  if (!response.ok()) throw new Error(`GET run ${id} answered ${response.status()}`)
  return ((await response.json()) as { steps: readonly RunStep[] }).steps
}

interface WorkflowRow {
  readonly name: string
  readonly label: string
  readonly state: string
  /** What an imported workflow still needs, as the To set column lists it. */
  readonly placeholders?: readonly { readonly name: string }[]
}

/**
 * The twenty-three workflows the template ships, eighteen for the orders and five
 * for housekeeping, with their state: all on except notify-warehouse and
 * orders-to-chat, off until the service each one calls is set up.
 */
const TEMPLATE_WORKFLOW_STATES: Readonly<Record<string, string>> = {
  'capture-order': 'active',
  'choose-delivery': 'active',
  'complete-order': 'active',
  'packing-label': 'active',
  'import-orders': 'active',
  'poll-shop-orders': 'active',
  'confirm-order-form': 'active',
  'confirm-reorder-form': 'active',
  'email-to-order': 'active',
  'notify-warehouse': 'disabled',
  'resend-to-warehouse': 'active',
  'ask-warehouse': 'active',
  'book-courier': 'active',
  'book-follow-up-call': 'active',
  'orders-to-chat': 'disabled',
  'look-up-buyer': 'active',
  'text-owner': 'active',
  'ask-for-review': 'active',
  'morning-digest': 'active',
  'check-shop-page': 'active',
  'export-orders': 'active',
  'open-order-folders': 'active',
  'log-failure': 'active',
}

async function listWorkflows(api: APIRequestContext): Promise<readonly WorkflowRow[]> {
  const response = await api.get('/api/admin/automations')
  if (!response.ok()) throw new Error(`GET automations answered ${response.status()}`)
  return ((await response.json()) as { items: readonly WorkflowRow[] }).items
}

/** POST a sale to the order webhook, as the shop would. */
const sendSale = (
  url: string,
  body: Readonly<Record<string, unknown>>,
  token: string | null = WEBHOOK_TOKEN
): Promise<Response> =>
  fetch(`${url}${WEBHOOK}`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(token === null ? {} : { Authorization: `Bearer ${token}` }),
    },
    body: JSON.stringify(body),
  })

const escapeRegExp = (value: string): string => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

const kpiCard = (page: Page, label: string): Locator =>
  page.locator('[data-component-type="kpi"]').filter({ hasText: label })

/** A figure's card reads its label followed by exactly `value`. */
async function expectFigure(page: Page, label: string, value: string): Promise<void> {
  await expect(kpiCard(page, label), label).toHaveText(
    new RegExp(`^\\s*${escapeRegExp(label)}\\s*${escapeRegExp(value)}\\s*$`)
  )
}

/** The grid's record rows, without the trailing "+ New row" a writable grid adds. */
const recordRows = (grid: Locator): Locator =>
  grid.locator('table tbody tr:not([data-add-row]):has(td[data-field])')

/** Scaffold the template into a fresh directory with `--no-demo`. */
async function scaffoldWithoutDemo(): Promise<{
  readonly dir: string
  readonly configPath: string
  readonly dataDir: string
  readonly cleanup: () => Promise<void>
}> {
  const parent = await mkdtemp(join(tmpdir(), 'sovrium-automations-no-demo-'))
  const dir = join(parent, 'app')
  const result = await captureCliCommand('init', ['--template', 'automations', '--no-demo', dir], {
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

/** APP-TEMPLATE-AUTOMATIONS-001 */
async function expectValidatesAndGuardsItsPages(page: Page, url: string): Promise<void> {
  // The template validates as shipped
  const validated = await captureCliCommand('validate', [CONFIG_PATH], { timeout: 60_000 })
  expect(validated.exitCode, validated.stderr).toBe(0)

  // The sign-in page names the app
  await page.goto(`${url}/sign-in`)
  await expect(page.getByText('Birch & Co').first()).toBeVisible()

  // Every team page sends an anonymous visitor to sign in
  for (const path of [
    '/',
    '/workflows',
    '/runs',
    '/approvals',
    '/assistant',
    '/orders',
    '/orders/mine',
    '/orders/board',
    '/orders/trash',
    '/buyers',
    '/digests',
    '/failures',
    '/exports',
    '/account',
  ]) {
    const response = await fetch(`${url}${path}`, { redirect: 'manual' })
    expect(response.status, path).toBeGreaterThanOrEqual(300)
    expect(response.status, path).toBeLessThan(400)
    expect(response.headers.get('location') ?? '', path).toContain('/sign-in')
  }

  // The records API and the run history list nothing to an anonymous caller
  for (const path of ['/api/tables/orders/records', '/api/admin/automations/runs']) {
    const api = await fetch(`${url}${path}`)
    expect(api.status, path).not.toBe(200)
    expect(await api.text(), path).not.toContain('BC-1034')
  }
}

/** APP-TEMPLATE-AUTOMATIONS-002 */
async function expectSignsInToTheOverview(page: Page, url: string, email: string): Promise<void> {
  await page.goto(`${url}/sign-in`)
  await waitForIslandReady(page, '[data-island="auth-form"]')
  await page.getByLabel(/email/i).fill(email)
  await page.getByLabel(/password/i).fill(SEED_PASSWORD)
  await page.getByRole('button', { name: /sign in/i }).click()
  await expect(page).toHaveURL(`${url}/`)
  await expect(page.getByRole('heading', { level: 1, name: 'Overview' })).toBeVisible()

  // The sidebar leads to the tables the workflows fill; only an admin's leads to the workflows
  // and to the exports, whose files list buyers' addresses
  const nav = page.getByRole('navigation').first()
  for (const label of ['Overview', 'Orders', 'Orders board', 'Digests', 'Failures']) {
    await expect(nav.getByRole('link', { name: new RegExp(`^${label}(?! board)`) })).toBeVisible()
  }
  for (const label of ['Workflows', 'Run history', 'Exports']) {
    const link = nav.getByRole('link', { name: new RegExp(`^${label}`) })
    if (email === LOU) await expect(link, label).toBeVisible()
    else await expect(link, label).toHaveCount(0)
  }
}

/** APP-TEMPLATE-AUTOMATIONS-003 */
async function expectOverviewFigures(page: Page, url: string): Promise<void> {
  await page.goto(`${url}/`)
  await expect(page.getByRole('heading', { level: 1, name: 'Overview' })).toBeVisible()

  // Four figures read from the six seeded orders (all within the last seven days)
  await expect(page.locator('[data-component-type="kpi"]')).toHaveCount(4)
  await expectFigure(page, 'Orders, last 7 days', '6')
  // 310.00 + 31.00 + 52.70 + 14.20 + 265.00 + 38.60
  await expectFigure(page, 'Revenue, last 7 days', '€711.50')
  await expectFigure(page, 'To pack', '4')
  await expectFigure(page, 'Open failures', '1')

  // The orders still to pack: the four New ones, none already Packed or Shipped
  const toPack = page.getByRole('region', { name: 'Orders to pack' })
  for (const ref of ['BC-1041', 'BC-1042', 'BC-1043', 'BC-1044']) {
    await expect(toPack, ref).toContainText(ref)
  }
  await expect(toPack).not.toContainText('BC-1040')

  // The open failure, and not the one already resolved
  const failures = page.getByRole('region', { name: 'Open failures' })
  await expect(failures).toContainText('New sale → order')
  await expect(failures).toContainText("Invalid option for field 'channel'")
  await expect(failures).not.toContainText('HTTP 503')
}

/** APP-TEMPLATE-AUTOMATIONS-004 */
async function expectWebhookCapturesAndRoutes(page: Page, url: string): Promise<void> {
  const lou = await apiAs(url, LOU)
  const created: string[] = []
  try {
    // Without the token the webhook refuses the sale and writes nothing
    const refused = await sendSale(
      url,
      { ref: 'BC-2001', email: 'no-token@example.com', total: 30, items: 1, channel: 'Web shop' },
      null
    )
    expect(refused.status).toBe(401)
    const wrong = await sendSale(
      url,
      { ref: 'BC-2001', email: 'no-token@example.com', total: 30, items: 1, channel: 'Web shop' },
      'not-the-token'
    )
    expect(wrong.status).toBe(401)
    expect(await orderByRef(lou, 'BC-2001')).toBeUndefined()

    // A large order from the market stall: the run completes, the order lands Packed
    const stall = await sendSale(url, {
      ref: 'BC-2002',
      email: 'june.park@example.com',
      total: 240,
      items: 12,
      channel: 'Market stall',
    })
    expect(stall.status).toBe(200)
    const stallRun = (await stall.json()) as { id: string; status: string }
    expect(stallRun.status).toBe('completed')
    const stallOrder = await orderByRef(lou, 'BC-2002')
    expect(stallOrder, 'the market-stall order').toBeDefined()
    created.push(String(stallOrder?.id))
    expect(stallOrder?.fields['status']).toBe('Packed')
    expect(stallOrder?.fields['channel']).toBe('Market stall')
    expect(stallOrder?.fields['customer_email']).toBe('june.park@example.com')
    expect(Number(stallOrder?.fields['total'])).toBe(240)
    expect(stallOrder?.fields['received_at'], 'received_at is stamped').toBeTruthy()

    // A small web-shop order: neither branch moves it, it waits to be packed
    const web = await sendSale(url, {
      ref: 'BC-2003',
      email: 'eva.lind@example.com',
      total: 18.4,
      items: 2,
      channel: 'Web shop',
    })
    expect(web.status).toBe(200)
    expect(((await web.json()) as { status: string }).status).toBe('completed')
    const webOrder = await orderByRef(lou, 'BC-2003')
    expect(webOrder, 'the web-shop order').toBeDefined()
    created.push(String(webOrder?.id))
    expect(webOrder?.fields['status']).toBe('New')

    // The shop's test order stops at the condition: the run is skipped, no order is written
    const testSale = await sendSale(url, {
      ref: 'BC-TEST',
      email: 'shop-test@example.com',
      total: 1,
      items: 1,
      channel: 'Web shop',
      test: true,
    })
    expect(testSale.status).toBe(200)
    const testRun = (await testSale.json()) as { id: string; status: string }
    expect(testRun.status).toBe('skipped')
    expect(await orderByRef(lou, 'BC-TEST')).toBeUndefined()

    // Both runs are kept in the run history, with how they ended
    const runs = await listRuns(lou)
    expect(runs.find((r) => r.id === stallRun.id)).toMatchObject({
      automationName: 'capture-order',
      status: 'completed',
    })
    expect(runs.find((r) => r.id === testRun.id)).toMatchObject({
      automationName: 'capture-order',
      status: 'skipped',
    })

    // And the Run history page reads them in the words of the app
    await signIn(page, url, LOU)
    await page.goto(`${url}/runs`)
    await expect(page.getByRole('heading', { level: 1, name: 'Run history' })).toBeVisible()
    const table = page.locator('[aria-label="Runs"]').first()
    await expect(table).toContainText('New sale → order')
    await expect(table).toContainText('Succeeded')
    await expect(table).toContainText('Stopped by a condition')
  } finally {
    // Put the seed back: the orders the webhook wrote go
    for (const id of created) {
      if (id !== 'undefined') await lou.delete(`/api/tables/orders/records/${id}`)
    }
    await lou.dispose()
  }
}

/** APP-TEMPLATE-AUTOMATIONS-005 */
async function expectDigestOnDemand(url: string): Promise<void> {
  const lou = await apiAs(url, LOU)
  const ari = await apiAs(url, ARI)
  let digestId: string | undefined
  try {
    const before = await listRecords(lou, 'digests')
    expect(before).toHaveLength(5)

    // A member cannot run a workflow by hand: the request answers 404
    expect((await ari.post('/api/automations/morning-digest/trigger')).status()).toBe(404)
    expect(await listRecords(lou, 'digests')).toHaveLength(5)

    // The admin runs the morning digest now, without waiting for 08:00
    const response = await lou.post('/api/automations/morning-digest/trigger')
    expect(response.status()).toBe(200)
    const run = (await response.json()) as {
      status: string
      output: { instant: string; rows: readonly { total_count: number; total_sum: number }[] }
    }
    expect(run.status).toBe('completed')

    // It counted the orders received since a day ago, and kept them in a new digest
    const since = Date.parse(run.output.instant)
    const lastDay = (await listRecords(lou, 'orders')).filter(
      (r) => Date.parse(String(r.fields['received_at'])) >= since
    )
    const revenue = lastDay.reduce((sum, r) => sum + Number(r.fields['total']), 0)
    const after = await listRecords(lou, 'digests')
    expect(after).toHaveLength(6)
    const digest = after.find((r) => !before.some((b) => b.id === r.id))
    expect(digest, 'the new digest').toBeDefined()
    digestId = String(digest?.id)
    expect(Number(digest?.fields['orders'])).toBe(lastDay.length)
    expect(Number(digest?.fields['revenue'])).toBeCloseTo(revenue, 2)
    expect(digest?.fields['sent_to']).toBe('team@birchandco.example')
  } finally {
    if (digestId !== undefined) await lou.delete(`/api/tables/digests/records/${digestId}`)
    await ari.dispose()
    await lou.dispose()
  }
}

/** APP-TEMPLATE-AUTOMATIONS-006 */
async function expectWorkflowsAreAdminOnly(page: Page, url: string): Promise<void> {
  // Ari, a member, reaches none of the workflows' internals, nor the exports: each answers 404
  const ari = await apiAs(url, ARI)
  try {
    for (const path of [
      '/workflows',
      '/runs',
      '/exports',
      '/api/admin/automations',
      '/api/admin/automations/runs',
      '/api/tables/exports/records',
    ]) {
      expect((await ari.get(path, { maxRedirects: 0 })).status(), path).toBe(404)
    }
    // …yet still works the orders the workflows write
    expect((await ari.get('/orders')).status()).toBe(200)
  } finally {
    await ari.dispose()
  }

  // Lou, the admin, reads the twenty-three workflows: all on but the two that call a service
  // nobody has set up yet
  const lou = await apiAs(url, LOU)
  try {
    const states = Object.fromEntries((await listWorkflows(lou)).map((w) => [w.name, w.state]))
    expect(states).toEqual(TEMPLATE_WORKFLOW_STATES)
  } finally {
    await lou.dispose()
  }
  await signIn(page, url, LOU)
  await page.goto(`${url}/workflows`)
  await expect(page.getByRole('heading', { level: 1, name: 'Workflows' })).toBeVisible()
  const table = page.locator('[aria-label="Workflows"]').first()
  for (const label of ['New web-shop order → warehouse', 'Every hour → orders to pack to chat']) {
    await expect(table.locator('tr').filter({ hasText: label }), label).toContainText('Off')
  }
  await expect(table.locator('tr').filter({ hasText: 'New sale → order' })).toContainText('On')
}

/** APP-TEMPLATE-AUTOMATIONS-007 */
async function expectEmptyScaffoldGuides(page: Page): Promise<void> {
  const ws = await scaffoldWithoutDemo()
  try {
    // The scaffold carries no demo data and validates as it is
    expect(existsSync(join(ws.dir, 'seed')), 'the demo seed was scaffolded').toBe(false)
    const validated = await captureCliCommand('validate', [ws.configPath], { timeout: 60_000 })
    expect(validated.exitCode, validated.stderr).toBe(0)

    // Without the webhook token it refuses to start, so the webhook is never open by accident
    const { ORDERS_WEBHOOK_TOKEN: _token, ...withoutToken } = serverEnv(ws.dataDir)
    const refused = await captureCliCommand('start', [ws.configPath], {
      env: { ...withoutToken, PORT: '0' },
      timeout: 60_000,
    })
    expect(refused.exitCode).not.toBe(0)
    expect(`${refused.stderr}${refused.stdout}`).toContain('ORDERS_WEBHOOK_TOKEN')

    // With it, it boots, and the first admin from the environment signs in
    const server = await startCliWithConfigFile(ws.configPath, {
      port: 0,
      dataDir: ws.dataDir,
      env: serverEnv(ws.dataDir),
    })
    try {
      await signIn(page, server.url, LOU)
      // The overview reads zero and says where orders and failures come from
      await page.goto(`${server.url}/`)
      await expectFigure(page, 'Orders, last 7 days', '0')
      await expectFigure(page, 'To pack', '0')
      await expectFigure(page, 'Open failures', '0')
      await expect(
        page.getByText('Nothing to pack. A new order from the shop appears here.').first()
      ).toBeVisible()
      await expect(
        page
          .getByText('No open failure. A run that fails after its last attempt appears here.')
          .first()
      ).toBeVisible()
      // The orders grid says it is empty and how the first order arrives
      await page.goto(`${server.url}/orders`)
      await expect(page.getByText('No orders yet.').first()).toBeVisible()
      await expect(
        page.getByText('A new order from the shop, the order form or a CSV appears here.').first()
      ).toBeVisible()
      await expect(recordRows(page.locator('[data-component-type="data-table"]'))).toHaveCount(0)
      // The twenty-three workflows ship with the empty app, and the order webhook runs on it
      const lou = await apiAs(server.url, LOU)
      try {
        expect((await listWorkflows(lou)).map((w) => w.name).sort()).toEqual(
          Object.keys(TEMPLATE_WORKFLOW_STATES).sort()
        )
        const sale = await sendSale(server.url, {
          ref: 'BC-0001',
          email: 'first.customer@example.com',
          total: 12,
          items: 1,
          channel: 'Web shop',
        })
        expect(((await sale.json()) as { status: string }).status).toBe('completed')
        expect(await listRecords(lou, 'orders')).toHaveLength(1)
      } finally {
        await lou.dispose()
      }
    } finally {
      await server.cleanup()
    }
  } finally {
    await ws.cleanup()
  }
}

/** APP-TEMPLATE-AUTOMATIONS-008 */
async function expectZapsLand(): Promise<void> {
  const ws = await scaffoldWithoutDemo()
  try {
    const zapfile = join(ws.dir, 'Zapfile.json')
    await copyFile(join(process.cwd(), ZAPFILE_SAMPLE), zapfile)
    const env = serverEnv(ws.dataDir)

    // The dry run lists the three Zaps, every one disabled, and what each still needs
    const dryRun = await captureCliCommand('import', [zapfile, '--config', ws.configPath], {
      cwd: ws.dir,
      env,
      timeout: 90_000,
    })
    expect(dryRun.exitCode, dryRun.stderr).toBe(0)
    expect(dryRun.stdout).toContain('Automations (3, every one disabled)')
    for (const name of ['route-new-leads', 'daily-digest', 'untitled-zap']) {
      expect(dryRun.stdout, name).toContain(name)
    }
    for (const variable of [
      'GOOGLE_CLIENT_ID',
      'GOOGLE_CLIENT_SECRET',
      'HUBSPOT_ACCESS_TOKEN',
      'SLACK_BOT_TOKEN',
    ]) {
      expect(dryRun.stdout, variable).toContain(variable)
    }
    expect(dryRun.stdout).toContain('TODO (5)')
    expect(dryRun.stdout).toContain('Nothing written (dry run)')

    // Written and applied, then a Zapier Tables CSV beside it
    const imported = await captureCliCommand(
      'import',
      [zapfile, '--config', ws.configPath, '--write', '--apply'],
      { cwd: ws.dir, env, timeout: 90_000 }
    )
    expect(imported.exitCode, `${imported.stderr}\n${imported.stdout}`).toBe(0)
    const csv = join(ws.dir, 'customers.csv')
    await copyFile(join(process.cwd(), TABLE_CSV_SAMPLE), csv)
    const table = await captureCliCommand(
      'import',
      [csv, '--config', ws.configPath, '--write', '--apply'],
      { cwd: ws.dir, env, timeout: 90_000 }
    )
    expect(table.exitCode, `${table.stderr}\n${table.stdout}`).toBe(0)
    const validated = await captureCliCommand('validate', [ws.configPath], { timeout: 60_000 })
    expect(validated.exitCode, validated.stderr).toBe(0)

    const server = await startCliWithConfigFile(ws.configPath, {
      port: 0,
      dataDir: ws.dataDir,
      env,
    })
    try {
      const lou = await apiAs(server.url, LOU)
      try {
        // The imported workflows sit beside the template's own, switched off
        const workflows = await listWorkflows(lou)
        const byName = Object.fromEntries(workflows.map((w) => [w.name, w]))
        for (const name of ['route-new-leads', 'daily-digest', 'untitled-zap']) {
          expect(byName[name]?.state, name).toBe('disabled')
        }
        expect(byName['capture-order']?.state).toBe('active')
        // The one with unmapped inputs names them in its To set list
        const raw = JSON.stringify(byName['route-new-leads'])
        expect(raw).toContain('create_hub_spot_contact')
        expect(raw).toContain('associations')

        // The table landed with its three records
        expect(await listRecords(lou, 'customers')).toHaveLength(3)

        // And the template's own webhook still runs
        const sale = await sendSale(server.url, {
          ref: 'BC-0002',
          email: 'after.import@example.com',
          total: 20,
          items: 1,
          channel: 'Web shop',
        })
        expect(((await sale.json()) as { status: string }).status).toBe('completed')
      } finally {
        await lou.dispose()
      }
    } finally {
      await server.cleanup()
    }
  } finally {
    await ws.cleanup()
  }
}

/** The orders of APP-TEMPLATE-AUTOMATIONS-106 the shop sends, and the one way out of each. */
const WAYS_OUT = [
  // Fits Collected and Courier: the first path that holds is the only one taken
  { ref: 'BC-2010', channel: 'Market stall', items: 30, delivery: 'Collected' },
  { ref: 'BC-2011', channel: 'Wholesale', items: 4, delivery: 'Courier' },
  { ref: 'BC-2012', channel: 'Web shop', items: 24, delivery: 'Courier' },
  { ref: 'BC-2013', channel: 'Web shop', items: 3, delivery: 'Letter post' },
] as const

/** The branch of the choose-delivery run made for an order, once it has ended. */
async function wayOutOf(api: APIRequestContext, ref: string): Promise<RunStep> {
  const runFor = async (): Promise<RunRow | undefined> =>
    (await listRuns(api)).find(
      (run) =>
        run.automationName === 'choose-delivery' &&
        run.status === 'completed' &&
        run.recordLabel === ref
    )
  await expect
    .poll(async () => (await runFor()) !== undefined, { message: ref, timeout: 30_000 })
    .toBe(true)
  const step = (await runSteps(api, String((await runFor())?.id))).find((s) => s.name === 'wayOut')
  if (step === undefined) throw new Error(`the run for ${ref} has no wayOut step`)
  return step
}

/** APP-TEMPLATE-AUTOMATIONS-106 */
async function expectEachOrderTakesOneWayOut(url: string): Promise<void> {
  const lou = await apiAs(url, LOU)
  const toSort = 'BC-2014'
  try {
    // Four sales from the shop, each leaving by the first path it fits and by no other
    for (const { ref, channel, items } of WAYS_OUT) {
      const sent = await sendSale(url, {
        ref,
        email: 'way.out@example.com',
        total: 40,
        items,
        channel,
      })
      expect(sent.status, ref).toBe(200)
    }
    for (const { ref, delivery } of WAYS_OUT) {
      await expect
        .poll(async () => (await orderByRef(lou, ref))?.fields['delivery'], {
          message: ref,
          timeout: 30_000,
        })
        .toBe(delivery)
      const branch = await wayOutOf(lou, ref)
      expect((branch.output as { matched?: unknown }).matched, ref).toEqual([delivery])
    }

    // An order typed in by hand, with no item count, fits none: it waits for a person
    const typed = await lou.post('/api/tables/orders/records', {
      data: { fields: { order_ref: toSort, channel: 'Web shop', status: 'New', total: 12 } },
    })
    expect(typed.status()).toBe(201)
    await expect
      .poll(async () => (await orderByRef(lou, toSort))?.fields['delivery'], { timeout: 30_000 })
      .toBe('To sort')
    // And the run asks the owner to choose, by email
    const branch = await wayOutOf(lou, toSort)
    expect((branch.output as { matched?: unknown }).matched).toEqual(['To sort'])
    const steps = branch.paths?.find((path) => path.name === 'To sort')?.steps ?? []
    expect(steps.map((step) => [step.name, step.status])).toEqual([
      ['markToSort', 'completed'],
      ['askSomeoneToSort', 'completed'],
    ])
  } finally {
    for (const ref of [...WAYS_OUT.map((order) => order.ref), toSort]) {
      const order = await orderByRef(lou, ref)
      if (order !== undefined) await lou.delete(`/api/tables/orders/records/${order.id}`)
    }
    const buyer = (await listRecords(lou, 'buyers')).find(
      (row) => row.fields['email'] === 'way.out@example.com'
    )
    if (buyer !== undefined) await lou.delete(`/api/tables/buyers/records/${buyer.id}`)
    await lou.dispose()
  }
}

/** APP-TEMPLATE-AUTOMATIONS-107 */
async function expectMakeScenariosLand(page: Page): Promise<void> {
  const ws = await scaffoldWithoutDemo()
  const vendor = await startImportVendorServer()
  try {
    const env = { ...serverEnv(ws.dataDir), ...vendor.env, MAKE_TOKEN: 'make-spec-token' }
    const sovriumImport = (...args: readonly string[]): ReturnType<typeof captureCliCommand> =>
      captureCliCommand('import', [...args], { cwd: ws.dir, env, timeout: 90_000 })

    // One scenario exported with Export blueprint: the dry run lists it disabled, its trigger a TODO
    const blueprint = join(ws.dir, 'blueprint.json')
    await copyFile(join(process.cwd(), BLUEPRINT_SAMPLE), blueprint)
    const fromFile = await sovriumImport(blueprint, '--config', ws.configPath)
    expect(fromFile.exitCode, fromFile.stderr).toBe(0)
    expect(fromFile.stdout).toContain('Automations (1, every one disabled)')
    expect(fromFile.stdout).toContain('sovrium-fixture-lead-routing')
    expect(fromFile.stdout).toContain('The trigger does not map')
    expect(fromFile.stdout).toContain('Nothing written (dry run)')

    // The whole team, fetched from the Make API into a snapshot
    const fetched = await sovriumImport('fetch', MAKE_TEAM)
    expect(fetched.exitCode, `${fetched.stderr}\n${fetched.stdout}`).toBe(0)
    const snapshots = readdirSync(join(ws.dir, '.sovrium-imports')).filter((name) =>
      name.startsWith('make-')
    )
    expect(snapshots, 'one make snapshot').toHaveLength(1)
    const snapshot = join(ws.dir, '.sovrium-imports', snapshots[0] ?? '')

    // Its dry run lists the three scenarios, every one disabled
    const dryRun = await sovriumImport(snapshot, '--config', ws.configPath)
    expect(dryRun.exitCode, dryRun.stderr).toBe(0)
    expect(dryRun.stdout).toContain('Automations (3, every one disabled)')
    for (const name of FETCHED_SCENARIOS) expect(dryRun.stdout, name).toContain(name)
    expect(dryRun.stdout).toContain('Nothing written (dry run)')

    // Written and applied, the config still validates
    const imported = await sovriumImport(snapshot, '--config', ws.configPath, '--write', '--apply')
    expect(imported.exitCode, `${imported.stderr}\n${imported.stdout}`).toBe(0)
    const validated = await captureCliCommand('validate', [ws.configPath], { timeout: 60_000 })
    expect(validated.exitCode, validated.stderr).toBe(0)

    const server = await startCliWithConfigFile(ws.configPath, {
      port: 0,
      dataDir: ws.dataDir,
      env: serverEnv(ws.dataDir),
    })
    try {
      const lou = await apiAs(server.url, LOU)
      try {
        // The three scenarios sit beside the template's own workflows, switched off
        const states = Object.fromEntries((await listWorkflows(lou)).map((w) => [w.name, w.state]))
        expect(states).toEqual({
          ...TEMPLATE_WORKFLOW_STATES,
          ...Object.fromEntries(FETCHED_SCENARIOS.map((name) => [name, 'disabled'])),
        })

        // And the shop's next sale still becomes an order
        const sale = await sendSale(server.url, {
          ref: 'BC-0003',
          email: 'after.import@example.com',
          total: 20,
          items: 1,
          channel: 'Web shop',
        })
        expect(((await sale.json()) as { status: string }).status).toBe('completed')
        expect(await orderByRef(lou, 'BC-0003')).toBeDefined()
      } finally {
        await lou.dispose()
      }

      // The Workflows page reads each imported scenario Off
      await signIn(page, server.url, LOU)
      await page.goto(`${server.url}/workflows`)
      const table = page.locator('[aria-label="Workflows"]').first()
      for (const name of FETCHED_SCENARIOS) {
        await expect(
          table.locator('tr').filter({ hasText: new RegExp(`${escapeRegExp(name)}(?!-)`) }),
          name
        ).toContainText('Off')
      }
    } finally {
      await server.cleanup()
    }
  } finally {
    await vendor.close()
    await ws.cleanup()
  }
}

/** APP-TEMPLATE-AUTOMATIONS-119 */
async function expectN8nWorkflowsLand(page: Page): Promise<void> {
  const ws = await scaffoldWithoutDemo()
  const vendor = await startImportVendorServer()
  try {
    const env = { ...serverEnv(ws.dataDir), ...vendor.env, N8N_API_KEY: 'n8n-spec-api-key' }
    const sovriumImport = (...args: readonly string[]): ReturnType<typeof captureCliCommand> =>
      captureCliCommand('import', [...args], { cwd: ws.dir, env, timeout: 90_000 })

    // An export file (n8n export:workflow --all): the dry run lists its two workflows, disabled
    const exported = join(ws.dir, 'workflows.json')
    await copyFile(join(process.cwd(), N8N_EXPORT_SAMPLE), exported)
    const fromFile = await sovriumImport(exported, '--config', ws.configPath)
    expect(fromFile.exitCode, fromFile.stderr).toBe(0)
    expect(fromFile.stdout).toContain('Automations (2, every one disabled)')
    for (const name of EXPORTED_WORKFLOWS) expect(fromFile.stdout, name).toContain(name)
    expect(fromFile.stdout).toContain('Nothing written (dry run)')

    // The whole instance, fetched from the n8n API into a snapshot
    const fetched = await sovriumImport('fetch', N8N_INSTANCE)
    expect(fetched.exitCode, `${fetched.stderr}\n${fetched.stdout}`).toBe(0)
    const snapshots = readdirSync(join(ws.dir, '.sovrium-imports')).filter((name) =>
      name.startsWith('n8n-')
    )
    expect(snapshots, 'one n8n snapshot').toHaveLength(1)
    const snapshot = join(ws.dir, '.sovrium-imports', snapshots[0] ?? '')

    // Its dry run lists the four workflows, every one disabled, code steps kept as stubs
    const dryRun = await sovriumImport(snapshot, '--config', ws.configPath)
    expect(dryRun.exitCode, dryRun.stderr).toBe(0)
    expect(dryRun.stdout).toContain('Automations (4, every one disabled)')
    for (const name of FETCHED_WORKFLOWS) expect(dryRun.stdout, name).toContain(name)
    expect(dryRun.stdout).toContain('A code step is kept as a stub')
    expect(dryRun.stdout).toContain('Nothing written (dry run)')

    // Both written and applied, the config still validates
    for (const source of [snapshot, exported]) {
      const imported = await sovriumImport(source, '--config', ws.configPath, '--write', '--apply')
      expect(imported.exitCode, `${imported.stderr}\n${imported.stdout}`).toBe(0)
    }
    const validated = await captureCliCommand('validate', [ws.configPath], { timeout: 60_000 })
    expect(validated.exitCode, validated.stderr).toBe(0)

    const server = await startCliWithConfigFile(ws.configPath, {
      port: 0,
      dataDir: ws.dataDir,
      env: serverEnv(ws.dataDir),
    })
    try {
      const lou = await apiAs(server.url, LOU)
      try {
        // The six workflows sit beside the template's own, switched off
        const workflows = await listWorkflows(lou)
        expect(Object.fromEntries(workflows.map((w) => [w.name, w.state]))).toEqual({
          ...TEMPLATE_WORKFLOW_STATES,
          ...Object.fromEntries(
            [...FETCHED_WORKFLOWS, ...EXPORTED_WORKFLOWS].map((name) => [name, 'disabled'])
          ),
        })
        // The chat step the export carried no channel for names it under To set
        const triage = workflows.find((w) => w.name === 'new-lead-triage')
        expect(triage?.placeholders?.map((p) => p.name)).toContain('channel')

        // And the shop's next sale still becomes an order
        const sale = await sendSale(server.url, {
          ref: 'BC-0004',
          email: 'after.import@example.com',
          total: 20,
          items: 1,
          channel: 'Web shop',
        })
        expect(((await sale.json()) as { status: string }).status).toBe('completed')
        expect(await orderByRef(lou, 'BC-0004')).toBeDefined()
      } finally {
        await lou.dispose()
      }

      // The Workflows page reads each fetched workflow Off
      await signIn(page, server.url, LOU)
      await page.goto(`${server.url}/workflows`)
      const table = page.locator('[aria-label="Workflows"]').first()
      for (const name of FETCHED_WORKFLOWS) {
        await expect(
          table.locator('tr').filter({ hasText: new RegExp(`${escapeRegExp(name)}(?!-)`) }),
          name
        ).toContainText('Off')
      }
    } finally {
      await server.cleanup()
    }
  } finally {
    await vendor.close()
    await ws.cleanup()
  }
}

test.describe('US-TEMPLATE-AUTOMATIONS-001: The Birch & Co workflows demo', () => {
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
    'APP-TEMPLATE-AUTOMATIONS-001: validates, boots, names Birch & Co on sign-in, and sends an anonymous visitor of every team page to sign in',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the template as scaffolded, booted on its seed
      // WHEN: it is validated, and its pages and APIs are requested without a session
      // THEN: it validates, the sign-in page names the app, every team page redirects to
      // sign-in, and neither the records API nor the run history lists anything
      await expectValidatesAndGuardsItsPages(page, url())
    }
  )

  test(
    'APP-TEMPLATE-AUTOMATIONS-002: both seeded accounts sign in and land on the Overview; only the admin sidebar leads to Workflows, Run history and Exports',
    { tag: ['@spec', '@domain:templates'] },
    async ({ browser }) => {
      for (const email of [LOU, ARI]) {
        const context = await browser.newContext()
        const page = await context.newPage()
        try {
          // GIVEN: the sign-in page
          // WHEN: a seeded account signs in with the seed password
          // THEN: it lands on the Overview; the admin's sidebar also lists the workflow pages
          await expectSignsInToTheOverview(page, url(), email)
        } finally {
          await context.close()
        }
      }
    }
  )

  test(
    'APP-TEMPLATE-AUTOMATIONS-003: the Overview counts the seeded week: 6 orders, €711.50, 4 to pack, 1 open failure, with the orders to pack and the open failure listed',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: Lou, signed in
      await signIn(page, url(), LOU)
      // WHEN: she opens the Overview
      // THEN: four figures, the four New orders, and only the failure still open
      await expectOverviewFigures(page, url())
    }
  )

  test(
    'APP-TEMPLATE-AUTOMATIONS-004: the order webhook refuses a sale without its token, turns a sale into an order routed by channel, skips a test order, and keeps each run in the run history',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the capture-order webhook, guarded by ORDERS_WEBHOOK_TOKEN
      // WHEN: the shop POSTs a sale without the token, a large market-stall sale, a small
      // web-shop sale and a test sale
      // THEN: the first answers 401 and writes nothing; the market-stall order is Packed, the
      // web-shop order New; the test run is skipped with no order; both runs are listed,
      // and Run history reads them as Succeeded and Stopped by a condition
      await expectWebhookCapturesAndRoutes(page, url())
    }
  )

  test(
    'APP-TEMPLATE-AUTOMATIONS-005: the admin runs the morning digest by hand and a digest row keeps the count and the sum of the last day of orders; a member cannot run it',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: the five seeded digests, Lou the admin and Ari a member
      // WHEN: Ari, then Lou, triggers morning-digest by hand
      // THEN: Ari's request answers 404; Lou's run completes and a sixth digest holds
      // the number and the revenue of the orders received since a day ago
      await expectDigestOnDemand(url())
    }
  )

  test(
    'APP-TEMPLATE-AUTOMATIONS-006: a member gets 404 on the workflow pages, the exports and their APIs; the admin reads twenty-three workflows, notify-warehouse and orders-to-chat Off until they are set up',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: Ari, a member, and Lou, the admin
      // WHEN: each asks for /workflows, /runs, /exports and the APIs behind them
      // THEN: every request of Ari's answers 404 while /orders answers; Lou reads twenty-one
      // workflows On, notify-warehouse and orders-to-chat Off
      await expectWorkflowsAreAdminOnly(page, url())
    }
  )

  test(
    'APP-TEMPLATE-AUTOMATIONS-106: each new order takes exactly one way out: collected from the market stall, by courier when it is wholesale or over 20 items, by letter post otherwise, and one that says no item count waits To sort, the owner asked by email',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: choose-delivery, whose four paths are tried in order
      // WHEN: the shop sends a market-stall sale of 30 items, a wholesale sale, a web-shop sale of
      // 24 items and one of 3, and Lou types in an order with no item count
      // THEN: they leave Collected, by Courier, by Courier, by Letter post and To sort, each run
      // taking one path, and the last one asks the owner by email
      await expectEachOrderTakesOneWayOut(url())
    }
  )
})

test.describe('US-TEMPLATE-AUTOMATIONS-001: starting empty, and bringing your own workflows', () => {
  test(
    'APP-TEMPLATE-AUTOMATIONS-007: the --no-demo scaffold validates, refuses to start without its webhook token, boots with it, says each page is empty and where orders come from, and keeps its twenty-three workflows',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      test.setTimeout(180_000)
      // GIVEN: the template scaffolded with sovrium init --template automations --no-demo
      // WHEN: it is validated, started without then with ORDERS_WEBHOOK_TOKEN, and the admin
      // opens the Overview and Orders
      // THEN: no seed was scaffolded, it validates, the first start fails naming the variable,
      // the overview reads zero with its empty messages, Orders is empty, the twenty-three workflows
      // are listed and the webhook writes the first order
      await expectEmptyScaffoldGuides(page)
    }
  )

  test(
    'APP-TEMPLATE-AUTOMATIONS-008: a Zapier export imported into the empty scaffold lands as three disabled workflows with what they still need, a Zapier Tables CSV as a table, and the template webhook still runs',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      test.setTimeout(240_000)
      // GIVEN: the --no-demo scaffold, the pinned synthetic Zapfile.json and table CSV
      // WHEN: sovrium import ./Zapfile.json (dry run), then --write --apply, the CSV likewise,
      // then start
      // THEN: the dry run lists three disabled automations, four variables and five TODOs;
      // the started app lists them disabled, route-new-leads naming its placeholders; the
      // customers table holds three records; capture-order still completes
      await expectZapsLand()
    }
  )

  test(
    'APP-TEMPLATE-AUTOMATIONS-107: a Make blueprint and a Make team fetched from its API, imported into the empty scaffold, land as disabled workflows beside the template own, and the template webhook still runs',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      test.setTimeout(240_000)
      // GIVEN: the --no-demo scaffold, the pinned Make blueprint and the fake vendor server
      // WHEN: sovrium import ./blueprint.json (dry run), then sovrium import fetch
      // make:eu1/123456, the snapshot's dry run, then --write --apply, then start
      // THEN: the first dry run lists one disabled workflow whose trigger is a TODO, the second
      // three; the config validates; Workflows reads the three Off beside the template's own; the
      // shop's next sale becomes an order
      await expectMakeScenariosLand(page)
    }
  )

  test(
    'APP-TEMPLATE-AUTOMATIONS-119: an n8n export file and an n8n instance fetched from its API, imported into the empty scaffold, land as disabled workflows beside the template own, and the template webhook still runs',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      test.setTimeout(240_000)
      // GIVEN: the --no-demo scaffold, the sample n8n export and the fake vendor server
      // WHEN: sovrium import ./workflows.json (dry run), then sovrium import fetch
      // n8n:studio.example.com, the snapshot's dry run, then both with --write --apply, then start
      // THEN: the dry runs list two then four disabled workflows, code steps kept as stubs; the
      // config validates; the six are Off beside the template's own, one naming the channel it
      // still needs; the shop's next sale becomes an order
      await expectN8nWorkflowsLand(page)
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
    'APP-TEMPLATE-AUTOMATIONS-REGRESSION: the Birch & Co storyline runs end to end, then starts empty and imports workflows from Zapier, from Make and from n8n',
    { tag: ['@regression', '@domain:templates'] },
    async ({ page }) => {
      test.setTimeout(600_000)

      await test.step('APP-TEMPLATE-AUTOMATIONS-001: validates and guards its pages', async () => {
        await expectValidatesAndGuardsItsPages(page, url())
      })

      await test.step('APP-TEMPLATE-AUTOMATIONS-002: Lou signs in to the Overview', async () => {
        await expectSignsInToTheOverview(page, url(), LOU)
      })

      await test.step('APP-TEMPLATE-AUTOMATIONS-003: the Overview figures', async () => {
        await expectOverviewFigures(page, url())
      })

      await test.step('APP-TEMPLATE-AUTOMATIONS-004: the order webhook captures and routes', async () => {
        await expectWebhookCapturesAndRoutes(page, url())
      })

      await test.step('APP-TEMPLATE-AUTOMATIONS-005: the morning digest on demand', async () => {
        await expectDigestOnDemand(url())
      })

      await test.step('APP-TEMPLATE-AUTOMATIONS-006: the workflow pages are admin only', async () => {
        await expectWorkflowsAreAdminOnly(page, url())
      })

      await test.step('APP-TEMPLATE-AUTOMATIONS-106: each new order takes one way out', async () => {
        await expectEachOrderTakesOneWayOut(url())
      })

      // Reboot: the empty scaffold, its own server
      await test.step('APP-TEMPLATE-AUTOMATIONS-007: the --no-demo scaffold starts empty, with guidance', async () => {
        await expectEmptyScaffoldGuides(page)
      })

      // Reboot: the empty scaffold again, with a Zapier export imported into it
      await test.step('APP-TEMPLATE-AUTOMATIONS-008: a Zapier export lands', async () => {
        await expectZapsLand()
      })

      // Reboot: the empty scaffold once more, with a Make team imported into it
      await test.step('APP-TEMPLATE-AUTOMATIONS-107: a Make blueprint and a Make team land', async () => {
        await expectMakeScenariosLand(page)
      })

      // Reboot: the empty scaffold a last time, with an n8n export and instance imported into it
      await test.step('APP-TEMPLATE-AUTOMATIONS-119: an n8n export and an n8n instance land', async () => {
        await expectN8nWorkflowsLand(page)
      })
    }
  )
})
