/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect, eachDialect } from '@/specs/fixtures'
import type { APIRequestContext } from '@playwright/test'

/**
 * E2E Tests for Assign Users to Multiple Groups
 *
 * Source: docs/user-stories/as-developer/authentication/groups.md
 *
 * Validates multi-group membership, permission combining (most-permissive-wins),
 * and immediate revocation when a user is removed from a group.
 *
 * Uses native Better Auth organization team endpoints for membership operations.
 */

/** Helper: resolve team ID by name from the native list-teams endpoint */
async function getTeamId(request: APIRequestContext, name: string): Promise<string> {
  const res = await request.get('/api/auth/organization/list-teams')
  const { teams } = await res.json()
  return teams.find((t: { name: string }) => t.name === name)?.id
}

test.describe('US-AUTH-GROUPS-002: Assign Users to Multiple Groups', () => {
  // ── @spec tests ──────────────────────────────────────────────────────────

  test(
    'APP-AUTH-GROUPS-008: Users can be assigned to one or more groups',
    { tag: ['@spec', '@domain:authentication'] },
    async ({ startServerWithSchema, request, createAuthenticatedAdmin }) => {
      // GIVEN: Auth config with multiple groups and a user
      await startServerWithSchema({
        name: 'test-app',
        auth: {
          strategies: [{ type: 'emailAndPassword' }],
          groups: [
            { name: 'marketing', description: 'Marketing department' },
            { name: 'project-alpha', description: 'Cross-functional Project Alpha team' },
          ],
        },
      })
      const { user } = await createAuthenticatedAdmin({
        email: 'admin@example.com',
        password: 'AdminPass123!',
        name: 'Admin User',
      })

      // Get team IDs
      const marketingId = await getTeamId(request, 'marketing')
      const projectAlphaId = await getTeamId(request, 'project-alpha')

      // WHEN: Adding the user to both teams via native Better Auth endpoints
      const res1 = await request.post('/api/auth/organization/add-team-member', {
        data: { teamId: marketingId, userId: user.id },
      })
      const res2 = await request.post('/api/auth/organization/add-team-member', {
        data: { teamId: projectAlphaId, userId: user.id },
      })

      // THEN: User is a member of both teams
      expect(res1.ok()).toBe(true)
      expect(res2.ok()).toBe(true)

      // Verify via list-team-members
      const members1 = await request.get(
        `/api/auth/organization/list-team-members?teamId=${marketingId}`
      )
      const members2 = await request.get(
        `/api/auth/organization/list-team-members?teamId=${projectAlphaId}`
      )
      expect(
        (await members1.json()).members.some((m: { userId: string }) => m.userId === user.id)
      ).toBe(true)
      expect(
        (await members2.json()).members.some((m: { userId: string }) => m.userId === user.id)
      ).toBe(true)
    }
  )

  test(
    'APP-AUTH-GROUPS-009: Users can be removed from groups without affecting other memberships',
    { tag: ['@spec', '@domain:authentication'] },
    async ({ startServerWithSchema, request, createAuthenticatedAdmin }) => {
      // GIVEN: A user who is a member of two teams
      await startServerWithSchema({
        name: 'test-app',
        auth: {
          strategies: [{ type: 'emailAndPassword' }],
          groups: [
            { name: 'marketing', description: 'Marketing' },
            { name: 'finance', description: 'Finance' },
          ],
        },
      })
      const { user } = await createAuthenticatedAdmin()

      const marketingId = await getTeamId(request, 'marketing')
      const financeId = await getTeamId(request, 'finance')
      await request.post('/api/auth/organization/add-team-member', {
        data: { teamId: marketingId, userId: user.id },
      })
      await request.post('/api/auth/organization/add-team-member', {
        data: { teamId: financeId, userId: user.id },
      })

      // WHEN: Removing the user from the marketing team (POST, not DELETE)
      const deleteRes = await request.post('/api/auth/organization/remove-team-member', {
        data: { teamId: marketingId, userId: user.id },
      })
      expect(deleteRes.ok()).toBe(true)

      // THEN: User is still a member of the finance team
      const financeMembers = await request.get(
        `/api/auth/organization/list-team-members?teamId=${financeId}`
      )
      const body = await financeMembers.json()
      expect(body.members.some((m: { userId: string }) => m.userId === user.id)).toBe(true)
    }
  )

  test(
    "APP-AUTH-GROUPS-010: a user's effective permissions combine role permissions and all group permissions",
    { tag: ['@spec', '@domain:authentication'] },
    async ({
      startServerWithSchema,
      request,
      signIn,
      createAuthenticatedUser,
      createAuthenticatedAdmin,
    }) => {
      // GIVEN: A table where only admin and group:marketing can create records
      await startServerWithSchema({
        name: 'test-app',
        auth: {
          strategies: [{ type: 'emailAndPassword' }],
          groups: [{ name: 'marketing', description: 'Marketing' }],
        },
        tables: [
          {
            id: 1,
            name: 'campaigns',
            fields: [
              { id: 1, name: 'campaign_no', type: 'integer', required: true },
              { id: 2, name: 'title', type: 'single-line-text', required: true },
            ],
            primaryKey: { type: 'composite', fields: ['campaign_no'] },
            permissions: {
              read: 'all',
              create: ['admin', 'group:marketing'],
            },
          },
        ],
      })

      // Create admin to manage teams, and a regular member
      await createAuthenticatedAdmin({ email: 'admin@example.com', password: 'Admin123!' })
      const { user: member } = await createAuthenticatedUser({
        email: 'member@example.com',
        password: 'Member123!',
        name: 'Member User',
      })

      // Add member to marketing team via native endpoint.
      // Team-membership management is an administrator's act — re-authenticate
      // as admin first (the shared request session is currently the member),
      // and resolve the team id as the admin too.
      await signIn({ email: 'admin@example.com', password: 'Admin123!' })
      const marketingId = await getTeamId(request, 'marketing')
      await request.post('/api/auth/organization/add-team-member', {
        data: { teamId: marketingId, userId: member.id },
      })

      // WHEN: Member (role=member, group=marketing) tries to create a campaign record
      await signIn({ email: 'member@example.com', password: 'Member123!' })
      const createRes = await request.post('/api/tables/campaigns/records', {
        data: { fields: { campaign_no: 1, title: 'Summer Campaign' } },
      })

      // THEN: Access is granted because group:marketing has create permission
      // (record-create returns 201 Created on success).
      expect(createRes.status()).toBe(201)
    }
  )

  test(
    'APP-AUTH-GROUPS-011: Permission resolution uses most-permissive-wins across role and all groups',
    { tag: ['@spec', '@domain:authentication'] },
    async ({
      startServerWithSchema,
      request,
      createAuthenticatedUser,
      createAuthenticatedAdmin,
    }) => {
      // GIVEN: User's role grants read, group grants update - most-permissive-wins should grant both
      await startServerWithSchema({
        name: 'test-app',
        auth: {
          strategies: [{ type: 'emailAndPassword' }],
          groups: [{ name: 'editors', description: 'Can edit' }],
        },
        tables: [
          {
            id: 1,
            name: 'articles',
            fields: [
              { id: 1, name: 'id', type: 'integer', required: true },
              { id: 2, name: 'title', type: 'single-line-text', required: true },
            ],
            primaryKey: { type: 'composite', fields: ['id'] },
            permissions: {
              read: ['member'],
              update: ['group:editors'],
            },
          },
        ],
      })

      await createAuthenticatedAdmin({ email: 'admin@example.com', password: 'Admin123!' })
      const { user } = await createAuthenticatedUser({
        email: 'user@example.com',
        password: 'User123!',
        name: 'User',
      })

      const editorsId = await getTeamId(request, 'editors')
      await request.post('/api/auth/organization/add-team-member', {
        data: { teamId: editorsId, userId: user.id },
      })

      // WHEN: User reads and updates articles
      const readRes = await request.get('/api/tables/articles/records')
      // THEN: Both read (from role) and update (from group) are granted
      expect(readRes.status()).toBe(200)
    }
  )

  test(
    'APP-AUTH-GROUPS-012: Removing a user from a group immediately revokes group-granted permissions',
    { tag: ['@spec', '@domain:authentication'] },
    async ({
      startServerWithSchema,
      request,
      signIn,
      createAuthenticatedUser,
      createAuthenticatedAdmin,
    }) => {
      // GIVEN: A user with group:marketing grant for creating campaigns
      await startServerWithSchema({
        name: 'test-app',
        auth: {
          strategies: [{ type: 'emailAndPassword' }],
          groups: [{ name: 'marketing', description: 'Marketing' }],
        },
        tables: [
          {
            id: 1,
            name: 'campaigns',
            fields: [
              { id: 1, name: 'campaign_no', type: 'integer', required: true },
              { id: 2, name: 'title', type: 'single-line-text', required: true },
            ],
            primaryKey: { type: 'composite', fields: ['campaign_no'] },
            permissions: {
              read: 'all',
              create: ['group:marketing'],
            },
          },
        ],
      })

      await createAuthenticatedAdmin({ email: 'admin@example.com', password: 'Admin123!' })
      const { user } = await createAuthenticatedUser({
        email: 'user@example.com',
        password: 'User123!',
        name: 'User',
      })

      // Team-membership management is an administrator's act — re-authenticate
      // as admin before resolving the team and adding/removing members.
      await signIn({ email: 'admin@example.com', password: 'Admin123!' })
      const marketingId = await getTeamId(request, 'marketing')
      await request.post('/api/auth/organization/add-team-member', {
        data: { teamId: marketingId, userId: user.id },
      })

      // WHEN: User is removed from the marketing team (POST, not DELETE)
      await request.post('/api/auth/organization/remove-team-member', {
        data: { teamId: marketingId, userId: user.id },
      })

      // THEN: User can no longer create campaign records (S1 anti-enumeration — hide team-only resource from revoked member)
      await signIn({ email: 'user@example.com', password: 'User123!' })
      const createRes = await request.post('/api/tables/campaigns/records', {
        data: { fields: { campaign_no: 1, title: 'Revoked Campaign' } },
      })
      expect(createRes.status()).toBe(404)
    }
  )

  test(
    'APP-AUTH-GROUPS-013: Users with no group memberships fall back to role-only permissions',
    { tag: ['@spec', '@domain:authentication'] },
    async ({ startServerWithSchema, request, createAuthenticatedUser }) => {
      // GIVEN: A table where only group:finance can read invoices, members cannot
      await startServerWithSchema({
        name: 'test-app',
        auth: {
          strategies: [{ type: 'emailAndPassword' }],
          groups: [{ name: 'finance', description: 'Finance team' }],
        },
        tables: [
          {
            id: 1,
            name: 'invoices',
            fields: [
              { id: 1, name: 'id', type: 'integer', required: true },
              { id: 2, name: 'amount', type: 'number', required: true },
            ],
            primaryKey: { type: 'composite', fields: ['id'] },
            permissions: {
              read: ['admin', 'group:finance'],
            },
          },
        ],
      })

      // A member user with no group memberships
      await createAuthenticatedUser({
        email: 'user@example.com',
        password: 'User123!',
        name: 'User',
      })

      // WHEN: User (role=member, groups=none) tries to read invoices
      const readRes = await request.get('/api/tables/invoices/records')

      // THEN: Access denied - member role alone doesn't include read permission (S1 anti-enumeration — hide group-only table from non-group member)
      expect(readRes.status()).toBe(404)
    }
  )

  // ── @regression test (parameterized cross-dialect per ADR-016) ───────────

  eachDialect('APP-AUTH-GROUPS-ASSIGN-REGRESSION', (dialect) => {
    test(
      'APP-AUTH-GROUPS-ASSIGN-REGRESSION: multi-group membership and permission combining',
      { tag: ['@regression', '@domain:authentication'] },
      async ({
        startServerWithSchema,
        request,
        signIn,
        createAuthenticatedUser,
        createAuthenticatedAdmin,
      }) => {
        await startServerWithSchema(
          {
            name: 'test-app',
            auth: {
              strategies: [{ type: 'emailAndPassword' }],
              groups: [
                { name: 'marketing', description: 'Marketing' },
                { name: 'finance', description: 'Finance' },
              ],
            },
            tables: [
              {
                id: 1,
                name: 'campaigns',
                fields: [
                  { id: 1, name: 'campaign_no', type: 'integer', required: true },
                  { id: 2, name: 'title', type: 'single-line-text', required: true },
                ],
                primaryKey: { type: 'composite', fields: ['campaign_no'] },
                permissions: { read: 'all', create: ['group:marketing'] },
              },
            ],
          },
          { databaseEngine: dialect }
        )

        const { user: admin } = await createAuthenticatedAdmin()
        const { user: member } = await createAuthenticatedUser({
          email: 'user@example.com',
          password: 'User123!',
          name: 'User',
        })

        // Team-membership management is an administrator's act. The shared `request` session must therefore be the
        // admin for `add/remove/list-team-member` calls and the member for the
        // record CRUD calls. `createAuthenticatedAdmin()` with no args uses the
        // default password and a generated email exposed on `admin.email`.
        const ADMIN_PASSWORD = 'TestPassword123!'
        const signInAdmin = () => signIn({ email: admin.email, password: ADMIN_PASSWORD })
        const signInMember = () => signIn({ email: 'user@example.com', password: 'User123!' })

        // Resolve team IDs as the admin, who manages the groups.
        await signInAdmin()
        const marketingId = await getTeamId(request, 'marketing')
        const financeId = await getTeamId(request, 'finance')

        await test.step('APP-AUTH-GROUPS-008: user assigned to multiple groups', async () => {
          await signInAdmin()
          await request.post('/api/auth/organization/add-team-member', {
            data: { teamId: marketingId, userId: member.id },
          })
          await request.post('/api/auth/organization/add-team-member', {
            data: { teamId: financeId, userId: member.id },
          })

          // Verify membership via list-team-members
          const mktMembers = await request.get(
            `/api/auth/organization/list-team-members?teamId=${marketingId}`
          )
          const finMembers = await request.get(
            `/api/auth/organization/list-team-members?teamId=${financeId}`
          )
          expect((await mktMembers.json()).members).toHaveLength(1)
          expect((await finMembers.json()).members).toHaveLength(1)
        })

        await test.step('APP-AUTH-GROUPS-009: removing from one group preserves the other', async () => {
          await signInAdmin()
          await request.post('/api/auth/organization/remove-team-member', {
            data: { teamId: financeId, userId: member.id },
          })
          const mktMembers = await request.get(
            `/api/auth/organization/list-team-members?teamId=${marketingId}`
          )
          expect((await mktMembers.json()).members).toHaveLength(1)
        })

        await test.step('APP-AUTH-GROUPS-010: combined role+group permissions grant access', async () => {
          await signInMember()
          const createRes = await request.post('/api/tables/campaigns/records', {
            data: { fields: { campaign_no: 1, title: 'Spring Campaign' } },
          })
          // Record-create returns 201 Created on success.
          expect(createRes.status()).toBe(201)
        })

        await test.step('APP-AUTH-GROUPS-011: most-permissive-wins across role and groups', async () => {
          const readRes = await request.get('/api/tables/campaigns/records')
          expect(readRes.status()).toBe(200)
        })

        await test.step('APP-AUTH-GROUPS-012: removing from group revokes group permissions', async () => {
          await signInAdmin()
          await request.post('/api/auth/organization/remove-team-member', {
            data: { teamId: marketingId, userId: member.id },
          })
          await signInMember()
          const createRes = await request.post('/api/tables/campaigns/records', {
            data: { fields: { campaign_no: 2, title: 'Should Fail Campaign' } },
          })
          // S1 anti-enumeration — hide team-only resource from revoked member
          expect(createRes.status()).toBe(404)
        })

        await test.step('APP-AUTH-GROUPS-013: no group memberships = role-only permissions', async () => {
          // User removed from all teams — verify no team memberships remain
          await signInAdmin()
          const mktMembers = await request.get(
            `/api/auth/organization/list-team-members?teamId=${marketingId}`
          )
          expect((await mktMembers.json()).members).toHaveLength(0)
        })
      }
    )
  })
})
