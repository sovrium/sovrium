/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * E2E specs for `GET /api/admin/organisation/graph` — the one read behind the
 * console's Organisation page.
 *
 * The page draws five lenses (Map, Matrix, Reach, Processes, Agents) plus a
 * findings list. They are five projections of ONE access graph —
 * `principals -> grant sources -> resources` — so there is one endpoint and one
 * contract to test. The one query parameter it takes does not choose a projection, it
 * chooses a SUBJECT; see -011.
 *
 * Source story: docs/user-stories/as-business-admin/admin/dashboard/organisation-graph.md
 * Schemas:
 *   - Response — src/domain/models/api/admin/organisation/graph.ts
 *   - Query    — the same module, `adminOrganisationGraphQuerySchema`
 *
 * Security (S1 anti-enumeration): the route mounts under the `requireAdminTier`
 * group; anonymous + non-admin (`member`) callers receive 404, never 401/403.
 * Every 404 assertion below carries an admin call in the SAME test, because without one
 * both 404s pass against a route that does not exist.
 *
 * -014 and -015 boot `buildExceptionsApp()`, which declares `permissions.fields` and
 * `rowLevelPermissions`; every other graph spec boots an app without them.
 */

import { decodeOrThrow } from '@/domain/kernel/config-parsing/decode'
import { adminOrganisationGraphResponseSchema } from '@/domain/models/api/admin/organisation/graph'
import { adminUsersDirectoryResponseSchema } from '@/domain/models/api/admin/users/directory'
import { test, expect, eachDialect } from '@/specs/fixtures'
import type { AdminOrganisationGraphResponse } from '@/domain/models/api/admin/organisation/graph'
import type { APIRequestContext, APIResponse } from '@playwright/test'

const ADMIN = { email: 'admin@example.com', password: 'AdminPass123!', name: 'Organisation Admin' }

const GRAPH_ENDPOINT = '/api/admin/organisation/graph'

/** A real, side-effect-free action body for the automation the Processes lens draws. */
const NOOP_ACTION = {
  name: 'noop',
  type: 'code' as const,
  operator: 'runTypescript' as const,
  props: { code: 'async function execute() { return { ok: true } }' },
}

/**
 * An instance reduced to what the graph needs, and deliberately arranged so the
 * findings are NOT all of one kind:
 *
 *   - `invoices` is reachable only through a named group and named roles — the
 *     ordinary case, which produces edges and no finding.
 *   - `companies` and `materials` are `read: 'all'` — the OPEN RUNG, which is
 *     a bounded exposure: every principal, and the count is knowable.
 *   - `quote-request` stores submissions with no `submitTo.table`, so an
 *     unauthenticated caller can write — an UNBOUNDED exposure, because nothing
 *     counts the people who have not signed up.
 *
 * Two findings of different blast-radius classes is the minimum that makes the
 * ordering assertion in -006 mean anything: on one finding, "sorted" is true of
 * every possible implementation.
 *
 * `groups` is what makes the team half of the graph real. Declaring them seeds
 * the Better Auth team tables, so the membership join actually runs — without
 * them the read would silently have one fewer source and -007 would be testing
 * a query nobody issued.
 */
const buildOrganisationApp = () => ({
  name: 'admin-organisation-graph-app',
  auth: {
    strategies: [{ type: 'emailAndPassword' }] as const,
    roles: [
      { name: 'engineer', level: 80 },
      { name: 'sales-rep', level: 40 },
    ],
    groups: [{ name: 'sales' }, { name: 'office' }],
  },
  tables: [
    {
      id: 1,
      name: 'invoices',
      permissions: {
        read: ['group:sales', 'engineer'],
        create: ['engineer'],
        update: ['engineer'],
        delete: ['admin'],
      },
      fields: [
        { id: 1, name: 'reference', type: 'single-line-text' as const, required: true },
        { id: 2, name: 'amount', type: 'number' as const },
      ],
    },
    {
      id: 2,
      name: 'companies',
      permissions: { read: 'all' as const },
      fields: [{ id: 1, name: 'name', type: 'single-line-text' as const, required: true }],
    },
    {
      id: 3,
      name: 'materials',
      permissions: { read: 'all' as const },
      fields: [{ id: 1, name: 'label', type: 'single-line-text' as const, required: true }],
    },
  ],
  forms: [
    {
      id: 1,
      name: 'quote-request',
      title: 'Request a quote',
      path: '/quote',
      submitTo: { storeSubmission: true as const },
      fields: [
        {
          kind: 'standalone' as const,
          name: 'message',
          inputType: 'long-text' as const,
          required: true,
        },
      ],
    },
  ],
  buckets: [{ name: 'uploads' }],
  automations: [
    {
      name: 'deal-won-invoice',
      label: 'Raise an invoice when a deal is won',
      trigger: { type: 'webhook' as const, method: 'POST' as const },
      actions: [NOOP_ACTION],
    },
  ],
})

/**
 * Reads the graph, asserts it answered 200, and decodes the body.
 *
 * Every assertion in this file goes through this rather than the inline
 * `await (await request.get(...)).json()` idiom: an absent route answers 404 with an
 * HTML body, so parsing first fails with `SyntaxError: Unrecognized token '<'` — a
 * message that says nothing about what is wrong. Asserting the status first makes every
 * failure read "expected 200, received 404", which IS the diagnosis.
 *
 * It also makes the 200 a positive control on every test here, not only on the
 * anti-enumeration one: an assertion about a body means nothing if no body was
 * served.
 *
 * The `expect` PREFIX IS LOAD-BEARING. `check-progress.ts` flags a
 * non-`.fixme()` `@spec` test whose body contains no literal `expect(`, and a
 * helper named `readGraph` would hide every assertion from that scan.
 */
const expectGraphRead = async (
  request: APIRequestContext
): Promise<AdminOrganisationGraphResponse> => {
  const response = await request.get(GRAPH_ENDPOINT)
  expect(response.status()).toBe(200)
  return decodeOrThrow(adminOrganisationGraphResponseSchema)(await response.json())
}

/**
 * Read the per-request query count, GUARDING the oracle first.
 *
 * A missing header makes `Number(undefined)` read as `NaN`, and `NaN === NaN`
 * is false — so an invariance assertion would FAIL noisily rather than pass
 * vacuously, which is the safer direction but a useless diagnosis. Assert the
 * header is present so the failure names the real cause: the counting seam is
 * not reporting, and the test proves nothing about queries either way.
 */
const expectQueryCount = (response: APIResponse): number => {
  const raw = response.headers()['x-sovrium-db-queries']
  expect(
    raw,
    'X-Sovrium-Db-Queries missing — the query-count seam is not reporting, so this test proves nothing about the cost bound'
  ).toBeDefined()
  return Number(raw)
}

/** The node kinds that ARE resources, and therefore the kinds that carry a `family`. */
const RESOURCE_KINDS: ReadonlySet<string> = new Set([
  'table',
  'page',
  'form',
  'bucket',
  'agent-resource',
])

/**
 * Rank a blast radius for ordering.
 *
 * `"unbounded"` becomes positive infinity, which is exactly what the ordering
 * rule says: an anonymous exposure sorts above every finite count, however
 * large, because it is not a bigger number but the absence of one.
 */
const blastRank = (radius: number | 'unbounded'): number =>
  radius === 'unbounded' ? Number.POSITIVE_INFINITY : radius

/** How many human principals the graph draws. */
const personCount = (graph: AdminOrganisationGraphResponse): number =>
  graph.nodes.filter((node) => node.kind === 'person').length

/**
 * Every string a node, an edge, a finding or an exception can put in front of
 * an operator.
 *
 * The edge and exception arms are `?? ''` because those keys are optional on
 * the wire — so this sweep covers every string the contract allows, whether or not a
 * given body carries it: the S4 rule is stated in one place, for `label` and for every
 * optional string alike.
 */
const renderedStrings = (graph: AdminOrganisationGraphResponse): readonly string[] => [
  ...graph.nodes.flatMap((node) => [node.label, node.detail ?? '']),
  ...graph.edges.flatMap((edge) => [edge.fromLabel ?? '', edge.toLabel ?? '']),
  ...graph.findings.flatMap((finding) => [finding.message, ...finding.subjects]),
  ...graph.exceptions.flatMap((exception) => [
    exception.resource,
    exception.field,
    exception.detail,
    ...(exception.roles ?? []),
  ]),
]

/** The node kinds that ARE principals, and therefore the kinds that carry the four figures. */
const PRINCIPAL_KINDS: ReadonlySet<string> = new Set(['person', 'agent'])

/** The `ops` letters that mean the grant can CHANGE the resource. `R` is not one, and neither is `AI`. */
const WRITE_OPS = /[CUDW]/

/** Read the graph with a `?node=` filter applied, asserting 200 the way the unfiltered helper does. */
const expectFilteredGraphRead = async (
  request: APIRequestContext,
  node: string
): Promise<AdminOrganisationGraphResponse> => {
  const response = await request.get(`${GRAPH_ENDPOINT}?node=${encodeURIComponent(node)}`)
  expect(response.status()).toBe(200)
  return decodeOrThrow(adminOrganisationGraphResponseSchema)(await response.json())
}

/** The id of the one node of `kind` carrying `label`, or `undefined`. */
const nodeIdFor = (
  graph: AdminOrganisationGraphResponse,
  kind: string,
  label: string
): string | undefined => graph.nodes.find((node) => node.kind === kind && node.label === label)?.id

/**
 * The loose shape of the findings counts and of each finding's `nodes`, read from the
 * raw body, so a missing key fails on the value the spec asserts rather than on a
 * decode error naming none of them.
 */
interface FindingsLayerBody {
  readonly findingsCount?: number
  readonly findingsBySeverity?: { critical?: number; warning?: number; notice?: number }
  readonly findings: ReadonlyArray<{
    id: string
    kind: string
    severity: string
    subjects: readonly string[]
    nodes?: readonly string[]
  }>
  readonly nodes: ReadonlyArray<{ id: string; kind: string; label: string }>
}

/** Read the graph's raw body, `?node=` applied when given, asserting 200. */
const expectFindingsLayerRead = async (
  request: APIRequestContext,
  node?: string
): Promise<FindingsLayerBody> => {
  const url =
    node === undefined ? GRAPH_ENDPOINT : `${GRAPH_ENDPOINT}?node=${encodeURIComponent(node)}`
  const response = await request.get(url)
  expect(response.status()).toBe(200)
  return (await response.json()) as FindingsLayerBody
}

/** How many findings carry each severity, counted from the list itself. */
const countBySeverity = (body: FindingsLayerBody) => ({
  critical: body.findings.filter((finding) => finding.severity === 'critical').length,
  warning: body.findings.filter((finding) => finding.severity === 'warning').length,
  notice: body.findings.filter((finding) => finding.severity === 'notice').length,
})

/**
 * Put Lea Fontaine in both `sales` and `office`, each team with a member of its
 * own, so the graph raises a `single-bridge` finding about her. Returns signed
 * in as the admin again.
 */
const seedBridge = async (
  request: APIRequestContext,
  createAuthenticatedUser: (data?: {
    email?: string
    password?: string
    name?: string
  }) => Promise<{ user: { id: string } }>,
  signIn: (data: { email: string; password: string }) => Promise<unknown>
): Promise<void> => {
  const bridge = await createAuthenticatedUser({
    email: 'lea.fontaine@example.com',
    password: 'FontainePass123!',
    name: 'Lea Fontaine',
  })
  const salesOnly = await createAuthenticatedUser({
    email: 'sam.okafor@example.com',
    password: 'OkaforPass123!',
    name: 'Sam Okafor',
  })
  const officeOnly = await createAuthenticatedUser({
    email: 'nina.duarte@example.com',
    password: 'DuartePass123!',
    name: 'Nina Duarte',
  })
  await signIn({ email: ADMIN.email, password: ADMIN.password })
  const teamsResponse = await request.get('/api/auth/organization/list-teams')
  expect(teamsResponse.status()).toBe(200)
  const { teams } = (await teamsResponse.json()) as {
    teams: ReadonlyArray<{ id: string; name: string }>
  }
  const teamId = (name: string) => teams.find((team) => team.name === name)?.id ?? ''
  for (const [name, userId] of [
    ['sales', bridge.user.id],
    ['sales', salesOnly.user.id],
    ['office', bridge.user.id],
    ['office', officeOnly.user.id],
  ] as const) {
    const added = await request.post('/api/auth/organization/add-team-member', {
      data: { teamId: teamId(name), userId },
    })
    expect(added.ok(), `adding ${userId} to ${name} failed`).toBe(true)
  }
}

/**
 * The four Reach figures, recomputed from the edges in the SAME body.
 *
 * The specs assert the published figures against this rather than against
 * hardcoded numbers, for the reason the ordering spec asserts a rule rather than
 * a sequence: a constant would pin this test to one fixture and would stop
 * meaning anything the first time a grant is added to it. What is being tested
 * is that the producer's arithmetic is the arithmetic the contract documents.
 */
const deriveFigures = (
  graph: AdminOrganisationGraphResponse,
  principalId: string
): { holds: number; reaches: number; writes: number; duplicateRoutes: number } => {
  const held = new Set(
    graph.edges
      .filter((edge) => edge.kind === 'member' && edge.from === principalId)
      .map((e) => e.to)
  )
  const grants = graph.edges.filter((edge) => edge.kind === 'grant' && held.has(edge.from))
  const sourcesPerResource = new Map<string, Set<string>>()
  for (const grant of grants) {
    const sources = sourcesPerResource.get(grant.to) ?? new Set<string>()
    sources.add(grant.from)
    sourcesPerResource.set(grant.to, sources)
  }
  return {
    holds: held.size,
    reaches: sourcesPerResource.size,
    writes: new Set(grants.filter((g) => WRITE_OPS.test(g.ops ?? '')).map((g) => g.to)).size,
    duplicateRoutes: [...sourcesPerResource.values()].filter((sources) => sources.size >= 2).length,
  }
}

/**
 * A row-predicate literal chosen to be unmistakable in a substring search.
 *
 * It is the oracle of -015: it exists in the configuration, an admin can read it
 * back from `/api/admin/config/schema` in the same test, and it must appear in
 * NO string of the graph body. A value like `'draft'` would match by accident
 * against a label one day and turn a real leak into a flaky test.
 */
const ROW_PREDICATE_LITERAL = 'ROW-SCOPE-LITERAL-7Q2X'

/**
 * The same instance, with the two narrowings a Matrix cell cannot show declared
 * on `invoices`: one column restricted to a named role, and one op whose rows
 * are filtered.
 *
 * Derived from `buildOrganisationApp()` rather than written fresh, and the table
 * ids and their ORDER are preserved deliberately — table identity is positional,
 * so a second app of a different shape is a different instance to the migration
 * guard rather than the same one with more configuration.
 */
const buildExceptionsApp = () => {
  const base = buildOrganisationApp()
  return {
    ...base,
    tables: base.tables.map((table) =>
      table.name === 'invoices'
        ? {
            ...table,
            permissions: {
              ...table.permissions,
              // A per-FIELD restriction: `amount` is narrower than the table.
              fields: [{ field: 'amount', read: ['engineer'] as readonly string[] }],
            },
            // A per-ROW predicate: reads of this table are filtered, and the
            // literal they are filtered against must never reach the wire.
            rowLevelPermissions: {
              read: {
                when: {
                  field: 'reference',
                  operator: 'eq' as const,
                  value: ROW_PREDICATE_LITERAL,
                },
              },
            },
          }
        : table
    ),
  }
}

/**
 * The same instance, minus the custom role ladder — the shape every install
 * that never customised `auth.roles` has, and therefore the one on which the
 * built-in `operator` alias is the only admin-tier reading available.
 *
 * The GRANTS go with the ladder, and that pairing is not tidying. AppSchema
 * cross-validates `permissions` against the declared roles and REFUSES to boot
 * a config whose table names a role no ladder defines — `Table 'invoices'
 * permissions reference undefined role 'engineer'` — so an app that drops
 * `auth.roles` and `auth.groups` must drop the `engineer` and `group:sales`
 * grants in the same breath, or there is no server to read a graph from. The
 * replacement grants name built-in roles only, which is exactly what an
 * uncustomised install has to work with.
 */
const buildDefaultLadderApp = () => {
  const base = buildOrganisationApp()
  return {
    ...base,
    auth: { strategies: [{ type: 'emailAndPassword' }] as const },
    tables: base.tables.map((table) =>
      table.name === 'invoices'
        ? {
            ...table,
            permissions: {
              read: ['member'] as readonly string[],
              create: ['admin'] as readonly string[],
              update: ['admin'] as readonly string[],
              delete: ['admin'] as readonly string[],
            },
          }
        : table
    ),
  }
}

test.describe('US-ADMIN-DASHBOARD-ORGANISATION-GRAPH: one read resolves the access graph the Organisation page draws', () => {
  test(
    'ADMIN-DASHBOARD-ORGANISATION-GRAPH-001: GET /api/admin/organisation/graph returns the resolved access graph for an admin',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: an admin signed in to an app with tables, a form, a bucket, an
      // automation, two roles and two groups — every node family the graph
      // claims to resolve has a real source.
      await startServerWithSchema(buildOrganisationApp(), { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: the admin reads the graph.
      const graph = await expectGraphRead(page.request)

      // THEN: the configured resources are ON the map. Asserting node COUNT
      // alone would pass against a producer that emitted the right number of
      // the wrong things, so this names them.
      const labelsByKind = (kind: string): readonly string[] =>
        graph.nodes.filter((node) => node.kind === kind).map((node) => node.label)

      expect(labelsByKind('table')).toEqual(
        expect.arrayContaining(['invoices', 'companies', 'materials'])
      )
      expect(labelsByKind('bucket')).toContain('uploads')
      expect(labelsByKind('form')).toContain('quote-request')
      expect(labelsByKind('automation')).toContain('deal-won-invoice')

      // AND: the grant sources the config declares are nodes too — the roles
      // ladder and the two groups. Without these the resource column has
      // nothing pointing at it and the "Map" is a list. A role or a team none
      // of whose `label`s is declared reads as its name made readable, the way
      // the app's own readers know it; the node id keeps the config name.
      expect(labelsByKind('role')).toEqual(expect.arrayContaining(['Engineer', 'Sales rep']))
      expect(labelsByKind('team')).toEqual(expect.arrayContaining(['Sales', 'Office']))
      const ids = new Set(graph.nodes.map((node) => node.id))
      for (const id of ['role:engineer', 'role:sales-rep', 'team:sales', 'team:office']) {
        expect(ids.has(id), `node ${id}`).toBe(true)
      }

      // AND: the bootstrapped admin is a principal. The account population is
      // the RUNTIME half of the graph, and it is the half config cannot supply.
      expect(labelsByKind('person')).toContain(ADMIN.name)

      // AND: `family` is present on exactly the resource kinds — the test the
      // Matrix's row grouping relies on to decide what is groupable.
      for (const node of graph.nodes) {
        expect(node.family !== undefined, `node ${node.id} (${node.kind}) family presence`).toBe(
          RESOURCE_KINDS.has(node.kind)
        )
      }

      // AND: a healthy read names no degraded source. Empty is the ONLY healthy
      // spelling — a named source would mean part of this graph is missing
      // rather than absent.
      expect(graph.degraded).toEqual([])

      // AND: the body timestamps its own derivation.
      expect(new Date(graph.generatedAt).toString()).not.toBe('Invalid Date')
    }
  )

  test(
    'ADMIN-DASHBOARD-ORGANISATION-GRAPH-002: every edge resolves to a node and every id is unique',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: an admin signed in to the organisation app.
      await startServerWithSchema(buildOrganisationApp(), { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: the admin reads the graph.
      const graph = await expectGraphRead(page.request)

      // THEN: there are edges to check. This is the anti-vacuity control and it
      // comes first: "every edge resolves to a node" is trivially true of an
      // empty array, so without this line a producer that emitted `edges: []`
      // would pass the whole test.
      expect(graph.edges.length).toBeGreaterThan(0)

      // AND: every endpoint resolves. This is the graph's defining invariant —
      // a schema cannot express a cross-field reference, so it can only be
      // asserted on a real body. An edge pointing at an id that was filtered
      // out of `nodes` draws a line to nowhere, which a lens renders as a
      // silently missing relationship rather than as an error.
      const nodeIds = new Set(graph.nodes.map((node) => node.id))
      const dangling = graph.edges.filter(
        (edge) => !nodeIds.has(edge.from) || !nodeIds.has(edge.to)
      )
      expect(
        dangling.map((edge) => `${edge.id}: ${edge.from} -> ${edge.to}`),
        'edges whose endpoints are not in `nodes`'
      ).toEqual([])

      // AND: ids are unique within each collection. A duplicate id makes two
      // different things one addressable thing, so selecting one selects both.
      expect(nodeIds.size, 'duplicate node ids').toBe(graph.nodes.length)
      expect(new Set(graph.edges.map((edge) => edge.id)).size, 'duplicate edge ids').toBe(
        graph.edges.length
      )
      expect(
        new Set(graph.findings.map((finding) => finding.id)).size,
        'duplicate finding ids'
      ).toBe(graph.findings.length)

      // AND: `ops` is present on exactly the `grant` edges — the Matrix fills
      // its quadrant glyph from those letters and has nothing to draw without
      // them, while an `ops` on a `member` edge would claim a permission that
      // standing in a team does not by itself confer.
      for (const edge of graph.edges) {
        expect(edge.ops !== undefined, `edge ${edge.id} (${edge.kind}) ops presence`).toBe(
          edge.kind === 'grant'
        )
      }
    }
  )

  test(
    'ADMIN-DASHBOARD-ORGANISATION-GRAPH-003: anonymous and member callers receive 404 while an admin receives 200 (anti-enumeration, S1)',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn, signOut, createAuthenticatedMember }) => {
      // GIVEN: a running app. `member` is the default app role and is
      // explicitly NOT in the admin tier {admin, operator}, so its requests
      // must be indistinguishable from unauthenticated ones.
      await startServerWithSchema(buildOrganisationApp(), { adminBootstrap: ADMIN })

      // WHEN: an unauthenticated caller hits the endpoint (defensive sign-out
      // to prevent session bleed across server restarts).
      await signOut()
      const anonymous = await page.request.get(GRAPH_ENDPOINT)

      // THEN: 404 — never 401/403. Anti-enumeration forbids leaking the admin
      // route surface to a caller who has no business knowing it exists.
      expect(anonymous.status()).toBe(404)

      // WHEN: a signed-in member tries the same endpoint.
      await createAuthenticatedMember({
        email: 'member@example.com',
        password: 'MemberPass123!',
        name: 'App Member',
      })
      const member = await page.request.get(GRAPH_ENDPOINT)

      // THEN: 404 as well — the non-admin tier learns nothing the anonymous
      // caller did not.
      expect(member.status()).toBe(404)

      // AND — THE POSITIVE CONTROL, without which this test is worthless: an
      // admin receives 200 from the same path. Both 404s above are satisfied by
      // a route that does not exist at all, so an absence assertion with no
      // presence assertion beside it proves the guard works by proving nothing
      // was ever built.
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      const admin = await page.request.get(GRAPH_ENDPOINT)
      expect(admin.status()).toBe(200)
    }
  )

  test(
    'ADMIN-DASHBOARD-ORGANISATION-GRAPH-004: every admin-tier caller reads the same graph — the operator alias and an app-declared top role alike',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn, signUp, adminSetRole }) => {
      // Two full server lifecycles (one per role vocabulary).
      test.setTimeout(120_000)

      // GIVEN: the organisation app, whose top declared role is `engineer` at
      // level 80. A config-declared TOP role reaches the operator plane, so
      // this is the "the app named its own admin" path.
      await startServerWithSchema(buildOrganisationApp(), { adminBootstrap: ADMIN })
      const engineer = await signUp({
        email: 'engineer@example.com',
        password: 'EngineerPass123!',
        name: 'Top Engineer',
      })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await adminSetRole(engineer.user.id, 'engineer')

      // WHEN: that caller signs in and reads the graph.
      await signIn({ email: 'engineer@example.com', password: 'EngineerPass123!' })
      const engineerGraph = await expectGraphRead(page.request)

      // THEN: the same canonical shape the admin gets — the read is uniform
      // across the tier rather than scoped to what each caller may reach. This
      // page explains the configuration; it is not a personalised view of it.
      expect(engineerGraph.nodes.length).toBeGreaterThan(0)
      expect(engineerGraph.degraded).toEqual([])

      // GIVEN: an app that declares no role called `operator`, so the built-in
      // alias is the only reading available — the shape every install that
      // never customised its ladder has. Its grants name built-in roles only,
      // because a config that drops `auth.roles` while keeping a table that
      // references one is refused before the server starts (see
      // `buildDefaultLadderApp`).
      await startServerWithSchema(buildDefaultLadderApp(), { adminBootstrap: ADMIN })
      const operator = await signUp({
        email: 'operator@example.com',
        password: 'OperatorPass123!',
        name: 'Legacy Operator',
      })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await adminSetRole(operator.user.id, 'operator')

      // WHEN: the legacy operator signs in and reads the graph.
      await signIn({ email: 'operator@example.com', password: 'OperatorPass123!' })
      const operatorGraph = await expectGraphRead(page.request)

      // THEN: 200 with a real graph. The operator tier is a READ tier, and this
      // is a read — gating it to `admin` alone would make the console's most
      // explanatory page invisible to the role that exists to inspect things.
      expect(operatorGraph.nodes.length).toBeGreaterThan(0)
    }
  )

  test(
    'ADMIN-DASHBOARD-ORGANISATION-GRAPH-005: the query count stays under its ceiling and does not grow when the instance gains principals',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn, signUp }) => {
      // The cost bound, stated in the one form that holds on any machine.
      //
      // The graph's runtime half is three queries: the account population, ONE
      // join over team membership, and the automation pause list. The N+1 this guards
      // against is one list-team-members call per team, the shape
      // `OrganizationTeamRepository.listTeamMembers(teamId)` invites.
      //
      // A ceiling alone would not catch it: on an instance with two groups and
      // one account, a per-principal query is a rounding error. The INVARIANCE
      // half is what makes this test able to fail for the right reason.
      const QUERY_CEILING = 14

      // GIVEN: an admin signed in, with the query-count seam reporting. The
      // header is off by default — an always-on count would let an anonymous
      // caller tell "404 because absent" from "404 because forbidden" by
      // counting queries, which is the S1 leak the toggle exists to prevent.
      await startServerWithSchema(buildOrganisationApp(), {
        adminBootstrap: ADMIN,
        env: { SOVRIUM_DB_QUERY_HEADER: 'on' },
      })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // Burn the one-time warm-ups, so the two measurements below differ only
      // in how many principals the instance holds: the per-process one, and
      // the per-session one. The first API request of a new session finds no
      // remembered identity and resolves the caller in full; every later read
      // of that session reuses it. Both measurements are therefore WARM reads.
      const warmup = await page.request.get(GRAPH_ENDPOINT)
      expect(warmup.status()).toBe(200)

      // WHEN: the graph is read on an instance with one account.
      const small = await page.request.get(GRAPH_ENDPOINT)
      expect(small.status()).toBe(200)
      const smallCount = expectQueryCount(small)

      // THEN: it is within the ceiling — the three graph queries plus the
      // session and guard work the admin plane charges every read.
      expect(
        smallCount,
        `the graph read issued ${smallCount} queries against a ceiling of ${QUERY_CEILING}`
      ).toBeLessThanOrEqual(QUERY_CEILING)

      // WHEN: five more principals join, each of whom could be asked about
      // their teams individually.
      for (const index of [1, 2, 3, 4, 5]) {
        await signUp({
          email: `principal-${index}@example.com`,
          password: 'PrincipalPass123!',
          name: `Principal ${index}`,
        })
      }
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // The sign-in opened a new session, so its first read pays the caller
      // resolution once. That cold read is still bounded by the same ceiling,
      // and it is burnt here so the comparison below stays warm against warm.
      const sessionWarmup = await page.request.get(GRAPH_ENDPOINT)
      expect(sessionWarmup.status()).toBe(200)
      const coldCount = expectQueryCount(sessionWarmup)
      expect(
        coldCount,
        `the first graph read of a new session issued ${coldCount} queries against a ceiling of ${QUERY_CEILING}`
      ).toBeLessThanOrEqual(QUERY_CEILING)

      const larger = await page.request.get(GRAPH_ENDPOINT)
      expect(larger.status()).toBe(200)
      const largerCount = expectQueryCount(larger)

      // THEN: the graph HAS grown — the control that proves the second read
      // actually saw the new accounts. Without it, a producer that cached the
      // first body would satisfy the invariance below by doing no work at all.
      const largerGraph = decodeOrThrow(adminOrganisationGraphResponseSchema)(await larger.json())
      const smallGraph = decodeOrThrow(adminOrganisationGraphResponseSchema)(await small.json())
      expect(personCount(largerGraph)).toBe(personCount(smallGraph) + 5)

      // AND: it cost exactly what the small instance cost. Six principals are
      // resolved by the same three queries as one, which is the N+1 invariant
      // stated without an absolute number.
      // cost-compare: uncached -- the organisation graph is an admin read the read-set cache never keeps
      expect(
        largerCount,
        `six principals issued ${largerCount} queries against ${smallCount} for one; ` +
          'a difference means the read resolves something per principal'
      ).toBe(smallCount)
    }
  )

  test(
    'ADMIN-DASHBOARD-ORGANISATION-GRAPH-006: findings are ordered by blast radius with unbounded exposure first, and severity follows it',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: an admin signed in to an app arranged to expose BOTH classes —
      // an unauthenticated write (`quote-request`) and an open-rung read
      // (`companies`, `materials`).
      await startServerWithSchema(buildOrganisationApp(), { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: the admin reads the graph.
      const graph = await expectGraphRead(page.request)

      // THEN: there are at least two findings, of at least two blast-radius
      // classes. This is the anti-vacuity control: on a single finding, and on
      // findings that are all `unbounded`, "correctly ordered" is true of every
      // implementation including one that does not sort at all.
      expect(graph.findings.length).toBeGreaterThanOrEqual(2)
      expect(new Set(graph.findings.map((finding) => finding.blastRadius)).size).toBeGreaterThan(1)

      // AND: the app's unauthenticated write is reported, as unbounded. An
      // anonymous exposure is not a large number, it is the absence of one —
      // nothing counts the people who have not signed up yet.
      const publicWrite = graph.findings.find((finding) => finding.kind === 'public-write')
      expect(
        publicWrite,
        'the unauthenticated write on `quote-request` is not reported'
      ).toBeDefined()
      expect(publicWrite?.blastRadius).toBe('unbounded')

      // AND: the open-rung read is reported with a COUNTABLE radius — the
      // contrast that makes the ordering rule do work.
      const openRead = graph.findings.find((finding) => finding.kind === 'open-rung-read')
      expect(openRead, 'the `read: all` grant on companies/materials is not reported').toBeDefined()
      expect(typeof openRead?.blastRadius).toBe('number')

      // AND: every unbounded finding sorts above every finite one, and the
      // finite ones descend. Written as an index comparison rather than a
      // hand-checked pair, so it still holds when a fourth finding appears.
      const ranks = graph.findings.map((finding) => blastRank(finding.blastRadius))
      expect(ranks, 'findings are not ordered by blast radius, descending').toEqual(
        [...ranks].sort((left, right) => right - left)
      )

      // AND: severity is derived from the radius rather than chosen. An
      // operator who cannot reproduce the ranking cannot trust it, so the
      // mapping is an equivalence in both directions.
      for (const finding of graph.findings) {
        expect(
          finding.severity === 'critical',
          `finding ${finding.id} severity against blastRadius ${String(finding.blastRadius)}`
        ).toBe(finding.blastRadius === 'unbounded')
      }
    }
  )

  test(
    'ADMIN-DASHBOARD-ORGANISATION-GRAPH-007: an unreadable source degrades the graph and names itself rather than failing the read',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn, executeQuery }) => {
      // GIVEN: an admin signed in to the organisation app, healthy.
      await startServerWithSchema(buildOrganisationApp(), { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: the graph is read while every source is readable.
      const healthy = await expectGraphRead(page.request)

      // THEN: nothing is named. This is the CONTROL half: without it, an
      // implementation that named every source on every read would satisfy the
      // degraded assertion below and tell the operator nothing.
      expect(healthy.degraded).toEqual([])
      expect(healthy.nodes.some((node) => node.kind === 'automation')).toBe(true)

      // WHEN: one source stops being readable — modelled by removing the table
      // the automation-state read depends on, the one degradation channel an
      // E2E caller can drive deterministically. The pause ledger is chosen
      // deliberately over the account table: dropping `auth.user` would break
      // the admin's own session and turn this into a 404 test.
      await executeQuery('DROP TABLE IF EXISTS system.automation_pauses CASCADE')

      // THEN: the read still answers 200 with a decodable graph. An operator
      // whose pause ledger is unavailable must still be able to see who can
      // reach what — a partial answer is the product, a 500 is not.
      const degraded = await expectGraphRead(page.request)

      // AND: the unreadable source NAMES ITSELF. This is the whole point. A
      // silent fallback would turn "this automation is not paused" into "there
      // is no automation state", and the operator would read calm where the
      // truth is an outage.
      expect(degraded.degraded.length).toBeGreaterThan(0)
      expect(degraded.degraded.join(' ')).toContain('automation')

      // AND: the sources that ARE readable still contribute. Degradation is
      // per-source, not a whole-body fallback: losing the pause ledger must not
      // cost the operator the access graph they came for.
      expect(degraded.nodes.some((node) => node.kind === 'table')).toBe(true)
      expect(degraded.nodes.some((node) => node.kind === 'person')).toBe(true)
    }
  )

  test(
    'ADMIN-DASHBOARD-ORGANISATION-GRAPH-008: the graph names people and never their email addresses (S4)',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn, signUp }) => {
      // GIVEN: an admin signed in, and a second account whose address is
      // distinctive enough that a substring search for it cannot match by
      // accident.
      const SUBJECT_EMAIL = 'lea.fontaine@example.com'
      await startServerWithSchema(buildOrganisationApp(), { adminBootstrap: ADMIN })
      await signUp({
        email: SUBJECT_EMAIL,
        password: 'FontainePass123!',
        name: 'Lea Fontaine',
      })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: the admin reads the graph.
      const graph = await expectGraphRead(page.request)

      // THEN: the person IS on the map, by display name. Asserting only the
      // absence of the address would pass against a build that omitted the
      // account entirely, so the presence assertion comes first.
      expect(graph.nodes.map((node) => node.label)).toContain('Lea Fontaine')

      // AND: the address appears in NO rendered string — not a label, not a
      // detail, not a finding message, not a subject. The likeliest real leak
      // here is a `person` node assembled by spreading a directory row, which
      // carries `email` whether or not anyone wanted it.
      const leaked = renderedStrings(graph).filter((value) => value.includes(SUBJECT_EMAIL))
      expect(leaked, 'rendered strings carrying an account email address').toEqual([])

      // AND — THE POSITIVE CONTROL: the same admin CAN read that address from
      // the users directory in the same session. Without this, the absence
      // above is satisfied by an instance where the account has no address at
      // all, and the S4 assertion proves nothing about the graph's discipline.
      const directory = await page.request.get('/api/admin/users')
      expect(directory.status()).toBe(200)
      const users = decodeOrThrow(adminUsersDirectoryResponseSchema)(await directory.json())
      expect(users.users.map((user) => user.email)).toContain(SUBJECT_EMAIL)
    }
  )

  // -- WHAT THE LENSES READ BEYOND NODES AND EDGES.
  //
  // Four things:
  //
  //   -009 an edge names its ends, so a relationship table prints the person's name
  //         rather than an account key
  //   -010  a principal carries the four figures the Reach panel reads
  //   -011 `?node=` narrows the graph to one subject (-012 and -013: the same parameter
  //   for an unknown subject, its posture and its cost bound)
  //   -014  the per-field and the per-row narrowings a Matrix cell cannot show
  //   -015
  // ==========================================================================

  test(
    'ADMIN-DASHBOARD-ORGANISATION-GRAPH-009: every edge names both of its ends, so a relationship reads without a join',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: an admin signed in to the organisation app. The bootstrapped
      // account is the one that matters here: its node id is the account's
      // opaque key, so it is the endpoint whose id a human cannot read.
      await startServerWithSchema(buildOrganisationApp(), { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: the admin reads the graph.
      const graph = await expectGraphRead(page.request)

      // THEN: there are edges to check — the anti-vacuity control, because
      // "every edge names its ends" is trivially true of an empty array.
      expect(graph.edges.length).toBeGreaterThan(0)

      // AND: every edge's two labels are the labels of the nodes its two ids
      // resolve to. Asserting mere PRESENCE would pass against a producer that
      // filled both keys with the id it already had.
      const labelById = new Map(graph.nodes.map((node) => [node.id, node.label]))
      for (const edge of graph.edges) {
        expect(edge.fromLabel, `edge ${edge.id} fromLabel`).toBe(labelById.get(edge.from))
        expect(edge.toLabel, `edge ${edge.id} toLabel`).toBe(labelById.get(edge.to))
      }

      // AND: at least one edge leaves a PERSON, and its label is that person's
      // display name rather than the account key. The previous assertion alone would be
      // satisfied on an instance whose graph happens to draw no people at all.
      const personIds = new Set(
        graph.nodes.filter((node) => node.kind === 'person').map((node) => node.id)
      )
      const personEdges = graph.edges.filter((edge) => personIds.has(edge.from))
      expect(personEdges.length, 'edges leaving a person node').toBeGreaterThan(0)
      for (const edge of personEdges) {
        expect(edge.fromLabel, `edge ${edge.id} must not print an id`).not.toContain('person:')
      }
      expect(personEdges.map((edge) => edge.fromLabel)).toContain(ADMIN.name)

      // AND: naming the person did not name their address (S4). The sweep covers
      // every label key.
      const leaked = renderedStrings(graph).filter((value) => value.includes(ADMIN.email))
      expect(leaked, 'rendered strings carrying an account email address').toEqual([])
    }
  )

  test(
    'ADMIN-DASHBOARD-ORGANISATION-GRAPH-010: a principal carries the four structural figures, and they agree with the edges beside them',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: an admin signed in. The bootstrapped account stands in `admin`,
      // which the fixture's `invoices` table grants `delete` to — so at least
      // one principal genuinely holds a source that reaches a writable resource.
      await startServerWithSchema(buildOrganisationApp(), { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: the admin reads the graph.
      const graph = await expectGraphRead(page.request)

      // THEN: the four figures are present on exactly the principal kinds. The
      // presence TEST is two-sided on purpose: a resource carrying `holds: 0`
      // asserts a fact about a thing that has no such fact, and `family` is
      // already tested this way for the same reason.
      for (const node of graph.nodes) {
        expect(node.holds !== undefined, `node ${node.id} (${node.kind}) figures presence`).toBe(
          PRINCIPAL_KINDS.has(node.kind)
        )
      }

      // AND: on every principal, each published figure equals the one the edges
      // in this same body produce. This is the whole point — a count nobody can
      // reproduce from the graph beside it is a number an operator cannot trust,
      // which is the argument `blastRadius` and `severity` already carry.
      const principals = graph.nodes.filter((node) => PRINCIPAL_KINDS.has(node.kind))
      expect(principals.length, 'principal nodes').toBeGreaterThan(0)
      for (const principal of principals) {
        const derived = deriveFigures(graph, principal.id)
        expect(
          {
            holds: principal.holds,
            reaches: principal.reaches,
            writes: principal.writes,
            duplicateRoutes: principal.duplicateRoutes,
          },
          `figures for ${principal.id} must agree with this body's own edges`
        ).toEqual(derived)
      }

      // AND — THE ANTI-VACUITY CONTROL: at least one principal actually holds
      // something and reaches something. Without it, a producer that emitted
      // four zeroes for every principal would satisfy the agreement above on an
      // instance whose graph happens to have no member edges.
      expect(
        principals.some((principal) => (principal.holds ?? 0) > 0 && (principal.reaches ?? 0) > 0),
        'at least one principal holds a source that reaches a resource'
      ).toBe(true)
    }
  )

  test(
    'ADMIN-DASHBOARD-ORGANISATION-GRAPH-011: node narrows the graph to one subject and the body says what it was narrowed to',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: an admin signed in, and the whole graph read once so the
      // narrowed one can be compared against it rather than against a constant.
      await startServerWithSchema(buildOrganisationApp(), { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      const whole = await expectGraphRead(page.request)

      const invoices = nodeIdFor(whole, 'table', 'invoices')
      const companies = nodeIdFor(whole, 'table', 'companies')
      expect(invoices, 'the invoices table must be on the unfiltered map').toBeDefined()
      expect(companies, 'the companies table must be on the unfiltered map').toBeDefined()

      // WHEN: the admin narrows the read to one resource.
      const narrowed = await expectFilteredGraphRead(page.request, invoices ?? '')

      // THEN: the body says what it was narrowed to. Without this echo a caller
      // cannot tell a server that honoured the filter from one that ignored an
      // unknown parameter — and those two look identical in the worst possible
      // direction, since the second renders "this subject reaches everything".
      expect(narrowed.appliedNode).toBe(invoices)

      // AND: the subject is on the narrowed map.
      expect(narrowed.nodes.map((node) => node.id)).toContain(invoices)

      // AND: it is genuinely narrower. This is the discriminating half: every
      // other assertion here is satisfied by a server that returns the whole
      // graph and echoes the parameter.
      expect(
        narrowed.nodes.length,
        `narrowing to ${String(invoices)} returned ${narrowed.nodes.length} of ${whole.nodes.length} nodes`
      ).toBeLessThan(whole.nodes.length)

      // AND: an unrelated resource is gone. `companies` is granted separately
      // and neither reaches `invoices` nor is reached from it.
      expect(narrowed.nodes.map((node) => node.id)).not.toContain(companies)

      // AND: what explains the subject is KEPT — every grant source that reaches
      // it upstream. A filter that returned the node alone would be narrower
      // still and would answer nothing.
      const grantSources = whole.edges
        .filter((edge) => edge.kind === 'grant' && edge.to === invoices)
        .map((edge) => edge.from)
      expect(grantSources.length, 'grant sources reaching invoices').toBeGreaterThan(0)
      for (const source of grantSources) {
        expect(
          narrowed.nodes.map((node) => node.id),
          `source ${source} must survive`
        ).toContain(source)
      }

      // AND: the graph is still a graph — the referential invariant survives the
      // filter, which is exactly what an endpoint that filtered nodes without
      // filtering edges would break.
      const narrowedIds = new Set(narrowed.nodes.map((node) => node.id))
      for (const edge of narrowed.edges) {
        expect(narrowedIds.has(edge.from), `edge ${edge.id} from`).toBe(true)
        expect(narrowedIds.has(edge.to), `edge ${edge.id} to`).toBe(true)
      }

      // AND: the findings did NOT narrow. They describe the instance, not the
      // subject, and a list that shrank when an operator clicked a table would
      // be reporting that the exposure went away.
      expect(narrowed.findings.map((finding) => finding.id)).toEqual(
        whole.findings.map((finding) => finding.id)
      )
      expect(narrowed.degraded).toEqual(whole.degraded)
    }
  )

  test(
    'ADMIN-DASHBOARD-ORGANISATION-GRAPH-012: an unknown node is an empty graph and a non-admin still gets 404, never a 400 that confirms the route',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn, signOut, createAuthenticatedMember }) => {
      // GIVEN: a running app.
      await startServerWithSchema(buildOrganisationApp(), { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: an admin narrows to an id that names nothing in this instance.
      const unknown = await expectFilteredGraphRead(page.request, 'table:no-such-table')

      // THEN: an empty graph and a 200 — not a 404. This route already answers
      // 404 to a caller without the tier, so a second meaning for that status
      // would leave a client unable to tell "you may not read this" from "no
      // such node". Between an admin and the ids inside their own configuration
      // there is nothing to enumerate.
      expect(unknown.nodes).toEqual([])
      expect(unknown.edges).toEqual([])
      expect(unknown.exceptions).toEqual([])

      // AND: the echo still names what was asked for, so an empty body says what
      // it was empty OF rather than reading as an instance with no graph.
      expect(unknown.appliedNode).toBe('table:no-such-table')

      // AND: the instance-level facts are untouched — the same rule as -011,
      // asserted on the path where the subject does not exist at all.
      const whole = await expectGraphRead(page.request)
      expect(unknown.findings.map((finding) => finding.id)).toEqual(
        whole.findings.map((finding) => finding.id)
      )

      // WHEN: an unauthenticated caller supplies the parameter.
      await signOut()
      const anonymous = await page.request.get(`${GRAPH_ENDPOINT}?node=table:invoices`)

      // THEN: 404, exactly as on the bare path. A parameter must not become a
      // second way to discover the route.
      expect(anonymous.status()).toBe(404)

      // WHEN: a caller without the tier supplies a MALFORMED parameter — the
      // shape that would 400 at a validator running before the guard.
      await createAuthenticatedMember({
        email: 'member@example.com',
        password: 'MemberPass123!',
        name: 'App Member',
      })
      const member = await page.request.get(`${GRAPH_ENDPOINT}?node=`)

      // THEN: still 404. A 400 here would confirm the route exists AND that it
      // takes this parameter — the enumeration oracle an ordering mistake
      // between the guard and the query validator creates, which no test of the
      // bare path can catch.
      expect(
        member.status(),
        'a malformed parameter must not answer 400 to a caller who may not know the route exists'
      ).toBe(404)

      // AND — THE POSITIVE CONTROL: the admin gets a real 400 for the same
      // malformed request, which is what proves the validator runs at all and
      // that the two 404s above are the guard rather than an absent route.
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      const malformed = await page.request.get(`${GRAPH_ENDPOINT}?node=`)
      expect(malformed.status()).toBe(400)
    }
  )

  test(
    'ADMIN-DASHBOARD-ORGANISATION-GRAPH-013: narrowing to a node costs no extra query — the filter is a fold, not a lookup',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: an admin signed in with the query-count seam reporting.
      await startServerWithSchema(buildOrganisationApp(), {
        adminBootstrap: ADMIN,
        env: { SOVRIUM_DB_QUERY_HEADER: 'on' },
      })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // Burn the one-time per-process warm-up, so the two measurements below
      // differ only in whether a parameter was supplied.
      const warmup = await page.request.get(GRAPH_ENDPOINT)
      expect(warmup.status()).toBe(200)

      // WHEN: the whole graph is read.
      const whole = await page.request.get(GRAPH_ENDPOINT)
      expect(whole.status()).toBe(200)
      const wholeCount = expectQueryCount(whole)
      const wholeGraph = decodeOrThrow(adminOrganisationGraphResponseSchema)(await whole.json())

      const person = wholeGraph.nodes.find((node) => node.kind === 'person')
      expect(person, 'a principal to narrow to').toBeDefined()

      // WHEN: the same graph is read narrowed to one principal.
      const narrowed = await page.request.get(
        `${GRAPH_ENDPOINT}?node=${encodeURIComponent(person?.id ?? '')}`
      )
      expect(narrowed.status()).toBe(200)
      const narrowedCount = expectQueryCount(narrowed)

      // THEN: the narrowed read DID narrow — the control that stops the cost
      // assertion below from passing against a server that ignores the
      // parameter and therefore obviously costs the same.
      const narrowedGraph = decodeOrThrow(adminOrganisationGraphResponseSchema)(
        await narrowed.json()
      )
      expect(narrowedGraph.appliedNode).toBe(person?.id)
      expect(narrowedGraph.nodes.length).toBeLessThan(wholeGraph.nodes.length)

      // AND: it cost exactly what the whole graph cost. The narrowing is a fold
      // over a graph already in memory, and the tempting implementation — "fetch
      // this principal's memberships" — is a fourth query the cost bound forbids
      // and would reintroduce per-principal work.
      // cost-compare: uncached -- the organisation graph is an admin read the read-set cache never keeps
      expect(
        narrowedCount,
        `the narrowed read issued ${narrowedCount} queries against ${wholeCount} for the whole graph; ` +
          'a difference means the filter resolves something from the database'
      ).toBe(wholeCount)
    }
  )

  test(
    'ADMIN-DASHBOARD-ORGANISATION-GRAPH-014: a field-level restriction is published as an exception naming the field and the roles',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: an admin signed in to an instance whose `invoices` table narrows
      // one column: `amount` is readable by `engineer` where the table itself is
      // readable by the sales group too.
      await startServerWithSchema(buildExceptionsApp(), { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: the admin reads the graph.
      const graph = await expectGraphRead(page.request)

      // THEN: the narrowing is on the wire. The Matrix's cell for
      // `invoices × engineer` says "read", and that is not the whole truth — the
      // exception is the only thing on this body that can say so.
      const fieldExceptions = graph.exceptions.filter((exception) => exception.scope === 'field')
      expect(fieldExceptions.length, 'field-scope exceptions').toBeGreaterThan(0)

      const amount = fieldExceptions.find((exception) => exception.field === 'amount')
      expect(amount, 'an exception naming the restricted column').toBeDefined()
      expect(amount?.resource).toBe('invoices')
      expect(amount?.op).toBe('read')

      // AND: the roles are published verbatim, under a rung that says the grant
      // is role-shaped. A `read: ['engineer']` restriction narrowed to nothing
      // would be indistinguishable from one narrowed to everybody.
      expect(amount?.rung).toBe('roles')
      expect(amount?.roles).toEqual(['engineer'])

      // AND: the exception addresses its resource the way everything else on
      // this body addresses a node, so the Matrix can mark the row it belongs
      // under rather than matching on a name.
      const nodeIds = new Set(graph.nodes.map((node) => node.id))
      for (const exception of graph.exceptions) {
        expect(
          nodeIds.has(exception.resourceNodeId),
          `exception ${exception.id} resourceNodeId must resolve to a node`
        ).toBe(true)
      }
      expect(amount?.resourceNodeId).toBe(nodeIdFor(graph, 'table', 'invoices'))

      // AND: ids are unique within the list, as they are within every other one.
      const ids = graph.exceptions.map((exception) => exception.id)
      expect(new Set(ids).size, 'exception ids must be unique').toBe(ids.length)

      // AND — THE NEGATIVE CONTROL: a table that declares no narrowing produces
      // no exception. Without it, a producer emitting one row per field of every
      // table would satisfy everything above and turn this list into a census.
      expect(
        graph.exceptions.map((exception) => exception.resource),
        'a table with no declared narrowing must contribute no exception'
      ).not.toContain('companies')
    }
  )

  test(
    'ADMIN-DASHBOARD-ORGANISATION-GRAPH-015: a row-level predicate is published as the fields it scopes on, and never as the value it compares against',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: an admin signed in to an instance whose `invoices` reads are
      // filtered by a predicate on `reference`, compared against a literal
      // distinctive enough that a substring search for it cannot match by
      // accident.
      await startServerWithSchema(buildExceptionsApp(), { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: the admin reads the graph.
      const graph = await expectGraphRead(page.request)

      // THEN: the scoping is on the wire, named by the field it keys on. What an
      // operator needs from a row predicate is not the comparison but the fact
      // that reads of this table are filtered at all, and on what.
      const rowExceptions = graph.exceptions.filter((exception) => exception.scope === 'row')
      expect(rowExceptions.length, 'row-scope exceptions').toBeGreaterThan(0)

      const scoped = rowExceptions.find((exception) => exception.field === 'reference')
      expect(scoped, 'an exception naming the predicate field').toBeDefined()
      expect(scoped?.resource).toBe('invoices')
      expect(scoped?.op).toBe('read')

      // AND: a predicate names no role, so the two role keys are ABSENT rather
      // than empty — a `rung` on a row exception would claim the scoping is
      // role-shaped, which it is not.
      expect(scoped?.rung).toBeUndefined()
      expect(scoped?.roles).toBeUndefined()

      // AND: the configured VALUE appears nowhere in the body — not in a
      // rendered detail, not in a field, not anywhere. This is the S4 line the
      // exceptions list is drawn on: every string here is a NAME or a sentence
      // about names, and a predicate literal is the first thing that would not
      // be. The search is over the whole serialised body rather than over the
      // rendered strings, because the point is that no key carries it.
      expect(
        JSON.stringify(graph),
        'the row predicate literal must not reach the wire in any field'
      ).not.toContain(ROW_PREDICATE_LITERAL)

      // AND — THE POSITIVE CONTROL: the same admin CAN read that literal from
      // the config reflection in the same session. Without it the absence above
      // is satisfied by an instance where the predicate was never configured,
      // and the S4 assertion proves nothing about this body's discipline.
      const config = await page.request.get('/api/admin/config/schema')
      expect(config.status()).toBe(200)
      expect(
        JSON.stringify(await config.json()),
        'the literal must exist to be leaked, or the absence above means nothing'
      ).toContain(ROW_PREDICATE_LITERAL)
    }
  )

  // -016 to -018: the findings count and each finding's nodes. These three read the raw
  // body before decoding it, so a missing key fails on the value it asserts.
  test(
    'ADMIN-DASHBOARD-ORGANISATION-GRAPH-016: the findings count and the severity totals agree with the findings list',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: an admin signed in to the app arranged to raise an unbounded
      // public write and a bounded open-rung read — two severities at least
      await startServerWithSchema(buildOrganisationApp(), { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: the admin reads the graph
      const body = await expectFindingsLayerRead(page.request)

      // THEN: there is something to count, across more than one severity —
      // without it a count of zero and empty totals would agree with anything
      expect(body.findings.length).toBeGreaterThanOrEqual(2)
      expect(new Set(body.findings.map((finding) => finding.severity)).size).toBeGreaterThan(1)

      // AND: the count is the list's length
      expect(body.findingsCount).toBe(body.findings.length)

      // AND: the totals count each severity and sum to the count
      const totals = countBySeverity(body)
      expect(body.findingsBySeverity).toEqual(totals)
      expect(totals.critical + totals.warning + totals.notice).toBe(body.findingsCount)

      // AND: the body still decodes against the contract
      decodeOrThrow(adminOrganisationGraphResponseSchema)(body)
    }
  )

  test(
    'ADMIN-DASHBOARD-ORGANISATION-GRAPH-017: each finding names the nodes it concerns, and every one resolves to a node of the graph',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn, createAuthenticatedUser }) => {
      // GIVEN: the app raising a public write and an open-rung read, and Lea
      // Fontaine standing alone between the `sales` and `office` teams
      await startServerWithSchema(buildOrganisationApp(), { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await seedBridge(page.request, createAuthenticatedUser, signIn)

      // WHEN: the admin reads the graph
      const body = await expectFindingsLayerRead(page.request)
      const nodeIds = new Set(body.nodes.map((node) => node.id))
      const idOf = (kind: string, label: string) =>
        body.nodes.find((node) => node.kind === kind && node.label === label)?.id

      // THEN: every finding names at least one node, and each resolves
      for (const finding of body.findings) {
        expect(finding.nodes?.length ?? 0, `${finding.id} names no node`).toBeGreaterThan(0)
        for (const id of finding.nodes ?? []) {
          expect(nodeIds.has(id), `${finding.id} names ${id}, which is not a node`).toBe(true)
        }
      }

      // AND: the public write names the form it is about
      const publicWrite = body.findings.find(
        (finding) => finding.kind === 'public-write' && finding.subjects.includes('quote-request')
      )
      expect(publicWrite, 'the public write on quote-request').toBeDefined()
      expect(publicWrite?.nodes).toContain(idOf('form', 'quote-request'))

      // AND: the open-rung read names the table it is about
      const openRead = body.findings.find(
        (finding) => finding.kind === 'open-rung-read' && finding.subjects.includes('companies')
      )
      expect(openRead, 'the open-rung read on companies').toBeDefined()
      expect(openRead?.nodes).toContain(idOf('table', 'companies'))

      // AND: the single bridge names the person and both teams she joins
      const bridge = body.findings.find((finding) => finding.kind === 'single-bridge')
      expect(bridge, 'the single bridge between sales and office').toBeDefined()
      expect(bridge?.nodes).toEqual(
        expect.arrayContaining([
          idOf('person', 'Lea Fontaine'),
          idOf('team', 'Sales'),
          idOf('team', 'Office'),
        ])
      )
    }
  )

  test(
    'ADMIN-DASHBOARD-ORGANISATION-GRAPH-018: under node= the findings count, the severity totals and each finding nodes ride through unnarrowed',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: an admin and the unfiltered read, as the control
      await startServerWithSchema(buildOrganisationApp(), { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      const whole = await expectFindingsLayerRead(page.request)
      const invoices = whole.nodes.find(
        (node) => node.kind === 'table' && node.label === 'invoices'
      )
      expect(invoices, 'the invoices table node').toBeDefined()

      // WHEN: the admin narrows the graph to the invoices table
      const narrowed = await expectFindingsLayerRead(page.request, invoices!.id)

      // THEN: the graph did narrow — the control that the filter applied
      expect(narrowed.nodes.length).toBeLessThan(whole.nodes.length)

      // AND: the count and the totals are the instance's, unchanged
      expect(whole.findingsCount).toBe(whole.findings.length)
      expect(narrowed.findingsCount).toBe(whole.findingsCount)
      expect(narrowed.findingsBySeverity).toEqual(whole.findingsBySeverity)

      // AND: each finding names the same nodes as on the whole graph
      const nodesById = (body: FindingsLayerBody) =>
        Object.fromEntries(body.findings.map((finding) => [finding.id, finding.nodes]))
      expect(nodesById(narrowed)).toEqual(nodesById(whole))
      expect(Object.values(nodesById(whole)).every((nodes) => (nodes?.length ?? 0) > 0)).toBe(true)
    }
  )
})

// ============================================================================
// Findings a configuration has answered.
//
// Two permission shapes are not exposures to review, and the graph does not count them:
// a read open to every signed-in account that a row rule then narrows to the caller's
// own rows (each account reads only what it owns), and a finding an ACCEPTED decision
// of the register names in `accepts`. The second is still shown, apart, with the
// decision that accepted it.
// ============================================================================

/** A row rule that lets a signed-in account read the rows it owns, and no others. */
const OWN_ROWS_READ = {
  read: { when: { field: 'owner', operator: 'eq' as const, value: '$currentUser.id' } },
}

/**
 * A notebook app: `notes` is read by every signed-in account but narrowed to
 * the caller's own rows; `memos` carries the same grant and no row rule, the
 * control that is still an open read.
 */
const buildOwnRowsApp = () => ({
  name: 'admin-organisation-own-rows-app',
  auth: { strategies: [{ type: 'emailAndPassword' }] as const },
  tables: [
    {
      id: 1,
      name: 'notes',
      permissions: { read: 'authenticated' as const, create: 'authenticated' as const },
      rowLevelPermissions: OWN_ROWS_READ,
      fields: [
        { id: 1, name: 'title', type: 'single-line-text' as const, required: true },
        { id: 2, name: 'owner', type: 'created-by' as const },
      ],
    },
    {
      id: 2,
      name: 'memos',
      permissions: { read: 'authenticated' as const, create: 'authenticated' as const },
      fields: [
        { id: 1, name: 'title', type: 'single-line-text' as const, required: true },
        { id: 2, name: 'owner', type: 'created-by' as const },
      ],
    },
  ],
})

/** The decision fields every record of the register carries, apart from its id, title, status and accepts. */
const DECISION_PROSE = {
  date: '2026-11-20',
  deciders: ['Léa Fontaine'],
  context: 'The Organisation page flagged a permission the business chose on purpose.',
  decision: 'The permission stays as it is, and the review is recorded here.',
  consequences: 'The console lists the finding as accepted and stops counting it.',
} as const

/**
 * A storefront that publishes on purpose: the quote form takes requests from
 * visitors who are not signed in, and every account may read the price list.
 * An accepted decision accepts both. `stock` is read by every account too, and
 * the decision that accepted it was SUPERSEDED: it accepts nothing.
 */
const buildAcceptedFindingsApp = () => ({
  name: 'admin-organisation-accepted-findings-app',
  auth: { strategies: [{ type: 'emailAndPassword' }] as const },
  tables: [
    {
      id: 1,
      name: 'price-list',
      permissions: { read: 'authenticated' as const },
      fields: [{ id: 1, name: 'item', type: 'single-line-text' as const, required: true }],
    },
    {
      id: 2,
      name: 'stock',
      permissions: { read: 'authenticated' as const },
      fields: [{ id: 1, name: 'item', type: 'single-line-text' as const, required: true }],
    },
  ],
  forms: [
    {
      id: 1,
      name: 'quote-request',
      title: 'Request a quote',
      path: '/quote',
      submitTo: { storeSubmission: true as const },
      fields: [{ kind: 'standalone' as const, name: 'message', inputType: 'long-text' as const }],
    },
  ],
  decisions: [
    {
      id: 'ADR-004',
      title: 'Prospects ask for a quote before they have an account',
      status: 'accepted' as const,
      touches: ['forms › quote-request', 'tables › price-list'],
      accepts: [
        { finding: 'public-write' as const, form: 'quote-request' },
        { finding: 'open-rung-read' as const, table: 'price-list' },
      ],
      ...DECISION_PROSE,
    },
    {
      id: 'ADR-002',
      title: 'Every account may read the stock levels',
      status: 'superseded' as const,
      touches: ['tables › stock'],
      accepts: [{ finding: 'open-rung-read' as const, table: 'stock' }],
      ...DECISION_PROSE,
    },
  ],
})

// -021: four tables any signed-in account may read, each with a different
// read row rule (see the criterion for which narrow to the caller).
const rowRuleTextField = (id: number, name: string) => ({
  id,
  name,
  type: 'single-line-text' as const,
})
const rowRuleAuthenticatedRead = {
  read: 'authenticated' as const,
  create: 'authenticated' as const,
}

const buildRowRuleShapesApp = () => ({
  name: 'admin-organisation-row-rule-shapes-app',
  auth: { strategies: [{ type: 'emailAndPassword' }] as const },
  tables: [
    {
      id: 1,
      name: 'drafts',
      permissions: rowRuleAuthenticatedRead,
      rowLevelPermissions: {
        read: {
          when: {
            logic: 'and' as const,
            conditions: [
              { field: 'owner', operator: 'eq' as const, value: '$currentUser.id' },
              { field: 'status', operator: 'neq' as const, value: 'archived' },
            ],
          },
        },
      },
      fields: [
        rowRuleTextField(1, 'title'),
        { id: 2, name: 'owner', type: 'created-by' as const },
        rowRuleTextField(3, 'status'),
      ],
    },
    {
      id: 2,
      name: 'posts',
      permissions: rowRuleAuthenticatedRead,
      rowLevelPermissions: {
        read: {
          when: {
            logic: 'or' as const,
            conditions: [
              { field: 'owner', operator: 'eq' as const, value: '$currentUser.id' },
              { field: 'status', operator: 'eq' as const, value: 'published' },
            ],
          },
        },
      },
      fields: [
        rowRuleTextField(1, 'title'),
        { id: 2, name: 'owner', type: 'created-by' as const },
        rowRuleTextField(3, 'status'),
      ],
    },
    {
      id: 3,
      name: 'inbox',
      permissions: rowRuleAuthenticatedRead,
      rowLevelPermissions: {
        read: {
          when: { field: 'recipient', operator: 'neq' as const, value: '$currentUser.id' },
        },
      },
      fields: [rowRuleTextField(1, 'subject'), rowRuleTextField(2, 'recipient')],
    },
    {
      id: 4,
      name: 'wiki',
      permissions: rowRuleAuthenticatedRead,
      rowLevelPermissions: {
        read: {
          when: {
            logic: 'or' as const,
            conditions: [
              { field: 'owner', operator: 'eq' as const, value: '$currentUser.id' },
              { field: 'editor', operator: 'eq' as const, value: '$currentUser.email' },
            ],
          },
        },
      },
      fields: [
        rowRuleTextField(1, 'title'),
        { id: 2, name: 'owner', type: 'created-by' as const },
        rowRuleTextField(3, 'editor'),
      ],
    },
  ],
})

/** A read row rule comparing one field with one `$currentUser` value. */
const readWhenEq = (field: string, value: string) => ({
  read: { when: { field, operator: 'eq' as const, value } },
})

/**
 * A team handbook app: every signed-in account may read five tables, each
 * narrowed by a comparison with a different part of the current user. Two
 * identify one person (an email, an assignment); three are values many accounts
 * share (a role, the admin flag, a department).
 */
const buildCallerValuesApp = () => ({
  name: 'admin-organisation-caller-values-app',
  auth: {
    strategies: [{ type: 'emailAndPassword' }] as const,
    attributes: [{ name: 'department', type: 'single-line-text' as const }],
    scopeTables: ['projects'],
  },
  tables: [
    {
      id: 1,
      name: 'projects',
      permissions: { read: ['admin'] as readonly string[] },
      fields: [rowRuleTextField(1, 'title')],
    },
    {
      id: 2,
      name: 'reviews',
      permissions: rowRuleAuthenticatedRead,
      rowLevelPermissions: readWhenEq('reviewer_email', '$currentUser.email'),
      fields: [rowRuleTextField(1, 'summary'), rowRuleTextField(2, 'reviewer_email')],
    },
    {
      id: 3,
      name: 'project_tasks',
      permissions: rowRuleAuthenticatedRead,
      rowLevelPermissions: {
        read: {
          when: {
            field: 'project_id',
            operator: 'in' as const,
            value: '$currentUser.assignments.projects',
          },
        },
      },
      fields: [rowRuleTextField(1, 'title'), rowRuleTextField(2, 'project_id')],
    },
    {
      id: 4,
      name: 'notices',
      permissions: rowRuleAuthenticatedRead,
      rowLevelPermissions: readWhenEq('audience', '$currentUser.role'),
      fields: [rowRuleTextField(1, 'headline'), rowRuleTextField(2, 'audience')],
    },
    {
      id: 5,
      name: 'staff_notes',
      permissions: rowRuleAuthenticatedRead,
      rowLevelPermissions: {
        read: {
          when: {
            field: 'staff_only',
            operator: 'eq' as const,
            value: '$currentUser.isUnrestricted',
          },
        },
      },
      fields: [
        rowRuleTextField(1, 'body'),
        { id: 2, name: 'staff_only', type: 'checkbox' as const },
      ],
    },
    {
      id: 6,
      name: 'department_docs',
      permissions: rowRuleAuthenticatedRead,
      rowLevelPermissions: readWhenEq('department', '$currentUser.attributes.department'),
      fields: [rowRuleTextField(1, 'title'), rowRuleTextField(2, 'department')],
    },
  ],
})

/**
 * A time-tracking app: every signed-in account may read two tables whose read
 * rule keeps each account to the rows it filed. `timesheets` exempts the
 * `member` role, so every member reads every timesheet; `expenses` exempts
 * `admin`, which reads every row whether exempt or not.
 */
const buildExemptRolesApp = () => {
  const ownRowsExempting = (role: string) => ({
    read: {
      when: { field: 'owner', operator: 'eq' as const, value: '$currentUser.id' },
      exemptRoles: [role],
    },
  })
  return {
    name: 'admin-organisation-exempt-roles-app',
    auth: { strategies: [{ type: 'emailAndPassword' }] as const },
    tables: [
      {
        id: 1,
        name: 'timesheets',
        permissions: rowRuleAuthenticatedRead,
        rowLevelPermissions: ownRowsExempting('member'),
        fields: [
          rowRuleTextField(1, 'week'),
          { id: 2, name: 'owner', type: 'created-by' as const },
        ],
      },
      {
        id: 2,
        name: 'expenses',
        permissions: rowRuleAuthenticatedRead,
        rowLevelPermissions: ownRowsExempting('admin'),
        fields: [
          rowRuleTextField(1, 'label'),
          { id: 2, name: 'owner', type: 'created-by' as const },
        ],
      },
    ],
  }
}

test.describe('US-ADMIN-DASHBOARD-ORGANISATION-GRAPH: findings the configuration has answered', () => {
  test(
    'ADMIN-DASHBOARD-ORGANISATION-GRAPH-019: a read open to every signed-in account but narrowed to the caller’s own rows raises no open-read finding, while the same grant with no row rule still does',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: an admin of a notebook app where `notes` is read only by its
      // owner, and `memos` carries the same grant with no row rule
      await startServerWithSchema(buildOwnRowsApp(), { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: the admin reads the graph
      const graph = await expectGraphRead(page.request)
      const openReads = graph.findings
        .filter((finding) => finding.kind === 'open-rung-read')
        .flatMap((finding) => finding.subjects)

      // THEN: the open read without a row rule is still reported (the control:
      // the check runs on this app at all)
      expect(openReads).toContain('memos')

      // AND: the table each account reads only its own rows of is not
      expect(openReads, 'per-account rows are reported as open to every account').not.toContain(
        'notes'
      )

      // AND: the row rule is still on the wire, as the exception it was
      expect(
        graph.exceptions.some(
          (exception) => exception.scope === 'row' && exception.resourceNodeId === 'table:notes'
        )
      ).toBe(true)

      // AND: the count reads one finding, the open memos
      expect(graph.findingsCount).toBe(graph.findings.length)
      expect(graph.findings.map((finding) => finding.subjects[0])).toEqual(['memos'])
    }
  )

  test(
    'ADMIN-DASHBOARD-ORGANISATION-GRAPH-020: a finding an accepted decision accepts is listed apart with that decision and left out of the count, while a superseded decision accepts nothing',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: an admin of a storefront whose accepted decision ADR-004 accepts
      // the public quote form and the price list every account reads, and whose
      // superseded decision ADR-002 once accepted the open stock levels
      await startServerWithSchema(buildAcceptedFindingsApp(), { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: the admin reads the graph
      const graph = await expectGraphRead(page.request)

      // THEN: the two accepted findings are listed apart, each naming ADR-004
      const accepted = graph.acceptedFindings ?? []
      expect(
        accepted
          .map((finding) => `${finding.kind}:${finding.subjects[0]}:${finding.acceptedBy.decision}`)
          .toSorted()
      ).toEqual(['open-rung-read:price-list:ADR-004', 'public-write:quote-request:ADR-004'])
      expect(
        accepted.every(
          (finding) => finding.acceptedBy.title === buildAcceptedFindingsApp().decisions[0]?.title
        )
      ).toBe(true)

      // AND: neither is left among the findings to review
      expect(
        graph.findings.map((finding) => finding.subjects[0]),
        'an accepted finding is still counted'
      ).toEqual(['stock'])

      // AND: the superseded decision accepted nothing: the stock read is still
      // reported, as a warning
      expect(graph.findings[0]?.kind).toBe('open-rung-read')
      expect(graph.findings[0]?.severity).toBe('warning')

      // AND: the count and the severity totals count what is left to review
      expect(graph.findingsCount).toBe(1)
      expect(graph.findingsBySeverity).toEqual({ critical: 0, warning: 1, notice: 0 })

      // AND: an accepted finding marks no node of the map
      expect(
        graph.nodes.find((node) => node.id === 'form:quote-request')?.inFinding,
        'the accepted public form is still marked on the map'
      ).toBe(false)
    }
  )

  test(
    'ADMIN-DASHBOARD-ORGANISATION-GRAPH-021: a read row rule that also admits rows tied to no one, or every row but the caller’s, still raises the open-read finding, while a rule that only adds a condition to the caller’s own rows does not',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: an admin of a publishing app where every signed-in account may
      // read four tables, each with a different read row rule:
      // - `drafts`: the caller's own rows that are not archived (narrowed)
      // - `posts`: the caller's own rows OR any published row (open to every
      //   account for every published post)
      // - `inbox`: every row whose recipient is NOT the caller (open to every
      //   account for everyone else's mail)
      // - `wiki`: a group whose branches all name the caller (narrowed)
      await startServerWithSchema(buildRowRuleShapesApp(), { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: the admin reads the graph
      const graph = await expectGraphRead(page.request)
      const openReads = graph.findings
        .filter((finding) => finding.kind === 'open-rung-read')
        .flatMap((finding) => finding.subjects)

      // THEN: the rule with a branch naming no one is still an open read
      expect(openReads, 'an `or` with a published branch reads as narrowed').toContain('posts')

      // AND: the rule admitting every row but the caller's is still an open read
      expect(openReads, 'a `neq` on the caller reads as narrowed').toContain('inbox')

      // AND: an extra condition on the caller's own rows still narrows them
      expect(openReads, 'an `and` on the caller’s own rows is reported as open').not.toContain(
        'drafts'
      )

      // AND: a group whose every branch names the caller still narrows them
      expect(openReads, 'an `or` of two own-row branches is reported as open').not.toContain('wiki')

      // AND: the two open reads are the whole count
      expect(openReads.toSorted()).toEqual(['inbox', 'posts'])
    }
  )

  test(
    'ADMIN-DASHBOARD-ORGANISATION-GRAPH-022: a read row rule ties a row to the caller only through her id, her email or her assignments, never through a role, the admin flag or an attribute many accounts share',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: an admin of a team handbook app where every signed-in account
      // may read five tables, each narrowed by one part of the current user:
      // - `reviews`: the reviewer's email (one person)
      // - `project_tasks`: the projects the caller is assigned to (named grants)
      // - `notices`: the audience equal to the caller's role (every member)
      // - `staff_notes`: the staff flag equal to the caller's admin flag
      //   (every non-admin reads every non-staff note)
      // - `department_docs`: the caller's department (a whole department)
      await startServerWithSchema(buildCallerValuesApp(), { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: the admin reads the graph
      const graph = await expectGraphRead(page.request)
      const openReads = graph.findings
        .filter((finding) => finding.kind === 'open-rung-read')
        .flatMap((finding) => finding.subjects)

      // THEN: a rule on the caller's role is still an open read
      expect(openReads, 'a rule on $currentUser.role reads as narrowed').toContain('notices')

      // AND: a rule on the admin flag is still an open read
      expect(openReads, 'a rule on $currentUser.isUnrestricted reads as narrowed').toContain(
        'staff_notes'
      )

      // AND: a rule on a shared attribute is still an open read
      expect(openReads, 'a rule on $currentUser.attributes reads as narrowed').toContain(
        'department_docs'
      )

      // AND: a rule on the caller's email still narrows the rows to her
      expect(openReads, 'a rule on $currentUser.email is reported as open').not.toContain('reviews')

      // AND: a rule on the caller's assignments still narrows the rows to her grants
      expect(openReads, 'a rule on $currentUser.assignments is reported as open').not.toContain(
        'project_tasks'
      )

      // AND: the three shared-value rules are the whole count
      expect(openReads.toSorted()).toEqual(['department_docs', 'notices', 'staff_notes'])
    }
  )

  test(
    'ADMIN-DASHBOARD-ORGANISATION-GRAPH-023: a read rule narrowed to the caller still raises the open-read finding, naming the role, when it exempts a role other than an admin, while exempting the admin raises nothing',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: an admin of a time-tracking app where every signed-in account
      // may read `timesheets` and `expenses`, each kept to the caller's own
      // rows; `timesheets` exempts the `member` role, `expenses` exempts `admin`
      await startServerWithSchema(buildExemptRolesApp(), { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: the admin reads the graph
      const graph = await expectGraphRead(page.request)
      const openReads = graph.findings.filter((finding) => finding.kind === 'open-rung-read')

      // THEN: the table exempting every member is an open read
      const timesheets = openReads.find((finding) => finding.subjects.includes('timesheets'))
      expect(timesheets, 'a `member` exemption reads as narrowed').toBeDefined()

      // AND: its message names the exempt role, so the operator knows who reads every row
      expect(timesheets?.message).toContain('"member"')
      expect(timesheets?.message).toContain('"timesheets"')
      // AND: it names the config key to change
      expect(timesheets?.message).toContain('exemptRoles')

      // AND: it keeps the warning severity an accepted decision can accept
      expect(timesheets?.severity).toBe('warning')

      // AND: exempting the admin, who reads every row anyway, raises nothing
      expect(
        openReads.flatMap((finding) => finding.subjects),
        'an `admin` exemption is reported as open'
      ).not.toContain('expenses')
    }
  )
})

// ============================================================================
// The dialect-parameterised workflow.
//
// SQLite is the ZERO-CONFIG DEFAULT — no `DATABASE_URL` — so it is what every
// fresh self-hoster runs, and it is the dialect on which a silently-skipped
// join is likeliest to go unnoticed. The team-membership read is the exposed
// surface: it is the one query this endpoint adds, it is the only one that
// joins, and a dialect that answered it with an empty set would produce a graph
// that decodes perfectly, renders perfectly, and says that nobody is in any
// team. The two dialects must not disagree about who can reach what.
// ============================================================================
eachDialect(
  'US-ADMIN-DASHBOARD-ORGANISATION-GRAPH: the access graph resolves identically on both database dialects',
  (dialect) => {
    test(
      `ADMIN-DASHBOARD-ORGANISATION-GRAPH-REGRESSION: an admin resolves, reads and is protected on the whole access graph on ${dialect}`,
      { tag: ['@regression', '@domain:admin'] },
      async ({
        startServerWithSchema,
        page,
        signIn,
        signOut,
        signUp,
        adminSetRole,
        executeQuery,
        createAuthenticatedMember,
        createAuthenticatedUser,
      }) => {
        test.setTimeout(120_000)

        await startServerWithSchema(buildOrganisationApp(), {
          adminBootstrap: ADMIN,
          databaseEngine: dialect,
          env: { SOVRIUM_DB_QUERY_HEADER: 'on' },
        })

        await test.step(`ADMIN-DASHBOARD-ORGANISATION-GRAPH-003: non-admin callers are refused on ${dialect}`, async () => {
          await signOut()
          const anonymous = await page.request.get(GRAPH_ENDPOINT)
          expect(anonymous.status()).toBe(404)

          await createAuthenticatedMember({
            email: 'regression-member@example.com',
            password: 'MemberPass123!',
            name: 'Regression Member',
          })
          const member = await page.request.get(GRAPH_ENDPOINT)
          expect(member.status()).toBe(404)
        })

        await signIn({ email: ADMIN.email, password: ADMIN.password })
        const graph = await expectGraphRead(page.request)

        await test.step(`ADMIN-DASHBOARD-ORGANISATION-GRAPH-001: the configured resources and grant sources are on the map on ${dialect}`, async () => {
          const labels = graph.nodes.map((node) => node.label)
          expect(labels).toEqual(
            expect.arrayContaining([
              'invoices',
              'companies',
              'materials',
              'uploads',
              'quote-request',
              'deal-won-invoice',
              'Engineer',
              'Sales rep',
              'Sales',
              'Office',
            ])
          )
          expect(graph.degraded).toEqual([])
        })

        await test.step(`ADMIN-DASHBOARD-ORGANISATION-GRAPH-002: every edge resolves to a node on ${dialect}`, async () => {
          expect(graph.edges.length).toBeGreaterThan(0)
          const nodeIds = new Set(graph.nodes.map((node) => node.id))
          const dangling = graph.edges.filter(
            (edge) => !nodeIds.has(edge.from) || !nodeIds.has(edge.to)
          )
          expect(dangling.map((edge) => edge.id)).toEqual([])
          expect(nodeIds.size).toBe(graph.nodes.length)
        })

        await test.step(`ADMIN-DASHBOARD-ORGANISATION-GRAPH-006: the findings are ordered by blast radius on ${dialect}`, async () => {
          expect(graph.findings.length).toBeGreaterThanOrEqual(2)
          const ranks = graph.findings.map((finding) => blastRank(finding.blastRadius))
          expect(ranks).toEqual([...ranks].sort((left, right) => right - left))
          for (const finding of graph.findings) {
            expect(finding.severity === 'critical').toBe(finding.blastRadius === 'unbounded')
          }
        })

        await test.step(`ADMIN-DASHBOARD-ORGANISATION-GRAPH-008: no rendered string carries an account email on ${dialect}`, async () => {
          const leaked = renderedStrings(graph).filter((value) => value.includes('@example.com'))
          expect(leaked, 'rendered strings carrying an account email address').toEqual([])
          expect(graph.nodes.map((node) => node.label)).toContain(ADMIN.name)
        })

        await test.step(`ADMIN-DASHBOARD-ORGANISATION-GRAPH-004: an app-declared top role reads the same graph on ${dialect}`, async () => {
          const engineer = await signUp({
            email: 'regression-engineer@example.com',
            password: 'EngineerPass123!',
            name: 'Regression Engineer',
          })
          await signIn({ email: ADMIN.email, password: ADMIN.password })
          await adminSetRole(engineer.user.id, 'engineer')

          await signIn({ email: 'regression-engineer@example.com', password: 'EngineerPass123!' })
          const asEngineer = await expectGraphRead(page.request)

          // The read is uniform across the admin tier: this page explains the
          // configuration, it is not a personalised view of it.
          expect(asEngineer.nodes).toHaveLength(graph.nodes.length + 1)
          expect(asEngineer.degraded).toEqual([])

          await signIn({ email: ADMIN.email, password: ADMIN.password })
        })

        await test.step(`ADMIN-DASHBOARD-ORGANISATION-GRAPH-005: the query count does not grow with the principal population on ${dialect}`, async () => {
          // Burn the per-process and per-session warm-ups (the first request of
          // a session resolves the caller in full, later ones reuse it) so the
          // two measurements are warm reads differing only in how many
          // principals the instance holds.
          const warmup = await page.request.get(GRAPH_ENDPOINT)
          expect(warmup.status()).toBe(200)

          const before = await page.request.get(GRAPH_ENDPOINT)
          expect(before.status()).toBe(200)
          const beforeCount = expectQueryCount(before)

          for (const index of [1, 2, 3]) {
            await signUp({
              email: `regression-principal-${index}@example.com`,
              password: 'PrincipalPass123!',
              name: `Regression Principal ${index}`,
            })
          }
          await signIn({ email: ADMIN.email, password: ADMIN.password })

          // The sign-in opened a new session: burn its one-time caller
          // resolution so the comparison stays warm against warm.
          const sessionWarmup = await page.request.get(GRAPH_ENDPOINT)
          expect(sessionWarmup.status()).toBe(200)

          const after = await page.request.get(GRAPH_ENDPOINT)
          expect(after.status()).toBe(200)
          const afterCount = expectQueryCount(after)
          const afterGraph = decodeOrThrow(adminOrganisationGraphResponseSchema)(await after.json())
          const beforeGraph = decodeOrThrow(adminOrganisationGraphResponseSchema)(
            await before.json()
          )

          // The graph grew — the control proving the second read saw the new
          // accounts rather than serving a cached body.
          expect(personCount(afterGraph)).toBe(personCount(beforeGraph) + 3)

          // And it cost the same. The team-membership join is ONE query for
          // every principal, on this dialect too.
          // cost-compare: uncached -- the organisation graph is an admin read the read-set cache never keeps
          expect(
            afterCount,
            `${afterCount} queries for ${personCount(afterGraph)} principals against ` +
              `${beforeCount} for ${personCount(beforeGraph)} on ${dialect}`
          ).toBe(beforeCount)
        })

        await test.step(`ADMIN-DASHBOARD-ORGANISATION-GRAPH-009: every edge names both of its ends on ${dialect}`, async () => {
          expect(graph.edges.length).toBeGreaterThan(0)
          const labelById = new Map(graph.nodes.map((node) => [node.id, node.label]))
          for (const edge of graph.edges) {
            expect(edge.fromLabel, `edge ${edge.id} fromLabel`).toBe(labelById.get(edge.from))
            expect(edge.toLabel, `edge ${edge.id} toLabel`).toBe(labelById.get(edge.to))
          }
          const personIds = new Set(
            graph.nodes.filter((node) => node.kind === 'person').map((node) => node.id)
          )
          const personEdges = graph.edges.filter((edge) => personIds.has(edge.from))
          expect(personEdges.length, 'edges leaving a person node').toBeGreaterThan(0)
          expect(personEdges.map((edge) => edge.fromLabel)).toContain(ADMIN.name)
        })

        await test.step(`ADMIN-DASHBOARD-ORGANISATION-GRAPH-010: a principal's four structural figures agree with the edges beside them on ${dialect}`, async () => {
          const principals = graph.nodes.filter((node) => PRINCIPAL_KINDS.has(node.kind))
          expect(principals.length, 'principal nodes').toBeGreaterThan(0)
          for (const principal of principals) {
            const derived = deriveFigures(graph, principal.id)
            expect(
              {
                holds: principal.holds,
                reaches: principal.reaches,
                writes: principal.writes,
                duplicateRoutes: principal.duplicateRoutes,
              },
              `figures for ${principal.id} must agree with this body's own edges`
            ).toEqual(derived)
          }
          expect(
            principals.some(
              (principal) => (principal.holds ?? 0) > 0 && (principal.reaches ?? 0) > 0
            ),
            'at least one principal holds a source that reaches a resource'
          ).toBe(true)
        })

        await test.step(`ADMIN-DASHBOARD-ORGANISATION-GRAPH-011: node= narrows the graph to one subject and the body echoes what it was narrowed to on ${dialect}`, async () => {
          const invoices = nodeIdFor(graph, 'table', 'invoices')
          const companies = nodeIdFor(graph, 'table', 'companies')
          expect(invoices, 'the invoices table must be on the unfiltered map').toBeDefined()

          const narrowed = await expectFilteredGraphRead(page.request, invoices ?? '')
          expect(narrowed.appliedNode).toBe(invoices)
          expect(narrowed.nodes.map((node) => node.id)).toContain(invoices)
          expect(narrowed.nodes.length).toBeLessThan(graph.nodes.length)
          expect(narrowed.nodes.map((node) => node.id)).not.toContain(companies)
          expect(narrowed.findings.map((finding) => finding.id)).toEqual(
            graph.findings.map((finding) => finding.id)
          )
        })

        await test.step(`ADMIN-DASHBOARD-ORGANISATION-GRAPH-012: an unknown node is an empty graph, and a malformed parameter still 404s a non-admin on ${dialect}`, async () => {
          const unknown = await expectFilteredGraphRead(page.request, 'table:no-such-table')
          expect(unknown.nodes).toEqual([])
          expect(unknown.edges).toEqual([])
          expect(unknown.appliedNode).toBe('table:no-such-table')

          await signOut()
          const anonymous = await page.request.get(`${GRAPH_ENDPOINT}?node=table:invoices`)
          expect(anonymous.status()).toBe(404)

          await createAuthenticatedMember({
            email: `regression-graph-member-${dialect}@example.com`,
            password: 'MemberPass123!',
            name: 'Graph Member',
          })
          const member = await page.request.get(`${GRAPH_ENDPOINT}?node=`)
          expect(
            member.status(),
            'a malformed parameter must not answer 400 to a caller who may not know the route exists'
          ).toBe(404)

          await signIn({ email: ADMIN.email, password: ADMIN.password })
          const malformed = await page.request.get(`${GRAPH_ENDPOINT}?node=`)
          expect(malformed.status()).toBe(400)
        })

        await test.step(`ADMIN-DASHBOARD-ORGANISATION-GRAPH-013: narrowing to a node costs no extra query on ${dialect}`, async () => {
          const whole = await page.request.get(GRAPH_ENDPOINT)
          expect(whole.status()).toBe(200)
          const wholeCount = expectQueryCount(whole)
          const wholeGraph = decodeOrThrow(adminOrganisationGraphResponseSchema)(await whole.json())
          const person = wholeGraph.nodes.find((node) => node.kind === 'person')
          expect(person, 'a principal to narrow to').toBeDefined()

          const narrowed = await page.request.get(
            `${GRAPH_ENDPOINT}?node=${encodeURIComponent(person?.id ?? '')}`
          )
          expect(narrowed.status()).toBe(200)
          const narrowedCount = expectQueryCount(narrowed)
          const narrowedGraph = decodeOrThrow(adminOrganisationGraphResponseSchema)(
            await narrowed.json()
          )
          expect(narrowedGraph.appliedNode).toBe(person?.id)
          expect(narrowedGraph.nodes.length).toBeLessThan(wholeGraph.nodes.length)
          // cost-compare: uncached -- the organisation graph is an admin read the read-set cache never keeps
          expect(
            narrowedCount,
            `the narrowed read issued ${narrowedCount} queries against ${wholeCount} for the ` +
              `whole graph on ${dialect}`
          ).toBe(wholeCount)
        })

        // LAST, because it is destructive: it removes the table the
        // automation-state read depends on, and every step above needs that
        // source healthy to assert `degraded: []`.
        // The findings layer, before the destructive step below: Lea Fontaine
        // joins the `sales` and `office` teams alone, so a single bridge is raised.
        await seedBridge(page.request, createAuthenticatedUser, signIn)
        let whole: FindingsLayerBody | undefined

        await test.step(`ADMIN-DASHBOARD-ORGANISATION-GRAPH-016: the findings count and the severity totals agree with the findings list on ${dialect}`, async () => {
          whole = await expectFindingsLayerRead(page.request)
          expect(whole.findingsCount).toBe(whole.findings.length)
          expect(whole.findingsBySeverity).toEqual(countBySeverity(whole))
        })

        await test.step(`ADMIN-DASHBOARD-ORGANISATION-GRAPH-017: each finding names the nodes it concerns, and every one resolves to a node of the graph on ${dialect}`, async () => {
          const nodeIds = new Set(whole!.nodes.map((node) => node.id))
          for (const finding of whole!.findings) {
            expect(finding.nodes?.length ?? 0).toBeGreaterThan(0)
            expect((finding.nodes ?? []).every((id) => nodeIds.has(id))).toBe(true)
          }
          const bridge = whole!.findings.find((finding) => finding.kind === 'single-bridge')
          expect(bridge?.nodes).toHaveLength(3)
        })

        await test.step(`ADMIN-DASHBOARD-ORGANISATION-GRAPH-018: under node= the findings count, the severity totals and each finding nodes ride through unnarrowed on ${dialect}`, async () => {
          const invoices = whole!.nodes.find(
            (node) => node.kind === 'table' && node.label === 'invoices'
          )
          const narrowed = await expectFindingsLayerRead(page.request, invoices!.id)
          expect(narrowed.nodes.length).toBeLessThan(whole!.nodes.length)
          expect(narrowed.findingsCount).toBe(whole!.findingsCount)
          expect(narrowed.findingsBySeverity).toEqual(whole!.findingsBySeverity)
        })

        await test.step(`ADMIN-DASHBOARD-ORGANISATION-GRAPH-007: an unreadable source degrades the graph and names itself on ${dialect}`, async () => {
          // The pause ledger is `system.automation_pauses` under Postgres and
          // the prefixed `system_automation_pauses` under SQLite, which has no
          // schema namespace (`systemTable` in
          // `src/infrastructure/database/drizzle/schema-sqlite/table-helpers.ts`).
          await executeQuery(
            dialect === 'postgres'
              ? 'DROP TABLE IF EXISTS system.automation_pauses CASCADE'
              : 'DROP TABLE IF EXISTS system_automation_pauses'
          )

          const degraded = await expectGraphRead(page.request)

          // Still 200 with a usable graph: an operator whose pause ledger is
          // gone must still be able to see who can reach what.
          expect(degraded.degraded.length).toBeGreaterThan(0)
          expect(degraded.degraded.join(' ')).toContain('automation')
          expect(degraded.nodes.some((node) => node.kind === 'table')).toBe(true)
        })

        // LAST OF ALL: a fresh boot on a different app shape (field- and
        // row-level narrowing on `invoices`), so it cannot inherit state from
        // the destructive step above.
        // Two steps rather than one titled for both ids: a step title is read
        // LINE BY LINE by `extractRegressionStepTitles`, so a title long enough
        // for Prettier to move it onto its own line stops covering ANY of the
        // ids it names — silently, because the file still reads correctly.
        await test.step(`ADMIN-DASHBOARD-ORGANISATION-GRAPH-014: a field restriction names its scope on ${dialect}`, async () => {
          await startServerWithSchema(buildExceptionsApp(), {
            adminBootstrap: ADMIN,
            databaseEngine: dialect,
          })
          await signIn({ email: ADMIN.email, password: ADMIN.password })
          const exceptionsGraph = await expectGraphRead(page.request)

          const fieldExceptions = exceptionsGraph.exceptions.filter(
            (exception) => exception.scope === 'field'
          )
          expect(fieldExceptions.length, 'field-scope exceptions').toBeGreaterThan(0)
          const amount = fieldExceptions.find((exception) => exception.field === 'amount')
          expect(amount, 'an exception naming the restricted column').toBeDefined()
          expect(amount?.resource).toBe('invoices')
          expect(amount?.op).toBe('read')
          expect(amount?.rung).toBe('roles')
          expect(amount?.roles).toEqual(['engineer'])
        })

        await test.step(`ADMIN-DASHBOARD-ORGANISATION-GRAPH-015: a row predicate hides its literal on ${dialect}`, async () => {
          const exceptionsGraph = await expectGraphRead(page.request)

          const rowExceptions = exceptionsGraph.exceptions.filter(
            (exception) => exception.scope === 'row'
          )
          expect(rowExceptions.length, 'row-scope exceptions').toBeGreaterThan(0)
          const scoped = rowExceptions.find((exception) => exception.field === 'reference')
          expect(scoped, 'an exception naming the predicate field').toBeDefined()
          expect(scoped?.resource).toBe('invoices')
          expect(scoped?.rung).toBeUndefined()
          expect(scoped?.roles).toBeUndefined()

          // The configured literal must never reach the wire — the S4 rule
          // this list is drawn on.
          expect(
            JSON.stringify(exceptionsGraph),
            'the row predicate literal must not reach the wire in any field'
          ).not.toContain(ROW_PREDICATE_LITERAL)

          // The positive control: the same admin CAN read that literal from
          // the config reflection in the same session, so the absence above
          // means something.
          const config = await page.request.get('/api/admin/config/schema')
          expect(config.status()).toBe(200)
          expect(
            JSON.stringify(await config.json()),
            'the literal must exist to be leaked, or the absence above means nothing'
          ).toContain(ROW_PREDICATE_LITERAL)
        })

        // Fresh boots, each on its own app shape: what the
        // configuration has answered is taken out of the findings to review.
        await test.step(`ADMIN-DASHBOARD-ORGANISATION-GRAPH-019: a read narrowed to the caller's own rows raises no open-read finding on ${dialect}`, async () => {
          await startServerWithSchema(buildOwnRowsApp(), {
            freshDatabase: true,
            adminBootstrap: ADMIN,
            databaseEngine: dialect,
          })
          await signIn({ email: ADMIN.email, password: ADMIN.password })
          const graph = await expectGraphRead(page.request)
          const openReads = graph.findings
            .filter((finding) => finding.kind === 'open-rung-read')
            .flatMap((finding) => finding.subjects)
          expect(openReads).toContain('memos')
          expect(openReads, 'per-account rows are reported as open to every account').not.toContain(
            'notes'
          )
          expect(
            graph.exceptions.some(
              (exception) => exception.scope === 'row' && exception.resourceNodeId === 'table:notes'
            )
          ).toBe(true)
          expect(graph.findingsCount).toBe(graph.findings.length)
          expect(graph.findings.map((finding) => finding.subjects[0])).toEqual(['memos'])
        })

        await test.step(`ADMIN-DASHBOARD-ORGANISATION-GRAPH-020: a finding an accepted decision accepts is listed apart and left out of the count on ${dialect}`, async () => {
          await startServerWithSchema(buildAcceptedFindingsApp(), {
            freshDatabase: true,
            adminBootstrap: ADMIN,
            databaseEngine: dialect,
          })
          await signIn({ email: ADMIN.email, password: ADMIN.password })
          const graph = await expectGraphRead(page.request)
          const accepted = graph.acceptedFindings ?? []
          expect(
            accepted
              .map(
                (finding) => `${finding.kind}:${finding.subjects[0]}:${finding.acceptedBy.decision}`
              )
              .toSorted()
          ).toEqual(['open-rung-read:price-list:ADR-004', 'public-write:quote-request:ADR-004'])
          expect(
            accepted.every(
              (finding) =>
                finding.acceptedBy.title === buildAcceptedFindingsApp().decisions[0]?.title
            )
          ).toBe(true)
          expect(
            graph.findings.map((finding) => finding.subjects[0]),
            'an accepted finding is still counted'
          ).toEqual(['stock'])
          expect(graph.findings[0]?.kind).toBe('open-rung-read')
          expect(graph.findings[0]?.severity).toBe('warning')
          expect(graph.findingsCount).toBe(1)
          expect(graph.findingsBySeverity).toEqual({ critical: 0, warning: 1, notice: 0 })
          expect(
            graph.nodes.find((node) => node.id === 'form:quote-request')?.inFinding,
            'the accepted public form is still marked on the map'
          ).toBe(false)
        })

        await test.step(`ADMIN-DASHBOARD-ORGANISATION-GRAPH-021: a read row rule silences the open-read finding only when it narrows every row to the caller on ${dialect}`, async () => {
          await startServerWithSchema(buildRowRuleShapesApp(), {
            freshDatabase: true,
            adminBootstrap: ADMIN,
            databaseEngine: dialect,
          })
          await signIn({ email: ADMIN.email, password: ADMIN.password })
          const graph = await expectGraphRead(page.request)
          const openReads = graph.findings
            .filter((finding) => finding.kind === 'open-rung-read')
            .flatMap((finding) => finding.subjects)
          expect(openReads, 'an `or` with a published branch reads as narrowed').toContain('posts')
          expect(openReads, 'a `neq` on the caller reads as narrowed').toContain('inbox')
          expect(openReads.toSorted()).toEqual(['inbox', 'posts'])
        })

        await test.step(`ADMIN-DASHBOARD-ORGANISATION-GRAPH-022: only the caller's id, email or assignments tie a row to her, never a value many accounts share, on ${dialect}`, async () => {
          await startServerWithSchema(buildCallerValuesApp(), {
            freshDatabase: true,
            adminBootstrap: ADMIN,
            databaseEngine: dialect,
          })
          await signIn({ email: ADMIN.email, password: ADMIN.password })
          const graph = await expectGraphRead(page.request)
          const openReads = graph.findings
            .filter((finding) => finding.kind === 'open-rung-read')
            .flatMap((finding) => finding.subjects)
          expect(openReads.toSorted()).toEqual(['department_docs', 'notices', 'staff_notes'])
        })

        await test.step(`ADMIN-DASHBOARD-ORGANISATION-GRAPH-023: an exempt role other than an admin reopens a narrowed read, naming the role, on ${dialect}`, async () => {
          await startServerWithSchema(buildExemptRolesApp(), {
            freshDatabase: true,
            adminBootstrap: ADMIN,
            databaseEngine: dialect,
          })
          await signIn({ email: ADMIN.email, password: ADMIN.password })
          const graph = await expectGraphRead(page.request)
          const openReads = graph.findings.filter((finding) => finding.kind === 'open-rung-read')
          expect(openReads.flatMap((finding) => finding.subjects)).toEqual(['timesheets'])
          expect(openReads[0]?.message).toContain('"member"')
          expect(openReads[0]?.message).toContain('exemptRoles')
          expect(openReads[0]?.severity).toBe('warning')
        })
      }
    )
  }
)
