/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'

test.use({ serverMode: 'inprocess' })

/**
 * E2E specs for a `graph` read from the app's own tables
 *
 * User Story: US-PAGES-DATA-COMPONENTS-DATA-GRAPH-TABLES-SOURCE
 * Source: src/domain/models/app/pages/components/graph-tables-source.ts
 *
 * A service map: teams own services, and services depend on services. Nodes
 * come from two tables (one of them through a view), edges from a relationship
 * field pointing back at its own table AND from a link table. A node's id is
 * its row id qualified by its table (`services:100`), which is what the
 * `data-graph-node` attribute is asserted against.
 */

const SERVICE_SEED = [
  "INSERT INTO teams (id, name, active) VALUES (100, 'Payments', true)",
  "INSERT INTO teams (id, name, active) VALUES (101, 'Legacy', false)",
  "INSERT INTO services (id, name, tier) VALUES (100, 'Checkout API', 'core')",
  "INSERT INTO services (id, name, tier) VALUES (101, 'Ledger', 'core')",
  "INSERT INTO services (id, name, tier) VALUES (102, 'Receipts mailer', 'edge')",
  'INSERT INTO ownerships (id, team, service) VALUES (100, 100, 100)',
  'INSERT INTO ownerships (id, team, service) VALUES (101, 101, 102)',
]

const TABLE_NODES = (teamsView?: string): readonly Record<string, unknown>[] => [
  {
    table: 'teams',
    ...(teamsView === undefined ? {} : { view: teamsView }),
    kind: 'team',
    labelField: 'name',
  },
  { table: 'services', kind: 'service', labelField: 'name', groupField: 'tier' },
]

const serviceMapApp = (
  teamsView?: string,
  nodes: readonly Record<string, unknown>[] = TABLE_NODES(teamsView)
) => ({
  name: 'service-map',
  tables: [
    {
      id: 1,
      name: 'teams',
      fields: [
        { id: 1, name: 'name', type: 'single-line-text' as const },
        { id: 2, name: 'active', type: 'checkbox' as const },
      ],
      permissions: { read: 'all' as const },
      views: [
        {
          id: 'active-teams',
          name: 'Active teams',
          filters: { field: 'active', operator: 'equals', value: true },
        },
      ],
    },
    {
      id: 2,
      name: 'services',
      fields: [
        { id: 1, name: 'name', type: 'single-line-text' as const },
        { id: 2, name: 'tier', type: 'single-line-text' as const },
        {
          id: 3,
          name: 'depends_on',
          type: 'relationship' as const,
          relatedTable: 'services',
          relationType: 'many-to-many' as const,
        },
      ],
      permissions: { read: 'all' as const, update: 'all' as const },
    },
    {
      id: 3,
      name: 'ownerships',
      fields: [
        { id: 1, name: 'team', type: 'relationship' as const, relatedTable: 'teams' },
        { id: 2, name: 'service', type: 'relationship' as const, relatedTable: 'services' },
      ],
      permissions: { read: 'all' as const },
    },
  ],
  pages: [
    {
      name: 'map',
      path: '/service-map',
      meta: { lang: 'en-GB', title: 'Service map', description: 'Who owns what' },
      components: [
        {
          type: 'graph',
          label: 'Service map',
          dataSource: {
            nodes,
            edges: [
              { table: 'ownerships', fromField: 'team', toField: 'service', kind: 'owns' },
              { from: 'services.depends_on', kind: 'depends' },
            ],
          },
          layout: 'layered' as const,
          columns: [
            { kinds: ['team'], label: 'Teams' },
            { kinds: ['service'], label: 'Services', groupBy: 'tier' },
          ],
        },
      ],
    },
  ],
})

// ── Marking nodes: a node entry's flagField, the graph's flag ──────────────
//
// The same service map, each service carrying a `deprecated` checkbox. The
// services entry names it as its `flagField`, so its value reaches each node as
// `flag`, and the graph's `flag` marks the nodes whose `flag` is true. Teams
// carry no flag field at all — a declared `flag` must still leave them
// unmarked, which is what keeps "every node is marked" from passing.

const FLAGGED_SEED = [
  "INSERT INTO teams (id, name, active) VALUES (100, 'Payments', true)",
  "INSERT INTO services (id, name, tier, deprecated) VALUES (100, 'Checkout API', 'core', false)",
  "INSERT INTO services (id, name, tier, deprecated) VALUES (101, 'Ledger', 'core', false)",
  "INSERT INTO services (id, name, tier, deprecated) VALUES (102, 'Receipts mailer', 'edge', true)",
  'INSERT INTO ownerships (id, team, service) VALUES (100, 100, 100)',
]

const flaggedServiceMapApp = (servicesFlagField = 'deprecated') => ({
  name: 'flagged-service-map',
  tables: [
    {
      id: 1,
      name: 'teams',
      fields: [
        { id: 1, name: 'name', type: 'single-line-text' as const },
        { id: 2, name: 'active', type: 'checkbox' as const },
      ],
      permissions: { read: 'all' as const },
    },
    {
      id: 2,
      name: 'services',
      fields: [
        { id: 1, name: 'name', type: 'single-line-text' as const },
        { id: 2, name: 'tier', type: 'single-line-text' as const },
        { id: 3, name: 'deprecated', type: 'checkbox' as const },
      ],
      permissions: { read: 'all' as const },
    },
    {
      id: 3,
      name: 'ownerships',
      fields: [
        { id: 1, name: 'team', type: 'relationship' as const, relatedTable: 'teams' },
        { id: 2, name: 'service', type: 'relationship' as const, relatedTable: 'services' },
      ],
      permissions: { read: 'all' as const },
    },
  ],
  pages: [
    {
      name: 'map',
      path: '/service-map',
      meta: {
        lang: 'en-GB',
        title: 'Service map',
        description: 'Who owns what, and what to retire',
      },
      components: [
        {
          type: 'graph' as const,
          label: 'Service map',
          dataSource: {
            nodes: [
              { table: 'teams', kind: 'team', labelField: 'name' },
              {
                table: 'services',
                kind: 'service',
                labelField: 'name',
                groupField: 'tier',
                flagField: servicesFlagField,
              },
            ],
            edges: [{ table: 'ownerships', fromField: 'team', toField: 'service', kind: 'owns' }],
          },
          layout: 'layered' as const,
          columns: [
            { kinds: ['team'], label: 'Teams' },
            { kinds: ['service'], label: 'Services', groupBy: 'tier' },
          ],
          flag: { field: 'flag', label: 'Deprecated' },
        },
      ],
    },
  ],
})

// ── A node entry read through a view naming the reader ─────────────────────
//
// "My teams": the teams entry reads the view of the teams the reader leads. A view's `filters`
// naming `$currentUser.id` are made concrete for each reader, for a graph node entry as on the
// records routes. A visitor with no account gets no team from that entry, never every team.

const LEAD_PASSWORD = 'Service-Map-Lead-2026!'

const myTeamsMapApp = {
  name: 'my-service-map',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [
    {
      id: 1,
      name: 'teams',
      fields: [
        { id: 1, name: 'name', type: 'single-line-text' as const },
        { id: 2, name: 'lead', type: 'user' as const },
      ],
      permissions: { read: 'all' as const },
      views: [
        {
          id: 'my-teams',
          name: 'Teams I lead',
          filters: { field: 'lead', operator: 'equals', value: '$currentUser.id' },
        },
      ],
    },
    {
      id: 2,
      name: 'services',
      fields: [{ id: 1, name: 'name', type: 'single-line-text' as const }],
      permissions: { read: 'all' as const },
    },
  ],
  pages: [
    {
      name: 'my-map',
      path: '/my-service-map',
      meta: { lang: 'en-GB', title: 'My service map', description: 'The teams I lead' },
      components: [
        {
          type: 'graph' as const,
          label: 'My service map',
          dataSource: {
            nodes: [
              { table: 'teams', view: 'my-teams', kind: 'team', labelField: 'name' },
              { table: 'services', kind: 'service', labelField: 'name' },
            ],
          },
          layout: 'layered' as const,
          columns: [
            { kinds: ['team'], label: 'Teams' },
            { kinds: ['service'], label: 'Services' },
          ],
        },
      ],
    },
  ],
}

test.describe('US-PAGES-DATA-COMPONENTS-DATA-GRAPH-TABLES-SOURCE: Graph read from tables', () => {
  test(
    'APP-PAGES-GRAPH-TABLES-001: should draw the rows of two tables as nodes of their kinds in the declared columns',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, executeQuery, page }) => {
      // GIVEN: two teams and three services
      await startServerWithSchema(serviceMapApp())
      for (const statement of SERVICE_SEED) await executeQuery(statement)

      // WHEN: the service map loads
      await page.goto('/service-map')

      // THEN: teams sit in the first column and services in the second
      await expect(
        page.locator('[data-graph-column="0"] [data-graph-node-kind="team"]')
      ).toHaveCount(2)
      await expect(
        page.locator('[data-graph-column="1"] [data-graph-node-kind="service"]')
      ).toHaveCount(3)
      await expect(page.locator('[data-graph-node="services:100"]')).toHaveText(/Checkout API/)
    }
  )

  test(
    'APP-PAGES-GRAPH-TABLES-002: should draw only the rows a view keeps as nodes, and no edge to a node the view hides',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, executeQuery, page }) => {
      // GIVEN: teams read through the view of active teams
      await startServerWithSchema(serviceMapApp('active-teams'))
      for (const statement of SERVICE_SEED) await executeQuery(statement)

      // WHEN: the page loads
      await page.goto('/service-map')

      // THEN: Legacy is not a node, and its ownership of the mailer draws no edge
      await expect(page.locator('[data-graph-node="teams:101"]')).toHaveCount(0)
      await expect(page.locator('[data-graph-node="teams:100"]')).toHaveCount(1)
      await expect(page.locator('[data-graph-edge-from="teams:101"]')).toHaveCount(0)
    }
  )

  test(
    'APP-PAGES-GRAPH-TABLES-003: should draw an edge for every link of a self relationship and every row of a link table',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, executeQuery, page }) => {
      // GIVEN: Checkout depends on Ledger and on the mailer, and Payments owns Checkout
      await startServerWithSchema(serviceMapApp())
      for (const statement of SERVICE_SEED) await executeQuery(statement)
      const linked = await page.request.patch('/api/tables/services/records/100', {
        data: { depends_on: ['101', '102'] },
      })
      expect(linked.status()).toBe(200)

      // WHEN: the page loads
      await page.goto('/service-map')

      // THEN: the twin lists the two dependencies and the ownership as edges
      const twin = page.locator('[data-graph-twin]')
      await expect(twin.getByRole('row', { name: /Checkout API.*depends.*Ledger/ })).toBeVisible()
      await expect(
        twin.getByRole('row', { name: /Checkout API.*depends.*Receipts mailer/ })
      ).toBeVisible()
      await expect(twin.getByRole('row', { name: /Payments.*owns.*Checkout API/ })).toBeVisible()
    }
  )

  test(
    'APP-PAGES-GRAPH-TABLES-004: should refuse at startup a node table the app does not declare',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: the service map with a typo in a node table
      const broken = serviceMapApp(undefined, [
        { table: 'servcies', kind: 'service', labelField: 'name' },
      ])

      // WHEN / THEN: startup refuses it, naming the missing table
      await expect(startServerWithSchema(broken)).rejects.toThrow(/servcies/)
    }
  )

  test(
    'APP-PAGES-GRAPH-TABLES-REGRESSION: an engineer reads who owns and depends on what from the app’s own tables',
    { tag: ['@regression', '@domain:pages'] },
    async ({ startServerWithSchema, executeQuery, page, browser, signUp, signIn }) => {
      await test.step('APP-PAGES-GRAPH-TABLES-004: an undeclared table is refused', async () => {
        await expect(
          startServerWithSchema(
            serviceMapApp(undefined, [{ table: 'servcies', kind: 'service', labelField: 'name' }])
          )
        ).rejects.toThrow(/servcies/)
      })

      await test.step('APP-PAGES-GRAPH-TABLES-001: rows become nodes in their columns', async () => {
        await startServerWithSchema(serviceMapApp())
        for (const statement of SERVICE_SEED) await executeQuery(statement)
        await page.request.patch('/api/tables/services/records/100', {
          data: { depends_on: ['101'] },
        })
        await page.goto('/service-map')
        await expect(page.locator('[data-graph-node-kind="service"]')).toHaveCount(3)
      })

      await test.step('APP-PAGES-GRAPH-TABLES-003: both edge sources are drawn', async () => {
        const twin = page.locator('[data-graph-twin]')
        await expect(twin.getByRole('row', { name: /Checkout API.*depends.*Ledger/ })).toBeVisible()
        await expect(twin.getByRole('row', { name: /Payments.*owns.*Checkout API/ })).toBeVisible()
      })

      await test.step('APP-PAGES-GRAPH-TABLES-002: a view narrows the nodes', async () => {
        await startServerWithSchema(serviceMapApp('active-teams'), { freshDatabase: true })
        for (const statement of SERVICE_SEED) await executeQuery(statement)
        await page.goto('/service-map')
        await expect(page.locator('[data-graph-node="teams:101"]')).toHaveCount(0)
      })

      await test.step('APP-PAGES-GRAPH-TABLES-REGRESSION-2 + APP-PAGES-GRAPH-TABLES-007: an undeclared flag field is refused', async () => {
        await expect(startServerWithSchema(flaggedServiceMapApp('retired'))).rejects.toThrow(
          /retired/
        )
      })

      await test.step('APP-PAGES-GRAPH-TABLES-005: only the deprecated service is marked', async () => {
        await startServerWithSchema(flaggedServiceMapApp(), { freshDatabase: true })
        for (const statement of FLAGGED_SEED) await executeQuery(statement)
        await page.goto('/service-map')
        await expect(page.locator('[data-graph-node="services:102"]')).toHaveAttribute(
          'data-graph-node-flag',
          'true'
        )
        await expect(page.locator('[data-graph-node][data-graph-node-flag="true"]')).toHaveCount(1)
      })

      await test.step('APP-PAGES-GRAPH-TABLES-006: the mark is named in the twin and the title', async () => {
        await expect(page.locator('[data-graph-twin-row="services:102"]')).toContainText(
          'Deprecated'
        )
        await expect(page.locator('[data-graph-node="services:102"]')).toHaveAttribute(
          'title',
          /Deprecated/
        )
      })

      await test.step('APP-PAGES-GRAPH-TABLES-008: an entry read through a view naming the reader draws that reader’s rows, and none for a visitor', async () => {
        await startServerWithSchema(myTeamsMapApp, { freshDatabase: true })
        const camille = await signUp({
          email: 'camille@service-map.example',
          password: LEAD_PASSWORD,
          name: 'Camille Roux',
        })
        const jonas = await signUp({
          email: 'jonas@service-map.example',
          password: LEAD_PASSWORD,
          name: 'Jonas Weber',
        })
        await executeQuery([
          `INSERT INTO teams (id, name, lead) VALUES (100, 'Payments', '${camille.user.id}')`,
          `INSERT INTO teams (id, name, lead) VALUES (101, 'Ledger', '${jonas.user.id}')`,
          "INSERT INTO services (id, name) VALUES (100, 'Checkout API')",
        ])
        await signIn({ email: 'camille@service-map.example', password: LEAD_PASSWORD })
        await page.goto('/my-service-map')
        await expect(page.locator('[data-graph-node="teams:100"]')).toHaveCount(1)
        await expect(page.locator('[data-graph-node="teams:101"]')).toHaveCount(0)
        await signIn({ email: 'jonas@service-map.example', password: LEAD_PASSWORD })
        await page.goto('/my-service-map')
        await expect(page.locator('[data-graph-node="teams:101"]')).toHaveCount(1)
        await expect(page.locator('[data-graph-node="teams:100"]')).toHaveCount(0)
        const visitor = await browser.newContext({ baseURL: new URL(page.url()).origin })
        try {
          const anonymous = await visitor.newPage()
          await anonymous.goto('/my-service-map')
          await expect(anonymous.locator('[data-graph-node="services:100"]')).toHaveCount(1)
          await expect(anonymous.locator('[data-graph-node-kind="team"]')).toHaveCount(0)
        } finally {
          await visitor.close()
        }
      })
    }
  )
})

test.describe('US-PAGES-DATA-COMPONENTS-DATA-GRAPH-TABLES-SOURCE: marking nodes', () => {
  test(
    'APP-PAGES-GRAPH-TABLES-005: should mark exactly the nodes whose flag field holds true',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, executeQuery, page }) => {
      // GIVEN: three services, of which only the receipts mailer is deprecated,
      // and a team whose entry names no flag field
      await startServerWithSchema(flaggedServiceMapApp())
      for (const statement of FLAGGED_SEED) await executeQuery(statement)

      // WHEN: the service map loads
      await page.goto('/service-map')
      await expect(page.locator('[data-graph-node-kind="service"]')).toHaveCount(3)

      // THEN: the deprecated service carries the mark …
      await expect(page.locator('[data-graph-node="services:102"]')).toHaveAttribute(
        'data-graph-node-flag',
        'true'
      )

      // … and it is the only node that does: the two live services and the
      // team are drawn unmarked
      await expect(page.locator('[data-graph-node][data-graph-node-flag="true"]')).toHaveCount(1)
      for (const id of ['services:100', 'services:101', 'teams:100']) {
        await expect(page.locator(`[data-graph-node="${id}"]`)).not.toHaveAttribute(
          'data-graph-node-flag',
          'true'
        )
      }
    }
  )

  test(
    'APP-PAGES-GRAPH-TABLES-006: should name the mark in words, in the marked node’s twin row and its title',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, executeQuery, page }) => {
      // GIVEN: the same map, the receipts mailer deprecated
      await startServerWithSchema(flaggedServiceMapApp())
      for (const statement of FLAGGED_SEED) await executeQuery(statement)

      // WHEN: the service map loads
      await page.goto('/service-map')

      // THEN: the twin row of the marked node says the word — the mark is not
      // colour alone, a screen-reader user reads it in the table
      await expect(page.locator('[data-graph-twin-row="services:102"]')).toContainText('Deprecated')

      // AND: a sighted reader hovering the drawn node reads the same word
      await expect(page.locator('[data-graph-node="services:102"]')).toHaveAttribute(
        'title',
        /Deprecated/
      )

      // AND: an unmarked node says it nowhere
      await expect(page.locator('[data-graph-twin-row="services:100"]')).not.toContainText(
        'Deprecated'
      )
      await expect(page.locator('[data-graph-node="services:100"]')).not.toHaveAttribute(
        'title',
        /Deprecated/
      )
    }
  )

  test(
    'APP-PAGES-GRAPH-TABLES-007: should refuse at startup a flag field the node table does not declare',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: the services entry naming a flag field the table does not have
      const broken = flaggedServiceMapApp('retired')

      // WHEN / THEN: startup refuses it, naming the missing field — a typo is
      // an error rather than a map on which nothing is ever marked
      await expect(startServerWithSchema(broken)).rejects.toThrow(/retired/)
    }
  )

  test(
    'APP-PAGES-GRAPH-TABLES-008: should draw, from a node entry read through a view naming the reader, the rows of that reader, and none for a visitor with no account',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, executeQuery, page, browser, signUp, signIn }) => {
      // GIVEN: Camille leads Payments and Jonas leads Ledger; the map reads its
      // teams through "Teams I lead"
      await startServerWithSchema(myTeamsMapApp)
      const camille = await signUp({
        email: 'camille@service-map.example',
        password: LEAD_PASSWORD,
        name: 'Camille Roux',
      })
      const jonas = await signUp({
        email: 'jonas@service-map.example',
        password: LEAD_PASSWORD,
        name: 'Jonas Weber',
      })
      await executeQuery([
        `INSERT INTO teams (id, name, lead) VALUES (100, 'Payments', '${camille.user.id}')`,
        `INSERT INTO teams (id, name, lead) VALUES (101, 'Ledger', '${jonas.user.id}')`,
        "INSERT INTO services (id, name) VALUES (100, 'Checkout API')",
      ])

      // WHEN: Camille opens the map
      await signIn({ email: 'camille@service-map.example', password: LEAD_PASSWORD })
      await page.goto('/my-service-map')

      // THEN: her team is a node, Jonas's is not
      await expect(page.locator('[data-graph-node="services:100"]')).toHaveCount(1)
      await expect(page.locator('[data-graph-node="teams:100"]')).toHaveCount(1)
      await expect(page.locator('[data-graph-node="teams:101"]')).toHaveCount(0)

      // WHEN: Jonas opens it
      await signIn({ email: 'jonas@service-map.example', password: LEAD_PASSWORD })
      await page.goto('/my-service-map')

      // THEN: the entry follows the reader — his team, not hers
      await expect(page.locator('[data-graph-node="teams:101"]')).toHaveCount(1)
      await expect(page.locator('[data-graph-node="teams:100"]')).toHaveCount(0)

      // WHEN: a visitor with no account opens it
      const visitor = await browser.newContext({ baseURL: new URL(page.url()).origin })
      try {
        const anonymous = await visitor.newPage()
        await anonymous.goto('/my-service-map')

        // THEN: the services are still drawn, but no team at all — the entry
        // names the reader, and there is none
        await expect(anonymous.locator('[data-graph-node="services:100"]')).toHaveCount(1)
        await expect(anonymous.locator('[data-graph-node-kind="team"]')).toHaveCount(0)
      } finally {
        await visitor.close()
      }
    }
  )
})
