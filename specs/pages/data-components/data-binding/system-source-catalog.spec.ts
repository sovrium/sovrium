/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { eachDialect, expect, test, waitForSettledRuns } from '@/specs/fixtures'
import type { Page } from '@playwright/test'

/**
 * E2E specs for the NAMED system-source catalog + the `{ systemSource }` shorthand binding.
 *
 * Source story: docs/user-stories/as-developer/pages/data-components/data-binding.md
 *   → US-PAGES-DATA-COMPONENTS-DATA-BINDING-007 (Named system-source catalog & shorthand)
 *
 * A config author declares a reusable system read-endpoint ONCE in
 * `app.systemSources` and binds data components to it BY NAME:
 *
 *   systemSources:
 *     - name: runs
 *       endpoint: /api/admin/automations/runs
 *       rowsKey: items
 *   # …elsewhere…
 *   dataSource: { systemSource: runs }   # resolves to the 'runs' catalog entry
 *
 * Contract this spec locks:
 *  1. `app.systemSources` (named { name, endpoint, rowsKey?, idKey?, totalKey?, query? })
 *     validates + boots; the catalog is optional and app-level.
 *  2. A `{ systemSource: <name> }` data-source resolves to the catalog entry and
 *     then behaves EXACTLY like the inline `{ system: { endpoint, ... } }` form —
 *     same fetch, same envelope normalization, same read-only gating.
 *  3. An UNKNOWN `{ systemSource }` reference FAILS validation (boot is rejected
 *     before serving) — the offline `sovrium validate` win.
 *  4. The resolved source's envelope config (`rowsKey` / static `query`) is applied.
 *  5. A duplicate-name catalog FAILS validation (references must be unambiguous).
 *  6. The inline `{ system: { endpoint } }` form coexists with it.
 *
 * IMPLEMENTATION: the runtime resolution of a `{ systemSource: <name> }` reference is a pure SSR
 * desugar (`resolveSystemSource` → inline `{ system: <entry> }` at island-props build time), so a
 * referencing component behaves exactly like the inline `{ system }` form. The schema-level
 * cross-validation — catalog uniqueness (CATALOG-005) + unknown-reference rejection (CATALOG-003) —
 * is enforced at decode and covered by the co-located unit tests; these E2E specs lock the
 * END-TO-END binding behavior.
 *
 * Dual dialect: the read side (server-normalized envelopes) is
 * dialect-agnostic; the only dialect-sensitive setup here feeds a run via the
 * dialect-agnostic record API, guarding on `body.id` (ADR-016 id coercion).
 */

const ADMIN = {
  email: 'admin@example.com',
  password: 'AdminPass123!',
  name: 'System Source Catalog Admin',
}

// An app whose Exécutions directory binds to a NAMED catalog source instead of
// inlining the raw `/api/admin/automations/runs` path. `articles` exists only so
// a triggered automation run feeds the admin runs endpoint.
const catalogApp = {
  name: 'system-source-catalog-app',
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
  // The source declared ONCE here, referenced by name below.
  systemSources: [
    { name: 'runs', endpoint: '/api/admin/automations/runs', rowsKey: 'items', idKey: 'id' },
  ],
  pages: [
    {
      id: 'runs',
      name: 'runs',
      path: '/runs',
      meta: { lang: 'fr-FR', title: 'Exécutions', description: 'Run history' },
      components: [
        {
          type: 'table',
          // The NAMED-CATALOG shorthand — resolves to the 'runs' systemSources entry.
          dataSource: { systemSource: 'runs' },
          columns: [
            { field: 'automationName', label: 'Automatisation' },
            { field: 'status', label: 'État' },
            { field: 'startedAt', label: 'Démarrée', format: 'datetime' },
          ],
          pagination: { pageSize: 25 },
          emptyMessage: 'Aucune exécution',
        },
      ],
    },
  ],
} as const

// A catalog-only app whose page binds to a real DB table (does NOT reference the
// catalog) — proves a declared catalog coexists with non-referencing pages.
const catalogDeclaredOnlyApp = {
  name: 'system-source-catalog-declared-only-app',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  tables: [
    {
      name: 'orders',
      fields: [
        { name: 'customer', type: 'single-line-text' },
        { name: 'status', type: 'single-line-text' },
      ],
    },
  ],
  systemSources: [
    { name: 'runs', endpoint: '/api/admin/automations/runs', rowsKey: 'items' },
    { name: 'failed-runs', endpoint: '/api/admin/automations/runs', query: { status: 'failed' } },
  ],
  pages: [
    {
      id: 'orders',
      name: 'orders',
      path: '/orders',
      meta: { lang: 'en-US', title: 'Orders', description: 'Orders' },
      components: [
        {
          type: 'table',
          dataSource: { table: 'orders' },
          columns: [
            { field: 'customer', label: 'Customer' },
            { field: 'status', label: 'Status' },
          ],
        },
      ],
    },
  ],
} as const

// A catalog entry carrying a STATIC `query: { status: 'failed' }` — proves the
// resolved source's envelope config is applied to the bound grid's request.
const catalogQueryApp = {
  name: 'system-source-catalog-query-app',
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
  automations: catalogApp.automations,
  systemSources: [
    { name: 'failed-runs', endpoint: '/api/admin/automations/runs', query: { status: 'failed' } },
  ],
  pages: [
    {
      id: 'failed-runs',
      name: 'failed-runs',
      path: '/failed-runs',
      meta: { lang: 'fr-FR', title: 'Échecs', description: 'Failed runs' },
      components: [
        {
          type: 'table',
          dataSource: { systemSource: 'failed-runs' },
          columns: [{ field: 'automationName', label: 'Automatisation' }],
          emptyMessage: 'Aucun échec',
        },
      ],
    },
  ],
} as const

// A reference to a source that is NOT declared in the catalog — must FAIL
// validation (the offline-validate win). Type-valid (systemSource is a string),
// rejected at decode by the AppSchema reference cross-validation.
const unknownRefApp = {
  name: 'system-source-catalog-unknown-ref-app',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  systemSources: [{ name: 'runs', endpoint: '/api/admin/automations/runs' }],
  pages: [
    {
      id: 'ghost',
      name: 'ghost',
      path: '/ghost',
      meta: { lang: 'en-US', title: 'Ghost', description: 'Dangling reference' },
      components: [
        {
          type: 'table',
          dataSource: { systemSource: 'ghost' },
          columns: [{ field: 'automationName', label: 'Automatisation' }],
        },
      ],
    },
  ],
} as const

// A catalog declaring two entries with the SAME name — must FAIL validation
// (a duplicate makes a `{ systemSource }` reference ambiguous).
const duplicateNameApp = {
  name: 'system-source-catalog-duplicate-name-app',
  systemSources: [
    { name: 'runs', endpoint: '/api/admin/automations/runs' },
    { name: 'runs', endpoint: '/api/admin/automations/runs', query: { status: 'failed' } },
  ],
} as const

// The inline `{ system: { endpoint } }` form declared ALONGSIDE a
// catalog — proves the inline binding works when a catalog is present.
const inlineCoexistApp = {
  name: 'system-source-catalog-inline-coexist-app',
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
  automations: catalogApp.automations,
  systemSources: [{ name: 'runs', endpoint: '/api/admin/automations/runs', rowsKey: 'items' }],
  pages: [
    {
      id: 'inline',
      name: 'inline',
      path: '/inline',
      meta: { lang: 'fr-FR', title: 'Inline', description: 'Inline system binding' },
      components: [
        {
          type: 'table',
          // Inline form — NOT a catalog reference — must keep working with a catalog present.
          dataSource: { system: { endpoint: '/api/admin/automations/runs', rowsKey: 'items' } },
          columns: [{ field: 'automationName', label: 'Automatisation' }],
        },
      ],
    },
  ],
} as const

/** Trigger one automation run so the admin runs endpoint has a row to serve. */
const seedOneRun = async (page: Page): Promise<void> => {
  const created = await page.request.post('/api/tables/articles/records', { data: { views: 0 } })
  const body = (await created.json()) as { id?: string | number }
  // ADR-016: ids differ by dialect (INTEGER vs hex); guard rather than assume a shape.
  if (body.id !== undefined) {
    await page.request.patch(`/api/tables/articles/records/${body.id}`, { data: { views: 1 } })
    await waitForSettledRuns(page.request, 'bump-views-on-update')
  }
}

// A single SUPERSET app for the @regression so steps 001/002/004/006 share ONE boot — avoiding a
// destructive schema swap of the reused DB between reboots. It carries BOTH the DB-bound `orders`
// page (declared-but-unreferenced catalog, step 001) AND the three system bindings: `{
// systemSource: runs }` (step 002), `{ systemSource: failed-runs }` (static query, step 004), and
// the inline `{ system }` form (step 006). The /runs grid binds date-free columns (automationName +
// status) so the seeded-run assertions stay deterministic. The two reject steps (003 unknown ref,
// 005 duplicate name) boot their own apps, which fail at DECODE before any DB/migration runs — so
// they never touch the reused database on either dialect.
const catalogRegressionApp = {
  name: 'system-source-catalog-regression-app',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  tables: [
    {
      name: 'orders',
      fields: [
        { name: 'customer', type: 'single-line-text' },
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
  ],
  automations: catalogApp.automations,
  systemSources: [
    { name: 'runs', endpoint: '/api/admin/automations/runs', rowsKey: 'items', idKey: 'id' },
    { name: 'failed-runs', endpoint: '/api/admin/automations/runs', query: { status: 'failed' } },
  ],
  pages: [
    {
      id: 'orders',
      name: 'orders',
      path: '/orders',
      meta: { lang: 'en-US', title: 'Orders', description: 'Orders' },
      components: [
        {
          type: 'table',
          dataSource: { table: 'orders' },
          columns: [
            { field: 'customer', label: 'Customer' },
            { field: 'status', label: 'Status' },
          ],
        },
      ],
    },
    {
      id: 'runs',
      name: 'runs',
      path: '/runs',
      meta: { lang: 'fr-FR', title: 'Exécutions', description: 'Run history' },
      components: [
        {
          type: 'table',
          dataSource: { systemSource: 'runs' },
          // Date-free columns keep the seeded-run assertions deterministic.
          columns: [
            { field: 'automationName', label: 'Automatisation' },
            { field: 'status', label: 'État' },
          ],
          emptyMessage: 'Aucune exécution',
        },
      ],
    },
    {
      id: 'failed-runs',
      name: 'failed-runs',
      path: '/failed-runs',
      meta: { lang: 'fr-FR', title: 'Échecs', description: 'Failed runs' },
      components: [
        {
          type: 'table',
          dataSource: { systemSource: 'failed-runs' },
          columns: [{ field: 'automationName', label: 'Automatisation' }],
          emptyMessage: 'Aucun échec',
        },
      ],
    },
    {
      id: 'inline',
      name: 'inline',
      path: '/inline',
      meta: { lang: 'fr-FR', title: 'Inline', description: 'Inline system binding' },
      components: [
        {
          type: 'table',
          // Inline form — NOT a catalog reference — must keep working with a catalog present.
          dataSource: { system: { endpoint: '/api/admin/automations/runs', rowsKey: 'items' } },
          columns: [{ field: 'automationName', label: 'Automatisation' }],
        },
      ],
    },
  ],
} as const

test.describe('US-PAGES-DATA-COMPONENTS-DATA-BINDING-007: named system-source catalog & { systemSource } shorthand', () => {
  test(
    'APP-PAGES-DATA-SYSTEM-CATALOG-001: an app declaring an app.systemSources catalog (named sources, no references) validates and boots',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: an app that DECLARES a catalog of two named sources but whose page
      // binds to a real DB table (it does not reference the catalog)
      await startServerWithSchema(catalogDeclaredOnlyApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: the non-referencing page renders (boot already succeeded —
      // startServerWithSchema resolved, meaning AppSchema accepted the catalog)
      await page.goto('/orders')

      // THEN: the page renders normally; the declared-but-unreferenced catalog
      // neither blocks boot nor surfaces a validation error.
      await expect(page.locator('table, [role="grid"]')).toBeVisible()
      await expect(page.locator('body')).not.toContainText(/systemSources|system source/i)
    }
  )

  test(
    'APP-PAGES-DATA-SYSTEM-CATALOG-002: a table bound via { systemSource: "runs" } resolves to the catalog entry and fetches that endpoint',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: a table bound by NAME to the 'runs' catalog entry, and one
      // triggered run feeding the admin runs endpoint
      await startServerWithSchema(catalogApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await seedOneRun(page)

      // Records-API GETs are recorded so we can assert the binding NEVER falls
      // through to /api/tables/:t/records (it resolves to the catalog endpoint).
      const recordsHits: string[] = []
      page.on('request', (req) => {
        if (req.method() === 'GET' && /\/api\/tables\/articles\/records/.test(req.url())) {
          recordsHits.push(req.url())
        }
      })

      // WHEN: the grid mounts, the resolved source's endpoint is fetched
      const runsRequest = page.waitForRequest((req) =>
        req.url().includes('/api/admin/automations/runs')
      )
      await page.goto('/runs')
      await runsRequest
      await expect(page.getByRole('table')).toBeVisible()

      // THEN: the named reference resolved to the catalog endpoint, and the grid
      // never fell through to the DB-table records endpoint.
      expect(recordsHits).toEqual([])
      await expect(page.getByRole('columnheader', { name: 'Automatisation' })).toBeVisible()
    }
  )

  test(
    'APP-PAGES-DATA-SYSTEM-CATALOG-003: a { systemSource } reference to a source NOT in the catalog fails validation',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema }) => {
      // GIVEN/WHEN: an app whose table references the undeclared 'ghost'
      // source. AppSchema cross-validation rejects the dangling reference, so the
      // server never boots — `sovrium validate` would reject this OFFLINE.
      // THEN: starting the server rejects with the dangling-reference error.
      await expect(startServerWithSchema(unknownRefApp, { adminBootstrap: ADMIN })).rejects.toThrow(
        /system source 'ghost' which is not declared/
      )
    }
  )

  test(
    'APP-PAGES-DATA-SYSTEM-CATALOG-004: the resolved source applies its envelope config (static query) to the bound grid request',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: a table bound to the 'failed-runs' catalog entry, whose entry
      // carries a STATIC query: { status: 'failed' }
      await startServerWithSchema(catalogQueryApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: the grid mounts, the resolved source's static query is merged in
      const filteredRequest = page.waitForRequest((req) => {
        const url = req.url()
        return url.includes('/api/admin/automations/runs') && url.includes('status=failed')
      })
      await page.goto('/failed-runs')

      // THEN: the request carries the catalog entry's static query param — the
      // resolved source's envelope config drives the request exactly like inline.
      const filteredReread = await filteredRequest
      expect(filteredReread.url()).toContain('status=failed')
    }
  )

  test(
    'APP-PAGES-DATA-SYSTEM-CATALOG-005: a catalog with two same-named entries fails validation (duplicate-name reject)',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema }) => {
      // GIVEN/WHEN: a catalog declaring two entries named 'runs'. The uniqueness
      // filter rejects it at decode — a duplicate makes a reference ambiguous.
      // THEN: starting the server rejects with the uniqueness error.
      await expect(startServerWithSchema(duplicateNameApp)).rejects.toThrow(
        /System source names must be unique/
      )
    }
  )

  test(
    'APP-PAGES-DATA-SYSTEM-CATALOG-006: the inline { system: { endpoint } } form keeps working alongside a declared catalog',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: an app with a catalog AND a table using the inline
      // system binding, plus one triggered run
      await startServerWithSchema(inlineCoexistApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await seedOneRun(page)

      // WHEN: the inline-bound grid mounts
      const runsRequest = page.waitForRequest((req) =>
        req.url().includes('/api/admin/automations/runs')
      )
      await page.goto('/inline')
      await runsRequest

      // THEN: the inline form still fetches its endpoint with a catalog present —
      // the catalog and inline forms coexist, the inline path is unchanged.
      await expect(page.getByRole('table')).toBeVisible()
      await expect(page.getByRole('columnheader', { name: 'Automatisation' })).toBeVisible()
    }
  )

  // ==========================================================================
  // REGRESSION (@regression) — one optimized workflow over the named catalog,
  // run against BOTH dialects via eachDialect. One stable seeded run
  // (automationName + raw status, no dates) keeps every assertion
  // deterministic; no clock pin needed. The data steps (001/002/004/006) share ONE superset boot (no destructive
  // reused-DB schema swap); only the two reject steps reboot, and they fail at
  // DECODE before touching the DB — so both dialects run clean (no sqlite guard).
  // ==========================================================================
  eachDialect(
    'US-PAGES-DATA-COMPONENTS-DATA-BINDING-007 named-catalog regression workflow',
    (dialect) => {
      test(
        'APP-PAGES-DATA-SYSTEM-CATALOG-REGRESSION: a named-catalog workflow validates, resolves a reference to fetch its endpoint, applies the entry envelope config, rejects an unknown reference, and leaves the inline form intact',
        { tag: ['@regression', '@domain:pages'] },
        async ({ startServerWithSchema, page, signIn }) => {
          const recordsHits: string[] = []
          page.on('request', (req) => {
            if (req.method() === 'GET' && /\/api\/tables\/articles\/records/.test(req.url())) {
              recordsHits.push(req.url())
            }
          })

          await test.step('APP-PAGES-DATA-SYSTEM-CATALOG-001: a declared-but-unreferenced catalog boots alongside a DB-table page', async () => {
            await startServerWithSchema(catalogRegressionApp, {
              adminBootstrap: ADMIN,
              databaseEngine: dialect,
            })
            await signIn({ email: ADMIN.email, password: ADMIN.password })
            await seedOneRun(page)
            await page.goto('/orders')
            await expect(page.locator('table, [role="grid"]')).toBeVisible()
          })

          await test.step('APP-PAGES-DATA-SYSTEM-CATALOG-002: a { systemSource } reference resolves and fetches the catalog endpoint', async () => {
            const runsRequest = page.waitForRequest((req) =>
              req.url().includes('/api/admin/automations/runs')
            )
            await page.goto('/runs')
            await runsRequest
            await expect(page.getByRole('table')).toBeVisible()
            // The named reference never falls through to the DB-table records API.
            expect(recordsHits).toEqual([])
          })

          await test.step('APP-PAGES-DATA-SYSTEM-CATALOG-VISUAL: the catalog-resolved grid renders the endpoint row', async () => {
            // The systemSource-resolved table renders rows from the resolved
            // catalog endpoint, not from a DB table.
            await expect(
              page.locator('[data-component="data-table"]').getByText('bump-views-on-update')
            ).toBeVisible()
          })

          await test.step('APP-PAGES-DATA-SYSTEM-CATALOG-004: the resolved source applies its static query to the request', async () => {
            const filteredRequest = page.waitForRequest(
              (req) =>
                req.url().includes('/api/admin/automations/runs') &&
                req.url().includes('status=failed')
            )
            await page.goto('/failed-runs')
            await filteredRequest
          })

          await test.step('APP-PAGES-DATA-SYSTEM-CATALOG-006: the inline { system } form coexists with the catalog', async () => {
            const runsRequest = page.waitForRequest((req) =>
              req.url().includes('/api/admin/automations/runs')
            )
            await page.goto('/inline')
            await runsRequest
            await expect(page.getByRole('table')).toBeVisible()
          })

          await test.step('APP-PAGES-DATA-SYSTEM-CATALOG-003: an unknown reference is rejected at validation', async () => {
            await expect(
              startServerWithSchema(unknownRefApp, {
                adminBootstrap: ADMIN,
                databaseEngine: dialect,
              })
            ).rejects.toThrow(/system source 'ghost' which is not declared/)
          })

          await test.step('APP-PAGES-DATA-SYSTEM-CATALOG-005: a duplicate-name catalog is rejected at validation', async () => {
            await expect(
              startServerWithSchema(duplicateNameApp, { databaseEngine: dialect })
            ).rejects.toThrow(/System source names must be unique/)
          })
        }
      )
    }
  )
})
