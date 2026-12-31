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
 * E2E Tests for Auth Unban User Action
 *
 * User Story: US-AUTOMATIONS-ACTIONS-AUTH-UNBAN-USER
 */

test.describe('US-AUTOMATIONS-ACTIONS-AUTH-UNBAN-USER: Unban User Action', () => {
  test(
    'APP-AUTO-AUTH-UNBANUSER-001: unbanUser action re-enables a previously banned user account',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, signUp, executeQuery }) => {
      // GIVEN: A banned user and an automation that unbans via webhook
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        automations: [
          {
            name: 'ban-user',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'ban',
                type: 'auth',
                operator: 'banUser',
                props: { userId: '{{trigger.data.userId}}' },
              },
            ],
          },
          {
            name: 'unban-user',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'unban',
                type: 'auth',
                operator: 'unbanUser',
                props: { userId: '{{trigger.data.userId}}' },
              },
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()
      const user = await signUp({
        email: 'reinstate@example.com',
        password: 'SecurePass123!',
        name: 'Reinstate User',
      })

      // Ban the user first
      await request.post('/api/automations/ban-user/webhook', { data: { userId: user.user.id } })

      // WHEN: The unban automation is triggered
      const response = await request.post('/api/automations/unban-user/webhook', {
        data: { userId: user.user.id },
      })

      // THEN: User row's banned column is now false (or null) — confirms unban occurred.
      // Why: catches a no-op handler that returns 200 but never updates the row.
      expect(response.status()).toBe(200)

      const rows = await executeQuery(`SELECT banned FROM auth."user" WHERE id = $1`, [
        user.user.id,
      ])
      // banned === false OR banned === null both indicate "not banned"
      expect(rows.rows[0].banned).not.toBe(true)
    }
  )

  test(
    'APP-AUTO-AUTH-UNBANUSER-002: Unbanned user can sign in again',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      signUp,
      signIn,
      executeQuery,
    }) => {
      // GIVEN: A user that was banned and then unbanned
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        automations: [
          {
            name: 'ban-user',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'ban',
                type: 'auth',
                operator: 'banUser',
                props: { userId: '{{trigger.data.userId}}' },
              },
            ],
          },
          {
            name: 'unban-user',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'unban',
                type: 'auth',
                operator: 'unbanUser',
                props: { userId: '{{trigger.data.userId}}' },
              },
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()
      const user = await signUp({
        email: 'comeback@example.com',
        password: 'SecurePass123!',
        name: 'Comeback User',
      })

      await request.post('/api/automations/ban-user/webhook', { data: { userId: user.user.id } })
      await request.post('/api/automations/unban-user/webhook', { data: { userId: user.user.id } })

      // WHEN: The unbanned user attempts to sign in
      const session = await signIn({ email: 'comeback@example.com', password: 'SecurePass123!' })

      // THEN: Sign-in succeeds AND DB confirms banned=false.
      expect(session).toBeTruthy()

      const rows = await executeQuery(`SELECT banned FROM auth."user" WHERE id = $1`, [
        user.user.id,
      ])
      expect(rows.rows[0].banned).not.toBe(true)
    }
  )

  test(
    'APP-AUTO-AUTH-UNBANUSER-003: unbanUser fails with descriptive error when userId is invalid',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, executeQuery }) => {
      // GIVEN: An automation that unbans users
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        automations: [
          {
            name: 'unban-user',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'unban',
                type: 'auth',
                operator: 'unbanUser',
                props: { userId: '{{trigger.data.userId}}' },
              },
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      // WHEN: Triggered with a non-existent user ID
      const response = await request.post('/api/automations/unban-user/webhook', {
        data: { userId: 'non-existent-id' },
      })

      // THEN: Action fails AND no phantom user row exists.
      expect(response.status()).toBe(500)

      const rows = await executeQuery(`SELECT COUNT(*)::int AS c FROM auth."user" WHERE id = $1`, [
        'non-existent-id',
      ])
      expect(rows.rows[0].c).toBe(0)
    }
  )

  // ── @regression test ─────────────────────────────────────────────────────
  test(
    'APP-AUTO-AUTH-UNBANUSER-004: unbanUser action records a lifted ban on the audit trail, attributed to the automation; lifting a ban on an account that is not banned records nothing',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, page, startServerWithSchema, createAuthenticatedAdmin, signUp, signIn }) => {
      // GIVEN: An appeal automation that lifts a ban from a webhook payload, an
      // admin, a member whose appeal was accepted, and a member never banned
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        automations: [
          {
            name: 'appeal-accepted',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'unban',
                type: 'auth',
                operator: 'unbanUser',
                props: { userId: '{{trigger.data.userId}}' },
              },
            ],
          },
        ],
      })
      await createAuthenticatedAdmin({ email: 'owner@example.com', password: 'OwnerPass123!' })
      const appellant = await signUp({
        email: 'appeal.won@example.com',
        password: 'AppealPass123!',
        name: 'Appeal Won',
      })
      const neverBanned = await signUp({
        email: 'never.banned@example.com',
        password: 'NeverPass123!',
        name: 'Never Banned',
      })
      await signIn({ email: 'owner@example.com', password: 'OwnerPass123!' })
      const banned = await page.request.post('/api/auth/admin/ban-user', {
        data: { userId: appellant.user.id, banReason: 'Reported by three members' },
      })
      expect(banned.status()).toBe(200)

      // WHEN: The automation lifts the appellant's ban, then runs for the member
      // who was never banned
      const lifted = await request.post('/api/automations/appeal-accepted/webhook', {
        data: { userId: appellant.user.id },
      })
      expect(lifted.status()).toBe(200)
      const noop = await request.post('/api/automations/appeal-accepted/webhook', {
        data: { userId: neverBanned.user.id },
      })
      expect(noop.status()).toBe(200)

      // THEN: One entry, for the ban really lifted, naming the automation
      const read = await page.request.get('/api/admin/audit-log?action=user.unbanned')
      expect(read.status()).toBe(200)
      const entries = decodeOrThrow(auditLogListResponseSchema)(await read.json()).items
      expect(entries).toHaveLength(1)
      expect(entries[0]).toMatchObject({
        action: 'user.unbanned',
        actor: { id: null, type: 'automation', role: 'system' },
        resource: { type: 'user', id: appellant.user.id },
        result: 'success',
        metadata: { automation: 'appeal-accepted' },
      })
    }
  )

  test(
    'APP-AUTO-AUTH-UNBANUSER-REGRESSION: user can complete full unban user workflow',
    { tag: ['@regression', '@domain:automations'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      signUp,
      signIn,
      executeQuery,
      page,
    }) => {
      test.setTimeout(120_000)

      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        automations: [
          {
            name: 'ban-user',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'ban',
                type: 'auth',
                operator: 'banUser',
                props: { userId: '{{trigger.data.userId}}' },
              },
            ],
          },
          {
            name: 'unban-user',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'unban',
                type: 'auth',
                operator: 'unbanUser',
                props: { userId: '{{trigger.data.userId}}' },
              },
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()
      const user = await signUp({
        email: 'test@example.com',
        password: 'SecurePass123!',
        name: 'Test',
      })

      await test.step('APP-AUTO-AUTH-UNBANUSER-001: re-enables banned account', async () => {
        await request.post('/api/automations/ban-user/webhook', { data: { userId: user.user.id } })
        const response = await request.post('/api/automations/unban-user/webhook', {
          data: { userId: user.user.id },
        })
        expect(response.status()).toBe(200)

        const rows = await executeQuery(`SELECT banned FROM auth."user" WHERE id = $1`, [
          user.user.id,
        ])
        expect(rows.rows[0].banned).not.toBe(true)
      })

      await test.step('APP-AUTO-AUTH-UNBANUSER-002: unbanned user can sign in', async () => {
        // After unban, user should be able to sign in again
        await expect(
          signIn({ email: 'test@example.com', password: 'SecurePass123!' })
        ).resolves.not.toThrow()
      })

      await test.step('APP-AUTO-AUTH-UNBANUSER-003: fails with invalid userId', async () => {
        const response = await request.post('/api/automations/unban-user/webhook', {
          data: { userId: 'invalid' },
        })
        expect(response.status()).toBe(500)
      })

      // ── Story 2: APP-AUTO-AUTH-UNBANUSER-REGRESSION-2
      {
        let appellantId = ''
        let neverBannedId = ''

        await test.step('APP-AUTO-AUTH-UNBANUSER-REGRESSION-2: a ban an automation lifts is on the audit trail', async () => {})

        await test.step('Setup: an appeal automation, an admin, a banned member and one never banned', async () => {
          await startServerWithSchema(
            {
              name: 'test-app',
              auth: { strategies: [{ type: 'emailAndPassword' }] },
              automations: [
                {
                  name: 'appeal-accepted',
                  trigger: { type: 'webhook', method: 'POST' },
                  actions: [
                    {
                      name: 'unban',
                      type: 'auth',
                      operator: 'unbanUser',
                      props: { userId: '{{trigger.data.userId}}' },
                    },
                  ],
                },
              ],
            },
            { freshDatabase: true }
          )
          await createAuthenticatedAdmin({ email: 'owner@example.com', password: 'OwnerPass123!' })
          appellantId = (
            await signUp({
              email: 'appeal.won@example.com',
              password: 'AppealPass123!',
              name: 'Appeal Won',
            })
          ).user.id
          neverBannedId = (
            await signUp({
              email: 'never.banned@example.com',
              password: 'NeverPass123!',
              name: 'Never Banned',
            })
          ).user.id
          await signIn({ email: 'owner@example.com', password: 'OwnerPass123!' })
          const banned = await page.request.post('/api/auth/admin/ban-user', {
            data: { userId: appellantId, banReason: 'Reported by three members' },
          })
          expect(banned.status()).toBe(200)
        })

        await test.step('APP-AUTO-AUTH-UNBANUSER-004: only the ban really lifted is recorded, attributed to the automation', async () => {
          const lifted = await request.post('/api/automations/appeal-accepted/webhook', {
            data: { userId: appellantId },
          })
          expect(lifted.status()).toBe(200)
          const noop = await request.post('/api/automations/appeal-accepted/webhook', {
            data: { userId: neverBannedId },
          })
          expect(noop.status()).toBe(200)

          const read = await page.request.get('/api/admin/audit-log?action=user.unbanned')
          expect(read.status()).toBe(200)
          const entries = decodeOrThrow(auditLogListResponseSchema)(await read.json()).items
          expect(entries).toHaveLength(1)
          expect(entries[0]).toMatchObject({
            action: 'user.unbanned',
            actor: { id: null, type: 'automation', role: 'system' },
            resource: { type: 'user', id: appellantId },
            result: 'success',
            metadata: { automation: 'appeal-accepted' },
          })
        })
      }
    }
  )
})
