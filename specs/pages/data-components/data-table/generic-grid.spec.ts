/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import type { AppEncoded } from '@/domain/models/app'
import type { ExecuteQueryFn } from '@/specs/fixtures/types'
import type { Locator, Page } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * E2E specs for the generic grid.
 *
 * Source story: docs/user-stories/as-developer/pages/data-components/data-table.md
 *   → US-PAGES-DATA-COMPONENTS-DATA-TABLE-GENERIC-GRID (DEC-620)
 */

// ============================================================================
// THE GENERIC GRID (APP-PAGES-DATATABLE-127 … -138, -142 … -144)
//
// One grid serves every table an app declares — the operator console's Records
// page derives its columns from whichever table the address names — so what it
// shows comes from the config alone: headers read like words, the reader may
// group, trim and resize rows (kept across visits for a signed-in reader), the pager and the selection share
// the bottom bar, an empty table says so in the table's own words, and a narrow
// screen keeps each row's name in view, opens a row with a tap, says when more
// columns wait to the right, and names a clipped value in full.
// ============================================================================

/** The admin every quotes test signs in as (the tables below grant by role). */
const GRID_ADMIN = {
  email: 'marion.leclerc@atelier-leclerc.example',
  password: 'Menuiserie2026!',
  name: 'Marion Leclerc',
}

/** One hundred and forty-two quotes — six pages of 25, the last one short. */
const QUOTES_142 = `INSERT INTO quotes (reference, client, status, amount, site_visit, signed)
  SELECT 'Q-2026-' || lpad(g::text, 3, '0'),
         (ARRAY['Boulangerie Fournier', 'Cabinet Morel', 'Hôtel des Halles Enchantées', 'Mairie de Valbrume'])[1 + g % 4],
         (ARRAY['Draft', 'Sent', 'Accepted'])[1 + g % 3],
         850 + g * 37,
         DATE '2026-09-01' + (g % 28),
         g % 5 = 0
  FROM generate_series(1, 142) AS g`

/**
 * A joinery's quotes register: paginated, selectable, with one bulk action.
 *
 * It declares no `rowHeight`, so its readers keep the Row height control
 * (`-129`, `-130`, `-147`, `-148`): a grid that declares one offers none
 * (`-152`).
 */
const quotesRegisterApp = {
  name: 'joinery-quotes-register',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  tables: [
    {
      name: 'quotes',
      labelPlural: 'Quotes',
      fields: [
        { name: 'reference', type: 'single-line-text' },
        { name: 'client', type: 'single-line-text' },
        { name: 'status', type: 'single-select', options: ['Draft', 'Sent', 'Accepted'] },
        { name: 'amount', type: 'decimal' },
        { name: 'site_visit', type: 'date' },
        { name: 'signed', type: 'checkbox' },
      ],
      permissions: {
        read: 'authenticated',
        create: ['admin'],
        update: ['admin'],
        delete: ['admin'],
      },
    },
    {
      name: 'suppliers',
      labelPlural: 'Suppliers',
      fields: [
        { name: 'name', type: 'single-line-text' },
        { name: 'city', type: 'single-line-text' },
      ],
      permissions: { read: 'authenticated', delete: ['admin'] },
    },
  ],
  pages: [
    {
      name: 'quotes',
      path: '/quotes',
      meta: { lang: 'en-GB', title: 'Quotes', description: 'Every quote the workshop sent' },
      components: [
        {
          type: 'table',
          dataSource: { table: 'quotes' },
          pagination: { pageSize: 25 },
          selection: { mode: 'multiple' },
          bulkActions: [
            {
              label: 'Mark as sent',
              action: { type: 'crud', operation: 'update', table: 'quotes' },
            },
          ],
        },
      ],
    },
    {
      // Selectable, and numbering no pages: a table-bound grid with no
      // `pagination` key numbers its pages anyway, so this one loads more
      // instead. Its bottom bar is drawn for the selection and counts rows.
      name: 'suppliers',
      path: '/suppliers',
      meta: { lang: 'en-GB', title: 'Suppliers', description: 'Timber and hardware suppliers' },
      components: [
        {
          type: 'table',
          dataSource: { table: 'suppliers' },
          pagination: { style: 'loadMore' },
          selection: { mode: 'multiple' },
        },
      ],
    },
  ],
} as const

/**
 * The same register, its grid declaring `viewOptions: 'toolbar'` (`-147`).
 *
 * A grid draws no search box of its own: the page composes the toolbar — a
 * `role="toolbar"` row whose search box publishes on the channel the grid
 * subscribes to — and the grid appends its View menu to the end of that row.
 * The search box keeps a bounded width so the View menu shares its row.
 */
const quotesRegisterWithToolbarViewOptions = (): AppEncoded => ({
  ...quotesRegisterApp,
  pages: [
    {
      ...quotesRegisterApp.pages[0],
      components: [
        {
          type: 'container',
          element: 'div',
          props: {
            role: 'toolbar',
            'aria-label': 'Quote controls',
            className: 'flex flex-wrap items-center gap-2',
          },
          children: [
            {
              type: 'search-input',
              placeholder: 'Search quotes',
              props: {
                'aria-label': 'Search quotes',
                className: 'h-8 w-full sm:w-[150px] lg:w-[250px]',
              },
              publishes: { bindTo: 'quotes-filter', param: 'q' },
            },
          ],
        },
        {
          ...quotesRegisterApp.pages[0].components[0],
          dataSource: { table: 'quotes', bindTo: 'quotes-filter', sharedFilter: {} },
          viewOptions: 'toolbar',
        },
      ],
    },
    quotesRegisterApp.pages[1],
  ],
})

/** The note the quotes grid carries in its footer (`-155`). */
const QUOTES_CAPTION = 'Quotes older than two years are archived and not listed here.'

/** The same register, its grid declaring a `caption` (`-155`). */
const quotesRegisterWithCaption = (): AppEncoded => ({
  ...quotesRegisterApp,
  pages: [
    {
      ...quotesRegisterApp.pages[0],
      components: [{ ...quotesRegisterApp.pages[0].components[0], caption: QUOTES_CAPTION }],
    },
    quotesRegisterApp.pages[1],
  ],
})
/** A quotes grid column, as the register below declares it. */
type QuoteColumn = {
  readonly field: 'reference' | 'client' | 'status' | 'amount' | 'site_visit' | 'signed'
  readonly visible?: boolean | 'hidden'
}

/**
 * The same register, its grid declaring its columns (`-150`, `-151`): the
 * office keeps the amount one click away and has no use for the site visit
 * on this page.
 */
const quotesRegisterWithColumns = (columns: readonly QuoteColumn[]): AppEncoded => ({
  ...quotesRegisterApp,
  pages: [
    {
      ...quotesRegisterApp.pages[0],
      components: [{ ...quotesRegisterApp.pages[0].components[0], columns }],
    },
    quotesRegisterApp.pages[1],
  ],
})

/** The grid's bottom bar. */
const bottomBar = (page: Page): Locator => page.locator('nav[data-slot="data-table-pagination"]')

/** The selection bar, wherever it is drawn. */
const selectionBar = (page: Page): Locator => page.locator('[data-slot="data-table-bulk-actions"]')

/** Boot the register with 142 quotes and sign the admin in, on the quotes grid. */
async function openQuotesRegister(fixtures: {
  readonly page: Page
  readonly startServerWithSchema: (app: typeof quotesRegisterApp) => Promise<unknown>
  readonly executeQuery: (sql: string) => Promise<unknown>
  readonly createAuthenticatedAdmin: (data: typeof GRID_ADMIN) => Promise<unknown>
}): Promise<void> {
  await fixtures.startServerWithSchema(quotesRegisterApp)
  await fixtures.executeQuery(QUOTES_142)
  await fixtures.createAuthenticatedAdmin(GRID_ADMIN)
  await fixtures.page.goto('/quotes')
  await expect(fixtures.page.getByRole('row').filter({ hasText: 'Q-2026-001' })).toBeVisible()
}

/** Tick the first `count` rows of the page. */
async function checkRows(page: Page, count: number): Promise<void> {
  for (let row = 1; row <= count; row += 1) {
    await page.getByRole('checkbox', { name: `Select row ${String(row)}`, exact: true }).click()
  }
}

/** Every non-GET request the page sends to the API from now on. */
function watchWrites(page: Page): () => readonly string[] {
  const writes: string[] = []
  page.on('request', (request) => {
    if (request.method() !== 'GET' && new URL(request.url()).pathname.startsWith('/api/')) {
      writes.push(`${request.method()} ${request.url()}`)
    }
  })
  return () => [...writes]
}

/** Open one of the bottom bar's three session menus and return the open menu. */
async function openSessionMenu(page: Page, name: 'Group by' | 'Hide fields' | 'Row height') {
  await bottomBar(page).getByRole('button', { name, exact: true }).click()
  // Named by its trigger: a menu closed a moment ago may still be animating out.
  const menu = page.getByRole('menu', { name, exact: true })
  await expect(menu).toBeVisible()
  return menu
}

/** Group header rows of a grouped grid. */
const groupHeaders = (page: Page): Locator => page.locator('[data-group-header]')

/**
 * Whether the signed-in reader's kept arrangement of the quotes grid shows the
 * amount: her choice is stored half a second after it, so a reload waits for it.
 */
const keptAmountShown = async (page: Page): Promise<boolean | undefined> => {
  const kept = await page.request.get(`/api/view-state/${encodeURIComponent('/quotes#quotes@1')}`)
  if (!kept.ok()) return undefined
  const body = (await kept.json()) as { state?: { columnVisibility?: Record<string, boolean> } }
  return body.state?.columnVisibility?.['amount']
}

/** The decision a read-endpoint column is drawn over (`/api/admin/decisions`). */
const LEDGER_DECISION = {
  id: 'ADR-001',
  title: 'Quote numbers are allocated at send, never at draft',
  status: 'accepted',
  date: '2026-03-20',
  deciders: ['Marion Leclerc'],
  touches: ['tables › quotes'],
  context: 'Abandoned drafts were burning quote numbers.',
  decision: 'Allocate the number in the send automation rather than on insert.',
  consequences: 'The sequence is contiguous; a draft has no number to quote over the phone.',
} as const

/** Headers derived with no author: a route-bound grid and a read-endpoint grid. */
const derivedHeadersApp = {
  name: 'joinery-derived-headers',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  decisions: [LEDGER_DECISION],
  tables: [
    {
      name: 'suppliers',
      fields: [
        { name: 'supplier_name', type: 'single-line-text' },
        { name: 'contact_email', type: 'email', label: 'Contact email' },
        { name: 'lead_time_days', type: 'integer' },
      ],
    },
  ],
  pages: [
    {
      name: 'ledger',
      path: '/ledger/:table',
      meta: { lang: 'en-GB', title: 'Ledger', description: 'Rows of the named table' },
      components: [
        {
          type: 'table',
          props: { id: 'ledger-grid' },
          dataSource: { table: '$param.table' },
          columnsFrom: 'table',
        },
      ],
    },
    {
      name: 'decisions',
      path: '/workshop-decisions',
      meta: { lang: 'en-GB', title: 'Decisions', description: 'Why the workshop works this way' },
      components: [
        {
          type: 'table',
          props: { id: 'decisions-grid' },
          dataSource: {
            system: { endpoint: '/api/admin/decisions', rowsKey: 'decisions', idKey: 'id' },
          },
          // `title` is labelled; `supersededBy` is an endpoint key with none.
          columns: [{ field: 'title', label: 'Title' }, { field: 'supersededBy' }],
        },
      ],
    },
  ],
} as const

const DERIVED_ADMIN = {
  email: 'paul.marchand@atelier-leclerc.example',
  password: 'Rabot2026!',
  name: 'Paul Marchand',
}

/** Empty tables, read through grids that declare no `emptyMessage` but one. */
const emptyTablesApp = {
  name: 'joinery-empty-tables',
  tables: [
    {
      name: 'suppliers',
      labelPlural: 'Suppliers',
      fields: [{ name: 'name', type: 'single-line-text' }],
      permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
    },
    {
      name: 'price_lists',
      fields: [{ name: 'title', type: 'single-line-text' }],
      permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
    },
    {
      name: 'clients',
      labelPlural: 'Clients',
      fields: [{ name: 'name', type: 'single-line-text' }],
      permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
    },
  ],
  pages: [
    {
      name: 'suppliers',
      path: '/suppliers',
      meta: { lang: 'en-GB', title: 'Suppliers', description: 'Timber and hardware suppliers' },
      components: [
        // The toolbar composed above the grid: it must survive an empty table.
        {
          type: 'search-input',
          placeholder: 'Search suppliers',
          publishes: { bindTo: 'suppliers', param: 'q' },
        },
        {
          type: 'table',
          dataSource: { table: 'suppliers', bindTo: 'suppliers', sharedFilter: {} },
        },
      ],
    },
    {
      name: 'price-lists',
      path: '/price-lists',
      meta: { lang: 'en-GB', title: 'Price lists', description: 'Supplier price lists' },
      components: [{ type: 'table', dataSource: { table: 'price_lists' } }],
    },
    {
      name: 'clients',
      path: '/clients',
      meta: { lang: 'en-GB', title: 'Clients', description: 'Clients of the workshop' },
      components: [
        {
          type: 'table',
          dataSource: { table: 'clients' },
          emptyMessage: 'No clients yet — add the first one from a quote',
        },
      ],
    },
  ],
} as const

/** A wide quotes grid — ten columns overflow 1024 px — with a drawer a row opens. */
const wideQuotesApp = {
  name: 'joinery-wide-quotes',
  tables: [
    {
      name: 'quotes',
      fields: [
        { name: 'reference', type: 'single-line-text' },
        { name: 'client', type: 'single-line-text' },
        { name: 'site_address', type: 'single-line-text' },
        { name: 'wood', type: 'single-line-text' },
        { name: 'finish', type: 'single-line-text' },
        { name: 'joiner', type: 'single-line-text' },
        { name: 'status', type: 'single-line-text' },
        { name: 'amount', type: 'decimal' },
        { name: 'deposit', type: 'decimal' },
        { name: 'site_visit', type: 'date' },
      ],
      permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
    },
  ],
  pages: [
    {
      name: 'quotes',
      path: '/quotes',
      meta: { lang: 'en-GB', title: 'Quotes', description: 'Every quote the workshop sent' },
      components: [
        {
          type: 'table',
          dataSource: { table: 'quotes' },
          columns: [
            { field: 'reference', label: 'Quote', width: 160 },
            { field: 'client', label: 'Client', width: 220 },
            { field: 'site_address', label: 'Site', width: 260 },
            { field: 'wood', label: 'Wood', width: 140 },
            { field: 'finish', label: 'Finish', width: 160 },
            { field: 'joiner', label: 'Joiner', width: 160 },
            { field: 'status', label: 'Status', width: 140 },
            { field: 'amount', label: 'Amount', width: 140 },
            { field: 'deposit', label: 'Deposit', width: 140 },
            { field: 'site_visit', label: 'Site visit', width: 140 },
          ],
          onRowClick: { action: 'openSheet', component: 'quote-drawer' },
        },
        { type: 'sheet', id: 'quote-drawer', dataSource: { table: 'quotes' } },
      ],
    },
    {
      // Two columns: narrow enough to fit a desktop screen whole.
      name: 'quote-summary',
      path: '/quote-summary',
      meta: { lang: 'en-GB', title: 'Quote summary', description: 'Quotes at a glance' },
      components: [
        {
          type: 'table',
          dataSource: { table: 'quotes' },
          columns: [
            { field: 'reference', label: 'Quote' },
            { field: 'client', label: 'Client' },
          ],
        },
      ],
    },
  ],
} as const

const WIDE_QUOTES = [
  `INSERT INTO quotes (reference, client, site_address, wood, finish, joiner, status, amount, deposit, site_visit) VALUES
    ('Q-2026-031', 'Boulangerie Fournier', '12 rue des Halles Enchantées, Sablé-sur-Sarthe', 'Oak', 'Hardwax oil', 'Théo Garnier', 'Sent', 4850, 1455, '2026-09-04'),
    ('Q-2026-032', 'Cabinet Morel', '3 place du Hérisson Poli, Le Mans', 'Walnut', 'Matt lacquer', 'Léa Roussel', 'Draft', 12600, 3780, '2026-09-11')`,
]

/**
 * The element that scrolls the grid sideways: the nearest ancestor of the
 * table whose content is wider than its box. Found by measurement, so the
 * spec does not depend on which wrapper the island gives the scroll.
 */
async function scrollGridSideways(page: Page, by: number): Promise<Locator> {
  const marker = await page
    .locator('table')
    .first()
    .evaluate((table, distance) => {
      let node: HTMLElement | null = table.parentElement
      while (node && node.scrollWidth <= node.clientWidth) node = node.parentElement
      if (!node) return null
      node.setAttribute('data-spec-scroller', 'true')
      node.scrollLeft = distance
      return true
    }, by)
  expect(marker, 'nothing around the grid scrolls sideways at this width').toBe(true)
  return page.locator('[data-spec-scroller="true"]')
}

/**
 * The wide quotes grid of a desktop screen (APP-PAGES-DATATABLE-143): eight field columns, the site
 * address long enough to need 460 px, and a trailing actions column drawn as one `…` menu per row.
 * Its columns add up to more than 1440 px, so even a wide desktop screen scrolls it sideways, and
 * an unpinned row menu would sit past the right edge.
 */
const wideQuotesWithActionsApp = {
  name: 'joinery-wide-quotes-actions',
  tables: [
    {
      name: 'quotes',
      fields: [
        { name: 'reference', type: 'single-line-text' },
        { name: 'client', type: 'single-line-text' },
        { name: 'site_address', type: 'single-line-text' },
        { name: 'wood', type: 'single-line-text' },
        { name: 'finish', type: 'single-line-text' },
        { name: 'joiner', type: 'single-line-text' },
        { name: 'status', type: 'single-line-text' },
        { name: 'amount', type: 'decimal' },
      ],
      permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
    },
  ],
  pages: [
    {
      name: 'quotes',
      path: '/quotes',
      meta: { lang: 'en-GB', title: 'Quotes', description: 'Every quote the workshop sent' },
      components: [
        {
          type: 'table',
          dataSource: { table: 'quotes' },
          rowActions: { display: 'menu' },
          columns: [
            { field: 'reference', label: 'Quote', width: 160 },
            { field: 'client', label: 'Client', width: 220 },
            { field: 'site_address', label: 'Site', width: 460 },
            { field: 'wood', label: 'Wood', width: 160 },
            { field: 'finish', label: 'Finish', width: 180 },
            { field: 'joiner', label: 'Joiner', width: 180 },
            { field: 'status', label: 'Status', width: 140 },
            { field: 'amount', label: 'Amount', width: 140 },
            {
              type: 'actions',
              label: 'Actions',
              actions: [
                {
                  label: 'Open',
                  action: { type: 'fetch', mode: 'navigate', url: '/quotes/$record.id' },
                },
                {
                  label: 'Archive',
                  confirm: 'Archive this quote?',
                  action: { type: 'fetch', method: 'POST', url: '/api/quotes/$record.id/archive' },
                },
              ],
            },
          ],
        },
      ],
    },
  ],
} as const

const WIDE_QUOTES_WITH_ACTIONS = [
  `INSERT INTO quotes (reference, client, site_address, wood, finish, joiner, status, amount) VALUES
    ('Q-2026-031', 'Boulangerie Fournier', '12 rue des Halles Enchantées, Sablé-sur-Sarthe — side door after 18:00', 'Oak', 'Hardwax oil', 'Théo Garnier', 'Sent', 4850),
    ('Q-2026-032', 'Cabinet Morel', '3 place du Hérisson Poli, Le Mans — second floor, no lift', 'Walnut', 'Matt lacquer', 'Léa Roussel', 'Draft', 12600)`,
]

/** A locator's box, which must exist: the element is on the page. */
async function boxNow(
  locator: Locator
): Promise<{ readonly x: number; readonly y: number; readonly width: number }> {
  const box = await locator.boundingBox()
  if (!box) throw new Error('the element has no box: it is not drawn')
  return box
}

/**
 * A quotes grid whose rows open through an action column rather than an
 * `onRowClick`: `Open` navigates to the quote's own page, `Archive` writes and
 * asks first. Beside it, a suppliers grid whose only action writes — it has
 * nothing a row tap could open.
 */
const rowOpenApp = {
  name: 'joinery-row-open',
  tables: [
    {
      name: 'quotes',
      fields: [
        { name: 'reference', type: 'single-line-text' },
        { name: 'client', type: 'single-line-text' },
        { name: 'status', type: 'single-line-text' },
        { name: 'amount', type: 'decimal' },
      ],
      permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
    },
    {
      name: 'suppliers',
      fields: [
        { name: 'name', type: 'single-line-text' },
        { name: 'city', type: 'single-line-text' },
      ],
      permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
    },
  ],
  pages: [
    {
      name: 'quotes',
      path: '/quotes',
      meta: { lang: 'en-GB', title: 'Quotes', description: 'Every quote the workshop sent' },
      components: [
        {
          type: 'table',
          dataSource: { table: 'quotes' },
          columns: [
            { field: 'reference', label: 'Quote' },
            { field: 'client', label: 'Client' },
            { field: 'status', label: 'Status' },
            { field: 'amount', label: 'Amount' },
            {
              type: 'actions',
              label: 'Actions',
              actions: [
                {
                  label: 'Open',
                  action: { type: 'fetch', mode: 'navigate', url: '/quotes/$record.id' },
                },
                {
                  label: 'Archive',
                  confirm: 'Archive this quote?',
                  action: { type: 'fetch', method: 'POST', url: '/api/quotes/$record.id/archive' },
                },
              ],
            },
          ],
        },
      ],
    },
    {
      name: 'quote',
      path: '/quotes/:id',
      meta: { lang: 'en-GB', title: 'Quote', description: 'One quote of the workshop' },
      components: [{ type: 'text', element: 'h1', content: 'Quote detail' }],
    },
    {
      name: 'suppliers',
      path: '/suppliers',
      meta: { lang: 'en-GB', title: 'Suppliers', description: 'Timber and hardware suppliers' },
      components: [
        {
          type: 'table',
          dataSource: { table: 'suppliers' },
          columns: [
            { field: 'name', label: 'Supplier' },
            { field: 'city', label: 'City' },
            {
              type: 'actions',
              label: 'Actions',
              actions: [
                {
                  label: 'Reorder',
                  action: {
                    type: 'fetch',
                    method: 'POST',
                    url: '/api/suppliers/$record.id/reorder',
                  },
                },
              ],
            },
          ],
        },
      ],
    },
  ],
} as const

const ROW_OPEN_SEED = [
  `INSERT INTO quotes (reference, client, status, amount) VALUES
    ('Q-2026-031', 'Boulangerie Fournier', 'Sent', 4850),
    ('Q-2026-032', 'Cabinet Morel', 'Draft', 12600)`,
  `INSERT INTO suppliers (name, city) VALUES ('Scierie du Maine', 'Sablé-sur-Sarthe')`,
]

/** The scroll region a grid draws around its `<table>`. */
const tableContainer = (page: Page): Locator =>
  page.locator('[data-slot="table-container"]').first()

/** The affordance the scroll region draws on its right edge while columns wait there. */
const endEdge = (page: Page): Locator => page.locator('[data-scroll-edge="end"]').first()

/** How far the PAGE itself scrolls sideways: zero when only the grid does. */
const pageSidewaysOverflow = (page: Page): Promise<number> =>
  page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)

/** A note long enough that no 240 px column can hold it on one line. */
const LONG_NOTE =
  'Counter in solid oak with a rounded front edge. The existing floor tiles stay, so the base must clear 12 mm of skirting. Deliver after 18:00 once the bakery has closed, through the side door on rue des Halles Enchantées.'

/**
 * APP-PAGES-DATATABLE-157 — a refunds grid declaring `layout: 'fill'` inside an app shell: a
 * viewport-tall frame hiding its overflow and one column inside it that scrolls. The table starts
 * empty; the control seeds it.
 */
const refundsFillApp = {
  name: 'bakery-refunds-fill',
  tables: [
    {
      name: 'refunds',
      fields: [
        { name: 'reference', type: 'single-line-text' },
        { name: 'amount', type: 'decimal' },
      ],
      permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
    },
  ],
  pages: [
    {
      name: 'refunds',
      path: '/refunds',
      meta: { lang: 'en-GB', title: 'Refunds', description: 'Refunds paid at the counter' },
      components: [
        {
          type: 'container',
          element: 'div',
          props: { className: 'flex h-screen flex-col overflow-hidden' },
          children: [
            {
              type: 'container',
              element: 'div',
              props: {
                'data-testid': 'column',
                className: 'flex min-h-0 flex-1 flex-col overflow-y-auto',
              },
              children: [
                {
                  type: 'table',
                  props: { 'data-testid': 'grid' },
                  dataSource: { table: 'refunds' },
                  layout: 'fill',
                  pagination: { pageSize: 25 },
                  columns: [
                    { field: 'reference', label: 'Refund' },
                    { field: 'amount', label: 'Amount' },
                  ],
                },
              ],
            },
          ],
        },
      ],
    },
  ],
} as const

/** Forty refunds — more than one page at 25, and taller than the column. */
const REFUNDS_SEED = [
  `INSERT INTO refunds (reference, amount) VALUES ${Array.from(
    { length: 40 },
    (_unused, i) => `('RF-${String(i + 1).padStart(3, '0')}', ${String(4 + i)}.50)`
  ).join(', ')}`,
]

/**
 * A `fill` grid with a notes column clipped BY CONSTRUCTION. A `fill` grid lays
 * its table out fixed, from the column definitions (fill-column-widths): a
 * column declaring `width` keeps exactly that width, and the unsized `wood`
 * column takes everything the frame has left. Every cell holds one line
 * (`whitespace-nowrap`), so a ~210-character note in a 240 px column overflows
 * its cell whatever the font, while a three-word note does not.
 */
const quoteNotesApp = {
  name: 'joinery-quote-notes',
  tables: [
    {
      name: 'quotes',
      fields: [
        { name: 'reference', type: 'single-line-text' },
        { name: 'wood', type: 'single-line-text' },
        { name: 'notes', type: 'single-line-text' },
      ],
      permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
    },
  ],
  pages: [
    {
      name: 'quote-notes',
      path: '/quote-notes',
      meta: { lang: 'en-GB', title: 'Quote notes', description: 'Site notes on each quote' },
      components: [
        {
          type: 'table',
          dataSource: { table: 'quotes' },
          layout: 'fill',
          columns: [
            { field: 'reference', label: 'Quote', width: 140 },
            { field: 'wood', label: 'Wood' },
            { field: 'notes', label: 'Notes', width: 240 },
          ],
        },
      ],
    },
  ],
} as const

const QUOTE_NOTES_SEED = [
  `INSERT INTO quotes (reference, wood, notes) VALUES
    ('Q-2026-031', 'Oak', '${LONG_NOTE}'),
    ('Q-2026-032', 'Walnut', 'Fit on Tuesday')`,
]

/**
 * The same quote notes, editable this time (APP-PAGES-DATATABLE-142): an
 * editable column is what draws the fill handle on the cursor, so the spec can
 * prove that naming a clipped cell on focus leaves the cursor, its arrow keys
 * and its handle alone.
 */
const quoteNotesEditableApp = {
  ...quoteNotesApp,
  name: 'joinery-quote-notes-editable',
  tables: [{ ...quoteNotesApp.tables[0], permissions: { read: 'all', update: 'all' } }],
  pages: [
    {
      ...quoteNotesApp.pages[0],
      components: [
        {
          ...quoteNotesApp.pages[0].components[0],
          columns: [
            { field: 'reference', label: 'Quote', width: 140 },
            { field: 'wood', label: 'Wood', editable: true },
            { field: 'notes', label: 'Notes', width: 240, editable: true },
          ],
        },
      ],
    },
  ],
} as const

/** Which cell the browser considers focused, as `"<field>|<text>"`. */
const focusedGridCell = (page: Page): Promise<string> =>
  page.evaluate(() => {
    const el = document.activeElement
    if (!el || el.tagName !== 'TD') return `NOT-A-CELL:${el?.tagName ?? 'null'}`
    return `${el.getAttribute('data-field') ?? '?'}|${(el.textContent ?? '').trim().slice(0, 24)}`
  })

/** Press Tab from the top of the page until focus enters the grid, as a keyboard reader does. */
const tabIntoGrid = async (page: Page): Promise<void> => {
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur())
  for (let presses = 0; presses < 15; presses += 1) {
    await page.keyboard.press('Tab')
    if ((await focusedGridCell(page)).startsWith('NOT-A-CELL') === false) return
  }
  throw new Error('Tab never reached a grid cell')
}

/** The notes cell of one quote's row. */
const notesCell = (page: Page, reference: string): Locator =>
  page.getByRole('row').filter({ hasText: reference }).locator('td[data-field="notes"]')

/** The id the records API gives one quote. */
const quoteIdOf = async (executeQuery: ExecuteQueryFn, reference: string): Promise<string> =>
  String((await executeQuery(`SELECT id FROM quotes WHERE reference = '${reference}'`)).rows[0].id)

/** A team directory reading the accounts endpoint, with a composed toolbar on its channel. */
const teamDirectoryWithToolbarViewOptions = (): AppEncoded => ({
  name: 'team-directory',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  pages: [
    {
      name: 'team',
      path: '/team',
      meta: { lang: 'en-GB', title: 'Team' },
      components: [
        {
          type: 'container',
          element: 'div',
          props: {
            role: 'toolbar',
            'aria-label': 'Team controls',
            className: 'flex flex-wrap items-center gap-2',
          },
          children: [
            {
              type: 'search-input',
              placeholder: 'Search the team',
              props: {
                'aria-label': 'Search the team',
                className: 'h-8 w-full sm:w-[150px] lg:w-[250px]',
              },
              publishes: { bindTo: 'team-filter', param: 'q' },
            },
          ],
        },
        {
          type: 'table',
          dataSource: {
            system: {
              endpoint: '/api/admin/users',
              rowsKey: 'users',
              idKey: 'id',
              bindTo: 'team-filter',
              sharedFilter: {},
            },
          },
          // The join date starts hidden: a one-page grid keeps its View menu
          // only while a field waits behind it, as the way back to that field
          columns: [
            { field: 'name', label: 'Name' },
            { field: 'email', label: 'Email' },
            { field: 'role', label: 'Role' },
            { field: 'createdAt', label: 'Joined', visible: 'hidden' },
          ],
          viewOptions: 'toolbar',
        },
      ],
    },
  ],
})

/**
 * Small summary grids in 380 px side cards (`-152`, `-153`). The office's notes,
 * twenty-three of them: three pages of ten.
 *
 * `/notes-card` declares `rowHeight: short`, so its readers get no Row height
 * control. `/notes-card-open` declares none, so its bottom bar carries all
 * three session controls — the most it can hold in a narrow card.
 */
const notesCardsApp = {
  name: 'joinery-notes-cards',
  tables: [
    {
      name: 'notes',
      labelPlural: 'Notes',
      fields: [
        { name: 'title', type: 'single-line-text' },
        { name: 'kind', type: 'single-select', options: ['Site', 'Supplier'] },
      ],
      permissions: { read: 'all' },
    },
  ],
  pages: [
    {
      name: 'notes-card',
      path: '/notes-card',
      meta: { lang: 'en-GB', title: 'Notes', description: 'Notes in a side card' },
      components: [
        {
          type: 'container',
          props: { className: 'w-[380px]' },
          children: [
            {
              type: 'table',
              dataSource: { table: 'notes' },
              columns: [{ field: 'title', label: 'Title' }],
              readOnly: true,
              rowHeight: 'short',
              pagination: { pageSize: 10 },
            },
          ],
        },
      ],
    },
    {
      name: 'notes-card-open',
      path: '/notes-card-open',
      meta: { lang: 'en-GB', title: 'Notes', description: 'Notes in a side card' },
      components: [
        {
          type: 'container',
          props: { className: 'w-[380px]' },
          children: [
            {
              type: 'table',
              dataSource: { table: 'notes' },
              columns: [{ field: 'title', label: 'Title' }],
              readOnly: true,
              pagination: { pageSize: 10 },
            },
          ],
        },
      ],
    },
  ],
} as const

/** Twenty-three notes: three pages of ten, the last one short. */
const NOTES_23 = `INSERT INTO notes (title, kind) VALUES ${Array.from(
  { length: 23 },
  (_, index) =>
    `('Note ${String(index + 1).padStart(2, '0')}', '${index % 2 === 0 ? 'Site' : 'Supplier'}')`
).join(', ')}`

/**
 * The vertical centre of every visible leaf control and text the bottom bar
 * draws, rounded: one value when the bar holds one line.
 */
const bottomBarLineCentres = (bar: Locator): Promise<readonly number[]> =>
  bar.evaluate((nav) =>
    [...nav.querySelectorAll('button, a, select, [role="status"], span, p')]
      .filter((element) => {
        const box = element.getBoundingClientRect()
        return box.width > 0 && box.height > 0 && element.children.length === 0
      })
      .map((element) => {
        const box = element.getBoundingClientRect()
        return Math.round(box.top + box.height / 2)
      })
  )

/**
 * Answer the quotes records read that searches `term` with `status` — or with
 * a network failure — and count how often it was asked, by its exact URL.
 */
async function failSearchFor(
  page: Page,
  term: string,
  answer: { readonly status: 400 | 500 } | 'network-failure'
): Promise<() => readonly string[]> {
  const asked: string[] = []
  await page.route(
    (url) => url.pathname === '/api/tables/quotes/records' && url.searchParams.get('q') === term,
    async (route) => {
      asked.push(route.request().url())
      if (answer === 'network-failure') {
        await route.abort('failed')
        return
      }
      await route.fulfill({
        status: answer.status,
        contentType: 'application/json',
        body: JSON.stringify(
          answer.status === 400
            ? { success: false, message: 'Invalid search', code: 'VALIDATION_ERROR' }
            : { success: false, message: 'Internal server error', code: 'INTERNAL_ERROR' }
        ),
      })
    }
  )
  const urls = () => [...asked]
  return urls
}

/** The vertical middle of a bounding box, to tell two boxes share a line. */
const verticalCentre = (box: { y: number; height: number } | null): number =>
  (box?.y ?? 0) + (box?.height ?? 0) / 2
/**
 * A work-orders grid under an app shell: a 64px header that sticks to the top
 * of the page, then the grid, flowing in the page (`-158`). `/plain` holds the
 * same grid with no header above it: the control that a grid with nothing
 * sticking above it still pins its header row at the top of the screen.
 */
const workOrdersGrid = {
  type: 'table',
  props: { 'aria-label': 'Work orders' },
  dataSource: { table: 'work_orders', sort: [{ field: 'reference', direction: 'asc' }] },
  pagination: { pageSize: 50 },
  columns: [
    { field: 'reference', label: 'Reference' },
    { field: 'site', label: 'Site' },
  ],
}

const appShellGridApp = {
  name: 'field-service',
  tables: [
    {
      id: 1,
      name: 'work_orders',
      permissions: { read: 'all' },
      fields: [
        { id: 1, name: 'reference', type: 'single-line-text' },
        { id: 2, name: 'site', type: 'single-line-text' },
      ],
    },
  ],
  pages: [
    {
      name: 'orders',
      path: '/orders',
      meta: { lang: 'en-US', title: 'Work orders', description: 'Open work orders' },
      components: [
        {
          type: 'container',
          element: 'header',
          props: {
            'data-testid': 'app-header',
            className: 'sticky top-0 z-40 flex h-16 items-center border-b bg-background px-4',
          },
          children: [{ type: 'text', element: 'p', content: 'Field service' }],
        },
        workOrdersGrid,
      ],
    },
    {
      name: 'plain',
      path: '/plain',
      meta: { lang: 'en-US', title: 'Work orders', description: 'Open work orders' },
      components: [workOrdersGrid],
    },
  ],
} as unknown as AppEncoded

/** Fifty work orders, WO-001 .. WO-050: taller than any viewport the spec opens. */
const WORK_ORDERS = `INSERT INTO work_orders (reference, site) VALUES ${Array.from(
  { length: 50 },
  (_unused, index) =>
    `('WO-${String(index + 1).padStart(3, '0')}', 'Depot ${String((index % 5) + 1)}')`
).join(', ')}`

/** The grid's header row on screen now, and what the page draws at its centre. */
const headerRowNow = (page: Page) =>
  page.evaluate(() => {
    const head = document.querySelector('table[aria-label="Work orders"] thead')
    if (!head) return undefined
    const box = head.getBoundingClientRect()
    const hit = document.elementFromPoint(box.left + 24, box.top + box.height / 2)
    return { top: Math.round(box.top), hitInHead: hit !== null && head.contains(hit) }
  })

/** A product name longer than a 140 px column (APP-PAGES-DATATABLE-161). */
const LONG_PRODUCT = 'Organic Coffee Beans from Yirgacheffe Highlands'

/**
 * A coffee roaster's orders (APP-PAGES-DATATABLE-161): each lists the products
 * it holds as chips in a 140 px column.
 */
const roasterOrdersApp = {
  name: 'roaster-orders',
  tables: [
    {
      name: 'orders',
      fields: [
        { name: 'reference', type: 'single-line-text' },
        {
          name: 'products',
          type: 'multi-select',
          options: [LONG_PRODUCT, 'Green Tea', 'Oat Milk'],
        },
        { name: 'customer', type: 'single-line-text' },
      ],
      permissions: { read: 'all' },
    },
  ],
  pages: [
    {
      name: 'orders',
      path: '/orders',
      meta: { lang: 'en-GB', title: 'Orders', description: 'Roastery orders' },
      components: [
        {
          type: 'table',
          dataSource: { table: 'orders' },
          columns: [
            { field: 'reference', label: 'Order' },
            { field: 'products', label: 'Products', width: 140 },
            { field: 'customer', label: 'Customer' },
          ],
        },
      ],
    },
  ],
} as const

const ROASTER_ORDERS_SEED = `INSERT INTO orders (reference, products, customer) VALUES
  ('ORD-2026-118', ARRAY['${LONG_PRODUCT}', 'Green Tea', 'Oat Milk'], 'Café des Halles'),
  ('ORD-2026-119', ARRAY['Green Tea'], 'Épicerie Morel')`

/** An order's products cell. */
const productsCell = (page: Page, reference: string): Locator =>
  page.locator('tbody tr', { hasText: reference }).locator('td[data-field="products"]')

/**
 * How a chip reads: whether its words are cut by the column, whether the box
 * that holds them draws an ellipsis (a block or inline-block box clipping its
 * one line, which a flex box never does), and whether the chip names its full
 * value as a title or an accessible name.
 */
const expectChipReading = async (
  chip: Locator,
  value: string
): Promise<{
  readonly cut: boolean
  readonly ellipsis: boolean
  readonly names: boolean
  readonly titled: boolean
}> => {
  const reading = await chip.evaluate((element, full) => {
    const holders = [element, ...Array.from(element.querySelectorAll<HTMLElement>('*'))]
    const holder =
      holders.find((node) =>
        Array.from(node.childNodes).some(
          (child) => child.nodeType === Node.TEXT_NODE && (child.textContent ?? '').trim() !== ''
        )
      ) ?? element
    const style = window.getComputedStyle(holder)
    const blockish = !/flex|grid/.test(style.display)
    const titled = holders.some((node) => node.getAttribute('title') !== null)
    const names = holders.some(
      (node) => node.getAttribute('title') === full || node.getAttribute('aria-label') === full
    )
    return {
      cut: holder.scrollWidth > holder.clientWidth + 1,
      ellipsis:
        style.textOverflow === 'ellipsis' &&
        style.overflowX === 'hidden' &&
        style.whiteSpace === 'nowrap' &&
        blockish,
      names,
      titled,
    }
  }, value)
  expect(reading).toBeDefined()
  return reading
}

test.describe('US-PAGES-DATA-COMPONENTS-DATA-TABLE-GENERIC-GRID: one grid for every table', () => {
  test(
    'APP-PAGES-DATATABLE-127: a column header reads the column label, else the field label, else the field name made readable',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a price-list table — one field with a label, two without — read by
      // a grid that labels one column itself and by a grid that derives them all
      await startServerWithSchema({
        name: 'joinery-price-list',
        tables: [
          {
            name: 'timber_prices',
            fields: [
              { name: 'species', type: 'single-line-text' },
              { name: 'unit_price', type: 'decimal' },
              { name: 'lead_time_days', type: 'integer', label: 'Lead time (days)' },
            ],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
        pages: [
          {
            name: 'timber',
            path: '/timber',
            meta: { lang: 'en-GB', title: 'Timber', description: 'Timber prices' },
            components: [
              {
                type: 'table',
                dataSource: { table: 'timber_prices' },
                columns: [
                  { field: 'species', label: 'Wood' },
                  { field: 'unit_price' },
                  { field: 'lead_time_days' },
                ],
              },
            ],
          },
          {
            name: 'timber-derived',
            path: '/timber-derived',
            meta: { lang: 'en-GB', title: 'Timber', description: 'Timber prices' },
            components: [{ type: 'table', dataSource: { table: 'timber_prices' } }],
          },
        ],
      })

      // WHEN: the joiner opens the grid that declares its columns
      await page.goto('/timber')

      // THEN: the column's own label wins, then the field's, then the field
      // name made readable
      const header = (name: string) => page.getByRole('columnheader', { name, exact: true })
      await expect(header('Wood')).toBeVisible()
      await expect(header('Unit Price')).toBeVisible()
      await expect(header('Lead time (days)')).toBeVisible()

      // AND: no header prints a raw field name
      for (const raw of ['species', 'unit_price', 'lead_time_days']) {
        await expect(page.getByRole('columnheader', { name: raw, exact: true }), raw).toHaveCount(0)
      }

      // WHEN: the joiner opens the grid that derives its columns
      await page.goto('/timber-derived')

      // THEN: the same rule names them, the field label first
      await expect(header('Species')).toBeVisible()
      await expect(header('Unit Price')).toBeVisible()
      await expect(header('Lead time (days)')).toBeVisible()
      await expect(page.getByRole('columnheader', { name: 'unit_price', exact: true })).toHaveCount(
        0
      )
    }
  )

  test(
    'APP-PAGES-DATATABLE-128: columns derived from a table and a column over a read endpoint key name their headers by the same rule',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, signIn, executeQuery }) => {
      // GIVEN: a page that derives its grid from whichever table the address
      // names (`columnsFrom: table`), and a grid over the decisions read
      // endpoint naming the key `supersededBy` with no label
      await startServerWithSchema(derivedHeadersApp, { adminBootstrap: DERIVED_ADMIN })
      await signIn({ email: DERIVED_ADMIN.email, password: DERIVED_ADMIN.password })
      await executeQuery(
        "INSERT INTO suppliers (supplier_name, contact_email, lead_time_days) VALUES ('Scierie du Maine', 'commandes@scierie-du-maine.example', 12)"
      )

      // WHEN: the admin opens the suppliers ledger
      await page.goto('/ledger/suppliers')
      await expect(page.getByRole('row').filter({ hasText: 'Scierie du Maine' })).toBeVisible()

      // THEN: a field with a label is headed by it, the others by their name
      // made readable — no page author was there to label them
      const header = (name: string) => page.getByRole('columnheader', { name, exact: true })
      await expect(header('Supplier Name')).toBeVisible()
      await expect(header('Contact email')).toBeVisible()
      await expect(header('Lead Time Days')).toBeVisible()
      await expect(page.getByRole('columnheader', { name: 'supplier_name' })).toHaveCount(0)

      // WHEN: the admin opens the decisions grid
      await page.goto('/workshop-decisions')
      await expect(
        page.getByRole('row').filter({ hasText: 'Quote numbers are allocated' })
      ).toBeVisible()

      // THEN: the camelCase endpoint key reads as words, beside the declared label
      await expect(header('Title')).toBeVisible()
      await expect(header('Superseded By')).toBeVisible()
      await expect(page.getByRole('columnheader', { name: 'supersededBy' })).toHaveCount(0)
    }
  )

  test(
    'APP-PAGES-DATATABLE-129: the bottom bar offers Group by, Hide fields and Row height, and each reshapes the grid',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedAdmin }) => {
      // GIVEN: the workshop's 142 quotes in a paginated grid, read by the admin
      await openQuotesRegister({
        page,
        startServerWithSchema,
        executeQuery,
        createAuthenticatedAdmin,
      })
      await expect(groupHeaders(page)).toHaveCount(0)

      // WHEN: the admin opens Group by in the bottom bar
      const groupMenu = await openSessionMenu(page, 'Group by')

      // THEN: it offers None and every column of a groupable type — text,
      // select, checkbox and date — and not the amount
      for (const name of ['None', 'Reference', 'Client', 'Status', 'Site Visit', 'Signed']) {
        await expect(
          groupMenu.getByRole('menuitemradio', { name, exact: true }),
          name
        ).toBeVisible()
      }
      await expect(groupMenu.getByRole('menuitemradio', { name: 'Amount' })).toHaveCount(0)

      // WHEN: the admin groups by status
      await groupMenu.getByRole('menuitemradio', { name: 'Status', exact: true }).click()

      // THEN: the rows sit under one header per status, in the declared order
      await expect(groupHeaders(page)).toHaveCount(3)
      await expect(groupHeaders(page).first()).toContainText('Draft')

      // WHEN: the admin hides the amount column
      const hideMenu = await openSessionMenu(page, 'Hide fields')
      const amount = hideMenu.getByRole('menuitemcheckbox', { name: 'Amount', exact: true })
      await expect(amount).toHaveAttribute('aria-checked', 'true')
      await amount.click()
      await page.keyboard.press('Escape')

      // THEN: the column is gone and the others stay
      await expect(page.getByRole('columnheader', { name: 'Amount', exact: true })).toHaveCount(0)
      await expect(page.getByRole('columnheader', { name: 'Client', exact: true })).toBeVisible()

      // WHEN: the admin makes the rows extra tall
      const heightMenu = await openSessionMenu(page, 'Row height')
      for (const name of ['Short', 'Medium', 'Tall', 'Extra tall']) {
        await expect(
          heightMenu.getByRole('menuitemradio', { name, exact: true }),
          name
        ).toBeVisible()
      }
      // The grid declares no row height, so exactly one height, the default
      // (which one is `-159`'s), starts checked
      await expect(heightMenu.locator('[role="menuitemradio"][aria-checked="true"]')).toHaveCount(1)
      await heightMenu.getByRole('menuitemradio', { name: 'Extra tall', exact: true }).click()

      // THEN: the table wears the chosen height
      await expect(page.locator('table, [role="grid"]').first()).toHaveAttribute(
        'data-row-height',
        'extra-tall'
      )
    }
  )

  test(
    'APP-PAGES-DATATABLE-130: a grouping, hidden fields and a row height a signed-in reader chooses in the bottom bar come back after a reload and are stored in one request; Reset view returns the configured grid',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedAdmin }) => {
      // GIVEN: the quotes grid, declared with no row height and no grouping
      await openQuotesRegister({
        page,
        startServerWithSchema,
        executeQuery,
        createAuthenticatedAdmin,
      })
      const writes = watchWrites(page)
      // The height the grid opens at, with no row height declared (`-159` names it)
      const configured = await page
        .locator('table, [role="grid"]')
        .first()
        .getAttribute('data-row-height')
      expect(configured).not.toBeNull()

      // WHEN: the admin groups by client, hides the amount and picks tall rows
      const groupMenu = await openSessionMenu(page, 'Group by')
      await groupMenu.getByRole('menuitemradio', { name: 'Client', exact: true }).click()
      await expect(groupHeaders(page)).toHaveCount(4)
      const hideMenu = await openSessionMenu(page, 'Hide fields')
      await hideMenu.getByRole('menuitemcheckbox', { name: 'Amount', exact: true }).click()
      await page.keyboard.press('Escape')
      const heightMenu = await openSessionMenu(page, 'Row height')
      await heightMenu.getByRole('menuitemradio', { name: 'Tall', exact: true }).click()
      await expect(page.locator('table, [role="grid"]').first()).toHaveAttribute(
        'data-row-height',
        'tall'
      )

      // THEN: her arrangement is stored, in one request to the arrangement route
      await expect.poll(() => writes().filter((write) => write.startsWith('PUT '))).toHaveLength(1)
      expect(writes().every((write) => write.includes('/api/view-state/'))).toBe(true)

      // WHEN: the admin reloads the page
      await page.reload()
      await expect(groupHeaders(page)).toHaveCount(4)

      // THEN: the grid is the one she left
      await expect(page.getByRole('columnheader', { name: 'Amount', exact: true })).toHaveCount(0)
      await expect(page.locator('table, [role="grid"]').first()).toHaveAttribute(
        'data-row-height',
        'tall'
      )

      // WHEN: she chooses Reset view
      await bottomBar(page).getByRole('button', { name: 'Reset view', exact: true }).click()

      // THEN: the grid is the one the config declares again, and stays so after a reload
      await expect(groupHeaders(page)).toHaveCount(0)
      await expect(page.getByRole('columnheader', { name: 'Amount', exact: true })).toBeVisible()
      await page.reload()
      await expect(page.getByRole('row').filter({ hasText: 'Q-2026-001' })).toBeVisible()
      await expect(groupHeaders(page)).toHaveCount(0)
      await expect(page.locator('table, [role="grid"]').first()).toHaveAttribute(
        'data-row-height',
        configured ?? ''
      )
    }
  )

  test(
    'APP-PAGES-DATATABLE-131: a paginated or selectable grid draws its 36 px bottom bar whatever its layout, reading the range while no row is checked',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedAdmin }) => {
      // GIVEN: 142 quotes in a grid that paginates by 25 and declares no layout
      await openQuotesRegister({
        page,
        startServerWithSchema,
        executeQuery,
        createAuthenticatedAdmin,
      })

      // THEN: the bottom bar is drawn under the rows, 36 px tall
      const bar = bottomBar(page)
      await expect(bar).toBeVisible()
      const box = await bar.boundingBox()
      expect(box?.height ?? 0).toBeGreaterThanOrEqual(35)
      expect(box?.height ?? 0).toBeLessThanOrEqual(37)

      // AND: with nothing checked its left half reads the range
      await expect(bar).toContainText('1–25 of 142')
      await expect(page.getByRole('button', { name: 'Export selected' })).toHaveCount(0)

      // WHEN: the admin opens the suppliers grid, which selects but numbers no pages
      await executeQuery(
        "INSERT INTO suppliers (name, city) VALUES ('Scierie du Maine', 'Sablé-sur-Sarthe'), ('Quincaillerie Briand', 'Le Mans')"
      )
      await page.goto('/suppliers')
      await expect(page.getByRole('row').filter({ hasText: 'Scierie du Maine' })).toBeVisible()

      // THEN: it draws the same bar
      await expect(bottomBar(page)).toBeVisible()
      const suppliersBox = await bottomBar(page).boundingBox()
      expect(suppliersBox?.height ?? 0).toBeGreaterThanOrEqual(35)
      expect(suppliersBox?.height ?? 0).toBeLessThanOrEqual(37)
    }
  )

  test(
    'APP-PAGES-DATATABLE-145: a grid that does not page counts its rows in the bottom bar in the plural, and draws no count at one row',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedAdmin }) => {
      // GIVEN: the joinery's suppliers grid, which selects and loads more
      // rather than numbering pages, holding a single supplier
      await startServerWithSchema(quotesRegisterApp)
      await createAuthenticatedAdmin(GRID_ADMIN)
      await executeQuery(
        "INSERT INTO suppliers (name, city) VALUES ('Scierie du Maine', 'Sablé-sur-Sarthe')"
      )

      // WHEN: the admin opens it
      await page.goto('/suppliers')
      await expect(page.getByRole('row').filter({ hasText: 'Scierie du Maine' })).toBeVisible()

      // THEN: the bottom bar draws no count: the grid names no noun for its
      // rows, and the reader sees the one row (a grid declaring a noun keeps
      // its line at one row, APP-PAGES-DATATABLE-PAGESIZE-013)
      const bar = bottomBar(page)
      await expect(bar).toBeVisible()
      await expect(bar).not.toContainText(/\b1 (row|record)s?\b/)

      // WHEN: a second supplier is added and the grid read again
      await executeQuery(
        "INSERT INTO suppliers (name, city) VALUES ('Quincaillerie Briand', 'Le Mans')"
      )
      await page.reload()
      await expect(page.getByRole('row').filter({ hasText: 'Quincaillerie Briand' })).toBeVisible()

      // THEN: it counts them in the plural, in rows
      await expect(bar).toContainText('2 rows')
      await expect(bar).not.toContainText('records')
    }
  )

  test(
    'APP-PAGES-DATATABLE-132: checking rows replaces the left half of the bottom bar with the selection bar, and nothing is drawn above the grid',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedAdmin }) => {
      // GIVEN: the quotes grid with nothing checked
      await openQuotesRegister({
        page,
        startServerWithSchema,
        executeQuery,
        createAuthenticatedAdmin,
      })
      await expect(selectionBar(page)).toHaveCount(0)

      // WHEN: the admin checks three quotes
      await checkRows(page, 3)

      // THEN: the selection bar is drawn INSIDE the bottom bar, in place of the
      // range: the count, Export selected, Delete, then the grid's bulk action
      const bar = bottomBar(page)
      const selection = bar.locator('[data-slot="data-table-bulk-actions"]')
      await expect(selection).toBeVisible()
      await expect(selection).toContainText('3 selected')
      await expect(selection.getByRole('button')).toHaveText([
        'Export selected',
        'Delete',
        'Mark as sent',
      ])
      await expect(bar).not.toContainText('of 142')

      // AND: it is the only selection bar on the page — none above the grid
      await expect(selectionBar(page)).toHaveCount(1)

      // WHEN: the admin unchecks the three quotes
      await checkRows(page, 3)

      // THEN: the range comes back and the selection bar goes
      await expect(bar).toContainText('1–25 of 142')
      await expect(selectionBar(page)).toHaveCount(0)
    }
  )

  test(
    'APP-PAGES-DATATABLE-133: Delete asks inline and removes the checked records, and a reader who may not delete is offered no Delete',
    { tag: ['@spec', '@domain:pages'] },
    async ({
      page,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedViewer,
    }) => {
      // GIVEN: the admin, who may delete quotes, has checked the first three
      await openQuotesRegister({
        page,
        startServerWithSchema,
        executeQuery,
        createAuthenticatedAdmin,
      })
      await checkRows(page, 3)
      const selection = bottomBar(page).locator('[data-slot="data-table-bulk-actions"]')

      // WHEN: the admin presses Delete
      await selection.getByRole('button', { name: 'Delete', exact: true }).click()

      // THEN: the bar asks, in place, with Delete and Cancel
      await expect(selection).toContainText('Delete 3 records?')
      await expect(selection.getByRole('button', { name: 'Cancel', exact: true })).toBeVisible()

      // WHEN: the admin cancels
      await selection.getByRole('button', { name: 'Cancel', exact: true }).click()

      // THEN: nothing was deleted
      await expect(selection).not.toContainText('Delete 3 records?')
      await expect(page.getByRole('row').filter({ hasText: 'Q-2026-001' })).toBeVisible()

      // WHEN: the admin presses Delete again and confirms
      await selection.getByRole('button', { name: 'Delete', exact: true }).click()
      await expect(selection).toContainText('Delete 3 records?')
      await selection.getByRole('button', { name: 'Delete', exact: true }).click()

      // THEN: the three quotes are gone from the grid and from the table
      for (const reference of ['Q-2026-001', 'Q-2026-002', 'Q-2026-003']) {
        await expect(page.getByRole('row').filter({ hasText: reference }), reference).toHaveCount(0)
      }
      await expect(bottomBar(page)).toContainText('of 139')

      // WHEN: a viewer, whom the table does not let delete, checks a quote
      await createAuthenticatedViewer({
        email: 'apprenti@atelier-leclerc.example',
        password: 'Copeau2026!',
        name: 'Noé Apprenti',
      })
      await page.goto('/quotes')
      await expect(page.locator('tbody tr[data-row-id]').first()).toBeVisible()
      await checkRows(page, 1)

      // THEN: the selection bar offers the export and no Delete
      const viewerSelection = bottomBar(page).locator('[data-slot="data-table-bulk-actions"]')
      await expect(viewerSelection.getByRole('button', { name: 'Export selected' })).toBeVisible()
      await expect(
        viewerSelection.getByRole('button', { name: 'Delete', exact: true })
      ).toHaveCount(0)
    }
  )

  test(
    'APP-PAGES-DATATABLE-134: an empty table-bound grid with no emptyMessage says the table has no records yet, in the table own words, and its toolbar stays',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: three empty tables — one with a plural label and a search box
      // composed above its grid, one with no label, one whose grid declares its
      // own empty message
      await startServerWithSchema(emptyTablesApp)

      // WHEN: the joiner opens the suppliers grid
      await page.goto('/suppliers')

      // THEN: it says so, naming the table by its plural label
      await expect(page.getByText('Suppliers has no records yet', { exact: true })).toBeVisible()

      // AND: the search box composed above the grid is still there
      await expect(page.getByRole('searchbox', { name: 'Search suppliers' })).toBeVisible()

      // WHEN: the joiner opens the price lists grid, whose table declares no label
      await page.goto('/price-lists')

      // THEN: the table's name is made readable
      await expect(page.getByText('Price Lists has no records yet', { exact: true })).toBeVisible()
      await expect(page.getByText('price_lists has no records yet')).toHaveCount(0)

      // WHEN: the joiner opens the clients grid, which declares an emptyMessage
      await page.goto('/clients')

      // THEN: the declared message wins
      await expect(
        page.getByText('No clients yet — add the first one from a quote', { exact: true })
      ).toBeVisible()
      await expect(page.getByText('Clients has no records yet')).toHaveCount(0)
    }
  )

  test(
    'APP-PAGES-DATATABLE-135: below 1280 px the first data column stays pinned with an edge shadow once scrolled, and on a phone a row tap opens the record drawer',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a ten-column quotes grid, wider than a 1024 px screen, whose row
      // click opens the quote's drawer
      await startServerWithSchema(wideQuotesApp)
      await executeQuery(WIDE_QUOTES)

      // WHEN: the joiner reads it at 1024 × 768
      await page.setViewportSize({ width: 1024, height: 768 })
      await page.goto('/quotes')
      const firstCell = page
        .getByRole('row')
        .filter({ hasText: 'Q-2026-031' })
        .locator('td[data-field="reference"]')
      await expect(firstCell).toBeVisible()

      // THEN: the first data column — header and cells — is pinned to the left edge
      const header = page.getByRole('columnheader', { name: 'Quote', exact: true })
      for (const pinned of [header, firstCell]) {
        const style = await pinned.evaluate((el) => {
          const computed = window.getComputedStyle(el)
          return { position: computed.position, left: computed.left }
        })
        expect(style).toEqual({ position: 'sticky', left: '0px' })
      }

      // WHEN: the joiner scrolls the grid sideways
      const xBefore = (await firstCell.boundingBox())?.x ?? -1
      const scroller = await scrollGridSideways(page, 400)

      // THEN: the quote reference has not moved, the second column has, and the
      // scroll region marks itself scrolled so its pinned edge draws a shadow
      await expect.poll(async () => (await firstCell.boundingBox())?.x).toBe(xBefore)
      await expect(scroller).toHaveAttribute('data-scrolled', 'true')

      // WHEN: the joiner reads the grid on a phone and taps a quote
      await page.setViewportSize({ width: 375, height: 812 })
      await page.goto('/quotes')
      await page.getByText('Q-2026-032', { exact: true }).click()

      // THEN: that quote's drawer opens, on that quote
      const drawer = page.getByRole('dialog')
      await expect(drawer).toBeVisible()
      await expect(drawer.getByRole('textbox', { name: /client/i })).toHaveValue('Cabinet Morel')
    }
  )

  test(
    'APP-PAGES-DATATABLE-136: below 768 px a grid row opens like its Open action and the actions column is not drawn, while a grid with nothing to open keeps its actions',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a quotes grid whose actions column offers Open (a navigation to
      // the quote's page) then Archive (a write that asks first), with no
      // onRowClick — and a suppliers grid whose only action is a write
      await startServerWithSchema(rowOpenApp)
      await executeQuery(ROW_OPEN_SEED)
      const morelId = await quoteIdOf(executeQuery, 'Q-2026-032')
      const fournierId = await quoteIdOf(executeQuery, 'Q-2026-031')

      // WHEN: the joiner reads the quotes on a phone
      await page.setViewportSize({ width: 390, height: 844 })
      await page.goto('/quotes')
      await expect(page.getByText('Q-2026-032', { exact: true })).toBeVisible()

      // THEN: no actions column is drawn — no header, no Open, no Archive
      await expect(page.getByRole('columnheader', { name: 'Actions', exact: true })).toHaveCount(0)
      await expect(page.getByRole('button', { name: 'Open', exact: true })).toHaveCount(0)
      await expect(page.getByRole('button', { name: 'Archive', exact: true })).toHaveCount(0)

      // WHEN: the joiner taps a quote's reference
      await page.getByText('Q-2026-032', { exact: true }).click()

      // THEN: the row goes where its Open action goes — that quote's own page
      await expect(page).toHaveURL(new RegExp(`/quotes/${morelId}$`))
      await expect(page.getByRole('heading', { name: 'Quote detail', exact: true })).toBeVisible()

      // WHEN: the joiner opens, on the phone, the suppliers grid, whose only
      // action writes and so gives a row nothing to open
      await page.goto('/suppliers')
      await expect(page.getByText('Scierie du Maine', { exact: true })).toBeVisible()

      // THEN: its actions column stays, reached by scrolling sideways
      await expect(page.getByRole('columnheader', { name: 'Actions', exact: true })).toHaveCount(1)
      await expect(page.getByRole('button', { name: 'Reorder', exact: true })).toHaveCount(1)

      // WHEN: the joiner reads the quotes on a 1280 px desktop
      await page.setViewportSize({ width: 1280, height: 800 })
      await page.goto('/quotes')
      const morelRow = page.getByRole('row').filter({ hasText: 'Q-2026-032' })
      const fournierRow = page.getByRole('row').filter({ hasText: 'Q-2026-031' })
      await expect(morelRow).toBeVisible()

      // THEN: the actions column is drawn as declared
      await expect(page.getByRole('columnheader', { name: 'Actions', exact: true })).toBeVisible()
      await expect(morelRow.getByRole('button', { name: 'Open', exact: true })).toBeVisible()
      await expect(morelRow.getByRole('button', { name: 'Archive', exact: true })).toBeVisible()

      // WHEN: the joiner clicks the Morel quote's plain text, then the
      // Fournier quote's Open button
      await morelRow.getByText('Cabinet Morel', { exact: true }).click()
      await fournierRow.getByRole('button', { name: 'Open', exact: true }).click()

      // THEN: only the button navigated — a click on a row's text opened
      // nothing, or the page would have left for the Morel quote first
      await expect(page).toHaveURL(new RegExp(`/quotes/${fournierId}$`))
    }
  )

  test(
    'APP-PAGES-DATATABLE-137: a grid wider than its container shows an end-edge scroll affordance while columns are clipped on the right, and the page itself never scrolls sideways',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: the ten-column quotes grid, wider than a 1024 px screen
      await startServerWithSchema(wideQuotesApp)
      await executeQuery(WIDE_QUOTES)

      // WHEN: the joiner reads it at 1024 × 768
      await page.setViewportSize({ width: 1024, height: 768 })
      await page.goto('/quotes')
      await expect(page.getByRole('row').filter({ hasText: 'Q-2026-031' })).toBeVisible()

      // THEN: the grid's own scroll region is what overflows, it says columns
      // wait on its right, and it draws the end-edge affordance
      const container = tableContainer(page)
      const overflows = await container.evaluate((el) => el.scrollWidth > el.clientWidth)
      expect(overflows, 'the table container is not the element that scrolls sideways').toBe(true)
      await expect(container).toHaveAttribute('data-overflow-end', 'true')
      await expect(endEdge(page)).toBeVisible()

      // AND: the page itself does not scroll sideways
      expect(await pageSidewaysOverflow(page)).toBeLessThanOrEqual(0)

      // WHEN: the joiner scrolls the grid all the way to its last column
      await container.evaluate((el) => {
        el.scrollLeft = el.scrollWidth
      })

      // THEN: nothing is clipped on the right any more, and the edge goes
      await expect(container).toHaveAttribute('data-overflow-end', 'false')
      await expect(endEdge(page)).toBeHidden()

      // WHEN: the joiner opens a two-column grid at 1280 px, which fits whole
      await page.setViewportSize({ width: 1280, height: 800 })
      await page.goto('/quote-summary')
      await expect(page.getByRole('row').filter({ hasText: 'Q-2026-031' })).toBeVisible()

      // THEN: it has nothing waiting on the right and draws no edge
      await expect(tableContainer(page)).toHaveAttribute('data-overflow-end', 'false')
      await expect(endEdge(page)).toBeHidden()
      expect(await pageSidewaysOverflow(page)).toBeLessThanOrEqual(0)
    }
  )

  test(
    'APP-PAGES-DATATABLE-138: a cell whose text is clipped names its full value on hover, and a cell that fits gets no title',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a fill grid whose 240 px notes column holds one ~210-character
      // site note and one three-word note
      await startServerWithSchema(quoteNotesApp)
      await executeQuery(QUOTE_NOTES_SEED)

      // WHEN: the joiner reads it at 1024 × 768
      await page.setViewportSize({ width: 1024, height: 768 })
      await page.goto('/quote-notes')
      const longCell = notesCell(page, 'Q-2026-031')
      const shortCell = notesCell(page, 'Q-2026-032')
      await expect(longCell).toBeVisible()

      // THEN: the long note is clipped by its cell — the precondition this
      // criterion is about, measured rather than assumed
      expect(await longCell.evaluate((el) => el.scrollWidth > el.clientWidth)).toBe(true)
      expect(await shortCell.evaluate((el) => el.scrollWidth > el.clientWidth)).toBe(false)

      // WHEN: the joiner points at the clipped note
      await longCell.hover()

      // THEN: the cell names the whole note
      await expect(longCell).toHaveAttribute('title', LONG_NOTE)

      // WHEN: the joiner points at the note that fits
      await shortCell.hover()

      // THEN: it carries no title — there is nothing more to read
      await expect(shortCell).not.toHaveAttribute('title')
    }
  )

  test(
    'APP-PAGES-DATATABLE-142: a clipped cell reached by keyboard names its full value as the hover does, and the cell cursor, its arrow keys and its fill handle keep working',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: the editable quote-notes grid, its 240 px notes column holding
      // one ~210-character site note and one three-word note
      await startServerWithSchema(quoteNotesEditableApp)
      await executeQuery(QUOTE_NOTES_SEED)
      await page.setViewportSize({ width: 1024, height: 768 })
      await page.goto('/quote-notes')
      const longCell = notesCell(page, 'Q-2026-031')
      const shortCell = notesCell(page, 'Q-2026-032')
      await expect(longCell).toBeVisible()
      // (the precondition, measured: the long note is clipped, the short one fits)
      expect(await longCell.evaluate((el) => el.scrollWidth > el.clientWidth)).toBe(true)
      expect(await shortCell.evaluate((el) => el.scrollWidth > el.clientWidth)).toBe(false)

      // WHEN: a keyboard reader tabs into the grid — never touching the mouse —
      // and walks right to the first quote's notes
      await tabIntoGrid(page)
      await expect.poll(() => focusedGridCell(page)).toBe('reference|Q-2026-031')
      await page.keyboard.press('ArrowRight')
      await expect.poll(() => focusedGridCell(page)).toBe('wood|Oak')
      await page.keyboard.press('ArrowRight')

      // THEN: the arrow keys moved the cursor onto the clipped note, which is
      // both the focused cell and the one cursor cell
      await expect.poll(() => focusedGridCell(page)).toBe(`notes|${LONG_NOTE.slice(0, 24)}`)
      await expect(page.locator('td[aria-selected="true"]')).toHaveCount(1)
      await expect(longCell).toHaveAttribute('aria-selected', 'true')

      // AND: the clipped note names its whole value, as it does on hover
      await expect(longCell).toHaveAttribute('title', LONG_NOTE)

      // AND: the cursor still carries its fill handle
      await expect(page.locator('[data-fill-handle]')).toHaveCount(1)
      await expect(longCell.locator('[data-fill-handle]')).toBeVisible()

      // WHEN: the reader presses ArrowDown onto the note that fits
      await page.keyboard.press('ArrowDown')

      // THEN: the cursor and the handle moved with it, and that cell carries no title
      await expect.poll(() => focusedGridCell(page)).toBe('notes|Fit on Tuesday')
      await expect(shortCell).toHaveAttribute('aria-selected', 'true')
      await expect(shortCell.locator('[data-fill-handle]')).toBeVisible()
      await expect(shortCell).not.toHaveAttribute('title')

      // WHEN: ArrowUp brings the cursor back to the clipped note
      await page.keyboard.press('ArrowUp')

      // THEN: it names its whole value again
      await expect.poll(() => focusedGridCell(page)).toBe(`notes|${LONG_NOTE.slice(0, 24)}`)
      await expect(longCell).toHaveAttribute('title', LONG_NOTE)
    }
  )

  // ── a grid wider than a desktop screen: APP-PAGES-DATATABLE-143..-144 ──
  //
  // Both criteria read GEOMETRY under a sideways scroll, never a computed `position`, and each
  // carries a control column that must move.

  test(
    'APP-PAGES-DATATABLE-143: a grid wider than its container keeps its trailing actions column on the right edge of its scroll region, in view at 1440 px and still there once scrolled sideways',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: an eight-column quotes grid with a long site address and a
      // trailing actions column drawn as a row menu, wider than a 1440 px screen
      await startServerWithSchema(wideQuotesWithActionsApp)
      await executeQuery(WIDE_QUOTES_WITH_ACTIONS)

      // WHEN: the joiner reads it at 1440 × 900, the grid not yet scrolled
      await page.setViewportSize({ width: 1440, height: 900 })
      await page.goto('/quotes')
      const row = page.getByRole('row').filter({ hasText: 'Q-2026-031' })
      await expect(row).toBeVisible()
      const container = tableContainer(page)

      // Control: the grid really overflows its scroll region at this width,
      // and the region sits at its left edge — so a menu in view is pinned,
      // not merely reached.
      expect(
        await container.evaluate((el) => el.scrollWidth > el.clientWidth),
        'the grid must overflow its scroll region at 1440 px (control)'
      ).toBe(true)
      expect(await container.evaluate((el) => el.scrollLeft)).toBe(0)

      // THEN: the row's menu trigger is drawn inside the screen and inside the
      // grid's scroll region, on its right edge
      const trigger = row.getByRole('button', { name: 'Actions for Q-2026-031', exact: true })
      const triggerBefore = await boxNow(trigger)
      const region = await container.evaluate((el) => {
        const rect = el.getBoundingClientRect()
        return { left: rect.left, right: rect.left + el.clientWidth }
      })
      expect(triggerBefore.x, 'the row menu starts left of the screen edge').toBeGreaterThanOrEqual(
        0
      )
      expect(
        triggerBefore.x + triggerBefore.width,
        `the row menu ends at x=${String(triggerBefore.x + triggerBefore.width)}, past the 1440 px screen`
      ).toBeLessThanOrEqual(1440)
      expect(
        triggerBefore.x + triggerBefore.width,
        'the row menu must sit inside the scroll region, not in its clipped overflow'
      ).toBeLessThanOrEqual(region.right + 1)

      // AND: the page itself does not scroll sideways to reach it
      expect(await pageSidewaysOverflow(page)).toBeLessThanOrEqual(0)

      // WHEN: the joiner scrolls the grid sideways
      const looseCell = row.locator('td[data-field="finish"]')
      const looseBefore = await boxNow(looseCell)
      await container.evaluate((el) => {
        el.scrollLeft = 300
      })

      // Control: a middle column travelled with the scroll
      await expect
        .poll(async () => (await boxNow(looseCell)).x, {
          message: 'the Finish column must move with the scroll (control)',
        })
        .toBeLessThan(looseBefore.x - 200)

      // THEN: the row menu did not move — it stays on the right edge
      const triggerAfter = await boxNow(trigger)
      expect(
        Math.abs(triggerAfter.x - triggerBefore.x),
        `the row menu moved from x=${String(triggerBefore.x)} to x=${String(triggerAfter.x)} — the actions column must stay pinned right`
      ).toBeLessThanOrEqual(1)

      // AND: it still opens the row's menu from there
      await trigger.click()
      await expect(page.getByRole('menuitem', { name: 'Open', exact: true })).toBeVisible()
    }
  )

  test(
    'APP-PAGES-DATATABLE-144: a grid wider than its container keeps its first data column in place while it scrolls sideways at any screen width, 1440 px included, and a grid that fits pins nothing',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: the ten-column quotes grid, whose columns add up to more than a
      // 1440 px screen, and a two-column summary grid that fits one whole
      await startServerWithSchema(wideQuotesApp)
      await executeQuery(WIDE_QUOTES)

      // WHEN: the joiner reads the wide grid at 1440 × 900
      await page.setViewportSize({ width: 1440, height: 900 })
      await page.goto('/quotes')
      const row = page.getByRole('row').filter({ hasText: 'Q-2026-031' })
      const firstCell = row.locator('td[data-field="reference"]')
      await expect(firstCell).toBeVisible()

      // Control: the grid overflows its scroll region at this width
      const container = tableContainer(page)
      expect(
        await container.evaluate((el) => el.scrollWidth > el.clientWidth),
        'the grid must overflow its scroll region at 1440 px (control)'
      ).toBe(true)

      const header = page.getByRole('columnheader', { name: 'Quote', exact: true })
      const cellBefore = await boxNow(firstCell)
      const headerBefore = await boxNow(header)
      const looseCell = row.locator('td[data-field="wood"]')
      const looseBefore = await boxNow(looseCell)

      // WHEN: the joiner scrolls the grid sideways
      await container.evaluate((el) => {
        el.scrollLeft = 400
      })

      // Control: the Wood column travelled with the scroll
      await expect
        .poll(async () => (await boxNow(looseCell)).x, {
          message: 'the Wood column must move with the scroll (control)',
        })
        .toBeLessThan(looseBefore.x - 200)

      // THEN: the quote reference and its header stayed where they were, so
      // every row keeps its name in view
      const cellAfter = await boxNow(firstCell)
      const headerAfter = await boxNow(header)
      expect(
        Math.abs(cellAfter.x - cellBefore.x),
        `the first column moved from x=${String(cellBefore.x)} to x=${String(cellAfter.x)} at 1440 px`
      ).toBeLessThanOrEqual(1)
      expect(Math.abs(headerAfter.x - headerBefore.x)).toBeLessThanOrEqual(1)

      // WHEN: the joiner opens the two-column summary, which fits the screen
      await page.goto('/quote-summary')
      const summaryRow = page.getByRole('row').filter({ hasText: 'Q-2026-031' })
      await expect(summaryRow).toBeVisible()

      // THEN: nothing overflows, so nothing is held in place: the grid has no
      // sideways scroll and draws no pinned-edge shadow (a pin there would be
      // inert — what a reader sees is the plain grid)
      await expect(tableContainer(page)).toHaveAttribute('data-overflow-end', 'false')
      expect(await tableContainer(page).evaluate((el) => el.scrollWidth > el.clientWidth)).toBe(
        false
      )
      await expect(tableContainer(page)).not.toHaveAttribute('data-scrolled', 'true')
    }
  )

  // A reader who may read no field of the quotes — a viewer, under the built-in defaults, reads
  // only a single-line text named `name` or `title`, and the register has neither — is handed each
  // row's id and its two dates. The grid draws them as system columns headed in words, with their
  // dates in the page language.
  test(
    'APP-PAGES-DATATABLE-146: a reader who may read no field of the table sees each row by its system columns, its dates in the page language, and never a raw timestamp or an object',
    { tag: ['@spec', '@domain:pages'] },
    async ({
      page,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedViewer,
    }) => {
      // GIVEN: the register of 142 quotes, none of whose six fields a viewer
      // may read by default
      await openQuotesRegister({
        page,
        startServerWithSchema,
        executeQuery,
        createAuthenticatedAdmin,
      })

      // WHEN: Noé, an apprentice the workshop made a viewer, opens the quotes
      await createAuthenticatedViewer({
        email: 'apprenti@atelier-leclerc.example',
        password: 'Copeau2026!',
        name: 'Noé Apprenti',
      })
      await page.goto('/quotes')
      const rows = page.locator('tbody tr[data-row-id]')
      await expect(rows.first()).toBeVisible()

      // THEN: he is shown every quote, as the records API lists them to him —
      // the grid is not an empty state
      await expect(bottomBar(page)).toContainText('of 142')
      await expect(rows).toHaveCount(25)

      // AND: the columns are the rows' system columns, headed in words
      const headers = page.getByRole('columnheader')
      await expect(headers.filter({ hasText: /^\s*Created/ })).toHaveCount(1)
      await expect(headers.filter({ hasText: /^\s*Updated/ })).toHaveCount(1)

      // AND: no quote field reaches him, by header or by value
      for (const hidden of ['Reference', 'Client', 'Amount', 'Q-2026-001', 'Boulangerie']) {
        await expect(page.locator('table')).not.toContainText(hidden)
      }

      // AND: each date reads as a day in the page language (en-GB: "19 Oct
      // 2026"), never as the stored timestamp, and no cell prints an object
      const body = page.locator('tbody')
      await expect(rows.first()).toContainText(String(new Date().getUTCFullYear()))
      await expect(
        rows
          .first()
          .locator('td', { hasText: /\b\d{1,2} [A-Z][a-z]{2,4} \d{4}\b/ })
          .first()
      ).toBeVisible()
      await expect(body).not.toContainText(/\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/)
      await expect(body).not.toContainText('[object Object]')
    }
  )

  test(
    'APP-PAGES-DATATABLE-147: a grid declaring viewOptions toolbar offers Group by, Hide fields and Row height from one View menu at the right of its toolbar, on the search box’s row, and its bottom bar keeps only the range and the pager',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedAdmin }) => {
      // GIVEN: the workshop's 142 quotes in a grid declaring its view options in
      // the toolbar, read by the admin at desktop width
      await page.setViewportSize({ width: 1440, height: 900 })
      await startServerWithSchema(quotesRegisterWithToolbarViewOptions())
      await executeQuery(QUOTES_142)
      await createAuthenticatedAdmin(GRID_ADMIN)
      await page.goto('/quotes')
      await expect(page.getByRole('row').filter({ hasText: 'Q-2026-001' })).toBeVisible()

      // THEN: the toolbar holds one View button, on the same row as the search box
      const toolbar = page.getByRole('toolbar', { name: 'Quote controls' })
      const view = toolbar.getByRole('button', { name: 'View', exact: true })
      await expect(view).toBeVisible()
      const search = toolbar.getByRole('searchbox').or(toolbar.getByRole('textbox')).first()
      const [searchBox, viewBox] = [await search.boundingBox(), await view.boundingBox()]
      expect(searchBox).not.toBeNull()
      expect(viewBox).not.toBeNull()
      expect(
        Math.abs(viewBox!.y + viewBox!.height / 2 - (searchBox!.y + searchBox!.height / 2))
      ).toBeLessThanOrEqual(4)
      // …at the toolbar's right end
      expect(viewBox!.x).toBeGreaterThan(searchBox!.x)

      // AND: the bottom bar keeps the range and the pager, and none of the three
      await expect(bottomBar(page)).toBeVisible()
      for (const name of ['Group by', 'Hide fields', 'Row height']) {
        await expect(bottomBar(page).getByRole('button', { name, exact: true }), name).toHaveCount(
          0
        )
      }

      // WHEN: the admin opens View
      await view.click()
      const menu = page.getByRole('menu', { name: 'View', exact: true })
      await expect(menu).toBeVisible()

      // THEN: it holds the three session menus, in the bottom bar's order
      await expect(menu.getByRole('menuitem')).toHaveText(['Group by', 'Hide fields', 'Row height'])

      // WHEN: the admin groups by status from it
      await menu.getByRole('menuitem', { name: 'Group by', exact: true }).click()
      await page.getByRole('menuitemradio', { name: 'Status', exact: true }).click()

      // THEN: the grid groups exactly as the bottom bar's Group by does
      await expect(groupHeaders(page)).toHaveCount(3)
    }
  )

  test(
    'APP-PAGES-DATATABLE-148: on a phone the bottom bar stays one line — the range, a compact pager and one View menu holding Group by, Hide fields and Row height',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedAdmin }) => {
      // GIVEN: the 142 quotes, six pages of 25, read on a 390 px phone
      await page.setViewportSize({ width: 390, height: 844 })
      await openQuotesRegister({
        page,
        startServerWithSchema,
        executeQuery,
        createAuthenticatedAdmin,
      })

      // WHEN: the admin scrolls to the grid's bottom bar
      const bar = bottomBar(page)
      await bar.scrollIntoViewIfNeeded()

      // THEN: every control the bottom bar draws sits on one line — none wraps
      await expect(bar).toBeVisible()
      const tops = await bar.evaluate((nav) =>
        [...nav.querySelectorAll('button, a, select, [role="status"], span')]
          .filter((element) => {
            const box = element.getBoundingClientRect()
            return box.width > 0 && box.height > 0 && element.children.length === 0
          })
          .map((element) => Math.round(element.getBoundingClientRect().top))
      )
      expect(tops.length).toBeGreaterThan(0)
      expect(Math.max(...tops) - Math.min(...tops), 'the bottom bar wraps').toBeLessThanOrEqual(4)

      // AND: the pager is compact — previous, the page out of the count, next
      await expect(bar).toContainText('1/6')
      await expect(bar.getByRole('button', { name: 'Previous page', exact: true })).toBeVisible()
      await expect(bar.getByRole('button', { name: 'Next page', exact: true })).toBeVisible()

      // AND: the three session menus are one View menu, not three buttons
      for (const name of ['Group by', 'Hide fields', 'Row height']) {
        await expect(bar.getByRole('button', { name, exact: true }), name).toHaveCount(0)
      }
      await bar.getByRole('button', { name: 'View', exact: true }).click()
      await expect(
        page.getByRole('menu', { name: 'View', exact: true }).getByRole('menuitem')
      ).toHaveText(['Group by', 'Hide fields', 'Row height'])

      // AND: the next page is still one tap away
      await page.keyboard.press('Escape')
      await bar.getByRole('button', { name: 'Next page', exact: true }).click()
      await expect(bar).toContainText('2/6')
    }
  )

  test(
    'APP-PAGES-DATATABLE-149: a grid reading a system endpoint and declaring viewOptions toolbar puts its View menu at the right end of the toolbar whose search box publishes on the channel its system source subscribes to, and its bottom bar keeps none of the three',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: a team directory reading the accounts endpoint rather than a
      // table — so its channel is `dataSource.system.bindTo`, not
      // `dataSource.bindTo` — with a composed toolbar whose search box
      // publishes on that channel, read by the admin at desktop width. Its one
      // account fits one page, so the View menu is drawn because the join date
      // starts hidden behind it (a one-page grid hiding nothing draws none,
      // APP-PAGES-DATATABLE-PAGESIZE-014)
      await page.setViewportSize({ width: 1440, height: 900 })
      await startServerWithSchema(teamDirectoryWithToolbarViewOptions())
      await createAuthenticatedAdmin(GRID_ADMIN)
      await page.goto('/team')
      await expect(page.getByRole('row').filter({ hasText: GRID_ADMIN.email })).toBeVisible()

      // THEN: the composed toolbar holds the grid's View button, on the search
      // box's row and to its right
      const toolbar = page.getByRole('toolbar', { name: 'Team controls' })
      const view = toolbar.getByRole('button', { name: 'View', exact: true })
      await expect(view).toBeVisible()
      const search = toolbar.getByRole('searchbox').or(toolbar.getByRole('textbox')).first()
      const [searchBox, viewBox] = [await search.boundingBox(), await view.boundingBox()]
      expect(searchBox).not.toBeNull()
      expect(viewBox).not.toBeNull()
      expect(
        Math.abs(viewBox!.y + viewBox!.height / 2 - (searchBox!.y + searchBox!.height / 2))
      ).toBeLessThanOrEqual(4)
      expect(viewBox!.x).toBeGreaterThan(searchBox!.x)

      // AND: the page holds exactly one View button — the grid did not also
      // draw a row of its own above the rows, which is where it falls back to
      // when it finds no toolbar on its channel
      await expect(page.getByRole('button', { name: 'View', exact: true })).toHaveCount(1)

      // AND: the bottom bar offers none of the three session menus
      for (const name of ['Group by', 'Hide fields', 'Row height']) {
        await expect(bottomBar(page).getByRole('button', { name, exact: true }), name).toHaveCount(
          0
        )
      }

      // WHEN: the admin opens View
      await view.click()

      // THEN: it holds the session menus a system grid can offer — Group by
      // needs a typed groupable column, and a system read's columns carry no
      // field type, so it is absent here as it is from the bottom bar
      await expect(
        page.getByRole('menu', { name: 'View', exact: true }).getByRole('menuitem')
      ).toHaveText(['Hide fields', 'Row height'])
    }
  )

  test(
    'APP-PAGES-DATATABLE-150: a column declared visible hidden is not drawn on arrival, is listed unchecked under Hide fields, and checking it draws the column with its values, kept for the signed-in reader after a reload, while a column declared visible false stays out of both',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedAdmin }) => {
      // GIVEN: the workshop's 142 quotes in a grid that starts the amount hidden
      // and removes the site visit, read by the admin
      await startServerWithSchema(
        quotesRegisterWithColumns([
          { field: 'reference' },
          { field: 'client' },
          { field: 'status' },
          { field: 'amount', visible: 'hidden' },
          { field: 'site_visit', visible: false },
          { field: 'signed' },
        ])
      )
      await executeQuery(QUOTES_142)
      await createAuthenticatedAdmin(GRID_ADMIN)
      await page.goto('/quotes')
      const firstQuote = page.getByRole('row').filter({ hasText: 'Q-2026-001' })
      await expect(firstQuote).toBeVisible()

      // THEN: on arrival neither the amount nor the site visit is drawn, and the
      // first quote's amount (850 + 37 = 887) is nowhere in its row
      const header = (name: string): Locator =>
        page.getByRole('columnheader', { name, exact: true })
      await expect(header('Client')).toBeVisible()
      await expect(header('Amount')).toHaveCount(0)
      await expect(header('Site Visit')).toHaveCount(0)
      await expect(firstQuote).not.toContainText('887')

      // WHEN: the admin opens Hide fields
      const hideMenu = await openSessionMenu(page, 'Hide fields')

      // THEN: the amount is listed, unchecked, beside the drawn columns, which
      // are checked; the site visit is not listed at all
      const amount = hideMenu.getByRole('menuitemcheckbox', { name: 'Amount', exact: true })
      await expect(amount).toHaveAttribute('aria-checked', 'false')
      await expect(
        hideMenu.getByRole('menuitemcheckbox', { name: 'Client', exact: true })
      ).toHaveAttribute('aria-checked', 'true')
      await expect(hideMenu.getByRole('menuitemcheckbox', { name: 'Site Visit' })).toHaveCount(0)

      // WHEN: the admin checks the amount
      await amount.click()
      await page.keyboard.press('Escape')

      // THEN: the amount column is drawn, with the first quote's amount in its row,
      // and the site visit is still not drawn
      await expect(header('Amount')).toBeVisible()
      await expect(firstQuote).toContainText('887')
      await expect(header('Site Visit')).toHaveCount(0)

      // WHEN: her choice is stored (half a second after it) and the admin reloads the page
      await expect.poll(() => keptAmountShown(page)).toBe(true)
      await page.reload()
      await expect(firstQuote).toBeVisible()

      // THEN: the amount she chose to show is kept for her, with its values, and the
      // site visit is still neither drawn nor listed
      await expect(header('Amount')).toBeVisible()
      await expect(firstQuote).toContainText('887')
      await expect(header('Site Visit')).toHaveCount(0)
      const keptMenu = await openSessionMenu(page, 'Hide fields')
      await expect(
        keptMenu.getByRole('menuitemcheckbox', { name: 'Amount', exact: true })
      ).toHaveAttribute('aria-checked', 'true')
      await expect(keptMenu.getByRole('menuitemcheckbox', { name: 'Site Visit' })).toHaveCount(0)
    }
  )

  test(
    'APP-PAGES-DATATABLE-151: a grid whose every field column is declared visible hidden is refused when the config is read, and the same grid with one column drawn is accepted',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: a quotes grid that would arrive with no column drawn at all
      // WHEN: the config is read
      const refusal = await startServerWithSchema(
        quotesRegisterWithColumns([
          { field: 'reference', visible: 'hidden' },
          { field: 'client', visible: 'hidden' },
          { field: 'amount', visible: 'hidden' },
        ])
      ).then(
        () => 'booted',
        (error: unknown) => String(error)
      )

      // THEN: it is refused, the message saying a column must start drawn —
      // not merely any boot failure
      expect(refusal).toMatch(/hidden/)
      expect(refusal).toMatch(/at least one/i)

      // AND — THE POSITIVE CONTROL: the same grid drawing its reference boots,
      // so the refusal is about every column starting hidden and nothing else
      await startServerWithSchema(
        quotesRegisterWithColumns([
          { field: 'reference' },
          { field: 'client', visible: 'hidden' },
          { field: 'amount', visible: 'hidden' },
        ]),
        { freshDatabase: true }
      )
    }
  )

  test(
    'APP-PAGES-DATATABLE-152: a grid that declares rowHeight offers its readers no Row height control, in the bottom bar or in the phone View menu, while Group by and Hide fields stay',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a read-only summary grid declaring short rows, at desktop width
      await page.setViewportSize({ width: 1280, height: 800 })
      await startServerWithSchema(notesCardsApp)
      await executeQuery(NOTES_23)
      await page.goto('/notes-card')
      await expect(page.getByRole('row').filter({ hasText: 'Note 01' })).toBeVisible()
      await expect(page.locator('table, [role="grid"]').first()).toHaveAttribute(
        'data-row-height',
        'short'
      )

      // THEN: its bottom bar offers no Row height — the row height is the one
      // the grid declares, and readers are offered no density control over it
      const bar = bottomBar(page)
      await expect(bar).toBeVisible()
      await expect(page.getByRole('button', { name: 'Row height', exact: true })).toHaveCount(0)

      // AND: the reader keeps the two controls the author did not decide —
      // Group by and Hide fields — whether drawn as buttons or folded into one
      // View menu in this narrow card
      const view = bar.getByRole('button', { name: 'View', exact: true })
      if ((await view.count()) === 1) {
        await view.click()
        await expect(
          page.getByRole('menu', { name: 'View', exact: true }).getByRole('menuitem')
        ).toHaveText(['Group by', 'Hide fields'])
        await page.keyboard.press('Escape')
      } else {
        await expect(bar.getByRole('button', { name: 'Group by', exact: true })).toBeVisible()
        await expect(bar.getByRole('button', { name: 'Hide fields', exact: true })).toBeVisible()
      }

      // WHEN: the same grid is read on a 390 px phone
      await page.setViewportSize({ width: 390, height: 844 })
      await page.reload()
      await expect(page.getByRole('row').filter({ hasText: 'Note 01' })).toBeVisible()
      await bottomBar(page).getByRole('button', { name: 'View', exact: true }).click()

      // THEN: the View menu holds Group by and Hide fields, and no Row height
      await expect(
        page.getByRole('menu', { name: 'View', exact: true }).getByRole('menuitem')
      ).toHaveText(['Group by', 'Hide fields'])
    }
  )

  test(
    'APP-PAGES-DATATABLE-153: in a container about 380 px wide the bottom bar stays one line, its pager beside the record count, whatever session controls the grid offers',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: twenty-three notes in a grid declaring no row height — so all
      // three session controls are its readers' — inside a 380 px side card,
      // read at desktop width, where no phone layout applies
      await page.setViewportSize({ width: 1280, height: 800 })
      await startServerWithSchema(notesCardsApp)
      await executeQuery(NOTES_23)

      // WHEN: the reader opens the page and its card's grid has drawn
      await page.goto('/notes-card-open')
      await expect(page.getByRole('row').filter({ hasText: 'Note 01' })).toBeVisible()
      const bar = bottomBar(page)
      await expect(bar).toContainText('1–10 of 23')

      // THEN: everything the bar draws sits on one line — the session controls fold before the
      // pager wraps.
      const centres = await bottomBarLineCentres(bar)
      expect(centres.length).toBeGreaterThan(0)
      expect(
        Math.max(...centres) - Math.min(...centres),
        'the bottom bar wraps'
      ).toBeLessThanOrEqual(4)

      // AND: the pager's last button shares the record count's line
      const count = bar.getByText('1–10 of 23')
      const lastPagerButton = bar.getByRole('button').last()
      const [countBox, lastBox] = [await count.boundingBox(), await lastPagerButton.boundingBox()]
      expect(countBox).not.toBeNull()
      expect(lastBox).not.toBeNull()
      expect(
        Math.abs(lastBox!.y + lastBox!.height / 2 - (countBox!.y + countBox!.height / 2))
      ).toBeLessThanOrEqual(4)

      // AND: the bar stays inside its card rather than spilling past it
      const cardBox = await page.locator('[class*="w-[380px]"]').first().boundingBox()
      const barBox = await bar.boundingBox()
      expect(barBox!.x + barBox!.width).toBeLessThanOrEqual(cardBox!.x + cardBox!.width + 1)

      // AND: the next page is still one click away
      await bar.getByRole('button', { name: /next page/i }).click()
      await expect(bar).toContainText('11–20 of 23')
    }
  )

  test(
    'APP-PAGES-DATATABLE-154: a read refused with 400 offers to clear the refused search instead of a Retry and drops the earlier count from the pager, while a server error or a network failure keeps Retry sending the same request',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedAdmin }) => {
      // GIVEN: the 142 quotes under a search box publishing on the grid's
      // channel, read by the admin, the pager counting all of them
      await page.setViewportSize({ width: 1440, height: 900 })
      await startServerWithSchema(quotesRegisterWithToolbarViewOptions())
      await executeQuery(QUOTES_142)
      await createAuthenticatedAdmin(GRID_ADMIN)
      await page.goto('/quotes')
      await expect(page.getByRole('row').filter({ hasText: 'Q-2026-001' })).toBeVisible()
      await expect(bottomBar(page)).toContainText('1–25 of 142')
      const search = page.getByRole('searchbox', { name: 'Search quotes' })

      // AND: a search for "Morel" the server refuses as malformed (400)
      const refused = await failSearchFor(page, 'Morel', { status: 400 })

      // WHEN: the admin searches for "Morel"
      await search.fill('Morel')
      const notice = page.locator('[data-read-error="true"]')
      await expect(notice).toBeVisible()

      // THEN: the notice offers no Retry — the same request would be refused
      // again — but an action that clears the refused search
      await expect(notice.getByRole('button', { name: 'Retry', exact: true })).toHaveCount(0)
      const clear = notice.getByRole('button', { name: 'Clear search', exact: true })
      await expect(clear).toBeVisible()

      // AND: the pager no longer counts the 142 rows of the earlier read
      await expect(page.getByText(/of 142\b/)).toHaveCount(0)
      expect(refused().length).toBeGreaterThan(0)

      // WHEN: the admin clears the refused search from the notice
      await clear.click()

      // THEN: the box is empty, the notice is gone and the grid reads every quote again
      await expect(search).toHaveValue('')
      await expect(notice).toHaveCount(0)
      await expect(bottomBar(page)).toContainText('1–25 of 142')

      // GIVEN: a search for "Fournier" the server fails on (500)
      const failed = await failSearchFor(page, 'Fournier', { status: 500 })

      // WHEN: the admin searches for it, then presses Retry
      await search.fill('Fournier')
      await expect(notice.getByRole('button', { name: 'Retry', exact: true })).toBeVisible()
      const askedBeforeRetry = failed().length
      await notice.getByRole('button', { name: 'Retry', exact: true }).click()

      // THEN: Retry sends the very same request again
      await expect.poll(() => failed().length).toBe(askedBeforeRetry + 1)
      expect(new Set(failed()).size).toBe(1)

      // GIVEN: a search for "Halles" whose request never reaches the server
      const lost = await failSearchFor(page, 'Halles', 'network-failure')

      // WHEN: the admin searches for it, then presses Retry
      await search.fill('Halles')
      await expect(notice.getByRole('button', { name: 'Retry', exact: true })).toBeVisible()
      const lostBeforeRetry = lost().length
      await notice.getByRole('button', { name: 'Retry', exact: true }).click()

      // THEN: Retry sends that same request again too
      await expect.poll(() => lost().length).toBe(lostBeforeRetry + 1)
      expect(new Set(lost()).size).toBe(1)
    }
  )

  test(
    'APP-PAGES-DATATABLE-155: a data-bound grid declaring caption draws it in its bottom bar after the range, as the table’s accessible description, and keeps it on screen on a phone without a sideways scroll',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedAdmin }) => {
      // GIVEN: the quotes register, its grid carrying a note about what it leaves out: a sentence
      // that belongs beside the count it qualifies
      await page.setViewportSize({ width: 1440, height: 900 })
      await startServerWithSchema(quotesRegisterWithCaption())
      await executeQuery(QUOTES_142)
      await createAuthenticatedAdmin(GRID_ADMIN)

      // WHEN: the admin opens it
      await page.goto('/quotes')
      await expect(page.getByRole('row').filter({ hasText: 'Q-2026-001' })).toBeVisible()

      // THEN: the note is drawn once, below the last row of the page
      const caption = page.getByText(QUOTES_CAPTION, { exact: true })
      await expect(caption).toHaveCount(1)
      await expect(caption).toBeVisible()
      const lastRow = page.getByRole('row').last()
      const lastRowBox = await lastRow.boundingBox()
      const captionBox = await caption.boundingBox()
      expect(captionBox?.y ?? 0, 'the note sits below the rows').toBeGreaterThanOrEqual(
        (lastRowBox?.y ?? 0) + (lastRowBox?.height ?? 0) - 1
      )

      // AND: on the bottom bar's line, after the range it qualifies
      const range = bottomBar(page).getByText('1–25 of 142')
      await expect(range).toBeVisible()
      const rangeBox = await range.boundingBox()
      expect(
        Math.abs(verticalCentre(captionBox) - verticalCentre(rangeBox)),
        'the note shares the range’s line'
      ).toBeLessThanOrEqual(4)
      expect(captionBox?.x ?? 0, 'the note follows the range').toBeGreaterThan(rangeBox?.x ?? 0)

      // AND: drawn as the bar's small text, never larger than the range it qualifies
      const fontSize = (locator: typeof caption): Promise<number> =>
        locator.evaluate((node) => Number.parseFloat(getComputedStyle(node).fontSize))
      expect(await fontSize(caption), 'the note is no larger than the range').toBeLessThanOrEqual(
        await fontSize(range)
      )

      // AND: a screen reader hears it with the table, as its description
      await expect(page.getByRole('table')).toHaveAccessibleDescription(QUOTES_CAPTION)

      // WHEN: the same grid is read on a phone
      await page.setViewportSize({ width: 390, height: 844 })
      await page.reload()
      await expect(page.getByRole('row').filter({ hasText: 'Q-2026-001' })).toBeVisible()

      // THEN: the note is still on screen, whole, and the page does not pan
      await expect(caption).toBeVisible()
      const pans = await page.evaluate(
        () => document.documentElement.scrollWidth > document.documentElement.clientWidth + 2
      )
      expect(pans, 'the note pushes the page sideways').toBe(false)
    }
  )

  test(
    'APP-PAGES-DATATABLE-157: a filling grid holding no row at all draws a compact empty state, with no bottom bar and no scroll edge, while the same grid with rows fills its column and pins its pager',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a refunds grid declaring layout fill in a bounded column, holding
      // forty refunds — the control first
      await page.setViewportSize({ width: 1280, height: 720 })
      await startServerWithSchema(refundsFillApp)
      await executeQuery(REFUNDS_SEED)
      const grid = page.getByTestId('grid')
      const column = page.getByTestId('column')

      // WHEN: the reader opens the page while it holds rows
      await page.goto('/refunds')
      await expect(grid.locator('tbody tr[data-row-id]').first()).toBeVisible()

      // THEN (control): the grid takes its whole column and pins its pager, so
      // the subject's "does not fill" reading is a difference between two live
      // grids rather than a number nobody proved could move
      const columnHeight = (await column.boundingBox())!.height
      expect((await grid.boundingBox())!.height).toBeGreaterThan(columnHeight * 0.9)
      await expect(grid.locator('[data-pagination]')).toBeVisible()

      // WHEN: every refund is gone, so the grid holds no row at all — an empty
      // table, not a search or a filter narrowing it to nothing
      await executeQuery('DELETE FROM refunds')
      await page.goto('/refunds')
      await expect(grid.getByText('Refunds has no records yet')).toBeVisible()
      await expect(grid.locator('tbody tr[data-row-id]')).toHaveCount(0)

      // THEN: the grid ends below its empty state instead of stretching an
      // empty frame down the column
      expect((await grid.boundingBox())!.height).toBeLessThan(columnHeight * 0.5)

      // AND: no bottom bar is drawn, there being nothing to page through
      await expect(grid.locator('[data-pagination]')).toBeHidden()

      // AND: no scroll edge is drawn beside an empty state that clips nothing
      await expect(grid.locator('[data-scroll-edge="end"]')).toBeHidden()
    }
  )

  test(
    'APP-PAGES-DATATABLE-158: a flowing grid under a sticky page header pins its header row below that header, never under it, and a sort control focused there stays visible',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: fifty work orders in a grid flowing under a 64px sticky app header
      await page.setViewportSize({ width: 1280, height: 600 })
      await startServerWithSchema(appShellGridApp)
      await executeQuery(WORK_ORDERS)

      // WHEN (control): the grid with nothing above it is scrolled 900px
      await page.goto('/plain')
      await expect(page.locator('tbody tr[data-row-id]')).toHaveCount(50)
      await page.mouse.wheel(0, 900)

      // THEN (control): its header row pins at the top of the screen, and is
      // what the page draws there
      await expect.poll(() => headerRowNow(page)).toEqual({ top: 0, hitInHead: true })

      // WHEN: the reader opens the page with the app header, and scrolls the same 900px
      await page.goto('/orders')
      await expect(page.locator('tbody tr[data-row-id]')).toHaveCount(50)
      const appHeader = page.getByTestId('app-header')
      await page.mouse.wheel(0, 900)

      // THEN: the app header still sticks, 64px tall, at the top of the screen
      await expect.poll(async () => (await appHeader.boundingBox())?.y).toBe(0)
      expect(Math.round((await appHeader.boundingBox())?.height ?? 0)).toBe(64)

      // AND: the grid's header row pins at the bottom of the app header, and is
      // what the page draws at its centre, not the app header over it
      await expect.poll(() => headerRowNow(page)).toEqual({ top: 64, hitInHead: true })

      // WHEN: keyboard focus moves to the Reference column's sort control while
      // the row is pinned
      const sortControl = page
        .locator('table[aria-label="Work orders"] thead')
        .locator('button, [tabindex="0"]')
        .first()
      await sortControl.focus()
      await expect(sortControl).toBeFocused()

      // THEN: the control is what the page draws at its centre: the app header
      // does not cover it
      const covered = await sortControl.evaluate((control) => {
        const box = control.getBoundingClientRect()
        const hit = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2)
        return hit !== null && (control === hit || control.contains(hit))
      })
      expect(covered).toBe(true)

      // WHEN: the reader scrolls past the grid's last row
      await page.mouse.wheel(0, 4000)

      // THEN: the header row leaves with the grid, never below its last row
      const lastRow = page.locator('tbody tr[data-row-id]').last()
      await expect
        .poll(async () => {
          const head = await page.locator('table[aria-label="Work orders"] thead').boundingBox()
          const last = await lastRow.boundingBox()
          return (head?.y ?? 0) + (head?.height ?? 0) <= (last?.y ?? 0) + (last?.height ?? 0) + 1
        })
        .toBe(true)
    }
  )

  test(
    'APP-PAGES-DATATABLE-159: a grid declaring no rowHeight draws shadcn’s data-table row, the short height of 36px, and a reader still picks another height for her visit',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: fifty work orders in a grid that declares no rowHeight, on a laptop
      await page.setViewportSize({ width: 1280, height: 800 })
      await startServerWithSchema(appShellGridApp)
      await executeQuery(WORK_ORDERS)

      // WHEN: the reader opens it
      await page.goto('/plain')
      const rows = page.locator('tbody tr[data-row-id]')
      await expect(rows).toHaveCount(50)

      // THEN: the grid wears the short height, shadcn's data-table row (`p-2`
      // cells around a 14px line), not the taller medium row (DEC-1689)
      await expect(page.locator('table[aria-label="Work orders"]')).toHaveAttribute(
        'data-row-height',
        'short'
      )
      const heights = await rows.evaluateAll((trs) =>
        trs.slice(0, 5).map((tr) => Math.round(tr.getBoundingClientRect().height))
      )
      expect(heights).toEqual([36, 36, 36, 36, 36])

      // AND: the reader's Row height control starts on Short, and she may still
      // choose a taller row for her visit
      await page.getByRole('button', { name: 'Row height', exact: true }).click()
      await expect(page.getByRole('menuitemradio', { name: 'Short', exact: true })).toHaveAttribute(
        'aria-checked',
        'true'
      )
      await page.getByRole('menuitemradio', { name: 'Medium', exact: true }).click()
      await expect
        .poll(async () => Math.round((await rows.first().boundingBox())?.height ?? 0))
        .toBe(44)
    }
  )

  // The « View » trigger is drawn as shadcn's DataTableViewOptions is: a small outline button, 32px
  // high, as every other control of the toolbar is (DEC-1689).
  test(
    'APP-PAGES-DATATABLE-160: the View menu’s trigger is 32px high, as shadcn’s data-table view options and the toolbar’s other controls are, never the pager’s smaller button',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedAdmin }) => {
      // GIVEN: the workshop's quotes in a grid declaring its view options in
      // the toolbar, at desktop width
      await page.setViewportSize({ width: 1440, height: 900 })
      await startServerWithSchema(quotesRegisterWithToolbarViewOptions())
      await executeQuery(QUOTES_142)
      await createAuthenticatedAdmin(GRID_ADMIN)

      // WHEN: the reader opens the grid
      await page.goto('/quotes')
      await expect(page.getByRole('row').filter({ hasText: 'Q-2026-001' })).toBeVisible()

      // THEN: the View trigger is 32px high, the height of a small button
      const toolbar = page.getByRole('toolbar', { name: 'Quote controls' })
      const view = toolbar.getByRole('button', { name: 'View', exact: true })
      await expect(view).toBeVisible()
      const height = (await view.boundingBox())?.height ?? 0
      expect(Math.round(height), 'the View trigger is not 32px high').toBe(32)
    }
  )

  // ── A chip too long for its column (DEC-1812) ──
  //
  // The first chip of a line may shrink rather than leave a cell showing only a count. Cut at the
  // column's edge, it ends in an ellipsis: « Organic Coffee Beans from Yi » alone would read as a
  // different, shorter product.

  test(
    'APP-PAGES-DATATABLE-161: a chip too long for its column ends in an ellipsis and names its full value, the +N chip still counts the rest, and a chip that fits is drawn whole with no tooltip',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a roaster's orders, whose 140 px products column holds a long
      // product name before two short ones on one order, and one short product
      // on the other
      await startServerWithSchema(roasterOrdersApp)
      await executeQuery(ROASTER_ORDERS_SEED)

      // WHEN: the roaster reads the grid on a desktop screen
      await page.setViewportSize({ width: 1280, height: 800 })
      await page.goto('/orders')
      const longCell = productsCell(page, 'ORD-2026-118')
      const shortCell = productsCell(page, 'ORD-2026-119')
      await expect(longCell).toBeVisible()

      // THEN: the long product's chip is the one drawn, cut by its column — the
      // precondition this criterion is about, measured rather than assumed
      const longChip = longCell.locator('span > span').first()
      await expect(longChip).toContainText('Organic Coffee')
      const long = await expectChipReading(longChip, LONG_PRODUCT)
      expect(long.cut, 'the long chip is not cut by its column').toBe(true)

      // AND: it ends in an ellipsis rather than mid-word …
      expect(long.ellipsis, 'the cut chip does not end in an ellipsis').toBe(true)

      // … and names the whole product
      expect(long.names, 'the cut chip does not name its full value').toBe(true)

      // AND: the « +N » chip still counts the two products it hides
      await expect(longCell.locator('[data-chip-more]')).toHaveText('+2')

      // AND — THE CONTROL: a chip that fits is drawn whole, with no tooltip
      const shortChip = shortCell.locator('span > span').first()
      await expect(shortChip).toHaveText('Green Tea')
      const short = await expectChipReading(shortChip, 'Green Tea')
      expect(short.cut).toBe(false)
      expect(short.titled, 'a chip that fits carries a tooltip').toBe(false)
    }
  )

  test(
    'APP-PAGES-DATATABLE-GENERIC-GRID-REGRESSION: a joiner reads quotes by readable column names, groups and trims the grid, kept across visits, deletes and exports checked quotes from the bottom bar, keeps the first column in view on a narrow screen, opens a quote with a tap on a phone, sees where more columns wait and reads a clipped note in full',
    { tag: ['@regression', '@domain:pages'] },
    async ({
      page,
      startServerWithSchema,
      executeQuery,
      signIn,
      createAuthenticatedAdmin,
      createAuthenticatedViewer,
    }) => {
      await test.step('APP-PAGES-DATATABLE-128: derived and endpoint columns read as words', async () => {
        await startServerWithSchema(derivedHeadersApp, { adminBootstrap: DERIVED_ADMIN })
        await signIn({ email: DERIVED_ADMIN.email, password: DERIVED_ADMIN.password })
        await executeQuery(
          "INSERT INTO suppliers (supplier_name, contact_email, lead_time_days) VALUES ('Scierie du Maine', 'commandes@scierie-du-maine.example', 12)"
        )
        await page.goto('/ledger/suppliers')
        await expect(
          page.getByRole('columnheader', { name: 'Supplier Name', exact: true })
        ).toBeVisible()
        await expect(
          page.getByRole('columnheader', { name: 'Contact email', exact: true })
        ).toBeVisible()
        await page.goto('/workshop-decisions')
        await expect(
          page.getByRole('columnheader', { name: 'Superseded By', exact: true })
        ).toBeVisible()
      })

      await test.step('APP-PAGES-DATATABLE-131: the bottom bar reads the range', async () => {
        await startServerWithSchema(quotesRegisterApp, { freshDatabase: true })
        await executeQuery(QUOTES_142)
        await createAuthenticatedAdmin(GRID_ADMIN)
        await page.goto('/quotes')
        await expect(bottomBar(page)).toContainText('1–25 of 142')
      })

      await test.step('APP-PAGES-DATATABLE-145: a grid that does not page draws no count at one row and counts two in the plural', async () => {
        await executeQuery(
          "INSERT INTO suppliers (name, city) VALUES ('Scierie du Maine', 'Sablé-sur-Sarthe')"
        )
        await page.goto('/suppliers')
        await expect(page.getByRole('row').filter({ hasText: 'Scierie du Maine' })).toBeVisible()
        await expect(bottomBar(page)).not.toContainText(/\b1 (row|record)s?\b/)
        await executeQuery(
          "INSERT INTO suppliers (name, city) VALUES ('Quincaillerie Briand', 'Le Mans')"
        )
        await page.reload()
        await expect(bottomBar(page)).toContainText('2 rows')
        await page.goto('/quotes')
        await expect(bottomBar(page)).toContainText('1–25 of 142')
      })

      await test.step('APP-PAGES-DATATABLE-127: an unlabelled field is headed by its name made readable', async () => {
        await expect(
          page.getByRole('columnheader', { name: 'Site Visit', exact: true })
        ).toBeVisible()
        await expect(page.getByRole('columnheader', { name: 'site_visit' })).toHaveCount(0)
      })

      // The height the quotes grid opens at, with no row height declared (`-159` names it)
      const configuredHeight = await page
        .locator('table, [role="grid"]')
        .first()
        .getAttribute('data-row-height')

      await test.step('APP-PAGES-DATATABLE-129: group, hide and resize from the bottom bar', async () => {
        const groupMenu = await openSessionMenu(page, 'Group by')
        await groupMenu.getByRole('menuitemradio', { name: 'Status', exact: true }).click()
        await expect(groupHeaders(page)).toHaveCount(3)
        const hideMenu = await openSessionMenu(page, 'Hide fields')
        await hideMenu.getByRole('menuitemcheckbox', { name: 'Amount', exact: true }).click()
        await page.keyboard.press('Escape')
        await expect(page.getByRole('columnheader', { name: 'Amount', exact: true })).toHaveCount(0)
        const heightMenu = await openSessionMenu(page, 'Row height')
        await heightMenu.getByRole('menuitemradio', { name: 'Extra tall', exact: true }).click()
        await expect(page.locator('table, [role="grid"]').first()).toHaveAttribute(
          'data-row-height',
          'extra-tall'
        )
      })

      await test.step('APP-PAGES-DATATABLE-130: a reload keeps her grid, and Reset view restores the configured one', async () => {
        // Her arrangement is stored half a second after her last change: wait for it, as the @spec does
        await expect
          .poll(async () => {
            const kept = await page.request.get(
              `/api/view-state/${encodeURIComponent('/quotes#quotes@1')}`
            )
            return ((await kept.json()) as { state?: { rowHeight?: string } }).state?.rowHeight
          })
          .toBe('extra-tall')
        await page.reload()
        await expect(groupHeaders(page)).toHaveCount(3)
        await expect(page.getByRole('columnheader', { name: 'Amount', exact: true })).toHaveCount(0)
        await bottomBar(page).getByRole('button', { name: 'Reset view', exact: true }).click()
        await expect(groupHeaders(page)).toHaveCount(0)
        await expect(page.getByRole('columnheader', { name: 'Amount', exact: true })).toBeVisible()
        await expect(page.locator('table, [role="grid"]').first()).toHaveAttribute(
          'data-row-height',
          configuredHeight ?? ''
        )
      })

      await test.step('APP-PAGES-DATATABLE-148: on a phone the bottom bar stays one line with one View menu', async () => {
        const viewport = page.viewportSize()
        await page.setViewportSize({ width: 390, height: 844 })
        const bar = bottomBar(page)
        await bar.scrollIntoViewIfNeeded()
        await expect(bar).toContainText('1/6')
        for (const name of ['Group by', 'Hide fields', 'Row height']) {
          await expect(bar.getByRole('button', { name, exact: true }), name).toHaveCount(0)
        }
        await bar.getByRole('button', { name: 'View', exact: true }).click()
        await expect(
          page.getByRole('menu', { name: 'View', exact: true }).getByRole('menuitem')
        ).toHaveText(['Group by', 'Hide fields', 'Row height'])
        await page.keyboard.press('Escape')
        await bar.getByRole('button', { name: 'Next page', exact: true }).click()
        await expect(bar).toContainText('2/6')
        if (viewport !== null) await page.setViewportSize(viewport)
        await page.reload()
        await expect(bottomBar(page)).toContainText('1–25 of 142')
      })

      await test.step('APP-PAGES-DATATABLE-132: checked rows put the selection in the bottom bar', async () => {
        await checkRows(page, 3)
        const selection = bottomBar(page).locator('[data-slot="data-table-bulk-actions"]')
        await expect(selection).toContainText('3 selected')
        await expect(selection.getByRole('button')).toHaveText([
          'Export selected',
          'Delete',
          'Mark as sent',
        ])
        await expect(selectionBar(page)).toHaveCount(1)
      })

      await test.step('APP-PAGES-DATATABLE-133: Delete confirms inline, and a viewer has none', async () => {
        const selection = bottomBar(page).locator('[data-slot="data-table-bulk-actions"]')
        await selection.getByRole('button', { name: 'Delete', exact: true }).click()
        await expect(selection).toContainText('Delete 3 records?')
        await selection.getByRole('button', { name: 'Delete', exact: true }).click()
        await expect(bottomBar(page)).toContainText('of 139')
        await createAuthenticatedViewer({
          email: 'apprenti@atelier-leclerc.example',
          password: 'Copeau2026!',
          name: 'Noé Apprenti',
        })
        await page.goto('/quotes')
        await checkRows(page, 1)
        await expect(
          bottomBar(page).getByRole('button', { name: 'Delete', exact: true })
        ).toHaveCount(0)
      })

      await test.step('APP-PAGES-DATATABLE-146: a reader who may read no field sees the system columns, dated in the page language', async () => {
        await page.goto('/quotes')
        const rows = page.locator('tbody tr[data-row-id]')
        await expect(rows.first()).toBeVisible()
        await expect(bottomBar(page)).toContainText('of 139')
        const headers = page.getByRole('columnheader')
        await expect(headers.filter({ hasText: /^\s*Created/ })).toHaveCount(1)
        await expect(headers.filter({ hasText: /^\s*Updated/ })).toHaveCount(1)
        for (const hidden of ['Reference', 'Client', 'Amount', 'Q-2026-001', 'Boulangerie']) {
          await expect(page.locator('table')).not.toContainText(hidden)
        }
        const body = page.locator('tbody')
        await expect(
          rows
            .first()
            .locator('td', { hasText: /\b\d{1,2} [A-Z][a-z]{2,4} \d{4}\b/ })
            .first()
        ).toBeVisible()
        await expect(body).not.toContainText(/\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/)
        await expect(body).not.toContainText('[object Object]')
      })

      await test.step('APP-PAGES-DATATABLE-147: viewOptions toolbar puts one View menu at the toolbar’s end — APP-PAGES-DATATABLE-160: a 32px View trigger', async () => {
        const viewport = page.viewportSize()
        await page.setViewportSize({ width: 1440, height: 900 })
        await startServerWithSchema(quotesRegisterWithToolbarViewOptions(), { freshDatabase: true })
        await executeQuery(QUOTES_142)
        await createAuthenticatedAdmin(GRID_ADMIN)
        await page.goto('/quotes')
        const toolbar = page.getByRole('toolbar', { name: 'Quote controls' })
        const view = toolbar.getByRole('button', { name: 'View', exact: true })
        await expect(view).toBeVisible()
        await expect(
          bottomBar(page).getByRole('button', { name: 'Group by', exact: true })
        ).toHaveCount(0)
        // APP-PAGES-DATATABLE-160: the View trigger is 32px high, a small button, never the pager’s
        expect(Math.round((await view.boundingBox())?.height ?? 0)).toBe(32)
        await view.click()
        const menu = page.getByRole('menu', { name: 'View', exact: true })
        await expect(menu.getByRole('menuitem')).toHaveText([
          'Group by',
          'Hide fields',
          'Row height',
        ])
        await menu.getByRole('menuitem', { name: 'Group by', exact: true }).click()
        await page.getByRole('menuitemradio', { name: 'Status', exact: true }).click()
        await expect(groupHeaders(page)).toHaveCount(3)
        if (viewport !== null) await page.setViewportSize(viewport)
      })

      await test.step('APP-PAGES-DATATABLE-154: a 400 offers to clear the refused search and drops the count; 500 and a lost request keep Retry', async () => {
        const viewport = page.viewportSize()
        await page.setViewportSize({ width: 1440, height: 900 })
        await page.goto('/quotes')
        await expect(bottomBar(page)).toContainText('1–25 of 142')
        const search = page.getByRole('searchbox', { name: 'Search quotes' })
        const notice = page.locator('[data-read-error="true"]')
        await failSearchFor(page, 'Morel', { status: 400 })
        await search.fill('Morel')
        await expect(notice.getByRole('button', { name: 'Retry', exact: true })).toHaveCount(0)
        await expect(page.getByText(/of 142\b/)).toHaveCount(0)
        await notice.getByRole('button', { name: 'Clear search', exact: true }).click()
        await expect(search).toHaveValue('')
        await expect(notice).toHaveCount(0)
        await expect(bottomBar(page)).toContainText('1–25 of 142')
        const failed = await failSearchFor(page, 'Fournier', { status: 500 })
        await search.fill('Fournier')
        await notice.getByRole('button', { name: 'Retry', exact: true }).click()
        await expect.poll(() => new Set(failed()).size).toBe(1)
        const lost = await failSearchFor(page, 'Halles', 'network-failure')
        await search.fill('Halles')
        await notice.getByRole('button', { name: 'Retry', exact: true }).click()
        await expect.poll(() => new Set(lost()).size).toBe(1)
        await page.unrouteAll({ behavior: 'ignoreErrors' })
        if (viewport !== null) await page.setViewportSize(viewport)
      })

      await test.step('APP-PAGES-DATATABLE-155: a declared caption follows the range in the bottom bar and describes the table', async () => {
        const viewport = page.viewportSize()
        await page.setViewportSize({ width: 1440, height: 900 })
        await startServerWithSchema(quotesRegisterWithCaption(), { freshDatabase: true })
        await executeQuery(QUOTES_142)
        await createAuthenticatedAdmin(GRID_ADMIN)
        await page.goto('/quotes')
        const caption = bottomBar(page).getByText(QUOTES_CAPTION, { exact: true })
        await expect(caption).toBeVisible()
        const rangeBox = await bottomBar(page).getByText('1–25 of 142').boundingBox()
        const captionBox = await caption.boundingBox()
        expect(Math.abs(verticalCentre(captionBox) - verticalCentre(rangeBox))).toBeLessThanOrEqual(
          4
        )
        expect(captionBox?.x ?? 0).toBeGreaterThan(rangeBox?.x ?? 0)
        await expect(page.getByRole('table')).toHaveAccessibleDescription(QUOTES_CAPTION)
        await page.setViewportSize({ width: 390, height: 844 })
        await page.reload()
        await expect(caption).toBeVisible()
        expect(
          await page.evaluate(
            () => document.documentElement.scrollWidth > document.documentElement.clientWidth + 2
          )
        ).toBe(false)
        if (viewport !== null) await page.setViewportSize(viewport)
      })

      await test.step('APP-PAGES-DATATABLE-152: a grid declaring rowHeight offers no Row height control', async () => {
        const viewport = page.viewportSize()
        await page.setViewportSize({ width: 1280, height: 800 })
        await startServerWithSchema(notesCardsApp, { freshDatabase: true })
        await executeQuery(NOTES_23)
        await page.goto('/notes-card')
        await expect(page.getByRole('row').filter({ hasText: 'Note 01' })).toBeVisible()
        await expect(page.getByRole('button', { name: 'Row height', exact: true })).toHaveCount(0)
        await bottomBar(page).getByRole('button', { name: 'View', exact: true }).click()
        await expect(
          page.getByRole('menu', { name: 'View', exact: true }).getByRole('menuitem')
        ).toHaveText(['Group by', 'Hide fields'])
        await page.keyboard.press('Escape')
        if (viewport !== null) await page.setViewportSize(viewport)
      })

      await test.step('APP-PAGES-DATATABLE-153: in a 380 px card the bottom bar stays one line', async () => {
        const viewport = page.viewportSize()
        await page.setViewportSize({ width: 1280, height: 800 })
        await page.goto('/notes-card-open')
        const bar = bottomBar(page)
        await expect(bar).toContainText('1–10 of 23')
        const centres = await bottomBarLineCentres(bar)
        expect(Math.max(...centres) - Math.min(...centres)).toBeLessThanOrEqual(4)
        await bar.getByRole('button', { name: /next page/i }).click()
        await expect(bar).toContainText('11–20 of 23')
        if (viewport !== null) await page.setViewportSize(viewport)
      })

      await test.step('APP-PAGES-DATATABLE-150: a column declared hidden starts unchecked under Hide fields and can be shown, a removed one never', async () => {
        await startServerWithSchema(
          quotesRegisterWithColumns([
            { field: 'reference' },
            { field: 'client' },
            { field: 'status' },
            { field: 'amount', visible: 'hidden' },
            { field: 'site_visit', visible: false },
            { field: 'signed' },
          ]),
          { freshDatabase: true }
        )
        await executeQuery(QUOTES_142)
        await createAuthenticatedAdmin(GRID_ADMIN)
        await page.goto('/quotes')
        const firstQuote = page.getByRole('row').filter({ hasText: 'Q-2026-001' })
        await expect(firstQuote).toBeVisible()
        const header = (name: string): Locator =>
          page.getByRole('columnheader', { name, exact: true })
        await expect(header('Amount')).toHaveCount(0)
        await expect(header('Site Visit')).toHaveCount(0)
        const hideMenu = await openSessionMenu(page, 'Hide fields')
        const amount = hideMenu.getByRole('menuitemcheckbox', { name: 'Amount', exact: true })
        await expect(amount).toHaveAttribute('aria-checked', 'false')
        await expect(hideMenu.getByRole('menuitemcheckbox', { name: 'Site Visit' })).toHaveCount(0)
        await amount.click()
        await page.keyboard.press('Escape')
        await expect(header('Amount')).toBeVisible()
        await expect(firstQuote).toContainText('887')
        await expect.poll(() => keptAmountShown(page)).toBe(true)
        await page.reload()
        await expect(firstQuote).toBeVisible()
        await expect(header('Amount')).toBeVisible()
        await expect(firstQuote).toContainText('887')
        await expect(header('Site Visit')).toHaveCount(0)
      })

      await test.step('APP-PAGES-DATATABLE-151: a grid whose every column starts hidden is refused, one drawing a column boots', async () => {
        const refusal = await startServerWithSchema(
          quotesRegisterWithColumns([
            { field: 'reference', visible: 'hidden' },
            { field: 'client', visible: 'hidden' },
            { field: 'amount', visible: 'hidden' },
          ]),
          { freshDatabase: true }
        ).then(
          () => 'booted',
          (error: unknown) => String(error)
        )
        expect(refusal).toMatch(/hidden/)
        expect(refusal).toMatch(/at least one/i)
        await startServerWithSchema(
          quotesRegisterWithColumns([
            { field: 'reference' },
            { field: 'client', visible: 'hidden' },
            { field: 'amount', visible: 'hidden' },
          ]),
          { freshDatabase: true }
        )
      })

      await test.step('APP-PAGES-DATATABLE-149: a system grid finds the toolbar on its system channel', async () => {
        const viewport = page.viewportSize()
        await page.setViewportSize({ width: 1440, height: 900 })
        await startServerWithSchema(teamDirectoryWithToolbarViewOptions(), { freshDatabase: true })
        await createAuthenticatedAdmin(GRID_ADMIN)
        await page.goto('/team')
        await expect(page.getByRole('row').filter({ hasText: GRID_ADMIN.email })).toBeVisible()
        const toolbar = page.getByRole('toolbar', { name: 'Team controls' })
        await expect(toolbar.getByRole('button', { name: 'View', exact: true })).toBeVisible()
        await expect(page.getByRole('button', { name: 'View', exact: true })).toHaveCount(1)
        await expect(
          bottomBar(page).getByRole('button', { name: 'Hide fields', exact: true })
        ).toHaveCount(0)
        if (viewport !== null) await page.setViewportSize(viewport)
      })

      await test.step('APP-PAGES-DATATABLE-134: an empty table says so in its own words', async () => {
        await startServerWithSchema(emptyTablesApp, { freshDatabase: true })
        await page.goto('/price-lists')
        await expect(
          page.getByText('Price Lists has no records yet', { exact: true })
        ).toBeVisible()
      })

      await test.step('APP-PAGES-DATATABLE-135: the first column stays pinned on a narrow screen', async () => {
        await startServerWithSchema(wideQuotesApp, { freshDatabase: true })
        await executeQuery(WIDE_QUOTES)
        await page.setViewportSize({ width: 1024, height: 768 })
        await page.goto('/quotes')
        const firstCell = page
          .getByRole('row')
          .filter({ hasText: 'Q-2026-031' })
          .locator('td[data-field="reference"]')
        const xBefore = (await firstCell.boundingBox())?.x ?? -1
        const scroller = await scrollGridSideways(page, 400)
        await expect.poll(async () => (await firstCell.boundingBox())?.x).toBe(xBefore)
        await expect(scroller).toHaveAttribute('data-scrolled', 'true')
      })

      await test.step('APP-PAGES-DATATABLE-136: on a phone a row opens like its Open action', async () => {
        await startServerWithSchema(rowOpenApp, { freshDatabase: true })
        await executeQuery(ROW_OPEN_SEED)
        const morelId = await quoteIdOf(executeQuery, 'Q-2026-032')
        await page.setViewportSize({ width: 390, height: 844 })
        await page.goto('/quotes')
        await expect(page.getByText('Q-2026-032', { exact: true })).toBeVisible()
        await expect(page.getByRole('columnheader', { name: 'Actions', exact: true })).toHaveCount(
          0
        )
        await page.getByText('Q-2026-032', { exact: true }).click()
        await expect(page).toHaveURL(new RegExp(`/quotes/${morelId}$`))
        await page.setViewportSize({ width: 1280, height: 800 })
        await page.goto('/quotes')
        await expect(page.getByRole('columnheader', { name: 'Actions', exact: true })).toBeVisible()
      })

      await test.step('APP-PAGES-DATATABLE-137: the scroll edge shows while columns wait on the right', async () => {
        await startServerWithSchema(wideQuotesApp, { freshDatabase: true })
        await executeQuery(WIDE_QUOTES)
        await page.setViewportSize({ width: 1024, height: 768 })
        await page.goto('/quotes')
        await expect(page.getByRole('row').filter({ hasText: 'Q-2026-031' })).toBeVisible()
        const container = tableContainer(page)
        await expect(container).toHaveAttribute('data-overflow-end', 'true')
        await expect(endEdge(page)).toBeVisible()
        expect(await pageSidewaysOverflow(page)).toBeLessThanOrEqual(0)
        await container.evaluate((el) => {
          el.scrollLeft = el.scrollWidth
        })
        await expect(container).toHaveAttribute('data-overflow-end', 'false')
        await expect(endEdge(page)).toBeHidden()
      })

      await test.step('APP-PAGES-DATATABLE-144: the first column stays in place at 1440 px, and a grid that fits pins nothing', async () => {
        await page.setViewportSize({ width: 1440, height: 900 })
        await page.goto('/quotes')
        const row = page.getByRole('row').filter({ hasText: 'Q-2026-031' })
        const firstCell = row.locator('td[data-field="reference"]')
        await expect(firstCell).toBeVisible()
        const container = tableContainer(page)
        expect(await container.evaluate((el) => el.scrollWidth > el.clientWidth)).toBe(true)
        const header = page.getByRole('columnheader', { name: 'Quote', exact: true })
        const cellBefore = await boxNow(firstCell)
        const headerBefore = await boxNow(header)
        const looseCell = row.locator('td[data-field="wood"]')
        const looseBefore = await boxNow(looseCell)
        await container.evaluate((el) => {
          el.scrollLeft = 400
        })
        await expect.poll(async () => (await boxNow(looseCell)).x).toBeLessThan(looseBefore.x - 200)
        expect(Math.abs((await boxNow(firstCell)).x - cellBefore.x)).toBeLessThanOrEqual(1)
        expect(Math.abs((await boxNow(header)).x - headerBefore.x)).toBeLessThanOrEqual(1)
        await page.goto('/quote-summary')
        await expect(page.getByRole('row').filter({ hasText: 'Q-2026-031' })).toBeVisible()
        await expect(tableContainer(page)).toHaveAttribute('data-overflow-end', 'false')
        expect(await tableContainer(page).evaluate((el) => el.scrollWidth > el.clientWidth)).toBe(
          false
        )
        await expect(tableContainer(page)).not.toHaveAttribute('data-scrolled', 'true')
      })

      await test.step('APP-PAGES-DATATABLE-143: the trailing actions column stays on the right edge at 1440 px, scrolled or not', async () => {
        await startServerWithSchema(wideQuotesWithActionsApp, { freshDatabase: true })
        await executeQuery(WIDE_QUOTES_WITH_ACTIONS)
        await page.setViewportSize({ width: 1440, height: 900 })
        await page.goto('/quotes')
        const row = page.getByRole('row').filter({ hasText: 'Q-2026-031' })
        await expect(row).toBeVisible()
        const container = tableContainer(page)
        expect(await container.evaluate((el) => el.scrollWidth > el.clientWidth)).toBe(true)
        expect(await container.evaluate((el) => el.scrollLeft)).toBe(0)
        const trigger = row.getByRole('button', { name: 'Actions for Q-2026-031', exact: true })
        const triggerBefore = await boxNow(trigger)
        const regionRight = await container.evaluate(
          (el) => el.getBoundingClientRect().left + el.clientWidth
        )
        expect(triggerBefore.x).toBeGreaterThanOrEqual(0)
        expect(triggerBefore.x + triggerBefore.width).toBeLessThanOrEqual(1440)
        expect(triggerBefore.x + triggerBefore.width).toBeLessThanOrEqual(regionRight + 1)
        expect(await pageSidewaysOverflow(page)).toBeLessThanOrEqual(0)
        const looseCell = row.locator('td[data-field="finish"]')
        const looseBefore = await boxNow(looseCell)
        await container.evaluate((el) => {
          el.scrollLeft = 300
        })
        await expect.poll(async () => (await boxNow(looseCell)).x).toBeLessThan(looseBefore.x - 200)
        expect(Math.abs((await boxNow(trigger)).x - triggerBefore.x)).toBeLessThanOrEqual(1)
        await trigger.click()
        await expect(page.getByRole('menuitem', { name: 'Open', exact: true })).toBeVisible()
        await page.keyboard.press('Escape')
      })

      await test.step('APP-PAGES-DATATABLE-138: a clipped cell names its full value on hover', async () => {
        await startServerWithSchema(quoteNotesApp, { freshDatabase: true })
        await executeQuery(QUOTE_NOTES_SEED)
        await page.setViewportSize({ width: 1024, height: 768 })
        await page.goto('/quote-notes')
        const longCell = notesCell(page, 'Q-2026-031')
        await expect(longCell).toBeVisible()
        await longCell.hover()
        await expect(longCell).toHaveAttribute('title', LONG_NOTE)
        const shortCell = notesCell(page, 'Q-2026-032')
        await shortCell.hover()
        await expect(shortCell).not.toHaveAttribute('title')
      })

      await test.step('APP-PAGES-DATATABLE-161: a chip too long for its column ends in an ellipsis and names its full value', async () => {
        await startServerWithSchema(roasterOrdersApp, { freshDatabase: true })
        await executeQuery(ROASTER_ORDERS_SEED)
        await page.setViewportSize({ width: 1280, height: 800 })
        await page.goto('/orders')
        const longCell = productsCell(page, 'ORD-2026-118')
        await expect(longCell).toBeVisible()
        const longChip = longCell.locator('span > span').first()
        const long = await expectChipReading(longChip, LONG_PRODUCT)
        expect(long.cut, 'the long chip is not cut by its column').toBe(true)
        expect(long.ellipsis, 'the cut chip does not end in an ellipsis').toBe(true)
        expect(long.names, 'the cut chip does not name its full value').toBe(true)
        await expect(longCell.locator('[data-chip-more]')).toHaveText('+2')
        const shortChip = productsCell(page, 'ORD-2026-119').locator('span > span').first()
        await expect(shortChip).toHaveText('Green Tea')
        const short = await expectChipReading(shortChip, 'Green Tea')
        expect(short.cut).toBe(false)
        expect(short.titled, 'a chip that fits carries a tooltip').toBe(false)
        // The steps after this one read the clipped notes at the 1024 px of -138.
        await page.setViewportSize({ width: 1024, height: 768 })
      })

      await test.step('APP-PAGES-DATATABLE-142: a clipped cell reached by keyboard names its full value, and the cursor keeps working', async () => {
        await startServerWithSchema(quoteNotesEditableApp, { freshDatabase: true })
        await executeQuery(QUOTE_NOTES_SEED)
        await page.goto('/quote-notes')
        const longCell = notesCell(page, 'Q-2026-031')
        const shortCell = notesCell(page, 'Q-2026-032')
        await expect(longCell).toBeVisible()
        await tabIntoGrid(page)
        await page.keyboard.press('ArrowRight')
        await page.keyboard.press('ArrowRight')
        await expect(longCell).toHaveAttribute('aria-selected', 'true')
        await expect(longCell).toHaveAttribute('title', LONG_NOTE)
        await expect(longCell.locator('[data-fill-handle]')).toBeVisible()
        await page.keyboard.press('ArrowDown')
        await expect(shortCell).toHaveAttribute('aria-selected', 'true')
        await expect(shortCell).not.toHaveAttribute('title')
      })

      await test.step('APP-PAGES-DATATABLE-157: a filling grid holding no row draws a compact empty state, with no bottom bar and no scroll edge', async () => {
        await page.setViewportSize({ width: 1280, height: 720 })
        await startServerWithSchema(refundsFillApp, { freshDatabase: true })
        await executeQuery(REFUNDS_SEED)
        const grid = page.getByTestId('grid')
        const column = page.getByTestId('column')
        await page.goto('/refunds')
        await expect(grid.locator('tbody tr[data-row-id]').first()).toBeVisible()
        const columnHeight = (await column.boundingBox())!.height
        expect((await grid.boundingBox())!.height).toBeGreaterThan(columnHeight * 0.9)
        await expect(grid.locator('[data-pagination]')).toBeVisible()
        await executeQuery('DELETE FROM refunds')
        await page.goto('/refunds')
        await expect(grid.getByText('Refunds has no records yet')).toBeVisible()
        await expect(grid.locator('tbody tr[data-row-id]')).toHaveCount(0)
        expect((await grid.boundingBox())!.height).toBeLessThan(columnHeight * 0.5)
        await expect(grid.locator('[data-pagination]')).toBeHidden()
        await expect(grid.locator('[data-scroll-edge="end"]')).toBeHidden()
      })

      await test.step('APP-PAGES-DATATABLE-158: a flowing grid under a sticky page header pins its header row below that header, never under it, and a sort control focused there stays visible', async () => {
        await page.setViewportSize({ width: 1280, height: 600 })
        await startServerWithSchema(appShellGridApp, { freshDatabase: true })
        await executeQuery(WORK_ORDERS)
        await page.goto('/plain')
        await expect(page.locator('tbody tr[data-row-id]')).toHaveCount(50)
        await page.mouse.wheel(0, 900)
        await expect.poll(() => headerRowNow(page)).toEqual({ top: 0, hitInHead: true })
        await page.goto('/orders')
        await expect(page.locator('tbody tr[data-row-id]')).toHaveCount(50)
        await page.mouse.wheel(0, 900)
        await expect
          .poll(async () => (await page.getByTestId('app-header').boundingBox())?.y)
          .toBe(0)
        await expect.poll(() => headerRowNow(page)).toEqual({ top: 64, hitInHead: true })
        const sortControl = page
          .locator('table[aria-label="Work orders"] thead')
          .locator('button, [tabindex="0"]')
          .first()
        await sortControl.focus()
        await expect(sortControl).toBeFocused()
        expect(
          await sortControl.evaluate((control) => {
            const box = control.getBoundingClientRect()
            const hit = document.elementFromPoint(
              box.left + box.width / 2,
              box.top + box.height / 2
            )
            return hit !== null && (control === hit || control.contains(hit))
          })
        ).toBe(true)
        await page.mouse.wheel(0, 4000)
        const lastRow = page.locator('tbody tr[data-row-id]').last()
        await expect
          .poll(async () => {
            const head = await page.locator('table[aria-label="Work orders"] thead').boundingBox()
            const last = await lastRow.boundingBox()
            return (head?.y ?? 0) + (head?.height ?? 0) <= (last?.y ?? 0) + (last?.height ?? 0) + 1
          })
          .toBe(true)
      })

      await test.step('APP-PAGES-DATATABLE-159: a grid declaring no rowHeight draws the short 36px row, and a reader still picks another height', async () => {
        await page.setViewportSize({ width: 1280, height: 800 })
        await page.goto('/plain')
        const rows = page.locator('tbody tr[data-row-id]')
        await expect(rows).toHaveCount(50)
        await expect(page.locator('table[aria-label="Work orders"]')).toHaveAttribute(
          'data-row-height',
          'short'
        )
        const heights = await rows.evaluateAll((trs) =>
          trs.slice(0, 5).map((tr) => Math.round(tr.getBoundingClientRect().height))
        )
        expect(heights).toEqual([36, 36, 36, 36, 36])
        await page.getByRole('button', { name: 'Row height', exact: true }).click()
        await expect(
          page.getByRole('menuitemradio', { name: 'Short', exact: true })
        ).toHaveAttribute('aria-checked', 'true')
        await page.getByRole('menuitemradio', { name: 'Medium', exact: true }).click()
        await expect
          .poll(async () => Math.round((await rows.first().boundingBox())?.height ?? 0))
          .toBe(44)
      })
    }
  )
})
