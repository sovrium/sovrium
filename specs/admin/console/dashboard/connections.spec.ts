/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * E2E specs for the Native Admin Dashboard **Data-tab Connections directory** —
 * the operator's external-connections roster at `/_admin/connections`
 * (US-ADMIN-CONSOLE-DASHBOARD-CONNECTIONS).
 *
 * Source story: docs/user-stories/as-business-admin/admin/console/dashboard/connections.md
 * Source: src/admin/config/pages/data/connections.ts
 * Backend contract (the directory's read source):
 *   docs/user-stories/as-business-admin/admin/connections/connections.md
 *   (`GET /api/admin/connections` → secret-free `{ connections:[{ id, name,
 *    provider, type, tokenCount, expiresAt, status, createdAt }] }`)
 * Action contract (connect / disconnect):
 *   docs/user-stories/as-business-admin/admin/connections/connections-actions.md
 *   (`POST /api/admin/connections/:id/authorize` → 200 `{ authorizationUrl }`;
 *    `POST /api/admin/connections/:id/disconnect` → 200 `{ success: true }`)
 *
 * -- WHAT IT PROVES -- The Connections directory
 * (`src/admin/config/pages/data/connections.ts`) is a generic, config-driven `table` bound
 * by `dataSource.system` to `GET /api/admin/connections`, and it exercises the table
 * vocabulary:
 *   - a **system-source** table (read endpoint, not a DB table — read-only,
 *     no record-write affordances);
 *   - **valueLabels** to localize the raw enum cells (status / type / tokenCount);
 *   - **visibleWhen** to gate the per-row connect / reconnect / disconnect actions
 *     by the row's type + token/expiry state (only `oauth2` rows have a flow);
 *   - a **`mode: 'oauth'`** fetch action for "Connecter" (fetch the authorize
 *     endpoint, then navigate the browser to the returned provider URL);
 *   - a **confirm**-gated fetch action for the destructive "Disconnect".
 *
 * -- WHAT THE DIRECTORY READS -- Localized cell values (the `valueLabels` maps —
 * `…-data.ts`):
 *   status : active → "Actif" · expiring-soon → "Expiring soon" · expired → "Expired"
 *   type   : oauth2 → "OAuth2" · apiKey → "API key" · basic → "Basique" · bearer → "Bearer"
 *   tokens : 0 → "Aucun jeton" · 1 → "1 utilisateur" · N → "N utilisateurs"
 * Per-row action (the `visibleWhen` gating — `deriveRowAction` in `…-data.ts`):
 *   - non-oauth2 (apiKey / basic / bearer) → NO connect/disconnect (a static "—")
 *   - oauth2, no tokens (tokenCount 0)     → "Connecter" only
 *   - oauth2, tokens + active              → "Disconnect" only
 *   - oauth2, tokens + expiring/expired    → "Reconnecter" (+ "Disconnect")
 * "Connecter"/"Reconnecter" → POST the authorize endpoint, then navigate the
 * browser to the returned `authorizationUrl`. "Disconnect" → a confirm prompt,
 * then POST the disconnect endpoint.
 *
 * ──────────────────────────────────────────────────────────────────────────────
 * Seeding: connection rows are written DIRECTLY into `system.connections`
 * (and `system.connection_tokens` for the oauth2/expiry cases) via `executeQuery`
 * — the SAME canonical approach the read-sibling `specs/admin/connections/
 * connections.spec.ts` uses. `connection_tokens.user_id` is a NOT-NULL FK, so
 * each seeded token references a real auth user (`adminBootstrap` owner +,
 * for the plural-count case, a `signUp`'d end-user). `system.connections.
 * credentials` is NOT NULL, so every seeded row carries an (empty) credential —
 * the very field the response (and table) must NEVER surface. The oauth-flow test
 * declares its connection in `app.connections` instead (the authorize endpoint
 * resolves the OAuth props by NAME from config), wired to the in-process OAuth
 * mock so "Connecter" reaches a real authorize round-trip.
 *
 * RBAC: the directory + its actions ride the admin-tier `/api/admin/connections/*`
 * gate; every test runs under a bootstrapped admin (`adminBootstrap`).
 */

import { clickRowAction, openRowAction, rowActionNames } from '@/specs/admin/_row-actions'
import { signInConsoleViewer } from '@/specs/admin/console/_helpers'
import { test, expect } from '@/specs/fixtures'
import type { ExecuteQueryFn } from '@/specs/fixtures/types'
import type { Locator, Page } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * Choose a row action that LEAVES the page (the oauth Connect), without waiting
 * for its menu to close.
 *
 * The menu does close when the item is chosen: its popup is `data-closed`
 * within a frame, its exit animation running. But the gesture then sends the
 * document to the provider, and while that navigation is pending Playwright
 * cannot read the page: a "menu closed" wait keeps the count it read before
 * the navigation began, and times out on it whenever the provider round trip
 * outlasts it. The caller waits instead on what the gesture does: the
 * authorize request and the request to the provider.
 */
async function chooseRowActionThatLeaves(row: Locator, name: string): Promise<void> {
  const item = await openRowAction(row, name)
  await item.click()
}

/**
 * Bring a directory column that starts hidden (Tokens, Created) back, through
 * View › Hide fields, and wait for its header.
 */
async function showConnectionsColumn(page: Page, column: string): Promise<void> {
  await page
    .getByRole('toolbar', { name: 'Search and filters', exact: true })
    .getByRole('button', { name: 'View', exact: true })
    .click()
  await page
    .getByRole('menu', { name: 'View', exact: true })
    .getByRole('menuitem', { name: 'Hide fields', exact: true })
    .click()
  await page.getByRole('menuitemcheckbox', { name: column, exact: true }).click()
  // Escape closes Hide fields, then View: both are shut before the grid is
  // read, so a menu opened later is the only one open
  await page.keyboard.press('Escape')
  await expect(page.getByRole('menu', { name: 'Hide fields', exact: true })).toHaveCount(0)
  await page.keyboard.press('Escape')
  await expect(page.getByRole('menu')).toHaveCount(0)
  await expect(
    page.getByRole('table', { name: 'Connections' }).getByRole('columnheader', {
      name: column,
      exact: true,
    })
  ).toHaveCount(1)
}

const ADMIN = {
  email: 'admin@example.com',
  password: 'AdminPass123!',
  name: 'Connections Admin',
} as const

const ENDUSER = {
  email: 'enduser@example.com',
  password: 'UserPass123!',
  name: 'App User',
} as const

/**
 * A small auth-enabled app: the dashboard auto-mounts (ADR-021) and the admin can
 * be bootstrapped. It declares ONE bearer connection, because the Connections
 * destination exists only on an app that declares a connection — but the four
 * rows the directory specs are about are seeded DIRECTLY into
 * `system.connections` (the runtime DB the directory reads), under other names,
 * so each (type, token count, status) case is exactly the one seeded. The
 * authorize + disconnect ROUTES this app exercises (`/disconnect`) read only the
 * runtime row, so no config connection is required for them.
 */
const DIRECTORY_APP = {
  name: 'admin-dashboard-connections-app',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  connections: [
    { name: 'invoicing', type: 'bearer', props: { token: 'inv_live_atelier_marceau' } },
  ],
} as const

/**
 * Contentsquare, a machine-to-machine `clientCredentials` connection nobody
 * authorizes, and Calendly, an authorization-code connection whose
 * configuration names no `authorizationUrl`, so pressing its Connect fails.
 */
const selfRenewingApp = (tokenUrl: string) =>
  ({
    name: 'admin-dashboard-connections-renewal-app',
    auth: { strategies: [{ type: 'emailAndPassword' }] },
    connections: [
      {
        name: 'contentsquare',
        type: 'oauth2',
        props: {
          grantType: 'clientCredentials',
          clientId: 'atelier-cs-client',
          clientSecret: 'atelier-cs-secret',
          tokenUrl,
        },
      },
      {
        name: 'calendly',
        type: 'oauth2',
        props: {
          clientId: 'atelier-calendly-client',
          clientSecret: 'atelier-calendly-secret',
          tokenUrl,
        },
      },
    ],
  }) as const

/** An app declaring NO connections at all — Connections is then not a destination. */
const EMPTY_APP = {
  name: 'admin-dashboard-connections-empty-app',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
} as const

/**
 * The oauth-flow app: the connection is declared in `app.connections` (so the
 * authorize endpoint can resolve its OAuth props by NAME) and seeded into
 * `system.connections` at boot with ZERO tokens — so the directory shows it with
 * "Connecter". `authorizationUrl` points at the in-process OAuth mock; clicking
 * "Connecter" POSTs the authorize endpoint, which returns that mock URL (with the
 * OAuth params appended) as the `authorizationUrl` the browser then navigates to.
 */
/**
 * The label `oauthApp` declares for its connection. The Connection column reads
 * a declared label in place of "name · provider", so a row of this app is
 * addressed by it — its identifier no longer appears in the row.
 */
const OAUTH_LABEL = 'Google — Drive (OAuth2)'

const oauthApp = (name: string, authorizationUrl: string, tokenUrl: string) =>
  ({
    name: 'admin-dashboard-connections-oauth-app',
    auth: { strategies: [{ type: 'emailAndPassword' }] },
    connections: [
      {
        name,
        type: 'oauth2',
        label: OAUTH_LABEL,
        props: {
          provider: 'google',
          clientId: 'directory-client-id',
          clientSecret: 'sovrium-directory-secret-must-not-leak',
          authorizationUrl,
          tokenUrl,
          scopes: ['https://www.googleapis.com/auth/drive.file'],
          redirectUri: `http://localhost:3000/api/admin/connections/${name}/callback`,
          grantType: 'authorizationCode',
          pkce: 'S256',
          scope: 'app',
          authenticationMethod: 'body',
        },
      },
    ],
  }) as const

/** ISO timestamp `days` days from now (negative = in the past). */
const isoFromNow = (days: number): string =>
  new Date(Date.now() + days * 24 * 60 * 60 * 1000).toISOString()

/**
 * Seed one `system.connections` row. `credentials` is NOT NULL, so we always
 * write an empty-ish credential (the field the directory must never surface).
 */
const seedConnection = async (
  executeQuery: ExecuteQueryFn,
  row: { id: string; name: string; provider: string; type: string; createdAt: string }
): Promise<void> => {
  await executeQuery(
    `INSERT INTO system.connections (id, name, provider, type, credentials, created_at, updated_at)
     VALUES ($1, $2, $3, $4, $5, $6, $6)`,
    [
      row.id,
      row.name,
      row.provider,
      row.type,
      JSON.stringify({ clientId: 'public-id' }),
      row.createdAt,
    ]
  )
}

/**
 * Seed one `system.connection_tokens` row. `user_id` is a NOT-NULL FK — the
 * caller passes a real auth user id. The access/refresh values exist only to
 * give the row the shape the read endpoint counts + derives status from; they are
 * never surfaced by the directory. `refreshToken: null` seeds a token the
 * provider issued no refresh token for, which nothing renews.
 */
const seedToken = async (
  executeQuery: ExecuteQueryFn,
  row: {
    id: string
    connectionId: string
    userId: string
    expiresAt: string
    refreshToken?: string | null
  }
): Promise<void> => {
  await executeQuery(
    `INSERT INTO system.connection_tokens
       (id, connection_id, user_id, access_token, refresh_token, expires_at, created_at, updated_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $7)`,
    [
      row.id,
      row.connectionId,
      row.userId,
      'never-surfaced-access-token',
      row.refreshToken === undefined ? 'never-surfaced-refresh-token' : row.refreshToken,
      row.expiresAt,
      isoFromNow(-30),
    ]
  )
}

/**
 * Seed the four canonical directory rows + a second end-user so every
 * (type, tokenCount, status) → action-affordance case is present:
 *
 *   slack-team       oauth2  2 tokens (future)    → status active        → "Disconnect"
 *   notion-workspace oauth2  1 token  (lapsing, no refresh token) → reconnect-needed → "Reconnecter"
 *   google-drive     oauth2  0 tokens             → status active        → "Connecter"
 *   stripe-billing   apiKey  0 tokens             → status active        → "—" (no flow)
 *
 * Token counts 0 / 1 / 2 also exercise the three `tokenCount` valueLabels
 * ("Aucun jeton" / "1 utilisateur" / "2 utilisateurs"); status active +
 * reconnect-needed exercise the "Active" / "Reconnect needed" status labels; oauth2 +
 * apiKey exercise the "OAuth2" / "API key" type labels.
 */
async function seedDirectory(
  executeQuery: ExecuteQueryFn,
  ownerId: string,
  enduserId: string
): Promise<void> {
  // oauth2, 2 future tokens → active → "Disconnect"
  await seedConnection(executeQuery, {
    id: 'conn-slack',
    name: 'slack-team',
    provider: 'slack',
    type: 'oauth2',
    createdAt: '2026-03-01T09:00:00.000Z',
  })
  await seedToken(executeQuery, {
    id: 'tok-slack-1',
    connectionId: 'conn-slack',
    userId: ownerId,
    expiresAt: isoFromNow(60),
  })
  await seedToken(executeQuery, {
    id: 'tok-slack-2',
    connectionId: 'conn-slack',
    userId: enduserId,
    expiresAt: isoFromNow(45),
  })

  // oauth2, 1 token expiring within 7 days with no refresh token → nothing
  // renews it → reconnect-needed → "Reconnecter"
  await seedConnection(executeQuery, {
    id: 'conn-notion',
    name: 'notion-workspace',
    provider: 'notion',
    type: 'oauth2',
    createdAt: '2026-03-02T09:00:00.000Z',
  })
  await seedToken(executeQuery, {
    id: 'tok-notion-1',
    connectionId: 'conn-notion',
    userId: ownerId,
    expiresAt: isoFromNow(3),
    refreshToken: null,
  })

  // oauth2, 0 tokens → active → "Connecter"
  await seedConnection(executeQuery, {
    id: 'conn-google',
    name: 'google-drive',
    provider: 'google',
    type: 'oauth2',
    createdAt: '2026-03-03T09:00:00.000Z',
  })

  // apiKey, 0 tokens → active → "—" (a static secret has nothing to connect)
  await seedConnection(executeQuery, {
    id: 'conn-stripe',
    name: 'stripe-billing',
    provider: 'stripe',
    type: 'apiKey',
    createdAt: '2026-03-04T09:00:00.000Z',
  })
}

/**
 * Pennylane, called by two automations, and Brevo, which nothing calls — the
 * directory's Used by / Last used / Last error columns (`-011`).
 */
const usageApp = (root: string) =>
  ({
    name: 'admin-dashboard-connections-usage-app',
    auth: { strategies: [{ type: 'emailAndPassword' }] },
    connections: [
      {
        name: 'pennylane',
        type: 'bearer',
        label: 'Pennylane',
        props: { token: 'pennylane-company-token' },
        baseUrl: root,
        operations: [{ name: 'list-invoices', method: 'GET', path: '/invoices' }],
      },
      {
        name: 'brevo',
        type: 'bearer',
        label: 'Brevo',
        props: { token: 'brevo-transactional-token' },
      },
    ],
    automations: [
      {
        name: 'sync-invoices',
        label: 'Sync invoices',
        trigger: { type: 'manual' },
        actions: [
          {
            name: 'fetchInvoices',
            type: 'connection',
            operator: 'call',
            props: { connection: 'pennylane', operation: 'list-invoices' },
          },
        ],
      },
      {
        name: 'export-ledger',
        label: 'Export ledger',
        trigger: { type: 'manual' },
        actions: [
          {
            name: 'readInvoices',
            type: 'connection',
            operator: 'call',
            props: { connection: 'pennylane', operation: 'list-invoices' },
          },
        ],
      },
    ],
  }) as const

// -- US-ADMIN-CONSOLE-DASHBOARD-CONNECTIONS — the Connections directory as a config
// system-source table: one row per connection, with its name + provider, type, status
// pill, token count, soonest expiry and created date; the localized
// status/type/token-count labels; the per-row connect/reconnect/disconnect affordances
// gated by the row's type + token state; the OAuth connect flow; the disconnect
// confirm; column sort and pagination. An app declaring no connection has no
// Connections destination at all. --
test.describe('US-ADMIN-CONSOLE-DASHBOARD-CONNECTIONS: the Connections directory converted onto a config system-source table', () => {
  test(
    'ADMIN-DASHBOARD-CONNECTIONS-DATATABLE-001: the directory is a config table bound via dataSource.system to GET /api/admin/connections (bespoke island gone)',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn, signUp, executeQuery }) => {
      // GIVEN: an admin on the Connections directory with four connections seeded
      await startServerWithSchema(DIRECTORY_APP, { adminBootstrap: ADMIN })
      const enduser = await signUp(ENDUSER)
      const owner = await signIn({ email: ADMIN.email, password: ADMIN.password })
      await seedDirectory(executeQuery, owner.user.id, enduser.user.id)

      // WHEN: the directory mounts, it fetches the connections read endpoint (the
      // table's SYSTEM source), NOT a per-table records endpoint.
      const listRequest = page.waitForRequest(
        (req) => new URL(req.url()).pathname === '/api/admin/connections' && req.method() === 'GET'
      )
      await page.goto('/_admin/connections')
      await listRequest

      // THEN: the directory is the standard config table component,
      // recognisable by its `data-component-type="data-table"` host, with no
      // `admin-connections-directory` island host.
      await expect(page.locator('[data-component-type="data-table"]')).toBeVisible()
      await expect(page.locator('[data-island="admin-connections-directory"]')).toHaveCount(0)

      // AND: the "Connections" table holds its seeded rows (one row per connection,
      // addressable by name).
      const table = page.getByRole('table', { name: 'Connections' })
      await expect(table).toBeVisible()
      await expect(table.getByRole('row').filter({ hasText: 'slack-team' })).toBeVisible()
      await expect(table.getByRole('row').filter({ hasText: 'google-drive' })).toBeVisible()
      await expect(table.getByRole('row').filter({ hasText: 'stripe-billing' })).toBeVisible()
    }
  )

  test(
    'ADMIN-DASHBOARD-CONNECTIONS-DATATABLE-002: raw enum cells render via valueLabels (status Active/Reconnect needed, type OAuth2/API key, and, once the Tokens column is shown, tokens No tokens/1 user/2 users)',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn, signUp, executeQuery }) => {
      // GIVEN: an admin on the Connections directory
      await startServerWithSchema(DIRECTORY_APP, { adminBootstrap: ADMIN })
      const enduser = await signUp(ENDUSER)
      const owner = await signIn({ email: ADMIN.email, password: ADMIN.password })
      await seedDirectory(executeQuery, owner.user.id, enduser.user.id)
      await page.goto('/_admin/connections')

      // The directory is the config table.
      await expect(page.locator('[data-component-type="data-table"]')).toBeVisible()
      const table = page.getByRole('table', { name: 'Connections' })
      await expect(table).toBeVisible()

      // WHEN: the directory renders the seeded connections
      // THEN: the type cells render the localized labels, NOT the raw enum. The
      // read endpoint is `.strict()` and returns the raw `oauth2`/`apiKey`, so the
      // relabel is render-only (valueLabels) — never a server mutation.
      const slackRow = table.getByRole('row').filter({ hasText: 'slack-team' })
      const stripeRow = table.getByRole('row').filter({ hasText: 'stripe-billing' })
      await expect(slackRow).toContainText('OAuth2')
      await expect(slackRow).not.toContainText('oauth2')
      await expect(stripeRow).toContainText('API key')
      await expect(stripeRow).not.toContainText('apiKey')

      // AND: the status cells render the localized health badges (Active /
      // Reconnect needed), not the raw `active` / `reconnect-needed`.
      const notionRow = table.getByRole('row').filter({ hasText: 'notion-workspace' })
      await expect(slackRow).toContainText('Active')
      await expect(notionRow).toContainText('Reconnect needed')
      await expect(notionRow).not.toContainText('reconnect-needed')

      // AND: once the Tokens column is shown (it starts hidden,
      // `-DATATABLE-012`), the token-count cells render the three localized
      // forms (0 / 1 / N) — "Aucun jeton" (google-drive, 0), "1 utilisateur"
      // (notion, 1), and "2 utilisateurs" (slack, 2).
      await showConnectionsColumn(page, 'Tokens')
      const googleRow = table.getByRole('row').filter({ hasText: 'google-drive' })
      await expect(googleRow).toContainText('No tokens')
      await expect(notionRow).toContainText('1 user')
      await expect(slackRow).toContainText('2 users')
    }
  )

  test(
    'ADMIN-DASHBOARD-CONNECTIONS-DATATABLE-003: visibleWhen gates the connect action — an oauth2 row with no tokens offers "Connecter"; an apiKey row offers NO connect/disconnect',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn, signUp, executeQuery }) => {
      // GIVEN: an admin on the directory
      await startServerWithSchema(DIRECTORY_APP, { adminBootstrap: ADMIN })
      const enduser = await signUp(ENDUSER)
      const owner = await signIn({ email: ADMIN.email, password: ADMIN.password })
      await seedDirectory(executeQuery, owner.user.id, enduser.user.id)
      await page.goto('/_admin/connections')

      // The directory is the config table.
      await expect(page.locator('[data-component-type="data-table"]')).toBeVisible()
      const table = page.getByRole('table', { name: 'Connections' })
      await expect(table).toBeVisible()

      // WHEN: the directory renders the seeded connections
      // THEN: the oauth2 connection with NO authorized tokens (google-drive) offers
      // the primary "Connecter" affordance — and no disconnect (nothing to revoke).
      // NOTE: the "Connect" matchers use `exact: true` because Playwright's
      // accessible-name match is a case-insensitive SUBSTRING by default, and the
      // labels "Disconnect" / "Reconnect" both contain the "connect"
      // stem — so a non-exact `{ name: 'Connect' }` would also match the
      // disconnect / reconnect buttons, making the `toHaveCount(0)` checks below
      // unsatisfiable. "Disconnect" / "Reconnect" matchers don't collide.
      const googleRow = table.getByRole('row').filter({ hasText: 'google-drive' })
      expect(await rowActionNames(googleRow)).toContain('Connect')
      expect(await rowActionNames(googleRow)).not.toContain('Disconnect')

      // AND: the apiKey connection (stripe-billing) carries a static secret — there
      // is nothing to connect, so visibleWhen renders NEITHER connect nor disconnect.
      const stripeRow = table.getByRole('row').filter({ hasText: 'stripe-billing' })
      expect(await rowActionNames(stripeRow)).not.toContain('Connect')
      expect(await rowActionNames(stripeRow)).not.toContain('Reconnect')
      expect(await rowActionNames(stripeRow)).not.toContain('Disconnect')
    }
  )

  test(
    'ADMIN-DASHBOARD-CONNECTIONS-DATATABLE-004: visibleWhen gates by token health — a healthy oauth2 row offers "Disconnect"; one whose token nothing renews offers "Reconnecter"',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn, signUp, executeQuery }) => {
      // GIVEN: an admin on the directory
      await startServerWithSchema(DIRECTORY_APP, { adminBootstrap: ADMIN })
      const enduser = await signUp(ENDUSER)
      const owner = await signIn({ email: ADMIN.email, password: ADMIN.password })
      await seedDirectory(executeQuery, owner.user.id, enduser.user.id)
      await page.goto('/_admin/connections')

      // The directory is the config table.
      await expect(page.locator('[data-component-type="data-table"]')).toBeVisible()
      const table = page.getByRole('table', { name: 'Connections' })
      await expect(table).toBeVisible()

      // WHEN: the directory renders the seeded connections
      // THEN: the healthy oauth2 connection (slack-team, active tokens) offers ONLY
      // "Disconnect" — there is nothing to reconnect while the tokens are valid.
      const slackRow = table.getByRole('row').filter({ hasText: 'slack-team' })
      expect(await rowActionNames(slackRow)).toContain('Disconnect')
      expect(await rowActionNames(slackRow)).not.toContain('Connect')
      expect(await rowActionNames(slackRow)).not.toContain('Reconnect')

      // AND: the oauth2 connection whose token nothing renews (notion-workspace)
      // surfaces the "Reconnecter" re-authorize affordance (re-run the OAuth flow
      // before it lapses); a plain "Connecter" is NOT shown (it already has tokens).
      const notionRow = table.getByRole('row').filter({ hasText: 'notion-workspace' })
      expect(await rowActionNames(notionRow)).toContain('Reconnect')
      expect(await rowActionNames(notionRow)).not.toContain('Connect')
    }
  )

  test(
    'ADMIN-DASHBOARD-CONNECTIONS-DATATABLE-005: "Connecter" is a mode:oauth fetch action — it POSTs the authorize endpoint then navigates the browser to the returned provider URL',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn, mockServer }) => {
      // GIVEN: an admin on a directory whose oauth2 connection (declared in
      // app.connections so the authorize endpoint resolves its props by name) has
      // NO tokens — so its row shows "Connecter". `authorizationUrl` points at the
      // in-process OAuth mock, which stands in for the real provider (the
      // same-origin-destination technique of oauth-action-mode.spec.ts adapted to
      // the connections authorize endpoint, which returns an absolute provider URL).
      const connName = 'google-drive'
      await startServerWithSchema(
        oauthApp(connName, mockServer.getAuthorizationUrl(), mockServer.getTokenUrl()),
        { adminBootstrap: ADMIN }
      )
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      // Sanity: the connection seeded at boot reports zero tokens (so it is in the
      // "Connecter" state) before we drive the directory.
      const listBody = await (await page.request.get('/api/admin/connections')).json()
      const seeded = (
        listBody as { connections: Array<{ name: string; tokenCount: number }> }
      ).connections.find((c) => c.name === connName)
      expect(seeded?.tokenCount).toBe(0)

      await page.goto('/_admin/connections')

      // The directory is the config table.
      await expect(page.locator('[data-component-type="data-table"]')).toBeVisible()
      const row = page
        .getByRole('table', { name: 'Connections' })
        .getByRole('row')
        .filter({ hasText: OAUTH_LABEL })
      expect(await rowActionNames(row)).toContain('Connect')

      // WHEN: the admin clicks "Connecter" — capture BOTH halves of the
      // fetch-then-redirect oauth contract:
      //   (a) the authorize endpoint is FETCHED (POST …/authorize), and
      //   (b) the browser then NAVIGATES to the returned provider URL.
      const authorizeFetch = page.waitForRequest(
        (req) =>
          /\/api\/admin\/connections\/[^/?]+\/authorize/.test(req.url()) && req.method() === 'POST'
      )
      const providerNavigation = page.waitForRequest((req) =>
        req.url().startsWith(mockServer.getAuthorizationUrl())
      )
      await chooseRowActionThatLeaves(row, 'Connect')

      // THEN: the authorize endpoint was fetched, and the browser was sent to the
      // returned provider authorization URL — the fetch-then-redirect oauth gesture.
      await authorizeFetch
      const nav = await providerNavigation
      // The navigated URL carries the OAuth params the authorize endpoint appended
      // (a real provider redirect, not a bare config string).
      const params = new URL(nav.url()).searchParams
      expect(params.get('client_id')).toBe('directory-client-id')
      expect(params.get('state')).toBeTruthy()
    }
  )

  test(
    'ADMIN-DASHBOARD-CONNECTIONS-DATATABLE-006: "Disconnect" is a confirm-gated fetch action — confirming POSTs the disconnect endpoint',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn, signUp, executeQuery }) => {
      // GIVEN: an admin on the directory; the slack-team connection holds tokens
      // (active) so its row shows the destructive "Disconnect".
      await startServerWithSchema(DIRECTORY_APP, { adminBootstrap: ADMIN })
      const enduser = await signUp(ENDUSER)
      const owner = await signIn({ email: ADMIN.email, password: ADMIN.password })
      await seedDirectory(executeQuery, owner.user.id, enduser.user.id)
      await page.goto('/_admin/connections')

      // The directory is the config table.
      await expect(page.locator('[data-component-type="data-table"]')).toBeVisible()
      const slackRow = page
        .getByRole('table', { name: 'Connections' })
        .getByRole('row')
        .filter({ hasText: 'slack-team' })
      expect(await rowActionNames(slackRow)).toContain('Disconnect')

      // WHEN: the admin arms "Disconnect" — the config `confirm` gate surfaces a
      // destructive confirmation dialog before any token is revoked.
      await clickRowAction(slackRow, 'Disconnect')
      const confirm = page.getByRole('alertdialog')
      await expect(confirm).toBeVisible()

      // AND: confirms it; capture the disconnect call
      const disconnectReq = page.waitForRequest(
        (req) =>
          /\/api\/admin\/connections\/[^/?]+\/disconnect/.test(req.url()) && req.method() === 'POST'
      )
      await confirm.getByRole('button', { name: 'Disconnect' }).click()

      // THEN: the disconnect endpoint is POSTed for the connection (the revoke +
      // delete that returns it to the unconnected state).
      const disconnect = await disconnectReq
      expect(disconnect.url()).toMatch(/\/api\/admin\/connections\/[^/?]+\/disconnect/)
    }
  )

  test(
    'ADMIN-DASHBOARD-CONNECTIONS-DATATABLE-007: an app declaring no connections has no Connections destination — the page answers 404 and the sidebar offers no Connections row',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: an admin on an app that declares NO connections
      await startServerWithSchema(EMPTY_APP, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: the admin opens the Connections address directly
      const connections = await page.goto('/_admin/connections')

      // THEN: it answers exactly what an undeclared address answers — there is
      // no empty directory telling an outsider this instance has no integration
      expect(connections?.status()).toBe(404)
      expect((await page.request.get('/_admin/no-such-destination')).status()).toBe(404)

      // AND: the console still serves, and offers no row leading to the absent page
      expect((await page.goto('/_admin/users'))?.status()).toBe(200)
      await expect(page.getByTestId('data-nav-users')).toBeVisible()
      await expect(page.getByTestId('data-nav-connections')).toHaveCount(0)
    }
  )

  // -- REGRESSION (@regression) — one optimized workflow over the system-source
  // Connections directory. No snapshot assertion. --
  test(
    'ADMIN-DASHBOARD-CONNECTIONS-DATATABLE-008: a read-only operator sees the directory with no Connect, Reconnect or Disconnect button, which an admin sees',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn, signUp, executeQuery }) => {
      // GIVEN: the seeded directory — a tokenless oauth2 row, a healthy one, an expiring one
      await startServerWithSchema(DIRECTORY_APP, { adminBootstrap: ADMIN })
      const enduser = await signUp(ENDUSER)
      const owner = await signIn({ email: ADMIN.email, password: ADMIN.password })
      await seedDirectory(executeQuery, owner.user.id, enduser.user.id)

      // AND (control): the admin is offered Connect, Disconnect and Reconnect
      await page.goto('/_admin/connections')
      const adminTable = page.getByRole('table', { name: 'Connections' })
      expect(
        await rowActionNames(adminTable.getByRole('row').filter({ hasText: 'google-drive' }))
      ).toContain('Connect')
      expect(
        await rowActionNames(adminTable.getByRole('row').filter({ hasText: 'slack-team' }))
      ).toContain('Disconnect')

      // WHEN: a read-only operator, whom those writes answer 404, opens the directory
      await signInConsoleViewer({ signUp, signIn, executeQuery })
      await page.goto('/_admin/connections')

      // THEN: she reads every connection
      const table = page.getByRole('table', { name: 'Connections' })
      await expect(table.getByRole('row').filter({ hasText: 'google-drive' })).toBeVisible()
      await expect(table.getByRole('row').filter({ hasText: 'slack-team' })).toBeVisible()
      await expect(table.getByRole('row').filter({ hasText: 'notion-workspace' })).toBeVisible()

      // AND: no row offers her a button whose request would be refused
      expect(await rowActionNames(table)).not.toContain('Connect')
      expect(await rowActionNames(table)).not.toContain('Reconnect')
      expect(await rowActionNames(table)).not.toContain('Disconnect')
    }
  )

  test(
    'ADMIN-DASHBOARD-CONNECTIONS-DATATABLE-009: one Connection column names each connection as "name · provider", or by its name alone when the two are the same word — there is no separate Provider column',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn, signUp, executeQuery }) => {
      // GIVEN: the four seeded connections, plus one whose name is its provider
      // in another case — which must never read "expired-mock · expired-mock"
      await startServerWithSchema(DIRECTORY_APP, { adminBootstrap: ADMIN })
      const enduser = await signUp(ENDUSER)
      const owner = await signIn({ email: ADMIN.email, password: ADMIN.password })
      await seedDirectory(executeQuery, owner.user.id, enduser.user.id)
      await seedConnection(executeQuery, {
        id: 'conn-pennylane',
        name: 'Pennylane',
        provider: 'pennylane',
        type: 'apiKey',
        createdAt: '2026-03-05T09:00:00.000Z',
      })

      // WHEN: the operator opens the Connections directory
      await page.goto('/_admin/connections')
      const table = page.getByRole('table', { name: 'Connections' })
      await expect(table).toBeVisible()

      // THEN: one "Connection" column names the connection, and no "Provider"
      // column repeats half of it
      await expect(
        table.getByRole('columnheader', { name: 'Connection', exact: true })
      ).toHaveCount(1)
      await expect(table.getByRole('columnheader', { name: 'Provider', exact: true })).toHaveCount(
        0
      )

      // AND: a connection whose name differs from its provider reads both,
      // joined by a middle dot, in one cell
      const slackRow = table.getByRole('row').filter({ hasText: 'slack-team' })
      await expect(
        slackRow.getByRole('cell', { name: 'slack-team · slack', exact: true })
      ).toHaveCount(1)

      // AND: a connection named after its provider reads its name once
      const pennylaneRow = table.getByRole('row').filter({ hasText: 'Pennylane' })
      await expect(pennylaneRow.getByRole('cell', { name: 'Pennylane', exact: true })).toHaveCount(
        1
      )
      await expect(pennylaneRow).not.toContainText('·')
    }
  )

  test(
    'ADMIN-DASHBOARD-CONNECTIONS-DATATABLE-010: a connection with no token reads the muted em-dash in its Expiration cell, never a blank cell',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn, signUp, executeQuery }) => {
      // GIVEN: the four seeded connections — `stripe-billing` (an API key) and
      // `google-drive` (an oauth2 connection nobody has connected yet) hold no
      // token, so the read endpoint answers `expiresAt: null` for both, while
      // `notion-workspace` holds a token nothing renews, with an expiry
      await startServerWithSchema(DIRECTORY_APP, { adminBootstrap: ADMIN })
      const enduser = await signUp(ENDUSER)
      const owner = await signIn({ email: ADMIN.email, password: ADMIN.password })
      await seedDirectory(executeQuery, owner.user.id, enduser.user.id)

      // WHEN: the operator opens the Connections directory
      await page.goto('/_admin/connections')
      const table = page.getByRole('table', { name: 'Connections' })
      await expect(table).toBeVisible()

      // The Expiration column is addressed by its header's position, so the
      // assertion reads the cell under that header and not any "—" elsewhere in
      // the row (the actions cell of an API-key row is empty too).
      const headers = await table.getByRole('columnheader').allInnerTexts()
      const expirationIndex = headers.findIndex((text) => text.trim() === 'Expiration')
      expect(expirationIndex).toBeGreaterThanOrEqual(0)
      const expirationCell = (name: string) =>
        table.getByRole('row').filter({ hasText: name }).getByRole('cell').nth(expirationIndex)

      // THEN: an absent expiry reads the grid's muted em-dash placeholder — the
      // same element an empty typed cell draws — on a `format: 'datetime'`
      // column, for the API key and for the unconnected oauth2 row alike
      for (const name of ['stripe-billing', 'google-drive']) {
        const cell = expirationCell(name)
        await expect(cell).toHaveText('—')
        await expect(cell.locator('span.text-muted-foreground')).toHaveText('—')
      }

      // AND (control): a connection whose expiry someone has to act on still
      // prints a date, so the dash above is the empty value speaking, not a
      // column that lost its formatter
      const notionExpiration = expirationCell('notion-workspace')
      await expect(notionExpiration).not.toHaveText('—')
      await expect(notionExpiration).toHaveText(/\d/)
    }
  )

  test(
    'ADMIN-DASHBOARD-CONNECTIONS-DATATABLE-011: each connection says which automations use it, when one last called it and the error that call ended on',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn, mockServer }) => {
      // GIVEN: Pennylane, called by the invoice sync and the ledger export,
      // whose first answer is a 500 — and a second connection nothing calls
      const root = mockServer.getApiUrl('').replace(/\/$/, '')
      await mockServer.seedResponse('invoices', { error: 'maintenance' }, 500, { once: true })
      await startServerWithSchema(usageApp(root), { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: the operator opens the directory before anything has run
      await page.goto('/_admin/connections')
      const table = page.getByRole('table', { name: 'Connections' })
      await expect(table).toBeVisible()

      // THEN: the three usage columns are drawn
      for (const column of ['Used by', 'Last used', 'Last error']) {
        await expect(table.getByRole('columnheader', { name: column, exact: true })).toHaveCount(1)
      }

      // AND: Pennylane names the two automations that call it as a person reads
      // them — never the raw objects the read returns — and the unused
      // connection names none
      const pennylane = table.getByRole('row').filter({ hasText: 'Pennylane' })
      const unused = table.getByRole('row').filter({ hasText: 'Brevo' })
      const cellUnder = async (row: typeof pennylane, column: string) => {
        await expect(table.getByRole('columnheader', { name: column, exact: true })).toHaveCount(1)
        const headers = await table.getByRole('columnheader').allTextContents()
        // A sortable header's text carries its sort glyph after the label
        const index = headers.findIndex(
          (text) => text.replaceAll(/[\s↕↑↓]+/g, ' ').trim() === column
        )
        expect(index, `${column} in ${JSON.stringify(headers)}`).toBeGreaterThanOrEqual(0)
        return row.getByRole('cell').nth(index)
      }
      const usedBy = await cellUnder(pennylane, 'Used by')
      await expect(usedBy).toContainText('Export ledger')
      await expect(usedBy).toContainText('Sync invoices')
      await expect(usedBy).not.toContainText('[object')
      await expect(usedBy).not.toContainText('{')
      await expect(await cellUnder(unused, 'Used by')).not.toContainText(/Sync|Export/)

      // AND: nothing has called it yet, so it has no last use and no error
      await expect(await cellUnder(pennylane, 'Last used')).toHaveText('—')
      await expect(await cellUnder(pennylane, 'Last error')).not.toContainText(/\w/)

      // WHEN: the invoice sync runs and Pennylane answers 500
      const trigger = await page.request.post('/api/automations/sync-invoices/trigger', {
        data: {},
      })
      expect(trigger.ok(), `the run was refused: ${trigger.status()}`).toBe(true)
      await expect
        .poll(async () => {
          const response = await page.request.get('/api/admin/connections')
          const { connections } = (await response.json()) as {
            readonly connections: ReadonlyArray<Record<string, unknown>>
          }
          return connections.find((c) => c['name'] === 'pennylane')?.['lastError'] ?? null
        })
        .not.toBeNull()
      await page.reload()

      // THEN: the row says it was used, and shows the error that call ended on
      await expect(await cellUnder(pennylane, 'Last used')).not.toHaveText('—')
      await expect(await cellUnder(pennylane, 'Last error')).toContainText('500')
    }
  )

  test(
    'ADMIN-DASHBOARD-CONNECTIONS-DATATABLE-012: Tokens and Created start hidden beside the usage columns, listed unchecked under View › Hide fields, so an operator can bring them back',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn, signUp, executeQuery }) => {
      // GIVEN: the four seeded connections — 0, 1 and 2 tokens among them
      await startServerWithSchema(DIRECTORY_APP, { adminBootstrap: ADMIN })
      const enduser = await signUp(ENDUSER)
      const owner = await signIn({ email: ADMIN.email, password: ADMIN.password })
      await seedDirectory(executeQuery, owner.user.id, enduser.user.id)
      // WHEN: the operator opens the directory
      await page.goto('/_admin/connections')
      const table = page.getByRole('table', { name: 'Connections' })
      await expect(table).toBeVisible()

      // THEN: the usage columns are drawn on arrival (the positive control) …
      await expect(table.getByRole('columnheader', { name: 'Used by', exact: true })).toHaveCount(1)

      // … and Tokens and Created are not
      for (const column of ['Tokens', 'Created']) {
        await expect(table.getByRole('columnheader', { name: column, exact: true })).toHaveCount(0)
      }

      // AND: both are listed, unchecked, under View › Hide fields — so a column
      // that starts hidden is never out of reach
      await page
        .getByRole('toolbar', { name: 'Search and filters', exact: true })
        .getByRole('button', { name: 'View', exact: true })
        .click()
      await page
        .getByRole('menu', { name: 'View', exact: true })
        .getByRole('menuitem', { name: 'Hide fields', exact: true })
        .click()
      for (const column of ['Tokens', 'Created']) {
        await expect(
          page.getByRole('menuitemcheckbox', { name: column, exact: true })
        ).toHaveAttribute('aria-checked', 'false')
      }

      // WHEN: the operator checks Tokens
      await page.getByRole('menuitemcheckbox', { name: 'Tokens', exact: true }).click()
      await page.keyboard.press('Escape')

      // THEN: it is back, its cells reading the token count as words
      await expect(table.getByRole('columnheader', { name: 'Tokens', exact: true })).toHaveCount(1)
      await expect(table.getByRole('row').filter({ hasText: 'google-drive' })).toContainText(
        'No tokens'
      )
      await expect(table.getByRole('row').filter({ hasText: 'slack-team' })).toContainText(
        '2 users'
      )
    }
  )

  test(
    'ADMIN-DASHBOARD-CONNECTIONS-DATATABLE-013: a connection the app renews itself reads Active and says it renews automatically, and a client-credentials one offers no Connect, Reconnect or Disconnect',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn, executeQuery, mockServer }) => {
      // GIVEN: Contentsquare, a client-credentials connection, and Google
      // Calendar, connected minutes ago: its access token lives two hours and
      // came with a refresh token
      await startServerWithSchema(selfRenewingApp(mockServer.getTokenUrl()), {
        adminBootstrap: ADMIN,
      })
      const owner = await signIn({ email: ADMIN.email, password: ADMIN.password })
      await seedConnection(executeQuery, {
        id: 'conn-gcal',
        name: 'google-calendar',
        provider: 'google',
        type: 'oauth2',
        createdAt: '2026-11-03T15:30:00.000Z',
      })
      await seedToken(executeQuery, {
        id: 'tok-gcal',
        connectionId: 'conn-gcal',
        userId: owner.user.id,
        expiresAt: new Date(Date.now() + 2 * 60 * 60 * 1000).toISOString(),
      })

      // WHEN: the operator opens the Connections directory
      await page.goto('/_admin/connections')
      const table = page.getByRole('table', { name: 'Connections' })
      await expect(table).toBeVisible()

      // THEN: both read Active and say they renew automatically, so neither
      // reads as something to act on
      for (const name of ['google-calendar', 'contentsquare']) {
        const row = table.getByRole('row').filter({ hasText: name })
        await expect(row).toContainText('Active')
        await expect(row).toContainText('Renews automatically')
        await expect(row).not.toContainText('Expiring soon')
        await expect(row).not.toContainText('Reconnect needed')
        await expect(row).not.toContainText('Not connected')
        expect(await rowActionNames(row)).not.toContain('Reconnect')
      }

      // AND: the client-credentials connection offers no row action at all:
      // nobody authorizes a machine-to-machine grant
      const contentsquare = table.getByRole('row').filter({ hasText: 'contentsquare' })
      expect(await rowActionNames(contentsquare)).not.toContain('Connect')
      expect(await rowActionNames(contentsquare)).not.toContain('Disconnect')

      // AND (control): an authorization-code connection nobody has connected
      // still offers Connect, and does not claim to renew itself
      const calendly = table.getByRole('row').filter({ hasText: 'calendly' })
      expect(await rowActionNames(calendly)).toContain('Connect')
      await expect(calendly).not.toContainText('Renews automatically')
    }
  )

  test(
    'ADMIN-DASHBOARD-CONNECTIONS-DATATABLE-014: a row action whose request fails shows its error to the operator and leaves the row as it was',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn, mockServer }) => {
      // GIVEN: Calendly, whose configuration names no authorizationUrl, so its
      // authorize request is refused
      await startServerWithSchema(selfRenewingApp(mockServer.getTokenUrl()), {
        adminBootstrap: ADMIN,
      })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await page.goto('/_admin/connections')
      const table = page.getByRole('table', { name: 'Connections' })
      const calendly = table.getByRole('row').filter({ hasText: 'calendly' })
      await expect(calendly).toBeVisible()

      // WHEN: the operator presses Connect and the authorize request fails
      const refused = page.waitForResponse(
        (res) =>
          /\/api\/admin\/connections\/[^/?]+\/authorize/.test(res.url()) &&
          res.request().method() === 'POST'
      )
      await clickRowAction(calendly, 'Connect')
      expect((await refused).ok()).toBe(false)

      // THEN: the refusal's message is announced to the operator, as an inline
      // alert or a toast
      await expect(
        page
          .getByRole('alert')
          .or(page.getByRole('status'))
          .filter({ hasText: 'authorizationUrl' })
          .first()
      ).toBeVisible()

      // AND: the page stayed where it was, the row unchanged and still offering
      // Connect
      await expect(page).toHaveURL(/\/_admin\/connections/)
      await expect(calendly).toContainText('Not connected')
      expect(await rowActionNames(calendly)).toContain('Connect')
    }
  )

  test(
    'ADMIN-DASHBOARD-CONNECTIONS-DATATABLE-REGRESSION: the converted directory is a system-source table — localized cells, type/token-gated connect/reconnect/disconnect actions, the oauth connect flow, the disconnect confirm, and no destination on an app declaring none',
    { tag: ['@regression', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn, signUp, executeQuery, mockServer }) => {
      await test.step('ADMIN-DASHBOARD-CONNECTIONS-DATATABLE-001: the directory is a config table over GET /api/admin/connections (bespoke island gone, rows preserved)', async () => {
        await startServerWithSchema(DIRECTORY_APP, { adminBootstrap: ADMIN })
        const enduser = await signUp(ENDUSER)
        const owner = await signIn({ email: ADMIN.email, password: ADMIN.password })
        await seedDirectory(executeQuery, owner.user.id, enduser.user.id)
        const listRequest = page.waitForRequest(
          (req) =>
            new URL(req.url()).pathname === '/api/admin/connections' && req.method() === 'GET'
        )
        await page.goto('/_admin/connections')
        await listRequest
        await expect(page.locator('[data-component-type="data-table"]')).toBeVisible()
        await expect(page.locator('[data-island="admin-connections-directory"]')).toHaveCount(0)
        await expect(page.getByRole('table', { name: 'Connections' })).toBeVisible()
      })

      await test.step('ADMIN-DASHBOARD-CONNECTIONS-DATATABLE-009: one Connection column reads "name · provider", with no Provider column', async () => {
        const table = page.getByRole('table', { name: 'Connections' })
        await expect(
          table.getByRole('columnheader', { name: 'Provider', exact: true })
        ).toHaveCount(0)
        const slackRow = table.getByRole('row').filter({ hasText: 'slack-team' })
        await expect(
          slackRow.getByRole('cell', { name: 'slack-team · slack', exact: true })
        ).toHaveCount(1)
      })

      await test.step('ADMIN-DASHBOARD-CONNECTIONS-DATATABLE-002: raw enum cells render via valueLabels (Active / Reconnect needed, OAuth2 / API key, No tokens / 1 user / 2 users)', async () => {
        const table = page.getByRole('table', { name: 'Connections' })
        const slackRow = table.getByRole('row').filter({ hasText: 'slack-team' })
        const notionRow = table.getByRole('row').filter({ hasText: 'notion-workspace' })
        const stripeRow = table.getByRole('row').filter({ hasText: 'stripe-billing' })
        const googleRow = table.getByRole('row').filter({ hasText: 'google-drive' })
        await expect(slackRow).toContainText('OAuth2')
        await expect(stripeRow).toContainText('API key')
        await expect(slackRow).toContainText('Active')
        await expect(notionRow).toContainText('Reconnect needed')
        await showConnectionsColumn(page, 'Tokens')
        await expect(googleRow).toContainText('No tokens')
        await expect(notionRow).toContainText('1 user')
        await expect(slackRow).toContainText('2 users')
      })

      await test.step('ADMIN-DASHBOARD-CONNECTIONS-DATATABLE-003 + ADMIN-DASHBOARD-CONNECTIONS-DATATABLE-004: visibleWhen gates the per-row connect / reconnect / disconnect affordances', async () => {
        const table = page.getByRole('table', { name: 'Connections' })
        // oauth2 + 0 tokens → Connecter only
        const googleRow = table.getByRole('row').filter({ hasText: 'google-drive' })
        expect(await rowActionNames(googleRow)).toContain('Connect')
        expect(await rowActionNames(googleRow)).not.toContain('Disconnect')
        // apiKey → no connect/disconnect
        const stripeRow = table.getByRole('row').filter({ hasText: 'stripe-billing' })
        expect(await rowActionNames(stripeRow)).not.toContain('Connect')
        expect(await rowActionNames(stripeRow)).not.toContain('Disconnect')
        // oauth2 + active tokens → Disconnect only
        const slackRow = table.getByRole('row').filter({ hasText: 'slack-team' })
        expect(await rowActionNames(slackRow)).toContain('Disconnect')
        expect(await rowActionNames(slackRow)).not.toContain('Connect')
        // oauth2 + a token nothing renews → Reconnecter
        const notionRow = table.getByRole('row').filter({ hasText: 'notion-workspace' })
        expect(await rowActionNames(notionRow)).toContain('Reconnect')
      })

      await test.step('ADMIN-DASHBOARD-CONNECTIONS-DATATABLE-006: "Disconnect" is confirm-gated and POSTs the disconnect endpoint', async () => {
        const slackRow = page
          .getByRole('table', { name: 'Connections' })
          .getByRole('row')
          .filter({ hasText: 'slack-team' })
        await clickRowAction(slackRow, 'Disconnect')
        const confirm = page.getByRole('alertdialog')
        await expect(confirm).toBeVisible()
        const disconnectReq = page.waitForRequest(
          (req) =>
            /\/api\/admin\/connections\/[^/?]+\/disconnect/.test(req.url()) &&
            req.method() === 'POST'
        )
        await confirm.getByRole('button', { name: 'Disconnect' }).click()
        await disconnectReq
      })

      await test.step('ADMIN-DASHBOARD-CONNECTIONS-DATATABLE-005: "Connecter" POSTs the authorize endpoint then navigates to the returned provider URL (mode:oauth)', async () => {
        const connName = 'google-drive'
        await startServerWithSchema(
          oauthApp(connName, mockServer.getAuthorizationUrl(), mockServer.getTokenUrl()),
          { adminBootstrap: ADMIN }
        )
        await signIn({ email: ADMIN.email, password: ADMIN.password })
        await page.goto('/_admin/connections')
        await expect(page.locator('[data-component-type="data-table"]')).toBeVisible()
        const row = page
          .getByRole('table', { name: 'Connections' })
          .getByRole('row')
          .filter({ hasText: OAUTH_LABEL })
        expect(await rowActionNames(row)).toContain('Connect')
        const authorizeFetch = page.waitForRequest(
          (req) =>
            /\/api\/admin\/connections\/[^/?]+\/authorize/.test(req.url()) &&
            req.method() === 'POST'
        )
        const providerNavigation = page.waitForRequest((req) =>
          req.url().startsWith(mockServer.getAuthorizationUrl())
        )
        await chooseRowActionThatLeaves(row, 'Connect')
        await authorizeFetch
        await providerNavigation
      })

      await test.step('ADMIN-DASHBOARD-CONNECTIONS-DATATABLE-007: an app declaring no connections has no Connections destination', async () => {
        await startServerWithSchema(EMPTY_APP, { adminBootstrap: ADMIN })
        await signIn({ email: ADMIN.email, password: ADMIN.password })
        expect((await page.goto('/_admin/connections'))?.status()).toBe(404)
        expect((await page.goto('/_admin/users'))?.status()).toBe(200)
        await expect(page.getByTestId('data-nav-connections')).toHaveCount(0)
      })

      // ── Story: ADMIN-DASHBOARD-CONNECTIONS-DATATABLE-REGRESSION-2 ──
      {
        // Page state outlives a story: start this one from the default viewport, media and routes.
        await page.setViewportSize({ width: 1280, height: 720 })
        await page.emulateMedia({ colorScheme: null, media: null, reducedMotion: null })
        await page.unrouteAll({ behavior: 'ignoreErrors' })

        await test.step('ADMIN-DASHBOARD-CONNECTIONS-DATATABLE-REGRESSION-2: a read-only operator reads the directory without a write affordance', async () => {
          await startServerWithSchema(DIRECTORY_APP, { freshDatabase: true, adminBootstrap: ADMIN })
          const enduser = await signUp(ENDUSER)
          const owner = await signIn({ email: ADMIN.email, password: ADMIN.password })
          await seedDirectory(executeQuery, owner.user.id, enduser.user.id)
        })

        await test.step('ADMIN-DASHBOARD-CONNECTIONS-DATATABLE-008: the viewer is offered no connect, reconnect or disconnect', async () => {
          await signInConsoleViewer({ signUp, signIn, executeQuery })
          await page.goto('/_admin/connections')
          const table = page.getByRole('table', { name: 'Connections' })
          await expect(table.getByRole('row').filter({ hasText: 'slack-team' })).toBeVisible()
          expect(await rowActionNames(table)).not.toContain('Connect')
          expect(await rowActionNames(table)).not.toContain('Reconnect')
          expect(await rowActionNames(table)).not.toContain('Disconnect')
        })
      }

      await test.step('ADMIN-DASHBOARD-CONNECTIONS-DATATABLE-010: a connection with no token reads the muted em-dash in its Expiration cell, never a blank cell', async () => {
        // GIVEN: the four seeded connections — `stripe-billing` (an API key) and
        // `google-drive` (an oauth2 connection nobody has connected yet) hold no
        // token, so the read endpoint answers `expiresAt: null` for both, while
        // `notion-workspace` holds a token nothing renews, with an expiry
        await startServerWithSchema(DIRECTORY_APP, { freshDatabase: true, adminBootstrap: ADMIN })
        const enduser = await signUp(ENDUSER)
        const owner = await signIn({ email: ADMIN.email, password: ADMIN.password })
        await seedDirectory(executeQuery, owner.user.id, enduser.user.id)

        // WHEN: the operator opens the Connections directory
        await page.goto('/_admin/connections')
        const table = page.getByRole('table', { name: 'Connections' })
        await expect(table).toBeVisible()

        // The Expiration column is addressed by its header's position, so the
        // assertion reads the cell under that header and not any "—" elsewhere in
        // the row (the actions cell of an API-key row is empty too).
        const headers = await table.getByRole('columnheader').allInnerTexts()
        const expirationIndex = headers.findIndex((text) => text.trim() === 'Expiration')
        expect(expirationIndex).toBeGreaterThanOrEqual(0)
        const expirationCell = (name: string) =>
          table.getByRole('row').filter({ hasText: name }).getByRole('cell').nth(expirationIndex)

        // THEN: an absent expiry reads the grid's muted em-dash placeholder — the
        // same element an empty typed cell draws — on a `format: 'datetime'`
        // column, for the API key and for the unconnected oauth2 row alike
        for (const name of ['stripe-billing', 'google-drive']) {
          const cell = expirationCell(name)
          await expect(cell).toHaveText('—')
          await expect(cell.locator('span.text-muted-foreground')).toHaveText('—')
        }

        // AND (control): a connection whose expiry someone has to act on still
        // prints a date, so the dash above is the empty value speaking
        const notionExpiration = expirationCell('notion-workspace')
        await expect(notionExpiration).not.toHaveText('—')
        await expect(notionExpiration).toHaveText(/\d/)
      })

      await test.step('ADMIN-DASHBOARD-CONNECTIONS-DATATABLE-011: each connection says which automations use it, when one last called it and the error that call ended on', async () => {
        const root = mockServer.getApiUrl('').replace(/\/$/, '')
        await mockServer.seedResponse('invoices', { error: 'maintenance' }, 500, { once: true })
        await startServerWithSchema(usageApp(root), { freshDatabase: true, adminBootstrap: ADMIN })
        await signIn({ email: ADMIN.email, password: ADMIN.password })
        await page.goto('/_admin/connections')
        const table = page.getByRole('table', { name: 'Connections' })
        await expect(table.getByRole('columnheader', { name: 'Used by', exact: true })).toHaveCount(
          1
        )
        const pennylane = table.getByRole('row').filter({ hasText: 'Pennylane' })
        await expect(pennylane).toContainText('Export ledger')
        await expect(pennylane).toContainText('Sync invoices')
        const trigger = await page.request.post('/api/automations/sync-invoices/trigger', {
          data: {},
        })
        expect(trigger.ok()).toBe(true)
        // The run settles server-side: wait for the read the grid draws from to
        // carry its error, then reload ONCE and give the island its full mount.
        // A reload loop with a short per-attempt timeout never passes on a slow
        // browser: each reload restarts the island's mount and read.
        await expect
          .poll(async () => {
            const response = await page.request.get('/api/admin/connections')
            const { connections } = (await response.json()) as {
              readonly connections: ReadonlyArray<Record<string, unknown>>
            }
            return connections.find((c) => c['name'] === 'pennylane')?.['lastError'] ?? null
          })
          .not.toBeNull()
        await page.reload()
        await expect(pennylane).toContainText('500')
      })

      await test.step('ADMIN-DASHBOARD-CONNECTIONS-DATATABLE-012: Tokens and Created start hidden, listed unchecked under View › Hide fields, and Tokens comes back when checked', async () => {
        await startServerWithSchema(DIRECTORY_APP, { freshDatabase: true, adminBootstrap: ADMIN })
        const enduser = await signUp(ENDUSER)
        const owner = await signIn({ email: ADMIN.email, password: ADMIN.password })
        await seedDirectory(executeQuery, owner.user.id, enduser.user.id)
        await page.goto('/_admin/connections')
        const table = page.getByRole('table', { name: 'Connections' })
        await expect(table.getByRole('columnheader', { name: 'Used by', exact: true })).toHaveCount(
          1
        )
        for (const column of ['Tokens', 'Created']) {
          await expect(table.getByRole('columnheader', { name: column, exact: true })).toHaveCount(
            0
          )
        }
        await page
          .getByRole('toolbar', { name: 'Search and filters', exact: true })
          .getByRole('button', { name: 'View', exact: true })
          .click()
        await page
          .getByRole('menu', { name: 'View', exact: true })
          .getByRole('menuitem', { name: 'Hide fields', exact: true })
          .click()
        const tokens = page.getByRole('menuitemcheckbox', { name: 'Tokens', exact: true })
        await expect(tokens).toHaveAttribute('aria-checked', 'false')
        await tokens.click()
        await page.keyboard.press('Escape')
        await expect(table.getByRole('columnheader', { name: 'Tokens', exact: true })).toHaveCount(
          1
        )
      })

      // ── Story: a connection the app renews itself asks nothing of the operator ──
      await test.step('ADMIN-DASHBOARD-CONNECTIONS-DATATABLE-013: a self-renewing connection reads Active and renews automatically; a client-credentials one offers no row action', async () => {
        await startServerWithSchema(selfRenewingApp(mockServer.getTokenUrl()), {
          freshDatabase: true,
          adminBootstrap: ADMIN,
        })
        const owner = await signIn({ email: ADMIN.email, password: ADMIN.password })
        await seedConnection(executeQuery, {
          id: 'conn-gcal',
          name: 'google-calendar',
          provider: 'google',
          type: 'oauth2',
          createdAt: '2026-11-03T15:30:00.000Z',
        })
        await seedToken(executeQuery, {
          id: 'tok-gcal',
          connectionId: 'conn-gcal',
          userId: owner.user.id,
          expiresAt: new Date(Date.now() + 2 * 60 * 60 * 1000).toISOString(),
        })
        await page.goto('/_admin/connections')
        const table = page.getByRole('table', { name: 'Connections' })
        for (const name of ['google-calendar', 'contentsquare']) {
          const row = table.getByRole('row').filter({ hasText: name })
          await expect(row).toContainText('Active')
          await expect(row).toContainText('Renews automatically')
          expect(await rowActionNames(row)).not.toContain('Reconnect')
        }
        const contentsquare = table.getByRole('row').filter({ hasText: 'contentsquare' })
        expect(await rowActionNames(contentsquare)).not.toContain('Connect')
        expect(await rowActionNames(contentsquare)).not.toContain('Disconnect')
      })

      await test.step('ADMIN-DASHBOARD-CONNECTIONS-DATATABLE-014: a refused Connect announces its error and leaves the row as it was', async () => {
        const table = page.getByRole('table', { name: 'Connections' })
        const calendly = table.getByRole('row').filter({ hasText: 'calendly' })
        await clickRowAction(calendly, 'Connect')
        await expect(
          page
            .getByRole('alert')
            .or(page.getByRole('status'))
            .filter({ hasText: 'authorizationUrl' })
            .first()
        ).toBeVisible()
        await expect(page).toHaveURL(/\/_admin\/connections/)
        expect(await rowActionNames(calendly)).toContain('Connect')
      })
    }
  )
})
