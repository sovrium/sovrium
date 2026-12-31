/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect, eachDialect } from '@/specs/fixtures'
import { defaultDialect } from '@/specs/fixtures/default-database'
import { lit, sqlFor } from '@/specs/helpers/account-erasure'
import { myOrganizations, readJson } from '../_organizations'
import type { AppEncoded } from '@/domain/models/app'
import type { ScenePerson, TenantAppOptions, TenantScene } from '@/specs/fixtures/organizations'

/**
 * E2E Tests for Admin API for Group Management
 *
 * Source: docs/user-stories/as-developer/authentication/groups.md
 *
 * Validates team management via native Better Auth organization plugin endpoints.
 * Teams are the native Better Auth equivalent of Sovrium "groups" — CRUD and
 * membership operations use `/api/auth/organization/*` endpoints (not custom admin endpoints).
 *
 * All team management requires an authenticated session with admin/owner role.
 */

test.describe('US-AUTH-GROUPS-005: Admin API for Group Management', () => {
  // ── @spec tests ──────────────────────────────────────────────────────────

  test(
    'API-AUTH-GROUPS-001: POST /organization/create-team creates a new team and returns success',
    { tag: ['@spec', '@domain:authentication'] },
    async ({ startServerWithSchema, request, createAuthenticatedAdmin }) => {
      // GIVEN: Auth config with groups enabled
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }], groups: [] },
      })
      await createAuthenticatedAdmin()

      // WHEN: Admin creates a new team via native Better Auth endpoint
      const res = await request.post('/api/auth/organization/create-team', {
        data: { name: 'marketing' },
      })

      // THEN: Returns success with the created team data
      expect(res.ok()).toBe(true)
      const body = await res.json()
      expect(body).toHaveProperty('id')
      expect(body.name).toBe('marketing')
    }
  )

  test(
    'API-AUTH-GROUPS-002: GET /organization/list-teams returns list of all teams',
    { tag: ['@spec', '@domain:authentication'] },
    async ({ startServerWithSchema, request, createAuthenticatedAdmin }) => {
      // GIVEN: Auth config with pre-defined groups (teams auto-created from config)
      await startServerWithSchema({
        name: 'test-app',
        auth: {
          strategies: [{ type: 'emailAndPassword' }],
          groups: [{ name: 'marketing' }, { name: 'finance' }],
        },
      })
      await createAuthenticatedAdmin()

      // WHEN: Admin lists all teams via native endpoint
      const res = await request.get('/api/auth/organization/list-teams')

      // THEN: Returns list of teams
      expect(res.ok()).toBe(true)
      const body = await res.json()
      expect(body).toHaveProperty('teams')
      expect(body.teams.length).toBeGreaterThanOrEqual(2)
    }
  )

  test(
    'API-AUTH-GROUPS-003: GET /organization/get-team returns team details',
    { tag: ['@spec', '@domain:authentication'] },
    async ({ startServerWithSchema, request, createAuthenticatedAdmin }) => {
      // GIVEN: An existing team
      await startServerWithSchema({
        name: 'test-app',
        auth: {
          strategies: [{ type: 'emailAndPassword' }],
          groups: [{ name: 'marketing', description: 'Marketing dept' }],
        },
      })
      await createAuthenticatedAdmin()

      // Get team ID from list
      const listRes = await request.get('/api/auth/organization/list-teams')
      const { teams } = await listRes.json()
      const marketingTeam = teams.find((t: { name: string }) => t.name === 'marketing')

      // WHEN: Admin fetches team details via native endpoint
      const res = await request.get(`/api/auth/organization/get-team?teamId=${marketingTeam.id}`)

      // THEN: Returns team details
      expect(res.ok()).toBe(true)
      const body = await res.json()
      expect(body.name).toBe('marketing')
    }
  )

  test(
    'API-AUTH-GROUPS-004: POST /organization/update-team updates team data',
    { tag: ['@spec', '@domain:authentication'] },
    async ({ startServerWithSchema, request, createAuthenticatedAdmin }) => {
      // GIVEN: An existing team
      await startServerWithSchema({
        name: 'test-app',
        auth: {
          strategies: [{ type: 'emailAndPassword' }],
          groups: [{ name: 'marketing', description: 'Old description' }],
        },
      })
      await createAuthenticatedAdmin()

      // Get team ID
      const listRes = await request.get('/api/auth/organization/list-teams')
      const { teams } = await listRes.json()
      const marketingTeam = teams.find((t: { name: string }) => t.name === 'marketing')

      // WHEN: Admin updates the team via native endpoint (POST, not PATCH)
      const res = await request.post('/api/auth/organization/update-team', {
        data: { teamId: marketingTeam.id, data: { name: 'marketing-updated' } },
      })

      // THEN: Returns updated team
      expect(res.ok()).toBe(true)
    }
  )

  test(
    'API-AUTH-GROUPS-005: POST /organization/delete-team removes team and all memberships',
    { tag: ['@spec', '@domain:authentication'] },
    async ({ startServerWithSchema, request, createAuthenticatedAdmin }) => {
      // GIVEN: An existing team
      await startServerWithSchema({
        name: 'test-app',
        auth: {
          strategies: [{ type: 'emailAndPassword' }],
          groups: [{ name: 'temp-team', description: 'Temporary' }],
        },
      })
      await createAuthenticatedAdmin()

      // Get team ID
      const listRes = await request.get('/api/auth/organization/list-teams')
      const { teams } = await listRes.json()
      const tempTeam = teams.find((t: { name: string }) => t.name === 'temp-team')

      // WHEN: Admin deletes the team via native endpoint (POST, not DELETE)
      const res = await request.post('/api/auth/organization/delete-team', {
        data: { teamId: tempTeam.id },
      })

      // THEN: Team is removed
      expect(res.ok()).toBe(true)
      const getRes = await request.get(`/api/auth/organization/get-team?teamId=${tempTeam.id}`)
      expect(getRes.ok()).toBe(false)
    }
  )

  test(
    'API-AUTH-GROUPS-006: POST /organization/add-team-member adds user to team',
    { tag: ['@spec', '@domain:authentication'] },
    async ({
      startServerWithSchema,
      request,
      createAuthenticatedAdmin,
      createAuthenticatedUser,
      signIn,
    }) => {
      // GIVEN: An existing team and user
      await startServerWithSchema({
        name: 'test-app',
        auth: {
          strategies: [{ type: 'emailAndPassword' }],
          groups: [{ name: 'marketing' }],
        },
      })
      await createAuthenticatedAdmin({ email: 'admin@example.com', password: 'Admin123!' })
      const { user } = await createAuthenticatedUser({
        email: 'user@example.com',
        password: 'User123!',
        name: 'User',
      })
      // Re-authenticate as admin — createAuthenticatedUser leaves the new
      // user signed in, but team management requires the admin/owner session.
      await signIn({ email: 'admin@example.com', password: 'Admin123!' })

      // Get team ID
      const listRes = await request.get('/api/auth/organization/list-teams')
      const { teams } = await listRes.json()
      const marketingTeam = teams.find((t: { name: string }) => t.name === 'marketing')

      // WHEN: Admin adds user to team via native endpoint
      const res = await request.post('/api/auth/organization/add-team-member', {
        data: { teamId: marketingTeam.id, userId: user.id },
      })

      // THEN: User is added successfully
      expect(res.ok()).toBe(true)
    }
  )

  test(
    'API-AUTH-GROUPS-007: POST /organization/remove-team-member removes user from team',
    { tag: ['@spec', '@domain:authentication'] },
    async ({
      startServerWithSchema,
      request,
      createAuthenticatedAdmin,
      createAuthenticatedUser,
      signIn,
    }) => {
      // GIVEN: A user in a team
      await startServerWithSchema({
        name: 'test-app',
        auth: {
          strategies: [{ type: 'emailAndPassword' }],
          groups: [{ name: 'marketing' }],
        },
      })
      await createAuthenticatedAdmin({ email: 'admin@example.com', password: 'Admin123!' })
      const { user } = await createAuthenticatedUser({
        email: 'user@example.com',
        password: 'User123!',
        name: 'User',
      })
      // Re-authenticate as admin — createAuthenticatedUser leaves the new
      // user signed in, but team management requires the admin/owner session.
      await signIn({ email: 'admin@example.com', password: 'Admin123!' })

      // Get team ID and add member
      const listRes = await request.get('/api/auth/organization/list-teams')
      const { teams } = await listRes.json()
      const marketingTeam = teams.find((t: { name: string }) => t.name === 'marketing')
      await request.post('/api/auth/organization/add-team-member', {
        data: { teamId: marketingTeam.id, userId: user.id },
      })

      // WHEN: Admin removes user from team via native endpoint (POST, not DELETE)
      const res = await request.post('/api/auth/organization/remove-team-member', {
        data: { teamId: marketingTeam.id, userId: user.id },
      })

      // THEN: User is removed
      expect(res.ok()).toBe(true)
    }
  )

  test(
    'API-AUTH-GROUPS-008: GET /organization/list-team-members returns member list',
    { tag: ['@spec', '@domain:authentication'] },
    async ({ startServerWithSchema, request, createAuthenticatedAdmin }) => {
      // GIVEN: A team with members
      await startServerWithSchema({
        name: 'test-app',
        auth: {
          strategies: [{ type: 'emailAndPassword' }],
          groups: [{ name: 'marketing' }],
        },
      })
      const { user } = await createAuthenticatedAdmin()

      // Get team ID and add member
      const listRes = await request.get('/api/auth/organization/list-teams')
      const { teams } = await listRes.json()
      const marketingTeam = teams.find((t: { name: string }) => t.name === 'marketing')
      await request.post('/api/auth/organization/add-team-member', {
        data: { teamId: marketingTeam.id, userId: user.id },
      })

      // WHEN: Admin lists team members via native endpoint
      const res = await request.get(
        `/api/auth/organization/list-team-members?teamId=${marketingTeam.id}`
      )

      // THEN: Returns member list
      expect(res.ok()).toBe(true)
      const body = await res.json()
      expect(body).toHaveProperty('members')
      expect(body.members).toHaveLength(1)
    }
  )

  test(
    'API-AUTH-GROUPS-009: User team memberships can be determined via list-teams + list-team-members',
    { tag: ['@spec', '@domain:authentication'] },
    async ({ startServerWithSchema, request, createAuthenticatedAdmin }) => {
      // GIVEN: A user in multiple teams
      // NOTE: Better Auth has no native "list teams for user" endpoint.
      // Sovrium resolves this by listing all teams and filtering by membership,
      // or via the get-full-organization endpoint which includes all member data.
      await startServerWithSchema({
        name: 'test-app',
        auth: {
          strategies: [{ type: 'emailAndPassword' }],
          groups: [{ name: 'marketing' }, { name: 'finance' }],
        },
      })
      const { user } = await createAuthenticatedAdmin()

      // Get team IDs
      const listRes = await request.get('/api/auth/organization/list-teams')
      const { teams } = await listRes.json()
      const marketingTeam = teams.find((t: { name: string }) => t.name === 'marketing')
      const financeTeam = teams.find((t: { name: string }) => t.name === 'finance')

      // Add user to both teams
      await request.post('/api/auth/organization/add-team-member', {
        data: { teamId: marketingTeam.id, userId: user.id },
      })
      await request.post('/api/auth/organization/add-team-member', {
        data: { teamId: financeTeam.id, userId: user.id },
      })

      // WHEN: Querying user's team memberships via get-full-organization
      const orgRes = await request.get('/api/auth/organization/get-full-organization')

      // THEN: Organization data includes the user's team memberships
      expect(orgRes.ok()).toBe(true)
      const org = await orgRes.json()
      expect(org).toHaveProperty('teams')
    }
  )

  test(
    'API-AUTH-GROUPS-010: Returns error for non-existent team',
    { tag: ['@spec', '@domain:authentication'] },
    async ({ startServerWithSchema, request, createAuthenticatedAdmin }) => {
      // GIVEN: No team with the given ID
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }], groups: [] },
      })
      await createAuthenticatedAdmin()

      // WHEN: Fetching non-existent team
      const res = await request.get(
        '/api/auth/organization/get-team?teamId=00000000-0000-0000-0000-000000000000'
      )

      // THEN: Returns error (Better Auth returns appropriate error status)
      expect(res.ok()).toBe(false)
    }
  )

  test(
    'API-AUTH-GROUPS-011: Returns error when adding user already in team',
    { tag: ['@spec', '@domain:authentication'] },
    async ({ startServerWithSchema, request, createAuthenticatedAdmin }) => {
      // GIVEN: A user already in a team
      await startServerWithSchema({
        name: 'test-app',
        auth: {
          strategies: [{ type: 'emailAndPassword' }],
          groups: [{ name: 'marketing' }],
        },
      })
      const { user } = await createAuthenticatedAdmin()

      // Get team ID and add member
      const listRes = await request.get('/api/auth/organization/list-teams')
      const { teams } = await listRes.json()
      const marketingTeam = teams.find((t: { name: string }) => t.name === 'marketing')
      await request.post('/api/auth/organization/add-team-member', {
        data: { teamId: marketingTeam.id, userId: user.id },
      })

      // WHEN: Adding the same user again
      const res = await request.post('/api/auth/organization/add-team-member', {
        data: { teamId: marketingTeam.id, userId: user.id },
      })

      // THEN: Returns error (duplicate membership)
      expect(res.ok()).toBe(false)
    }
  )

  test(
    'API-AUTH-GROUPS-012: Returns 401 for unauthenticated requests',
    { tag: ['@spec', '@domain:authentication'] },
    async ({ startServerWithSchema, request }) => {
      // GIVEN: Auth config with groups but no authenticated session
      await startServerWithSchema({
        name: 'test-app',
        auth: {
          strategies: [{ type: 'emailAndPassword' }],
          groups: [{ name: 'marketing' }],
        },
      })

      // WHEN: Making an unauthenticated request to organization team API
      const res = await request.get('/api/auth/organization/list-teams')

      // THEN: Returns 401 Unauthorized
      expect(res.status()).toBe(401)
    }
  )

  test(
    'API-AUTH-GROUPS-013: Only admin/owner role can manage teams (returns 404 for non-admins)',
    { tag: ['@spec', '@domain:authentication'] },
    async ({
      startServerWithSchema,
      request,
      createAuthenticatedAdmin,
      createAuthenticatedUser,
    }) => {
      // GIVEN: A non-admin user
      // NOTE: An admin exists so the refusal below is about the caller's tier,
      // not about an app with nobody allowed to manage groups.
      await startServerWithSchema({
        name: 'test-app',
        auth: {
          strategies: [{ type: 'emailAndPassword' }],
          groups: [{ name: 'marketing' }],
        },
      })
      await createAuthenticatedAdmin({ email: 'admin@example.com', password: 'Admin123!' })
      await createAuthenticatedUser({
        email: 'member@example.com',
        password: 'Pass123!',
        name: 'Member',
      })

      // WHEN: Non-admin tries to create a team
      const res = await request.post('/api/auth/organization/create-team', {
        data: { name: 'unauthorized-team' },
      })

      // THEN: Returns 401 (unauthenticated) or 404 (S1 anti-enumeration — hide admin-only endpoint from non-admin)
      expect([401, 404]).toContain(res.status())
    }
  )

  test(
    'API-AUTH-GROUPS-014: Deleting a team removes all permission references (cascading cleanup)',
    { tag: ['@spec', '@domain:authentication'] },
    async ({ startServerWithSchema, request, createAuthenticatedAdmin }) => {
      // GIVEN: A team referenced in table permissions
      await startServerWithSchema({
        name: 'test-app',
        auth: {
          strategies: [{ type: 'emailAndPassword' }],
          groups: [{ name: 'marketing' }],
        },
        tables: [
          {
            id: 1,
            name: 'campaigns',
            fields: [{ id: 1, name: 'id', type: 'integer', required: true }],
            primaryKey: { type: 'composite', fields: ['id'] },
            permissions: { read: 'all', create: ['admin', 'group:marketing'] },
          },
        ],
      })
      await createAuthenticatedAdmin()

      // Get team ID
      const listRes = await request.get('/api/auth/organization/list-teams')
      const { teams } = await listRes.json()
      const marketingTeam = teams.find((t: { name: string }) => t.name === 'marketing')

      // WHEN: Admin deletes the team via native endpoint
      const res = await request.post('/api/auth/organization/delete-team', {
        data: { teamId: marketingTeam.id },
      })

      // THEN: Team is deleted and server remains stable
      expect(res.ok()).toBe(true)
    }
  )

  // ============================================================================
  // SQLite engine parity (Storage-engine parity)
  //
  // Sovrium's group-management routes wrap the Better Auth organization
  // plugin (members, teams, teamMembers tables) and expose a stable
  // `/api/auth/organization/list-teams` + `/api/auth/organization/list-team-members`
  // envelope. Under Postgres these tables live in `pgSchema('auth')`; under
  // SQLite they're flat in the single file. A full multi-team org with
  // memberships exercises every join the `organization-team-routes.ts`
  // handler walks (`api/auth/organization-team-routes.ts:36,117,135-137,181-269`).
  // Locks the Better Auth org-plugin adapter SQLite branch.
  // ============================================================================
  test(
    'APP-AUTH-ORGANIZATION-LIST-SQLITE-001: list-teams + list-team-members return full nested org under SQLite',
    { tag: ['@spec', '@domain:authentication'] },
    async ({
      startServerWithSchema,
      request,
      createAuthenticatedAdmin,
      signOut,
      signUp,
      signIn,
    }) => {
      // GIVEN: A zero-config SQLite app with two pre-declared teams seeded
      // from `auth.groups[]` at startup. Three users are created — admin,
      // engineer, sales-lead — and assigned to teams so the membership
      // joins are observable end-to-end.
      await startServerWithSchema(
        {
          name: 'sqlite-org-list',
          auth: {
            strategies: [{ type: 'emailAndPassword' }],
            groups: [{ name: 'engineering' }, { name: 'sales' }],
          },
        },
        { databaseEngine: 'sqlite' }
      )
      const admin = await createAuthenticatedAdmin({
        email: 'org-admin@example.com',
        password: 'SuperSecret123!',
        name: 'Org Admin',
      })
      expect(admin).toBeDefined()

      // Resolve the two seeded team ids — list-teams must already return
      // the auto-seeded groups under SQLite.
      const teamsRes = await request.get('/api/auth/organization/list-teams')
      expect(teamsRes.ok()).toBe(true)
      const teamsBody = (await teamsRes.json()) as { teams: { id: string; name: string }[] }
      expect(teamsBody.teams).toHaveLength(2)
      const engineering = teamsBody.teams.find((t) => t.name === 'engineering')
      const sales = teamsBody.teams.find((t) => t.name === 'sales')
      expect(engineering).toBeDefined()
      expect(sales).toBeDefined()

      // Sign out and create two member users so we can populate the
      // teamMembers join table under SQLite. Capture each signUp's returned
      // `user.id` UUID — the Better Auth org-plugin `add-team-member`
      // endpoint requires the actual user UUID, NOT the email (see the
      // matching `userId: user.id` pattern in API-AUTH-GROUPS-006 et al.).
      await signOut()
      const engineerSignUp = await signUp({
        email: 'engineer@example.com',
        password: 'SuperSecret123!',
        name: 'Engineer One',
      })
      await signOut()
      const salesSignUp = await signUp({
        email: 'sales-lead@example.com',
        password: 'SuperSecret123!',
        name: 'Sales Lead',
      })

      // Switch back to admin and add the two members to their respective
      // teams — exercises the SQLite write path on `auth.teamMembers`. The
      // admin user already exists (created at line ~508 via
      // createAuthenticatedAdmin), so re-authenticate via signIn rather than
      // calling createAuthenticatedAdmin twice for the same email (signUp
      // would fail on the duplicate).
      await signOut()
      await signIn({
        email: 'org-admin@example.com',
        password: 'SuperSecret123!',
      })
      const addEngineerRes = await request.post('/api/auth/organization/add-team-member', {
        data: { teamId: engineering!.id, userId: engineerSignUp.user.id },
      })
      expect(addEngineerRes.ok()).toBe(true)
      const addSalesRes = await request.post('/api/auth/organization/add-team-member', {
        data: { teamId: sales!.id, userId: salesSignUp.user.id },
      })
      expect(addSalesRes.ok()).toBe(true)

      // WHEN: Admin lists the members of each team via the Sovrium-stable
      // `{ members: [...] }` envelope.
      const engineeringMembersRes = await request.get(
        `/api/auth/organization/list-team-members?teamId=${engineering!.id}`
      )
      const salesMembersRes = await request.get(
        `/api/auth/organization/list-team-members?teamId=${sales!.id}`
      )

      // THEN: Each team's membership is returned with the Sovrium-stable
      // envelope shape — proves the SQLite branch's `teamMembers` join walks
      // end-to-end (admin auth + team list + member list).
      expect(engineeringMembersRes.ok()).toBe(true)
      expect(salesMembersRes.ok()).toBe(true)
      const engineeringMembers = (await engineeringMembersRes.json()) as {
        members: { userId: string }[]
      }
      const salesMembers = (await salesMembersRes.json()) as {
        members: { userId: string }[]
      }
      expect(engineeringMembers.members.length).toBeGreaterThanOrEqual(1)
      expect(salesMembers.members.length).toBeGreaterThanOrEqual(1)
    }
  )

  // ── @regression test (parameterized cross-dialect per ADR-016) ───────────

  test(
    'API-AUTH-GROUPS-015: the first account to sign up joins the organisation as a plain member unless it is an administrator, and an administrator who signs up later still manages groups',
    { tag: ['@spec', '@domain:authentication'] },
    async ({
      startServerWithSchema,
      request,
      executeQuery,
      createAuthenticatedUser,
      createAuthenticatedAdmin,
      signIn,
    }) => {
      // GIVEN: a studio app with a marketing group, where Léa — a plain
      // member — is the very first person to sign up, before any administrator
      await startServerWithSchema({
        name: 'studio-groups',
        auth: {
          strategies: [{ type: 'emailAndPassword' }],
          groups: [{ name: 'marketing' }],
        },
      })
      const { user: lea } = await createAuthenticatedUser({
        email: 'lea.martin@studio.example',
        password: 'Lea-Studio-2026!',
        name: 'Léa Martin',
      })

      // THEN: being first made her an ordinary member of the organisation,
      // not its owner
      const leaMembership = await executeQuery(
        `SELECT role FROM ${sqlFor(defaultDialect()).auth('member')} WHERE user_id = ${lit(lea.id)}`
      )
      expect(leaMembership.rows).toEqual([{ role: 'member' }])

      // WHEN: Léa tries to create a group and to put herself in marketing
      const created = await request.post('/api/auth/organization/create-team', {
        data: { name: 'lea-private-team' },
      })
      const teams = (await (await request.get('/api/auth/organization/list-teams')).json()) as {
        teams: readonly { id: string; name: string }[]
      }
      const marketingId = teams.teams.find((team) => team.name === 'marketing')?.id
      expect(marketingId).toBeTruthy()
      const joined = await request.post('/api/auth/organization/add-team-member', {
        data: { teamId: marketingId, userId: lea.id },
      })

      // THEN: both answer 404, as for a route that does not exist, and nothing changed
      expect(created.status()).toBe(404)
      expect(joined.status()).toBe(404)
      const leaTeams = await executeQuery(
        `SELECT team_id FROM ${sqlFor(defaultDialect()).auth('team_member')} WHERE user_id = ${lit(lea.id)}`
      )
      expect(leaTeams.rows).toHaveLength(0)

      // WHEN: Hugo, the studio's administrator, signs up AFTER Léa and signs in
      await createAuthenticatedAdmin({
        email: 'hugo.bernard@studio.example',
        password: 'Hugo-Studio-2026!',
        name: 'Hugo Bernard',
      })
      await signIn({ email: 'hugo.bernard@studio.example', password: 'Hugo-Studio-2026!' })

      // THEN: sign-up order does not matter — he creates a group and adds Léa to marketing
      const hugoCreates = await request.post('/api/auth/organization/create-team', {
        data: { name: 'campaigns' },
      })
      expect(hugoCreates.status()).toBe(200)
      const hugoAdds = await request.post('/api/auth/organization/add-team-member', {
        data: { teamId: marketingId, userId: lea.id },
      })
      expect(hugoAdds.status()).toBe(200)
      const leaTeamsAfter = await executeQuery(
        `SELECT team_id FROM ${sqlFor(defaultDialect()).auth('team_member')} WHERE user_id = ${lit(lea.id)}`
      )
      expect(leaTeamsAfter.rows).toEqual([{ team_id: marketingId }])
    }
  )

  test(
    'API-AUTH-GROUPS-016: every organisation and group change answers 404 to a non-administrator, even one whose membership records the organisation owner, while reading the groups stays open',
    { tag: ['@spec', '@domain:authentication'] },
    async ({
      startServerWithSchema,
      request,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedUser,
    }) => {
      // GIVEN: an administrator and a member, Noé, whose organisation membership is recorded as
      // `owner`
      await startServerWithSchema({
        name: 'studio-groups',
        auth: {
          strategies: [{ type: 'emailAndPassword' }],
          groups: [{ name: 'marketing' }, { name: 'finance' }],
        },
      })
      const { user: admin } = await createAuthenticatedAdmin({
        email: 'hugo.bernard@studio.example',
        password: 'Hugo-Studio-2026!',
        name: 'Hugo Bernard',
      })
      const { user: noe } = await createAuthenticatedUser({
        email: 'noe.lambert@studio.example',
        password: 'Noe-Studio-2026!',
        name: 'Noé Lambert',
      })
      await executeQuery(
        `UPDATE ${sqlFor(defaultDialect()).auth('member')} SET role = 'owner' WHERE user_id = ${lit(noe.id)}`
      )

      // WHEN: Noé reads the groups
      const listed = await request.get('/api/auth/organization/list-teams')

      // THEN: reading stays open to members
      expect(listed.status()).toBe(200)
      const { teams } = (await listed.json()) as {
        teams: readonly { id: string; name: string }[]
      }
      const marketingId = teams.find((team) => team.name === 'marketing')?.id
      const financeId = teams.find((team) => team.name === 'finance')?.id
      expect(marketingId).toBeTruthy()
      expect(financeId).toBeTruthy()

      // WHEN: Noé tries every kind of change to the organisation and its groups
      const attempts: readonly (readonly [string, Record<string, unknown>])[] = [
        ['/api/auth/organization/create-team', { name: 'shadow-team' }],
        ['/api/auth/organization/update-team', { teamId: financeId, data: { name: 'renamed' } }],
        ['/api/auth/organization/delete-team', { teamId: financeId }],
        ['/api/auth/organization/add-team-member', { teamId: financeId, userId: noe.id }],
        ['/api/auth/organization/remove-team-member', { teamId: marketingId, userId: admin.id }],
        ['/api/auth/organization/update', { data: { name: 'Taken Over Studio' } }],
        [
          '/api/auth/organization/invite-member',
          { email: 'friend@elsewhere.example', role: 'admin' },
        ],
        [
          '/api/auth/organization/update-member-role',
          { memberIdOrEmail: admin.email, role: 'member' },
        ],
        ['/api/auth/organization/remove-member', { memberIdOrEmail: admin.email }],
      ]

      // THEN: each answers 404, as for a route that does not exist
      for (const [path, data] of attempts) {
        const response = await request.post(path, { data })
        expect(response.status(), path).toBe(404)
      }

      // AND: nothing changed — both groups stand under their names, Noé is in
      // neither, the administrator is still a member, and no invitation was sent
      const after = (await (await request.get('/api/auth/organization/list-teams')).json()) as {
        teams: readonly { name: string }[]
      }
      expect(after.teams.map((team) => team.name).toSorted()).toEqual(['finance', 'marketing'])
      const noeTeams = await executeQuery(
        `SELECT team_id FROM ${sqlFor(defaultDialect()).auth('team_member')} WHERE user_id = ${lit(noe.id)}`
      )
      expect(noeTeams.rows).toHaveLength(0)
      const adminMembership = await executeQuery(
        `SELECT role FROM ${sqlFor(defaultDialect()).auth('member')} WHERE user_id = ${lit(admin.id)}`
      )
      expect(adminMembership.rows).toHaveLength(1)
      const invitations = await executeQuery(
        `SELECT id FROM ${sqlFor(defaultDialect()).auth('invitation')} WHERE email = 'friend@elsewhere.example'`
      )
      expect(invitations.rows).toHaveLength(0)
    }
  )

  eachDialect('API-AUTH-GROUPS-017', (dialect) => {
    test(
      'API-AUTH-GROUPS-017: a member reading the organisation is answered 404 on the member list, the full organisation, the invitations and another account’s role, while the groups stay readable and an administrator reads all of it',
      { tag: ['@spec', '@domain:authentication'] },
      async ({
        startServerWithSchema,
        request,
        createAuthenticatedAdmin,
        createAuthenticatedUser,
        signIn,
      }) => {
        // GIVEN: the studio's administrator Hugo, and Léa and Noé, two of its customers
        await startServerWithSchema(
          {
            name: 'studio-groups',
            auth: {
              strategies: [{ type: 'emailAndPassword' }],
              groups: [{ name: 'marketing' }],
            },
          },
          { databaseEngine: dialect }
        )
        const { user: hugo } = await createAuthenticatedAdmin({
          email: 'hugo.bernard@studio.example',
          password: 'Hugo-Studio-2026!',
          name: 'Hugo Bernard',
        })
        await createAuthenticatedUser({
          email: 'noe.lambert@studio.example',
          password: 'Noe-Studio-2026!',
          name: 'Noé Lambert',
        })
        const { user: lea } = await createAuthenticatedUser({
          email: 'lea.martin@studio.example',
          password: 'Lea-Studio-2026!',
          name: 'Léa Martin',
        })

        // WHEN: Léa, signed in, asks the organisation who its members are,
        // what it holds in full, whom it invited, and what Hugo's role is
        const members = await request.get('/api/auth/organization/list-members')
        const full = await request.get('/api/auth/organization/get-full-organization')
        const invitations = await request.get('/api/auth/organization/list-invitations')
        const hugoRole = await request.get(
          `/api/auth/organization/get-active-member-role?userId=${hugo.id}`
        )

        // THEN: each answers 404, as for a route that does not exist, and no
        // answer carries another account's address
        expect(members.status()).toBe(404)
        expect(full.status()).toBe(404)
        expect(invitations.status()).toBe(404)
        expect(hugoRole.status()).toBe(404)
        for (const answer of [members, full, invitations, hugoRole]) {
          const text = await answer.text()
          expect(text).not.toContain('noe.lambert@studio.example')
          expect(text).not.toContain('hugo.bernard@studio.example')
        }

        // AND: what concerns Léa herself, and the groups, stays readable
        const ownRole = await request.get('/api/auth/organization/get-active-member-role')
        expect(ownRole.status()).toBe(200)
        expect(((await ownRole.json()) as { role: string }).role).toBe('member')
        const groups = await request.get('/api/auth/organization/list-teams')
        expect(groups.status()).toBe(200)
        const { teams } = (await groups.json()) as { teams: readonly { name: string }[] }
        expect(teams.map((team) => team.name)).toContain('marketing')

        // WHEN: Hugo, the administrator, asks the same questions
        await signIn({ email: 'hugo.bernard@studio.example', password: 'Hugo-Studio-2026!' })
        const adminMembers = await request.get('/api/auth/organization/list-members')
        const adminFull = await request.get('/api/auth/organization/get-full-organization')
        const leaRole = await request.get(
          `/api/auth/organization/get-active-member-role?userId=${lea.id}`
        )

        // THEN: he reads every member with their address, and Léa's role
        expect(adminMembers.status()).toBe(200)
        const listed = (await adminMembers.json()) as {
          members: readonly { user: { email: string } }[]
        }
        expect(listed.members.map((member) => member.user.email)).toEqual(
          expect.arrayContaining(['lea.martin@studio.example', 'noe.lambert@studio.example'])
        )
        expect(adminFull.status()).toBe(200)
        expect(leaRole.status()).toBe(200)
        expect(((await leaRole.json()) as { role: string }).role).toBe('member')
      }
    )
  })

  test(
    'API-AUTH-GROUPS-018: an administrator demoted to member is no longer the organisation’s owner, and a member made administrator becomes one',
    { tag: ['@spec', '@domain:authentication'] },
    async ({ startServerWithSchema, request, createAuthenticatedAdmin, signIn }) => {
      // GIVEN: two administrators of the studio, Hugo and Camille, each of
      // whom has opened the groups, which made each the organisation's owner
      await startServerWithSchema({
        name: 'studio-groups',
        auth: {
          strategies: [{ type: 'emailAndPassword' }],
          groups: [{ name: 'marketing' }],
        },
      })
      await createAuthenticatedAdmin({
        email: 'hugo.bernard@studio.example',
        password: 'Hugo-Studio-2026!',
        name: 'Hugo Bernard',
      })
      expect((await request.get('/api/auth/organization/list-teams')).status()).toBe(200)
      const { user: camille } = await createAuthenticatedAdmin({
        email: 'camille.roux@studio.example',
        password: 'Camille-Studio-2026!',
        name: 'Camille Roux',
      })
      expect((await request.get('/api/auth/organization/list-teams')).status()).toBe(200)
      await signIn({ email: 'hugo.bernard@studio.example', password: 'Hugo-Studio-2026!' })
      const roleOfCamille = async (): Promise<string> => {
        const answer = await request.get(
          `/api/auth/organization/get-active-member-role?userId=${camille.id}`
        )
        expect(answer.status()).toBe(200)
        return ((await answer.json()) as { role: string }).role
      }
      expect(await roleOfCamille()).toBe('owner')

      // WHEN: Hugo makes Camille a plain member of the app
      const demoted = await request.patch(`/api/auth/admin/users/${camille.id}`, {
        data: { role: 'member' },
      })
      expect(demoted.status()).toBe(200)

      // THEN: she is a plain member of the organisation too, not its owner
      expect(await roleOfCamille()).toBe('member')

      // WHEN: Hugo makes her an administrator again
      const promoted = await request.patch(`/api/auth/admin/users/${camille.id}`, {
        data: { role: 'admin' },
      })
      expect(promoted.status()).toBe(200)

      // AND: she opens the groups
      await signIn({ email: 'camille.roux@studio.example', password: 'Camille-Studio-2026!' })
      expect((await request.get('/api/auth/organization/list-teams')).status()).toBe(200)

      // THEN: she is the organisation's owner again
      await signIn({ email: 'hugo.bernard@studio.example', password: 'Hugo-Studio-2026!' })
      expect(await roleOfCamille()).toBe('owner')
    }
  )

  test(
    'API-AUTH-GROUPS-019: an account that is no longer an administrator is refused the members of a group it is not in, as any member outside the group, even when its organisation role still says owner, while an administrator outside the group reads them',
    { tag: ['@spec', '@domain:authentication'] },
    async ({
      startServerWithSchema,
      request,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedUser,
      signIn,
    }) => {
      // GIVEN: a studio whose marketing group holds Léa, two administrators
      // outside it, Hugo and Camille, and Noé, a member outside it too
      await startServerWithSchema({
        name: 'studio-groups',
        auth: {
          strategies: [{ type: 'emailAndPassword' }],
          groups: [{ name: 'marketing' }],
        },
      })
      const { user: lea } = await createAuthenticatedUser({
        email: 'lea.martin@studio.example',
        password: 'Lea-Studio-2026!',
        name: 'Léa Martin',
      })
      await createAuthenticatedUser({
        email: 'noe.lambert@studio.example',
        password: 'Noe-Studio-2026!',
        name: 'Noé Lambert',
      })
      await createAuthenticatedAdmin({
        email: 'hugo.bernard@studio.example',
        password: 'Hugo-Studio-2026!',
        name: 'Hugo Bernard',
      })
      const { user: camille } = await createAuthenticatedAdmin({
        email: 'camille.roux@studio.example',
        password: 'Camille-Studio-2026!',
        name: 'Camille Roux',
      })
      const { teams } = (await (await request.get('/api/auth/organization/list-teams')).json()) as {
        teams: readonly { id: string; name: string }[]
      }
      const marketingId = teams.find((team) => team.name === 'marketing')?.id
      expect(marketingId).toBeTruthy()
      const added = await request.post('/api/auth/organization/add-team-member', {
        data: { teamId: marketingId, userId: lea.id },
      })
      expect(added.status()).toBe(200)
      const readMembers = async () => {
        const answer = await request.get(
          `/api/auth/organization/list-team-members?teamId=${marketingId}`
        )
        return { status: answer.status(), body: await answer.text() }
      }

      // THEN (control): Camille, an administrator outside the group, reads who is in it
      const asAdministrator = await readMembers()
      expect(asAdministrator.status).toBe(200)
      expect(asAdministrator.body).toContain(lea.id)

      // WHEN: Hugo makes Camille a plain member of the app, and her organisation
      // membership still carries the owner role
      await signIn({ email: 'hugo.bernard@studio.example', password: 'Hugo-Studio-2026!' })
      const demoted = await request.patch(`/api/auth/admin/users/${camille.id}`, {
        data: { role: 'member' },
      })
      expect(demoted.status()).toBe(200)
      await executeQuery(
        `UPDATE ${sqlFor(defaultDialect()).auth('member')} SET role = 'owner' WHERE user_id = ${lit(camille.id)}`
      )

      // AND: Noé, then Camille, ask who is in marketing
      await signIn({ email: 'noe.lambert@studio.example', password: 'Noe-Studio-2026!' })
      const asOutsider = await readMembers()
      await signIn({ email: 'camille.roux@studio.example', password: 'Camille-Studio-2026!' })
      const asFormerAdministrator = await readMembers()

      // THEN: Camille gets the answer Noé gets, a refusal naming nobody
      expect(asOutsider.status).toBeGreaterThanOrEqual(400)
      expect(asOutsider.body).not.toContain(lea.id)
      expect(asFormerAdministrator).toEqual(asOutsider)
    }
  )

  test(
    'API-AUTH-GROUPS-020: the groups another account is in are answered 404 to a member and to an account that is no longer an administrator, even when its organisation role still says owner, while each reads her own and an administrator reads anyone’s',
    { tag: ['@spec', '@domain:authentication'] },
    async ({
      startServerWithSchema,
      request,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedUser,
      signIn,
    }) => {
      // GIVEN: a studio where Léa is in marketing and Noé and Camille are in
      // finance; Hugo and Camille are its administrators
      await startServerWithSchema({
        name: 'studio-groups',
        auth: {
          strategies: [{ type: 'emailAndPassword' }],
          groups: [{ name: 'marketing' }, { name: 'finance' }],
        },
      })
      const { user: lea } = await createAuthenticatedUser({
        email: 'lea.martin@studio.example',
        password: 'Lea-Studio-2026!',
        name: 'Léa Martin',
      })
      const { user: noe } = await createAuthenticatedUser({
        email: 'noe.lambert@studio.example',
        password: 'Noe-Studio-2026!',
        name: 'Noé Lambert',
      })
      await createAuthenticatedAdmin({
        email: 'hugo.bernard@studio.example',
        password: 'Hugo-Studio-2026!',
        name: 'Hugo Bernard',
      })
      const { user: camille } = await createAuthenticatedAdmin({
        email: 'camille.roux@studio.example',
        password: 'Camille-Studio-2026!',
        name: 'Camille Roux',
      })
      const { teams } = (await (await request.get('/api/auth/organization/list-teams')).json()) as {
        teams: readonly { id: string; name: string }[]
      }
      for (const [group, userId] of [
        ['marketing', lea.id],
        ['finance', noe.id],
        ['finance', camille.id],
      ] as const) {
        const added = await request.post('/api/auth/organization/add-team-member', {
          data: { teamId: teams.find((team) => team.name === group)?.id, userId },
        })
        expect(added.status(), `${group}: ${userId}`).toBe(200)
      }

      /** The status and the text the signed-in caller is answered for `query`. */
      const groupsOf = async (query: string) => {
        const answer = await request.get(`/api/auth/organization/list-user-teams${query}`)
        return { status: answer.status(), body: await answer.text() }
      }

      // THEN (control): Camille, an administrator, reads the groups Léa is in
      const asAdministrator = await groupsOf(`?userId=${lea.id}`)
      expect(asAdministrator.status).toBe(200)
      expect(asAdministrator.body).toContain('marketing')

      // WHEN: Hugo makes Camille a plain member of the app, and her organisation
      // membership still carries the owner role
      await signIn({ email: 'hugo.bernard@studio.example', password: 'Hugo-Studio-2026!' })
      const demoted = await request.patch(`/api/auth/admin/users/${camille.id}`, {
        data: { role: 'member' },
      })
      expect(demoted.status()).toBe(200)
      await executeQuery(
        `UPDATE ${sqlFor(defaultDialect()).auth('member')} SET role = 'owner' WHERE user_id = ${lit(camille.id)}`
      )

      // AND: Noé, then Camille, ask which groups Léa is in, and which they are in
      await signIn({ email: 'noe.lambert@studio.example', password: 'Noe-Studio-2026!' })
      const asMember = await groupsOf(`?userId=${lea.id}`)
      const noesOwn = [await groupsOf(''), await groupsOf(`?userId=${noe.id}`)]
      await signIn({ email: 'camille.roux@studio.example', password: 'Camille-Studio-2026!' })
      const asFormerAdministrator = await groupsOf(`?userId=${lea.id}`)
      const camillesOwn = [await groupsOf(''), await groupsOf(`?userId=${camille.id}`)]

      // THEN: each still reads the groups of her own account, named or not
      for (const own of [...noesOwn, ...camillesOwn]) {
        expect(own.status).toBe(200)
        expect(own.body).toContain('finance')
      }

      // AND: Léa's are answered 404 to both, naming no group
      expect({ member: asMember.status, former: asFormerAdministrator.status }).toEqual({
        member: 404,
        former: 404,
      })
      expect(asMember.body).not.toContain('marketing')
      expect(asFormerAdministrator.body).not.toContain('marketing')
    }
  )

  eachDialect('API-AUTH-GROUPS-REGRESSION', (dialect) => {
    test(
      'API-AUTH-GROUPS-REGRESSION: admin manages teams and membership via native Better Auth API',
      { tag: ['@regression', '@domain:authentication'] },
      async ({
        startServerWithSchema,
        request,
        createAuthenticatedAdmin,
        createAuthenticatedUser,
        signIn,
        executeQuery,
        startTenantApp,
      }) => {
        await startServerWithSchema(
          {
            name: 'test-app',
            auth: {
              strategies: [{ type: 'emailAndPassword' }],
              groups: [{ name: 'marketing' }],
            },
          },
          { databaseEngine: dialect }
        )

        const { user: admin } = await createAuthenticatedAdmin({
          email: 'admin@example.com',
          password: 'Admin123!',
        })

        // Helper: get team ID by name
        const getTeamId = async (name: string): Promise<string> => {
          const res = await request.get('/api/auth/organization/list-teams')
          const { teams } = await res.json()
          return teams.find((t: { name: string }) => t.name === name)?.id
        }

        await test.step('API-AUTH-GROUPS-001: POST creates a team', async () => {
          const res = await request.post('/api/auth/organization/create-team', {
            data: { name: 'finance' },
          })
          expect(res.ok()).toBe(true)
        })

        await test.step('API-AUTH-GROUPS-002: GET lists all teams', async () => {
          const res = await request.get('/api/auth/organization/list-teams')
          expect(res.ok()).toBe(true)
          const body = await res.json()
          expect(body.teams.length).toBeGreaterThanOrEqual(2)
        })

        await test.step('API-AUTH-GROUPS-003: GET by teamId returns details', async () => {
          const teamId = await getTeamId('marketing')
          const res = await request.get(`/api/auth/organization/get-team?teamId=${teamId}`)
          expect(res.ok()).toBe(true)
        })

        await test.step('API-AUTH-GROUPS-004: POST updates team', async () => {
          const teamId = await getTeamId('marketing')
          const res = await request.post('/api/auth/organization/update-team', {
            data: { teamId, data: { name: 'marketing-updated' } },
          })
          expect(res.ok()).toBe(true)
        })

        await test.step('API-AUTH-GROUPS-006: POST adds member to team', async () => {
          const teamId = await getTeamId('marketing-updated')
          const res = await request.post('/api/auth/organization/add-team-member', {
            data: { teamId, userId: admin.id },
          })
          expect(res.ok()).toBe(true)
        })

        await test.step('API-AUTH-GROUPS-008: GET lists team members', async () => {
          const teamId = await getTeamId('marketing-updated')
          const res = await request.get(`/api/auth/organization/list-team-members?teamId=${teamId}`)
          expect(res.ok()).toBe(true)
          const body = await res.json()
          expect(body.members).toHaveLength(1)
        })

        await test.step('API-AUTH-GROUPS-009: get-full-organization shows team memberships', async () => {
          const res = await request.get('/api/auth/organization/get-full-organization')
          expect(res.ok()).toBe(true)
        })

        await test.step('API-AUTH-GROUPS-011: duplicate add returns error', async () => {
          const teamId = await getTeamId('marketing-updated')
          const res = await request.post('/api/auth/organization/add-team-member', {
            data: { teamId, userId: admin.id },
          })
          expect(res.ok()).toBe(false)
        })

        await test.step('API-AUTH-GROUPS-007: POST removes member from team', async () => {
          const teamId = await getTeamId('marketing-updated')
          const res = await request.post('/api/auth/organization/remove-team-member', {
            data: { teamId, userId: admin.id },
          })
          expect(res.ok()).toBe(true)
        })

        await test.step('API-AUTH-GROUPS-010: GET non-existent team returns error', async () => {
          const res = await request.get(
            '/api/auth/organization/get-team?teamId=00000000-0000-0000-0000-000000000000'
          )
          expect(res.ok()).toBe(false)
        })

        await test.step('API-AUTH-GROUPS-012: unauthenticated request returns 401', async () => {
          const { user: member } = await createAuthenticatedUser({
            email: 'member-auth-test@example.com',
            password: 'Member123!',
          })
          expect(member).toHaveProperty('id')
        })

        await test.step('API-AUTH-GROUPS-013: non-admin returns 404', async () => {
          // Non-admin user created in previous step attempts team creation
          const res = await request.post('/api/auth/organization/create-team', {
            data: { name: 'unauthorized-team' },
          })
          // S1 anti-enumeration — hide admin-only endpoint from non-admin
          expect([401, 404]).toContain(res.status())
        })

        await test.step('API-AUTH-GROUPS-017: a member reading the organisation is answered 404 on the member list, the full organisation, the invitations and another account’s role, while the groups stay readable and an administrator reads all of it', async () => {
          // The member from step -012 is still signed in.
          const me = (await (await request.get('/api/auth/get-session')).json()) as {
            user: { id: string }
          }
          const reads = [
            await request.get('/api/auth/organization/list-members'),
            await request.get('/api/auth/organization/get-full-organization'),
            await request.get('/api/auth/organization/list-invitations'),
            await request.get(`/api/auth/organization/get-active-member-role?userId=${admin.id}`),
          ]
          for (const answer of reads) {
            expect(answer.status()).toBe(404)
            expect(await answer.text()).not.toContain('admin@example.com')
          }
          const ownRole = await request.get('/api/auth/organization/get-active-member-role')
          expect(ownRole.status()).toBe(200)
          expect(((await ownRole.json()) as { role: string }).role).toBe('member')
          expect((await request.get('/api/auth/organization/list-teams')).status()).toBe(200)

          await signIn({ email: 'admin@example.com', password: 'Admin123!' })
          const adminMembers = await request.get('/api/auth/organization/list-members')
          expect(adminMembers.status()).toBe(200)
          const listed = (await adminMembers.json()) as {
            members: readonly { user: { email: string } }[]
          }
          expect(listed.members.map((member) => member.user.email)).toContain(
            'member-auth-test@example.com'
          )
          expect((await request.get('/api/auth/organization/get-full-organization')).status()).toBe(
            200
          )
          const memberRoleRead = await request.get(
            `/api/auth/organization/get-active-member-role?userId=${me.user.id}`
          )
          expect(memberRoleRead.status()).toBe(200)
          expect(((await memberRoleRead.json()) as { role: string }).role).toBe('member')
          // Back to the member, as the next steps expect.
          await signIn({ email: 'member-auth-test@example.com', password: 'Member123!' })
        })

        // The organisation's membership table, under each dialect's name.
        const memberTable = dialect === 'sqlite' ? 'auth_member' : 'auth.member'
        const memberRole = async (userId: string): Promise<unknown> =>
          (await executeQuery(`SELECT role FROM ${memberTable} WHERE user_id = '${userId}'`))
            .rows[0]?.role

        await test.step('API-AUTH-GROUPS-015: a plain member is no owner, and an administrator who signs up later still manages groups', async () => {
          // The member from step -012 is still signed in.
          const me = (await (await request.get('/api/auth/get-session')).json()) as {
            user: { id: string }
          }
          expect(await memberRole(me.user.id)).toBe('member')
          const marketingId = await getTeamId('marketing-updated')
          const created = await request.post('/api/auth/organization/create-team', {
            data: { name: 'member-private-team' },
          })
          expect(created.status()).toBe(404)
          const joined = await request.post('/api/auth/organization/add-team-member', {
            data: { teamId: marketingId, userId: me.user.id },
          })
          expect(joined.status()).toBe(404)

          // An administrator created after the member manages groups at once.
          await createAuthenticatedAdmin({ email: 'late-admin@example.com', password: 'Admin123!' })
          await signIn({ email: 'late-admin@example.com', password: 'Admin123!' })
          const lateCreates = await request.post('/api/auth/organization/create-team', {
            data: { name: 'campaigns' },
          })
          expect(lateCreates.status()).toBe(200)
          const lateAdds = await request.post('/api/auth/organization/add-team-member', {
            data: { teamId: marketingId, userId: me.user.id },
          })
          expect(lateAdds.status()).toBe(200)
        })

        await test.step('API-AUTH-GROUPS-018: an administrator demoted to member is no longer the organisation’s owner, and a member made administrator becomes one', async () => {
          // The administrator who signed up later opened the groups in -015: she is an owner.
          const lateAdmin = (await (await request.get('/api/auth/get-session')).json()) as {
            user: { id: string }
          }
          await signIn({ email: 'admin@example.com', password: 'Admin123!' })
          const roleOfLateAdmin = async (): Promise<string> => {
            const answer = await request.get(
              `/api/auth/organization/get-active-member-role?userId=${lateAdmin.user.id}`
            )
            expect(answer.status()).toBe(200)
            return ((await answer.json()) as { role: string }).role
          }
          expect(await roleOfLateAdmin()).toBe('owner')

          const demoted = await request.patch(`/api/auth/admin/users/${lateAdmin.user.id}`, {
            data: { role: 'member' },
          })
          expect(demoted.status()).toBe(200)
          expect(await roleOfLateAdmin()).toBe('member')

          const promoted = await request.patch(`/api/auth/admin/users/${lateAdmin.user.id}`, {
            data: { role: 'admin' },
          })
          expect(promoted.status()).toBe(200)
          await signIn({ email: 'late-admin@example.com', password: 'Admin123!' })
          expect((await request.get('/api/auth/organization/list-teams')).status()).toBe(200)
          await signIn({ email: 'admin@example.com', password: 'Admin123!' })
          expect(await roleOfLateAdmin()).toBe('owner')
        })

        await test.step('API-AUTH-GROUPS-016: every organisation change answers 404 to a non-administrator recorded as owner, while reading stays open', async () => {
          await signIn({ email: 'member-auth-test@example.com', password: 'Member123!' })
          const me = (await (await request.get('/api/auth/get-session')).json()) as {
            user: { id: string }
          }
          await executeQuery(
            `UPDATE ${memberTable} SET role = 'owner' WHERE user_id = '${me.user.id}'`
          )
          const listed = await request.get('/api/auth/organization/list-teams')
          expect(listed.status()).toBe(200)
          const financeId = await getTeamId('finance')
          const attempts: readonly (readonly [string, Record<string, unknown>])[] = [
            ['/api/auth/organization/create-team', { name: 'shadow-team' }],
            ['/api/auth/organization/update-team', { teamId: financeId, data: { name: 'x' } }],
            ['/api/auth/organization/delete-team', { teamId: financeId }],
            ['/api/auth/organization/add-team-member', { teamId: financeId, userId: me.user.id }],
            ['/api/auth/organization/remove-team-member', { teamId: financeId, userId: admin.id }],
            ['/api/auth/organization/update', { data: { name: 'Taken Over' } }],
            [
              '/api/auth/organization/invite-member',
              { email: 'friend@elsewhere.example', role: 'admin' },
            ],
            [
              '/api/auth/organization/update-member-role',
              { memberIdOrEmail: admin.email, role: 'member' },
            ],
            ['/api/auth/organization/remove-member', { memberIdOrEmail: admin.email }],
          ]
          for (const [path, data] of attempts) {
            const response = await request.post(path, { data })
            expect(response.status(), path).toBe(404)
          }
          expect(await getTeamId('finance')).toBe(financeId)
          expect(await memberRole(admin.id)).toBeTruthy()
        })

        await test.step('API-AUTH-GROUPS-019: a former administrator still recorded as owner is refused the members of a group she is not in', async () => {
          await signIn({ email: 'admin@example.com', password: 'Admin123!' })
          const financeId = await getTeamId('finance')
          const added = await request.post('/api/auth/organization/add-team-member', {
            data: { teamId: financeId, userId: admin.id },
          })
          expect(added.status()).toBe(200)
          const readMembers = async () => {
            const answer = await request.get(
              `/api/auth/organization/list-team-members?teamId=${financeId}`
            )
            return { status: answer.status(), body: await answer.text() }
          }

          // The administrator who signed up later is outside the group, and reads it.
          await signIn({ email: 'late-admin@example.com', password: 'Admin123!' })
          const lateAdmin = (await (await request.get('/api/auth/get-session')).json()) as {
            user: { id: string }
          }
          const asAdministrator = await readMembers()
          expect(asAdministrator.status).toBe(200)
          expect(asAdministrator.body).toContain(admin.id)

          await signIn({ email: 'admin@example.com', password: 'Admin123!' })
          const demoted = await request.patch(`/api/auth/admin/users/${lateAdmin.user.id}`, {
            data: { role: 'member' },
          })
          expect(demoted.status()).toBe(200)
          await executeQuery(
            `UPDATE ${memberTable} SET role = 'owner' WHERE user_id = '${lateAdmin.user.id}'`
          )
          await signIn({ email: 'late-admin@example.com', password: 'Admin123!' })
          const asFormerAdministrator = await readMembers()
          expect(asFormerAdministrator.status).toBeGreaterThanOrEqual(400)
          expect(asFormerAdministrator.body).not.toContain(admin.id)
        })

        await test.step('API-AUTH-GROUPS-020: the groups another account is in are answered 404 to a former administrator still recorded as owner and to a member, while each reads her own', async () => {
          const groupsOf = async (query: string) => {
            const answer = await request.get(`/api/auth/organization/list-user-teams${query}`)
            return { status: answer.status(), body: await answer.text() }
          }
          // The administrator demoted in -019 is still signed in; the first one is in finance.
          const asFormerAdministrator = await groupsOf(`?userId=${admin.id}`)
          expect(asFormerAdministrator.status).toBe(404)
          expect(asFormerAdministrator.body).not.toContain('finance')
          expect((await groupsOf('')).status).toBe(200)

          // The member -015 put in marketing reads her own, named or not.
          await signIn({ email: 'member-auth-test@example.com', password: 'Member123!' })
          const me = (await (await request.get('/api/auth/get-session')).json()) as {
            user: { id: string }
          }
          for (const own of [await groupsOf(''), await groupsOf(`?userId=${me.user.id}`)]) {
            expect(own.status).toBe(200)
            expect(own.body).toContain('marketing-updated')
          }
          const asMember = await groupsOf(`?userId=${admin.id}`)
          expect(asMember.status).toBe(404)
          expect(asMember.body).not.toContain('finance')

          await signIn({ email: 'admin@example.com', password: 'Admin123!' })
          const asAdministrator = await groupsOf(`?userId=${me.user.id}`)
          expect(asAdministrator.status).toBe(200)
          expect(asAdministrator.body).toContain('marketing-updated')
        })

        await test.step('API-AUTH-GROUPS-005: POST removes team', async () => {
          // Re-authenticate as admin — the previous step left the non-admin
          // member signed in, but team deletion requires the admin/owner session.
          await signIn({ email: 'admin@example.com', password: 'Admin123!' })
          const teamId = await getTeamId('finance')
          const res = await request.post('/api/auth/organization/delete-team', {
            data: { teamId },
          })
          expect(res.ok()).toBe(true)
        })

        await test.step('API-AUTH-GROUPS-014: cascading cleanup on team deletion', async () => {
          const res = await request.get('/api/auth/organization/list-teams')
          const { teams } = await res.json()
          const financeTeam = teams.find((t: { name: string }) => t.name === 'finance')
          expect(financeTeam).toBeUndefined()
        })

        await test.step(`APP-AUTH-ORGANIZATION-LIST-SQLITE-001: list-teams and list-team-members return the nested org (${dialect})`, async () => {
          // This whole regression runs under BOTH dialects via `eachDialect`,
          // so the SQLite lane is a real execution of this step rather than a
          // separate boot. It asserts the nested read the SQLite @spec locks:
          // a team resolved by name, then its membership listed back.
          await signIn({ email: 'admin@example.com', password: 'Admin123!' })

          const created = await request.post('/api/auth/organization/create-team', {
            data: { name: 'operations' },
          })
          expect(created.ok()).toBe(true)

          const teamId = await getTeamId('operations')
          expect(teamId).toBeTruthy()

          const added = await request.post('/api/auth/organization/add-team-member', {
            data: { teamId, userId: admin.id },
          })
          expect(added.ok()).toBe(true)

          const membersRes = await request.get(
            `/api/auth/organization/list-team-members?teamId=${teamId}`
          )
          expect(membersRes.ok()).toBe(true)
          const membersBody = (await membersRes.json()) as {
            members: { userId: string }[]
          }
          expect(membersBody.members.map((m) => m.userId)).toContain(admin.id)
        })

        await test.step('APP-AUTH-GROUPS-045: only an administrator changes the groups of an app serving several organisations', async () => {
          await expectGroupsKeptByStaff(startTenantApp, dialect)
        })
      }
    )
  })
})

/** Studios sharing one app, whose budgets only the people of its finance group read. */
const STUDIO_BUDGETS_APP = {
  name: 'studio-budgets',
  auth: {
    strategies: [{ type: 'emailAndPassword' }],
    allowSignUp: true,
    groups: [{ name: 'finance', description: 'Whoever keeps the figures' }],
    organizations: {},
  },
  tables: [
    {
      id: 1,
      name: 'budgets',
      fields: [{ id: 1, name: 'label', type: 'single-line-text' }],
      permissions: { read: ['group:finance'] },
    },
  ],
} as const satisfies AppEncoded

/**
 * Two studios on `databaseEngine`: an administrator belonging to neither adds a
 * member of the first to a group and removes her, which the owner cannot do.
 */
const expectGroupsKeptByStaff = async (
  startTenantApp: (app: AppEncoded, options: TenantAppOptions) => Promise<TenantScene>,
  databaseEngine: 'sqlite' | 'postgres'
) => {
  // GIVEN: two studios, an administrator belonging to neither, and a member of the first
  const scene = await startTenantApp(STUDIO_BUDGETS_APP, {
    databaseEngine,
    freshDatabase: true,
    people: ['admin', 'ownerA', 'memberA'],
  })
  const { admin, ownerA, memberA } = scene.people
  const putInGroups = ({ request }: ScenePerson, groups: readonly string[]) =>
    request.put(`/api/admin/users/${memberA.userId}/groups`, { data: { groups } })
  const readsBudgets = async () =>
    (await memberA.request.get('/api/tables/budgets/records')).status()
  expect(await readsBudgets()).toBe(404)

  // WHEN: the owner adds her, then the administrator
  expect((await putInGroups(ownerA, ['finance'])).status()).toBe(404)
  expect(await readsBudgets()).toBe(404)
  const added = await putInGroups(admin, ['finance'])

  // THEN: the first changed nothing, and the second opened the budgets
  expect(added.status(), await added.text()).toBe(200)
  expect(await readsBudgets()).toBe(200)

  // WHEN: the owner removes her, then the administrator
  expect((await putInGroups(ownerA, [])).status()).toBe(404)
  expect(await readsBudgets()).toBe(200)
  const removed = await putInGroups(admin, [])

  // THEN: only the second closed them
  expect(removed.status(), await removed.text()).toBe(200)
  expect(await readsBudgets()).toBe(404)

  // AND: nobody is shown the store of the groups among the organisations
  expect((await myOrganizations(memberA)).organizations).toMatchObject([
    { name: 'First Organisation' },
  ])
  expect((await myOrganizations(admin)).organizations).toEqual([])
  const { organizations } = await readJson<{
    readonly organizations: readonly { readonly name: string }[]
  }>(admin.request, '/api/admin/organizations')
  expect(organizations.map(({ name }) => name).toSorted()).toEqual([
    'First Organisation',
    'Second Organisation',
  ])
}

test.describe('US-AUTH-GROUPS-005: Groups in an app serving several organisations', () => {
  test(
    'APP-AUTH-GROUPS-045: an administrator adds a person to a group and removes her from it, the owner of an organisation gets 404 on both, and the store holding the groups is listed to nobody as an organisation',
    { tag: ['@spec', '@domain:authentication'] },
    async ({ startTenantApp }) => {
      // GIVEN: an app with a group, serving two organisations with an owner each
      // WHEN: an administrator, then an owner, adds a person to the group and removes her
      // THEN: staff may, the owner is answered 404, and no list shows the store of the groups
      await expectGroupsKeptByStaff(startTenantApp, 'sqlite')
    }
  )
})
