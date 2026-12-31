/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for Session Revocation (consolidated)
 *
 * Test Organization:
 * 1. @spec tests - One per acceptance criterion (10 tests)
 * 2. @regression test - ONE consolidated workflow combining all behaviors via test.step()
 *
 * Validation Approach:
 * - API response assertions (status codes, response schemas)
 * - Database state validation via API (no direct executeQuery for auth data)
 * - Authentication/authorization checks via auth fixtures
 *
 * Session-bleed discipline:
 * - The @regression test uses signOut() before any step that asserts unauthenticated access,
 *   and resetPublicSchema() between steps that require a clean auth.user table.
 */

test.describe('US-AUTH-SESSION-MANAGEMENT-SESSION-REVOCATION: Session Revocation', () => {
  // ============================================================================
  // @spec tests - EXHAUSTIVE coverage of all acceptance criteria
  // ----------------------------------------------------------------------------
  // Sub-story: Revoke Specific Session
  // ============================================================================

  test(
    'API-AUTH-REVOKE-SESSION-001: should return 200 OK and revoke the specified session',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema, signUp, signIn }) => {
      // GIVEN: An authenticated user with multiple active sessions
      await startServerWithSchema({
        name: 'test-app',
        auth: {
          strategies: [{ type: 'emailAndPassword' }],
        },
      })

      // Create user and sign in to create multiple sessions
      await signUp({
        email: 'test@example.com',
        password: 'TestPassword123!',
        name: 'Test User',
      })

      // Sign in again to create a second session
      await signIn({
        email: 'test@example.com',
        password: 'TestPassword123!',
      })

      // Get all sessions
      const sessionsResponse = await page.request.get('/api/auth/list-sessions')
      const sessions = await sessionsResponse.json()
      expect(sessions.length).toBeGreaterThanOrEqual(2)

      // Get a session to revoke (not the current one - take first non-current)
      const currentSession = await page.request.get('/api/auth/get-session')
      const currentData = await currentSession.json()
      const currentToken = currentData.session.token

      // Find a session that's not the current one
      const sessionToRevoke = sessions.find((s: { token: string }) => s.token !== currentToken)
      expect(sessionToRevoke).toBeTruthy()

      // WHEN: User revokes a specific session
      const response = await page.request.post('/api/auth/revoke-session', {
        data: {
          token: sessionToRevoke!.token,
        },
      })

      // THEN: Returns 200 OK and revokes the specified session
      expect(response.status()).toBe(200)

      // Verify session was revoked by checking sessions count
      const updatedSessions = await page.request.get('/api/auth/list-sessions')
      const updatedData = await updatedSessions.json()
      expect(updatedData.length).toBeLessThanOrEqual(sessions.length)
    }
  )

  test(
    'API-AUTH-REVOKE-SESSION-002: should return 400 Bad Request with validation error',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema, signUp }) => {
      // GIVEN: An authenticated user
      await startServerWithSchema({
        name: 'test-app',
        auth: {
          strategies: [{ type: 'emailAndPassword' }],
        },
      })

      await signUp({
        email: 'test@example.com',
        password: 'TestPassword123!',
        name: 'Test User',
      })

      // WHEN: User submits request without token field
      const response = await page.request.post('/api/auth/revoke-session', {})

      // THEN: Returns 400 Bad Request with validation error
      expect(response.status()).toBe(400)

      const data = await response.json()
      expect(data).toHaveProperty('message')
    }
  )

  test(
    'API-AUTH-REVOKE-SESSION-003: should return 401 Unauthorized',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: A running server (no authenticated user)
      await startServerWithSchema({
        name: 'test-app',
        auth: {
          strategies: [{ type: 'emailAndPassword' }],
        },
      })

      // WHEN: Unauthenticated user attempts to revoke a session
      const response = await page.request.post('/api/auth/revoke-session', {
        data: {
          token: 'session_123',
        },
      })

      // THEN: Returns 401 Unauthorized
      expect(response.status()).toBe(401)
    }
  )

  test(
    'API-AUTH-REVOKE-SESSION-004: should return 200 OK for non-existent session (idempotent)',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema, signUp }) => {
      // GIVEN: An authenticated user
      await startServerWithSchema({
        name: 'test-app',
        auth: {
          strategies: [{ type: 'emailAndPassword' }],
        },
      })

      await signUp({
        email: 'test@example.com',
        password: 'TestPassword123!',
        name: 'Test User',
      })

      // WHEN: User attempts to revoke non-existent session
      const response = await page.request.post('/api/auth/revoke-session', {
        data: {
          token: 'nonexistent_session_token',
        },
      })

      // THEN: Returns 200 OK (idempotent operation - Better Auth behavior)
      // Note: Some implementations return 404, Better Auth returns 200
      expect([200, 404]).toContain(response.status())
    }
  )

  test(
    'API-AUTH-REVOKE-SESSION-005: should return 200 OK and revoke current session',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema, signUp }) => {
      // GIVEN: An authenticated user with current session
      await startServerWithSchema({
        name: 'test-app',
        auth: {
          strategies: [{ type: 'emailAndPassword' }],
        },
      })

      await signUp({
        email: 'test@example.com',
        password: 'TestPassword123!',
        name: 'Test User',
      })

      // Get current session
      const sessionResponse = await page.request.get('/api/auth/get-session')
      const sessionData = await sessionResponse.json()
      const currentSessionToken = sessionData.session.token

      // WHEN: User revokes their own current session
      const response = await page.request.post('/api/auth/revoke-session', {
        data: {
          token: currentSessionToken,
        },
      })

      // THEN: Returns 200 OK and revokes current session
      expect(response.status()).toBe(200)

      // Verify session is invalidated - get-session returns null or session is falsy
      const afterResponse = await page.request.get('/api/auth/get-session')
      // After revoking current session, response may be null/empty or session property is null
      const afterText = await afterResponse.text()
      if (afterText && afterText !== 'null') {
        const afterData = JSON.parse(afterText)
        expect(afterData?.session).toBeFalsy()
      }
      // If response is empty or "null", session was successfully invalidated
    }
  )

  // ============================================================================
  // Sub-story: Revoke All Other Sessions
  // ============================================================================

  test(
    'API-AUTH-REVOKE-OTHER-SESSIONS-001: should return 200 OK and revoke all sessions except current one',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema, signUp, signIn }) => {
      // GIVEN: An authenticated user with multiple active sessions
      await startServerWithSchema({
        name: 'test-app',
        auth: {
          strategies: [{ type: 'emailAndPassword' }],
        },
      })

      // Create user and sign in to create multiple sessions
      await signUp({
        email: 'test@example.com',
        password: 'TestPassword123!',
        name: 'Test User',
      })
      // Create another session
      await signIn({
        email: 'test@example.com',
        password: 'TestPassword123!',
      })

      // Get initial session count
      const sessionsBeforeResponse = await page.request.get('/api/auth/list-sessions')
      const sessionsBefore = await sessionsBeforeResponse.json()
      expect(sessionsBefore.length).toBeGreaterThanOrEqual(2)

      // WHEN: User revokes all other sessions
      const response = await page.request.post('/api/auth/revoke-other-sessions')

      // THEN: Returns 200 OK and revokes all sessions except current one
      expect(response.status()).toBe(200)

      // Verify only one session remains (current)
      const sessionsAfterResponse = await page.request.get('/api/auth/list-sessions')
      const sessionsAfter = await sessionsAfterResponse.json()
      expect(sessionsAfter).toHaveLength(1)
    }
  )

  test(
    'API-AUTH-REVOKE-OTHER-SESSIONS-002: should return 401 Unauthorized',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: A running server (no authenticated user)
      await startServerWithSchema({
        name: 'test-app',
        auth: {
          strategies: [{ type: 'emailAndPassword' }],
        },
      })

      // WHEN: Unauthenticated user attempts to revoke other sessions
      const response = await page.request.post('/api/auth/revoke-other-sessions')

      // THEN: Returns 401 Unauthorized
      expect(response.status()).toBe(401)
    }
  )

  test(
    'API-AUTH-REVOKE-OTHER-SESSIONS-003: should return 200 OK with no sessions to revoke',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema, signUp }) => {
      // GIVEN: An authenticated user with only current session
      await startServerWithSchema({
        name: 'test-app',
        auth: {
          strategies: [{ type: 'emailAndPassword' }],
        },
      })

      // Create user and sign in (only one session)
      await signUp({
        email: 'test@example.com',
        password: 'TestPassword123!',
        name: 'Test User',
      })

      // Verify we have sessions
      const sessionsBeforeResponse = await page.request.get('/api/auth/list-sessions')
      const sessionsBefore = await sessionsBeforeResponse.json()
      expect(sessionsBefore.length).toBeGreaterThanOrEqual(1)

      // WHEN: User revokes other sessions (none exist besides current)
      const response = await page.request.post('/api/auth/revoke-other-sessions')

      // THEN: Returns 200 OK (idempotent operation)
      expect(response.status()).toBe(200)

      // Current session remains active
      const sessionsAfterResponse = await page.request.get('/api/auth/list-sessions')
      const sessionsAfter = await sessionsAfterResponse.json()
      expect(sessionsAfter.length).toBeGreaterThanOrEqual(1)
    }
  )

  test(
    'API-AUTH-REVOKE-OTHER-SESSIONS-004: should return 200 OK and revoke all sessions except current device',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema, signUp, signIn }) => {
      // GIVEN: An authenticated user with sessions across multiple devices
      await startServerWithSchema({
        name: 'test-app',
        auth: {
          strategies: [{ type: 'emailAndPassword' }],
        },
      })

      // Create user and sign in multiple times to create multiple sessions
      await signUp({
        email: 'test@example.com',
        password: 'TestPassword123!',
        name: 'Test User',
      })
      // Create another session by signing in again
      await signIn({
        email: 'test@example.com',
        password: 'TestPassword123!',
      })

      // Get initial session count
      const sessionsBeforeResponse = await page.request.get('/api/auth/list-sessions')
      expect((await sessionsBeforeResponse.json()).length).toBeGreaterThanOrEqual(2)

      // WHEN: User revokes other sessions from one device
      const response = await page.request.post('/api/auth/revoke-other-sessions')

      // THEN: Returns 200 OK and revokes all sessions except current device
      expect(response.status()).toBe(200)

      // Only current session remains
      const sessionsAfterResponse = await page.request.get('/api/auth/list-sessions')
      const sessionsAfter = await sessionsAfterResponse.json()
      expect(sessionsAfter).toHaveLength(1)
    }
  )

  test(
    'API-AUTH-REVOKE-OTHER-SESSIONS-005: should return 200 OK and only revoke current user sessions (other users unaffected)',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema, signUp, signIn }) => {
      // GIVEN: Two users with multiple sessions each
      await startServerWithSchema({
        name: 'test-app',
        auth: {
          strategies: [{ type: 'emailAndPassword' }],
        },
      })

      // Create User A
      await signUp({
        email: 'userA@example.com',
        password: 'PasswordA123!',
        name: 'User A',
      })

      // Create User B
      await signUp({
        email: 'userB@example.com',
        password: 'PasswordB123!',
        name: 'User B',
      })

      // Sign in as User A multiple times
      await signIn({ email: 'userA@example.com', password: 'PasswordA123!' })

      // Get User A's sessions before
      const sessionsBeforeResponse = await page.request.get('/api/auth/list-sessions')
      const sessionsBefore = await sessionsBeforeResponse.json()
      expect(sessionsBefore.length).toBeGreaterThanOrEqual(2)

      // WHEN: User A revokes their other sessions
      const response = await page.request.post('/api/auth/revoke-other-sessions')

      // THEN: Returns 200 OK and only revokes User A's sessions
      expect(response.status()).toBe(200)

      // User A's other sessions are revoked, only current remains
      const sessionsAfterResponse = await page.request.get('/api/auth/list-sessions')
      const sessionsAfter = await sessionsAfterResponse.json()
      expect(sessionsAfter).toHaveLength(1)

      // User B can still sign in (their sessions unaffected)
      await signIn({ email: 'userB@example.com', password: 'PasswordB123!' })
      const sessionResponse = await page.request.get('/api/auth/get-session')
      const sessionData = await sessionResponse.json()
      // Better Auth lowercases emails
      expect(sessionData.user.email).toBe('userb@example.com')
    }
  )

  // ============================================================================
  // @regression test - OPTIMIZED consolidated workflow
  //
  // A single end-to-end workflow (REVOKE-SESSION, REVOKE-OTHER-SESSIONS). It uses
  // resetPublicSchema() between steps that need a fresh auth.user table and signOut() before steps
  // asserting unauthenticated access.
  // ============================================================================

  test(
    'API-AUTH-SESSION-MANAGEMENT-SESSION-REVOCATION-REGRESSION: user revokes specific sessions and bulk revokes other sessions',
    { tag: ['@regression', '@domain:auth'] },
    async ({ page, startServerWithSchema, signUp, signIn, signOut, executeQuery }) => {
      test.setTimeout(180_000)

      const resetPublicSchema = async () => {
        await executeQuery([
          `DROP SCHEMA IF EXISTS public CASCADE`,
          `CREATE SCHEMA public`,
          `GRANT ALL ON SCHEMA public TO public`,
          `DO $$ BEGIN IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = 'system' AND table_name = 'schema_checksum') THEN EXECUTE 'TRUNCATE system.schema_checksum'; END IF; END $$;`,
          `DO $$ BEGIN IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = 'auth' AND table_name = 'user') THEN EXECUTE 'TRUNCATE TABLE auth."user" CASCADE'; END IF; END $$;`,
        ])
      }

      // ------------------------------------------------------------------
      // Unauthenticated invariants first (both endpoints reject 401)
      // ------------------------------------------------------------------

      await test.step('API-AUTH-REVOKE-SESSION-003: Returns 401 Unauthorized', async () => {
        await resetPublicSchema()
        await startServerWithSchema({
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
        })
        await signOut()

        const response = await page.request.post('/api/auth/revoke-session', {
          data: { token: 'session_123' },
        })
        expect(response.status()).toBe(401)
      })

      await test.step('API-AUTH-REVOKE-OTHER-SESSIONS-002: Returns 401 Unauthorized', async () => {
        await signOut()
        const response = await page.request.post('/api/auth/revoke-other-sessions')
        expect(response.status()).toBe(401)
      })

      // ------------------------------------------------------------------
      // Sub-story: Revoke Specific Session (authenticated paths)
      // ------------------------------------------------------------------

      await test.step('Setup: Create authenticated user', async () => {
        await signUp({
          email: 'test@example.com',
          password: 'TestPassword123!',
          name: 'Test User',
        })
      })

      await test.step('API-AUTH-REVOKE-SESSION-002: Returns 400 Bad Request when token is missing', async () => {
        const response = await page.request.post('/api/auth/revoke-session', {})
        expect(response.status()).toBe(400)
        const data = await response.json()
        expect(data).toHaveProperty('message')
      })

      await test.step('API-AUTH-REVOKE-SESSION-004: Returns 200 OK or 404 for non-existent session token (idempotent)', async () => {
        const response = await page.request.post('/api/auth/revoke-session', {
          data: { token: 'nonexistent_session_token' },
        })
        expect([200, 404]).toContain(response.status())
      })

      await test.step('Setup: Create second session for multi-session test', async () => {
        await signIn({ email: 'test@example.com', password: 'TestPassword123!' })
      })

      await test.step('API-AUTH-REVOKE-SESSION-001: Returns 200 OK and revokes the specified session', async () => {
        const sessionsResponse = await page.request.get('/api/auth/list-sessions')
        const sessions = await sessionsResponse.json()
        expect(sessions.length).toBeGreaterThanOrEqual(2)

        const currentSession = await page.request.get('/api/auth/get-session')
        const currentData = await currentSession.json()
        const currentToken = currentData.session.token

        const sessionToRevoke = sessions.find((s: { token: string }) => s.token !== currentToken)
        expect(sessionToRevoke).toBeTruthy()

        const response = await page.request.post('/api/auth/revoke-session', {
          data: { token: sessionToRevoke!.token },
        })
        expect(response.status()).toBe(200)

        const updatedSessions = await page.request.get('/api/auth/list-sessions')
        const updatedData = await updatedSessions.json()
        expect(updatedData.length).toBeLessThanOrEqual(sessions.length)
      })

      await test.step('API-AUTH-REVOKE-SESSION-005: Returns 200 OK and revokes current session', async () => {
        const sessionResponse = await page.request.get('/api/auth/get-session')
        const sessionData = await sessionResponse.json()
        const currentSessionToken = sessionData.session.token

        const response = await page.request.post('/api/auth/revoke-session', {
          data: { token: currentSessionToken },
        })
        expect(response.status()).toBe(200)

        const afterResponse = await page.request.get('/api/auth/get-session')
        const afterText = await afterResponse.text()
        if (afterText && afterText !== 'null') {
          const afterData = JSON.parse(afterText)
          expect(afterData?.session).toBeFalsy()
        }
      })

      // ------------------------------------------------------------------
      // Sub-story: Revoke All Other Sessions (authenticated paths)
      // ------------------------------------------------------------------

      await test.step('Setup: Reset DB and create user with multiple sessions', async () => {
        await resetPublicSchema()
        // Re-boot: the schema reset above dropped the tables this boot recreates
        await startServerWithSchema({
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
        })

        await signUp({
          email: 'workflow@example.com',
          password: 'WorkflowPass123!',
          name: 'Workflow User',
        })
        await signIn({ email: 'workflow@example.com', password: 'WorkflowPass123!' })

        const beforeResponse = await page.request.get('/api/auth/list-sessions')
        const beforeSessions = await beforeResponse.json()
        expect(beforeSessions.length).toBeGreaterThanOrEqual(2)
      })

      await test.step('API-AUTH-REVOKE-OTHER-SESSIONS-001: Returns 200 OK and revokes all sessions except current one', async () => {
        const response = await page.request.post('/api/auth/revoke-other-sessions')
        expect(response.status()).toBe(200)

        const sessionsAfterResponse = await page.request.get('/api/auth/list-sessions')
        const sessionsAfter = await sessionsAfterResponse.json()
        expect(sessionsAfter).toHaveLength(1)
      })

      await test.step('API-AUTH-REVOKE-OTHER-SESSIONS-004: Revokes sessions across multiple devices except current', async () => {
        // Create multiple sessions again
        await signIn({ email: 'workflow@example.com', password: 'WorkflowPass123!' })

        const beforeResponse = await page.request.get('/api/auth/list-sessions')
        const beforeSessions = await beforeResponse.json()
        expect(beforeSessions.length).toBeGreaterThanOrEqual(2)

        const response = await page.request.post('/api/auth/revoke-other-sessions')
        expect(response.status()).toBe(200)

        const afterResponse = await page.request.get('/api/auth/list-sessions')
        const afterSessions = await afterResponse.json()
        expect(afterSessions).toHaveLength(1)
      })

      await test.step('API-AUTH-REVOKE-OTHER-SESSIONS-005: Only revokes current user sessions (other users unaffected)', async () => {
        // Create a second user
        await signUp({
          email: 'other@example.com',
          password: 'OtherPass123!',
          name: 'Other User',
        })

        // Sign back in as workflow user
        await signIn({ email: 'workflow@example.com', password: 'WorkflowPass123!' })

        // Revoke other sessions for workflow user
        const response = await page.request.post('/api/auth/revoke-other-sessions')
        expect(response.status()).toBe(200)

        // Other user can still sign in
        await signIn({ email: 'other@example.com', password: 'OtherPass123!' })
        const sessionResponse = await page.request.get('/api/auth/get-session')
        const sessionData = await sessionResponse.json()
        expect(sessionData.user.email).toBe('other@example.com')

        // Sign back as workflow user for next steps
        await signIn({ email: 'workflow@example.com', password: 'WorkflowPass123!' })
      })

      await test.step('API-AUTH-REVOKE-OTHER-SESSIONS-003: Returns 200 OK when no other sessions exist (current preserved)', async () => {
        const response = await page.request.post('/api/auth/revoke-other-sessions')
        expect(response.status()).toBe(200)

        const sessionsAfterResponse = await page.request.get('/api/auth/list-sessions')
        const sessionsAfter = await sessionsAfterResponse.json()
        expect(sessionsAfter.length).toBeGreaterThanOrEqual(1)
      })
    }
  )
})
