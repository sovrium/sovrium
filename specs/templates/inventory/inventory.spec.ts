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
 * E2E Tests for the inventory template (the Copperleaf Tea Co. demo)
 *
 * Source: docs/user-stories/template-apps/inventory/stories.md
 *
 * These specs boot the template's own `app.yaml`, seed it from its own `seed/`
 * with `--today` set to the day the spec runs (the dashboard's "this week"
 * figure is read against the server's clock), and sign in with the accounts
 * that seed creates. They assert the template's CONFIGURATION — its pages,
 * saved views, seed, roles and form — never a platform primitive on its own.
 *
 * Two criteria scaffold the template instead of booting it in place: the empty
 * scaffold (`--no-demo`) and the import proof, which fetches a database from
 * the fake vendor server into that empty scaffold. No spec calls Baserow.
 */

const CONFIG_PATH = templateConfig('inventory')

const isoDay = (date: Date): string =>
  [date.getFullYear(), date.getMonth() + 1, date.getDate()]
    .map((part) => String(part).padStart(2, '0'))
    .join('-')

/** The seed's "today", and the day of the latest seeded movement (three days before). */
const SEED_DAY = isoDay(new Date())
const LATEST_MOVEMENT_CLOCK = new Date(Date.now() - 3 * 24 * 60 * 60 * 1000)

const SEED_PASSWORD = 'Copperleaf-Demo-Password-2026'
const SAM = 'sam.whitlow@copperleaf.example'
const LENA = 'lena.marsh@copperleaf.example'

/** The three products the seed leaves under their reorder level. */
const BELOW_REORDER = [
  'Peppermint leaf 100 g',
  'Sencha 100 g',
  'Assam breakfast tea 250 g',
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
  AUTH_SECRET: 'inventory-template-spec-auth-secret-0123',
  AUTH_ADMIN_EMAIL: SAM,
  AUTH_ADMIN_PASSWORD: SEED_PASSWORD,
  AUTH_ADMIN_NAME: 'Sam Whitlow',
  SOVRIUM_SEED_PASSWORD: SEED_PASSWORD,
})

/** Seed a private copy of the template's database, then boot the template on it. */
async function bootSeededTemplate(): Promise<BootedApp> {
  const dataDir = await mkdtemp(join(tmpdir(), 'sovrium-template-inventory-'))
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
  [field, value]: readonly [string, unknown]
): Promise<RecordRow> {
  const row = (await listRecords(api, table)).find((r) => r.fields[field] === value)
  if (row === undefined) throw new Error(`no ${table} record with ${field} = ${String(value)}`)
  return row
}

/** The record drawer: the sheet a row, a card or an event opens. */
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

/** Scaffold the template into a fresh directory with `--no-demo`. */
async function scaffoldWithoutDemo(): Promise<{
  readonly dir: string
  readonly configPath: string
  readonly dataDir: string
  readonly cleanup: () => Promise<void>
}> {
  const parent = await mkdtemp(join(tmpdir(), 'sovrium-inventory-no-demo-'))
  const dir = join(parent, 'app')
  const result = await captureCliCommand('init', ['--template', 'inventory', '--no-demo', dir], {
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

/** APP-TEMPLATE-INVENTORY-001 */
async function expectValidatesAndGuardsItsPages(page: Page, url: string): Promise<void> {
  const validated = await captureCliCommand('validate', [CONFIG_PATH], { timeout: 60_000 })
  expect(validated.exitCode, validated.stderr).toBe(0)

  await page.goto(`${url}/sign-in`)
  await expect(page.getByText('Copperleaf Tea Co.').first()).toBeVisible()

  for (const path of [
    '/',
    '/products',
    '/products/board',
    '/movements',
    '/movements/calendar',
    '/suppliers',
  ]) {
    const response = await fetch(`${url}${path}`, { redirect: 'manual' })
    expect(response.status, path).toBeGreaterThanOrEqual(300)
    expect(response.status, path).toBeLessThan(400)
    expect(response.headers.get('location') ?? '', path).toContain('/sign-in')
  }

  // The delivery form is for the team only: its redirectTo sends a stranger to sign
  // in, with the form as the way back
  const form = await fetch(`${url}/forms/record-delivery`, { redirect: 'manual' })
  expect(form.status).toBe(302)
  expect(form.headers.get('location')).toBe('/sign-in?redirect=%2Fforms%2Frecord-delivery')
  expect(await form.text()).not.toContain('Record delivery')

  const api = await fetch(`${url}/api/tables/products/records`)
  expect(api.status).not.toBe(200)
  expect(await api.text()).not.toContain('Assam')
}

/** APP-TEMPLATE-INVENTORY-002 */
async function expectSignsInToTheDashboard(page: Page, url: string, email: string): Promise<void> {
  await page.goto(`${url}/sign-in`)
  await waitForIslandReady(page, '[data-island="auth-form"]')
  await page.getByLabel(/email/i).fill(email)
  await page.getByLabel(/password/i).fill(SEED_PASSWORD)
  // The password form's own button, beside the other ways to sign in
  await page.getByRole('button', { name: 'Sign In', exact: true }).click()
  await expect(page).toHaveURL(`${url}/`)
  await expect(page.getByRole('heading', { level: 1, name: 'Dashboard' })).toBeVisible()

  const nav = page.getByRole('navigation').first()
  for (const label of [
    'All products',
    'By category',
    'Product gallery',
    'All movements',
    'Movement calendar',
    'Record a delivery',
    'All warehouses',
  ]) {
    await expect(nav.getByRole('link', { name: new RegExp(`^${label}`) })).toBeVisible()
  }
  // The suppliers page opens for an admin only, so a member's sidebar leaves it out
  const suppliers = nav.getByRole('link', { name: /^All suppliers/ })
  if (email === SAM) await expect(suppliers).toBeVisible()
  else await expect(suppliers).toHaveCount(0)
}

/** APP-TEMPLATE-INVENTORY-003 */
async function expectDashboardFigures(page: Page, url: string): Promise<void> {
  await page.goto(`${url}/`)
  await expect(page.getByRole('heading', { level: 1, name: 'Dashboard' })).toBeVisible()

  await expect(page.locator('[data-component-type="kpi"]')).toHaveCount(4)
  await expect(kpiCard(page, 'Stock value')).toContainText(/2,062\.40/)
  await expect(kpiCard(page, 'Below reorder level')).toContainText('3')
  await expect(kpiCard(page, 'Movements this week')).toContainText('2')
  await expect(kpiCard(page, 'Units in stock')).toContainText('205')

  // What to reorder: the three products under their level, and only those
  const reorder = page.getByRole('region', { name: 'Below reorder level' })
  for (const name of BELOW_REORDER) await expect(reorder).toContainText(name)
  await expect(reorder).not.toContainText('Earl Grey')

  // The latest movement leads the ledger extract
  await expect(page.getByRole('region', { name: 'Latest movements' })).toContainText(
    'Stainless steel infuser'
  )
}

/** APP-TEMPLATE-INVENTORY-004 */
async function expectSavedViewsAnswerQuestions(page: Page, url: string): Promise<void> {
  await page.goto(`${url}/products`)
  await expect(page.getByRole('heading', { level: 1, name: 'Products' })).toBeVisible()
  const grid = dataTable(page)

  // All products: the six, with the totals under the columns
  await expect(recordRows(grid)).toHaveCount(6)
  await expect(grid.locator('tfoot')).toContainText('Products: 6')

  // Below reorder level: the three, and only those
  await pickView(page, 'Below reorder level')
  await expect(recordRows(grid)).toHaveCount(3)
  for (const name of BELOW_REORDER) await expect(grid).toContainText(name)

  // Grouped by category: a group per category, with its count
  await pickView(page, 'Grouped by category')
  await expect(grid).toContainText('Black tea (2)')
  await expect(grid).toContainText('Accessories (1)')

  // The ledger's own questions: deliveries only, grouped by warehouse
  await page.goto(`${url}/movements`)
  await expect(page.getByRole('heading', { level: 1, name: 'Stock movements' })).toBeVisible()
  const ledger = dataTable(page)
  await expect(recordRows(ledger)).toHaveCount(12)
  await pickView(page, 'Deliveries only')
  await expect(recordRows(ledger)).toHaveCount(6)
  await expect(ledger).not.toContainText('Dispatched')
  await pickView(page, 'Grouped by warehouse')
  await expect(ledger).toContainText('Leeds')
  await expect(ledger).toContainText('Bristol')
}

/** APP-TEMPLATE-INVENTORY-005 */
async function expectToolbarSearchesAndFilters(page: Page, url: string): Promise<void> {
  await page.goto(`${url}/products`)
  const grid = dataTable(page)
  await expect(recordRows(grid)).toHaveCount(6)

  const toolbar = page.getByRole('group', { name: 'Product controls' })
  await expect(toolbar.getByRole('combobox', { name: 'Category' })).toBeVisible()
  for (const label of ['Export CSV', 'Import CSV', 'New product']) {
    await expect(toolbar.getByRole('button', { name: label })).toBeVisible()
  }

  // Search narrows the grid to the matching product
  await toolbar.getByRole('searchbox', { name: 'Search products' }).fill('Sencha')
  await expect(recordRows(grid)).toHaveCount(1)
  await expect(grid).toContainText('TEA-SEN-100')

  // A search nothing matches says so
  await toolbar.getByRole('searchbox', { name: 'Search products' }).fill('zz-no-such-tea')
  await expect(page.getByText('No products match these filters.').first()).toBeVisible()
}

/** APP-TEMPLATE-INVENTORY-006 */
async function expectRowOpensWide(page: Page, url: string): Promise<void> {
  await page.goto(`${url}/products`)
  await dataTable(page)
    .locator('tbody tr td[data-field="sku"]')
    .filter({ hasText: 'TEA-ASM-250' })
    .first()
    .click()

  // The sheet is titled by the product's name and holds every field, its SKU and supplier included
  await expect(page).toHaveURL(/[?&]record=/)
  const drawer = openedDrawer(page)
  await expect(
    drawer.getByRole('heading', { level: 2, name: 'Assam breakfast tea 250 g' })
  ).toBeVisible()
  await expect(drawer.getByRole('textbox', { name: 'SKU' })).toHaveValue('TEA-ASM-250')
  await expectDrawerToShow(drawer, 'Hillside Estates')
  for (const label of ['Reorder level', 'Supplier', 'Unit price']) {
    await expect(drawer.getByText(label, { exact: true }).first()).toBeVisible()
  }
}

/** APP-TEMPLATE-INVENTORY-007 */
async function expectBoardGalleryAndCalendar(page: Page, url: string): Promise<void> {
  // The board: a column per category, a card naming its stock state
  await page.goto(`${url}/products/board`)
  await expect(page.getByRole('heading', { level: 1, name: 'Products by category' })).toBeVisible()
  const board = page.locator('[data-component-type="kanban"]')
  await expect(board.locator('[data-column="Black tea"] [data-card]')).toHaveCount(2)
  await expect(board.locator('[data-column="Accessories"] [data-card]')).toHaveCount(1)
  await expect(
    board.locator('[data-card]').filter({ hasText: 'Assam breakfast tea 250 g' })
  ).toContainText('22 on hand · Reorder')

  // The gallery: a card per product, a card opening its record
  await page.goto(`${url}/products/gallery`)
  await expect(page.getByRole('heading', { level: 1, name: 'Product gallery' })).toBeVisible()
  const gallery = page.locator('[data-component-type="gallery"]')
  await expect(gallery.locator('[data-role="gallery-card"]')).toHaveCount(6)
  await gallery.locator('[data-role="gallery-card"]').filter({ hasText: 'Sencha 100 g' }).click()
  await expectDrawerToShow(openedDrawer(page), 'TEA-SEN-100')

  // The calendar: the movements on their date, named by product, an event opening its
  // record; the infuser's last event is the latest movement of all, a dispatch
  await page.clock.setFixedTime(LATEST_MOVEMENT_CLOCK)
  await page.goto(`${url}/movements/calendar`)
  await expect(page.getByRole('heading', { level: 1, name: 'Movement calendar' })).toBeVisible()
  const calendar = page.locator('[data-component-type="event-calendar"]')
  const infuser = calendar.getByText('Stainless steel infuser')
  await expect(infuser.last()).toBeVisible()
  await infuser.last().click()
  await expect(page).toHaveURL(/[?&]record=/)
  await expectDrawerToShow(openedDrawer(page), 'Dispatched')
}

/** Pick `option` in the form's select labelled `label` (a listbox opened from its trigger). */
async function choose(page: Page, label: RegExp, option: string): Promise<void> {
  const trigger = page.getByLabel(label)
  await expect(trigger).toBeEnabled({ timeout: 15_000 })
  await trigger.click()
  await page.getByRole('option', { name: option, exact: true }).click()
  await expect(trigger).toContainText(option)
}

/** APP-TEMPLATE-INVENTORY-008 */
async function expectDeliveryFormMovesStock(page: Page, url: string): Promise<void> {
  // Lena, a member, signed in at the loading bay
  await signIn(page, url, LENA)
  await page.goto(`${url}/forms/record-delivery`)
  await expect(page.getByText('Record a delivery').first()).toBeVisible()
  await choose(page, /^Product/, 'Assam breakfast tea 250 g')
  await choose(page, /^Kind/, 'Received')
  await page.getByLabel(/^Quantity/).fill('48')
  await choose(page, /^Warehouse/, 'Leeds')
  await page.getByLabel(/^Date/).fill(SEED_DAY)
  await page.getByLabel(/^Note/).fill('Hillside delivery note 4471')
  await page.getByRole('button', { name: 'Record delivery', exact: true }).click()

  const sam = await apiAs(url, SAM)
  try {
    // Back on the ledger, the delivery is the first row
    await expect(page).toHaveURL(`${url}/movements`)
    const firstRow = recordRows(dataTable(page)).first()
    await expect(firstRow).toContainText('Assam breakfast tea 250 g')
    await expect(firstRow).toContainText('48')

    // And the Assam tea has left the Below reorder level view
    await page.goto(`${url}/products`)
    await pickView(page, 'Below reorder level')
    await expect(recordRows(dataTable(page))).toHaveCount(2)
    await expect(dataTable(page)).not.toContainText('Assam breakfast tea 250 g')
  } finally {
    // Take the delivery back off the ledger, so the other criteria read the seed
    const delivery = await recordBy(sam, 'movements', ['note', 'Hillside delivery note 4471'])
    await sam.delete(`/api/tables/movements/records/${delivery.id}`)
    await sam.dispose()
  }
}

/** APP-TEMPLATE-INVENTORY-009 */
async function expectMemberRole(url: string): Promise<void> {
  const lena = await apiAs(url, LENA)
  try {
    // A member edits a product…
    const sencha = await recordBy(lena, 'products', ['sku', 'TEA-SEN-100'])
    const edited = await lena.patch(`/api/tables/products/records/${sencha.id}`, {
      data: { fields: { reorder_level: 30 } },
    })
    expect(edited.status()).toBe(200)
    await lena.patch(`/api/tables/products/records/${sencha.id}`, {
      data: { fields: { reorder_level: 25 } },
    })

    // …but adding a product, editing a supplier or deleting a movement answers 404
    const created = await lena.post('/api/tables/products/records', {
      data: {
        fields: { sku: 'TEA-OOL-100', name: 'Oolong 100 g', category: 'Green tea', unit_price: 12 },
      },
    })
    expect(created.status()).toBe(404)
    expect(
      (await listRecords(lena, 'products')).some((r) => r.fields['sku'] === 'TEA-OOL-100')
    ).toBe(false)

    const supplier = await recordBy(lena, 'suppliers', ['name', 'Hillside Estates'])
    const renamed = await lena.patch(`/api/tables/suppliers/records/${supplier.id}`, {
      data: { fields: { name: 'Hillside Estates Ltd' } },
    })
    expect(renamed.status()).toBe(404)

    const movement = (await listRecords(lena, 'movements'))[0]
    if (movement === undefined) throw new Error('the ledger is empty')
    const deleted = await lena.delete(`/api/tables/movements/records/${movement.id}`)
    expect(deleted.status()).toBe(404)
    expect((await listRecords(lena, 'movements')).some((r) => r.id === movement.id)).toBe(true)
  } finally {
    await lena.dispose()
  }
}

/** APP-TEMPLATE-INVENTORY-010 */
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
      await signIn(page, server.url, SAM)

      const empty = [
        ['/products', 'No products yet.', 'sovrium import'],
        ['/movements', 'No stock movements yet.', 'Record the first delivery'],
        ['/suppliers', 'No suppliers yet.', 'New supplier'],
        ['/warehouses', 'No warehouses yet.', 'New warehouse'],
      ] as const
      for (const [path, fact, guidance] of empty) {
        await page.goto(`${server.url}${path}`)
        await expect(page.getByText(fact).first(), path).toBeVisible()
        await expect(page.getByText(guidance, { exact: false }).first(), path).toBeVisible()
        await expect(recordRows(dataTable(page))).toHaveCount(0)
      }

      // The dashboard reads zero and says what fills each list
      await page.goto(`${server.url}/`)
      await expect(kpiCard(page, 'Units in stock')).toContainText('0')
      await expect(page.getByText(/^Nothing to reorder\./).first()).toBeVisible()
      await expect(page.getByText(/^No movements yet\./).first()).toBeVisible()
    } finally {
      await server.cleanup()
    }
  } finally {
    await ws.cleanup()
  }
}

/** APP-TEMPLATE-INVENTORY-011 */
async function expectBaserowDatabaseLands(page: Page): Promise<void> {
  const vendor = await startImportVendorServer()
  const ws = await scaffoldWithoutDemo()
  try {
    const snapshot = join(ws.dir, '.sovrium-imports', 'baserow')
    const fetched = await captureCliCommand(
      'import',
      ['fetch', 'baserow:https://api.baserow.io#598437', '--out', snapshot],
      { cwd: ws.dir, env: { ...vendor.env, BASEROW_TOKEN: 'x' }, timeout: 90_000 }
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
      await signIn(page, server.url, SAM)

      // Each imported table has its page, listing the fetched rows
      for (const path of ['/contacts', '/companies']) {
        await page.goto(`${server.url}${path}`)
        for (const name of ['Ada', 'Bob', 'Carol']) {
          await expect(page.getByText(name, { exact: true }).first(), path).toBeVisible()
        }
      }

      // A row opens its record in the drawer
      await page.getByText('Ada', { exact: true }).first().click()
      await expectDrawerToShow(openedDrawer(page), 'ada@example.com')

      // And the template's own pages are still there beside them
      await page.goto(`${server.url}/products`)
      await expect(page.getByRole('heading', { level: 1, name: 'Products' })).toBeVisible()
    } finally {
      await server.cleanup()
    }
  } finally {
    await ws.cleanup()
    await vendor.close()
  }
}

test.describe('US-TEMPLATE-INVENTORY-001: The Copperleaf Tea Co. stock demo', () => {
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
    'APP-TEMPLATE-INVENTORY-001: validates, boots, names Copperleaf Tea Co. on sign-in, and sends anonymous visitors to sign in',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the template as scaffolded, booted on its seed
      // WHEN: it is validated, and its pages and records are requested without a session
      // THEN: it validates, the sign-in page names the app, every page and the delivery
      // form redirect to sign-in, and the records API lists nothing
      await expectValidatesAndGuardsItsPages(page, url())
    }
  )

  test(
    'APP-TEMPLATE-INVENTORY-002: both seeded accounts sign in and land on the Dashboard, whose sidebar offers each way of looking at the tables they may open',
    { tag: ['@spec', '@domain:templates'] },
    async ({ browser }) => {
      for (const email of [SAM, LENA]) {
        const context = await browser.newContext()
        const page = await context.newPage()
        try {
          // GIVEN: the sign-in page
          // WHEN: a seeded account signs in with the seed password
          // THEN: it lands on the Dashboard, the grids, board, gallery, calendar and form in the sidebar,
          //       the suppliers grid for the admin only
          await expectSignsInToTheDashboard(page, url(), email)
        } finally {
          await context.close()
        }
      }
    }
  )

  test(
    'APP-TEMPLATE-INVENTORY-003: the Dashboard reads the stock value, what to reorder and what moved this week from the tables',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: Sam, signed in
      await signIn(page, url(), SAM)
      // WHEN: he opens the Dashboard
      // THEN: £2,062.40 of stock, 3 below reorder level, 2 movements this week, 205 units,
      // the three products to reorder and the latest movement
      await expectDashboardFigures(page, url())
    }
  )

  test(
    'APP-TEMPLATE-INVENTORY-004: each saved view in a grid answers one named question about the table',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: Sam, signed in
      await signIn(page, url(), SAM)
      // WHEN: he picks Below reorder level and Grouped by category on Products,
      // then Deliveries only and Grouped by warehouse on the ledger
      // THEN: 3 of 6 products, a group per category, 6 of 12 movements, a group per warehouse
      await expectSavedViewsAnswerQuestions(page, url())
    }
  )

  test(
    'APP-TEMPLATE-INVENTORY-005: the toolbar above a grid searches, filters, imports, exports and adds',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: Sam on the Products grid
      await signIn(page, url(), SAM)
      // WHEN: he searches for Sencha, then for a tea that does not exist
      // THEN: one row, then the no-match message
      await expectToolbarSearchesAndFilters(page, url())
    }
  )

  test(
    'APP-TEMPLATE-INVENTORY-006: a row opens wide in a sheet titled by the product name, every field labelled',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: Sam on the Products grid
      await signIn(page, url(), SAM)
      // WHEN: he opens the TEA-ASM-250 row
      // THEN: the sheet is titled Assam breakfast tea 250 g and shows its SKU, supplier and labelled fields
      await expectRowOpensWide(page, url())
    }
  )

  test(
    'APP-TEMPLATE-INVENTORY-007: the products by category, the product gallery and the movement calendar each open a record',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: Sam, signed in
      await signIn(page, url(), SAM)
      // WHEN: he opens the board, the gallery and the calendar
      // THEN: a column per category with stock-state cards, six product cards,
      // movements named by product, a card or event opening its record
      await expectBoardGalleryAndCalendar(page, url())
    }
  )

  test(
    'APP-TEMPLATE-INVENTORY-008: a member records a delivery with the form, and the stock moves at once',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: Lena, a member, on /forms/record-delivery
      // WHEN: she records 48 units of the Assam tea received into Leeds
      // THEN: the ledger opens with the delivery first, and the Assam tea leaves
      // the Below reorder level view
      await expectDeliveryFormMovesStock(page, url())
    }
  )

  test(
    'APP-TEMPLATE-INVENTORY-009: a member edits a product but cannot add one, edit a supplier or delete a movement',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: Lena, a member
      // WHEN: she edits a product, then tries the admin's writes
      // THEN: the edit is accepted; the others answer 404 and change nothing
      await expectMemberRole(url())
    }
  )
})

test.describe('US-TEMPLATE-INVENTORY-001: starting empty, and bringing a Baserow database', () => {
  test(
    'APP-TEMPLATE-INVENTORY-010: the --no-demo scaffold validates, boots, and each page says it is empty and how to fill it',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      test.setTimeout(180_000)
      // GIVEN: the template scaffolded with sovrium init --template inventory --no-demo
      // WHEN: it is validated and started, and the admin opens its pages
      // THEN: no seed, it validates, each grid shows its empty message and next step,
      // and the dashboard reads zero
      await expectEmptyScaffoldGuides(page)
    }
  )

  test(
    'APP-TEMPLATE-INVENTORY-011: a Baserow database fetched and imported with --pages lands in the empty scaffold, a page per table',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      test.setTimeout(240_000)
      // GIVEN: the --no-demo scaffold, and a database served by the fake vendor
      // WHEN: sovrium import fetch baserow:<host>#<databaseId>, then sovrium import
      // <snapshot> --write --apply --pages, then the app is started
      // THEN: /companies and /contacts list the fetched rows, a row opens its drawer,
      // and the template's own pages are still served
      await expectBaserowDatabaseLands(page)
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
    'APP-TEMPLATE-INVENTORY-REGRESSION: the Copperleaf Tea Co. storyline runs end to end, then starts empty and imports a database',
    { tag: ['@regression', '@domain:templates'] },
    async ({ page }) => {
      test.setTimeout(600_000)

      await test.step('APP-TEMPLATE-INVENTORY-001: validates, and guards its pages', async () => {
        await expectValidatesAndGuardsItsPages(page, url())
      })

      await test.step('APP-TEMPLATE-INVENTORY-002: Sam signs in to the Dashboard', async () => {
        await expectSignsInToTheDashboard(page, url(), SAM)
      })

      await test.step('APP-TEMPLATE-INVENTORY-003: the Dashboard figures', async () => {
        await expectDashboardFigures(page, url())
      })

      await test.step('APP-TEMPLATE-INVENTORY-004: saved views answer named questions', async () => {
        await expectSavedViewsAnswerQuestions(page, url())
      })

      await test.step('APP-TEMPLATE-INVENTORY-005: the toolbar searches and filters', async () => {
        await expectToolbarSearchesAndFilters(page, url())
      })

      await test.step('APP-TEMPLATE-INVENTORY-006: a row opens wide', async () => {
        await expectRowOpensWide(page, url())
      })

      await test.step('APP-TEMPLATE-INVENTORY-007: board, gallery and calendar', async () => {
        await expectBoardGalleryAndCalendar(page, url())
      })

      await test.step('APP-TEMPLATE-INVENTORY-009: Lena, a member, keeps to her role', async () => {
        await expectMemberRole(url())
      })

      // Last on the seeded app: it writes a movement (and takes it back)
      await test.step('APP-TEMPLATE-INVENTORY-008: a delivery recorded with the form', async () => {
        await expectDeliveryFormMovesStock(page, url())
      })

      // Reboot: the empty scaffold, its own server
      await test.step('APP-TEMPLATE-INVENTORY-010: the --no-demo scaffold starts empty, with guidance', async () => {
        await expectEmptyScaffoldGuides(page)
      })

      // Reboot: the empty scaffold again, with a Baserow database imported into it
      await test.step('APP-TEMPLATE-INVENTORY-011: a Baserow database lands with --pages', async () => {
        await expectBaserowDatabaseLands(page)
      })
    }
  )
})
