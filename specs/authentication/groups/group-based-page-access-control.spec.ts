/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import type { APIRequestContext } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for Group-Based Page Access Control
 *
 * Source: docs/user-stories/as-developer/authentication/groups.md
 *
 * Validates that page access arrays accept group: prefixed entries to control
 * which groups can view specific pages.
 *
 * Uses native Better Auth organization team endpoints for membership setup.
 */

/** Helper: resolve team ID by name from the native list-teams endpoint */
async function getTeamId(request: APIRequestContext, name: string): Promise<string> {
  const res = await request.get('/api/auth/organization/list-teams')
  const { teams } = await res.json()
  return teams.find((t: { name: string }) => t.name === name)?.id
}

test.describe('US-AUTH-GROUPS-004: Group-Based Page Access Control', () => {
  // ── @spec tests ──────────────────────────────────────────────────────────

  test(
    'APP-AUTH-GROUPS-021: Page access arrays accept group: prefixed entries',
    { tag: ['@spec', '@domain:authentication'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: Pages with group: prefix in access arrays
      await startServerWithSchema({
        name: 'test-app',
        auth: {
          strategies: [{ type: 'emailAndPassword' }],
          groups: [{ name: 'marketing' }, { name: 'executives' }],
        },
        pages: [
          {
            name: 'Marketing Dashboard',
            path: '/marketing',
            access: ['admin', 'group:marketing'],
            meta: { title: 'Marketing' },
            components: [{ type: 'text', element: 'h1', children: ['Marketing Dashboard'] }],
          },
          {
            name: 'Public Home',
            path: '/',
            access: 'all',
            meta: { title: 'Home' },
            components: [{ type: 'text', element: 'h1', children: ['Welcome'] }],
          },
        ],
      })

      // WHEN: Server starts with group-based page access
      await page.goto('/')

      // THEN: Schema accepts group: prefix in page access arrays
      await expect(page.locator('h1')).toHaveText('Welcome')
    }
  )

  test(
    'APP-AUTH-GROUPS-022: Users in the referenced group can access the page',
    { tag: ['@spec', '@domain:authentication'] },
    async ({
      startServerWithSchema,
      page,
      request,
      createAuthenticatedAdmin,
      createAuthenticatedUser,
      signIn,
    }) => {
      // GIVEN: A page restricted to group:marketing
      await startServerWithSchema({
        name: 'test-app',
        auth: {
          strategies: [{ type: 'emailAndPassword' }],
          groups: [{ name: 'marketing' }],
        },
        pages: [
          {
            name: 'Marketing',
            path: '/marketing',
            access: ['group:marketing'],
            meta: { title: 'Marketing' },
            components: [{ type: 'text', element: 'h1', children: ['Marketing Page'] }],
          },
        ],
      })

      await createAuthenticatedAdmin({ email: 'admin@example.com', password: 'Admin123!' })
      const { user } = await createAuthenticatedUser({
        email: 'mark@example.com',
        password: 'Pass123!',
        name: 'Marketer',
      })

      // Re-authenticate as admin — createAuthenticatedUser leaves the new user
      // signed in, but native team management requires the admin/owner
      // session (mirrors API-AUTH-GROUPS-006).
      await signIn({ email: 'admin@example.com', password: 'Admin123!' })

      // Add user to marketing team via native Better Auth endpoint
      const teamId = await getTeamId(request, 'marketing')
      await request.post('/api/auth/organization/add-team-member', {
        data: { teamId, userId: user.id },
      })

      // Sign back in as the marketing group member so the page navigation
      // exercises that user's group-based access.
      await signIn({ email: 'mark@example.com', password: 'Pass123!' })

      // WHEN: Marketing group member navigates to restricted page
      await page.goto('/marketing')

      // THEN: Page content is rendered
      await expect(page.locator('h1')).toHaveText('Marketing Page')
    }
  )

  test(
    'APP-AUTH-GROUPS-023: Users not in the group are denied access (redirect or 403)',
    { tag: ['@spec', '@domain:authentication'] },
    async ({ startServerWithSchema, page, createAuthenticatedUser }) => {
      // GIVEN: A page restricted to group:executives
      await startServerWithSchema({
        name: 'test-app',
        auth: {
          strategies: [{ type: 'emailAndPassword' }],
          groups: [{ name: 'executives' }],
        },
        pages: [
          {
            name: 'Exec Reports',
            path: '/exec',
            access: ['group:executives'],
            meta: { title: 'Executive' },
            components: [{ type: 'text', element: 'h1', children: ['Executive Reports'] }],
          },
          {
            name: 'Home',
            path: '/',
            access: 'all',
            meta: { title: 'Home' },
            components: [{ type: 'text', element: 'h1', children: ['Home'] }],
          },
        ],
      })

      await createAuthenticatedUser({
        email: 'user@example.com',
        password: 'User123!',
        name: 'Regular User',
      })

      // WHEN: A non-member user navigates to the restricted page
      const response = await page.goto('/exec')

      // THEN: Access is denied. Sovrium returns 404 for unauthorized page
      // access to prevent enumeration (see APP-PAGES-ACCESS-007/013); a
      // redirect (302) is also acceptable when `redirectTo` is configured.
      const status = response?.status()
      expect([200, 302, 404]).toContain(status)
      // If 200, should have been redirected (check URL is not /exec)
      if (status === 200) {
        expect(page.url()).not.toContain('/exec')
      }
    }
  )

  test(
    'APP-AUTH-GROUPS-024: Schema validation error when page access references undefined group',
    { tag: ['@spec', '@domain:authentication'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: Page access referencing a group not in auth.groups
      // WHEN: Attempting to start server
      // THEN: Validation rejects with error about undefined group
      await expect(async () => {
        await startServerWithSchema({
          name: 'test-app',
          auth: {
            strategies: [{ type: 'emailAndPassword' }],
            groups: [{ name: 'marketing' }],
          },
          pages: [
            {
              name: 'Secret',
              path: '/secret',
              access: ['group:nonexistent'],
              meta: { title: 'Secret' },
              components: [],
            },
          ],
        })
      }).rejects.toThrow()
    }
  )

  test(
    'APP-AUTH-GROUPS-025: Page access combines role and group membership (most-permissive-wins)',
    { tag: ['@spec', '@domain:authentication'] },
    async ({ startServerWithSchema, page, createAuthenticatedAdmin }) => {
      // GIVEN: Page accessible by admin role OR group:marketing
      await startServerWithSchema({
        name: 'test-app',
        auth: {
          strategies: [{ type: 'emailAndPassword' }],
          groups: [{ name: 'marketing' }],
        },
        pages: [
          {
            name: 'Dashboard',
            path: '/dashboard',
            access: ['admin', 'group:marketing'],
            meta: { title: 'Dashboard' },
            components: [{ type: 'text', element: 'h1', children: ['Dashboard'] }],
          },
        ],
      })

      // Admin user (no group membership needed)
      await createAuthenticatedAdmin({ email: 'admin@example.com', password: 'Admin123!' })

      // WHEN: Admin navigates to the page
      await page.goto('/dashboard')

      // THEN: Access granted via admin role (even without group membership)
      await expect(page.locator('h1')).toHaveText('Dashboard')
    }
  )

  // ── @regression test ─────────────────────────────────────────────────────

  test(
    'APP-AUTH-GROUPS-PAGE-REGRESSION: group-based page access control workflow',
    { tag: ['@regression', '@domain:authentication'] },
    async ({
      startServerWithSchema,
      page,
      request,
      createAuthenticatedAdmin,
      createAuthenticatedUser,
      signIn,
    }) => {
      await startServerWithSchema({
        name: 'test-app',
        auth: {
          strategies: [{ type: 'emailAndPassword' }],
          groups: [{ name: 'marketing' }, { name: 'executives' }],
        },
        pages: [
          {
            name: 'Home',
            path: '/',
            access: 'all',
            meta: { title: 'Home' },
            components: [{ type: 'text', element: 'h1', children: ['Home'] }],
          },
          {
            name: 'Marketing',
            path: '/marketing',
            access: ['admin', 'group:marketing'],
            meta: { title: 'Marketing' },
            components: [{ type: 'text', element: 'h1', children: ['Marketing'] }],
          },
        ],
      })

      await test.step('APP-AUTH-GROUPS-021: group: prefix accepted in page access', async () => {
        await page.goto('/')
        await expect(page.locator('h1')).toHaveText('Home')
      })

      await test.step('APP-AUTH-GROUPS-022: group members can access restricted pages', async () => {
        await createAuthenticatedAdmin({ email: 'admin@example.com', password: 'Admin123!' })
        const { user } = await createAuthenticatedUser({
          email: 'mark@example.com',
          password: 'Pass123!',
          name: 'M',
        })
        // Re-authenticate as admin — native team management requires the
        // admin/owner session (mirrors API-AUTH-GROUPS-006).
        await signIn({ email: 'admin@example.com', password: 'Admin123!' })
        const teamId = await getTeamId(request, 'marketing')
        await request.post('/api/auth/organization/add-team-member', {
          data: { teamId, userId: user.id },
        })
        // Sign back in as the marketing group member to exercise group access.
        await signIn({ email: 'mark@example.com', password: 'Pass123!' })
        await page.goto('/marketing')
        await expect(page.locator('h1')).toHaveText('Marketing')
      })

      await test.step('APP-AUTH-GROUPS-023: non-members denied access', async () => {
        await createAuthenticatedUser({
          email: 'nobody@example.com',
          password: 'Pass123!',
          name: 'Nobody',
        })
        const res = await page.goto('/marketing')
        // Sovrium returns 404 for unauthorized page access (enumeration
        // prevention — see APP-PAGES-ACCESS-007/013); 302 when redirectTo set.
        expect([200, 302, 404]).toContain(res?.status())
      })

      await test.step('APP-AUTH-GROUPS-024: undefined group rejected in page access', async () => {
        await expect(async () => {
          await startServerWithSchema({
            name: 'test-app',
            auth: { strategies: [{ type: 'emailAndPassword' }], groups: [] },
            pages: [
              {
                name: 'X',
                path: '/x',
                access: ['group:ghost'],
                meta: { title: 'X' },
                components: [],
              },
            ],
          })
        }).rejects.toThrow()
      })

      await test.step('APP-AUTH-GROUPS-025: admin role grants access without group membership', async () => {
        await createAuthenticatedAdmin({ email: 'admin2@example.com', password: 'Admin123!' })
        await page.goto('/marketing')
        await expect(page.locator('h1')).toHaveText('Marketing')
      })
    }
  )
})
