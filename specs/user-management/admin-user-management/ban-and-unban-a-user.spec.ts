/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { decodeOrThrow } from '@/domain/kernel/config-parsing/decode'
import { auditLogListResponseSchema } from '@/domain/models/api/admin/audit-log/entry'
import { test, expect } from '@/specs/fixtures'
import { instantOf } from '@/specs/fixtures/settled-values'
import type { APIRequestContext } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * The audit-log entries recorded for one action, read the way an operator reads
 * them: through `GET /api/admin/audit-log`, narrowed by action on the server, so
 * nothing is filtered into existence in JavaScript.
 */
const readEntries = async (request: APIRequestContext, action: string) => {
  const response = await request.get(`/api/admin/audit-log?action=${action}`)
  expect(response.status()).toBe(200)
  return decodeOrThrow(auditLogListResponseSchema)(await response.json()).items
}

/**
 * E2E Tests for Admin: Ban and unban a user — on the admin audit trail
 *
 * The ban itself is Better Auth's (`POST /api/auth/admin/ban-user`,
 * `POST /api/auth/admin/unban-user`). What these tests pin is that each ban
 * and each lifted ban that stood leaves one entry in the admin audit log,
 * naming the admin and the account by its id — and never the ban reason, which
 * is free text about the person and would outlive their erasure.
 */

test.describe('US-USER-MGMT-ADMIN-USER-MANAGEMENT-012: Admin: Ban and unban a user', () => {
  // ============================================================================
  // @spec tests - EXHAUSTIVE coverage of all acceptance criteria
  // ============================================================================

  test(
    'API-AUTH-ADMIN-BAN-USER-001: should record a ban in the audit log, naming the admin, the account and the end of the ban but not its reason; a refused ban records nothing',
    { tag: ['@spec', '@domain:user-mgmt'] },
    async ({ page, startServerWithSchema, signUp, signIn }) => {
      // GIVEN: An admin and a member who posted spam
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
        email: 'spam.poster@example.com',
        password: 'SpamPass123!',
        name: 'Spam Poster',
      })
      const admin = await signIn({ email: 'admin@example.com', password: 'AdminPass123!' })

      // WHEN: The admin first tries to ban themself — refused by the platform —
      // and then bans the member for seven days
      const selfBan = await page.request.post('/api/auth/admin/ban-user', {
        data: { userId: admin.user.id, banReason: 'Testing the ban button' },
      })
      expect(selfBan.status()).toBe(400)
      expect(await readEntries(page.request, 'user.banned')).toHaveLength(0)

      const banReason = 'Posted 40 links to a counterfeit shop in the support form'
      const sevenDays = 7 * 24 * 60 * 60
      const banned = await page.request.post('/api/auth/admin/ban-user', {
        data: { userId: target.user.id, banReason, banExpiresIn: sevenDays },
      })
      expect(banned.status()).toBe(200)
      const banExpires = (await banned.json()).user.banExpires as string

      // THEN: One entry: the admin as actor, the account by its id, and when the
      // ban ends
      const entries = await readEntries(page.request, 'user.banned')
      expect(entries).toHaveLength(1)
      expect(entries[0]).toMatchObject({
        action: 'user.banned',
        actor: { id: admin.user.id, type: 'user', role: 'admin' },
        resource: { type: 'user', id: target.user.id },
        result: 'success',
      })
      expect(instantOf(entries[0]!.metadata?.['expiresAt']).getTime()).toBe(
        new Date(banExpires).getTime()
      )

      // AND: The reason, the address and the name stay on the account row, which
      // an erasure deletes — never on the trail, which outlives it
      const serialised = JSON.stringify(entries[0])
      expect(serialised).not.toContain(banReason)
      expect(serialised).not.toContain('spam.poster@example.com')
      expect(serialised).not.toContain('Spam Poster')
    }
  )

  test(
    'API-AUTH-ADMIN-BAN-USER-002: should record a lifted ban in the audit log; lifting a ban on an account that is not banned records nothing',
    { tag: ['@spec', '@domain:user-mgmt'] },
    async ({ page, startServerWithSchema, signUp, signIn }) => {
      // GIVEN: An admin, a member banned by mistake, and a member in good standing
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
      const mistaken = await signUp({
        email: 'wrongly.flagged@example.com',
        password: 'FlaggedPass123!',
        name: 'Wrongly Flagged',
      })
      const bystander = await signUp({
        email: 'good.standing@example.com',
        password: 'StandingPass123!',
        name: 'Good Standing',
      })
      const admin = await signIn({ email: 'admin@example.com', password: 'AdminPass123!' })
      const banned = await page.request.post('/api/auth/admin/ban-user', {
        data: { userId: mistaken.user.id, banReason: 'Flagged by the spam filter' },
      })
      expect(banned.status()).toBe(200)

      // WHEN: The admin lifts the mistaken ban, and also "unbans" the member who
      // was never banned
      const lifted = await page.request.post('/api/auth/admin/unban-user', {
        data: { userId: mistaken.user.id },
      })
      expect(lifted.status()).toBe(200)
      const noop = await page.request.post('/api/auth/admin/unban-user', {
        data: { userId: bystander.user.id },
      })
      expect(noop.status()).toBe(200)

      // THEN: One entry, for the ban that was really lifted
      const entries = await readEntries(page.request, 'user.unbanned')
      expect(entries).toHaveLength(1)
      expect(entries[0]).toMatchObject({
        action: 'user.unbanned',
        actor: { id: admin.user.id, type: 'user', role: 'admin' },
        resource: { type: 'user', id: mistaken.user.id },
        result: 'success',
      })
      expect(JSON.stringify(entries[0])).not.toContain('wrongly.flagged@example.com')

      // AND: The member can sign in again — the entry records an act that stood
      const signInAgain = await page.request.post('/api/auth/sign-in/email', {
        data: { email: 'wrongly.flagged@example.com', password: 'FlaggedPass123!' },
      })
      expect(signInAgain.status()).toBe(200)
    }
  )

  // ============================================================================
  // @regression test - OPTIMIZED integration confidence check
  // ============================================================================

  test(
    'API-AUTH-ADMIN-BAN-USER-REGRESSION: every ban and lifted ban that stood is on the audit trail, and nothing else',
    { tag: ['@regression', '@domain:user-mgmt'] },
    async ({ page, startServerWithSchema, signUp, signIn }) => {
      let adminId = ''
      let targetId = ''
      let bystanderId = ''

      await test.step('Setup: an admin, a member who posted spam and a member in good standing', async () => {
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
        targetId = (
          await signUp({
            email: 'spam.poster@example.com',
            password: 'SpamPass123!',
            name: 'Spam Poster',
          })
        ).user.id
        bystanderId = (
          await signUp({
            email: 'good.standing@example.com',
            password: 'StandingPass123!',
            name: 'Good Standing',
          })
        ).user.id
        adminId = (await signIn({ email: 'admin@example.com', password: 'AdminPass123!' })).user.id
      })

      await test.step('API-AUTH-ADMIN-BAN-USER-001: a ban is recorded with its end and without its reason; a refused ban is not', async () => {
        const selfBan = await page.request.post('/api/auth/admin/ban-user', {
          data: { userId: adminId, banReason: 'Testing the ban button' },
        })
        expect(selfBan.status()).toBe(400)
        expect(await readEntries(page.request, 'user.banned')).toHaveLength(0)

        const banReason = 'Posted 40 links to a counterfeit shop in the support form'
        const banned = await page.request.post('/api/auth/admin/ban-user', {
          data: { userId: targetId, banReason, banExpiresIn: 7 * 24 * 60 * 60 },
        })
        expect(banned.status()).toBe(200)
        const banExpires = (await banned.json()).user.banExpires as string

        const entries = await readEntries(page.request, 'user.banned')
        expect(entries).toHaveLength(1)
        expect(entries[0]).toMatchObject({
          action: 'user.banned',
          actor: { id: adminId, type: 'user', role: 'admin' },
          resource: { type: 'user', id: targetId },
          result: 'success',
        })
        expect(instantOf(entries[0]!.metadata?.['expiresAt']).getTime()).toBe(
          new Date(banExpires).getTime()
        )
        expect(JSON.stringify(entries[0])).not.toContain(banReason)
        expect(JSON.stringify(entries[0])).not.toContain('spam.poster@example.com')
      })

      await test.step('API-AUTH-ADMIN-BAN-USER-002: a lifted ban is recorded; lifting a ban nobody had is not', async () => {
        const lifted = await page.request.post('/api/auth/admin/unban-user', {
          data: { userId: targetId },
        })
        expect(lifted.status()).toBe(200)
        const noop = await page.request.post('/api/auth/admin/unban-user', {
          data: { userId: bystanderId },
        })
        expect(noop.status()).toBe(200)

        const entries = await readEntries(page.request, 'user.unbanned')
        expect(entries).toHaveLength(1)
        expect(entries[0]).toMatchObject({
          action: 'user.unbanned',
          actor: { id: adminId, type: 'user', role: 'admin' },
          resource: { type: 'user', id: targetId },
          result: 'success',
        })
      })
    }
  )
})
