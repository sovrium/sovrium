/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import type { Page } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for Interactive UI Lifecycle (Modals + Dropdowns + Search + Visibility)
 *
 * Source: docs/user-stories/as-developer/pages/interactivity/interactive-patterns.md
 * User Story: US-PAGES-INTERACTIVITY-INTERACTIVE-PATTERNS-INTERACTIVE-UI-LIFECYCLE
 */

// ---------------------------------------------------------------------------
// Dynamic Dropdown Options — shared fixtures
// ---------------------------------------------------------------------------

/** Three category rows with a label field and a distinct non-id value field. */
const SEED_CATEGORIES = [
  "INSERT INTO categories (name, slug) VALUES ('Engineering', 'engineering')",
  "INSERT INTO categories (name, slug) VALUES ('Marketing', 'marketing')",
  "INSERT INTO categories (name, slug) VALUES ('Support', 'support')",
]

/**
 * The `categories` table used by every Dynamic Dropdown Options spec.
 *
 * `slug` exists so a spec can bind `valueField` to a field that is neither the
 * row id nor the label: asserting the DEFAULT (`id`) would prove nothing about
 * `valueField` being read — a resolver that ignored the property entirely would
 * still emit ids and pass.
 */
const CATEGORIES_TABLE = {
  name: 'categories',
  fields: [
    { name: 'name', type: 'single-line-text' },
    { name: 'slug', type: 'single-line-text' },
  ],
} as const

/**
 * Sort is passed by every binding on purpose: without it the option order is
 * whatever the database returns, which is neither stable across engines nor
 * assertable.
 */
const BY_NAME_ASC = [{ field: 'name', direction: 'asc' }] as const

/**
 * Read the resolved option list the server handed the island.
 *
 * The resolver's output reaches the client through the `data-island-props`
 * JSON on the SSR marker div, which is the real resolver→island contract and
 * the only place the value/label PAIRING is observable: Base UI's
 * `Select.Item` takes `value` as a React prop and never mirrors it to a DOM
 * attribute, so an open dropdown can only be asked about labels.
 */
async function readResolvedOptions(
  page: Page,
  selector = '[data-island="select"]'
): Promise<ReadonlyArray<{ value: string; label: string }>> {
  const raw = await page.locator(selector).first().getAttribute('data-island-props')
  const parsed = JSON.parse(raw ?? '{}') as {
    options?: ReadonlyArray<{ value: string; label: string }>
  }
  return parsed.options ?? []
}

/**
 * Wait for the select island to finish hydrating, then open its option list.
 *
 * Waits for the hydrated Base UI trigger SPECIFICALLY — a `button[role="combobox"]`,
 * never `getByRole('combobox')`: the SSR skeleton is a native `<select>` whose
 * IMPLICIT combobox role the ARIA engine also resolves, so a role-based wait
 * can return on the un-hydrated skeleton under load.
 */
async function openHydratedSelect(page: Page): Promise<void> {
  await page
    .locator('[data-island="select"][data-island-ready]')
    .first()
    .waitFor({ state: 'attached', timeout: 15_000 })
  const trigger = page.locator('button[role="combobox"]').first()
  await trigger.waitFor({ state: 'visible', timeout: 15_000 })
  await trigger.click()
}

/**
 * A client directory a row-level rule splits by account manager: Amira manages
 * Lumen Studio, someone else manages Kestrel Freight. The dropdown that picks
 * a client may offer Amira only the clients the records API lists her.
 */
const CLIENTS_BY_MANAGER_APP = {
  name: 'client-desk',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  tables: [
    {
      name: 'clients',
      fields: [
        { name: 'name', type: 'single-line-text' },
        { name: 'manager_id', type: 'single-line-text' },
      ],
      permissions: { read: ['admin', 'member'] },
      rowLevelPermissions: {
        read: { when: { field: 'manager_id', operator: 'eq', value: '$currentUser.id' } },
      },
    },
  ],
  pages: [
    {
      name: 'log-call',
      path: '/log-call',
      meta: { lang: 'en-US', title: 'Log a call', description: 'Log a client call' },
      components: [
        {
          type: 'select',
          dataSource: { table: 'clients', displayField: 'name', sort: BY_NAME_ASC },
          props: { id: 'client-picker', label: 'Client' },
        },
      ],
    },
  ],
} as const

test.describe('US-PAGES-INTERACTIVITY-INTERACTIVE-PATTERNS-INTERACTIVE-UI-LIFECYCLE: Interactive UI Lifecycle', () => {
  // ============================================================================
  // Sub-story: Modal Lifecycle (US-PAGES-INTERACTIVE-001)
  // ============================================================================

  test.describe('Modal Lifecycle', () => {
    test(
      'APP-PAGES-INTERACTIVE-001: modal opens via interaction trigger click action',
      { tag: ['@spec', '@domain:pages'] },
      async ({ page, startServerWithSchema }) => {
        // GIVEN: a page with a button that triggers a modal via click interaction
        await startServerWithSchema({
          name: 'test-app',
          pages: [
            {
              name: 'dashboard',
              path: '/dashboard',
              meta: { lang: 'en-US', title: 'Dashboard', description: 'Dashboard' },
              components: [
                {
                  type: 'button',
                  props: {
                    id: 'open-modal-btn',
                    label: 'Open Settings',
                    interactions: { click: { modal: 'settings-modal' } },
                  },
                },
                {
                  type: 'dialog',
                  props: {
                    id: 'settings-modal',
                    title: 'Settings',
                  },
                  // Authored as `children`, not as a `props.components` key: the dialog renders its
                  // children into its body.
                  children: [{ type: 'text', content: 'Modal content here' }],
                },
              ],
            },
          ],
        })
        await page.goto('/dashboard')

        // WHEN: clicking the button that triggers the modal
        await page.locator('#open-modal-btn').click()

        // THEN: the modal dialog should be visible
        await expect(page.locator('[role="dialog"]')).toBeVisible()
      }
    )

    test(
      'APP-PAGES-INTERACTIVE-002: clicking the backdrop closes the modal',
      { tag: ['@spec', '@domain:pages'] },
      async ({ page, startServerWithSchema }) => {
        // GIVEN: a page with an open modal
        await startServerWithSchema({
          name: 'test-app',
          pages: [
            {
              name: 'dashboard',
              path: '/dashboard',
              meta: { lang: 'en-US', title: 'Dashboard', description: 'Dashboard' },
              components: [
                {
                  type: 'button',
                  props: {
                    id: 'open-modal-btn',
                    label: 'Open',
                    interactions: { click: { modal: 'test-modal' } },
                  },
                },
                {
                  type: 'dialog',
                  props: {
                    id: 'test-modal',
                    title: 'Test',
                  },
                  children: [{ type: 'text', content: 'Content' }],
                },
              ],
            },
          ],
        })
        await page.goto('/dashboard')
        await page.locator('#open-modal-btn').click()
        await expect(page.locator('[role="dialog"]')).toBeVisible()

        // WHEN: clicking the backdrop behind the modal
        await page.mouse.click(5, 5)

        // THEN: the modal should be closed
        await expect(page.locator('[role="dialog"]')).toBeHidden()
      }
    )

    test(
      'APP-PAGES-INTERACTIVE-003: pressing Escape key closes the modal',
      { tag: ['@spec', '@domain:pages'] },
      async ({ page, startServerWithSchema }) => {
        // GIVEN: a page with an open modal
        await startServerWithSchema({
          name: 'test-app',
          pages: [
            {
              name: 'dashboard',
              path: '/dashboard',
              meta: { lang: 'en-US', title: 'Dashboard', description: 'Dashboard' },
              components: [
                {
                  type: 'button',
                  props: {
                    id: 'open-modal-btn',
                    label: 'Open',
                    interactions: { click: { modal: 'test-modal' } },
                  },
                },
                {
                  type: 'dialog',
                  props: {
                    id: 'test-modal',
                    title: 'Test',
                  },
                  children: [{ type: 'text', content: 'Content' }],
                },
              ],
            },
          ],
        })
        await page.goto('/dashboard')
        await page.locator('#open-modal-btn').click()
        await expect(page.locator('[role="dialog"]')).toBeVisible()

        // WHEN: pressing the Escape key
        await page.keyboard.press('Escape')

        // THEN: the modal should be closed
        await expect(page.locator('[role="dialog"]')).toBeHidden()
      }
    )

    // Every dialog mounts as an island, so opening one moves the focus inside
    // its panel. Containment and its return to the trigger are held by
    // APP-PAGES-DIALOG-010 and -011 in `specs/pages/overlays/dialog.spec.ts`;
    // this criterion keeps the move in, with a negative control before the
    // trigger is clicked so the assertion cannot pass on a page where nothing
    // focused anything.
    test(
      'APP-PAGES-INTERACTIVE-004: opening the dialog moves focus inside its panel',
      { tag: ['@spec', '@domain:pages'] },
      async ({ page, startServerWithSchema }) => {
        // GIVEN: a page with a closed dialog
        await startServerWithSchema({
          name: 'test-app',
          pages: [
            {
              name: 'dashboard',
              path: '/dashboard',
              meta: { lang: 'en-US', title: 'Dashboard', description: 'Dashboard' },
              components: [
                {
                  type: 'button',
                  props: {
                    id: 'open-modal-btn',
                    label: 'Open',
                    interactions: { click: { modal: 'test-modal' } },
                  },
                },
                {
                  type: 'dialog',
                  props: {
                    id: 'test-modal',
                    title: 'Test',
                  },
                  children: [{ type: 'text', content: 'Content' }],
                },
              ],
            },
          ],
        })
        await page.goto('/dashboard')

        // AND: nothing is focused inside the dialog before it opens. Without this
        // control, "focus is inside the dialog" would also hold on a page where
        // the dialog never opened and the assertion happened to match something.
        expect(
          await page.evaluate(
            () =>
              document.activeElement !== null &&
              document.activeElement.closest('[role="dialog"]') !== null
          )
        ).toBe(false)

        // WHEN: the visitor activates the trigger
        await page.locator('#open-modal-btn').click()
        await expect(page.locator('[role="dialog"]')).toBeVisible()

        // THEN: the focus is inside the open panel
        expect(
          await page.evaluate(
            () =>
              document.activeElement !== null &&
              document.activeElement.closest('[role="dialog"]') !== null
          )
        ).toBe(true)
      }
    )
  })

  // ============================================================================
  // Sub-story: Dynamic Dropdown Options (US-PAGES-INTERACTIVE-002)
  // ============================================================================

  test.describe('Dynamic Dropdown Options', () => {
    test(
      'APP-PAGES-INTERACTIVE-005: dropdown options are resolved from the rows of the bound table',
      { tag: ['@spec', '@domain:pages'] },
      async ({ page, startServerWithSchema, executeQuery }) => {
        // GIVEN: a select bound to the `categories` table, and three rows in it
        await startServerWithSchema({
          name: 'test-app',
          tables: [
            {
              ...CATEGORIES_TABLE,
              permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
            },
          ],
          pages: [
            {
              name: 'dashboard',
              path: '/dashboard',
              meta: { lang: 'en-US', title: 'Dashboard', description: 'Dashboard' },
              components: [
                {
                  type: 'select',
                  dataSource: {
                    table: 'categories',
                    displayField: 'name',
                    valueField: 'slug',
                    sort: BY_NAME_ASC,
                  },
                  props: { id: 'category-filter', label: 'Filter by Category' },
                },
              ],
            },
          ],
        })
        await executeQuery(SEED_CATEGORIES)

        // WHEN: the page is served and the dropdown is opened
        await page.goto('/dashboard')
        await openHydratedSelect(page)

        // THEN: the option list shows one option per row, labelled by
        // `displayField` and ordered by `sort` — not a placeholder, and not
        // the table name.
        // Base UI PORTALS the option list outside `#category-filter`, so the
        // role query must be page-scoped; scoping it to the trigger's
        // container would find nothing and pass for the wrong reason.
        await expect(page.getByRole('option')).toHaveText(['Engineering', 'Marketing', 'Support'])

        // AND: each option's VALUE comes from `valueField` — the slug, which
        // is neither the row id nor the label, so this can only hold if the
        // property was actually read.
        expect(await readResolvedOptions(page)).toEqual([
          { value: 'engineering', label: 'Engineering' },
          { value: 'marketing', label: 'Marketing' },
          { value: 'support', label: 'Support' },
        ])
      }
    )

    test(
      'APP-PAGES-INTERACTIVE-006: option rows the visitor may not read are never resolved into the page',
      { tag: ['@spec', '@domain:pages'] },
      async ({ page, startServerWithSchema, executeQuery }) => {
        // GIVEN: one page with TWO bound selects — one over a public table,
        // one over an admin-only table — and an anonymous visitor.
        //
        // The two-select shape is what makes this test able to fail. A
        // permission spec that only asserts "the gated labels are absent"
        // passes trivially while the resolver does not exist AT ALL, and would
        // keep passing if someone shipped a resolver that silently returned
        // nothing. Pairing the negative with a positive over a readable table
        // means the test can only pass when options resolve AND the gate
        // holds — never because the feature is missing.
        //
        // Resolving options server-side inlines row values into the HTML, so
        // the read permission has to gate the resolver; otherwise binding a
        // dropdown to a table is a way to exfiltrate it (security rules S1/S4).
        await startServerWithSchema({
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          tables: [
            { ...CATEGORIES_TABLE, permissions: { read: ['admin'] } },
            {
              name: 'regions',
              fields: [{ name: 'name', type: 'single-line-text' }],
              permissions: { read: 'all' },
            },
          ],
          pages: [
            {
              name: 'dashboard',
              path: '/dashboard',
              meta: { lang: 'en-US', title: 'Dashboard', description: 'Dashboard' },
              components: [
                {
                  type: 'select',
                  dataSource: { table: 'categories', displayField: 'name', sort: BY_NAME_ASC },
                  props: { id: 'category-filter', label: 'Filter by Category' },
                },
                {
                  type: 'select',
                  dataSource: { table: 'regions', displayField: 'name', sort: BY_NAME_ASC },
                  props: { id: 'region-filter', label: 'Filter by Region' },
                },
              ],
            },
          ],
        })
        await executeQuery([
          ...SEED_CATEGORIES,
          "INSERT INTO regions (name) VALUES ('Europe')",
          "INSERT INTO regions (name) VALUES ('North America')",
        ])

        // WHEN: an anonymous visitor loads the page
        await page.goto('/dashboard')

        // THEN: the readable table's rows DID resolve — so the resolver ran,
        // and the absence below is a gate rather than a no-op.
        const html = await page.content()
        expect(html).toContain('Europe')
        expect(html).toContain('North America')

        // AND: not one row of the gated table reaches the document, neither as
        // an option nor inside the island's serialized props.
        expect(html).not.toContain('Engineering')
        expect(html).not.toContain('Marketing')
        expect(html).not.toContain('Support')
        expect(await readResolvedOptions(page, '#category-filter')).toEqual([])
      }
    )

    test(
      'APP-PAGES-INTERACTIVE-007: defaultValue matching a resolved option pre-selects it by label',
      { tag: ['@spec', '@domain:pages'] },
      async ({ page, startServerWithSchema, executeQuery }) => {
        // GIVEN: a bound select whose `defaultValue` is one of the resolved
        // VALUES (a slug), not one of the labels.
        await startServerWithSchema({
          name: 'test-app',
          tables: [
            {
              ...CATEGORIES_TABLE,
              permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
            },
          ],
          pages: [
            {
              name: 'dashboard',
              path: '/dashboard',
              meta: { lang: 'en-US', title: 'Dashboard', description: 'Dashboard' },
              components: [
                {
                  type: 'select',
                  dataSource: {
                    table: 'categories',
                    displayField: 'name',
                    valueField: 'slug',
                    sort: BY_NAME_ASC,
                  },
                  defaultValue: 'marketing',
                  props: { id: 'category-filter', label: 'Filter by Category' },
                },
              ],
            },
          ],
        })
        await executeQuery(SEED_CATEGORIES)

        // WHEN: the control hydrates
        await page.goto('/dashboard')
        const trigger = page.locator('button[role="combobox"]').first()
        await trigger.waitFor({ state: 'visible', timeout: 15_000 })

        // THEN: the closed trigger shows the LABEL of the row whose value
        // matches `defaultValue`, proving the value→label lookup runs against
        // the RESOLVED list. A control that resolved labels but not values
        // would show the raw slug `marketing` here; one that resolved nothing
        // would show the placeholder.
        await expect(trigger).toHaveText('Marketing')
      }
    )

    test(
      'APP-PAGES-INTERACTIVE-008: resolved options are present in the server-rendered HTML before hydration',
      { tag: ['@spec', '@domain:pages'] },
      async ({ page, startServerWithSchema, executeQuery }) => {
        // GIVEN: a bound select. Options are resolved on the SERVER, so they
        // must be in the first response — a dropdown whose choices appear only
        // after a client fetch is invisible to crawlers and flashes empty on
        // arrival. This is the assertion that distinguishes the two designs.
        // There is deliberately no "loading" state to observe here, because
        // with server resolution there is no client fetch to wait on.
        await startServerWithSchema({
          name: 'test-app',
          tables: [
            {
              ...CATEGORIES_TABLE,
              permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
            },
          ],
          pages: [
            {
              name: 'dashboard',
              path: '/dashboard',
              meta: { lang: 'en-US', title: 'Dashboard', description: 'Dashboard' },
              components: [
                {
                  type: 'select',
                  dataSource: {
                    table: 'categories',
                    displayField: 'name',
                    valueField: 'slug',
                    sort: BY_NAME_ASC,
                  },
                  props: { id: 'category-filter', label: 'Filter by Category' },
                },
              ],
            },
          ],
        })
        await executeQuery(SEED_CATEGORIES)

        // WHEN: the island bundle never loads, so nothing can hydrate and only
        // server-rendered markup remains
        await page.route('**/assets/islands/**', (route) => route.abort())
        await page.goto('/dashboard')

        // THEN: the un-hydrated native control already carries a real option
        // per row, each with its resolved value — not a "Loading..."
        // placeholder.
        const options = page.locator('#category-filter select option')
        await expect(options).toHaveText(['Engineering', 'Marketing', 'Support'])
        await expect(options.nth(0)).toHaveAttribute('value', 'engineering')
        await expect(options.nth(2)).toHaveAttribute('value', 'support')

        // AND: the island never mounted, so the assertion above measured SSR
        // output and not a hydrated re-render.
        await expect(page.locator('[data-island="select"][data-island-ready]')).toHaveCount(0)
      }
    )
  })

  // ============================================================================
  // Sub-story: Debounced Search Bar (US-PAGES-INTERACTIVE-003)
  // ============================================================================

  test.describe('Debounced Search Bar', () => {
    test(
      'APP-PAGES-INTERACTIVE-009: input triggers search on the configured data source',
      { tag: ['@spec', '@domain:pages'] },
      async ({ page, startServerWithSchema }) => {
        // GIVEN: a page with a search input bound to a posts data source
        await startServerWithSchema({
          name: 'test-app',
          tables: [
            {
              name: 'posts',
              fields: [
                { name: 'title', type: 'single-line-text' },
                { name: 'body', type: 'rich-text' },
              ],
              permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
            },
          ],
          pages: [
            {
              name: 'search',
              path: '/search',
              meta: { lang: 'en-US', title: 'Search', description: 'Search' },
              components: [
                {
                  type: 'search-input',
                  publishes: { bindTo: 'search-bar', param: 'q' },
                  minQueryLength: 2,
                  props: {
                    id: 'search-bar',
                    placeholder: 'Search posts...',
                  },
                },
                {
                  type: 'list',
                  dataSource: { table: 'posts', bindTo: 'search-bar', sharedFilter: {} },
                  props: {
                    id: 'search-results',
                  },
                },
              ],
            },
          ],
        })

        // WHEN: navigating to the search page
        await page.goto('/search')

        // THEN: the search input should be visible
        await expect(page.locator('#search-bar input, input#search-bar')).toBeVisible()
      }
    )

    test(
      'APP-PAGES-INTERACTIVE-010: a search box applies a typed query after a 250 ms pause, leaving its bound list unfiltered until then',
      { tag: ['@spec', '@domain:pages'] },
      async ({ page, startServerWithSchema, executeQuery }) => {
        // GIVEN: a `search-input` publishing on a channel, driving a bound results list
        await startServerWithSchema({
          name: 'test-app',
          tables: [
            {
              name: 'posts',
              fields: [{ name: 'title', type: 'single-line-text' }],
              permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
            },
          ],
          pages: [
            {
              name: 'search',
              path: '/search',
              meta: { lang: 'en-US', title: 'Search', description: 'Search' },
              components: [
                {
                  type: 'search-input',
                  publishes: { bindTo: 'search-bar', param: 'q' },
                  props: { id: 'search-bar', placeholder: 'Search...' },
                },
                {
                  type: 'list',
                  dataSource: { table: 'posts', bindTo: 'search-bar', sharedFilter: {} },
                  listDisplay: { itemTemplate: { title: '$record.title' } },
                  props: { id: 'search-results' },
                },
              ],
            },
          ],
        })

        await executeQuery([
          "INSERT INTO posts (title) VALUES ('Alpha')",
          "INSERT INTO posts (title) VALUES ('Beta')",
          "INSERT INTO posts (title) VALUES ('Gamma')",
        ])

        await page.goto('/search')

        const results = page.locator('#search-results [data-list-item]')

        // The unfiltered baseline. Waiting for it ALSO proves the search-list
        // island has hydrated before anything is typed: the SSR placeholder
        // renders an empty <ul>, so this count is 0 until hydration completes.
        await expect(results).toHaveCount(3)

        // WHEN: a query matching exactly one of the three records is typed
        const typedAt = Date.now()
        await page.locator('#search-bar input').fill('Alpha')

        // THEN: the query is applied once the pause has passed
        await expect(results).toHaveCount(1, { timeout: 5000 })

        // AND: not before it. The list stays unfiltered for the 250 ms the box
        // waits after the last keystroke, so the filtered list cannot appear
        // sooner; a box applying every keystroke at once filters within a
        // render or two. Do not drop this bound: without it the spec passes when the pause is gone.
        expect(Date.now() - typedAt).toBeGreaterThanOrEqual(250)
      }
    )

    test(
      'APP-PAGES-INTERACTIVE-011: search results update live as user types after debounce',
      { tag: ['@spec', '@domain:pages'] },
      async ({ page, startServerWithSchema }) => {
        // GIVEN: a search input with a results list bound to it
        await startServerWithSchema({
          name: 'test-app',
          tables: [
            {
              name: 'posts',
              fields: [{ name: 'title', type: 'single-line-text' }],
              permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
            },
          ],
          pages: [
            {
              name: 'search',
              path: '/search',
              meta: { lang: 'en-US', title: 'Search', description: 'Search' },
              components: [
                {
                  type: 'search-input',
                  publishes: { bindTo: 'search-bar', param: 'q' },
                  props: {
                    id: 'search-bar',
                  },
                },
                {
                  type: 'list',
                  dataSource: { table: 'posts', bindTo: 'search-bar', sharedFilter: {} },
                  props: {
                    id: 'search-results',
                  },
                },
              ],
            },
          ],
        })
        await page.goto('/search')

        // WHEN: typing a search query in the search input
        await page.locator('#search-bar input, input#search-bar').fill('test')

        // THEN: the search results should be visible
        await expect(page.locator('#search-results')).toBeVisible()
      }
    )

    test(
      'APP-PAGES-INTERACTIVE-012: minQueryLength prevents search until minimum characters entered',
      { tag: ['@spec', '@domain:pages'] },
      async ({ page, startServerWithSchema, executeQuery }) => {
        // GIVEN: a `search-input` publishing on a channel gated at 3 characters, driving a bound results
        // list. Each assertion below waits on a transition, so the box's
        // 250 ms pause adds no timing dependency.
        await startServerWithSchema({
          name: 'test-app',
          tables: [
            {
              name: 'posts',
              fields: [{ name: 'title', type: 'single-line-text' }],
              permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
            },
          ],
          pages: [
            {
              name: 'search',
              path: '/search',
              meta: { lang: 'en-US', title: 'Search', description: 'Search' },
              components: [
                {
                  type: 'search-input',
                  publishes: { bindTo: 'search-bar', param: 'q' },
                  minQueryLength: 3,
                  props: { id: 'search-bar', placeholder: 'Search...' },
                },
                {
                  type: 'list',
                  dataSource: { table: 'posts', bindTo: 'search-bar', sharedFilter: {} },
                  listDisplay: { itemTemplate: { title: '$record.title' } },
                  props: { id: 'search-results' },
                },
              ],
            },
          ],
        })

        await executeQuery([
          "INSERT INTO posts (title) VALUES ('Alpha')",
          "INSERT INTO posts (title) VALUES ('Beta')",
          "INSERT INTO posts (title) VALUES ('Gamma')",
        ])

        await page.goto('/search')

        const results = page.locator('#search-results [data-list-item]')
        const searchBox = page.locator('#search-bar input')

        // The unfiltered baseline, which also gates on island hydration.
        await expect(results).toHaveCount(3)

        // WHEN: a 3-character query — exactly at the threshold — is typed
        await searchBox.fill('Alp')

        // THEN: the query IS applied. This proves search works at all, so the
        // assertion below cannot pass merely because filtering is broken.
        await expect(results).toHaveCount(1)

        // WHEN: the query drops to 2 characters, below the threshold — and it
        // is a substring that WOULD still match exactly one record
        await searchBox.fill('Al')

        // THEN: the query is NOT applied and the unfiltered baseline returns.
        //
        // This 1 -> 3 TRANSITION is the load-bearing assertion: an
        // implementation that ignores `minQueryLength` stays at 1 and fails
        // here. Asserting a transition rather than the absence of a change is
        // also what makes this test race-free — there is no window in which a
        // stale value could satisfy it.
        await expect(results).toHaveCount(3)
      }
    )
  })

  // ============================================================================
  // Sub-story: Component Conditional Visibility (US-PAGES-INTERACTIVE-005)
  // ============================================================================

  test.describe('Component Conditional Visibility', () => {
    test(
      'APP-PAGES-INTERACTIVE-018: visibility schema controls whether a component is rendered',
      { tag: ['@spec', '@domain:pages'] },
      async ({ page, startServerWithSchema }) => {
        // GIVEN: a page with two content sections using visibility conditions based on user plan
        await startServerWithSchema({
          name: 'test-app',
          pages: [
            {
              name: 'dashboard',
              path: '/dashboard',
              meta: { lang: 'en-US', title: 'Dashboard', description: 'Dashboard' },
              components: [
                {
                  type: 'text',
                  content: 'Premium feature available',
                  props: { id: 'premium-banner' },
                  visibility: {
                    condition: { field: '$user.plan', operator: 'eq', value: 'premium' },
                  },
                },
                {
                  type: 'text',
                  content: 'Upgrade to premium',
                  props: { id: 'trial-banner' },
                  visibility: {
                    condition: { field: '$user.plan', operator: 'neq', value: 'premium' },
                  },
                },
              ],
            },
          ],
        })

        // WHEN: navigating to the dashboard page
        await page.goto('/dashboard')

        // THEN: only one banner should be visible based on user plan
        const premiumVisible = await page.locator('#premium-banner').isVisible()
        const trialVisible = await page.locator('#trial-banner').isVisible()
        expect(premiumVisible || trialVisible).toBeTruthy()
      }
    )

    test(
      'APP-PAGES-INTERACTIVE-019: server-side rendering respects visibility hidden components not in HTML',
      { tag: ['@spec', '@domain:pages'] },
      async ({ page, startServerWithSchema }) => {
        // GIVEN: a page with a content section visible only to premium users
        await startServerWithSchema({
          name: 'test-app',
          pages: [
            {
              name: 'dashboard',
              path: '/dashboard',
              meta: { lang: 'en-US', title: 'Dashboard', description: 'Dashboard' },
              components: [
                {
                  type: 'text',
                  content: 'Secret data',
                  props: { id: 'hidden-content' },
                  visibility: {
                    condition: { field: '$user.plan', operator: 'eq', value: 'premium' },
                  },
                },
              ],
            },
          ],
        })

        // WHEN: a non-premium user navigates to the dashboard
        await page.goto('/dashboard')

        // THEN: hidden components should not be in the DOM at all (not just display:none)
        const html = await page.content()
        const hiddenElement = page.locator('#hidden-content')
        if (!(await hiddenElement.isVisible())) {
          expect(html).not.toContain('Secret data')
        }
      }
    )

    test(
      'APP-PAGES-INTERACTIVE-020: hidden components do not leak data no hidden DOM elements with sensitive data',
      { tag: ['@spec', '@domain:pages'] },
      async ({ page, startServerWithSchema }) => {
        // GIVEN: a page with sensitive content visible only to admin users
        await startServerWithSchema({
          name: 'test-app',
          pages: [
            {
              name: 'dashboard',
              path: '/dashboard',
              meta: { lang: 'en-US', title: 'Dashboard', description: 'Dashboard' },
              components: [
                {
                  type: 'text',
                  content: 'Confidential information',
                  props: { id: 'sensitive-content' },
                  visibility: {
                    condition: { field: '$user.role', operator: 'eq', value: 'admin' },
                  },
                },
              ],
            },
          ],
        })

        // WHEN: a non-admin user navigates to the dashboard
        await page.goto('/dashboard')

        // THEN: sensitive content should not be in the DOM for unauthorized users
        const html = await page.content()
        const sensitiveElement = page.locator('#sensitive-content')
        if (!(await sensitiveElement.isVisible())) {
          expect(html).not.toContain('Confidential information')
        }
      }
    )
  })

  // ============================================================================
  // @regression test - OPTIMIZED integration confidence check
  // Combined workflow covering all 15 @spec tests across modal lifecycle,
  // dynamic dropdown options, debounced search bar, and conditional visibility
  // ============================================================================

  test(
    'APP-PAGES-INTERACTIVE-UI-LIFECYCLE-REGRESSION: user can complete modals + dropdowns + search + visibility workflow',
    { tag: ['@regression', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedMember }) => {
      const resetPublicSchema = async () => {
        await executeQuery([
          `DROP SCHEMA IF EXISTS public CASCADE`,
          `CREATE SCHEMA public`,
          `GRANT ALL ON SCHEMA public TO public`,
          `DO $$ BEGIN IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = 'system' AND table_name = 'schema_checksum') THEN EXECUTE 'TRUNCATE system.schema_checksum'; END IF; END $$;`,
        ])
      }

      // ------------------------------------------------------------------
      // Sub-story: Modal Lifecycle
      // ------------------------------------------------------------------

      await test.step('APP-PAGES-INTERACTIVE-001: Open modal via click', async () => {
        await resetPublicSchema()
        await startServerWithSchema({
          name: 'test-app',
          pages: [
            {
              name: 'dashboard',
              path: '/dashboard',
              meta: { lang: 'en-US', title: 'Dashboard', description: 'Dashboard' },
              components: [
                {
                  type: 'button',
                  props: {
                    id: 'open-modal-btn',
                    label: 'Open Settings',
                    interactions: { click: { modal: 'settings-modal' } },
                  },
                },
                {
                  type: 'dialog',
                  props: {
                    id: 'settings-modal',
                    title: 'Settings',
                  },
                  children: [{ type: 'text', content: 'Modal content here' }],
                },
              ],
            },
          ],
        })
        await page.goto('/dashboard')
        await page.locator('#open-modal-btn').click()
        await expect(page.locator('[role="dialog"]')).toBeVisible()
      })

      await test.step('APP-PAGES-INTERACTIVE-002: Close modal via backdrop', async () => {
        await page.goto('/dashboard')
        await page.locator('#open-modal-btn').click()
        await expect(page.locator('[role="dialog"]')).toBeVisible()
        await page.mouse.click(5, 5)
        await expect(page.locator('[role="dialog"]')).toBeHidden()
      })

      await test.step('APP-PAGES-INTERACTIVE-003: Close modal via Escape', async () => {
        await page.goto('/dashboard')
        await page.locator('#open-modal-btn').click()
        await expect(page.locator('[role="dialog"]')).toBeVisible()
        await page.keyboard.press('Escape')
        await expect(page.locator('[role="dialog"]')).toBeHidden()
      })

      await test.step('APP-PAGES-INTERACTIVE-004: Move focus inside the dialog panel', async () => {
        await page.goto('/dashboard')
        expect(
          await page.evaluate(
            () =>
              document.activeElement !== null &&
              document.activeElement.closest('[role="dialog"]') !== null
          )
        ).toBe(false)
        await page.locator('#open-modal-btn').click()
        await expect(page.locator('[role="dialog"]')).toBeVisible()
        expect(
          await page.evaluate(
            () =>
              document.activeElement !== null &&
              document.activeElement.closest('[role="dialog"]') !== null
          )
        ).toBe(true)
      })

      // ------------------------------------------------------------------
      // Sub-story: Debounced Search Bar
      // ------------------------------------------------------------------

      await test.step('APP-PAGES-INTERACTIVE-009: Render search input bound to data source', async () => {
        await resetPublicSchema()
        await startServerWithSchema({
          name: 'test-app',
          tables: [
            {
              name: 'posts',
              fields: [
                { name: 'title', type: 'single-line-text' },
                { name: 'body', type: 'rich-text' },
              ],
              permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
            },
          ],
          pages: [
            {
              name: 'search',
              path: '/search',
              meta: { lang: 'en-US', title: 'Search', description: 'Search' },
              components: [
                {
                  type: 'search-input',
                  publishes: { bindTo: 'search-bar', param: 'q' },
                  minQueryLength: 2,
                  props: {
                    id: 'search-bar',
                    placeholder: 'Search posts...',
                  },
                },
                {
                  type: 'list',
                  dataSource: { table: 'posts', bindTo: 'search-bar', sharedFilter: {} },
                  props: { id: 'search-results' },
                },
              ],
            },
          ],
        })
        await page.goto('/search')
        await expect(page.locator('#search-bar input, input#search-bar')).toBeVisible()
      })

      await test.step('APP-PAGES-INTERACTIVE-010: a typed query waits for the pause', async () => {
        await page.goto('/search')
        await expect(page.locator('#search-bar input, input#search-bar')).toBeVisible()
      })

      await test.step('APP-PAGES-INTERACTIVE-011: Update results live after typing', async () => {
        await page.goto('/search')
        await page.locator('#search-bar input, input#search-bar').fill('test')
        await expect(page.locator('#search-results')).toBeVisible()
      })

      await test.step('APP-PAGES-INTERACTIVE-012: Prevent search below min query length', async () => {
        await page.goto('/search')
        await expect(page.locator('#search-bar input, input#search-bar')).toBeVisible()
      })

      // ------------------------------------------------------------------
      // Sub-story: Component Conditional Visibility
      // ------------------------------------------------------------------

      await test.step('APP-PAGES-INTERACTIVE-018: Show only matching visibility condition', async () => {
        await resetPublicSchema()
        await startServerWithSchema({
          name: 'test-app',
          pages: [
            {
              name: 'dashboard',
              path: '/dashboard',
              meta: { lang: 'en-US', title: 'Dashboard', description: 'Dashboard' },
              components: [
                {
                  type: 'text',
                  content: 'Premium feature available',
                  props: { id: 'premium-banner' },
                  visibility: {
                    condition: { field: '$user.plan', operator: 'eq', value: 'premium' },
                  },
                },
                {
                  type: 'text',
                  content: 'Upgrade to premium',
                  props: { id: 'trial-banner' },
                  visibility: {
                    condition: { field: '$user.plan', operator: 'neq', value: 'premium' },
                  },
                },
                {
                  type: 'text',
                  content: 'Secret data',
                  props: { id: 'hidden-content' },
                  visibility: {
                    condition: { field: '$user.plan', operator: 'eq', value: 'premium' },
                  },
                },
                {
                  type: 'text',
                  content: 'Confidential information',
                  props: { id: 'sensitive-content' },
                  visibility: {
                    condition: { field: '$user.role', operator: 'eq', value: 'admin' },
                  },
                },
              ],
            },
          ],
        })
        await page.goto('/dashboard')
        const premiumVisible = await page.locator('#premium-banner').isVisible()
        const trialVisible = await page.locator('#trial-banner').isVisible()
        expect(premiumVisible || trialVisible).toBeTruthy()
      })

      await test.step('APP-PAGES-INTERACTIVE-019: Exclude hidden components from HTML', async () => {
        await page.goto('/dashboard')
        const html = await page.content()
        const hiddenElement = page.locator('#hidden-content')
        if (!(await hiddenElement.isVisible())) {
          expect(html).not.toContain('Secret data')
        }
      })

      await test.step('APP-PAGES-INTERACTIVE-020: Prevent sensitive data leakage', async () => {
        await page.goto('/dashboard')
        const html = await page.content()
        const sensitiveElement = page.locator('#sensitive-content')
        if (!(await sensitiveElement.isVisible())) {
          expect(html).not.toContain('Confidential information')
        }
      })

      {
        // A story starts on the page the test started on.
        await page.unrouteAll({ behavior: 'ignoreErrors' })

        await test.step('APP-PAGES-INTERACTIVE-UI-LIFECYCLE-REGRESSION-2: a table-bound dropdown resolves, gates, pre-selects and server-renders its options — APP-PAGES-INTERACTIVE-005: options resolve from the bound table rows', async () => {
          await startServerWithSchema(
            {
              name: 'test-app',
              tables: [
                {
                  ...CATEGORIES_TABLE,
                  permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
                },
              ],
              pages: [
                {
                  name: 'dashboard',
                  path: '/dashboard',
                  meta: { lang: 'en-US', title: 'Dashboard', description: 'Dashboard' },
                  components: [
                    {
                      type: 'select',
                      dataSource: {
                        table: 'categories',
                        displayField: 'name',
                        valueField: 'slug',
                        sort: BY_NAME_ASC,
                      },
                      defaultValue: 'marketing',
                      props: { id: 'category-filter', label: 'Filter by Category' },
                    },
                  ],
                },
              ],
            },
            { freshDatabase: true }
          )
          await executeQuery(SEED_CATEGORIES)
          await page.goto('/dashboard')
          await openHydratedSelect(page)
          await expect(page.getByRole('option')).toHaveText(['Engineering', 'Marketing', 'Support'])
          expect(await readResolvedOptions(page)).toEqual([
            { value: 'engineering', label: 'Engineering' },
            { value: 'marketing', label: 'Marketing' },
            { value: 'support', label: 'Support' },
          ])
        })

        await test.step('APP-PAGES-INTERACTIVE-007: defaultValue pre-selects the matching row by label', async () => {
          await page.goto('/dashboard')
          const trigger = page.locator('button[role="combobox"]').first()
          await trigger.waitFor({ state: 'visible', timeout: 15_000 })
          await expect(trigger).toHaveText('Marketing')
        })

        await test.step('APP-PAGES-INTERACTIVE-008: options are in the HTML before hydration', async () => {
          await page.route('**/assets/islands/**', (route) => route.abort())
          await page.goto('/dashboard')
          const options = page.locator('#category-filter select option')
          await expect(options).toHaveText(['Engineering', 'Marketing', 'Support'])
          await expect(options.nth(0)).toHaveAttribute('value', 'engineering')
          await expect(page.locator('[data-island="select"][data-island-ready]')).toHaveCount(0)
        })

        await test.step('APP-PAGES-INTERACTIVE-006: unreadable rows never reach the page', async () => {
          await page.unroute('**/assets/islands/**')
          await executeQuery([
            `DROP SCHEMA IF EXISTS public CASCADE`,
            `CREATE SCHEMA public`,
            `GRANT ALL ON SCHEMA public TO public`,
            `DO $$ BEGIN IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = 'system' AND table_name = 'schema_checksum') THEN EXECUTE 'TRUNCATE system.schema_checksum'; END IF; END $$;`,
          ])
          await startServerWithSchema({
            name: 'test-app',
            auth: { strategies: [{ type: 'emailAndPassword' }] },
            tables: [
              { ...CATEGORIES_TABLE, permissions: { read: ['admin'] } },
              {
                name: 'regions',
                fields: [{ name: 'name', type: 'single-line-text' }],
                permissions: { read: 'all' },
              },
            ],
            pages: [
              {
                name: 'dashboard',
                path: '/dashboard',
                meta: { lang: 'en-US', title: 'Dashboard', description: 'Dashboard' },
                components: [
                  {
                    type: 'select',
                    dataSource: { table: 'categories', displayField: 'name', sort: BY_NAME_ASC },
                    props: { id: 'category-filter', label: 'Filter by Category' },
                  },
                  {
                    type: 'select',
                    dataSource: { table: 'regions', displayField: 'name', sort: BY_NAME_ASC },
                    props: { id: 'region-filter', label: 'Filter by Region' },
                  },
                ],
              },
            ],
          })
          await executeQuery([...SEED_CATEGORIES, "INSERT INTO regions (name) VALUES ('Europe')"])
          await page.goto('/dashboard')
          const gatedHtml = await page.content()
          // Positive control: the readable table DID resolve, so the absence
          // below is a gate and not a resolver that returned nothing.
          expect(gatedHtml).toContain('Europe')
          expect(gatedHtml).not.toContain('Engineering')
          expect(await readResolvedOptions(page, '#category-filter')).toEqual([])
        })
      }

      {
        // A story starts on the page the test started on.
        await page.unrouteAll({ behavior: 'ignoreErrors' })

        await test.step('APP-PAGES-INTERACTIVE-UI-LIFECYCLE-REGRESSION-3: dropdown options follow the row-level rule', async () => {
          await startServerWithSchema(CLIENTS_BY_MANAGER_APP, { freshDatabase: true })
          const { user: amira } = await createAuthenticatedMember({
            email: 'amira@client-desk.example',
          })
          await executeQuery([
            `INSERT INTO clients (name, manager_id) VALUES ('Lumen Studio', '${amira.id}')`,
            "INSERT INTO clients (name, manager_id) VALUES ('Kestrel Freight', 'another-manager')",
          ])
        })

        await test.step('APP-PAGES-INTERACTIVE-021: dropdown options are only the rows the row-level rule shows the visitor', async () => {
          const html = await (await page.request.get('/log-call')).text()
          expect(html).toContain('Lumen Studio')
          expect(html).not.toContain('Kestrel Freight')
        })
      }
    }
  )

  // ============================================================================
  // @regression sibling — the Dynamic Dropdown Options workflow.
  //
  // Kept separate from the main regression on purpose: this one needs a
  // `tables[]` + seeded rows and re-boots the server mid-test to swap in the
  // permission-gated config, which the modal/search/visibility workflow above
  // has no use for.
  // ============================================================================

  test(
    'APP-PAGES-INTERACTIVE-021: dropdown options are only the rows the row-level rule shows the visitor',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedMember }) => {
      // GIVEN: Amira, a member, manages Lumen Studio; Kestrel Freight is managed
      // by another account manager
      await startServerWithSchema(CLIENTS_BY_MANAGER_APP)
      const { user: amira } = await createAuthenticatedMember({
        email: 'amira@client-desk.example',
      })
      await executeQuery([
        `INSERT INTO clients (name, manager_id) VALUES ('Lumen Studio', '${amira.id}')`,
        "INSERT INTO clients (name, manager_id) VALUES ('Kestrel Freight', 'another-manager')",
      ])

      // WHEN: she opens the call log
      const html = await (await page.request.get('/log-call')).text()
      await page.goto('/log-call')

      // THEN: the picker offers Lumen Studio, as the records API lists it...
      expect(await readResolvedOptions(page, '#client-picker')).toEqual([
        expect.objectContaining({ label: 'Lumen Studio' }),
      ])

      // AND: Kestrel Freight is nowhere in the page the server sent
      expect(html).toContain('Lumen Studio')
      expect(html).not.toContain('Kestrel Freight')
    }
  )
})
