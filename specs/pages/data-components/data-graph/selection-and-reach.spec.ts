/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * E2E specs for the `graph` component's SELECTION — focusing a node, selecting
 * it, the reach set that lights up, and the one thing that crosses the bus.
 *
 * Source story: docs/user-stories/as-developer/pages/data-components/data-graph.md
 * Schema: src/domain/models/app/pages/components/component-types/data/graph/schema.ts
 *
 * Selection is the reason this component is an island at all.
 *
 * ─── WHAT CROSSES THE BUS, AND WHAT DOES NOT ───────────────────────────────
 *
 * Selecting does two separable things and only one leaves the component. The
 * reach set is computed in the island and rendered as marks and dimming; the
 * selected node's ID, alone, is published on `publishes.bindTo` under
 * `publishes.param`. APP-PAGES-GRAPH-013 asserts BOTH halves, and the negative
 * half is the one worth having: a subscriber receiving "the 41 nodes
 * downstream of this one" would be receiving a rendering decision it could not
 * act on.
 *
 * ─── WHY THE PAGE HOLDS A SUBSCRIBER ───────────────────────────────────────
 *
 * The shared-filter bus is a REQUEST-PARAM bus: a subscriber merges the published bag into its own
 * HTTP request, so there is an outgoing request to read only where something on the page
 * SUBSCRIBES.
 *
 * The endpoint takes `?node=<id>` and echoes it back as `appliedNode`, so a subscriber narrows for
 * real. {@link SELECTION_SUBSCRIBER} is that subscriber. It sits on the page for EVERY test here
 * rather than only for `-013`, because the regression's own `-013` step reads the same outgoing
 * requests through a `for` loop over them — and a loop whose body never executes passes while
 * asserting nothing.
 *
 * `-013` asserts what the component PUBLISHES rather than what the neighbour RENDERS. What a grid
 * does with a narrowed body belongs to the specs that own the bus; what belongs here is that the id
 * — and only the id — left the component.
 */

import { decodeOrThrow } from '@/domain/kernel/config-parsing/decode'
import { adminOrganisationGraphResponseSchema } from '@/domain/models/api/admin/organisation/graph'
import { test, expect } from '@/specs/fixtures'
import type { AdminOrganisationGraphResponse } from '@/domain/models/api/admin/organisation/graph'
import type { APIRequestContext } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

const ADMIN = { email: 'admin@example.com', password: 'AdminPass123!', name: 'Graph Admin' }

const GRAPH_ENDPOINT = '/api/admin/organisation/graph'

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
  publishes: { bindTo: 'org-selection', param: 'node' },
  label: 'How access reaches each resource',
  emptyMessage: 'No configuration to map.',
}

/**
 * The SUBSCRIBER half of the bus, and the reason `-013` can run at all.
 *
 * The shared-filter bus is a request-param bus: publishing sets a bag, and the
 * bag reaches the network only when something merges it into a request of its
 * own. Without this component the graph's publisher is a tree falling in an
 * empty forest — correct, unobservable, and untestable from a spec that reads
 * outgoing requests.
 *
 * `bindTo` names the CHANNEL rather than a component id (the publisher declares
 * `publishes.bindTo: 'org-selection'` and several controls may share one), and
 * `sharedFilter.params` names which of the published keys this subscriber
 * consumes. Declaring `['node']` rather than omitting it is deliberate: an
 * omitted `params` takes the published bag verbatim, which would still pass
 * here and would stop this fixture from saying which key it depends on.
 *
 * It reads the SAME endpoint the graph does, because that is the usual arrangement — a lens and its
 * detail panel over one read — and because it makes the narrowing real rather than notional:
 * `?node=` is a parameter this endpoint honours and echoes back.
 */
const SELECTION_SUBSCRIBER = {
  type: 'table' as const,
  props: { id: 'org-selection-detail', 'aria-label': 'Relationships of the selected node' },
  dataSource: {
    system: {
      endpoint: GRAPH_ENDPOINT,
      rowsKey: 'edges',
      idKey: 'id',
      bindTo: 'org-selection',
      sharedFilter: { params: ['node'] },
    },
  },
  columns: [
    { field: 'fromLabel', label: 'Source' },
    { field: 'toLabel', label: 'Target' },
  ],
  emptyMessage: 'Select a node.',
}

/**
 * An instance with a principal whose reach is a real PATH rather than one hop.
 *
 * `invoices` is reachable from the admin only THROUGH the `engineer` role, and
 * `brochure` is reachable only through `sales-rep`. That two-hop shape is what
 * makes a reach assertion mean something: a renderer that marked only the
 * selected node's immediate neighbours would pass a one-hop fixture.
 */
const buildOrganisationApp = (component: Record<string, unknown> = GRAPH_COMPONENT) => ({
  name: 'graph-selection-app',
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
  pages: [
    {
      id: 'brochure',
      name: 'brochure',
      path: '/brochure',
      access: { require: ['sales-rep'] as readonly string[] },
      meta: { lang: 'en-US', title: 'Brochure', description: 'Reached only via sales-rep' },
      components: [{ type: 'text' as const, element: 'p' as const, content: 'Brochure' }],
    },
    {
      id: 'organisation',
      name: 'organisation',
      path: '/organisation',
      meta: { lang: 'en-US', title: 'Organisation', description: 'How access reaches things' },
      // The subscriber rides on EVERY boot of this fixture, not only `-013`'s.
      // The regression's `-013` step reads the same outgoing requests through a
      // loop over them, so without it that step iterates an empty array and
      // passes while asserting nothing.
      components: [component, SELECTION_SUBSCRIBER],
    },
  ],
})

/**
 * Read the graph, assert it answered, and decode it.
 *
 * The `expect` PREFIX IS LOAD-BEARING — see the note in
 * `column-rendering.spec.ts`: a helper named `readGraph` would hide the status
 * assertion from `check-progress.ts`'s scan.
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

test.describe('US-PAGES-DATA-COMPONENTS-DATA-GRAPH-SELECTION-AND-REACH: one node at a time, and only its id crosses the bus', () => {
  test(
    'APP-PAGES-GRAPH-008: with selection declared, nodes are focusable in DOM order',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: a map declaring `selection`
      await startServerWithSchema(buildOrganisationApp(), { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await page.goto('/organisation')

      // WHEN: the reader tabs into the drawing
      await expect(page.locator('[data-graph-node]').first()).toBeVisible()
      const drawn = await page
        .locator('[data-graph-node]')
        .evaluateAll((nodes) => nodes.map((n) => n.getAttribute('data-graph-node')))
      expect(drawn.length).toBeGreaterThan(1)
      await page.locator(`[data-graph-node="${drawn[0]}"]`).focus()

      // THEN: focus lands on the first node, and Tab walks them in DOM order —
      // which is the column order, so the keyboard reading and the visual
      // reading are the same reading
      await expect(page.locator(`[data-graph-node="${drawn[0]}"]`)).toBeFocused()
      await page.keyboard.press('Tab')
      await expect(page.locator(`[data-graph-node="${drawn[1]}"]`)).toBeFocused()
    }
  )

  test(
    'APP-PAGES-GRAPH-009: Enter and Space each select the focused node',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: a focusable map
      await startServerWithSchema(buildOrganisationApp(), { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      const graph = await expectGraphRead(page.request)
      await page.goto('/organisation')

      const engineer = nodeId(graph, 'role', 'Engineer')
      const salesRep = nodeId(graph, 'role', 'Sales rep')

      // WHEN: the reader focuses a node and presses Enter
      await page.locator(`[data-graph-node="${engineer}"]`).focus()
      await page.keyboard.press('Enter')

      // THEN: that node is selected
      await expect(page.locator(`[data-graph-node="${engineer}"]`)).toHaveAttribute(
        'data-graph-selected',
        'true'
      )

      // WHEN: the reader focuses another and presses Space
      await page.locator(`[data-graph-node="${salesRep}"]`).focus()
      await page.keyboard.press(' ')

      // THEN: the selection MOVES rather than accumulating — `mode: 'single'`
      // is the only behaviour the schema admits, and asserting the release is
      // what makes it a real assertion rather than one about Space alone
      await expect(page.locator(`[data-graph-node="${salesRep}"]`)).toHaveAttribute(
        'data-graph-selected',
        'true'
      )
      await expect(page.locator('[data-graph-selected="true"]')).toHaveCount(1)
    }
  )

  test(
    'APP-PAGES-GRAPH-010: selecting marks every node and edge in the downstream reach set',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: a map with `reach: 'downstream'`, over a graph where `invoices`
      // is TWO hops from the engineer role, not one
      await startServerWithSchema(buildOrganisationApp(), { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      const graph = await expectGraphRead(page.request)
      await page.goto('/organisation')

      const engineer = nodeId(graph, 'role', 'Engineer')
      const invoices = nodeId(graph, 'table', 'invoices')
      expect(engineer).toBeDefined()
      expect(invoices).toBeDefined()

      // WHEN: the engineer role is selected
      await page.locator(`[data-graph-node="${engineer}"]`).click()

      // THEN: the resources that role grants are marked as reached, and so is
      // the grant edge that carries the reading
      await expect(page.locator(`[data-graph-node="${invoices}"]`)).toHaveAttribute(
        'data-graph-reached',
        'true'
      )
      const grant = graph.edges.find((e) => e.kind === 'grant' && e.to === invoices)
      expect(grant).toBeDefined()
      await expect(page.locator(`[data-graph-edge="${grant?.id}"]`)).toHaveAttribute(
        'data-graph-reached',
        'true'
      )
    }
  )

  test(
    'APP-PAGES-GRAPH-011: selecting dims every node and edge OUTSIDE the reach set',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: two roles whose resources do not overlap — `brochure` is
      // reachable only through sales-rep, so it must fall OUTSIDE the engineer's
      // downstream reach. Without a disjoint pair, "everything is reached"
      // would satisfy this test.
      await startServerWithSchema(buildOrganisationApp(), { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      const graph = await expectGraphRead(page.request)
      await page.goto('/organisation')

      const engineer = nodeId(graph, 'role', 'Engineer')
      const brochure = nodeId(graph, 'page', 'Brochure')
      expect(brochure).toBeDefined()

      // The control: before any selection, nothing is dimmed. A drawing that
      // dimmed that node permanently would otherwise pass the assertion below.
      await expect(page.locator('[data-graph-dimmed="true"]')).toHaveCount(0)

      // WHEN: the engineer role is selected
      await page.locator(`[data-graph-node="${engineer}"]`).click()

      // THEN: the page only sales-rep reaches is dimmed, and the selected node
      // itself is not
      await expect(page.locator(`[data-graph-node="${brochure}"]`)).toHaveAttribute(
        'data-graph-dimmed',
        'true'
      )
      await expect(page.locator(`[data-graph-node="${engineer}"]`)).not.toHaveAttribute(
        'data-graph-dimmed',
        'true'
      )
    }
  )

  test(
    'APP-PAGES-GRAPH-012: reach upstream walks the mirror direction from the same node',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: the SAME graph declared `reach: 'upstream'`. Same node, opposite
      // question: not "what does this reach" but "who reaches this".
      await startServerWithSchema(
        buildOrganisationApp({
          ...GRAPH_COMPONENT,
          selection: { mode: 'single', reach: 'upstream' },
        }),
        { adminBootstrap: ADMIN }
      )
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      const graph = await expectGraphRead(page.request)
      await page.goto('/organisation')

      const engineer = nodeId(graph, 'role', 'Engineer')
      const invoices = nodeId(graph, 'table', 'invoices')

      // WHEN: the RESOURCE is selected
      await page.locator(`[data-graph-node="${invoices}"]`).click()

      // THEN: the role that grants it is marked — upstream from the resource
      await expect(page.locator(`[data-graph-node="${engineer}"]`)).toHaveAttribute(
        'data-graph-reached',
        'true'
      )

      // AND: selecting the ROLE under `upstream` does NOT mark the resource,
      // which is what distinguishes this from `both` and from `downstream`. A
      // test that only checked the positive direction would pass on all three.
      await page.locator(`[data-graph-node="${engineer}"]`).click()
      await expect(page.locator(`[data-graph-node="${invoices}"]`)).not.toHaveAttribute(
        'data-graph-reached',
        'true'
      )
    }
  )

  test(
    'APP-PAGES-GRAPH-013: selecting publishes the node id, and the reach set crosses nothing',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: a map declaring `publishes: { bindTo: 'org-selection', param: 'node' }`
      // and a sibling grid SUBSCRIBING to that channel — see
      // {@link SELECTION_SUBSCRIBER}. Both halves are needed for a request to
      // exist at all: publishing sets a bag, and only a subscriber puts it on
      // the wire.
      await startServerWithSchema(buildOrganisationApp(), { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      const graph = await expectGraphRead(page.request)
      await page.goto('/organisation')

      const engineer = nodeId(graph, 'role', 'Engineer')

      // WHEN: a node is selected, and every request the page makes afterwards is recorded. Reading
      // the OUTGOING REQUEST rather than the subscriber's rendered output is deliberate: what this
      // file owns is what the GRAPH publishes, and a spec reading the neighbour's rows would be
      // asserting the bus and the endpoint's filter at the same time, failing for three reasons
      // with one message.
      const published: string[] = []
      page.on('request', (request) => {
        const url = new URL(request.url())
        const value = url.searchParams.get('node')
        if (value !== null) published.push(value)
      })
      await page.locator(`[data-graph-node="${engineer}"]`).click()
      await page.waitForTimeout(250)

      // THEN: the selected node's id was published under the declared param
      expect(published).toContain(engineer)

      // AND: nothing else was. The reach set is a rendering decision and does
      // not belong to any subscriber — this is the half of the contract that
      // would otherwise be quietly broken by publishing a convenient extra.
      const reachedCount = await page.locator('[data-graph-reached="true"]').count()
      expect(reachedCount).toBeGreaterThan(0)
      for (const value of published) {
        expect(value).toBe(engineer)
      }
    }
  )

  test(
    'APP-PAGES-GRAPH-SELECTION-REGRESSION: a reader selects a principal, reads what it reaches, then inverts the question',
    { tag: ['@regression', '@domain:pages'] },
    async ({ page, startServerWithSchema, signIn }) => {
      await startServerWithSchema(buildOrganisationApp(), { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      const graph = await expectGraphRead(page.request)
      await page.goto('/organisation')

      const engineer = nodeId(graph, 'role', 'Engineer') ?? ''
      const salesRep = nodeId(graph, 'role', 'Sales rep') ?? ''
      const invoices = nodeId(graph, 'table', 'invoices') ?? ''
      const brochure = nodeId(graph, 'page', 'Brochure') ?? ''

      await test.step('APP-PAGES-GRAPH-008: nodes are focusable in DOM order', async () => {
        await page.locator(`[data-graph-node="${engineer}"]`).focus()
        await expect(page.locator(`[data-graph-node="${engineer}"]`)).toBeFocused()
      })

      await test.step('APP-PAGES-GRAPH-009: Enter selects, and selection is single', async () => {
        await page.keyboard.press('Enter')
        await expect(page.locator('[data-graph-selected="true"]')).toHaveCount(1)
      })

      await test.step('APP-PAGES-GRAPH-010: the reach set is marked', async () => {
        await expect(page.locator(`[data-graph-node="${invoices}"]`)).toHaveAttribute(
          'data-graph-reached',
          'true'
        )
      })

      await test.step('APP-PAGES-GRAPH-011: everything outside it is dimmed', async () => {
        await expect(page.locator(`[data-graph-node="${brochure}"]`)).toHaveAttribute(
          'data-graph-dimmed',
          'true'
        )
      })

      await test.step('APP-PAGES-GRAPH-013: only the node id is published', async () => {
        const published: string[] = []
        page.on('request', (request) => {
          const value = new URL(request.url()).searchParams.get('node')
          if (value !== null) published.push(value)
        })
        await page.locator(`[data-graph-node="${salesRep}"]`).click()
        await page.waitForTimeout(250)
        for (const value of published) {
          expect(value).toBe(salesRep)
        }
      })

      await test.step('APP-PAGES-GRAPH-012: the same map declared upstream inverts the reading', async () => {
        await startServerWithSchema(
          buildOrganisationApp({
            ...GRAPH_COMPONENT,
            selection: { mode: 'single', reach: 'upstream' },
          }),
          { adminBootstrap: ADMIN }
        )
        await signIn({ email: ADMIN.email, password: ADMIN.password })
        await page.goto('/organisation')
        const reread = await expectGraphRead(page.request)
        const resource = nodeId(reread, 'table', 'invoices') ?? ''
        const role = nodeId(reread, 'role', 'Engineer') ?? ''
        await page.locator(`[data-graph-node="${resource}"]`).click()
        await expect(page.locator(`[data-graph-node="${role}"]`)).toHaveAttribute(
          'data-graph-reached',
          'true'
        )
      })
    }
  )
})
