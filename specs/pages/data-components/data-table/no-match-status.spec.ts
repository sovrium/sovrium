/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import type { AppEncoded } from '@/domain/models/app'
import type { Page, Response } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * E2E specs for the GENERIC `table` **`noMatchMessage`** capability — a
 * query-echoing "no match" status, DISTINCT from the zero-record `emptyMessage`.
 *
 * Source story: docs/user-stories/as-developer/pages/data-components/data-table.md
 *   → US-PAGES-DATA-COMPONENTS-DATA-TABLE-NO-MATCH
 *
 * A grid has two different reasons to show no row, "the dataset is empty (zero records)" and "a
 * search/filter matched nothing", and a reader needs to tell them apart. The optional
 * `noMatchMessage` lets any app say the second one in its own words:
 *
 *   - When a client-side search/filter reduces a NON-empty dataset to zero rows,
 *     render `noMatchMessage` in an `aria-live` `role="status"` region (the correct,
 *     dynamic use of a polite live region — the result of typing is announced).
 *   - A `{query}` token in `noMatchMessage` is substituted with the active search
 *     string, so the no-match status echoes WHAT was searched.
 *   - The zero-record EMPTY state shows `emptyMessage` in a plain cell (NOT a `role="status"`,
 *     NOT a query echo) — the two states stay distinct. When `noMatchMessage` is omitted, a
 *     filtered-to-zero grid falls back to `emptyMessage`.
 *
 * Contract this spec locks (driven by a plain products directory):
 *  1. A search matching no row shows a `role="status"` no-match message that echoes
 *     the query, while the dataset itself is non-empty.
 *  2. The no-match status is DISTINCT from the empty state: a genuinely empty dataset
 *     (zero records) shows `emptyMessage` in a plain cell — no `role="status"`, no echo.
 *  3. The no-match status is transient: clearing the search dismisses it and restores
 *     the rows.
 */

const noMatchApp = {
  name: 'data-table-no-match-app',
  tables: [
    {
      name: 'products',
      fields: [{ name: 'name', type: 'single-line-text' }],
      permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
    },
  ],
  pages: [
    {
      id: 'products',
      name: 'products',
      path: '/products',
      meta: { lang: 'fr-FR', title: 'Produits', description: 'Products directory' },
      components: [
        // The search box is a page component publishing its query on the
        // `products` channel the grid subscribes to.
        {
          type: 'search-input',
          placeholder: 'Rechercher un produit',
          publishes: { bindTo: 'products', param: 'q' },
        },
        {
          type: 'table',
          dataSource: { table: 'products', bindTo: 'products', sharedFilter: {} },
          columns: [{ field: 'name', label: 'Produit' }],
          // Two distinct messages: the calm zero-record empty state, and the
          // query-echoing no-match status (the `{query}` token is replaced with
          // the live search string).
          emptyMessage: 'Aucun produit pour le moment',
          noMatchMessage: 'Aucun produit ne correspond à « {query} »',
        },
      ],
    },
  ],
} as const

const PRODUCT_ROWS = [
  "INSERT INTO products (name) VALUES ('Widget')",
  "INSERT INTO products (name) VALUES ('Gadget')",
]

test.describe('US-PAGES-DATA-COMPONENTS-DATA-TABLE-NO-MATCH: query-echoing no-match status', () => {
  test(
    'APP-PAGES-DATATABLE-NO-MATCH-001: a search matching no row shows a role="status" no-match message that echoes the query (dataset non-empty)',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a non-empty products grid with a search box + a noMatchMessage
      await startServerWithSchema(noMatchApp)
      await executeQuery(PRODUCT_ROWS)
      await page.goto('/products')
      await expect(page.getByRole('table')).toBeVisible()
      await expect(page.getByRole('cell', { name: 'Widget' })).toBeVisible()

      // WHEN: the user types a substring matching no product
      await page.getByRole('searchbox', { name: 'Rechercher un produit' }).fill('zzz-nothing')

      // THEN: a polite live-region no-match status appears, echoing the query.
      const noMatch = page.getByRole('status')
      await expect(noMatch).toContainText('Aucun produit ne correspond')
      await expect(noMatch).toContainText('zzz-nothing')
      // AND: the no-match status is NOT the zero-record empty message.
      await expect(noMatch).not.toContainText('Aucun produit pour le moment')
    }
  )

  test(
    'APP-PAGES-DATATABLE-NO-MATCH-002: a genuinely empty dataset shows emptyMessage in a plain cell — no role="status", no query echo (distinct from no-match)',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a products grid whose table has ZERO rows (no seed inserts)
      await startServerWithSchema(noMatchApp)

      // WHEN: the grid loads with no records and no active search
      await page.goto('/products')
      await expect(page.getByRole('table')).toBeVisible()

      // THEN: the calm zero-record empty state shows emptyMessage (not the no-match copy) and
      // renders NO role="status" — the empty state and the no-match state are distinct.
      await expect(page.getByText('Aucun produit pour le moment')).toBeVisible()
      await expect(page.getByRole('status')).toHaveCount(0)
    }
  )

  test(
    'APP-PAGES-DATATABLE-NO-MATCH-003: the no-match status is transient — clearing the search dismisses it and restores the rows',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a non-empty products grid searched down to a no-match
      await startServerWithSchema(noMatchApp)
      await executeQuery(PRODUCT_ROWS)
      await page.goto('/products')
      const search = page.getByRole('searchbox', { name: 'Rechercher un produit' })
      await search.fill('zzz-nothing')
      await expect(page.getByRole('status')).toContainText('Aucun produit ne correspond')

      // WHEN: the user clears the search
      await search.fill('')

      // THEN: the no-match status is gone and the rows are restored.
      await expect(page.getByRole('status')).toHaveCount(0)
      await expect(page.getByRole('cell', { name: 'Widget' })).toBeVisible()
      await expect(page.getByRole('cell', { name: 'Gadget' })).toBeVisible()
    }
  )

  // ==========================================================================
  // REGRESSION (@regression) — one optimized workflow. Single-dialect (postgres):
  // the no-match status + client-side filter path is a pure rendering concern, so
  // the query-echoing status is dialect-agnostic.
  // ==========================================================================
  test(
    'APP-PAGES-DATATABLE-NO-MATCH-REGRESSION: a no-match search shows a query-echoing status, the empty state stays distinct, and clearing the search restores the rows (regression)',
    { tag: ['@regression', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery, signIn }) => {
      await startServerWithSchema(noMatchApp)
      await executeQuery(PRODUCT_ROWS)
      await page.goto('/products')
      const search = page.getByRole('searchbox', { name: 'Rechercher un produit' })

      await test.step('APP-PAGES-DATATABLE-NO-MATCH-001: a no-match search shows a query-echoing role="status"', async () => {
        await expect(page.getByRole('cell', { name: 'Widget' })).toBeVisible()
        await search.fill('zzz-nothing')
        const noMatch = page.getByRole('status')
        await expect(noMatch).toContainText('Aucun produit ne correspond')
        await expect(noMatch).toContainText('zzz-nothing')
      })

      await test.step('APP-PAGES-DATATABLE-NO-MATCH-003: clearing the search dismisses the status and restores the rows', async () => {
        await search.fill('')
        await expect(page.getByRole('status')).toHaveCount(0)
        await expect(page.getByRole('cell', { name: 'Widget' })).toBeVisible()
        await expect(page.getByRole('cell', { name: 'Gadget' })).toBeVisible()
      })

      await test.step('APP-PAGES-DATATABLE-NO-MATCH-002: a no-match search is distinct from the zero-record empty state', async () => {
        // The grid is non-empty, so a no-match search must NOT show the
        // zero-record emptyMessage — it shows the query-echoing status instead.
        await search.fill('zzz-nothing')
        await expect(page.getByRole('status')).not.toContainText('Aucun produit pour le moment')
      })

      {
        await test.step('APP-PAGES-DATATABLE-NO-MATCH-REGRESSION-2: an operator searches a register read from an endpoint that does not search, and the grid narrows in the browser', async () => {
          // The register with its Status select: a superset of the plain
          // register, so one boot serves -004, -005 and -006.
          await startServerWithSchema(statusFilteredRegisterApp, {
            adminBootstrap: WORKSHOP_ADMIN,
            freshDatabase: true,
          })
          await signIn({ email: WORKSHOP_ADMIN.email, password: WORKSHOP_ADMIN.password })
          await page.goto('/workshop-decisions')
          await expect(registerRows(page)).toHaveCount(3)
        })

        const registerSearch = page.getByRole('searchbox', { name: 'Search decisions' })

        await test.step('APP-PAGES-DATATABLE-NO-MATCH-004: the grid narrows in the browser and clearing restores', async () => {
          await registerSearch.fill('oak')
          await expect(registerRows(page)).toHaveCount(1)
          await registerSearch.fill('')
          await expect(registerRows(page)).toHaveCount(3)
        })

        await test.step('APP-PAGES-DATATABLE-NO-MATCH-005: a term matching nothing shows the no-match status', async () => {
          await registerSearch.fill('zzz')
          await expect(
            page.getByRole('status').filter({ hasText: 'No decision matches' })
          ).toHaveText('No decision matches "zzz"')
          await expect(page.getByText('No decisions recorded yet')).toHaveCount(0)
          await registerSearch.fill('')
          await expect(registerRows(page)).toHaveCount(3)
        })

        await test.step('APP-PAGES-DATATABLE-NO-MATCH-006: a published condition narrows in the browser, ANDed with the term, and its empty choice restores', async () => {
          await pickStatus(page, 'Accepted')
          await expect(registerRows(page)).toHaveCount(2)
          await registerSearch.fill('quote')
          await expect(registerRows(page)).toHaveCount(1)
          await registerSearch.fill('')
          await pickStatus(page, 'Any status')
          await expect(registerRows(page)).toHaveCount(3)
        })

        await test.step('APP-PAGES-DATATABLE-NO-MATCH-007: a grid with no rows draws its emptyDescription as a guidance line under its emptyMessage', async () => {
          await startServerWithSchema(emptyGuidanceApp, { freshDatabase: true })
          await page.goto('/links')
          const fact = page.getByText('No links yet', { exact: true })
          const guidance = page.getByText(
            'Links you declare in the config appear here after the next deploy.'
          )
          await expect(fact).toBeVisible()
          await expect(guidance).toBeVisible()
          const [factBox, guidanceBox] = [await fact.boundingBox(), await guidance.boundingBox()]
          expect(guidanceBox?.y ?? 0).toBeGreaterThan(factBox?.y ?? Number.POSITIVE_INFINITY)
        })

        await test.step('APP-PAGES-DATATABLE-NO-MATCH-008: an empty grid inside a section is compact and headerless, a grid that is the page keeps its header, and a row brings the header back', async () => {
          await startServerWithSchema(embeddedEmptyApp, { freshDatabase: true })
          await page.goto('/privacy')
          const grid = page.locator('[data-island="table"]').first()
          const fact = page.getByText('No erasure request is in progress', { exact: true })
          await expect(fact).toBeVisible()
          await expect(grid.getByRole('columnheader')).toHaveCount(0)
          const gridBox = await grid.boundingBox()
          expect(gridBox?.height ?? Number.POSITIVE_INFINITY).toBeLessThan(120)
          const factBox = await fact.boundingBox()
          expect((factBox?.x ?? Number.POSITIVE_INFINITY) - (gridBox?.x ?? 0)).toBeLessThanOrEqual(
            24
          )
          await page.goto('/requests')
          await expect(page.getByRole('columnheader', { name: 'Account' })).toBeVisible()
          await executeQuery(
            "INSERT INTO erasure_requests (email, due_on) VALUES ('ines.garnier@example.com', '2026-12-01')"
          )
          await page.goto('/privacy')
          await expect(page.getByRole('columnheader', { name: 'Account' })).toBeVisible()
          await expect(
            page.getByRole('row').filter({ hasText: 'ines.garnier@example.com' })
          ).toBeVisible()
        })
      }
    }
  )
})

// ============================================================================
// A GRID THAT NARROWS IN THE BROWSER (APP-PAGES-DATATABLE-NO-MATCH-004, -005)
//
// A page's `search-input` publishes `q` on the grid's channel and the grid
// sends it with every read. The records API and most read endpoints apply it
// and say so with `appliedQuery`; an endpoint that does not search omits the
// key. The decisions register (`GET /api/admin/decisions`) is such an endpoint:
// it answers every declared decision whatever `q` says. A grid over it must then
// narrow the rows it holds itself — and its no-match status must follow.
// ============================================================================

const WORKSHOP_ADMIN = {
  email: 'marion.leclerc@atelier-leclerc.example',
  password: 'Menuiserie2026!',
  name: 'Marion Leclerc',
}

/** Three workshop decisions; only one mentions oak. */
const workshopDecisions = [
  {
    id: 'ADR-001',
    title: 'Quote numbers are allocated at send, never at draft',
    status: 'accepted',
    date: '2026-03-20',
    deciders: ['Marion Leclerc'],
    touches: ['tables › quotes'],
    context: 'Abandoned drafts were burning quote numbers.',
    decision: 'Allocate the number in the send automation rather than on insert.',
    consequences: 'The sequence is contiguous; a draft has no number to quote over the phone.',
  },
  {
    id: 'ADR-002',
    title: 'Solid oak only for stair treads',
    status: 'accepted',
    date: '2026-04-02',
    deciders: ['Marion Leclerc', 'Théo Garnier'],
    touches: ['tables › quotes'],
    context: 'Two veneered treads came back within a year.',
    decision: 'Quote stair treads in solid oak, never veneer.',
    consequences: 'Staircase quotes rise by about eight percent.',
  },
  {
    id: 'ADR-003',
    title: 'Suppliers are paid at thirty days end of month',
    status: 'proposed',
    date: '2026-05-11',
    deciders: ['Marion Leclerc'],
    touches: ['tables › suppliers'],
    context: 'Cash flow is tight in the summer months.',
    decision: 'Settle supplier invoices at thirty days end of month.',
    consequences: 'Two suppliers ask for a deposit on special orders.',
  },
] as const

const registerApp = {
  name: 'joinery-decisions-register',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  decisions: workshopDecisions,
  pages: [
    {
      name: 'decisions',
      path: '/workshop-decisions',
      meta: { lang: 'en-GB', title: 'Decisions', description: 'Why the workshop works this way' },
      components: [
        {
          type: 'search-input',
          placeholder: 'Search decisions',
          publishes: { bindTo: 'decisions', param: 'q' },
        },
        {
          type: 'table',
          dataSource: {
            system: {
              endpoint: '/api/admin/decisions',
              rowsKey: 'decisions',
              idKey: 'id',
              bindTo: 'decisions',
              sharedFilter: {},
            },
          },
          columns: [
            { field: 'id', label: 'ID' },
            { field: 'title', label: 'Title' },
            { field: 'status', label: 'Status' },
          ],
          emptyMessage: 'No decisions recorded yet',
          noMatchMessage: 'No decision matches "{query}"',
        },
      ],
    },
  ],
} as const

/** The register's data rows. */
const registerRows = (page: Page) => page.locator('tbody tr[data-row-id]')

/** Boot the register, sign the admin in, and wait for the three decisions. */
async function openRegister(fixtures: {
  readonly page: Page
  readonly startServerWithSchema: (
    app: typeof registerApp,
    options: { adminBootstrap: typeof WORKSHOP_ADMIN; freshDatabase?: boolean }
  ) => Promise<unknown>
  readonly signIn: (data: { email: string; password: string }) => Promise<unknown>
  /** Boot on an empty database — a regression that booted another app first. */
  readonly freshDatabase?: boolean
}): Promise<void> {
  await fixtures.startServerWithSchema(registerApp, {
    adminBootstrap: WORKSHOP_ADMIN,
    freshDatabase: fixtures.freshDatabase ?? false,
  })
  await fixtures.signIn({ email: WORKSHOP_ADMIN.email, password: WORKSHOP_ADMIN.password })
  await fixtures.page.goto('/workshop-decisions')
  await expect(registerRows(fixtures.page)).toHaveCount(3)
}

/**
 * The register again, with a Status select beside the search box. The select
 * publishes a CONDITION — `status eq <choice>` — on the grid's channel, not a
 * param, and the decisions endpoint applies it no more than it applies `q`.
 */
const statusFilteredRegisterApp = {
  ...registerApp,
  pages: [
    {
      ...registerApp.pages[0],
      components: [
        registerApp.pages[0].components[0],
        {
          type: 'select',
          props: { id: 'decision-status', label: 'Filter by status' },
          emptyOption: { label: 'Any status' },
          options: [
            { value: 'accepted', label: 'Accepted' },
            { value: 'proposed', label: 'Proposed' },
          ],
          publishes: { bindTo: 'decisions', field: 'status', operator: 'eq' },
        },
        registerApp.pages[0].components[1],
      ],
    },
  ],
} as const

/**
 * Pick one choice of the Status select. The control is an island — a
 * combobox trigger and a listbox — so `selectOption` does not drive it.
 */
const pickStatus = async (page: Page, option: string): Promise<void> => {
  await page.getByRole('combobox', { name: 'Filter by status' }).click()
  await page.getByRole('option', { name: option, exact: true }).click()
}

test.describe('US-PAGES-DATA-COMPONENTS-DATA-TABLE-NO-MATCH: narrowing in the browser', () => {
  test(
    'APP-PAGES-DATATABLE-NO-MATCH-004: a grid over an endpoint that does not apply the search term narrows its rendered rows in the browser, and clearing restores them',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: the workshop's three decisions, read from an endpoint that
      // ignores `q` — every answer is checked for the missing `appliedQuery`
      const searched: Response[] = []
      page.on('response', (response) => {
        if (
          !response.url().includes('/api/admin/decisions?') ||
          !response.url().includes('q=oak')
        ) {
          return
        }
        searched.push(response)
      })
      await openRegister({ page, startServerWithSchema, signIn })

      // WHEN: the admin searches for "oak"
      await page.getByRole('searchbox', { name: 'Search decisions' }).fill('oak')

      // THEN: the grid narrows to the one decision about oak
      await expect(registerRows(page)).toHaveCount(1)
      await expect(registerRows(page).first()).toContainText('Solid oak only for stair treads')

      // AND: the server narrowed nothing — the answer to the searched read
      // still held all three decisions and no `appliedQuery`
      await expect
        .poll(() => searched.length, { message: 'the grid never sent q=oak' })
        .toBeGreaterThan(0)
      const answer = (await searched.at(-1)?.json()) as Record<string, unknown> | undefined
      expect(answer?.['decisions'] as unknown[]).toHaveLength(3)
      expect(answer).not.toHaveProperty('appliedQuery')

      // WHEN: the admin clears the search
      await page.getByRole('searchbox', { name: 'Search decisions' }).fill('')

      // THEN: the three decisions are back
      await expect(registerRows(page)).toHaveCount(3)
    }
  )

  test(
    'APP-PAGES-DATATABLE-NO-MATCH-005: a term that leaves no row in a grid narrowing in the browser shows the query-echoing no-match status, not the empty message',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: the decisions register, its three rows on screen
      await openRegister({ page, startServerWithSchema, signIn })

      // WHEN: the admin searches for a word no decision holds
      await page.getByRole('searchbox', { name: 'Search decisions' }).fill('zzz')

      // THEN: no row is left, and a status says the query matched nothing
      await expect(registerRows(page)).toHaveCount(0)
      const status = page.getByRole('status').filter({ hasText: 'No decision matches' })
      await expect(status).toHaveText('No decision matches "zzz"')

      // AND: the register is not reported empty
      await expect(page.getByText('No decisions recorded yet')).toHaveCount(0)

      // WHEN: the admin clears the search
      await page.getByRole('searchbox', { name: 'Search decisions' }).fill('')

      // THEN: the status goes and the rows return
      await expect(status).toHaveCount(0)
      await expect(registerRows(page)).toHaveCount(3)
    }
  )

  test(
    'APP-PAGES-DATATABLE-NO-MATCH-006: a select publishing a filter condition narrows a grid over an endpoint that does not apply it, ANDed with the search term, and its empty choice restores the rows',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: the workshop's three decisions — two accepted, one proposed —
      // read from an endpoint that ignores every filter it is sent, with a
      // Status select publishing `status eq <choice>` on the grid's channel
      await startServerWithSchema(statusFilteredRegisterApp, { adminBootstrap: WORKSHOP_ADMIN })
      await signIn({ email: WORKSHOP_ADMIN.email, password: WORKSHOP_ADMIN.password })
      await page.goto('/workshop-decisions')
      await expect(registerRows(page)).toHaveCount(3)

      // WHEN: the admin picks "Proposed"
      await pickStatus(page, 'Proposed')

      // THEN: only the proposed decision is left
      await expect(registerRows(page)).toHaveCount(1)
      await expect(registerRows(page).first()).toContainText(
        'Suppliers are paid at thirty days end of month'
      )

      // WHEN: the admin picks "Accepted" instead
      await pickStatus(page, 'Accepted')

      // THEN: the two accepted decisions are shown, the proposed one is not
      await expect(registerRows(page)).toHaveCount(2)
      await expect(registerRows(page).filter({ hasText: 'ADR-003' })).toHaveCount(0)

      // WHEN: the admin also searches for "quote" — which, alone, the oak
      // decision does not match and the numbering decision does
      await page.getByRole('searchbox', { name: 'Search decisions' }).fill('quote')

      // THEN: both narrowings apply together — one accepted decision mentions quotes
      await expect(registerRows(page)).toHaveCount(1)
      await expect(registerRows(page).first()).toContainText(
        'Quote numbers are allocated at send, never at draft'
      )

      // WHEN: the admin clears the search and returns the select to its empty choice
      await page.getByRole('searchbox', { name: 'Search decisions' }).fill('')
      await pickStatus(page, 'Any status')

      // THEN: all three decisions are back
      await expect(registerRows(page)).toHaveCount(3)
    }
  )
})

/**
 * An empty register that says what to do next, with `emptyDescription`.
 */
const emptyGuidanceApp = {
  name: 'empty-guidance-app',
  tables: [
    {
      name: 'links',
      permissions: { read: 'all' },
      fields: [{ name: 'slug', type: 'single-line-text' }],
    },
  ],
  pages: [
    {
      name: 'links',
      path: '/links',
      meta: { lang: 'en-US', title: 'Links', description: 'Short links' },
      components: [
        {
          type: 'table',
          dataSource: { table: 'links' },
          columns: [{ field: 'slug', label: 'Slug' }],
          emptyMessage: 'No links yet',
          emptyDescription: 'Links you declare in the config appear here after the next deploy.',
        },
      ],
    },
  ],
} as unknown as AppEncoded

test.describe('US-PAGES-DATA-COMPONENTS-DATA-TABLE-NO-MATCH: an empty grid says what comes next', () => {
  test(
    'APP-PAGES-DATATABLE-NO-MATCH-007: a grid with no rows draws its emptyDescription as a guidance line under its emptyMessage',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a links register with no rows, declaring what the reader can do
      await startServerWithSchema(emptyGuidanceApp)

      // WHEN: the page renders
      await page.goto('/links')

      // THEN: the empty state states the fact, then the next step, in that order
      const fact = page.getByText('No links yet', { exact: true })
      const guidance = page.getByText(
        'Links you declare in the config appear here after the next deploy.'
      )
      await expect(fact).toBeVisible()
      await expect(guidance).toBeVisible()
      const [factBox, guidanceBox] = [await fact.boundingBox(), await guidance.boundingBox()]
      expect(guidanceBox?.y ?? 0).toBeGreaterThan(factBox?.y ?? Number.POSITIVE_INFINITY)
    }
  )
})

/**
 * A privacy page holding, in one of its sections, the erasure requests still
 * pending — a grid that is one part of the page among others — and a requests
 * page whose grid is the page itself. Both read the same, empty, table.
 */
const pendingRequestsGrid = {
  type: 'table',
  props: { id: 'pending-requests' },
  dataSource: { table: 'erasure_requests' },
  columns: [
    { field: 'email', label: 'Account' },
    { field: 'due_on', label: 'Due' },
  ],
  emptyMessage: 'No erasure request is in progress',
  emptyDescription: 'A request appears here as soon as someone asks for their data to be erased.',
}

const embeddedEmptyApp = {
  name: 'embedded-empty-grid-app',
  tables: [
    {
      name: 'erasure_requests',
      permissions: { read: 'all' },
      fields: [
        { name: 'email', type: 'email' },
        { name: 'due_on', type: 'date' },
      ],
    },
  ],
  pages: [
    {
      name: 'privacy',
      path: '/privacy',
      meta: { lang: 'en-US', title: 'Privacy', description: 'Personal data requests' },
      components: [
        { type: 'text', element: 'h1', content: 'Privacy' },
        {
          type: 'container',
          children: [
            { type: 'text', element: 'h2', content: 'Requests in progress' },
            pendingRequestsGrid,
          ],
        },
        {
          type: 'container',
          children: [
            { type: 'text', element: 'h2', content: 'Export your data' },
            { type: 'text', element: 'p', content: 'Download a copy of what we hold about you.' },
          ],
        },
      ],
    },
    {
      name: 'requests',
      path: '/requests',
      meta: { lang: 'en-US', title: 'Requests', description: 'Every erasure request' },
      components: [pendingRequestsGrid],
    },
  ],
} as unknown as AppEncoded

test.describe('US-PAGES-DATA-COMPONENTS-DATA-TABLE-NO-MATCH: an empty grid inside a section', () => {
  test(
    'APP-PAGES-DATATABLE-NO-MATCH-008: a grid placed inside a section with no row draws one compact, left-aligned empty state and no header row, while a grid that is the page keeps its header, and both draw the header again once a row exists',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a privacy page whose "Requests in progress" section holds a grid
      // over a table with no request yet
      await startServerWithSchema(embeddedEmptyApp)

      // WHEN: an operator opens the privacy page
      await page.goto('/privacy')
      const grid = page.locator('[data-island="table"]').first()
      const fact = page.getByText('No erasure request is in progress', { exact: true })
      await expect(fact).toBeVisible()

      // THEN: the empty grid draws no column header row
      await expect(grid.getByRole('columnheader')).toHaveCount(0)

      // AND: its empty state is compact — the fact and its guidance, not a
      // tall frame — and starts on the grid's left edge rather than centred
      const gridBox = await grid.boundingBox()
      expect(gridBox?.height ?? Number.POSITIVE_INFINITY).toBeLessThan(120)
      const factBox = await fact.boundingBox()
      expect((factBox?.x ?? Number.POSITIVE_INFINITY) - (gridBox?.x ?? 0)).toBeLessThanOrEqual(24)
      expect(await fact.evaluate((element) => getComputedStyle(element).textAlign)).toMatch(
        /^(left|start)$/
      )
      await expect(
        page.getByText(
          'A request appears here as soon as someone asks for their data to be erased.'
        )
      ).toBeVisible()

      // WHEN (control): the operator opens the requests page, whose grid is the page
      await page.goto('/requests')
      await expect(
        page.getByText('No erasure request is in progress', { exact: true })
      ).toBeVisible()

      // THEN: that grid keeps its header row over its empty state
      await expect(page.getByRole('columnheader', { name: 'Account' })).toBeVisible()

      // WHEN: a request arrives and the operator reopens the privacy page
      await executeQuery(
        "INSERT INTO erasure_requests (email, due_on) VALUES ('ines.garnier@example.com', '2026-12-01')"
      )
      await page.goto('/privacy')

      // THEN: the section's grid draws its header and the row, as any grid does
      await expect(page.getByRole('columnheader', { name: 'Account' })).toBeVisible()
      await expect(
        page.getByRole('row').filter({ hasText: 'ines.garnier@example.com' })
      ).toBeVisible()
      await expect(
        page.getByText('No erasure request is in progress', { exact: true })
      ).toHaveCount(0)
    }
  )
})
