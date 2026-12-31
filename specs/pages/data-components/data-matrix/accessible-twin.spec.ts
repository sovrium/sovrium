/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * E2E specs for the `matrix` accessibility contract.
 *
 * Source story: docs/user-stories/as-developer/pages/data-components/data-matrix.md
 *
 * The twin is `matrix-twin.tsx`, drawn by `matrix-component.tsx` whenever there is a grid to
 * duplicate.
 *
 * ─── THE TWIN IS THE PRIMARY ARTIFACT, NOT A FALLBACK ──────────────────────
 *
 * A grid of glyphs is not accessible by itself, so shipping one is only
 * defensible if every fact it carries also exists as text. That makes the twin
 * the thing under test here and the drawing the thing that varies: `label`
 * switches how the GRID is announced, and the twin renders identically either
 * way. `-015` is the assertion that keeps it from ever becoming optional.
 *
 * ─── AND WHY THE TWIN IS A CELL ENUMERATION ────────────────────────────────
 *
 * The twin enumerates CELLS: resource, grant source, ops, flag. Tables of field and row exceptions
 * are not derivable from the wire, whose graph carries no field-permission and no row-predicate
 * data on any node or edge; the user story names that gap.
 *
 * Every assertion below is a ROLE query rather than an ARIA snapshot: it asks what a screen reader
 * would be told rather than what the markup happens to say.
 */

import { decodeOrThrow } from '@/domain/kernel/config-parsing/decode'
import { adminOrganisationGraphResponseSchema } from '@/domain/models/api/admin/organisation/graph'
import { test, expect } from '@/specs/fixtures'
import type { AdminOrganisationGraphResponse } from '@/domain/models/api/admin/organisation/graph'
import type { APIRequestContext } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

const ADMIN = { email: 'admin@example.com', password: 'AdminPass123!', name: 'Matrix Admin' }

const GRAPH_ENDPOINT = '/api/admin/organisation/graph'

const GRID_NAME = 'Who can do what to what'
const FLAG_LABEL = 'granted through the open rung'

/**
 * The matrix, with `label` present or absent — the one key that switches how
 * the grid is announced.
 */
const matrixWith = (label: string | undefined) => ({
  type: 'matrix' as const,
  props: { id: 'org-matrix' },
  dataSource: { system: { endpoint: GRAPH_ENDPOINT } },
  rows: { kinds: ['table', 'page', 'form', 'bucket', 'agent-resource'], groupBy: 'family' },
  columns: { kinds: ['role', 'team', 'open'], sortBy: 'level', sortDirection: 'desc' as const },
  cell: {
    from: 'edges',
    kind: 'grant',
    glyph: 'quadrant' as const,
    opsField: 'ops',
    flag: { field: 'viaOpenRung', label: FLAG_LABEL },
  },
  ...(label === undefined ? {} : { label }),
  emptyMessage: 'No grants declared.',
})

/**
 * An instance with a NAMED grant and an OPEN-RUNG grant, so the twin has both
 * a flagged row and an unflagged one to tell apart.
 */
const buildApp = (label: string | undefined) => ({
  name: 'matrix-twin-app',
  auth: {
    strategies: [{ type: 'emailAndPassword' }] as const,
    roles: [{ name: 'engineer', level: 80 }],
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
  pages: [
    {
      id: 'organisation',
      name: 'organisation',
      path: '/organisation',
      meta: { lang: 'en-US', title: 'Organisation', description: 'Who can do what to what' },
      components: [matrixWith(label)],
    },
  ],
})

const expectGraphRead = async (
  request: APIRequestContext
): Promise<AdminOrganisationGraphResponse> => {
  const response = await request.get(GRAPH_ENDPOINT)
  expect(response.status()).toBe(200)
  return decodeOrThrow(adminOrganisationGraphResponseSchema)(await response.json())
}

/** How many cells the graph actually populates — the twin's row count, derived. */
const expectPopulatedCellCount = (graph: AdminOrganisationGraphResponse): number => {
  const populated = graph.edges.filter((edge) => edge.kind === 'grant')
  expect(populated.length, 'the fixture graph has grants to enumerate').toBeGreaterThan(0)
  return populated.length
}

test.describe('US-PAGES-DATA-COMPONENTS-DATA-MATRIX-ACCESSIBLE-TWIN: every fact the drawing carries also exists as a table', () => {
  test(
    'APP-PAGES-MATRIX-013: with a label the grid is a named figure',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: a matrix declaring `label`
      await startServerWithSchema(buildApp(GRID_NAME), { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: the page renders
      await page.goto('/organisation')

      // THEN: a screen-reader user meets ONE named figure rather than a table
      // of marks with no text in it
      await expect(page.getByRole('img', { name: GRID_NAME })).toBeVisible()
      await expect(page.locator('[data-matrix-grid]')).toHaveAttribute('role', 'img')
      await expect(page.locator('[data-matrix-grid]')).toHaveAttribute('aria-label', GRID_NAME)

      // AND: it is NOT hidden — the other half of the switch, asserted here so
      // the two states cannot both be satisfied by one implementation
      await expect(page.locator('[data-matrix-grid]')).not.toHaveAttribute('aria-hidden', 'true')
    }
  )

  test(
    'APP-PAGES-MATRIX-014: without a label the grid is hidden rather than announced unnamed',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: the same matrix with `label` omitted
      await startServerWithSchema(buildApp(undefined), { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: the page renders
      await page.goto('/organisation')

      // THEN: the grid is drawn — this is a VISUAL change to nothing — but it
      // is out of the accessibility tree. An unnamed figure announced as a
      // figure is noise; silence plus a real table is the better reading.
      await expect(page.locator('[data-matrix-grid]')).toBeAttached()
      await expect(page.locator('[data-matrix-grid]')).toHaveAttribute('aria-hidden', 'true')

      // AND: there is no image role to find at all, under any name. Asserting
      // the absence of the NAME alone would pass against a grid that kept
      // `role="img"` and lost only its label — which is the worse of the two
      // failures, not the fix.
      await expect(page.getByRole('img')).toHaveCount(0)
    }
  )

  test(
    'APP-PAGES-MATRIX-015: the twin is a real table and renders in BOTH states',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: the labelled matrix
      await startServerWithSchema(buildApp(GRID_NAME), { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: the page renders
      await page.goto('/organisation')

      // THEN: the twin is a TABLE in the accessibility tree, not a grid of divs
      await expect(page.getByRole('table')).toBeVisible()
      await expect(page.locator('[data-matrix-twin]')).toHaveCount(1)
      await expect(page.locator('[data-matrix-twin]')).not.toHaveAttribute('aria-hidden', 'true')

      // AND: it is still there when the grid is hidden. This is the assertion
      // that keeps the twin from becoming a fallback: if it only appeared in
      // one state, an author could ship a grid whose facts exist only as marks.
      await startServerWithSchema(buildApp(undefined), { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await page.goto('/organisation')
      await expect(page.getByRole('table')).toBeVisible()
      await expect(page.locator('[data-matrix-twin]')).not.toHaveAttribute('aria-hidden', 'true')
    }
  )

  test(
    'APP-PAGES-MATRIX-016: the twin has exactly one row per populated cell',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: the labelled matrix over a graph with several grants
      await startServerWithSchema(buildApp(GRID_NAME), { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      const graph = await expectGraphRead(page.request)
      const populated = expectPopulatedCellCount(graph)

      // WHEN: the page renders
      await page.goto('/organisation')

      // THEN: one twin row per grant — the count DERIVED from the wire rather
      // than written down, so the assertion survives a config that gains a
      // table and fails a renderer that silently truncates
      await expect(page.locator('[data-matrix-twin-row]')).toHaveCount(populated)

      // AND: an EMPTY intersection gets no row. The grid draws a cell for every
      // pair; the twin enumerates only what is granted, or it would read as a
      // list of permissions nobody has.
      const cellCount = await page.locator('[data-matrix-cell]').count()
      expect(cellCount).toBeGreaterThan(populated)

      // AND: the row names both ends of the grant, so a reader can tell WHICH
      // pair it describes without the drawing
      const firstGrant = graph.edges.find((edge) => edge.kind === 'grant')
      const resource = graph.nodes.find((node) => node.id === firstGrant?.to)
      const source = graph.nodes.find((node) => node.id === firstGrant?.from)
      await expect(page.locator('[data-matrix-twin-row]').first()).toContainText(
        resource?.label ?? ''
      )
      await expect(page.locator('[data-matrix-twin-row]').first()).toContainText(
        source?.label ?? ''
      )
    }
  )

  test(
    'APP-PAGES-MATRIX-017: a flagged row names the flag with cell.flag.label',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: `companies` is `read: 'all'`, so at least one grant is reached
      // through the open rung and the declared flag has something to name
      await startServerWithSchema(buildApp(GRID_NAME), { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      const graph = await expectGraphRead(page.request)
      const flagged = graph.edges.filter((edge) => edge.viaOpenRung === true)
      expect(flagged.length).toBeGreaterThan(0)

      // WHEN: the page renders
      await page.goto('/organisation')

      // THEN: the author's own word appears, once per flagged grant. The mark
      // on the drawing is unreadable without it — the whole reason `flag.label`
      // is required alongside `flag.field` rather than optional beside it.
      await expect(page.getByText(FLAG_LABEL)).toHaveCount(flagged.length)

      // AND: the row that carries it is a twin row for a flagged grant
      const flaggedEdge = flagged[0]
      const resource = graph.nodes.find((node) => node.id === flaggedEdge?.to)
      await expect(
        page.locator('[data-matrix-twin-row]', { hasText: FLAG_LABEL }).first()
      ).toContainText(resource?.label ?? '')

      // AND: a NAMED grant's row does not claim the flag. Without this the
      // count above would pass against a renderer that prints the label on
      // every row.
      const named = graph.edges.find((edge) => edge.kind === 'grant' && edge.viaOpenRung !== true)
      const namedResource = graph.nodes.find((node) => node.id === named?.to)
      await expect(
        page.locator('[data-matrix-twin-row]', { hasText: namedResource?.label ?? '' }).first()
      ).not.toContainText(FLAG_LABEL)
    }
  )

  test(
    'APP-PAGES-MATRIX-TWIN-REGRESSION: the same grid read twice — once as a named figure, once as the table alone — carries the same facts',
    { tag: ['@regression', '@domain:pages'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: the labelled matrix over a graph with a named grant and an
      // open-rung grant
      await startServerWithSchema(buildApp(GRID_NAME), { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      const graph = await expectGraphRead(page.request)
      const populated = expectPopulatedCellCount(graph)
      const flagged = graph.edges.filter((edge) => edge.viaOpenRung === true)
      await page.goto('/organisation')

      await test.step('APP-PAGES-MATRIX-013: the grid is a named figure', async () => {
        await expect(page.getByRole('img', { name: GRID_NAME })).toBeVisible()
      })

      await test.step('APP-PAGES-MATRIX-016: the twin enumerates every populated cell', async () => {
        await expect(page.locator('[data-matrix-twin-row]')).toHaveCount(populated)
      })

      await test.step('APP-PAGES-MATRIX-017: the open-rung rows carry the author’s word for the flag', async () => {
        await expect(page.getByText(FLAG_LABEL)).toHaveCount(flagged.length)
      })

      await test.step('APP-PAGES-MATRIX-014 and APP-PAGES-MATRIX-015: unlabelled, the grid goes silent and the twin does not', async () => {
        await startServerWithSchema(buildApp(undefined), { adminBootstrap: ADMIN })
        await signIn({ email: ADMIN.email, password: ADMIN.password })
        await page.goto('/organisation')
        await expect(page.getByRole('img')).toHaveCount(0)
        await expect(page.getByRole('table')).toBeVisible()
        await expect(page.locator('[data-matrix-twin-row]')).toHaveCount(populated)
        await expect(page.getByText(FLAG_LABEL)).toHaveCount(flagged.length)
      })
    }
  )
})
