/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, expect } from '@/specs/fixtures'
import { captureCliCommand } from '@/specs/fixtures/cli'
import type { APIRequestContext } from '@playwright/test'

/**
 * E2E Tests for Group Membership Limits and Validation
 *
 * Source: docs/user-stories/as-developer/authentication/groups.md
 *
 * Validates optional maxMembers limit per group, idempotent membership checks,
 * and schema validation for invalid limits.
 *
 * NOTE: maxMembers is a Sovrium-specific extension — Better Auth's native
 * organization plugin has no member limit per team. This requires custom
 * middleware on top of the native add-team-member endpoint.
 * Membership operations use native Better Auth organization team endpoints.
 */

/** Helper: resolve team ID by name from the native list-teams endpoint */
async function getTeamId(request: APIRequestContext, name: string): Promise<string> {
  const res = await request.get('/api/auth/organization/list-teams')
  const { teams } = await res.json()
  return teams.find((t: { name: string }) => t.name === name)?.id
}

/**
 * The workshop app as YAML, its one automation adding the webhook's account to
 * the group named `group`. Written as a file because the refusal under test is
 * `sovrium validate`'s, which reads a file — the verdict an operator gets before
 * anything starts.
 */
const membershipAutomationYaml = (group: string): string =>
  [
    'name: workshop-groups-app',
    'auth:',
    '  strategies:',
    '    - type: emailAndPassword',
    '  groups:',
    '    - name: facilitation',
    'automations:',
    '  - name: join-group',
    '    trigger:',
    '      type: webhook',
    '      method: POST',
    '    actions:',
    '      - name: join',
    '        type: auth',
    '        operator: addToGroup',
    '        props:',
    "          userId: '{{trigger.data.userId}}'",
    `          group: ${group}`,
    '',
  ].join('\n')

/** Validate one membership automation, naming `group`, and hand back the verdict. */
async function validateMembershipAutomation(
  group: string
): Promise<{ exitCode: number; output: string }> {
  const dir = await mkdtemp(join(tmpdir(), 'sovrium-groups-validate-'))
  const configPath = join(dir, 'app.yaml')
  try {
    await writeFile(configPath, membershipAutomationYaml(group))
    const result = await captureCliCommand('validate', [configPath])
    return { exitCode: result.exitCode ?? -1, output: `${result.stdout}\n${result.stderr}` }
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}

test.describe('US-AUTH-GROUPS-006: Group Membership Limits and Validation', () => {
  // ── @spec tests ──────────────────────────────────────────────────────────

  test(
    'APP-AUTH-GROUPS-026: Optional maxMembers limits the number of users in a group',
    { tag: ['@spec', '@domain:authentication'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: Auth config with a group that has a maxMembers limit
      await startServerWithSchema({
        name: 'test-app',
        auth: {
          strategies: [{ type: 'emailAndPassword' }],
          groups: [{ name: 'small-team', description: 'Limited team', maxMembers: 3 }],
        },
      })

      // WHEN: Server starts with maxMembers configured
      await page.goto('/')

      // THEN: Schema accepts the maxMembers field on group definitions
      await expect(page).toHaveTitle('test-app - Powered by Sovrium')
    }
  )

  test(
    'APP-AUTH-GROUPS-027: Returns 422 when adding a member would exceed maxMembers',
    { tag: ['@spec', '@domain:authentication'] },
    async ({
      startServerWithSchema,
      request,
      signIn,
      createAuthenticatedAdmin,
      createAuthenticatedUser,
    }) => {
      // GIVEN: A group with maxMembers=2 and 2 existing members
      // NOTE: maxMembers enforcement is Sovrium-custom middleware on top of
      // the native Better Auth add-team-member endpoint
      await startServerWithSchema({
        name: 'test-app',
        auth: {
          strategies: [{ type: 'emailAndPassword' }],
          groups: [{ name: 'small-team', maxMembers: 2 }],
        },
      })

      const { user: _admin } = await createAuthenticatedAdmin({
        email: 'admin@example.com',
        password: 'Admin123!',
      })
      const { user: user1 } = await createAuthenticatedUser({
        email: 'user1@example.com',
        password: 'Pass123!',
        name: 'User 1',
      })
      const { user: user2 } = await createAuthenticatedUser({
        email: 'user2@example.com',
        password: 'Pass123!',
        name: 'User 2',
      })
      const { user: user3 } = await createAuthenticatedUser({
        email: 'user3@example.com',
        password: 'Pass123!',
        name: 'User 3',
      })

      // Each createAuthenticated* call signs in as that user, so the shared
      // `request` session is currently user3 (a plain member). Adding team
      // members is an administrator's act — re-authenticate as the admin.
      await signIn({ email: 'admin@example.com', password: 'Admin123!' })

      // Fill the team to capacity via native endpoints
      const teamId = await getTeamId(request, 'small-team')
      await request.post('/api/auth/organization/add-team-member', {
        data: { teamId, userId: user1.id },
      })
      await request.post('/api/auth/organization/add-team-member', {
        data: { teamId, userId: user2.id },
      })

      // WHEN: Attempting to add a third member
      const res = await request.post('/api/auth/organization/add-team-member', {
        data: { teamId, userId: user3.id },
      })

      // THEN: Returns 422 because max members would be exceeded
      expect(res.status()).toBe(422)
    }
  )

  test(
    'APP-AUTH-GROUPS-028: Groups without maxMembers allow unlimited members',
    { tag: ['@spec', '@domain:authentication'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: Auth config with a group that has no maxMembers limit
      await startServerWithSchema({
        name: 'test-app',
        auth: {
          strategies: [{ type: 'emailAndPassword' }],
          groups: [{ name: 'all-hands', description: 'Company-wide group' }],
        },
      })

      // WHEN: Server starts (no maxMembers = unlimited)
      await page.goto('/')

      // THEN: Group is created without any member limit
      await expect(page).toHaveTitle('test-app - Powered by Sovrium')
    }
  )

  test(
    'APP-AUTH-GROUPS-029: A user cannot be added to the same group twice (idempotency check)',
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

      const teamId = await getTeamId(request, 'marketing')
      await request.post('/api/auth/organization/add-team-member', {
        data: { teamId, userId: user.id },
      })

      // WHEN: Trying to add the same user again
      const res = await request.post('/api/auth/organization/add-team-member', {
        data: { teamId, userId: user.id },
      })

      // THEN: Returns error (duplicate membership, not a 500 error)
      expect(res.ok()).toBe(false)
    }
  )

  test(
    'APP-AUTH-GROUPS-030: Schema validation error for maxMembers < 1',
    { tag: ['@spec', '@domain:authentication'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: Auth config with maxMembers set to 0
      // WHEN: Attempting to start the server
      // THEN: Schema validation rejects maxMembers < 1
      await expect(async () => {
        await startServerWithSchema({
          name: 'test-app',
          auth: {
            strategies: [{ type: 'emailAndPassword' }],
            groups: [{ name: 'invalid-team', maxMembers: 0 }],
          },
        })
      }).rejects.toThrow()
    }
  )

  test(
    'APP-AUTH-GROUPS-042: sovrium validate refuses an auth action naming a group that auth.groups does not declare',
    { tag: ['@spec', '@domain:authentication'] },
    async () => {
      // GIVEN: an automation adding accounts to `facilitaton` — a typo of the one
      // group the app declares, the mistake this check exists for: at run time it
      // would fail every step, on the first real member, long after deploy

      // WHEN: the operator validates the config
      const typo = await validateMembershipAutomation('facilitaton')

      // THEN: it is refused, and the refusal names the group it could not find
      // and the group list it looked in
      expect(typo.exitCode).toBe(1)
      expect(typo.output).toContain('facilitaton')
      expect(typo.output).toContain('auth.groups')

      // AND (positive control): the same file naming the declared group validates,
      // so the refusal above is about the name and nothing else in the file
      const declared = await validateMembershipAutomation('facilitation')
      expect(declared.exitCode).toBe(0)
    }
  )

  test(
    'APP-AUTH-GROUPS-043: adding a member to a full group says the group is full only to an administrator; a caller with no session is answered 401 and a member 404, as for any other group change',
    { tag: ['@spec', '@domain:authentication'] },
    async ({
      startServerWithSchema,
      request,
      signIn,
      signOut,
      createAuthenticatedAdmin,
      createAuthenticatedUser,
    }) => {
      // GIVEN: a mentoring circle that holds one person, already filled with Yanis
      await startServerWithSchema({
        name: 'mentoring-circles',
        auth: {
          strategies: [{ type: 'emailAndPassword' }],
          groups: [{ name: 'circle-one', maxMembers: 1 }],
        },
      })
      await createAuthenticatedAdmin({
        email: 'agathe.leroy@mentoring.example',
        password: 'Agathe-Mentor-2026!',
        name: 'Agathe Leroy',
      })
      const { user: yanis } = await createAuthenticatedUser({
        email: 'yanis.morel@mentoring.example',
        password: 'Yanis-Mentor-2026!',
        name: 'Yanis Morel',
      })
      const { user: ines } = await createAuthenticatedUser({
        email: 'ines.garnier@mentoring.example',
        password: 'Ines-Mentor-2026!',
        name: 'Ines Garnier',
      })
      await signIn({ email: 'agathe.leroy@mentoring.example', password: 'Agathe-Mentor-2026!' })
      const circleId = await getTeamId(request, 'circle-one')
      const filled = await request.post('/api/auth/organization/add-team-member', {
        data: { teamId: circleId, userId: yanis.id },
      })
      expect(filled.status()).toBe(200)

      // WHEN: Ines, a member, asks to add herself to the full circle
      await signIn({ email: 'ines.garnier@mentoring.example', password: 'Ines-Mentor-2026!' })
      const byMember = await request.post('/api/auth/organization/add-team-member', {
        data: { teamId: circleId, userId: ines.id },
      })

      // THEN: she is answered 404, as for any group change she may not make,
      // and learns nothing about how full the circle is
      expect(byMember.status()).toBe(404)
      expect(await byMember.text()).not.toContain('maximum')

      // WHEN: a caller with no session asks the same
      await signOut()
      const anonymous = await request.post('/api/auth/organization/add-team-member', {
        data: { teamId: circleId, userId: ines.id },
      })

      // THEN: it is answered 401, and learns nothing about the circle either
      expect(anonymous.status()).toBe(401)
      expect(await anonymous.text()).not.toContain('maximum')

      // WHEN (control): Agathe, the administrator, asks the same
      await signIn({ email: 'agathe.leroy@mentoring.example', password: 'Agathe-Mentor-2026!' })
      const byAdmin = await request.post('/api/auth/organization/add-team-member', {
        data: { teamId: circleId, userId: ines.id },
      })

      // THEN: she alone is told the circle is full
      expect(byAdmin.status()).toBe(422)
      expect(await byAdmin.text()).toContain('maximum of 1 members')
    }
  )

  // ── @regression test ─────────────────────────────────────────────────────

  test(
    'APP-AUTH-GROUPS-LIMITS-REGRESSION: group membership limits and validation workflow',
    { tag: ['@regression', '@domain:authentication'] },
    async ({
      startServerWithSchema,
      request,
      signIn,
      signOut,
      createAuthenticatedAdmin,
      createAuthenticatedUser,
      page,
    }) => {
      // The member left outside the full group by -027, for -043.
      let u3Id: string | undefined

      await test.step('APP-AUTH-GROUPS-026: maxMembers is accepted in schema', async () => {
        await startServerWithSchema({
          name: 'test-app',
          auth: {
            strategies: [{ type: 'emailAndPassword' }],
            groups: [{ name: 'small-team', maxMembers: 2 }],
          },
        })
        await page.goto('/')
        await expect(page).toHaveTitle('test-app - Powered by Sovrium')
      })

      await test.step('APP-AUTH-GROUPS-027: returns 422 when maxMembers exceeded', async () => {
        const { user: _admin } = await createAuthenticatedAdmin({
          email: 'admin@example.com',
          password: 'Admin123!',
        })
        const { user: u1 } = await createAuthenticatedUser({
          email: 'u1@example.com',
          password: 'Pass123!',
          name: 'U1',
        })
        const { user: u2 } = await createAuthenticatedUser({
          email: 'u2@example.com',
          password: 'Pass123!',
          name: 'U2',
        })
        const { user: u3 } = await createAuthenticatedUser({
          email: 'u3@example.com',
          password: 'Pass123!',
          name: 'U3',
        })

        // Re-authenticate as the admin — the createAuthenticatedUser calls
        // above left the shared `request` session as u3 (a plain member).
        await signIn({ email: 'admin@example.com', password: 'Admin123!' })

        const teamId = await getTeamId(request, 'small-team')
        await request.post('/api/auth/organization/add-team-member', {
          data: { teamId, userId: u1.id },
        })
        await request.post('/api/auth/organization/add-team-member', {
          data: { teamId, userId: u2.id },
        })
        const res = await request.post('/api/auth/organization/add-team-member', {
          data: { teamId, userId: u3.id },
        })
        expect(res.status()).toBe(422)
        u3Id = u3.id
      })

      await test.step('APP-AUTH-GROUPS-043: adding a member to a full group says the group is full only to an administrator; a caller with no session is answered 401 and a member 404, as for any other group change', async () => {
        // small-team is full (u1 and u2, from -027); u3 is a plain member.
        const teamId = await getTeamId(request, 'small-team')
        expect(u3Id).toBeTruthy()

        await signIn({ email: 'u3@example.com', password: 'Pass123!' })
        const byMember = await request.post('/api/auth/organization/add-team-member', {
          data: { teamId, userId: u3Id },
        })
        expect(byMember.status()).toBe(404)
        expect(await byMember.text()).not.toContain('maximum')

        await signOut()
        const anonymous = await request.post('/api/auth/organization/add-team-member', {
          data: { teamId, userId: u3Id },
        })
        expect(anonymous.status()).toBe(401)
        expect(await anonymous.text()).not.toContain('maximum')

        await signIn({ email: 'admin@example.com', password: 'Admin123!' })
        const byAdmin = await request.post('/api/auth/organization/add-team-member', {
          data: { teamId, userId: u3Id },
        })
        expect(byAdmin.status()).toBe(422)
        expect(await byAdmin.text()).toContain('maximum of 2 members')
      })

      await test.step('APP-AUTH-GROUPS-028: no maxMembers means unlimited', async () => {
        await startServerWithSchema({
          name: 'test-app',
          auth: {
            strategies: [{ type: 'emailAndPassword' }],
            groups: [{ name: 'open-group' }],
          },
        })
        await page.goto('/')
        await expect(page).toHaveTitle('test-app - Powered by Sovrium')
      })

      await test.step('APP-AUTH-GROUPS-029: duplicate add returns error', async () => {
        const { user } = await createAuthenticatedAdmin()
        const teamId = await getTeamId(request, 'open-group')
        await request.post('/api/auth/organization/add-team-member', {
          data: { teamId, userId: user.id },
        })
        const res = await request.post('/api/auth/organization/add-team-member', {
          data: { teamId, userId: user.id },
        })
        expect(res.ok()).toBe(false)
      })

      await test.step('APP-AUTH-GROUPS-030: maxMembers < 1 rejected by schema', async () => {
        await expect(async () => {
          await startServerWithSchema({
            name: 'test-app',
            auth: {
              strategies: [{ type: 'emailAndPassword' }],
              groups: [{ name: 'bad', maxMembers: 0 }],
            },
          })
        }).rejects.toThrow()
      })

      await test.step('APP-AUTH-GROUPS-042: sovrium validate refuses an auth action naming a group that auth.groups does not declare', async () => {
        const typo = await validateMembershipAutomation('facilitaton')
        expect(typo.exitCode).toBe(1)
        expect(typo.output).toContain('facilitaton')
        expect((await validateMembershipAutomation('facilitation')).exitCode).toBe(0)
      })
    }
  )
})
