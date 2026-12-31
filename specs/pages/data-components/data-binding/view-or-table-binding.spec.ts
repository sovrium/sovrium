/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { request as playwrightRequest } from '@playwright/test'
import { test, expect } from '@/specs/fixtures'
import {
  captureCliCommand,
  createTempConfigFile,
  cleanupTempConfigFile,
} from '@/specs/fixtures/cli'
import { waitForIslandReady } from '@/specs/fixtures/island'
import { settleWidgetReads } from '@/specs/helpers/aggregate-reads'
import {
  addressOfKey,
  expectOneBatchOfWhatTheBlockLeftOut,
  pathOfAddress,
} from '@/specs/helpers/reads-after-load'
import type { ServerFixtures } from '@/specs/fixtures'
import type { Page, Request } from '@playwright/test'

/**
 * E2E Tests for the one binding every data component takes: a table view, or
 * the table itself.
 *
 * Source story: docs/user-stories/as-developer/pages/data-components/data-binding.md
 *   -> US-PAGES-DATA-COMPONENTS-DATA-BINDING-VIEW-OR-TABLE
 *
 * A way of looking at a table is configuration declared ON THE TABLE (one of
 * its `views[]`), never a feature of a page component and never something a
 * reader saves. Every data component that reads a table — `table`, `kanban`,
 * `calendar`, `gallery`, `list`, `chart`, `kpi` — binds through `dataSource`
 * either to one of the table's views (`{ table, view }`) or directly to the
 * table (`{ table }`). Bound to a view, the view owns the filter, the sort, the
 * grouping and the visible fields, and the component may not repeat them.
 *
 * Every data component below is measured on the SAME seed against the SAME
 * view, `open_tasks`, which leaves the archived task out. The archived task is
 * also the only one in the `cancelled` stage and the only one estimated at 8
 * points, so each component has a value that is present when it binds the
 * table and absent when it binds the view — the pair is what makes either half
 * discriminating.
 */

/** The current month, so the calendar's default month view shows every task. */
const MONTH = new Date().toISOString().slice(0, 7)

const tasksTable = {
  id: 1,
  name: 'tasks',
  fields: [
    { id: 1, name: 'title', type: 'single-line-text' },
    {
      id: 2,
      name: 'stage',
      type: 'single-select',
      options: ['todo', 'doing', 'done', 'cancelled'],
    },
    { id: 3, name: 'owner', type: 'single-line-text' },
    { id: 4, name: 'due_on', type: 'date' },
    { id: 5, name: 'estimate', type: 'integer' },
    { id: 6, name: 'archived', type: 'checkbox' },
  ],
  views: [
    {
      id: 'open_tasks',
      name: 'Open tasks',
      filters: { and: [{ field: 'archived', operator: 'isFalse', value: false }] },
      sorts: [{ field: 'due_on', direction: 'asc' }],
      fields: ['title', 'stage', 'due_on', 'estimate'],
    },
  ],
} as const

/** One page holding one component, so each spec boots only what it measures. */
const appWith = (component: Record<string, unknown>) => ({
  name: 'project-desk',
  tables: [
    {
      ...tasksTable,
      permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' } as const,
    },
  ],
  pages: [
    {
      name: 'tasks',
      path: '/tasks',
      meta: { lang: 'en-US', title: 'Tasks', description: 'Project tasks' },
      components: [component],
    },
  ],
})

/**
 * `appWith`, its tasks table also declaring a view written as a query: the
 * points estimated per stage (APP-PAGES-DATA-BINDING-VIEW-OR-TABLE-034).
 */
const withPointsView = (component: Record<string, unknown>) => {
  const app = appWith(component)
  return {
    ...app,
    tables: app.tables.map((table) => ({
      ...table,
      views: [
        ...table.views,
        {
          id: 'points_by_stage',
          name: 'Points by stage',
          query: 'SELECT stage, SUM(estimate) AS points FROM tasks GROUP BY stage',
        },
      ],
    })),
  }
}

/** Three open tasks and one archived, cancelled one. */
const TASK_ROWS = [
  `INSERT INTO tasks (title, stage, owner, due_on, estimate, archived) VALUES
     ('Draft the brief', 'todo', 'Ana Ruiz', '${MONTH}-10', 3, false),
     ('Book the venue', 'doing', 'Bo Lindqvist', '${MONTH}-08', 5, false),
     ('Retire the old landing page', 'cancelled', 'Ana Ruiz', '${MONTH}-03', 8, true),
     ('Print the flyers', 'done', 'Bo Lindqvist', '${MONTH}-20', 2, false)`,
]

const ARCHIVED = 'Retire the old landing page'

const VIEW_BINDING = { table: 'tasks', view: 'open_tasks' } as const

/**
 * A course whose lessons fall into sections (APP-PAGES-DATA-BINDING-VIEW-OR-TABLE-025..027).
 * Three views group them by `section`: ascending, ascending and closed, and
 * descending. Each sorts by `position`, so the order inside a group is the
 * view's sort, never the insertion order.
 */
const lessonsTable = {
  id: 2,
  name: 'lessons',
  fields: [
    { id: 1, name: 'title', type: 'single-line-text' },
    { id: 2, name: 'section', type: 'single-line-text' },
    { id: 3, name: 'position', type: 'integer' },
  ],
  views: [
    {
      id: 'by_section',
      name: 'By section',
      sorts: [{ field: 'position', direction: 'asc' }],
      groupBy: { field: 'section', direction: 'asc' },
    },
    {
      id: 'by_section_closed',
      name: 'By section, closed',
      sorts: [{ field: 'position', direction: 'asc' }],
      groupBy: { field: 'section', direction: 'asc', collapsed: true },
    },
    {
      id: 'by_section_desc',
      name: 'By section, last first',
      sorts: [{ field: 'position', direction: 'asc' }],
      groupBy: { field: 'section', direction: 'desc' },
    },
  ],
  permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
} as const

/** Seven lessons: two, three and one per section, and a recording with none. */
const LESSON_ROWS = [
  `INSERT INTO lessons (title, section, position) VALUES
     ('Group a list', 'Practice', 4),
     ('Install the tools', 'Basics', 1),
     ('What next', 'Wrap-up', 6),
     ('Bind a table', 'Practice', 3),
     ('Office hours recording', NULL, 7),
     ('Your first page', 'Basics', 2),
     ('Ship it', 'Practice', 5)`,
]

/** A course page holding the components under test. */
const courseAppWith = (components: readonly Record<string, unknown>[]) => ({
  name: 'course-desk',
  tables: [lessonsTable],
  pages: [
    {
      name: 'course',
      path: '/course',
      meta: { lang: 'en-US', title: 'Course', description: 'A course and its lessons' },
      components,
    },
  ],
})

const lessonListOver = (id: string, dataSource: Record<string, unknown>) => ({
  type: 'list',
  props: { id },
  dataSource,
  listDisplay: { itemTemplate: { title: '$record.title' } },
})

/** Every group header in `container`, in document order: its value and its count. */
const groupHeadersOf = (
  container: ReturnType<Page['locator']>
): Promise<readonly { readonly value: string | null; readonly count: string }[]> =>
  container.locator('[data-group-header]').evaluateAll((headers) =>
    headers.map((header) => ({
      value: header.getAttribute('data-group'),
      count: header.querySelector('[data-group-count]')?.textContent?.trim() ?? '',
    }))
  )

const PAGE_DATA_BLOCK = /<script\b[^>]*\bid="sovrium-page-data"[^>]*>([\s\S]*?)<\/script>/

/** One answer of a page's data block: the status and body of the GET its key names. */
interface PageDataEntry {
  readonly status: number
  readonly body: unknown
}

/** The answers of the data block a page's HTML carries, keyed by the GET each answers. */
const pageDataAnswers = (html: string): Readonly<Record<string, PageDataEntry>> => {
  const match = PAGE_DATA_BLOCK.exec(html)
  expect(match, 'the page carries no data block').not.toBeNull()
  const block = JSON.parse(match?.[1] ?? '{}') as {
    readonly answers?: Readonly<Record<string, PageDataEntry>>
  }
  return block.answers ?? {}
}

/** Whether a path reads the tasks' records, table-wide or through a view. */
const isTasksRecords = (path: string): boolean =>
  /^\/api\/tables\/(tasks|1)\/(views\/[^/]+\/)?records$/.test(path)

/** A block key's path, its query aside. */
const pathOf = (key: string): string => new URL(key, 'http://page.invalid').pathname

/** Each key's entry, checked equal to the reader's own GET of that key. */
async function expectEntriesEqualToTheirGets(
  page: Page,
  answers: Readonly<Record<string, PageDataEntry>>,
  keys: readonly string[]
): Promise<void> {
  for (const key of keys) {
    const live = await page.request.get(key)
    expect(answers[key]?.status, key).toBe(live.status())
    expect(answers[key]?.body, key).toEqual(await live.json())
  }
}

const kanbanOver = (dataSource: Record<string, unknown>) => ({
  type: 'kanban',
  props: { id: 'task-board' },
  dataSource,
  kanbanGroupBy: { field: 'stage' },
  card: { children: [{ type: 'text', element: 'h3', content: '$record.title' }] },
})

const calendarOver = (dataSource: Record<string, unknown>) => ({
  type: 'event-calendar',
  props: { id: 'task-calendar' },
  dataSource,
  dateField: 'due_on',
  labelField: 'title',
  defaultView: 'month',
})

const galleryOver = (dataSource: Record<string, unknown>) => ({
  type: 'gallery',
  props: { id: 'task-gallery' },
  dataSource,
  galleryCard: { children: [{ type: 'text', element: 'h3', content: '$record.title' }] },
})

const listOver = (dataSource: Record<string, unknown>) => ({
  type: 'list',
  props: { id: 'task-list' },
  dataSource,
  listDisplay: { itemTemplate: { title: '$record.title', subtitle: '$record.stage' } },
})

const chartOver = (dataSource: Record<string, unknown>) => ({
  type: 'chart',
  props: { id: 'task-chart' },
  dataSource,
  chartType: 'bar',
  xAxis: { field: 'stage' },
  chartAggregate: { function: 'count', groupBy: 'stage' },
})

const kpiOver = (dataSource: Record<string, unknown>) => ({
  type: 'kpi',
  props: { id: 'task-kpi' },
  dataSource,
  label: 'Points planned',
  kpiAggregate: { function: 'sum', field: 'estimate' },
})

/** Every data component over one binding — the regression's page body. */
const componentsOver = (dataSource: Record<string, unknown>) => [
  { type: 'table', props: { id: 'task-grid' }, dataSource },
  kanbanOver(dataSource),
  calendarOver(dataSource),
  galleryOver(dataSource),
  listOver(dataSource),
  chartOver(dataSource),
  kpiOver(dataSource),
]

/**
 * The same tasks behind sign-in: only members and admins read the table, and
 * its `open_tasks` view is PUBLIC, so a signed-out visitor reads the view's
 * rows and fields and nothing past them (APP-PAGES-DATA-BINDING-VIEW-OR-TABLE-019..024).
 */
const privateTasksTable = {
  ...tasksTable,
  permissions: {
    read: ['admin', 'member'] as readonly string[],
    create: ['admin'] as readonly string[],
    update: ['admin'] as readonly string[],
    delete: ['admin'] as readonly string[],
  },
  views: [{ ...tasksTable.views[0], permissions: { public: true as const } }],
}

/**
 * A public page (no access rule) holding a grid on the public view — the
 * POSITIVE CONTROL that the visitor reads the view at all — and the component
 * under test on the same view.
 */
const publicViewAppWith = (component: Record<string, unknown>) => ({
  name: 'project-desk',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] as const },
  tables: [privateTasksTable],
  pages: [
    {
      name: 'tasks',
      path: '/tasks',
      meta: { lang: 'en-US', title: 'Tasks', description: 'Project tasks' },
      components: [
        { type: 'table', props: { id: 'task-grid' }, dataSource: VIEW_BINDING },
        component,
      ],
    },
  ],
})

/** The grid on the public view shows the visitor the view's rows. */
const expectVisitorReadsPublicGrid = async (page: Page): Promise<void> => {
  const grid = page.locator('[data-island="table"]')
  await expect(grid.getByRole('row').filter({ hasText: 'Book the venue' })).toBeVisible()
  await expect(grid.getByText(ARCHIVED)).toHaveCount(0)
}

/** APP-PAGES-DATA-BINDING-VIEW-OR-TABLE-028, shared by the @spec and the regression. */
const expectVisitorGalleryThroughRowRule = async ({
  page,
  startServerWithSchema,
  executeQuery,
}: {
  readonly page: Page
  readonly startServerWithSchema: ServerFixtures['startServerWithSchema']
  readonly executeQuery: ServerFixtures['executeQuery']
}) => {
  // GIVEN: a print shop's catalogue, its rows readable only once published,
  // and a public view grouping them by category, drawn as a visitor gallery
  await startServerWithSchema({
    name: 'print-shop',
    auth: { strategies: [{ type: 'emailAndPassword' as const }] as const },
    tables: [
      {
        id: 1,
        name: 'products',
        fields: [
          { id: 1, name: 'title', type: 'single-line-text' },
          { id: 2, name: 'category', type: 'single-line-text' },
          { id: 3, name: 'status', type: 'single-line-text' },
          { id: 4, name: 'supplier_cost', type: 'decimal' },
        ],
        permissions: { read: ['admin', 'member'] },
        rowLevelPermissions: {
          read: { when: { field: 'status', operator: 'eq', value: 'published' } },
        },
        views: [
          {
            id: 'catalogue',
            name: 'Catalogue',
            fields: ['title', 'category'],
            sorts: [{ field: 'title', direction: 'asc' }],
            groupBy: { field: 'category', direction: 'asc' },
            permissions: { public: true },
          },
        ],
      },
    ],
    pages: [
      {
        name: 'shop',
        path: '/shop',
        meta: { lang: 'en-GB', title: 'Shop', description: 'Our prints' },
        components: [
          {
            type: 'gallery',
            props: { id: 'product-cards' },
            dataSource: { table: 'products', view: 'catalogue' },
            galleryCard: {
              children: [{ type: 'text', element: 'h3', content: '$record.title' }],
            },
          },
        ],
      },
    ],
  })
  await executeQuery(
    `INSERT INTO products (title, category, status, supplier_cost) VALUES
       ('Harbour at dawn', 'Posters', 'published', 4.10),
       ('Night market', 'Posters', 'published', 3.80),
       ('Lighthouse study', 'Posters', 'draft', 2.95),
       ('Winter wren', 'Cards', 'published', 0.60),
       ('Spring catalogue proof', 'Cards', 'draft', 0.75)`
  )

  // WHEN: a visitor with no account opens the shop
  await page.goto('/shop')
  const gallery = page.locator('#product-cards')

  // THEN: one header per category, each counting only its published prints
  await expect(gallery.locator('[data-group-header]')).toHaveCount(2)
  expect(await groupHeadersOf(gallery)).toEqual([
    { value: 'Cards', count: '1' },
    { value: 'Posters', count: '2' },
  ])
  const posters = gallery.locator('[data-group="Posters"]:not([data-group-header])')
  await expect(posters.locator('[data-role="gallery-card"]')).toHaveCount(2)

  // AND: no draft and no column outside the view reaches the page
  const html = await page.content()
  expect(html).not.toContain('Lighthouse study')
  expect(html).not.toContain('Spring catalogue proof')
  expect(html).not.toContain('2.95')
}

/** The three open tasks, in the order `open_tasks` sorts them: earliest due date first. */
const OPEN_IN_VIEW_ORDER = ['Book the venue', 'Draft the brief', 'Print the flyers']

/** The table, with `open_tasks`'s filter and sort written as the binding's own. */
const TABLE_AS_OPEN_TASKS = {
  table: 'tasks',
  filter: [{ field: 'archived', operator: 'eq', value: false }],
  sort: [{ field: 'due_on', direction: 'asc' }],
} as const

/** A list printing each task's title, over `dataSource`, as `id`. */
const titleListOver = (
  id: string,
  dataSource: Record<string, unknown>,
  listDisplay: Record<string, unknown> = {}
) => ({
  type: 'list',
  props: { id },
  dataSource,
  listDisplay: { itemTemplate: { title: '$record.title' }, ...listDisplay },
})

/** The tasks page of {@link appWith}, holding each of `components`. */
const appWithEach = (components: readonly Record<string, unknown>[]) => {
  const app = appWith({})
  return { ...app, pages: [{ ...app.pages[0]!, components }] }
}

/** One page of open tasks in pages of two (APP-PAGES-DATA-BINDING-VIEW-OR-TABLE-031). */
const pagedViewListsApp = appWithEach([
  titleListOver('table-paged', { ...TABLE_AS_OPEN_TASKS, limit: 2 }, { loadMore: 'button' }),
  titleListOver('view-paged-button', { ...VIEW_BINDING, limit: 2 }, { loadMore: 'button' }),
  titleListOver('view-paged-infinite', { ...VIEW_BINDING, limit: 2 }, { loadMore: 'infinite' }),
])

/**
 * Hold every read of the tasks' records the browser makes until `release`, so
 * the lists show what the server drew for as long as the spec looks.
 */
async function holdTaskReads(page: Page): Promise<{ readonly release: () => void }> {
  const { promise: released, resolve: release } = Promise.withResolvers<void>()
  await page.route(/\/api\/tables\/(tasks|1)\/(views\/open_tasks\/)?records/, async (route) => {
    await released
    await route.continue()
  })
  return { release: () => release() }
}

/** The same lists at the top of the page and wrapped (APP-PAGES-DATA-BINDING-VIEW-OR-TABLE-032). */
const wrappedListsApp = appWithEach([
  titleListOver('view-top', VIEW_BINDING),
  { type: 'container', children: [titleListOver('view-in-container', VIEW_BINDING)] },
  {
    type: 'card',
    children: [{ type: 'flex', children: [titleListOver('table-two-deep', TABLE_AS_OPEN_TASKS)] }],
  },
])

/** The private tasks, whose `open_tasks` view is not public, listed inside a container. */
const gatedWrappedListApp = {
  name: 'project-desk',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] as const },
  tables: [{ ...privateTasksTable, views: [tasksTable.views[0]] }],
  pages: [
    {
      name: 'tasks',
      path: '/tasks',
      meta: { lang: 'en-US', title: 'Tasks', description: 'Project tasks' },
      components: [
        { type: 'container', children: [titleListOver('gated-in-container', VIEW_BINDING)] },
      ],
    },
  ],
}

// ── A view is a boundary on every road a page reads it by (035..043) ───────
//
// A component drawn from a `children` row template, a list in `mode: single`,
// a list narrowed by a filter channel, a page's own `dataSource` and a tree all
// read a view's rows on the server or the client. Whichever road, the view
// decides: its grant (a public view admits a visitor), its filter (a row it
// leaves out is never drawn, even for a reader the table admits), and its
// fields (a field it leaves out prints nothing). The archived task is the row
// `open_tasks` leaves out; the owner is the field it leaves out.

/** The four tasks of {@link TASK_ROWS}, at fixed ids, so a page can open one by its id. */
const TASK_ROWS_AT_IDS = [
  `INSERT INTO tasks (id, title, stage, owner, due_on, estimate, archived) VALUES
     (101, 'Draft the brief', 'todo', 'Ana Ruiz', '${MONTH}-10', 3, false),
     (102, 'Book the venue', 'doing', 'Bo Lindqvist', '${MONTH}-08', 5, false),
     (103, 'Retire the old landing page', 'cancelled', 'Ana Ruiz', '${MONTH}-03', 8, true),
     (104, 'Print the flyers', 'done', 'Bo Lindqvist', '${MONTH}-20', 2, false)`,
]

/** The id of the archived task, the one row `open_tasks` leaves out. */
const ARCHIVED_ID = 103

/** The two owners, the values of the one field `open_tasks` leaves out. */
const OWNERS = ['Ana Ruiz', 'Bo Lindqvist'] as const

/** A list drawing each record through a `children` row template, the shape a catalogue takes. */
const rowListOver = (
  testId: string,
  dataSource: Record<string, unknown>,
  content = 'ROW $record.title'
) => ({
  type: 'list',
  props: { 'data-testid': testId },
  dataSource,
  listDisplay: { emptyMessage: 'No open task' },
  children: [{ type: 'text', element: 'span', content }],
})

/** A filter bar publishing its conditions on the task stage on the `tasks-filter` channel. */
const STAGE_BAR = {
  type: 'filter-bar',
  props: { 'data-testid': 'stage-bar' },
  publishes: { bindTo: 'tasks-filter' },
  fields: [
    {
      name: 'stage',
      label: 'Stage',
      kind: 'select',
      options: [
        { value: 'doing', label: 'Doing' },
        { value: 'cancelled', label: 'Cancelled' },
      ],
    },
  ],
}

/** `/tasks` with the `tasks-filter` channel set to `stage is <stage>` in its address, as the bar writes it. */
const tasksAtStage = (stage: string): string =>
  `/tasks?${new URLSearchParams({
    'tasks-filter.filter': JSON.stringify({
      and: [{ field: 'stage', operator: 'equals', value: stage }],
    }),
  })}`

/** `open_tasks` read through the `tasks-filter` channel. */
const VIEW_ON_CHANNEL = { ...VIEW_BINDING, bindTo: 'tasks-filter', sharedFilter: {} } as const

/** The private tasks behind sign-in, their `open_tasks` view public, on one `/tasks` page. */
const privateTasksPageWith = (components: readonly Record<string, unknown>[]) => ({
  name: 'project-desk',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] as const },
  tables: [privateTasksTable],
  pages: [
    {
      name: 'tasks',
      path: '/tasks',
      meta: { lang: 'en-US', title: 'Tasks', description: 'Project tasks' },
      components,
    },
  ],
})

/** The text of each item a list draws, in order. */
const rowsOf = async (page: Page, testId: string): Promise<readonly string[]> =>
  (await page.getByTestId(testId).getByRole('listitem').allInnerTexts()).map((text) => text.trim())

/** A member of the project desk, who reads every task on the table, the archived one included. */
const CARLA = { email: 'carla.mendes@project-desk.example', name: 'Carla Mendes' } as const

/**
 * A task's own page, `/tasks/:id`, reading its record through `open_tasks`
 * (`grant` decides who reads the view): its title, its stage, and its owner,
 * the field the view leaves out.
 */
const taskPageThroughView = (grant: 'public' | 'members') => ({
  name: 'project-desk',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] as const },
  tables: [
    grant === 'public' ? privateTasksTable : { ...privateTasksTable, views: [tasksTable.views[0]] },
  ],
  pages: [
    {
      name: 'task',
      path: '/tasks/:id',
      meta: { lang: 'en-US', title: 'Task', description: 'One task' },
      dataSource: { table: 'tasks', view: 'open_tasks', mode: 'single' as const, param: 'id' },
      components: [
        { type: 'text', element: 'h1', content: 'TASK $record.title' },
        { type: 'text', element: 'p', content: 'Stage: $record.stage' },
        { type: 'text', element: 'p', content: 'Owner: $record.owner' },
      ],
    },
  ],
})

/** The task's page of {@link taskPageThroughView}, its own `dataSource` replaced (APP-PAGES-DATA-BINDING-VIEW-OR-TABLE-042). */
const taskPageBoundTo = (dataSource: {
  readonly table: string
  readonly view: string
  readonly mode: 'single'
  readonly param: string
  readonly filter?: readonly { field: string; operator: 'eq'; value: string }[]
}) => {
  const app = taskPageThroughView('public')
  return { ...app, pages: app.pages.map((taskPage) => ({ ...taskPage, dataSource })) }
}

/**
 * A document library whose folders only members read, with a public view of
 * the live folders, drawn as a tree (APP-PAGES-DATA-BINDING-VIEW-OR-TABLE-043).
 */
const folderLibraryApp = {
  name: 'document-library',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] as const },
  tables: [
    {
      id: 1,
      name: 'folders',
      fields: [
        { id: 1, name: 'name', type: 'single-line-text' as const },
        { id: 2, name: 'parent', type: 'relationship' as const, relatedTable: 'folders' },
        { id: 3, name: 'archived', type: 'checkbox' as const },
      ],
      permissions: { read: ['admin', 'member'] },
      views: [
        {
          id: 'live_folders',
          name: 'Live folders',
          fields: ['name', 'parent'],
          filters: { and: [{ field: 'archived', operator: 'isFalse', value: false }] },
          permissions: { public: true as const },
        },
      ],
    },
  ],
  pages: [
    {
      name: 'library',
      path: '/library',
      meta: { lang: 'en-GB', title: 'Library', description: 'Folders' },
      components: [
        {
          type: 'tree',
          props: { 'aria-label': 'Folders' },
          dataSource: { table: 'folders', view: 'live_folders' },
          parentField: 'parent',
          labelField: 'name',
          sortBy: { field: 'name' },
        },
      ],
    },
  ],
}

/** Two live folders, one nested in the other, and an archived one the view leaves out. */
const FOLDER_ROWS = [
  `INSERT INTO folders (id, name, parent, archived) VALUES
     (100, 'Clients', NULL, false),
     (101, 'Acme', 100, false),
     (102, 'Archive', NULL, true)`,
]

/**
 * The private tasks, each with a `slug`, and a public view of the open tasks
 * that serves the slug when `servesSlug` (APP-PAGES-DATA-BINDING-VIEW-OR-TABLE-044 to -046).
 */
const sluggedTasksTable = (servesSlug: boolean) => ({
  ...privateTasksTable,
  fields: [...privateTasksTable.fields, { id: 7, name: 'slug', type: 'single-line-text' as const }],
  views: [
    {
      ...privateTasksTable.views[0]!,
      fields: [...tasksTable.views[0].fields, ...(servesSlug ? ['slug'] : [])],
    },
  ],
})

/** The four tasks of {@link TASK_ROWS_AT_IDS}, each with its slug. */
const SLUGGED_TASK_ROWS = [
  ...TASK_ROWS_AT_IDS,
  `UPDATE tasks SET slug = CASE id
     WHEN 101 THEN 'draft-the-brief' WHEN 102 THEN 'book-the-venue'
     WHEN 103 THEN 'retire-the-old-landing-page' ELSE 'print-the-flyers' END`,
]

/**
 * The project desk with a task's page addressed by its slug through
 * `open_tasks`: `/tasks/:slug` reads it by its own `dataSource`, and
 * `/task-lists/:slug` by a list in `mode: single`.
 */
const slugPagesApp = (servesSlug: boolean) => ({
  name: 'project-desk',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] as const },
  tables: [sluggedTasksTable(servesSlug)],
  pages: [
    {
      name: 'task',
      path: '/tasks/:slug',
      meta: { lang: 'en-US', title: 'Task', description: 'One task' },
      dataSource: { ...VIEW_BINDING, mode: 'single' as const, param: 'slug' },
      components: [{ type: 'text', element: 'h1', content: 'TASK $record.title' }],
    },
    {
      name: 'task-list',
      path: '/task-lists/:slug',
      meta: { lang: 'en-US', title: 'Task', description: 'One task' },
      components: [rowListOver('the-task', { ...VIEW_BINDING, mode: 'single', param: 'slug' })],
    },
  ],
})

/** {@link slugPagesApp} holding only its pages whose binding is `kind`. */
const slugPagesOnly = (servesSlug: boolean, kind: 'page' | 'list') => {
  const app = slugPagesApp(servesSlug)
  return { ...app, pages: app.pages.filter((p) => (kind === 'page') === 'dataSource' in p) }
}

test.describe('US-PAGES-DATA-COMPONENTS-DATA-BINDING-VIEW-OR-TABLE: one binding for every data component', () => {
  // ── table ────────────────────────────────────────────────────────────────

  test(
    'APP-PAGES-DATA-BINDING-VIEW-OR-TABLE-001: a grid bound to a view shows the view’s rows, in its order, and none of the fields it leaves out',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a grid bound to `open_tasks`, declaring no filter, sort or
      // columns of its own
      await startServerWithSchema(
        appWith({ type: 'table', props: { id: 'task-grid' }, dataSource: VIEW_BINDING })
      )
      await executeQuery(TASK_ROWS)
      const dataRequests: Request[] = []
      page.on('request', (request) => {
        const { pathname } = new URL(request.url())
        if (
          (request.method() === 'GET' && pathname.startsWith('/api/tables/')) ||
          (request.method() === 'POST' && pathname === '/api/reads')
        )
          dataRequests.push(request)
      })

      // WHEN: a reader opens the page
      const response = await page.goto('/tasks')
      const grid = page.locator('[data-island="table"]')
      await expect(grid.getByRole('row').filter({ hasText: 'Book the venue' })).toBeVisible()

      // THEN: the rows are the view's — the archived task is not among them —
      // in the view's order, earliest due date first
      await expect(grid.getByText(ARCHIVED)).toHaveCount(0)
      await expect(grid.locator('tbody tr[data-row-id]').first()).toContainText('Book the venue')
      await expect(grid.locator('tbody tr[data-row-id]').last()).toContainText('Print the flyers')

      // AND: the grid read through the view, once: its first page is the one
      // records read of the tasks, keyed by the view's records route, carried
      // in the page equal to the reader's own GET of it or, the grid opening a
      // view switcher the server does not draw yet, joined after load in the
      // page's one batch when the server had not finished it in time; the
      // browser reads nothing the page carried (DEC-1862)
      const answers = pageDataAnswers((await response?.text()) ?? '')
      const recordKeys = Object.keys(answers).filter((key) => isTasksRecords(pathOf(key)))
      await expectEntriesEqualToTheirGets(page, answers, recordKeys)
      await waitForIslandReady(page)
      await settleWidgetReads(page)
      const batched = expectOneBatchOfWhatTheBlockLeftOut(
        new Set(Object.keys(answers).map(addressOfKey)),
        dataRequests.filter(
          (request) =>
            request.method() === 'POST' ||
            /^\/api\/tables\/(tasks|1)\//.test(new URL(request.url()).pathname)
        ),
        'reads of the tasks after load'
      ).map(pathOfAddress)
      expect([...recordKeys.map(pathOf), ...batched.filter(isTasksRecords)]).toEqual([
        '/api/tables/tasks/views/open_tasks/records',
      ])

      // AND: the owner column the view leaves out is not offered
      await expect(grid.getByRole('columnheader', { name: /owner/i })).toHaveCount(0)
      await expect(grid.getByText('Bo Lindqvist')).toHaveCount(0)
    }
  )

  test(
    'APP-PAGES-DATA-BINDING-VIEW-OR-TABLE-002: a grid bound directly to the table applies its own filter and sort, and reads every row they keep',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a grid bound to the table itself, narrowing it with its own
      // filter (Ana's tasks) and sort (by title)
      await startServerWithSchema(
        appWith({
          type: 'table',
          props: { id: 'task-grid' },
          dataSource: {
            table: 'tasks',
            filter: [{ field: 'owner', operator: 'eq', value: 'Ana Ruiz' }],
            sort: [{ field: 'title', direction: 'asc' }],
          },
        })
      )
      await executeQuery(TASK_ROWS)

      // WHEN: a reader opens the page
      await page.goto('/tasks')
      const grid = page.locator('[data-island="table"]')

      // THEN: both of Ana's tasks are shown, the archived one included — no
      // view narrows this binding — ordered by title
      await expect(grid.locator('tbody tr[data-row-id]')).toHaveCount(2)
      await expect(grid.locator('tbody tr[data-row-id]').first()).toContainText('Draft the brief')
      await expect(grid.locator('tbody tr[data-row-id]').last()).toContainText(ARCHIVED)
      await expect(grid.getByText('Book the venue')).toHaveCount(0)
    }
  )

  // ── kanban ───────────────────────────────────────────────────────────────

  test(
    'APP-PAGES-DATA-BINDING-VIEW-OR-TABLE-003: a board bound to a view lays out only the view’s records, in the columns its own kanbanGroupBy names',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a board bound to `open_tasks`, with its columns by stage
      await startServerWithSchema(appWith(kanbanOver(VIEW_BINDING)))
      await executeQuery(TASK_ROWS)

      // WHEN: a reader opens the page
      await page.goto('/tasks')
      const board = page.locator('[data-component="kanban"]')

      // THEN: the three open tasks are on the board, each in its stage's column
      await expect(board.getByText('Draft the brief')).toBeVisible()
      await expect(board.getByText('Book the venue')).toBeVisible()
      await expect(board.getByText('Print the flyers')).toBeVisible()

      // AND: the archived task the view leaves out is on no column
      await expect(board.getByText(ARCHIVED)).toHaveCount(0)
    }
  )

  test(
    'APP-PAGES-DATA-BINDING-VIEW-OR-TABLE-004: a board bound directly to the table lays out every record',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: the same board bound to the table itself
      await startServerWithSchema(appWith(kanbanOver({ table: 'tasks' })))
      await executeQuery(TASK_ROWS)

      // WHEN: a reader opens the page
      await page.goto('/tasks')
      const board = page.locator('[data-component="kanban"]')

      // THEN: all four tasks are on the board, the archived one included
      await expect(board.getByText('Book the venue')).toBeVisible()
      await expect(board.getByText(ARCHIVED)).toBeVisible()
    }
  )

  // ── calendar ─────────────────────────────────────────────────────────────

  test(
    'APP-PAGES-DATA-BINDING-VIEW-OR-TABLE-005: a calendar bound to a view places only the view’s records, on the dates its own dateField names',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a month calendar bound to `open_tasks`, placing each task on its
      // due date
      await startServerWithSchema(appWith(calendarOver(VIEW_BINDING)))
      await executeQuery(TASK_ROWS)

      // WHEN: a reader opens the page on this month
      await page.goto('/tasks')
      const calendar = page.locator('[data-component="event-calendar"]')

      // THEN: the open tasks are on the calendar
      await expect(calendar.getByText('Book the venue')).toBeVisible()
      await expect(calendar.getByText('Print the flyers')).toBeVisible()

      // AND: the archived task, due this month too, is not
      await expect(calendar.getByText(ARCHIVED)).toHaveCount(0)
    }
  )

  test(
    'APP-PAGES-DATA-BINDING-VIEW-OR-TABLE-006: a calendar bound directly to the table places every record that has a date',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: the same calendar bound to the table itself
      await startServerWithSchema(appWith(calendarOver({ table: 'tasks' })))
      await executeQuery(TASK_ROWS)

      // WHEN: a reader opens the page on this month
      await page.goto('/tasks')
      const calendar = page.locator('[data-component="event-calendar"]')

      // THEN: the archived task is placed beside the others
      await expect(calendar.getByText('Book the venue')).toBeVisible()
      await expect(calendar.getByText(ARCHIVED)).toBeVisible()
    }
  )

  // ── gallery ──────────────────────────────────────────────────────────────

  test(
    'APP-PAGES-DATA-BINDING-VIEW-OR-TABLE-007: a gallery bound to a view draws one card per record the view returns, in its order',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a gallery bound to `open_tasks`
      await startServerWithSchema(appWith(galleryOver(VIEW_BINDING)))
      await executeQuery(TASK_ROWS)

      // WHEN: a reader opens the page
      await page.goto('/tasks')
      const gallery = page.locator('[data-component="gallery"]')

      // THEN: three cards, earliest due date first, and none for the archived
      // task
      const titles = gallery.locator('h3')
      await expect(titles).toHaveCount(3)
      await expect(titles.first()).toHaveText('Book the venue')
      await expect(gallery.getByText(ARCHIVED)).toHaveCount(0)
    }
  )

  test(
    'APP-PAGES-DATA-BINDING-VIEW-OR-TABLE-008: a gallery bound directly to the table draws a card for every record',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: the same gallery bound to the table itself
      await startServerWithSchema(appWith(galleryOver({ table: 'tasks' })))
      await executeQuery(TASK_ROWS)

      // WHEN: a reader opens the page
      await page.goto('/tasks')
      const gallery = page.locator('[data-component="gallery"]')

      // THEN: four cards, the archived task's among them
      await expect(gallery.locator('h3')).toHaveCount(4)
      await expect(gallery.getByText(ARCHIVED)).toBeVisible()
    }
  )

  // ── list ─────────────────────────────────────────────────────────────────

  test(
    'APP-PAGES-DATA-BINDING-VIEW-OR-TABLE-009: a list bound to a view draws one item per record the view returns, in its order',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a list bound to `open_tasks`
      await startServerWithSchema(appWith(listOver(VIEW_BINDING)))
      await executeQuery(TASK_ROWS)

      // WHEN: a reader opens the page
      await page.goto('/tasks')
      const items = page.locator('#task-list li[data-list-item]')

      // THEN: three items, earliest due date first, none for the archived task
      await expect(items).toHaveCount(3)
      await expect(items.first().locator('[data-list-title]')).toHaveText('Book the venue')
      await expect(page.locator('#task-list').getByText(ARCHIVED)).toHaveCount(0)
    }
  )

  test(
    'APP-PAGES-DATA-BINDING-VIEW-OR-TABLE-010: a list bound directly to the table draws an item for every record',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: the same list bound to the table itself
      await startServerWithSchema(appWith(listOver({ table: 'tasks' })))
      await executeQuery(TASK_ROWS)

      // WHEN: a reader opens the page
      await page.goto('/tasks')
      const items = page.locator('#task-list li[data-list-item]')

      // THEN: four items, the archived task's among them
      await expect(items).toHaveCount(4)
      await expect(page.locator('#task-list').getByText(ARCHIVED)).toBeVisible()
    }
  )

  // ── chart ────────────────────────────────────────────────────────────────

  test(
    'APP-PAGES-DATA-BINDING-VIEW-OR-TABLE-011: a chart bound to a view plots only the records the view returns, along its own axes',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a bar chart counting tasks per stage, bound to `open_tasks`
      await startServerWithSchema(appWith(chartOver(VIEW_BINDING)))
      await executeQuery(TASK_ROWS)

      // WHEN: a reader opens the page
      await page.goto('/tasks')
      const chart = page.locator('[data-component="chart"] svg')

      // THEN: the stages of the open tasks are plotted
      await expect(chart).toContainText('todo')
      await expect(chart).toContainText('doing')
      await expect(chart).toContainText('done')

      // AND: `cancelled`, the stage only the archived task is in, is not — the
      // view kept that record out of the count
      await expect(chart).not.toContainText('cancelled')
    }
  )

  test(
    'APP-PAGES-DATA-BINDING-VIEW-OR-TABLE-012: a chart bound directly to the table plots every record',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: the same chart bound to the table itself
      await startServerWithSchema(appWith(chartOver({ table: 'tasks' })))
      await executeQuery(TASK_ROWS)

      // WHEN: a reader opens the page
      await page.goto('/tasks')
      const chart = page.locator('[data-component="chart"] svg')

      // THEN: the archived task's stage is plotted beside the others
      await expect(chart).toContainText('todo')
      await expect(chart).toContainText('cancelled')
    }
  )

  // ── kpi ──────────────────────────────────────────────────────────────────

  test(
    'APP-PAGES-DATA-BINDING-VIEW-OR-TABLE-013: a KPI bound to a view totals only the records the view returns',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a KPI summing the estimate, bound to `open_tasks`
      await startServerWithSchema(appWith(kpiOver(VIEW_BINDING)))
      await executeQuery(TASK_ROWS)

      // WHEN: a reader opens the page
      await page.goto('/tasks')
      const kpi = page.locator('[data-component="kpi"]')

      // THEN: the figure is the open tasks' 3 + 5 + 2 = 10 points, not the
      // table's 18
      await expect(kpi).toContainText('Points planned')
      await expect(kpi).toContainText('10')
      await expect(kpi).not.toContainText('18')
    }
  )

  test(
    'APP-PAGES-DATA-BINDING-VIEW-OR-TABLE-014: a KPI bound directly to the table totals every record',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: the same KPI bound to the table itself
      await startServerWithSchema(appWith(kpiOver({ table: 'tasks' })))
      await executeQuery(TASK_ROWS)

      // WHEN: a reader opens the page
      await page.goto('/tasks')
      const kpi = page.locator('[data-component="kpi"]')

      // THEN: the figure counts the archived task's 8 points too: 18
      await expect(kpi).toContainText('18')
    }
  )

  // ── what the view owns ───────────────────────────────────────────────────

  test(
    'APP-PAGES-DATA-BINDING-VIEW-OR-TABLE-015: a binding that repeats a filter, a sort or fields beside its view is refused, naming the view',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema }) => {
      // GIVEN/WHEN: a board bound to `open_tasks` that also declares its own
      // filter. Two sources of truth for one rule means one of them silently
      // loses, so the config is refused — and the message names the view the
      // filter belongs on
      await expect(
        startServerWithSchema(
          appWith(
            kanbanOver({
              ...VIEW_BINDING,
              filter: [{ field: 'owner', operator: 'eq', value: 'Ana Ruiz' }],
            })
          )
        )
      ).rejects.toThrow(/open_tasks/)

      // AND: the same for a sort beside the view, on a grid
      await expect(
        startServerWithSchema(
          appWith({
            type: 'table',
            dataSource: { ...VIEW_BINDING, sort: [{ field: 'title', direction: 'asc' }] },
          })
        )
      ).rejects.toThrow(/open_tasks/)

      // AND: the same for a field selection beside the view, on a list
      await expect(
        startServerWithSchema(appWith(listOver({ ...VIEW_BINDING, fields: ['title', 'owner'] })))
      ).rejects.toThrow(/open_tasks/)

      // AND (control): the identical board bound to the TABLE may declare that
      // filter — the refusal is about the view owning it, not about the filter
      await startServerWithSchema(
        appWith(
          kanbanOver({
            table: 'tasks',
            filter: [{ field: 'owner', operator: 'eq', value: 'Ana Ruiz' }],
          })
        )
      )
    }
  )

  test(
    'APP-PAGES-DATA-BINDING-VIEW-OR-TABLE-034: a component bound to a view written as a query is refused, naming the view and saying to bind the table or a described view instead',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: the tasks table also declares a view written as a query, the
      // points estimated per stage (`withPointsView`)
      const refusal =
        /\.dataSource\.view: the view 'points_by_stage' of table 'tasks' is written as a query, which is never served as records\. Bind the table directly, or a view described by fields, filters and sorts, instead/

      // WHEN: a grid is bound to it
      // THEN: the config is refused, naming the view and what to bind instead
      await expect(
        startServerWithSchema(
          withPointsView({
            type: 'table',
            dataSource: { table: 'tasks', view: 'points_by_stage' },
          })
        )
      ).rejects.toThrow(refusal)

      // AND: a KPI bound to it is refused the same way
      await expect(
        startServerWithSchema(withPointsView(kpiOver({ table: 'tasks', view: 'points_by_stage' })))
      ).rejects.toThrow(refusal)

      // AND (control): the same config with the grid bound to the described
      // view boots, so the refusal is about the query view and not the page
      await startServerWithSchema(withPointsView({ type: 'table', dataSource: VIEW_BINDING }))
    }
  )

  // ── the keys a table component does not carry ────────────────────────────

  test(
    'APP-PAGES-DATA-BINDING-VIEW-OR-TABLE-016: a table component carrying a removed view, switcher or grouping key is refused, and told what replaces it',
    { tag: ['@spec', '@domain:pages'] },
    async () => {
      // GIVEN: five grids, each still written against the old surface, and the
      // replacement each refusal must name
      const removed: readonly (readonly [string, Record<string, unknown>, string])[] = [
        ['views', { views: ['grid', 'kanban'] }, '`kanban`, `event-calendar` or `gallery`'],
        ['viewLabels', { viewLabels: { grid: 'Grille' } }, 'separate components'],
        ['kanbanGroupBy', { kanbanGroupBy: { field: 'stage' } }, '`kanban` component'],
        ['dateField', { dateField: 'due_on' }, '`event-calendar` component'],
        ['groupBy', { groupBy: { field: 'stage' } }, 'dataSource.view'],
      ]

      for (const [key, extra, replacement] of removed) {
        const configPath = await createTempConfigFile(
          JSON.stringify({
            name: 'project-desk',
            tables: [
              {
                ...tasksTable,
                permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
              },
            ],
            pages: [
              {
                name: 'tasks',
                path: '/tasks',
                components: [{ type: 'table', dataSource: { table: 'tasks' }, ...extra }],
              },
            ],
          }),
          'json'
        )
        try {
          // WHEN: the config is validated
          const result = await captureCliCommand('validate', [configPath])

          // THEN: it is refused, naming the removed key AND where its job went
          expect(result.exitCode, key).toBe(1)
          expect(result.stderr, key).toContain(`\`${key}\` has been removed`)
          expect(result.stderr, key).toContain(replacement)
        } finally {
          await cleanupTempConfigFile(configPath)
        }
      }
    }
  )

  test(
    'APP-PAGES-DATA-BINDING-VIEW-OR-TABLE-017: a grid toolbar asking for a saved-views menu, a switcher, a column toggle, a density toggle or a group-by picker is refused as a whole, and told what replaces each control',
    { tag: ['@spec', '@domain:pages'] },
    async () => {
      // GIVEN: five toolbars, each asking for one control a grid does not draw. The whole `toolbar`
      // key is refused (a grid draws no controls of its own), so its one refusal must say where
      // each control lives.
      const removed: readonly (readonly [string, string])[] = [
        ['viewSwitcher', '`kanban`, `event-calendar` or `gallery`'],
        ['views', '`views[]`, bound with `dataSource.view`'],
        ['columnToggle', '`columns`'],
        ['density', '`rowHeight`'],
        ['groupBy', '`groupBy` on one of the table’s `views[]`'],
      ]

      for (const [key, replacement] of removed) {
        const configPath = await createTempConfigFile(
          JSON.stringify({
            name: 'project-desk',
            tables: [
              {
                ...tasksTable,
                permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
              },
            ],
            pages: [
              {
                name: 'tasks',
                path: '/tasks',
                components: [
                  {
                    type: 'table',
                    dataSource: { table: 'tasks' },
                    toolbar: { search: true, [key]: true },
                  },
                ],
              },
            ],
          }),
          'json'
        )
        try {
          // WHEN: the config is validated
          const result = await captureCliCommand('validate', [configPath])

          // THEN: it is refused, naming the removed toolbar and the
          // replacement of the control it asked for
          expect(result.exitCode, key).toBe(1)
          expect(result.stderr, key).toContain('`toolbar` has been removed')
          expect(result.stderr, key).toContain(replacement)
        } finally {
          await cleanupTempConfigFile(configPath)
        }
      }

      // AND (control): the same grid without a toolbar validates
      const keptPath = await createTempConfigFile(
        JSON.stringify({
          name: 'project-desk',
          tables: [
            {
              ...tasksTable,
              permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
            },
          ],
          pages: [
            {
              name: 'tasks',
              path: '/tasks',
              components: [
                {
                  type: 'table',
                  dataSource: { table: 'tasks' },
                },
              ],
            },
          ],
        }),
        'json'
      )
      try {
        expect((await captureCliCommand('validate', [keptPath])).exitCode).toBe(0)
      } finally {
        await cleanupTempConfigFile(keptPath)
      }
    }
  )

  // ── what readers do not save ─────────────────────────────────────────────

  test(
    'APP-PAGES-DATA-BINDING-VIEW-OR-TABLE-018: readers save no views and no table preferences — those routes no longer exist',
    { tag: ['@spec', '@domain:pages'] },
    async ({ request, startServerWithSchema, createAuthenticatedUser }) => {
      // GIVEN: a signed-in reader of an app with a task grid
      await startServerWithSchema({
        name: 'project-desk',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [tasksTable],
        pages: [
          {
            name: 'tasks',
            path: '/tasks',
            components: [{ type: 'table', dataSource: VIEW_BINDING }],
          },
        ],
      })
      await createAuthenticatedUser({ email: 'ana.ruiz@projectdesk.example' })

      // WHEN: she tries to list, save or share a view of her own, or to store
      // her table preferences
      const answers = [
        await request.get('/api/tables/tasks/user-views'),
        await request.post('/api/tables/tasks/user-views', {
          data: { name: 'My open tasks', filters: [] },
        }),
        await request.get('/api/tables/tasks/user-preferences'),
        await request.put('/api/tables/tasks/user-preferences', {
          data: { rowDensity: 'compact' },
        }),
        await request.get('/api/shared-views/sv-1'),
      ]

      // THEN: none of those routes exists
      for (const answer of answers) expect(answer.status()).toBe(404)

      // AND (control): the declared view is still served to her — the way of
      // looking at the table lives in the config, not in her account
      expect((await request.get('/api/tables/tasks/views/open_tasks/records')).status()).toBe(200)
    }
  )

  // ── @regression ──────────────────────────────────────────────────────────

  // ── a public view's grant reaches every component ───────────────────────
  //
  // A view declared `permissions: { public: true }` lets a signed-out visitor read its rows and
  // fields, whatever the table's own `read` says. A board, a calendar, a gallery, a chart or a KPI
  // on the same view is open to the visitor too. The grant is the VIEW's, so it applies to every
  // data component bound to it.

  test(
    'APP-PAGES-DATA-BINDING-VIEW-OR-TABLE-019: a signed-out visitor sees a board bound to a public view, with the view’s records only',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: tasks only members read, a public `open_tasks` view, and a page
      // with no access rule placing a board on that view
      await startServerWithSchema(publicViewAppWith(kanbanOver(VIEW_BINDING)))
      await executeQuery(TASK_ROWS)

      // WHEN: a visitor with no account opens the page
      await page.goto('/tasks')
      await expectVisitorReadsPublicGrid(page)

      // THEN: the board lays out the open tasks, and not the archived one
      const board = page.locator('[data-component="kanban"]')
      await expect(board.getByText('Book the venue')).toBeVisible()
      await expect(board.getByText('Print the flyers')).toBeVisible()
      await expect(board.getByText(ARCHIVED)).toHaveCount(0)
    }
  )

  test(
    'APP-PAGES-DATA-BINDING-VIEW-OR-TABLE-020: a signed-out visitor sees a calendar bound to a public view, with the view’s records only',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: the same private tasks and public view, with a month calendar
      // placing each task on its due date
      await startServerWithSchema(publicViewAppWith(calendarOver(VIEW_BINDING)))
      await executeQuery(TASK_ROWS)

      // WHEN: a visitor with no account opens the page on this month
      await page.goto('/tasks')
      await expectVisitorReadsPublicGrid(page)

      // THEN: the open tasks are on the calendar, the archived one is not
      const calendar = page.locator('[data-component="event-calendar"]')
      await expect(calendar.getByText('Book the venue')).toBeVisible()
      await expect(calendar.getByText('Print the flyers')).toBeVisible()
      await expect(calendar.getByText(ARCHIVED)).toHaveCount(0)
    }
  )

  test(
    'APP-PAGES-DATA-BINDING-VIEW-OR-TABLE-021: a signed-out visitor sees a gallery bound to a public view, one card per record it returns',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: the private tasks and their public view, drawn as a gallery
      await startServerWithSchema(publicViewAppWith(galleryOver(VIEW_BINDING)))
      await executeQuery(TASK_ROWS)

      // WHEN: a visitor with no account opens the page
      await page.goto('/tasks')
      await expectVisitorReadsPublicGrid(page)

      // THEN: three cards, earliest due date first, none for the archived task
      const gallery = page.locator('[data-component="gallery"]')
      const titles = gallery.locator('h3')
      await expect(titles).toHaveCount(3)
      await expect(titles.first()).toHaveText('Book the venue')
      await expect(gallery.getByText(ARCHIVED)).toHaveCount(0)
    }
  )

  test(
    'APP-PAGES-DATA-BINDING-VIEW-OR-TABLE-022: a signed-out visitor sees a list bound to a public view, one item per record it returns',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: the private tasks and their public view, drawn as a list
      await startServerWithSchema(publicViewAppWith(listOver(VIEW_BINDING)))
      await executeQuery(TASK_ROWS)

      // WHEN: a visitor with no account opens the page
      await page.goto('/tasks')
      await expectVisitorReadsPublicGrid(page)

      // THEN: three items in the view's order, none for the archived task
      const items = page.locator('#task-list li[data-list-item]')
      await expect(items).toHaveCount(3)
      await expect(items.first().locator('[data-list-title]')).toHaveText('Book the venue')
      await expect(page.locator('#task-list').getByText(ARCHIVED)).toHaveCount(0)
    }
  )

  test(
    'APP-PAGES-DATA-BINDING-VIEW-OR-TABLE-029: a list bound to a public view is drawn by the server, so a visitor whose browser runs no script reads the view’s items, in its order, with none of the fields it leaves out',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, browser, startServerWithSchema, executeQuery }) => {
      // GIVEN: the private tasks and their public view, drawn as a list
      await startServerWithSchema(publicViewAppWith(listOver(VIEW_BINDING)))
      await executeQuery(TASK_ROWS)
      await page.goto('/tasks')
      await expectVisitorReadsPublicGrid(page)

      // WHEN: a visitor whose browser runs no script opens the page
      const noScript = await browser.newContext({
        baseURL: new URL(page.url()).origin,
        javaScriptEnabled: false,
      })
      const still = await noScript.newPage()
      await still.goto('/tasks')

      // THEN: the list shows the view's three tasks, in the view's order
      const titles = still.locator('[data-island="list"] li [data-list-title]')
      await expect(titles).toHaveText(['Book the venue', 'Draft the brief', 'Print the flyers'])

      // AND: none of the archived task the view leaves out
      await expect(still.locator('[data-island="list"]').getByText(ARCHIVED)).toHaveCount(0)

      // AND: the served page carries no value of a field the view does not show
      const served = await (await still.request.get('/tasks')).text()
      expect(served).toContain('Book the venue')
      expect(served).not.toContain('Bo Lindqvist')
      expect(served).not.toContain('Ana Ruiz')
      await noScript.close()
    }
  )

  test(
    'APP-PAGES-DATA-BINDING-VIEW-OR-TABLE-030: a list bound to a view the visitor may not read is drawn for a member who may, and serves the visitor no item',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedMember }) => {
      // GIVEN: the private tasks, whose open_tasks view is NOT public, drawn as a list
      await startServerWithSchema({
        name: 'project-desk',
        auth: { strategies: [{ type: 'emailAndPassword' as const }] as const },
        tables: [{ ...privateTasksTable, views: [tasksTable.views[0]] }],
        pages: [
          {
            name: 'tasks',
            path: '/tasks',
            meta: { lang: 'en-US', title: 'Tasks', description: 'Project tasks' },
            components: [listOver(VIEW_BINDING)],
          },
        ],
      })
      await executeQuery(TASK_ROWS)

      // WHEN: a visitor with no account requests the page
      const asVisitor = await (await page.request.get('/tasks')).text()

      // THEN: the served page holds none of the tasks
      for (const title of ['Book the venue', 'Draft the brief', 'Print the flyers', ARCHIVED]) {
        expect(asVisitor).not.toContain(title)
      }

      // WHEN: a member, who may read the view, requests the same page
      await createAuthenticatedMember({ email: 'bo.lindqvist@project-desk.example' })
      const viaApi = await page.request.get('/api/tables/tasks/views/open_tasks/records')
      expect(viaApi.status(), 'the member reads the view through the records API').toBe(200)
      expect(await viaApi.text()).toContain('Book the venue')
      const asMember = await (await page.request.get('/tasks')).text()

      // THEN (control): the served page draws the view's tasks for her, so the
      // visitor's empty page is the gate, not a list the server never draws
      expect(asMember).toContain('Book the venue')
      expect(asMember).toContain('Print the flyers')
      expect(asMember).not.toContain(ARCHIVED)
    }
  )

  test(
    'APP-PAGES-DATA-BINDING-VIEW-OR-TABLE-031: a paged list bound to a view keeps its way to the next page and counts every record the view returns from the moment it shows the page the server drew, before its own read answers',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: the three open tasks, on two lists bound to `open_tasks` with a
      // two-record page — one reaching the rest with a Load more control, one
      // by scrolling, announcing how many are loaded — and, as the control,
      // the same paged list bound to the table with the view's own rule
      await startServerWithSchema(pagedViewListsApp)
      await executeQuery(TASK_ROWS)

      // AND: every read the lists make in the browser is held, so what shows
      // is the page the server drew and nothing the browser read (a list of
      // plain values takes that page as its first read and reads it again on
      // no load, APP-LIST-ITEM-LAYOUT-013)
      const held = await holdTaskReads(page)

      // WHEN: a reader opens the page, and the lists have mounted
      await page.goto('/tasks')
      await waitForIslandReady(page)

      // THEN (control): the table-bound list shows its two records and keeps
      // its Load more control while its read is held
      const tableList = page.locator('#table-paged')
      await expect(tableList.locator('li[data-list-item]')).toHaveCount(2)
      await expect(tableList.getByRole('button', { name: /load more/i })).toBeVisible()

      // AND: the view-bound list shows the view's first two records, and its
      // Load more control is already there
      const buttonList = page.locator('#view-paged-button')
      await expect(buttonList.locator('li [data-list-title]')).toHaveText([
        'Book the venue',
        'Draft the brief',
      ])
      const loadMore = buttonList.getByRole('button', { name: /load more/i })
      await expect(loadMore).toBeVisible()

      // AND: the scrolling list counts the view's three records, not its page of two
      const infiniteList = page.locator('#view-paged-infinite')
      await expect(infiniteList.locator('li[data-list-item]')).toHaveCount(2)
      await expect(infiniteList.getByRole('status')).toHaveText('2 of 3 loaded')

      // WHEN: any read a list made answers, and the reader asks for more
      held.release()
      await expect(loadMore).toBeEnabled()
      await loadMore.click()

      // THEN: the third open task joins the two, and nothing offers more
      await expect(buttonList.locator('li [data-list-title]')).toHaveText([
        'Book the venue',
        'Draft the brief',
        'Print the flyers',
      ])
      await expect(loadMore).toHaveCount(0)
    }
  )

  test(
    'APP-PAGES-DATA-BINDING-VIEW-OR-TABLE-032: a list inside a container, or wrapped twice, is drawn by the server as it is at the top of the page, for exactly the reader its binding admits',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, browser, startServerWithSchema, executeQuery, createAuthenticatedMember }) => {
      // GIVEN: the tasks, a list on the `open_tasks` view at the top of the
      // page and the same list inside a container, and a list on the table,
      // with the view's rule written as its own, inside a flex inside a card
      await startServerWithSchema(wrappedListsApp)
      await executeQuery(TASK_ROWS)
      await page.goto('/tasks')

      // WHEN: a visitor whose browser runs no script opens the page
      const noScript = await browser.newContext({
        baseURL: new URL(page.url()).origin,
        javaScriptEnabled: false,
      })
      const still = await noScript.newPage()
      await still.goto('/tasks')

      // THEN (control): the view-bound list at the top of the page is drawn
      await expect(still.locator('#view-top li [data-list-title]')).toHaveText(OPEN_IN_VIEW_ORDER)

      // AND: the list inside the container reads the view's items, in its
      // order, with no loading placeholder in their place
      await expect(still.locator('#view-in-container li [data-list-title]')).toHaveText(
        OPEN_IN_VIEW_ORDER
      )
      await expect(still.locator('#view-in-container [data-slot="skeleton"]')).toHaveCount(0)

      // AND: so does the table-bound list two wrappers down, and neither
      // draws the archived task
      await expect(still.locator('#table-two-deep li [data-list-title]')).toHaveText(
        OPEN_IN_VIEW_ORDER
      )
      await expect(still.locator('#view-in-container').getByText(ARCHIVED)).toHaveCount(0)
      await expect(still.locator('#table-two-deep').getByText(ARCHIVED)).toHaveCount(0)
      await noScript.close()

      // GIVEN: the private tasks, whose view is not public, listed inside a container
      await startServerWithSchema(gatedWrappedListApp, { freshDatabase: true })
      await executeQuery(TASK_ROWS)

      // WHEN: a visitor with no account requests the page
      const asVisitor = await (await page.request.get('/tasks')).text()

      // THEN: the served page holds none of the tasks
      for (const title of [...OPEN_IN_VIEW_ORDER, ARCHIVED]) {
        expect(asVisitor).not.toContain(title)
      }

      // WHEN: a member, who may read the view, requests the same page
      await createAuthenticatedMember({ email: 'bo.lindqvist@project-desk.example' })
      const asMember = await (await page.request.get('/tasks')).text()

      // THEN: the server draws the view's tasks for her inside the container
      expect(asMember).toContain('Book the venue')
      expect(asMember).toContain('Print the flyers')
      expect(asMember).not.toContain(ARCHIVED)
    }
  )

  test(
    'APP-PAGES-DATA-BINDING-VIEW-OR-TABLE-033: a page requested with an API key draws a view-bound list for the key’s owner, as it draws it for her signed-in browser',
    { tag: ['@spec', '@domain:pages'] },
    async ({
      request,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedMember,
      createApiKey,
    }) => {
      // GIVEN: the private tasks, whose `open_tasks` view only members read,
      // listed inside a container, in an app that issues API keys
      await startServerWithSchema({
        ...gatedWrappedListApp,
        auth: { ...gatedWrappedListApp.auth, apiKeys: true },
      })
      await executeQuery(TASK_ROWS)

      // AND: a member, and an API key of hers for the reporting script she runs
      await createAuthenticatedMember({ email: 'bo.lindqvist@project-desk.example' })
      const { key } = await createApiKey({ name: 'weekly-report' })
      const origin = new URL((await request.get('/tasks')).url()).origin

      // AND (CONTROL): a client holding nothing gets no task
      const bare = await playwrightRequest.newContext({ baseURL: origin })
      const asVisitor = await (await bare.get('/tasks')).text()
      expect(asVisitor).not.toContain('Book the venue')

      // WHEN: the script requests the page with her key and no cookie
      const asKey = await bare.get('/tasks', { headers: { 'x-api-key': key } })

      // THEN: the page is served for her
      expect(asKey.status()).toBe(200)

      // AND: the view-bound list holds the view's tasks, as for her browser,
      // and not the archived one
      const html = await asKey.text()
      expect(html).toContain('Book the venue')
      expect(html).toContain('Print the flyers')
      expect(html).not.toContain(ARCHIVED)
      await bare.dispose()
    }
  )

  // ── a view is a boundary on every road (035..043) ──────────────────────────

  test(
    'APP-PAGES-DATA-BINDING-VIEW-OR-TABLE-035: a list bound to a public view and drawn from its row template shows a visitor, and a member who reads the whole table, the view’s rows in its order and never a row the view leaves out',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedMember }) => {
      // GIVEN: the private tasks, their public `open_tasks` view drawn as a
      // catalogue, each task through a `children` row template
      await startServerWithSchema(privateTasksPageWith([rowListOver('task-rows', VIEW_BINDING)]))
      await executeQuery(TASK_ROWS_AT_IDS)

      // AND (control): a visitor reads the view through its own records route
      const viaView = await page.request.get('/api/tables/tasks/views/open_tasks/records')
      expect(viaView.status()).toBe(200)

      // WHEN: a visitor with no account opens the page
      await page.goto('/tasks')

      // THEN: one row per task the view returns, in the view's order, and no empty state
      await expect
        .poll(() => rowsOf(page, 'task-rows'))
        .toEqual(OPEN_IN_VIEW_ORDER.map((title) => `ROW ${title}`))
      await expect(page.getByTestId('task-rows')).not.toContainText('No open task')

      // AND: the archived task the view leaves out is nowhere on the page
      expect(await page.content()).not.toContain(ARCHIVED)

      // GIVEN: a member, who reads every task on the table, the archived one included
      await createAuthenticatedMember(CARLA)
      expect(await (await page.request.get('/api/tables/tasks/records')).text()).toContain(ARCHIVED)

      // WHEN: she opens the same page
      await page.goto('/tasks')

      // THEN: she is drawn the view's three rows too, and never the archived task
      await expect
        .poll(() => rowsOf(page, 'task-rows'))
        .toEqual(OPEN_IN_VIEW_ORDER.map((title) => `ROW ${title}`))
      expect(await page.content()).not.toContain(ARCHIVED)
    }
  )

  test(
    'APP-PAGES-DATA-BINDING-VIEW-OR-TABLE-036: a list reading one record through a public view, by a row or an item template, draws the record its address names, and a record the view leaves out answers as missing, for a visitor and a member alike',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedMember }) => {
      // GIVEN: a task's own page, `/tasks/:id`, holding two lists that read the
      // task its address names through the public `open_tasks` view: one by a
      // `children` row template, one by an item template
      await startServerWithSchema({
        ...privateTasksPageWith([]),
        pages: [
          {
            name: 'task',
            path: '/tasks/:id',
            meta: { lang: 'en-US', title: 'Task', description: 'One task' },
            components: [
              rowListOver('the-task', { ...VIEW_BINDING, mode: 'single', param: 'id' }),
              titleListOver('the-task-item', { ...VIEW_BINDING, mode: 'single', param: 'id' }),
            ],
          },
        ],
      })
      await executeQuery(TASK_ROWS_AT_IDS)

      // WHEN: a visitor with no account opens an open task's page
      await page.goto('/tasks/102')

      // THEN: both lists draw that task, read through the view
      await expect(page.getByTestId('the-task')).toHaveText('ROW Book the venue')
      await expect(page.locator('#the-task-item [data-list-title]')).toHaveText('Book the venue')

      // WHEN: she asks for the archived task, which the view leaves out
      const archived = await page.request.get(`/tasks/${ARCHIVED_ID}`)

      // THEN: the page answers as for a task that does not exist, and holds none of it
      expect(archived.status()).toBe(404)
      expect(await archived.text()).not.toContain(ARCHIVED)

      // GIVEN: a member, who reads the archived task on the table
      await createAuthenticatedMember(CARLA)
      const onTable = await page.request.get(`/api/tables/tasks/records/${ARCHIVED_ID}`)
      expect(onTable.status(), 'the member reads the archived task on the table').toBe(200)

      // WHEN: she asks for the archived task's page
      const asMember = await page.request.get(`/tasks/${ARCHIVED_ID}`)

      // THEN: the view still leaves it out: the same missing page, none of the task
      expect(asMember.status()).toBe(404)
      expect(await asMember.text()).not.toContain(ARCHIVED)

      // AND (control): an open task's page draws it for her
      await page.goto('/tasks/102')
      await expect(page.getByTestId('the-task')).toHaveText('ROW Book the venue')
      await expect(page.locator('#the-task-item [data-list-title]')).toHaveText('Book the venue')
    }
  )

  test(
    'APP-PAGES-DATA-BINDING-VIEW-OR-TABLE-037: a filter channel narrows a view-bound list drawn from its row template within the view’s rows, and never adds a row the view leaves out, for a member who reads the whole table',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedMember }) => {
      // GIVEN: the private tasks, a stage filter bar publishing on `tasks-filter`,
      // and a catalogue of the `open_tasks` view listening on that channel
      await startServerWithSchema(
        privateTasksPageWith([STAGE_BAR, rowListOver('task-rows', VIEW_ON_CHANNEL)])
      )
      await executeQuery(TASK_ROWS_AT_IDS)

      // AND: a member, who reads every task on the table, the archived one included
      await createAuthenticatedMember(CARLA)
      expect(await (await page.request.get('/api/tables/tasks/records')).text()).toContain(ARCHIVED)

      // WHEN: she opens the page with no condition on the channel
      await page.goto('/tasks')

      // THEN: the catalogue holds the view's three open tasks, not the archived one
      await expect
        .poll(() => rowsOf(page, 'task-rows'))
        .toEqual(OPEN_IN_VIEW_ORDER.map((title) => `ROW ${title}`))

      // WHEN: she opens the address narrowing the channel to the tasks in progress
      await page.goto(tasksAtStage('doing'))

      // THEN: the channel narrows the view's rows to the one task in progress
      await expect.poll(() => rowsOf(page, 'task-rows')).toEqual(['ROW Book the venue'])

      // WHEN: she opens the address naming the cancelled stage, which only the
      // archived task holds
      await page.goto(tasksAtStage('cancelled'))

      // THEN: the catalogue shows its empty state, and the archived task never appears
      await expect(page.getByTestId('task-rows')).toContainText('No open task')
      await expect(page.getByTestId('task-rows').getByText(/^ROW /)).toHaveCount(0)
      expect(await page.content()).not.toContain(ARCHIVED)
    }
  )

  test(
    'APP-PAGES-DATA-BINDING-VIEW-OR-TABLE-038: a row template naming a field the view leaves out prints nothing of it, even for a member who reads that field on the table',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedMember }) => {
      // GIVEN: a catalogue of `open_tasks` whose row template also names the
      // task's owner, a field the view leaves out
      await startServerWithSchema(
        privateTasksPageWith([
          rowListOver('task-rows', VIEW_BINDING, 'ROW $record.title by $record.owner'),
        ])
      )
      await executeQuery(TASK_ROWS_AT_IDS)

      // AND: a member, who reads each task's owner on the table
      await createAuthenticatedMember(CARLA)
      expect(await (await page.request.get('/api/tables/tasks/records')).text()).toContain(
        'Bo Lindqvist'
      )

      // WHEN: she opens the page
      await page.goto('/tasks')

      // THEN: each of the view's tasks is drawn, by its title
      const rows = page.getByTestId('task-rows').getByRole('listitem')
      await expect(rows).toHaveCount(OPEN_IN_VIEW_ORDER.length)
      await expect(rows.first()).toContainText('ROW Book the venue by')

      // AND: no owner is printed, neither as a value nor as the unfilled placeholder
      const html = await page.content()
      for (const owner of OWNERS) expect(html).not.toContain(owner)
      await expect(page.getByTestId('task-rows')).not.toContainText('$record')
    }
  )

  test(
    'APP-PAGES-DATA-BINDING-VIEW-OR-TABLE-039: in an app with no sign-in, a view-bound list drawn from its row template and narrowed by a filter channel shows only the view’s rows',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: the tasks in an app with no `auth` block, which every reader may
      // read, a stage filter bar, and a catalogue of `open_tasks` on its channel
      await startServerWithSchema(
        appWithEach([STAGE_BAR, rowListOver('task-rows', VIEW_ON_CHANNEL)])
      )
      await executeQuery(TASK_ROWS_AT_IDS)

      // AND (control): the table itself serves the archived task to anyone
      expect(await (await page.request.get('/api/tables/tasks/records')).text()).toContain(ARCHIVED)

      // WHEN: a reader opens the page
      await page.goto('/tasks')

      // THEN: the catalogue holds the view's three open tasks only
      await expect
        .poll(() => rowsOf(page, 'task-rows'))
        .toEqual(OPEN_IN_VIEW_ORDER.map((title) => `ROW ${title}`))
      expect(await page.content()).not.toContain(ARCHIVED)

      // WHEN: she opens the address naming the cancelled stage, which only the
      // archived task holds
      await page.goto(tasksAtStage('cancelled'))

      // THEN: the empty state, and still never the archived task
      await expect(page.getByTestId('task-rows')).toContainText('No open task')
      await expect(page.getByTestId('task-rows').getByText(/^ROW /)).toHaveCount(0)
      expect(await page.content()).not.toContain(ARCHIVED)
    }
  )

  test(
    'APP-PAGES-DATA-BINDING-VIEW-OR-TABLE-040: a page reading its record through a public view loads, shows a visitor the record its address names with the view’s fields only, and answers 404 for a record the view leaves out, to a member too',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedMember }) => {
      // GIVEN: a task's own page whose `dataSource` reads the task its address
      // names through the public `open_tasks` view: the config loads
      await startServerWithSchema(taskPageThroughView('public'))
      await executeQuery(TASK_ROWS_AT_IDS)

      // WHEN: a visitor with no account opens an open task's page
      const asVisitor = await page.request.get('/tasks/102')

      // THEN: the page is served with the task's title and stage
      expect(asVisitor.status()).toBe(200)
      await page.goto('/tasks/102')
      await expect(page.getByRole('heading', { level: 1 })).toHaveText('TASK Book the venue')
      await expect(page.getByText('Stage: doing')).toBeVisible()

      // AND: its owner, a field the view leaves out, prints nothing
      await expect(page.getByText(/^Owner:/)).not.toContainText('Bo Lindqvist')
      await expect(page.getByText(/^Owner:/)).not.toContainText('$record')

      // WHEN: she asks for the archived task's page
      const archived = await page.request.get(`/tasks/${ARCHIVED_ID}`)

      // THEN: 404, holding none of it
      expect(archived.status()).toBe(404)
      expect(await archived.text()).not.toContain(ARCHIVED)

      // GIVEN: a member, who reads the archived task and every owner on the table
      await createAuthenticatedMember(CARLA)
      const onTable = await page.request.get(`/api/tables/tasks/records/${ARCHIVED_ID}`)
      expect(onTable.status(), 'the member reads the archived task on the table').toBe(200)

      // WHEN: she asks for the archived task's page
      const asMember = await page.request.get(`/tasks/${ARCHIVED_ID}`)

      // THEN: the view still leaves it out: 404, none of it
      expect(asMember.status()).toBe(404)
      expect(await asMember.text()).not.toContain(ARCHIVED)

      // AND: an open task's page still prints no owner for her
      const openForMember = await (await page.request.get('/tasks/102')).text()
      expect(openForMember).toContain('TASK Book the venue')
      expect(openForMember).not.toContain('Bo Lindqvist')
    }
  )

  test(
    'APP-PAGES-DATA-BINDING-VIEW-OR-TABLE-041: a page reading its record through a view only members may read answers 404 to a visitor and draws the record for a member',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedMember }) => {
      // GIVEN: the task's page reading through `open_tasks`, which is NOT public:
      // only the table's readers, members and admins, read it
      await startServerWithSchema(taskPageThroughView('members'))
      await executeQuery(TASK_ROWS_AT_IDS)

      // WHEN: a visitor with no account asks for an open task's page
      const asVisitor = await page.request.get('/tasks/102')

      // THEN: 404, as for a task that does not exist, holding none of it
      expect(asVisitor.status()).toBe(404)
      expect(await asVisitor.text()).not.toContain('Book the venue')

      // WHEN: a member, who may read the view, asks for the same page
      await createAuthenticatedMember(CARLA)
      const viaView = await page.request.get('/api/tables/tasks/views/open_tasks/records')
      expect(viaView.status(), 'the member reads the view through its records route').toBe(200)
      const asMember = await page.request.get('/tasks/102')

      // THEN: the page draws the task for her
      expect(asMember.status()).toBe(200)
      expect(await asMember.text()).toContain('TASK Book the venue')

      // AND: the archived task, which the view leaves out, is still 404 for her
      expect((await page.request.get(`/tasks/${ARCHIVED_ID}`)).status()).toBe(404)
    }
  )

  test(
    'APP-PAGES-DATA-BINDING-VIEW-OR-TABLE-042: a page binding that names a view its table does not declare, or repeats the view’s filter, is refused, naming the view',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema }) => {
      const app = taskPageThroughView('public')
      const withBinding = (dataSource: {
        readonly table: string
        readonly view: string
        readonly mode: 'single'
        readonly param: string
        readonly filter?: readonly { field: string; operator: 'eq'; value: string }[]
      }) => ({
        ...app,
        pages: app.pages.map((taskPage) => ({ ...taskPage, dataSource })),
      })

      // GIVEN/WHEN: the task's page bound to a view the tasks table does not declare
      // THEN: the config is refused, naming the view and the ones there are
      await expect(
        startServerWithSchema(
          withBinding({
            table: 'tasks',
            view: 'closed_tasks',
            mode: 'single' as const,
            param: 'id',
          })
        )
      ).rejects.toThrow(/View 'closed_tasks' not found on table 'tasks'\. Available: open_tasks/)

      // AND: a page binding that writes its own filter beside the view is refused,
      // naming the view the filter belongs on
      await expect(
        startServerWithSchema(
          withBinding({
            ...VIEW_BINDING,
            mode: 'single' as const,
            param: 'id',
            filter: [{ field: 'owner', operator: 'eq' as const, value: 'Ana Ruiz' }],
          })
        )
      ).rejects.toThrow(/dataSource\.filter: the view 'open_tasks' owns the filter/)

      // AND (control): the same page bound to the declared view loads
      await startServerWithSchema(app)
    }
  )

  test(
    'APP-PAGES-DATA-BINDING-VIEW-OR-TABLE-043: a signed-out visitor sees a tree bound to a public view, nesting only the records the view keeps',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a document library whose folders only members read, with a
      // public view of the live folders, drawn as a tree
      await startServerWithSchema(folderLibraryApp)
      await executeQuery(FOLDER_ROWS)

      // AND (control): a visitor reads the view through its own records route
      const viaView = await page.request.get('/api/tables/folders/views/live_folders/records')
      expect(viaView.status()).toBe(200)

      // WHEN: she opens the library
      await page.goto('/library')

      // THEN: the tree's one root is the live Clients folder, holding Acme
      const tree = page.getByRole('tree', { name: 'Folders' })
      await expect(tree.locator('[role="treeitem"][aria-level="1"]')).toHaveText([/^Clients/])
      await expect(tree.getByRole('treeitem', { name: /^Acme/ })).toHaveAttribute('aria-level', '2')

      // AND: the archived folder the view leaves out is not in it
      await expect(tree.getByRole('treeitem', { name: /^Archive/ })).toHaveCount(0)
    }
  )

  test(
    'APP-PAGES-DATA-BINDING-VIEW-OR-TABLE-044: a page whose own binding addresses its record through a view by a field the view leaves out is refused, naming the view and the field',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema }) => {
      // GIVEN/WHEN: `/tasks/:slug` reads its task through `open_tasks` by the
      // slug, a field that view leaves out, so no address could ever name a task
      // THEN: the config is refused, naming the view and the field, and saying how to fix it
      await expect(startServerWithSchema(slugPagesOnly(false, 'page'))).rejects.toThrow(
        /the view 'open_tasks' leaves out 'slug'[\s\S]*Add 'slug' to the view's fields/
      )

      // AND (control): the same page loads once the view serves the slug
      await startServerWithSchema(slugPagesOnly(true, 'page'))
    }
  )

  test(
    'APP-PAGES-DATA-BINDING-VIEW-OR-TABLE-045: a component in single mode addressing its record through a view by a field the view leaves out is refused at validate and at start, naming the view and the field, and starts once the view serves it',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema }) => {
      for (const servesSlug of [false, true]) {
        // GIVEN: `/task-lists/:slug`, whose list reads its task through
        // `open_tasks` by the slug, with the view leaving the slug out or serving it
        const configPath = await createTempConfigFile(
          JSON.stringify(slugPagesOnly(servesSlug, 'list')),
          'json'
        )
        try {
          // WHEN: the config is validated
          const result = await captureCliCommand('validate', [configPath])
          const output = `${result.stdout}\n${result.stderr}`

          if (servesSlug) {
            // THEN (control): a view serving the slug validates, with nothing to say
            expect(result.exitCode, output).toBe(0)
            expect(output).not.toContain('leaves out')
          } else {
            // THEN: a view leaving it out is refused, naming the view and the
            // field and saying how to fix it, as a page's own binding is
            expect(result.exitCode, output).not.toBe(0)
            expect(output).toContain("the view 'open_tasks' leaves out 'slug'")
            expect(output).toContain("Add 'slug' to the view's fields")
            expect(output).not.toMatch(/Warning:.*leaves out/)
          }
        } finally {
          await cleanupTempConfigFile(configPath)
        }
      }

      // WHEN: the app is started with the view leaving the slug out
      // THEN: the start is refused with the same sentence
      await expect(startServerWithSchema(slugPagesOnly(false, 'list'))).rejects.toThrow(
        /the view 'open_tasks' leaves out 'slug'[\s\S]*Add 'slug' to the view's fields/
      )

      // AND (control): the app starts once the view serves the slug
      await startServerWithSchema(slugPagesOnly(true, 'list'), { freshDatabase: true })
    }
  )

  test(
    'APP-PAGES-DATA-BINDING-VIEW-OR-TABLE-046: a visitor opens a record by its slug through a public view that serves the slug, on a page and in a list reading one record, and a slug the view leaves out answers 404',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: the private tasks, their public `open_tasks` view serving each
      // open task's slug, and a task's page and a task's list addressed by it
      await startServerWithSchema(slugPagesApp(true))
      await executeQuery(SLUGGED_TASK_ROWS)

      // AND (control): a visitor reads the slug through the view's own records route
      const viaView = await page.request.get('/api/tables/tasks/views/open_tasks/records')
      expect(viaView.status()).toBe(200)
      expect(await viaView.text()).toContain('book-the-venue')

      // WHEN: a visitor with no account opens an open task by its slug
      // THEN: the page reading it by its own binding draws it
      const onPage = await page.request.get('/tasks/book-the-venue')
      expect(onPage.status()).toBe(200)
      expect(await onPage.text()).toContain('TASK Book the venue')

      // AND: the list reading it in single mode draws it too
      await page.goto('/task-lists/book-the-venue')
      await expect(page.getByTestId('the-task')).toHaveText('ROW Book the venue')

      // WHEN: she asks for the archived task's slug, or one no task holds
      // THEN: both roads answer 404, holding nothing of the archived task
      for (const path of [
        '/tasks/retire-the-old-landing-page',
        '/task-lists/retire-the-old-landing-page',
        '/tasks/no-such-task',
        '/task-lists/no-such-task',
      ]) {
        const missing = await page.request.get(path)
        expect(missing.status(), path).toBe(404)
        expect(await missing.text(), path).not.toContain(ARCHIVED)
      }
    }
  )

  test(
    'APP-PAGES-DATA-BINDING-VIEW-OR-TABLE-023: a signed-out visitor sees a chart bound to a public view, plotting only the view’s records',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: the private tasks and their public view, counted per stage in a
      // bar chart
      await startServerWithSchema(publicViewAppWith(chartOver(VIEW_BINDING)))
      await executeQuery(TASK_ROWS)

      // WHEN: a visitor with no account opens the page
      await page.goto('/tasks')
      await expectVisitorReadsPublicGrid(page)

      // THEN: the open tasks' stages are plotted, and `cancelled` — the
      // archived task's only stage — is not
      const chart = page.locator('[data-component="chart"] svg')
      await expect(chart).toContainText('todo')
      await expect(chart).toContainText('doing')
      await expect(chart).not.toContainText('cancelled')
    }
  )

  test(
    'APP-PAGES-DATA-BINDING-VIEW-OR-TABLE-024: a signed-out visitor sees a KPI bound to a public view, totalling only the view’s records',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: the private tasks and their public view, with a KPI summing the
      // estimate
      await startServerWithSchema(publicViewAppWith(kpiOver(VIEW_BINDING)))
      await executeQuery(TASK_ROWS)

      // WHEN: a visitor with no account opens the page
      await page.goto('/tasks')
      await expectVisitorReadsPublicGrid(page)

      // THEN: the card shows its figure — the open tasks' 3 + 5 + 2 = 10, not
      // the table's 18 — rather than its label alone
      const kpi = page.locator('[data-component="kpi"]')
      await expect(kpi).toContainText('Points planned')
      await expect(kpi).toContainText('10')
      await expect(kpi).not.toContainText('18')
    }
  )

  // ── a view's grouping, drawn by a list and a gallery ─────────────────────
  //
  // A view's `groupBy` is the view's, so every data component bound to it
  // draws the groups, as the grid does. A list and
  // a gallery draw them as headers carrying the group's value and its count,
  // in the order the view's `groupBy.direction` gives, with the records the
  // grouping field leaves empty in one last group. Group markup follows the
  // grid's: `[data-group-header]` carries `data-group` (the value, `''` for the
  // empty group) and a `[data-group-count]`; the header is the control that
  // opens and closes its group, so it reports `aria-expanded`.

  test(
    'APP-PAGES-DATA-BINDING-VIEW-OR-TABLE-025: a list bound to a grouped view draws a header per group with its count, in the view’s group order, the records with no value in one last group, and each group’s records in the view’s sort',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a course's lessons, a view grouping them by section, and a page
      // with a list on that view beside a list bound to the table itself
      await startServerWithSchema(
        courseAppWith([
          lessonListOver('lessons-by-section', { table: 'lessons', view: 'by_section' }),
          lessonListOver('lessons-flat', { table: 'lessons' }),
        ])
      )
      await executeQuery(LESSON_ROWS)

      // WHEN: a reader opens the course page
      await page.goto('/course')
      const grouped = page.locator('#lessons-by-section')

      // THEN: one header per section, sections ascending, the lesson with no
      // section in a final group, each header counting its own lessons
      await expect(grouped.locator('[data-group-header]')).toHaveCount(4)
      expect(await groupHeadersOf(grouped)).toEqual([
        { value: 'Basics', count: '2' },
        { value: 'Practice', count: '3' },
        { value: 'Wrap-up', count: '1' },
        { value: '', count: '1' },
      ])

      // AND: the final group's heading is a neutral word, never a raw empty
      // value spelled out
      const unsectioned = grouped.locator('[data-group-header][data-group=""]')
      await expect(unsectioned).not.toHaveText(/^\s*\d*\s*$/)
      await expect(unsectioned).not.toContainText(/null|undefined/)

      // AND: inside a group, the lessons follow the view's sort by position
      const practice = grouped.locator('[data-group="Practice"]:not([data-group-header])')
      await expect(practice.locator('[data-list-title]')).toHaveText([
        'Bind a table',
        'Group a list',
        'Ship it',
      ])

      // AND (control): the list bound to the table itself draws every lesson
      // and no group header
      const flat = page.locator('#lessons-flat')
      await expect(flat.locator('li[data-list-item]')).toHaveCount(7)
      await expect(flat.locator('[data-group-header]')).toHaveCount(0)
    }
  )

  test(
    'APP-PAGES-DATA-BINDING-VIEW-OR-TABLE-026: a list bound to a view whose grouping is collapsed shows only the headers and their counts until the reader opens a group, and closes it again from its header',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: the same lessons, on a view whose groups start closed
      await startServerWithSchema(
        courseAppWith([
          lessonListOver('lessons-closed', { table: 'lessons', view: 'by_section_closed' }),
        ])
      )
      await executeQuery(LESSON_ROWS)

      // WHEN: a reader opens the course page
      await page.goto('/course')
      const list = page.locator('#lessons-closed')

      // THEN: four headers with their counts, and no lesson shown
      await expect(list.locator('[data-group-header]')).toHaveCount(4)
      expect((await groupHeadersOf(list)).map((group) => group.count)).toEqual(['2', '3', '1', '1'])
      await expect(list.getByText('Bind a table')).toBeHidden()
      const practice = list.locator('[data-group-header][data-group="Practice"]')
      await expect(practice).toHaveAttribute('aria-expanded', 'false')

      // WHEN: she opens the Practice section from its header
      await practice.click()

      // THEN: its three lessons show, and the other sections stay closed
      await expect(practice).toHaveAttribute('aria-expanded', 'true')
      await expect(list.getByText('Bind a table')).toBeVisible()
      await expect(list.getByText('Ship it')).toBeVisible()
      await expect(list.getByText('Install the tools')).toBeHidden()

      // WHEN: she presses the header again
      await practice.click()

      // THEN: the section closes
      await expect(practice).toHaveAttribute('aria-expanded', 'false')
      await expect(list.getByText('Bind a table')).toBeHidden()
    }
  )

  test(
    'APP-PAGES-DATA-BINDING-VIEW-OR-TABLE-027: a gallery bound to a grouped view draws its cards under a header per group, with its count, in the view’s group order',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: the lessons, on a view grouping them by section in DESCENDING
      // order, drawn as a gallery of cards
      await startServerWithSchema(
        courseAppWith([
          {
            type: 'gallery',
            props: { id: 'lesson-cards' },
            dataSource: { table: 'lessons', view: 'by_section_desc' },
            galleryCard: { children: [{ type: 'text', element: 'h3', content: '$record.title' }] },
          },
        ])
      )
      await executeQuery(LESSON_ROWS)

      // WHEN: a reader opens the course page
      await page.goto('/course')
      const gallery = page.locator('#lesson-cards')

      // THEN: the sections run from the last to the first, as the view says,
      // the lesson with no section still last, each header counting its cards
      await expect(gallery.locator('[data-group-header]')).toHaveCount(4)
      expect(await groupHeadersOf(gallery)).toEqual([
        { value: 'Wrap-up', count: '1' },
        { value: 'Practice', count: '3' },
        { value: 'Basics', count: '2' },
        { value: '', count: '1' },
      ])

      // AND: every card sits under its own section's header
      const basics = gallery.locator('[data-group="Basics"]:not([data-group-header])')
      await expect(basics.locator('[data-role="gallery-card"]')).toHaveCount(2)
      await expect(basics.locator('[data-role="gallery-card"]').first()).toContainText(
        'Install the tools'
      )
    }
  )

  test(
    'APP-PAGES-DATA-BINDING-VIEW-OR-TABLE-028: a signed-out visitor sees a gallery bound to a grouped public view over a table whose row rule keeps published rows, drawing only the published rows, under a header per group with its count',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a print shop's catalogue, readable only once published, on a grouped public view
      // WHEN: a visitor with no account opens the shop
      // THEN: one header per category, each counting only its published prints
      await expectVisitorGalleryThroughRowRule({ page, startServerWithSchema, executeQuery })
    }
  )

  test(
    'APP-PAGES-DATA-BINDING-VIEW-OR-TABLE-REGRESSION: one view feeds a grid, a board, a calendar, a gallery, a list, a chart and a KPI, and the table feeds the same components unnarrowed',
    { tag: ['@regression', '@domain:pages'] },
    async ({
      page,
      request,
      browser,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedMember,
      createApiKey,
    }) => {
      // Heavy by construction: some fifty steps over twenty-odd server boots, so it pins its own
      // budget (playwright.config.ts).
      test.setTimeout(360_000)

      await test.step('Setup: one page per binding, each holding every data component', async () => {
        await startServerWithSchema({
          name: 'project-desk',
          tables: [
            {
              ...tasksTable,
              permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
            },
          ],
          pages: [
            {
              name: 'open',
              path: '/open',
              meta: { lang: 'en-US', title: 'Open tasks', description: 'Open tasks' },
              components: componentsOver(VIEW_BINDING),
            },
            {
              name: 'all',
              path: '/all',
              meta: { lang: 'en-US', title: 'All tasks', description: 'Every task' },
              components: componentsOver({ table: 'tasks' }),
            },
          ],
        })
        await executeQuery(TASK_ROWS)
      })

      await test.step('APP-PAGES-DATA-BINDING-VIEW-OR-TABLE-001: a grid bound to a view shows the view’s rows, in its order', async () => {
        await page.goto('/open')
        const grid = page.locator('[data-island="table"]')
        await expect(grid.locator('tbody tr[data-row-id]').first()).toContainText('Book the venue')
        await expect(grid.getByText(ARCHIVED)).toHaveCount(0)
        await expect(grid.getByRole('columnheader', { name: /owner/i })).toHaveCount(0)
      })

      await test.step('APP-PAGES-DATA-BINDING-VIEW-OR-TABLE-003: a board bound to a view lays out only the view’s records', async () => {
        await expect(
          page.locator('[data-component="kanban"]').getByText('Print the flyers')
        ).toBeVisible()
        await expect(page.locator('[data-component="kanban"]').getByText(ARCHIVED)).toHaveCount(0)
      })

      await test.step('APP-PAGES-DATA-BINDING-VIEW-OR-TABLE-005: a calendar bound to a view places only the view’s records', async () => {
        await expect(
          page.locator('[data-component="event-calendar"]').getByText('Book the venue')
        ).toBeVisible()
        await expect(
          page.locator('[data-component="event-calendar"]').getByText(ARCHIVED)
        ).toHaveCount(0)
      })

      await test.step('APP-PAGES-DATA-BINDING-VIEW-OR-TABLE-007: a gallery bound to a view draws one card per record the view returns', async () => {
        await expect(page.locator('[data-component="gallery"] h3')).toHaveCount(3)
      })

      await test.step('APP-PAGES-DATA-BINDING-VIEW-OR-TABLE-009: a list bound to a view draws one item per record the view returns', async () => {
        await page.locator('#task-list').scrollIntoViewIfNeeded()
        await expect(page.locator('#task-list li[data-list-item]')).toHaveCount(3)
      })

      await test.step('APP-PAGES-DATA-BINDING-VIEW-OR-TABLE-011: a chart bound to a view plots only the view’s records', async () => {
        await page.locator('[data-component="chart"]').scrollIntoViewIfNeeded()
        await expect(page.locator('[data-component="chart"] svg')).toContainText('done')
        await expect(page.locator('[data-component="chart"] svg')).not.toContainText('cancelled')
      })

      await test.step('APP-PAGES-DATA-BINDING-VIEW-OR-TABLE-013: a KPI bound to a view totals only the view’s records', async () => {
        await page.locator('[data-component="kpi"]').scrollIntoViewIfNeeded()
        await expect(page.locator('[data-component="kpi"]')).toContainText('10')
      })

      await test.step('APP-PAGES-DATA-BINDING-VIEW-OR-TABLE-002: a grid bound directly to the table reads every row', async () => {
        await page.goto('/all')
        await expect(page.locator('[data-island="table"]').getByText(ARCHIVED)).toBeVisible()
      })

      await test.step('APP-PAGES-DATA-BINDING-VIEW-OR-TABLE-004: a board bound directly to the table lays out every record', async () => {
        await expect(page.locator('[data-component="kanban"]').getByText(ARCHIVED)).toBeVisible()
      })

      await test.step('APP-PAGES-DATA-BINDING-VIEW-OR-TABLE-006: a calendar bound directly to the table places every record', async () => {
        await expect(
          page.locator('[data-component="event-calendar"]').getByText(ARCHIVED)
        ).toBeVisible()
      })

      await test.step('APP-PAGES-DATA-BINDING-VIEW-OR-TABLE-008: a gallery bound directly to the table draws every card', async () => {
        await expect(page.locator('[data-component="gallery"] h3')).toHaveCount(4)
      })

      await test.step('APP-PAGES-DATA-BINDING-VIEW-OR-TABLE-010: a list bound directly to the table draws every item', async () => {
        await page.locator('#task-list').scrollIntoViewIfNeeded()
        await expect(page.locator('#task-list li[data-list-item]')).toHaveCount(4)
      })

      await test.step('APP-PAGES-DATA-BINDING-VIEW-OR-TABLE-012: a chart bound directly to the table plots every record', async () => {
        await page.locator('[data-component="chart"]').scrollIntoViewIfNeeded()
        await expect(page.locator('[data-component="chart"] svg')).toContainText('cancelled')
      })

      await test.step('APP-PAGES-DATA-BINDING-VIEW-OR-TABLE-014: a KPI bound directly to the table totals every record', async () => {
        await page.locator('[data-component="kpi"]').scrollIntoViewIfNeeded()
        await expect(page.locator('[data-component="kpi"]')).toContainText('18')
      })

      await test.step('APP-PAGES-DATA-BINDING-VIEW-OR-TABLE-015: a binding that repeats what its view owns is refused', async () => {
        await expect(
          startServerWithSchema({
            name: 'project-desk',
            tables: [tasksTable],
            pages: [
              {
                name: 'tasks',
                path: '/tasks',
                components: [
                  kanbanOver({
                    ...VIEW_BINDING,
                    filter: [{ field: 'owner', operator: 'eq', value: 'Ana Ruiz' }],
                  }),
                ],
              },
            ],
          })
        ).rejects.toThrow(/open_tasks/)
      })

      await test.step('APP-PAGES-DATA-BINDING-VIEW-OR-TABLE-016: a table carrying a removed key is refused and told what replaces it', async () => {
        await expect(
          startServerWithSchema({
            name: 'project-desk',
            tables: [tasksTable],
            pages: [
              {
                name: 'tasks',
                path: '/tasks',
                components: [{ type: 'table', dataSource: { table: 'tasks' }, views: ['grid'] }],
              },
            ],
          })
        ).rejects.toThrow(/views/)
      })

      await test.step('APP-PAGES-DATA-BINDING-VIEW-OR-TABLE-017: a toolbar asking for a removed control is refused', async () => {
        await expect(
          startServerWithSchema({
            name: 'project-desk',
            tables: [tasksTable],
            pages: [
              {
                name: 'tasks',
                path: '/tasks',
                components: [
                  { type: 'table', dataSource: { table: 'tasks' }, toolbar: { density: true } },
                ],
              },
            ],
          })
        ).rejects.toThrow(/toolbar[\s\S]*rowHeight/)
      })

      await test.step('APP-PAGES-DATA-BINDING-VIEW-OR-TABLE-034: a grid or a KPI bound to a view written as a query is refused', async () => {
        const refusal =
          /\.dataSource\.view: the view 'points_by_stage' of table 'tasks' is written as a query, which is never served as records\. Bind the table directly, or a view described by fields, filters and sorts, instead/
        await expect(
          startServerWithSchema(
            withPointsView({
              type: 'table',
              dataSource: { table: 'tasks', view: 'points_by_stage' },
            })
          )
        ).rejects.toThrow(refusal)
        await expect(
          startServerWithSchema(
            withPointsView(kpiOver({ table: 'tasks', view: 'points_by_stage' }))
          )
        ).rejects.toThrow(refusal)
      })

      await test.step('APP-PAGES-DATA-BINDING-VIEW-OR-TABLE-018: readers save no views and no table preferences', async () => {
        await startServerWithSchema({
          name: 'project-desk',
          tables: [
            {
              ...tasksTable,
              permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
            },
          ],
          pages: [
            {
              name: 'tasks',
              path: '/tasks',
              components: [{ type: 'table', dataSource: VIEW_BINDING }],
            },
          ],
        })
        expect((await request.get('/api/tables/tasks/user-views')).status()).toBe(404)
        expect((await request.get('/api/tables/tasks/user-preferences')).status()).toBe(404)
        expect((await request.get('/api/tables/tasks/views/open_tasks/records')).status()).toBe(200)
      })

      await test.step('APP-PAGES-DATA-BINDING-VIEW-OR-TABLE-022: a signed-out visitor sees a list bound to a public view', async () => {
        await startServerWithSchema(publicViewAppWith(listOver(VIEW_BINDING)), {
          freshDatabase: true,
        })
        await executeQuery(TASK_ROWS)
        await page.goto('/tasks')
        await expectVisitorReadsPublicGrid(page)
        const items = page.locator('#task-list li[data-list-item]')
        await expect(items).toHaveCount(3)
        await expect(page.locator('#task-list').getByText(ARCHIVED)).toHaveCount(0)
      })

      await test.step('APP-PAGES-DATA-BINDING-VIEW-OR-TABLE-029: a list bound to a public view is drawn by the server, so a visitor whose browser runs no script reads the view’s items, in its order, with none of the fields it leaves out', async () => {
        // The page the step above booted: the public view, drawn as a list.
        const noScript = await browser.newContext({
          baseURL: new URL(page.url()).origin,
          javaScriptEnabled: false,
        })
        const still = await noScript.newPage()
        await still.goto('/tasks')
        await expect(still.locator('[data-island="list"] li [data-list-title]')).toHaveText([
          'Book the venue',
          'Draft the brief',
          'Print the flyers',
        ])
        await expect(still.locator('[data-island="list"]').getByText(ARCHIVED)).toHaveCount(0)
        const served = await (await still.request.get('/tasks')).text()
        expect(served).toContain('Book the venue')
        expect(served).not.toContain('Bo Lindqvist')
        expect(served).not.toContain('Ana Ruiz')
        await noScript.close()
      })

      await test.step('APP-PAGES-DATA-BINDING-VIEW-OR-TABLE-030: a list bound to a view the visitor may not read is drawn for a member who may, and serves the visitor no item', async () => {
        await startServerWithSchema(
          {
            name: 'project-desk',
            auth: { strategies: [{ type: 'emailAndPassword' as const }] as const },
            tables: [{ ...privateTasksTable, views: [tasksTable.views[0]] }],
            pages: [
              {
                name: 'tasks',
                path: '/tasks',
                meta: { lang: 'en-US', title: 'Tasks', description: 'Project tasks' },
                components: [listOver(VIEW_BINDING)],
              },
            ],
          },
          { freshDatabase: true }
        )
        await executeQuery(TASK_ROWS)
        const asVisitor = await (await page.request.get('/tasks')).text()
        for (const title of ['Book the venue', 'Draft the brief', 'Print the flyers', ARCHIVED]) {
          expect(asVisitor).not.toContain(title)
        }
        await createAuthenticatedMember({ email: 'bo.lindqvist@project-desk.example' })
        const asMember = await (await page.request.get('/tasks')).text()
        expect(asMember).toContain('Book the venue')
        expect(asMember).toContain('Print the flyers')
        expect(asMember).not.toContain(ARCHIVED)
      })

      await test.step('APP-PAGES-DATA-BINDING-VIEW-OR-TABLE-032: a list inside a container, or wrapped twice, is drawn by the server as it is at the top of the page, for exactly the reader its binding admits', async () => {
        await startServerWithSchema(wrappedListsApp, { freshDatabase: true })
        await executeQuery(TASK_ROWS)
        await page.goto('/tasks')
        const noScript = await browser.newContext({
          baseURL: new URL(page.url()).origin,
          javaScriptEnabled: false,
        })
        const still = await noScript.newPage()
        await still.goto('/tasks')
        await expect(still.locator('#view-top li [data-list-title]')).toHaveText(OPEN_IN_VIEW_ORDER)
        await expect(still.locator('#view-in-container li [data-list-title]')).toHaveText(
          OPEN_IN_VIEW_ORDER
        )
        await expect(still.locator('#view-in-container [data-slot="skeleton"]')).toHaveCount(0)
        await expect(still.locator('#table-two-deep li [data-list-title]')).toHaveText(
          OPEN_IN_VIEW_ORDER
        )
        await expect(still.locator('#view-in-container').getByText(ARCHIVED)).toHaveCount(0)
        await expect(still.locator('#table-two-deep').getByText(ARCHIVED)).toHaveCount(0)
        await noScript.close()

        await startServerWithSchema(
          { ...gatedWrappedListApp, auth: { ...gatedWrappedListApp.auth, apiKeys: true } },
          { freshDatabase: true }
        )
        await executeQuery(TASK_ROWS)
        const asVisitor = await (await page.request.get('/tasks')).text()
        for (const title of [...OPEN_IN_VIEW_ORDER, ARCHIVED]) {
          expect(asVisitor).not.toContain(title)
        }
        await createAuthenticatedMember({ email: 'bo.lindqvist@project-desk.example' })
        const asMember = await (await page.request.get('/tasks')).text()
        expect(asMember).toContain('Book the venue')
        expect(asMember).toContain('Print the flyers')
        expect(asMember).not.toContain(ARCHIVED)
      })

      await test.step('APP-PAGES-DATA-BINDING-VIEW-OR-TABLE-033: a page requested with an API key draws a view-bound list for the key’s owner', async () => {
        const { key } = await createApiKey({ name: 'weekly-report' })
        const bare = await playwrightRequest.newContext({ baseURL: new URL(page.url()).origin })
        const asKey = await bare.get('/tasks', { headers: { 'x-api-key': key } })
        expect(asKey.status()).toBe(200)
        const html = await asKey.text()
        expect(html).toContain('Book the venue')
        expect(html).not.toContain(ARCHIVED)
        await bare.dispose()
      })

      await test.step('APP-PAGES-DATA-BINDING-VIEW-OR-TABLE-031: a paged list bound to a view keeps its way to the next page and counts every record the view returns from the moment it shows the page the server drew, before its own read answers', async () => {
        await startServerWithSchema(pagedViewListsApp, { freshDatabase: true })
        await executeQuery(TASK_ROWS)
        const held = await holdTaskReads(page)
        await page.goto('/tasks')
        await waitForIslandReady(page)
        const tableList = page.locator('#table-paged')
        await expect(tableList.locator('li[data-list-item]')).toHaveCount(2)
        await expect(tableList.getByRole('button', { name: /load more/i })).toBeVisible()
        const buttonList = page.locator('#view-paged-button')
        await expect(buttonList.locator('li [data-list-title]')).toHaveText([
          'Book the venue',
          'Draft the brief',
        ])
        const loadMore = buttonList.getByRole('button', { name: /load more/i })
        await expect(loadMore).toBeVisible()
        const infiniteList = page.locator('#view-paged-infinite')
        await expect(infiniteList.locator('li[data-list-item]')).toHaveCount(2)
        await expect(infiniteList.getByRole('status')).toHaveText('2 of 3 loaded')
        held.release()
        await expect(loadMore).toBeEnabled()
        await loadMore.click()
        await expect(buttonList.locator('li [data-list-title]')).toHaveText([
          'Book the venue',
          'Draft the brief',
          'Print the flyers',
        ])
        await expect(loadMore).toHaveCount(0)
        await page.unrouteAll({ behavior: 'ignoreErrors' })
      })

      /** Boot the public-view page with one component, as a signed-out visitor opens it. */
      const openPublicViewWith = async (component: Record<string, unknown>) => {
        await startServerWithSchema(publicViewAppWith(component), { freshDatabase: true })
        await executeQuery(TASK_ROWS)
        await page.goto('/tasks')
        await expectVisitorReadsPublicGrid(page)
      }

      await test.step('APP-PAGES-DATA-BINDING-VIEW-OR-TABLE-019: a signed-out visitor sees a board bound to a public view', async () => {
        await openPublicViewWith(kanbanOver(VIEW_BINDING))
        const board = page.locator('[data-component="kanban"]')
        await expect(board.getByText('Print the flyers')).toBeVisible()
        await expect(board.getByText(ARCHIVED)).toHaveCount(0)
      })

      await test.step('APP-PAGES-DATA-BINDING-VIEW-OR-TABLE-020: a signed-out visitor sees a calendar bound to a public view', async () => {
        await openPublicViewWith(calendarOver(VIEW_BINDING))
        const calendar = page.locator('[data-component="event-calendar"]')
        await expect(calendar.getByText('Book the venue')).toBeVisible()
        await expect(calendar.getByText(ARCHIVED)).toHaveCount(0)
      })

      await test.step('APP-PAGES-DATA-BINDING-VIEW-OR-TABLE-021: a signed-out visitor sees a gallery bound to a public view', async () => {
        await openPublicViewWith(galleryOver(VIEW_BINDING))
        await expect(page.locator('[data-component="gallery"] h3')).toHaveCount(3)
      })

      await test.step('APP-PAGES-DATA-BINDING-VIEW-OR-TABLE-023: a signed-out visitor sees a chart bound to a public view', async () => {
        await openPublicViewWith(chartOver(VIEW_BINDING))
        const chart = page.locator('[data-component="chart"] svg')
        await expect(chart).toContainText('doing')
        await expect(chart).not.toContainText('cancelled')
      })

      await test.step('APP-PAGES-DATA-BINDING-VIEW-OR-TABLE-024: a signed-out visitor sees a KPI bound to a public view', async () => {
        await openPublicViewWith(kpiOver(VIEW_BINDING))
        await page.locator('[data-component="kpi"]').scrollIntoViewIfNeeded()
        await expect(page.locator('[data-component="kpi"]')).toContainText('10')
      })

      await test.step('APP-PAGES-DATA-BINDING-VIEW-OR-TABLE-025: a list bound to a grouped view draws its groups with their counts', async () => {
        await startServerWithSchema(
          courseAppWith([
            lessonListOver('lessons-by-section', { table: 'lessons', view: 'by_section' }),
            lessonListOver('lessons-closed', { table: 'lessons', view: 'by_section_closed' }),
            {
              type: 'gallery',
              props: { id: 'lesson-cards' },
              dataSource: { table: 'lessons', view: 'by_section_desc' },
              galleryCard: {
                children: [{ type: 'text', element: 'h3', content: '$record.title' }],
              },
            },
          ]),
          { freshDatabase: true }
        )
        await executeQuery(LESSON_ROWS)
        await page.goto('/course')
        const grouped = page.locator('#lessons-by-section')
        await expect(grouped.locator('[data-group-header]')).toHaveCount(4)
        expect((await groupHeadersOf(grouped)).map((group) => group.value)).toEqual([
          'Basics',
          'Practice',
          'Wrap-up',
          '',
        ])
      })

      await test.step('APP-PAGES-DATA-BINDING-VIEW-OR-TABLE-026: a collapsed grouping opens a group from its header', async () => {
        const list = page.locator('#lessons-closed')
        const practice = list.locator('[data-group-header][data-group="Practice"]')
        await expect(practice).toHaveAttribute('aria-expanded', 'false')
        await expect(list.getByText('Bind a table')).toBeHidden()
        await practice.click()
        await expect(list.getByText('Bind a table')).toBeVisible()
      })

      await test.step('APP-PAGES-DATA-BINDING-VIEW-OR-TABLE-027: a gallery bound to a grouped view draws its groups in the view’s order', async () => {
        const gallery = page.locator('#lesson-cards')
        await expect(gallery.locator('[data-group-header]')).toHaveCount(4)
        expect((await groupHeadersOf(gallery)).map((group) => group.value)).toEqual([
          'Wrap-up',
          'Practice',
          'Basics',
          '',
        ])
      })

      await test.step('APP-PAGES-DATA-BINDING-VIEW-OR-TABLE-028: a visitor’s grouped public gallery draws only the rows the row rule keeps', async () => {
        await expectVisitorGalleryThroughRowRule({
          page,
          startServerWithSchema: (schema, options) =>
            startServerWithSchema(schema, { ...options, freshDatabase: true }),
          executeQuery,
        })
      })

      // One app holds every road the public `open_tasks` view is read by: a
      // catalogue, a catalogue naming the owner, a catalogue on a channel, a
      // task's lists in `mode: single`, and a task's page read through the view.
      const viewRoadsApp = privateTasksPageWith([
        rowListOver('task-rows', VIEW_BINDING),
        rowListOver('task-owner-rows', VIEW_BINDING, 'ROW $record.title by $record.owner'),
        STAGE_BAR,
        rowListOver('channel-rows', VIEW_ON_CHANNEL),
      ])
      const taskPage = taskPageThroughView('public').pages[0]!
      const viewRoads = {
        ...viewRoadsApp,
        pages: [
          ...viewRoadsApp.pages,
          {
            name: 'task',
            path: '/tasks/:id',
            meta: { lang: 'en-US', title: 'Task', description: 'One task' },
            components: [
              rowListOver('the-task', { ...VIEW_BINDING, mode: 'single', param: 'id' }),
              titleListOver('the-task-item', { ...VIEW_BINDING, mode: 'single', param: 'id' }),
            ],
          },
          { ...taskPage, name: 'task-page', path: '/task-pages/:id' },
        ],
      }
      const openVisitor = async () =>
        (await browser.newContext({ baseURL: new URL(page.url()).origin })).newPage()

      await test.step('APP-PAGES-DATA-BINDING-VIEW-OR-TABLE-035: a list drawn from its row template through a public view shows a visitor and a member the view’s rows only', async () => {
        await page.context().clearCookies()
        await startServerWithSchema(viewRoads, { freshDatabase: true })
        await executeQuery(TASK_ROWS_AT_IDS)
        await page.goto('/tasks')
        await expect
          .poll(() => rowsOf(page, 'task-rows'))
          .toEqual(OPEN_IN_VIEW_ORDER.map((title) => `ROW ${title}`))
        expect(await page.content()).not.toContain(ARCHIVED)
        await createAuthenticatedMember(CARLA)
        expect(await (await page.request.get('/api/tables/tasks/records')).text()).toContain(
          ARCHIVED
        )
        await page.goto('/tasks')
        await expect
          .poll(() => rowsOf(page, 'task-rows'))
          .toEqual(OPEN_IN_VIEW_ORDER.map((title) => `ROW ${title}`))
        expect(await page.content()).not.toContain(ARCHIVED)
      })

      await test.step('APP-PAGES-DATA-BINDING-VIEW-OR-TABLE-036: a list reading one record through a public view draws it by a row or an item template, and a record the view leaves out answers as missing', async () => {
        const visitor = await openVisitor()
        await visitor.goto('/tasks/102')
        await expect(visitor.getByTestId('the-task')).toHaveText('ROW Book the venue')
        await expect(visitor.locator('#the-task-item [data-list-title]')).toHaveText(
          'Book the venue'
        )
        const archived = await visitor.request.get(`/tasks/${ARCHIVED_ID}`)
        expect(archived.status()).toBe(404)
        expect(await archived.text()).not.toContain(ARCHIVED)
        await visitor.context().close()
        const asMember = await page.request.get(`/tasks/${ARCHIVED_ID}`)
        expect(asMember.status()).toBe(404)
        expect(await asMember.text()).not.toContain(ARCHIVED)
        await page.goto('/tasks/102')
        await expect(page.getByTestId('the-task')).toHaveText('ROW Book the venue')
        await expect(page.locator('#the-task-item [data-list-title]')).toHaveText('Book the venue')
      })

      await test.step('APP-PAGES-DATA-BINDING-VIEW-OR-TABLE-037: a filter channel narrows a view-bound row-template list within the view’s rows, never adding one it leaves out', async () => {
        await page.goto('/tasks')
        await expect
          .poll(() => rowsOf(page, 'channel-rows'))
          .toEqual(OPEN_IN_VIEW_ORDER.map((title) => `ROW ${title}`))
        await page.goto(tasksAtStage('doing'))
        await expect.poll(() => rowsOf(page, 'channel-rows')).toEqual(['ROW Book the venue'])
        await page.goto(tasksAtStage('cancelled'))
        await expect(page.getByTestId('channel-rows')).toContainText('No open task')
        await expect(page.getByTestId('channel-rows').getByText(/^ROW /)).toHaveCount(0)
        expect(await page.content()).not.toContain(ARCHIVED)
      })

      await test.step('APP-PAGES-DATA-BINDING-VIEW-OR-TABLE-038: a row template naming a field the view leaves out prints nothing of it, even for a member who reads it on the table', async () => {
        await page.goto('/tasks')
        const rows = page.getByTestId('task-owner-rows').getByRole('listitem')
        await expect(rows).toHaveCount(OPEN_IN_VIEW_ORDER.length)
        await expect(rows.first()).toContainText('ROW Book the venue by')
        const html = await page.content()
        for (const owner of OWNERS) expect(html).not.toContain(owner)
        await expect(page.getByTestId('task-owner-rows')).not.toContainText('$record')
      })

      await test.step('APP-PAGES-DATA-BINDING-VIEW-OR-TABLE-040: a page reading its record through a public view shows a visitor the view’s fields only, and answers 404 for a record the view leaves out, to a member too', async () => {
        const visitor = await openVisitor()
        expect((await visitor.request.get('/task-pages/102')).status()).toBe(200)
        await visitor.goto('/task-pages/102')
        await expect(visitor.getByRole('heading', { level: 1 })).toHaveText('TASK Book the venue')
        await expect(visitor.getByText('Stage: doing')).toBeVisible()
        await expect(visitor.getByText(/^Owner:/)).not.toContainText('Bo Lindqvist')
        await expect(visitor.getByText(/^Owner:/)).not.toContainText('$record')
        const archived = await visitor.request.get(`/task-pages/${ARCHIVED_ID}`)
        expect(archived.status()).toBe(404)
        expect(await archived.text()).not.toContain(ARCHIVED)
        await visitor.context().close()
        const asMember = await page.request.get(`/task-pages/${ARCHIVED_ID}`)
        expect(asMember.status()).toBe(404)
        expect(await asMember.text()).not.toContain(ARCHIVED)
        const openForMember = await (await page.request.get('/task-pages/102')).text()
        expect(openForMember).toContain('TASK Book the venue')
        expect(openForMember).not.toContain('Bo Lindqvist')
      })

      await test.step('APP-PAGES-DATA-BINDING-VIEW-OR-TABLE-042: a page binding naming an undeclared view, or repeating the view’s filter, is refused', async () => {
        const single = { mode: 'single' as const, param: 'id' }
        await expect(
          startServerWithSchema(
            taskPageBoundTo({ table: 'tasks', view: 'closed_tasks', ...single })
          )
        ).rejects.toThrow(/View 'closed_tasks' not found on table 'tasks'\. Available: open_tasks/)
        await expect(
          startServerWithSchema(
            taskPageBoundTo({
              ...VIEW_BINDING,
              ...single,
              filter: [{ field: 'owner', operator: 'eq' as const, value: 'Ana Ruiz' }],
            })
          )
        ).rejects.toThrow(/dataSource\.filter: the view 'open_tasks' owns the filter/)
      })

      await test.step('APP-PAGES-DATA-BINDING-VIEW-OR-TABLE-041: a page reading its record through a members-only view answers 404 to a visitor and draws the record for a member', async () => {
        await page.context().clearCookies()
        await startServerWithSchema(taskPageThroughView('members'), { freshDatabase: true })
        await executeQuery(TASK_ROWS_AT_IDS)
        const asVisitor = await page.request.get('/tasks/102')
        expect(asVisitor.status()).toBe(404)
        expect(await asVisitor.text()).not.toContain('Book the venue')
        await createAuthenticatedMember(CARLA)
        const asMember = await page.request.get('/tasks/102')
        expect(asMember.status()).toBe(200)
        expect(await asMember.text()).toContain('TASK Book the venue')
        expect((await page.request.get(`/tasks/${ARCHIVED_ID}`)).status()).toBe(404)
      })

      await test.step('APP-PAGES-DATA-BINDING-VIEW-OR-TABLE-039: in an app with no sign-in, a view-bound row-template list on a filter channel shows only the view’s rows', async () => {
        await page.context().clearCookies()
        await startServerWithSchema(
          appWithEach([STAGE_BAR, rowListOver('task-rows', VIEW_ON_CHANNEL)]),
          { freshDatabase: true }
        )
        await executeQuery(TASK_ROWS_AT_IDS)
        await page.goto('/tasks')
        await expect
          .poll(() => rowsOf(page, 'task-rows'))
          .toEqual(OPEN_IN_VIEW_ORDER.map((title) => `ROW ${title}`))
        await page.goto(tasksAtStage('cancelled'))
        await expect(page.getByTestId('task-rows')).toContainText('No open task')
        expect(await page.content()).not.toContain(ARCHIVED)
      })

      await test.step('APP-PAGES-DATA-BINDING-VIEW-OR-TABLE-043: a signed-out visitor sees a tree bound to a public view, nesting only the records it keeps', async () => {
        await startServerWithSchema(folderLibraryApp, { freshDatabase: true })
        await executeQuery(FOLDER_ROWS)
        await page.goto('/library')
        const tree = page.getByRole('tree', { name: 'Folders' })
        await expect(tree.locator('[role="treeitem"][aria-level="1"]')).toHaveText([/^Clients/])
        await expect(tree.getByRole('treeitem', { name: /^Acme/ })).toHaveAttribute(
          'aria-level',
          '2'
        )
        await expect(tree.getByRole('treeitem', { name: /^Archive/ })).toHaveCount(0)
      })

      await test.step('APP-PAGES-DATA-BINDING-VIEW-OR-TABLE-044: a page addressing its record through a view by a field the view leaves out is refused', async () => {
        await expect(
          startServerWithSchema(slugPagesOnly(false, 'page'), { freshDatabase: true })
        ).rejects.toThrow(
          /the view 'open_tasks' leaves out 'slug'[\s\S]*Add 'slug' to the view's fields/
        )
      })

      await test.step('APP-PAGES-DATA-BINDING-VIEW-OR-TABLE-045: a component addressing its record through a view by a field the view leaves out is refused at start', async () => {
        await expect(
          startServerWithSchema(slugPagesOnly(false, 'list'), { freshDatabase: true })
        ).rejects.toThrow(
          /the view 'open_tasks' leaves out 'slug'[\s\S]*Add 'slug' to the view's fields/
        )
      })

      await test.step('APP-PAGES-DATA-BINDING-VIEW-OR-TABLE-046: a visitor opens a record by its slug through a public view that serves it, and a slug it leaves out answers 404', async () => {
        await startServerWithSchema(slugPagesApp(true), { freshDatabase: true })
        await executeQuery(SLUGGED_TASK_ROWS)
        await page.context().clearCookies()
        const onPage = await page.request.get('/tasks/book-the-venue')
        expect(onPage.status()).toBe(200)
        expect(await onPage.text()).toContain('TASK Book the venue')
        await page.goto('/task-lists/book-the-venue')
        await expect(page.getByTestId('the-task')).toHaveText('ROW Book the venue')
        for (const path of [
          '/tasks/retire-the-old-landing-page',
          '/task-lists/retire-the-old-landing-page',
          '/tasks/no-such-task',
          '/task-lists/no-such-task',
        ]) {
          const missing = await page.request.get(path)
          expect(missing.status(), path).toBe(404)
          expect(await missing.text(), path).not.toContain(ARCHIVED)
        }
      })
    }
  )
})
