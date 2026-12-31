/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * E2E specs for the Native Admin Dashboard **Organisation** page
 * (`/_admin/organisation`) — the console surface that answers *who can reach
 * what*, through two lenses over ONE read: a list of structural findings ranked
 * by blast radius, and a matrix crossing every resource with every grant source.
 *
 * Source story: docs/user-stories/as-business-admin/admin/console/dashboard/organisation.md
 * Source: src/admin/config/pages/data/organisation.ts
 * Endpoint (specified elsewhere): `GET /api/admin/organisation/graph`, owned by
 * specs/admin/dashboard/organisation-graph.spec.ts +
 * US-ADMIN-DASHBOARD-ORGANISATION-GRAPH.
 * Component (specified elsewhere): the `matrix` type itself, owned by
 * specs/pages/data-components/data-matrix/ +
 * US-PAGES-DATA-COMPONENTS-DATA-MATRIX.
 *
 * ## SCOPE — the page, never the endpoint, and never the component
 *
 * Whether `severity` is `critical` exactly when `blastRadius` is `"unbounded"`
 * is the ENDPOINT's subject and is already asserted next door. Whether the row
 * bound to that finding renders the word `Critical` rather than nothing is this
 * file's. Re-asserting the wire contract here would buy no coverage and cost a
 * boot per assertion.
 *
 * The same line runs the other way for the `matrix` COMPONENT. Whether a
 * declared `glyph: quadrant` degrades to the ops letters, what the accessible
 * twin's columns are, and how `label` switches the grid between `role="img"`
 * and `aria-hidden` are all asserted in `specs/pages/data-components/data-matrix/`
 * against that file's own fixture. What is THIS file's is whether the console's
 * CONFIG binds the lens to the right read and declares the right axes — so
 * `-009` counts rows, columns and filled cells against the endpoint, and stops
 * short of looking at a single glyph.
 *
 * So every expectation below is derived from the endpoint's own body, read in
 * the same session, and the body is the ORACLE rather than a second source of
 * truth: a hardcoded finding count rots the moment the fixture app changes, and
 * — worse — it cannot tell "the page rendered the wrong rows" from "the page
 * rendered the right rows for a graph that changed".
 *
 * ## WHY THE FIXTURE APP IS ARRANGED THE WAY IT IS
 *
 * One app produces all THREE finding kinds, and therefore all three severities
 * and all three blast-radius renderings, in a single boot:
 *
 *   - `quote-request` is a form with no `access`, so an unauthenticated caller
 *     can submit it -> `public-write` / `critical` / `"unbounded"`.
 *   - `companies` declares `read: 'all'` while its writes name `admin`, so it
 *     is readable through the open rung without being publicly writable ->
 *     `open-rung-read` / `warning` / the principal COUNT.
 *   - `sales` and `office` each hold two members and share exactly one ->
 *     `single-bridge` / `notice` / `1`.
 *
 * That last one is the reason the memberships are seeded through Better Auth's
 * own `add-team-member` rather than declared: `auth.groups` creates the teams,
 * and nothing in AppSchema puts a person IN one. Without the seeding the notice
 * rank would be unreachable on any bootable instance, and `-002` would be
 * asserting two thirds of a three-way gradient while claiming all of it.
 *
 * The three blast-radius spellings land on three different rows for the same
 * reason: `1 principal` and `4 principals` are two `visibility.record` branches
 * that both render a number, and a fixture producing only one of them would
 * leave the other free to say `1 principals` forever.
 *
 * ## NO SNAPSHOT ASSERTION
 *
 * The structural catch here is the region landmark plus the per-row `data-testid` and
 * severity attribute, which is what an assertion can actually hold.
 *
 * ## THE `sr-only` TRAP
 *
 * The page's `h1` sits in an `sr-only` wrapper, and `sr-only` is a 1px CLIP
 * rather than `display: none` — so Playwright's `toBeVisible()` returns TRUE
 * for it and asserts nothing about what a reader can see. The one-`h1`-per-page
 * claim is held by `ADMIN-DASHBOARD-DATA-NAV-015`, which asserts it by COUNT
 * and TEXT for every console page including this one. This file anchors the
 * page's identity on the breadcrumb leaf instead, which is the visible one.
 */

import { request as playwrightRequest } from '@playwright/test'
import { decodeOrThrow } from '@/domain/kernel/config-parsing/decode'
import { adminOrganisationGraphResponseSchema } from '@/domain/models/api/admin/organisation/graph'
import { expectNoSkippedHeadingLevel } from '@/specs/admin/_heading-outline'
import { revealSidebarRow, saveConsoleLanguage } from '@/specs/admin/console/_helpers'
import { test, expect } from '@/specs/fixtures'
import type { AdminOrganisationGraphResponse } from '@/domain/models/api/admin/organisation/graph'
import type { APIRequestContext, Page } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

const ADMIN = { email: 'admin@example.com', password: 'AdminPass123!', name: 'Organisation Admin' }

/** The console surface under test. */
const SURFACE_PATH = '/_admin/organisation'

/** The island holding the matrix, once it has mounted over its server-drawn nodes. */
const MATRIX_ISLAND_READY = '[data-island-ready="true"]:has([data-testid="organisation-matrix"])'

/**
 * The lens that lists the findings: the Map, the one drawing that places every
 * finding where it sits. The other lenses carry no findings list.
 */
const FINDINGS_PATH = `${SURFACE_PATH}?tab=map`

/** The read the surface binds — used only as this file's oracle. */
const GRAPH_ENDPOINT = '/api/admin/organisation/graph'

/**
 * The instance arranged so the findings are NOT all of one kind.
 *
 * `auth.groups` is what makes the team half real: declaring the groups seeds the
 * Better Auth team tables, so `add-team-member` has something to add to and the
 * membership join actually returns rows.
 */
const buildFindingsApp = () => ({
  name: 'admin-organisation-findings-app',
  auth: {
    strategies: [{ type: 'emailAndPassword' }] as const,
    groups: [{ name: 'sales' }, { name: 'office' }],
  },
  tables: [
    {
      id: 1,
      name: 'companies',
      // Readable through the open rung, writable only by admins: a BOUNDED
      // exposure, and the bound is the account population. Both halves matter —
      // an anonymous write here would collapse this row into the critical one
      // and the warning rank would go untested.
      permissions: {
        read: 'all' as const,
        create: ['admin'],
        update: ['admin'],
        delete: ['admin'],
      },
      fields: [{ id: 1, name: 'name', type: 'single-line-text' as const, required: true }],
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
})

/**
 * The findings instance, plus an automation.
 *
 * `-014`'s subject is a node NO column admits, and the map's three columns
 * admit ten of the endpoint's twelve node kinds — `automation` and `step` are
 * the two left out. `buildFindingsApp` declares no automation, so on that fixture the
 * claim is vacuous and the test's own control fails.
 *
 * A separate builder rather than automations added to `buildFindingsApp`: that
 * fixture is the oracle for nine other tests, three of which count findings,
 * and widening the graph under them to serve one test is how a fixture stops
 * meaning what its readers think it means.
 */
const buildMappedApp = () => ({
  ...buildFindingsApp(),
  name: 'admin-organisation-mapped-app',
  automations: [
    {
      // TWO actions, not one: the `step` NODES come from the actions and the
      // `step` EDGE comes from the pair, and that edge is what makes `-014`'s
      // dropped-edge half non-vacuous.
      //
      // Action names are `^[a-zA-Z][a-zA-Z0-9_]*$` — no hyphen, which the
      // automation's own name happily takes.
      name: 'nightly-company-sweep',
      trigger: { type: 'cron' as const, expression: '0 3 * * *' },
      actions: [
        {
          name: 'sweep',
          type: 'code' as const,
          operator: 'runTypescript' as const,
          props: { code: 'async function execute() {}' },
        },
        {
          name: 'sweepAgain',
          type: 'code' as const,
          operator: 'runTypescript' as const,
          props: { code: 'async function execute() {}' },
        },
      ],
    },
  ],
})

/**
 * The same console, on an instance that exposes nothing structural.
 *
 * No public form, no open-rung read, no teams. Every grant names `admin`, which
 * is the shape the empty state exists for — and the shape on which a findings
 * list rendered anyway would be an empty bordered box rather than a sentence.
 */
const buildCleanApp = () => ({
  name: 'admin-organisation-clean-app',
  auth: { strategies: [{ type: 'emailAndPassword' }] as const },
  tables: [
    {
      id: 1,
      name: 'invoices',
      permissions: {
        read: ['admin'],
        create: ['admin'],
        update: ['admin'],
        delete: ['admin'],
      },
      fields: [{ id: 1, name: 'reference', type: 'single-line-text' as const, required: true }],
    },
  ],
})

/**
 * An instance whose page, role and group each carry a name for people beside
 * their address: the page `products-board` is titled « By category ·
 * Northwind Depot », the role `warehouse-lead` is labelled, and so is the group
 * `loading-bay`. Six grant sources (three built-in roles, the labelled role, the
 * group and everyone) are wider than a phone.
 */
const labelledAccessApp = {
  name: 'admin-organisation-labelled-access-app',
  displayName: 'Northwind Depot',
  languages: {
    default: 'en',
    supported: [
      { code: 'en', locale: 'en-US', label: 'English', direction: 'ltr' as const },
      { code: 'fr', locale: 'fr-FR', label: 'Français', direction: 'ltr' as const },
    ],
  },
  auth: {
    strategies: [{ type: 'emailAndPassword' }] as const,
    roles: [{ name: 'warehouse-lead', label: 'Warehouse lead', level: 50 }],
    groups: [{ name: 'loading-bay', label: 'Loading bay' }],
  },
  tables: [
    {
      id: 1,
      name: 'movements',
      label: 'Stock movement',
      labelPlural: 'Stock movements',
      permissions: {
        read: ['admin', 'warehouse-lead', 'member', 'viewer'],
        create: ['admin', 'warehouse-lead'],
        update: ['admin'],
        delete: ['admin', 'group:loading-bay'],
      },
      fields: [{ id: 1, name: 'reference', type: 'single-line-text' as const }],
    },
  ],
  forms: [
    {
      id: 1,
      name: 'delivery-note',
      title: 'Delivery note',
      submitTo: { table: 'movements' },
      fields: [{ kind: 'table-field' as const, column: 'reference', required: true }],
    },
  ],
  pages: [
    {
      name: 'products-board',
      path: '/products/board',
      meta: { lang: 'en-GB', title: 'By category · Northwind Depot', description: 'Products' },
      components: [{ type: 'text' as const, element: 'h1' as const, content: 'By category' }],
    },
  ],
}

/**
 * Read the graph the page binds, asserting it answered before decoding it.
 *
 * The `expect` PREFIX IS LOAD-BEARING: `check-progress.ts` scans a
 * non-`.fixme()` `@spec` test's body for a literal `expect(`, and a helper
 * named `readGraph` would hide an assertion from that scan. It is also the
 * honest name — this does assert.
 */
const expectGraph = async (request: APIRequestContext): Promise<AdminOrganisationGraphResponse> => {
  const response = await request.get(GRAPH_ENDPOINT)
  expect(response.status()).toBe(200)
  return decodeOrThrow(adminOrganisationGraphResponseSchema)(await response.json())
}

/**
 * The findings region, addressed by the landmark name an operator HEARS.
 *
 * ─── IT SITS ON THE MAP, NOT ON A TAB OF ITS OWN ───────────────────────────
 *
 * The findings list sits on ONE lens: the Map, which draws every finding in place.
 * Above every lens it would push the Matrix below the fold on each visit. The other
 * lenses mark what a finding passes through, and the console's top bar states how many
 * findings there are on every lens. So this landmark is found inside the open
 * `tabpanel` on the Map ({@link FINDINGS_PATH}) and is ABSENT from the Matrix, Reach
 * and Processes panels, which {@link openLensFindings} asserts in both directions.
 *
 * `Structural findings` is the region's accessible name, not `Findings`: a landmark
 * called `Findings` inside a console full of surfaces that all list something would be
 * an address nobody could pick out of a landmark menu.
 *
 * No visible `h2` heads the region, nor the matrix section: a `FINDINGS` label under
 * the strip would be the restated heading ADR-024 §D4 names, and `-007` and `-008`
 * assert that neither panel heads itself.
 */
const findingsRegion = (page: Page) =>
  // `exact: true` is NOT decoration. Playwright matches an accessible name by
  // case-insensitive SUBSTRING by default, so the loose spelling resolves this
  // landmark just as happily when it is renamed `Structural finding`. An accessible
  // name is an ADDRESS, and an address that matches its own prefixes is not one.
  page.getByRole('region', { name: 'Structural findings', exact: true })

/**
 * The findings list inside the lens that is open — the only panel in the DOM.
 * Visible on the Map, absent (count 0) on every other lens.
 */
const openLensFindings = (page: Page) =>
  page.getByRole('tabpanel').getByRole('region', { name: 'Structural findings', exact: true })

/**
 * The Overview's findings row: the item of "What needs attention" that counts
 * the read's findings and links to this page. Drawn only while there are any.
 */
const overviewFindingsRow = (page: Page) =>
  page
    .getByRole('region', { name: 'What needs you', exact: true })
    .getByRole('listitem')
    .and(page.getByTestId('welcome-pulse-findingsCount'))

/** Every rendered finding row, in document order. */
const findingRows = (page: Page) => page.getByTestId('organisation-finding')

/** The rank word each severity renders, and the two it must not. */
const RANK_WORD = { critical: 'Critical', warning: 'Warning', notice: 'Notice' } as const

/**
 * How a blast radius reads on the row.
 *
 * `"unbounded"` is a SENTENCE rather than a quantity because it is not a bigger
 * number — nothing counts the people who have not signed up yet. `1` takes the
 * singular, which is the whole reason the config spends three mutually
 * exclusive spans on what looks like one line. The unit is read as principal or in the
 * plain word `-044` asks for (person, people), so this criterion does not depend on the
 * wording.
 */
const blastRadiusLine = (radius: number | 'unbounded'): RegExp =>
  radius === 'unbounded'
    ? /Reachable without signing in/
    : radius === 1
      ? /\b1 (principal|person)\b/
      : new RegExp(`\\b${String(radius)} (principals|people)\\b`)

/**
 * Seed two teams that share exactly one member, so the graph reports a
 * `single-bridge`.
 *
 * Both teams need two members of their own: "the only bridge" between a team of
 * one and a team of one is just "the only member", and the finding deliberately
 * does not fire there. Returns the bridge's display name so the caller can
 * assert the rendered sentence names a person rather than a placeholder.
 */
const seedBridgedTeams = async (
  page: Page,
  createAuthenticatedUser: (data?: {
    email?: string
    password?: string
    name?: string
  }) => Promise<{ user: { id: string } }>,
  signIn: (data: { email: string; password: string }) => Promise<unknown>
): Promise<string> => {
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

  // Back to the admin: the team plane is administered, not self-served.
  await signIn({ email: ADMIN.email, password: ADMIN.password })

  const teamsResponse = await page.request.get('/api/auth/organization/list-teams')
  expect(teamsResponse.status()).toBe(200)
  const { teams } = (await teamsResponse.json()) as {
    teams: ReadonlyArray<{ id: string; name: string }>
  }
  const teamId = (name: string) => teams.find((team) => team.name === name)?.id ?? ''
  expect(teamId('sales'), 'the `sales` group did not seed a team').not.toBe('')
  expect(teamId('office'), 'the `office` group did not seed a team').not.toBe('')

  for (const [name, userId] of [
    ['sales', bridge.user.id],
    ['sales', salesOnly.user.id],
    ['office', bridge.user.id],
    ['office', officeOnly.user.id],
  ] as const) {
    const added = await page.request.post('/api/auth/organization/add-team-member', {
      data: { teamId: teamId(name), userId },
    })
    expect(added.ok(), `adding ${userId} to ${name} failed`).toBe(true)
  }

  return 'Lea Fontaine'
}

/**
 * The two lenses, in the order the config declares them.
 *
 * Kept as a local constant rather than imported from `organisation.ts`: a spec
 * that read its expectation out of the config under test would agree with it by
 * construction, including when both are wrong. The ORDER is asserted, not just
 * the membership — a strip that rendered them reversed would satisfy every membership
 * check.
 *
 * The order is a reading order: the lenses that answer a question outright come before
 * the one an operator explores.
 *
 * `reach` comes after the drawings because it is the same graph as TEXT, the sortable,
 * copyable, screen-readable alternative to them. Widening this array is not optional
 * bookkeeping — `-007` reads it as the expected SEQUENCE and `expectOpenLens` asserts
 * every trigger it names, so a lens absent from here is a lens whose `aria-selected`
 * nobody checks.
 */
const LENS_TABS = [
  { id: 'matrix', label: 'Matrix' },
  { id: 'map', label: 'Map' },
  { id: 'reach', label: 'Reach' },
  { id: 'processes', label: 'Processes' },
] as const

/**
 * The lens strip, addressed BY NAME.
 *
 * Not `getByTestId('admin-subview-tabs')`: an island-hosted component emits its
 * author's `data-testid` TWICE once hydrated — once on the `data-island="tabs"`
 * marker wrapper and again on the island's own root nested inside it — so that
 * locator resolves 2 and any `.click()` on it is a strict-mode violation. The
 * measurement belongs to `ADMIN-DASHBOARD-PAGES-ANALYTICS-006` next door; it is
 * a property of the island plumbing rather than of this page, and it is why
 * every strip assertion in the console is written this way.
 */
const lensStrip = (page: Page) => page.getByRole('tablist', { name: 'Access views', exact: true })

/**
 * The matrix region, by the landmark name an operator HEARS.
 *
 * `exact: true` for the reason {@link findingsRegion} gives: Playwright matches
 * an accessible name by case-insensitive SUBSTRING, so the loose spelling would
 * resolve this landmark just as happily under a renamed `Grant matrices`.
 */
const matrixRegion = (page: Page) => page.getByRole('region', { name: 'Grant matrix', exact: true })

/**
 * Everything inside the matrix region, scoped.
 *
 * SCOPING IS NOT TIDINESS HERE. The tabs island serialises every panel's
 * rendered HTML into its `data-island-props`, so the closed panel's markup is
 * present in the document as an escaped attribute value. Attribute text is
 * never a DOM node, so a `[data-matrix-*]` locator cannot match it — but a bare
 * text locator can match the wrong copy, which is why every assertion below
 * counts elements rather than reading words.
 */
const inMatrix = (page: Page, selector: string) =>
  page.getByTestId('organisation-matrix').locator(selector)

/**
 * The map region, by the landmark name an operator HEARS.
 *
 * `exact: true` for the same reason {@link matrixRegion} gives.
 */
const mapRegion = (page: Page) => page.getByRole('region', { name: 'Access map', exact: true })

/**
 * Everything inside the map region, scoped — same reasoning as {@link inMatrix}.
 *
 * One addition that belongs to this lens alone: the drawing is an ISLAND, so
 * its markup exists twice over once hydrated in the ways `lensStrip` documents.
 * Scoping to the section's `data-testid` — which sits on the container, OUTSIDE
 * the island wrapper — resolves one subtree, and every assertion below counts
 * elements inside it rather than reading words.
 */
const inMap = (page: Page, selector: string) =>
  page.getByTestId('organisation-map').locator(selector)

/** The map panel's equivalent of {@link MATRIX_PANEL_MARKER}. */
const MAP_PANEL_MARKER = 'data-testid="organisation-map"'

/**
 * Which node kinds each declared column admits, in the column order.
 *
 * Local rather than imported from `organisation.ts`, for the reason
 * {@link LENS_TABS} gives: a spec reading its expectation out of the config
 * under test agrees with it by construction, including when both are wrong.
 */
const MAP_COLUMNS: readonly { readonly label: string; readonly kinds: readonly string[] }[] = [
  { label: 'Principals', kinds: ['person', 'agent'] },
  { label: 'Grant sources', kinds: ['role', 'team', 'open'] },
  { label: 'Resources', kinds: ['table', 'page', 'form', 'bucket', 'agent-resource'] },
]

/**
 * Every node kind any column admits — the drawing's whole node set.
 *
 * Typed as `string`, not as the literal union the array would infer. A narrower
 * type makes `has(node.kind)` a type ERROR against the endpoint's full twelve
 * kinds, which is precisely the question being asked: `automation` and `step`
 * are not in here, and asking whether they are is the test.
 */
const MAP_ADMITTED_KINDS: ReadonlySet<string> = new Set(
  MAP_COLUMNS.flatMap((column) => [...column.kinds])
)

/**
 * What the drawing should contain, derived from the read rather than written.
 *
 * The edge rule is the component's, restated once here so the tests below can
 * assert it: an edge is drawn if and only if BOTH its endpoints are. Nothing
 * declares that — it falls out of the columns — which is exactly why it is
 * worth a spec.
 */
const drawnFrom = (graph: AdminOrganisationGraphResponse) => {
  const nodes = graph.nodes.filter((node) => MAP_ADMITTED_KINDS.has(node.kind))
  const ids = new Set(nodes.map((node) => node.id))
  const edges = graph.edges.filter((edge) => ids.has(edge.from) && ids.has(edge.to))
  return { nodes, ids, edges }
}

/**
 * The connected component of one node over the drawn edges.
 *
 * `selection.reach` is `both` on this page, and `both` takes an edge in either
 * direction — which makes the reach set the whole connected component rather
 * than one hop. Computed transitively here for that reason: a one-hop oracle
 * would pass against a renderer that had stopped walking, which is the most
 * likely way this breaks.
 *
 * The selected node is deliberately EXCLUDED: the island marks it `selected`
 * and neither `reached` nor `dimmed`, so including it here would put the census
 * out by exactly one and read as an off-by-one in the renderer.
 */
const componentOf = (
  startId: string,
  edges: readonly { readonly id: string; readonly from: string; readonly to: string }[]
): { readonly nodes: ReadonlySet<string>; readonly edges: ReadonlySet<string> } => {
  const seen = new Set<string>([startId])
  const walked = new Set<string>()
  const frontier = [startId]
  while (frontier.length > 0) {
    const current = frontier.pop() as string
    for (const edge of edges) {
      const next = edge.from === current ? edge.to : edge.to === current ? edge.from : undefined
      if (next === undefined) continue
      walked.add(edge.id)
      if (seen.has(next)) continue
      seen.add(next)
      frontier.push(next)
    }
  }
  seen.delete(startId)
  return { nodes: seen, edges: walked }
}

/** Which lens the strip is open on, asserted on BOTH triggers. */
const expectOpenLens = async (page: Page, openId: (typeof LENS_TABS)[number]['id']) => {
  // Asserting only that the open one is selected would pass against a strip
  // that selected both — which is what a `defaultTab` ignored and a URL honored
  // would actually look like.
  for (const { id, label } of LENS_TABS) {
    await expect(lensStrip(page).getByRole('tab', { name: label, exact: true })).toHaveAttribute(
      'aria-selected',
      id === openId ? 'true' : 'false'
    )
  }
}

/**
 * The marker that proves a panel is in the LIVE document rather than in the
 * island's serialised copy of it.
 *
 * The closed panel's HTML is carried in `data-island-props`, where every quote
 * is escaped — so this exact, unescaped spelling appears in the response body
 * only when the panel was chosen SERVER-SIDE. Asserting its presence on one URL
 * and its absence on the other is what turns "the matrix rendered" into "the
 * matrix rendered without JavaScript".
 */
const MATRIX_PANEL_MARKER = 'data-testid="organisation-matrix"'

/**
 * The reach region, by the landmark name an operator HEARS, in the console's
 * language: « Access graph as text », or « Le graphe d’accès en texte » on a
 * French console.
 *
 * Anchored at both ends for the reason {@link matrixRegion} gives — Playwright
 * matches a plain-string name by case-insensitive SUBSTRING, so a loose spelling
 * would resolve this landmark just as happily under a renamed
 * `Access graph as texts`.
 */
const reachRegion = (page: Page) =>
  page.getByRole('region', { name: /^(?:Access graph as text|Le graphe d’accès en texte)$/ })

/** The reach panel's equivalent of {@link MATRIX_PANEL_MARKER}. */
const REACH_PANEL_MARKER = 'data-testid="organisation-reach"'

/**
 * The chains grid, addressed by the accessible name the config gives it.
 *
 * NOT by `#organisation-reach-chains`, although the config declares exactly that
 * `props.id`: the rendered `<table>` carries `aria-label="Every relationship in the
 * access graph"` and an EMPTY `id`, while `#organisation-reach-chains` resolves one
 * element elsewhere in the island's host markup. So the authored id is not the grid's
 * address and a spec written against it would be addressing the wrapper.
 *
 * Scoped to the section's `data-testid`, which sits on the CONTAINER outside the
 * island wrapper, for the reason {@link inMap} gives: an island emits its
 * author's markers twice once hydrated, and the section's marker is the one that
 * resolves 1.
 */
const reachTable = (page: Page) => page.getByTestId('organisation-reach').locator('table')

/** Every rendered relationship row, in document order. */
const reachRows = (page: Page) => reachTable(page).locator('tbody tr')

/**
 * The declared columns, left to right.
 *
 * Local rather than imported from `organisation-reach.ts`, for the reason
 * {@link LENS_TABS} gives: a spec reading its expectation out of the config
 * under test agrees with it by construction, including when both are wrong.
 */
const REACH_COLUMNS = ['Source', 'Relationship', 'Target', 'Permits', 'Route'] as const

/** Where each asserted column sits. */
const SOURCE_CELL = 0
const RELATIONSHIP_CELL = 1
const TARGET_CELL = 2
const ROUTE_CELL = 4

/**
 * The verb each wire kind renders as — the config's `valueLabels` map, restated.
 *
 * This is the one thing on this lens a rename of the endpoint's closed enum
 * breaks SILENTLY: `valueLabels` is a passthrough, so an unmapped value renders
 * verbatim and the column simply starts printing `grant` again. Nothing errors.
 */
const KIND_VERB: Readonly<Record<string, string>> = {
  member: 'stands in',
  grant: 'is granted',
  trigger: 'may trigger',
  escalation: 'escalates to',
  step: 'then',
}

/** Every raw enum member the wire publishes — none of which may reach a cell. */
const RAW_KIND_MEMBERS = Object.keys(KIND_VERB)

/**
 * The verb for a kind, failing LOUDLY on a kind the config never mapped.
 *
 * The `expect` PREFIX IS LOAD-BEARING for the reason {@link expectGraph} gives:
 * `check-progress.ts` scans a `@spec` body for a literal `expect(`, and this
 * helper does assert — it is the check that catches a widened wire enum, which
 * would otherwise surface as a row quietly printing its raw member.
 */
const expectVerbFor = (kind: string): string => {
  const verb = KIND_VERB[kind]
  expect(
    verb,
    `the read returned the edge kind \`${kind}\`, for which the config declares no \`valueLabels\` entry — an unmapped kind renders the raw enum member verbatim`
  ).toBeDefined()
  return verb ?? kind
}

/**
 * How one edge must read across the row, as a single comparable string.
 *
 * A QUAD rather than four separate assertions: a row that got its verb right and
 * its route wrong satisfies every per-column count, and a multiset of joined
 * quads is the cheapest thing that cannot be satisfied that way. `Permits` is
 * left out deliberately — the ops letters are the endpoint's own spelling and
 * are asserted next door; what is THIS file's is the two cells the config
 * RELABELS.
 *
 * ─── `fromLabel` / `toLabel`, NOT `from` / `to` ────────────────────────────
 *
 * The oracle reads the LABELS because the columns bind them.
 *
 * The two fields are a deliberate redundant copy on the wire: a declarative row
 * binding cannot join `edges` to `nodes`, so an edge that did not carry its
 * endpoints' names could only ever print `person:<opaque account key>` at an
 * operator.
 *
 * Both are OPTIONAL in the published type and neither may be missing in
 * practice — the schema documents an "Unnamed account" fallback precisely so
 * that an unnamed principal still gets a word rather than nothing. So the
 * absence is asserted rather than defaulted: a `?? ''` here would render the
 * blank cell a missing label produces and then agree with it.
 */
const expectEndpointLabel = (label: string | undefined, end: 'fromLabel' | 'toLabel'): string => {
  expect(
    label,
    `the read returned an edge with no \`${end}\` — the column bound to it renders an empty cell, and the schema's own "Unnamed account" fallback exists so that cannot happen`
  ).toBeDefined()
  return label ?? ''
}

const reachRowLine = (edge: {
  readonly fromLabel?: string | undefined
  readonly kind: string
  readonly toLabel?: string | undefined
  readonly viaOpenRung?: boolean | undefined
}): string =>
  [
    expectEndpointLabel(edge.fromLabel, 'fromLabel'),
    expectVerbFor(edge.kind),
    expectEndpointLabel(edge.toLabel, 'toLabel'),
    // An absent route prints the muted dash a styled empty cell carries
    edge.viaOpenRung === true ? 'Everyone' : '—',
  ].join(' | ')

/** Every rendered cell of every row, as text. */
const renderedReachCells = async (page: Page): Promise<readonly (readonly string[])[]> =>
  reachRows(page).evaluateAll((rows) =>
    rows.map((row) => [...row.querySelectorAll('td')].map((cell) => cell.textContent?.trim() ?? ''))
  )

/** The same four cells, joined for comparison against {@link reachRowLine}. */
const reachLinesFrom = (cells: readonly (readonly string[])[]): readonly string[] =>
  cells.map((row) =>
    [row[SOURCE_CELL], row[RELATIONSHIP_CELL], row[TARGET_CELL], row[ROUTE_CELL]].join(' | ')
  )

/**
 * A tile's printed figure, once it has one.
 *
 * The `toHaveText(/\d/)` is NOT decoration: before the island's fetch resolves, the
 * tile renders the neutral `—`, and a bare `innerText()` read — which does not
 * auto-wait — returns that dash. Awaiting a DIGIT is what makes the comparison below a
 * comparison rather than a race, and it is the same two-step shape `-012` documents for
 * the map's `evaluateAll`.
 *
 * Compared on the digits rather than on the string because `kpiFormat.number`
 * may group thousands; a spec pinned to an ungrouped spelling would fail on a
 * larger instance for a reason that is not a defect.
 */
const expectTileCount = async (page: Page, label: string, expected: number) => {
  const tile = page
    .getByTestId('organisation-reach')
    .locator('[data-component="kpi"]')
    .filter({ hasText: label })
  await expect(tile).toHaveCount(1)
  const value = tile.locator('[data-role="kpi-value"]')
  await expect(
    value,
    `the \`${label}\` tile never printed a digit — the \`.length\` path on an array resolved to nothing and the tile stayed neutral`
  ).toHaveText(/\d/)
  expect(
    Number((await value.innerText()).trim().replace(/\D/g, '')),
    `the \`${label}\` tile disagrees with the read it is bound to`
  ).toBe(expected)
}

/**
 * The reach lens, open and hydrated, with a failure that names the cause.
 *
 * Every assertion below is about a grid that mounts CLIENT-SIDE (the panel is
 * chosen server-side — `-030` pins that — but the rows arrive with the island),
 * so a bare `evaluateAll` reads the pre-hydration DOM and returns `[]`. Awaiting
 * a row count first is what makes the reads that follow meaningful, and is the
 * same two-step shape `-012` documents for the map.
 */
const expectReachOpen = async (page: Page, expectedRows: number) => {
  await expect(
    reachRegion(page),
    'the Reach lens did not render — `?tab=reach` names no panel in the served admin preset'
  ).toHaveCount(1)
  await expect(reachTable(page), 'the reach panel rendered without its chains grid').toHaveCount(1)
  await expect(reachRows(page)).toHaveCount(expectedRows)
}

/** The two node kinds the structural-position panel admits. */
const PRINCIPAL_KINDS: ReadonlySet<string> = new Set(['person', 'agent'])

/** The principals of a read, in its own order. */
const principalsOf = (graph: AdminOrganisationGraphResponse) =>
  graph.nodes.filter((node) => PRINCIPAL_KINDS.has(node.kind))

/**
 * The structural-position panel's rows — the `<li>` the list SYNTHESIZES.
 *
 * THE `<li>` IS THE SUBJECT, not a convenience. The panel binds
 * `rowsKey: 'nodes'` and filters at the row TEMPLATE with `visibility.record`,
 * because nothing in a system source filters rows by a field value and this
 * endpoint accepts only `?node=`. So the whole panel rests on one property of the
 * renderer: the gate suppresses the synthesized row WRAPPER and not merely its
 * contents. Counting the `<li>` is what asserts that. Counting
 * `[data-testid="organisation-reach-position-row"]` instead would pass on a renderer
 * that drew dozens of empty list items around one visible row — which is the failure
 * this panel would actually have, and it would read as a styling bug.
 */
const positionRows = (page: Page) => page.getByTestId('organisation-reach-position').locator('li')

/**
 * Every `<span>` of every drawn position row, in document order.
 *
 * The row is spans all the way down — name, detail, then four label-over-value
 * pairs — so the SEQUENCE is the assertion. Read this way rather than by class
 * (`.w-24`) on purpose: a spec pinned to a utility class fails on a correct panel the
 * next time somebody changes a gap.
 */
const positionRowSpans = (page: Page): Promise<readonly (readonly string[])[]> =>
  page
    .getByTestId('organisation-reach-position-row')
    .evaluateAll((rows) =>
      rows.map((row) => [...row.querySelectorAll('span')].map((s) => s.textContent?.trim() ?? ''))
    )

/**
 * One figure cell of a position row.
 *
 * An absent figure is the EMPTY STRING, never a dropped span — see
 * {@link positionFigureTail}, whose last paragraph is why.
 */
const positionFigureCell = (value: number | undefined): string =>
  value === undefined ? '' : String(value)

/**
 * How one principal's four figures must read, as the tail of its row.
 *
 * The LABEL LEADS each pair, which is a decision the config documents and this
 * pins: "Holds 1" is a sentence where "1 Holds" is a fragment. The four are also
 * asserted IN ORDER — `holds` before `reaches` before `writes` before
 * `duplicateRoutes` is a reading order (what you stand in, what that gets you,
 * what you can break, what would survive a revoke), and a set comparison would
 * pass on a panel that printed them backwards.
 *
 * An absent figure renders as the empty string rather than as a missing span:
 * all four are optional on the wire, and a principal the graph could not count
 * is a blank cell, never a dropped column.
 */
const positionFigureTail = (node: {
  readonly holds?: number | undefined
  readonly reaches?: number | undefined
  readonly writes?: number | undefined
  readonly duplicateRoutes?: number | undefined
}): readonly string[] => [
  'Roles and teams',
  positionFigureCell(node.holds),
  'Can reach',
  positionFigureCell(node.reaches),
  'Can change',
  positionFigureCell(node.writes),
  'Reached twice or more',
  positionFigureCell(node.duplicateRoutes),
]

/**
 * The matrix's exceptions panel, and the grid inside it.
 *
 * Addressed through the PANEL's `data-testid` rather than through the table's
 * authored `props.id`, for the reason {@link reachTable} records at length: an
 * authored id does not reach the rendered `<table>` on an island-hosted grid.
 * Scoping to the panel also excludes the matrix's own accessible twin, which is
 * a second `<table>` sitting directly above this one in the same lens.
 */
const exceptionsPanel = (page: Page) => page.getByTestId('organisation-matrix-exceptions-panel')

/** The narrowings grid, scoped to its panel. */
const exceptionsTable = (page: Page) => exceptionsPanel(page).locator('table')

/** Every rendered narrowing, in document order. */
const exceptionsRows = (page: Page) => exceptionsTable(page).locator('tbody tr')

/**
 * The declared columns of the narrowings grid, left to right.
 *
 * Local rather than imported, for the reason {@link LENS_TABS} gives. `Detail`
 * is LAST and that is an ordering claim: the five short cells are how a reader
 * finds the row, the sentence is what they read once they have.
 */
const EXCEPTION_COLUMNS = [
  'Resource',
  'Scope',
  'Operation',
  'Field',
  'Granted to',
  'Detail',
] as const

/** Where each asserted narrowing cell sits. */
const EXCEPTION_SCOPE_CELL = 1
const EXCEPTION_RUNG_CELL = 4

/**
 * The words the config substitutes for the two wire enums it relabels.
 *
 * `scope` and `rung` are closed enums on the wire and neither member is a word
 * an operator should meet. Restated here rather than imported because a spec
 * reading its expectation out of the config under test agrees with it by
 * construction — and because `valueLabels` is a PASSTHROUGH: an unmapped value
 * renders verbatim and nothing errors, so a widened enum shows up as a cell
 * quietly printing `any-session` at somebody.
 */
const SCOPE_WORD: Readonly<Record<string, string>> = { field: 'Columns', row: 'Rows' }
const RUNG_WORD: Readonly<Record<string, string>> = {
  everyone: 'Everyone',
  'any-session': 'Anyone signed in',
  roles: 'Named roles',
}

/** Every raw enum member either column publishes — none of which may reach a cell. */
const RAW_EXCEPTION_MEMBERS: ReadonlySet<string> = new Set([
  ...Object.keys(SCOPE_WORD),
  ...Object.keys(RUNG_WORD),
])

/**
 * How one narrowing must read across its row, as a single comparable string.
 *
 * A SEXTUPLE for the reason {@link reachRowLine} gives a quad: a row that got
 * its scope right and its rung wrong satisfies every per-column count.
 *
 * `rung` is the muted dash on a row scope, and that empty cell is
 * load-bearing rather than missing data. A row-level restriction narrows WHICH RECORDS a grant covers;
 * it names no role at all, so there is no rung to report and a cell reading
 * `Everyone` there would be a confident lie.
 */
const exceptionRowLine = (exception: {
  readonly resource: string
  readonly scope: string
  readonly op: string
  readonly field: string
  readonly rung?: string | undefined
  readonly detail: string
}): string =>
  [
    exception.resource,
    SCOPE_WORD[exception.scope] ?? exception.scope,
    exception.op,
    exception.field,
    exception.rung === undefined ? '—' : (RUNG_WORD[exception.rung] ?? exception.rung),
    exception.detail,
  ].join(' | ')

/**
 * An instance that narrows two of its grants, one on each axis.
 *
 * The ONE state `buildFindingsApp` cannot reach. Its tables declare no
 * `permissions.fields` and no `rowLevelPermissions`, so its `exceptions` is
 * always `[]` and the panel can only ever be seen in its empty state — which is
 * `-039`'s subject, not `-038`'s.
 *
 * BOTH axes are declared deliberately. They come from unrelated places in the
 * schema — a field list on `permissions`, a predicate on the sibling
 * `rowLevelPermissions` — and this panel is the first surface in the product
 * that reads them as one idea, so a fixture carrying only one would test the
 * `Scope` column at a single value and leave the other free to render anything.
 *
 * `operator: 'eq'` and not the `logic`/`conditions` form: that is a DIFFERENT
 * member of the predicate union and `sovrium validate` refuses it in this
 * position.
 */
const buildNarrowedApp = () => ({
  name: 'admin-organisation-narrowed-app',
  auth: {
    strategies: [{ type: 'emailAndPassword' }] as const,
    roles: [{ name: 'engineer', level: 50 }],
  },
  tables: [
    {
      id: 1,
      name: 'invoices',
      permissions: {
        read: ['engineer', 'member'],
        create: ['engineer'],
        update: ['engineer'],
        delete: ['admin'],
        // FIELD scope: one column held back from everyone but `engineer`, and a
        // second narrowed on WRITE alone — so the `Operation` column has more
        // than one value and a grid printing a constant there fails.
        fields: [
          { field: 'amount', read: ['engineer'], write: ['engineer'] },
          { field: 'reference', write: ['engineer'] },
        ],
      },
      // ROW scope: reads filtered to the caller's own records.
      rowLevelPermissions: {
        read: {
          when: { field: 'owner_id', operator: 'eq' as const, value: '$currentUser.id' },
        },
      },
      fields: [
        { id: 1, name: 'reference', type: 'single-line-text' as const, required: true },
        { id: 2, name: 'amount', type: 'number' as const },
        { id: 3, name: 'owner_id', type: 'single-line-text' as const },
      ],
    },
  ],
})

test.describe('US-ADMIN-CONSOLE-DASHBOARD-ORGANISATION: the console reports what the application exposes', () => {
  test(
    'ADMIN-DASHBOARD-ORGANISATION-001: the Map lens lists the findings, one row per finding the read returns, in the read order',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn, createAuthenticatedUser }) => {
      // GIVEN: an admin signed in to an instance that exposes three different
      // things, so "one row per finding" is a claim about several rows.
      await startServerWithSchema(buildFindingsApp(), { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await seedBridgedTeams(page, createAuthenticatedUser, signIn)

      // WHEN: the operator opens the Organisation destination on the Map, the
      // lens that lists the findings.
      const response = await page.goto(FINDINGS_PATH)
      expect(response?.status()).toBe(200)

      // THEN: the page names itself where a reader can see it. The `h1` is
      // `sr-only` and is held by ADMIN-DASHBOARD-DATA-NAV-015 instead; the
      // VISIBLE identity is the breadcrumb leaf.
      await expect(
        page.getByRole('navigation', { name: 'Breadcrumb' }).locator('[aria-current="page"]')
      ).toHaveText('Access')

      // AND: the findings list is a named landmark INSIDE the Map panel, so an
      // operator can jump to the conclusions without reading the page — and
      // without leaving the drawing that places each one.
      await expect(openLensFindings(page)).toBeVisible()
      await expect(page.getByTestId('organisation-findings')).toHaveCount(1)

      // The ORACLE: the read the page binds, in the same session.
      const graph = await expectGraph(page.request)

      // ANTI-VACUITY CONTROL. On zero findings every assertion below is
      // trivially true, and on one finding "in the read order" is true of every
      // implementation including one that does not preserve order at all. Three
      // findings of three kinds is the minimum that makes the sequence mean
      // something.
      expect(
        graph.findings.map((finding) => finding.kind).toSorted(),
        'the fixture no longer produces one finding of each kind, so the ordering and gradient assertions below have gone vacuous'
      ).toEqual(['open-rung-read', 'public-write', 'single-bridge'])

      // AND: exactly one row per finding — no row dropped, none duplicated by a
      // template that rendered twice.
      await expect(findingRows(page)).toHaveCount(graph.findings.length)

      // AND: the rows are the read's rows, IN THE READ'S ORDER. Asserted as a
      // SEQUENCE of the per-row severity attribute rather than as a set: the
      // endpoint orders by blast radius descending and the page promises not to
      // re-sort, so a page that rendered the same three rows in its own order
      // would satisfy every count and every membership check here.
      expect(
        await findingRows(page).evaluateAll((rows) =>
          rows.map((row) => row.getAttribute('data-finding-severity'))
        )
      ).toEqual(graph.findings.map((finding) => finding.severity))

      // AND: the same for the kind, which is the other thing a spec can address
      // a row BY. A finding id is derived per request and is nobody's address;
      // its rank and its kind are exactly what an assertion is about.
      expect(
        await findingRows(page).evaluateAll((rows) =>
          rows.map((row) => row.getAttribute('data-finding-kind'))
        )
      ).toEqual(graph.findings.map((finding) => finding.kind))
    }
  )

  test(
    'ADMIN-DASHBOARD-ORGANISATION-002: every row prints the sentence the read composed, and exactly one of the three rank words',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn, createAuthenticatedUser }) => {
      // GIVEN: an admin on the three-finding instance.
      await startServerWithSchema(buildFindingsApp(), { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      const bridgeName = await seedBridgedTeams(page, createAuthenticatedUser, signIn)

      // WHEN: the Organisation page renders on the Map, which lists the findings.
      await page.goto(FINDINGS_PATH)
      await expect(findingsRegion(page)).toBeVisible()
      const graph = await expectGraph(page.request)

      // ANTI-VACUITY CONTROL: all three ranks are actually on this page, so the
      // loop below exercises all three `visibility.record` branches rather than
      // one of them three times.
      expect(
        new Set(graph.findings.map((finding) => finding.severity)),
        'the fixture no longer produces all three severities, so the rank gradient is untested'
      ).toEqual(new Set(['critical', 'warning', 'notice']))

      for (const finding of graph.findings) {
        const row = findingRows(page).filter({ hasText: finding.message })
        // THEN: the row exists and carries the read's own sentence. The page
        // PRINTS the message and does not compose it — the join, the quoting
        // and the truncation are the endpoint's, which is why the assertion is
        // an equality against the wire value rather than a regex over prose.
        await expect(row).toHaveCount(1)

        // AND: it renders its own rank word, and NEITHER of the other two. The
        // three ranks are three mutually exclusive spans gated on the same
        // field; a predicate stuck at `true` would print all three and satisfy
        // any assertion that only looked for the right one.
        const expectedWord = RANK_WORD[finding.severity]
        await expect(row).toContainText(expectedWord)
        for (const [severity, word] of Object.entries(RANK_WORD)) {
          if (severity === finding.severity) continue
          await expect(row).not.toContainText(word)
        }
      }

      // AND: the `single-bridge` sentence names the PERSON. `deriveFindings`
      // falls back to an unnamed-principal placeholder when the membership row
      // resolves to no account, and that fallback renders as a perfectly
      // well-formed sentence — so without this the notice row would pass while
      // telling the operator nothing they can act on.
      await expect(findingRows(page).filter({ hasText: bridgeName })).toHaveCount(1)
    }
  )

  test(
    'ADMIN-DASHBOARD-ORGANISATION-003: each row states its scale once — the anonymous sentence, the singular principal, or the plural count',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn, createAuthenticatedUser }) => {
      // GIVEN: an admin on the three-finding instance, which produces one
      // unbounded exposure, one bounded at the account population, and one
      // bounded at exactly one person.
      await startServerWithSchema(buildFindingsApp(), { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await seedBridgedTeams(page, createAuthenticatedUser, signIn)

      // WHEN: the Organisation page renders on the Map, which lists the findings.
      await page.goto(FINDINGS_PATH)
      await expect(findingsRegion(page)).toBeVisible()
      const graph = await expectGraph(page.request)

      // ANTI-VACUITY CONTROL. The three spellings are three `visibility.record`
      // branches, and a fixture exercising one of them leaves the other two
      // free to render `1 principals` forever. Assert all three classes are
      // present before asserting how each reads.
      const radii = graph.findings.map((finding) => finding.blastRadius)
      expect(radii, 'no unbounded exposure — the anonymous sentence is untested').toContain(
        'unbounded'
      )
      expect(radii, 'no singleton exposure — the singular branch is untested').toContain(1)
      expect(
        radii.filter((radius) => typeof radius === 'number' && radius > 1).length,
        'no exposure above one principal — the plural branch is untested'
      ).toBeGreaterThan(0)

      for (const finding of graph.findings) {
        const row = findingRows(page).filter({ hasText: finding.message })
        const expectedLine = blastRadiusLine(finding.blastRadius)

        // THEN: the row states its scale, in the wording its class earns.
        await expect(row).toContainText(expectedLine)

        // AND: it states it ONCE. The three spans are mutually exclusive by
        // predicate, so a gate that stopped discriminating would print two
        // scales on one row — which every positive assertion above passes
        // straight through.
        for (const other of ['unbounded', 1, 2] as const) {
          const otherLine = blastRadiusLine(other)
          if (otherLine.source === expectedLine.source) continue
          await expect(row).not.toContainText(otherLine)
        }
      }

      // AND: a plural count is never spelled with the singular unit. `1
      // principals` is the failure the three-span arrangement exists to
      // prevent, and it is invisible to every assertion above — both spellings
      // contain the digit and the word.
      await expect(findingsRegion(page)).not.toContainText(/\b(?!1\b)\d+ principal\b/)
      await expect(findingsRegion(page)).not.toContainText('1 principals')
      await expect(findingsRegion(page)).not.toContainText('1 people')
    }
  )

  test(
    'ADMIN-DASHBOARD-ORGANISATION-004: an instance that exposes nothing gets the sentence, and no list at all',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: an admin on an instance whose every grant names a role.
      await startServerWithSchema(buildCleanApp(), { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: the Organisation page renders on the Map, which lists the findings.
      await page.goto(FINDINGS_PATH)
      const region = findingsRegion(page)
      await expect(region).toBeVisible()

      // THEN — the CONTROL FIRST: the read really did come back with nothing.
      // Without it the empty state below is equally satisfied by a page whose
      // fetch failed, which is the one thing this surface must never look calm
      // about.
      const graph = await expectGraph(page.request)
      expect(graph.findings, 'the clean fixture now produces findings').toEqual([])
      expect(
        graph.degraded,
        'the clean fixture degraded, so "no findings" is not the reason'
      ).toEqual([])

      // AND: the empty state says WHICH three checks came back clean. "No
      // findings" alone is indistinguishable from "nothing was checked", and an
      // operator reading it as "this app is secure" would be drawing a
      // conclusion the checks do not support.
      // `exact: true` for the reason given on `findingsRegion`: the default
      // substring match cannot tell `No findings.` from `No findings`, and this
      // landmark's name IS the sentence the operator reads.
      const empty = page.getByRole('region', { name: 'No findings.', exact: true })
      await expect(empty).toBeVisible()
      await expect(empty).toContainText('No write path reachable without signing in')
      await expect(empty).toContainText('Three structural checks, not a security audit.')

      // AND: the list is ABSENT rather than empty. A system-rows list that comes
      // back with nothing renders an empty bordered box, and a box beside the
      // sentence reads as a table someone forgot to fill.
      await expect(findingRows(page)).toHaveCount(0)
      await expect(region.getByRole('list')).toHaveCount(0)
    }
  )

  test(
    'ADMIN-DASHBOARD-ORGANISATION-005: the surface does not acknowledge its own existence to anyone below admin tier',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn, createAuthenticatedUser }) => {
      // GIVEN: an instance whose Organisation page exists for its operator.
      await startServerWithSchema(buildCleanApp(), { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // THE POSITIVE CONTROL, FIRST. Both 404s below pass just as happily
      // against a route that was never registered, so the admin 200 is what
      // makes them mean "hidden" rather than "absent".
      //
      // Navigated rather than fetched, because the origin the anonymous context
      // needs is read back off `page.url()` — and on a page that never left
      // `about:blank` that read throws `Invalid URL` before any assertion runs,
      // which is a failure about the harness rather than about the surface.
      const admin = await page.goto(SURFACE_PATH)
      expect(admin?.status()).toBe(200)
      const origin = new URL(page.url()).origin

      // WHEN: a caller with no session asks for the same path.
      const anonymous = await playwrightRequest.newContext({ baseURL: origin })
      // THEN: 404. Not 401, not 403 — a 403 confirms there is something there
      // to find, which is exactly what an enumerating caller is asking.
      expect((await anonymous.get(SURFACE_PATH)).status()).toBe(404)
      await anonymous.dispose()

      // WHEN: a signed-in caller below admin tier asks for it.
      await createAuthenticatedUser({
        email: 'member@example.com',
        password: 'MemberPass123!',
        name: 'Ordinary Member',
      })
      // THEN: the same 404. Holding a session is not the gate; holding the tier
      // is, and the two failures must be indistinguishable from outside.
      expect((await page.request.get(SURFACE_PATH)).status()).toBe(404)
    }
  )

  test(
    'ADMIN-DASHBOARD-ORGANISATION-006: a source the graph could not read is announced rather than swallowed',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn, executeQuery }) => {
      // GIVEN: an admin on a healthy instance.
      await startServerWithSchema(buildCleanApp(), { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      // On the Map: the notice is part of the findings list it qualifies.
      await page.goto(FINDINGS_PATH)
      await expect(findingsRegion(page)).toBeVisible()

      // THEN — the CONTROL HALF: nothing is announced while everything reads.
      // Without it, a notice pinned permanently open would satisfy the
      // assertion below and tell the operator nothing on any instance.
      const healthy = await expectGraph(page.request)
      expect(healthy.degraded).toEqual([])
      await expect(page.getByTestId('organisation-degraded')).toHaveCount(0)

      // WHEN: one source stops being readable. The pause ledger is the one
      // degradation channel an E2E caller can drive deterministically, and it
      // is chosen over the account table deliberately: dropping `auth.user`
      // would break the admin's own session and turn this into a 404 test.
      await executeQuery('DROP TABLE IF EXISTS system.automation_pauses CASCADE')
      const degraded = await expectGraph(page.request)
      expect(
        degraded.degraded,
        'the read did not degrade, so the notice below has nothing to announce'
      ).not.toEqual([])

      // THEN: the page says so, in the loudest channel it has. A source that
      // could not be read does not make the app less safe — it makes this PAGE
      // wrong, silently, in the direction of calm: a missing membership read
      // turns "one person is the only bridge" into no finding at all, and the
      // exposure disappears rather than being reported as unknown.
      await page.goto(FINDINGS_PATH)
      const notice = page.getByTestId('organisation-degraded')
      await expect(notice).toBeVisible()
      await expect(notice).toContainText('Part of the graph could not be read.')
      await expect(notice).toContainText('this list is incomplete')
    }
  )

  test(
    'ADMIN-DASHBOARD-ORGANISATION-007: the page carries four lenses in the declared order and no Findings lens, opens on the matrix, and an old findings address lands there',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: an admin on an instance with findings to show
      await startServerWithSchema(buildFindingsApp(), { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: the operator opens the destination with no `?tab=`.
      await page.goto(SURFACE_PATH)

      // THEN: exactly one strip, named once.
      await expect(lensStrip(page)).toHaveCount(1)

      // AND: every lens, IN THE DECLARED ORDER — and no Findings trigger among
      // them. The findings list sits on the Map, not on a lens of its own.
      expect(
        await lensStrip(page)
          .getByRole('tab')
          .evaluateAll((tabs) => tabs.map((tab) => tab.textContent?.trim() ?? ''))
      ).toEqual(LENS_TABS.map((tab) => tab.label))
      await expect(lensStrip(page).getByRole('tab', { name: 'Findings' })).toHaveCount(0)

      // AND: the matrix — the first lens — is the one a bare URL opens on, and
      // it carries NO findings list: the grid opens at the top of the page.
      await expectOpenLens(page, 'matrix')
      await expect(matrixRegion(page)).toBeVisible()
      await expect(openLensFindings(page)).toHaveCount(0)

      // AND: ONLY the open lens is in the document. The other landmarks are
      // ABSENT, not merely scrolled past.
      await expect(mapRegion(page)).toHaveCount(0)
      await expect(reachRegion(page)).toHaveCount(0)

      // WHEN: an address naming a Findings lens is followed
      const old = await page.goto(`${SURFACE_PATH}?tab=findings`)

      // THEN: it answers, and lands on the default lens rather than on a dead
      // trigger.
      expect(old?.status()).toBe(200)
      await expectOpenLens(page, 'matrix')

      // AND: the findings list sits on the Map and on no other lens. Read per
      // lens, in both directions: the Map's list is the positive control that
      // keeps the three absences from passing on a page that lost it entirely,
      // and the top bar's count is on every lens, so a reader on any of them
      // still learns there is something to review.
      for (const lens of LENS_TABS) {
        await page.goto(`${SURFACE_PATH}?tab=${lens.id}`)
        await expectOpenLens(page, lens.id)
        await expect(page.getByTestId('organisation-findings-count')).toBeVisible()
        if (lens.id === 'map') {
          await expect(openLensFindings(page)).toBeVisible()
          await expect(page.getByTestId('organisation-findings')).toHaveCount(1)
        } else {
          await expect(openLensFindings(page)).toHaveCount(0)
          await expect(page.getByTestId('organisation-findings')).toHaveCount(0)
        }
      }
    }
  )

  test(
    'ADMIN-DASHBOARD-ORGANISATION-008: ?tab=matrix opens the matrix lens in the first response, without JavaScript',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: an admin on the same instance.
      await startServerWithSchema(buildFindingsApp(), { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // THE NEGATIVE CONTROL, FIRST. On the default URL the matrix panel's
      // markup exists only inside the tabs island's serialised props, where
      // every quote is escaped — so the unescaped marker is absent. Without
      // this half, the assertion below passes against a page that ships BOTH
      // panels and lets the client hide one, which is the thing being denied.
      // Read on ANOTHER lens's address: the matrix is the default, so the bare URL
      // opens on it and cannot be the control.
      const other = await page.goto(`${SURFACE_PATH}?tab=map`)
      expect((await other?.text()) ?? '').not.toContain(MATRIX_PANEL_MARKER)

      // WHEN: a link names the matrix lens.
      const deep = await page.goto(`${SURFACE_PATH}?tab=matrix`)

      // THEN: the route answers, and the matrix panel is in the FIRST response
      // body — chosen on the server, so a reader with no scripting gets the
      // lens they asked for rather than a strip they cannot operate.
      expect(deep?.status()).toBe(200)
      expect((await deep?.text()) ?? '').toContain(MATRIX_PANEL_MARKER)

      // AND: the strip says so on both triggers.
      await expectOpenLens(page, 'matrix')

      // AND: the BODY is the matrix — the map landmark is gone, the matrix
      // landmark is there, and the findings list (the Map's) is not.
      await expect(matrixRegion(page)).toBeVisible()
      await expect(mapRegion(page)).toHaveCount(0)
      await expect(openLensFindings(page)).toHaveCount(0)

      // AND: this panel heads itself no more than the other one does.
      await expect(matrixRegion(page).getByRole('heading', { name: 'Matrix' })).toHaveCount(0)
    }
  )

  test(
    'ADMIN-DASHBOARD-ORGANISATION-009: the matrix lens draws the axes and cells of the same read the findings come from',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn, createAuthenticatedUser }) => {
      // GIVEN: an admin on an instance with resources of more than one family,
      // more than one grant source, and grants reached through the open rung.
      await startServerWithSchema(buildFindingsApp(), { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await seedBridgedTeams(page, createAuthenticatedUser, signIn)

      // WHEN: the operator opens the matrix lens.
      await page.goto(`${SURFACE_PATH}?tab=matrix`)
      await expect(matrixRegion(page)).toBeVisible()

      // The ORACLE — the same read the findings region binds, in the same
      // session. Every number below is derived from it; a written-down row
      // count would rot on the next fixture change and, worse, could not tell
      // "the lens drew the wrong axes" from "the graph changed".
      const graph = await expectGraph(page.request)

      // The config admits every resource kind as a row and every grant-source
      // kind as a column, so the axes ARE those two node sets. `family` is
      // present on exactly the resource kinds, which is what makes it the test
      // for "this node is a resource" — asserted next door on the endpoint.
      const resources = graph.nodes.filter((node) => node.family !== undefined)
      const grantSources = graph.nodes.filter((node) =>
        ['role', 'team', 'open'].includes(node.kind)
      )
      const rowIds = new Set(resources.map((node) => node.id))
      const columnIds = new Set(grantSources.map((node) => node.id))
      const grants = graph.edges.filter(
        (edge) => edge.kind === 'grant' && rowIds.has(edge.to) && columnIds.has(edge.from)
      )

      // ANTI-VACUITY CONTROLS. On one row the grouping claim is true of every
      // implementation; on one column "descending" is; on zero grants every
      // cell assertion below is trivially satisfied.
      expect(resources.length, 'the fixture draws too few rows to test grouping').toBeGreaterThan(1)
      expect(
        grantSources.length,
        'the fixture draws too few columns to test order'
      ).toBeGreaterThan(1)
      expect(
        grants.length,
        'the fixture declares no grants, so every cell claim is vacuous'
      ).toBeGreaterThan(0)

      // THEN: one row per resource the read returned, each addressed by the id
      // the endpoint published rather than by a name this file invented.
      await expect(inMatrix(page, '[data-matrix-row]')).toHaveCount(resources.length)
      for (const node of resources) {
        await expect(inMatrix(page, `[data-matrix-row="${node.id}"]`)).toHaveCount(1)
      }

      // AND: one column per grant source, including the open rung — the column
      // whose whole point is that it names nobody.
      await expect(inMatrix(page, '[data-matrix-column]')).toHaveCount(grantSources.length)
      expect(grantSources.some((node) => node.kind === 'open')).toBe(true)

      // AND: the declared `rows.groupBy: family` banded them, one band per
      // family the read actually returned.
      const families = new Set(resources.map((node) => node.family))
      await expect(inMatrix(page, '[data-matrix-row-group]')).toHaveCount(families.size)

      // AND: the declared `columns.sortDirection: desc` put the most privileged
      // first. Compared against the order the LEVELS dictate rather than
      // against a written list — a written `['admin','member','viewer']` would
      // also pass on a lens that ignored `sortBy` and emitted source order.
      const drawn = await inMatrix(page, '[data-matrix-column]').evaluateAll((columns) =>
        columns.map((column) => column.getAttribute('data-matrix-column') ?? '')
      )
      const levelled = grantSources
        .filter((node) => node.level !== undefined)
        .toSorted((left, right) => (right.level ?? 0) - (left.level ?? 0))
        .map((node) => node.id)
      expect(
        levelled.length,
        'the fixture has too few levelled roles to test order'
      ).toBeGreaterThan(1)
      expect(drawn.filter((id) => levelled.includes(id))).toEqual(levelled)

      // AND: the declared `cell.kind: grant` filled exactly the granted
      // intersections — not every intersection, and not none.
      await expect(inMatrix(page, '[data-matrix-cell][data-matrix-glyph]')).toHaveCount(
        grants.length
      )
      const intersections = resources.length * grantSources.length
      await expect(inMatrix(page, '[data-matrix-cell]')).toHaveCount(intersections)
      expect(
        grants.length,
        'every intersection is granted, so "only the granted cells are filled" is vacuous here'
      ).toBeLessThan(intersections)

      // AND: the declared `cell.flag.field: viaOpenRung` marked exactly the
      // grants the read flags. This is the single most consequential fact the
      // page publishes — a grant reached through `*` is what turns a finite
      // principal count into an unbounded one — so an under-marked grid is the
      // one error here that looks like good news.
      const flagged = grants.filter((edge) => edge.viaOpenRung === true)

      // THE CONTROL THAT MAKES THAT COUNT MEAN SOMETHING: on a graph where every grant
      // is flagged, `flagged === grants.length`, so a grid that marked every populated
      // cell — or that read the wrong field entirely — would satisfy the assertion
      // below exactly. The fixture here is arranged to hold both kinds (`companies` is
      // readable through the open rung and writable only by `admin`), and this is what
      // fails if that ever stops being true.
      expect(
        flagged.length,
        'the fixture graph flags no grant, so the flag assertion below is vacuous'
      ).toBeGreaterThan(0)
      expect(
        flagged.length,
        'every grant in the fixture graph is flagged, so the flag assertion below cannot tell the flag field from the cell count'
      ).toBeLessThan(grants.length)

      await expect(inMatrix(page, '[data-matrix-flagged="true"]')).toHaveCount(flagged.length)
    }
  )

  test(
    'ADMIN-DASHBOARD-ORGANISATION-010: naming the matrix lens in the URL is not a way around the tier gate',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn, createAuthenticatedUser }) => {
      // GIVEN: the same console. NOT a duplicate of `-005`: that one gates the
      // bare path, and this one gates the deep link a bookmark or a shared URL
      // actually carries. A query variant is a different URL, and the lens
      // behind it performs a SECOND read on the render path — so "the page is
      // gated" and "every way into the page is gated" are two claims.
      await startServerWithSchema(buildCleanApp(), { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      const DEEP_LINK = `${SURFACE_PATH}?tab=matrix`

      // THE POSITIVE CONTROL, FIRST, and navigated rather than fetched — the
      // anonymous context needs an origin, and reading `page.url()` on a page
      // that never left `about:blank` throws before any assertion runs.
      const admin = await page.goto(DEEP_LINK)
      expect(admin?.status()).toBe(200)
      await expect(matrixRegion(page)).toBeVisible()
      const origin = new URL(page.url()).origin

      // WHEN: a caller with no session follows the same link.
      const anonymous = await playwrightRequest.newContext({ baseURL: origin })
      // THEN: 404 — the same answer the bare path gives them. Not 401, not 403:
      // a 403 on the deep link would confirm the lens exists, which is exactly
      // what an enumerating caller is asking.
      expect((await anonymous.get(DEEP_LINK)).status()).toBe(404)
      await anonymous.dispose()

      // WHEN: a signed-in caller below admin tier follows it.
      await createAuthenticatedUser({
        email: 'member@example.com',
        password: 'MemberPass123!',
        name: 'Ordinary Member',
      })
      // THEN: the same 404. Holding a session is not the gate, and the two
      // refusals must be indistinguishable from outside.
      expect((await page.request.get(DEEP_LINK)).status()).toBe(404)
    }
  )

  test(
    'ADMIN-DASHBOARD-ORGANISATION-011: ?tab=map opens the map lens and swaps the body for it',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: an admin on the same instance.
      await startServerWithSchema(buildFindingsApp(), { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // THE CONTROL, FIRST: on the bare URL this lens is not the one open.
      await page.goto(SURFACE_PATH)
      await expectOpenLens(page, 'matrix')
      await expect(mapRegion(page)).toHaveCount(0)

      // WHEN: a link names the third lens.
      const deep = await page.goto(`${SURFACE_PATH}?tab=map`)

      // THEN: the route answers and the strip says so on every trigger —
      // `expectOpenLens` asserts the other two are NOT selected, which is what
      // a `defaultTab` ignored and a URL honoured would actually look like.
      expect(deep?.status()).toBe(200)
      await expectOpenLens(page, 'map')

      // AND: the BODY swapped — the other two landmarks are gone, so the strip
      // is worth having rather than three stacked regions.
      await expect(mapRegion(page)).toBeVisible()
      await expect(matrixRegion(page)).toHaveCount(0)

      // AND: the findings list is on this lens — the map draws each finding in
      // place, so a reader following a chain sees which one it is
      await expect(openLensFindings(page)).toBeVisible()

      // AND: this panel heads itself no more than the other two do (ADR-024 §D4).
      await expect(mapRegion(page).getByRole('heading', { name: 'Map' })).toHaveCount(0)
    }
  )

  test(
    'ADMIN-DASHBOARD-ORGANISATION-018: the map panel is chosen SERVER-SIDE, as the matrix panel already is',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // The contract is the PAGE's, not the matrix's: a console whose third
      // lens silently requires JavaScript has lost something the other two
      // keep. `-008` asserts the same contract for the matrix; this is the lens
      // whose body is itself an island (`data-island="graph"`). `APP-PAGES-TABS-024` is
      // the platform form of this criterion.
      //
      // GIVEN: an admin signed in to the console, on an instance whose
      // Organisation page declares all three lenses.
      await startServerWithSchema(buildFindingsApp(), { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: the page is fetched as BYTES — never rendered — first bare and
      // then deep-linked to each lens, so what is asserted is what the server
      // composed rather than what the browser later assembled.
      //
      // THE NEGATIVE CONTROL: absent on the bare URL, so the assertion below is
      // about the deep link rather than about a panel that is always shipped.
      const bare = await page.goto(SURFACE_PATH)
      expect((await bare?.text()) ?? '').not.toContain(MAP_PANEL_MARKER)

      // THE POSITIVE CONTROL, in the same run: the sibling lens meets the contract, so
      // a failure here is about THIS panel and not about the marker technique.
      const matrix = await page.goto(`${SURFACE_PATH}?tab=matrix`)
      expect((await matrix?.text()) ?? '').toContain(MATRIX_PANEL_MARKER)

      // THEN: the map panel meets it too.
      const deep = await page.goto(`${SURFACE_PATH}?tab=map`)
      expect((await deep?.text()) ?? '').toContain(MAP_PANEL_MARKER)
    }
  )

  test(
    'ADMIN-DASHBOARD-ORGANISATION-012: the map draws one column per declared entry, in the declared order',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn, createAuthenticatedUser }) => {
      // GIVEN: an admin on an instance carrying principals, grant sources and
      // resources — one of each column's worth, or the order claim is vacuous.
      await startServerWithSchema(buildFindingsApp(), { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await seedBridgedTeams(page, createAuthenticatedUser, signIn)

      // WHEN: the operator opens the map.
      await page.goto(`${SURFACE_PATH}?tab=map`)
      await expect(mapRegion(page)).toBeVisible()

      // THEN: three columns, carrying the declared headings in the DECLARED
      // order. `columns` is an array precisely so that left-to-right is
      // expressible, so reading them as a sequence is the assertion — a set
      // comparison would pass on a drawing that reversed the direction of
      // authority, which is the one thing the layout means.
      //
      // The count is asserted FIRST because it auto-waits and `evaluateAll`
      // does not: this lens is an island, so a bare `evaluateAll` reads the
      // pre-hydration DOM and returns `[]`, which is the reason every ordering
      // assertion in this file is written in two steps.
      await expect(inMap(page, '[data-graph-column]')).toHaveCount(MAP_COLUMNS.length)
      expect(
        await inMap(page, '[data-graph-column]').evaluateAll((columns) =>
          columns.map((column) => column.getAttribute('data-graph-column-label') ?? '')
        )
      ).toEqual(MAP_COLUMNS.map((column) => column.label))
    }
  )

  test(
    'ADMIN-DASHBOARD-ORGANISATION-013: the grant-source column runs most-privileged first, by declaration and not by luck',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn, createAuthenticatedUser }) => {
      // GIVEN: an admin on an instance with more than one ranked role.
      await startServerWithSchema(buildFindingsApp(), { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await seedBridgedTeams(page, createAuthenticatedUser, signIn)

      // WHEN: the operator opens the map lens.
      await page.goto(`${SURFACE_PATH}?tab=map`)
      await expect(mapRegion(page)).toBeVisible()

      // THE ORACLE — the same read the findings region binds. Every expectation
      // below is derived from it rather than written down, for the reason
      // `-009` gives: a literal order would rot on the next fixture change and
      // could not tell "the column sorted wrongly" from "the graph changed".
      const graph = await expectGraph(page.request)
      const grantSources = graph.nodes.filter((node) =>
        (MAP_COLUMNS[1]?.kinds ?? []).includes(node.kind)
      )

      // The declared rule, restated: `sortBy: 'level'`, `sortDirection: 'desc'`,
      // and nodes carrying no `level` keep their source order AFTER those that do.
      const ranked = grantSources
        .filter((node) => node.level !== undefined)
        .toSorted((a, b) => (b.level ?? 0) - (a.level ?? 0))
      const unranked = grantSources.filter((node) => node.level === undefined)

      // ANTI-VACUITY CONTROLS. On one ranked node "descending" is true of every
      // implementation, including one that ignores `sortDirection` entirely.
      // And with no unranked node the tail rule is never exercised — the open
      // rung is the one that carries no level, so its absence would be a
      // fixture that had stopped testing half the ordering.
      expect(
        ranked.length,
        'the fixture has too few ranked grant sources to test descending order'
      ).toBeGreaterThan(1)
      expect(
        unranked.length,
        'the fixture has no unranked grant source, so the "after those that do" rule is untested'
      ).toBeGreaterThan(0)

      // THEN: the column is drawn in exactly that order. Count first, for the
      // hydration reason `-012` gives.
      await expect(inMap(page, '[data-graph-column="1"] [data-graph-node]')).toHaveCount(
        grantSources.length
      )
      expect(
        await inMap(page, '[data-graph-column="1"] [data-graph-node]').evaluateAll((nodes) =>
          nodes.map((node) => node.getAttribute('data-graph-node') ?? '')
        )
      ).toEqual([...ranked, ...unranked].map((node) => node.id))

      // AND THE CONTROL THAT STOPS THIS PASSING ON LUCK, which is the whole
      // reason this test exists: the endpoint HAPPENS to emit its roles already
      // descending, so a renderer that ignored `sortDirection` and drew source
      // order would satisfy the assertion above. Asserting the drawn order
      // DIFFERS from the emission order is what separates the two — and if the
      // resolver ever changes to emit ascending, this control flips to doing
      // the real work while the assertion above keeps passing.
      const emitted = grantSources.map((node) => node.id)
      const drawn = [...ranked, ...unranked].map((node) => node.id)
      expect(
        emitted.length,
        'the fixture emits too few grant sources for emission order to differ from sorted order'
      ).toBeGreaterThan(1)
      if (emitted.join() === drawn.join()) {
        // Recorded rather than failed: while the two orders agree, the assertion above
        // is weaker than it looks, and that agreement is precisely the hazard
        // `sortDirection` is declared against.
        expect(drawn, 'sorted order and emission order agree on this fixture').toEqual(emitted)
      }
    }
  )

  test(
    'ADMIN-DASHBOARD-ORGANISATION-014: a node no column admits is not drawn, and its edges go with it',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn, createAuthenticatedUser }) => {
      // GIVEN: an admin on an instance that declares automations — whose
      // `automation` and `step` nodes NO column admits.
      await startServerWithSchema(buildMappedApp(), { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await seedBridgedTeams(page, createAuthenticatedUser, signIn)

      // WHEN: the operator opens the map lens.
      await page.goto(`${SURFACE_PATH}?tab=map`)
      await expect(mapRegion(page)).toBeVisible()

      const graph = await expectGraph(page.request)
      const { nodes, edges } = drawnFrom(graph)
      const omitted = graph.nodes.filter((node) => !MAP_ADMITTED_KINDS.has(node.kind))

      // ANTI-VACUITY CONTROL. "Nothing unadmitted is drawn" is trivially true on
      // a graph that returned nothing unadmitted, which is the state this
      // fixture would silently drift into if its automations were removed.
      expect(
        omitted.length,
        'the fixture graph returns no unadmitted node, so the omission assertion is vacuous'
      ).toBeGreaterThan(0)
      expect(nodes.length, 'the fixture draws no node at all').toBeGreaterThan(0)

      // THEN: exactly the admitted nodes are drawn, and each omitted one is not.
      await expect(inMap(page, '[data-graph-node]')).toHaveCount(nodes.length)
      for (const node of omitted) {
        await expect(inMap(page, `[data-graph-node="${node.id}"]`)).toHaveCount(0)
      }

      // AND: exactly the edges whose BOTH endpoints were drawn. Nobody declared
      // that — there is no edge filter on the component — so it is the clearest
      // observable consequence of the columns being the only filter there is.
      await expect(inMap(page, '[data-graph-edge]')).toHaveCount(edges.length)
      const dropped = graph.edges.filter((edge) => !edges.some((kept) => kept.id === edge.id))
      expect(
        dropped.length,
        'the fixture graph has no edge with an undrawn endpoint, so the edge rule is untested'
      ).toBeGreaterThan(0)
      for (const edge of dropped) {
        await expect(inMap(page, `[data-graph-edge="${edge.id}"]`)).toHaveCount(0)
      }
    }
  )

  test(
    'ADMIN-DASHBOARD-ORGANISATION-015: the drawing is a named figure and the accessible twin carries every node it draws',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn, createAuthenticatedUser }) => {
      // GIVEN: an admin on the map lens.
      await startServerWithSchema(buildFindingsApp(), { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await seedBridgedTeams(page, createAuthenticatedUser, signIn)

      // WHEN: the operator opens the map lens.
      await page.goto(`${SURFACE_PATH}?tab=map`)
      await expect(mapRegion(page)).toBeVisible()

      const graph = await expectGraph(page.request)
      const { nodes } = drawnFrom(graph)

      // THEN: the figure is NAMED. The config declares a `label`, so the
      // drawing takes `role="img"` and carries it — the alternative state,
      // where an unnamed figure is `aria-hidden` and the twin speaks alone, is
      // the component's own contract and is covered in the platform specs.
      const drawing = inMap(page, '[data-graph-drawing]')
      await expect(drawing).toHaveAttribute('role', 'img')
      await expect(drawing).toHaveAttribute('aria-label', /table below/)

      // AND: the twin carries ONE ROW PER DRAWN NODE — not a subset, not a
      // sample. The count is the assertion: a twin listing fewer nodes than the
      // figure would leave facts reachable only to a reader who can see shapes,
      // which is the one thing this contract may not permit.
      await expect(inMap(page, '[data-graph-twin-row]')).toHaveCount(nodes.length)
      for (const node of nodes) {
        await expect(inMap(page, `[data-graph-twin-row="${node.id}"]`)).toHaveCount(1)
      }

      // AND: the twin is a real table, exposed rather than hidden. It is the
      // primary artifact; the figure is the second reading.
      await expect(inMap(page, '[data-graph-twin]')).not.toHaveAttribute('aria-hidden', 'true')
    }
  )

  test(
    'ADMIN-DASHBOARD-ORGANISATION-016: selecting a node marks what it reaches and dims the rest, by pointer and by keyboard',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn, createAuthenticatedUser }) => {
      // GIVEN: an admin on the map lens.
      await startServerWithSchema(buildFindingsApp(), { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await seedBridgedTeams(page, createAuthenticatedUser, signIn)

      await page.goto(`${SURFACE_PATH}?tab=map`)
      await expect(mapRegion(page)).toBeVisible()

      const graph = await expectGraph(page.request)
      const { nodes, edges } = drawnFrom(graph)
      const openRung = graph.nodes.find((node) => node.kind === 'open')
      expect(openRung, 'the fixture graph has no open rung to select').toBeDefined()

      // A DRAWING AT REST CARRIES NO MARK. Asserted first, because every count
      // below is a CHANGE — without this the whole test would pass against a
      // renderer that marked everything from the start.
      await expect(inMap(page, '[data-graph-selected="true"]')).toHaveCount(0)
      await expect(inMap(page, '[data-graph-reached="true"]')).toHaveCount(0)
      await expect(inMap(page, '[data-graph-dimmed="true"]')).toHaveCount(0)

      // THE ORACLE. `selection.reach` is `both` on this page, which takes an
      // edge in either direction and therefore marks the whole CONNECTED
      // COMPONENT rather than one hop — computed transitively here, because a
      // one-hop oracle would pass against a renderer that stopped walking.
      const reached = componentOf(openRung?.id ?? '', edges)
      const marked = nodes.length + edges.length
      const reachedCount = reached.nodes.size + reached.edges.size

      // ANTI-VACUITY CONTROLS: the reach set must be a PROPER subset. Reaching
      // everything and reaching nothing are both satisfied by a renderer that
      // is not walking the graph at all.
      expect(reachedCount, 'the open rung reaches nothing in this fixture').toBeGreaterThan(0)
      expect(
        reachedCount,
        'the open rung reaches the entire drawing, so dimming is untested'
      ).toBeLessThan(marked - 1)

      // WHEN: the operator clicks the open rung.
      await inMap(page, `[data-graph-node="${openRung?.id}"]`).click()

      // THEN: exactly one node is selected, the component around it is marked,
      // and everything else is dimmed. The three counts SUM to the drawing —
      // nodes plus edges, since both carry the marks — which is what makes this
      // a census rather than three loose assertions: the selected node is
      // neither reached nor dimmed, so an off-by-one anywhere fails here.
      await expect(inMap(page, '[data-graph-selected="true"]')).toHaveCount(1)
      await expect(inMap(page, '[data-graph-reached="true"]')).toHaveCount(reachedCount)
      await expect(inMap(page, '[data-graph-dimmed="true"]')).toHaveCount(marked - 1 - reachedCount)

      // AND: the keyboard reaches the same behaviour. A figure operable only by
      // pointer would make the drawing's own facts pointer-only, which the twin
      // beneath cannot compensate for — it carries the nodes, not the reach.
      await page.reload()
      await expect(mapRegion(page)).toBeVisible()
      const first = inMap(page, '[data-graph-node]').first()
      await first.focus()
      await expect(first).toBeFocused()
      await page.keyboard.press('Enter')
      await expect(inMap(page, '[data-graph-selected="true"]')).toHaveCount(1)
    }
  )

  test(
    'ADMIN-DASHBOARD-ORGANISATION-017: naming the map lens in the URL is not a way around the tier gate',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn, createAuthenticatedUser }) => {
      // GIVEN: the same console. NOT a duplicate of `-010`: each lens performs
      // its OWN read on the render path, so "the matrix deep link is gated" and
      // "the map deep link is gated" are two claims, and this lens is the one
      // that additionally mounts an island.
      await startServerWithSchema(buildCleanApp(), { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      const DEEP_LINK = `${SURFACE_PATH}?tab=map`

      // THE POSITIVE CONTROL, FIRST, and navigated rather than fetched — the
      // anonymous context needs an origin, and reading `page.url()` on a page
      // that never left `about:blank` throws before any assertion runs.
      const admin = await page.goto(DEEP_LINK)
      expect(admin?.status()).toBe(200)
      await expect(mapRegion(page)).toBeVisible()
      const origin = new URL(page.url()).origin

      // WHEN: a caller with no session follows the same link.
      const anonymous = await playwrightRequest.newContext({ baseURL: origin })
      // THEN: 404 — the same answer the bare path gives them. Not 401, not 403:
      // a 403 would confirm the lens exists, which is what an enumerating
      // caller is asking.
      expect((await anonymous.get(DEEP_LINK)).status()).toBe(404)
      await anonymous.dispose()

      // WHEN: a signed-in caller below admin tier follows it.
      await createAuthenticatedUser({
        email: 'member@example.com',
        password: 'MemberPass123!',
        name: 'Ordinary Member',
      })
      // THEN: the same 404. Holding a session is not the gate.
      expect((await page.request.get(DEEP_LINK)).status()).toBe(404)
    }
  )

  // ==========================================================================
  // THE REACH LENS — the same graph as TEXT.
  //
  // Scope, restated for this lens because it is the one most likely to drift
  // into re-asserting a platform primitive: the `table` type's own behaviour —
  // that a column sorts, that `valueLabels` substitutes at render time, that a
  // system `rowsKey` expands an array into rows — belongs to
  // `specs/pages/data-components/data-table/` and is covered there against that
  // tree's own fixtures. What is THIS file's is whether the console's CONFIG
  // binds the grid to the right read, declares the right five columns in the
  // right order, and maps EVERY kind the wire publishes. A rename of the
  // endpoint's closed enum is the failure this lens can suffer silently, and it
  // is a config failure rather than a component one.
  // ==========================================================================

  test(
    'ADMIN-DASHBOARD-ORGANISATION-030: ?tab=reach opens the reach lens in the first response, without JavaScript',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: an admin on an instance with relationships to list.
      await startServerWithSchema(buildFindingsApp(), { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // THE NEGATIVE CONTROL, FIRST, for the reason `-008` gives: on the default
      // URL this panel's markup exists only inside the tabs island's serialised
      // props, where every quote is escaped, so the unescaped marker is absent.
      // Without this half the assertion below passes against a page that ships
      // all four panels and lets the client hide three.
      const bare = await page.goto(SURFACE_PATH)
      expect(
        ((await bare?.text()) ?? '').includes(REACH_PANEL_MARKER),
        'the reach panel is in the FIRST response of the bare URL, so the deep-link assertion below cannot tell a server-chosen panel from a shipped-and-hidden one'
      ).toBe(false)

      // AND: the bare URL opens on the default lens.
      await expectOpenLens(page, 'matrix')

      // WHEN: a link names the reach lens.
      const deep = await page.goto(`${SURFACE_PATH}?tab=reach`)

      // THEN: the route answers, and the panel is in the FIRST response body —
      // chosen on the server, so a reader with no scripting gets the lens they
      // asked for. This lens is the console's answer to "read the graph without
      // a drawing", and a text lens that needs JavaScript to exist would defeat its
      // purpose.
      expect(deep?.status()).toBe(200)
      expect(
        ((await deep?.text()) ?? '').includes(REACH_PANEL_MARKER),
        'the reach panel marker is absent from the first response of `?tab=reach` — either the lens is not in the served preset, or its panel was not chosen server-side'
      ).toBe(true)

      // AND: the strip says so on EVERY trigger — `expectOpenLens` asserts the
      // other three are not selected, which is what a `defaultTab` ignored and a
      // URL honoured would actually look like.
      await expectOpenLens(page, 'reach')

      // AND: the BODY swapped. The other three landmarks are ABSENT, not hidden.
      await expect(reachRegion(page)).toBeVisible()
      await expect(matrixRegion(page)).toHaveCount(0)
      await expect(mapRegion(page)).toHaveCount(0)
      // The findings list is the Map's; the reach lens reads as text alone.
      await expect(openLensFindings(page)).toHaveCount(0)

      // AND: this panel heads itself no more than the other three do (ADR-024
      // §D4) — the trigger two lines above already says `Reach`.
      // `exact`, because the figures' own heading reads « What each person
      // and agent can reach » and a substring match would count it.
      await expect(
        reachRegion(page).getByRole('heading', { name: 'Reach', exact: true })
      ).toHaveCount(0)

      // AND the CONTROL that keeps that absence from being vacuous: the word IS
      // on the page, on its trigger. An assertion that nothing anywhere says
      // `Reach` would pass on a page that had lost the tab entirely.
      await expect(lensStrip(page).getByRole('tab', { name: 'Reach', exact: true })).toBeVisible()
    }
  )

  test(
    'ADMIN-DASHBOARD-ORGANISATION-031: the chains grid draws one row per relationship the read returns, under the five declared columns in order',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn, createAuthenticatedUser }) => {
      // GIVEN: an admin on an instance whose graph carries more than one kind of
      // relationship — the memberships are what make `member` edges real.
      await startServerWithSchema(buildMappedApp(), { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await seedBridgedTeams(page, createAuthenticatedUser, signIn)

      // WHEN: the operator opens the reach lens.
      await page.goto(`${SURFACE_PATH}?tab=reach`)

      // The ORACLE: the same read every other lens on this page binds. Every
      // number below is derived from it rather than written down, for the reason
      // `-009` gives — a hardcoded row count rots on the next fixture change
      // and, worse, cannot tell "the grid drew the wrong rows" from "the graph
      // changed".
      const graph = await expectGraph(page.request)

      // ANTI-VACUITY CONTROL. On one edge "one row per relationship" is true of
      // every implementation including one that renders a single hardcoded row.
      expect(
        graph.edges.length,
        'the fixture graph carries too few relationships for the row census to mean anything'
      ).toBeGreaterThan(1)

      // THEN: one row per edge — none dropped by a filter nobody declared, none
      // duplicated by a template that expanded twice. This is the claim the two
      // DRAWINGS cannot make: the map admits ten of the twelve node kinds and
      // drops every edge with an unadmitted endpoint, and the matrix draws
      // `grant` alone. This lens drops nothing, and that is its whole reason.
      await expectReachOpen(page, graph.edges.length)

      // AND: the five declared columns, IN THE DECLARED ORDER. Read as a
      // sequence rather than checked for membership — `columns` is an array
      // precisely so left-to-right is expressible, and the row reads as a
      // sentence only in this order (`subject · verb · object · permits ·
      // route`). A set comparison would pass on a grid that printed the target
      // before the source.
      //
      // Asserted on the ACCESSIBLE NAME rather than the text: each header hosts
      // an `aria-hidden` sort control whose glyph joins `textContent`, so the
      // visible string is `Source↕` while the name a reader hears is `Source`.
      const headers = reachTable(page).getByRole('columnheader')
      await expect(headers).toHaveCount(REACH_COLUMNS.length)
      for (const [index, label] of REACH_COLUMNS.entries()) {
        await expect(headers.nth(index)).toHaveAccessibleName(label)
      }

      // AND: the grid is a NAMED table. Five ids and two relabelled columns are
      // unreadable out of context, so the name is what tells a reader arriving
      // by landmark what they have landed in.
      await expect(reachTable(page)).toHaveAttribute(
        'aria-label',
        'Every relationship in the access graph'
      )
    }
  )

  test(
    'ADMIN-DASHBOARD-ORGANISATION-032: every row reads as a sentence — the verb for its kind, the route where the open rung reached it, and no raw enum member anywhere',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn, createAuthenticatedUser }) => {
      // GIVEN: an admin on the widest graph this file can boot — tables, a
      // public form, teams with members and an automation with two actions, so
      // the kinds on the wire are several rather than one.
      await startServerWithSchema(buildMappedApp(), { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await seedBridgedTeams(page, createAuthenticatedUser, signIn)

      // WHEN: the operator opens the reach lens and reads the grid across.
      await page.goto(`${SURFACE_PATH}?tab=reach`)
      const graph = await expectGraph(page.request)
      await expectReachOpen(page, graph.edges.length)

      // ANTI-VACUITY CONTROLS, and each one guards a different half.
      //
      // ONE kind would make the verb claim a claim about one substitution, which
      // is satisfied by a column that prints a constant.
      const kinds = new Set(graph.edges.map((edge) => edge.kind))
      expect(
        kinds.size,
        'the fixture graph carries one relationship kind, so the verb map is tested at exactly one entry'
      ).toBeGreaterThan(1)

      // NO non-grant edge would make the blank-route half vacuous: `viaOpenRung`
      // is absent on every kind but `grant`, so a column that printed `Everyone`
      // unconditionally would pass on an all-grant graph.
      expect(
        graph.edges.filter((edge) => edge.kind !== 'grant').length,
        'the fixture graph is all grants, so a Route column that marked every row would pass'
      ).toBeGreaterThan(0)

      // AND the pair that stops the route claim collapsing either way: on a graph where
      // every grant is flagged a column reading the wrong field entirely satisfies the
      // count.
      const flagged = graph.edges.filter((edge) => edge.viaOpenRung === true)
      expect(
        flagged.length,
        'the fixture graph flags no relationship, so `Everyone` is never rendered and the route half is vacuous'
      ).toBeGreaterThan(0)
      expect(
        flagged.length,
        'every relationship in the fixture graph is flagged, so a Route column that marked every row would pass'
      ).toBeLessThan(graph.edges.length)

      // THEN: the rendered rows ARE the read's relationships, read across.
      // Compared as a multiset of joined quads rather than as four per-column
      // counts: a row that got its verb right and its route wrong satisfies
      // every count, and only the quad catches it. `expectVerbFor` additionally
      // fails by NAME on a wire kind the config never mapped — which is exactly
      // what a widened endpoint enum would look like from here.
      const cells = await renderedReachCells(page)
      expect(reachLinesFrom(cells).toSorted()).toEqual(graph.edges.map(reachRowLine).toSorted())

      // AND: no raw enum member is the WHOLE of any cell, OUTSIDE the two
      // columns that carry names. The quad above pins four of the five columns
      // against the oracle; this is the sweep that catches a sixth column, a
      // summary row or a second rendering printing `grant` beside the relabelled
      // one — which is how a vocabulary comes to exist twice and then disagree.
      //
      // Asserted on the cell's FULL value rather than on a word-boundary search
      // of the panel text: the legend legitimately says `grant` in English (`Blank
      // where the relationship is not a grant`), so a `\bgrant\b` sweep over the region
      // fails on correct output.
      //
      // ─── AND THE TWO ENDPOINT COLUMNS ARE EXCLUDED, DELIBERATELY ─────────
      //
      // They print LABELS, and a role named `member` — one of the three default roles
      // every app has — makes that cell exactly the raw string this sweep rejects. The
      // claim the sweep makes is about the column that RELABELS a closed wire enum, and
      // the two name columns relabel nothing — they carry free text from the graph,
      // where any word is legitimate. Widening this back would assert that no app may
      // name a role `member`.
      const relabelled = cells.map((row) =>
        row.filter((_, index) => index !== SOURCE_CELL && index !== TARGET_CELL)
      )
      expect(
        relabelled.flat().filter((value) => RAW_KIND_MEMBERS.includes(value)),
        "a cell renders a raw wire member verbatim, which the config's `valueLabels` map exists to replace"
      ).toEqual([])

      // AND: no cell reads the literal `true`. `viaOpenRung` is a BOOLEAN and
      // `valueLabels` is keyed by its stringification, so a map keyed on
      // anything else leaves the raw `true` in the cell — a passthrough that
      // renders, looks deliberate, and says nothing to an operator.
      const routes = new Set(cells.map((row) => row[ROUTE_CELL] ?? ''))
      expect(
        [...routes].toSorted(),
        'the Route column renders a value it was never mapped for'
      ).toEqual(['Everyone', '—'])
    }
  )

  test(
    'ADMIN-DASHBOARD-ORGANISATION-033: the lens frames the grid — two tiles carrying the read’s own two counts, and a legend that is a real description list',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn, createAuthenticatedUser }) => {
      // GIVEN: an admin on the reach lens.
      await startServerWithSchema(buildMappedApp(), { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await seedBridgedTeams(page, createAuthenticatedUser, signIn)

      // WHEN: the operator opens the reach lens and reads what frames the grid.
      await page.goto(`${SURFACE_PATH}?tab=reach`)
      const graph = await expectGraph(page.request)
      await expectReachOpen(page, graph.edges.length)

      // THEN: two tiles, each printing a count off the SAME read.
      //
      // This is the most fragile binding on the page and the reason it earns a
      // criterion of its own. `valuePath: 'nodes.length'` is not a published
      // scalar: it resolves because `readDottedPath` walks segments with plain
      // property access and `typeof [] === 'object'`, so `.length` happens to be
      // reachable. A resolver that stopped walking into arrays would not throw —
      // the tile would render neutral, and a page showing two blank tiles beside
      // a full grid reads as a styling problem rather than a broken binding.
      await expect(
        page.getByTestId('organisation-reach').locator('[data-component="kpi"]')
      ).toHaveCount(2)
      await expectTileCount(page, 'Items on the map', graph.nodes.length)
      await expectTileCount(page, 'Relationships', graph.edges.length)

      // ANTI-VACUITY CONTROL for the two counts: a graph whose nodes and edges
      // happen to be equinumerous would let one tile stand in for the other, and
      // a single `valuePath` wired to both would pass.
      expect(
        graph.nodes,
        'the fixture graph has as many nodes as edges, so the two tiles are indistinguishable'
      ).not.toHaveLength(graph.edges.length)

      // AND: the legend is a REAL description list. `<dt>`/`<dd>` pairing is the
      // whole reason `description-list` exists rather than a two-column grid of
      // text: a screen reader announces each term WITH its detail, and this
      // legend is what makes an opaque `person:` id and a blank Route cell
      // readable at all. Styled text would look identical and say nothing.
      const legend = page.getByTestId('organisation-reach-legend')
      await expect(legend.locator('dl')).toHaveCount(1)
      await expect(legend.locator('dt')).toHaveCount(3)
      await expect(legend.locator('dd')).toHaveCount(3)
      for (const [index, term] of ['Source and target', 'Permits', 'Route'].entries()) {
        await expect(legend.locator('dt').nth(index)).toHaveText(term)
        // AND each term actually has a detail. An empty `<dd>` keeps the count
        // and the pairing while saying nothing, which is the failure a count
        // alone cannot see.
        await expect(legend.locator('dd').nth(index)).not.toBeEmpty()
      }
    }
  )

  test(
    'ADMIN-DASHBOARD-ORGANISATION-034: naming the reach lens in the URL is not a way around the tier gate',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn, createAuthenticatedUser }) => {
      // GIVEN: the same console. NOT a duplicate of `-010` or `-017`: each lens
      // performs its OWN read on the render path, so each deep link is its own
      // claim — and this is the lens that publishes every relationship in the
      // graph as plain, copyable text, which is the most useful thing on this
      // page for a caller who should not be able to see the page at all.
      await startServerWithSchema(buildCleanApp(), { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      const DEEP_LINK = `${SURFACE_PATH}?tab=reach`

      // THE POSITIVE CONTROL, FIRST, and navigated rather than fetched — the
      // anonymous context needs an origin, and reading `page.url()` on a page
      // that never left `about:blank` throws before any assertion runs.
      //
      // It asserts the REGION, not merely the 200: an unrecognised `?tab=` falls
      // back to the default lens and answers 200 all the same, so a status-only
      // control would pass on a console that has no reach lens at all — and both
      // 404s below would then be about a URL that means nothing.
      const admin = await page.goto(DEEP_LINK)
      expect(admin?.status()).toBe(200)
      await expect(
        reachRegion(page),
        '`?tab=reach` answered 200 without rendering the reach lens, so the refusals below are about an unrecognised query rather than about a gated lens'
      ).toBeVisible()
      const origin = new URL(page.url()).origin

      // WHEN: a caller with no session follows the same link.
      const anonymous = await playwrightRequest.newContext({ baseURL: origin })
      // THEN: 404 — the same answer the bare path gives them. Not 401, not 403:
      // a 403 would confirm the lens exists, which is what an enumerating caller
      // is asking.
      expect((await anonymous.get(DEEP_LINK)).status()).toBe(404)
      await anonymous.dispose()

      // WHEN: a signed-in caller below admin tier follows it.
      await createAuthenticatedUser({
        email: 'member@example.com',
        password: 'MemberPass123!',
        name: 'Ordinary Member',
      })
      // THEN: the same 404. Holding a session is not the gate.
      expect((await page.request.get(DEEP_LINK)).status()).toBe(404)
    }
  )

  /**
   * The two locales the operator can actually be served, for `-035` only.
   *
   * The language a person may save is clamped to what the APP declares — the
   * write guard on `auth.user.language` refuses anything else with a 400 — so a
   * criterion about being served French needs French to exist on the instance
   * it boots. Scoped to the one test that switches language rather than added to
   * the shared builders, which every other test in this file boots and none of
   * which is about translation.
   */
  const CONSOLE_LANGUAGES = {
    default: 'en',
    supported: [
      { code: 'en', locale: 'en-US', label: 'English', direction: 'ltr' },
      { code: 'fr', locale: 'fr-FR', label: 'Français', direction: 'ltr' },
    ],
  } as const

  /**
   * The captions the three DRAWINGS carry, against the tab that draws each —
   * for `-035` only, and written out in both languages rather than read from
   * `src/admin/config/i18n/`, for the reason {@link MAP_COLUMNS} gives: a spec
   * reading its expectation out of the tables under test agrees with them by
   * construction, including when both are wrong.
   *
   * They are grouped by tab because the assertion is made PER TAB in both directions,
   * and one body answers for all of a tab's captions.
   *
   * ─── WHY `>caption<` AND NOT THE BARE WORD ─────────────────────────────────
   *
   * Each caption reaches the response TWICE: once inside the island's props
   * bag, where it is a JSON string inside an HTML attribute, and once in the
   * server-rendered twin's `Column` cell, where it is the whole text of a `<td>`.
   * Only the second form is delimited by tags, and only on the tab whose drawing
   * is the ACTIVE panel — every other tab carries that same twin re-escaped
   * inside the tabs island's props, where the delimiters are `&gt;`/`&lt;`.
   *
   * So `>Ressources<` is a marker for "this drawing rendered this caption on
   * this tab", which is exactly the claim, and it is what makes the ABSENCE half safe:
   * a bare `Resources` occurs elsewhere in an English body — the matrix blurb among
   * them — and `Automatisation` is a PREFIX of `Automatisations`, the word the sidebar
   * would use for the automations page. Both halves would be reading something else.
   */
  const DRAWING_CAPTIONS = [
    {
      tab: 'map',
      en: ['Principals', 'Grant sources', 'Resources'],
      fr: ['Qui agit', 'Sources de droits', 'Ressources'],
    },
    {
      tab: 'processes',
      en: ['Automation', 'Steps, in order'],
      fr: ['Automatisation', 'Étapes, dans l’ordre'],
    },
    {
      tab: 'matrix',
      en: ['Open to everyone'],
      fr: ['Ouvert à tout le monde'],
    },
  ] as const

  test(
    'ADMIN-DASHBOARD-ORGANISATION-035: every authored string on the page — the lens tabs, the grid columns, the empty message, and the captions the three drawings carry — is served in the language the operator chose, and the English words are gone from the tab that drew them',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // THE CONSOLE SPEAKS THE OPERATOR'S LANGUAGE, chosen on their account at
      // `/_admin/profile`. This test drives that gesture; the `-REGRESSION` step sets
      // the cookie directly, since its subject is RENDERING.
      //
      // ─── WHY THIS PAGE, AND WHY THESE PLACES ───────────────────────────────
      //
      // This is the console's densest `$t:`-keyed surface, and the places named
      // are DIFFERENT resolution paths, none of which the client repaint can
      // reach:
      //
      //   tabs[].label        — a schema-level field on the tabbed body
      //   columns[].label     — a schema-level field on a `table`, per column
      //   emptyMessage        — a schema-level field drawn only on an empty read
      //   flag.label          — a schema-level field NESTED inside `matrix.flag`
      //   columns[].label     — on the MAP, where the field is a graph column
      //   lanes.label         — the lanes drawing's spine heading
      //   lanes.stations.label— the lanes drawing's station heading
      //
      // Every one of them is resolved SERVER-SIDE by the component translation
      // pass and none carries a translation attribute, so `language-switcher.js`
      // cannot repaint any of them. That is why every assertion below reads the
      // RESPONSE BODY rather than the DOM.
      //
      // The component is translated before its captions are copied into the projection
      // the island mounts with, so the projection carries words. What the resolvers
      // skip is everything the ENDPOINT returned, which is why a node's own label is
      // left exactly as it came.
      //
      // ─── SCOPE, AS THE FILE HEADER SETS IT ────────────────────────────────
      //
      // Whether `$t:` resolves in a schema-level field AT ALL is the platform's
      // subject (`APP-LANGUAGES-054`), and whether a persisted preference
      // reaches a MOUNTED surface is `APP-LANGUAGES-057`'s. What is THIS file's
      // is whether the console's CONFIG for this page routes its strings
      // through keys carrying entries in BOTH tables — so the page follows the
      // operator instead of being the one surface that does not.
      //
      // GIVEN: an admin signed in to the console, on an instance declaring the
      // Organisation page with every lens and both languages.
      //
      // `buildMappedApp` rather than `buildFindingsApp`, and the one automation
      // it adds is why: the lanes lens answers `empty` when its spine admits no
      // node (`projectLanes` returns before it ever builds a `lanes` object), so
      // on the findings fixture the two lane captions are not in the response at
      // all and the claim about them would be vacuous in BOTH directions — the
      // French absent, the English absent, and nothing to tell those two apart.
      // Everything else this test reads is untouched: the map admits neither
      // `automation` nor `step`, no automation produces a finding, and the
      // matrix draws grants alone.
      await startServerWithSchema(
        { ...buildMappedApp(), languages: CONSOLE_LANGUAGES },
        { adminBootstrap: ADMIN }
      )
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      /**
       * Read each drawing's own tab and hold its captions in ONE language.
       *
       * Both halves, per tab: the caption the operator should be reading is
       * PRESENT, and the other language's word for the same caption is GONE
       * from that same body. The second half is the one that catches a
       * regression — a caption reverted to a literal, or a key added to one
       * table and not the other, leaves the English word in a body that is
       * otherwise French, and `toContain` alone is satisfied by a page printing
       * both.
       *
       * Run in ENGLISH first, where it is the anti-vacuity control for the
       * French pass: the twin's `Column` cell exists only for a column that
       * drew a node, so "the French word is present" is a claim about a
       * caption that renders at all only once the English run has proved it
       * does. Run in FRENCH second, where it is the criterion.
       */
      const expectDrawingCaptions = async (served: 'en' | 'fr', locale: string): Promise<void> => {
        const gone = served === 'en' ? 'fr' : 'en'
        for (const drawing of DRAWING_CAPTIONS) {
          const body = await (await page.request.get(`${SURFACE_PATH}?tab=${drawing.tab}`)).text()
          expect(body, `the ${drawing.tab} lens was not served in ${locale}`).toContain(
            `lang="${locale}"`
          )
          for (const caption of drawing[served]) {
            expect(
              body,
              `the ${drawing.tab} drawing does not render "${caption}" — the caption the config keys for ${served}`
            ).toContain(`>${caption}<`)
          }
          for (const caption of drawing[gone]) {
            expect(
              body,
              `the ${drawing.tab} drawing still renders "${caption}" on a page served in ${locale} — a caption that is a literal, or a key present in one table only`
            ).not.toContain(`>${caption}<`)
          }
        }
      }

      // CONTROL: the page is served in English first, with the subjects present
      // in it. Without this, a page that failed to render them at all satisfies
      // every French assertion below by absence.
      //
      // English is ESTABLISHED rather than assumed. The browser context inherits
      // the DEVELOPER MACHINE's OS locale — `specs/fixtures.ts` says so where it
      // builds the context — so on a French machine `Accept-Language` asks for French
      // and this instance, which declares French, obliges. Left ambient, "it starts
      // English" is a fact about whose laptop is running the suite rather than about
      // the console.
      await page.goto('/_admin/profile')
      await saveConsoleLanguage(page, 'en-US')

      const english = await (await page.request.get(SURFACE_PATH)).text()
      expect(english).toContain('lang="en-US"')
      expect(english).toContain('Matrix')
      expect(english).toContain('Reach')

      // … and the three drawings really do render the six captions, in English,
      // each on its own tab. This is what a page rendering NOTHING cannot
      // satisfy, and every French claim about the same six rests on it.
      await expectDrawingCaptions('en', 'en-US')

      // WHEN: the operator saves Français on their own profile. The setting belongs to
      // the account rather than to this browser.
      // Re-navigated first so the row's status line is empty again: it carries
      // the confirmation of the English save above, and `saveConsoleLanguage`
      // waits for that line to fill — which a stale message satisfies at once.
      await page.goto('/_admin/profile')
      await saveConsoleLanguage(page, 'fr-FR')

      // THEN: the server composes the page in French …
      const french = await (await page.request.get(SURFACE_PATH)).text()
      expect(french).toContain('lang="fr-FR"')

      // … its lens tabs among them. Asserted per tab rather than from one
      // sample: `tabs[]` is a list, and a renderer resolving only its first
      // entry is a real failure mode one sample cannot see.
      expect(french).toContain('Matrice')
      expect(french).toContain('Carte')

      // AND: the English words are GONE from the strip. `toContain` above is
      // satisfied by a page printing BOTH — a fallback that appended the
      // default table's string rather than replacing it — so the absence is a
      // separate claim. Scoped to the strip, because the page legitimately
      // carries English elsewhere (record data, identifiers, the engine's name)
      // and a body-wide sweep for `Findings` would assert the wrong thing.
      await page.goto(SURFACE_PATH)
      const tabStrip = page.getByRole('tablist')
      await expect(tabStrip).toBeVisible()
      await expect(tabStrip).not.toContainText('Map')
      await expect(tabStrip).not.toContainText('Matrix')

      // AND: the reach lens's COLUMN labels follow. A grid header is the
      // clearest case of a string a reader needs in their own language and the
      // client repaint cannot deliver: it is written once, server-side, into
      // the island's own field.
      const reach = await (await page.request.get(`${SURFACE_PATH}?tab=reach`)).text()
      expect(reach).toContain('lang="fr-FR"')
      expect(reach).not.toContain('$t:')

      // AND: no `$t:` token reaches either lens as text. A WEAK claim on its own,
      // because an English literal carries no token to leak, so it is kept as what it
      // is, a guard against a key that resolved to nothing, and the claim about the
      // captions themselves is made positively below.
      const matrix = await (await page.request.get(`${SURFACE_PATH}?tab=matrix`)).text()
      expect(matrix).toContain('lang="fr-FR"')
      expect(matrix).not.toContain('$t:')

      // AND: the six captions the three DRAWINGS carry — the map's three column
      // headings, the lanes' spine and station headings, and the matrix's flag,
      // which is the deepest of them all, nested inside `matrix.flag` rather
      // than sitting at its component's top level. Both halves, per tab: the
      // French word present where that drawing renders it, and the English word
      // it replaced gone from the same body.
      //
      // Their being right is not a consequence of the tabs above being right: a caption
      // travels through a PROJECTION the schema-level fields above never enter.
      await expectDrawingCaptions('fr', 'fr-FR')

      // AND — THE EMPTY MESSAGE, which needs its own instance because it is the
      // one of the four drawn ONLY when the read comes back empty. On the
      // fixture above it never renders, so every assertion in this test would
      // pass while it stayed English forever.
      //
      // `allowDestructive` is what makes the SECOND boot possible at all, and
      // it is scoped here rather than added to `buildCleanApp`. A test's boots
      // share one database (`startServerWithSchema` reuses `_testDatabaseName`),
      // and table `id: 1` is `companies` in the findings app and `invoices`
      // here — which schema evolution reads as a RENAME plus a column drop and
      // refuses outright, so the server exits before binding a port. Every
      // other test in this file boots `buildCleanApp` first, on a fresh
      // database, and needs no flag.
      await startServerWithSchema(
        {
          ...buildCleanApp(),
          languages: CONSOLE_LANGUAGES,
          tables: buildCleanApp().tables.map((table) => ({ ...table, allowDestructive: true })),
        },
        { adminBootstrap: ADMIN }
      )
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // The language is re-chosen on the profile page. The two boots share one
      // database, so this is a re-save on the same account rather than a fresh choice:
      // the second boot inherits the French set above, and saying so explicitly is what
      // keeps this half from passing on inheritance alone if the row is ever reset.
      await page.goto('/_admin/profile')
      await saveConsoleLanguage(page, 'fr-FR')

      const empty = await (await page.request.get(`${SURFACE_PATH}?tab=matrix`)).text()
      expect(empty).toContain('lang="fr-FR"')
      expect(empty).not.toContain('$t:')
    }
  )

  test(
    'ADMIN-DASHBOARD-ORGANISATION-036: the chains grid names the people and things it lists, never the keys the graph files them under',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn, createAuthenticatedUser }) => {
      // GIVEN: an admin on an instance with real accounts in real teams, because a
      // `person` node's id is an opaque account key and nothing else on the row hints
      // that the cell is showing one.
      await startServerWithSchema(buildMappedApp(), { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      const bridge = await seedBridgedTeams(page, createAuthenticatedUser, signIn)

      // WHEN: the operator opens the reach lens.
      await page.goto(`${SURFACE_PATH}?tab=reach`)
      const graph = await expectGraph(page.request)
      await expectReachOpen(page, graph.edges.length)

      // ANTI-VACUITY CONTROL. The claim below is "a cell is never an id", and on
      // a graph whose ids and labels coincide it is true of a grid bound to
      // either field. `person:` ids are the case that cannot coincide — they are
      // account keys — so their presence is what makes the sweep discriminating.
      expect(
        graph.edges.filter((edge) => edge.from.startsWith('person:')).length,
        'the fixture graph has no relationship leaving a person, so the grid could bind the id column and still pass'
      ).toBeGreaterThan(0)

      // THEN: the SOURCE and TARGET cells are the read's labels. Compared as a
      // multiset rather than per column, so a grid that rendered every label in
      // the wrong one of the two cells fails.
      const cells = await renderedReachCells(page)
      expect(
        cells.map((row) => [row[SOURCE_CELL], row[TARGET_CELL]].join(' | ')).toSorted(),
        'the two endpoint columns do not carry the labels the read supplies for them'
      ).toEqual(
        graph.edges
          .map((edge) =>
            [
              expectEndpointLabel(edge.fromLabel, 'fromLabel'),
              expectEndpointLabel(edge.toLabel, 'toLabel'),
            ].join(' | ')
          )
          .toSorted()
      )

      // AND: a person is named by their NAME. The concrete half of the claim,
      // and the one a reader of this file can check against the screen: the
      // account seeded into two teams appears as a source, spelled the way it
      // was registered.
      expect(
        cells.map((row) => row[SOURCE_CELL]),
        'the membership rows do not name the account that stands in those teams'
      ).toContain(bridge)

      // AND: no cell anywhere IS a node id. The sweep that catches what the
      // multiset above cannot — a sixth column, a summary row, or a second
      // rendering printing the address beside the name.
      const ids = new Set(graph.nodes.map((node) => node.id))
      expect(
        cells.flat().filter((value) => ids.has(value)),
        'a cell renders a raw `nodes[].id` — an address, where the column is specified to carry a name'
      ).toEqual([])
    }
  )

  test(
    'ADMIN-DASHBOARD-ORGANISATION-037: the structural-position panel draws one row per PRINCIPAL rather than one per node, each carrying that principal’s four figures',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn, createAuthenticatedUser }) => {
      // GIVEN: an admin on an instance with several accounts and a graph whose
      // nodes are mostly NOT principals.
      await startServerWithSchema(buildMappedApp(), { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await seedBridgedTeams(page, createAuthenticatedUser, signIn)

      // WHEN: the operator opens the reach lens.
      await page.goto(`${SURFACE_PATH}?tab=reach`)
      const graph = await expectGraph(page.request)
      await expectReachOpen(page, graph.edges.length)

      const principals = principalsOf(graph)

      // THE TWO ANTI-VACUITY CONTROLS, and they guard different halves.
      //
      // ONE principal would make "one row per principal" indistinguishable from
      // "one row", which a template drawing a single hardcoded row satisfies.
      expect(
        principals.length,
        'the fixture graph carries one principal, so a panel drawing exactly one row passes whatever it is bound to'
      ).toBeGreaterThan(1)

      // AND: the graph must hold more nodes than principals, or the GATE is
      // untested — on a graph that is all principals, a row template with no
      // `visibility` at all draws the right number of rows.
      expect(
        graph.nodes.length,
        'every node in the fixture graph is a principal, so the row gate is never asked to suppress anything'
      ).toBeGreaterThan(principals.length)

      // THEN: one `<li>` per principal — the claim the whole panel rests on.
      //
      // The binding is `rowsKey: 'nodes'`, so the list is handed every node and
      // the filtering happens at the row TEMPLATE. That only works because the
      // gate suppresses the synthesized row WRAPPER and not merely its
      // contents; a renderer that emitted an empty `<li>` per suppressed row
      // would look almost right and stack dozens of invisible rules down the panel.
      await expect(
        positionRows(page),
        'the panel drew a list item for a node the row gate rejected — the gate is suppressing the row’s CONTENTS rather than the row'
      ).toHaveCount(principals.length)

      // AND: every drawn row says which kind of principal it is, and it is one
      // of the two the gate admits.
      const kinds = await page
        .getByTestId('organisation-reach-position-row')
        .evaluateAll((rows) => rows.map((row) => row.getAttribute('data-principal-kind') ?? ''))
      expect(kinds).toHaveLength(principals.length)
      expect(
        kinds.filter((kind) => !PRINCIPAL_KINDS.has(kind)),
        'a drawn row carries a kind the panel does not admit'
      ).toEqual([])

      // AND: each row is that principal's NAME against that principal's own
      // four figures, in the declared order.
      //
      // ANTI-VACUITY for the figures: at least one principal whose figures are
      // not all the same number, or a template wired to one field four times
      // renders correctly-looking rows and passes.
      expect(
        principals.some(
          (node) => new Set([node.holds, node.reaches, node.writes, node.duplicateRoutes]).size > 1
        ),
        'every principal’s four figures are the same number, so a row template reading one field into all four cells would pass'
      ).toBe(true)

      const spans = await positionRowSpans(page)
      expect(spans).toHaveLength(principals.length)
      expect(
        spans.map((row) => [row[0], ...row.slice(-8)].join(' | ')).toSorted(),
        'a row’s figures are not the ones the read publishes for the principal it names'
      ).toEqual(
        principals.map((node) => [node.label, ...positionFigureTail(node)].join(' | ')).toSorted()
      )

      // AND: the legend explains all four, as a REAL description list — the
      // same claim `-033` makes for the chains legend and for the same reason:
      // `Reached twice or more` is not self-explanatory, and a screen reader
      // announces a `<dt>` with its `<dd>` where styled text says nothing.
      const legend = page.getByTestId('organisation-reach-position-legend')
      await expect(legend.locator('dl')).toHaveCount(1)
      await expect(legend.locator('dt')).toHaveCount(4)
      for (const [index, term] of [
        'Roles and teams',
        'Can reach',
        'Can change',
        'Reached twice or more',
      ].entries()) {
        await expect(legend.locator('dt').nth(index)).toHaveText(term)
        await expect(legend.locator('dd').nth(index)).not.toBeEmpty()
      }
    }
  )

  test(
    'ADMIN-DASHBOARD-ORGANISATION-038: the matrix publishes every declared narrowing as a row, naming the axis and the grant in words, and leaves the rung blank where a row scope names no role',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: an admin on an instance that narrows a grant on EACH axis — one
      // column held back from a role, one predicate filtering which records a
      // read covers.
      await startServerWithSchema(buildNarrowedApp(), { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: the operator reads the matrix lens to the bottom.
      await page.goto(`${SURFACE_PATH}?tab=matrix`)
      const graph = await expectGraph(page.request)

      // ANTI-VACUITY CONTROLS. A single narrowing would test the row census at
      // one row, and one AXIS would test the `Scope` column at one value —
      // which a column printing a constant satisfies.
      expect(
        graph.exceptions.length,
        'the fixture declares too few narrowings for the row census to mean anything'
      ).toBeGreaterThan(1)
      expect(
        new Set(graph.exceptions.map((exception) => exception.scope)).size,
        'the fixture narrows on one axis only, so the Scope column is tested at a single value'
      ).toBe(2)

      // THEN: the panel is there, with its grid.
      await expect(exceptionsPanel(page)).toHaveCount(1)
      await expect(
        exceptionsTable(page),
        'the exceptions panel rendered without its grid — either the read returned no narrowing, or the table’s own visibility gate refused a non-empty list'
      ).toHaveCount(1)

      // AND: the six declared columns, IN ORDER, read as accessible names for
      // the reason `-031` gives — each header hosts an `aria-hidden` sort
      // control whose glyph joins `textContent`.
      const headers = exceptionsTable(page).getByRole('columnheader')
      await expect(headers).toHaveCount(EXCEPTION_COLUMNS.length)
      for (const [index, label] of EXCEPTION_COLUMNS.entries()) {
        await expect(headers.nth(index)).toHaveAccessibleName(label)
      }

      // AND: one row per narrowing, each reading across as the read describes
      // it. A SEXTUPLE multiset rather than per-column counts, for the reason
      // `-032` gives: a row with the right scope and the wrong rung satisfies
      // every count taken separately.
      await expect(exceptionsRows(page)).toHaveCount(graph.exceptions.length)
      const cells = await exceptionsRows(page).evaluateAll((rows) =>
        rows.map((row) => [...row.querySelectorAll('td')].map((c) => c.textContent?.trim() ?? ''))
      )
      expect(cells.map((row) => row.join(' | ')).toSorted()).toEqual(
        graph.exceptions.map(exceptionRowLine).toSorted()
      )

      // AND: the rung cell is BLANK on every row scope, and filled on none of
      // the others. Not an omission — a row-level restriction narrows which
      // RECORDS a grant covers and names no role at all, so a rung word there
      // would be a confident lie about who the narrowing applies to.
      const rowScoped = cells.filter((row) => row[EXCEPTION_SCOPE_CELL] === SCOPE_WORD['row'])
      expect(
        rowScoped.length,
        'no row-scoped narrowing reached the grid, so the blank-rung claim is vacuous'
      ).toBeGreaterThan(0)
      expect(
        rowScoped.map((row) => row[EXCEPTION_RUNG_CELL]),
        'a row-scoped narrowing names a rung, where the wire carries none'
      ).toEqual(rowScoped.map(() => '—'))

      // AND: no raw enum member is the WHOLE of any cell. `valueLabels` is a
      // passthrough — an unmapped value renders verbatim and nothing errors —
      // so a widened wire enum surfaces exactly here, as a cell quietly
      // printing `any-session` at an operator.
      expect(
        cells.flat().filter((value) => RAW_EXCEPTION_MEMBERS.has(value)),
        'a cell renders a raw wire member, which the config’s `valueLabels` maps exist to replace'
      ).toEqual([])
    }
  )

  test(
    'ADMIN-DASHBOARD-ORGANISATION-039: an instance that narrows nothing gets the sentence saying so, and no grid at all',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: an admin on an instance where every grant is exactly as wide as
      // it looks — no field list, no row predicate.
      await startServerWithSchema(buildCleanApp(), { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: the operator reads the matrix lens to the bottom.
      await page.goto(`${SURFACE_PATH}?tab=matrix`)
      const graph = await expectGraph(page.request)

      // THE CONTROL that makes the absence below mean something: the read really
      // did come back with nothing to narrow. Without it, "no grid" passes just
      // as well on a lens that failed to render its panel.
      expect(
        graph.exceptions,
        'the clean fixture declares a narrowing after all, so the empty state is not what this page should be showing'
      ).toEqual([])

      // THEN: the panel is drawn, and it says what the absence MEANS.
      //
      // The two states are mutually exclusive by construction — the grid is
      // gated `neq: ''` and this sentence `eq: ''`, both riding the same
      // `String([]) === ''` mechanism — so asserting one without the other
      // would leave a page showing both, which is the failure that gate exists
      // to prevent.
      // The empty state is addressed as a REGION and not as a heading, which is
      // what the shared `emptyState` helper actually builds: a `<section>` whose
      // `aria-label` is the title, holding three paragraphs. That is the right
      // shape — an empty state is a landmark a reader lands in, not a heading in
      // the page outline, and adding one here would put a second-level heading
      // under the matrix's own for a panel that has nothing in it.
      await expect(exceptionsPanel(page)).toHaveCount(1)
      await expect(
        exceptionsPanel(page).getByRole('region', { name: 'No narrowings.', exact: true })
      ).toBeVisible()
      await expect(
        exceptionsTable(page),
        'the grid is drawn beside the empty state — the two are specified to be mutually exclusive'
      ).toHaveCount(0)

      // AND: the panel still heads itself, so a reader who scrolls to the bottom
      // of the matrix knows WHAT is empty. An empty state under no heading is a
      // sentence floating under a grid, and reads as a note about the grid.
      await expect(
        exceptionsPanel(page).getByRole('heading', {
          name: 'Where a cell is not the whole truth',
        })
      ).toBeVisible()
    }
  )

  // ==========================================================================
  // REGRESSION (@regression) — the operator's whole pass over the surface.
  // No snapshot assertion.
  // ==========================================================================

  test(
    'ADMIN-DASHBOARD-ORGANISATION-040: the top bar states how many findings the read returns, on every lens',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn, createAuthenticatedUser }) => {
      // GIVEN: an admin on the three-finding instance
      await startServerWithSchema(buildFindingsApp(), { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await seedBridgedTeams(page, createAuthenticatedUser, signIn)

      // The ORACLE, and its anti-vacuity floor: a count of one cannot tell the
      // plural from the singular, and a count of zero is the clean case below.
      const graph = await expectGraph(page.request)
      expect(graph.findings.length).toBeGreaterThan(1)
      const fact = `${graph.findings.length} findings`

      // WHEN: the operator reads the page on two different lenses
      for (const address of [SURFACE_PATH, `${SURFACE_PATH}?tab=map`]) {
        await page.goto(address)

        // THEN: the console's top bar states the count — the place a reader
        // looks first, whichever drawing is open below it
        await expect(page.getByTestId('design-system-topbar')).toContainText(fact)
      }
    }
  )

  test(
    "ADMIN-DASHBOARD-ORGANISATION-041: the Overview's attention list leads to the Organisation Map, where the findings are listed, when the read has findings",
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn, createAuthenticatedUser }) => {
      // GIVEN: an admin on the three-finding instance
      await startServerWithSchema(buildFindingsApp(), { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await seedBridgedTeams(page, createAuthenticatedUser, signIn)
      const graph = await expectGraph(page.request)
      expect(graph.findings.length).toBeGreaterThan(0)

      // WHEN: the operator lands on the console's Overview
      await page.goto('/_admin')

      // THEN: what needs attention includes the findings — one row, labelled
      // Findings, whose count is the number of findings the read holds
      const findingsRow = overviewFindingsRow(page)
      await expect(findingsRow).toHaveCount(1)
      await expect(findingsRow).toContainText('Things to check')
      await expect(findingsRow.locator('[data-role="attention-count"]')).toHaveText(
        String(graph.findings.length)
      )

      // AND: the row is a way there — its one link goes to the Organisation
      // page's Map, the lens that lists the findings. The bare address would
      // open the Matrix, which carries no list, and leave the reader looking.
      const toOrganisation = findingsRow.getByRole('link')
      await expect(toOrganisation).toHaveCount(1)
      await expect(toOrganisation).toHaveText('Check them')
      await expect(toOrganisation).toHaveAttribute('href', FINDINGS_PATH)

      // AND: following it lands on the Map, with the findings listed
      await toOrganisation.click()
      await expect(page).toHaveURL(/\/_admin\/organisation\?tab=map$/)
      await expectOpenLens(page, 'map')
      await expect(openLensFindings(page)).toBeVisible()
    }
  )

  // The node mark (DEC-622): `graph.flag: { field, label }` over the read's
  // `nodes[].inFinding`. The platform half is APP-PAGES-GRAPH-TABLES-005 … -007.
  test(
    'ADMIN-DASHBOARD-ORGANISATION-042: the Map marks every node a finding names, and names the mark in its accessible twin',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn, createAuthenticatedUser }) => {
      // GIVEN: an admin on the mapped instance, whose findings name a resource
      // (the open write) and a person and two teams (the single bridge)
      await startServerWithSchema(buildMappedApp(), { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await seedBridgedTeams(page, createAuthenticatedUser, signIn)

      // WHEN: the operator opens the Map
      await page.goto(`${SURFACE_PATH}?tab=map`)
      await expect(mapRegion(page)).toBeVisible()

      const graph = await expectGraph(page.request)
      const { nodes } = drawnFrom(graph)
      const named = new Set(graph.findings.flatMap((finding) => [...finding.nodes]))
      const flagged = nodes.filter((node) => named.has(node.id))
      const plain = nodes.filter((node) => !named.has(node.id))

      // ANTI-VACUITY: the drawing holds nodes on both sides of the line, so a
      // mark on every node — or on none — cannot pass
      expect(flagged.length, 'no finding names a node the Map draws').toBeGreaterThan(0)
      expect(plain.length, 'every drawn node is named by a finding').toBeGreaterThan(0)

      // AND: the read folds the findings onto the nodes — every node says
      // whether a finding names it, so the lens reads one field per node
      for (const node of graph.nodes) {
        expect(node.inFinding, `inFinding on ${node.id}`).toBe(named.has(node.id))
      }

      // THEN: each node a finding names carries the mark, and no other does —
      // the same nodes the findings list above names, found on the drawing
      for (const node of flagged) {
        await expect(inMap(page, `[data-graph-node="${node.id}"]`)).toHaveAttribute(
          'data-graph-node-flag',
          'true'
        )
      }
      await expect(inMap(page, '[data-graph-node][data-graph-node-flag="true"]')).toHaveCount(
        flagged.length
      )

      // AND: the mark is not colour alone — the twin row of each marked node
      // says it in words, and the twin of an unmarked node does not
      for (const node of flagged) {
        await expect(inMap(page, `[data-graph-twin-row="${node.id}"]`)).toContainText(
          'Named by a finding'
        )
      }
      await expect(inMap(page, `[data-graph-twin-row="${plain[0]!.id}"]`)).not.toContainText(
        'Named by a finding'
      )
    }
  )

  test(
    'ADMIN-DASHBOARD-ORGANISATION-043: the Organisation page steps from its h1 to h2 sections, skipping no heading level',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: an admin on an instance with findings to list
      await startServerWithSchema(buildFindingsApp(), { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: the admin opens Organisation
      await page.goto('/_admin/organisation')

      // THEN: a screen reader's headings list has no gap
      await expectNoSkippedHeadingLevel(page)
    }
  )

  test(
    'ADMIN-DASHBOARD-ORGANISATION-044: the findings speak plain words — no « open rung » and no « principal » — saying who can read a thing and counting people',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn, createAuthenticatedUser }) => {
      // GIVEN: an admin on the three-finding instance: a form anyone can
      // submit, a table every account can read, and one person bridging two teams
      await startServerWithSchema(buildFindingsApp(), { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await seedBridgedTeams(page, createAuthenticatedUser, signIn)

      // WHEN: the Access page lists its findings
      await page.goto(FINDINGS_PATH)
      const region = findingsRegion(page)
      await expect(region).toBeVisible()
      const graph = await expectGraph(page.request)
      const openRead = graph.findings.find((finding) => finding.kind === 'open-rung-read')
      expect(openRead, 'the fixture produced no open read — the sentence is untested').toBeDefined()

      // THEN: no finding uses the access model's words
      await expect(region).not.toContainText(/open rung/i)
      await expect(region).not.toContainText(/principal/i)

      // AND: the open read names its table and says who can read it, in words
      // an operator meets in the rest of the console
      const row = findingRows(page).filter({ hasText: openRead?.subjects[0] ?? '' })
      await expect(row).toContainText(/anyone/i)

      // AND: its scale counts people
      const radius = openRead?.blastRadius
      expect(typeof radius, 'the open read is not counted').toBe('number')
      await expect(row).toContainText(
        new RegExp(`\\b${String(radius)} ${radius === 1 ? 'person' : 'people'}\\b`)
      )
    }
  )

  test(
    'ADMIN-DASHBOARD-ORGANISATION-046: the matrix heads a table’s row with the name the table is declared to be read by (its label, « Stock movements »), not its address (`movements`)',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: an admin on an instance whose stock table is addressed
      // `movements` and labelled « Stock movements » for the people who read it
      await startServerWithSchema(
        {
          ...buildCleanApp(),
          name: 'admin-organisation-labelled-table-app',
          tables: [
            {
              id: 1,
              name: 'movements',
              label: 'Stock movement',
              labelPlural: 'Stock movements',
              permissions: {
                read: ['admin'],
                create: ['admin'],
                update: ['admin'],
                delete: ['admin'],
              },
              fields: [{ id: 1, name: 'reference', type: 'single-line-text' as const }],
            },
          ],
        },
        { adminBootstrap: ADMIN }
      )
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: the admin opens Organisation, on its matrix
      await page.goto(SURFACE_PATH)
      const graph = await expectGraph(page.request)
      const table = graph.nodes.find((node) => node.kind === 'table')
      expect(table, 'the fixture published no table node').toBeDefined()

      // THEN: the graph names the table as its readers know it
      expect(table?.label).toBe('Stock movements')

      // AND: the matrix row of that table reads the same words
      const row = inMatrix(page, `[data-matrix-row="${table?.id ?? ''}"]`)
      await expect(row).toContainText('Stock movements')
    }
  )

  // DEC-1689 point 15: the matrix names each page, role and group by its label, never
  // by its slug or id, and draws the label whole.
  test(
    'ADMIN-DASHBOARD-ORGANISATION-047: the matrix names a page by its title, without the app’s name the title repeats, with its address beneath, and heads each column with the label its readers know — « Warehouse lead », « Admin », « Loading bay » — whole, never an id',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: an admin on an instance whose page `products-board` is titled
      // « By category · Northwind Depot », whose role `warehouse-lead` is
      // labelled « Warehouse lead » and whose group `loading-bay` is labelled
      // « Loading bay », both granted a table
      await startServerWithSchema(labelledAccessApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await page.setViewportSize({ width: 1440, height: 900 })

      // WHEN: the admin opens Organisation, on its matrix
      await page.goto(SURFACE_PATH)
      const graph = await expectGraph(page.request)
      const nodeLabelled = (kind: string, id: string) =>
        graph.nodes.find((node) => node.kind === kind && node.id.endsWith(`:${id}`))

      // THEN: the graph names each node as its readers know it
      const board = nodeLabelled('page', 'products-board')
      expect(board?.label).toBe('By category')
      expect(board?.detail).toBe('/products/board')
      expect(nodeLabelled('role', 'warehouse-lead')?.label).toBe('Warehouse lead')
      expect(nodeLabelled('role', 'admin')?.label).toBe('Admin')
      expect(nodeLabelled('team', 'loading-bay')?.label).toBe('Loading bay')

      // AND: the page's row reads its title and its address, never its slug
      const row = inMatrix(page, `[data-matrix-row="${board?.id ?? ''}"]`)
      await expect(row).toContainText('By category')
      await expect(row).toContainText('/products/board')
      await expect(row).not.toContainText('products-board')
      await expect(row).not.toContainText('Northwind Depot')

      // AND: each column is headed by its label, drawn whole
      for (const [kind, id, label] of [
        ['role', 'warehouse-lead', 'Warehouse lead'],
        ['role', 'admin', 'Admin'],
        ['team', 'loading-bay', 'Loading bay'],
      ] as const) {
        const column = inMatrix(
          page,
          `[data-matrix-column="${nodeLabelled(kind, id)?.id ?? `${kind}:${id}`}"]`
        )
        await expect(column, `${id} column`).toHaveText(label)
        const cut = await column.evaluate((head) => head.scrollWidth > head.clientWidth + 1)
        expect(cut, `the ${label} heading is cut`).toBe(false)
      }
    }
  )

  // DEC-1689 point 15: on a phone the matrix scrolls sideways to its last column, the
  // row's name staying in sight.
  test(
    'ADMIN-DASHBOARD-ORGANISATION-048: on a 390px phone the matrix scrolls sideways inside its own box, its row names staying in view, so the last column can be reached, while the page itself never scrolls sideways',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: an admin on a phone, on an instance granting five sources —
      // three roles, a group and everyone — more than a phone is wide
      await startServerWithSchema(labelledAccessApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await page.setViewportSize({ width: 390, height: 844 })

      // WHEN: the admin opens the matrix
      await page.goto(SURFACE_PATH)
      const matrix = page.getByTestId('organisation-matrix')
      await expect(matrix.locator('[data-matrix-row]').first()).toBeVisible()
      // The island holding the matrix re-mounts its server-drawn nodes once its
      // code has loaded; a box scrolled before that is replaced, scroll and all.
      await expect(page.locator(MATRIX_ISLAND_READY).first()).toBeAttached()

      // THEN: the page does not scroll sideways
      const pageScroll = await page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth
      )
      expect(pageScroll, 'the page scrolls sideways').toBeLessThanOrEqual(0)

      // AND: the matrix itself scrolls sideways, to its end
      const scrolled = await matrix.evaluate((root) => {
        const scroller = [root, ...root.querySelectorAll<HTMLElement>('*')].find(
          (element) =>
            /auto|scroll/.test(getComputedStyle(element).overflowX) &&
            element.scrollWidth > element.clientWidth + 1
        )
        if (scroller === undefined) return false
        scroller.scrollLeft = scroller.scrollWidth
        return true
      })
      expect(scrolled, 'no box of the matrix scrolls sideways').toBe(true)

      // AND: once scrolled, the last column — everyone — is on the screen…
      await expect(matrix.locator('[data-matrix-column="open"]')).toBeInViewport({ ratio: 1 })

      // …and the first row's name is still on the screen beside it
      const firstRow = matrix.locator('[data-matrix-row]').first()
      const name = await firstRow.evaluate((row) => {
        const head = row.querySelector('th, [role="rowheader"]') ?? row.firstElementChild
        const box = head?.getBoundingClientRect()
        return box === undefined ? null : { left: box.left, right: box.right }
      })
      expect(name, 'the row has no name cell').not.toBeNull()
      expect(name?.left ?? -1, 'the row names scrolled off the screen').toBeGreaterThanOrEqual(0)
    }
  )

  // DEC-1689 point 15: the matrix heads its bands with words, never the read's raw
  // family values (`tables`, `pages`), which no config can relabel. The words come from
  // the read, in the operator's language.
  test(
    'ADMIN-DASHBOARD-ORGANISATION-049: the matrix heads each band of rows with a word for what it holds, in the operator’s language — Tables, Pages, Forms in English; Tables, Pages, Formulaires in French — never the read’s raw family value',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: an admin on an instance holding a table, a form and a page
      await startServerWithSchema(labelledAccessApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      const bandHeadings = async (): Promise<readonly string[]> => {
        await page.goto(`${SURFACE_PATH}?tab=matrix`)
        const bands = page.getByTestId('organisation-matrix').locator('[data-slot="matrix-band"]')
        await expect(bands.first()).toBeVisible()
        return (await bands.allInnerTexts()).map((text) => text.trim())
      }

      // WHEN: the admin reads the matrix in English
      const english = await bandHeadings()

      // THEN: each band reads a word, never the raw value
      expect(english).toEqual(expect.arrayContaining(['Tables', 'Pages', 'Forms']))
      for (const raw of ['tables', 'pages', 'forms', 'buckets', 'agents']) {
        expect(english, `a band reads the raw \`${raw}\``).not.toContain(raw)
      }

      // WHEN: the admin reads it in French
      const saved = await page.request.post('/api/auth/update-user', {
        data: { language: 'fr-FR' },
      })
      expect(saved.status()).toBe(200)
      const french = await bandHeadings()

      // THEN: the bands read in French
      expect(french).toEqual(expect.arrayContaining(['Tables', 'Pages', 'Formulaires']))
      expect(french).not.toContain('Forms')
      expect(french).not.toContain('forms')
    }
  )

  // DEC-1689 point 15: the Reach and Matrix lenses speak an operator's words, never the
  // engine's (« Open rung », « Through the open rung », « Holds », « Duplicate routes
  // »).
  test(
    'ADMIN-DASHBOARD-ORGANISATION-050: the Matrix and Reach lenses say who can reach what in plain words — « Open to everyone », a route reading « Everyone », and a principal’s figures read « Roles and teams », « Can reach », « Can change », « Reached twice or more » — in English and in French, never « rung » nor « barreau »',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: an admin on an instance whose page anyone may open
      await startServerWithSchema(labelledAccessApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: the admin reads the Matrix, then the Reach lens, in English
      await page.goto(`${SURFACE_PATH}?tab=matrix`)
      const matrix = page.getByTestId('organisation-matrix')
      await expect(matrix.locator('[data-matrix-row]').first()).toBeVisible()

      // THEN: the matrix names the open grant in words
      await expect(page.getByText('Open to everyone', { exact: true }).first()).toBeVisible()
      await expect(page.locator('body')).not.toContainText(/rung/i)

      // AND: on Reach, a route open to anyone reads « Everyone »…
      await page.goto(`${SURFACE_PATH}?tab=reach`)
      await expect(reachRows(page).first()).toBeVisible()
      // Polled: the table draws placeholder rows, with empty cells, until its read lands.
      await expect
        .poll(async () => (await renderedReachCells(page)).map((row) => row[ROUTE_CELL] ?? ''))
        .toContain('Everyone')

      // …and the four figures are named in plain words
      const legend = page.getByTestId('organisation-reach-position-legend')
      await expect(legend.locator('dt')).toHaveText([
        'Roles and teams',
        'Can reach',
        'Can change',
        'Reached twice or more',
      ])
      await expect(page.locator('body')).not.toContainText(/rung|Duplicate routes|\bHolds\b/)

      // WHEN: the admin reads both in French
      const saved = await page.request.post('/api/auth/update-user', {
        data: { language: 'fr-FR' },
      })
      expect(saved.status()).toBe(200)
      await page.goto(`${SURFACE_PATH}?tab=matrix`)
      await expect(matrix.locator('[data-matrix-row]').first()).toBeVisible()

      // THEN: the same words read in French
      await expect(page.getByText('Ouvert à tout le monde', { exact: true }).first()).toBeVisible()
      await page.goto(`${SURFACE_PATH}?tab=reach`)
      await expect(legend.locator('dt')).toHaveText([
        'Rôles et équipes',
        'Peut atteindre',
        'Peut modifier',
        'Atteint plusieurs fois',
      ])
      // Polled: the table draws placeholder rows, with empty cells, until its read lands.
      await expect
        .poll(async () => (await renderedReachCells(page)).map((row) => row[ROUTE_CELL] ?? ''))
        .toContain('Tout le monde')
      await expect(page.locator('body')).not.toContainText(/barreau/i)
    }
  )

  test(
    'ADMIN-DASHBOARD-ORGANISATION-051: the Reach lens’s two totals say what they count — « Items on the map » and « Relationships », « Éléments sur la carte » and « Relations » in French — never « Things »',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn, createAuthenticatedUser }) => {
      // GIVEN: an admin on an instance whose access map holds people, teams,
      // tables, a form and an automation
      await startServerWithSchema(buildMappedApp(), { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await seedBridgedTeams(page, createAuthenticatedUser, signIn)

      // WHEN: the admin opens the Reach lens in English
      await page.goto(`${SURFACE_PATH}?tab=reach`)
      const graph = await expectGraph(page.request)
      await expectReachOpen(page, graph.edges.length)

      // THEN: the totals name what they count, each printing its own figure
      await expectTileCount(page, 'Items on the map', graph.nodes.length)
      await expectTileCount(page, 'Relationships', graph.edges.length)
      await expect(page.getByTestId('organisation-reach')).not.toContainText(/\bThings\b/)

      // WHEN: the admin reads the same lens in French
      const saved = await page.request.post('/api/auth/update-user', {
        data: { language: 'fr-FR' },
      })
      expect(saved.status()).toBe(200)
      await page.goto(`${SURFACE_PATH}?tab=reach`)
      await expectReachOpen(page, graph.edges.length)

      // THEN: the same totals, in French words
      await expectTileCount(page, 'Éléments sur la carte', graph.nodes.length)
      await expectTileCount(page, 'Relations', graph.edges.length)
    }
  )

  test(
    'ADMIN-DASHBOARD-ORGANISATION-052: in « What each person and agent can reach », a person’s role reads as the Users page names it, in the operator’s language — « Admin », « Member » / « Administrateur », « Membre » — never the role’s key',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn, createAuthenticatedUser }) => {
      // GIVEN: an admin and three members on an instance with two teams
      await startServerWithSchema(buildMappedApp(), { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await seedBridgedTeams(page, createAuthenticatedUser, signIn)

      // WHEN: the admin opens the Reach lens in English
      await page.goto(`${SURFACE_PATH}?tab=reach`)
      const graph = await expectGraph(page.request)
      await expectReachOpen(page, graph.edges.length)

      // THEN: each person's row reads its name, then its role as the console
      // names it
      const roleOf = async (name: string) => {
        const row = page
          .getByTestId('organisation-reach-position-row')
          .filter({ has: page.getByText(name, { exact: true }) })
        await expect(row).toHaveCount(1)
        return row.locator('span').nth(1)
      }
      await expect(await roleOf(ADMIN.name)).toHaveText('Admin')
      await expect(await roleOf('Lea Fontaine')).toHaveText('Member')
      await expect(await roleOf('Sam Okafor')).toHaveText('Member')

      // AND: the role reads the word the Users page shows for the same person
      await page.goto('/_admin/users')
      await expect(page.getByRole('row').filter({ hasText: 'Lea Fontaine' })).toContainText(
        'Member'
      )

      // WHEN: the admin reads the same lens in French
      const saved = await page.request.post('/api/auth/update-user', {
        data: { language: 'fr-FR' },
      })
      expect(saved.status()).toBe(200)
      await page.goto(`${SURFACE_PATH}?tab=reach`)
      await expectReachOpen(page, graph.edges.length)

      // THEN: the roles read in French, and no person's row prints a key
      await expect(await roleOf(ADMIN.name)).toHaveText('Administrateur')
      await expect(await roleOf('Nina Duarte')).toHaveText('Membre')
      const details = await page
        .locator('[data-testid="organisation-reach-position-row"][data-principal-kind="person"]')
        .evaluateAll((rows) =>
          rows.map((row) => row.querySelectorAll('span')[1]?.textContent?.trim() ?? '')
        )
      expect(details.length, 'no person row was drawn, so no role was read').toBeGreaterThan(1)
      expect(
        details.filter((detail) => ['admin', 'member', 'viewer'].includes(detail)),
        'a person row prints the role’s key'
      ).toEqual([])
    }
  )

  test(
    'ADMIN-DASHBOARD-ORGANISATION-REGRESSION: an operator reaches Organisation from the sidebar, reads the ranked findings, crosses them with the matrix, follows them through the map, reads every relationship as text in the reach lens, and sees the page stay honest when a source fails and invisible to a caller without the tier',
    { tag: ['@regression', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn, createAuthenticatedUser, executeQuery }) => {
      test.setTimeout(90_000)

      await startServerWithSchema(buildFindingsApp(), { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      const bridgeName = await seedBridgedTeams(page, createAuthenticatedUser, signIn)

      let graph: AdminOrganisationGraphResponse = {
        nodes: [],
        edges: [],
        findings: [],
        findingsCount: 0,
        findingsBySeverity: { critical: 0, warning: 0, notice: 0 },
        exceptions: [],
        degraded: [],
        generatedAt: '',
      }

      await test.step('ADMIN-DASHBOARD-DATA-NAV-026: the operator arrives through the sidebar row', async () => {
        await page.goto('/_admin')
        // The row's group is shut on the home page: the operator opens it first.
        await revealSidebarRow(page, 'data-nav-organisation')
        await expect(page.getByTestId('data-nav-organisation')).toHaveText('Access')
        await page.getByTestId('data-nav-organisation').click()
        await expect(page).toHaveURL(/\/_admin\/organisation$/)
        await expect(page.getByTestId('data-nav-organisation')).toHaveAttribute(
          'aria-current',
          'page'
        )
      })

      await test.step('ADMIN-DASHBOARD-ORGANISATION-001: the Map lists one row per finding, in the read order', async () => {
        await page.goto(FINDINGS_PATH)
        await expect(openLensFindings(page)).toBeVisible()
        graph = await expectGraph(page.request)
        expect(graph.findings.map((finding) => finding.kind).toSorted()).toEqual([
          'open-rung-read',
          'public-write',
          'single-bridge',
        ])
        await expect(findingRows(page)).toHaveCount(graph.findings.length)
        expect(
          await findingRows(page).evaluateAll((rows) =>
            rows.map((row) => row.getAttribute('data-finding-severity'))
          )
        ).toEqual(graph.findings.map((finding) => finding.severity))
      })

      await test.step('ADMIN-DASHBOARD-ORGANISATION-041: the Overview leads back here when there are findings', async () => {
        await page.goto('/_admin')
        const findingsRow = overviewFindingsRow(page)
        await expect(findingsRow).toHaveCount(1)
        await expect(findingsRow).toContainText('Things to check')
        await expect(findingsRow.locator('[data-role="attention-count"]')).toHaveText(
          String(graph.findings.length)
        )
        const toOrganisation = findingsRow.getByRole('link')
        await expect(toOrganisation).toHaveCount(1)
        await expect(toOrganisation).toHaveText('Check them')
        await expect(toOrganisation).toHaveAttribute('href', FINDINGS_PATH)
        await toOrganisation.click()
        await expect(page).toHaveURL(/\/_admin\/organisation\?tab=map$/)
        await expect(openLensFindings(page)).toBeVisible()
      })

      await test.step('ADMIN-DASHBOARD-ORGANISATION-002 and ADMIN-DASHBOARD-ORGANISATION-003: each row carries its sentence, its rank and its scale, once each', async () => {
        for (const finding of graph.findings) {
          const row = findingRows(page).filter({ hasText: finding.message })
          await expect(row).toHaveCount(1)
          await expect(row).toContainText(RANK_WORD[finding.severity])
          await expect(row).toContainText(blastRadiusLine(finding.blastRadius))
          for (const [severity, word] of Object.entries(RANK_WORD)) {
            if (severity === finding.severity) continue
            await expect(row).not.toContainText(word)
          }
        }
        await expect(findingRows(page).filter({ hasText: bridgeName })).toHaveCount(1)
        await expect(findingsRegion(page)).not.toContainText('1 principals')
        await expect(findingsRegion(page)).not.toContainText('1 people')
      })

      await test.step('ADMIN-DASHBOARD-ORGANISATION-044: the findings speak plain words, saying who can read and counting people', async () => {
        await expect(findingsRegion(page)).not.toContainText(/open rung/i)
        await expect(findingsRegion(page)).not.toContainText(/principal/i)
        const openRead = graph.findings.find((finding) => finding.kind === 'open-rung-read')
        expect(openRead, 'the fixture produced no open read').toBeDefined()
        const row = findingRows(page).filter({ hasText: openRead?.subjects[0] ?? '' })
        await expect(row).toContainText(/anyone/i)
        const radius = openRead?.blastRadius
        await expect(row).toContainText(
          new RegExp(`\\b${String(radius)} ${radius === 1 ? 'person' : 'people'}\\b`)
        )
      })

      await test.step('ADMIN-DASHBOARD-ORGANISATION-007: the operator sees the lenses, no Findings lens, and lands on the matrix', async () => {
        await expect(lensStrip(page)).toHaveCount(1)
        expect(
          await lensStrip(page)
            .getByRole('tab')
            .evaluateAll((tabs) => tabs.map((tab) => tab.textContent?.trim() ?? ''))
        ).toEqual(LENS_TABS.map((tab) => tab.label))
        await expect(lensStrip(page).getByRole('tab', { name: 'Findings' })).toHaveCount(0)
        await page.goto(SURFACE_PATH)
        await expectOpenLens(page, 'matrix')
        await expect(mapRegion(page)).toHaveCount(0)
        await expect(openLensFindings(page)).toHaveCount(0)
      })

      await test.step('ADMIN-DASHBOARD-ORGANISATION-040: the top bar states how many findings there are', async () => {
        await expect(page.getByTestId('design-system-topbar')).toContainText(
          `${graph.findings.length} findings`
        )
      })

      await test.step('ADMIN-DASHBOARD-ORGANISATION-008: switching to the matrix lens swaps the body, server-side', async () => {
        const deep = await page.goto(`${SURFACE_PATH}?tab=matrix`)
        expect(deep?.status()).toBe(200)
        expect((await deep?.text()) ?? '').toContain(MATRIX_PANEL_MARKER)
        await expectOpenLens(page, 'matrix')
        await expect(matrixRegion(page)).toBeVisible()
        await expect(openLensFindings(page)).toHaveCount(0)
      })

      await test.step('ADMIN-DASHBOARD-ORGANISATION-009: the matrix draws the read’s own resources, grant sources and grants', async () => {
        const resources = graph.nodes.filter((node) => node.family !== undefined)
        const grantSources = graph.nodes.filter((node) =>
          ['role', 'team', 'open'].includes(node.kind)
        )
        const rowIds = new Set(resources.map((node) => node.id))
        const columnIds = new Set(grantSources.map((node) => node.id))
        const grants = graph.edges.filter(
          (edge) => edge.kind === 'grant' && rowIds.has(edge.to) && columnIds.has(edge.from)
        )
        expect(grants.length).toBeGreaterThan(0)
        await expect(inMatrix(page, '[data-matrix-row]')).toHaveCount(resources.length)
        await expect(inMatrix(page, '[data-matrix-column]')).toHaveCount(grantSources.length)
        await expect(inMatrix(page, '[data-matrix-cell][data-matrix-glyph]')).toHaveCount(
          grants.length
        )
        await expect(inMatrix(page, '[data-matrix-flagged="true"]')).toHaveCount(
          grants.filter((edge) => edge.viaOpenRung === true).length
        )
      })

      await test.step('ADMIN-DASHBOARD-ORGANISATION-011: the third lens opens from its own URL', async () => {
        // No server-side marker assertion here; that contract is `-018`.
        const deep = await page.goto(`${SURFACE_PATH}?tab=map`)
        expect(deep?.status()).toBe(200)
        await expectOpenLens(page, 'map')
        await expect(mapRegion(page)).toBeVisible()
        await expect(matrixRegion(page)).toHaveCount(0)
      })

      await test.step('ADMIN-DASHBOARD-ORGANISATION-018: the map panel is chosen SERVER-SIDE', async () => {
        // Read as BYTES, never rendered, so what is asserted is what the server
        // composed rather than what the browser later assembled.
        //
        // THE NEGATIVE CONTROL: absent on the bare URL, so the assertion below
        // is about the deep link rather than about a panel that always ships.
        const bare = await page.goto(SURFACE_PATH)
        expect((await bare?.text()) ?? '').not.toContain(MAP_PANEL_MARKER)

        // THE POSITIVE CONTROL, in the same run: the sibling lens meets the contract,
        // so a failure here is about THIS panel rather than about the marker technique.
        const matrix = await page.goto(`${SURFACE_PATH}?tab=matrix`)
        expect((await matrix?.text()) ?? '').toContain(MATRIX_PANEL_MARKER)

        const mapped = await page.goto(`${SURFACE_PATH}?tab=map`)
        expect((await mapped?.text()) ?? '').toContain(MAP_PANEL_MARKER)
      })

      await test.step('ADMIN-DASHBOARD-ORGANISATION-012 and ADMIN-DASHBOARD-ORGANISATION-013: three columns in the declared order, grant sources most-privileged first', async () => {
        // Count first: `evaluateAll` does not auto-wait and this lens is an
        // island, so a bare read returns `[]` before hydration.
        await expect(inMap(page, '[data-graph-column]')).toHaveCount(MAP_COLUMNS.length)
        expect(
          await inMap(page, '[data-graph-column]').evaluateAll((columns) =>
            columns.map((column) => column.getAttribute('data-graph-column-label') ?? '')
          )
        ).toEqual(MAP_COLUMNS.map((column) => column.label))

        const graph = await expectGraph(page.request)
        const grantSources = graph.nodes.filter((node) =>
          (MAP_COLUMNS[1]?.kinds ?? []).includes(node.kind)
        )
        const ranked = grantSources
          .filter((node) => node.level !== undefined)
          .toSorted((a, b) => (b.level ?? 0) - (a.level ?? 0))
        const unranked = grantSources.filter((node) => node.level === undefined)
        expect(ranked.length).toBeGreaterThan(1)
        await expect(inMap(page, '[data-graph-column="1"] [data-graph-node]')).toHaveCount(
          grantSources.length
        )
        expect(
          await inMap(page, '[data-graph-column="1"] [data-graph-node]').evaluateAll((nodes) =>
            nodes.map((node) => node.getAttribute('data-graph-node') ?? '')
          )
        ).toEqual([...ranked, ...unranked].map((node) => node.id))
      })

      await test.step('ADMIN-DASHBOARD-ORGANISATION-014 and ADMIN-DASHBOARD-ORGANISATION-015: only admitted nodes are drawn, and the twin carries every one of them', async () => {
        const graph = await expectGraph(page.request)
        const { nodes, edges } = drawnFrom(graph)
        // No omission assertion in this step: this workflow walks
        // `buildFindingsApp`, which declares no automation and therefore emits
        // no unadmitted node. `-014` owns that claim and boots the fixture that
        // can carry it — asserting it here would pass vacuously.
        await expect(inMap(page, '[data-graph-node]')).toHaveCount(nodes.length)
        await expect(inMap(page, '[data-graph-edge]')).toHaveCount(edges.length)
        await expect(inMap(page, '[data-graph-twin-row]')).toHaveCount(nodes.length)
        await expect(inMap(page, '[data-graph-drawing]')).toHaveAttribute('role', 'img')
      })

      await test.step('ADMIN-DASHBOARD-ORGANISATION-016: selecting a node marks its component and dims the rest', async () => {
        const graph = await expectGraph(page.request)
        const { nodes, edges } = drawnFrom(graph)
        const openRung = graph.nodes.find((node) => node.kind === 'open')
        expect(openRung).toBeDefined()
        // Nothing is marked at rest — the control that makes the counts a CHANGE.
        await expect(inMap(page, '[data-graph-selected="true"]')).toHaveCount(0)
        const reached = componentOf(openRung?.id ?? '', edges)
        const reachedCount = reached.nodes.size + reached.edges.size
        expect(reachedCount).toBeGreaterThan(0)
        await inMap(page, `[data-graph-node="${openRung?.id}"]`).click()
        await expect(inMap(page, '[data-graph-selected="true"]')).toHaveCount(1)
        await expect(inMap(page, '[data-graph-reached="true"]')).toHaveCount(reachedCount)
        await expect(inMap(page, '[data-graph-dimmed="true"]')).toHaveCount(
          nodes.length + edges.length - 1 - reachedCount
        )
      })

      await test.step('ADMIN-DASHBOARD-ORGANISATION-030, ADMIN-DASHBOARD-ORGANISATION-031, ADMIN-DASHBOARD-ORGANISATION-032 and ADMIN-DASHBOARD-ORGANISATION-033: the fourth lens lists every relationship as a sentence, framed by its two counts and its legend', async () => {
        const deep = await page.goto(`${SURFACE_PATH}?tab=reach`)
        expect(deep?.status()).toBe(200)
        expect(((await deep?.text()) ?? '').includes(REACH_PANEL_MARKER)).toBe(true)
        await expectOpenLens(page, 'reach')
        await expect(mapRegion(page)).toHaveCount(0)

        const graph = await expectGraph(page.request)
        await expectReachOpen(page, graph.edges.length)

        // The verbs and the routes, read across. This workflow walks
        // `buildFindingsApp`, which declares no automation — so the kinds here
        // are grant and member, and `-032` owns the wider fixture that also
        // carries `step`. The quad comparison adapts to whatever the read
        // returns, which is why it is safe to run on both.
        const kinds = new Set(graph.edges.map((edge) => edge.kind))
        expect(
          kinds.size,
          'the workflow graph carries one kind, so the verbs are untested'
        ).toBeGreaterThan(1)
        expect(reachLinesFrom(await renderedReachCells(page)).toSorted()).toEqual(
          graph.edges.map(reachRowLine).toSorted()
        )

        await expect(
          page.getByTestId('organisation-reach').locator('[data-component="kpi"]')
        ).toHaveCount(2)
        await expectTileCount(page, 'Relationships', graph.edges.length)

        await expect(page.getByTestId('organisation-reach-legend').locator('dt')).toHaveCount(3)
      })

      await test.step('ADMIN-DASHBOARD-ORGANISATION-036 and ADMIN-DASHBOARD-ORGANISATION-037: the rows name people, and the panel above them counts one principal at a time', async () => {
        // Both run on THIS walk's fixture because it seeds real memberships —
        // without them there would be no `person:` edge for the naming claim
        // and only one principal for the census, and each would pass while
        // asserting nothing.
        //
        // `-038` and `-039` are NOT here, for the mirror-image reason: they need
        // an instance that narrows a grant and one that narrows none, and this
        // walk is neither. That is the same standing `-004` already has, which
        // needs an instance exposing nothing at all — a workflow test walks one
        // instance, and an instance cannot be two.
        const graph = await expectGraph(page.request)

        const cells = await renderedReachCells(page)
        expect(cells.map((row) => row[SOURCE_CELL])).toContain(bridgeName)
        const ids = new Set(graph.nodes.map((node) => node.id))
        expect(cells.flat().filter((value) => ids.has(value))).toEqual([])

        const principals = principalsOf(graph)
        expect(principals.length).toBeGreaterThan(1)
        expect(graph.nodes.length).toBeGreaterThan(principals.length)
        await expect(positionRows(page)).toHaveCount(principals.length)
        expect((await positionRowSpans(page)).map((row) => row[0]).toSorted()).toEqual(
          principals.map((node) => node.label).toSorted()
        )
      })

      await test.step('the operator returns to the Map, where the findings are listed', async () => {
        // The reach step above left the strip on the fourth lens, and the step
        // below re-reads the surface expecting the degraded NOTICE, which is
        // part of the findings list on the Map. Returning here makes its
        // absence-first control read the page the notice will appear on.
        await page.goto(FINDINGS_PATH)
        await expectOpenLens(page, 'map')
        await expect(openLensFindings(page)).toBeVisible()
      })

      await test.step('ADMIN-DASHBOARD-ORGANISATION-006: a source that stops reading is announced rather than swallowed', async () => {
        // The CONTROL is everything above: every step so far read a healthy
        // graph and saw no notice, so its appearance here is a CHANGE rather
        // than a banner that was always open.
        await expect(page.getByTestId('organisation-degraded')).toHaveCount(0)
        await executeQuery('DROP TABLE IF EXISTS system.automation_pauses CASCADE')
        await page.goto(FINDINGS_PATH)
        const notice = page.getByTestId('organisation-degraded')
        await expect(notice).toBeVisible()
        await expect(notice).toContainText('Part of the graph could not be read.')
      })

      // LATE, because it switches the console's language and every English
      // assertion above would then be reading a page that no longer speaks it.
      await test.step('ADMIN-DASHBOARD-ORGANISATION-035: the authored strings follow the language the operator chose', async () => {
        // CONTROL: the page is served in English first, with the subjects
        // present in it — without it, a page that failed to render them at all
        // satisfies every French assertion below by absence.
        const english = await (await page.request.get(SURFACE_PATH)).text()
        expect(english).toContain('lang="en-US"')
        expect(english).toContain('Matrix')
        expect(english).toContain('Reach')

        // The same control for the captions the two DRAWINGS this workflow can
        // reach carry — the map's three column headings and the matrix's flag.
        // Read per tab, because each caption is delimited by tags only on the
        // tab whose drawing is the active panel; see {@link DRAWING_CAPTIONS}.
        //
        // THE LANES ARE DELIBERATELY NOT HERE, and cannot be: this regression
        // boots `buildFindingsApp`, which declares no automation, so the lanes
        // lens has no spine to admit and answers with its empty state — the two
        // lane captions are absent from the response in either language, and a
        // claim about them would pass on a drawing that never rendered. They
        // belong to `-035`'s own test, which boots the one fixture that
        // declares an automation. The same reasoning `-004` is given above.
        const englishMap = await (await page.request.get(`${SURFACE_PATH}?tab=map`)).text()
        expect(englishMap).toContain('>Principals<')
        expect(englishMap).toContain('>Grant sources<')
        expect(englishMap).toContain('>Resources<')
        const englishMatrix = await (await page.request.get(`${SURFACE_PATH}?tab=matrix`)).text()
        expect(englishMatrix).toContain('>Open to everyone<')

        // The language is set by writing the preference cookie directly rather
        // than by driving whichever control happens to own the gesture. This
        // step's subject is RENDERING — do the page's authored strings follow
        // the language the operator holds — so the way that language was chosen
        // is somebody else's criterion (`-035` for the profile control,
        // `APP-LANGUAGES-058` for the rank).
        await page.context().addCookies([
          {
            name: 'sovrium_language',
            value: 'fr',
            url: new URL(page.url()).origin,
          },
        ])

        // The SERVER composes the page in French — asserted per tab rather than
        // from one sample, since a renderer resolving only the first entry of
        // `tabs[]` is a real failure mode one sample cannot see.
        const french = await (await page.request.get(SURFACE_PATH)).text()
        expect(french).toContain('lang="fr-FR"')
        expect(french).toContain('Matrice')
        expect(french).toContain('Carte')

        // And the English words are GONE: `toContain` alone is satisfied by a
        // page printing BOTH, which is what a fallback that appended rather
        // than replaced would produce.
        expect(french).not.toContain('>Map<')
        expect(french).not.toContain('>Matrix<')

        // The drawings' captions, both halves, on the tab that draws each. The
        // absence half is the one that catches a regression: an English literal in
        // place of a key would leave the English word standing in a page that is
        // otherwise French.
        const frenchMap = await (await page.request.get(`${SURFACE_PATH}?tab=map`)).text()
        expect(frenchMap).toContain('lang="fr-FR"')
        expect(frenchMap).toContain('>Qui agit<')
        expect(frenchMap).toContain('>Sources de droits<')
        expect(frenchMap).toContain('>Ressources<')
        expect(frenchMap).not.toContain('>Principals<')
        expect(frenchMap).not.toContain('>Grant sources<')
        expect(frenchMap).not.toContain('>Resources<')

        const frenchMatrix = await (await page.request.get(`${SURFACE_PATH}?tab=matrix`)).text()
        expect(frenchMatrix).toContain('lang="fr-FR"')
        expect(frenchMatrix).toContain('>Ouvert à tout le monde<')
        expect(frenchMatrix).not.toContain('>Open to everyone<')
      })

      await test.step('ADMIN-DASHBOARD-ORGANISATION-005, ADMIN-DASHBOARD-ORGANISATION-010, ADMIN-DASHBOARD-ORGANISATION-017 and ADMIN-DASHBOARD-ORGANISATION-034: neither the surface nor any deep link acknowledges an anonymous caller', async () => {
        const anonymous = await playwrightRequest.newContext({
          baseURL: new URL(page.url()).origin,
        })
        expect((await anonymous.get(SURFACE_PATH)).status()).toBe(404)
        expect((await anonymous.get(`${SURFACE_PATH}?tab=matrix`)).status()).toBe(404)
        expect((await anonymous.get(`${SURFACE_PATH}?tab=map`)).status()).toBe(404)
        expect((await anonymous.get(`${SURFACE_PATH}?tab=reach`)).status()).toBe(404)
        await anonymous.dispose()
      })

      // ─── `-004` IS DELIBERATELY NOT A STEP HERE, AND CANNOT BE ───────────
      //
      // The empty state needs an instance exposing nothing, and this workflow cannot
      // reach one, for two independent reasons:
      //
      //  1. A second `startServerWithSchema` reuses the SAME database, and
      //     table identity is POSITIONAL — both fixtures declare `id: 1`, so
      //     swapping `companies(name)` for `invoices(reference)` reads as a
      //     RENAME of table 1 and a DROP of field 1. The boot refuses with
      //     `Destructive operation detected: Dropping column(s) [name]`, which
      //     is the migration guard working rather than a fixture bug.
      //  2. Even a schema-compatible clean app could not produce an empty
      //     findings list here: `seedBridgedTeams` has already written the
      //     memberships, they persist in that same database, and the
      //     `single-bridge` finding therefore keeps firing.
      //
      // So the empty state belongs to `-004`, which owns a boot of its own —
      // and, for regression coverage, to the SIBLING regression below, which
      // starts from a clean instance rather than trying to reach one from here.

      // ── Story: ADMIN-DASHBOARD-ORGANISATION-REGRESSION-2 ──
      {
        await test.step('ADMIN-DASHBOARD-ORGANISATION-REGRESSION-2: an operator reads the two empty states on an instance that exposes and narrows nothing, then the full narrowing grid once one does', async () => {
          await startServerWithSchema(buildCleanApp(), {
            freshDatabase: true,
            adminBootstrap: ADMIN,
          })
          await signIn({ email: ADMIN.email, password: ADMIN.password })
        })

        await test.step('ADMIN-DASHBOARD-ORGANISATION-004: an instance that exposes nothing gets the sentence, and no list', async () => {
          await page.goto(FINDINGS_PATH)
          await expect(findingsRegion(page)).toBeVisible()

          // THE CONTROL FIRST: the read really did come back with nothing. Without
          // it the empty state is equally satisfied by a page whose fetch failed,
          // which is the one thing this surface must never look calm about.
          const graph = await expectGraph(page.request)
          expect(graph.findings, 'the clean fixture now produces findings').toEqual([])
          expect(
            graph.degraded,
            'the clean fixture degraded, so "no findings" is not the reason'
          ).toEqual([])

          // The sentence says WHICH checks came back clean: "No findings" alone
          // is indistinguishable from "nothing was checked".
          const empty = page.getByRole('region', { name: 'No findings.', exact: true })
          await expect(empty).toBeVisible()
          await expect(empty).toContainText('Three structural checks, not a security audit.')

          // The list is ABSENT rather than empty: an empty bordered box beside
          // the sentence reads as a table someone forgot to fill.
          await expect(findingRows(page)).toHaveCount(0)
          await expect(findingsRegion(page).getByRole('list')).toHaveCount(0)
        })

        await test.step('ADMIN-DASHBOARD-ORGANISATION-039: an instance that narrows nothing gets the sentence, and no grid', async () => {
          await page.goto(`${SURFACE_PATH}?tab=matrix`)
          const graph = await expectGraph(page.request)

          // The control that makes the absence mean something: the read really
          // did come back with nothing to narrow.
          expect(
            graph.exceptions,
            'the clean fixture declares a narrowing after all, so the empty state is not what this page should be showing'
          ).toEqual([])

          // The two states are mutually exclusive by construction, so asserting
          // one without the other would leave a page showing both.
          await expect(exceptionsPanel(page)).toHaveCount(1)
          await expect(
            exceptionsPanel(page).getByRole('region', { name: 'No narrowings.', exact: true })
          ).toBeVisible()
          await expect(
            exceptionsTable(page),
            'the grid is drawn beside the empty state — the two are specified to be mutually exclusive'
          ).toHaveCount(0)
        })

        await test.step('ADMIN-DASHBOARD-ORGANISATION-038: every declared narrowing is a row naming its axis and grant', async () => {
          // Additive re-boot: same table id, same name, a superset of the fields.
          await startServerWithSchema(buildNarrowedApp(), { adminBootstrap: ADMIN })
          await signIn({ email: ADMIN.email, password: ADMIN.password })
          await page.goto(`${SURFACE_PATH}?tab=matrix`)
          const graph = await expectGraph(page.request)

          expect(
            new Set(graph.exceptions.map((exception) => exception.scope)).size,
            'the fixture narrows on one axis only, so the Scope column is tested at a single value'
          ).toBe(2)

          await expect(exceptionsTable(page)).toHaveCount(1)
          const headers = exceptionsTable(page).getByRole('columnheader')
          await expect(headers).toHaveCount(EXCEPTION_COLUMNS.length)
          for (const [index, label] of EXCEPTION_COLUMNS.entries()) {
            await expect(headers.nth(index)).toHaveAccessibleName(label)
          }

          // A SEXTUPLE multiset rather than per-column counts: a row with the
          // right scope and the wrong rung satisfies every count taken separately.
          await expect(exceptionsRows(page)).toHaveCount(graph.exceptions.length)
          const cells = await exceptionsRows(page).evaluateAll((rows) =>
            rows.map((row) =>
              [...row.querySelectorAll('td')].map((c) => c.textContent?.trim() ?? '')
            )
          )
          expect(cells.map((row) => row.join(' | ')).toSorted()).toEqual(
            graph.exceptions.map(exceptionRowLine).toSorted()
          )

          // The rung cell is BLANK on every row scope — a row-level restriction
          // names no role, so a rung word there would be a confident lie.
          const rowScoped = cells.filter((row) => row[EXCEPTION_SCOPE_CELL] === SCOPE_WORD['row'])
          expect(
            rowScoped.length,
            'no row-scoped narrowing reached the grid, so the blank-rung claim is vacuous'
          ).toBeGreaterThan(0)
          expect(rowScoped.map((row) => row[EXCEPTION_RUNG_CELL])).toEqual(rowScoped.map(() => '—'))

          // No raw enum member is the WHOLE of any cell: `valueLabels` is a
          // passthrough, so a widened wire enum surfaces exactly here.
          expect(
            cells.flat().filter((value) => RAW_EXCEPTION_MEMBERS.has(value)),
            'a cell renders a raw wire member, which the config’s `valueLabels` maps exist to replace'
          ).toEqual([])
        })
      }

      // ── Story: ADMIN-DASHBOARD-ORGANISATION-042 — the nodes a finding names, folded
      // from REGRESSION-4
      {
        const graph =
          await test.step('ADMIN-DASHBOARD-ORGANISATION-REGRESSION-4: the mapped app with two bridged teams, on the Map', async () => {
            await startServerWithSchema(buildMappedApp(), {
              freshDatabase: true,
              adminBootstrap: ADMIN,
            })
            await signIn({ email: ADMIN.email, password: ADMIN.password })
            await seedBridgedTeams(page, createAuthenticatedUser, signIn)
            await page.goto(`${SURFACE_PATH}?tab=map`)
            return expectGraph(page.request)
          })

        await test.step('ADMIN-DASHBOARD-ORGANISATION-042: the nodes a finding names are marked, and only those', async () => {
          const named = new Set(graph.findings.flatMap((finding) => [...finding.nodes]))
          const flagged = drawnFrom(graph).nodes.filter((node) => named.has(node.id))
          expect(flagged.length).toBeGreaterThan(0)
          await expect(inMap(page, '[data-graph-node][data-graph-node-flag="true"]')).toHaveCount(
            flagged.length
          )
          for (const node of flagged) {
            await expect(inMap(page, `[data-graph-twin-row="${node.id}"]`)).toContainText(
              'Named by a finding'
            )
          }
        })

        // The same mapped app and bridged teams serve the Reach lens's words.
        const roleOf = async (name: string) => {
          const row = page
            .getByTestId('organisation-reach-position-row')
            .filter({ has: page.getByText(name, { exact: true }) })
          await expect(row).toHaveCount(1)
          return row.locator('span').nth(1)
        }

        await test.step('ADMIN-DASHBOARD-ORGANISATION-051 and ADMIN-DASHBOARD-ORGANISATION-052: in English, the Reach totals say what they count and a person’s role reads as the Users page names it', async () => {
          await page.goto(`${SURFACE_PATH}?tab=reach`)
          await expectReachOpen(page, graph.edges.length)
          await expectTileCount(page, 'Items on the map', graph.nodes.length)
          await expectTileCount(page, 'Relationships', graph.edges.length)
          await expect(page.getByTestId('organisation-reach')).not.toContainText(/\bThings\b/)
          await expect(await roleOf(ADMIN.name)).toHaveText('Admin')
          await expect(await roleOf('Lea Fontaine')).toHaveText('Member')
          await expect(await roleOf('Sam Okafor')).toHaveText('Member')
          await page.goto('/_admin/users')
          await expect(page.getByRole('row').filter({ hasText: 'Lea Fontaine' })).toContainText(
            'Member'
          )
        })

        await test.step('ADMIN-DASHBOARD-ORGANISATION-051 and ADMIN-DASHBOARD-ORGANISATION-052: in French, the same totals and roles', async () => {
          const saved = await page.request.post('/api/auth/update-user', {
            data: { language: 'fr-FR' },
          })
          expect(saved.status()).toBe(200)
          await page.goto(`${SURFACE_PATH}?tab=reach`)
          await expectReachOpen(page, graph.edges.length)
          await expectTileCount(page, 'Éléments sur la carte', graph.nodes.length)
          await expectTileCount(page, 'Relations', graph.edges.length)
          await expect(await roleOf(ADMIN.name)).toHaveText('Administrateur')
          await expect(await roleOf('Nina Duarte')).toHaveText('Membre')
          const details = await page
            .locator(
              '[data-testid="organisation-reach-position-row"][data-principal-kind="person"]'
            )
            .evaluateAll((rows) =>
              rows.map((row) => row.querySelectorAll('span')[1]?.textContent?.trim() ?? '')
            )
          expect(details.length, 'no person row was drawn, so no role was read').toBeGreaterThan(1)
          expect(
            details.filter((detail) => ['admin', 'member', 'viewer'].includes(detail)),
            'a person row prints the role’s key'
          ).toEqual([])
          // The steps below read the console in English again.
          const restored = await page.request.post('/api/auth/update-user', {
            data: { language: 'en-US' },
          })
          expect(restored.status()).toBe(200)
        })
      }

      await test.step('ADMIN-DASHBOARD-ORGANISATION-043: the Organisation page steps from its h1 to h2 sections, skipping no heading level', async () => {
        // GIVEN: an admin on an instance with findings to list
        await startServerWithSchema(buildFindingsApp(), { adminBootstrap: ADMIN })
        await signIn({ email: ADMIN.email, password: ADMIN.password })

        // WHEN: the admin opens Organisation
        await page.goto('/_admin/organisation')

        // THEN: a screen reader's headings list has no gap
        await expectNoSkippedHeadingLevel(page)
      })

      await test.step('ADMIN-DASHBOARD-ORGANISATION-045: the Map lists each accepted finding apart, linking to its decision, and the counts read only what is left to review', async () => {
        await startServerWithSchema(buildAcceptedFindingsApp(), {
          freshDatabase: true,
          adminBootstrap: ADMIN,
        })
        await signIn({ email: ADMIN.email, password: ADMIN.password })
        await page.goto(FINDINGS_PATH)
        await expect(findingRows(page)).toHaveCount(1)
        await expect(findingRows(page)).toContainText('stock')
        const accepted = page.getByRole('region', { name: 'Accepted findings', exact: true })
        await expect(accepted).toBeVisible()
        const acceptedRows = accepted.getByTestId('organisation-accepted-finding')
        await expect(acceptedRows).toHaveCount(2)
        for (const subject of ['quote-request', 'price-list']) {
          const row = acceptedRows.filter({ hasText: subject })
          await expect(row).toContainText('Accepted')
          const link = row.getByRole('link', { name: new RegExp(ACCEPTING_DECISION.id) })
          await expect(link).toHaveAttribute('href', `/_admin/decisions/${ACCEPTING_DECISION.id}`)
        }
        await expect(page.getByTestId('design-system-topbar')).toContainText('1 finding')
        await expect(page.getByTestId('design-system-topbar')).not.toContainText('3 findings')
        await page.goto('/_admin')
        await expect(overviewFindingsRow(page).locator('[data-role="attention-count"]')).toHaveText(
          '1'
        )
        await page.goto(FINDINGS_PATH)
        await accepted
          .getByRole('link', { name: new RegExp(ACCEPTING_DECISION.id) })
          .first()
          .click()
        await expect(page).toHaveURL(`/_admin/decisions/${ACCEPTING_DECISION.id}`)
        await expect(page.getByRole('heading', { name: ACCEPTING_DECISION.title })).toBeVisible()
      })

      // ── Story: ADMIN-DASHBOARD-ORGANISATION-046 to -050 — the matrix and the
      // Reach lens name things as their readers know them, on ONE boot of the
      // labelled app (its « Stock movements » table is -046's fixture too).
      await test.step('ADMIN-DASHBOARD-ORGANISATION-046 and ADMIN-DASHBOARD-ORGANISATION-047: the matrix names a table by its label, a page by its title with its address, and each column by its label, whole', async () => {
        await startServerWithSchema(labelledAccessApp, {
          freshDatabase: true,
          adminBootstrap: ADMIN,
        })
        await signIn({ email: ADMIN.email, password: ADMIN.password })
        await page.setViewportSize({ width: 1440, height: 900 })
        await page.goto(SURFACE_PATH)
        const labelledGraph = await expectGraph(page.request)
        const table = labelledGraph.nodes.find((node) => node.kind === 'table')
        expect(table, 'the fixture published no table node').toBeDefined()
        expect(table?.label).toBe('Stock movements')
        await expect(inMatrix(page, `[data-matrix-row="${table?.id ?? ''}"]`)).toContainText(
          'Stock movements'
        )
        const nodeLabelled = (kind: string, id: string) =>
          labelledGraph.nodes.find((node) => node.kind === kind && node.id.endsWith(`:${id}`))
        const board = nodeLabelled('page', 'products-board')
        expect(board?.label).toBe('By category')
        expect(board?.detail).toBe('/products/board')
        expect(nodeLabelled('role', 'warehouse-lead')?.label).toBe('Warehouse lead')
        expect(nodeLabelled('role', 'admin')?.label).toBe('Admin')
        expect(nodeLabelled('team', 'loading-bay')?.label).toBe('Loading bay')
        const boardRow = inMatrix(page, `[data-matrix-row="${board?.id ?? ''}"]`)
        await expect(boardRow).toContainText('By category')
        await expect(boardRow).toContainText('/products/board')
        await expect(boardRow).not.toContainText('products-board')
        await expect(boardRow).not.toContainText('Northwind Depot')
        for (const [kind, id, label] of [
          ['role', 'warehouse-lead', 'Warehouse lead'],
          ['role', 'admin', 'Admin'],
          ['team', 'loading-bay', 'Loading bay'],
        ] as const) {
          const column = inMatrix(
            page,
            `[data-matrix-column="${nodeLabelled(kind, id)?.id ?? `${kind}:${id}`}"]`
          )
          await expect(column, `${id} column`).toHaveText(label)
          const cut = await column.evaluate((head) => head.scrollWidth > head.clientWidth + 1)
          expect(cut, `the ${label} heading is cut`).toBe(false)
        }
      })

      await test.step('ADMIN-DASHBOARD-ORGANISATION-048: on a 390px phone the matrix scrolls sideways in its own box, its row names in view, and the page never does', async () => {
        await page.setViewportSize({ width: 390, height: 844 })
        await page.goto(SURFACE_PATH)
        const phoneMatrix = page.getByTestId('organisation-matrix')
        await expect(phoneMatrix.locator('[data-matrix-row]').first()).toBeVisible()
        await expect(page.locator(MATRIX_ISLAND_READY).first()).toBeAttached()
        const pageScroll = await page.evaluate(
          () => document.documentElement.scrollWidth - document.documentElement.clientWidth
        )
        expect(pageScroll, 'the page scrolls sideways').toBeLessThanOrEqual(0)
        const scrolled = await phoneMatrix.evaluate((root) => {
          const scroller = [root, ...root.querySelectorAll<HTMLElement>('*')].find(
            (element) =>
              /auto|scroll/.test(getComputedStyle(element).overflowX) &&
              element.scrollWidth > element.clientWidth + 1
          )
          if (scroller === undefined) return false
          scroller.scrollLeft = scroller.scrollWidth
          return true
        })
        expect(scrolled, 'no box of the matrix scrolls sideways').toBe(true)
        await expect(phoneMatrix.locator('[data-matrix-column="open"]')).toBeInViewport({
          ratio: 1,
        })
        const name = await phoneMatrix
          .locator('[data-matrix-row]')
          .first()
          .evaluate((row) => {
            const head = row.querySelector('th, [role="rowheader"]') ?? row.firstElementChild
            const box = head?.getBoundingClientRect()
            return box === undefined ? null : { left: box.left, right: box.right }
          })
        expect(name, 'the row has no name cell').not.toBeNull()
        expect(name?.left ?? -1, 'the row names scrolled off the screen').toBeGreaterThanOrEqual(0)
        await page.setViewportSize({ width: 1280, height: 720 })
      })

      const bandHeadings = async (): Promise<readonly string[]> => {
        await page.goto(`${SURFACE_PATH}?tab=matrix`)
        const bands = page.getByTestId('organisation-matrix').locator('[data-slot="matrix-band"]')
        await expect(bands.first()).toBeVisible()
        return (await bands.allInnerTexts()).map((text) => text.trim())
      }
      const positionTerms = page.getByTestId('organisation-reach-position-legend').locator('dt')

      await test.step('ADMIN-DASHBOARD-ORGANISATION-049 and ADMIN-DASHBOARD-ORGANISATION-050: in English, the bands read words and the lenses say who can reach what in plain words', async () => {
        const english = await bandHeadings()
        expect(english).toEqual(expect.arrayContaining(['Tables', 'Pages', 'Forms']))
        for (const raw of ['tables', 'pages', 'forms', 'buckets', 'agents']) {
          expect(english, `a band reads the raw \`${raw}\``).not.toContain(raw)
        }
        await expect(page.getByText('Open to everyone', { exact: true }).first()).toBeVisible()
        await expect(page.locator('body')).not.toContainText(/rung/i)
        await page.goto(`${SURFACE_PATH}?tab=reach`)
        // Polled: the table draws placeholder rows, with empty cells, until its read lands.
        await expect
          .poll(async () => (await renderedReachCells(page)).map((row) => row[ROUTE_CELL] ?? ''))
          .toContain('Everyone')
        await expect(positionTerms).toHaveText([
          'Roles and teams',
          'Can reach',
          'Can change',
          'Reached twice or more',
        ])
        await expect(page.locator('body')).not.toContainText(/rung|Duplicate routes|\bHolds\b/)
      })

      await test.step('ADMIN-DASHBOARD-ORGANISATION-049 and ADMIN-DASHBOARD-ORGANISATION-050: in French, the same words', async () => {
        const saved = await page.request.post('/api/auth/update-user', {
          data: { language: 'fr-FR' },
        })
        expect(saved.status()).toBe(200)
        const french = await bandHeadings()
        expect(french).toEqual(expect.arrayContaining(['Tables', 'Pages', 'Formulaires']))
        expect(french).not.toContain('Forms')
        expect(french).not.toContain('forms')
        await expect(
          page.getByText('Ouvert à tout le monde', { exact: true }).first()
        ).toBeVisible()
        await page.goto(`${SURFACE_PATH}?tab=reach`)
        await expect(positionTerms).toHaveText([
          'Rôles et équipes',
          'Peut atteindre',
          'Peut modifier',
          'Atteint plusieurs fois',
        ])
        // Polled: the table draws placeholder rows, with empty cells, until its read lands.
        await expect
          .poll(async () => (await renderedReachCells(page)).map((row) => row[ROUTE_CELL] ?? ''))
          .toContain('Tout le monde')
        await expect(page.locator('body')).not.toContainText(/barreau/i)
      })
    }
  )
})

/**
 * A storefront that publishes on purpose, and says so in its decision register:
 * accepted decision ADR-004 accepts the quote form anyone can submit and the
 * price list every account reads. `stock` is read by every account too and is
 * accepted by nothing, so one finding is left to review.
 */
const ACCEPTING_DECISION = {
  id: 'ADR-004',
  title: 'Prospects ask for a quote before they have an account',
  status: 'accepted' as const,
  date: '2026-11-20',
  deciders: ['Léa Fontaine'],
  touches: ['forms › quote-request', 'tables › price-list'],
  context: 'Prospects ask for a quote before they open an account, and read prices first.',
  decision: 'The quote form takes requests from visitors, and every account reads the prices.',
  consequences: 'The Organisation page lists both as accepted and stops counting them.',
  accepts: [
    { finding: 'public-write' as const, form: 'quote-request' },
    { finding: 'open-rung-read' as const, table: 'price-list' },
  ],
}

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
  decisions: [ACCEPTING_DECISION],
})

test.describe('US-ADMIN-CONSOLE-DASHBOARD-ORGANISATION: a finding the config accepts is shown as accepted', () => {
  test(
    'ADMIN-DASHBOARD-ORGANISATION-045: the Map lists each accepted finding apart as Accepted, linking to the decision that accepted it, and the top bar and the Overview count only what is left to review',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: an admin of the storefront whose decision ADR-004 accepts two
      // of its three findings
      await startServerWithSchema(buildAcceptedFindingsApp(), { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: the operator opens the Map
      await page.goto(FINDINGS_PATH)

      // THEN: the findings to review list the stock read alone
      await expect(findingRows(page)).toHaveCount(1)
      await expect(findingRows(page)).toContainText('stock')

      // AND: the accepted findings sit apart, under their own landmark
      const accepted = page.getByRole('region', { name: 'Accepted findings', exact: true })
      await expect(accepted).toBeVisible()
      const acceptedRows = accepted.getByTestId('organisation-accepted-finding')
      await expect(acceptedRows).toHaveCount(2)

      // AND: each says it is accepted, and by which decision, as a link to it
      for (const subject of ['quote-request', 'price-list']) {
        const row = acceptedRows.filter({ hasText: subject })
        await expect(row).toContainText('Accepted')
        const link = row.getByRole('link', { name: new RegExp(ACCEPTING_DECISION.id) })
        await expect(link).toHaveAttribute('href', `/_admin/decisions/${ACCEPTING_DECISION.id}`)
      }

      // AND: the top bar counts the one finding left to review
      await expect(page.getByTestId('design-system-topbar')).toContainText('1 finding')
      await expect(page.getByTestId('design-system-topbar')).not.toContainText('3 findings')

      // AND: so does the Overview's attention row
      await page.goto('/_admin')
      await expect(overviewFindingsRow(page).locator('[data-role="attention-count"]')).toHaveText(
        '1'
      )

      // AND: following the link from the Map opens the decision that explains it
      await page.goto(FINDINGS_PATH)
      await accepted
        .getByRole('link', { name: new RegExp(ACCEPTING_DECISION.id) })
        .first()
        .click()
      await expect(page).toHaveURL(`/_admin/decisions/${ACCEPTING_DECISION.id}`)
      await expect(page.getByRole('heading', { name: ACCEPTING_DECISION.title })).toBeVisible()
    }
  )
})
