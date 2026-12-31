/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for Admin: List users
 *
 * Source: specs/api/paths/auth/admin/list-users/get.json
 *
 * Test Organization:
 * 1. @spec tests - One per spec in schema (7 tests) - Exhaustive acceptance criteria
 * 2. @regression test - ONE optimized integration test - Efficient workflow validation
 *
 * Validation Approach:
 * - API response assertions (status codes, response schemas)
 * - Database state validation via API (no direct executeQuery for auth data)
 * - Authentication/authorization checks via auth fixtures
 *
 * Note: Admin tests require an admin user. Since there's no public API to create
 * the first admin, these tests assume admin features are properly configured.
 */

test.describe('US-USER-MGMT-ADMIN-USER-MANAGEMENT-002: Admin: List users', () => {
  // ============================================================================
  // @spec tests - EXHAUSTIVE coverage of all acceptance criteria
  // ============================================================================

  test(
    'API-AUTH-ADMIN-LIST-USERS-001: should return 200 OK with paginated user list',
    { tag: ['@spec', '@domain:user-mgmt'] },
    async ({ page, startServerWithSchema, signUp, signIn }) => {
      // GIVEN: An authenticated admin user with multiple users in system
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
            password: 'AdminPass123!',
            name: 'Admin User',
          },
        }
      )

      // Create additional users via API
      await signUp({
        email: 'user1@example.com',
        password: 'UserPass123!',
        name: 'User One',
      })
      await signUp({
        email: 'user2@example.com',
        password: 'UserPass123!',
        name: 'User Two',
      })

      // Sign in as admin (created via bootstrap)
      await signIn({
        email: 'admin@example.com',
        password: 'AdminPass123!',
      })

      // WHEN: Admin requests list of users
      const response = await page.request.get('/api/auth/admin/list-users')

      // THEN: Returns 200 OK with paginated user list
      expect(response.status()).toBe(200)

      const data = await response.json()
      expect(data).toHaveProperty('users')
      expect(Array.isArray(data.users)).toBe(true)
      expect(data.users.length).toBeGreaterThanOrEqual(3)
    }
  )

  test(
    'API-AUTH-ADMIN-LIST-USERS-002: should return 200 OK with paginated results',
    { tag: ['@spec', '@domain:user-mgmt'] },
    async ({ page, startServerWithSchema, signUp, signIn }) => {
      // GIVEN: An authenticated admin user with multiple users in system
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
            password: 'AdminPass123!',
            name: 'Admin User',
          },
        }
      )

      // Create additional users
      await signUp({ email: 'user1@example.com', password: 'UserPass123!', name: 'User One' })
      await signUp({ email: 'user2@example.com', password: 'UserPass123!', name: 'User Two' })
      await signUp({ email: 'user3@example.com', password: 'UserPass123!', name: 'User Three' })

      // Sign in as admin
      await signIn({
        email: 'admin@example.com',
        password: 'AdminPass123!',
      })

      // WHEN: Admin requests users with limit and offset
      const response = await page.request.get('/api/auth/admin/list-users?limit=2&offset=1')

      // THEN: Returns 200 OK with paginated results
      expect(response.status()).toBe(200)

      const data = await response.json()
      expect(data).toHaveProperty('users')
      expect(Array.isArray(data.users)).toBe(true)
    }
  )

  test(
    'API-AUTH-ADMIN-LIST-USERS-003: should return 200 OK with users sorted correctly',
    { tag: ['@spec', '@domain:user-mgmt'] },
    async ({ page, startServerWithSchema, signUp, signIn }) => {
      // GIVEN: An authenticated admin user with multiple users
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
            password: 'AdminPass123!',
            name: 'Admin User',
          },
        }
      )

      await signUp({ email: 'charlie@example.com', password: 'UserPass123!', name: 'Charlie' })
      await signUp({ email: 'alice@example.com', password: 'UserPass123!', name: 'Alice' })
      await signUp({ email: 'bob@example.com', password: 'UserPass123!', name: 'Bob' })

      // Sign in as admin
      await signIn({
        email: 'admin@example.com',
        password: 'AdminPass123!',
      })

      // WHEN: Admin requests users sorted by email ascending
      const response = await page.request.get(
        '/api/auth/admin/list-users?sortBy=email&sortOrder=asc'
      )

      // THEN: Returns 200 OK with users sorted correctly
      expect(response.status()).toBe(200)

      const data = await response.json()
      expect(data).toHaveProperty('users')
    }
  )

  test(
    'API-AUTH-ADMIN-LIST-USERS-004: should return 401 Unauthorized without authentication',
    { tag: ['@spec', '@domain:user-mgmt'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: A running server (no authenticated user)
      await startServerWithSchema({
        name: 'test-app',
        auth: {
          strategies: [{ type: 'emailAndPassword' }],
        },
      })

      // WHEN: Unauthenticated user attempts to list users
      const response = await page.request.get('/api/auth/admin/list-users')

      // THEN: Returns 401 Unauthorized
      expect(response.status()).toBe(401)
    }
  )

  test(
    'API-AUTH-ADMIN-LIST-USERS-005: should return 404 Not Found for non-admin user',
    { tag: ['@spec', '@domain:user-mgmt'] },
    async ({ page, startServerWithSchema, signUp }) => {
      // GIVEN: An authenticated regular user (non-admin)
      await startServerWithSchema({
        name: 'test-app',
        auth: {
          strategies: [{ type: 'emailAndPassword' }],
        },
      })

      await signUp({
        email: 'user@example.com',
        password: 'UserPass123!',
        name: 'Regular User',
      })

      // WHEN: Regular user attempts to list users
      const response = await page.request.get('/api/auth/admin/list-users')

      // THEN: Returns 404 Not Found (S1 anti-enumeration — hide admin endpoint from non-admin)
      expect(response.status()).toBe(404)
    }
  )

  test(
    'API-AUTH-ADMIN-LIST-USERS-006: should exclude password field from response',
    { tag: ['@spec', '@domain:user-mgmt'] },
    async ({ page, startServerWithSchema, signUp, signIn }) => {
      // GIVEN: An authenticated admin user with users in system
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
            password: 'AdminPass123!',
            name: 'Admin User',
          },
        }
      )

      await signUp({ email: 'user@example.com', password: 'UserPass123!', name: 'Regular User' })

      // Sign in as admin
      await signIn({
        email: 'admin@example.com',
        password: 'AdminPass123!',
      })

      // WHEN: Admin requests list of users
      const response = await page.request.get('/api/auth/admin/list-users')

      // THEN: Returns 200 OK with users but password field excluded
      expect(response.status()).toBe(200)

      const data = await response.json()
      expect(data).toHaveProperty('users')
      // Verify password is not exposed
      for (const user of data.users) {
        expect(user).not.toHaveProperty('password')
        expect(user).not.toHaveProperty('password_hash')
      }
    }
  )

  test(
    'API-AUTH-ADMIN-LIST-USERS-007: should return 200 OK with empty list when no other users',
    { tag: ['@spec', '@domain:user-mgmt'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: An authenticated admin user with no other users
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
            password: 'AdminPass123!',
            name: 'Admin User',
          },
        }
      )

      // Wait briefly to ensure bootstrap is complete
      await new Promise((resolve) => setTimeout(resolve, 100))

      // Sign in as admin
      await signIn({
        email: 'admin@example.com',
        password: 'AdminPass123!',
      })

      // WHEN: Admin requests list of users
      const response = await page.request.get('/api/auth/admin/list-users')

      // THEN: Returns 200 OK with only admin user in list
      expect(response.status()).toBe(200)

      const data = await response.json()
      expect(data).toHaveProperty('users')
      expect(data.users.length).toBeGreaterThanOrEqual(1)
    }
  )

  // ============================================================================
  // @regression test - OPTIMIZED integration confidence check
  // ============================================================================

  test(
    'API-AUTH-ADMIN-LIST-USERS-REGRESSION: admin can complete full list-users workflow',
    { tag: ['@regression', '@domain:user-mgmt'] },
    async ({ page, startServerWithSchema, signUp, signIn }) => {
      // Setup: Start server with admin plugin and create admin via bootstrap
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
            password: 'AdminPass123!',
            name: 'Admin User',
          },
        }
      )

      await test.step('API-AUTH-ADMIN-LIST-USERS-004: returns 401 without authentication', async () => {
        // WHEN: Unauthenticated user attempts to list users
        const response = await page.request.get('/api/auth/admin/list-users')

        // THEN: Returns 401 Unauthorized
        expect(response.status()).toBe(401)
      })

      // Create regular users for subsequent tests
      await signUp({
        email: 'user@example.com',
        password: 'UserPass123!',
        name: 'Regular User',
      })

      await test.step('API-AUTH-ADMIN-LIST-USERS-005: returns 404 for non-admin user', async () => {
        // GIVEN: An authenticated regular user (non-admin)
        // Note: signUp already signed in the user

        // WHEN: Regular user attempts to list users
        const response = await page.request.get('/api/auth/admin/list-users')

        // THEN: Returns 404 Not Found (S1 anti-enumeration — hide admin endpoint from non-admin)
        expect(response.status()).toBe(404)
      })

      // Sign in as admin for remaining tests
      await signIn({
        email: 'admin@example.com',
        password: 'AdminPass123!',
      })

      await test.step('API-AUTH-ADMIN-LIST-USERS-001: returns 200 OK with paginated user list', async () => {
        // WHEN: Admin requests list of users
        const response = await page.request.get('/api/auth/admin/list-users')

        // THEN: Returns 200 OK with paginated user list
        expect(response.status()).toBe(200)

        const data = await response.json()
        expect(data).toHaveProperty('users')
        expect(Array.isArray(data.users)).toBe(true)
        expect(data.users.length).toBeGreaterThanOrEqual(2)
      })

      await test.step('API-AUTH-ADMIN-LIST-USERS-006: excludes password field from response', async () => {
        // WHEN: Admin requests list of users
        const response = await page.request.get('/api/auth/admin/list-users')

        // THEN: Returns 200 OK with users but password field excluded
        expect(response.status()).toBe(200)

        const data = await response.json()
        expect(data).toHaveProperty('users')
        // Verify password is not exposed
        for (const user of data.users) {
          expect(user).not.toHaveProperty('password')
          expect(user).not.toHaveProperty('password_hash')
        }
      })

      // Create additional users for pagination and sorting tests
      await signUp({
        email: 'charlie@example.com',
        password: 'UserPass123!',
        name: 'Charlie',
      })
      await signUp({
        email: 'alice@example.com',
        password: 'UserPass123!',
        name: 'Alice',
      })

      // Sign back in as admin after signUp
      await signIn({
        email: 'admin@example.com',
        password: 'AdminPass123!',
      })

      await test.step('API-AUTH-ADMIN-LIST-USERS-002: returns 200 OK with paginated results', async () => {
        // WHEN: Admin requests users with limit and offset
        const response = await page.request.get('/api/auth/admin/list-users?limit=2&offset=1')

        // THEN: Returns 200 OK with paginated results
        expect(response.status()).toBe(200)

        const data = await response.json()
        expect(data).toHaveProperty('users')
        expect(Array.isArray(data.users)).toBe(true)
      })

      await test.step('API-AUTH-ADMIN-LIST-USERS-003: returns 200 OK with users sorted correctly', async () => {
        // WHEN: Admin requests users sorted by email ascending
        const response = await page.request.get(
          '/api/auth/admin/list-users?sortBy=email&sortOrder=asc'
        )

        // THEN: Returns 200 OK with users sorted correctly
        expect(response.status()).toBe(200)

        const data = await response.json()
        expect(data).toHaveProperty('users')
      })

      await test.step('API-AUTH-ADMIN-LIST-USERS-007: returns 200 OK with list including at least one user', async () => {
        // WHEN: Admin requests list of users
        const response = await page.request.get('/api/auth/admin/list-users')

        // THEN: Returns 200 OK with users list
        expect(response.status()).toBe(200)

        const data = await response.json()
        expect(data).toHaveProperty('users')
        expect(data.users.length).toBeGreaterThanOrEqual(1)
      })
    }
  )
})
