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
import type { APIRequestContext } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * The impersonation entries of the admin audit log, oldest first, read through
 * `GET /api/admin/audit-log` exactly as an operator reads them. Each action is
 * narrowed on the server; nothing is filtered in JavaScript.
 */
const readImpersonationEntries = async (request: APIRequestContext) => {
  const read = async (action: string) => {
    const response = await request.get(`/api/admin/audit-log?action=${action}`)
    expect(response.status()).toBe(200)
    return decodeOrThrow(auditLogListResponseSchema)(await response.json()).items
  }
  return {
    started: await read('user.impersonation.started'),
    stopped: await read('user.impersonation.stopped'),
  }
}

/**
 * E2E Tests for Admin: Stop Impersonating
 *
 * Endpoint: POST /api/auth/admin/stop-impersonating
 * Better Auth Admin Plugin: stopImpersonation
 */

test.describe('US-USER-MGMT-ADMIN-USER-MANAGEMENT-009: Admin: Stop Impersonating', () => {
  test(
    'API-AUTH-ADMIN-STOP-IMPERSONATING-001: should return 200 OK when stopping impersonation',
    { tag: ['@spec', '@domain:user-mgmt'] },
    async ({ startServerWithSchema, signUp, signIn, request }) => {
      // GIVEN: Admin currently impersonating a user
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
            password: 'Password123!',
            name: 'Admin User',
          },
        }
      )

      const targetUser = await signUp({
        email: 'user@example.com',
        password: 'Password123!',
        name: 'Regular User',
      })

      // Re-establish admin session (signUp switched to target user's session)
      await signIn({
        email: 'admin@example.com',
        password: 'Password123!',
      })

      await request.post('/api/auth/admin/impersonate-user', {
        data: { userId: targetUser.user.id },
      })

      // WHEN: Admin stops impersonating
      const response = await request.post('/api/auth/admin/stop-impersonating')

      // THEN: Should return 200 OK
      expect(response.status()).toBe(200)
    }
  )

  test(
    'API-AUTH-ADMIN-STOP-IMPERSONATING-002: should restore admin session',
    { tag: ['@spec', '@domain:user-mgmt'] },
    async ({ startServerWithSchema, signUp, signIn, request }) => {
      // GIVEN: Admin impersonating a user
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
            password: 'Password123!',
            name: 'Admin User',
          },
        }
      )

      const targetUser = await signUp({
        email: 'user@example.com',
        password: 'Password123!',
        name: 'Regular User',
      })

      // Re-establish admin session (signUp switched to target user's session)
      const admin = await signIn({
        email: 'admin@example.com',
        password: 'Password123!',
      })

      await request.post('/api/auth/admin/impersonate-user', {
        data: { userId: targetUser.user.id },
      })

      // WHEN: Admin stops impersonating
      await request.post('/api/auth/admin/stop-impersonating')

      // THEN: Session should be restored to admin
      const sessionResponse = await request.get('/api/auth/get-session')
      const session = await sessionResponse.json()
      expect(session.user.id).toBe(admin.user.id)
      expect(session.user.email).toBe('admin@example.com')
      expect(session.impersonating).toBeFalsy()
    }
  )

  test(
    'API-AUTH-ADMIN-STOP-IMPERSONATING-003: should terminate impersonation session',
    { tag: ['@spec', '@domain:user-mgmt'] },
    async ({ startServerWithSchema, createAuthenticatedUser, signUp, request }) => {
      // GIVEN: Admin impersonating a user
      await startServerWithSchema({
        name: 'test-app',
        auth: {
          strategies: [{ type: 'emailAndPassword' }],
        },
      })
      await createAuthenticatedUser({
        email: 'admin@example.com',
        password: 'Password123!',
      })

      const targetUser = await signUp({
        email: 'user@example.com',
        password: 'Password123!',
        name: 'Regular User',
      })

      await request.post('/api/auth/admin/impersonate-user', {
        data: { userId: targetUser.user.id },
      })

      // WHEN: Admin stops impersonating
      await request.post('/api/auth/admin/stop-impersonating')

      // THEN: Impersonation session metadata should be cleared
      const sessionResponse = await request.get('/api/auth/get-session')
      const session = await sessionResponse.json()
      expect(session.impersonatedBy).toBeUndefined()
      expect(session.originalSession).toBeUndefined()
    }
  )

  test(
    'API-AUTH-ADMIN-STOP-IMPERSONATING-004: should return 400 when not impersonating',
    { tag: ['@spec', '@domain:user-mgmt'] },
    async ({ startServerWithSchema, createAuthenticatedUser, request }) => {
      // GIVEN: Admin not currently impersonating anyone
      await startServerWithSchema({
        name: 'test-app',
        auth: {
          strategies: [{ type: 'emailAndPassword' }],
        },
      })
      await createAuthenticatedUser({
        email: 'admin@example.com',
        password: 'Password123!',
      })

      // WHEN: Trying to stop impersonation when not impersonating
      const response = await request.post('/api/auth/admin/stop-impersonating')

      // THEN: Should return 400 Bad Request
      expect(response.status()).toBe(400)
      const error = await response.json()
      expect(error.message).toContain('not impersonating')
    }
  )

  test(
    'API-AUTH-ADMIN-STOP-IMPERSONATING-005: should return 401 when not authenticated',
    { tag: ['@spec', '@domain:user-mgmt'] },
    async ({ startServerWithSchema, request }) => {
      // GIVEN: An unauthenticated request
      await startServerWithSchema({
        name: 'test-app',
        auth: {
          strategies: [{ type: 'emailAndPassword' }],
        },
      })

      // WHEN: Trying to stop impersonation without authentication
      const response = await request.post('/api/auth/admin/stop-impersonating')

      // THEN: Should return 401 Unauthorized
      expect(response.status()).toBe(401)
    }
  )

  test(
    'API-AUTH-ADMIN-STOP-IMPERSONATING-006: should record that the admin, not the impersonated account, stopped impersonating',
    { tag: ['@spec', '@domain:user-mgmt'] },
    async ({ startServerWithSchema, signUp, signIn, request }) => {
      // GIVEN: An admin currently acting as a member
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
            password: 'Password123!',
            name: 'Admin User',
          },
        }
      )
      const member = await signUp({
        email: 'mona.customer@example.com',
        password: 'Password123!',
        name: 'Mona Customer',
      })
      const admin = await signIn({ email: 'admin@example.com', password: 'Password123!' })
      const started = await request.post('/api/auth/admin/impersonate-user', {
        data: { userId: member.user.id },
      })
      expect(started.status()).toBe(200)

      // WHEN: The admin stops impersonating — a request made while the session
      // still reads as the member
      const stopped = await request.post('/api/auth/admin/stop-impersonating')
      expect(stopped.status()).toBe(200)

      // THEN: The trail holds the start and the stop of this one impersonation,
      // and the stop is attributed to the admin who was acting, never to the
      // account that was being acted as
      const entries = await readImpersonationEntries(request)
      expect(entries.started).toHaveLength(1)
      expect(entries.stopped).toHaveLength(1)
      expect(entries.stopped[0]).toMatchObject({
        action: 'user.impersonation.stopped',
        actor: { id: admin.user.id, type: 'user' },
        resource: { type: 'user', id: member.user.id },
        severity: 'warning',
        result: 'success',
        transport: 'api',
      })
      expect(Date.parse(entries.stopped[0]!.timestamp)).toBeGreaterThanOrEqual(
        Date.parse(entries.started[0]!.timestamp)
      )

      // AND (control): a stop with nothing to stop is refused and adds no entry
      const idle = await request.post('/api/auth/admin/stop-impersonating')
      expect(idle.status()).toBe(400)
      expect((await readImpersonationEntries(request)).stopped).toHaveLength(1)
    }
  )

  test(
    'API-AUTH-ADMIN-STOP-IMPERSONATING-007: should keep the impersonation entries after the impersonated account is erased',
    { tag: ['@spec', '@domain:user-mgmt'] },
    async ({ startServerWithSchema, signUp, signIn, request, executeQuery }) => {
      // GIVEN: An admin who impersonated a member and stopped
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
            password: 'Password123!',
            name: 'Admin User',
          },
        }
      )
      const member = await signUp({
        email: 'noah.leaving@example.com',
        password: 'Password123!',
        name: 'Noah Leaving',
      })
      const admin = await signIn({ email: 'admin@example.com', password: 'Password123!' })
      expect(
        (
          await request.post('/api/auth/admin/impersonate-user', {
            data: { userId: member.user.id },
          })
        ).status()
      ).toBe(200)
      expect((await request.post('/api/auth/admin/stop-impersonating')).status()).toBe(200)

      // WHEN: The member deletes their account and the erasure runs — which
      // removes every session they held, including the one whose
      // `impersonated_by` names the administrator
      await signIn({ email: 'noah.leaving@example.com', password: 'Password123!' })
      expect(
        (await request.post('/api/account/delete', { data: { confirm: true } })).status()
      ).toBe(202)
      await executeQuery(
        `UPDATE auth."user" SET "scheduledErasureAt" = NOW() - INTERVAL '1 day' WHERE id = $1`,
        [member.user.id]
      )
      const purged = await request.post('/api/account/purge-due', {
        headers: { 'X-Internal-Scheduler-Token': TEST_INTERNAL_SCHEDULER_TOKEN },
      })
      expect(purged.status()).toBe(200)
      const sessions = await executeQuery(`SELECT id FROM auth.session WHERE user_id = $1`, [
        member.user.id,
      ])
      expect(sessions.rows).toHaveLength(0)

      // THEN: Both entries are still on the admin's trail, naming the erased
      // account by its id alone — no address, no name
      await signIn({ email: 'admin@example.com', password: 'Password123!' })
      const entries = await readImpersonationEntries(request)
      expect(entries.started).toHaveLength(1)
      expect(entries.stopped).toHaveLength(1)
      for (const entry of [entries.started[0]!, entries.stopped[0]!]) {
        expect(entry).toMatchObject({
          actor: { id: admin.user.id, type: 'user' },
          resource: { type: 'user', id: member.user.id },
        })
        expect(JSON.stringify(entry)).not.toContain('noah.leaving@example.com')
        expect(JSON.stringify(entry)).not.toContain('Noah Leaving')
      }
    }
  )

  test(
    'API-AUTH-ADMIN-STOP-IMPERSONATING-REGRESSION: admin impersonation lifecycle workflow',
    { tag: ['@regression', '@domain:user-mgmt'] },
    async ({ startServerWithSchema, signUp, signIn, request, executeQuery }) => {
      test.setTimeout(60_000)

      // Setup: Start server with admin impersonation enabled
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
            password: 'Password123!',
            name: 'Admin User',
          },
        }
      )

      await test.step('API-AUTH-ADMIN-STOP-IMPERSONATING-005: Returns 401 when not authenticated', async () => {
        // WHEN: Trying to stop impersonation without authentication
        const response = await request.post('/api/auth/admin/stop-impersonating')

        // THEN: Should return 401 Unauthorized
        expect(response.status()).toBe(401)
      })

      // Setup: Create target user
      const targetUser = await signUp({
        email: 'user@example.com',
        password: 'Password123!',
        name: 'Regular User',
      })

      // Re-establish admin session (signUp switched to target user's session)
      const admin = await signIn({
        email: 'admin@example.com',
        password: 'Password123!',
      })

      await test.step('API-AUTH-ADMIN-STOP-IMPERSONATING-004: Returns 400 when not impersonating', async () => {
        // WHEN: Trying to stop impersonation when not impersonating
        const response = await request.post('/api/auth/admin/stop-impersonating')

        // THEN: Should return 400 Bad Request
        expect(response.status()).toBe(400)
        const error = await response.json()
        expect(error.message).toContain('not impersonating')
      })

      // Start impersonation for next tests
      await request.post('/api/auth/admin/impersonate-user', {
        data: { userId: targetUser.user.id },
      })

      await test.step('API-AUTH-ADMIN-STOP-IMPERSONATING-001: Returns 200 OK when stopping impersonation', async () => {
        // WHEN: Admin stops impersonating
        const response = await request.post('/api/auth/admin/stop-impersonating')

        // THEN: Should return 200 OK
        expect(response.status()).toBe(200)
      })

      // Restart impersonation to test session restoration
      await signIn({
        email: 'admin@example.com',
        password: 'Password123!',
      })
      await request.post('/api/auth/admin/impersonate-user', {
        data: { userId: targetUser.user.id },
      })

      await test.step('API-AUTH-ADMIN-STOP-IMPERSONATING-003: Terminates impersonation session', async () => {
        // Re-establish admin session and start impersonation
        await signIn({
          email: 'admin@example.com',
          password: 'Password123!',
        })
        await request.post('/api/auth/admin/impersonate-user', {
          data: { userId: targetUser.user.id },
        })

        // WHEN: Admin stops impersonating
        await request.post('/api/auth/admin/stop-impersonating')

        // THEN: Impersonation session metadata should be cleared
        const sessionResponse = await request.get('/api/auth/get-session')
        const session = await sessionResponse.json()
        expect(session.impersonatedBy).toBeUndefined()
        expect(session.originalSession).toBeUndefined()
      })

      await test.step('API-AUTH-ADMIN-STOP-IMPERSONATING-002: Restores admin session', async () => {
        // WHEN: Admin stops impersonating
        await request.post('/api/auth/admin/stop-impersonating')

        // THEN: Session should be restored to admin
        const sessionResponse = await request.get('/api/auth/get-session')
        const session = await sessionResponse.json()
        expect(session.user.id).toBe(admin.user.id)
        expect(session.user.email).toBe('admin@example.com')
        expect(session.impersonating).toBeFalsy()
      })

      // ── Story: API-AUTH-ADMIN-STOP-IMPERSONATING-REGRESSION-2 ──
      {
        let { memberId, adminId } =
          await test.step('API-AUTH-ADMIN-STOP-IMPERSONATING-REGRESSION-2: the start and stop of an impersonation stay on the trail, even after the account is erased', async () => {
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
                password: 'Password123!',
                name: 'Admin User',
              },
            }
          )
          memberId = (
            await signUp({
              email: 'noah.leaving@example.com',
              password: 'Password123!',
              name: 'Noah Leaving',
            })
          ).user.id
          adminId = (await signIn({ email: 'admin@example.com', password: 'Password123!' })).user.id
        })

        await test.step('API-AUTH-ADMIN-STOP-IMPERSONATING-006: the stop is attributed to the admin', async () => {
          expect(
            (
              await request.post('/api/auth/admin/impersonate-user', { data: { userId: memberId } })
            ).status()
          ).toBe(200)
          expect((await request.post('/api/auth/admin/stop-impersonating')).status()).toBe(200)
          const entries = await readImpersonationEntries(request)
          expect(entries.started).toHaveLength(1)
          expect(entries.stopped).toHaveLength(1)
          expect(entries.stopped[0]).toMatchObject({
            actor: { id: adminId, type: 'user' },
            resource: { type: 'user', id: memberId },
          })
        })

        await test.step('API-AUTH-ADMIN-STOP-IMPERSONATING-007: both entries outlive the erasure of the impersonated account', async () => {
          await signIn({ email: 'noah.leaving@example.com', password: 'Password123!' })
          expect(
            (await request.post('/api/account/delete', { data: { confirm: true } })).status()
          ).toBe(202)
          await executeQuery(
            `UPDATE auth."user" SET "scheduledErasureAt" = NOW() - INTERVAL '1 day' WHERE id = $1`,
            [memberId]
          )
          expect(
            (
              await request.post('/api/account/purge-due', {
                headers: { 'X-Internal-Scheduler-Token': TEST_INTERNAL_SCHEDULER_TOKEN },
              })
            ).status()
          ).toBe(200)
          await signIn({ email: 'admin@example.com', password: 'Password123!' })
          const entries = await readImpersonationEntries(request)
          expect(entries.started).toHaveLength(1)
          expect(entries.stopped).toHaveLength(1)
          expect(JSON.stringify(entries)).not.toContain('noah.leaving@example.com')
        })
      }
    }
  )
})
