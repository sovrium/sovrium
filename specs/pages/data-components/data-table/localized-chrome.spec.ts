/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect, emptyAppTables } from '@/specs/fixtures'
import type { Browser, BrowserContextOptions, Page } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * E2E specs for the data grid's BUILT-IN words and dates following the page's
 * language.
 *
 * Source: src/domain/models/app/languages/interpreter-ui-strings.ts (`datatable.pagination.*`)
 * Source story: docs/user-stories/as-developer/pages/data-components/data-table.md
 *   → US-PAGES-DATA-COMPONENTS-DATA-TABLE-LOCALIZED-CHROME
 *
 * Everything the AUTHOR writes on a grid — column labels, the search placeholder, the empty message
 * — is in the page's language, because the author wrote it. What the grid writes ITSELF must follow
 * it too: its pager captions and the dates of its `datetime` cells. Otherwise a French page would
 * show « Previous page · Next page » under column headers in French, and "Mar 15, 2026" beside
 * French prose.
 *
 * A `datetime` cell follows `meta.lang`, which -003 pins.
 *
 * EVERY french assertion has an english CONTROL on the same grid under
 * `meta.lang: 'en-US'`: it proves the controls render at all and that the
 * fixture date is the one asserted, so a French failure is attributable to the
 * language and nothing else.
 */

const FULL_ACCESS = { read: 'all', create: 'all', update: 'all', delete: 'all' } as const

/** The same appointments grid, on a page in the given language. */
const appointmentsApp = (lang: 'fr-FR' | 'en-US') =>
  ({
    name: 'atelier-rendez-vous',
    tables: [
      {
        id: 1,
        name: 'appointments',
        permissions: FULL_ACCESS,
        fields: [
          { name: 'client', type: 'single-line-text' },
          { name: 'starts_at', type: 'datetime' },
        ],
      },
    ],
    pages: [
      {
        name: 'appointments',
        path: '/appointments',
        meta: { lang, title: 'Rendez-vous', description: 'Appointments of the workshop' },
        components: [
          {
            type: 'table',
            dataSource: { table: 'appointments' },
            pagination: { pageSize: 1 },
            columns: [
              { field: 'client', label: 'Client' },
              { field: 'starts_at', label: 'Début' },
            ],
          },
        ],
      },
    ],
  }) as const

const ONE_APPOINTMENT = [
  "INSERT INTO appointments (client, starts_at) VALUES ('Maison Verlaine', '2026-03-15 14:30:00')",
]

/** A second appointment, so a grid paging one row at a time draws its pager. */
const SECOND_APPOINTMENT = [
  "INSERT INTO appointments (client, starts_at) VALUES ('Atelier Colette', '2026-03-16 10:00:00')",
]

/**
 * The same workshop grid, but with AUTHORED column formats — the second path a grid formats a value
 * by, beside the field-type renderer (-003). `datetime`, `short-date`, `long-date`, `yes-no` and
 * `compact` all follow the page language too.
 */
const ordersApp = (lang: 'fr-FR' | 'en-US') =>
  ({
    name: 'atelier-commandes',
    tables: [
      {
        // A distinct id per fixture: the regression boots all three apps in one
        // database, and a reused id reads as a RENAME of the previous table.
        id: 2,
        name: 'orders',
        permissions: FULL_ACCESS,
        fields: [
          { name: 'client', type: 'single-line-text' },
          { name: 'placed_at', type: 'datetime' },
          { name: 'shipped_at', type: 'datetime' },
          { name: 'delivered_at', type: 'datetime' },
          { name: 'gift_wrapped', type: 'checkbox' },
          { name: 'page_views', type: 'number' },
        ],
      },
    ],
    pages: [
      {
        name: 'orders',
        path: '/orders',
        meta: { lang, title: 'Commandes', description: 'Orders of the workshop' },
        components: [
          {
            type: 'table',
            dataSource: { table: 'orders' },
            columns: [
              { field: 'client', label: 'Client' },
              { field: 'placed_at', label: 'Passée', format: 'datetime' },
              { field: 'shipped_at', label: 'Expédiée', format: 'short-date' },
              { field: 'delivered_at', label: 'Livrée', format: 'long-date' },
              { field: 'gift_wrapped', label: 'Paquet cadeau', format: 'yes-no' },
              { field: 'page_views', label: 'Vues', format: 'compact' },
            ],
          },
        ],
      },
    ],
  }) as const

// `shipped_at` is in a PAST year on purpose: a `short-date` of the current year
// drops its year (APP-PAGES-DATATABLE-LOCALE-014), and these checks are about
// the language a date is written in, not about which year it falls in.
const ONE_ORDER = [
  "INSERT INTO orders (client, placed_at, shipped_at, delivered_at, gift_wrapped, page_views) VALUES ('Maison Verlaine', '2026-03-15 14:30:00', '2025-03-16 09:00:00', '2026-03-18 11:00:00', true, 12500)",
]

/**
 * The cell of the Maison Verlaine order in the column at `index` (0 = client).
 *
 * `.first()` because a test that boots the same app a second time, in the other
 * language, keeps the first boot's database: its re-seed adds a second,
 * identical row rather than replacing the first. Either row carries the value.
 */
const orderCell = (page: Page, index: number) =>
  page.getByRole('row').filter({ hasText: 'Maison Verlaine' }).first().getByRole('cell').nth(index)

/**
 * The editorial calendar of LOCALE-014: the same grid of pieces on an American, a British and a
 * French page, each printing `publish_at` as `short-date`. One piece goes out on 22 September of
 * the CURRENT year, one went out on 5 March 2024. The current year's date reads without its year
 * ("22 Sep"); another year's keeps it.
 */
const piecesApp = {
  name: 'atelier-calendrier',
  tables: [
    {
      id: 9,
      name: 'pieces',
      permissions: FULL_ACCESS,
      fields: [
        { name: 'title', type: 'single-line-text' },
        { name: 'publish_at', type: 'date' },
      ],
    },
  ],
  pages: (
    [
      ['pieces-us', '/pieces/us', 'en-US'],
      ['pieces-gb', '/pieces/gb', 'en-GB'],
      ['pieces-fr', '/pieces/fr', 'fr-FR'],
    ] as const
  ).map(([name, path, lang]) => ({
    name,
    path,
    meta: { lang, title: 'Pieces', description: 'The editorial calendar' },
    components: [
      {
        type: 'table',
        dataSource: { table: 'pieces' },
        columns: [
          { field: 'title', label: 'Title' },
          { field: 'publish_at', label: 'Goes out', format: 'short-date' },
        ],
      },
    ],
  })),
} as const

/** The current year, read the way the page reads it: from the reader's clock. */
const THIS_YEAR = new Date().getUTCFullYear()

const TWO_PIECES = [
  `INSERT INTO pieces (title, publish_at) VALUES ('Autumn launch', '${THIS_YEAR}-09-22'), ('Spring recap', '2024-03-05')`,
]

/** The date cell of a piece's row. */
const goesOutCell = (page: Page, title: string) =>
  page.getByRole('row').filter({ hasText: title }).first().getByRole('cell').nth(1)

/** A contacts grid whose `last_seen_at` column declares `format: relative-date`. */
const contactsApp = (lang: 'fr-FR' | 'en-US') =>
  ({
    name: 'atelier-contacts',
    tables: [
      {
        id: 3,
        name: 'contacts',
        permissions: FULL_ACCESS,
        fields: [
          { name: 'client', type: 'single-line-text' },
          { name: 'last_seen_at', type: 'datetime' },
        ],
      },
    ],
    pages: [
      {
        name: 'contacts',
        path: '/contacts',
        meta: { lang, title: 'Contacts', description: 'Contacts of the workshop' },
        components: [
          {
            type: 'table',
            dataSource: { table: 'contacts' },
            columns: [
              { field: 'client', label: 'Client' },
              { field: 'last_seen_at', label: 'Dernier échange', format: 'relative-date' },
            ],
          },
        ],
      },
    ],
  }) as const

/** One contact last seen three days ago, computed now so the phrase is stable. */
const contactSeenThreeDaysAgo = (): string[] => {
  const threeDaysAgo = new Date(Date.now() - 3 * 86_400_000 - 3_600_000).toISOString()
  return [
    `INSERT INTO contacts (client, last_seen_at) VALUES ('Maison Verlaine', '${threeDaysAgo}')`,
  ]
}

/**
 * The grids of LOCALE-011..013 sit on a BRITISH page. British and US English share their month
 * names and part company on the order, so « 15 Mar 2026 » against "Mar 15, 2026" tells the page
 * language from the platform default without a translation in sight.
 */
const BRITISH_PAGE_META = {
  lang: 'en-GB',
  title: 'Campaigns',
  description: 'Campaigns of the admissions office',
} as const

/**
 * A campaigns grid with NO `columns` — every column is generated from the table, a path that must
 * read the page's language as a declared column does.
 */
const autoColumnsApp = {
  name: 'admissions-auto-columns',
  tables: [
    {
      id: 4,
      name: 'campaigns',
      permissions: FULL_ACCESS,
      fields: [
        { name: 'campaign', type: 'single-line-text' },
        { name: 'launched_at', type: 'datetime' },
      ],
    },
  ],
  pages: [
    {
      name: 'campaigns',
      path: '/campaigns',
      meta: BRITISH_PAGE_META,
      components: [{ type: 'table', dataSource: { table: 'campaigns' } }],
    },
  ],
} as const

const ONE_CAMPAIGN = [
  "INSERT INTO campaigns (campaign, launched_at) VALUES ('Open day Turin', '2026-03-15 14:30:00')",
]

/**
 * An intakes grid holding a calendar DATE and a date-valued formula, on a
 * British page. A `date` field has no time and no zone: 15 March is 15 March
 * in every city, and a reader west of Greenwich must not see the 14th.
 */
const intakesApp = {
  name: 'admissions-intakes',
  tables: [
    {
      id: 5,
      name: 'intakes',
      permissions: FULL_ACCESS,
      fields: [
        { name: 'programme', type: 'single-line-text' },
        { name: 'opens_on', type: 'date' },
        {
          name: 'closes_on',
          type: 'formula',
          formula: 'opens_on + 7',
          resultType: 'date',
        },
      ],
    },
  ],
  pages: [
    {
      name: 'intakes',
      path: '/intakes',
      meta: BRITISH_PAGE_META,
      components: [
        {
          type: 'table',
          dataSource: { table: 'intakes' },
          columns: [
            { field: 'programme', label: 'Programme' },
            { field: 'opens_on', label: 'Opens' },
            { field: 'closes_on', label: 'Closes' },
          ],
        },
      ],
    },
  ],
} as const

const ONE_INTAKE = [
  "INSERT INTO intakes (programme, opens_on) VALUES ('MSc Marketing', '2026-03-15')",
]

/** The cell of the MSc Marketing intake in the column at `index` (0 = programme). */
const intakeCell = (page: Page, index: number) =>
  page.getByRole('row').filter({ hasText: 'MSc Marketing' }).first().getByRole('cell').nth(index)

/**
 * A second browser context with the given options, pointed at the per-test
 * server. `browser.newContext()` inherits none of the default context's
 * options, the harness's runtime `baseURL` included, so it is forwarded
 * explicitly (the pattern of specs/links/on-page-click-tracking.spec.ts).
 */
const openContext = async (
  browser: Browser,
  page: Page,
  options: BrowserContextOptions
): Promise<Page> => {
  const baseURL = (page.context() as unknown as { _options?: { baseURL?: string } })._options
    ?.baseURL
  const context = await browser.newContext({
    ...options,
    ...(baseURL === undefined ? {} : { baseURL }),
  })
  return context.newPage()
}

// ============================================================================
// The time of day to the millisecond (APP-PAGES-DATATABLE-LOCALE-015)
//
// A log or an event stream lands several lines within one second, and a date format that stops at
// the minute would make those lines read alike, their order impossible to check by eye. `format:
// 'time-ms'` writes the time of day as `HH:mm:ss.SSS`, on a 24-hour clock in every language, in the
// operator timezone the other date formats use.
// ============================================================================

/** A request log, read in Paris; its `at` column is time-ms. */
const requestLogApp = {
  name: 'data-table-time-ms',
  tables: [
    {
      name: 'requests',
      fields: [
        { name: 'path', type: 'single-line-text' },
        { name: 'at', type: 'datetime' },
      ],
      permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
    },
  ],
  pages: [
    {
      id: 'log',
      name: 'log',
      path: '/log',
      meta: { lang: 'en-US', title: 'Log', description: 'Request log' },
      components: [
        {
          type: 'table',
          dataSource: { table: 'requests', sort: [{ field: 'at', direction: 'asc' }] },
          columns: [
            { field: 'path', label: 'Path' },
            { field: 'at', label: 'At', format: 'time-ms' },
          ],
        },
      ],
    },
  ],
} as const

/** Two requests 87 milliseconds apart within one second, 12:03:07 UTC. */
const REQUEST_ROWS = [
  `INSERT INTO requests (path, "at") VALUES
     ('GET /api/orders', '2026-10-09T12:03:07.425Z'),
     ('POST /api/checkout', '2026-10-09T12:03:07.512Z')`,
]

const atCell = (page: Page, path: string) =>
  page.getByRole('row').filter({ hasText: path }).locator('td[data-field="at"]')

test.describe('US-PAGES-DATA-COMPONENTS-DATA-TABLE-LOCALIZED-CHROME: Localized chrome', () => {
  test(
    'APP-PAGES-DATATABLE-LOCALE-001: should caption the grid controls in the page language on a French page',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: an appointments grid paging one row at a time over two
      // appointments, on a page whose language is French
      await startServerWithSchema(appointmentsApp('fr-FR'))
      await executeQuery([...ONE_APPOINTMENT, ...SECOND_APPOINTMENT])

      // WHEN: the reader opens it
      await page.goto('/appointments')
      await expect(page.getByRole('cell', { name: 'Maison Verlaine' })).toBeVisible()

      // THEN: the pager the grid writes itself speaks French
      await expect(page.getByRole('button', { name: 'Page suivante' })).toBeVisible()
      await expect(page.getByRole('button', { name: 'Page précédente' })).toBeVisible()

      // AND: no English caption is left beside them
      await expect(page.getByRole('button', { name: 'Next page', exact: true })).toHaveCount(0)
      await expect(page.getByRole('button', { name: 'Previous page', exact: true })).toHaveCount(0)
    }
  )

  test(
    'APP-PAGES-DATATABLE-LOCALE-002: should keep the English captions on an English page',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: the identical grid on a page in English — the control for -001
      await startServerWithSchema(appointmentsApp('en-US'))
      await executeQuery([...ONE_APPOINTMENT, ...SECOND_APPOINTMENT])

      // WHEN: the reader opens it
      await page.goto('/appointments')
      await expect(page.getByRole('cell', { name: 'Maison Verlaine' })).toBeVisible()

      // THEN: the pager renders, in English
      await expect(page.getByRole('button', { name: 'Next page' })).toBeVisible()
      await expect(page.getByRole('button', { name: 'Previous page' })).toBeVisible()
    }
  )

  test(
    'APP-PAGES-DATATABLE-LOCALE-003: should format a datetime cell in the page language on a French page',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: the French appointments grid holding one appointment on
      // 15 March 2026
      await startServerWithSchema(appointmentsApp('fr-FR'))
      await executeQuery(ONE_APPOINTMENT)

      // WHEN: the reader opens it
      await page.goto('/appointments')
      const row = page.getByRole('row').filter({ hasText: 'Maison Verlaine' })
      await expect(row).toBeVisible()

      // THEN: the date reads in French — the month named in French, the day
      // before the month — and not in US English
      await expect(row).toContainText('15 mars 2026')
      await expect(row).not.toContainText('Mar 15')
    }
  )

  test(
    'APP-PAGES-DATATABLE-LOCALE-004: should format a datetime cell in English on an English page',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: the identical grid on an English page — the control for -003,
      // proving the fixture date is the one -003 asserts
      await startServerWithSchema(appointmentsApp('en-US'))
      await executeQuery(ONE_APPOINTMENT)

      // WHEN: the reader opens it
      await page.goto('/appointments')
      const row = page.getByRole('row').filter({ hasText: 'Maison Verlaine' })

      // THEN: the date reads in US English
      await expect(row).toContainText('Mar 15, 2026')
    }
  )

  test(
    'APP-PAGES-DATATABLE-LOCALE-005: should render a datetime column format in the page language on a French page',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: an orders grid whose `placed_at` column declares `format: datetime`,
      // on a French page, holding one order placed on 15 March 2026
      await startServerWithSchema(ordersApp('fr-FR'))
      await executeQuery(ONE_ORDER)

      // WHEN: the reader opens it
      await page.goto('/orders')

      // THEN: the formatted date names its month in French, not in US English
      await expect(orderCell(page, 1)).toContainText('15 mars 2026')
      await expect(orderCell(page, 1)).not.toContainText('Mar 15')
    }
  )

  test(
    'APP-PAGES-DATATABLE-LOCALE-006: should render short-date and long-date column formats in the page language on a French page',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: the French orders grid, whose `shipped_at` column declares
      // `short-date` and `delivered_at` declares `long-date`
      await startServerWithSchema(ordersApp('fr-FR'))
      await executeQuery(ONE_ORDER)

      // WHEN: the reader opens it
      await page.goto('/orders')

      // THEN: both dates read day first with the month in French
      await expect(orderCell(page, 2)).toContainText('16 mars 2025')
      await expect(orderCell(page, 3)).toContainText('18 mars 2026')
      await expect(orderCell(page, 3)).not.toContainText('March')
    }
  )

  test(
    'APP-PAGES-DATATABLE-LOCALE-007: should answer a yes-no column format in the page language on a French page',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: the French orders grid, whose `gift_wrapped` checkbox column
      // declares `format: yes-no`, over an order that was gift-wrapped
      await startServerWithSchema(ordersApp('fr-FR'))
      await executeQuery(ONE_ORDER)

      // WHEN: the reader opens it
      await page.goto('/orders')

      // THEN: the answer is in French
      await expect(orderCell(page, 4)).toHaveText('Oui')
    }
  )

  test(
    'APP-PAGES-DATATABLE-LOCALE-008: should abbreviate a compact column format in the page language on a French page',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: the French orders grid, whose `page_views` column declares
      // `format: compact`, over an order viewed 12,500 times
      await startServerWithSchema(ordersApp('fr-FR'))
      await executeQuery(ONE_ORDER)

      // WHEN: the reader opens it
      await page.goto('/orders')

      // THEN: the figure is abbreviated the French way — a space and a
      // lower-case k — rather than the English "13K"
      await expect(orderCell(page, 5)).toHaveText(/^13\sk$/)
    }
  )

  test(
    'APP-PAGES-DATATABLE-LOCALE-009: should render every authored column format in English on an English page',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: the identical orders grid on an English page — the control for
      // -005 to -008, proving each column, fixture and format renders at all
      await startServerWithSchema(ordersApp('en-US'))
      await executeQuery(ONE_ORDER)

      // WHEN: the reader opens it
      await page.goto('/orders')

      // THEN: each formatted cell reads in US English
      await expect(orderCell(page, 1)).toContainText('Mar 15, 2026')
      await expect(orderCell(page, 2)).toContainText('Mar 16, 2025')
      await expect(orderCell(page, 3)).toContainText('March 18, 2026')
      await expect(orderCell(page, 4)).toHaveText('Yes')
      await expect(orderCell(page, 5)).toHaveText('13K')
    }
  )

  test(
    'APP-PAGES-DATATABLE-LOCALE-010: should phrase a relative-date column format in the page language on a French page',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: a contacts grid whose `last_seen_at` column declares
      // `format: relative-date`, on a French page, over a contact last seen
      // three days ago
      await startServerWithSchema(contactsApp('fr-FR'))
      await executeQuery(contactSeenThreeDaysAgo())

      // WHEN: the reader opens it
      await page.goto('/contacts')
      const row = page.getByRole('row').filter({ hasText: 'Maison Verlaine' })

      // THEN: the elapsed time is phrased in French, not "3 days ago"
      await expect(row).toContainText('il y a 3 jours')
      await expect(row).not.toContainText('days ago')

      // AND (control): the same grid on an English page phrases it in English,
      // proving the fixture and the column render at all
      await startServerWithSchema(contactsApp('en-US'))
      await executeQuery(contactSeenThreeDaysAgo())
      await page.goto('/contacts')
      await expect(
        page.getByRole('row').filter({ hasText: 'Maison Verlaine' }).first()
      ).toContainText('3 days ago')
    }
  )

  test(
    'APP-PAGES-DATATABLE-LOCALE-011: should format a datetime cell of an auto-generated column in the page language',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: a campaigns grid declaring no `columns`, so its datetime column
      // is generated from the table, on a British page, over one campaign
      // launched on 15 March 2026
      await startServerWithSchema(autoColumnsApp)
      await executeQuery(ONE_CAMPAIGN)

      // WHEN: the reader opens it
      await page.goto('/campaigns')
      const row = page.getByRole('row').filter({ hasText: 'Open day Turin' })
      await expect(row).toBeVisible()

      // THEN: the generated column reads the date the British way — day before month — like a
      // declared column on the same page, and not in US English
      await expect(row).toContainText('15 Mar 2026')
      await expect(row).not.toContainText('Mar 15')
    }
  )

  test(
    'APP-PAGES-DATATABLE-LOCALE-012: should render a date field cell as a localized calendar date that keeps its day west of Greenwich',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery, browser }) => {
      // GIVEN: an intakes grid whose `opens_on` is a `date` field — no time, no
      // zone — on a British page, over an intake opening on 15 March 2026
      await startServerWithSchema(intakesApp)
      await executeQuery(ONE_INTAKE)

      // WHEN: a reader whose computer is set to Los Angeles opens it. The API
      // hands a date over as an instant at UTC midnight, and every local-zone
      // getter west of Greenwich turns that into the evening before.
      const reader = await openContext(browser, page, { timezoneId: 'America/Los_Angeles' })
      try {
        await reader.goto('/intakes')
        await expect(reader.getByRole('row').filter({ hasText: 'MSc Marketing' })).toBeVisible()

        // THEN: the cell reads the calendar date in the page language, on its own day — not the raw
        // instant `2026-03-15T00:00:00.000Z`, and not the 14th
        await expect(intakeCell(reader, 1)).toHaveText('15 Mar 2026')
      } finally {
        await reader.context().close()
      }
    }
  )

  test(
    'APP-PAGES-DATATABLE-LOCALE-013: should format a date-valued formula cell in the page language rather than the browser language',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery, browser }) => {
      // GIVEN: the intakes grid, whose `closes_on` formula yields a date a week
      // after `opens_on` — 22 March 2026 — on a British page
      await startServerWithSchema(intakesApp)
      await executeQuery(ONE_INTAKE)

      // WHEN: a reader whose browser speaks French opens it
      const reader = await openContext(browser, page, { locale: 'fr-FR' })
      try {
        await reader.goto('/intakes')
        await expect(reader.getByRole('row').filter({ hasText: 'MSc Marketing' })).toBeVisible()

        // THEN: the formula's date follows the PAGE — English, day first — and not the reader's
        // browser, which would name the month « mars », nor the raw instant
        // `2026-03-22T00:00:00.000Z`. The value arrives over JSON as a STRING, so the renderer must
        // read it as a date before it formats it.
        await expect(intakeCell(reader, 2)).toContainText('22 Mar 2026')
        await expect(intakeCell(reader, 2)).not.toContainText('mars')
      } finally {
        await reader.context().close()
      }
    }
  )

  test(
    'APP-PAGES-DATATABLE-LOCALE-014: a short-date of the current year is written as day and month only, in the page language order, and a date of another year keeps its year',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: the editorial calendar on an American, a British and a French
      // page, with a piece going out on 22 September of this year and one that
      // went out on 5 March 2024
      await startServerWithSchema(piecesApp)
      await executeQuery(TWO_PIECES)

      // WHEN: an American reader opens it
      await page.goto('/pieces/us')

      // THEN: this year's date is month and day, no year; 2024's keeps its year
      await expect(goesOutCell(page, 'Autumn launch')).toHaveText('Sep 22')
      await expect(goesOutCell(page, 'Spring recap')).toHaveText('Mar 5, 2024')

      // WHEN: a French reader opens it
      await page.goto('/pieces/fr')

      // THEN: day first, the month in French, and the year only on 2024's piece
      await expect(goesOutCell(page, 'Autumn launch')).toHaveText('22 sept.')
      await expect(goesOutCell(page, 'Spring recap')).toHaveText('5 mars 2024')

      // WHEN: a British reader opens it
      await page.goto('/pieces/gb')

      // THEN: day first in English — the month's short name is taken from the
      // same browser's `Intl` ("Sep" or "Sept" depending on its CLDR), so only
      // the order and the missing year are pinned here
      const britishThisYear = await page.evaluate(() =>
        new Intl.DateTimeFormat('en-GB', {
          day: 'numeric',
          month: 'short',
          timeZone: 'UTC',
        }).format(new Date(Date.UTC(new Date().getUTCFullYear(), 8, 22)))
      )
      expect(britishThisYear).toMatch(/^22 Sep/)
      await expect(goesOutCell(page, 'Autumn launch')).toHaveText(britishThisYear)
      await expect(goesOutCell(page, 'Spring recap')).toHaveText('5 Mar 2024')
    }
  )

  test(
    'APP-PAGES-DATATABLE-LOCALE-015: a time-ms column writes the time of day to the millisecond in the operator timezone',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: an operator in Paris (UTC+2 in October) and two requests 87 ms
      // apart within the same second
      await startServerWithSchema(requestLogApp, { env: { SOVRIUM_TIMEZONE: 'Europe/Paris' } })
      await executeQuery(REQUEST_ROWS)

      // WHEN: the log renders
      await page.goto('/log')
      await expect(page.getByRole('table')).toBeVisible()

      // THEN: each line carries its wall-clock time in Paris, to the millisecond,
      // so the two requests of one second read apart
      await expect(atCell(page, 'GET /api/orders')).toHaveText('14:03:07.425')
      await expect(atCell(page, 'POST /api/checkout')).toHaveText('14:03:07.512')
    }
  )

  test(
    'APP-PAGES-DATATABLE-LOCALE-REGRESSION: a French reader sees the grid chrome and its dates in French, an English reader in English',
    { tag: ['@regression', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery, browser }) => {
      await test.step('APP-PAGES-DATATABLE-LOCALE-001: should caption the grid controls in the page language on a French page', async () => {
        await startServerWithSchema(appointmentsApp('fr-FR'))
        await executeQuery([...ONE_APPOINTMENT, ...SECOND_APPOINTMENT])
        await page.goto('/appointments')
        await expect(page.getByRole('button', { name: 'Page suivante' })).toBeVisible()
        await expect(page.getByRole('button', { name: 'Page précédente' })).toBeVisible()
      })

      await test.step('APP-PAGES-DATATABLE-LOCALE-003: should format a datetime cell in the page language on a French page', async () => {
        const row = page.getByRole('row').filter({ hasText: 'Maison Verlaine' })
        await expect(row).toContainText('15 mars 2026')
      })

      await test.step('APP-PAGES-DATATABLE-LOCALE-002: should keep the English captions on an English page', async () => {
        await startServerWithSchema(appointmentsApp('en-US'))
        await executeQuery([...ONE_APPOINTMENT, ...SECOND_APPOINTMENT])
        await page.goto('/appointments')
        await expect(page.getByRole('button', { name: 'Next page' })).toBeVisible()
      })

      await test.step('APP-PAGES-DATATABLE-LOCALE-004: should format a datetime cell in English on an English page', async () => {
        const row = page.getByRole('row').filter({ hasText: 'Maison Verlaine' }).first()
        await expect(row).toContainText('Mar 15, 2026')
      })

      await test.step('APP-PAGES-DATATABLE-LOCALE-005: should render a datetime column format in the page language on a French page', async () => {
        await emptyAppTables(executeQuery)
        await startServerWithSchema(ordersApp('fr-FR'))
        await executeQuery(ONE_ORDER)
        await page.goto('/orders')
        await expect(orderCell(page, 1)).toContainText('15 mars 2026')
      })

      await test.step('APP-PAGES-DATATABLE-LOCALE-006: should render short-date and long-date column formats in the page language on a French page', async () => {
        await expect(orderCell(page, 2)).toContainText('16 mars 2025')
        await expect(orderCell(page, 3)).toContainText('18 mars 2026')
      })

      await test.step('APP-PAGES-DATATABLE-LOCALE-007: should answer a yes-no column format in the page language on a French page', async () => {
        await expect(orderCell(page, 4)).toHaveText('Oui')
      })

      await test.step('APP-PAGES-DATATABLE-LOCALE-008: should abbreviate a compact column format in the page language on a French page', async () => {
        await expect(orderCell(page, 5)).toHaveText(/^13\sk$/)
      })

      await test.step('APP-PAGES-DATATABLE-LOCALE-009: should render every authored column format in English on an English page', async () => {
        await startServerWithSchema(ordersApp('en-US'))
        await executeQuery(ONE_ORDER)
        await page.goto('/orders')
        await expect(orderCell(page, 4)).toHaveText('Yes')
      })

      await test.step('APP-PAGES-DATATABLE-LOCALE-010: should phrase a relative-date column format in the page language on a French page', async () => {
        await emptyAppTables(executeQuery)
        await startServerWithSchema(contactsApp('fr-FR'))
        await executeQuery(contactSeenThreeDaysAgo())
        await page.goto('/contacts')
        await expect(page.getByRole('row').filter({ hasText: 'Maison Verlaine' })).toContainText(
          'il y a 3 jours'
        )
      })

      await test.step('APP-PAGES-DATATABLE-LOCALE-011: should format a datetime cell of an auto-generated column in the page language', async () => {
        await emptyAppTables(executeQuery)
        await startServerWithSchema(autoColumnsApp)
        await executeQuery(ONE_CAMPAIGN)
        await page.goto('/campaigns')
        const row = page.getByRole('row').filter({ hasText: 'Open day Turin' })
        await expect(row).toContainText('15 Mar 2026')
        await expect(row).not.toContainText('Mar 15')
      })

      await test.step('APP-PAGES-DATATABLE-LOCALE-012: should render a date field cell as a localized calendar date that keeps its day west of Greenwich', async () => {
        await emptyAppTables(executeQuery)
        await startServerWithSchema(intakesApp)
        await executeQuery(ONE_INTAKE)
        const reader = await openContext(browser, page, { timezoneId: 'America/Los_Angeles' })
        try {
          await reader.goto('/intakes')
          await expect(intakeCell(reader, 1)).toHaveText('15 Mar 2026')
        } finally {
          await reader.context().close()
        }
      })

      await test.step('APP-PAGES-DATATABLE-LOCALE-013: should format a date-valued formula cell in the page language rather than the browser language', async () => {
        const reader = await openContext(browser, page, { locale: 'fr-FR' })
        try {
          await reader.goto('/intakes')
          await expect(intakeCell(reader, 2)).toContainText('22 Mar 2026')
          await expect(intakeCell(reader, 2)).not.toContainText('mars')
        } finally {
          await reader.context().close()
        }
      })

      {
        await test.step('APP-PAGES-DATATABLE-LOCALE-REGRESSION-2: a reader sees the dates of this year as day and month in their own language', async () => {
          await startServerWithSchema(piecesApp, { freshDatabase: true })
          await executeQuery(TWO_PIECES)
        })

        await test.step('APP-PAGES-DATATABLE-LOCALE-014: this year without its year, another year with it', async () => {
          await page.goto('/pieces/us')
          await expect(goesOutCell(page, 'Autumn launch')).toHaveText('Sep 22')
          await page.goto('/pieces/fr')
          await expect(goesOutCell(page, 'Autumn launch')).toHaveText('22 sept.')
          await expect(goesOutCell(page, 'Spring recap')).toHaveText('5 mars 2024')
        })
      }

      await test.step('APP-PAGES-DATATABLE-LOCALE-REGRESSION-3 + APP-PAGES-DATATABLE-LOCALE-015: time-ms writes HH:mm:ss.SSS in the operator timezone', async () => {
        await startServerWithSchema(requestLogApp, {
          env: { SOVRIUM_TIMEZONE: 'Europe/Paris' },
          freshDatabase: true,
        })
        await executeQuery(REQUEST_ROWS)
        await page.goto('/log')
        await expect(page.getByRole('table')).toBeVisible()
        await expect(atCell(page, 'POST /api/checkout')).toHaveText('14:03:07.512')
      })
    }
  )
})
