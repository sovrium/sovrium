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
 * E2E Tests for Auth Assign Role Action
 *
 * User Story: US-AUTOMATIONS-ACTIONS-AUTH-ASSIGN-ROLE
 */

test.describe('US-AUTOMATIONS-ACTIONS-AUTH-ASSIGN-ROLE: Assign Role Action', () => {
  test(
    'APP-AUTO-AUTH-ASSIGNROLE-001: assignRole action updates user role in auth system when given valid userId and role',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, signUp, executeQuery }) => {
      // GIVEN: An automation that assigns a role after user creation via webhook
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        automations: [
          {
            name: 'assign-member-role',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'setRole',
                type: 'auth',
                operator: 'assignRole',
                props: {
                  userId: '{{trigger.data.userId}}',
                  role: 'member',
                },
              },
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()
      const user = await signUp({
        email: 'alice@example.com',
        password: 'SecurePass123!',
        name: 'Alice',
      })

      // WHEN: The automation is triggered with the new user's ID
      const response = await request.post('/api/automations/assign-member-role/webhook', {
        data: { userId: user.user.id },
      })

      // THEN: User's role column is actually 'member' in auth.user.
      // Why: a no-op handler returning 200 wouldn't change the DB row.
      expect(response.status()).toBe(200)

      const rows = await executeQuery(`SELECT role FROM auth."user" WHERE id = $1`, [user.user.id])
      expect(rows.rows).toHaveLength(1)
      expect(rows.rows[0].role).toBe('member')
    }
  )

  test(
    'APP-AUTO-AUTH-ASSIGNROLE-002: assignRole action fails with descriptive error when userId is invalid',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, executeQuery }) => {
      // GIVEN: An automation that assigns a role
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        automations: [
          {
            name: 'assign-role',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'setRole',
                type: 'auth',
                operator: 'assignRole',
                props: {
                  userId: '{{trigger.data.userId}}',
                  role: 'member',
                },
              },
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      // WHEN: The automation is triggered with a non-existent user ID
      const response = await request.post('/api/automations/assign-role/webhook', {
        data: { userId: 'non-existent-user-id' },
      })

      // THEN: Action fails AND no phantom user row was created.
      expect(response.status()).toBe(500)

      const rows = await executeQuery(`SELECT COUNT(*)::int AS c FROM auth."user" WHERE id = $1`, [
        'non-existent-user-id',
      ])
      expect(rows.rows[0].c).toBe(0)
    }
  )

  test(
    'APP-AUTO-AUTH-ASSIGNROLE-003: assignRole action fails with descriptive error when role is not a valid role name',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, signUp, executeQuery }) => {
      // GIVEN: An automation that tries to assign an invalid role
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        automations: [
          {
            name: 'assign-invalid-role',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'setRole',
                type: 'auth',
                operator: 'assignRole',
                props: {
                  userId: '{{trigger.data.userId}}',
                  role: '{{trigger.data.role}}',
                },
              },
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()
      const user = await signUp({
        email: 'bob@example.com',
        password: 'SecurePass123!',
        name: 'Bob',
      })

      // WHEN: The automation is triggered with an invalid role name
      const response = await request.post('/api/automations/assign-invalid-role/webhook', {
        data: { userId: user.user.id, role: 'supreme-overlord' },
      })

      // THEN: Action fails AND user's role was NOT changed to the invalid value.
      expect(response.status()).toBe(500)

      const rows = await executeQuery(`SELECT role FROM auth."user" WHERE id = $1`, [user.user.id])
      expect(rows.rows[0].role).not.toBe('supreme-overlord')
    }
  )

  test(
    'APP-AUTO-AUTH-ASSIGNROLE-004: assignRole action fails and writes nothing when it would demote the last remaining admin',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, executeQuery }) => {
      // GIVEN: An automation whose role comes from the webhook payload, and an
      // app with exactly one admin
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        automations: [
          {
            name: 'set-role',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'setRole',
                type: 'auth',
                operator: 'assignRole',
                props: { userId: '{{trigger.data.userId}}', role: '{{trigger.data.role}}' },
              },
            ],
          },
        ],
      })
      const { user: soleAdmin } = await createAuthenticatedAdmin({
        email: 'owner@example.com',
      })

      // WHEN: The automation is triggered to demote that admin to member
      const refused = await request.post('/api/automations/set-role/webhook', {
        data: { userId: soleAdmin.id, role: 'member' },
      })

      // THEN: The action fails, as any refused write does, and the admin keeps
      // its role — an automation removes the last admin no more than a person
      // can through the admin endpoints
      expect(refused.status()).toBe(500)
      const kept = await executeQuery(`SELECT role FROM auth."user" WHERE id = $1`, [soleAdmin.id])
      expect(kept.rows[0].role).toBe('admin')

      // AND (positive control): once a second admin exists, the same
      // automation demotes one of the two — the refusal is about the last
      // admin, not about demoting admins at all
      const { user: secondAdmin } = await createAuthenticatedAdmin({
        email: 'deputy@example.com',
      })
      const allowed = await request.post('/api/automations/set-role/webhook', {
        data: { userId: secondAdmin.id, role: 'member' },
      })
      expect(allowed.status()).toBe(200)
      const demoted = await executeQuery(`SELECT role FROM auth."user" WHERE id = $1`, [
        secondAdmin.id,
      ])
      expect(demoted.rows[0].role).toBe('member')
    }
  )

  test(
    'APP-AUTO-AUTH-ASSIGNROLE-005: assignRole action records the role change on the audit trail, attributed to the automation',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, page, startServerWithSchema, createAuthenticatedAdmin, signUp, signIn }) => {
      // GIVEN: An automation that sets a role from a webhook payload, an admin,
      // and a member
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        automations: [
          {
            name: 'promote-reviewer',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'setRole',
                type: 'auth',
                operator: 'assignRole',
                props: { userId: '{{trigger.data.userId}}', role: '{{trigger.data.role}}' },
              },
            ],
          },
        ],
      })
      await createAuthenticatedAdmin({ email: 'owner@example.com', password: 'OwnerPass123!' })
      const member = await signUp({
        email: 'olga.reviewer@example.com',
        password: 'OlgaPass123!',
        name: 'Olga Reviewer',
      })

      // WHEN: The automation moves the member to `viewer`
      const response = await request.post('/api/automations/promote-reviewer/webhook', {
        data: { userId: member.user.id, role: 'viewer' },
      })
      expect(response.status()).toBe(200)

      // THEN: The admin reads one role-change entry naming the automation, not
      // a person, as the actor — the name of the automation is in the entry,
      // since the actor column only ever holds an account id
      await signIn({ email: 'owner@example.com', password: 'OwnerPass123!' })
      const read = await page.request.get('/api/admin/audit-log?action=user.role.changed')
      expect(read.status()).toBe(200)
      const entries = decodeOrThrow(auditLogListResponseSchema)(await read.json()).items
      expect(entries).toHaveLength(1)
      expect(entries[0]).toMatchObject({
        action: 'user.role.changed',
        actor: { id: null, type: 'automation', role: 'system' },
        resource: { type: 'user', id: member.user.id },
        result: 'success',
        metadata: { previousRole: 'member', role: 'viewer', automation: 'promote-reviewer' },
      })

      // AND (control): a refused assignment adds no entry
      const refused = await request.post('/api/automations/promote-reviewer/webhook', {
        data: { userId: member.user.id, role: 'supreme-overlord' },
      })
      expect(refused.status()).toBe(500)
      const again = await page.request.get('/api/admin/audit-log?action=user.role.changed')
      expect(decodeOrThrow(auditLogListResponseSchema)(await again.json()).items).toHaveLength(1)
    }
  )

  // ── @regression test ─────────────────────────────────────────────────────
  test(
    'APP-AUTO-AUTH-ASSIGNROLE-REGRESSION: user can complete full assign role workflow',
    { tag: ['@regression', '@domain:automations'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      signUp,
      executeQuery,
      page,
      signIn,
    }) => {
      test.setTimeout(120_000)

      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        automations: [
          {
            name: 'assign-role',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'setRole',
                type: 'auth',
                operator: 'assignRole',
                props: { userId: '{{trigger.data.userId}}', role: '{{trigger.data.role}}' },
              },
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()
      const user = await signUp({
        email: 'alice@example.com',
        password: 'SecurePass123!',
        name: 'Alice',
      })

      await test.step('APP-AUTO-AUTH-ASSIGNROLE-001: updates role with valid data', async () => {
        const response = await request.post('/api/automations/assign-role/webhook', {
          data: { userId: user.user.id, role: 'member' },
        })
        expect(response.status()).toBe(200)

        const rows = await executeQuery(`SELECT role FROM auth."user" WHERE id = $1`, [
          user.user.id,
        ])
        expect(rows.rows[0].role).toBe('member')
      })

      await test.step('APP-AUTO-AUTH-ASSIGNROLE-002: fails with invalid userId', async () => {
        const response = await request.post('/api/automations/assign-role/webhook', {
          data: { userId: 'non-existent', role: 'member' },
        })
        expect(response.status()).toBe(500)
      })

      await test.step('APP-AUTO-AUTH-ASSIGNROLE-003: fails with invalid role', async () => {
        const response = await request.post('/api/automations/assign-role/webhook', {
          data: { userId: user.user.id, role: 'supreme-overlord' },
        })
        expect(response.status()).toBe(500)
      })

      // ── Story 2: APP-AUTO-AUTH-ASSIGNROLE-REGRESSION-2
      {
        const { soleAdmin } =
          await test.step('APP-AUTO-AUTH-ASSIGNROLE-REGRESSION-2: an automation cannot remove the last remaining admin', async () => {
            await startServerWithSchema(
              {
                name: 'test-app',
                auth: { strategies: [{ type: 'emailAndPassword' }] },
                automations: [
                  {
                    name: 'set-role',
                    trigger: { type: 'webhook', method: 'POST' },
                    actions: [
                      {
                        name: 'setRole',
                        type: 'auth',
                        operator: 'assignRole',
                        props: { userId: '{{trigger.data.userId}}', role: '{{trigger.data.role}}' },
                      },
                    ],
                  },
                ],
              },
              { freshDatabase: true }
            )
            const { user: soleAdmin } = await createAuthenticatedAdmin({
              email: 'owner@example.com',
            })
            return { soleAdmin }
          })

        await test.step('APP-AUTO-AUTH-ASSIGNROLE-004: refuses to demote the last remaining admin', async () => {
          const refused = await request.post('/api/automations/set-role/webhook', {
            data: { userId: soleAdmin.id, role: 'member' },
          })
          expect(refused.status()).toBe(500)
          const kept = await executeQuery(`SELECT role FROM auth."user" WHERE id = $1`, [
            soleAdmin.id,
          ])
          expect(kept.rows[0].role).toBe('admin')
        })

        await test.step('Positive control: demotes one admin of two', async () => {
          const { user: secondAdmin } = await createAuthenticatedAdmin({
            email: 'deputy@example.com',
          })
          const allowed = await request.post('/api/automations/set-role/webhook', {
            data: { userId: secondAdmin.id, role: 'member' },
          })
          expect(allowed.status()).toBe(200)
        })
      }

      // ── Story 3: APP-AUTO-AUTH-ASSIGNROLE-REGRESSION-3
      {
        let memberId = ''

        await test.step('APP-AUTO-AUTH-ASSIGNROLE-REGRESSION-3: a role an automation changes is on the audit trail', async () => {})

        await test.step('Setup: an automation that sets roles, an admin and a member', async () => {
          await startServerWithSchema(
            {
              name: 'test-app',
              auth: { strategies: [{ type: 'emailAndPassword' }] },
              automations: [
                {
                  name: 'promote-reviewer',
                  trigger: { type: 'webhook', method: 'POST' },
                  actions: [
                    {
                      name: 'setRole',
                      type: 'auth',
                      operator: 'assignRole',
                      props: { userId: '{{trigger.data.userId}}', role: '{{trigger.data.role}}' },
                    },
                  ],
                },
              ],
            },
            { freshDatabase: true }
          )
          await createAuthenticatedAdmin({ email: 'owner@example.com', password: 'OwnerPass123!' })
          memberId = (
            await signUp({
              email: 'olga.reviewer@example.com',
              password: 'OlgaPass123!',
              name: 'Olga Reviewer',
            })
          ).user.id
        })

        await test.step('APP-AUTO-AUTH-ASSIGNROLE-005: the change is recorded and attributed to the automation', async () => {
          const response = await request.post('/api/automations/promote-reviewer/webhook', {
            data: { userId: memberId, role: 'viewer' },
          })
          expect(response.status()).toBe(200)
          await signIn({ email: 'owner@example.com', password: 'OwnerPass123!' })
          const read = await page.request.get('/api/admin/audit-log?action=user.role.changed')
          const entries = decodeOrThrow(auditLogListResponseSchema)(await read.json()).items
          expect(entries).toHaveLength(1)
          expect(entries[0]).toMatchObject({
            actor: { id: null, type: 'automation', role: 'system' },
            resource: { type: 'user', id: memberId },
            metadata: { previousRole: 'member', role: 'viewer', automation: 'promote-reviewer' },
          })
        })
      }
    }
  )
})
