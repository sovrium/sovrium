/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, expect, eachDialect } from '@/specs/fixtures'
import { captureCliCommand } from '@/specs/fixtures/cli'
import { commitFilterRow, pickFilterField } from '@/specs/helpers/filter-bar-rows'
import type { Page } from '@playwright/test'

/**
 * E2E specs for the CROSS-COMPONENT shared filter / period binding.
 *
 * E2E specs for the CROSS-COMPONENT shared filter / period binding.
 *
 * A page binds one-or-more data components to a CHANNEL its controls publish
 * on, with `bindTo` plus the `sharedFilter` companion. When a publisher's value
 * changes, each subscriber RE-READS, merging the published params into its own
 * request — the DYNAMIC counterpart to a system source's static `query`:
 *
 *   - type: search-input          # a shared filter publisher
 *     publishes: { bindTo: status-filter, param: status }
 *   - type: table             # a subscriber that merges the shared value
 *     dataSource:
 *       table: tasks
 *       bindTo: status-filter      # the channel
 *       sharedFilter: { params: [status] }   # merge the value under ?status=
 *
 * Contract this spec locks:
 * Contract these specs hold:
 *  2. A system `dataSource` (`{ system: { endpoint, bindTo, sharedFilter } }`)
 *     validates + boots (the dynamic counterpart to the static `query`).
 *  3. Changing the bound publisher's value re-reads the subscriber, merging the
 *     value into its request as the named param (`params: [status]` → `?status=`).
 *  4. ONE publisher drives MANY sibling subscribers (a DB-table + a system source
 *     both re-read on the shared change).
 *  5. `sharedFilter.params` selects a SUBSET of the shared bag; a no-params
 *     subscriber merges the full bag verbatim.
 *  6. A search box publishing `q` narrows a subscribed list through the records
 *     API's `?q=`, and contributes no other param.
 *
 * The schema-level accept/reject — `bindTo` + `sharedFilter` on the DB-table and system
 * rows-envelope sources — is covered by the co-located unit tests; these specs hold the END-TO-END
 * binding behavior.
 *
 * The read side (server-normalized envelopes + records query params) is dialect-agnostic; the only
 * dialect-sensitive setup feeds rows via the dialect-agnostic record API, guarding on `body.id`
 * (ADR-016 id coercion).
 */

const ADMIN = {
  email: 'admin@example.com',
  password: 'AdminPass123!',
  name: 'Shared Filter Admin',
}

// A page whose DB-table subscriber merges a sibling `search-input`'s value, published on
// the `status-filter` channel as `status`, into its records request under `?status=`.
const dbSubscriberApp = {
  name: 'shared-filter-db-subscriber-app',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  tables: [
    {
      name: 'tasks',
      fields: [
        { name: 'title', type: 'single-line-text' },
        { name: 'status', type: 'single-line-text' },
      ],
    },
  ],
  pages: [
    {
      id: 'board',
      name: 'board',
      path: '/board',
      meta: { lang: 'en-US', title: 'Board', description: 'Task board' },
      components: [
        {
          type: 'search-input',
          publishes: { bindTo: 'status-filter', param: 'status' },
          props: { id: 'status-filter', placeholder: 'Filter by status…' },
        },
        {
          type: 'table',
          // The DB-table subscriber: re-read + merge the publisher value as ?status=.
          dataSource: {
            table: 'tasks',
            bindTo: 'status-filter',
            sharedFilter: { params: ['status'] },
          },
          props: { id: 'tasks-grid' },
          columns: [
            { field: 'title', label: 'Title' },
            { field: 'status', label: 'Status' },
          ],
        },
      ],
    },
  ],
} as const

// A page whose SYSTEM-source subscriber merges the publisher value into its
// /api/admin/automations/runs request — the dynamic counterpart to static query.
const systemSubscriberApp = {
  name: 'shared-filter-system-subscriber-app',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  tables: [
    {
      name: 'articles',
      fields: [
        { name: 'views', type: 'number' },
        { name: 'noted', type: 'single-line-text' },
      ],
    },
  ],
  automations: [
    {
      name: 'bump-views-on-update',
      trigger: {
        type: 'record',
        table: 'articles',
        events: ['update'],
        watchFields: ['views'],
      },
      actions: [
        {
          name: 'noteUpdate',
          type: 'record',
          operator: 'update',
          props: {
            table: 'articles',
            data: { noted: 'yes' },
            filter: { conditions: [{ field: 'views', operator: 'greaterThanOrEqual', value: 0 }] },
          },
        },
      ],
    },
  ],
  pages: [
    {
      id: 'runs',
      name: 'runs',
      path: '/runs',
      meta: { lang: 'fr-FR', title: 'Exécutions', description: 'Run history' },
      components: [
        {
          type: 'search-input',
          publishes: { bindTo: 'status-filter', param: 'status' },
          props: { id: 'status-filter', placeholder: 'Filtrer par état…' },
        },
        {
          type: 'table',
          dataSource: {
            system: {
              endpoint: '/api/admin/automations/runs',
              rowsKey: 'items',
              bindTo: 'status-filter',
              sharedFilter: { params: ['status'] },
            },
          },
          props: { id: 'runs-grid' },
          columns: [
            { field: 'automationName', label: 'Automatisation' },
            { field: 'status', label: 'État' },
          ],
          emptyMessage: 'Aucune exécution',
        },
      ],
    },
  ],
} as const

// ONE publisher driving TWO subscribers — a DB-table AND a system source — that
// both re-read when the shared filter changes (fan-out).
const fanoutApp = {
  name: 'shared-filter-fanout-app',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  tables: [
    {
      name: 'tasks',
      fields: [
        { name: 'title', type: 'single-line-text' },
        { name: 'status', type: 'single-line-text' },
      ],
    },
  ],
  pages: [
    {
      id: 'ops',
      name: 'ops',
      path: '/ops',
      meta: { lang: 'en-US', title: 'Ops', description: 'Shared filter fan-out' },
      components: [
        {
          type: 'search-input',
          publishes: { bindTo: 'status-filter', param: 'status' },
          props: { id: 'status-filter', placeholder: 'Filter by status…' },
        },
        {
          type: 'table',
          dataSource: {
            table: 'tasks',
            bindTo: 'status-filter',
            sharedFilter: { params: ['status'] },
          },
          props: { id: 'tasks-grid' },
          columns: [{ field: 'title', label: 'Title' }],
        },
        {
          type: 'table',
          dataSource: {
            system: {
              endpoint: '/api/admin/automations/runs',
              rowsKey: 'items',
              bindTo: 'status-filter',
              sharedFilter: { params: ['status'] },
            },
          },
          props: { id: 'runs-grid' },
          columns: [{ field: 'automationName', label: 'Automatisation' }],
        },
      ],
    },
  ],
} as const

// TWO publishers on one channel — the start and the end of a period — and TWO
// subscribers: one names the keys it merges ([from, to]), the other merges the
// full bag verbatim (no params).
const subsetApp = {
  name: 'shared-filter-subset-app',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  // NOTE: `from` / `to` here are the shared-bag PARAM keys (the `?from=&to=`
  // request params the subset subscriber merges), NOT table fields — `from`/`to`
  // are reserved SQL keywords and cannot be column names. The table only needs a
  // renderable column (`name`); the period params live in `sharedFilter.params`.
  tables: [
    {
      name: 'events',
      fields: [{ name: 'name', type: 'single-line-text' }],
    },
  ],
  pages: [
    {
      id: 'audience',
      name: 'audience',
      path: '/audience',
      meta: { lang: 'en-US', title: 'Audience', description: 'Period subset binding' },
      components: [
        {
          type: 'search-input',
          publishes: { bindTo: 'period', param: 'from' },
          props: { id: 'period-from', placeholder: 'From…' },
        },
        {
          type: 'search-input',
          publishes: { bindTo: 'period', param: 'to' },
          props: { id: 'period-to', placeholder: 'To…' },
        },

        {
          type: 'table',
          // Subset subscriber — consumes only [from, to] of the shared bag.
          dataSource: {
            table: 'events',
            bindTo: 'period',
            sharedFilter: { params: ['from', 'to'] },
          },
          props: { id: 'events-grid' },
          columns: [{ field: 'name', label: 'Name' }],
        },
        {
          type: 'table',
          // Verbatim subscriber — no `params`, merges the full published bag.
          dataSource: {
            table: 'events',
            bindTo: 'period',
            sharedFilter: {},
          },
          props: { id: 'events-grid-full' },
          columns: [{ field: 'name', label: 'Name' }],
        },
      ],
    },
  ],
} as const

// A search box publishing the reader's query as `q` on the `posts` channel, and a
// grid subscribed to it: the query reaches the records API's full-text `?q=`,
// and never any other param — the search box's one contribution.
const searchBoxApp = {
  name: 'shared-filter-search-box-app',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  tables: [
    {
      name: 'posts',
      fields: [
        { name: 'title', type: 'single-line-text' },
        { name: 'body', type: 'rich-text' },
      ],
    },
  ],
  pages: [
    {
      id: 'search',
      name: 'search',
      path: '/search',
      meta: { lang: 'en-US', title: 'Search', description: 'A search box over a list' },
      components: [
        {
          type: 'search-input',
          publishes: { bindTo: 'posts', param: 'q' },
          props: { id: 'search-bar', placeholder: 'Search posts…' },
        },
        {
          type: 'table',
          dataSource: { table: 'posts', bindTo: 'posts', sharedFilter: {} },
          props: { id: 'search-results' },
          columns: [{ field: 'title', label: 'Title' }],
        },
      ],
    },
  ],
} as const

// A single SUPERSET app for the @regression workflow: it carries EVERY table + the automation +
// EVERY page the per-scenario apps above use, so the regression boots ONCE and NAVIGATES between
// scenarios (each `goto` is a fresh page, so the repeated `#status-filter` / grid ids never
// collide). Booting one fixed schema avoids the destructive cross-schema migration a per-step
// re-boot would trigger on a reused test DB.
const regressionApp = {
  name: 'shared-filter-regression-app',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  tables: [
    {
      name: 'tasks',
      fields: [
        { name: 'title', type: 'single-line-text' },
        { name: 'status', type: 'single-line-text' },
      ],
    },
    {
      name: 'articles',
      fields: [
        { name: 'views', type: 'number' },
        { name: 'noted', type: 'single-line-text' },
      ],
    },
    { name: 'events', fields: [{ name: 'name', type: 'single-line-text' }] },
    {
      name: 'posts',
      fields: [
        { name: 'title', type: 'single-line-text' },
        { name: 'body', type: 'rich-text' },
      ],
    },
  ],
  automations: systemSubscriberApp.automations,
  pages: [
    dbSubscriberApp.pages[0],
    systemSubscriberApp.pages[0],
    subsetApp.pages[0],
    fanoutApp.pages[0],
    searchBoxApp.pages[0],
  ],
} as const

// ============================================================================
// Composed data controls (DEC-610): conditions on the channel, selections as
// publishers, the address mirror, load-time warnings and the accessible wiring.
//
// These read NARROWED ROWS, not request URLs: a condition publisher's claim is
// that the grid shows fewer records, and only the rows prove a subscriber
// applied it. The seeded deals are chosen so each condition, and their
// conjunction, keeps a DIFFERENT set:
//
//   stage = lead               → Globex pilot, Initech audit
//   owner = Ines               → Acme renewal, Initech audit
//   stage = lead AND owner = Ines → Initech audit
// ============================================================================

const DEALS_TABLE = {
  id: 1,
  name: 'deals',
  fields: [
    { id: 1, name: 'title', type: 'single-line-text' },
    {
      id: 2,
      name: 'stage',
      type: 'single-select',
      options: [{ value: 'lead' }, { value: 'won' }, { value: 'lost' }],
    },
    { id: 3, name: 'owner', type: 'single-line-text' },
  ],
  permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
} as const

const DEAL_ROWS = [
  "INSERT INTO deals (id, title, stage, owner) VALUES (100, 'Acme renewal', 'won', 'Ines')",
  "INSERT INTO deals (id, title, stage, owner) VALUES (101, 'Globex pilot', 'lead', 'Marc')",
  "INSERT INTO deals (id, title, stage, owner) VALUES (102, 'Initech audit', 'lead', 'Ines')",
  "INSERT INTO deals (id, title, stage, owner) VALUES (103, 'Umbrella expansion', 'lost', 'Marc')",
]

const ALL_DEALS = ['Acme renewal', 'Globex pilot', 'Initech audit', 'Umbrella expansion']

/** A select contributing one CONDITION — not a param — to the `deals` channel. */
const conditionSelect = (
  label: string,
  field: string,
  options: readonly string[],
  extra: Record<string, unknown> = {}
) => ({
  type: 'select',
  props: { id: `${field}-filter`, label },
  emptyOption: { label: `Any ${field}` },
  options: options.map((value) => ({ value, label: value })),
  publishes: { bindTo: 'deals', field, operator: 'eq', ...extra },
})

/** The deals grid every composed-controls criterion reads. */
const DEALS_GRID = {
  type: 'table',
  props: { id: 'deals-grid', 'data-testid': 'deals-grid' },
  dataSource: { table: 'deals', bindTo: 'deals', sharedFilter: {} },
  columns: [
    { field: 'title', label: 'Title' },
    { field: 'stage', label: 'Stage' },
    { field: 'owner', label: 'Owner' },
  ],
}

const dealsApp = (controls: readonly unknown[], extraComponents: readonly unknown[] = []) =>
  ({
    name: 'composed-controls-app',
    tables: [DEALS_TABLE],
    pages: [
      {
        name: 'pipeline',
        path: '/pipeline',
        meta: { lang: 'en-US', title: 'Pipeline', description: 'Deals narrowed from the page' },
        components: [...controls, DEALS_GRID, ...extraComponents],
      },
    ],
  }) as const

/**
 * The stage select beside a grid placed through a component template that takes
 * its whole binding as a `kind: json` input, listening on `channel` (`-029`).
 */
const placedGridApp = (channel: string) => {
  const { dataSource: _written, props: _named, ...grid } = DEALS_GRID
  const app = dealsApp([conditionSelect('Stage', 'stage', ['lead', 'won', 'lost'])])
  const [page] = app.pages
  return {
    ...app,
    components: [
      {
        ...grid,
        name: 'deals-list',
        render: 'transparent',
        inputs: { rows: { kind: 'json', required: true } },
        dataSource: '$rows',
      },
    ],
    pages: [
      {
        ...page,
        components: [
          page.components[0],
          {
            component: 'deals-list',
            vars: { rows: { table: 'deals', bindTo: channel, sharedFilter: {} } },
          },
        ],
      },
    ],
  }
}

/**
 * Record titles visible in a grid, in DOM order — the header row (no `td`) and
 * a trailing add-row (`data-add-row`) are not records.
 */
const titlesIn = (page: Page, testId: string) =>
  page
    .getByTestId(testId)
    .getByRole('row')
    .evaluateAll((rows) =>
      rows
        .filter((row) => !row.hasAttribute('data-add-row') && row.querySelector('td') !== null)
        .map((row) => row.querySelector('td')?.textContent?.trim() ?? '')
    )

/** Pick an option of a config `select` island (a combobox, not a native `<select>`). */
const pickOption = async (page: Page, name: string, option: string): Promise<void> => {
  await page.getByRole('combobox', { name }).click()
  await page.getByRole('option', { name: option, exact: true }).click()
}

/** A bounded poll, so a failing criterion fails in seconds rather than at the test timeout. */
const NARROW_WINDOW = { timeout: 8000 }

/**
 * Projects and their tasks: the master–detail pair every selection publisher
 * drives. The tasks grid listens on `project`, where a selection publishes the
 * project's id as `project_id eq <id>` (or `in` for several).
 */
const PROJECTS_TABLE = {
  id: 2,
  name: 'projects',
  fields: [
    { id: 1, name: 'name', type: 'single-line-text' },
    {
      id: 2,
      name: 'phase',
      type: 'single-select',
      options: [{ value: 'planned' }, { value: 'active' }],
    },
    { id: 3, name: 'starts', type: 'date' },
    { id: 4, name: 'site', type: 'geolocation' },
  ],
  permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
} as const

const TASKS_TABLE = {
  id: 3,
  name: 'tasks',
  fields: [
    { id: 1, name: 'title', type: 'single-line-text' },
    { id: 2, name: 'project_id', type: 'integer' },
  ],
  permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
} as const

/** Two projects in the current month, so a month calendar draws both. */
const projectRows = (): string[] => {
  const month = new Date().toISOString().slice(0, 7)
  return [
    `INSERT INTO projects (id, name, phase, starts, site) VALUES (100, 'Website relaunch', 'active', '${month}-10', POINT(45.764, 4.8357))`,
    `INSERT INTO projects (id, name, phase, starts, site) VALUES (101, 'Warehouse move', 'planned', '${month}-20', POINT(47.2184, -1.5536))`,
    "INSERT INTO tasks (id, title, project_id) VALUES (200, 'Write the copy', 100)",
    "INSERT INTO tasks (id, title, project_id) VALUES (201, 'Brief the designer', 100)",
    "INSERT INTO tasks (id, title, project_id) VALUES (202, 'Book the movers', 101)",
  ]
}

const ALL_TASKS = ['Write the copy', 'Brief the designer', 'Book the movers']

/** The tasks grid, subscribed to the `project` channel. */
const TASKS_GRID = {
  type: 'table',
  props: { id: 'tasks-grid', 'data-testid': 'tasks-grid' },
  dataSource: { table: 'tasks', bindTo: 'project', sharedFilter: {} },
  columns: [{ field: 'title', label: 'Task' }],
}

/** What every selection publisher declares: the selected project's id narrows the tasks. */
const PROJECT_PUBLISHES = { bindTo: 'project', field: 'project_id', operator: 'eq' } as const

const projectsApp = (master: Record<string, unknown>) =>
  ({
    name: 'master-detail-app',
    tables: [PROJECTS_TABLE, TASKS_TABLE],
    pages: [
      {
        name: 'projects',
        path: '/projects',
        meta: { lang: 'en-GB', title: 'Projects', description: 'Projects and their tasks' },
        components: [
          { ...master, props: { ...(master['props'] as object), 'data-testid': 'master' } },
          TASKS_GRID,
        ],
      },
    ],
  }) as const

/**
 * The selection-publisher criterion, shared by every data component that
 * publishes what a reader selects: before any selection the tasks grid shows
 * all three tasks; selecting "Website relaunch" through `select` leaves its two.
 */
const expectSelectionNarrowsTasks = async (
  page: Page,
  select: () => Promise<void>
): Promise<void> => {
  await expect.poll(() => titlesIn(page, 'tasks-grid'), NARROW_WINDOW).toEqual(ALL_TASKS)
  await select()
  await expect
    .poll(() => titlesIn(page, 'tasks-grid'), NARROW_WINDOW)
    .toEqual(['Write the copy', 'Brief the designer'])
}

/**
 * A greengrocer's produce: four varieties, their season, and the supplier who
 * grows each. With sign-in, the supplier is a field only admins read
 * (SHARED-FILTER-026), so its words must never narrow a member's list.
 */
const produceTable = (withAuth: boolean) =>
  ({
    id: 1,
    name: 'produce',
    fields: [
      { id: 1, name: 'name', type: 'single-line-text' },
      {
        id: 2,
        name: 'season',
        type: 'single-select',
        options: [{ value: 'summer' }, { value: 'autumn' }],
      },
      { id: 3, name: 'supplier', type: 'single-line-text' },
    ],
    permissions: withAuth
      ? ({ read: 'authenticated', fields: [{ field: 'supplier', read: ['admin'] }] } as const)
      : ({ read: 'all' } as const),
  }) as const

const PRODUCE_ROWS = [
  "INSERT INTO produce (id, name, season, supplier) VALUES (100, 'Bramley apple', 'autumn', 'Hollowbrook Orchards')",
  "INSERT INTO produce (id, name, season, supplier) VALUES (101, 'Conference pear', 'autumn', 'Fenwick Farm')",
  "INSERT INTO produce (id, name, season, supplier) VALUES (102, 'Gala apple', 'summer', 'Fenwick Farm')",
  "INSERT INTO produce (id, name, season, supplier) VALUES (103, 'Williams pear', 'autumn', 'Fenwick Farm')",
]

const ALL_PRODUCE = ['Bramley apple', 'Conference pear', 'Gala apple', 'Williams pear']

/** A search box publishing the reader's term as `q` on `find`, mirrored in the address. */
const PRODUCE_SEARCH = {
  type: 'search-input',
  props: { id: 'produce-search', 'aria-label': 'Search produce' },
  publishes: { bindTo: 'find', param: 'q', url: true },
} as const

/** A season select contributing `season eq <value>` to the same channel. */
const PRODUCE_SEASON = {
  type: 'select',
  props: { id: 'season-filter', label: 'Season' },
  emptyOption: { label: 'Any season' },
  options: [
    { value: 'summer', label: 'summer' },
    { value: 'autumn', label: 'autumn' },
  ],
  publishes: { bindTo: 'find', field: 'season', operator: 'eq', url: true },
} as const

/** The catalogue: a list the server draws from its `children` row template, on `find`. */
const PRODUCE_LIST = {
  type: 'list',
  props: { 'data-testid': 'produce-rows' },
  dataSource: {
    table: 'produce',
    bindTo: 'find',
    sharedFilter: {},
    sort: [{ field: 'name', direction: 'asc' }],
  },
  listDisplay: { emptyMessage: 'No variety matches' },
  children: [{ type: 'text', element: 'span', content: '$record.name' }],
} as const

const produceApp = (controls: readonly unknown[], options: { readonly withAuth?: boolean } = {}) =>
  ({
    name: 'greengrocer',
    ...(options.withAuth === true
      ? { auth: { strategies: [{ type: 'emailAndPassword' as const }] } }
      : {}),
    tables: [produceTable(options.withAuth === true)],
    pages: [
      {
        name: 'produce',
        path: '/produce',
        meta: { lang: 'en-GB', title: 'Produce', description: 'What the shop sells' },
        components: [...controls, PRODUCE_LIST],
      },
    ],
  }) as const

/** The varieties the catalogue draws, in order. */
const produceRowsOf = async (page: Page): Promise<readonly string[]> =>
  (await page.getByTestId('produce-rows').getByRole('listitem').allInnerTexts()).map((text) =>
    text.trim()
  )

test.describe('US-PAGES-DATA-COMPONENTS-DATA-BINDING-008: cross-component shared filter / period binding', () => {
  test(
    'APP-PAGES-DATA-SHARED-FILTER-001: a DB-table dataSource with bindTo + sharedFilter validates and boots',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: a page whose table subscribes to the channel a sibling `search-input`
      // publishes on (bindTo + sharedFilter) over a DB table
      await startServerWithSchema(dbSubscriberApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: the page renders (boot already succeeded — startServerWithSchema
      // resolved, meaning AppSchema accepted the shared-filter binding)
      await page.goto('/board')

      // THEN: the grid renders and the filter publisher is present — the binding
      // neither blocks boot nor surfaces a validation error
      await expect(page.getByRole('table')).toBeVisible()
      await expect(page.locator('#status-filter input')).toBeVisible()
    }
  )

  test(
    'APP-PAGES-DATA-SHARED-FILTER-002: a system dataSource ({ system: { endpoint, bindTo, sharedFilter } }) validates and boots',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: a page whose system-source table carries the shared-filter
      // binding (the dynamic counterpart to the static query)
      await startServerWithSchema(systemSubscriberApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: the runs page renders
      await page.goto('/runs')

      // THEN: the system-source grid mounts with the filter publisher present
      await expect(page.getByRole('table')).toBeVisible()
      await expect(page.locator('#status-filter input')).toBeVisible()
    }
  )

  test(
    'APP-PAGES-DATA-SHARED-FILTER-003: changing the bound publisher re-reads the subscriber, merging the value as the named param',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: a DB-table grid bound to the status-filter `search-input` as ?status=
      await startServerWithSchema(dbSubscriberApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await page.goto('/board')

      // WHEN: the operator types a status into the bound publisher, the grid
      // re-reads and merges that value into its records request as ?status=
      const filteredRequest = page.waitForRequest((req) => {
        const url = req.url()
        return /\/api\/tables\/tasks\/records/.test(url) && url.includes('status=blocked')
      })
      await page.locator('#status-filter input').fill('blocked')

      // THEN: the subscriber's request carries the shared param — the publisher's
      // value flowed into the named request param (not just client-side search)
      const filteredReread = await filteredRequest
      expect(filteredReread.url()).toContain('status=blocked')
    }
  )

  test(
    'APP-PAGES-DATA-SHARED-FILTER-004: one publisher drives many sibling subscribers (a DB-table + a system source both re-read)',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: one `search-input` publishing on a channel that BOTH a DB-table grid and a system grid subscribe to
      await startServerWithSchema(fanoutApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await page.goto('/ops')

      // WHEN: the shared filter changes, BOTH subscribers re-read with ?status=
      const dbRequest = page.waitForRequest(
        (req) =>
          /\/api\/tables\/tasks\/records/.test(req.url()) && req.url().includes('status=archived')
      )
      const systemRequest = page.waitForRequest(
        (req) =>
          req.url().includes('/api/admin/automations/runs') && req.url().includes('status=archived')
      )
      await page.locator('#status-filter input').fill('archived')

      // THEN: a single publisher fans the shared value out to every subscriber
      const [dbReread, systemReread] = await Promise.all([dbRequest, systemRequest])
      expect(dbReread.url()).toContain('status=archived')
      expect(systemReread.url()).toContain('status=archived')
    }
  )

  test(
    'APP-PAGES-DATA-SHARED-FILTER-005: sharedFilter.params selects a subset of the shared bag; a no-params subscriber merges the full bag',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: two publishers on the `period` channel (its start and its end) and
      // two subscribers — one consumes only [from, to] of the shared bag, the
      // other (no params) merges the full bag verbatim
      await startServerWithSchema(subsetApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await page.goto('/audience')

      // WHEN: the reader fills both ends of the period. The subset subscriber's
      // re-read after the second is the ONLY events-records request that can
      // carry BOTH keys (the initial unfiltered fetch has neither), so the
      // predicate is unambiguous. waitForRequest absorbs lazy-island hydration latency —
      // the subscriber hook's mount-time catch-up guarantees the re-read fires
      // even when the fill lands before hydration, so no fixed sleep is needed.
      const subsetRequest = page.waitForRequest(
        (req) =>
          req.method() === 'GET' &&
          /\/api\/tables\/events\/records/.test(req.url()) &&
          req.url().includes('from=') &&
          req.url().includes('to=')
      )
      await page.locator('#period-from input').fill('2026-06-01')
      await page.locator('#period-to input').fill('2026-06-30')

      // THEN: the subset subscriber merged its declared [from, to] keys, each
      // under the param its publisher named
      const subsetReread = await subsetRequest
      expect(subsetReread.url()).toContain('from=2026-06-01')
      expect(subsetReread.url()).toContain('to=2026-06-30')
    }
  )

  test(
    'APP-PAGES-DATA-SHARED-FILTER-006: a search box publishing `q` narrows a subscribed grid through the records API full-text query, and contributes no other param',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: a search box publishing `q` on the `posts` channel, and a grid of
      // posts subscribed to it
      await startServerWithSchema(searchBoxApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await page.goto('/search')

      // Record any records request that would carry a param the box never named.
      const strayParams: string[] = []
      page.on('request', (req) => {
        if (/\/api\/tables\/posts\/records/.test(req.url()) && /[?&]status=/.test(req.url())) {
          strayParams.push(req.url())
        }
      })

      // WHEN: the reader types into the box
      const searchRequest = page.waitForRequest(
        (req) => /\/api\/tables\/posts\/records/.test(req.url()) && req.url().includes('q=welcome')
      )
      await page.locator('#search-bar input').fill('welcome')

      // THEN: the grid re-reads with the query as `?q=`, and nothing else the
      // box did not publish rides along
      const reread = await searchRequest
      expect(reread.url()).toContain('q=welcome')
      expect(strayParams).toEqual([])
    }
  )

  // ==========================================================================
  // Composed data controls (DEC-610)
  // ==========================================================================

  test(
    'APP-PAGES-DATA-SHARED-FILTER-007: a select publishing a condition narrows a table-bound grid on its channel to the records the condition keeps',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a stage select publishing `stage eq <value>` on the `deals`
      // channel, and a grid over the deals table listening on it
      await startServerWithSchema(
        dealsApp([conditionSelect('Stage', 'stage', ['lead', 'won', 'lost'])])
      )
      await executeQuery(DEAL_ROWS)
      await page.goto('/pipeline')
      await expect.poll(() => titlesIn(page, 'deals-grid'), NARROW_WINDOW).toEqual(ALL_DEALS)

      // WHEN: the reader picks the lead stage
      await pickOption(page, 'Stage', 'lead')

      // THEN: the grid keeps the two leads. A param publisher would send
      // `?stage=lead`, which the records API ignores — only a CONDITION merged
      // into the grid's `filter` narrows a table-bound grid
      await expect
        .poll(() => titlesIn(page, 'deals-grid'), NARROW_WINDOW)
        .toEqual(['Globex pilot', 'Initech audit'])
    }
  )

  test(
    'APP-PAGES-DATA-SHARED-FILTER-008: two conditions on one channel narrow together, and clearing one withdraws only its own',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a stage select and an owner select, both publishing a condition
      // on the `deals` channel
      await startServerWithSchema(
        dealsApp([
          conditionSelect('Stage', 'stage', ['lead', 'won', 'lost']),
          conditionSelect('Owner', 'owner', ['Ines', 'Marc']),
        ])
      )
      await executeQuery(DEAL_ROWS)
      await page.goto('/pipeline')

      // WHEN: the reader picks the lead stage, then Ines as owner
      await pickOption(page, 'Stage', 'lead')
      await pickOption(page, 'Owner', 'Ines')

      // THEN: only the deal that is BOTH a lead AND Ines's remains — a second
      // condition that replaced the first would leave Acme instead
      await expect
        .poll(() => titlesIn(page, 'deals-grid'), NARROW_WINDOW)
        .toEqual(['Initech audit'])

      // WHEN: the reader clears the stage
      await pickOption(page, 'Stage', 'Any stage')

      // THEN: the owner condition still holds on its own
      await expect
        .poll(() => titlesIn(page, 'deals-grid'), NARROW_WINDOW)
        .toEqual(['Acme renewal', 'Initech audit'])
    }
  )

  test(
    'APP-PAGES-DATA-SHARED-FILTER-009: a condition publisher and a filter bar on one channel combine with AND',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a filter bar opening on `owner eq Ines` and a stage select, both
      // on the `deals` channel
      await startServerWithSchema(
        dealsApp([
          {
            type: 'filter-bar',
            props: { 'data-testid': 'bar' },
            publishes: { bindTo: 'deals' },
            fields: [{ name: 'owner', label: 'Owner', kind: 'text' }],
            conditions: [{ field: 'owner', operator: 'eq', value: 'Ines' }],
          },
          conditionSelect('Stage', 'stage', ['lead', 'won', 'lost']),
        ])
      )
      await executeQuery(DEAL_ROWS)
      await page.goto('/pipeline')
      await expect
        .poll(() => titlesIn(page, 'deals-grid'), NARROW_WINDOW)
        .toEqual(['Acme renewal', 'Initech audit'])

      // WHEN: the reader also picks the lead stage
      await pickOption(page, 'Stage', 'lead')

      // THEN: the bar's condition and the select's condition both hold. A
      // select that wrote `filter` whole would erase the bar's chip and show
      // both leads
      await expect
        .poll(() => titlesIn(page, 'deals-grid'), NARROW_WINDOW)
        .toEqual(['Initech audit'])
      await expect(page.getByTestId('bar').locator('[data-filter-chip]')).toHaveCount(1)
    }
  )

  test(
    'APP-PAGES-DATA-SHARED-FILTER-010: a grid publishes the row a reader selects, and a second grid narrows to that record’s tasks until the row is selected again',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a projects grid publishing the selected project, and the tasks
      // grid listening on the same channel
      await startServerWithSchema(
        projectsApp({
          type: 'table',
          dataSource: { table: 'projects' },
          columns: [{ field: 'name', label: 'Project' }],
          publishes: PROJECT_PUBLISHES,
        })
      )
      await executeQuery(projectRows())
      await page.goto('/projects')

      // WHEN: the reader clicks the Website relaunch row
      // THEN: the tasks grid keeps that project's two tasks
      await expectSelectionNarrowsTasks(page, () =>
        page.getByTestId('master').getByRole('cell', { name: 'Website relaunch' }).click()
      )
      await expect(
        page.getByTestId('master').getByRole('row', { name: /Website relaunch/ })
      ).toHaveAttribute('aria-selected', 'true')

      // WHEN: the reader clicks the same row again
      await page.getByTestId('master').getByRole('cell', { name: 'Website relaunch' }).click()

      // THEN: the selection is cleared and every task is back
      await expect.poll(() => titlesIn(page, 'tasks-grid'), NARROW_WINDOW).toEqual(ALL_TASKS)
    }
  )

  test(
    'APP-PAGES-DATA-SHARED-FILTER-011: a grid selecting several rows publishes every selected id, which an `in` condition reads as any of them',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a multi-select projects grid publishing its selection as `in`
      await startServerWithSchema(
        projectsApp({
          type: 'table',
          dataSource: { table: 'projects' },
          columns: [{ field: 'name', label: 'Project' }],
          selection: { mode: 'multiple' },
          publishes: { ...PROJECT_PUBLISHES, operator: 'in' },
        })
      )
      await executeQuery(projectRows())
      await page.goto('/projects')
      const master = page.getByTestId('master')

      // WHEN: the reader ticks the first project only
      await master.getByRole('checkbox', { name: 'Select row 1', exact: true }).check()

      // THEN: the tasks narrow to that project's two
      await expect
        .poll(() => titlesIn(page, 'tasks-grid'), NARROW_WINDOW)
        .toEqual(['Write the copy', 'Brief the designer'])

      // WHEN: the reader ticks the second project too
      await master.getByRole('checkbox', { name: 'Select row 2', exact: true }).check()

      // THEN: the tasks of either project are shown — the ids travel together,
      // not the last one ticked
      await expect.poll(() => titlesIn(page, 'tasks-grid'), NARROW_WINDOW).toEqual(ALL_TASKS)
    }
  )

  test(
    'APP-PAGES-DATA-SHARED-FILTER-012: a list publishes the item a reader selects',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a list of projects publishing the selected one
      await startServerWithSchema(
        projectsApp({
          type: 'list',
          dataSource: { table: 'projects' },
          listDisplay: { itemTemplate: { title: '$record.name' } },
          publishes: PROJECT_PUBLISHES,
        })
      )
      await executeQuery(projectRows())
      await page.goto('/projects')

      // WHEN: the reader clicks the Website relaunch item
      // THEN: the tasks grid keeps that project's tasks
      await expectSelectionNarrowsTasks(page, () =>
        page
          .getByTestId('master')
          .getByRole('listitem')
          .filter({ hasText: 'Website relaunch' })
          .click()
      )
    }
  )

  test(
    'APP-PAGES-DATA-SHARED-FILTER-013: a board publishes the card a reader selects',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a board of projects by phase, publishing the selected card
      await startServerWithSchema(
        projectsApp({
          type: 'kanban',
          dataSource: { table: 'projects' },
          kanbanGroupBy: { field: 'phase' },
          card: { children: [{ type: 'text', element: 'h3', content: '$record.name' }] },
          publishes: PROJECT_PUBLISHES,
        })
      )
      await executeQuery(projectRows())
      await page.goto('/projects')

      // WHEN: the reader clicks the Website relaunch card
      // THEN: the tasks grid keeps that project's tasks
      await expectSelectionNarrowsTasks(page, () =>
        page
          .getByTestId('master')
          .locator('[data-card]')
          .filter({ hasText: 'Website relaunch' })
          .click()
      )
    }
  )

  test(
    'APP-PAGES-DATA-SHARED-FILTER-014: a gallery publishes the card a reader selects',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a gallery of projects publishing the selected card
      await startServerWithSchema(
        projectsApp({
          type: 'gallery',
          dataSource: { table: 'projects' },
          galleryCard: { children: [{ type: 'text', element: 'h3', content: '$record.name' }] },
          publishes: PROJECT_PUBLISHES,
        })
      )
      await executeQuery(projectRows())
      await page.goto('/projects')

      // WHEN: the reader clicks the Website relaunch card
      // THEN: the tasks grid keeps that project's tasks
      await expectSelectionNarrowsTasks(page, () =>
        page.getByTestId('master').getByText('Website relaunch', { exact: true }).click()
      )
    }
  )

  test(
    'APP-PAGES-DATA-SHARED-FILTER-015: a calendar publishes the event a reader selects',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a month calendar of projects by start date, publishing the
      // selected event
      await startServerWithSchema(
        projectsApp({
          type: 'event-calendar',
          dataSource: { table: 'projects' },
          dateField: 'starts',
          labelField: 'name',
          defaultView: 'month',
          publishes: PROJECT_PUBLISHES,
        })
      )
      await executeQuery(projectRows())
      await page.goto('/projects')

      // WHEN: the reader clicks the Website relaunch event
      // THEN: the tasks grid keeps that project's tasks
      await expectSelectionNarrowsTasks(page, () =>
        page.getByTestId('master').getByText('Website relaunch', { exact: true }).click()
      )
    }
  )

  test(
    'APP-PAGES-DATA-SHARED-FILTER-016: a map publishes the pin a reader selects',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a map of project sites publishing the selected pin
      await startServerWithSchema(
        projectsApp({
          type: 'map',
          dataSource: { table: 'projects' },
          locationField: 'site',
          labelField: 'name',
          publishes: PROJECT_PUBLISHES,
        })
      )
      await executeQuery(projectRows())
      await page.goto('/projects')

      // WHEN: the reader selects the Website relaunch pin through the map's
      // accessible twin, the button the pin is reachable by
      // THEN: the tasks grid keeps that project's tasks
      await expectSelectionNarrowsTasks(page, () =>
        page.getByRole('button', { name: 'Website relaunch' }).click()
      )
    }
  )

  test(
    'APP-PAGES-DATA-SHARED-FILTER-017: a publisher with `url: true` mirrors its contribution in the address without leaving the page, and a reload opens with the same narrowing',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a stage select publishing a condition with the address mirror on
      await startServerWithSchema(
        dealsApp([
          conditionSelect('Stage', 'stage', ['lead', 'won', 'lost'], {
            url: true,
          }),
        ])
      )
      await executeQuery(DEAL_ROWS)
      await page.goto('/pipeline')
      // A document LOAD, not a URL change: the mirror rewrites the address with
      // `history.replaceState`, which Playwright reports as a same-document
      // `framenavigated` — the in-place write the criterion asks for.
      let navigations = 0
      page.on('domcontentloaded', () => {
        navigations += 1
      })

      // WHEN: the reader picks the lead stage
      await pickOption(page, 'Stage', 'lead')

      // THEN: the address carries `?deals.stage=lead`, written in place — the
      // page was not navigated, so the grid and the controls kept their state
      await expect(page).toHaveURL(/[?&]deals\.stage=lead(&|$)/)
      expect(navigations).toBe(0)

      // WHEN: the reader reloads the page
      await page.reload()

      // THEN: the select shows lead and the grid opens narrowed to the leads
      await expect(page.getByRole('combobox', { name: 'Stage' })).toContainText('lead')
      await expect
        .poll(() => titlesIn(page, 'deals-grid'), NARROW_WINDOW)
        .toEqual(['Globex pilot', 'Initech audit'])
    }
  )

  test(
    'APP-PAGES-DATA-SHARED-FILTER-018: without `url` a publisher leaves the address alone, and a reload opens unnarrowed',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: the same select without the address mirror
      await startServerWithSchema(
        dealsApp([conditionSelect('Stage', 'stage', ['lead', 'won', 'lost'])])
      )
      await executeQuery(DEAL_ROWS)
      await page.goto('/pipeline')

      // WHEN: the reader picks the lead stage, and the grid narrows (the
      // positive control: without it, an untouched address proves nothing)
      await pickOption(page, 'Stage', 'lead')
      await expect
        .poll(() => titlesIn(page, 'deals-grid'), NARROW_WINDOW)
        .toEqual(['Globex pilot', 'Initech audit'])

      // THEN: the address is the page's own, with no query string
      expect(new URL(page.url()).search).toBe('')

      // WHEN: the page is reloaded
      await page.reload()

      // THEN: nothing was remembered — every deal is back
      await expect.poll(() => titlesIn(page, 'deals-grid'), NARROW_WINDOW).toEqual(ALL_DEALS)
    }
  )

  test(
    'APP-PAGES-DATA-SHARED-FILTER-019: `sovrium validate` warns about a channel a data component listens to and no control publishes on, and about one a control publishes on and nothing listens to, and still validates',
    { tag: ['@spec', '@domain:pages'] },
    async () => {
      // GIVEN: a page whose grid listens on `orphan-subscription`, which no
      // control publishes on, and whose select publishes on `orphan-control`,
      // which no component listens to
      const dir = await mkdtemp(join(tmpdir(), 'sovrium-channels-'))
      const path = join(dir, 'app.yaml')
      const app = dealsApp([
        {
          ...conditionSelect('Stage', 'stage', ['lead']),
          publishes: { bindTo: 'orphan-control', field: 'stage', operator: 'eq' },
        },
      ])
      const page0 = app.pages[0]
      const orphaned = {
        ...app,
        pages: [
          {
            ...page0,
            components: [
              page0.components[0],
              {
                ...DEALS_GRID,
                dataSource: { table: 'deals', bindTo: 'orphan-subscription', sharedFilter: {} },
              },
            ],
          },
        ],
      }
      await writeFile(path, JSON.stringify(orphaned, null, 2), 'utf-8')

      try {
        // WHEN: the config is validated
        const { exitCode, stdout, stderr } = await captureCliCommand('validate', [path])

        // THEN: it is valid — a channel may be completed by a section not
        // written yet, so a one-sided channel is a warning, never a refusal
        expect(exitCode).toBe(0)
        expect(stdout).toContain('Valid configuration')

        // AND: each one-sided channel is named on its own warning line, saying
        // which side is missing
        const lines = stderr.split('\n')
        const subscription = lines.find((line) => line.includes('orphan-subscription'))
        const control = lines.find((line) => line.includes('orphan-control'))
        expect(subscription, stderr).toMatch(/^Warning:.*no control publishes/i)
        expect(control, stderr).toMatch(/^Warning:.*nothing listens/i)
      } finally {
        await rm(dir, { recursive: true, force: true })
      }
    }
  )

  test(
    'APP-PAGES-DATA-SHARED-FILTER-020: a publishing control names, in `aria-controls`, every data component on its channel, and no other',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a stage select on the `deals` channel, the deals grid listening
      // on it, and a second grid on no channel at all
      await startServerWithSchema(
        dealsApp(
          [conditionSelect('Stage', 'stage', ['lead', 'won', 'lost'])],
          [
            {
              type: 'table',
              props: { id: 'all-deals-grid' },
              dataSource: { table: 'deals' },
              columns: [{ field: 'title', label: 'Title' }],
            },
          ]
        )
      )
      await executeQuery(DEAL_ROWS)

      // WHEN: the page opens
      await page.goto('/pipeline')

      // THEN: the control the reader operates says what it narrows: exactly the
      // subscribed grid's id — derived by the engine, never authored
      const control = page.getByRole('combobox', { name: 'Stage' })
      await expect(control).toHaveAttribute('aria-controls', 'deals-grid')
      await expect(page.locator('#deals-grid')).toHaveCount(1)
    }
  )

  test(
    'APP-PAGES-DATA-SHARED-FILTER-021: a narrowed data component announces its new result count in a polite live region',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: the stage select and the deals grid on one channel
      await startServerWithSchema(
        dealsApp([conditionSelect('Stage', 'stage', ['lead', 'won', 'lost'])])
      )
      await executeQuery(DEAL_ROWS)
      await page.goto('/pipeline')
      await expect.poll(() => titlesIn(page, 'deals-grid'), NARROW_WINDOW).toEqual(ALL_DEALS)

      // WHEN: the reader narrows to the leads
      await pickOption(page, 'Stage', 'lead')

      // THEN: a polite status region inside the grid says how many records it
      // now shows, so a screen-reader user hears that the selection did
      // something without leaving the control
      const status = page.getByTestId('deals-grid').locator('[aria-live="polite"]')
      await expect(status).toContainText(/\b2\b.*(record|result)/i, NARROW_WINDOW)
    }
  )

  test(
    'APP-PAGES-DATA-SHARED-FILTER-022: `dataSource.targetId` and the `filter` page action are refused at load, each naming `publishes`',
    { tag: ['@spec', '@domain:pages'] },
    async () => {
      // GIVEN: a page whose grid declares `targetId` and whose button carries the `filter` action
      // that names it — a pair the engine does not act on
      const dir = await mkdtemp(join(tmpdir(), 'sovrium-target-id-'))
      const path = join(dir, 'app.yaml')
      const config = {
        name: 'target-id-app',
        tables: [DEALS_TABLE],
        pages: [
          {
            name: 'pipeline',
            path: '/pipeline',
            meta: { lang: 'en-US', title: 'Pipeline', description: 'Deals' },
            components: [
              {
                type: 'button',
                label: 'Only leads',
                action: { type: 'filter', targetDataSource: 'deals-list', field: 'stage' },
              },
              {
                type: 'table',
                dataSource: { table: 'deals', targetId: 'deals-list' },
                columns: [{ field: 'title', label: 'Title' }],
              },
            ],
          },
        ],
      }
      await writeFile(path, JSON.stringify(config, null, 2), 'utf-8')

      try {
        // WHEN: the config is validated
        const { exitCode, stdout, stderr } = await captureCliCommand('validate', [path])

        // THEN: it is refused
        expect(exitCode).not.toBe(0)
        expect(stdout).not.toContain('Valid configuration')

        // AND: each key is named where it was written, with `publishes` as
        // what to write instead
        expect(stderr).toContain('pages[0].components[0].action')
        expect(stderr).toContain('`action: { type: filter, targetDataSource }` has been removed')
        expect(stderr).toContain('pages[0].components[1].dataSource')
        expect(stderr).toContain('`dataSource.targetId` has been removed')
        expect(stderr.match(/`publishes: \{ bindTo: <channel>, field, operator \}`/g)).toHaveLength(
          2
        )
      } finally {
        await rm(dir, { recursive: true, force: true })
      }
    }
  )

  // ==========================================================================
  // A search box narrowing a list the SERVER draws from its row template (023 .. 028). A `list`
  // with a `children` row template has its rows drawn by the server, so the channel reaches it
  // through the page address (`?<channel>.<param>=`) and a page render, never through an island
  // read. A condition (`@eq:<field>`), a bar's `filter` and the `q` a search box publishes narrow
  // it the same way, to the rows the records API's `?q=` returns the same reader.
  // ==========================================================================

  test(
    'APP-PAGES-DATA-SHARED-FILTER-023: a search box publishing `q` narrows a list drawn from its row template to the rows the records API full-text query returns, as the reader types',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, request, startServerWithSchema, executeQuery }) => {
      // GIVEN: a produce catalogue whose list is drawn by the server from a row
      // template, listening on the `find` channel a search box publishes `q` on
      await startServerWithSchema(produceApp([PRODUCE_SEARCH]))
      await executeQuery(PRODUCE_ROWS)
      await page.goto('/produce')
      await expect.poll(() => produceRowsOf(page), NARROW_WINDOW).toEqual(ALL_PRODUCE)

      // WHEN: the reader types a word only one variety's name holds
      await page.locator('#produce-search input').fill('Bramley')

      // THEN: the list keeps exactly the rows the records API full-text query
      // returns for the same word, the one Bramley apple
      const api = await request.get('/api/tables/produce/records?q=Bramley')
      const { records } = (await api.json()) as {
        readonly records: readonly { readonly fields: { readonly name: string } }[]
      }
      expect(records.map((record) => record.fields.name)).toEqual(['Bramley apple'])
      await expect.poll(() => produceRowsOf(page), NARROW_WINDOW).toEqual(['Bramley apple'])

      // WHEN: she clears the box
      await page.locator('#produce-search input').fill('')

      // THEN: every row comes back
      await expect.poll(() => produceRowsOf(page), NARROW_WINDOW).toEqual(ALL_PRODUCE)
    }
  )

  test(
    'APP-PAGES-DATA-SHARED-FILTER-024: a page opened at an address carrying its channel search term draws its row-template list already narrowed to it',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: the produce catalogue, its search box mirroring itself in the
      // address (`url: true`)
      await startServerWithSchema(produceApp([PRODUCE_SEARCH]))
      await executeQuery(PRODUCE_ROWS)

      // WHEN: the page is fetched at `?find.q=pear`, with no script involved
      const served = await page.request.get('/produce?find.q=pear')
      const html = await served.text()

      // THEN: the server drew only the two pears
      expect(served.status()).toBe(200)
      expect(html).toContain('Conference pear')
      expect(html).toContain('Williams pear')
      expect(html).not.toContain('Bramley apple')
      expect(html).not.toContain('Gala apple')

      // WHEN: the reader opens the same address in the browser
      await page.goto('/produce?find.q=pear')

      // THEN: the list shows the two pears and the box holds the term
      await expect
        .poll(() => produceRowsOf(page), NARROW_WINDOW)
        .toEqual(['Conference pear', 'Williams pear'])
      await expect(page.locator('#produce-search input')).toHaveValue('pear')
    }
  )

  test(
    'APP-PAGES-DATA-SHARED-FILTER-025: a search term and a condition published on one channel narrow a row-template list together, to the rows both keep',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: the produce catalogue with its search box and a season select
      // publishing `season eq <value>` on the same channel
      await startServerWithSchema(produceApp([PRODUCE_SEARCH, PRODUCE_SEASON]))
      await executeQuery(PRODUCE_ROWS)

      // WHEN: the reader opens the page and picks the autumn season
      await page.goto('/produce')
      await expect.poll(() => produceRowsOf(page), NARROW_WINDOW).toEqual(ALL_PRODUCE)
      await pickOption(page, 'Season', 'autumn')

      // THEN (control): the condition alone keeps the three autumn varieties
      await expect
        .poll(() => produceRowsOf(page), NARROW_WINDOW)
        .toEqual(['Bramley apple', 'Conference pear', 'Williams pear'])

      // WHEN: she types `apple`
      await page.locator('#produce-search input').fill('apple')

      // THEN: only the apple that is also an autumn variety remains. A term
      // that replaced the condition would bring back the Gala apple, and a
      // term ignored would keep both pears
      await expect.poll(() => produceRowsOf(page), NARROW_WINDOW).toEqual(['Bramley apple'])

      // AND: the address carries both, so a reload opens on the same rows
      await page.reload()
      await expect.poll(() => produceRowsOf(page), NARROW_WINDOW).toEqual(['Bramley apple'])
    }
  )

  test(
    'APP-PAGES-DATA-SHARED-FILTER-026: a search term held only in a field the reader may not read keeps no row of a row-template list, so the list never tells her what that field holds',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedMember }) => {
      // GIVEN: the produce catalogue in an app with sign-in, where the
      // supplier is a field only admins read, and a member signed in
      await startServerWithSchema(produceApp([PRODUCE_SEARCH], { withAuth: true }))
      await executeQuery(PRODUCE_ROWS)
      await createAuthenticatedMember({ email: 'nadia@greengrocer.example' })

      // WHEN (control): she opens the page at a word a variety's name holds
      await page.goto('/produce?find.q=Gala')

      // THEN: the term narrows the list to the Gala apple, so the search runs
      await expect.poll(() => produceRowsOf(page), NARROW_WINDOW).toEqual(['Gala apple'])

      // WHEN: she opens it at the name of the one supplier who grows Bramleys,
      // a word only the hidden supplier field holds
      await page.goto('/produce?find.q=Hollowbrook')

      // THEN: no row is kept: a list narrowed to the Bramley apple would tell
      // her who supplies it
      await expect.poll(() => produceRowsOf(page), NARROW_WINDOW).toEqual([])
      await expect(page.getByTestId('produce-rows')).toContainText('No variety matches')
    }
  )

  test(
    'APP-PAGES-DATA-SHARED-FILTER-027: a select publishing a condition narrows a row-template list on its channel when the reader picks a value, and the address it writes opens the page already narrowed',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: the produce catalogue with only the season select, mirrored in
      // the address
      await startServerWithSchema(produceApp([PRODUCE_SEASON]))
      await executeQuery(PRODUCE_ROWS)
      await page.goto('/produce')
      await expect.poll(() => produceRowsOf(page), NARROW_WINDOW).toEqual(ALL_PRODUCE)

      // WHEN: the reader picks the summer season
      await pickOption(page, 'Season', 'summer')

      // THEN: the list keeps the one summer variety, and the address says so
      await expect.poll(() => produceRowsOf(page), NARROW_WINDOW).toEqual(['Gala apple'])
      await expect(page).toHaveURL(/[?&]find\.season=summer(&|$)/)

      // WHEN: the page is fetched again at the address the select wrote, with
      // no script involved
      const html = await (await page.request.get(page.url())).text()

      // THEN: the server drew the summer variety only
      expect(html).toContain('Gala apple')
      expect(html).not.toContain('Bramley apple')

      // WHEN: an address names a field no control on the page publishes
      const unclaimed = await (await page.request.get('/produce?find.name=Gala%20apple')).text()

      // THEN: it narrows nothing: only the page's own controls decide what an
      // address may narrow
      expect(unclaimed).toContain('Bramley apple')
      expect(unclaimed).toContain('Williams pear')
    }
  )

  test(
    'APP-PAGES-DATA-SHARED-FILTER-028: a toggle group publishing a condition narrows a row-template list on its channel when the reader presses an item, and releasing it brings every row back',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: the produce catalogue with a season toggle group in place of
      // the select
      await startServerWithSchema(
        produceApp([
          {
            type: 'toggle-group',
            props: { 'data-testid': 'seasons' },
            options: [
              { value: 'summer', label: 'Summer' },
              { value: 'autumn', label: 'Autumn' },
            ],
            publishes: { bindTo: 'find', field: 'season', operator: 'eq', url: true },
          } as const,
        ])
      )
      await executeQuery(PRODUCE_ROWS)
      await page.goto('/produce')
      await expect.poll(() => produceRowsOf(page), NARROW_WINDOW).toEqual(ALL_PRODUCE)

      // WHEN: the reader presses Autumn
      await page.getByRole('button', { name: 'Autumn' }).click()

      // THEN: the list keeps the three autumn varieties
      await expect
        .poll(() => produceRowsOf(page), NARROW_WINDOW)
        .toEqual(['Bramley apple', 'Conference pear', 'Williams pear'])

      // WHEN: she releases it
      await page.getByRole('button', { name: 'Autumn' }).click()

      // THEN: every row comes back
      await expect.poll(() => produceRowsOf(page), NARROW_WINDOW).toEqual(ALL_PRODUCE)
    }
  )

  test(
    'APP-PAGES-DATA-SHARED-FILTER-029: `sovrium validate` counts a listener whose `dataSource` a component input carries, so a channel only it hears is not reported, and a misspelled one is reported from both sides',
    { tag: ['@spec', '@domain:pages'] },
    async () => {
      // GIVEN: a stage select publishing on `deals`, and a grid placed through a
      // component template whose whole `dataSource` is a `kind: json` input
      const dir = await mkdtemp(join(tmpdir(), 'sovrium-channel-inputs-'))
      const validate = async (channel: string) => {
        const path = join(dir, `${channel}.yaml`)
        await writeFile(path, JSON.stringify(placedGridApp(channel), null, 2), 'utf-8')
        return captureCliCommand('validate', [path])
      }

      try {
        // WHEN: the placement passes a binding listening on `deals`
        const heard = await validate('deals')

        // THEN: it is valid, and no warning is printed about the channel
        expect(heard.exitCode, heard.stderr).toBe(0)
        expect(heard.stdout).toContain('Valid configuration')
        expect(heard.stderr).not.toMatch(/channel "/)

        // WHEN: the placement misspells the channel, `dealz` for `deals`
        const misspelt = await validate('dealz')

        // THEN: it is still valid, and both one-sided channels are named: the
        // one the select publishes on, and the one the placed grid listens on
        expect(misspelt.exitCode, misspelt.stderr).toBe(0)
        const lines = misspelt.stderr.split('\n')
        expect(
          lines.find((line) => line.includes('"deals"')),
          misspelt.stderr
        ).toMatch(/^Warning:.*nothing listens/i)
        expect(
          lines.find((line) => line.includes('"dealz"')),
          misspelt.stderr
        ).toMatch(/^Warning:.*no control publishes/i)
      } finally {
        await rm(dir, { recursive: true, force: true })
      }
    }
  )

  // ==========================================================================
  // REGRESSION (@regression) — one optimized workflow over the shared-filter binding, run against
  // BOTH dialects via eachDialect. The binding is a READ-side concern (subscriber re-reads +
  // request params), so it is dialect-agnostic; the only dialect-sensitive part is the row API the
  // apps boot against.
  // ==========================================================================
  eachDialect(
    'US-PAGES-DATA-COMPONENTS-DATA-BINDING-008 shared-filter regression workflow',
    (dialect) => {
      test(
        'APP-PAGES-DATA-SHARED-FILTER-REGRESSION: a publisher drives a DB-table + a system subscriber by param subset, and a search box narrows its grid by the full-text query',
        { tag: ['@regression', '@domain:pages'] },
        async ({
          startServerWithSchema,
          page,
          signIn,
          executeQuery,
          createAuthenticatedMember,
        }) => {
          await test.step('APP-PAGES-DATA-SHARED-FILTER-001: a DB-table shared-filter subscriber boots', async () => {
            // Boot the superset app ONCE; every later step navigates within it.
            await startServerWithSchema(regressionApp, {
              adminBootstrap: ADMIN,
              databaseEngine: dialect,
            })
            await signIn({ email: ADMIN.email, password: ADMIN.password })
            await page.goto('/board')
            await expect(page.getByRole('table')).toBeVisible()
          })

          await test.step('APP-PAGES-DATA-SHARED-FILTER-002: a system-source subscriber carrying the shared-filter binding boots', async () => {
            await page.goto('/runs')
            await expect(page.getByRole('table')).toBeVisible()
            await expect(page.locator('#status-filter input')).toBeVisible()
          })

          await test.step('APP-PAGES-DATA-SHARED-FILTER-003: changing the publisher merges the value as ?status=', async () => {
            await page.goto('/board')
            const filteredRequest = page.waitForRequest(
              (req) =>
                /\/api\/tables\/tasks\/records/.test(req.url()) &&
                req.url().includes('status=blocked')
            )
            await page.locator('#status-filter input').fill('blocked')
            await filteredRequest
          })

          await test.step('APP-PAGES-DATA-SHARED-FILTER-005: a subset subscriber merges only its declared keys from the shared bag', async () => {
            await page.goto('/audience')
            // waitForRequest (armed BEFORE the fill, like steps 003/004) absorbs lazy-island
            // hydration latency.
            const subsetRequest = page.waitForRequest(
              (req) =>
                req.method() === 'GET' &&
                /\/api\/tables\/events\/records/.test(req.url()) &&
                req.url().includes('from=') &&
                req.url().includes('to=')
            )
            await page.locator('#period-from input').fill('2026-06-01')
            await page.locator('#period-to input').fill('2026-06-30')
            const subsetReread = await subsetRequest
            expect(subsetReread.url()).toContain('from=2026-06-01')
            expect(subsetReread.url()).toContain('to=2026-06-30')
          })

          await test.step('APP-PAGES-DATA-SHARED-FILTER-004: one publisher fans out to a DB-table + a system subscriber', async () => {
            await page.goto('/ops')
            const dbRequest = page.waitForRequest(
              (req) =>
                /\/api\/tables\/tasks\/records/.test(req.url()) &&
                req.url().includes('status=archived')
            )
            const systemRequest = page.waitForRequest(
              (req) =>
                req.url().includes('/api/admin/automations/runs') &&
                req.url().includes('status=archived')
            )
            await page.locator('#status-filter input').fill('archived')
            await Promise.all([dbRequest, systemRequest])
          })

          await test.step('APP-PAGES-DATA-SHARED-FILTER-006: a search box publishing q narrows the subscribed grid by ?q=', async () => {
            await page.goto('/search')
            const searchRequest = page.waitForRequest(
              (req) =>
                /\/api\/tables\/posts\/records/.test(req.url()) && req.url().includes('q=welcome')
            )
            await page.locator('#search-bar input').fill('welcome')
            expect((await searchRequest).url()).not.toMatch(/[?&]status=/)
          })

          // The composed-controls workflow is dialect-agnostic: it runs once.
          if (dialect === 'postgres') {
            // GIVEN: one app holding the pipeline page and one master–detail page per
            // kind of data component that publishes its selection
            const masters: Record<string, Record<string, unknown>> = {
              table: {
                type: 'table',
                dataSource: { table: 'projects' },
                columns: [{ field: 'name', label: 'Project' }],
                publishes: PROJECT_PUBLISHES,
              },
              multi: {
                type: 'table',
                dataSource: { table: 'projects' },
                columns: [{ field: 'name', label: 'Project' }],
                selection: { mode: 'multiple' },
                publishes: { ...PROJECT_PUBLISHES, operator: 'in' },
              },
              list: {
                type: 'list',
                dataSource: { table: 'projects' },
                listDisplay: { itemTemplate: { title: '$record.name' } },
                publishes: PROJECT_PUBLISHES,
              },
              kanban: {
                type: 'kanban',
                dataSource: { table: 'projects' },
                kanbanGroupBy: { field: 'phase' },
                card: { children: [{ type: 'text', element: 'h3', content: '$record.name' }] },
                publishes: PROJECT_PUBLISHES,
              },
              gallery: {
                type: 'gallery',
                dataSource: { table: 'projects' },
                galleryCard: {
                  children: [{ type: 'text', element: 'h3', content: '$record.name' }],
                },
                publishes: PROJECT_PUBLISHES,
              },
              calendar: {
                type: 'event-calendar',
                dataSource: { table: 'projects' },
                dateField: 'starts',
                labelField: 'name',
                defaultView: 'month',
                publishes: PROJECT_PUBLISHES,
              },
              map: {
                type: 'map',
                dataSource: { table: 'projects' },
                locationField: 'site',
                labelField: 'name',
                publishes: PROJECT_PUBLISHES,
              },
            }
            const pipeline = dealsApp([
              {
                type: 'filter-bar',
                props: { 'data-testid': 'bar' },
                publishes: { bindTo: 'deals' },
                fields: [{ name: 'owner', label: 'Owner', kind: 'text' }],
              },
              conditionSelect('Stage', 'stage', ['lead', 'won', 'lost'], { url: true }),
              conditionSelect('Owner', 'owner', ['Ines', 'Marc']),
            ]).pages[0]
            await startServerWithSchema(
              {
                name: 'composed-controls-regression-app',
                tables: [DEALS_TABLE, PROJECTS_TABLE, TASKS_TABLE],
                pages: [
                  pipeline,
                  ...Object.entries(masters).map(([kind, master]) => ({
                    name: `projects-${kind}`,
                    path: `/projects/${kind}`,
                    meta: {
                      lang: 'en-GB',
                      title: 'Projects',
                      description: 'Projects and their tasks',
                    },
                    components: [{ ...master, props: { 'data-testid': 'master' } }, TASKS_GRID],
                  })),
                ],
              },
              { freshDatabase: true, databaseEngine: dialect }
            )
            await executeQuery(DEAL_ROWS)
            await executeQuery(projectRows())
            await page.goto('/pipeline')

            await test.step('APP-PAGES-DATA-SHARED-FILTER-007: a condition narrows the subscribed grid', async () => {
              await pickOption(page, 'Stage', 'lead')
              await expect
                .poll(() => titlesIn(page, 'deals-grid'), NARROW_WINDOW)
                .toEqual(['Globex pilot', 'Initech audit'])
            })

            await test.step('APP-PAGES-DATA-SHARED-FILTER-008: two conditions narrow together', async () => {
              await pickOption(page, 'Owner', 'Ines')
              await expect
                .poll(() => titlesIn(page, 'deals-grid'), NARROW_WINDOW)
                .toEqual(['Initech audit'])
              await pickOption(page, 'Owner', 'Any owner')
            })

            await test.step('APP-PAGES-DATA-SHARED-FILTER-009: a filter bar condition combines with the select', async () => {
              const bar = page.getByTestId('bar')
              await pickFilterField(bar, 'owner')
              await bar.locator('[data-filter-operator-select]').last().selectOption('eq')
              await bar.locator('[data-filter-value-input]').last().fill('Marc')
              await commitFilterRow(bar)
              await expect
                .poll(() => titlesIn(page, 'deals-grid'), NARROW_WINDOW)
                .toEqual(['Globex pilot'])
            })

            await test.step('APP-PAGES-DATA-SHARED-FILTER-017: the stage is mirrored in the address and survives a reload', async () => {
              await expect(page).toHaveURL(/[?&]deals\.stage=lead(&|$)/)
              await page.reload()
              await expect(page.getByRole('combobox', { name: 'Stage' })).toContainText('lead')
            })

            await test.step('APP-PAGES-DATA-SHARED-FILTER-018: a control without url leaves no trace in the address', async () => {
              await pickOption(page, 'Owner', 'Ines')
              expect(new URL(page.url()).searchParams.has('deals.owner')).toBe(false)
            })

            await test.step('APP-PAGES-DATA-SHARED-FILTER-020: the control names the grid it narrows', async () => {
              await expect(page.getByRole('combobox', { name: 'Stage' })).toHaveAttribute(
                'aria-controls',
                'deals-grid'
              )
            })

            await test.step('APP-PAGES-DATA-SHARED-FILTER-021: the grid announces its count', async () => {
              await expect(
                page.getByTestId('deals-grid').locator('[aria-live="polite"]')
              ).toContainText(/\b1\b.*(record|result)/i, NARROW_WINDOW)
            })

            await test.step('APP-PAGES-DATA-SHARED-FILTER-010: a grid row narrows the tasks', async () => {
              await page.goto('/projects/table')
              await expectSelectionNarrowsTasks(page, () =>
                page.getByTestId('master').getByRole('cell', { name: 'Website relaunch' }).click()
              )
            })

            await test.step('APP-PAGES-DATA-SHARED-FILTER-011: several selected rows narrow to any of them', async () => {
              await page.goto('/projects/multi')
              await page
                .getByTestId('master')
                .getByRole('checkbox', { name: 'Select row 1', exact: true })
                .check()
              await expect
                .poll(() => titlesIn(page, 'tasks-grid'), NARROW_WINDOW)
                .toEqual(['Write the copy', 'Brief the designer'])
              await page
                .getByTestId('master')
                .getByRole('checkbox', { name: 'Select row 2', exact: true })
                .check()
              await expect
                .poll(() => titlesIn(page, 'tasks-grid'), NARROW_WINDOW)
                .toEqual(ALL_TASKS)
            })

            await test.step('APP-PAGES-DATA-SHARED-FILTER-012: a list item narrows the tasks', async () => {
              await page.goto('/projects/list')
              await expectSelectionNarrowsTasks(page, () =>
                page
                  .getByTestId('master')
                  .getByRole('listitem')
                  .filter({ hasText: 'Website relaunch' })
                  .click()
              )
            })

            await test.step('APP-PAGES-DATA-SHARED-FILTER-013: a board card narrows the tasks', async () => {
              await page.goto('/projects/kanban')
              await expectSelectionNarrowsTasks(page, () =>
                page
                  .getByTestId('master')
                  .locator('[data-card]')
                  .filter({ hasText: 'Website relaunch' })
                  .click()
              )
            })

            await test.step('APP-PAGES-DATA-SHARED-FILTER-014: a gallery card narrows the tasks', async () => {
              await page.goto('/projects/gallery')
              await expectSelectionNarrowsTasks(page, () =>
                page.getByTestId('master').getByText('Website relaunch', { exact: true }).click()
              )
            })

            await test.step('APP-PAGES-DATA-SHARED-FILTER-015: a calendar event narrows the tasks', async () => {
              await page.goto('/projects/calendar')
              await expectSelectionNarrowsTasks(page, () =>
                page.getByTestId('master').getByText('Website relaunch', { exact: true }).click()
              )
            })

            await test.step('APP-PAGES-DATA-SHARED-FILTER-016: a map pin narrows the tasks', async () => {
              await page.goto('/projects/map')
              await expectSelectionNarrowsTasks(page, () =>
                page.getByRole('button', { name: 'Website relaunch' }).click()
              )
            })

            await test.step('APP-PAGES-DATA-SHARED-FILTER-019: a one-sided channel warns on validate', async () => {
              const dir = await mkdtemp(join(tmpdir(), 'sovrium-channels-'))
              const path = join(dir, 'app.yaml')
              await writeFile(
                path,
                JSON.stringify(
                  dealsApp([
                    {
                      ...conditionSelect('Stage', 'stage', ['lead']),
                      publishes: { bindTo: 'orphan-control', field: 'stage', operator: 'eq' },
                    },
                  ])
                ),
                'utf-8'
              )
              try {
                const { exitCode, stderr } = await captureCliCommand('validate', [path])
                expect(exitCode).toBe(0)
                expect(stderr).toMatch(/^Warning:.*orphan-control.*nothing listens/im)
              } finally {
                await rm(dir, { recursive: true, force: true })
              }
            })

            await test.step('APP-PAGES-DATA-SHARED-FILTER-029: a listener whose dataSource a component input carries is counted, and a misspelled one reported', async () => {
              const dir = await mkdtemp(join(tmpdir(), 'sovrium-channel-inputs-'))
              const validate = async (channel: string) => {
                const path = join(dir, `${channel}.yaml`)
                await writeFile(path, JSON.stringify(placedGridApp(channel), null, 2), 'utf-8')
                return captureCliCommand('validate', [path])
              }
              try {
                const heard = await validate('deals')
                expect(heard.exitCode, heard.stderr).toBe(0)
                expect(heard.stderr).not.toMatch(/channel "/)
                const misspelt = await validate('dealz')
                expect(misspelt.exitCode, misspelt.stderr).toBe(0)
                expect(misspelt.stderr).toMatch(/^Warning:.*"deals".*nothing listens/im)
                expect(misspelt.stderr).toMatch(/^Warning:.*"dealz".*no control publishes/im)
              } finally {
                await rm(dir, { recursive: true, force: true })
              }
            })

            await test.step('APP-PAGES-DATA-SHARED-FILTER-022: targetId is refused, naming publishes', async () => {
              const dir = await mkdtemp(join(tmpdir(), 'sovrium-target-id-'))
              const path = join(dir, 'app.yaml')
              await writeFile(
                path,
                JSON.stringify({
                  name: 'target-id-regression-app',
                  tables: [DEALS_TABLE],
                  pages: [
                    {
                      name: 'pipeline',
                      path: '/pipeline',
                      meta: { lang: 'en-US', title: 'Pipeline', description: 'Deals' },
                      components: [
                        {
                          type: 'table',
                          dataSource: { table: 'deals', targetId: 'deals-list' },
                          columns: [{ field: 'title', label: 'Title' }],
                        },
                      ],
                    },
                  ],
                }),
                'utf-8'
              )
              try {
                const { exitCode, stderr } = await captureCliCommand('validate', [path])
                expect(exitCode).not.toBe(0)
                expect(stderr).toMatch(/`dataSource\.targetId` has been removed.*`publishes/)
              } finally {
                await rm(dir, { recursive: true, force: true })
              }
            })

            // A list the server draws from its row template, on the same channel
            // as a search box, a select and (on its own page) a toggle group,
            // with sign-in so the supplier is a field only admins read.
            const catalogue = produceApp([PRODUCE_SEARCH, PRODUCE_SEASON], { withAuth: true })
            const seasonsPage = {
              ...catalogue.pages[0],
              name: 'seasons',
              path: '/seasons',
              components: [
                {
                  type: 'toggle-group',
                  props: { 'data-testid': 'seasons' },
                  options: [
                    { value: 'summer', label: 'Summer' },
                    { value: 'autumn', label: 'Autumn' },
                  ],
                  publishes: { bindTo: 'find', field: 'season', operator: 'eq', url: true },
                },
                PRODUCE_LIST,
              ],
            }
            await startServerWithSchema(
              { ...catalogue, pages: [...catalogue.pages, seasonsPage] },
              { freshDatabase: true, databaseEngine: dialect }
            )
            await executeQuery(PRODUCE_ROWS)
            await createAuthenticatedMember({ email: 'nadia@greengrocer.example' })

            await test.step('APP-PAGES-DATA-SHARED-FILTER-023: a search box narrows a row-template list as the records API q does', async () => {
              await page.goto('/produce')
              await expect.poll(() => produceRowsOf(page), NARROW_WINDOW).toEqual(ALL_PRODUCE)
              await page.locator('#produce-search input').fill('Bramley')
              const api = await page.request.get('/api/tables/produce/records?q=Bramley')
              const { records } = (await api.json()) as {
                readonly records: readonly { readonly fields: { readonly name: string } }[]
              }
              expect(records.map((record) => record.fields.name)).toEqual(['Bramley apple'])
              await expect.poll(() => produceRowsOf(page), NARROW_WINDOW).toEqual(['Bramley apple'])
              await page.locator('#produce-search input').fill('')
              await expect.poll(() => produceRowsOf(page), NARROW_WINDOW).toEqual(ALL_PRODUCE)
            })

            await test.step('APP-PAGES-DATA-SHARED-FILTER-024: the address carrying the term opens the list narrowed', async () => {
              const html = await (await page.request.get('/produce?find.q=pear')).text()
              expect(html).toContain('Conference pear')
              expect(html).not.toContain('Bramley apple')
              await page.goto('/produce?find.q=pear')
              await expect
                .poll(() => produceRowsOf(page), NARROW_WINDOW)
                .toEqual(['Conference pear', 'Williams pear'])
              await expect(page.locator('#produce-search input')).toHaveValue('pear')
            })

            await test.step('APP-PAGES-DATA-SHARED-FILTER-025: a term and a condition narrow together, across a reload', async () => {
              await page.goto('/produce')
              await pickOption(page, 'Season', 'autumn')
              await expect
                .poll(() => produceRowsOf(page), NARROW_WINDOW)
                .toEqual(['Bramley apple', 'Conference pear', 'Williams pear'])
              await page.locator('#produce-search input').fill('apple')
              await expect.poll(() => produceRowsOf(page), NARROW_WINDOW).toEqual(['Bramley apple'])
              await page.reload()
              await expect.poll(() => produceRowsOf(page), NARROW_WINDOW).toEqual(['Bramley apple'])
            })

            await test.step('APP-PAGES-DATA-SHARED-FILTER-026: a term held only in a hidden field keeps no row', async () => {
              await page.goto('/produce?find.q=Gala')
              await expect.poll(() => produceRowsOf(page), NARROW_WINDOW).toEqual(['Gala apple'])
              await page.goto('/produce?find.q=Hollowbrook')
              await expect.poll(() => produceRowsOf(page), NARROW_WINDOW).toEqual([])
              await expect(page.getByTestId('produce-rows')).toContainText('No variety matches')
            })

            await test.step('APP-PAGES-DATA-SHARED-FILTER-027: a select narrows on pick, its address on the server, an unclaimed field nothing', async () => {
              await page.goto('/produce')
              await pickOption(page, 'Season', 'summer')
              await expect.poll(() => produceRowsOf(page), NARROW_WINDOW).toEqual(['Gala apple'])
              await expect(page).toHaveURL(/[?&]find\.season=summer(&|$)/)
              const html = await (await page.request.get(page.url())).text()
              expect(html).toContain('Gala apple')
              expect(html).not.toContain('Bramley apple')
              const unclaimed = await (
                await page.request.get('/produce?find.name=Gala%20apple')
              ).text()
              expect(unclaimed).toContain('Bramley apple')
              expect(unclaimed).toContain('Williams pear')
            })

            await test.step('APP-PAGES-DATA-SHARED-FILTER-028: a toggle group narrows on press and releasing it brings every row back', async () => {
              await page.goto('/seasons')
              await expect.poll(() => produceRowsOf(page), NARROW_WINDOW).toEqual(ALL_PRODUCE)
              await page.getByRole('button', { name: 'Autumn' }).click()
              await expect
                .poll(() => produceRowsOf(page), NARROW_WINDOW)
                .toEqual(['Bramley apple', 'Conference pear', 'Williams pear'])
              await page.getByRole('button', { name: 'Autumn' }).click()
              await expect.poll(() => produceRowsOf(page), NARROW_WINDOW).toEqual(ALL_PRODUCE)
            })
          }
        }
      )
    }
  )
})
