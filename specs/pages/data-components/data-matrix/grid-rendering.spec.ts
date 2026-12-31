/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * E2E specs for the `matrix` component's GRID — the axes, their grouping and
 * their order.
 *
 * Source story: docs/user-stories/as-developer/pages/data-components/data-matrix.md
 * Schema: src/domain/models/app/pages/components/component-types/data/matrix/
 * Wire:   src/domain/models/api/admin/organisation/graph.ts
 *
 * `matrix-graph-resolver.ts` reads the bound envelope on the render path and `matrix-component.tsx`
 * draws it, both server-side.
 *
 * ─── WHY THE NODE IDS ARE READ RATHER THAN WRITTEN ─────────────────────────
 *
 * `[data-matrix-cell]` is keyed by node id, and those ids are the graph
 * projection's own (`table:invoices`, `role:engineer`). Hard-coding them would
 * make every assertion here fail the day that projection renames one, for a
 * reason having nothing to do with the grid. So each test READS the graph
 * first, finds the node by its `kind` + `label`, and locates the cell by the id
 * the endpoint actually published. The read answering 200 is also a positive
 * control on every test in this file: an assertion about a grid drawn from a
 * graph means nothing if no graph was served.
 *
 * Every structural check below is a role or a `data-testid` locator rather than a screenshot: a
 * picture of a grid of marks cannot say which mark sits at which intersection.
 */

import { decodeOrThrow } from '@/domain/kernel/config-parsing/decode'
import { adminOrganisationGraphResponseSchema } from '@/domain/models/api/admin/organisation/graph'
import { test, expect } from '@/specs/fixtures'
import { expectTokenBound } from '@/specs/fixtures/token-contract'
import type { AdminOrganisationGraphResponse } from '@/domain/models/api/admin/organisation/graph'
import type { APIRequestContext, Page } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

const ADMIN = { email: 'admin@example.com', password: 'AdminPass123!', name: 'Matrix Admin' }
const MEMBER = { email: 'member@example.com', password: 'MemberPass123!', name: 'Matrix Member' }

const GRAPH_ENDPOINT = '/api/admin/organisation/graph'

/**
 * The matrix declaration of an Organisation page, written out once.
 *
 * `sortDirection: 'desc'` puts the MOST privileged role first, and it is the reason a bare `sortBy`
 * is not enough: ascending would put `viewer` before `owner`, which reads as a ladder upside down.
 */
const MATRIX_COMPONENT = {
  type: 'matrix' as const,
  props: { id: 'org-matrix' },
  dataSource: { system: { endpoint: GRAPH_ENDPOINT } },
  rows: { kinds: ['table', 'page', 'form', 'bucket', 'agent-resource'], groupBy: 'family' },
  columns: { kinds: ['role', 'team', 'open'], sortBy: 'level', sortDirection: 'desc' as const },
  cell: { from: 'edges', kind: 'grant', glyph: 'quadrant' as const, opsField: 'ops' },
  label: 'Who can do what to what',
  emptyMessage: 'No grants declared.',
}

/**
 * An instance whose graph has something of every shape the axes admit.
 *
 * `invoices` carries all four table permissions for one role, so its grant
 * folds to `RCUD`; `uploads` carries download + upload, which fold to `RW`;
 * `brochure` is a page, and a page's single grant is `R`. Two roles at
 * different levels are what makes the DESCENDING order assertion mean
 * something — on one role, "sorted" is true of every implementation.
 */
const buildOrganisationApp = (component: Record<string, unknown> = MATRIX_COMPONENT) => ({
  name: 'matrix-grid-app',
  auth: {
    strategies: [{ type: 'emailAndPassword' }] as const,
    roles: [
      { name: 'engineer', level: 80 },
      { name: 'sales-rep', level: 40 },
    ],
    groups: [{ name: 'sales' }],
  },
  tables: [
    {
      id: 1,
      name: 'invoices',
      permissions: {
        read: ['engineer'],
        create: ['engineer'],
        update: ['engineer'],
        delete: ['engineer'],
      },
      fields: [{ id: 1, name: 'reference', type: 'single-line-text' as const, required: true }],
    },
  ],
  buckets: [{ name: 'uploads', permissions: { download: ['engineer'], upload: ['engineer'] } }],
  pages: [
    {
      id: 'brochure',
      name: 'brochure',
      path: '/brochure',
      access: { require: ['sales-rep'] as readonly string[] },
      meta: { lang: 'en-US', title: 'Brochure', description: 'A page with one grant' },
      components: [{ type: 'text' as const, element: 'p' as const, content: 'Brochure' }],
    },
    {
      id: 'organisation',
      name: 'organisation',
      path: '/organisation',
      meta: { lang: 'en-US', title: 'Organisation', description: 'Who can do what to what' },
      components: [component],
    },
  ],
})

/**
 * Read the graph, assert it answered, and decode it.
 *
 * The `expect` PREFIX IS LOAD-BEARING: `check-progress.ts` flags a non-`.fixme()` `@spec` test
 * whose body contains no literal `expect(`, and a helper named `readGraph` would hide the status
 * assertion from that scan.
 */
const expectGraphRead = async (
  request: APIRequestContext
): Promise<AdminOrganisationGraphResponse> => {
  const response = await request.get(GRAPH_ENDPOINT)
  expect(response.status()).toBe(200)
  return decodeOrThrow(adminOrganisationGraphResponseSchema)(await response.json())
}

/**
 * The id the endpoint published for the one node of this kind with this label.
 * A label is the name the app's readers know: a role or team that declares no
 * `label` reads as its name made readable (`sales-rep` → « Sales rep »).
 */
const expectNodeId = (
  graph: AdminOrganisationGraphResponse,
  kind: string,
  label: string
): string => {
  const node = graph.nodes.find((candidate) => candidate.kind === kind && candidate.label === label)
  expect(node, `graph has a ${kind} node labelled ${label}`).toBeDefined()
  return node?.id ?? ''
}

test.describe('US-PAGES-DATA-COMPONENTS-DATA-MATRIX-GRID-RENDERING: a matrix crosses two sets of graph nodes into a grouped, ordered grid', () => {
  test(
    'APP-PAGES-MATRIX-001: a matrix renders its grid in the first response, mounting no island',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: an admin signed in to an app whose Organisation page declares a
      // matrix bound to the shipped graph read
      await startServerWithSchema(buildOrganisationApp(), { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: they open the page
      const response = await page.goto('/organisation')

      // THEN: the grid is in the FIRST response body, not fetched after it.
      // Asserted on the raw HTML rather than on the DOM, because a locator
      // cannot tell server-rendered markup from markup an island mounted a
      // moment later — which is the whole distinction this test exists for.
      const html = (await response?.text()) ?? ''
      expect(html).toContain('data-matrix-grid')
      expect(html).toContain('data-matrix-twin')

      // AND: nothing is registered to hydrate. A matrix that shipped an island
      // would still LOOK right here while costing every visitor its bundle.
      expect(html).not.toContain('data-island="matrix"')
      await expect(page.locator('[data-component-type="matrix"]')).toBeVisible()
      await expect(page.locator('[data-component-type="matrix"] [data-island]')).toHaveCount(0)
    }
  )

  test(
    'APP-PAGES-MATRIX-002: rows.kinds admits exactly the declared node kinds as rows',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: a matrix whose rows admit the five resource kinds and nothing else
      await startServerWithSchema(buildOrganisationApp(), { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      const graph = await expectGraphRead(page.request)

      // WHEN: the page renders
      await page.goto('/organisation')

      // THEN: the declared resources ARE rows, addressed by the id the endpoint
      // published for each
      const invoices = expectNodeId(graph, 'table', 'invoices')
      const uploads = expectNodeId(graph, 'bucket', 'uploads')
      await expect(page.locator(`[data-matrix-row="${invoices}"]`)).toBeVisible()
      await expect(page.locator(`[data-matrix-row="${uploads}"]`)).toHaveCount(1)
      await expect(page.locator(`[data-matrix-row="${invoices}"]`)).toHaveText(/invoices/)

      // AND: a node of an UNDECLARED kind is not a row. The `role` nodes are
      // the columns of this very grid, so finding one on the row axis would
      // mean `kinds` filtered nothing at all — the control that makes the
      // positive assertion above non-vacuous.
      const engineer = expectNodeId(graph, 'role', 'Engineer')
      await expect(page.locator(`[data-matrix-row="${engineer}"]`)).toHaveCount(0)
    }
  )

  test(
    'APP-PAGES-MATRIX-003: columns.kinds admits exactly the declared node kinds as columns',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: a matrix whose columns admit roles, teams and the open rung
      await startServerWithSchema(buildOrganisationApp(), { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      const graph = await expectGraphRead(page.request)

      // WHEN: the page renders
      await page.goto('/organisation')

      // THEN: both roles and the declared group are columns
      const engineer = expectNodeId(graph, 'role', 'Engineer')
      const salesRep = expectNodeId(graph, 'role', 'Sales rep')
      const salesTeam = expectNodeId(graph, 'team', 'Sales')
      await expect(page.locator(`[data-matrix-column="${engineer}"]`)).toBeVisible()
      await expect(page.locator(`[data-matrix-column="${salesRep}"]`)).toBeVisible()
      await expect(page.locator(`[data-matrix-column="${salesTeam}"]`)).toBeVisible()

      // AND: a resource is not a column. Same control as the row axis, in the
      // other direction — the two assertions together prove `kinds` is read on
      // BOTH axes rather than on one and ignored on the other.
      const invoices = expectNodeId(graph, 'table', 'invoices')
      await expect(page.locator(`[data-matrix-column="${invoices}"]`)).toHaveCount(0)
    }
  )

  test(
    'APP-PAGES-MATRIX-004: rows.groupBy bands the rows by a node field',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: rows grouped by `family` — a field of the BOUND GRAPH's nodes,
      // which is why the schema key is an open string and not an enum
      await startServerWithSchema(buildOrganisationApp(), { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      const graph = await expectGraphRead(page.request)

      // WHEN: the page renders
      await page.goto('/organisation')

      // THEN: one band per distinct family the graph actually returned — the
      // count is READ rather than written, so the assertion survives a config
      // that gains a resource
      const families = new Set(
        graph.nodes.flatMap((node) => (node.family === undefined ? [] : [node.family]))
      )
      expect(families.size).toBeGreaterThan(1)
      await expect(page.locator('[data-matrix-row-group]')).toHaveCount(families.size)

      // AND: the band HOLDS its rows rather than merely sitting above them, so
      // a screen reader and a re-order both keep the grouping
      const invoices = expectNodeId(graph, 'table', 'invoices')
      await expect(
        page.locator(`[data-matrix-row-group="tables"] [data-matrix-row="${invoices}"]`)
      ).toHaveCount(1)
    }
  )

  test(
    'APP-PAGES-MATRIX-005: columns.sortBy with sortDirection desc orders the columns most-privileged first',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: two roles at different levels — 80 and 40 — and a column axis
      // declaring `sortBy: level`, `sortDirection: desc`
      await startServerWithSchema(buildOrganisationApp(), { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      const graph = await expectGraphRead(page.request)

      // WHEN: the page renders
      await page.goto('/organisation')

      // THEN: the role columns appear in DESCENDING level order. Asserted by
      // comparing the drawn order against the order the levels dictate, rather
      // than against a written list: a hard-coded `['engineer', 'sales-rep']`
      // would also pass on a renderer that ignored `sortBy` entirely and
      // happened to emit source order.
      const drawn = await page
        .locator('[data-matrix-column]')
        .evaluateAll((elements) =>
          elements.map((element) => element.getAttribute('data-matrix-column') ?? '')
        )
      const levelled = graph.nodes
        .filter((node) => node.kind === 'role' && node.level !== undefined)
        .toSorted((left, right) => (right.level ?? 0) - (left.level ?? 0))
        .map((node) => node.id)
      expect(levelled.length).toBeGreaterThan(1)
      expect(drawn.filter((id) => levelled.includes(id))).toEqual(levelled)

      // AND: the open rung is LAST — it ranks on no ladder, so it cannot sort
      // among the levelled columns and must not be dropped either
      const openNode = graph.nodes.find((node) => node.kind === 'open')
      if (openNode !== undefined) {
        expect(drawn.at(-1)).toBe(openNode.id)
      }
      expect(drawn.length).toBeGreaterThanOrEqual(levelled.length)
    }
  )

  test(
    'APP-PAGES-MATRIX-006: the render-path read carries the caller’s own credentials',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, signIn, signUp }) => {
      // GIVEN: the same page, and a signed-in MEMBER rather than an admin. The
      // bound endpoint is admin-tier and answers 404 to everybody else (S1
      // anti-enumeration), so a member's render has no graph to draw.
      await startServerWithSchema(buildOrganisationApp(), { adminBootstrap: ADMIN })
      await signUp({ email: MEMBER.email, password: MEMBER.password, name: MEMBER.name })
      await signIn({ email: MEMBER.email, password: MEMBER.password })

      // WHEN: the member opens the page
      await page.goto('/organisation')

      // THEN: no grid. The read ran as THEM, was refused, and the component
      // says so rather than drawing somebody else's configuration.
      await expect(page.locator('[data-matrix-grid]')).toHaveCount(0)
      await expect(page.locator('[data-matrix-degraded]')).toBeVisible()

      // AND: the positive control in the SAME test — the admin on the same
      // server gets the grid. Without it, a matrix that rendered nothing for
      // anybody would pass the assertions above.
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await page.goto('/organisation')
      await expect(page.locator('[data-matrix-grid]')).toBeVisible()
    }
  )

  // ==========================================================================
  // APP-PAGES-MATRIX-027 — `columns.groupBy` bands the column axis
  //
  // `MatrixAxisSchema` is ONE type for both axes, so `rows` and `columns` each accept `groupBy`,
  // and each draws its bands: a `columns.groupBy` that decoded, booted and drew nothing would be a
  // silent no-op.
  //
  // ─── WHY THIS IS A RENDERER CRITERION AND NOT A SCHEMA REFUSAL ─────────────
  //
  // Allowing `groupBy` on `rows` alone would make the two axes different for a renderer's sake
  // rather than for anything true about an axis. The band is its own element,
  // `data-matrix-column-group`, with its own criterion.
  //
  // ─── WHAT IT GROUPS BY, AND WHY NOT `family` ──────────────────────────────
  //
  // `family` is published on resource nodes ONLY, and resources are this grid's ROWS. The column
  // axis holds `role`, `team` and `open` nodes, whose one shared field is `kind` — which is a node
  // field like any other, so it is a legitimate `groupBy` target and the one that actually bands
  // this graph.
  // ==========================================================================
  test(
    'APP-PAGES-MATRIX-027: columns.groupBy bands the column axis by a node field',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: the same grid, with its COLUMN axis asking to be banded by the
      // node field the three column kinds share
      await startServerWithSchema(
        buildOrganisationApp({
          ...MATRIX_COMPONENT,
          columns: { kinds: ['role', 'team', 'open'], groupBy: 'kind' },
        }),
        { adminBootstrap: ADMIN }
      )
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      const graph = await expectGraphRead(page.request)

      // WHEN: the page renders
      await page.goto('/organisation')

      // The positive control the whole file rests on: the grid drew at all. A
      // count of bands on a page with no grid would be zero for the wrong reason.
      await expect(page.locator('[data-matrix-grid]')).toBeVisible()

      // THEN: one band per distinct kind the graph actually put on the column
      // axis. READ rather than written, exactly as `-004` reads its families:
      // a hard-coded 3 would fail the day this app gains a second team.
      const columnKinds = new Set(
        graph.nodes
          .filter((node) => ['role', 'team', 'open'].includes(node.kind))
          .map((node) => node.kind)
      )
      expect(columnKinds.size).toBeGreaterThan(1)
      await expect(page.locator('[data-matrix-column-group]')).toHaveCount(columnKinds.size)

      // AND: a band HOLDS its columns rather than merely sitting above them —
      // the same clause `-004` asserts on the row axis, and the reason the
      // grouping survives a re-order or a screen reader.
      const engineer = expectNodeId(graph, 'role', 'Engineer')
      await expect(
        page.locator(`[data-matrix-column-group="role"] [data-matrix-column="${engineer}"]`)
      ).toHaveCount(1)

      // AND: the ROW axis is untouched. `rows.groupBy: family` still bands the
      // rows, so a fix that made the renderer symmetric by moving the grouping
      // from one axis to the other would not pass here.
      await expect(page.locator('[data-matrix-row-group]').first()).toBeVisible()
    }
  )

  test(
    'APP-PAGES-MATRIX-GRID-REGRESSION: an operator opens the page and reads a grouped, ordered grid of their own configuration',
    { tag: ['@regression', '@domain:pages'] },
    async ({ page, startServerWithSchema, signIn, signUp }) => {
      // GIVEN: the Organisation page of an instance with two roles, a team, a
      // CRUD table, a bucket and a one-grant page
      await startServerWithSchema(buildOrganisationApp(), { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      const graph = await expectGraphRead(page.request)

      await test.step('APP-PAGES-MATRIX-001: the grid ships in the first response, with no island', async () => {
        const response = await page.goto('/organisation')
        const html = (await response?.text()) ?? ''
        expect(html).toContain('data-matrix-grid')
        expect(html).not.toContain('data-island="matrix"')
      })

      await test.step('APP-PAGES-MATRIX-002: resources are rows, grant sources are not', async () => {
        const invoices = expectNodeId(graph, 'table', 'invoices')
        const engineer = expectNodeId(graph, 'role', 'Engineer')
        await expect(page.locator(`[data-matrix-row="${invoices}"]`)).toBeVisible()
        await expect(page.locator(`[data-matrix-row="${engineer}"]`)).toHaveCount(0)
      })

      await test.step('APP-PAGES-MATRIX-003: grant sources are columns, resources are not', async () => {
        const engineer = expectNodeId(graph, 'role', 'Engineer')
        const invoices = expectNodeId(graph, 'table', 'invoices')
        await expect(page.locator(`[data-matrix-column="${engineer}"]`)).toBeVisible()
        await expect(page.locator(`[data-matrix-column="${invoices}"]`)).toHaveCount(0)
      })

      await test.step('APP-PAGES-MATRIX-004: the rows are banded by family', async () => {
        const families = new Set(
          graph.nodes.flatMap((node) => (node.family === undefined ? [] : [node.family]))
        )
        await expect(page.locator('[data-matrix-row-group]')).toHaveCount(families.size)
      })

      await test.step('APP-PAGES-MATRIX-005: the role columns descend by level', async () => {
        const drawn = await page
          .locator('[data-matrix-column]')
          .evaluateAll((elements) =>
            elements.map((element) => element.getAttribute('data-matrix-column') ?? '')
          )
        const levelled = graph.nodes
          .filter((node) => node.kind === 'role' && node.level !== undefined)
          .toSorted((left, right) => (right.level ?? 0) - (left.level ?? 0))
          .map((node) => node.id)
        expect(drawn.filter((id) => levelled.includes(id))).toEqual(levelled)
      })

      await test.step('APP-PAGES-MATRIX-006: a member gets no grid, the admin still does', async () => {
        await signUp({ email: MEMBER.email, password: MEMBER.password, name: MEMBER.name })
        await signIn({ email: MEMBER.email, password: MEMBER.password })
        await page.goto('/organisation')
        await expect(page.locator('[data-matrix-grid]')).toHaveCount(0)

        await signIn({ email: ADMIN.email, password: ADMIN.password })
        await page.goto('/organisation')
        await expect(page.locator('[data-matrix-grid]')).toBeVisible()
      })

      // LAST, because it re-boots: every step above reads the default board,
      // which declares no `columns.groupBy`.
      await test.step('APP-PAGES-MATRIX-027: the same board bands its COLUMN axis when asked to', async () => {
        await startServerWithSchema(
          buildOrganisationApp({
            ...MATRIX_COMPONENT,
            columns: { kinds: ['role', 'team', 'open'], groupBy: 'kind' },
          }),
          { adminBootstrap: ADMIN }
        )
        await signIn({ email: ADMIN.email, password: ADMIN.password })
        const banded = await expectGraphRead(page.request)
        await page.goto('/organisation')
        await expect(page.locator('[data-matrix-grid]')).toBeVisible()

        // Read rather than written: a hard-coded count would fail the day this
        // app gains a second team.
        const columnKinds = new Set(
          banded.nodes
            .filter((node) => ['role', 'team', 'open'].includes(node.kind))
            .map((node) => node.kind)
        )
        expect(columnKinds.size).toBeGreaterThan(1)
        await expect(page.locator('[data-matrix-column-group]')).toHaveCount(columnKinds.size)

        // A band HOLDS its columns rather than merely sitting above them, and
        // the ROW axis is untouched — so a renderer made symmetric by moving the
        // grouping from one axis to the other would not pass here.
        const engineer = expectNodeId(banded, 'role', 'Engineer')
        await expect(
          page.locator(`[data-matrix-column-group="role"] [data-matrix-column="${engineer}"]`)
        ).toHaveCount(1)
        await expect(page.locator('[data-matrix-row-group]').first()).toBeVisible()
      })

      await test.step('APP-PAGES-MATRIX-030: on a phone the corner and the row names stay opaque', async () => {
        await page.setViewportSize({ width: 390, height: 844 })
        await page.goto('/organisation')
        await expect(page.locator('[data-matrix-column-group]').first()).toBeAttached()
        await expectPinnedPartsOpaque(page, 'light')
        await page.setViewportSize({ width: 1280, height: 720 })
      })

      await test.step("APP-PAGES-MATRIX-028: the grid's parts carry shadcn/ui's Table names", async () => {
        await page.goto('/organisation')
        const grid = page.locator('[data-matrix-grid][data-slot="table"]')
        await expect(grid).toHaveCount(1)
        await expect(grid.locator('[data-slot="table-header"]')).toHaveCount(1)
        await expect(grid.locator('[data-matrix-row][data-slot="table-row"]').first()).toBeVisible()
        await expect(
          grid.locator('[data-matrix-cell][data-slot="table-cell"]').first()
        ).toBeVisible()
      })

      await test.step('APP-PAGES-MATRIX-029: an empty cell shows a muted em dash', async () => {
        const empty = page.locator('[data-matrix-cell]:not([data-matrix-glyph])').first()
        await expect(empty).toHaveText('—')
        await expectTokenBound(empty, 'color', MATRIX_MUTED_FOREGROUND)
      })
    }
  )
})

// ============================================================================
// The grid on the shadcn/ui anatomy (APP-PAGES-MATRIX-028, -029)
// ============================================================================

/** The muted ink, `--color-*` theme variable first and the shadcn variable as fallback. */
const MATRIX_MUTED_FOREGROUND = ['--color-muted-foreground', '--muted-foreground'] as const

test.describe('US-PAGES-DATA-COMPONENTS-DATA-MATRIX-GRID-RENDERING: the shadcn/ui anatomy', () => {
  test(
    "APP-PAGES-MATRIX-028: should name the grid's parts as shadcn/ui's Table does, and draw a band's name as a muted caption row",
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: the Organisation page of an instance with two roles, a table,
      // a bucket and a one-grant page, its rows banded by family
      await startServerWithSchema(buildOrganisationApp(), { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: an admin opens it
      await page.goto('/organisation')

      // THEN: the grid is a table, its column strip the table header
      const grid = page.locator('[data-matrix-grid]')
      await expect(grid).toHaveAttribute('data-slot', 'table')
      await expect(grid.locator('[data-slot="table-header"]')).toHaveCount(1)

      // AND: every row, column heading and cell carries its Table part
      const rows = grid.locator('[data-matrix-row]')
      await expect.poll(() => rows.count()).toBeGreaterThan(0)
      await expect(grid.locator('[data-matrix-row][data-slot="table-row"]')).toHaveCount(
        await rows.count()
      )
      const columns = grid.locator('[data-matrix-column]')
      await expect(grid.locator('[data-matrix-column][data-slot="table-head"]')).toHaveCount(
        await columns.count()
      )
      const cells = grid.locator('[data-matrix-cell]')
      await expect(grid.locator('[data-matrix-cell][data-slot="table-cell"]')).toHaveCount(
        await cells.count()
      )

      // AND: a band's name is a caption row in the muted foreground
      const band = grid.locator('[data-matrix-row-group] [data-slot="matrix-band"]').first()
      await expect(band).toBeVisible()
      await expectTokenBound(band, 'color', MATRIX_MUTED_FOREGROUND)
    }
  )

  test(
    "APP-PAGES-MATRIX-029: should draw an empty cell as a muted em dash and a populated cell's glyph without one",
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: the Organisation page, where the brochure page is granted to the
      // sales role only, so its row holds one populated cell and empty ones
      await startServerWithSchema(buildOrganisationApp(), { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: an admin opens it
      await page.goto('/organisation')
      const populated = page.locator('[data-matrix-cell][data-matrix-glyph]').first()
      const empty = page.locator('[data-matrix-cell]:not([data-matrix-glyph])').first()
      await expect(populated).toBeVisible()

      // THEN: an empty intersection shows an em dash in the muted foreground
      await expect(empty).toHaveText('—')
      await expectTokenBound(empty, 'color', MATRIX_MUTED_FOREGROUND)

      // AND: a populated cell shows its glyph and no dash
      await expect(populated).not.toContainText('—')
    }
  )

  // ── On a phone the pinned corner and row names are opaque ──
  //
  // While the matrix scrolls sideways at 390 px, no column name shows through its sticky corner
  // (DEC-1812 point 5).

  test(
    'APP-PAGES-MATRIX-030: should keep the header corner and the row names opaque, in the page background of either scheme, while the matrix scrolls sideways on a phone',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: the Organisation page with its column axis banded by kind, so
      // band captions ride the header strip as well as the column names
      await startServerWithSchema(
        buildOrganisationApp({
          ...MATRIX_COMPONENT,
          columns: { kinds: ['role', 'team', 'open'], groupBy: 'kind' },
        }),
        { adminBootstrap: ADMIN }
      )
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      for (const scheme of ['light', 'dark'] as const) {
        // WHEN: an admin opens it on a 390 px phone, in each scheme
        await page.setViewportSize({ width: 390, height: 844 })
        await page.emulateMedia({ colorScheme: scheme })
        await page.goto('/organisation')
        await expect(page.locator('[data-matrix-column-group]').first()).toBeAttached()

        // THEN: at every sideways position, whatever has scrolled under the
        // corner and the row names is covered by them
        await expectPinnedPartsOpaque(page, scheme)
      }
    }
  )
})

/**
 * Scroll the matrix sideways step by step and read what is on top of every
 * point of its pinned parts (the header corner and each row name): only the
 * part itself, or what it holds. Positive controls first: the matrix overflows
 * its box, and at the furthest step a column name lies under the corner, so
 * "nothing shows through" is about something that could.
 */
const expectPinnedPartsOpaque = async (page: Page, scheme: 'light' | 'dark'): Promise<void> => {
  const reading = await page.evaluate(() => {
    const grid = document.querySelector<HTMLElement>('[data-matrix-grid]')
    const scroller = grid?.parentElement
    const corner = grid?.querySelector<HTMLElement>('[data-slot="table-header"] > div')
    if (!grid || !scroller || !corner) return undefined
    const pinned = [
      corner,
      ...Array.from(grid.querySelectorAll<HTMLElement>('[data-matrix-row-head]')),
    ]
    const overflow = scroller.scrollWidth - scroller.clientWidth
    const showing: string[] = []
    // What lies on top of each sampled point of one pinned part, when it is not the part.
    const showingThrough = (part: HTMLElement, left: number): void => {
      const box = part.getBoundingClientRect()
      for (let x = box.left + 2; x < box.right - 1; x += 6)
        for (let y = box.top + 2; y < box.bottom - 1; y += 4) {
          const top = document.elementFromPoint(x, y)
          if (top && top !== part && !part.contains(top))
            showing.push(`${(top.textContent ?? '').trim().slice(0, 24)} at ${left}px`)
        }
    }
    const positions = [0.15, 0.35, 0.6, 1].map((share) => Math.round(overflow * share))
    for (const left of positions) {
      scroller.scrollLeft = left
      for (const part of pinned) showingThrough(part, left)
    }
    const cornerBox = corner.getBoundingClientRect()
    const underCorner = Array.from(
      grid.querySelectorAll<HTMLElement>('[data-matrix-column], [data-slot="matrix-band"]')
    ).some((head) => head.getBoundingClientRect().left < cornerBox.right - 8)
    return {
      overflow,
      underCorner,
      showing: Array.from(new Set(showing)),
      corner: window.getComputedStyle(corner).backgroundColor,
      rowName: window.getComputedStyle(pinned[pinned.length - 1] ?? corner).backgroundColor,
      page: window.getComputedStyle(document.body).backgroundColor,
    }
  })
  expect(reading, 'the matrix drew no grid').toBeDefined()
  expect(reading!.overflow, 'the matrix does not overflow its box').toBeGreaterThan(100)
  expect(reading!.underCorner, 'no column has scrolled under the corner').toBe(true)
  expect(reading!.showing, `text showing through the pinned parts (${scheme})`).toEqual([])
  expect(reading!.corner, `the corner is not the page background (${scheme})`).toBe(reading!.page)
  expect(reading!.rowName, `a row name is not the page background (${scheme})`).toBe(reading!.page)
}
