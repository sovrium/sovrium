/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * E2E specs for `GET /api/admin/config/schema` and the App schema explorer the
 * console renders over it.
 *
 * ─── WHERE THE EXPLORER LIVES ───
 *
 * The console's Developers group carries **Changelog**, and the explorer is one level down, at
 * `/_admin/changelog?view=current` — the HEAD of the boot ledger, "the configuration as booted",
 * beside "what has booted".
 *
 * `-001`..`-010` and `-015`/`-016` address `GET /api/admin/config/schema` directly; `-011`..`-014`
 * read the page. The criterion the page half carries — an operator can read this instance's
 * declarations, take the whole config away, and find no credential in the DOM — is a property of
 * A1's authorised SURFACE, which is why it sits here and not with the console's own specs.
 *
 * Source story: docs/user-stories/as-business-admin/admin/config/schema.md
 * Schemas:
 *   - Response — src/domain/models/api/admin/config/schema.ts
 *   - Audit emit — src/domain/models/api/admin/audit-log/action-catalog.ts (`config.schema.queried`)
 *
 * ─── AUTHORISATION ──────────────────────────────────────────────────────────
 *
 * ADR-022 **amendment A1** authorises read-only config viewing, under the invariant: *reading the
 * running configuration is observability; mutating it is authoring.* A1 authorises exactly two
 * surfaces (this one and `/api/admin/env`) and bounds them exhaustively — no edit affordance, no
 * write endpoint, no draft, no version ledger, no history, no diff, no preview.
 *
 * CONFIG-SCHEMA-013 asserts that boundary directly. It is not padding: it is
 * the criterion that must fail if a future change starts sliding the viewer
 * toward an editor.
 *
 * ─── WHY THE REDACTION SPECS LOOK THE WAY THEY DO ───────────────────────────
 *
 * A1 makes redaction a CONDITION of the authorisation: "a config-reflection
 * endpoint that leaks a secret is not a defective implementation of an
 * authorised surface, it is an unauthorised surface." So -004..-008 are not
 * quality assertions; any one failing means the surface must not ship.
 *
 * Two facts shape every one of them.
 *
 * 1 — `$env.X` references are resolved at USE time, per call site, and never at boot into the `App`
 * object, so the in-memory `App` holds the token `'$env.STRIPE_KEY'`, not a credential. What the
 * reflection must withhold is a credential written as a LITERAL in the config, and it withholds it
 * by its PATH: connections (-004), automation triggers (-005), automation actions (-006), table
 * webhooks (-007) and free-form headers (-008).
 *
 * 2 — a config that routes every credential through `$env.` holds nothing to redact, so a redaction
 * spec written against one proves nothing. `leakCanaryApp` below hardcodes a distinct sentinel
 * LITERAL at every secret-bearing path, and every absence assertion is paired with a positive
 * control that MUST be present — so a 404, an empty body, or a missing endpoint fails the test.
 *
 * ─── `$env.X` TOKENS SURVIVE, BY DESIGN ───
 *
 * A variable NAME is not a credential, and showing it is what tells the operator which variable
 * feeds the field — precisely the observability A1 authorises. -004 asserts the token is PRESENT.
 *
 * ─── THE SHELL HALF ───
 *
 * The shell-wide half of this invariant lives with the shell
 * (`specs/admin/console/dashboard/shell-spa.spec.ts`), so it does not depend on this page; -014
 * covers the page-scoped half.
 */

import { decodeOrThrow } from '@/domain/kernel/config-parsing/decode'
import { configSchemaResponseSchema, REDACTION_PLACEHOLDER } from '@/domain/models/api/admin/config'
import { test, expect } from '@/specs/fixtures'

test.use({ serverMode: 'inprocess' })

const ADMIN = { email: 'admin@example.com', password: 'AdminPass123!', name: 'Schema Admin' }

/**
 * Sentinel credentials, one per secret-bearing family.
 *
 * Distinct strings on purpose: when a redaction spec fails, the leaked value
 * names the family that leaked it, so the failure is a diagnosis rather than an
 * invitation to go hunting. The `LEAKCANARY-` prefix makes them greppable in a
 * response body and impossible to confuse with any real fixture data.
 */
const CANARY = {
  oauthClientSecret: 'LEAKCANARY-OAUTH-clientsecret-a1',
  apiKeyKey: 'LEAKCANARY-APIKEY-key-b2',
  basicPassword: 'LEAKCANARY-BASIC-password-c3',
  bearerToken: 'LEAKCANARY-BEARER-token-d4',
  triggerSecret: 'LEAKCANARY-TRIGGER-secret-e5',
  triggerAuthKey: 'LEAKCANARY-TRIGGERAUTH-key-f6',
  hmacSecret: 'LEAKCANARY-HMAC-secret-g7',
  tableWebhookSecret: 'LEAKCANARY-TABLEHOOK-secret-h8',
  headerBearer: 'LEAKCANARY-HEADER-bearer-i9',
  /**
   * The RESOLVED value of `$env.GOOGLE_OAUTH_CLIENT_SECRET`, present in the
   * server's OS environment.
   *
   * It must never appear in the reflection — and asserting that is not
   * redundant with the literals above, it proves the premise the whole design
   * rests on: `$env.` references are resolved at USE time, so the `App` object
   * holds the token and never the value. An implementation that resolved
   * references at boot (or "helpfully" resolved them for display) would leak
   * this while passing every other assertion in the file.
   */
  envResolvedValue: 'LEAKCANARY-RESOLVED-osenv-j10',
} as const

/**
 * The OS environment the fixture server boots with.
 *
 * `GOOGLE_OAUTH_CLIENT_SECRET` is declared `required: true` in the config, and
 * boot validation refuses to start without it — so this is load-bearing, not
 * decoration.
 */
const osEnv = { GOOGLE_OAUTH_CLIENT_SECRET: CANARY.envResolvedValue } as const

/**
 * Values that MUST survive redaction. Every absence assertion in this file is
 * paired with one of these, because `not.toContain` on an empty or 404 body
 * passes trivially — the positive control is what makes the negative mean
 * something.
 */
const SURVIVES = {
  /** A variable NAME, not a credential — the operator needs to see which var feeds the field. */
  envToken: '$env.GOOGLE_OAUTH_CLIENT_SECRET',
  /** OAuth client IDs are public by construction. */
  publicClientId: 'public-oauth-client-id',
  /** The username half of a basic-auth pair is not the credential. */
  basicUsername: 'billing-bot',
} as const

/**
 * An app that hardcodes a LITERAL credential at every secret-bearing path, alongside an
 * `$env.`-referencing one.
 *
 * This shape is the entire reason these specs are not vacuous. A config that routes
 * every credential through `$env.` leaves nothing to redact, so the assertions would
 * pass against a completely absent redactor.
 */
const leakCanaryApp = {
  name: 'leak-canary-app',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  env: [
    {
      key: 'GOOGLE_OAUTH_CLIENT_SECRET',
      description: 'Google OAuth client secret',
      required: true,
    },
  ],
  tables: [
    {
      name: 'clients',
      fields: [
        { name: 'email', type: 'email' },
        { name: 'company', type: 'single-line-text' },
      ],
      // A DIFFERENT `WebhookAuth` union from the automation-trigger one — the
      // file comments call out the deliberate identifier split, so a redactor
      // keyed on schema identifier needs both.
      webhooks: [
        {
          name: 'notify-crm',
          url: 'https://crm.example.com/hooks/clients',
          events: ['create'],
          auth: { type: 'hmac', secret: CANARY.tableWebhookSecret },
        },
      ],
    },
    { name: 'invoices', fields: [{ name: 'reference', type: 'single-line-text' }] },
  ],
  pages: [{ name: 'Status', path: '/status', components: [] }],
  connections: [
    {
      name: 'google',
      type: 'oauth2',
      props: {
        clientId: SURVIVES.publicClientId,
        // The `$env.` reference stays visible; the literal below does not.
        clientSecret: SURVIVES.envToken,
      },
    },
    {
      name: 'stripe',
      type: 'apiKey',
      props: { key: CANARY.apiKeyKey, header: 'X-Api-Key' },
    },
    {
      name: 'legacy-billing',
      type: 'basic',
      props: { username: SURVIVES.basicUsername, password: CANARY.basicPassword },
    },
    { name: 'shipping', type: 'bearer', props: { token: CANARY.bearerToken } },
    {
      name: 'custom-idp',
      type: 'oauth2',
      props: {
        clientId: 'another-public-id',
        clientSecret: CANARY.oauthClientSecret,
        authorizationUrl: 'https://idp.example.com/authorize',
        tokenUrl: 'https://idp.example.com/token',
      },
    },
  ],
  automations: [
    {
      name: 'inbound-hook',
      trigger: {
        type: 'webhook',
        method: 'POST',
        secret: CANARY.triggerSecret,
        auth: { type: 'apiKey', key: CANARY.triggerAuthKey, header: 'X-API-Key' },
      },
      actions: [
        {
          name: 'signPayload',
          type: 'crypto',
          operator: 'hmac',
          props: {
            algorithm: 'sha256',
            input: '{{trigger.data.body}}',
            secret: CANARY.hmacSecret,
          },
        },
        {
          name: 'forwardUpstream',
          type: 'http',
          operator: 'post',
          props: {
            url: 'https://upstream.example.com/ingest',
            // The classic home of a literal credential: a free-form record the
            // schema types as `Record<string, TemplateString>`, so no per-key
            // rule can name it.
            headers: { Authorization: `Bearer ${CANARY.headerBearer}` },
          },
        },
      ],
    },
  ],
} as const

test.describe('US-ADMIN-CONFIG-SCHEMA: read the live App configuration this instance booted from', () => {
  test(
    'ADMIN-CONFIG-SCHEMA-001: admin receives 200 whose app object reflects the booted config',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: an instance booted from a config with two tables and a page
      await startServerWithSchema(leakCanaryApp, { adminBootstrap: ADMIN, env: osEnv })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: the admin reads the config reflection
      const response = await page.request.get('/api/admin/config/schema')

      // THEN: 200 with a body that parses against the canonical contract
      expect(response.status()).toBe(200)
      const parsed = decodeOrThrow(configSchemaResponseSchema)(await response.json())

      // AND: the reflection is of THIS instance — not a placeholder, not the
      // default app. Asserting the operator's own declarations is what makes
      // this a reflection rather than a stub that happens to return 200.
      expect(parsed.app['name']).toBe('leak-canary-app')

      const tables = parsed.app['tables'] as ReadonlyArray<{ name: string }>
      expect(tables.map((t) => t.name)).toEqual(['clients', 'invoices'])

      const pages = parsed.app['pages'] as ReadonlyArray<{ path: string }>
      expect(pages.map((p) => p.path)).toContain('/status')

      // AND: the read is timestamped, so an operator comparing two reflections
      // knows which is newer.
      expect(new Date(parsed.generatedAt).toISOString()).toBe(parsed.generatedAt)
    }
  )

  test(
    'ADMIN-CONFIG-SCHEMA-002: unauthenticated caller receives 404 (not 401/403)',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signOut }) => {
      // GIVEN: a running instance and a fully signed-out page context
      await startServerWithSchema(leakCanaryApp, { env: osEnv })
      await signOut()

      // WHEN: an anonymous caller probes the endpoint
      const response = await page.request.get('/api/admin/config/schema')

      // THEN: 404 — 401/403 would confirm the route exists, and this route's
      // existence is itself a signal worth withholding: it advertises that the
      // instance will hand a whole config to whoever gets a session.
      expect(response.status()).toBe(404)
    }
  )

  test(
    'ADMIN-CONFIG-SCHEMA-003: member role receives 404 (not 403)',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, createAuthenticatedMember }) => {
      // GIVEN: an authenticated user holding the default non-admin role
      await startServerWithSchema(leakCanaryApp, { env: osEnv })
      await createAuthenticatedMember({
        email: 'member@example.com',
        password: 'MemberPass123!',
        name: 'App Member',
      })

      // WHEN: the member reads the endpoint
      const response = await page.request.get('/api/admin/config/schema')

      // THEN: 404 — same anti-enumeration rule; a 403 would tell a signed-in
      // member exactly which door to go find credentials for.
      expect(response.status()).toBe(404)
    }
  )

  test(
    'ADMIN-CONFIG-SCHEMA-004: hardcoded connection credentials are redacted while $env tokens and public siblings survive',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: an app hardcoding a literal at each of the four connection
      // secret props, alongside one that uses an `$env.` reference
      await startServerWithSchema(leakCanaryApp, { adminBootstrap: ADMIN, env: osEnv })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: the admin reads the reflection
      const response = await page.request.get('/api/admin/config/schema')
      expect(response.status()).toBe(200)
      const raw = await response.text()

      // THEN — POSITIVE CONTROL FIRST. Without these, every `not.toContain`
      // below would pass against a 404, an empty body, or a redactor that
      // simply deleted `connections` wholesale. These assertions prove the
      // connections really are in the payload before we assert what is not.
      expect(raw).toContain('"stripe"')
      expect(raw).toContain('"legacy-billing"')
      expect(raw).toContain(SURVIVES.publicClientId)
      expect(raw).toContain(SURVIVES.basicUsername)

      // AND: the `$env.X` token survives — a variable NAME is not a credential,
      // and it is what tells the operator which variable feeds this field. A
      // change that strips it would be a regression, not a hardening.
      expect(raw).toContain(SURVIVES.envToken)

      // AND: every hardcoded literal is gone from the serialised body. Asserted
      // on the response TEXT rather than on a parsed path, because the contract
      // is "this string does not cross the boundary" — a redactor that missed
      // one nested copy would still satisfy a path-scoped check.
      expect(raw).not.toContain(CANARY.oauthClientSecret)
      expect(raw).not.toContain(CANARY.apiKeyKey)
      expect(raw).not.toContain(CANARY.basicPassword)
      expect(raw).not.toContain(CANARY.bearerToken)

      // AND: they were replaced rather than dropped — the operator can see that
      // a credential is configured, which is half the diagnostic value.
      const connections = (await response.json()).app.connections as ReadonlyArray<{
        name: string
        props: Record<string, unknown>
      }>
      const stripe = connections.find((c) => c.name === 'stripe')!
      expect(stripe.props['key']).toBe(REDACTION_PLACEHOLDER)
    }
  )

  test(
    'ADMIN-CONFIG-SCHEMA-005: hardcoded automation-trigger credentials are redacted',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: an automation whose incoming-webhook trigger hardcodes both an
      // HMAC secret and an apiKey auth credential
      await startServerWithSchema(leakCanaryApp, { adminBootstrap: ADMIN, env: osEnv })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: the admin reads the reflection
      const response = await page.request.get('/api/admin/config/schema')
      expect(response.status()).toBe(200)
      const raw = await response.text()

      // THEN — POSITIVE CONTROL: the automation and its trigger really are in
      // the payload, so the absence assertions below are about redaction and
      // not about an omitted section.
      expect(raw).toContain('"inbound-hook"')
      expect(raw).toContain('"webhook"')

      // AND: neither trigger credential crosses the boundary.
      //
      // They are redacted by their path.
      expect(raw).not.toContain(CANARY.triggerSecret)
      expect(raw).not.toContain(CANARY.triggerAuthKey)
    }
  )

  test(
    'ADMIN-CONFIG-SCHEMA-006: a hardcoded HMAC signing key inside an automation action is redacted',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: a `crypto`/`hmac` action whose `secret` is a raw signing key.
      // The field is REQUIRED by the schema and carries no `$env` obligation, so a
      // config author has no prompt to route it through a variable.
      await startServerWithSchema(leakCanaryApp, { adminBootstrap: ADMIN, env: osEnv })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: the admin reads the reflection
      const response = await page.request.get('/api/admin/config/schema')
      expect(response.status()).toBe(200)
      const raw = await response.text()

      // THEN — POSITIVE CONTROL: the action is present under its step name, so
      // the absence below is redaction and not an omitted actions array.
      expect(raw).toContain('"signPayload"')
      expect(raw).toContain('"hmac"')

      // AND: the signing key is gone.
      expect(raw).not.toContain(CANARY.hmacSecret)
    }
  )

  test(
    'ADMIN-CONFIG-SCHEMA-007: a hardcoded table-webhook auth secret is redacted',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: a table webhook whose auth is a hardcoded HMAC secret. Note this
      // is a DIFFERENT `WebhookAuth` union from the automation-trigger one —
      // the schema files call out the deliberate identifier split — so a
      // redactor that handled -005 does not automatically handle this.
      await startServerWithSchema(leakCanaryApp, { adminBootstrap: ADMIN, env: osEnv })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: the admin reads the reflection
      const response = await page.request.get('/api/admin/config/schema')
      expect(response.status()).toBe(200)
      const raw = await response.text()

      // THEN — POSITIVE CONTROL: the webhook declaration is present.
      expect(raw).toContain('"notify-crm"')
      expect(raw).toContain('https://crm.example.com/hooks/clients')

      // AND: its secret is not.
      expect(raw).not.toContain(CANARY.tableWebhookSecret)
    }
  )

  test(
    'ADMIN-CONFIG-SCHEMA-008: a credential embedded in a free-form headers record is redacted',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: an HTTP action carrying `Authorization: Bearer <literal>` in its
      // `headers` record. The schema types this as `Record<string, ...>`, so
      // there is no declared property a per-key rule could name — the redactor
      // has to treat the whole record as opaque and secret-bearing.
      await startServerWithSchema(leakCanaryApp, { adminBootstrap: ADMIN, env: osEnv })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: the admin reads the reflection
      const response = await page.request.get('/api/admin/config/schema')
      expect(response.status()).toBe(200)
      const raw = await response.text()

      // THEN — POSITIVE CONTROL: the action and its non-secret URL are present.
      expect(raw).toContain('"forwardUpstream"')
      expect(raw).toContain('https://upstream.example.com/ingest')

      // AND: the bearer credential is not.
      expect(raw).not.toContain(CANARY.headerBearer)
    }
  )

  test(
    'ADMIN-CONFIG-SCHEMA-009: response sets Cache-Control: no-store',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: an admin signed in against the running instance
      await startServerWithSchema(leakCanaryApp, { adminBootstrap: ADMIN, env: osEnv })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: the admin reads the reflection
      const response = await page.request.get('/api/admin/config/schema')
      expect(response.status()).toBe(200)

      // THEN: no intermediary retains it. A config reflection is the least
      // appropriate payload in the product for a shared cache to hold: it is
      // admin-scoped, it changes on every deploy, and a stale hit would answer
      // "what is running?" with what used to run — the exact failure mode the
      // endpoint exists to eliminate.
      expect(response.headers()['cache-control']).toMatch(/no-store/)
    }
  )

  test(
    'ADMIN-CONFIG-SCHEMA-010: each successful call emits a config.schema.queried audit entry',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn, signUp, adminSetRole }) => {
      // GIVEN: a dedicated operator (not the bootstrapped admin) so the
      // actorId filter below is unambiguous
      await startServerWithSchema(leakCanaryApp, { adminBootstrap: ADMIN, env: osEnv })
      const opAuth = await signUp({
        email: 'schema-op@example.com',
        password: 'OperatorPass123!',
        name: 'Schema Operator',
      })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await adminSetRole(opAuth.user.id, 'operator')

      // WHEN: the operator reads the reflection
      await signIn({ email: 'schema-op@example.com', password: 'OperatorPass123!' })
      expect((await page.request.get('/api/admin/config/schema')).status()).toBe(200)

      // THEN: the read is attributable. A full config reflection is the
      // broadest read available against this instance, so "who read the whole
      // config, and when" has to be answerable after the fact.
      const auditResponse = await page.request.get(
        `/api/admin/audit-log?actorId=${encodeURIComponent(opAuth.user.id)}&action=config.schema.queried`
      )
      expect(auditResponse.status()).toBe(200)
      const auditBody = (await auditResponse.json()) as {
        items: Array<{
          action: string
          actor: { id: string | null; type: string; role: string }
          resource: { type: string; id: string }
          severity: string
          result: string
        }>
      }
      const emit = auditBody.items.find((e) => e.action === 'config.schema.queried')
      expect(emit).toBeDefined()
      expect(emit!.actor.id).toBe(opAuth.user.id)
      expect(emit!.actor.type).toBe('user')
      expect(emit!.actor.role).toBe('operator')
      expect(emit!.resource.type).toBe('config')
      expect(emit!.severity).toBe('info')
      expect(emit!.result).toBe('success')
    }
  )

  test(
    'ADMIN-CONFIG-SCHEMA-011: the config explorer renders a navigable tree of the declared config families',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: an admin signed into the console
      await startServerWithSchema(leakCanaryApp, { adminBootstrap: ADMIN, env: osEnv })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: the admin opens the configuration-as-booted view
      await page.goto('/_admin/changelog?view=current')

      // THEN: the page renders inside the shell, and it says which of the two
      // views is open.
      //
      // The `h1` is the SURFACE ("Changelog") on both views — a query parameter
      // cannot add a breadcrumb crumb — so the thing that identifies THIS view
      // is the `h2` beneath it. Asserting the `h1` alone would pass on the boot
      // ledger, which is the other half of the same route.
      await expect(page.getByRole('heading', { name: 'Changelog', level: 1 })).toBeVisible()
      await expect(
        page.getByRole('heading', { name: 'Configuration as booted', level: 2 })
      ).toBeVisible()

      // AND: the tree names the operator's OWN declarations, not a generic
      // family list. A page listing "Tables / Pages / Automations" as static
      // headings would pass a weaker assertion while showing nothing about
      // this instance — the whole point is that it reflects what booted.
      //
      // Read one family at a time, because the explorer is one PANE per family
      // rather than one scroll: `?family=` selects it, and a family the config
      // does not declare has no chip and no pane. Walking three of them is what
      // separates "the pane renders the family it was asked for" from "the pane
      // renders the same list whatever it is asked for" — a single family would
      // pass on both.
      for (const [family, ...expected] of [
        ['tables', 'clients', 'invoices'],
        ['pages', '/status'],
        ['automations', 'inbound-hook'],
      ] as const) {
        await page.goto(`/_admin/changelog?view=current&family=${family}`)
        const tree = page.getByTestId('config-schema-tree')
        await expect(tree, `the ${family} pane`).toBeVisible()
        for (const declaration of expected) {
          await expect(tree, `${declaration} in the ${family} pane`).toContainText(declaration)
        }
      }

      // AND: a table's fields are reachable from its node — the tree goes one
      // level deeper than the family, which is what makes it navigable rather
      // than a summary.
      await page.goto('/_admin/changelog?view=current&family=tables')
      const tables = page.getByTestId('config-schema-tree')
      await expect(tables).toContainText('email')
      await expect(tables).toContainText('company')
    }
  )

  test(
    'ADMIN-CONFIG-SCHEMA-012: the config explorer summarises the configuration in a bounded card and hands the whole of it over as a JSON export',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: an admin signed into the console
      await startServerWithSchema(leakCanaryApp, { adminBootstrap: ADMIN, env: osEnv })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: the admin opens the configuration-as-booted view, which opens on
      // the overview pane — the one that accounts for the whole config
      await page.goto('/_admin/changelog?view=current')

      // THEN: the configuration is summarised, not printed: a bounded card of
      // per-family figures, beside the control that takes the whole of it away.
      // The page weighs the same whatever the size of the configuration.
      const summary = page.getByTestId('config-schema-summary')
      await expect(summary).toBeVisible()
      await expect(summary.getByTestId('config-schema-summary-tables')).toContainText('Tables')
      await expect(summary.getByTestId('config-schema-summary-tables')).toContainText('2')
      await expect(page.getByTestId('config-schema-export')).toHaveText('Export JSON')
      await expect(page.getByTestId('config-schema-overview').locator('pre')).toHaveCount(0)

      // AND: what the export downloads IS the configuration — what an operator
      // pastes into a bug report or diffs against git by hand
      const exported = await page.request.get('/api/admin/config/schema')
      expect(exported.status()).toBe(200)
      expect(await exported.text()).toContain('leak-canary-app')
    }
  )

  test(
    'ADMIN-CONFIG-SCHEMA-013: the config explorer presents configuration as read-only, offering only read affordances',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: an admin signed into the console
      await startServerWithSchema(leakCanaryApp, { adminBootstrap: ADMIN, env: osEnv })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: the admin opens the configuration-as-booted view
      await page.goto('/_admin/changelog?view=current')

      // THEN — WHAT THE PAGE CONTAINS. The page states where configuration is
      // authored, so the read-only posture is explained rather than merely
      // enforced. This matches the console's own login copy ("Configuration
      // lives in code. Here, you observe what runs.").
      const provenance = page.getByTestId('config-schema-provenance')
      await expect(provenance).toBeVisible()
      await expect(provenance).toContainText(/code/i)

      // AND: the config is summarised for reading, and offered whole as a file.
      await expect(page.getByTestId('config-schema-summary')).toBeVisible()
      await expect(page.getByTestId('config-schema-export')).toHaveText('Export JSON')

      // AND — THE A1 BOUNDARY. ADR-022 A1 authorises this surface only while it
      // has "no edit affordance in the UI, no write endpoint, no draft, no
      // version ledger, no history, no diff, and no preview or sandbox".
      //
      // ─── WHAT A6 ADMITS ───
      //
      // A6 admits a ledger of BOOTS, and this view shares a route with it. That is not
      // a relaxation of the clause above: A1's refused "version ledger, history, diff"
      // names ADR-021's *draft* store — candidate configurations staged for publication
      // — and a boot ledger holds none. A6's own test is whether what a row describes
      // has ALREADY HAPPENED, and every side of every diff there is a boot that ran.
      //
      // What A1 forbids is an affordance that would WRITE a configuration, and no
      // reading of past boots supplies one.
      //
      // The three assertions above are the guard that keeps these three from
      // passing vacuously: a page that failed to render has no textbox either,
      // and would already have failed above.
      await expect(page.getByRole('textbox')).toHaveCount(0)
      await expect(page.locator('form')).toHaveCount(0)
      await expect(
        page.getByRole('button', { name: /save|publish|apply|edit|update/i })
      ).toHaveCount(0)
    }
  )

  test(
    'ADMIN-CONFIG-SCHEMA-014: no hardcoded config credential appears in the rendered HTML of the config explorer',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: an admin signed into the console, on an app hardcoding a literal
      // at every secret-bearing path
      await startServerWithSchema(leakCanaryApp, { adminBootstrap: ADMIN, env: osEnv })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: the admin opens the configuration-as-booted view
      await page.goto('/_admin/changelog?view=current')

      // THEN — POSITIVE CONTROL: the page rendered this instance's own
      // configuration summary, so the absence assertions below are about
      // redaction rather than about a blank page.
      await expect(page.getByTestId('config-schema-summary')).toBeVisible()
      await expect(page.getByTestId('config-schema-summary-tables')).toContainText('2')
      const html = await page.content()

      // AND: no credential reaches the DOM. A1 is explicit that masking in the
      // UI is NOT redaction — "the payload is the boundary an operator's
      // browser, proxy, and error tracker all see" — so this asserts the
      // rendered HTML, not what the eye can read. A page that CSS-hid the
      // secret would pass a visual check and fail this one, correctly.
      for (const canary of Object.values(CANARY)) {
        expect(html).not.toContain(canary)
      }

      // AND: the configuration the page binds and the one its export downloads
      // carry no credential either. The page summarises the document without printing
      // it, so the positive control that the configuration really is in hand — its
      // name, a table — reads those two bodies, before their negatives.
      const reflection = (await (
        await page.request.get('/api/admin/config/reflection')
      ).json()) as { appJson: string }
      const exported = await (await page.request.get('/api/admin/config/schema')).text()
      for (const body of [reflection.appJson, exported]) {
        expect(body).toContain('leak-canary-app')
        expect(body).toContain('clients')
        for (const canary of Object.values(CANARY)) {
          expect(body).not.toContain(canary)
        }
      }
    }
  )

  test(
    'ADMIN-CONFIG-SCHEMA-REGRESSION: an admin reads the running config end to end without any credential crossing the boundary',
    { tag: ['@regression', '@domain:admin'] },
    async ({
      page,
      startServerWithSchema,
      signIn,
      signUp,
      adminSetRole,
      createAuthenticatedMember,
    }) => {
      test.setTimeout(60_000)

      // Coverage map — every @spec in this file is exercised below:
      //   -001 canonical shape + reflection of THIS instance → "endpoint reflects" step
      //   -002 unauthenticated 404                            → "anti-enumeration" step
      //   -003 member 404                                     → "anti-enumeration" step
      //   -004 connection literals redacted, $env survives    → "no credential crosses" step
      //   -005 trigger credentials redacted                   → "no credential crosses" step
      //   -006 action HMAC key redacted                       → "no credential crosses" step
      //   -007 table-webhook secret redacted                  → "no credential crosses" step
      //   -008 free-form header credential redacted           → "no credential crosses" step
      //   -009 Cache-Control: no-store                        → "endpoint reflects" step
      //   -010 config.schema.queried audit emit               → "read is attributable" step
      //   -011 navigable tree                                 → "page renders" step
      //   -012 bounded summary + whole-config export          → "page renders" step
      //   -013 read-only, no mutation affordance              → "page is read-only" step
      //   -014 no credential in rendered HTML                 → "page is read-only" step
      let operatorId = ''

      await test.step('GIVEN: an instance booted from a config hardcoding a credential at every secret-bearing path', async () => {
        await startServerWithSchema(leakCanaryApp, { adminBootstrap: ADMIN, env: osEnv })
        const opAuth = await signUp({
          email: 'regression-schema-op@example.com',
          password: 'OperatorPass123!',
          name: 'Regression Schema Operator',
        })
        await signIn({ email: ADMIN.email, password: ADMIN.password })
        await adminSetRole(opAuth.user.id, 'operator')
        operatorId = opAuth.user.id
      })

      await test.step('ADMIN-CONFIG-SCHEMA-002 + ADMIN-CONFIG-SCHEMA-003: the surface is invisible to anonymous callers and to members alike', async () => {
        await page.request.post('/api/auth/sign-out').catch(() => undefined)
        expect((await page.request.get('/api/admin/config/schema')).status()).toBe(404)

        // A signed-in member is the sharper half of the pair: anonymity could be
        // refused by a generic auth gate, but a member holds a valid session and
        // is still told the route does not exist.
        await createAuthenticatedMember({
          email: 'regression-member@example.com',
          password: 'MemberPass123!',
          name: 'Regression Member',
        })
        expect((await page.request.get('/api/admin/config/schema')).status()).toBe(404)
      })

      await test.step('ADMIN-CONFIG-SCHEMA-001 + ADMIN-CONFIG-SCHEMA-009: the endpoint reflects THIS instance, uncacheable', async () => {
        await signIn({ email: 'regression-schema-op@example.com', password: 'OperatorPass123!' })
        const response = await page.request.get('/api/admin/config/schema')
        expect(response.status()).toBe(200)
        expect(response.headers()['cache-control']).toMatch(/no-store/)

        const parsed = decodeOrThrow(configSchemaResponseSchema)(await response.json())
        expect(parsed.app['name']).toBe('leak-canary-app')
        expect(
          (parsed.app['tables'] as ReadonlyArray<{ name: string }>).map((t) => t.name)
        ).toEqual(['clients', 'invoices'])
      })

      await test.step('ADMIN-CONFIG-SCHEMA-004 + ADMIN-CONFIG-SCHEMA-005 + ADMIN-CONFIG-SCHEMA-006 + ADMIN-CONFIG-SCHEMA-007 + ADMIN-CONFIG-SCHEMA-008: no credential crosses the boundary, and $env tokens survive', async () => {
        const raw = await (await page.request.get('/api/admin/config/schema')).text()

        // Positive controls before negatives — otherwise an empty body passes.
        expect(raw).toContain('"stripe"')
        expect(raw).toContain('"inbound-hook"')
        expect(raw).toContain('"notify-crm"')
        expect(raw).toContain(SURVIVES.publicClientId)
        expect(raw).toContain(SURVIVES.envToken)

        for (const canary of Object.values(CANARY)) {
          expect(raw).not.toContain(canary)
        }
      })

      await test.step('ADMIN-CONFIG-SCHEMA-011 + ADMIN-CONFIG-SCHEMA-012: the page renders a navigable tree and a bounded summary with a whole-config export', async () => {
        await signIn({ email: ADMIN.email, password: ADMIN.password })

        // One family per pane — see `-011`. The summary lives on the
        // overview, which is where `?view=current` opens with no `?family=`.
        for (const [family, declaration] of [
          ['tables', 'clients'],
          ['pages', '/status'],
          ['automations', 'inbound-hook'],
        ] as const) {
          await page.goto(`/_admin/changelog?view=current&family=${family}`)
          const tree = page.getByTestId('config-schema-tree')
          await expect(tree, `the ${family} pane`).toBeVisible()
          await expect(tree).toContainText(declaration)
        }

        await page.goto('/_admin/changelog?view=current')
        await expect(page.getByTestId('config-schema-summary-tables')).toContainText('2')
        await expect(page.getByTestId('config-schema-export')).toHaveText('Export JSON')
        await expect(page.getByTestId('config-schema-overview').locator('pre')).toHaveCount(0)
      })

      await test.step('ADMIN-CONFIG-SCHEMA-013 + ADMIN-CONFIG-SCHEMA-014: the page is read-only and leaks nothing into the DOM', async () => {
        await expect(page.getByTestId('config-schema-provenance')).toBeVisible()
        await expect(page.getByRole('textbox')).toHaveCount(0)
        await expect(page.locator('form')).toHaveCount(0)

        const html = await page.content()
        for (const canary of Object.values(CANARY)) {
          expect(html).not.toContain(canary)
        }

        // The page summarises the document without printing it, so the positive control
        // lives on the body it binds, before that body's own negatives.
        const reflection = (await (
          await page.request.get('/api/admin/config/reflection')
        ).json()) as { appJson: string }
        expect(reflection.appJson).toContain('leak-canary-app')
        for (const canary of Object.values(CANARY)) {
          expect(reflection.appJson).not.toContain(canary)
        }
      })

      await test.step('ADMIN-CONFIG-SCHEMA-010: the read is attributable in the audit log', async () => {
        const auditResponse = await page.request.get(
          `/api/admin/audit-log?actorId=${encodeURIComponent(operatorId)}&action=config.schema.queried`
        )
        expect(auditResponse.status()).toBe(200)
        const auditBody = (await auditResponse.json()) as {
          items: Array<{
            action: string
            actor: { id: string | null; role: string }
            resource: { type: string }
            severity: string
            result: string
          }>
        }
        const emit = auditBody.items.find(
          (e) => e.action === 'config.schema.queried' && e.actor.id === operatorId
        )
        expect(emit).toBeDefined()
        expect(emit!.actor.role).toBe('operator')
        expect(emit!.resource.type).toBe('config')
        expect(emit!.severity).toBe('info')
        expect(emit!.result).toBe('success')
      })

      // ── Story: ADMIN-CONFIG-SCHEMA-ENV-SECRET-REGRESSION ──
      {
        const { body } =
          await test.step('ADMIN-CONFIG-SCHEMA-ENV-SECRET-REGRESSION: the schema explorer shows a declared-visible default and still hides both kinds of secret', async () => {
            await startServerWithSchema(envSecretApp, {
              freshDatabase: true,
              adminBootstrap: ADMIN,
            })
            await signIn({ email: ADMIN.email, password: ADMIN.password })
            const body = await (await page.request.get('/api/admin/config/schema')).text()
            return { body }
          })

        await test.step('ADMIN-CONFIG-SCHEMA-015: `secret: false` renders verbatim', async () => {
          expect(body).toContain('PAPPERS_BASE_URL')
          expect(body).toContain('https://api.pappers.fr/v2')
        })

        await test.step('ADMIN-CONFIG-SCHEMA-016: explicit and omitted secrets both redact', async () => {
          expect(body).toContain('STRIPE_KEY')
          expect(body).not.toContain('sk_live_ENVCANARY_4f19')
          expect(body).not.toContain('tok_ENVCANARY_omitted_8c22')
        })

        await test.step('the operator-facing page reflects the same decision', async () => {
          await page.goto('/_admin/changelog?view=current')
          await expect(page.getByTestId('config-schema-summary')).toBeVisible()
          const html = await page.content()
          expect(html).not.toContain('sk_live_ENVCANARY_4f19')

          // The page binds the reflection rather than printing it; the visible
          // default and the hidden secret are read on that body.
          const reflection = (await (
            await page.request.get('/api/admin/config/reflection')
          ).json()) as { appJson: string }
          expect(reflection.appJson).toContain('https://api.pappers.fr/v2')
          expect(reflection.appJson).not.toContain('sk_live_ENVCANARY_4f19')
        })
      }
    }
  )
})

const envSecretApp = {
  name: 'env-secret-app',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  tables: [{ name: 'contacts', fields: [{ name: 'email', type: 'single-line-text' }] }],
  env: [
    // Declared NOT secret — a base URL an operator needs to read to diagnose
    // which upstream this instance is pointed at.
    { key: 'PAPPERS_BASE_URL', default: 'https://api.pappers.fr/v2', secret: false },
    // Declared secret EXPLICITLY.
    { key: 'STRIPE_KEY', default: 'sk_live_ENVCANARY_4f19', secret: true },
    // Secret by OMISSION: an undeclared marker redacts.
    { key: 'LEGACY_TOKEN', default: 'tok_ENVCANARY_omitted_8c22' },
  ],
} as const

/**
 * `env[].secret: false` — a documented opt-out the redactor honours.
 *
 * `EnvVarSchema` carries `secret?: boolean` (`src/domain/models/app/env/index.ts`)
 * and its published annotation gives the opt-out:
 *
 *   "Set `secret: false` to let a harmless default (a port, a region, a base URL)
 *    render verbatim on the config explorer instead of ***."
 *
 * So a harmless default, such as a base URL, reads as written once its author marks it,
 * and `***` keeps meaning "withheld".
 *
 * The polarity is load-bearing: the default is `true`, so a variable that never names
 * the marker is redacted, and making a default visible is an explicit `secret: false`
 * the author types. `-015` locks the opt-out; `-016` locks the default and the
 * explicit-`true` case.
 */
test.describe('US-ADMIN-CONFIG-SCHEMA: the config reflection honours env[].secret', () => {
  test(
    'ADMIN-CONFIG-SCHEMA-015: an env var declared `secret: false` renders its default verbatim',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: an admin on an instance declaring a non-secret base URL
      await startServerWithSchema(envSecretApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: the reflection endpoint is read
      const res = await page.request.get('/api/admin/config/schema')
      expect(res.status()).toBe(200)
      const body = await res.text()

      // THEN — POSITIVE CONTROL: the reflection really carried the env block, so
      // the presence assertion below is about redaction and not about an empty
      // or errored response.
      expect(body).toContain('PAPPERS_BASE_URL')

      // THEN: the harmless default is legible, exactly as the schema's own
      // annotation promises.
      expect(body).toContain('https://api.pappers.fr/v2')
    }
  )

  test(
    'ADMIN-CONFIG-SCHEMA-016: a default is redacted when `secret: true` AND when `secret` is omitted — the safe polarity is preserved',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: the same instance, carrying an explicitly-secret var and one that names
      // no marker
      await startServerWithSchema(envSecretApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: the reflection endpoint is read
      const res = await page.request.get('/api/admin/config/schema')
      const body = await res.text()

      // THEN — POSITIVE CONTROL: both vars ARE in the reflection, so the absence
      // of their values means redaction rather than omission.
      expect(body).toContain('STRIPE_KEY')
      expect(body).toContain('LEGACY_TOKEN')

      // THEN: neither literal appears. The omitted case is the one that matters
      // most: a variable that never names the marker is redacted.
      expect(body).not.toContain('sk_live_ENVCANARY_4f19')
      expect(body).not.toContain('tok_ENVCANARY_omitted_8c22')
    }
  )
})
