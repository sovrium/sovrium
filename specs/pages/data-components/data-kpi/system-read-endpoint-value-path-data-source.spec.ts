/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import { waitForIslandReady } from '@/specs/fixtures/island'
import { recordTableReads, settleWidgetReads } from '@/specs/helpers/aggregate-reads'
import { recordAnswers, waitForAnswer } from '@/specs/helpers/first-answers'

test.use({ serverMode: 'inprocess' })

/**
 * E2E specs for the GENERIC `kpi` **system data-source** binding (value-path).
 *
 * Source story: docs/user-stories/as-developer/pages/data-components/data-kpi.md
 *   → US-PAGES-DATA-COMPONENTS-DATA-KPI-SYSTEM-SOURCE
 *
 * The `kpi` component binds to a DB table and rolls it up to one scalar:
 *   `dataSource: { table, view?, filter? }` (cross-validated against app.tables),
 *   then `kpiAggregate: { function, field }` names the roll-up, which the server
 *   computes in one aggregate read (`/api/tables/:t/aggregate`).
 *
 * With the DISCRIMINATED `dataSource.system` variant a `kpi` reads a single PRE-COMPUTED scalar
 * from a system read endpoint (any `/api/admin/*` or system read route) instead of aggregating a
 * table:
 *
 *   dataSource:
 *     system:
 *       endpoint: /api/admin/overview     # required — the read endpoint path
 *       valuePath: records.total          # dotted path to a scalar in the JSON envelope
 *       query: { period: 24h }            # optional STATIC query params merged into the request
 *   label: Records
 *   kpiFormat: { type: number }           # number|currency|percentage|compact|bytes
 *
 * A value-TEMPLATE alternative reads two paths from the SAME envelope and
 * interpolates `{dotted.path}` tokens into a composite "healthy/total" value:
 *
 *   dataSource:
 *     system:
 *       endpoint: /api/admin/overview
 *       valueTemplate: '{connections.healthy}/{connections.total}'
 *
 * Contract this spec locks:
 *  1. With `dataSource.system`, the KPI FETCHES `system.endpoint` (merging
 *     `system.query` static params) instead of aggregating `/api/tables/:t/records`,
 *     reads the scalar at `valuePath`, formats it via `kpiFormat`, and renders the
 *     KpiCard (label over value). `dataSource.table` is NOT required and the
 *     `app.tables` cross-validation is SKIPPED for a system source.
 *  2. `kpiFormat.type: 'bytes'` formats a byte count to compact human
 *     units on a known input.
 *  3. `valueTemplate` interpolates `{dotted.path}` tokens from the same fetched
 *     envelope into the rendered value.
 *  4. The KPI degrades CALMLY on a fetch failure or a missing path: the label renders with a
 *    neutral value, NOT a raw error region (as on the DB-table path — see
 *    `kpi-on-public-pages-anonymous-visitors.spec.ts`).
 *  5. The normal `{ table }` + `kpiAggregate` DB-table binding takes its figure from the table's
 *    server-side aggregate read.
 *
 * The system source is exercised against the REAL admin overview
 * read endpoint `GET /api/admin/overview` (envelope:
 * `{ records:{total}, submissions:{total}, runs:{recent,successRate},
 *    users:{total}, storage:{totalBytes}, connections:{total,healthy} }`),
 * on an auth-enabled app where an admin is signed in. App shape + seeding mirror
 * `specs/admin/dashboard/overview.spec.ts` (buildOverviewApp + admin bootstrap).
 */

const ADMIN = { email: 'admin@example.com', password: 'AdminPass123!', name: 'KPI System Admin' }

/**
 * An auth-enabled app whose dashboard page renders KPI tiles bound to the admin
 * overview SYSTEM endpoint via `dataSource.system`. The KPI columns/value-paths
 * describe the ENDPOINT envelope shape, NOT a declared table — so `app.tables`
 * cross-validation must be skipped for them. The app still declares a `contacts`
 * table so seeded records move `records.total` on the overview endpoint, proving
 * the KPI reads a live pre-computed scalar (NOT a table aggregation).
 *
 * Tile inventory on `/dashboard`:
 *  - "Records"     → valuePath records.total          (number format)
 *  - "Users"       → valuePath users.total            (number format)
 *  - "Storage"     → valuePath storage.totalBytes     (bytes format)
 *  - "Connections" → valueTemplate {healthy}/{total}  (template interpolation)
 */
const kpiSystemApp = {
  name: 'kpi-system-source-app',
  auth: { strategies: [{ type: 'emailAndPassword' }] as const },
  tables: [
    {
      name: 'contacts',
      fields: [{ name: 'name', type: 'single-line-text' as const, required: true }],
    },
  ],
  pages: [
    {
      id: '1',
      name: 'dashboard',
      path: '/dashboard',
      components: [
        {
          // Records tile — read the pre-computed scalar at records.total.
          type: 'kpi',
          label: 'Records',
          dataSource: {
            system: {
              endpoint: '/api/admin/overview',
              valuePath: 'records.total',
            },
          },
          kpiFormat: { type: 'number' },
          icon: 'database',
        },
        {
          // Users tile — read users.total from the SAME endpoint shape.
          type: 'kpi',
          label: 'Users',
          dataSource: {
            system: {
              endpoint: '/api/admin/overview',
              valuePath: 'users.total',
            },
          },
          kpiFormat: { type: 'number' },
          icon: 'users',
        },
        {
          // Storage tile — read storage.totalBytes and format it with the `bytes` format type
          // (compact human units).
          type: 'kpi',
          label: 'Storage',
          dataSource: {
            system: {
              endpoint: '/api/admin/overview',
              valuePath: 'storage.totalBytes',
            },
          },
          kpiFormat: { type: 'bytes' },
          icon: 'hard-drive',
        },
        {
          // Connections tile — a composite "healthy/total" value via valueTemplate,
          // interpolating two dotted paths from the SAME fetched envelope.
          type: 'kpi',
          label: 'Connections',
          dataSource: {
            system: {
              endpoint: '/api/admin/overview',
              valueTemplate: '{connections.healthy}/{connections.total}',
            },
          },
          kpiFormat: { type: 'number' },
          icon: 'plug',
        },
      ],
    },
  ],
} as const

/**
 * A second system-source page whose KPI carries a STATIC `query: { period: '24h' }`,
 * to lock the `system.query` merge behavior independent of the value-path surface.
 * It reads `runs.recent` so the configured static param rides along on the request.
 */
const kpiSystemQueryApp = {
  name: 'kpi-system-source-query-app',
  auth: { strategies: [{ type: 'emailAndPassword' }] as const },
  tables: kpiSystemApp.tables,
  pages: [
    {
      id: '1',
      name: 'runs-dashboard',
      path: '/runs-dashboard',
      components: [
        {
          type: 'kpi',
          label: 'Runs (24h)',
          dataSource: {
            system: {
              endpoint: '/api/admin/overview',
              valuePath: 'runs.recent',
              query: { period: '24h' },
            },
          },
          kpiFormat: { type: 'number' },
        },
      ],
    },
  ],
} as const

/**
 * A system-source page whose KPI points at a path that does NOT exist in the
 * envelope (`records.bogusMissingKey`). The KPI must degrade calmly — render the
 * label with a neutral value — rather than replace the card with an error region.
 */
const kpiSystemMissingPathApp = {
  name: 'kpi-system-source-missing-path-app',
  auth: { strategies: [{ type: 'emailAndPassword' }] as const },
  tables: kpiSystemApp.tables,
  pages: [
    {
      id: '1',
      name: 'broken-dashboard',
      path: '/broken-dashboard',
      components: [
        {
          type: 'kpi',
          label: 'Missing Metric',
          dataSource: {
            system: {
              endpoint: '/api/admin/overview',
              valuePath: 'records.bogusMissingKey',
            },
          },
          kpiFormat: { type: 'number' },
        },
      ],
    },
  ],
} as const

/**
 * The DB-table binding — declared alongside the system source to prove the `{ table }` +
 * `kpiAggregate` path reads its figure from the table's server-side aggregate endpoint (regression
 * guard for the discriminated union). Sum of completed order amounts.
 */
const dbAggregateApp = {
  name: 'kpi-db-aggregate-app',
  auth: { strategies: [{ type: 'emailAndPassword' }] as const },
  tables: [
    {
      name: 'orders',
      fields: [
        { name: 'amount', type: 'number' as const },
        { name: 'status', type: 'single-select' as const, options: ['pending', 'completed'] },
      ],
    },
  ],
  pages: [
    {
      id: '1',
      name: 'sales',
      path: '/sales',
      components: [
        {
          type: 'kpi',
          label: 'Completed Revenue',
          dataSource: {
            table: 'orders',
            filter: [{ field: 'status', operator: 'eq', value: 'completed' }],
          },
          kpiAggregate: { function: 'sum', field: 'amount' },
          kpiFormat: { type: 'currency', options: { currency: 'USD' } },
        },
      ],
    },
  ],
} as const

/**
 * The DB-aggregate app used INSIDE the collective regression. The harness keys
 * per-test DB reuse on `testInfo` (NOT on the app), so the regression's earlier
 * steps boot `kpiSystemApp` (which owns a `contacts` table) against the SAME
 * reused database. A subsequent boot of the bare `dbAggregateApp` (orders-only)
 * would ask the migrator to DROP `contacts` — a destructive op the schema
 * initializer rejects, crashing the boot. So the regression variant is
 * schema-ADDITIVE: it carries `contacts` forward alongside `orders`, making the
 * reused-DB migration a pure ADD (create `orders`) with no destructive drop.
 * The standalone APP-PAGES-KPI-SYSTEM-006 test still boots the bare
 * `dbAggregateApp` on its OWN fresh DB to prove the DB binding in isolation.
 */
const dbAggregateRegressionApp = {
  name: dbAggregateApp.name,
  auth: dbAggregateApp.auth,
  tables: [...kpiSystemApp.tables, ...dbAggregateApp.tables],
  pages: dbAggregateApp.pages,
} as const

/**
 * The four `/dashboard` tiles of `kpiSystemApp`, each polling its system read every second
 * (`system.pollIntervalMs: 1000`, the key every other system read takes: declaring it is what makes
 * the read poll). One second keeps a spec that waits for a re-read short; the shared-read rule is
 * the same at any interval.
 */
const POLL_MS = 1000

const kpiSystemPollingApp = {
  ...kpiSystemApp,
  name: 'kpi-system-source-polling-app',
  pages: [
    {
      ...kpiSystemApp.pages[0],
      components: kpiSystemApp.pages[0].components.map((tile) => ({
        ...tile,
        dataSource: {
          system: { ...tile.dataSource.system, pollIntervalMs: POLL_MS },
        },
      })),
    },
  ],
} as const

test.describe('US-PAGES-DATA-COMPONENTS-DATA-KPI-SYSTEM-SOURCE: generic system value-path binding for kpi', () => {
  // ==========================================================================
  // 1) Validation + fetch + value-path: read a pre-computed scalar, skip
  //    app.tables cross-validation, and never aggregate a table.
  // ==========================================================================
  test(
    'APP-PAGES-KPI-SYSTEM-001: a system-source KPI (no dataSource.table) boots successfully — app.tables cross-validation is skipped',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: a dashboard of KPI tiles bound to the system endpoint via
      // `dataSource.system` — NONE declares a `dataSource.table`. For a DB-table
      // source the missing table would fail validation; for a system source the
      // table cross-check must be skipped entirely.
      await startServerWithSchema(kpiSystemApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: the page renders (boot already succeeded — startServerWithSchema
      // resolved, meaning AppSchema validation passed for the system source).
      await page.goto('/dashboard')

      // THEN: the KPI tiles render and no validation error is surfaced — the
      // value-path-shaped binding is accepted with no declared table.
      await expect(page.locator('[data-component="kpi"]').first()).toBeVisible()
      await expect(page.getByText('Records', { exact: true })).toBeVisible()
      await expect(page.locator('body')).not.toContainText(/not found in table|table .* not found/i)
    }
  )

  test(
    'APP-PAGES-KPI-SYSTEM-002: the KPI fetches dataSource.system.endpoint and reads the scalar at valuePath (never aggregates /api/tables/:t/records)',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: a signed-in admin (admin bootstrap creates exactly one user, so
      // `users.total` has a known baseline of 1) and two seeded contacts records,
      // so the pre-computed `records.total` on the endpoint is exactly 2.
      await startServerWithSchema(kpiSystemApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      const first = await page.request.post('/api/tables/contacts/records', {
        data: { name: 'Alice Anderson' },
      })
      expect([200, 201]).toContain(first.status())
      const second = await page.request.post('/api/tables/contacts/records', {
        data: { name: 'Bob Brown' },
      })
      expect([200, 201]).toContain(second.status())

      // Record every records-API GET so we can assert it is NEVER issued for a
      // system source (the KPI must not fall through to the table aggregate read).
      const recordsHits: string[] = []
      page.on('request', (req) => {
        if (req.method() === 'GET' && /\/api\/tables\/contacts\/records/.test(req.url())) {
          recordsHits.push(req.url())
        }
      })

      // WHEN: the dashboard mounts, the KPI tiles read the system endpoint. The
      // answer reaches them in the page's data block (read by the server as the
      // reader) or, without one, from the browser after load: the same read.
      const overviewAnswer = waitForAnswer(page, '/api/admin/overview')
      await page.goto('/dashboard')
      expect((await overviewAnswer).status).toBe(200)

      // THEN: the Records tile renders the pre-computed scalar (records.total = 2),
      // the Users tile renders users.total = 1, and NO records-API GET was issued
      // (the KPI read the endpoint scalar, it did not aggregate the table).
      const recordsTile = page
        .locator('[data-component="kpi"]')
        .filter({ hasText: 'Records' })
        .first()
      await expect(recordsTile.locator('[data-role="kpi-value"]')).toHaveText('2')
      const usersTile = page.locator('[data-component="kpi"]').filter({ hasText: 'Users' }).first()
      await expect(usersTile.locator('[data-role="kpi-value"]')).toHaveText('1')
      expect(recordsHits).toEqual([])
    }
  )

  test(
    'APP-PAGES-KPI-SYSTEM-003: dataSource.system.query static params are merged into the endpoint request',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: a system-source KPI with a static `query: { period: '24h' }`.
      await startServerWithSchema(kpiSystemQueryApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: the KPI mounts, the configured static param must ride along on its
      // read of the system endpoint, whichever door carried the answer (the
      // page's data block, keyed by that read, or the browser's own request).
      const overviewAnswer = waitForAnswer(page, '/api/admin/overview')
      await page.goto('/runs-dashboard')

      // THEN: the read carries the configured static query param.
      expect((await overviewAnswer).query['period']).toBe('24h')
    }
  )

  // ==========================================================================
  // 2) The `bytes` format type.
  // ==========================================================================
  test(
    'APP-PAGES-KPI-SYSTEM-004: kpiFormat.type "bytes" formats a system byte-count scalar into compact human units',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: a signed-in admin and the Storage tile bound to storage.totalBytes
      // with the `bytes` format. On a cold app with no buckets/files the
      // overview reports storage.totalBytes = 0, which `bytes` must render as a
      // human "0 B"-style value (a compact byte unit), NOT a raw "0" or an error.
      await startServerWithSchema(kpiSystemApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: the dashboard renders the Storage tile.
      await page.goto('/dashboard')
      const storageTile = page
        .locator('[data-component="kpi"]')
        .filter({ hasText: 'Storage' })
        .first()
      await expect(storageTile).toBeVisible()

      // THEN: the value is rendered as a compact byte quantity — a number followed
      // by a byte unit token (e.g. "0 B", "1.5 KB", or the storage-byte convention).
      // The contract is: the configured `bytes` format produces a unit-suffixed
      // human string, never a bare digit count and never a raw byte integer.
      const storageValue = storageTile.locator('[data-role="kpi-value"]')
      await expect(storageValue).toHaveText(/^\d[\d.,]*\s?(B|KB|MB|GB|o|Ko|Mo|Go)$/)
    }
  )

  // ==========================================================================
  // 3) valueTemplate interpolation.
  // ==========================================================================
  test(
    'APP-PAGES-KPI-SYSTEM-005: valueTemplate interpolates {dotted.path} tokens from the fetched envelope into a composite value',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: a signed-in admin and the Connections tile whose value is a
      // `valueTemplate: '{connections.healthy}/{connections.total}'`. On an app
      // with no `system.connections` configured the overview reports
      // connections = { total: 0, healthy: 0 } (and healthy <= total holds), so the
      // interpolated composite value must render as "0/0".
      await startServerWithSchema(kpiSystemApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: the dashboard renders the Connections tile.
      await page.goto('/dashboard')
      const connectionsTile = page
        .locator('[data-component="kpi"]')
        .filter({ hasText: 'Connections' })
        .first()
      await expect(connectionsTile).toBeVisible()

      // THEN: both dotted paths are interpolated from the SAME envelope into one
      // composite "healthy/total" value — "0/0" on the cold app.
      await expect(connectionsTile.locator('[data-role="kpi-value"]')).toHaveText('0/0')
    }
  )

  // ==========================================================================
  // 4) Graceful degradation on a missing path / failed fetch.
  // ==========================================================================
  test(
    'APP-PAGES-KPI-SYSTEM-006: a missing valuePath degrades calmly — the label renders with a neutral value, not a raw error region',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: a system-source KPI pointing at `records.bogusMissingKey`, which is
      // NOT present in the overview envelope.
      await startServerWithSchema(kpiSystemMissingPathApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: the dashboard renders the broken tile.
      await page.goto('/broken-dashboard')
      const tile = page.locator('[data-component="kpi"]').first()
      await expect(tile).toBeVisible()

      // THEN: the card still paints its server-known label with a neutral value — it is NOT
      // replaced by a raw error region (as on the DB-table path). The neutral value is the
      // conventional em-dash placeholder; no "Failed to load" error string appears.
      await expect(page.getByText('Missing Metric', { exact: true })).toBeVisible()
      await expect(tile.locator('[data-role="kpi-value"]')).toHaveText('—')
      await expect(tile).not.toContainText(/Failed to load|Error|undefined|NaN/i)
    }
  )

  test(
    'APP-PAGES-KPI-SYSTEM-007: an anonymous visitor on a public system-source KPI degrades to label + neutral value (no error region)',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: the system-source dashboard on an auth-enabled app, loaded by an
      // ANONYMOUS visitor (no sign-in). `/api/admin/overview` is admin-gated, so
      // the system fetch is denied (404 anti-enumeration / 401), exactly the way
      // an anonymous record read is denied on the DB-table path.
      await startServerWithSchema(kpiSystemApp, { adminBootstrap: ADMIN })

      // WHEN: the anonymous visitor opens the dashboard.
      await page.goto('/dashboard')
      const recordsTile = page
        .locator('[data-component="kpi"]')
        .filter({ hasText: 'Records' })
        .first()
      await expect(recordsTile).toBeVisible()

      // THEN: the label is server-rendered and the value degrades to the neutral
      // placeholder — the denied admin fetch must NOT replace the card with a raw
      // error region (same contract as the table path).
      await expect(page.getByText('Records', { exact: true })).toBeVisible()
      await expect(recordsTile.locator('[data-role="kpi-value"]')).toHaveText('—')
      await expect(recordsTile).not.toContainText(/Failed to load|Unauthorized|401|404|Error/i)
    }
  )

  // ==========================================================================
  // 5) The DB-table + kpiAggregate binding (union regression).
  // ==========================================================================
  test(
    'APP-PAGES-KPI-SYSTEM-008: the existing dataSource.table + kpiAggregate binding still reads its figure from one server-side aggregate read (union regression)',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, signIn, executeQuery }) => {
      // GIVEN: an app whose KPI uses the `{ table }` + `kpiAggregate`
      // binding (sum of completed order amounts), with seeded orders.
      await startServerWithSchema(dbAggregateApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await executeQuery([
        "INSERT INTO orders (amount, status) VALUES (500, 'completed')",
        "INSERT INTO orders (amount, status) VALUES (750, 'completed')",
        "INSERT INTO orders (amount, status) VALUES (999, 'pending')",
      ])

      // WHEN: the KPI loads. The table binding takes its figure from the
      // table's aggregate read (DEC-265), never from a system endpoint and never
      // from the rows: the server reads it to draw the figure, and the browser
      // reads it again only when the drawn figure is not fresh. Every read of
      // the table the browser sends, by either door, is recorded.
      const ordersReads = recordTableReads(page, 'orders')
      await page.goto('/sales')

      // THEN: the card sums only completed orders ($1,250) — the pending $999 is excluded.
      const kpiCard = page.locator('[data-component="kpi"]').first()
      await expect(kpiCard).toContainText(/\$[\d,]*1[,.]?250/)
      await expect(kpiCard).not.toContainText('999')

      // AND: once the tile has mounted, any read of the table it sent was the
      // aggregate read, at most once, never a page of rows
      await waitForIslandReady(page)
      await settleWidgetReads(page)
      expect(ordersReads.filter((path) => path !== '/api/tables/orders/aggregate')).toEqual([])
      expect(ordersReads.length).toBeLessThanOrEqual(1)
    }
  )

  // ==========================================================================
  // 4) One read per endpoint, per page.
  //
  // The system-value hook keys its fetch on the endpoint + static query only,
  // precisely so tiles on one endpoint share ONE request. Each `kpi` tile is its
  // own island, so that holds only because every island on the page shares one
  // query cache.
  // ==========================================================================
  test(
    'APP-PAGES-KPI-SYSTEM-009: several KPI tiles on one page reading the same system endpoint cost exactly one read of it, and every tile still renders its own value from that one answer',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: four tiles on /dashboard, all reading /api/admin/overview, and
      // two seeded contacts so the Records tile has a non-trivial figure
      await startServerWithSchema(kpiSystemApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      for (const name of ['Alice Anderson', 'Bob Brown']) {
        const created = await page.request.post('/api/tables/contacts/records', {
          data: { name },
        })
        expect([200, 201]).toContain(created.status())
      }

      // Count every answer of the shared endpoint the page receives from here
      // on, by any door: an entry of the page's data block, or a browser read.
      const overviewAnswers = recordAnswers(page, (path) => path === '/api/admin/overview')

      // WHEN: the dashboard loads and every tile has settled on its value
      await page.goto('/dashboard')
      const tileValue = (label: string) =>
        page
          .locator('[data-component="kpi"]')
          .filter({ hasText: label })
          .first()
          .locator('[data-role="kpi-value"]')
      await expect(tileValue('Records')).toHaveText('2')
      await expect(tileValue('Users')).toHaveText('1')
      await expect(tileValue('Storage')).toHaveText(/^\d[\d.,]*\s?(B|KB|MB|GB|o|Ko|Mo|Go)$/)
      await expect(tileValue('Connections')).toHaveText('0/0')

      // THEN: the four tiles were answered by exactly ONE read between them
      const answers = await overviewAnswers.answers()
      expect(
        answers.map((answer) => answer.door),
        `${answers.length} reads of /api/admin/overview for four tiles`
      ).toHaveLength(1)
    }
  )

  // ==========================================================================
  // 5) A tile that keeps itself current. The keys are on KpiSystemSourceSchema: `pollIntervalMs`
  // re-reads the endpoint on the interval, and `realtime` is refused at load.
  // ==========================================================================
  test(
    'APP-PAGES-KPI-SYSTEM-010: with a pollIntervalMs, a system-source tile re-reads its endpoint on that interval and shows a figure that changed after the page loaded, with no reload, while four tiles on one endpoint still cost one request per read',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: the four /dashboard tiles polling /api/admin/overview every
      // second, two contacts, and the dashboard settled on its first figures
      await startServerWithSchema(kpiSystemPollingApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      for (const name of ['Alice Anderson', 'Bob Brown']) {
        const created = await page.request.post('/api/tables/contacts/records', {
          data: { name },
        })
        expect([200, 201]).toContain(created.status())
      }
      const overviewHits: number[] = []
      page.on('request', (req) => {
        if (req.method() === 'GET' && new URL(req.url()).pathname === '/api/admin/overview') {
          overviewHits.push(Date.now())
        }
      })
      await page.goto('/dashboard')
      const records = page
        .locator('[data-component="kpi"]')
        .filter({ hasText: 'Records' })
        .first()
        .locator('[data-role="kpi-value"]')
      await expect(records).toHaveText('2')
      // A mark on this document: a reload would wipe it
      await page.evaluate(() => {
        ;(window as unknown as { dashboardStillOpen?: boolean }).dashboardStillOpen = true
      })

      // WHEN: a third contact is created after the page loaded
      const third = await page.request.post('/api/tables/contacts/records', {
        data: { name: 'Chloé Carpentier' },
      })
      expect([200, 201]).toContain(third.status())

      // THEN: the Records tile reads 3 within a few intervals, the page never reloaded
      await expect(records).toHaveText('3', { timeout: 10 * POLL_MS })
      expect(
        await page.evaluate(
          () => (window as unknown as { dashboardStillOpen?: boolean }).dashboardStillOpen === true
        )
      ).toBe(true)

      // AND: over five more seconds the four tiles kept sharing one read per
      // interval: about one request a second between them, never one per tile
      // (four tiles each polling alone would send about twenty)
      const before = overviewHits.length
      await page.waitForTimeout(5 * POLL_MS)
      const polled = overviewHits.length - before
      expect(polled, `${polled} reads of /api/admin/overview in 5 s`).toBeGreaterThanOrEqual(3)
      expect(polled, `${polled} reads of /api/admin/overview in 5 s`).toBeLessThanOrEqual(8)
    }
  )

  // ==========================================================================
  // REGRESSION (@regression) — one optimized workflow over the system source.
  // ==========================================================================
  test(
    'APP-PAGES-KPI-SYSTEM-REGRESSION: a system-source KPI validates, fetches its endpoint, reads valuePath + bytes + valueTemplate, degrades calmly on a missing path, and leaves the DB-aggregate binding intact',
    { tag: ['@regression', '@domain:pages'] },
    async ({ startServerWithSchema, page, signIn, executeQuery }) => {
      const recordsHits: string[] = []
      page.on('request', (req) => {
        if (req.method() === 'GET' && /\/api\/tables\/contacts\/records/.test(req.url())) {
          recordsHits.push(req.url())
        }
      })

      await test.step('APP-PAGES-KPI-SYSTEM-001: boot a system source (no dataSource.table, table cross-validation skipped)', async () => {
        await startServerWithSchema(kpiSystemApp, { adminBootstrap: ADMIN })
        await signIn({ email: ADMIN.email, password: ADMIN.password })
        const first = await page.request.post('/api/tables/contacts/records', {
          data: { name: 'Alice Anderson' },
        })
        expect([200, 201]).toContain(first.status())
        const second = await page.request.post('/api/tables/contacts/records', {
          data: { name: 'Bob Brown' },
        })
        expect([200, 201]).toContain(second.status())
      })

      await test.step('APP-PAGES-KPI-SYSTEM-002: the KPI fetches the system endpoint and reads valuePath (never aggregates the table)', async () => {
        const overviewAnswer = waitForAnswer(page, '/api/admin/overview')
        await page.goto('/dashboard')
        expect((await overviewAnswer).status).toBe(200)
        const recordsTile = page
          .locator('[data-component="kpi"]')
          .filter({ hasText: 'Records' })
          .first()
        await expect(recordsTile.locator('[data-role="kpi-value"]')).toHaveText('2')
        const usersTile = page
          .locator('[data-component="kpi"]')
          .filter({ hasText: 'Users' })
          .first()
        await expect(usersTile.locator('[data-role="kpi-value"]')).toHaveText('1')
        expect(recordsHits).toEqual([])
        await expect(page.locator('body')).not.toContainText(/table .* not found/i)
      })

      await test.step('APP-PAGES-KPI-SYSTEM-004: the bytes format renders storage.totalBytes as a compact byte unit', async () => {
        const storageValue = page
          .locator('[data-component="kpi"]')
          .filter({ hasText: 'Storage' })
          .first()
          .locator('[data-role="kpi-value"]')
        await expect(storageValue).toHaveText(/^\d[\d.,]*\s?(B|KB|MB|GB|o|Ko|Mo|Go)$/)
      })

      await test.step('APP-PAGES-KPI-SYSTEM-005: valueTemplate interpolates {healthy}/{total} into one composite value', async () => {
        await expect(
          page
            .locator('[data-component="kpi"]')
            .filter({ hasText: 'Connections' })
            .first()
            .locator('[data-role="kpi-value"]')
        ).toHaveText('0/0')
      })

      await test.step('APP-PAGES-KPI-SYSTEM-007: an anonymous visitor on the public system-source KPI degrades to label + neutral value (no error region)', async () => {
        // Reuse the running kpiSystemApp dashboard, then DROP the admin session so the
        // admin-gated overview fetch is denied (404/401) — the same graceful-degrade
        // contract the dedicated @spec asserts for an anonymous visitor.
        await page.context().clearCookies()
        await page.goto('/dashboard')
        const recordsTile = page
          .locator('[data-component="kpi"]')
          .filter({ hasText: 'Records' })
          .first()
        await expect(recordsTile).toBeVisible()
        await expect(recordsTile.locator('[data-role="kpi-value"]')).toHaveText('—')
        await expect(recordsTile).not.toContainText(/Failed to load|Unauthorized|401|404|Error/i)
      })

      await test.step('APP-PAGES-KPI-SYSTEM-003: a static system.query is merged into the endpoint request', async () => {
        await startServerWithSchema(kpiSystemQueryApp, { adminBootstrap: ADMIN })
        await signIn({ email: ADMIN.email, password: ADMIN.password })
        const overviewAnswer = waitForAnswer(page, '/api/admin/overview')
        await page.goto('/runs-dashboard')
        expect((await overviewAnswer).query['period']).toBe('24h')
      })

      await test.step('APP-PAGES-KPI-SYSTEM-006: a missing valuePath degrades to label + neutral value (no error region)', async () => {
        await startServerWithSchema(kpiSystemMissingPathApp, { adminBootstrap: ADMIN })
        await signIn({ email: ADMIN.email, password: ADMIN.password })
        await page.goto('/broken-dashboard')
        const tile = page.locator('[data-component="kpi"]').first()
        await expect(page.getByText('Missing Metric', { exact: true })).toBeVisible()
        await expect(tile.locator('[data-role="kpi-value"]')).toHaveText('—')
        await expect(tile).not.toContainText(/Failed to load|Error|undefined|NaN/i)
      })

      await test.step('APP-PAGES-KPI-SYSTEM-008: the DB-table + kpiAggregate binding still reads its figure from one server-side aggregate read', async () => {
        // Schema-additive variant (contacts + orders) so the reused-DB boot is a
        // non-destructive ADD — see dbAggregateRegressionApp rationale above.
        await startServerWithSchema(dbAggregateRegressionApp, { adminBootstrap: ADMIN })
        await signIn({ email: ADMIN.email, password: ADMIN.password })
        await executeQuery([
          "INSERT INTO orders (amount, status) VALUES (500, 'completed')",
          "INSERT INTO orders (amount, status) VALUES (750, 'completed')",
          "INSERT INTO orders (amount, status) VALUES (999, 'pending')",
        ])
        // The table binding takes its figure from the table's aggregate read
        // (DEC-265), drawn by the server or read again by the browser
        const ordersReads = recordTableReads(page, 'orders')
        await page.goto('/sales')
        const kpiCard = page.locator('[data-component="kpi"]').first()
        await expect(kpiCard).toContainText(/\$[\d,]*1[,.]?250/)
        await expect(kpiCard).not.toContainText('999')
        await waitForIslandReady(page)
        await settleWidgetReads(page)
        expect(ordersReads.filter((path) => path !== '/api/tables/orders/aggregate')).toEqual([])
        expect(ordersReads.length).toBeLessThanOrEqual(1)
      })

      {
        await test.step('APP-PAGES-KPI-SYSTEM-REGRESSION-2: four tiles over one endpoint share a single read and each shows its own figure — APP-PAGES-KPI-SYSTEM-009: four tiles on one endpoint cost one read and each renders its value', async () => {
          await startServerWithSchema(kpiSystemApp, { freshDatabase: true, adminBootstrap: ADMIN })
          await signIn({ email: ADMIN.email, password: ADMIN.password })
          const created = await page.request.post('/api/tables/contacts/records', {
            data: { name: 'Alice Anderson' },
          })
          expect([200, 201]).toContain(created.status())

          const overviewAnswers = recordAnswers(page, (path) => path === '/api/admin/overview')
          await page.goto('/dashboard')
          const tileValue = (label: string) =>
            page
              .locator('[data-component="kpi"]')
              .filter({ hasText: label })
              .first()
              .locator('[data-role="kpi-value"]')
          await expect(tileValue('Records')).toHaveText('1')
          await expect(tileValue('Users')).toHaveText('1')
          await expect(tileValue('Connections')).toHaveText('0/0')
          expect(await overviewAnswers.answers()).toHaveLength(1)
        })
      }

      await test.step('APP-PAGES-KPI-SYSTEM-010: with a pollIntervalMs the tiles re-read their endpoint on the interval, show a figure that changed after load without a reload, and still share one read per interval', async () => {
        await startServerWithSchema(kpiSystemPollingApp, {
          freshDatabase: true,
          adminBootstrap: ADMIN,
        })
        await signIn({ email: ADMIN.email, password: ADMIN.password })
        const created = await page.request.post('/api/tables/contacts/records', {
          data: { name: 'Alice Anderson' },
        })
        expect([200, 201]).toContain(created.status())
        const polledHits: number[] = []
        page.on('request', (req) => {
          if (req.method() === 'GET' && new URL(req.url()).pathname === '/api/admin/overview') {
            polledHits.push(Date.now())
          }
        })
        await page.goto('/dashboard')
        const records = page
          .locator('[data-component="kpi"]')
          .filter({ hasText: 'Records' })
          .first()
          .locator('[data-role="kpi-value"]')
        await expect(records).toHaveText('1')
        await page.evaluate(() => {
          ;(window as unknown as { dashboardStillOpen?: boolean }).dashboardStillOpen = true
        })
        const second = await page.request.post('/api/tables/contacts/records', {
          data: { name: 'Bob Brown' },
        })
        expect([200, 201]).toContain(second.status())
        await expect(records).toHaveText('2', { timeout: 10 * POLL_MS })
        expect(
          await page.evaluate(
            () =>
              (window as unknown as { dashboardStillOpen?: boolean }).dashboardStillOpen === true
          )
        ).toBe(true)
        const before = polledHits.length
        await page.waitForTimeout(5 * POLL_MS)
        const polled = polledHits.length - before
        expect(polled, `${polled} reads of /api/admin/overview in 5 s`).toBeGreaterThanOrEqual(3)
        expect(polled, `${polled} reads of /api/admin/overview in 5 s`).toBeLessThanOrEqual(8)
      })
    }
  )
})
