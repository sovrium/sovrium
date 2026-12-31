/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { request as httpRequest } from 'node:http'
import { test, expect } from '@/specs/fixtures'
import { TEST_INTERNAL_SCHEDULER_TOKEN } from '@/specs/fixtures/test-constants'
import type { Locator, Page } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for a reader's kept grid arrangement
 *
 * Source: docs/user-stories/as-end-user/pages/data-components/view-state.md
 * User Story: US-PAGES-DATA-COMPONENTS-VIEW-STATE
 * Wire contract: src/domain/models/api/tables/view-state.ts
 *
 * A signed-in reader's arrangement of a grid (its columns shown, their order
 * and widths, its row height, grouping, sort and page size) is kept for her and
 * restored, already drawn, on her next visit. Filters and the search term are
 * not kept. A visitor without an account keeps his arrangement for the visit.
 *
 * One config serves every criterion, so the regression boots once.
 */

/** The task grid's key: its page's declared path and its `id`. */
const TASK_GRID_KEY = '/tasks#task-grid'
/** The archive grid's key, on a second page. */
const ARCHIVE_GRID_KEY = '/archive#archive-grid'
/** The planning grid's key, on the page only a planner opens. */
const PLANNING_GRID_KEY = '/planning#planning-grid'

/** The address of one key's arrangement: the key is one URL-encoded segment. */
const stateUrl = (key: string): string => `/api/view-state/${encodeURIComponent(key)}`

const TASK_COLUMNS = [
  { field: 'title', label: 'Title' },
  { field: 'status', label: 'Status' },
  { field: 'priority', label: 'Priority' },
  { field: 'due', label: 'Due' },
  { field: 'budget', label: 'Budget' },
] as const

/**
 * A team's task register: 60 tasks in a grid paging by 25, readable by anyone,
 * whose budget only an admin reads; a second page lists the same tasks behind
 * a search box; a third holds an archive grid; a fourth, the planning board,
 * opens only to a planner, a role a reader holds through her assignment to a
 * project rather than through her account.
 */
const tasksApp = {
  name: 'view-state-app',
  auth: {
    strategies: [{ type: 'emailAndPassword' }],
    roles: [{ name: 'planner' }],
    scopeTables: ['projects'],
  },
  tables: [
    {
      name: 'projects',
      primaryKey: { type: 'text', field: 'id' },
      fields: [{ name: 'name', type: 'single-line-text', required: true }],
    },
    {
      name: 'tasks',
      permissions: { read: 'all', fields: [{ field: 'budget', read: ['admin'] }] },
      fields: [
        { name: 'title', type: 'single-line-text', required: true },
        { name: 'status', type: 'single-select', options: ['todo', 'doing', 'done'] },
        { name: 'priority', type: 'integer' },
        { name: 'due', type: 'date' },
        { name: 'budget', type: 'number' },
      ],
    },
    {
      // Shaped like a CRM's accounts table: its default view sorts by name
      // and names no columns, so it opens with every column of the grid.
      name: 'companies',
      permissions: { read: 'all' },
      fields: [
        { name: 'name', type: 'single-line-text', required: true },
        { name: 'industry', type: 'single-select', options: ['Retail', 'Hospitality'] },
        { name: 'city', type: 'single-line-text' },
        { name: 'website', type: 'url' },
      ],
      views: [
        {
          id: 'all_companies',
          name: 'All companies',
          isDefault: true,
          sorts: [{ field: 'name', direction: 'asc' }],
        },
        {
          id: 'by_industry',
          name: 'By industry',
          sorts: [{ field: 'name', direction: 'asc' }],
          groupBy: { field: 'industry' },
        },
      ],
    },
    {
      // A contact list whose default view shows only the name and the email.
      name: 'people',
      permissions: { read: 'all' },
      fields: [
        { name: 'name', type: 'single-line-text', required: true },
        { name: 'email', type: 'email' },
        { name: 'phone', type: 'phone-number' },
      ],
      views: [
        {
          id: 'reachable',
          name: 'Reachable',
          isDefault: true,
          fields: ['name', 'email'],
          sorts: [{ field: 'name', direction: 'asc' }],
        },
      ],
    },
  ],
  pages: [
    {
      name: 'tasks',
      path: '/tasks',
      meta: { lang: 'en-US', title: 'Tasks', description: 'The team task register' },
      components: [
        {
          type: 'table',
          props: { id: 'task-grid' },
          dataSource: { table: 'tasks' },
          columns: TASK_COLUMNS,
          pagination: { pageSize: 25 },
        },
      ],
    },
    {
      name: 'search-tasks',
      path: '/search-tasks',
      meta: { lang: 'en-US', title: 'Find a task', description: 'Search the task register' },
      components: [
        {
          type: 'search-input',
          placeholder: 'Search tasks',
          publishes: { bindTo: 'finder', param: 'q' },
        },
        {
          type: 'table',
          props: { id: 'finder-grid' },
          dataSource: { table: 'tasks', bindTo: 'finder', sharedFilter: {} },
          columns: TASK_COLUMNS,
          pagination: { pageSize: 25 },
        },
      ],
    },
    {
      name: 'archive',
      path: '/archive',
      meta: { lang: 'en-US', title: 'Archive', description: 'Closed tasks' },
      components: [
        {
          type: 'table',
          props: { id: 'archive-grid' },
          dataSource: { table: 'tasks' },
          columns: TASK_COLUMNS,
          pagination: { pageSize: 25 },
        },
      ],
    },
    {
      name: 'planning',
      path: '/planning',
      access: ['planner'],
      meta: { lang: 'en-US', title: 'Planning', description: 'The planning board' },
      components: [
        {
          type: 'table',
          props: { id: 'planning-grid' },
          dataSource: { table: 'tasks' },
          columns: TASK_COLUMNS,
          pagination: { pageSize: 25 },
        },
      ],
    },
    {
      // The accounts grid as a CRM page lays it out: nested in the page's
      // frame, named by no id (its key is its table and rank), its first
      // column frozen, its rows numbered, opening on the table's default view.
      name: 'companies',
      path: '/companies',
      meta: { lang: 'en-US', title: 'Companies', description: 'Every account' },
      components: [
        {
          type: 'container',
          children: [
            {
              type: 'container',
              children: [
                {
                  type: 'table',
                  showRowNumbers: true,
                  dataSource: { table: 'companies' },
                  columns: [
                    { field: 'name', label: 'Company', frozen: true },
                    { field: 'industry', label: 'Industry' },
                    { field: 'city', label: 'City' },
                    { field: 'website', label: 'Website' },
                  ],
                  pagination: { pageSize: 50 },
                },
              ],
            },
          ],
        },
      ],
    },
    {
      name: 'people',
      path: '/people',
      meta: { lang: 'en-US', title: 'People', description: 'Every contact' },
      components: [
        {
          type: 'table',
          dataSource: { table: 'people' },
          columns: [
            { field: 'name', label: 'Name' },
            { field: 'email', label: 'Email' },
            { field: 'phone', label: 'Phone' },
          ],
        },
      ],
    },
  ],
} as const

/** The accounts grid's key: it declares no id, so its table and rank name it. */
const COMPANY_GRID_KEY = '/companies#companies@1'
/** The contact grid's key. */
const PEOPLE_GRID_KEY = '/people#people@1'

const SEED_COMPANIES = `INSERT INTO companies (name, industry, city, website) VALUES
  ('Fernhill Bakery', 'Retail', 'Bristol', 'https://fernhill.example'),
  ('Harbour Café', 'Hospitality', 'Plymouth', 'https://harbour.example'),
  ('Linden Grocers', 'Retail', 'Bath', 'https://linden.example')`

const SEED_PEOPLE = `INSERT INTO people (name, email, phone) VALUES
  ('Ada Brook', 'ada@fernhill.example', '+44 117 496 0001'),
  ('Ben Carver', 'ben@harbour.example', '+44 1632 960002')`

/** The grid of a page holding one grid, wherever it sits in the page. */
const onlyGrid = (page: Page): Locator => page.locator('table').first()

/** The Views group a grid over a table with views draws above its rows. */
const viewsGroup = (page: Page): Locator => page.getByRole('group', { name: 'Views' })

/**
 * Task 001..Task 060: due one day apart from 2026-12-01, so a sort by due date
 * descending puts Task 060 first where insertion order puts Task 001 first.
 */
const SEED_60_TASKS = `INSERT INTO tasks (title, status, priority, due, budget)
  SELECT 'Task ' || lpad(g::text, 3, '0'),
         (ARRAY['todo', 'doing', 'done'])[1 + g % 3],
         g % 5,
         DATE '2026-12-01' + g,
         1000 + g * 10
  FROM generate_series(1, 60) AS g`

const ALICE = { email: 'alice@tasks.example', password: 'AlicePass123!', name: 'Alice Martin' }
const BOB = { email: 'bob@tasks.example', password: 'BobPass123!', name: 'Bob Laurent' }
const DANA = { email: 'dana@tasks.example', password: 'DanaPass123!', name: 'Dana Roux' }

/** Make `userId` a planner through her assignment to the Website relaunch project. */
const assignPlanner = (userId: string): readonly string[] => [
  "INSERT INTO projects (id, name) VALUES ('p1', 'Website relaunch')",
  `INSERT INTO system.user_access (user_id, table_slug, record_ids, role) VALUES ('${userId}', 'projects', ARRAY['p1'], 'planner')`,
]

/**
 * Send `body` to `url` as a `PUT` with no `Content-Length`: Node's client then
 * streams it in chunks, so the server cannot know its size before reading it.
 * Answers the response status.
 */
async function putChunked(page: Page, url: string, body: string): Promise<number> {
  const target = new URL(url, page.url())
  const cookie = (await page.context().cookies(target.origin))
    .map(({ name, value }) => `${name}=${value}`)
    .join('; ')
  const bytes = Buffer.from(body)
  return new Promise((resolve, reject) => {
    const outgoing = httpRequest(
      target,
      { method: 'PUT', headers: { 'Content-Type': 'application/json', Cookie: cookie } },
      (response) => {
        response.resume()
        resolve(response.statusCode ?? 0)
      }
    )
    // A server that refuses early may close the socket before the last chunk.
    outgoing.on('error', (error) => (outgoing.writableEnded ? undefined : reject(error)))
    for (let offset = 0; offset < bytes.length; offset += 2048) {
      outgoing.write(bytes.subarray(offset, offset + 2048))
    }
    outgoing.end()
  })
}

/** The grid's body rows. */
const gridRows = (page: Page, id: string): Locator => page.locator(`#${id} tbody tr`)

/** The grid's bottom bar: its range, its pager, its page size and its view controls. */
const bottomBar = (page: Page): Locator => page.locator('nav[data-slot="data-table-pagination"]')

/** The heading of one column of the live grid. */
const header = (page: Page, label: string): Locator =>
  page.getByRole('columnheader', { name: label })

/**
 * The live grid's column headings, in the order drawn: each heading's text,
 * less the sort glyph a sortable heading draws beside it (`aria-hidden`).
 */
const headingOrder = (page: Page, id: string): Promise<readonly string[]> =>
  page.locator(`#${id} thead th`).evaluateAll((cells) =>
    cells.map((cell) => {
      const copy = cell.cloneNode(true) as Element
      copy.querySelectorAll('[aria-hidden="true"]').forEach((glyph) => glyph.remove())
      return (copy.textContent ?? '').trim()
    })
  )

/** Every request the page sends to the arrangement routes from now on. */
function watchViewState(page: Page): () => readonly { method: string; body: string | null }[] {
  const seen: { method: string; body: string | null }[] = []
  page.on('request', (request) => {
    if (new URL(request.url()).pathname.startsWith('/api/view-state/')) {
      seen.push({ method: request.method(), body: request.postData() })
    }
  })
  return () => [...seen]
}

/** Wait for the grid's save of the arrangement and return what it stored. */
async function nextSave(page: Page): Promise<Record<string, unknown>> {
  const request = await page.waitForRequest(
    (candidate) =>
      candidate.method() === 'PUT' &&
      new URL(candidate.url()).pathname.startsWith('/api/view-state/')
  )
  const response = await request.response()
  expect(response?.status()).toBe(200)
  return (request.postDataJSON() as { state: Record<string, unknown> }).state
}

/** Open one of the bottom bar's view menus. */
async function openBarMenu(page: Page, name: 'Group by' | 'Hide fields' | 'Row height') {
  await bottomBar(page).getByRole('button', { name, exact: true }).click()
  const menu = page.getByRole('menu', { name, exact: true })
  await expect(menu).toBeVisible()
  return menu
}

test.describe('US-PAGES-DATA-COMPONENTS-VIEW-STATE: A grid comes back as the reader left it', () => {
  // ── @spec tests ──────────────────────────────────────────────────────────

  test(
    'APP-VIEW-STATE-001: a signed-in reader who hides a column, sorts by a date and chooses 50 rows per page finds the grid exactly so after a reload',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedUser }) => {
      // GIVEN: Alice, signed in, on the task register as its author arranged it
      await startServerWithSchema(tasksApp)
      await executeQuery(SEED_60_TASKS)
      await createAuthenticatedUser(ALICE)
      await page.goto('/tasks')
      await expect(gridRows(page, 'task-grid').first()).toContainText('Task 001')

      // WHEN: she hides Priority, sorts by Due, newest first, and asks for 50 rows a page
      const hide = await openBarMenu(page, 'Hide fields')
      await hide.getByRole('menuitemcheckbox', { name: 'Priority', exact: true }).click()
      await page.keyboard.press('Escape')
      await header(page, 'Due').click()
      await header(page, 'Due').click()
      await expect(gridRows(page, 'task-grid').first()).toContainText('Task 060')
      const saved = nextSave(page)
      await bottomBar(page).getByRole('combobox', { name: 'Page size' }).selectOption('50')
      await expect(bottomBar(page)).toContainText('1–50 of 60')
      await saved

      // AND: she reloads the page
      await page.reload()

      // THEN: the grid is the one she left: Priority hidden, newest due first, 50 a page
      await expect(gridRows(page, 'task-grid').first()).toContainText('Task 060')
      await expect(header(page, 'Priority')).toHaveCount(0)
      await expect(bottomBar(page)).toContainText('1–50 of 60')
      await expect(bottomBar(page).getByRole('combobox', { name: 'Page size' })).toHaveValue('50')
    }
  )

  test(
    'APP-VIEW-STATE-002: three quick changes are stored in one request, half a second after the last, carrying the whole arrangement',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedUser }) => {
      // GIVEN: Alice on the task register, every arrangement request watched
      await startServerWithSchema(tasksApp)
      await executeQuery(SEED_60_TASKS)
      await createAuthenticatedUser(ALICE)
      await page.goto('/tasks')
      await expect(gridRows(page, 'task-grid').first()).toContainText('Task 001')
      const seen = watchViewState(page)

      // WHEN: she sorts by Due, again by Due, then by Title, in quick succession
      await header(page, 'Due').click()
      await header(page, 'Due').click()
      await header(page, 'Title').click()
      const lastChange = Date.now()

      // THEN: one request stores the arrangement, no sooner than ~500 ms after the last change
      const request = await page.waitForRequest(
        (candidate) =>
          candidate.method() === 'PUT' &&
          new URL(candidate.url()).pathname === stateUrl(TASK_GRID_KEY)
      )
      expect(Date.now() - lastChange).toBeGreaterThanOrEqual(450)
      expect((request.postDataJSON() as { state: { sort: unknown } }).state.sort).toEqual([
        { field: 'title', direction: 'asc' },
      ])

      // AND: no second request follows the burst
      await page.waitForTimeout(1000)
      expect(seen().filter((entry) => entry.method === 'PUT')).toHaveLength(1)
    }
  )

  test(
    "APP-VIEW-STATE-003: another reader opening the same page sees the author's arrangement, not hers",
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedUser, signOut }) => {
      // GIVEN: Alice keeps the register sorted by Due, newest first, 50 a page, Priority hidden
      await startServerWithSchema(tasksApp)
      await executeQuery(SEED_60_TASKS)
      await createAuthenticatedUser(ALICE)
      const stored = await page.request.put(stateUrl(TASK_GRID_KEY), {
        data: {
          state: {
            sort: [{ field: 'due', direction: 'desc' }],
            pageSize: 50,
            columnVisibility: { priority: false },
          },
        },
      })
      expect(stored.status()).toBe(200)
      // Her own page shows it: the arrangement is applied at all
      await page.goto('/tasks')
      await expect(gridRows(page, 'task-grid').first()).toContainText('Task 060')

      // WHEN: Bob signs in and opens the same page
      await signOut()
      await createAuthenticatedUser(BOB)
      await page.goto('/tasks')

      // THEN: he sees the author's arrangement
      await expect(gridRows(page, 'task-grid').first()).toContainText('Task 001')
      await expect(header(page, 'Priority')).toBeVisible()
      await expect(bottomBar(page)).toContainText('1–25 of 60')
    }
  )

  test(
    'APP-VIEW-STATE-004: a kept column order and width are already on the served page, and no request asks for them',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, browser, startServerWithSchema, executeQuery, createAuthenticatedUser }) => {
      // GIVEN: Alice keeps Due first, then Title widened to 320 px, then Status, and Priority hidden
      await startServerWithSchema(tasksApp)
      await executeQuery(SEED_60_TASKS)
      await createAuthenticatedUser(ALICE)
      const stored = await page.request.put(stateUrl(TASK_GRID_KEY), {
        data: {
          state: {
            columnOrder: ['due', 'title', 'status', 'priority'],
            columnVisibility: { priority: false },
            columnSizing: { title: 320 },
          },
        },
      })
      expect(stored.status()).toBe(200)

      // WHEN: the page is opened with no script at all, as her browser first receives it
      await page.goto('/tasks')
      const origin = new URL(page.url()).origin
      const noScript = await browser.newContext({ javaScriptEnabled: false })
      await noScript.addCookies(await page.context().cookies())
      const served = await noScript.newPage()
      await served.goto(`${origin}/tasks`)

      // THEN: the served page already draws her columns, in her order, Priority left out
      const servedHeadings = await served
        .locator('[data-slot="table-header"] [data-slot="table-head"]')
        .allTextContents()
      expect(servedHeadings.slice(0, 3).map((text) => text.trim())).toEqual([
        'Due',
        'Title',
        'Status',
      ])
      expect(servedHeadings.map((text) => text.trim())).not.toContain('Priority')
      await noScript.close()

      // WHEN: she opens the page with its scripts, every arrangement request watched
      const seen = watchViewState(page)
      await page.goto('/tasks')
      await expect(gridRows(page, 'task-grid').first()).toContainText('Task 001')

      // THEN: the mounted grid keeps her order and her width
      expect((await headingOrder(page, 'task-grid')).slice(0, 3)).toEqual([
        'Due',
        'Title',
        'Status',
      ])
      const titleBox = await header(page, 'Title').boundingBox()
      expect(titleBox?.width ?? 0).toBeGreaterThanOrEqual(318)

      // AND: no request asked for the arrangement: it came with the page
      expect(seen()).toEqual([])
    }
  )

  test(
    "APP-VIEW-STATE-005: Reset view returns the grid to the author's arrangement and forgets the kept one",
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedUser }) => {
      // GIVEN: Alice's kept arrangement: newest due first, Priority hidden
      await startServerWithSchema(tasksApp)
      await executeQuery(SEED_60_TASKS)
      await createAuthenticatedUser(ALICE)
      const stored = await page.request.put(stateUrl(TASK_GRID_KEY), {
        data: {
          state: {
            sort: [{ field: 'due', direction: 'desc' }],
            columnVisibility: { priority: false },
          },
        },
      })
      expect(stored.status()).toBe(200)
      await page.goto('/tasks')
      await expect(gridRows(page, 'task-grid').first()).toContainText('Task 060')
      const seen = watchViewState(page)

      // WHEN: she chooses Reset view
      await bottomBar(page).getByRole('button', { name: 'Reset view', exact: true }).click()

      // THEN: the grid is the author's again, at once
      await expect(gridRows(page, 'task-grid').first()).toContainText('Task 001')
      await expect(header(page, 'Priority')).toBeVisible()

      // AND: the kept arrangement is forgotten
      await expect.poll(() => seen().map((entry) => entry.method)).toContain('DELETE')
      expect((await page.request.get(stateUrl(TASK_GRID_KEY))).status()).toBe(404)
      await page.reload()
      await expect(gridRows(page, 'task-grid').first()).toContainText('Task 001')
      await expect(header(page, 'Priority')).toBeVisible()
    }
  )

  test(
    'APP-VIEW-STATE-006: a kept arrangement naming a column the grid no longer draws loads the remaining columns in her order',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedUser }) => {
      // GIVEN: Alice's kept arrangement names `legacy_code`, a column the grid does not draw
      await startServerWithSchema(tasksApp)
      await executeQuery(SEED_60_TASKS)
      await createAuthenticatedUser(ALICE)
      const stored = await page.request.put(stateUrl(TASK_GRID_KEY), {
        data: {
          state: {
            columnOrder: ['legacy_code', 'due', 'title'],
            columnVisibility: { legacy_code: true },
            columnSizing: { legacy_code: 200 },
            sort: [{ field: 'legacy_code', direction: 'desc' }],
          },
        },
      })
      expect(stored.status()).toBe(200)

      // WHEN: she opens the page
      await page.goto('/tasks')

      // THEN: the grid draws its own columns, hers first in her order, and nothing fails
      await expect(gridRows(page, 'task-grid').first()).toContainText('Task 001')
      expect((await headingOrder(page, 'task-grid')).slice(0, 2)).toEqual(['Due', 'Title'])
      await expect(page.getByRole('columnheader', { name: /legacy/i })).toHaveCount(0)
      await expect(page.getByRole('alert')).toHaveCount(0)
      await expect(bottomBar(page)).toContainText('1–25 of 60')
    }
  )

  test(
    'APP-VIEW-STATE-007: a kept arrangement showing a column whose field the reader may not read does not draw it',
    { tag: ['@spec', '@domain:pages'] },
    async ({
      page,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedUser,
      createAuthenticatedAdmin,
      signOut,
    }) => {
      // GIVEN: Alice, a member, keeps Budget shown and first, and sorted by it
      await startServerWithSchema(tasksApp)
      await executeQuery(SEED_60_TASKS)
      await createAuthenticatedUser(ALICE)
      const stored = await page.request.put(stateUrl(TASK_GRID_KEY), {
        data: {
          state: {
            columnOrder: ['budget', 'title', 'due'],
            columnVisibility: { budget: true },
            sort: [{ field: 'budget', direction: 'desc' }],
          },
        },
      })
      expect(stored.status()).toBe(200)

      // WHEN: she opens the page
      await page.goto('/tasks')

      // THEN: Budget is not drawn, nor sorted by; the rest of her order holds
      await expect(gridRows(page, 'task-grid').first()).toContainText('Task 001')
      await expect(header(page, 'Budget')).toHaveCount(0)
      expect((await headingOrder(page, 'task-grid')).slice(0, 2)).toEqual(['Title', 'Due'])
      await expect(page.getByText('1600')).toHaveCount(0)

      // AND: an admin, who reads budgets, is drawn the column on the same page
      await signOut()
      await createAuthenticatedAdmin({ email: 'claire@tasks.example', password: 'ClairePass123!' })
      await page.goto('/tasks')
      await expect(header(page, 'Budget')).toBeVisible()
    }
  )

  test(
    'APP-VIEW-STATE-008: a search term the reader typed is gone after a reload and was never stored, while her sort is kept',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedUser }) => {
      // GIVEN: Alice on the searchable task list
      await startServerWithSchema(tasksApp)
      await executeQuery(SEED_60_TASKS)
      await createAuthenticatedUser(ALICE)
      await page.goto('/search-tasks')
      await expect(gridRows(page, 'finder-grid').first()).toContainText('Task 001')
      const seen = watchViewState(page)

      // WHEN: she searches "Task 05" and sorts the matches by Due, newest first
      await page.getByPlaceholder('Search tasks').fill('Task 05')
      await expect(gridRows(page, 'finder-grid')).toHaveCount(10)
      const saved = nextSave(page)
      await header(page, 'Due').click()
      await header(page, 'Due').click()
      await expect(gridRows(page, 'finder-grid').first()).toContainText('Task 059')
      await saved

      // THEN: what was stored carries her sort and nothing of her search
      const bodies = seen()
        .map((entry) => entry.body ?? '')
        .join('\n')
      expect(bodies).toContain('"due"')
      expect(bodies).not.toContain('Task 05')

      // WHEN: she reloads the page
      await page.reload()

      // THEN: the search box is empty and the whole list is back, sorted her way
      await expect(page.getByPlaceholder('Search tasks')).toHaveValue('')
      await expect(gridRows(page, 'finder-grid').first()).toContainText('Task 060')
      await expect(bottomBar(page)).toContainText('1–25 of 60')
    }
  )

  test(
    "APP-VIEW-STATE-009: a visitor without an account who rearranges a grid and reloads finds the author's arrangement, and nothing was sent for him",
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a visitor, not signed in, on the public task register
      await startServerWithSchema(tasksApp)
      await executeQuery(SEED_60_TASKS)
      const seen = watchViewState(page)
      await page.goto('/tasks')
      await expect(gridRows(page, 'task-grid').first()).toContainText('Task 001')

      // WHEN: he sorts by Due, newest first, and asks for 50 rows a page
      await header(page, 'Due').click()
      await header(page, 'Due').click()
      await bottomBar(page).getByRole('combobox', { name: 'Page size' }).selectOption('50')
      await expect(gridRows(page, 'task-grid').first()).toContainText('Task 060')

      // THEN: no arrangement was sent, and no Reset view is offered to him
      await page.waitForTimeout(1000)
      expect(seen()).toEqual([])
      await expect(bottomBar(page).getByRole('button', { name: 'Reset view' })).toHaveCount(0)

      // WHEN: he reloads the page
      await page.reload()

      // THEN: the author's arrangement is back
      await expect(gridRows(page, 'task-grid').first()).toContainText('Task 001')
      await expect(bottomBar(page)).toContainText('1–25 of 60')
      expect(seen()).toEqual([])
    }
  )

  test(
    "APP-VIEW-STATE-010: the arrangement routes answer 404 for a key with nothing kept or naming no grid, 401 with no session, and never another reader's arrangement",
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, createAuthenticatedUser, signOut }) => {
      // GIVEN: Alice, signed in, keeping nothing yet
      await startServerWithSchema(tasksApp)
      await createAuthenticatedUser(ALICE)

      // WHEN: she asks for an arrangement she does not keep
      const nothing = await page.request.get(stateUrl(TASK_GRID_KEY))

      // THEN: 404
      expect(nothing.status()).toBe(404)

      // WHEN: she stores one, then reads it back
      const put = await page.request.put(stateUrl(TASK_GRID_KEY), {
        data: { state: { pageSize: 50, sort: [{ field: 'due', direction: 'desc' }] } },
      })
      const got = await page.request.get(stateUrl(TASK_GRID_KEY))

      // THEN: both answer the key, the state and when it was stored, never to be cached
      expect(put.status()).toBe(200)
      expect(got.status()).toBe(200)
      const body = (await got.json()) as Record<string, unknown>
      expect(body['key']).toBe(TASK_GRID_KEY)
      expect(body['state']).toEqual({ pageSize: 50, sort: [{ field: 'due', direction: 'desc' }] })
      expect(typeof body['updatedAt']).toBe('string')
      expect(got.headers()['cache-control']).toContain('no-store')
      expect(got.headers()['cache-control']).toContain('private')

      // WHEN: she stores an arrangement for a grid the page does not have, or a page the app does not have
      const noGrid = await page.request.put(stateUrl('/tasks#no-such-grid'), {
        data: { state: { pageSize: 50 } },
      })
      const noPage = await page.request.put(stateUrl('/nowhere#task-grid'), {
        data: { state: { pageSize: 50 } },
      })

      // THEN: both are answered as nothing to store against
      expect(noGrid.status()).toBe(404)
      expect(noPage.status()).toBe(404)

      // WHEN: Bob asks for the same key
      await signOut()
      await createAuthenticatedUser(BOB)
      const bobs = await page.request.get(stateUrl(TASK_GRID_KEY))

      // THEN: 404, and nothing of Alice's arrangement
      expect(bobs.status()).toBe(404)
      expect(await bobs.text()).not.toContain('"pageSize"')

      // WHEN: a caller with no session asks, stores or forgets
      await signOut()
      const anonymousGet = await page.request.get(stateUrl(TASK_GRID_KEY))
      const anonymousPut = await page.request.put(stateUrl(TASK_GRID_KEY), {
        data: { state: { pageSize: 25 } },
      })
      const anonymousDelete = await page.request.delete(stateUrl(TASK_GRID_KEY))

      // THEN: 401 each time
      expect(anonymousGet.status()).toBe(401)
      expect(anonymousPut.status()).toBe(401)
      expect(anonymousDelete.status()).toBe(401)
    }
  )

  test(
    'APP-VIEW-STATE-011: an arrangement over 16 KiB is refused with 413 and one outside the kept shape with 400, and the kept one stays',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, createAuthenticatedUser }) => {
      // GIVEN: Alice keeps 50 rows a page
      await startServerWithSchema(tasksApp)
      await createAuthenticatedUser(ALICE)
      const kept = await page.request.put(stateUrl(TASK_GRID_KEY), {
        data: { state: { pageSize: 50 } },
      })
      expect(kept.status()).toBe(200)

      // WHEN: she sends an order of 200 column names of 100 characters each: within the
      // shape's bounds, but about 20 KiB of body
      const columnOrder = Array.from(
        { length: 200 },
        (_, index) => `column_${String(index).padStart(3, '0')}_${'x'.repeat(89)}`
      )
      const oversized = await page.request.put(stateUrl(TASK_GRID_KEY), {
        data: { state: { columnOrder } },
      })

      // THEN: 413
      expect(oversized.status()).toBe(413)

      // WHEN: she sends a filter, a search term, or a page size over 100
      const withFilter = await page.request.put(stateUrl(TASK_GRID_KEY), {
        data: { state: { filter: [{ field: 'status', operator: 'equals', value: 'done' }] } },
      })
      const withSearch = await page.request.put(stateUrl(TASK_GRID_KEY), {
        data: { state: { search: 'invoice' } },
      })
      const tooLarge = await page.request.put(stateUrl(TASK_GRID_KEY), {
        data: { state: { pageSize: 500 } },
      })

      // THEN: 400 each time
      expect(withFilter.status()).toBe(400)
      expect(withSearch.status()).toBe(400)
      expect(tooLarge.status()).toBe(400)

      // AND: the arrangement she kept is still the one answered
      const after = (await (await page.request.get(stateUrl(TASK_GRID_KEY))).json()) as {
        readonly state: unknown
      }
      expect(after.state).toEqual({ pageSize: 50 })
    }
  )

  test(
    'APP-VIEW-STATE-012: every kept arrangement is in the account export, and none is left once the account is erased',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedUser, signOut }) => {
      // GIVEN: Bob keeps one arrangement; Alice keeps two, on two pages
      await startServerWithSchema(tasksApp)
      await createAuthenticatedUser(BOB)
      expect(
        (
          await page.request.put(stateUrl(TASK_GRID_KEY), { data: { state: { pageSize: 100 } } })
        ).status()
      ).toBe(200)
      await signOut()
      const { user: alice } = await createAuthenticatedUser(ALICE)
      expect(
        (
          await page.request.put(stateUrl(TASK_GRID_KEY), {
            data: { state: { sort: [{ field: 'due', direction: 'desc' }] } },
          })
        ).status()
      ).toBe(200)
      expect(
        (
          await page.request.put(stateUrl(ARCHIVE_GRID_KEY), {
            data: { state: { rowHeight: 'tall' } },
          })
        ).status()
      ).toBe(200)

      // WHEN: she exports her account data
      const exported = (await (await page.request.get('/api/account/export')).json()) as {
        readonly viewStates: readonly {
          readonly key: string
          readonly state: unknown
          readonly updatedAt: string
        }[]
      }

      // THEN: both of her arrangements are there, and none of Bob's
      const byKey = Object.fromEntries(exported.viewStates.map((entry) => [entry.key, entry.state]))
      expect(byKey).toEqual({
        [TASK_GRID_KEY]: { sort: [{ field: 'due', direction: 'desc' }] },
        [ARCHIVE_GRID_KEY]: { rowHeight: 'tall' },
      })

      // WHEN: her account is erased (scheduled, its grace window passed, the sweep run)
      const scheduled = await page.request.post('/api/account/delete', {
        data: { confirm: true },
      })
      expect(scheduled.status()).toBe(202)
      await executeQuery(
        `UPDATE auth."user" SET "scheduledErasureAt" = now() - INTERVAL '1 day' WHERE id = $1`,
        [alice.id]
      )
      const purged = await page.request.post('/api/account/purge-due', {
        headers: { 'X-Internal-Scheduler-Token': TEST_INTERNAL_SCHEDULER_TOKEN },
      })
      expect(purged.status()).toBe(200)

      // THEN: none of her arrangements is left, and Bob's is untouched
      const hers = await executeQuery(
        'SELECT count(*)::int AS n FROM system.user_view_state WHERE user_id = $1',
        [alice.id]
      )
      expect(hers.rows[0]?.n).toBe(0)
      const all = await executeQuery('SELECT count(*)::int AS n FROM system.user_view_state')
      expect(all.rows[0]?.n).toBe(1)
    }
  )

  test(
    'APP-VIEW-STATE-013: a reader who opens a page only through a role she holds by assignment finds her grid arrangement kept after a reload',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedUser, signOut }) => {
      // GIVEN: Dana, a member whose planner role comes only from her assignment to a project
      await startServerWithSchema(tasksApp)
      await executeQuery(SEED_60_TASKS)
      const { user: dana } = await createAuthenticatedUser(DANA)
      await executeQuery([...assignPlanner(dana.id)])
      // The planning board is drawn for her: the role admits her to the page
      await page.goto('/planning')
      await expect(gridRows(page, 'planning-grid').first()).toContainText('Task 001')

      // WHEN: she sorts the board by Due, newest first
      const saved = nextSave(page)
      await header(page, 'Due').click()
      await header(page, 'Due').click()
      await expect(gridRows(page, 'planning-grid').first()).toContainText('Task 060')

      // THEN: her arrangement is stored (200, not refused as a grid she cannot open)
      expect(await saved).toEqual(
        expect.objectContaining({ sort: [{ field: 'due', direction: 'desc' }] })
      )

      // AND: after a reload the board comes back newest due first
      await page.reload()
      await expect(gridRows(page, 'planning-grid').first()).toContainText('Task 060')

      // AND: Bob, a member with no assignment, is answered 404 for the same grid
      await signOut()
      await createAuthenticatedUser(BOB)
      const refused = await page.request.put(stateUrl(PLANNING_GRID_KEY), {
        data: { state: { pageSize: 50 } },
      })
      expect(refused.status()).toBe(404)
    }
  )

  test(
    'APP-VIEW-STATE-014: an arrangement over 16 KiB sent without a Content-Length is refused with 413, and one under it is kept',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, createAuthenticatedUser }) => {
      // GIVEN: Alice, signed in, on the task register
      await startServerWithSchema(tasksApp)
      await createAuthenticatedUser(ALICE)
      await page.goto('/tasks')

      // WHEN: she streams, with no Content-Length, an arrangement of about 1 KiB
      const small = JSON.stringify({ state: { pageSize: 50, rowHeight: 'tall' } })
      const smallStatus = await putChunked(page, stateUrl(TASK_GRID_KEY), small)

      // THEN: it is kept (a streamed body is read, not refused for being streamed)
      expect(smallStatus).toBe(200)

      // WHEN: she streams an order of 200 column names of 100 characters each, about 20 KiB
      const columnOrder = Array.from(
        { length: 200 },
        (_, index) => `column_${String(index).padStart(3, '0')}_${'x'.repeat(89)}`
      )
      const oversizedStatus = await putChunked(
        page,
        stateUrl(TASK_GRID_KEY),
        JSON.stringify({ state: { columnOrder } })
      )

      // THEN: 413, and the arrangement she kept is still the one answered
      expect(oversizedStatus).toBe(413)
      const after = (await (await page.request.get(stateUrl(TASK_GRID_KEY))).json()) as {
        readonly state: unknown
      }
      expect(after.state).toEqual({ pageSize: 50, rowHeight: 'tall' })
    }
  )

  test(
    "APP-VIEW-STATE-015: a column a reader hid on a grid that opens on its table's default view stays hidden after a reload, and her kept arrangement is not overwritten",
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedUser }) => {
      // GIVEN: Alice, signed in, on the accounts grid, which opens on its table's default view
      await startServerWithSchema(tasksApp)
      await executeQuery(SEED_COMPANIES)
      await createAuthenticatedUser(ALICE)
      await page.goto('/companies')
      await expect(viewsGroup(page).getByRole('button', { name: 'All companies' })).toBeVisible()
      await expect(onlyGrid(page).locator('tbody tr').first()).toContainText('Fernhill Bakery')
      await expect(header(page, 'Website')).toBeVisible()

      // WHEN: she hides Website, and the grid stores it
      const saved = nextSave(page)
      const hide = await openBarMenu(page, 'Hide fields')
      await hide.getByRole('menuitemcheckbox', { name: 'Website', exact: true }).click()
      await page.keyboard.press('Escape')
      expect(await saved).toEqual({ columnVisibility: { website: false } })

      // AND: she reloads the page, and the grid has had time to load its views and settle
      await page.reload()
      await expect(viewsGroup(page).getByRole('button', { name: 'All companies' })).toBeVisible()
      await expect(onlyGrid(page).locator('tbody tr').first()).toContainText('Fernhill Bakery')
      await page.waitForTimeout(1500)

      // THEN: Website is still hidden, and the arrangement she keeps still says so
      await expect(header(page, 'Website')).toHaveCount(0)
      await expect(header(page, 'City')).toBeVisible()
      const kept = await page.request.get(stateUrl(COMPANY_GRID_KEY))
      expect(kept.status()).toBe(200)
      expect(((await kept.json()) as { state: unknown }).state).toEqual({
        columnVisibility: { website: false },
      })
    }
  )

  test(
    'APP-VIEW-STATE-016: opening a page stores nothing for its reader, even when its grid opens on a default view that shows only some columns',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedUser }) => {
      // GIVEN: Alice, signed in, who keeps no arrangement of the contact grid
      await startServerWithSchema(tasksApp)
      await executeQuery(SEED_PEOPLE)
      await createAuthenticatedUser(ALICE)
      const seen = watchViewState(page)

      // WHEN: she opens the page, its grid opening on the default view naming Name and Email
      await page.goto('/people')
      await expect(viewsGroup(page).getByRole('button', { name: 'Reachable' })).toBeVisible()
      await expect(onlyGrid(page).locator('tbody tr').first()).toContainText('Ada Brook')
      await expect(header(page, 'Phone')).toHaveCount(0)
      // and leaves it untouched for longer than the grid waits before it stores a change
      await page.waitForTimeout(1500)

      // THEN: nothing was sent to keep an arrangement, and she keeps none
      expect(seen().filter((entry) => entry.method !== 'GET')).toEqual([])
      expect((await page.request.get(stateUrl(PEOPLE_GRID_KEY))).status()).toBe(404)
    }
  )

  // ── @regression test ─────────────────────────────────────────────────────

  test(
    'APP-VIEW-STATE-REGRESSION: a reader keeps her grid across visits, resets it, and takes it with her account',
    { tag: ['@regression', '@domain:pages'] },
    async ({
      page,
      browser,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedUser,
      createAuthenticatedAdmin,
      signIn,
      signOut,
    }) => {
      // One boot serves every step: the config is the same throughout.
      await startServerWithSchema(tasksApp)
      await executeQuery(SEED_60_TASKS)

      await test.step('APP-VIEW-STATE-009: a visitor rearranges, reloads, and nothing was sent for him', async () => {
        const seen = watchViewState(page)
        await page.goto('/tasks')
        await expect(gridRows(page, 'task-grid').first()).toContainText('Task 001')
        await header(page, 'Due').click()
        await header(page, 'Due').click()
        await expect(gridRows(page, 'task-grid').first()).toContainText('Task 060')
        await page.waitForTimeout(1000)
        expect(seen()).toEqual([])
        await expect(bottomBar(page).getByRole('button', { name: 'Reset view' })).toHaveCount(0)
        await page.reload()
        await expect(gridRows(page, 'task-grid').first()).toContainText('Task 001')
      })

      const { user: alice } = await createAuthenticatedUser(ALICE)

      await test.step('APP-VIEW-STATE-010: the routes answer 404 for nothing kept or no such grid', async () => {
        expect((await page.request.get(stateUrl(TASK_GRID_KEY))).status()).toBe(404)
        const noGrid = await page.request.put(stateUrl('/tasks#no-such-grid'), {
          data: { state: { pageSize: 50 } },
        })
        expect(noGrid.status()).toBe(404)
      })

      await test.step('APP-VIEW-STATE-001: hide, sort by date and 50 a page come back after a reload', async () => {
        await page.goto('/tasks')
        await expect(gridRows(page, 'task-grid').first()).toContainText('Task 001')
        const hide = await openBarMenu(page, 'Hide fields')
        await hide.getByRole('menuitemcheckbox', { name: 'Priority', exact: true }).click()
        await page.keyboard.press('Escape')
        await header(page, 'Due').click()
        await header(page, 'Due').click()
        const saved = nextSave(page)
        await bottomBar(page).getByRole('combobox', { name: 'Page size' }).selectOption('50')
        await saved
        await page.reload()
        await expect(gridRows(page, 'task-grid').first()).toContainText('Task 060')
        await expect(header(page, 'Priority')).toHaveCount(0)
        await expect(bottomBar(page)).toContainText('1–50 of 60')
      })

      await test.step('APP-VIEW-STATE-002: a burst of changes is stored in one request', async () => {
        const seen = watchViewState(page)
        // Wait for the save's answer, so the next step reads what it stored
        const saved = nextSave(page)
        await header(page, 'Title').click()
        await header(page, 'Title').click()
        await header(page, 'Title').click()
        await saved
        await page.waitForTimeout(1000)
        expect(seen().filter((entry) => entry.method === 'PUT')).toHaveLength(1)
      })

      await test.step('APP-VIEW-STATE-011: an oversized or out-of-shape arrangement is refused and the kept one stays', async () => {
        const before = (await (await page.request.get(stateUrl(TASK_GRID_KEY))).json()) as {
          readonly state: unknown
        }
        const columnOrder = Array.from(
          { length: 200 },
          (_, index) => `column_${String(index).padStart(3, '0')}_${'x'.repeat(89)}`
        )
        const oversized = await page.request.put(stateUrl(TASK_GRID_KEY), {
          data: { state: { columnOrder } },
        })
        expect(oversized.status()).toBe(413)
        const withSearch = await page.request.put(stateUrl(TASK_GRID_KEY), {
          data: { state: { search: 'invoice' } },
        })
        expect(withSearch.status()).toBe(400)
        const after = (await (await page.request.get(stateUrl(TASK_GRID_KEY))).json()) as {
          readonly state: unknown
        }
        expect(after.state).toEqual(before.state)
      })

      await test.step('APP-VIEW-STATE-005: Reset view returns the author arrangement and forgets hers', async () => {
        await page.goto('/tasks')
        await bottomBar(page).getByRole('button', { name: 'Reset view', exact: true }).click()
        await expect(gridRows(page, 'task-grid').first()).toContainText('Task 001')
        await expect(header(page, 'Priority')).toBeVisible()
        await expect
          .poll(async () => (await page.request.get(stateUrl(TASK_GRID_KEY))).status())
          .toBe(404)
      })

      await test.step('APP-VIEW-STATE-004: a kept order and width are on the served page, with no request for them', async () => {
        const stored = await page.request.put(stateUrl(TASK_GRID_KEY), {
          data: {
            state: {
              columnOrder: ['due', 'title', 'status', 'priority'],
              columnVisibility: { priority: false },
              columnSizing: { title: 320 },
            },
          },
        })
        expect(stored.status()).toBe(200)
        const origin = new URL(page.url()).origin
        const noScript = await browser.newContext({ javaScriptEnabled: false })
        await noScript.addCookies(await page.context().cookies())
        const served = await noScript.newPage()
        await served.goto(`${origin}/tasks`)
        const servedHeadings = await served
          .locator('[data-slot="table-header"] [data-slot="table-head"]')
          .allTextContents()
        expect(servedHeadings.slice(0, 3).map((text) => text.trim())).toEqual([
          'Due',
          'Title',
          'Status',
        ])
        await noScript.close()
        const seen = watchViewState(page)
        await page.goto('/tasks')
        await expect(gridRows(page, 'task-grid').first()).toContainText('Task 001')
        expect((await headingOrder(page, 'task-grid')).slice(0, 3)).toEqual([
          'Due',
          'Title',
          'Status',
        ])
        expect((await header(page, 'Title').boundingBox())?.width ?? 0).toBeGreaterThanOrEqual(318)
        expect(seen()).toEqual([])
      })

      await test.step('APP-VIEW-STATE-006: a kept column the grid no longer draws is dropped without an error', async () => {
        await page.request.put(stateUrl(TASK_GRID_KEY), {
          data: {
            state: {
              columnOrder: ['legacy_code', 'due', 'title'],
              sort: [{ field: 'legacy_code', direction: 'desc' }],
            },
          },
        })
        await page.goto('/tasks')
        await expect(gridRows(page, 'task-grid').first()).toContainText('Task 001')
        expect((await headingOrder(page, 'task-grid')).slice(0, 2)).toEqual(['Due', 'Title'])
        await expect(page.getByRole('alert')).toHaveCount(0)
      })

      await test.step('APP-VIEW-STATE-007: a kept column she may not read is not drawn', async () => {
        await page.request.put(stateUrl(TASK_GRID_KEY), {
          data: { state: { columnOrder: ['budget', 'title'], columnVisibility: { budget: true } } },
        })
        await page.goto('/tasks')
        await expect(gridRows(page, 'task-grid').first()).toContainText('Task 001')
        await expect(header(page, 'Budget')).toHaveCount(0)
      })

      await test.step('APP-VIEW-STATE-008: a search term is neither kept nor stored, her sort is', async () => {
        await page.goto('/search-tasks')
        await expect(gridRows(page, 'finder-grid').first()).toContainText('Task 001')
        const seen = watchViewState(page)
        await page.getByPlaceholder('Search tasks').fill('Task 05')
        await expect(gridRows(page, 'finder-grid')).toHaveCount(10)
        const saved = nextSave(page)
        await header(page, 'Due').click()
        await header(page, 'Due').click()
        await saved
        expect(
          seen()
            .map((entry) => entry.body ?? '')
            .join('\n')
        ).not.toContain('Task 05')
        await page.reload()
        await expect(page.getByPlaceholder('Search tasks')).toHaveValue('')
        await expect(gridRows(page, 'finder-grid').first()).toContainText('Task 060')
      })

      await test.step("APP-VIEW-STATE-003: another reader sees the author's arrangement", async () => {
        await page.request.put(stateUrl(TASK_GRID_KEY), {
          data: { state: { sort: [{ field: 'due', direction: 'desc' }] } },
        })
        await signOut()
        await createAuthenticatedAdmin({
          email: 'claire@tasks.example',
          password: 'ClairePass123!',
        })
        await page.goto('/tasks')
        await expect(gridRows(page, 'task-grid').first()).toContainText('Task 001')
        await expect(header(page, 'Budget')).toBeVisible()
        expect((await page.request.get(stateUrl(TASK_GRID_KEY))).status()).toBe(404)
        await signOut()
      })

      await test.step('APP-VIEW-STATE-012: her arrangements are in her export and gone once she is erased', async () => {
        await signIn({ email: ALICE.email, password: ALICE.password })
        await page.request.put(stateUrl(ARCHIVE_GRID_KEY), {
          data: { state: { rowHeight: 'tall' } },
        })
        const exported = (await (await page.request.get('/api/account/export')).json()) as {
          readonly viewStates: readonly { readonly key: string }[]
        }
        expect(exported.viewStates.map((entry) => entry.key).sort()).toEqual(
          [ARCHIVE_GRID_KEY, '/search-tasks#finder-grid', TASK_GRID_KEY].sort()
        )
        expect(
          (await page.request.post('/api/account/delete', { data: { confirm: true } })).status()
        ).toBe(202)
        await executeQuery(
          `UPDATE auth."user" SET "scheduledErasureAt" = now() - INTERVAL '1 day' WHERE id = $1`,
          [alice.id]
        )
        const purged = await page.request.post('/api/account/purge-due', {
          headers: { 'X-Internal-Scheduler-Token': TEST_INTERNAL_SCHEDULER_TOKEN },
        })
        expect(purged.status()).toBe(200)
        const left = await executeQuery(
          'SELECT count(*)::int AS n FROM system.user_view_state WHERE user_id = $1',
          [alice.id]
        )
        expect(left.rows[0]?.n).toBe(0)
      })

      await test.step('APP-VIEW-STATE-014: an oversized arrangement sent without a Content-Length is refused', async () => {
        const { user: dana } = await createAuthenticatedUser(DANA)
        await page.goto('/tasks')
        expect(
          await putChunked(
            page,
            stateUrl(TASK_GRID_KEY),
            JSON.stringify({ state: { pageSize: 50 } })
          )
        ).toBe(200)
        const columnOrder = Array.from(
          { length: 200 },
          (_, index) => `column_${String(index).padStart(3, '0')}_${'x'.repeat(89)}`
        )
        expect(
          await putChunked(
            page,
            stateUrl(TASK_GRID_KEY),
            JSON.stringify({ state: { columnOrder } })
          )
        ).toBe(413)
        await executeQuery([...assignPlanner(dana.id)])
      })

      await test.step('APP-VIEW-STATE-013: a reader admitted by an assigned role keeps her arrangement', async () => {
        await page.goto('/planning')
        await expect(gridRows(page, 'planning-grid').first()).toContainText('Task 001')
        const saved = nextSave(page)
        await header(page, 'Due').click()
        await header(page, 'Due').click()
        await saved
        await page.reload()
        await expect(gridRows(page, 'planning-grid').first()).toContainText('Task 060')
      })

      await test.step("APP-VIEW-STATE-015: a column hidden on a grid opening on its table's default view stays hidden", async () => {
        await executeQuery(SEED_COMPANIES)
        await page.goto('/companies')
        await expect(viewsGroup(page).getByRole('button', { name: 'All companies' })).toBeVisible()
        await expect(onlyGrid(page).locator('tbody tr').first()).toContainText('Fernhill Bakery')
        const saved = nextSave(page)
        const hide = await openBarMenu(page, 'Hide fields')
        await hide.getByRole('menuitemcheckbox', { name: 'Website', exact: true }).click()
        await page.keyboard.press('Escape')
        expect(await saved).toEqual({ columnVisibility: { website: false } })
        await page.reload()
        await expect(viewsGroup(page).getByRole('button', { name: 'All companies' })).toBeVisible()
        await expect(onlyGrid(page).locator('tbody tr').first()).toContainText('Fernhill Bakery')
        await page.waitForTimeout(1500)
        await expect(header(page, 'Website')).toHaveCount(0)
        await expect(header(page, 'City')).toBeVisible()
        const kept = await page.request.get(stateUrl(COMPANY_GRID_KEY))
        expect(((await kept.json()) as { state: unknown }).state).toEqual({
          columnVisibility: { website: false },
        })
      })

      await test.step('APP-VIEW-STATE-016: opening a grid on a default view naming some columns stores nothing', async () => {
        await executeQuery(SEED_PEOPLE)
        const seen = watchViewState(page)
        await page.goto('/people')
        await expect(viewsGroup(page).getByRole('button', { name: 'Reachable' })).toBeVisible()
        await expect(onlyGrid(page).locator('tbody tr').first()).toContainText('Ada Brook')
        await expect(header(page, 'Phone')).toHaveCount(0)
        await page.waitForTimeout(1500)
        expect(seen().filter((entry) => entry.method !== 'GET')).toEqual([])
        expect((await page.request.get(stateUrl(PEOPLE_GRID_KEY))).status()).toBe(404)
      })
    }
  )
})
