/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import {
  OWNER,
  cloudAccountsOf,
  platformSsoEnv,
  signInWithCloud,
  startStandInCloud,
} from '@/specs/fixtures/platform-sso'
import { fakeBootstrapToken } from '@/specs/fixtures/schema-management'
import { sessionUserOf, signOutOf } from '@/specs/fixtures/sso'

/**
 * E2E Tests for Bootstrap Mode (No-Config First-Admin Claim)
 *
 * Source: docs/user-stories/as-business-admin/bootstrap-no-config.md
 * Schema: src/domain/models/process-env/bootstrap-token.ts; the platform seed
 * (APP-SCHEMA-BOOTSTRAP-012 to 015) reads src/domain/models/process-env/platform-sso.ts
 * and runs against the stand-in Cloud of specs/fixtures/platform-sso.ts
 */

const ADMIN_EMAIL = 'admin@bootstrap-test.example.com'
const ADMIN_PASSWORD = 'AdminPass123!'
const ADMIN_NAME = 'Bootstrap Admin'

/** An app hosted on Sovrium Cloud: password sign-in, nothing about the Cloud in its config. */
const PLATFORM_SEED_APP = {
  name: 'atelier-crm',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
} as const

test.describe('US-BOOTSTRAP-NO-CONFIG: First-admin via env or one-time token', () => {
  test(
    'APP-SCHEMA-BOOTSTRAP-001: AUTH_ADMIN_EMAIL set on a fresh DB provisions admin AND no token is generated',
    { tag: ['@spec', '@domain:api'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: A fresh DB and a server boot with AUTH_ADMIN_* env vars set
      await startServerWithSchema(
        {
          name: 'bootstrap-env',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
        },
        {
          adminBootstrap: {
            email: 'env-admin@example.com',
            password: 'EnvAdminPass123!',
            name: 'Env Admin',
          },
        }
      )

      // WHEN: Inspecting the auth.user + system.sovrium_bootstrap_tokens tables
      const userResult = await executeQuery(
        `SELECT email, role FROM auth.user WHERE email = 'env-admin@example.com'`
      )
      const tokenResult = await executeQuery(`SELECT count(*) FROM system.sovrium_bootstrap_tokens`)

      // THEN: env-admin user exists, no bootstrap token row was created
      expect((userResult as { rows: ReadonlyArray<unknown> }).rows).toHaveLength(1)
      const count = Number(
        (tokenResult as { rows: ReadonlyArray<{ count: string }> }).rows[0]?.count ?? 0
      )
      expect(count).toBe(0)
    }
  )

  test(
    'APP-SCHEMA-BOOTSTRAP-002: AUTH_ADMIN_EMAIL set but a user already exists — no recreate, no token',
    { tag: ['@spec', '@domain:api'] },
    async ({ startServerWithSchema, executeQuery, signUp }) => {
      // GIVEN: A server with an existing user (created via sign-up)
      await startServerWithSchema({
        name: 'bootstrap-exists',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
      })
      await signUp({
        email: 'first-user@example.com',
        password: 'FirstUser123!',
        name: 'First User',
      })

      // WHEN: Server is restarted with AUTH_ADMIN_* env vars set
      await startServerWithSchema(
        {
          name: 'bootstrap-exists',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
        },
        {
          adminBootstrap: {
            email: 'env-admin@example.com',
            password: 'EnvAdminPass123!',
            name: 'Env Admin',
          },
        }
      )

      // THEN: env-admin was NOT created, no bootstrap token was generated
      const adminResult = await executeQuery(
        `SELECT email FROM auth.user WHERE email = 'env-admin@example.com'`
      )
      expect((adminResult as { rows: ReadonlyArray<unknown> }).rows).toHaveLength(0)
      const tokenResult = await executeQuery(`SELECT count(*) FROM system.sovrium_bootstrap_tokens`)
      const count = Number(
        (tokenResult as { rows: ReadonlyArray<{ count: string }> }).rows[0]?.count ?? 0
      )
      expect(count).toBe(0)
    }
  )

  test(
    'APP-SCHEMA-BOOTSTRAP-003: No AUTH_ADMIN + no users → server prints a 64-char hex token to stdout',
    { tag: ['@spec', '@domain:api'] },
    async ({ startBootstrapServer }) => {
      // GIVEN: A server boot with no AUTH_ADMIN env and no users in the DB
      const handle = await startBootstrapServer({
        name: 'bootstrap-token-print',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
      })
      try {
        // WHEN: The fixture parses stdout for the printed token
        const token = handle.bootstrapToken

        // THEN: Token is 64 hex chars (32 random bytes)
        expect(token).toMatch(/^[a-f0-9]{64}$/)
      } finally {
        await handle.stop()
      }
    }
  )

  test(
    'APP-SCHEMA-BOOTSTRAP-004: Plaintext token never appears in DB — only SHA-256 hex digest persisted',
    { tag: ['@spec', '@domain:api'] },
    async ({ executeQuery, startBootstrapServer }) => {
      // GIVEN: A bootstrap server has generated a token
      const handle = await startBootstrapServer({
        name: 'bootstrap-hash-only',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
      })
      try {
        // WHEN: Inspecting the persisted token row
        const result = (await executeQuery(
          `SELECT token_hash FROM system.sovrium_bootstrap_tokens`
        )) as { rows: ReadonlyArray<{ token_hash: string }> }

        // THEN: The persisted value is the SHA-256 hash, NOT the plaintext token
        expect(result.rows).toHaveLength(1)
        const persisted = result.rows[0]?.token_hash ?? ''
        expect(persisted).not.toBe(handle.bootstrapToken)
        expect(persisted).toMatch(/^[a-f0-9]{64}$/)
      } finally {
        await handle.stop()
      }
    }
  )

  test(
    'APP-SCHEMA-BOOTSTRAP-005: POST /claim with token + valid body returns 200 and creates first admin',
    { tag: ['@spec', '@domain:api'] },
    async ({ request, startBootstrapServer }) => {
      // GIVEN: A bootstrap server with a printed token
      const handle = await startBootstrapServer({
        name: 'bootstrap-claim-success',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
      })
      try {
        // WHEN: Client claims the token with valid email/password/name
        const response = await request.post(`${handle.serverUrl}/api/admin/bootstrap/claim`, {
          headers: {
            Authorization: `Bearer ${handle.bootstrapToken}`,
            'Content-Type': 'application/json',
          },
          data: { email: ADMIN_EMAIL, password: ADMIN_PASSWORD, name: ADMIN_NAME },
        })

        // THEN: 200 with success: true, userId, echoed email
        expect(response.status()).toBe(200)
        const body = await response.json()
        expect(body).toMatchObject({ success: true, email: ADMIN_EMAIL })
        expect(body.userId).toMatch(/^[a-zA-Z0-9_-]+$/)
      } finally {
        await handle.stop()
      }
    }
  )

  test(
    'APP-SCHEMA-BOOTSTRAP-006: Newly-created admin has role: admin and emailVerified: true',
    { tag: ['@spec', '@domain:api'] },
    async ({ request, executeQuery, startBootstrapServer }) => {
      // GIVEN: A claim succeeded
      const handle = await startBootstrapServer({
        name: 'bootstrap-admin-role',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
      })
      try {
        await request.post(`${handle.serverUrl}/api/admin/bootstrap/claim`, {
          headers: {
            Authorization: `Bearer ${handle.bootstrapToken}`,
            'Content-Type': 'application/json',
          },
          data: { email: ADMIN_EMAIL, password: ADMIN_PASSWORD, name: ADMIN_NAME },
        })

        // WHEN: Inspecting the new user row in auth.user
        const result = (await executeQuery(
          `SELECT role, email_verified FROM auth.user WHERE email = '${ADMIN_EMAIL}'`
        )) as { rows: ReadonlyArray<{ role: string; email_verified: boolean }> }

        // THEN: role: admin, email_verified: true
        expect(result.rows).toHaveLength(1)
        const row = result.rows[0]
        expect(row?.role).toBe('admin')
        expect(row?.email_verified).toBe(true)
      } finally {
        await handle.stop()
      }
    }
  )

  test(
    'APP-SCHEMA-BOOTSTRAP-007: After claim, sign-in with the claimed credentials returns a session cookie',
    { tag: ['@spec', '@domain:api'] },
    async ({ request, startBootstrapServer }) => {
      // GIVEN: A successful claim
      const handle = await startBootstrapServer({
        name: 'bootstrap-signin',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
      })
      try {
        await request.post(`${handle.serverUrl}/api/admin/bootstrap/claim`, {
          headers: {
            Authorization: `Bearer ${handle.bootstrapToken}`,
            'Content-Type': 'application/json',
          },
          data: { email: ADMIN_EMAIL, password: ADMIN_PASSWORD, name: ADMIN_NAME },
        })

        // WHEN: Client signs in with the claimed credentials
        const signIn = await request.post(`${handle.serverUrl}/api/auth/sign-in/email`, {
          headers: { 'Content-Type': 'application/json' },
          data: { email: ADMIN_EMAIL, password: ADMIN_PASSWORD },
        })

        // THEN: 200 with a Set-Cookie header
        expect(signIn.status()).toBe(200)
        const setCookies = signIn
          .headersArray()
          .filter((h) => h.name.toLowerCase() === 'set-cookie')
        expect(setCookies.length).toBeGreaterThan(0)
      } finally {
        await handle.stop()
      }
    }
  )

  test(
    'APP-SCHEMA-BOOTSTRAP-008: A second /claim with the same token returns 401',
    { tag: ['@spec', '@domain:api'] },
    async ({ request, startBootstrapServer }) => {
      // GIVEN: A bootstrap server, first claim succeeded
      const handle = await startBootstrapServer({
        name: 'bootstrap-replay',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
      })
      try {
        const first = await request.post(`${handle.serverUrl}/api/admin/bootstrap/claim`, {
          headers: {
            Authorization: `Bearer ${handle.bootstrapToken}`,
            'Content-Type': 'application/json',
          },
          data: { email: ADMIN_EMAIL, password: ADMIN_PASSWORD, name: ADMIN_NAME },
        })
        expect(first.status()).toBe(200)

        // WHEN: Same token is replayed
        const second = await request.post(`${handle.serverUrl}/api/admin/bootstrap/claim`, {
          headers: {
            Authorization: `Bearer ${handle.bootstrapToken}`,
            'Content-Type': 'application/json',
          },
          data: {
            email: 'second-admin@example.com',
            password: 'SecondPass123!',
            name: 'Second Admin',
          },
        })

        // THEN: 401 (token consumed) OR 404 (route closed once admin exists). Both prevent replay.
        expect([401, 404]).toContain(second.status())
      } finally {
        await handle.stop()
      }
    }
  )

  test(
    'APP-SCHEMA-BOOTSTRAP-009: Once any user exists, /claim returns 404 even with a syntactically-valid token',
    { tag: ['@spec', '@domain:api'] },
    async ({ request, startBootstrapServer }) => {
      // GIVEN: An admin already exists (claim succeeded)
      const handle = await startBootstrapServer({
        name: 'bootstrap-window-closed',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
      })
      try {
        await request.post(`${handle.serverUrl}/api/admin/bootstrap/claim`, {
          headers: {
            Authorization: `Bearer ${handle.bootstrapToken}`,
            'Content-Type': 'application/json',
          },
          data: { email: ADMIN_EMAIL, password: ADMIN_PASSWORD, name: ADMIN_NAME },
        })

        // WHEN: A different syntactically-valid token attempts to claim
        const response = await request.post(`${handle.serverUrl}/api/admin/bootstrap/claim`, {
          headers: {
            Authorization: `Bearer ${fakeBootstrapToken()}`,
            'Content-Type': 'application/json',
          },
          data: {
            email: 'someone-else@example.com',
            password: 'SomePass123!',
            name: 'Some One',
          },
        })

        // THEN: 404 (bootstrap window has closed)
        expect(response.status()).toBe(404)
      } finally {
        await handle.stop()
      }
    }
  )

  test(
    'APP-SCHEMA-BOOTSTRAP-010: /claim with unrecognised token returns 401, indistinguishable from already-used',
    { tag: ['@spec', '@domain:api'] },
    async ({ request, startBootstrapServer }) => {
      // GIVEN: A bootstrap server (token was generated, but client uses a different one)
      const handle = await startBootstrapServer({
        name: 'bootstrap-unknown-token',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
      })
      try {
        // WHEN: Client claims with a syntactically-valid but unrecognised token
        const response = await request.post(`${handle.serverUrl}/api/admin/bootstrap/claim`, {
          headers: {
            Authorization: `Bearer ${fakeBootstrapToken()}`,
            'Content-Type': 'application/json',
          },
          data: { email: ADMIN_EMAIL, password: ADMIN_PASSWORD, name: ADMIN_NAME },
        })

        // THEN: 401 (no signal about whether the token is unknown vs already-used)
        expect(response.status()).toBe(401)
      } finally {
        await handle.stop()
      }
    }
  )

  test(
    'APP-SCHEMA-BOOTSTRAP-011: A token whose expiresAt has passed cannot be claimed',
    { tag: ['@spec', '@domain:api'] },
    async ({ request, executeQuery, startBootstrapServer }) => {
      // GIVEN: A bootstrap token, but its expiresAt is forced into the past
      const handle = await startBootstrapServer({
        name: 'bootstrap-expired',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
      })
      try {
        await executeQuery(
          `UPDATE system.sovrium_bootstrap_tokens SET expires_at = NOW() - INTERVAL '1 hour'`
        )

        // WHEN: Client claims with the now-expired token
        const response = await request.post(`${handle.serverUrl}/api/admin/bootstrap/claim`, {
          headers: {
            Authorization: `Bearer ${handle.bootstrapToken}`,
            'Content-Type': 'application/json',
          },
          data: { email: ADMIN_EMAIL, password: ADMIN_PASSWORD, name: ADMIN_NAME },
        })

        // THEN: 401 (expired token rejected)
        expect(response.status()).toBe(401)
      } finally {
        await handle.stop()
      }
    }
  )

  // ── The platform seed (an app hosted on Sovrium Cloud) ─────────────────────
  //
  test(
    'APP-SCHEMA-BOOTSTRAP-012: on an app with no user, AUTH_ADMIN_EMAIL with no password and the platform sign-in variables with an admin subject seed an admin with no password, bound to that Cloud user, and print no bootstrap token',
    { tag: ['@spec', '@domain:api'] },
    async ({ startServerWithSchema, executeQuery, serverOutput }) => {
      const cloud = await startStandInCloud()
      try {
        // GIVEN: an empty hosted app, its owner's email and Cloud user id in its environment
        // WHEN: it boots
        await startServerWithSchema(PLATFORM_SEED_APP, {
          env: {
            AUTH_ADMIN_EMAIL: OWNER.email,
            ...platformSsoEnv(cloud, { adminSubject: OWNER.sub }),
          },
        })

        // THEN: one admin exists, under the owner's email
        const users = (await executeQuery(
          'SELECT id, email, role, email_verified FROM auth."user"'
        )) as {
          rows: ReadonlyArray<{ id: string; email: string; role: string; email_verified: boolean }>
        }
        expect(users.rows).toHaveLength(1)
        expect(users.rows[0]).toMatchObject({
          email: OWNER.email,
          role: 'admin',
          email_verified: true,
        })

        // AND: its only way in is the owner's Cloud user — no password account
        const accounts = (await executeQuery(
          'SELECT provider_id, account_id, password FROM auth.account WHERE user_id = $1',
          [users.rows[0]?.id]
        )) as { rows: ReadonlyArray<unknown> }
        expect(accounts.rows).toEqual([
          { provider_id: 'sovrium-cloud', account_id: OWNER.sub, password: null },
        ])

        // AND: no bootstrap token was minted or printed — the banner itself was
        const tokens = (await executeQuery(
          'SELECT count(*) FROM system.sovrium_bootstrap_tokens'
        )) as { rows: ReadonlyArray<{ count: string }> }
        expect(Number(tokens.rows[0]?.count ?? 0)).toBe(0)
        expect(serverOutput()).toContain('Admin console')
        expect(serverOutput()).not.toContain('First-admin token')
      } finally {
        await cloud.close()
      }
    }
  )

  test(
    'APP-SCHEMA-BOOTSTRAP-013: the seeded admin signs in through the Cloud by their Cloud user id, even once the Cloud reports another email, and nobody signs in to it with a password',
    { tag: ['@spec', '@domain:api'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      const cloud = await startStandInCloud()
      try {
        // GIVEN: a hosted app whose first admin was seeded from its owner's Cloud user
        await startServerWithSchema(PLATFORM_SEED_APP, {
          env: {
            AUTH_ADMIN_EMAIL: OWNER.email,
            ...platformSsoEnv(cloud, { adminSubject: OWNER.sub }),
          },
        })
        const seeded = (await executeQuery('SELECT id FROM auth."user"')) as {
          rows: ReadonlyArray<{ id: string }>
        }

        // WHEN: the owner, whose Cloud email has since changed, signs in through the Cloud
        cloud.signInAs({ ...OWNER, email: 'amara@diallo-studio.example' })
        const landed = await signInWithCloud(page)

        // THEN: they are the seeded admin, and the app's email did not move
        expect(landed.path).not.toBe('/_admin/login')
        const user = await sessionUserOf(page)
        expect(user?.id).toBe(seeded.rows[0]?.id)
        expect(user?.email).toBe(OWNER.email)

        // WHEN: someone tries a password for that email
        await signOutOf(page)
        const response = await page.request.post('/api/auth/sign-in/email', {
          data: { email: OWNER.email, password: 'Baobab-Lantern-42!' },
        })

        // THEN: there is no password to match
        expect(response.status()).not.toBe(200)
        expect(await sessionUserOf(page)).toBeNull()
      } finally {
        await cloud.close()
      }
    }
  )

  test(
    'APP-SCHEMA-BOOTSTRAP-014: when the app already has a user, the platform seed creates no admin, binds nothing and prints no bootstrap token',
    { tag: ['@spec', '@domain:api'] },
    async ({ startServerWithSchema, executeQuery, signUp }) => {
      const cloud = await startStandInCloud()
      const seedEnv = {
        AUTH_ADMIN_EMAIL: OWNER.email,
        ...platformSsoEnv(cloud, { adminSubject: OWNER.sub }),
      }
      try {
        // GIVEN: an app that already has a user — someone signed up before the Cloud took it
        await startServerWithSchema(PLATFORM_SEED_APP)
        await signUp({
          email: 'clara.vidal@atelier-diallo.example',
          password: 'Sureau-Pont-73!',
          name: 'Clara Vidal',
        })

        // WHEN: it boots again with the platform seed
        await startServerWithSchema(PLATFORM_SEED_APP, { env: seedEnv })

        // THEN: no admin was created, nothing was bound and no token was minted
        const owner = (await executeQuery('SELECT id FROM auth."user" WHERE email = $1', [
          OWNER.email,
        ])) as { rows: ReadonlyArray<unknown> }
        expect(owner.rows).toHaveLength(0)
        expect(await cloudAccountsOf(executeQuery)).toHaveLength(0)
        const tokens = (await executeQuery(
          'SELECT count(*) FROM system.sovrium_bootstrap_tokens'
        )) as { rows: ReadonlyArray<{ count: string }> }
        expect(Number(tokens.rows[0]?.count ?? 0)).toBe(0)

        // CONTROL: the same boot on an empty app does seed the owner
        await startServerWithSchema(PLATFORM_SEED_APP, { env: seedEnv, freshDatabase: true })
        expect((await cloudAccountsOf(executeQuery)).map((row) => row.account_id)).toEqual([
          OWNER.sub,
        ])
      } finally {
        await cloud.close()
      }
    }
  )

  test(
    'APP-SCHEMA-BOOTSTRAP-015: AUTH_ADMIN_EMAIL with neither a password nor the platform sign-in variables logs a startup warning naming what is missing, and creates no admin',
    { tag: ['@spec', '@domain:api'] },
    async ({ startServerWithSchema, executeQuery, serverOutput }) => {
      // GIVEN: an app given an admin email, and no way for that admin to sign in
      // WHEN: it boots
      await startServerWithSchema(PLATFORM_SEED_APP, { env: { AUTH_ADMIN_EMAIL: OWNER.email } })

      // THEN: no admin is created
      const users = (await executeQuery('SELECT count(*)::int AS c FROM auth."user"')) as {
        rows: ReadonlyArray<{ c: number }>
      }
      expect(users.rows[0]?.c).toBe(0)

      // AND: a startup line names both ways in it lacks — the banner proves the output was read
      expect(serverOutput()).toContain('Admin console')
      const warning = serverOutput()
        .split('\n')
        .find(
          (line) => line.includes('AUTH_ADMIN_PASSWORD') && line.includes('SOVRIUM_PLATFORM_SSO_')
        )
      expect(warning).toBeDefined()
      expect(warning).toContain('AUTH_ADMIN_EMAIL')
    }
  )

  test(
    'APP-SCHEMA-BOOTSTRAP-016: on an app that declares an agent, the printed token claims the first admin',
    { tag: ['@spec', '@domain:api'] },
    async ({ request, executeQuery, startBootstrapServer }) => {
      // GIVEN: A fresh app with no people but one declared agent, which the
      //        engine stores as an account of its own
      const handle = await startBootstrapServer({
        name: 'bootstrap-with-agent',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        agents: [{ name: 'triage-agent', role: 'member', systemPrompt: 'Sort incoming requests.' }],
      })
      try {
        // AND (control): the agent's account exists, and a token was printed
        const agents = (await executeQuery("SELECT id FROM auth.user WHERE type = 'agent'")) as {
          rows: ReadonlyArray<{ id: string }>
        }
        expect(agents.rows).toHaveLength(1)
        expect(handle.bootstrapToken).toMatch(/^[0-9a-f]{64}$/)

        // WHEN: The operator claims the token
        const response = await request.post(`${handle.serverUrl}/api/admin/bootstrap/claim`, {
          headers: {
            Authorization: `Bearer ${handle.bootstrapToken}`,
            'Content-Type': 'application/json',
          },
          data: { email: ADMIN_EMAIL, password: ADMIN_PASSWORD, name: ADMIN_NAME },
        })

        // THEN: The first admin is created
        expect(response.status()).toBe(200)
        expect(await response.json()).toMatchObject({ success: true, email: ADMIN_EMAIL })
        const admins = (await executeQuery(
          `SELECT role FROM auth.user WHERE email = '${ADMIN_EMAIL}'`
        )) as { rows: ReadonlyArray<{ role: string }> }
        expect(admins.rows).toEqual([{ role: 'admin' }])
      } finally {
        await handle.stop()
      }
    }
  )

  test(
    'APP-SCHEMA-BOOTSTRAP-REGRESSION: full no-config journey — boot, parse token, claim, sign in, hit admin endpoint',
    { tag: ['@regression', '@domain:api'] },
    async ({
      page,
      request,
      executeQuery,
      startBootstrapServer,
      startServerWithSchema,
      serverOutput,
      signUp,
    }) => {
      test.setTimeout(120_000)

      // GIVEN: We will stand up a bootstrap server and walk through the full journey
      const state = { handle: null as Awaited<ReturnType<typeof startBootstrapServer>> | null }

      try {
        await test.step('APP-SCHEMA-BOOTSTRAP-003: Spawn no-config server, parse token from stdout', async () => {
          // GIVEN/WHEN: Spawn a bootstrap server with no AUTH_ADMIN env
          state.handle = await startBootstrapServer({
            name: 'bootstrap-regression',
            auth: { strategies: [{ type: 'emailAndPassword' }] },
          })
          // THEN: Token is 64 hex chars
          expect(state.handle.bootstrapToken).toMatch(/^[a-f0-9]{64}$/)
        })

        await test.step('APP-SCHEMA-BOOTSTRAP-004: hash-only persistence', async () => {
          // Replay AC: persisted bootstrap row stores SHA-256 hex, not the plaintext token
          const result = (await executeQuery(
            `SELECT token_hash FROM system.sovrium_bootstrap_tokens`
          )) as { rows: ReadonlyArray<{ token_hash: string }> }
          expect(result.rows).toHaveLength(1)
          const persisted = result.rows[0]?.token_hash ?? ''
          expect(persisted).not.toBe(state.handle?.bootstrapToken)
          expect(persisted).toMatch(/^[a-f0-9]{64}$/)
        })

        // These two run BEFORE the claim, while the bootstrap window is still
        // OPEN. Placed after it, every claim returns 404 (the window-closed path) and neither 401
        // could ever be observed.

        await test.step('APP-SCHEMA-BOOTSTRAP-010: an unrecognised token returns 401, indistinguishable from already-used', async () => {
          const response = await request.post(
            `${state.handle?.serverUrl}/api/admin/bootstrap/claim`,
            {
              headers: {
                Authorization: `Bearer ${fakeBootstrapToken()}`,
                'Content-Type': 'application/json',
              },
              data: { email: ADMIN_EMAIL, password: ADMIN_PASSWORD, name: ADMIN_NAME },
            }
          )
          // 401, not 404: while the window is open the server must give no signal
          // about whether the token is unknown or already spent.
          expect(response.status()).toBe(401)
        })

        await test.step('APP-SCHEMA-BOOTSTRAP-011: a token whose expiresAt has passed cannot be claimed', async () => {
          // The live server minted this token with the default TTL, so expiry is
          // forced in the row and then RESTORED -- the real token has to stay
          // claimable for BOOTSTRAP-005 below.
          await executeQuery(
            `UPDATE system.sovrium_bootstrap_tokens SET expires_at = NOW() - INTERVAL '1 hour'`
          )

          const expired = await request.post(
            `${state.handle?.serverUrl}/api/admin/bootstrap/claim`,
            {
              headers: {
                Authorization: `Bearer ${state.handle?.bootstrapToken}`,
                'Content-Type': 'application/json',
              },
              data: { email: ADMIN_EMAIL, password: ADMIN_PASSWORD, name: ADMIN_NAME },
            }
          )
          expect(expired.status()).toBe(401)

          // The token must not have been consumed by the rejected attempt --
          // otherwise BOOTSTRAP-005's 200 below would be impossible and this step
          // would have broken the journey rather than tested it.
          const stillUnused = (await executeQuery(
            `SELECT used_at FROM system.sovrium_bootstrap_tokens`
          )) as { rows: ReadonlyArray<{ used_at: string | null }> }
          expect(stillUnused.rows[0]?.used_at).toBeNull()

          await executeQuery(
            `UPDATE system.sovrium_bootstrap_tokens SET expires_at = NOW() + INTERVAL '1 hour'`
          )
        })

        await test.step('APP-SCHEMA-BOOTSTRAP-005: Claim token → 200 + first admin user', async () => {
          // GIVEN: Bootstrap server is running
          // WHEN: Client claims the token
          const claim = await request.post(`${state.handle?.serverUrl}/api/admin/bootstrap/claim`, {
            headers: {
              Authorization: `Bearer ${state.handle?.bootstrapToken}`,
              'Content-Type': 'application/json',
            },
            data: { email: ADMIN_EMAIL, password: ADMIN_PASSWORD, name: ADMIN_NAME },
          })
          // THEN: 200
          expect(claim.status()).toBe(200)
        })

        await test.step('APP-SCHEMA-BOOTSTRAP-006: New admin role + emailVerified (cross-reference)', async () => {
          // (Cross-reference: APP-SCHEMA-BOOTSTRAP-006 covers role: admin + email_verified: true)
          // Verify here too via a query for completeness
          const result = (await executeQuery(
            `SELECT role FROM auth.user WHERE email = '${ADMIN_EMAIL}'`
          )) as { rows: ReadonlyArray<{ role: string }> }
          expect(result.rows[0]?.role).toBe('admin')
        })

        await test.step('APP-SCHEMA-BOOTSTRAP-007: Sign in with the new credentials', async () => {
          // WHEN: Client signs in
          const signIn = await request.post(`${state.handle?.serverUrl}/api/auth/sign-in/email`, {
            headers: { 'Content-Type': 'application/json' },
            data: { email: ADMIN_EMAIL, password: ADMIN_PASSWORD },
          })
          // THEN: 200 with a session cookie
          expect(signIn.status()).toBe(200)
          const setCookies = signIn
            .headersArray()
            .filter((h) => h.name.toLowerCase() === 'set-cookie')
          expect(setCookies.length).toBeGreaterThan(0)
        })

        await test.step('APP-SCHEMA-BOOTSTRAP-008: replay returns 401 or 404', async () => {
          // Replay AC: the same token replayed after first claim returns 401 (token consumed) or 404 (route closed)
          const replay = await request.post(
            `${state.handle?.serverUrl}/api/admin/bootstrap/claim`,
            {
              headers: {
                Authorization: `Bearer ${state.handle?.bootstrapToken}`,
                'Content-Type': 'application/json',
              },
              data: { email: 'replay@example.com', password: 'Replay123!', name: 'Replay' },
            }
          )
          expect([401, 404]).toContain(replay.status())
        })

        await test.step('APP-SCHEMA-BOOTSTRAP-009: Bootstrap window has closed — second claim returns 404', async () => {
          // WHEN: A different token attempts to claim after admin exists
          const replay = await request.post(
            `${state.handle?.serverUrl}/api/admin/bootstrap/claim`,
            {
              headers: {
                Authorization: `Bearer ${fakeBootstrapToken()}`,
                'Content-Type': 'application/json',
              },
              data: {
                email: 'second-admin@example.com',
                password: 'Second123!',
                name: 'Second Admin',
              },
            }
          )
          // THEN: 404
          expect(replay.status()).toBe(404)
        })

        await test.step('Persisted row reflects used_at set; row count remains 1', async () => {
          // WHEN: Inspect the bootstrap-tokens table
          const result = (await executeQuery(
            `SELECT used_at FROM system.sovrium_bootstrap_tokens`
          )) as { rows: ReadonlyArray<{ used_at: string | null }> }
          // THEN: Single row, used_at is set
          expect(result.rows).toHaveLength(1)
          expect(result.rows[0]?.used_at).not.toBeNull()
        })
      } finally {
        if (state.handle) {
          await state.handle.stop()
        }
      }

      // ── Story: APP-SCHEMA-BOOTSTRAP-REGRESSION-2 ──
      {
        await test.step('APP-SCHEMA-BOOTSTRAP-REGRESSION-2: the env-var path provisions the first admin and never mints a token — APP-SCHEMA-BOOTSTRAP-001: AUTH_ADMIN_EMAIL on a fresh DB provisions admin and mints no token', async () => {
          await startServerWithSchema(
            {
              name: 'bootstrap-env-regression',
              auth: { strategies: [{ type: 'emailAndPassword' }] },
            },
            {
              freshDatabase: true,
              adminBootstrap: {
                email: 'env-admin@example.com',
                password: 'EnvAdminPass123!',
                name: 'Env Admin',
              },
            }
          )

          const users = (await executeQuery(
            `SELECT email, role FROM auth.user WHERE email = 'env-admin@example.com'`
          )) as { rows: ReadonlyArray<{ role: string }> }
          expect(users.rows).toHaveLength(1)
          // The env path provisions an ADMIN, not just any user.
          expect(users.rows[0]?.role).toBe('admin')

          // No token: printing one here would put a claimable credential in the
          // logs of an instance that already has its admin.
          const tokens = (await executeQuery(
            `SELECT count(*) FROM system.sovrium_bootstrap_tokens`
          )) as { rows: ReadonlyArray<{ count: string }> }
          expect(Number(tokens.rows[0]?.count ?? 0)).toBe(0)
        })

        await test.step('APP-SCHEMA-BOOTSTRAP-002: with a user already present the env path is a no-op', async () => {
          // `env-admin@example.com` exists from the step above, so this boot names a
          // DIFFERENT address -- and must not create it.
          await startServerWithSchema(
            {
              name: 'bootstrap-env-regression',
              auth: { strategies: [{ type: 'emailAndPassword' }] },
            },
            {
              adminBootstrap: {
                email: 'second-env-admin@example.com',
                password: 'SecondEnvPass123!',
                name: 'Second Env Admin',
              },
            }
          )

          const created = (await executeQuery(
            `SELECT email FROM auth.user WHERE email = 'second-env-admin@example.com'`
          )) as { rows: ReadonlyArray<unknown> }
          expect(created.rows).toHaveLength(0)

          // Control: the FIRST admin is still there, so the empty result above is a
          // no-op and not a wiped table.
          const original = (await executeQuery(
            `SELECT email FROM auth.user WHERE email = 'env-admin@example.com'`
          )) as { rows: ReadonlyArray<unknown> }
          expect(original.rows).toHaveLength(1)

          const tokens = (await executeQuery(
            `SELECT count(*) FROM system.sovrium_bootstrap_tokens`
          )) as { rows: ReadonlyArray<{ count: string }> }
          expect(Number(tokens.rows[0]?.count ?? 0)).toBe(0)
        })
      }
      // ── Story: APP-SCHEMA-BOOTSTRAP-REGRESSION-3 ──
      {
        const cloud = await startStandInCloud()
        const seedEnv = {
          AUTH_ADMIN_EMAIL: OWNER.email,
          ...platformSsoEnv(cloud, { adminSubject: OWNER.sub }),
        }
        try {
          await test.step('APP-SCHEMA-BOOTSTRAP-REGRESSION-3: an empty hosted app seeds its owner as a password-less admin bound to their Cloud user, who signs in through the Cloud, and a non-empty app is left alone — APP-SCHEMA-BOOTSTRAP-015: Warn when the admin email has no way in', async () => {
            await startServerWithSchema(PLATFORM_SEED_APP, {
              env: { AUTH_ADMIN_EMAIL: OWNER.email },
              freshDatabase: true,
            })
            const warning = serverOutput()
              .split('\n')
              .find(
                (line) =>
                  line.includes('AUTH_ADMIN_PASSWORD') && line.includes('SOVRIUM_PLATFORM_SSO_')
              )
            expect(warning).toBeDefined()
          })

          await test.step('APP-SCHEMA-BOOTSTRAP-012: Seed a password-less admin bound to the Cloud user', async () => {
            await startServerWithSchema(PLATFORM_SEED_APP, { env: seedEnv, freshDatabase: true })
            const accounts = (await executeQuery(
              'SELECT provider_id, account_id FROM auth.account ORDER BY provider_id'
            )) as { rows: ReadonlyArray<unknown> }
            expect(accounts.rows).toEqual([{ provider_id: 'sovrium-cloud', account_id: OWNER.sub }])
            expect(serverOutput()).not.toContain('First-admin token')
          })

          await test.step('APP-SCHEMA-BOOTSTRAP-013: Sign the seeded admin in through the Cloud by id', async () => {
            cloud.signInAs({ ...OWNER, email: 'amara@diallo-studio.example' })
            expect((await signInWithCloud(page)).path).not.toBe('/_admin/login')
            expect((await sessionUserOf(page))?.email).toBe(OWNER.email)
            await signOutOf(page)
          })

          await test.step('APP-SCHEMA-BOOTSTRAP-014: Leave an app that already has a user alone', async () => {
            await startServerWithSchema(PLATFORM_SEED_APP, { freshDatabase: true })
            await signUp({
              email: 'clara.vidal@atelier-diallo.example',
              password: 'Sureau-Pont-73!',
              name: 'Clara Vidal',
            })
            await startServerWithSchema(PLATFORM_SEED_APP, { env: seedEnv })
            expect(await cloudAccountsOf(executeQuery)).toHaveLength(0)
          })
        } finally {
          await cloud.close()
        }
      }

      await test.step('APP-SCHEMA-BOOTSTRAP-016: on an app that declares an agent, the printed token claims the first admin', async () => {
        const withAgent = {
          name: 'bootstrap-with-agent',
          auth: { strategies: [{ type: 'emailAndPassword' as const }] },
          agents: [
            { name: 'triage-agent', role: 'member', systemPrompt: 'Sort incoming requests.' },
          ],
        }
        // Reboot on a fresh database: the journey above left an administrator
        await startServerWithSchema(withAgent, { freshDatabase: true })
        const handle = await startBootstrapServer(withAgent)
        try {
          const agents = (await executeQuery("SELECT id FROM auth.user WHERE type = 'agent'")) as {
            rows: ReadonlyArray<{ id: string }>
          }
          expect(agents.rows).toHaveLength(1)
          const response = await request.post(`${handle.serverUrl}/api/admin/bootstrap/claim`, {
            headers: {
              Authorization: `Bearer ${handle.bootstrapToken}`,
              'Content-Type': 'application/json',
            },
            data: { email: ADMIN_EMAIL, password: ADMIN_PASSWORD, name: ADMIN_NAME },
          })
          expect(response.status()).toBe(200)
          const admins = (await executeQuery(
            `SELECT role FROM auth.user WHERE email = '${ADMIN_EMAIL}'`
          )) as { rows: ReadonlyArray<{ role: string }> }
          expect(admins.rows).toEqual([{ role: 'admin' }])
        } finally {
          await handle.stop()
        }
      })
    }
  )
})
