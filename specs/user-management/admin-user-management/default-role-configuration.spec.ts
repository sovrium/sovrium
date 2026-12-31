/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for Admin Default User Role
 *
 */

test.describe('US-USER-MGMT-ADMIN-USER-MANAGEMENT-010: Admin Default User Role', () => {
  test(
    'API-AUTH-ADMIN-OPT-DEFAULT-ROLE-001: should assign default role to new users',
    { tag: ['@spec', '@domain:user-mgmt'] },
    async ({ startServerWithSchema, signUp }) => {
      // GIVEN: Server with default role configured
      await startServerWithSchema({
        name: 'test-app',
        auth: {
          strategies: [{ type: 'emailAndPassword' }],
        },
      })

      // WHEN: New user signs up
      const user = await signUp({
        email: 'user@example.com',
        password: 'Pass123!',
        name: 'User',
      })

      // THEN: User has default role assigned
      expect((user.user as { role?: string }).role).toBe('member')
    }
  )

  test(
    'API-AUTH-ADMIN-OPT-DEFAULT-ROLE-002: should fallback to user role when not configured',
    { tag: ['@spec', '@domain:user-mgmt'] },
    async ({ startServerWithSchema, signUp }) => {
      // GIVEN: Server without default role configured
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
      })

      // WHEN: New user signs up
      const user = await signUp({
        email: 'user@example.com',
        password: 'Pass123!',
        name: 'User',
      })

      // THEN: Falls back to member role
      expect((user.user as { role?: string }).role).toBe('member')
    }
  )

  test(
    'API-AUTH-ADMIN-OPT-DEFAULT-ROLE-003: should refuse to start when defaultRole names a role the app does not declare, even with no auth.roles',
    { tag: ['@spec', '@domain:user-mgmt'] },
    async ({ startServerWithSchema, signUp }) => {
      // GIVEN: An app with no auth.roles whose defaultRole is an invented name
      // WHEN: The server starts
      // THEN: The config is refused — otherwise every sign-up is stored with a
      // role that matches no permission rule while reading as privileged
      await expect(
        startServerWithSchema({
          name: 'test-app',
          auth: {
            strategies: [{ type: 'emailAndPassword' }],
            defaultRole: 'superadmin',
          },
        })
      ).rejects.toThrow(
        /Default role 'superadmin' is not a built-in role or defined in auth\.roles/
      )

      // AND: the runtime-only admin-tier names are refused as a default too —
      // an admin may assign one to a single person, but it is never handed to
      // every sign-up
      await expect(
        startServerWithSchema({
          name: 'test-app',
          auth: {
            strategies: [{ type: 'emailAndPassword' }],
            defaultRole: 'operator',
          },
        })
      ).rejects.toThrow(/Default role 'operator' is not a built-in role or defined in auth\.roles/)

      // AND (positive control): the same shape with a built-in name boots, and
      // a sign-up receives it — so the refusals above are about the value
      await startServerWithSchema({
        name: 'test-app',
        auth: {
          strategies: [{ type: 'emailAndPassword' }],
          defaultRole: 'viewer',
        },
      })
      const user = await signUp({
        email: 'user@example.com',
        password: 'Pass123!',
        name: 'User',
      })
      expect((user.user as { role?: string }).role).toBe('viewer')
    }
  )

  test(
    'API-AUTH-ADMIN-OPT-DEFAULT-ROLE-REGRESSION: admin default role assignment workflow',
    { tag: ['@regression', '@domain:user-mgmt'] },
    async ({ startServerWithSchema, signUp }) => {
      test.setTimeout(60_000)

      // Setup: Start server with admin default role configured
      await startServerWithSchema({
        name: 'test-app',
        auth: {
          strategies: [{ type: 'emailAndPassword' }],
        },
      })

      let user1: Awaited<ReturnType<typeof signUp>>

      await test.step('API-AUTH-ADMIN-OPT-DEFAULT-ROLE-001: Assigns default role to new users', async () => {
        // WHEN: New user signs up
        user1 = await signUp({
          email: 'user1@example.com',
          password: 'Pass123!',
          name: 'User 1',
        })

        // THEN: User has default role assigned
        expect((user1.user as { role?: string }).role).toBe('member')
      })

      await test.step('API-AUTH-ADMIN-OPT-DEFAULT-ROLE-002: Falls back to member role when not configured', async () => {
        // WHEN: Another new user signs up
        const user2 = await signUp({
          email: 'user2@example.com',
          password: 'Pass123!',
          name: 'User 2',
        })

        // THEN: Falls back to member role (consistent assignment)
        expect((user2.user as { role?: string }).role).toBe('member')
        expect((user1!.user as { role?: string }).role).toBe((user2.user as { role?: string }).role)
      })

      // ── Story: API-AUTH-ADMIN-OPT-DEFAULT-ROLE-REGRESSION-2 ──
      {
        await test.step('API-AUTH-ADMIN-OPT-DEFAULT-ROLE-REGRESSION-2: an undeclared default role is refused at startup, a built-in one is handed to every sign-up — API-AUTH-ADMIN-OPT-DEFAULT-ROLE-003: refuses an undeclared defaultRole even with no auth.roles', async () => {
          await expect(
            startServerWithSchema(
              {
                name: 'test-app',
                auth: {
                  strategies: [{ type: 'emailAndPassword' }],
                  defaultRole: 'superadmin',
                },
              },
              { freshDatabase: true }
            )
          ).rejects.toThrow(
            /Default role 'superadmin' is not a built-in role or defined in auth\.roles/
          )
          await expect(
            startServerWithSchema({
              name: 'test-app',
              auth: {
                strategies: [{ type: 'emailAndPassword' }],
                defaultRole: 'operator',
              },
            })
          ).rejects.toThrow(
            /Default role 'operator' is not a built-in role or defined in auth\.roles/
          )
        })

        await test.step('Positive control: a built-in defaultRole boots and is assigned', async () => {
          await startServerWithSchema({
            name: 'test-app',
            auth: {
              strategies: [{ type: 'emailAndPassword' }],
              defaultRole: 'viewer',
            },
          })
          const user = await signUp({
            email: 'user@example.com',
            password: 'Pass123!',
            name: 'User',
          })
          expect((user.user as { role?: string }).role).toBe('viewer')
        })
      }
    }
  )
})
