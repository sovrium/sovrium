/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { decodeOrThrow } from '@/domain/kernel/config-parsing/decode'
import { auditLogListResponseSchema } from '@/domain/models/api/admin/audit-log/entry'
import { test, expect } from '@/specs/fixtures'
import type { APIRequestContext } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * The audit-log entries recorded for admin-set passwords, read the way an
 * operator reads them: through `GET /api/admin/audit-log`, narrowed by action on
 * the server, so nothing is filtered into existence in JavaScript.
 */
const readPasswordSetEntries = async (request: APIRequestContext) => {
  const response = await request.get('/api/admin/audit-log?action=user.password.set')
  expect(response.status()).toBe(200)
  return decodeOrThrow(auditLogListResponseSchema)(await response.json()).items
}

/**
 * E2E Tests for Admin: Set user password
 *
 * Source: specs/api/paths/auth/admin/set-user-password/post.json
 *
 * Test Organization:
 * 1. @spec tests - One per spec in schema (7 tests) - Exhaustive acceptance criteria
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

test.describe('US-USER-MGMT-ADMIN-USER-MANAGEMENT-005: Admin: Set user password', () => {
  // ============================================================================
  // @spec tests - EXHAUSTIVE coverage of all acceptance criteria
  // ============================================================================

  test(
    'API-AUTH-ADMIN-SET-USER-PASSWORD-001: should return 200 OK and update password',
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
        password: 'OldPassword123!',
        name: 'Target User',
      })

      // Sign back in as admin (signUp auto-signs in as new user)
      await signIn({
        email: 'admin@example.com',
        password: 'AdminPass123!',
      })

      // WHEN: Admin sets new password for user
      const response = await page.request.post('/api/auth/admin/set-user-password', {
        data: {
          userId: targetUser.user.id,
          newPassword: 'NewSecurePass123!',
        },
      })

      // THEN: Returns 200 OK and updates user password
      expect(response.status()).toBe(200)

      const data = await response.json()
      expect(data).toHaveProperty('status', true)

      // Verify user can sign in with new password
      const signInResponse = await page.request.post('/api/auth/sign-in/email', {
        data: {
          email: 'target@example.com',
          password: 'NewSecurePass123!',
        },
      })
      expect(signInResponse.status()).toBe(200)
    }
  )

  // The read-back of the target's sessions is what makes this criterion mean anything.
  //
  // Note that `revokeOtherSessions` below is INERT: Better Auth's
  // `setUserPasswordBodySchema`
  // (vendor/better-auth/packages/better-auth/src/plugins/admin/routes.ts:1644)
  // accepts EXACTLY `newPassword` and `userId`, so it is parsed away. Sovrium
  // revokes unconditionally after a successful set, so there is no request-level opt-in. The
  // regression step asserts the same effect WITHOUT the flag.
  test(
    'API-AUTH-ADMIN-SET-USER-PASSWORD-002: should return 200 OK and revoke all user sessions',
    { tag: ['@spec', '@domain:user-mgmt'] },
    async ({ page, startServerWithSchema, signUp, signIn }) => {
      // GIVEN: An authenticated admin user and a user with multiple sessions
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
      const target = await signUp({
        email: 'target@example.com',
        password: 'OldPassword123!',
        name: 'Target User',
      })

      // Create multiple sessions for target user
      await signIn({ email: 'target@example.com', password: 'OldPassword123!' })
      await signIn({ email: 'target@example.com', password: 'OldPassword123!' })

      // Sign back in as admin
      await signIn({ email: 'admin@example.com', password: 'AdminPass123!' })

      // Positive control: the target really has live sessions to revoke. Without
      // this, the after-state assertion below would be satisfied by a target who
      // never had a session in the first place.
      const before = await page.request.post('/api/auth/admin/list-user-sessions', {
        data: { userId: target.user.id },
      })
      expect(before.status()).toBe(200)
      const beforeSessions = (await before.json()).sessions as unknown[]
      expect(beforeSessions.length).toBeGreaterThan(0)

      // WHEN: Admin sets password with revokeOtherSessions enabled
      const response = await page.request.post('/api/auth/admin/set-user-password', {
        data: {
          // Use the real Better-Auth user id (random string, not a sequential '2'): the endpoint
          // answers 404 for an id nobody holds.
          userId: target.user.id,
          newPassword: 'NewSecurePass123!',
          revokeOtherSessions: true,
        },
      })

      // THEN: Returns 200 OK
      expect(response.status()).toBe(200)

      const data = await response.json()
      expect(data).toHaveProperty('status', true)

      // AND — the security-relevant half, which the response echo cannot show —
      // the sessions actually died.
      const after = await page.request.post('/api/auth/admin/list-user-sessions', {
        data: { userId: target.user.id },
      })
      expect(after.status()).toBe(200)
      const afterSessions = (await after.json()).sessions as unknown[]
      expect(afterSessions).toHaveLength(0)
    }
  )

  test(
    'API-AUTH-ADMIN-SET-USER-PASSWORD-003: should return 400 Bad Request without required fields',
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
      const response = await page.request.post('/api/auth/admin/set-user-password', {
        data: {},
      })

      // THEN: Returns 400 Bad Request with validation errors
      expect(response.status()).toBe(400)

      const data = await response.json()
      expect(data).toHaveProperty('message')
    }
  )

  test(
    'API-AUTH-ADMIN-SET-USER-PASSWORD-004: should return 400 Bad Request with short password',
    { tag: ['@spec', '@domain:user-mgmt'] },
    async ({ page, startServerWithSchema, signUp, signIn }) => {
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
      await signUp({
        email: 'target@example.com',
        password: 'OldPassword123!',
        name: 'Target User',
      })

      // Sign back in as admin (signUp auto-signs in as new user)
      await signIn({ email: 'admin@example.com', password: 'AdminPass123!' })

      // WHEN: Admin submits password shorter than 8 characters
      const response = await page.request.post('/api/auth/admin/set-user-password', {
        data: {
          userId: '2',
          newPassword: 'short',
        },
      })

      // THEN: Returns 400 Bad Request with validation error
      expect(response.status()).toBe(400)

      const data = await response.json()
      expect(data).toHaveProperty('message')
    }
  )

  test(
    'API-AUTH-ADMIN-SET-USER-PASSWORD-005: should return 401 Unauthorized without authentication',
    { tag: ['@spec', '@domain:user-mgmt'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: A running server (no authenticated user)
      await startServerWithSchema({
        name: 'test-app',
        auth: {
          strategies: [{ type: 'emailAndPassword' }],
        },
      })

      // WHEN: Unauthenticated user attempts to set password
      const response = await page.request.post('/api/auth/admin/set-user-password', {
        data: {
          userId: '2',
          newPassword: 'NewSecurePass123!',
        },
      })

      // THEN: Returns 401 Unauthorized
      expect(response.status()).toBe(401)
    }
  )

  test(
    'API-AUTH-ADMIN-SET-USER-PASSWORD-006: should return 404 Not Found for non-admin user',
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
        password: 'OldPassword123!',
        name: 'Target User',
      })

      // WHEN: Regular user attempts to set another user's password
      const response = await page.request.post('/api/auth/admin/set-user-password', {
        data: {
          userId: '2',
          newPassword: 'NewSecurePass123!',
        },
      })

      // THEN: Returns 404 Not Found (S1 anti-enumeration — hide admin endpoint from non-admin)
      expect(response.status()).toBe(404)
    }
  )

  test(
    'API-AUTH-ADMIN-SET-USER-PASSWORD-007: should return 404 for non-existent user (anti-enumeration)',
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

      // WHEN: Admin attempts to set password for non-existent user
      const response = await page.request.post('/api/auth/admin/set-user-password', {
        data: {
          userId: '999',
          newPassword: 'NewSecurePass123!',
        },
      })

      // THEN: Returns 404 — Better Auth 1.6.19 added a user-existence check to the admin
      // set-user-password endpoint, which matches Sovrium's S1 anti-enumeration 404 convention
      expect(response.status()).toBe(404)
    }
  )

  // A refused set-password must not do the one thing a successful one does to
  // the account: end its sessions. A typo'd password from an admin logs nobody out.
  test(
    'API-AUTH-ADMIN-SET-USER-PASSWORD-008: should keep every session of the target alive when the set-password is refused',
    { tag: ['@spec', '@domain:user-mgmt'] },
    async ({ page, startServerWithSchema, signUp, signIn }) => {
      // GIVEN: An admin, and a target signed in on two devices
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
        email: 'ines.fieldwork@example.com',
        password: 'InesPass123!',
        name: 'Ines Fieldwork',
      })
      await signIn({ email: 'ines.fieldwork@example.com', password: 'InesPass123!' })
      await signIn({ email: 'admin@example.com', password: 'AdminPass123!' })

      const listSessions = async () => {
        const response = await page.request.post('/api/auth/admin/list-user-sessions', {
          data: { userId: target.user.id },
        })
        expect(response.status()).toBe(200)
        return (await response.json()).sessions as readonly { readonly id: string }[]
      }
      const before = await listSessions()
      // Positive control: there is something a wrongful revocation could remove
      expect(before.length).toBeGreaterThan(0)

      // WHEN: The admin sends a password that is too short, then one that is
      // too long — both refused before anything is written
      const tooShort = await page.request.post('/api/auth/admin/set-user-password', {
        data: { userId: target.user.id, newPassword: 'short' },
      })
      expect(tooShort.status()).toBe(400)
      const tooLong = await page.request.post('/api/auth/admin/set-user-password', {
        data: { userId: target.user.id, newPassword: 'L0ng!'.repeat(40) },
      })
      expect(tooLong.status()).toBe(400)

      // THEN: Every one of the target's sessions is still there
      const after = await listSessions()
      expect(after.map((session) => session.id).toSorted()).toEqual(
        before.map((session) => session.id).toSorted()
      )

      // AND: The old password still works — the refusal changed nothing at all
      const stillValid = await page.request.post('/api/auth/sign-in/email', {
        data: { email: 'ines.fieldwork@example.com', password: 'InesPass123!' },
      })
      expect(stillValid.status()).toBe(200)
    }
  )

  test(
    'API-AUTH-ADMIN-SET-USER-PASSWORD-009: should record an admin-set password in the audit log, naming the admin and the account but never the password; a refused set records nothing',
    { tag: ['@spec', '@domain:user-mgmt'] },
    async ({ page, startServerWithSchema, signUp, signIn }) => {
      // GIVEN: An admin and a member locked out of their account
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
        email: 'noah.lockedout@example.com',
        password: 'NoahPass123!',
        name: 'Noah Lockedout',
      })
      const admin = await signIn({ email: 'admin@example.com', password: 'AdminPass123!' })

      // WHEN: The admin's first attempt is refused (too short), the second stands
      const refused = await page.request.post('/api/auth/admin/set-user-password', {
        data: { userId: target.user.id, newPassword: 'short' },
      })
      expect(refused.status()).toBe(400)
      expect(await readPasswordSetEntries(page.request)).toHaveLength(0)

      const newPassword = 'Tempor4ry-Reset-2026!'
      const accepted = await page.request.post('/api/auth/admin/set-user-password', {
        data: { userId: target.user.id, newPassword },
      })
      expect(accepted.status()).toBe(200)

      // THEN: Exactly one entry: the admin as actor, the account by its id
      const entries = await readPasswordSetEntries(page.request)
      expect(entries).toHaveLength(1)
      expect(entries[0]).toMatchObject({
        action: 'user.password.set',
        actor: { id: admin.user.id, type: 'user', role: 'admin' },
        resource: { type: 'user', id: target.user.id },
        result: 'success',
      })

      // AND: Neither the password nor the account's address or name is in it
      const serialised = JSON.stringify(entries[0])
      expect(serialised).not.toContain(newPassword)
      expect(serialised).not.toContain('noah.lockedout@example.com')
      expect(serialised).not.toContain('Noah Lockedout')
    }
  )

  // ============================================================================
  // @regression test - OPTIMIZED integration confidence check
  // ============================================================================

  test(
    'API-AUTH-ADMIN-SET-USER-PASSWORD-REGRESSION: admin can complete full set-user-password workflow',
    { tag: ['@regression', '@domain:user-mgmt'] },
    async ({ page, startServerWithSchema, signUp, signIn }) => {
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

      await test.step('API-AUTH-ADMIN-SET-USER-PASSWORD-005: Returns 401 Unauthorized without authentication', async () => {
        // WHEN: Unauthenticated user attempts to set password
        const response = await page.request.post('/api/auth/admin/set-user-password', {
          data: {
            userId: '2',
            newPassword: 'NewSecurePass123!',
          },
        })

        // THEN: Returns 401 Unauthorized
        expect(response.status()).toBe(401)
      })

      await test.step('Setup: Create target and regular users', async () => {
        // Create target and regular users for testing (admin already created via adminBootstrap)
        const target = await signUp({
          email: 'target@example.com',
          password: 'OldPassword123!',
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

      await test.step('API-AUTH-ADMIN-SET-USER-PASSWORD-006: Returns 404 Not Found for non-admin user', async () => {
        // Sign in as regular user (non-admin)
        await signIn({ email: 'user@example.com', password: 'UserPass123!' })

        // WHEN: Regular user attempts to set another user's password
        const response = await page.request.post('/api/auth/admin/set-user-password', {
          data: {
            userId: targetUserId,
            newPassword: 'NewSecurePass123!',
          },
        })

        // THEN: Returns 404 Not Found (S1 anti-enumeration — hide admin endpoint from non-admin)
        expect(response.status()).toBe(404)
      })

      await test.step('API-AUTH-ADMIN-SET-USER-PASSWORD-003: Returns 400 Bad Request without required fields', async () => {
        // Sign in as admin
        await signIn({ email: 'admin@example.com', password: 'AdminPass123!' })

        // WHEN: Admin submits request without required fields
        const response = await page.request.post('/api/auth/admin/set-user-password', {
          data: {},
        })

        // THEN: Returns 400 Bad Request with validation errors
        expect(response.status()).toBe(400)

        const data = await response.json()
        expect(data).toHaveProperty('message')
      })

      await test.step('API-AUTH-ADMIN-SET-USER-PASSWORD-004: Returns 400 Bad Request with short password', async () => {
        // WHEN: Admin submits password shorter than 8 characters
        const response = await page.request.post('/api/auth/admin/set-user-password', {
          data: {
            userId: targetUserId,
            newPassword: 'short',
          },
        })

        // THEN: Returns 400 Bad Request with validation error
        expect(response.status()).toBe(400)

        const data = await response.json()
        expect(data).toHaveProperty('message')
      })

      await test.step('API-AUTH-ADMIN-SET-USER-PASSWORD-007: Returns 404 for non-existent user (anti-enumeration)', async () => {
        // WHEN: Admin attempts to set password for non-existent user
        const response = await page.request.post('/api/auth/admin/set-user-password', {
          data: {
            userId: '999',
            newPassword: 'NewSecurePass123!',
          },
        })

        // THEN: Returns 404 — Better Auth 1.6.19 added a user-existence check to the admin
        // set-user-password endpoint, which matches Sovrium's S1 anti-enumeration 404 convention
        expect(response.status()).toBe(404)
      })

      await test.step('API-AUTH-ADMIN-SET-USER-PASSWORD-001: Returns 200 OK and updates password', async () => {
        // WHEN: Admin sets new password for user
        const response = await page.request.post('/api/auth/admin/set-user-password', {
          data: {
            userId: targetUserId,
            newPassword: 'NewSecurePass123!',
          },
        })

        // THEN: Returns 200 OK and updates user password
        expect(response.status()).toBe(200)

        const data = await response.json()
        expect(data).toHaveProperty('status', true)

        // Verify user can sign in with new password
        const signInResponse = await page.request.post('/api/auth/sign-in/email', {
          data: {
            email: 'target@example.com',
            password: 'NewSecurePass123!',
          },
        })
        expect(signInResponse.status()).toBe(200)
      })

      await test.step("API-AUTH-ADMIN-SET-USER-PASSWORD-002: setting a password ends the target's existing sessions", async () => {
        // The revocation is UNCONDITIONAL — Better Auth's `setUserPasswordBodySchema` accepts only
        // `userId` and `newPassword`, so a request-level `revokeOtherSessions` opt-in would be a
        // switch that could never be turned on. No such flag is sent below, on purpose: sending one
        // and passing would not distinguish "the flag worked" from "it was parsed away and
        // revocation happens regardless".

        // The target signed in at the end of -001; add a second session so the
        // assertion is about revoking a SET, not one stray cookie.
        await signIn({ email: 'target@example.com', password: 'NewSecurePass123!' })
        await signIn({ email: 'admin@example.com', password: 'AdminPass123!' })

        // Positive control: there really is something to revoke. Without it the
        // after-state below would be satisfied by a target who never had a
        // session at all.
        const before = await page.request.post('/api/auth/admin/list-user-sessions', {
          data: { userId: targetUserId },
        })
        expect(before.status()).toBe(200)
        expect(((await before.json()).sessions as unknown[]).length).toBeGreaterThan(0)

        // WHEN: the admin rotates the password again
        const response = await page.request.post('/api/auth/admin/set-user-password', {
          data: { userId: targetUserId, newPassword: 'RotatedPass456!' },
        })
        expect(response.status()).toBe(200)

        // THEN — the security-relevant half, which the response echo cannot
        // show: the sessions minted with the old password are gone. An admin
        // resets a password because it can no longer be trusted, so leaving
        // those alive would only stop the holder signing in AGAIN.
        const after = await page.request.post('/api/auth/admin/list-user-sessions', {
          data: { userId: targetUserId },
        })
        expect(after.status()).toBe(200)
        expect((await after.json()).sessions as unknown[]).toHaveLength(0)

        // AND the rotation itself took: the new password works.
        const signInResponse = await page.request.post('/api/auth/sign-in/email', {
          data: { email: 'target@example.com', password: 'RotatedPass456!' },
        })
        expect(signInResponse.status()).toBe(200)
      })

      // ── Story: API-AUTH-ADMIN-SET-USER-PASSWORD-REGRESSION-2 ──
      {
        let { targetId, adminId } =
          await test.step('API-AUTH-ADMIN-SET-USER-PASSWORD-REGRESSION-2: a refused set-password changes nothing, and one that stands is on the audit trail', async () => {
            const targetId = ''
            const adminId = ''
            return { targetId, adminId }
          })

        await test.step('Setup: an admin and a member signed in on two devices', async () => {
          await startServerWithSchema(
            {
              name: 'test-app',
              auth: { strategies: [{ type: 'emailAndPassword' }] },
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
          const target = await signUp({
            email: 'noah.lockedout@example.com',
            password: 'NoahPass123!',
            name: 'Noah Lockedout',
          })
          targetId = target.user.id
          await signIn({ email: 'noah.lockedout@example.com', password: 'NoahPass123!' })
          adminId = (await signIn({ email: 'admin@example.com', password: 'AdminPass123!' })).user
            .id
        })

        await test.step('API-AUTH-ADMIN-SET-USER-PASSWORD-008: a refused set-password keeps every session of the target alive', async () => {
          const listSessionIds = async () => {
            const response = await page.request.post('/api/auth/admin/list-user-sessions', {
              data: { userId: targetId },
            })
            expect(response.status()).toBe(200)
            return ((await response.json()).sessions as readonly { readonly id: string }[])
              .map((session) => session.id)
              .toSorted()
          }
          const before = await listSessionIds()
          expect(before.length).toBeGreaterThan(0)

          const tooShort = await page.request.post('/api/auth/admin/set-user-password', {
            data: { userId: targetId, newPassword: 'short' },
          })
          expect(tooShort.status()).toBe(400)
          const tooLong = await page.request.post('/api/auth/admin/set-user-password', {
            data: { userId: targetId, newPassword: 'L0ng!'.repeat(40) },
          })
          expect(tooLong.status()).toBe(400)

          expect(await listSessionIds()).toEqual(before)
        })

        await test.step('API-AUTH-ADMIN-SET-USER-PASSWORD-009: only the set-password that stood is recorded, without the password', async () => {
          expect(await readPasswordSetEntries(page.request)).toHaveLength(0)

          const newPassword = 'Tempor4ry-Reset-2026!'
          const accepted = await page.request.post('/api/auth/admin/set-user-password', {
            data: { userId: targetId, newPassword },
          })
          expect(accepted.status()).toBe(200)

          const entries = await readPasswordSetEntries(page.request)
          expect(entries).toHaveLength(1)
          expect(entries[0]).toMatchObject({
            action: 'user.password.set',
            actor: { id: adminId, type: 'user', role: 'admin' },
            resource: { type: 'user', id: targetId },
            result: 'success',
          })
          const serialised = JSON.stringify(entries[0])
          expect(serialised).not.toContain(newPassword)
          expect(serialised).not.toContain('noah.lockedout@example.com')
        })
      }
    }
  )
})
