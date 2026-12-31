/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import { expectRefusedNaming } from '@/specs/helpers/unknown-name'
import type { ServerFixtures, SignInData } from '@/specs/fixtures/types'
import type { Page } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for Admin: Create user
 *
 * Source: specs/api/paths/auth/admin/create-user/post.json
 *
 * Test Organization:
 * 1. @spec tests - One per spec in schema (11 tests) - Exhaustive acceptance criteria
 * 2. @regression test - ONE optimized integration test - Efficient workflow validation
 *
 * Validation Approach:
 * - API response assertions (status codes, response schemas)
 * - Database state validation via API (no direct executeQuery for auth data)
 * - Authentication/authorization checks via auth fixtures
 *
 * Note: Admin tests require an admin user. Since there's no public API to create
 * the first admin, these tests assume admin features are properly configured.
 */

/** -016: a name the route does not know makes no account; the role she gives is the one kept. */
const expectUnknownNameMakesNoAccount = async (
  {
    page,
    signUp,
    signIn,
    adminListUsers,
  }: Pick<ServerFixtures, 'signUp' | 'signIn' | 'adminListUsers'> & { readonly page: Page },
  claire: SignInData
): Promise<void> => {
  const temp = {
    email: 'hugo.martin@clinique-saint-roch.example',
    password: 'Reception-12',
    name: 'Hugo Martin',
  }
  const create = (body: object) =>
    page.request.post('/api/auth/admin/create-user', { data: { ...temp, ...body } })

  // AND (control): a member asking with such a name is answered as if nothing existed
  await signUp({
    email: 'ines.garnier@clinique-saint-roch.example',
    password: 'Pharmacie-12',
    name: 'Inès Garnier',
  })
  expect((await create({ rol: 'viewer' })).status()).toBe(404)

  // WHEN: Claire opens a reader's account, the role under a name nobody knows
  await signIn({ email: claire.email, password: claire.password })
  for (const [name, body] of [
    ['rol', { rol: 'viewer' }],
    ['roles', { roles: ['viewer'] }],
    ['rol', { data: { rol: 'viewer' } }],
    ['baned', { role: 'viewer', data: { baned: true } }],
  ] as const) {
    // THEN: 400 naming it
    await expectRefusedNaming(await create(body), name)
  }

  // AND: no account was made
  const emailsOf = async () => (await adminListUsers()).users.map((user) => user.email)
  expect(await emailsOf()).not.toContain(temp.email)

  // WHEN: she gives the role where the route takes it, on the account or under data,
  // beside the confirmation the library reads and sets aside
  const beside = await create({ role: 'viewer', emailVerified: true })
  const under = await create({
    email: 'lea.brun@clinique-saint-roch.example',
    data: { role: 'viewer', emailVerified: true },
  })

  // THEN: both accounts are readers, and only the confirmation under data is kept
  expect(beside.status()).toBe(200)
  expect((await beside.json()).user).toMatchObject({ role: 'viewer', emailVerified: false })
  expect(under.status()).toBe(200)
  expect((await under.json()).user).toMatchObject({ role: 'viewer', emailVerified: true })
}

test.describe('US-USER-MGMT-ADMIN-USER-MANAGEMENT-001: Admin: Create user', () => {
  // ============================================================================
  // @spec tests - EXHAUSTIVE coverage of all acceptance criteria
  // ============================================================================

  test(
    'API-AUTH-ADMIN-CREATE-USER-001: should return 200 with user data',
    { tag: ['@spec', '@domain:user-mgmt'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: An authenticated admin user
      await startServerWithSchema(
        {
          name: 'test-app',
          auth: {
            strategies: [{ type: 'emailAndPassword' }],
          },
        },
        {
          adminBootstrap: {
            email: 'admin@example.com',
            password: 'AdminPass123!',
            name: 'Admin User',
          },
        }
      )

      await signIn({
        email: 'admin@example.com',
        password: 'AdminPass123!',
      })

      // WHEN: Admin creates a new user with valid data
      const response = await page.request.post('/api/auth/admin/create-user', {
        data: {
          email: 'newuser@example.com',
          name: 'New User',
          password: 'SecurePass123!',
        },
      })

      // THEN: Returns 200 OK with user data
      // Note: Better Auth returns 200 for successful creation, not 201
      expect(response.status()).toBe(200)

      const data = await response.json()
      expect(data).toHaveProperty('user')
      expect(data.user).toHaveProperty('email', 'newuser@example.com')
      expect(data.user).toHaveProperty('name', 'New User')
      // Password should not be exposed
      expect(data.user).not.toHaveProperty('password')
    }
  )

  test(
    'API-AUTH-ADMIN-CREATE-USER-002: should return 200 but a top-level emailVerified parameter is ignored',
    { tag: ['@spec', '@domain:user-mgmt'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: An authenticated admin user
      await startServerWithSchema(
        {
          name: 'test-app',
          auth: {
            strategies: [{ type: 'emailAndPassword' }],
          },
        },
        {
          adminBootstrap: {
            email: 'admin@example.com',
            password: 'AdminPass123!',
            name: 'Admin User',
          },
        }
      )

      await signIn({ email: 'admin@example.com', password: 'AdminPass123!' })

      // WHEN: Admin attempts to create user with emailVerified: true
      const response = await page.request.post('/api/auth/admin/create-user', {
        data: {
          email: 'verified@example.com',
          name: 'Verified User',
          password: 'SecurePass123!',
          emailVerified: true,
        },
      })

      // THEN: Returns 200 OK but emailVerified remains false
      //
      // WHY it is ignored: Better Auth's admin plugin validates the request
      // against its own `createUserBodySchema` (email, password, name, role,
      // data), and Zod strips unknown keys. A TOP-LEVEL `emailVerified` is
      // therefore gone before any Sovrium hook can even see it — which is why
      // it cannot be rejected with a 400 instead of silently dropped.
      //
      // This is NOT "the plugin does not support emailVerified". It does, via
      // the `data` extras bag — see API-AUTH-ADMIN-CREATE-USER-011 below.
      expect(response.status()).toBe(200)

      const data = await response.json()
      expect(data).toHaveProperty('user')
      expect(data.user).toHaveProperty('emailVerified', false)
    }
  )

  test(
    'API-AUTH-ADMIN-CREATE-USER-011: should honour emailVerified when nested under data',
    { tag: ['@spec', '@domain:user-mgmt'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: An authenticated admin user
      await startServerWithSchema(
        {
          name: 'test-app',
          auth: {
            strategies: [{ type: 'emailAndPassword' }],
          },
        },
        {
          adminBootstrap: {
            email: 'admin@example.com',
            password: 'AdminPass123!',
            name: 'Admin User',
          },
        }
      )

      await signIn({ email: 'admin@example.com', password: 'AdminPass123!' })

      // WHEN: Admin creates a user with emailVerified inside the `data` extras
      // bag, which the plugin's body schema declares as a passthrough record
      // and spreads into the user row
      const response = await page.request.post('/api/auth/admin/create-user', {
        data: {
          email: 'data-verified@example.com',
          name: 'Data Verified User',
          password: 'SecurePass123!',
          data: { emailVerified: true },
        },
      })

      // THEN: The user is created already verified — the supported way to
      // pre-verify an admin-created account, and the counterpart that makes
      // CREATE-USER-002 a statement about the top-level field only
      expect(response.status()).toBe(200)

      const data = await response.json()
      expect(data).toHaveProperty('user')
      expect(data.user).toHaveProperty('emailVerified', true)
    }
  )

  test(
    'API-AUTH-ADMIN-CREATE-USER-003: should return 400 Bad Request without required fields',
    { tag: ['@spec', '@domain:user-mgmt'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: An authenticated admin user
      await startServerWithSchema(
        {
          name: 'test-app',
          auth: {
            strategies: [{ type: 'emailAndPassword' }],
          },
        },
        {
          adminBootstrap: {
            email: 'admin@example.com',
            password: 'AdminPass123!',
            name: 'Admin User',
          },
        }
      )

      await signIn({ email: 'admin@example.com', password: 'AdminPass123!' })

      // WHEN: Admin submits request without required fields
      const response = await page.request.post('/api/auth/admin/create-user', {
        data: {},
      })

      // THEN: Returns 400 Bad Request with validation errors
      expect(response.status()).toBe(400)

      const data = await response.json()
      expect(data).toHaveProperty('message')
    }
  )

  test(
    'API-AUTH-ADMIN-CREATE-USER-004: should return 400 Bad Request with invalid email format',
    { tag: ['@spec', '@domain:user-mgmt'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: An authenticated admin user
      await startServerWithSchema(
        {
          name: 'test-app',
          auth: {
            strategies: [{ type: 'emailAndPassword' }],
          },
        },
        {
          adminBootstrap: {
            email: 'admin@example.com',
            password: 'AdminPass123!',
            name: 'Admin User',
          },
        }
      )

      await signIn({ email: 'admin@example.com', password: 'AdminPass123!' })

      // WHEN: Admin submits request with invalid email format
      const response = await page.request.post('/api/auth/admin/create-user', {
        data: {
          email: 'not-an-email',
          name: 'Test User',
          password: 'SecurePass123!',
        },
      })

      // THEN: Returns 400 Bad Request with validation error
      expect(response.status()).toBe(400)

      const data = await response.json()
      expect(data).toHaveProperty('message')
    }
  )

  test(
    'API-AUTH-ADMIN-CREATE-USER-005: should return 400 Bad Request with short password',
    { tag: ['@spec', '@domain:user-mgmt'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: An authenticated admin user
      await startServerWithSchema(
        {
          name: 'test-app',
          auth: {
            strategies: [{ type: 'emailAndPassword' }],
          },
        },
        {
          adminBootstrap: {
            email: 'admin@example.com',
            password: 'AdminPass123!',
            name: 'Admin User',
          },
        }
      )

      await signIn({ email: 'admin@example.com', password: 'AdminPass123!' })

      // WHEN: Admin submits request with password shorter than 8 characters
      const response = await page.request.post('/api/auth/admin/create-user', {
        data: {
          email: 'newuser@example.com',
          name: 'Test User',
          password: 'short',
        },
      })

      // THEN: Returns 400 Bad Request with validation error
      expect(response.status()).toBe(400)

      const data = await response.json()
      expect(data).toHaveProperty('message')
    }
  )

  test(
    'API-AUTH-ADMIN-CREATE-USER-006: should return 401 Unauthorized without authentication',
    { tag: ['@spec', '@domain:user-mgmt'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: A running server (no authenticated user)
      await startServerWithSchema({
        name: 'test-app',
        auth: {
          strategies: [{ type: 'emailAndPassword' }],
        },
      })

      // WHEN: Unauthenticated user attempts to create user
      const response = await page.request.post('/api/auth/admin/create-user', {
        data: {
          email: 'newuser@example.com',
          name: 'Test User',
          password: 'SecurePass123!',
        },
      })

      // THEN: Returns 401 Unauthorized
      expect(response.status()).toBe(401)
    }
  )

  test(
    'API-AUTH-ADMIN-CREATE-USER-007: should return 404 Not Found for non-admin user',
    { tag: ['@spec', '@domain:user-mgmt'] },
    async ({ page, startServerWithSchema, signUp }) => {
      // GIVEN: An authenticated regular user (non-admin)
      await startServerWithSchema({
        name: 'test-app',
        auth: {
          strategies: [{ type: 'emailAndPassword' }],
        },
      })

      await signUp({
        email: 'user@example.com',
        password: 'UserPass123!',
        name: 'Regular User',
      })

      // WHEN: Regular user attempts to create user
      const response = await page.request.post('/api/auth/admin/create-user', {
        data: {
          email: 'newuser@example.com',
          name: 'Test User',
          password: 'SecurePass123!',
        },
      })

      // THEN: Returns 404 Not Found (S1 anti-enumeration — hide admin endpoint from non-admin)
      expect(response.status()).toBe(404)
    }
  )

  test(
    'API-AUTH-ADMIN-CREATE-USER-008: should return 400 Bad Request for duplicate email',
    { tag: ['@spec', '@domain:user-mgmt'] },
    async ({ page, startServerWithSchema, signIn, signUp }) => {
      // GIVEN: An authenticated admin user and an existing user
      await startServerWithSchema(
        {
          name: 'test-app',
          auth: {
            strategies: [{ type: 'emailAndPassword' }],
          },
        },
        {
          adminBootstrap: {
            email: 'admin@example.com',
            password: 'AdminPass123!',
            name: 'Admin User',
          },
        }
      )

      // Create existing user before signing in as admin
      await signUp({
        email: 'existing@example.com',
        password: 'ExistingPass123!',
        name: 'Existing User',
      })

      // Sign in as admin after creating existing user
      await signIn({ email: 'admin@example.com', password: 'AdminPass123!' })

      // WHEN: Admin attempts to create user with existing email
      const response = await page.request.post('/api/auth/admin/create-user', {
        data: {
          email: 'existing@example.com',
          name: 'Another User',
          password: 'SecurePass123!',
        },
      })

      // THEN: Returns 400 Bad Request (PostgreSQL unique constraint violation)
      // Note: Better Auth converts database constraint errors to 400, not 409
      expect(response.status()).toBe(400)

      const data = await response.json()
      expect(data).toHaveProperty('message')
    }
  )

  test(
    'API-AUTH-ADMIN-CREATE-USER-009: should return 200 and store the name with its markup stripped',
    { tag: ['@spec', '@domain:user-mgmt'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: An authenticated admin user
      await startServerWithSchema(
        {
          name: 'test-app',
          auth: {
            strategies: [{ type: 'emailAndPassword' }],
          },
        },
        {
          adminBootstrap: {
            email: 'admin@example.com',
            password: 'AdminPass123!',
            name: 'Admin User',
          },
        }
      )

      await signIn({ email: 'admin@example.com', password: 'AdminPass123!' })

      // WHEN: Admin submits name with XSS payload
      const xssPayload = "<script>alert('xss')</script>Malicious"
      const response = await page.request.post('/api/auth/admin/create-user', {
        data: {
          email: 'xsstest@example.com',
          name: xssPayload,
          password: 'SecurePass123!',
        },
      })

      // THEN: Returns 200 OK and stores the name with its markup stripped
      // The display-name guard strips tags on EVERY write path that sets
      // auth.user.name — sign-up, account update, and both admin routes — so an
      // admin cannot plant a name a user would be refused at registration.
      // A stored name is plain text; the text content of the tag survives.
      expect(response.status()).toBe(200)

      const data = await response.json()
      expect(data).toHaveProperty('user')
      expect(data.user.name).toBe('Malicious')
      expect(data.user.name).not.toContain('<script')
    }
  )

  test(
    'API-AUTH-ADMIN-CREATE-USER-010: should return 200 with Unicode name preserved',
    { tag: ['@spec', '@domain:user-mgmt'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: An authenticated admin user
      await startServerWithSchema(
        {
          name: 'test-app',
          auth: {
            strategies: [{ type: 'emailAndPassword' }],
          },
        },
        {
          adminBootstrap: {
            email: 'admin@example.com',
            password: 'AdminPass123!',
            name: 'Admin User',
          },
        }
      )

      await signIn({ email: 'admin@example.com', password: 'AdminPass123!' })

      // WHEN: Admin creates user with Unicode characters in name
      const response = await page.request.post('/api/auth/admin/create-user', {
        data: {
          email: 'unicode@example.com',
          name: 'José García 日本語',
          password: 'SecurePass123!',
        },
      })

      // THEN: Returns 200 OK with Unicode name preserved
      // Note: Better Auth returns 200 for successful creation, not 201
      expect(response.status()).toBe(200)

      const data = await response.json()
      expect(data).toHaveProperty('user')
      expect(data.user.name).toBe('José García 日本語')
    }
  )

  // ============================================================================
  // @regression test - OPTIMIZED integration confidence check
  // ============================================================================

  test(
    "API-AUTH-ADMIN-CREATE-USER-012: an account's id is minted by the engine: an id supplied when an administrator creates an account is refused with 400, and no account is created",
    { tag: ['@spec', '@domain:user-mgmt'] },
    async ({ page, startServerWithSchema, signIn, executeQuery }) => {
      // GIVEN: the front-desk administrator of a clinic, signed in
      await startServerWithSchema(
        { name: 'clinic-desk', auth: { strategies: [{ type: 'emailAndPassword' }] } },
        {
          adminBootstrap: {
            email: 'margaux@clinique-saint-roch.example',
            password: 'FrontDesk-2026!',
            name: 'Margaux Lefèvre',
          },
        }
      )
      await signIn({ email: 'margaux@clinique-saint-roch.example', password: 'FrontDesk-2026!' })

      // WHEN: she creates an account whose extra data names an id
      const response = await page.request.post('/api/auth/admin/create-user', {
        data: {
          email: 'hugo.morel@clinique-saint-roch.example',
          name: 'Hugo Morel',
          password: 'Reception-Hugo-2026!',
          data: { id: 'reception-desk-7' },
        },
      })

      // THEN: the creation is refused, naming the id as the engine's to mint
      expect(response.status()).toBe(400)
      expect(await response.text()).toMatch(/\bid\b/)

      // AND: no account holds that id or that address
      const rows = await executeQuery('SELECT id FROM auth."user" WHERE id = $1 OR email = $2', [
        'reception-desk-7',
        'hugo.morel@clinique-saint-roch.example',
      ])
      expect(rows.rows).toHaveLength(0)

      // WHEN (control): the same account without an id
      const minted = await page.request.post('/api/auth/admin/create-user', {
        data: {
          email: 'hugo.morel@clinique-saint-roch.example',
          name: 'Hugo Morel',
          password: 'Reception-Hugo-2026!',
        },
      })

      // THEN: it is created, under an id the engine chose
      expect(minted.status()).toBe(200)
      const { user } = (await minted.json()) as { readonly user: { readonly id: string } }
      expect(user.id).not.toBe('reception-desk-7')
      expect(user.id.length).toBeGreaterThan(0)
    }
  )

  test(
    'API-AUTH-ADMIN-CREATE-USER-013: no account is ever created with an id the engine reserves for its own actor or for a signed-out visitor',
    { tag: ['@spec', '@domain:user-mgmt'] },
    async ({ page, startServerWithSchema, signIn, executeQuery }) => {
      // GIVEN: the front-desk administrator of a clinic, signed in
      await startServerWithSchema(
        { name: 'clinic-desk', auth: { strategies: [{ type: 'emailAndPassword' }] } },
        {
          adminBootstrap: {
            email: 'margaux@clinique-saint-roch.example',
            password: 'FrontDesk-2026!',
            name: 'Margaux Lefèvre',
          },
        }
      )
      await signIn({ email: 'margaux@clinique-saint-roch.example', password: 'FrontDesk-2026!' })

      for (const [reserved, email] of [
        ['system', 'nadia.roux@clinique-saint-roch.example'],
        ['guest', 'yanis.perrin@clinique-saint-roch.example'],
      ] as const) {
        // WHEN: an account is created with the reserved id in its extra data
        const response = await page.request.post('/api/auth/admin/create-user', {
          data: {
            email,
            name: 'Desk account',
            password: 'Desk-Account-2026!',
            data: { id: reserved },
          },
        })

        // THEN: it is refused, and no account holds the reserved id
        expect(response.status(), reserved).toBe(400)
        const rows = await executeQuery('SELECT id FROM auth."user" WHERE id = $1', [reserved])
        expect(rows.rows, reserved).toHaveLength(0)
      }
    }
  )

  test(
    'API-AUTH-ADMIN-CREATE-USER-014: at start, a stored account holding an id the engine reserves is named by its id in one warning line, its address never printed, and the server still starts',
    { tag: ['@spec', '@domain:user-mgmt'] },
    async ({ request, startServerWithSchema, executeQuery, serverOutput }) => {
      // GIVEN: a clinic app whose account table already holds a row under the
      //        engine's own actor id
      const app = {
        name: 'clinic-desk',
        auth: { strategies: [{ type: 'emailAndPassword' as const }] },
      }
      await startServerWithSchema(app)
      await executeQuery(
        `INSERT INTO auth."user" (id, name, email, email_verified, role, created_at, updated_at)
         VALUES ('system', 'Old desk', 'old.desk@clinique-saint-roch.example', false, 'member', now(), now())`
      )

      // WHEN: the server restarts on the same database
      await startServerWithSchema(app, { mode: 'spawn', stopPreviousFirst: true })

      // THEN: it starts (control: it answers), and one line names the reserved id
      expect((await request.get('/api/health')).status()).toBe(200)
      const lines = serverOutput().split('\n')
      expect(
        lines.filter((line) => /reserved/i.test(line) && line.includes('"system"'))
      ).toHaveLength(1)

      // AND: the account's address is never printed
      expect(serverOutput()).not.toContain('old.desk@clinique-saint-roch.example')
    }
  )

  // ── The app's own password policy binds an administrator too ─────────────
  //
  // `minPasswordLength` on the `emailAndPassword` strategy is the app's
  // password minimum. An administrator creating an account sets a password
  // like any other road, so the same minimum applies, not the built-in 8.
  // The default minimum (8) is API-AUTH-ADMIN-CREATE-USER-005.
  test(
    'API-AUTH-ADMIN-CREATE-USER-015: an admin creating a user is held to the minimum password length the app configures',
    { tag: ['@spec', '@domain:user-mgmt'] },
    async ({ page, startServerWithSchema, signIn, executeQuery }) => {
      // GIVEN: a clinic app whose password policy asks for at least 12 characters
      await startServerWithSchema(
        {
          name: 'clinic-desk',
          auth: {
            strategies: [{ type: 'emailAndPassword', minPasswordLength: 12 }],
          },
        },
        {
          adminBootstrap: {
            email: 'margaux@clinique-saint-roch.example',
            password: 'FrontDesk-2026!',
            name: 'Margaux Lefèvre',
          },
        }
      )
      await signIn({ email: 'margaux@clinique-saint-roch.example', password: 'FrontDesk-2026!' })

      // WHEN: Margaux creates Hugo's account with an 11-character password,
      //       long enough for the library default but short of the app's policy
      const refused = await page.request.post('/api/auth/admin/create-user', {
        data: {
          email: 'hugo.martin@clinique-saint-roch.example',
          name: 'Hugo Martin',
          password: 'Reception-1',
        },
      })

      // THEN: 400, the message naming the app's minimum, and no account is created
      expect(refused.status()).toBe(400)
      const refusal = (await refused.json()) as { message?: string }
      expect(refusal.message).toContain('at least 12 characters')
      const none = await executeQuery('SELECT id FROM auth."user" WHERE email = $1', [
        'hugo.martin@clinique-saint-roch.example',
      ])
      expect(none.rows).toHaveLength(0)

      // WHEN: she retries with a password of exactly 12 characters
      const created = await page.request.post('/api/auth/admin/create-user', {
        data: {
          email: 'hugo.martin@clinique-saint-roch.example',
          name: 'Hugo Martin',
          password: 'Reception-12',
        },
      })

      // THEN: the account is created
      expect(created.status()).toBe(200)
      const { user } = (await created.json()) as { user: { email: string } }
      expect(user.email).toBe('hugo.martin@clinique-saint-roch.example')

      // AND: Hugo signs in with the password she chose
      await signIn({ email: 'hugo.martin@clinique-saint-roch.example', password: 'Reception-12' })
    }
  )

  test(
    'API-AUTH-ADMIN-CREATE-USER-016: a creation holding a name the route does not know, beside the account or under data, is refused with 400 naming it and no account is made, while the role she gives and the names the sign-in library takes work as before',
    { tag: ['@spec', '@domain:user-mgmt'] },
    async ({ page, startServerWithSchema, signUp, signIn, adminListUsers }) => {
      // GIVEN: a clinic's planner whose accounts are members unless said otherwise
      const claire = {
        email: 'claire.roussel@clinique-saint-roch.example',
        password: 'Direction-12',
        name: 'Claire Roussel',
      }
      await startServerWithSchema(
        { name: 'clinic-planner', auth: { strategies: [{ type: 'emailAndPassword' }] } },
        { adminBootstrap: claire }
      )
      // WHEN: a request holds a name the route does not know
      // THEN: it is refused and changes nothing (in a helper, which the regression walks too)
      await expectUnknownNameMakesNoAccount({ page, signUp, signIn, adminListUsers }, claire)
    }
  )

  test(
    'API-AUTH-ADMIN-CREATE-USER-REGRESSION: admin can complete full create-user workflow',
    { tag: ['@regression', '@domain:user-mgmt'] },
    async ({
      page,
      request,
      startServerWithSchema,
      signUp,
      signIn,
      adminListUsers,
      executeQuery,
      serverOutput,
    }) => {
      // Setup: Start server with admin plugin enabled
      await startServerWithSchema(
        {
          name: 'test-app',
          auth: {
            strategies: [{ type: 'emailAndPassword' }],
          },
        },
        {
          adminBootstrap: {
            email: 'admin@example.com',
            password: 'AdminPass123!',
            name: 'Admin User',
          },
        }
      )

      await test.step('API-AUTH-ADMIN-CREATE-USER-006: Returns 401 without authentication', async () => {
        // WHEN: Unauthenticated user attempts to create user
        const response = await page.request.post('/api/auth/admin/create-user', {
          data: {
            email: 'newuser@example.com',
            name: 'Test User',
            password: 'SecurePass123!',
          },
        })

        // THEN: Returns 401 Unauthorized
        expect(response.status()).toBe(401)
      })

      // Setup: Create regular users (admin already created via adminBootstrap)
      await signUp({ email: 'user@example.com', password: 'UserPass123!', name: 'Regular User' })
      await signUp({
        email: 'existing@example.com',
        password: 'ExistingPass123!',
        name: 'Existing User',
      })

      await test.step('API-AUTH-ADMIN-CREATE-USER-007: Returns 404 for non-admin user', async () => {
        // GIVEN: An authenticated regular user (non-admin)
        await signIn({ email: 'user@example.com', password: 'UserPass123!' })

        // WHEN: Regular user attempts to create user
        const response = await page.request.post('/api/auth/admin/create-user', {
          data: {
            email: 'newuser@example.com',
            name: 'Test User',
            password: 'SecurePass123!',
          },
        })

        // THEN: Returns 404 Not Found (S1 anti-enumeration — hide admin endpoint from non-admin)
        expect(response.status()).toBe(404)
      })

      // Sign in as admin for remaining tests
      await signIn({ email: 'admin@example.com', password: 'AdminPass123!' })

      await test.step('API-AUTH-ADMIN-CREATE-USER-003: Returns 400 without required fields', async () => {
        // WHEN: Admin submits request without required fields
        const response = await page.request.post('/api/auth/admin/create-user', {
          data: {},
        })

        // THEN: Returns 400 Bad Request with validation errors
        expect(response.status()).toBe(400)

        const data = await response.json()
        expect(data).toHaveProperty('message')
      })

      await test.step('API-AUTH-ADMIN-CREATE-USER-004: Returns 400 with invalid email format', async () => {
        // WHEN: Admin submits request with invalid email format
        const response = await page.request.post('/api/auth/admin/create-user', {
          data: {
            email: 'not-an-email',
            name: 'Test User',
            password: 'SecurePass123!',
          },
        })

        // THEN: Returns 400 Bad Request with validation error
        expect(response.status()).toBe(400)

        const data = await response.json()
        expect(data).toHaveProperty('message')
      })

      await test.step('API-AUTH-ADMIN-CREATE-USER-005: Returns 400 with short password', async () => {
        // WHEN: Admin submits request with password shorter than 8 characters
        const response = await page.request.post('/api/auth/admin/create-user', {
          data: {
            email: 'newuser@example.com',
            name: 'Test User',
            password: 'short',
          },
        })

        // THEN: Returns 400 Bad Request with validation error
        expect(response.status()).toBe(400)

        const data = await response.json()
        expect(data).toHaveProperty('message')
      })

      await test.step('API-AUTH-ADMIN-CREATE-USER-008: Returns 400 for duplicate email', async () => {
        // WHEN: Admin attempts to create user with existing email
        const response = await page.request.post('/api/auth/admin/create-user', {
          data: {
            email: 'existing@example.com',
            name: 'Another User',
            password: 'SecurePass123!',
          },
        })

        // THEN: Returns 400 Bad Request (PostgreSQL unique constraint violation)
        // Note: Better Auth converts database constraint errors to 400, not 409
        expect(response.status()).toBe(400)

        const data = await response.json()
        expect(data).toHaveProperty('message')
      })

      await test.step('API-AUTH-ADMIN-CREATE-USER-001: Returns 200 with user data', async () => {
        // WHEN: Admin creates a new user with valid data
        const response = await page.request.post('/api/auth/admin/create-user', {
          data: {
            email: 'newuser@example.com',
            name: 'New User',
            password: 'SecurePass123!',
          },
        })

        // THEN: Returns 200 OK with user data
        // Note: Better Auth returns 200 for successful creation, not 201
        expect(response.status()).toBe(200)

        const data = await response.json()
        expect(data).toHaveProperty('user')
        expect(data.user).toHaveProperty('email', 'newuser@example.com')
        expect(data.user).toHaveProperty('name', 'New User')
        // Password should not be exposed
        expect(data.user).not.toHaveProperty('password')
      })

      await test.step('API-AUTH-ADMIN-CREATE-USER-002: Returns 200 but a top-level emailVerified is ignored', async () => {
        // WHEN: Admin attempts to create user with a TOP-LEVEL emailVerified
        const response = await page.request.post('/api/auth/admin/create-user', {
          data: {
            email: 'verified@example.com',
            name: 'Verified User',
            password: 'SecurePass123!',
            emailVerified: true,
          },
        })

        // THEN: Returns 200 OK but emailVerified remains false — Better Auth's
        // own body schema strips the unknown top-level key before any Sovrium
        // hook runs, so it is dropped rather than rejected. The plugin DOES
        // support the flag via the `data` extras bag (CREATE-USER-011).
        expect(response.status()).toBe(200)

        const data = await response.json()
        expect(data).toHaveProperty('user')
        expect(data.user).toHaveProperty('emailVerified', false)
      })

      await test.step('API-AUTH-ADMIN-CREATE-USER-011: Returns 200 with emailVerified honoured under data', async () => {
        // WHEN: The same flag is nested in the `data` extras bag
        const response = await page.request.post('/api/auth/admin/create-user', {
          data: {
            email: 'data-verified@example.com',
            name: 'Data Verified User',
            password: 'SecurePass123!',
            data: { emailVerified: true },
          },
        })

        // THEN: The account is created already verified
        expect(response.status()).toBe(200)

        const data = await response.json()
        expect(data).toHaveProperty('user')
        expect(data.user).toHaveProperty('emailVerified', true)
      })

      await test.step('API-AUTH-ADMIN-CREATE-USER-009: Returns 200 and stores the name with its markup stripped', async () => {
        // WHEN: Admin submits name with XSS payload
        const xssPayload = "<script>alert('xss')</script>Malicious"
        const response = await page.request.post('/api/auth/admin/create-user', {
          data: {
            email: 'xsstest@example.com',
            name: xssPayload,
            password: 'SecurePass123!',
          },
        })

        // THEN: Returns 200 OK and stores the name with its markup stripped
        expect(response.status()).toBe(200)

        const data = await response.json()
        expect(data).toHaveProperty('user')
        expect(data.user.name).toBe('Malicious')
        expect(data.user.name).not.toContain('<script')
      })

      await test.step('API-AUTH-ADMIN-CREATE-USER-010: Returns 200 with Unicode name preserved', async () => {
        // WHEN: Admin creates user with Unicode characters in name
        const response = await page.request.post('/api/auth/admin/create-user', {
          data: {
            email: 'unicode@example.com',
            name: 'José García 日本語',
            password: 'SecurePass123!',
          },
        })

        // THEN: Returns 200 OK with Unicode name preserved
        // Note: Better Auth returns 200 for successful creation, not 201
        expect(response.status()).toBe(200)

        const data = await response.json()
        expect(data).toHaveProperty('user')
        expect(data.user.name).toBe('José García 日本語')
      })

      // Reboot on a fresh database: the steps above spent the creation rate limit.
      // This half runs under a 12-character password minimum (step 015).
      await startServerWithSchema(
        {
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword', minPasswordLength: 12 }] },
        },
        {
          freshDatabase: true,
          adminBootstrap: {
            email: 'admin@example.com',
            password: 'AdminPass123!',
            name: 'Admin User',
          },
        }
      )
      await signIn({ email: 'admin@example.com', password: 'AdminPass123!' })

      await test.step('API-AUTH-ADMIN-CREATE-USER-012: Refuses an id supplied in data with 400 and creates no account', async () => {
        // WHEN: Admin creates an account whose extra data names an id
        const response = await page.request.post('/api/auth/admin/create-user', {
          data: {
            email: 'hugo.morel@example.com',
            name: 'Hugo Morel',
            password: 'Reception-Hugo-2026!',
            data: { id: 'reception-desk-7' },
          },
        })

        // THEN: Refused, naming the id; no account holds that id or that address
        expect(response.status()).toBe(400)
        expect(await response.text()).toMatch(/\bid\b/)
        const rows = await executeQuery('SELECT id FROM auth."user" WHERE id = $1 OR email = $2', [
          'reception-desk-7',
          'hugo.morel@example.com',
        ])
        expect(rows.rows).toHaveLength(0)

        // AND (control): the same account without an id is created under an engine id
        const minted = await page.request.post('/api/auth/admin/create-user', {
          data: {
            email: 'hugo.morel@example.com',
            name: 'Hugo Morel',
            password: 'Reception-Hugo-2026!',
          },
        })
        expect(minted.status()).toBe(200)
        const { user } = (await minted.json()) as { readonly user: { readonly id: string } }
        expect(user.id).not.toBe('reception-desk-7')
        expect(user.id.length).toBeGreaterThan(0)
      })

      await test.step('API-AUTH-ADMIN-CREATE-USER-013: Refuses an id the engine reserves', async () => {
        for (const [reserved, email] of [
          ['system', 'nadia.roux@example.com'],
          ['guest', 'yanis.perrin@example.com'],
        ] as const) {
          // WHEN: An account is created with the reserved id in its extra data
          const response = await page.request.post('/api/auth/admin/create-user', {
            data: {
              email,
              name: 'Desk account',
              password: 'Desk-Account-2026!',
              data: { id: reserved },
            },
          })

          // THEN: Refused, and no account holds the reserved id
          expect(response.status(), reserved).toBe(400)
          const rows = await executeQuery('SELECT id FROM auth."user" WHERE id = $1', [reserved])
          expect(rows.rows, reserved).toHaveLength(0)
        }
      })

      await test.step('API-AUTH-ADMIN-CREATE-USER-015: Holds the administrator to the app-configured password minimum', async () => {
        // WHEN: Admin creates an account with an 11-character password under a 12-character minimum
        const refused = await page.request.post('/api/auth/admin/create-user', {
          data: {
            email: 'hugo.martin@example.com',
            name: 'Hugo Martin',
            password: 'Reception-1',
          },
        })

        // THEN: 400 naming the minimum, and no account is created
        expect(refused.status()).toBe(400)
        const refusal = (await refused.json()) as { message?: string }
        expect(refusal.message).toContain('at least 12 characters')
        const none = await executeQuery('SELECT id FROM auth."user" WHERE email = $1', [
          'hugo.martin@example.com',
        ])
        expect(none.rows).toHaveLength(0)

        // WHEN: The admin retries with exactly 12 characters
        const created = await page.request.post('/api/auth/admin/create-user', {
          data: {
            email: 'hugo.martin@example.com',
            name: 'Hugo Martin',
            password: 'Reception-12',
          },
        })

        // THEN: The account is created
        expect(created.status()).toBe(200)
      })

      await test.step('API-AUTH-ADMIN-CREATE-USER-016: Refuses a name the route does not know with 400 and creates no account', async () => {
        // The admin limiter allows 10 requests in a sliding second: let the steps above leave it
        await page.waitForTimeout(1100)
        await expectUnknownNameMakesNoAccount(
          { page, signUp, signIn, adminListUsers },
          { email: 'admin@example.com', password: 'AdminPass123!' }
        )
      })

      await test.step('API-AUTH-ADMIN-CREATE-USER-014: Names a stored reserved id at start, never its address, and still starts', async () => {
        // GIVEN: A row already stored under the engine's own actor id
        await executeQuery(
          `INSERT INTO auth."user" (id, name, email, email_verified, role, created_at, updated_at)
           VALUES ('system', 'Old desk', 'old.desk@example.com', false, 'member', now(), now())`
        )

        // WHEN: The server restarts on the same database
        await startServerWithSchema(
          {
            name: 'test-app',
            auth: { strategies: [{ type: 'emailAndPassword', minPasswordLength: 12 }] },
          },
          { mode: 'spawn', stopPreviousFirst: true }
        )

        // THEN: It answers, one line names the reserved id, and the address is never printed
        expect((await request.get('/api/health')).status()).toBe(200)
        const lines = serverOutput().split('\n')
        expect(
          lines.filter((line) => /reserved/i.test(line) && line.includes('"system"'))
        ).toHaveLength(1)
        expect(serverOutput()).not.toContain('old.desk@example.com')
      })
    }
  )
})
