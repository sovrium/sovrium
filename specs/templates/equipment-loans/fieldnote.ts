/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { request } from '@playwright/test'
import { AiTestHelper } from '@/specs/fixtures/ai'
import { captureCliCommand, startCliWithConfigFile } from '@/specs/fixtures/cli'
import { expect, test } from '@/specs/fixtures/hermetic'
import { templateConfig } from '@/specs/fixtures/templates'
import { projectNotes } from '@/specs/helpers/project-notes'
import type { CliServerResult } from '@/specs/fixtures/types'
import type { APIRequestContext, Locator, Page } from '@playwright/test'

/**
 * The Fieldnote Studios demo, shared by the specs of the equipment-loans template (one spec file
 * per area, `specs/templates/equipment-loans/*.spec.ts` beside `equipment-loans.spec.ts`, which
 * keeps its own copy of these helpers).
 *
 * Every spec boots the template's own `app.yaml`, seeds it from its own
 * `seed/` with `--today` set to the day the spec runs into a private data
 * directory, and signs in with the two seeded accounts. The seed day is the
 * real day because the late returns are filtered on the server's own
 * `$today`, so no criterion asserts a literal date. The E2E AI mock's
 * environment is passed to every boot, so the Assistant page renders its
 * composer.
 */

export const CONFIG_PATH = templateConfig('equipment-loans')

export const isoDay = (date: Date): string =>
  [date.getFullYear(), date.getMonth() + 1, date.getDate()]
    .map((part) => String(part).padStart(2, '0'))
    .join('-')

/** The seed's "today": every relative date in `seed/` is counted from it. */
export const SEED_DAY = isoDay(new Date())

/** A "back by" date for a new request: three days on. */
export const BACK_BY = isoDay(new Date(Date.now() + 3 * 24 * 60 * 60 * 1000))

export const SEED_PASSWORD = 'Fieldnote-Demo-Password-2026'
export const MARCO = 'marco.bellini@fieldnote.example'
export const ANA = 'ana.ruiz@fieldnote.example'
/** Sol Haddad, a member of the camera team. */
export const SOL = 'sol.haddad@fieldnote.example'
/** Jo Whitfield, producer at Harbour Films, an outside production that hires kit: a client. */
export const JO = 'jo@harbourfilms.example'

/** The four tables of the template, with the number of records the seed writes. */
export const SEEDED_TABLES = [
  ['locations', 3],
  ['crew', 4],
  ['equipment', 6],
  ['loans', 6],
] as const

/** The item asked for and waiting for an admin; a hire of the same item is returned since. */
export const REQUESTED = 'Mirrorless camera body B'

export interface BootedApp {
  readonly server: CliServerResult
  readonly url: string
  readonly dataDir: string
}

/** The server environment of a booted copy: its own data, Marco as the first admin, the AI mock. */
export const serverEnv = (dataDir: string): Record<string, string> => ({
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
export async function bootSeededTemplate(extraEnv: Record<string, string>): Promise<BootedApp> {
  const dataDir = await mkdtemp(join(tmpdir(), 'sovrium-template-equipment-loans-parity-'))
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

/** The id a relationship field holds, whether it is returned bare or as `{ id }`. */
export const linkedId = (value: unknown): string =>
  String(
    typeof value === 'object' && value !== null && 'id' in value
      ? (value as { id: unknown }).id
      : value
  )

/** The loan whose equipment is the item named `itemName`, in `status` when one is given. */
export async function loanOf(
  api: APIRequestContext,
  base: string,
  itemName: string,
  status?: string
): Promise<RecordRow> {
  const item = await recordBy(api, base, 'equipment', ['name', itemName])
  const loan = (await listRecords(api, base, 'loans')).find(
    (r) =>
      linkedId(r.fields['equipment']) === String(item.id) &&
      (status === undefined || r.fields['status'] === status)
  )
  if (loan === undefined) throw new Error(`no loan of ${itemName}`)
  return loan
}

/** An item in repair and a retired one: the demo holds neither, so the test adds its own. */
const OFF_THE_SHELF = [
  { asset_tag: 'FN-LEN-909', name: '85 mm prime lens', category: 'Lens', condition: 'In repair' },
  { asset_tag: 'FN-LGT-908', name: 'Light stand set', category: 'Lighting', condition: 'Retired' },
] as const

/**
 * Add the items of OFF_THE_SHELF, run `check` on their asset tags, then take them away. Asset tags
 * are unique, so each call stamps its own on them.
 */
export async function withItemsOffTheShelf(
  api: APIRequestContext,
  base: string,
  check: (tags: { readonly inRepair: string; readonly retired: string }) => Promise<void>
): Promise<void> {
  const stamp = Date.now()
  const items = OFF_THE_SHELF.map((item) => ({ ...item, asset_tag: `${item.asset_tag}-${stamp}` }))
  const tagOf = (condition: string): string =>
    items.find((item) => item.condition === condition)?.asset_tag ?? ''
  try {
    for (const fields of items) {
      const created = await api.post(`${base}/api/tables/equipment/records`, { data: { fields } })
      if (!created.ok()) throw new Error(`adding ${fields.name} answered ${created.status()}`)
    }
    await check({ inRepair: tagOf('In repair'), retired: tagOf('Retired') })
  } finally {
    for (const row of await listRecords(api, base, 'equipment')) {
      if (items.some((item) => item.asset_tag === row.fields['asset_tag'])) {
        await api.delete(`${base}/api/tables/equipment/records/${row.id}`)
      }
    }
  }
}

/** The record sheet, whichever surface it uses: a modal dialog or a region portaled to body. */
export const openedDrawer = (page: Page): Locator =>
  page.locator('[role="dialog"], body > section[role="region"]').last()

/**
 * Wait until a sheet shows `value`, as text or as the value of one of its
 * controls, since an editable sheet renders its fields as inputs.
 */
export async function expectDrawerToShow(drawer: Locator, value: string): Promise<void> {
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
export const recordRows = (grid: Locator): Locator =>
  grid.locator('table tbody tr:not([data-add-row]):has(td[data-field])')

/** The first data grid of the page. */
export const dataGrid = (page: Page): Locator =>
  page.locator('[data-component-type="data-table"]').first()

/** A grid cell the reader clicks to open its record: never a link cell. */
export const rowOpener = (grid: Locator, field: string, text: string): Locator =>
  grid.locator(`tbody tr td[data-field="${field}"]`).filter({ hasText: text }).first()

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
  const parent = await mkdtemp(join(tmpdir(), 'sovrium-equipment-loans-scaffold-'))
  const dir = join(parent, 'app')
  const args = ['--template', 'equipment-loans', ...(options.demo ? [] : ['--no-demo']), dir]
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

/** One request a receiver got: its path and its parsed JSON body (or raw text). */
export interface ReceivedRequest {
  readonly path: string
  readonly body: unknown
}

/**
 * A local HTTP receiver standing in for an outside service (a scanner, a chat
 * webhook, an integration): it answers 200 and keeps every request it gets.
 */
export async function startReceiver(): Promise<{
  readonly url: string
  readonly received: readonly ReceivedRequest[]
  readonly close: () => Promise<void>
}> {
  const received: ReceivedRequest[] = []
  const server = createServer((req, res) => {
    const chunks: Buffer[] = []
    req.on('data', (chunk: Buffer) => chunks.push(chunk))
    req.on('end', () => {
      const text = Buffer.concat(chunks).toString('utf8')
      const body = ((): unknown => {
        try {
          return JSON.parse(text) as unknown
        } catch {
          return text
        }
      })()
      received.push({ path: req.url ?? '/', body })
      res.writeHead(200, { 'content-type': 'application/json' })
      res.end('{"ok":true}')
    })
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const address = server.address()
  const port = typeof address === 'object' && address !== null ? address.port : 0
  return {
    url: `http://127.0.0.1:${port}`,
    received,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  }
}
