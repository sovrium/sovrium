/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import { waitForIslandReady } from '@/specs/fixtures/island'
import type { AppEncoded } from '@/domain/models/app'
import type { ExecuteQueryFn } from '@/specs/fixtures/types'
import type {
  Browser,
  BrowserContext,
  Locator,
  Page,
  Request,
  WebSocketRoute,
} from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for row events over the page connection: another person's change
 * reaches a signed-in reader's open page with no key, patched where the browser
 * can place it and read again where it cannot.
 *
 * Source story: docs/user-stories/as-developer/pages/data-loading/row-events.md
 *   → US-PAGES-DATA-LOADING-ROW-EVENTS
 * Decision: DEC-1675 (ADR-068)
 *
 * The other person is a second browser context signed in on the same server.
 * Her writes go through the records API, so they carry no mutation id of the
 * reader's page: to the reader they are someone else's change. What a test
 * counts is requests (the reads a page sends) and frames (what its connection
 * receives), never time: each THEN waits for the change to show, then reads the
 * counters.
 *
 * No config below declares a refresh key (none exists): a signed-in page holds
 * one connection that carries row events, a data source follows it, and a
 * comment thread re-reads on it. 012 is a guard: a visitor's page stays as it is.
 *
 * 013 to 019 hold DEC-1675, amendment 1.
 *
 * 026 to 028 hold the counts the server makes (DEC-1761, amendment A3). 026 is a guard, made
 * deterministic by holding the page's clock (`page.clock`) so a figure comes alive inside a frame's
 * burst window; 027 and 028 are not implemented (`test.fixme`).
 *
 * 029 to 031 hold DEC-1775 points 5 and 6. The connection is dropped through a pass-through route
 * (`page.routeWebSocket`), as a server restart drops it. 030 pins each page's `Math.random` to the
 * two ends of the spread and holds its clock, so the bounds are counts of connections read at fixed
 * clock times. 031's thirty jobs are written by an automation, one run per delivery. 029 and 030
 * are the regression's first steps, on the jobs as seeded, each in tabs of its own, so 029's
 * pass-through route and 030's pinned draw and held clock stay in them.
 *
 * 032 and 033 (DEC-1775 amendment A1) hold point 5 for a page of two lists and
 * no figure or grid (one request after a reconnect) and for a page that gave up
 * reconnecting (one new series when the network or its tab comes back). Both
 * run in the regression, 032 in a tab of its own on the jobs as seeded, 033 in
 * a context of its own after a reboot on a fresh database, before 026.
 *
 * 034 (DEC-1777 D) holds one record's changes in order around an
 * automation's burst: a handover closes a job by automation, the person who
 * handed it over renames it at once, and the page ends showing both. Its job
 * is its own, so it runs in the regression after 031, which counts the feed.
 *
 * 035 is the record page's own share of a rule its lists already follow: a
 * value computed from another table (here the total of a commission's expenses)
 * changes when that table does. In the regression it follows 025, on its boot.
 *
 * Boots: one in process per criterion; the regression boots three times.
 */

// ─── The workshop ───────────────────────────────────────────────────────────

const PASSWORD = 'RowEvents2026!'
const INES = { email: 'ines.morel@atelier-nord.example', password: PASSWORD, name: 'Inès Morel' }
const THEO = { email: 'theo.martin@atelier-nord.example', password: PASSWORD, name: 'Théo Martin' }
const LEA = { email: 'lea.garnier@atelier-nord.example', password: PASSWORD, name: 'Léa Garnier' }

const SIGNED_IN = {
  read: 'authenticated',
  create: 'authenticated',
  update: 'authenticated',
  delete: 'authenticated',
} as const

const meta = (title: string) => ({ lang: 'en-GB', title, description: `${title} of the workshop` })

/** A list drawn in the browser, one item per record. */
const islandList = (table: string, testId: string, subtitle?: string) => ({
  type: 'list' as const,
  props: { 'data-testid': testId },
  dataSource: { table },
  listDisplay: {
    itemTemplate: {
      title: '$record.title',
      ...(subtitle === undefined ? {} : { subtitle: `$record.${subtitle}` }),
    },
  },
})

/**
 * A joinery workshop. `/jobs` holds the jobs grid (three rows a page, the
 * title editable) and a list of every job; `/board` the jobs board by status
 * and a figure counting open jobs; `/feed` a list of jobs alone; `/desk` a list
 * of jobs the server draws; `/costings` the costings, each read only by its
 * assignee; `/ticket` a ticket's comment thread; `/notices` the notices
 * everyone, signed in or not, may read; `/repairs` the repairs grid, naming
 * the bench each repair is done at (024).
 */
/** The office's sidebar: two pages a reader moves between in place, and a count of the notices. */
const officeSidebar = {
  type: 'sidebar',
  props: { id: 'office-sidebar' },
  groups: [
    {
      label: 'Workshop',
      items: [
        { label: 'Office', href: '/office' },
        {
          label: 'Notice board',
          href: '/notice-board',
          badge: { endpoint: '/api/tables/notices/records', valuePath: 'pagination.total' },
        },
      ],
    },
  ],
} as const

const workshopApp: AppEncoded = {
  name: 'workshop-row-events',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  tables: [
    {
      id: 1,
      name: 'jobs',
      fields: [
        { id: 1, name: 'title', type: 'single-line-text' },
        {
          id: 2,
          name: 'status',
          type: 'single-select',
          options: ['open', 'done'],
          default: 'open',
        },
      ],
      permissions: SIGNED_IN,
    },
    {
      id: 2,
      name: 'costings',
      fields: [
        { id: 1, name: 'title', type: 'single-line-text' },
        { id: 2, name: 'assignee', type: 'email' },
      ],
      permissions: { ...SIGNED_IN, comment: 'authenticated' },
      comments: { threading: true, moderation: 'auto' },
      rowLevelPermissions: {
        read: { when: { field: 'assignee', operator: 'eq', value: '$currentUser.email' } },
      },
    },
    {
      id: 3,
      name: 'tickets',
      fields: [{ id: 1, name: 'title', type: 'single-line-text' }],
      permissions: {
        read: ['admin', 'member'],
        create: ['admin', 'member'],
        comment: ['admin', 'member'],
      },
      comments: { threading: true, moderation: 'auto' },
    },
    {
      id: 4,
      name: 'notices',
      fields: [{ id: 1, name: 'title', type: 'single-line-text' }],
      permissions: { read: 'all', create: 'authenticated' },
    },
    // The benches a repair is done at, named (ROW-EVENTS-024)
    {
      id: 5,
      name: 'benches',
      fields: [{ id: 1, name: 'name', type: 'single-line-text' }],
      permissions: SIGNED_IN,
    },
    {
      id: 6,
      name: 'repairs',
      fields: [
        { id: 1, name: 'title', type: 'single-line-text' },
        {
          id: 2,
          name: 'bench',
          type: 'relationship',
          relatedTable: 'benches',
          relationType: 'many-to-one',
          displayField: 'name',
        },
      ],
      permissions: SIGNED_IN,
    },
    // The deliveries an automation turns into jobs, one job per delivery (ROW-EVENTS-031)
    {
      id: 7,
      name: 'deliveries',
      fields: [{ id: 1, name: 'title', type: 'single-line-text' }],
      permissions: SIGNED_IN,
    },
    // The handovers an automation closes a job on, the job of the same title (ROW-EVENTS-034).
    // A table of its own: a delivery already opens a job, and 031 counts what those writes send
    {
      id: 8,
      name: 'handovers',
      fields: [{ id: 1, name: 'title', type: 'single-line-text' }],
      permissions: SIGNED_IN,
    },
    // The commissions, each adding up what was spent on it, and the expenses (ROW-EVENTS-035)
    {
      id: 9,
      name: 'commissions',
      fields: [
        { id: 1, name: 'title', type: 'single-line-text' },
        {
          id: 2,
          name: 'expenses',
          type: 'relationship',
          relatedTable: 'expenses',
          relationType: 'one-to-many',
        },
        {
          id: 3,
          name: 'spent',
          type: 'rollup',
          relationshipField: 'expenses',
          relatedField: 'amount',
          aggregation: 'SUM',
        },
      ],
      permissions: SIGNED_IN,
    },
    {
      id: 10,
      name: 'expenses',
      fields: [
        { id: 1, name: 'title', type: 'single-line-text' },
        { id: 2, name: 'amount', type: 'integer' },
        {
          id: 3,
          name: 'commission',
          type: 'relationship',
          relatedTable: 'commissions',
          relationType: 'many-to-one',
        },
      ],
      permissions: SIGNED_IN,
    },
  ],
  pages: [
    {
      name: 'jobs',
      path: '/jobs',
      meta: meta('Jobs'),
      components: [
        {
          type: 'table',
          props: { 'data-testid': 'jobs-grid' },
          dataSource: { table: 'jobs', pagination: { pageSize: 3, style: 'numbered' } },
          columns: [
            { field: 'title', label: 'Job', editable: true },
            { field: 'status', label: 'Status' },
          ],
        },
        islandList('jobs', 'jobs-list', 'status'),
      ],
    },
    {
      name: 'board',
      path: '/board',
      meta: meta('Board'),
      components: [
        {
          type: 'kpi',
          label: 'Open jobs',
          props: { 'data-testid': 'open-jobs' },
          dataSource: {
            table: 'jobs',
            filter: [{ field: 'status', operator: 'eq', value: 'open' }],
          },
          kpiAggregate: { function: 'count' },
        },
        {
          type: 'kanban',
          dataSource: { table: 'jobs' },
          kanbanGroupBy: { field: 'status' },
          card: {
            children: [{ type: 'single-line-text', element: 'h3', content: '$record.title' }],
          },
        },
      ],
    },
    {
      name: 'feed',
      path: '/feed',
      meta: meta('Feed'),
      components: [islandList('jobs', 'jobs-feed')],
    },
    {
      name: 'desk',
      path: '/desk',
      meta: meta('Desk'),
      components: [
        {
          type: 'list',
          props: { 'data-testid': 'desk-list' },
          dataSource: { table: 'jobs' },
          children: [{ type: 'text', content: '$record.title' }],
        },
      ],
    },
    {
      name: 'costings',
      path: '/costings',
      meta: meta('Costings'),
      components: [islandList('costings', 'costings-list')],
    },
    {
      name: 'ticket',
      path: '/ticket',
      meta: meta('Ticket'),
      components: [{ type: 'comments', table: 'tickets', recordId: '1' }],
    },
    {
      name: 'notices',
      path: '/notices',
      meta: meta('Notices'),
      components: [islandList('notices', 'notices-list')],
    },
    {
      name: 'office',
      path: '/office',
      meta: meta('Office'),
      components: [officeSidebar, islandList('jobs', 'office-jobs')],
    },
    {
      name: 'front-desk',
      path: '/front-desk',
      meta: meta('Front desk'),
      components: [islandList('jobs', 'desk-jobs'), islandList('notices', 'desk-notices')],
    },
    {
      name: 'notice-board',
      path: '/notice-board',
      meta: meta('Notice board'),
      components: [officeSidebar, islandList('notices', 'board-notices')],
    },
    {
      name: 'costing-thread',
      path: '/costing-thread',
      meta: meta('Costing thread'),
      components: [{ type: 'comments', table: 'costings', recordId: '1' }],
    },
    {
      name: 'tally',
      path: '/tally',
      meta: meta('Tally'),
      components: [
        {
          type: 'tabs',
          props: { id: 'tally-tabs' },
          panels: [
            { id: 'overview', label: 'Overview' },
            {
              id: 'notices',
              label: 'Notices',
              count: { table: 'notices' },
              countLabel: { one: 'notice', other: 'notices' },
            },
          ],
          children: [
            { type: 'text', content: 'The workshop at a glance' },
            { type: 'text', content: 'What the office posted' },
          ],
        },
      ],
    },
    {
      name: 'notice-chat',
      path: '/notice-chat',
      meta: meta('Notice chat'),
      components: [
        {
          type: 'message-scroller',
          height: '320px',
          props: { id: 'notice-chat', 'data-testid': 'notice-chat' },
          dataSource: { table: 'notices' },
          children: [{ type: 'message', children: [{ type: 'bubble', content: '$record.title' }] }],
        },
      ],
    },
    {
      name: 'repairs',
      path: '/repairs',
      meta: meta('Repairs'),
      components: [
        {
          type: 'table',
          props: { 'data-testid': 'repairs-grid' },
          dataSource: { table: 'repairs' },
          columns: [
            { field: 'title', label: 'Repair' },
            { field: 'bench', label: 'Bench', editable: true },
          ],
        },
      ],
    },
    {
      name: 'tickets-pair',
      path: '/tickets-pair',
      meta: meta('Two tickets'),
      components: [
        { type: 'comments', table: 'tickets', recordId: '1' },
        { type: 'comments', table: 'tickets', recordId: '2' },
      ],
    },
    {
      name: 'job-sheet',
      path: '/jobs/:id',
      meta: meta('Job sheet'),
      dataSource: { table: 'jobs', mode: 'single', param: 'id' },
      components: [
        { type: 'text', element: 'h1', content: '$record.title' },
        { type: 'text', props: { 'data-testid': 'job-status' }, content: 'Status: $record.status' },
        {
          type: 'table',
          props: { 'data-testid': 'job-sheet-grid' },
          dataSource: { table: 'jobs' },
          columns: [
            { field: 'title', label: 'Job' },
            { field: 'status', label: 'Status' },
          ],
        },
      ],
    },
    // A commission's own page (035): what was spent on it, and the expenses that make it up
    {
      name: 'commission-sheet',
      path: '/commissions/:id',
      meta: meta('Commission'),
      dataSource: { table: 'commissions', mode: 'single', param: 'id' },
      components: [
        { type: 'text', element: 'h1', content: '$record.title' },
        { type: 'text', props: { 'data-testid': 'spent' }, content: 'Spent: $record.spent' },
        islandList('expenses', 'expenses-list'),
      ],
    },
    // The yard (026): the jobs board on top, and far below it a figure that
    // comes alive only once the reader scrolls down to it
    {
      name: 'yard',
      path: '/yard',
      meta: meta('Yard'),
      components: [
        {
          type: 'kanban',
          dataSource: { table: 'jobs' },
          kanbanGroupBy: { field: 'status' },
          card: {
            children: [{ type: 'single-line-text', element: 'h3', content: '$record.title' }],
          },
        },
        { type: 'container', props: { style: { minHeight: '6000px' } }, children: ['The yard'] },
        {
          type: 'kpi',
          label: 'Jobs in the yard',
          props: { 'data-testid': 'yard-count' },
          dataSource: { table: 'jobs' },
          kpiAggregate: { function: 'count' },
        },
      ],
    },
  ],
  automations: [
    {
      name: 'job-per-delivery',
      trigger: { type: 'record', table: 'deliveries', events: ['create'] },
      actions: [
        {
          name: 'openJob',
          type: 'record',
          operator: 'create',
          props: {
            table: 'jobs',
            data: { title: '{{trigger.data.record.title}}', status: 'open' },
          },
        },
      ],
    },
    {
      name: 'close-job-on-handover',
      trigger: { type: 'record', table: 'handovers', events: ['create'] },
      actions: [
        {
          name: 'closeJob',
          type: 'record',
          operator: 'update',
          props: {
            table: 'jobs',
            filter: {
              conditions: [
                { field: 'title', operator: 'equals', value: '{{trigger.data.record.title}}' },
              ],
            },
            data: { status: 'done' },
          },
        },
      ],
    },
  ],
}

const JOBS = [
  'Sand the oak worktop',
  'Fit the walnut shelves',
  'Oil the ash stool',
  'Glue the cherry chair',
] as const

const sqlText = (value: string): string => `'${value.replaceAll("'", "''")}'`

const SEED: string[] = [
  `INSERT INTO jobs (title, status) VALUES ${JOBS.map((title) => `(${sqlText(title)}, 'open')`).join(', ')}`,
  `INSERT INTO costings (title, assignee) VALUES
    ('Oak kitchen costing', ${sqlText(LEA.email)}),
    ('Walnut library costing', ${sqlText(LEA.email)}),
    ('Ash stool costing', ${sqlText(THEO.email)})`,
  "INSERT INTO tickets (title) VALUES ('Lefort kitchen')",
  "INSERT INTO notices (title) VALUES ('Workshop closed on Friday afternoon')",
  "INSERT INTO commissions (title) VALUES ('Lefort staircase')",
  "INSERT INTO expenses (title, amount, commission) VALUES ('Oak boards', 400, 1)",
]

interface WorkshopFixtures {
  readonly startServerWithSchema: (app: AppEncoded) => Promise<unknown>
  readonly executeQuery: ExecuteQueryFn
  readonly createAuthenticatedAdmin: (data: typeof INES) => Promise<unknown>
  readonly createAuthenticatedMember: (data: typeof THEO) => Promise<unknown>
  readonly signIn: (data: { email: string; password: string }) => Promise<unknown>
}

/** Boot and seed the workshop; Inès (admin) and Théo exist; Léa is signed in on `page`. */
const bootWorkshop = async (fixtures: WorkshopFixtures): Promise<void> => {
  await fixtures.startServerWithSchema(workshopApp)
  await fixtures.executeQuery(SEED)
  await fixtures.createAuthenticatedAdmin(INES)
  await fixtures.createAuthenticatedMember(THEO)
  await fixtures.createAuthenticatedMember(LEA)
  await fixtures.signIn(LEA)
}

// ─── Helpers ────────────────────────────────────────────────────────────────

/** Another person at another desk: a second browser context signed in as `who`. The caller closes it. */
const otherPerson = async (
  browser: Browser,
  page: Page,
  who: { readonly email: string; readonly password: string }
): Promise<BrowserContext> => {
  const context = await browser.newContext({ baseURL: new URL(page.url()).origin })
  const signedIn = await context.request.post('/api/auth/sign-in/email', {
    data: { email: who.email, password: who.password, rememberMe: false },
  })
  expect(signedIn.status()).toBe(200)
  return context
}

/** Whether a request reads data for the page: a records or figure read, a batched read, or a regions request. */
const isDataRead = (request: Request): boolean => {
  const url = new URL(request.url())
  if (url.pathname === '/api/reads') return true
  if (request.headers()['x-sovrium-partial'] === 'regions') return true
  if (url.searchParams.get('_partial') === 'regions') return true
  return (
    request.method() === 'GET' && /^\/api\/tables\/[a-z_]+\/(records|aggregate)/.test(url.pathname)
  )
}

/** Start counting the data reads `page` sends; the returned list grows as they are sent. */
const countReads = (page: Page): Request[] => {
  const reads: Request[] = []
  page.on('request', (request) => {
    if (isDataRead(request)) reads.push(request)
  })
  return reads
}

/** Every realtime frame `page` receives, recorded from before it loads. */
const recordFrames = (page: Page): string[] => {
  const frames: string[] = []
  page.on('websocket', (socket) =>
    socket.on('framereceived', (frame) => {
      frames.push(String(frame.payload))
    })
  )
  return frames
}

/** Mark the document, so a reload can be told apart from an in-place change. */
const markDocument = (page: Page) =>
  page.evaluate(() => {
    ;(window as unknown as { __sameDocument?: boolean }).__sameDocument = true
  })

const isSameDocument = (page: Page) =>
  page.evaluate(() => (window as unknown as { __sameDocument?: boolean }).__sameDocument === true)

/** The tickets whose comment thread `page` has read, as their reads answer. */
const threadsRead = (page: Page): Set<string> => {
  const read = new Set<string>()
  page.on('response', (response) => {
    const match = /\/api\/tables\/tickets\/records\/(\d+)\/comments/.exec(response.url())
    if (response.request().method() === 'GET' && match !== null) read.add(match[1] ?? '')
  })
  return read
}

/** The grid's row naming `title`. */
const gridRow = (page: Page, title: string) =>
  page.getByTestId('jobs-grid').getByRole('row').filter({ hasText: title })

const listItem = (page: Page, testId: string, text: string) =>
  page.getByTestId(testId).getByRole('listitem').filter({ hasText: text })

const KANBAN = '[data-component="kanban"]'

/**
 * Wait until the board has opened: its island is live, its open column shows its
 * cards, and every data read the page sent while opening (`opening`, counted from
 * before the page was loaded) has been answered. The page's data block may leave the
 * board's planned read out (DEC-1862); the board then joins it once after load, and a
 * count started before that read would take it for a read caused by what follows.
 */
const boardOpened = async (page: Page, opening: readonly Request[]): Promise<void> => {
  await waitForIslandReady(page, '[data-island="kanban"]')
  await expect(page.locator(`${KANBAN} [data-column="open"] [data-card]`).first()).toBeVisible()
  await Promise.all(opening.map((request) => request.response()))
}

/** Open the grid's editor on the title of the row naming `title`, once the grid is live, and return it. */
const openTitleEditor = async (page: Page, title: string) => {
  await waitForIslandReady(page, '[data-island="table"]')
  const cell = gridRow(page, title).locator('td[data-field="title"]')
  await cell.dblclick()
  // Once open, the row's text is the editor's value, which a row filter cannot match:
  // the grid holds one editor at a time, so it is found by its role.
  const editor = page.getByTestId('jobs-grid').getByRole('textbox')
  await expect(editor).toHaveValue(title)
  return editor
}

/** APP-PAGES-ROW-EVENTS-021 */
const expectCountedTabFollowsNewRecord = async (
  page: Page,
  other: BrowserContext,
  title: string
): Promise<void> => {
  // GIVEN: Léa has the tally open; its Notices tab counts the notices, with no refresh setting
  await page.goto('/tally')
  const tab = page.locator('#tally-tabs').getByRole('tab', { name: /^Notices/ })
  await expect(tab).toHaveText(/^Notices · \d+ notices?$/)
  const before = Number(/\d+/.exec((await tab.textContent()) ?? '')?.[0])
  await markDocument(page)

  // WHEN: another person posts a notice
  const posted = await other.request.post('/api/tables/notices/records', {
    data: { fields: { title } },
  })
  expect(posted.status()).toBe(201)

  // THEN: the tab counts one more, and the page was not reloaded
  await expect(tab).toHaveText(`Notices · ${String(before + 1)} notices`)
  expect(await isSameDocument(page), 'the page was reloaded').toBe(true)
}

/** APP-PAGES-ROW-EVENTS-022 */
const expectMessageScrollerFollowsNewRecord = async (
  page: Page,
  other: BrowserContext,
  title: string
): Promise<void> => {
  // GIVEN: Léa has the notice chat open, a conversation frame bound to the notices
  // with no refresh setting, showing the seeded notice
  await page.goto('/notice-chat')
  const frame = page.getByTestId('notice-chat')
  await expect(frame).toContainText('Workshop closed on Friday afternoon')
  // (control) the new notice is not there yet
  await expect(frame).not.toContainText(title)
  await waitForIslandReady(page, '#notice-chat [data-island="message-scroller"]')
  await markDocument(page)

  // WHEN: another person posts a notice
  const posted = await other.request.post('/api/tables/notices/records', {
    data: { fields: { title } },
  })
  expect(posted.status()).toBe(201)

  // THEN: it shows in the frame, and the page was not reloaded
  await expect(frame).toContainText(title)
  expect(await isSameDocument(page), 'the page was reloaded').toBe(true)
}

/** APP-PAGES-ROW-EVENTS-023 */
const expectMessageScrollerCatchesUpOnOpening = async (
  page: Page,
  other: BrowserContext,
  title: string
): Promise<void> => {
  // GIVEN: Léa opens the notice chat on a slow line: the page and its connection
  // are there, the page's scripts are still on their way
  const held: Array<() => Promise<void>> = []
  await page.route('**/*.js', (route) => {
    held.push(() => route.continue())
  })
  const frames: string[] = []
  const connected = page.waitForEvent('websocket', (socket) =>
    new URL(socket.url()).pathname.endsWith('/api/realtime/connection')
  )
  await page.goto('/notice-chat', { waitUntil: 'commit' })
  const socket = await connected
  socket.on('framereceived', (frame) => frames.push(String(frame.payload)))
  const chat = page.getByTestId('notice-chat')
  await expect(chat).toContainText('Workshop closed on Friday afternoon')

  // WHEN: another person posts a notice, and its change reaches her page before
  // the frame's own script has started
  const posted = await other.request.post('/api/tables/notices/records', {
    data: { fields: { title } },
  })
  expect(posted.status()).toBe(201)
  await expect
    .poll(() => frames.some((frame) => frame.includes(title)), {
      message: 'the change never reached her connection',
    })
    .toBe(true)
  await page.unroute('**/*.js')
  await Promise.all(held.map((release) => release()))

  // THEN: once the frame is live it shows the notice, with no reload
  await expect(chat).toContainText(title)
}

/** Start counting the times `page` reads its own address again, whole: every GET of `path` asking no part of it. */
const countWholePageReads = (page: Page, path: string): Request[] => {
  const reads: Request[] = []
  page.on('request', (request) => {
    const url = new URL(request.url())
    if (request.method() !== 'GET' || url.pathname !== path) return
    if (request.headers()['x-sovrium-partial'] !== undefined) return
    reads.push(request)
  })
  return reads
}

/** Théo changes one field of a job from his desk. */
const editJob = async (
  other: BrowserContext,
  id: number,
  fields: Readonly<Record<string, string>>
): Promise<void> => {
  const edited = await other.request.patch(`/api/tables/jobs/records/${String(id)}`, {
    data: { fields },
  })
  expect(edited.ok(), `edit of job ${String(id)} failed: ${String(edited.status())}`).toBe(true)
}

/**
 * Wait until every row of `grid` someone else changed has lost its mark. A
 * change is marked for a moment longer than the page takes to gather what it
 * reads after a burst of changes, so once the marks have faded, every read
 * those changes ask of the page has been sent: a count taken then is final.
 */
const expectChangeMarksFaded = async (grid: Locator): Promise<void> => {
  await expect(grid.getByRole('row').first()).toBeVisible()
  await expect(grid.locator('[data-remote-change]')).toHaveCount(0)
}

/** APP-PAGES-ROW-EVENTS-025 */
const expectRecordPageKeepsStillWhenOtherRecordsChange = async (
  page: Page,
  other: BrowserContext
): Promise<void> => {
  // GIVEN: Léa has the sheet of « Sand the oak worktop » (job 1) open: its heading,
  // its status, and a grid of every job, live
  await page.goto('/jobs/1')
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Sand the oak worktop')
  const grid = page.getByTestId('job-sheet-grid')
  await waitForIslandReady(page, '[data-island="table"]')
  await expect(grid.getByRole('row').filter({ hasText: 'Oil the ash stool' })).toContainText('open')
  await markDocument(page)
  const wholeReads = countWholePageReads(page, '/jobs/1')

  // WHEN: Théo closes the three other jobs, one after the other
  await editJob(other, 2, { status: 'done' })
  await editJob(other, 3, { status: 'done' })
  await editJob(other, 4, { status: 'done' })

  // THEN (control): the live grid on her sheet shows them closed
  await expect(grid.getByRole('row').filter({ hasText: 'Oil the ash stool' })).toContainText('done')
  await expect(grid.getByRole('row').filter({ hasText: 'Glue the cherry chair' })).toContainText(
    'done'
  )
  // (settle: the marks of these changes fade only once the page has asked every read they need)
  await expectChangeMarksFaded(grid)

  // WHEN: Théo saves job 3 again with the status it already holds, then renames job 2
  await editJob(other, 3, { status: 'done' })
  await editJob(other, 2, { title: 'Fit the walnut shelves and doors' })

  // THEN (control): the rename shows in the grid, so both changes reached her page
  await expect(grid.getByText('Fit the walnut shelves and doors')).toBeVisible()
  // (settle: the marks fade after the page has asked what these two changes need,
  // so a read of the sheet they caused is already counted below)
  await expectChangeMarksFaded(grid)

  // AND: none of these records is the one her sheet shows: it was never read
  // again whole, nor reloaded, and still shows job 1 as it was
  expect(
    wholeReads.map((request) => request.url()),
    'the sheet was read again whole for another record'
  ).toEqual([])
  expect(await isSameDocument(page), 'the page was reloaded').toBe(true)
  await expect(page.getByTestId('job-status')).toHaveText('Status: open')

  // WHEN: Théo renames job 1 itself
  await editJob(other, 1, { title: 'Sand and oil the oak worktop' })

  // THEN: her sheet shows the new name, after at most one read of the page
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Sand and oil the oak worktop')
  expect(wholeReads.length, 'the sheet was read again more than once').toBeLessThanOrEqual(1)
  expect(await isSameDocument(page), 'the page was reloaded').toBe(true)
}

/** APP-PAGES-ROW-EVENTS-035 */
const expectRecordPageFollowsItsRelatedRecords = async (
  page: Page,
  other: BrowserContext
): Promise<void> => {
  // GIVEN: Léa has the page of the « Lefort staircase » open: what was spent on it,
  // and the list of expenses, live
  await page.goto('/commissions/1')
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Lefort staircase')
  await expect(page.getByTestId('spent')).toHaveText('Spent: 400')
  await expect(listItem(page, 'expenses-list', 'Oak boards')).toBeVisible()
  await waitForIslandReady(page, '[data-island="list"]')
  await markDocument(page)
  const wholeReads = countWholePageReads(page, '/commissions/1')

  // WHEN: Théo adds an expense to it; the commission itself is not written
  const added = await other.request.post('/api/tables/expenses/records', {
    data: { fields: { title: 'Steel brackets', amount: 250, commission: 1 } },
  })
  expect(added.status()).toBe(201)

  // THEN (control): the expense shows in the list, so the change reached her page
  await expect(listItem(page, 'expenses-list', 'Steel brackets')).toBeVisible()

  // AND: the total of the commission counts it, after at most one read of the page
  await expect(page.getByTestId('spent')).toHaveText('Spent: 650')
  expect(wholeReads.length, 'the page was read again more than once').toBeLessThanOrEqual(1)
  expect(await isSameDocument(page), 'the page was reloaded').toBe(true)
}

// ─── Counts the server made, after another person's change (026 to 028) ─────

/** The database's count of the live jobs of one status. */
const jobsCounted = async (executeQuery: ExecuteQueryFn, status: string): Promise<number> =>
  Number(
    (
      await executeQuery(
        `SELECT COUNT(*) AS n FROM jobs WHERE status = '${status}' AND deleted_at IS NULL`
      )
    ).rows[0]?.['n']
  )

/** A board column's badge: the server's count of that column. */
const boardBadge = (page: Page, status: string): Locator =>
  page.locator(`${KANBAN} [data-column="${status}"] [data-slot="badge"][aria-label$=" records"]`)

/** Every dispatch of a row event on the page, at the page's own clock. */
const recordRowEventDispatches = (page: Page) =>
  page.evaluate(() => {
    const seen: number[] = []
    ;(window as unknown as { __rowEventsAt: number[] }).__rowEventsAt = seen
    document.addEventListener('sovrium:row-event', () => seen.push(Date.now()))
  })

const rowEventDispatches = (page: Page): Promise<readonly number[]> =>
  page.evaluate(() => (window as unknown as { __rowEventsAt: number[] }).__rowEventsAt)

/** The burst window a row event waits in before it is placed, at most (the page's clock). */
const BURST_MS = 250

/**
 * APP-PAGES-ROW-EVENTS-026. The page holds a frame that arrives while one of
 * its islands is not alive yet, and hands it over again when that island comes
 * alive. Here the frame is handed over again inside its own burst window: the
 * page's clock is held, the reader scrolls the figure into view, and the clock
 * moves in small steps until the figure is alive, before the burst is placed.
 */
const expectBoardCountsANewRecordOnceWhenAnIslandWakesInItsBurst = async (
  page: Page,
  other: BrowserContext,
  executeQuery: ExecuteQueryFn
): Promise<void> => {
  // GIVEN: the yard board holds one page of the open jobs, far more than a page
  await executeQuery(
    `INSERT INTO jobs (title, status) VALUES ${Array.from(
      { length: 120 },
      (_, index) => `('Stack the yard planks, batch ${index + 1}', 'open')`
    ).join(', ')}`
  )
  const openBefore = await jobsCounted(executeQuery, 'open')
  await page.clock.install()
  await page.goto('/yard')
  await waitForIslandReady(page, '[data-island="kanban"]')
  await expect(boardBadge(page, 'open')).toHaveText(String(openBefore))
  const kpi = page.locator('[data-island="kpi"]')
  // Control: the figure far below the board is not alive yet
  await expect(kpi).not.toHaveAttribute('data-island-ready', /.*/)
  await recordRowEventDispatches(page)
  await page.clock.pauseAt((await page.evaluate(() => Date.now())) + 50)

  // WHEN: she scrolls down to the figure: it starts to come alive, and shows
  // once the page's clock has moved on (a revealed island waits out a short delay)
  await page.getByTestId('yard-count').scrollIntoViewIfNeeded()
  await page.waitForTimeout(1500)
  await page.clock.runFor(100)
  // Control: it is not alive yet
  expect(await kpi.getAttribute('data-island-ready'), 'the figure came alive too soon').toBeNull()
  // AND: Théo creates an open job, whose frame reaches the page while the figure is not alive
  const created = await other.request.post('/api/tables/jobs/records', {
    data: { fields: { title: 'Plane the larch door', status: 'open' } },
  })
  expect(created.status()).toBe(201)
  await expect.poll(async () => (await rowEventDispatches(page)).length).toBe(1)
  // AND: the clock moves on in small steps until the figure is alive
  for (let step = 0; step < 24; step++) {
    if ((await kpi.getAttribute('data-island-ready')) !== null) break
    await page.clock.runFor(10)
    await page.waitForTimeout(50)
  }
  // Control: the frame was handed over a second time, before its burst was placed
  const dispatches = await rowEventDispatches(page)
  expect(dispatches, 'the frame was not handed over again as the figure came alive').toHaveLength(2)
  expect(
    (dispatches[1] ?? 0) - (dispatches[0] ?? 0),
    'the figure came alive after the burst was placed: the case was not made'
  ).toBeLessThan(BURST_MS)

  // THEN: once the burst is placed, the open column counts the new job once
  await page.clock.runFor(BURST_MS * 4)
  await page.clock.resume()
  const openAfter = await jobsCounted(executeQuery, 'open')
  expect(openAfter).toBe(openBefore + 1)
  await expect(boardBadge(page, 'open')).toHaveText(String(openAfter))
  // AND: it stays so once every read the change caused has answered
  await page.waitForTimeout(1500)
  await expect(boardBadge(page, 'open')).toHaveText(String(openAfter))

  // The yard's planks are cleared, so the next step starts from the workshop's jobs
  await executeQuery("DELETE FROM jobs WHERE title LIKE 'Stack the yard planks, batch %'")
}

/** The two finished jobs the grouped grid and the one-page grid need beside the open ones. */
const FINISHED_JOBS =
  "INSERT INTO jobs (title, status) VALUES ('Brush the pine chest', 'done'), ('Seal the elm floor', 'done')"

/** A group header of the jobs grid, by the status it groups. */
const groupHeader = (page: Page, status: string): Locator =>
  page
    .getByTestId('jobs-grid')
    .locator('[data-group-header]')
    .filter({ hasText: `${status} (` })

/** APP-PAGES-ROW-EVENTS-027 */
const expectReaderGroupedGridCountsFollowAnotherPersonsChange = async (
  page: Page,
  other: BrowserContext,
  executeQuery: ExecuteQueryFn
): Promise<void> => {
  // GIVEN: Léa groups the jobs grid by status herself, from its bottom bar
  await executeQuery(FINISHED_JOBS)
  await page.goto('/jobs')
  await waitForIslandReady(page, '[data-island="table"]')
  // A page of 25, so both groups show on her page
  await page
    .getByTestId('jobs-grid')
    .getByRole('combobox', { name: 'Page size' })
    .selectOption({ label: '25 / page' })
  await page.getByRole('button', { name: 'Group by', exact: true }).first().click()
  await page
    .getByRole('menu', { name: 'Group by' })
    .getByRole('menuitemradio', { name: 'Status', exact: true })
    .click()
  await page.keyboard.press('Escape')
  // Control: each header shows the server's count of its group
  await expect(groupHeader(page, 'open')).toContainText(
    `(${await jobsCounted(executeQuery, 'open')})`
  )
  await expect(groupHeader(page, 'done')).toContainText(
    `(${await jobsCounted(executeQuery, 'done')})`
  )
  await markDocument(page)

  // WHEN: Théo creates an open job
  const created = await other.request.post('/api/tables/jobs/records', {
    data: { fields: { title: 'Plane the cherry door', status: 'open' } },
  })
  expect(created.status()).toBe(201)
  // THEN: the open header counts it
  await expect(groupHeader(page, 'open')).toContainText(
    `(${await jobsCounted(executeQuery, 'open')})`
  )

  // WHEN: Théo closes « Sand the oak worktop »
  const closed = await other.request.patch('/api/tables/jobs/records/1', {
    data: { fields: { status: 'done' } },
  })
  expect(closed.ok(), `edit failed: ${closed.status()}`).toBe(true)
  // THEN: both headers show the database's counts
  await expect(groupHeader(page, 'done')).toContainText(
    `(${await jobsCounted(executeQuery, 'done')})`
  )
  await expect(groupHeader(page, 'open')).toContainText(
    `(${await jobsCounted(executeQuery, 'open')})`
  )
  expect(await isSameDocument(page), 'the page was reloaded').toBe(true)
}

/** APP-PAGES-ROW-EVENTS-028 */
const expectOnePageGridTotalDropsWhenAnUnheldRecordIsDeleted = async (
  page: Page,
  other: BrowserContext,
  executeQuery: ExecuteQueryFn
): Promise<void> => {
  // GIVEN: the jobs grid holds its first page, three of the six jobs
  await executeQuery(FINISHED_JOBS)
  await page.goto('/jobs')
  await waitForIslandReady(page, '[data-island="table"]')
  const pager = page.getByTestId('jobs-grid').locator('[data-pagination]')
  await expect(pager).toContainText(/of 6(?!\d)/)
  await expect(gridRow(page, 'Seal the elm floor')).toHaveCount(0)
  await markDocument(page)
  const reads = countReads(page)

  // WHEN: Théo deletes « Seal the elm floor », a job on no page she holds
  const [sealed] = (await executeQuery("SELECT id FROM jobs WHERE title = 'Seal the elm floor'"))
    .rows as { id: number }[]
  const deleted = await other.request.delete(`/api/tables/jobs/records/${sealed?.id}`)
  expect(deleted.ok(), `delete failed: ${deleted.status()}`).toBe(true)
  // Control: the list of every job beside the grid lets it go, so the change reached her page
  await expect(listItem(page, 'jobs-list', 'Seal the elm floor')).toHaveCount(0)

  // THEN: the grid's total is the database's count, five
  await expect(pager).toContainText(/of 5(?!\d)/)
  // AND: with no read of the grid: every job is in a grid with no filter, so one fewer is exact
  expect(
    reads.map((request) => request.url()),
    'the grid was read again to learn its total'
  ).toEqual([])
  expect(await isSameDocument(page), 'the page was reloaded').toBe(true)
}

// ─── A dropped connection, and a burst of automation writes (029 to 031) ────

const REALTIME = /\/api\/realtime\/connection/

/**
 * Pass `page`'s connection through to the server, keeping a handle on each one
 * it opens, so the spec can drop it as a restart would. Set before the page loads.
 */
const routeConnection = async (page: Page): Promise<WebSocketRoute[]> => {
  const opened: WebSocketRoute[] = []
  await page.routeWebSocket(REALTIME, (socket) => {
    socket.connectToServer()
    opened.push(socket)
  })
  return opened
}

/** Drop the page's live connection, as a server restart does. */
const dropConnection = async (page: Page, opened: readonly WebSocketRoute[]): Promise<void> => {
  await expect(page.locator('html')).toHaveAttribute('data-page-connection', 'connected')
  await opened.at(-1)?.close({ code: 1011, reason: 'Server restarting' })
  await expect(page.locator('html')).toHaveAttribute('data-page-connection', 'reconnecting')
}

/** Pin the page's `Math.random`, so the spread it draws is the bound named by `draw`. */
const pinRandom = (page: Page, draw: number) =>
  page.addInitScript((value) => {
    Math.random = () => value
  }, draw)

/** The realtime frames of `frames` that name `table`. */
const framesNaming = (frames: readonly string[], table: string): readonly string[] =>
  frames.filter((frame) => {
    try {
      return (JSON.parse(frame) as { table?: unknown }).table === table
    } catch {
      return false
    }
  })

/** APP-PAGES-ROW-EVENTS-029 */
const expectReconnectReadsOnce = async (page: Page): Promise<void> => {
  // GIVEN: Léa has the board open, its figure and its board two islands reading the jobs
  const opened = await routeConnection(page)
  await page.goto('/board')
  const figure = page.getByTestId('open-jobs').locator('[data-role="kpi-value"]')
  await expect(figure).toHaveText('4')
  await waitForIslandReady(page, KANBAN)
  const documents = countDocumentLoadsOf(page)

  // WHEN: her connection drops, as when the server restarts, and comes back
  await dropConnection(page, opened)
  const reads = countReads(page)
  await expect(page.locator('html')).toHaveAttribute('data-page-connection', 'connected', {
    timeout: 15_000,
  })

  // THEN: the page reads what it shows once, in one request for every element
  await expect.poll(() => reads.length, { message: 'the page never read again' }).toBeGreaterThan(0)
  await Promise.all(reads.map((request) => request.response()))
  expect(
    reads.map((request) => new URL(request.url()).pathname),
    'the page read again once per island, not once'
  ).toHaveLength(1)
  await expect(figure).toHaveText('4')
  expect(documents(), 'the page was reloaded').toBe(0)
}

/** APP-PAGES-ROW-EVENTS-032 */
const expectListsOnlyPageReconnectReadsOnce = async (page: Page): Promise<void> => {
  // GIVEN: Léa has the front desk open, the jobs and the notices two lists and nothing else
  const opened = await routeConnection(page)
  await page.goto('/front-desk')
  await expect(page.getByTestId('desk-jobs').getByRole('listitem')).toHaveCount(JOBS.length)
  await expect(page.getByTestId('desk-notices').getByRole('listitem').first()).toBeVisible()
  const documents = countDocumentLoadsOf(page)

  // WHEN: her connection drops, as when the server restarts, and comes back
  await dropConnection(page, opened)
  const reads = countReads(page)
  await expect(page.locator('html')).toHaveAttribute('data-page-connection', 'connected', {
    timeout: 15_000,
  })

  // THEN: the page reads both lists once, in one request, never once per list
  await expect.poll(() => reads.length, { message: 'the page never read again' }).toBeGreaterThan(0)
  await Promise.all(reads.map((request) => request.response()))
  expect(
    reads.map((request) => new URL(request.url()).pathname),
    'the page read again once per list, not once'
  ).toHaveLength(1)
  // AND: both lists still show what they showed, and the page was not reloaded
  await expect(page.getByTestId('desk-jobs').getByRole('listitem')).toHaveCount(JOBS.length)
  await expect(page.getByTestId('desk-notices').getByRole('listitem').first()).toBeVisible()
  expect(documents(), 'the page was reloaded').toBe(0)
}

/**
 * Pass `page`'s connection through while `open.now` holds; otherwise refuse it
 * at once, as a server that is still down does. Set before the page loads.
 */
const routeConnectionWhile = async (
  page: Page,
  open: { now: boolean }
): Promise<WebSocketRoute[]> => {
  const opened: WebSocketRoute[] = []
  await page.routeWebSocket(REALTIME, (socket) => {
    opened.push(socket)
    if (open.now) socket.connectToServer()
    else void socket.close({ code: 1011, reason: 'Server still restarting' })
  })
  return opened
}

/** Let `page`'s held clock run through its five failed attempts, one by one, until it gives up. */
const expectPageGivesUp = async (page: Page, connections: () => number): Promise<void> => {
  const before = connections()
  // With the shortest spread, the k-th attempt waits k seconds after the one before failed
  for (const attempt of [1, 2, 3, 4, 5]) {
    await page.clock.runFor(attempt * 1000 + 50)
    await expect
      .poll(connections, { message: `attempt ${String(attempt)} was never made` })
      .toBe(before + attempt)
  }
  await expect(page.locator('html')).toHaveAttribute('data-page-connection', 'disconnected')
}

/** APP-PAGES-ROW-EVENTS-033 */
const expectGivenUpPageTriesAgain = async (page: Page, other: BrowserContext): Promise<void> => {
  // GIVEN: Léa's feed, its spread pinned to the shortest and its clock held
  await pinRandom(page, 0)
  await page.clock.install()
  const open = { now: true }
  const opened = await routeConnectionWhile(page, open)
  // Every connection the page tries to open, refused or not, reaches the route
  const connections = (): number => opened.length
  await page.goto('/feed')
  await expect(page.getByTestId('jobs-feed').getByRole('listitem')).toHaveCount(JOBS.length)
  expect(connections()).toBe(1)
  await page.clock.pauseAt((await page.evaluate(() => Date.now())) + 5)
  const documents = countDocumentLoadsOf(page)

  // AND: the server goes down, her connection drops, and five attempts fail: the page gives up
  open.now = false
  await dropConnection(page, opened)
  await expectPageGivesUp(page, connections)
  const givenUp = connections()
  expect(givenUp, 'the page did not make its five attempts').toBe(6)
  // ... and makes no attempt of its own after that
  await page.clock.runFor(60_000)
  expect(connections(), 'a page that gave up kept trying on its own').toBe(givenUp)

  // WHEN: the server is back, Théo adds a job meanwhile, and her network comes back, signalled twice
  open.now = true
  const created = await other.request.post('/api/tables/jobs/records', {
    data: { fields: { title: 'Oil the cherry sideboard', status: 'open' } },
  })
  expect(created.status()).toBe(201)
  await page.evaluate(() => {
    window.dispatchEvent(new Event('online'))
    window.dispatchEvent(new Event('online'))
  })
  await page.clock.runFor(3100)

  // THEN: the page opens one new connection, never one per signal, is connected again,
  // and shows the job added while it was away, without a reload
  await expect(page.locator('html')).toHaveAttribute('data-page-connection', 'connected')
  expect(connections() - givenUp, 'connections opened after the network came back').toBe(1)
  // (the page's clock is held: the list shows a read's answer on a timer of that
  // clock, so each look moves it on, whenever the answer lands)
  await expect
    .poll(
      async () => {
        await page.clock.runFor(500)
        return listItem(page, 'jobs-feed', 'Oil the cherry sideboard').count()
      },
      { message: 'the job added while the page was away never showed' }
    )
    .toBe(1)

  // WHEN: it gives up a second time, and then her tab is shown again
  open.now = false
  await dropConnection(page, opened)
  await expectPageGivesUp(page, connections)
  const givenUpAgain = connections()
  open.now = true
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')))
  await page.clock.runFor(3100)

  // THEN: it opens one new connection and is connected again
  await expect(page.locator('html')).toHaveAttribute('data-page-connection', 'connected')
  expect(connections() - givenUpAgain, 'connections opened after the tab was shown').toBe(1)
  expect(documents(), 'the page was reloaded').toBe(0)
}

/** Main-frame document loads from now on. */
const countDocumentLoadsOf = (page: Page): (() => number) => {
  let loads = 0
  page.on('request', (request) => {
    if (request.resourceType() === 'document' && request.frame() === page.mainFrame()) loads += 1
  })
  return () => loads
}

/** The connections `page` has opened to follow other people's changes. */
const countConnections = (page: Page): (() => number) => {
  let count = 0
  page.on('websocket', (socket) => {
    if (REALTIME.test(socket.url())) count += 1
  })
  return () => count
}

/**
 * APP-PAGES-ROW-EVENTS-030. `page` opens the feed with its randomness pinned at
 * `draw` and its clock held; its connection is dropped. Returns how many
 * connections it opened, read after `before` ms and after `by` ms.
 */
const connectionsAfterDrop = async (
  page: Page,
  draw: number,
  { before, by }: { readonly before: number; readonly by: number }
): Promise<{ readonly atBefore: number; readonly atBy: number }> => {
  await pinRandom(page, draw)
  await page.clock.install()
  const opened = await routeConnection(page)
  const connections = countConnections(page)
  await page.goto('/feed')
  await expect(page.getByTestId('jobs-feed').getByRole('listitem')).toHaveCount(4)
  await expect.poll(connections).toBe(1)
  // Stop the page's time: from here it moves only when the spec moves it
  await page.clock.pauseAt((await page.evaluate(() => Date.now())) + 5)
  await dropConnection(page, opened)
  await page.clock.runFor(before)
  const atBefore = connections()
  await page.clock.runFor(by - before)
  await expect
    .poll(connections, { message: `no new connection ${String(by)} ms after the drop` })
    .toBeGreaterThan(atBefore)
  return { atBefore, atBy: connections() }
}

/** How long the server holds a burst after its latest write (APP-PAGES-ROW-EVENTS-031). */
const BURST_QUIET_MS = 250

/** APP-PAGES-ROW-EVENTS-031 */
const expectAutomationBurstMerged = async (
  page: Page,
  other: BrowserContext,
  executeQuery: ExecuteQueryFn
): Promise<void> => {
  // GIVEN: Léa has the feed of jobs open, four jobs
  const frames = recordFrames(page)
  await page.goto('/feed')
  const feed = page.getByTestId('jobs-feed').getByRole('listitem')
  await expect(feed).toHaveCount(4)
  const reads = countReads(page)
  const documents = countDocumentLoadsOf(page)
  const before = framesNaming(frames, 'jobs').length

  // WHEN: Théo records thirty deliveries in one batch, and the automation opens a job for each
  const batch = await other.request.post('/api/tables/deliveries/records/batch', {
    data: {
      records: Array.from({ length: 30 }, (_, index) => ({
        fields: { title: `Delivery job ${String(index + 1).padStart(2, '0')}` },
      })),
    },
  })
  expect(batch.status()).toBe(201)
  await expect
    .poll(
      async () =>
        Number(
          (
            (
              await executeQuery(
                "SELECT count(*)::int AS n FROM jobs WHERE title LIKE 'Delivery job %'"
              )
            ).rows[0] as { n: number }
          ).n
        ),
      { message: 'the automation did not open a job per delivery', timeout: 30_000 }
    )
    .toBe(30)

  // THEN: the feed ends showing every job, and the page was not reloaded
  await expect(feed).toHaveCount(34)
  await expect(feed.filter({ hasText: 'Delivery job 30' })).toHaveCount(1)
  expect(documents(), 'the page was reloaded').toBe(0)

  // AND: the thirty writes reached her in merged announcements, and her page read itself at most once per announcement
  //
  // The rule, not a timing: the server holds an automation's writes in a burst
  // and publishes it once no write has joined it for a quarter of a second
  // (sooner only when the burst is a second old). A write made after a burst
  // is published opens the next one, itself held a quarter of a second at the
  // least, so two announcements of the jobs are never published closer than
  // that, by the server's own clock (each frame's `timestamp`), however slow
  // the machine. How MANY announcements thirty writes make depends on how fast
  // the automation writes them, so the count is not bounded; the spacing is.
  // Announced one write at a time, the jobs would be published as fast as the
  // runs commit, tens of milliseconds apart, and this fails.
  const jobFrames = framesNaming(frames, 'jobs').slice(before)
  const announced = jobFrames.length
  expect(announced, 'no announcement of the jobs reached the page').toBeGreaterThan(0)
  const published = jobFrames.map((frame) =>
    Date.parse(String((JSON.parse(frame) as { timestamp?: unknown }).timestamp))
  )
  expect(published.every(Number.isFinite), 'an announcement carried no publication time').toBe(true)
  const gaps = published.slice(1).map((at, index) => at - (published[index] ?? at))
  // Ten milliseconds spare for a timer that fires a hair early
  expect(
    Math.min(...gaps, BURST_QUIET_MS),
    `two announcements of the jobs were published within a quarter second (gaps ${gaps.join(', ')} ms): the writes were not merged`
  ).toBeGreaterThanOrEqual(BURST_QUIET_MS - 10)
  // Each announcement may cost the page one read, never more
  expect(
    reads.length,
    'the page read itself more than once for one announcement'
  ).toBeLessThanOrEqual(announced)
}

/** The frames `page` received about one record of `table`. */
const framesAbout = (frames: readonly string[], table: string, recordId: string) =>
  framesNaming(frames, table).filter(
    (frame) => (JSON.parse(frame) as { recordId?: unknown }).recordId === recordId
  )

/**
 * APP-PAGES-ROW-EVENTS-034. An automation's change is held in a burst for up
 * to a second, a person's is announced at once: Théo's rename must reach the
 * page after the automation's change, never before it. The rename is sent the
 * moment the automation's change is in the database, so it lands while that
 * change is still held (a burst is held at least a quarter of a second).
 */
const expectBurstAnnouncedBeforeALaterEdit = async (
  page: Page,
  other: BrowserContext,
  executeQuery: ExecuteQueryFn
): Promise<void> => {
  // GIVEN: an open job, « Wax the beech bench », and Léa with the jobs open
  const inserted = await executeQuery(
    "INSERT INTO jobs (title, status) VALUES ('Wax the beech bench', 'open') RETURNING id"
  )
  const id = String(inserted.rows[0]?.['id'])
  const frames = recordFrames(page)
  await page.goto('/jobs')
  const job = (title: string) => listItem(page, 'jobs-list', title)
  await expect(job('Wax the beech bench')).toContainText('open')
  await markDocument(page)
  const reads = countReads(page)
  const documents = countDocumentLoadsOf(page)
  const before = framesAbout(frames, 'jobs', id).length

  // WHEN: Théo hands the job over, and the automation closes it
  const handover = await other.request.post('/api/tables/handovers/records', {
    data: { fields: { title: 'Wax the beech bench' } },
  })
  expect(handover.status()).toBe(201)
  // (no pause between looks: the rename must go while the automation's change is held)
  const deadline = Date.now() + 15_000
  const statusOfJob = async (): Promise<unknown> =>
    (await executeQuery(`SELECT status FROM jobs WHERE id = ${id}`)).rows[0]?.['status']
  while ((await statusOfJob()) !== 'done') {
    expect(Date.now(), 'the automation did not close the job').toBeLessThan(deadline)
  }
  // AND: at once, Théo renames the same job
  await editJob(other, Number(id), { title: 'Wax and buff the beech bench' })

  // THEN: both announcements reached her page
  await expect
    .poll(() => framesAbout(frames, 'jobs', id).length - before, {
      message: 'the automation’s change and the rename did not both reach the page',
    })
    .toBeGreaterThanOrEqual(2)
  // AND: it ends showing both changes, Théo’s name standing, never the older one
  await expect(job('Wax and buff the beech bench')).toContainText('done')
  await expect(job('Wax the beech bench')).toHaveCount(0)
  // (settle: a frame applied late would bring the older name back)
  await page.waitForTimeout(1500)
  await expect(job('Wax and buff the beech bench')).toContainText('done')
  await expect(job('Wax the beech bench')).toHaveCount(0)
  // AND: in at most one read of the page, and with no reload
  expect(reads.length, 'the page read itself again more than once').toBeLessThanOrEqual(1)
  expect(documents(), 'the page was reloaded').toBe(0)
  expect(await isSameDocument(page), 'the page was reloaded').toBe(true)
}

test.describe('US-PAGES-DATA-LOADING-ROW-EVENTS: another person’s change reaches an open page over its one connection', () => {
  test(
    'APP-PAGES-ROW-EVENTS-001: another person’s edit shows in a grid and a list with no read of the table, marked briefly as changed by someone else',
    { tag: ['@spec', '@domain:pages'] },
    async ({
      page,
      browser,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      signIn,
    }) => {
      // GIVEN: Léa has the jobs page open; the grid and the list show the oak worktop as open
      await bootWorkshop({
        startServerWithSchema,
        executeQuery,
        createAuthenticatedAdmin,
        createAuthenticatedMember,
        signIn,
      })
      await page.goto('/jobs')
      await expect(gridRow(page, JOBS[0]).locator('td[data-field="status"]')).toHaveText('open')
      await expect(listItem(page, 'jobs-list', JOBS[0])).toContainText('open')
      await markDocument(page)
      const theo = await otherPerson(browser, page, THEO)
      const reads = countReads(page)

      // WHEN: Théo, at his own desk, marks the oak worktop done
      const edited = await theo.request.patch('/api/tables/jobs/records/1', {
        data: { fields: { status: 'done' } },
      })
      expect(edited.ok(), `edit failed: ${edited.status()}`).toBe(true)

      // THEN: both elements show it, the grid row marked as changed by someone else
      const row = gridRow(page, JOBS[0])
      await expect(row.locator('td[data-field="status"]')).toHaveText('done')
      await expect(row).toHaveAttribute('data-remote-change', 'true')
      await expect(listItem(page, 'jobs-list', JOBS[0])).toContainText('done')

      // AND: the page read nothing to show it, and was never reloaded
      expect(reads.map((request) => request.url())).toEqual([])
      expect(await isSameDocument(page), 'the page was reloaded').toBe(true)
      await theo.close()
    }
  )

  test(
    'APP-PAGES-ROW-EVENTS-002: another person’s new record appears in a list holding every record, and on a grid page that cannot hold it only the total moves until the reader turns the page',
    { tag: ['@spec', '@domain:pages'] },
    async ({
      page,
      browser,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      signIn,
    }) => {
      // GIVEN: Léa has the jobs page open: the list holds the four jobs, the grid
      // the first three of four
      await bootWorkshop({
        startServerWithSchema,
        executeQuery,
        createAuthenticatedAdmin,
        createAuthenticatedMember,
        signIn,
      })
      await page.goto('/jobs')
      await expect(page.getByTestId('jobs-list').getByRole('listitem')).toHaveCount(4)
      const pager = page.getByTestId('jobs-grid').locator('[data-pagination]')
      await expect(pager).toContainText(/1–3 of 4(?!\d)/)
      await markDocument(page)
      const theo = await otherPerson(browser, page, THEO)

      // WHEN: Théo adds a job
      const created = await theo.request.post('/api/tables/jobs/records', {
        data: { fields: { title: 'Plane the cherry door', status: 'open' } },
      })
      expect(created.status()).toBe(201)

      // THEN: the list shows it at its place, the last
      await expect(page.getByTestId('jobs-list').getByRole('listitem')).toHaveCount(5)
      await expect(page.getByTestId('jobs-list').getByRole('listitem').last()).toContainText(
        'Plane the cherry door'
      )

      // AND: the grid's first page does not draw it, but its total says there is one more
      await expect(pager).toContainText(/1–3 of 5(?!\d)/)
      await expect(gridRow(page, 'Plane the cherry door')).toHaveCount(0)
      expect(await isSameDocument(page), 'the page was reloaded').toBe(true)

      // WHEN: she turns the page
      await page.getByTestId('jobs-grid').getByRole('button', { name: 'Next page' }).click()

      // THEN: the new job is there
      await expect(gridRow(page, 'Plane the cherry door')).toBeVisible()
      await theo.close()
    }
  )

  test(
    'APP-PAGES-ROW-EVENTS-003: another person’s delete removes the row from a grid and the card from a board, with no read of the rows',
    { tag: ['@spec', '@domain:pages'] },
    async ({
      page,
      browser,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      signIn,
    }) => {
      // GIVEN: Léa has the jobs grid in one tab and the board in another
      await bootWorkshop({
        startServerWithSchema,
        executeQuery,
        createAuthenticatedAdmin,
        createAuthenticatedMember,
        signIn,
      })
      await page.goto('/jobs')
      await expect(gridRow(page, JOBS[1])).toBeVisible()
      const board = await page.context().newPage()
      await board.goto(new URL('/board', page.url()).toString())
      await expect(board.locator(`${KANBAN} [data-column="open"]`).getByText(JOBS[1])).toBeVisible()
      const theo = await otherPerson(browser, page, THEO)
      const gridReads = countReads(page)

      // WHEN: Théo deletes the walnut shelves job
      const deleted = await theo.request.delete('/api/tables/jobs/records/2')
      expect(deleted.ok(), `delete failed: ${deleted.status()}`).toBe(true)

      // THEN: the row leaves the grid and the card leaves the board
      await expect(gridRow(page, JOBS[1])).toHaveCount(0)
      await expect(board.locator(KANBAN).getByText(JOBS[1])).toHaveCount(0)

      // AND: the grid's page read nothing to remove it
      expect(gridReads.map((request) => request.url())).toEqual([])
      await board.close()
      await theo.close()
    }
  )

  test(
    'APP-PAGES-ROW-EVENTS-004: a row that leaves the reader’s view by a row rule disappears from her list, and no frame she receives names what it became',
    { tag: ['@spec', '@domain:pages'] },
    async ({
      page,
      browser,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      signIn,
    }) => {
      // GIVEN: Léa sees her two costings; the third is Théo's
      await bootWorkshop({
        startServerWithSchema,
        executeQuery,
        createAuthenticatedAdmin,
        createAuthenticatedMember,
        signIn,
      })
      const frames = recordFrames(page)
      await page.goto('/costings')
      const costings = page.getByTestId('costings-list').getByRole('listitem')
      await expect(costings).toHaveCount(2)
      const ines = await otherPerson(browser, page, INES)
      const framesBefore = frames.length

      // WHEN: Inès reassigns the oak kitchen costing to Théo
      const reassigned = await ines.request.patch('/api/tables/costings/records/1', {
        data: { fields: { assignee: THEO.email } },
      })
      expect(reassigned.ok(), `reassign failed: ${reassigned.status()}`).toBe(true)

      // THEN: it leaves Léa's list
      await expect(costings).toHaveCount(1)
      await expect(costings.filter({ hasText: 'Oak kitchen costing' })).toHaveCount(0)

      // AND: a frame reached her (the withdrawal), and none of what she received
      // since names the costing's title or the person it now belongs to
      const received = frames.slice(framesBefore)
      expect(received.length).toBeGreaterThan(0)
      for (const frame of received) {
        expect(frame).not.toContain('Oak kitchen costing')
        expect(frame).not.toContain(THEO.email)
      }
      await ines.close()
    }
  )

  test(
    'APP-PAGES-ROW-EVENTS-005: a record the reader may not see sends her no frame and no read, while one she may see, written at the same time, appears',
    { tag: ['@spec', '@domain:pages'] },
    async ({
      page,
      browser,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      signIn,
    }) => {
      // GIVEN: Léa has her costings open
      await bootWorkshop({
        startServerWithSchema,
        executeQuery,
        createAuthenticatedAdmin,
        createAuthenticatedMember,
        signIn,
      })
      const frames = recordFrames(page)
      await page.goto('/costings')
      const costings = page.getByTestId('costings-list').getByRole('listitem')
      await expect(costings).toHaveCount(2)
      const ines = await otherPerson(browser, page, INES)
      const framesBefore = frames.length

      // WHEN: Inès creates a costing for Théo, then one for Léa
      for (const [title, assignee] of [
        ['Spruce bench costing', THEO.email],
        ['Elm table costing', LEA.email],
      ] as const) {
        const created = await ines.request.post('/api/tables/costings/records', {
          data: { fields: { title, assignee } },
        })
        expect(created.status()).toBe(201)
      }

      // THEN (control): Léa's costing appears
      await expect(costings.filter({ hasText: 'Elm table costing' })).toBeVisible()

      // AND: nothing she received names Théo's costing, and her list never shows it
      for (const frame of frames.slice(framesBefore)) {
        expect(frame).not.toContain('Spruce bench costing')
      }
      await expect(costings).toHaveCount(3)
      await expect(costings.filter({ hasText: 'Spruce bench costing' })).toHaveCount(0)
      await ines.close()
    }
  )

  test(
    'APP-PAGES-ROW-EVENTS-006: five records created at once make a figure read again once, and the board places them without a read',
    { tag: ['@spec', '@domain:pages'] },
    async ({
      page,
      browser,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      signIn,
    }) => {
      // GIVEN: Léa has the board open; four jobs are open
      await bootWorkshop({
        startServerWithSchema,
        executeQuery,
        createAuthenticatedAdmin,
        createAuthenticatedMember,
        signIn,
      })
      const opening = countReads(page)
      await page.goto('/board')
      const figure = page.getByTestId('open-jobs').locator('[data-role="kpi-value"]')
      await expect(figure).toHaveText('4')
      await boardOpened(page, opening)
      const theo = await otherPerson(browser, page, THEO)
      const reads = countReads(page)

      // WHEN: Théo creates five open jobs in one batch
      const batch = await theo.request.post('/api/tables/jobs/records/batch', {
        data: {
          records: [
            'Cut the beech legs',
            'Turn the maple knobs',
            'Stain the pine frame',
            'Wax the teak tray',
            'Drill the elm board',
          ].map((title) => ({ fields: { title, status: 'open' } })),
        },
      })
      expect(batch.status()).toBe(201)

      // THEN: the figure counts nine and the board shows the five cards
      await expect(figure).toHaveText('9')
      await expect(
        page.locator(`${KANBAN} [data-column="open"]`).getByText('Drill the elm board')
      ).toBeVisible()

      // AND: the page sent exactly one read for the burst, the figure's
      expect(reads.map((request) => request.url())).toHaveLength(1)
      await theo.close()
    }
  )

  test(
    'APP-PAGES-ROW-EVENTS-007: a write of more than one hundred records makes the list read itself again once, never row by row',
    { tag: ['@spec', '@domain:pages'] },
    async ({
      page,
      browser,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      signIn,
    }) => {
      // GIVEN: Léa has the feed of jobs open
      await bootWorkshop({
        startServerWithSchema,
        executeQuery,
        createAuthenticatedAdmin,
        createAuthenticatedMember,
        signIn,
      })
      await page.goto('/feed')
      await expect(page.getByTestId('jobs-feed').getByRole('listitem')).toHaveCount(4)
      const theo = await otherPerson(browser, page, THEO)
      const reads = countReads(page)

      // WHEN: Théo imports 101 jobs in one batch
      const batch = await theo.request.post('/api/tables/jobs/records/batch', {
        data: {
          records: Array.from({ length: 101 }, (_, index) => ({
            fields: { title: `Imported job ${String(index + 1).padStart(3, '0')}`, status: 'open' },
          })),
        },
      })
      expect(batch.status()).toBe(201)

      // THEN: the feed shows the imported jobs
      await expect(
        page.getByTestId('jobs-feed').getByRole('listitem').filter({ hasText: 'Imported job 001' })
      ).toBeVisible()

      // AND: it got them through one read of its own
      expect(reads.map((request) => request.url())).toHaveLength(1)
      await theo.close()
    }
  )

  test(
    'APP-PAGES-ROW-EVENTS-008: a record the reader is editing keeps her typing when another person changes it, takes the other fields, and tells her',
    { tag: ['@spec', '@domain:pages'] },
    async ({
      page,
      browser,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      signIn,
    }) => {
      // GIVEN: Léa is rewriting the oak worktop's title in the grid, not saved yet
      await bootWorkshop({
        startServerWithSchema,
        executeQuery,
        createAuthenticatedAdmin,
        createAuthenticatedMember,
        signIn,
      })
      await page.goto('/jobs')
      const editor = await openTitleEditor(page, JOBS[0])
      await editor.fill('Sand and oil the oak worktop')
      const theo = await otherPerson(browser, page, THEO)

      // WHEN: Théo marks the same job done and renames it
      const edited = await theo.request.patch('/api/tables/jobs/records/1', {
        data: { fields: { title: 'Sand the oak top', status: 'done' } },
      })
      expect(edited.ok(), `edit failed: ${edited.status()}`).toBe(true)

      // THEN: the status takes his value, her editor still holds what she typed,
      // and a notice beside it says someone else changed the record
      await expect(
        page.getByTestId('jobs-grid').locator('td[data-field="status"]').first()
      ).toHaveText('done')
      await expect(
        page.getByRole('status').filter({ hasText: 'Someone else changed this record.' })
      ).toBeVisible()
      await expect(editor).toHaveValue('Sand and oil the oak worktop')
      await theo.close()
    }
  )

  test.fixme(
    'APP-PAGES-ROW-EVENTS-009: a list the server draws shows another person’s new records through regions requests, at most two for three writes made together',
    { tag: ['@spec', '@domain:pages'] },
    async ({
      page,
      browser,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      signIn,
    }) => {
      // GIVEN: Léa has the desk open, its list drawn by the server
      await bootWorkshop({
        startServerWithSchema,
        executeQuery,
        createAuthenticatedAdmin,
        createAuthenticatedMember,
        signIn,
      })
      await page.goto('/desk')
      await expect(page.getByTestId('desk-list')).toContainText(JOBS[3])
      await markDocument(page)
      const theo = await otherPerson(browser, page, THEO)
      const regions: Request[] = []
      page.on('request', (request) => {
        const url = new URL(request.url())
        if (
          request.headers()['x-sovrium-partial'] === 'regions' ||
          url.searchParams.get('_partial') === 'regions'
        ) {
          regions.push(request)
        }
      })

      // WHEN: Théo adds three jobs at once
      await Promise.all(
        ['Square the oak legs', 'Brace the walnut frame', 'Seal the ash seat'].map(
          async (title) => {
            const created = await theo.request.post('/api/tables/jobs/records', {
              data: { fields: { title, status: 'open' } },
            })
            expect(created.status()).toBe(201)
          }
        )
      )

      // THEN: the desk shows all three, in the same document
      for (const title of ['Square the oak legs', 'Brace the walnut frame', 'Seal the ash seat']) {
        await expect(page.getByTestId('desk-list')).toContainText(title)
      }
      expect(await isSameDocument(page), 'the page was reloaded').toBe(true)

      // AND: through one or two regions requests, never one per write
      expect(regions.length).toBeGreaterThanOrEqual(1)
      expect(regions.length).toBeLessThanOrEqual(2)
      await theo.close()
    }
  )

  test(
    'APP-PAGES-ROW-EVENTS-010: the reader’s own edit in one tab shows in her other tab, and the tab that wrote reads nothing for its own echo',
    { tag: ['@spec', '@domain:pages'] },
    async ({
      page,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      signIn,
    }) => {
      // GIVEN: Léa has the jobs page open in two tabs
      await bootWorkshop({
        startServerWithSchema,
        executeQuery,
        createAuthenticatedAdmin,
        createAuthenticatedMember,
        signIn,
      })
      await page.goto('/jobs')
      const other = await page.context().newPage()
      await other.goto(new URL('/jobs', page.url()).toString())
      await expect(gridRow(other, JOBS[2])).toBeVisible()
      const writerReads = countReads(page)

      // WHEN: in the first tab she renames the ash stool job in the grid
      const editor = await openTitleEditor(page, JOBS[2])
      const saved = page.waitForResponse(
        (response) =>
          response.request().method() === 'PATCH' &&
          new URL(response.url()).pathname === '/api/tables/jobs/records/3'
      )
      await editor.fill('Oil and wax the ash stool')
      await editor.press('Enter')
      expect((await saved).ok()).toBe(true)

      // THEN: her other tab shows the new title
      await expect(gridRow(other, 'Oil and wax the ash stool')).toBeVisible()

      // AND: the tab that wrote shows it too, and read nothing for its own echo
      await expect(gridRow(page, 'Oil and wax the ash stool')).toBeVisible()
      expect(writerReads.map((request) => request.url())).toEqual([])
      await other.close()
    }
  )

  test(
    'APP-PAGES-ROW-EVENTS-011: a comment thread follows its record with no key, over the page’s one connection',
    { tag: ['@spec', '@domain:pages'] },
    async ({
      page,
      browser,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      signIn,
    }) => {
      // GIVEN: Léa has the ticket's thread open; it holds Théo's question
      await bootWorkshop({
        startServerWithSchema,
        executeQuery,
        createAuthenticatedAdmin,
        createAuthenticatedMember,
        signIn,
      })
      const sockets: string[] = []
      page.on('websocket', (socket) => sockets.push(new URL(socket.url()).pathname))
      await page.goto('/ticket')
      const theo = await otherPerson(browser, page, THEO)
      const question = await theo.request.post('/api/tables/tickets/records/1/comments', {
        data: { content: 'Is the oak worktop cut to size?' },
      })
      expect(question.status()).toBe(201)
      // The page is counted from its reload: the view before it held its own connection.
      const socketsBefore = sockets.length
      await page.reload()
      await expect(page.getByText('Is the oak worktop cut to size?')).toBeVisible()
      await markDocument(page)

      // WHEN: Inès, at her own desk, answers
      const ines = await otherPerson(browser, page, INES)
      const reply = await ines.request.post('/api/tables/tickets/records/1/comments', {
        data: { content: 'Yes, 2.40 m, edges sanded.' },
      })
      expect(reply.status()).toBe(201)

      // THEN: the answer appears in Léa's thread, the page never reloaded
      await expect(page.getByText('Yes, 2.40 m, edges sanded.')).toBeVisible()
      expect(await isSameDocument(page), 'the page was reloaded').toBe(true)

      // AND: the page holds one realtime connection, the app connection
      expect(sockets.slice(socketsBefore)).toEqual(['/api/realtime/connection'])
      await ines.close()
      await theo.close()
    }
  )

  test(
    'APP-PAGES-ROW-EVENTS-012: a visitor’s page opens no live connection and stays as it is when a signed-in person writes',
    { tag: ['@spec', '@domain:pages'] },
    async ({
      page,
      browser,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      signIn,
    }) => {
      // GIVEN: a visitor, signed in nowhere, reads the notices
      await bootWorkshop({
        startServerWithSchema,
        executeQuery,
        createAuthenticatedAdmin,
        createAuthenticatedMember,
        signIn,
      })
      await page.goto('/notices')
      const visitorContext = await browser.newContext({ baseURL: new URL(page.url()).origin })
      const visitor = await visitorContext.newPage()
      const sockets: string[] = []
      visitor.on('websocket', (socket) => sockets.push(socket.url()))
      await visitor.goto('/notices')
      const notices = visitor.getByTestId('notices-list').getByRole('listitem')
      await expect(notices).toHaveCount(1)
      const reads = countReads(visitor)

      // WHEN: Léa, signed in, posts a notice
      const posted = await page.request.post('/api/tables/notices/records', {
        data: { fields: { title: 'Varnish room open on Saturday' } },
      })
      expect(posted.status()).toBe(201)

      // THEN (control): the notice is written; a reload shows it to the visitor
      const fresh = await visitorContext.newPage()
      await fresh.goto('/notices')
      await expect(fresh.getByTestId('notices-list').getByRole('listitem')).toHaveCount(2)

      // AND: the visitor's open page opened no connection, read nothing and did not change
      expect(sockets).toEqual([])
      expect(reads.map((request) => request.url())).toEqual([])
      await expect(notices).toHaveCount(1)
      await visitorContext.close()
    }
  )

  // ─── DEC-1675, amendment 1 ───────────

  test(
    'APP-PAGES-ROW-EVENTS-013: a record another person writes while the page is on its way to the reader shows once the page is open, with no reload',
    { tag: ['@spec', '@domain:pages'] },
    async ({
      page,
      browser,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      signIn,
    }) => {
      // GIVEN: Léa is signed in; Théo is at his own desk
      await bootWorkshop({
        startServerWithSchema,
        executeQuery,
        createAuthenticatedAdmin,
        createAuthenticatedMember,
        signIn,
      })
      await page.goto('/notices')
      const theo = await otherPerson(browser, page, THEO)

      // WHEN: Léa opens the feed, and Théo adds a job after the server has drawn
      // her page but before it reaches her browser
      const served = { html: '' }
      await page.route('**/feed', async (route) => {
        const response = await route.fetch()
        served.html = await response.text()
        const created = await theo.request.post('/api/tables/jobs/records', {
          data: { fields: { title: 'Plane the elm bench' } },
        })
        expect(created.status()).toBe(201)
        await route.fulfill({ response })
      })
      await page.goto('/feed')
      await markDocument(page)

      // THEN: the page she was sent did not hold the job, and her open page shows it
      expect(served.html).toContain(JOBS[0])
      expect(served.html).not.toContain('Plane the elm bench')
      await expect(listItem(page, 'jobs-feed', 'Plane the elm bench')).toBeVisible()
      expect(await isSameDocument(page), 'the page was reloaded').toBe(true)
      await theo.close()
    }
  )

  test(
    'APP-PAGES-ROW-EVENTS-014: a record another person writes while the server is still drawing the page shows once the page is open, with no reload',
    { tag: ['@spec', '@domain:pages'] },
    async ({
      page,
      browser,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      signIn,
    }) => {
      // GIVEN: Léa is signed in; Théo is at his own desk; the notices table is
      // held for two seconds, so the front desk, which reads the jobs and then
      // the notices, is still being drawn while it waits
      await bootWorkshop({
        startServerWithSchema,
        executeQuery,
        createAuthenticatedAdmin,
        createAuthenticatedMember,
        signIn,
      })
      await page.goto('/notices')
      // The server keeps the notices answer it just drew; a no-op write makes it miss,
      // so the front desk asks the database again and its draw waits on the lock below.
      await executeQuery('UPDATE notices SET title = title')
      const theo = await otherPerson(browser, page, THEO)
      const held = executeQuery([
        'LOCK TABLE notices IN ACCESS EXCLUSIVE MODE',
        'SELECT pg_sleep(2)',
      ])
      await expect
        .poll(async () => {
          const locks = await executeQuery(
            `SELECT count(*)::int AS n FROM pg_locks l JOIN pg_class c ON c.oid = l.relation
              WHERE c.relname = 'notices' AND l.granted AND l.mode = 'AccessExclusiveLock'`
          )
          return Number(locks.rows[0]?.n ?? 0)
        })
        .toBe(1)

      // WHEN: Léa opens the front desk, and Théo adds a job while the page waits on the notices
      const opened = page.goto('/front-desk')
      await expect
        .poll(async () => {
          const waiting = await executeQuery(
            `SELECT count(*)::int AS n FROM pg_stat_activity
              WHERE wait_event_type = 'Lock' AND query ILIKE '%notices%'`
          )
          return Number(waiting.rows[0]?.n ?? 0)
        })
        .toBeGreaterThan(0)
      const created = await theo.request.post('/api/tables/jobs/records', {
        data: { fields: { title: 'Plane the elm bench' } },
      })
      expect(created.status()).toBe(201)
      await held
      await opened
      await markDocument(page)

      // THEN: her open front desk shows the job, without a reload
      await expect(listItem(page, 'desk-jobs', 'Plane the elm bench')).toBeVisible()
      expect(await isSameDocument(page), 'the page was reloaded').toBe(true)
      await theo.close()
    }
  )

  test(
    'APP-PAGES-ROW-EVENTS-015: after the reader moves to another page in place, that page follows other people’s changes and the page she left no longer does',
    { tag: ['@spec', '@domain:pages'] },
    async ({
      page,
      browser,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      signIn,
    }) => {
      // GIVEN: Léa has the office open, its connection live
      await bootWorkshop({
        startServerWithSchema,
        executeQuery,
        createAuthenticatedAdmin,
        createAuthenticatedMember,
        signIn,
      })
      const open = { sockets: 0 }
      page.on('websocket', (socket) => {
        if (new URL(socket.url()).pathname !== '/api/realtime/connection') return
        open.sockets += 1
        socket.on('close', () => {
          open.sockets -= 1
        })
      })
      const frames = recordFrames(page)
      await page.goto('/office')
      await expect(listItem(page, 'office-jobs', JOBS[0])).toBeVisible()
      await markDocument(page)
      const theo = await otherPerson(browser, page, THEO)

      // WHEN: she moves to the notice board from the sidebar, in place
      await page
        .locator('#office-sidebar')
        .getByRole('link', { name: 'Notice board', exact: true })
        .click()
      await expect(page.getByTestId('board-notices')).toBeVisible()
      expect(await isSameDocument(page), 'the page was reloaded').toBe(true)
      const framesBefore = frames.length

      // AND: Théo posts a notice, then renames a job the office shows
      const posted = await theo.request.post('/api/tables/notices/records', {
        data: { fields: { title: 'Varnish room open on Saturday' } },
      })
      expect(posted.status()).toBe(201)
      const renamed = await theo.request.patch('/api/tables/jobs/records/2', {
        data: { fields: { title: 'Fit the walnut bookcase' } },
      })
      expect(renamed.ok(), `edit failed: ${renamed.status()}`).toBe(true)

      // THEN: the notice board shows his notice, without a reload
      await expect(listItem(page, 'board-notices', 'Varnish room open on Saturday')).toBeVisible()
      expect(await isSameDocument(page), 'the page was reloaded').toBe(true)

      // AND: nothing about the office's jobs reaches the page she left, over one connection
      expect(frames.slice(framesBefore).join('\n')).not.toContain('Fit the walnut bookcase')
      expect(open.sockets).toBe(1)
      await theo.close()
    }
  )

  test(
    'APP-PAGES-ROW-EVENTS-016: two comment threads on one page each follow their record, and a comment on one reads only that thread again',
    { tag: ['@spec', '@domain:pages'] },
    async ({
      page,
      browser,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      signIn,
    }) => {
      // GIVEN: Léa has a page open with the threads of two tickets
      await bootWorkshop({
        startServerWithSchema,
        executeQuery,
        createAuthenticatedAdmin,
        createAuthenticatedMember,
        signIn,
      })
      await executeQuery("INSERT INTO tickets (title) VALUES ('Moreau bookcase')")
      const mounted = threadsRead(page)
      await page.goto('/tickets-pair')
      await markDocument(page)
      // Both threads have mounted and read themselves once: what is counted below is what the comment causes
      await expect.poll(() => mounted.size).toBe(2)
      const threadReads: string[] = []
      page.on('request', (request) => {
        const match = /\/api\/tables\/tickets\/records\/(\d+)\/comments/.exec(request.url())
        if (request.method() === 'GET' && match !== null) threadReads.push(match[1] ?? '')
      })
      const theo = await otherPerson(browser, page, THEO)

      // WHEN: Théo comments on the second ticket
      const posted = await theo.request.post('/api/tables/tickets/records/2/comments', {
        data: { content: 'The Moreau bookcase needs a back panel.' },
      })
      expect(posted.status()).toBe(201)

      // THEN: the second thread shows it, without a reload
      await expect(page.getByText('The Moreau bookcase needs a back panel.')).toBeVisible()
      expect(await isSameDocument(page), 'the page was reloaded').toBe(true)

      // AND: only the second thread was read again
      expect(threadReads).not.toContain('1')
      await theo.close()
    }
  )

  test(
    'APP-PAGES-ROW-EVENTS-017: a reader who may no longer read a record receives nothing more about its comments',
    { tag: ['@spec', '@domain:pages'] },
    async ({
      page,
      browser,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      signIn,
    }) => {
      // GIVEN: Léa follows the thread of the oak kitchen costing, assigned to her
      await bootWorkshop({
        startServerWithSchema,
        executeQuery,
        createAuthenticatedAdmin,
        createAuthenticatedMember,
        signIn,
      })
      const frames = recordFrames(page)
      await page.goto('/costing-thread')
      const ines = await otherPerson(browser, page, INES)
      const theo = await otherPerson(browser, page, THEO)
      const first = await ines.request.post('/api/tables/costings/records/1/comments', {
        data: { content: 'Quote the oak at the March price.' },
      })
      expect(first.status()).toBe(201)
      await expect(page.getByText('Quote the oak at the March price.')).toBeVisible()

      // WHEN: Inès reassigns the costing to Théo, so Léa may no longer read it,
      // and Théo comments on it
      const reassigned = await ines.request.patch('/api/tables/costings/records/1', {
        data: { fields: { assignee: THEO.email } },
      })
      expect(reassigned.ok(), `reassign failed: ${reassigned.status()}`).toBe(true)
      const framesBefore = frames.length
      const second = await theo.request.post('/api/tables/costings/records/1/comments', {
        data: { content: 'Walnut edging added to the quote.' },
      })
      expect(second.status()).toBe(201)

      // THEN (control): Inès, who may read it, sees the comment arrive
      const control = await ines.newPage()
      await control.goto('/costing-thread')
      await expect(control.getByText('Walnut edging added to the quote.')).toBeVisible()

      // AND: Léa's connection received no frame about the costing's comments since
      expect(
        frames.slice(framesBefore).filter((frame) => frame.includes('"type":"comment"'))
      ).toEqual([])
      await expect(page.getByText('Walnut edging added to the quote.')).toHaveCount(0)
      await theo.close()
      await ines.close()
    }
  )

  test(
    'APP-PAGES-ROW-EVENTS-018: when the reader saves a field another person changed since she started, she is told and keeps her value to save again or discard',
    { tag: ['@spec', '@domain:pages'] },
    async ({
      page,
      browser,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      signIn,
    }) => {
      // GIVEN: Léa is rewriting the oak worktop's title in the grid
      await bootWorkshop({
        startServerWithSchema,
        executeQuery,
        createAuthenticatedAdmin,
        createAuthenticatedMember,
        signIn,
      })
      await page.goto('/jobs')
      const editor = await openTitleEditor(page, JOBS[0])
      await editor.fill('Sand and oil the oak worktop')
      const theo = await otherPerson(browser, page, THEO)

      // AND: Théo renames the same job meanwhile
      const renamed = await theo.request.patch('/api/tables/jobs/records/1', {
        data: { fields: { title: 'Sand the oak top' } },
      })
      expect(renamed.ok(), `edit failed: ${renamed.status()}`).toBe(true)
      await expect(
        page.getByRole('status').filter({ hasText: 'Someone else changed this record.' })
      ).toBeVisible()

      // WHEN: she saves
      await editor.press('Enter')

      // THEN: she is told her change was not saved, and her value is still in the editor
      await expect(
        page.getByText('Someone changed this record meanwhile. Your change was not saved.')
      ).toBeVisible()
      await expect(editor).toHaveValue('Sand and oil the oak worktop')

      // AND: Théo's title stands
      const stored = await executeQuery('SELECT title FROM jobs WHERE id = 1')
      expect(stored.rows[0]?.title).toBe('Sand the oak top')
      await theo.close()
    }
  )

  test(
    'APP-PAGES-ROW-EVENTS-019: a sidebar badge counting a table the page shows nothing else of follows another person’s new record, with no reload',
    { tag: ['@spec', '@domain:pages'] },
    async ({
      page,
      browser,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      signIn,
    }) => {
      // GIVEN: Léa has the office open; it lists the jobs, and its sidebar
      // counts one notice beside the notice board's entry
      await bootWorkshop({
        startServerWithSchema,
        executeQuery,
        createAuthenticatedAdmin,
        createAuthenticatedMember,
        signIn,
      })
      await page.goto('/office')
      const badge = page.locator('#office-sidebar [data-island="sidebar-badge"]')
      await expect(badge).toHaveText('1')
      await markDocument(page)
      const theo = await otherPerson(browser, page, THEO)

      // WHEN: Théo posts a notice
      const posted = await theo.request.post('/api/tables/notices/records', {
        data: { fields: { title: 'Varnish room open on Saturday' } },
      })
      expect(posted.status()).toBe(201)

      // THEN: the badge counts two, and the page was not reloaded
      await expect(badge).toHaveText('2')
      expect(await isSameDocument(page), 'the page was reloaded').toBe(true)
      await theo.close()
    }
  )

  test(
    'APP-PAGES-ROW-EVENTS-021: a counted tab that declares no refresh setting follows another person’s new record, with no reload',
    { tag: ['@spec', '@domain:pages'] },
    async ({
      page,
      browser,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      signIn,
    }) => {
      // GIVEN: the workshop, whose tally page counts the notices on a tab; Théo at his own desk
      await bootWorkshop({
        startServerWithSchema,
        executeQuery,
        createAuthenticatedAdmin,
        createAuthenticatedMember,
        signIn,
      })
      await page.goto('/notices')
      const theo = await otherPerson(browser, page, THEO)

      // WHEN: Théo posts a notice while Léa has the tally open
      // THEN: her tab counts one more, in the same document
      await expectCountedTabFollowsNewRecord(page, theo, 'Sawdust bins emptied on Mondays')
      await theo.close()
    }
  )

  test(
    'APP-PAGES-ROW-EVENTS-022: a conversation frame bound to a table with no refresh setting shows another person’s new record, with no reload',
    { tag: ['@spec', '@domain:pages'] },
    async ({
      page,
      browser,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      signIn,
    }) => {
      // GIVEN: the workshop, whose notice chat is a conversation frame over the notices; Théo at his own desk
      await bootWorkshop({
        startServerWithSchema,
        executeQuery,
        createAuthenticatedAdmin,
        createAuthenticatedMember,
        signIn,
      })
      await page.goto('/notices')
      const theo = await otherPerson(browser, page, THEO)

      // WHEN: Théo posts a notice while Léa has the chat open
      // THEN: it shows in her frame, in the same document
      await expectMessageScrollerFollowsNewRecord(page, theo, 'Clamps are back on the wall rack')
      await theo.close()
    }
  )

  test(
    'APP-PAGES-ROW-EVENTS-023: a conversation frame shows a record another person wrote while the page’s scripts were still loading, with no reload',
    { tag: ['@spec', '@domain:pages'] },
    async ({
      page,
      browser,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      signIn,
    }) => {
      // GIVEN: the workshop; Théo at his own desk
      await bootWorkshop({
        startServerWithSchema,
        executeQuery,
        createAuthenticatedAdmin,
        createAuthenticatedMember,
        signIn,
      })
      await page.goto('/notices')
      const theo = await otherPerson(browser, page, THEO)

      // WHEN: Théo posts a notice while Léa's chat is still loading its scripts
      // THEN: the frame shows it once it is live
      await expectMessageScrollerCatchesUpOnOpening(page, theo, 'Glue-up at four, bench two')
      await theo.close()
    }
  )

  test(
    'APP-PAGES-ROW-EVENTS-025: a record’s own page is not read again when another person changes other records of its table, even to the values they hold, and shows its own record’s change after one read',
    { tag: ['@spec', '@domain:pages'] },
    async ({
      page,
      browser,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      signIn,
    }) => {
      // GIVEN: the workshop, whose job sheet shows one job and a live grid of every job; Théo at his own desk
      await bootWorkshop({
        startServerWithSchema,
        executeQuery,
        createAuthenticatedAdmin,
        createAuthenticatedMember,
        signIn,
      })
      await page.goto('/notices')
      const theo = await otherPerson(browser, page, THEO)

      // WHEN: Théo changes the other jobs, then job 1, while Léa has job 1's sheet open
      // THEN: her sheet is read again only for job 1's change
      await expectRecordPageKeepsStillWhenOtherRecordsChange(page, theo)
      await theo.close()
    }
  )

  test(
    'APP-PAGES-ROW-EVENTS-035: a record’s own page shows the new total of its related records when another person adds one, after at most one read of the page and with no reload',
    { tag: ['@spec', '@domain:pages'] },
    async ({
      page,
      browser,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      signIn,
    }) => {
      // GIVEN: a commission 400 was spent on, whose page shows that total and lists the expenses;
      // Léa has it open, and Théo is at his own desk
      await bootWorkshop({
        startServerWithSchema,
        executeQuery,
        createAuthenticatedAdmin,
        createAuthenticatedMember,
        signIn,
      })
      await page.goto('/notices')
      const theo = await otherPerson(browser, page, THEO)

      // WHEN: Théo adds an expense of 250 to it, and changes nothing on the commission itself
      // THEN: Léa's page lists the expense and shows 650 spent
      await expectRecordPageFollowsItsRelatedRecords(page, theo)
      await theo.close()
    }
  )

  // ─── Regression ───────────────────────────────────────────────────────────

  test.fixme(
    'APP-PAGES-ROW-EVENTS-020: a page that loads the app’s script carries neither the connection script nor the sidebar’s current-entry script of its own, still marks the sidebar entry the reader moved to, and still shows another person’s change with no reload',
    { tag: ['@spec', '@domain:pages'] },
    async ({
      page,
      browser,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      signIn,
    }) => {
      // GIVEN: Léa is signed in to the workshop; Théo is at his own desk
      await bootWorkshop({
        startServerWithSchema,
        executeQuery,
        createAuthenticatedAdmin,
        createAuthenticatedMember,
        signIn,
      })

      // WHEN: she opens the board, a page of islands that loads the app's script
      const served = await page.goto('/board')
      const html = (await served?.text()) ?? ''
      await markDocument(page)

      // THEN (control): the page she was served is the board, with its script
      expect(html).toContain('data-island')
      expect(html).toMatch(/<script[^>]+src="[^"]+"/)

      // AND: the document itself holds nothing that opens the connection — that
      // travels with the script the page already loads. What the document keeps
      // is the moment its reads began, on the main region's opening tag: the
      // first part of a page sent in parts (DEC-1670 point 50; the page in
      // parts itself is held by APP-PAGES-STREAMING-015)
      expect(html).not.toContain('/api/realtime/connection')

      // WHEN: Théo adds an open job
      const theo = await otherPerson(browser, page, THEO)
      const created = await theo.request.post('/api/tables/jobs/records', {
        data: { fields: { title: 'Sand the walnut shelf', status: 'open' } },
      })
      expect(created.status()).toBe(201)

      // THEN: her board shows it, without a reload
      await expect(
        page.locator(`${KANBAN} [data-column="open"]`).getByText('Sand the walnut shelf')
      ).toBeVisible()
      expect(await isSameDocument(page), 'the page was reloaded').toBe(true)

      // WHEN: she opens the office, a page with a grouped sidebar and an island
      const office = await page.goto('/office')
      const officeHtml = (await office?.text()) ?? ''
      await markDocument(page)

      // THEN (control): the office draws its sidebar entries and loads the app's script
      expect(officeHtml).toContain('data-sidebar-entry')
      expect(officeHtml).toMatch(/<script[^>]+src="[^"]+"/)

      // AND: the document carries neither the connection's script nor the
      // sidebar's mark mover — both travel with the script the page already
      // loads; the document keeps the sidebar's state classes for the mover to
      // read (DEC-1670 point 62)
      expect(officeHtml).not.toContain('/api/realtime/connection')
      expect(officeHtml).not.toContain('a[data-sidebar-entry]')

      // WHEN: she moves to the notice board from the sidebar, in place
      const sidebar = page.locator('#office-sidebar')
      await sidebar.getByRole('link', { name: 'Notice board', exact: true }).click()
      await expect(page.getByTestId('board-notices')).toBeVisible()
      expect(await isSameDocument(page), 'the page was reloaded').toBe(true)

      // THEN: the sidebar marks the notice board as the page she is reading, and no longer the office
      await expect(
        sidebar.getByRole('link', { name: 'Notice board', exact: true })
      ).toHaveAttribute('aria-current', 'page')
      await expect(sidebar.getByRole('link', { name: 'Office', exact: true })).not.toHaveAttribute(
        'aria-current',
        'page'
      )

      // WHEN: Théo posts a notice
      const posted = await theo.request.post('/api/tables/notices/records', {
        data: { fields: { title: 'Glue the oak drawer fronts' } },
      })
      expect(posted.status()).toBe(201)

      // THEN: the notice board shows it, without a reload
      await expect(listItem(page, 'board-notices', 'Glue the oak drawer fronts')).toBeVisible()
      expect(await isSameDocument(page), 'the page was reloaded').toBe(true)
      await theo.close()
    }
  )

  // a colleague's change of a relationship carries the record's name, judged for the reader
  test(
    'APP-PAGES-ROW-EVENTS-024: another person’s change of a relationship shows in a grid as the related record’s display field, never its key, with no read',
    { tag: ['@spec', '@domain:pages'] },
    async ({
      page,
      browser,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      signIn,
    }) => {
      // GIVEN: two benches; the oak worktop repair is done at the window bench,
      // and Léa has the repairs grid open, which names that bench
      await bootWorkshop({
        startServerWithSchema,
        executeQuery,
        createAuthenticatedAdmin,
        createAuthenticatedMember,
        signIn,
      })
      await executeQuery(
        "INSERT INTO benches (id, name) VALUES (1, 'Window bench'), (2, 'Lathe bench')"
      )
      await executeQuery(
        "INSERT INTO repairs (id, title, bench) VALUES (1, 'Mend the oak worktop', 1), (2, 'Re-glue the ash stool', NULL)"
      )
      await page.goto('/repairs')
      await waitForIslandReady(page, '[data-island="table"]')
      const benchOf = (title: string) =>
        page
          .getByTestId('repairs-grid')
          .getByRole('row')
          .filter({ hasText: title })
          .locator('td[data-field="bench"]')
      // Positive control: the page's own read names the bench, never its key
      await expect(benchOf('Mend the oak worktop')).toHaveText('Window bench')
      await markDocument(page)
      const theo = await otherPerson(browser, page, THEO)
      const reads = countReads(page)

      // WHEN: Théo, at his own desk, moves the oak worktop to the lathe bench,
      // then puts the ash stool, at no bench yet, on the window bench
      const moved = await theo.request.patch('/api/tables/repairs/records/1', {
        data: { fields: { bench: 2 } },
      })
      expect(moved.ok(), `edit failed: ${moved.status()}`).toBe(true)
      const placed = await theo.request.patch('/api/tables/repairs/records/2', {
        data: { fields: { bench: 1 } },
      })
      expect(placed.ok(), `edit failed: ${placed.status()}`).toBe(true)

      // THEN: Léa's grid names each new bench, never its key nor the bench it held before
      await expect(benchOf('Mend the oak worktop')).toHaveText('Lathe bench')
      await expect(benchOf('Re-glue the ash stool')).toHaveText('Window bench')

      // AND: the page read nothing to name them, and was never reloaded
      expect(reads.map((request) => request.url())).toEqual([])
      expect(await isSameDocument(page), 'the page was reloaded').toBe(true)
      await theo.close()
    }
  )

  // A guard (DEC-1761 amendment A3), which unit tests also pin
  test(
    'APP-PAGES-ROW-EVENTS-026: on a board holding one page of its records, another person’s new record counts once in its column badge, even when a figure further down the page comes alive within the same burst',
    { tag: ['@spec', '@domain:pages'] },
    async ({
      page,
      browser,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      signIn,
    }) => {
      // GIVEN: the workshop, Léa signed in, Théo at his own desk
      await bootWorkshop({
        startServerWithSchema,
        executeQuery,
        createAuthenticatedAdmin,
        createAuthenticatedMember,
        signIn,
      })
      await page.goto('/notices')
      const theo = await otherPerson(browser, page, THEO)
      // WHEN: Théo creates an open job while the yard's figure, far below the board,
      // comes alive in the burst the job's frame waits in
      // THEN: the open column's badge is the database's count: the job counted once
      await expectBoardCountsANewRecordOnceWhenAnIslandWakesInItsBurst(page, theo, executeQuery)
      await theo.close()
    }
  )

  // Not implemented yet (DEC-1761 amendment A3): a grid the reader groups herself reads its
  // group counts from the server, but another person's change does not move them
  test.fixme(
    'APP-PAGES-ROW-EVENTS-027: in a grid the reader grouped herself, each group header shows the database’s count after another person creates a record or changes the grouped field, with no reload',
    { tag: ['@spec', '@domain:pages'] },
    async ({
      page,
      browser,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      signIn,
    }) => {
      // GIVEN: the workshop, two jobs done beside four open; Léa groups the grid by status
      await bootWorkshop({
        startServerWithSchema,
        executeQuery,
        createAuthenticatedAdmin,
        createAuthenticatedMember,
        signIn,
      })
      await page.goto('/notices')
      const theo = await otherPerson(browser, page, THEO)
      // WHEN: Théo creates an open job, then closes « Sand the oak worktop »
      // THEN: the open and done headers show the database's counts each time
      await expectReaderGroupedGridCountsFollowAnotherPersonsChange(page, theo, executeQuery)
      await theo.close()
    }
  )

  // Not implemented yet (DEC-1761 amendment A3): a plain one-page grid keeps its old total
  test.fixme(
    'APP-PAGES-ROW-EVENTS-028: a grid holding one page of a table it does not filter shows a total one lower when another person deletes a record on no page it holds, with no read and no reload',
    { tag: ['@spec', '@domain:pages'] },
    async ({
      page,
      browser,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      signIn,
    }) => {
      // GIVEN: the workshop, six jobs; Léa's grid holds the first three
      await bootWorkshop({
        startServerWithSchema,
        executeQuery,
        createAuthenticatedAdmin,
        createAuthenticatedMember,
        signIn,
      })
      await page.goto('/notices')
      const theo = await otherPerson(browser, page, THEO)
      // WHEN: Théo deletes a finished job her grid does not hold
      // THEN: her grid's total reads five, with no read and no reload
      await expectOnePageGridTotalDropsWhenAnUnheldRecordIsDeleted(page, theo, executeQuery)
      await theo.close()
    }
  )

  // DEC-1775 point 5: after a drop and a return, one read for the whole page.
  test(
    'APP-PAGES-ROW-EVENTS-029: after its connection drops and comes back, a page whose figure and board read the same table reads them again in one request, never once per element, with no reload',
    { tag: ['@spec', '@domain:pages'] },
    async ({
      page,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      signIn,
    }) => {
      // GIVEN: the workshop, Léa signed in
      await bootWorkshop({
        startServerWithSchema,
        executeQuery,
        createAuthenticatedAdmin,
        createAuthenticatedMember,
        signIn,
      })
      // WHEN: her board's connection drops and comes back
      // THEN: one read for every element, and no reload
      await expectReconnectReadsOnce(page)
    }
  )

  // DEC-1775 point 5: the first new attempt waits between 1 s and 3 s, drawn per page.
  test(
    'APP-PAGES-ROW-EVENTS-030: after its connection drops, a page opens a new one no sooner than one second and no later than three, at a time it draws for itself, so pages dropped together do not come back together',
    { tag: ['@spec', '@domain:pages'] },
    async ({
      page,
      browser,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      signIn,
    }) => {
      // GIVEN: the workshop; Léa's feed draws the shortest spread, Théo's the longest
      await bootWorkshop({
        startServerWithSchema,
        executeQuery,
        createAuthenticatedAdmin,
        createAuthenticatedMember,
        signIn,
      })

      // WHEN: each one's connection drops, a second of her clock apart from nothing else
      const shortest = await connectionsAfterDrop(page, 0, { before: 999, by: 1100 })
      const theo = await otherPerson(browser, page, THEO)
      const longest = await connectionsAfterDrop(await theo.newPage(), 0.999_999, {
        before: 2900,
        by: 3100,
      })

      // THEN: the shortest spread waits one second, the longest three, and neither comes back before
      expect(shortest.atBefore, 'a page came back before one second').toBe(1)
      expect(shortest.atBy, 'the shortest spread did not come back at one second').toBe(2)
      expect(longest.atBefore, 'the longest spread came back before three seconds').toBe(1)
      expect(longest.atBy).toBe(2)
      await theo.close()
    }
  )

  // DEC-1775 point 6: an automation's writes are announced as merged bursts.
  test(
    'APP-PAGES-ROW-EVENTS-031: thirty deliveries whose automation opens a job each reach a reader of the jobs in announcements at least a quarter second apart, at most one read of her page each, and her page shows every job without a reload',
    { tag: ['@spec', '@domain:pages'] },
    async ({
      page,
      browser,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      signIn,
    }) => {
      // GIVEN: the workshop, Léa signed in
      await bootWorkshop({
        startServerWithSchema,
        executeQuery,
        createAuthenticatedAdmin,
        createAuthenticatedMember,
        signIn,
      })
      await page.goto('/feed')
      const theo = await otherPerson(browser, page, THEO)
      // WHEN: Théo records thirty deliveries, each opening a job
      // THEN: merged announcements, bounded reads, every job shown, no reload
      await expectAutomationBurstMerged(page, theo, executeQuery)
      await theo.close()
    }
  )

  // DEC-1775 point 5, amendment A1: a page of lists alone reads them in one request too.
  test(
    'APP-PAGES-ROW-EVENTS-032: after its connection drops and comes back, a page of two lists reading two tables, with no figure and no grid, reads them again in one request, never once per list, with no reload',
    { tag: ['@spec', '@domain:pages'] },
    async ({
      page,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      signIn,
    }) => {
      // GIVEN: the workshop, Léa signed in
      await bootWorkshop({
        startServerWithSchema,
        executeQuery,
        createAuthenticatedAdmin,
        createAuthenticatedMember,
        signIn,
      })
      // WHEN: her front desk's connection drops and comes back
      // THEN: one read for both lists, and no reload
      await expectListsOnlyPageReconnectReadsOnce(page)
    }
  )

  // DEC-1775 point 5, amendment A1: a page that gave up tries again when it has a reason to.
  test(
    'APP-PAGES-ROW-EVENTS-033: a page whose five attempts to reconnect failed makes no attempt of its own, and opens one new connection when the network comes back or its tab is shown again, then shows what changed meanwhile, without a reload',
    { tag: ['@spec', '@domain:pages'] },
    async ({
      page,
      browser,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      signIn,
    }) => {
      // GIVEN: the workshop, Léa signed in, Théo at his own desk
      await bootWorkshop({
        startServerWithSchema,
        executeQuery,
        createAuthenticatedAdmin,
        createAuthenticatedMember,
        signIn,
      })
      await page.goto('/notices')
      const theo = await otherPerson(browser, page, THEO)
      // WHEN: her feed gives up reconnecting, then the network returns, then her tab is shown
      // THEN: one new connection each time, connected again, the job added meanwhile shown
      await expectGivenUpPageTriesAgain(await page.context().newPage(), theo)
      await theo.close()
    }
  )

  // DEC-1777 D: one record's changes stay in order around an automation's burst.
  test(
    'APP-PAGES-ROW-EVENTS-034: an automation changes a job and a person then edits the same job: another reader’s open page ends showing both changes, the person’s value standing, in at most one read of the page and with no reload',
    { tag: ['@spec', '@domain:pages'] },
    async ({
      page,
      browser,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      signIn,
    }) => {
      // GIVEN: the workshop, Léa signed in, Théo at his own desk
      await bootWorkshop({
        startServerWithSchema,
        executeQuery,
        createAuthenticatedAdmin,
        createAuthenticatedMember,
        signIn,
      })
      await page.goto('/notices')
      const theo = await otherPerson(browser, page, THEO)
      // WHEN: Théo's handover makes the automation close a job, and he at once renames it
      // THEN: Léa's jobs end showing it closed under his name, with one read at most and no reload
      await expectBurstAnnouncedBeforeALaterEdit(page, theo, executeQuery)
      await theo.close()
    }
  )

  test(
    'APP-PAGES-ROW-EVENTS-REGRESSION: a workshop’s pages follow every change a colleague makes, patched where it is safe, without a key and without a reload',
    { tag: ['@regression', '@domain:pages'] },
    async ({
      page,
      browser,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      signIn,
    }) => {
      // GIVEN: the workshop, Léa signed in, Théo and Inès at their own desks
      await bootWorkshop({
        startServerWithSchema,
        executeQuery,
        createAuthenticatedAdmin,
        createAuthenticatedMember,
        signIn,
      })

      // Léa's own tab on the board, unrouted: the steps after it take the server's address from it
      await page.goto('/board')

      // First, on the jobs as seeded: the board's figure counts the four open ones.
      // In a tab of its own, so the pass-through route on its connection stays there
      await test.step('APP-PAGES-ROW-EVENTS-029: after a drop and a return, the board reads what it shows in one request', async () => {
        const board = await page.context().newPage()
        try {
          await expectReconnectReadsOnce(board)
        } finally {
          await board.close()
        }
      })

      // Also on the jobs as seeded, in a tab of its own: the front desk's two lists alone
      await test.step('APP-PAGES-ROW-EVENTS-032: after a drop and a return, a page of two lists reads them in one request', async () => {
        const desk = await page.context().newPage()
        try {
          await expectListsOnlyPageReconnectReadsOnce(desk)
        } finally {
          await desk.close()
        }
      })

      // Each in a tab of its own: the pinned draw and the held clock stay there
      await test.step('APP-PAGES-ROW-EVENTS-030: a dropped page comes back between one and three seconds, at a time it draws', async () => {
        const lea = await otherPerson(browser, page, LEA)
        const desk = await otherPerson(browser, page, THEO)
        const shortest = await connectionsAfterDrop(await lea.newPage(), 0, {
          before: 999,
          by: 1100,
        })
        const longest = await connectionsAfterDrop(await desk.newPage(), 0.999_999, {
          before: 2900,
          by: 3100,
        })
        expect(shortest.atBefore, 'a page came back before one second').toBe(1)
        expect(shortest.atBy, 'the shortest spread did not come back at one second').toBe(2)
        expect(longest.atBefore, 'the longest spread came back before three seconds').toBe(1)
        expect(longest.atBy).toBe(2)
        await lea.close()
        await desk.close()
      })

      await page.goto('/jobs')
      await expect(gridRow(page, JOBS[0])).toBeVisible()
      const theo = await otherPerson(browser, page, THEO)
      const ines = await otherPerson(browser, page, INES)

      await test.step('APP-PAGES-ROW-EVENTS-001: an edit shows in the grid and the list without a read', async () => {
        const reads = countReads(page)
        expect(
          (
            await theo.request.patch('/api/tables/jobs/records/1', {
              data: { fields: { status: 'done' } },
            })
          ).ok()
        ).toBe(true)
        await expect(gridRow(page, JOBS[0]).locator('td[data-field="status"]')).toHaveText('done')
        await expect(listItem(page, 'jobs-list', JOBS[0])).toContainText('done')
        expect(reads).toHaveLength(0)
      })

      await test.step('APP-PAGES-ROW-EVENTS-002: a create appears in the list and moves the grid total', async () => {
        expect(
          (
            await theo.request.post('/api/tables/jobs/records', {
              data: { fields: { title: 'Plane the cherry door' } },
            })
          ).status()
        ).toBe(201)
        await expect(listItem(page, 'jobs-list', 'Plane the cherry door')).toBeVisible()
        await expect(page.getByTestId('jobs-grid').locator('[data-pagination]')).toContainText(
          /of 5(?!\d)/
        )
      })

      await test.step('APP-PAGES-ROW-EVENTS-003: a delete removes the row without a read', async () => {
        const reads = countReads(page)
        expect((await theo.request.delete('/api/tables/jobs/records/2')).ok()).toBe(true)
        await expect(gridRow(page, JOBS[1])).toHaveCount(0)
        expect(reads).toHaveLength(0)
      })

      await test.step('APP-PAGES-ROW-EVENTS-008: her typing survives a remote change', async () => {
        const editor = await openTitleEditor(page, JOBS[2])
        await editor.fill('Oil and wax the ash stool')
        expect(
          (
            await theo.request.patch('/api/tables/jobs/records/3', {
              data: { fields: { status: 'done' } },
            })
          ).ok()
        ).toBe(true)
        await expect(
          page.getByRole('status').filter({ hasText: 'Someone else changed this record.' })
        ).toBeVisible()
        await expect(editor).toHaveValue('Oil and wax the ash stool')
        await page.keyboard.press('Escape')
      })

      await test.step('APP-PAGES-ROW-EVENTS-010: her own edit reaches her other tab', async () => {
        const other = await page.context().newPage()
        await other.goto(new URL('/jobs', page.url()).toString())
        expect(
          (
            await page.request.patch('/api/tables/jobs/records/4', {
              data: { fields: { title: 'Glue and clamp the cherry chair' } },
            })
          ).ok()
        ).toBe(true)
        await expect(gridRow(other, 'Glue and clamp the cherry chair')).toBeVisible()
        await other.close()
      })

      await test.step('APP-PAGES-ROW-EVENTS-006: a burst of five makes the figure read once', async () => {
        const opening = countReads(page)
        await page.goto('/board')
        const figure = page.getByTestId('open-jobs').locator('[data-role="kpi-value"]')
        await boardOpened(page, opening)
        const before = Number(await figure.textContent())
        const reads = countReads(page)
        const batch = await theo.request.post('/api/tables/jobs/records/batch', {
          data: {
            records: [
              'Cut the beech legs',
              'Turn the maple knobs',
              'Stain the pine frame',
              'Wax the teak tray',
              'Drill the elm board',
            ].map((title) => ({ fields: { title, status: 'open' } })),
          },
        })
        expect(batch.status()).toBe(201)
        await expect(figure).toHaveText(String(before + 5))
        expect(reads).toHaveLength(1)
      })

      await test.step('APP-PAGES-ROW-EVENTS-013: a job written while the feed is on its way shows once it is open', async () => {
        const served = { html: '' }
        await page.route('**/feed', async (route) => {
          const response = await route.fetch()
          served.html = await response.text()
          const created = await theo.request.post('/api/tables/jobs/records', {
            data: { fields: { title: 'Plane the elm bench' } },
          })
          expect(created.status()).toBe(201)
          await route.fulfill({ response })
        })
        await page.goto('/feed')
        await markDocument(page)
        await page.unroute('**/feed')
        expect(served.html).not.toContain('Plane the elm bench')
        await expect(listItem(page, 'jobs-feed', 'Plane the elm bench')).toBeVisible()
        expect(await isSameDocument(page), 'the page was reloaded').toBe(true)
      })

      await test.step('APP-PAGES-ROW-EVENTS-014: a job written while the front desk is still drawn shows once it is open', async () => {
        // The notices are read once first, as in the criterion's own test: the statement
        // held below is then the page's read of them, which the wait looks for by name.
        await page.goto('/notices')
        // The server keeps the notices answer it just drew; a no-op write makes it miss,
        // so the front desk asks the database again and its draw waits on the lock below.
        await executeQuery('UPDATE notices SET title = title')
        const held = executeQuery([
          'LOCK TABLE notices IN ACCESS EXCLUSIVE MODE',
          'SELECT pg_sleep(2)',
        ])
        await expect
          .poll(async () => {
            const locks = await executeQuery(
              `SELECT count(*)::int AS n FROM pg_locks l JOIN pg_class c ON c.oid = l.relation
                WHERE c.relname = 'notices' AND l.granted AND l.mode = 'AccessExclusiveLock'`
            )
            return Number(locks.rows[0]?.n ?? 0)
          })
          .toBe(1)
        const opened = page.goto('/front-desk')
        await expect
          .poll(async () => {
            const waiting = await executeQuery(
              `SELECT count(*)::int AS n FROM pg_stat_activity
                WHERE wait_event_type = 'Lock' AND query ILIKE '%notices%'`
            )
            return Number(waiting.rows[0]?.n ?? 0)
          })
          .toBeGreaterThan(0)
        const created = await theo.request.post('/api/tables/jobs/records', {
          data: { fields: { title: 'Plane the elm stool' } },
        })
        expect(created.status()).toBe(201)
        await held
        await opened
        await markDocument(page)
        await expect(listItem(page, 'desk-jobs', 'Plane the elm stool')).toBeVisible()
        expect(await isSameDocument(page), 'the page was reloaded').toBe(true)
      })

      await test.step('APP-PAGES-ROW-EVENTS-007: a write of 101 records reads the feed once', async () => {
        await page.goto('/feed')
        const reads = countReads(page)
        const batch = await theo.request.post('/api/tables/jobs/records/batch', {
          data: {
            records: Array.from({ length: 101 }, (_, index) => ({
              fields: { title: `Imported job ${String(index + 1).padStart(3, '0')}` },
            })),
          },
        })
        expect(batch.status()).toBe(201)
        await expect(listItem(page, 'jobs-feed', 'Imported job 001')).toBeVisible()
        expect(reads).toHaveLength(1)
      })

      await test.step('APP-PAGES-ROW-EVENTS-004: a costing leaving her view disappears without a trace', async () => {
        const frames = recordFrames(page)
        await page.goto('/costings')
        const costings = page.getByTestId('costings-list').getByRole('listitem')
        await expect(costings).toHaveCount(2)
        expect(
          (
            await ines.request.patch('/api/tables/costings/records/1', {
              data: { fields: { assignee: THEO.email } },
            })
          ).ok()
        ).toBe(true)
        await expect(costings).toHaveCount(1)
        for (const frame of frames) expect(frame).not.toContain(THEO.email)
      })

      await test.step('APP-PAGES-ROW-EVENTS-005: a costing she may not see sends her nothing', async () => {
        const frames = recordFrames(page)
        await page.reload()
        expect(
          (
            await ines.request.post('/api/tables/costings/records', {
              data: { fields: { title: 'Spruce bench costing', assignee: THEO.email } },
            })
          ).status()
        ).toBe(201)
        expect(
          (
            await ines.request.post('/api/tables/costings/records', {
              data: { fields: { title: 'Elm table costing', assignee: LEA.email } },
            })
          ).status()
        ).toBe(201)
        await expect(listItem(page, 'costings-list', 'Elm table costing')).toBeVisible()
        for (const frame of frames) expect(frame).not.toContain('Spruce bench costing')
      })

      await test.step('APP-PAGES-ROW-EVENTS-011: the thread follows with no key, on the one connection', async () => {
        await page.goto('/ticket')
        expect(
          (
            await ines.request.post('/api/tables/tickets/records/1/comments', {
              data: { content: 'The varnish is dry.' },
            })
          ).status()
        ).toBe(201)
        await expect(page.getByText('The varnish is dry.')).toBeVisible()
      })

      await test.step('APP-PAGES-ROW-EVENTS-012: a visitor’s page opens no connection', async () => {
        const visitorContext = await browser.newContext({ baseURL: new URL(page.url()).origin })
        const visitor = await visitorContext.newPage()
        const sockets: string[] = []
        visitor.on('websocket', (socket) => sockets.push(socket.url()))
        await visitor.goto('/notices')
        await expect(visitor.getByTestId('notices-list').getByRole('listitem')).toHaveCount(1)
        expect(sockets).toEqual([])
        await visitorContext.close()
      })

      await test.step('APP-PAGES-ROW-EVENTS-016: a comment on one of two threads reads only that thread again', async () => {
        await executeQuery("INSERT INTO tickets (title) VALUES ('Moreau bookcase')")
        const mounted = threadsRead(page)
        await page.goto('/tickets-pair')
        await markDocument(page)
        await expect.poll(() => mounted.size).toBe(2)
        const threadReads: string[] = []
        page.on('request', (request) => {
          const match = /\/api\/tables\/tickets\/records\/(\d+)\/comments/.exec(request.url())
          if (request.method() === 'GET' && match !== null) threadReads.push(match[1] ?? '')
        })
        expect(
          (
            await theo.request.post('/api/tables/tickets/records/2/comments', {
              data: { content: 'The Moreau bookcase needs a back panel.' },
            })
          ).status()
        ).toBe(201)
        await expect(page.getByText('The Moreau bookcase needs a back panel.')).toBeVisible()
        expect(await isSameDocument(page), 'the page was reloaded').toBe(true)
        expect(threadReads).not.toContain('1')
      })

      await test.step('APP-PAGES-ROW-EVENTS-017: a costing she may no longer read sends her nothing more about its comments', async () => {
        // The oak kitchen costing left her view earlier (004): it is hers again first
        expect(
          (
            await ines.request.patch('/api/tables/costings/records/1', {
              data: { fields: { assignee: LEA.email } },
            })
          ).ok()
        ).toBe(true)
        const frames = recordFrames(page)
        await page.goto('/costing-thread')
        expect(
          (
            await ines.request.post('/api/tables/costings/records/1/comments', {
              data: { content: 'Quote the oak at the March price.' },
            })
          ).status()
        ).toBe(201)
        await expect(page.getByText('Quote the oak at the March price.')).toBeVisible()
        expect(
          (
            await ines.request.patch('/api/tables/costings/records/1', {
              data: { fields: { assignee: THEO.email } },
            })
          ).ok()
        ).toBe(true)
        const framesBefore = frames.length
        expect(
          (
            await theo.request.post('/api/tables/costings/records/1/comments', {
              data: { content: 'Walnut edging added to the quote.' },
            })
          ).status()
        ).toBe(201)
        const control = await ines.newPage()
        await control.goto('/costing-thread')
        await expect(control.getByText('Walnut edging added to the quote.')).toBeVisible()
        await control.close()
        expect(
          frames.slice(framesBefore).filter((frame) => frame.includes('"type":"comment"'))
        ).toEqual([])
        await expect(page.getByText('Walnut edging added to the quote.')).toHaveCount(0)
      })

      await test.step('APP-PAGES-ROW-EVENTS-018: saving over another person’s change is refused, and her value stays', async () => {
        await page.goto('/jobs')
        const editor = await openTitleEditor(page, JOBS[0])
        await editor.fill('Sand and oil the oak worktop')
        expect(
          (
            await theo.request.patch('/api/tables/jobs/records/1', {
              data: { fields: { title: 'Sand the oak top' } },
            })
          ).ok()
        ).toBe(true)
        await expect(
          page.getByRole('status').filter({ hasText: 'Someone else changed this record.' })
        ).toBeVisible()
        await editor.press('Enter')
        await expect(
          page.getByText('Someone changed this record meanwhile. Your change was not saved.')
        ).toBeVisible()
        await expect(editor).toHaveValue('Sand and oil the oak worktop')
        const stored = await executeQuery('SELECT title FROM jobs WHERE id = 1')
        expect(stored.rows[0]?.title).toBe('Sand the oak top')
        await page.keyboard.press('Escape')
      })

      await test.step('APP-PAGES-ROW-EVENTS-019: the office’s notice badge follows a new notice', async () => {
        await page.goto('/office')
        const badge = page.locator('#office-sidebar [data-island="sidebar-badge"]')
        await expect(badge).toHaveText('1')
        await markDocument(page)
        expect(
          (
            await theo.request.post('/api/tables/notices/records', {
              data: { fields: { title: 'Varnish room open on Saturday' } },
            })
          ).status()
        ).toBe(201)
        await expect(badge).toHaveText('2')
        expect(await isSameDocument(page), 'the page was reloaded').toBe(true)
      })

      await test.step('APP-PAGES-ROW-EVENTS-021: a counted tab follows a new notice with no refresh setting', async () => {
        await expectCountedTabFollowsNewRecord(page, theo, 'Sawdust bins emptied on Mondays')
      })

      await test.step('APP-PAGES-ROW-EVENTS-022: a conversation frame follows a new notice with no refresh setting', async () => {
        await expectMessageScrollerFollowsNewRecord(page, theo, 'Clamps are back on the wall rack')
      })

      await test.step('APP-PAGES-ROW-EVENTS-023: a conversation frame shows a notice posted while its scripts were loading', async () => {
        await expectMessageScrollerCatchesUpOnOpening(page, theo, 'Glue-up at four, bench two')
      })

      await test.step('APP-PAGES-ROW-EVENTS-024: a colleague’s change of a relationship shows as the related record’s name, with no read', async () => {
        await executeQuery(
          "INSERT INTO benches (id, name) VALUES (1, 'Window bench'), (2, 'Lathe bench')"
        )
        await executeQuery(
          "INSERT INTO repairs (id, title, bench) VALUES (1, 'Mend the oak worktop', 1), (2, 'Re-glue the ash stool', NULL)"
        )
        await page.goto('/repairs')
        await waitForIslandReady(page, '[data-island="table"]')
        const benchOf = (title: string) =>
          page
            .getByTestId('repairs-grid')
            .getByRole('row')
            .filter({ hasText: title })
            .locator('td[data-field="bench"]')
        await expect(benchOf('Mend the oak worktop')).toHaveText('Window bench')
        await markDocument(page)
        const reads = countReads(page)
        const moved = await theo.request.patch('/api/tables/repairs/records/1', {
          data: { fields: { bench: 2 } },
        })
        expect(moved.ok(), `edit failed: ${moved.status()}`).toBe(true)
        const placed = await theo.request.patch('/api/tables/repairs/records/2', {
          data: { fields: { bench: 1 } },
        })
        expect(placed.ok(), `edit failed: ${placed.status()}`).toBe(true)
        await expect(benchOf('Mend the oak worktop')).toHaveText('Lathe bench')
        await expect(benchOf('Re-glue the ash stool')).toHaveText('Window bench')
        expect(reads.map((request) => request.url())).toEqual([])
        expect(await isSameDocument(page), 'the page was reloaded').toBe(true)
      })

      await test.step('APP-PAGES-ROW-EVENTS-015: after moving to the notice board in place, the connection follows it and no longer the office', async () => {
        const open = { sockets: 0 }
        page.on('websocket', (socket) => {
          if (new URL(socket.url()).pathname !== '/api/realtime/connection') return
          open.sockets += 1
          socket.on('close', () => {
            open.sockets -= 1
          })
        })
        const frames = recordFrames(page)
        await page.goto('/office')
        await expect(listItem(page, 'office-jobs', 'Oil the ash stool')).toBeVisible()
        await markDocument(page)
        await page
          .locator('#office-sidebar')
          .getByRole('link', { name: 'Notice board', exact: true })
          .click()
        await expect(page.getByTestId('board-notices')).toBeVisible()
        expect(await isSameDocument(page), 'the page was reloaded').toBe(true)
        const framesBefore = frames.length
        expect(
          (
            await theo.request.post('/api/tables/notices/records', {
              data: { fields: { title: 'Lacquer delivery on Monday' } },
            })
          ).status()
        ).toBe(201)
        const renamed = await theo.request.patch('/api/tables/jobs/records/3', {
          data: { fields: { title: 'Oil the ash bench' } },
        })
        expect(renamed.ok(), `edit failed: ${renamed.status()}`).toBe(true)
        await expect(listItem(page, 'board-notices', 'Lacquer delivery on Monday')).toBeVisible()
        expect(await isSameDocument(page), 'the page was reloaded').toBe(true)
        expect(frames.slice(framesBefore).join('\n')).not.toContain('Oil the ash bench')
        expect(open.sockets).toBe(1)
      })

      await theo.close()
      await ines.close()

      await test.step('APP-PAGES-ROW-EVENTS-025: a job sheet is read again only for a change to its own job', async () => {
        // The jobs as seeded: reboot on a fresh database
        await startServerWithSchema(workshopApp, { freshDatabase: true })
        await executeQuery(SEED)
        await createAuthenticatedAdmin(INES)
        await createAuthenticatedMember(THEO)
        await createAuthenticatedMember(LEA)
        await signIn(LEA)
        await page.goto('/notices')
        const desk = await otherPerson(browser, page, THEO)
        await expectRecordPageKeepsStillWhenOtherRecordsChange(page, desk)
        await desk.close()
      })

      // On the same boot: nothing above wrote a commission or an expense
      await test.step('APP-PAGES-ROW-EVENTS-035: a commission’s own page counts an expense another person adds', async () => {
        const desk = await otherPerson(browser, page, THEO)
        await expectRecordPageFollowsItsRelatedRecords(page, desk)
        await desk.close()
      })

      // On the jobs as seeded: the feed starts from its four jobs
      await test.step('APP-PAGES-ROW-EVENTS-031: an automation’s thirty writes reach the feed in announcements a quarter second apart, one read at most for each, every job shown', async () => {
        const desk = await otherPerson(browser, page, THEO)
        await expectAutomationBurstMerged(page, desk, executeQuery)
        await desk.close()
      })

      // After 031, which counts the feed from its four jobs: 034 adds a job of its own
      await test.step('APP-PAGES-ROW-EVENTS-034: an automation’s change and a person’s later edit of one job both show, his standing', async () => {
        const desk = await otherPerson(browser, page, THEO)
        await expectBurstAnnouncedBeforeALaterEdit(page, desk, executeQuery)
        await desk.close()
      })

      // The feed from its four jobs again: reboot on a fresh database. Léa's feed in a
      // context of its own, so its pinned draw, held clock and refused connections stay there
      await test.step('APP-PAGES-ROW-EVENTS-033: a page that gave up reconnecting tries again when the network or its tab comes back', async () => {
        await startServerWithSchema(workshopApp, { freshDatabase: true })
        await executeQuery(SEED)
        await createAuthenticatedAdmin(INES)
        await createAuthenticatedMember(THEO)
        await createAuthenticatedMember(LEA)
        await signIn(LEA)
        await page.goto('/notices')
        const lea = await otherPerson(browser, page, LEA)
        const desk = await otherPerson(browser, page, THEO)
        try {
          await expectGivenUpPageTriesAgain(await lea.newPage(), desk)
        } finally {
          await lea.close()
          await desk.close()
        }
      })

      // Last: it holds the page's clock while it runs
      await test.step('APP-PAGES-ROW-EVENTS-026: a colleague’s new job counts once on a one-page board, even as a figure comes alive in its burst', async () => {
        const desk = await otherPerson(browser, page, THEO)
        await expectBoardCountsANewRecordOnceWhenAnIslandWakesInItsBurst(page, desk, executeQuery)
        await desk.close()
      })
    }
  )

  // REGRESSION-SPLIT: red-rollup APP-PAGES-ROW-EVENTS-009 — a server-drawn list is not swapped by regions mode yet; folds into APP-PAGES-ROW-EVENTS-REGRESSION once its criterion is green
  test.fixme(
    'APP-PAGES-ROW-EVENTS-REGRESSION-2: a workshop’s server-drawn desk follows a colleague’s changes',
    { tag: ['@regression', '@domain:pages'] },
    async ({
      page,
      browser,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      signIn,
    }) => {
      // GIVEN: the workshop, Léa signed in, Théo at his own desk
      await bootWorkshop({
        startServerWithSchema,
        executeQuery,
        createAuthenticatedAdmin,
        createAuthenticatedMember,
        signIn,
      })
      const theo = await otherPerson(browser, page, THEO)

      await test.step('APP-PAGES-ROW-EVENTS-009: the server-drawn desk follows through a regions request', async () => {
        await page.goto('/desk')
        expect(
          (
            await theo.request.post('/api/tables/jobs/records', {
              data: { fields: { title: 'Seal the ash seat' } },
            })
          ).status()
        ).toBe(201)
        await expect(page.getByTestId('desk-list')).toContainText('Seal the ash seat')
      })

      await theo.close()
    }
  )
})
