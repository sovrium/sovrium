/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * E2E specs for the console's front page — the WELCOME landing at the
 * dashboard root (`/_admin`) — and the two admin reads behind it.
 *
 * Three surfaces in one feature:
 *   1. `GET /api/admin/overview` — the cross-domain aggregation endpoint that
 *      composes the existing per-domain admin aggregations (tables / users /
 *      automations / buckets / forms / connections) into one flat
 *      `totals`-of-totals body.
 *   2. `GET /api/admin/attention` — the companion read: a FLAT envelope
 *      (`since`, six count + `…Detail` pairs, the tile sub-line counts,
 *      `generatedAt`, an optional `degraded`) whose flatness is load-bearing,
 *      because its consumer binds `$record.<key>` and cannot reach into a
 *      nested object.
 *   3. `/_admin` (root) — the WELCOME page. It is a
 *      landing page shaped the way an arriving operator reads: a greeting,
 *      what needs attention, four headline figures, then what the app
 *      declares.
 *
 * ─── WHAT THE ROUTE IS, AND WHAT IT SHOWS --
 *
 * The page `id`, its `name` and the sidebar row's `data-nav-overview` testid name the
 * console's front page. A reader sees:
 *
 *   - ONE VISIBLE `h1`, reading "Welcome", over one sentence saying what the
 *     page is for. Every other console surface keeps an `sr-only` `h1` and
 *     shows its identity in the breadcrumb; this page is the single departure,
 *     because on a landing page the heading IS the greeting. `toBeVisible()`
 *     cannot see that difference — it answers true for an `sr-only` element —
 *     so `-019` measures the box instead.
 *   - a NEEDS ATTENTION card: one row per figure above zero, each with its
 *     count, the detail behind it and ONE action leading to the page that
 *     answers it — or, when nothing is above zero, no card and one line outside
 *     it saying nothing needs attention (`-038`, `-050`). Server
 *     text from the page record (`dataSource` at page level binds a RECORD, so
 *     every `$record.*` resolves server-side and ships with zero client bytes).
 *   - beside it, the ASSISTANT card, an `ai-chat` composer — drawn only where
 *     AI can answer (`visibility.runtime: 'ai'`, the conjunction
 *     `appRequiresAi(hostApp) ∧ isAiProviderConfigured(env)`, never
 *     `declares: 'agents'`) AND for a caller allowed to act on what it
 *     suggests. There is no fallback in its place: the palette in the shell is
 *     the way to search, and a second search box beside it would say nothing new.
 *   - FOUR HEADLINE FIGURES read from `/api/admin/overview`, each drawn only
 *     where the app declares what it counts.
 *   - the DECLARATIONS list: one row per declared feature, the console page
 *     that answers it, a breakdown, and the head count — a `kpi` island,
 *     because those counts live on four other endpoints and a page has exactly
 *     one record.
 *
 * Source story: docs/user-stories/as-business-admin/admin/dashboard/overview.md
 * Config: src/admin/config/pages/home.ts, src/admin/config/components/console-shell.ts
 * Schemas:
 *   - Response — src/domain/models/api/admin/overview/overview.ts
 *   - Response — src/domain/models/api/admin/overview/attention.ts
 *
 * Security (S1 anti-enumeration): both endpoints mount under the
 * `requireAdminTier` group; anonymous + non-admin (member) callers receive 404,
 * never 401/403 — indistinguishable from "no such route".
 *
 * The three consolidated workflows stay SEPARATE — `-REGRESSION` for the page and the
 * roll-up, `-REGRESSION-2` for the attention read, `-REGRESSION-3` for the conditional
 * reads behind the Welcome tiles — so a failure in one feature does not hide the
 * others.
 */

import { readFileSync } from 'node:fs'
import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { decodeOrThrow } from '@/domain/kernel/config-parsing/decode'
import { bucketsListResponseSchema } from '@/domain/models/api/admin/buckets/list'
import { configVersionResponseSchema } from '@/domain/models/api/admin/config/version'
import { connectionsListResponseSchema } from '@/domain/models/api/admin/connections/connections'
import { adminAttentionResponseSchema } from '@/domain/models/api/admin/overview/attention'
import { adminOverviewResponseSchema } from '@/domain/models/api/admin/overview/overview'
import { consoleGreeting } from '@/specs/admin/console/_helpers'
import { test, expect } from '@/specs/fixtures'
import { waitForIslandReady } from '@/specs/fixtures/island'
import { isTokenBound } from '@/specs/fixtures/token-contract'
import { getBehindProxy } from '@/specs/helpers/behind-proxy'
import type { AdminAttentionResponse } from '@/domain/models/api/admin/overview/attention'
import type { ExecuteQueryFn } from '@/specs/fixtures/types'
import type { APIRequestContext, Locator, Page } from '@playwright/test'

const ADMIN = { email: 'admin@example.com', password: 'AdminPass123!', name: 'Overview Admin' }

/** The Welcome runs chart's island (`-046`), whichever of it carries the testid. */
const RUNS_CHART_ISLAND =
  ':is([data-testid="welcome-runs-chart"], [data-testid="welcome-runs-chart"] *)[data-island]'

/**
 * `-032`: the Welcome tiles are display islands that mount when they are seen
 * (below the fold they wait), so each drawn tile is brought into its mount
 * condition through the harness helper, one tile at a time, before the reads
 * behind them are counted. Nudging a host issues no request of its own.
 */
async function waitForWelcomeTiles(page: Page): Promise<void> {
  const tileIds = await page
    .getByTestId('welcome-counts')
    .locator('[data-testid^="welcome-tile-"]')
    .evaluateAll((tiles) =>
      tiles
        .filter((tile) => tile.matches('[data-island]') || tile.querySelector('[data-island]'))
        .map((tile) => tile.getAttribute('data-testid'))
    )
  for (const id of tileIds) {
    await waitForIslandReady(
      page,
      `:is([data-testid="${id}"], [data-testid="${id}"] *)[data-island]`
    )
  }
}

/**
 * `-047`: on a French Welcome, the assistant's first suggestion — the longest of
 * the three — lies inside the assistant's card, wrapped rather than cut.
 */
async function expectFrenchSuggestionInsideCard(page: Page): Promise<void> {
  await waitForIslandReady(page, '[data-island="ai-chat"]')
  const assistant = page.getByTestId('welcome-composer')
  const first = assistant.getByTestId('chat-suggestion').first()
  await expect(first).toHaveText('Qu’est-ce qui a échoué depuis le démarrage de cette instance ?')
  const card = await assistant.boundingBox()
  const chip = await first.boundingBox()
  expect(chip!.x + chip!.width, 'the chip runs past the assistant card').toBeLessThanOrEqual(
    card!.x + card!.width + 0.5
  )
  expect(
    await first.evaluate((node) => node.scrollWidth <= node.clientWidth + 1),
    'the chip’s words overflow its own box'
  ).toBe(true)
}

/**
 * An attention row's parts. Each row of the Needs attention card is a
 * `listitem` (testid `welcome-pulse-<key>`) reading its label, its count, the
 * detail naming what makes the count up, and ONE action leading to the page
 * that answers it. The count and the detail are server text from the page
 * record, addressed by their `data-role`.
 */
const pulseValue = (cell: Locator): Locator => cell.locator('[data-role="attention-count"]')
const pulseDetail = (cell: Locator): Locator => cell.locator('[data-role="attention-detail"]')

/**
 * Whether a count's ink is an error role: shadcn's `destructive`, or the error
 * foreground the console reads before its chrome is ported. A damage count is
 * toned by binding one of them; a count at rest binds neither.
 */
const paintsErrorInk = async (count: Locator): Promise<boolean> =>
  (await isTokenBound(count, 'color', ['--color-destructive'])) ||
  isTokenBound(count, 'color', ['--color-error-fg', '--sv-error-fg'])

/**
 * The four admin reads behind the Welcome page's nine `kpi` tiles (-031, -032).
 * Mirrors the endpoints `src/admin/config/pages/home.ts` binds its tiles to.
 */
const WELCOME_TILE_READS: ReadonlySet<string> = new Set([
  '/api/admin/config/reflection',
  '/api/admin/links',
  '/api/admin/overview',
  '/api/admin/roles',
])

/**
 * A small auth-enabled app the dashboard auto-mounts on (ADR-021). It carries a
 * table (records source), a form (submissions source), and an automation, so
 * the aggregated overview has real per-domain figures to roll up rather than an
 * all-zero cold start.
 */
const buildOverviewApp = () => ({
  name: 'admin-dashboard-overview-app',
  auth: { strategies: [{ type: 'emailAndPassword' }] as const },
  tables: [
    {
      id: 1,
      name: 'contacts',
      fields: [
        { id: 1, name: 'name', type: 'single-line-text' as const, required: true },
        { id: 2, name: 'message', type: 'long-text' as const },
      ],
    },
  ],
  forms: [
    {
      id: 1,
      name: 'contact-form',
      title: 'Contact us',
      path: '/contact',
      // The form stores its submissions in the `system.form_submissions` ledger
      // ONLY (`storeSubmission: true`, no `submitTo.table`) — so a submission
      // increments `submissions.total` (sourced from the ledger) WITHOUT also
      // writing a row into `contacts`. That keeps the records and submissions
      // counts independent: the regression test seeds one record + one
      // submission and asserts `records.total === 1` AND `submissions.total === 1`.
      // A `submitTo.table: 'contacts'` would write a contacts row per submission,
      // conflating the two counts (records.total would become 2). A `standalone`
      // field (NOT `table-field`, which requires `submitTo.table`) collects the
      // `message` the test posts. Mirrors the canonical storeSubmission-only form
      // pattern from specs/forms/onsuccess-and-onerror.spec.ts.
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

/** A real, side-effect-free action body reused by every automation below. */
const NOOP_ACTION = {
  name: 'noop',
  type: 'code' as const,
  operator: 'runTypescript' as const,
  props: { code: 'async function execute() { return { ok: true } }' },
}

/**
 * The overview app plus the sources the ATTENTION read needs.
 *
 * Its config is deliberately countable by eye, because the tile sub-line
 * assertions are exact rather than approximate:
 *   - ONE table of THREE fields          → `tableFields === 3`
 *   - THREE automations, ONE `enabled: false` → `automationsDisabled === 1`,
 *     with `nightly-sync` left running so a spec can pause it and watch
 *     `automationsPaused` move `0 → 1`
 *   - the contact form is inherited from `buildOverviewApp`, so a submission
 *     moves `recentSubmissions` without also writing a contacts row
 *   - ONE bearer connection, holding no OAuth token, so `tokensExpired` stays
 *     at rest at `0` — declared because the pulse cell links to Connections,
 *     a destination that exists only on an app declaring a connection
 *
 * Everything else (agents, buckets, links, teams) is deliberately absent: those
 * sub-lines must report `0` on an app that declares none, and a zero that is
 * genuinely at rest is what makes the partition assertions in -018 meaningful.
 */
const buildAttentionApp = () => ({
  ...buildOverviewApp(),
  name: 'admin-dashboard-attention-app',
  tables: [
    {
      id: 1,
      name: 'contacts',
      fields: [
        { id: 1, name: 'name', type: 'single-line-text' as const, required: true },
        { id: 2, name: 'message', type: 'long-text' as const },
        { id: 3, name: 'company', type: 'single-line-text' as const },
      ],
    },
  ],
  automations: [
    {
      name: 'send-welcome',
      label: 'Send welcome email',
      trigger: { type: 'webhook' as const, method: 'POST' as const },
      actions: [NOOP_ACTION],
    },
    {
      name: 'nightly-sync',
      label: 'Nightly CRM sync',
      trigger: { type: 'webhook' as const, method: 'POST' as const },
      actions: [NOOP_ACTION],
    },
    {
      name: 'legacy-export',
      label: 'Legacy export',
      enabled: false,
      trigger: { type: 'webhook' as const, method: 'POST' as const },
      actions: [NOOP_ACTION],
    },
  ],
  connections: [
    { name: 'invoicing', type: 'bearer' as const, props: { token: 'inv_live_atelier_marceau' } },
  ],
})

/**
 * The attention app plus ONE declared OAuth2 connection that carries a human
 * `label` and that nobody has authorized yet, so it waits on an operator.
 *
 * Its name is its provider (`hubspot`), so without the label it would read
 * `hubspot` — the label is the only thing that can make it read
 * `HubSpot CRM`. Spread from the attention app so `-REGRESSION-2` can re-boot
 * onto it against the SAME database: the tables do not change, and a declared
 * connection is added at boot, never removed.
 */
const buildLabelledConnectionApp = () => ({
  ...buildAttentionApp(),
  connections: [
    ...buildAttentionApp().connections,
    {
      name: 'hubspot',
      type: 'oauth2' as const,
      label: 'HubSpot CRM',
      props: {
        provider: 'hubspot',
        clientId: 'atelier-marceau-crm',
        clientSecret: 'hubspot-client-secret-never-shown',
        authorizationUrl: 'https://app.hubspot.com/oauth/authorize',
        tokenUrl: 'https://api.hubapi.com/oauth/v1/token',
        scopes: ['crm.objects.contacts.read'],
        redirectUri: 'http://localhost:3000/api/admin/connections/hubspot/callback',
        grantType: 'authorizationCode' as const,
        scope: 'app' as const,
        authenticationMethod: 'body' as const,
      },
    },
  ],
})

/**
 * An app whose only automation always throws — the one attention cell a spec
 * can move deterministically into its DAMAGE state.
 *
 * The three other damage cells cannot be reached from a test at all:
 * `tokensExpired` needs a real expired OAuth credential, and `variablesUnset`
 * is unreachable BY CONSTRUCTION — a `required: true` variable with no value
 * refuses BOOT (`MissingRequiredEnvVarError`), so a running server can never
 * report one. That cell is therefore dead on any instance that started, which
 * is worth knowing about the strip rather than worth asserting here.
 */
const buildFailingRunApp = () => ({
  // Spread from the base app rather than declared fresh, and that is a
  // REQUIREMENT rather than brevity: the consolidated workflow re-boots onto
  // this app against the SAME database, so a `contacts` table declaring fewer
  // fields is a destructive column drop and the server refuses to start
  // (`SchemaInitializationError`). Keeping the tables identical means the only
  // difference between the two boots is the automation.
  ...buildOverviewApp(),
  name: 'admin-dashboard-failing-run-app',
  automations: [
    {
      name: 'always-fails',
      label: 'Always fails',
      trigger: { type: 'webhook' as const, method: 'POST' as const },
      actions: [
        {
          name: 'boom',
          type: 'code' as const,
          operator: 'runTypescript' as const,
          props: {
            code: 'async function execute() { throw new Error("the overview spec needs one real failure") }',
          },
        },
      ],
    },
  ],
})

/**
 * The base app plus ONE declared agent — the only difference the console's assistant
 * reads, and the app `-023` boots twice under two environments.
 *
 * Spread from the base for the destructive-DDL reason `buildFailingRunApp`
 * gives above: `-023` re-boots against the SAME database, so the tables must not
 * narrow between the two boots.
 */
const buildAiApp = () => ({
  ...buildOverviewApp(),
  name: 'admin-dashboard-welcome-ai-app',
  agents: [
    {
      name: 'assistant',
      role: 'member' as const,
      systemPrompt: 'You answer questions about this instance.',
    },
  ],
})

/**
 * A host with no AI provider configured. The fixture spreads `env` LAST, so this
 * overrides the mock provider every spec otherwise inherits.
 */
const NO_PROVIDER = { env: { AI_PROVIDER: '' } } as const

/**
 * A host whose AI provider is configured but cannot be reached: the mock
 * provider's settings, with its endpoint moved to a loopback port nothing
 * listens on (9, discard), so every request is refused at once.
 */

/** A proxy in front of the server, declared as an operator must: a loopback server with none answers only localhost. */
const DECLARED_PROXY = { TRUSTED_PROXY_HOPS: '1' } as const
const DEAD_AI_PROVIDER = { env: { AI_BASE_URL: 'http://127.0.0.1:9/v1' } } as const

/**
 * The overview app plus ONE declared bucket, so the Buckets tile has a declared
 * count to sit beside the built-in one.
 */
const buildOneBucketApp = () => ({
  ...buildOverviewApp(),
  name: 'admin-dashboard-one-bucket-app',
  buckets: [{ name: 'documents' }],
})

/**
 * A host whose files live on the local filesystem, in a fresh temp directory —
 * `useStorage: false` drops the MinIO block the fixture otherwise injects.
 */
const localStorageHost = async () => ({
  useStorage: false,
  env: {
    STORAGE_PROVIDER: 'local',
    STORAGE_LOCAL_DIRECTORY: await mkdtemp(join(tmpdir(), 'sovrium-attention-buckets-')),
  },
})

/**
 * `bucketsSystem` read off the RAW attention body.
 *
 * Deliberately not through {@link expectAttentionRead}: decoding strips a key the wire
 * schema does not carry — so the assertion would read `undefined` whether or not the
 * server sent it. The raw body is what the Welcome tile's `$record.bucketsSystem`
 * substitution reads, too.
 */
const readBucketsSystem = async (request: APIRequestContext): Promise<unknown> => {
  const response = await request.get('/api/admin/attention')
  expect(response.status()).toBe(200)
  return ((await response.json()) as Record<string, unknown>)['bucketsSystem']
}

/**
 * The attention items of the Welcome page, in the order the page draws them: the
 * attention key each one prints, the detail key under it, and the console page that
 * answers it.
 *
 * Six, and `automationsPaused` is not one of them: a paused automation is a
 * choice an operator made, not something waiting on them, so it stays a figure
 * of the Automations tile. `findingsCount` is the sixth — the Organisation
 * page's findings, reported by the attention read beside the other five.
 *
 * `action` is the one link the row offers, named for what it does rather
 * than for where it leads ("Open runs", not "Runs →"). `damage` is whether a
 * non-zero figure is drawn in the error ink.
 *
 * The hrefs are MOUNT-ABSOLUTE here and mount-RELATIVE in
 * `src/admin/config/pages/home.ts` (`/runs`, not `/_admin/runs`). That is not a
 * discrepancy to reconcile: the console is authored as a standalone app and
 * `prefixMountHrefs` moves every internal link onto the base it is served at.
 * Asserting the rendered spelling is what pins that rewrite — an item whose
 * link escaped it would land the operator in the host app's own page space.
 */
const ATTENTION_ITEMS = [
  {
    key: 'failedRuns',
    detail: 'failedRunsDetail',
    href: '/_admin/runs',
    action: 'Open runs',
    damage: true,
  },
  {
    key: 'variablesUnset',
    detail: 'variablesUnsetDetail',
    href: '/_admin/env',
    action: 'Open environment',
    damage: true,
  },
  {
    key: 'tokensExpired',
    detail: 'tokensExpiredDetail',
    href: '/_admin/connections',
    action: 'Open connections',
    damage: true,
  },
  {
    key: 'invitationsPending',
    detail: 'invitationsPendingDetail',
    href: '/_admin/users',
    action: 'Open users',
    damage: false,
  },
  {
    key: 'recentSubmissions',
    detail: 'recentSubmissionsDetail',
    href: '/_admin/submissions',
    action: 'Open submissions',
    damage: false,
  },
  {
    key: 'findingsCount',
    detail: 'findingsDetail',
    // The Map, the one lens of the Organisation page that lists the findings.
    href: '/_admin/organisation?tab=map',
    action: 'Check them',
    damage: false,
  },
] as const

/** The section an operator hears as "What needs you". */
const attentionRegion = (page: Page): Locator =>
  page.getByRole('region', { name: 'What needs you', exact: true })

/**
 * Every attention item drawn in that section. `welcome-pulse` (no trailing
 * hyphen) is the list holding them, so the prefix does not count it.
 */
const drawnAttentionItems = (page: Page): Locator =>
  attentionRegion(page).locator('[data-testid^="welcome-pulse-"]')

/**
 * Asserts one drawn attention row against the read it is drawn from: a
 * `listitem` of the attention list, its count printed ONCE and equal to the
 * read's, the detail naming what makes it up, and exactly one action — named
 * for what it does — leading to the page that answers it. Cross-checked
 * against the endpoint rather than a literal: a list printing plausible
 * numbers of its own is what a literal misses.
 */
const expectAttentionRow = async (
  page: Page,
  item: (typeof ATTENTION_ITEMS)[number],
  body: Readonly<Record<string, unknown>>
): Promise<void> => {
  const row = attentionRegion(page)
    .getByTestId('welcome-pulse')
    .getByRole('listitem')
    .and(page.getByTestId(`welcome-pulse-${item.key}`))
  await expect(row).toHaveCount(1)
  await expect(pulseValue(row)).toHaveCount(1)
  await expect(pulseValue(row)).toHaveText(String(body[item.key]))
  await expect(pulseDetail(row)).toBeVisible()
  await expect(pulseDetail(row)).toHaveText(String(body[item.detail]))
  const action = row.getByRole('link')
  await expect(action).toHaveCount(1)
  await expect(action).toHaveText(item.action)
  await expect(action).toHaveAttribute('href', item.href)
}

/**
 * The attention body as the WIRE carries it, undecoded.
 *
 * A decode strips a key the schema does not carry, and an assertion would then read
 * `undefined` whether or not the server sent it. Read raw, a missing key fails as
 * "expected 2, received undefined", which names what is missing. The status is asserted
 * first, for the reason {@link expectAttentionRead} gives.
 */
const expectRawAttention = async (
  request: APIRequestContext
): Promise<Readonly<Record<string, unknown>>> => {
  const response = await request.get('/api/admin/attention')
  expect(response.status()).toBe(200)
  return (await response.json()) as Readonly<Record<string, unknown>>
}

/** The items a body says should be drawn: every one whose figure is above zero. */
const itemsAboveZero = (
  body: Readonly<Record<string, unknown>>
): readonly (typeof ATTENTION_ITEMS)[number][] =>
  ATTENTION_ITEMS.filter((item) => Number(body[item.key] ?? 0) > 0)

/**
 * The attention app on a host that declares English AND French. The host must
 * declare French: the language guard validates `update-user` against the
 * HOST's languages, so on an English-only host the French account language
 * could not be saved at all.
 */
const buildBilingualAttentionApp = () => ({
  ...buildAttentionApp(),
  name: 'admin-dashboard-attention-bilingual-app',
  languages: {
    default: 'en',
    supported: [
      { code: 'en', locale: 'en-US', label: 'English', direction: 'ltr' as const },
      { code: 'fr', locale: 'fr-FR', label: 'Français', direction: 'ltr' as const },
    ],
  },
})

/** The severity words of the findings detail, gravest first, per console language. */
const SEVERITY_WORDS = {
  en: [
    ['critical', 'critical', 'critical'],
    ['warning', 'warning', 'warnings'],
    ['notice', 'notice', 'notices'],
  ],
  fr: [
    ['critical', 'critique', 'critiques'],
    ['warning', 'avertissement', 'avertissements'],
    ['notice', 'remarque', 'remarques'],
  ],
} as const

/**
 * The findings detail an operator reading `language` should see for these
 * counts: each severity present, gravest first, joined by ` · ` —
 * `1 critical · 2 warnings`, `1 critique · 2 avertissements`.
 */
const findingsDetailIn = (
  language: keyof typeof SEVERITY_WORDS,
  counts: Readonly<Record<'critical' | 'warning' | 'notice', number>>
): string =>
  SEVERITY_WORDS[language]
    .filter(([key]) => counts[key] > 0)
    .map(([key, one, many]) => `${counts[key]} ${counts[key] === 1 ? one : many}`)
    .join(' · ')

/** Sends one invitation as the signed-in admin — `invitationsPending` moves 0 → 1. */
const expectInvitationSent = async (request: APIRequestContext, email: string): Promise<void> => {
  const invited = await request.post('/api/auth/admin/invite-user', {
    data: { email, name: 'Chloé Martin', role: 'member' },
  })
  expect(invited.status()).toBe(200)
}

/** Posts one submission to the contact form — `recentSubmissions` moves by one. */
const expectContactSubmission = async (request: APIRequestContext): Promise<void> => {
  const submitted = await request.post('/api/forms/contact-form/submissions', {
    data: { message: 'Could you quote the spring workshop?' },
  })
  expect([200, 201]).toContain(submitted.status())
}

/** The engine version this checkout runs, as `$app.engineVersion` reads it. */
const ENGINE_VERSION = (
  JSON.parse(readFileSync('package.json', 'utf-8')) as { readonly version: string }
).version

/** The Instance card on Welcome (`-049`). */
const instanceCard = (page: Page): Locator => page.getByTestId('welcome-instance')

/**
 * The card's rows, each a landmark of its own, in the order the card draws
 * them. A row holds its label, its value and, when that part is degraded, a
 * Degraded badge.
 */
const INSTANCE_ROWS = {
  uptime: { testId: 'welcome-instance-uptime', label: 'Up for' },
  version: { testId: 'welcome-instance-version', label: 'Version' },
  database: { testId: 'welcome-instance-database', label: 'Database' },
  storage: { testId: 'welcome-instance-storage', label: 'File storage' },
  ai: { testId: 'welcome-instance-ai', label: 'AI provider' },
} as const

const instanceRow = (page: Page, row: keyof typeof INSTANCE_ROWS): Locator =>
  instanceCard(page).getByTestId(INSTANCE_ROWS[row].testId)

/**
 * `-049`: the Instance card answers "is this instance healthy, and what does
 * it run on" from the overview's own read: one Healthy or Degraded badge on
 * the card; how long it has been up; the version as « Sovrium <engine
 * version> », a link to the console's Changelog; the database by its product
 * name; the storage provider; and the AI provider, or « Not used » for an
 * app that declares nothing calling a model. A row whose part is degraded carries its own Degraded
 * badge, and only that row does.
 */
async function expectInstanceCard(
  page: Page,
  overview: Readonly<Record<string, unknown>>
): Promise<void> {
  const card = instanceCard(page)
  await expect(card).toBeVisible()
  await expect(card).toContainText('What your app runs on')
  const verdict = overview['health'] === 'degraded' ? 'Degraded' : 'Healthy'
  await expect(card.getByTestId('welcome-instance-health')).toHaveText(verdict)
  for (const row of Object.keys(INSTANCE_ROWS) as (keyof typeof INSTANCE_ROWS)[]) {
    await expect(instanceRow(page, row)).toContainText(INSTANCE_ROWS[row].label)
  }
  await expect(instanceRow(page, 'uptime')).toContainText(/\d/)
  const version = instanceRow(page, 'version').getByRole('link', {
    name: `Sovrium ${ENGINE_VERSION}`,
    exact: true,
  })
  await expect(version).toHaveAttribute('href', /\/_admin\/changelog$/)
  const database = overview['database'] === 'postgresql' ? 'PostgreSQL' : 'SQLite'
  await expect(instanceRow(page, 'database')).toContainText(database)
  await expect(instanceRow(page, 'storage')).toContainText(String(overview['storage']))
  const provider =
    typeof overview['aiProvider'] === 'string' && overview['aiProvider'].length > 0
      ? overview['aiProvider']
      : 'Not used'
  await expect(instanceRow(page, 'ai')).toContainText(provider)
  const verdicts = {
    database: overview['databaseHealth'],
    storage: overview['storageHealth'],
    ai: overview['aiProviderHealth'],
  } as const
  for (const [row, health] of Object.entries(verdicts) as [keyof typeof verdicts, unknown][]) {
    await expect(instanceRow(page, row).getByText('Degraded', { exact: true })).toHaveCount(
      health === 'degraded' ? 1 : 0
    )
  }
}

/**
 * `-048`: the overview read also says how long the instance has been up and gives
 * one verdict per part, and the whole instance is degraded exactly when one
 * part is. Read raw, for the reason {@link expectRawAttention} gives.
 */
function expectInstanceHealth(
  overview: Readonly<Record<string, unknown>>,
  expected: { readonly ai: 'healthy' | 'degraded' | 'absent' }
): void {
  const uptime = overview['uptimeMs']
  expect(typeof uptime, 'uptimeMs').toBe('number')
  const measured =
    Date.parse(String(overview['generatedAt'])) - Date.parse(String(overview['bootedAt']))
  expect(Math.abs(Number(uptime) - measured)).toBeLessThanOrEqual(1000)
  expect(overview['databaseHealth']).toBe('healthy')
  expect(overview['storageHealth']).toBe('healthy')
  if (expected.ai === 'absent') {
    expect(overview['aiProvider']).toBeNull()
    expect('aiProviderHealth' in overview).toBe(false)
  } else {
    expect(overview['aiProviderHealth']).toBe(expected.ai)
  }
  expect(overview['health']).toBe(expected.ai === 'degraded' ? 'degraded' : 'healthy')
}

/**
 * An app with sign-in and nothing else: no table, no form, no automation, no
 * connection. Every attention figure is at rest on a fresh boot, and the
 * findings figure is zero by construction — with nothing that stores data the
 * console serves no Organisation page, so there is nothing for it to report.
 * The one figure a spec can move here is an invitation.
 */
const buildQuietApp = () => ({
  name: 'admin-dashboard-quiet-app',
  auth: { strategies: [{ type: 'emailAndPassword' }] as const },
})

/**
 * Seeds two connections beside the attention app's declared `invoicing` bearer
 * one, straight into `system.connections` — the store the connections list is
 * built from. Written by hand rather than declared, because a declared OAuth2
 * connection is handed a token by the E2E token seeder, and the case under
 * test is precisely one that holds none.
 *
 *   - `google-drive` — an OAuth2 connection holding NO token row: nobody has
 *     authorized it, so it cannot call Google. The list reports it
 *     `not-connected`.
 *   - `stripe-api` — an API-key connection, which holds no token by design and
 *     is healthy as it stands. The list reports it `active`.
 *
 * `credentials` is NOT NULL, so each row carries a secret-free placeholder.
 */
const seedUnauthorizedAndStaticConnections = async (
  executeQuery: ExecuteQueryFn
): Promise<void> => {
  const rows = [
    { id: 'conn-drive-unauthorized', name: 'google-drive', provider: 'google', type: 'oauth2' },
    { id: 'conn-stripe-static', name: 'stripe-api', provider: 'stripe', type: 'apiKey' },
  ] as const
  for (const row of rows) {
    await executeQuery(
      `INSERT INTO system.connections (id, name, provider, type, credentials, created_at, updated_at)
       VALUES ($1, $2, $3, $4, $5, $6, $6)`,
      [
        row.id,
        row.name,
        row.provider,
        row.type,
        JSON.stringify({ clientId: 'atelier-marceau' }),
        '2026-10-01T09:00:00.000Z',
      ]
    )
  }
}

/**
 * The positive control `-040` stands on: the connections list itself reports
 * the OAuth2 row `not-connected` and the two static-secret rows `active`.
 * Without it, an overview reading `healthy: 2` could equally mean the seed
 * never landed.
 */
const expectSeededConnectionStatuses = async (request: APIRequestContext): Promise<void> => {
  const response = await request.get('/api/admin/connections')
  expect(response.status()).toBe(200)
  const listed = decodeOrThrow(connectionsListResponseSchema)(await response.json())
  expect(
    listed.connections
      .map((connection) => ({ name: connection.name, status: connection.status }))
      .toSorted((a, b) => a.name.localeCompare(b.name))
  ).toEqual([
    { name: 'google-drive', status: 'not-connected' },
    { name: 'invoicing', status: 'active' },
    { name: 'stripe-api', status: 'active' },
  ])
}

/**
 * Seeds one OAuth2 connection holding NO token row straight into
 * `system.connections`, as {@link seedUnauthorizedAndStaticConnections} does:
 * nobody has authorized it, so the connections list reports it
 * `not-connected`. `credentials` is NOT NULL, so it carries a secret-free
 * placeholder.
 */
const seedOAuthConnectionWithoutToken = async (
  executeQuery: ExecuteQueryFn,
  connection: Readonly<{ id: string; name: string; provider: string }>
): Promise<void> => {
  await executeQuery(
    `INSERT INTO system.connections (id, name, provider, type, credentials, created_at, updated_at)
     VALUES ($1, $2, $3, $4, $5, $6, $6)`,
    [
      connection.id,
      connection.name,
      connection.provider,
      'oauth2',
      JSON.stringify({ clientId: 'atelier-marceau' }),
      '2026-10-01T09:00:00.000Z',
    ]
  )
}

/** Each listed connection's `label` and `status`, by name, in the list's order. */
const connectionListLabels = async (
  request: APIRequestContext
): Promise<Record<string, { label: string; status: string }>> => {
  const response = await request.get('/api/admin/connections')
  expect(response.status()).toBe(200)
  const listed = decodeOrThrow(connectionsListResponseSchema)(await response.json())
  return Object.fromEntries(
    listed.connections.map((connection) => [
      connection.name,
      { label: connection.label, status: connection.status },
    ])
  )
}

/** The declaration families drawn whatever the app declares. */
const ALWAYS_DRAWN_TILES = ['pages', 'users', 'roles'] as const

/**
 * Asserts the drawn declaration rows read in exactly this order, as the items
 * of one list. Read as a sequence of testids rather than one presence check
 * per row, which would pass through any permutation.
 */
const expectWelcomeTileOrder = async (page: Page, order: readonly string[]): Promise<void> => {
  const tiles = page.getByRole('list').and(page.getByTestId('welcome-counts')).getByRole('listitem')
  await expect(tiles).toHaveCount(order.length)
  expect(
    await tiles.evaluateAll((elements) => elements.map((element) => element.dataset['testid']))
  ).toEqual(order.map((family) => `welcome-tile-${family}`))
}

/**
 * Asserts the page name each declaration row opens on, for
 * {@link buildOverviewApp}: the row names the console page that answers its
 * count — the bare page name, no arrow — and leads there. Pages is the control
 * for the withheld case: this app serves no page of its own, so Analytics would
 * 404, and the row keeps the page name as plain words with no link.
 */
const expectWelcomeTileLinks = async (page: Page): Promise<void> => {
  const counts = page.getByTestId('welcome-counts')
  const expected: readonly (readonly [string, string, string])[] = [
    ['tables', 'Records', '/_admin/records'],
    ['forms', 'Submissions', '/_admin/submissions'],
    ['users', 'Users', '/_admin/users'],
    ['roles', 'Access', '/_admin/organisation'],
  ]
  for (const [family, name, href] of expected) {
    const link = counts.getByTestId(`welcome-tile-${family}`).getByRole('link')
    await expect(link).toHaveCount(1)
    await expect(link).toHaveText(new RegExp(`^${name}$`))
    await expect(link).toHaveAttribute('href', href)
  }
  const pages = counts.getByTestId('welcome-tile-pages')
  await expect(pages).toBeVisible()
  await expect(pages.getByRole('link')).toHaveCount(0)
  await expect(pages.getByText('Analytics', { exact: true })).toBeVisible()
}

/**
 * Reads `GET /api/admin/attention`, asserts it answered 200, and decodes the
 * body against the canonical schema.
 *
 * Every attention assertion goes through this rather than the inline
 * `await (await request.get(...)).json()` idiom used elsewhere in this file: an absent
 * route answers 404 with an HTML body, so parsing first fails with `SyntaxError: JSON
 * Parse error: Unrecognized token '<'` — a message that says nothing about what is
 * wrong. Asserting the status first makes every failure read "expected 200, received
 * 404", which is the actual diagnosis.
 *
 * It also makes the 200 a positive control on EVERY test here, not just on the
 * anti-enumeration one: an assertion about the body's shape means nothing if
 * the body was never served.
 *
 * The `expect` PREFIX IS LOAD-BEARING — see the note on
 * {@link expectEveryZeroCellHasAnEmptyDetail}.
 */
const expectAttentionRead = async (request: APIRequestContext): Promise<AdminAttentionResponse> => {
  const response = await request.get('/api/admin/attention')
  expect(response.status()).toBe(200)
  return decodeOrThrow(adminAttentionResponseSchema)(await response.json())
}

/**
 * Asserts the pairing contract across ALL SIX pulse cells: a count of `0`
 * carries an empty detail, and a non-zero count names at least one subject.
 *
 * The `expect` PREFIX IS LOAD-BEARING, not a style choice. `check-progress.ts`
 * flags a non-`.fixme()` `@spec` test whose body contains no literal `expect(`
 * as "False Green", and its detector is textual — so a caller that delegates
 * all of its assertions to a helper named `assert*` reports as an assertion-free
 * test. Renaming this to `assertEvery…` would make every one of its callers
 * light up, with an error message that says nothing about naming.
 */
const expectEveryZeroCellHasAnEmptyDetail = (body: AdminAttentionResponse): void => {
  const cells: readonly (readonly [number, string])[] = [
    [body.failedRuns, body.failedRunsDetail],
    [body.variablesUnset, body.variablesUnsetDetail],
    [body.tokensExpired, body.tokensExpiredDetail],
    [body.invitationsPending, body.invitationsPendingDetail],
    [body.recentSubmissions, body.recentSubmissionsDetail],
    [body.automationsPaused, body.automationsPausedDetail],
  ]

  // Compared as one array so a failure names WHICH cell broke the pairing
  // rather than just reporting that some assertion in a loop failed.
  const violations = cells
    .filter(([count, detail]) => (count === 0) !== (detail === ''))
    .map(([count, detail]) => `${count} ⟂ ${JSON.stringify(detail)}`)
  expect(violations).toEqual([])
}

test.describe('US-ADMIN-DASHBOARD-OVERVIEW: the console root is Welcome, over the two admin reads behind it', () => {
  test(
    'ADMIN-DASHBOARD-OVERVIEW-001: admin opening /_admin lands on Welcome — a greeting and what the page is for, over what needs attention, the headline figures and what the app declares, the assistant offered even to an app declaring no agent, and the retired Dashboard surface gone',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: an admin signed in to an app the dashboard auto-mounts on.
      await startServerWithSchema(buildOverviewApp(), { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: the admin opens the dashboard root.
      await page.goto('/_admin')

      // THEN: the root IS the Overview — headed by its name, with the greeting
      // on the line beneath it, and that heading is the ONLY `h1` on it. The count matters as much as the text: the
      // shell contributes an `sr-only` `h1` on every other surface, and a page
      // carrying both would give a screen-reader user two titles for one page.
      //
      // A pattern rather than the literal `'Welcome'`, because the greeting names the signed-in
      // operator once the browser has resolved the session (`-024`). It still refuses both shapes
      // that would be defects: a heading not opening on the greeting, and a stranded `Welcome, `
      // with nothing after the comma.
      await expect(page.getByRole('heading', { level: 1 })).toHaveText('Overview')
      await expect(page.getByTestId('welcome-greeting')).toHaveCount(1)

      // AND: one sentence under it greets the reader and says what the page is
      // for.
      await expect(consoleGreeting(page)).toHaveText(
        /^Welcome(, .+)?\. Start with what needs you\.$/
      )

      // AND: the page's three bands render, IN ORDER, each with the accessible
      // name that says what it is for. Read as a SEQUENCE rather than three
      // presence checks — the order IS the page's argument (what needs me,
      // then how the instance is doing, then what this app is), and three
      // `toBeVisible()` calls would go on passing through any permutation of
      // it, including the one that opens on a wall of counts.
      const bands = page.locator(
        '[aria-label="What needs you"], [aria-label="Headline figures"], [aria-label="What this app declares"]'
      )
      // Read as the ORDER in which each name first appears: the declarations
      // band names its section and the list inside it alike.
      const order = await bands.evaluateAll((nodes) => [
        ...new Set(nodes.map((node) => node.getAttribute('aria-label'))),
      ])
      expect(order).toEqual(['What needs you', 'Headline figures', 'What this app declares'])
      await expect(
        attentionRegion(page).getByTestId('welcome-attention').getByText('Needs you', {
          exact: true,
        })
      ).toBeVisible()

      // AND: beside what needs attention, the ASSISTANT, although this app
      // declares no agent. The provider IS configured here — the fixture sets
      // one on every boot — and every app carries the built-in System Agent, so
      // there is something to ask. `-023` supplies the provider-less half,
      // `-033` which agent the assistant talks to, `-044` who is offered it.
      const assistant = page.getByTestId('welcome-composer')
      await expect(assistant).toBeVisible()
      await expect(assistant.getByText('Ask about this app', { exact: true })).toBeVisible()
      await expect(
        assistant.getByText(
          'Answers from this app’s data and configuration. Read-only. Also in ⌘K.',
          { exact: true }
        )
      ).toBeVisible()

      // AND: the composer suggests three questions every app can answer. The
      // third asks what the app declares, which the System Agent reads from
      // the config itself; a prompt about submissions would be suggested to an
      // app that may declare no form.
      await expect(page.getByTestId('chat-suggestion')).toHaveText([
        'What failed since this instance started?',
        'Which required variables are unset?',
        'What does this app declare?',
      ])

      // AND: no dashboard of metric cards. And no search box under the greeting: the
      // palette in the shell is the one way to search, on this page as on every other.
      await expect(page.getByRole('region', { name: 'Overview' })).toHaveCount(0)
      await expect(page.locator('#overview-activity-grid')).toHaveCount(0)
      await expect(page.getByTestId('welcome-search-hero')).toHaveCount(0)

      // AND: the flat Data-nav sidebar still frames the page — Welcome lives INSIDE the
      // shell.
      await expect(page.getByRole('navigation', { name: 'Console' })).toBeVisible()
    }
  )

  test(
    'ADMIN-DASHBOARD-OVERVIEW-002: the Welcome page lists what the app DECLARES — a row only for a declared feature, beside the users, pages and roles rows every app has, in the console order, each opening on the console page that answers it and ending on its count',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: an admin signed in to an app whose declarations are countable by
      // eye — ONE table of TWO fields and ONE form, and no automation, agent,
      // bucket or link.
      await startServerWithSchema(buildOverviewApp(), { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: the admin opens the console root.
      await page.goto('/_admin')

      // THEN: the declarations card says what its rows are, and the declared
      // families are drawn, with the three every app has. Asserted by testid
      // rather than by label: a row's head count is a `kpi` ISLAND whose label
      // arrives only after hydration, while the row is server markup.
      const declared = page.getByRole('region', { name: 'What this app declares', exact: true })
      await expect(
        declared.getByText('A card appears for each feature your config declares.', {
          exact: true,
        })
      ).toBeVisible()
      const counts = page.getByTestId('welcome-counts')
      await expect(counts).toBeVisible()
      for (const family of ['tables', 'forms', ...ALWAYS_DRAWN_TILES]) {
        await expect(counts.getByTestId(`welcome-tile-${family}`)).toBeVisible()
      }

      // AND: a feature the app does not declare draws no row at all. A row
      // reading "0 automations" on an app that has none is a count of nothing,
      // and four of them bury the five that say something.
      for (const family of ['automations', 'agents', 'buckets', 'links']) {
        await expect(counts.getByTestId(`welcome-tile-${family}`)).toHaveCount(0)
      }

      // AND: every drawn row's head count is an island — five, one per row.
      await expect(counts.locator('[data-island]')).toHaveCount(5)
      await waitForWelcomeTiles(page)

      // AND: a row reads the noun it counts and ends on the count itself: one
      // table. The breakdown beside it is server text from the page record, so
      // it is right without hydration: one table of two fields, count first.
      const tables = counts.getByTestId('welcome-tile-tables')
      await expect(tables.getByText('Tables', { exact: true }).first()).toBeVisible()
      await expect(tables.locator('[data-role="kpi-value"]')).toHaveText('1')
      await expect(tables).toContainText('2 fields')

      // AND: the rows follow the console's own order — what is stored, what
      // comes in, then the accounts, the public pages and the roles.
      await expectWelcomeTileOrder(page, ['tables', 'forms', 'users', 'pages', 'roles'])

      // AND: every row opens on the console page that answers its count, under
      // the mount — or on its plain name where that page is not served.
      await expectWelcomeTileLinks(page)

      // AND: there is no cross-domain MetricCard grid.
      await expect(page.getByRole('region', { name: 'Overview' })).toHaveCount(0)
    }
  )

  test(
    'ADMIN-DASHBOARD-OVERVIEW-003: GET /api/admin/overview returns the aggregated cross-domain shape for an admin',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: an admin signed in to the overview app.
      await startServerWithSchema(buildOverviewApp(), { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: the admin reads the aggregation endpoint.
      const response = await page.request.get('/api/admin/overview')

      // THEN: 200 with a body that parses cleanly against the canonical schema.
      expect(response.status()).toBe(200)
      const parsed = decodeOrThrow(adminOverviewResponseSchema)(await response.json())

      // AND: every domain block is present (the parser enforces types; we
      // additionally assert the six blocks exist so a future schema relaxation
      // cannot silently drop one and still pass the parse).
      expect(parsed.records).toBeDefined()
      expect(parsed.submissions).toBeDefined()
      expect(parsed.runs).toBeDefined()
      expect(parsed.users).toBeDefined()
      expect(parsed.storage).toBeDefined()
      expect(parsed.connections).toBeDefined()

      // AND: the connections invariant holds — healthy is a subset of total.
      expect(parsed.connections.healthy).toBeLessThanOrEqual(parsed.connections.total)

      // AND: success rate is a valid fraction (1 when there are no runs).
      expect(parsed.runs.successRate).toBeGreaterThanOrEqual(0)
      expect(parsed.runs.successRate).toBeLessThanOrEqual(1)
    }
  )

  test(
    'ADMIN-DASHBOARD-OVERVIEW-004: records.total and users.total reflect seeded data',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: an admin signed in. The admin bootstrap creates exactly one user
      // (the admin itself), so `users.total` has a known baseline of 1.
      await startServerWithSchema(buildOverviewApp(), { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // GIVEN (cont.): a cold read — no records inserted yet.
      const cold = decodeOrThrow(adminOverviewResponseSchema)(
        await (await page.request.get('/api/admin/overview')).json()
      )
      expect(cold.records.total).toBe(0)
      expect(cold.users.total).toBe(1)

      // WHEN: two records are inserted into the `contacts` table.
      const first = await page.request.post('/api/tables/contacts/records', {
        data: { name: 'Alice Anderson' },
      })
      expect([200, 201]).toContain(first.status())
      const second = await page.request.post('/api/tables/contacts/records', {
        data: { name: 'Bob Brown' },
      })
      expect([200, 201]).toContain(second.status())

      // THEN: a re-read reflects the two new records (sourced from
      // tables-overview `totals.total_rows`), and the user count is unchanged.
      const hot = decodeOrThrow(adminOverviewResponseSchema)(
        await (await page.request.get('/api/admin/overview')).json()
      )
      expect(hot.records.total).toBe(2)
      expect(hot.users.total).toBe(1)
    }
  )

  test(
    'ADMIN-DASHBOARD-OVERVIEW-005: submissions.total reflects a real form submission',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: an admin signed in to the overview app (which declares a public
      // `contact-form`). No submission has been received yet.
      await startServerWithSchema(buildOverviewApp(), { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      const cold = decodeOrThrow(adminOverviewResponseSchema)(
        await (await page.request.get('/api/admin/overview')).json()
      )
      expect(cold.submissions.total).toBe(0)

      // WHEN: a submission is posted to the form's public submit endpoint.
      const submit = await page.request.post('/api/forms/contact-form/submissions', {
        data: { message: 'Hello from the overview spec' },
      })
      expect([200, 201]).toContain(submit.status())

      // THEN: the lifetime submission roll-up across all forms reflects it.
      const hot = decodeOrThrow(adminOverviewResponseSchema)(
        await (await page.request.get('/api/admin/overview')).json()
      )
      expect(hot.submissions.total).toBe(1)
    }
  )

  test(
    'ADMIN-DASHBOARD-OVERVIEW-006: operator role receives 200 with the same canonical shape',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn, signUp, adminSetRole }) => {
      // GIVEN: an admin promotes a freshly-created user to `operator`. Operators
      // are in the admin tier, so they must see the same overview as admins.
      await startServerWithSchema(buildOverviewApp(), { adminBootstrap: ADMIN })
      const opAuth = await signUp({
        email: 'operator@example.com',
        password: 'OperatorPass123!',
        name: 'Overview Operator',
      })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await adminSetRole(opAuth.user.id, 'operator')

      // WHEN: the operator signs in and reads the endpoint.
      await signIn({ email: 'operator@example.com', password: 'OperatorPass123!' })
      const response = await page.request.get('/api/admin/overview')

      // THEN: 200 with a parseable canonical shape — same read access as admin.
      expect(response.status()).toBe(200)
      const parsed = decodeOrThrow(adminOverviewResponseSchema)(await response.json())
      // Two users now exist (admin + operator).
      expect(parsed.users.total).toBe(2)
    }
  )

  test(
    'ADMIN-DASHBOARD-OVERVIEW-007: unauthenticated and member callers receive 404 (anti-enumeration, S1)',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signOut, createAuthenticatedMember }) => {
      // GIVEN: a running app with auth enabled. The `member` role is the default
      // app role — explicitly NOT in the admin tier {admin, operator} — so its
      // requests must be indistinguishable from unauthenticated ones (S1).
      await startServerWithSchema(buildOverviewApp())

      // WHEN: an unauthenticated caller hits the endpoint (defensive sign-out to
      // prevent session bleed across server restarts).
      await signOut()
      const unauthResponse = await page.request.get('/api/admin/overview')

      // THEN: 404 (not 401/403) — anti-enumeration forbids leaking the admin
      // route surface to non-admins.
      expect(unauthResponse.status()).toBe(404)

      // WHEN: a signed-in member tries the same endpoint.
      await createAuthenticatedMember({
        email: 'member@example.com',
        password: 'MemberPass123!',
        name: 'App Member',
      })
      const memberResponse = await page.request.get('/api/admin/overview')

      // THEN: 404 — non-admin tier receives 404, never 403, per anti-enum.
      expect(memberResponse.status()).toBe(404)
    }
  )

  test(
    'ADMIN-DASHBOARD-OVERVIEW-008: the sidebar\'s way home is an "Overview" row, active only on the root, with no "Welcome" or "Dashboard" row left beside it',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: an admin signed in, on a Data destination (NOT the root) so the
      // row home is present but not yet active.
      await startServerWithSchema(buildOverviewApp(), { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await page.goto('/_admin/users')

      // THEN: the sidebar carries the way home, pointing at the console root.
      // Held by TESTID, not by label: a testid is an address, where a label is copy
      // that may change.
      const home = page.getByTestId('data-nav-overview')
      await expect(home).toBeVisible()
      await expect(home).toHaveRole('link')
      await expect(home).toHaveAttribute('href', '/_admin')
      await expect(home).toHaveText('Overview')

      // AND: no second row home beside it. Every assertion above would pass with a
      // duplicate in place.
      //
      // Matched as an EXACT link name rather than as text anywhere in the
      // aside: the brand row prints the app's own name, and this fixture's app
      // is called `admin-dashboard-overview-app`, so a substring check would
      // fail on the sidebar doing its job.
      await expect(
        page
          .locator('[data-testid="admin-sidebar"]')
          .getByRole('link', { name: 'Dashboard', exact: true })
      ).toHaveCount(0)
      await expect(
        page
          .locator('[data-testid="admin-sidebar"]')
          .getByRole('link', { name: 'Welcome', exact: true })
      ).toHaveCount(0)

      // AND: on a non-root page it is NOT the active row. `activeMatch: 'exact'`
      // is what makes that true: the row's href is the console root, and the
      // `prefix` match every other row uses would make it current on all thirty
      // console routes.
      await expect(home).not.toHaveAttribute('aria-current', 'page')

      // WHEN: the admin follows it home.
      await home.click()
      await expect(page).toHaveURL(/\/_admin\/?$/)

      // THEN: the row is now the active one, and the greeting renders under the
      // Overview heading — naming the signed-in operator by design (`Welcome`
      // alone is only the no-JS and nameless reading, pinned by -025).
      await expect(page.getByTestId('data-nav-overview')).toHaveAttribute('aria-current', 'page')
      await expect(page.getByRole('heading', { level: 1 })).toHaveText('Overview')
      await expect(consoleGreeting(page)).toContainText(`Welcome, ${ADMIN.name}`)
    }
  )

  test(
    'ADMIN-DASHBOARD-OVERVIEW-009: a submissions aggregate that yields no usable count degrades to 0 — the endpoint never fails its response gate',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn, executeQuery }) => {
      // A poisoned count. `submissionsBlock`
      // sums the per-form aggregates with `acc + Number(agg.submissionCount ?? 0)`.
      // Drizzle's `count()` is `sql\`count(*)\`.mapWith(Number)`, so the driver
      // has ALREADY applied `Number()` upstream: a count that fails to arrive
      // reaches the reduce as `NaN`, not `undefined`. `??` only catches
      // null/undefined, so `NaN ?? 0` is `NaN`, the poisoned total propagates to
      // `submissions.total`, and the route's `adminOverviewResponseSchema` gate rejects it
      // with a 500.
      //
      // Neither the block's `Effect.catchAll(() => SUBMISSIONS_ZERO)` nor
      // `withBlockTimeout(..., 8s)` can intercept it: `NaN` is a SUCCESSFUL
      // computation carrying a poisoned value, so Effect's error channel never
      // sees it. The contract is therefore asserted on the RESPONSE.

      // GIVEN: an admin signed in to an app carrying a real submissions source.
      await startServerWithSchema(buildOverviewApp(), { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      const submit = await page.request.post('/api/forms/contact-form/submissions', {
        data: { message: 'Seeded before the ledger is degraded' },
      })
      expect([200, 201]).toContain(submit.status())

      // WHEN: the roll-up is read while the submissions source is healthy.
      const healthy = await page.request.get('/api/admin/overview')

      // THEN: every headline scalar is a FINITE number. A non-finite scalar
      // anywhere in the body is fatal — the response schema rejects `NaN`, so the
      // response gate turns it into a 500 for the whole dashboard.
      expect(healthy.status()).toBe(200)
      const healthyBody = decodeOrThrow(adminOverviewResponseSchema)(await healthy.json())
      expect(Number.isFinite(healthyBody.submissions.total)).toBe(true)
      expect(Number.isFinite(healthyBody.records.total)).toBe(true)
      expect(Number.isFinite(healthyBody.users.total)).toBe(true)
      expect(Number.isFinite(healthyBody.runs.recent)).toBe(true)
      expect(Number.isFinite(healthyBody.runs.successRate)).toBe(true)
      expect(Number.isFinite(healthyBody.storage.totalBytes)).toBe(true)
      expect(Number.isFinite(healthyBody.connections.total)).toBe(true)
      expect(healthyBody.submissions.total).toBe(1)

      // WHEN: the submissions ledger stops yielding a usable count — modelled
      // here by removing the table the aggregate reads, the one degradation
      // channel an E2E caller can drive deterministically.
      await executeQuery('DROP TABLE IF EXISTS system.form_submissions CASCADE')

      // THEN: the dashboard still answers 200, and the submissions tile shows
      // its ZERO block rather than poisoning the response. An operator whose
      // forms source is unavailable must still see the other five domains.
      const degraded = await page.request.get('/api/admin/overview')
      expect(degraded.status()).toBe(200)
      const degradedBody = decodeOrThrow(adminOverviewResponseSchema)(await degraded.json())
      expect(degradedBody.submissions.total).toBe(0)
      expect(Number.isFinite(degradedBody.submissions.total)).toBe(true)
      expect(degradedBody.users.total).toBe(1)
    }
  )

  test(
    'ADMIN-DASHBOARD-OVERVIEW-010: records.total counts live rows on BOTH dialects — SQLite (the zero-config default) must not silently report 0',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // Two full server lifecycles (one per dialect).
      test.setTimeout(120_000)

      // Cross-dialect parity guard. `countLiveRowsOne`
      // (src/infrastructure/database/repositories/tables/tables-overview-repository-live.ts)
      // reads its per-table count with
      // `db.execute(sql`SELECT COUNT(*) AS count …`)` → `Number(result[0]?.count ?? 0)`.
      // Under `drizzle-orm/bun-sql` that raw-execute path yields row OBJECTS, so
      // `.count` resolves and the sum is right. Under `drizzle-orm/bun-sqlite` the shape
      // differs, and a read that assumed the first one would fall back to `?? 0` for every
      // table: a tile reading "0 records" against a database that is full of them.
      //
      // This is not an edge case: SQLite is the ZERO-CONFIG DEFAULT (no
      // `DATABASE_URL`), so it is what every fresh self-hoster runs. And unlike the poisoned
      // scalar in ADMIN-DASHBOARD-OVERVIEW-009, this one IS reachable from an HTTP caller —
      // which is exactly why it earns an E2E spec rather than a unit-tier guard.
      //
      // Three records (not one) so neither an off-by-one nor a coincidental zero
      // can pass. Postgres runs FIRST as the control: it pins the expected number
      // on the dialect that works, so a SQLite failure is unambiguously a parity
      // break rather than a wrong expectation.
      const seededNames = ['Alice Anderson', 'Bob Brown', 'Carol Chen'] as const

      for (const dialect of ['postgres', 'sqlite'] as const) {
        // GIVEN: the overview app on this dialect, admin signed in.
        await startServerWithSchema(buildOverviewApp(), {
          adminBootstrap: ADMIN,
          databaseEngine: dialect,
        })
        await signIn({ email: ADMIN.email, password: ADMIN.password })

        // WHEN: three records are inserted into the `contacts` table.
        for (const name of seededNames) {
          const created = await page.request.post('/api/tables/contacts/records', {
            data: { name },
          })
          expect([200, 201]).toContain(created.status())
        }

        // THEN: the records API itself sees all three. This is the independent
        // witness — it proves the writes landed on this dialect, so a wrong
        // `records.total` below can only be the roll-up's own counting bug.
        const list = await page.request.get('/api/tables/contacts/records')
        expect(list.status()).toBe(200)
        const listBody = await list.json()
        expect(listBody.pagination.total, `records-API total on ${dialect}`).toBe(
          seededNames.length
        )

        // AND: the dashboard roll-up reports the SAME figure. `records.total` is
        // documented as "the same live figure as tables-overview
        // `totals.total_rows`", so it must not depend on which engine is running.
        const overview = await page.request.get('/api/admin/overview')
        expect(overview.status()).toBe(200)
        const body = decodeOrThrow(adminOverviewResponseSchema)(await overview.json())
        expect(body.records.total, `overview records.total on ${dialect}`).toBe(seededNames.length)
      }
    }
  )

  test(
    'ADMIN-DASHBOARD-OVERVIEW-011: an app that declares its own low-privilege `operator` role keeps that role off the dashboard, while an app that declares no such name keeps the legacy alias',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn, signUp, adminSetRole }) => {
      // GIVEN: an app that DECLARES `operator` in `auth.roles` as its LOWEST
      // role. `operator` is also a built-in admin-tier alias
      // (`resolveBuiltInTier` rule 3 -> `admin-viewer`), so the two readings
      // collide and precedence decides who reaches the operator plane.
      //
      // A second, higher custom role is REQUIRED for this app to test anything:
      // with `operator` as the only custom role it would also be the resolved
      // TOP role and would gain `admin-editor` implicitly through rule 5, so
      // the spec would pass for a reason that has nothing to do with the alias.
      // `engineer` at level 80 takes the top slot and leaves `operator` at 10
      // with no other claim to the dashboard.
      await startServerWithSchema(
        {
          ...buildOverviewApp(),
          auth: {
            strategies: [{ type: 'emailAndPassword' }] as const,
            roles: [
              { name: 'engineer', level: 80 },
              { name: 'operator', level: 10 },
            ],
          },
        },
        { adminBootstrap: ADMIN }
      )
      const declaredOp = await signUp({
        email: 'declared-operator@example.com',
        password: 'OperatorPass123!',
        name: 'Declared Operator',
      })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await adminSetRole(declaredOp.user.id, 'operator')

      // WHEN: that user signs in and reads the admin endpoint.
      await signIn({ email: 'declared-operator@example.com', password: 'OperatorPass123!' })
      const declaredResponse = await page.request.get('/api/admin/overview')

      // THEN: 404. The app declared what `operator` means for itself — a
      // level-10 role with no `dashboardTier` — and a config-declared role
      // outranks the built-in alias. Anything else hands an app's LOWEST role
      // the operator plane. 404, never 403, per anti-enumeration (S1).
      expect(declaredResponse.status()).toBe(404)

      // GIVEN: the same app WITHOUT the `operator` declaration — the shape every
      // existing install has. The alias is the only reading available here.
      await startServerWithSchema(buildOverviewApp(), { adminBootstrap: ADMIN })
      const legacyOp = await signUp({
        email: 'legacy-operator@example.com',
        password: 'OperatorPass123!',
        name: 'Legacy Operator',
      })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await adminSetRole(legacyOp.user.id, 'operator')

      // WHEN: that user signs in and reads the same endpoint.
      await signIn({ email: 'legacy-operator@example.com', password: 'OperatorPass123!' })
      const legacyResponse = await page.request.get('/api/admin/overview')

      // THEN: 200 — the legacy alias survives untouched for apps that never
      // claimed the name. This half is the CONTROL: without it, a change that
      // simply deleted the alias would satisfy the 404 above.
      expect(legacyResponse.status()).toBe(200)
    }
  )

  test(
    'ADMIN-DASHBOARD-OVERVIEW-012: a block whose source cannot be read is marked `degraded`, not silently reported as 0',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn, executeQuery }) => {
      // The complement of ADMIN-DASHBOARD-OVERVIEW-009. That spec pins the
      // endpoint's RESILIENCE: a source that cannot be read degrades to its
      // zero block instead of failing the whole dashboard, and the other five
      // domains keep rendering. This one pins its HONESTY: the tile must not
      // claim there is nothing when the truth is that nobody could look.
      //
      // `buildAdminOverview` wraps all six blocks in `orElseSucceed(ZERO)`
      // (src/application/use-cases/admin/overview.ts), so "0 submissions" and
      // "the submissions ledger is unreachable" reach the operator as the same
      // pixel: the dashboard looks calm while the sources behind it are not.
      // The read keeps the fallback and ADDS a per-block `degraded` marker, so the tile
      // can render a warning rather than a confident zero.

      // GIVEN: an admin signed in to an app with a real submissions source, and
      // one submission already recorded.
      await startServerWithSchema(buildOverviewApp(), { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      const submit = await page.request.post('/api/forms/contact-form/submissions', {
        data: { message: 'Seeded before the ledger is degraded' },
      })
      expect([200, 201]).toContain(submit.status())

      // POSITIVE CONTROL: while every source is healthy, NO block is marked.
      // Without this arm an implementation that stamps `degraded` on every
      // response unconditionally would satisfy the assertions below, and the
      // marker would carry no information at all.
      const healthy = await page.request.get('/api/admin/overview')
      expect(healthy.status()).toBe(200)
      const healthyBody = decodeOrThrow(adminOverviewResponseSchema)(await healthy.json())
      expect(healthyBody.submissions.total).toBe(1)
      expect(healthyBody.submissions.degraded).toBeUndefined()
      expect(healthyBody.records.degraded).toBeUndefined()
      expect(healthyBody.users.degraded).toBeUndefined()
      expect(healthyBody.runs.degraded).toBeUndefined()
      expect(healthyBody.storage.degraded).toBeUndefined()
      expect(healthyBody.connections.degraded).toBeUndefined()

      // WHEN: the submissions ledger stops being readable — the same
      // deterministic DROP-TABLE channel ADMIN-DASHBOARD-OVERVIEW-009 uses.
      await executeQuery('DROP TABLE IF EXISTS system.form_submissions CASCADE')

      // THEN: the dashboard still answers 200 with its zero fallback (the
      // resilience contract -009 owns is unchanged) AND the submissions block
      // says the figure is a fallback rather than a measurement.
      const degraded = await page.request.get('/api/admin/overview')
      expect(degraded.status()).toBe(200)
      const degradedBody = decodeOrThrow(adminOverviewResponseSchema)(await degraded.json())
      expect(degradedBody.submissions.total).toBe(0)
      expect(degradedBody.submissions.degraded).toBe(true)

      // AND: the marker is PER BLOCK, not a global flag. The users source is
      // untouched, so its tile still reports a real measurement — an
      // implementation that marks the whole body on any single failure would
      // tell the operator five true numbers are unreliable.
      expect(degradedBody.users.total).toBe(1)
      expect(degradedBody.users.degraded).toBeUndefined()
    }
  )

  // ==========================================================================
  // The Welcome page itself.
  //
  // `-001` and `-002` assert WHAT is on it. These four assert the three claims
  // that make it worth building rather than describing: the greeting is
  // genuinely VISIBLE (not `sr-only` like every other console title), the pulse
  // strip is genuinely SERVER TEXT (not an island), and its cells genuinely
  // change shape with their data (a zero says nothing extra; a non-zero names
  // its subject and, where it is damage, is toned).
  // ==========================================================================

  test(
    'ADMIN-DASHBOARD-OVERVIEW-019: the console root’s heading, Overview, is visible, drawn as every console page’s heading is, with the greeting beneath it',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: an admin signed in.
      await startServerWithSchema(buildOverviewApp(), { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: the admin opens the console root.
      await page.goto('/_admin')

      // THEN: the page's `h1` names it — Overview — and the greeting that
      // names the operator is the line beneath it (ADMIN-DASHBOARD-OVERVIEW-024
      // owns the naming claim). What this test is about is the BOX below.
      const greeting = page.getByRole('heading', { level: 1 })
      await expect(greeting).toHaveText('Overview')
      await expect(consoleGreeting(page)).toContainText(ADMIN.name)

      // AND: it occupies real space on screen.
      //
      // ─── WHY A BOX AND NOT `toBeVisible()` ──────────────────────────────
      //
      // `toBeVisible()` is TRUE for an `sr-only` element: the class clips the
      // box to a 1px sliver rather than setting `display: none`, and Playwright
      // reports a clipped element as visible. So the assertion that reads like
      // the obvious one here cannot tell this page from every other console
      // page — which is the ONLY thing that sets this heading apart.
      // The WIDTH is what separates them, and the control below measures both.
      const greetingWidth = await greeting.evaluate(
        (element) => element.getBoundingClientRect().width
      )
      expect(greetingWidth).toBeGreaterThan(40)

      // AND: it is drawn like every other console page's `h1` — a data surface's
      // heading is not clipped to a 1px sliver, so a sighted operator reads the page's
      // name on each of them, here included.
      await page.goto('/_admin/users')
      const dataHeading = page.getByRole('heading', { level: 1 })
      await expect(dataHeading).toHaveText('Users')
      const dataHeadingWidth = await dataHeading.evaluate(
        (element) => element.getBoundingClientRect().width
      )
      expect(dataHeadingWidth).toBeGreaterThan(8)
    }
  )

  test(
    'ADMIN-DASHBOARD-OVERVIEW-020: what needs attention lists only the items that are not at zero, counts them, and each row names its figure, its detail and one action leading to the page that answers it',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: an admin on the attention app with one invitation sent and one
      // submission received — two figures off zero on a fresh boot, every
      // other attention figure at rest.
      await startServerWithSchema(buildAttentionApp(), { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await expectInvitationSent(page.request, 'chloe.martin@example.com')
      await expectContactSubmission(page.request)

      // WHEN: the admin opens the console root.
      await page.goto('/_admin')
      const body = await expectRawAttention(page.request)
      const expected = itemsAboveZero(body)

      // ANTI-VACUITY: the two figures this spec moved are above zero, so the
      // list below cannot be satisfied by an empty section.
      expect(expected.map((item) => item.key)).toEqual(
        expect.arrayContaining(['invitationsPending', 'recentSubmissions'])
      )

      // THEN: the Needs attention card counts the rows it draws, and draws
      // exactly the items above zero — one row each, and none for a figure at
      // rest. A list of zero rows reads as six things to look at when there
      // are two.
      await expect(attentionRegion(page).getByTestId('welcome-attention-count')).toHaveText(
        String(body['attentionItems'])
      )
      await expect(drawnAttentionItems(page)).toHaveCount(expected.length)
      for (const item of ATTENTION_ITEMS.filter((each) => !expected.includes(each))) {
        await expect(attentionRegion(page).getByTestId(`welcome-pulse-${item.key}`)).toHaveCount(0)
      }

      // AND: each drawn row prints the figure the endpoint reports, ONCE, the
      // detail naming what makes it up, and one action leading to the page
      // that answers it.
      for (const item of expected) {
        await expectAttentionRow(page, item, body)
      }
    }
  )

  test(
    'ADMIN-DASHBOARD-OVERVIEW-021: an attention item appears when its figure moves off zero, and names what moved it as the console names it elsewhere',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: an admin on a freshly booted instance, where no submission has
      // arrived since boot.
      await startServerWithSchema(buildAttentionApp(), { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await page.goto('/_admin')

      // THEN: there is no submissions item — not a zero, not an empty row.
      const item = attentionRegion(page).getByTestId('welcome-pulse-recentSubmissions')
      await expect(attentionRegion(page)).toBeVisible()
      await expect(item).toHaveCount(0)

      // WHEN: a visitor sends the contact form and the operator returns.
      await expectContactSubmission(page.request)
      await page.reload()

      // THEN: the item is there with the new figure, and its detail line NAMES
      // the form that received it. A figure with nothing under it tells the
      // operator where to look precisely nothing.
      await expect(item).toHaveCount(1)
      await expect(pulseValue(item)).toHaveText('1')
      await expect(pulseDetail(item)).toBeVisible()
      await expect(pulseDetail(item)).toContainText('Contact us')
      await expect(pulseDetail(item)).not.toContainText('contact-form')
    }
  )

  test(
    'ADMIN-DASHBOARD-OVERVIEW-022: a damage item is toned and an ordinary one is not, each drawing its figure exactly once',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: an admin signed in to an app with an automation that always
      // throws — the one damage figure a spec can move deterministically.
      await startServerWithSchema(buildFailingRunApp(), { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: that automation is fired and fails, and the contact form receives
      // one submission — a damage figure and an ordinary one, both off zero.
      const fired = await page.request.post('/api/automations/always-fails/webhook', {
        data: { reason: 'the overview spec needs one real failure' },
      })
      expect(fired.status()).toBe(500)
      await expect(async () => {
        expect((await expectAttentionRead(page.request)).failedRuns).toBe(1)
      }).toPass({ timeout: 10_000 })
      await expectContactSubmission(page.request)

      await page.goto('/_admin')

      // THEN: the failed-runs item draws ONE figure, toned.
      const failedRuns = pulseValue(attentionRegion(page).getByTestId('welcome-pulse-failedRuns'))
      await expect(failedRuns).toHaveCount(1)
      await expect(failedRuns).toHaveText('1')
      await expect.poll(async () => paintsErrorInk(failedRuns)).toBe(true)

      // AND: the submissions item beside it draws ONE figure, untoned — the
      // control that stops the tone above from being a role every item wears,
      // as the toned item is the control that stops this one from being a role
      // no item can produce.
      const submissions = pulseValue(
        attentionRegion(page).getByTestId('welcome-pulse-recentSubmissions')
      )
      await expect(submissions).toHaveCount(1)
      await expect(submissions).toHaveText('1')
      await expect.poll(async () => paintsErrorInk(submissions)).toBe(false)

      // AND: a damage figure still at zero draws nothing at all — not an
      // untoned zero.
      await expect(attentionRegion(page).getByTestId('welcome-pulse-variablesUnset')).toHaveCount(0)
    }
  )

  test(
    'ADMIN-DASHBOARD-OVERVIEW-023: the assistant is offered only where AI can actually answer, and where it cannot the page leaves search to the shell rather than drawing a second search box',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // ─── WHY THE CONSOLE NEEDS THIS BESIDE THE PLATFORM'S OWN SPECS ──
      //
      // `APP-PAGES-RUNTIME-GATE-001 … -007` prove the PRIMITIVE: that
      // `visibility.runtime: 'ai'` is the conjunction
      // `appRequiresAi(hostApp) ∧ isAiProviderConfigured(env)`, and that
      // `declares: 'agents'` is not a synonym for it. They prove it on a
      // synthetic page they author themselves.
      //
      // They say nothing about which of the two keys the CONSOLE's own assistant
      // uses — and the console's preset is frozen into the binary, rendered
      // against an operator's app nobody here can see. Re-spelling
      // `src/admin/config/pages/home.ts` to `declares: 'agents'` typechecks,
      // validates, ships, and passes every other spec in this file: the case
      // the two keys disagree on is exactly the one no other test boots. This
      // is that boot.
      //
      // The pair is ONE test rather than two because the halves are each
      // other's control, and because together they are the whole oracle: the
      // app is IDENTICAL across the two boots, so a run in which both halves
      // hold has watched the assistant change with the ENVIRONMENT — which is the
      // one thing `declares: 'agents'` cannot do. A console whose assistant
      // never rendered fails the first half; one that always rendered fails the
      // second. Neither half alone can say that.

      // GIVEN: a host app that DECLARES one agent, on a host whose AI_PROVIDER
      // is set (the fixture's default).
      await startServerWithSchema(buildAiApp(), { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: the admin opens the console root.
      await page.goto('/_admin')

      // THEN: the assistant is drawn, and it is a LIVE island rather than a
      // placeholder — `data-island` is emitted only when the renderer decided
      // the chat can actually run.
      await expect(page.getByTestId('welcome-composer')).toBeVisible()
      await expect(page.locator('[data-island="ai-chat"]')).toHaveCount(1)

      // WHEN: the SAME app is rebooted against the SAME database with the
      // provider stripped. Nothing about the app changed — only the one input
      // `declares: 'agents'` cannot see.
      await startServerWithSchema(buildAiApp(), { adminBootstrap: ADMIN, ...NO_PROVIDER })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await page.goto('/_admin')

      // THEN: the assistant is gone. An app declaring three agents on a host
      // that cannot reach a provider would otherwise get an assistant that can
      // only fail — which is the whole reason this key exists.
      await expect(page.getByTestId('welcome-greeting')).toHaveCount(1)
      await expect(page.getByTestId('welcome-composer')).toHaveCount(0)

      // AND: nothing stands in for it. The page draws no search box of its own:
      // the shell's palette trigger is the ONE way to search, here as on every
      // other console page, and it still opens the palette.
      await expect(page.getByTestId('welcome-search-hero')).toHaveCount(0)
      const trigger = page.locator('[data-command-palette-trigger]')
      await expect(trigger).toHaveCount(1)
      await trigger.click()
      await expect(page.getByRole('dialog', { name: 'Search' })).toBeVisible()

      // AND: the assistant is EXCLUDED from the served document, not hidden in
      // it. Two reasons that difference is load-bearing here: a CSS-hidden
      // assistant tells a reader-of-source the instance can run AI when it
      // cannot, and the chat is an ISLAND — hiding it still ships the mount and
      // its `data-island-props` payload to a host that can never serve it. The
      // greeting in the same document is the control that the page was served.
      const document_ = await page.request.get('/_admin')
      expect(document_.status()).toBe(200)
      const html = await document_.text()
      expect(html).toContain('welcome-greeting')
      expect(html).not.toContain('welcome-composer')
    }
  )

  test(
    'ADMIN-DASHBOARD-OVERVIEW-024: the greeting names the operator the console is serving',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: an admin with a display name, signed in to the console.
      await startServerWithSchema(buildOverviewApp(), { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: the admin opens the console root and the browser resolves the
      // session behind the greeting.
      await page.goto('/_admin')

      // THEN: the greeting under the Overview heading names them. An operator
      // console that has just authenticated somebody and then greets them
      // anonymously is throwing away the one thing it already knows.
      await expect(consoleGreeting(page)).toContainText(`Welcome, ${ADMIN.name}`)

      // AND: it is still the page's ONLY `h1`. The shell contributes an
      // `sr-only` `h1` on every other surface, and a naming change is exactly
      // the kind of edit that grows a second heading by accident — a
      // screen-reader user would then be given two titles for one page.
      await expect(page.getByRole('heading', { level: 1 })).toHaveCount(1)

      // AND: no bracket from the optional segment reached the reader. The
      // brackets are a config author's notation for "drop this whole clause if
      // it cannot be filled"; a greeting reading `Welcome[, Overview Admin]`
      // satisfies every containment check and is visibly broken.
      await expect(consoleGreeting(page)).not.toContainText('[')
      await expect(consoleGreeting(page)).not.toContainText(']')
    }
  )

  test(
    'ADMIN-DASHBOARD-OVERVIEW-025: the greeting served to a reader with no JavaScript is a complete sentence naming nobody',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: the same signed-in admin.
      await startServerWithSchema(buildOverviewApp(), { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: the console root is read as BYTES — what a reader with scripting
      // off gets, and what every reader gets for the instant before the session
      // resolves.
      const served = await page.request.get('/_admin')
      expect(served.status()).toBe(200)
      const html = await served.text()

      // THEN: the greeting is already a sentence. `Welcome, ` with nothing
      // after it is the precise defect a naive `'Welcome, $session.name'` would
      // ship, so it is asserted as an absent string rather than inferred from a
      // rendered check that hydration would have repaired before Playwright
      // looked.
      expect(html).toContain('Welcome')
      expect(html).not.toContain('Welcome,')

      // AND: the served bytes name nobody and carry no unresolved binding. The
      // console root is a mount-served page, so a document carrying this
      // admin's name is a document that could be handed to the next caller —
      // the same posture the sidebar's identity chip keeps.
      expect(html).not.toContain(ADMIN.name)

      // ─── WHY THERE IS NO `not.toContain('$session.')` CLAUSE HERE --
      //
      // A `$session.` token is part of the AUTHORED COPY — `'Welcome[, $session.name]'`
      // is the string an author typed into the i18n catalogue — so EVERY mechanism that
      // ships that copy to the browser ships the token with it: the
      // `data-session-template` marker, the `data-translations` payload and the
      // sidebar's identity chip.
      //
      // A template is public config; a caller's data is not. The two assertions above
      // carry the claim: • `not.toContain(ADMIN.name)` — the RESOLVED value, which is
      // the thing that must never be server-rendered. • `not.toContain('Welcome,')` —
      // an unresolved token printed AT a reader, which on this page can only read
      // `Welcome, $session.name`.

      // AND: the same boot DOES name the operator once the browser runs. This
      // control is what stops the three absences above being satisfied by a
      // greeting that simply never names anyone.
      await page.goto('/_admin')
      await expect(consoleGreeting(page)).toContainText(`Welcome, ${ADMIN.name}`)
    }
  )

  test(
    'ADMIN-DASHBOARD-OVERVIEW-026: behind a reverse proxy, the admin still lands on Welcome — the attention read reaches this server, not the public edge',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: a signed-in admin on an instance behind a reverse proxy, which
      // terminates TLS and forwards `Host: <public name>` plus `X-Forwarded-Proto:
      // https` to the plain-HTTP listener. The public name can never resolve
      // (`.invalid`), which stands in for "this server cannot reach itself through its
      // own public edge".
      await startServerWithSchema(buildAttentionApp(), {
        adminBootstrap: ADMIN,
        env: DECLARED_PROXY,
      })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await page.goto('/_admin')
      const { origin } = new URL(page.url())

      // Control: the proxied request IS this admin, and the record the Welcome
      // page binds is readable by it. Without this, a failure below could just
      // as well mean the caller arrived anonymous.
      const attention = await getBehindProxy(page, origin, '/api/admin/attention')
      expect(attention.status).toBe(200)
      expect(attention.body).toContain('"failedRuns"')

      // WHEN: the admin opens the console root through the proxy
      const welcome = await getBehindProxy(page, origin, '/_admin')

      // THEN: it is Welcome. The page-level `{ system }` binding is resolved by
      // the server reading ITS OWN `/api/admin/attention` as the caller — and
      // "its own" means the listener it is bound to. Built from the request's URL, the
      // read would be addressed to the public name, leave the process, and fail; the
      // page would then have no record and the admin no console at all.
      expect(welcome.status).toBe(200)
      expect(welcome.body).toContain('data-testid="welcome-greeting"')
      expect(welcome.body).toContain('aria-label="What needs you"')
      expect(welcome.body).toContain('aria-label="What this app declares"')

      // AND: none of the pulse cells ship an unresolved binding — they were
      // filled from the record, server-side, exactly as they are locally.
      expect(welcome.body).not.toContain('$record.failedRuns')
    }
  )

  test(
    'ADMIN-DASHBOARD-OVERVIEW-027: when the Welcome record cannot be read, the console root is its own 404 — never the engine placeholder naming the embedded preset',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: a signed-in admin
      await startServerWithSchema(buildOverviewApp(), {
        adminBootstrap: ADMIN,
        env: DECLARED_PROXY,
      })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await page.goto('/_admin')
      const { origin } = new URL(page.url())

      // WHEN: the console root is requested by a caller whose session COOKIE
      // is valid but whose session BINDING is not — a different User-Agent
      // from the one the session was created under. The console's reachability gate accepts the cookie; the API's
      // auth middleware, which the Welcome page's own attention read passes
      // through, refuses the binding. So the page's record is unreadable for
      // this request while the page itself is reached: the one state in which
      // the root has nothing to render. It needs no proxy, so it holds independently of the proxy
      // case (`-026`).
      const unbound = await getBehindProxy(page, origin, '/_admin', {
        publicHost: new URL(origin).host,
        userAgent: 'Mozilla/5.0 (X11; Linux x86_64) SomeOtherBrowser/1.0',
      })

      // THEN: the refusal is the console's own not-found, the same answer an
      // unknown console path gets — not a 200.
      expect(unbound.status).toBe(404)

      // AND: the document is not the engine's placeholder homepage. That page
      // exists for a standalone app that declares no "/" (APP-PAGES-PATH-011);
      // the console declares one, and it is MOUNTED — so the placeholder can
      // only ever print the embedded preset's own name and description, which
      // no operator configured and no operator should see.
      expect(unbound.body).not.toContain('data-testid="app-name-heading"')
      expect(unbound.body).not.toContain('sovrium-admin-dashboard')
      expect(unbound.body).not.toContain('Sovrium Native Admin Dashboard')

      // Control: the same admin, with the binding intact, gets Welcome — so the
      // 404 above is the unreadable record, not the console being unreachable.
      await page.goto('/_admin')
      await expect(page.getByTestId('welcome-greeting')).toHaveCount(1)
    }
  )

  test(
    'ADMIN-DASHBOARD-OVERVIEW-033: the Welcome composer talks to the built-in System Agent, even in an app that declares no agent',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: an app declaring NO agent, on a host whose AI_PROVIDER is set
      // (the fixture's default). The console's preset is frozen into the
      // binary and cannot know an operator's agent names, so the one agent it
      // can name is the built-in one every app carries: `system`.
      await startServerWithSchema(buildOverviewApp(), { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: the admin opens the console root.
      await page.goto('/_admin')

      // THEN: the composer is a live chat island bound to the System Agent —
      // not an unbound chat that would post a turn with no agent at all.
      const chat = page.getByTestId('welcome-composer').locator('[data-island="ai-chat"]')
      await expect(chat).toHaveCount(1)
      await expect(chat).toHaveAttribute('data-agent', 'system')
    }
  )

  test(
    'ADMIN-DASHBOARD-OVERVIEW-034: on an app that declares an agent, the Agents tile sub-line counts the built-in System Agent — 1 where a provider can run it, 0 where none is configured',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: an app declaring an agent — the Agents tile is drawn only for an
      // app that declares one (-002) — on a host whose AI_PROVIDER is set (the
      // fixture's default), so the built-in System Agent can run beside it.
      await startServerWithSchema(buildAiApp(), { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: the admin opens the console root.
      await page.goto('/_admin')

      // THEN: the Agents tile's sub-line ADDS one built-in agent to the
      // declared count, rather than folding it in.
      const agentsTile = page.getByTestId('welcome-counts').getByTestId('welcome-tile-agents')
      await expect(agentsTile).toContainText('+ 1 built-in')

      // WHEN: the SAME app is rebooted against the SAME database with the
      // provider stripped — nothing about the app changed.
      await startServerWithSchema(buildAiApp(), { adminBootstrap: ADMIN, ...NO_PROVIDER })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await page.goto('/_admin')

      // THEN: the sub-line follows the host rather than a fixed string — the
      // System Agent cannot run here, so it counts zero.
      await expect(agentsTile).toContainText('+ 0 built-in')
      await expect(agentsTile).not.toContainText('1 built-in')
    }
  )

  test(
    'ADMIN-DASHBOARD-OVERVIEW-035: GET /api/admin/attention counts the built-in system bucket once, and built-in + s3 + local equals the buckets the console lists',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: an app declaring ONE bucket, on a host storing files locally —
      // so the console lists two buckets: the built-in `system` and `documents`.
      await startServerWithSchema(buildOneBucketApp(), {
        adminBootstrap: ADMIN,
        ...(await localStorageHost()),
      })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: the admin reads the attention envelope.
      const bucketsSystem = await readBucketsSystem(page.request)

      // THEN: the built-in bucket is counted, as a number, once.
      expect(bucketsSystem).toBe(1)

      // AND: the three halves of the Buckets tile add up to the buckets the
      // console actually lists — the declared counts keep counting declared
      // buckets only, so the built-in one is counted exactly once.
      const attention = await expectAttentionRead(page.request)
      expect(attention.bucketsLocal).toBe(1)
      expect(attention.bucketsS3).toBe(0)
      const listed = decodeOrThrow(bucketsListResponseSchema)(
        await (await page.request.get('/api/admin/buckets?limit=200')).json()
      )
      expect(listed.items.map((item) => item.name)).toContain('system')
      expect(1 + attention.bucketsS3 + attention.bucketsLocal).toBe(listed.items.length)
      // A host always resolves a store — an unknown STORAGE_PROVIDER stops the
      // server at startup — so there is no "no storage" host to count 0 on.
    }
  )

  test(
    'ADMIN-DASHBOARD-OVERVIEW-036: the Buckets tile sub-line splits the declared buckets by store, then adds the built-in system bucket — "1 local · 0 on S3 · + 1 built-in" on a local store',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: an app declaring ONE bucket, on a host storing files locally.
      await startServerWithSchema(buildOneBucketApp(), {
        adminBootstrap: ADMIN,
        ...(await localStorageHost()),
      })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: the admin opens the console root.
      await page.goto('/_admin')

      // THEN: the Buckets tile's sub-line splits the declared buckets by store
      // first, so those two figures add up to the headline, then ADDS the
      // built-in bucket — the same three figures the Files sidebar adds up to.
      const bucketsTile = page.getByTestId('welcome-counts').getByTestId('welcome-tile-buckets')
      await expect(bucketsTile).toContainText('1 local · 0 on S3 · + 1 built-in')
    }
  )

  test(
    'ADMIN-DASHBOARD-OVERVIEW-037: no attention item leads to a page the host does not serve — the run and token items are drawn only where automations and connections are declared',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: an app declaring a table and a form, but no automation and no
      // connection — so the console serves no Runs page and no Connections
      // page — with an invitation and a submission, so there are items to draw
      await startServerWithSchema(buildOverviewApp(), { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await expectInvitationSent(page.request, 'chloe.martin@example.com')
      await expectContactSubmission(page.request)

      // WHEN: the admin opens Overview
      await page.goto('/_admin')
      await expect(attentionRegion(page)).toBeVisible()

      // THEN: no item whose answer lives on an undeclared page is drawn — an
      // item pointing at a 404 is a dead end the navigation already refuses
      for (const key of ['failedRuns', 'automationsPaused', 'tokensExpired']) {
        await expect(page.getByTestId(`welcome-pulse-${key}`)).toHaveCount(0)
      }
      expect((await page.request.get('/_admin/runs')).status()).toBe(404)
      expect((await page.request.get('/_admin/connections')).status()).toBe(404)

      // AND every item this host does draw leads to a page that responds — the
      // positive control on the same page, made non-vacuous by the two items
      // the GIVEN moved off zero
      for (const key of ['invitationsPending', 'recentSubmissions']) {
        await expect(page.getByTestId(`welcome-pulse-${key}`)).toHaveCount(1)
      }
      for (const item of ATTENTION_ITEMS) {
        const link = page.getByTestId(`welcome-pulse-${item.key}`).getByRole('link')
        if ((await link.count()) === 0) continue
        await expect(link).toHaveAttribute('href', item.href)
        // Responds: a page, or the redirect a bare section answers with
        // (Submissions lands on its first form) — never a 404
        expect((await page.request.get(item.href)).status()).toBeLessThan(400)
      }
    }
  )

  test(
    'ADMIN-DASHBOARD-OVERVIEW-038: when every attention figure is zero, one line outside any card says nothing needs attention and no item is drawn, until a figure moves and the card returns with it',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: an admin on an app with sign-in and nothing else, freshly booted
      // — no run, no variable, no token, no invitation, no submission and, with
      // nothing that stores data, no structural finding to report.
      await startServerWithSchema(buildQuietApp(), { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: the admin opens the console root.
      await page.goto('/_admin')

      // THEN: one line says so, in words, outside any card, and no item is
      // drawn — not six zeros, and not an empty card a reader has to interpret
      // (the line and its card are `overview-all-clear.spec.ts`'s `-050`).
      const main = page.getByRole('main')
      await expect(
        main.getByText('Nothing needs attention right now.', { exact: true })
      ).toHaveCount(1)
      await expect(main.getByTestId('welcome-attention')).toHaveCount(0)
      await expect(drawnAttentionItems(page)).toHaveCount(0)

      // AND: the read the line is drawn from agrees — nothing needs attention.
      expect((await expectRawAttention(page.request))['attentionItems']).toBe(0)

      // WHEN: the first figure moves — the admin invites a colleague.
      await expectInvitationSent(page.request, 'chloe.martin@example.com')
      await page.reload()

      // THEN: the line gives way to the card and its one item, counted on the
      // card and leading to Users.
      const region = attentionRegion(page)
      await expect(main.getByText('Nothing needs attention right now.')).toHaveCount(0)
      await expect(drawnAttentionItems(page)).toHaveCount(1)
      await expect(region.getByTestId('welcome-attention-count')).toHaveText('1')
      const invitations = region.getByTestId('welcome-pulse-invitationsPending').getByRole('link')
      await expect(invitations).toHaveText('Open users')
      await expect(invitations).toHaveAttribute('href', '/_admin/users')
    }
  )

  test(
    'ADMIN-DASHBOARD-OVERVIEW-039: GET /api/admin/attention counts the attention items that are not at zero and reports the structural findings beside them',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: an admin on the attention app — sign-in, a table and a public
      // form, so the console serves the Organisation page and its findings
      // read answers.
      await startServerWithSchema(buildAttentionApp(), { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // THEN: the findings figure IS the organisation read's own count — one
      // derivation, read twice — and its detail is empty exactly when it is 0.
      const graphResponse = await page.request.get('/api/admin/organisation/graph')
      expect(graphResponse.status()).toBe(200)
      const graph = (await graphResponse.json()) as { readonly findingsCount: number }
      const cold = await expectRawAttention(page.request)
      expect(cold['findingsCount']).toBe(graph.findingsCount)
      expect(cold['findingsDetail'] === '').toBe(graph.findingsCount === 0)

      // AND: `attentionItems` is the number of attention figures above zero.
      expect(cold['attentionItems']).toBe(itemsAboveZero(cold).length)
      const before = Number(cold['attentionItems'])

      // WHEN: one submission arrives
      await expectContactSubmission(page.request)

      // THEN: one more item needs attention
      expect((await expectRawAttention(page.request))['attentionItems']).toBe(before + 1)

      // WHEN: a second submission arrives — the same item, a bigger figure
      await expectContactSubmission(page.request)

      // THEN: the item count does not move: it counts ITEMS, never the sum of
      // their figures
      const twice = await expectRawAttention(page.request)
      expect(twice['recentSubmissions']).toBe(2)
      expect(twice['attentionItems']).toBe(before + 1)

      // WHEN: an automation is paused
      expect((await page.request.post('/api/admin/automations/nightly-sync/pause')).status()).toBe(
        200
      )

      // THEN: a paused automation is a choice, not an item — the count holds
      // while the Automations tile's figure moves
      const paused = await expectRawAttention(page.request)
      expect(paused['automationsPaused']).toBe(1)
      expect(paused['attentionItems']).toBe(before + 1)

      // AND: on an app that stores nothing, the console serves no Organisation
      // page, so there is no finding to report and no item to lead there
      await startServerWithSchema(buildQuietApp(), { adminBootstrap: ADMIN, freshDatabase: true })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      expect((await page.request.get('/_admin/organisation')).status()).toBe(404)
      const quiet = await expectRawAttention(page.request)
      expect(quiet['findingsCount']).toBe(0)
      expect(quiet['findingsDetail']).toBe('')
      expect(quiet['attentionItems']).toBe(0)
    }
  )

  test(
    'ADMIN-DASHBOARD-OVERVIEW-040: an OAuth2 connection nobody has authorized is not counted healthy, and the attention read counts it among the connections waiting on an operator',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn, executeQuery }) => {
      // GIVEN: an admin signed in to the attention app — which declares the
      // `invoicing` bearer connection — and two more connections in the store:
      // a Google Drive OAuth2 connection nobody has authorized (no token row)
      // and a Stripe API-key connection, healthy as it stands.
      await startServerWithSchema(buildAttentionApp(), { adminBootstrap: ADMIN })
      await seedUnauthorizedAndStaticConnections(executeQuery)
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // AND: the connections list already tells them apart — the control the
      // assertions below stand on.
      await expectSeededConnectionStatuses(page.request)

      // WHEN: the admin reads the overview roll-up.
      const overview = decodeOrThrow(adminOverviewResponseSchema)(
        await (await page.request.get('/api/admin/overview')).json()
      )

      // THEN: all three connections are counted, but only the two static-secret
      // ones are healthy. An OAuth2 connection that cannot call its provider has
      // no expiry to fall due, and that absence is not health.
      expect(overview.connections.total).toBe(3)
      expect(overview.connections.healthy).toBe(2)
      expect(overview.connections.degraded).toBeUndefined()

      // WHEN: the admin reads what needs attention.
      const attention = await expectAttentionRead(page.request)

      // THEN: the unauthorized connection is waiting on an operator to connect
      // it, so the token item counts it — named with its provider, never a
      // token — while the two healthy static-secret connections are not.
      expect(attention.tokensExpired).toBe(1)
      expect(attention.tokensExpiredDetail).toBe('google-drive · google')
      expectEveryZeroCellHasAnEmptyDetail(attention)
    }
  )

  test(
    'ADMIN-DASHBOARD-OVERVIEW-041: a connection named after its provider is named once among the connections waiting on an operator, as the Connections list names it',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn, executeQuery }) => {
      // GIVEN: an admin signed in to the attention app, and an OAuth2
      // connection nobody has authorized whose name IS its provider — the CRM
      // connection is called `crm-mock` and so is the provider it calls
      await startServerWithSchema(buildAttentionApp(), { adminBootstrap: ADMIN })
      await seedOAuthConnectionWithoutToken(executeQuery, {
        id: 'conn-crm-unauthorized',
        name: 'crm-mock',
        provider: 'crm-mock',
      })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // AND: the Connections list names it once — the reading the attention
      // detail must agree with
      expect(await connectionListLabels(page.request)).toEqual({
        'crm-mock': { label: 'crm-mock', status: 'not-connected' },
        invoicing: { label: expect.any(String), status: 'active' },
      })

      // WHEN: the admin reads what needs attention
      const attention = await expectAttentionRead(page.request)

      // THEN: the connection waiting on an operator is named once, never as
      // `crm-mock · crm-mock`
      expect(attention.tokensExpired).toBe(1)
      expect(attention.tokensExpiredDetail).toBe('crm-mock')

      // WHEN: a second unauthorized OAuth2 connection arrives, whose provider
      // differs from its name
      await seedOAuthConnectionWithoutToken(executeQuery, {
        id: 'conn-drive-unauthorized',
        name: 'google-drive',
        provider: 'google',
      })

      // THEN: the detail names each one exactly as the Connections list does,
      // in the list's order — the Drive one still by name and provider
      const labels = await connectionListLabels(page.request)
      expect(labels['google-drive']).toEqual({
        label: 'google-drive · google',
        status: 'not-connected',
      })
      const waiting = await expectAttentionRead(page.request)
      expect(waiting.tokensExpired).toBe(2)
      expect(waiting.tokensExpiredDetail).toBe(
        Object.values(labels)
          .filter((connection) => connection.status === 'not-connected')
          .map((connection) => connection.label)
          .join(' · ')
      )
      expect(waiting.tokensExpiredDetail).toContain('google-drive · google')
      expect(waiting.tokensExpiredDetail).not.toContain('crm-mock · crm-mock')
      expectEveryZeroCellHasAnEmptyDetail(waiting)
    }
  )

  test(
    'ADMIN-DASHBOARD-OVERVIEW-042: a connection waiting on an operator is named by the label its configuration declares, and one declaring no label keeps its name',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn, executeQuery }) => {
      // GIVEN: an admin signed in to an app declaring the `hubspot` OAuth2
      // connection under the label "HubSpot CRM", which nobody has authorized —
      // and, in the store, the `crm-mock` OAuth2 connection, which declares no
      // label and nobody has authorized either
      await startServerWithSchema(buildLabelledConnectionApp(), { adminBootstrap: ADMIN })
      await seedOAuthConnectionWithoutToken(executeQuery, {
        id: 'conn-crm-unauthorized',
        name: 'crm-mock',
        provider: 'crm-mock',
      })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // AND: the Connections list names the declared one by its label and the
      // other by its name — the reading the attention detail must agree with
      const labels = await connectionListLabels(page.request)
      expect(labels['hubspot']).toEqual({ label: 'HubSpot CRM', status: 'not-connected' })
      expect(labels['crm-mock']).toEqual({ label: 'crm-mock', status: 'not-connected' })

      // WHEN: the admin reads what needs attention
      const attention = await expectAttentionRead(page.request)

      // THEN: both connections are counted, and the detail names each one as
      // the Connections list does, in the list's order: the declared label for
      // the one that declares it, the name for the one that does not
      expect(attention.tokensExpired).toBe(2)
      expect(attention.tokensExpiredDetail).toBe(
        Object.values(labels)
          .filter((connection) => connection.status === 'not-connected')
          .map((connection) => connection.label)
          .join(' · ')
      )
      expect(attention.tokensExpiredDetail).toContain('HubSpot CRM')
      expect(attention.tokensExpiredDetail).toContain('crm-mock')

      // AND: the identifier the label stands in for is not printed
      expect(attention.tokensExpiredDetail).not.toMatch(/\bhubspot\b/)
      expectEveryZeroCellHasAnEmptyDetail(attention)
    }
  )

  test(
    'ADMIN-DASHBOARD-OVERVIEW-043: the headline figures read the overview roll-up, each with the line that explains it, and a figure is drawn only where the app declares what it counts',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: an admin on an app declaring a form and an automation that always
      // throws, and no bucket — with one failed run and one submission since
      // this instance started.
      await startServerWithSchema(buildFailingRunApp(), { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      const fired = await page.request.post('/api/automations/always-fails/webhook', {
        data: { reason: 'the headline figures need one real run' },
      })
      expect(fired.status()).toBe(500)
      await expect(async () => {
        expect((await expectAttentionRead(page.request)).failedRuns).toBe(1)
      }).toPass({ timeout: 10_000 })
      await expectContactSubmission(page.request)
      const overview = decodeOrThrow(adminOverviewResponseSchema)(
        await (await page.request.get('/api/admin/overview')).json()
      )
      // ANTI-VACUITY: the figures below are compared with numbers that moved.
      expect(overview.runs.recent).toBeGreaterThan(0)
      expect(overview.submissions.total).toBe(1)

      // WHEN: the admin opens the console root.
      await page.goto('/_admin')

      // THEN: the figures band draws the runs and submissions figures, in that
      // order, and no storage figure — this app declares no bucket — and no
      // accounts figure: the Users card of what the app declares already
      // counts them, and a second count of the same people would repeat it.
      const figures = page.getByTestId('welcome-figures')
      await expect(figures).toHaveAttribute('aria-label', 'Headline figures')
      const drawn = figures.locator('[data-testid^="welcome-figure-"]')
      await expect(drawn).toHaveCount(2)
      expect(
        await drawn.evaluateAll((elements) => elements.map((element) => element.dataset['testid']))
      ).toEqual(['welcome-figure-runs', 'welcome-figure-submissions'])
      await expect(figures.getByTestId('welcome-figure-accounts')).toHaveCount(0)
      await expect(figures.getByTestId('welcome-figure-storage')).toHaveCount(0)

      // AND: each figure names what it counts, prints the roll-up's own value,
      // and carries the line that explains it — the runs figure the failures
      // since this instance started, the submissions figure the ones received
      // since then.
      const expected: readonly (readonly [string, string, number, string])[] = [
        ['runs', 'Runs, last 24 h', overview.runs.recent, '1 failed since your app started'],
        ['submissions', 'Submissions', overview.submissions.total, '1 since your app started'],
      ]
      for (const [key, label, value, line] of expected) {
        const figure = figures.getByTestId(`welcome-figure-${key}`)
        await expect(figure.locator('[data-role="kpi-label"]')).toHaveText(label)
        await expect(figure.locator('[data-role="kpi-value"]')).toHaveText(String(value))
        await expect(figure).toContainText(line)
      }

      // WHEN: the SAME database is booted under an app declaring one bucket on
      // a local store, and no automation.
      await startServerWithSchema(buildOneBucketApp(), {
        adminBootstrap: ADMIN,
        ...(await localStorageHost()),
      })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await page.goto('/_admin')

      // THEN: the files figure is drawn, its line splitting the declared
      // buckets by store, and the runs figure is not — the two declarations
      // each gate the figure that counts them.
      const storage = figures.getByTestId('welcome-figure-storage')
      await expect(storage).toHaveCount(1)
      await expect(storage.locator('[data-role="kpi-label"]')).toHaveText('Files stored')
      await expect(storage).toContainText('1 local · 0 on S3')
      await expect(figures.getByTestId('welcome-figure-runs')).toHaveCount(0)
    }
  )

  test(
    'ADMIN-DASHBOARD-OVERVIEW-044: the assistant is offered to a caller who may act on what it suggests, on a screen wide enough to hold it beside what needs attention',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn, signUp, adminSetRole }) => {
      // GIVEN: an app on a host whose AI provider is set (the fixture's
      // default), its admin, and a colleague promoted to the read-only
      // `operator` role, who may read the console but not act on it.
      await startServerWithSchema(buildOverviewApp(), { adminBootstrap: ADMIN })
      const operator = await signUp({
        email: 'operator@example.com',
        password: 'OperatorPass123!',
        name: 'Overview Operator',
      })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await adminSetRole(operator.user.id, 'operator')

      // WHEN: the admin opens the console root on a desktop screen.
      await page.setViewportSize({ width: 1280, height: 900 })
      await page.goto('/_admin')

      // THEN: the assistant sits beside what needs attention — the positive
      // control for both halves below.
      await expect(page.getByTestId('welcome-composer')).toBeVisible()
      await expect(attentionRegion(page)).toBeVisible()

      // WHEN: the same admin narrows the window to a phone's width.
      await page.setViewportSize({ width: 390, height: 844 })

      // THEN: the assistant is left out and what needs attention stays: on a
      // phone the page is the list of what needs the operator, and the palette
      // in the shell still reaches the assistant.
      await expect(page.getByTestId('welcome-composer')).toBeHidden()
      await expect(attentionRegion(page)).toBeVisible()
      await expect(page.getByTestId('welcome-greeting')).toBeVisible()

      // WHEN: the read-only operator opens the console root on a desktop screen.
      await page.setViewportSize({ width: 1280, height: 900 })
      await signIn({ email: 'operator@example.com', password: 'OperatorPass123!' })
      await page.goto('/_admin')

      // THEN: the page is the same landing — greeting, attention, declarations —
      // but no assistant is drawn for a caller who may not act on what it
      // would suggest.
      await expect(page.getByRole('heading', { level: 1 })).toHaveText('Overview')
      await expect(attentionRegion(page)).toBeVisible()
      await expect(page.getByTestId('welcome-counts')).toBeVisible()
      await expect(page.getByTestId('welcome-composer')).toHaveCount(0)
    }
  )

  // ─── THE RUNS CHART --
  //
  // A runs chart sits under the headline figures. The overview read groups runs by 24
  // h, 7 d or 30 d and answers a top-level `points`, because a chart's `rowsKey` is one
  // flat key that cannot reach `series.points`. The chart is a 7-day one bound to it.
  test(
    'ADMIN-DASHBOARD-OVERVIEW-046: under the headline figures, an app declaring an automation draws a 7-day runs chart read from the overview top-level points, and an app declaring none draws no chart',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: an admin on an app declaring an automation that always throws,
      // with one real (failed) run today
      await startServerWithSchema(buildFailingRunApp(), { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      const fired = await page.request.post('/api/automations/always-fails/webhook', {
        data: { reason: 'the runs chart needs one real run' },
      })
      expect(fired.status()).toBe(500)
      await expect(async () => {
        expect((await expectAttentionRead(page.request)).failedRuns).toBe(1)
      }).toPass({ timeout: 10_000 })

      // WHEN: the admin opens the console root, the chart's 7-day read observed
      const read = page.waitForRequest(
        (request) =>
          new URL(request.url()).pathname === '/api/admin/automations/overview' &&
          new URL(request.url()).searchParams.get('period') === '7d'
      )
      await page.goto('/_admin')
      // (the chart mounts once it is seen, below the fold: reach it first)
      await waitForIslandReady(page, RUNS_CHART_ISLAND)
      await read

      // THEN: a runs chart named for what it shows sits under the headline figures
      const chart = page.getByTestId('welcome-runs-chart')
      await expect(chart).toBeVisible()
      await expect(chart).toHaveAttribute('aria-label', 'Runs, last 7 days')
      const figuresBox = await page.getByTestId('welcome-figures').boundingBox()
      const chartBox = await chart.boundingBox()
      expect(chartBox?.y ?? -Infinity).toBeGreaterThan(figuresBox?.y ?? Infinity)

      // AND: it draws one bar per day of the read's top-level `points` — seven
      // or eight, as the 7-day buckets fall on the UTC day boundary — which a
      // chart bound to nothing (the nested `series.points`) never draws
      const bars = chart.locator('svg rect[data-bar-key]')
      await expect.poll(() => bars.count()).toBeGreaterThanOrEqual(7)
      expect(await bars.count()).toBeLessThanOrEqual(16)

      // AND: today's run makes at least one bar taller than zero
      const heights = await bars.evaluateAll((elements) =>
        elements.map((element) => Number(element.getAttribute('height') ?? '0'))
      )
      expect(Math.max(...heights)).toBeGreaterThan(0)

      // WHEN: the SAME database is booted under an app declaring no automation
      await startServerWithSchema(buildOneBucketApp(), {
        adminBootstrap: ADMIN,
        ...(await localStorageHost()),
      })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await page.goto('/_admin')
      await expect(page.getByTestId('welcome-figures')).toBeVisible()

      // THEN: no runs chart is drawn, as no runs figure is
      await expect(page.getByTestId('welcome-runs-chart')).toHaveCount(0)
      await expect(page.getByTestId('welcome-figure-runs')).toHaveCount(0)
    }
  )

  test(
    'ADMIN-DASHBOARD-OVERVIEW-045: the attention read phrases the invitation and findings details in the operator’s console language — French for a French operator, English unchanged',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: an admin on a host that declares English and French, with one
      // invitation sent today and the organisation read reporting findings
      await startServerWithSchema(buildBilingualAttentionApp(), { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await expectInvitationSent(page.request, 'chloe.martin@example.com')
      const graphResponse = await page.request.get('/api/admin/organisation/graph')
      expect(graphResponse.status()).toBe(200)
      const graph = (await graphResponse.json()) as {
        readonly findingsCount: number
        readonly findingsBySeverity: Readonly<Record<'critical' | 'warning' | 'notice', number>>
      }
      // (control) there is something to phrase — a zero has an empty detail in
      // every language and would make this criterion vacuous
      expect(graph.findingsCount).toBeGreaterThan(0)

      // AND (control): an English operator reads both details in English
      const english = await expectRawAttention(page.request)
      expect(english['invitationsPendingDetail']).toBe('oldest today')
      expect(english['findingsDetail']).toBe(findingsDetailIn('en', graph.findingsBySeverity))

      // WHEN: the operator's account language becomes French
      const saved = await page.request.post('/api/auth/update-user', {
        data: { language: 'fr-FR' },
      })
      expect(saved.status()).toBe(200)

      // THEN: the same read phrases both details in French
      const french = await expectRawAttention(page.request)
      expect(french['invitationsPending']).toBe(1)
      expect(french['invitationsPendingDetail']).toBe('la plus ancienne est d’aujourd’hui')
      expect(french['findingsCount']).toBe(graph.findingsCount)
      expect(french['findingsDetail']).toBe(findingsDetailIn('fr', graph.findingsBySeverity))

      // AND: the Welcome page shows the French details on its attention items
      await page.goto('/_admin')
      const region = page.getByRole('region', { name: 'Ce qui t’attend', exact: true })
      await expect(region.getByTestId('welcome-pulse-invitationsPending')).toContainText(
        'la plus ancienne est d’aujourd’hui'
      )
      await expect(region.getByTestId('welcome-pulse-findingsCount')).toContainText(
        findingsDetailIn('fr', graph.findingsBySeverity)
      )
      await expect(region).not.toContainText('oldest')

      // WHEN: the operator switches back to English
      const restored = await page.request.post('/api/auth/update-user', {
        data: { language: 'en-US' },
      })
      expect(restored.status()).toBe(200)

      // THEN: the English details are back, word for word
      const back = await expectRawAttention(page.request)
      expect(back['invitationsPendingDetail']).toBe('oldest today')
      expect(back['findingsDetail']).toBe(findingsDetailIn('en', graph.findingsBySeverity))
    }
  )

  /**
   * ADMIN-DASHBOARD-OVERVIEW-048
   *
   * The overview draws an Instance health card: which version runs, since
   * when, on which database, storage and AI provider. `/api/admin/instance`
   * publishes those facts, but a page binds ONE record, and the overview's is
   * already `/api/admin/attention` — a container's system read repeats over a
   * rows array and cannot take a single object. So the overview's own read
   * carries the five facts, with the instance read's names and values. Read
   * raw, for the reason {@link expectRawAttention} gives.
   */
  test(
    'ADMIN-DASHBOARD-OVERVIEW-048: the overview read names the version this instance runs, when it booted, its database engine, its storage provider and the AI provider it would call, each equal to what the instance read says and no address or key, says how long it has been up and judges each part, an unreachable provider degrading the instance without slowing the read',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: an app declaring its version, its admin signed in
      await startServerWithSchema(
        { ...buildQuietApp(), version: '2.4.0' },
        { adminBootstrap: ADMIN }
      )
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: the admin reads the overview and the instance facts
      const overview = await expectRawAttention(page.request)
      const instanceResponse = await page.request.get('/api/admin/instance')
      expect(instanceResponse.status()).toBe(200)
      const instance = (await instanceResponse.json()) as Readonly<Record<string, unknown>>

      // THEN: the overview carries the five facts the Instance health card
      // draws, under the instance read's names and with its values
      expect(overview['version']).toBe('2.4.0')
      for (const key of ['version', 'bootedAt', 'database', 'storage', 'aiProvider']) {
        expect(overview[key], key).toEqual(instance[key])
      }
      expect(typeof overview['bootedAt']).toBe('string')
      expect(['postgresql', 'sqlite']).toContain(overview['database'])

      // AND: a word, never an address — no connection string, URL or key
      // reaches the overview through these facts
      const facts = JSON.stringify(
        ['bootedAt', 'database', 'storage', 'aiProvider'].map((key) => overview[key])
      )
      expect(facts).not.toMatch(/:\/\/|postgres(ql)?:|@|key/i)

      // GIVEN: an app declaring an agent, on a host whose AI provider answers
      await startServerWithSchema(buildAiApp(), { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: the admin reads the overview
      const healthy = await expectRawAttention(page.request)

      // THEN: the uptime is the time since boot, and every part is healthy
      expectInstanceHealth(healthy, { ai: 'healthy' })

      // GIVEN: the same app on a host whose AI provider refuses every request
      await startServerWithSchema(buildAiApp(), { adminBootstrap: ADMIN, ...DEAD_AI_PROVIDER })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: the admin reads the overview twice
      const started = Date.now()
      const first = await expectRawAttention(page.request)
      const firstMs = Date.now() - started
      const again = Date.now()
      const second = await expectRawAttention(page.request)
      const secondMs = Date.now() - again

      // THEN: the AI provider, and so the instance, is degraded, while the
      // database and the file storage stay healthy
      expectInstanceHealth(first, { ai: 'degraded' })
      expectInstanceHealth(second, { ai: 'degraded' })

      // AND: the probe is bounded, and the second read is answered from the
      // cached verdict rather than by probing again
      expect(firstMs).toBeLessThan(5000)
      expect(secondMs).toBeLessThan(1500)

      // GIVEN: the same app on a host with no AI provider
      await startServerWithSchema(buildAiApp(), { adminBootstrap: ADMIN, ...NO_PROVIDER })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // THEN: there is no AI verdict at all, and the instance is healthy
      expectInstanceHealth(await expectRawAttention(page.request), { ai: 'absent' })
    }
  )

  /**
   * ADMIN-DASHBOARD-OVERVIEW-049 — the Instance card that `-048`'s
   * facts feed. Its rows read the overview's own record, so each value is compared with
   * that read rather than restated; only the version's « Sovrium » prefix, the
   * database's product name, « Not
   * used » and the two verdict words are the page's own.
   */
  test(
    'ADMIN-DASHBOARD-OVERVIEW-049: the Instance card says Healthy or Degraded, how long the instance has been up, the Sovrium version it runs linking to the Changelog, its database, its file storage and its AI provider or Not used, and marks the one part that is degraded',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: an app declaring an agent, its admin signed in, on a host whose
      // AI provider is configured and answers
      await startServerWithSchema(buildAiApp(), { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      const overview = await expectRawAttention(page.request)
      expect(overview['health']).toBe('healthy')

      // WHEN: the admin opens Welcome
      await page.goto('/_admin')

      // THEN: the card reads Healthy over its five rows, the AI provider named,
      // and no row is marked
      await expectInstanceCard(page, overview)
      await expect(instanceCard(page).getByText('Degraded', { exact: true })).toHaveCount(0)

      // AND: the version leads to the console's Changelog
      await instanceRow(page, 'version').getByRole('link').click()
      await expect(page).toHaveURL(/\/_admin\/changelog$/)

      // GIVEN: the same app on a host whose AI provider cannot be reached
      await startServerWithSchema(buildAiApp(), { adminBootstrap: ADMIN, ...DEAD_AI_PROVIDER })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      const unreachable = await expectRawAttention(page.request)
      expect(unreachable['aiProviderHealth']).toBe('degraded')

      // WHEN: the admin opens Welcome again
      await page.goto('/_admin')

      // THEN: the card and the AI provider row read Degraded, and the database
      // and file storage rows stay unmarked
      await expectInstanceCard(page, unreachable)
      await expect(instanceCard(page).getByTestId('welcome-instance-health')).toHaveText('Degraded')
      await expect(instanceRow(page, 'ai').getByText('Degraded', { exact: true })).toHaveCount(1)

      // GIVEN: an app that declares nothing calling a model
      await startServerWithSchema(buildQuietApp(), { adminBootstrap: ADMIN, freshDatabase: true })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      const bare = await expectRawAttention(page.request)
      expect(bare['aiProvider']).toBeNull()

      // WHEN: the admin opens Welcome a third time
      await page.goto('/_admin')

      // THEN: the AI provider row says Not used, and an AI the app does not use
      // does not count against the instance: the card reads Healthy
      await expect(instanceRow(page, 'ai')).toContainText('Not used')
      await expectInstanceCard(page, bare)
    }
  )

  test(
    'ADMIN-DASHBOARD-OVERVIEW-REGRESSION: an admin lands on Welcome, reads the overview API, and the counts reflect seeded data',
    { tag: ['@regression', '@domain:admin'] },
    async ({
      startServerWithSchema,
      page,
      signIn,
      createAuthenticatedMember,
      signOut,
      executeQuery,
      signUp,
      adminSetRole,
    }) => {
      test.setTimeout(160_000)

      // Consolidated workflow — the admin's smallest plausible end-to-end
      // interaction with the overview surface (UI + API + anti-enum).
      //
      // Coverage map — this regression exercises every @spec test in this file:
      //   ADMIN-DASHBOARD-OVERVIEW-001 (root renders Welcome, not a dashboard of cards) —
      //   root-render step ADMIN-DASHBOARD-OVERVIEW-003 (API returns the aggregated shape for
      //   admin) — API-read step ADMIN-DASHBOARD-OVERVIEW-004 (records/users counts reflect seeded
      //   data) — seed-and-reread step ADMIN-DASHBOARD-OVERVIEW-005 (submissions count reflects a
      //   submission) — seed-and-reread step ADMIN-DASHBOARD-OVERVIEW-006 (operator same shape) —
      //   its own step, with an operator actually promoted and signed in
      //   ADMIN-DASHBOARD-OVERVIEW-007 (unauth + member 404 anti-enum) — anti-enum step
      //   ADMIN-DASHBOARD-OVERVIEW-008 (the "Welcome" row home, active on root) — root-render step
      //   ADMIN-DASHBOARD-OVERVIEW-009 (a countless submissions aggregate degrades to 0, never a
      //   500) — degraded-source step ADMIN-DASHBOARD-OVERVIEW-010 (records.total is
      //   dialect-independent) — SQLite-parity step ADMIN-DASHBOARD-OVERVIEW-011 (a declared
      //   `operator` role outranks the built-in alias) — operator-precedence step
      //   ADMIN-DASHBOARD-OVERVIEW-012 (an unreadable block is marked `degraded`, not a confident
      //   0) — its own step, just before the degraded-source step ADMIN-DASHBOARD-OVERVIEW-019 (the
      //   greeting measures a real box) — root-render step ADMIN-DASHBOARD-OVERVIEW-037 (no
      //   attention item leads to an undeclared page) — its own step after the root render
      //   ADMIN-DASHBOARD-OVERVIEW-002 (a tile per declared feature, plus pages, users, roles) —
      //   the step after it ADMIN-DASHBOARD-OVERVIEW-023 (agent declared -> composer, not search) —
      //   its own step, reboots onto buildAiApp ADMIN-DASHBOARD-OVERVIEW-024 (the greeting names
      //   the operator, no leaked bracket) — after the -023 reboot ADMIN-DASHBOARD-OVERVIEW-025
      //   (no-JS greeting is a complete sentence naming nobody) — after the -023 reboot
      //   ADMIN-DASHBOARD-OVERVIEW-026 (Welcome behind a reverse proxy) — its own step, reboots
      //   onto buildAttentionApp ADMIN-DASHBOARD-OVERVIEW-027 (an unreadable Welcome record is the
      //   console's own 404) — same boot as -026
      //
      //   ADMIN-DASHBOARD-OVERVIEW-044 (no assistant for a read-only caller, none on a phone) — right after -006, same boot
      //   ADMIN-DASHBOARD-OVERVIEW-049 (the Instance card, Healthy) — after -034, on the -023 boot (the AI provider row needs an app declaring an agent)
      //
      // -020, -021, -022, -038, -039, -043 and -045 run in the REGRESSION-4 story block, last.
      // The -023 step re-boots onto a different app, which is why it runs late:
      // booting it earlier would reset the records and submissions every step
      // above asserts.
      await test.step('GIVEN: an admin signed in to the overview app', async () => {
        await startServerWithSchema(buildOverviewApp(), { adminBootstrap: ADMIN })
        await signIn({ email: ADMIN.email, password: ADMIN.password })
      })

      await test.step('WHEN/THEN: the console root lands on Welcome, with the way home active (ADMIN-DASHBOARD-OVERVIEW-001 + ADMIN-DASHBOARD-OVERVIEW-008 + ADMIN-DASHBOARD-OVERVIEW-019)', async () => {
        await page.goto('/_admin')
        const greeting = page.getByRole('heading', { level: 1 })
        // The heading names the page; the greeting under it settles on the
        // signed-in operator once the session resolves.
        await expect(greeting).toHaveText('Overview')
        await expect(consoleGreeting(page)).toContainText(`Welcome, ${ADMIN.name}`)
        // VISIBLE, measured rather than asserted: `toBeVisible()` answers true
        // for the `sr-only` `h1` every other console page carries.
        expect(
          await greeting.evaluate((element) => element.getBoundingClientRect().width)
        ).toBeGreaterThan(40)
        await expect(page.getByTestId('data-nav-overview')).toHaveAttribute('aria-current', 'page')
        // This app declares no agent, yet the fixture configured a provider,
        // so the built-in System Agent makes the assistant answerable.
        await expect(page.getByTestId('welcome-composer')).toBeVisible()
        await expect(page.getByTestId('welcome-search-hero')).toHaveCount(0)
        // No dashboard of metric cards on this route.
        await expect(page.getByRole('region', { name: 'Overview' })).toHaveCount(0)
        await expect(page.locator('#overview-activity-grid')).toHaveCount(0)
      })

      await test.step('AND: no attention item leads to a page this app does not serve (ADMIN-DASHBOARD-OVERVIEW-037)', async () => {
        await expect(attentionRegion(page)).toBeVisible()
        for (const key of ['failedRuns', 'automationsPaused', 'tokensExpired']) {
          await expect(page.getByTestId(`welcome-pulse-${key}`)).toHaveCount(0)
        }
        expect((await page.request.get('/_admin/runs')).status()).toBe(404)
        expect((await page.request.get('/_admin/connections')).status()).toBe(404)
      })

      await test.step('AND: a tile for each declared feature and for pages, users and roles, and none for the rest (ADMIN-DASHBOARD-OVERVIEW-002)', async () => {
        const counts = page.getByTestId('welcome-counts')
        for (const family of ['tables', 'forms', ...ALWAYS_DRAWN_TILES]) {
          await expect(counts.getByTestId(`welcome-tile-${family}`)).toBeVisible()
        }
        for (const family of ['automations', 'agents', 'buckets', 'links']) {
          await expect(counts.getByTestId(`welcome-tile-${family}`)).toHaveCount(0)
        }
        await waitForWelcomeTiles(page)
        await expect(counts.getByTestId('welcome-tile-tables')).toContainText('2 fields')
        await expectWelcomeTileOrder(page, ['tables', 'forms', 'users', 'pages', 'roles'])
        await expectWelcomeTileLinks(page)
      })

      await test.step('AND: GET /api/admin/overview returns the aggregated cross-domain shape (ADMIN-DASHBOARD-OVERVIEW-003)', async () => {
        const cold = decodeOrThrow(adminOverviewResponseSchema)(
          await (await page.request.get('/api/admin/overview')).json()
        )
        expect(cold.records.total).toBe(0)
        expect(cold.submissions.total).toBe(0)
        expect(cold.users.total).toBe(1)
        expect(cold.connections.healthy).toBeLessThanOrEqual(cold.connections.total)
      })

      await test.step('AND: seeding a record + a submission moves the headline counts (ADMIN-DASHBOARD-OVERVIEW-004 + ADMIN-DASHBOARD-OVERVIEW-005)', async () => {
        const rec = await page.request.post('/api/tables/contacts/records', {
          data: { name: 'Alice Anderson' },
        })
        expect([200, 201]).toContain(rec.status())
        const sub = await page.request.post('/api/forms/contact-form/submissions', {
          data: { message: 'Hello from the overview regression' },
        })
        expect([200, 201]).toContain(sub.status())

        const hot = decodeOrThrow(adminOverviewResponseSchema)(
          await (await page.request.get('/api/admin/overview')).json()
        )
        expect(hot.records.total).toBe(1)
        expect(hot.submissions.total).toBe(1)
      })

      await test.step('ADMIN-DASHBOARD-OVERVIEW-012: an unreadable block is marked `degraded` rather than reported as a confident 0', async () => {
        // Runs BEFORE the -009 step because it needs the healthy arm, and -009
        // is what makes the source unreadable. Its own `DROP TABLE IF EXISTS`
        // below is idempotent, so -009 re-issuing it is a no-op.

        // POSITIVE CONTROL: every source is healthy here — the step above just
        // read a real submissions count of 1 — so NO block may be marked.
        // Without this arm an implementation that stamps `degraded` on every
        // response would satisfy the assertions below and mean nothing.
        const healthyBody = decodeOrThrow(adminOverviewResponseSchema)(
          await (await page.request.get('/api/admin/overview')).json()
        )
        expect(healthyBody.submissions.total).toBe(1)
        expect(healthyBody.submissions.degraded).toBeUndefined()
        expect(healthyBody.records.degraded).toBeUndefined()
        expect(healthyBody.users.degraded).toBeUndefined()
        expect(healthyBody.runs.degraded).toBeUndefined()
        expect(healthyBody.storage.degraded).toBeUndefined()
        expect(healthyBody.connections.degraded).toBeUndefined()

        // WHEN: the submissions ledger stops being readable.
        await executeQuery('DROP TABLE IF EXISTS system.form_submissions CASCADE')

        // THEN: the block says its figure is a fallback rather than a
        // measurement — and the marker is PER BLOCK, so the untouched users
        // source still reports a real number with no warning beside it.
        const markedBody = decodeOrThrow(adminOverviewResponseSchema)(
          await (await page.request.get('/api/admin/overview')).json()
        )
        expect(markedBody.submissions.total).toBe(0)
        expect(markedBody.submissions.degraded).toBe(true)
        expect(markedBody.users.total).toBe(1)
        expect(markedBody.users.degraded).toBeUndefined()
      })

      await test.step('ADMIN-DASHBOARD-OVERVIEW-009: a submissions source that yields no usable count degrades to 0, never a 500', async () => {
        await executeQuery('DROP TABLE IF EXISTS system.form_submissions CASCADE')

        const degraded = await page.request.get('/api/admin/overview')
        expect(degraded.status()).toBe(200)
        const body = decodeOrThrow(adminOverviewResponseSchema)(await degraded.json())
        expect(body.submissions.total).toBe(0)
        expect(Number.isFinite(body.submissions.total)).toBe(true)
        // The other domains are unaffected — one degraded source must not zero
        // (or poison) the whole dashboard.
        expect(body.users.total).toBe(1)
        expect(body.records.total).toBe(1)
      })

      await test.step('AND: a member and an anonymous caller both receive 404 on the endpoint (anti-enum, S1 — ADMIN-DASHBOARD-OVERVIEW-007)', async () => {
        await signOut()
        expect((await page.request.get('/api/admin/overview')).status()).toBe(404)

        await createAuthenticatedMember({
          email: 'member@example.com',
          password: 'MemberPass123!',
          name: 'App Member',
        })
        expect((await page.request.get('/api/admin/overview')).status()).toBe(404)
      })

      // Before the SQLite reboot below, which replaces the server and its database. The
      // criterion is about an OPERATOR, so an operator is the actor here, not the
      // admin.
      await test.step('ADMIN-DASHBOARD-OVERVIEW-006: an operator receives 200 with the same canonical shape', async () => {
        // Before OVERVIEW-011 below, which re-boots onto an app that DECLARES
        // `operator` as a non-admin role: this criterion is about the built-in
        // tier, so it runs on the default config the steps above already booted.
        await startServerWithSchema(buildOverviewApp(), {
          adminBootstrap: ADMIN,
          reuseIfSame: true,
        })
        await signIn({ email: ADMIN.email, password: ADMIN.password })
        const opAuth = await signUp({
          email: 'overview-operator@example.com',
          password: 'OperatorPass123!',
          name: 'Overview Operator',
        })
        // `signUp` auto-signs-in the new user, so the promotion has to run as the
        // admin again.
        await signIn({ email: ADMIN.email, password: ADMIN.password })
        await adminSetRole(opAuth.user.id, 'operator')

        await signIn({ email: 'overview-operator@example.com', password: 'OperatorPass123!' })
        const response = await page.request.get('/api/admin/overview')

        // Operators are in the admin tier, so they must see the SAME overview --
        // not a 404, which is what a non-tier caller gets (OVERVIEW-007).
        expect(response.status()).toBe(200)
        decodeOrThrow(adminOverviewResponseSchema)(await response.json())
      })

      await test.step('ADMIN-DASHBOARD-OVERVIEW-044: the read-only operator lands on Welcome with no assistant, which the admin meets beside what needs attention on a wide screen and not on a phone', async () => {
        // Same boot, the operator still signed in from the step above.
        await page.goto('/_admin')
        await expect(page.getByRole('heading', { level: 1 })).toHaveText('Overview')
        await expect(attentionRegion(page)).toBeVisible()
        await expect(page.getByTestId('welcome-composer')).toHaveCount(0)

        await signIn({ email: ADMIN.email, password: ADMIN.password })
        await page.goto('/_admin')
        await expect(page.getByTestId('welcome-composer')).toBeVisible()
        const desktop = page.viewportSize()
        await page.setViewportSize({ width: 390, height: 844 })
        await expect(page.getByTestId('welcome-composer')).toBeHidden()
        await expect(attentionRegion(page)).toBeVisible()
        if (desktop !== null) await page.setViewportSize(desktop)
      })

      await test.step('ADMIN-DASHBOARD-OVERVIEW-011: the `operator` alias holds for this app, but an app declaring the name keeps its own meaning', async () => {
        // This app never declares `operator`, so the legacy alias is the only
        // reading available — a user promoted to that role is admitted.
        const legacyOp = await signUp({
          email: 'legacy-operator@example.com',
          password: 'OperatorPass123!',
          name: 'Legacy Operator',
        })
        await signIn({ email: ADMIN.email, password: ADMIN.password })
        await adminSetRole(legacyOp.user.id, 'operator')
        await signIn({ email: 'legacy-operator@example.com', password: 'OperatorPass123!' })
        expect((await page.request.get('/api/admin/overview')).status()).toBe(200)

        // The same name, DECLARED as the app's lowest role (with `engineer`
        // holding the top slot so the implicit top-role rule cannot rescue it),
        // means what the app says it means: no dashboard, 404 per S1.
        await startServerWithSchema(
          {
            ...buildOverviewApp(),
            auth: {
              strategies: [{ type: 'emailAndPassword' }] as const,
              roles: [
                { name: 'engineer', level: 80 },
                { name: 'operator', level: 10 },
              ],
            },
          },
          { adminBootstrap: ADMIN }
        )
        const declaredOp = await signUp({
          email: 'declared-operator@example.com',
          password: 'OperatorPass123!',
          name: 'Declared Operator',
        })
        await signIn({ email: ADMIN.email, password: ADMIN.password })
        await adminSetRole(declaredOp.user.id, 'operator')
        await signIn({ email: 'declared-operator@example.com', password: 'OperatorPass123!' })
        expect((await page.request.get('/api/admin/overview')).status()).toBe(404)
      })

      // Final phase — reboot on SQLite (the zero-config default engine). Placed
      // last because it replaces the server and its database. `eachDialect` is
      // deliberately not used: parameterizing this whole workflow would double a
      // UI-heavy regression's runtime, and only the record count is dialect-
      // sensitive here.
      await test.step('ADMIN-DASHBOARD-OVERVIEW-010: records.total counts live rows on SQLite too, not 0', async () => {
        await startServerWithSchema(buildOverviewApp(), {
          adminBootstrap: ADMIN,
          databaseEngine: 'sqlite',
        })
        await signIn({ email: ADMIN.email, password: ADMIN.password })

        const created = await page.request.post('/api/tables/contacts/records', {
          data: { name: 'Dana Diaz' },
        })
        expect([200, 201]).toContain(created.status())

        // The records API is the independent witness that the write landed.
        const list = await page.request.get('/api/tables/contacts/records')
        expect((await list.json()).pagination.total).toBe(1)

        const body = decodeOrThrow(adminOverviewResponseSchema)(
          await (await page.request.get('/api/admin/overview')).json()
        )
        expect(body.records.total).toBe(1)
      })

      // LAST: the only boot in this workflow onto an app that DECLARES an
      // agent. Every step above ran on an agent-less app with a provider
      // configured and already met the composer, through the built-in System
      // Agent; declaring an agent keeps it.
      await test.step('ADMIN-DASHBOARD-OVERVIEW-023: an app that declares an agent, on a host that can run one, is offered the composer too', async () => {
        await startServerWithSchema(buildAiApp(), { adminBootstrap: ADMIN })
        await signIn({ email: ADMIN.email, password: ADMIN.password })
        await page.goto('/_admin')

        await expect(page.getByTestId('welcome-composer')).toBeVisible()
        await expect(page.locator('[data-island="ai-chat"]')).toHaveCount(1)
        await expect(page.getByTestId('welcome-search-hero')).toHaveCount(0)
      })

      await test.step('ADMIN-DASHBOARD-OVERVIEW-033: the composer is bound to the built-in System Agent', async () => {
        await expect(
          page.getByTestId('welcome-composer').locator('[data-island="ai-chat"]')
        ).toHaveAttribute('data-agent', 'system')
      })

      await test.step('ADMIN-DASHBOARD-OVERVIEW-034: the Agents tile counts the built-in System Agent', async () => {
        await expect(
          page.getByTestId('welcome-counts').getByTestId('welcome-tile-agents')
        ).toContainText('+ 1 built-in')
      })

      await test.step('ADMIN-DASHBOARD-OVERVIEW-049: the Instance card reads Healthy, how long the instance has been up, the version linking to the Changelog, its database, its file storage and its AI provider', async () => {
        const overview = await expectRawAttention(page.request)
        await page.goto('/_admin')
        await expectInstanceCard(page, overview)
        await expect(instanceCard(page).getByTestId('welcome-instance-health')).toHaveText(
          'Healthy'
        )
        await expect(instanceRow(page, 'ai')).toContainText(String(overview['aiProvider']))
      })

      await test.step('ADMIN-DASHBOARD-OVERVIEW-024: the greeting names the operator, with no unresolved bracket from the optional segment', async () => {
        await page.goto('/_admin')
        await expect(consoleGreeting(page)).toContainText(`Welcome, ${ADMIN.name}`)
        await expect(page.getByRole('heading', { level: 1 })).toHaveCount(1)
        await expect(page.getByTestId('welcome-greeting')).not.toContainText('[')
        await expect(page.getByTestId('welcome-greeting')).not.toContainText(']')
      })

      await test.step('ADMIN-DASHBOARD-OVERVIEW-025: the greeting served with no JavaScript is a complete sentence naming nobody, and the same boot names the operator once the browser runs', async () => {
        const served = await page.request.get('/_admin')
        expect(served.status()).toBe(200)
        const html = await served.text()
        expect(html).toContain('Welcome')
        expect(html).not.toContain('Welcome,')
        expect(html).not.toContain(ADMIN.name)

        await page.goto('/_admin')
        await expect(consoleGreeting(page)).toContainText(`Welcome, ${ADMIN.name}`)
      })

      // -026 and -027 re-boot onto the attention app, last, for the same reason
      // -023 does: a reboot resets everything the steps above seeded. Both run
      // on one boot — the unbound-session request of -027 reaches the console
      // root exactly as it does on the overview app, since the Welcome record
      // is the console's own attention read on either.
      await test.step('ADMIN-DASHBOARD-OVERVIEW-026: behind a reverse proxy, the admin still lands on Welcome — the attention read reaches this server, not the public edge', async () => {
        await startServerWithSchema(buildAttentionApp(), {
          adminBootstrap: ADMIN,
          env: DECLARED_PROXY,
        })
        await signIn({ email: ADMIN.email, password: ADMIN.password })
        await page.goto('/_admin')
        const { origin } = new URL(page.url())

        const attention = await getBehindProxy(page, origin, '/api/admin/attention')
        expect(attention.status).toBe(200)
        expect(attention.body).toContain('"failedRuns"')

        const welcome = await getBehindProxy(page, origin, '/_admin')
        expect(welcome.status).toBe(200)
        expect(welcome.body).toContain('data-testid="welcome-greeting"')
        expect(welcome.body).toContain('aria-label="What needs you"')
        expect(welcome.body).toContain('aria-label="What this app declares"')
        expect(welcome.body).not.toContain('$record.failedRuns')
      })

      await test.step('ADMIN-DASHBOARD-OVERVIEW-027: when the Welcome record cannot be read, the console root is its own 404 — never the engine placeholder naming the embedded preset', async () => {
        await page.goto('/_admin')
        const { origin } = new URL(page.url())
        const unbound = await getBehindProxy(page, origin, '/_admin', {
          publicHost: new URL(origin).host,
          userAgent: 'Mozilla/5.0 (X11; Linux x86_64) SomeOtherBrowser/1.0',
        })
        expect(unbound.status).toBe(404)
        expect(unbound.body).not.toContain('data-testid="app-name-heading"')
        expect(unbound.body).not.toContain('sovrium-admin-dashboard')
        expect(unbound.body).not.toContain('Sovrium Native Admin Dashboard')

        await page.goto('/_admin')
        await expect(page.getByTestId('welcome-greeting')).toHaveCount(1)
      })

      // ── Story: ADMIN-DASHBOARD-OVERVIEW-REGRESSION-2 ──
      {
        // Consolidated workflow for the companion attention read. Kept SEPARATE
        // from ADMIN-DASHBOARD-OVERVIEW-REGRESSION deliberately, so a failure of this read does not
        // hide the page's own regression.
        //
        // Coverage map — every @spec test of the attention read:
        //   ADMIN-DASHBOARD-OVERVIEW-013 (flat envelope, no `degraded` when healthy) — cold-read step
        //   ADMIN-DASHBOARD-OVERVIEW-014 (`since` === config/version.startedAt, frozen) — anchor step
        //   ADMIN-DASHBOARD-OVERVIEW-015 (admin 200 + anonymous/member 404) — anti-enum step
        //   ADMIN-DASHBOARD-OVERVIEW-016 (event cell moves on a submission) — seed-and-reread step
        //   ADMIN-DASHBOARD-OVERVIEW-017 (state cell moves on a pause; zero ⟺ empty detail) — cold-read + pause steps
        //   ADMIN-DASHBOARD-OVERVIEW-018 (tile sub-lines agree with links + overview) — cross-check step
        //   ADMIN-DASHBOARD-OVERVIEW-040 (an unauthorized OAuth2 connection is not healthy and waits on the operator) — seeded-connections step, after the cross-check
        //   ADMIN-DASHBOARD-OVERVIEW-042 (a declared label names the waiting connection) — re-boot step after -041, same database
        //   ADMIN-DASHBOARD-OVERVIEW-035 (`bucketsSystem` counts the built-in bucket) — LAST step, on a local-store boot
        //   ADMIN-DASHBOARD-OVERVIEW-036 (the Buckets tile names the built-in bucket) — LAST step
        //   ADMIN-DASHBOARD-OVERVIEW-048 (uptime + one verdict per part) — a second step right after the facts one, same boot; the degraded half stays in the -048 @spec, whose three hosts this story does not reboot onto
        await test.step('ADMIN-DASHBOARD-OVERVIEW-REGRESSION-2: an admin reads the attention strip cold, watches one event and one state cell move, and confirms non-admins are refused — GIVEN: an admin signed in to the attention app', async () => {
          await startServerWithSchema(buildAttentionApp(), {
            freshDatabase: true,
            adminBootstrap: ADMIN,
          })
          await signIn({ email: ADMIN.email, password: ADMIN.password })
        })

        await test.step('WHEN/THEN: the cold read is a flat, undegraded envelope whose zero cells carry empty details (ADMIN-DASHBOARD-OVERVIEW-013 + ADMIN-DASHBOARD-OVERVIEW-017)', async () => {
          const cold = await expectAttentionRead(page.request)
          const nested = Object.values(cold).filter((v) => typeof v === 'object' && v !== null)
          expect(nested).toEqual([])
          expect(cold.degraded).toBeUndefined()
          expectEveryZeroCellHasAnEmptyDetail(cold)
        })

        await test.step('AND: `since` is the frozen process boot the version endpoint reports (ADMIN-DASHBOARD-OVERVIEW-014)', async () => {
          const attention = await expectAttentionRead(page.request)
          const version = decodeOrThrow(configVersionResponseSchema)(
            await (await page.request.get('/api/admin/config/version')).json()
          )
          expect(attention.since).toBe(version.startedAt)
          expect(Date.parse(attention.generatedAt)).toBeGreaterThanOrEqual(
            Date.parse(attention.since)
          )
        })

        await test.step('ADMIN-DASHBOARD-OVERVIEW-048: the overview read carries the instance health facts under the instance read names and values, and no address or key', async () => {
          const overview = await expectRawAttention(page.request)
          const instance = (await (
            await page.request.get('/api/admin/instance')
          ).json()) as Readonly<Record<string, unknown>>
          for (const key of ['version', 'bootedAt', 'database', 'storage', 'aiProvider']) {
            expect(overview[key], key).toEqual(instance[key])
          }
          expect(typeof overview['bootedAt']).toBe('string')
          expect(['postgresql', 'sqlite']).toContain(overview['database'])
          const facts = JSON.stringify(
            ['bootedAt', 'database', 'storage', 'aiProvider'].map((key) => overview[key])
          )
          expect(facts).not.toMatch(/:\/\/|postgres(ql)?:|@|key/i)
        })

        await test.step('ADMIN-DASHBOARD-OVERVIEW-048: the overview read says how long the instance has been up and judges its database and storage healthy, with no AI verdict on an app that calls no model', async () => {
          expectInstanceHealth(await expectRawAttention(page.request), { ai: 'absent' })
        })

        await test.step('AND: a submission moves the event cell and a pause moves the state cell (ADMIN-DASHBOARD-OVERVIEW-016 + ADMIN-DASHBOARD-OVERVIEW-017)', async () => {
          const submitted = await page.request.post('/api/forms/contact-form/submissions', {
            data: { message: 'Following up on the quote request from last week' },
          })
          expect([200, 201]).toContain(submitted.status())
          expect(
            (await page.request.post('/api/admin/automations/nightly-sync/pause')).status()
          ).toBe(200)

          const hot = await expectAttentionRead(page.request)
          expect(hot.recentSubmissions).toBe(1)
          expect(hot.recentSubmissionsDetail).toContain('Contact us')
          expect(hot.automationsPaused).toBe(1)
          expect(hot.automationsPausedDetail).toContain('Nightly CRM sync')
        })

        await test.step('AND: the tile sub-lines agree with the reads they summarise (ADMIN-DASHBOARD-OVERVIEW-018)', async () => {
          const attention = await expectAttentionRead(page.request)
          expect(attention.tableFields).toBe(3)
          expect(attention.automationsDisabled).toBe(1)

          const linksTotal = (await (await page.request.get('/api/admin/links')).json()).total
          expect(attention.linksConfig + attention.linksDb).toBe(linksTotal)

          const overview = decodeOrThrow(adminOverviewResponseSchema)(
            await (await page.request.get('/api/admin/overview')).json()
          )
          expect(attention.usersBanned).toBeLessThanOrEqual(overview.users.total)
        })

        await test.step('AND: an OAuth2 connection nobody has authorized is not healthy, and waits on the operator (ADMIN-DASHBOARD-OVERVIEW-040)', async () => {
          await seedUnauthorizedAndStaticConnections(executeQuery)
          await expectSeededConnectionStatuses(page.request)
          const overview = decodeOrThrow(adminOverviewResponseSchema)(
            await (await page.request.get('/api/admin/overview')).json()
          )
          expect(overview.connections.total).toBe(3)
          expect(overview.connections.healthy).toBe(2)
          const attention = await expectAttentionRead(page.request)
          expect(attention.tokensExpired).toBe(1)
          expect(attention.tokensExpiredDetail).toBe('google-drive · google')
        })

        await test.step('AND: a connection named after its provider is named once, as the Connections list names it (ADMIN-DASHBOARD-OVERVIEW-041)', async () => {
          await seedOAuthConnectionWithoutToken(executeQuery, {
            id: 'conn-crm-unauthorized',
            name: 'crm-mock',
            provider: 'crm-mock',
          })
          const labels = await connectionListLabels(page.request)
          expect(labels['crm-mock']).toEqual({ label: 'crm-mock', status: 'not-connected' })
          const attention = await expectAttentionRead(page.request)
          expect(attention.tokensExpired).toBe(2)
          expect(attention.tokensExpiredDetail).toBe(
            Object.values(labels)
              .filter((connection) => connection.status === 'not-connected')
              .map((connection) => connection.label)
              .join(' · ')
          )
          expect(attention.tokensExpiredDetail).not.toContain('crm-mock · crm-mock')
        })

        await test.step('AND: a connection declaring a label is named by it among the connections waiting on an operator (ADMIN-DASHBOARD-OVERVIEW-042)', async () => {
          // Re-boot onto the same database with one more declared connection,
          // labelled "HubSpot CRM" and never authorized: the restart is what
          // declares it, and the seeded `crm-mock` stays as the unlabelled one.
          await startServerWithSchema(buildLabelledConnectionApp(), { adminBootstrap: ADMIN })
          await signIn({ email: ADMIN.email, password: ADMIN.password })
          const labels = await connectionListLabels(page.request)
          expect(labels['hubspot']).toEqual({ label: 'HubSpot CRM', status: 'not-connected' })
          const attention = await expectAttentionRead(page.request)
          expect(attention.tokensExpiredDetail).toBe(
            Object.values(labels)
              .filter((connection) => connection.status === 'not-connected')
              .map((connection) => connection.label)
              .join(' · ')
          )
          expect(attention.tokensExpiredDetail).toContain('HubSpot CRM')
          expect(attention.tokensExpiredDetail).not.toMatch(/\bhubspot\b/)
        })

        await test.step('AND: an anonymous and a member caller are both answered 404 (ADMIN-DASHBOARD-OVERVIEW-015)', async () => {
          await signOut()
          expect((await page.request.get('/api/admin/attention')).status()).toBe(404)

          await createAuthenticatedMember({
            email: 'member@example.com',
            password: 'MemberPass123!',
            name: 'App Member',
          })
          expect((await page.request.get('/api/admin/attention')).status()).toBe(404)
        })

        // LAST, back as the admin: the built-in system bucket joins the declared
        // counts. Last so that a failure here hides none of the steps above.
        await test.step('AND: the attention read and the Buckets tile count the built-in system bucket (ADMIN-DASHBOARD-OVERVIEW-035 + ADMIN-DASHBOARD-OVERVIEW-036)', async () => {
          // The workflow's own app plus one bucket: a reboot onto the SAME
          // database must not drop the attention app's columns.
          await startServerWithSchema(
            { ...buildAttentionApp(), buckets: [{ name: 'documents' }] },
            { adminBootstrap: ADMIN, ...(await localStorageHost()) }
          )
          await signIn({ email: ADMIN.email, password: ADMIN.password })
          expect(await readBucketsSystem(page.request)).toBe(1)
          await page.goto('/_admin')
          await expect(
            page.getByTestId('welcome-counts').getByTestId('welcome-tile-buckets')
          ).toContainText('1 local · 0 on S3 · + 1 built-in')
        })
      }

      // ── Story: ADMIN-DASHBOARD-OVERVIEW-REGRESSION-3 ──
      {
        let overviewTag: string | undefined

        await test.step('ADMIN-DASHBOARD-OVERVIEW-REGRESSION-3: an admin opens Welcome for three reads, revalidates the overview until a record moves it, sees the sibling reads revalidate, and non-admins replaying the tag get 404 — Setup: boot the overview app and sign the admin in', async () => {
          await startServerWithSchema(buildOverviewApp(), {
            freshDatabase: true,
            adminBootstrap: ADMIN,
          })
          await signIn({ email: ADMIN.email, password: ADMIN.password })
        })

        await test.step('ADMIN-DASHBOARD-OVERVIEW-032: Welcome costs one request per read behind its drawn tiles, and none for an undeclared one', async () => {
          const reads = new Map<string, number>()
          page.on('request', (req) => {
            const { pathname } = new URL(req.url())
            if (req.method() === 'GET' && WELCOME_TILE_READS.has(pathname)) {
              reads.set(pathname, (reads.get(pathname) ?? 0) + 1)
            }
          })
          await page.goto('/_admin')
          const counts = page.getByTestId('welcome-counts')
          await waitForWelcomeTiles(page)
          await expect(counts.locator('[data-island][data-island-ready]')).toHaveCount(5)
          await expect(
            counts.getByTestId('welcome-tile-tables').locator('[data-role="kpi-value"]')
          ).toHaveText('1')
          expect(Object.fromEntries(reads)).toEqual({
            '/api/admin/config/reflection': 1,
            '/api/admin/overview': 1,
            '/api/admin/roles': 1,
          })
        })

        await test.step('ADMIN-DASHBOARD-OVERVIEW-028: the overview carries a private, no-cache ETag and revalidates to 304', async () => {
          const first = await page.request.get('/api/admin/overview')
          expect(first.status()).toBe(200)
          overviewTag = first.headers()['etag']
          expect(overviewTag).toMatch(/^(W\/)?"[^"]+"$/)
          expect(first.headers()['cache-control'] ?? '').toContain('private')
          const revalidated = await page.request.get('/api/admin/overview', {
            headers: { 'If-None-Match': overviewTag! },
          })
          expect(revalidated.status()).toBe(304)
          const mismatched = await page.request.get('/api/admin/overview', {
            headers: { 'If-None-Match': '"not-the-current-tag"' },
          })
          expect(mismatched.status()).toBe(200)
        })

        await test.step('ADMIN-DASHBOARD-OVERVIEW-031: config/reflection, links and roles revalidate to 304', async () => {
          for (const endpoint of [
            '/api/admin/config/reflection',
            '/api/admin/links',
            '/api/admin/roles',
          ]) {
            const first = await page.request.get(endpoint)
            const etag = first.headers()['etag']
            expect(etag, endpoint).toBeTruthy()
            const revalidated = await page.request.get(endpoint, {
              headers: { 'If-None-Match': etag! },
            })
            expect(revalidated.status(), endpoint).toBe(304)
          }
        })

        await test.step('ADMIN-DASHBOARD-OVERVIEW-030: an anonymous caller and a member replaying the admin tag get 404', async () => {
          await signOut()
          const anonymous = await page.request.get('/api/admin/overview', {
            headers: { 'If-None-Match': overviewTag! },
          })
          expect(anonymous.status()).toBe(404)
          await createAuthenticatedMember({
            email: 'member@example.com',
            password: 'MemberPass123!',
            name: 'App Member',
          })
          const member = await page.request.get('/api/admin/overview', {
            headers: { 'If-None-Match': overviewTag! },
          })
          expect(member.status()).toBe(404)
        })

        await test.step('ADMIN-DASHBOARD-OVERVIEW-029: a new record turns the old overview tag into a 200 with the moved count', async () => {
          await signOut()
          await signIn({ email: ADMIN.email, password: ADMIN.password })
          const created = await page.request.post('/api/tables/contacts/records', {
            data: { name: 'Alice Anderson' },
          })
          expect([200, 201]).toContain(created.status())
          const after = await page.request.get('/api/admin/overview', {
            headers: { 'If-None-Match': overviewTag! },
          })
          expect(after.status()).toBe(200)
          expect(decodeOrThrow(adminOverviewResponseSchema)(await after.json()).records.total).toBe(
            1
          )
          expect(after.headers()['etag']).not.toBe(overviewTag)
        })
      }

      // ── Story: ADMIN-DASHBOARD-OVERVIEW-REGRESSION-4 ──
      {
        await test.step('ADMIN-DASHBOARD-OVERVIEW-REGRESSION-4: an admin reads that nothing needs attention on a quiet instance, watches items appear and lead to their page, and a failed run toned — Setup: boot the overview app fresh, sign the admin in, and open Welcome', async () => {
          await startServerWithSchema(buildOverviewApp(), {
            freshDatabase: true,
            adminBootstrap: ADMIN,
          })
          await signIn({ email: ADMIN.email, password: ADMIN.password })
          await page.goto('/_admin')
        })

        await test.step('ADMIN-DASHBOARD-OVERVIEW-021: the submissions item appears once a submission arrives, naming its form', async () => {
          const item = attentionRegion(page).getByTestId('welcome-pulse-recentSubmissions')
          await expect(item).toHaveCount(0)
          await expectContactSubmission(page.request)
          await page.reload()
          await expect(pulseValue(item)).toHaveText('1')
          await expect(pulseDetail(item)).toContainText('Contact us')
        })

        await test.step('ADMIN-DASHBOARD-OVERVIEW-020: the section lists exactly the items above zero, each leading to its page', async () => {
          await expectInvitationSent(page.request, 'chloe.martin@example.com')
          await page.reload()
          const body = await expectRawAttention(page.request)
          const expected = itemsAboveZero(body)
          expect(expected.map((item) => item.key)).toEqual(
            expect.arrayContaining(['invitationsPending', 'recentSubmissions'])
          )
          await expect(attentionRegion(page).getByTestId('welcome-attention-count')).toHaveText(
            String(body['attentionItems'])
          )
          await expect(drawnAttentionItems(page)).toHaveCount(expected.length)
          for (const item of expected) {
            await expectAttentionRow(page, item, body)
          }
        })

        await test.step('ADMIN-DASHBOARD-OVERVIEW-039: the attention read counts its items and reports the findings the organisation read reports', async () => {
          const body = await expectRawAttention(page.request)
          expect(body['attentionItems']).toBe(itemsAboveZero(body).length)
          const graph = (await (
            await page.request.get('/api/admin/organisation/graph')
          ).json()) as {
            readonly findingsCount: number
          }
          expect(body['findingsCount']).toBe(graph.findingsCount)
          expect(body['findingsDetail'] === '').toBe(graph.findingsCount === 0)
        })

        await test.step('ADMIN-DASHBOARD-OVERVIEW-038: a quiet instance reads one line saying nothing needs attention, until its first figure moves', async () => {
          await startServerWithSchema(buildQuietApp(), {
            freshDatabase: true,
            adminBootstrap: ADMIN,
          })
          await signIn({ email: ADMIN.email, password: ADMIN.password })
          await page.goto('/_admin')
          const main = page.getByRole('main')
          const quiet = main.getByText('Nothing needs attention right now.', { exact: true })
          await expect(quiet).toHaveCount(1)
          await expect(main.getByTestId('welcome-attention')).toHaveCount(0)
          await expect(drawnAttentionItems(page)).toHaveCount(0)
          expect((await expectRawAttention(page.request))['attentionItems']).toBe(0)
          await expectInvitationSent(page.request, 'chloe.martin@example.com')
          await page.reload()
          await expect(quiet).toHaveCount(0)
          await expect(drawnAttentionItems(page)).toHaveCount(1)
        })

        await test.step('ADMIN-DASHBOARD-OVERVIEW-022: a failed run is toned, the submission beside it is not, and a damage figure at zero draws nothing', async () => {
          await startServerWithSchema(buildFailingRunApp(), {
            freshDatabase: true,
            adminBootstrap: ADMIN,
          })
          await signIn({ email: ADMIN.email, password: ADMIN.password })
          const fired = await page.request.post('/api/automations/always-fails/webhook', {
            data: { reason: 'the overview regression needs one real failure' },
          })
          expect(fired.status()).toBe(500)
          await expect(async () => {
            expect((await expectAttentionRead(page.request)).failedRuns).toBe(1)
          }).toPass({ timeout: 10_000 })
          await expectContactSubmission(page.request)
          await page.goto('/_admin')
          const failed = pulseValue(attentionRegion(page).getByTestId('welcome-pulse-failedRuns'))
          await expect(failed).toHaveCount(1)
          await expect.poll(async () => paintsErrorInk(failed)).toBe(true)
          const submissions = pulseValue(
            attentionRegion(page).getByTestId('welcome-pulse-recentSubmissions')
          )
          await expect(submissions).toHaveCount(1)
          await expect.poll(async () => paintsErrorInk(submissions)).toBe(false)
          await expect(
            attentionRegion(page).getByTestId('welcome-pulse-variablesUnset')
          ).toHaveCount(0)
        })

        await test.step('ADMIN-DASHBOARD-OVERVIEW-043: the headline figures read the overview roll-up, each with its line, and no files figure without a bucket', async () => {
          // Same boot and page as the step above: one failed run, one submission.
          const overview = decodeOrThrow(adminOverviewResponseSchema)(
            await (await page.request.get('/api/admin/overview')).json()
          )
          expect(overview.runs.recent).toBeGreaterThan(0)
          const figures = page.getByTestId('welcome-figures')
          await expect(figures.locator('[data-testid^="welcome-figure-"]')).toHaveCount(2)
          await expect(figures.getByTestId('welcome-figure-storage')).toHaveCount(0)
          await expect(figures.getByTestId('welcome-figure-accounts')).toHaveCount(0)
          const runs = figures.getByTestId('welcome-figure-runs')
          await expect(runs.locator('[data-role="kpi-value"]')).toHaveText(
            String(overview.runs.recent)
          )
          await expect(runs).toContainText('1 failed since your app started')
          const submissions = figures.getByTestId('welcome-figure-submissions')
          await expect(submissions.locator('[data-role="kpi-value"]')).toHaveText(
            String(overview.submissions.total)
          )
          await expect(submissions).toContainText('1 since your app started')
        })

        await test.step('ADMIN-DASHBOARD-OVERVIEW-046: under the headline figures, a 7-day runs chart reads the overview top-level points, and an app declaring no automation draws none', async () => {
          // Same boot as the two steps above: one failed run today.
          const read = page.waitForRequest(
            (request) =>
              new URL(request.url()).pathname === '/api/admin/automations/overview' &&
              new URL(request.url()).searchParams.get('period') === '7d'
          )
          await page.goto('/_admin')
          await waitForIslandReady(page, RUNS_CHART_ISLAND)
          await read
          const chart = page.getByTestId('welcome-runs-chart')
          await expect(chart).toBeVisible()
          await expect(chart).toHaveAttribute('aria-label', 'Runs, last 7 days')
          const figuresBox = await page.getByTestId('welcome-figures').boundingBox()
          const chartBox = await chart.boundingBox()
          expect(chartBox?.y ?? -Infinity).toBeGreaterThan(figuresBox?.y ?? Infinity)
          const bars = chart.locator('svg rect[data-bar-key]')
          await expect.poll(() => bars.count()).toBeGreaterThanOrEqual(7)
          expect(await bars.count()).toBeLessThanOrEqual(16)
          const heights = await bars.evaluateAll((elements) =>
            elements.map((element) => Number(element.getAttribute('height') ?? '0'))
          )
          expect(Math.max(...heights)).toBeGreaterThan(0)

          // The same database under an app declaring no automation: no chart.
          await startServerWithSchema(buildOneBucketApp(), {
            adminBootstrap: ADMIN,
            ...(await localStorageHost()),
          })
          await signIn({ email: ADMIN.email, password: ADMIN.password })
          await page.goto('/_admin')
          await expect(page.getByTestId('welcome-figures')).toBeVisible()
          await expect(page.getByTestId('welcome-runs-chart')).toHaveCount(0)
          await expect(page.getByTestId('welcome-figure-runs')).toHaveCount(0)
        })
      }

      await test.step('ADMIN-DASHBOARD-OVERVIEW-045: the attention details read in the operator’s console language', async () => {
        await startServerWithSchema(buildBilingualAttentionApp(), {
          adminBootstrap: ADMIN,
          freshDatabase: true,
        })
        await signIn({ email: ADMIN.email, password: ADMIN.password })
        await expectInvitationSent(page.request, 'chloe.martin@example.com')
        const graph = (await (await page.request.get('/api/admin/organisation/graph')).json()) as {
          readonly findingsCount: number
          readonly findingsBySeverity: Readonly<Record<'critical' | 'warning' | 'notice', number>>
        }
        expect(graph.findingsCount).toBeGreaterThan(0)
        const english = await expectRawAttention(page.request)
        expect(english['invitationsPendingDetail']).toBe('oldest today')
        expect(english['findingsDetail']).toBe(findingsDetailIn('en', graph.findingsBySeverity))
        expect(
          (
            await page.request.post('/api/auth/update-user', { data: { language: 'fr-FR' } })
          ).status()
        ).toBe(200)
        const french = await expectRawAttention(page.request)
        expect(french['invitationsPendingDetail']).toBe('la plus ancienne est d’aujourd’hui')
        expect(french['findingsDetail']).toBe(findingsDetailIn('fr', graph.findingsBySeverity))
        await page.goto('/_admin')
        const region = page.getByRole('region', {
          name: 'Ce qui t’attend',
          exact: true,
        })
        await expect(region.getByTestId('welcome-pulse-invitationsPending')).toContainText(
          'la plus ancienne est d’aujourd’hui'
        )
        await expect(region).not.toContainText('oldest')
      })

      await test.step('ADMIN-DASHBOARD-OVERVIEW-047: the French assistant’s longest suggestion wraps inside its card', async () => {
        await expectFrenchSuggestionInsideCard(page)
      })
    }
  )

  // ==========================================================================
  // The companion attention read — GET /api/admin/attention
  //
  // ==========================================================================

  test(
    'ADMIN-DASHBOARD-OVERVIEW-013: GET /api/admin/attention returns a FLAT attention envelope for an admin',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: an admin signed in to an app with a table, a form and three
      // automations — enough for every cell and sub-line to have a real source.
      await startServerWithSchema(buildAttentionApp(), { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: the admin reads the attention endpoint.
      const response = await page.request.get('/api/admin/attention')

      // THEN: 200 with a body that parses cleanly against the canonical schema.
      expect(response.status()).toBe(200)
      const parsed = decodeOrThrow(adminAttentionResponseSchema)(await response.json())

      // AND: the body is FLAT. This is the load-bearing assertion of the whole
      // endpoint, not a style check. The consumer is a declarative page binding
      // `$record.<key>`, and a `$record.` path cannot reach into a nested
      // object — so a grouped `{ failedRuns: { count, detail } }` would decode
      // perfectly here and then render an empty strip with no error anywhere in
      // the stack. Assert the shape so that failure mode lands in this spec.
      const nestedKeys = Object.entries(parsed)
        .filter(([, value]) => typeof value === 'object' && value !== null)
        .map(([key]) => key)
      expect(nestedKeys).toEqual([])

      // AND: both timestamps are real ISO 8601 instants (the schema pins the
      // format; this pins that they parse to actual dates).
      expect(new Date(parsed.since).toString()).not.toBe('Invalid Date')
      expect(new Date(parsed.generatedAt).toString()).not.toBe('Invalid Date')

      // AND: a healthy instance carries NO `degraded` key. Absence is the only
      // healthy spelling — present always means at least one source could not
      // be read, so a key here would mean these figures are fallbacks.
      expect(parsed.degraded).toBeUndefined()
    }
  )

  test(
    'ADMIN-DASHBOARD-OVERVIEW-014: `since` is the process boot, frozen; `generatedAt` is per-request',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: an admin signed in to the attention app.
      await startServerWithSchema(buildAttentionApp(), { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: the admin reads the attention endpoint and the version endpoint.
      const first = await expectAttentionRead(page.request)
      const version = decodeOrThrow(configVersionResponseSchema)(
        await (await page.request.get('/api/admin/config/version')).json()
      )

      // THEN: `since` is BYTE-IDENTICAL to the process-boot timestamp the
      // version endpoint already reports. Not merely close, not merely the same
      // second — the same string, because both must read the one frozen
      // constant. A `new Date().toISOString()` computed per request would pass a
      // tolerance check and fail this one, which is the point.
      expect(first.since).toBe(version.startedAt)

      // WHEN: a second read happens a full second later.
      await page.waitForTimeout(1100)
      const second = await expectAttentionRead(page.request)

      // THEN: `since` has NOT moved — it timestamps the process, not the read.
      expect(second.since).toBe(first.since)

      // AND: `generatedAt` HAS moved — it timestamps the read, not the process.
      // The deliberate wait is what makes this assertion real: without it the
      // two reads could share a millisecond and the test would pass against an
      // implementation that froze `generatedAt` at module load too.
      expect(Date.parse(second.generatedAt)).toBeGreaterThan(Date.parse(first.generatedAt))

      // AND: a report is never generated before the process that generates it.
      expect(Date.parse(first.generatedAt)).toBeGreaterThanOrEqual(Date.parse(first.since))
    }
  )

  test(
    'ADMIN-DASHBOARD-OVERVIEW-015: an admin is served 200 while anonymous and member callers get 404 (anti-enumeration, S1)',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn, signOut, createAuthenticatedMember }) => {
      // GIVEN: an app with auth enabled and an admin bootstrapped.
      await startServerWithSchema(buildAttentionApp(), { adminBootstrap: ADMIN })

      // WHEN: an ADMIN calls the endpoint.
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      const adminResponse = await page.request.get('/api/admin/attention')

      // THEN: 200. This positive control is load-bearing rather than
      // decorative: every caller 404s on a route that does not exist, so
      // WITHOUT this assertion the two 404s below are satisfied by the endpoint
      // simply being absent, and would hold with the guard wired wrongly. The 200 is
      // what makes those 404s mean "the guard refused you".
      expect(adminResponse.status()).toBe(200)

      // WHEN: an unauthenticated caller hits the same endpoint (defensive
      // sign-out to prevent session bleed across server restarts).
      await signOut()
      const unauthResponse = await page.request.get('/api/admin/attention')

      // THEN: 404, never 401/403 — anti-enumeration forbids leaking the admin
      // route surface to non-admins.
      expect(unauthResponse.status()).toBe(404)

      // WHEN: a signed-in member — the default non-admin role — tries it.
      await createAuthenticatedMember({
        email: 'member@example.com',
        password: 'MemberPass123!',
        name: 'App Member',
      })
      const memberResponse = await page.request.get('/api/admin/attention')

      // THEN: 404 — indistinguishable from the anonymous answer above.
      expect(memberResponse.status()).toBe(404)
    }
  )

  test(
    'ADMIN-DASHBOARD-OVERVIEW-016: the EVENT cells are windowed by `since` and move with real data, naming the form that received it by its title',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: an admin signed in to a freshly booted app — nothing has
      // happened since `since`, because `since` IS this boot.
      await startServerWithSchema(buildAttentionApp(), { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      const cold = await expectAttentionRead(page.request)

      // THEN: both event cells are cold, each with an empty detail — there are
      // no subjects to name.
      expect(cold.recentSubmissions).toBe(0)
      expect(cold.recentSubmissionsDetail).toBe('')
      expect(cold.failedRuns).toBe(0)
      expect(cold.failedRunsDetail).toBe('')

      // WHEN: one real submission arrives at the contact form.
      const submitted = await page.request.post('/api/forms/contact-form/submissions', {
        data: { message: 'The quote request never reached us — can you check?' },
      })
      expect([200, 201]).toContain(submitted.status())

      // THEN: the event cell counts it.
      const hot = await expectAttentionRead(page.request)
      expect(hot.recentSubmissions).toBe(1)

      // AND: its detail NAMES the receiving form. A non-zero cell must name at
      // least one subject — the strip renders this line under the number, and a
      // count with nothing under it tells the operator where to look precisely
      // nothing.
      expect(hot.recentSubmissionsDetail).not.toBe('')
      // ...by the name the Submissions page gives it — its title — never by the
      // slug an operator never reads anywhere else in the console.
      expect(hot.recentSubmissionsDetail).toContain('Contact us')
      expect(hot.recentSubmissionsDetail).not.toContain('contact-form')

      // AND: the window anchor did not move because data arrived.
      expect(hot.since).toBe(cold.since)
    }
  )

  test(
    'ADMIN-DASHBOARD-OVERVIEW-017: the STATE cells report what is true now, name an automation by its label, and a zero always carries an empty detail',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: an admin signed in to the attention app.
      await startServerWithSchema(buildAttentionApp(), { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      const cold = await expectAttentionRead(page.request)

      // THEN: on a quiet instance every one of the six cells satisfies the
      // pairing contract — count 0 ⟺ detail ''. Asserted across ALL SIX rather
      // than a sample, because the page decides whether to reserve the
      // sub-line's row from this and a single unpaired cell shifts the strip.
      expectEveryZeroCellHasAnEmptyDetail(cold)

      // AND: the app declares no required-but-unset variable and no connection,
      // so those state cells are genuinely at rest — not merely unimplemented.
      expect(cold.variablesUnset).toBe(0)
      expect(cold.tokensExpired).toBe(0)
      expect(cold.automationsPaused).toBe(0)

      // WHEN: the operator pauses an automation — a STATE change, not an event.
      const paused = await page.request.post('/api/admin/automations/nightly-sync/pause')
      expect(paused.status()).toBe(200)

      // THEN: the state cell reports the new truth, and names the automation
      // the way the Runs page does — by its label, never its slug.
      const hot = await expectAttentionRead(page.request)
      expect(hot.automationsPaused).toBe(1)
      expect(hot.automationsPausedDetail).toContain('Nightly CRM sync')
      expect(hot.automationsPausedDetail).not.toContain('nightly-sync')

      // AND: `automationsPaused` is ONE key serving both the sixth pulse cell
      // and the Automations tile sub-line. Two keys computed from the same
      // reduction is two chances to disagree on one screen, so the contract is
      // that there is only one — and the disabled count stays independent of it.
      expect(hot.automationsDisabled).toBe(1)
      expect(hot.automationsPaused).not.toBe(hot.automationsDisabled + 1)

      // AND: no detail leaks a value or a secret (S4). The variables cell names
      // variable NAMES only; here it is empty, and the assertion that matters is
      // that nothing in the strip carries the form body posted above.
      expect(hot.variablesUnsetDetail).toBe('')
      expect(JSON.stringify(hot)).not.toContain('AdminPass123!')
    }
  )

  test(
    'ADMIN-DASHBOARD-OVERVIEW-018: the tile sub-line counts are config-derived and agree with the reads they summarise',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: an admin signed in to an app whose config is known exactly — one
      // table of three fields, three automations of which one is disabled.
      await startServerWithSchema(buildAttentionApp(), { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: the admin reads the attention endpoint, alongside the two reads
      // that independently own the figures its sub-lines summarise.
      const attention = await expectAttentionRead(page.request)

      // THEN: the config-derived sub-lines equal what the app declares. These
      // are reductions over `app.tables[]` / `app.automations[]` that the config
      // layer cannot perform, which is the reason this endpoint exists at all.
      expect(attention.tableFields).toBe(3)
      expect(attention.automationsDisabled).toBe(1)

      // AND: at most one System Agent exists, so the sub-line is 0 or 1.
      expect(attention.agentsSystem).toBeLessThanOrEqual(1)
      expect(attention.agentsSystem).toBeGreaterThanOrEqual(0)

      // AND: the Links sub-line PARTITIONS the links catalog — a link is either
      // config-declared or stored, never both and never neither. Cross-checked
      // against the endpoint that owns the total, so a double-count or a dropped
      // source shows up here rather than as a plausible-looking wrong number.
      const linksTotal = (await (await page.request.get('/api/admin/links')).json()).total
      expect(attention.linksConfig + attention.linksDb).toBe(linksTotal)

      // AND: the Users sub-line is a SUBSET of the user count its own tile shows
      // — a banned user is still a user.
      const overview = decodeOrThrow(adminOverviewResponseSchema)(
        await (await page.request.get('/api/admin/overview')).json()
      )
      expect(attention.usersBanned).toBeLessThanOrEqual(overview.users.total)

      // AND: the storage sub-lines partition the buckets the app declares (none
      // here), so neither provider count can be invented.
      expect(attention.bucketsS3 + attention.bucketsLocal).toBe(0)
    }
  )

  // ==========================================================================
  // Conditional reads behind the Welcome tiles (-028 .. -032)
  //
  // The nine head counts are `kpi` islands over four reads: config/reflection,
  // links, overview and roles. Each read carries an ETag and a private,
  // no-cache Cache-Control, so the browser revalidates it for free, and the
  // page shares one query cache between its islands, so nine tiles cost four
  // requests. The tag is compared AFTER the admin-tier guard: a replayed tag
  // never turns the S1 404 into a 304.
  //
  // Every 304 is paired with a request carrying a different tag that answers
  // 200: the control proving the admin session survived the extra header,
  // since a non-admin request is a 404 here.
  // ==========================================================================
  test(
    'ADMIN-DASHBOARD-OVERVIEW-028: GET /api/admin/overview answers an admin 200 with an ETag, Cache-Control private, no-cache and Vary Cookie, Authorization; sent back in If-None-Match the same tag answers 304 with an empty body, while a different tag answers 200 with the roll-up',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: an admin signed in to the overview app
      await startServerWithSchema(buildOverviewApp(), { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: the admin reads the roll-up
      const first = await page.request.get('/api/admin/overview')

      // THEN: a 200 carrying a validator, private and never reused unasked
      expect(first.status()).toBe(200)
      const etag = first.headers()['etag']
      expect(etag, 'the overview must carry an ETag').toMatch(/^(W\/)?"[^"]+"$/)
      const cacheControl = first.headers()['cache-control'] ?? ''
      expect(cacheControl).toContain('private')
      expect(cacheControl).toContain('no-cache')
      expect(cacheControl).not.toContain('public')
      const vary = (first.headers()['vary'] ?? '').toLowerCase()
      expect(vary).toContain('cookie')
      expect(vary).toContain('authorization')

      // WHEN: the same read is revalidated with that tag
      const revalidated = await page.request.get('/api/admin/overview', {
        headers: { 'If-None-Match': etag! },
      })

      // THEN: nothing moved, so the answer is a 304 with no body
      expect(revalidated.status()).toBe(304)
      expect(await revalidated.body()).toHaveLength(0)

      // AND (control): a different tag answers 200 with a parseable roll-up
      const mismatched = await page.request.get('/api/admin/overview', {
        headers: { 'If-None-Match': '"not-the-current-tag"' },
      })
      expect(mismatched.status()).toBe(200)
      decodeOrThrow(adminOverviewResponseSchema)(await mismatched.json())
    }
  )

  test(
    'ADMIN-DASHBOARD-OVERVIEW-029: once a record is added, the tag an admin read before it answers 200 with the new records.total and a new ETag, never 304',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: an admin holding the tag of a cold roll-up (no records yet)
      await startServerWithSchema(buildOverviewApp(), { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      const cold = await page.request.get('/api/admin/overview')
      const staleTag = cold.headers()['etag']
      expect(staleTag, 'the cold read must carry an ETag').toBeTruthy()
      expect(decodeOrThrow(adminOverviewResponseSchema)(await cold.json()).records.total).toBe(0)

      // WHEN: a contact is added, then the roll-up is revalidated with the old tag
      const created = await page.request.post('/api/tables/contacts/records', {
        data: { name: 'Alice Anderson' },
      })
      expect([200, 201]).toContain(created.status())
      const after = await page.request.get('/api/admin/overview', {
        headers: { 'If-None-Match': staleTag! },
      })

      // THEN: a full 200 with the moved count — a 304 would leave the Records
      // tile at 0 — and a new tag to revalidate with next
      expect(after.status()).toBe(200)
      expect(decodeOrThrow(adminOverviewResponseSchema)(await after.json()).records.total).toBe(1)
      expect(after.headers()['etag']).toBeTruthy()
      expect(after.headers()['etag']).not.toBe(staleTag)
    }
  )

  test(
    'ADMIN-DASHBOARD-OVERVIEW-030: an anonymous caller and a member replaying an admin valid overview ETag both receive 404, never 304',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn, signOut, createAuthenticatedMember }) => {
      // GIVEN: an admin has read the roll-up and holds its tag
      await startServerWithSchema(buildOverviewApp(), { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      const adminRead = await page.request.get('/api/admin/overview')
      const adminTag = adminRead.headers()['etag']
      expect(adminTag, 'the admin read must carry an ETag').toBeTruthy()

      // AND (control): the tag does revalidate for the admin, so what follows is
      // about who sends it, not about a 304 that never happens
      const own = await page.request.get('/api/admin/overview', {
        headers: { 'If-None-Match': adminTag! },
      })
      expect(own.status()).toBe(304)

      // WHEN: an anonymous caller replays the admin's tag
      await signOut()
      const anonymous = await page.request.get('/api/admin/overview', {
        headers: { 'If-None-Match': adminTag! },
      })

      // THEN: the same 404 as any non-admin request
      expect(anonymous.status()).toBe(404)

      // WHEN: a member replays it
      await createAuthenticatedMember({
        email: 'member@example.com',
        password: 'MemberPass123!',
        name: 'App Member',
      })
      const member = await page.request.get('/api/admin/overview', {
        headers: { 'If-None-Match': adminTag! },
      })

      // THEN: 404 again — a 304 would confirm the route and its answer to a
      // caller outside the admin tier
      expect(member.status()).toBe(404)
    }
  )

  test(
    'ADMIN-DASHBOARD-OVERVIEW-031: the other three reads behind the Welcome tiles, config/reflection, links and roles, each answer an admin with an ETag and Cache-Control private, no-cache, and 304 when that tag is sent back',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: an admin signed in to the overview app
      await startServerWithSchema(buildOverviewApp(), { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      for (const endpoint of [
        '/api/admin/config/reflection',
        '/api/admin/links',
        '/api/admin/roles',
      ]) {
        // WHEN: the admin reads the endpoint, then revalidates it with its tag
        const first = await page.request.get(endpoint)
        expect(first.status(), endpoint).toBe(200)
        const etag = first.headers()['etag']
        expect(etag, `${endpoint} must carry an ETag`).toMatch(/^(W\/)?"[^"]+"$/)
        const cacheControl = first.headers()['cache-control'] ?? ''
        expect(cacheControl, endpoint).toContain('private')
        expect(cacheControl, endpoint).toContain('no-cache')
        const revalidated = await page.request.get(endpoint, {
          headers: { 'If-None-Match': etag! },
        })

        // THEN: nothing moved between the two reads, so the second is a 304 with
        // no body. For config/reflection this also pins that its per-request
        // `generatedAt` is left out of the tag — otherwise it never matches.
        expect(revalidated.status(), endpoint).toBe(304)
        expect(await revalidated.body(), endpoint).toHaveLength(0)

        // AND (control): a different tag answers 200
        const mismatched = await page.request.get(endpoint, {
          headers: { 'If-None-Match': '"not-the-current-tag"' },
        })
        expect(mismatched.status(), endpoint).toBe(200)
      }
    }
  )

  test(
    'ADMIN-DASHBOARD-OVERVIEW-032: opening Welcome costs one browser request per read behind its drawn tiles, and none for a tile the app does not declare, and every drawn tile still shows its own count',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: an admin signed in to an app declaring one table and one form —
      // and no link, so the Links tile is not drawn
      await startServerWithSchema(buildOverviewApp(), { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // Count every browser read of the endpoints behind the tiles.
      const reads = new Map<string, number>()
      page.on('request', (req) => {
        const { pathname } = new URL(req.url())
        if (req.method() === 'GET' && WELCOME_TILE_READS.has(pathname)) {
          reads.set(pathname, (reads.get(pathname) ?? 0) + 1)
        }
      })

      // WHEN: the admin opens Welcome and its five tiles have mounted
      await page.goto('/_admin')
      const counts = page.getByTestId('welcome-counts')
      await waitForWelcomeTiles(page)
      await expect(counts.locator('[data-island][data-island-ready]')).toHaveCount(5)
      const tileValue = (family: string) =>
        counts.getByTestId(`welcome-tile-${family}`).locator('[data-role="kpi-value"]')
      await expect(tileValue('tables')).toHaveText('1')
      await expect(tileValue('forms')).toHaveText('1')
      await expect(tileValue('users')).toHaveText('1')

      // THEN: five tiles, three reads — one per endpoint, none repeated, and
      // none for the Links tile that is not drawn
      expect(Object.fromEntries(reads)).toEqual({
        '/api/admin/config/reflection': 1,
        '/api/admin/overview': 1,
        '/api/admin/roles': 1,
      })
    }
  )

  test(
    'ADMIN-DASHBOARD-OVERVIEW-047: on a French console the assistant’s longest suggestion wraps inside its card rather than running past it',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: an admin whose account language is French
      await startServerWithSchema(buildOverviewApp(), { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      const saved = await page.request.post('/api/auth/update-user', {
        data: { language: 'fr-FR' },
      })
      expect(saved.status()).toBe(200)

      // WHEN: they open Welcome
      await page.goto('/_admin')

      // THEN: the first suggestion, the longest, wraps inside the assistant card
      await expectFrenchSuggestionInsideCard(page)
    }
  )
})
