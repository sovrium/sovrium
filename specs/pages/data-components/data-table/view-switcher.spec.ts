/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import { waitForIslandReady } from '@/specs/fixtures/island'
import { settleWidgetReads } from '@/specs/helpers/aggregate-reads'
import {
  addressOfKey,
  expectOneBatchOfWhatTheBlockLeftOut,
  pathOfAddress,
} from '@/specs/helpers/reads-after-load'
import type { Locator, Page, Request } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * E2E specs for the grid's view switcher.
 *
 * Source story: docs/user-stories/as-developer/pages/data-components/data-table.md
 *   → US-PAGES-DATA-COMPONENTS-DATA-TABLE-VIEW-SWITCHER (DEC-620)
 *
 * A table's `views[]` are declared in config and listed by
 * `GET /api/tables/:table/views`, which names only the views the caller may
 * open. A grid bound to the table draws them above its rows as a `role="group"`
 * named `Views`: `All <plural label>` first, then the default view, then the
 * others in declaration order. Pressing one re-reads the rows through
 * `GET /api/tables/:table/views/:viewId/records`. The switch is the reader's for
 * the visit; only a grid whose `publishes` carries `url: true` writes
 * `?view=<viewId>` and reads it back.
 *
 * A grid that names no view opens on the table's default view (`isDefault`) when it declares one,
 * and a view applies all of itself — its `fields` in their order, its `sorts` and its `groupBy` —
 * not its rows alone.
 *
 * The fixture is a joinery's quotes register. `Sent this month` is declared
 * BEFORE `Open quotes`, and `Open quotes` is the default, so "default first"
 * and "declaration order" are only both true of the right order. `Accepted
 * quotes` is open to admins only, which is what -008 reads.
 */

const quotesViewsApp = {
  name: 'joinery-quote-views',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [
    {
      id: 1,
      name: 'quotes',
      labelPlural: 'Quotes',
      fields: [
        { id: 1, name: 'reference', type: 'single-line-text' as const },
        { id: 2, name: 'client', type: 'single-line-text' as const },
        {
          id: 3,
          name: 'status',
          type: 'single-select' as const,
          options: ['Draft', 'Sent', 'Accepted'],
        },
      ],
      permissions: {
        read: 'authenticated' as const,
        create: ['admin'] as readonly string[],
        update: ['admin'] as readonly string[],
        delete: ['admin'] as readonly string[],
      },
      views: [
        {
          id: 'sent_this_month',
          name: 'Sent this month',
          filters: { and: [{ field: 'status', operator: 'equals', value: 'Sent' }] },
          permissions: { read: 'all' as const },
        },
        {
          id: 'open_quotes',
          name: 'Open quotes',
          isDefault: true,
          filters: { and: [{ field: 'status', operator: 'equals', value: 'Draft' }] },
          permissions: { read: 'all' as const },
        },
        {
          id: 'accepted_quotes',
          name: 'Accepted quotes',
          filters: { and: [{ field: 'status', operator: 'equals', value: 'Accepted' }] },
          permissions: { read: ['admin'] as readonly string[] },
        },
      ],
    },
    {
      id: 2,
      name: 'clients',
      labelPlural: 'Clients',
      fields: [{ id: 1, name: 'name', type: 'single-line-text' as const }],
      permissions: { read: 'authenticated' as const },
    },
    {
      id: 3,
      name: 'price_lists',
      fields: [{ id: 1, name: 'title', type: 'single-line-text' as const }],
      permissions: { read: 'authenticated' as const },
      views: [
        {
          id: 'current',
          name: 'Current',
          filters: { and: [{ field: 'title', operator: 'contains', value: '2026' }] },
          permissions: { read: 'all' as const },
        },
      ],
    },
  ],
  pages: [
    {
      name: 'quotes',
      path: '/quotes',
      meta: { lang: 'en-GB', title: 'Quotes', description: 'Every quote the workshop sent' },
      components: [{ type: 'table' as const, dataSource: { table: 'quotes' } }],
    },
    {
      name: 'open-quotes',
      path: '/open-quotes',
      meta: { lang: 'en-GB', title: 'Open quotes', description: 'Quotes still in draft' },
      components: [
        { type: 'table' as const, dataSource: { table: 'quotes', view: 'open_quotes' } },
      ],
    },
    {
      // Opts into the address: a switch writes ?view=, a reload reads it.
      name: 'quotes-linked',
      path: '/quotes-linked',
      meta: { lang: 'en-GB', title: 'Quotes', description: 'Quotes, shareable by view' },
      components: [
        {
          type: 'table' as const,
          dataSource: { table: 'quotes' },
          publishes: { bindTo: 'quotes', param: 'quote', url: true },
        },
      ],
    },
    {
      name: 'clients',
      path: '/clients',
      meta: { lang: 'en-GB', title: 'Clients', description: 'Clients of the workshop' },
      components: [{ type: 'table' as const, dataSource: { table: 'clients' } }],
    },
    {
      // A follow-up queue bound to one view on purpose, with no switcher (-016).
      name: 'quotes-to-chase',
      path: '/quotes-to-chase',
      meta: { lang: 'en-GB', title: 'Quotes to chase', description: 'Sent quotes to follow up' },
      components: [
        {
          type: 'table' as const,
          dataSource: { table: 'quotes', view: 'sent_this_month' },
          viewSwitcher: false,
        },
      ],
    },
    {
      name: 'price-lists',
      path: '/price-lists',
      meta: { lang: 'en-GB', title: 'Price lists', description: 'Supplier price lists' },
      components: [{ type: 'table' as const, dataSource: { table: 'price_lists' } }],
    },
  ],
}

/**
 * The joinery's invoices, whose default view "Every invoice" sorts them newest
 * first and filters nothing, beside an "Unpaid" view.
 */
const invoiceViewsApp = {
  name: 'joinery-invoice-views',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [
    {
      id: 1,
      name: 'invoices',
      labelPlural: 'Invoices',
      fields: [
        { id: 1, name: 'number', label: 'Number', type: 'single-line-text' as const },
        { id: 2, name: 'client', label: 'Client', type: 'single-line-text' as const },
        { id: 3, name: 'paid', label: 'Paid', type: 'checkbox' as const },
        { id: 4, name: 'issued_on', label: 'Issued', type: 'date' as const },
      ],
      permissions: { read: 'authenticated' as const },
      views: [
        {
          id: 'every_invoice',
          name: 'Every invoice',
          isDefault: true,
          sorts: [{ field: 'issued_on', direction: 'desc' as const }],
          permissions: { read: 'all' as const },
        },
        {
          id: 'unpaid',
          name: 'Unpaid',
          filters: { and: [{ field: 'paid', operator: 'equals', value: false }] },
          permissions: { read: 'all' as const },
        },
      ],
    },
  ],
  pages: [
    {
      name: 'invoices',
      path: '/invoices',
      meta: { lang: 'en-GB', title: 'Invoices', description: 'Invoices the workshop issued' },
      components: [{ type: 'table' as const, dataSource: { table: 'invoices' } }],
    },
  ],
}

const INVOICE_ROWS = [
  `INSERT INTO invoices (number, client, paid, issued_on) VALUES
    ('F-2026-118', 'Boulangerie Fournier', true, '2026-09-30'),
    ('F-2026-119', 'Cabinet Morel', false, '2026-10-06'),
    ('F-2026-120', 'Mairie de Valbrume', false, '2026-10-12')`,
]

/** Two drafts, two sent, one accepted. */
const QUOTE_ROWS = [
  `INSERT INTO quotes (reference, client, status) VALUES
    ('Q-2026-041', 'Boulangerie Fournier', 'Draft'),
    ('Q-2026-042', 'Cabinet Morel', 'Sent'),
    ('Q-2026-043', 'Hôtel des Halles Enchantées', 'Draft'),
    ('Q-2026-044', 'Mairie de Valbrume', 'Sent'),
    ('Q-2026-045', 'Boulangerie Fournier', 'Accepted')`,
  "INSERT INTO clients (name) VALUES ('Boulangerie Fournier'), ('Cabinet Morel')",
  "INSERT INTO price_lists (title) VALUES ('Scierie du Maine 2026'), ('Scierie du Maine 2025')",
]

const ADMIN = {
  email: 'marion.leclerc@atelier-leclerc.example',
  password: 'Menuiserie2026!',
  name: 'Marion Leclerc',
}

/** The switcher group. */
const viewsGroup = (page: Page): Locator => page.getByRole('group', { name: 'Views' })

/** One entry of the switcher, by its exact name. */
const viewEntry = (page: Page, name: string): Locator =>
  viewsGroup(page).getByRole('button', { name, exact: true })

/** The data rows the grid draws. */
const dataRows = (page: Page): Locator => page.locator('tbody tr[data-row-id]')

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

/** A block key's path, its query aside. */
const pathOf = (key: string): string => new URL(key, 'http://page.invalid').pathname

/** The keys of a block that read `table`: its records, a view's records, its views list. */
const tableReadKeys = (
  answers: Readonly<Record<string, PageDataEntry>>,
  table: string
): readonly string[] =>
  Object.keys(answers).filter((key) => pathOf(key).startsWith(`/api/tables/${table}/`))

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

/**
 * Open a page at a desktop width and return the answers its data block carried
 * with it, and every read of `table` the browser sent until the grid settled:
 * a GET of its records, of a view's records or of its views list, or a batch
 * (`POST /api/reads`).
 *
 * The page's first reads are planned on the server, into the block, keyed by the GET the grid would
 * send. A grid opening a view switcher is not drawn on the server, so its first page and its views
 * list are reads the drawing does not need: waited for only briefly, either may be left out of the
 * block on a loaded machine, and the grid then joins the server's read once, in the page's one
 * batch after load (DEC-1862). "The first read does not wait for the views list" is read off the
 * two doors together: each answer arrives once, in the block or in that one batch.
 */
async function openGridFromItsPage(
  page: Page,
  path: string,
  table: string
): Promise<{
  readonly answers: Readonly<Record<string, PageDataEntry>>
  readonly browserReads: readonly string[]
  readonly requests: readonly Request[]
}> {
  await page.setViewportSize({ width: 1280, height: 800 })
  const sent: string[] = []
  const requests: Request[] = []
  const logRead = (request: Request): void => {
    const { pathname } = new URL(request.url())
    if (request.method() === 'GET' && pathname.startsWith(`/api/tables/${table}/`)) {
      sent.push(`GET ${pathname}`)
      requests.push(request)
    }
    if (request.method() === 'POST' && pathname === '/api/reads') {
      sent.push('POST /api/reads')
      requests.push(request)
    }
  }
  page.on('request', logRead)
  const response = await page.goto(path)
  expect(response?.status(), path).toBe(200)
  const answers = pageDataAnswers((await response?.text()) ?? '')
  await expect(dataRows(page).first()).toBeVisible()
  await waitForIslandReady(page)
  await settleWidgetReads(page)
  page.off('request', logRead)
  return { answers, browserReads: [...sent], requests: [...requests] }
}

/**
 * The first reads of `table` a page made, by either door: the keys its block
 * carried, each equal to the reader's own GET of it, and what its one batch
 * after load asked, which nothing the block carried (DEC-1862). Returns the
 * paths read, sorted, each once.
 */
async function firstReadsOfTable(
  page: Page,
  opened: {
    readonly answers: Readonly<Record<string, PageDataEntry>>
    readonly requests: readonly Request[]
  },
  table: string
): Promise<readonly string[]> {
  const keys = tableReadKeys(opened.answers, table)
  await expectEntriesEqualToTheirGets(page, opened.answers, keys)
  const carried = new Set(Object.keys(opened.answers).map(addressOfKey))
  const batched = expectOneBatchOfWhatTheBlockLeftOut(
    carried,
    opened.requests,
    `the reads of ${table} after load`
  ).map(pathOfAddress)
  return [...keys.map(pathOf), ...batched].sort()
}

/** Open a page at a desktop width, where the switcher sits above the grid. */
async function openGrid(page: Page, path: string): Promise<void> {
  await page.setViewportSize({ width: 1280, height: 800 })
  await page.goto(path)
  await expect(dataRows(page).first()).toBeVisible()
}

/**
 * A brokerage's deals, whose views are listed under sections (DEC-1527).
 * `Pipeline` names Sales before `Won` names Reporting, and `Stale deals`, the
 * default, names Sales after `Pipeline`, so "default first in its section" and
 * "sections in the order they first appear" are only both true of the right
 * order. `Quarterly board review` sits alone in the Board pack section, open
 * to admins only, which is what -018 reads.
 */
const dealsSectionsApp = {
  name: 'brokerage-deal-sections',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [
    {
      id: 1,
      name: 'deals',
      labelPlural: 'Deals',
      fields: [
        { id: 1, name: 'title', type: 'single-line-text' as const },
        {
          id: 2,
          name: 'stage',
          type: 'single-select' as const,
          options: ['Lead', 'Stale', 'Won'],
        },
      ],
      permissions: { read: 'authenticated' as const },
      views: [
        {
          id: 'open_deals',
          name: 'Open deals',
          filters: { and: [{ field: 'stage', operator: 'equals', value: 'Lead' }] },
          permissions: { read: 'all' as const },
        },
        {
          id: 'pipeline',
          name: 'Pipeline',
          section: 'Sales',
          filters: { and: [{ field: 'stage', operator: 'equals', value: 'Lead' }] },
          permissions: { read: 'all' as const },
        },
        {
          id: 'won',
          name: 'Won',
          section: 'Reporting',
          filters: { and: [{ field: 'stage', operator: 'equals', value: 'Won' }] },
          permissions: { read: 'all' as const },
        },
        {
          id: 'stale',
          name: 'Stale deals',
          section: 'Sales',
          isDefault: true,
          filters: { and: [{ field: 'stage', operator: 'equals', value: 'Stale' }] },
          permissions: { read: 'all' as const },
        },
        {
          id: 'board_review',
          name: 'Quarterly board review',
          section: 'Board pack',
          filters: { and: [{ field: 'stage', operator: 'equals', value: 'Won' }] },
          permissions: { read: ['admin'] as readonly string[] },
        },
      ],
    },
  ],
  pages: [
    {
      name: 'deals',
      path: '/deals',
      meta: { lang: 'en-GB', title: 'Deals', description: 'Every deal of the brokerage' },
      components: [{ type: 'table' as const, dataSource: { table: 'deals' } }],
    },
  ],
}

const DEAL_ROWS = [
  "INSERT INTO deals (id, title, stage) VALUES (1, 'Harbour office lease', 'Lead'), (2, 'Mill loft sale', 'Stale'), (3, 'Quayside retail unit', 'Won'), (4, 'Granary studios', 'Stale')",
]

/** One section of the switcher, by its name. */
const viewSection = (page: Page, name: string): Locator =>
  viewsGroup(page).getByRole('group', { name, exact: true })

/**
 * A joinery's jobs board (-009 … -012). `Due soonest` is the default view: it
 * shows three of the six fields, in its own order, sorted by due date — an
 * order the ids do not share. `By crew` groups the jobs by crew. Both filter
 * on a reference every job has, so no row is ever left out and every
 * difference a test reads comes from `fields`, `sorts` or `groupBy`.
 */
const jobsViewsApp = {
  name: 'joinery-job-views',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [
    {
      id: 1,
      name: 'jobs',
      labelPlural: 'Jobs',
      fields: [
        { id: 1, name: 'reference', label: 'Reference', type: 'single-line-text' as const },
        { id: 2, name: 'client', label: 'Client', type: 'single-line-text' as const },
        {
          id: 3,
          name: 'crew',
          label: 'Crew',
          type: 'single-select' as const,
          options: ['Bench', 'Site'],
        },
        {
          id: 4,
          name: 'status',
          label: 'Status',
          type: 'single-select' as const,
          options: ['Planned', 'In progress'],
        },
        { id: 5, name: 'amount', label: 'Amount', type: 'decimal' as const },
        { id: 6, name: 'due_on', label: 'Due date', type: 'date' as const },
      ],
      permissions: { read: 'authenticated' as const },
      views: [
        {
          id: 'by_crew',
          name: 'By crew',
          // Every view filters — on a reference every job has — so the board
          // keeps its All Jobs entry (-013: a view filtering nothing would
          // already be "all", and the entry would be left out).
          filters: { and: [{ field: 'reference', operator: 'isNotEmpty' }] },
          groupBy: { field: 'crew', direction: 'asc' as const },
          permissions: { read: 'all' as const },
        },
        {
          id: 'due_soonest',
          name: 'Due soonest',
          isDefault: true,
          fields: ['reference', 'due_on', 'client'],
          filters: { and: [{ field: 'reference', operator: 'isNotEmpty' }] },
          sorts: [{ field: 'due_on', direction: 'asc' as const }],
          permissions: { read: 'all' as const },
        },
      ],
    },
  ],
  pages: [
    {
      name: 'jobs',
      path: '/jobs',
      meta: { lang: 'en-GB', title: 'Jobs', description: 'Jobs on the workshop board' },
      components: [{ type: 'table' as const, dataSource: { table: 'jobs' } }],
    },
  ],
}

/** Inserted in an order the due dates do not follow: by due date it is J-102, J-104, J-101, J-103. */
const JOB_ROWS = [
  `INSERT INTO jobs (reference, client, crew, status, amount, due_on) VALUES
    ('J-101', 'Boulangerie Fournier', 'Bench', 'Planned', 4850, '2026-11-20'),
    ('J-102', 'Cabinet Morel', 'Site', 'In progress', 12600, '2026-10-25'),
    ('J-103', 'Hôtel des Halles Enchantées', 'Bench', 'Planned', 7300, '2026-12-02'),
    ('J-104', 'Mairie de Valbrume', 'Site', 'Planned', 2100, '2026-10-30')`,
]

/** Every field label of the jobs table, in declaration order. */
const JOB_LABELS = ['Reference', 'Client', 'Crew', 'Status', 'Amount', 'Due date'] as const

/**
 * The field columns the grid draws, as their labels in order. A header holds
 * more than its label (a sort glyph, a resize handle) and the selection column
 * holds none, so each header is read for the one field label it contains.
 */
const fieldColumns = async (page: Page): Promise<readonly string[]> =>
  (await page.getByRole('columnheader').allInnerTexts())
    .map((text) => JOB_LABELS.find((label) => text.trim().startsWith(label)))
    .filter((label): label is (typeof JOB_LABELS)[number] => label !== undefined)

/** The job references of the rows, top to bottom. */
const rowReferences = async (page: Page): Promise<readonly string[]> =>
  (await dataRows(page).allInnerTexts()).map((text) => /J-\d{3}/.exec(text)?.[0] ?? '?')

/** The group headers a grouped grid draws. */
const groupHeaders = (page: Page): Locator => page.locator('[data-group-header]')

const PLANNER = {
  email: 'lea.roussel@atelier-leclerc.example',
  password: 'Chantier2026!',
  name: 'Léa Roussel',
}

/** Boot the jobs board, sign the planner in and open it. */
async function openJobsBoard(fixtures: {
  readonly page: Page
  readonly startServerWithSchema: (app: typeof jobsViewsApp) => Promise<unknown>
  readonly executeQuery: (sql: string[]) => Promise<unknown>
  readonly createAuthenticatedAdmin: (data: typeof PLANNER) => Promise<unknown>
}): Promise<void> {
  await fixtures.startServerWithSchema(jobsViewsApp)
  await fixtures.executeQuery(JOB_ROWS)
  await fixtures.createAuthenticatedAdmin(PLANNER)
  await openGrid(fixtures.page, '/jobs')
}

/**
 * A joinery's estimates register (-020 … -022). The grid declares the
 * internal notes column `visible: 'hidden'`: the author starts it unchecked
 * under View › Hide fields. Only an admin reads the margin. `Open estimates`,
 * the default, and `Sent` name no columns; `Pricing` names four, the notes and
 * the margin among them, so a view that lists its columns still shows the
 * notes, and a member still never sees the margin.
 */
const estimatesViewsApp = {
  name: 'joinery-estimate-views',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [
    {
      id: 1,
      name: 'estimates',
      labelPlural: 'Estimates',
      fields: [
        { id: 1, name: 'reference', label: 'Reference', type: 'single-line-text' as const },
        { id: 2, name: 'client', label: 'Client', type: 'single-line-text' as const },
        {
          id: 3,
          name: 'status',
          label: 'Status',
          type: 'single-select' as const,
          options: ['Draft', 'Sent'],
        },
        { id: 4, name: 'notes', label: 'Internal notes', type: 'single-line-text' as const },
        { id: 5, name: 'margin', label: 'Margin', type: 'decimal' as const },
      ],
      permissions: {
        read: 'authenticated' as const,
        fields: [{ field: 'margin', read: ['admin'] as readonly string[] }],
      },
      views: [
        {
          id: 'open_estimates',
          name: 'Open estimates',
          isDefault: true,
          filters: { and: [{ field: 'reference', operator: 'isNotEmpty' }] },
          permissions: { read: 'all' as const },
        },
        {
          id: 'pricing',
          name: 'Pricing',
          fields: ['reference', 'client', 'notes', 'margin'],
          filters: { and: [{ field: 'reference', operator: 'isNotEmpty' }] },
          permissions: { read: 'all' as const },
        },
        {
          id: 'sent',
          name: 'Sent',
          filters: { and: [{ field: 'status', operator: 'equals', value: 'Sent' }] },
          permissions: { read: 'all' as const },
        },
      ],
    },
  ],
  pages: [
    {
      name: 'estimates',
      path: '/estimates',
      meta: { lang: 'en-GB', title: 'Estimates', description: 'Estimates the workshop drew up' },
      components: [
        {
          type: 'table' as const,
          props: { id: 'estimate-grid' },
          dataSource: { table: 'estimates' },
          columns: [
            { field: 'reference', label: 'Reference' },
            { field: 'client', label: 'Client' },
            { field: 'status', label: 'Status' },
            { field: 'notes', label: 'Internal notes', visible: 'hidden' as const },
            { field: 'margin', label: 'Margin' },
          ],
        },
      ],
    },
  ],
}

/** Two sent estimates and one draft, each with a note and a margin no other cell repeats. */
const ESTIMATE_ROWS = [
  `INSERT INTO estimates (reference, client, status, notes, margin) VALUES
    ('E-2026-311', 'Boulangerie Fournier', 'Sent', 'Oak stock reserved', 1840.5),
    ('E-2026-312', 'Cabinet Morel', 'Draft', 'Awaiting site survey', 2975.25),
    ('E-2026-313', 'Hôtel des Halles Enchantées', 'Sent', 'Client asked for walnut', 4120.75)`,
]

/** Every column label of the estimates grid, in its order. */
const ESTIMATE_LABELS = ['Reference', 'Client', 'Status', 'Internal notes', 'Margin'] as const

/** The field columns the estimates grid draws, as their labels in order. */
const estimateColumns = async (page: Page): Promise<readonly string[]> =>
  (await page.getByRole('columnheader').allInnerTexts())
    .map((text) => ESTIMATE_LABELS.find((label) => text.trim().startsWith(label)))
    .filter((label): label is (typeof ESTIMATE_LABELS)[number] => label !== undefined)

/** The estimates grid's key in the reader's kept arrangements. */
const ESTIMATE_GRID_STATE = `/api/view-state/${encodeURIComponent('/estimates#estimate-grid')}`

const ESTIMATOR = {
  email: 'camille.berthier@atelier-leclerc.example',
  password: 'Devis2026!',
  name: 'Camille Berthier',
}

test.describe('US-PAGES-DATA-COMPONENTS-DATA-TABLE-VIEW-SWITCHER: the grid offers its table views', () => {
  test(
    'APP-PAGES-DATATABLE-VIEW-SWITCHER-001: a grid over a table that declares views draws a Views group above its rows, All first, then the default view, then the others in declaration order',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedAdmin }) => {
      // GIVEN: the quotes table declares three views, the default second in
      // declaration order, and the admin may open all three
      await startServerWithSchema(quotesViewsApp)
      await executeQuery(QUOTE_ROWS)
      await createAuthenticatedAdmin(ADMIN)

      // WHEN: the admin opens a grid bound to the table and to no view
      await openGrid(page, '/quotes')

      // THEN: the Views group offers All Quotes, the default view, then the
      // rest in the order they were declared
      await expect(viewsGroup(page)).toBeVisible()
      await expect(viewsGroup(page).getByRole('button')).toHaveText([
        'All Quotes',
        'Open quotes',
        'Sent this month',
        'Accepted quotes',
      ])

      // AND: the group sits above the rows
      const groupBox = await viewsGroup(page).boundingBox()
      const firstRowBox = await dataRows(page).first().boundingBox()
      expect(groupBox?.y ?? Infinity).toBeLessThan(firstRowBox?.y ?? -Infinity)
    }
  )

  test(
    'APP-PAGES-DATATABLE-VIEW-SWITCHER-002: a grid whose dataSource names a view opens with that view pressed',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedAdmin }) => {
      // GIVEN: a page whose grid is bound to the Open quotes view
      await startServerWithSchema(quotesViewsApp)
      await executeQuery(QUOTE_ROWS)
      await createAuthenticatedAdmin(ADMIN)

      // WHEN: the admin opens it
      await openGrid(page, '/open-quotes')

      // THEN: Open quotes is pressed, All Quotes is not, and the rows are the drafts
      await expect(viewEntry(page, 'Open quotes')).toHaveAttribute('aria-pressed', 'true')
      await expect(viewEntry(page, 'All Quotes')).toHaveAttribute('aria-pressed', 'false')
      await expect(dataRows(page)).toHaveCount(2)
    }
  )

  test(
    'APP-PAGES-DATATABLE-VIEW-SWITCHER-003: pressing a view re-reads the rows through that view records route and narrows them, and All restores every row',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedAdmin }) => {
      // GIVEN: the quotes grid showing all five quotes, its views listed from
      // the views route — read once, in the page itself as the block's entry of
      // that route, equal to the admin's own GET of it, or in the page's one
      // batch after load when the block left it out (DEC-1862), never as a GET
      await startServerWithSchema(quotesViewsApp)
      await executeQuery(QUOTE_ROWS)
      await createAuthenticatedAdmin(ADMIN)
      const opened = await openGridFromItsPage(page, '/quotes', 'quotes')
      expect(
        (await firstReadsOfTable(page, opened, 'quotes')).filter(
          (path) => path === '/api/tables/quotes/views'
        )
      ).toHaveLength(1)
      expect(opened.browserReads).not.toContain('GET /api/tables/quotes/views')
      // The grid opens on the default view (-009), so the admin first asks for
      // every quote
      await viewEntry(page, 'All Quotes').click()
      await expect(dataRows(page)).toHaveCount(5)

      // WHEN: the admin presses Sent this month
      const viewRead = page.waitForRequest((request) =>
        /\/api\/tables\/[^/]+\/views\/sent_this_month\/records/.test(request.url())
      )
      await viewEntry(page, 'Sent this month').click()

      // THEN: the rows were read through the view and are the two sent quotes
      await viewRead
      await expect(dataRows(page)).toHaveCount(2)
      await expect(page.getByRole('row').filter({ hasText: 'Q-2026-042' })).toBeVisible()
      await expect(page.getByRole('row').filter({ hasText: 'Q-2026-041' })).toHaveCount(0)
      await expect(viewEntry(page, 'Sent this month')).toHaveAttribute('aria-pressed', 'true')

      // WHEN: the admin presses All Quotes
      await viewEntry(page, 'All Quotes').click()

      // THEN: every quote is back — the table's own records, which the grid read
      // when it opened and may answer from what it already holds
      await expect(dataRows(page)).toHaveCount(5)
      await expect(viewEntry(page, 'All Quotes')).toHaveAttribute('aria-pressed', 'true')
    }
  )

  test(
    'APP-PAGES-DATATABLE-VIEW-SWITCHER-004: a switch lasts for the visit only, with no view in the address, and a reload opens the configured view — the table default when the grid names none',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedAdmin }) => {
      // GIVEN: the quotes grid, bound to no view and not opted into the address
      await startServerWithSchema(quotesViewsApp)
      await executeQuery(QUOTE_ROWS)
      await createAuthenticatedAdmin(ADMIN)
      await openGrid(page, '/quotes')

      // WHEN: the admin switches to Sent this month
      await viewEntry(page, 'Sent this month').click()
      await expect(dataRows(page)).toHaveCount(2)

      // THEN: the address does not carry the view
      expect(new URL(page.url()).searchParams.has('view')).toBe(false)

      // WHEN: the admin reloads
      await page.reload()
      await expect(dataRows(page).first()).toBeVisible()

      // THEN: the grid is back on the view its config gives it — the grid
      // names none, so the table's default, Open quotes, with its two drafts
      await expect(viewEntry(page, 'Open quotes')).toHaveAttribute('aria-pressed', 'true')
      await expect(viewEntry(page, 'Sent this month')).toHaveAttribute('aria-pressed', 'false')
      await expect(dataRows(page)).toHaveCount(2)
    }
  )

  test(
    'APP-PAGES-DATATABLE-VIEW-SWITCHER-005: a grid whose publishes carries url true writes the view into the address, and an address naming a view opens the grid on it',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedAdmin }) => {
      // GIVEN: the quotes grid that opts into the address
      await startServerWithSchema(quotesViewsApp)
      await executeQuery(QUOTE_ROWS)
      await createAuthenticatedAdmin(ADMIN)
      await openGrid(page, '/quotes-linked')

      // WHEN: the admin switches to Sent this month
      await viewEntry(page, 'Sent this month').click()
      await expect(dataRows(page)).toHaveCount(2)

      // THEN: the address names the view by its id
      await expect.poll(() => new URL(page.url()).searchParams.get('view')).toBe('sent_this_month')

      // WHEN: a colleague opens the address of the Open quotes view
      await openGrid(page, '/quotes-linked?view=open_quotes')

      // THEN: the grid opens on it
      await expect(viewEntry(page, 'Open quotes')).toHaveAttribute('aria-pressed', 'true')
      await expect(dataRows(page)).toHaveCount(2)
      await expect(page.getByRole('row').filter({ hasText: 'Q-2026-043' })).toBeVisible()
    }
  )

  test(
    'APP-PAGES-DATATABLE-VIEW-SWITCHER-006: a grid over a table that declares no views draws no Views group',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedAdmin }) => {
      // GIVEN: an app whose quotes table declares views and whose clients
      // table declares none
      await startServerWithSchema(quotesViewsApp)
      await executeQuery(QUOTE_ROWS)
      await createAuthenticatedAdmin(ADMIN)

      // WHEN: the admin opens the quotes grid (the control)
      await openGrid(page, '/quotes')

      // THEN: it has a switcher
      await expect(viewsGroup(page)).toBeVisible()

      // WHEN: the admin opens the clients grid
      await openGrid(page, '/clients')

      // THEN: it has none
      await expect(viewsGroup(page)).toHaveCount(0)
    }
  )

  test(
    'APP-PAGES-DATATABLE-VIEW-SWITCHER-007: the first entry names the table by its plural label, else by its name made readable',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedAdmin }) => {
      // GIVEN: a price_lists table that declares a view and no label
      await startServerWithSchema(quotesViewsApp)
      await executeQuery(QUOTE_ROWS)
      await createAuthenticatedAdmin(ADMIN)

      // WHEN: the admin opens its grid
      await openGrid(page, '/price-lists')

      // THEN: the first entry reads the table's name made readable
      await expect(viewsGroup(page).getByRole('button')).toHaveText(['All Price Lists', 'Current'])
      await expect(viewsGroup(page).getByRole('button', { name: /price_lists/ })).toHaveCount(0)
    }
  )

  test(
    'APP-PAGES-DATATABLE-VIEW-SWITCHER-008: a view the reader may not open is not offered',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedMember }) => {
      // GIVEN: a member, who may read quotes but not the admin-only Accepted
      // quotes view
      await startServerWithSchema(quotesViewsApp)
      await executeQuery(QUOTE_ROWS)
      await createAuthenticatedMember({
        email: 'theo.garnier@atelier-leclerc.example',
        password: 'Varlope2026!',
        name: 'Théo Garnier',
      })

      // WHEN: the member opens the quotes grid
      await openGrid(page, '/quotes')

      // THEN: the switcher offers the views the member may open, and not the other
      await expect(viewsGroup(page).getByRole('button')).toHaveText([
        'All Quotes',
        'Open quotes',
        'Sent this month',
      ])
      await expect(viewEntry(page, 'Accepted quotes')).toHaveCount(0)
    }
  )

  // ── a view applies all of itself: -009 … -012 ──

  test(
    'APP-PAGES-DATATABLE-VIEW-SWITCHER-009: a grid that names no view opens on the table default view, its entry pressed and its rows in the view sort',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedAdmin }) => {
      // GIVEN: a jobs table whose default view, Due soonest, sorts by due date
      // WHEN: the planner opens a grid bound to the table and to no view
      await openJobsBoard({ page, startServerWithSchema, executeQuery, createAuthenticatedAdmin })

      // THEN: Due soonest is the pressed entry, and All Jobs is not
      await expect(viewEntry(page, 'Due soonest')).toHaveAttribute('aria-pressed', 'true')
      await expect(viewEntry(page, 'All Jobs')).toHaveAttribute('aria-pressed', 'false')

      // AND: the rows come in the view's order — by due date, not by id
      await expect.poll(() => rowReferences(page)).toEqual(['J-102', 'J-104', 'J-101', 'J-103'])
    }
  )

  test(
    'APP-PAGES-DATATABLE-VIEW-SWITCHER-010: a view that lists fields shows those columns only, in the order it lists them',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedAdmin }) => {
      // GIVEN: the jobs board open on Due soonest, which lists reference,
      // due_on and client
      await openJobsBoard({ page, startServerWithSchema, executeQuery, createAuthenticatedAdmin })
      // WHEN: the planner reads the columns of the grid
      await expect(viewEntry(page, 'Due soonest')).toHaveAttribute('aria-pressed', 'true')

      // THEN: the grid draws those three columns, in the view's order — the
      // due date before the client, unlike the table's own order
      await expect.poll(() => fieldColumns(page)).toEqual(['Reference', 'Due date', 'Client'])

      // AND: the fields the view leaves out are not drawn
      for (const label of ['Crew', 'Status', 'Amount']) {
        await expect(page.getByRole('columnheader', { name: label }), label).toHaveCount(0)
      }
    }
  )

  test(
    'APP-PAGES-DATATABLE-VIEW-SWITCHER-011: pressing a view that groups draws its group headers, one per value',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedAdmin }) => {
      // GIVEN: the jobs board, two jobs on the bench crew and two on site
      await openJobsBoard({ page, startServerWithSchema, executeQuery, createAuthenticatedAdmin })

      // Control: the default view does not group
      await expect(groupHeaders(page)).toHaveCount(0)

      // WHEN: the planner presses By crew
      await viewEntry(page, 'By crew').click()
      await expect(viewEntry(page, 'By crew')).toHaveAttribute('aria-pressed', 'true')

      // THEN: the grid draws one group header per crew, Bench then Site
      await expect(groupHeaders(page)).toHaveCount(2)
      await expect(groupHeaders(page).nth(0)).toContainText('Bench')
      await expect(groupHeaders(page).nth(1)).toContainText('Site')

      // AND: every job is still listed, under its crew
      await expect(dataRows(page)).toHaveCount(4)
    }
  )

  test(
    'APP-PAGES-DATATABLE-VIEW-SWITCHER-012: pressing All shows every field of the table, in its own order, ungrouped',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedAdmin }) => {
      // GIVEN: the jobs board, switched to the grouping view
      await openJobsBoard({ page, startServerWithSchema, executeQuery, createAuthenticatedAdmin })
      await viewEntry(page, 'By crew').click()
      await expect(groupHeaders(page)).toHaveCount(2)

      // WHEN: the planner presses All Jobs
      await viewEntry(page, 'All Jobs').click()
      await expect(viewEntry(page, 'All Jobs')).toHaveAttribute('aria-pressed', 'true')

      // THEN: every field of the table is drawn, in declaration order
      await expect.poll(() => fieldColumns(page)).toEqual([...JOB_LABELS])

      // AND: the grouping is gone and every job is listed
      await expect(groupHeaders(page)).toHaveCount(0)
      await expect(dataRows(page)).toHaveCount(4)
    }
  )

  // A view that filters nothing already shows every row, so a second entry
  // for the same rows says nothing.
  test(
    'APP-PAGES-DATATABLE-VIEW-SWITCHER-013: a grid over a table one of whose readable views declares no filter draws no All entry, while a table whose every view filters keeps it first',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedAdmin }) => {
      // GIVEN: the joinery's invoices, whose default view "Every invoice" sorts
      // them newest first and filters nothing, beside an "Unpaid" view
      await startServerWithSchema(invoiceViewsApp)
      await executeQuery(INVOICE_ROWS)
      await createAuthenticatedAdmin(ADMIN)

      // WHEN: the admin opens a grid bound to the table
      await openGrid(page, '/invoices')

      // THEN: the switcher offers the two declared views only — "Every
      // invoice" already shows every row, so no "All Invoices" entry repeats it
      await expect(viewsGroup(page).getByRole('button')).toHaveText(['Every invoice', 'Unpaid'])
      await expect(viewEntry(page, 'All Invoices')).toHaveCount(0)
      await expect(viewEntry(page, 'Every invoice')).toHaveAttribute('aria-pressed', 'true')
      await expect(dataRows(page)).toHaveCount(3)

      // WHEN: the same admin opens the quotes register, every one of whose
      // views filters
      await startServerWithSchema(quotesViewsApp, { freshDatabase: true })
      await executeQuery(QUOTE_ROWS)
      await createAuthenticatedAdmin(ADMIN)
      await openGrid(page, '/quotes')

      // THEN: the All entry is kept, first
      await expect(viewsGroup(page).getByRole('button').first()).toHaveText('All Quotes')
    }
  )

  // ── the first read: never held for the views list it does not need ──
  //
  // Whether a default view routes the first records read is known to the server when it renders the
  // page, so that read never waits for the views list. The server plans both the first page
  // (through the default view when there is one) and the views list, each keyed by the reader's GET
  // (DEC-1670, amendment point 22). The server does not draw a switcher grid yet, so either read
  // can miss its brief allowance on a loaded machine and reach the grid in the page's one batch
  // after load instead (DEC-1862); each still arrives once. Drawing the grid on the server, so both
  // always ride in the page, is criterion 023.

  test(
    'APP-PAGES-DATATABLE-VIEW-SWITCHER-014: a grid over a table whose views name no default reads its first page at once, once, without waiting for the views list',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedAdmin }) => {
      // GIVEN: the price lists, whose one view (Current) is not a default
      await startServerWithSchema(quotesViewsApp)
      await executeQuery(QUOTE_ROWS)
      await createAuthenticatedAdmin(ADMIN)

      // WHEN: the admin opens the price lists grid
      const opened = await openGridFromItsPage(page, '/price-lists', 'price_lists')
      await expect(viewEntry(page, 'Current')).toBeVisible()

      // THEN: the rows are read once, table-wide — no view's records, since no
      // view is a default — and the views list beside them: neither answer
      // waited on the other. Each arrives once, in the page's block (equal to
      // the admin's own GET of its key, status and body) or, when the server
      // had not finished it in time, in the page's one batch after load, which
      // asks nothing the block carried (DEC-1862)
      expect(await firstReadsOfTable(page, opened, 'price_lists')).toEqual([
        '/api/tables/price_lists/records',
        '/api/tables/price_lists/views',
      ])
      await expect(dataRows(page)).toHaveCount(2)
    }
  )

  test(
    'APP-PAGES-DATATABLE-VIEW-SWITCHER-015: a grid over a table with a default view reads its first page through that view, once, without waiting for the views list, and never reads the table-wide page',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedAdmin }) => {
      // GIVEN: the quotes, whose default view Open quotes keeps the two drafts
      await startServerWithSchema(quotesViewsApp)
      await executeQuery(QUOTE_ROWS)
      await createAuthenticatedAdmin(ADMIN)

      // WHEN: the admin opens the quotes grid, which names no view
      const opened = await openGridFromItsPage(page, '/quotes', 'quotes')
      await expect(viewEntry(page, 'Open quotes')).toHaveAttribute('aria-pressed', 'true')

      // THEN: the rows are read once, through the default view, and the views
      // list beside them — and no table-wide read at all, not even one thrown
      // away. Each arrives once, in the page's block (equal to the admin's own
      // GET of its key, status and body) or in the page's one batch after load,
      // which asks nothing the block carried (DEC-1862)
      expect(await firstReadsOfTable(page, opened, 'quotes')).toEqual([
        '/api/tables/quotes/views',
        '/api/tables/quotes/views/open_quotes/records',
      ])

      // AND: the rows are the view's, the two drafts
      await expect(dataRows(page)).toHaveCount(2)
      await expect(page.getByRole('row').filter({ hasText: 'Q-2026-041' })).toBeVisible()
      await expect(page.getByRole('row').filter({ hasText: 'Q-2026-042' })).toHaveCount(0)
    }
  )

  // Pending (DEC-1862): the server does not draw a switcher grid yet, so this criterion stays out
  // of the regression.
  test.fixme(
    'APP-PAGES-DATATABLE-VIEW-SWITCHER-023: a grid that opens a view switcher arrives with its first page drawn in the page, like any grid: its rows are in the page’s HTML, its first page and its views list in its data block, and the browser reads neither after load',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedAdmin }) => {
      // GIVEN: the quotes, whose default view Open quotes keeps the two drafts
      await startServerWithSchema(quotesViewsApp)
      await executeQuery(QUOTE_ROWS)
      await createAuthenticatedAdmin(ADMIN)

      // WHEN: the admin requests the quotes page, as a browser that has not
      // run a line of its script yet would see it
      const response = await page.request.get('/quotes')
      expect(response.status()).toBe(200)
      const html = await response.text()
      const drawn = html.replace(/<script\b[^>]*>[\s\S]*?<\/script>/g, '')

      // THEN: the grid's first page is drawn in the page itself, through the
      // default view: the two drafts are there, the sent quote is not
      expect(drawn, 'the first draft drawn in the page').toContain('Q-2026-041')
      expect(drawn, 'the second draft drawn in the page').toContain('Q-2026-043')
      expect(drawn, 'a quote the default view leaves out').not.toContain('Q-2026-042')

      // AND: the page carries the first page and the views list, each equal to
      // the admin's own GET of its key: both are reads the drawing waits for
      const answers = pageDataAnswers(html)
      const keys = tableReadKeys(answers, 'quotes')
      expect(keys.map(pathOf).sort()).toEqual([
        '/api/tables/quotes/views',
        '/api/tables/quotes/views/open_quotes/records',
      ])
      await expectEntriesEqualToTheirGets(page, answers, keys)

      // WHEN: she opens it
      const { browserReads } = await openGridFromItsPage(page, '/quotes', 'quotes')

      // THEN: the grid shows the two drafts and the browser read neither again:
      // no records read, no views list, no batch
      await expect(dataRows(page)).toHaveCount(2)
      expect(browserReads).toEqual([])
    }
  )

  test(
    'APP-PAGES-DATATABLE-VIEW-SWITCHER-016:a grid with viewSwitcher false draws no Views group and keeps the view it is bound to, while the views stay readable through the API',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedAdmin }) => {
      // GIVEN: the quotes register, and a Quotes to chase page whose grid is bound
      // to Sent this month with viewSwitcher false
      await startServerWithSchema(quotesViewsApp)
      await executeQuery(QUOTE_ROWS)
      await createAuthenticatedAdmin(ADMIN)

      // WHEN: the admin opens a grid on the same table bound to a view (the control)
      await openGrid(page, '/open-quotes')

      // THEN: that grid draws the switcher
      await expect(viewsGroup(page)).toBeVisible()

      // WHEN: the admin opens the Quotes to chase page
      await openGrid(page, '/quotes-to-chase')

      // THEN: no Views group is drawn, and the grid keeps its view: the two sent quotes
      await expect(viewsGroup(page)).toHaveCount(0)
      await expect(dataRows(page)).toHaveCount(2)
      await expect(page.getByRole('row').filter({ hasText: 'Q-2026-042' })).toBeVisible()
      await expect(page.getByRole('row').filter({ hasText: 'Q-2026-044' })).toBeVisible()
      await expect(page.getByRole('row').filter({ hasText: 'Q-2026-041' })).toHaveCount(0)

      // AND: hiding the switcher restricts nothing: the views are still listed to her
      const views = await page.request.get('/api/tables/quotes/views')
      expect(views.status()).toBe(200)
      expect(JSON.stringify(await views.json())).toContain('open_quotes')
    }
  )

  test(
    'APP-PAGES-DATATABLE-VIEW-SWITCHER-017: views naming a section are listed under its heading after the views naming none, each section where it first appears, its default view first and the rest in declaration order',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedMember }) => {
      // GIVEN: the deals table, whose views are spread over Sales and Reporting,
      // and Theo, a member who may open every view but the board review
      await startServerWithSchema(dealsSectionsApp)
      await executeQuery(DEAL_ROWS)
      await createAuthenticatedMember({ email: 'theo@brokerage.example' })

      // WHEN: he opens the deals grid
      await openGrid(page, '/deals')

      // THEN: the entries come in order: the views naming no section, then Sales, then Reporting
      await expect(viewsGroup(page).getByRole('button')).toHaveText([
        'All Deals',
        'Open deals',
        'Stale deals',
        'Pipeline',
        'Won',
      ])

      // AND: Sales holds its default view first, then Pipeline, under its heading
      await expect(viewSection(page, 'Sales')).toBeVisible()
      await expect(viewSection(page, 'Sales')).toContainText('Sales')
      await expect(viewSection(page, 'Sales').getByRole('button')).toHaveText([
        'Stale deals',
        'Pipeline',
      ])
      await expect(viewSection(page, 'Reporting').getByRole('button')).toHaveText(['Won'])

      // AND: the views naming no section sit in no section
      await expect(
        page.locator('[data-slot="data-table-view-section"]').getByRole('button', {
          name: 'Open deals',
          exact: true,
        })
      ).toHaveCount(0)

      // AND: the grid opens on the default view, and pressing Won switches to it
      await expect(viewEntry(page, 'Stale deals')).toHaveAttribute('aria-pressed', 'true')
      await viewEntry(page, 'Won').click()
      await expect(dataRows(page)).toHaveCount(1)
      await expect(page.getByRole('row').filter({ hasText: 'Quayside retail unit' })).toBeVisible()
    }
  )

  test(
    'APP-PAGES-DATATABLE-VIEW-SWITCHER-018: a section whose views the reader may not open is not drawn, and its name is not in her page',
    { tag: ['@spec', '@domain:pages'] },
    async ({
      page,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedMember,
      createAuthenticatedAdmin,
    }) => {
      // GIVEN: the deals table, whose Board pack section holds one view open to admins only
      await startServerWithSchema(dealsSectionsApp)
      await executeQuery(DEAL_ROWS)

      // WHEN (control): Ines, an admin, opens the deals grid
      await createAuthenticatedAdmin({ email: 'ines@brokerage.example' })
      await openGrid(page, '/deals')

      // THEN: she finds the Board pack section and its view
      await expect(viewSection(page, 'Board pack').getByRole('button')).toHaveText([
        'Quarterly board review',
      ])

      // WHEN: Theo, a member, opens the same grid
      await page.context().clearCookies()
      await createAuthenticatedMember({ email: 'theo@brokerage.example' })
      await openGrid(page, '/deals')
      await expect(viewSection(page, 'Sales')).toBeVisible()

      // THEN: no Board pack section is drawn for him, and its name is nowhere in his page
      await expect(viewSection(page, 'Board pack')).toHaveCount(0)
      expect(await page.content()).not.toContain('Board pack')
      expect(await page.content()).not.toContain('Quarterly board review')
    }
  )

  test(
    "APP-PAGES-DATATABLE-VIEW-SWITCHER-019: the list of a table's views answers each view's section, for the views the caller may open",
    { tag: ['@spec', '@domain:pages'] },
    async ({ request, startServerWithSchema, createAuthenticatedMember }) => {
      // GIVEN: the deals table and Theo, a member
      await startServerWithSchema(dealsSectionsApp)
      await createAuthenticatedMember({ email: 'theo@brokerage.example' })

      // WHEN: he lists the views of the deals table
      const response = await request.get('/api/tables/deals/views')
      expect(response.status(), await response.text()).toBe(200)
      const views = (await response.json()) as ReadonlyArray<{
        readonly id: string
        readonly section?: string
      }>

      // THEN: each view he may open carries its section, and a view naming none carries none
      const sectionOf = Object.fromEntries(views.map((view) => [view.id, view.section ?? null]))
      expect(sectionOf).toEqual({
        open_deals: null,
        pipeline: 'Sales',
        won: 'Reporting',
        stale: 'Sales',
      })

      // AND: the board review, which he may not open, is not listed, nor its section
      expect(JSON.stringify(views)).not.toContain('Board pack')
    }
  )

  test(
    'APP-PAGES-DATATABLE-VIEW-SWITCHER-020: a view that names no columns shows the columns as the author started them, so a column declared hidden stays hidden, after a view naming columns and back on All',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedAdmin }) => {
      // GIVEN: the estimates register, whose grid starts its internal notes hidden, and an admin
      await startServerWithSchema(estimatesViewsApp)
      await executeQuery(ESTIMATE_ROWS)
      await createAuthenticatedAdmin(ESTIMATOR)

      // WHEN: she opens it on its default view, which names no columns
      await openGrid(page, '/estimates')
      await waitForIslandReady(page)

      // THEN: the grid opens as the author started it, the notes hidden
      await expect(viewEntry(page, 'Open estimates')).toHaveAttribute('aria-pressed', 'true')
      await expect
        .poll(() => estimateColumns(page))
        .toEqual(['Reference', 'Client', 'Status', 'Margin'])

      // WHEN: she presses Pricing, a view that names its columns
      await viewEntry(page, 'Pricing').click()

      // THEN: the view's own list shows, the notes among them
      await expect(viewEntry(page, 'Pricing')).toHaveAttribute('aria-pressed', 'true')
      await expect
        .poll(() => estimateColumns(page))
        .toEqual(['Reference', 'Client', 'Internal notes', 'Margin'])

      // WHEN: she presses Sent, a view that names no columns
      await viewEntry(page, 'Sent').click()

      // THEN: the columns are the author's again, the notes hidden
      await expect(viewEntry(page, 'Sent')).toHaveAttribute('aria-pressed', 'true')
      await expect(dataRows(page)).toHaveCount(2)
      await expect
        .poll(() => estimateColumns(page))
        .toEqual(['Reference', 'Client', 'Status', 'Margin'])
      await expect(page.getByRole('cell', { name: 'Oak stock reserved' })).toHaveCount(0)

      // WHEN: she goes back to every estimate, through no view
      await viewEntry(page, 'All Estimates').click()

      // THEN: the notes are still hidden
      await expect(viewEntry(page, 'All Estimates')).toHaveAttribute('aria-pressed', 'true')
      await expect(dataRows(page)).toHaveCount(3)
      await expect
        .poll(() => estimateColumns(page))
        .toEqual(['Reference', 'Client', 'Status', 'Margin'])
      await expect(page.getByRole('cell', { name: 'Awaiting site survey' })).toHaveCount(0)
    }
  )

  test(
    'APP-PAGES-DATATABLE-VIEW-SWITCHER-021: a field the reader may not read is never drawn, in a view that names it nor in one that names no columns',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedMember }) => {
      // GIVEN: the estimates register, whose margin only an admin reads, and a member
      await startServerWithSchema(estimatesViewsApp)
      await executeQuery(ESTIMATE_ROWS)
      await createAuthenticatedMember({ email: 'theo.marchand@atelier-leclerc.example' })

      // WHEN: he opens it, then presses Pricing, which names the margin, then Sent and All
      await openGrid(page, '/estimates')
      await waitForIslandReady(page)
      const seen: Array<readonly string[]> = [await estimateColumns(page)]
      for (const entry of ['Pricing', 'Sent', 'All Estimates']) {
        await viewEntry(page, entry).click()
        await expect(viewEntry(page, entry)).toHaveAttribute('aria-pressed', 'true')
        seen.push(await estimateColumns(page))

        // THEN: no margin column, and no margin value, in any of them
        await expect(page.getByRole('columnheader', { name: 'Margin' }), entry).toHaveCount(0)
        const grid = await page.getByRole('table').innerText()
        for (const value of ['1840', '2975', '4120', '1,840', '2,975', '4,120']) {
          expect(grid, `${entry} shows ${value}`).not.toContain(value)
        }
      }

      // AND: the grid did draw his readable columns, so the absence is not an empty grid
      expect(seen[1]).toEqual(['Reference', 'Client', 'Internal notes'])
      await expect(page.getByRole('cell', { name: 'E-2026-312' })).toBeVisible()
    }
  )

  test(
    'APP-PAGES-DATATABLE-VIEW-SWITCHER-022: a column the reader keeps shown stays shown on a view that names no columns, although the author started it hidden',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedAdmin }) => {
      // GIVEN: the estimates register and an admin who keeps its internal notes shown
      await startServerWithSchema(estimatesViewsApp)
      await executeQuery(ESTIMATE_ROWS)
      await createAuthenticatedAdmin(ESTIMATOR)
      const kept = await page.request.put(ESTIMATE_GRID_STATE, {
        data: { state: { columnVisibility: { notes: true } } },
      })
      expect(kept.status(), await kept.text()).toBe(200)

      // WHEN: she opens it, presses Pricing, then Sent, which names no columns
      await openGrid(page, '/estimates')
      await waitForIslandReady(page)
      await expect
        .poll(() => estimateColumns(page))
        .toEqual(['Reference', 'Client', 'Status', 'Internal notes', 'Margin'])
      await viewEntry(page, 'Pricing').click()
      await expect(viewEntry(page, 'Pricing')).toHaveAttribute('aria-pressed', 'true')
      await viewEntry(page, 'Sent').click()
      await expect(viewEntry(page, 'Sent')).toHaveAttribute('aria-pressed', 'true')

      // THEN: her arrangement wins over the author's start: the notes are shown
      await expect
        .poll(() => estimateColumns(page))
        .toEqual(['Reference', 'Client', 'Status', 'Internal notes', 'Margin'])
      await expect(page.getByRole('cell', { name: 'Oak stock reserved' })).toBeVisible()

      // AND: on All too
      await viewEntry(page, 'All Estimates').click()
      await expect(viewEntry(page, 'All Estimates')).toHaveAttribute('aria-pressed', 'true')
      await expect(page.getByRole('cell', { name: 'Awaiting site survey' })).toBeVisible()
    }
  )

  test(
    'APP-PAGES-DATATABLE-VIEW-SWITCHER-REGRESSION: a joiner moves between all quotes, open quotes and quotes sent this month from above the grid, and a reload puts the grid back',
    { tag: ['@regression', '@domain:pages'] },
    async ({
      page,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
    }) => {
      await test.step('Setup: the quotes register with three views, the admin signed in', async () => {
        await startServerWithSchema(quotesViewsApp)
        await executeQuery(QUOTE_ROWS)
        await createAuthenticatedAdmin(ADMIN)
        await openGrid(page, '/quotes')
      })

      await test.step('APP-PAGES-DATATABLE-VIEW-SWITCHER-001: All, the default view, then declaration order', async () => {
        await expect(viewsGroup(page).getByRole('button')).toHaveText([
          'All Quotes',
          'Open quotes',
          'Sent this month',
          'Accepted quotes',
        ])
        const groupBox = await viewsGroup(page).boundingBox()
        const firstRowBox = await dataRows(page).first().boundingBox()
        expect(groupBox?.y ?? Infinity).toBeLessThan(firstRowBox?.y ?? -Infinity)
      })

      await test.step('APP-PAGES-DATATABLE-VIEW-SWITCHER-003: a view narrows the rows through its route', async () => {
        const viewRead = page.waitForRequest((request) =>
          /\/api\/tables\/[^/]+\/views\/sent_this_month\/records/.test(request.url())
        )
        await viewEntry(page, 'Sent this month').click()
        await viewRead
        await expect(dataRows(page)).toHaveCount(2)
      })

      await test.step('APP-PAGES-DATATABLE-VIEW-SWITCHER-004: the switch is not in the address, and a reload opens the table default view', async () => {
        await expect(viewEntry(page, 'Sent this month')).toHaveAttribute('aria-pressed', 'true')
        expect(new URL(page.url()).searchParams.has('view')).toBe(false)
        await page.reload()
        await expect(dataRows(page).first()).toBeVisible()
        await expect(viewEntry(page, 'Open quotes')).toHaveAttribute('aria-pressed', 'true')
        await expect(viewEntry(page, 'Sent this month')).toHaveAttribute('aria-pressed', 'false')
        await expect(dataRows(page)).toHaveCount(2)
      })

      await test.step('APP-PAGES-DATATABLE-VIEW-SWITCHER-002: a view-bound grid opens on its view', async () => {
        await openGrid(page, '/open-quotes')
        await expect(viewEntry(page, 'Open quotes')).toHaveAttribute('aria-pressed', 'true')
      })

      await test.step('APP-PAGES-DATATABLE-VIEW-SWITCHER-005: an opted-in grid keeps the view in the address', async () => {
        await openGrid(page, '/quotes-linked')
        await viewEntry(page, 'Sent this month').click()
        await expect
          .poll(() => new URL(page.url()).searchParams.get('view'))
          .toBe('sent_this_month')
        await openGrid(page, '/quotes-linked?view=open_quotes')
        await expect(viewEntry(page, 'Open quotes')).toHaveAttribute('aria-pressed', 'true')
      })

      await test.step('APP-PAGES-DATATABLE-VIEW-SWITCHER-006: a table without views has no switcher', async () => {
        await openGrid(page, '/clients')
        await expect(viewsGroup(page)).toHaveCount(0)
      })

      await test.step('APP-PAGES-DATATABLE-VIEW-SWITCHER-007: an unlabelled table is named readably', async () => {
        await openGrid(page, '/price-lists')
        await expect(viewEntry(page, 'All Price Lists')).toBeVisible()
      })

      await test.step('APP-PAGES-DATATABLE-VIEW-SWITCHER-014: no default view, one table-wide read in the page beside the views list', async () => {
        const opened = await openGridFromItsPage(page, '/price-lists', 'price_lists')
        await expect(viewEntry(page, 'Current')).toBeVisible()
        expect(await firstReadsOfTable(page, opened, 'price_lists')).toEqual([
          '/api/tables/price_lists/records',
          '/api/tables/price_lists/views',
        ])
        await expect(dataRows(page)).toHaveCount(2)
      })

      await test.step('APP-PAGES-DATATABLE-VIEW-SWITCHER-015: a default view routes the one first read, in the page beside the views list', async () => {
        const opened = await openGridFromItsPage(page, '/quotes', 'quotes')
        await expect(viewEntry(page, 'Open quotes')).toHaveAttribute('aria-pressed', 'true')
        expect(await firstReadsOfTable(page, opened, 'quotes')).toEqual([
          '/api/tables/quotes/views',
          '/api/tables/quotes/views/open_quotes/records',
        ])
        await expect(dataRows(page)).toHaveCount(2)
      })

      await test.step('APP-PAGES-DATATABLE-VIEW-SWITCHER-016: viewSwitcher false draws no Views group and keeps the bound view', async () => {
        await openGrid(page, '/quotes-to-chase')
        await expect(viewsGroup(page)).toHaveCount(0)
        await expect(dataRows(page)).toHaveCount(2)
        await expect(page.getByRole('row').filter({ hasText: 'Q-2026-041' })).toHaveCount(0)
        const views = await page.request.get('/api/tables/quotes/views')
        expect(views.status()).toBe(200)
      })

      await test.step('APP-PAGES-DATATABLE-VIEW-SWITCHER-008: a member is not offered the admin-only view', async () => {
        await createAuthenticatedMember({
          email: 'theo.garnier@atelier-leclerc.example',
          password: 'Varlope2026!',
          name: 'Théo Garnier',
        })
        await openGrid(page, '/quotes')
        await expect(viewEntry(page, 'Accepted quotes')).toHaveCount(0)
        await expect(viewEntry(page, 'Open quotes')).toBeVisible()
      })

      await test.step('APP-PAGES-DATATABLE-VIEW-SWITCHER-009: a grid that names no view opens on the table default view, pressed, its rows in the view sort', async () => {
        await startServerWithSchema(jobsViewsApp, { freshDatabase: true })
        await executeQuery(JOB_ROWS)
        await createAuthenticatedAdmin(PLANNER)
        await openGrid(page, '/jobs')
        await expect(viewEntry(page, 'Due soonest')).toHaveAttribute('aria-pressed', 'true')
        await expect(viewEntry(page, 'All Jobs')).toHaveAttribute('aria-pressed', 'false')
        await expect.poll(() => rowReferences(page)).toEqual(['J-102', 'J-104', 'J-101', 'J-103'])
      })

      await test.step('APP-PAGES-DATATABLE-VIEW-SWITCHER-010: a view that lists fields shows those columns only, in its order', async () => {
        await expect.poll(() => fieldColumns(page)).toEqual(['Reference', 'Due date', 'Client'])
        for (const label of ['Crew', 'Status', 'Amount']) {
          await expect(page.getByRole('columnheader', { name: label }), label).toHaveCount(0)
        }
      })

      await test.step('APP-PAGES-DATATABLE-VIEW-SWITCHER-011: pressing a view that groups draws one group header per value', async () => {
        await expect(groupHeaders(page)).toHaveCount(0)
        await viewEntry(page, 'By crew').click()
        await expect(viewEntry(page, 'By crew')).toHaveAttribute('aria-pressed', 'true')
        await expect(groupHeaders(page)).toHaveCount(2)
        await expect(groupHeaders(page).nth(0)).toContainText('Bench')
        await expect(groupHeaders(page).nth(1)).toContainText('Site')
        await expect(dataRows(page)).toHaveCount(4)
      })

      await test.step('APP-PAGES-DATATABLE-VIEW-SWITCHER-012: pressing All shows every field in the table order, ungrouped', async () => {
        await viewEntry(page, 'All Jobs').click()
        await expect(viewEntry(page, 'All Jobs')).toHaveAttribute('aria-pressed', 'true')
        await expect.poll(() => fieldColumns(page)).toEqual([...JOB_LABELS])
        await expect(groupHeaders(page)).toHaveCount(0)
        await expect(dataRows(page)).toHaveCount(4)
      })

      await test.step('APP-PAGES-DATATABLE-VIEW-SWITCHER-013: a table with a view that filters nothing draws no All entry', async () => {
        await startServerWithSchema(invoiceViewsApp, { freshDatabase: true })
        await executeQuery(INVOICE_ROWS)
        await createAuthenticatedAdmin(ADMIN)
        await openGrid(page, '/invoices')
        await expect(viewsGroup(page).getByRole('button')).toHaveText(['Every invoice', 'Unpaid'])
        await expect(viewEntry(page, 'All Invoices')).toHaveCount(0)
        await expect(viewEntry(page, 'Every invoice')).toHaveAttribute('aria-pressed', 'true')
        await expect(dataRows(page)).toHaveCount(3)
      })

      await test.step('APP-PAGES-DATATABLE-VIEW-SWITCHER-019: the views list answers each view section, for the views the caller may open', async () => {
        await startServerWithSchema(dealsSectionsApp, { freshDatabase: true })
        await executeQuery(DEAL_ROWS)
        await createAuthenticatedAdmin({ email: 'ines@brokerage.example' })
        const response = await page.request.get('/api/tables/deals/views')
        expect(response.status()).toBe(200)
        const views = (await response.json()) as ReadonlyArray<{
          readonly id: string
          readonly section?: string
        }>
        expect(Object.fromEntries(views.map((view) => [view.id, view.section ?? null]))).toEqual({
          open_deals: null,
          pipeline: 'Sales',
          won: 'Reporting',
          stale: 'Sales',
          board_review: 'Board pack',
        })
      })

      await test.step('APP-PAGES-DATATABLE-VIEW-SWITCHER-017: views naming a section are listed under its heading, after the views naming none', async () => {
        await openGrid(page, '/deals')
        await expect(viewsGroup(page).getByRole('button')).toHaveText([
          'All Deals',
          'Open deals',
          'Stale deals',
          'Pipeline',
          'Won',
          'Quarterly board review',
        ])
        await expect(viewSection(page, 'Sales').getByRole('button')).toHaveText([
          'Stale deals',
          'Pipeline',
        ])
        await expect(viewEntry(page, 'Stale deals')).toHaveAttribute('aria-pressed', 'true')
        await viewEntry(page, 'Won').click()
        await expect(dataRows(page)).toHaveCount(1)
      })

      await test.step('APP-PAGES-DATATABLE-VIEW-SWITCHER-018: a section whose views the reader may not open is not drawn', async () => {
        await expect(viewSection(page, 'Board pack').getByRole('button')).toHaveText([
          'Quarterly board review',
        ])
        await page.context().clearCookies()
        await createAuthenticatedMember({ email: 'theo@brokerage.example' })
        await openGrid(page, '/deals')
        await expect(viewSection(page, 'Sales')).toBeVisible()
        await expect(viewSection(page, 'Board pack')).toHaveCount(0)
        expect(await page.content()).not.toContain('Board pack')
      })

      await test.step('APP-PAGES-DATATABLE-VIEW-SWITCHER-021: a field the reader may not read is never drawn, in any view', async () => {
        await startServerWithSchema(estimatesViewsApp, { freshDatabase: true })
        await executeQuery(ESTIMATE_ROWS)
        await page.context().clearCookies()
        await createAuthenticatedMember({ email: 'theo.marchand@atelier-leclerc.example' })
        await openGrid(page, '/estimates')
        await waitForIslandReady(page)
        for (const entry of ['Pricing', 'Sent', 'All Estimates']) {
          await viewEntry(page, entry).click()
          await expect(viewEntry(page, entry)).toHaveAttribute('aria-pressed', 'true')
          await expect(page.getByRole('columnheader', { name: 'Margin' }), entry).toHaveCount(0)
          expect(await page.getByRole('table').innerText(), entry).not.toContain('4120')
        }
        await expect(page.getByRole('cell', { name: 'E-2026-312' })).toBeVisible()
      })

      await test.step('Setup: the estimator signs in to the estimates register', async () => {
        await page.context().clearCookies()
        await createAuthenticatedAdmin(ESTIMATOR)
      })

      await test.step('APP-PAGES-DATATABLE-VIEW-SWITCHER-020: a view that names no columns keeps the columns the author hid, after a view naming columns and on All', async () => {
        await openGrid(page, '/estimates')
        await waitForIslandReady(page)
        await expect
          .poll(() => estimateColumns(page))
          .toEqual(['Reference', 'Client', 'Status', 'Margin'])
        await viewEntry(page, 'Pricing').click()
        await expect(viewEntry(page, 'Pricing')).toHaveAttribute('aria-pressed', 'true')
        await expect
          .poll(() => estimateColumns(page))
          .toEqual(['Reference', 'Client', 'Internal notes', 'Margin'])
        await viewEntry(page, 'Sent').click()
        await expect(viewEntry(page, 'Sent')).toHaveAttribute('aria-pressed', 'true')
        await expect
          .poll(() => estimateColumns(page))
          .toEqual(['Reference', 'Client', 'Status', 'Margin'])
        await expect(page.getByRole('cell', { name: 'Oak stock reserved' })).toHaveCount(0)
        await viewEntry(page, 'All Estimates').click()
        await expect(viewEntry(page, 'All Estimates')).toHaveAttribute('aria-pressed', 'true')
        await expect
          .poll(() => estimateColumns(page))
          .toEqual(['Reference', 'Client', 'Status', 'Margin'])
        await expect(page.getByRole('cell', { name: 'Awaiting site survey' })).toHaveCount(0)
      })

      await test.step('APP-PAGES-DATATABLE-VIEW-SWITCHER-022: a column the reader keeps shown stays shown on a view that names no columns', async () => {
        const kept = await page.request.put(ESTIMATE_GRID_STATE, {
          data: { state: { columnVisibility: { notes: true } } },
        })
        expect(kept.status(), await kept.text()).toBe(200)
        await openGrid(page, '/estimates')
        await waitForIslandReady(page)
        await viewEntry(page, 'Pricing').click()
        await expect(viewEntry(page, 'Pricing')).toHaveAttribute('aria-pressed', 'true')
        await viewEntry(page, 'Sent').click()
        await expect(viewEntry(page, 'Sent')).toHaveAttribute('aria-pressed', 'true')
        await expect
          .poll(() => estimateColumns(page))
          .toEqual(['Reference', 'Client', 'Status', 'Internal notes', 'Margin'])
        await expect(page.getByRole('cell', { name: 'Oak stock reserved' })).toBeVisible()
      })
    }
  )
})
