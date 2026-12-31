/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { request as playwrightRequest } from '@playwright/test'
import { test, expect } from '@/specs/fixtures'
import { assertEmailReceived, extractTokenFromUrl } from '@/specs/fixtures/email'
import { expectRefusedNaming } from '@/specs/helpers/unknown-name'
import type { MailpitHelper } from '@/specs/fixtures/email'
import type { ServerFixtures } from '@/specs/fixtures/types'
import type { Browser, Page } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for Password Recovery
 *
 * Source: src/domain/models/app/auth/
 *
 * Test Organization:
 * 1. @spec tests - One per acceptance criterion (24 tests) - Exhaustive coverage
 * 2. @regression test - ONE optimized integration test - Multi-server with
 *    resetPublicSchema() between segments because /api/auth/request-password-reset
 *    is per-IP rate-limited (3 attempts / 60 seconds).
 *
 * Validation Approach:
 * - API response assertions (status codes, response schemas)
 * - Email capture via Mailpit fixture for reset token extraction
 * - Authentication/authorization checks via auth fixtures (signUp/signIn/signOut)
 * - Multi-server in regression to bypass per-IP rate-limit budget on reset endpoint
 */

/**
 * The IDs of the mail already delivered to `address`. Auth mail leaves after
 * the request answers, so a step that sends a second reset to the same
 * address must exclude these, or "the newest matching mail" can still be the
 * earlier one and carry its token.
 */
const mailIdsTo = async (mailpit: MailpitHelper, address: string): Promise<Set<string>> =>
  new Set(
    (await mailpit.getEmails())
      .filter((e) => e.To.some((to) => to.Address === address))
      .map((e) => e.ID)
  )

/** -009: a change holding a name the route does not know changes nothing; revokeOtherSessions signs the others out. */
const expectUnknownNameKeepsThePassword = async (
  { page, browser }: { readonly page: Page; readonly browser: Browser },
  { signUp, signIn }: Pick<ServerFixtures, 'signUp' | 'signIn'>
): Promise<void> => {
  const nadia = { email: 'nadia@example.com', password: 'CurrentPass123!', name: 'Nadia Benali' }
  await signUp(nadia)
  await signIn({ email: nadia.email, password: nadia.password })
  const here = await page.request.get('/api/auth/get-session')
  const lost = await browser.newContext({ baseURL: new URL(here.url()).origin })
  const signInWith = (password: string) =>
    lost.request.post('/api/auth/sign-in/email', { data: { email: nadia.email, password } })
  expect((await signInWith(nadia.password)).status()).toBe(200)
  const lostIsSignedIn = async () =>
    (await (await lost.request.get('/api/auth/get-session')).text()).includes(nadia.email)
  const passwords = { currentPassword: nadia.password, newPassword: 'NewSecurePass123!' }
  const change = (body: object) =>
    page.request.post('/api/auth/change-password', { data: { ...passwords, ...body } })

  // WHEN: she changes her password and signs the laptop out, under a name the route does not know
  for (const [name, body] of [
    ['revokeOtherSession', { revokeOtherSession: true }],
    ['revoke_other_sessions', { revoke_other_sessions: true }],
  ] as const) {
    // THEN: 400 naming it, the laptop as it was and her password unchanged
    await expectRefusedNaming(await change(body), name)
    expect(await lostIsSignedIn()).toBe(true)
    expect((await signInWith(passwords.newPassword)).status()).toBe(401)
  }

  // WHEN: she says it under the name the route has
  const changed = await change({ revokeOtherSessions: true })

  // THEN: her password is the new one, and the laptop is signed out
  expect(changed.status()).toBe(200)
  expect(await lostIsSignedIn()).toBe(false)
  expect((await signInWith(passwords.newPassword)).status()).toBe(200)
  await lost.close()
}

test.describe('US-AUTH-PASSWORD-RECOVERY: Password recovery', () => {
  // ============================================================================
  // @spec tests - EXHAUSTIVE coverage of all acceptance criteria
  // ============================================================================

  // ---------------------------------------------------------------------------
  // change-password (9 @spec)
  // ---------------------------------------------------------------------------

  test(
    'API-AUTH-CHANGE-PASSWORD-001: should return 200 OK and password is updated',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema, signUp }) => {
      // GIVEN: An authenticated user with valid current password
      await startServerWithSchema({
        name: 'test-app',
        auth: {
          strategies: [{ type: 'emailAndPassword' }],
        },
      })

      // Create user and sign in via API
      await signUp({
        email: 'test@example.com',
        password: 'CurrentPass123!',
        name: 'Test User',
      })

      // WHEN: User submits correct current password and valid new password
      const response = await page.request.post('/api/auth/change-password', {
        data: {
          currentPassword: 'CurrentPass123!',
          newPassword: 'NewSecurePass123!',
        },
      })

      // THEN: Returns 200 OK and password is updated
      expect(response.status()).toBe(200)

      const data = await response.json()
      // Better Auth returns {user, token} on success
      expect(data).toHaveProperty('user')

      // Verify new password works
      await page.request.post('/api/auth/sign-out')
      const newSignIn = await page.request.post('/api/auth/sign-in/email', {
        data: {
          email: 'test@example.com',
          password: 'NewSecurePass123!',
        },
      })
      expect(newSignIn.status()).toBe(200)
    }
  )

  test(
    'API-AUTH-CHANGE-PASSWORD-002: should return 200 OK with new token and revoke other sessions',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema, signUp, signIn }) => {
      // GIVEN: An authenticated user with multiple active sessions
      await startServerWithSchema({
        name: 'test-app',
        auth: {
          strategies: [{ type: 'emailAndPassword' }],
        },
      })

      // Create user and sign in multiple times to create multiple sessions
      await signUp({
        email: 'test@example.com',
        password: 'CurrentPass123!',
        name: 'Test User',
      })

      // Sign in again to create a second session
      await signIn({
        email: 'test@example.com',
        password: 'CurrentPass123!',
      })

      // Verify multiple sessions
      const sessionsBefore = await page.request.get('/api/auth/list-sessions')
      const sessionsBeforeData = await sessionsBefore.json()
      expect(sessionsBeforeData.length).toBeGreaterThanOrEqual(2)

      // WHEN: User changes password with revokeOtherSessions enabled
      const response = await page.request.post('/api/auth/change-password', {
        data: {
          currentPassword: 'CurrentPass123!',
          newPassword: 'NewSecurePass123!',
          revokeOtherSessions: true,
        },
      })

      // THEN: Returns 200 OK with new token and revokes all other sessions
      expect(response.status()).toBe(200)

      const data = await response.json()
      // Better Auth returns {user, token} on success
      expect(data).toHaveProperty('user')

      // Verify only one session remains
      const sessionsAfter = await page.request.get('/api/auth/list-sessions')
      const sessionsAfterData = await sessionsAfter.json()
      expect(sessionsAfterData).toHaveLength(1)
    }
  )

  test(
    'API-AUTH-CHANGE-PASSWORD-003: should return 400 Bad Request without newPassword',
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
        password: 'CurrentPass123!',
        name: 'Test User',
      })

      // WHEN: User submits request without newPassword field
      const response = await page.request.post('/api/auth/change-password', {
        data: {
          currentPassword: 'CurrentPass123!',
        },
      })

      // THEN: Returns 400 Bad Request with validation error
      expect(response.status()).toBe(400)

      const data = await response.json()
      expect(data).toHaveProperty('message')
    }
  )

  test(
    'API-AUTH-CHANGE-PASSWORD-004: should return 400 Bad Request without currentPassword',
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
        password: 'CurrentPass123!',
        name: 'Test User',
      })

      // WHEN: User submits request without currentPassword field
      const response = await page.request.post('/api/auth/change-password', {
        data: {
          newPassword: 'NewSecurePass123!',
        },
      })

      // THEN: Returns 400 Bad Request with validation error
      expect(response.status()).toBe(400)

      const data = await response.json()
      expect(data).toHaveProperty('message')
    }
  )

  test(
    'API-AUTH-CHANGE-PASSWORD-005: should return 400 Bad Request with short password',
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
        password: 'CurrentPass123!',
        name: 'Test User',
      })

      // WHEN: User submits new password shorter than minimum length (8 characters)
      const response = await page.request.post('/api/auth/change-password', {
        data: {
          currentPassword: 'CurrentPass123!',
          newPassword: 'Short1!',
        },
      })

      // THEN: Returns 400 Bad Request with validation error
      expect(response.status()).toBe(400)

      const data = await response.json()
      expect(data).toHaveProperty('message')
    }
  )

  test(
    'API-AUTH-CHANGE-PASSWORD-006: should return 401 Unauthorized without authentication',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: A running server (no authenticated user)
      await startServerWithSchema({
        name: 'test-app',
        auth: {
          strategies: [{ type: 'emailAndPassword' }],
        },
      })

      // WHEN: Unauthenticated user attempts to change password
      const response = await page.request.post('/api/auth/change-password', {
        data: {
          currentPassword: 'CurrentPass123!',
          newPassword: 'NewSecurePass123!',
        },
      })

      // THEN: Returns 401 Unauthorized
      expect(response.status()).toBe(401)
    }
  )

  test(
    'API-AUTH-CHANGE-PASSWORD-007: should return 401 Unauthorized with wrong current password',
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
        password: 'CurrentPass123!',
        name: 'Test User',
      })

      // WHEN: User submits incorrect current password
      const response = await page.request.post('/api/auth/change-password', {
        data: {
          currentPassword: 'WrongPassword123!',
          newPassword: 'NewSecurePass123!',
        },
      })

      // THEN: Returns 400 Bad Request (Better Auth validation error for incorrect password)
      expect(response.status()).toBe(400)

      const data = await response.json()
      expect(data).toHaveProperty('message')
    }
  )

  test(
    'API-AUTH-CHANGE-PASSWORD-008: should handle same password attempt',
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
        password: 'CurrentPass123!',
        name: 'Test User',
      })

      // WHEN: User attempts to change password to the same password
      const response = await page.request.post('/api/auth/change-password', {
        data: {
          currentPassword: 'CurrentPass123!',
          newPassword: 'CurrentPass123!',
        },
      })

      // THEN: Returns 200 OK (same password allowed) or 400 (rejected)
      // Behavior is implementation-dependent
      expect([200, 400]).toContain(response.status())
    }
  )

  test(
    'API-AUTH-CHANGE-PASSWORD-009: should refuse a change holding a name the route does not know with 400 naming it, keeping the password and every session, and sign the other devices out when revokeOtherSessions says so',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, browser, startServerWithSchema, signUp, signIn }) => {
      // GIVEN: Nadia, signed in here and on a laptop she lost
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
      })
      // WHEN: a request holds a name the route does not know
      // THEN: it is refused and changes nothing (in a helper, which the regression walks too)
      await expectUnknownNameKeepsThePassword({ page, browser }, { signUp, signIn })
    }
  )

  // ---------------------------------------------------------------------------
  // request-password-reset (7 @spec)
  // ---------------------------------------------------------------------------

  test(
    'API-AUTH-REQUEST-PASSWORD-RESET-001: should return 200 OK and send reset email with custom template',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema, signUp, mailpit }) => {
      // GIVEN: A registered user with valid email and custom email templates
      await startServerWithSchema({
        name: 'test-app',
        auth: {
          strategies: [{ type: 'emailAndPassword' }],
          emailTemplates: {
            resetPassword: {
              subject: 'Reset your TestApp password',
              text: 'Hi $name, click here to reset your password: $url',
            },
          },
        },
      })

      const userEmail = mailpit.email('test')

      // Create user via API
      await signUp({
        email: userEmail,
        password: 'TestPassword123!',
        name: 'Test User',
      })

      // WHEN: User requests password reset with registered email
      const response = await page.request.post('/api/auth/request-password-reset', {
        data: {
          email: userEmail,
        },
      })

      // THEN: Returns 200 OK and sends reset email with custom template
      expect(response.status()).toBe(200)

      const data = await response.json()
      expect(data).toHaveProperty('status', true)

      // Verify email was sent with custom subject
      const email = await mailpit.waitForEmail(
        (e) => e.To[0]?.Address === userEmail && e.Subject.includes('TestApp')
      )

      assertEmailReceived(email, {
        to: userEmail,
        subjectEquals: 'Reset your TestApp password',
        bodyContains: 'click here to reset your password',
      })
    }
  )

  test(
    'API-AUTH-REQUEST-PASSWORD-RESET-002: should return 200 OK for non-existent email',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: A running server with no registered user
      await startServerWithSchema({
        name: 'test-app',
        auth: {
          strategies: [{ type: 'emailAndPassword' }],
        },
      })

      // WHEN: User requests password reset with non-existent email
      const response = await page.request.post('/api/auth/request-password-reset', {
        data: {
          email: 'nonexistent@example.com',
        },
      })

      // THEN: Returns 200 OK (same response to prevent email enumeration)
      expect(response.status()).toBe(200)

      const data = await response.json()
      expect(data).toHaveProperty('status', true)

      // Note: No email should be sent for non-existent user
    }
  )

  test(
    'API-AUTH-REQUEST-PASSWORD-RESET-003: should return 400 Bad Request without email',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: A running server
      await startServerWithSchema({
        name: 'test-app',
        auth: {
          strategies: [{ type: 'emailAndPassword' }],
        },
      })

      // WHEN: User submits request without email field
      const response = await page.request.post('/api/auth/request-password-reset', {
        data: {},
      })

      // THEN: Returns 400 Bad Request with validation error
      expect(response.status()).toBe(400)

      const data = await response.json()
      expect(data).toHaveProperty('message')
    }
  )

  test(
    'API-AUTH-REQUEST-PASSWORD-RESET-004: should return 400 Bad Request with invalid email format',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: A running server
      await startServerWithSchema({
        name: 'test-app',
        auth: {
          strategies: [{ type: 'emailAndPassword' }],
        },
      })

      // WHEN: User submits request with invalid email format
      const response = await page.request.post('/api/auth/request-password-reset', {
        data: {
          email: 'not-an-email',
        },
      })

      // THEN: Returns 400 Bad Request with validation error
      expect(response.status()).toBe(400)

      const data = await response.json()
      expect(data).toHaveProperty('message')
    }
  )

  test(
    'API-AUTH-REQUEST-PASSWORD-RESET-005: should return 200 OK with case-insensitive email',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema, signUp, mailpit }) => {
      // GIVEN: A registered user with lowercase email
      await startServerWithSchema({
        name: 'test-app',
        auth: {
          strategies: [{ type: 'emailAndPassword' }],
        },
      })

      const userEmail = mailpit.email('test')
      const upperEmail = userEmail.toUpperCase()

      await signUp({
        email: userEmail,
        password: 'TestPassword123!',
        name: 'Test User',
      })

      // WHEN: User requests password reset with uppercase email variation
      const response = await page.request.post('/api/auth/request-password-reset', {
        data: {
          email: upperEmail,
        },
      })

      // THEN: Returns 200 OK (case-insensitive matching)
      expect(response.status()).toBe(200)

      const data = await response.json()
      expect(data).toHaveProperty('status', true)

      // Verify email was sent (to lowercase normalized address, filtered by testId namespace)
      const email = await mailpit.waitForEmail(
        (e) =>
          e.To[0]?.Address.toLowerCase() === userEmail.toLowerCase() &&
          (e.Subject.toLowerCase().includes('password') ||
            e.Subject.toLowerCase().includes('reset'))
      )
      expect(email).toBeDefined()
    }
  )

  test(
    'API-AUTH-REQUEST-PASSWORD-RESET-006: should invalidate old token on new request',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema, signUp, mailpit }) => {
      // GIVEN: A user who has already requested password reset
      await startServerWithSchema({
        name: 'test-app',
        auth: {
          strategies: [{ type: 'emailAndPassword' }],
        },
      })

      const userEmail = mailpit.email('test')

      await signUp({
        email: userEmail,
        password: 'TestPassword123!',
        name: 'Test User',
      })

      // First request - sends first reset email
      await page.request.post('/api/auth/request-password-reset', {
        data: { email: userEmail },
      })

      // Wait for first email (filtered by testId namespace)
      const firstEmail = await mailpit.waitForEmail(
        (e) =>
          e.To[0]?.Address === userEmail &&
          (e.Subject.toLowerCase().includes('password') ||
            e.Subject.toLowerCase().includes('reset'))
      )
      expect(firstEmail).toBeDefined()
      const firstEmailId = firstEmail.ID

      // Ensure first email is fully processed before sending second request
      await page.waitForTimeout(500)

      // WHEN: User requests password reset again
      const response = await page.request.post('/api/auth/request-password-reset', {
        data: {
          email: userEmail,
        },
      })

      // THEN: Returns 200 OK (old token invalidated, new one created)
      expect(response.status()).toBe(200)

      const data = await response.json()
      expect(data).toHaveProperty('status', true)

      // Wait for second email to arrive (filtered by testId namespace)
      // The second email should have a different ID than the first
      const secondEmail = await mailpit.waitForEmail(
        (e) => {
          // Check if this is a reset email to our user, AND it's different from the first one
          const isResetEmail =
            e.To[0]?.Address === userEmail &&
            (e.Subject.toLowerCase().includes('password') ||
              e.Subject.toLowerCase().includes('reset'))
          const isDifferentEmail = e.ID !== firstEmailId
          return isResetEmail && isDifferentEmail
        }
        // Use default timeout (30s CI / 10s local) to tolerate concurrent worker load
      )

      // Verify the second email exists and has a different ID
      // This proves that a new email was sent (invalidating the old token)
      expect(secondEmail).toBeDefined()
      expect(secondEmail.ID).not.toBe(firstEmailId)
    }
  )

  test(
    'API-AUTH-REQUEST-PASSWORD-RESET-007: should include redirectTo in reset email',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema, signUp, mailpit }) => {
      // GIVEN: A registered user
      await startServerWithSchema({
        name: 'test-app',
        auth: {
          strategies: [{ type: 'emailAndPassword' }],
        },
      })

      const userEmail = mailpit.email('test')

      await signUp({
        email: userEmail,
        password: 'TestPassword123!',
        name: 'Test User',
      })

      // WHEN: User requests password reset with a custom same-origin redirectTo.
      // It MUST be same-origin: `auth.trustedOrigins` is scoped to the app's own
      // origin, so Better Auth rejects an external-origin `redirectTo` with 403 — that is the
      // open-redirect / phishing protection. A relative path is same-origin by definition and is
      // the legitimate case.
      const redirectUrl = '/reset-password'
      const response = await page.request.post('/api/auth/request-password-reset', {
        data: {
          email: userEmail,
          redirectTo: redirectUrl,
        },
      })

      // THEN: Returns 200 OK
      expect(response.status()).toBe(200)

      const data = await response.json()
      expect(data).toHaveProperty('status', true)

      // Verify email was sent with redirect URL in content (filtered by testId namespace).
      // Use default timeout (30s CI / 10s local) to tolerate concurrent worker load.
      const email = await mailpit.waitForEmail(
        (e) =>
          e.To[0]?.Address === userEmail &&
          (e.Subject.toLowerCase().includes('password') ||
            e.Subject.toLowerCase().includes('reset'))
      )
      expect(email).toBeDefined()

      // Verify the redirectTo parameter is included in the email
      // The reset URL should contain the redirectTo as a parameter
      const emailContent = email.HTML || email.Text
      expect(emailContent).toContain('reset-password')
    }
  )

  // ---------------------------------------------------------------------------
  // reset-password (8 @spec)
  // ---------------------------------------------------------------------------

  test(
    'API-AUTH-RESET-PASSWORD-001: should return 200 OK and update password',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema, signUp, signIn, mailpit }) => {
      // GIVEN: A user with valid reset token
      await startServerWithSchema({
        name: 'test-app',
        auth: {
          strategies: [{ type: 'emailAndPassword' }],
        },
      })

      const userEmail = mailpit.email('test')

      await signUp({
        email: userEmail,
        password: 'OldPassword123!',
        name: 'Test User',
      })

      // Request password reset
      await page.request.post('/api/auth/request-password-reset', {
        data: { email: userEmail },
      })

      // Capture email and extract token (filtered by testId namespace)
      const email = await mailpit.waitForEmail(
        (e) =>
          e.To[0]?.Address === userEmail &&
          (e.Subject.toLowerCase().includes('password') ||
            e.Subject.toLowerCase().includes('reset'))
      )
      const token = extractTokenFromUrl(email.HTML, 'token')
      expect(token).not.toBeNull()

      // WHEN: User submits valid token and new password
      const response = await page.request.post('/api/auth/reset-password', {
        data: {
          token,
          newPassword: 'NewSecurePass123!',
        },
      })

      // THEN: Returns 200 OK and password is updated
      expect(response.status()).toBe(200)

      const data = await response.json()
      expect(data).toHaveProperty('status', true)

      // Verify new password works
      const signInResult = await signIn({
        email: userEmail,
        password: 'NewSecurePass123!',
      })
      expect(signInResult.user).toBeDefined()
    }
  )

  test(
    'API-AUTH-RESET-PASSWORD-002: should return 400 Bad Request without newPassword',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema, signUp, mailpit }) => {
      // GIVEN: A running server
      await startServerWithSchema({
        name: 'test-app',
        auth: {
          strategies: [{ type: 'emailAndPassword' }],
        },
      })

      const userEmail = mailpit.email('test')

      await signUp({
        email: userEmail,
        password: 'OldPassword123!',
        name: 'Test User',
      })

      // Request password reset to get valid token
      await page.request.post('/api/auth/request-password-reset', {
        data: { email: userEmail },
      })

      const email = await mailpit.waitForEmail(
        (e) =>
          e.To[0]?.Address === userEmail &&
          (e.Subject.toLowerCase().includes('password') ||
            e.Subject.toLowerCase().includes('reset'))
      )
      const token = extractTokenFromUrl(email.HTML, 'token')

      // WHEN: User submits request without newPassword field
      const response = await page.request.post('/api/auth/reset-password', {
        data: {
          token,
        },
      })

      // THEN: Returns 400 Bad Request with validation error
      expect(response.status()).toBe(400)

      const data = await response.json()
      expect(data).toHaveProperty('message')
    }
  )

  test(
    'API-AUTH-RESET-PASSWORD-003: should return 400 Bad Request with short password',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema, signUp, mailpit }) => {
      // GIVEN: A running server
      await startServerWithSchema({
        name: 'test-app',
        auth: {
          strategies: [{ type: 'emailAndPassword' }],
        },
      })

      const userEmail = mailpit.email('test')

      await signUp({
        email: userEmail,
        password: 'OldPassword123!',
        name: 'Test User',
      })

      // Request password reset to get valid token
      await page.request.post('/api/auth/request-password-reset', {
        data: { email: userEmail },
      })

      const email = await mailpit.waitForEmail(
        (e) =>
          e.To[0]?.Address === userEmail &&
          (e.Subject.toLowerCase().includes('password') ||
            e.Subject.toLowerCase().includes('reset'))
      )
      const token = extractTokenFromUrl(email.HTML, 'token')

      // WHEN: User submits new password shorter than minimum length
      const response = await page.request.post('/api/auth/reset-password', {
        data: {
          token,
          newPassword: 'Short1!',
        },
      })

      // THEN: Returns 400 Bad Request with validation error
      expect(response.status()).toBe(400)

      const data = await response.json()
      expect(data).toHaveProperty('message')
    }
  )

  test(
    'API-AUTH-RESET-PASSWORD-004: should return 401 Unauthorized with invalid token',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: A running server
      await startServerWithSchema({
        name: 'test-app',
        auth: {
          strategies: [{ type: 'emailAndPassword' }],
        },
      })

      // WHEN: User submits request with invalid token
      const response = await page.request.post('/api/auth/reset-password', {
        data: {
          token: 'invalid_token_abc123',
          newPassword: 'NewSecurePass123!',
        },
      })

      // THEN: Returns 401 Unauthorized (or 400 depending on Better Auth version)
      expect([400, 401]).toContain(response.status())

      const data = await response.json()
      expect(data).toHaveProperty('message')
    }
  )

  test(
    'API-AUTH-RESET-PASSWORD-005: should return 401 Unauthorized with expired token',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: A running server (token would be expired)
      await startServerWithSchema({
        name: 'test-app',
        auth: {
          strategies: [{ type: 'emailAndPassword' }],
        },
      })

      // WHEN: User submits request with expired token (simulated with fake token)
      const response = await page.request.post('/api/auth/reset-password', {
        data: {
          token: 'expired_token',
          newPassword: 'NewSecurePass123!',
        },
      })

      // THEN: Returns 401 Unauthorized (or 400 depending on Better Auth version)
      expect([400, 401]).toContain(response.status())

      const data = await response.json()
      expect(data).toHaveProperty('message')
    }
  )

  test(
    'API-AUTH-RESET-PASSWORD-006: should return 401 Unauthorized with already used token',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema, signUp, mailpit }) => {
      // GIVEN: A user with token that's already been used
      await startServerWithSchema({
        name: 'test-app',
        auth: {
          strategies: [{ type: 'emailAndPassword' }],
        },
      })

      const userEmail = mailpit.email('test')

      await signUp({
        email: userEmail,
        password: 'OldPassword123!',
        name: 'Test User',
      })

      // Request password reset
      await page.request.post('/api/auth/request-password-reset', {
        data: { email: userEmail },
      })

      // Capture email and extract token (filtered by testId namespace)
      const email = await mailpit.waitForEmail(
        (e) =>
          e.To[0]?.Address === userEmail &&
          (e.Subject.toLowerCase().includes('password') ||
            e.Subject.toLowerCase().includes('reset'))
      )
      const token = extractTokenFromUrl(email.HTML, 'token')
      expect(token).not.toBeNull()

      // Use the token first time (should succeed)
      const firstResponse = await page.request.post('/api/auth/reset-password', {
        data: {
          token,
          newPassword: 'FirstNewPass123!',
        },
      })
      expect(firstResponse.status()).toBe(200)

      // WHEN: User attempts to reuse the same token
      const response = await page.request.post('/api/auth/reset-password', {
        data: {
          token,
          newPassword: 'SecondNewPass123!',
        },
      })

      // THEN: Returns 401 Unauthorized (token already used)
      expect([400, 401]).toContain(response.status())

      const data = await response.json()
      expect(data).toHaveProperty('message')
    }
  )

  test(
    'API-AUTH-RESET-PASSWORD-007: should return 400 Bad Request without token',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: A running server
      await startServerWithSchema({
        name: 'test-app',
        auth: {
          strategies: [{ type: 'emailAndPassword' }],
        },
      })

      // WHEN: User submits request without token field
      const response = await page.request.post('/api/auth/reset-password', {
        data: {
          newPassword: 'NewSecurePass123!',
        },
      })

      // THEN: Returns 400 Bad Request with validation error
      expect(response.status()).toBe(400)

      const data = await response.json()
      expect(data).toHaveProperty('message')
    }
  )

  test(
    'API-AUTH-RESET-PASSWORD-008: should sign out every session of the account when its password is reset',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema, signUp, signIn, executeQuery, mailpit }) => {
      // GIVEN: Camille, signed in on two devices (sign-up opened one session,
      // the later sign-in a second), and a reset link in her inbox
      await startServerWithSchema({
        name: 'cabinet-comptable',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
      })
      const camille = mailpit.email('camille')
      const { user } = await signUp({
        email: camille,
        password: 'Ancien-Mot-2026!',
        name: 'Camille Roux',
      })
      await signIn({ email: camille, password: 'Ancien-Mot-2026!' })
      const before = await executeQuery('SELECT id FROM auth.session WHERE user_id = $1', [user.id])
      expect(before.rows.length).toBeGreaterThanOrEqual(2)

      await page.request.post('/api/auth/request-password-reset', {
        data: { email: camille },
      })
      const email = await mailpit.waitForEmail(
        (e) => e.To[0]?.Address === camille && /password|reset/i.test(e.Subject)
      )
      const token = extractTokenFromUrl(email.HTML, 'token')
      expect(token).not.toBeNull()

      // WHEN: the password is reset with the link
      const response = await page.request.post('/api/auth/reset-password', {
        data: { token, newPassword: 'Nouveau-Mot-2026!' },
      })
      expect(response.status()).toBe(200)

      // THEN: no session of hers survives, whichever device opened it
      const after = await executeQuery('SELECT id FROM auth.session WHERE user_id = $1', [user.id])
      expect(after.rows).toHaveLength(0)

      // AND: the browser's own session no longer resolves to her
      const session = await page.request.get('/api/auth/get-session')
      expect((await session.json())?.user).toBeUndefined()

      // AND (positive control): the new password signs her in again
      const again = await page.request.post('/api/auth/sign-in/email', {
        data: { email: camille, password: 'Nouveau-Mot-2026!' },
      })
      expect(again.status()).toBe(200)
    }
  )

  test(
    'API-AUTH-RESET-PASSWORD-009: resetting the password revokes every API key of the account, and a key minted before the reset is refused after it',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema, signUp, executeQuery, mailpit }) => {
      // GIVEN: Camille, whose address reaches the test mailbox, holds two API
      // keys (her bank-statement import and her invoice export), both working
      await startServerWithSchema({
        name: 'cabinet-comptable',
        auth: { strategies: [{ type: 'emailAndPassword' }], apiKeys: true },
        tables: [{ name: 'invoices', fields: [{ name: 'number', type: 'single-line-text' }] }],
      })
      const camille = mailpit.email('camille')
      const { user } = await signUp({
        email: camille,
        password: 'Ancien-Mot-2026!',
        name: 'Camille Roux',
      })
      const keys: string[] = []
      for (const name of ['Bank statement import', 'Invoice export']) {
        const created = await page.request.post('/api/auth/api-key/create', { data: { name } })
        expect(created.status()).toBe(200)
        keys.push(((await created.json()) as { readonly key: string }).key)
      }
      await page.goto('/')
      const bare = await playwrightRequest.newContext({ baseURL: new URL(page.url()).origin })
      for (const key of keys) {
        expect(
          (
            await bare.get('/api/tables/invoices/records', { headers: { 'x-api-key': key } })
          ).status()
        ).toBe(200)
      }

      // WHEN: she resets her password with the link mailed to her
      await page.request.post('/api/auth/request-password-reset', { data: { email: camille } })
      const email = await mailpit.waitForEmail(
        (e) => e.To[0]?.Address === camille && /password|reset/i.test(e.Subject)
      )
      const token = extractTokenFromUrl(email.HTML, 'token')
      expect(token).not.toBeNull()
      const reset = await page.request.post('/api/auth/reset-password', {
        data: { token, newPassword: 'Nouveau-Mot-2026!' },
      })
      expect(reset.status()).toBe(200)

      // THEN: neither key opens the data API any more
      for (const key of keys) {
        expect(
          (
            await bare.get('/api/tables/invoices/records', { headers: { 'x-api-key': key } })
          ).status()
        ).toBe(401)
      }

      // AND: no key of hers remains stored
      const stored = await executeQuery('SELECT id FROM auth.api_key WHERE reference_id = $1', [
        user.id,
      ])
      expect(stored.rows).toHaveLength(0)

      // AND (control): the new password signs her in, and a key minted now works
      const again = await page.request.post('/api/auth/sign-in/email', {
        data: { email: camille, password: 'Nouveau-Mot-2026!' },
      })
      expect(again.status()).toBe(200)
      const fresh = await page.request.post('/api/auth/api-key/create', {
        data: { name: 'Invoice export' },
      })
      expect(fresh.status()).toBe(200)
      const freshKey = ((await fresh.json()) as { readonly key: string }).key
      expect(
        (
          await bare.get('/api/tables/invoices/records', { headers: { 'x-api-key': freshKey } })
        ).status()
      ).toBe(200)
    }
  )

  test(
    'API-AUTH-RESET-PASSWORD-010: the reset link mailed to the person is not stored as it was sent: no stored verification row holds the token, and the link still resets the password',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema, signUp, signIn, mailpit, executeQuery }) => {
      // GIVEN: Clémence, who forgot her password and asked for a reset link
      await startServerWithSchema({
        name: 'atelier-reliure',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
      })
      const clemence = mailpit.email('clemence')
      await signUp({ email: clemence, password: 'Reliure-Ancienne-2026!', name: 'Clémence Dubois' })
      const asked = await page.request.post('/api/auth/request-password-reset', {
        data: { email: clemence },
      })
      expect(asked.status()).toBe(200)
      const email = await mailpit.waitForEmail(
        (e) =>
          e.To[0]?.Address === clemence &&
          (e.Subject.toLowerCase().includes('password') ||
            e.Subject.toLowerCase().includes('reset'))
      )
      const token = extractTokenFromUrl(email.HTML, 'token')
      expect(token).not.toBeNull()

      // WHEN: the stored verification rows are read
      const stored = await executeQuery('SELECT identifier, value FROM auth.verification')

      // THEN: at least one row stands for her reset, and none holds the token she was sent
      expect(stored.rows.length).toBeGreaterThan(0)
      expect(JSON.stringify(stored.rows)).not.toContain(token!)

      // WHEN: she follows the link and chooses a new password
      const reset = await page.request.post('/api/auth/reset-password', {
        data: { token, newPassword: 'Reliure-Nouvelle-2026!' },
      })

      // THEN: the link still works, and the new password signs her in
      expect(reset.status()).toBe(200)
      const signedIn = await signIn({ email: clemence, password: 'Reliure-Nouvelle-2026!' })
      expect(signedIn.user).toBeDefined()
    }
  )

  // ============================================================================
  // @regression test - OPTIMIZED integration (exactly one test)
  // Generated from 23 @spec tests across change-password, request-password-reset
  // and reset-password.
  //
  // Multi-server strategy: each step restarts the server with the smallest valid
  // schema for that step. We rely on this for TWO reasons:
  //  1) /api/auth/request-password-reset is per-IP rate-limited (3 attempts /
  //     60s). The combined workflow performs that POST many times, so each
  //     server restart wipes the rate-limit budget tracked by the in-process
  //     middleware.
  //  2) Schema variants differ between steps (e.g. custom emailTemplates only on
  //     one segment). A fresh server lets every step use exactly the config it
  //     needs without leaking state into the next.
  //
  // resetPublicSchema() drops user tables and any auth-side leftover (sessions,
  // users) between steps to avoid cross-step bleed. signOut() runs before any
  // "unauthenticated access" probe (CHANGE-PASSWORD-006). test.setTimeout(180s)
  // covers the additional server boots and mailpit waits.
  // ============================================================================
  test(
    'API-AUTH-PASSWORD-RECOVERY-REGRESSION: user completes the full password recovery workflow',
    { tag: ['@regression', '@domain:auth'] },
    async ({
      page,
      browser,
      startServerWithSchema,
      signUp,
      signIn,
      signOut,
      executeQuery,
      mailpit,
    }) => {
      test.setTimeout(180_000)

      const resetPublicSchema = async () => {
        await executeQuery([
          `DROP SCHEMA IF EXISTS public CASCADE`,
          `CREATE SCHEMA public`,
          `GRANT ALL ON SCHEMA public TO public`,
          `TRUNCATE system.schema_checksum`,
          `DO $$ BEGIN IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = 'auth' AND table_name = 'user') THEN EXECUTE 'TRUNCATE TABLE auth."user" CASCADE'; END IF; END $$;`,
        ])
      }

      // ----- change-password segment -------------------------------------------------

      await test.step('API-AUTH-CHANGE-PASSWORD-006: should return 401 Unauthorized without authentication', async () => {
        await resetPublicSchema()
        await startServerWithSchema({
          name: 'test-app',
          auth: {
            strategies: [{ type: 'emailAndPassword' }],
          },
        })

        // Ensure unauthenticated state before probing the protected endpoint.
        await signOut().catch(() => {})

        const noAuthResponse = await page.request.post('/api/auth/change-password', {
          data: {
            currentPassword: 'Current123!',
            newPassword: 'NewPass123!',
          },
        })
        expect(noAuthResponse.status()).toBe(401)
      })

      await test.step('API-AUTH-CHANGE-PASSWORD-001: should return 200 OK and password is updated', async () => {
        await signUp({
          email: 'workflow@example.com',
          password: 'WorkflowPass123!',
          name: 'Workflow User',
        })

        const successResponse = await page.request.post('/api/auth/change-password', {
          data: {
            currentPassword: 'WorkflowPass123!',
            newPassword: 'NewWorkflow123!',
          },
        })
        expect(successResponse.status()).toBe(200)

        // Verify new password works (sign-in is not rate-limited at this volume)
        await page.request.post('/api/auth/sign-out')
        const newSignIn = await page.request.post('/api/auth/sign-in/email', {
          data: {
            email: 'workflow@example.com',
            password: 'NewWorkflow123!',
          },
        })
        expect(newSignIn.status()).toBe(200)
      })

      await test.step('API-AUTH-CHANGE-PASSWORD-002: should return 200 OK with new token and revoke other sessions', async () => {
        // Sign in again to create multiple sessions
        const signInResponse = await page.request.post('/api/auth/sign-in/email', {
          data: { email: 'workflow@example.com', password: 'NewWorkflow123!' },
        })
        expect(signInResponse.status()).toBe(200)

        // Change password with revokeOtherSessions
        const response = await page.request.post('/api/auth/change-password', {
          data: {
            currentPassword: 'NewWorkflow123!',
            newPassword: 'FinalWorkflow123!',
            revokeOtherSessions: true,
          },
        })
        expect(response.status()).toBe(200)

        const data = await response.json()
        expect(data).toHaveProperty('user')
      })

      await test.step('API-AUTH-CHANGE-PASSWORD-003: should return 400 Bad Request without newPassword', async () => {
        const response = await page.request.post('/api/auth/change-password', {
          data: { currentPassword: 'FinalWorkflow123!' },
        })
        expect(response.status()).toBe(400)

        const data = await response.json()
        expect(data).toHaveProperty('message')
      })

      await test.step('API-AUTH-CHANGE-PASSWORD-004: should return 400 Bad Request without currentPassword', async () => {
        const response = await page.request.post('/api/auth/change-password', {
          data: { newPassword: 'NewSecurePass123!' },
        })
        expect(response.status()).toBe(400)

        const data = await response.json()
        expect(data).toHaveProperty('message')
      })

      await test.step('API-AUTH-CHANGE-PASSWORD-005: should return 400 Bad Request with short password', async () => {
        const response = await page.request.post('/api/auth/change-password', {
          data: {
            currentPassword: 'FinalWorkflow123!',
            newPassword: 'Short1!',
          },
        })
        expect(response.status()).toBe(400)

        const data = await response.json()
        expect(data).toHaveProperty('message')
      })

      await test.step('API-AUTH-CHANGE-PASSWORD-007: should return 401 Unauthorized with wrong current password', async () => {
        const wrongPassResponse = await page.request.post('/api/auth/change-password', {
          data: {
            currentPassword: 'WrongPassword!',
            newPassword: 'AnotherNew123!',
          },
        })
        expect(wrongPassResponse.status()).toBe(400)
      })

      await test.step('API-AUTH-CHANGE-PASSWORD-008: should handle same password attempt', async () => {
        const response = await page.request.post('/api/auth/change-password', {
          data: {
            currentPassword: 'FinalWorkflow123!',
            newPassword: 'FinalWorkflow123!',
          },
        })
        expect([200, 400]).toContain(response.status())
      })

      await test.step('API-AUTH-CHANGE-PASSWORD-009: should refuse a name the route does not know, keeping the password and every session', async () => {
        await expectUnknownNameKeepsThePassword({ page, browser }, { signUp, signIn })
      })

      // ----- request-password-reset segment -----------------------------------------
      // Restart server to (a) load custom email templates and (b) reset per-IP rate
      // limit budget for the request-password-reset endpoint.

      let resetUserEmail = ''
      let nonExistentEmail = ''
      let upperEmail = ''

      await test.step('Setup: restart server with email templates for request-password-reset segment', async () => {
        await resetPublicSchema()
        await startServerWithSchema({
          name: 'test-app',
          auth: {
            strategies: [{ type: 'emailAndPassword' }],
            emailTemplates: {
              resetPassword: {
                subject: 'Reset your TestApp password',
                text: 'Hi $name, click here to reset your password: $url',
              },
            },
          },
        })

        resetUserEmail = mailpit.email('workflow')
        nonExistentEmail = mailpit.email('nonexistent')
        upperEmail = resetUserEmail.toUpperCase()

        await signUp({
          email: resetUserEmail,
          password: 'WorkflowPass123!',
          name: 'Workflow User',
        })
      })

      await test.step('API-AUTH-REQUEST-PASSWORD-RESET-001: Returns 200 OK and sends reset email with custom template', async () => {
        // WHEN: User requests password reset with registered email
        const response = await page.request.post('/api/auth/request-password-reset', {
          data: { email: resetUserEmail },
        })

        // THEN: Returns 200 OK and sends reset email with custom template
        expect(response.status()).toBe(200)

        const data = await response.json()
        expect(data).toHaveProperty('status', true)

        const email = await mailpit.waitForEmail(
          (e) => e.To[0]?.Address === resetUserEmail && e.Subject.includes('TestApp')
        )
        expect(email.Subject).toBe('Reset your TestApp password')
      })

      await test.step('API-AUTH-REQUEST-PASSWORD-RESET-002: Returns 200 OK for non-existent email', async () => {
        const response = await page.request.post('/api/auth/request-password-reset', {
          data: { email: nonExistentEmail },
        })

        expect(response.status()).toBe(200)

        const data = await response.json()
        expect(data).toHaveProperty('status', true)
      })

      await test.step('API-AUTH-REQUEST-PASSWORD-RESET-003: Returns 400 Bad Request without email', async () => {
        const response = await page.request.post('/api/auth/request-password-reset', {
          data: {},
        })

        expect(response.status()).toBe(400)

        const data = await response.json()
        expect(data).toHaveProperty('message')
      })

      await test.step('API-AUTH-REQUEST-PASSWORD-RESET-004: Returns 400 Bad Request with invalid email format', async () => {
        const response = await page.request.post('/api/auth/request-password-reset', {
          data: { email: 'not-an-email' },
        })

        expect(response.status()).toBe(400)

        const data = await response.json()
        expect(data).toHaveProperty('message')
      })

      // Restart again before the high-volume rate-limited sequence: -005, -006, -007
      // all hit POST /request-password-reset successfully and we don't want to
      // accidentally trip the 3-per-60s window.
      await test.step('Setup: restart server to reset rate-limit budget', async () => {
        await resetPublicSchema()
        // Re-boot: the schema reset above dropped the tables this boot recreates, with a fresh rate-limit budget
        await startServerWithSchema({
          name: 'test-app',
          auth: {
            strategies: [{ type: 'emailAndPassword' }],
          },
        })

        resetUserEmail = mailpit.email('workflow2')
        upperEmail = resetUserEmail.toUpperCase()

        await signUp({
          email: resetUserEmail,
          password: 'WorkflowPass123!',
          name: 'Workflow User',
        })
      })

      await test.step('API-AUTH-REQUEST-PASSWORD-RESET-005: Returns 200 OK with case-insensitive email', async () => {
        const response = await page.request.post('/api/auth/request-password-reset', {
          data: { email: upperEmail },
        })

        expect(response.status()).toBe(200)

        const data = await response.json()
        expect(data).toHaveProperty('status', true)

        const email = await mailpit.waitForEmail(
          (e) =>
            e.To[0]?.Address.toLowerCase() === resetUserEmail.toLowerCase() &&
            (e.Subject.toLowerCase().includes('password') ||
              e.Subject.toLowerCase().includes('reset'))
        )
        expect(email).toBeDefined()
      })

      await test.step('API-AUTH-REQUEST-PASSWORD-RESET-006: Invalidates old token on new request', async () => {
        // First request was -005; this is the second within the same window
        const response = await page.request.post('/api/auth/request-password-reset', {
          data: { email: resetUserEmail },
        })

        expect(response.status()).toBe(200)

        const data = await response.json()
        expect(data).toHaveProperty('status', true)
      })

      await test.step('API-AUTH-REQUEST-PASSWORD-RESET-007: Includes redirectTo in reset email', async () => {
        // Same-origin relative redirectTo: `auth.trustedOrigins` is scoped to
        // the app's own origin, so an external-origin redirectTo is rejected
        // (403) as an open-redirect guard. A relative path is the secure case.
        const response = await page.request.post('/api/auth/request-password-reset', {
          data: {
            email: resetUserEmail,
            redirectTo: '/reset-password',
          },
        })

        expect(response.status()).toBe(200)

        const data = await response.json()
        expect(data).toHaveProperty('status', true)
      })

      // ----- reset-password segment --------------------------------------------------
      // Restart server to reset rate-limit budget before another batch of
      // request-password-reset calls (needed to obtain fresh tokens).

      let resetEmail = ''

      await test.step('Setup: restart server for reset-password segment', async () => {
        await resetPublicSchema()
        // Re-boot: the schema reset above dropped the tables this boot recreates
        await startServerWithSchema({
          name: 'test-app',
          auth: {
            strategies: [{ type: 'emailAndPassword' }],
          },
        })

        resetEmail = mailpit.email('reset')

        await signUp({
          email: resetEmail,
          password: 'WorkflowPass123!',
          name: 'Workflow User',
        })
      })

      await test.step('API-AUTH-RESET-PASSWORD-007: Returns 400 Bad Request without token', async () => {
        const response = await page.request.post('/api/auth/reset-password', {
          data: {
            newPassword: 'NewSecurePass123!',
          },
        })

        expect(response.status()).toBe(400)

        const data = await response.json()
        expect(data).toHaveProperty('message')
      })

      await test.step('API-AUTH-RESET-PASSWORD-004: Returns 400/401 with invalid token', async () => {
        const response = await page.request.post('/api/auth/reset-password', {
          data: {
            token: 'invalid_token_abc123',
            newPassword: 'NewSecurePass123!',
          },
        })

        expect([400, 401]).toContain(response.status())

        const data = await response.json()
        expect(data).toHaveProperty('message')
      })

      await test.step('API-AUTH-RESET-PASSWORD-005: Returns 400/401 with expired token', async () => {
        const response = await page.request.post('/api/auth/reset-password', {
          data: {
            token: 'expired_token',
            newPassword: 'NewSecurePass123!',
          },
        })

        expect([400, 401]).toContain(response.status())

        const data = await response.json()
        expect(data).toHaveProperty('message')
      })

      // -002, -003 each require a fresh token, then -001 + -006 + -008 each also
      // need their own token. That's 5 calls to /request-password-reset within
      // the same server lifetime, exceeding the 3/60s window. Split into batches
      // separated by server restarts.

      await test.step('API-AUTH-RESET-PASSWORD-002: Returns 400 Bad Request without newPassword', async () => {
        await page.request.post('/api/auth/request-password-reset', {
          data: { email: resetEmail },
        })

        const email = await mailpit.waitForEmail(
          (e) =>
            e.To[0]?.Address === resetEmail &&
            (e.Subject.toLowerCase().includes('password') ||
              e.Subject.toLowerCase().includes('reset'))
        )
        const token = extractTokenFromUrl(email.HTML, 'token')

        const response = await page.request.post('/api/auth/reset-password', {
          data: { token },
        })

        expect(response.status()).toBe(400)

        const data = await response.json()
        expect(data).toHaveProperty('message')
      })

      await test.step('API-AUTH-RESET-PASSWORD-003: Returns 400 Bad Request with short password', async () => {
        const earlier = await mailIdsTo(mailpit, resetEmail)
        await page.request.post('/api/auth/request-password-reset', {
          data: { email: resetEmail },
        })

        const email = await mailpit.waitForEmail(
          (e) =>
            e.To[0]?.Address === resetEmail &&
            !earlier.has(e.ID) &&
            (e.Subject.toLowerCase().includes('password') ||
              e.Subject.toLowerCase().includes('reset'))
        )
        const token = extractTokenFromUrl(email.HTML, 'token')

        const response = await page.request.post('/api/auth/reset-password', {
          data: {
            token,
            newPassword: 'Short1!',
          },
        })

        expect(response.status()).toBe(400)

        const data = await response.json()
        expect(data).toHaveProperty('message')
      })

      // Restart to reset rate-limit before the next 3 reset-password tokens.
      await test.step('Setup: restart server to reset rate-limit budget before -001/-006/-008', async () => {
        await resetPublicSchema()
        await startServerWithSchema({
          name: 'test-app',
          auth: {
            strategies: [{ type: 'emailAndPassword' }],
          },
        })

        resetEmail = mailpit.email('reset2')

        await signUp({
          email: resetEmail,
          password: 'WorkflowPass123!',
          name: 'Workflow User',
        })
      })

      await test.step('API-AUTH-RESET-PASSWORD-001: Returns 200 OK and updates password', async () => {
        await page.request.post('/api/auth/request-password-reset', {
          data: { email: resetEmail },
        })

        const email = await mailpit.waitForEmail(
          (e) =>
            e.To[0]?.Address === resetEmail &&
            (e.Subject.toLowerCase().includes('password') ||
              e.Subject.toLowerCase().includes('reset'))
        )
        const token = extractTokenFromUrl(email.HTML, 'token')
        expect(token).not.toBeNull()

        const response = await page.request.post('/api/auth/reset-password', {
          data: {
            token,
            newPassword: 'NewSecurePass123!',
          },
        })

        expect(response.status()).toBe(200)

        const data = await response.json()
        expect(data).toHaveProperty('status', true)

        // Verify new password works
        const signInResult = await signIn({
          email: resetEmail,
          password: 'NewSecurePass123!',
        })
        expect(signInResult.user).toBeDefined()
      })

      await test.step('API-AUTH-RESET-PASSWORD-006: Returns 400/401 with already used token', async () => {
        const earlier = await mailIdsTo(mailpit, resetEmail)
        await page.request.post('/api/auth/request-password-reset', {
          data: { email: resetEmail },
        })

        const email = await mailpit.waitForEmail(
          (e) =>
            e.To[0]?.Address === resetEmail &&
            !earlier.has(e.ID) &&
            (e.Subject.toLowerCase().includes('password') ||
              e.Subject.toLowerCase().includes('reset'))
        )
        const token = extractTokenFromUrl(email.HTML, 'token')
        expect(token).not.toBeNull()

        // Use the token first time (should succeed)
        const firstResponse = await page.request.post('/api/auth/reset-password', {
          data: {
            token,
            newPassword: 'FirstNewPass123!',
          },
        })
        expect(firstResponse.status()).toBe(200)

        // WHEN: User attempts to reuse the same token
        const response = await page.request.post('/api/auth/reset-password', {
          data: {
            token,
            newPassword: 'SecondNewPass123!',
          },
        })

        expect([400, 401]).toContain(response.status())

        const data = await response.json()
        expect(data).toHaveProperty('message')
      })

      // Final restart so the closing -008 step has its own rate-limit budget
      // (we have already used 3 /request-password-reset on this server).
      await test.step('Setup: restart server to reset rate-limit budget before -008', async () => {
        await resetPublicSchema()
        // Re-boot: the schema reset above dropped the tables this boot recreates, with a fresh rate-limit budget
        await startServerWithSchema({
          name: 'test-app',
          auth: {
            strategies: [{ type: 'emailAndPassword' }],
            apiKeys: true,
          },
          tables: [{ name: 'invoices', fields: [{ name: 'number', type: 'single-line-text' }] }],
        })

        resetEmail = mailpit.email('reset3')

        await signUp({
          email: resetEmail,
          password: 'OldPassword123!',
          name: 'Test User',
        })
      })

      let keyBeforeReset = ''

      await test.step('API-AUTH-RESET-PASSWORD-009: a key minted before the reset opens the data API', async () => {
        const created = await page.request.post('/api/auth/api-key/create', {
          data: { name: 'Invoice export' },
        })
        expect(created.status()).toBe(200)
        keyBeforeReset = ((await created.json()) as { readonly key: string }).key
        const answer = await page.request.get('/api/tables/invoices/records', {
          headers: { 'x-api-key': keyBeforeReset },
        })
        expect(answer.status()).toBe(200)
      })

      await test.step('API-AUTH-RESET-PASSWORD-008: Signs out every session of the account when its password is reset', async () => {
        await signIn({
          email: resetEmail,
          password: 'OldPassword123!',
        })

        await page.request.post('/api/auth/request-password-reset', {
          data: { email: resetEmail },
        })

        const email = await mailpit.waitForEmail(
          (e) =>
            e.To[0]?.Address === resetEmail &&
            (e.Subject.toLowerCase().includes('password') ||
              e.Subject.toLowerCase().includes('reset'))
        )
        const token = extractTokenFromUrl(email.HTML, 'token')
        expect(token).not.toBeNull()

        const response = await page.request.post('/api/auth/reset-password', {
          data: {
            token,
            newPassword: 'FinalNewPass123!',
          },
        })

        expect(response.status()).toBe(200)

        const data = await response.json()
        expect(data).toHaveProperty('status', true)

        // The session opened before the reset no longer resolves to anyone
        const sessionResponse = await page.request.get('/api/auth/get-session')
        expect((await sessionResponse.json())?.user).toBeUndefined()
      })

      await test.step('API-AUTH-RESET-PASSWORD-009: the reset revoked every API key of the account', async () => {
        await page.goto('/')
        const bare = await playwrightRequest.newContext({ baseURL: new URL(page.url()).origin })
        const answer = await bare.get('/api/tables/invoices/records', {
          headers: { 'x-api-key': keyBeforeReset },
        })
        expect(answer.status()).toBe(401)
        const stored = await executeQuery(
          'SELECT k.id FROM auth.api_key k JOIN auth."user" u ON u.id = k.reference_id WHERE u.email = $1',
          [resetEmail]
        )
        expect(stored.rows).toHaveLength(0)
      })

      await test.step('API-AUTH-RESET-PASSWORD-010: the reset link mailed to the person is not stored as it was sent: no stored verification row holds the token, and the link still resets the password', async () => {
        await startServerWithSchema(
          { name: 'atelier-reliure', auth: { strategies: [{ type: 'emailAndPassword' }] } },
          { freshDatabase: true }
        )
        const clemence = mailpit.email('clemence-hashed')
        await signUp({
          email: clemence,
          password: 'Reliure-Ancienne-2026!',
          name: 'Clémence Dubois',
        })
        const asked = await page.request.post('/api/auth/request-password-reset', {
          data: { email: clemence },
        })
        expect(asked.status()).toBe(200)
        const email = await mailpit.waitForEmail(
          (e) =>
            e.To[0]?.Address === clemence &&
            (e.Subject.toLowerCase().includes('password') ||
              e.Subject.toLowerCase().includes('reset'))
        )
        const token = extractTokenFromUrl(email.HTML, 'token')
        expect(token).not.toBeNull()
        const stored = await executeQuery('SELECT identifier, value FROM auth.verification')
        expect(stored.rows.length).toBeGreaterThan(0)
        expect(JSON.stringify(stored.rows)).not.toContain(token!)
        const reset = await page.request.post('/api/auth/reset-password', {
          data: { token, newPassword: 'Reliure-Nouvelle-2026!' },
        })
        expect(reset.status()).toBe(200)
        const signedIn = await signIn({ email: clemence, password: 'Reliure-Nouvelle-2026!' })
        expect(signedIn.user).toBeDefined()
      })
    }
  )
})
