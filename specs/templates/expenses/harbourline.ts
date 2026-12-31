/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { request } from '@playwright/test'
import { captureCliCommand, startCliWithConfigFile } from '@/specs/fixtures/cli'
import { expect, test } from '@/specs/fixtures/hermetic'
import { templateConfig } from '@/specs/fixtures/templates'
import { projectNotes } from '@/specs/helpers/project-notes'
import type { CliServerResult } from '@/specs/fixtures/types'
import type { APIRequestContext, APIResponse, Locator, Page } from '@playwright/test'

/**
 * The Harbourline Studio demo, shared by the specs of the Google Sheets-alternative template (one
 * spec file per area, `specs/templates/expenses/*.spec.ts` beside `expenses.spec.ts`, which keeps
 * its own copy of these helpers).
 *
 * Every spec boots the template's own `app.yaml`, seeds it from its own
 * `seed/` with `--today 2026-11-09` into a private data directory, and signs in
 * with the two seeded accounts. No view of the template filters on the
 * server's clock, so the seed day is pinned.
 */

export const CONFIG_PATH = templateConfig('expenses')

/** The seed's "today": every relative date in `seed/` is counted from it. */
export const SEED_DAY = '2026-11-09'

export const SEED_PASSWORD = 'Harbourline-Demo-Password-2026'
export const NADIA = 'nadia.okafor@harbourline.example'
export const TOM = 'tom.berger@harbourline.example'

/** The two sheets of the template, with the number of rows the seed writes. */
export const SEEDED_TABLES = [
  ['expenses', 6],
  ['budgets', 5],
] as const

export const CATEGORIES = ['Travel', 'Meals', 'Office', 'Software', 'Equipment'] as const

/**
 * A euro amount as any of the page's number formats may print it: `€1,649.80`,
 * `1 649,80 €`, `-€81` (whole euros may drop their cents), with a plain, narrow
 * or no-break space or none.
 */
export const euros = (amount: number): RegExp => {
  const negative = amount < 0
  const [whole = '0', cents = '00'] = Math.abs(amount).toFixed(2).split('.')
  const groups = whole.replace(/\B(?=(\d{3})+(?!\d))/g, ' ').split(' ')
  const fraction = cents === '00' ? '([.,]00)?' : `[.,]${cents}`
  const number = `${groups.join('[\\s,.\\u202f\\u00a0]?')}${fraction}`
  const minus = negative ? '[-\\u2212]\\s?' : ''
  return new RegExp(`(${minus}€\\s?${number}|€\\s?${minus}${number}|${minus}${number}\\s?€)`)
}

export interface BootedApp {
  readonly server: CliServerResult
  readonly url: string
  readonly dataDir: string
}

/** The server environment of a booted copy: its own data, Nadia as the first admin. */
export const serverEnv = (dataDir: string): Record<string, string> => ({
  SOVRIUM_DATA_DIR: dataDir,
  DATABASE_URL: `file:${join(dataDir, 'database.db')}`,
  AUTH_SECRET: 'expenses-spec-auth-secret-01',
  AUTH_ADMIN_EMAIL: NADIA,
  AUTH_ADMIN_PASSWORD: SEED_PASSWORD,
  AUTH_ADMIN_NAME: 'Nadia Okafor',
  SOVRIUM_SEED_PASSWORD: SEED_PASSWORD,
})

/** Seed a private copy of the template's database, then boot the template on it. */
async function bootSeededTemplate(extraEnv: Record<string, string>): Promise<BootedApp> {
  const dataDir = await mkdtemp(join(tmpdir(), 'sovrium-template-expenses-parity-'))
  const env = { ...serverEnv(dataDir), ...extraEnv }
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

/**
 * Boot one seeded copy for the whole `describe` it is called in, and return
 * accessors to it. Criteria that write put the seed back, since they share it.
 */
export function useSeededTemplate(
  extraEnv: Record<string, string> | (() => Record<string, string>) = {}
): {
  readonly url: () => string
  readonly dataDir: () => string
} {
  const booted: { app: BootedApp | undefined } = { app: undefined }

  test.beforeAll(async () => {
    test.setTimeout(180_000)
    booted.app = await bootSeededTemplate(typeof extraEnv === 'function' ? extraEnv() : extraEnv)
  })

  test.afterAll(async () => {
    if (booted.app === undefined) return
    await booted.app.server.cleanup()
    await rm(booted.app.dataDir, { recursive: true, force: true })
  })

  const current = (): BootedApp => {
    if (booted.app === undefined) throw new Error('the template did not boot')
    return booted.app
  }
  return { url: () => current().url, dataDir: () => current().dataDir }
}

/** Open a session for `email` in the page's cookie jar. */
export async function signIn(page: Page, url: string, email: string): Promise<void> {
  const response = await page.request.post(`${url}/api/auth/sign-in/email`, {
    data: { email, password: SEED_PASSWORD },
  })
  if (!response.ok()) {
    throw new Error(`sign-in as ${email} answered ${response.status()}: ${await response.text()}`)
  }
}

/** A standalone API client signed in as `email`. */
export async function apiAs(url: string, email: string): Promise<APIRequestContext> {
  const api = await request.newContext({ baseURL: url })
  const response = await api.post('/api/auth/sign-in/email', {
    data: { email, password: SEED_PASSWORD },
  })
  if (!response.ok()) {
    throw new Error(`sign-in as ${email} answered ${response.status()}: ${await response.text()}`)
  }
  return api
}

export interface RecordRow {
  readonly id: string | number
  readonly fields: Readonly<Record<string, unknown>>
}

export async function listRecords(
  api: APIRequestContext,
  base: string,
  table: string,
  query = ''
): Promise<readonly RecordRow[]> {
  const response = await api.get(`${base}/api/tables/${table}/records?limit=100${query}`)
  if (!response.ok()) throw new Error(`GET ${table} records answered ${response.status()}`)
  return ((await response.json()) as { records: readonly RecordRow[] }).records
}

export async function recordBy(
  api: APIRequestContext,
  base: string,
  table: string,
  [field, value]: readonly [string, unknown]
): Promise<RecordRow> {
  const row = (await listRecords(api, base, table)).find((r) => r.fields[field] === value)
  if (row === undefined) throw new Error(`no ${table} record with ${field} = ${String(value)}`)
  return row
}

/** The record sheet, whichever surface it uses: a modal dialog or a region portaled to body. */
export const openedDrawer = (page: Page): Locator =>
  page.locator('[role="dialog"], body > section[role="region"]').last()

/** The grid's record rows, without the trailing "+ New row" a writable grid adds. */
export const recordRows = (grid: Locator): Locator =>
  grid.locator('table tbody tr:not([data-add-row]):has(td[data-field])')

/** The id of the account `api` is signed in as. */
export async function sessionUserId(api: APIRequestContext, base: string): Promise<string> {
  const response = await api.get(`${base}/api/auth/get-session`)
  return ((await response.json()) as { user: { id: string } }).user.id
}

/**
 * The page's sheet: its first data grid outside the Month-end review section,
 * which lists the waiting reviews in a small grid of its own above the expenses.
 */
export const dataGrid = (page: Page): Locator =>
  page
    .locator(
      '[data-component-type="data-table"]:not(section[aria-label="Month-end review"] [data-component-type="data-table"])'
    )
    .first()

/**
 * The Summary's headline figures: every figure card but those of the Expense
 * amounts section, which counts and spreads the amounts below them.
 */
export const headlineKpis = (page: Page): Locator =>
  page.locator(
    '[data-component-type="kpi"]:not(section[aria-label="Expense amounts"] [data-component-type="kpi"])'
  )

/** An expense a criterion adds for itself: its merchant, its budget line and its amount. */
export type AddedExpense = readonly [merchant: string, category: string, amount: number]

/** Add `expenses` on the seed day as the reader of `api`, run `check`, then delete them. */
export async function withExpenses(
  api: APIRequestContext,
  base: string,
  expenses: readonly AddedExpense[],
  check: () => Promise<void>
): Promise<void> {
  const merchants = new Set(expenses.map(([merchant]) => merchant))
  try {
    for (const [merchant, category, amount] of expenses) {
      const line = await recordBy(api, base, 'budgets', ['category', category])
      const created = await api.post(`${base}/api/tables/expenses/records`, {
        data: { fields: { date: SEED_DAY, merchant, category: line.id, amount } },
      })
      if (!created.ok()) throw new Error(`adding ${merchant} answered ${created.status()}`)
    }
    await check()
  } finally {
    for (const row of await listRecords(api, base, 'expenses')) {
      if (merchants.has(String(row.fields['merchant']))) {
        await api.delete(`${base}/api/tables/expenses/records/${row.id}`)
      }
    }
  }
}

/** The saved-views switcher above a grid. */
export const viewsSwitcher = (page: Page): Locator => page.getByRole('group', { name: 'Views' })

/** Pick one of the grid's saved views in its Views switcher. */
export async function pickView(page: Page, name: string): Promise<void> {
  const views = viewsSwitcher(page)
  await views.getByRole('button', { name, exact: true }).click()
  await expect(views.getByRole('button', { name, exact: true })).toHaveAttribute(
    'aria-pressed',
    'true'
  )
}

/** Scaffold the template into a fresh directory, with or without its demo. */
export async function scaffoldTemplate(options: { readonly demo: boolean }): Promise<{
  readonly dir: string
  readonly configPath: string
  readonly dataDir: string
  readonly cleanup: () => Promise<void>
}> {
  const parent = await mkdtemp(join(tmpdir(), 'sovrium-expenses-scaffold-'))
  const dir = join(parent, 'app')
  const args = ['--template', 'expenses', ...(options.demo ? [] : ['--no-demo']), dir]
  const result = await captureCliCommand('init', args, { timeout: 60_000 })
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

/** A file of the scaffold (`.env.example`, a config file), read once. */
export async function scaffoldFile(name: string): Promise<string> {
  const scaffold = await scaffoldTemplate({ demo: false })
  try {
    return await readFile(join(scaffold.dir, name), 'utf8')
  } finally {
    await scaffold.cleanup()
  }
}

/** What the scaffold tells its AI at the start: its brief, then the PRODUCT.md it points at. */
export async function scaffoldNotes(): Promise<string> {
  const scaffold = await scaffoldTemplate({ demo: false })
  try {
    return await projectNotes(scaffold.dir)
  } finally {
    await scaffold.cleanup()
  }
}

// ── Workbooks ─────────────────────────────────────────────────────────────────
//
// A workbook is a row of the `workbooks` table whose `book` field holds a
// document of several sheets, drawn on `/workbooks/:id` by the `spreadsheet`
// component. The seed creates the "2027 forecast" and "Supplier list" rows, but a
// seed writes no cells into a sheet: a document is written only through the sheet
// operations endpoint. So each criterion builds its own working copy of a workbook
// in its GIVEN step, with the cells the seeded one is meant to hold, and deletes
// it afterwards; the seeded rows are never changed.

/** The spreadsheet a workbook page draws. */
export const workbookSheet = (page: Page): Locator =>
  page.locator('[data-component-type="spreadsheet"]')

/** One cell of the sheet shown, by its address. */
export const workbookCell = (page: Page, address: string): Locator =>
  workbookSheet(page).locator(`[role="gridcell"][data-address="${address}"]`)

/** The line beside the sheet tabs that says what was saved. */
export const saveStatus = (page: Page): Locator =>
  workbookSheet(page).locator('[data-slot="spreadsheet-save-status"]')

/** The tab of a sheet of the workbook shown. */
export const sheetTab = (page: Page, name: string): Locator =>
  workbookSheet(page).getByRole('tablist', { name: 'Sheets' }).getByRole('tab', { name })

/** The document a workbook row holds, as the records API returns it. */
export interface WorkbookDocument {
  readonly version: number
  readonly sheets: readonly {
    readonly id: string
    readonly name: string
    readonly cells: Readonly<Record<string, { readonly v?: unknown; readonly f?: string }>>
  }[]
  readonly settings?: {
    readonly names?: readonly {
      readonly name: string
      readonly sheet: string
      readonly range: string
    }[]
    readonly functions?: readonly { readonly name: string; readonly params: readonly string[] }[]
  }
}

export async function readWorkbook(
  api: APIRequestContext,
  url: string,
  id: string
): Promise<WorkbookDocument | null> {
  const read = await api.get(`${url}/api/tables/workbooks/records/${id}`)
  if (!read.ok()) throw new Error(`reading workbook ${id} answered ${read.status()}`)
  return ((await read.json()) as { fields: { book?: WorkbookDocument | null } }).fields.book ?? null
}

/** Send one batch of operations to a workbook's document, on the version it holds now. */
export async function sendSheetOperations(
  api: APIRequestContext,
  url: string,
  id: string,
  operations: readonly Readonly<Record<string, unknown>>[]
): Promise<APIResponse> {
  const version = (await readWorkbook(api, url, id))?.version ?? 0
  return api.post(`${url}/api/tables/workbooks/records/${id}/sheets/book/operations`, {
    data: { version, operations },
  })
}

/** A working copy of a workbook: a new `workbooks` row named `name`, its batches written in turn. */
export async function workbookCopy(
  api: APIRequestContext,
  url: string,
  name: string,
  batches: readonly (readonly Readonly<Record<string, unknown>>[])[]
): Promise<string> {
  const created = await api.post(`${url}/api/tables/workbooks/records`, {
    data: { fields: { name } },
  })
  expect(created.status()).toBe(201)
  const id = String(((await created.json()) as { id: string | number }).id)
  for (const operations of batches) {
    const written = await sendSheetOperations(api, url, id, operations)
    expect(written.status(), await written.text()).toBe(200)
  }
  return id
}

export async function removeWorkbook(
  api: APIRequestContext,
  url: string,
  id: string
): Promise<void> {
  await api.delete(`${url}/api/tables/workbooks/records/${id}`)
}

const values = (cells: Readonly<Record<string, string | number>>) =>
  Object.fromEntries(Object.entries(cells).map(([address, value]) => [address, { value }]))
const formulas = (cells: Readonly<Record<string, string>>) =>
  Object.fromEntries(Object.entries(cells).map(([address, formula]) => [address, { formula }]))

/**
 * The 2027 forecast: monthly spend per budget line on `Forecast` (the first
 * sheet, id `sheet1`), the year worked out from the months on `Assumptions`, the
 * year with VAT through the named function `WITH_VAT`, which reads the named
 * range `vat_rate` (Assumptions!B2). Totals on row 8.
 *
 *   Forecast:     A2 Budget line, B2 Monthly, C2 Year, D2 Year with VAT
 *                 rows 3-7 Travel 600, Meals 300, Office 250, Software 400, Equipment 800
 *                 C = B*Assumptions!B3, D = WITH_VAT(C), row 8 = SUM of rows 3-7
 *                 so C8 = 28200 and D8 = 33840
 *   Assumptions:  A2 VAT rate, B2 0.2; A3 Months, B3 12
 */
export const FORECAST_BATCHES: readonly (readonly Readonly<Record<string, unknown>>[])[] = [
  [
    { op: 'renameSheet', sheet: 'sheet1', name: 'Forecast' },
    { op: 'addSheet', id: 'assumptions', name: 'Assumptions' },
  ],
  [
    {
      op: 'setCells',
      sheet: 'assumptions',
      cells: values({
        A1: 'Assumption',
        B1: 'Value',
        A2: 'VAT rate',
        B2: 0.2,
        A3: 'Months',
        B3: 12,
      }),
    },
    {
      op: 'setCells',
      sheet: 'sheet1',
      cells: values({
        A1: '2027 forecast',
        A2: 'Budget line',
        B2: 'Monthly',
        C2: 'Year',
        D2: 'Year with VAT',
        A3: 'Travel',
        B3: 600,
        A4: 'Meals',
        B4: 300,
        A5: 'Office',
        B5: 250,
        A6: 'Software',
        B6: 400,
        A7: 'Equipment',
        B7: 800,
        A8: 'Total',
      }),
    },
    {
      op: 'setSettings',
      settings: {
        names: [{ name: 'vat_rate', sheet: 'assumptions', range: 'B2' }],
        functions: [{ name: 'WITH_VAT', params: ['amount'], formula: '=amount*(1+vat_rate)' }],
      },
    },
    {
      op: 'setCells',
      sheet: 'sheet1',
      cells: formulas({
        ...Object.fromEntries(
          [3, 4, 5, 6, 7].flatMap((row) => [
            [`C${row}`, `=B${row}*Assumptions!B3`],
            [`D${row}`, `=WITH_VAT(C${row})`],
          ])
        ),
        B8: '=SUM(B3:B7)',
        C8: '=SUM(C3:C7)',
        D8: '=SUM(D3:D7)',
      }),
    },
  ],
]

/**
 * The supplier list as the studio pasted it from its accounting tool: one text
 * per supplier with its city after a semicolon, on the sheet `Suppliers` (id
 * `sheet1`), Papeterie du Port listed twice. It holds no formula, so its rows can
 * be removed and shuffled.
 */
export const supplierBatches = (
  extra: Readonly<Record<string, string>> = {}
): readonly (readonly Readonly<Record<string, unknown>>[])[] => [
  [{ op: 'renameSheet', sheet: 'sheet1', name: 'Suppliers' }],
  [
    {
      op: 'setCells',
      sheet: 'sheet1',
      cells: values({
        A1: 'Supplier;City',
        A2: 'Papeterie du Port;Nantes',
        A3: 'Ligne Ouest rail;Rennes',
        A4: 'Papeterie du Port;Nantes',
        A5: 'Verdure;Lyon',
        A6: 'Typeforge;Paris',
        ...extra,
      }),
    },
  ],
]

/**
 * The fill a person sees behind one cell of the first data grid (composited up to
 * the first opaque ancestor) and the colour of its text, both as `#rrggbb`.
 */
export async function gridCellPaint(
  page: Page,
  rowText: string | RegExp,
  field: string
): Promise<{ readonly fill: string; readonly text: string }> {
  const cell = dataGrid(page)
    .locator('tbody tr')
    .filter({ hasText: rowText })
    .first()
    .locator(`td[data-field="${field}"]`)
  await expect(cell).toBeVisible()
  return cell.evaluate((el) => {
    // Runs in the page: its helpers cannot be hoisted out of the callback
    // eslint-disable-next-line unicorn/consistent-function-scoping -- serialised into the browser
    const parse = (value: string): [number, number, number, number] => {
      const canvas = document.createElement('canvas')
      canvas.width = 1
      canvas.height = 1
      const ctx = canvas.getContext('2d')
      if (!ctx) return [0, 0, 0, 0]
      ctx.fillStyle = value
      ctx.fillRect(0, 0, 1, 1)
      const [r = 0, g = 0, b = 0, a = 0] = ctx.getImageData(0, 0, 1, 1).data
      return [r, g, b, a / 255]
    }
    const layers: [number, number, number, number][] = []
    for (let node: Element | null = el; node; node = node.parentElement) {
      const layer = parse(getComputedStyle(node).backgroundColor)
      if (layer[3] > 0) layers.push(layer)
      if (layer[3] >= 1) break
    }
    const rgb = layers.reduceRight<[number, number, number]>(
      (under, over) => [
        over[0] * over[3] + under[0] * (1 - over[3]),
        over[1] * over[3] + under[1] * (1 - over[3]),
        over[2] * over[3] + under[2] * (1 - over[3]),
      ],
      [255, 255, 255]
    )
    // eslint-disable-next-line unicorn/consistent-function-scoping -- serialised into the browser
    const hex = (channels: readonly number[]): string =>
      `#${channels.map((c) => Math.round(c).toString(16).padStart(2, '0')).join('')}`
    const host = Array.from(el.querySelectorAll('*')).findLast((n) => n.textContent?.trim()) ?? el
    return { fill: hex(rgb), text: hex(parse(getComputedStyle(host).color).slice(0, 3)) }
  })
}
