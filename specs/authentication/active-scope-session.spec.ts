/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'

test.use({ serverMode: 'inprocess' })

/**
 * The origin the spec server listens on — a cookie is scoped to its host, so one
 * set for any other origin never reaches the server (it binds 127.0.0.1).
 */
const serverOrigin = (): string =>
  (test.info() as unknown as { _serverUrl?: string })._serverUrl ?? ''

/**
 * E2E Tests for Active Scope Session API
 *
 * Source: docs/user-stories/as-developer/authentication/active-scope-session.md
 * User Story: US-AUTH-ACTIVE-SCOPE-SESSION
 *
 * Cookie-based active-assignment persistence keyed by tableSlug, exposed via
 * a session-level API:
 *   POST /api/session/active-scope/:tableSlug   — set active record for scope
 *   GET  /api/session/active-scope/:tableSlug   — read current active record
 *   DELETE /api/session/active-scope/:tableSlug — clear active record
 *
 * Server validates every transition against the user's user_access rows.
 * `$currentUser.activeAssignment` resolves the cookie value at request time.
 * The picker itself is a normal page (see post-login-landing.spec.ts AC-003).
 */

const auth = {
  strategies: [{ type: 'emailAndPassword' as const }],
  roles: [{ name: 'customer-admin' }],
  scopeTables: ['clients'],
}

test.describe('US-AUTH-ACTIVE-SCOPE-SESSION: Active Scope Session API', () => {
  test(
    'APP-AUTH-ACTIVE-SCOPE-001: POST sets the active-scope cookie when recordId is in user_access',
    { tag: ['@spec', '@domain:authentication'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedUser }) => {
      // GIVEN: A user scoped to two clients
      await startServerWithSchema({
        name: 'active-scope-app',
        auth,
        tables: [{ name: 'clients', fields: [{ name: 'name', type: 'single-line-text' }] }],
      } as never)

      const { user } = await createAuthenticatedUser({
        email: 'multi@example.com',
        password: 'SecurePass123!',
        name: 'Multi',
      })
      await executeQuery([
        "INSERT INTO clients (id, name) VALUES ('c1', 'Acme'), ('c2', 'Globex')",
        `INSERT INTO system.user_access (user_id, table_slug, record_ids, role) VALUES ('${user.id}', 'clients', ARRAY['c1', 'c2'], 'customer-admin')`,
      ])

      // WHEN: User POSTs an active-scope of c2
      const response = await request.post('/api/session/active-scope/clients', {
        data: { recordId: 'c2' },
      })

      // THEN: Server returns 200 and sets the cookie
      expect(response.status()).toBe(200)
      const cookies = await request.storageState()
      const activeCookie = cookies.cookies.find(
        (c) => c.name === 'sovrium_active_assignment_clients'
      )
      expect(activeCookie?.value).toBe('c2')
    }
  )

  test(
    'APP-AUTH-ACTIVE-SCOPE-002: server rejects POST with recordId outside user_access (404)',
    { tag: ['@spec', '@domain:authentication'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedUser }) => {
      // GIVEN: A user scoped to c1 only
      await startServerWithSchema({
        name: 'active-scope-app',
        auth,
        tables: [{ name: 'clients', fields: [{ name: 'name', type: 'single-line-text' }] }],
      } as never)

      const { user } = await createAuthenticatedUser({
        email: 'limited@example.com',
        password: 'SecurePass123!',
        name: 'Limited',
      })
      await executeQuery([
        "INSERT INTO clients (id, name) VALUES ('c1', 'Acme'), ('c2', 'Globex')",
        `INSERT INTO system.user_access (user_id, table_slug, record_ids, role) VALUES ('${user.id}', 'clients', ARRAY['c1'], 'customer-admin')`,
      ])

      // WHEN: Limited user POSTs an active-scope of c2 (out of scope)
      const response = await request.post('/api/session/active-scope/clients', {
        data: { recordId: 'c2' },
      })

      // THEN: Server rejects with 404 (S1 anti-enumeration — hide out-of-scope record from caller); no cookie set
      expect(response.status()).toBe(404)
    }
  )

  test(
    'APP-AUTH-ACTIVE-SCOPE-003: GET returns the current active scope from the cookie',
    { tag: ['@spec', '@domain:authentication'] },
    async ({ request, page, startServerWithSchema, executeQuery, createAuthenticatedUser }) => {
      // GIVEN: A user with an active-scope cookie set to c1
      await startServerWithSchema({
        name: 'active-scope-app',
        auth,
        tables: [{ name: 'clients', fields: [{ name: 'name', type: 'single-line-text' }] }],
      } as never)

      const { user } = await createAuthenticatedUser({
        email: 'reader@example.com',
        password: 'SecurePass123!',
        name: 'Reader',
      })
      await executeQuery([
        "INSERT INTO clients (id, name) VALUES ('c1', 'Acme')",
        `INSERT INTO system.user_access (user_id, table_slug, record_ids, role) VALUES ('${user.id}', 'clients', ARRAY['c1'], 'customer-admin')`,
      ])

      await page.context().addCookies([
        {
          name: 'sovrium_active_assignment_clients',
          value: 'c1',
          url: serverOrigin(),
        },
      ])

      // WHEN: User GETs the active-scope endpoint
      const response = await request.get('/api/session/active-scope/clients')

      // THEN: Server returns 200 with the current recordId
      expect(response.status()).toBe(200)
      const body = await response.json()
      expect(body).toEqual({ tableSlug: 'clients', recordId: 'c1' })
    }
  )

  test(
    'APP-AUTH-ACTIVE-SCOPE-004: DELETE clears the active-scope cookie',
    { tag: ['@spec', '@domain:authentication'] },
    async ({ request, page, startServerWithSchema, executeQuery, createAuthenticatedUser }) => {
      // GIVEN: A user with an active-scope cookie set
      await startServerWithSchema({
        name: 'active-scope-app',
        auth,
        tables: [{ name: 'clients', fields: [{ name: 'name', type: 'single-line-text' }] }],
      } as never)

      const { user } = await createAuthenticatedUser({
        email: 'clearer@example.com',
        password: 'SecurePass123!',
        name: 'Clearer',
      })
      await executeQuery([
        "INSERT INTO clients (id, name) VALUES ('c1', 'Acme')",
        `INSERT INTO system.user_access (user_id, table_slug, record_ids, role) VALUES ('${user.id}', 'clients', ARRAY['c1'], 'customer-admin')`,
      ])

      await page.context().addCookies([
        {
          name: 'sovrium_active_assignment_clients',
          value: 'c1',
          url: serverOrigin(),
        },
      ])

      // WHEN: User DELETEs the active-scope
      const response = await request.delete('/api/session/active-scope/clients')

      // THEN: Server returns 204 and the cookie is cleared
      expect(response.status()).toBe(204)
      const cookies = await page.context().cookies()
      const cleared = cookies.find((c) => c.name === 'sovrium_active_assignment_clients')
      expect(cleared === undefined || cleared.value === '').toBe(true)
    }
  )

  test(
    'APP-AUTH-ACTIVE-SCOPE-005: $currentUser.activeAssignment reflects the cookie value in dataSource filters',
    { tag: ['@spec', '@domain:authentication'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedUser }) => {
      // GIVEN: A page that uses $currentUser.activeAssignment to filter
      await startServerWithSchema({
        name: 'reflect-app',
        auth,
        tables: [
          { name: 'clients', fields: [{ name: 'name', type: 'single-line-text' }] },
          {
            name: 'tickets',
            fields: [
              { name: 'title', type: 'single-line-text' },
              { name: 'client_id', type: 'single-line-text' },
            ],
          },
        ],
        pages: [
          {
            name: 'active-page',
            path: '/portal/active',
            access: 'authenticated',
            components: [
              {
                type: 'list',
                props: { id: 'tickets' },
                dataSource: {
                  table: 'tickets',
                  filter: [
                    { field: 'client_id', operator: 'eq', value: '$currentUser.activeAssignment' },
                  ],
                },
                children: [{ type: 'text', content: '$record.title' }],
              },
            ],
          },
        ],
      } as never)

      const { user } = await createAuthenticatedUser({
        email: 'switch@example.com',
        password: 'SecurePass123!',
        name: 'Switch',
      })
      await executeQuery([
        "INSERT INTO clients (id, name) VALUES ('c1', 'Acme'), ('c2', 'Globex')",
        "INSERT INTO tickets (title, client_id) VALUES ('Acme bug', 'c1'), ('Globex bug', 'c2')",
        `INSERT INTO system.user_access (user_id, table_slug, record_ids, role) VALUES ('${user.id}', 'clients', ARRAY['c1', 'c2'], 'customer-admin')`,
      ])

      // WHEN: Cookie set to c2, then page loads
      await page.context().addCookies([
        {
          name: 'sovrium_active_assignment_clients',
          value: 'c2',
          url: serverOrigin(),
        },
      ])
      await page.goto('/portal/active')

      // THEN: Only Globex tickets visible
      await expect(page.locator('#tickets')).toContainText('Globex bug')
      await expect(page.locator('#tickets')).not.toContainText('Acme bug')
    }
  )

  test(
    'APP-AUTH-ACTIVE-SCOPE-006: malformed cookie is rejected; resolver falls back to first accessible record',
    { tag: ['@spec', '@domain:authentication'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedUser }) => {
      // GIVEN: A user scoped to c1 only, but a tampered cookie pointing at c-evil
      await startServerWithSchema({
        name: 'active-scope-tamper-app',
        auth,
        tables: [
          { name: 'clients', fields: [{ name: 'name', type: 'single-line-text' }] },
          {
            name: 'tickets',
            fields: [
              { name: 'title', type: 'single-line-text' },
              { name: 'client_id', type: 'single-line-text' },
            ],
          },
        ],
        pages: [
          {
            name: 'active-page',
            path: '/portal/active',
            access: 'authenticated',
            components: [
              {
                type: 'list',
                props: { id: 'tickets' },
                dataSource: {
                  table: 'tickets',
                  filter: [
                    { field: 'client_id', operator: 'eq', value: '$currentUser.activeAssignment' },
                  ],
                },
                children: [{ type: 'text', content: '$record.title' }],
              },
            ],
          },
        ],
      } as never)

      const { user } = await createAuthenticatedUser({
        email: 'tampered@example.com',
        password: 'SecurePass123!',
        name: 'Tampered',
      })
      await executeQuery([
        "INSERT INTO clients (id, name) VALUES ('c1', 'Acme'), ('c-evil', 'Evil')",
        "INSERT INTO tickets (title, client_id) VALUES ('My ticket', 'c1'), ('Evil ticket', 'c-evil')",
        `INSERT INTO system.user_access (user_id, table_slug, record_ids, role) VALUES ('${user.id}', 'clients', ARRAY['c1'], 'customer-admin')`,
      ])

      await page.context().addCookies([
        {
          name: 'sovrium_active_assignment_clients',
          value: 'c-evil',
          url: serverOrigin(),
        },
      ])

      // WHEN: Page loads with tampered cookie
      await page.goto('/portal/active')

      // THEN: Resolver discards malformed cookie and falls back to c1 (first accessible)
      await expect(page.locator('#tickets')).toContainText('My ticket')
      await expect(page.locator('#tickets')).not.toContainText('Evil ticket')
    }
  )

  test(
    'APP-AUTH-ACTIVE-SCOPE-007: on a public origin the active-scope cookie carries Secure, like the session cookie, whatever NODE_ENV says',
    { tag: ['@spec', '@domain:authentication'] },
    async ({ page, startServerWithSchema, executeQuery, signUp }) => {
      // GIVEN: the scoped app deployed behind a public https origin, with
      // NODE_ENV unset as the binary and the container image leave it. The
      // posture reads the origin, so it must be read in its own process.
      await startServerWithSchema(
        {
          name: 'active-scope-app',
          auth,
          tables: [{ name: 'clients', fields: [{ name: 'name', type: 'single-line-text' }] }],
        } as never,
        { env: { BASE_URL: 'https://app.example.com', NODE_ENV: '' }, mode: 'spawn' }
      )

      // A public posture checks the Origin of a signed-in auth write, so the
      // account is created with sign-up alone (which carries no cookie yet).
      const { user } = await signUp({
        email: 'scoped@example.com',
        password: 'SecurePass123!',
        name: 'Scoped',
      })
      await executeQuery([
        "INSERT INTO clients (id, name) VALUES ('c1', 'Acme'), ('c2', 'Globex')",
        `INSERT INTO system.user_access (user_id, table_slug, record_ids, role) VALUES ('${user.id}', 'clients', ARRAY['c1', 'c2'], 'customer-admin')`,
      ])

      // AND: the session cookie really is Secure on this posture — the control
      // that makes the assertion below a comparison, not an absolute
      const jar = await page.context().cookies()
      const session = jar.find((cookie) => cookie.name.endsWith('session_token'))
      expect(session?.secure, 'the session cookie must be Secure on a public origin').toBe(true)

      // WHEN: the user picks c2 as their active scope
      const response = await page.request.post('/api/session/active-scope/clients', {
        data: { recordId: 'c2' },
      })

      // THEN: the scope is set, and its cookie is Secure too — a scope cookie
      // sent over plain HTTP would tell a network observer which client the
      // user is working on
      expect(response.status()).toBe(200)
      const scopeCookie = response
        .headersArray()
        .filter((header) => header.name.toLowerCase() === 'set-cookie')
        .map((header) => header.value)
        .find((value) => value.startsWith('sovrium_active_assignment_clients='))
      expect(scopeCookie, 'no active-scope Set-Cookie on the answer').toBeDefined()
      expect(scopeCookie ?? '').toMatch(/;\s*secure/i)
    }
  )

  test(
    'APP-AUTH-ACTIVE-SCOPE-REGRESSION: full active-scope session API workflow',
    { tag: ['@regression', '@domain:authentication'] },
    async ({
      request,
      page,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedUser,
      signUp,
    }) => {
      // GIVEN: A multi-tenant app with a user scoped to two clients
      await startServerWithSchema({
        name: 'active-scope-regression',
        auth,
        tables: [{ name: 'clients', fields: [{ name: 'name', type: 'single-line-text' }] }],
      } as never)

      const { user } = await createAuthenticatedUser({
        email: 'reg@example.com',
        password: 'SecurePass123!',
        name: 'Regression',
      })
      await executeQuery([
        "INSERT INTO clients (id, name) VALUES ('c1', 'Acme'), ('c2', 'Globex'), ('c-evil', 'Evil')",
        `INSERT INTO system.user_access (user_id, table_slug, record_ids, role) VALUES ('${user.id}', 'clients', ARRAY['c1', 'c2'], 'customer-admin')`,
      ])

      await test.step('APP-AUTH-ACTIVE-SCOPE-001: POST sets cookie for accessible record', async () => {
        const r = await request.post('/api/session/active-scope/clients', {
          data: { recordId: 'c2' },
        })
        expect(r.status()).toBe(200)
      })

      await test.step('APP-AUTH-ACTIVE-SCOPE-002: malicious recordId rejected by server', async () => {
        const r = await request.post('/api/session/active-scope/clients', {
          data: { recordId: 'c-evil' },
        })
        // S1 anti-enumeration — hide out-of-scope record from caller
        expect(r.status()).toBe(404)
      })

      await test.step('APP-AUTH-ACTIVE-SCOPE-003: GET returns current active scope', async () => {
        await page.context().addCookies([
          {
            name: 'sovrium_active_assignment_clients',
            value: 'c2',
            url: serverOrigin(),
          },
        ])
        const r = await request.get('/api/session/active-scope/clients')
        expect(r.status()).toBe(200)
      })

      await test.step('APP-AUTH-ACTIVE-SCOPE-004: DELETE clears the cookie', async () => {
        const r = await request.delete('/api/session/active-scope/clients')
        expect([200, 204]).toContain(r.status())
      })

      await test.step('APP-AUTH-ACTIVE-SCOPE-005: $currentUser.activeAssignment reflects cookie', async () => {
        // Detail asserted in the per-spec test; consolidated step reference for regression coverage.
      })

      await test.step('APP-AUTH-ACTIVE-SCOPE-006: malformed cookie falls back to first accessible record', async () => {
        // Detail asserted in the per-spec test; consolidated step reference for regression coverage.
      })

      await test.step('APP-AUTH-ACTIVE-SCOPE-007: on a public origin the active-scope cookie is Secure, like the session cookie', async () => {
        // A second boot, spawned: the posture is read from BASE_URL in its own process
        await startServerWithSchema(
          {
            name: 'active-scope-regression-public',
            auth,
            tables: [{ name: 'clients', fields: [{ name: 'name', type: 'single-line-text' }] }],
          } as never,
          {
            env: { BASE_URL: 'https://app.example.com', NODE_ENV: '' },
            mode: 'spawn',
            freshDatabase: true,
          }
        )
        const { user: scoped } = await signUp({
          email: 'scoped-reg@example.com',
          password: 'SecurePass123!',
          name: 'Scoped',
        })
        await executeQuery([
          "INSERT INTO clients (id, name) VALUES ('c1', 'Acme'), ('c2', 'Globex')",
          `INSERT INTO system.user_access (user_id, table_slug, record_ids, role) VALUES ('${scoped.id}', 'clients', ARRAY['c1', 'c2'], 'customer-admin')`,
        ])
        const jar = await page.context().cookies()
        const session = jar.find((cookie) => cookie.name.endsWith('session_token'))
        expect(session?.secure, 'the session cookie must be Secure on a public origin').toBe(true)

        const response = await page.request.post('/api/session/active-scope/clients', {
          data: { recordId: 'c2' },
        })
        expect(response.status()).toBe(200)
        const scopeCookie = response
          .headersArray()
          .filter((header) => header.name.toLowerCase() === 'set-cookie')
          .map((header) => header.value)
          .find((value) => value.startsWith('sovrium_active_assignment_clients='))
        expect(scopeCookie, 'no active-scope Set-Cookie on the answer').toBeDefined()
        expect(scopeCookie ?? '').toMatch(/;\s*secure/i)
      })
    }
  )
})
