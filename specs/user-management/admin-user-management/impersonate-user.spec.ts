/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { decodeOrThrow } from '@/domain/kernel/config-parsing/decode'
import { auditLogListResponseSchema } from '@/domain/models/api/admin/audit-log/entry'
import { test, expect } from '@/specs/fixtures'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for Admin: Impersonate user
 *
 * Source: specs/api/paths/auth/admin/impersonate-user/post.json
 *
 * Test Organization:
 * 1. @spec tests - One per spec in schema (8 tests) - Exhaustive acceptance criteria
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

test.describe('US-USER-MGMT-ADMIN-USER-MANAGEMENT-008: Admin: Impersonate user', () => {
  // ============================================================================
  // @spec tests - EXHAUSTIVE coverage of all acceptance criteria
  // ============================================================================

  test(
    'API-AUTH-ADMIN-IMPERSONATE-USER-001: should return 200 OK with impersonation session',
    { tag: ['@spec', '@domain:user-mgmt'] },
    async ({ page, startServerWithSchema, signUp, signIn }) => {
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

      await signIn({
        email: 'admin@example.com',
        password: 'AdminPass123!',
      })
      const targetUser = await signUp({
        email: 'target@example.com',
        password: 'TargetPass123!',
        name: 'Target User',
      })

      // Sign back in as admin (signUp auto-signs in as new user)
      await signIn({
        email: 'admin@example.com',
        password: 'AdminPass123!',
      })

      // WHEN: Admin impersonates the user
      const response = await page.request.post('/api/auth/admin/impersonate-user', {
        data: {
          userId: targetUser.user.id,
        },
      })

      // THEN: Returns 200 OK with impersonation session
      expect(response.status()).toBe(200)

      const data = await response.json()
      expect(data).toHaveProperty('session')
      expect(data).toHaveProperty('user')
    }
  )

  test(
    'API-AUTH-ADMIN-IMPERSONATE-USER-002: should return 400 Bad Request without userId',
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

      // WHEN: Admin submits request without userId
      const response = await page.request.post('/api/auth/admin/impersonate-user', {
        data: {},
      })

      // THEN: Returns 400 Bad Request with validation message
      // Note: Better Auth 1.6 validates required params and returns 400.
      expect(response.status()).toBe(400)

      const data = await response.json()
      expect(data).toHaveProperty('message')
      expect(typeof data.message).toBe('string')
    }
  )

  test(
    'API-AUTH-ADMIN-IMPERSONATE-USER-003: should return 401 Unauthorized without authentication',
    { tag: ['@spec', '@domain:user-mgmt'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: A running server (no authenticated user)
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

      // WHEN: Unauthenticated user attempts to impersonate user
      const response = await page.request.post('/api/auth/admin/impersonate-user', {
        data: {
          userId: '2',
        },
      })

      // THEN: Returns 401 Unauthorized
      expect(response.status()).toBe(401)
    }
  )

  test(
    'API-AUTH-ADMIN-IMPERSONATE-USER-004: should return 404 Not Found for non-admin user',
    { tag: ['@spec', '@domain:user-mgmt'] },
    async ({ page, startServerWithSchema, signUp }) => {
      // GIVEN: An authenticated regular user (non-admin)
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

      await signUp({
        email: 'user@example.com',
        password: 'UserPass123!',
        name: 'Regular User',
      })
      const targetUser = await signUp({
        email: 'target@example.com',
        password: 'TargetPass123!',
        name: 'Target User',
      })

      // WHEN: Regular user attempts to impersonate another user
      const response = await page.request.post('/api/auth/admin/impersonate-user', {
        data: {
          userId: targetUser.user.id,
        },
      })

      // THEN: Returns 404 Not Found (S1 anti-enumeration — hide admin endpoint from non-admin)
      expect(response.status()).toBe(404)
    }
  )

  test(
    'API-AUTH-ADMIN-IMPERSONATE-USER-005: should return 403 Forbidden for banned user',
    { tag: ['@spec', '@domain:user-mgmt'] },
    async ({ page, startServerWithSchema, signUp, signIn }) => {
      // GIVEN: An authenticated admin user and a banned user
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
      const targetUser = await signUp({
        email: 'target@example.com',
        password: 'TargetPass123!',
        name: 'Target User',
      })

      // Sign back in as admin (signUp auto-signs in as new user)
      await signIn({ email: 'admin@example.com', password: 'AdminPass123!' })

      // Ban the user first
      await page.request.post('/api/auth/admin/ban-user', {
        data: { userId: targetUser.user.id },
      })

      // WHEN: Admin attempts to impersonate banned user
      const response = await page.request.post('/api/auth/admin/impersonate-user', {
        data: {
          userId: targetUser.user.id,
        },
      })

      // THEN: Returns 403 Forbidden (cannot impersonate banned users)
      // 403 OK: admin-to-banned-user business-rule rejection — caller has admin-level visibility (target user is listable in admin/list-users); no resource enumeration risk
      expect(response.status()).toBe(403)
    }
  )

  test(
    'API-AUTH-ADMIN-IMPERSONATE-USER-006: should return 404 Not Found for non-existent user',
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

      // WHEN: Admin attempts to impersonate non-existent user
      const response = await page.request.post('/api/auth/admin/impersonate-user', {
        data: {
          userId: '999',
        },
      })

      // THEN: Returns 404 Not Found
      expect(response.status()).toBe(404)
    }
  )

  test(
    'API-AUTH-ADMIN-IMPERSONATE-USER-007: should return 403 Forbidden for an admin-tier target',
    { tag: ['@spec', '@domain:user-mgmt'] },
    async ({ page, startServerWithSchema, signUp, signIn, adminSetRole }) => {
      // GIVEN: An authenticated admin and a target promoted to `operator` — an
      // admin-tier role. NOTE the actor/target split: an `operator` ACTOR is
      // already stopped twice (Sovrium's 404 middleware, then Better Auth's own
      // hasPermission 403 since acRoles['operator'] is undefined), so the guard
      // under test is only reachable with a literal-`admin` actor.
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

      const targetUser = await signUp({
        email: 'operator@example.com',
        password: 'OperatorPass123!',
        name: 'Operator User',
      })

      // Sign back in as admin (signUp auto-signs in as the new user)
      await signIn({ email: 'admin@example.com', password: 'AdminPass123!' })
      await adminSetRole(targetUser.user.id, 'operator')

      // WHEN: Admin attempts to impersonate the admin-tier user
      const response = await page.request.post('/api/auth/admin/impersonate-user', {
        data: { userId: targetUser.user.id },
      })

      // THEN: Returns 403 Forbidden with Better Auth's own wording, so the
      // Sovrium guard and the upstream literal-`admin` guard are
      // indistinguishable to a client. No dashboard-tier role can be impersonated, whoever asks.
      // 403 OK: admin-to-admin business-rule rejection — the caller already has admin-level visibility of the target via /admin/list-users, so there is no resource enumeration risk and a 404 would be misleading
      expect(response.status()).toBe(403)
      const data = await response.json()
      expect(data.message).toBe('You cannot impersonate admins')

      // AND: no impersonation session was issued — the admin session is intact
      const stillAdmin = await page.request.get('/api/auth/admin/list-users?limit=100')
      expect(stillAdmin.status()).toBe(200)
    }
  )

  test(
    'API-AUTH-ADMIN-IMPERSONATE-USER-008: should record which admin started impersonating which account',
    { tag: ['@spec', '@domain:user-mgmt'] },
    async ({ page, startServerWithSchema, signUp, signIn, adminSetRole }) => {
      // GIVEN: An admin, a member, and an operator (an admin-tier account that
      // cannot be impersonated)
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
      const member = await signUp({
        email: 'kim.support@example.com',
        password: 'KimPass123!',
        name: 'Kim Customer',
      })
      const operator = await signUp({
        email: 'lea.operator@example.com',
        password: 'LeaPass123!',
        name: 'Lea Operator',
      })
      const admin = await signIn({ email: 'admin@example.com', password: 'AdminPass123!' })
      await adminSetRole(operator.user.id, 'operator')

      // AND (control): an impersonation that is refused leaves no entry
      const refused = await page.request.post('/api/auth/admin/impersonate-user', {
        data: { userId: operator.user.id },
      })
      // 403 OK: the admin-tier target refusal is Better Auth's own business-rule answer, asserted by -007
      expect(refused.status()).toBe(403)

      // WHEN: The admin starts impersonating the member
      const started = await page.request.post('/api/auth/admin/impersonate-user', {
        data: { userId: member.user.id },
      })
      expect(started.status()).toBe(200)

      // THEN: Reading the trail as the admin again, exactly one entry says that
      // this admin started acting as this account — the durable record that
      // survives the impersonation session itself
      await signIn({ email: 'admin@example.com', password: 'AdminPass123!' })
      const response = await page.request.get(
        '/api/admin/audit-log?action=user.impersonation.started'
      )
      expect(response.status()).toBe(200)
      const entries = decodeOrThrow(auditLogListResponseSchema)(await response.json()).items
      expect(entries).toHaveLength(1)
      expect(entries[0]).toMatchObject({
        action: 'user.impersonation.started',
        actor: { id: admin.user.id, type: 'user' },
        resource: { type: 'user', id: member.user.id },
        severity: 'warning',
        result: 'success',
        transport: 'api',
      })
      expect(JSON.stringify(entries[0])).not.toContain('kim.support@example.com')
    }
  )

  // ============================================================================
  // @regression test - OPTIMIZED integration confidence check
  // ============================================================================

  test(
    'API-AUTH-ADMIN-IMPERSONATE-USER-REGRESSION: admin can complete full impersonate-user workflow',
    { tag: ['@regression', '@domain:user-mgmt'] },
    async ({ page, startServerWithSchema, signUp, signIn, adminSetRole }) => {
      test.setTimeout(60_000)

      let targetUserId: string

      await test.step('Setup: Start server with comprehensive configuration', async () => {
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
      })

      await test.step('API-AUTH-ADMIN-IMPERSONATE-USER-003: Returns 401 Unauthorized without authentication', async () => {
        // WHEN: Unauthenticated user attempts to impersonate user
        const response = await page.request.post('/api/auth/admin/impersonate-user', {
          data: {
            userId: '999', // Use non-existent ID since no users created yet
          },
        })

        // THEN: Returns 401 Unauthorized
        expect(response.status()).toBe(401)
      })

      await test.step('Setup: Create target and regular users', async () => {
        // Create target and regular users for testing (admin already created via adminBootstrap)
        const targetUser = await signUp({
          email: 'target@example.com',
          password: 'TargetPass123!',
          name: 'Target User',
        })
        targetUserId = targetUser.user.id

        await signUp({
          email: 'user@example.com',
          password: 'UserPass123!',
          name: 'Regular User',
        })
      })

      await test.step('API-AUTH-ADMIN-IMPERSONATE-USER-004: Returns 404 Not Found for non-admin user (S1)', async () => {
        // Sign in as regular user (non-admin)
        await signIn({ email: 'user@example.com', password: 'UserPass123!' })

        // WHEN: Regular user attempts to impersonate another user
        const response = await page.request.post('/api/auth/admin/impersonate-user', {
          data: {
            userId: targetUserId,
          },
        })

        // THEN: Returns 404 Not Found (S1 anti-enumeration — admin endpoint
        // must be invisible to non-admins so the existence of the
        // impersonation capability is not discoverable).
        expect(response.status()).toBe(404)
      })

      await test.step('API-AUTH-ADMIN-IMPERSONATE-USER-002: Returns 400 Bad Request without userId', async () => {
        // Sign in as admin
        await signIn({ email: 'admin@example.com', password: 'AdminPass123!' })

        // WHEN: Admin submits request without userId
        const response = await page.request.post('/api/auth/admin/impersonate-user', {
          data: {},
        })

        // THEN: Returns 400 Bad Request with validation message
        // Note: Better Auth 1.6 validates required params and returns 400.
        expect(response.status()).toBe(400)

        const data = await response.json()
        expect(data).toHaveProperty('message')
        expect(typeof data.message).toBe('string')
      })

      await test.step('API-AUTH-ADMIN-IMPERSONATE-USER-006: Returns 404 Not Found for non-existent user', async () => {
        // WHEN: Admin attempts to impersonate non-existent user
        const response = await page.request.post('/api/auth/admin/impersonate-user', {
          data: {
            userId: '999',
          },
        })

        // THEN: Returns 404 Not Found
        expect(response.status()).toBe(404)
      })

      await test.step('API-AUTH-ADMIN-IMPERSONATE-USER-005: Returns 403 Forbidden for banned user', async () => {
        // Ban the target user first
        await page.request.post('/api/auth/admin/ban-user', {
          data: { userId: targetUserId },
        })

        // WHEN: Admin attempts to impersonate banned user
        const response = await page.request.post('/api/auth/admin/impersonate-user', {
          data: {
            userId: targetUserId,
          },
        })

        // THEN: Returns 403 Forbidden (cannot impersonate banned users)
        // 403 OK: admin-to-banned-user business-rule rejection — same case as the API-AUTH-ADMIN-IMPERSONATE-USER-005 @spec twin; the caller has admin-level visibility of the target so there is no enumeration risk
        expect(response.status()).toBe(403)
      })

      await test.step('API-AUTH-ADMIN-IMPERSONATE-USER-001: Returns 200 OK with impersonation session', async () => {
        // Unban the target user first (for this test)
        await page.request.post('/api/auth/admin/unban-user', {
          data: { userId: targetUserId },
        })

        // WHEN: Admin impersonates the user
        const response = await page.request.post('/api/auth/admin/impersonate-user', {
          data: {
            userId: targetUserId,
          },
        })

        // THEN: Returns 200 OK with impersonation session
        expect(response.status()).toBe(200)

        const data = await response.json()
        expect(data).toHaveProperty('session')
        expect(data).toHaveProperty('user')
      })

      await test.step('API-AUTH-ADMIN-IMPERSONATE-USER-007: Returns 403 Forbidden for an admin-tier target', async () => {
        // The step above left an impersonation session on the page context;
        // sign back in as the admin before exercising the guard.
        await signIn({ email: 'admin@example.com', password: 'AdminPass123!' })

        // Promote the target to the admin-tier `operator` role
        await adminSetRole(targetUserId, 'operator')

        // WHEN: Admin attempts to impersonate the admin-tier user
        const response = await page.request.post('/api/auth/admin/impersonate-user', {
          data: { userId: targetUserId },
        })

        // THEN: Returns 403 with Better Auth's own wording. No dashboard-tier role can be
        // impersonated.
        // 403 OK: admin-to-admin business-rule rejection — the caller already has admin-level visibility of the target via /admin/list-users, so there is no resource enumeration risk and a 404 would be misleading. Mirrors the identical adjudication on the @spec twin API-AUTH-ADMIN-IMPERSONATE-USER-007 above.
        expect(response.status()).toBe(403)
        expect((await response.json()).message).toBe('You cannot impersonate admins')
      })

      // ── Story: API-AUTH-ADMIN-IMPERSONATE-USER-REGRESSION-2 ──
      {
        let { memberId, adminId } =
          await test.step('API-AUTH-ADMIN-IMPERSONATE-USER-REGRESSION-2: starting an impersonation leaves a durable entry naming the admin and the account', async () => {
            const memberId = ''
            const adminId = ''
            return { memberId, adminId }
          })

        await test.step('Setup: an admin and a member', async () => {
          await startServerWithSchema(
            { name: 'test-app', auth: { strategies: [{ type: 'emailAndPassword' }] } },
            {
              freshDatabase: true,
              adminBootstrap: {
                email: 'admin@example.com',
                password: 'AdminPass123!',
                name: 'Admin User',
              },
            }
          )
          memberId = (
            await signUp({
              email: 'kim.support@example.com',
              password: 'KimPass123!',
              name: 'Kim Customer',
            })
          ).user.id
          adminId = (await signIn({ email: 'admin@example.com', password: 'AdminPass123!' })).user
            .id
        })

        await test.step('API-AUTH-ADMIN-IMPERSONATE-USER-008: records which admin started impersonating which account', async () => {
          const started = await page.request.post('/api/auth/admin/impersonate-user', {
            data: { userId: memberId },
          })
          expect(started.status()).toBe(200)
          await signIn({ email: 'admin@example.com', password: 'AdminPass123!' })
          const response = await page.request.get(
            '/api/admin/audit-log?action=user.impersonation.started'
          )
          const entries = decodeOrThrow(auditLogListResponseSchema)(await response.json()).items
          expect(entries).toHaveLength(1)
          expect(entries[0]).toMatchObject({
            actor: { id: adminId, type: 'user' },
            resource: { type: 'user', id: memberId },
            severity: 'warning',
            result: 'success',
          })
        })
      }
    }
  )
})
