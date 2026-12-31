/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { existsSync, readFileSync } from 'node:fs'
import { mkdtemp, readdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { request } from '@playwright/test'
import { PINNED_SAMPLES, zipPinnedSample } from '@/specs/cli/import/_page-exports'
import { captureCliCommand, startCliWithConfigFile } from '@/specs/fixtures/cli'
import { expect, test } from '@/specs/fixtures/hermetic'
import { startImportVendorServer } from '@/specs/fixtures/import-vendor-server'
import { waitForIslandReady } from '@/specs/fixtures/island'
import { templateConfig } from '@/specs/fixtures/templates'
import type { CliServerResult } from '@/specs/fixtures/types'
import type { APIRequestContext, Locator, Page } from '@playwright/test'

/**
 * E2E Tests for the projects template (the Larkspur Labs demo)
 *
 * Source: docs/user-stories/template-apps/projects/stories.md
 *
 * These specs boot the template's own `app.yaml`, seed it from its own `seed/`
 * with `--today` set to the day the spec runs, and sign in with the accounts
 * that seed creates. They assert the template's CONFIGURATION: its page tree,
 * its drawers, its formula over two counts, its My tasks board, its roles and
 * its Connect your AI page. A platform primitive on its own is proven by the
 * platform's own specs.
 *
 * Two criteria scaffold the template instead of booting it in place: the empty
 * scaffold (`--no-demo`) and the import proof, which fetches a Notion database
 * from the fake vendor server and imports the pinned Notion HTML export into
 * that empty scaffold. No spec calls Notion.
 *
 * Two criteria are `test.fixme()`: what the template cannot do yet because the
 * platform cannot (the story's "Needs a capability" table).
 */

const CONFIG_PATH = templateConfig('projects')

const isoDay = (date: Date): string =>
  [date.getFullYear(), date.getMonth() + 1, date.getDate()]
    .map((part) => String(part).padStart(2, '0'))
    .join('-')

/** The seed's "today"; the tasks are due and the meetings held relative to it. */
const SEED_DAY = isoDay(new Date())

const SEED_PASSWORD = 'Larkspur-Demo-Password-2026'
const AMA = 'ama.owusu@larkspur.example'
const LEO = 'leo.marchetti@larkspur.example'

/** The Notion database the fake vendor serves: three projects, an archive, 27 clients. */
const NOTION_SOURCE = 'notion:7d1e2f3a-4b5c-4d6e-8f90-a1b2c3d4e5f6'
const NOTION_TOKEN = 'ntn_EXAMPLE_not_a_real_token'

/** The four tasks of "Website refresh", one of them done. */
const WEBSITE_TASKS = [
  'Draft homepage copy',
  'Pick the hero illustration',
  'Rewrite the pricing table',
  'List the pages to redirect',
] as const

/** Leo's four tasks, by status; Ama holds the other two. */
const LEO_TASKS = {
  'To do': ['Pick the hero illustration', 'Recruit ten beta testers'],
  'In progress': ['Draft homepage copy'],
  Done: ['Share the findings'],
} as const
const AMA_ONLY_TASKS = ['Rewrite the pricing table', 'List the pages to redirect'] as const

interface BootedApp {
  readonly server: CliServerResult
  readonly url: string
  readonly dataDir: string
}

/** The server environment of a booted copy: its own data, Ama as the first admin. */
const serverEnv = (dataDir: string): Record<string, string> => ({
  SOVRIUM_DATA_DIR: dataDir,
  DATABASE_URL: `file:${join(dataDir, 'database.db')}`,
  AUTH_SECRET: 'projects-spec-auth-secret-0123',
  AUTH_ADMIN_EMAIL: AMA,
  AUTH_ADMIN_PASSWORD: SEED_PASSWORD,
  AUTH_ADMIN_NAME: 'Ama Owusu',
  SOVRIUM_SEED_PASSWORD: SEED_PASSWORD,
})

/** Seed a private copy of the template's database, then boot the template on it. */
async function bootSeededTemplate(): Promise<BootedApp> {
  const dataDir = await mkdtemp(join(tmpdir(), 'sovrium-template-projects-'))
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
  await closeSessions(app.server.url)
  await app.server.cleanup()
  await rm(app.dataDir, { recursive: true, force: true })
}

/**
 * One signed-in API client per server and account, opened once and reused: the
 * password sign-in is rate limited per address (twenty a minute), and only the
 * criterion about the sign-in form (002) signs in through the form.
 */
const sessions = new Map<string, Promise<APIRequestContext>>()

/** A standalone API client signed in as `email`, cached for the server's life. */
async function apiAs(url: string, email: string): Promise<APIRequestContext> {
  const key = `${url} ${email}`
  const known = sessions.get(key)
  if (known !== undefined) return known
  const opened = (async () => {
    const api = await request.newContext({ baseURL: url })
    const response = await api.post('/api/auth/sign-in/email', {
      data: { email, password: SEED_PASSWORD },
    })
    if (!response.ok()) {
      throw new Error(`sign-in as ${email} answered ${response.status()}: ${await response.text()}`)
    }
    return api
  })()
  sessions.set(key, opened)
  return opened
}

/** Close the cached clients of a server, once it stops. */
async function closeSessions(url: string): Promise<void> {
  for (const [key, api] of sessions) {
    if (!key.startsWith(`${url} `)) continue
    sessions.delete(key)
    await (await api).dispose()
  }
}

/** Open a session for `email` in the page's cookie jar, copied from the cached API session. */
async function signIn(page: Page, url: string, email: string): Promise<void> {
  await page.context().clearCookies()
  const { cookies } = await (await apiAs(url, email)).storageState()
  await page.context().addCookies(cookies)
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

async function readRecord(api: APIRequestContext, table: string, id: string | number) {
  const response = await api.get(`/api/tables/${table}/records/${id}`)
  if (!response.ok()) throw new Error(`GET ${table}/${id} answered ${response.status()}`)
  const body = (await response.json()) as RecordRow & { record?: RecordRow }
  return (body.record ?? body).fields
}

/** The table's record rows, without the trailing "+ New row" a writable table adds. */
const recordRows = (grid: Locator): Locator =>
  grid.locator('table tbody tr:not([data-add-row]):has(td[data-field])')

const dataTable = (page: Page): Locator => page.locator('[data-component-type="data-table"]')

/** The progress cell of the projects row named `name`. */
const progressOf = (grid: Locator, name: string): Locator =>
  recordRows(grid).filter({ hasText: name }).locator('td[data-field="progress"]')

/** The sidebar's navigation landmark. */
const workspaceNav = (page: Page): Locator => page.getByRole('navigation', { name: 'Workspace' })

/** Scaffold the template into a fresh directory with `--no-demo`. */
async function scaffoldWithoutDemo(): Promise<{
  readonly dir: string
  readonly configPath: string
  readonly dataDir: string
  readonly cleanup: () => Promise<void>
}> {
  const parent = await mkdtemp(join(tmpdir(), 'sovrium-projects-no-demo-'))
  const dir = join(parent, 'app')
  const result = await captureCliCommand('init', ['--template', 'projects', '--no-demo', dir], {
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

/** APP-TEMPLATE-PROJECTS-001 */
async function expectValidatesAndGuardsItsPages(page: Page, url: string): Promise<void> {
  const validated = await captureCliCommand('validate', [CONFIG_PATH], { timeout: 60_000 })
  expect(validated.exitCode, validated.stderr).toBe(0)

  await page.context().clearCookies()
  await page.goto(`${url}/sign-in`)
  await expect(page.getByText('Larkspur Labs').first()).toBeVisible()

  for (const path of [
    '/',
    '/wiki/onboarding',
    '/wiki/onboarding/tools',
    '/wiki/rituals',
    '/wiki/decisions',
    '/wiki/glossary',
    '/projects',
    '/projects/timeline',
    '/projects/board',
    '/projects/gallery',
    '/tasks',
    '/tasks/mine',
    '/tasks/board',
    '/tasks/calendar',
    '/meetings',
    '/meetings/calendar',
    '/connect-ai',
  ]) {
    const response = await fetch(`${url}${path}`, { redirect: 'manual' })
    expect(response.status, path).toBeGreaterThanOrEqual(300)
    expect(response.status, path).toBeLessThan(400)
    expect(response.headers.get('location') ?? '', path).toContain('/sign-in')
  }

  // Sign-up is closed, and the records API lists nothing to a stranger
  for (const table of ['projects', 'tasks', 'meeting_notes']) {
    const api = await fetch(`${url}/api/tables/${table}/records`)
    expect(api.status, table).not.toBe(200)
    expect(await api.text(), table).not.toContain('Website refresh')
  }
}

/** APP-TEMPLATE-PROJECTS-002 */
async function expectSignsInToHome(page: Page, url: string, email: string): Promise<void> {
  await page.context().clearCookies()
  await page.goto(`${url}/sign-in`)
  await waitForIslandReady(page, '[data-island="auth-form"]')
  await page.getByLabel(/email/i).fill(email)
  await page.getByLabel(/password/i).fill(SEED_PASSWORD)
  await page.getByRole('button', { name: /sign in/i }).click()
  await expect(page).toHaveURL(`${url}/`)
  await expect(
    page.getByRole('heading', { level: 1, name: 'Welcome to Larkspur Labs' })
  ).toBeVisible()

  const nav = workspaceNav(page)
  for (const label of [
    'Home',
    'My tasks',
    'Onboarding',
    'Tools we use',
    'Team rituals',
    'Decision log',
    'Glossary',
    'All projects',
    'Timeline',
    'All tasks',
    'All notes',
    'Connect your AI',
  ]) {
    await expect(nav.getByRole('link', { name: new RegExp(`^${label}`) }).first()).toBeVisible()
  }

  // Home reads the tables: the projects in progress, and the next meetings
  const projects = page.getByRole('region', { name: 'Projects in progress' })
  await expect(projects).toContainText('Website refresh')
  await expect(projects).toContainText('Customer onboarding emails')
  await expect(projects).not.toContainText('User research round')
  await expect(projects).not.toContainText('Mobile app beta')
  await expect(page.getByRole('region', { name: 'Next meetings' })).toContainText(
    'Homepage copy review'
  )
}

/** APP-TEMPLATE-PROJECTS-003 */
async function expectWikiPageTree(page: Page, url: string): Promise<void> {
  await page.goto(`${url}/wiki/onboarding`)
  await expect(page.getByRole('heading', { level: 1, name: 'Onboarding' })).toBeVisible()
  await expect(page.getByText('Your buddy is your first stop')).toBeVisible()

  // The toggle opens on Day by day
  const toggle = page.locator('[data-component-type="collapsible"] details')
  await expect(toggle).not.toHaveAttribute('open', '')
  await expect(page.getByText('Monday. Accounts, laptop')).toBeHidden()
  await page.getByText('Day by day', { exact: true }).click()
  await expect(toggle).toHaveAttribute('open', '')
  await expect(page.getByText('Monday. Accounts, laptop')).toBeVisible()

  // The page under Onboarding, reached from the sidebar's tree
  const nav = workspaceNav(page)
  await nav.getByRole('link', { name: 'Tools we use' }).click()
  await expect(page).toHaveURL(`${url}/wiki/onboarding/tools`)
  await expect(page.getByRole('heading', { level: 1, name: 'Tools we use' })).toBeVisible()
  await expect(workspaceNav(page).getByRole('link', { name: 'Tools we use' })).toHaveAttribute(
    'aria-current',
    'page'
  )

  // The other wiki pages answer under /wiki
  for (const [path, title] of [
    ['/wiki/rituals', 'Team rituals'],
    ['/wiki/decisions', 'Decision log'],
    ['/wiki/glossary', 'Glossary'],
  ] as const) {
    await page.goto(`${url}${path}`)
    await expect(page.getByRole('heading', { level: 1, name: title }), path).toBeVisible()
  }
}

/** APP-TEMPLATE-PROJECTS-004 */
async function expectProjectDrawerListsItsTasks(page: Page, url: string): Promise<void> {
  await page.goto(`${url}/projects`)
  await expect(page.getByRole('heading', { level: 1, name: 'Projects' })).toBeVisible()
  const grid = dataTable(page)
  await expect(recordRows(grid)).toHaveCount(4)
  await expect(progressOf(grid, 'Website refresh')).toContainText('25')

  await recordRows(grid).filter({ hasText: 'Website refresh' }).locator('td').first().click()
  const drawer = page.getByRole('dialog', { name: 'Website refresh' })
  await expect(drawer).toBeVisible()
  await expect(drawer).toContainText('Rewrite the homepage and the pricing page')

  // Its four tasks, under "Linked from"
  await expect(drawer.getByRole('heading', { name: 'Linked from' })).toBeVisible()
  const tasks = drawer.getByRole('region', { name: 'Tasks' })
  await expect(tasks.getByRole('heading')).toHaveText(/Tasks\s*4/)
  for (const title of WEBSITE_TASKS) {
    await expect(tasks.getByRole('button', { name: title })).toBeVisible()
  }
  await expect(tasks).not.toContainText('Recruit ten beta testers')
}

/** APP-TEMPLATE-PROJECTS-005 */
async function expectProgressMovesWithATask(page: Page, url: string): Promise<void> {
  const leo = await apiAs(url, LEO)
  const project = await recordBy(leo, 'projects', ['name', 'Website refresh'])
  const task = await recordBy(leo, 'tasks', ['title', 'Draft homepage copy'])
  expect(task.fields['status']).toBe('In progress')
  expect((await readRecord(leo, 'projects', project.id))['progress']).toBe(25)

  try {
    // Leo, a member, moves his task to Done: what the board's drag writes
    const moved = await leo.patch(`/api/tables/tasks/records/${task.id}`, {
      data: { fields: { status: 'Done' } },
    })
    expect(moved.status()).toBe(200)

    // The project reads two done out of four
    const fields = await readRecord(leo, 'projects', project.id)
    expect(fields['done_count']).toBe(2)
    expect(fields['progress']).toBe(50)

    await signIn(page, url, LEO)
    await page.goto(`${url}/projects`)
    await expect(progressOf(dataTable(page), 'Website refresh')).toContainText('50')
    await page.goto(`${url}/tasks/mine`)
    const board = page.locator('[data-component-type="kanban"]')
    await expect(
      board.locator('[data-column="Done"] [data-card]').filter({ hasText: 'Draft homepage copy' })
    ).toHaveCount(1)
  } finally {
    // Put the task back as the seed left it, so the other criteria read the seed
    await leo.patch(`/api/tables/tasks/records/${task.id}`, {
      data: { fields: { status: 'In progress' } },
    })
  }
  expect((await readRecord(leo, 'projects', project.id))['progress']).toBe(25)
}

/** APP-TEMPLATE-PROJECTS-006 */
async function expectMyTasksAreTheReaders(page: Page, url: string): Promise<void> {
  await signIn(page, url, LEO)
  await page.goto(`${url}/tasks/mine`)
  await expect(page.getByRole('heading', { level: 1, name: 'My tasks' })).toBeVisible()
  const board = page.locator('[data-component-type="kanban"]')
  for (const [status, titles] of Object.entries(LEO_TASKS)) {
    const column = board.locator(`[data-column="${status}"] [data-card]`)
    await expect(column, status).toHaveCount(titles.length)
    for (const title of titles) await expect(column.filter({ hasText: title })).toHaveCount(1)
  }
  for (const title of AMA_ONLY_TASKS) await expect(board).not.toContainText(title)

  // Home's open tasks are his too
  await page.goto(`${url}/`)
  const open = page.getByRole('region', { name: 'Your open tasks' })
  await expect(open).toContainText('Draft homepage copy')
  await expect(open).not.toContainText('Rewrite the pricing table')
  await expect(open).not.toContainText('Share the findings')

  // Ama sees her own, not his
  await signIn(page, url, AMA)
  await page.goto(`${url}/tasks/mine`)
  const hers = page.locator('[data-component-type="kanban"]')
  await expect(hers.locator('[data-card]')).toHaveCount(2)
  await expect(hers).toContainText('Rewrite the pricing table')
  await expect(hers).not.toContainText('Draft homepage copy')
}

/** APP-TEMPLATE-PROJECTS-007 */
async function expectSearchFindsRecords(page: Page, url: string): Promise<void> {
  await page.goto(`${url}/`)
  await expect(
    page.getByRole('heading', { level: 1, name: 'Welcome to Larkspur Labs' })
  ).toBeVisible()
  await page.locator('[data-command-palette-trigger]').first().click()
  const palette = page.getByRole('dialog', { name: 'Command palette' })
  await expect(palette.getByRole('combobox')).toBeFocused()
  await palette.getByRole('combobox').fill('pricing')

  // The project whose brief names it, and the task named for it
  await expect(palette.getByRole('option', { name: /Website refresh/ })).toBeVisible({
    timeout: 15_000,
  })
  await expect(palette.getByRole('option', { name: /Rewrite the pricing table/ })).toBeVisible()

  // A word that names no record offers none of them
  await palette.getByRole('combobox').fill('zz-no-such-word')
  await expect(palette.getByRole('option', { name: /Website refresh/ })).toHaveCount(0)
}

/** APP-TEMPLATE-PROJECTS-008 */
async function expectOnlyAnAdminDeletes(url: string): Promise<void> {
  const leo = await apiAs(url, LEO)
  const ama = await apiAs(url, AMA)
  // A member may not delete: 404, and the record is still there
  const task = await recordBy(leo, 'tasks', ['title', 'Rewrite the pricing table'])
  const project = await recordBy(leo, 'projects', ['name', 'Mobile app beta'])
  const note = (await listRecords(leo, 'meeting_notes'))[0]!
  for (const [table, id] of [
    ['tasks', task.id],
    ['projects', project.id],
    ['meeting_notes', note.id],
  ] as const) {
    const refused = await leo.delete(`/api/tables/${table}/records/${id}`)
    expect(refused.status(), table).toBe(404)
    expect((await leo.get(`/api/tables/${table}/records/${id}`)).status(), table).toBe(200)
  }

  // A member creates and edits; an admin deletes
  const created = await leo.post('/api/tables/tasks/records', {
    data: { fields: { title: 'Proofread the pricing page', status: 'To do' } },
  })
  expect(created.status()).toBe(201)
  const id = ((await created.json()) as RecordRow).id
  const edited = await leo.patch(`/api/tables/tasks/records/${id}`, {
    data: { fields: { priority: 'High' } },
  })
  expect(edited.status()).toBe(200)
  const deleted = await ama.delete(`/api/tables/tasks/records/${id}`)
  expect(deleted.ok()).toBe(true)
  expect((await leo.get(`/api/tables/tasks/records/${id}`)).status()).toBe(404)
}

/** APP-TEMPLATE-PROJECTS-009 */
async function expectConnectYourAi(page: Page, url: string): Promise<void> {
  await signIn(page, url, LEO)
  await page.goto(`${url}/connect-ai`)
  await expect(page.getByRole('heading', { level: 1, name: 'Connect your AI' })).toBeVisible()
  const main = page.locator('body')
  for (const step of ['1. Turn it on', '2. Create a key', '3. Connect your client']) {
    await expect(page.getByRole('heading', { name: step })).toBeVisible()
  }
  await expect(main).toContainText('MCP_ENABLED=true')
  // The client configuration points at this server's own MCP endpoint
  await expect(main).toContainText(`${url}/mcp`)
  await expect(main).toContainText('x-api-key')

  // The key the page sends an admin to create: the admin console's API keys page
  const ama = await apiAs(url, AMA)
  expect((await ama.get('/_admin/api-keys')).status()).toBe(200)
}

/** APP-TEMPLATE-PROJECTS-010 */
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
      await signIn(page, server.url, AMA)

      for (const [path, fact] of [
        ['/projects', 'No projects yet.'],
        ['/tasks', 'No tasks yet.'],
        ['/meetings', 'No meeting notes yet.'],
      ] as const) {
        await page.goto(`${server.url}${path}`)
        await expect(page.getByText(fact).first(), path).toBeVisible()
        await expect(recordRows(dataTable(page)), path).toHaveCount(0)
      }

      // Home says what fills each list
      await page.goto(`${server.url}/`)
      await expect(
        page.getByText('Nothing open for you. Pick a task on the task board.')
      ).toBeVisible()
      await expect(page.getByText(/^No meeting planned\./)).toBeVisible()
      await expect(page.getByText(/^No project in progress\./)).toBeVisible()

      // The wiki is configuration, so it is there without the demo
      await page.goto(`${server.url}/wiki/onboarding`)
      await expect(page.getByRole('heading', { level: 1, name: 'Onboarding' })).toBeVisible()
    } finally {
      await closeSessions(server.url)
      await server.cleanup()
    }
  } finally {
    await ws.cleanup()
  }
}

/** APP-TEMPLATE-PROJECTS-011 */
async function expectNotionWorkspaceLands(page: Page): Promise<void> {
  const vendor = await startImportVendorServer()
  const ws = await scaffoldWithoutDemo()
  try {
    const env = serverEnv(ws.dataDir)

    // The database, through the API, under a prefix beside the template's own projects
    const snapshot = join(ws.dir, '.sovrium-imports', 'notion')
    const fetched = await captureCliCommand('import', ['fetch', NOTION_SOURCE, '--out', snapshot], {
      cwd: ws.dir,
      env: { ...vendor.env, NOTION_TOKEN },
      timeout: 90_000,
    })
    expect(fetched.exitCode, fetched.stderr).toBe(0)
    const imported = await captureCliCommand(
      'import',
      [snapshot, '--config', ws.configPath, '--prefix', 'notion_', '--write', '--apply', '--pages'],
      { cwd: ws.dir, env, timeout: 90_000 }
    )
    expect(imported.exitCode, `${imported.stdout}\n${imported.stderr}`).toBe(0)

    // The pages, from the workspace's HTML export
    const zip = await zipPinnedSample(PINNED_SAMPLES.notionHtml, ws.dir, 'Export-notion-Part-1.zip')
    const pages = await captureCliCommand('import', [zip, '--config', ws.configPath, '--write'], {
      cwd: ws.dir,
      env,
      timeout: 90_000,
    })
    expect(pages.exitCode, `${pages.stdout}\n${pages.stderr}`).toBe(0)

    const validated = await captureCliCommand('validate', [ws.configPath], { timeout: 60_000 })
    expect(validated.exitCode, validated.stderr).toBe(0)

    const server = await startCliWithConfigFile(ws.configPath, {
      port: 0,
      dataDir: ws.dataDir,
      env,
    })
    try {
      await signIn(page, server.url, AMA)

      // The imported database has its page, listing the fetched rows
      await page.goto(`${server.url}/notion_projects`)
      await expect(recordRows(dataTable(page))).toHaveCount(3)
      await expect(page.getByText('Website redesign').first()).toBeVisible()

      // An imported page renders
      await page.goto(`${server.url}/library-handbook/care-guide`)
      await expect(page.getByRole('heading', { level: 1, name: 'Care Guide' })).toBeVisible()

      // And the template's own projects table is still its own, empty
      await page.goto(`${server.url}/projects`)
      await expect(page.getByRole('heading', { level: 1, name: 'Projects' })).toBeVisible()
      await expect(recordRows(dataTable(page))).toHaveCount(0)
    } finally {
      await closeSessions(server.url)
      await server.cleanup()
    }
  } finally {
    await ws.cleanup()
    await vendor.close()
  }
}

/** Every file under a directory, relative. */
async function listFiles(dir: string): Promise<readonly string[]> {
  const entries = await readdir(dir, { recursive: true, withFileTypes: true })
  return entries
    .filter((entry) => entry.isFile())
    .map((entry) => join(entry.parentPath, entry.name).slice(dir.length + 1))
}

test.describe('US-TEMPLATE-PROJECTS-001: The Larkspur Labs team workspace demo', () => {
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
    'APP-TEMPLATE-PROJECTS-001: validates, boots, names Larkspur Labs on sign-in, and sends anonymous visitors to sign in',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the template as scaffolded, booted on its seed
      // WHEN: it is validated, and its pages and records are requested without a session
      // THEN: it validates, the sign-in page names the app, every page redirects to
      // sign-in and the records API lists nothing
      await expectValidatesAndGuardsItsPages(page, url())
    }
  )

  test(
    'APP-TEMPLATE-PROJECTS-002: both seeded accounts sign in to Home, whose sidebar holds the page tree and whose lists read the tables',
    { tag: ['@spec', '@domain:templates'] },
    async ({ browser }) => {
      for (const email of [AMA, LEO]) {
        const context = await browser.newContext()
        const page = await context.newPage()
        try {
          // GIVEN: the sign-in page
          // WHEN: a seeded account signs in with the seed password
          // THEN: it lands on Home, the wiki and the tables in the sidebar, the
          // projects in progress and the next meetings listed
          await expectSignsInToHome(page, url(), email)
        } finally {
          await context.close()
        }
      }
    }
  )

  test(
    'APP-TEMPLATE-PROJECTS-003: the wiki is a page tree: Onboarding opens its toggle and leads to Tools we use, nested under it',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: Leo, signed in
      await signIn(page, url(), LEO)
      // WHEN: he opens Onboarding, opens Day by day, and follows Tools we use in the sidebar
      // THEN: the toggle opens, the nested page is current, and the other wiki pages answer
      await expectWikiPageTree(page, url())
    }
  )

  test(
    'APP-TEMPLATE-PROJECTS-004: a project opened in its drawer shows its brief and lists its four tasks',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: Ama, signed in
      await signIn(page, url(), AMA)
      // WHEN: she opens Website refresh from the projects table
      // THEN: the drawer shows its brief and, under Linked from, its four tasks
      await expectProjectDrawerListsItsTasks(page, url())
    }
  )

  test(
    "APP-TEMPLATE-PROJECTS-005: moving a project's task to Done moves the project's progress from 25 to 50",
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: Website refresh, one of its four tasks done (25)
      // WHEN: Leo moves Draft homepage copy to Done
      // THEN: the project reads 2 done and 50, on the API and in the projects table,
      // and the task sits in My tasks' Done column
      await expectProgressMovesWithATask(page, url())
    }
  )

  test(
    "APP-TEMPLATE-PROJECTS-006: My tasks shows each reader their own tasks by status, and nobody else's",
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: Leo, with four tasks, and Ama, with two
      // WHEN: each opens /tasks/mine, and Leo opens Home
      // THEN: Leo's board holds his four by status, Home lists his open ones, and
      // Ama's board holds hers and not his
      await expectMyTasksAreTheReaders(page, url())
    }
  )

  test(
    'APP-TEMPLATE-PROJECTS-007: the search palette finds a project and a task by a word',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: Leo, signed in, on Home
      await signIn(page, url(), LEO)
      // WHEN: he opens Search and types "pricing"
      // THEN: Website refresh (its brief) and Rewrite the pricing table are offered
      await expectSearchFindsRecords(page, url())
    }
  )

  test(
    'APP-TEMPLATE-PROJECTS-008: a member creates and edits but cannot delete (404); an admin deletes',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: Leo (member) and Ama (admin)
      // WHEN: Leo deletes a task, a project and a meeting note, then creates and edits a
      // task that Ama deletes
      // THEN: Leo's deletes answer 404 and change nothing; his create and edit pass; Ama's
      // delete removes the task
      await expectOnlyAnAdminDeletes(url())
    }
  )

  test(
    'APP-TEMPLATE-PROJECTS-009: Connect your AI explains how to turn MCP on, where to create a key, and the client configuration for this server',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: Leo, signed in
      // WHEN: he opens Connect your AI
      // THEN: three steps, MCP_ENABLED, this server's /mcp URL and the key header;
      // the API keys page it names answers an admin
      await expectConnectYourAi(page, url())
    }
  )

  // Needs a capability: no page lets a member create their own API key; the
  // admin console is admin-only (DEC-1286)
  test.fixme(
    'APP-TEMPLATE-PROJECTS-013: a member creates their own API key from the app, on Connect your AI',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: Leo, a member, signed in, with no API key
      await signIn(page, url(), LEO)
      const before = await page.request.get(`${url()}/api/auth/api-key/list`)
      expect(before.ok()).toBe(true)
      expect(((await before.json()) as { apiKeys: readonly unknown[] }).apiKeys).toHaveLength(0)

      // WHEN: he creates a key from Connect your AI
      await page.goto(`${url()}/connect-ai`)
      await page.getByRole('button', { name: 'Create a key' }).click()

      // THEN: the key is shown once, and it is his
      await expect(page.getByText(/Copy this key now/)).toBeVisible()
      const after = await page.request.get(`${url()}/api/auth/api-key/list`)
      expect(((await after.json()) as { apiKeys: readonly unknown[] }).apiKeys).toHaveLength(1)
    }
  )
})

test.describe('US-TEMPLATE-PROJECTS-001: starting empty, and bringing a Notion workspace', () => {
  test(
    'APP-TEMPLATE-PROJECTS-010: the --no-demo scaffold validates, boots, says each table is empty, and keeps its wiki',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      test.setTimeout(180_000)
      // GIVEN: the template scaffolded with sovrium init --template projects --no-demo
      // WHEN: it is validated and started, and the admin opens its pages
      // THEN: no seed, it validates, each table shows its empty message, Home says
      // what fills each list, and the wiki is there
      await expectEmptyScaffoldGuides(page)
    }
  )

  test(
    'APP-TEMPLATE-PROJECTS-011: a Notion database imported under a prefix and a Notion HTML export land in the empty scaffold',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      test.setTimeout(300_000)
      // GIVEN: the --no-demo scaffold, a database served by the fake vendor, and the
      // pinned Notion HTML export packed as a ZIP
      // WHEN: sovrium import fetch notion:<id>, sovrium import <snapshot> --prefix notion_
      // --write --apply --pages, then sovrium import <zip> --write, then the app starts
      // THEN: it validates, /notion_projects lists the three fetched projects, an imported
      // page renders, and the template's own projects table is still empty
      await expectNotionWorkspaceLands(page)
    }
  )

  // Needs a capability: `init --from` has no prefix, and the Notion database is
  // named Projects like the template's own table (DEC-1285)
  test.fixme(
    'APP-TEMPLATE-PROJECTS-012: sovrium init --from notion:<databaseId> lands a database named like a template table in the scaffold',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      test.setTimeout(300_000)
      // GIVEN: a Notion database named Projects, served by the fake vendor
      const vendor = await startImportVendorServer()
      const parent = await mkdtemp(join(tmpdir(), 'sovrium-projects-init-from-'))
      const dir = join(parent, 'app')
      try {
        // WHEN: the app is started from it in one command
        const run = await captureCliCommand('init', [dir, '--from', NOTION_SOURCE], {
          env: { ...vendor.env, NOTION_TOKEN },
          timeout: 180_000,
        })

        // THEN: it succeeds, the database lands beside the template's own projects
        // table under a name of its own, with its records and a page
        expect(run.exitCode, `${run.stdout}\n${run.stderr}`).toBe(0)
        const files = await listFiles(dir)
        const config = files
          .filter((f) => f === 'app.yaml' || (f.startsWith('config/') && f.endsWith('.yaml')))
          .map((f) => readFileSync(join(dir, f), 'utf-8'))
          .join('\n')
        expect(config).toMatch(/name: projects\b/)
        expect(config).toMatch(/name: notion_projects\b/)
        expect(config).toMatch(/path: \/notion_projects\b/)
        expect(files.some((f) => f.startsWith('seed/import/notion_projects.'))).toBe(true)
        const validated = await captureCliCommand('validate', [join(dir, 'app.yaml')], {
          timeout: 60_000,
        })
        expect(validated.exitCode, validated.stderr).toBe(0)
      } finally {
        await rm(parent, { recursive: true, force: true })
        await vendor.close()
      }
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
    'APP-TEMPLATE-PROJECTS-REGRESSION: the Larkspur Labs storyline runs end to end, then starts empty and imports a Notion workspace',
    { tag: ['@regression', '@domain:templates'] },
    async ({ page }) => {
      test.setTimeout(720_000)

      await test.step('APP-TEMPLATE-PROJECTS-001: validates, and guards its pages', async () => {
        await expectValidatesAndGuardsItsPages(page, url())
      })

      await test.step('APP-TEMPLATE-PROJECTS-002: Ama signs in to Home', async () => {
        await expectSignsInToHome(page, url(), AMA)
      })

      await test.step('APP-TEMPLATE-PROJECTS-004: a project drawer lists its tasks', async () => {
        await expectProjectDrawerListsItsTasks(page, url())
      })

      await test.step('APP-TEMPLATE-PROJECTS-009: Connect your AI', async () => {
        await expectConnectYourAi(page, url())
      })

      await test.step('APP-TEMPLATE-PROJECTS-003: the wiki page tree', async () => {
        await expectWikiPageTree(page, url())
      })

      await test.step('APP-TEMPLATE-PROJECTS-007: search finds a record', async () => {
        await expectSearchFindsRecords(page, url())
      })

      await test.step('APP-TEMPLATE-PROJECTS-006: each reader sees their own tasks', async () => {
        await expectMyTasksAreTheReaders(page, url())
      })

      // The writes come last on the seeded app; each one puts the seed back
      await test.step('APP-TEMPLATE-PROJECTS-005: a task done moves the progress', async () => {
        await expectProgressMovesWithATask(page, url())
      })

      await test.step('APP-TEMPLATE-PROJECTS-008: only an admin deletes', async () => {
        await expectOnlyAnAdminDeletes(url())
      })

      // Reboot: the empty scaffold, its own server
      await test.step('APP-TEMPLATE-PROJECTS-010: the --no-demo scaffold starts empty', async () => {
        await expectEmptyScaffoldGuides(page)
      })

      // Reboot: the empty scaffold again, with a Notion workspace imported into it
      await test.step('APP-TEMPLATE-PROJECTS-011: a Notion workspace lands', async () => {
        await expectNotionWorkspaceLands(page)
      })
    }
  )
})
