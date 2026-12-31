/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect, emptyAppTables } from '@/specs/fixtures'
import { waitForIslandReady } from '@/specs/fixtures/island'
import type { Locator, Page } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * E2E specs for a **`list` bound to a DB table**, wherever the list sits on the page.
 *
 * Source: src/presentation/render/registry/special-components.tsx
 * Source story: docs/user-stories/as-developer/pages/data-components/data-binding.md
 *   → US-PAGES-DATA-COMPONENTS-DATA-BINDING-TABLE-BOUND-LIST
 *
 * A `list` with `dataSource: { table }` and a `listDisplay.itemTemplate` mounts its island and
 * renders its rows, as a TOP-LEVEL page component and wrapped in a `container` alike: `001` and
 * `002` hold both shapes side by side on one page.
 *
 * The nesting is the common shape: a page that lays out
 * a catalogue puts the list inside its column.
 *
 * The pieces the binding travels through: `isListIslandMode`
 * (`src/presentation/render/registry/list-island-mode.ts`) is the predicate three call-sites must
 * agree on, `buildListIslandProps` (`data-source-rows.ts`) stamps `_listIslandMode` /
 * `_listDataSource` / `_listDisplay`, `renderListIsland` (`special-components.tsx`) emits the
 * `data-island="list"` host, and `ListIsland` fetches and renders. A bound list that missed that
 * path would land on the "ensure data-bound lists are visible even when empty" fall-through, a bare
 * `<ul>`: a blank element rather than an error, which is why the island host is asserted.
 *
 * `listDisplay.loadMore` pages the list by the binding's `dataSource.limit`: `003`/`004`/`006` hold
 * that.
 *
 * VACUITY: an item count of zero is what an empty table looks like, so no test
 * here asserts it without controls. `001` and `002` render the SAME list twice on
 * the SAME page — once at top level, once inside a container — and assert the
 * top-level one first. That control proves the table, the seeding, the template
 * and the island runtime all work, so the nested failure is attributable to the
 * nesting and nothing else. `003` reads the bound table through its own records
 * API before asserting anything about the DOM.
 *
 * ITEM DOM: the markers asserted below are the ones the item renderer emits — `li[data-list-item]`,
 * `span[data-list-title]`, `span[data-list-subtitle]`, `span[data-list-badge]`,
 * `[data-list-meta=<field>]` (`islands/search/search-list-renderers.tsx`).
 */

const FULL_ACCESS = { read: 'all', create: 'all', update: 'all', delete: 'all' } as const

const PRODUCTS_TABLE = {
  id: 1,
  name: 'products',
  permissions: FULL_ACCESS,
  fields: [
    { name: 'name', type: 'single-line-text' },
    { name: 'summary', type: 'single-line-text' },
    { name: 'category', type: 'single-line-text' },
    { name: 'price', type: 'number' },
  ],
} as const

/** The item template every test in this file renders through. */
const ITEM_TEMPLATE = {
  title: '$record.name',
  subtitle: '$record.summary',
  badge: '$record.category',
  metadata: [{ field: 'price', format: 'currency' }],
} as const

/**
 * One catalogue page carrying the SAME table-bound list twice: `#top-level` as a
 * direct page component, `#nested` inside a `container`. Nothing else differs.
 */
const nestedAndTopLevelApp = {
  name: 'table-bound-list',
  tables: [PRODUCTS_TABLE],
  pages: [
    {
      name: 'catalogue',
      path: '/catalogue',
      meta: { lang: 'en-US', title: 'Catalogue', description: 'Product catalogue' },
      components: [
        {
          type: 'list',
          props: { id: 'top-level' },
          dataSource: { table: 'products' },
          listDisplay: { itemTemplate: ITEM_TEMPLATE, highlight: true, divider: true },
        },
        {
          type: 'container',
          children: [
            {
              type: 'list',
              props: { id: 'nested' },
              dataSource: { table: 'products' },
              listDisplay: { itemTemplate: ITEM_TEMPLATE, highlight: true, divider: true },
            },
          ],
        },
      ],
    },
  ],
} as const

/** A single top-level list whose binding pages two records at a time. */
const pagedListApp = {
  name: 'table-bound-list',
  tables: [PRODUCTS_TABLE],
  pages: [
    {
      name: 'catalogue',
      path: '/catalogue',
      meta: { lang: 'en-US', title: 'Catalogue', description: 'Product catalogue' },
      components: [
        {
          type: 'list',
          props: { id: 'catalogue' },
          dataSource: { table: 'products', limit: 2 },
          listDisplay: { itemTemplate: ITEM_TEMPLATE, loadMore: 'button' },
        },
      ],
    },
  ],
} as const

/**
 * APP-PAGES-LIST-BIND-007/008 — the same list declared ONCE as a reusable component in
 * `app.components` and placed through a reference. This is how every installed library block
 * reaches a page. Beside each reference the page carries the identical list inline, as the control:
 * it proves the table, the seeding, the template and the island runtime, so an empty reference is
 * attributable to the reference and nothing else.
 */
const CATALOGUE_LIST = {
  type: 'list',
  dataSource: { table: 'products' },
  listDisplay: { itemTemplate: ITEM_TEMPLATE },
} as const

const referencedListApp = {
  name: 'table-bound-list',
  tables: [PRODUCTS_TABLE],
  components: [
    { name: 'product-list', ...CATALOGUE_LIST, props: { id: 'referenced' } },
    {
      name: 'product-column',
      type: 'container',
      children: [{ ...CATALOGUE_LIST, props: { id: 'template-nested' } }],
    },
  ],
  pages: [
    {
      name: 'catalogue',
      path: '/catalogue',
      meta: { lang: 'en-US', title: 'Catalogue', description: 'Product catalogue' },
      components: [
        { ...CATALOGUE_LIST, props: { id: 'inline' } },
        { component: 'product-list' },
        {
          type: 'container',
          children: [{ component: 'product-column' }],
        },
      ],
    },
  ],
} as const

/**
 * APP-PAGES-LIST-BIND-009 — a list of invoices whose item metadata declares a display format per
 * field: the issue date as an elapsed time, the amount as money.
 */
const invoicesApp = {
  name: 'table-bound-list',
  tables: [
    {
      id: 1,
      name: 'invoices',
      permissions: FULL_ACCESS,
      fields: [
        { name: 'number', type: 'single-line-text' },
        { name: 'issued_at', type: 'datetime' },
        { name: 'amount', type: 'decimal' },
      ],
    },
  ],
  pages: [
    {
      name: 'invoices',
      path: '/invoices',
      meta: { lang: 'en-US', title: 'Invoices', description: 'Latest invoices' },
      components: [
        {
          type: 'list',
          props: { id: 'invoices' },
          dataSource: { table: 'invoices' },
          listDisplay: {
            itemTemplate: {
              title: '$record.number',
              metadata: [
                { field: 'issued_at', format: 'relative-date' },
                { field: 'amount', format: 'currency' },
              ],
            },
          },
        },
      ],
    },
  ],
} as const

/** One invoice issued three days ago, computed now so the phrase is stable. */
const invoiceIssuedThreeDaysAgo = (): string[] => [
  `INSERT INTO invoices (number, issued_at, amount) VALUES ('F-2026-041', '${new Date(Date.now() - 3 * 86_400_000 - 3_600_000).toISOString()}', 12345.6)`,
]

const THREE_PRODUCTS = [
  "INSERT INTO products (name, summary, category, price) VALUES ('Aeropress', 'Manual coffee press', 'Brewing', 39)",
  "INSERT INTO products (name, summary, category, price) VALUES ('Comandante C40', 'Hand grinder', 'Grinding', 265)",
  "INSERT INTO products (name, summary, category, price) VALUES ('Acaia Pearl', 'Brewing scale', 'Measuring', 149)",
]

const TWO_MORE_PRODUCTS = [
  "INSERT INTO products (name, summary, category, price) VALUES ('Fellow Stagg', 'Pouring kettle', 'Brewing', 165)",
  "INSERT INTO products (name, summary, category, price) VALUES ('Hario V60', 'Pour-over dripper', 'Brewing', 22)",
]

// ─────────────────────────────────────────────────────────────────────────────
// The list names its type, keeps its author's class, and reads in labels
// (APP-PAGES-LIST-BIND-010..013)
//
// The list host writes `data-component-type`, as every data island does, and carries the author's
// `props.className`. An item slot bound to a `user` or a relationship prints a name, as the grid
// does.
// ─────────────────────────────────────────────────────────────────────────────

/** An account book: a `user` owner and two relationships, one with a display column. */
const accountsApp = {
  name: 'account-book',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  tables: [
    {
      id: 1,
      name: 'companies',
      permissions: FULL_ACCESS,
      fields: [{ name: 'name', type: 'single-line-text' }],
    },
    {
      id: 2,
      name: 'regions',
      permissions: FULL_ACCESS,
      fields: [{ name: 'label', type: 'single-line-text' }],
    },
    {
      id: 3,
      name: 'accounts',
      permissions: FULL_ACCESS,
      fields: [
        { name: 'title', type: 'single-line-text' },
        { name: 'owner', type: 'user' },
        // Declares a display column → a text slot prints the company's name.
        {
          name: 'company',
          type: 'relationship',
          relatedTable: 'companies',
          relationType: 'many-to-one',
          displayField: 'name',
        },
        // Declares none → every slot keeps printing the key.
        {
          name: 'region',
          type: 'relationship',
          relatedTable: 'regions',
          relationType: 'many-to-one',
        },
      ],
    },
  ],
  pages: [
    {
      name: 'accounts',
      path: '/accounts',
      meta: { lang: 'en-US', title: 'Accounts', description: 'Key accounts and their owners' },
      components: [
        {
          type: 'list',
          props: { id: 'accounts', className: 'account-roll' },
          dataSource: { table: 'accounts' },
          listDisplay: {
            itemTemplate: {
              title: '$record.title',
              subtitle: '$record.owner',
              badge: '$record.company',
              metadata: [{ field: 'region', format: 'text' }],
            },
          },
        },
      ],
    },
  ],
} as const

const ACCOUNT_ROWS = (ownerId: string): string[] => [
  "INSERT INTO companies (name) VALUES ('Harbor Studio'), ('Northwind Traders')",
  "INSERT INTO regions (label) VALUES ('West'), ('North')",
  `INSERT INTO accounts (title, owner, company, region) VALUES ('Harbor renewal', '${ownerId}', 1, 2)`,
]

/**
 * An attendance roll: each row prints its seat, the name of the account its
 * `person` field holds, and the bare `$record.person`. `permissions` are the
 * attendances table's, so a spec can hide the `person` field from a role.
 */
const attendanceRollApp = <P extends object>(permissions: P) =>
  ({
    name: 'attendance-roll',
    auth: { strategies: [{ type: 'emailAndPassword' }] },
    tables: [
      {
        id: 1,
        name: 'attendances',
        permissions,
        fields: [
          { id: 1, name: 'seat', type: 'single-line-text' },
          { id: 2, name: 'person', type: 'user' },
        ],
      },
    ],
    pages: [
      {
        name: 'roll',
        path: '/roll',
        meta: { lang: 'en-US', title: 'Roll', description: 'Who sits where tonight' },
        components: [
          {
            type: 'list',
            props: { id: 'roll' },
            dataSource: { table: 'attendances' },
            children: [
              {
                type: 'container',
                props: { className: 'roll-row' },
                children: [
                  { type: 'text', props: { className: 'seat' }, content: 'Seat $record.seat' },
                  {
                    type: 'text',
                    props: { className: 'person-name' },
                    content: 'Name: $record.person.name',
                  },
                  {
                    type: 'text',
                    props: { className: 'person-bare' },
                    content: 'Bare: $record.person',
                  },
                ],
              },
            ],
          },
        ],
      },
    ],
  }) as const

/** Seat A1 held by the account `personId`, seat B2 held by nobody yet. */
const ROLL_ROWS = (personId: string): string[] => [
  `INSERT INTO attendances (seat, person) VALUES ('A1', '${personId}'), ('B2', NULL)`,
]

/** The roll's row for one seat. */
const rollRow = (page: Page, seat: string) =>
  page.locator('#roll .roll-row').filter({ hasText: `Seat ${seat}` })

/** One piece going out on 22 September this year, one that went out on 5 March 2024. */
const publishingSeed = (): string[] => [
  `INSERT INTO pieces (title, publish_at) VALUES ('Autumn launch', '${new Date().getUTCFullYear()}-09-22'), ('Spring recap', '2024-03-05')`,
]

/** The date a piece's row prints. */
const publishedOn = (page: Page, title: string) =>
  page
    .locator('#piece-list [data-list-item]')
    .filter({ hasText: title })
    .locator('[data-list-meta="publish_at"]')

test.describe('US-PAGES-DATA-COMPONENTS-DATA-BINDING-TABLE-BOUND-LIST: Table bound list', () => {
  test(
    'APP-PAGES-LIST-BIND-001: a table-bound list inside a container mounts its island and renders one item per record',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: the same list declared twice on one page — once at top level, once
      // inside a container — over a `products` table holding three rows
      await startServerWithSchema(nestedAndTopLevelApp)
      await executeQuery([...THREE_PRODUCTS])

      // WHEN: the reader opens the catalogue
      await page.goto('/catalogue')

      // THEN (control): the top-level list mounts and renders its rows, so the
      // table, the seeding, the template and the island runtime all work
      await expect(page.locator('#top-level')).toHaveAttribute('data-island', 'list')
      await waitForIslandReady(page, '#top-level')
      await expect(page.locator('#top-level [data-list-item]')).toHaveCount(3)

      // THEN: the identical list inside a container emits its island host too,
      // rather than the bare `<ul>` the fall-through renders
      await expect(page.locator('#nested')).toHaveAttribute('data-island', 'list')

      // AND: it renders the same three rows
      await waitForIslandReady(page, '#nested')
      await expect(page.locator('#nested [data-list-item]')).toHaveCount(3)
    }
  )

  test(
    'APP-PAGES-LIST-BIND-002: a nested list renders the title, subtitle, badge and metadata its template declares',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: the same page, whose template maps four record fields onto four
      // distinct item slots
      await startServerWithSchema(nestedAndTopLevelApp)
      await executeQuery([...THREE_PRODUCTS])

      // WHEN: the reader opens the catalogue
      await page.goto('/catalogue')
      await waitForIslandReady(page, '#top-level')

      // THEN (control): the top-level list fills every slot from its record, so
      // the four markers below are known to be reachable in this app
      const control = page.locator('#top-level [data-list-item]').filter({ hasText: 'Aeropress' })
      await expect(control.locator('[data-list-title]')).toHaveText('Aeropress')
      await expect(control.locator('[data-list-subtitle]')).toHaveText('Manual coffee press')
      await expect(control.locator('[data-list-badge]')).toHaveText('Brewing')
      await expect(control.locator('[data-list-meta="price"]')).toContainText('39')

      // THEN: the nested list fills them too — asserted per slot, so a template
      // that dropped the badge is not hidden by a whole-item text match
      const nested = page.locator('#nested [data-list-item]').filter({ hasText: 'Aeropress' })
      await expect(nested.locator('[data-list-title]')).toHaveText('Aeropress')
      await expect(nested.locator('[data-list-subtitle]')).toHaveText('Manual coffee press')
      await expect(nested.locator('[data-list-badge]')).toHaveText('Brewing')
      await expect(nested.locator('[data-list-meta="price"]')).toContainText('39')

      // AND: the slots are filled from EACH record rather than from the first
      const grinder = page.locator('#nested [data-list-item]').filter({ hasText: 'Comandante C40' })
      await expect(grinder.locator('[data-list-badge]')).toHaveText('Grinding')
      await expect(grinder.locator('[data-list-meta="price"]')).toContainText('265')
    }
  )

  test(
    'APP-PAGES-LIST-BIND-003: loadMore button reveals the records beyond the first page',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, request, executeQuery }) => {
      // GIVEN: five products behind a two-record page, and a list that asks for a
      // Load more button rather than infinite scroll
      await startServerWithSchema(pagedListApp)
      await executeQuery([...THREE_PRODUCTS, ...TWO_MORE_PRODUCTS])

      // THEN (control): five rows really are readable through the bound table's
      // own API, so a short list below means paging, not an empty table
      const seeded = await request.get('/api/tables/products/records')
      expect(seeded.status()).toBe(200)
      expect(((await seeded.json()) as { records: unknown[] }).records).toHaveLength(5)

      // WHEN: the reader opens the catalogue and the island has mounted
      await page.goto('/catalogue')
      await waitForIslandReady(page, '#catalogue')

      // THEN: the first page holds the declared two records, not all five.
      const items = page.locator('#catalogue [data-list-item]')
      await expect(items).toHaveCount(2)

      // AND: a Load more control offers the rest
      const loadMore = page.getByRole('button', { name: /load more/i })
      await expect(loadMore).toBeVisible()

      // WHEN: the reader asks for more
      await loadMore.click()

      // THEN: further records join the ones already rendered
      await expect(items).toHaveCount(4)
    }
  )

  // ==========================================================================
  // THE SAME CONTROL ON A SYSTEM BINDING TURNS ON ONE DECLARED KEY
  //
  // A `list` may bind a system read endpoint instead of a DB table (`dataBoundFields.dataSource` is
  // a union). On that branch `loadMore` acts under one condition worth naming, because it is
  // invisible from the config.
  //
  // `parseSystemEnvelope` takes the row count from `totalKey` when the binding declares one and the
  // endpoint answers a number there, and otherwise falls back to `records.length`. `nextPageIndex`
  // stops the walk once `loaded >= total`. So with no `totalKey` the total IS what was just loaded,
  // by construction, on every endpoint, and no control is offered. Declare `totalKey` against an
  // endpoint that reports a real count and the same config pages normally.
  //
  // Against `/api/admin/links` (server-paged, reports a top-level `total`) with a static
  // `query.limit` of 2 over 6 declared links:
  //
  //   no `totalKey`   -> 2 items, 0 Load more controls
  //   `totalKey: total` -> 2 items, 1 control; one click -> 4 items
  //
  // Both halves are asserted in ONE test on purpose. Either alone is a trap:
  // the absence half cannot tell "the control is suppressed" from "the list
  // never mounted", and the presence half cannot tell "`totalKey` turned it on"
  // from "it was always on". The pair is the control for each other.
  //
  // A static `query.limit` is used rather than `dataSource.limit` because the union's system branch
  // is a closed Struct holding `system` alone: a sibling `limit` does not decode there, so a paged
  // system list spends an endpoint query param.
  // ==========================================================================
  const SYSTEM_LINKS = Array.from({ length: 6 }, (_, i) => ({
    slug: `catalogue-${i + 1}`,
    to: `https://example.com/${i + 1}`,
  }))

  const systemListApp = (declareTotalKey: boolean) => ({
    name: 'system-bound-list-app',
    // A one-element TUPLE, not an array: `auth.strategies` is typed non-empty,
    // and a plain array literal widens to `{...}[]`, which provides no match for
    // the required first element. Invisible to the E2E runner, which never
    // typechecks — the quality gate is where this surfaces.
    auth: { strategies: [{ type: 'emailAndPassword' }] as const },
    links: SYSTEM_LINKS,
    pages: [
      {
        name: 'links',
        path: '/links',
        meta: { lang: 'en-US', title: 'Links', description: 'System-bound catalogue' },
        components: [
          {
            type: 'list' as const,
            props: { id: 'links-list' },
            dataSource: {
              system: {
                endpoint: '/api/admin/links',
                rowsKey: 'items',
                idKey: 'slug',
                query: { limit: '2' },
                ...(declareTotalKey ? { totalKey: 'total' } : {}),
              },
            },
            listDisplay: { loadMore: 'button' as const, itemTemplate: { title: '$record.slug' } },
          },
        ],
      },
    ],
  })

  const SYSTEM_ADMIN = {
    email: 'links-admin@example.com',
    password: 'AdminPass123!',
    name: 'Links Admin',
  }

  test(
    'APP-PAGES-LIST-BIND-004: a system-bound list offers loadMore only when its binding declares totalKey',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: a list bound to a server-paged system endpoint, two rows a page,
      // and NO `totalKey` — so the envelope's total is the page's own length
      await startServerWithSchema(systemListApp(false), { adminBootstrap: SYSTEM_ADMIN })
      await signIn({ email: SYSTEM_ADMIN.email, password: SYSTEM_ADMIN.password })
      await page.goto('/links')

      // THEN (control): the list really did mount and render its page — without
      // this, the missing control below would be indistinguishable from a list
      // that never appeared
      const items = page.locator('#links-list [data-list-item]')
      await expect(items).toHaveCount(2)

      // AND: no Load more control, though four more rows exist on the server
      await expect(page.getByRole('button', { name: /load more/i })).toHaveCount(0)

      // WHEN: the same list declares `totalKey` and nothing else changes
      await startServerWithSchema(systemListApp(true), { adminBootstrap: SYSTEM_ADMIN })
      await signIn({ email: SYSTEM_ADMIN.email, password: SYSTEM_ADMIN.password })
      await page.goto('/links')

      const pagedItems = page.locator('#links-list [data-list-item]')
      await expect(pagedItems).toHaveCount(2)

      // THEN: the control appears and fetches a real second page from the server
      const loadMore = page.getByRole('button', { name: /load more/i })
      await expect(loadMore).toBeVisible()
      await loadMore.click()
      await expect(pagedItems).toHaveCount(4)
    }
  )

  // ── @regression test ─────────────────────────────────────────────────────

  test(
    'APP-PAGES-LIST-BIND-010: the list island host names its type as every other data island does',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: the catalogue page, whose top-level list is table-bound
      await startServerWithSchema(nestedAndTopLevelApp)
      await executeQuery([...THREE_PRODUCTS])

      // WHEN: the reader opens the catalogue and the list has mounted
      await page.goto('/catalogue')
      await waitForIslandReady(page, '#top-level')

      // THEN (control): the island host is the element under test
      await expect(page.locator('#top-level')).toHaveAttribute('data-island', 'list')

      // THEN: it carries `data-component-type="list"`, the attribute a kanban,
      // a chart or a calendar host already carries — so a structure report or
      // a spec finds a list by its type like any other component
      await expect(page.locator('#top-level')).toHaveAttribute('data-component-type', 'list')

      // AND: the older `data-component="list"` marker stays, because specs and
      // chrome selectors still read it
      await expect(page.locator('#top-level')).toHaveAttribute('data-component', 'list')
    }
  )

  test(
    'APP-PAGES-LIST-BIND-011: the class an author puts on a table-bound list lands on its host',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery, createAuthenticatedUser }) => {
      // GIVEN: the account book, whose list declares `props.className: account-roll`
      await startServerWithSchema(accountsApp)
      const { user } = await createAuthenticatedUser({
        email: 'camille.roux@fernhill.example',
        name: 'Camille Roux',
      })
      await executeQuery(ACCOUNT_ROWS(user.id))

      // WHEN: the reader opens the page and the list has mounted
      await page.goto('/accounts')
      await waitForIslandReady(page, '#accounts')

      // THEN (control): the list rendered its row
      await expect(page.locator('#accounts [data-list-item]')).toHaveCount(1)

      // THEN: the author's class is on the island host, where a static list, a
      // select or a code editor would carry it — the only hook a config has to
      // size or place the list inside its column
      await expect(page.locator('#accounts')).toHaveClass(/\baccount-roll\b/)
    }
  )

  test(
    'APP-PAGES-LIST-BIND-012: an item slot bound to a user field shows the account name, not the user id',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery, createAuthenticatedUser }) => {
      // GIVEN: an account owned by Camille Roux, whose item subtitle is
      // `$record.owner` — a `user` field storing her account id
      await startServerWithSchema(accountsApp)
      const { user } = await createAuthenticatedUser({
        email: 'camille.roux@fernhill.example',
        name: 'Camille Roux',
      })
      await executeQuery(ACCOUNT_ROWS(user.id))

      // WHEN: the reader opens the page
      await page.goto('/accounts')
      await waitForIslandReady(page, '#accounts')
      const item = page.locator('#accounts [data-list-item]').filter({ hasText: 'Harbor renewal' })

      // THEN: the subtitle names her, as the grid cell for the same field does
      await expect(item.locator('[data-list-subtitle]')).toHaveText('Camille Roux')

      // AND: the stored key is nowhere in the item's text
      await expect(item).not.toContainText(user.id)
    }
  )

  test(
    'APP-PAGES-LIST-BIND-013: an item slot bound to a relationship with a display field shows its label, and one without keeps the key',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery, createAuthenticatedUser }) => {
      // GIVEN: an account whose badge is `$record.company` (declares
      // `displayField: name`) and whose metadata is `region` (declares none)
      await startServerWithSchema(accountsApp)
      const { user } = await createAuthenticatedUser({
        email: 'camille.roux@fernhill.example',
        name: 'Camille Roux',
      })
      await executeQuery(ACCOUNT_ROWS(user.id))

      // WHEN: the reader opens the page
      await page.goto('/accounts')
      await waitForIslandReady(page, '#accounts')
      const item = page.locator('#accounts [data-list-item]').filter({ hasText: 'Harbor renewal' })

      // THEN: the badge names the company, exactly as a grid cell on `company` does
      await expect(item.locator('[data-list-badge]')).toHaveText('Harbor Studio')

      // AND (control): the relationship that declared no display column keeps
      // printing its key (region 2) — the engine never invents a label
      await expect(item.locator('[data-list-meta="region"]')).toHaveText('2')
    }
  )

  test(
    'APP-PAGES-LIST-BIND-REGRESSION: a reader browses a table-bound catalogue laid out inside a container',
    { tag: ['@regression', '@domain:pages'] },
    async ({
      startServerWithSchema,
      page,
      executeQuery,
      signIn,
      signOut,
      createAuthenticatedUser,
      createAuthenticatedMember,
      createAuthenticatedAdmin,
    }) => {
      await startServerWithSchema({
        name: 'table-bound-list',
        tables: [PRODUCTS_TABLE],
        pages: [
          {
            name: 'catalogue',
            path: '/catalogue',
            meta: { lang: 'en-US', title: 'Catalogue', description: 'Product catalogue' },
            components: [
              {
                type: 'list',
                props: { id: 'top-level' },
                dataSource: { table: 'products' },
                listDisplay: { itemTemplate: ITEM_TEMPLATE, highlight: true, divider: true },
              },
              {
                type: 'container',
                children: [
                  {
                    type: 'list',
                    props: { id: 'nested' },
                    dataSource: { table: 'products', limit: 2 },
                    listDisplay: { itemTemplate: ITEM_TEMPLATE, loadMore: 'button' },
                  },
                ],
              },
            ],
          },
        ],
      } as const)
      await executeQuery([...THREE_PRODUCTS, ...TWO_MORE_PRODUCTS])

      await page.goto('/catalogue')

      await test.step('APP-PAGES-LIST-BIND-001: a table-bound list inside a container mounts its island and renders one item per record', async () => {
        await expect(page.locator('#top-level')).toHaveAttribute('data-island', 'list')
        await waitForIslandReady(page, '#top-level')
        await expect(page.locator('#top-level [data-list-item]')).toHaveCount(5)

        await expect(page.locator('#nested')).toHaveAttribute('data-island', 'list')
        await waitForIslandReady(page, '#nested')
      })

      await test.step('APP-PAGES-LIST-BIND-002: a nested list renders the title, subtitle, badge and metadata its template declares', async () => {
        const nested = page.locator('#nested [data-list-item]').filter({ hasText: 'Aeropress' })
        await expect(nested.locator('[data-list-title]')).toHaveText('Aeropress')
        await expect(nested.locator('[data-list-subtitle]')).toHaveText('Manual coffee press')
        await expect(nested.locator('[data-list-badge]')).toHaveText('Brewing')
        await expect(nested.locator('[data-list-meta="price"]')).toContainText('39')
      })

      await test.step('APP-PAGES-LIST-BIND-003: loadMore button reveals the records beyond the first page', async () => {
        const items = page.locator('#nested [data-list-item]')
        await expect(items).toHaveCount(2)
        const loadMore = page.getByRole('button', { name: /load more/i })
        await expect(loadMore).toBeVisible()
        await loadMore.click()
        await expect(items).toHaveCount(4)
      })

      // A SECOND BOOT, by necessity: the system binding needs an authenticated
      // admin and a links catalogue, neither of which the table-bound app above
      // has, and folding auth into it would change what every step before this
      // one exercises. Both halves stay in one step so each remains the other's
      // control — see the block comment on APP-PAGES-LIST-BIND-004.
      await test.step('APP-PAGES-LIST-BIND-004: a system-bound list offers loadMore only when its binding declares totalKey', async () => {
        await emptyAppTables(executeQuery)
        await startServerWithSchema(systemListApp(false), { adminBootstrap: SYSTEM_ADMIN })
        await signIn({ email: SYSTEM_ADMIN.email, password: SYSTEM_ADMIN.password })
        await page.goto('/links')
        await expect(page.locator('#links-list [data-list-item]')).toHaveCount(2)
        await expect(page.getByRole('button', { name: /load more/i })).toHaveCount(0)

        await emptyAppTables(executeQuery)
        await startServerWithSchema(systemListApp(true), { adminBootstrap: SYSTEM_ADMIN })
        await signIn({ email: SYSTEM_ADMIN.email, password: SYSTEM_ADMIN.password })
        await page.goto('/links')
        const pagedItems = page.locator('#links-list [data-list-item]')
        await expect(pagedItems).toHaveCount(2)
        await page.getByRole('button', { name: /load more/i }).click()
        await expect(pagedItems).toHaveCount(4)
      })

      // A THIRD boot, for the cap. `maxItems` slices the RENDER rather than the
      // query, so it needs a list whose collection is larger than its cap — and
      // `products` is already spoken for by the paging steps above, whose counts
      // a cap would change under them.
      //
      // `PRODUCTS_TABLE` is carried forward verbatim and `notes` declared after
      // it, deliberately: table identity is POSITIONAL, so introducing `notes`
      // at index 0 would read as `products` having been renamed and its columns
      // dropped, and the migration guard would refuse the boot.
      await test.step('APP-PAGES-LIST-BIND-005: a bound list draws at most listDisplay.maxItems rows', async () => {
        await emptyAppTables(executeQuery)
        await startServerWithSchema({
          name: 'list-max-items-app',
          tables: [
            PRODUCTS_TABLE,
            {
              id: 2,
              name: 'notes',
              permissions: FULL_ACCESS,
              fields: [{ name: 'title', type: 'single-line-text' }],
            },
          ],
          pages: [
            {
              id: '1',
              name: 'notes',
              path: '/notes',
              meta: { lang: 'en-US', title: 'Notes', description: 'Notes' },
              components: [
                {
                  type: 'list',
                  props: { 'data-testid': 'notes' },
                  dataSource: { table: 'notes' },
                  listDisplay: { maxItems: 2, itemTemplate: { title: '$record.title' } },
                },
              ],
            },
          ],
        } as never)
        for (const title of ['One', 'Two', 'Three', 'Four', 'Five']) {
          await executeQuery(`INSERT INTO notes (title) VALUES ('${title}')`)
        }

        await page.goto('/notes')

        // Five rows exist; two are drawn. Five so that a cap of two cannot be
        // read as a page size, an empty state, or the whole collection.
        const list = page.getByTestId('notes')
        await expect(list).toBeVisible()
        await expect(list.getByRole('listitem'), 'the declared cap was ignored').toHaveCount(2)
      })

      // A FOURTH boot, for the boundary where the cap meets the control. The step above proves the
      // cap slices the render; it cannot prove the control respects the cap, because its fixture
      // declares no control. This one puts the page size EQUAL to the cap, where a button would
      // offer rows the cap discards.
      //
      // Both tables are carried forward in the same order, for the positional
      // reason the third boot already gives.
      await test.step('APP-PAGES-LIST-BIND-006: should stop offering Load more once the cap is reached, not one click later', async () => {
        await emptyAppTables(executeQuery)
        await startServerWithSchema({
          name: 'list-capped-load-more-app',
          tables: [
            PRODUCTS_TABLE,
            {
              id: 2,
              name: 'notes',
              permissions: FULL_ACCESS,
              fields: [{ name: 'title', type: 'single-line-text' }],
            },
          ],
          pages: [
            {
              id: '1',
              name: 'catalogue',
              path: '/catalogue',
              meta: { lang: 'en-US', title: 'Catalogue', description: 'Product catalogue' },
              components: [
                {
                  type: 'list',
                  props: { id: 'catalogue' },
                  dataSource: { table: 'products', limit: 2 },
                  listDisplay: {
                    itemTemplate: ITEM_TEMPLATE,
                    loadMore: 'button',
                    maxItems: 2,
                  },
                },
              ],
            },
          ],
        } as never)
        await executeQuery([...THREE_PRODUCTS, ...TWO_MORE_PRODUCTS])

        await page.goto('/catalogue')
        await waitForIslandReady(page, '#catalogue')

        // The list is alive and capped — without this, the absence below is
        // satisfied by a list that never rendered.
        const capped = page.locator('#catalogue')
        await expect(capped.getByRole('listitem')).toHaveCount(2)
        await expect(
          capped.getByRole('button', { name: /more|load/i }),
          'a capped list still advertises rows it would discard on arrival'
        ).toHaveCount(0)
      })

      {
        await test.step('APP-PAGES-LIST-BIND-REGRESSION-2: a reader browses a catalogue whose list is placed through component references', async () => {
          await startServerWithSchema(referencedListApp, { freshDatabase: true })
          await executeQuery([...THREE_PRODUCTS])
          await page.goto('/catalogue')
          await waitForIslandReady(page, '#inline')
        })

        await test.step('APP-PAGES-LIST-BIND-007: a table-bound list placed through a component reference mounts its island and renders its rows', async () => {
          await expect(page.locator('#referenced')).toHaveAttribute('data-island', 'list')
          await waitForIslandReady(page, '#referenced')
          await expect(page.locator('#referenced [data-list-item]')).toHaveCount(3)
        })

        await test.step('APP-PAGES-LIST-BIND-008: a table-bound list nested inside a referenced component mounts its island when the reference itself is nested', async () => {
          await expect(page.locator('#template-nested')).toHaveAttribute('data-island', 'list')
          await waitForIslandReady(page, '#template-nested')
          await expect(page.locator('#template-nested [data-list-item]')).toHaveCount(3)
        })
      }

      {
        await test.step('APP-PAGES-LIST-BIND-REGRESSION-3: a reader scans a list whose metadata is formatted', async () => {
          await startServerWithSchema(invoicesApp, { freshDatabase: true })
          await executeQuery(invoiceIssuedThreeDaysAgo())
        })

        await test.step('APP-PAGES-LIST-BIND-009: item metadata is displayed in the format each metadata field declares', async () => {
          await page.goto('/invoices')
          await waitForIslandReady(page, '#invoices')
          const item = page.locator('#invoices [data-list-item]').filter({ hasText: 'F-2026-041' })
          await expect(item.locator('[data-list-meta="issued_at"]')).toHaveText(/3 days ago/)
          await expect(item.locator('[data-list-meta="amount"]')).toContainText('12,345.60')
        })
      }

      {
        const { user, item } =
          await test.step('APP-PAGES-LIST-BIND-REGRESSION-4: a reader scans an account list that names its owners and companies', async () => {
            // ONE boot: a second app in the same database would have to drop the
            // first one's columns, which a boot refuses as destructive.
            await startServerWithSchema(accountsApp, { freshDatabase: true })
            const { user } = await createAuthenticatedUser({
              email: 'camille.roux@fernhill.example',
              name: 'Camille Roux',
            })
            await executeQuery(ACCOUNT_ROWS(user.id))
            await page.goto('/accounts')
            await waitForIslandReady(page, '#accounts')
            const item = page
              .locator('#accounts [data-list-item]')
              .filter({ hasText: 'Harbor renewal' })

            return { user, item }
          })

        await test.step('APP-PAGES-LIST-BIND-010: the list island host names its type', async () => {
          await expect(page.locator('#accounts')).toHaveAttribute('data-component-type', 'list')
          await expect(page.locator('#accounts')).toHaveAttribute('data-component', 'list')
        })

        await test.step('APP-PAGES-LIST-BIND-011: the author class lands on the host', async () => {
          await expect(page.locator('#accounts')).toHaveClass(/\baccount-roll\b/)
        })

        await test.step('APP-PAGES-LIST-BIND-012: a user slot shows the account name', async () => {
          await expect(item.locator('[data-list-subtitle]')).toHaveText('Camille Roux')
          await expect(item).not.toContainText(user.id)
        })

        await test.step('APP-PAGES-LIST-BIND-013: a relationship slot shows its label, and a bare one its key', async () => {
          await expect(item.locator('[data-list-badge]')).toHaveText('Harbor Studio')
          await expect(item.locator('[data-list-meta="region"]')).toHaveText('2')
        })
      }

      {
        const { helios } =
          await test.step('APP-PAGES-LIST-BIND-REGRESSION-5: a reader scans a deal list in colour and in euros and opens a deal from it', async () => {
            await startServerWithSchema(dealListApp, { freshDatabase: true })
            await executeQuery(DEAL_ROWS)
            await page.goto('/pipeline')
            await waitForIslandReady(page, '#deal-list')
            const helios = page
              .locator('#deal-list [data-list-item]')
              .filter({ hasText: 'Helios clinical pilot' })

            return { helios }
          })

        await test.step('APP-PAGES-LIST-BIND-014: the badge paints the option colour', async () => {
          const gridWon = page
            .getByTestId('deals-grid')
            .locator('td[data-field="stage"] span')
            .filter({ hasText: 'Won' })
          expect(await chipPaint(helios.locator('[data-list-badge]'))).toEqual(
            await chipPaint(gridWon)
          )
        })

        await test.step('APP-PAGES-LIST-BIND-015: the amount is in euros', async () => {
          await expect(helios.locator('[data-list-meta="value"]')).toHaveText('€118,000.00')
        })

        await test.step('APP-PAGES-LIST-BIND-016: a click opens the deal', async () => {
          await helios.click()
          await expect(page.getByRole('dialog', { name: 'Deal' })).toContainText(
            'Helios clinical pilot'
          )
          await expect(page).toHaveURL(/[?&]record=1\b/)
        })

        await test.step('APP-PAGES-LIST-BIND-017: a feed item navigates to its deal', async () => {
          await page.goto('/feed')
          await waitForIslandReady(page, '#deal-feed')
          await page
            .locator('#deal-feed [data-list-item]')
            .filter({ hasText: 'Atlas tracking' })
            .click()
          await expect(page).toHaveURL(/\/pipeline\?record=3$/)
        })

        await test.step('APP-PAGES-LIST-BIND-024: a list item that navigates on click is announced as a link named after its title, one tab stop per item, and Enter follows it', async () => {
          await page.goto('/feed')
          await waitForIslandReady(page, '#deal-feed')
          const items = page.locator('#deal-feed [data-list-item]')
          await expect(items).toHaveCount(3)
          for (const [name, id] of [
            ['Helios clinical pilot', 1],
            ['Cardinal security review', 2],
            ['Atlas tracking', 3],
          ] as const) {
            const links = items.filter({ hasText: name }).getByRole('link')
            await expect(links).toHaveCount(1)
            await expect(links).toHaveAccessibleName(name)
            await expect(links).toHaveAttribute('href', `/pipeline?record=${String(id)}`)
          }
          await items.nth(0).getByRole('link').focus()
          await page.keyboard.press('Tab')
          await expect(items.nth(1).getByRole('link')).toBeFocused()
          await items.filter({ hasText: 'Atlas tracking' }).getByRole('link').focus()
          await page.keyboard.press('Enter')
          await expect(page).toHaveURL(/\/pipeline\?record=3$/)
          await expect(page.getByRole('dialog', { name: 'Deal' })).toContainText('Atlas tracking')
        })
      }

      {
        await test.step('APP-PAGES-LIST-BIND-REGRESSION-6: a reviewer with nothing to review is told so', async () => {
          // Leave the previous app before swapping it out. The step above ends
          // the moment `/pipeline?record=3` commits, while that document is
          // still fetching its deals and its island chunks. Re-booting under it
          // drops the `deals` table those fetches query, then stops the server
          // their chunk imports target, and a failed chunk import reloads the
          // page (the stale-deploy recovery), aborting the navigation below.
          await page.goto('about:blank')
          await startServerWithSchema(emptyQueueApp, { freshDatabase: true })
          await page.goto('/queue')
        })

        await test.step('APP-PAGES-LIST-BIND-018: both empty lists say so', async () => {
          await expect(page.locator('#template-queue')).toContainText('Nothing is waiting on you.')
          await expect(page.locator('#children-queue')).toContainText('No request to review.')
        })
      }

      {
        await test.step('APP-PAGES-LIST-BIND-REGRESSION-7: a reader scans a grants list whose budgets read in euros', async () => {
          await startServerWithSchema(grantsApp, { freshDatabase: true })
          await executeQuery([
            "INSERT INTO grants (funder, budget) VALUES ('Fondation Lumière', 48000)",
          ])
          await page.goto('/grants')
          await waitForIslandReady(page, '#grant-list')
        })

        await test.step('APP-PAGES-LIST-BIND-019: a plain number prints in the currency its options name', async () => {
          const meta = page
            .locator('#grant-list [data-list-item]')
            .filter({ hasText: 'Fondation Lumière' })
            .locator('[data-list-meta="budget"]')
          await expect(meta).toHaveText('€48,000.00')
        })
      }

      {
        await test.step('APP-PAGES-LIST-BIND-REGRESSION-8: a reader scans what goes out this year without the year', async () => {
          await startServerWithSchema(publishingApp, { freshDatabase: true })
          await executeQuery(publishingSeed())
          await page.goto('/pieces')
          await waitForIslandReady(page, '#piece-list')
        })

        await test.step('APP-PAGES-LIST-BIND-020: month and day this year, the year kept for another', async () => {
          await expect(publishedOn(page, 'Autumn launch')).toHaveText('Sep 22')
          await expect(publishedOn(page, 'Spring recap')).toHaveText('Mar 5, 2024')
        })
      }

      await test.step('APP-PAGES-LIST-BIND-035: a metadata entry on a select field reads by the option label in the page language', async () => {
        await startServerWithSchema(historyApp, { freshDatabase: true })
        await executeQuery([
          "INSERT INTO activities (notes, kind) VALUES ('Asked for a second quote', 'call'), ('Measured the south roof', 'Site visit')",
        ])
        for (const { path, call } of [
          { path: '/en/history', call: 'Phone call' },
          { path: '/fr/history', call: 'Appel téléphonique' },
        ]) {
          await page.goto(path)
          await waitForIslandReady(page, '#history')
          const kindOf = (notes: string) =>
            page
              .locator('#history [data-list-item]')
              .filter({ hasText: notes })
              .locator('[data-list-meta="kind"]')
          await expect(kindOf('Asked for a second quote')).toHaveText(call)
          await expect(kindOf('Measured the south roof')).toHaveText('Site visit')
        }
      })

      {
        // ── Story: was APP-PAGES-LIST-BIND-INFINITE-REGRESSION — on a screen the
        // first page overflows, so the scroll to the last item is real
        await page.setViewportSize(SHORT_VIEWPORT)

        const { items } =
          await test.step('APP-PAGES-LIST-BIND-INFINITE-REGRESSION: a reader scrolls the whole catalogue in one list', async () => {
            await startServerWithSchema(infiniteListApp, { freshDatabase: true })
            await executeQuery([...THREE_PRODUCTS, ...TWO_MORE_PRODUCTS])
            await page.goto('/catalogue')
            await waitForIslandReady(page, '#catalogue')
            const items = page.locator('#catalogue [data-list-item]')
            return { items }
          })

        await test.step('APP-PAGES-LIST-BIND-021: scrolling loads the next page until the catalogue is on screen', async () => {
          await expect(items).toHaveCount(2)
          await scrollLastItemToTop(items)
          await expect(items).toHaveCount(4)
          await scrollLastItemToTop(items)
          await expect(items).toHaveCount(5)
          await expect(page.getByRole('status')).toContainText('5 of 5 loaded')
        })
      }

      {
        // ── Story: a list inside the row of another list (-022, -023)
        await test.step("APP-PAGES-LIST-BIND-022: a list nested in another list's row draws its own records in every outer row", async () => {
          await startServerWithSchema(studioTeamsApp, { freshDatabase: true })
          await executeQuery(STUDIO_ROWS)
          await page.goto('/teams')
          await expect(
            page.locator('[data-testid="standalone-members"] .member-email')
          ).toHaveCount(3)
          await expect(page.locator('#teams .team-name')).toHaveText(['Team Brand', 'Team Product'])
          for (const team of ['Brand', 'Product']) {
            await expect(
              teamRow(page, team).locator('[data-testid="everyone"] .member-email'),
              team
            ).toHaveText([
              'Member camille@studio.example',
              'Member jonas@studio.example',
              'Member lea@studio.example',
            ])
          }
        })

        await test.step('APP-PAGES-LIST-BIND-023: a nested list reads its own filter, and an empty one says so', async () => {
          const brand = teamRow(page, 'Brand')
          await expect(brand.locator('[data-testid="design-leads"] .member-email')).toHaveText([
            'Member camille@studio.example',
          ])
          await expect(brand.locator('[data-testid="open-invitations"]')).toContainText(
            'No open invitation.'
          )
          await expect(brand.locator('[data-testid="open-invitations"]')).not.toContainText(
            'Invited'
          )
        })

        await test.step('APP-PAGES-LIST-BIND-025: a nested list keeps its sort and limit in every row, says so in an empty one, and draws only what its reader may read', async () => {
          // Same boot as -022: the briefs ride on the studio's own app.
          await executeQuery(BRIEF_ROWS)
          await page.goto('/briefs')
          await expect(briefRow(page, 'Brand').locator('.brief-title')).toHaveText([
            'Website refresh',
            'Spring campaign',
          ])
          await expect(page.locator('#team-briefs').getByText('Zine relaunch')).toHaveCount(0)
          await expect(
            briefRow(page, 'Product').locator('[data-testid="latest-briefs"]')
          ).toContainText('No brief yet.')
          await expect(briefRow(page, 'Product').locator('.brief-title')).toHaveCount(0)
        })

        await test.step('APP-PAGES-LIST-BIND-026: a nested list costs the same statements however many rows it fills, and reads no record of a row the page does not draw', async () => {
          // Its own spawn boot: the cost header is read from the process environment.
          await startServerWithSchema(authorsBooksApp, {
            freshDatabase: true,
            mode: 'spawn',
            env: { SOVRIUM_DB_QUERY_HEADER: 'on' },
          })
          await executeQuery(SHELF_ROWS)
          await readCost(page, '/two')
          await readCost(page, '/ten')
          const two = await readCost(page, '/two')
          const ten = await readCost(page, '/ten')
          // cost-compare: uncached -- an anonymous reader's page rows are never kept: both pages are computed (the rows read prove it)
          expect(ten.queries, `two rows: ${two.queries} statements, ten rows: ${ten.queries}`).toBe(
            two.queries
          )
          expect(ten.rows).toBeGreaterThanOrEqual(19)
          expect(ten.rows, `the page of ten authors read ${ten.rows} rows`).toBeLessThan(100)
          await page.goto('/ten')
          const rowOf = (author: string) =>
            page.locator('#authors .author-row').filter({ hasText: author })
          await expect(page.locator('#authors .author-row')).toHaveCount(10)
          await expect(rowOf('Author 01').locator('.book-title')).toHaveText(['Book of Author 01'])
          await expect(rowOf('Author 09').locator('.book-title')).toHaveText(['Book of Author 09'])
          await expect(rowOf('Author 10').locator('[data-testid="books"]')).toContainText(
            'No book yet.'
          )
          await expect(page.locator('#authors').getByText(/Shelf copy/)).toHaveCount(0)
        })

        await test.step('APP-PAGES-LIST-BIND-030: a nested list naming the fields it reads, id among them, draws its records with those fields', async () => {
          await page.goto('/slim')
          const shelf = (author: string) =>
            page.locator('#authors .author-row').filter({ hasText: author }).locator('.book-title')
          await expect(page.locator('#authors .author-name')).toHaveText(['Author 01', 'Author 02'])
          await expect(shelf('Author 01')).toHaveText([/^No\. \d+: Book of Author 01$/])
          await expect(shelf('Author 02')).toHaveText([/^No\. \d+: Book of Author 02$/])
        })

        await test.step('APP-PAGES-LIST-BIND-027: on an app with no auth block, a page over a table whose read rule hides some rows reads only the rows it draws', async () => {
          // Its own spawn boot, the cost header on; the @spec runs both engines.
          await startServerWithSchema(publicGazetteApp, {
            freshDatabase: true,
            mode: 'spawn',
            env: { SOVRIUM_DB_QUERY_HEADER: 'on' },
          })
          await executeQuery(twelveHundredPosts('posts'))
          await executeQuery(twelveHundredPosts('archive'))
          for (const path of ['/latest', '/posts', '/archive']) await readCost(page, path)
          const latest = await readCost(page, '/latest')
          expect(latest.rows, `the five-post page read ${latest.rows} rows`).toBeLessThan(50)
          const posts = await readCost(page, '/posts')
          const archive = await readCost(page, '/archive')
          expect(archive.rows).toBeLessThan(1200)
          expect(posts.rows, `posts ${posts.rows}, archive ${archive.rows}`).toBeLessThanOrEqual(
            archive.rows
          )
          const served = await recordsApiAnswer(page, 'posts')
          expect(served.total).toBe(600)
          const onPosts = await drawnOn(page, '/posts')
          expect(onPosts.titles).toEqual(served.titles)
          expect(onPosts.count).toContain('600')
        })

        await test.step('APP-PAGES-LIST-BIND-028: on an app with sign-in, a ruled page reads only the rows it draws, for a visitor and for a signed-in reader whose rule names her', async () => {
          await startServerWithSchema(newsroomApp, {
            freshDatabase: true,
            mode: 'spawn',
            env: { SOVRIUM_DB_QUERY_HEADER: 'on' },
          })
          await executeQuery(twelveHundredPosts('posts'))
          await executeQuery(TWELVE_HUNDRED_TASKS)
          await readCost(page, '/latest')
          const latest = await readCost(page, '/latest')
          expect(latest.rows, `the visitor's page read ${latest.rows} rows`).toBeLessThan(50)
          await createAuthenticatedMember({ email: 'nina@newsroom.example', name: 'Nina Duval' })
          await readCost(page, '/my-tasks')
          await readCost(page, '/my-task-count')
          const mineList = await taskPageLiveThenAgain(page, '/my-tasks', executeQuery)
          const mine = await taskPageLiveThenAgain(page, '/my-task-count', executeQuery)
          expect(
            mineList.live.rows,
            `Nina's task page read ${mineList.live.rows} rows`
          ).toBeLessThan(50)
          expect(
            mine.live.rows,
            `Nina's counted task page read ${mine.live.rows} rows`
          ).toBeLessThan(250)
          expect(mineList.again.rows).toBeLessThanOrEqual(mineList.live.rows)
          expect(mine.again.rows).toBeLessThanOrEqual(mine.live.rows)
          const servedTasks = await recordsApiAnswer(page, 'tasks')
          expect(servedTasks.total).toBe(200)
          const ninaView = await drawnOn(page, '/my-task-count')
          expect(ninaView.titles).toEqual(servedTasks.titles)
          expect(ninaView.count).toContain('200')
        })

        await test.step('APP-PAGES-LIST-BIND-029: a list nested in each row of another list, over a ruled table, costs no more rows than the same list over a table holding only the rows its reader may read', async () => {
          await startServerWithSchema(nestedShelvesApp, {
            freshDatabase: true,
            mode: 'spawn',
            env: { SOVRIUM_DB_QUERY_HEADER: 'on' },
          })
          await executeQuery(TEN_AUTHORS)
          await executeQuery(thirtyBooksEach('books'))
          await executeQuery(thirtyBooksEach('editions'))
          await readCost(page, '/books')
          await readCost(page, '/editions')
          const books = await readCost(page, '/books')
          const editions = await readCost(page, '/editions')
          expect(books.rows, `books ${books.rows}, editions ${editions.rows}`).toBeLessThanOrEqual(
            editions.rows
          )
          await page.goto('/books')
          await expect(
            page
              .locator('#authors .author-row')
              .filter({ hasText: 'Author 101' })
              .locator('.book-title')
          ).toHaveText(['Shelf 101 book 130', 'Shelf 101 book 128'])
          await expect(page.locator('#authors').getByText('book 129')).toHaveCount(0)
        })

        await test.step('APP-PAGES-LIST-BIND-031: a list or a container drawing rows with no limit and no page size draws at most 1,000 rows, reads no more, and ends with a line giving the number its reader may read', async () => {
          // Its own spawn boot, the cost header on; the @spec runs both engines.
          await startServerWithSchema(openGazetteApp, {
            freshDatabase: true,
            mode: 'spawn',
            env: { SOVRIUM_DB_QUERY_HEADER: 'on' },
          })
          await executeQuery(twentyFourHundredPosts)
          await executeQuery(TWELVE_NOTICES)
          await readCost(page, '/everything')
          const everything = await readCost(page, '/everything')
          expect(everything.rows, `the unbounded list read ${everything.rows} rows`).toBeLessThan(
            1200
          )
          await page.goto('/everything')
          const titles = page.locator('#titles .post-title')
          await expect(titles).toHaveCount(1000)
          await expect(titles.first()).toHaveText('Post 1002')
          await expect(titles.last()).toHaveText('Post 3000')
          const listText = (await page.locator('#titles').textContent()) ?? ''
          expect(listText).toMatch(/\b1,000\b/)
          expect(listText).toMatch(/\b1,200\b/)
          expect(listText).not.toMatch(/2,400/)
          await page.goto('/cards')
          await expect(page.locator('#cards .post-card')).toHaveCount(1000)
          expect((await page.locator('#cards').textContent()) ?? '').toMatch(/\b1,200\b/)
          await page.goto('/notices')
          await expect(page.locator('#notices .notice-title')).toHaveCount(12)
          expect((await page.locator('#notices').textContent()) ?? '').not.toMatch(/\d/)
        })

        await test.step('APP-PAGES-LIST-BIND-032: a list nested in each row of another list, with no limit of its own, draws at most 100 rows in each row and says how many of that row’s records its reader may read', async () => {
          await startServerWithSchema(openShelvesApp, { freshDatabase: true })
          await executeQuery(THREE_AUTHORS)
          await executeQuery(threeHundredBooksEach)
          await page.goto('/shelves')
          const rowOf = (author: string) =>
            page.locator('#authors .author-row').filter({ hasText: author })
          await expect(page.locator('#authors .author-row')).toHaveCount(3)
          for (const author of ['Author 101', 'Author 102', 'Author 103']) {
            const books = rowOf(author).locator('.book-title')
            await expect(books).toHaveCount(100)
            await expect(books.first()).toHaveText(`Shelf ${author.slice(-3)} book 1002`)
            await expect(books.last()).toHaveText(`Shelf ${author.slice(-3)} book 1200`)
            const rowText = (await rowOf(author).textContent()) ?? ''
            expect(rowText).toMatch(/\b100\b/)
            expect(rowText).toMatch(/\b150\b/)
            expect(rowText).not.toMatch(/\b300\b/)
          }
        })

        await test.step('APP-PAGES-LIST-BIND-033: `$record.<user field>.name` in a list row prints the account’s name, and nothing when it holds none', async () => {
          await startServerWithSchema(attendanceRollApp(FULL_ACCESS), { freshDatabase: true })
          const { user: ada } = await createAuthenticatedMember({
            email: 'ada.lovelace@analytical.example',
            name: 'Ada Lovelace',
          })
          await executeQuery(ROLL_ROWS(ada.id))
          await page.goto('/roll')
          await expect(rollRow(page, 'A1').locator('.seat')).toHaveText('Seat A1')
          await expect(rollRow(page, 'B2').locator('.seat')).toHaveText('Seat B2')
          await expect(rollRow(page, 'A1').locator('.person-name')).toHaveText('Name: Ada Lovelace')
          await expect(rollRow(page, 'A1')).not.toContainText(ada.id)
          await expect(rollRow(page, 'A1')).not.toContainText('.name')
          await expect(rollRow(page, 'A1').locator('.person-bare')).toHaveText('Bare: Ada Lovelace')
          await expect(rollRow(page, 'B2').locator('.person-name')).toHaveText('Name:')
          await signOut()
        })

        await test.step('APP-PAGES-LIST-BIND-034: a user field hidden from the reader prints nothing of the account', async () => {
          await startServerWithSchema(
            attendanceRollApp({
              ...FULL_ACCESS,
              read: ['admin', 'member'],
              fields: [{ field: 'person', read: ['admin'], write: ['admin'] }],
            }),
            { freshDatabase: true }
          )
          const { user: grace } = await createAuthenticatedAdmin({
            email: 'grace.hopper@navy.example',
            name: 'Grace Hopper',
          })
          await executeQuery(ROLL_ROWS(grace.id))
          await signOut()
          await createAuthenticatedMember({ email: 'linus.pauling@caltech.example', name: 'Linus' })
          await page.goto('/roll')
          await expect(rollRow(page, 'A1').locator('.seat')).toHaveText('Seat A1')
          await expect(rollRow(page, 'A1')).not.toContainText('Grace Hopper')
          await expect(rollRow(page, 'A1')).not.toContainText(grace.id)
          const html = await (await page.request.get('/roll')).text()
          expect(html).not.toContain('Grace Hopper')
          expect(html).not.toContain(grace.id)
        })
      }
    }
  )

  /**
   * `listDisplay.maxItems` caps what the list DRAWS.
   *
   * It bounds the RENDER and leaves the fetch alone: `ListIsland` slices the rows it draws to the
   * cap.
   */
  test(
    'APP-PAGES-LIST-BIND-005: should draw at most listDisplay.maxItems rows',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a bound list capped at two, over five rows. Five so a cap of two
      // cannot be confused with a page size, an empty state, or the collection.
      await startServerWithSchema({
        name: 'list-max-items-app',
        tables: [
          {
            name: 'notes',
            fields: [{ name: 'title', type: 'single-line-text' }],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
        pages: [
          {
            id: '1',
            name: 'notes',
            path: '/',
            meta: { lang: 'en-US', title: 'Notes', description: 'Notes' },
            components: [
              {
                type: 'list',
                props: { 'data-testid': 'notes' },
                dataSource: { table: 'notes' },
                listDisplay: {
                  maxItems: 2,
                  itemTemplate: { title: '$record.title' },
                },
              },
            ],
          },
        ],
      })
      for (const title of ['One', 'Two', 'Three', 'Four', 'Five']) {
        await executeQuery(`INSERT INTO notes (title) VALUES ('${title}')`)
      }
      // WHEN: the page renders the bound list
      await page.goto('/')

      // THEN: two rows, not five.
      const list = page.getByTestId('notes')
      await expect(list).toBeVisible()
      await expect(list.getByRole('listitem'), 'the declared cap was ignored').toHaveCount(2)

      // AND — THE CAP IS A CAP, NOT A PAGE SIZE. Nothing offers to load the
      // other three: a list that capped its render and then advertised more
      // would be a paginated list wearing a cap's name.
      //
      // Weak here, deliberately, and `-006` is the strong form. This fixture declares no
      // `loadMore`, so the control cannot render whatever the cap does — the assertion holds for a
      // reason unrelated to the cap. It holds that an undeclared control is never rendered; it is
      // not evidence about `maxItems`.
      await expect(list.getByRole('button', { name: /more|load/i })).toHaveCount(0)
    }
  )

  /**
   * The cap and the Load more control, at the boundary where they meet.
   *
   * `-005` proves the cap slices the render. It cannot prove the control respects the cap, because
   * its fixture asks for no control. This one does, and puts the page size EQUAL to the cap.
   *
   * ─── WHY EQUALITY IS THE INTERESTING NUMBER ────────────────────────────────
   *
   * With a cap of two and a page of two, two records are loaded and two are drawn: nothing has been
   * CLIPPED yet, but the cap has been REACHED. The control asks which, and is not offered.
   *
   * Offered there, it would fetch the next two rows, which the cap immediately slices off: one
   * click that visibly does nothing. A list still below its cap reaches its next page.
   *
   * ─── THE ORACLE IS THE CONTROL, AND THEN THE CLICK ─────────────────────────
   *
   * Asserting only the control's absence would pass on a list that failed to mount. So the row
   * count is checked first — the list is alive and capped — and the click is asserted as a second,
   * independent statement: if the control IS offered, using it must change something.
   */
  test(
    'APP-PAGES-LIST-BIND-006: should stop offering Load more once the cap is reached, not one click later',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: five products behind a two-record page, a Load more control, and
      // a cap EQUAL to the page size
      await startServerWithSchema({
        ...pagedListApp,
        name: 'list-capped-load-more-app',
        pages: [
          {
            ...pagedListApp.pages[0],
            components: [
              {
                type: 'list' as const,
                props: { id: 'catalogue' },
                dataSource: { table: 'products', limit: 2 },
                listDisplay: {
                  itemTemplate: ITEM_TEMPLATE,
                  loadMore: 'button' as const,
                  maxItems: 2,
                },
              },
            ],
          },
        ],
      })
      await executeQuery([...THREE_PRODUCTS, ...TWO_MORE_PRODUCTS])

      // WHEN: the reader opens the catalogue and the island has mounted
      await page.goto('/catalogue')
      await waitForIslandReady(page, '#catalogue')

      // THEN — THE CONTROL, which is the list alive and capped. Without it the
      // absence below is satisfied by a list that never rendered.
      const list = page.locator('#catalogue')
      await expect(list.getByRole('listitem')).toHaveCount(2)

      // AND: nothing offers to load more. The list has drawn everything it is
      // allowed to draw, so the control has no work left that the reader could
      // see.
      await expect(
        list.getByRole('button', { name: /more|load/i }),
        'a capped list still advertises rows it would discard on arrival'
      ).toHaveCount(0)
    }
  )

  test(
    'APP-PAGES-LIST-BIND-007: a table-bound list placed through a component reference mounts its island and renders its rows',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: the list declared once in `app.components` and placed on the page
      // by `{ component: 'product-list' }`, beside the same list written inline,
      // over a `products` table holding three rows
      await startServerWithSchema(referencedListApp)
      await executeQuery([...THREE_PRODUCTS])

      // WHEN: the reader opens the catalogue
      await page.goto('/catalogue')

      // THEN (control): the inline list mounts and renders the three rows
      await expect(page.locator('#inline')).toHaveAttribute('data-island', 'list')
      await waitForIslandReady(page, '#inline')
      await expect(page.locator('#inline [data-list-item]')).toHaveCount(3)

      // THEN: the referenced list emits its island host too, rather than the bare
      // `<ul>` the fall-through renders when the island props were never stamped
      await expect(page.locator('#referenced')).toHaveAttribute('data-island', 'list')

      // AND: it renders the same rows, filled from each record
      await waitForIslandReady(page, '#referenced')
      await expect(page.locator('#referenced [data-list-item]')).toHaveCount(3)
      await expect(
        page.locator('#referenced [data-list-item]').filter({ hasText: 'Comandante C40' })
      ).toContainText('Hand grinder')
    }
  )

  test(
    'APP-PAGES-LIST-BIND-008: a table-bound list nested inside a referenced component mounts its island when the reference itself is nested',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: a reusable `product-column` whose template is a container holding
      // the list, placed by reference inside a page container — both levels of
      // nesting a block meets once installed into a real layout
      await startServerWithSchema(referencedListApp)
      await executeQuery([...THREE_PRODUCTS])

      // WHEN: the reader opens the catalogue
      await page.goto('/catalogue')
      await waitForIslandReady(page, '#inline')

      // THEN: the list inside the referenced template mounts its island
      await expect(page.locator('#template-nested')).toHaveAttribute('data-island', 'list')

      // AND: renders one item per record, with the template's slots filled
      await waitForIslandReady(page, '#template-nested')
      const items = page.locator('#template-nested [data-list-item]')
      await expect(items).toHaveCount(3)
      await expect(
        items.filter({ hasText: 'Acaia Pearl' }).locator('[data-list-badge]')
      ).toHaveText('Measuring')
    }
  )

  test(
    'APP-PAGES-LIST-BIND-009: item metadata is displayed in the format each metadata field declares',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: an invoice list whose metadata shows the issue date as an
      // elapsed time and the amount as money, over one invoice issued three
      // days ago for 12,345.60
      await startServerWithSchema(invoicesApp)
      await executeQuery(invoiceIssuedThreeDaysAgo())

      // WHEN: the reader opens the list
      await page.goto('/invoices')
      await waitForIslandReady(page, '#invoices')
      const item = page.locator('#invoices [data-list-item]').filter({ hasText: 'F-2026-041' })
      await expect(item).toBeVisible()

      // THEN: the date reads as an elapsed time, not as a raw timestamp
      await expect(item.locator('[data-list-meta="issued_at"]')).toHaveText(/3 days ago/)
      await expect(item).not.toContainText('T0')

      // AND: the amount is written as money, thousands grouped
      await expect(item.locator('[data-list-meta="amount"]')).toContainText('12,345.60')
    }
  )
})

// ─────────────────────────────────────────────────────────────────────────────
// A list item reads like the grid row it stands for, and opens its record
// (APP-PAGES-LIST-BIND-014..017)
//
// A list item's badge bound to a coloured `single-select` paints the option colour the grid cell
// paints; a `format: currency` metadata prints in the field's currency; and `onRowClick` opens the
// record the item names, as a grid row does.
// ─────────────────────────────────────────────────────────────────────────────

/** Deals with a coloured stage and a euro value, drawn as a grid AND a list. */
const dealListApp = {
  name: 'deal-list',
  tables: [
    {
      id: 1,
      name: 'deals',
      permissions: FULL_ACCESS,
      fields: [
        { name: 'name', type: 'single-line-text' },
        {
          name: 'stage',
          type: 'single-select',
          options: [
            { value: 'Won', color: '#16A34A' },
            { value: 'Lost', color: '#DC2626' },
            { value: 'Qualified' },
          ],
        },
        { name: 'value', type: 'currency', currency: 'EUR', precision: 2 },
      ],
    },
  ],
  pages: [
    {
      name: 'pipeline',
      path: '/pipeline',
      meta: { lang: 'en-US', title: 'Pipeline', description: 'Open and closed deals' },
      components: [
        {
          type: 'table',
          props: { 'data-testid': 'deals-grid' },
          dataSource: { table: 'deals' },
          columns: [
            { field: 'name', label: 'Deal' },
            { field: 'stage', label: 'Stage' },
            { field: 'value', label: 'Value', format: 'currency' },
          ],
        },
        {
          type: 'list',
          props: { id: 'deal-list' },
          dataSource: { table: 'deals' },
          onRowClick: { action: 'openSheet', component: 'deal-detail' },
          listDisplay: {
            itemTemplate: {
              title: '$record.name',
              badge: '$record.stage',
              metadata: [{ field: 'value', format: 'currency' }],
            },
          },
        },
        {
          type: 'sheet',
          id: 'deal-detail',
          canEdit: false,
          props: { title: 'Deal' },
          dataSource: { table: 'deals' },
          recordFields: [{ name: 'name', type: 'single-line-text', label: 'Deal' }],
        },
      ],
    },
    {
      name: 'feed',
      path: '/feed',
      meta: { lang: 'en-US', title: 'Feed', description: 'Deals as a feed' },
      components: [
        {
          type: 'list',
          props: { id: 'deal-feed' },
          dataSource: { table: 'deals' },
          onRowClick: { type: 'navigate', path: '/pipeline?record=$record.id' },
          listDisplay: { itemTemplate: { title: '$record.name' } },
        },
      ],
    },
  ],
} as const

const DEAL_ROWS = [
  "INSERT INTO deals (name, stage, value) VALUES ('Helios clinical pilot', 'Won', 118000), ('Cardinal security review', 'Lost', 96000), ('Atlas tracking', 'Qualified', 47000)",
]

/** The paint a chip carries — what the eye compares between two surfaces. */
async function chipPaint(chip: Locator) {
  return chip.evaluate((element) => {
    const style = getComputedStyle(element)
    return {
      background: style.backgroundColor,
      color: style.color,
      border: style.borderTopColor,
    }
  })
}

/**
 * A "waiting on you" queue with nothing in it: an item-template list and a
 * list drawn from `children`, both declaring an empty message.
 */
const emptyQueueApp = {
  name: 'empty-queue',
  tables: [
    {
      id: 1,
      name: 'approvals',
      permissions: FULL_ACCESS,
      fields: [{ name: 'request', type: 'single-line-text' }],
    },
  ],
  pages: [
    {
      name: 'queue',
      path: '/queue',
      meta: { lang: 'en-US', title: 'Queue', description: 'What waits on you' },
      components: [
        {
          type: 'list',
          props: { id: 'template-queue' },
          dataSource: { table: 'approvals' },
          listDisplay: {
            itemTemplate: { title: '$record.request' },
            emptyMessage: 'Nothing is waiting on you.',
          },
        },
        {
          type: 'list',
          props: { id: 'children-queue' },
          dataSource: { table: 'approvals' },
          listDisplay: { emptyMessage: 'No request to review.' },
          children: [{ type: 'text', content: '$record.request' }],
        },
      ],
    },
  ],
} as const

/**
 * What was said to a customer, in two languages, drawn as a grid AND a list
 * (`-035`): one kind labelled by a translation key, one with no label.
 */
const historyApp = {
  name: 'contact-history',
  languages: {
    default: 'en',
    supported: [
      { code: 'en', locale: 'en-US', label: 'English' },
      { code: 'fr', locale: 'fr-FR', label: 'Français' },
    ],
    translations: {
      en: { 'kind.call': 'Phone call' },
      fr: { 'kind.call': 'Appel téléphonique' },
    },
  },
  tables: [
    {
      id: 1,
      name: 'activities',
      permissions: FULL_ACCESS,
      fields: [
        { name: 'notes', type: 'single-line-text' },
        {
          name: 'kind',
          type: 'single-select',
          options: [{ value: 'call', label: '$t:kind.call' }, { value: 'Site visit' }],
        },
      ],
    },
  ],
  pages: [
    {
      name: 'history',
      path: '/history',
      meta: { title: 'History', description: 'What was said, the latest first' },
      components: [
        {
          type: 'table',
          props: { 'data-testid': 'history-grid' },
          dataSource: { table: 'activities' },
          columns: [{ field: 'notes' }, { field: 'kind' }],
        },
        {
          type: 'list',
          props: { id: 'history' },
          dataSource: { table: 'activities' },
          listDisplay: {
            itemTemplate: { title: '$record.notes', metadata: [{ field: 'kind' }] },
          },
        },
      ],
    },
  ],
} as const

const grantsApp = {
  name: 'grants-list',
  tables: [
    {
      id: 1,
      name: 'grants',
      permissions: FULL_ACCESS,
      fields: [
        { name: 'funder', type: 'single-line-text' },
        { name: 'budget', type: 'number' },
      ],
    },
  ],
  pages: [
    {
      name: 'grants',
      path: '/grants',
      meta: { lang: 'en-US', title: 'Grants', description: 'Grants we applied for' },
      components: [
        {
          type: 'list',
          props: { id: 'grant-list' },
          dataSource: { table: 'grants' },
          listDisplay: {
            itemTemplate: {
              title: '$record.funder',
              metadata: [{ field: 'budget', format: 'currency', options: { currency: 'EUR' } }],
            },
          },
        },
      ],
    },
  ],
} as const

const publishingApp = {
  name: 'publishing-list',
  tables: [
    {
      id: 1,
      name: 'pieces',
      permissions: FULL_ACCESS,
      fields: [
        { name: 'title', type: 'single-line-text' },
        { name: 'publish_at', type: 'date' },
      ],
    },
  ],
  pages: [
    {
      name: 'pieces',
      path: '/pieces',
      meta: { lang: 'en-US', title: 'Pieces', description: 'What goes out and when' },
      components: [
        {
          type: 'list',
          props: { id: 'piece-list' },
          dataSource: { table: 'pieces' },
          listDisplay: {
            itemTemplate: {
              title: '$record.title',
              metadata: [{ field: 'publish_at', format: 'short-date' }],
            },
          },
        },
      ],
    },
  ],
} as const

test.describe('US-PAGES-DATA-COMPONENTS-DATA-BINDING-TABLE-BOUND-LIST: a list item reads like its grid row and opens its record', () => {
  test(
    'APP-PAGES-LIST-BIND-014: a list badge bound to a coloured option paints the colour the grid cell paints for the same value',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: a won deal (Won declares #16A34A) and a qualified one (no colour),
      // drawn as a grid and as a list on the same page
      await startServerWithSchema(dealListApp)
      await executeQuery(DEAL_ROWS)
      await page.goto('/pipeline')
      await waitForIslandReady(page, '#deal-list')

      // THEN (control): the grid cell paints Won with a fill
      const gridWon = page
        .getByTestId('deals-grid')
        .locator('td[data-field="stage"] span')
        .filter({ hasText: 'Won' })
      const expected = await chipPaint(gridWon)
      expect(expected.background).not.toBe('rgba(0, 0, 0, 0)')

      // WHEN: the reader looks at the same deal in the list
      const listWon = page
        .locator('#deal-list [data-list-item]')
        .filter({ hasText: 'Helios clinical pilot' })
        .locator('[data-list-badge]')
      await expect(listWon).toHaveText('Won')

      // THEN: the list badge carries the same fill, ink and edge
      expect(await chipPaint(listWon)).toEqual(expected)

      // AND (control): an option without a colour stays the same neutral chip
      // on both surfaces
      const gridQualified = page
        .getByTestId('deals-grid')
        .locator('td[data-field="stage"] span')
        .filter({ hasText: 'Qualified' })
      const listQualified = page
        .locator('#deal-list [data-list-item]')
        .filter({ hasText: 'Atlas tracking' })
        .locator('[data-list-badge]')
      expect(await chipPaint(listQualified)).toEqual(await chipPaint(gridQualified))
    }
  )

  test(
    'APP-PAGES-LIST-BIND-015: currency metadata reads in the field currency, as the grid cell prints it',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: a deal worth 118,000 euros on an English page
      await startServerWithSchema(dealListApp)
      await executeQuery(DEAL_ROWS)
      await page.goto('/pipeline')
      await waitForIslandReady(page, '#deal-list')

      // THEN (control): the grid cell prints the amount in euros
      await expect(
        page
          .getByTestId('deals-grid')
          .getByRole('row')
          .filter({ hasText: 'Helios clinical pilot' })
          .locator('td[data-field="value"]')
      ).toHaveText('€118,000.00')

      // WHEN: the reader reads the same deal in the list
      const item = page
        .locator('#deal-list [data-list-item]')
        .filter({ hasText: 'Helios clinical pilot' })

      // THEN: the metadata prints the same amount, in euros, never in dollars
      await expect(item.locator('[data-list-meta="value"]')).toHaveText('€118,000.00')
      await expect(item).not.toContainText('$')
    }
  )

  test(
    'APP-PAGES-LIST-BIND-016: clicking a list item with onRowClick openSheet opens that record in the drawer and puts it in the address',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: the pipeline list, whose items open the deal drawer
      await startServerWithSchema(dealListApp)
      await executeQuery(DEAL_ROWS)
      await page.goto('/pipeline')
      await waitForIslandReady(page, '#deal-list')

      // WHEN: the reader clicks the Cardinal deal
      await page
        .locator('#deal-list [data-list-item]')
        .filter({ hasText: 'Cardinal security review' })
        .click()

      // THEN: the drawer opens on that deal
      const drawer = page.getByRole('dialog', { name: 'Deal' })
      await expect(drawer).toBeVisible()
      await expect(drawer).toContainText('Cardinal security review')

      // AND: the address names the record, as a grid row click does
      await expect(page).toHaveURL(/[?&]record=2\b/)
    }
  )

  test(
    'APP-PAGES-LIST-BIND-017: clicking a list item with onRowClick navigate follows the path with the item record values',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: a feed whose items navigate to the pipeline, opened on the item
      await startServerWithSchema(dealListApp)
      await executeQuery(DEAL_ROWS)
      await page.goto('/feed')
      await waitForIslandReady(page, '#deal-feed')

      // WHEN: the reader clicks Atlas tracking
      await page
        .locator('#deal-feed [data-list-item]')
        .filter({ hasText: 'Atlas tracking' })
        .click()

      // THEN: the browser is on the pipeline with Atlas opened
      await expect(page).toHaveURL(/\/pipeline\?record=3$/)
      await expect(page.getByRole('dialog', { name: 'Deal' })).toContainText('Atlas tracking')
    }
  )

  test(
    'APP-PAGES-LIST-BIND-024: a list item that navigates on click is announced as a link named after its title, one tab stop per item, and Enter follows it',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: a feed whose items navigate to the pipeline, opened on the item
      await startServerWithSchema(dealListApp)
      await executeQuery(DEAL_ROWS)

      // WHEN: the reader opens the feed
      await page.goto('/feed')
      await waitForIslandReady(page, '#deal-feed')
      const items = page.locator('#deal-feed [data-list-item]')
      await expect(items).toHaveCount(3)

      // THEN: each item exposes exactly one link, named after its title, to the
      // path its row click follows
      for (const [name, id] of [
        ['Helios clinical pilot', 1],
        ['Cardinal security review', 2],
        ['Atlas tracking', 3],
      ] as const) {
        const links = items.filter({ hasText: name }).getByRole('link')
        await expect(links).toHaveCount(1)
        await expect(links).toHaveAccessibleName(name)
        await expect(links).toHaveAttribute('href', `/pipeline?record=${String(id)}`)
      }

      // AND: the link is the item's one tab stop: Tab from the first item's link
      // lands on the second item's link, not on the item around it
      await items.nth(0).getByRole('link').focus()
      await page.keyboard.press('Tab')
      await expect(items.nth(1).getByRole('link')).toBeFocused()

      // WHEN: the reader moves to the Atlas link and presses Enter
      await items.filter({ hasText: 'Atlas tracking' }).getByRole('link').focus()
      await page.keyboard.press('Enter')

      // THEN: the browser is on the pipeline with Atlas opened
      await expect(page).toHaveURL(/\/pipeline\?record=3$/)
      await expect(page.getByRole('dialog', { name: 'Deal' })).toContainText('Atlas tracking')
    }
  )

  test(
    'APP-PAGES-LIST-BIND-018: a data-bound list with no rows shows its empty message, however its items are drawn',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: an approvals queue with nothing in it
      await startServerWithSchema(emptyQueueApp)

      // WHEN: the reader opens it
      await page.goto('/queue')

      // THEN: the item-template list says nothing is waiting
      await expect(page.locator('#template-queue')).toContainText('Nothing is waiting on you.')

      // AND: so does the list drawn from children
      await expect(page.locator('#children-queue')).toContainText('No request to review.')
    }
  )

  // ─── A currency for a number that declares none (APP-PAGES-LIST-BIND-019) ───
  //
  // A `currency` field carries its own code, and `-015` holds that the list prints it. A plain
  // `number` column carries none: a `format: currency` entry on it names its currency in its
  // options, as a KPI does with `kpiFormat.options.currency`.

  test(
    'APP-PAGES-LIST-BIND-019: a currency metadata entry on a plain number reads in the currency its options name',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: a grant whose budget is a plain number (48000), listed with
      // `format: currency, options: { currency: EUR }`
      await startServerWithSchema(grantsApp)
      await executeQuery([
        "INSERT INTO grants (funder, budget) VALUES ('Fondation Lumière', 48000)",
      ])

      // WHEN: the reader opens the list
      await page.goto('/grants')
      await waitForIslandReady(page, '#grant-list')
      const item = page
        .locator('#grant-list [data-list-item]')
        .filter({ hasText: 'Fondation Lumière' })

      // THEN: the amount prints in euros, as the page language writes euros
      const euros = await page.evaluate(() =>
        new Intl.NumberFormat('en-US', { style: 'currency', currency: 'EUR' }).format(48_000)
      )
      await expect(item.locator('[data-list-meta="budget"]')).toHaveText(euros)

      // AND: never in dollars, the fallback a number without a code gets
      await expect(item).not.toContainText('$')
    }
  )

  // ─── A short-date of this year drops its year (APP-PAGES-LIST-BIND-020) ───
  //
  // A list row's `short-date` metadata drops the year of a date of the current year. The list
  // shares the grid's formatter, so it follows the same rule (APP-PAGES-DATATABLE-LOCALE-014) —
  // this pins that it does.

  test(
    'APP-PAGES-LIST-BIND-020: a short-date metadata entry of the current year shows month and day only, and one of another year keeps its year',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: a list of pieces on an English page, each row printing
      // `publish_at` as `short-date`
      await startServerWithSchema(publishingApp)
      await executeQuery(publishingSeed())

      // WHEN: the reader opens the list
      await page.goto('/pieces')
      await waitForIslandReady(page, '#piece-list')

      // THEN: this year's piece reads month and day, no year
      await expect(publishedOn(page, 'Autumn launch')).toHaveText('Sep 22')

      // AND: the 2024 piece keeps its year
      await expect(publishedOn(page, 'Spring recap')).toHaveText('Mar 5, 2024')
    }
  )

  // ─── A select in the metadata reads by its label (APP-PAGES-LIST-BIND-035) ───
  //
  // A row's `metadata` entry over a `single-select` prints the option's label, as the title slot,
  // the grid, a board card and a form do.

  test(
    'APP-PAGES-LIST-BIND-035: a metadata entry on a select field prints the option label in the page language, as the grid cell does',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: a history in English and French holding a call, whose option is
      // labelled by a translation key, and a site visit, whose option has no label
      await startServerWithSchema(historyApp)
      await executeQuery([
        "INSERT INTO activities (notes, kind) VALUES ('Asked for a second quote', 'call'), ('Measured the south roof', 'Site visit')",
      ])

      for (const { path, call } of [
        { path: '/en/history', call: 'Phone call' },
        { path: '/fr/history', call: 'Appel téléphonique' },
      ]) {
        // WHEN: the reader opens the history in this language
        await page.goto(path)
        await waitForIslandReady(page, '#history')
        const kindOf = (notes: string) =>
          page
            .locator('#history [data-list-item]')
            .filter({ hasText: notes })
            .locator('[data-list-meta="kind"]')

        // THEN (control): the grid on the same page reads the call by its label
        await expect(
          page
            .getByTestId('history-grid')
            .getByRole('row')
            .filter({ hasText: 'Asked for a second quote' })
            .locator('td[data-field="kind"]')
        ).toHaveText(call)

        // THEN: the list's metadata reads it by the same label
        await expect(kindOf('Asked for a second quote')).toHaveText(call)

        // AND (control): an option with no label reads as its value
        await expect(kindOf('Measured the south roof')).toHaveText('Site visit')
      }
    }
  )
})

// ─── Infinite scroll on a list (APP-PAGES-LIST-BIND-021) ───
//
// With `listDisplay.loadMore: infinite`, the next page loads as the reader scrolls to the last
// item, through the same continuation the Load more button spends, with that button kept for the
// keyboard and a polite count of what is loaded. The next page is asked for only once the reader
// has scrolled, so the specs read the catalogue through a viewport short enough that two items
// overflow it and the scroll is real.

/** A viewport short enough that the first two items overflow it. */
const SHORT_VIEWPORT = { width: 1280, height: 120 } as const

/**
 * Scroll the page until the last item reaches the top of the viewport — a real
 * scroll even when the item is already partly in view, which
 * `scrollIntoViewIfNeeded` would leave where it is.
 */
const scrollLastItemToTop = (items: Locator) =>
  items.last().evaluate((item) => item.scrollIntoView({ block: 'start' }))

/** The paged catalogue, its next page loaded by scroll. */
const infiniteListApp = {
  ...pagedListApp,
  pages: [
    {
      ...pagedListApp.pages[0],
      components: [
        {
          ...pagedListApp.pages[0].components[0],
          listDisplay: { itemTemplate: ITEM_TEMPLATE, loadMore: 'infinite' as const },
        },
      ],
    },
  ],
}

test.describe('US-PAGES-DATA-COMPONENTS-DATA-BINDING-TABLE-BOUND-LIST: infinite scroll', () => {
  test(
    'APP-PAGES-LIST-BIND-021: a list whose loadMore is infinite loads the next page as the reader scrolls to the last item, keeps a Load more control for the keyboard, and announces how many are loaded',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: five products behind a two-record page, loaded by scroll
      await startServerWithSchema(infiniteListApp)
      await executeQuery([...THREE_PRODUCTS, ...TWO_MORE_PRODUCTS])

      // WHEN: the reader opens the catalogue on a screen it overflows
      await page.setViewportSize(SHORT_VIEWPORT)
      await page.goto('/catalogue')
      await waitForIslandReady(page, '#catalogue')
      const items = page.locator('#catalogue [data-list-item]')

      // THEN: the first page holds the declared two records
      await expect(items).toHaveCount(2)

      // WHEN: the reader scrolls to the last item
      await scrollLastItemToTop(items)

      // THEN: the next two join them, and the count is announced
      await expect(items).toHaveCount(4)
      await expect(page.getByRole('status')).toContainText('4 of 5 loaded')

      // WHEN: a keyboard reader presses the Load more control
      const loadMore = page.getByRole('button', { name: /load more/i })
      await loadMore.focus()
      await page.keyboard.press('Enter')

      // THEN: the last record is on screen and the control is gone
      await expect(items).toHaveCount(5)
      await expect(loadMore).toHaveCount(0)
    }
  )
})

// ─────────────────────────────────────────────────────────────────────────────
// A data-bound list inside the row of another list (APP-PAGES-LIST-BIND-022..024)
//
// An outer list draws its rows from its `children`; one of those children is a list with its own
// `dataSource`. The inner list reads its own records and fills its own row template from them,
// never from the OUTER record. The same list at the top of the page draws the same records, which
// is the control every test below keeps beside the nested one.
//
// The studio has two teams and three people. "Everyone" is a members list with
// no filter, so each team row should hold all three; "Design leads" is filtered
// to one person; "Open invitations" reads a table with no rows.
// ─────────────────────────────────────────────────────────────────────────────

/** A members list drawn from its `children`, named `testId`, with an optional filter. */
const memberList = (
  testId: string,
  extra: { readonly filter?: readonly unknown[]; readonly emptyMessage?: string } = {}
) => ({
  type: 'list',
  props: { 'data-testid': testId },
  dataSource: {
    table: 'members',
    ...(extra.filter === undefined ? {} : { filter: extra.filter }),
  },
  listDisplay: { emptyMessage: extra.emptyMessage ?? 'Nobody yet.' },
  children: [
    { type: 'text', props: { className: 'member-email' }, content: 'Member $record.email' },
  ],
})

const studioTeamsApp = {
  name: 'studio-teams',
  // A row rule is the records API's, and a page's, only in an app that signs
  // its readers in: the briefs' rule (APP-PAGES-LIST-BIND-025) needs `auth`.
  auth: { strategies: [{ type: 'emailAndPassword' as const }] as const },
  tables: [
    {
      id: 1,
      name: 'teams',
      permissions: FULL_ACCESS,
      fields: [{ name: 'name', type: 'single-line-text' }],
    },
    {
      id: 2,
      name: 'members',
      permissions: FULL_ACCESS,
      fields: [
        { name: 'email', type: 'single-line-text' },
        { name: 'role', type: 'single-line-text' },
      ],
    },
    {
      id: 3,
      name: 'invitations',
      permissions: FULL_ACCESS,
      fields: [{ name: 'email', type: 'single-line-text' }],
    },
    // APP-PAGES-LIST-BIND-025: each team's briefs, readable once published.
    {
      id: 4,
      name: 'briefs',
      permissions: FULL_ACCESS,
      rowLevelPermissions: {
        read: { when: { field: 'status', operator: 'eq', value: 'published' } },
      },
      fields: [
        { name: 'title', type: 'single-line-text' },
        { name: 'status', type: 'single-select', options: ['draft', 'published'] },
        { name: 'team', type: 'relationship', relatedTable: 'teams', relationType: 'many-to-one' },
      ],
    },
  ],
  pages: [
    {
      name: 'briefs',
      path: '/briefs',
      meta: { lang: 'en-US', title: 'Briefs', description: 'The latest briefs of each team' },
      components: [
        {
          type: 'list',
          props: { id: 'team-briefs' },
          dataSource: { table: 'teams' },
          children: [
            {
              type: 'container',
              props: { className: 'team-row' },
              children: [
                { type: 'text', props: { className: 'team-name' }, content: 'Team $record.name' },
                {
                  type: 'list',
                  props: { 'data-testid': 'latest-briefs' },
                  dataSource: {
                    table: 'briefs',
                    filter: [{ field: 'team', operator: 'eq', value: '$record.id' }],
                    sort: [{ field: 'title', direction: 'desc' }],
                    limit: 2,
                  },
                  listDisplay: { emptyMessage: 'No brief yet.' },
                  children: [
                    { type: 'text', props: { className: 'brief-title' }, content: '$record.title' },
                  ],
                },
              ],
            },
          ],
        },
      ],
    },
    {
      name: 'teams',
      path: '/teams',
      meta: { lang: 'en-US', title: 'Teams', description: 'The studio teams and their people' },
      components: [
        // The control: the same members list, on its own at the top of the page.
        memberList('standalone-members'),
        {
          type: 'list',
          props: { id: 'teams' },
          dataSource: { table: 'teams' },
          listDisplay: { emptyMessage: 'No team yet.' },
          children: [
            {
              type: 'container',
              props: { className: 'team-row' },
              children: [
                { type: 'text', props: { className: 'team-name' }, content: 'Team $record.name' },
                memberList('everyone'),
                memberList('design-leads', {
                  filter: [{ field: 'role', operator: 'eq', value: 'lead' }],
                }),
                {
                  type: 'list',
                  props: { 'data-testid': 'open-invitations' },
                  dataSource: { table: 'invitations' },
                  listDisplay: { emptyMessage: 'No open invitation.' },
                  children: [{ type: 'text', content: 'Invited $record.email' }],
                },
              ],
            },
          ],
        },
      ],
    },
  ],
} as const

const STUDIO_ROWS = [
  "INSERT INTO teams (name) VALUES ('Brand'), ('Product')",
  `INSERT INTO members (email, role) VALUES
    ('camille@studio.example', 'lead'),
    ('jonas@studio.example', 'designer'),
    ('lea@studio.example', 'writer')`,
]

/** One team's row in the outer list. */
const teamRow = (page: Page, team: string) =>
  page.locator('#teams .team-row').filter({ hasText: `Team ${team}` })

/**
 * Brand's four briefs and none for Product (APP-PAGES-LIST-BIND-025). The draft
 * sorts first by title, descending: a read of a team's briefs that skipped the
 * row rule would draw it, and push a published brief past the limit of two.
 */
const BRIEF_ROWS = [
  `INSERT INTO briefs (title, status, team) VALUES
    ('Zine relaunch', 'draft', 1),
    ('Website refresh', 'published', 1),
    ('Spring campaign', 'published', 1),
    ('Annual report', 'published', 1)`,
]

/** One team's row on the briefs page. */
const briefRow = (page: Page, team: string) =>
  page.locator('#team-briefs .team-row').filter({ hasText: `Team ${team}` })

/**
 * Authors and their books, each author's books listed in the author's row
 * (APP-PAGES-LIST-BIND-026). `/two` lists the first two authors, `/ten` the
 * first ten: the same nested binding, five times as many rows to fill.
 */
const authorsPageWith = (name: string, limit: number) => ({
  name,
  path: `/${name}`,
  meta: { lang: 'en-US', title: 'Authors', description: 'Authors and their books' },
  components: [
    {
      type: 'list',
      props: { id: 'authors' },
      dataSource: { table: 'authors', sort: [{ field: 'name', direction: 'asc' }], limit },
      children: [
        {
          type: 'container',
          props: { className: 'author-row' },
          children: [
            { type: 'text', props: { className: 'author-name' }, content: '$record.name' },
            {
              type: 'list',
              props: { 'data-testid': 'books' },
              dataSource: {
                table: 'books',
                filter: [{ field: 'author', operator: 'eq', value: '$record.id' }],
              },
              listDisplay: { emptyMessage: 'No book yet.' },
              children: [
                { type: 'text', props: { className: 'book-title' }, content: '$record.title' },
              ],
            },
          ],
        },
      ],
    },
  ],
})

/**
 * The first two authors, each row's books naming the two fields they show,
 * the record id among them (APP-PAGES-LIST-BIND-030, in the regression).
 */
const slimShelvesPage = {
  name: 'slim',
  path: '/slim',
  meta: { lang: 'en-US', title: 'Shelves', description: 'Authors and their books' },
  components: [
    {
      type: 'list',
      props: { id: 'authors' },
      dataSource: { table: 'authors', sort: [{ field: 'name', direction: 'asc' }], limit: 2 },
      children: [
        {
          type: 'container',
          props: { className: 'author-row' },
          children: [
            { type: 'text', props: { className: 'author-name' }, content: '$record.name' },
            {
              type: 'list',
              props: { 'data-testid': 'books' },
              dataSource: {
                table: 'books',
                fields: ['id', 'title'],
                filter: [{ field: 'author', operator: 'eq', value: '$record.id' }],
              },
              children: [
                {
                  type: 'text',
                  props: { className: 'book-title' },
                  content: 'No. $record.id: $record.title',
                },
              ],
            },
          ],
        },
      ],
    },
  ],
}

const authorsBooksApp = {
  name: 'library-shelves',
  tables: [
    {
      id: 1,
      name: 'authors',
      permissions: FULL_ACCESS,
      fields: [{ name: 'name', type: 'single-line-text' }],
    },
    {
      id: 2,
      name: 'books',
      permissions: FULL_ACCESS,
      fields: [
        { name: 'title', type: 'single-line-text' },
        {
          name: 'author',
          type: 'relationship',
          relatedTable: 'authors',
          relationType: 'many-to-one',
        },
      ],
    },
  ],
  pages: [authorsPageWith('two', 2), authorsPageWith('ten', 10), slimShelvesPage],
} as const

/**
 * Forty authors, `Author 01` to `Author 40`. The first nine have one book each,
 * `Author 10` none, and the thirty authors past any page ten books each: 300
 * books no page lists, which a read of the books not narrowed to the page's
 * authors would bring back.
 */
const SHELF_ROWS = [
  "INSERT INTO authors (name) SELECT 'Author ' || lpad(n::text, 2, '0') FROM generate_series(1, 40) AS n",
  "INSERT INTO books (title, author) SELECT 'Book of Author ' || lpad(n::text, 2, '0'), n FROM generate_series(1, 9) AS n",
  "INSERT INTO books (title, author) SELECT 'Shelf copy ' || g, a FROM generate_series(11, 40) AS a, generate_series(1, 10) AS g",
]

/** The statements and the rows a warm `GET path` cost the database. */
async function readCost(
  page: Page,
  path: string
): Promise<{ readonly queries: number; readonly rows: number }> {
  const response = await page.request.get(path)
  expect(response.status(), path).toBe(200)
  const headers = response.headers()
  const queries = headers['x-sovrium-db-queries']
  const rows = headers['x-sovrium-db-rows']
  expect(
    queries,
    'X-Sovrium-Db-Queries missing: the count is not reported, so nothing is measured'
  ).toMatch(/^\d+$/)
  expect(
    rows,
    'X-Sovrium-Db-Rows missing: the count is not reported, so nothing is measured'
  ).toMatch(/^\d+$/)
  return { queries: Number(queries), rows: Number(rows) }
}

/**
 * The cost of a signed-in reader's `GET path` right after a task is saved
 * (_live_: the save moved the table's generation, so the page reads its rows
 * from the database), then of the same request again with nothing written
 * (_asked again_: a signed-in reader's page reads are kept, ADR-070). A
 * visitor's page is never kept, so `readCost` alone measures it; a signed-in
 * reader's warm request is a kept answer, which reads no row at all and so
 * proves nothing about the rows the page reads.
 *
 * The save rewrites task 1 as it stands. The round is retried, save included,
 * until the repeat costs fewer statements: a server keeps nothing for a moment
 * after it starts, or while it is not sure it heard every write.
 */
async function taskPageLiveThenAgain(
  page: Page,
  path: string,
  executeQuery: (sql: string) => Promise<unknown>
): Promise<{
  readonly live: { readonly queries: number; readonly rows: number }
  readonly again: { readonly queries: number; readonly rows: number }
}> {
  const round = { live: { queries: 0, rows: 0 }, again: { queries: 0, rows: 0 } }
  await expect(async () => {
    await executeQuery("UPDATE tasks SET title = title || '' WHERE id = 1")
    round.live = await readCost(page, path)
    round.again = await readCost(page, path)
    expect(
      round.again.queries,
      `${path}: live ${round.live.queries} statements, asked again ${round.again.queries}`
    ).toBeLessThan(round.live.queries)
  }).toPass({ timeout: 15_000 })
  return round
}

test.describe('US-PAGES-DATA-COMPONENTS-DATA-BINDING-TABLE-BOUND-LIST: a list inside the row of another list', () => {
  test(
    'APP-PAGES-LIST-BIND-022: a data-bound list inside the row of another list draws its own records in every outer row, as it does at the top of the page',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: two teams, three people, and an "Everyone" members list with no
      // filter inside each team's row
      await startServerWithSchema(studioTeamsApp)
      await executeQuery(STUDIO_ROWS)

      // WHEN: the reader opens the teams page
      await page.goto('/teams')

      // THEN (control): the members list on its own draws its three people
      await expect(page.locator('[data-testid="standalone-members"] .member-email')).toHaveCount(3)

      // AND: the outer row still reads its own record — a child with no binding
      // of its own keeps `$record` from the team
      await expect(page.locator('#teams .team-name')).toHaveText(['Team Brand', 'Team Product'])

      // THEN: inside each team row, the nested list draws the same three people,
      // each with their address — never one row with nothing in it
      for (const team of ['Brand', 'Product']) {
        const everyone = teamRow(page, team).locator('[data-testid="everyone"] .member-email')
        await expect(everyone, team).toHaveText([
          'Member camille@studio.example',
          'Member jonas@studio.example',
          'Member lea@studio.example',
        ])
      }

      // AND: no nested row was drawn with its fields left empty
      await expect(
        page.locator('#teams .member-email').filter({ hasText: /^Member $/ })
      ).toHaveCount(0)
    }
  )

  test(
    'APP-PAGES-LIST-BIND-030: a list inside the row of another list whose dataSource names the fields it reads, id among them, draws its records with those fields',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: two authors with one book each, and a books list in each author
      // row that names the two fields it shows, the record id and the title
      await startServerWithSchema({
        name: 'library-slim-shelves',
        tables: authorsBooksApp.tables,
        pages: [
          {
            name: 'shelves',
            path: '/shelves',
            meta: { lang: 'en-US', title: 'Shelves', description: 'Authors and their books' },
            components: [
              {
                type: 'list',
                props: { id: 'authors' },
                dataSource: { table: 'authors', sort: [{ field: 'name', direction: 'asc' }] },
                children: [
                  {
                    type: 'container',
                    props: { className: 'author-row' },
                    children: [
                      {
                        type: 'text',
                        props: { className: 'author-name' },
                        content: '$record.name',
                      },
                      {
                        type: 'list',
                        props: { 'data-testid': 'books' },
                        dataSource: {
                          table: 'books',
                          fields: ['id', 'title'],
                          filter: [{ field: 'author', operator: 'eq', value: '$record.id' }],
                        },
                        children: [
                          {
                            type: 'text',
                            props: { className: 'book-title' },
                            content: 'No. $record.id: $record.title',
                          },
                        ],
                      },
                    ],
                  },
                ],
              },
            ],
          },
        ],
      } as const)
      await executeQuery([
        "INSERT INTO authors (id, name) VALUES (1, 'Octavia Butler'), (2, 'Ursula Le Guin')",
        "INSERT INTO books (id, title, author) VALUES (10, 'Kindred', 1), (20, 'The Dispossessed', 2)",
      ])

      // WHEN: the reader opens the shelves
      await page.goto('/shelves')
      const shelf = (author: string) =>
        page.locator('#authors .author-row').filter({ hasText: author }).locator('.book-title')

      // THEN (control): each author row is drawn
      await expect(page.locator('#authors .author-name')).toHaveText([
        'Octavia Butler',
        'Ursula Le Guin',
      ])

      // AND: each row draws its own book, with the id and the title it named
      await expect(shelf('Octavia Butler')).toHaveText(['No. 10: Kindred'])
      await expect(shelf('Ursula Le Guin')).toHaveText(['No. 20: The Dispossessed'])
    }
  )

  test(
    'APP-PAGES-LIST-BIND-023: a nested list reads its own filter, and one whose table holds no row draws its empty message rather than an empty row',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: the same teams page, whose rows also hold a "Design leads" list
      // filtered to the leads and an "Open invitations" list over an empty table
      await startServerWithSchema(studioTeamsApp)
      await executeQuery(STUDIO_ROWS)

      // WHEN: the reader opens the teams page
      await page.goto('/teams')
      const brand = teamRow(page, 'Brand')
      await expect(brand).toBeVisible()

      // THEN: the filtered nested list draws the one lead
      await expect(brand.locator('[data-testid="design-leads"] .member-email')).toHaveText([
        'Member camille@studio.example',
      ])

      // AND: the nested list over an empty table says so, and draws no row
      await expect(brand.locator('[data-testid="open-invitations"]')).toContainText(
        'No open invitation.'
      )
      await expect(brand.locator('[data-testid="open-invitations"]')).not.toContainText('Invited')
    }
  )

  test(
    'APP-PAGES-LIST-BIND-025: a list nested in each row of another list keeps its own sort and limit in every row, says so in a row it has nothing for, and draws only the records its reader may read',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: two teams, Brand with three published briefs and one draft that
      // sorts first, Product with none; each team's row lists its two latest
      // briefs by title, descending, and only a published brief may be read
      await startServerWithSchema(studioTeamsApp)
      await executeQuery([...STUDIO_ROWS, ...BRIEF_ROWS])

      // WHEN: a visitor opens the briefs page
      await page.goto('/briefs')

      // THEN: Brand's row draws its two published briefs, in the nested
      // list's own order, and not the draft that sorts before them
      await expect(briefRow(page, 'Brand').locator('.brief-title')).toHaveText([
        'Website refresh',
        'Spring campaign',
      ])
      await expect(page.locator('#team-briefs').getByText('Zine relaunch')).toHaveCount(0)

      // AND: Product's row, with no brief, says so and draws no brief of Brand's
      await expect(
        briefRow(page, 'Product').locator('[data-testid="latest-briefs"]')
      ).toContainText('No brief yet.')
      await expect(briefRow(page, 'Product').locator('.brief-title')).toHaveCount(0)
    }
  )

  test(
    'APP-PAGES-LIST-BIND-026: a list nested in each row of another list costs the same number of database statements however many rows it fills, and reads no record of a row the page does not draw',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: forty authors and their books, on a page listing the first two
      // authors and one listing the first ten, each author's row listing the
      // author's books; the database reports what each request cost it
      await startServerWithSchema(authorsBooksApp, {
        mode: 'spawn',
        env: { SOVRIUM_DB_QUERY_HEADER: 'on' },
      })
      await executeQuery(SHELF_ROWS)

      // AND: each page has been served once, so what follows is a warm request
      await readCost(page, '/two')
      await readCost(page, '/ten')

      // WHEN: a reader requests the page of two authors, then the page of ten
      const two = await readCost(page, '/two')
      const ten = await readCost(page, '/ten')

      // THEN: filling five times as many rows costs no more statements
      // cost-compare: uncached -- an anonymous reader's page rows are never kept: both pages are computed (the rows read prove it)
      expect(ten.queries, `two rows: ${two.queries} statements, ten rows: ${ten.queries}`).toBe(
        two.queries
      )

      // AND (control): the row count reports this page's reads: at least the
      // ten authors and the nine books the page draws
      expect(ten.rows).toBeGreaterThanOrEqual(19)

      // AND: the books read stay bounded by the authors on the page, never the
      // 300 books of the thirty authors no page lists
      expect(ten.rows, `the page of ten authors read ${ten.rows} rows`).toBeLessThan(100)

      // AND: each row still draws its own author's books, and the author with
      // none says so
      await page.goto('/ten')
      const rowOf = (author: string) =>
        page.locator('#authors .author-row').filter({ hasText: author })
      await expect(page.locator('#authors .author-row')).toHaveCount(10)
      await expect(rowOf('Author 01').locator('.book-title')).toHaveText(['Book of Author 01'])
      await expect(rowOf('Author 09').locator('.book-title')).toHaveText(['Book of Author 09'])
      await expect(rowOf('Author 10').locator('[data-testid="books"]')).toContainText(
        'No book yet.'
      )
      await expect(page.locator('#authors').getByText(/Shelf copy/)).toHaveCount(0)
    }
  )

  // ── a person's name through a user field (`-033`, `-034`) ────────────────
  //
  // `$record.<user field>.name` names the account a `user` field holds, as a
  // grid cell or a record value shows it, for a reader who may read that
  // field. A reader the field is hidden from is told nothing of the account:
  // neither its name nor its id. An empty field prints nothing. The seat,
  // read from a field every reader may read, is the control.

  test(
    'APP-PAGES-LIST-BIND-033: `$record.<user field>.name` in a list row prints the name of the account the field holds, and nothing when it holds none',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery, createAuthenticatedMember }) => {
      // GIVEN: an attendance roll whose row prints `Name: $record.person.name`
      // beside the bare `$record.person`; Ada Lovelace holds seat A1, and seat
      // B2 has nobody yet
      await startServerWithSchema(attendanceRollApp(FULL_ACCESS))
      const { user } = await createAuthenticatedMember({
        email: 'ada.lovelace@analytical.example',
        name: 'Ada Lovelace',
      })
      await executeQuery(ROLL_ROWS(user.id))

      // WHEN: Ada, signed in, opens the roll
      await page.goto('/roll')

      // THEN (control): both rows are drawn with their seat
      await expect(rollRow(page, 'A1').locator('.seat')).toHaveText('Seat A1')
      await expect(rollRow(page, 'B2').locator('.seat')).toHaveText('Seat B2')

      // THEN: seat A1 names Ada, and neither her account id nor the property
      // name is printed
      await expect(rollRow(page, 'A1').locator('.person-name')).toHaveText('Name: Ada Lovelace')
      await expect(rollRow(page, 'A1')).not.toContainText(user.id)
      await expect(rollRow(page, 'A1')).not.toContainText('.name')

      // AND: the bare reference prints what the field holds
      await expect(rollRow(page, 'A1').locator('.person-bare')).toHaveText('Bare: Ada Lovelace')

      // AND: seat B2, whose person is empty, prints no name, as a missing
      // field does
      await expect(rollRow(page, 'B2').locator('.person-name')).toHaveText('Name:')
    }
  )

  test(
    'APP-PAGES-LIST-BIND-034: `$record.<user field>.name` prints nothing of the account, neither its name nor its id, to a reader the field is hidden from',
    { tag: ['@spec', '@domain:pages'] },
    async ({
      startServerWithSchema,
      page,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      signOut,
    }) => {
      // GIVEN: the same roll, its `person` field readable by admins only; Grace
      // Hopper, an admin, holds seat A1
      await startServerWithSchema(
        attendanceRollApp({
          ...FULL_ACCESS,
          read: ['admin', 'member'],
          fields: [{ field: 'person', read: ['admin'], write: ['admin'] }],
        })
      )
      const { user: grace } = await createAuthenticatedAdmin({
        email: 'grace.hopper@navy.example',
        name: 'Grace Hopper',
      })
      await executeQuery(ROLL_ROWS(grace.id))
      await signOut()

      // WHEN: a member, Linus, opens the roll
      await createAuthenticatedMember({ email: 'linus.pauling@caltech.example', name: 'Linus' })
      await page.goto('/roll')

      // THEN (control): the row of seat A1 is drawn, with its seat
      await expect(rollRow(page, 'A1').locator('.seat')).toHaveText('Seat A1')

      // THEN: nothing of Grace's account reaches him, in the row or anywhere
      // in the page served
      await expect(rollRow(page, 'A1')).not.toContainText('Grace Hopper')
      await expect(rollRow(page, 'A1')).not.toContainText(grace.id)
      const html = await (await page.request.get('/roll')).text()
      expect(html).not.toContain('Grace Hopper')
      expect(html).not.toContain(grace.id)
    }
  )
})

// ── a list over a table with a read rule reads what it draws ──────────────

/** Both engines: a read rule is asked of the database on each. */
const ENGINES = ['postgres', 'sqlite'] as const

/** 1,200 rows numbered 1001 to 2200, every second one published (600). */
const twelveHundredPosts = (table: string): string => `
  WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 1200)
  INSERT INTO ${table} (title, status)
  SELECT 'Post ' || (1000 + i), CASE WHEN i % 2 = 0 THEN 'published' ELSE 'draft' END FROM n
`

/**
 * A page drawing the first five titles of `table`, by title, and — unless it
 * is the list alone — a KPI counting the rows its reader may read.
 */
const gazettePage = (
  path: string,
  table: string,
  options: {
    readonly withCount: boolean
    readonly filter?: readonly Record<string, unknown>[]
  }
) => {
  const narrowed = options.filter === undefined ? {} : { filter: options.filter }
  return {
    name: path,
    path: `/${path}`,
    meta: { lang: 'en-GB', title: 'Harbour Gazette', description: 'The latest from the harbour' },
    components: [
      {
        type: 'list',
        props: { id: 'titles' },
        dataSource: {
          table,
          sort: [{ field: 'title', direction: 'asc' }],
          limit: 5,
          ...narrowed,
        },
        children: [{ type: 'text', props: { className: 'post-title' }, content: '$record.title' }],
      },
      ...(options.withCount
        ? [
            {
              type: 'kpi',
              props: { id: 'readable-count' },
              dataSource: { table, ...narrowed },
              label: 'Posts you can read',
              kpiAggregate: { function: 'count' },
            },
          ]
        : []),
    ],
  }
}

const PUBLISHED_ONLY = { field: 'status', operator: 'eq', value: 'published' } as const

/**
 * The harbour gazette on an app with no sign-in: `posts` keeps its drafts to
 * itself with a read rule; `archive` holds the same rows with no rule, and its
 * page filters them to the published ones itself. The two pages show a visitor
 * the same thing, which is what makes `archive` the measure of `posts`.
 */
const publicGazetteApp = {
  name: 'harbour-gazette',
  tables: [
    {
      id: 1,
      name: 'posts',
      fields: [
        { id: 1, name: 'title', type: 'single-line-text' },
        { id: 2, name: 'status', type: 'single-line-text' },
      ],
      permissions: { read: 'all' },
      rowLevelPermissions: { read: { when: PUBLISHED_ONLY } },
    },
    {
      id: 2,
      name: 'archive',
      fields: [
        { id: 1, name: 'title', type: 'single-line-text' },
        { id: 2, name: 'status', type: 'single-line-text' },
      ],
      permissions: { read: 'all' },
    },
  ],
  pages: [
    gazettePage('latest', 'posts', { withCount: false }),
    gazettePage('posts', 'posts', { withCount: true }),
    gazettePage('archive', 'archive', { withCount: true, filter: [PUBLISHED_ONLY] }),
  ],
} as const

/**
 * The same gazette on an app with sign-in: `posts` is public, its read rule
 * naming no one; `tasks` is the newsroom's, each reporter reading only the
 * tasks assigned to her.
 */
const newsroomApp = {
  name: 'harbour-newsroom',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [
    publicGazetteApp.tables[0],
    {
      id: 2,
      name: 'tasks',
      fields: [
        { id: 1, name: 'title', type: 'single-line-text' },
        { id: 2, name: 'assignee', type: 'email' },
      ],
      permissions: { read: 'authenticated' },
      rowLevelPermissions: {
        read: { when: { field: 'assignee', operator: 'eq', value: '$currentUser.email' } },
      },
    },
  ],
  pages: [
    gazettePage('latest', 'posts', { withCount: false }),
    gazettePage('posts', 'posts', { withCount: true }),
    gazettePage('my-tasks', 'tasks', { withCount: false }),
    gazettePage('my-task-count', 'tasks', { withCount: true }),
  ],
} as const

/** 1,200 tasks, Task 1001 to Task 2200; every sixth one (200) is Nina's. */
const TWELVE_HUNDRED_TASKS = `
  WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 1200)
  INSERT INTO tasks (title, assignee)
  SELECT 'Task ' || (1000 + i),
         CASE WHEN i % 6 = 0 THEN 'nina@newsroom.example' ELSE 'tom@newsroom.example' END
  FROM n
`

/** What the records API serves this reader: the first five titles, and how many she may read. */
async function recordsApiAnswer(
  page: Page,
  table: string
): Promise<{ readonly titles: readonly string[]; readonly total: number }> {
  const response = await page.request.get(`/api/tables/${table}/records?limit=5&sort=title:asc`)
  expect(response.status()).toBe(200)
  const body = (await response.json()) as {
    readonly records: ReadonlyArray<{ readonly fields: { readonly title: string } }>
    readonly pagination: { readonly total: number }
  }
  return { titles: body.records.map((record) => record.fields.title), total: body.pagination.total }
}

/** The titles and the count a page draws. */
async function drawnOn(
  page: Page,
  path: string
): Promise<{ readonly titles: readonly string[]; readonly count: string }> {
  await page.goto(path)
  const titles = await page.locator('#titles .post-title').allTextContents()
  const kpi = page.locator('[data-component="kpi"]')
  const count = (await kpi.count()) === 0 ? '' : ((await kpi.textContent()) ?? '')
  return { titles, count }
}

test.describe('US-PAGES-DATA-COMPONENTS-DATA-BINDING-TABLE-BOUND-LIST: a list over a table with a read rule reads what it draws', () => {
  test(
    'APP-PAGES-LIST-BIND-027: on an app with no auth block, a page over a table whose read rule hides some rows reads only the rows it draws, and costs no more than the same page over a table holding only the rows the visitor may read',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      for (const engine of ENGINES) {
        // GIVEN: the harbour gazette, 1,200 posts of which 600 are published,
        // in a table whose read rule shows a visitor the published ones only,
        // and the same 1,200 rows in an archive with no rule, whose page asks
        // for the published ones itself; the database reports each request's cost
        await startServerWithSchema(publicGazetteApp, {
          mode: 'spawn',
          databaseEngine: engine,
          freshDatabase: true,
          env: { SOVRIUM_DB_QUERY_HEADER: 'on' },
        })
        await executeQuery(twelveHundredPosts('posts'))
        await executeQuery(twelveHundredPosts('archive'))

        // AND: each page has been served once, so what follows is a warm request
        for (const path of ['/latest', '/posts', '/archive']) await readCost(page, path)

        // WHEN: a visitor requests the page listing the first five posts
        const latest = await readCost(page, '/latest')

        // THEN: it reads what it draws, never the 1,200 rows of the table
        expect(latest.rows, `${engine}: the five-post page read ${latest.rows} rows`).toBeLessThan(
          50
        )

        // WHEN: she requests the page that also counts the posts, and the
        // archive page that shows her the same thing from a table with no rule
        const posts = await readCost(page, '/posts')
        const archive = await readCost(page, '/archive')

        // THEN (control): the archive page reads the published rows it counts,
        // not the drafts
        expect(archive.rows, `${engine}: the archive page read ${archive.rows} rows`).toBeLessThan(
          1200
        )

        // AND: the read rule costs no more rows than the filter that says the same thing
        expect(
          posts.rows,
          `${engine}: the posts page read ${posts.rows} rows, the archive page ${archive.rows}`
        ).toBeLessThanOrEqual(archive.rows)

        // AND: what she sees is what the records API serves her, on both pages:
        // the same five titles, and 600 posts
        const served = await recordsApiAnswer(page, 'posts')
        expect(served.titles).toEqual([
          'Post 1002',
          'Post 1004',
          'Post 1006',
          'Post 1008',
          'Post 1010',
        ])
        expect(served.total).toBe(600)
        const onPosts = await drawnOn(page, '/posts')
        const onArchive = await drawnOn(page, '/archive')
        expect(onPosts.titles).toEqual(served.titles)
        expect(onArchive.titles).toEqual(served.titles)
        expect(onPosts.count).toContain('600')
        expect(onArchive.count).toContain('600')
        expect(onPosts.count).not.toContain('1,200')
      }
    }
  )

  test(
    'APP-PAGES-LIST-BIND-028: on an app with sign-in, a page over a table whose read rule hides some rows reads only the rows it draws, for a visitor who is not signed in and for a signed-in reader whose rule names her, and shows each what the records API serves her',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery, createAuthenticatedMember }) => {
      for (const engine of ENGINES) {
        // GIVEN: the newsroom: 1,200 public posts of which 600 are published,
        // and 1,200 tasks of which 200 are assigned to Nina; the database
        // reports each request's cost
        await startServerWithSchema(newsroomApp, {
          mode: 'spawn',
          databaseEngine: engine,
          freshDatabase: true,
          env: { SOVRIUM_DB_QUERY_HEADER: 'on' },
        })
        await executeQuery(twelveHundredPosts('posts'))
        await executeQuery(TWELVE_HUNDRED_TASKS)

        // WHEN: a visitor who is not signed in requests the five latest posts
        await readCost(page, '/latest')
        const latest = await readCost(page, '/latest')

        // THEN: the page reads what it draws, not the 1,200 posts
        expect(latest.rows, `${engine}: the visitor's page read ${latest.rows} rows`).toBeLessThan(
          50
        )

        // AND: the page with the count reads the posts she may read, not the
        // drafts besides
        await readCost(page, '/posts')
        const counted = await readCost(page, '/posts')
        expect(
          counted.rows,
          `${engine}: the visitor's counted page read ${counted.rows} rows`
        ).toBeLessThan(650)

        // AND: she sees what the records API serves her
        const servedPosts = await recordsApiAnswer(page, 'posts')
        expect(servedPosts.total).toBe(600)
        const visitorView = await drawnOn(page, '/posts')
        expect(visitorView.titles).toEqual(servedPosts.titles)
        expect(visitorView.count).toContain('600')

        // GIVEN: Nina, a reporter, signs in
        await createAuthenticatedMember({ email: 'nina@newsroom.example', name: 'Nina Duval' })

        // WHEN: she requests her five first tasks, then the page counting them,
        // each right after a task is saved and again with nothing written
        await readCost(page, '/my-tasks')
        await readCost(page, '/my-task-count')
        const mine = await taskPageLiveThenAgain(page, '/my-tasks', executeQuery)
        const mineCounted = await taskPageLiveThenAgain(page, '/my-task-count', executeQuery)

        // THEN: read from the database, her list reads what it draws, and her
        // count the 200 tasks she may read, never the 1,200 of the table
        expect(
          mine.live.rows,
          `${engine}: Nina's task page read ${mine.live.rows} rows`
        ).toBeLessThan(50)
        expect(
          mineCounted.live.rows,
          `${engine}: Nina's counted task page read ${mineCounted.live.rows} rows`
        ).toBeLessThan(250)

        // AND: asked again, neither reads more
        expect(mine.again.rows).toBeLessThanOrEqual(mine.live.rows)
        expect(mineCounted.again.rows).toBeLessThanOrEqual(mineCounted.live.rows)

        // AND: she sees exactly what the records API serves her
        const servedTasks = await recordsApiAnswer(page, 'tasks')
        expect(servedTasks.titles).toEqual([
          'Task 1006',
          'Task 1012',
          'Task 1018',
          'Task 1024',
          'Task 1030',
        ])
        expect(servedTasks.total).toBe(200)
        const ninaView = await drawnOn(page, '/my-task-count')
        expect(ninaView.titles).toEqual(servedTasks.titles)
        expect(ninaView.count).toContain('200')
      }
    }
  )

  test(
    'APP-PAGES-LIST-BIND-029: a list nested in each row of another list, over a table whose read rule hides some rows, costs no more rows than the same nested list over a table holding only the rows its reader may read, and draws the same records in every row',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      for (const engine of ENGINES) {
        // GIVEN: ten authors, each with thirty books of which fifteen are
        // published; `books` keeps the drafts to itself with a read rule,
        // `editions` holds the same rows with no rule and its nested list asks
        // for the published ones itself; each author's row lists the author's
        // two last titles; the database reports each request's cost
        await startServerWithSchema(nestedShelvesApp, {
          mode: 'spawn',
          databaseEngine: engine,
          freshDatabase: true,
          env: { SOVRIUM_DB_QUERY_HEADER: 'on' },
        })
        await executeQuery(TEN_AUTHORS)
        await executeQuery(thirtyBooksEach('books'))
        await executeQuery(thirtyBooksEach('editions'))
        await readCost(page, '/books')
        await readCost(page, '/editions')

        // WHEN: a visitor requests the page whose rows list books, then the
        // page whose rows list editions
        const books = await readCost(page, '/books')
        const editions = await readCost(page, '/editions')

        // THEN (control): the editions page reads fewer rows than the 300 books
        // of its ten authors
        expect(
          editions.rows,
          `${engine}: the editions page read ${editions.rows} rows`
        ).toBeLessThan(300)

        // AND: the read rule costs no more rows than the filter that says the same thing
        expect(
          books.rows,
          `${engine}: the books page read ${books.rows} rows, the editions page ${editions.rows}`
        ).toBeLessThanOrEqual(editions.rows)

        // AND: every author's row draws the same two published titles on both
        // pages, and no draft
        for (const path of ['/books', '/editions']) {
          await page.goto(path)
          const rowOf = (author: string) =>
            page.locator('#authors .author-row').filter({ hasText: author })
          await expect(page.locator('#authors .author-row')).toHaveCount(10)
          await expect(rowOf('Author 101').locator('.book-title')).toHaveText([
            'Shelf 101 book 130',
            'Shelf 101 book 128',
          ])
          await expect(rowOf('Author 110').locator('.book-title')).toHaveText([
            'Shelf 110 book 130',
            'Shelf 110 book 128',
          ])
          await expect(page.locator('#authors').getByText('book 129')).toHaveCount(0)
        }
      }
    }
  )

  test(
    'APP-PAGES-LIST-BIND-031: a list or a container drawing rows on the server with no limit and no page size draws at most 1,000 rows, reads no more from the database, and ends with a line giving the number its reader may read, never the table’s total',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      for (const engine of ENGINES) {
        // GIVEN: the open gazette, on an app with no sign-in: 2,400 posts of
        // which a visitor may read the 1,200 published ones, listed and laid
        // out as cards with no limit and no page size; twelve notices listed
        // the same way; the database reports each request's cost
        await startServerWithSchema(openGazetteApp, {
          mode: 'spawn',
          databaseEngine: engine,
          freshDatabase: true,
          env: { SOVRIUM_DB_QUERY_HEADER: 'on' },
        })
        await executeQuery(twentyFourHundredPosts)
        await executeQuery(TWELVE_NOTICES)
        await readCost(page, '/everything')
        await readCost(page, '/cards')

        // WHEN: a visitor requests the page listing every post
        const everything = await readCost(page, '/everything')

        // THEN: the page read fewer rows than the 1,200 she may read
        expect(
          everything.rows,
          `${engine}: the unbounded list read ${everything.rows} rows`
        ).toBeLessThan(1200)

        // AND: the list draws the first 1,000 of them, in its sort, and no draft
        await page.goto('/everything')
        const titles = page.locator('#titles .post-title')
        await expect(titles).toHaveCount(1000)
        await expect(titles.first()).toHaveText('Post 1002')
        await expect(titles.last()).toHaveText('Post 3000')
        await expect(page.locator('#titles').getByText('Post 1001', { exact: true })).toHaveCount(0)

        // AND: it ends saying it shows 1,000 of the 1,200 she may read, never
        // the 2,400 rows of the table
        const listText = (await page.locator('#titles').textContent()) ?? ''
        expect(listText).toMatch(/\b1,000\b/)
        expect(listText).toMatch(/\b1,200\b/)
        expect(listText).not.toMatch(/2,400/)

        // WHEN: she requests the page laying the same posts out as cards
        const cards = await readCost(page, '/cards')

        // THEN: the container is bounded the same way
        expect(cards.rows, `${engine}: the unbounded cards read ${cards.rows} rows`).toBeLessThan(
          1200
        )
        await page.goto('/cards')
        await expect(page.locator('#cards .post-card')).toHaveCount(1000)
        const cardsText = (await page.locator('#cards').textContent()) ?? ''
        expect(cardsText).toMatch(/\b1,200\b/)
        expect(cardsText).not.toMatch(/2,400/)

        // AND (control): a list whose rows all fit draws them all, and no line
        await page.goto('/notices')
        await expect(page.locator('#notices .notice-title')).toHaveCount(12)
        expect((await page.locator('#notices').textContent()) ?? '').not.toMatch(/\d/)
      }
    }
  )

  test(
    'APP-PAGES-LIST-BIND-032: a list nested in each row of another list, with no limit of its own, draws at most 100 rows in each row and says how many of that row’s records its reader may read',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: three authors on an app with no sign-in, each with 300 books of
      // which a visitor may read the 150 published ones, every author's row
      // listing the author's books with no limit
      await startServerWithSchema(openShelvesApp, { freshDatabase: true })
      await executeQuery(THREE_AUTHORS)
      await executeQuery(threeHundredBooksEach)

      // WHEN: a visitor requests the shelves
      await page.goto('/shelves')

      // THEN: each author's row draws the first 100 published titles, and no draft
      const rowOf = (author: string) =>
        page.locator('#authors .author-row').filter({ hasText: author })
      await expect(page.locator('#authors .author-row')).toHaveCount(3)
      for (const author of ['Author 101', 'Author 102', 'Author 103']) {
        const books = rowOf(author).locator('.book-title')
        await expect(books).toHaveCount(100)
        await expect(books.first()).toHaveText(`Shelf ${author.slice(-3)} book 1002`)
        await expect(books.last()).toHaveText(`Shelf ${author.slice(-3)} book 1200`)

        // AND: the row says it shows 100 of the 150 its reader may read,
        // never the 300 the shelf holds
        const rowText = (await rowOf(author).textContent()) ?? ''
        expect(rowText).toMatch(/\b100\b/)
        expect(rowText).toMatch(/\b150\b/)
        expect(rowText).not.toMatch(/\b300\b/)
      }
      await expect(page.locator('#authors').getByText('book 1001', { exact: false })).toHaveCount(0)
    }
  )
})

/** 2,400 rows, Post 1001 to Post 3400, every second one published (1,200). */
const twentyFourHundredPosts = `
  WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 2400)
  INSERT INTO posts (title, status)
  SELECT 'Post ' || (1000 + i), CASE WHEN i % 2 = 0 THEN 'published' ELSE 'draft' END FROM n
`

/** Twelve notices whose titles hold no digit. */
const TWELVE_NOTICES = `
  INSERT INTO notices (title) VALUES
    ('Harbour closed at dawn'), ('Ferry delayed'), ('New moorings'), ('Fish market moved'),
    ('Lighthouse repainted'), ('Crane inspection'), ('Pilot boat on call'), ('Quay resurfaced'),
    ('Storm warning lifted'), ('Tide tables posted'), ('Customs office open'), ('Dredging ends')
`

/** A page drawing every row of `table` through `children`, with no limit and no page size. */
const unboundedPage = (
  path: string,
  table: string,
  shape: { readonly type: 'list' | 'container'; readonly id: string; readonly item: object }
) => ({
  name: path,
  path: `/${path}`,
  meta: { lang: 'en-GB', title: 'Open Gazette', description: 'Everything from the harbour' },
  components: [
    {
      type: shape.type,
      props: { id: shape.id },
      dataSource: { table, sort: [{ field: 'title', direction: 'asc' }] },
      children: [shape.item],
    },
  ],
})

/**
 * The open gazette (APP-PAGES-LIST-BIND-031), on an app with no sign-in:
 * `posts` keeps its drafts to itself with a read rule, and three pages draw
 * rows with no limit and no page size.
 */
const openGazetteApp = {
  name: 'open-gazette',
  tables: [
    publicGazetteApp.tables[0],
    {
      id: 2,
      name: 'notices',
      fields: [{ id: 1, name: 'title', type: 'single-line-text' }],
      permissions: { read: 'all' },
    },
  ],
  pages: [
    unboundedPage('everything', 'posts', {
      type: 'list',
      id: 'titles',
      item: { type: 'text', props: { className: 'post-title' }, content: '$record.title' },
    }),
    unboundedPage('cards', 'posts', {
      type: 'container',
      id: 'cards',
      item: {
        type: 'container',
        props: { className: 'post-card' },
        children: [{ type: 'text', content: '$record.title' }],
      },
    }),
    unboundedPage('notices', 'notices', {
      type: 'list',
      id: 'notices',
      item: { type: 'text', props: { className: 'notice-title' }, content: '$record.title' },
    }),
  ],
} as const

/** An author page whose rows each list the author's two last titles of `table`. */
const shelvesPage = (table: string, filter: readonly Record<string, unknown>[]) => ({
  name: table,
  path: `/${table}`,
  meta: { lang: 'en-GB', title: 'Shelves', description: 'Every author and their latest books' },
  components: [
    {
      type: 'list',
      props: { id: 'authors' },
      dataSource: { table: 'authors', sort: [{ field: 'name', direction: 'asc' }] },
      children: [
        {
          type: 'container',
          props: { className: 'author-row' },
          children: [
            { type: 'text', props: { className: 'author-name' }, content: '$record.name' },
            {
              type: 'list',
              props: { 'data-testid': 'latest' },
              dataSource: {
                table,
                filter: [{ field: 'author', operator: 'eq', value: '$record.id' }, ...filter],
                sort: [{ field: 'title', direction: 'desc' }],
                limit: 2,
              },
              children: [
                { type: 'text', props: { className: 'book-title' }, content: '$record.title' },
              ],
            },
          ],
        },
      ],
    },
  ],
})

const shelfTable = (id: number, name: string) =>
  ({
    id,
    name,
    permissions: { read: 'all' },
    fields: [
      { id: 1, name: 'title', type: 'single-line-text' },
      { id: 2, name: 'status', type: 'single-line-text' },
      {
        id: 3,
        name: 'author',
        type: 'relationship',
        relatedTable: 'authors',
        relationType: 'many-to-one',
      },
    ],
  }) as const

/**
 * Ten authors on an app with no sign-in. `books` keeps its drafts to itself
 * with a read rule; `editions` holds the same rows with none, and its nested
 * list asks for the published ones itself (APP-PAGES-LIST-BIND-029).
 */
const nestedShelvesApp = {
  name: 'harbour-shelves',
  tables: [
    {
      id: 1,
      name: 'authors',
      permissions: { read: 'all' },
      fields: [{ id: 1, name: 'name', type: 'single-line-text' }],
    },
    { ...shelfTable(2, 'books'), rowLevelPermissions: { read: { when: PUBLISHED_ONLY } } },
    shelfTable(3, 'editions'),
  ],
  pages: [shelvesPage('books', []), shelvesPage('editions', [PUBLISHED_ONLY])],
} as const

/** Author 101 to Author 110, ids 1 to 10. */
const TEN_AUTHORS = `
  WITH RECURSIVE a(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM a WHERE i < 10)
  INSERT INTO authors (name) SELECT 'Author ' || (100 + i) FROM a
`

/** Thirty titles per author, `Shelf 1NN book 101` to `book 130`; the even ones are published. */
const thirtyBooksEach = (table: string): string => `
  WITH RECURSIVE a(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM a WHERE i < 10),
                 k(j) AS (SELECT 1 UNION ALL SELECT j + 1 FROM k WHERE j < 30)
  INSERT INTO ${table} (title, status, author)
  SELECT 'Shelf ' || (100 + i) || ' book ' || (100 + j),
         CASE WHEN j % 2 = 0 THEN 'published' ELSE 'draft' END,
         i
  FROM a, k
`

/**
 * Three authors whose rows each list the author's books with no limit
 * (APP-PAGES-LIST-BIND-032); `books` keeps its drafts to itself with a read rule.
 */
const openShelvesApp = {
  name: 'open-shelves',
  tables: [
    {
      id: 1,
      name: 'authors',
      permissions: { read: 'all' },
      fields: [{ id: 1, name: 'name', type: 'single-line-text' }],
    },
    { ...shelfTable(2, 'books'), rowLevelPermissions: { read: { when: PUBLISHED_ONLY } } },
  ],
  pages: [
    {
      name: 'shelves',
      path: '/shelves',
      meta: { lang: 'en-GB', title: 'Shelves', description: 'Every author and every book' },
      components: [
        {
          type: 'list',
          props: { id: 'authors' },
          dataSource: { table: 'authors', sort: [{ field: 'name', direction: 'asc' }] },
          children: [
            {
              type: 'container',
              props: { className: 'author-row' },
              children: [
                { type: 'text', props: { className: 'author-name' }, content: '$record.name' },
                {
                  type: 'list',
                  props: { 'data-testid': 'books' },
                  dataSource: {
                    table: 'books',
                    filter: [{ field: 'author', operator: 'eq', value: '$record.id' }],
                    sort: [{ field: 'title', direction: 'asc' }],
                  },
                  children: [
                    { type: 'text', props: { className: 'book-title' }, content: '$record.title' },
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

/** Author 101 to Author 103, ids 1 to 3. */
const THREE_AUTHORS = `
  WITH RECURSIVE a(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM a WHERE i < 3)
  INSERT INTO authors (name) SELECT 'Author ' || (100 + i) FROM a
`

/** 300 titles per author, `Shelf 1NN book 1001` to `book 1300`; the even ones are published. */
const threeHundredBooksEach = `
  WITH RECURSIVE a(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM a WHERE i < 3),
                 k(j) AS (SELECT 1 UNION ALL SELECT j + 1 FROM k WHERE j < 300)
  INSERT INTO books (title, status, author)
  SELECT 'Shelf ' || (100 + i) || ' book ' || (1000 + j),
         CASE WHEN j % 2 = 0 THEN 'published' ELSE 'draft' END,
         i
  FROM a, k
`
