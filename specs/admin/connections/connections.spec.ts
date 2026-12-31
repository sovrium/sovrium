/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * E2E specs for the **App Connections** admin read endpoint family
 * (`/_admin/connections`):
 *
 *   - GET /api/admin/connections      — the connection list with per-connection
 *     token/expiry summary + derived status badge.
 *   - GET /api/admin/connections/:id  — detail: connection header + the per-user
 *     token roster (secret-free).
 *
 * Reads the RUNTIME DB rows in `system.connections` (NOT `app.connections`
 * config) joined with the per-connection token summary from
 * `system.connection_tokens`.
 *
 * Source story: docs/user-stories/as-business-admin/admin/connections/connections.md
 * Schemas:
 *   - Response — src/domain/models/api/admin/connections/connections.ts
 *   - Secret-free precedent — src/domain/models/api/connections/connections.ts
 *   - Audit emit — src/domain/models/api/admin/audit-log/action-catalog.ts
 *     (`connection.list.queried` / `connection.detail.queried`)
 *
 * RBAC (ADR-012, reused by every admin read): admin / operator may
 * read; member + unauthenticated → 404 (anti-enumeration — never
 * 401/403).
 *
 * ⛔ SECURITY (S4 — absolute): the response is a HARD ALLOW-LIST. APP-ADMIN-CONN-004
 * + -005 assert the serialized body NEVER contains `credentials`, `accessToken`,
 * `refreshToken`, or any token value.
 *
 * **Seeding**: connection rows are written DIRECTLY via `executeQuery` raw SQL
 * into `system.connections` (and `system.connection_tokens` for the
 * oauth2/expiry cases). `connection_tokens.user_id` is a NOT-NULL FK to the auth
 * user table, so each seeded token references a real user created via `signUp`.
 * `system.connections.credentials` is NOT NULL, so every seeded connection row
 * provides an (empty-object) `credentials` value — the very field the response
 * must NEVER serialize back out.
 */

import { decodeOrThrow } from '@/domain/kernel/config-parsing/decode'
import {
  connectionsListResponseSchema,
  connectionDetailResponseSchema,
} from '@/domain/models/api/admin/connections/connections'
import { test, expect } from '@/specs/fixtures'
import type { ExecuteQueryFn } from '@/specs/fixtures/types'
import type { APIRequestContext } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * A small app declaring email/password auth (so `signUp` works + admin can be
 * bootstrapped). No `agents` block — the connections endpoint has no AI
 * dependency, and declaring agents would pull in the AI_PROVIDER boot
 * requirement. Connection rows are seeded DIRECTLY into the runtime DB (the
 * endpoint reads `system.connections`, not `app.connections` config), so the
 * app does not need an `app.connections` block either.
 */
const CONNECTIONS_APP = {
  name: 'test-app',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
} as const

const ADMIN = {
  email: 'admin@example.com',
  password: 'AdminPass123!',
  name: 'Connections Admin',
} as const

/**
 * The secret tokens we seed at rest. The positive security test asserts NONE of
 * these (nor the `credentials`/`refresh` fields) ever appear in any serialized
 * response body — they exist only to prove the endpoint reads token-bearing rows
 * yet returns only the allow-listed metadata.
 */
const SECRET_ACCESS_TOKEN = 'eyJhbGciOiJub25lIn0.secret-access-payload.must-not-leak'
const SECRET_REFRESH_TOKEN = 'eyJhbGciOiJub25lIn0.secret-refresh-payload.must-not-leak'

/** Forbidden-substring guard — the load-bearing S4 assertion (used in -004/-005/regression). */
const SECRET_PATTERN =
  /credentials|accessToken|access_token|refreshToken|refresh_token|must-not-leak/

/** ISO timestamp `days` days from now (negative = in the past). */
const isoFromNow = (days: number): string =>
  new Date(Date.now() + days * 24 * 60 * 60 * 1000).toISOString()

/**
 * Seed one `system.connections` row. `credentials` is NOT NULL, so we always
 * write an empty-object credential (the field the response must never echo).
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
 * Seed one `system.connection_tokens` row holding secret material at rest.
 * `user_id` is a NOT-NULL FK — the caller passes a real auth user id.
 * `refreshToken: null` seeds a token the provider issued no refresh token for
 * (LinkedIn, Meta): nothing renews it. Absent, the token carries one.
 */
const seedToken = async (
  executeQuery: ExecuteQueryFn,
  row: {
    id: string
    connectionId: string
    userId: string
    expiresAt: string | null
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
      SECRET_ACCESS_TOKEN,
      row.refreshToken === undefined ? SECRET_REFRESH_TOKEN : row.refreshToken,
      row.expiresAt,
      isoFromNow(-30),
    ]
  )
}

test.describe('US-ADMIN-CONNECTIONS-CONNECTIONS: browse the app’s external connections + token/expiry status', () => {
  test(
    'APP-ADMIN-CONN-001: admin receives 200 with the canonical connection-list shape',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn, executeQuery }) => {
      // GIVEN: an app with an admin bootstrapped and two connections seeded into
      // the RUNTIME DB — an apiKey (no tokens) and an oauth2 (one future token,
      // seeded against a real user so the FK holds).
      await startServerWithSchema(CONNECTIONS_APP, { adminBootstrap: ADMIN })
      const owner = await signIn({ email: ADMIN.email, password: ADMIN.password })

      await seedConnection(executeQuery, {
        id: 'conn-apikey',
        name: 'stripe-api',
        provider: 'stripe',
        type: 'apiKey',
        createdAt: '2026-03-01T09:00:00.000Z',
      })
      await seedConnection(executeQuery, {
        id: 'conn-oauth',
        name: 'google-drive',
        provider: 'google',
        type: 'oauth2',
        createdAt: '2026-03-02T09:00:00.000Z',
      })
      await seedToken(executeQuery, {
        id: 'tok-oauth-1',
        connectionId: 'conn-oauth',
        userId: owner.user.id,
        expiresAt: isoFromNow(30),
      })

      // WHEN: the admin lists the connections
      const response = await page.request.get('/api/admin/connections')

      // THEN: 200 with a body that parses cleanly against the canonical
      // `.strict()` list schema (any stray secret field would fail the parse).
      expect(response.status()).toBe(200)
      const parsed = decodeOrThrow(connectionsListResponseSchema)(await response.json())

      // AND: both seeded connections surface with the full allow-listed shape.
      expect(parsed.connections.length).toBeGreaterThanOrEqual(2)
      const oauth = parsed.connections.find((c) => c.id === 'conn-oauth')!
      expect(oauth.name).toBe('google-drive')
      expect(oauth.provider).toBe('google')
      expect(oauth.type).toBe('oauth2')
      expect(oauth.tokenCount).toBe(1)
      // The oauth connection's soonest expiry is a round-trippable ISO 8601 stamp.
      expect(new Date(oauth.expiresAt!).toISOString()).toBe(oauth.expiresAt)
      expect(new Date(oauth.createdAt).toISOString()).toBe(oauth.createdAt)
      // AND: the server-computed `rowAction` display hint — an oauth2 connection
      // with a healthy (active) token offers `disconnect` (the dashboard
      // table gates its connect/reconnect/disconnect buttons on this field).
      expect(oauth.rowAction).toBe('disconnect')

      const apikey = parsed.connections.find((c) => c.id === 'conn-apikey')!
      expect(apikey.type).toBe('apiKey')
      // An apiKey connection has no token rows.
      expect(apikey.tokenCount).toBe(0)
      // AND: a non-oauth2 connection has no connect flow ⇒ `rowAction` is `none`.
      expect(apikey.rowAction).toBe('none')
    }
  )

  test(
    'APP-ADMIN-CONN-002: operator role receives 200 with the same canonical shape',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn, signUp, adminSetRole, executeQuery }) => {
      // GIVEN: an admin bootstraps + promotes a fresh user to `operator`, with one
      // connection seeded so the operator's read returns a non-empty list.
      await startServerWithSchema(CONNECTIONS_APP, { adminBootstrap: ADMIN })
      const opAuth = await signUp({
        email: 'operator@example.com',
        password: 'OperatorPass123!',
        name: 'Connections Operator',
      })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await adminSetRole(opAuth.user.id, 'operator')

      await seedConnection(executeQuery, {
        id: 'conn-op',
        name: 'slack-bot',
        provider: 'slack',
        type: 'bearer',
        createdAt: '2026-03-01T09:00:00.000Z',
      })

      // WHEN: the operator signs in and lists the connections
      await signIn({ email: 'operator@example.com', password: 'OperatorPass123!' })
      const response = await page.request.get('/api/admin/connections')

      // THEN: 200 with the same canonical shape — operators can read.
      expect(response.status()).toBe(200)
      const parsed = decodeOrThrow(connectionsListResponseSchema)(await response.json())
      expect(parsed.connections.some((c) => c.id === 'conn-op')).toBe(true)
      // A bearer connection has no token rows ⇒ status degrades to `active`.
      const op = parsed.connections.find((c) => c.id === 'conn-op')!
      expect(op.tokenCount).toBe(0)
      expect(op.status).toBe('active')
      // A non-oauth2 (bearer) connection carries a static secret ⇒ `rowAction` none.
      expect(op.rowAction).toBe('none')
    }
  )

  test(
    'APP-ADMIN-CONN-003: the derived status reads active for a static secret and for any token the app renews itself, whatever its expiry, and reconnect-needed for a token nothing renews',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn, executeQuery }) => {
      // GIVEN: five connections covering every status-derivation branch.
      await startServerWithSchema(CONNECTIONS_APP, { adminBootstrap: ADMIN })
      const owner = await signIn({ email: ADMIN.email, password: ADMIN.password })

      // (a) apiKey with NO token rows → must degrade to `active` (not expired).
      await seedConnection(executeQuery, {
        id: 'conn-apikey-active',
        name: 'stripe-api',
        provider: 'stripe',
        type: 'apiKey',
        createdAt: '2026-03-01T09:00:00.000Z',
      })
      // (b) oauth2 with a token comfortably in the future → `active`.
      await seedConnection(executeQuery, {
        id: 'conn-future',
        name: 'drive-future',
        provider: 'google',
        type: 'oauth2',
        createdAt: '2026-03-01T09:00:00.000Z',
      })
      await seedToken(executeQuery, {
        id: 'tok-future',
        connectionId: 'conn-future',
        userId: owner.user.id,
        expiresAt: isoFromNow(30),
      })
      // (c) oauth2 whose token expires within the 7-day window but carries a
      // refresh token → `active`: the next call refreshes it, nobody acts.
      await seedConnection(executeQuery, {
        id: 'conn-soon',
        name: 'drive-soon',
        provider: 'google',
        type: 'oauth2',
        createdAt: '2026-03-01T09:00:00.000Z',
      })
      await seedToken(executeQuery, {
        id: 'tok-soon',
        connectionId: 'conn-soon',
        userId: owner.user.id,
        expiresAt: isoFromNow(3),
      })
      // (d) oauth2 whose token is already past its expiry but carries a refresh
      // token → still `active`, for the same reason.
      await seedConnection(executeQuery, {
        id: 'conn-expired',
        name: 'drive-expired',
        provider: 'google',
        type: 'oauth2',
        createdAt: '2026-03-01T09:00:00.000Z',
      })
      await seedToken(executeQuery, {
        id: 'tok-expired',
        connectionId: 'conn-expired',
        userId: owner.user.id,
        expiresAt: isoFromNow(-2),
      })
      // (e) oauth2 whose token expires within 7 days with NO refresh token →
      // `reconnect-needed`: only a new authorization replaces it.
      await seedConnection(executeQuery, {
        id: 'conn-lapsing',
        name: 'linkedin-page',
        provider: 'linkedin',
        type: 'oauth2',
        createdAt: '2026-03-01T09:00:00.000Z',
      })
      await seedToken(executeQuery, {
        id: 'tok-lapsing',
        connectionId: 'conn-lapsing',
        userId: owner.user.id,
        expiresAt: isoFromNow(3),
        refreshToken: null,
      })

      // WHEN: the admin lists the connections
      const response = await page.request.get('/api/admin/connections')
      expect(response.status()).toBe(200)
      const parsed = decodeOrThrow(connectionsListResponseSchema)(await response.json())
      const byId = new Map(parsed.connections.map((c) => [c.id, c]))

      // THEN: every status derivation branch is correct.
      expect(byId.get('conn-apikey-active')!.status).toBe('active') // no tokens ⇒ active
      expect(byId.get('conn-future')!.status).toBe('active')
      expect(byId.get('conn-soon')!.status).toBe('active')
      expect(byId.get('conn-expired')!.status).toBe('active')
      expect(byId.get('conn-lapsing')!.status).toBe('reconnect-needed')
      // AND: a renewing connection offers Disconnect, never Reconnect; the
      // lapsing one offers Reconnect.
      expect(byId.get('conn-soon')!.rowAction).toBe('disconnect')
      expect(byId.get('conn-expired')!.rowAction).toBe('disconnect')
      expect(byId.get('conn-lapsing')!.rowAction).toBe('reconnect')
    }
  )

  test(
    'APP-ADMIN-CONN-004: the list NEVER serializes secret material (S4 allow-list)',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn, executeQuery }) => {
      // GIVEN: an oauth2 connection whose token row holds real secret material at
      // rest (access_token + refresh_token), plus an apiKey connection whose
      // credentials column is populated. If the projection ever widened, these
      // secrets would surface — the assertion is the leak tripwire.
      await startServerWithSchema(CONNECTIONS_APP, { adminBootstrap: ADMIN })
      const owner = await signIn({ email: ADMIN.email, password: ADMIN.password })

      await seedConnection(executeQuery, {
        id: 'conn-secret',
        name: 'google-drive',
        provider: 'google',
        type: 'oauth2',
        createdAt: '2026-03-01T09:00:00.000Z',
      })
      await seedToken(executeQuery, {
        id: 'tok-secret',
        connectionId: 'conn-secret',
        userId: owner.user.id,
        expiresAt: isoFromNow(30),
      })

      // WHEN: the admin lists the connections
      const response = await page.request.get('/api/admin/connections')
      expect(response.status()).toBe(200)

      // THEN (LOAD-BEARING S4 ASSERTION): the RAW serialized body contains NONE of
      // the secret/token field names or any seeded token value. Asserting on the
      // raw text (not the parsed object) catches a leak even if it rode in under
      // an unexpected key the schema parse would otherwise strip.
      const rawBody = await response.text()
      expect(rawBody).not.toMatch(SECRET_PATTERN)

      // AND: the parsed shape confirms the connection is present with metadata
      // only — proving the endpoint DID read the token-bearing row yet returned
      // only the allow-listed summary.
      const parsed = decodeOrThrow(connectionsListResponseSchema)(JSON.parse(rawBody))
      const secret = parsed.connections.find((c) => c.id === 'conn-secret')!
      expect(secret.tokenCount).toBe(1)
      expect(secret.status).toBe('active')
    }
  )

  test(
    'APP-ADMIN-CONN-005: detail returns the connection header + secret-free per-user token roster',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn, signUp, executeQuery }) => {
      // GIVEN: an oauth2 connection authorized by TWO different users — one token
      // in the future (`active`), one lapsed with no refresh token
      // (`reconnect-needed`) — so the detail roster has a deterministic two-row
      // shape AND distinct per-user statuses to assert.
      await startServerWithSchema(CONNECTIONS_APP, { adminBootstrap: ADMIN })
      const alice = await signUp({
        email: 'alice@example.com',
        password: 'AlicePass123!',
        name: 'Alice',
      })
      const bob = await signUp({ email: 'bob@example.com', password: 'BobPass123!', name: 'Bob' })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      await seedConnection(executeQuery, {
        id: 'conn-detail',
        name: 'google-drive',
        provider: 'google',
        type: 'oauth2',
        createdAt: '2026-03-01T09:00:00.000Z',
      })
      await seedToken(executeQuery, {
        id: 'tok-alice',
        connectionId: 'conn-detail',
        userId: alice.user.id,
        expiresAt: isoFromNow(30),
      })
      await seedToken(executeQuery, {
        id: 'tok-bob',
        connectionId: 'conn-detail',
        userId: bob.user.id,
        expiresAt: isoFromNow(-5),
        refreshToken: null,
      })

      // WHEN: the admin reads the connection detail
      const response = await page.request.get('/api/admin/connections/conn-detail')
      expect(response.status()).toBe(200)

      // THEN (S4): the RAW detail body leaks no secret material.
      const rawBody = await response.text()
      expect(rawBody).not.toMatch(SECRET_PATTERN)

      // AND: the body parses against the `.strict()` detail schema — header +
      // secret-free token roster (`userId`, `expiresAt`, `status` only).
      const parsed = decodeOrThrow(connectionDetailResponseSchema)(JSON.parse(rawBody))
      expect(parsed.connection.id).toBe('conn-detail')
      expect(parsed.connection.tokenCount).toBe(2)

      const tokensByUser = new Map(parsed.tokens.map((t) => [t.userId, t]))
      expect(tokensByUser.size).toBe(2)
      expect(tokensByUser.get(alice.user.id)!.status).toBe('active')
      expect(tokensByUser.get(bob.user.id)!.status).toBe('reconnect-needed')
      // Each token row carries ONLY the three allow-listed keys.
      for (const tok of parsed.tokens) {
        expect(Object.keys(tok).sort()).toEqual(['expiresAt', 'status', 'userId'])
      }
    }
  )

  test(
    'APP-ADMIN-CONN-006: an unknown :id returns 404 (anti-enumeration)',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: an app with an admin signed in but NO connection with this id.
      await startServerWithSchema(CONNECTIONS_APP, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: the admin reads a non-existent connection
      const response = await page.request.get('/api/admin/connections/does-not-exist')

      // THEN: 404 — an unknown connection id is not an enumerable resource.
      expect(response.status()).toBe(404)
    }
  )

  test(
    'APP-ADMIN-CONN-007: unauthenticated and member callers receive 404 (not 401/403)',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signOut, createAuthenticatedMember }) => {
      // GIVEN: a running Sovrium app declaring auth. Both reject paths are
      // exercised in one test — anti-enumeration applies identically to
      // unauthenticated callers and to signed-in non-admin tiers.
      await startServerWithSchema(CONNECTIONS_APP)

      // Defensive sign-out: a session may carry over from a previous test in the
      // same Playwright worker.
      await signOut()

      // WHEN: an unauthenticated caller hits the list endpoint
      const anonList = await page.request.get('/api/admin/connections')
      // THEN: 404 — anti-enum (S1, keystone §6.4) forbids 401/403. This also
      // proves the BARE `/api/admin/connections` path got its own gate (the
      // `/*` wildcard does not cover the segment-less path).
      expect(anonList.status()).toBe(404)

      // AND: the detail path is likewise 404 for an anonymous caller.
      const anonDetail = await page.request.get('/api/admin/connections/whatever')
      expect(anonDetail.status()).toBe(404)

      // AND: a signed-in `member` (the default app role) hits the same routes
      await createAuthenticatedMember({
        email: 'member@example.com',
        password: 'MemberPass123!',
        name: 'App Member',
      })
      const memberList = await page.request.get('/api/admin/connections')
      expect(memberList.status()).toBe(404)
      const memberDetail = await page.request.get('/api/admin/connections/whatever')
      expect(memberDetail.status()).toBe(404)
    }
  )

  test(
    'APP-ADMIN-CONN-008: list + detail each emit exactly ONE audit row with resource.type === "connection"',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn, signUp, adminSetRole, executeQuery }) => {
      // GIVEN: an admin bootstraps + promotes a fresh operator (the dedicated
      // operator keeps the actorId filter on the audit-log query unambiguous),
      // plus one connection (with a token) to read.
      await startServerWithSchema(CONNECTIONS_APP, { adminBootstrap: ADMIN })
      const owner = await signUp({
        email: 'token-owner@example.com',
        password: 'OwnerPass123!',
        name: 'Token Owner',
      })
      const opAuth = await signUp({
        email: 'conn-op@example.com',
        password: 'OperatorPass123!',
        name: 'Connections Audit Operator',
      })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await adminSetRole(opAuth.user.id, 'operator')

      await seedConnection(executeQuery, {
        id: 'conn-audit',
        name: 'google-drive',
        provider: 'google',
        type: 'oauth2',
        createdAt: '2026-03-01T09:00:00.000Z',
      })
      await seedToken(executeQuery, {
        id: 'tok-audit',
        connectionId: 'conn-audit',
        userId: owner.user.id,
        expiresAt: isoFromNow(30),
      })

      // WHEN: the operator lists then reads a connection
      await signIn({ email: 'conn-op@example.com', password: 'OperatorPass123!' })
      const listResp = await page.request.get('/api/admin/connections')
      expect(listResp.status()).toBe(200)
      const detailResp = await page.request.get('/api/admin/connections/conn-audit')
      expect(detailResp.status()).toBe(200)

      // AND: the operator queries the audit log filtered by their actorId
      const auditResp = await page.request.get(
        `/api/admin/audit-log?actorId=${encodeURIComponent(opAuth.user.id)}&resourceType=connection`
      )
      expect(auditResp.status()).toBe(200)
      const auditBody = (await auditResp.json()) as {
        items: Array<{
          action: string
          actor: { id: string | null; type: string; role: string }
          resource: { type: string; id: string }
          severity: string
          result: string
        }>
      }

      // THEN: the API itself honoured `?resourceType=connection` — every row it
      // returned is a `connection` row. Asserted on the API's OWN item set
      // BEFORE any JS narrowing below, so an ignored filter fails here rather
      // than being silently absorbed by the `.filter()` calls that follow.
      expect([...new Set(auditBody.items.map((e) => e.resource.type))]).toEqual(['connection'])

      // AND: exactly ONE list-queried row + exactly ONE detail-queried row (one
      // emit per call — log-storm prevention), both keyed on the singular
      // `connection` resource type.
      const listEmits = auditBody.items.filter(
        (e) => e.action === 'connection.list.queried' && e.actor.id === opAuth.user.id
      )
      const detailEmits = auditBody.items.filter(
        (e) => e.action === 'connection.detail.queried' && e.actor.id === opAuth.user.id
      )
      expect(listEmits).toHaveLength(1)
      expect(detailEmits).toHaveLength(1)

      for (const emit of [...listEmits, ...detailEmits]) {
        expect(emit.actor.type).toBe('user')
        expect(emit.actor.role).toBe('operator')
        expect(emit.resource.type).toBe('connection') // NOT 'connection.list'
        expect(emit.severity).toBe('info')
        expect(emit.result).toBe('success')
      }
    }
  )

  test(
    'APP-ADMIN-CONN-REGRESSION: operator browses connections — list with status badges, confirm no secrets leak, open a token roster, and find the audit entries',
    { tag: ['@regression', '@domain:admin'] },
    async ({
      page,
      startServerWithSchema,
      signIn,
      signUp,
      adminSetRole,
      executeQuery,
      signOut,
      createAuthenticatedMember,
      mockServer,
    }) => {
      // Consolidated workflow for the App Connections endpoint family: operator
      // signs in, lists the connection roster (with correct status badges),
      // confirms no secret material leaks, opens a connection's per-user token
      // detail, then verifies the two audit emits.
      //
      // Coverage map — this regression exercises every @spec test in this file:
      //   APP-ADMIN-CONN-001 (200 canonical list shape) — the list-read step
      //   APP-ADMIN-CONN-002 (operator 200 same shape) — operator is the actor running the whole workflow
      //   APP-ADMIN-CONN-003 (status derivation: static secret, renewing tokens, lapsing token) — the status-badge step
      //   APP-ADMIN-CONN-004 (list leaks no secret) — the no-secret list-body step
      //   APP-ADMIN-CONN-005 (detail header + secret-free token roster) — the token-roster step
      //   APP-ADMIN-CONN-006 (unknown :id 404) — asserted by the dedicated @spec
      //   APP-ADMIN-CONN-007 (unauth + member 404 anti-enum) — asserted by the dedicated @spec
      //   APP-ADMIN-CONN-008 (one audit emit per call, resource.type='connection') — the audit-log lookup step
      //   APP-ADMIN-CONN-017 (renewal + attention count) — the step after the audit lookup
      let opUserId = ''

      await test.step('GIVEN: admin bootstraps + operator promoted + five status-spanning connections seeded', async () => {
        await startServerWithSchema(CONNECTIONS_APP, { adminBootstrap: ADMIN })
        const tokenOwner = await signUp({
          email: 'reg-owner@example.com',
          password: 'OwnerPass123!',
          name: 'Regression Token Owner',
        })
        const opAuth = await signUp({
          email: 'regression-conn-op@example.com',
          password: 'OperatorPass123!',
          name: 'Regression Connections Operator',
        })
        await signIn({ email: ADMIN.email, password: ADMIN.password })
        await adminSetRole(opAuth.user.id, 'operator')
        opUserId = opAuth.user.id

        // apiKey (no tokens → active), oauth2 future (active), oauth2 soon and
        // oauth2 past, both carrying a refresh token (active: the app renews
        // them), oauth2 soon with no refresh token (reconnect-needed).
        await seedConnection(executeQuery, {
          id: 'r-apikey',
          name: 'stripe-api',
          provider: 'stripe',
          type: 'apiKey',
          createdAt: '2026-03-01T09:00:00.000Z',
        })
        await seedConnection(executeQuery, {
          id: 'r-future',
          name: 'drive-future',
          provider: 'google',
          type: 'oauth2',
          createdAt: '2026-03-02T09:00:00.000Z',
        })
        await seedToken(executeQuery, {
          id: 'r-tok-future',
          connectionId: 'r-future',
          userId: tokenOwner.user.id,
          expiresAt: isoFromNow(30),
        })
        await seedConnection(executeQuery, {
          id: 'r-soon',
          name: 'drive-soon',
          provider: 'google',
          type: 'oauth2',
          createdAt: '2026-03-03T09:00:00.000Z',
        })
        await seedToken(executeQuery, {
          id: 'r-tok-soon',
          connectionId: 'r-soon',
          userId: tokenOwner.user.id,
          expiresAt: isoFromNow(3),
        })
        await seedConnection(executeQuery, {
          id: 'r-expired',
          name: 'drive-expired',
          provider: 'google',
          type: 'oauth2',
          createdAt: '2026-03-04T09:00:00.000Z',
        })
        await seedToken(executeQuery, {
          id: 'r-tok-expired',
          connectionId: 'r-expired',
          userId: tokenOwner.user.id,
          expiresAt: isoFromNow(-2),
        })
        await seedConnection(executeQuery, {
          id: 'r-lapsing',
          name: 'linkedin-page',
          provider: 'linkedin',
          type: 'oauth2',
          createdAt: '2026-03-05T09:00:00.000Z',
        })
        await seedToken(executeQuery, {
          id: 'r-tok-lapsing',
          connectionId: 'r-lapsing',
          userId: tokenOwner.user.id,
          expiresAt: isoFromNow(3),
          refreshToken: null,
        })
      })

      await test.step('APP-ADMIN-CONN-001: the admin tier lists /api/admin/connections and gets 200 with the canonical list shape', async () => {
        // The admin session from the GIVEN step is still live, so the canonical
        // shape is asserted for the admin tier itself rather than inferred from
        // the operator read below.
        const adminResponse = await page.request.get('/api/admin/connections')
        expect(adminResponse.status()).toBe(200)
        const adminParsed = decodeOrThrow(connectionsListResponseSchema)(await adminResponse.json())
        expect(adminParsed.connections.map((c) => c.id).sort()).toEqual(
          ['r-apikey', 'r-expired', 'r-future', 'r-lapsing', 'r-soon'].sort()
        )
      })

      await test.step('APP-ADMIN-CONN-002 + APP-ADMIN-CONN-003 + APP-ADMIN-CONN-004: the operator tier lists connections with the SAME canonical shape, every status badge derived correctly, and no secret material on the wire', async () => {
        await signIn({ email: 'regression-conn-op@example.com', password: 'OperatorPass123!' })
        const response = await page.request.get('/api/admin/connections')
        expect(response.status()).toBe(200)

        // S4: the raw list body never carries secret/token material.
        const rawBody = await response.text()
        expect(rawBody).not.toMatch(SECRET_PATTERN)

        const parsed = decodeOrThrow(connectionsListResponseSchema)(JSON.parse(rawBody))
        const byId = new Map(parsed.connections.map((c) => [c.id, c]))
        expect(byId.get('r-apikey')!.status).toBe('active') // no tokens ⇒ active
        expect(byId.get('r-future')!.status).toBe('active')
        expect(byId.get('r-soon')!.status).toBe('active')
        expect(byId.get('r-expired')!.status).toBe('active')
        expect(byId.get('r-lapsing')!.status).toBe('reconnect-needed')
      })

      await test.step('APP-ADMIN-CONN-005: opening a connection returns its header plus a secret-free per-user token roster', async () => {
        const detail = await page.request.get('/api/admin/connections/r-future')
        expect(detail.status()).toBe(200)
        const rawDetail = await detail.text()
        expect(rawDetail).not.toMatch(SECRET_PATTERN)
        const parsed = decodeOrThrow(connectionDetailResponseSchema)(JSON.parse(rawDetail))
        expect(parsed.connection.id).toBe('r-future')
        expect(parsed.tokens.length).toBeGreaterThanOrEqual(1)
        for (const tok of parsed.tokens) {
          expect(Object.keys(tok).sort()).toEqual(['expiresAt', 'status', 'userId'])
        }
      })

      await test.step('APP-ADMIN-CONN-008: the list and the detail each emitted exactly ONE audit row, both with resource.type === "connection"', async () => {
        const auditResp = await page.request.get(
          `/api/admin/audit-log?actorId=${encodeURIComponent(opUserId)}&resourceType=connection`
        )
        expect(auditResp.status()).toBe(200)
        const auditBody = (await auditResp.json()) as {
          items: Array<{
            action: string
            actor: { id: string | null; role: string }
            resource: { type: string; id: string }
          }>
        }
        // The API itself honoured `?resourceType=connection` — asserted on its
        // own item set before the `.find()` calls narrow anything in JS.
        expect([...new Set(auditBody.items.map((e) => e.resource.type))]).toEqual(['connection'])

        const listEmit = auditBody.items.find(
          (e) => e.action === 'connection.list.queried' && e.actor.id === opUserId
        )
        const detailEmit = auditBody.items.find(
          (e) => e.action === 'connection.detail.queried' && e.actor.id === opUserId
        )
        expect(listEmit).toBeDefined()
        expect(detailEmit).toBeDefined()
        expect(listEmit!.resource.type).toBe('connection')
        expect(detailEmit!.resource.type).toBe('connection')
        expect(listEmit!.actor.role).toBe('operator')

        // ONE row per call, not one per connection in the roster — the operator
        // made exactly one list call and one detail call above.
        expect(
          auditBody.items.filter(
            (e) => e.action === 'connection.list.queried' && e.actor.id === opUserId
          )
        ).toHaveLength(1)
        expect(
          auditBody.items.filter(
            (e) => e.action === 'connection.detail.queried' && e.actor.id === opUserId
          )
        ).toHaveLength(1)
      })

      // The refusal criteria issue FURTHER calls, so they run after the
      // exactly-one-emit assertion above, which counts the operator's rows.
      await test.step('APP-ADMIN-CONN-017: a token carrying a refresh token renews automatically and is not counted among the connections to reconnect, while one with no refresh token is', async () => {
        const rows = new Map(
          (
            (await (await page.request.get('/api/admin/connections')).json()) as {
              readonly connections: readonly Record<string, unknown>[]
            }
          ).connections.map((row) => [String(row['id']), row] as const)
        )
        for (const id of ['r-soon', 'r-expired']) {
          expect(rows.get(id)?.['renewal'], id).toBe('automatic')
          expect(rows.get(id)?.['rowAction'], id).toBe('disconnect')
        }
        expect(rows.get('r-lapsing')?.['renewal']).toBe('manual')
        expect(rows.get('r-lapsing')?.['rowAction']).toBe('reconnect')
        const attention = (await (await page.request.get('/api/admin/attention')).json()) as {
          readonly tokensExpired: number
          readonly tokensExpiredDetail: string | null
        }
        expect(attention.tokensExpired).toBe(1)
        expect(attention.tokensExpiredDetail).toContain('linkedin-page')
        expect(attention.tokensExpiredDetail).not.toContain('drive-soon')
        expect(attention.tokensExpiredDetail).not.toContain('drive-expired')
      })

      await test.step('APP-ADMIN-CONN-006: an id no connection carries is 404, not an empty 200', async () => {
        const unknown = await page.request.get('/api/admin/connections/r-does-not-exist')
        expect(unknown.status()).toBe(404)
      })

      await test.step('APP-ADMIN-CONN-007: a plain member AND a signed-out caller both get 404 — never 403 or 401', async () => {
        await createAuthenticatedMember({
          email: 'regression-conn-member@example.com',
          password: 'MemberPass123!',
          name: 'Regression Connections Member',
        })
        expect((await page.request.get('/api/admin/connections')).status()).toBe(404)

        await signOut()
        expect((await page.request.get('/api/admin/connections')).status()).toBe(404)
      })

      // ── Story: an unauthorized oauth2 connection is not reported healthy ──
      await test.step('APP-ADMIN-CONN-009: an unconnected oauth2 connection reads not-connected, a static secret reads active', async () => {
        await startServerWithSchema(CONNECTIONS_APP, { adminBootstrap: ADMIN, freshDatabase: true })
        await seedConnection(executeQuery, {
          id: 'r-drive-unconnected',
          name: 'google-drive',
          provider: 'google',
          type: 'oauth2',
          createdAt: '2026-10-01T09:00:00.000Z',
        })
        await signIn({ email: ADMIN.email, password: ADMIN.password })
        const parsed = decodeOrThrow(connectionsListResponseSchema)(
          await (await page.request.get('/api/admin/connections')).json()
        )
        expect(parsed.connections.find((c) => c.id === 'r-drive-unconnected')).toMatchObject({
          status: 'not-connected',
          rowAction: 'connect',
        })
      })

      // ── Story: a connection is named by one label ──
      await test.step('APP-ADMIN-CONN-010: a connection reads "name · provider", or its name alone when the two are the same word', async () => {
        await seedConnection(executeQuery, {
          id: 'r-pennylane-prod',
          name: 'pennylane-prod',
          provider: 'pennylane',
          type: 'apiKey',
          createdAt: '2026-10-01T09:05:00.000Z',
        })
        await seedConnection(executeQuery, {
          id: 'r-expired-mock',
          name: 'expired-mock',
          provider: 'expired-mock',
          type: 'oauth2',
          createdAt: '2026-10-01T09:10:00.000Z',
        })
        const body = (await (await page.request.get('/api/admin/connections')).json()) as {
          readonly connections: ReadonlyArray<{ readonly id: string; readonly label?: unknown }>
        }
        const labels = new Map(body.connections.map((c) => [c.id, c.label]))
        expect(labels.get('r-pennylane-prod')).toBe('pennylane-prod · pennylane')
        expect(labels.get('r-expired-mock')).toBe('expired-mock')
      })

      // ── Story: a connection is named by its declared label ──
      // LAST on purpose: it reboots the app with declared connections, which
      // every step above reads without.
      await test.step('APP-ADMIN-CONN-011: a declared label names the connection on the list and the detail', async () => {
        await startServerWithSchema(
          {
            ...CONNECTIONS_APP,
            connections: [
              {
                name: 'pennylane',
                type: 'bearer',
                label: 'Pennylane',
                props: { token: 'pennylane-company-token' },
              },
            ],
          },
          { adminBootstrap: ADMIN }
        )
        await signIn({ email: ADMIN.email, password: ADMIN.password })
        const listed = (
          (await (await page.request.get('/api/admin/connections')).json()) as {
            readonly connections: ReadonlyArray<Record<string, unknown>>
          }
        ).connections.find((c) => c['name'] === 'pennylane')
        expect(listed?.['label']).toBe('Pennylane')
        const detail = await page.request.get(`/api/admin/connections/${String(listed?.['id'])}`)
        expect(
          ((await detail.json()) as { readonly connection: { readonly label?: unknown } })
            .connection.label
        ).toBe('Pennylane')
      })

      await test.step('APP-ADMIN-CONN-012: every connection lists the automations that call it as usedBy, and the last call’s instant and failure as lastUsedAt and lastError, a later success clearing the error', async () => {
        const root = mockServer.getApiUrl('').replace(/\/$/, '')
        await mockServer.seedResponse('invoices', { error: 'maintenance' }, 500, { once: true })
        await mockServer.seedResponse('invoices', { items: [{ id: 'inv_2026_118' }] })
        await startServerWithSchema(pennylaneApp(root), {
          adminBootstrap: ADMIN,
          freshDatabase: true,
        })
        await signIn({ email: ADMIN.email, password: ADMIN.password })
        const fresh = await pennylaneRow(page.request)
        expect(fresh['usedBy']).toEqual([
          { kind: 'automation', name: 'export-ledger', label: 'Export ledger' },
          { kind: 'automation', name: 'sync-invoices', label: 'Sync invoices' },
        ])
        expect(fresh['lastUsedAt']).toBeNull()
        const failed = await syncInvoicesOnce(page.request)
        expect(failed.status).toBe('failed')
        const afterFailure = await pennylaneRow(page.request)
        expect(afterFailure['lastError']).toBe(failed.error)
        expect((await syncInvoicesOnce(page.request)).status).toBe('completed')
        const afterSuccess = await pennylaneRow(page.request)
        expect(afterSuccess['lastError']).toBeNull()
        expect(JSON.stringify(afterSuccess)).not.toContain('pennylane-company-token')
      })

      // One boot of the sales desk serves the four steps below.
      await test.step('APP-ADMIN-CONN-013: a run skipped because a connection is not configured names the connection by its declared label, and by its name when it declares none', async () => {
        await bootSalesDesk({ startServerWithSchema, signIn, mockServer }, { freshDatabase: true })
        const announced = await runOnce(page.request, 'announce-deal')
        expect(JSON.stringify(announced.detail)).toContain(
          'Connection \\"Slack\\" is not configured: SLACK_BOT_TOKEN is not set'
        )
        const pinged = await runOnce(page.request, 'ping-team')
        expect(JSON.stringify(pinged.detail)).toContain(
          'Connection \\"team-chat\\" is not configured: TEAM_CHAT_TOKEN is not set'
        )
      })

      await test.step('APP-ADMIN-CONN-014: a static-secret connection whose credential variable is unset reads not-configured, while one whose variable resolves reads active', async () => {
        expect((await connectionRow(page.request, 'slack'))['status']).toBe('not-configured')
        expect((await connectionRow(page.request, 'hubspot'))['status']).toBe('active')
      })

      await test.step('APP-ADMIN-CONN-015: an http step that authenticates through a connection lists its automation in that connection’s usedBy', async () => {
        expect((await connectionRow(page.request, 'hubspot'))['usedBy']).toEqual([
          { kind: 'automation', name: 'copy-contact', label: 'Copy contact' },
        ])
      })

      await test.step('APP-ADMIN-CONN-016: from a run that failed on a connection, Open connections opens the Connections page focused on that connection', async () => {
        await mockServer.seedResponse('crm/contacts', { error: 'token revoked' }, 401)
        const copied = await runOnce(page.request, 'copy-contact')
        expect(copied.detail['status']).toBe('failed')
        await page.goto(`/_admin/runs/${copied.id}`)
        await page.getByRole('link', { name: 'Open connections' }).click()
        await expect(page.getByRole('row').filter({ hasText: 'HubSpot' })).toBeVisible()
        await expect(page.getByRole('row').filter({ hasText: 'Slack' })).toHaveCount(0)
      })
    }
  )
})

test.describe('US-ADMIN-CONNECTIONS-CONNECTIONS: a connection is named by one label', () => {
  test(
    'APP-ADMIN-CONN-010: every connection carries a label joining its name and provider with " · ", or its name alone when the two are the same word, on the list and the detail, in every language',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn, executeQuery }) => {
      // GIVEN: an admin and three connections — one whose name says which
      // account it is, one whose name is its provider in another case, and one
      // whose name and provider are the same string
      await startServerWithSchema(CONNECTIONS_APP, { adminBootstrap: ADMIN })
      await seedConnection(executeQuery, {
        id: 'conn-pennylane-prod',
        name: 'pennylane-prod',
        provider: 'pennylane',
        type: 'apiKey',
        createdAt: '2026-10-01T09:00:00.000Z',
      })
      await seedConnection(executeQuery, {
        id: 'conn-stripe-cased',
        name: 'Stripe',
        provider: 'stripe',
        type: 'apiKey',
        createdAt: '2026-10-01T09:05:00.000Z',
      })
      await seedConnection(executeQuery, {
        id: 'conn-expired-mock',
        name: 'expired-mock',
        provider: 'expired-mock',
        type: 'oauth2',
        createdAt: '2026-10-01T09:10:00.000Z',
      })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: the operator lists the connections (read raw, so a missing key
      // reads as undefined rather than as a schema failure)
      const response = await page.request.get('/api/admin/connections')
      expect(response.status()).toBe(200)
      const labelsOf = (body: unknown): ReadonlyMap<string, unknown> =>
        new Map(
          (
            body as { readonly connections: ReadonlyArray<{ id: string; label?: unknown }> }
          ).connections.map((c) => [c.id, c.label])
        )
      const labels = labelsOf(await response.json())

      // THEN: a name that differs from its provider reads "name · provider"
      expect(labels.get('conn-pennylane-prod')).toBe('pennylane-prod · pennylane')

      // AND: a name equal to its provider, whatever the case, reads once — never
      // "expired-mock · expired-mock" — and keeps the name's own spelling
      expect(labels.get('conn-stripe-cased')).toBe('Stripe')
      expect(labels.get('conn-expired-mock')).toBe('expired-mock')

      // AND: name and provider stay on the row beside the label
      const raw = (await (await page.request.get('/api/admin/connections')).json()) as {
        readonly connections: ReadonlyArray<Record<string, unknown>>
      }
      expect(raw.connections.find((c) => c['id'] === 'conn-pennylane-prod')).toMatchObject({
        name: 'pennylane-prod',
        provider: 'pennylane',
      })

      // AND: the detail header carries the same label as the list row
      const detail = await page.request.get('/api/admin/connections/conn-pennylane-prod')
      expect(detail.status()).toBe(200)
      expect(
        ((await detail.json()) as { readonly connection: { readonly label?: unknown } }).connection
          .label
      ).toBe('pennylane-prod · pennylane')

      // WHEN: the operator's language is French
      const origin = new URL(detail.url()).origin
      await page.context().addCookies([{ name: 'sovrium_language', value: 'fr', url: origin }])

      // THEN: the label is unchanged — it is made of the configuration's own
      // words, which no language translates
      const labelsFr = labelsOf(await (await page.request.get('/api/admin/connections')).json())
      expect(labelsFr.get('conn-pennylane-prod')).toBe('pennylane-prod · pennylane')
      expect(labelsFr.get('conn-expired-mock')).toBe('expired-mock')
    }
  )
})

test.describe('US-ADMIN-CONNECTIONS-CONNECTIONS: a connection is named by its declared label', () => {
  test(
    'APP-ADMIN-CONN-011: a connection whose configuration declares a label is named by that label on the list and the detail, and one that declares none keeps "name · provider"',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: an app declaring three connections — two with the human label
      // their author gave them, one with none. Unlike the seeded rows elsewhere
      // in this file, a DECLARED connection gets its `system.connections` row
      // when the app boots, so each is listed without seeding.
      await startServerWithSchema(
        {
          ...CONNECTIONS_APP,
          connections: [
            {
              name: 'pennylane',
              type: 'bearer',
              label: 'Pennylane',
              props: { token: 'pennylane-company-token' },
            },
            {
              name: 'google-calendar',
              type: 'bearer',
              label: 'Google',
              props: { token: 'calendar-service-token' },
            },
            { name: 'stripe-api', type: 'bearer', props: { token: 'stripe-restricted-key' } },
          ],
        },
        { adminBootstrap: ADMIN }
      )
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: the operator lists the connections (read raw, so a missing key
      // reads as undefined rather than as a schema failure)
      const response = await page.request.get('/api/admin/connections')
      expect(response.status()).toBe(200)
      const rows = new Map(
        (
          (await response.json()) as {
            readonly connections: ReadonlyArray<Record<string, unknown>>
          }
        ).connections.map((c) => [c['name'], c])
      )
      const labelOf = (name: string): unknown => rows.get(name)?.['label']

      // THEN: a connection whose author named it reads that name — the word
      // they chose for the reader, not the identifier the config keys it by
      expect(labelOf('pennylane')).toBe('Pennylane')
      expect(labelOf('google-calendar')).toBe('Google')

      // AND: a connection declaring no label keeps the joined reading — the
      // control that the declared label is read per connection, not a new
      // rule applied to every row
      const stripe = rows.get('stripe-api')
      const stripeProvider = String(stripe?.['provider'])
      expect(labelOf('stripe-api')).toBe(
        stripeProvider.toLowerCase() === 'stripe-api'
          ? 'stripe-api'
          : `stripe-api · ${stripeProvider}`
      )

      // AND: name and provider stay on the row beside the declared label
      expect(rows.get('google-calendar')).toMatchObject({ name: 'google-calendar' })
      expect(rows.get('google-calendar')?.['provider']).toEqual(expect.any(String))

      // AND: the detail header names the connection as the list row does
      const detail = await page.request.get(
        `/api/admin/connections/${String(rows.get('google-calendar')?.['id'])}`
      )
      expect(detail.status()).toBe(200)
      expect(
        ((await detail.json()) as { readonly connection: { readonly label?: unknown } }).connection
          .label
      ).toBe('Google')
    }
  )
})

test.describe('US-ADMIN-CONNECTIONS-CONNECTIONS: an unauthorized oauth2 connection is not reported healthy', () => {
  test(
    'APP-ADMIN-CONN-009: an oauth2 connection nobody has authorized reads not-connected with rowAction connect, while a static-secret connection holding no token still reads active',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn, executeQuery }) => {
      // GIVEN: an admin, a Google Drive oauth2 connection nobody has connected
      // yet, and a Stripe API-key connection — neither holds a token row
      await startServerWithSchema(CONNECTIONS_APP, { adminBootstrap: ADMIN })
      await seedConnection(executeQuery, {
        id: 'conn-drive-unconnected',
        name: 'google-drive',
        provider: 'google',
        type: 'oauth2',
        createdAt: '2026-10-01T09:00:00.000Z',
      })
      await seedConnection(executeQuery, {
        id: 'conn-stripe-static',
        name: 'stripe-api',
        provider: 'stripe',
        type: 'apiKey',
        createdAt: '2026-10-01T09:05:00.000Z',
      })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: the operator lists the connections
      const response = await page.request.get('/api/admin/connections')
      expect(response.status()).toBe(200)
      const parsed = decodeOrThrow(connectionsListResponseSchema)(await response.json())
      const byId = new Map(parsed.connections.map((c) => [c.id, c]))

      // THEN: the unconnected oauth2 connection says so — a healthy "active"
      // badge over a connection that cannot call its provider would mislead
      expect(byId.get('conn-drive-unconnected')).toMatchObject({
        tokenCount: 0,
        status: 'not-connected',
        rowAction: 'connect',
      })

      // AND: a static secret needs no authorization, so it is still active
      expect(byId.get('conn-stripe-static')).toMatchObject({
        tokenCount: 0,
        status: 'active',
        rowAction: 'none',
      })

      // AND: the detail header agrees with the list
      const detail = decodeOrThrow(connectionDetailResponseSchema)(
        await (await page.request.get('/api/admin/connections/conn-drive-unconnected')).json()
      )
      expect(detail.connection.status).toBe('not-connected')
    }
  )
})

// ============================================================================
// Where a connection is used, and when it last worked
// (APP-ADMIN-CONN-012)
//
// Which automations depend on a connection, and whether it has worked since a failed
// run, are facts Sovrium holds — the configuration names each step's connection, and
// every step's start, status and error are recorded — so the list publishes them.
// ============================================================================

/** Pennylane, called by two automations; a third automation calls nothing. */
const pennylaneApp = (root: string) =>
  ({
    ...CONNECTIONS_APP,
    connections: [
      {
        name: 'pennylane',
        type: 'bearer',
        label: 'Pennylane',
        props: { token: 'pennylane-company-token' },
        baseUrl: root,
        operations: [{ name: 'list-invoices', method: 'GET', path: '/invoices' }],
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
      {
        name: 'welcome-email',
        trigger: { type: 'manual' },
        actions: [
          {
            name: 'compose',
            type: 'code',
            operator: 'runTypescript',
            props: { code: 'async function execute() { return { subject: "Welcome" } }' },
          },
        ],
      },
    ],
  }) as const

/** The Pennylane row of the connection list, read raw. */
async function pennylaneRow(request: APIRequestContext): Promise<Record<string, unknown>> {
  const response = await request.get('/api/admin/connections')
  expect(response.status()).toBe(200)
  const { connections } = (await response.json()) as {
    readonly connections: ReadonlyArray<Record<string, unknown>>
  }
  const row = connections.find((connection) => connection['name'] === 'pennylane')
  expect(row, 'the declared connection is listed').toBeDefined()
  return row!
}

/** Run `sync-invoices` by hand and return the admin detail of its one step. */
async function syncInvoicesOnce(request: APIRequestContext): Promise<{
  readonly status: string
  readonly error: string | null
  readonly startedAt?: string
}> {
  const trigger = await request.post('/api/automations/sync-invoices/trigger', { data: {} })
  expect(trigger.ok(), `the run was refused: ${trigger.status()}`).toBe(true)
  const { id } = (await trigger.json()) as { readonly id: string }
  const detail = await request.get(`/api/admin/automations/runs/${id}`)
  expect(detail.status()).toBe(200)
  const { steps } = (await detail.json()) as {
    readonly steps: ReadonlyArray<{
      readonly status: string
      readonly error: string | null
      readonly startedAt?: string
    }>
  }
  return steps[0]!
}

test.describe('US-ADMIN-CONNECTIONS-CONNECTIONS: a connection says where it is used and when it last worked', () => {
  test(
    'APP-ADMIN-CONN-012: every connection lists the automations that call it as usedBy, and the last call’s instant and failure as lastUsedAt and lastError, a later success clearing the error',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn, mockServer }) => {
      // GIVEN: Pennylane, called by the invoice sync and the ledger export, and
      // a welcome email that calls no connection; the first call Pennylane
      // answers is a 500
      const root = mockServer.getApiUrl('').replace(/\/$/, '')
      await mockServer.seedResponse('invoices', { error: 'maintenance' }, 500, { once: true })
      await mockServer.seedResponse('invoices', { items: [{ id: 'inv_2026_118' }] })
      await startServerWithSchema(pennylaneApp(root), { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: the operator lists the connections before anything ran
      const fresh = await pennylaneRow(page.request)

      // THEN: the connection names the two automations that call it — by name
      // and by the label a person reads — and not the one that does not
      expect(fresh['usedBy']).toEqual([
        { kind: 'automation', name: 'export-ledger', label: 'Export ledger' },
        { kind: 'automation', name: 'sync-invoices', label: 'Sync invoices' },
      ])

      // AND: it has never been called, so it has no last use and no error
      expect(fresh['lastUsedAt']).toBeNull()
      expect(fresh['lastError']).toBeNull()

      // WHEN: the invoice sync runs and Pennylane answers 500
      const failed = await syncInvoicesOnce(page.request)
      expect(failed.status).toBe('failed')
      const afterFailure = await pennylaneRow(page.request)

      // THEN: the connection was used, and its error is the failed step's own
      expect(typeof afterFailure['lastUsedAt']).toBe('string')
      expect(afterFailure['lastError']).toBe(failed.error)
      expect(afterFailure['lastError']).toEqual(expect.stringContaining('500'))

      // WHEN: the sync runs again and Pennylane answers
      const succeeded = await syncInvoicesOnce(page.request)
      expect(succeeded.status).toBe('completed')
      const afterSuccess = await pennylaneRow(page.request)

      // THEN: the last use moved forward and the error is cleared: the
      // connection works again
      expect(Date.parse(afterSuccess['lastUsedAt'] as string)).toBeGreaterThanOrEqual(
        Date.parse(afterFailure['lastUsedAt'] as string)
      )
      expect(afterSuccess['lastError']).toBeNull()

      // AND: the detail header carries the same three facts as the row
      const detail = await page.request.get(`/api/admin/connections/${String(fresh['id'])}`)
      expect(detail.status()).toBe(200)
      const { connection } = (await detail.json()) as {
        readonly connection: Record<string, unknown>
      }
      expect(connection['usedBy']).toEqual(fresh['usedBy'])
      expect(connection['lastUsedAt']).toBe(afterSuccess['lastUsedAt'])
      expect(connection['lastError']).toBeNull()

      // AND: no fact about a call carries what was sent: the token stays off the wire
      expect(JSON.stringify(afterSuccess)).not.toContain('pennylane-company-token')
    }
  )
})

// ============================================================================
// A connection waiting on its credential, named by its label everywhere
// (APP-ADMIN-CONN-013 … -016)
//
// A static-secret connection whose `$env.` variable is unset skips each run that needs
// it with a reason. That reason names the connection by its label, as the Connections
// page does; the list reads it as waiting on its configuration; an `http` step
// authenticating through a connection counts in its "Used by"; and a failed run's "Open
// connections" opens the list on that connection.

/** The operation a chat or CRM connection exposes, posted to the mock server. */
const postOperation = (name: string, path: string) =>
  ({
    name,
    method: 'POST',
    path,
    params: {
      channel: { in: 'body', type: 'string', required: true },
      text: { in: 'body', type: 'string' },
    },
  }) as const

/**
 * A sales desk declaring three bearer connections: Slack (labelled, its token
 * variable unset), team-chat (no label, its token variable unset) and HubSpot
 * (labelled, its token set through a default). One automation calls each;
 * HubSpot is reached by an `http` step authenticating through the connection.
 */
const salesDeskApp = (root: string) =>
  ({
    ...CONNECTIONS_APP,
    env: [
      { key: 'SLACK_BOT_TOKEN', description: 'Slack bot token. Optional.', required: false },
      { key: 'TEAM_CHAT_TOKEN', description: 'Team chat token. Optional.', required: false },
      { key: 'HUBSPOT_ACCESS_TOKEN', default: 'pat-revoked-0042' },
    ],
    connections: [
      {
        name: 'slack',
        label: 'Slack',
        type: 'bearer',
        props: { token: '$env.SLACK_BOT_TOKEN' },
        baseUrl: root,
        operations: [postOperation('post-message', '/chat.postMessage')],
      },
      {
        name: 'team-chat',
        type: 'bearer',
        props: { token: '$env.TEAM_CHAT_TOKEN' },
        baseUrl: root,
        operations: [postOperation('post-message', '/team/messages')],
      },
      {
        name: 'hubspot',
        label: 'HubSpot',
        type: 'bearer',
        props: { token: '$env.HUBSPOT_ACCESS_TOKEN' },
        baseUrl: root,
        operations: [postOperation('create-contact', '/crm/contacts')],
      },
    ],
    automations: [
      {
        name: 'announce-deal',
        label: 'Announce deal',
        trigger: { type: 'manual' },
        actions: [
          {
            name: 'announce',
            type: 'connection',
            operator: 'call',
            props: {
              connection: 'slack',
              operation: 'post-message',
              params: { channel: 'sales', text: 'New deal: Harbour Logistics renewal' },
            },
          },
        ],
      },
      {
        name: 'ping-team',
        label: 'Ping team',
        trigger: { type: 'manual' },
        actions: [
          {
            name: 'ping',
            type: 'connection',
            operator: 'call',
            props: {
              connection: 'team-chat',
              operation: 'post-message',
              params: { channel: 'ops', text: 'Weekly review at 10:00' },
            },
          },
        ],
      },
      {
        name: 'copy-contact',
        label: 'Copy contact',
        trigger: { type: 'manual' },
        actions: [
          {
            name: 'copy',
            type: 'http',
            operator: 'post',
            props: {
              url: `${root}/crm/contacts`,
              connection: 'hubspot',
              body: { email: 'ines.moreau@harbour-logistics.example' },
            },
          },
        ],
      },
    ],
  }) as const

/** Run `automation` by hand and return its admin run detail, read raw. */
async function runOnce(
  request: APIRequestContext,
  automation: string
): Promise<{ readonly id: string; readonly detail: Record<string, unknown> }> {
  const trigger = await request.post(`/api/automations/${automation}/trigger`, { data: {} })
  expect(trigger.ok(), `the run was refused: ${trigger.status()}`).toBe(true)
  const { id } = (await trigger.json()) as { readonly id: string }
  const detail = await request.get(`/api/admin/automations/runs/${id}`)
  expect(detail.status()).toBe(200)
  return { id, detail: (await detail.json()) as Record<string, unknown> }
}

/** One row of the connection list, by its name, read raw. */
async function connectionRow(
  request: APIRequestContext,
  name: string
): Promise<Record<string, unknown>> {
  const response = await request.get('/api/admin/connections')
  expect(response.status()).toBe(200)
  const { connections } = (await response.json()) as {
    readonly connections: ReadonlyArray<Record<string, unknown>>
  }
  const row = connections.find((connection) => connection['name'] === name)
  expect(row, `${name} is listed`).toBeDefined()
  return row!
}

/** Boot the sales desk and sign the admin in. */
async function bootSalesDesk(
  fixtures: {
    readonly startServerWithSchema: (app: never, options: object) => Promise<unknown>
    readonly signIn: (credentials: { email: string; password: string }) => Promise<unknown>
    readonly mockServer: { getApiUrl: (path: string) => string }
  },
  options: object = {}
): Promise<void> {
  const root = fixtures.mockServer.getApiUrl('').replace(/\/$/, '')
  await fixtures.startServerWithSchema(salesDeskApp(root) as never, {
    adminBootstrap: ADMIN,
    ...options,
  })
  await fixtures.signIn({ email: ADMIN.email, password: ADMIN.password })
}

test.describe('US-ADMIN-CONNECTIONS-CONNECTIONS: a connection waiting on its credential', () => {
  test(
    'APP-ADMIN-CONN-013: a run skipped because a connection is not configured names the connection by its declared label, and by its name when it declares none, in the run read and on the run page',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn, mockServer }) => {
      // GIVEN: Slack (labelled) and team-chat (unlabelled), neither token set
      await bootSalesDesk({ startServerWithSchema, signIn, mockServer })

      // WHEN: the deal announcement runs
      const announced = await runOnce(page.request, 'announce-deal')

      // THEN: its reason names Slack by the label the configuration declares
      const reason = JSON.stringify(announced.detail)
      expect(reason).toContain(
        'Connection \\"Slack\\" is not configured: SLACK_BOT_TOKEN is not set'
      )
      expect(reason).not.toContain("connection 'slack'")

      // AND: the run page prints the same sentence
      await page.goto(`/_admin/runs/${announced.id}`)
      await expect(
        page.getByText('Connection "Slack" is not configured: SLACK_BOT_TOKEN is not set').first()
      ).toBeVisible()
      await expect(page.locator('body')).not.toContainText("connection 'slack'")

      // WHEN: the team ping runs, on a connection that declares no label
      const pinged = await runOnce(page.request, 'ping-team')

      // THEN: the reason names it by its name, in the same sentence
      expect(JSON.stringify(pinged.detail)).toContain(
        'Connection \\"team-chat\\" is not configured: TEAM_CHAT_TOKEN is not set'
      )
    }
  )

  test(
    'APP-ADMIN-CONN-014: a static-secret connection whose credential variable is unset reads not-configured on the list, the detail and the Connections page, while one whose variable resolves reads active',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn, mockServer }) => {
      // GIVEN: Slack, its token variable unset, and HubSpot, its token set
      await bootSalesDesk({ startServerWithSchema, signIn, mockServer })

      // WHEN: the operator lists the connections
      const slack = await connectionRow(page.request, 'slack')
      const hubspot = await connectionRow(page.request, 'hubspot')

      // THEN: Slack waits on its configuration, HubSpot is usable
      expect(slack['status']).toBe('not-configured')
      expect(hubspot['status']).toBe('active')

      // AND: the detail header agrees with the row
      const detail = await page.request.get(`/api/admin/connections/${String(slack['id'])}`)
      expect(detail.status()).toBe(200)
      const { connection } = (await detail.json()) as {
        readonly connection: Record<string, unknown>
      }
      expect(connection['status']).toBe('not-configured')

      // AND: the Connections page does not call Slack active
      await page.goto('/_admin/connections')
      const slackRow = page.getByRole('row').filter({ hasText: 'Slack' })
      await expect(slackRow).toContainText('Not configured')
      await expect(slackRow).not.toContainText('Active')
      await expect(page.getByRole('row').filter({ hasText: 'HubSpot' })).toContainText('Active')
    }
  )

  test(
    'APP-ADMIN-CONN-015: an http step that authenticates through a connection lists its automation in that connection’s usedBy, as a connection step does',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn, mockServer }) => {
      // GIVEN: HubSpot, reached only by the contact copy's `http` step
      await bootSalesDesk({ startServerWithSchema, signIn, mockServer })

      // WHEN: the operator lists the connections
      const hubspot = await connectionRow(page.request, 'hubspot')
      const slack = await connectionRow(page.request, 'slack')

      // THEN: HubSpot names the automation whose http step uses it
      expect(hubspot['usedBy']).toEqual([
        { kind: 'automation', name: 'copy-contact', label: 'Copy contact' },
      ])

      // AND: a connection step keeps listing its own automation — the control
      expect(slack['usedBy']).toEqual([
        { kind: 'automation', name: 'announce-deal', label: 'Announce deal' },
      ])
    }
  )

  test(
    'APP-ADMIN-CONN-016: from a run that failed on a connection, Open connections opens the Connections page focused on that connection',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn, mockServer }) => {
      // GIVEN: HubSpot refuses its token, and the contact copy runs and fails
      await mockServer.seedResponse('crm/contacts', { error: 'token revoked' }, 401)
      await bootSalesDesk({ startServerWithSchema, signIn, mockServer })
      const copied = await runOnce(page.request, 'copy-contact')
      expect(copied.detail['status']).toBe('failed')

      // WHEN: the operator opens the run and follows Open connections
      await page.goto(`/_admin/runs/${copied.id}`)
      await page.getByRole('link', { name: 'Open connections' }).click()

      // THEN: the Connections page shows HubSpot, and only HubSpot
      await expect(page).toHaveURL(/\/_admin\/connections/)
      await expect(page.getByRole('row').filter({ hasText: 'HubSpot' })).toBeVisible()
      await expect(page.getByRole('row').filter({ hasText: 'Slack' })).toHaveCount(0)
      await expect(page.getByRole('row').filter({ hasText: 'team-chat' })).toHaveCount(0)
    }
  )

  test(
    'APP-ADMIN-CONN-017: an oauth2 connection whose token carries a refresh token reads active with automatic renewal and is not counted among the connections to reconnect, while a token with no refresh token still reads reconnect-needed',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn, executeQuery }) => {
      // GIVEN: Calendly, connected minutes ago: its access token lives two
      // hours and came with a refresh token, so the app renews it on its own
      await startServerWithSchema(CONNECTIONS_APP, { adminBootstrap: ADMIN })
      const owner = await signIn({ email: ADMIN.email, password: ADMIN.password })
      await seedConnection(executeQuery, {
        id: 'conn-calendly',
        name: 'calendly',
        provider: 'calendly',
        type: 'oauth2',
        createdAt: '2026-11-03T15:30:00.000Z',
      })
      await seedToken(executeQuery, {
        id: 'tok-calendly',
        connectionId: 'conn-calendly',
        userId: owner.user.id,
        expiresAt: new Date(Date.now() + 2 * 60 * 60 * 1000).toISOString(),
      })
      // AND: Google Calendar, whose access token lapsed yesterday but carries a
      // refresh token: the next call refreshes it
      await seedConnection(executeQuery, {
        id: 'conn-gcal',
        name: 'google-calendar',
        provider: 'google',
        type: 'oauth2',
        createdAt: '2026-10-01T09:00:00.000Z',
      })
      await seedToken(executeQuery, {
        id: 'tok-gcal',
        connectionId: 'conn-gcal',
        userId: owner.user.id,
        expiresAt: isoFromNow(-1),
      })
      // AND (control): LinkedIn, whose token expires in three days with no
      // refresh token: only a new authorization replaces it
      await seedConnection(executeQuery, {
        id: 'conn-linkedin',
        name: 'linkedin',
        provider: 'linkedin',
        type: 'oauth2',
        createdAt: '2026-10-01T09:00:00.000Z',
      })
      await seedToken(executeQuery, {
        id: 'tok-linkedin',
        connectionId: 'conn-linkedin',
        userId: owner.user.id,
        expiresAt: isoFromNow(3),
        refreshToken: null,
      })

      // WHEN: the operator lists the connections
      const list = await page.request.get('/api/admin/connections')
      expect(list.status()).toBe(200)
      const rows = new Map(
        (
          (await list.json()) as { readonly connections: readonly Record<string, unknown>[] }
        ).connections.map((row) => [String(row['id']), row] as const)
      )

      // THEN: both renewing connections read active, renew automatically, and
      // offer Disconnect rather than Reconnect
      for (const id of ['conn-calendly', 'conn-gcal']) {
        expect(rows.get(id)?.['status'], id).toBe('active')
        expect(rows.get(id)?.['renewal'], id).toBe('automatic')
        expect(rows.get(id)?.['rowAction'], id).toBe('disconnect')
      }
      // AND: the access token's expiry is still reported as it is
      expect(rows.get('conn-calendly')?.['expiresAt']).not.toBeNull()

      // AND: LinkedIn still asks for a new authorization, renewed by hand
      expect(rows.get('conn-linkedin')?.['status']).toBe('reconnect-needed')
      expect(rows.get('conn-linkedin')?.['renewal']).toBe('manual')
      expect(rows.get('conn-linkedin')?.['rowAction']).toBe('reconnect')

      // AND: the detail roster reads the renewing token active too
      const detail = await page.request.get('/api/admin/connections/conn-gcal')
      expect(detail.status()).toBe(200)
      const { tokens } = (await detail.json()) as {
        readonly tokens: readonly { readonly status: string }[]
      }
      expect(tokens.map((token) => token.status)).toEqual(['active'])

      // AND: Connections to reconnect counts LinkedIn alone
      const attention = await page.request.get('/api/admin/attention')
      expect(attention.status()).toBe(200)
      const counts = (await attention.json()) as {
        readonly tokensExpired: number
        readonly tokensExpiredDetail: string | null
      }
      expect(counts.tokensExpired).toBe(1)
      expect(counts.tokensExpiredDetail).toContain('linkedin')
      expect(counts.tokensExpiredDetail).not.toContain('calendly')
      expect(counts.tokensExpiredDetail).not.toContain('google-calendar')
    }
  )
})
