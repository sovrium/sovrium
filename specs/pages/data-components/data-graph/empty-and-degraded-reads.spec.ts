/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * E2E specs for the `graph` component's unhappy reads.
 *
 * Source story: docs/user-stories/as-developer/pages/data-components/data-graph.md
 * Wire:   src/domain/models/api/admin/organisation/graph.ts
 *
 * The sparse case reads a table with NO permissions block — the shape of "nobody has been granted
 * it" (`read: []` is refused at boot) — through a map whose columns leave out pages and the `open`
 * source, because the page drawing the graph is itself a resource the `open` source grants.
 *
 * ─── WHY THESE ARE FOUR STATES AND NOT ONE ─────────────────────────────────
 *
 * The bound endpoint carries a REQUIRED `degraded[]`, and its own schema
 * records why: a source that could not be resolved leaves the graph MISSING
 * that contribution rather than empty, and a missing `team_member` read
 * silently turns "Lea Fontaine bridges Sales and Office" into "nobody bridges
 * anything" — a finding that quietly disappears.
 *
 * A graph inherits that hazard, so:
 *
 *   empty      no column admits a node        -> `emptyMessage`, no drawing
 *   sparse     nodes, but no edge between any -> the DRAWING, its nodes, no lines
 *   degraded   the read named a dead source   -> the drawing it HAS, plus the names
 *   malformed  an edge names an absent node   -> that edge dropped, the rest drawn
 *
 * Flattening any two into "nothing to show" reads calm where the truth is a
 * gap. `sparse` is the one most easily lost: a set of resources nobody has been
 * granted is a FINDING, and drawing it as a blank page hides it.
 *
 * `malformed` is the state `matrix` does not have to answer for. The wire's own
 * schema calls a dangling edge a PRODUCER BUG and says in as many words that a
 * schema cannot express the cross-field reference that would catch it. A matrix
 * looks its endpoints up per intersection and simply finds no cell; a graph
 * draws a LINE between two coordinates, so an absent endpoint is a coordinate
 * it does not have. The honest behaviour is to drop that one edge and keep
 * drawing — a map that dies on one bad edge tells the operator nothing about
 * the ninety good ones.
 *
 * ─── EVERY STATE IS REACHED WITHOUT MOCKING, AND THAT IS NOT INCIDENTAL ────
 *
 * `page.route` CAN intercept this component's read, because unlike `matrix` the
 * drawing is an island and fetches from the browser. It is still not used for
 * the first three: a spec that substitutes the body is asserting that the
 * component renders a fixture, not that the SYSTEM produces these states. So
 * `empty` is a config admitting kinds the instance declares none of; `sparse`
 * is an instance with resources and no grants; `degraded` drops the ledger the
 * third source reads.
 *
 * `malformed` is the exception and has to be, because no configuration can
 * produce a body the producer's own response gate would reject. It is
 * intercepted deliberately, and the interception is named at the call site.
 */

import { decodeOrThrow } from '@/domain/kernel/config-parsing/decode'
import { adminOrganisationGraphResponseSchema } from '@/domain/models/api/admin/organisation/graph'
import { test, expect } from '@/specs/fixtures'
import type { AdminOrganisationGraphResponse } from '@/domain/models/api/admin/organisation/graph'
import type { APIRequestContext } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

const ADMIN = { email: 'admin@example.com', password: 'AdminPass123!', name: 'Graph Admin' }

const GRAPH_ENDPOINT = '/api/admin/organisation/graph'
const EMPTY_MESSAGE = 'No configuration to map.'

/**
 * `DROP TABLE` is the portable fault: it needs no network seam and no injected
 * failure, and it reproduces the real outage the `degraded` contract exists for
 * — a source the handler queries and cannot read.
 */
const DROP_PAUSE_LEDGER = 'DROP TABLE system.automation_pauses'

const GRAPH_COMPONENT = {
  type: 'graph' as const,
  props: { id: 'org-map' },
  dataSource: { system: { endpoint: GRAPH_ENDPOINT } },
  layout: 'layered' as const,
  columns: [
    { kinds: ['person', 'agent'], label: 'Principals' },
    { kinds: ['role', 'team', 'open'], label: 'Grant sources' },
    { kinds: ['table', 'page', 'form', 'bucket', 'agent-resource'], label: 'Resources' },
  ],
  selection: { mode: 'single' as const, reach: 'downstream' as const },
  label: 'How access reaches each resource',
  emptyMessage: EMPTY_MESSAGE,
}

const buildApp = (component: Record<string, unknown>, extras: Record<string, unknown> = {}) => ({
  name: 'graph-degraded-app',
  auth: {
    strategies: [{ type: 'emailAndPassword' }] as const,
    roles: [{ name: 'engineer', level: 80 }],
  },
  ...extras,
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

/** A healthy instance: resources, grants, and an automation to pause. */
const HEALTHY_EXTRAS = {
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
      ],
    },
  ],
}

/**
 * A table nobody has been granted: it declares no permissions block, so no role,
 * team or `open` source reaches it. An empty grant list (`read: []`) says the
 * same thing and is refused when the config loads.
 */
const ORPHANED_TABLE = {
  id: 1,
  name: 'orphaned',
  fields: [{ id: 1, name: 'reference', type: 'single-line-text' as const, required: true }],
}

/**
 * The sparse map: grant sources on the left, resources on the right, and
 * neither people, the `open` source nor pages admitted — so the only edges the
 * read could draw are grants from a role or a team to a resource, and the
 * orphaned table has none.
 */
const SPARSE_GRAPH_COMPONENT = {
  ...GRAPH_COMPONENT,
  columns: [
    { kinds: ['role', 'team'], label: 'Grant sources' },
    { kinds: ['table', 'form', 'bucket', 'agent-resource'], label: 'Resources' },
  ],
}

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

test.describe('US-PAGES-DATA-COMPONENTS-DATA-GRAPH-EMPTY-AND-DEGRADED-READS: an empty map, a sparse one and a broken read stay tellable apart', () => {
  test(
    'APP-PAGES-GRAPH-021: no column admitting a node renders emptyMessage and no drawing',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: a map declaring ONE column, for a kind this instance has none of
      // — a bucket column on an instance that declares no bucket
      await startServerWithSchema(
        buildApp({
          ...GRAPH_COMPONENT,
          columns: [{ kinds: ['bucket'], label: 'Buckets' }],
        }),
        { adminBootstrap: ADMIN }
      )
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // The control: the read SUCCEEDED and is healthy. Without it, this test
      // passes on an outage, which is the exact confusion the four states exist
      // to prevent.
      const graph = await expectGraphRead(page.request)
      expect(graph.degraded).toEqual([])
      expect(graph.nodes.some((n) => n.kind === 'bucket')).toBe(false)

      // WHEN: the page renders
      await page.goto('/organisation')

      // THEN: the empty message stands INSTEAD of the drawing. There is no
      // geometry to draw, so drawing an empty frame would be worse than saying
      // so.
      await expect(page.locator('[data-graph-empty]')).toBeVisible()
      await expect(page.locator('[data-graph-empty]')).toContainText(EMPTY_MESSAGE)
      await expect(page.locator('[data-graph-drawing]')).toHaveCount(0)
      await expect(page.locator('[data-graph-degraded]')).toHaveCount(0)
    }
  )

  test(
    'APP-PAGES-GRAPH-022: nodes with no edge between them draw the NODES, not the empty state',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: an instance with a table nobody has been granted. This is the
      // state most easily lost to "nothing to show", and losing it hides a
      // FINDING — a resource no role reaches.
      await startServerWithSchema(
        buildApp(SPARSE_GRAPH_COMPONENT, {
          tables: [ORPHANED_TABLE],
        }),
        { adminBootstrap: ADMIN }
      )
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      const graph = await expectGraphRead(page.request)

      // The controls: the table is a node, and no grant edge reaches it. The
      // read carries other edges (the `open` source grants the page, the
      // signed-in admin is a member of her role); the map below admits neither
      // end of them, so the drawing holds nodes and no line.
      expect(graph.nodes.some((n) => n.id === 'table:orphaned')).toBe(true)
      expect(graph.edges.filter((e) => e.to === 'table:orphaned')).toHaveLength(0)

      // WHEN: the page renders
      await page.goto('/organisation')

      // THEN: the drawing renders, with its nodes and no lines — and the empty
      // state does NOT stand in for it
      await expect(page.locator('[data-graph-drawing]')).toBeVisible()
      await expect(page.locator('[data-graph-node]').first()).toBeVisible()
      await expect(page.locator('[data-graph-edge]')).toHaveCount(0)
      await expect(page.locator('[data-graph-empty]')).toHaveCount(0)
    }
  )

  test(
    'APP-PAGES-GRAPH-023: a degraded read names each unresolved source instead of reading as empty',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, signIn, executeQuery }) => {
      // GIVEN: a healthy instance, read once so the degradation below is a
      // CHANGE rather than a coincidence
      await startServerWithSchema(buildApp(GRAPH_COMPONENT, HEALTHY_EXTRAS), {
        adminBootstrap: ADMIN,
      })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      const healthy = await expectGraphRead(page.request)
      expect(healthy.degraded).toEqual([])

      await page.goto('/organisation')
      await expect(page.locator('[data-graph-degraded]')).toHaveCount(0)

      // WHEN: one of the three sources the handler reads stops resolving
      await executeQuery([DROP_PAUSE_LEDGER])
      const degraded = await expectGraphRead(page.request)
      expect(degraded.degraded).toContain('automation-state')

      // THEN: the drawing renders what it HAS, and the dead source is named
      // beside it. Rendering the empty message here would be the exact lie the
      // `degraded` contract exists to refuse.
      await page.goto('/organisation')
      await expect(page.locator('[data-graph-degraded]')).toBeVisible()
      await expect(page.locator('[data-graph-degraded]')).toContainText('automation-state')
      await expect(page.locator('[data-graph-empty]')).toHaveCount(0)
      await expect(page.locator('[data-graph-node]').first()).toBeVisible()
    }
  )

  test(
    'APP-PAGES-GRAPH-024: an edge naming an absent node is dropped, and the rest of the map still draws',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: a healthy instance whose body is then given ONE dangling edge.
      //
      // This is the one test in this directory that intercepts the read, and
      // the interception is deliberate: the wire's own schema calls a dangling
      // edge a PRODUCER BUG and notes that a schema cannot express the
      // cross-field reference that would catch it, so no configuration can
      // produce this body — the producer's response gate would refuse it. The
      // component still has to survive one, because a projection bug must not
      // take the operator's whole map down with it.
      await startServerWithSchema(buildApp(GRAPH_COMPONENT, HEALTHY_EXTRAS), {
        adminBootstrap: ADMIN,
      })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      const healthy = await expectGraphRead(page.request)
      const goodEdge = healthy.edges.find((e) => e.kind === 'grant')
      expect(goodEdge).toBeDefined()

      await page.route(`**${GRAPH_ENDPOINT}`, async (route) => {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            ...healthy,
            edges: [
              ...healthy.edges,
              {
                id: 'edge:dangling',
                from: healthy.nodes[0]?.id,
                to: 'node:never-emitted',
                kind: 'grant',
              },
            ],
          }),
        })
      })

      // WHEN: the page renders that body
      await page.goto('/organisation')

      // THEN: the drawing renders, the good edge is drawn, and the dangling one
      // simply is not. No crash, no empty state, no blank island.
      await expect(page.locator('[data-graph-drawing]')).toBeVisible()
      await expect(page.locator(`[data-graph-edge="${goodEdge?.id}"]`)).toHaveCount(1)
      await expect(page.locator('[data-graph-edge="edge:dangling"]')).toHaveCount(0)
      await expect(page.locator('[data-graph-empty]')).toHaveCount(0)
    }
  )

  test(
    'APP-PAGES-GRAPH-DEGRADED-REGRESSION: the four reads stay tellable apart from each other',
    { tag: ['@regression', '@domain:pages'] },
    async ({ page, startServerWithSchema, signIn, executeQuery }) => {
      await test.step('APP-PAGES-GRAPH-021: empty — the message, and no drawing', async () => {
        await startServerWithSchema(
          buildApp({ ...GRAPH_COMPONENT, columns: [{ kinds: ['bucket'], label: 'Buckets' }] }),
          { adminBootstrap: ADMIN }
        )
        await signIn({ email: ADMIN.email, password: ADMIN.password })
        await page.goto('/organisation')
        await expect(page.locator('[data-graph-empty]')).toContainText(EMPTY_MESSAGE)
        await expect(page.locator('[data-graph-drawing]')).toHaveCount(0)
      })

      await test.step('APP-PAGES-GRAPH-022: sparse — the drawing, with no lines in it', async () => {
        await startServerWithSchema(
          buildApp(SPARSE_GRAPH_COMPONENT, {
            tables: [ORPHANED_TABLE],
          }),
          { adminBootstrap: ADMIN }
        )
        await signIn({ email: ADMIN.email, password: ADMIN.password })
        await page.goto('/organisation')
        await expect(page.locator('[data-graph-drawing]')).toBeVisible()
        await expect(page.locator('[data-graph-edge]')).toHaveCount(0)
        await expect(page.locator('[data-graph-empty]')).toHaveCount(0)
      })

      await test.step('APP-PAGES-GRAPH-023: degraded — the drawing it has, plus the dead source', async () => {
        await startServerWithSchema(buildApp(GRAPH_COMPONENT, HEALTHY_EXTRAS), {
          adminBootstrap: ADMIN,
        })
        await signIn({ email: ADMIN.email, password: ADMIN.password })
        const healthy = await expectGraphRead(page.request)
        expect(healthy.degraded).toEqual([])
        await executeQuery([DROP_PAUSE_LEDGER])
        await page.goto('/organisation')
        await expect(page.locator('[data-graph-degraded]')).toContainText('automation-state')
        await expect(page.locator('[data-graph-empty]')).toHaveCount(0)
      })

      await test.step('APP-PAGES-GRAPH-024: malformed — one edge dropped, the map intact', async () => {
        // Re-boot: the boot recreates the pause ledger the step above dropped
        await startServerWithSchema(buildApp(GRAPH_COMPONENT, HEALTHY_EXTRAS), {
          adminBootstrap: ADMIN,
        })
        await signIn({ email: ADMIN.email, password: ADMIN.password })
        const healthy = await expectGraphRead(page.request)
        await page.route(`**${GRAPH_ENDPOINT}`, async (route) => {
          await route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify({
              ...healthy,
              edges: [
                ...healthy.edges,
                {
                  id: 'edge:dangling',
                  from: healthy.nodes[0]?.id,
                  to: 'node:never-emitted',
                  kind: 'grant',
                },
              ],
            }),
          })
        })
        await page.goto('/organisation')
        await expect(page.locator('[data-graph-drawing]')).toBeVisible()
        await expect(page.locator('[data-graph-edge="edge:dangling"]')).toHaveCount(0)
      })
    }
  )
})
