/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { decodeOrThrow } from '@/domain/kernel/config-parsing/decode'
import { auditLogListResponseSchema } from '@/domain/models/api/admin/audit-log/entry'
import { test, expect } from '@/specs/fixtures'
import { TEST_INTERNAL_SCHEDULER_TOKEN } from '@/specs/fixtures/test-constants'
import { expectRefusedNaming } from '@/specs/helpers/unknown-name'
import type { ExecuteQueryFn, ServerFixtures } from '@/specs/fixtures/types'
import type { APIRequestContext } from '@playwright/test'

/**
 * The audit-log entries recorded for role changes, read the way an operator
 * reads them: through `GET /api/admin/audit-log`, narrowed by action on the
 * server. Nothing is filtered in JavaScript, so an entry that was never written
 * cannot be conjured by the read.
 */
const readRoleChangeEntries = async (request: APIRequestContext) => {
  const response = await request.get('/api/admin/audit-log?action=user.role.changed')
  expect(response.status()).toBe(200)
  return decodeOrThrow(auditLogListResponseSchema)(await response.json()).items
}

/** The stored role of one account, read from the column every door writes. */
const storedRole = async (
  executeQuery: ExecuteQueryFn,
  userId: string
): Promise<string | undefined> =>
  (await executeQuery(`SELECT role FROM auth."user" WHERE id = $1`, [userId])).rows[0]?.role

/**
 * E2E Tests for Admin: Set user role
 *
 * Source: specs/api/paths/auth/admin/set-role/post.json
 *
 * Test Organization:
 * 1. @spec tests - One per spec in schema (27 tests) - Exhaustive acceptance criteria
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

/** -028: an update-user holding a name the route does not know changes nothing; data.role still lowers. */
const expectUnknownNameChangesNobody = async (
  admin: APIRequestContext,
  adminListUsers: ServerFixtures['adminListUsers']
): Promise<void> => {
  const opened = await admin.post('/api/auth/admin/create-user', {
    data: { email: 'eli@example.com', password: 'EliPass123!', name: 'Eli', role: 'admin' },
  })
  const { id: userId } = ((await opened.json()) as { user: { id: string } }).user
  const update = (body: object) =>
    admin.post('/api/auth/admin/update-user', { data: { userId, ...body } })
  const eli = async () => (await adminListUsers()).users.find((user) => user.id === userId)

  // WHEN: Odile makes him a reader, the role under a name or in a place the route does not know
  for (const [name, body] of [
    ['rol', { data: { rol: 'viewer' } }],
    ['roles', { data: { name: 'Eli Santos', roles: ['viewer'] } }],
    ['role', { role: 'viewer', data: { name: 'Eli Santos' } }],
  ] as const) {
    // THEN: 400 naming it, and nothing of the update is made
    await expectRefusedNaming(await update(body), name)
    expect(await eli()).toMatchObject({ name: 'Eli', role: 'admin' })
  }

  // WHEN: she gives the role under data, beside other names an account has
  const lowered = await update({
    data: { role: 'viewer', name: 'Eli Santos', emailVerified: true },
  })

  // THEN: Eli is a reader
  expect(lowered.status()).toBe(200)
  expect(await eli()).toMatchObject({ name: 'Eli Santos', role: 'viewer', emailVerified: true })
}

test.describe('US-USER-MGMT-ADMIN-USER-MANAGEMENT-004: Admin: Set user role', () => {
  // ============================================================================
  // @spec tests - EXHAUSTIVE coverage of all acceptance criteria
  // ============================================================================

  test(
    'API-AUTH-ADMIN-SET-ROLE-001: should return 200 OK with updated user data',
    { tag: ['@spec', '@domain:user-mgmt'] },
    async ({ page, startServerWithSchema, signUp, signIn, adminSetRole, adminListUsers }) => {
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

      // Create target user
      const target = await signUp({
        email: 'target@example.com',
        password: 'TargetPass123!',
        name: 'Target User',
      })

      // Sign in as admin
      await signIn({ email: 'admin@example.com', password: 'AdminPass123!' })

      // Move the target OFF the default role first. `member` is what signUp
      // already assigns, so asserting `member` after the call would be
      // satisfied by a handler that persisted nothing — the read-back would be
      // reading the value the row started with. The transition has to be
      // observable for the read-back to mean anything.
      await adminSetRole(target.user.id, 'viewer')
      const seeded = await adminListUsers()
      expect(seeded.users.find((u) => u.id === target.user.id)?.role).toBe('viewer')

      // WHEN: Admin updates user role to member
      const response = await page.request.post('/api/auth/admin/set-role', {
        data: {
          userId: target.user.id,
          role: 'member',
        },
      })

      // THEN: Returns 200 OK with updated user data
      expect(response.status()).toBe(200)

      const data = await response.json()
      expect(data).toHaveProperty('user')
      expect(data.user).toHaveProperty('role', 'member')

      // AND: the role is READ BACK from the server, not taken from the echo.
      // `data.user.role` is the value this test just sent; an endpoint that
      // returned `{user: {...user, role: req.body.role}}` without persisting
      // the UPDATE would satisfy the assertion above.
      const { users } = await adminListUsers()
      expect(users.find((u) => u.id === target.user.id)?.role).toBe('member')
    }
  )

  test(
    'API-AUTH-ADMIN-SET-ROLE-002: should return 404 for non-admin caller (even with missing fields)',
    { tag: ['@spec', '@domain:user-mgmt'] },
    async ({ page, startServerWithSchema, signUp }) => {
      // GIVEN: A regular (non-admin) authenticated user — no admin bootstrap, so
      // the first signed-up user is NOT elevated to admin.
      await startServerWithSchema({
        name: 'test-app',
        auth: {
          strategies: [{ type: 'emailAndPassword' }],
        },
      })

      await signUp({ email: 'user@example.com', password: 'UserPass123!', name: 'Regular User' })

      // WHEN: A non-admin caller hits the admin set-role endpoint (with an empty body)
      const response = await page.request.post('/api/auth/admin/set-role', {
        data: {},
      })

      // THEN: Returns 404 Not Found — the admin endpoint is invisible to
      // non-admin callers (S1 anti-enumeration). Authorization is checked BEFORE
      // body validation, so a missing-fields 400 is never reached; there is no
      // resource to enumerate, so the platform returns 404 (not 403, not 400).
      expect(response.status()).toBe(404)
    }
  )

  test(
    'API-AUTH-ADMIN-SET-ROLE-003: should return 400 for a role the app does not declare',
    { tag: ['@spec', '@domain:user-mgmt'] },
    async ({ page, startServerWithSchema, signUp, signIn }) => {
      // GIVEN: An authenticated admin user and an app declaring no custom roles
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

      const target = await signUp({
        email: 'target@example.com',
        password: 'TargetPass123!',
        name: 'Target User',
      })

      // Sign in as admin
      await signIn({ email: 'admin@example.com', password: 'AdminPass123!' })

      // WHEN: Admin submits a role value that is neither built-in, admin-tier,
      // nor declared in auth.roles
      const response = await page.request.post('/api/auth/admin/set-role', {
        data: {
          userId: target.user.id,
          role: 'superadmin',
        },
      })

      // THEN: Rejected with 400 at the write boundary. Better Auth would store
      // any string verbatim, producing a user who matches no permission rule
      // while reading as privileged to a human auditor. The message names the
      // rejected role — the caller is already a verified admin, so listing the
      // valid roles discloses nothing they cannot read from /admin/list-users.
      // Asserted EXACTLY: a 404 here would mean the caller was never admin.
      expect(response.status()).toBe(400)

      const data = await response.json()
      expect(data.message).toContain("Role 'superadmin' is not assignable")

      // AND: the role was not written — the target keeps its previous role
      const listed = await page.request.get('/api/auth/admin/list-users?limit=100')
      expect(listed.status()).toBe(200)
      const users = (await listed.json()).users as { id: string; role?: string }[]
      expect(users.find((u) => u.id === target.user.id)?.role).not.toBe('superadmin')
    }
  )

  test(
    'API-AUTH-ADMIN-SET-ROLE-009: should return 200 for a role declared in auth.roles',
    { tag: ['@spec', '@domain:user-mgmt'] },
    async ({ page, startServerWithSchema, signUp, signIn, adminListUsers }) => {
      // GIVEN: An app that declares a custom `editor` role
      await startServerWithSchema(
        {
          name: 'test-app',
          auth: {
            strategies: [{ type: 'emailAndPassword' }],
            roles: [
              { name: 'engineer', description: 'Unrestricted operator', level: 80 },
              { name: 'editor', description: 'Can edit content', level: 30 },
            ],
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

      const target = await signUp({
        email: 'target@example.com',
        password: 'TargetPass123!',
        name: 'Target User',
      })

      await signIn({ email: 'admin@example.com', password: 'AdminPass123!' })

      // WHEN: Admin assigns the app-declared custom role
      const response = await page.request.post('/api/auth/admin/set-role', {
        data: { userId: target.user.id, role: 'editor' },
      })

      // THEN: Accepted. Without this case, an implementation that rejected
      // EVERY role would still satisfy the 400 above.
      expect(response.status()).toBe(200)
      const data = await response.json()
      expect(data.user).toHaveProperty('role', 'editor')

      // AND: the custom role actually persisted. The echo above is the request
      // value coming back; only the read-back distinguishes "accepted and
      // stored" from "accepted and dropped".
      const { users } = await adminListUsers()
      expect(users.find((u) => u.id === target.user.id)?.role).toBe('editor')
    }
  )

  test(
    'API-AUTH-ADMIN-SET-ROLE-010: should return 200 for the admin-tier role names',
    { tag: ['@spec', '@domain:user-mgmt'] },
    async ({ page, startServerWithSchema, signUp, signIn, adminListUsers }) => {
      // GIVEN: An authenticated admin and an app declaring no custom roles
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

      const target = await signUp({
        email: 'target@example.com',
        password: 'TargetPass123!',
        name: 'Target User',
      })

      await signIn({ email: 'admin@example.com', password: 'AdminPass123!' })

      // WHEN/THEN: `operator` and `admin-editor` are provisioned per-user at
      // runtime (the role name IS the dashboard tier) and are therefore absent
      // from BUILT_IN_ROLES and from any config file. They must stay assignable
      // — the admin API is the only way to grant them.
      for (const role of ['operator', 'admin-editor', 'admin-viewer']) {
        const response = await page.request.post('/api/auth/admin/set-role', {
          data: { userId: target.user.id, role },
        })

        expect(response.status()).toBe(200)
        const data = await response.json()
        expect(data.user).toHaveProperty('role', role)

        // AND: read back, so a handler that accepted every admin-tier name and
        // persisted none would fail here. This matters more for these three
        // than for the built-ins: they are provisioned at runtime and have no
        // config-file declaration to fall back on.
        const { users } = await adminListUsers()
        expect(users.find((u) => u.id === target.user.id)?.role).toBe(role)
      }
    }
  )

  test(
    'API-AUTH-ADMIN-SET-ROLE-011: should return 409 when demoting the last remaining admin',
    { tag: ['@spec', '@domain:user-mgmt'] },
    async ({ page, startServerWithSchema, signIn, adminListUsers }) => {
      // GIVEN: An app with exactly one admin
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

      const { users } = await adminListUsers()
      const admin = users.find((u) => u.email === 'admin@example.com')
      expect(admin).toBeDefined()

      // WHEN: The sole admin demotes itself to member
      const response = await page.request.post('/api/auth/admin/set-role', {
        data: { userId: String(admin?.id), role: 'member' },
      })

      // THEN: Refused with 409 — the app would otherwise have no one able to
      // reach /api/auth/admin/* and no way to promote a replacement.
      expect(response.status()).toBe(409)
      const data = await response.json()
      expect(data.message).toContain('Cannot remove the last remaining admin')

      // AND: the admin is still an admin — a subsequent admin-only call works,
      // which is the observable proof the demotion did not partially apply.
      const stillAdmin = await page.request.get('/api/auth/admin/list-users?limit=100')
      expect(stillAdmin.status()).toBe(200)
    }
  )

  test(
    'API-AUTH-ADMIN-SET-ROLE-012: should return 200 when demoting an admin while another admin remains',
    { tag: ['@spec', '@domain:user-mgmt'] },
    async ({ page, startServerWithSchema, signUp, signIn, adminSetRole, adminListUsers }) => {
      // GIVEN: An app with TWO admins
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

      const second = await signUp({
        email: 'second@example.com',
        password: 'SecondPass123!',
        name: 'Second Admin',
      })

      await signIn({ email: 'admin@example.com', password: 'AdminPass123!' })
      await adminSetRole(second.user.id, 'admin')

      const { users } = await adminListUsers()
      const admins = users.filter((u) => u.role === 'admin')
      expect(admins).toHaveLength(2)

      // WHEN: One of the two admins is demoted
      const response = await page.request.post('/api/auth/admin/set-role', {
        data: { userId: second.user.id, role: 'member' },
      })

      // THEN: Allowed. This is the positive control for the 409 above — an
      // implementation that always returned 409 would pass -011 alone.
      expect(response.status()).toBe(200)
      const data = await response.json()
      expect(data.user).toHaveProperty('role', 'member')
    }
  )

  test(
    'API-AUTH-ADMIN-SET-ROLE-013: should return 409 when the only other admin is banned',
    { tag: ['@spec', '@domain:user-mgmt'] },
    async ({ page, startServerWithSchema, signUp, signIn, adminSetRole, adminListUsers }) => {
      // GIVEN: Two admins, one of whom has been banned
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

      const second = await signUp({
        email: 'banned-admin@example.com',
        password: 'SecondPass123!',
        name: 'Banned Admin',
      })

      await signIn({ email: 'admin@example.com', password: 'AdminPass123!' })
      await adminSetRole(second.user.id, 'admin')

      const banned = await page.request.post('/api/auth/admin/ban-user', {
        data: { userId: second.user.id },
      })
      expect(banned.status()).toBe(200)

      const { users } = await adminListUsers()
      const admin = users.find((u) => u.email === 'admin@example.com')

      // WHEN: The remaining sign-in-capable admin demotes itself
      const response = await page.request.post('/api/auth/admin/set-role', {
        data: { userId: String(admin?.id), role: 'member' },
      })

      // THEN: Refused with 409. A banned admin still carries role='admin' but
      // cannot sign in, so counting it would permit exactly the lockout this
      // guard exists to prevent: ban the other admin, then demote yourself.
      // This case is the ONLY one that fails if the count forgets to exclude
      // banned rows — -011 and -012 both stay green with a naive count.
      expect(response.status()).toBe(409)
      const data = await response.json()
      expect(data.message).toContain('Cannot remove the last remaining admin')
    }
  )

  test(
    'API-AUTH-ADMIN-SET-ROLE-014: should return 409 when demoting the last admin on SQLite',
    { tag: ['@spec', '@domain:user-mgmt'] },
    async ({ page, startServerWithSchema, signIn, adminListUsers }) => {
      // GIVEN: The same single-admin app running on the SQLite engine. The
      // lockout guard is the only SQL-backed piece of this feature, and the
      // `or(isNull(banned), eq(banned, false))` predicate is dialect-sensitive
      // (SQLite stores booleans as integers), so it is mirrored here.
      await startServerWithSchema(
        {
          name: 'test-app',
          auth: {
            strategies: [{ type: 'emailAndPassword' }],
          },
        },
        {
          databaseEngine: 'sqlite',
          adminBootstrap: {
            email: 'admin@example.com',
            password: 'AdminPass123!',
            name: 'Admin User',
          },
        }
      )

      await signIn({ email: 'admin@example.com', password: 'AdminPass123!' })

      const { users } = await adminListUsers()
      const admin = users.find((u) => u.email === 'admin@example.com')
      expect(admin).toBeDefined()

      // WHEN: The sole admin demotes itself
      const response = await page.request.post('/api/auth/admin/set-role', {
        data: { userId: String(admin?.id), role: 'member' },
      })

      // THEN: Refused with 409, identically to PostgreSQL
      expect(response.status()).toBe(409)
      const data = await response.json()
      expect(data.message).toContain('Cannot remove the last remaining admin')
    }
  )

  test(
    'API-AUTH-ADMIN-SET-ROLE-004: should return 401 Unauthorized without authentication',
    { tag: ['@spec', '@domain:user-mgmt'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: A running server (no authenticated user)
      await startServerWithSchema({
        name: 'test-app',
        auth: {
          strategies: [{ type: 'emailAndPassword' }],
        },
      })

      // WHEN: Unauthenticated user attempts to set role
      const response = await page.request.post('/api/auth/admin/set-role', {
        data: {
          userId: '2',
          role: 'member',
        },
      })

      // THEN: Returns 401 Unauthorized
      expect(response.status()).toBe(401)
    }
  )

  test(
    'API-AUTH-ADMIN-SET-ROLE-005: should return 404 Not Found for non-admin user',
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
      await signUp({
        email: 'target@example.com',
        password: 'TargetPass123!',
        name: 'Target User',
      })

      // WHEN: Regular user attempts to set another user's role
      const response = await page.request.post('/api/auth/admin/set-role', {
        data: {
          userId: '2',
          role: 'admin',
        },
      })

      // THEN: Returns 404 Not Found (S1 anti-enumeration — hide admin endpoint from non-admin)
      expect(response.status()).toBe(404)
    }
  )

  test(
    'API-AUTH-ADMIN-SET-ROLE-006: should return 404 for non-existent user (anti-enumeration)',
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

      // Sign in as admin
      await signIn({ email: 'admin@example.com', password: 'AdminPass123!' })

      // WHEN: Admin attempts to set role for non-existent user
      const response = await page.request.post('/api/auth/admin/set-role', {
        data: {
          userId: 'non-existent-uuid-12345',
          role: 'member',
        },
      })

      // THEN: Returns 404 — Better Auth 1.6.19 added a user-existence check to the admin
      // set-role endpoint, which matches Sovrium's S1 anti-enumeration 404 convention
      expect(response.status()).toBe(404)
    }
  )

  test(
    'API-AUTH-ADMIN-SET-ROLE-007: should return 200 OK and user gains admin privileges',
    { tag: ['@spec', '@domain:user-mgmt'] },
    async ({ page, startServerWithSchema, signUp, signIn, signOut }) => {
      // GIVEN: An authenticated admin user and a member user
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

      const promotee = await signUp({
        email: 'promotee@example.com',
        password: 'PromoteePass123!',
        name: 'Future Admin',
      })

      // Sign in as admin
      await signIn({ email: 'admin@example.com', password: 'AdminPass123!' })

      // WHEN: Admin promotes member to admin role
      const response = await page.request.post('/api/auth/admin/set-role', {
        data: {
          userId: promotee.user.id,
          role: 'admin',
        },
      })

      // THEN: Returns 200 OK
      expect(response.status()).toBe(200)

      const data = await response.json()
      expect(data).toHaveProperty('user')
      expect(data.user).toHaveProperty('role', 'admin')

      // AND — the half the title actually claims — the promotee EXERCISES an
      // admin privilege. Reading the role back would prove persistence; signing
      // in as them and calling an admin-only endpoint proves the promotion is
      // load-bearing at the authorization gate, which is what "gains admin
      // privileges" means.
      await signOut()
      await signIn({ email: 'promotee@example.com', password: 'PromoteePass123!' })
      const asPromotee = await page.request.get('/api/auth/admin/list-users?limit=100')
      expect(asPromotee.status()).toBe(200)
    }
  )

  test(
    'API-AUTH-ADMIN-SET-ROLE-008: should return 200 OK when setting same role (idempotent)',
    { tag: ['@spec', '@domain:user-mgmt'] },
    async ({ page, startServerWithSchema, signUp, signIn, adminListUsers }) => {
      // GIVEN: An authenticated admin user and a member user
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

      const target = await signUp({
        email: 'target@example.com',
        password: 'TargetPass123!',
        name: 'Target User',
      })

      // Sign in as admin
      await signIn({ email: 'admin@example.com', password: 'AdminPass123!' })

      // Seed a role that is NOT the one under test, for the same reason as
      // -001: `member` is signUp's default, so an idempotence check that
      // starts from `member` cannot tell a persisted write from a no-op.
      await page.request.post('/api/auth/admin/set-role', {
        data: { userId: target.user.id, role: 'viewer' },
      })

      // Positive control on the seed: prove the seeding write itself lands.
      // Without it, a handler that persisted NOTHING would leave the target on
      // signUp's default `member` and the final read-back would still read
      // `member` — the same trap the seed exists to avoid.
      const seeded = await adminListUsers()
      expect(seeded.users.find((u) => u.id === target.user.id)?.role).toBe('viewer')

      // First set role to member
      await page.request.post('/api/auth/admin/set-role', {
        data: { userId: target.user.id, role: 'member' },
      })

      // WHEN: Admin sets user role to their current role (no change)
      const response = await page.request.post('/api/auth/admin/set-role', {
        data: {
          userId: target.user.id,
          role: 'member',
        },
      })

      // THEN: Returns 200 OK (idempotent operation)
      expect(response.status()).toBe(200)

      const data = await response.json()
      expect(data).toHaveProperty('user')
      expect(data.user).toHaveProperty('role', 'member')

      // AND: the stored role is STILL member. Idempotence is a claim about the
      // stored state after the second call, so the response echo cannot carry
      // it — a handler that cleared the role on a no-change write would echo
      // `member` back and pass.
      const { users } = await adminListUsers()
      expect(users.find((u) => u.id === target.user.id)?.role).toBe('member')
    }
  )

  // ============================================================================
  // The second role-write door: PATCH /api/auth/admin/users/:id
  //
  // This route is Sovrium's own Hono handler, mounted AHEAD of Better Auth. It
  // is an alias of `/admin/set-role`: it parses its body and keeps its own
  // response envelope, then hands the write to Better Auth's `setRole` with the
  // caller's headers — so the `before` hook that closes the vocabulary and
  // guards the last admin runs on it too, and its refusals are mapped onto this
  // route's `400` / `409` / `404`. The rules below are the same rules, asserted
  // on this door, so a handler that stopped delegating would be caught here.
  // ============================================================================

  test(
    'API-AUTH-ADMIN-SET-ROLE-015: should refuse an undeclared role on the user update route with a 400 naming the role field and write nothing',
    { tag: ['@spec', '@domain:user-mgmt'] },
    async ({ page, startServerWithSchema, signUp, signIn, adminSetRole, adminListUsers }) => {
      // GIVEN: An app declaring one custom role, an admin, and a target user
      // moved off the default role so an unchanged read-back is observable
      await startServerWithSchema(
        {
          name: 'test-app',
          auth: {
            strategies: [{ type: 'emailAndPassword' }],
            roles: [
              { name: 'engineer', description: 'Unrestricted operator', level: 80 },
              { name: 'editor', description: 'Can edit content', level: 30 },
            ],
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
      const target = await signUp({
        email: 'target@example.com',
        password: 'TargetPass123!',
        name: 'Target User',
      })
      await signIn({ email: 'admin@example.com', password: 'AdminPass123!' })
      await adminSetRole(target.user.id, 'viewer')

      // WHEN: The admin writes a role that is neither built-in, admin-tier,
      // nor declared in auth.roles, through the user update route
      const response = await page.request.patch(`/api/auth/admin/users/${target.user.id}`, {
        data: { role: 'superadmin' },
      })

      // THEN: 400 with the canonical validation envelope naming the `role`
      // field — the same refusal the set-role endpoint gives for the same value
      expect(response.status()).toBe(400)
      const body = await response.json()
      expect(body.success).toBe(false)
      expect(body.code).toBe('VALIDATION_ERROR')
      expect(body.errors).toEqual([
        expect.objectContaining({
          field: 'role',
          message: expect.stringContaining("Role 'superadmin' is not assignable"),
        }),
      ])

      // AND: nothing was written — the target still holds the role it had.
      // The route sets no session cookie, so this read-back runs as the admin.
      const { users } = await adminListUsers()
      expect(users.find((u) => u.id === target.user.id)?.role).toBe('viewer')

      // AND (positive control): the same route, caller and target accept the
      // app-declared `editor`, so the refusal above is about the value and not
      // a route that refuses every write
      const declared = await page.request.patch(`/api/auth/admin/users/${target.user.id}`, {
        data: { role: 'editor' },
      })
      expect(declared.status()).toBe(200)
    }
  )

  test(
    'API-AUTH-ADMIN-SET-ROLE-016: should refuse a role list that smuggles an undeclared segment on the user update route',
    { tag: ['@spec', '@domain:user-mgmt'] },
    async ({ page, startServerWithSchema, signUp, signIn, adminSetRole, adminListUsers }) => {
      // GIVEN: An admin and a target user holding `viewer`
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
      const target = await signUp({
        email: 'target@example.com',
        password: 'TargetPass123!',
        name: 'Target User',
      })
      await signIn({ email: 'admin@example.com', password: 'AdminPass123!' })
      await adminSetRole(target.user.id, 'viewer')

      // WHEN: The admin writes a comma-separated list whose first segment is a
      // real role and whose second is not. The role column is read downstream
      // as a comma-separated list, so every segment is a role the user holds.
      const response = await page.request.patch(`/api/auth/admin/users/${target.user.id}`, {
        data: { role: 'member,superadmin' },
      })

      // THEN: 400 naming the undeclared segment, not the legitimate one
      expect(response.status()).toBe(400)
      const body = await response.json()
      expect(body.code).toBe('VALIDATION_ERROR')
      expect(body.errors).toEqual([
        expect.objectContaining({
          field: 'role',
          message: expect.stringContaining("Role 'superadmin' is not assignable"),
        }),
      ])

      // AND: nothing was written — neither the list nor its valid half
      const { users } = await adminListUsers()
      expect(users.find((u) => u.id === target.user.id)?.role).toBe('viewer')
    }
  )

  test(
    'API-AUTH-ADMIN-SET-ROLE-017: should refuse with 409 when the last remaining admin demotes itself on the user update route',
    { tag: ['@spec', '@domain:user-mgmt'] },
    async ({ page, startServerWithSchema, signIn, adminListUsers }) => {
      // GIVEN: An app with exactly one admin, signed in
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
      const { users } = await adminListUsers()
      const admin = users.find((u) => u.email === 'admin@example.com')
      expect(admin?.role).toBe('admin')

      // WHEN: The sole admin demotes itself to `member` through the update route
      const response = await page.request.patch(`/api/auth/admin/users/${String(admin?.id)}`, {
        data: { role: 'member' },
      })

      // THEN: 409 with the same wording the set-role endpoint uses — the app
      // would otherwise be left with no one able to promote a replacement
      expect(response.status()).toBe(409)
      const body = await response.json()
      expect(body.success).toBe(false)
      expect(body.message).toContain('Cannot remove the last remaining admin')

      // AND: the demotion did not partially apply — the caller keeps admin
      // reach, and the stored role is still `admin`
      const stillAdmin = await page.request.get('/api/auth/admin/list-users?limit=100')
      expect(stillAdmin.status()).toBe(200)
      const after = (await stillAdmin.json()).users as { email: string; role?: string }[]
      expect(after.find((u) => u.email === 'admin@example.com')?.role).toBe('admin')
    }
  )

  test(
    'API-AUTH-ADMIN-SET-ROLE-018: should return 404 when an admin-tier operator who is not an admin tries to grant itself admin on the user update route',
    { tag: ['@spec', '@domain:user-mgmt'] },
    async ({ page, startServerWithSchema, signUp, signIn, adminSetRole, adminListUsers }) => {
      // GIVEN: An admin and a second account provisioned as `admin-editor` — a
      // console operator who may edit data but does not hold the admin role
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
      const operator = await signUp({
        email: 'operator@example.com',
        password: 'OperatorPass123!',
        name: 'Console Operator',
      })
      await signIn({ email: 'admin@example.com', password: 'AdminPass123!' })
      await adminSetRole(operator.user.id, 'admin-editor')

      // WHEN: The operator signs in and writes `admin` onto its own account
      await signIn({ email: 'operator@example.com', password: 'OperatorPass123!' })
      const response = await page.request.patch(`/api/auth/admin/users/${operator.user.id}`, {
        data: { role: 'admin' },
      })

      // THEN: 404, the shape of a route that does not exist — granting a role
      // is an admin's act, and the admin tier's other names do not carry it
      expect(response.status()).toBe(404)

      // AND: the escalation did not happen
      await signIn({ email: 'admin@example.com', password: 'AdminPass123!' })
      const { users } = await adminListUsers()
      expect(users.find((u) => u.id === operator.user.id)?.role).toBe('admin-editor')
    }
  )

  // ============================================================================
  // The role-change audit trail
  //
  // A change of role is a change of what somebody may do, so every door that
  // writes one leaves an entry in the admin audit log: who changed it, whose
  // role it was, from what to what, and when. The entry names the edited
  // account by its opaque id only, and outlives that account's erasure.
  // ============================================================================

  test(
    'API-AUTH-ADMIN-SET-ROLE-019: should record who changed whose role from what to what when set-role changes a role',
    { tag: ['@spec', '@domain:user-mgmt'] },
    async ({ page, startServerWithSchema, signUp, signIn, adminListUsers }) => {
      // GIVEN: An admin and a member
      await startServerWithSchema(
        {
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
        },
        {
          adminBootstrap: {
            email: 'admin@example.com',
            password: 'AdminPass123!',
            name: 'Admin User',
          },
        }
      )
      const target = await signUp({
        email: 'dana@example.com',
        password: 'DanaPass123!',
        name: 'Dana Reviewer',
      })
      await signIn({ email: 'admin@example.com', password: 'AdminPass123!' })
      const { users } = await adminListUsers()
      const admin = users.find((u) => u.email === 'admin@example.com')
      expect(users.find((u) => u.id === target.user.id)?.role).toBe('member')

      // WHEN: The admin moves the member to `viewer`
      const changed = await page.request.post('/api/auth/admin/set-role', {
        data: { userId: target.user.id, role: 'viewer' },
      })
      expect(changed.status()).toBe(200)

      // THEN: Exactly one role-change entry names the admin as the actor, the
      // member's account as the resource, and both the role it had and the one
      // it has now
      const entries = await readRoleChangeEntries(page.request)
      expect(entries).toHaveLength(1)
      expect(entries[0]).toMatchObject({
        action: 'user.role.changed',
        actor: { id: String(admin?.id), type: 'user' },
        resource: { type: 'user', id: target.user.id },
        severity: 'warning',
        result: 'success',
        transport: 'api',
        metadata: { previousRole: 'member', role: 'viewer' },
      })
      expect(Date.parse(entries[0]!.timestamp)).not.toBeNaN()

      // AND: A write that changes nothing adds no entry — setting `viewer`
      // again is accepted and is not a change of role
      const unchanged = await page.request.post('/api/auth/admin/set-role', {
        data: { userId: target.user.id, role: 'viewer' },
      })
      expect(unchanged.status()).toBe(200)

      // AND: A refused write adds no entry either — the trail records changes
      // that happened, never attempts that were turned away
      const refused = await page.request.post('/api/auth/admin/set-role', {
        data: { userId: target.user.id, role: 'superadmin' },
      })
      expect(refused.status()).toBe(400)
      expect(await readRoleChangeEntries(page.request)).toHaveLength(1)
    }
  )

  test(
    'API-AUTH-ADMIN-SET-ROLE-020: should record the role change when update-user writes a new role',
    { tag: ['@spec', '@domain:user-mgmt'] },
    async ({ page, startServerWithSchema, signUp, signIn, adminListUsers }) => {
      // GIVEN: An admin and a member
      await startServerWithSchema(
        {
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
        },
        {
          adminBootstrap: {
            email: 'admin@example.com',
            password: 'AdminPass123!',
            name: 'Admin User',
          },
        }
      )
      const target = await signUp({
        email: 'eli@example.com',
        password: 'EliPass123!',
        name: 'Eli Support',
      })
      await signIn({ email: 'admin@example.com', password: 'AdminPass123!' })
      const { users } = await adminListUsers()
      const admin = users.find((u) => u.email === 'admin@example.com')

      // WHEN: The admin promotes the member to `admin` through update-user,
      // where the role travels under `data` beside the other profile fields
      const response = await page.request.post('/api/auth/admin/update-user', {
        data: { userId: target.user.id, data: { role: 'admin' } },
      })
      expect(response.status()).toBe(200)

      // THEN: The promotion is on the trail exactly as a set-role would put it
      const entries = await readRoleChangeEntries(page.request)
      expect(entries).toHaveLength(1)
      expect(entries[0]).toMatchObject({
        action: 'user.role.changed',
        actor: { id: String(admin?.id), type: 'user' },
        resource: { type: 'user', id: target.user.id },
        result: 'success',
        metadata: { previousRole: 'member', role: 'admin' },
      })

      // AND (control): an update-user that leaves the role alone is not a
      // role change, and adds no entry
      const renamed = await page.request.post('/api/auth/admin/update-user', {
        data: { userId: target.user.id, data: { name: 'Eli Support Lead' } },
      })
      expect(renamed.status()).toBe(200)
      expect(await readRoleChangeEntries(page.request)).toHaveLength(1)
    }
  )

  test(
    'API-AUTH-ADMIN-SET-ROLE-021: should record the role change when the user update route writes a new role',
    { tag: ['@spec', '@domain:user-mgmt'] },
    async ({ page, startServerWithSchema, signUp, signIn, adminListUsers }) => {
      // GIVEN: An admin and a member
      await startServerWithSchema(
        {
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
        },
        {
          adminBootstrap: {
            email: 'admin@example.com',
            password: 'AdminPass123!',
            name: 'Admin User',
          },
        }
      )
      const target = await signUp({
        email: 'farah@example.com',
        password: 'FarahPass123!',
        name: 'Farah Analyst',
      })
      await signIn({ email: 'admin@example.com', password: 'AdminPass123!' })
      const { users } = await adminListUsers()
      const admin = users.find((u) => u.email === 'admin@example.com')

      // WHEN: The admin moves the member to `viewer` through the user update route
      const response = await page.request.patch(`/api/auth/admin/users/${target.user.id}`, {
        data: { role: 'viewer' },
      })
      expect(response.status()).toBe(200)

      // THEN: The same entry set-role records — the door a change came through
      // does not decide whether it is remembered
      const entries = await readRoleChangeEntries(page.request)
      expect(entries).toHaveLength(1)
      expect(entries[0]).toMatchObject({
        action: 'user.role.changed',
        actor: { id: String(admin?.id), type: 'user' },
        resource: { type: 'user', id: target.user.id },
        result: 'success',
        metadata: { previousRole: 'member', role: 'viewer' },
      })
    }
  )

  test(
    'API-AUTH-ADMIN-SET-ROLE-022: should name the edited account by its id alone and keep the entry after that account is erased',
    { tag: ['@spec', '@domain:user-mgmt'] },
    async ({ page, startServerWithSchema, signUp, signIn, executeQuery }) => {
      // GIVEN: An admin who moved a member to `viewer`
      await startServerWithSchema(
        {
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
        },
        {
          adminBootstrap: {
            email: 'admin@example.com',
            password: 'AdminPass123!',
            name: 'Admin User',
          },
        }
      )
      const target = await signUp({
        email: 'gabriel.erased@example.com',
        password: 'GabrielPass123!',
        name: 'Gabriel Leaving',
      })
      await signIn({ email: 'admin@example.com', password: 'AdminPass123!' })
      const changed = await page.request.post('/api/auth/admin/set-role', {
        data: { userId: target.user.id, role: 'viewer' },
      })
      expect(changed.status()).toBe(200)

      // THEN: The entry identifies the edited account by its opaque id and
      // carries neither its email address nor its name, anywhere
      const before = await readRoleChangeEntries(page.request)
      expect(before).toHaveLength(1)
      expect(before[0]!.resource).toEqual({ type: 'user', id: target.user.id })
      const serialised = JSON.stringify(before[0])
      expect(serialised).not.toContain('gabriel.erased@example.com')
      expect(serialised).not.toContain('Gabriel Leaving')

      // WHEN: The edited person deletes their account, and the erasure runs
      await signIn({ email: 'gabriel.erased@example.com', password: 'GabrielPass123!' })
      const scheduled = await page.request.post('/api/account/delete', {
        data: { confirm: true },
      })
      expect(scheduled.status()).toBe(202)
      await executeQuery(
        `UPDATE auth."user" SET "scheduledErasureAt" = NOW() - INTERVAL '1 day' WHERE id = $1`,
        [target.user.id]
      )
      const purged = await page.request.post('/api/account/purge-due', {
        headers: { 'X-Internal-Scheduler-Token': TEST_INTERNAL_SCHEDULER_TOKEN },
      })
      expect(purged.status()).toBe(200)
      expect(await storedRole(executeQuery, target.user.id)).toBeUndefined()

      // THEN: The admin's act is still on the trail, unchanged: the record of
      // what an admin did is not the erased person's data, and what it holds
      // about them is an id that no longer resolves to anyone
      await signIn({ email: 'admin@example.com', password: 'AdminPass123!' })
      const after = await readRoleChangeEntries(page.request)
      expect(after).toHaveLength(1)
      expect(after[0]).toMatchObject({
        resource: { type: 'user', id: target.user.id },
        metadata: { previousRole: 'member', role: 'viewer' },
      })
    }
  )

  // ============================================================================
  // The user update route's loose ends
  // ============================================================================

  test(
    'API-AUTH-ADMIN-SET-ROLE-023: should return 404 and write nothing when the user update route names an account that does not exist',
    { tag: ['@spec', '@domain:user-mgmt'] },
    async ({ page, startServerWithSchema, signIn, executeQuery }) => {
      // GIVEN: An admin, and an id that matches no account
      await startServerWithSchema(
        {
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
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
      const unknownId = 'no-such-account-7c1f'
      const before = await executeQuery(`SELECT COUNT(*)::int AS n FROM auth."user"`)

      // WHEN: The admin writes a role onto that id
      const response = await page.request.patch(`/api/auth/admin/users/${unknownId}`, {
        data: { role: 'viewer' },
      })

      // THEN: 404 in the route's own envelope — the answer set-role gives for
      // the same id — rather than a success that updated nothing
      expect(response.status()).toBe(404)
      const body = await response.json()
      expect(body.success).toBe(false)
      expect(body.code).toBe('NOT_FOUND')

      // AND: No account appeared, and no role change was recorded
      const after = await executeQuery(`SELECT COUNT(*)::int AS n FROM auth."user"`)
      expect(after.rows[0].n).toBe(before.rows[0].n)
      expect(await readRoleChangeEntries(page.request)).toHaveLength(0)
    }
  )

  test(
    'API-AUTH-ADMIN-SET-ROLE-024: should let an app whose top role is custom change a role through the user update route, as it can through set-role',
    { tag: ['@spec', '@domain:user-mgmt'] },
    async ({ page, startServerWithSchema, signUp, signIn, adminSetRole, executeQuery }) => {
      // GIVEN: An app whose unrestricted role is the custom `engineer`, an
      // engineer, and a member
      await startServerWithSchema(
        {
          name: 'test-app',
          auth: {
            strategies: [{ type: 'emailAndPassword' }],
            roles: [
              { name: 'engineer', description: 'Unrestricted operator', level: 80 },
              { name: 'editor', description: 'Can edit content', level: 30 },
            ],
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
      const engineer = await signUp({
        email: 'hana.engineer@example.com',
        password: 'HanaPass123!',
        name: 'Hana Engineer',
      })
      const target = await signUp({
        email: 'ivan@example.com',
        password: 'IvanPass123!',
        name: 'Ivan Writer',
      })
      await signIn({ email: 'admin@example.com', password: 'AdminPass123!' })
      await adminSetRole(engineer.user.id, 'engineer')

      // WHEN: The engineer gives the member the declared `editor` role through
      // the user update route
      await signIn({ email: 'hana.engineer@example.com', password: 'HanaPass123!' })
      const response = await page.request.patch(`/api/auth/admin/users/${target.user.id}`, {
        data: { role: 'editor' },
      })

      // THEN: Accepted, exactly as set-role accepts it from the same caller —
      // the two doors admit the same people
      expect(response.status()).toBe(200)
      expect(await storedRole(executeQuery, target.user.id)).toBe('editor')

      // AND (control): the same caller is admitted by set-role, so the route
      // is being held to the rule set-role already applies, not widened past it
      const viaSetRole = await page.request.post('/api/auth/admin/set-role', {
        data: { userId: target.user.id, role: 'viewer' },
      })
      expect(viaSetRole.status()).toBe(200)
    }
  )

  // ============================================================================
  // The last admin cannot be locked out by a role that merely contains `admin`
  // ============================================================================

  test(
    'API-AUTH-ADMIN-SET-ROLE-025: should refuse a padded or listed role for the last admin through set-role and update-user, and the admin keeps admin',
    { tag: ['@spec', '@domain:user-mgmt'] },
    async ({ page, startServerWithSchema, signIn, adminListUsers, executeQuery }) => {
      // GIVEN: An app with exactly one admin, signed in
      await startServerWithSchema(
        {
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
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
      const { users } = await adminListUsers()
      const adminId = String(users.find((u) => u.email === 'admin@example.com')?.id)

      // WHEN: The admin writes onto itself three values that each contain the
      // word `admin` but are not the role `admin` — stored verbatim, none of
      // them would match any role on read
      for (const role of [' admin', 'admin,', 'member,admin']) {
        const viaSetRole = await page.request.post('/api/auth/admin/set-role', {
          data: { userId: adminId, role },
        })
        const viaUpdateUser = await page.request.post('/api/auth/admin/update-user', {
          data: { userId: adminId, data: { role } },
        })

        // THEN: Both doors refuse the value as not assignable. On these two
        // doors the refusal is held twice — by the role-write check and by the
        // auth library's own role map — so this guards the outcome, and -026
        // is the case that reddens if the role-write check alone regresses
        expect(viaSetRole.status()).toBe(400)
        expect(viaUpdateUser.status()).toBe(400)
      }

      // AND: The admin still holds exactly `admin`, and still reaches the
      // admin plane — nobody was locked out
      expect(await storedRole(executeQuery, adminId)).toBe('admin')
      expect((await page.request.get('/api/auth/admin/list-users?limit=10')).status()).toBe(200)
    }
  )

  test(
    'API-AUTH-ADMIN-SET-ROLE-026: should refuse a padded or listed role for the last admin through the user update route, and the admin keeps admin',
    { tag: ['@spec', '@domain:user-mgmt'] },
    async ({ page, startServerWithSchema, signIn, adminListUsers, executeQuery }) => {
      // GIVEN: An app with exactly one admin, signed in
      await startServerWithSchema(
        {
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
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
      const { users } = await adminListUsers()
      const adminId = String(users.find((u) => u.email === 'admin@example.com')?.id)

      // WHEN: The admin writes each smuggled spelling onto itself through the
      // user update route
      for (const role of [' admin', 'admin,', 'member,admin']) {
        const response = await page.request.patch(`/api/auth/admin/users/${adminId}`, {
          data: { role },
        })

        // THEN: 400 naming the `role` field
        expect(response.status()).toBe(400)
        expect((await response.json()).errors).toEqual([expect.objectContaining({ field: 'role' })])
      }

      // AND: The admin still holds exactly `admin`
      expect(await storedRole(executeQuery, adminId)).toBe('admin')
    }
  )

  // ============================================================================
  // Two demotions at once
  // ============================================================================

  test(
    'API-AUTH-ADMIN-SET-ROLE-027: should never leave the app without an admin when the last two admins are demoted at the same moment',
    { tag: ['@spec', '@domain:user-mgmt'] },
    async ({ page, startServerWithSchema, signUp, signIn, adminSetRole, executeQuery }) => {
      // GIVEN: Two admins
      await startServerWithSchema(
        {
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
        },
        {
          adminBootstrap: {
            email: 'admin@example.com',
            password: 'AdminPass123!',
            name: 'Admin User',
          },
        }
      )
      const deputy = await signUp({
        email: 'jules.deputy@example.com',
        password: 'JulesPass123!',
        name: 'Jules Deputy',
      })
      const owner = await signIn({ email: 'admin@example.com', password: 'AdminPass123!' })
      await adminSetRole(deputy.user.id, 'admin')
      const pair = [owner.user.id, deputy.user.id]

      for (let round = 1; round <= 8; round++) {
        // The admin limiter allows 10 requests per sliding second
        await page.waitForTimeout(1100)

        // WHEN: Both admins are demoted to `member` by two requests sent at once.
        // Each one, checked alone, leaves one admin behind.
        const responses = await Promise.all(
          pair.map((userId) =>
            page.request.post('/api/auth/admin/set-role', {
              data: { userId, role: 'member' },
            })
          )
        )
        const statuses = responses.map((response) => response.status())

        // THEN: At least one of the two is still an admin
        const roles = await Promise.all(pair.map((id) => storedRole(executeQuery, id)))
        expect(roles, `round ${round}: ${statuses.join(' / ')}`).toContain('admin')

        // AND: Every demotion that answered 200 took effect, and every one
        // that did not left its admin in place — the answers tell the truth.
        // A refusal is a 409 from the rail, or a 404 when the caller's own
        // demotion landed first and it no longer reaches the admin plane —
        // including when it lands after Sovrium's admin gate let the request
        // in and before Better Auth checks the caller's permission: that
        // refusal is the plane's 404 too, never Better Auth's 403 (the rewrite
        // itself is pinned by a unit test, as only this race reaches it).
        statuses.forEach((status, index) => {
          expect([200, 404, 409]).toContain(status)
          expect(roles[index]).toBe(status === 200 ? 'member' : 'admin')
        })

        // Restore both admins for the next round
        await executeQuery(`UPDATE auth."user" SET role = 'admin' WHERE id IN ($1, $2)`, pair)
      }
    }
  )

  test(
    'API-AUTH-ADMIN-SET-ROLE-028: an update-user holding a name the route does not know, under data or beside it, is refused with 400 naming it and the account keeps its role and its name, while data.role still lowers it',
    { tag: ['@spec', '@domain:user-mgmt'] },
    async ({ page, startServerWithSchema, signIn, adminListUsers }) => {
      // GIVEN: two administrators, of whom Eli is leaving the operations team
      const odile = { email: 'odile@example.com', password: 'AdminPass123!', name: 'Odile Faure' }
      await startServerWithSchema(
        { name: 'test-app', auth: { strategies: [{ type: 'emailAndPassword' }] } },
        { adminBootstrap: odile }
      )
      await signIn({ email: odile.email, password: odile.password })
      // WHEN: a request holds a name the route does not know
      // THEN: it is refused and changes nothing (in a helper, which the regression walks too)
      await expectUnknownNameChangesNobody(page.request, adminListUsers)
    }
  )

  // ============================================================================
  // @regression test - OPTIMIZED integration confidence check
  // ============================================================================

  test(
    'API-AUTH-ADMIN-SET-ROLE-REGRESSION: admin can complete full set-role workflow',
    { tag: ['@regression', '@domain:user-mgmt'] },
    async ({
      page,
      startServerWithSchema,
      signUp,
      signIn,
      adminSetRole,
      adminListUsers,
      executeQuery,
    }) => {
      test.setTimeout(65_000)

      let targetUserId: string

      // The admin limiter allows 10 requests per SLIDING 1-SECOND window
      // (`ADMIN_CONFIG` in auth-route-utils.ts — deliberately NOT
      // env-overridable). This regression makes roughly twice that against a
      // single server, so it drains the window between groups of steps instead
      // of asserting on a 429 it never intended to provoke.
      const drainAdminRateLimitWindow = () => page.waitForTimeout(1100)

      await test.step('API-AUTH-ADMIN-SET-ROLE-004: Returns 401 Unauthorized without authentication', async () => {
        await startServerWithSchema({
          name: 'test-app',
          auth: {
            strategies: [{ type: 'emailAndPassword' }],
          },
        })

        // WHEN: Unauthenticated user attempts to set role
        const response = await page.request.post('/api/auth/admin/set-role', {
          data: {
            userId: '2',
            role: 'member',
          },
        })

        // THEN: Returns 401 Unauthorized
        expect(response.status()).toBe(401)
      })

      await test.step('Setup: Create admin and target users', async () => {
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

        // Create target user
        const target = await signUp({
          email: 'target@example.com',
          password: 'TargetPass123!',
          name: 'Target User',
        })
        targetUserId = target.user.id

        // Create regular user for non-admin test
        await signUp({
          email: 'user@example.com',
          password: 'UserPass123!',
          name: 'Regular User',
        })
      })

      await test.step('API-AUTH-ADMIN-SET-ROLE-005: Returns 404 Not Found for non-admin user', async () => {
        // Sign in as regular user
        await signIn({ email: 'user@example.com', password: 'UserPass123!' })

        // WHEN: Regular user attempts to set another user's role
        const response = await page.request.post('/api/auth/admin/set-role', {
          data: {
            userId: targetUserId,
            role: 'admin',
          },
        })

        // THEN: Returns 404 Not Found (S1 anti-enumeration — hide admin endpoint from non-admin)
        expect(response.status()).toBe(404)
      })

      await test.step('API-AUTH-ADMIN-SET-ROLE-002: Returns 404 for a non-admin caller even with missing fields', async () => {
        // Still signed in as the regular (non-admin) user from the step above.
        // WHEN: A non-admin caller hits the endpoint with an empty body
        const response = await page.request.post('/api/auth/admin/set-role', {
          data: {},
        })

        // THEN: 404, not 400 — the admin gate runs BEFORE parameter validation,
        // so a missing-fields 400 is never reached (S1 anti-enumeration).
        expect(response.status()).toBe(404)
      })

      await test.step('Returns 400 Bad Request when an admin omits required fields', async () => {
        // Re-sign in as admin
        await signIn({ email: 'admin@example.com', password: 'AdminPass123!' })

        // WHEN: Admin submits request without required fields
        const response = await page.request.post('/api/auth/admin/set-role', {
          data: {},
        })

        // THEN: Returns 400 Bad Request with validation errors. Better Auth's
        // own required-field check owns this — the Sovrium role guard sees no
        // role in the payload and stands down.
        expect(response.status()).toBe(400)

        const data = await response.json()
        expect(data).toHaveProperty('message')
      })

      await test.step('API-AUTH-ADMIN-SET-ROLE-003: Returns 400 for a role the app does not declare', async () => {
        // WHEN: Admin submits a role that is neither built-in, admin-tier, nor declared
        const response = await page.request.post('/api/auth/admin/set-role', {
          data: {
            userId: targetUserId,
            role: 'superadmin',
          },
        })

        // THEN: Rejected at the write boundary with 400
        expect(response.status()).toBe(400)

        const data = await response.json()
        expect(data.message).toContain("Role 'superadmin' is not assignable")
      })

      await test.step('API-AUTH-ADMIN-SET-ROLE-010: Returns 200 for the admin-tier role names', async () => {
        // WHEN: Admin assigns the runtime-provisioned `operator` tier role
        const response = await page.request.post('/api/auth/admin/set-role', {
          data: { userId: targetUserId, role: 'operator' },
        })

        // THEN: Accepted — these names are never declared in config but must
        // stay assignable (the admin API is the only way to grant them).
        expect(response.status()).toBe(200)
        expect((await response.json()).user).toHaveProperty('role', 'operator')
      })

      await test.step('API-AUTH-ADMIN-SET-ROLE-006: Returns 404 for non-existent user (anti-enumeration)', async () => {
        // WHEN: Admin attempts to set role for non-existent user
        const response = await page.request.post('/api/auth/admin/set-role', {
          data: {
            userId: '999',
            role: 'member',
          },
        })

        // THEN: Returns 404 — Better Auth 1.6.19 added a user-existence check to the admin
        // set-role endpoint, which matches Sovrium's S1 anti-enumeration 404 convention
        expect(response.status()).toBe(404)
      })

      await test.step('API-AUTH-ADMIN-SET-ROLE-001: Returns 200 OK with updated user data', async () => {
        // WHEN: Admin updates user role to member
        const response = await page.request.post('/api/auth/admin/set-role', {
          data: {
            userId: targetUserId,
            role: 'member',
          },
        })

        // THEN: Returns 200 OK with updated user data
        expect(response.status()).toBe(200)

        const data = await response.json()
        expect(data).toHaveProperty('user')
        expect(data.user).toHaveProperty('role', 'member')
      })

      await test.step('API-AUTH-ADMIN-SET-ROLE-007: Returns 200 OK and user gains admin privileges', async () => {
        // WHEN: Admin promotes member to admin role
        const response = await page.request.post('/api/auth/admin/set-role', {
          data: {
            userId: targetUserId,
            role: 'admin',
          },
        })

        // THEN: Returns 200 OK and user gains admin privileges
        expect(response.status()).toBe(200)

        const data = await response.json()
        expect(data).toHaveProperty('user')
        expect(data.user).toHaveProperty('role', 'admin')
      })

      await test.step('API-AUTH-ADMIN-SET-ROLE-008: Returns 200 OK when setting same role (idempotent)', async () => {
        // WHEN: Admin sets user role to their current role (no change)
        const response = await page.request.post('/api/auth/admin/set-role', {
          data: {
            userId: targetUserId,
            role: 'admin',
          },
        })

        // THEN: Returns 200 OK (idempotent operation)
        expect(response.status()).toBe(200)

        const data = await response.json()
        expect(data).toHaveProperty('user')
        expect(data.user).toHaveProperty('role', 'admin')
      })

      await test.step('API-AUTH-ADMIN-SET-ROLE-028: an update-user holding a name the route does not know changes nothing', async () => {
        await drainAdminRateLimitWindow()
        await expectUnknownNameChangesNobody(page.request, adminListUsers)
      })

      await test.step('API-AUTH-ADMIN-SET-ROLE-012: Returns 200 when demoting an admin while another remains', async () => {
        await drainAdminRateLimitWindow()

        // The target was promoted to admin by the step above, so there are now
        // two admins (the bootstrap admin plus the target).
        const { users } = await adminListUsers()
        expect(users.filter((u) => u.role === 'admin')).toHaveLength(2)

        // WHEN: One of the two admins is demoted
        const response = await page.request.post('/api/auth/admin/set-role', {
          data: { userId: targetUserId, role: 'member' },
        })

        // THEN: Allowed — positive control for the 409 below
        expect(response.status()).toBe(200)
        expect((await response.json()).user).toHaveProperty('role', 'member')
      })

      await test.step('API-AUTH-ADMIN-SET-ROLE-011: Returns 409 when demoting the last remaining admin', async () => {
        await drainAdminRateLimitWindow()

        const { users } = await adminListUsers()
        const admin = users.find((u) => u.email === 'admin@example.com')

        // WHEN: The now-sole admin demotes itself
        const response = await page.request.post('/api/auth/admin/set-role', {
          data: { userId: String(admin?.id), role: 'member' },
        })

        // THEN: Refused with 409, and the admin session still has admin reach
        expect(response.status()).toBe(409)
        expect((await response.json()).message).toContain('Cannot remove the last remaining admin')
        expect((await page.request.get('/api/auth/admin/list-users?limit=100')).status()).toBe(200)
      })

      await test.step('API-AUTH-ADMIN-SET-ROLE-013: Returns 409 when the only other admin is banned', async () => {
        await drainAdminRateLimitWindow()

        // Re-promote the target, then ban it: role='admin' remains on the row
        // but the account can no longer sign in.
        await adminSetRole(targetUserId, 'admin')
        const banned = await page.request.post('/api/auth/admin/ban-user', {
          data: { userId: targetUserId },
        })
        expect(banned.status()).toBe(200)

        const { users } = await adminListUsers()
        const admin = users.find((u) => u.email === 'admin@example.com')

        // WHEN: The last sign-in-capable admin demotes itself
        const response = await page.request.post('/api/auth/admin/set-role', {
          data: { userId: String(admin?.id), role: 'member' },
        })

        // THEN: Refused with 409 — a banned admin does not count as active
        expect(response.status()).toBe(409)
        expect((await response.json()).message).toContain('Cannot remove the last remaining admin')
      })

      await test.step('API-AUTH-ADMIN-SET-ROLE-009 + API-AUTH-ADMIN-SET-ROLE-014: custom role accepted and the lockout holds on SQLite', async () => {
        // A fresh boot on the SQLite engine, declaring a custom role — covers
        // the app-declared-role acceptance path and re-proves the lockout guard
        // against the other dialect (the `banned` column is an integer there).
        await startServerWithSchema(
          {
            name: 'test-app',
            auth: {
              strategies: [{ type: 'emailAndPassword' }],
              // Two roles on purpose: `engineer` is the resolved top (and so is
              // counted as admin-equivalent), which keeps `editor` a plain
              // non-admin role that the lockout check below can ignore.
              roles: [
                { name: 'engineer', description: 'Unrestricted operator', level: 80 },
                { name: 'editor', description: 'Can edit content', level: 30 },
              ],
            },
          },
          {
            databaseEngine: 'sqlite',
            adminBootstrap: {
              email: 'admin@example.com',
              password: 'AdminPass123!',
              name: 'Admin User',
            },
          }
        )

        const sqliteTarget = await signUp({
          email: 'sqlite-target@example.com',
          password: 'TargetPass123!',
          name: 'SQLite Target',
        })
        await signIn({ email: 'admin@example.com', password: 'AdminPass123!' })

        // API-AUTH-ADMIN-SET-ROLE-009: the app-declared role is assignable
        const declared = await page.request.post('/api/auth/admin/set-role', {
          data: { userId: sqliteTarget.user.id, role: 'editor' },
        })
        expect(declared.status()).toBe(200)
        expect((await declared.json()).user).toHaveProperty('role', 'editor')

        // API-AUTH-ADMIN-SET-ROLE-014: the sole admin still cannot demote itself
        const { users } = await adminListUsers()
        const admin = users.find((u) => u.email === 'admin@example.com')
        const lockout = await page.request.post('/api/auth/admin/set-role', {
          data: { userId: String(admin?.id), role: 'member' },
        })
        expect(lockout.status()).toBe(409)
        expect((await lockout.json()).message).toContain('Cannot remove the last remaining admin')
      })

      // ── Story: API-AUTH-ADMIN-SET-ROLE-REGRESSION-2 ──
      {
        // The admin limiter allows 10 requests per sliding 1-second window, so
        // the window is drained between step groups.
        const drainAdminRateLimitWindow = () => page.waitForTimeout(1100)

        let { targetUserId, operatorUserId } =
          await test.step('API-AUTH-ADMIN-SET-ROLE-REGRESSION-2: the user update route holds the same role vocabulary and last-admin rail as set-role', async () => {
            const targetUserId = ''
            const operatorUserId = ''
            return { targetUserId, operatorUserId }
          })

        await test.step('Setup: an app with custom roles, one admin, a target and an operator', async () => {
          await startServerWithSchema(
            {
              name: 'test-app',
              auth: {
                strategies: [{ type: 'emailAndPassword' }],
                roles: [
                  { name: 'engineer', description: 'Unrestricted operator', level: 80 },
                  { name: 'editor', description: 'Can edit content', level: 30 },
                ],
              },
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
          targetUserId = (
            await signUp({
              email: 'target@example.com',
              password: 'TargetPass123!',
              name: 'Target User',
            })
          ).user.id
          operatorUserId = (
            await signUp({
              email: 'operator@example.com',
              password: 'OperatorPass123!',
              name: 'Console Operator',
            })
          ).user.id
          await signIn({ email: 'admin@example.com', password: 'AdminPass123!' })
          await adminSetRole(targetUserId, 'viewer')
          await adminSetRole(operatorUserId, 'admin-editor')
        })

        await test.step('API-AUTH-ADMIN-SET-ROLE-015: refuses an undeclared role with a 400 naming the role field and writes nothing', async () => {
          const response = await page.request.patch(`/api/auth/admin/users/${targetUserId}`, {
            data: { role: 'superadmin' },
          })
          expect(response.status()).toBe(400)
          const body = await response.json()
          expect(body.code).toBe('VALIDATION_ERROR')
          expect(body.errors).toEqual([
            expect.objectContaining({
              field: 'role',
              message: expect.stringContaining("Role 'superadmin' is not assignable"),
            }),
          ])
          const { users } = await adminListUsers()
          expect(users.find((u) => u.id === targetUserId)?.role).toBe('viewer')
        })

        await test.step('API-AUTH-ADMIN-SET-ROLE-016: refuses a role list that smuggles an undeclared segment', async () => {
          const response = await page.request.patch(`/api/auth/admin/users/${targetUserId}`, {
            data: { role: 'member,superadmin' },
          })
          expect(response.status()).toBe(400)
          expect((await response.json()).errors).toEqual([
            expect.objectContaining({
              field: 'role',
              message: expect.stringContaining("Role 'superadmin' is not assignable"),
            }),
          ])
          const { users } = await adminListUsers()
          expect(users.find((u) => u.id === targetUserId)?.role).toBe('viewer')
        })

        await test.step('API-AUTH-ADMIN-SET-ROLE-017: refuses with 409 when the last remaining admin demotes itself', async () => {
          await drainAdminRateLimitWindow()
          const { users } = await adminListUsers()
          const admin = users.find((u) => u.email === 'admin@example.com')
          const response = await page.request.patch(`/api/auth/admin/users/${String(admin?.id)}`, {
            data: { role: 'member' },
          })
          expect(response.status()).toBe(409)
          expect((await response.json()).message).toContain(
            'Cannot remove the last remaining admin'
          )
          const after = await adminListUsers()
          expect(after.users.find((u) => u.email === 'admin@example.com')?.role).toBe('admin')
        })

        await test.step('API-AUTH-ADMIN-SET-ROLE-018: an admin-tier operator who is not an admin cannot grant itself admin', async () => {
          await drainAdminRateLimitWindow()
          await signIn({ email: 'operator@example.com', password: 'OperatorPass123!' })
          const response = await page.request.patch(`/api/auth/admin/users/${operatorUserId}`, {
            data: { role: 'admin' },
          })
          expect(response.status()).toBe(404)
          await signIn({ email: 'admin@example.com', password: 'AdminPass123!' })
          const { users } = await adminListUsers()
          expect(users.find((u) => u.id === operatorUserId)?.role).toBe('admin-editor')
        })

        await test.step('Positive control: the same route accepts the app-declared role', async () => {
          const response = await page.request.patch(`/api/auth/admin/users/${targetUserId}`, {
            data: { role: 'editor' },
          })
          expect(response.status()).toBe(200)
        })
      }

      // ── Story: API-AUTH-ADMIN-SET-ROLE-REGRESSION-3 ──
      {
        // The admin limiter allows 10 requests per sliding 1-second window, so
        // the window is drained between step groups.
        const drainAdminRateLimitWindow = () => page.waitForTimeout(1100)

        let { adminId, engineerId, memberId, leaverId } =
          await test.step('API-AUTH-ADMIN-SET-ROLE-REGRESSION-3: every role change is on the audit trail, the user update route behaves as set-role, and the last admin survives', async () => {
            const adminId = ''
            const engineerId = ''
            const memberId = ''
            const leaverId = ''
            return { adminId, engineerId, memberId, leaverId }
          })

        await test.step('Setup: an app whose top role is custom, an admin, an engineer, a member and a leaver', async () => {
          await startServerWithSchema(
            {
              name: 'test-app',
              auth: {
                strategies: [{ type: 'emailAndPassword' }],
                roles: [
                  { name: 'engineer', description: 'Unrestricted operator', level: 80 },
                  { name: 'editor', description: 'Can edit content', level: 30 },
                ],
              },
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
          engineerId = (
            await signUp({
              email: 'hana.engineer@example.com',
              password: 'HanaPass123!',
              name: 'Hana Engineer',
            })
          ).user.id
          memberId = (
            await signUp({
              email: 'dana@example.com',
              password: 'DanaPass123!',
              name: 'Dana Reviewer',
            })
          ).user.id
          leaverId = (
            await signUp({
              email: 'gabriel.erased@example.com',
              password: 'GabrielPass123!',
              name: 'Gabriel Leaving',
            })
          ).user.id
          adminId = (await signIn({ email: 'admin@example.com', password: 'AdminPass123!' })).user
            .id
        })

        await test.step('API-AUTH-ADMIN-SET-ROLE-019: set-role records who changed whose role from what to what', async () => {
          const changed = await page.request.post('/api/auth/admin/set-role', {
            data: { userId: memberId, role: 'viewer' },
          })
          expect(changed.status()).toBe(200)
          const unchanged = await page.request.post('/api/auth/admin/set-role', {
            data: { userId: memberId, role: 'viewer' },
          })
          expect(unchanged.status()).toBe(200)
          const refused = await page.request.post('/api/auth/admin/set-role', {
            data: { userId: memberId, role: 'superadmin' },
          })
          expect(refused.status()).toBe(400)
          const entries = await readRoleChangeEntries(page.request)
          expect(entries).toHaveLength(1)
          expect(entries[0]).toMatchObject({
            action: 'user.role.changed',
            actor: { id: adminId, type: 'user' },
            resource: { type: 'user', id: memberId },
            severity: 'warning',
            result: 'success',
            transport: 'api',
            metadata: { previousRole: 'member', role: 'viewer' },
          })
        })

        await test.step('API-AUTH-ADMIN-SET-ROLE-020: update-user records a role it changes, and only a role', async () => {
          await drainAdminRateLimitWindow()
          const promoted = await page.request.post('/api/auth/admin/update-user', {
            data: { userId: memberId, data: { role: 'editor' } },
          })
          expect(promoted.status()).toBe(200)
          const renamed = await page.request.post('/api/auth/admin/update-user', {
            data: { userId: memberId, data: { name: 'Dana Lead Reviewer' } },
          })
          expect(renamed.status()).toBe(200)
          const entries = await readRoleChangeEntries(page.request)
          expect(entries).toHaveLength(2)
          expect(entries.map((entry) => entry.metadata)).toContainEqual(
            expect.objectContaining({ previousRole: 'viewer', role: 'editor' })
          )
        })

        await test.step('API-AUTH-ADMIN-SET-ROLE-021: the user update route records the same entry', async () => {
          const response = await page.request.patch(`/api/auth/admin/users/${memberId}`, {
            data: { role: 'viewer' },
          })
          expect(response.status()).toBe(200)
          const entries = await readRoleChangeEntries(page.request)
          expect(entries).toHaveLength(3)
          expect(entries.map((entry) => entry.metadata)).toContainEqual(
            expect.objectContaining({ previousRole: 'editor', role: 'viewer' })
          )
        })

        await test.step('API-AUTH-ADMIN-SET-ROLE-022: the entry names the edited account by id alone and outlives its erasure', async () => {
          await drainAdminRateLimitWindow()
          expect(
            (
              await page.request.post('/api/auth/admin/set-role', {
                data: { userId: leaverId, role: 'viewer' },
              })
            ).status()
          ).toBe(200)
          await signIn({ email: 'gabriel.erased@example.com', password: 'GabrielPass123!' })
          expect(
            (await page.request.post('/api/account/delete', { data: { confirm: true } })).status()
          ).toBe(202)
          await executeQuery(
            `UPDATE auth."user" SET "scheduledErasureAt" = NOW() - INTERVAL '1 day' WHERE id = $1`,
            [leaverId]
          )
          expect(
            (
              await page.request.post('/api/account/purge-due', {
                headers: { 'X-Internal-Scheduler-Token': TEST_INTERNAL_SCHEDULER_TOKEN },
              })
            ).status()
          ).toBe(200)
          expect(await storedRole(executeQuery, leaverId)).toBeUndefined()
          await signIn({ email: 'admin@example.com', password: 'AdminPass123!' })
          const kept = (await readRoleChangeEntries(page.request)).filter(
            (entry) => entry.resource.id === leaverId
          )
          expect(kept).toHaveLength(1)
          expect(JSON.stringify(kept[0])).not.toContain('gabriel.erased@example.com')
          expect(JSON.stringify(kept[0])).not.toContain('Gabriel Leaving')
        })

        await test.step('API-AUTH-ADMIN-SET-ROLE-023: the user update route answers 404 for an account that does not exist', async () => {
          await drainAdminRateLimitWindow()
          const response = await page.request.patch('/api/auth/admin/users/no-such-account-7c1f', {
            data: { role: 'viewer' },
          })
          expect(response.status()).toBe(404)
          expect((await response.json()).code).toBe('NOT_FOUND')
        })

        await test.step('API-AUTH-ADMIN-SET-ROLE-024: the app-declared unrestricted role changes a role through the user update route', async () => {
          await adminSetRole(engineerId, 'engineer')
          await signIn({ email: 'hana.engineer@example.com', password: 'HanaPass123!' })
          const response = await page.request.patch(`/api/auth/admin/users/${memberId}`, {
            data: { role: 'editor' },
          })
          expect(response.status()).toBe(200)
          expect(await storedRole(executeQuery, memberId)).toBe('editor')
          await signIn({ email: 'admin@example.com', password: 'AdminPass123!' })
        })

        await test.step('API-AUTH-ADMIN-SET-ROLE-025: set-role and update-user refuse a padded or listed admin role', async () => {
          await drainAdminRateLimitWindow()
          for (const role of [' admin', 'admin,', 'member,admin']) {
            const viaSetRole = await page.request.post('/api/auth/admin/set-role', {
              data: { userId: adminId, role },
            })
            expect(viaSetRole.status()).toBe(400)
          }
          await drainAdminRateLimitWindow()
          for (const role of [' admin', 'admin,', 'member,admin']) {
            const viaUpdateUser = await page.request.post('/api/auth/admin/update-user', {
              data: { userId: adminId, data: { role } },
            })
            expect(viaUpdateUser.status()).toBe(400)
          }
          expect(await storedRole(executeQuery, adminId)).toBe('admin')
        })

        await test.step('API-AUTH-ADMIN-SET-ROLE-026: the user update route refuses a padded or listed admin role', async () => {
          await drainAdminRateLimitWindow()
          for (const role of [' admin', 'admin,', 'member,admin']) {
            const response = await page.request.patch(`/api/auth/admin/users/${adminId}`, {
              data: { role },
            })
            expect(response.status()).toBe(400)
          }
          expect(await storedRole(executeQuery, adminId)).toBe('admin')
        })

        await test.step('API-AUTH-ADMIN-SET-ROLE-027: demoting the last two admins at once leaves one of them an admin', async () => {
          // The admin and the engineer are the app's two admins: both reach the
          // role endpoints, so both count
          for (let round = 1; round <= 3; round++) {
            await drainAdminRateLimitWindow()
            const responses = await Promise.all(
              [adminId, engineerId].map((userId) =>
                page.request.post('/api/auth/admin/set-role', { data: { userId, role: 'member' } })
              )
            )
            const roles = await Promise.all(
              [adminId, engineerId].map((id) => storedRole(executeQuery, id))
            )
            expect(
              roles.some((role) => role === 'admin' || role === 'engineer'),
              `round ${round}: ${responses.map((r) => r.status()).join(' / ')}`
            ).toBe(true)
            await executeQuery(`UPDATE auth."user" SET role = 'admin' WHERE id = $1`, [adminId])
            await executeQuery(`UPDATE auth."user" SET role = 'engineer' WHERE id = $1`, [
              engineerId,
            ])
          }
        })
      }
    }
  )
})
