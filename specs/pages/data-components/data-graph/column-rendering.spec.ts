/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * E2E specs for the `graph` component's COLUMNS — which nodes land where, in
 * what order, and which edges get drawn between them.
 *
 * Source story: docs/user-stories/as-developer/pages/data-components/data-graph.md
 * Schema: src/domain/models/app/pages/components/component-types/data/graph/
 * Wire:   src/domain/models/api/admin/organisation/graph.ts
 *
 * ─── WHY THE NODE IDS ARE READ RATHER THAN WRITTEN ─────────────────────────
 *
 * `[data-graph-node]` is keyed by node id, and those ids are the graph
 * projection's own (`table:invoices`, `role:engineer`). Hard-coding them would
 * make every assertion here fail the day that projection renames one, for a
 * reason having nothing to do with the drawing. So each test READS the graph
 * first, finds the node by its `kind` + `label`, and locates it by the id the
 * endpoint actually published. The read answering 200 is also a positive
 * control on every test in this file: an assertion about a drawing made from a
 * graph means nothing if no graph was served.
 *
 * ─── AND WHY THERE IS NO SNAPSHOT ──────────────────────────────────────────
 *
 * Every structural check below is a role or a `data-testid` locator, which is the stronger
 * assertion here: a screenshot of a node-link drawing cannot say which node sits in which column,
 * and the column a node sits in is the entire subject of this file.
 */

import { decodeOrThrow } from '@/domain/kernel/config-parsing/decode'
import { adminOrganisationGraphResponseSchema } from '@/domain/models/api/admin/organisation/graph'
import { test, expect } from '@/specs/fixtures'
import { expectTokenBound, expectTokenNotBound } from '@/specs/fixtures/token-contract'
import type { AdminOrganisationGraphResponse } from '@/domain/models/api/admin/organisation/graph'
import type { APIRequestContext } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

const ADMIN = { email: 'admin@example.com', password: 'AdminPass123!', name: 'Graph Admin' }
const MEMBER = { email: 'member@example.com', password: 'MemberPass123!', name: 'Graph Member' }

const GRAPH_ENDPOINT = '/api/admin/organisation/graph'

/**
 * The graph declaration the Organisation page's Map lens ships, written once.
 *
 * `sortDirection: 'desc'` on the grant-source column is load-bearing rather than decoration:
 * ascending by `level` puts `viewer` (10) above `owner` (90), which is the ladder upside down. The
 * endpoint happens to emit its roles already descending, so a column drawn in SOURCE order reads
 * correctly by luck — which is exactly why the declaration has to be there and has to be asserted.
 *
 * `groupBy: 'kind'` on Principals: `organisationNodeSchema` carries no `role` field, so `'role'`
 * would band nothing.
 */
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
    {
      kinds: ['table', 'page', 'form', 'bucket', 'agent-resource'],
      label: 'Resources',
      groupBy: 'family',
    },
  ],
  selection: { mode: 'single' as const, reach: 'downstream' as const },
  legend: true,
  label: 'How access reaches each resource',
  emptyMessage: 'No configuration to map.',
}

/**
 * An instance whose graph has something of every shape the columns admit.
 *
 * TWO roles at different levels is what makes the DESCENDING order assertion
 * mean something — on one role, "sorted" is true of every implementation. The
 * `automation` declaration is deliberate too: no column admits `automation` or
 * `step`, so its `step` edges are the control for APP-PAGES-GRAPH-006.
 */
const buildOrganisationApp = (component: Record<string, unknown> = GRAPH_COMPONENT) => ({
  name: 'graph-column-app',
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
  automations: [
    {
      name: 'nightly-invoice-sweep',
      trigger: { type: 'cron' as const, expression: '0 3 * * *' },
      actions: [
        {
          name: 'logIt',
          type: 'code' as const,
          operator: 'runTypescript' as const,
          props: { code: 'async function execute() {}' },
        },
        {
          name: 'logAgain',
          type: 'code' as const,
          operator: 'runTypescript' as const,
          props: { code: 'async function execute() {}' },
        },
      ],
    },
  ],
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
      meta: { lang: 'en-US', title: 'Organisation', description: 'How access reaches things' },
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
 * Find a node's published id by its kind and the label a reader sees. A role
 * or page that declares no `label` reads as its name made readable
 * (`sales-rep` → « Sales rep », `brochure` → « Brochure »).
 */
const nodeId = (
  graph: AdminOrganisationGraphResponse,
  kind: string,
  label: string
): string | undefined => graph.nodes.find((n) => n.kind === kind && n.label === label)?.id

test.describe('US-PAGES-DATA-COMPONENTS-DATA-GRAPH-COLUMN-RENDERING: nodes land in the column their kind names, in the order declared', () => {
  test(
    'APP-PAGES-GRAPH-001: a declared graph boots and mounts as an island',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: the Map lens declared on a page, over the shipped graph read
      await startServerWithSchema(buildOrganisationApp(), { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: an admin opens the page
      await page.goto('/organisation')

      // THEN: the component root renders AND the drawing hydrates. The island
      // marker is the half that distinguishes this component from `matrix`,
      // which draws the same wire server-side and mounts nothing — so
      // asserting the root alone would pass for a `matrix` too.
      await expect(page.locator('[data-component-type="graph"]')).toBeVisible()
      await expect(page.locator('[data-island="graph"]')).toHaveCount(1)
      await expect(page.locator('[data-graph-drawing]')).toBeVisible()
    }
  )

  test(
    'APP-PAGES-GRAPH-002: one column renders per declared entry, in the DECLARED order',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: three columns declared Principals, Grant sources, Resources
      await startServerWithSchema(buildOrganisationApp(), { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: the page renders
      await page.goto('/organisation')

      // THEN: exactly three columns, carrying the declared headings in the
      // declared order. The ORDER is the assertion: `columns` is an array
      // rather than a pair of named keys precisely so that left-to-right is
      // expressible, and a set-equality check here would pass on a drawing
      // that reversed them.
      const columns = page.locator('[data-graph-column]')
      await expect(columns).toHaveCount(3)
      await expect(columns.nth(0)).toHaveAttribute('data-graph-column-label', 'Principals')
      await expect(columns.nth(1)).toHaveAttribute('data-graph-column-label', 'Grant sources')
      await expect(columns.nth(2)).toHaveAttribute('data-graph-column-label', 'Resources')
    }
  )

  test(
    'APP-PAGES-GRAPH-003: a column admits exactly its kinds, and an unadmitted node is not drawn',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: an instance declaring an automation, whose `automation` and
      // `step` nodes NO column admits
      await startServerWithSchema(buildOrganisationApp(), { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      const graph = await expectGraphRead(page.request)

      // The positive control: the endpoint really does publish the nodes this
      // test expects to be absent from the drawing. Without it, "no automation
      // node is drawn" would pass on an endpoint that emitted none.
      expect(graph.nodes.some((n) => n.kind === 'automation')).toBe(true)

      // WHEN: the page renders
      await page.goto('/organisation')

      // THEN: the grant-source column holds roles and the open rung, and no
      // automation node is drawn anywhere
      const grantSources = page.locator('[data-graph-column="1"]')
      await expect(grantSources.locator('[data-graph-node-kind="role"]').first()).toBeVisible()
      await expect(page.locator('[data-graph-node-kind="automation"]')).toHaveCount(0)
      await expect(page.locator('[data-graph-node-kind="step"]')).toHaveCount(0)

      // AND: a resource node is in the Resources column and nowhere else
      const invoices = nodeId(graph, 'table', 'invoices')
      await expect(page.locator(`[data-graph-node="${invoices}"]`)).toHaveCount(1)
      await expect(
        page.locator(`[data-graph-column="2"] [data-graph-node="${invoices}"]`)
      ).toBeVisible()
    }
  )

  test(
    'APP-PAGES-GRAPH-004: groupBy bands a column, one band per distinct value',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: the Resources column banded by `family`, over an instance
      // carrying a table, a bucket and a page — three distinct families
      await startServerWithSchema(buildOrganisationApp(), { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      const graph = await expectGraphRead(page.request)

      const families = new Set(
        graph.nodes.filter((n) => n.family !== undefined).map((n) => n.family)
      )
      // The control: banding into one band is true of every implementation,
      // including one that does not band at all.
      expect(families.size).toBeGreaterThan(1)

      // WHEN: the page renders
      await page.goto('/organisation')

      // THEN: the Resources column carries one band per distinct family, and
      // each band names the value it holds
      const bands = page.locator('[data-graph-column="2"] [data-graph-band]')
      await expect(bands).toHaveCount(families.size)
      await expect(page.locator('[data-graph-column="2"] [data-graph-band="tables"]')).toBeVisible()
      await expect(
        page.locator('[data-graph-column="2"] [data-graph-band="buckets"]')
      ).toBeVisible()
    }
  )

  test(
    'APP-PAGES-GRAPH-005: sortBy with sortDirection desc orders a column most-privileged first',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: the grant-source column declared `sortBy: level`,
      // `sortDirection: desc`, over two roles at different levels
      await startServerWithSchema(buildOrganisationApp(), { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      const graph = await expectGraphRead(page.request)

      const engineer = nodeId(graph, 'role', 'Engineer')
      const salesRep = nodeId(graph, 'role', 'Sales rep')
      expect(engineer).toBeDefined()
      expect(salesRep).toBeDefined()

      // WHEN: the page renders
      await page.goto('/organisation')
      await expect(page.locator('[data-graph-column="1"] [data-graph-node]').first()).toBeVisible()
      const drawn = await page
        .locator('[data-graph-column="1"] [data-graph-node]')
        .evaluateAll((nodes) => nodes.map((n) => n.getAttribute('data-graph-node')))

      // THEN: engineer (level 80) precedes sales-rep (level 40). Ascending
      // would invert it, which is the ladder upside down and the whole reason
      // the declaration exists.
      expect(drawn.indexOf(engineer ?? '')).toBeLessThan(drawn.indexOf(salesRep ?? ''))

      // AND the control that stops this passing on luck: the same config with
      // `asc` must produce the OPPOSITE order. Without it, an implementation
      // that ignored `sortDirection` entirely would pass — the live endpoint
      // already emits its roles descending.
      await startServerWithSchema(
        buildOrganisationApp({
          ...GRAPH_COMPONENT,
          columns: [
            GRAPH_COMPONENT.columns[0],
            { ...GRAPH_COMPONENT.columns[1], sortDirection: 'asc' },
            GRAPH_COMPONENT.columns[2],
          ],
        }),
        { adminBootstrap: ADMIN }
      )
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await page.goto('/organisation')
      await expect(page.locator('[data-graph-column="1"] [data-graph-node]').first()).toBeVisible()
      const ascending = await page
        .locator('[data-graph-column="1"] [data-graph-node]')
        .evaluateAll((nodes) => nodes.map((n) => n.getAttribute('data-graph-node')))
      expect(ascending.indexOf(salesRep ?? '')).toBeLessThan(ascending.indexOf(engineer ?? ''))
    }
  )

  test(
    'APP-PAGES-GRAPH-006: an edge is drawn exactly when BOTH its endpoints are drawn',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: an instance whose graph carries `step` edges between automation
      // nodes NO column admits — the rule under test has no `edgeKinds` key
      // behind it, so the filter has to fall out of the geometry alone
      await startServerWithSchema(buildOrganisationApp(), { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      const graph = await expectGraphRead(page.request)

      const stepEdges = graph.edges.filter((e) => e.kind === 'step')
      const grantEdges = graph.edges.filter((e) => e.kind === 'grant')
      // Both controls: the body must really carry each kind, or one half of
      // this assertion is vacuous.
      expect(stepEdges.length).toBeGreaterThan(0)
      expect(grantEdges.length).toBeGreaterThan(0)

      // WHEN: the page renders
      await page.goto('/organisation')

      // THEN: every `grant` edge is drawn — both its endpoints are in columns
      for (const edge of grantEdges) {
        await expect(page.locator(`[data-graph-edge="${edge.id}"]`)).toHaveCount(1)
      }

      // AND no `step` edge is, because neither endpoint was drawn. Nobody
      // declared that: it is the consequence of the columns, which is the
      // whole argument for having no separate edge filter.
      for (const edge of stepEdges) {
        await expect(page.locator(`[data-graph-edge="${edge.id}"]`)).toHaveCount(0)
      }
    }
  )

  test(
    'APP-PAGES-GRAPH-007: the read carries the CALLER’s credentials, so a member gets no drawing',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, signIn, signUp }) => {
      // GIVEN: the same page, and an ordinary member alongside the admin
      await startServerWithSchema(buildOrganisationApp(), { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // The positive control: the admin really does get a drawing here, so the
      // member's empty result below is about the CALLER and not about a
      // component that never draws anything.
      await page.goto('/organisation')
      await expect(page.locator('[data-graph-node]').first()).toBeVisible()

      // WHEN: an ordinary member opens the same page
      await signUp(MEMBER)
      await signIn({ email: MEMBER.email, password: MEMBER.password })

      // THEN: the admin-tier read answers 404 to them — never 401, never 403,
      // which is the anti-enumeration contract — and no node is drawn. A map
      // of somebody else's configuration is the one thing this must not do.
      const refused = await page.request.get(GRAPH_ENDPOINT)
      expect(refused.status()).toBe(404)
      await page.goto('/organisation')
      await expect(page.locator('[data-graph-node]')).toHaveCount(0)
    }
  )

  test(
    'APP-PAGES-GRAPH-COLUMN-REGRESSION: an operator reads a banded, ordered map of their own configuration',
    { tag: ['@regression', '@domain:pages'] },
    async ({ page, startServerWithSchema, signIn, signUp }) => {
      await startServerWithSchema(buildOrganisationApp(), { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      const graph = await expectGraphRead(page.request)
      await page.goto('/organisation')

      await test.step('APP-PAGES-GRAPH-001: the drawing mounts as an island', async () => {
        await expect(page.locator('[data-component-type="graph"]')).toBeVisible()
        await expect(page.locator('[data-island="graph"]')).toHaveCount(1)
      })

      await test.step('APP-PAGES-GRAPH-002: three columns, in the declared order', async () => {
        const columns = page.locator('[data-graph-column]')
        await expect(columns).toHaveCount(3)
        await expect(columns.nth(0)).toHaveAttribute('data-graph-column-label', 'Principals')
        await expect(columns.nth(2)).toHaveAttribute('data-graph-column-label', 'Resources')
      })

      await test.step('APP-PAGES-GRAPH-003: an unadmitted kind is not drawn', async () => {
        expect(graph.nodes.some((n) => n.kind === 'automation')).toBe(true)
        await expect(page.locator('[data-graph-node-kind="automation"]')).toHaveCount(0)
      })

      await test.step('APP-PAGES-GRAPH-004: the Resources column is banded by family', async () => {
        await expect(
          page.locator('[data-graph-column="2"] [data-graph-band="tables"]')
        ).toBeVisible()
      })

      await test.step('APP-PAGES-GRAPH-005: grant sources run most-privileged first', async () => {
        const drawn = await page
          .locator('[data-graph-column="1"] [data-graph-node]')
          .evaluateAll((nodes) => nodes.map((n) => n.getAttribute('data-graph-node')))
        const engineer = nodeId(graph, 'role', 'Engineer') ?? ''
        const salesRep = nodeId(graph, 'role', 'Sales rep') ?? ''
        expect(drawn.indexOf(engineer)).toBeLessThan(drawn.indexOf(salesRep))
      })

      await test.step('APP-PAGES-GRAPH-006: only edges with both endpoints drawn', async () => {
        const stepEdge = graph.edges.find((e) => e.kind === 'step')
        expect(stepEdge).toBeDefined()
        await expect(page.locator(`[data-graph-edge="${stepEdge?.id}"]`)).toHaveCount(0)
      })

      await test.step('APP-PAGES-GRAPH-007: a member is refused the read', async () => {
        await signUp(MEMBER)
        await signIn({ email: MEMBER.email, password: MEMBER.password })
        const refused = await page.request.get(GRAPH_ENDPOINT)
        expect(refused.status()).toBe(404)
      })

      await test.step('APP-PAGES-GRAPH-043: nodes are small cards, edges and headings in their roles', async () => {
        await signIn({ email: ADMIN.email, password: ADMIN.password })
        await page.goto('/organisation')
        const node = page.locator('[data-graph-node][data-slot="graph-node"]').first()
        await expect(node).toBeVisible()
        await expectTokenBound(node.locator('rect').first(), 'fill', GRAPH_CARD)
        await expectTokenBound(page.locator('[data-graph-edge]').first(), 'stroke', GRAPH_BORDER)
      })

      await test.step('APP-PAGES-GRAPH-044: a selected node is ringed in the ring colour', async () => {
        const engineer = nodeId(graph, 'role', 'Engineer') ?? ''
        await page.locator(`[data-graph-node="${engineer}"]`).click()
        await expectTokenBound(
          page.locator(`[data-graph-node="${engineer}"] rect`).first(),
          'stroke',
          GRAPH_RING
        )
      })

      await test.step('APP-PAGES-GRAPH-045: a square design draws square boxes and right-angled edges', async () => {
        const readDrawing = async () => {
          await expect(page.locator('[data-graph-drawing]')).toBeVisible()
          await expect.poll(() => page.locator('[data-graph-edge]').count()).toBeGreaterThan(0)
          return {
            paths: await page
              .locator('[data-graph-edge]')
              .evaluateAll((edges) => edges.map((edge) => edge.getAttribute('d') ?? '')),
            corners: await page
              .locator('[data-slot="graph-node-box"]')
              .evaluateAll((boxes) =>
                boxes.map((box) => getComputedStyle(box).getPropertyValue('rx'))
              ),
          }
        }
        // The control first, on this boot's design, which declares no radius
        await page.goto('/organisation')
        const rounded = await readDrawing()
        expect(rounded.corners.every((corner) => corner !== '0px')).toBe(true)
        expect(rounded.paths.some((d) => !isRightAngled(d))).toBe(true)

        await startServerWithSchema(
          { ...buildOrganisationApp(), design: { radius: { base: '0' } } },
          { adminBootstrap: ADMIN, freshDatabase: true }
        )
        await signIn({ email: ADMIN.email, password: ADMIN.password })
        await page.goto('/organisation')
        const square = await readDrawing()
        expect(square.corners.length).toBeGreaterThan(0)
        expect(new Set(square.corners)).toEqual(new Set(['0px']))
        for (const d of square.paths) expect(isRightAngled(d), d).toBe(true)
      })
    }
  )
})

// ============================================================================
// The drawing on the shadcn/ui anatomy (APP-PAGES-GRAPH-043, -044)
// ============================================================================

/** Colour roles: the `--color-*` theme variable first, the shadcn variable as fallback. */
const GRAPH_CARD = ['--color-card', '--card'] as const
const GRAPH_BORDER = ['--color-border', '--border'] as const
const GRAPH_RING = ['--color-ring', '--ring'] as const
const GRAPH_MUTED_FOREGROUND = ['--color-muted-foreground', '--muted-foreground'] as const

/** Whether a path is made of horizontal and vertical runs only. */
const isRightAngled = (d: string): boolean => {
  const commands = d.match(/[a-z][^a-z]*/gi) ?? []
  if (commands.some((command) => /^[csqta]/i.test(command))) return false
  const point = { x: Number.NaN, y: Number.NaN }
  return commands.every((command) => {
    const letter = command[0]!.toUpperCase()
    const numbers = (command.slice(1).match(/-?\d*\.?\d+/g) ?? []).map(Number)
    if (letter === 'H') return Object.assign(point, { x: numbers.at(-1) }) !== undefined
    if (letter === 'V') return Object.assign(point, { y: numbers.at(-1) }) !== undefined
    if (letter === 'Z') return true
    const [x, y] = [numbers.at(-2) ?? Number.NaN, numbers.at(-1) ?? Number.NaN]
    const aligned = letter === 'M' || Math.abs(x - point.x) < 0.01 || Math.abs(y - point.y) < 0.01
    Object.assign(point, { x, y })
    return aligned
  })
}

test.describe('US-PAGES-DATA-COMPONENTS-DATA-GRAPH-COLUMN-RENDERING: the shadcn/ui anatomy', () => {
  test(
    'APP-PAGES-GRAPH-043: should draw each node as a small card, the edges in the border colour and the column headings muted',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: the Map lens over the shipped graph read, opened by an admin
      await startServerWithSchema(buildOrganisationApp(), { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: the page renders
      await page.goto('/organisation')
      await expect(page.locator('[data-graph-drawing]')).toBeVisible()

      // THEN: every drawn node is a graph node part, its box on the card ground
      const nodes = page.locator('[data-graph-node]')
      const named = page.locator('[data-graph-node][data-slot="graph-node"]')
      await expect.poll(() => nodes.count()).toBeGreaterThan(0)
      await expect(named).toHaveCount(await nodes.count())
      await expectTokenBound(named.first().locator('rect').first(), 'fill', GRAPH_CARD)

      // AND: an edge is drawn in the border colour
      await expectTokenBound(page.locator('[data-graph-edge]').first(), 'stroke', GRAPH_BORDER)

      // AND: the column headings are written in the muted foreground
      const heading = page.locator('[data-graph-column="0"] [data-slot="graph-column-label"]')
      await expect(heading).toHaveText('Principals')
      await expectTokenBound(heading, 'fill', GRAPH_MUTED_FOREGROUND)
    }
  )

  test(
    'APP-PAGES-GRAPH-044: should ring a selected node in the ring colour and no other node',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: the Map lens with single selection, opened by an admin
      await startServerWithSchema(buildOrganisationApp(), { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      const graph = await expectGraphRead(page.request)
      await page.goto('/organisation')
      const engineer = nodeId(graph, 'role', 'Engineer') ?? ''
      const salesRep = nodeId(graph, 'role', 'Sales rep') ?? ''
      await expect(page.locator(`[data-graph-node="${engineer}"]`)).toBeVisible()

      // WHEN: the reader selects the engineer role
      await page.locator(`[data-graph-node="${engineer}"]`).click()
      await expect(page.locator(`[data-graph-node="${engineer}"]`)).toHaveAttribute(
        'data-graph-selected',
        /.*/
      )

      // THEN: its box is ringed in the ring colour
      await expectTokenBound(
        page.locator(`[data-graph-node="${engineer}"] rect`).first(),
        'stroke',
        GRAPH_RING
      )

      // AND: the sales role beside it is not
      await expectTokenNotBound(
        page.locator(`[data-graph-node="${salesRep}"] rect`).first(),
        'stroke',
        GRAPH_RING
      )
    }
  )

  // An app « square everywhere » draws its graphs square with no key of the graph's own:
  // `design.radius.base` is the corner every recipe spends. The node boxes take the design's
  // corner, and with a square design the edges run horizontally and vertically, turning at right
  // angles.
  test(
    'APP-PAGES-GRAPH-045: should draw square node boxes and right-angled edges when the design radius is zero, and keep rounded boxes and curved edges otherwise',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, signIn }) => {
      /** Every edge's path, and every node box's computed corner. */
      const readDrawing = async () => {
        await expect(page.locator('[data-graph-drawing]')).toBeVisible()
        await expect.poll(() => page.locator('[data-graph-edge]').count()).toBeGreaterThan(0)
        return {
          paths: await page
            .locator('[data-graph-edge]')
            .evaluateAll((edges) => edges.map((edge) => edge.getAttribute('d') ?? '')),
          corners: await page
            .locator('[data-slot="graph-node-box"]')
            .evaluateAll((boxes) =>
              boxes.map((box) => getComputedStyle(box).getPropertyValue('rx'))
            ),
        }
      }
      // GIVEN: the Map lens on an app whose design is square, its base corner 0
      await startServerWithSchema(
        { ...buildOrganisationApp(), design: { radius: { base: '0' } } },
        { adminBootstrap: ADMIN }
      )
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: an admin opens the map
      await page.goto('/organisation')
      const square = await readDrawing()

      // THEN: every node box has a square corner
      expect(square.corners.length).toBeGreaterThan(0)
      expect(new Set(square.corners)).toEqual(new Set(['0px']))

      // AND: every edge is made of horizontal and vertical runs, with no curve
      for (const d of square.paths) expect(isRightAngled(d), d).toBe(true)

      // GIVEN (the control): the same map on an app that declares no radius
      await startServerWithSchema(buildOrganisationApp(), {
        adminBootstrap: ADMIN,
        freshDatabase: true,
      })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: the admin opens it
      await page.goto('/organisation')
      const rounded = await readDrawing()

      // THEN: its boxes keep a rounded corner and its edges keep their curve
      expect(rounded.corners.every((corner) => corner !== '0px')).toBe(true)
      expect(rounded.paths.some((d) => !isRightAngled(d))).toBe(true)
    }
  )
})
