/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * E2E specs for what fills a `matrix` intersection.
 *
 * Source story: docs/user-stories/as-developer/pages/data-components/data-matrix.md
 * Schema: src/domain/models/app/pages/components/component-types/data/matrix/schema.ts
 *
 * The ladder below is the one `matrix-projection.ts` implements, and `-011` is the pin on it.
 *
 * ─── ONE DECLARED GLYPH, SEVERAL DRAWN ────────────────────────────────────
 *
 * `cell.glyph` is ONE value and a real grid draws more than one, because the
 * glyph follows the OPS SHAPE rather than a per-row setting. `-011` is the
 * pin on the resolution the schema states: `glyph` names the PRIMARY, a cell
 * whose ops it cannot express degrades to `ops-label`, and a cell with no ops
 * at all renders `filled`. Whoever changes that rule has to change this test,
 * which is the point of writing it down twice.
 *
 * ─── WHERE THE OPS COME FROM ───────────────────────────────────────────────
 *
 * Not fabricated — DECLARED, and folded by the projection
 * (`organisation-graph-projection.ts`):
 *
 *   - a table with read/create/update/delete for one role  -> `RCUD`
 *   - a bucket with download + upload for one role         -> `RW`
 *   - a page, whose single grant is a read                 -> `R`
 *
 * So the three rungs of the ladder are reachable from CONFIG, and a test that
 * asserts `ops-label` for the bucket is asserting something the endpoint really
 * emits rather than something this file arranged.
 */

import { decodeOrThrow } from '@/domain/kernel/config-parsing/decode'
import { adminOrganisationGraphResponseSchema } from '@/domain/models/api/admin/organisation/graph'
import { test, expect } from '@/specs/fixtures'
import type { AdminOrganisationGraphResponse } from '@/domain/models/api/admin/organisation/graph'
import type { APIRequestContext } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

const ADMIN = { email: 'admin@example.com', password: 'AdminPass123!', name: 'Matrix Admin' }

const GRAPH_ENDPOINT = '/api/admin/organisation/graph'

const ROW_KINDS = ['table', 'page', 'form', 'bucket', 'agent-resource']
const COLUMN_KINDS = ['role', 'team', 'open']

/** The matrix under test, with only its `cell` block varying per scenario. */
const matrixWith = (cell: Record<string, unknown>) => ({
  type: 'matrix' as const,
  props: { id: 'org-matrix' },
  dataSource: { system: { endpoint: GRAPH_ENDPOINT } },
  rows: { kinds: ROW_KINDS, groupBy: 'family' },
  columns: { kinds: COLUMN_KINDS, sortBy: 'level', sortDirection: 'desc' as const },
  cell,
  label: 'Who can do what to what',
  emptyMessage: 'No grants declared.',
})

/**
 * An instance carrying one grant of each ops shape, plus an OPEN-RUNG grant so
 * the flag has something true to mark.
 *
 * `companies` is `read: 'all'` — the open rung — which is what makes `-012`
 * non-vacuous: a flag assertion on a grid where nothing is flagged passes
 * against a renderer that never reads the flag field at all.
 */
const buildApp = (cell: Record<string, unknown>) => ({
  name: 'matrix-glyph-app',
  auth: {
    strategies: [{ type: 'emailAndPassword' }] as const,
    roles: [
      { name: 'engineer', level: 80 },
      { name: 'sales-rep', level: 40 },
    ],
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
    {
      id: 2,
      name: 'companies',
      permissions: { read: 'all' as const },
      fields: [{ id: 1, name: 'name', type: 'single-line-text' as const, required: true }],
    },
  ],
  buckets: [{ name: 'uploads', permissions: { download: ['engineer'], upload: ['engineer'] } }],
  pages: [
    {
      id: 'organisation',
      name: 'organisation',
      path: '/organisation',
      meta: { lang: 'en-US', title: 'Organisation', description: 'Who can do what to what' },
      components: [matrixWith(cell)],
    },
  ],
})

/** The graph the grid is drawn from — and the positive control on every test here. */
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

/** The one cell at this intersection, addressed by the ids the endpoint published. */
const cellAt = (rowId: string, columnId: string): string =>
  `[data-matrix-cell="${rowId}:${columnId}"]`

test.describe('US-PAGES-DATA-COMPONENTS-DATA-MATRIX-CELL-GLYPHS: a cell is drawn by the shape of its ops, degrading rather than dropping them', () => {
  test(
    'APP-PAGES-MATRIX-007: cell.kind admits only matching edges, leaving every other intersection empty',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: a matrix whose cells are `grant` edges only
      await startServerWithSchema(
        buildApp({ from: 'edges', kind: 'grant', glyph: 'quadrant', opsField: 'ops' }),
        { adminBootstrap: ADMIN }
      )
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      const graph = await expectGraphRead(page.request)

      // WHEN: the page renders
      await page.goto('/organisation')

      // THEN: the intersection carrying a grant is POPULATED
      const invoices = expectNodeId(graph, 'table', 'invoices')
      const engineer = expectNodeId(graph, 'role', 'Engineer')
      await expect(page.locator(`${cellAt(invoices, engineer)}[data-matrix-glyph]`)).toHaveCount(1)

      // AND: an intersection with no grant between them EXISTS as a cell and
      // carries no glyph. Both halves matter: a missing cell would collapse the
      // grid's geometry, and a glyph here would claim a permission nobody
      // granted. `sales-rep` holds nothing on `invoices` in this config.
      const salesRep = expectNodeId(graph, 'role', 'Sales rep')
      await expect(page.locator(cellAt(invoices, salesRep))).toHaveCount(1)
      await expect(page.locator(`${cellAt(invoices, salesRep)}[data-matrix-glyph]`)).toHaveCount(0)
    }
  )

  test(
    'APP-PAGES-MATRIX-008: glyph quadrant draws the four-corner mark for an RCUD grant',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: `invoices` grants read, create, update and delete to `engineer`,
      // which the projection folds to the four-letter `RCUD`
      await startServerWithSchema(
        buildApp({ from: 'edges', kind: 'grant', glyph: 'quadrant', opsField: 'ops' }),
        { adminBootstrap: ADMIN }
      )
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      const graph = await expectGraphRead(page.request)

      // The ops the wire actually carries, read rather than assumed — if the
      // projection ever folds these differently, this test says so instead of
      // asserting a glyph for a permission that no longer exists.
      const invoices = expectNodeId(graph, 'table', 'invoices')
      const engineer = expectNodeId(graph, 'role', 'Engineer')
      const grant = graph.edges.find(
        (edge) => edge.kind === 'grant' && edge.from === engineer && edge.to === invoices
      )
      expect(grant?.ops).toBe('RCUD')

      // WHEN: the page renders
      await page.goto('/organisation')

      // THEN: the cell is drawn as a quadrant and prints the letters it drew
      await expect(page.locator(cellAt(invoices, engineer))).toHaveAttribute(
        'data-matrix-glyph',
        'quadrant'
      )
      await expect(page.locator(cellAt(invoices, engineer))).toHaveAttribute(
        'data-matrix-ops',
        'RCUD'
      )
    }
  )

  test(
    'APP-PAGES-MATRIX-009: glyph filled draws a solid mark and claims nothing about the operations',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: the same grants, declared `filled` — the author wants to show
      // WHETHER a grant exists and not what it permits
      await startServerWithSchema(
        buildApp({ from: 'edges', kind: 'grant', glyph: 'filled', opsField: 'ops' }),
        { adminBootstrap: ADMIN }
      )
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      const graph = await expectGraphRead(page.request)

      // WHEN: the page renders
      await page.goto('/organisation')

      // THEN: the four-letter grant is a solid mark. `filled` can express ANY
      // ops shape — it claims nothing — so the ladder never fires for it, which
      // is why the RCUD cell that draws a quadrant next door draws solid here.
      const invoices = expectNodeId(graph, 'table', 'invoices')
      const engineer = expectNodeId(graph, 'role', 'Engineer')
      await expect(page.locator(cellAt(invoices, engineer))).toHaveAttribute(
        'data-matrix-glyph',
        'filled'
      )
    }
  )

  test(
    'APP-PAGES-MATRIX-010: glyph ops-label prints the ops letters verbatim',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: the same grants, declared `ops-label`
      await startServerWithSchema(
        buildApp({ from: 'edges', kind: 'grant', glyph: 'ops-label', opsField: 'ops' }),
        { adminBootstrap: ADMIN }
      )
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      const graph = await expectGraphRead(page.request)

      // WHEN: the page renders
      await page.goto('/organisation')

      // THEN: the cell carries the letters as TEXT, not only as an attribute —
      // a `data-matrix-ops` with an empty cell body would satisfy a structural
      // check while printing nothing a reader can see
      const uploads = expectNodeId(graph, 'bucket', 'uploads')
      const engineer = expectNodeId(graph, 'role', 'Engineer')
      await expect(page.locator(cellAt(uploads, engineer))).toHaveAttribute(
        'data-matrix-glyph',
        'ops-label'
      )
      await expect(page.locator(cellAt(uploads, engineer))).toHaveText(/RW/)
    }
  )

  test(
    'APP-PAGES-MATRIX-011: a declared quadrant degrades to the letters, and to a filled mark, rather than losing them',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: ONE grid declaring `quadrant`, over grants of two different ops
      // shapes — `RCUD` on the table and `RW` on the bucket
      await startServerWithSchema(
        buildApp({ from: 'edges', kind: 'grant', glyph: 'quadrant', opsField: 'ops' }),
        { adminBootstrap: ADMIN }
      )
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      const graph = await expectGraphRead(page.request)
      const invoices = expectNodeId(graph, 'table', 'invoices')
      const uploads = expectNodeId(graph, 'bucket', 'uploads')
      const engineer = expectNodeId(graph, 'role', 'Engineer')

      // WHEN: the page renders
      await page.goto('/organisation')

      // THEN rung 1: the shape the declared glyph CAN express is drawn in it
      await expect(page.locator(cellAt(invoices, engineer))).toHaveAttribute(
        'data-matrix-glyph',
        'quadrant'
      )

      // AND rung 2: `RW` has no four corners to sit in, so the same grid prints
      // the letters instead. Dropping them would make an `RW` grant and an `AI`
      // grant the same mark, which is the information loss this rung exists to
      // prevent — and it is why the two cells below must NOT agree.
      await expect(page.locator(cellAt(uploads, engineer))).toHaveAttribute(
        'data-matrix-glyph',
        'ops-label'
      )
      await expect(page.locator(cellAt(uploads, engineer))).toHaveText(/RW/)

      // AND rung 3: with no ops field named at all, nothing has letters to
      // print, and every populated cell falls to a solid mark. Asserted on a
      // SECOND boot of the same instance so the only thing that changed is the
      // config key under test.
      await startServerWithSchema(buildApp({ from: 'edges', kind: 'grant', glyph: 'quadrant' }), {
        adminBootstrap: ADMIN,
      })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await page.goto('/organisation')
      await expect(page.locator(cellAt(invoices, engineer))).toHaveAttribute(
        'data-matrix-glyph',
        'filled'
      )
      await expect(page.locator(cellAt(invoices, engineer))).toHaveCount(1)
    }
  )

  test(
    'APP-PAGES-MATRIX-012: cell.flag marks exactly the cells whose flag field is true',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: a flag naming the wire's `viaOpenRung`, and a config where
      // `companies` is `read: 'all'` so the open rung really is in play
      await startServerWithSchema(
        buildApp({
          from: 'edges',
          kind: 'grant',
          glyph: 'quadrant',
          opsField: 'ops',
          flag: { field: 'viaOpenRung', label: 'granted through the open rung' },
        }),
        { adminBootstrap: ADMIN }
      )
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      const graph = await expectGraphRead(page.request)

      // The wire's own answer, read first: which cells SHOULD be marked. A test
      // that wrote this list by hand would be asserting its own assumption.
      const flagged = graph.edges.filter((edge) => edge.viaOpenRung === true)
      expect(flagged.length).toBeGreaterThan(0)

      // WHEN: the page renders
      await page.goto('/organisation')

      // THEN: every open-rung grant is marked
      for (const edge of flagged) {
        await expect(
          page.locator(`${cellAt(edge.to, edge.from)}[data-matrix-flagged="true"]`)
        ).toHaveCount(1)
      }

      // AND: a NAMED grant is not. The control that keeps the loop above from
      // passing against a renderer that marks every populated cell.
      const invoices = expectNodeId(graph, 'table', 'invoices')
      const engineer = expectNodeId(graph, 'role', 'Engineer')
      await expect(
        page.locator(`${cellAt(invoices, engineer)}[data-matrix-flagged="true"]`)
      ).toHaveCount(0)

      // AND: the total marked on screen equals the total the wire flags —
      // neither over- nor under-marked
      await expect(page.locator('[data-matrix-flagged="true"]')).toHaveCount(flagged.length)
    }
  )

  test(
    'APP-PAGES-MATRIX-GLYPH-REGRESSION: one grid draws quadrants, letters and filled marks side by side, and flags the open-rung cells',
    { tag: ['@regression', '@domain:pages'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: one instance whose grants have three different ops shapes, and a
      // flag on the open rung
      const cell = {
        from: 'edges',
        kind: 'grant',
        glyph: 'quadrant',
        opsField: 'ops',
        flag: { field: 'viaOpenRung', label: 'granted through the open rung' },
      }
      await startServerWithSchema(buildApp(cell), { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      const graph = await expectGraphRead(page.request)
      const invoices = expectNodeId(graph, 'table', 'invoices')
      const uploads = expectNodeId(graph, 'bucket', 'uploads')
      const engineer = expectNodeId(graph, 'role', 'Engineer')
      const salesRep = expectNodeId(graph, 'role', 'Sales rep')
      await page.goto('/organisation')

      await test.step('APP-PAGES-MATRIX-007: only grants fill a cell', async () => {
        await expect(page.locator(`${cellAt(invoices, engineer)}[data-matrix-glyph]`)).toHaveCount(
          1
        )
        await expect(page.locator(`${cellAt(invoices, salesRep)}[data-matrix-glyph]`)).toHaveCount(
          0
        )
      })

      await test.step('APP-PAGES-MATRIX-008: an RCUD grant draws a quadrant', async () => {
        await expect(page.locator(cellAt(invoices, engineer))).toHaveAttribute(
          'data-matrix-glyph',
          'quadrant'
        )
      })

      await test.step('APP-PAGES-MATRIX-011: an RW grant degrades to the letters in the SAME grid', async () => {
        await expect(page.locator(cellAt(uploads, engineer))).toHaveAttribute(
          'data-matrix-glyph',
          'ops-label'
        )
        await expect(page.locator(cellAt(uploads, engineer))).toHaveText(/RW/)
      })

      await test.step('APP-PAGES-MATRIX-012: the open-rung grants are marked and the named ones are not', async () => {
        const flagged = graph.edges.filter((edge) => edge.viaOpenRung === true)
        await expect(page.locator('[data-matrix-flagged="true"]')).toHaveCount(flagged.length)
        await expect(
          page.locator(`${cellAt(invoices, engineer)}[data-matrix-flagged="true"]`)
        ).toHaveCount(0)
      })

      await test.step('APP-PAGES-MATRIX-009 and APP-PAGES-MATRIX-010: the same grants redraw as solid marks and as letters', async () => {
        await startServerWithSchema(buildApp({ ...cell, glyph: 'filled' }), {
          adminBootstrap: ADMIN,
        })
        await signIn({ email: ADMIN.email, password: ADMIN.password })
        await page.goto('/organisation')
        await expect(page.locator(cellAt(invoices, engineer))).toHaveAttribute(
          'data-matrix-glyph',
          'filled'
        )

        await startServerWithSchema(buildApp({ ...cell, glyph: 'ops-label' }), {
          adminBootstrap: ADMIN,
        })
        await signIn({ email: ADMIN.email, password: ADMIN.password })
        await page.goto('/organisation')
        await expect(page.locator(cellAt(invoices, engineer))).toHaveText(/RCUD/)
      })
    }
  )
})
