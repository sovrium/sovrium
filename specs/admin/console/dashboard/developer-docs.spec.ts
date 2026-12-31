/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * E2E specs for the Native Admin Dashboard **Developers** docs pages — the
 * auto-generated REST API reference (`/_admin/api`) and the MCP connection guide
 * (`/_admin/mcp`).
 *
 * Source story: docs/user-stories/as-business-admin/admin/console/dashboard/developer-docs.md
 * Source: src/admin/config/pages/developers/
 * Related: US-ADMIN-DASHBOARD-SHELL (the persistent shell both pages render inside),
 *          US-ADMIN-CONSOLE-DASHBOARD-DATA-NAV (the sibling Data nav above Developers)
 *
 * SURFACE CONTRACT — both pages are AUTHORED CONFIG
 * (`src/admin/config/pages/developers/{api,mcp}.ts`). The MCP page documents credential
 * issuance as static curl (the RFC-7591 register endpoint is fully curl-usable), with the
 * origin resolved server-side from `/api/admin/instance`:
 *
 *   Sidebar         a SECOND `navigation` landmark "Developers" below the Data
 *                   nav, with two rows (testids `developer-nav-api` / `developer-nav-mcp`)
 *                   linking to `/_admin/api` and `/_admin/mcp`.
 *
 *   API page h1 "API"; an "Access" card (Base URL / Authentification); an "Request examples"
 *                   card whose examples
 *                   are composed as a first-class `display/tabs` strip (`tablist`
 *                   named "Request examples") offering the SAME config-derived
 *                   call as HTTP / cURL / JavaScript — each panel a `content/code`
 *                   block with a copy affordance. The default (HTTP) panel's code
 *                   block still carries `data-testid="api-docs-examples"` and lists
 *                   one `GET /api/tables/{table}/records` line per the app's first ~4
 *                   `app.tables` PLUS a `POST .../records` example — DERIVED FROM
 *                   the operator's OWN tables; a "Interactive reference" card with
 *                   a link `data-testid="api-docs-scalar-link"` whose href is
 *                   `/api/scalar` (target=_blank). Meta title "<app> — API", the host's
 *                   `$app.label` first.
 *                   (The `/api/scalar` endpoint's own admin-tier gating is owned by
 *                   specs/api/openapi-documentation.spec.ts — not re-covered here.)
 *
 *   MCP page h1 "MCP"; a static reference of three server-rendered blocks:
 *                     (c) a static MCP endpoint reference
 *                         (`data-testid="mcp-connect-endpoint"`) naming the
 *                         config-derived mount path at the instance's RESOLVED origin
 *                         (`{origin}/mcp` — see the ORIGIN CONTRACT below);
 *                     (b) a "Reference configuration" card whose `content/code`
 *                         (JSON) block (`data-testid="mcp-reference-config"`) renders
 *                         the `mcpServers` wiring shape the operator pastes into Claude
 *                         / Cursor (resolved endpoint + copy affordance);
 *                     (a) an "Issue a credential" card whose `content/code` curl
 *                         block (`data-testid="mcp-connect-register"`) documents the
 *                         RFC-7591 `POST /api/auth/oauth2/register` call (client_name /
 *                         redirect_uris body, no cookie — open registration) whose
 *                         response returns the operator's client_id / client_secret.
 *                   Below them, the "Outils MCP disponibles" section
 *                   (`data-testid="mcp-tools-section"`, region aria-label "Outils MCP
 *                   disponibles") renders EITHER a grouped tools list (Data /
 *                   Automatisations) when the app declares a table or a manual
 *                   automation (tool names `{appName}_{table}_{operation}`), OR an
 *                   honest empty state ("No tools exposed yet") when it declares
 *                   neither. Meta title
 *                   "<app> — MCP".
 *
 * Both pages are server-rendered native-component surfaces wrapped in the dashboard
 * shell; an auth-enabled app auto-mounts the dashboard (ADR-021). The MCP tools list
 * is pure config-derivation (NOT env-gated by MCP_ENABLED — that gates the `/mcp`
 * server mount, not this docs listing), so the populated branch renders whenever the
 * app declares a table, with no AI-specific key in the config.
 *
 * ─── ORIGIN CONTRACT (DEV-DOCS-013 / -014 / -REGRESSION-2) ───────────────────
 *
 * Every address these two pages print — the API "Base URL" row, the cURL example,
 * the create-user curl, the MCP mount path, the RFC-7591 register curl, and the
 * `mcpServers` reference JSON — must name the operator's REAL instance origin.
 * An address the operator has to substitute by hand is not copy-pasteable, and it would appear
 * in six separate blocks across the two pages.
 *
 * Resolution order:
 *   1. `BASE_URL` — the operator's declared public origin. Wins outright, so the
 *      docs stay correct behind a reverse proxy / custom domain, where the request
 *      the server sees is the INTERNAL one (asserted by DEV-DOCS-014).
 *   2. The request origin the admin actually reached the console on (asserted by
 *      DEV-DOCS-013 — the common self-hosted posture, no BASE_URL set).
 *   3. The `<your instance address>` placeholder, LAST-RESORT ONLY. It is not
 *      reachable over HTTP (it needs BASE_URL unset AND an unparseable request
 *      URL), so it is deliberately NOT covered by an E2E test rather than covered
 *      by a test that cannot fail.
 *
 * The origin contract is owned ENTIRELY by DEV-DOCS-013 / -014 / -REGRESSION-2.
 * The other specs that touch the same blocks (-004 / -009 / -010 / -REGRESSION) are
 * origin-NEUTRAL: they assert the block's presence and its durable path suffix, never which
 * host prefixes it.
 */

import { revealSidebarRow } from '@/specs/admin/console/_helpers'
import { test, expect } from '@/specs/fixtures'
import {
  asBearer,
  buildMcpRequestBody,
  buildMcpRequestHeaders,
  discoverMcpResourceIdentifier,
} from '@/specs/fixtures/mcp'
import { startMetadataDocumentHost } from '@/specs/fixtures/metadata-document-host'
import { generatePkcePair, type OAuthTestHelper } from '@/specs/fixtures/oauth'
import type { APIRequestContext, Locator, Page } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

const ADMIN = { email: 'admin@example.com', password: 'AdminPass123!', name: 'Dashboard Admin' }

/**
 * An auth-enabled app: the dashboard auto-mounts (ADR-021), the four
 * tables drive the config-derived API example lines and the populated MCP tools
 * branch, five tools each, with no AI-specific key. The tool names the MCP page
 * shows are namespaced by `app.name` (`studio-developer-docs-app_demandes_read` …).
 */
/**
 * The Developers pages and the name each one's header carries (`-020`).
 *
 * Decisions is not here: its own story keeps its h1 `sr-only`
 * (`ADMIN-DASHBOARD-DECISIONS-001`), and moving it is that story's call.
 */
const DEVELOPER_PAGE_HEADERS = [
  ['/_admin/api', 'API'],
  ['/_admin/mcp', 'MCP'],
  ['/_admin/changelog', 'Changelog'],
  ['/_admin/env', 'Environment'],
] as const

const studioApp = {
  name: 'studio-developer-docs-app',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  tables: [
    { name: 'clients', fields: [{ name: 'email', type: 'single-line-text' }] },
    { name: 'plans', fields: [{ name: 'title', type: 'single-line-text' }] },
    { name: 'projets', fields: [{ name: 'title', type: 'single-line-text' }] },
    { name: 'demandes', fields: [{ name: 'subject', type: 'single-line-text' }] },
  ],
} as const

/** An app declaring one variable of its own — the Environment page's control for `-031`. */
const declaredEnvApp = {
  ...studioApp,
  name: 'studio-declared-env-app',
  env: [
    {
      key: 'BREVO_API_KEY',
      description: 'Brevo key the newsletter automation sends with',
      required: false,
    },
  ],
} as const

/** The Environment page's search box and its two filters. */
const envControls = (page: Page) => [
  page.getByRole('searchbox', { name: 'Search variables' }),
  page.getByRole('combobox', { name: 'Filter by status' }),
  page.getByRole('combobox', { name: 'Filter by requirement' }),
]

/**
 * A minimal auth-enabled app with no table and no manual automation, so no MCP
 * tool: the MCP page must render its honest empty state instead of a tools list.
 */
const noToolsApp = {
  name: 'no-mcp-tools-app',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
} as const

/** What the empty tools list says an app without tools lacks (`-006`). */
const NO_TOOLS_HINT = 'This app has no table and no manual automation'

/**
 * An auth-enabled app declaring NO tables: the API examples fall back to the
 * `{table}` shape, whose comments are the console's own words (`-028`).
 */
const noTablesApp = {
  name: 'no-tables-docs-app',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
} as const

/** The MCP environment of a spawn boot, with the mount path when one is named. */
const mcpOn = (extra: Readonly<Record<string, string>> = {}) => ({
  mode: 'spawn' as const,
  adminBootstrap: ADMIN,
  env: { MCP_ENABLED: 'true', ...extra },
})

/** The "Connect Claude" card that opens the MCP page. */
const connectCard = (page: Page) => page.getByRole('region', { name: 'Connect Claude' })

/**
 * Every request line of the HTTP examples, with the computed ink of its METHOD
 * token beside the computed ink of the token that follows it (the path), read
 * in the page. Passed to `page.evaluate` whole.
 *
 * A token is a leaf `span` with visible text; whitespace-only spans are the
 * column padding between method and path and carry no ink worth comparing.
 */
const httpMethodInk = () =>
  [
    ...document.querySelectorAll(
      '[data-testid="api-docs-examples"] pre.shiki [data-slot="code-block-line"]'
    ),
  ]
    .map((line) => {
      const tokens = [...line.querySelectorAll('span')].filter(
        (span) => span.children.length === 0 && (span.textContent ?? '').trim().length > 0
      )
      return {
        line: (line.textContent ?? '').trim(),
        method: (tokens[0]?.textContent ?? '').trim(),
        methodInk: tokens[0] === undefined ? '' : getComputedStyle(tokens[0]).color,
        pathInk: tokens[1] === undefined ? '' : getComputedStyle(tokens[1]).color,
      }
    })
    // A comment sits on its own line above its call (`-030`): it is no request.
    .filter((row) => row.line.length > 0 && !row.line.startsWith('#'))

/**
 * An app whose tables declare how people call them, in two languages, beside
 * one that declares nothing: the request examples comment each call by the
 * table's name for people — `Site visits` in English, `Visites` in French —
 * and the undeclared `clients` by its name made readable, `Clients` (`-030`).
 */
const labelledTablesApp = {
  name: 'labelled-tables-docs-app',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  languages: {
    default: 'en',
    supported: [
      { code: 'en', locale: 'en-US', label: 'English', direction: 'ltr' as const },
      { code: 'fr', locale: 'fr-FR', label: 'Français', direction: 'ltr' as const },
    ],
    translations: {
      en: { 'table.site_visits.many': 'Site visits' },
      fr: { 'table.site_visits.many': 'Visites' },
    },
  },
  tables: [
    {
      name: 'site_visits',
      labelPlural: '$t:table.site_visits.many',
      fields: [{ name: 'visited_on', type: 'date' as const }],
    },
    { name: 'clients', fields: [{ name: 'company', type: 'single-line-text' as const }] },
  ],
}

/** Every non-blank line of the HTTP request examples, trimmed, in order. */
const exampleLines = async (page: Page): Promise<readonly string[]> =>
  (
    await page
      .getByTestId('api-docs-examples')
      .locator('[data-slot="code-block-line"]')
      .allInnerTexts()
  )
    .map((line) => line.trim())
    .filter((line) => line.length > 0)

/**
 * The comment a list call is read by: the line ABOVE `GET /api/tables/<table>/records`.
 * The call's own line carries no comment, so no column of `#` has to line up
 * across tables whose names differ in length.
 */
const expectListCallCommentedBy = async (
  page: Page,
  table: string,
  comment: RegExp
): Promise<void> => {
  await expect
    .poll(async () => {
      const lines = await exampleLines(page)
      const call = lines.findIndex((line) =>
        new RegExp(`^GET\\s+/api/tables/${table}/records$`).test(line)
      )
      return call > 0
        ? lines[call - 1]
        : `no comment-free GET line for ${table}: ${lines.join(' | ')}`
    })
    .toMatch(comment)
}

/**
 * The lowest contrast any fenced-code token span has against the block it is
 * painted on, read in the page (`0` when the page shows no fenced block).
 * Passed to `page.evaluate` whole, so everything it uses is declared inside.
 */
const worstCodeBlockContrast = () => {
  // The three helpers below are declared INSIDE the evaluate body because
  // they run in the PAGE: the callback is serialised across the bridge,
  // so anything hoisted to module scope is unreachable at the other end.
  // The lint rule reasons about lexical scope alone and cannot see that.
  /* eslint-disable unicorn/consistent-function-scoping -- run in the page; hoisting them out of the serialised callback makes them unreachable at runtime */
  const channel = (raw: number): number => {
    const c = raw / 255
    return c <= 0.040_45 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
  }
  const luminance = (rgb: readonly number[]): number =>
    0.2126 * channel(rgb[0] ?? 0) + 0.7152 * channel(rgb[1] ?? 0) + 0.0722 * channel(rgb[2] ?? 0)
  // ONE canvas for the whole page, and ONE reading per DISTINCT colour.
  //
  // A page can hold tens of thousands of token spans and only a handful of colours. A
  // fresh `<canvas>` per call is not merely slow at that size, it returns wrong
  // readings, so the canvas is shared and each colour string is read once.
  const canvas = document.createElement('canvas')
  canvas.width = 1
  canvas.height = 1
  const ctx = canvas.getContext('2d')!
  const rgbCache = new Map<string, readonly number[]>()
  const toRgb = (value: string): readonly number[] => {
    const cached = rgbCache.get(value)
    if (cached !== undefined) return cached
    // The sentinel first: an unparseable colour leaves `fillStyle`
    // untouched, so without it the previous span's colour would be read
    // back as this one's.
    ctx.fillStyle = '#7f7f7f'
    ctx.fillStyle = value
    ctx.fillRect(0, 0, 1, 1)
    const data = ctx.getImageData(0, 0, 1, 1).data
    const rgb: readonly number[] = [data[0] ?? 0, data[1] ?? 0, data[2] ?? 0]
    rgbCache.set(value, rgb)
    return rgb
  }
  /* eslint-enable unicorn/consistent-function-scoping */
  const ratios = [...document.querySelectorAll('pre.shiki')].flatMap((pre) => {
    const ground = luminance(toRgb(getComputedStyle(pre).backgroundColor))
    return [...pre.querySelectorAll('code span')]
      .filter((span) => (span.textContent ?? '').trim().length > 0)
      .map((span) => {
        const ink = luminance(toRgb(getComputedStyle(span).color))
        return (Math.max(ink, ground) + 0.05) / (Math.min(ink, ground) + 0.05)
      })
  })
  return ratios.length === 0 ? 0 : Math.min(...ratios)
}

test.describe('US-ADMIN-CONSOLE-DASHBOARD-DEVELOPER-DOCS: the Developers nav + API/MCP docs pages', () => {
  test(
    'ADMIN-DASHBOARD-DEV-DOCS-001: the Developers sidebar landmark exposes API + MCP rows linking to /_admin/api and /_admin/mcp',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: an auth-enabled app (dashboard auto-mounts) and the admin signed in
      await startServerWithSchema(studioApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: the admin opens any dashboard surface (the persistent shell carries the sidebar)
      await page.goto('/_admin/api')

      // THEN: the "Developers" navigation landmark exists with its two docs rows…
      const devNav = page.getByRole('navigation', { name: 'Console' })
      await expect(devNav).toBeVisible()
      await expect(page.getByTestId('developer-nav-api')).toHaveAttribute('href', '/_admin/api')
      await expect(page.getByTestId('developer-nav-mcp')).toHaveAttribute('href', '/_admin/mcp')
    }
  )

  test(
    'ADMIN-DASHBOARD-DEV-DOCS-002: the API page renders the title, the access card, and the example requests derived from the app’s own tables',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: an app with four tables, admin signed in
      await startServerWithSchema(studioApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: the admin opens the API docs page
      await page.goto('/_admin/api')

      // THEN: the page renders inside the shell with the "API" heading and "Access" card
      await expect(page).toHaveTitle('Studio Developer Docs App — API')
      await expect(page.getByRole('heading', { level: 1 })).toHaveText('API')
      await expect(page.getByText('Base URL')).toBeVisible()
      await expect(page.getByText('Authentication')).toBeVisible()

      // AND: the example code block is DERIVED FROM the operator's OWN tables —
      // one GET .../records line per table, plus a POST example for the first table
      const examples = page.getByTestId('api-docs-examples')
      await expect(examples).toBeVisible()
      await expect(examples).toContainText('GET  /api/tables/clients/records')
      await expect(examples).toContainText('GET  /api/tables/plans/records')
      await expect(examples).toContainText('GET  /api/tables/projets/records')
      await expect(examples).toContainText('GET  /api/tables/demandes/records')
      await expect(examples).toContainText('POST /api/tables/clients/records')
    }
  )

  test(
    'ADMIN-DASHBOARD-DEV-DOCS-027: every HTTP method in the request examples is painted in neutral ink, in light and in dark',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: an app with four tables, admin signed in
      await startServerWithSchema(studioApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      for (const scheme of ['light', 'dark'] as const) {
        // WHEN: the admin opens the API page in each scheme
        await page.emulateMedia({ colorScheme: scheme })
        await page.goto('/_admin/api')
        // CONTROL: the scheme really applied — the token cascade keys on `.dark`
        const html = page.locator('html')
        await (scheme === 'dark'
          ? expect(html, scheme).toHaveClass(/dark/)
          : expect(html, scheme).not.toHaveClass(/dark/))
        await expect(page.getByTestId('api-docs-examples')).toBeVisible()

        const rows = await page.evaluate(httpMethodInk)

        // CONTROL: the examples printed both a GET and a POST line, so the ink
        // comparison below cannot pass on an empty or method-less block
        expect(
          rows.map((row) => row.method),
          `${scheme}: methods read`
        ).toEqual(expect.arrayContaining(['GET', 'POST']))

        // THEN: no method is singled out in a keyword colour — on every line its
        // ink is the ink of the path it addresses. A red GET reads as a
        // destructive call; a request example names an action, it does not
        // grade it.
        for (const row of rows) {
          expect(row.pathInk, `${scheme}: "${row.line}" has a path token`).not.toBe('')
          expect(row.methodInk, `${scheme}: "${row.line}" method ink`).toBe(row.pathInk)
        }
      }
      await page.emulateMedia({ colorScheme: null })
    }
  )

  test(
    'ADMIN-DASHBOARD-DEV-DOCS-003: the API page’s interactive-reference link points at /api/scalar in a new tab',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: an auth-enabled app, admin signed in
      await startServerWithSchema(studioApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: the admin opens the API docs page
      await page.goto('/_admin/api')

      // THEN: the prominent "Interactive reference" CTA links to the Scalar reference,
      // opening in a new tab (the endpoint's own gating is owned elsewhere)
      const scalarLink = page.getByTestId('api-docs-scalar-link')
      await expect(scalarLink).toBeVisible()
      await expect(scalarLink).toHaveAttribute('href', '/api/scalar')
      await expect(scalarLink).toHaveAttribute('target', '_blank')
    }
  )

  test(
    'ADMIN-DASHBOARD-DEV-DOCS-008: the API page composes the example requests as a HTTP / cURL / JavaScript tabs strip with a copy affordance',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: an app with four tables, admin signed in
      await startServerWithSchema(studioApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: the admin opens the API docs page (and the tabs island hydrates)
      await page.goto('/_admin/api')

      // THEN: the example requests render through a `display/tabs` strip — a
      // `tablist` named "Request examples" offering the SAME call as three forms
      const exampleTabs = page.getByRole('tablist', { name: 'Request examples' })
      await expect(exampleTabs).toBeVisible()
      await expect(page.getByRole('tab', { name: 'HTTP' })).toBeVisible()
      await expect(page.getByRole('tab', { name: 'cURL' })).toBeVisible()
      await expect(page.getByRole('tab', { name: 'JavaScript' })).toBeVisible()

      // AND: HTTP is the default-selected tab, so its config-derived `content/code`
      // block (the one still carrying the `api-docs-examples` testid) is visible…
      await expect(page.getByRole('tab', { name: 'HTTP' })).toHaveAttribute('aria-selected', 'true')
      const httpExamples = page.getByTestId('api-docs-examples')
      await expect(httpExamples).toBeVisible()
      await expect(httpExamples).toContainText('GET  /api/tables/clients/records')

      // AND: the default code block is a first-class `content/code` block — it carries
      // a copy-to-clipboard affordance, not a bare <pre>
      await expect(page.getByRole('button', { name: /copy/i }).first()).toBeVisible()
    }
  )

  test(
    'ADMIN-DASHBOARD-DEV-DOCS-009: activating the cURL and JavaScript tabs swaps the example to that language’s code body',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: an app, admin signed in
      await startServerWithSchema(studioApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: the admin opens the API docs page and the tabs island hydrates
      await page.goto('/_admin/api')
      await expect(page.getByRole('tablist', { name: 'Request examples' })).toBeVisible()

      // AND: activates the cURL tab
      await page.getByRole('tab', { name: 'cURL' }).click()

      // THEN: the now-active panel shows the cURL form of the same list call against
      // the operator’s first table (Base UI keeps only the active panel mounted).
      // The host part is left open here — WHICH address the command targets is the
      // ORIGIN CONTRACT, owned by DEV-DOCS-013 — so this assertion stays about the
      // tab swap and holds either side of that change.
      await expect(
        page.getByText(/curl '.+\/api\/tables\/clients\/records'/, { exact: false })
      ).toBeVisible()

      // WHEN: the admin activates the JavaScript tab instead
      await page.getByRole('tab', { name: 'JavaScript' }).click()

      // THEN: the JavaScript panel shows the browser-native `fetch` form of the call
      await expect(
        page.getByText("const res = await fetch('/api/tables/clients/records', {")
      ).toBeVisible()
    }
  )

  test(
    'ADMIN-DASHBOARD-DEV-DOCS-004: the MCP page renders the title, the static MCP endpoint reference (replacing the removed connection island), and the tools section',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: an auth-enabled app, admin signed in
      await startServerWithSchema(studioApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: the admin opens the MCP docs page
      await page.goto('/_admin/mcp')

      // THEN: the page renders with the "MCP" heading and meta title
      await expect(page).toHaveTitle('Studio Developer Docs App — MCP')
      await expect(page.getByRole('heading', { level: 1 })).toHaveText('MCP')

      // AND: a STATIC MCP endpoint reference: a server-rendered block naming the
      // config-derived mount path. WHICH address prefixes that path is the ORIGIN
      // CONTRACT, owned by DEV-DOCS-013; this assertion covers the block's presence and
      // its durable `/mcp` suffix.
      const endpoint = page.getByTestId('mcp-connect-endpoint')
      await expect(endpoint).toBeVisible()
      await expect(endpoint).toContainText('/mcp')

      // AND: the block's frame is captioned as what it is — the endpoint — rather
      // than after the highlighting grammar (`request.http`), a file the operator
      // does not have
      const endpointFrame = endpoint.locator(
        'xpath=ancestor-or-self::figure[@data-slot="code-block"]'
      )
      await expect(endpointFrame).toHaveAttribute('aria-label', 'Endpoint')

      // AND: no `admin-mcp-connect` island host is drawn — the panel is static docs
      await expect(page.locator('[data-island="admin-mcp-connect"]')).toHaveCount(0)

      // AND: the "Outils MCP disponibles" section is present as a labelled region
      await expect(page.getByRole('region', { name: 'Available MCP tools' })).toBeVisible()

      // WHEN: an operator who reads French opens the same page
      await page
        .context()
        .addCookies([{ name: 'sovrium_language', value: 'fr', url: new URL(page.url()).origin }])
      await page.goto('/_admin/mcp')

      // THEN: the endpoint caption reads in French, typographic apostrophe included
      await expect(endpointFrame).toHaveAttribute('aria-label', 'Point d’accès')
    }
  )

  test(
    'ADMIN-DASHBOARD-DEV-DOCS-005: when the app declares a table, with no AI-specific key in the config, the MCP tools section lists the config-derived tool names under "Data" and shows no empty-state guidance',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: the client portal and its four tables, none declaring anything for
      // AI, admin signed in
      await startServerWithSchema(studioApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: the admin opens the MCP docs page
      await page.goto('/_admin/mcp')

      // THEN: the tools section groups the tables' tools under the "Data" category…
      const toolsSection = page.getByTestId('mcp-tools-section')
      await expect(toolsSection).toBeVisible()
      await expect(toolsSection.getByRole('heading', { name: 'Data' })).toBeVisible()

      // AND: the monospace tool names mirror exactly what the server advertises —
      // `{appName}_{table}_{operation}`, the five operations of every table
      for (const name of [
        'studio-developer-docs-app_demandes_read',
        'studio-developer-docs-app_demandes_list',
        'studio-developer-docs-app_demandes_delete',
        'studio-developer-docs-app_clients_create',
        'studio-developer-docs-app_projets_update',
      ]) {
        await expect(toolsSection.getByText(name, { exact: true })).toBeVisible()
      }

      // AND: no "Actions" heading, since an action template is never a tool
      await expect(toolsSection.getByRole('heading', { name: 'Actions' })).toHaveCount(0)

      // AND: the populated branch shows NO empty-state guidance
      await expect(toolsSection.getByText('No tools exposed yet')).toHaveCount(0)
      await expect(toolsSection.getByText(NO_TOOLS_HINT)).toHaveCount(0)
    }
  )

  test(
    'ADMIN-DASHBOARD-DEV-DOCS-006: when the app declares no table and no manual automation, the MCP tools section shows the honest empty state and leaks no tool name',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: an app with no table and no manual automation, admin signed in
      await startServerWithSchema(noToolsApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: the admin opens the MCP docs page
      await page.goto('/_admin/mcp')

      // THEN: the tools section is present but shows the calm "no tools exposed yet"
      // guidance (never an error) instead of a tools list, saying what the app lacks
      const toolsSection = page.getByTestId('mcp-tools-section')
      await expect(toolsSection).toBeVisible()
      await expect(toolsSection.getByText('No tools exposed yet')).toBeVisible()
      await expect(toolsSection.getByText(NO_TOOLS_HINT)).toBeVisible()

      // AND: no tool name leaks into the empty branch, and no AI-specific key is
      // suggested
      await expect(toolsSection.getByText(/no-mcp-tools-app_/)).toHaveCount(0)
      await expect(toolsSection).not.toContainText('aiAccess')
    }
  )

  test(
    'ADMIN-DASHBOARD-DEV-DOCS-010: the MCP page renders the static "Reference configuration" Claude-wiring card (the mcpServers shape) with a copy affordance',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: an auth-enabled app, admin signed in
      await startServerWithSchema(studioApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: the admin opens the MCP docs page
      await page.goto('/_admin/mcp')

      // THEN: the static "Reference configuration" card renders the MCP client config
      // SHAPE as a first-class `content/code` (JSON) block
      await expect(page.getByRole('heading', { name: 'Reference configuration' })).toBeVisible()
      const referenceConfig = page.getByTestId('mcp-reference-config')
      await expect(referenceConfig).toBeVisible()

      // AND: it spells out the `mcpServers` wiring shape the operator pastes into
      // Claude / Cursor — the keys, a `url` entry ending in the `/mcp` mount, and the
      // transport. WHICH address that `url` carries is the ORIGIN CONTRACT, owned by
      // DEV-DOCS-013.
      await expect(referenceConfig).toContainText('mcpServers')
      await expect(referenceConfig).toContainText('"url"')
      await expect(referenceConfig).toContainText('/mcp"')
      await expect(referenceConfig).toContainText('"transport": "http"')

      // AND: the server is keyed by THIS app's name — the same name every tool
      // the server advertises is namespaced by — never the product's. Two
      // Sovrium apps wired into one client under the same `sovrium` key would
      // silently overwrite each other.
      await expect(referenceConfig).toContainText(`"${studioApp.name}": {`)
      await expect(referenceConfig).not.toContainText('"sovrium": {')

      // AND: the block's frame says what it is — a config for an MCP client —
      // rather than naming a file the operator does not have
      await expect(
        referenceConfig.locator('xpath=ancestor-or-self::figure[@data-slot="code-block"]')
      ).toHaveAttribute('aria-label', 'MCP client config')

      // AND: it carries a copy-to-clipboard affordance (it is a `content/code` block,
      // not a bare <pre>)
      await expect(page.getByRole('button', { name: /copy/i }).first()).toBeVisible()

      // AND: the honest tools section still renders alongside the reference card
      await expect(page.getByRole('region', { name: 'Available MCP tools' })).toBeVisible()
    }
  )

  test(
    'ADMIN-DASHBOARD-DEV-DOCS-011: the API page documents the admin create-user endpoint as a content/code curl block (the create-via-API path that replaces the dropped dashboard create form)',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: an app, admin signed in
      await startServerWithSchema(studioApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: the admin opens the API docs page
      await page.goto('/_admin/api')

      // THEN: a "Create user" reference block documents the admin
      // create-user endpoint — the API path, since the Users directory carries no
      // create form (see auth-endusers.md / data-users.spec.ts). It is a first-class
      // `content/code` block (copy affordance), not a bare <pre>.
      const createUserDoc = page.getByTestId('api-docs-create-user')
      await expect(createUserDoc).toBeVisible()
      await expect(createUserDoc).toContainText('POST /api/auth/admin/create-user')

      // AND: the block is a runnable curl invocation carrying the email / password /
      // role body an operator (or an MCP client) supplies to create an account.
      await expect(createUserDoc).toContainText('curl')
      await expect(createUserDoc).toContainText('email')
      await expect(createUserDoc).toContainText('password')
      await expect(createUserDoc).toContainText('role')
    }
  )

  test(
    'ADMIN-DASHBOARD-DEV-DOCS-012: the MCP page documents the RFC-7591 client-registration endpoint as a content/code curl block (the static replacement for the removed credential-issuance island)',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: an auth-enabled app, admin signed in
      await startServerWithSchema(studioApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: the admin opens the MCP docs page
      await page.goto('/_admin/mcp')

      // THEN: an "Issue a credential" card documents the RFC-7591 dynamic
      // client-registration endpoint, which the operator runs as a curl (the endpoint
      // is fully curl-usable and open per RFC 7591, so no session cookie)
      //
      // -016 below runs the printed body for real, so the copy and the endpoint cannot
      // drift apart.
      await expect(page.getByRole('heading', { name: 'Issue a credential' })).toBeVisible()
      const registerDoc = page.getByTestId('mcp-connect-register')
      await expect(registerDoc).toBeVisible()

      // AND: it is a runnable `POST /api/auth/oauth2/register` curl carrying the
      // RFC-7591 registration body the operator sends to mint an MCP client (the
      // response returns the client_id / client_secret to paste into the AI client)
      await expect(registerDoc).toContainText('POST /api/auth/oauth2/register')
      await expect(registerDoc).toContainText('curl')
      await expect(registerDoc).toContainText('client_name')
      await expect(registerDoc).toContainText('redirect_uris')

      // AND: the client it registers is named after THIS app — the same name the
      // reference configuration keys its server by — so the operator's list of
      // registered clients says which app each credential reaches, never a
      // product-wide name that every Sovrium app would print alike
      await expect(registerDoc).toContainText(`"client_name": "${studioApp.name}"`)
      await expect(registerDoc).not.toContainText('Sovrium MCP — Claude')
    }
  )

  test(
    'ADMIN-DASHBOARD-DEV-DOCS-016: the registration body the MCP docs print is actually accepted by the registration endpoint it names',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn, request }) => {
      // GIVEN: an auth-enabled app reached over an http origin — the zero-config
      // self-hosted posture (`localhost`), which is exactly where the printed
      // redirect_uri becomes an http LOOPBACK URI.
      await startServerWithSchema(studioApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await page.goto('/_admin/mcp')

      // WHEN: the operator runs the curl the page told them to run — the body is
      // lifted verbatim out of the rendered block rather than re-derived, so this
      // asserts the DOCUMENTED shape and not a shape the spec invented
      const curl = (await page.getByTestId('mcp-connect-register').innerText()) ?? ''
      const body = curl.slice(curl.indexOf("--data '") + "--data '".length, curl.lastIndexOf("'"))
      const parsed = JSON.parse(body) as Record<string, unknown>
      const response = await request.post('/api/auth/oauth2/register', {
        headers: { 'Content-Type': 'application/json' },
        data: parsed,
      })

      // THEN: the endpoint accepts it. RFC 7591 registration defaults an omitted
      // `application_type` to `web`, and a `web` client may not use an http
      // loopback redirect URI — so a printed body that omits the field is refused
      // 400 invalid_redirect_uri on every http instance, and the docs hand the
      // operator a command that cannot work. See DEC-088.
      expect(response.status()).toBe(201)
    }
  )

  test(
    'ADMIN-DASHBOARD-DEV-DOCS-028: an operator who reads French gets the comments inside the API and MCP code blocks in French, the no-tables examples included',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: an app declaring NO tables — the examples fall back to their
      // `{table}` shape — and an admin who reads French
      await startServerWithSchema(noTablesApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await page.goto('/_admin/api')
      await page
        .context()
        .addCookies([{ name: 'sovrium_language', value: 'fr', url: new URL(page.url()).origin }])

      // WHEN: the operator opens the API page again
      await page.goto('/_admin/api')

      // THEN: the HTTP examples comment each call in French
      const http = page.getByTestId('api-docs-examples')
      await expect(http).toContainText(
        'GET  /api/tables/{table}/records      # Lister les enregistrements d’une table'
      )
      await expect(http).toContainText(
        'POST /api/tables/{table}/records      # Créer un enregistrement'
      )
      await expect(http).not.toContainText('$t:')

      // AND: so does the cURL example
      await page.getByRole('tab', { name: 'cURL' }).click()
      await expect(
        page.getByText(
          '# Lister les enregistrements d’une table (la session admin de ce navigateur authentifie l’appel)'
        )
      ).toBeVisible()

      // AND: so does the JavaScript example
      await page.getByRole('tab', { name: 'JavaScript' }).click()
      await expect(
        page.getByText(
          '// Lister les enregistrements d’une table depuis ce navigateur (le cookie de session est inclus)'
        )
      ).toBeVisible()

      // AND: the create-user curl names its call in French, the command itself unchanged
      const createUser = page.getByTestId('api-docs-create-user')
      await expect(createUser).toContainText('# POST /api/auth/admin/create-user — créer un compte')
      await expect(createUser).toContainText('curl -X POST')

      // WHEN: the operator opens the MCP page
      await page.goto('/_admin/mcp')

      // THEN: the registration curl's first line reads in French
      const register = page.getByTestId('mcp-connect-register')
      await expect(register).toContainText(
        '# POST /api/auth/oauth2/register — émettre un identifiant MCP (RFC 7591)'
      )
      await expect(register).not.toContainText('$t:')

      // AND: the body after it is still the runnable registration body — the
      // translated comment did not swallow the command (-016 lifts it verbatim)
      const curl = (await register.innerText()) ?? ''
      const body = curl.slice(curl.indexOf("--data '") + "--data '".length, curl.lastIndexOf("'"))
      expect(JSON.parse(body)).toHaveProperty('client_name', noTablesApp.name)
    }
  )

  test(
    'ADMIN-DASHBOARD-DEV-DOCS-029: an operator who reads French gets the request examples of an app with tables commented in French, each comment still naming the table it reaches',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: an app declaring four tables, `clients` first — so the examples
      // name real tables — and an admin who reads the console in English
      await startServerWithSchema(studioApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await page.goto('/_admin/api')

      // Control: in English each list call is commented by its table, on the
      // line above the call, the call itself carrying no comment
      const examples = page.getByTestId('api-docs-examples')
      await expectListCallCommentedBy(page, 'clients', /^#.*clients/i)

      // WHEN: the operator reads the console in French
      await page
        .context()
        .addCookies([{ name: 'sovrium_language', value: 'fr', url: new URL(page.url()).origin }])
      await page.goto('/_admin/api')

      // THEN: each list call is still commented by its table, above the call
      await expectListCallCommentedBy(page, 'clients', /^#.*clients/i)
      await expectListCallCommentedBy(page, 'plans', /^#.*plans/i)

      // AND: the create call is commented in French, the command unchanged
      await expect(examples).toContainText('Créer un enregistrement')
      expect(
        (await exampleLines(page)).some((line) =>
          line.startsWith('POST /api/tables/clients/records')
        )
      ).toBe(true)

      // AND: the cURL comment names the table in French, the command after it unchanged
      await page.getByRole('tab', { name: 'cURL' }).click()
      const curl = page.getByRole('tabpanel', { name: 'cURL' })
      await expect(curl).toContainText(
        /# Lister «\s?clients\s?» \(la session admin de ce navigateur authentifie l’appel\)/i
      )
      await expect(curl).toContainText("/api/tables/clients/records' \\")

      // AND: so does the JavaScript comment
      await page.getByRole('tab', { name: 'JavaScript' }).click()
      const javascript = page.getByRole('tabpanel', { name: 'JavaScript' })
      await expect(javascript).toContainText(
        /\/\/ Lister «\s?clients\s?» depuis ce navigateur \(le cookie de session est inclus\)/i
      )
      await expect(javascript).toContainText("fetch('/api/tables/clients/records'")

      // AND: no reference or key reaches the page — and nothing is left in English
      const body = (await page.locator('main, #admin-surface-content').first().innerText()) ?? ''
      expect(body).not.toContain('$record.')
      expect(body).not.toContain('$t:')
      expect(body).not.toContain('# List “')
    }
  )

  test(
    'ADMIN-DASHBOARD-DEV-DOCS-030: the request examples name each table the way the app names it to people, in the operator’s language, on a comment line of its own above each call',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: an app whose `site_visits` table is called « Site visits » in
      // English and « Visites » in French, beside a `clients` table that
      // declares no label, and an admin who reads the console in English
      await startServerWithSchema(labelledTablesApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: the admin reads the instance facts the API page composes from
      const facts = (await (await page.request.get('/api/admin/instance')).json()) as {
        readonly exampleTable?: string
        readonly exampleTableLabel?: string
        readonly tables?: ReadonlyArray<{ readonly name: string; readonly label?: string }>
      }

      // THEN: each table carries its name for people beside its identifier,
      // and the example table its own
      expect(facts.tables).toEqual([
        { name: 'site_visits', label: 'Site visits' },
        { name: 'clients', label: 'Clients' },
      ])
      expect(facts.exampleTable).toBe('site_visits')
      expect(facts.exampleTableLabel).toBe('Site visits')

      // WHEN: the admin opens the API page
      await page.goto('/_admin/api')

      // THEN: each list call is read by its table's label, on the line above
      // the call — never by the identifier, and never as a trailing comment
      await expectListCallCommentedBy(page, 'site_visits', /^#.*Site visits/)
      await expectListCallCommentedBy(page, 'clients', /^#.*Clients/)
      const english = await exampleLines(page)
      expect(
        english.filter((line) => line.startsWith('#') && line.includes('site_visits'))
      ).toEqual([])
      expect(english.filter((line) => /^GET\s/.test(line) && line.includes('#'))).toEqual([])

      // WHEN: the operator reads the console in French
      await page
        .context()
        .addCookies([{ name: 'sovrium_language', value: 'fr', url: new URL(page.url()).origin }])
      const french = (await (await page.request.get('/api/admin/instance')).json()) as {
        readonly exampleTableLabel?: string
        readonly tables?: ReadonlyArray<{ readonly name: string; readonly label?: string }>
      }

      // THEN: the facts carry the French label, the identifiers unchanged
      expect(french.tables?.[0]).toEqual({ name: 'site_visits', label: 'Visites' })
      expect(french.exampleTableLabel).toBe('Visites')

      // AND: the page comments the call by its French label, the call unchanged
      await page.goto('/_admin/api')
      await expectListCallCommentedBy(page, 'site_visits', /^#.*Visites/)
      expect((await exampleLines(page)).some((line) => line.includes('Site visits'))).toBe(false)
    }
  )

  test(
    'ADMIN-DASHBOARD-DEV-DOCS-013: with no BASE_URL configured, every address the API and MCP pages print is the origin the admin reached the console on, never a placeholder',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: an auth-enabled app with NO BASE_URL declared — the common
      // self-hosted posture, where the only truth about the instance's public
      // address is the request the operator's own browser just made.
      await startServerWithSchema(studioApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: the admin opens the API docs page
      await page.goto('/_admin/api')
      const origin = new URL(page.url()).origin

      // THEN: the "Access" card states the base URL as the address the admin is
      // literally looking at — an operator can read it off and hand it to a developer.
      // `exact` because the create-user curl asserted below legitimately carries the
      // SAME origin as a prefix (`${origin}/api/auth/admin/create-user`), so a
      // substring match resolves to both blocks and violates strict mode.
      await expect(page.getByText(`${origin}/api`, { exact: true })).toBeVisible()

      // AND: the cURL example is runnable AS WRITTEN — the command names a real host,
      // so pasting it into a terminal reaches this instance with no hand edit
      await page.getByRole('tab', { name: 'cURL' }).click()
      await expect(page.getByText(`curl '${origin}/api/tables/clients/records'`)).toBeVisible()

      // AND: so is the create-user curl (the one call an operator must be able to run
      // first)
      await expect(page.getByTestId('api-docs-create-user')).toContainText(
        `${origin}/api/auth/admin/create-user`
      )

      // AND: no block on the page still asks the operator to substitute an address
      // by hand — the placeholder is a last-resort fallback, not the rendered answer
      await expect(page.locator('body')).not.toContainText('<your instance address>')

      // WHEN: the admin opens the MCP docs page
      await page.goto('/_admin/mcp')

      // THEN: the MCP mount, the RFC-7591 registration curl, and the `mcpServers`
      // JSON the operator pastes into Claude / Cursor all name that same real origin —
      // the three blocks an AI client needs to actually connect
      await expect(page.getByTestId('mcp-connect-endpoint')).toContainText(`${origin}/mcp`)
      await expect(page.getByTestId('mcp-connect-register')).toContainText(
        `${origin}/api/auth/oauth2/register`
      )
      await expect(page.getByTestId('mcp-reference-config')).toContainText(`"url": "${origin}/mcp"`)

      // AND: the MCP page carries no leftover placeholder either
      await expect(page.locator('body')).not.toContainText('<your instance address>')
    }
  )

  test(
    'ADMIN-DASHBOARD-DEV-DOCS-014: when the operator declares BASE_URL, the docs advertise that public origin instead of the internal request origin',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: an operator who declared their public origin via BASE_URL. This is the
      // reverse-proxy / custom-domain posture: the request the server sees is the
      // INTERNAL one, so a request-derived address would document an address no
      // outside caller can reach. BASE_URL must therefore win outright.
      //
      // The declared origin is deliberately LOOPBACK (127.0.0.1) but on a different
      // host+port than the harness serves on: loopback keeps the transport posture
      // relaxed (`isTransportRelaxed` → non-Secure cookies, CSRF off) so the browser
      // still holds the admin session over plain http, while the differing host+port
      // makes "BASE_URL won" and "the request origin won" two distinguishable outcomes.
      const PUBLIC_ORIGIN = 'http://127.0.0.1:9099'
      await startServerWithSchema(studioApp, {
        adminBootstrap: ADMIN,
        env: { BASE_URL: PUBLIC_ORIGIN },
      })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: the admin opens the API docs page
      await page.goto('/_admin/api')
      const requestOrigin = new URL(page.url()).origin

      // Positive control: the two candidate origins really are different, so the
      // assertions below can distinguish which one the page chose.
      expect(requestOrigin).not.toBe(PUBLIC_ORIGIN)

      // THEN: the documented base URL is the operator's declared public origin
      // (`exact` — the create-user curl carries the same origin as a prefix)
      await expect(page.getByText(`${PUBLIC_ORIGIN}/api`, { exact: true })).toBeVisible()

      // AND: the internal address the browser happens to be using is NOT documented —
      // handing it to a developer would hand them an unreachable host
      await expect(page.locator('body')).not.toContainText(requestOrigin)

      // WHEN: the admin opens the MCP docs page
      await page.goto('/_admin/mcp')

      // THEN: the AI-client wiring blocks advertise the public origin too
      await expect(page.getByTestId('mcp-connect-endpoint')).toContainText(`${PUBLIC_ORIGIN}/mcp`)
      await expect(page.getByTestId('mcp-reference-config')).toContainText(
        `"url": "${PUBLIC_ORIGIN}/mcp"`
      )
      await expect(page.locator('body')).not.toContainText(requestOrigin)
    }
  )

  test(
    'ADMIN-DASHBOARD-DEV-DOCS-032: the API page draws no empty paragraph under the Access and Request examples headings',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: an admin signed in
      await startServerWithSchema(studioApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: the admin opens the API page
      await page.goto('/_admin/api')
      await expect(page.getByRole('heading', { name: 'Request examples' })).toBeVisible()

      // THEN: no paragraph holds nothing, which a screen reader would stop on
      const blank = await page
        .locator('#admin-surface-content p')
        .evaluateAll(
          (paragraphs) =>
            paragraphs.filter((paragraph) => paragraph.textContent?.trim() === '').length
        )
      expect(blank).toBe(0)
    }
  )

  test(
    'ADMIN-DASHBOARD-DEV-DOCS-REGRESSION: an operator walks the Developers nav from the API reference into the MCP guide across both tool branches',
    { tag: ['@regression', '@domain:admin'] },
    async ({
      startServerWithSchema,
      page,
      signIn,
      request,
      playwright,
      oauthClient,
      createAuthenticatedMember,
    }) => {
      test.setTimeout(240_000)

      // GIVEN: an app with four tables, none declaring anything for AI,
      // and the admin signed in (the dashboard auto-mounts on the auth-enabled app)
      await startServerWithSchema(studioApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      await test.step('ADMIN-DASHBOARD-DEV-DOCS-001: the Developers nav exposes the API + MCP rows', async () => {
        await page.goto('/_admin/api')
        await expect(page.getByRole('navigation', { name: 'Console' })).toBeVisible()
        await expect(page.getByTestId('developer-nav-api')).toHaveAttribute('href', '/_admin/api')
        await expect(page.getByTestId('developer-nav-mcp')).toHaveAttribute('href', '/_admin/mcp')
      })

      await test.step('ADMIN-DASHBOARD-DEV-DOCS-002: the API page shows config-derived example requests', async () => {
        await expect(page).toHaveTitle('Studio Developer Docs App — API')
        await expect(page.getByRole('heading', { level: 1 })).toHaveText('API')
        const examples = page.getByTestId('api-docs-examples')
        await expect(examples).toContainText('GET  /api/tables/clients/records')
        await expect(examples).toContainText('GET  /api/tables/demandes/records')
        await expect(examples).toContainText('POST /api/tables/clients/records')
      })

      await test.step('ADMIN-DASHBOARD-DEV-DOCS-027: every HTTP method in the examples is painted in neutral ink, light and dark', async () => {
        for (const scheme of ['light', 'dark'] as const) {
          await page.emulateMedia({ colorScheme: scheme })
          await page.goto('/_admin/api')
          const html = page.locator('html')
          await (scheme === 'dark'
            ? expect(html, scheme).toHaveClass(/dark/)
            : expect(html, scheme).not.toHaveClass(/dark/))
          await expect(page.getByTestId('api-docs-examples')).toBeVisible()
          const rows = await page.evaluate(httpMethodInk)
          expect(
            rows.map((row) => row.method),
            `${scheme}: methods read`
          ).toEqual(expect.arrayContaining(['GET', 'POST']))
          for (const row of rows) {
            expect(row.pathInk, `${scheme}: "${row.line}" has a path token`).not.toBe('')
            expect(row.methodInk, `${scheme}: "${row.line}" method ink`).toBe(row.pathInk)
          }
        }
        // Back to the default scheme and the page the next steps walk from
        await page.emulateMedia({ colorScheme: null })
        await page.goto('/_admin/api')
      })

      await test.step('ADMIN-DASHBOARD-DEV-DOCS-008 + ADMIN-DASHBOARD-DEV-DOCS-009: the examples render as a HTTP / cURL / JavaScript tabs strip, and activating cURL swaps the body', async () => {
        await expect(page.getByRole('tablist', { name: 'Request examples' })).toBeVisible()
        await expect(page.getByRole('tab', { name: 'HTTP' })).toHaveAttribute(
          'aria-selected',
          'true'
        )
        await page.getByRole('tab', { name: 'cURL' }).click()
        await expect(
          page.getByText(/curl '.+\/api\/tables\/clients\/records'/, { exact: false })
        ).toBeVisible()
      })

      await test.step('ADMIN-DASHBOARD-DEV-DOCS-003: the interactive-reference link points at /api/scalar', async () => {
        const scalarLink = page.getByTestId('api-docs-scalar-link')
        await expect(scalarLink).toHaveAttribute('href', '/api/scalar')
        await expect(scalarLink).toHaveAttribute('target', '_blank')
      })

      await test.step('ADMIN-DASHBOARD-DEV-DOCS-011: the API page documents the admin create-user endpoint as a curl content/code block (the create-via-API path replacing the dropped dashboard create form)', async () => {
        const createUserDoc = page.getByTestId('api-docs-create-user')
        await expect(createUserDoc).toContainText('POST /api/auth/admin/create-user')
        await expect(createUserDoc).toContainText('curl')
        await expect(createUserDoc).toContainText('role')
      })

      await test.step('ADMIN-DASHBOARD-DEV-DOCS-004: navigating to MCP shows the static endpoint reference (island removed) + tools section', async () => {
        // The Developers nav row navigates within the persistent shell (SPA),
        // so the route updates and the MCP body renders, but the document <title>
        // is an SSR-only concern (verified by the standalone DEV-DOCS-004 `goto`).
        await page.getByTestId('developer-nav-mcp').click()
        await expect(page).toHaveURL(/\/_admin\/mcp$/)
        await expect(page.getByRole('heading', { level: 1 })).toHaveText('MCP')
        await expect(page.getByTestId('mcp-connect-endpoint')).toContainText('/mcp')
        await expect(
          page
            .getByTestId('mcp-connect-endpoint')
            .locator('xpath=ancestor-or-self::figure[@data-slot="code-block"]')
        ).toHaveAttribute('aria-label', 'Endpoint')
        await expect(page.locator('[data-island="admin-mcp-connect"]')).toHaveCount(0)
        await expect(page.getByRole('region', { name: 'Available MCP tools' })).toBeVisible()
      })

      await test.step('ADMIN-DASHBOARD-DEV-DOCS-012: the RFC-7591 client-registration curl block documents POST /api/auth/oauth2/register', async () => {
        const registerDoc = page.getByTestId('mcp-connect-register')
        await expect(registerDoc).toContainText('POST /api/auth/oauth2/register')
        await expect(registerDoc).toContainText('curl')
        await expect(registerDoc).toContainText(`"client_name": "${studioApp.name}"`)
      })

      await test.step('ADMIN-DASHBOARD-DEV-DOCS-016: the registration body the MCP docs print is actually accepted by the endpoint it names', async () => {
        // The body is lifted VERBATIM out of the rendered block rather than
        // re-derived, so this asserts the documented shape and not one the spec
        // invented. RFC 7591 defaults an omitted `application_type` to `web`,
        // and a `web` client may not use an http loopback redirect URI — a
        // printed body omitting the field is refused 400 on every http
        // instance, handing the operator a command that cannot work (DEC-088).
        const curl = (await page.getByTestId('mcp-connect-register').innerText()) ?? ''
        const body = curl.slice(curl.indexOf("--data '") + "--data '".length, curl.lastIndexOf("'"))
        const response = await request.post('/api/auth/oauth2/register', {
          headers: { 'Content-Type': 'application/json' },
          data: JSON.parse(body) as Record<string, unknown>,
        })
        expect(response.status()).toBe(201)
      })

      await test.step('ADMIN-DASHBOARD-DEV-DOCS-010: the MCP page carries the static "Reference configuration" code card with the mcpServers shape', async () => {
        await expect(page.getByRole('heading', { name: 'Reference configuration' })).toBeVisible()
        const referenceConfig = page.getByTestId('mcp-reference-config')
        await expect(referenceConfig).toContainText('mcpServers')
        await expect(referenceConfig).toContainText('/mcp"')
        await expect(referenceConfig).toContainText(`"${studioApp.name}": {`)
        await expect(referenceConfig).not.toContainText('"sovrium": {')
        await expect(
          referenceConfig.locator('xpath=ancestor-or-self::figure[@data-slot="code-block"]')
        ).toHaveAttribute('aria-label', 'MCP client config')
      })

      await test.step('ADMIN-DASHBOARD-DEV-DOCS-005: the populated tools branch lists the config-derived tool names', async () => {
        const toolsSection = page.getByTestId('mcp-tools-section')
        await expect(toolsSection.getByRole('heading', { name: 'Data' })).toBeVisible()
        await expect(
          toolsSection.getByText('studio-developer-docs-app_demandes_read')
        ).toBeVisible()
        await expect(
          toolsSection.getByText('studio-developer-docs-app_demandes_list')
        ).toBeVisible()
        await expect(toolsSection.getByText('No tools exposed yet')).toHaveCount(0)
      })

      // The ORIGIN CONTRACT (DEV-DOCS-013 / -014) is walked by the split sibling
      // ADMIN-DASHBOARD-DEV-DOCS-REGRESSION-2 below. It is split so this regression
      // keeps one boot for nine behaviours that have nothing to do with the origin.

      // ── Story: ADMIN-DASHBOARD-DEV-DOCS-REGRESSION-2 ──
      {
        // Page state outlives a story: start this one from the default viewport, media and routes.
        await page.setViewportSize({ width: 1280, height: 720 })
        await page.emulateMedia({ colorScheme: null, media: null, reducedMotion: null })
        await page.unrouteAll({ behavior: 'ignoreErrors' })

        const { origin } =
          await test.step('ADMIN-DASHBOARD-DEV-DOCS-REGRESSION-2: an operator copies a working address out of every block on both Developers pages', async () => {
            // GIVEN: an app with no BASE_URL declared, admin signed in. This
            // is the split sibling of -REGRESSION: it walks the ORIGIN CONTRACT, which the
            // base regression deliberately leaves open.
            await startServerWithSchema(studioApp, { freshDatabase: true, adminBootstrap: ADMIN })
            await signIn({ email: ADMIN.email, password: ADMIN.password })

            await page.goto('/_admin/api')
            const origin = new URL(page.url()).origin
            return { origin }
          })

        await test.step('ADMIN-DASHBOARD-DEV-DOCS-013: every address on the API page is the origin the admin reached the console on', async () => {
          // `exact` — the create-user curl below carries the same origin as a prefix
          await expect(page.getByText(`${origin}/api`, { exact: true })).toBeVisible()
          await page.getByRole('tab', { name: 'cURL' }).click()
          await expect(page.getByText(`curl '${origin}/api/tables/clients/records'`)).toBeVisible()
          await expect(page.getByTestId('api-docs-create-user')).toContainText(
            `${origin}/api/auth/admin/create-user`
          )
          await expect(page.locator('body')).not.toContainText('<your instance address>')
        })

        await test.step('ADMIN-DASHBOARD-DEV-DOCS-013: the MCP page’s three AI-client wiring blocks name that same origin', async () => {
          await page.goto('/_admin/mcp')
          await expect(page.getByTestId('mcp-connect-endpoint')).toContainText(`${origin}/mcp`)
          await expect(page.getByTestId('mcp-connect-register')).toContainText(
            `${origin}/api/auth/oauth2/register`
          )
          await expect(page.getByTestId('mcp-reference-config')).toContainText(
            `"url": "${origin}/mcp"`
          )
          await expect(page.locator('body')).not.toContainText('<your instance address>')
        })

        // LAST: the re-boot. A second server discards the session, so it runs last and
        // signs in again.
        await test.step('ADMIN-DASHBOARD-DEV-DOCS-014: a declared BASE_URL wins over the internal request origin', async () => {
          // Deliberately LOOPBACK but on a different host+port than the harness
          // serves on: loopback keeps the transport posture relaxed so the
          // browser still holds the session over plain http, while the differing
          // host+port makes "BASE_URL won" and "the request origin won" two
          // distinguishable outcomes.
          const PUBLIC_ORIGIN = 'http://127.0.0.1:9099'
          await startServerWithSchema(studioApp, {
            adminBootstrap: ADMIN,
            env: { BASE_URL: PUBLIC_ORIGIN },
          })
          await signIn({ email: ADMIN.email, password: ADMIN.password })

          await page.goto('/_admin/api')
          const requestOrigin = new URL(page.url()).origin
          // Positive control: the two candidate origins really differ, so the
          // assertions below can tell which one the page chose.
          expect(requestOrigin).not.toBe(PUBLIC_ORIGIN)

          // `exact` — the create-user curl carries the same origin as a prefix.
          await expect(page.getByText(`${PUBLIC_ORIGIN}/api`, { exact: true })).toBeVisible()
          // The internal address is NOT documented; handing it to a developer
          // would hand them an unreachable host.
          await expect(page.locator('body')).not.toContainText(requestOrigin)

          await page.goto('/_admin/mcp')
          await expect(page.getByTestId('mcp-connect-endpoint')).toContainText(
            `${PUBLIC_ORIGIN}/mcp`
          )
          await expect(page.getByTestId('mcp-reference-config')).toContainText(
            `"url": "${PUBLIC_ORIGIN}/mcp"`
          )
          await expect(page.locator('body')).not.toContainText(requestOrigin)
        })
      }

      // ── Story: ADMIN-DASHBOARD-DEV-DOCS-REGRESSION-3 ──
      {
        // Page state outlives a story: start this one from the default viewport, media and routes.
        await page.setViewportSize({ width: 1280, height: 720 })
        await page.emulateMedia({ colorScheme: null, media: null, reducedMotion: null })
        await page.unrouteAll({ behavior: 'ignoreErrors' })

        // A third split sibling: it walks the two config-introspection surfaces, which
        // neither -REGRESSION nor -REGRESSION-2 opens.
        await test.step('ADMIN-DASHBOARD-DEV-DOCS-REGRESSION-3: an operator reaches both config-introspection surfaces from the Developers nav — GIVEN: an auth-enabled app with the admin signed in', async () => {
          await startServerWithSchema(studioApp, { freshDatabase: true, adminBootstrap: ADMIN })
          await signIn({ email: ADMIN.email, password: ADMIN.password })
          await page.goto('/_admin/api')
        })

        await test.step('ADMIN-DASHBOARD-DEV-DOCS-015: the Developers nav exposes Changelog and Environment rows, and both are reachable', async () => {
          await expect(page.getByTestId('developer-nav-changelog')).toHaveAttribute(
            'href',
            '/_admin/changelog'
          )
          await expect(page.getByTestId('developer-nav-env')).toHaveAttribute('href', '/_admin/env')

          // Following the rows is the point of a nav — an href that 404s is a
          // broken row, and only a navigation can tell the two apart.
          await revealSidebarRow(page, 'developer-nav-changelog')
          await page.getByTestId('developer-nav-changelog').click()
          await expect(page.getByRole('heading', { level: 1 })).toHaveText('Changelog')

          await page.getByTestId('developer-nav-env').click()
          await expect(page.getByRole('heading', { level: 1 })).toHaveText('Environment')
        })
      }

      // ── Story: ADMIN-DASHBOARD-DEV-DOCS-007 ──
      {
        // Page state outlives a story: start this one from the default viewport, media and routes.
        await page.setViewportSize({ width: 1280, height: 720 })
        await page.emulateMedia({ colorScheme: null, media: null, reducedMotion: null })
        await page.unrouteAll({ behavior: 'ignoreErrors' })

        await test.step('ADMIN-DASHBOARD-DEV-DOCS-007: an app with no exposed tools renders the empty state, never a tools list', async () => {
          // GIVEN: an app with no table and no manual automation, admin signed in
          await startServerWithSchema(noToolsApp, { freshDatabase: true, adminBootstrap: ADMIN })
          await signIn({ email: ADMIN.email, password: ADMIN.password })
        })

        await test.step('ADMIN-DASHBOARD-DEV-DOCS-006: the MCP tools section shows the honest empty state', async () => {
          await page.goto('/_admin/mcp')
          const toolsSection = page.getByTestId('mcp-tools-section')
          await expect(toolsSection).toBeVisible()
          await expect(toolsSection.getByText('No tools exposed yet')).toBeVisible()
          await expect(toolsSection.getByText(NO_TOOLS_HINT)).toBeVisible()
          await expect(toolsSection.getByText(/no-mcp-tools-app_/)).toHaveCount(0)
        })
      }

      // ── Story: ADMIN-DASHBOARD-DEV-DOCS-REGRESSION-4 ──
      {
        // Page state outlives a story: start this one from the default viewport, media and routes.
        await page.setViewportSize({ width: 1280, height: 720 })
        await page.emulateMedia({ colorScheme: null, media: null, reducedMotion: null })
        await page.unrouteAll({ behavior: 'ignoreErrors' })

        await test.step('ADMIN-DASHBOARD-DEV-DOCS-REGRESSION-4: a developer opens the configuration as booted, walks one family, and takes the config away', async () => {
          await startServerWithSchema(studioApp, { freshDatabase: true, adminBootstrap: ADMIN })
          await signIn({ email: ADMIN.email, password: ADMIN.password })
        })

        await test.step('ADMIN-DASHBOARD-DEV-DOCS-021: the rail lists only what this instance declares', async () => {
          await page.goto('/_admin/changelog?view=current')
          const rail = page.getByTestId('config-schema-nav-rail')
          await expect(rail.getByTestId('config-schema-rail-tables')).toBeVisible()
          await expect(rail.getByTestId('config-schema-rail-buckets')).toHaveCount(0)
        })

        await test.step('ADMIN-DASHBOARD-DEV-DOCS-024: the overview says configuration lives in code, and offers it whole', async () => {
          await expect(page.getByTestId('config-schema-provenance')).toContainText(
            'Configuration lives in code'
          )
          await expect(page.getByTestId('config-schema-summary')).toBeVisible()
          await expect(page.getByTestId('config-schema-overview').locator('pre')).toHaveCount(0)
          await expect(page.getByTestId('config-schema-export')).toHaveText('Export JSON')
        })

        await test.step('ADMIN-DASHBOARD-DEV-DOCS-022: one family opens as its own address', async () => {
          await page.getByTestId('config-schema-rail-tables').click()
          await expect(page).toHaveURL('/_admin/changelog?view=current&family=tables')
          await expect(page.getByTestId('config-schema-tree').getByText('demandes')).toBeVisible()
          await expect(page.getByTestId('config-schema-overview')).toHaveCount(0)
        })

        await test.step('ADMIN-DASHBOARD-DEV-DOCS-022: back returns to the overview', async () => {
          await page.goBack()
          await expect(page.getByTestId('config-schema-overview')).toBeVisible()
        })

        await test.step('ADMIN-DASHBOARD-DEV-DOCS-025: a narrow operator reaches the same families through the one rail', async () => {
          await page.setViewportSize({ width: 375, height: 900 })
          // The `lg:flex` column is absent rather than merely hidden: `toBeHidden()`
          // would also pass on a column that came back under a broken breakpoint.
          await expect(page.getByTestId('config-schema-nav')).toHaveCount(0)
          await page
            .getByTestId('config-schema-nav-rail')
            .getByTestId('config-schema-rail-tables')
            .click()
          await expect(page).toHaveURL('/_admin/changelog?view=current&family=tables')
          await page.setViewportSize({ width: 1280, height: 900 })
        })

        await test.step('ADMIN-DASHBOARD-DEV-DOCS-023: a stale family clamps rather than 404ing', async () => {
          const response = await page.goto('/_admin/changelog?view=current&family=bogus')
          expect(response?.status()).toBe(200)
          await expect(page.getByTestId('config-schema-overview')).toBeVisible()
        })

        await test.step('ADMIN-DASHBOARD-DEV-DOCS-017: the API route carries no sub-view strip; the request examples are its only tablist', async () => {
          await page.goto('/_admin/api')
          await expect(page.getByRole('tablist', { name: 'Request examples' })).toBeVisible()
          await expect(page.getByTestId('api-docs-examples')).toBeVisible()
          await expect(page.getByRole('tablist', { name: 'API sub-views' })).toHaveCount(0)
          await expect(page.getByRole('tab', { name: 'Keys', exact: true })).toHaveCount(0)
        })

        await test.step('ADMIN-DASHBOARD-DEV-DOCS-018: a keyless instance answers an old ?tab=keys address with the reference, and offers no key pointer or manager', async () => {
          // `studioApp` declares no `auth.apiKeys`.
          const response = await page.goto('/_admin/api?tab=keys')
          expect(response?.status()).toBe(200)
          await expect(page.getByTestId('api-docs-examples')).toBeVisible()
          await expect(page.getByRole('link', { name: 'Manage keys', exact: true })).toHaveCount(0)
          await expect(page.getByRole('region', { name: 'Your API keys' })).toHaveCount(0)
        })

        await test.step('ADMIN-DASHBOARD-DEV-DOCS-019: the MCP route renders its reference directly, with no sub-view strip, and answers an old ?tab=clients address with that reference', async () => {
          await page.goto('/_admin/mcp')
          await expect(page.getByTestId('mcp-connect-endpoint')).toBeVisible()
          await expect(page.getByRole('tablist', { name: 'MCP sub-views' })).toHaveCount(0)
          await expect(page.getByRole('tab', { name: 'Clients', exact: true })).toHaveCount(0)

          const stale = await page.goto('/_admin/mcp?tab=clients')
          expect(stale?.status()).toBe(200)
          await expect(page.getByTestId('mcp-connect-endpoint')).toBeVisible()
          await expect(
            page.getByRole('region', { name: 'Connected clients are not listed yet' })
          ).toHaveCount(0)
          await expect(page.getByRole('tablist', { name: 'MCP sub-views' })).toHaveCount(0)
        })

        await test.step('ADMIN-DASHBOARD-DEV-DOCS-020: each Developer page shows one visible h1 naming it, a description under it, and the name on the breadcrumb leaf', async () => {
          for (const [path, name] of DEVELOPER_PAGE_HEADERS) {
            await page.goto(path)
            const h1 = page.getByRole('heading', { level: 1 })
            // Exactly one: two `h1`s is as broken an outline as none
            await expect(h1).toHaveCount(1)
            await expect(h1).toHaveText(name)
            // Visible as a header — measured, since `toBeVisible()` is true of
            // a 1px `sr-only` clip — with its sentence beneath it
            expect((await h1.boundingBox())?.height ?? 0).toBeGreaterThan(8)
            await expect(h1.locator('xpath=following-sibling::p[1]')).toBeVisible()
            // Scoped to the Breadcrumb: an unscoped `[aria-current="page"]`
            // matches the SIDEBAR row first, the sidebar preceding the content
            // column in the DOM.
            await expect(
              page.getByRole('navigation', { name: 'Breadcrumb' }).locator('[aria-current="page"]')
            ).toHaveText(name)
          }
        })
      }

      await test.step('ADMIN-DASHBOARD-DEV-DOCS-026: the Developers code blocks stay legible when the console renders dark', async () => {
        await page.emulateMedia({ colorScheme: 'dark' })
        for (const route of DEVELOPER_CODE_ROUTES) {
          await page.goto(route)
          await expect(page.locator('html'), route).toHaveClass(/dark/)
          const worst = await page.evaluate(worstCodeBlockContrast)
          expect(worst, `${route} rendered no fenced code block`).toBeGreaterThan(0)
          expect(worst, `${route} paints a code token illegibly`).toBeGreaterThanOrEqual(4.5)
        }
        await page.emulateMedia({ colorScheme: null })
      })

      await test.step('ADMIN-DASHBOARD-DEV-DOCS-029: the request examples of an app with tables are commented in French, each naming its table', async () => {
        await page.goto('/_admin/api')
        const examples = page.getByTestId('api-docs-examples')
        await expectListCallCommentedBy(page, 'clients', /^#.*clients/i)
        await page
          .context()
          .addCookies([{ name: 'sovrium_language', value: 'fr', url: new URL(page.url()).origin }])
        await page.goto('/_admin/api')
        await expectListCallCommentedBy(page, 'clients', /^#.*clients/i)
        await expect(examples).toContainText('Créer un enregistrement')
        await page.getByRole('tab', { name: 'cURL' }).click()
        await expect(page.getByRole('tabpanel', { name: 'cURL' })).toContainText(
          /# Lister «\s?clients\s?» \(la session admin de ce navigateur authentifie l’appel\)/i
        )
        await page.getByRole('tab', { name: 'JavaScript' }).click()
        await expect(page.getByRole('tabpanel', { name: 'JavaScript' })).toContainText(
          /\/\/ Lister «\s?clients\s?» depuis ce navigateur \(le cookie de session est inclus\)/i
        )
        const body = (await page.locator('main, #admin-surface-content').first().innerText()) ?? ''
        expect(body).not.toContain('$record.')
        expect(body).not.toContain('$t:')
        await page.context().clearCookies({ name: 'sovrium_language' })
      })

      await test.step('ADMIN-DASHBOARD-DEV-DOCS-028: an operator who reads French gets the API and MCP code comments in French, the no-tables examples included', async () => {
        await startServerWithSchema(noTablesApp, { freshDatabase: true, adminBootstrap: ADMIN })
        await signIn({ email: ADMIN.email, password: ADMIN.password })
        await page.goto('/_admin/api')
        await page
          .context()
          .addCookies([{ name: 'sovrium_language', value: 'fr', url: new URL(page.url()).origin }])
        await page.goto('/_admin/api')
        const http = page.getByTestId('api-docs-examples')
        await expect(http).toContainText(
          'GET  /api/tables/{table}/records      # Lister les enregistrements d’une table'
        )
        await expect(http).not.toContainText('$t:')
        await expect(page.getByTestId('api-docs-create-user')).toContainText(
          '# POST /api/auth/admin/create-user — créer un compte'
        )
        await page.goto('/_admin/mcp')
        const register = page.getByTestId('mcp-connect-register')
        await expect(register).toContainText(
          '# POST /api/auth/oauth2/register — émettre un identifiant MCP (RFC 7591)'
        )
        await expect(register).not.toContainText('$t:')
        await page.context().clearCookies({ name: 'sovrium_language' })
      })

      await test.step('ADMIN-DASHBOARD-DEV-DOCS-030: the request examples name each table by its label, in the operator’s language, on a comment line of its own', async () => {
        await startServerWithSchema(labelledTablesApp, {
          freshDatabase: true,
          adminBootstrap: ADMIN,
        })
        await signIn({ email: ADMIN.email, password: ADMIN.password })
        const facts = (await (await page.request.get('/api/admin/instance')).json()) as {
          readonly exampleTableLabel?: string
          readonly tables?: ReadonlyArray<{ readonly name: string; readonly label?: string }>
        }
        expect(facts.tables).toEqual([
          { name: 'site_visits', label: 'Site visits' },
          { name: 'clients', label: 'Clients' },
        ])
        expect(facts.exampleTableLabel).toBe('Site visits')
        await page.goto('/_admin/api')
        await expectListCallCommentedBy(page, 'site_visits', /^#.*Site visits/)
        const english = await exampleLines(page)
        expect(english.filter((line) => /^GET\s/.test(line) && line.includes('#'))).toEqual([])
        await page
          .context()
          .addCookies([{ name: 'sovrium_language', value: 'fr', url: new URL(page.url()).origin }])
        await page.goto('/_admin/api')
        await expectListCallCommentedBy(page, 'site_visits', /^#.*Visites/)
      })

      await test.step('ADMIN-DASHBOARD-DEV-DOCS-031: Environment offers its search and filters only when the app declares a variable', async () => {
        await startServerWithSchema(studioApp, { freshDatabase: true, adminBootstrap: ADMIN })
        await signIn({ email: ADMIN.email, password: ADMIN.password })
        await page.goto('/_admin/env')
        await expect(page.getByRole('heading', { level: 1 })).toHaveText('Environment')
        for (const control of envControls(page)) await expect(control).toHaveCount(0)
        await startServerWithSchema(declaredEnvApp, { freshDatabase: true, adminBootstrap: ADMIN })
        await signIn({ email: ADMIN.email, password: ADMIN.password })
        await page.goto('/_admin/env')
        for (const control of envControls(page)) await expect(control).toBeVisible()
      })

      await test.step('ADMIN-DASHBOARD-DEV-DOCS-032: the API page draws no empty paragraph under the Access and Request examples headings', async () => {
        // GIVEN: an admin signed in
        await startServerWithSchema(studioApp, { adminBootstrap: ADMIN })
        await signIn({ email: ADMIN.email, password: ADMIN.password })

        // WHEN: the admin opens the API page
        await page.goto('/_admin/api')
        await expect(page.getByRole('heading', { name: 'Request examples' })).toBeVisible()

        // THEN: no paragraph holds nothing, which a screen reader would stop on
        const blank = await page
          .locator('#admin-surface-content p')
          .evaluateAll(
            (paragraphs) =>
              paragraphs.filter((paragraph) => paragraph.textContent?.trim() === '').length
          )
        expect(blank).toBe(0)
      })

      // ── Story: ADMIN-DASHBOARD-DEV-DOCS-REGRESSION-5 ──
      {
        // Page state outlives a story: start this one from the default viewport, media and routes.
        await page.setViewportSize({ width: 1280, height: 720 })
        await page.emulateMedia({ colorScheme: null, media: null, reducedMotion: null })
        await page.unrouteAll({ behavior: 'ignoreErrors' })

        // Connecting Claude: every boot that turns MCP on is a spawn boot, since the
        // MCP module reads MCP_ENABLED and MCP_MOUNT_PATH once, at boot.
        await test.step('ADMIN-DASHBOARD-DEV-DOCS-033: with MCP on, the card gives the address, three steps and what Claude will reach', async () => {
          await startServerWithSchema(studioApp, {
            ...mcpOn({ BASE_URL: '' }),
            freshDatabase: true,
          })
          await signIn({ email: ADMIN.email, password: ADMIN.password })
          await page.goto('/_admin/mcp')
          const origin = new URL(page.url()).origin
          const card = connectCard(page)
          await expect(card.getByRole('heading', { name: 'Connect Claude' })).toBeVisible()
          await expect(card.getByTestId('mcp-connect-endpoint')).toContainText(`${origin}/mcp`)
          await expect(page.getByTestId('mcp-connect-endpoint')).toHaveCount(1)
          await expect(card.getByRole('button', { name: /copy/i })).toBeVisible()
          const steps = card.getByRole('list').getByRole('listitem')
          await expect(steps).toHaveCount(3)
          await expect(steps.nth(0)).toContainText('custom connector')
          await expect(steps.nth(1)).toContainText('Paste')
          await expect(steps.nth(2)).toContainText('Sign in')
          await expect(steps.nth(2)).toContainText('Allow')
          await expect(card).toContainText('only what their account can')
          await expect(card).not.toContainText('opens to AI')
          await expect(card).not.toContainText('API key')
        })

        await test.step('ADMIN-DASHBOARD-DEV-DOCS-045: the card says in one line that Claude does what the account may do, and warns of no table', async () => {
          const card = connectCard(page)
          await expect(card.getByTestId('mcp-connect-roles')).toHaveCount(1)
          await expect(card.getByTestId('mcp-connect-roles')).toContainText(
            'what their role can do'
          )
          await expect(card).not.toContainText('no table')
          await expect(page.getByTestId('mcp-connect-no-tables')).toHaveCount(0)
        })

        await test.step('ADMIN-DASHBOARD-DEV-DOCS-036: with no public BASE_URL, the card asks for BASE_URL set to the public https address', async () => {
          const note = connectCard(page).getByTestId('mcp-connect-base-url')
          await expect(note).toContainText('BASE_URL')
          await expect(note).toContainText('https')
        })

        await test.step('ADMIN-DASHBOARD-DEV-DOCS-041: with nobody connected, the connected AI clients list says so and shows no row', async () => {
          const section = connectedClients(page)
          await expect(section.getByRole('heading', { name: 'Connected AI clients' })).toBeVisible()
          await expect(section).toContainText('No one has connected an AI client yet.')
          await expect(section.getByRole('alert')).toHaveCount(0)
          await expect(section.getByRole('row').filter({ hasText: '@' })).toHaveCount(0)
        })

        await test.step('ADMIN-DASHBOARD-DEV-DOCS-046: with a network rule covering the API the card warns that hosted Claude is refused outside the listed networks, and a console-only rule draws no warning', async () => {
          await startServerWithSchema(
            {
              ...studioApp,
              auth: {
                ...studioApp.auth,
                networkAccess: [
                  { roles: ['member'], surfaces: ['api'], allow: ['203.0.113.0/24'] },
                ],
              },
            },
            { ...mcpOn(), freshDatabase: true }
          )
          await signIn({ email: ADMIN.email, password: ADMIN.password })
          await page.goto('/_admin/mcp')
          const card = connectCard(page)
          await expect(card.getByTestId('mcp-connect-endpoint')).toBeVisible()
          const warning = card.getByTestId('mcp-connect-network')
          await expect(warning).toBeVisible()
          await expect(warning).toContainText('networkAccess')
          await expect(warning).not.toContainText(/\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3}/)

          await startServerWithSchema(
            {
              ...studioApp,
              auth: {
                ...studioApp.auth,
                networkAccess: [
                  { surfaces: ['console'], allow: ['203.0.113.0/24', '127.0.0.0/8', '::1'] },
                ],
              },
            },
            { ...mcpOn(), freshDatabase: true }
          )
          await signIn({ email: ADMIN.email, password: ADMIN.password })
          await page.goto('/_admin/mcp')
          await expect(connectCard(page).getByTestId('mcp-connect-endpoint')).toBeVisible()
          await expect(page.getByTestId('mcp-connect-network')).toHaveCount(0)
        })

        await test.step('ADMIN-DASHBOARD-DEV-DOCS-034: with MCP mounted at /api/mcp, the card and the reference configuration print that path', async () => {
          await startServerWithSchema(studioApp, {
            ...mcpOn({ MCP_MOUNT_PATH: '/api/mcp' }),
            freshDatabase: true,
          })
          await signIn({ email: ADMIN.email, password: ADMIN.password })
          expect(await discoverMcpResourceIdentifier(request)).toMatch(/\/api\/mcp$/)
          await page.goto('/_admin/mcp')
          const origin = new URL(page.url()).origin
          await expect(connectCard(page).getByTestId('mcp-connect-endpoint')).toContainText(
            `${origin}/api/mcp`
          )
          await expect(page.getByTestId('mcp-reference-config')).toContainText(
            `"url": "${origin}/api/mcp"`
          )
          await expect(page.getByTestId('mcp-reference-config')).not.toContainText(
            `"url": "${origin}/mcp"`
          )
        })

        // -043, -039 and -042 share one boot: the member's grant the read is
        // checked against is the row the list shows and the admin disconnects.
        let serverUrl = ''
        let connected = { clientId: '', accessToken: '', refreshToken: '' }

        await test.step('ADMIN-DASHBOARD-DEV-DOCS-043: the connected AI clients read answers an admin, and 404 to a member for a real grant as for a made-up one', async () => {
          const server = await startServerWithSchema(studioApp, {
            ...mcpOn(),
            freshDatabase: true,
          })
          serverUrl = server.url
          connected = await memberConnectsRegisteredClient(
            oauthClient,
            request,
            createAuthenticatedMember,
            'Atelier desktop assistant'
          )
          const member = await playwright.request.newContext({ baseURL: server.url })
          try {
            const signedIn = await member.post('/api/auth/sign-in/email', {
              data: { email: MEMBER.email, password: MEMBER.password },
            })
            expect(signedIn.ok()).toBe(true)
            await signIn({ email: ADMIN.email, password: ADMIN.password })
            const asAdmin = await page.request.get('/api/admin/mcp/clients')
            expect(asAdmin.status()).toBe(200)
            const { clients } = (await asAdmin.json()) as {
              clients: ReadonlyArray<{ id: string; account: { email: string } }>
            }
            const grantId = clients.find((entry) => entry.account.email === MEMBER.email)?.id ?? ''
            expect(grantId).not.toBe('')
            expect((await member.get('/api/admin/mcp/clients')).status()).toBe(404)
            expect(
              (await member.post(`/api/admin/mcp/clients/${grantId}/disconnect`)).status()
            ).toBe(404)
            expect(
              (
                await member.post('/api/admin/mcp/clients/grant-that-does-not-exist/disconnect')
              ).status()
            ).toBe(404)
            const after = (await (await page.request.get('/api/admin/mcp/clients')).json()) as {
              clients: ReadonlyArray<{ id: string }>
            }
            expect(after.clients.map((entry) => entry.id)).toContain(grantId)
            expect(
              (
                await page.request.post(
                  '/api/admin/mcp/clients/grant-that-does-not-exist/disconnect'
                )
              ).status()
            ).toBe(404)
          } finally {
            await member.dispose()
          }
        })

        await test.step('ADMIN-DASHBOARD-DEV-DOCS-039: the list shows the member, her registered client, not verified, and when she connected', async () => {
          await page.goto('/_admin/mcp')
          const rows = connectedClients(page).getByRole('row').filter({ hasText: MEMBER.email })
          await expect(rows).toHaveCount(1)
          await expect(rows.first()).toContainText('Atelier desktop assistant')
          await expect(rows.first()).toContainText('Registered client, not verified')
          await expect(rows.first()).toContainText(String(new Date().getUTCFullYear()))
          await expect(
            connectedClients(page).getByRole('row').filter({ hasText: '@harness.example' })
          ).toHaveCount(0)
        })

        await test.step('ADMIN-DASHBOARD-DEV-DOCS-042: the admin disconnects her client after confirming; it can neither refresh nor call MCP, and the audit log records it', async () => {
          const client = await playwright.request.newContext({ baseURL: serverUrl })
          try {
            const callMcp = (token: string) =>
              client.post('/mcp', {
                headers: buildMcpRequestHeaders('tools/list', {}, asBearer(token)),
                data: buildMcpRequestBody(1, 'tools/list', {}),
              })
            const refresh = (refreshToken: string) =>
              client.post('/api/auth/oauth2/token', {
                form: {
                  grant_type: 'refresh_token',
                  refresh_token: refreshToken,
                  client_id: connected.clientId,
                },
              })
            expect((await callMcp(connected.accessToken)).status()).toBe(200)
            const refreshed = await refresh(connected.refreshToken)
            expect(refreshed.status()).toBe(200)
            const { access_token: accessToken, refresh_token: refreshToken } =
              (await refreshed.json()) as { access_token: string; refresh_token: string }
            const row = connectedClients(page).getByRole('row').filter({ hasText: MEMBER.email })
            await row.getByRole('button', { name: 'Disconnect' }).click()
            const confirm = page.getByRole('alertdialog')
            await expect(confirm).toContainText('Atelier desktop assistant')
            await expect(confirm).toContainText(MEMBER.email)
            await confirm.getByRole('button', { name: 'Disconnect' }).click()
            await expect(
              connectedClients(page).getByRole('row').filter({ hasText: MEMBER.email })
            ).toHaveCount(0)
            expect((await refresh(refreshToken)).ok()).toBe(false)
            expect((await callMcp(accessToken)).status()).toBe(401)
            await page.goto('/_admin/audit-log')
            await expect(
              page.getByRole('row').filter({ hasText: 'Disconnected an AI client' }).first()
            ).toBeVisible()
          } finally {
            await client.dispose()
          }
        })

        await test.step('ADMIN-DASHBOARD-DEV-DOCS-035: with MCP off, the card says so, names the switch, and gives no steps', async () => {
          await startServerWithSchema(noToolsApp, { adminBootstrap: ADMIN, freshDatabase: true })
          await signIn({ email: ADMIN.email, password: ADMIN.password })
          await page.goto('/_admin/mcp')
          const card = connectCard(page)
          await expect(card).toContainText('MCP is off')
          await expect(card).toContainText('MCP_ENABLED=true')
          await expect(card).toContainText('restart')
          await expect(card.getByRole('listitem')).toHaveCount(0)
          await expect(card).not.toContainText('only what their account can')
          await expect(page.getByTestId('mcp-tools-section')).toBeVisible()
        })

        await test.step('ADMIN-DASHBOARD-DEV-DOCS-040: a client identified by its metadata document is listed under "Identified by" with its host, never as verified', async () => {
          const served = await serveClaudeDocument()
          try {
            await startServerWithSchema(studioApp, {
              ...mcpOn(),
              env: { MCP_ENABLED: 'true', ...served.serverEnv },
              freshDatabase: true,
            })
            await createAuthenticatedMember(MEMBER)
            await memberAllowsClaudeByDocument(page, request, served.url(CLAUDE_DOCUMENT_PATH))
            await signIn({ email: ADMIN.email, password: ADMIN.password })
            await page.goto('/_admin/mcp')
            const row = connectedClients(page).getByRole('row').filter({ hasText: MEMBER.email })
            await expect(row).toHaveCount(1)
            await expect(row).toContainText('Claude')
            const identifiedBy = await cellUnderHeading(page, row, 'Identified by')
            await expect(identifiedBy).toContainText('claude-client.test')
            await expect(identifiedBy).not.toContainText('Registered client')
            await expect(connectedClients(page)).not.toContainText(/\bVerified\b/)
          } finally {
            await served.close()
          }
        })

        await test.step('ADMIN-DASHBOARD-DEV-DOCS-044: the connected AI clients list says, under an "Access" column, whether each connection may read only or read and change, and offers no way to change it', async () => {
          // GIVEN: MCP on, a table AI may change, and a member who connected
          // "Atelier Sync" leaving read only chosen and "Atelier Desk" choosing read and change
          await startServerWithSchema(
            {
              ...studioApp,
              tables: [
                {
                  name: 'demandes',
                  fields: [{ name: 'subject', type: 'single-line-text' }],
                  permissions: {
                    read: ['admin', 'member'],
                    create: ['admin', 'member'],
                    update: ['admin', 'member'],
                  },
                },
              ],
            },
            { ...mcpOn(), freshDatabase: true }
          )
          await createAuthenticatedMember(MEMBER)
          const callback = 'http://localhost:33418/callback'
          await page.route('http://localhost:33418/**', (route) =>
            route.fulfill({ status: 200, contentType: 'text/html', body: '<p>ok</p>' })
          )
          const allowThroughScreen = async (clientName: string, readAndChange: boolean) => {
            const { client_id } = await oauthClient.registerClient({
              clientName,
              redirectUris: [callback],
              applicationType: 'native',
              tokenEndpointAuthMethod: 'none',
            })
            const pkce = await generatePkcePair()
            const params = new URLSearchParams({
              response_type: 'code',
              client_id,
              redirect_uri: callback,
              scope: 'openid offline_access',
              state: `console-access-${clientName.length}`,
              code_challenge: pkce.codeChallenge,
              code_challenge_method: 'S256',
              resource: await discoverMcpResourceIdentifier(page.request),
            })
            await page.goto(`/api/auth/oauth2/authorize?${params.toString()}`)
            await expect(page).toHaveURL(/\/oauth\/consent\?/)
            if (readAndChange) await page.getByRole('radio', { name: 'Read and change' }).check()
            await page.locator('#oauth-consent-allow').click()
            await page.waitForURL((url) => url.href.startsWith(callback))
          }
          await allowThroughScreen('Atelier Sync', false)
          await allowThroughScreen('Atelier Desk', true)

          // WHEN: the admin signs in and opens the MCP page
          await signIn({ email: ADMIN.email, password: ADMIN.password })
          await page.goto('/_admin/mcp')

          // THEN: under the "Access" column, each row says what its client may do,
          // in the words the person read when she chose
          const rowFor = (clientName: string) =>
            connectedClients(page).getByRole('row').filter({ hasText: clientName })
          // the list is drawn after load: wait for both rows before reading the headings
          await expect(rowFor('Atelier Sync')).toHaveCount(1)
          await expect(rowFor('Atelier Desk')).toHaveCount(1)
          await expect(await cellUnderHeading(page, rowFor('Atelier Sync'), 'Access')).toHaveText(
            'Read only'
          )
          await expect(await cellUnderHeading(page, rowFor('Atelier Desk'), 'Access')).toHaveText(
            'Read and change'
          )

          // AND: the choice is hers: the cell offers the operator nothing to change it
          const accessCell = await cellUnderHeading(page, rowFor('Atelier Sync'), 'Access')
          await expect(accessCell.getByRole('button')).toHaveCount(0)
          await expect(accessCell.getByRole('combobox')).toHaveCount(0)
        })

        await test.step('ADMIN-DASHBOARD-DEV-DOCS-047: on a phone, a connection reads as an item whose access is uncovered and whose Disconnect asks first', async () => {
          // Re-boot: one member's assistant, connected read only
          await startServerWithSchema(studioApp, { ...mcpOn(), freshDatabase: true })
          await memberConnectsRegisteredClient(oauthClient, request, createAuthenticatedMember, {
            name: 'Atelier desktop assistant',
            access: 'read',
          })
          await page.setViewportSize({ width: 390, height: 844 })
          await signIn({ email: ADMIN.email, password: ADMIN.password })
          await page.goto('/_admin/mcp')
          const item = connectedClients(page)
            .locator('[data-table-phone-row]')
            .filter({ hasText: 'Atelier desktop assistant' })
          await expect(item).toHaveCount(1)
          const access = item.getByText('Read only', { exact: true })
          await access.scrollIntoViewIfNeeded()
          await expect(access).toBeInViewport({ ratio: 1 })
          const uncovered = await access.evaluate((element) => {
            const box = element.getBoundingClientRect()
            const hit = document.elementFromPoint(
              box.left + box.width / 2,
              box.top + box.height / 2
            )
            return hit !== null && element.contains(hit)
          })
          expect(uncovered, 'the access words are the topmost thing where they are drawn').toBe(
            true
          )
          await item.getByRole('button', { name: 'Disconnect' }).click()
          const confirm = page.getByRole('alertdialog')
          await expect(confirm).toContainText('Atelier desktop assistant')
          await expect(confirm).toContainText(MEMBER.email)
          await confirm.getByRole('button', { name: 'Cancel' }).click()
          await page.setViewportSize({ width: 1280, height: 720 })
        })

        await test.step('ADMIN-DASHBOARD-DEV-DOCS-048: the audit log says in words the access a person gave her client, the one it had before, and who ended a connection', async () => {
          // GIVEN: MCP on, a table AI may change, and a member who connected her
          // assistant able to read and change, then narrowed it to read only herself
          await startServerWithSchema(
            {
              ...studioApp,
              tables: [
                {
                  name: 'demandes',
                  fields: [{ name: 'subject', type: 'single-line-text' }],
                  permissions: {
                    read: ['admin', 'member'],
                    create: ['admin', 'member'],
                    update: ['admin', 'member'],
                  },
                },
              ],
            },
            { ...mcpOn(), freshDatabase: true }
          )
          await memberConnectsRegisteredClient(
            oauthClient,
            request,
            createAuthenticatedMember,
            'Atelier desktop assistant'
          )
          const { connections } = (await (
            await request.get('/api/account/connected-apps')
          ).json()) as {
            readonly connections: ReadonlyArray<{ readonly id: string; readonly access: string }>
          }
          expect(connections.map((connection) => connection.access)).toEqual(['full'])
          const narrowed = await request.patch(
            `/api/account/connected-apps/${connections[0]!.id}`,
            {
              data: { access: 'read' },
            }
          )
          expect(narrowed.status(), await narrowed.text()).toBe(200)

          // AND: the admin then disconnects it from the MCP page
          await signIn({ email: ADMIN.email, password: ADMIN.password })
          await page.goto('/_admin/mcp')
          await connectedClients(page)
            .getByRole('row')
            .filter({ hasText: MEMBER.email })
            .getByRole('button', { name: 'Disconnect' })
            .click()
          await page.getByRole('alertdialog').getByRole('button', { name: 'Disconnect' }).click()
          await expect(
            connectedClients(page).getByRole('row').filter({ hasText: MEMBER.email })
          ).toHaveCount(0)

          /** A fact under the open audit event's Details. */
          const detail = (term: string) =>
            page
              .getByRole('dialog', { name: 'Audit event' })
              .getByRole('term')
              .filter({ hasText: /^Details$/ })
              .locator('xpath=following-sibling::*[1]')
              .getByRole('term')
              .filter({ hasText: new RegExp(`^${term}$`) })
              .locator('xpath=following-sibling::*[1]')

          // WHEN: the operator opens the access change in the audit log
          await page.goto('/_admin/audit-log')
          await page.getByRole('cell', { name: 'Changed an AI client’s access' }).first().click()

          // THEN: its details say the access in the words the person chose from
          await expect(detail('Access')).toHaveText('Read only')
          await expect(detail('Previous access')).toHaveText('Read and change')

          // WHEN: the operator opens the disconnect
          await page.goto('/_admin/audit-log')
          await page.getByRole('cell', { name: 'Disconnected an AI client' }).first().click()

          // THEN: its cause says an administrator ended it, never the stored code
          await expect(detail('Cause')).toHaveText('An administrator disconnected it')
          await expect(detail('Cause')).not.toHaveText('operator')
        })
      }
    }
  )
})

test.describe('US-ADMIN-CONSOLE-DASHBOARD-DEVELOPER-DOCS: the config-introspection rows (ADR-022 A1)', () => {
  test(
    'ADMIN-DASHBOARD-DEV-DOCS-015: the Developers nav exposes Changelog + Environment rows linking to /_admin/changelog and /_admin/env',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: an auth-enabled app (dashboard auto-mounts) and the admin signed in
      await startServerWithSchema(studioApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: the admin opens any dashboard surface (the persistent shell carries the sidebar)
      await page.goto('/_admin/api')

      // THEN: the two config-introspection surfaces authorised by ADR-022
      // amendment A1 are reachable from the Developers section. They belong
      // here rather than in the Data nav because they reflect CONFIG, not
      // runtime data — the Data destinations answer "what rows exist", these
      // answer "what is this instance running".
      //
      // The first row is CHANGELOG: the boot ledger, with the configuration as booted
      // beside it at `?view=current` (ADR-022 amendment A6). `-021`..`-025` below walk
      // both.
      const devNav = page.getByRole('navigation', { name: 'Console' })
      await expect(devNav).toBeVisible()
      await expect(page.getByTestId('developer-nav-changelog')).toHaveAttribute(
        'href',
        '/_admin/changelog'
      )
      await expect(page.getByTestId('developer-nav-env')).toHaveAttribute('href', '/_admin/env')

      // AND: the section's other rows are there too.
      await expect(page.getByTestId('developer-nav-api')).toHaveAttribute('href', '/_admin/api')
      await expect(page.getByTestId('developer-nav-mcp')).toHaveAttribute('href', '/_admin/mcp')
    }
  )

  test(
    'ADMIN-DASHBOARD-DEV-DOCS-017: the API route carries no sub-view strip — its only tablist is the request examples — and on an instance with API keys its Manage keys link leads to /_admin/api-keys',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: an auth-enabled app declaring NO `auth.apiKeys`, admin signed in
      await startServerWithSchema(studioApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: the admin opens the API route
      await page.goto('/_admin/api')

      // THEN: keys have ONE home, Developers › API keys, so this page has no Reference
      // / Keys strip. The request examples are its only tablist — the positive control
      // for the absence.
      await expect(page.getByRole('tablist', { name: 'Request examples' })).toBeVisible()
      await expect(page.getByTestId('api-docs-examples')).toBeVisible()
      await expect(page.getByRole('tablist')).toHaveCount(1)
      await expect(page.getByRole('tablist', { name: 'API sub-views' })).toHaveCount(0)
      await expect(page.getByRole('tab', { name: 'Keys', exact: true })).toHaveCount(0)

      // GIVEN: the same app with API keys enabled
      await startServerWithSchema(
        { ...studioApp, auth: { ...studioApp.auth, apiKeys: true } },
        { adminBootstrap: ADMIN, freshDatabase: true }
      )
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await page.goto('/_admin/api')

      // WHEN: the admin follows the access card's pointer
      await page.getByRole('link', { name: 'Manage keys', exact: true }).click()

      // THEN: it leads to the one place keys are created and revoked
      await expect(page).toHaveURL('/_admin/api-keys')
      await expect(page.getByRole('region', { name: 'Your API keys' })).toBeVisible()
    }
  )

  test(
    'ADMIN-DASHBOARD-DEV-DOCS-018: on an instance declaring no auth.apiKeys, the API route answers 200 — an old ?tab=keys address included — and offers no key pointer and no key manager',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: an auth-enabled app declaring NO `auth.apiKeys`, admin signed in
      await startServerWithSchema(studioApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: the admin follows an address saved when the page had a Keys tab
      const response = await page.goto('/_admin/api?tab=keys')

      // THEN: the route still answers 200 with the reference — a stale query
      // is ignored, never a 404
      expect(response?.status()).toBe(200)
      await expect(page.getByTestId('api-docs-examples')).toBeVisible()

      // AND: no pointer to keys and no manager — the key endpoints are not
      // mounted on this instance, and a link to a 404 is worse than none. An
      // empty manager would read as "you have no keys yet", an invitation to
      // create one against endpoints that do not exist.
      await expect(page.getByRole('link', { name: 'Manage keys', exact: true })).toHaveCount(0)
      await expect(page.getByRole('region', { name: 'Your API keys' })).toHaveCount(0)
    }
  )

  test(
    'ADMIN-DASHBOARD-DEV-DOCS-019: the MCP route renders its reference directly — no sub-view strip, no Clients half — and an old ?tab=clients address answers 200 with that reference',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: an auth-enabled app, admin signed in
      await startServerWithSchema(studioApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: the admin opens the MCP route
      await page.goto('/_admin/mcp')

      // THEN: the reference — how to connect, which is what an operator opens
      // this page for — renders directly, with no strip above it. A tab whose whole
      // content is an apology for its own absence would be a dead end.
      await expect(page.getByTestId('mcp-connect-endpoint')).toBeVisible()
      await expect(page.getByRole('tablist', { name: 'MCP sub-views' })).toHaveCount(0)
      await expect(page.getByRole('tab', { name: 'Clients', exact: true })).toHaveCount(0)
      await expect(
        page.getByRole('region', { name: 'Connected clients are not listed yet' })
      ).toHaveCount(0)

      // WHEN: the admin follows an address saved when the page had a Clients tab
      const stale = await page.goto('/_admin/mcp?tab=clients')

      // THEN: a stale query is ignored, never a 404 — the route answers with the
      // reference, as `/api?tab=keys` does (`-018`)
      expect(stale?.status()).toBe(200)
      await expect(page.getByTestId('mcp-connect-endpoint')).toBeVisible()
      await expect(page.getByRole('tablist', { name: 'MCP sub-views' })).toHaveCount(0)
      await expect(
        page.getByRole('region', { name: 'Connected clients are not listed yet' })
      ).toHaveCount(0)
    }
  )

  // ─── ONE VISIBLE HEADER PER PAGE ───
  //
  // Every Developers page names itself with a visible h1 and a description beneath it,
  // so a page opening on a list still says what the page is.
  test(
    'ADMIN-DASHBOARD-DEV-DOCS-020: each Developers page shows its title and description as the visible page header — one h1 naming the page, a description beneath it',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: an auth-enabled app, admin signed in
      await startServerWithSchema(studioApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      for (const [path, name] of DEVELOPER_PAGE_HEADERS) {
        // WHEN: the admin opens the page
        await page.goto(path)

        // THEN: exactly one h1, naming the page — two is as broken an outline
        // as none
        const h1 = page.getByRole('heading', { level: 1 })
        await expect(h1).toHaveCount(1)
        await expect(h1).toHaveText(name)

        // AND: it is VISIBLE as a header, not a 1px `sr-only` clip.
        // `toBeVisible()` is true of a clipped heading, so the box is measured:
        // a header a reader sees is wider and taller than one pixel.
        const box = await h1.boundingBox()
        expect(box?.width ?? 0, `${path}: the h1 is clipped to assistive tech`).toBeGreaterThan(8)
        expect(box?.height ?? 0, `${path}: the h1 is clipped to assistive tech`).toBeGreaterThan(8)

        // AND: a description sits beneath it — a sentence, below the title
        const description = h1.locator('xpath=following-sibling::p[1]')
        await expect(description, `${path}: no description under the title`).toBeVisible()
        expect(((await description.innerText()) ?? '').trim().length).toBeGreaterThan(20)
        const below = await description.boundingBox()
        expect(below?.y ?? 0).toBeGreaterThan(box?.y ?? Number.POSITIVE_INFINITY)

        // AND: the trail still names the page
        await expect(
          page.getByRole('navigation', { name: 'Breadcrumb' }).locator('[aria-current="page"]')
        ).toHaveText(name)
      }
    }
  )

  test(
    'ADMIN-DASHBOARD-DEV-DOCS-031: Environment offers its search and filters only when the app declares a variable to search',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: an app declaring no variable of its own
      await startServerWithSchema(studioApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: the operator opens Environment
      await page.goto('/_admin/env')
      await expect(page.getByRole('heading', { level: 1 })).toHaveText('Environment')

      // THEN: no search box and no filter is drawn — there is nothing to narrow
      for (const control of envControls(page)) await expect(control).toHaveCount(0)

      // WHEN: the same operator opens it on an app declaring one variable
      await startServerWithSchema(declaredEnvApp, { freshDatabase: true, adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await page.goto('/_admin/env')

      // THEN (control): the search box and both filters are there
      for (const control of envControls(page)) await expect(control).toBeVisible()
    }
  )
})

test.describe('US-ADMIN-CONSOLE-DASHBOARD-DEVELOPER-DOCS: the MCP tools empty branch (app with no table and no manual automation)', () => {
  test(
    'ADMIN-DASHBOARD-DEV-DOCS-007: an app with no exposed tools renders the empty state, never a tools list',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // WHEN: the admin opens the MCP page of an app with no table and no manual automation
      // THEN: the tools section shows the empty state and lists no tool
      // GIVEN: an app with no table and no manual automation, admin signed in
      await startServerWithSchema(noToolsApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      await test.step('ADMIN-DASHBOARD-DEV-DOCS-006: the MCP tools section shows the honest empty state', async () => {
        await page.goto('/_admin/mcp')
        const toolsSection = page.getByTestId('mcp-tools-section')
        await expect(toolsSection).toBeVisible()
        await expect(toolsSection.getByText('No tools exposed yet')).toBeVisible()
        await expect(toolsSection.getByText(NO_TOOLS_HINT)).toBeVisible()
        await expect(toolsSection.getByText(/no-mcp-tools-app_/)).toHaveCount(0)
      })
    }
  )
})

// ============================================================================
// THE CONFIG EXPLORER — one pane per family, addressed by `?family=`.
//
// The surface has the shape of the design-system console — the root keys in a
// navigation, ONE family in the pane beside them — and `?family=` is what
// selects it, which makes each family an ADDRESS a reader can link to and a back
// button can undo.
//
// ─── ONE NAVIGATION --
//
// The explorer is `/_admin/changelog?view=current`: the HEAD of the boot ledger, "the
// configuration as booted" beside "what has booted" (ADR-022 amendment A6). Its panes
// and chips carry `config-schema-*` testids.
//
// The chip rail (`config-schema-nav-rail`) is the navigation at every width, and no
// `config-schema-nav` column is drawn: `withShell`'s nav column is ONE static array for
// a whole PAGE, and this page is two views, so a column belonging to only one of them
// would render an empty 224px gutter beside the boot ledger. `-025` asserts that ONE
// navigation is reachable at four widths.
// ============================================================================
test.describe('US-ADMIN-CONSOLE-DASHBOARD-DEVELOPER-DOCS: the config explorer', () => {
  test(
    'ADMIN-DASHBOARD-DEV-DOCS-021: the family rail lists the families the config DECLARES and omits the ones it does not',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: an app declaring four tables and nothing else — no buckets, no
      // connections, no agents. That asymmetry is what makes this test bite: an
      // app declaring one of everything cannot tell "lists what exists" apart
      // from "lists all seven".
      await startServerWithSchema(studioApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await page.goto('/_admin/changelog?view=current')

      // WHEN: the explorer's navigation is read
      const rail = page.getByTestId('config-schema-nav-rail')
      await expect(rail).toBeVisible()

      // THEN: Overview is always reachable, and Tables is there with its count.
      // The count is read too: a chip that rendered but showed nothing would mean
      // the page record never reached the rail.
      await expect(rail.getByTestId('config-schema-rail-overview')).toBeVisible()
      const tables = rail.getByTestId('config-schema-rail-tables')
      await expect(tables).toBeVisible()
      await expect(tables).toContainText('4')

      // AND: a family the config does not declare is ABSENT — not a heading over
      // an empty box. An operator reading this page is asking "what is this
      // instance running", and an empty section is an answer to a different
      // question.
      for (const family of ['agents', 'buckets', 'connections']) {
        await expect(rail.getByTestId(`config-schema-rail-${family}`)).toHaveCount(0)
      }

      // AND: every chip stays under the console's mount AND keeps `view=current`.
      // An href that lost the prefix leaves the console on click — a silent exit
      // to the host app rather than a 404 the operator can read — and one that
      // lost `view=current` lands on the boot ledger, where `?family=` means
      // nothing and the reader's family is silently gone.
      await expect(tables).toHaveAttribute('href', '/_admin/changelog?view=current&family=tables')
    }
  )

  test(
    'ADMIN-DASHBOARD-DEV-DOCS-022: ?family= selects one family, marks its chip current, and swaps the pane',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: an admin on the bare view, which opens on the overview
      await startServerWithSchema(studioApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await page.goto('/_admin/changelog?view=current')

      // THEN: the default half is open and the family pane is not. Both, because
      // "the overview is visible" alone passes on a page that rendered every
      // pane at once — which would be one long scroll.
      await expect(page.getByTestId('config-schema-overview')).toBeVisible()
      await expect(page.getByTestId('config-schema-tree')).toHaveCount(0)

      // WHEN: the operator follows the Tables chip
      await page
        .getByTestId('config-schema-nav-rail')
        .getByTestId('config-schema-rail-tables')
        .click()

      // THEN: the family is an ADDRESS — which is what makes it linkable, and
      // what gives back and forward something to move between.
      await expect(page).toHaveURL('/_admin/changelog?view=current&family=tables')

      // AND: the panes have swapped
      await expect(page.getByTestId('config-schema-tree')).toBeVisible()
      await expect(page.getByTestId('config-schema-overview')).toHaveCount(0)

      // AND: the declarations are the SELECTED family's, read through the one
      // list the pane owns — there is not a list per family.
      const tree = page.getByTestId('config-schema-tree')
      await expect(tree.getByText('clients')).toBeVisible()
      await expect(tree.getByText('demandes')).toBeVisible()

      // AND: the chip says which family is open. `aria-current` is read on BOTH
      // chips: checking only the current one passes on a rail that marked every
      // chip, which is what a failed `activeWhen` substitution produces.
      await expect(page.getByTestId('config-schema-rail-tables')).toHaveAttribute(
        'aria-current',
        'page'
      )
      await expect(page.getByTestId('config-schema-rail-overview')).not.toHaveAttribute(
        'aria-current',
        'page'
      )
    }
  )

  test(
    'ADMIN-DASHBOARD-DEV-DOCS-023: an unrecognised ?family= clamps to the overview rather than 404ing',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: an admin
      await startServerWithSchema(studioApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: a stale or hand-typed family is opened
      const response = await page.goto('/_admin/changelog?view=current&family=bogus')

      // THEN: the page answers. 404 here would break every `?family=` bookmark
      // the day a family id is renamed, and a shared link is the whole reason
      // the family is in the URL.
      expect(response?.status()).toBe(200)

      // AND: it clamps to the declared default. The read is gated on the same
      // allow-list the clamp uses, so the family pane must NOT render for a
      // value the endpoint cannot answer — a pane asking for a family called
      // "bogus" is an error state where an overview is the honest answer.
      await expect(page.getByTestId('config-schema-overview')).toBeVisible()
      await expect(page.getByTestId('config-schema-tree')).toHaveCount(0)
    }
  )

  test(
    'ADMIN-DASHBOARD-DEV-DOCS-024: the overview states where configuration lives and hands over the whole of it',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: an admin on the bare view
      await startServerWithSchema(studioApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await page.goto('/_admin/changelog?view=current')

      // WHEN: the operator reads the default pane
      // THEN: the page says the console does not write configuration. The
      // console is a read-only operational data console (ADR-022) and this is
      // the surface most likely to be mistaken for an editor, so the statement
      // is part of the page rather than something an operator has to infer from
      // the absence of a Save button.
      await expect(page.getByTestId('config-schema-provenance')).toContainText(
        'Configuration lives in code'
      )

      // AND: the configuration is summarised rather than printed — a bounded
      // card of per-family figures. The whole document is never on the page: on
      // a configuration of several megabytes a printed copy made the page
      // itself several megabytes.
      await expect(page.getByTestId('config-schema-summary')).toBeVisible()
      await expect(page.getByTestId('config-schema-overview').locator('pre')).toHaveCount(0)

      // AND: the whole of it can be taken away, which is what makes the family
      // panes a convenience rather than the only way to read it. The label is a LITERAL in the config, not a
      // `$t:` token — `button.label` is read out of the component by the
      // renderer before the translation pass, so a token here paints the token.
      // Asserting the WORDS is therefore the assertion that catches that.
      await expect(page.getByTestId('config-schema-export')).toHaveText('Export JSON')
    }
  )

  test(
    'ADMIN-DASHBOARD-DEV-DOCS-025: the families stay reachable at every width, through the one rail that replaced the breakpoint-split navigation',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: an admin on the explorer
      await startServerWithSchema(studioApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await page.goto('/_admin/changelog?view=current')

      const rail = page.getByTestId('config-schema-nav-rail')

      // THEN: the rail is the navigation at EVERY width, and no `lg:flex` column is in
      // the document.
      //
      // A page carrying two VIEWS cannot carry a `withShell` nav column, which is one
      // static array for the whole page and would draw an empty 224px gutter beside the
      // boot ledger. So the chip rail is the only rendering.
      //
      // Four widths, because the failure this guards against is a pane with no way to
      // change which family it shows, and a `lg:hidden` left on the rail would do
      // exactly that above 1024.
      //
      // `config-schema-nav` is asserted absent at every width too. A `lg:flex` column
      // would be a second navigation to the same seven places, and the only width it
      // would show at is one a single-width test is unlikely to pick.
      for (const width of [375, 768, 1024, 1440] as const) {
        await page.setViewportSize({ width, height: 900 })
        await expect(rail, `rail at ${width}px`).toBeVisible()
        await expect(
          rail.getByTestId('config-schema-rail-tables'),
          `the tables chip at ${width}px`
        ).toBeVisible()
        await expect(
          page.getByTestId('config-schema-nav'),
          `the retired nav column at ${width}px`
        ).toHaveCount(0)
      }

      // WHEN: a narrow operator uses the rail
      await page.setViewportSize({ width: 375, height: 900 })
      await rail.getByTestId('config-schema-rail-tables').click()

      // THEN: it reaches the family's own address, carrying `view=current` with
      // it — a chip that dropped the view would land the reader on the boot
      // ledger, where `?family=` means nothing.
      await expect(page).toHaveURL('/_admin/changelog?view=current&family=tables')
      await expect(page.getByTestId('config-schema-tree')).toBeVisible()
      await expect(page.getByTestId('config-schema-rail-tables')).toHaveAttribute(
        'aria-current',
        'page'
      )

      // AND: there is exactly ONE element carrying that chip id. One navigation is all
      // there is.
      await expect(page.getByTestId('config-schema-rail-tables')).toHaveCount(1)
    }
  )
})

/**
 * The two Developers routes that publish fenced code — the operator reads them
 * to copy from, which is the whole reason their legibility is a criterion rather
 * than a preference. Each declares a `content/code` component in its own config
 * module under `src/admin/config/pages/developers/`.
 *
 * The changelog is not one of them. Its `?view=current` shows a bounded summary
 * (`config-schema-summary`) with an `Export JSON` button, and neither of its two views
 * publishes fenced code — so keeping it here would fail the "rendered no fenced code
 * block" control rather than measure anything.
 */
const DEVELOPER_CODE_ROUTES = ['/_admin/api', '/_admin/mcp'] as const

test.describe('US-ADMIN-CONSOLE-DASHBOARD-DEVELOPER-DOCS: the Developers code blocks in the dark scheme', () => {
  /**
   * THE CODE A DEVELOPER CAME HERE TO COPY, IN THE DARK SCHEME.
   *
   * An unset `design.colorScheme` is `system` for every app, the console included, so an
   * operator on a dark-OS machine gets a dark console, and the curl and JSON blocks these
   * pages exist to be copied FROM have to follow the scheme with their ink as well as with
   * their chrome.
   *
   * An app naming no `design.codeBlock` — the console included — gets `github-light` with
   * `github-dark` under the dark scheme. That pair is the ONLY one: `design.codeBlock` is
   * deprecated and ignored (DEC-646), so no config value can move these blocks off it, and
   * the floors that hold it are the platform's (`APP-THEME-CODEBLOCK-012`,
   * `specs/theming/theme-aware-components/code-block-theme-token.spec.ts`): every token,
   * the comment line included, is held to 4.5:1.
   *
   * Contrast is measured against the chrome the token is PAINTED ON rather than against
   * the page background: `pre.shiki` draws its own ground, and a reading taken against the
   * surface behind it would report a comfortable ratio for ink that is invisible where it
   * actually sits.
   */
  test(
    'ADMIN-DASHBOARD-DEV-DOCS-026: the Developers code blocks stay legible when the console renders dark',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: an admin on a machine that prefers dark
      await startServerWithSchema(studioApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await page.emulateMedia({ colorScheme: 'dark' })

      // WHEN: they open each Developers page that publishes code
      //
      // THEN: none of it is painted below the 4.5:1 floor against the chrome it
      // sits on. Every route rather than one: a floor held only on whichever page
      // someone happened to open would leave the others.
      for (const route of DEVELOPER_CODE_ROUTES) {
        await page.goto(route)

        // CONTROL FIRST, per route: the console really is dark. The token cascade
        // is keyed on `.dark` and has no `prefers-color-scheme` arm, so
        // `emulateMedia` alone changes nothing — the class arrives from the
        // no-FOUC boot script the console's own `colorScheme` declaration emits.
        // Every reading below is vacuous without it, and it is asserted inside
        // the loop because a navigation is a fresh document.
        await expect(page.locator('html'), route).toHaveClass(/dark/)

        const worst = await page.evaluate(worstCodeBlockContrast)

        // `0` means no fenced block was found at all, which would make a contrast
        // floor pass on an empty set. It is asserted separately so the two causes
        // — nothing rendered, versus something rendered illegibly — stay
        // distinguishable in the failure message.
        expect(worst, `${route} rendered no fenced code block`).toBeGreaterThan(0)
        expect(worst, `${route} paints a code token illegibly in the dark`).toBeGreaterThanOrEqual(
          4.5
        )
      }
    }
  )
})

// ─── Connecting Claude from the MCP page (DEV-DOCS-033 … -043) ──────────────
//
// Every boot below that turns MCP on is a SPAWN boot (`mode: 'spawn'`): the MCP
// module reads `MCP_ENABLED` and `MCP_MOUNT_PATH` once, at boot, so an
// in-process server would keep the first value it saw. The file itself stays
// in-process; only these boots leave it.

/** The member who connects an AI client to her own account. */
const MEMBER = {
  email: 'margaux@atelier-nord.example',
  password: 'MemberPass123!',
  name: 'Margaux Petit',
}

/** The "Connected AI clients" section of the MCP page. */
const connectedClients = (page: Page) => page.getByTestId('mcp-connected-clients')

/**
 * The cell a row of the connected AI clients list holds under the column whose
 * header reads `heading`: the header names what the cell's value is, so the two
 * are read together, as a reader of the table reads them.
 */
const cellUnderHeading = async (page: Page, row: Locator, heading: string) => {
  const headings = (await connectedClients(page).getByRole('columnheader').allInnerTexts()).map(
    (text) => text.trim()
  )
  const column = headings.indexOf(heading)
  expect(column, `a column headed "${heading}"`).toBeGreaterThanOrEqual(0)
  return row.getByRole('cell').nth(column)
}

/** Where the metadata document of the "Claude" client is served, on its host. */
const CLAUDE_DOCUMENT_PATH = '/oauth/mcp-oauth-client-metadata'
const CLAUDE_CALLBACK = 'https://claude.ai/api/mcp/auth_callback'

/** Serves the "Claude" client's metadata document at an https address on `claude-client.test`. */
const serveClaudeDocument = () =>
  startMetadataDocumentHost('claude-client.test', {
    [CLAUDE_DOCUMENT_PATH]: {
      document: (clientId: string) => ({
        client_id: clientId,
        client_name: 'Claude',
        client_uri: 'https://claude.ai',
        redirect_uris: [CLAUDE_CALLBACK],
        grant_types: ['authorization_code', 'refresh_token'],
        response_types: ['code'],
        token_endpoint_auth_method: 'none',
      }),
    },
  })

/**
 * The signed-in member opens the authorize address with the document's URL as
 * the client id and allows the client on the consent screen; Claude's callback
 * is answered by a stub page.
 */
const memberAllowsClaudeByDocument = async (
  page: Page,
  request: APIRequestContext,
  documentUrl: string
) => {
  await page.route('https://claude.ai/**', (route) =>
    route.fulfill({ status: 200, contentType: 'text/html', body: '<p>ok</p>' })
  )
  const pkce = await generatePkcePair()
  const params = new URLSearchParams({
    response_type: 'code',
    client_id: documentUrl,
    redirect_uri: CLAUDE_CALLBACK,
    scope: 'openid profile offline_access',
    state: 'console-list-4f1c',
    code_challenge: pkce.codeChallenge,
    code_challenge_method: 'S256',
    resource: await discoverMcpResourceIdentifier(request),
  })
  await page.goto(`/api/auth/oauth2/authorize?${params.toString()}`)
  await expect(page).toHaveURL(/\/oauth\/consent\?/)
  await page.locator('#oauth-consent-allow').click()
  await page.waitForURL((url) => url.href.startsWith(CLAUDE_CALLBACK))
}

/**
 * The member signs in on the page, registers nothing herself (the harness's
 * admin registrar registers the client, as an operator would by curl), runs the
 * authorize-with-PKCE dance, posts the consent, and trades the code for tokens
 * for this MCP server. Returns what a real client holds afterwards.
 */
const memberConnectsRegisteredClient = async (
  oauthClient: OAuthTestHelper,
  request: APIRequestContext,
  createAuthenticatedMember: (data?: {
    email?: string
    password?: string
    name?: string
  }) => Promise<unknown>,
  client: string | { readonly name: string; readonly access: 'read' | 'full' }
): Promise<{
  readonly clientId: string
  readonly accessToken: string
  readonly refreshToken: string
}> => {
  await createAuthenticatedMember(MEMBER)
  const { name: clientName, access } = typeof client === 'string' ? { name: client } : client
  const redirectUri = 'http://localhost:33418/callback'
  const { client_id } = await oauthClient.registerClient({
    clientName,
    redirectUris: [redirectUri],
    applicationType: 'native',
    tokenEndpointAuthMethod: 'none',
  })
  const pkce = await generatePkcePair()
  const resource = await discoverMcpResourceIdentifier(request)
  const { code } = await oauthClient.getAuthorizationCodeWithPkce({
    clientId: client_id,
    redirectUri,
    scope: 'openid offline_access',
    codeChallenge: pkce.codeChallenge,
    codeChallengeMethod: 'S256',
    resource,
    ...(access === undefined ? {} : { access }),
  })
  const tokens = await oauthClient.exchangeCode({
    clientId: client_id,
    code,
    redirectUri,
    codeVerifier: pkce.codeVerifier,
    resource,
  })
  return {
    clientId: client_id,
    accessToken: tokens.access_token,
    refreshToken: tokens.refresh_token ?? '',
  }
}

test.describe('US-ADMIN-CONSOLE-DASHBOARD-DEVELOPER-DOCS: connecting Claude from the MCP page', () => {
  test(
    'ADMIN-DASHBOARD-DEV-DOCS-033: with MCP on, the MCP page opens on a "Connect Claude" card giving the address to paste, three steps, and what Claude will be able to do',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: the client portal with MCP on, admin signed in
      await startServerWithSchema(studioApp, mcpOn())
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: the admin opens the MCP page
      await page.goto('/_admin/mcp')
      const origin = new URL(page.url()).origin

      // THEN: the page opens on the "Connect Claude" card
      const card = connectCard(page)
      await expect(card).toBeVisible()
      await expect(card.getByRole('heading', { name: 'Connect Claude' })).toBeVisible()

      // AND: the card holds the address to paste, once on the page, with a copy button
      await expect(card.getByTestId('mcp-connect-endpoint')).toContainText(`${origin}/mcp`)
      await expect(page.getByTestId('mcp-connect-endpoint')).toHaveCount(1)
      await expect(card.getByRole('button', { name: /copy/i })).toBeVisible()

      // AND: three numbered steps, in the order a person follows them
      const steps = card.getByRole('list').getByRole('listitem')
      await expect(steps).toHaveCount(3)
      await expect(steps.nth(0)).toContainText('custom connector')
      await expect(steps.nth(1)).toContainText('Paste')
      await expect(steps.nth(2)).toContainText('Sign in')
      await expect(steps.nth(2)).toContainText('Allow')

      // AND: it says what Claude will reach: what the signed-in account can,
      // with no AI-specific set of tables, and asks for no key to be created
      await expect(card).toContainText('only what their account can')
      await expect(card).not.toContainText('opens to AI')
      await expect(card).not.toContainText('API key')
    }
  )

  test(
    'ADMIN-DASHBOARD-DEV-DOCS-034: with the MCP endpoint mounted at another path, the card and the reference configuration print the address at that path, never at /mcp',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn, request }) => {
      // GIVEN: MCP mounted at /api/mcp, admin signed in
      await startServerWithSchema(studioApp, mcpOn({ MCP_MOUNT_PATH: '/api/mcp' }))
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // Control: the server really binds its OAuth identity to that path, so an
      // address ending in /mcp is one Claude cannot sign in against
      expect(await discoverMcpResourceIdentifier(request)).toMatch(/\/api\/mcp$/)

      // WHEN: the admin opens the MCP page
      await page.goto('/_admin/mcp')
      const origin = new URL(page.url()).origin

      // THEN: the address to paste names the mounted path
      await expect(connectCard(page).getByTestId('mcp-connect-endpoint')).toContainText(
        `${origin}/api/mcp`
      )

      // AND: so does the reference configuration a file-configured client reads
      await expect(page.getByTestId('mcp-reference-config')).toContainText(
        `"url": "${origin}/api/mcp"`
      )

      // AND: no block offers the default path, which answers nothing on this app
      await expect(page.getByTestId('mcp-connect-endpoint')).not.toContainText(`${origin}/mcp`)
      await expect(page.getByTestId('mcp-reference-config')).not.toContainText(
        `"url": "${origin}/mcp"`
      )
    }
  )

  test(
    'ADMIN-DASHBOARD-DEV-DOCS-035: with MCP off, the card says MCP is off and what turns it on, and shows no steps and no promise of what Claude can do',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn, request }) => {
      // GIVEN: the client portal with MCP off (no MCP_ENABLED), admin signed in
      await startServerWithSchema(studioApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // Control: the endpoint really answers nothing on this app
      expect(
        (await request.post('/mcp', { data: buildMcpRequestBody(1, 'tools/list') })).status()
      ).toBe(404)

      // WHEN: the admin opens the MCP page
      await page.goto('/_admin/mcp')

      // THEN: the card is there and says plainly that MCP is off, naming what turns it on
      const card = connectCard(page)
      await expect(card).toBeVisible()
      await expect(card).toContainText('MCP is off')
      await expect(card).toContainText('MCP_ENABLED=true')
      await expect(card).toContainText('restart')

      // AND: it gives no steps and claims no reach, since nobody can connect
      await expect(card.getByRole('listitem')).toHaveCount(0)
      await expect(card).not.toContainText('custom connector')
      await expect(card).not.toContainText('only what their account can')

      // AND: the developer reference stays below it, as documentation of the address
      await expect(page.getByTestId('mcp-tools-section')).toBeVisible()
    }
  )

  test(
    'ADMIN-DASHBOARD-DEV-DOCS-036: with MCP on and no public BASE_URL, the card asks for BASE_URL set to the public https address before anyone connects',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: MCP on and BASE_URL unset, the posture of a first local try
      await startServerWithSchema(studioApp, mcpOn({ BASE_URL: '' }))
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: the admin opens the MCP page
      await page.goto('/_admin/mcp')

      // THEN: the card says that Claude reaches the app over the internet and
      // names what to set: BASE_URL, to the public https address
      const card = connectCard(page)
      await expect(card.getByTestId('mcp-connect-endpoint')).toBeVisible()
      const note = card.getByTestId('mcp-connect-base-url')
      await expect(note).toBeVisible()
      await expect(note).toContainText('BASE_URL')
      await expect(note).toContainText('https')

      // WHEN: the operator declares a loopback BASE_URL, which hosted Claude cannot reach either
      await startServerWithSchema(studioApp, {
        ...mcpOn({ BASE_URL: 'http://127.0.0.1:9099' }),
        freshDatabase: true,
      })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await page.goto('/_admin/mcp')

      // THEN: the same request stands
      await expect(connectCard(page).getByTestId('mcp-connect-base-url')).toContainText('BASE_URL')
    }
  )

  test(
    'ADMIN-DASHBOARD-DEV-DOCS-045: with MCP on, the "Connect Claude" card says in one line that a connected Claude does what the signed-in account may do, and shows no warning about tables, whether or not any account reaches a table',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: the client portal and its four tables, MCP on, admin signed in
      await startServerWithSchema(studioApp, mcpOn())
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: the admin opens the MCP page
      await page.goto('/_admin/mcp')

      // THEN: the card carries one line saying an AI client does what its
      // person's role can do, and that the roles deserve a review
      const card = connectCard(page)
      await expect(card).toBeVisible()
      const roles = card.getByTestId('mcp-connect-roles')
      await expect(roles).toHaveCount(1)
      await expect(roles).toContainText('what their role can do')
      await expect(roles).toContainText('roles')

      // AND: no warning about tables, since no table needs to be opened to AI
      await expect(page.getByTestId('mcp-connect-no-tables')).toHaveCount(0)
      await expect(card).not.toContainText('no table')

      // WHEN: an app with no table at all runs with MCP on
      await startServerWithSchema(noToolsApp, { ...mcpOn(), freshDatabase: true })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await page.goto('/_admin/mcp')

      // THEN: the same line, and still no warning about tables
      await expect(connectCard(page).getByTestId('mcp-connect-roles')).toContainText(
        'what their role can do'
      )
      await expect(page.getByTestId('mcp-connect-no-tables')).toHaveCount(0)
      await expect(connectCard(page)).not.toContainText('no table')
    }
  )

  test(
    'ADMIN-DASHBOARD-DEV-DOCS-046: with MCP on and a network rule covering the API, the card warns that Claude on the web, the desktop app and mobile call from Anthropic’s servers and are refused outside the listed networks, and names networkAccess; a rule on the console alone draws no warning',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: the client portal, whose members may use its API only from the office
      // network, with MCP on and the admin signed in
      await startServerWithSchema(
        {
          ...studioApp,
          auth: {
            ...studioApp.auth,
            networkAccess: [{ roles: ['member'], surfaces: ['api'], allow: ['203.0.113.0/24'] }],
          },
        },
        mcpOn()
      )
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: the admin opens the MCP page
      await page.goto('/_admin/mcp')

      // THEN: the card warns that a hosted Claude is refused outside the listed
      // networks, and names the rule to change
      const card = connectCard(page)
      await expect(card.getByTestId('mcp-connect-endpoint')).toBeVisible()
      const warning = card.getByTestId('mcp-connect-network')
      await expect(warning).toBeVisible()
      await expect(warning).toContainText('networkAccess')
      // AND: it never lists an address of its own: the ranges are the operator's to add
      await expect(warning).not.toContainText(/\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3}/)

      // WHEN: the same app limits only the operator console to the office network
      await startServerWithSchema(
        {
          ...studioApp,
          auth: {
            ...studioApp.auth,
            networkAccess: [
              { surfaces: ['console'], allow: ['203.0.113.0/24', '127.0.0.0/8', '::1'] },
            ],
          },
        },
        { ...mcpOn(), freshDatabase: true }
      )
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await page.goto('/_admin/mcp')

      // THEN: the card is there (control) and carries no network warning: Claude
      // calls the API, which no rule limits
      await expect(connectCard(page).getByTestId('mcp-connect-endpoint')).toBeVisible()
      await expect(page.getByTestId('mcp-connect-network')).toHaveCount(0)
    }
  )

  test(
    'ADMIN-DASHBOARD-DEV-DOCS-039: after a member connects a registered client, the connected AI clients list shows her account, the client, that it is a registered client not verified, and when she connected',
    { tag: ['@spec', '@domain:admin'] },
    async ({
      startServerWithSchema,
      page,
      signIn,
      request,
      oauthClient,
      createAuthenticatedMember,
    }) => {
      // GIVEN: MCP on, and a member who connected a client registered on this app
      await startServerWithSchema(studioApp, mcpOn())
      await memberConnectsRegisteredClient(
        oauthClient,
        request,
        createAuthenticatedMember,
        'Atelier desktop assistant'
      )

      // WHEN: the admin signs in and opens the MCP page
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await page.goto('/_admin/mcp')

      // THEN: the section lists exactly one connection, hers
      const section = connectedClients(page)
      await expect(section.getByRole('heading', { name: 'Connected AI clients' })).toBeVisible()
      const rows = section.getByRole('row').filter({ hasText: MEMBER.email })
      await expect(rows).toHaveCount(1)

      // AND: the row names the client, says nobody vouches for it, and dates the connection
      const row = rows.first()
      await expect(row).toContainText('Atelier desktop assistant')
      await expect(row).toContainText('Registered client, not verified')
      await expect(row).toContainText(String(new Date().getUTCFullYear()))

      // AND: the registrar the harness signed up for the registration connected
      // nothing, so it has no row
      await expect(section.getByRole('row').filter({ hasText: '@harness.example' })).toHaveCount(0)
    }
  )

  test(
    'ADMIN-DASHBOARD-DEV-DOCS-040: a client identified by its metadata document is listed under "Identified by" with the host serving that document, never as verified',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn, request, createAuthenticatedMember }) => {
      // GIVEN: Claude's metadata document served at an https address
      const served = await serveClaudeDocument()
      try {
        // AND: MCP on (a document client is only known while it is), a member signed in
        await startServerWithSchema(studioApp, {
          ...mcpOn(),
          env: { MCP_ENABLED: 'true', ...served.serverEnv },
        })
        await createAuthenticatedMember(MEMBER)

        // AND: she allows Claude on the consent screen
        await memberAllowsClaudeByDocument(page, request, served.url(CLAUDE_DOCUMENT_PATH))

        // WHEN: the admin signs in and opens the MCP page
        await signIn({ email: ADMIN.email, password: ADMIN.password })
        await page.goto('/_admin/mcp')

        // THEN: her row names Claude
        const row = connectedClients(page).getByRole('row').filter({ hasText: MEMBER.email })
        await expect(row).toHaveCount(1)
        await expect(row).toContainText('Claude')

        // AND: under the "Identified by" column, it shows the host its document is served from
        const identifiedBy = await cellUnderHeading(page, row, 'Identified by')
        await expect(identifiedBy).toContainText('claude-client.test')
        await expect(identifiedBy).not.toContainText('Registered client')

        // AND: nothing on the list reads as a check someone made of the client
        await expect(connectedClients(page)).not.toContainText(/\bVerified\b/)
      } finally {
        await served.close()
      }
    }
  )

  test(
    'ADMIN-DASHBOARD-DEV-DOCS-041: with MCP on and nobody connected, the connected AI clients list says so and shows no row',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: MCP on, and no account that ever allowed a client
      await startServerWithSchema(studioApp, mcpOn())
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: the admin opens the MCP page
      await page.goto('/_admin/mcp')

      // THEN: the section is there and says nobody has connected yet, calmly, not as an error
      const section = connectedClients(page)
      await expect(section.getByRole('heading', { name: 'Connected AI clients' })).toBeVisible()
      await expect(section).toContainText('No one has connected an AI client yet.')
      await expect(section.getByRole('alert')).toHaveCount(0)

      // AND: no data row is drawn
      await expect(section.getByRole('row').filter({ hasText: '@' })).toHaveCount(0)
    }
  )

  test(
    'ADMIN-DASHBOARD-DEV-DOCS-042: an admin disconnects a member’s client after confirming; the row leaves, the client can neither refresh nor call MCP, and the audit log records it',
    { tag: ['@spec', '@domain:admin'] },
    async ({
      startServerWithSchema,
      page,
      signIn,
      request,
      playwright,
      oauthClient,
      createAuthenticatedMember,
    }) => {
      // GIVEN: MCP on, a member who connected a client with a refresh grant
      const server = await startServerWithSchema(studioApp, mcpOn())
      const connected = await memberConnectsRegisteredClient(
        oauthClient,
        request,
        createAuthenticatedMember,
        'Atelier desktop assistant'
      )

      // AND: the client, which holds no cookie, calls as a real client would
      const client = await playwright.request.newContext({ baseURL: server.url })
      try {
        const callMcp = (token: string) =>
          client.post('/mcp', {
            headers: buildMcpRequestHeaders('tools/list', {}, asBearer(token)),
            data: buildMcpRequestBody(1, 'tools/list', {}),
          })
        const refresh = (refreshToken: string) =>
          client.post('/api/auth/oauth2/token', {
            form: {
              grant_type: 'refresh_token',
              refresh_token: refreshToken,
              client_id: connected.clientId,
            },
          })

        // Controls: before the disconnect, the token is served and the grant refreshes
        expect((await callMcp(connected.accessToken)).status()).toBe(200)
        const refreshed = await refresh(connected.refreshToken)
        expect(refreshed.status()).toBe(200)
        const { access_token: accessToken, refresh_token: refreshToken } =
          (await refreshed.json()) as { access_token: string; refresh_token: string }

        // WHEN: the admin finds her row and chooses Disconnect
        await signIn({ email: ADMIN.email, password: ADMIN.password })
        await page.goto('/_admin/mcp')
        const row = connectedClients(page).getByRole('row').filter({ hasText: MEMBER.email })
        await row.getByRole('button', { name: 'Disconnect' }).click()

        // THEN: a confirmation names what is about to end before anything ends
        const confirm = page.getByRole('alertdialog')
        await expect(confirm).toBeVisible()
        await expect(confirm).toContainText('Atelier desktop assistant')
        await expect(confirm).toContainText(MEMBER.email)

        // WHEN: the admin confirms
        await confirm.getByRole('button', { name: 'Disconnect' }).click()

        // THEN: the row leaves the list
        await expect(
          connectedClients(page).getByRole('row').filter({ hasText: MEMBER.email })
        ).toHaveCount(0)

        // AND: the client's refresh grant is refused, and so is its current token
        expect((await refresh(refreshToken)).ok()).toBe(false)
        expect((await callMcp(accessToken)).status()).toBe(401)

        // AND: the audit log says an admin disconnected an AI client
        await page.goto('/_admin/audit-log')
        await expect(
          page.getByRole('row').filter({ hasText: 'Disconnected an AI client' }).first()
        ).toBeVisible()
      } finally {
        await client.dispose()
      }
    }
  )

  test(
    'ADMIN-DASHBOARD-DEV-DOCS-043: the connected AI clients read and the disconnect answer an admin, and answer 404 to a member for a grant that exists as for one that does not',
    { tag: ['@spec', '@domain:admin'] },
    async ({
      startServerWithSchema,
      page,
      signIn,
      request,
      playwright,
      oauthClient,
      createAuthenticatedMember,
    }) => {
      // GIVEN: MCP on, and a member who connected a client
      const server = await startServerWithSchema(studioApp, mcpOn())
      await memberConnectsRegisteredClient(
        oauthClient,
        request,
        createAuthenticatedMember,
        'Atelier desktop assistant'
      )

      // AND: the member's own session, on a context of her own
      const member = await playwright.request.newContext({ baseURL: server.url })
      try {
        const signedIn = await member.post('/api/auth/sign-in/email', {
          data: { email: MEMBER.email, password: MEMBER.password },
        })
        expect(signedIn.ok()).toBe(true)

        // WHEN: the admin reads the list (positive control: the read exists and holds her grant)
        await signIn({ email: ADMIN.email, password: ADMIN.password })
        const asAdmin = await page.request.get('/api/admin/mcp/clients')
        expect(asAdmin.status()).toBe(200)
        const { clients } = (await asAdmin.json()) as {
          clients: ReadonlyArray<{ id: string; account: { email: string } }>
        }
        const grant = clients.find((entry) => entry.account.email === MEMBER.email)
        expect(grant).toBeDefined()
        const grantId = grant?.id ?? ''

        // THEN: the member gets 404 on the list, as for an address that does not exist
        expect((await member.get('/api/admin/mcp/clients')).status()).toBe(404)

        // AND: 404 on disconnecting her own real grant, and on a made-up one, alike
        expect((await member.post(`/api/admin/mcp/clients/${grantId}/disconnect`)).status()).toBe(
          404
        )
        expect(
          (
            await member.post('/api/admin/mcp/clients/grant-that-does-not-exist/disconnect')
          ).status()
        ).toBe(404)

        // AND: her refused attempt ended nothing: the admin still reads her grant
        const after = (await (await page.request.get('/api/admin/mcp/clients')).json()) as {
          clients: ReadonlyArray<{ id: string }>
        }
        expect(after.clients.map((entry) => entry.id)).toContain(grantId)

        // AND: an admin disconnecting a grant no row holds gets 404 too
        expect(
          (
            await page.request.post('/api/admin/mcp/clients/grant-that-does-not-exist/disconnect')
          ).status()
        ).toBe(404)
      } finally {
        await member.dispose()
      }
    }
  )

  test(
    'ADMIN-DASHBOARD-DEV-DOCS-044: the connected AI clients list says, under an "Access" column, whether each connection may read only or read and change, and offers no way to change it',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn, createAuthenticatedMember, oauthClient }) => {
      // GIVEN: MCP on, a table AI may change, and a member who connected
      // "Atelier Sync" leaving read only chosen and "Atelier Desk" choosing read and change
      await startServerWithSchema(
        {
          ...studioApp,
          tables: [
            {
              name: 'demandes',
              fields: [{ name: 'subject', type: 'single-line-text' }],
              permissions: {
                read: ['admin', 'member'],
                create: ['admin', 'member'],
                update: ['admin', 'member'],
              },
            },
          ],
        },
        mcpOn()
      )
      await createAuthenticatedMember(MEMBER)
      const callback = 'http://localhost:33418/callback'
      await page.route('http://localhost:33418/**', (route) =>
        route.fulfill({ status: 200, contentType: 'text/html', body: '<p>ok</p>' })
      )
      const allowThroughScreen = async (clientName: string, readAndChange: boolean) => {
        const { client_id } = await oauthClient.registerClient({
          clientName,
          redirectUris: [callback],
          applicationType: 'native',
          tokenEndpointAuthMethod: 'none',
        })
        const pkce = await generatePkcePair()
        const params = new URLSearchParams({
          response_type: 'code',
          client_id,
          redirect_uri: callback,
          scope: 'openid offline_access',
          state: `console-access-${clientName.length}`,
          code_challenge: pkce.codeChallenge,
          code_challenge_method: 'S256',
          resource: await discoverMcpResourceIdentifier(page.request),
        })
        await page.goto(`/api/auth/oauth2/authorize?${params.toString()}`)
        await expect(page).toHaveURL(/\/oauth\/consent\?/)
        if (readAndChange) await page.getByRole('radio', { name: 'Read and change' }).check()
        await page.locator('#oauth-consent-allow').click()
        await page.waitForURL((url) => url.href.startsWith(callback))
      }
      await allowThroughScreen('Atelier Sync', false)
      await allowThroughScreen('Atelier Desk', true)

      // WHEN: the admin signs in and opens the MCP page
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await page.goto('/_admin/mcp')

      // THEN: under the "Access" column, each row says what its client may do,
      // in the words the person read when she chose
      const rowFor = (clientName: string) =>
        connectedClients(page).getByRole('row').filter({ hasText: clientName })
      // the list is drawn after load: wait for both rows before reading the headings
      await expect(rowFor('Atelier Sync')).toHaveCount(1)
      await expect(rowFor('Atelier Desk')).toHaveCount(1)
      await expect(await cellUnderHeading(page, rowFor('Atelier Sync'), 'Access')).toHaveText(
        'Read only'
      )
      await expect(await cellUnderHeading(page, rowFor('Atelier Desk'), 'Access')).toHaveText(
        'Read and change'
      )

      // AND: the choice is hers: the cell offers the operator nothing to change it
      const accessCell = await cellUnderHeading(page, rowFor('Atelier Sync'), 'Access')
      await expect(accessCell.getByRole('button')).toHaveCount(0)
      await expect(accessCell.getByRole('combobox')).toHaveCount(0)
    }
  )

  test(
    'ADMIN-DASHBOARD-DEV-DOCS-048: the audit log tells an operator in words what an AI client entry records: the access a person gave her client and the one it had before, and who ended a connection, never the stored code',
    { tag: ['@spec', '@domain:admin'] },
    async ({
      startServerWithSchema,
      page,
      signIn,
      request,
      oauthClient,
      createAuthenticatedMember,
    }) => {
      // GIVEN: MCP on, a table AI may change, and a member who connected her
      // assistant able to read and change, then narrowed it to read only herself
      await startServerWithSchema(
        {
          ...studioApp,
          tables: [
            {
              name: 'demandes',
              fields: [{ name: 'subject', type: 'single-line-text' }],
              permissions: {
                read: ['admin', 'member'],
                create: ['admin', 'member'],
                update: ['admin', 'member'],
              },
            },
          ],
        },
        mcpOn()
      )
      await memberConnectsRegisteredClient(
        oauthClient,
        request,
        createAuthenticatedMember,
        'Atelier desktop assistant'
      )
      const { connections } = (await (await request.get('/api/account/connected-apps')).json()) as {
        readonly connections: ReadonlyArray<{ readonly id: string; readonly access: string }>
      }
      expect(connections.map((connection) => connection.access)).toEqual(['full'])
      const narrowed = await request.patch(`/api/account/connected-apps/${connections[0]!.id}`, {
        data: { access: 'read' },
      })
      expect(narrowed.status(), await narrowed.text()).toBe(200)

      // AND: the admin then disconnects it from the MCP page
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await page.goto('/_admin/mcp')
      await connectedClients(page)
        .getByRole('row')
        .filter({ hasText: MEMBER.email })
        .getByRole('button', { name: 'Disconnect' })
        .click()
      await page.getByRole('alertdialog').getByRole('button', { name: 'Disconnect' }).click()
      await expect(
        connectedClients(page).getByRole('row').filter({ hasText: MEMBER.email })
      ).toHaveCount(0)

      /** A fact under the open audit event's Details. */
      const detail = (term: string) =>
        page
          .getByRole('dialog', { name: 'Audit event' })
          .getByRole('term')
          .filter({ hasText: /^Details$/ })
          .locator('xpath=following-sibling::*[1]')
          .getByRole('term')
          .filter({ hasText: new RegExp(`^${term}$`) })
          .locator('xpath=following-sibling::*[1]')

      // WHEN: the operator opens the access change in the audit log
      await page.goto('/_admin/audit-log')
      await page.getByRole('cell', { name: 'Changed an AI client’s access' }).first().click()

      // THEN: its details say the access in the words the person chose from
      await expect(detail('Access')).toHaveText('Read only')
      await expect(detail('Previous access')).toHaveText('Read and change')

      // WHEN: the operator opens the disconnect
      await page.goto('/_admin/audit-log')
      await page.getByRole('cell', { name: 'Disconnected an AI client' }).first().click()

      // THEN: its cause says an administrator ended it, never the stored code
      await expect(detail('Cause')).toHaveText('An administrator disconnected it')
      await expect(detail('Cause')).not.toHaveText('operator')
    }
  )

  test(
    'ADMIN-DASHBOARD-DEV-DOCS-047: on a phone, the connected AI clients list still lets the operator read each connection’s access uncovered and reach its Disconnect',
    { tag: ['@spec', '@domain:admin'] },
    async ({
      startServerWithSchema,
      page,
      signIn,
      request,
      oauthClient,
      createAuthenticatedMember,
    }) => {
      // GIVEN: MCP on, and a member who connected her assistant read only
      await startServerWithSchema(studioApp, mcpOn())
      await memberConnectsRegisteredClient(oauthClient, request, createAuthenticatedMember, {
        name: 'Atelier desktop assistant',
        access: 'read',
      })

      // WHEN: the admin opens the MCP page on a phone
      await page.setViewportSize({ width: 390, height: 844 })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await page.goto('/_admin/mcp')

      // THEN: the connection reads as an item holding its access in words,
      // whole on the screen and drawn over by nothing
      const item = connectedClients(page)
        .locator('[data-table-phone-row]')
        .filter({ hasText: 'Atelier desktop assistant' })
      await expect(item).toHaveCount(1)
      const access = item.getByText('Read only', { exact: true })
      await access.scrollIntoViewIfNeeded()
      await expect(access).toBeInViewport({ ratio: 1 })
      const uncovered = await access.evaluate((element) => {
        const box = element.getBoundingClientRect()
        const hit = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2)
        return hit !== null && element.contains(hit)
      })
      expect(uncovered, 'the access words are the topmost thing where they are drawn').toBe(true)

      // AND: its Disconnect is still there for that connection, and asks first
      await item.getByRole('button', { name: 'Disconnect' }).click()
      const confirm = page.getByRole('alertdialog')
      await expect(confirm).toContainText('Atelier desktop assistant')
      await expect(confirm).toContainText(MEMBER.email)
    }
  )
})
