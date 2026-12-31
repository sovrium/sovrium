/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for the `role-landing` login onSuccess mode.
 *
 * Source: docs/user-stories/as-developer/authentication/role-landing-on-success.md
 * User Story: US-AUTH-ROLE-LANDING-ON-SUCCESS
 *
 * A single login form declares `onSuccess: { type: 'role-landing' }` instead
 * of a hardcoded `navigate` path. After a successful login the engine sends
 * the user to `auth.landingPath`, where the EXISTING per-role landing resolver
 * (page-access-gating.tsx → resolveLandingPath) redirects each role to its own
 * `auth.roles[].defaultLanding`. The same form therefore lands different roles
 * on different pages — a Better Auth global admin on the bare `defaultLanding`,
 * a single-assignment scoped user on the templated `defaultLanding`.
 */

// Two roles with DIFFERENT landing targets, exercised through one login form:
//  - `engineer` (bare defaultLanding) matches a Better Auth global admin.
//  - `customer-admin` (templated defaultLanding) matches a single-assignment user.
const auth = {
  strategies: [{ type: 'emailAndPassword' as const }],
  roles: [
    { name: 'engineer', defaultLanding: '/engineer-home' },
    {
      name: 'customer-admin',
      defaultLanding: '/portal/clients/$currentUser.assignments.clients[0]',
      pickerLanding: '/portal/select/clients',
    },
  ],
  scopeTables: ['clients'],
  defaultRole: 'customer-admin',
  landingPath: '/portal',
  noAccessPath: '/403',
}

// A login page whose form lands each role on its own defaultLanding via the
// landingPath resolver — reused by every test in this file.
const loginPage = {
  name: 'login',
  path: '/login',
  access: 'all' as const,
  meta: { lang: 'en-US', title: 'Login', description: 'Sign in to your account' },
  components: [
    {
      type: 'form' as const,
      props: { id: 'login-form' },
      action: {
        type: 'auth' as const,
        method: 'login' as const,
        strategy: 'email' as const,
        onSuccess: { type: 'role-landing' as const },
      },
    },
  ],
}

test.describe('US-AUTH-ROLE-LANDING-ON-SUCCESS: role-landing login onSuccess', () => {
  test(
    'APP-AUTH-ROLE-LANDING-001: global admin login with role-landing lands on the bare defaultLanding',
    { tag: ['@spec', '@domain:authentication'] },
    async ({ page, startServerWithSchema, createAuthenticatedAdmin, signOut }) => {
      // GIVEN: a login form using onSuccess.type=role-landing, an engineer role
      // whose bare defaultLanding=/engineer-home matches a global admin, and the
      // landingPath-backed portal page that acts as the resolver mount + guard.
      await startServerWithSchema({
        name: 'role-landing-admin',
        auth,
        tables: [{ name: 'clients', fields: [{ name: 'name', type: 'single-line-text' }] }],
        pages: [
          loginPage,
          {
            name: 'engineer-home',
            path: '/engineer-home',
            access: ['engineer'],
            components: [{ type: 'text', element: 'h1', content: 'Engineer Home' }],
          },
          {
            name: 'portal-landing',
            path: '/portal',
            access: { require: 'authenticated', redirectTo: '/login' },
            components: [],
          },
        ],
      } as never)

      // Create a Better Auth admin (isUnrestricted), then drop the fixture
      // session so we drive authentication through the login FORM itself.
      await createAuthenticatedAdmin({
        email: 'engineer@example.com',
        password: 'SecurePass123!',
        name: 'Engineer',
      })
      await signOut()

      // WHEN: the admin logs in through the role-landing form
      await page.goto('/login')
      await page.locator('#login-form input[type="email"]').fill('engineer@example.com')
      await page.locator('#login-form input[type="password"]').fill('SecurePass123!')
      await page.locator('#login-form button[type="submit"]').click()

      // THEN: role-landing routes through /portal → engineer.defaultLanding=/engineer-home
      await expect(page).toHaveURL(/\/engineer-home$/)
      await expect(page.locator('h1')).toContainText('Engineer Home')
    }
  )

  test(
    'APP-AUTH-ROLE-LANDING-002: single-assignment user login with role-landing lands on the templated defaultLanding',
    { tag: ['@spec', '@domain:authentication'] },
    async ({ page, startServerWithSchema, createAuthenticatedUser, executeQuery, signOut }) => {
      // GIVEN: a scoped user with exactly one clients assignment; customer-admin's
      // templated defaultLanding substitutes that single assignment's record id.
      await startServerWithSchema({
        name: 'role-landing-scoped',
        auth,
        tables: [{ name: 'clients', fields: [{ name: 'name', type: 'single-line-text' }] }],
        pages: [
          loginPage,
          {
            name: 'client-detail',
            path: '/portal/clients/:id',
            access: 'authenticated',
            components: [{ type: 'text', element: 'h1', content: 'Client Detail' }],
          },
          {
            name: 'portal-landing',
            path: '/portal',
            access: { require: 'authenticated', redirectTo: '/login' },
            components: [],
          },
        ],
      } as never)

      const { user } = await createAuthenticatedUser({
        email: 'alice@example.com',
        password: 'SecurePass123!',
        name: 'Alice',
      })
      await executeQuery([
        "INSERT INTO clients (id, name) VALUES ('c1', 'Acme')",
        `INSERT INTO system.user_access (user_id, table_slug, record_ids, role) VALUES ('${user.id}', 'clients', ARRAY['c1'], 'customer-admin')`,
      ])
      await signOut()

      // WHEN: the scoped user logs in through the role-landing form
      await page.goto('/login')
      await page.locator('#login-form input[type="email"]').fill('alice@example.com')
      await page.locator('#login-form input[type="password"]').fill('SecurePass123!')
      await page.locator('#login-form button[type="submit"]').click()

      // THEN: role-landing routes through /portal → templated defaultLanding /portal/clients/c1
      await expect(page).toHaveURL(/\/portal\/clients\/c1$/)
      await expect(page.locator('h1')).toContainText('Client Detail')
    }
  )

  test(
    'APP-AUTH-ROLE-LANDING-REGRESSION: one role-landing form lands two roles on their own defaultLanding',
    { tag: ['@regression', '@domain:authentication'] },
    async ({
      page,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedUser,
      executeQuery,
      signOut,
    }) => {
      // GIVEN: a single login form (role-landing) and two distinct landing arms.
      await startServerWithSchema({
        name: 'role-landing-regression',
        auth,
        tables: [{ name: 'clients', fields: [{ name: 'name', type: 'single-line-text' }] }],
        pages: [
          loginPage,
          {
            name: 'engineer-home',
            path: '/engineer-home',
            access: ['engineer'],
            components: [{ type: 'text', element: 'h1', content: 'Engineer Home' }],
          },
          {
            name: 'client-detail',
            path: '/portal/clients/:id',
            access: 'authenticated',
            components: [{ type: 'text', element: 'h1', content: 'Client Detail' }],
          },
          {
            name: 'portal-landing',
            path: '/portal',
            access: { require: 'authenticated', redirectTo: '/login' },
            components: [],
          },
        ],
      } as never)

      await test.step('APP-AUTH-ROLE-LANDING-002: single-assignment user lands on templated defaultLanding', async () => {
        const { user } = await createAuthenticatedUser({
          email: 'alice@example.com',
          password: 'SecurePass123!',
          name: 'Alice',
        })
        await executeQuery([
          "INSERT INTO clients (id, name) VALUES ('c1', 'Acme')",
          `INSERT INTO system.user_access (user_id, table_slug, record_ids, role) VALUES ('${user.id}', 'clients', ARRAY['c1'], 'customer-admin')`,
        ])
        await signOut()

        await page.goto('/login')
        await page.locator('#login-form input[type="email"]').fill('alice@example.com')
        await page.locator('#login-form input[type="password"]').fill('SecurePass123!')
        await page.locator('#login-form button[type="submit"]').click()

        await expect(page).toHaveURL(/\/portal\/clients\/c1$/)
      })

      await test.step('APP-AUTH-ROLE-LANDING-001: global admin lands on bare defaultLanding via the SAME form', async () => {
        await createAuthenticatedAdmin({
          email: 'engineer@example.com',
          password: 'SecurePass123!',
          name: 'Engineer',
        })
        await signOut()

        await page.goto('/login')
        await page.locator('#login-form input[type="email"]').fill('engineer@example.com')
        await page.locator('#login-form input[type="password"]').fill('SecurePass123!')
        await page.locator('#login-form button[type="submit"]').click()

        await expect(page).toHaveURL(/\/engineer-home$/)
      })
    }
  )
})
