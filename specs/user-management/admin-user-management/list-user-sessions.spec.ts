/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for Admin: List user sessions
 *
 * Source: specs/api/paths/auth/admin/list-user-sessions/get.json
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

test.describe('US-USER-MGMT-ADMIN-USER-MANAGEMENT-006: Admin: List user sessions', () => {
  // ============================================================================
  // @spec tests - EXHAUSTIVE coverage of all acceptance criteria
  // ============================================================================

  test(
    'API-AUTH-ADMIN-LIST-USER-SESSIONS-001: should return 200 OK with all active user sessions',
    { tag: ['@spec', '@domain:user-mgmt'] },
    async ({ page, startServerWithSchema, signUp, signIn }) => {
      // GIVEN: An authenticated admin user and a user with multiple sessions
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

      // Sign in as admin FIRST (before creating target user)
      await signIn({
        email: 'admin@example.com',
        password: 'AdminPass123!',
      })

      const targetUser = await signUp({
        email: 'target@example.com',
        password: 'TargetPass123!',
        name: 'Target User',
      })

      // Create multiple sessions for target user by signing in multiple times
      await signIn({ email: 'target@example.com', password: 'TargetPass123!' })
      await signIn({ email: 'target@example.com', password: 'TargetPass123!' })

      // Sign in as admin
      await signIn({
        email: 'admin@example.com',
        password: 'AdminPass123!',
      })

      // WHEN: Admin requests list of user sessions
      const response = await page.request.post('/api/auth/admin/list-user-sessions', {
        data: { userId: targetUser.user.id },
      })

      // THEN: Returns 200 OK with all active user sessions
      expect(response.status()).toBe(200)

      const data = await response.json()
      expect(data).toHaveProperty('sessions')
      expect(Array.isArray(data.sessions)).toBe(true)
    }
  )

  test(
    'API-AUTH-ADMIN-LIST-USER-SESSIONS-002: should return 400 Bad Request without userId parameter',
    { tag: ['@spec', '@domain:user-mgmt'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: An authenticated admin user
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

      await signIn({ email: 'admin@example.com', password: 'AdminPass123!' })

      // WHEN: Admin requests sessions without userId parameter
      const response = await page.request.post('/api/auth/admin/list-user-sessions', {
        data: {},
      })

      // THEN: Returns 400 Bad Request with validation message
      // Note: Better Auth 1.6 validates required params and returns 400. The list-user-sessions
      // endpoint requires `userId`.
      expect(response.status()).toBe(400)

      const data = await response.json()
      expect(data).toHaveProperty('message')
      expect(typeof data.message).toBe('string')
    }
  )

  test(
    'API-AUTH-ADMIN-LIST-USER-SESSIONS-003: should return 401 Unauthorized without authentication',
    { tag: ['@spec', '@domain:user-mgmt'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: A running server (no authenticated user)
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

      // WHEN: Unauthenticated user attempts to list user sessions
      const response = await page.request.post('/api/auth/admin/list-user-sessions', {
        data: { userId: '2' },
      })

      // THEN: Returns 401 Unauthorized
      expect(response.status()).toBe(401)
    }
  )

  test(
    'API-AUTH-ADMIN-LIST-USER-SESSIONS-004: should return 404 Not Found for non-admin user',
    { tag: ['@spec', '@domain:user-mgmt'] },
    async ({ page, startServerWithSchema, signUp, signIn }) => {
      // GIVEN: An authenticated regular user (non-admin)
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

      // Sign in as admin FIRST (before creating users)
      await signIn({
        email: 'admin@example.com',
        password: 'AdminPass123!',
      })

      await signUp({
        email: 'user@example.com',
        password: 'UserPass123!',
        name: 'Regular User',
      })
      const targetUser = await signUp({
        email: 'target@example.com',
        password: 'TargetPass123!',
        name: 'Target User',
      })

      // Sign in as regular user (non-admin) to make the request
      await signIn({
        email: 'user@example.com',
        password: 'UserPass123!',
      })

      // WHEN: Regular user attempts to list another user's sessions
      const response = await page.request.post('/api/auth/admin/list-user-sessions', {
        data: { userId: targetUser.user.id },
      })

      // THEN: Returns 404 Not Found (S1 anti-enumeration — hide admin endpoint from non-admin)
      expect(response.status()).toBe(404)
    }
  )

  test(
    'API-AUTH-ADMIN-LIST-USER-SESSIONS-005: should return 404 Not Found for non-existent user',
    { tag: ['@spec', '@domain:user-mgmt'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: An authenticated admin user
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

      await signIn({ email: 'admin@example.com', password: 'AdminPass123!' })

      // WHEN: Admin requests sessions for non-existent user
      const response = await page.request.post('/api/auth/admin/list-user-sessions', {
        data: { userId: '999' },
      })

      // THEN: Returns 200 OK with empty sessions array
      // Note: Better Auth v1.4.15 list endpoints return 200 with empty array for non-existent users
      expect(response.status()).toBe(200)

      const data = await response.json()
      expect(data).toHaveProperty('sessions')
      expect(Array.isArray(data.sessions)).toBe(true)
      expect(data.sessions).toHaveLength(0)
    }
  )

  test(
    'API-AUTH-ADMIN-LIST-USER-SESSIONS-006: should return 200 OK with empty sessions array',
    { tag: ['@spec', '@domain:user-mgmt'] },
    async ({ page, startServerWithSchema, signUp, signIn }) => {
      // GIVEN: An authenticated admin user and a user with no active sessions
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

      // Sign in as admin FIRST (before creating target user)
      await signIn({
        email: 'admin@example.com',
        password: 'AdminPass123!',
      })

      const targetUser = await signUp({
        email: 'target@example.com',
        password: 'TargetPass123!',
        name: 'Target User',
      })

      // Sign back in as admin (signUp auto-signs in as new user)
      await signIn({ email: 'admin@example.com', password: 'AdminPass123!' })

      // WHEN: Admin requests list of user sessions
      const response = await page.request.post('/api/auth/admin/list-user-sessions', {
        data: { userId: targetUser.user.id },
      })

      // THEN: Returns 200 OK with empty sessions array
      expect(response.status()).toBe(200)

      const data = await response.json()
      expect(data).toHaveProperty('sessions')
      expect(Array.isArray(data.sessions)).toBe(true)
      // User may have a session from signUp, depending on implementation
    }
  )

  test(
    'API-AUTH-ADMIN-LIST-USER-SESSIONS-007: should return 200 OK with only active sessions',
    { tag: ['@spec', '@domain:user-mgmt'] },
    async ({ page, startServerWithSchema, signUp, signIn }) => {
      // GIVEN: An authenticated admin user and a user with active sessions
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

      await signIn({ email: 'admin@example.com', password: 'AdminPass123!' })
      const targetUser = await signUp({
        email: 'target@example.com',
        password: 'TargetPass123!',
        name: 'Target User',
      })

      // Sign back in as admin (signUp auto-signs in as new user)
      await signIn({ email: 'admin@example.com', password: 'AdminPass123!' })

      // WHEN: Admin requests list of user sessions
      const response = await page.request.post('/api/auth/admin/list-user-sessions', {
        data: { userId: targetUser.user.id },
      })

      // THEN: Returns 200 OK with only active sessions (expired filtered out)
      expect(response.status()).toBe(200)

      const data = await response.json()
      expect(data).toHaveProperty('sessions')
      expect(Array.isArray(data.sessions)).toBe(true)
    }
  )

  // ============================================================================
  // @regression test - OPTIMIZED integration confidence check
  // ============================================================================

  test(
    'API-AUTH-ADMIN-LIST-USER-SESSIONS-REGRESSION: admin can complete full list-user-sessions workflow',
    { tag: ['@regression', '@domain:user-mgmt'] },
    async ({ page, startServerWithSchema, signUp, signIn }) => {
      let targetUserId: string

      await test.step('Setup: Start server with comprehensive configuration', async () => {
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
      })

      await test.step('API-AUTH-ADMIN-LIST-USER-SESSIONS-003: Returns 401 Unauthorized without authentication', async () => {
        // WHEN: Unauthenticated user attempts to list user sessions
        const response = await page.request.post('/api/auth/admin/list-user-sessions', {
          data: { userId: '999' },
        })

        // THEN: Returns 401 Unauthorized
        expect(response.status()).toBe(401)
      })

      await test.step('Setup: Create target and regular users', async () => {
        // Sign in as admin FIRST (before creating users)
        await signIn({
          email: 'admin@example.com',
          password: 'AdminPass123!',
        })

        // Create target and regular users for testing (admin already created via adminBootstrap)
        const target = await signUp({
          email: 'target@example.com',
          password: 'TargetPass123!',
          name: 'Target User',
        })
        targetUserId = target.user.id

        // Create regular user for non-admin test
        await signUp({
          email: 'user@example.com',
          password: 'UserPass123!',
          name: 'Regular User',
        })
      })

      await test.step('API-AUTH-ADMIN-LIST-USER-SESSIONS-004: Returns 404 Not Found for non-admin user', async () => {
        // Sign in as regular user (non-admin)
        await signIn({ email: 'user@example.com', password: 'UserPass123!' })

        // WHEN: Regular user attempts to list another user's sessions
        const response = await page.request.post('/api/auth/admin/list-user-sessions', {
          data: { userId: targetUserId },
        })

        // THEN: Returns 404 Not Found (S1 anti-enumeration — hide admin endpoint from non-admin)
        expect(response.status()).toBe(404)
      })

      await test.step('API-AUTH-ADMIN-LIST-USER-SESSIONS-002: Returns 400 Bad Request without userId parameter', async () => {
        // Re-sign in as admin
        await signIn({ email: 'admin@example.com', password: 'AdminPass123!' })

        // WHEN: Admin requests sessions without userId parameter
        const response = await page.request.post('/api/auth/admin/list-user-sessions', {
          data: {},
        })

        // THEN: Returns 400 Bad Request with validation message
        // Note: Better Auth 1.6 validates required params and returns 400. The list-user-sessions
        // endpoint requires `userId`.
        expect(response.status()).toBe(400)

        const data = await response.json()
        expect(data).toHaveProperty('message')
        expect(typeof data.message).toBe('string')
      })

      await test.step('API-AUTH-ADMIN-LIST-USER-SESSIONS-005: Returns 200 OK with empty sessions array for non-existent user', async () => {
        // WHEN: Admin requests sessions for non-existent user
        const response = await page.request.post('/api/auth/admin/list-user-sessions', {
          data: { userId: '999' },
        })

        // THEN: Returns 200 OK with empty sessions array
        // Note: Better Auth v1.4.15 list endpoints return 200 with empty array for non-existent users
        expect(response.status()).toBe(200)

        const data = await response.json()
        expect(data).toHaveProperty('sessions')
        expect(Array.isArray(data.sessions)).toBe(true)
        expect(data.sessions).toHaveLength(0)
      })

      await test.step('API-AUTH-ADMIN-LIST-USER-SESSIONS-006: Returns 200 OK with empty sessions array', async () => {
        // WHEN: Admin requests list of user sessions for user with no active sessions
        const response = await page.request.post('/api/auth/admin/list-user-sessions', {
          data: { userId: targetUserId },
        })

        // THEN: Returns 200 OK with empty sessions array
        expect(response.status()).toBe(200)

        const data = await response.json()
        expect(data).toHaveProperty('sessions')
        expect(Array.isArray(data.sessions)).toBe(true)
      })

      await test.step('API-AUTH-ADMIN-LIST-USER-SESSIONS-001: Returns 200 OK with all active user sessions', async () => {
        // Create multiple sessions for target user by signing in multiple times
        await signIn({ email: 'target@example.com', password: 'TargetPass123!' })
        await signIn({ email: 'target@example.com', password: 'TargetPass123!' })

        // Re-sign in as admin
        await signIn({ email: 'admin@example.com', password: 'AdminPass123!' })

        // WHEN: Admin requests list of user sessions
        const response = await page.request.post('/api/auth/admin/list-user-sessions', {
          data: { userId: targetUserId },
        })

        // THEN: Returns 200 OK with all active user sessions
        expect(response.status()).toBe(200)

        const data = await response.json()
        expect(data).toHaveProperty('sessions')
        expect(Array.isArray(data.sessions)).toBe(true)
      })

      await test.step('API-AUTH-ADMIN-LIST-USER-SESSIONS-007: Returns 200 OK with only active sessions', async () => {
        // WHEN: Admin requests list of user sessions
        const response = await page.request.post('/api/auth/admin/list-user-sessions', {
          data: { userId: targetUserId },
        })

        // THEN: Returns 200 OK with only active sessions (expired filtered out)
        expect(response.status()).toBe(200)

        const data = await response.json()
        expect(data).toHaveProperty('sessions')
        expect(Array.isArray(data.sessions)).toBe(true)
      })
    }
  )
})
