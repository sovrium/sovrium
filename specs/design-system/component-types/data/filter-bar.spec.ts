/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect, freshOnFirstBoot } from '@/specs/fixtures'
import { waitForIslandReady } from '@/specs/fixtures/island'
import { expectTokenBound } from '@/specs/fixtures/token-contract'
import {
  commitFilterRow,
  fillFilterRow,
  filterRow,
  openFilterRows,
  pickFilterField,
} from '@/specs/helpers/filter-bar-rows'
import type { ServerFixtures } from '@/specs/fixtures'
import type { APIRequestContext, Browser, BrowserContext, Page } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * E2E specs for the `filter-bar` component type
 *
 * User Story: US-DESIGN-SYSTEM-COMPONENT-TYPES-DATA-FILTER-BAR
 *
 * Source: src/domain/models/app/pages/components/component-types/data/filter-bar.ts
 *         src/domain/models/app/pages/components/data-source.ts (`bindTo` + `sharedFilter`)
 *
 * ─── THESE ASSERT NARROWED DATA, NOT A PUBLISHED ATTRIBUTE ──────────────────
 *
 * A filter bar's whole claim is that a control on the page narrows components
 * that are not inside it. Asserting the published attribute would prove the bar
 * talks; only asserting the SUBSCRIBER's rows proves anything listens. So every
 * criterion below that concerns the filter reads the grid, and `-007` reads a
 * second subscriber over the same channel — the claim that separates this type
 * from the grid's own filter overlay, which narrows one grid and nothing else.
 *
 * ─── THE SEEDED SET IS CHOSEN SO EVERY NARROWING IS DISTINGUISHABLE ─────────
 *
 * Four invoices: two paid and two due, with amounts arranged so `status is
 * paid`, `amount > 3000` and the OR of the two each select a DIFFERENT pair.
 * A set where two filters happened to agree would let a bar that applied the
 * wrong one pass.
 */

/**
 * Two paid / two due, and the amount split crosses the status split.
 *
 * - `status eq paid` → Ada, Grace
 * - `amount gt 3000` → Ada, Alan
 * - either → Ada, Grace, Alan (three of four)
 *
 * So each of the three selections has its own row count AND its own membership.
 */
const INVOICE_ROWS = [
  `INSERT INTO invoices (client, status, amount) VALUES ('Ada Lovelace', 'paid', 4120)`,
  `INSERT INTO invoices (client, status, amount) VALUES ('Grace Hopper', 'paid', 890)`,
  `INSERT INTO invoices (client, status, amount) VALUES ('Alan Turing', 'due', 3400)`,
  `INSERT INTO invoices (client, status, amount) VALUES ('Katherine Johnson', 'due', 210)`,
]

const INVOICES_TABLE = {
  name: 'invoices',
  fields: [
    { name: 'client', type: 'single-line-text' },
    { name: 'status', type: 'single-line-text' },
    { name: 'amount', type: 'number' },
  ],
  permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' } as const,
}

/**
 * A SECOND table carrying the same `status` column, for the many-subscribers
 * criterion.
 *
 * Two tables rather than two views of one, because that is the case the schema
 * says `fields` is declared rather than derived FOR: a channel may drive
 * subscribers over different tables, and a field list derived from one of them
 * could not serve the other.
 */
const QUOTES_TABLE = {
  name: 'quotes',
  fields: [
    { name: 'client', type: 'single-line-text' },
    { name: 'status', type: 'single-line-text' },
  ],
  permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' } as const,
}

const QUOTE_ROWS = [
  `INSERT INTO quotes (client, status) VALUES ('Ada Lovelace', 'paid')`,
  `INSERT INTO quotes (client, status) VALUES ('Alan Turing', 'due')`,
]

/** The fields the bar offers, and the kinds that decide its operator menus. */
const BAR_FIELDS = [
  {
    name: 'status',
    label: 'Status',
    kind: 'select',
    options: [
      { value: 'paid', label: 'Paid' },
      { value: 'due', label: 'Due' },
    ],
  },
  { name: 'amount', label: 'Amount', kind: 'number' },
  { name: 'client', label: 'Client', kind: 'text' },
]

const buildApp = (bar: Record<string, unknown>, extra: readonly unknown[] = []) => ({
  name: 'kit-filter-bar-app',
  tables: [INVOICES_TABLE, QUOTES_TABLE],
  pages: [
    {
      id: 'invoices',
      name: 'invoices',
      path: '/invoices',
      meta: { lang: 'en-US', title: 'Invoices', description: 'The filter-bar component type' },
      components: [
        { ...bar, props: { ...(bar['props'] as object), 'data-testid': 'bar' } },
        {
          type: 'table',
          dataSource: { table: 'invoices', bindTo: 'invoices-filter', sharedFilter: {} },
          columns: [
            { field: 'client', label: 'Client' },
            { field: 'status', label: 'Status' },
            { field: 'amount', label: 'Amount' },
          ],
          props: { 'data-testid': 'grid' },
        },
        ...extra,
      ],
    },
  ],
})

/** The bar every test starts from: one channel, three offerable fields. */
const BAR = {
  type: 'filter-bar',
  publishes: { bindTo: 'invoices-filter' },
  fields: BAR_FIELDS,
}

/**
 * Client names visible in a grid, in DOM order.
 *
 * Two rows in a grid are not records and must not be counted: the header,
 * which carries `th` and no `td`, and the trailing add-row, which carries
 * `data-add-row`. Both are excluded by what they ARE rather than by the words
 * they happen to hold: a label text would start matching the add-row's own copy.
 */
const recordNamesIn = (page: Page, grid: string) =>
  page
    .getByTestId(grid)
    .getByRole('row')
    .evaluateAll((rows) =>
      rows
        .filter((row) => !row.hasAttribute('data-add-row') && row.querySelector('td') !== null)
        .map((row) => row.querySelector('td')?.textContent?.trim() ?? '')
    )

const clientsIn = (page: Page) => recordNamesIn(page, 'grid')

/** The client names a `list` shows, one per item, in DOM order (`-034`, `-035`). */
const listClients = async (page: Page, list: string): Promise<readonly string[]> =>
  (await page.getByTestId(list).getByRole('listitem').allInnerTexts()).map((text) => text.trim())

/** The UTC calendar day `offset` days from now: the day the server reads `$today` as. */
const utcDay = (offset: number): string =>
  new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10)

/** `/invoices` with the channel bag `params` in its address, as the bar would write it. */
const invoicesAt = (params: Readonly<Record<string, string>>): string =>
  `/invoices?${new URLSearchParams(
    Object.entries(params).map(([key, value]) => [`invoices-filter.${key}`, value])
  ).toString()}`

/**
 * The page as the server sent it, read with scripts off: the list as the
 * server drew it, which no channel refresh can have redrawn since.
 */
const servedCatalogue = async (
  browser: Browser,
  origin: string,
  path: string
): Promise<{
  readonly status: number | undefined
  readonly clients: readonly string[]
  readonly html: string
}> => {
  const context = await browser.newContext({ javaScriptEnabled: false })
  try {
    const served = await context.newPage()
    const response = await served.goto(`${origin}${path}`)
    return {
      status: response?.status(),
      clients: await listClients(served, 'catalogue'),
      html: await served.content(),
    }
  } finally {
    await context.close()
  }
}

/**
 * Ada due in 10 days, Grace 10 days ago, Alan in 20, Katherine 20 ago. The
 * margins are whole days wide, so a run that straddles midnight UTC reads
 * the same sets: from today keeps Ada and Alan, from 15 days ago adds Grace,
 * and the paid ones from today are Ada alone.
 */
const dueInvoiceRows = (): readonly string[] => [
  `INSERT INTO invoices (client, status, amount, due_on) VALUES ('Ada Lovelace', 'paid', 4120, '${utcDay(10)}')`,
  `INSERT INTO invoices (client, status, amount, due_on) VALUES ('Grace Hopper', 'paid', 890, '${utcDay(-10)}')`,
  `INSERT INTO invoices (client, status, amount, due_on) VALUES ('Alan Turing', 'due', 3400, '${utcDay(20)}')`,
  `INSERT INTO invoices (client, status, amount, due_on) VALUES ('Katherine Johnson', 'due', 210, '${utcDay(-20)}')`,
]

/** The fixtures the shared criterion body below reads. */
type Fixtures = { readonly page: Page } & Pick<
  ServerFixtures,
  'startServerWithSchema' | 'executeQuery'
>

/**
 * APP-DESIGN-SYSTEM-COMPONENT-FILTER-BAR-009, as one callable body: the @spec test below and the
 * regression both run it, so the two cannot drift apart.
 *
 * The `expect` PREFIX is load-bearing, not a naming preference. A factored criterion leaves no
 * literal `expect(` in the test body that calls it, and `check-progress`'s zero-assertion rule
 * reads the body statically — so a helper named otherwise would read as a test that asserts
 * nothing. The prefix is the same transitive-assertion convention the
 * `expect401Unauthorized`-style fixture helpers rely on.
 */
const expectOpeningConditionsServedInHtml = async ({
  page,
  startServerWithSchema,
  executeQuery,
}: Fixtures) => {
  // GIVEN: A bar opening on one condition, over a channel a grid subscribes
  // to
  await startServerWithSchema(
    buildApp({ ...BAR, conditions: [{ field: 'status', operator: 'eq', value: 'paid' }] })
  )
  await executeQuery(INVOICE_ROWS)

  // WHEN: The page is fetched as a document, with nothing hydrated — the
  // state every reader passes through, and the one where the bar's own
  // header says the second channel has to already be there
  const html = await (await page.request.get('/invoices')).text()

  // THEN: The publisher element is in the served markup, carrying the
  // channel and the opening expression.
  //
  // This is asserted on the RAW DOCUMENT and not through the rendered page
  // on purpose. Once both islands have mounted, a subscriber that missed
  // the event and a subscriber that never needed it are indistinguishable —
  // every assertion about the grid's contents passes either way. The bar's chunk is a few KB and
  // the grid's is several hundred, so the event is published before the grid's listener exists
  // essentially always; the DOM element is what a late subscriber reads at mount instead, so it has
  // to be in the document.
  expect(html).toContain('data-publishes-bind-to="invoices-filter"')
  expect(html).toContain('data-publishes-param="filter"')

  // And the expression it carries is the opening condition, not an empty
  // one — an element published blank narrows nothing and is the same
  // failure wearing the right attributes
  expect(html).toMatch(/data-publishes-param="filter"[^>]*value="[^"]*paid/)
}

/**
 * APP-DESIGN-SYSTEM-COMPONENT-FILTER-BAR-010, as one callable body shared by the @spec test and
 * the regression. `expect`-prefixed for the reason the helper above states.
 *
 * Every rendered component carries `data-component-type="<its type>"` — the renderer stamps it on
 * the element props of every node, and the island hosts of `kanban`, `calendar`, `chart` and the
 * other data types forward it onto the element they write. The bar's host does the same, so a
 * structure report finds the bar by its type.
 */
const expectFilterBarHostStamped = async ({
  page,
  startServerWithSchema,
  executeQuery,
}: Fixtures) => {
  // GIVEN: A bar over the invoices channel and the grid that subscribes to it
  await startServerWithSchema(buildApp(BAR))
  await executeQuery(INVOICE_ROWS)

  // WHEN: The page is served, and then hydrated
  const html = await (await page.request.get('/invoices')).text()
  await page.goto('/invoices')
  await waitForIslandReady(page, '[data-island="filter-bar"]')

  // THEN: The served host already names its type, before any script runs —
  // the served document is what a crawler, a no-JS reader and the structure
  // report all read
  expect(html).toMatch(/<div[^>]*data-island="filter-bar"[^>]*>/)
  expect(html).toMatch(
    /<div(?=[^>]*data-island="filter-bar")(?=[^>]*data-component-type="filter-bar")[^>]*>/
  )

  // AND: The mounted page holds exactly one element of that type, and it is
  // the bar's own host rather than a wrapper around it
  await expect(page.locator('[data-component-type="filter-bar"]')).toHaveCount(1)
  await expect(page.locator('[data-island="filter-bar"]')).toHaveAttribute(
    'data-component-type',
    'filter-bar'
  )
}

test.describe('US-DESIGN-SYSTEM-COMPONENT-TYPES-DATA-FILTER-BAR: filter-bar', () => {
  test(
    'APP-DESIGN-SYSTEM-COMPONENT-FILTER-BAR-001: should draw each initial condition as a chip naming its field, operator and value',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: A bar opening on one condition
      await startServerWithSchema(
        buildApp({ ...BAR, conditions: [{ field: 'status', operator: 'eq', value: 'paid' }] })
      )
      await executeQuery(INVOICE_ROWS)

      // WHEN: The page is opened and the bar has mounted
      await page.goto('/invoices')
      await waitForIslandReady(page, '[data-island="filter-bar"]')
      const chip = page.getByTestId('bar').locator('[data-filter-chip]')

      // THEN: One chip, reading in the words the author declared — the LABEL
      // rather than the column name, because a reader filters on "Status", and
      // the option's label rather than its stored value
      await expect(chip).toHaveCount(1)
      await expect(chip).toContainText('Status')
      await expect(chip).toContainText('Paid')

      // AND: It is removable. A condition a reader can see and cannot lift is
      // the dead end `allowAdd: false` still refuses to create
      await expect(chip.getByRole('button', { name: /remove|clear/i })).toHaveCount(1)
    }
  )

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-FILTER-BAR-002: should narrow a bound grid on first render',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: A bar opening on `status is paid`, and a grid bound to its channel
      await startServerWithSchema(
        buildApp({ ...BAR, conditions: [{ field: 'status', operator: 'eq', value: 'paid' }] })
      )
      await executeQuery(INVOICE_ROWS)

      // WHEN: The page is opened
      await page.goto('/invoices')
      await expect(page.getByTestId('grid').getByRole('table')).toBeVisible()
      await waitForIslandReady(page, '[data-island="filter-bar"]')

      // THEN: The grid shows the two paid invoices and not the two due ones.
      // Asserting membership rather than a count is what stops a grid that
      // narrowed on the WRONG condition from passing
      await expect.poll(() => clientsIn(page)).toEqual(['Ada Lovelace', 'Grace Hopper'])
    }
  )

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-FILTER-BAR-003: should widen the grid again when a condition is removed',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: The narrowed page of the previous criterion
      await startServerWithSchema(
        buildApp({ ...BAR, conditions: [{ field: 'status', operator: 'eq', value: 'paid' }] })
      )
      await executeQuery(INVOICE_ROWS)
      await page.goto('/invoices')
      await waitForIslandReady(page, '[data-island="filter-bar"]')
      await expect.poll(() => clientsIn(page)).toHaveLength(2)

      // WHEN: The reader lifts the condition
      await page
        .getByTestId('bar')
        .locator('[data-filter-chip]')
        .getByRole('button', { name: /remove|clear/i })
        .click()

      // THEN: All four rows come back, and no chip is left behind. A bar that
      // removed the chip without republishing would leave the grid narrowed by
      // a filter nothing on the page shows
      await expect.poll(() => clientsIn(page)).toHaveLength(4)
      await expect(page.getByTestId('bar').locator('[data-filter-chip]')).toHaveCount(0)
    }
  )

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-FILTER-BAR-004: should offer only the declared fields, and the operators of each field’s kind',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: A bar offering three of the table's columns
      await startServerWithSchema(buildApp(BAR))
      await executeQuery(INVOICE_ROWS)

      // WHEN: The reader opens the add-condition menu
      await page.goto('/invoices')
      await waitForIslandReady(page, '[data-island="filter-bar"]')
      const bar = page.getByTestId('bar')
      await openFilterRows(bar)

      // THEN: The menu lists exactly the declared fields. The table also has an
      // `id` column and the engine's own system columns — a menu built from the
      // TABLE rather than from `fields` would show them
      const offered = await bar
        .locator('[data-filter-field-option]')
        .evaluateAll((els) => els.map((el) => el.getAttribute('data-filter-field-option')))
      expect(offered).toEqual(['status', 'amount', 'client'])

      // WHEN: A `select` field is chosen
      await bar.locator('[data-filter-field-select]').last().selectOption('status')

      // THEN: Its operators are the selection subset — no comparison, because
      // "greater than" over an enum is a question with no answer
      const selectOps = await bar
        .locator('[data-filter-operator-option]')
        .evaluateAll((els) => els.map((el) => el.getAttribute('data-filter-operator-option')))
      expect(selectOps).toEqual(['eq', 'neq', 'in'])

      // WHEN: A `number` field is chosen instead
      await bar.locator('[data-filter-field-select]').last().selectOption('amount')

      // THEN: The comparisons appear and `contains` does not — a substring test
      // over a number is the operator a single shared list would wrongly offer
      const numberOps = await bar
        .locator('[data-filter-operator-option]')
        .evaluateAll((els) => els.map((el) => el.getAttribute('data-filter-operator-option')))
      expect(numberOps).toContain('gt')
      expect(numberOps).not.toContain('contains')
    }
  )

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-FILTER-BAR-005: should narrow further when the reader adds a second condition',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: A bar already narrowing to the paid invoices
      await startServerWithSchema(
        buildApp({ ...BAR, conditions: [{ field: 'status', operator: 'eq', value: 'paid' }] })
      )
      await executeQuery(INVOICE_ROWS)
      await page.goto('/invoices')
      await waitForIslandReady(page, '[data-island="filter-bar"]')
      await expect.poll(() => clientsIn(page)).toHaveLength(2)

      // WHEN: The reader adds `amount > 3000`
      const bar = page.getByTestId('bar')
      await pickFilterField(bar, 'amount')
      await bar.locator('[data-filter-operator-select]').last().selectOption('gt')
      await bar.locator('[data-filter-value-input]').last().fill('3000')
      await commitFilterRow(bar)

      // THEN: Both conditions bite — Ada is paid AND over 3000; Grace is paid and
      // under it; Alan is over it and not paid. Only a real conjunction leaves
      // exactly Ada
      await expect(bar.locator('[data-filter-chip]')).toHaveCount(2)
      await expect.poll(() => clientsIn(page)).toEqual(['Ada Lovelace'])
    }
  )

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-FILTER-BAR-006: should publish an `or` combinator as a union, not an intersection',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: The same two conditions, combined with OR
      await startServerWithSchema(
        buildApp({
          ...BAR,
          combinator: 'or',
          conditions: [
            { field: 'status', operator: 'eq', value: 'paid' },
            { field: 'amount', operator: 'gt', value: '3000' },
          ],
        })
      )
      await executeQuery(INVOICE_ROWS)

      // WHEN: The page is opened
      await page.goto('/invoices')
      await expect(page.getByTestId('grid').getByRole('table')).toBeVisible()
      await waitForIslandReady(page, '[data-island="filter-bar"]')

      // THEN: Three of the four — everyone paid, plus Alan for his amount. The
      // intersection would be Ada alone, so the two combinators are
      // distinguishable on this data, which is why it was seeded this way
      await expect
        .poll(() => clientsIn(page).then((names) => [...names].sort()))
        .toEqual(['Ada Lovelace', 'Alan Turing', 'Grace Hopper'])
    }
  )

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-FILTER-BAR-007: should drive every subscriber on its channel, over different tables',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: Two grids over two DIFFERENT tables, both bound to the bar's
      // channel and both carrying a `status` column
      await startServerWithSchema(
        buildApp({ ...BAR, conditions: [{ field: 'status', operator: 'eq', value: 'paid' }] }, [
          {
            type: 'table',
            dataSource: { table: 'quotes', bindTo: 'invoices-filter', sharedFilter: {} },
            columns: [
              { field: 'client', label: 'Client' },
              { field: 'status', label: 'Status' },
            ],
            props: { 'data-testid': 'quotes' },
          },
        ])
      )
      await executeQuery([...INVOICE_ROWS, ...QUOTE_ROWS])

      // WHEN: The page is opened
      await page.goto('/invoices')
      await expect(page.getByTestId('grid').getByRole('table')).toBeVisible()
      await expect(page.getByTestId('quotes').getByRole('table')).toBeVisible()
      await waitForIslandReady(page, '[data-island="filter-bar"]')

      // THEN: The first grid narrows to the two paid invoices …
      await expect.poll(() => clientsIn(page)).toEqual(['Ada Lovelace', 'Grace Hopper'])

      // … and so does the SECOND, over its own table. One bar, two consumers
      // that share nothing but the channel — the claim that separates this type
      // from the grid's own filter overlay, and the reason `fields` is declared
      // rather than derived from a table the bar is not bound to
      await expect.poll(() => recordNamesIn(page, 'quotes')).toEqual(['Ada Lovelace'])
    }
  )

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-FILTER-BAR-008: should refuse at boot a condition over a field the bar does not offer',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: A bar whose opening condition names a field absent from its own
      // `fields`

      // WHEN: The app is asked to boot on it
      const boot = startServerWithSchema(
        buildApp({
          ...BAR,
          fields: [{ name: 'status', label: 'Status', kind: 'select' }],
          conditions: [{ field: 'amount', operator: 'gt', value: '3000' }],
        })
      )

      // THEN: The app refuses to boot, naming the offending field AND what was
      // available. Rendering it instead would publish a filter to every
      // subscriber that the reader can see and cannot reach — the failure the
      // membership rule exists to prevent
      await expect(boot).rejects.toThrow(/amount/)
      await expect(boot).rejects.toThrow(/status/)
    }
  )

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-FILTER-BAR-009: should publish its opening conditions in the served HTML, before any script runs',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: A bar opening on one condition, over a channel a grid subscribes to
      // WHEN: The page is fetched as a raw document, nothing hydrated
      // THEN: The served markup already carries the publisher element and its opening expression
      //
      // The body lives in the helper above so the regression runs the same steps; the three lines
      // here are the summary the file's reader scans.
      await expectOpeningConditionsServedInHtml({ page, startServerWithSchema, executeQuery })
    }
  )

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-FILTER-BAR-010: should name its type on its own host, like every other rendered component',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: A bar over the invoices channel and the grid that subscribes to it
      // WHEN: The page is served, then hydrated
      // THEN: The bar's host carries `data-component-type="filter-bar"` in the served HTML and after mount
      await expectFilterBarHostStamped({ page, startServerWithSchema, executeQuery })
    }
  )

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-FILTER-BAR-REGRESSION: one bar filters a page of components',
    { tag: ['@regression', '@domain:design-system'] },
    async ({
      page,
      browser,
      request,
      startServerWithSchema,
      executeQuery,
      signUp,
      signIn,
      signOut,
      createAuthenticatedMember,
      createAuthenticatedViewer,
    }) => {
      test.setTimeout(180_000)

      await test.step('Setup: a bar and two grids over two tables on one channel', async () => {
        await startServerWithSchema(
          buildApp({ ...BAR, conditions: [{ field: 'status', operator: 'eq', value: 'paid' }] }, [
            {
              type: 'table',
              dataSource: { table: 'quotes', bindTo: 'invoices-filter', sharedFilter: {} },
              columns: [{ field: 'client', label: 'Client' }],
              props: { 'data-testid': 'quotes' },
            },
          ])
        )
        await executeQuery([...INVOICE_ROWS, ...QUOTE_ROWS])
        await page.goto('/invoices')
        await expect(page.getByTestId('grid').getByRole('table')).toBeVisible()
        await waitForIslandReady(page, '[data-island="filter-bar"]')
      })

      await test.step('APP-DESIGN-SYSTEM-COMPONENT-FILTER-BAR-001: the condition reads as a chip', async () => {
        const chip = page.getByTestId('bar').locator('[data-filter-chip]')
        await expect(chip).toHaveCount(1)
        await expect(chip).toContainText('Status')
      })

      await test.step('APP-DESIGN-SYSTEM-COMPONENT-FILTER-BAR-002: the grid opens narrowed', async () => {
        await expect.poll(() => clientsIn(page)).toEqual(['Ada Lovelace', 'Grace Hopper'])
      })

      await test.step('APP-DESIGN-SYSTEM-COMPONENT-FILTER-BAR-007: so does the second grid, over its own table', async () => {
        await expect.poll(() => recordNamesIn(page, 'quotes').then((names) => names.length)).toBe(1)
      })

      await test.step('APP-DESIGN-SYSTEM-COMPONENT-FILTER-BAR-004: the menu offers the declared fields', async () => {
        const bar = page.getByTestId('bar')
        await openFilterRows(bar)
        const offered = await bar
          .locator('[data-filter-field-option]')
          .evaluateAll((els) => els.map((el) => el.getAttribute('data-filter-field-option')))
        expect(offered).toEqual(['status', 'amount', 'client'])
      })

      await test.step('APP-DESIGN-SYSTEM-COMPONENT-FILTER-BAR-005: a second condition narrows further', async () => {
        const bar = page.getByTestId('bar')
        await pickFilterField(bar, 'amount')
        await bar.locator('[data-filter-operator-select]').last().selectOption('gt')
        await bar.locator('[data-filter-value-input]').last().fill('3000')
        await commitFilterRow(bar)
        await expect.poll(() => clientsIn(page)).toEqual(['Ada Lovelace'])
      })

      await test.step('APP-DESIGN-SYSTEM-COMPONENT-FILTER-BAR-003: lifting every condition restores the set', async () => {
        const chips = page.getByTestId('bar').locator('[data-filter-chip]')
        // Re-resolved each pass, never snapshotted. `locator.all()` returns
        // INDICES — `nth(0)`, `nth(1)` — and removing the first chip leaves one
        // chip at index 0, so the handle for `nth(1)` never resolves again and
        // the second click times out. Same family as a bare `.count()`: neither
        // retries, and both look correct until the list they address shrinks.
        for (let remaining = await chips.count(); remaining > 0; remaining -= 1) {
          await chips
            .first()
            .getByRole('button', { name: /remove|clear/i })
            .click()
          await expect(chips).toHaveCount(remaining - 1)
        }
        await expect.poll(() => clientsIn(page)).toHaveLength(4)
      })

      await test.step('APP-DESIGN-SYSTEM-COMPONENT-FILTER-BAR-006: an `or` widens where an `and` narrows', async () => {
        // Its own boot, because the combinator is declared on the bar and the
        // one driven above is an `and`. The seeded set is chosen so the two
        // answers differ in membership, not only in count.
        await startServerWithSchema(
          buildApp({
            ...BAR,
            combinator: 'or',
            conditions: [
              { field: 'status', operator: 'eq', value: 'paid' },
              { field: 'amount', operator: 'gt', value: '3000' },
            ],
          })
        )
        // Deliberately NOT re-seeded: a re-boot inside a test reuses the same
        // database, so a second `executeQuery(INVOICE_ROWS)` would insert the
        // four invoices twice and the `or` would select six rows.
        await page.goto('/invoices')
        await expect(page.getByTestId('grid').getByRole('table')).toBeVisible()
        await waitForIslandReady(page, '[data-island="filter-bar"]')
        await expect
          .poll(() => clientsIn(page).then((names) => [...names].sort()))
          .toEqual(['Ada Lovelace', 'Alan Turing', 'Grace Hopper'])
      })

      await test.step('APP-DESIGN-SYSTEM-COMPONENT-FILTER-BAR-008: an unoffered field is refused at boot', async () => {
        // The refusal IS the app failing to start, so there is no page to open.
        await expect(
          startServerWithSchema(
            buildApp({
              ...BAR,
              fields: [{ name: 'status', label: 'Status', kind: 'select' }],
              conditions: [{ field: 'amount', operator: 'gt', value: '3000' }],
            })
          )
        ).rejects.toThrow(/amount/)
      })

      // ── Story: APP-DESIGN-SYSTEM-COMPONENT-FILTER-BAR-REGRESSION-2 ──
      {
        await test.step('APP-DESIGN-SYSTEM-COMPONENT-FILTER-BAR-REGRESSION-2: the served document already carries the publisher — APP-DESIGN-SYSTEM-COMPONENT-FILTER-BAR-009: the opening conditions are in the served HTML', async () => {
          await expectOpeningConditionsServedInHtml({
            page,
            startServerWithSchema: freshOnFirstBoot(startServerWithSchema),
            executeQuery,
          })
        })
      }

      // ── Story: APP-DESIGN-SYSTEM-COMPONENT-FILTER-BAR-REGRESSION-3 ──
      {
        await test.step('APP-DESIGN-SYSTEM-COMPONENT-FILTER-BAR-REGRESSION-3: the bar is found by its type — APP-DESIGN-SYSTEM-COMPONENT-FILTER-BAR-010: the host names its type', async () => {
          await expectFilterBarHostStamped({
            page,
            startServerWithSchema: freshOnFirstBoot(startServerWithSchema),
            executeQuery,
          })
        })
      }

      // ── The bar on the shadcn/ui anatomy (013 … 015) ──
      {
        await test.step('APP-DESIGN-SYSTEM-COMPONENT-FILTER-BAR-013: a condition is a faceted filter', async () => {
          await startServerWithSchema(
            buildApp({ ...BAR, conditions: [{ field: 'status', operator: 'eq', value: 'paid' }] }),
            { freshDatabase: true }
          )
          await executeQuery(INVOICE_ROWS)
          await page.goto('/invoices')
          await waitForIslandReady(page, '[data-island="filter-bar"]')
          const condition = page
            .getByTestId('bar')
            .locator('[data-filter-chip][data-slot="filter-bar-condition"]')
          await expect(condition.locator('[data-slot="separator"]')).toHaveCount(1)
          await expect(condition.locator('[data-slot="badge"]')).toContainText('Paid')
          await expect(
            condition.getByRole('button', { name: 'Remove Status filter' })
          ).toHaveAttribute('data-variant', 'ghost')
        })

        await test.step('APP-DESIGN-SYSTEM-COMPONENT-FILTER-BAR-014: the add control opens a popover', async () => {
          const add = page.getByTestId('bar').getByRole('button', { name: 'Add filter' })
          await expect(add).toHaveAttribute('data-variant', 'outline')
          await add.click()
          await expect(
            page
              .getByTestId('bar')
              .locator('[data-slot="popover-content"] [data-filter-field-option]')
          ).toHaveCount(3)
        })

        await test.step('APP-DESIGN-SYSTEM-COMPONENT-FILTER-BAR-015: Escape closes the builder', async () => {
          // The options are drawn before focus moves to the first row, where Escape is pressed from.
          await expect(
            filterRow(page.getByTestId('bar'), 1).getByRole('combobox', { name: 'Field' })
          ).toBeFocused()
          await page.keyboard.press('Escape')
          await expect(
            page.getByTestId('bar').locator('[data-slot="popover-content"]')
          ).toHaveCount(0)
          await expect(
            page.getByTestId('bar').getByRole('button', { name: 'Add filter' })
          ).toBeFocused()
        })

        await test.step('APP-DESIGN-SYSTEM-COMPONENT-FILTER-BAR-038: the Add filter popover stays inside a 320 and a 390 pixel wide screen, wherever its button sits in a toolbar', async () => {
          const app = buildApp(BAR)
          const [bar, grid] = app.pages[0]!.components
          await startServerWithSchema(
            {
              ...app,
              pages: [
                {
                  ...app.pages[0]!,
                  components: [
                    {
                      type: 'container',
                      element: 'div',
                      props: {
                        role: 'toolbar',
                        'aria-label': 'Invoice controls',
                        className: 'flex flex-wrap items-center gap-2',
                      },
                      children: [
                        { type: 'button', label: 'Status filter', variant: 'outline', size: 'sm' },
                        bar,
                      ],
                    },
                    grid,
                  ],
                },
              ],
            },
            { freshDatabase: true }
          )
          await executeQuery(INVOICE_ROWS)
          const viewport = page.viewportSize()
          for (const width of [320, 390]) {
            await page.setViewportSize({ width, height: 800 })
            await page.goto('/invoices')
            await waitForIslandReady(page, '[data-island="filter-bar"]')
            await page.getByRole('button', { name: 'Add filter' }).click()
            const popover = page.getByRole('dialog', { name: 'Add filter' })
            await expect(popover).toBeVisible()
            const box = await popover.boundingBox()
            expect(box, `width ${width}`).not.toBeNull()
            expect(box!.x, `left edge at ${width}`).toBeGreaterThanOrEqual(0)
            expect(box!.x + box!.width, `right edge at ${width}`).toBeLessThanOrEqual(width)
            expect(
              await page.evaluate(() => document.documentElement.scrollWidth),
              `page width at ${width}`
            ).toBeLessThanOrEqual(width)
          }
          if (viewport !== null) await page.setViewportSize(viewport)
        })

        await test.step('APP-DESIGN-SYSTEM-COMPONENT-FILTER-BAR-039: on an app declaring no design, the Add filter button is drawn 32px high, the height of the default button beside it', async () => {
          const app = buildApp(BAR)
          const [bar, grid] = app.pages[0]!.components
          await startServerWithSchema(
            {
              ...app,
              pages: [
                {
                  ...app.pages[0]!,
                  components: [
                    {
                      type: 'container',
                      element: 'div',
                      props: {
                        role: 'toolbar',
                        'aria-label': 'Invoice controls',
                        className: 'flex flex-wrap items-center gap-2',
                      },
                      children: [
                        { type: 'button', label: 'Export invoices', variant: 'outline' },
                        bar,
                      ],
                    },
                    grid,
                  ],
                },
              ],
            },
            { freshDatabase: true }
          )
          await executeQuery(INVOICE_ROWS)
          const viewport = page.viewportSize()
          for (const width of [1280, 390]) {
            await page.setViewportSize({ width, height: 800 })
            await page.goto('/invoices')
            await waitForIslandReady(page, '[data-island="filter-bar"]')
            const add = page.getByRole('button', { name: 'Add filter' })
            const exportButton = page.getByRole('button', { name: 'Export invoices' })
            await expect(add).toBeVisible()
            const heightOf = async (locator: typeof add): Promise<number> =>
              Math.round((await locator.boundingBox())?.height ?? 0)
            expect(await heightOf(add), `Add filter at ${width}px`).toBe(32)
            expect(await heightOf(exportButton), `the default button at ${width}px`).toBe(32)
          }
          if (viewport !== null) await page.setViewportSize(viewport)
        })
      }

      // ── Story: APP-DESIGN-SYSTEM-COMPONENT-FILTER-BAR-REGRESSION-4 ──
      {
        await test.step('APP-DESIGN-SYSTEM-COMPONENT-FILTER-BAR-REGRESSION-4: one bar narrows the grid, the board and the plan beside it', async () => {
          await startServerWithSchema(
            subscribedPageApp({
              type: 'kanban',
              props: { 'data-testid': 'board' },
              dataSource: { table: 'invoices', bindTo: 'invoices-filter', sharedFilter: {} },
              kanbanGroupBy: { field: 'status' },
              card: { children: [{ type: 'text', element: 'h3', content: '$record.client' }] },
            }),
            { freshDatabase: true }
          )
          await executeQuery([...INVOICE_ROWS])
        })

        await test.step('APP-DESIGN-SYSTEM-COMPONENT-FILTER-BAR-011: the board follows the bar', async () => {
          await page.goto('/invoices')
          await waitForIslandReady(page, '[data-island="filter-bar"]')
          await expect(page.getByTestId('board').locator('[data-card]')).toHaveCount(2)
        })

        await test.step('APP-DESIGN-SYSTEM-COMPONENT-FILTER-BAR-012: the plan follows the bar', async () => {
          const today = new Date().toISOString().slice(0, 10)
          await startServerWithSchema(
            subscribedPageApp({
              type: 'timeline',
              props: { startField: 'starts', endField: 'ends', labelField: 'client' },
              dataSource: { table: 'milestones', bindTo: 'invoices-filter', sharedFilter: {} },
            })
          )
          await executeQuery([
            `INSERT INTO milestones (client, status, starts, ends) VALUES ('Ada Lovelace', 'paid', '${today}', '${today}')`,
            `INSERT INTO milestones (client, status, starts, ends) VALUES ('Alan Turing', 'due', '${today}', '${today}')`,
          ])
          await page.goto('/invoices')
          await waitForIslandReady(page, '[data-island="filter-bar"]')
          await expect(
            page.locator('[data-component="data-timeline"] [data-testid="timeline-bar"]')
          ).toHaveCount(1)
        })

        await test.step('APP-DESIGN-SYSTEM-COMPONENT-FILTER-BAR-034: the row-template list shows only the records the conditions keep — APP-DESIGN-SYSTEM-COMPONENT-FILTER-BAR-035: lifting a chip widens it in place and the count follows', async () => {
          await startServerWithSchema(
            subscribedPageApp(ROW_TEMPLATE_LIST, ITEM_TEMPLATE_LIST, RESULT_COUNT),
            { freshDatabase: true }
          )
          await executeQuery([...INVOICE_ROWS])
          await page.goto('/invoices')
          await waitForIslandReady(page, '[data-island="filter-bar"]')
          const count = page.getByTestId('result-count').locator('[data-role="kpi-value"]')
          await expect
            .poll(() => listClients(page, 'item-list'))
            .toEqual(['Ada Lovelace', 'Grace Hopper'])
          await expect
            .poll(() => listClients(page, 'catalogue'))
            .toEqual(['Ada Lovelace', 'Grace Hopper'])
          await expect(count).toHaveText('2')
          await page.evaluate(() => {
            ;(window as unknown as { __sameDocument?: boolean }).__sameDocument = true
          })
          await page
            .getByTestId('bar')
            .locator('[data-filter-chip]')
            .getByRole('button', { name: 'Remove Status filter' })
            .click()
          await expect
            .poll(() => listClients(page, 'catalogue'))
            .toEqual(['Ada Lovelace', 'Grace Hopper', 'Alan Turing', 'Katherine Johnson'])
          await expect(count).toHaveText('4')
          await expect(page).toHaveURL(/\/invoices$/)
          expect(
            await page.evaluate(
              () => (window as unknown as { __sameDocument?: boolean }).__sameDocument === true
            )
          ).toBe(true)
        })

        let origin = ''

        await test.step('APP-DESIGN-SYSTEM-COMPONENT-FILTER-BAR-036: a bar opening on `$today` narrows the row-template list, and the address may name the same tokens but no other `$` value', async () => {
          ;({ url: origin } = await startServerWithSchema(
            dueInvoicesApp(
              [
                { field: 'status', operator: 'eq', value: 'paid' },
                { field: 'due_on', operator: 'gte', value: '$today' },
              ],
              DUE_GRID,
              ROW_TEMPLATE_LIST
            ),
            { freshDatabase: true }
          ))
          await executeQuery([...dueInvoiceRows()])
          const served = await servedCatalogue(browser, origin, '/invoices')
          expect(served.status).toBe(200)
          expect(served.clients).toEqual(['Ada Lovelace'])
          await page.goto('/invoices')
          await waitForIslandReady(page, '[data-island="filter-bar"]')
          await expect.poll(() => clientsIn(page)).toEqual(['Ada Lovelace'])
          await expect.poll(() => listClients(page, 'catalogue')).toEqual(['Ada Lovelace'])
          await page
            .getByTestId('bar')
            .locator('[data-filter-chip]')
            .getByRole('button', { name: 'Remove Status filter' })
            .click()
          await expect
            .poll(() => listClients(page, 'catalogue'))
            .toEqual(['Ada Lovelace', 'Alan Turing'])
          const fromFortnight = await servedCatalogue(
            browser,
            origin,
            invoicesAt({
              filter: JSON.stringify({
                and: [{ field: 'due_on', operator: 'greaterThanOrEqual', value: '$today-15d' }],
              }),
            })
          )
          expect(fromFortnight.status).toBe(200)
          expect(fromFortnight.clients).toEqual(['Ada Lovelace', 'Grace Hopper', 'Alan Turing'])
          const templated = await servedCatalogue(
            browser,
            origin,
            invoicesAt({
              filter: JSON.stringify({
                and: [{ field: 'client', operator: 'equals', value: '$currentUser.name' }],
              }),
            })
          )
          expect(templated.status).toBe(200)
          expect(templated.clients).toEqual([
            'Ada Lovelace',
            'Grace Hopper',
            'Alan Turing',
            'Katherine Johnson',
          ])
        })

        // Same boot: an address naming the channel's params replaces the bar's opening conditions.
        await test.step('APP-DESIGN-SYSTEM-COMPONENT-FILTER-BAR-037: a condition from the address whose value the column cannot hold leaves the row-template list empty, while a well-typed condition still narrows', async () => {
          const wordForNumber = await servedCatalogue(
            browser,
            origin,
            invoicesAt({ '@gt:amount': 'abc' })
          )
          expect(wordForNumber.status).toBe(200)
          expect(wordForNumber.html).toContain('data-island="filter-bar"')
          expect(wordForNumber.clients).toEqual([])
          expect(wordForNumber.html).not.toMatch(DATABASE_ERROR_TEXT)
          const textOnNumber = await servedCatalogue(
            browser,
            origin,
            invoicesAt({
              filter: JSON.stringify({ and: [{ field: 'id', operator: 'contains', value: '1' }] }),
            })
          )
          expect(textOnNumber.status).toBe(200)
          expect(textOnNumber.clients).toEqual([])
          expect(textOnNumber.html).not.toMatch(DATABASE_ERROR_TEXT)
          const wellTyped = await servedCatalogue(
            browser,
            origin,
            invoicesAt({ '@gt:amount': '3000' })
          )
          expect(wellTyped.status).toBe(200)
          expect(wellTyped.clients).toEqual(['Ada Lovelace', 'Alan Turing'])
        })

        // The instance zone is latched at boot, so this step's server is spawned.
        await test.step("APP-DESIGN-SYSTEM-COMPONENT-FILTER-BAR-040: a condition on `$today` read from the page address names the instance's day", async () => {
          const { url: parisOrigin } = await startServerWithSchema(
            dueInvoicesApp([], ROW_TEMPLATE_LIST),
            {
              mode: 'spawn',
              freshDatabase: true,
              env: { SOVRIUM_DEV_CLOCK: '2026-11-24T23:30:00Z', SOVRIUM_TIMEZONE: 'Europe/Paris' },
            }
          )
          await executeQuery([
            "INSERT INTO invoices (client, status, amount, due_on) VALUES ('Ada Lovelace', 'paid', 4120, '2026-11-25')",
            "INSERT INTO invoices (client, status, amount, due_on) VALUES ('Grace Hopper', 'paid', 890, '2026-11-24')",
          ])
          const dueToday = await servedCatalogue(
            browser,
            parisOrigin,
            invoicesAt({
              filter: JSON.stringify({
                and: [{ field: 'due_on', operator: 'equals', value: '$today' }],
              }),
            })
          )
          expect(dueToday.status).toBe(200)
          expect(dueToday.clients).toEqual(['Ada Lovelace'])
        })
      }

      // ── Story: the composed data controls — derived fields, starts with, between, the address ──
      {
        let offered: (string | null)[] = []

        await test.step('APP-DESIGN-SYSTEM-COMPONENT-FILTER-BAR-023: a bar with two answers to which fields is refused', async () => {
          await expect(
            startServerWithSchema(
              ordersApp({
                type: 'filter-bar',
                publishes: { bindTo: 'orders-filter' },
                fields: [{ name: 'customer', kind: 'text' }],
                fieldsFrom: { table: 'orders' },
              })
            )
          ).rejects.toThrow(/filter-bar.*fields.*fieldsFrom/is)
        })

        await test.step('APP-DESIGN-SYSTEM-COMPONENT-FILTER-BAR-021: fieldsFrom offers the table fields in order', async () => {
          await startServerWithSchema(
            ordersApp({
              type: 'filter-bar',
              publishes: { bindTo: 'orders-filter' },
              fieldsFrom: { table: 'orders' },
            }),
            { adminBootstrap: ORDERS_ADMIN, freshDatabase: true }
          )
          await signUp(ORDERS_MEMBER)
          await signIn({ email: ORDERS_MEMBER.email, password: ORDERS_MEMBER.password })
          await page.goto('/orders')
          await waitForIslandReady(page, '[data-island="filter-bar"]')
          offered = await offeredFields(page)
          expect(offered.slice(0, 2)).toEqual(['customer', 'stage'])
        })

        await test.step('APP-DESIGN-SYSTEM-COMPONENT-FILTER-BAR-022: a field the reader may not read is not offered', async () => {
          expect(offered).not.toContain('total')
        })

        await startServerWithSchema(
          buildApp({ ...BAR, publishes: { bindTo: 'invoices-filter', url: true } }),
          { freshDatabase: true }
        )
        await executeQuery(INVOICE_ROWS)
        await page.goto('/invoices')
        await waitForIslandReady(page, '[data-island="filter-bar"]')
        const bar = page.getByTestId('bar')

        await test.step('APP-DESIGN-SYSTEM-COMPONENT-FILTER-BAR-024: starts with keeps the names beginning with the text', async () => {
          await pickFilterField(bar, 'client')
          await bar.locator('[data-filter-operator-select]').last().selectOption('startsWith')
          await bar.locator('[data-filter-value-input]').last().fill('a')
          await commitFilterRow(bar)
          await expect
            .poll(() => clientsIn(page).then((names) => [...names].sort()))
            .toEqual(['Ada Lovelace', 'Alan Turing'])
        })

        await test.step('APP-DESIGN-SYSTEM-COMPONENT-FILTER-BAR-025: between keeps the amounts from one end to the other', async () => {
          await pickFilterField(bar, 'amount')
          await bar.locator('[data-filter-operator-select]').last().selectOption('between')
          await bar.getByRole('textbox', { name: 'From' }).fill('3000')
          await bar.getByRole('textbox', { name: 'To' }).fill('5000')
          await commitFilterRow(bar)
          await expect
            .poll(() => clientsIn(page).then((names) => [...names].sort()))
            .toEqual(['Ada Lovelace', 'Alan Turing'])
        })

        await test.step('APP-DESIGN-SYSTEM-COMPONENT-FILTER-BAR-026: the conditions survive a reload through the address', async () => {
          await expect(page).toHaveURL(/[?&]invoices-filter\.filter=/)
          await page.reload()
          await waitForIslandReady(page, '[data-island="filter-bar"]')
          await expect(bar.locator('[data-filter-chip]')).toHaveCount(2)
        })
      }

      await test.step('APP-DESIGN-SYSTEM-COMPONENT-FILTER-BAR-027: `fieldsFrom` offers a many-to-one link with `is any of` over the related records by name, and applying it narrows the grid to that record’s rows', async () => {
        // GIVEN: site visits for three clients, under a bar deriving its fields
        await startServerWithSchema(SITE_VISITS_APP, { freshDatabase: true })
        await executeQuery(SITE_VISIT_ROWS)
        await page.goto('/site-visits')
        await waitForIslandReady(page, '[data-island="filter-bar"]')
        await expect.poll(() => visitsIn(page)).toHaveLength(4)

        // WHEN: the reader opens Add filter and picks the Client link
        const bar = page.getByTestId('bar')
        await pickFilterField(bar, 'client')

        // THEN: the link offers `is any of`
        const anyOf = bar.locator('[data-filter-operator-option="in"]')
        await expect(anyOf).toHaveText('is any of')
        await bar.locator('[data-filter-operator-select]').last().selectOption('in')

        // AND: its choices are the clients by name, never their ids
        const value = bar.locator('[data-filter-value-input]')
        const choices = (await value.locator('option').allTextContents())
          .map((text) => text.trim())
          .filter((text) => text !== '—')
        expect([...choices].sort()).toEqual([
          'Atelier Brun',
          'Maison Leclerc',
          'Valbrume town hall',
        ])

        // WHEN: the reader keeps Maison Leclerc and applies
        await value.selectOption({ label: 'Maison Leclerc' })
        await commitFilterRow(bar)

        // THEN: the grid keeps that client's two visits, and the chip names her
        await expect.poll(() => visitsIn(page)).toEqual(['Kitchen survey', 'Roof estimate'])
        await expect(bar.locator('[data-filter-chip]')).toContainText('Maison Leclerc')
      })

      await test.step('APP-DESIGN-SYSTEM-COMPONENT-FILTER-BAR-028: a date field offers `is within` the last 7 days, the last 30 days or the next 7 days, counted from now, and applying it narrows the grid', async () => {
        // GIVEN: the same visits, read on Wednesday 14 October 2026
        await page.clock.setFixedTime(new Date('2026-10-14T10:00:00Z'))
        await startServerWithSchema(SITE_VISITS_APP, { freshDatabase: true })
        await executeQuery(SITE_VISIT_ROWS)
        await page.goto('/site-visits')
        await waitForIslandReady(page, '[data-island="filter-bar"]')
        await expect.poll(() => visitsIn(page)).toHaveLength(4)

        // WHEN: the reader adds a filter on the visit date
        const bar = page.getByTestId('bar')
        const within = async (window: string): Promise<void> => {
          await pickFilterField(bar, 'visited_on')
          const operator = bar.locator('[data-filter-operator-option="within"]')
          await expect(operator).toHaveText('is within')
          await bar.locator('[data-filter-operator-select]').last().selectOption('within')
          await bar.locator('[data-filter-value-input]').last().selectOption({ label: window })
          await commitFilterRow(bar)
        }

        // THEN: the window offers exactly the three spans, in reading order
        await pickFilterField(bar, 'visited_on')
        await bar.locator('[data-filter-operator-select]').last().selectOption('within')
        const windows = (await bar.locator('[data-filter-value-input] option').allTextContents())
          .map((text) => text.trim())
          .filter((text) => text !== '—')
        expect(windows).toEqual(['the last 7 days', 'the last 30 days', 'the next 7 days'])
        await page.keyboard.press('Escape')

        // WHEN: the last 7 days are applied
        await within('the last 7 days')

        // THEN: only the visit four days ago remains
        await expect.poll(() => visitsIn(page)).toEqual(['Kitchen survey'])

        // WHEN: the reader swaps it for the next 7 days
        await bar
          .locator('[data-filter-chip]')
          .getByRole('button', { name: /remove/i })
          .click()
        await within('the next 7 days')

        // THEN: only the coming inspection remains
        await expect.poll(() => visitsIn(page)).toEqual(['Ramp inspection'])
      })

      // The people page boots once per step: each starts from its own members.
      const people: PresenceFixtures = {
        page,
        browser,
        createAuthenticatedMember,
        startServerWithSchema: (schema, options) =>
          startServerWithSchema(schema, { ...options, freshDatabase: true }),
      }

      await test.step('APP-DESIGN-SYSTEM-COMPONENT-FILTER-BAR-029: Online lists the people connected, Offline the others', async () => {
        await expectOnlineChoice(people)
      })

      await test.step('APP-DESIGN-SYSTEM-COMPONENT-FILTER-BAR-030: a member who connects joins the Online list and leaves it', async () => {
        await expectOnlineFollowsPresence(people)
      })

      await test.step('APP-DESIGN-SYSTEM-COMPONENT-FILTER-BAR-031: a viewer outside visibleTo gets no choice and no one, an anonymous visitor 401', async () => {
        await expectPresenceGated({ ...people, request, createAuthenticatedViewer })
      })

      await test.step('APP-DESIGN-SYSTEM-COMPONENT-FILTER-BAR-032: asked who is online, the directory answers an online person past its first page', async () => {
        await expectOnlineBeyondFirstPage({ ...people, request, executeQuery })
      })

      await test.step('APP-DESIGN-SYSTEM-COMPONENT-FILTER-BAR-033: asked who is not online, the directory fills its limit, never the online person', async () => {
        await expectOfflineFillsLimit({ ...people, request, executeQuery })
      })

      // ── Conditions built as rows (041 … 046) ──
      // 041 and 043 … 046 read the same invoices bar as a visitor, who keeps
      // nothing between visits: one boot serves the five, each step opening the
      // page afresh. 042 boots the orders, and every memory criterion its own
      // fresh database, since what a reader keeps outlives a step.
      const fresh = {
        page,
        executeQuery,
        signIn,
        startServerWithSchema: ((schema, options) =>
          startServerWithSchema(schema, {
            ...options,
            freshDatabase: true,
          })) as typeof startServerWithSchema,
      }
      await startServerWithSchema(buildApp(BAR), { freshDatabase: true })
      await executeQuery(INVOICE_ROWS)
      const invoicesBooted = {
        page,
        // Already booted and seeded above: the criterion's own boot and seed are skipped
        startServerWithSchema: (async () => undefined) as unknown as typeof startServerWithSchema,
        executeQuery: (async () => ({ rows: [], rowCount: 0 })) as unknown as typeof executeQuery,
      }

      await test.step('APP-DESIGN-SYSTEM-COMPONENT-FILTER-BAR-041: a row is a named group of a Field, an Operator and a value, and applies once complete', async () => {
        await expectRowsCriterion041(invoicesBooted)
      })

      await test.step('APP-DESIGN-SYSTEM-COMPONENT-FILTER-BAR-043: an added row narrows nothing until complete, and removing the first leaves the second', async () => {
        await expectRowsCriterion043(invoicesBooted)
      })

      await test.step('APP-DESIGN-SYSTEM-COMPONENT-FILTER-BAR-044: « or » on the second row widens the list', async () => {
        await expectRowsCriterion044(invoicesBooted)
      })

      await test.step('APP-DESIGN-SYSTEM-COMPONENT-FILTER-BAR-045: the rows are walked from the keyboard and each change is announced', async () => {
        await expectRowsCriterion045(invoicesBooted)
      })

      await test.step('APP-DESIGN-SYSTEM-COMPONENT-FILTER-BAR-046: twenty rows at most', async () => {
        await expectRowsCriterion046(invoicesBooted)
      })

      await test.step('APP-DESIGN-SYSTEM-COMPONENT-FILTER-BAR-042: the value control follows the field’s kind', async () => {
        await expectRowsCriterion042(fresh)
      })

      // ── The reader's remembered conditions (047 … 053) ──
      const memory = { ...fresh, signUp, signOut }

      await test.step('APP-DESIGN-SYSTEM-COMPONENT-FILTER-BAR-047: a signed-in reader comes back to her conditions, already in the served page', async () => {
        await expectRowsCriterion047(memory)
      })

      await test.step('APP-DESIGN-SYSTEM-COMPONENT-FILTER-BAR-050: an address carrying conditions wins over the remembered ones, without replacing them', async () => {
        await expectRowsCriterion050(memory)
      })

      await test.step('APP-DESIGN-SYSTEM-COMPONENT-FILTER-BAR-051: an emptied set is remembered, over the bar’s opening condition', async () => {
        await expectRowsCriterion051(memory)
      })

      await test.step('APP-DESIGN-SYSTEM-COMPONENT-FILTER-BAR-052: Reset filters brings back the opening conditions, on this visit and the next', async () => {
        await expectRowsCriterion052(memory)
      })

      await test.step('APP-DESIGN-SYSTEM-COMPONENT-FILTER-BAR-048: a second reader opens on her own conditions, never on the first reader’s', async () => {
        await expectRowsCriterion048(memory)
      })

      await test.step('APP-DESIGN-SYSTEM-COMPONENT-FILTER-BAR-049: nothing is kept for a signed-out visitor', async () => {
        await expectRowsCriterion049(memory)
      })

      await test.step('APP-DESIGN-SYSTEM-COMPONENT-FILTER-BAR-053: a remembered condition on a field she may no longer read is dropped', async () => {
        // Its restart keeps the clerk's data: only its first boot is fresh
        await expectRowsCriterion053({
          ...memory,
          startServerWithSchema: freshOnFirstBoot(startServerWithSchema),
        })
      })

      await test.step('APP-DESIGN-SYSTEM-COMPONENT-FILTER-BAR-054: a change is kept only for the reader the page was drawn for', async () => {
        await expectRowsCriterion054(memory)
      })
    }
  )

  // ==========================================================================
  // The kanban and the timeline on the bar's channel (011, 012)
  //
  // The component fragment says the bar publishes "to every data component
  // listening on the same channel", and every data component's `dataSource`
  // accepts `bindTo` + `sharedFilter`. The kanban and the timeline are the two a template puts on a
  // filtered page beside the grid.
  // ==========================================================================

  const MILESTONES_TABLE = {
    name: 'milestones',
    fields: [
      { name: 'client', type: 'single-line-text' },
      { name: 'status', type: 'single-select', options: ['paid', 'due'] },
      { name: 'starts', type: 'date' },
      { name: 'ends', type: 'date' },
    ],
    permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' } as const,
  }

  /** The bar, the invoices grid as control, and the subscribers under test. */
  const subscribedPageApp = (...subscribers: readonly Record<string, unknown>[]) => ({
    name: 'kit-filter-bar-subscribers-app',
    tables: [INVOICES_TABLE, QUOTES_TABLE, MILESTONES_TABLE],
    pages: [
      {
        id: 'invoices',
        name: 'invoices',
        path: '/invoices',
        meta: { lang: 'en-US', title: 'Invoices', description: 'One bar, several subscribers' },
        components: [
          {
            ...BAR,
            conditions: [{ field: 'status', operator: 'eq', value: 'paid' }],
            props: { 'data-testid': 'bar' },
          },
          {
            type: 'table',
            dataSource: { table: 'invoices', bindTo: 'invoices-filter', sharedFilter: {} },
            columns: [
              { field: 'client', label: 'Client' },
              { field: 'status', label: 'Status' },
            ],
            props: { 'data-testid': 'grid' },
          },
          ...subscribers,
        ],
      },
    ],
  })

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-FILTER-BAR-011: a kanban on the bar channel shows only the cards the conditions keep',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: the bar opening on `status is paid`, the invoices grid, and an
      // invoices board on the same channel
      await startServerWithSchema(
        subscribedPageApp({
          type: 'kanban',
          props: { 'data-testid': 'board' },
          dataSource: { table: 'invoices', bindTo: 'invoices-filter', sharedFilter: {} },
          kanbanGroupBy: { field: 'status' },
          card: { children: [{ type: 'text', element: 'h3', content: '$record.client' }] },
        })
      )
      await executeQuery([...INVOICE_ROWS])

      // WHEN: the page is opened
      await page.goto('/invoices')
      await waitForIslandReady(page, '[data-island="filter-bar"]')

      // THEN (control): the grid narrows to the two paid invoices
      await expect.poll(() => clientsIn(page)).toEqual(['Ada Lovelace', 'Grace Hopper'])

      // THEN: the board shows the same two cards, and not the two due ones
      const cards = page.getByTestId('board').locator('[data-card]')
      await expect(cards).toHaveCount(2)
      await expect(page.getByTestId('board')).not.toContainText('Alan Turing')
    }
  )

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-FILTER-BAR-012: a timeline on the bar channel draws only the bars the conditions keep',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: the bar opening on `status is paid`, the invoices grid, and a
      // milestones plan on the same channel
      await startServerWithSchema(
        subscribedPageApp({
          type: 'timeline',
          props: {
            'data-testid': 'plan',
            startField: 'starts',
            endField: 'ends',
            labelField: 'client',
          },
          dataSource: { table: 'milestones', bindTo: 'invoices-filter', sharedFilter: {} },
        })
      )
      const today = new Date().toISOString().slice(0, 10)
      await executeQuery([
        ...INVOICE_ROWS,
        `INSERT INTO milestones (client, status, starts, ends) VALUES ('Ada Lovelace', 'paid', '${today}', '${today}')`,
        `INSERT INTO milestones (client, status, starts, ends) VALUES ('Alan Turing', 'due', '${today}', '${today}')`,
      ])

      // WHEN: the page is opened
      await page.goto('/invoices')
      await waitForIslandReady(page, '[data-island="filter-bar"]')

      // THEN (control): the grid narrows to the two paid invoices
      await expect.poll(() => clientsIn(page)).toEqual(['Ada Lovelace', 'Grace Hopper'])

      // THEN: the plan draws the paid milestone and not the due one
      const bars = page.locator('[data-component="data-timeline"] [data-testid="timeline-bar"]')
      await expect(bars).toHaveCount(1)
      await expect(bars).toContainText('Ada Lovelace')
    }
  )

  // ==========================================================================
  // A list drawn through its row template, on the bar's channel (034, 035)
  //
  // A `list` comes in two shapes. With `listDisplay.itemTemplate` it is an
  // island that reads the channel like the board and the plan above. With a
  // `children` row template — the shape a catalogue of cards takes, since each
  // item is any component tree — the server expands the rows into the page, and the catalogue
  // follows the bar all the same. 034 keeps the item-template list as the control that the bar
  // published.
  // ==========================================================================

  /** The invoices as a catalogue: each record drawn through a row template. */
  const ROW_TEMPLATE_LIST = {
    type: 'list',
    props: { 'data-testid': 'catalogue' },
    dataSource: { table: 'invoices', bindTo: 'invoices-filter', sharedFilter: {} },
    children: [{ type: 'text', element: 'span', content: '$record.client' }],
  }

  /** The same invoices drawn by the list island, through an item template. */
  const ITEM_TEMPLATE_LIST = {
    type: 'list',
    props: { 'data-testid': 'item-list' },
    dataSource: { table: 'invoices', bindTo: 'invoices-filter', sharedFilter: {} },
    listDisplay: { itemTemplate: { title: '$record.client' } },
  }

  /** How many invoices the conditions keep, counted on the same channel. */
  const RESULT_COUNT = {
    type: 'kpi',
    label: 'Invoices shown',
    props: { 'data-testid': 'result-count' },
    dataSource: { table: 'invoices', bindTo: 'invoices-filter', sharedFilter: {} },
    kpiAggregate: { function: 'count' },
  }

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-FILTER-BAR-034: a list drawing each record through its row template, on the bar channel, shows only the records the conditions keep',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: the bar opening on `status is paid`, the invoices grid, and the
      // invoices twice more on the same channel: as a catalogue drawn through a
      // `children` row template, and as an item-template list
      await startServerWithSchema(subscribedPageApp(ROW_TEMPLATE_LIST, ITEM_TEMPLATE_LIST))
      await executeQuery([...INVOICE_ROWS])

      // WHEN: the page is opened
      await page.goto('/invoices')
      await waitForIslandReady(page, '[data-island="filter-bar"]')

      // THEN (control): the grid and the item-template list narrow to the two
      // paid invoices, so the bar published and a list can follow it
      await expect.poll(() => clientsIn(page)).toEqual(['Ada Lovelace', 'Grace Hopper'])
      await expect
        .poll(() => listClients(page, 'item-list'))
        .toEqual(['Ada Lovelace', 'Grace Hopper'])

      // THEN: the catalogue shows the same two invoices, and neither due one
      await expect
        .poll(() => listClients(page, 'catalogue'))
        .toEqual(['Ada Lovelace', 'Grace Hopper'])
      await expect(page.getByTestId('catalogue')).not.toContainText('Alan Turing')
      await expect(page.getByTestId('catalogue')).not.toContainText('Katherine Johnson')
    }
  )

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-FILTER-BAR-035: lifting a chip widens the row-template list in place, and a count on the same channel follows, with no navigation',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: the catalogue of 034 narrowed to the two paid invoices, and a
      // count of the invoices shown, on the bar's channel
      await startServerWithSchema(subscribedPageApp(ROW_TEMPLATE_LIST, RESULT_COUNT))
      await executeQuery([...INVOICE_ROWS])
      await page.goto('/invoices')
      await waitForIslandReady(page, '[data-island="filter-bar"]')
      const count = page.getByTestId('result-count').locator('[data-role="kpi-value"]')
      await expect
        .poll(() => listClients(page, 'catalogue'))
        .toEqual(['Ada Lovelace', 'Grace Hopper'])
      await expect(count).toHaveText('2')

      // A mark on this document: a navigation, even to the same address, would
      // load a new one without it
      await page.evaluate(() => {
        ;(window as unknown as { __sameDocument?: boolean }).__sameDocument = true
      })

      // WHEN: the reader lifts the `status is paid` chip
      await page
        .getByTestId('bar')
        .locator('[data-filter-chip]')
        .getByRole('button', { name: 'Remove Status filter' })
        .click()

      // THEN: the catalogue widens to all four invoices and the count reads 4
      await expect
        .poll(() => listClients(page, 'catalogue'))
        .toEqual(['Ada Lovelace', 'Grace Hopper', 'Alan Turing', 'Katherine Johnson'])
      await expect(count).toHaveText('4')

      // THEN: the page never left: same address, same document
      await expect(page).toHaveURL(/\/invoices$/)
      expect(
        await page.evaluate(
          () => (window as unknown as { __sameDocument?: boolean }).__sameDocument === true
        )
      ).toBe(true)
    }
  )

  // ==========================================================================
  // Relative dates and mistyped values on the row-template list (036, 037)
  //
  // The server reads the channel's conditions into the list's own filter, and they come from the
  // page address. It resolves the relative-date tokens an author writes for "due from today"
  // (`$today`, `$now-1h`), the ones the records API resolves in its `filter` parameter, and refuses
  // every other `$` value.
  //
  // A condition whose value the column cannot hold (a word compared with a number, `contains` on a
  // number) matches no record: the page answers, the list is empty, and no database text is
  // anywhere in the document. A well-typed condition still narrows.
  // ==========================================================================

  /** The invoices with the day each one falls due. */
  const DUE_INVOICES_TABLE = {
    ...INVOICES_TABLE,
    fields: [...INVOICES_TABLE.fields, { name: 'due_on', type: 'date' }],
  }

  /** The invoices grid on the bar's channel, as the control a records-API read gives. */
  const DUE_GRID = {
    type: 'table',
    dataSource: { table: 'invoices', bindTo: 'invoices-filter', sharedFilter: {} },
    columns: [{ field: 'client', label: 'Client' }],
    props: { 'data-testid': 'grid' },
  }

  /** A bar over the invoices and their due day, opening on `conditions`, and its subscribers. */
  const dueInvoicesApp = (
    conditions: readonly Record<string, string>[],
    ...subscribers: readonly Record<string, unknown>[]
  ) => ({
    name: 'kit-filter-bar-relative-dates-app',
    tables: [DUE_INVOICES_TABLE],
    pages: [
      {
        id: 'invoices',
        name: 'invoices',
        path: '/invoices',
        meta: {
          lang: 'en-US',
          title: 'Invoices',
          description: 'Invoices by the day they fall due',
        },
        components: [
          {
            ...BAR,
            fields: [...BAR_FIELDS, { name: 'due_on', label: 'Due on', kind: 'date' }],
            ...(conditions.length > 0 ? { conditions } : {}),
            props: { 'data-testid': 'bar' },
          },
          ...subscribers,
        ],
      },
    ],
  })

  /** What a database's own refusal reads like, on either engine. */
  const DATABASE_ERROR_TEXT =
    /invalid input syntax|operator does not exist|function lower\(|does not exist|SQLSTATE|PostgresError|SQLiteError|syntax error/i

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-FILTER-BAR-036: a bar opening on `$today` narrows the row-template list to the days it names, on first paint and after a chip is lifted, and the address may name the same tokens but no other `$` value',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, browser, startServerWithSchema, executeQuery }) => {
      // GIVEN: a bar opening on `status is paid` and `due on is on or after
      // $today`, the invoices grid as control, and the invoices drawn through
      // a row template on the same channel
      const { url: origin } = await startServerWithSchema(
        dueInvoicesApp(
          [
            { field: 'status', operator: 'eq', value: 'paid' },
            { field: 'due_on', operator: 'gte', value: '$today' },
          ],
          DUE_GRID,
          ROW_TEMPLATE_LIST
        )
      )
      await executeQuery([...dueInvoiceRows()])

      // WHEN: the page is served, before any script runs
      const served = await servedCatalogue(browser, origin, '/invoices')

      // THEN: the list the server drew holds the one paid invoice due from
      // today, not the paid one already past nor the two due ones
      expect(served.status).toBe(200)
      expect(served.clients).toEqual(['Ada Lovelace'])

      // WHEN: the page is opened in a browser
      await page.goto('/invoices')
      await waitForIslandReady(page, '[data-island="filter-bar"]')

      // THEN (control): the grid, read through the records API, keeps Ada alone
      await expect.poll(() => clientsIn(page)).toEqual(['Ada Lovelace'])

      // THEN: so does the catalogue
      await expect.poll(() => listClients(page, 'catalogue')).toEqual(['Ada Lovelace'])

      // WHEN: the reader lifts the `status is paid` chip, keeping the date
      await page
        .getByTestId('bar')
        .locator('[data-filter-chip]')
        .getByRole('button', { name: 'Remove Status filter' })
        .click()

      // THEN: the catalogue widens to every invoice due from today, and no further
      await expect
        .poll(() => listClients(page, 'catalogue'))
        .toEqual(['Ada Lovelace', 'Alan Turing'])

      // WHEN: the address carries an offset token, as a mirrored bar writes it
      const fromFortnight = await servedCatalogue(
        browser,
        origin,
        invoicesAt({
          filter: JSON.stringify({
            and: [{ field: 'due_on', operator: 'greaterThanOrEqual', value: '$today-15d' }],
          }),
        })
      )

      // THEN: the list keeps the invoices due from fifteen days ago on
      expect(fromFortnight.status).toBe(200)
      expect(fromFortnight.clients).toEqual(['Ada Lovelace', 'Grace Hopper', 'Alan Turing'])

      // WHEN: the address names a `$` value that is no relative date
      const templated = await servedCatalogue(
        browser,
        origin,
        invoicesAt({
          filter: JSON.stringify({
            and: [{ field: 'client', operator: 'equals', value: '$currentUser.name' }],
          }),
        })
      )

      // THEN: it is still refused, never resolved: the condition does not
      // reach the list, which keeps every invoice as it does for any address
      // expression it cannot read
      expect(templated.status).toBe(200)
      expect(templated.clients).toEqual([
        'Ada Lovelace',
        'Grace Hopper',
        'Alan Turing',
        'Katherine Johnson',
      ])
    }
  )

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-FILTER-BAR-037: a condition from the address whose value the column cannot hold leaves the row-template list empty, the page answering with no database error, while a well-typed condition still narrows',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ browser, startServerWithSchema, executeQuery }) => {
      // GIVEN: a bar over the invoices and the invoices drawn through a row
      // template on its channel, on the default engine (PostgreSQL)
      const { url: origin } = await startServerWithSchema(dueInvoicesApp([], ROW_TEMPLATE_LIST))
      await executeQuery([...dueInvoiceRows()])

      // WHEN: the address compares the amount, a number, with a word
      const wordForNumber = await servedCatalogue(
        browser,
        origin,
        invoicesAt({ '@gt:amount': 'abc' })
      )

      // THEN: the page answers, the list shows no invoice, and nothing of the
      // database's refusal is in the document
      expect(wordForNumber.status).toBe(200)
      expect(wordForNumber.html).toContain('data-island="filter-bar"')
      expect(wordForNumber.clients).toEqual([])
      expect(wordForNumber.html).not.toMatch(DATABASE_ERROR_TEXT)

      // WHEN: the address asks for the invoices whose id, a number, contains a text
      const textOnNumber = await servedCatalogue(
        browser,
        origin,
        invoicesAt({
          filter: JSON.stringify({ and: [{ field: 'id', operator: 'contains', value: '1' }] }),
        })
      )

      // THEN: the same: an answered page, an empty list, no database text
      expect(textOnNumber.status).toBe(200)
      expect(textOnNumber.html).toContain('data-island="filter-bar"')
      expect(textOnNumber.clients).toEqual([])
      expect(textOnNumber.html).not.toMatch(DATABASE_ERROR_TEXT)

      // WHEN (control): the address compares the amount with a number
      const wellTyped = await servedCatalogue(browser, origin, invoicesAt({ '@gt:amount': '3000' }))

      // THEN: the list keeps the two invoices above 3000
      expect(wellTyped.status).toBe(200)
      expect(wellTyped.clients).toEqual(['Ada Lovelace', 'Alan Turing'])
    }
  )

  test(
    "APP-DESIGN-SYSTEM-COMPONENT-FILTER-BAR-040: a condition on `$today` read from the page address names the instance's day, so in Paris at 00:30 the list follows the 25th and not the server's UTC 24th",
    { tag: ['@spec', '@domain:design-system'] },
    async ({ browser, startServerWithSchema, executeQuery }) => {
      // GIVEN: an instance in Paris whose clock reads 23:30 UTC on Tuesday
      // 24 November 2026 — already 00:30 on Wednesday the 25th in Paris — and
      // the invoices drawn through a row template on the bar's channel: one
      // due on the 25th, one due on the 24th. The zone is latched at boot, so
      // this server is spawned.
      const { url: origin } = await startServerWithSchema(dueInvoicesApp([], ROW_TEMPLATE_LIST), {
        mode: 'spawn',
        env: { SOVRIUM_DEV_CLOCK: '2026-11-24T23:30:00Z', SOVRIUM_TIMEZONE: 'Europe/Paris' },
      })
      await executeQuery([
        "INSERT INTO invoices (client, status, amount, due_on) VALUES ('Ada Lovelace', 'paid', 4120, '2026-11-25')",
        "INSERT INTO invoices (client, status, amount, due_on) VALUES ('Grace Hopper', 'paid', 890, '2026-11-24')",
      ])

      // WHEN: the address asks for the invoices due today, as a mirrored bar writes it
      const dueToday = await servedCatalogue(
        browser,
        origin,
        invoicesAt({
          filter: JSON.stringify({
            and: [{ field: 'due_on', operator: 'equals', value: '$today' }],
          }),
        })
      )

      // THEN: the list holds the invoice due on the 25th, the Paris day, and
      // not the one due on the 24th, which is only the UTC day
      expect(dueToday.status).toBe(200)
      expect(dueToday.clients).toEqual(['Ada Lovelace'])

      // WHEN: the address asks for the invoices due before today
      const overdue = await servedCatalogue(
        browser,
        origin,
        invoicesAt({
          filter: JSON.stringify({
            and: [{ field: 'due_on', operator: 'lessThan', value: '$today' }],
          }),
        })
      )

      // THEN: the invoice due on the 24th is already overdue in Paris
      expect(overdue.status).toBe(200)
      expect(overdue.clients).toEqual(['Grace Hopper'])
    }
  )
})

// ============================================================================
// The bar on the shadcn/ui anatomy (APP-DESIGN-SYSTEM-COMPONENT-FILTER-BAR-013 … -015)
//
// The bar is drawn as the toolbar of shadcn/ui's data-table example: each condition a faceted
// filter, the add control an outline button that opens a popover.
// ============================================================================

/** The popover surface role. */
const POPOVER = ['--color-popover', '--popover'] as const

test.describe('US-DESIGN-SYSTEM-COMPONENT-TYPES-DATA-FILTER-BAR: the shadcn/ui anatomy', () => {
  test(
    "APP-DESIGN-SYSTEM-COMPONENT-FILTER-BAR-013: should draw each condition as a faceted filter of shadcn/ui's data-table toolbar",
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: A bar opening on `status is paid`
      await startServerWithSchema(
        buildApp({ ...BAR, conditions: [{ field: 'status', operator: 'eq', value: 'paid' }] })
      )
      await executeQuery(INVOICE_ROWS)

      // WHEN: The page is opened and the bar has mounted
      await page.goto('/invoices')
      await waitForIslandReady(page, '[data-island="filter-bar"]')
      const condition = page
        .getByTestId('bar')
        .locator('[data-filter-chip][data-slot="filter-bar-condition"]')

      // THEN: The condition is one faceted filter, led by the field's label
      await expect(condition).toHaveCount(1)
      await expect(condition).toContainText('Status')

      // AND: a separator parts the label from the operator and value, which sit
      // in a secondary badge
      await expect(condition.locator('[data-slot="separator"]')).toHaveCount(1)
      const value = condition.locator('[data-slot="badge"]')
      await expect(value).toHaveAttribute('data-variant', 'secondary')
      await expect(value).toContainText('Paid')

      // AND: the remove control is a ghost icon button with a glyph, named for
      // the condition it lifts
      const remove = condition.getByRole('button', { name: 'Remove Status filter' })
      await expect(remove).toHaveAttribute('data-slot', 'button')
      await expect(remove).toHaveAttribute('data-variant', 'ghost')
      await expect(remove.locator('svg')).toBeVisible()

      // AND: lifting it still widens the grid
      await remove.click()
      await expect.poll(() => clientsIn(page)).toHaveLength(4)
    }
  )

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-FILTER-BAR-014: should draw the add control as an outline button with a plus glyph that opens the builder in a popover',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: A bar with no opening condition
      await startServerWithSchema(buildApp(BAR))
      await executeQuery(INVOICE_ROWS)
      await page.goto('/invoices')
      await waitForIslandReady(page, '[data-island="filter-bar"]')
      const bar = page.getByTestId('bar')

      // THEN: the add control is an outline small button with a glyph
      const add = bar.getByRole('button', { name: 'Add filter' })
      await expect(add).toHaveAttribute('data-slot', 'button')
      await expect(add).toHaveAttribute('data-variant', 'outline')
      await expect(add).toHaveAttribute('data-size', 'sm')
      await expect(add.locator('svg')).toBeVisible()

      // WHEN: the reader opens it
      await add.click()

      // THEN: the builder opens in a popover surface inside the bar, offering
      // the declared fields
      await expect(add).toHaveAttribute('aria-expanded', 'true')
      const popover = bar.locator('[data-slot="popover-content"]')
      await expect(popover).toBeVisible()
      await expectTokenBound(popover, 'background-color', POPOVER)
      await expect(popover.locator('[data-filter-field-option]')).toHaveCount(3)
    }
  )

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-FILTER-BAR-015: should close the condition builder on Escape and hand focus back to the add control',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: A bar whose builder the reader has opened
      await startServerWithSchema(buildApp(BAR))
      await executeQuery(INVOICE_ROWS)
      await page.goto('/invoices')
      await waitForIslandReady(page, '[data-island="filter-bar"]')
      const bar = page.getByTestId('bar')
      const add = bar.getByRole('button', { name: 'Add filter' })
      await add.click()
      await expect(filterRow(bar, 1).getByRole('combobox', { name: 'Field' })).toBeFocused()

      // WHEN: the reader presses Escape
      await page.keyboard.press('Escape')

      // THEN: the builder is gone, the control says so, and focus is back on it
      await expect(bar.locator('[data-filter-row]')).toHaveCount(0)
      await expect(add).toHaveAttribute('aria-expanded', 'false')
      await expect(add).toBeFocused()

      // AND: nothing was added — the grid still shows all four invoices
      await expect.poll(() => clientsIn(page)).toHaveLength(4)
    }
  )
})

// ============================================================================
// Composed data controls (DEC-610): the bar offers a table's fields without restating them, `starts
// with` and `between` beside its other operators, and the address mirror.
// ============================================================================

/**
 * One table whose four fields cover the four kinds a derived field takes:
 * text, a choice with declared options, a number and a date. `total` is
 * readable by admins alone, for the permission criterion.
 */
const ORDERS_TABLE = {
  id: 9,
  name: 'orders',
  fields: [
    { id: 1, name: 'customer', type: 'single-line-text' },
    {
      id: 2,
      name: 'stage',
      type: 'single-select',
      options: [{ value: 'new' }, { value: 'paid' }],
    },
    { id: 3, name: 'total', type: 'number' },
    { id: 4, name: 'placed', type: 'date' },
  ],
  permissions: { fields: [{ field: 'total', read: ['admin'] }] },
} as const

const ordersApp = (bar: Record<string, unknown>) =>
  ({
    name: 'filter-bar-fields-from-app',
    auth: { strategies: [{ type: 'emailAndPassword' }] },
    tables: [ORDERS_TABLE],
    pages: [
      {
        name: 'orders',
        path: '/orders',
        meta: { lang: 'en-GB', title: 'Orders', description: 'Orders narrowed by a bar' },
        components: [
          { ...bar, props: { 'data-testid': 'bar' } },
          {
            type: 'table',
            props: { 'data-testid': 'orders-grid' },
            dataSource: { table: 'orders', bindTo: 'orders-filter', sharedFilter: {} },
            columns: [{ field: 'customer', label: 'Customer' }],
          },
        ],
      },
    ],
  }) as const

const ORDERS_ADMIN = { email: 'owner@orders.test', password: 'OwnerPass123!', name: 'Owner' }
const ORDERS_MEMBER = { email: 'clerk@orders.test', password: 'ClerkPass123!', name: 'Clerk' }

/** The `data-filter-field-option` names the bar's add menu offers, in order. */
const offeredFields = async (page: Page): Promise<(string | null)[]> => {
  const bar = page.getByTestId('bar')
  await openFilterRows(bar)
  return bar
    .locator('[data-filter-field-option]')
    .evaluateAll((els) => els.map((el) => el.getAttribute('data-filter-field-option')))
}

test.describe('US-DESIGN-SYSTEM-COMPONENT-TYPES-DATA-FILTER-BAR: composed data controls', () => {
  test(
    'APP-DESIGN-SYSTEM-COMPONENT-FILTER-BAR-021: `fieldsFrom` offers the declared fields of one table, in declaration order, each with the operators of the kind its type implies',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: a bar deriving its fields from the orders table, read by an admin
      await startServerWithSchema(
        ordersApp({
          type: 'filter-bar',
          publishes: { bindTo: 'orders-filter' },
          fieldsFrom: { table: 'orders' },
        }),
        { adminBootstrap: ORDERS_ADMIN }
      )
      await signIn({ email: ORDERS_ADMIN.email, password: ORDERS_ADMIN.password })
      await page.goto('/orders')
      await waitForIslandReady(page, '[data-island="filter-bar"]')

      // WHEN: the reader opens the add menu
      const offered = await offeredFields(page)

      // THEN: the menu lists the table's four fields, in the order the table
      // declares them — no system column, nothing written by hand
      expect(offered).toEqual(['customer', 'stage', 'total', 'placed'])

      // AND: each field's operators follow its type. A choice field offers the
      // selection subset, a number the comparisons and no `contains`
      const bar = page.getByTestId('bar')
      const operatorsOf = async (field: string) => {
        await bar.locator('[data-filter-field-select]').last().selectOption(field)
        return bar
          .locator('[data-filter-operator-option]')
          .evaluateAll((els) => els.map((el) => el.getAttribute('data-filter-operator-option')))
      }
      expect(await operatorsOf('stage')).toEqual(['eq', 'neq', 'in'])
      const numberOperators = await operatorsOf('total')
      expect(numberOperators).toContain('gt')
      expect(numberOperators).not.toContain('contains')
    }
  )

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-FILTER-BAR-022: `fieldsFrom` leaves out a field its reader may not read, and its name never reaches the page',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema, signUp, signIn }) => {
      // GIVEN: the same bar, read by a member — `total` is readable by admins
      // alone
      await startServerWithSchema(
        ordersApp({
          type: 'filter-bar',
          publishes: { bindTo: 'orders-filter' },
          fieldsFrom: { table: 'orders' },
        }),
        { adminBootstrap: ORDERS_ADMIN }
      )
      await signUp(ORDERS_MEMBER)
      await signIn({ email: ORDERS_MEMBER.email, password: ORDERS_MEMBER.password })

      // WHEN: the member opens the page and the add menu
      const html = await (await page.request.get('/orders')).text()
      await page.goto('/orders')
      await waitForIslandReady(page, '[data-island="filter-bar"]')
      const offered = await offeredFields(page)

      // THEN: the three fields she may read are offered and `total` is not —
      // neither in the menu nor anywhere in the served document, so the bar
      // cannot become a way to learn a column she was not granted
      expect(offered).toEqual(['customer', 'stage', 'placed'])
      expect(html).not.toContain('"total"')
    }
  )

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-FILTER-BAR-023: a bar declaring both `fields` and `fieldsFrom`, or neither, is refused at boot',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ startServerWithSchema }) => {
      // GIVEN/WHEN: a bar with two answers to "which fields?"
      // THEN: the boot is refused, naming both keys
      await expect(
        startServerWithSchema(
          ordersApp({
            type: 'filter-bar',
            publishes: { bindTo: 'orders-filter' },
            fields: [{ name: 'customer', kind: 'text' }],
            fieldsFrom: { table: 'orders' },
          })
        )
      ).rejects.toThrow(/filter-bar.*fields.*fieldsFrom/is)

      // AND: a bar with no answer at all — a chip list with nothing to offer —
      // is refused the same way
      await expect(
        startServerWithSchema(
          ordersApp({ type: 'filter-bar', publishes: { bindTo: 'orders-filter' } })
        )
      ).rejects.toThrow(/filter-bar.*fields.*fieldsFrom/is)
    }
  )

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-FILTER-BAR-024: a text field offers `starts with`, which keeps the records whose value begins with the text, ignoring case',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: the invoices bar and grid
      await startServerWithSchema(buildApp(BAR))
      await executeQuery(INVOICE_ROWS)
      await page.goto('/invoices')
      await waitForIslandReady(page, '[data-island="filter-bar"]')
      await expect.poll(() => clientsIn(page)).toHaveLength(4)

      // WHEN: the reader adds `client starts with a`
      const bar = page.getByTestId('bar')
      await pickFilterField(bar, 'client')
      await bar.locator('[data-filter-operator-select]').last().selectOption('startsWith')
      await bar.locator('[data-filter-value-input]').last().fill('a')
      await commitFilterRow(bar)

      // THEN: the two clients whose name begins with A remain — `contains`
      // would also keep Grace Hopper and Katherine Johnson
      await expect
        .poll(() => clientsIn(page).then((names) => [...names].sort()))
        .toEqual(['Ada Lovelace', 'Alan Turing'])
    }
  )

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-FILTER-BAR-025: a number field offers `between`, two inputs named From and To, keeping the values from one to the other, both included',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: the invoices bar and grid
      await startServerWithSchema(buildApp(BAR))
      await executeQuery(INVOICE_ROWS)
      await page.goto('/invoices')
      await waitForIslandReady(page, '[data-island="filter-bar"]')
      await expect.poll(() => clientsIn(page)).toHaveLength(4)

      // WHEN: the reader adds `amount between 890 and 3400`
      const bar = page.getByTestId('bar')
      await pickFilterField(bar, 'amount')
      await bar.locator('[data-filter-operator-select]').last().selectOption('between')
      await bar.getByRole('textbox', { name: 'From' }).fill('890')
      await bar.getByRole('textbox', { name: 'To' }).fill('3400')
      await commitFilterRow(bar)

      // THEN: Grace (890) and Alan (3400) remain — the two ends are included,
      // and Ada (4120) and Katherine (210) fall outside
      await expect
        .poll(() => clientsIn(page).then((names) => [...names].sort()))
        .toEqual(['Alan Turing', 'Grace Hopper'])
    }
  )

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-FILTER-BAR-026: with `publishes.url: true` the bar mirrors its conditions in the address, and a reload opens with the same chips and the same narrowing',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: the invoices bar with the address mirror on
      await startServerWithSchema(
        buildApp({ ...BAR, publishes: { bindTo: 'invoices-filter', url: true } })
      )
      await executeQuery(INVOICE_ROWS)
      await page.goto('/invoices')
      await waitForIslandReady(page, '[data-island="filter-bar"]')

      // WHEN: the reader adds `amount > 3000`
      const bar = page.getByTestId('bar')
      await pickFilterField(bar, 'amount')
      await bar.locator('[data-filter-operator-select]').last().selectOption('gt')
      await bar.locator('[data-filter-value-input]').last().fill('3000')
      await commitFilterRow(bar)

      // THEN: the address carries the bar's expression under its channel
      await expect(page).toHaveURL(/[?&]invoices-filter\.filter=/)

      // WHEN: the page is reloaded
      await page.reload()
      await waitForIslandReady(page, '[data-island="filter-bar"]')

      // THEN: the chip is back and the grid opens on the two invoices over 3000
      await expect(bar.locator('[data-filter-chip]')).toHaveCount(1)
      await expect
        .poll(() => clientsIn(page).then((names) => [...names].sort()))
        .toEqual(['Ada Lovelace', 'Alan Turing'])
    }
  )
})

// ============================================================================
// A records toolbar filters by a link and by a window of days.
//
// An operator reading site visits asks the toolbar's Add filter for "which client" and "this past
// week": the bar offers a many-to-one link as a choice among the related records BY NAME, with `is
// any of`, and a date as `is within` one of three windows counted from now.
// ============================================================================

const SITE_VISITS_APP = {
  name: 'filter-bar-site-visits-app',
  tables: [
    {
      id: 21,
      name: 'clients',
      permissions: { read: 'all' },
      fields: [{ id: 1, name: 'name', type: 'single-line-text' }],
    },
    {
      id: 22,
      name: 'site_visits',
      permissions: { read: 'all' },
      fields: [
        { id: 1, name: 'subject', type: 'single-line-text' },
        {
          id: 2,
          name: 'client',
          type: 'relationship',
          relatedTable: 'clients',
          relationType: 'many-to-one',
          displayField: 'name',
        },
        { id: 3, name: 'visited_on', type: 'date' },
      ],
    },
  ],
  pages: [
    {
      name: 'site-visits',
      path: '/site-visits',
      meta: { lang: 'en-GB', title: 'Site visits', description: 'Every visit, by client' },
      components: [
        {
          type: 'filter-bar',
          props: { 'data-testid': 'bar' },
          publishes: { bindTo: 'visits-filter' },
          fieldsFrom: { table: 'site_visits' },
        },
        {
          type: 'table',
          props: { 'data-testid': 'visits-grid' },
          dataSource: { table: 'site_visits', bindTo: 'visits-filter', sharedFilter: {} },
          columns: [{ field: 'subject', label: 'Visit' }],
        },
      ],
    },
  ],
} as const

/** Three clients, and four visits around Wednesday 14 October 2026. */
const SITE_VISIT_ROWS = [
  "INSERT INTO clients (name) VALUES ('Maison Leclerc'), ('Atelier Brun'), ('Valbrume town hall')",
  `INSERT INTO site_visits (subject, client, visited_on) VALUES
     ('Kitchen survey', 1, '2026-10-10'),
     ('Workshop handover', 2, '2026-09-25'),
     ('Ramp inspection', 3, '2026-10-18'),
     ('Roof estimate', 1, '2026-08-03')`,
]

const visitsIn = (page: Page) =>
  recordNamesIn(page, 'visits-grid').then((names) => [...names].sort())

test.describe('US-DESIGN-SYSTEM-COMPONENT-TYPES-DATA-FILTER-BAR: a link and a window of days (lowest priority)', () => {
  test(
    'APP-DESIGN-SYSTEM-COMPONENT-FILTER-BAR-027: `fieldsFrom` offers a many-to-one link with `is any of` over the related records by name, and applying it narrows the grid to that record’s rows',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: site visits for three clients, under a bar deriving its fields
      await startServerWithSchema(SITE_VISITS_APP)
      await executeQuery(SITE_VISIT_ROWS)
      await page.goto('/site-visits')
      await waitForIslandReady(page, '[data-island="filter-bar"]')
      await expect.poll(() => visitsIn(page)).toHaveLength(4)

      // WHEN: the reader opens Add filter and picks the Client link
      const bar = page.getByTestId('bar')
      await pickFilterField(bar, 'client')

      // THEN: the link offers `is any of`
      const anyOf = bar.locator('[data-filter-operator-option="in"]')
      await expect(anyOf).toHaveText('is any of')
      await bar.locator('[data-filter-operator-select]').last().selectOption('in')

      // AND: its choices are the clients by name, never their ids
      const value = bar.locator('[data-filter-value-input]')
      const choices = (await value.locator('option').allTextContents())
        .map((text) => text.trim())
        .filter((text) => text !== '—')
      expect([...choices].sort()).toEqual(['Atelier Brun', 'Maison Leclerc', 'Valbrume town hall'])

      // WHEN: the reader keeps Maison Leclerc and applies
      await value.selectOption({ label: 'Maison Leclerc' })
      await commitFilterRow(bar)

      // THEN: the grid keeps that client's two visits, and the chip names her
      await expect.poll(() => visitsIn(page)).toEqual(['Kitchen survey', 'Roof estimate'])
      await expect(bar.locator('[data-filter-chip]')).toContainText('Maison Leclerc')
    }
  )

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-FILTER-BAR-028: a date field offers `is within` the last 7 days, the last 30 days or the next 7 days, counted from now, and applying it narrows the grid',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: the same visits, read on Wednesday 14 October 2026
      await page.clock.setFixedTime(new Date('2026-10-14T10:00:00Z'))
      await startServerWithSchema(SITE_VISITS_APP)
      await executeQuery(SITE_VISIT_ROWS)
      await page.goto('/site-visits')
      await waitForIslandReady(page, '[data-island="filter-bar"]')
      await expect.poll(() => visitsIn(page)).toHaveLength(4)

      // WHEN: the reader adds a filter on the visit date
      const bar = page.getByTestId('bar')
      const within = async (window: string): Promise<void> => {
        await pickFilterField(bar, 'visited_on')
        const operator = bar.locator('[data-filter-operator-option="within"]')
        await expect(operator).toHaveText('is within')
        await bar.locator('[data-filter-operator-select]').last().selectOption('within')
        await bar.locator('[data-filter-value-input]').last().selectOption({ label: window })
        await commitFilterRow(bar)
      }

      // THEN: the window offers exactly the three spans, in reading order
      await pickFilterField(bar, 'visited_on')
      await bar.locator('[data-filter-operator-select]').last().selectOption('within')
      const windows = (await bar.locator('[data-filter-value-input] option').allTextContents())
        .map((text) => text.trim())
        .filter((text) => text !== '—')
      expect(windows).toEqual(['the last 7 days', 'the last 30 days', 'the next 7 days'])
      await page.keyboard.press('Escape')

      // WHEN: the last 7 days are applied
      await within('the last 7 days')

      // THEN: only the visit four days ago remains
      await expect.poll(() => visitsIn(page)).toEqual(['Kitchen survey'])

      // WHEN: the reader swaps it for the next 7 days
      await bar
        .locator('[data-filter-chip]')
        .getByRole('button', { name: /remove/i })
        .click()
      await within('the next 7 days')

      // THEN: only the coming inspection remains
      await expect.poll(() => visitsIn(page)).toEqual(['Ramp inspection'])
    }
  )
})

// ── Online / Offline, from app-wide presence ─────────────────────
//
// A directory's "Online" choice lists only the people connected right now. The
// bar's `online` key draws an Online / Offline choice (two radios) and
// publishes `{ field: online, operator: eq, value }` beside its other
// conditions; the subscriber is the user directory, whose rows carry the
// `online` fact `auth.presence` keeps, polled so people move as they come and
// go. Presence is shown only to the roles `visibleTo` names: anyone else gets
// no choice, and the directory answers a condition on `online` with no one.

const PRESENCE_PASSWORD = 'StudioPresence2026!'
const PEOPLE = {
  lea: { email: 'lea.garnier@studio.example', password: PRESENCE_PASSWORD, name: 'Léa Garnier' },
  theo: { email: 'theo.lemaire@studio.example', password: PRESENCE_PASSWORD, name: 'Théo Lemaire' },
  hugo: { email: 'hugo.renaud@studio.example', password: PRESENCE_PASSWORD, name: 'Hugo Renaud' },
}

/** A studio whose members see who is online, with a people page filtered by it. */
const PEOPLE_APP = {
  name: 'studio-people',
  auth: {
    strategies: [{ type: 'emailAndPassword' as const }],
    presence: { visibleTo: ['admin', 'member'] },
  },
  pages: [
    {
      id: 'people',
      name: 'people',
      path: '/people',
      meta: { lang: 'en-US', title: 'People', description: 'Who is in the studio' },
      components: [
        {
          type: 'filter-bar',
          publishes: { bindTo: 'people-filter' },
          online: { onlineLabel: 'Online', offlineLabel: 'Offline' },
          props: { 'data-testid': 'people-bar' },
        },
        {
          type: 'table',
          dataSource: {
            system: {
              endpoint: '/api/users/directory',
              rowsKey: 'users',
              idKey: 'id',
              bindTo: 'people-filter',
              sharedFilter: {},
              pollIntervalMs: 1000,
            },
          },
          columns: [{ field: 'name', label: 'Name' }],
          props: { 'data-testid': 'people-grid' },
        },
      ],
    },
  ],
} as unknown as Parameters<ServerFixtures['startServerWithSchema']>[0]

/** The names listed in the people grid, sorted. */
const peopleIn = async (page: Page): Promise<readonly string[]> =>
  (await page.getByTestId('people-grid').getByRole('row').allTextContents())
    .map((text) => text.trim())
    .filter((text) => Object.values(PEOPLE).some((person) => person.name === text))
    .sort()

/** The directory's answer to "who is online", as the caller reads it. */
const onlineAsSeenBy = (request: APIRequestContext) =>
  request.get(
    `/api/users/directory?filter=${encodeURIComponent(
      JSON.stringify({ and: [{ field: 'online', operator: 'eq', value: 'true' }] })
    )}`
  )

/** Another person's browser on the same server, signed in as `credentials`. */
const openStudio = async (
  browser: Browser,
  page: Page,
  credentials: { readonly email: string; readonly password: string }
): Promise<BrowserContext> => {
  const context = await browser.newContext({ baseURL: new URL(page.url()).origin })
  const signedIn = await context.request.post('/api/auth/sign-in/email', {
    data: { email: credentials.email, password: credentials.password, rememberMe: false },
  })
  expect(signedIn.status()).toBe(200)
  return context
}

/** Every fixture a test receives. */
type TestFixtures = Parameters<Parameters<typeof test>[2]>[0]

/** What the presence bodies need from the test. */
type PresenceFixtures = Pick<
  TestFixtures,
  'page' | 'browser' | 'startServerWithSchema' | 'createAuthenticatedMember'
>

/** What the audience body needs besides: the caller's own requests and a viewer. */
type AudienceFixtures = PresenceFixtures &
  Pick<TestFixtures, 'request' | 'createAuthenticatedViewer'>

/** The body of APP-DESIGN-SYSTEM-COMPONENT-FILTER-BAR-029, walked by its @spec and the regression. */
async function expectOnlineChoice({
  page,
  browser,
  startServerWithSchema,
  createAuthenticatedMember,
}: PresenceFixtures) {
  // GIVEN: Hugo, Théo and Léa are members; Théo has the studio open, Hugo has not
  await startServerWithSchema(PEOPLE_APP)
  await createAuthenticatedMember(PEOPLE.hugo)
  await createAuthenticatedMember(PEOPLE.theo)
  await createAuthenticatedMember(PEOPLE.lea)
  await page.goto('/people')
  const theo = await openStudio(browser, page, PEOPLE.theo)
  await (await theo.newPage()).goto('/people')
  await waitForIslandReady(page, '[data-island="filter-bar"]')
  await expect.poll(() => peopleIn(page)).toEqual(['Hugo Renaud', 'Léa Garnier', 'Théo Lemaire'])

  // WHEN: Léa chooses Online
  const bar = page.getByTestId('people-bar')
  await bar.getByRole('radio', { name: 'Online' }).check()

  // THEN: only the two people with the studio open are listed — Léa and Théo
  await expect.poll(() => peopleIn(page)).toEqual(['Léa Garnier', 'Théo Lemaire'])

  // WHEN: she chooses Offline
  await bar.getByRole('radio', { name: 'Offline' }).check()

  // THEN: only Hugo is listed
  await expect.poll(() => peopleIn(page)).toEqual(['Hugo Renaud'])
  await theo.close()
}

/** The body of APP-DESIGN-SYSTEM-COMPONENT-FILTER-BAR-030, walked by its @spec and the regression. */
async function expectOnlineFollowsPresence({
  page,
  browser,
  startServerWithSchema,
  createAuthenticatedMember,
}: PresenceFixtures) {
  // GIVEN: Léa watches the Online list while Théo is away
  await startServerWithSchema(PEOPLE_APP)
  await createAuthenticatedMember(PEOPLE.theo)
  await createAuthenticatedMember(PEOPLE.lea)
  await page.goto('/people')
  await waitForIslandReady(page, '[data-island="filter-bar"]')
  await page.getByTestId('people-bar').getByRole('radio', { name: 'Online' }).check()
  await expect.poll(() => peopleIn(page)).toEqual(['Léa Garnier'])

  // WHEN: Théo opens the studio
  const theo = await openStudio(browser, page, PEOPLE.theo)
  await (await theo.newPage()).goto('/people')

  // THEN: he joins Léa's list without her doing anything
  await expect
    .poll(() => peopleIn(page), { timeout: 15_000 })
    .toEqual(['Léa Garnier', 'Théo Lemaire'])

  // WHEN: he closes it
  await theo.close()

  // THEN: he leaves the list again
  await expect.poll(() => peopleIn(page), { timeout: 15_000 }).toEqual(['Léa Garnier'])
}

/** The body of APP-DESIGN-SYSTEM-COMPONENT-FILTER-BAR-031, walked by its @spec and the regression. */
async function expectPresenceGated({
  page,
  browser,
  request,
  startServerWithSchema,
  createAuthenticatedMember,
  createAuthenticatedViewer,
}: AudienceFixtures) {
  // GIVEN: Théo, a member, has the studio open
  await startServerWithSchema(PEOPLE_APP)
  await createAuthenticatedMember(PEOPLE.theo)
  await createAuthenticatedMember(PEOPLE.lea)
  await page.goto('/people')
  const theo = await openStudio(browser, page, PEOPLE.theo)
  await (await theo.newPage()).goto('/people')

  // AND: Léa, a member, is offered the choice and is told Théo is online
  // (the positive control the absences below are measured against)
  await waitForIslandReady(page, '[data-island="filter-bar"]')
  await expect(page.getByTestId('people-bar').getByRole('radio', { name: 'Online' })).toBeVisible()
  await expect
    .poll(async () =>
      ((await (await onlineAsSeenBy(request)).json()) as { users: { name: string }[] }).users.map(
        (user) => user.name
      )
    )
    .toContain('Théo Lemaire')

  // WHEN: Hugo, a viewer, opens the same page
  await createAuthenticatedViewer(PEOPLE.hugo)
  await page.goto('/people')
  await waitForIslandReady(page, '[data-island="filter-bar"]')

  // THEN: the Online / Offline choice is not drawn for him
  await expect(page.getByTestId('people-grid').getByRole('table')).toBeVisible()
  await expect(page.getByTestId('people-bar').getByRole('radio')).toHaveCount(0)

  // AND: asking the directory who is online answers no one, not the true set
  const asViewer = await onlineAsSeenBy(request)
  expect(asViewer.status()).toBe(200)
  expect(await asViewer.json()).toEqual({ users: [] })

  // WHEN: a visitor who is not signed in asks the same question
  const visitor = await browser.newContext({ baseURL: new URL(page.url()).origin })

  // THEN: she is refused outright
  expect((await onlineAsSeenBy(visitor.request)).status()).toBe(401)
  await Promise.all([theo.close(), visitor.close()])
}

// ── Online / Offline over a directory larger than one page ──────
//
// The directory answers `?limit=` people. Asked who is (or is not) online, it
// must answer up to `limit` of THOSE people, wherever they sort, not keep the
// online ones among the first `limit` people it read. The studio below holds
// thirty people sorted by name: twenty-three archived members first, then Léa
// and Théo (the 24th and 25th), then five yard hands — so a page of ten never
// reaches Léa or Théo unless the presence condition is applied first.

/** `Archive member 01` … `Archive member 23`: the people who sort before Léa. */
const archived = (index: number): string => `Archive member ${String(index).padStart(2, '0')}`

/** `Yard hand 01` … `Yard hand 05`: the people who sort after Théo. */
const yardHand = (index: number): string => `Yard hand ${String(index).padStart(2, '0')}`

/** Ada, a member who sorts first of everyone in the studio. */
const ADA = { email: 'ada.moreau@studio.example', password: PRESENCE_PASSWORD, name: 'Ada Moreau' }

/**
 * Seed the twenty-eight people of the studio no test signs in as, straight
 * into the account table: twenty-three archived members and five yard hands.
 */
const seedStudioPeople = async (executeQuery: TestFixtures['executeQuery']): Promise<void> => {
  const people = [
    ...Array.from({ length: 23 }, (_, at) => ({
      key: `archive-${at + 1}`,
      name: archived(at + 1),
    })),
    ...Array.from({ length: 5 }, (_, at) => ({ key: `yard-${at + 1}`, name: yardHand(at + 1) })),
  ]
  await executeQuery(
    `INSERT INTO auth.user (id, name, email) VALUES ${people
      .map((person) => `('seeded-${person.key}', '${person.name}', '${person.key}@studio.example')`)
      .join(', ')}`
  )
}

/** The names the directory answers to "who is online" (`true`) or "who is not" (`false`). */
const directoryNames = async (
  request: APIRequestContext,
  online: boolean,
  limit: number
): Promise<readonly string[]> => {
  const filter = JSON.stringify({
    and: [{ field: 'online', operator: 'eq', value: String(online) }],
  })
  const answer = await request.get(
    `/api/users/directory?limit=${limit}&filter=${encodeURIComponent(filter)}`
  )
  expect(answer.status(), await answer.text()).toBe(200)
  return ((await answer.json()) as { users: { name: string }[] }).users.map((user) => user.name)
}

/** What the paged-presence bodies need from the test. */
type PagedPresenceFixtures = PresenceFixtures & Pick<TestFixtures, 'request' | 'executeQuery'>

/** The body of APP-DESIGN-SYSTEM-COMPONENT-FILTER-BAR-032, walked by its @spec and the regression. */
async function expectOnlineBeyondFirstPage({
  page,
  browser,
  request,
  startServerWithSchema,
  createAuthenticatedMember,
  executeQuery,
}: PagedPresenceFixtures) {
  // GIVEN: thirty people; Léa (24th by name) and Théo (25th) have the studio open
  await startServerWithSchema(PEOPLE_APP)
  await seedStudioPeople(executeQuery)
  await createAuthenticatedMember(PEOPLE.theo)
  await createAuthenticatedMember(PEOPLE.lea)
  await page.goto('/people')
  const theo = await openStudio(browser, page, PEOPLE.theo)
  await (await theo.newPage()).goto('/people')

  // AND: the directory's first page of ten people holds neither of them
  // (the control that makes the online answer below discriminating)
  const firstPage = (await (await request.get('/api/users/directory?limit=10')).json()) as {
    users: { name: string }[]
  }
  const firstNames = firstPage.users.map((user) => user.name)
  expect(firstNames).toHaveLength(10)
  expect(firstNames).not.toContain(PEOPLE.lea.name)
  expect(firstNames).not.toContain(PEOPLE.theo.name)

  // WHEN: Léa asks for the people online, ten at most
  // THEN: she is told Léa and Théo, though both sort past the first ten people
  await expect
    .poll(async () => [...(await directoryNames(request, true, 10))].sort())
    .toEqual([PEOPLE.lea.name, PEOPLE.theo.name])
  await theo.close()
}

/** The body of APP-DESIGN-SYSTEM-COMPONENT-FILTER-BAR-033, walked by its @spec and the regression. */
async function expectOfflineFillsLimit({
  page,
  browser,
  request,
  startServerWithSchema,
  createAuthenticatedMember,
  executeQuery,
}: PagedPresenceFixtures) {
  // GIVEN: thirty-one people; Ada, who sorts first, has the studio open, as Léa does
  await startServerWithSchema(PEOPLE_APP)
  await seedStudioPeople(executeQuery)
  await createAuthenticatedMember(PEOPLE.theo)
  await createAuthenticatedMember(ADA)
  await createAuthenticatedMember(PEOPLE.lea)
  await page.goto('/people')
  const ada = await openStudio(browser, page, ADA)
  await (await ada.newPage()).goto('/people')
  await expect
    .poll(async () => (await request.get('/api/users/directory?q=Ada')).json())
    .toEqual({
      users: [expect.objectContaining({ name: ADA.name, online: true })],
    })

  // WHEN: Léa asks for the people who are not online, ten at most
  const offline = await directoryNames(request, false, 10)

  // THEN: she is told ten of them — the first ten archived members — never fewer
  // while more exist, and never Ada, who is online
  expect(offline).toEqual(Array.from({ length: 10 }, (_, at) => archived(at + 1)))
  await ada.close()
}

test.describe('US-DESIGN-SYSTEM-COMPONENT-TYPES-DATA-FILTER-BAR: online, from presence', () => {
  test(
    'APP-DESIGN-SYSTEM-COMPONENT-FILTER-BAR-029: choosing Online lists only the people connected right now, and Offline only the others',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, browser, startServerWithSchema, createAuthenticatedMember }) => {
      // GIVEN: three members, one with the studio open
      // WHEN: Léa chooses Online, then Offline
      // THEN: the list follows the choice
      await expectOnlineChoice({ page, browser, startServerWithSchema, createAuthenticatedMember })
      // The workflow ends on its last assertion, repeated here as the spec's own.
      await expect.poll(() => peopleIn(page)).toEqual(['Hugo Renaud'])
    }
  )

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-FILTER-BAR-030: with Online chosen, a member who connects joins the list and leaves it again when she closes the studio',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, browser, startServerWithSchema, createAuthenticatedMember }) => {
      // GIVEN: Léa watching the Online list while Théo is away
      // WHEN: Théo opens the studio, then closes it
      // THEN: he joins the list, then leaves it
      await expectOnlineFollowsPresence({
        page,
        browser,
        startServerWithSchema,
        createAuthenticatedMember,
      })
      // The workflow ends on its last assertion, repeated here as the spec's own.
      await expect.poll(() => peopleIn(page)).toEqual(['Léa Garnier'])
    }
  )

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-FILTER-BAR-031: a viewer outside presence.visibleTo is offered no Online choice and the directory tells her no one is online, while an anonymous visitor is refused',
    { tag: ['@spec', '@domain:design-system'] },
    async ({
      page,
      browser,
      request,
      startServerWithSchema,
      createAuthenticatedMember,
      createAuthenticatedViewer,
    }) => {
      // GIVEN: Théo online, Léa a member, Hugo a viewer
      // WHEN: each asks who is online
      // THEN: Léa is told, Hugo gets no choice and no one, a visitor 401
      await expectPresenceGated({
        page,
        browser,
        request,
        startServerWithSchema,
        createAuthenticatedMember,
        createAuthenticatedViewer,
      })
      // The workflow ends on its last assertion, repeated here as the spec's own.
      await expect(page.getByTestId('people-bar').getByRole('radio')).toHaveCount(0)
    }
  )

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-FILTER-BAR-032: asked who is online, the directory answers every online person up to its limit, including one who sorts past its first page',
    { tag: ['@spec', '@domain:design-system'] },
    async ({
      page,
      browser,
      request,
      startServerWithSchema,
      createAuthenticatedMember,
      executeQuery,
    }) => {
      // GIVEN: thirty people, of whom the 24th and 25th by name are online
      // WHEN: a member asks the directory who is online, ten at most
      // THEN: both are answered
      await expectOnlineBeyondFirstPage({
        page,
        browser,
        request,
        startServerWithSchema,
        createAuthenticatedMember,
        executeQuery,
      })
      // The workflow ends on Théo leaving; Léa, still on the page, is still answered.
      expect(await directoryNames(request, true, 10)).toContain(PEOPLE.lea.name)
    }
  )

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-FILTER-BAR-033: asked who is not online, the directory answers up to its limit of them, never fewer while more exist, even when an online person sorts first',
    { tag: ['@spec', '@domain:design-system'] },
    async ({
      page,
      browser,
      request,
      startServerWithSchema,
      createAuthenticatedMember,
      executeQuery,
    }) => {
      // GIVEN: thirty-one people, the first of whom by name is online
      // WHEN: a member asks the directory who is not online, ten at most
      // THEN: ten offline people are answered, the online one never among them
      await expectOfflineFillsLimit({
        page,
        browser,
        request,
        startServerWithSchema,
        createAuthenticatedMember,
        executeQuery,
      })
      // The workflow ends on its last assertion, repeated here as the spec's own.
      expect(await directoryNames(request, false, 10)).toHaveLength(10)
    }
  )

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-FILTER-BAR-038: the Add filter popover stays inside a 320 and a 390 pixel wide screen, wherever its button sits in a toolbar',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a toolbar holding a Status button, then the bar, so its Add filter
      // button sits right of the screen's left edge, as an app's toolbar puts it
      const app = buildApp(BAR)
      const [bar, grid] = app.pages[0]!.components
      await startServerWithSchema({
        ...app,
        pages: [
          {
            ...app.pages[0]!,
            components: [
              {
                type: 'container',
                element: 'div',
                props: {
                  role: 'toolbar',
                  'aria-label': 'Invoice controls',
                  className: 'flex flex-wrap items-center gap-2',
                },
                children: [
                  { type: 'button', label: 'Status filter', variant: 'outline', size: 'sm' },
                  bar,
                ],
              },
              grid,
            ],
          },
        ],
      })
      await executeQuery(INVOICE_ROWS)

      for (const width of [320, 390]) {
        // WHEN: the bar is opened on a phone of that width and Add filter is pressed
        await page.setViewportSize({ width, height: 800 })
        await page.goto('/invoices')
        await waitForIslandReady(page, '[data-island="filter-bar"]')
        await page.getByRole('button', { name: 'Add filter' }).click()
        const popover = page.getByRole('dialog', { name: 'Add filter' })
        await expect(popover).toBeVisible()

        // THEN: every edge of the popover is on the screen, and the page does not scroll sideways
        const box = await popover.boundingBox()
        expect(box, `width ${width}`).not.toBeNull()
        expect(box!.x, `left edge at ${width}`).toBeGreaterThanOrEqual(0)
        expect(box!.x + box!.width, `right edge at ${width}`).toBeLessThanOrEqual(width)
        expect(
          await page.evaluate(() => document.documentElement.scrollWidth),
          `page width at ${width}`
        ).toBeLessThanOrEqual(width)
      }
    }
  )

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-FILTER-BAR-039: on an app declaring no design, the Add filter button is drawn 32px high, the height of the other controls of a data-table toolbar, at 1280 and at 390 wide',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: an invoices page declaring no design, whose toolbar holds a
      // small outline button and the bar, as shadcn's data-table toolbar does
      const app = buildApp(BAR)
      const [bar, grid] = app.pages[0]!.components
      await startServerWithSchema({
        ...app,
        pages: [
          {
            ...app.pages[0]!,
            components: [
              {
                type: 'container',
                element: 'div',
                props: {
                  role: 'toolbar',
                  'aria-label': 'Invoice controls',
                  className: 'flex flex-wrap items-center gap-2',
                },
                children: [{ type: 'button', label: 'Export invoices', variant: 'outline' }, bar],
              },
              grid,
            ],
          },
        ],
      })
      await executeQuery(INVOICE_ROWS)

      for (const width of [1280, 390]) {
        // WHEN: the reader opens the invoices at that width
        await page.setViewportSize({ width, height: 800 })
        await page.goto('/invoices')
        await waitForIslandReady(page, '[data-island="filter-bar"]')
        const add = page.getByRole('button', { name: 'Add filter' })
        const exportButton = page.getByRole('button', { name: 'Export invoices' })
        await expect(add).toBeVisible()

        // THEN: Add filter is 32px high — shadcn's data-table toolbar draws its
        // filter buttons at `h-8` — the height of the default button beside it
        const heightOf = async (locator: typeof add): Promise<number> =>
          Math.round((await locator.boundingBox())?.height ?? 0)
        expect(await heightOf(add), `Add filter at ${width}px`).toBe(32)
        expect(await heightOf(exportButton), `the default button at ${width}px`).toBe(32)
      }
    }
  )
})

// ============================================================================
// Conditions built as rows, and the reader's remembered conditions. Every bar builds its conditions
// as rows; the memory is kept on the server for a signed-in reader's account alone.
// ============================================================================

/**
 * Three orders whose stage and total split differently: `stage is paid` keeps
 * Bakery Lumière and Atelier Nord, `total is at least 100` keeps Atelier Nord
 * and Café Sud, both together keep Atelier Nord alone.
 */
const ORDER_ROWS = [
  `INSERT INTO orders (customer, stage, total, placed) VALUES ('Bakery Lumière', 'paid', 40, '2026-11-02')`,
  `INSERT INTO orders (customer, stage, total, placed) VALUES ('Atelier Nord', 'paid', 250, '2026-11-18')`,
  `INSERT INTO orders (customer, stage, total, placed) VALUES ('Café Sud', 'new', 300, '2026-12-01')`,
]

/** The invoices page, with sign-in, for the criteria about a reader's memory. */
const memoryApp = (bar: Record<string, unknown>) => ({
  ...buildApp(bar),
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
})

const MARGOT = { email: 'margot@ledger.test', password: 'MargotPass123!', name: 'Margot Duval' }
const IDRIS = { email: 'idris@ledger.test', password: 'IdrisPass123!', name: 'Idris Okafor' }

/** The applied-condition chips of the bar, in order. */
const chipsOf = (page: Page) => page.getByTestId('bar').locator('[data-filter-chip]')

/** The expression the served document's publisher carries for the invoices channel. */
const servedExpression = async (page: Page, path = '/invoices'): Promise<string> => {
  const html = await (await page.request.get(path)).text()
  return /data-publishes-param="filter"[^>]*value="([^"]*)"/.exec(html)?.[1] ?? ''
}

/**
 * Wait until the page the server draws for the signed-in reader carries
 * `value` in the bar's expression: her change is kept, whatever carried it.
 */
const expectKept = async (page: Page, value: string, path = '/invoices'): Promise<void> => {
  await expect.poll(() => servedExpression(page, path)).toContain(value)
}

/** APP-DESIGN-SYSTEM-COMPONENT-FILTER-BAR-041: it open one row per condition, a named group of a Field select, an Operator select and a value control, and narrow the list once the row is complete */
const expectRowsCriterion041 = async ({
  page,
  startServerWithSchema,
  executeQuery,
}: Pick<TestFixtures, 'page' | 'startServerWithSchema' | 'executeQuery'>) => {
  // GIVEN: the invoices bar over its grid, nothing applied
  await startServerWithSchema(buildApp(BAR))
  await executeQuery(INVOICE_ROWS)
  await page.goto('/invoices')
  await waitForIslandReady(page, '[data-island="filter-bar"]')
  await expect.poll(() => clientsIn(page)).toHaveLength(4)
  const bar = page.getByTestId('bar')

  // WHEN: the reader opens Add filter
  await openFilterRows(bar)

  // THEN: one empty row is drawn, named Condition 1, holding a Field
  // select offering the bar's three fields, an Operator select, and no
  // Apply button: a complete row applies by itself
  const row = filterRow(bar, 1)
  await expect(row).toBeVisible()
  const field = row.getByRole('combobox', { name: 'Field' })
  await expect(field).toBeVisible()
  const offered = await field
    .locator('[data-filter-field-option]')
    .evaluateAll((els) => els.map((el) => el.getAttribute('data-filter-field-option')))
  expect(offered).toEqual(['status', 'amount', 'client'])
  await expect(row.getByRole('combobox', { name: 'Operator' })).toBeVisible()
  await expect(bar.getByRole('button', { name: /^apply$/i })).toHaveCount(0)

  // WHEN: she chooses Client and contains, and types « Ada »
  await field.selectOption('client')
  await row.getByRole('combobox', { name: 'Operator' }).selectOption('contains')
  const value = row.getByRole('textbox', { name: 'Client value' })
  await value.fill('Ada')

  // THEN: nothing narrows while the value is being typed
  expect(await clientsIn(page)).toHaveLength(4)

  // WHEN: she presses Enter
  await value.press('Enter')

  // THEN: the row applies: the grid keeps Ada Lovelace alone, and a chip
  // on the bar says what applies
  await expect.poll(() => clientsIn(page)).toEqual(['Ada Lovelace'])
  await expect(chipsOf(page)).toHaveCount(1)
  await expect(chipsOf(page)).toContainText('Client')
}

/** APP-DESIGN-SYSTEM-COMPONENT-FILTER-BAR-042: it draw the value control the field's kind takes: a select of a choice field's options, a date picker, a number box */
const expectRowsCriterion042 = async ({
  page,
  startServerWithSchema,
  executeQuery,
  signIn,
}: Pick<TestFixtures, 'page' | 'startServerWithSchema' | 'executeQuery' | 'signIn'>) => {
  // GIVEN: a bar deriving its fields from the orders table (a text, a
  // choice, a number and a date field), read by the owner
  await startServerWithSchema(
    ordersApp({
      type: 'filter-bar',
      publishes: { bindTo: 'orders-filter' },
      fieldsFrom: { table: 'orders' },
    }),
    { adminBootstrap: ORDERS_ADMIN }
  )
  await executeQuery(ORDER_ROWS)
  await signIn({ email: ORDERS_ADMIN.email, password: ORDERS_ADMIN.password })
  await page.goto('/orders')
  await waitForIslandReady(page, '[data-island="filter-bar"]')
  const bar = page.getByTestId('bar')
  await openFilterRows(bar)
  const row = filterRow(bar, 1)

  // WHEN: she chooses the choice field Stage
  await row.getByRole('combobox', { name: 'Field' }).selectOption('stage')

  // THEN: the operators are is, is not and is any of, and the value is a
  // select of the stage's options: nothing to type, so no typo filters to
  // nothing
  const operators = await row
    .getByRole('combobox', { name: 'Operator' })
    .locator('[data-filter-operator-option]')
    .evaluateAll((els) => els.map((el) => el.getAttribute('data-filter-operator-option')))
  expect(operators).toEqual(['eq', 'neq', 'in'])
  const stageValue = row.locator('[data-filter-value-input]')
  expect(await stageValue.evaluate((el) => el.tagName)).toBe('SELECT')
  await expect(stageValue.locator('option[value="paid"]')).toHaveCount(1)
  await expect(stageValue.locator('option[value="new"]')).toHaveCount(1)
  await expect(row.getByRole('textbox')).toHaveCount(0)

  // AND: choosing paid narrows the grid to the two paid orders
  await stageValue.selectOption('paid')
  await expect
    .poll(() => recordNamesIn(page, 'orders-grid').then((names) => [...names].sort()))
    .toEqual(['Atelier Nord', 'Bakery Lumière'])

  // WHEN: she switches the row to the date field Placed
  await row.getByRole('combobox', { name: 'Field' }).selectOption('placed')

  // THEN: the value control is a date picker
  await expect(row.locator('[data-filter-value-input]')).toHaveAttribute('type', 'date')

  // WHEN: she switches it to the number field Total
  await row.getByRole('combobox', { name: 'Field' }).selectOption('total')

  // THEN: the value control is a number box
  await expect(row.locator('[data-filter-value-input]')).toHaveAttribute('type', 'number')
}

/** APP-DESIGN-SYSTEM-COMPONENT-FILTER-BAR-043: it narrow by the second row alone once the first is removed, and add an empty row under the last that narrows nothing until complete */
const expectRowsCriterion043 = async ({
  page,
  startServerWithSchema,
  executeQuery,
}: Pick<TestFixtures, 'page' | 'startServerWithSchema' | 'executeQuery'>) => {
  // GIVEN: the invoices bar, and a first row « Status is Paid » applied
  await startServerWithSchema(buildApp(BAR))
  await executeQuery(INVOICE_ROWS)
  await page.goto('/invoices')
  await waitForIslandReady(page, '[data-island="filter-bar"]')
  const bar = page.getByTestId('bar')
  await openFilterRows(bar)
  await fillFilterRow(filterRow(bar, 1), { field: 'status', operator: 'eq', value: 'paid' })
  await expect
    .poll(() => clientsIn(page).then((names) => [...names].sort()))
    .toEqual(['Ada Lovelace', 'Grace Hopper'])

  // WHEN: she presses Add a condition
  await bar.getByRole('button', { name: 'Add a condition' }).click()

  // THEN: an empty second row appears under the first, and the list is
  // unchanged: an incomplete row narrows nothing
  const second = filterRow(bar, 2)
  await expect(second).toBeVisible()
  await expect(second.getByRole('combobox', { name: 'Field' })).toHaveValue('')
  const rows = bar.locator('[data-filter-row]')
  await expect(rows).toHaveCount(2)
  await expect(rows.nth(1)).toHaveAccessibleName('Condition 2')
  await expect
    .poll(() => clientsIn(page).then((names) => [...names].sort()))
    .toEqual(['Ada Lovelace', 'Grace Hopper'])

  // WHEN: she completes it as « Amount is greater than 3000 »
  await fillFilterRow(second, { field: 'amount', operator: 'gt', value: '3000' })

  // THEN: both rows bite: Ada Lovelace alone is paid and over 3000
  await expect.poll(() => clientsIn(page)).toEqual(['Ada Lovelace'])

  // WHEN: she removes the first row
  await filterRow(bar, 1).getByRole('button', { name: 'Remove condition' }).click()

  // THEN: the list is narrowed by the amount alone: Ada Lovelace and Alan
  // Turing, the two invoices over 3000, and one row is left
  await expect
    .poll(() => clientsIn(page).then((names) => [...names].sort()))
    .toEqual(['Ada Lovelace', 'Alan Turing'])
  await expect(rows).toHaveCount(1)
  await expect(chipsOf(page)).toHaveCount(1)
  await expect(chipsOf(page)).toContainText('Amount')
}

/** APP-DESIGN-SYSTEM-COMPONENT-FILTER-BAR-044: it let the reader choose « or » on the second row, widening the list to the records either condition keeps */
const expectRowsCriterion044 = async ({
  page,
  startServerWithSchema,
  executeQuery,
}: Pick<TestFixtures, 'page' | 'startServerWithSchema' | 'executeQuery'>) => {
  // GIVEN: two applied rows, « Status is Paid » and « Amount is greater
  // than 3000 », combined by « and » as the bar opens: Ada Lovelace alone
  await startServerWithSchema(buildApp(BAR))
  await executeQuery(INVOICE_ROWS)
  await page.goto('/invoices')
  await waitForIslandReady(page, '[data-island="filter-bar"]')
  const bar = page.getByTestId('bar')
  await openFilterRows(bar)
  await fillFilterRow(filterRow(bar, 1), { field: 'status', operator: 'eq', value: 'paid' })
  await bar.getByRole('button', { name: 'Add a condition' }).click()
  await fillFilterRow(filterRow(bar, 2), { field: 'amount', operator: 'gt', value: '3000' })
  await expect.poll(() => clientsIn(page)).toEqual(['Ada Lovelace'])

  // THEN: the « and / or » choice sits on the second row, not the first
  await expect(filterRow(bar, 1).getByRole('combobox', { name: 'Combine conditions' })).toHaveCount(
    0
  )
  const combine = filterRow(bar, 2).getByRole('combobox', { name: 'Combine conditions' })
  await expect(combine).toHaveValue('and')

  // WHEN: she chooses « or »
  await combine.selectOption('or')

  // THEN: the list widens to the union: the two paid invoices and Alan
  // Turing, the unpaid one over 3000; Katherine Johnson, neither, stays out
  await expect
    .poll(() => clientsIn(page).then((names) => [...names].sort()))
    .toEqual(['Ada Lovelace', 'Alan Turing', 'Grace Hopper'])
}

/** APP-DESIGN-SYSTEM-COMPONENT-FILTER-BAR-045: it be operable from the keyboard, starting on the first Field select, and announce how many conditions apply after each change */
const expectRowsCriterion045 = async ({
  page,
  startServerWithSchema,
  executeQuery,
}: Pick<TestFixtures, 'page' | 'startServerWithSchema' | 'executeQuery'>) => {
  // GIVEN: the invoices bar, nothing applied
  await startServerWithSchema(buildApp(BAR))
  await executeQuery(INVOICE_ROWS)
  await page.goto('/invoices')
  await waitForIslandReady(page, '[data-island="filter-bar"]')
  const bar = page.getByTestId('bar')
  const add = bar.getByRole('button', { name: 'Add filter' })

  // WHEN: she reaches Add filter and opens it with the keyboard
  await add.focus()
  await page.keyboard.press('Enter')

  // THEN: focus lands on the first row's Field select, and the status line
  // says nothing applies yet
  const row = filterRow(bar, 1)
  await expect(row.getByRole('combobox', { name: 'Field' })).toBeFocused()
  const status = bar.getByRole('status')
  await expect(status).toHaveText('No condition applied')

  // WHEN: she chooses Status and tabs on
  await row.getByRole('combobox', { name: 'Field' }).selectOption('status')
  await page.keyboard.press('Tab')

  // THEN: Tab walks the row in order: the Operator, the value, then the
  // row's Remove condition, then Add a condition, each named
  await expect(row.getByRole('combobox', { name: 'Operator' })).toBeFocused()
  await page.keyboard.press('Tab')
  await expect(row.getByRole('combobox', { name: 'Status value' })).toBeFocused()
  await page.keyboard.press('Tab')
  await expect(row.getByRole('button', { name: 'Remove condition' })).toBeFocused()
  await page.keyboard.press('Tab')
  await expect(bar.getByRole('button', { name: 'Add a condition' })).toBeFocused()

  // WHEN: the row is completed
  await row.getByRole('combobox', { name: 'Status value' }).selectOption('paid')

  // THEN: the status line announces it, politely
  await expect(status).toHaveText('1 condition applied')
  await expect(status).toHaveAttribute('aria-live', 'polite')

  // WHEN: a second row is completed, then the first removed
  await bar.getByRole('button', { name: 'Add a condition' }).click()
  await fillFilterRow(filterRow(bar, 2), { field: 'amount', operator: 'gt', value: '3000' })
  await expect(status).toHaveText('2 conditions applied')
  await filterRow(bar, 1).getByRole('button', { name: 'Remove condition' }).click()

  // THEN: each change is announced
  await expect(status).toHaveText('1 condition applied')

  // WHEN: she presses Escape
  await page.keyboard.press('Escape')

  // THEN: the panel closes and focus is back on Add filter
  await expect(add).toBeFocused()
  await expect(add).toHaveAttribute('aria-expanded', 'false')
}

/** APP-DESIGN-SYSTEM-COMPONENT-FILTER-BAR-046: it hold at most 20 conditions, disabling Add a condition at the twentieth row */
const expectRowsCriterion046 = async ({
  page,
  startServerWithSchema,
  executeQuery,
}: Pick<TestFixtures, 'page' | 'startServerWithSchema' | 'executeQuery'>) => {
  // GIVEN: the invoices bar with its rows panel open on one empty row
  await startServerWithSchema(buildApp(BAR))
  await executeQuery(INVOICE_ROWS)
  await page.goto('/invoices')
  await waitForIslandReady(page, '[data-island="filter-bar"]')
  const bar = page.getByTestId('bar')
  await openFilterRows(bar)
  const addRow = bar.getByRole('button', { name: 'Add a condition' })
  const rows = bar.locator('[data-filter-row]')
  await expect(rows).toHaveCount(1)

  // WHEN: she adds rows until the panel holds nineteen
  for (let drawn = 1; drawn < 19; drawn += 1) await addRow.click()
  await expect(rows).toHaveCount(19)

  // THEN: one more is still offered
  await expect(addRow).toBeEnabled()

  // WHEN: she adds the twentieth
  await addRow.click()

  // THEN: twenty rows are drawn and no twenty-first can be added
  await expect(rows).toHaveCount(20)
  await expect(addRow).toBeDisabled()
}

test.describe('US-DESIGN-SYSTEM-COMPONENT-TYPES-DATA-FILTER-BAR: conditions built as rows', () => {
  test(
    'APP-DESIGN-SYSTEM-COMPONENT-FILTER-BAR-041: should open one row per condition, a named group of a Field select, an Operator select and a value control, and narrow the list once the row is complete',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: the invoices bar over its grid, nothing applied
      // WHEN: the reader opens Add filter
      // THEN: one empty row is drawn, named Condition 1, holding a Field select offering the
      // bar's three fields, an Operator select, and no Apply button: a complete row applies by
      // itself
      await expectRowsCriterion041({ page, startServerWithSchema, executeQuery })
    }
  )

  test(
    "APP-DESIGN-SYSTEM-COMPONENT-FILTER-BAR-042: should draw the value control the field's kind takes: a select of a choice field's options, a date picker, a number box",
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema, executeQuery, signIn }) => {
      // GIVEN: a bar deriving its fields from the orders table (a text, a choice, a number and a
      // date field), read by the owner
      // WHEN: she chooses the choice field Stage
      // THEN: the operators are is, is not and is any of, and the value is a select of the
      // stage's options: nothing to type, so no typo filters to nothing
      await expectRowsCriterion042({ page, startServerWithSchema, executeQuery, signIn })
    }
  )

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-FILTER-BAR-043: should narrow by the second row alone once the first is removed, and add an empty row under the last that narrows nothing until complete',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: the invoices bar, and a first row « Status is Paid » applied
      // WHEN: she presses Add a condition
      // THEN: an empty second row appears under the first, and the list is unchanged: an
      // incomplete row narrows nothing
      await expectRowsCriterion043({ page, startServerWithSchema, executeQuery })
    }
  )

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-FILTER-BAR-044: should let the reader choose « or » on the second row, widening the list to the records either condition keeps',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: two applied rows, « Status is Paid » and « Amount is greater than 3000 », combined
      // by « and » as the bar opens: Ada Lovelace alone
      // WHEN: she chooses « or »
      // THEN: the « and / or » choice sits on the second row, not the first
      await expectRowsCriterion044({ page, startServerWithSchema, executeQuery })
    }
  )

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-FILTER-BAR-045: should be operable from the keyboard, starting on the first Field select, and announce how many conditions apply after each change',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: the invoices bar, nothing applied
      // WHEN: she reaches Add filter and opens it with the keyboard
      // THEN: focus lands on the first row's Field select, and the status line says nothing
      // applies yet
      await expectRowsCriterion045({ page, startServerWithSchema, executeQuery })
    }
  )

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-FILTER-BAR-046: should hold at most 20 conditions, disabling Add a condition at the twentieth row',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: the invoices bar with its rows panel open on one empty row
      // WHEN: she adds rows until the panel holds nineteen
      // THEN: one more is still offered
      await expectRowsCriterion046({ page, startServerWithSchema, executeQuery })
    }
  )
})

/** APP-DESIGN-SYSTEM-COMPONENT-FILTER-BAR-047: it open the page on a signed-in reader’s conditions when she comes back, already in the page as it is served */
const expectRowsCriterion047 = async ({
  page,
  startServerWithSchema,
  executeQuery,
  signUp,
  signIn,
}: Pick<TestFixtures, 'page' | 'startServerWithSchema' | 'executeQuery' | 'signUp' | 'signIn'>) => {
  // GIVEN: Margot, signed in, applies « Status is Paid » on the invoices
  await startServerWithSchema(memoryApp(BAR))
  await executeQuery(INVOICE_ROWS)
  await signUp(MARGOT)
  await signIn({ email: MARGOT.email, password: MARGOT.password })
  await page.goto('/invoices')
  await waitForIslandReady(page, '[data-island="filter-bar"]')
  const bar = page.getByTestId('bar')
  await openFilterRows(bar)
  await fillFilterRow(filterRow(bar, 1), { field: 'status', operator: 'eq', value: 'paid' })
  await expect
    .poll(() => clientsIn(page).then((names) => [...names].sort()))
    .toEqual(['Ada Lovelace', 'Grace Hopper'])
  await expectKept(page, 'paid')

  // WHEN: she leaves, the browser forgets everything it held (cookies and
  // storage), and she signs in again: whatever opens the page now can only
  // come from her account
  await page.goto('/')
  await page.evaluate(() => {
    localStorage.clear()
    sessionStorage.clear()
  })
  await page.context().clearCookies()
  await signIn({ email: MARGOT.email, password: MARGOT.password })

  // THEN: the page as it is served already publishes her condition
  expect(await servedExpression(page)).toContain('paid')

  // AND: opened, it shows her chip and the two paid invoices
  await page.goto('/invoices')
  await waitForIslandReady(page, '[data-island="filter-bar"]')
  await expect(chipsOf(page)).toHaveCount(1)
  await expect(chipsOf(page)).toContainText('Paid')
  await expect
    .poll(() => clientsIn(page).then((names) => [...names].sort()))
    .toEqual(['Ada Lovelace', 'Grace Hopper'])
}

/** APP-DESIGN-SYSTEM-COMPONENT-FILTER-BAR-049: it keep nothing for a signed-out visitor: after the reader signs out the page opens unfiltered, with her values neither in the served page nor in the browser storage */
const expectRowsCriterion049 = async ({
  page,
  startServerWithSchema,
  executeQuery,
  signUp,
  signIn,
  signOut,
}: Pick<
  TestFixtures,
  'page' | 'startServerWithSchema' | 'executeQuery' | 'signUp' | 'signIn' | 'signOut'
>) => {
  // GIVEN: Margot applies « Client contains Lovelace » on a shared computer,
  // and a reload while she is signed in shows it kept (the positive
  // control: there is a memory to leak)
  await startServerWithSchema(memoryApp(BAR))
  await executeQuery(INVOICE_ROWS)
  await signUp(MARGOT)
  await signIn({ email: MARGOT.email, password: MARGOT.password })
  await page.goto('/invoices')
  await waitForIslandReady(page, '[data-island="filter-bar"]')
  const bar = page.getByTestId('bar')
  await openFilterRows(bar)
  await fillFilterRow(filterRow(bar, 1), {
    field: 'client',
    operator: 'contains',
    value: 'Lovelace',
  })
  await expect.poll(() => clientsIn(page)).toEqual(['Ada Lovelace'])
  await expectKept(page, 'Lovelace')
  await page.reload()
  await waitForIslandReady(page, '[data-island="filter-bar"]')
  await expect(chipsOf(page)).toHaveCount(1)

  // WHEN: she signs out, and the next person opens the invoices as a
  // visitor
  await signOut()
  const served = await servedExpression(page)
  await page.goto('/invoices')
  await waitForIslandReady(page, '[data-island="filter-bar"]')

  // THEN: the page opens unfiltered, with no chip
  await expect.poll(() => clientsIn(page)).toHaveLength(4)
  await expect(chipsOf(page)).toHaveCount(0)

  // AND: her value is nowhere the visitor can read: not in the served
  // page's expression, not in the browser's storage
  expect(served).not.toContain('Lovelace')
  const stored = await page.evaluate(() =>
    JSON.stringify({ local: { ...localStorage }, session: { ...sessionStorage } })
  )
  expect(stored).not.toContain('Lovelace')

  // AND: a visitor's own condition is not kept either: applied, then the
  // page opened again, it is gone
  await openFilterRows(bar)
  await fillFilterRow(filterRow(bar, 1), { field: 'status', operator: 'eq', value: 'due' })
  await expect
    .poll(() => clientsIn(page).then((names) => [...names].sort()))
    .toEqual(['Alan Turing', 'Katherine Johnson'])
  await page.goto('/invoices')
  await waitForIslandReady(page, '[data-island="filter-bar"]')
  await expect.poll(() => clientsIn(page)).toHaveLength(4)
  await expect(chipsOf(page)).toHaveCount(0)
}

/** APP-DESIGN-SYSTEM-COMPONENT-FILTER-BAR-050: it open an address carrying conditions on them over the reader’s remembered ones, without replacing what she remembered */
const expectRowsCriterion050 = async ({
  page,
  startServerWithSchema,
  executeQuery,
  signUp,
  signIn,
}: Pick<TestFixtures, 'page' | 'startServerWithSchema' | 'executeQuery' | 'signUp' | 'signIn'>) => {
  // GIVEN: a bar mirroring its conditions in the address, and Margot, who
  // has applied « Status is Paid »
  await startServerWithSchema(
    memoryApp({ ...BAR, publishes: { bindTo: 'invoices-filter', url: true } })
  )
  await executeQuery(INVOICE_ROWS)
  await signUp(MARGOT)
  await signIn({ email: MARGOT.email, password: MARGOT.password })
  await page.goto('/invoices')
  await waitForIslandReady(page, '[data-island="filter-bar"]')
  const bar = page.getByTestId('bar')
  await openFilterRows(bar)
  await fillFilterRow(filterRow(bar, 1), { field: 'status', operator: 'eq', value: 'paid' })
  await expect
    .poll(() => clientsIn(page).then((names) => [...names].sort()))
    .toEqual(['Ada Lovelace', 'Grace Hopper'])

  // WHEN: she follows a colleague's link to the invoices over 3000
  const shared = JSON.stringify({
    and: [{ field: 'amount', operator: 'greaterThan', value: 3000 }],
  })
  await page.goto(`/invoices?invoices-filter.filter=${encodeURIComponent(shared)}`)
  await waitForIslandReady(page, '[data-island="filter-bar"]')

  // THEN: the link wins: the page shows the invoices over 3000, under the
  // link's one chip
  await expect
    .poll(() => clientsIn(page).then((names) => [...names].sort()))
    .toEqual(['Ada Lovelace', 'Alan Turing'])
  await expect(chipsOf(page)).toHaveCount(1)
  await expect(chipsOf(page)).toContainText('Amount')

  // WHEN: she opens the invoices again from their plain address
  await page.goto('/invoices')
  await waitForIslandReady(page, '[data-island="filter-bar"]')

  // THEN: her own condition is still the one remembered: following the
  // link wrote nothing
  await expect(chipsOf(page)).toHaveCount(1)
  await expect(chipsOf(page)).toContainText('Status')
  await expect
    .poll(() => clientsIn(page).then((names) => [...names].sort()))
    .toEqual(['Ada Lovelace', 'Grace Hopper'])
}

/** APP-DESIGN-SYSTEM-COMPONENT-FILTER-BAR-051: it open the list unfiltered for a reader who removed every condition, even one the bar opens with */
const expectRowsCriterion051 = async ({
  page,
  startServerWithSchema,
  executeQuery,
  signUp,
  signIn,
}: Pick<TestFixtures, 'page' | 'startServerWithSchema' | 'executeQuery' | 'signUp' | 'signIn'>) => {
  // GIVEN: a bar opening on « Status is Paid », and Margot signed in
  await startServerWithSchema(
    memoryApp({ ...BAR, conditions: [{ field: 'status', operator: 'eq', value: 'paid' }] })
  )
  await executeQuery(INVOICE_ROWS)
  await signUp(MARGOT)
  await signIn({ email: MARGOT.email, password: MARGOT.password })
  await page.goto('/invoices')
  await waitForIslandReady(page, '[data-island="filter-bar"]')
  await expect
    .poll(() => clientsIn(page).then((names) => [...names].sort()))
    .toEqual(['Ada Lovelace', 'Grace Hopper'])

  // WHEN: she lifts the bar's opening condition
  await page.getByTestId('bar').getByRole('button', { name: 'Remove Status filter' }).click()
  await expect.poll(() => clientsIn(page)).toHaveLength(4)

  // AND: comes back to the page
  await page.goto('/')
  await page.goto('/invoices')
  await waitForIslandReady(page, '[data-island="filter-bar"]')

  // THEN: the list opens unfiltered and no chip is drawn: her emptied set
  // is what she left, and it wins over the bar's opening condition
  await expect(chipsOf(page)).toHaveCount(0)
  await expect.poll(() => clientsIn(page)).toHaveLength(4)
}

/** APP-DESIGN-SYSTEM-COMPONENT-FILTER-BAR-052: it bring back the conditions the bar opens with on Reset filters, and forget the reader’s own on this visit and the next */
const expectRowsCriterion052 = async ({
  page,
  startServerWithSchema,
  executeQuery,
  signUp,
  signIn,
}: Pick<TestFixtures, 'page' | 'startServerWithSchema' | 'executeQuery' | 'signUp' | 'signIn'>) => {
  // GIVEN: a bar opening on « Status is Paid », and Margot, who has added
  // « Amount is greater than 3000 »: Ada Lovelace alone
  await startServerWithSchema(
    memoryApp({ ...BAR, conditions: [{ field: 'status', operator: 'eq', value: 'paid' }] })
  )
  await executeQuery(INVOICE_ROWS)
  await signUp(MARGOT)
  await signIn({ email: MARGOT.email, password: MARGOT.password })
  await page.goto('/invoices')
  await waitForIslandReady(page, '[data-island="filter-bar"]')
  const bar = page.getByTestId('bar')
  await openFilterRows(bar)
  await bar.getByRole('button', { name: 'Add a condition' }).click()
  await fillFilterRow(filterRow(bar, 2), { field: 'amount', operator: 'gt', value: '3000' })
  await expect.poll(() => clientsIn(page)).toEqual(['Ada Lovelace'])

  // WHEN: she presses Reset filters
  await bar.getByRole('button', { name: 'Reset filters' }).click()

  // THEN: the bar is back on its opening condition alone
  await expect
    .poll(() => clientsIn(page).then((names) => [...names].sort()))
    .toEqual(['Ada Lovelace', 'Grace Hopper'])
  await expect(chipsOf(page)).toHaveCount(1)
  await expect(chipsOf(page)).toContainText('Status')

  // WHEN: she comes back
  await page.goto('/')
  await page.goto('/invoices')
  await waitForIslandReady(page, '[data-island="filter-bar"]')

  // THEN: the page opens as the author made it, not on her amount
  await expect(chipsOf(page)).toHaveCount(1)
  await expect(chipsOf(page)).toContainText('Status')
  await expect
    .poll(() => clientsIn(page).then((names) => [...names].sort()))
    .toEqual(['Ada Lovelace', 'Grace Hopper'])
}

/** APP-DESIGN-SYSTEM-COMPONENT-FILTER-BAR-048, as one test and as a regression step */
const expectRowsCriterion048 = async ({
  page,
  startServerWithSchema,
  executeQuery,
  signUp,
  signIn,
  signOut,
}: Pick<
  TestFixtures,
  'page' | 'startServerWithSchema' | 'executeQuery' | 'signUp' | 'signIn' | 'signOut'
>) => {
  // GIVEN: Margot has applied « Status is Paid » and signed out
  await startServerWithSchema(memoryApp(BAR))
  await executeQuery(INVOICE_ROWS)
  await signUp(MARGOT)
  await signIn({ email: MARGOT.email, password: MARGOT.password })
  await page.goto('/invoices')
  await waitForIslandReady(page, '[data-island="filter-bar"]')
  const bar = page.getByTestId('bar')
  await openFilterRows(bar)
  await fillFilterRow(filterRow(bar, 1), { field: 'status', operator: 'eq', value: 'paid' })
  await expect
    .poll(() => clientsIn(page).then((names) => [...names].sort()))
    .toEqual(['Ada Lovelace', 'Grace Hopper'])
  await expectKept(page, 'paid')
  await signOut()

  // WHEN: Idris signs in on the same browser and opens the invoices
  await signUp(IDRIS)
  await signIn({ email: IDRIS.email, password: IDRIS.password })
  await page.goto('/invoices')
  await waitForIslandReady(page, '[data-island="filter-bar"]')

  // THEN: he sees every invoice and no chip: Margot's condition is hers
  await expect.poll(() => clientsIn(page)).toHaveLength(4)
  await expect(chipsOf(page)).toHaveCount(0)

  // WHEN: he applies his own « Amount is greater than 3000 » and signs out,
  // and Margot signs in again
  await openFilterRows(bar)
  await fillFilterRow(filterRow(bar, 1), { field: 'amount', operator: 'gt', value: '3000' })
  await expect
    .poll(() => clientsIn(page).then((names) => [...names].sort()))
    .toEqual(['Ada Lovelace', 'Alan Turing'])
  await expectKept(page, 'greaterThan')
  await signOut()
  await signIn({ email: MARGOT.email, password: MARGOT.password })
  await page.goto('/invoices')
  await waitForIslandReady(page, '[data-island="filter-bar"]')

  // THEN: Margot finds her own condition, untouched by his
  await expect(chipsOf(page)).toHaveCount(1)
  await expect(chipsOf(page)).toContainText('Status')
  await expect
    .poll(() => clientsIn(page).then((names) => [...names].sort()))
    .toEqual(['Ada Lovelace', 'Grace Hopper'])
}

/** APP-DESIGN-SYSTEM-COMPONENT-FILTER-BAR-053, as one test and as a regression step */
const expectRowsCriterion053 = async ({
  page,
  startServerWithSchema,
  executeQuery,
  signUp,
  signIn,
}: Pick<TestFixtures, 'page' | 'startServerWithSchema' | 'executeQuery' | 'signUp' | 'signIn'>) => {
  // GIVEN: the orders, whose total every signed-in reader may read for now
  const { permissions: _adminOnlyTotal, ...openOrders } = ORDERS_TABLE
  const bar = {
    type: 'filter-bar',
    publishes: { bindTo: 'orders-filter' },
    fieldsFrom: { table: 'orders' },
  }
  await startServerWithSchema(
    { ...ordersApp(bar), tables: [openOrders] },
    { adminBootstrap: ORDERS_ADMIN }
  )
  await executeQuery(ORDER_ROWS)
  await signUp(ORDERS_MEMBER)
  await signIn({ email: ORDERS_MEMBER.email, password: ORDERS_MEMBER.password })

  // AND: the clerk applies « Stage is paid » and « Total is at least 100 »:
  // Atelier Nord alone
  await page.goto('/orders')
  await waitForIslandReady(page, '[data-island="filter-bar"]')
  const filter = page.getByTestId('bar')
  await openFilterRows(filter)
  await fillFilterRow(filterRow(filter, 1), { field: 'stage', operator: 'eq', value: 'paid' })
  await filter.getByRole('button', { name: 'Add a condition' }).click()
  await fillFilterRow(filterRow(filter, 2), { field: 'total', operator: 'gte', value: '100' })
  await expect.poll(() => recordNamesIn(page, 'orders-grid')).toEqual(['Atelier Nord'])
  await expectKept(page, 'total', '/orders')

  // WHEN: the app is restarted on the same data with the total readable by
  // admins alone, and the clerk comes back
  await startServerWithSchema(ordersApp(bar), { adminBootstrap: ORDERS_ADMIN })
  await signIn({ email: ORDERS_MEMBER.email, password: ORDERS_MEMBER.password })
  const served = await (await page.request.get('/orders')).text()
  const response = await page.goto('/orders')
  await waitForIslandReady(page, '[data-island="filter-bar"]')

  // THEN: the page answers, with her stage condition still applied: both
  // paid orders
  expect(response?.status()).toBe(200)
  // (a field derived with no label is named by its name, `stage`)
  await expect(chipsOf(page)).toHaveCount(1)
  await expect(chipsOf(page)).toContainText('stage')
  await expect
    .poll(() => recordNamesIn(page, 'orders-grid').then((names) => [...names].sort()))
    .toEqual(['Atelier Nord', 'Bakery Lumière'])

  // AND: the condition on the total is gone without a word, and the field's
  // name is nowhere in the page she was served: dropping it tells her
  // nothing a field that never existed would not
  expect(served).toMatch(/data-publishes-param="filter"[^>]*value="[^"]*paid/)
  expect(served).not.toContain('"total"')
  expect(served).not.toMatch(/data-publishes-param="filter"[^>]*value="[^"]*total/)
  await expect(page.getByRole('alert')).toHaveCount(0)
}

/** APP-DESIGN-SYSTEM-COMPONENT-FILTER-BAR-054: it keep a change only for the reader the page was drawn for, never for another reader signed in since on the same browser */
const expectRowsCriterion054 = async ({
  page,
  startServerWithSchema,
  executeQuery,
  signUp,
  signIn,
  signOut,
}: Pick<
  TestFixtures,
  'page' | 'startServerWithSchema' | 'executeQuery' | 'signUp' | 'signIn' | 'signOut'
>) => {
  // GIVEN: Margot opens the invoices on a shared computer: this page is drawn for her
  await startServerWithSchema(memoryApp(BAR))
  await executeQuery(INVOICE_ROWS)
  await signUp(MARGOT)
  await signIn({ email: MARGOT.email, password: MARGOT.password })
  await page.goto('/invoices')
  await waitForIslandReady(page, '[data-island="filter-bar"]')
  const left = page.getByTestId('bar')

  // AND: without that page being closed, she is signed out and Idris signs in
  // on the same browser, opens the invoices in a page of his own, and keeps
  // « Amount is greater than 3000 » (the positive control: his change is kept)
  await signOut()
  await signUp(IDRIS)
  await signIn({ email: IDRIS.email, password: IDRIS.password })
  const own = await page.context().newPage()
  await own.goto('/invoices')
  await waitForIslandReady(own, '[data-island="filter-bar"]')
  const mine = own.getByTestId('bar')
  await openFilterRows(mine)
  await fillFilterRow(filterRow(mine, 1), { field: 'amount', operator: 'gt', value: '3000' })
  await expectKept(own, 'greaterThan')

  // WHEN: on the page left open from Margot, « Status is Paid » is applied,
  // and that page is done with what it sends for the change
  const settled = page.waitForResponse((response) => response.url().includes('/api/view-state/'))
  await openFilterRows(left)
  await fillFilterRow(filterRow(left, 1), { field: 'status', operator: 'eq', value: 'paid' })
  await settled

  // THEN: Idris's account still keeps his own condition alone: the page
  // drawn for him opens on « Amount », never on the status applied on the
  // page left open from Margot
  expect(await servedExpression(own)).toContain('greaterThan')
  expect(await servedExpression(own)).not.toContain('paid')
  await own.goto('/invoices')
  await waitForIslandReady(own, '[data-island="filter-bar"]')
  await expect(chipsOf(own)).toHaveCount(1)
  await expect(chipsOf(own)).toContainText('Amount')
}

test.describe("US-DESIGN-SYSTEM-COMPONENT-TYPES-DATA-FILTER-BAR: the reader's remembered conditions", () => {
  test(
    'APP-DESIGN-SYSTEM-COMPONENT-FILTER-BAR-047: should open the page on a signed-in reader’s conditions when she comes back, already in the page as it is served',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema, executeQuery, signUp, signIn }) => {
      // GIVEN: Margot, signed in, applies « Status is Paid » on the invoices
      // WHEN: she leaves, the browser forgets everything it held (cookies and storage), and she
      // signs in again: whatever opens the page now can only come from her account
      // THEN: the page as it is served already publishes her condition
      await expectRowsCriterion047({ page, startServerWithSchema, executeQuery, signUp, signIn })
    }
  )

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-FILTER-BAR-048: should open the page for a second reader on her own conditions, never on the first reader’s',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema, executeQuery, signUp, signIn, signOut }) => {
      // GIVEN: Margot has applied « Status is Paid » and signed out
      // WHEN: Idris signs in on the same browser and opens the invoices
      // THEN: he sees every invoice and no chip: Margot's condition is hers
      await expectRowsCriterion048({
        page,
        startServerWithSchema,
        executeQuery,
        signUp,
        signIn,
        signOut,
      })
    }
  )

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-FILTER-BAR-049: should keep nothing for a signed-out visitor: after the reader signs out the page opens unfiltered, with her values neither in the served page nor in the browser storage',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema, executeQuery, signUp, signIn, signOut }) => {
      // GIVEN: Margot applies « Client contains Lovelace » on a shared computer, and a reload
      // while she is signed in shows it kept (the positive control: there is a memory to leak)
      // WHEN: she signs out, and the next person opens the invoices as a visitor
      // THEN: the page opens unfiltered, with no chip
      await expectRowsCriterion049({
        page,
        startServerWithSchema,
        executeQuery,
        signUp,
        signIn,
        signOut,
      })
    }
  )

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-FILTER-BAR-050: should open an address carrying conditions on them over the reader’s remembered ones, without replacing what she remembered',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema, executeQuery, signUp, signIn }) => {
      // GIVEN: a bar mirroring its conditions in the address, and Margot, who has applied «
      // Status is Paid »
      // WHEN: she follows a colleague's link to the invoices over 3000
      // THEN: the link wins: the page shows the invoices over 3000, under the link's one chip
      await expectRowsCriterion050({ page, startServerWithSchema, executeQuery, signUp, signIn })
    }
  )

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-FILTER-BAR-051: should open the list unfiltered for a reader who removed every condition, even one the bar opens with',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema, executeQuery, signUp, signIn }) => {
      // GIVEN: a bar opening on « Status is Paid », and Margot signed in
      // WHEN: she lifts the bar's opening condition
      // THEN: the list opens unfiltered and no chip is drawn: her emptied set is what she left,
      // and it wins over the bar's opening condition
      await expectRowsCriterion051({ page, startServerWithSchema, executeQuery, signUp, signIn })
    }
  )

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-FILTER-BAR-052: should bring back the conditions the bar opens with on Reset filters, and forget the reader’s own on this visit and the next',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema, executeQuery, signUp, signIn }) => {
      // GIVEN: a bar opening on « Status is Paid », and Margot, who has added « Amount is greater
      // than 3000 »: Ada Lovelace alone
      // WHEN: she presses Reset filters
      // THEN: the bar is back on its opening condition alone
      await expectRowsCriterion052({ page, startServerWithSchema, executeQuery, signUp, signIn })
    }
  )

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-FILTER-BAR-053: should drop a remembered condition on a field the reader may no longer read, without an error and without the field’s name in the page, keeping her other conditions',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema, executeQuery, signUp, signIn }) => {
      // GIVEN: the orders, whose total every signed-in reader may read for now
      // WHEN: the app is restarted on the same data with the total readable by
      // THEN: the page answers, with her stage condition still applied: both
      await expectRowsCriterion053({ page, startServerWithSchema, executeQuery, signUp, signIn })
    }
  )

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-FILTER-BAR-054: should keep a change only for the reader the page was drawn for, never for another reader signed in since on the same browser',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema, executeQuery, signUp, signIn, signOut }) => {
      // GIVEN: Margot opens the invoices on a shared computer: this page is drawn for her
      // WHEN: on the page left open from Margot, « Status is Paid » is applied,
      // THEN: Idris's account still keeps his own condition alone: the page
      await expectRowsCriterion054({
        page,
        startServerWithSchema,
        executeQuery,
        signUp,
        signIn,
        signOut,
      })
    }
  )
})
