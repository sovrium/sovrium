/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * E2E specs for the `graph` component's ACCESSIBLE TWIN — the table that is the
 * primary artifact, and the drawing that is the second reading.
 *
 * Source story: docs/user-stories/as-developer/pages/data-components/data-graph.md
 * Schema: src/domain/models/app/pages/components/component-types/data/graph/fields.ts
 *
 * The twin is server-rendered outside the island root, so it is composed once rather than once on
 * each side of hydration.
 *
 * ─── WHY THE TWIN IS INSIDE THIS COMPONENT ─────────────────────────────────
 *
 * A SEPARATE panel beside the drawing, subscribing to the graph's published node id, could not
 * carry the drawing's facts on its own: it would hold only what a selection narrows it to, and
 * nothing before a selection is made.
 *
 * An accessible twin that depends on driving the drawing is not an accessible twin. So the twin
 * lives INSIDE the component, exactly as `matrix`'s does, and it is rendered SERVER-SIDE in the
 * first response — which is what keeps this component's facts reachable to a reader with no
 * scripting even though its drawing is an island.
 *
 * ─── AND WHY THERE IS NO ARIA SNAPSHOT ─────────────────────────────────────
 *
 * Every assertion below names the role, the accessible name or the `data-` locator it means, which
 * is the stronger form here: an aria snapshot of a table would pin its shape without ever saying
 * that the shape carries the same NODES the drawing does, and that equality is the whole contract.
 */

import { decodeOrThrow } from '@/domain/kernel/config-parsing/decode'
import { adminOrganisationGraphResponseSchema } from '@/domain/models/api/admin/organisation/graph'
import { test, expect } from '@/specs/fixtures'
import type { AdminOrganisationGraphResponse } from '@/domain/models/api/admin/organisation/graph'
import type { APIRequestContext } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

const ADMIN = { email: 'admin@example.com', password: 'AdminPass123!', name: 'Graph Admin' }

const GRAPH_ENDPOINT = '/api/admin/organisation/graph'
const ACCESSIBLE_NAME = 'How access reaches each resource'

const GRAPH_COMPONENT = {
  type: 'graph' as const,
  props: { id: 'org-map' },
  dataSource: { system: { endpoint: GRAPH_ENDPOINT } },
  layout: 'layered' as const,
  columns: [
    { kinds: ['person', 'agent'], label: 'Principals', groupBy: 'kind' },
    {
      kinds: ['role', 'team', 'open'],
      label: 'Grant sources',
      sortBy: 'level',
      sortDirection: 'desc' as const,
    },
    { kinds: ['table', 'page', 'form', 'bucket', 'agent-resource'], label: 'Resources' },
  ],
  selection: { mode: 'single' as const, reach: 'downstream' as const },
  legend: true,
  label: ACCESSIBLE_NAME,
  emptyMessage: 'No configuration to map.',
}

const buildOrganisationApp = (component: Record<string, unknown> = GRAPH_COMPONENT) => ({
  name: 'graph-twin-app',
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
  ],
  buckets: [{ name: 'uploads', permissions: { download: ['engineer'], upload: ['engineer'] } }],
  pages: [
    {
      id: 'organisation',
      name: 'organisation',
      path: '/organisation',
      meta: { lang: 'en-US', title: 'Organisation', description: 'How access reaches things' },
      components: [component],
    },
  ],
})

/**
 * Read the graph, assert it answered, and decode it.
 *
 * The `expect` PREFIX IS LOAD-BEARING — see the note in
 * `column-rendering.spec.ts`.
 */
const expectGraphRead = async (
  request: APIRequestContext
): Promise<AdminOrganisationGraphResponse> => {
  const response = await request.get(GRAPH_ENDPOINT)
  expect(response.status()).toBe(200)
  return decodeOrThrow(adminOrganisationGraphResponseSchema)(await response.json())
}

/** Every node the declared columns admit — what the twin must enumerate. */
const admittedNodes = (graph: AdminOrganisationGraphResponse) => {
  const admitted = new Set(GRAPH_COMPONENT.columns.flatMap((column) => column.kinds))
  return graph.nodes.filter((node) => admitted.has(node.kind))
}

test.describe('US-PAGES-DATA-COMPONENTS-DATA-GRAPH-ACCESSIBLE-TWIN: the table is the primary artifact, the drawing is the second reading', () => {
  test(
    'APP-PAGES-GRAPH-014: label present makes the drawing a named figure',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: a map declaring `label`
      await startServerWithSchema(buildOrganisationApp(), { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: the page renders
      await page.goto('/organisation')

      // THEN: the drawing is ONE named figure rather than a canvas of shapes
      // with no text in it
      const drawing = page.locator('[data-graph-drawing]')
      await expect(drawing).toHaveAttribute('role', 'img')
      await expect(drawing).toHaveAttribute('aria-label', ACCESSIBLE_NAME)
      await expect(page.getByRole('img', { name: ACCESSIBLE_NAME })).toBeVisible()
    }
  )

  test(
    'APP-PAGES-GRAPH-015: label absent hides the drawing rather than announcing it unnamed',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: the same map with `label` omitted. This is the second of exactly
      // two states, not a degraded first one.
      const { label: _dropped, ...unlabelled } = GRAPH_COMPONENT
      await startServerWithSchema(buildOrganisationApp(unlabelled), { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: the page renders
      await page.goto('/organisation')

      // THEN: the drawing is hidden from the accessibility tree and exposes no
      // name. An unnamed figure announced as a figure is noise; silence plus a
      // real table is the better reading.
      await expect(page.locator('[data-graph-drawing]')).toHaveAttribute('aria-hidden', 'true')
      await expect(page.getByRole('img', { name: ACCESSIBLE_NAME })).toHaveCount(0)

      // AND the control that stops this being vacuous: the drawing is really
      // THERE and really drew nodes. Asserting an absence over a component that
      // rendered nothing would pass for the wrong reason.
      await expect(page.locator('[data-graph-node]').first()).toBeAttached()
    }
  )

  test(
    'APP-PAGES-GRAPH-016: the twin is a real table and renders in BOTH states',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: the labelled map
      await startServerWithSchema(buildOrganisationApp(), { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await page.goto('/organisation')

      // THEN: the twin is a real table, exposed to the accessibility tree
      await expect(page.locator('[data-graph-twin]')).toBeVisible()
      await expect(page.locator('[data-graph-twin]')).not.toHaveAttribute('aria-hidden', 'true')
      await expect(page.getByRole('table')).toBeVisible()

      // WHEN: the same map is declared with no `label`
      const { label: _dropped, ...unlabelled } = GRAPH_COMPONENT
      await startServerWithSchema(buildOrganisationApp(unlabelled), { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await page.goto('/organisation')

      // THEN: the twin is still there and still exposed. No config key can
      // switch it off — it is the primary artifact, and an author who could
      // omit it could ship a map whose facts exist only as shapes.
      await expect(page.locator('[data-graph-twin]')).toBeVisible()
      await expect(page.getByRole('table')).toBeVisible()
    }
  )

  test(
    'APP-PAGES-GRAPH-017: the twin has one row per DRAWN node, naming its column',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: a map over a graph carrying more kinds than the columns admit
      await startServerWithSchema(buildOrganisationApp(), { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      const graph = await expectGraphRead(page.request)
      const expected = admittedNodes(graph)
      expect(expected.length).toBeGreaterThan(0)

      // WHEN: the page renders
      await page.goto('/organisation')

      // THEN: exactly one row per drawn node — no more, no fewer. The COUNT is
      // the assertion: a twin listing a subset would carry fewer facts than
      // the drawing, which is the one thing the contract forbids.
      await expect(page.locator('[data-graph-twin-row]')).toHaveCount(expected.length)
      for (const node of expected) {
        await expect(page.locator(`[data-graph-twin-row="${node.id}"]`)).toHaveCount(1)
      }

      // AND: each row names the column its node sits in, so the twin carries
      // the LAYOUT and not only the membership
      const invoices = graph.nodes.find((n) => n.kind === 'table' && n.label === 'invoices')
      await expect(page.locator(`[data-graph-twin-row="${invoices?.id}"]`)).toContainText(
        'Resources'
      )
    }
  )

  test(
    'APP-PAGES-GRAPH-018: each twin row names the nodes its node reaches',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: a graph whose engineer role grants a table and a bucket — the
      // edges are the half of the drawing a membership list would lose
      await startServerWithSchema(buildOrganisationApp(), { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      const graph = await expectGraphRead(page.request)

      const engineer = graph.nodes.find((n) => n.kind === 'role' && n.label === 'Engineer')
      const reached = graph.edges
        .filter((edge) => edge.from === engineer?.id)
        .map((edge) => graph.nodes.find((node) => node.id === edge.to))
      expect(reached.length).toBeGreaterThan(1)

      // WHEN: the page renders
      await page.goto('/organisation')

      // THEN: the role's row names each resource it reaches, BY NAME. This is
      // what makes the twin a reading of the same graph rather than a list of
      // the same nodes — a reader who cannot see the lines still gets them.
      const row = page.locator(`[data-graph-twin-row="${engineer?.id}"]`)
      for (const node of reached) {
        await expect(row).toContainText(node?.label ?? '')
      }
    }
  )

  test(
    'APP-PAGES-GRAPH-019: every twin row is keyboard-reachable',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: the labelled map, whose drawing is an island
      await startServerWithSchema(buildOrganisationApp(), { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await page.goto('/organisation')

      // WHEN: the reader walks the twin with the keyboard
      const rows = page.locator('[data-graph-twin-row]')
      const count = await rows.count()
      expect(count).toBeGreaterThan(0)

      // THEN: each row is reachable. The twin is the primary artifact, so it
      // has to be operable without a pointer AND without the drawing having
      // hydrated — which is why it is server-rendered.
      await rows.first().focus()
      await expect(rows.first()).toBeFocused()
      await page.keyboard.press('Tab')
      await expect(rows.nth(1)).toBeFocused()
    }
  )

  test(
    'APP-PAGES-GRAPH-020: the legend is drawn INSIDE the drawing, hidden exactly when it is',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: `legend: true` alongside a `label`
      await startServerWithSchema(buildOrganisationApp(), { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await page.goto('/organisation')

      // THEN: the legend is a DESCENDANT of the drawing, not a sibling. That
      // containment is the whole contract — it is why the legend needs no
      // `aria-hidden` of its own and why it cannot be read when the figure it
      // keys cannot be.
      await expect(page.locator('[data-graph-drawing] [data-graph-legend]')).toHaveCount(1)

      // AND: its entries are derived from the kinds the COLUMNS admit, never
      // authored, so it cannot drift from what is drawn
      const legend = page.locator('[data-graph-legend]')
      await expect(legend).toContainText('role')
      await expect(legend).not.toContainText('automation')

      // WHEN: the same map is declared with `legend` omitted
      const { legend: _dropped, ...noLegend } = GRAPH_COMPONENT
      await startServerWithSchema(buildOrganisationApp(noLegend), { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await page.goto('/organisation')

      // THEN: no key is drawn — the default is false
      await expect(page.locator('[data-graph-legend]')).toHaveCount(0)
      await expect(page.locator('[data-graph-drawing]')).toBeVisible()
    }
  )

  test(
    'APP-PAGES-GRAPH-TWIN-REGRESSION: the same map read twice carries the same facts',
    { tag: ['@regression', '@domain:pages'] },
    async ({ page, startServerWithSchema, signIn }) => {
      await startServerWithSchema(buildOrganisationApp(), { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      const graph = await expectGraphRead(page.request)
      const expected = admittedNodes(graph)
      await page.goto('/organisation')

      await test.step('APP-PAGES-GRAPH-014: named figure', async () => {
        await expect(page.getByRole('img', { name: ACCESSIBLE_NAME })).toBeVisible()
      })

      await test.step('APP-PAGES-GRAPH-016: the twin is a real table beside it', async () => {
        await expect(page.getByRole('table')).toBeVisible()
        await expect(page.locator('[data-graph-twin]')).not.toHaveAttribute('aria-hidden', 'true')
      })

      await test.step('APP-PAGES-GRAPH-017: one row per drawn node', async () => {
        await expect(page.locator('[data-graph-twin-row]')).toHaveCount(expected.length)
      })

      await test.step('APP-PAGES-GRAPH-018: the rows carry the edges too', async () => {
        const engineer = graph.nodes.find((n) => n.kind === 'role' && n.label === 'Engineer')
        await expect(page.locator(`[data-graph-twin-row="${engineer?.id}"]`)).toContainText(
          'invoices'
        )
      })

      await test.step('APP-PAGES-GRAPH-019: the rows are walked with the keyboard alone', async () => {
        const rows = page.locator('[data-graph-twin-row]')
        await rows.first().focus()
        await expect(rows.first()).toBeFocused()
        await page.keyboard.press('Tab')
        await expect(rows.nth(1)).toBeFocused()
      })

      await test.step('APP-PAGES-GRAPH-020: the legend sits inside the drawing', async () => {
        await expect(page.locator('[data-graph-drawing] [data-graph-legend]')).toHaveCount(1)
      })

      await test.step('APP-PAGES-GRAPH-015: unnamed, the same map hides its drawing and keeps its table', async () => {
        const { label: _dropped, ...unlabelled } = GRAPH_COMPONENT
        await startServerWithSchema(buildOrganisationApp(unlabelled), { adminBootstrap: ADMIN })
        await signIn({ email: ADMIN.email, password: ADMIN.password })
        await page.goto('/organisation')
        await expect(page.locator('[data-graph-drawing]')).toHaveAttribute('aria-hidden', 'true')
        // The facts survive the drawing being hidden — the point of the twin
        await expect(page.locator('[data-graph-twin-row]')).toHaveCount(expected.length)
      })
    }
  )
})
