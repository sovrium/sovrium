/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import { waitForIslandReady } from '@/specs/fixtures/island'
import type {
  APIRequestContext,
  Page,
  PlaywrightWorkerArgs,
  Request,
  Route,
} from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * E2E specs for in-page navigation — moving between a business app's pages by
 * swapping `<main id="main-content">` instead of loading a new document, on
 * every page of the app, with no key.
 *
 * Source: src/domain/models/app/pages/components/component-types/layout/sidebar.ts
 * Source story: docs/user-stories/as-developer/pages/navigation/spa-navigation.md
 *   → US-PAGES-NAVIGATION-SPA-NAVIGATION
 *
 * WHY IT MATTERS. If every link in an app were a full page load, every table and board would start
 * from nothing on every visit: a reader moving between two pages they use all day would watch the
 * same skeleton redraw the same rows, every time. `-005` is the criterion that matters most — rows
 * the reader has already seen are on screen at once on return, before the background refresh
 * answers.
 *
 * THE WIRE CONTRACT the client and server share:
 *   - the client fetches the destination with `X-Sovrium-Partial: content`;
 *   - the server answers the OUTER `<main id="main-content">` element with the
 *     `X-Sovrium-Partial: content` echo, a percent-encoded `X-Sovrium-Title`,
 *     and `X-Sovrium-Needs-Client: 1` when the destination needs
 *     `/assets/client.js`; every page response carries
 *     `Vary: X-Sovrium-Partial`;
 *   - the server DECLINES (full HTML, no echo) for a destination declaring
 *     `scripts`, `presence: true` or `layout.sidebar`, and the client then
 *     loads the document in full — as it does on a non-OK answer, a redirect,
 *     or a missing echo.
 *
 * HOW A SWAP IS TOLD APART FROM A RELOAD. A `window.__spaMarker` planted before
 * the click survives a swap and dies with a document load. Every positive
 * criterion asserts BOTH the partial request and the surviving marker, so a
 * full load that happens to land on the right page can never pass one.
 *
 * WHICH CRITERIA ASSERT AN ABSENCE. `-008` (links that are not intercepted)
 * asserts an ABSENCE of partial requests. `-008` carries its own positive
 * control as its last step — a plain in-app link in the same document MUST produce a partial
 * request — so its absences only count because that control holds.
 *
 *   - `-018` to `-022`: a swapped region's inline `<script>`s are run by the swap, or a `formRef`
 *   form would fall back to a native POST (the marker dies, `onSuccess` never runs, no write is
 *   announced), and the guest comment form, a placed toast, a reorderable list, a folding sidebar
 *   and a favourite star would be left unwired. In `-021`, the command palette and the
 *   save-for-later control are the controls.
 *
 * NO SNAPSHOT ASSERTIONS. Roles, attributes, request headers and database
 * reads only.
 */

/** Bound for a partial request to leave after a click. */
const PARTIAL_REQUEST_MS = 5000

const FULL_ACCESS = { read: 'all', create: 'all', update: 'all', delete: 'all' } as const

const SEEDED_DEALS = [
  ['Pilot rollout', 12_000],
  ['Northwind renewal', 48_000],
  ['Contoso expansion', 23_500],
  ['Fabrikam onboarding', 9800],
  ['Globex pilot', 15_200],
] as const

const SEEDED_TASKS = [
  ['Draft proposal', 'Todo'],
  ['Review contract', 'Doing'],
  ['Send invoice', 'Done'],
] as const

const NAV_GROUPS = [
  {
    label: 'Workspace',
    items: [
      { label: 'Home', href: '/' },
      { label: 'Deals', href: '/deals' },
      { label: 'Board', href: '/board' },
      { label: 'Reports', href: '/reports' },
      { label: 'Notes', href: '/notes' },
      { label: 'Live', href: '/live' },
      { label: 'Scripted', href: '/scripted' },
      { label: 'Projects', href: '/projects' },
      { label: 'Pipeline', href: '/pipeline' },
      { label: 'Pipeline review', href: '/pipeline-review' },
    ],
  },
] as const

/** The pipeline grids' columns: an amount, a select and a checkbox, all editable. */
const PIPELINE_COLUMNS = [
  { field: 'name', label: 'Deal' },
  { field: 'amount', label: 'Amount', editable: true },
  { field: 'stage', label: 'Stage', editable: true },
  { field: 'won', label: 'Won', editable: true },
]

/** The app's navigation, declared on every page of the workspace. */
const appSidebar = {
  type: 'sidebar' as const,
  props: { id: 'app-sidebar' },
  groups: NAV_GROUPS,
}

const pageMeta = (title: string) => ({ lang: 'en-US', title, description: `${title} page` })

/**
 * A small sales workspace: a deals grid, a task board, a reports page, a notes
 * page whose button needs `/assets/client.js`, and three pages that must always
 * load in full (presence, page scripts, a record-bound layout sidebar).
 */
const buildSpaApp = (name: string) => {
  const sidebar = appSidebar
  return {
    name,
    tables: [
      {
        id: 1,
        name: 'deals',
        permissions: FULL_ACCESS,
        fields: [
          { id: 1, name: 'name', type: 'single-line-text' as const },
          { id: 2, name: 'amount', type: 'number' as const },
          {
            id: 3,
            name: 'stage',
            type: 'single-select' as const,
            options: ['Prospect', 'Proposal', 'Negotiation', 'Closed'],
          },
          { id: 4, name: 'won', type: 'checkbox' as const },
        ],
      },
      {
        id: 2,
        name: 'tasks',
        permissions: FULL_ACCESS,
        fields: [
          { id: 1, name: 'title', type: 'single-line-text' as const },
          {
            id: 2,
            name: 'status',
            type: 'single-select' as const,
            options: ['Todo', 'Doing', 'Done'],
            default: 'Todo',
          },
        ],
      },
      {
        id: 3,
        name: 'notes',
        permissions: FULL_ACCESS,
        fields: [{ id: 1, name: 'body', type: 'single-line-text' as const }],
      },
      {
        id: 4,
        name: 'projects',
        permissions: FULL_ACCESS,
        fields: [{ id: 1, name: 'name', type: 'single-line-text' as const }],
      },
    ],
    pages: [
      {
        id: 'home',
        name: 'home',
        path: '/',
        meta: pageMeta('Home'),
        components: [
          sidebar,
          { type: 'text' as const, element: 'h1' as const, content: 'Welcome back' },
          {
            type: 'link' as const,
            content: 'Open reports in a new tab',
            props: { href: '/reports', target: '_blank' },
          },
          {
            type: 'link' as const,
            content: 'Reload reports',
            props: { href: '/reports', 'data-no-spa': 'true' },
          },
          { type: 'link' as const, content: 'Operator console', props: { href: '/_admin' } },
          {
            type: 'link' as const,
            content: 'Raw deals feed',
            props: { href: '/api/tables/deals/records' },
          },
        ],
      },
      {
        id: 'deals',
        name: 'deals',
        path: '/deals',
        meta: pageMeta('Open deals'),
        components: [
          sidebar,
          {
            type: 'table' as const,
            dataSource: { table: 'deals' },
            columns: [
              { field: 'name', label: 'Deal' },
              { field: 'amount', label: 'Amount', editable: true },
            ],
            // An edit is still PENDING for 500 ms after the last keystroke, so a
            // click away straight after typing is the case `-011` exists for.
            autoSave: { saveMode: 'auto' as const },
          },
        ],
      },
      {
        id: 'board',
        name: 'board',
        path: '/board',
        meta: pageMeta('Task board'),
        components: [
          sidebar,
          {
            type: 'kanban' as const,
            dataSource: { table: 'tasks' },
            kanbanGroupBy: { field: 'status' },
            card: {
              children: [
                {
                  type: 'single-line-text' as const,
                  element: 'h4' as const,
                  content: '$record.title',
                },
              ],
            },
          },
        ],
      },
      {
        id: 'reports',
        name: 'reports',
        path: '/reports',
        meta: pageMeta('Quarterly reports'),
        components: [
          sidebar,
          { type: 'text' as const, element: 'h1' as const, content: 'Quarterly reports' },
        ],
      },
      {
        id: 'notes',
        name: 'notes',
        path: '/notes',
        meta: pageMeta('Team notes'),
        components: [
          sidebar,
          {
            type: 'button' as const,
            content: 'Save note',
            props: { id: 'save-note' },
            action: {
              type: 'fetch' as const,
              url: '/api/tables/notes/records',
              method: 'POST' as const,
              body: { body: 'Call Northwind back on Friday' },
              onSuccess: {
                type: 'toast' as const,
                variant: 'default' as const,
                message: 'Note saved.',
              },
            },
          },
        ],
      },
      {
        id: 'live',
        name: 'live',
        path: '/live',
        meta: pageMeta('Live room'),
        presence: true,
        components: [sidebar, { type: 'text' as const, content: 'Who is here' }],
      },
      {
        id: 'scripted',
        name: 'scripted',
        path: '/scripted',
        meta: pageMeta('Scripted page'),
        scripts: { inlineScripts: [{ code: 'window.__scriptedPageRan = true' }] },
        components: [sidebar, { type: 'text' as const, content: 'A page with its own script' }],
      },
      {
        id: 'projects',
        name: 'projects',
        path: '/projects',
        meta: pageMeta('Projects'),
        layout: {
          sidebar: [
            {
              dataSource: { table: 'projects' },
              template: { label: '$record.name', href: '/projects' },
            },
          ],
        },
        components: [sidebar, { type: 'text' as const, content: 'Every project' }],
      },
      // The same deals twice, for -012 to -017: `/pipeline` auto-saves (the
      // default debounce, which Enter bypasses), `/pipeline-review` saves only
      // on Enter. Stage and Won give a select and a checkbox to commit.
      {
        id: 'pipeline',
        name: 'pipeline',
        path: '/pipeline',
        meta: pageMeta('Pipeline'),
        components: [
          sidebar,
          {
            type: 'table' as const,
            dataSource: { table: 'deals' },
            columns: PIPELINE_COLUMNS,
            autoSave: { saveMode: 'auto' as const },
          },
        ],
      },
      {
        id: 'pipeline-review',
        name: 'pipeline-review',
        path: '/pipeline-review',
        meta: pageMeta('Pipeline review'),
        components: [
          sidebar,
          {
            type: 'table' as const,
            dataSource: { table: 'deals' },
            columns: PIPELINE_COLUMNS,
            autoSave: { saveMode: 'manual' as const },
          },
        ],
      },
    ],
  }
}

const spaApp = buildSpaApp('spa-nav-workspace')
/** The same workspace under another name, for the criterion that boots it a second time. */
const defaultApp = buildSpaApp('spa-nav-workspace-default')

type SeedQuery = (sql: string) => Promise<unknown>

/** Seed five deals and three tasks, so the grid and the board have rows to keep. */
/**
 * A consultancy's client portal whose sidebar's main content is FETCHED: one
 * entry per client, from the clients table (`-024`). `/engagements` carries a
 * table over a second table, so holding the clients reads never holds its rows.
 */
const portalSidebar = {
  type: 'sidebar' as const,
  props: { id: 'app-sidebar' },
  groups: [
    {
      label: 'Portal',
      items: [
        { label: 'Home', href: '/' },
        { label: 'About', href: '/about' },
        { label: 'Engagements', href: '/engagements' },
      ],
      // The fetched half of the group: one entry per client, after the three above
      source: {
        endpoint: '/api/tables/clients/records',
        rowsKey: 'records',
        labelKey: 'name',
        hrefTemplate: '/clients/{id}',
      },
    },
  ],
}

const portalApp = {
  name: 'portal-spa',
  tables: [
    {
      id: 1,
      name: 'clients',
      permissions: { read: 'all' as const },
      fields: [{ id: 1, name: 'name', type: 'single-line-text' as const }],
    },
    {
      id: 2,
      name: 'engagements',
      permissions: { read: 'all' as const },
      fields: [{ id: 1, name: 'title', type: 'single-line-text' as const }],
    },
  ],
  pages: [
    {
      name: 'home',
      path: '/',
      meta: pageMeta('Home'),
      components: [
        portalSidebar,
        { type: 'text' as const, element: 'h1' as const, content: 'Client portal' },
      ],
    },
    {
      name: 'about',
      path: '/about',
      meta: pageMeta('About'),
      components: [
        portalSidebar,
        { type: 'text' as const, element: 'h1' as const, content: 'About the practice' },
      ],
    },
    {
      name: 'engagements',
      path: '/engagements',
      meta: pageMeta('Engagements'),
      components: [
        portalSidebar,
        {
          type: 'table' as const,
          props: { 'aria-label': 'Engagements' },
          dataSource: { table: 'engagements' },
          columns: [{ field: 'title', label: 'Engagement' }],
        },
      ],
    },
  ],
}

const PORTAL_CLIENTS = ['Atelier Rousseau', 'Brasserie du Port', 'Cabinet Morel', 'Domaine Vasseur']

const seedPortal = async (executeQuery: SeedQuery): Promise<void> => {
  const clients = PORTAL_CLIENTS.map((name) => `('${name}')`).join(', ')
  await executeQuery(`INSERT INTO clients (name) VALUES ${clients}`)
  await executeQuery(
    "INSERT INTO engagements (title) VALUES ('Brand audit'), ('Menu redesign'), ('Vintage launch')"
  )
}

/**
 * An app directory whose sidebar lists "All apps"
 * (exact) above one entry per folder fetched from the folders table (by
 * prefix), and an Account entry in a second group.
 */
const directorySidebar = {
  type: 'sidebar' as const,
  props: { id: 'app-sidebar' },
  groups: [
    {
      label: 'Apps',
      items: [{ label: 'All apps', href: '/apps', activeMatch: 'exact' as const }],
      source: {
        endpoint: '/api/tables/folders/records',
        rowsKey: 'records',
        labelKey: 'name',
        hrefTemplate: '/apps/in/{id}',
        activeMatch: 'prefix' as const,
      },
    },
    { label: 'You', items: [{ label: 'Account', href: '/account' }] },
  ],
}

const directoryPage = (name: string, path: string, heading: string) => ({
  name,
  path,
  meta: pageMeta(heading),
  components: [
    directorySidebar,
    { type: 'text' as const, element: 'h1' as const, content: heading },
  ],
})

const directoryApp = {
  name: 'app-directory-spa',
  tables: [
    {
      id: 1,
      name: 'folders',
      permissions: { read: 'all' as const },
      fields: [{ id: 1, name: 'name', type: 'single-line-text' as const }],
    },
  ],
  pages: [
    directoryPage('apps', '/apps', 'All apps'),
    directoryPage('folder', '/apps/in/:id', 'Folder'),
    directoryPage('account', '/account', 'Your account'),
  ],
}

const seedWorkspace = async (executeQuery: SeedQuery): Promise<void> => {
  const deals = SEEDED_DEALS.map(([name, amount]) => `('${name}', ${amount})`).join(', ')
  await executeQuery(`INSERT INTO deals (name, amount) VALUES ${deals}`)
  const tasks = SEEDED_TASKS.map(([title, status]) => `('${title}', '${status}')`).join(', ')
  await executeQuery(`INSERT INTO tasks (title, status) VALUES ${tasks}`)
  await executeQuery("INSERT INTO projects (name) VALUES ('Atlas')")
}

/** A request the client-side navigation sent for a content partial. */
const isPartialRequest = (request: Request): boolean =>
  request.headers()['x-sovrium-partial'] === 'content'

/** Collect every partial request the page sends from now on. */
const recordPartialRequests = (page: Page): string[] => {
  const seen: string[] = []
  page.on('request', (request) => {
    if (isPartialRequest(request)) seen.push(new URL(request.url()).pathname)
  })
  return seen
}

/** Plant a value that survives a content swap and dies with a document load. */
const plantMarker = (page: Page): Promise<void> =>
  page.evaluate(() => {
    ;(window as unknown as { __spaMarker?: number }).__spaMarker = 1
  })

const readMarker = (page: Page): Promise<number | null> =>
  page.evaluate(() => (window as unknown as { __spaMarker?: number }).__spaMarker ?? null)

/**
 * Wait until the document the marker was planted in is gone. While the address
 * loads in full, a read may meet the old document as it is torn down: that read
 * says nothing yet, so it is asked again. A page swapped in place keeps its
 * marker, and fails here once the wait is over.
 */
const expectLoadedInFull = (page: Page): Promise<void> =>
  expect
    .poll(
      () =>
        readMarker(page).catch((error: unknown) => {
          if (String(error).includes('Execution context was destroyed')) return 'loading'
          throw error
        }),
      { message: 'the address was not loaded in full', timeout: PARTIAL_REQUEST_MS }
    )
    .toBeNull()

const sidebarLink = (page: Page, name: string) =>
  page.locator('#app-sidebar').getByRole('link', { name, exact: true })

const mainRegion = (page: Page) => page.locator('#main-content')

/**
 * Click a sidebar entry and require a SWAP: the region now carries the
 * destination, and the marker planted before the click is still there.
 *
 * It deliberately does not wait for a partial request AFTER the click: a link
 * the resting pointer or the focus held for 65 ms is prefetched (-028), and
 * Chromium re-dispatches pointerover to whatever lands under a still cursor
 * once the page scrolls or re-renders, so the request may have left before the
 * click and the click then swaps from the kept answer with none. The two checks
 * below are the swap's proof on their own: the destination's region can only
 * arrive without a document load through a content partial, and a document
 * load would have cleared the marker.
 */
const swapTo = async (page: Page, linkName: string, pageName: string): Promise<void> => {
  await sidebarLink(page, linkName).click()
  await expect(mainRegion(page)).toHaveAttribute('data-page-name', pageName)
  expect(await readMarker(page), 'the document was reloaded instead of swapped').toBe(1)
}

/**
 * Hold every read of one table's records API until released, counting them,
 * whichever door it takes: a direct GET, or a batch (`POST /api/reads`)
 * carrying an entry for the table, which is how a swapped page refreshes its
 * grid. A held read is a refetch that has been SENT and has not ANSWERED — the
 * window in which only cached rows can be on screen.
 */
const holdReads = async (page: Page, table: string) => {
  const state = { count: 0 }
  const gate: { release: () => void } = { release: () => undefined }
  const released = new Promise<void>((resolve) => {
    gate.release = resolve
  })
  const prefix = `/api/tables/${table}/`
  const routed = (url: URL): boolean =>
    url.pathname === '/api/reads' || url.pathname.startsWith(prefix)
  const carries = (request: Request): boolean => {
    if (new URL(request.url()).pathname !== '/api/reads') return request.method() === 'GET'
    const body = (request.postDataJSON() ?? {}) as {
      readonly reads?: readonly { readonly path?: string }[]
    }
    return (body.reads ?? []).some((entry) => entry.path?.startsWith(prefix) === true)
  }
  await page.route(routed, async (route) => {
    if (!carries(route.request())) return route.fallback()
    state.count += 1
    await released
    // `release` unroutes this handler while it may still be running: the
    // removal continues the request itself, so a `continue` here would answer
    // "Route is already handled". `fallback` hands the request on instead.
    return route.fallback()
  })
  return {
    reads: () => state.count,
    release: async () => {
      gate.release()
      await page.unroute(routed)
    },
  }
}

const dealNameCells = (page: Page) => page.locator('[data-island="table"] td[data-field="name"]')

// ---------------------------------------------------------------------------
// A committed edit followed at once by a swap (-012 … -017).
//
// `-011` covers an edit still DEBOUNCED when the grid unmounts. These cover the
// other half: an edit the reader has already COMMITTED — Enter on a text cell,
// a pick in a select, a tick in a checkbox — immediately followed by a click on
// a sidebar entry, with nothing in between. The commit starts a PATCH; the
// swap then tears the grid down. Each criterion proves the PATCH still lands:
// the stored value AND `updated_at` changed, read from the database and again
// from a fresh document load of the grid.
// ---------------------------------------------------------------------------

interface StoredDeal {
  readonly amount: number
  readonly stage: string
  readonly won: boolean
  readonly updatedAt: string
}

const readDeal = async (executeQuery: SeedQuery, name: string): Promise<StoredDeal> => {
  const result = (await executeQuery(
    `SELECT amount, stage, won, updated_at FROM deals WHERE name = '${name}'`
  )) as {
    rows: Array<{ amount: number | string; stage: string; won: unknown; updated_at: unknown }>
  }
  const row = result.rows[0]
  if (row === undefined) throw new Error(`no deal named ${name}`)
  return {
    amount: Number(row.amount),
    stage: row.stage,
    won: row.won === true || row.won === 1 || row.won === '1' || row.won === 't',
    // The query fixture hands a timestamp back as a `Date`; `String()` of one
    // drops the milliseconds, and two saves a second apart would then compare equal.
    updatedAt:
      row.updated_at instanceof Date ? row.updated_at.toISOString() : String(row.updated_at),
  }
}

/**
 * Read a deal's write stamp before an edit, and let the clock move past it, so
 * the save that follows cannot carry the very same millisecond. This happens
 * BEFORE the reader acts, never between their commit and their click.
 */
const stampBeforeEdit = async (executeQuery: SeedQuery, name: string): Promise<string> => {
  const stamp = (await readDeal(executeQuery, name)).updatedAt
  await expect.poll(() => Date.now() > Date.parse(stamp)).toBe(true)
  return stamp
}

/**
 * Poll the stored row until the committed value is there AND `updated_at` has
 * moved off the stamp read before the edit — the write landed, not a no-op.
 */
const expectDealSaved = async (
  executeQuery: SeedQuery,
  name: string,
  stampBefore: string,
  expected: Partial<Omit<StoredDeal, 'updatedAt'>>
): Promise<void> => {
  const keys = Object.keys(expected) as Array<keyof typeof expected>
  await expect
    .poll(
      async () => {
        const deal = await readDeal(executeQuery, name)
        return {
          ...Object.fromEntries(keys.map((key) => [key, deal[key]])),
          updatedAtMoved: deal.updatedAt !== stampBefore,
        }
      },
      { timeout: 5000 }
    )
    .toEqual({ ...expected, updatedAtMoved: true })
}

/** The deal's row in the grid on screen. */
const pipelineRow = (page: Page, name: string) =>
  page.locator('[data-island="table"] tbody tr', {
    has: page.locator('td[data-field="name"]', { hasText: name }),
  })

/** Open the amount editor of a deal's row and type a new amount, without committing. */
const typeAmount = async (page: Page, name: string, amount: string) => {
  const cell = pipelineRow(page, name).locator('td[data-field="amount"]')
  await cell.dblclick()
  const editor = cell.locator('input')
  await expect(editor).toBeFocused()
  await editor.fill(amount)
}

/** Load a grid page from scratch — a document load, not a swap — and wait for the grid. */
const openPipeline = async (page: Page, path: string) => {
  await page.goto(path)
  await waitForIslandReady(page, '[data-island="table"]')
  await expect(pipelineRow(page, 'Northwind renewal')).toHaveCount(1)
  await plantMarker(page)
}

/**
 * Hold every PATCH to the deals records until released. A held PATCH is a save
 * the browser has SENT and the server has not yet ANSWERED — the window a slow
 * network opens between a commit and its confirmation.
 */
const holdRecordWrites = async (page: Page) => {
  const state = { sent: 0, answered: 0 }
  const gate: { release: () => void } = { release: () => undefined }
  const released = new Promise<void>((resolve) => {
    gate.release = resolve
  })
  const pattern = '**/api/tables/deals/records/**'
  await page.route(pattern, async (route) => {
    if (route.request().method() !== 'PATCH') return route.continue()
    state.sent += 1
    await released
    await route.continue()
    state.answered += 1
  })
  return {
    sent: () => state.sent,
    answered: () => state.answered,
    release: () => gate.release(),
  }
}

// ---------------------------------------------------------------------------
// A page reached by a swap keeps its inline runtimes (-018 … -022).
//
// A form placed with `formRef`, a guest comment form, a placed toast, a
// favourite star, a reorderable list and a folding sidebar each ship as an
// INLINE `<script>` beside their markup. A content swap parses the destination
// through a `<template>`, so those scripts arrive inert unless the swap runs
// them. Each criterion reaches its page by a sidebar click (a swap, proved by
// the surviving marker) and then uses the control the way a reader does.
// ---------------------------------------------------------------------------

/** A field team's desk: one destination per inline runtime. */
const DESK_NAV_GROUPS = [
  {
    label: 'Field desk',
    items: [
      { label: 'Desk', href: '/desk' },
      { label: 'Contact', href: '/contact' },
      { label: 'Callback', href: '/callback' },
      { label: 'Intake', href: '/intake' },
      { label: 'Discussion', href: '/discussion' },
      { label: 'Import', href: '/import-status' },
      { label: 'Priorities', href: '/priorities' },
      { label: 'Inbox', href: '/inbox' },
      { label: 'Client', href: '/clients/1' },
      { label: 'Grant application', href: '/forms/grant-application' },
    ],
  },
] as const

/** The desk's sidebar. */
const deskSidebar = {
  type: 'sidebar' as const,
  props: { id: 'app-sidebar' },
  groups: DESK_NAV_GROUPS,
}

const leadFields = (table: 'leads' | 'intakes') => ({
  id: table === 'leads' ? 5 : 6,
  name: table,
  permissions: FULL_ACCESS,
  fields: [
    { id: 1, name: 'full_name', type: 'single-line-text' as const, required: true },
    { id: 2, name: 'email', type: 'email' as const },
  ],
})

/** The two questions every desk form asks. */
const leadQuestions = [
  { kind: 'table-field' as const, column: 'full_name', label: 'Your name', required: true },
  { kind: 'table-field' as const, column: 'email', label: 'Your email' },
]

const deskPage = (name: string, path: string, title: string, components: readonly unknown[]) => ({
  id: name,
  name,
  path,
  meta: pageMeta(title),
  components: [deskSidebar, ...components],
})

const deskApp = {
  name: 'spa-nav-field-desk',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [
    leadFields('leads'),
    leadFields('intakes'),
    {
      id: 7,
      name: 'clients',
      permissions: { read: 'authenticated' as const },
      fields: [
        { id: 1, name: 'name', type: 'single-line-text' as const, required: true },
        { id: 2, name: 'city', type: 'single-line-text' as const },
      ],
    },
    {
      id: 8,
      name: 'essays',
      permissions: { read: 'all' as const, comment: 'all' as const },
      comments: { guestComments: true, guestEmailRequired: true },
      fields: [{ id: 1, name: 'title', type: 'single-line-text' as const }],
    },
    {
      id: 9,
      name: 'applications',
      permissions: FULL_ACCESS,
      fields: [
        { id: 1, name: 'organisation', type: 'single-line-text' as const, required: true },
        { id: 2, name: 'budget', type: 'single-line-text' as const },
      ],
    },
  ],
  forms: [
    {
      id: 1,
      name: 'contact-us',
      title: 'Talk to the team',
      submitTo: { table: 'leads' },
      fields: leadQuestions,
      // A redirect within the site leaves as soon as the answer is accepted.
      onSuccess: { type: 'redirect' as const, url: '/thanks' },
    },
    {
      id: 2,
      name: 'request-callback',
      title: 'Request a callback',
      submitTo: { table: 'leads' },
      fields: leadQuestions,
      onSuccess: { type: 'message' as const, message: 'Thanks, we will call you back today.' },
    },
    {
      id: 3,
      name: 'site-intake',
      title: 'Log a site visit',
      submitTo: { table: 'intakes' },
      fields: leadQuestions,
    },
    {
      id: 4,
      name: 'grant-application',
      title: 'Grant application',
      submitTo: { table: 'applications' },
      saveAndResume: { enabled: true },
      fields: [
        { kind: 'table-field' as const, column: 'organisation', label: 'Organisation' },
        { kind: 'table-field' as const, column: 'budget', label: 'Budget' },
      ],
    },
  ],
  pages: [
    deskPage('desk', '/desk', 'Field desk', [
      { type: 'text' as const, element: 'h1' as const, content: 'Field desk' },
    ]),
    deskPage('contact', '/contact', 'Contact', [{ type: 'form' as const, formRef: 'contact-us' }]),
    deskPage('callback', '/callback', 'Callback', [
      { type: 'form' as const, formRef: 'request-callback' },
    ]),
    deskPage('intake', '/intake', 'Intake', [{ type: 'form' as const, formRef: 'site-intake' }]),
    deskPage('thanks', '/thanks', 'Thanks', [
      { type: 'text' as const, element: 'h1' as const, content: 'Thanks, we will be in touch' },
    ]),
    deskPage('discussion', '/discussion', 'Discussion', [
      { type: 'text' as const, element: 'h1' as const, content: 'Site safety essay' },
      { type: 'comments' as const, props: { table: 'essays', limit: 20 } },
    ]),
    deskPage('import-status', '/import-status', 'Import', [
      {
        type: 'toast' as const,
        content: 'Import finished: 42 rows added.',
        toastVariant: 'success' as const,
        duration: 1500,
      },
    ]),
    deskPage('priorities', '/priorities', 'Priorities', [
      {
        type: 'reorderable-list' as const,
        props: { id: 'priority-list' },
        reorderable: true,
        onReorder: { type: 'toast' as const, message: 'Priorities saved' },
        children: [
          { type: 'item' as const, props: { id: 'p-1' }, content: 'Renew the lease' },
          { type: 'item' as const, props: { id: 'p-2' }, content: 'Hire a bookkeeper' },
          { type: 'item' as const, props: { id: 'p-3' }, content: 'Plan the offsite' },
        ],
      },
    ]),
    // The only page whose sidebar folds: the fold runtime arrives with it.
    {
      id: 'inbox',
      name: 'inbox',
      path: '/inbox',
      meta: pageMeta('Inbox'),
      components: [
        { ...deskSidebar, collapsible: 'icon' as const, trigger: { label: 'Fold navigation' } },
        { type: 'text' as const, element: 'h1' as const, content: 'Inbox' },
      ],
    },
    {
      id: 'client',
      name: 'client',
      path: '/clients/:id',
      meta: pageMeta('Client'),
      components: [
        deskSidebar,
        {
          type: 'container' as const,
          dataSource: { table: 'clients', mode: 'single' as const, param: 'id' },
          children: [
            { type: 'text' as const, element: 'h2' as const, content: '$record.name' },
            { type: 'text' as const, element: 'p' as const, content: '$record.city' },
          ],
        },
      ],
    },
  ],
}

/** Seed the client the favourite star is bound to. */
const seedDesk = (executeQuery: SeedQuery) =>
  executeQuery("INSERT INTO clients (id, name, city) VALUES (1, 'Brightwater Café', 'Lyon')")

/** Arrive on the desk by a document load, ready for the swaps that follow. */
const openDesk = async (page: Page): Promise<void> => {
  await page.goto('/desk')
  await expect(mainRegion(page)).toHaveAttribute('data-page-name', 'desk')
  await plantMarker(page)
}

/**
 * Every request a form's submission sends from now on, with whether the browser
 * sent it as a document navigation (a native POST) or as a script's fetch.
 */
const recordSubmissions = (page: Page, formName: string) => {
  const seen: Array<{ readonly navigation: boolean }> = []
  page.on('request', (request) => {
    if (
      request.method() === 'POST' &&
      new URL(request.url()).pathname === `/api/forms/${formName}/submissions`
    ) {
      seen.push({ navigation: request.isNavigationRequest() })
    }
  })
  return seen
}

/** The send button of a desk form, whatever its default label. */
const FORM_SEND = /submit|send/i

/** Fill the two desk questions and send the form. */
const answerLeadForm = async (page: Page, name: string, email: string, send: RegExp) => {
  const form = mainRegion(page).locator('form')
  await form.getByLabel('Your name').fill(name)
  await form.getByLabel('Your email').fill(email)
  await form.getByRole('button', { name: send }).click()
}

/** Collect every `sovrium:crud-success` the document hears from now on. */
const listenForRecordWritten = (page: Page): Promise<void> =>
  page.evaluate(() => {
    const store = window as unknown as { __recordWritten?: unknown[] }
    store.__recordWritten = []
    document.addEventListener('sovrium:crud-success', (event) => {
      store.__recordWritten?.push((event as CustomEvent).detail)
    })
  })

const readRecordWritten = (page: Page): Promise<unknown[]> =>
  page.evaluate(() => (window as unknown as { __recordWritten?: unknown[] }).__recordWritten ?? [])

/** How many rows the records API lists for a table. */
const countRows = async (page: Page, table: string): Promise<number> => {
  const response = await page.request.get(`/api/tables/${table}/records`)
  expect(response.status()).toBe(200)
  return ((await response.json()) as { readonly records: readonly unknown[] }).records.length
}

/** Count the requests matching a method and a path predicate from now on. */
const countRequests = (page: Page, method: string, matches: (path: string) => boolean) => {
  const state = { count: 0 }
  page.on('request', (request) => {
    if (request.method() === method && matches(new URL(request.url()).pathname)) state.count += 1
  })
  return () => state.count
}

/** Move the first priority down one place from the keyboard. */
const movePriorityDown = async (page: Page) => {
  const handles = page.locator('#priority-list [data-drag-handle]')
  await expect(handles).toHaveCount(3)
  await handles.first().focus()
  await page.keyboard.press('Space')
  await page.keyboard.press('ArrowDown')
  await page.keyboard.press('Space')
}

/** Send a guest comment from the discussion page. */
const sendGuestComment = async (page: Page, name: string, text: string) => {
  const section = mainRegion(page).locator('[data-component="comments"]')
  await section.getByLabel(/name/i).fill(name)
  await section.getByLabel(/email/i).fill('ines@readers.example')
  await section.getByRole('textbox', { name: /comment/i }).fill(text)
  await section.getByRole('button', { name: /submit|post|comment/i }).click()
}

test.describe('US-PAGES-NAVIGATION-SPA-NAVIGATION: Client-side navigation between app pages', () => {
  test(
    'APP-PAGES-SPA-NAV-001: a sidebar click swaps the content region for the destination without reloading the document',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: an app whose sidebar opts into client-side navigation, on its home page
      await startServerWithSchema(spaApp)
      await page.goto('/')
      await expect(mainRegion(page)).toHaveAttribute('data-page-name', 'home')
      await plantMarker(page)

      // WHEN: the reader clicks the Reports entry
      const partialResponse = page.waitForResponse(
        (response) => isPartialRequest(response.request()),
        {
          timeout: PARTIAL_REQUEST_MS,
        }
      )
      await sidebarLink(page, 'Reports').click()
      const response = await partialResponse

      // THEN: the destination was asked for its content partial, and answered it
      expect(new URL(response.url()).pathname).toBe('/reports')
      expect(response.status()).toBe(200)
      expect(response.headers()['x-sovrium-partial']).toBe('content')
      expect(response.headers()['vary'] ?? '').toMatch(/x-sovrium-partial/i)

      // AND: the address bar moved, the region now IS the destination's
      await expect(page).toHaveURL('/reports')
      await expect(mainRegion(page)).toHaveAttribute('data-page-name', 'reports')
      await expect(mainRegion(page)).toHaveAttribute('data-testid', 'page-reports')
      await expect(page.getByRole('heading', { name: 'Quarterly reports', level: 1 })).toBeVisible()

      // AND: it is the same document — the marker planted before the click survived
      expect(await readMarker(page)).toBe(1)
      // AND: there is exactly one main landmark, not a nested copy
      await expect(page.locator('main')).toHaveCount(1)
    }
  )

  test(
    'APP-PAGES-SPA-NAV-002: the document title becomes the destination page title',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the workspace on its home page
      await startServerWithSchema(spaApp)
      await page.goto('/')
      await expect(page).toHaveTitle('Home')
      await plantMarker(page)

      // WHEN: the reader swaps to Reports
      await swapTo(page, 'Reports', 'reports')

      // THEN: the tab names the page the reader is on, not the one they left
      await expect(page).toHaveTitle('Quarterly reports')
    }
  )

  test(
    'APP-PAGES-SPA-NAV-003: the current-entry mark moves to the destination entry',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a sidebar marked on Home
      await startServerWithSchema(spaApp)
      await page.goto('/')
      await expect(sidebarLink(page, 'Home')).toHaveAttribute('aria-current', 'page')
      await plantMarker(page)

      // WHEN: the reader swaps to Reports
      await swapTo(page, 'Reports', 'reports')

      // THEN: the sidebar came back with the content, marked for where the reader is
      await expect(sidebarLink(page, 'Reports')).toHaveAttribute('aria-current', 'page')
      await expect(sidebarLink(page, 'Home')).not.toHaveAttribute('aria-current', 'page')
    }
  )

  test(
    'APP-PAGES-SPA-NAV-004: browser back and forward re-swap the content region in the same document',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the reader has swapped from Home to Reports
      await startServerWithSchema(spaApp)
      await page.goto('/')
      await plantMarker(page)
      await swapTo(page, 'Reports', 'reports')

      // WHEN: the reader presses BACK
      await page.goBack()

      // THEN: Home's content is back, in the same document
      await expect(page).toHaveURL('/')
      await expect(mainRegion(page)).toHaveAttribute('data-page-name', 'home')
      await expect(page).toHaveTitle('Home')
      expect(await readMarker(page)).toBe(1)

      // WHEN: the reader presses FORWARD
      await page.goForward()

      // THEN: Reports is swapped in again, still without a document load
      await expect(page).toHaveURL('/reports')
      await expect(mainRegion(page)).toHaveAttribute('data-page-name', 'reports')
      await expect(page).toHaveTitle('Quarterly reports')
      expect(await readMarker(page)).toBe(1)
    }
  )

  test(
    'APP-PAGES-SPA-NAV-005: rows already loaded on a table or board are on screen at once on return, then refreshed in the background',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: five deals and three tasks, and the reader has opened the deals grid
      await startServerWithSchema(spaApp)
      await seedWorkspace(executeQuery)
      await page.goto('/deals')
      await waitForIslandReady(page, '[data-island="table"]')
      await expect(dealNameCells(page)).toHaveCount(SEEDED_DEALS.length)
      await plantMarker(page)

      // WHEN: they move to Reports, then come back to Deals while the grid's
      // refetch is held unanswered
      await swapTo(page, 'Reports', 'reports')
      const dealReads = await holdReads(page, 'deals')
      await swapTo(page, 'Deals', 'deals')
      await waitForIslandReady(page, '[data-island="table"]')

      // THEN: every row they saw is already there — from the cache, not the network
      await expect(dealNameCells(page)).toHaveCount(SEEDED_DEALS.length)
      for (const [name] of SEEDED_DEALS) {
        await expect(dealNameCells(page).filter({ hasText: name })).toBeVisible()
      }
      // AND: no loading skeleton was drawn in its place
      await expect(page.locator('tr[data-skeleton-row="true"]')).toHaveCount(0)
      // AND: the grid still asked for fresh rows in the background
      await expect.poll(dealReads.reads).toBeGreaterThan(0)
      await dealReads.release()

      // GIVEN: the same, for the task board
      await swapTo(page, 'Board', 'board')
      await waitForIslandReady(page, '[data-island="kanban"]')
      await expect(page.getByRole('heading', { name: 'Draft proposal' })).toBeVisible()
      await swapTo(page, 'Reports', 'reports')
      const taskReads = await holdReads(page, 'tasks')

      // WHEN: the reader returns to the board with its refetch held
      await swapTo(page, 'Board', 'board')
      await waitForIslandReady(page, '[data-island="kanban"]')

      // THEN: the cards are there at once, and the board never showed its skeleton
      for (const [title] of SEEDED_TASKS) {
        await expect(page.getByRole('heading', { name: title })).toBeVisible()
      }
      await expect(
        page.locator('[role="status"][aria-label="Loading kanban board..."]')
      ).toHaveCount(0)
      await expect.poll(taskReads.reads).toBeGreaterThan(0)
      await taskReads.release()
    }
  )

  test(
    'APP-PAGES-SPA-NAV-006: a destination answering an error to the partial request is loaded as a whole document instead',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the workspace on Home, with Reports answering its partial with a 503
      await startServerWithSchema(spaApp)
      await page.route('**/reports', (route) =>
        isPartialRequest(route.request())
          ? route.fulfill({ status: 503, body: 'Service Unavailable' })
          : route.continue()
      )
      await page.goto('/')
      await plantMarker(page)

      // WHEN: the reader clicks Reports
      const partial = page.waitForRequest(isPartialRequest, { timeout: PARTIAL_REQUEST_MS })
      await sidebarLink(page, 'Reports').click()
      await partial

      // THEN: they still arrive — by a full document load, never an error page
      await expect(page).toHaveURL('/reports')
      await expect(mainRegion(page)).toHaveAttribute('data-page-name', 'reports')
      await expect(page.getByRole('heading', { name: 'Quarterly reports', level: 1 })).toBeVisible()
      expect(await readMarker(page), 'a failed partial must fall back to a page load').toBeNull()
    }
  )

  test(
    'APP-PAGES-SPA-NAV-007: a destination declaring scripts, presence or a layout sidebar is loaded as a whole document',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: the workspace, whose Live, Scripted and Projects pages each carry
      // something that lives outside the content region
      await startServerWithSchema(spaApp)
      await seedWorkspace(executeQuery)

      for (const [linkName, pageName] of [
        ['Scripted', 'scripted'],
        ['Live', 'live'],
        ['Projects', 'projects'],
      ] as const) {
        await page.goto('/')
        await plantMarker(page)

        // WHEN: the reader clicks that entry
        const partialResponse = page.waitForResponse(
          (response) => isPartialRequest(response.request()),
          { timeout: PARTIAL_REQUEST_MS }
        )
        await sidebarLink(page, linkName).click()
        const response = await partialResponse

        // THEN: the server declined the partial — no echo header
        expect(
          response.headers()['x-sovrium-partial'],
          `${pageName} answered a partial`
        ).toBeUndefined()
        // AND: the page arrived as a whole document
        await expect(page).toHaveURL(`/${pageName}`)
        await expect(mainRegion(page)).toHaveAttribute('data-page-name', pageName)
        expect(await readMarker(page), `${pageName} was swapped in place`).toBeNull()
      }

      // AND: the page script ran, which it could only do in a document load
      await page.goto('/')
      await sidebarLink(page, 'Scripted').click()
      await expect(mainRegion(page)).toHaveAttribute('data-page-name', 'scripted')
      await expect
        .poll(() =>
          page.evaluate(
            () => (window as unknown as { __scriptedPageRan?: boolean }).__scriptedPageRan
          )
        )
        .toBe(true)
    }
  )

  test(
    'APP-PAGES-SPA-NAV-008: modified clicks, new-tab links, data-no-spa links, and console or API links are never intercepted',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, context, startServerWithSchema }) => {
      // GIVEN: the workspace on Home, recording every partial request
      await startServerWithSchema(spaApp)
      const partials = recordPartialRequests(page)
      await page.goto('/')
      const newTabLink = page.getByRole('link', { name: 'Open reports in a new tab' })
      const noSpaLink = page.getByRole('link', { name: 'Reload reports' })
      await expect(newTabLink).toHaveAttribute('target', '_blank')
      await expect(noSpaLink).toHaveAttribute('data-no-spa', /.*/)

      // WHEN: the reader Ctrl/Cmd-clicks a sidebar entry
      const modifiedTab = context.waitForEvent('page')
      await sidebarLink(page, 'Reports').click({ modifiers: ['ControlOrMeta'] })
      await (await modifiedTab).close()
      // THEN: the browser opened it elsewhere; this page did not move
      await expect(page).toHaveURL('/')

      // WHEN: the reader follows a target="_blank" link
      const blankTab = context.waitForEvent('page')
      await newTabLink.click()
      await (await blankTab).close()
      // THEN: this page did not move either
      await expect(page).toHaveURL('/')

      // WHEN: the reader follows a data-no-spa link
      await plantMarker(page)
      await noSpaLink.click()
      // THEN: it is an ordinary page load
      await expect(mainRegion(page)).toHaveAttribute('data-page-name', 'reports')
      expect(await readMarker(page)).toBeNull()

      // WHEN: the reader follows a link into the operator console
      await page.goto('/')
      await page.getByRole('link', { name: 'Operator console' }).click()
      // THEN: the browser goes there itself
      await expect(page).toHaveURL(/\/_admin/)

      // WHEN: the reader follows a link to an API address
      await page.goto('/')
      await page.getByRole('link', { name: 'Raw deals feed' }).click()
      await expect(page).toHaveURL('/api/tables/deals/records')

      // THEN: none of those five clicks sent a partial request
      expect(partials, 'a link that must not be intercepted was').toEqual([])

      // AND (positive control): a plain in-app link in the same app IS intercepted,
      // so the absence above is evidence and not an engine that never swaps
      await page.goto('/')
      await plantMarker(page)
      await swapTo(page, 'Reports', 'reports')
    }
  )

  test(
    'APP-PAGES-SPA-NAV-010: a destination that needs the client runtime gets it exactly once after a swap',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: the reader on Home, a page that loads the runtime for navigation only, never core
      await startServerWithSchema(spaApp)
      await page.goto('/')
      const clientScripts = page.locator('script[src$="/assets/client.js"]')
      await expect(clientScripts).toHaveCount(1)
      await expect(clientScripts).not.toHaveAttribute('data-sovrium-runtime', /\bcore\b/)
      await plantMarker(page)

      // WHEN: they swap to Notes, whose button runs a client-side action
      await swapTo(page, 'Notes', 'notes')

      // THEN: the runtime was added, once
      await expect(clientScripts).toHaveCount(1)

      // AND: the button works — the note is saved and the reader is told so
      await page.getByRole('button', { name: 'Save note' }).click()
      await expect(page.getByText('Note saved.')).toBeVisible()
      await expect
        .poll(async () => {
          const result = (await executeQuery(
            "SELECT COUNT(*) AS n FROM notes WHERE body = 'Call Northwind back on Friday'"
          )) as { rows: Array<{ n: number | string }> }
          return Number(result.rows[0]?.n)
        })
        .toBe(1)

      // AND: coming back to Notes a second time does not add a second copy
      await swapTo(page, 'Reports', 'reports')
      await swapTo(page, 'Notes', 'notes')
      await expect(clientScripts).toHaveCount(1)
    }
  )

  test(
    'APP-PAGES-SPA-NAV-011: an edit still waiting to auto-save is saved when a navigation unmounts the grid',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: the deals grid, auto-saving 500 ms after the last keystroke
      await startServerWithSchema(spaApp)
      await seedWorkspace(executeQuery)
      await page.goto('/deals')
      await waitForIslandReady(page, '[data-island="table"]')
      await plantMarker(page)

      // WHEN: the reader types a new amount and clicks away at once, before the pause ends
      const amountCell = page.locator('[data-island="table"] td[data-field="amount"]').first()
      await amountCell.dblclick()
      const editor = amountCell.locator('input, textarea, [contenteditable="true"]')
      await expect(editor).toBeVisible()
      await editor.fill('13500')
      await swapTo(page, 'Reports', 'reports')

      // THEN: the amount they typed was saved, not dropped with the grid
      await expect
        .poll(
          async () => {
            const result = (await executeQuery(
              "SELECT amount FROM deals WHERE name = 'Pilot rollout'"
            )) as { rows: Array<{ amount: number | string }> }
            return Number(result.rows[0]?.amount)
          },
          { timeout: 3000 }
        )
        .toBe(13_500)
    }
  )

  test(
    'APP-PAGES-SPA-NAV-012: an amount committed with Enter on an auto-saving grid is saved when the reader clicks away at once',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: the auto-saving pipeline grid, with a deal last touched long ago
      await startServerWithSchema(spaApp)
      await seedWorkspace(executeQuery)
      const stamp = await stampBeforeEdit(executeQuery, 'Northwind renewal')
      await openPipeline(page, '/pipeline')

      // WHEN: the reader types a new amount, presses Enter, and clicks another
      // sidebar entry straight away — nothing between the key and the click
      await typeAmount(page, 'Northwind renewal', '52000')
      await page.keyboard.press('Enter')
      await swapTo(page, 'Reports', 'reports')

      // THEN: the amount and its write stamp both reached the record
      await expectDealSaved(executeQuery, 'Northwind renewal', stamp, { amount: 52_000 })

      // AND: the grid, loaded again from scratch, shows the new amount
      await openPipeline(page, '/pipeline')
      await expect(
        pipelineRow(page, 'Northwind renewal').locator('td[data-field="amount"]')
      ).toHaveText(/52\D?000/)
    }
  )

  test(
    'APP-PAGES-SPA-NAV-013: an amount committed with Enter on a manually-saved grid is saved when the reader clicks away at once',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: the review grid, which saves only when the reader presses Enter
      await startServerWithSchema(spaApp)
      await seedWorkspace(executeQuery)
      const stamp = await stampBeforeEdit(executeQuery, 'Contoso expansion')
      await openPipeline(page, '/pipeline-review')

      // WHEN: the reader types a new amount, presses Enter, and clicks away at once
      await typeAmount(page, 'Contoso expansion', '27500')
      await page.keyboard.press('Enter')
      await swapTo(page, 'Reports', 'reports')

      // THEN: the amount and its write stamp both reached the record
      await expectDealSaved(executeQuery, 'Contoso expansion', stamp, { amount: 27_500 })

      // AND: the review grid, loaded again from scratch, shows the new amount
      await openPipeline(page, '/pipeline-review')
      await expect(
        pipelineRow(page, 'Contoso expansion').locator('td[data-field="amount"]')
      ).toHaveText(/27\D?500/)
    }
  )

  test(
    'APP-PAGES-SPA-NAV-014: a stage picked from a select cell is saved when the reader clicks away at once',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: the auto-saving pipeline grid, a deal with no stage set yet
      await startServerWithSchema(spaApp)
      await seedWorkspace(executeQuery)
      const stamp = await stampBeforeEdit(executeQuery, 'Northwind renewal')
      await openPipeline(page, '/pipeline')

      // WHEN: the reader opens the stage cell, picks Negotiation, and clicks
      // another sidebar entry straight away
      const stageCell = pipelineRow(page, 'Northwind renewal').locator('td[data-field="stage"]')
      await stageCell.dblclick()
      const select = stageCell.getByRole('combobox')
      await expect(select).toBeFocused()
      await select.selectOption('Negotiation')
      await swapTo(page, 'Reports', 'reports')

      // THEN: the stage and its write stamp both reached the record
      await expectDealSaved(executeQuery, 'Northwind renewal', stamp, {
        stage: 'Negotiation',
      })

      // AND: the grid, loaded again from scratch, shows the new stage
      await openPipeline(page, '/pipeline')
      await expect(
        pipelineRow(page, 'Northwind renewal').locator('td[data-field="stage"]')
      ).toContainText('Negotiation')
    }
  )

  test(
    'APP-PAGES-SPA-NAV-015: a checkbox ticked in a grid cell is saved when the reader clicks away at once',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: the auto-saving pipeline grid, a deal not yet marked as won
      await startServerWithSchema(spaApp)
      await seedWorkspace(executeQuery)
      const stamp = await stampBeforeEdit(executeQuery, 'Contoso expansion')
      await openPipeline(page, '/pipeline')

      // WHEN: the reader ticks Won and clicks another sidebar entry straight away
      await pipelineRow(page, 'Contoso expansion').getByRole('checkbox', { name: 'Won' }).click()
      await swapTo(page, 'Reports', 'reports')

      // THEN: the tick and its write stamp both reached the record
      await expectDealSaved(executeQuery, 'Contoso expansion', stamp, { won: true })

      // AND: the grid, loaded again from scratch, shows the box ticked
      await openPipeline(page, '/pipeline')
      await expect(
        pipelineRow(page, 'Contoso expansion').getByRole('checkbox', { name: 'Won' })
      ).toBeChecked()
    }
  )

  test(
    'APP-PAGES-SPA-NAV-016: a committed edit whose save is still in flight when the grid is swapped away is saved',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: the auto-saving pipeline grid on a slow network: every save is
      // held by the route below until the test releases it
      await startServerWithSchema(spaApp)
      await seedWorkspace(executeQuery)
      const stamp = await stampBeforeEdit(executeQuery, 'Northwind renewal')
      await openPipeline(page, '/pipeline')
      const writes = await holdRecordWrites(page)

      // WHEN: the reader commits a new amount with Enter and clicks away at once
      await typeAmount(page, 'Northwind renewal', '61000')
      await page.keyboard.press('Enter')
      await swapTo(page, 'Reports', 'reports')

      // THEN: the swap finished — the grid is gone — while the save was sent
      // and still unanswered. This is the race the criterion is about, made
      // certain rather than left to timing.
      await expect(page.locator('[data-island="table"]')).toHaveCount(0)
      expect(writes.sent(), 'the save had not been sent before the swap').toBe(1)
      expect(writes.answered(), 'the save answered before the swap').toBe(0)
      expect(
        (await readDeal(executeQuery, 'Northwind renewal')).amount,
        'the held save reached the record early'
      ).toBe(48_000)

      // WHEN: the network catches up after the grid has been unmounted
      writes.release()

      // THEN: the held save still lands — amount and write stamp both
      await expectDealSaved(executeQuery, 'Northwind renewal', stamp, { amount: 61_000 })
      await expect.poll(writes.answered).toBe(1)

      // AND: the grid, loaded again from scratch, shows the new amount
      await page.unroute('**/api/tables/deals/records/**')
      await openPipeline(page, '/pipeline')
      await expect(
        pipelineRow(page, 'Northwind renewal').locator('td[data-field="amount"]')
      ).toHaveText(/61\D?000/)
    }
  )

  test(
    'APP-PAGES-SPA-NAV-017: the same committed edit with no navigation after it is saved within a second',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: the auto-saving pipeline grid — the control for -012 to -016
      await startServerWithSchema(spaApp)
      await seedWorkspace(executeQuery)
      const stamp = await stampBeforeEdit(executeQuery, 'Northwind renewal')
      await openPipeline(page, '/pipeline')

      // WHEN: the reader commits a new amount with Enter and stays on the page
      await typeAmount(page, 'Northwind renewal', '52000')
      await page.keyboard.press('Enter')

      // THEN: the amount and its write stamp reach the record within a second
      const committedAt = Date.now()
      await expectDealSaved(executeQuery, 'Northwind renewal', stamp, { amount: 52_000 })
      expect(Date.now() - committedAt).toBeLessThan(1000)

      // AND: the reader is still on the grid — nothing was swapped or reloaded
      await expect(mainRegion(page)).toHaveAttribute('data-page-name', 'pipeline')
      expect(await readMarker(page)).toBe(1)
    }
  )

  test(
    'APP-PAGES-SPA-NAV-018: a form placed with formRef on a page reached by a swap follows its onSuccess redirect',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the field desk, whose Contact page holds the contact form; its
      //        onSuccess redirects to /thanks
      await startServerWithSchema(deskApp)
      await openDesk(page)
      await swapTo(page, 'Contact', 'contact')
      const submissions = recordSubmissions(page, 'contact-us')

      // WHEN: the reader answers the form and sends it
      const answered = page.waitForResponse(
        (response) => new URL(response.url()).pathname === '/api/forms/contact-us/submissions'
      )
      await answerLeadForm(page, 'Amina Diallo', 'amina@northwind.example', FORM_SEND)
      await answered

      // THEN: the onSuccess redirect takes the reader to the thanks page
      await expect(page).toHaveURL('/thanks')
      await expect(
        page.getByRole('heading', { name: 'Thanks, we will be in touch', level: 1 })
      ).toBeVisible()

      // AND: the form was sent exactly once, by script and never as a document POST
      expect(submissions).toEqual([{ navigation: false }])
    }
  )

  test(
    'APP-PAGES-SPA-NAV-019: a form placed with formRef on a page reached by a swap shows its onSuccess message in place',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the field desk, whose Callback page holds a form answering with a message
      await startServerWithSchema(deskApp)
      await openDesk(page)
      await swapTo(page, 'Callback', 'callback')
      const submissions = recordSubmissions(page, 'request-callback')

      // WHEN: the reader answers the form and sends it
      await answerLeadForm(page, 'Jonas Weber', 'jonas@contoso.example', FORM_SEND)

      // THEN: the form says so in place, on the page the reader is on
      await expect(
        mainRegion(page)
          .getByRole('status')
          .filter({ hasText: 'Thanks, we will call you back today.' })
      ).toBeVisible()
      await expect(page).toHaveURL('/callback')

      // AND: it is the same document, and the form was sent once, by script
      expect(await readMarker(page), 'the form posted natively and reloaded the page').toBe(1)
      expect(submissions).toEqual([{ navigation: false }])
    }
  )

  test(
    'APP-PAGES-SPA-NAV-020: a formRef form writing to a table from a page reached by a swap writes one row, posts no document and announces the write',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the field desk, whose Intake page holds a form writing to `intakes`,
      //        and an empty intakes table
      await startServerWithSchema(deskApp)
      await openDesk(page)
      await swapTo(page, 'Intake', 'intake')
      expect(await countRows(page, 'intakes')).toBe(0)
      await listenForRecordWritten(page)
      const submissions = recordSubmissions(page, 'site-intake')

      // WHEN: the reader logs a site visit
      await answerLeadForm(page, 'Lena Fischer', 'lena@fabrikam.example', FORM_SEND)

      // THEN: exactly one row reached the table
      await expect.poll(() => countRows(page, 'intakes')).toBe(1)

      // AND: the page announced the write, once, for that table
      await expect.poll(() => readRecordWritten(page)).toHaveLength(1)
      expect(await readRecordWritten(page)).toEqual([
        expect.objectContaining({ table: 'intakes', operation: 'create' }),
      ])

      // AND: no native POST to the submissions endpoint navigated the document
      expect(submissions).toEqual([{ navigation: false }])
      expect(await readMarker(page)).toBe(1)
      await expect(page).toHaveURL('/intake')
    }
  )

  test(
    'APP-PAGES-SPA-NAV-021: every inline runtime on a page reached by a swap works there',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedUser }) => {
      // GIVEN: the field desk, opened by a document load on a page holding none
      //        of the runtimes, by a visitor who is not signed in
      await startServerWithSchema(deskApp)
      await seedDesk(executeQuery)
      await openDesk(page)

      // WHEN: the reader reaches each runtime's page by a sidebar click and uses
      //       its control the way a reader does
      // THEN: each control does what it does on a page loaded in full — every
      //       step below names one runtime and its observable effect
      await test.step('a guest comment form checks the guest name before sending', async () => {
        await swapTo(page, 'Discussion', 'discussion')
        const section = mainRegion(page).locator('[data-component="comments"]')
        await expect(section.getByRole('button', { name: /submit|post|comment/i })).toBeEnabled()
        await section.getByLabel(/email/i).fill('ines@readers.example')
        await section.getByRole('textbox', { name: /comment/i }).fill('The ladder rule saved us.')
        await section.getByRole('button', { name: /submit|post|comment/i }).click()
        await expect(section.getByText(/name.*required/i)).toBeVisible()
        expect(await readMarker(page)).toBe(1)
      })

      await test.step('a placed toast with a duration leaves on its own', async () => {
        await swapTo(page, 'Import', 'import-status')
        const toast = mainRegion(page).getByText('Import finished: 42 rows added.')
        await expect(toast).toBeVisible()
        await expect(toast).toBeHidden({ timeout: 5000 })
        expect(await readMarker(page)).toBe(1)
      })

      await test.step('a reorderable list reorders from the keyboard and runs its action', async () => {
        await swapTo(page, 'Priorities', 'priorities')
        await movePriorityDown(page)
        await expect(page.locator('#priority-list li')).toContainText([
          'Hire a bookkeeper',
          'Renew the lease',
          'Plan the offsite',
        ])
        await expect(page.getByText('Priorities saved')).toBeVisible()
      })

      await test.step('a folding sidebar folds from its trigger', async () => {
        await swapTo(page, 'Inbox', 'inbox')
        const box = mainRegion(page).locator('[data-sidebar-folds]')
        await expect(box).toHaveAttribute('data-state', 'expanded')
        await mainRegion(page).getByRole('button', { name: 'Fold navigation' }).click()
        await expect(box).toHaveAttribute('data-state', 'collapsed')
        expect(await readMarker(page)).toBe(1)
      })

      await test.step('the command palette opens on its shortcut', async () => {
        await swapTo(page, 'Desk', 'desk')
        await page.keyboard.press('ControlOrMeta+k')
        const palette = page.getByRole('dialog', { name: 'Command palette' })
        await expect(palette).toBeVisible()
        await expect(palette.getByRole('combobox')).toBeFocused()
        await page.keyboard.press('Escape')
        await expect(palette).toBeHidden()
        expect(await readMarker(page)).toBe(1)
      })

      await test.step("a record's favourite star adds it to the reader's favourites", async () => {
        await createAuthenticatedUser({ email: 'nora@studio.example', name: 'Nora Vidal' })
        await openDesk(page)
        await swapTo(page, 'Client', 'client')
        await expect(page.getByRole('heading', { name: 'Brightwater Café' })).toBeVisible()
        await mainRegion(page).getByRole('button', { name: 'Add to favorites' }).click()
        await expect(
          mainRegion(page).getByRole('button', { name: 'Remove from favorites' })
        ).toHaveAttribute('aria-pressed', 'true')
        const favorites = await page.request.get('/api/favorites')
        expect(
          ((await favorites.json()) as ReadonlyArray<{ entityType: string; entityId: string }>).map(
            (favorite) => `${favorite.entityType}:${favorite.entityId}`
          )
        ).toEqual(['record:1'])
      })

      // The save-for-later control is offered only on a form's own page, which
      // carries no app sidebar; the reader reaches it from the sidebar link.
      await test.step('a form offering save-for-later opens its address field', async () => {
        await openDesk(page)
        await sidebarLink(page, 'Grant application').click()
        await expect(page).toHaveURL('/forms/grant-application')
        await page.getByRole('button', { name: /save and continue later/i }).click()
        await expect(page.locator('[data-save-later-email]')).toBeVisible()
        await expect(page.locator('[data-save-later-email]')).toBeFocused()
      })
    }
  )

  test(
    'APP-PAGES-SPA-NAV-022: after swapping back and forth three times, one action has exactly one effect',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedUser }) => {
      // GIVEN: the field desk, and a reader who has gone to each page holding a
      //        runtime and back three times, so each runtime arrived three times
      await startServerWithSchema(deskApp)
      await seedDesk(executeQuery)
      await openDesk(page)
      const commentPosts = countRequests(page, 'POST', (path) => path.endsWith('/comments'))
      for (const _round of [1, 2, 3]) {
        await swapTo(page, 'Discussion', 'discussion')
        await swapTo(page, 'Priorities', 'priorities')
        await swapTo(page, 'Desk', 'desk')
      }

      // WHEN: the visitor sends one guest comment
      await swapTo(page, 'Discussion', 'discussion')
      await sendGuestComment(page, 'Ines Moreau', 'The ladder rule saved us.')

      // THEN: exactly one comment request left
      await expect.poll(commentPosts).toBe(1)
      await page.waitForTimeout(500)
      expect(commentPosts()).toBe(1)

      // WHEN: the reader reorders the priorities once
      await swapTo(page, 'Priorities', 'priorities')
      await movePriorityDown(page)

      // THEN: the reorder action ran once — one toast, not one per arrival
      await expect(page.getByText('Priorities saved')).toHaveCount(1)
      await page.waitForTimeout(500)
      await expect(page.getByText('Priorities saved')).toHaveCount(1)

      // GIVEN: a signed-in reader who has gone to the client page and back three times
      await createAuthenticatedUser({ email: 'nora@studio.example', name: 'Nora Vidal' })
      await openDesk(page)
      const favoriteWrites = countRequests(page, 'POST', (path) => path === '/api/favorites')
      for (const _round of [1, 2, 3]) {
        await swapTo(page, 'Client', 'client')
        await swapTo(page, 'Desk', 'desk')
      }

      // WHEN: the reader presses the star once
      await swapTo(page, 'Client', 'client')
      await mainRegion(page).getByRole('button', { name: 'Add to favorites' }).click()

      // THEN: exactly one favourite write left, and the star stays on
      await expect(
        mainRegion(page).getByRole('button', { name: 'Remove from favorites' })
      ).toHaveAttribute('aria-pressed', 'true')
      await expect.poll(favoriteWrites).toBe(1)
      await page.waitForTimeout(500)
      expect(favoriteWrites()).toBe(1)
      const favorites = await page.request.get('/api/favorites')
      expect((await favorites.json()) as readonly unknown[]).toHaveLength(1)
    }
  )

  test(
    'APP-PAGES-SPA-NAV-023: a page holding a sidebar swaps the content region when a link of its sidebar is followed',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the workspace and its sidebar
      await startServerWithSchema(defaultApp)
      await page.goto('/')
      await expect(mainRegion(page)).toHaveAttribute('data-page-name', 'home')
      // AND: the page is marked for in-page navigation, exactly once
      await expect(page.locator('html[data-sovrium-navigation]')).toHaveCount(1)
      await plantMarker(page)

      // WHEN: the reader clicks the Reports entry
      await swapTo(page, 'Reports', 'reports')

      // THEN: the destination was swapped in, in the same document
      await expect(page).toHaveURL('/reports')
      await expect(page.getByRole('heading', { name: 'Quarterly reports', level: 1 })).toBeVisible()
      expect(await readMarker(page)).toBe(1)
    }
  )

  test(
    'APP-PAGES-SPA-NAV-024: a sidebar’s fetched entries stay on screen across a swap, drawn from what this document already fetched, then refreshed in the background',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: the client portal, its sidebar listing the four clients it fetched
      await startServerWithSchema(portalApp)
      await seedPortal(executeQuery)
      await page.goto('/')
      const clientEntry = (name: string) =>
        page.locator('#app-sidebar').getByRole('link', { name, exact: true })
      for (const name of PORTAL_CLIENTS) await expect(clientEntry(name)).toBeVisible()
      await plantMarker(page)

      // AND: any further read of the clients list is held unanswered, so only
      //      what the document already holds can be on screen after the swap
      const held = await holdReads(page, 'clients')

      // WHEN: the reader clicks About
      await swapTo(page, 'About', 'about')
      await expect(
        page.getByRole('heading', { name: 'About the practice', level: 1 })
      ).toBeVisible()

      // THEN: the four clients are still listed while the refresh is held
      for (const name of PORTAL_CLIENTS) await expect(clientEntry(name)).toBeVisible()

      // AND: a client added meanwhile appears once the background refresh answers
      await executeQuery("INSERT INTO clients (name) VALUES ('Éditions Lambert')")
      await held.release()
      await swapTo(page, 'Home', 'home')
      await expect(clientEntry('Éditions Lambert')).toBeVisible()
      expect(await readMarker(page)).toBe(1)
    }
  )

  test(
    'APP-PAGES-SPA-NAV-026: after a swap away from a page whose fetched entry was current, the destination entry is marked',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: an app directory whose sidebar lists
      // "All apps" (exact) above one entry per folder fetched from the folders
      // table (by prefix), and an Account entry in a second group
      await startServerWithSchema(directoryApp)
      await executeQuery("INSERT INTO folders (name) VALUES ('Client work'), ('Internal tools')")

      // AND: the reader opens the first folder, whose fetched entry is current
      await page.goto('/apps/in/1')
      await expect(sidebarLink(page, 'Client work')).toHaveAttribute('aria-current', 'page')
      await expect(sidebarLink(page, 'Internal tools')).toBeVisible()
      await plantMarker(page)

      // WHEN: the reader swaps to the second folder — between two fetched entries
      await swapTo(page, 'Internal tools', 'folder')

      // THEN: the marking moves from one fetched entry to the other
      await expect(sidebarLink(page, 'Internal tools')).toHaveAttribute('aria-current', 'page')
      await expect(sidebarLink(page, 'Client work')).not.toHaveAttribute('aria-current', 'page')

      // WHEN: the reader swaps to All apps, an authored entry
      await swapTo(page, 'All apps', 'apps')

      // THEN: All apps is the current page, and no fetched entry is
      await expect(sidebarLink(page, 'All apps')).toHaveAttribute('aria-current', 'page')
      await expect(sidebarLink(page, 'Internal tools')).not.toHaveAttribute('aria-current', 'page')
      await expect(page.locator('#app-sidebar [aria-current="page"]')).toHaveCount(1)

      // WHEN: the reader goes back into a folder, then swaps to Account
      await swapTo(page, 'Client work', 'folder')
      await expect(sidebarLink(page, 'Client work')).toHaveAttribute('aria-current', 'page')
      await swapTo(page, 'Account', 'account')

      // THEN: Account, in the second group, is the current page
      await expect(sidebarLink(page, 'Account')).toHaveAttribute('aria-current', 'page')
      await expect(page.locator('#app-sidebar [aria-current="page"]')).toHaveCount(1)
    }
  )

  // ==========================================================================
  // REGRESSION — one workspace, walked the way a reader uses it all day.
  // ==========================================================================
  test(
    'APP-PAGES-SPA-NAV-REGRESSION-1: a reader moves around a workspace without reloading, keeps their rows, and still gets full loads where they are needed',
    { tag: ['@regression', '@domain:pages'] },
    async ({
      page,
      context,
      playwright,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedUser,
      createAuthenticatedAdmin,
      signUp,
      signIn,
    }) => {
      await startServerWithSchema(spaApp)
      await seedWorkspace(executeQuery)
      const partials = recordPartialRequests(page)

      await test.step('APP-PAGES-SPA-NAV-001: a sidebar click swaps the content region without reloading the document', async () => {
        await page.goto('/')
        await plantMarker(page)
        const partialResponse = page.waitForResponse(
          (response) => isPartialRequest(response.request()),
          { timeout: PARTIAL_REQUEST_MS }
        )
        await sidebarLink(page, 'Reports').click()
        const response = await partialResponse
        expect(response.headers()['x-sovrium-partial']).toBe('content')
        await expect(page).toHaveURL('/reports')
        await expect(mainRegion(page)).toHaveAttribute('data-page-name', 'reports')
        expect(await readMarker(page)).toBe(1)
      })

      await test.step('APP-PAGES-SPA-NAV-002: the document title follows the destination', async () => {
        await expect(page).toHaveTitle('Quarterly reports')
      })

      await test.step('APP-PAGES-SPA-NAV-003: the current-entry mark moves', async () => {
        await expect(sidebarLink(page, 'Reports')).toHaveAttribute('aria-current', 'page')
        await expect(sidebarLink(page, 'Home')).not.toHaveAttribute('aria-current', 'page')
      })

      await test.step('APP-PAGES-SPA-NAV-004: back and forward re-swap in the same document', async () => {
        await page.goBack()
        await expect(mainRegion(page)).toHaveAttribute('data-page-name', 'home')
        await page.goForward()
        await expect(mainRegion(page)).toHaveAttribute('data-page-name', 'reports')
        expect(await readMarker(page)).toBe(1)
      })

      await test.step('APP-PAGES-SPA-NAV-005: loaded rows are on screen at once on return, refreshed in the background', async () => {
        await swapTo(page, 'Deals', 'deals')
        await waitForIslandReady(page, '[data-island="table"]')
        await expect(dealNameCells(page)).toHaveCount(SEEDED_DEALS.length)
        await swapTo(page, 'Reports', 'reports')
        const dealReads = await holdReads(page, 'deals')
        await swapTo(page, 'Deals', 'deals')
        await expect(dealNameCells(page)).toHaveCount(SEEDED_DEALS.length)
        await expect(page.locator('tr[data-skeleton-row="true"]')).toHaveCount(0)
        await expect.poll(dealReads.reads).toBeGreaterThan(0)
        await dealReads.release()

        await swapTo(page, 'Board', 'board')
        await expect(page.getByRole('heading', { name: 'Draft proposal' })).toBeVisible()
        await swapTo(page, 'Reports', 'reports')
        const taskReads = await holdReads(page, 'tasks')
        await swapTo(page, 'Board', 'board')
        await expect(page.getByRole('heading', { name: 'Draft proposal' })).toBeVisible()
        await expect(
          page.locator('[role="status"][aria-label="Loading kanban board..."]')
        ).toHaveCount(0)
        await expect.poll(taskReads.reads).toBeGreaterThan(0)
        await taskReads.release()
      })

      await test.step('APP-PAGES-SPA-NAV-011: a pending auto-save edit is saved when a navigation unmounts the grid', async () => {
        await swapTo(page, 'Deals', 'deals')
        await waitForIslandReady(page, '[data-island="table"]')
        const amountCell = page.locator('[data-island="table"] td[data-field="amount"]').first()
        await amountCell.dblclick()
        const editor = amountCell.locator('input, textarea, [contenteditable="true"]')
        await expect(editor).toBeVisible()
        await editor.fill('13500')
        await swapTo(page, 'Reports', 'reports')
        await expect
          .poll(
            async () => {
              const result = (await executeQuery(
                "SELECT amount FROM deals WHERE name = 'Pilot rollout'"
              )) as { rows: Array<{ amount: number | string }> }
              return Number(result.rows[0]?.amount)
            },
            { timeout: 3000 }
          )
          .toBe(13_500)
      })

      await test.step('APP-PAGES-SPA-NAV-017: a committed edit with no navigation after it is saved within a second', async () => {
        const stamp = await stampBeforeEdit(executeQuery, 'Northwind renewal')
        await openPipeline(page, '/pipeline')
        await typeAmount(page, 'Northwind renewal', '52000')
        await page.keyboard.press('Enter')
        const committedAt = Date.now()
        await expectDealSaved(executeQuery, 'Northwind renewal', stamp, { amount: 52_000 })
        expect(Date.now() - committedAt).toBeLessThan(1000)
        expect(await readMarker(page)).toBe(1)
      })

      await test.step('APP-PAGES-SPA-NAV-012: Enter on an auto-saving grid, then an immediate swap, is saved', async () => {
        const stamp = await stampBeforeEdit(executeQuery, 'Northwind renewal')
        await openPipeline(page, '/pipeline')
        await typeAmount(page, 'Northwind renewal', '53000')
        await page.keyboard.press('Enter')
        await swapTo(page, 'Reports', 'reports')
        await expectDealSaved(executeQuery, 'Northwind renewal', stamp, { amount: 53_000 })
      })

      await test.step('APP-PAGES-SPA-NAV-013: Enter on a manually-saved grid, then an immediate swap, is saved', async () => {
        const stamp = await stampBeforeEdit(executeQuery, 'Contoso expansion')
        await openPipeline(page, '/pipeline-review')
        await typeAmount(page, 'Contoso expansion', '27500')
        await page.keyboard.press('Enter')
        await swapTo(page, 'Reports', 'reports')
        await expectDealSaved(executeQuery, 'Contoso expansion', stamp, { amount: 27_500 })
      })

      await test.step('APP-PAGES-SPA-NAV-014: a select pick, then an immediate swap, is saved', async () => {
        const stamp = await stampBeforeEdit(executeQuery, 'Northwind renewal')
        await openPipeline(page, '/pipeline')
        const stageCell = pipelineRow(page, 'Northwind renewal').locator('td[data-field="stage"]')
        await stageCell.dblclick()
        const select = stageCell.getByRole('combobox')
        await expect(select).toBeFocused()
        await select.selectOption('Negotiation')
        await swapTo(page, 'Reports', 'reports')
        await expectDealSaved(executeQuery, 'Northwind renewal', stamp, { stage: 'Negotiation' })
      })

      await test.step('APP-PAGES-SPA-NAV-015: a checkbox tick, then an immediate swap, is saved', async () => {
        const stamp = await stampBeforeEdit(executeQuery, 'Contoso expansion')
        await openPipeline(page, '/pipeline')
        await pipelineRow(page, 'Contoso expansion').getByRole('checkbox', { name: 'Won' }).click()
        await swapTo(page, 'Reports', 'reports')
        await expectDealSaved(executeQuery, 'Contoso expansion', stamp, { won: true })
      })

      await test.step('APP-PAGES-SPA-NAV-016: a save still in flight when the grid is swapped away still lands', async () => {
        const stamp = await stampBeforeEdit(executeQuery, 'Northwind renewal')
        await openPipeline(page, '/pipeline')
        const writes = await holdRecordWrites(page)
        await typeAmount(page, 'Northwind renewal', '61000')
        await page.keyboard.press('Enter')
        await swapTo(page, 'Reports', 'reports')
        await expect(page.locator('[data-island="table"]')).toHaveCount(0)
        expect(writes.sent()).toBe(1)
        expect(writes.answered()).toBe(0)
        writes.release()
        await expectDealSaved(executeQuery, 'Northwind renewal', stamp, { amount: 61_000 })
        await page.unroute('**/api/tables/deals/records/**')
      })

      await test.step('APP-PAGES-SPA-NAV-010: the client runtime is added exactly once when a destination needs it', async () => {
        await swapTo(page, 'Home', 'home')
        await swapTo(page, 'Notes', 'notes')
        await expect(page.locator('script[src$="/assets/client.js"]')).toHaveCount(1)
        await page.getByRole('button', { name: 'Save note' }).click()
        await expect(page.getByText('Note saved.')).toBeVisible()
      })

      await test.step('APP-PAGES-SPA-NAV-006: an error answer to the partial falls back to a document load', async () => {
        await page.route('**/reports', (route) =>
          isPartialRequest(route.request())
            ? route.fulfill({ status: 503, body: 'Service Unavailable' })
            : route.continue()
        )
        await page.goto('/')
        await plantMarker(page)
        await sidebarLink(page, 'Reports').click()
        await expect(mainRegion(page)).toHaveAttribute('data-page-name', 'reports')
        expect(await readMarker(page)).toBeNull()
        await page.unroute('**/reports')
      })

      await test.step('APP-PAGES-SPA-NAV-007: scripts, presence and a layout sidebar always load in full', async () => {
        for (const [linkName, pageName] of [
          ['Scripted', 'scripted'],
          ['Live', 'live'],
          ['Projects', 'projects'],
        ] as const) {
          await page.goto('/')
          await plantMarker(page)
          await sidebarLink(page, linkName).click()
          await expect(mainRegion(page)).toHaveAttribute('data-page-name', pageName)
          expect(await readMarker(page)).toBeNull()
        }
      })

      await test.step('APP-PAGES-SPA-NAV-044: going back to a page declaring scripts loads it again as a whole document', async () => {
        await page.goto('/')
        await sidebarLink(page, 'Scripted').click()
        await expect(mainRegion(page)).toHaveAttribute('data-page-name', 'scripted')
        await sidebarLink(page, 'Reports').click()
        await expect(mainRegion(page)).toHaveAttribute('data-page-name', 'reports')
        await plantMarker(page)
        await page.goBack()
        await expect(mainRegion(page)).toHaveAttribute('data-page-name', 'scripted')
        expect(await readMarker(page)).toBeNull()
        await expect
          .poll(() =>
            page.evaluate(
              () => (window as unknown as { __scriptedPageRan?: boolean }).__scriptedPageRan
            )
          )
          .toBe(true)
      })

      await test.step('APP-PAGES-SPA-NAV-008: modified, new-tab, data-no-spa, console and API links are not intercepted', async () => {
        await page.goto('/')
        const before = partials.length
        const modifiedTab = context.waitForEvent('page')
        await sidebarLink(page, 'Reports').click({ modifiers: ['ControlOrMeta'] })
        await (await modifiedTab).close()
        const blankTab = context.waitForEvent('page')
        await page.getByRole('link', { name: 'Open reports in a new tab' }).click()
        await (await blankTab).close()
        await page.getByRole('link', { name: 'Reload reports' }).click()
        await expect(mainRegion(page)).toHaveAttribute('data-page-name', 'reports')
        await page.goto('/')
        await page.getByRole('link', { name: 'Operator console' }).click()
        await expect(page).toHaveURL(/\/_admin/)
        await page.goto('/')
        await page.getByRole('link', { name: 'Raw deals feed' }).click()
        await expect(page).toHaveURL('/api/tables/deals/records')
        expect(partials.slice(before)).toEqual([])
      })

      // ── The field desk: inline runtimes on pages reached by a swap ──────────
      // Another app's tables: a fresh database, not a migration of the workspace's.
      await startServerWithSchema(deskApp, { freshDatabase: true })
      await seedDesk(executeQuery)

      await test.step('APP-PAGES-SPA-NAV-018: a formRef form reached by a swap follows its onSuccess redirect', async () => {
        await openDesk(page)
        await swapTo(page, 'Contact', 'contact')
        const submissions = recordSubmissions(page, 'contact-us')
        const answered = page.waitForResponse(
          (response) => new URL(response.url()).pathname === '/api/forms/contact-us/submissions'
        )
        await answerLeadForm(page, 'Amina Diallo', 'amina@northwind.example', FORM_SEND)
        await answered
        await expect(page).toHaveURL('/thanks')
        expect(submissions).toEqual([{ navigation: false }])
      })

      await test.step('APP-PAGES-SPA-NAV-019: a formRef form reached by a swap shows its onSuccess message in place', async () => {
        await openDesk(page)
        await swapTo(page, 'Callback', 'callback')
        const submissions = recordSubmissions(page, 'request-callback')
        await answerLeadForm(page, 'Jonas Weber', 'jonas@contoso.example', FORM_SEND)
        await expect(
          mainRegion(page)
            .getByRole('status')
            .filter({ hasText: 'Thanks, we will call you back today.' })
        ).toBeVisible()
        expect(await readMarker(page)).toBe(1)
        expect(submissions).toEqual([{ navigation: false }])
      })

      await test.step('APP-PAGES-SPA-NAV-020: a formRef form reached by a swap writes one row, posts no document and announces the write', async () => {
        await swapTo(page, 'Intake', 'intake')
        await listenForRecordWritten(page)
        const submissions = recordSubmissions(page, 'site-intake')
        await answerLeadForm(page, 'Lena Fischer', 'lena@fabrikam.example', FORM_SEND)
        await expect.poll(() => countRows(page, 'intakes')).toBe(1)
        await expect.poll(() => readRecordWritten(page)).toHaveLength(1)
        expect(submissions).toEqual([{ navigation: false }])
        expect(await readMarker(page)).toBe(1)
      })

      await test.step('APP-PAGES-SPA-NAV-021: every inline runtime on a page reached by a swap works there', async () => {
        await swapTo(page, 'Import', 'import-status')
        await expect(mainRegion(page).getByText('Import finished: 42 rows added.')).toBeHidden({
          timeout: 5000,
        })
        await swapTo(page, 'Inbox', 'inbox')
        await mainRegion(page).getByRole('button', { name: 'Fold navigation' }).click()
        await expect(mainRegion(page).locator('[data-sidebar-folds]')).toHaveAttribute(
          'data-state',
          'collapsed'
        )
        await swapTo(page, 'Desk', 'desk')
        await page.keyboard.press('ControlOrMeta+k')
        await expect(page.getByRole('dialog', { name: 'Command palette' })).toBeVisible()
        await page.keyboard.press('Escape')
        expect(await readMarker(page)).toBe(1)
      })

      await test.step('APP-PAGES-SPA-NAV-022: after three round trips, one comment and one reorder have one effect each', async () => {
        const commentPosts = countRequests(page, 'POST', (path) => path.endsWith('/comments'))
        for (const _round of [1, 2, 3]) {
          await swapTo(page, 'Discussion', 'discussion')
          await swapTo(page, 'Priorities', 'priorities')
          await swapTo(page, 'Desk', 'desk')
        }
        await swapTo(page, 'Discussion', 'discussion')
        await sendGuestComment(page, 'Ines Moreau', 'The ladder rule saved us.')
        await expect.poll(commentPosts).toBe(1)
        await swapTo(page, 'Priorities', 'priorities')
        await movePriorityDown(page)
        await expect(page.getByText('Priorities saved')).toHaveCount(1)
        await page.waitForTimeout(500)
        expect(commentPosts()).toBe(1)
        await expect(page.getByText('Priorities saved')).toHaveCount(1)
      })

      await test.step('APP-PAGES-SPA-NAV-021: a favourite star and a save-for-later form work for a signed-in reader', async () => {
        await createAuthenticatedUser({ email: 'nora@studio.example', name: 'Nora Vidal' })
        await openDesk(page)
        const favoriteWrites = countRequests(page, 'POST', (path) => path === '/api/favorites')
        for (const _round of [1, 2, 3]) {
          await swapTo(page, 'Client', 'client')
          await swapTo(page, 'Desk', 'desk')
        }
        await swapTo(page, 'Client', 'client')
        await mainRegion(page).getByRole('button', { name: 'Add to favorites' }).click()
        await expect(
          mainRegion(page).getByRole('button', { name: 'Remove from favorites' })
        ).toHaveAttribute('aria-pressed', 'true')
        await expect.poll(favoriteWrites).toBe(1)
        await sidebarLink(page, 'Grant application').click()
        await expect(page).toHaveURL('/forms/grant-application')
        await page.getByRole('button', { name: /save and continue later/i }).click()
        await expect(page.locator('[data-save-later-email]')).toBeFocused()
      })

      await test.step('APP-PAGES-SPA-NAV-023: a sidebar swaps the content region', async () => {
        await startServerWithSchema(defaultApp, { freshDatabase: true })
        await page.goto('/')
        await expect(page.locator('html[data-sovrium-navigation]')).toHaveCount(1)
        await plantMarker(page)
        await swapTo(page, 'Reports', 'reports')
        expect(await readMarker(page)).toBe(1)
      })

      await test.step('APP-PAGES-SPA-NAV-024: a sidebar’s fetched entries stay on screen across a swap, then refresh', async () => {
        await startServerWithSchema(portalApp, { freshDatabase: true })
        await seedPortal(executeQuery)
        await page.goto('/')
        const clientEntry = (name: string) =>
          page.locator('#app-sidebar').getByRole('link', { name, exact: true })
        for (const name of PORTAL_CLIENTS) await expect(clientEntry(name)).toBeVisible()
        await plantMarker(page)
        const held = await holdReads(page, 'clients')
        await swapTo(page, 'About', 'about')
        for (const name of PORTAL_CLIENTS) await expect(clientEntry(name)).toBeVisible()
        await executeQuery("INSERT INTO clients (name) VALUES ('Éditions Lambert')")
        await held.release()
        await swapTo(page, 'Home', 'home')
        await expect(clientEntry('Éditions Lambert')).toBeVisible()
        expect(await readMarker(page)).toBe(1)
      })

      await test.step('APP-PAGES-SPA-NAV-026: after a swap away from a fetched current entry, the destination entry is marked', async () => {
        await startServerWithSchema(directoryApp, { freshDatabase: true })
        await executeQuery("INSERT INTO folders (name) VALUES ('Client work'), ('Internal tools')")
        await page.goto('/apps/in/1')
        await expect(sidebarLink(page, 'Client work')).toHaveAttribute('aria-current', 'page')
        await plantMarker(page)
        await swapTo(page, 'Internal tools', 'folder')
        await expect(sidebarLink(page, 'Internal tools')).toHaveAttribute('aria-current', 'page')
        await swapTo(page, 'All apps', 'apps')
        await expect(sidebarLink(page, 'All apps')).toHaveAttribute('aria-current', 'page')
        await expect(page.locator('#app-sidebar [aria-current="page"]')).toHaveCount(1)
        await swapTo(page, 'Client work', 'folder')
        await swapTo(page, 'Account', 'account')
        await expect(sidebarLink(page, 'Account')).toHaveAttribute('aria-current', 'page')
        await expect(page.locator('#app-sidebar [aria-current="page"]')).toHaveCount(1)
      })

      await test.step('APP-PAGES-SPA-NAV-032: after a sign-out or a sign-in made in place, a click never shows a page kept for the previous reader', async () => {
        await startServerWithSchema(READING_ROOM_APP, { freshDatabase: true })
        await signUp(ROOM_READER)
        await createAuthenticatedAdmin(ROOM_ADMIN)
        await expectKeptPageSwappedInForSameReader(page)
        await expectSignOutInPlaceNeverShowsKeptPage(page)
        await expectSignInInPlaceNeverShowsKeptPage(page, signIn)
      })

      // Same reading room, no reboot: the administrator signs back in inside the helper.
      await test.step('APP-PAGES-SPA-NAV-034: a sign-out made in place before any link is pointed at, on a busy page, still makes the next click a full load', async () => {
        await expectEarlySignOutOnBusyPageNeverShowsPrivatePage(page, signIn)
      })

      // Same reading room: the administrator signs back in for each step.
      await test.step('APP-PAGES-SPA-NAV-033: after a sign-out in another tab of the same browser, a click in the first tab never shows a page it kept for the previous reader', async () => {
        await signIn({ email: ROOM_ADMIN.email, password: ROOM_ADMIN.password })
        await reopenWithPointerParked(page, '/')
        await plantMarker(page)
        const kept = await holdUntilPrefetched(page, 'Private notes', '/private')
        expect(kept.body).toContain(VAULT_CODE)
        const second = await context.newPage()
        await second.goto(new URL('/', page.url()).href)
        const signedOut = authAnswer(second, '/api/auth/sign-out')
        await second.getByRole('button', { name: 'Log Out', exact: true }).click()
        const signOutAnswer = await signedOut
        expect(signOutAnswer.status()).toBe(200)
        await signOutAnswer.finished()
        await page.bringToFront()
        expect(await readMarker(page)).toBe(1)
        await roomLink(page, 'Private notes').click()
        await expect(page).toHaveURL(/\/login\?redirect=%2Fprivate$/)
        await expect(page.getByRole('heading', { name: 'Sign in' })).toBeVisible()
        await expect(page.getByText(VAULT_CODE)).toHaveCount(0)
        await second.close()
      })

      await test.step('APP-PAGES-SPA-NAV-040: after a sign-out made on the page, a page kept for the previous reader is never shown again, not even by the back and forward buttons', async () => {
        await signIn({ email: ROOM_ADMIN.email, password: ROOM_ADMIN.password })
        await expectPageShownFromMemory(page, 'Private notes', '/private', VAULT_CODE)
        const vaultShown = await watchForText(page, VAULT_CODE)
        const signedOut = authAnswer(page, '/api/auth/sign-out')
        await page.getByRole('button', { name: 'Log Out', exact: true }).click()
        expect((await signedOut).status()).toBe(200)
        await page.goForward()
        await expect(page).toHaveURL(/\/login\?redirect=%2Fprivate$/)
        await expect(page.getByRole('heading', { name: 'Sign in' })).toBeVisible()
        expect(vaultShown(), 'the private page was shown after the sign-out').toBe(false)
      })

      // Same reading room: Ada signs back in; the browser then changes account
      // behind her tab's back (it ends signed in as Bea).
      await test.step('APP-PAGES-SPA-NAV-048: when the browser changes account through requests a tab never sees, before that tab’s first link, the page the tab opened on is never shown to the new reader', async () => {
        await signIn({ email: ROOM_ADMIN.email, password: ROOM_ADMIN.password })
        await expectOpeningPageNeverShownAfterUnheardSwitch(page)
      })

      // Same reading room, which holds no live connection: the manager joins,
      // then Ada signs back in.
      await test.step('APP-PAGES-SPA-NAV-047: after the reader’s access changes with no live connection to say so, the second read of a page shown from memory loads the address in full, even once she has touched the page', async () => {
        await createAuthenticatedAdmin(ROOM_MANAGER)
        await signIn({ email: ROOM_ADMIN.email, password: ROOM_ADMIN.password })
        await expectAccessChangeWithoutConnectionLoadsInFull(page, playwright)
      })

      // Same reading room: Ada signs back in; the browser then changes session
      // behind her tab's back (Bea, then no session at all).
      await test.step('APP-PAGES-SPA-NAV-049: after the browser’s session changes through requests this tab never heard, nothing the tab kept is shown, not even for a moment, and the next navigation loads in full', async () => {
        await signIn({ email: ROOM_ADMIN.email, password: ROOM_ADMIN.password })
        await expectPageShownFromMemory(page, 'Payroll', '/payroll', PAYROLL_TOTAL)
        const payrollShown = await watchForText(page, PAYROLL_TOTAL)
        const payrollPartials = countPartialsTo(page, '/payroll')
        await switchSessionUnheard(page, ROOM_READER)
        await page.goForward()
        await expect(page).toHaveURL(/\/payroll$/)
        await expect(page.getByText('Page not found')).toBeVisible()
        expect(payrollShown(), 'the payroll was shown to the next reader').toBe(false)
        expect(await readMarker(page), 'the payroll address was swapped in place').toBeNull()
        expect(payrollPartials(), 'a partial was asked for after the session changed').toBe(0)
        await signIn({ email: ROOM_ADMIN.email, password: ROOM_ADMIN.password })
        await expectPageShownFromMemory(page, 'Private notes', '/private', VAULT_CODE)
        const vaultShown = await watchForText(page, VAULT_CODE)
        await context.clearCookies()
        await page.goForward()
        await expect(page).toHaveURL(/\/login\?redirect=%2Fprivate$/)
        await expect(page.getByRole('heading', { name: 'Sign in' })).toBeVisible()
        expect(vaultShown(), 'the private notes were shown with no session held').toBe(false)
      })

      await test.step('APP-PAGES-SPA-NAV-050: when the second read of a signed-in reader’s page shown from memory cannot reach the server, the page is not left on screen: the address loads as a whole document', async () => {
        await signIn({ email: ROOM_ADMIN.email, password: ROOM_ADMIN.password })
        await expectPageShownFromMemory(page, 'Private notes', '/private', VAULT_CODE)
        await page.route('**/private', (route) =>
          isPartialRequest(route.request()) ? route.abort('internetdisconnected') : route.continue()
        )
        await page.goForward()
        await expectLoadedInFull(page)
        await expect(page).toHaveURL(/\/private$/)
        await expect(mainRegion(page)).not.toHaveAttribute('data-revisit', 'kept')
        await page.unroute('**/private')
      })

      await test.step('APP-PAGES-SPA-NAV-051: after a sign-out made in another tab, this tab’s next navigation loads in full and never shows a page it kept', async () => {
        await expectPageShownFromMemory(page, 'Private notes', '/private', VAULT_CODE)
        const second = await context.newPage()
        await second.goto(new URL('/front-office', page.url()).href)
        const signedOut = authAnswer(second, '/api/auth/sign-out')
        await second.getByRole('button', { name: 'Log Out', exact: true }).click()
        expect((await signedOut).status()).toBe(200)
        await page.bringToFront()
        const vaultShown = await watchForText(page, VAULT_CODE)
        const privatePartials = countPartialsTo(page, '/private')
        await page.goForward()
        await expect(page).toHaveURL(/\/login\?redirect=%2Fprivate$/)
        await expect(page.getByRole('heading', { name: 'Sign in' })).toBeVisible()
        expect(vaultShown(), 'the private notes were shown after the sign-out').toBe(false)
        expect(privatePartials(), 'a partial was asked for after the sign-out').toBe(0)
        await second.close()
      })

      // ── The live reading room: one boot for both close codes ──────────────
      // The access change comes first: Ada stays signed in, as a member, which
      // still admits her to the private notes the ban step keeps and then ends.
      await startServerWithSchema(LIVE_READING_ROOM_APP, { freshDatabase: true })
      const closes = await recordSocketCloses(page)
      await createAuthenticatedAdmin(ROOM_MANAGER)
      await createAuthenticatedAdmin(ROOM_ADMIN)

      await test.step('APP-PAGES-SPA-NAV-042: when the page’s live connection is closed because the reader’s access changed, a page kept for her is never shown again', async () => {
        await expectPageShownFromMemory(page, 'Payroll', '/payroll', PAYROLL_TOTAL)
        const desk = await openManagerDesk(playwright, page)
        const payrollShown = await watchForText(page, PAYROLL_TOTAL)
        const demoted = await desk.post('/api/auth/admin/set-role', {
          data: { userId: await readerId(page), role: 'member' },
        })
        expect(demoted.status()).toBe(200)
        await expect.poll(closes, { timeout: 5000 }).toContain(4001)
        await page.goForward()
        await expect(page).toHaveURL(/\/payroll$/)
        await expect(page.getByText('Page not found')).toBeVisible()
        expect(payrollShown(), 'the payroll was shown after the access changed').toBe(false)
        await desk.dispose()
      })

      await test.step('APP-PAGES-SPA-NAV-041: when the page’s live connection is closed because the session ended elsewhere, a page kept for that reader is never shown again', async () => {
        await expectPageShownFromMemory(page, 'Private notes', '/private', VAULT_CODE)
        const desk = await openManagerDesk(playwright, page)
        const vaultShown = await watchForText(page, VAULT_CODE)
        const banned = await desk.post('/api/auth/admin/ban-user', {
          data: { userId: await readerId(page) },
        })
        expect(banned.status()).toBe(200)
        await expect.poll(closes, { timeout: 5000 }).toContain(4401)
        await page.goForward()
        await expect(page).toHaveURL(/\/login\?redirect=%2Fprivate&session=ended$/)
        await expect(page.getByRole('heading', { name: 'Sign in' })).toBeVisible()
        expect(vaultShown(), 'the private page was shown after the session ended').toBe(false)
        await desk.dispose()
      })

      await test.step('APP-PAGES-SPA-NAV-035: back and forward to a page seen in this tab show it at once, its islands drawn from what they already read, and read it again behind', async () => {
        await startServerWithSchema(HARBOR_APP, { freshDatabase: true })
        await seedHarbor(executeQuery)
        await walkLobbyPipelineAccounts(page)
        const pipeline = await holdPartial(page, '/pipeline')
        await page.goBack()
        await expect(mainRegion(page)).toHaveAttribute('data-page-name', 'pipeline')
        await expect(listedDeals(page)).toHaveText(HARBOR_DEALS.map((title) => `DEAL: ${title}`))
        await waitForIslandReady(page, '[data-island="table"]')
        for (const title of HARBOR_DEALS) {
          await expect(page.locator('[data-island="table"]').getByText(title)).toBeVisible()
        }
        await expect(page.locator('tr[data-skeleton-row="true"]')).toHaveCount(0)
        await expect(mainRegion(page)).toHaveAttribute('data-revisit', 'pending')
        expect(await readMarker(page), 'the pipeline was loaded as a document').toBe(1)
        expect(pipeline.sent()).toBeGreaterThan(0)
        const accounts = await holdPartial(page, '/accounts')
        await page.goForward()
        await expect(mainRegion(page)).toHaveAttribute('data-page-name', 'accounts')
        await expect(page.getByRole('heading', { name: 'Accounts' })).toBeVisible()
        expect(accounts.sent()).toBeGreaterThan(0)
        await pipeline.release()
        await accounts.release()
        await expect(mainRegion(page)).toHaveAttribute('data-revisit', 'unchanged')
      })

      await test.step('APP-PAGES-SPA-NAV-037: when the second read answers the same page, the page on screen is left untouched', async () => {
        await walkLobbyPipelineAccounts(page)
        const pipeline = await holdPartial(page, '/pipeline')
        await page.goBack()
        await expect(mainRegion(page)).toHaveAttribute('data-revisit', 'pending')
        await page.getByRole('heading', { name: 'Pipeline' }).evaluate((heading) => {
          ;(heading as unknown as { __kept?: boolean }).__kept = true
        })
        await pipeline.release()
        await expect(mainRegion(page)).toHaveAttribute('data-revisit', 'unchanged')
        expect(
          await page
            .getByRole('heading', { name: 'Pipeline' })
            .evaluate((heading) => (heading as unknown as { __kept?: boolean }).__kept === true),
          'the unchanged page was drawn again'
        ).toBe(true)
      })

      await test.step('APP-PAGES-SPA-NAV-043: pages shown from memory are held in the tab’s memory only, never in web storage, IndexedDB or the Cache Storage', async () => {
        await walkLobbyPipelineAccounts(page)
        const pipeline = await holdPartial(page, '/pipeline')
        await page.goBack()
        await expect(listedDeals(page)).toHaveCount(HARBOR_DEALS.length)
        expect(pipeline.sent()).toBeGreaterThan(0)
        await pipeline.release()
        const stored = await page.evaluate(async () => {
          return {
            webStorage: [localStorage, sessionStorage].flatMap((storage) =>
              Array.from(
                { length: storage.length },
                (_, index) => storage.getItem(storage.key(index) ?? '') ?? ''
              )
            ),
            databases: (await indexedDB.databases()).map((database) => database.name ?? ''),
            caches: await caches.keys(),
          }
        })
        expect(stored.webStorage.filter((value) => value.includes('Lighthouse refit'))).toEqual([])
        expect(stored.databases).toEqual([])
        expect(stored.caches).toEqual([])
      })

      await test.step('APP-PAGES-SPA-NAV-046: an answer marked never to be stored is never shown from memory on back or forward, while a page seen beside it is', async () => {
        await expectNoStoreAnswerNeverShownFromMemory(page)
      })

      await test.step('APP-PAGES-SPA-NAV-036: a click on a link to a page seen in this tab shows it at once, and a changed second read replaces it while the reader has not touched the page', async () => {
        await walkLobbyPipelineAccounts(page)
        await executeQuery(
          "UPDATE deals SET title = 'Harbor renewal, signed' WHERE title = 'Harbor renewal'"
        )
        const pipeline = await holdPartial(page, '/pipeline')
        await regionLink(page, 'Pipeline').click()
        await expect(listedDeals(page).first()).toHaveText('DEAL: Harbor renewal')
        await expect(mainRegion(page)).toHaveAttribute('data-revisit', 'pending')
        expect(pipeline.sent()).toBeGreaterThan(0)
        await pipeline.release()
        await expect(mainRegion(page)).toHaveAttribute('data-revisit', 'swapped')
        await expect(listedDeals(page).first()).toHaveText('DEAL: Harbor renewal, signed')
        await expect(page).toHaveURL(/\/pipeline$/)
        expect(await readMarker(page), 'the fresh page was loaded as a document').toBe(1)
      })

      await test.step('APP-PAGES-SPA-NAV-038: once the reader has touched a page shown from memory, a changed second read does not replace it, and her next visit shows the fresh page at once', async () => {
        // GIVEN: the first deal back to its old title, seen on the walk, then renamed again
        await executeQuery(
          "UPDATE deals SET title = 'Harbor renewal' WHERE title = 'Harbor renewal, signed'"
        )
        await walkLobbyPipelineAccounts(page)
        await executeQuery(
          "UPDATE deals SET title = 'Harbor renewal, signed' WHERE title = 'Harbor renewal'"
        )
        const pipeline = await holdPartial(page, '/pipeline')
        await page.goBack()
        await expect(listedDeals(page).first()).toHaveText('DEAL: Harbor renewal')
        await page.getByRole('heading', { name: 'Pipeline' }).click()
        await pipeline.release()
        await expect(mainRegion(page)).toHaveAttribute('data-revisit', 'kept')
        await expect(listedDeals(page).first()).toHaveText('DEAL: Harbor renewal')
        await regionLink(page, 'Accounts').click()
        await expect(mainRegion(page)).toHaveAttribute('data-page-name', 'accounts')
        const again = await holdPartial(page, '/pipeline')
        await regionLink(page, 'Pipeline').click()
        await expect(listedDeals(page).first()).toHaveText('DEAL: Harbor renewal, signed')
        expect(again.sent()).toBeGreaterThan(0)
        await again.release()
        expect(await readMarker(page)).toBe(1)
      })

      await test.step('APP-PAGES-SPA-NAV-039: after the reader writes to a table on another page, by a form or by an edit in a grid, a page she saw that lists that table is never shown from memory, and arrives with the change', async () => {
        await reopenWithPointerParked(page, '/')
        await plantMarker(page)
        await regionLink(page, 'Pipeline').click()
        await expect(listedDeals(page)).toHaveCount(HARBOR_DEALS.length)
        await regionLink(page, 'Add a deal').click()
        await expect(mainRegion(page)).toHaveAttribute('data-page-name', 'add-deal')
        const control = await holdPartial(page, '/pipeline')
        await page.goBack()
        await expect(listedDeals(page)).toHaveCount(HARBOR_DEALS.length)
        await control.release()
        await page.goForward()
        await expect(mainRegion(page)).toHaveAttribute('data-page-name', 'add-deal')
        const pipelineShownWithoutIt = await watchForText(page, 'DEAL: Pier lighting')
        await mainRegion(page).getByLabel('Deal title').fill('Breakwater survey')
        await mainRegion(page).getByRole('button', { name: FORM_SEND }).click()
        await expect(page.getByText('Deal added')).toBeVisible()
        expect(await readMarker(page), 'adding the deal loaded a document').toBe(1)
        const pipeline = await holdPartial(page, '/pipeline')
        await regionLink(page, 'Pipeline').click()
        await expect.poll(pipeline.sent).toBeGreaterThan(0)
        await expect(mainRegion(page)).toHaveAttribute('aria-busy', 'true')
        expect(pipelineShownWithoutIt(), 'the pipeline was shown from memory after the write').toBe(
          false
        )
        await pipeline.release()
        await expect(listedDeals(page)).toHaveCount(HARBOR_DEALS.length + 1)
        await expect(listedDeals(page).last()).toHaveText('DEAL: Breakwater survey')
        expect(await readMarker(page)).toBe(1)
        await expectGridEditDropsKeptPipeline(page)
      })

      // ── Full loads, then the front desk, last: -045 installs a page clock ──

      await test.step('APP-PAGES-SPA-NAV-027: a page with no sidebar and no island swaps, and downloads no island script before the click', async () => {
        await startServerWithSchema(FRONT_DESK_APP, { freshDatabase: true })
        await page.goto('/')
        await expect(page.getByRole('heading', { name: 'Front desk' })).toBeVisible()
        await page.waitForLoadState('load')
        const islandScripts = await page.evaluate(() =>
          performance
            .getEntriesByType('resource')
            .map((entry) => new URL(entry.name).pathname)
            .filter((path) => path.startsWith('/assets/islands/'))
        )
        expect(islandScripts).toEqual([])
        await plantMarker(page)
        await deskLink(page, 'Opening hours').click()
        await expect(mainRegion(page)).toHaveAttribute('data-page-name', 'hours')
        expect(await readMarker(page)).toBe(1)
        await expect(page).toHaveTitle('Opening hours')
        await expect(mainRegion(page)).toBeFocused()
      })

      await test.step('APP-PAGES-SPA-NAV-028: a link held under the focus is fetched once ahead, and its click sends no further request', async () => {
        await reopenWithPointerParked(page, '/hours')
        await plantMarker(page)
        const requests = recordRequests(page)
        const prefetch = page.waitForRequest(isPrefetchRequest, { timeout: PARTIAL_REQUEST_MS })
        await deskLink(page, 'Back to the front desk').focus()
        await prefetch
        await page.waitForTimeout(300)
        const afterFocus = requests.length
        await deskLink(page, 'Back to the front desk').click()
        await expect(mainRegion(page)).toHaveAttribute('data-page-name', 'lobby')
        expect(await readMarker(page)).toBe(1)
        expect(requests.slice(afterFocus).filter((r) => r.path === '/')).toEqual([])
      })

      await test.step('APP-PAGES-SPA-NAV-029: a page held under the pointer sends no page view until it is swapped in', async () => {
        const pageViews: string[] = []
        page.on('request', (request) => {
          if (request.method() === 'POST' && request.url().endsWith('/api/analytics/collect')) {
            pageViews.push(request.postData() ?? '')
          }
        })
        await reopenWithPointerParked(page, '/')
        await expect.poll(() => pageViews.length).toBe(1)
        const prefetch = page.waitForRequest(isPrefetchRequest, { timeout: PARTIAL_REQUEST_MS })
        await deskLink(page, 'Our team').hover()
        await prefetch
        await page.waitForTimeout(500)
        expect(pageViews).toHaveLength(1)
        await deskLink(page, 'Our team').click()
        await expect(mainRegion(page)).toHaveAttribute('data-page-name', 'team')
        await expect.poll(() => pageViews.length).toBe(2)
        expect(pageViews[1]).toContain('/team')
      })

      await test.step('APP-PAGES-SPA-NAV-030: a slow navigation marks the region busy at once and shows a progress bar, both gone once the page is in', async () => {
        await page.goto('/')
        const gate = Promise.withResolvers<void>()
        await page.route('**/hours', async (route) => {
          if (isPartialRequest(route.request())) await gate.promise
          await route.continue()
        })
        await deskLink(page, 'Opening hours').focus()
        await page.keyboard.press('Enter')
        await expect(mainRegion(page)).toHaveAttribute('aria-busy', 'true', { timeout: 100 })
        await expect(page.getByRole('progressbar')).toBeVisible({ timeout: 1000 })
        gate.resolve()
        await expect(mainRegion(page)).toHaveAttribute('data-page-name', 'hours')
        await expect(mainRegion(page)).not.toHaveAttribute('aria-busy', 'true')
        await expect(page.getByRole('progressbar')).toHaveCount(0)
        await page.unroute('**/hours')
      })

      // Last, on the front desk already booted: the page clock this criterion
      // installs stays installed until the test ends.
      await test.step('APP-PAGES-SPA-NAV-045: on a first visit, a page that has not arrived after 100 ms is drawn dimmed under a progress bar, and one that arrives sooner shows neither', async () => {
        const team = await holdPartial(page, '/team')
        await page.clock.install()
        await page.goto('/')
        await expect(page.getByRole('heading', { name: 'Front desk' })).toBeVisible()
        await page.clock.pauseAt(new Date(Date.now() + 60_000))
        await deskLink(page, 'Our team').focus()
        await page.keyboard.press('Enter')
        await expect(mainRegion(page)).toHaveAttribute('aria-busy', 'true')
        await page.clock.runFor(99)
        await expect(page.getByRole('progressbar')).toHaveCount(0)
        await page.clock.runFor(1)
        await expect(page.getByRole('progressbar')).toBeVisible()
        await expect
          .poll(() =>
            mainRegion(page).evaluate((region) => Number(getComputedStyle(region).opacity))
          )
          .toBeLessThan(1)
        await team.release()
        await expect(mainRegion(page)).toHaveAttribute('data-page-name', 'team')
        await expect(page.getByRole('progressbar')).toHaveCount(0)
        await expect
          .poll(() =>
            mainRegion(page).evaluate((region) => Number(getComputedStyle(region).opacity))
          )
          .toBe(1)
        const lobby = await holdPartial(page, '/')
        await deskLink(page, 'Back to the front desk').focus()
        await page.keyboard.press('Enter')
        await expect.poll(lobby.sent).toBeGreaterThan(0)
        await lobby.release()
        await expect(mainRegion(page)).toHaveAttribute('data-page-name', 'lobby')
        await page.clock.runFor(500)
        await expect(page.getByRole('progressbar')).toHaveCount(0)
      })
    }
  )
})

// ── Every page, prefetch and feedback (-027 to -031) ───────────────────────

/** The header a prefetch carries; a page cannot set the browser's own `Sec-Purpose` on a fetch. */
const PREFETCH_HEADER = 'x-sovrium-prefetch'

/** A partial request the navigation sent ahead of a click. */
const isPrefetchRequest = (request: Request): boolean =>
  isPartialRequest(request) && request.headers()[PREFETCH_HEADER] === '1'

/** A front desk with no sidebar and no island: three pages joined by plain links. */
const deskPageOf = (
  name: string,
  path: string,
  title: string,
  linkTo: readonly (readonly [string, string])[]
) => ({
  id: name,
  name,
  path,
  meta: pageMeta(title),
  components: [
    { type: 'text' as const, element: 'h1' as const, content: title },
    ...linkTo.map(([label, href]) => ({ type: 'link' as const, content: label, props: { href } })),
  ],
})

const FRONT_DESK_APP = {
  name: 'front-desk',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  analytics: true,
  // A template of the app's own, which the console's design system draws in a frame.
  components: [
    {
      name: 'desk-welcome',
      type: 'container' as const,
      children: [{ type: 'text' as const, element: 'p' as const, content: 'Welcome to the desk' }],
    },
  ],
  pages: [
    deskPageOf('lobby', '/', 'Front desk', [
      ['Opening hours', '/hours'],
      ['Our team', '/team'],
    ]),
    deskPageOf('hours', '/hours', 'Opening hours', [['Back to the front desk', '/']]),
    deskPageOf('team', '/team', 'Our team', [['Back to the front desk', '/']]),
  ],
}

/** A link of the front desk's content region, by its exact text. */
const deskLink = (page: Page, name: string) =>
  mainRegion(page).getByRole('link', { name, exact: true })

/**
 * Reopen a page as a fresh document with the pointer parked in an empty corner,
 * so a FOCUS prefetch can be observed on its own. After a click the cursor stays
 * where the clicked link was, and whatever link the swapped-in page draws there
 * is hovered and prefetched before the next step starts waiting; a fresh
 * document also drops every answer the previous one kept.
 */
const reopenWithPointerParked = async (page: Page, path: string): Promise<void> => {
  const viewport = page.viewportSize() ?? { width: 1280, height: 720 }
  await page.mouse.move(viewport.width - 4, viewport.height - 4)
  await page.goto(path)
  await page.waitForLoadState('load')
}

/** Every request the page sends from now on, by path, with its method and partial headers. */
const recordRequests = (page: Page) => {
  const seen: {
    readonly path: string
    readonly method: string
    readonly partial: boolean
    readonly prefetch: boolean
  }[] = []
  page.on('request', (request) => {
    seen.push({
      path: new URL(request.url()).pathname,
      method: request.method(),
      partial: isPartialRequest(request),
      prefetch: isPrefetchRequest(request),
    })
  })
  return seen
}

test.describe('US-PAGES-NAVIGATION-SPA-NAVIGATION: every page, prefetch and feedback', () => {
  test(
    'APP-PAGES-SPA-NAV-027: on a page with no sidebar and no island, an in-app link swaps the content region, moves the title and the focus, and no island script is downloaded before the click',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a front desk with no sidebar and no island, opened in the browser
      await startServerWithSchema(FRONT_DESK_APP)
      await page.goto('/')
      await expect(page.getByRole('heading', { name: 'Front desk' })).toBeVisible()
      await page.waitForLoadState('load')
      await page.waitForTimeout(500)

      // THEN (before any intent): no island script was downloaded for navigation
      const islandScripts = await page.evaluate(() =>
        performance
          .getEntriesByType('resource')
          .map((entry) => new URL(entry.name).pathname)
          .filter((path) => path.startsWith('/assets/islands/'))
      )
      expect(islandScripts).toEqual([])

      // WHEN: the visitor follows the link to the opening hours
      await plantMarker(page)
      const partial = page.waitForRequest(isPartialRequest, { timeout: PARTIAL_REQUEST_MS })
      await deskLink(page, 'Opening hours').click()
      await partial

      // THEN: the region holds the destination, the document was kept, and
      // the title and the focus followed
      await expect(mainRegion(page)).toHaveAttribute('data-page-name', 'hours')
      await expect(page.getByRole('heading', { name: 'Opening hours' })).toBeVisible()
      expect(await readMarker(page), 'the document was reloaded instead of swapped').toBe(1)
      await expect(page).toHaveTitle('Opening hours')
      await expect(page).toHaveURL(/\/hours$/)
      await expect(mainRegion(page)).toBeFocused()
    }
  )

  test(
    'APP-PAGES-SPA-NAV-028: holding the pointer or the focus on a link for 65 ms prefetches the destination once, and the click then swaps with no further request',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the front desk, opened in the browser
      await startServerWithSchema(FRONT_DESK_APP)
      await page.goto('/')
      await expect(page.getByRole('heading', { name: 'Front desk' })).toBeVisible()
      // the navigation script sees a hover only once it has run: a pointer that
      // arrives earlier and stays still is never seen
      await page.waitForLoadState('load')
      await plantMarker(page)
      const requests = recordRequests(page)

      // WHEN: the visitor rests the pointer on « Opening hours »
      const prefetch = page.waitForRequest(isPrefetchRequest, { timeout: PARTIAL_REQUEST_MS })
      await deskLink(page, 'Opening hours').hover()
      await prefetch

      // THEN: the destination was fetched once, ahead of the click
      await page.waitForTimeout(300)
      expect(requests.filter((r) => r.path === '/hours')).toEqual([
        { path: '/hours', method: 'GET', partial: true, prefetch: true },
      ])

      // WHEN: the visitor clicks it
      const afterHover = requests.length
      await deskLink(page, 'Opening hours').click()

      // THEN: it is swapped in from the prefetch, with no request for it
      await expect(mainRegion(page)).toHaveAttribute('data-page-name', 'hours')
      expect(await readMarker(page)).toBe(1)
      expect(requests.slice(afterHover).filter((r) => r.path === '/hours')).toEqual([])

      // AND: keyboard focus held on a link prefetches it the same way (on a fresh
      // copy of the page, the pointer parked away from every link)
      await reopenWithPointerParked(page, '/hours')
      const focusPrefetch = page.waitForRequest(
        (request) => isPrefetchRequest(request) && new URL(request.url()).pathname === '/',
        { timeout: PARTIAL_REQUEST_MS }
      )
      await deskLink(page, 'Back to the front desk').focus()
      await focusPrefetch
    }
  )

  test(
    'APP-PAGES-SPA-NAV-029: a prefetch is not a visit: no page view is sent for a page held under the pointer, and exactly one is sent once it is swapped in',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the front desk with analytics on, opened in the browser
      await startServerWithSchema(FRONT_DESK_APP)
      const pageViews: string[] = []
      page.on('request', (request) => {
        if (
          request.method() === 'POST' &&
          new URL(request.url()).pathname === '/api/analytics/collect'
        ) {
          pageViews.push(request.postData() ?? '')
        }
      })
      await page.goto('/')
      await page.waitForLoadState('load')
      await expect.poll(() => pageViews.length).toBe(1)

      // WHEN: the visitor rests the pointer on « Our team », which prefetches it
      const prefetch = page.waitForRequest(isPrefetchRequest, { timeout: PARTIAL_REQUEST_MS })
      await deskLink(page, 'Our team').hover()
      await prefetch
      await page.waitForTimeout(500)

      // THEN: the prefetch recorded no visit
      expect(pageViews).toHaveLength(1)

      // WHEN: the visitor clicks it
      await deskLink(page, 'Our team').click()
      await expect(mainRegion(page)).toHaveAttribute('data-page-name', 'team')

      // THEN: exactly one page view is sent, for the team page
      await expect.poll(() => pageViews.length).toBe(2)
      expect(pageViews[1]).toContain('/team')
    }
  )

  test(
    'APP-PAGES-SPA-NAV-030: while a navigation waits on the server the region is marked busy at once and a progress bar appears after 100 ms, both gone once the destination is in',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the front desk, whose « Our team » page answers only when released
      await startServerWithSchema(FRONT_DESK_APP)
      const gate = Promise.withResolvers<void>()
      await page.route('**/team', async (route) => {
        if (isPartialRequest(route.request())) await gate.promise
        await route.continue()
      })
      await page.goto('/')
      await expect(page.getByRole('heading', { name: 'Front desk' })).toBeVisible()

      // WHEN: the visitor clicks « Our team » with the keyboard (no hover, so no prefetch)
      await deskLink(page, 'Our team').focus()
      await page.keyboard.press('Enter')

      // THEN: the region is busy at once, and the progress bar shows after 100 ms
      await expect(mainRegion(page)).toHaveAttribute('aria-busy', 'true', { timeout: 100 })
      await expect(page.getByRole('progressbar')).toBeVisible({ timeout: 1000 })

      // WHEN: the server answers
      gate.resolve()

      // THEN: the destination is in, and neither signal is left
      await expect(mainRegion(page)).toHaveAttribute('data-page-name', 'team')
      await expect(mainRegion(page)).not.toHaveAttribute('aria-busy', 'true')
      await expect(page.getByRole('progressbar')).toHaveCount(0)
    }
  )
})

// ── A change of account (-032, -033) ───────────────────────────────────────

/** The reading room's administrator, and a second reader without the admin role. */
const ROOM_ADMIN = { email: 'ada.lovelace@example.com', password: 'ReaderAda123!', name: 'Ada' }
const ROOM_READER = { email: 'bea.martin@example.com', password: 'ReaderBea123!', name: 'Bea' }

/** What each restricted page holds that no other reader may ever see. */
const VAULT_CODE = 'Vault code 7731'
const PAYROLL_TOTAL = 'Payroll total 84,200'

/**
 * A reading room whose lobby carries everything an account change needs IN
 * PLACE: links to a signed-in-only page and an admin-only page, a « Log Out »
 * button with no `onSuccess` (it signs out and stays on the page), and a
 * sign-in form with no redirect (it signs in and stays on the page). Neither
 * control loads a document, which is the case a page kept from before the
 * change could otherwise reach.
 */
const READING_ROOM_APP = {
  name: 'reading-room',
  auth: {
    strategies: [{ type: 'emailAndPassword' as const }],
    // A value an administrator sets on an account: changing it changes what a
    // page may be drawn from, with no live connection to say so (-047).
    attributes: [
      {
        name: 'floor',
        type: 'single-select' as const,
        options: ['ground', 'first'],
        label: 'Floor',
      },
    ],
  },
  pages: [
    {
      name: 'lobby',
      path: '/',
      meta: pageMeta('Reading room'),
      components: [
        { type: 'text' as const, element: 'h1' as const, content: 'Reading room' },
        { type: 'link' as const, content: 'Private notes', props: { href: '/private' } },
        { type: 'link' as const, content: 'Payroll', props: { href: '/payroll' } },
        {
          type: 'button' as const,
          content: 'Log Out',
          action: { type: 'auth' as const, method: 'logout' as const },
        },
        {
          type: 'form' as const,
          props: { id: 'switch-reader' },
          action: { type: 'auth' as const, method: 'login' as const, strategy: 'email' as const },
        },
      ],
    },
    {
      name: 'login',
      path: '/login',
      meta: pageMeta('Sign in'),
      components: [{ type: 'text' as const, element: 'h1' as const, content: 'Sign in' }],
    },
    {
      name: 'private',
      path: '/private',
      access: { require: 'authenticated' as const, redirectTo: '/login' },
      meta: pageMeta('Private notes'),
      components: [
        { type: 'text' as const, element: 'h1' as const, content: 'Private notes' },
        { type: 'text' as const, element: 'p' as const, content: VAULT_CODE },
      ],
    },
    {
      name: 'payroll',
      path: '/payroll',
      access: ['admin'],
      meta: pageMeta('Payroll'),
      components: [
        { type: 'text' as const, element: 'h1' as const, content: 'Payroll' },
        { type: 'text' as const, element: 'p' as const, content: PAYROLL_TOTAL },
        { type: 'link' as const, content: 'Back to the lobby', props: { href: '/' } },
      ],
    },
    {
      // A page with its own « Log Out », opened in a second tab (-051).
      name: 'front-office',
      path: '/front-office',
      meta: pageMeta('Front office'),
      components: [
        {
          type: 'sidebar' as const,
          props: { id: 'front-office-sidebar' },
          groups: [{ label: 'Room', items: [{ label: 'Lobby', href: '/' }] }],
        },
        { type: 'text' as const, element: 'h1' as const, content: 'Front office' },
        {
          type: 'button' as const,
          content: 'Log Out',
          action: { type: 'auth' as const, method: 'logout' as const },
        },
      ],
    },
  ],
}

/** A link of the reading room's lobby, by its exact text. */
const roomLink = (page: Page, name: string) =>
  mainRegion(page).getByRole('link', { name, exact: true })

/**
 * Hold the pointer on a lobby link until its prefetch has ANSWERED, and return
 * the answer's body: the page the browser now keeps for the click.
 */
const holdUntilPrefetched = async (page: Page, linkName: string, path: string) => {
  const answer = page.waitForResponse(
    (response) =>
      isPrefetchRequest(response.request()) && new URL(response.url()).pathname === path,
    { timeout: PARTIAL_REQUEST_MS }
  )
  await roomLink(page, linkName).hover()
  const response = await answer
  return { status: response.status(), body: await response.text() }
}

/** Wait for this document's own request to an auth step to answer 200. */
const authAnswer = (page: Page, path: string) =>
  page.waitForResponse(
    (response) =>
      response.request().method() === 'POST' && new URL(response.url()).pathname === path,
    { timeout: PARTIAL_REQUEST_MS }
  )

/**
 * The positive control: as the administrator, a link held under the pointer is
 * kept and its click swaps it in with no request of its own. Without this, the
 * absences asserted after a change of account would also pass on an engine
 * that never kept anything.
 */
const expectKeptPageSwappedInForSameReader = async (page: Page): Promise<void> => {
  await reopenWithPointerParked(page, '/')
  await plantMarker(page)
  const kept = await holdUntilPrefetched(page, 'Private notes', '/private')
  expect(kept.status).toBe(200)
  expect(kept.body).toContain(VAULT_CODE)
  const requests = recordRequests(page)
  await roomLink(page, 'Private notes').click()
  await expect(mainRegion(page)).toHaveAttribute('data-page-name', 'private')
  await expect(page.getByText(VAULT_CODE)).toBeVisible()
  expect(await readMarker(page), 'the kept page was not swapped in').toBe(1)
  expect(requests.filter((r) => r.path === '/private')).toEqual([])
}

/**
 * Every page this tab loads as a whole document from now on, by path. It only
 * listens, so reading it never gives the page a moment it would not have had.
 */
const recordDocumentLoads = (page: Page): string[] => {
  const paths: string[] = []
  page.on('request', (request) => {
    if (request.isNavigationRequest() && request.frame() === page.mainFrame()) {
      paths.push(new URL(request.url()).pathname)
    }
  })
  return paths
}

/**
 * The change of account happened in place: since the lobby was opened, the
 * only whole documents this tab loaded are the click's own, never the lobby
 * again. The lobby's own load is the recorder's positive control: it proves a
 * reload of `/` would have been seen.
 */
const expectLobbyLoadedOnce = (documents: readonly string[], change: string): void => {
  expect(
    documents.filter((path) => path === '/'),
    `the ${change} loaded a document: not an in-place change`
  ).toEqual(['/'])
}

/**
 * Signed in, a page is kept; the reader signs out with the page's own button
 * (the document stays); the click then lands where an anonymous visitor lands,
 * and the kept page is never shown.
 *
 * The sign-out goes through the page's control on purpose: the engine watches
 * the requests the DOCUMENT makes. A `page.request` sign-out shares the cookies
 * but is invisible to the page, so it is the other-tab case (-033), not this one.
 *
 * The click follows the sign-out's answer as soon as its HEADERS are in, the
 * earliest moment a reader can act on a signed-out tab: the cookie is already
 * cleared, and the engine counts the change from the moment the request left,
 * not once its answer is whole. Nothing is read from the page in between, so
 * the in-place proof is read after the click's outcome, from the documents the
 * tab loaded (never from the sign-out's answer finishing: the click's full load
 * can end the lobby before that answer is whole, and then it never is).
 */
const expectSignOutInPlaceNeverShowsKeptPage = async (page: Page): Promise<void> => {
  const documents = recordDocumentLoads(page)
  await reopenWithPointerParked(page, '/')
  const kept = await holdUntilPrefetched(page, 'Private notes', '/private')
  expect(kept.body, 'the private page was not kept before the sign-out').toContain(VAULT_CODE)

  const signedOut = authAnswer(page, '/api/auth/sign-out')
  await page.getByRole('button', { name: 'Log Out', exact: true }).click()
  const signOutAnswer = await signedOut
  expect(signOutAnswer.status()).toBe(200)
  await roomLink(page, 'Private notes').click()

  await expect(page).toHaveURL(/\/login\?redirect=%2Fprivate$/)
  await expect(page.getByRole('heading', { name: 'Sign in' })).toBeVisible()
  await expect(page.getByText(VAULT_CODE)).toHaveCount(0)
  expectLobbyLoadedOnce(documents, 'sign-out')
}

/**
 * The administrator keeps the admin-only page; a second reader signs in with
 * the page's own form (the document stays); their click is answered as theirs,
 * "not found", and the administrator's page is never shown. As for the
 * sign-out, the click follows the sign-in's headers at once.
 */
const expectSignInInPlaceNeverShowsKeptPage = async (
  page: Page,
  signIn: (data: { email: string; password: string }) => Promise<unknown>
): Promise<void> => {
  await signIn({ email: ROOM_ADMIN.email, password: ROOM_ADMIN.password })
  const documents = recordDocumentLoads(page)
  await reopenWithPointerParked(page, '/')
  const kept = await holdUntilPrefetched(page, 'Payroll', '/payroll')
  expect(kept.status).toBe(200)
  expect(kept.body, 'the payroll page was not kept for the administrator').toContain(PAYROLL_TOTAL)

  const form = page.locator('#switch-reader')
  await form.getByLabel('Email').fill(ROOM_READER.email)
  await form.getByLabel('Password').fill(ROOM_READER.password)
  const signedIn = authAnswer(page, '/api/auth/sign-in/email')
  await form.getByRole('button', { name: 'Sign In' }).click()
  const signInAnswer = await signedIn
  expect(signInAnswer.status()).toBe(200)
  await roomLink(page, 'Payroll').click()

  await expect(page).toHaveURL(/\/payroll$/)
  await expect(page.getByText('Page not found')).toBeVisible()
  await expect(page.getByText(PAYROLL_TOTAL)).toHaveCount(0)
  expectLobbyLoadedOnce(documents, 'sign-in')
}

/**
 * How many finished requests the browser keeps on record for the busy lobby.
 * Its default is 250; a smaller record is filled by a handful of requests, so
 * the case stays fast while meaning the same thing.
 */
const BUSY_RECORD_SIZE = 20

/**
 * Turn the lobby into one that has already sent more requests than the browser
 * keeps on record: it asks the server for its health more often than
 * {@link BUSY_RECORD_SIZE}, and the record is then full (asserted, so the case
 * cannot quietly test a page with room left).
 */
const fillRequestRecord = async (page: Page): Promise<void> => {
  await page.evaluate(async (count) => {
    for (let visit = 0; visit < count; visit += 1) await fetch(`/api/health?visit=${visit}`)
  }, BUSY_RECORD_SIZE + 10)
  const recorded = await page.evaluate(() => performance.getEntriesByType('resource').length)
  expect(recorded, 'the browser record of requests is not full').toBe(BUSY_RECORD_SIZE)
}

/**
 * On a busy lobby, the administrator signs out with « Log Out » before pointing
 * at any link, then points at « Private notes » and clicks it: the click lands
 * where an anonymous visitor lands, as a full page load.
 *
 * The positive control comes first, on the same busy lobby without the
 * sign-out: pointing at the link keeps the private page, and the click swaps
 * it in with no request of its own.
 */
const expectEarlySignOutOnBusyPageNeverShowsPrivatePage = async (
  page: Page,
  signIn: (data: { email: string; password: string }) => Promise<unknown>
): Promise<void> => {
  await page.addInitScript(
    (size) => performance.setResourceTimingBufferSize(size),
    BUSY_RECORD_SIZE
  )
  await signIn({ email: ROOM_ADMIN.email, password: ROOM_ADMIN.password })

  // positive control: busy lobby, still signed in
  await reopenWithPointerParked(page, '/')
  await plantMarker(page)
  await fillRequestRecord(page)
  const kept = await holdUntilPrefetched(page, 'Private notes', '/private')
  expect(kept.body, 'the private page was not kept on the busy lobby').toContain(VAULT_CODE)
  const keptRequests = recordRequests(page)
  await roomLink(page, 'Private notes').click()
  await expect(mainRegion(page)).toHaveAttribute('data-page-name', 'private')
  await expect(page.getByText(VAULT_CODE)).toBeVisible()
  expect(await readMarker(page), 'the kept page was not swapped in').toBe(1)
  expect(keptRequests.filter((r) => r.path === '/private')).toEqual([])

  // the same busy lobby, signed out in place before any link is pointed at
  const documents = recordDocumentLoads(page)
  await reopenWithPointerParked(page, '/')
  await fillRequestRecord(page)
  const signedOut = authAnswer(page, '/api/auth/sign-out')
  await page.getByRole('button', { name: 'Log Out', exact: true }).click()
  const signOutAnswer = await signedOut
  expect(signOutAnswer.status()).toBe(200)
  await signOutAnswer.finished()
  const requests = recordRequests(page)
  await roomLink(page, 'Private notes').hover()
  await roomLink(page, 'Private notes').click()

  await expect(page).toHaveURL(/\/login\?redirect=%2Fprivate$/)
  await expect(page.getByRole('heading', { name: 'Sign in' })).toBeVisible()
  await expect(page.getByText(VAULT_CODE)).toHaveCount(0)
  expect(
    requests.filter((r) => r.path === '/private' && r.partial),
    'the private page was fetched for an in-page swap after the sign-out'
  ).toEqual([])
  expect(documents, 'the click did not load the page in full').toContain('/private')
  expectLobbyLoadedOnce(documents, 'sign-out')
}

test.describe('US-PAGES-NAVIGATION-SPA-NAVIGATION: a change of account', () => {
  test(
    'APP-PAGES-SPA-NAV-032: after a sign-out or a sign-in made in place, a click never shows a page kept for the previous reader, and lands where a full load lands',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, signUp, createAuthenticatedAdmin, signIn }) => {
      // GIVEN: the reading room, a second reader, and the administrator signed in
      await startServerWithSchema(READING_ROOM_APP)
      await signUp(ROOM_READER)
      await createAuthenticatedAdmin(ROOM_ADMIN)

      // WHEN: the administrator holds « Private notes » and clicks it
      // THEN: the kept page is swapped in with no request (the positive control)
      await expectKeptPageSwappedInForSameReader(page)

      // WHEN: on a fresh lobby, the page is kept again, the administrator signs
      // out with « Log Out » (no document load), then clicks the link
      // THEN: the visitor lands on the sign-in page with the redirect, and the
      // private page is never shown
      await expectSignOutInPlaceNeverShowsKeptPage(page)

      // WHEN: the administrator keeps « Payroll », then a second reader signs in
      // with the lobby's form (no document load) and clicks it
      // THEN: the second reader is answered "not found", never the payroll
      await expectSignInInPlaceNeverShowsKeptPage(page, signIn)
    }
  )

  test(
    'APP-PAGES-SPA-NAV-034: a sign-out made in place before any link is pointed at, on a page that has already sent many requests, still makes the next click land where a full load lands',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, createAuthenticatedAdmin, signIn }) => {
      // GIVEN: the reading room, the administrator, and a lobby that has sent
      // more requests than the browser keeps on record
      await startServerWithSchema(READING_ROOM_APP)
      await createAuthenticatedAdmin(ROOM_ADMIN)

      // WHEN: still signed in, the administrator points at « Private notes » and clicks
      // THEN: the kept private page is swapped in with no request (the positive control)
      // WHEN: on a fresh busy lobby, the administrator signs out with « Log Out »
      // before pointing at any link, then points at « Private notes » and clicks
      // THEN: the visitor lands on the sign-in page with the redirect, by a full
      // page load, and the private page is never shown
      await expectEarlySignOutOnBusyPageNeverShowsPrivatePage(page, signIn)
    }
  )

  test(
    'APP-PAGES-SPA-NAV-033: after a sign-out in another tab of the same browser, a click in the first tab never shows a page it kept for the previous reader',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, context, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: the reading room, the administrator signed in, and the private
      // page kept by the first tab (the positive control: it holds the code)
      await startServerWithSchema(READING_ROOM_APP)
      await createAuthenticatedAdmin(ROOM_ADMIN)
      await reopenWithPointerParked(page, '/')
      await plantMarker(page)
      const kept = await holdUntilPrefetched(page, 'Private notes', '/private')
      expect(kept.body).toContain(VAULT_CODE)

      // WHEN: the administrator signs out with « Log Out » in a second tab
      const second = await context.newPage()
      await second.goto(new URL('/', page.url()).href)
      const signedOut = authAnswer(second, '/api/auth/sign-out')
      await second.getByRole('button', { name: 'Log Out', exact: true }).click()
      const signOutAnswer = await signedOut
      expect(signOutAnswer.status()).toBe(200)
      await signOutAnswer.finished()

      // AND: clicks « Private notes » in the first tab, which loaded nothing since
      await page.bringToFront()
      expect(await readMarker(page)).toBe(1)
      await roomLink(page, 'Private notes').click()

      // THEN: the first tab lands where an anonymous visitor lands, and the
      // private page is never shown
      await expect(page).toHaveURL(/\/login\?redirect=%2Fprivate$/)
      await expect(page.getByRole('heading', { name: 'Sign in' })).toBeVisible()
      await expect(page.getByText(VAULT_CODE)).toHaveCount(0)
    }
  )
})

// ── A page already seen, shown from memory (-035 to -045, DEC-1668) ────────

/** The deals the harbour office's pipeline lists, in the order it lists them. */
const HARBOR_DEALS = ['Harbor renewal', 'Lighthouse refit', 'Pier lighting'] as const

/**
 * The harbour office: a lobby (the page the document opens on), a pipeline
 * listing the deals twice (a list the SERVER draws, and a grid island), an
 * accounts page, and a page with a form that adds a deal in place.
 *
 * The server-drawn list is what tells a kept partial from a fresh one: a
 * title changed in the database between two visits is in the next answer and
 * not in the kept one. Every page links to the others, so a revisit can be
 * made by a click as well as by the history.
 */
const HARBOR_APP = {
  name: 'harbor-office',
  tables: [
    {
      id: 1,
      name: 'deals',
      fields: [{ id: 1, name: 'title', type: 'single-line-text' as const, required: true }],
      permissions: FULL_ACCESS,
    },
  ],
  pages: [
    {
      name: 'lobby',
      path: '/',
      meta: pageMeta('Harbor office'),
      components: [
        { type: 'text' as const, element: 'h1' as const, content: 'Harbor office' },
        { type: 'link' as const, content: 'Pipeline', props: { href: '/pipeline' } },
        // The accounts page as drawn back after a form was answered: an answer
        // for one visitor, which no cache may store (-046).
        {
          type: 'link' as const,
          content: 'Thank-you note',
          props: { href: '/accounts?submitted=harbor-thanks' },
        },
      ],
    },
    {
      name: 'pipeline',
      path: '/pipeline',
      meta: pageMeta('Pipeline'),
      components: [
        { type: 'text' as const, element: 'h1' as const, content: 'Pipeline' },
        { type: 'link' as const, content: 'Accounts', props: { href: '/accounts' } },
        { type: 'link' as const, content: 'Add a deal', props: { href: '/add-deal' } },
        {
          type: 'list' as const,
          props: { id: 'deal-titles' },
          dataSource: { table: 'deals', sort: [{ field: 'id', direction: 'asc' as const }] },
          children: [
            { type: 'text' as const, element: 'p' as const, content: 'DEAL: $record.title' },
          ],
        },
        {
          type: 'table' as const,
          props: { 'aria-label': 'Deals' },
          dataSource: { table: 'deals' },
          columns: [{ field: 'title', label: 'Deal' }],
        },
      ],
    },
    {
      name: 'accounts',
      path: '/accounts',
      meta: pageMeta('Accounts'),
      components: [
        { type: 'text' as const, element: 'h1' as const, content: 'Accounts' },
        { type: 'link' as const, content: 'Pipeline', props: { href: '/pipeline' } },
        { type: 'link' as const, content: 'Deal desk', props: { href: '/deal-desk' } },
      ],
    },
    // A grid whose deal titles are edited in place (-039, its second write)
    {
      name: 'deal-desk',
      path: '/deal-desk',
      meta: pageMeta('Deal desk'),
      components: [
        { type: 'text' as const, element: 'h1' as const, content: 'Deal desk' },
        { type: 'link' as const, content: 'Pipeline', props: { href: '/pipeline' } },
        {
          type: 'table' as const,
          props: { 'aria-label': 'Deal desk' },
          dataSource: { table: 'deals' },
          columns: [{ field: 'title', label: 'Deal', editable: true }],
        },
      ],
    },
    {
      name: 'add-deal',
      path: '/add-deal',
      meta: pageMeta('Add a deal'),
      components: [
        { type: 'text' as const, element: 'h1' as const, content: 'Add a deal' },
        { type: 'link' as const, content: 'Pipeline', props: { href: '/pipeline' } },
        { type: 'form' as const, formRef: 'add-deal' },
      ],
    },
  ],
  forms: [
    {
      id: 1,
      name: 'add-deal',
      title: 'Add a deal',
      submitTo: { table: 'deals' },
      fields: [
        { kind: 'table-field' as const, column: 'title', label: 'Deal title', required: true },
      ],
      onSuccess: { type: 'message' as const, message: 'Deal added' },
    },
  ],
}

const seedHarbor = async (executeQuery: SeedQuery): Promise<void> => {
  for (const title of HARBOR_DEALS) {
    await executeQuery(`INSERT INTO deals (title) VALUES ('${title}')`)
  }
}

/** A link of the content region, by its exact text. */
const regionLink = (page: Page, name: string) =>
  mainRegion(page).getByRole('link', { name, exact: true })

/** The pipeline's server-drawn list, as the reader sees it. */
const listedDeals = (page: Page) => page.locator('#deal-titles p')

/**
 * Hold every partial request for `path` unanswered until released, counting
 * them. While it is held, a page shown for `path` can only come from memory.
 */
const holdPartial = async (page: Page, path: string) => {
  const state = { count: 0 }
  const gate = Promise.withResolvers<void>()
  const pattern = `**${path}`
  await page.route(pattern, async (route) => {
    if (!isPartialRequest(route.request())) return route.continue()
    state.count += 1
    await gate.promise
    // Unrouted by `release` while it may still be running: hand on, never continue.
    return route.fallback()
  })
  return {
    sent: () => state.count,
    release: async () => {
      gate.resolve()
      await page.unroute(pattern)
    },
  }
}

/**
 * From the pipeline (a page seen in this tab, the document marked once), walk
 * to the deal desk and retitle « Lighthouse refit » in its grid. Before the
 * edit, the pipeline is kept (the control: a click shows it at once); after
 * it, the pipeline lists a table the edit wrote, so it is never shown from
 * memory: it arrives with the new title, in the same document.
 */
const expectGridEditDropsKeptPipeline = async (page: Page): Promise<void> => {
  await regionLink(page, 'Accounts').click()
  await expect(mainRegion(page)).toHaveAttribute('data-page-name', 'accounts')
  await regionLink(page, 'Deal desk').click()
  await expect(mainRegion(page)).toHaveAttribute('data-page-name', 'deal-desk')
  await waitForIslandReady(page, '[data-island="table"]')

  // Control: before any write, a click on « Pipeline » shows it from memory
  const control = await holdPartial(page, '/pipeline')
  await regionLink(page, 'Pipeline').click()
  await expect(mainRegion(page)).toHaveAttribute('data-page-name', 'pipeline')
  await expect(listedDeals(page).filter({ hasText: 'Lighthouse refit' })).toHaveCount(1)
  await control.release()
  await page.goBack()
  await expect(mainRegion(page)).toHaveAttribute('data-page-name', 'deal-desk')
  await waitForIslandReady(page, '[data-island="table"]')

  // WHEN: she retitles « Lighthouse refit » in the desk's grid
  const desk = page.getByRole('grid', { name: 'Deal desk' })
  const cell = desk
    .locator('tr[data-slot="table-row"]')
    .filter({ hasText: 'Lighthouse refit' })
    .locator('td[data-field="title"]')
  const saved = page.waitForResponse(
    (response) =>
      response.request().method() === 'PATCH' &&
      /\/api\/tables\/deals\/records\/\d+$/.test(new URL(response.url()).pathname)
  )
  await cell.dblclick()
  // Open, the cell holds its value in an input, so the row no longer reads the title
  const editor = desk.getByRole('textbox')
  await editor.fill('Lighthouse refit, scheduled')
  await editor.press('Enter')
  expect((await saved).ok()).toBe(true)
  expect(await readMarker(page), 'the grid edit loaded a document').toBe(1)

  // AND: she clicks « Pipeline » while its answer is held
  const pipelineShownWithoutIt = await watchForText(page, 'DEAL: Pier lighting')
  const pipeline = await holdPartial(page, '/pipeline')
  await regionLink(page, 'Pipeline').click()
  await expect.poll(pipeline.sent).toBeGreaterThan(0)
  await expect(mainRegion(page)).toHaveAttribute('aria-busy', 'true')

  // THEN: the old pipeline is not shown while she waits
  expect(pipelineShownWithoutIt(), 'the pipeline was shown from memory after the edit').toBe(false)

  // WHEN: the answer arrives
  await pipeline.release()

  // THEN: the pipeline lists the new title, in the same document
  await expect(
    listedDeals(page).filter({ hasText: 'DEAL: Lighthouse refit, scheduled' })
  ).toHaveCount(1)
  expect(await readMarker(page)).toBe(1)
}

/**
 * Open the lobby, then reach the pipeline and the accounts page by clicking:
 * both are now pages seen in this tab, and the history is
 * lobby → pipeline → accounts.
 */
const walkLobbyPipelineAccounts = async (page: Page): Promise<void> => {
  await reopenWithPointerParked(page, '/')
  await plantMarker(page)
  await regionLink(page, 'Pipeline').click()
  await expect(mainRegion(page)).toHaveAttribute('data-page-name', 'pipeline')
  await expect(listedDeals(page)).toHaveCount(HARBOR_DEALS.length)
  await waitForIslandReady(page, '[data-island="table"]')
  await regionLink(page, 'Accounts').click()
  await expect(mainRegion(page)).toHaveAttribute('data-page-name', 'accounts')
  expect(await readMarker(page), 'the walk loaded a document').toBe(1)
}

/** Runs in the page: report through `args.report` whenever `args.needle` is put on screen. */
const installTextWatch = (args: { needle: string; report: string }): void => {
  const report = (window as unknown as Record<string, () => void>)[args.report]
  const check = (node: Node | null) => {
    if (node?.textContent?.includes(args.needle)) report?.()
  }
  check(document.body)
  new MutationObserver((records) => {
    for (const record of records) {
      record.addedNodes.forEach((node) => check(node))
      check(record.target)
    }
  }).observe(document.documentElement, { childList: true, subtree: true, characterData: true })
}

/** How many text watches this worker has installed, to name each one's binding. */
const textWatches = { count: 0 }

/**
 * Report, from now on and across document loads, whether `needle` was ever
 * put on screen, even for a moment: every added node and every mutated
 * document is read, and the verdict travels to the test through a binding
 * that outlives the document.
 */
const watchForText = async (page: Page, needle: string): Promise<() => boolean> => {
  const seen = { shown: false }
  // One binding per watch: a page may be watched for the same text twice (the
  // regression watches the vault code after a sign-out, then after a ban).
  textWatches.count += 1
  const report = `__reportShown_${textWatches.count}`
  await page.exposeBinding(report, () => {
    seen.shown = true
  })
  const args = { needle, report }
  await page.addInitScript(installTextWatch, args)
  await page.evaluate(installTextWatch, args)
  return () => seen.shown
}

/** Record the close code of every WebSocket the page opens, in every document. */
const recordSocketCloses = async (page: Page): Promise<() => Promise<readonly number[]>> => {
  const codes: number[] = []
  await page.exposeBinding('__reportSocketClose', (_source, code: number) => {
    codes.push(code)
  })
  await page.addInitScript(() => {
    const Native = window.WebSocket
    const report = (window as unknown as { __reportSocketClose: (code: number) => void })
      .__reportSocketClose
    window.WebSocket = class extends Native {
      constructor(url: string | URL, protocols?: string | string[]) {
        super(url, protocols)
        this.addEventListener('close', (event) => report(event.code))
      }
    }
  })
  return async () => [...codes]
}

/**
 * The reading room with presence turned on: every page a signed-in reader
 * opens holds the app connection, the live connection the server closes with
 * `4401` when the session ends and `4001` when the reader's access changes.
 */
const LIVE_READING_ROOM_APP = {
  ...READING_ROOM_APP,
  name: 'live-reading-room',
  auth: { ...READING_ROOM_APP.auth, presence: { visibleTo: ['admin', 'member'] } },
}

/** The office manager, an administrator working from a desk of his own (a separate session). */
const ROOM_MANAGER = { email: 'carl.vidal@example.com', password: 'ManagerCarl123!', name: 'Carl' }

/**
 * Keep `linkName`'s page in memory and prove it is: the reader clicks it, goes
 * back to the lobby, then forward again while the page's partial is held, and
 * the page is on screen at once. Ends on the lobby, with the page kept.
 */
const expectPageShownFromMemory = async (
  page: Page,
  linkName: string,
  path: string,
  shownText: string
): Promise<void> => {
  await reopenWithPointerParked(page, '/')
  await plantMarker(page)
  await roomLink(page, linkName).click()
  await expect(page.getByText(shownText)).toBeVisible()
  await page.goBack()
  await expect(mainRegion(page)).toHaveAttribute('data-page-name', 'lobby')
  const held = await holdPartial(page, path)
  await page.goForward()
  await expect(page.getByText(shownText), 'the kept page was not shown at once').toBeVisible()
  expect(held.sent(), 'the kept page was not read again behind').toBeGreaterThan(0)
  expect(await readMarker(page)).toBe(1)
  await held.release()
  await page.goBack()
  await expect(mainRegion(page)).toHaveAttribute('data-page-name', 'lobby')
}

/** A second, independent session for the office manager, who changes Ada's account from his desk. */
const openManagerDesk = async (
  playwright: PlaywrightWorkerArgs['playwright'],
  page: Page
): Promise<APIRequestContext> => {
  const desk = await playwright.request.newContext({ baseURL: new URL(page.url()).origin })
  const signedIn = await desk.post('/api/auth/sign-in/email', {
    data: { email: ROOM_MANAGER.email, password: ROOM_MANAGER.password },
  })
  expect(signedIn.status()).toBe(200)
  return desk
}

/** Ada's user id, as the session she is signed in with names it. */
const readerId = async (page: Page): Promise<string> => {
  const session = (await (await page.request.get('/api/auth/get-session')).json()) as {
    readonly user: { readonly id: string }
  }
  return session.user.id
}

test.describe('US-PAGES-NAVIGATION-SPA-NAVIGATION: a page already seen, shown from memory', () => {
  test(
    'APP-PAGES-SPA-NAV-035: back and forward to a page seen in this tab show it at once, its islands drawn from what they already read, before any answer, and read it again behind',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: the harbour office, and a reader who walked lobby → pipeline → accounts
      await startServerWithSchema(HARBOR_APP)
      await seedHarbor(executeQuery)
      await walkLobbyPipelineAccounts(page)

      // WHEN: she goes back to the pipeline while every answer for it is held
      const pipeline = await holdPartial(page, '/pipeline')
      await page.goBack()

      // THEN: the pipeline is on screen at once, server list and grid rows alike,
      // with no skeleton, in the same document, marked as waiting for its check
      await expect(mainRegion(page)).toHaveAttribute('data-page-name', 'pipeline')
      await expect(listedDeals(page)).toHaveText(HARBOR_DEALS.map((title) => `DEAL: ${title}`))
      await waitForIslandReady(page, '[data-island="table"]')
      for (const title of HARBOR_DEALS) {
        await expect(page.locator('[data-island="table"]').getByText(title)).toBeVisible()
      }
      await expect(page.locator('tr[data-skeleton-row="true"]')).toHaveCount(0)
      await expect(mainRegion(page)).toHaveAttribute('data-revisit', 'pending')
      expect(await readMarker(page), 'the pipeline was loaded as a document').toBe(1)
      // AND: the page was read again behind, and its answer is still held
      expect(pipeline.sent()).toBeGreaterThan(0)

      // WHEN: forward to the accounts page, also held
      const accounts = await holdPartial(page, '/accounts')
      await page.goForward()

      // THEN: the accounts page is on screen at once too
      await expect(mainRegion(page)).toHaveAttribute('data-page-name', 'accounts')
      await expect(page.getByRole('heading', { name: 'Accounts' })).toBeVisible()
      expect(accounts.sent()).toBeGreaterThan(0)
      await pipeline.release()
      await accounts.release()

      // AND: once answered with the same page, it is marked unchanged
      await expect(mainRegion(page)).toHaveAttribute('data-revisit', 'unchanged')
    }
  )

  test(
    'APP-PAGES-SPA-NAV-036: a click on a link to a page seen in this tab shows it at once, and the page the second read answers replaces it when it changed and the reader has not touched the page',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: the reader walked lobby → pipeline → accounts
      await startServerWithSchema(HARBOR_APP)
      await seedHarbor(executeQuery)
      await walkLobbyPipelineAccounts(page)

      // AND: meanwhile a colleague renamed the first deal
      await executeQuery(
        "UPDATE deals SET title = 'Harbor renewal, signed' WHERE title = 'Harbor renewal'"
      )

      // WHEN: she clicks « Pipeline » while the pipeline's answer is held
      const pipeline = await holdPartial(page, '/pipeline')
      await regionLink(page, 'Pipeline').click()

      // THEN: the pipeline she saw is on screen at once, with the old title
      await expect(listedDeals(page).first()).toHaveText('DEAL: Harbor renewal')
      await expect(mainRegion(page)).toHaveAttribute('data-revisit', 'pending')
      expect(pipeline.sent()).toBeGreaterThan(0)

      // WHEN: the second read answers, without her having touched the page
      await pipeline.release()

      // THEN: the page it answered replaces the kept one, in the same document
      await expect(mainRegion(page)).toHaveAttribute('data-revisit', 'swapped')
      await expect(listedDeals(page).first()).toHaveText('DEAL: Harbor renewal, signed')
      await expect(page).toHaveURL(/\/pipeline$/)
      expect(await readMarker(page), 'the fresh page was loaded as a document').toBe(1)
    }
  )

  test(
    'APP-PAGES-SPA-NAV-037: when the second read answers the same page, the page on screen is left untouched',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: the reader walked lobby → pipeline → accounts, and nothing changed since
      await startServerWithSchema(HARBOR_APP)
      await seedHarbor(executeQuery)
      await walkLobbyPipelineAccounts(page)

      // WHEN: she goes back to the pipeline while its answer is held, and the
      // test tags the heading node the kept page drew
      const pipeline = await holdPartial(page, '/pipeline')
      await page.goBack()
      await expect(mainRegion(page)).toHaveAttribute('data-revisit', 'pending')
      await page.getByRole('heading', { name: 'Pipeline' }).evaluate((heading) => {
        ;(heading as unknown as { __kept?: boolean }).__kept = true
      })

      // AND: the second read answers the same page
      await pipeline.release()

      // THEN: the page is marked unchanged and its nodes were not replaced
      await expect(mainRegion(page)).toHaveAttribute('data-revisit', 'unchanged')
      expect(
        await page
          .getByRole('heading', { name: 'Pipeline' })
          .evaluate((heading) => (heading as unknown as { __kept?: boolean }).__kept === true),
        'the unchanged page was drawn again'
      ).toBe(true)
    }
  )

  test(
    'APP-PAGES-SPA-NAV-038: once the reader has touched a page shown from memory, a changed second read does not replace it, and her next visit shows the fresh page at once',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: the reader walked lobby → pipeline → accounts, and the first deal
      // was renamed since
      await startServerWithSchema(HARBOR_APP)
      await seedHarbor(executeQuery)
      await walkLobbyPipelineAccounts(page)
      await executeQuery(
        "UPDATE deals SET title = 'Harbor renewal, signed' WHERE title = 'Harbor renewal'"
      )

      // WHEN: she goes back to the pipeline while its answer is held, and presses
      // the pointer on the page before it answers
      const pipeline = await holdPartial(page, '/pipeline')
      await page.goBack()
      await expect(listedDeals(page).first()).toHaveText('DEAL: Harbor renewal')
      await page.getByRole('heading', { name: 'Pipeline' }).click()
      await pipeline.release()

      // THEN: the page stays as she is reading it
      await expect(mainRegion(page)).toHaveAttribute('data-revisit', 'kept')
      await expect(listedDeals(page).first()).toHaveText('DEAL: Harbor renewal')

      // WHEN: she moves to the accounts page, then comes back with the answer held
      await regionLink(page, 'Accounts').click()
      await expect(mainRegion(page)).toHaveAttribute('data-page-name', 'accounts')
      const again = await holdPartial(page, '/pipeline')
      await regionLink(page, 'Pipeline').click()

      // THEN: the fresh page the second read brought is the one shown at once
      await expect(listedDeals(page).first()).toHaveText('DEAL: Harbor renewal, signed')
      expect(again.sent()).toBeGreaterThan(0)
      await again.release()
      expect(await readMarker(page)).toBe(1)
    }
  )

  test(
    'APP-PAGES-SPA-NAV-039: after the reader writes to a table on another page, by a form or by an edit in a grid, a page she saw that lists that table is never shown from memory, and arrives with the change',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: the reader saw the pipeline, then opened « Add a deal » from it
      await startServerWithSchema(HARBOR_APP)
      await seedHarbor(executeQuery)
      await reopenWithPointerParked(page, '/')
      await plantMarker(page)
      await regionLink(page, 'Pipeline').click()
      await expect(listedDeals(page)).toHaveCount(HARBOR_DEALS.length)
      await regionLink(page, 'Add a deal').click()
      await expect(mainRegion(page)).toHaveAttribute('data-page-name', 'add-deal')

      // AND (control): the pipeline is kept: back, held, shows it at once; then forward again
      const control = await holdPartial(page, '/pipeline')
      await page.goBack()
      await expect(listedDeals(page)).toHaveCount(HARBOR_DEALS.length)
      await control.release()
      await page.goForward()
      await expect(mainRegion(page)).toHaveAttribute('data-page-name', 'add-deal')

      // WHEN: she adds « Breakwater survey » with the page's form, which answers in place
      const pipelineShownWithoutIt = await watchForText(page, 'DEAL: Pier lighting')
      await mainRegion(page).getByLabel('Deal title').fill('Breakwater survey')
      await mainRegion(page).getByRole('button', { name: FORM_SEND }).click()
      await expect(page.getByText('Deal added')).toBeVisible()
      expect(await readMarker(page), 'adding the deal loaded a document').toBe(1)

      // AND: she clicks « Pipeline » while its answer is held
      const pipeline = await holdPartial(page, '/pipeline')
      await regionLink(page, 'Pipeline').click()
      await expect.poll(pipeline.sent).toBeGreaterThan(0)
      await expect(mainRegion(page)).toHaveAttribute('aria-busy', 'true')

      // THEN: the old pipeline is not shown while she waits
      expect(pipelineShownWithoutIt(), 'the pipeline was shown from memory after the write').toBe(
        false
      )

      // WHEN: the answer arrives
      await pipeline.release()

      // THEN: the pipeline lists the new deal, in the same document
      await expect(listedDeals(page)).toHaveCount(HARBOR_DEALS.length + 1)
      await expect(listedDeals(page).last()).toHaveText('DEAL: Breakwater survey')
      expect(await readMarker(page)).toBe(1)

      // WHEN/THEN: an edit made in a grid on another page drops the kept
      // pipeline too, which arrives with the new title
      await expectGridEditDropsKeptPipeline(page)
    }
  )

  test(
    'APP-PAGES-SPA-NAV-040: after a sign-out made on the page, a page kept for the previous reader is never shown again, not even by the back and forward buttons',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: the reading room and the administrator, whose private page is
      // kept in memory (the positive control: forward, held, shows it at once)
      await startServerWithSchema(READING_ROOM_APP)
      await createAuthenticatedAdmin(ROOM_ADMIN)
      await expectPageShownFromMemory(page, 'Private notes', '/private', VAULT_CODE)

      // WHEN: she signs out with « Log Out », in place, then presses forward
      const vaultShown = await watchForText(page, VAULT_CODE)
      const signedOut = authAnswer(page, '/api/auth/sign-out')
      await page.getByRole('button', { name: 'Log Out', exact: true }).click()
      expect((await signedOut).status()).toBe(200)
      await page.goForward()

      // THEN: she lands where an anonymous visitor lands, and the private page
      // was never on screen, not even for a moment
      await expect(page).toHaveURL(/\/login\?redirect=%2Fprivate$/)
      await expect(page.getByRole('heading', { name: 'Sign in' })).toBeVisible()
      expect(vaultShown(), 'the private page was shown after the sign-out').toBe(false)
    }
  )

  test(
    'APP-PAGES-SPA-NAV-041: when the page’s live connection is closed because the session ended elsewhere, a page kept for that reader is never shown again',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, playwright, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: the reading room with presence, the office manager at his own
      // desk, and Ada, whose private page is kept in memory (the positive control)
      await startServerWithSchema(LIVE_READING_ROOM_APP)
      const closes = await recordSocketCloses(page)
      await createAuthenticatedAdmin(ROOM_MANAGER)
      await createAuthenticatedAdmin(ROOM_ADMIN)
      await expectPageShownFromMemory(page, 'Private notes', '/private', VAULT_CODE)
      const desk = await openManagerDesk(playwright, page)

      // WHEN: the manager bans Ada from his desk, which ends every session of hers
      const vaultShown = await watchForText(page, VAULT_CODE)
      const banned = await desk.post('/api/auth/admin/ban-user', {
        data: { userId: await readerId(page) },
      })
      expect(banned.status()).toBe(200)

      // THEN (precondition): the page's live connection is closed as session-ended
      await expect.poll(closes, { timeout: 5000 }).toContain(4401)

      // WHEN: Ada presses forward
      await page.goForward()

      // THEN: she lands where a reader whose session ended lands: the full load
      // still carries the dead session cookie, so the sign-in redirect adds the
      // session-ended marker (API-AUTH-SESSION-BINDING-003), and the private page
      // was never on screen again
      await expect(page).toHaveURL(/\/login\?redirect=%2Fprivate&session=ended$/)
      await expect(page.getByRole('heading', { name: 'Sign in' })).toBeVisible()
      expect(vaultShown(), 'the private page was shown after the session ended').toBe(false)
      await desk.dispose()
    }
  )

  test(
    'APP-PAGES-SPA-NAV-042: when the page’s live connection is closed because the reader’s access changed, a page kept for her is never shown again, and her next visit is answered with her current access',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, playwright, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: the reading room with presence, the office manager at his own
      // desk, and Ada, an administrator whose payroll page is kept in memory
      await startServerWithSchema(LIVE_READING_ROOM_APP)
      const closes = await recordSocketCloses(page)
      await createAuthenticatedAdmin(ROOM_MANAGER)
      await createAuthenticatedAdmin(ROOM_ADMIN)
      await expectPageShownFromMemory(page, 'Payroll', '/payroll', PAYROLL_TOTAL)
      const desk = await openManagerDesk(playwright, page)

      // WHEN: the manager makes Ada a member, a role the payroll page does not admit
      const payrollShown = await watchForText(page, PAYROLL_TOTAL)
      const demoted = await desk.post('/api/auth/admin/set-role', {
        data: { userId: await readerId(page), role: 'member' },
      })
      expect(demoted.status()).toBe(200)

      // THEN (precondition): the page's live connection is closed as access-changed
      await expect.poll(closes, { timeout: 5000 }).toContain(4001)

      // WHEN: Ada presses forward
      await page.goForward()

      // THEN: she is answered as a member, "not found", and the payroll was never
      // on screen again
      await expect(page).toHaveURL(/\/payroll$/)
      await expect(page.getByText('Page not found')).toBeVisible()
      expect(payrollShown(), 'the payroll was shown after the access changed').toBe(false)
      await desk.dispose()
    }
  )

  test(
    'APP-PAGES-SPA-NAV-043: pages shown from memory are held in the tab’s memory only, never in local storage, session storage, IndexedDB or the Cache Storage',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: the reader walked lobby → pipeline → accounts
      await startServerWithSchema(HARBOR_APP)
      await seedHarbor(executeQuery)
      await walkLobbyPipelineAccounts(page)

      // AND (control): back, held, shows the pipeline at once, so it IS kept somewhere
      const pipeline = await holdPartial(page, '/pipeline')
      await page.goBack()
      await expect(listedDeals(page)).toHaveCount(HARBOR_DEALS.length)
      expect(pipeline.sent()).toBeGreaterThan(0)
      await pipeline.release()

      // WHEN: the browser's storages are read
      const stored = await page.evaluate(async () => {
        return {
          webStorage: [localStorage, sessionStorage].flatMap((storage) =>
            Array.from(
              { length: storage.length },
              (_, index) => storage.getItem(storage.key(index) ?? '') ?? ''
            )
          ),
          databases: (await indexedDB.databases()).map((database) => database.name ?? ''),
          caches: await caches.keys(),
        }
      })

      // THEN: none of them holds the page
      expect(stored.webStorage.filter((value) => value.includes('Lighthouse refit'))).toEqual([])
      expect(stored.databases).toEqual([])
      expect(stored.caches).toEqual([])
    }
  )

  test(
    'APP-PAGES-SPA-NAV-044: a page declaring scripts is never shown from memory: going back to it loads it again as a whole document, and its script runs again',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: the workspace, and a reader who opened the Scripted page from the lobby
      await startServerWithSchema(spaApp)
      await seedWorkspace(executeQuery)
      await page.goto('/')
      await sidebarLink(page, 'Scripted').click()
      await expect(mainRegion(page)).toHaveAttribute('data-page-name', 'scripted')
      await expect
        .poll(() =>
          page.evaluate(
            () => (window as unknown as { __scriptedPageRan?: boolean }).__scriptedPageRan
          )
        )
        .toBe(true)

      // AND: moved on from it to Reports
      await sidebarLink(page, 'Reports').click()
      await expect(mainRegion(page)).toHaveAttribute('data-page-name', 'reports')
      await plantMarker(page)

      // WHEN: she goes back to the Scripted page
      await page.goBack()

      // THEN: it is loaded again as a whole document, and its script ran again
      await expect(mainRegion(page)).toHaveAttribute('data-page-name', 'scripted')
      expect(await readMarker(page), 'the scripted page was shown from memory').toBeNull()
      await expect
        .poll(() =>
          page.evaluate(
            () => (window as unknown as { __scriptedPageRan?: boolean }).__scriptedPageRan
          )
        )
        .toBe(true)
    }
  )

  test(
    'APP-PAGES-SPA-NAV-045: on a first visit, a page that has not arrived after 100 ms is drawn dimmed under a progress bar, and one that arrives sooner shows neither',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the front desk, whose « Our team » page answers only when released,
      // and a page clock the test moves by hand
      await startServerWithSchema(FRONT_DESK_APP)
      const team = await holdPartial(page, '/team')
      await page.clock.install()
      await page.goto('/')
      await expect(page.getByRole('heading', { name: 'Front desk' })).toBeVisible()
      await page.clock.pauseAt(new Date(Date.now() + 60_000))

      // WHEN: the visitor follows « Our team » with the keyboard (no hover, so no prefetch)
      await deskLink(page, 'Our team').focus()
      await page.keyboard.press('Enter')
      await expect(mainRegion(page)).toHaveAttribute('aria-busy', 'true')

      // THEN: at 99 ms nothing is drawn yet
      await page.clock.runFor(99)
      await expect(page.getByRole('progressbar')).toHaveCount(0)

      // AND: at 100 ms the progress bar shows and the waiting page is drawn dimmed
      await page.clock.runFor(1)
      await expect(page.getByRole('progressbar')).toBeVisible()
      await expect
        .poll(() => mainRegion(page).evaluate((region) => Number(getComputedStyle(region).opacity)))
        .toBeLessThan(1)

      // WHEN: the page arrives
      await team.release()

      // THEN: it is drawn at full strength, with no bar left
      await expect(mainRegion(page)).toHaveAttribute('data-page-name', 'team')
      await expect(page.getByRole('progressbar')).toHaveCount(0)
      await expect
        .poll(() => mainRegion(page).evaluate((region) => Number(getComputedStyle(region).opacity)))
        .toBe(1)

      // WHEN: the visitor follows « Back to the front desk », whose page arrives
      // before 100 ms have passed on the page clock
      const lobby = await holdPartial(page, '/')
      await deskLink(page, 'Back to the front desk').focus()
      await page.keyboard.press('Enter')
      await expect.poll(lobby.sent).toBeGreaterThan(0)
      await lobby.release()
      await expect(mainRegion(page)).toHaveAttribute('data-page-name', 'lobby')

      // THEN: even once the page clock has moved on, no bar was drawn
      await page.clock.runFor(500)
      await expect(page.getByRole('progressbar')).toHaveCount(0)
    }
  )
})

// ── A page kept for a session the browser may no longer hold (-046 to -051, DEC-1668 A1) ──

/**
 * Hold every partial request whose address matches `matches` unanswered until
 * released, counting them: `holdPartial` for an address carrying a query.
 */
const holdPartialWhere = async (page: Page, matches: (url: URL) => boolean) => {
  const state = { count: 0 }
  const gate = Promise.withResolvers<void>()
  const handler = async (route: Route) => {
    if (!isPartialRequest(route.request())) return route.continue()
    state.count += 1
    await gate.promise
    // Unrouted by `release` while it may still be running: hand on, never continue.
    return route.fallback()
  }
  await page.route(matches, handler)
  return {
    sent: () => state.count,
    release: async () => {
      gate.resolve()
      await page.unroute(matches, handler)
    },
  }
}

/** The partial requests for `path` the page sends from now on. */
const countPartialsTo = (page: Page, path: string): (() => number) => {
  const state = { count: 0 }
  page.on('request', (request) => {
    if (isPartialRequest(request) && new URL(request.url()).pathname === path) state.count += 1
  })
  return () => state.count
}

/** The accounts page as drawn back after a form was answered: never to be stored. */
const isThankYouNote = (url: URL): boolean =>
  url.pathname === '/accounts' && url.searchParams.get('submitted') === 'harbor-thanks'

/**
 * -046: the reader follows « Thank-you note » (an answer marked never to be
 * stored), moves on to the pipeline, then goes back with the answer held: the
 * note is not on screen until the server answers. The control, forward to the
 * pipeline held, is on screen at once.
 */
const expectNoStoreAnswerNeverShownFromMemory = async (page: Page): Promise<void> => {
  await reopenWithPointerParked(page, '/')
  await plantMarker(page)
  const note = page.waitForResponse(
    (response) => isPartialRequest(response.request()) && isThankYouNote(new URL(response.url())),
    { timeout: PARTIAL_REQUEST_MS }
  )
  await regionLink(page, 'Thank-you note').click()
  const noteAnswer = await note
  expect(noteAnswer.headers()['cache-control'] ?? '').toContain('no-store')
  await expect(mainRegion(page)).toHaveAttribute('data-page-name', 'accounts')
  await regionLink(page, 'Pipeline').click()
  await expect(mainRegion(page)).toHaveAttribute('data-page-name', 'pipeline')
  await expect(listedDeals(page)).toHaveCount(HARBOR_DEALS.length)

  const held = await holdPartialWhere(page, isThankYouNote)
  await page.goBack()
  await expect.poll(held.sent).toBeGreaterThan(0)
  await expect(mainRegion(page)).toHaveAttribute('aria-busy', 'true')
  await expect(mainRegion(page), 'the note was shown from memory').toHaveAttribute(
    'data-page-name',
    'pipeline'
  )
  await held.release()
  await expect(mainRegion(page)).toHaveAttribute('data-page-name', 'accounts')
  expect(await readMarker(page), 'going back to the note loaded a document').toBe(1)

  const pipeline = await holdPartial(page, '/pipeline')
  await page.goForward()
  await expect(mainRegion(page), 'the pipeline was not shown at once').toHaveAttribute(
    'data-page-name',
    'pipeline'
  )
  await expect(mainRegion(page)).toHaveAttribute('data-revisit', 'pending')
  await pipeline.release()
}

/**
 * -047: the private notes are kept for Ada; the manager sets her floor from his
 * own desk (the reading room holds no live connection, so nothing tells the
 * tab). She goes forward, presses the pointer on the page shown from memory
 * before the second read answers, and the second read, naming her new access,
 * loads the address in full.
 */
const expectAccessChangeWithoutConnectionLoadsInFull = async (
  page: Page,
  playwright: PlaywrightWorkerArgs['playwright']
): Promise<void> => {
  await expectPageShownFromMemory(page, 'Private notes', '/private', VAULT_CODE)
  const desk = await openManagerDesk(playwright, page)
  const set = await desk.post('/api/auth/admin/set-user-attributes', {
    data: { userId: await readerId(page), attributes: { floor: 'first' } },
  })
  expect(set.status()).toBe(200)

  const held = await holdPartial(page, '/private')
  await page.goForward()
  await expect(mainRegion(page)).toHaveAttribute('data-revisit', 'pending')
  await page.getByRole('heading', { name: 'Private notes' }).click()
  await held.release()

  await expectLoadedInFull(page)
  await expect(page).toHaveURL(/\/private$/)
  await expect(page.getByRole('heading', { name: 'Private notes' })).toBeVisible()
  await desk.dispose()
}

/**
 * Sign out, then sign in as `next`, through requests made in the same browser
 * that no page of this tab sends or sees: what a form posted without the
 * engine, an identity provider's return or another app's tab does.
 */
const switchSessionUnheard = async (
  page: Page,
  next: { readonly email: string; readonly password: string }
): Promise<void> => {
  const origin = new URL(page.url()).origin
  const browser = page.context().request
  const out = await browser.post('/api/auth/sign-out', { headers: { Origin: origin } })
  expect(out.status()).toBe(200)
  const signedIn = await browser.post('/api/auth/sign-in/email', {
    headers: { Origin: origin },
    data: { email: next.email, password: next.password },
  })
  expect(signedIn.status()).toBe(200)
}

/**
 * -048: Ada's tab opens on the payroll; before its first link, the browser
 * signs out and signs Bea in through requests the tab never sees. Ada's tab
 * follows « Back to the lobby », then goes back: the payroll it opened on is
 * never on screen again, and Bea is answered "not found".
 */
const expectOpeningPageNeverShownAfterUnheardSwitch = async (page: Page): Promise<void> => {
  await reopenWithPointerParked(page, '/payroll')
  await expect(page.getByText(PAYROLL_TOTAL)).toBeVisible()
  await plantMarker(page)
  await switchSessionUnheard(page, ROOM_READER)

  await roomLink(page, 'Back to the lobby').click()
  await expect(mainRegion(page)).toHaveAttribute('data-page-name', 'lobby')
  const payrollShown = await watchForText(page, PAYROLL_TOTAL)
  await page.goBack()

  await expect(page).toHaveURL(/\/payroll$/)
  await expect(page.getByText('Page not found')).toBeVisible()
  expect(payrollShown(), 'the payroll was shown to the next reader').toBe(false)
}

test.describe('US-PAGES-NAVIGATION-SPA-NAVIGATION: a page kept for a session the browser may no longer hold', () => {
  test(
    'APP-PAGES-SPA-NAV-046: an answer marked never to be stored is never shown from memory on back or forward, while a page seen beside it is',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: the harbour office, whose « Thank-you note » is the accounts page
      // as drawn back after a form was answered (an answer never to be stored)
      await startServerWithSchema(HARBOR_APP)
      await seedHarbor(executeQuery)

      // WHEN: the reader follows the note, moves on to the pipeline, then goes
      // back while the note's answer is held
      // THEN: the note is not on screen until the server answers, in the same
      // document; and forward to the pipeline, held, is on screen at once (the control)
      await expectNoStoreAnswerNeverShownFromMemory(page)
    }
  )

  test(
    'APP-PAGES-SPA-NAV-047: after the reader’s access changes with no live connection to say so, the second read of a page shown from memory loads the address in full, even once she has touched the page',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, playwright, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: the reading room (no live connection), the office manager at his
      // own desk, and Ada, whose private notes are kept in memory (the control)
      await startServerWithSchema(READING_ROOM_APP)
      await createAuthenticatedAdmin(ROOM_MANAGER)
      await createAuthenticatedAdmin(ROOM_ADMIN)

      // WHEN: the manager sets Ada's floor, and Ada goes forward to her notes
      // and presses the pointer on them before the second read answers
      // THEN: the second read, drawn for her new access, loads the address as
      // a whole document
      await expectAccessChangeWithoutConnectionLoadsInFull(page, playwright)
    }
  )

  test(
    'APP-PAGES-SPA-NAV-048: when the browser changes account through requests a tab never sees, before that tab’s first link, the page the tab opened on is never shown to the new reader',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, signUp, createAuthenticatedAdmin }) => {
      // GIVEN: the reading room, Bea (a member), and Ada, whose tab opens on the payroll
      await startServerWithSchema(READING_ROOM_APP)
      await signUp(ROOM_READER)
      await createAuthenticatedAdmin(ROOM_ADMIN)

      // WHEN: the browser signs Ada out and Bea in, through requests the tab
      // never sees, and the tab follows its first link, then goes back
      // THEN: the payroll is never on screen again, and Bea is answered "not found"
      await expectOpeningPageNeverShownAfterUnheardSwitch(page)
    }
  )

  test(
    'APP-PAGES-SPA-NAV-049: after the browser’s session changes through requests this tab never heard, nothing the tab kept is shown, not even for a moment, and the next navigation loads in full',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, context, startServerWithSchema, signUp, createAuthenticatedAdmin, signIn }) => {
      // GIVEN: the reading room, Bea (a member), and Ada, whose payroll is kept
      // in memory (the control: forward, held, shows it at once)
      await startServerWithSchema(READING_ROOM_APP)
      await signUp(ROOM_READER)
      await createAuthenticatedAdmin(ROOM_ADMIN)
      await expectPageShownFromMemory(page, 'Payroll', '/payroll', PAYROLL_TOTAL)

      // WHEN: the browser signs Ada out and Bea in, through requests the tab
      // never sees, and the tab goes forward to the payroll
      const payrollShown = await watchForText(page, PAYROLL_TOTAL)
      const payrollPartials = countPartialsTo(page, '/payroll')
      await switchSessionUnheard(page, ROOM_READER)
      await page.goForward()

      // THEN: Bea is answered "not found" by a whole-document load, no partial
      // was asked for, and the payroll was never on screen
      await expect(page).toHaveURL(/\/payroll$/)
      await expect(page.getByText('Page not found')).toBeVisible()
      expect(payrollShown(), 'the payroll was shown to the next reader').toBe(false)
      expect(await readMarker(page), 'the payroll address was swapped in place').toBeNull()
      expect(payrollPartials(), 'a partial was asked for after the session changed').toBe(0)

      // WHEN: Ada signs back in, keeps her private notes, and the browser then
      // holds no session any more, as when its cookie expires
      await signIn({ email: ROOM_ADMIN.email, password: ROOM_ADMIN.password })
      await expectPageShownFromMemory(page, 'Private notes', '/private', VAULT_CODE)
      const vaultShown = await watchForText(page, VAULT_CODE)
      await context.clearCookies()
      await page.goForward()

      // THEN: she lands where a visitor lands, and the notes were never on screen
      await expect(page).toHaveURL(/\/login\?redirect=%2Fprivate$/)
      await expect(page.getByRole('heading', { name: 'Sign in' })).toBeVisible()
      expect(vaultShown(), 'the private notes were shown with no session held').toBe(false)
    }
  )

  test(
    'APP-PAGES-SPA-NAV-050: when the second read of a signed-in reader’s page shown from memory cannot reach the server, the page is not left on screen: the address loads as a whole document',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: the reading room, and Ada, whose private notes are kept in memory
      await startServerWithSchema(READING_ROOM_APP)
      await createAuthenticatedAdmin(ROOM_ADMIN)
      await expectPageShownFromMemory(page, 'Private notes', '/private', VAULT_CODE)

      // WHEN: every partial request for the notes fails as offline, and she goes forward
      await page.route('**/private', (route) =>
        isPartialRequest(route.request()) ? route.abort('internetdisconnected') : route.continue()
      )
      await page.goForward()

      // THEN: the page shown from memory is not left as it is: the address loads
      // as a whole document (the browser's own answer takes over)
      await expectLoadedInFull(page)
      await expect(page).toHaveURL(/\/private$/)
      await expect(mainRegion(page)).not.toHaveAttribute('data-revisit', 'kept')
      await page.unroute('**/private')
    }
  )

  test(
    'APP-PAGES-SPA-NAV-051: after a sign-out made in another tab, this tab’s next navigation loads in full and never shows a page it kept',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, context, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: the reading room, and Ada, whose private notes are kept in the first tab
      await startServerWithSchema(READING_ROOM_APP)
      await createAuthenticatedAdmin(ROOM_ADMIN)
      await expectPageShownFromMemory(page, 'Private notes', '/private', VAULT_CODE)

      // WHEN: in a second tab she opens the front office and signs out with its
      // « Log Out »
      const second = await context.newPage()
      await second.goto(new URL('/front-office', page.url()).href)
      const signedOut = authAnswer(second, '/api/auth/sign-out')
      await second.getByRole('button', { name: 'Log Out', exact: true }).click()
      expect((await signedOut).status()).toBe(200)

      // AND: goes forward in the first tab
      await page.bringToFront()
      const vaultShown = await watchForText(page, VAULT_CODE)
      const privatePartials = countPartialsTo(page, '/private')
      await page.goForward()

      // THEN: she lands where a visitor lands, by a whole-document load with no
      // partial asked for, and the notes were never on screen
      await expect(page).toHaveURL(/\/login\?redirect=%2Fprivate$/)
      await expect(page.getByRole('heading', { name: 'Sign in' })).toBeVisible()
      expect(vaultShown(), 'the private notes were shown after the sign-out').toBe(false)
      expect(privatePartials(), 'a partial was asked for after the sign-out').toBe(0)
      await second.close()
    }
  )
})
