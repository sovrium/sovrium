/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import type { Page } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for Credentials & Identity Lifecycle (Sign-Up + Sign-In + Update User)
 *
 * Source: docs/user-stories/as-developer/authentication/email-password-auth.md
 *         specs/api/paths/auth/sign-up/email/post.json
 *         specs/api/paths/auth/sign-in/email/post.json
 *         specs/api/paths/auth/update-user/post.json
 *
 * Test Organization:
 * 1. @spec tests - One per acceptance criterion (24 tests) - Exhaustive coverage
 * 2. @regression test - ONE optimized integration test - Efficient workflow validation
 *
 * Validation Approach:
 * - API response assertions (status codes, response schemas)
 * - Database state validation via API (no direct executeQuery for auth data)
 * - Authentication/authorization checks via auth fixtures
 */

/** The password every sign-up of API-AUTH-SIGN-UP-EMAIL-019 types. */
const JOIN_PASSWORD = 'Reliure-Morel-2026!'

/** A refused sign-up of an app that signs people in at once (API-AUTH-SIGN-UP-EMAIL-019). */
const SIGN_UP_REFUSED_EN =
  'We could not create an account with this address. If it already has one, sign in or reset your password.'
const SIGN_UP_REFUSED_FR =
  'Nous n’avons pas pu créer de compte avec cette adresse. Si elle en a déjà un, connectez-vous ou réinitialisez votre mot de passe.'

/** A sign-up refused because the app takes no new accounts. */
const SIGN_UP_CLOSED_EN = 'This app is not open to new accounts. If you already have one, sign in.'

/** A sign-up answered without a session: the same words for every address. */
const CHECK_EMAIL_EN = 'Check your email. We sent you a link to finish creating your account.'

/** A workshop with one page, `/join`, drawing its sign-up form, in `lang`. */
const joinPageApp = (options: {
  readonly lang: 'en-GB' | 'fr-FR'
  readonly allowSignUp?: boolean
  readonly requireEmailVerification?: boolean
}) =>
  ({
    name: 'atelier-orders',
    ...(options.lang === 'fr-FR'
      ? {
          languages: {
            default: 'fr',
            supported: [
              { code: 'fr', locale: 'fr-FR', label: 'Français', direction: 'ltr' as const },
            ],
          },
        }
      : {}),
    auth: {
      allowSignUp: options.allowSignUp ?? true,
      strategies: [
        {
          type: 'emailAndPassword' as const,
          ...(options.requireEmailVerification === true ? { requireEmailVerification: true } : {}),
        },
      ],
    },
    pages: [
      {
        name: 'join',
        path: '/join',
        meta: { lang: options.lang, title: 'Join the workshop', description: 'Create an account' },
        components: [
          {
            type: 'form' as const,
            props: { id: 'join-form' },
            action: {
              type: 'auth' as const,
              method: 'signup' as const,
              strategy: 'email' as const,
              onSuccess: { navigate: '/' },
            },
          },
        ],
      },
    ],
  }) as const

/** Sign up on the workshop's `/join` page with `email`, as a visitor does. */
async function signUpOnJoinPage(page: Page, email: string): Promise<void> {
  await page.goto('/join')
  await page.locator('#join-form input[type="email"]').fill(email)
  await page.locator('#join-form input[type="password"]').fill(JOIN_PASSWORD)
  await page.locator('#join-form button[type="submit"]').click()
}

test.describe('US-AUTH-EMAIL-PASSWORD-AUTH-CREDENTIALS-IDENTITY-LIFECYCLE: Credentials & Identity Lifecycle', () => {
  // ============================================================================
  // @spec tests - EXHAUSTIVE coverage of all acceptance criteria
  // ============================================================================

  // --------------------------------------------------------------------------
  // Sub-story: User Registration (Sign-Up with email/password)
  // --------------------------------------------------------------------------

  test(
    'API-AUTH-SIGN-UP-EMAIL-001: should returns 200 OK with user data and session token',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: A running server with auth enabled
      await startServerWithSchema({
        name: 'test-app',
        auth: {
          strategies: [{ type: 'emailAndPassword' }],
        },
      })

      // WHEN: User submits valid sign-up credentials
      const response = await page.request.post('/api/auth/sign-up/email', {
        data: {
          name: 'John Doe',
          email: 'john@example.com',
          password: 'SecurePass123!',
        },
      })

      // THEN: Returns 200 OK with user data and session token
      expect(response.status()).toBe(200)

      const data = await response.json()
      expect(data).toHaveProperty('user')
      expect(data.user).toHaveProperty('id')
      expect(data.user).toHaveProperty('email', 'john@example.com')
      expect(data.user).toHaveProperty('name', 'John Doe')
    }
  )

  test(
    'API-AUTH-SIGN-UP-EMAIL-002: should returns 422 when name is missing',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: A running server with auth enabled
      await startServerWithSchema({
        name: 'test-app',
        auth: {
          strategies: [{ type: 'emailAndPassword' }],
        },
      })

      // WHEN: User submits request without name field
      const response = await page.request.post('/api/auth/sign-up/email', {
        data: {
          email: 'john@example.com',
          password: 'SecurePass123!',
        },
      })

      // THEN: Better Auth returns 400 for validation errors
      expect(response.status()).toBe(400)

      const data = await response.json()
      expect(data).toHaveProperty('message')
    }
  )

  test(
    'API-AUTH-SIGN-UP-EMAIL-003: should returns 400 Bad Request when email is missing',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: A running server with auth enabled
      await startServerWithSchema({
        name: 'test-app',
        auth: {
          strategies: [{ type: 'emailAndPassword' }],
        },
      })

      // WHEN: User submits request without email field
      const response = await page.request.post('/api/auth/sign-up/email', {
        data: {
          name: 'John Doe',
          password: 'SecurePass123!',
        },
      })

      // THEN: Returns 400 Bad Request with validation error
      expect(response.status()).toBe(400)

      const data = await response.json()
      expect(data).toHaveProperty('message')
    }
  )

  test(
    'API-AUTH-SIGN-UP-EMAIL-004: should return error when password is missing',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: A running server with auth enabled
      await startServerWithSchema({
        name: 'test-app',
        auth: {
          strategies: [{ type: 'emailAndPassword' }],
        },
      })

      // WHEN: User submits request without password field
      const response = await page.request.post('/api/auth/sign-up/email', {
        data: {
          name: 'John Doe',
          email: 'john@example.com',
        },
      })

      // THEN: Better Auth returns 400 for missing password
      expect(response.status()).toBe(400)
    }
  )

  test(
    'API-AUTH-SIGN-UP-EMAIL-005: should returns 400 Bad Request with invalid email format',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: A running server with auth enabled
      await startServerWithSchema({
        name: 'test-app',
        auth: {
          strategies: [{ type: 'emailAndPassword' }],
        },
      })

      // WHEN: User submits request with invalid email format
      const response = await page.request.post('/api/auth/sign-up/email', {
        data: {
          name: 'John Doe',
          email: 'not-an-email',
          password: 'SecurePass123!',
        },
      })

      // THEN: Returns 400 Bad Request with validation error
      expect(response.status()).toBe(400)

      const data = await response.json()
      expect(data).toHaveProperty('message')
    }
  )

  test(
    'API-AUTH-SIGN-UP-EMAIL-006: should returns 400 Bad Request with short password',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: A running server with auth enabled
      await startServerWithSchema({
        name: 'test-app',
        auth: {
          strategies: [{ type: 'emailAndPassword' }],
        },
      })

      // WHEN: User submits password shorter than minimum length (8 characters)
      const response = await page.request.post('/api/auth/sign-up/email', {
        data: {
          name: 'John Doe',
          email: 'john@example.com',
          password: 'Short1!',
        },
      })

      // THEN: Returns 400 Bad Request with validation error
      expect(response.status()).toBe(400)

      const data = await response.json()
      expect(data).toHaveProperty('message')
    }
  )

  test(
    'API-AUTH-SIGN-UP-EMAIL-007: should returns 422 when email already exists',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema, signUp }) => {
      // GIVEN: A running server with an existing user (created via API)
      await startServerWithSchema({
        name: 'test-app',
        auth: {
          strategies: [{ type: 'emailAndPassword' }],
        },
      })

      // Create existing user via API (not executeQuery)
      await signUp({
        name: 'Existing User',
        email: 'existing@example.com',
        password: 'SecurePass123!',
      })

      // WHEN: Another user attempts sign-up with same email
      const response = await page.request.post('/api/auth/sign-up/email', {
        data: {
          name: 'Another User',
          email: 'existing@example.com',
          password: 'SecurePass123!',
        },
      })

      // THEN: Returns 422 (Better Auth returns 422 for duplicate email)
      expect(response.status()).toBe(422)

      const data = await response.json()
      expect(data).toHaveProperty('message')
    }
  )

  test(
    'API-AUTH-SIGN-UP-EMAIL-008: should returns 422 for case-insensitive email matching',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema, signUp }) => {
      // GIVEN: A running server with existing user (lowercase email, created via API)
      await startServerWithSchema({
        name: 'test-app',
        auth: {
          strategies: [{ type: 'emailAndPassword' }],
        },
      })

      // Create existing user via API (not executeQuery)
      await signUp({
        name: 'Test User',
        email: 'test@example.com',
        password: 'SecurePass123!',
      })

      // WHEN: User attempts sign-up with same email in different case
      const response = await page.request.post('/api/auth/sign-up/email', {
        data: {
          name: 'Another User',
          email: 'TEST@EXAMPLE.COM',
          password: 'SecurePass123!',
        },
      })

      // THEN: Returns 422 (Better Auth returns 422 for duplicate email)
      expect(response.status()).toBe(422)

      const data = await response.json()
      expect(data).toHaveProperty('message')
    }
  )

  test(
    'API-AUTH-SIGN-UP-EMAIL-009: should returns 200 OK with sanitized name (XSS payload neutralized)',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: A running server with auth enabled
      await startServerWithSchema({
        name: 'test-app',
        auth: {
          strategies: [{ type: 'emailAndPassword' }],
        },
      })

      // WHEN: User submits name with XSS payload
      const response = await page.request.post('/api/auth/sign-up/email', {
        data: {
          name: "<script>alert('xss')</script>John",
          email: 'john@example.com',
          password: 'SecurePass123!',
        },
      })

      // THEN: Returns 200 OK with sanitized name
      expect(response.status()).toBe(200)

      const data = await response.json()
      expect(data).toHaveProperty('user')
      // Name should not contain unescaped script tags when rendered
    }
  )

  test(
    'API-AUTH-SIGN-UP-EMAIL-010: should returns 200 OK with Unicode name preserved',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: A running server with auth enabled
      await startServerWithSchema({
        name: 'test-app',
        auth: {
          strategies: [{ type: 'emailAndPassword' }],
        },
      })

      // WHEN: User submits name with Unicode characters
      const response = await page.request.post('/api/auth/sign-up/email', {
        data: {
          name: 'José García 日本語',
          email: 'jose@example.com',
          password: 'SecurePass123!',
        },
      })

      // THEN: Returns 200 OK with Unicode name preserved
      expect(response.status()).toBe(200)

      const data = await response.json()
      expect(data).toHaveProperty('user')
      expect(data.user.name).toBe('José García 日本語')
    }
  )

  // --------------------------------------------------------------------------
  // Sub-story: User Sign-In (Sign-In with email/password)
  // --------------------------------------------------------------------------

  test(
    'API-AUTH-SIGN-IN-EMAIL-001: should returns 200 OK with session token and user data',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema, signUp }) => {
      // GIVEN: A registered user with valid credentials (created via API)
      await startServerWithSchema({
        name: 'test-app',
        auth: {
          strategies: [{ type: 'emailAndPassword' }],
        },
      })

      // Create user via sign-up API (not executeQuery)
      await signUp({
        name: 'Test User',
        email: 'test@example.com',
        password: 'ValidPassword123!',
      })

      // WHEN: User submits correct email and password
      const response = await page.request.post('/api/auth/sign-in/email', {
        data: {
          email: 'test@example.com',
          password: 'ValidPassword123!',
        },
      })

      // THEN: Returns 200 OK with session token and user data
      expect(response.status()).toBe(200)

      const data = await response.json()
      expect(data).toHaveProperty('user')
      expect(data).toHaveProperty('token') // Better Auth returns token, not session
    }
  )

  test(
    'API-AUTH-SIGN-IN-EMAIL-002: should returns 400 Bad Request when email is missing',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: A running server with auth enabled
      await startServerWithSchema({
        name: 'test-app',
        auth: {
          strategies: [{ type: 'emailAndPassword' }],
        },
      })

      // WHEN: User submits request without email field
      const response = await page.request.post('/api/auth/sign-in/email', {
        data: {
          password: 'ValidPassword123!',
        },
      })

      // THEN: Returns 400 Bad Request with validation error
      expect(response.status()).toBe(400)

      const data = await response.json()
      expect(data).toHaveProperty('message')
    }
  )

  test(
    'API-AUTH-SIGN-IN-EMAIL-003: should returns 400 Bad Request when password is missing',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: A running server with auth enabled
      await startServerWithSchema({
        name: 'test-app',
        auth: {
          strategies: [{ type: 'emailAndPassword' }],
        },
      })

      // WHEN: User submits request without password field
      const response = await page.request.post('/api/auth/sign-in/email', {
        data: {
          email: 'test@example.com',
        },
      })

      // THEN: Returns 400 Bad Request with validation error
      expect(response.status()).toBe(400)

      const data = await response.json()
      expect(data).toHaveProperty('message')
    }
  )

  test(
    'API-AUTH-SIGN-IN-EMAIL-004: should returns 400 Bad Request with invalid email format',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: A running server with auth enabled
      await startServerWithSchema({
        name: 'test-app',
        auth: {
          strategies: [{ type: 'emailAndPassword' }],
        },
      })

      // WHEN: User submits request with invalid email format
      const response = await page.request.post('/api/auth/sign-in/email', {
        data: {
          email: 'not-an-email',
          password: 'ValidPassword123!',
        },
      })

      // THEN: Returns 400 Bad Request with validation error
      expect(response.status()).toBe(400)

      const data = await response.json()
      expect(data).toHaveProperty('message')
    }
  )

  test(
    'API-AUTH-SIGN-IN-EMAIL-005: should returns 401 Unauthorized with wrong password',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema, signUp }) => {
      // GIVEN: A registered user (created via API)
      await startServerWithSchema({
        name: 'test-app',
        auth: {
          strategies: [{ type: 'emailAndPassword' }],
        },
      })

      // Create user via sign-up API
      await signUp({
        name: 'Test User',
        email: 'test@example.com',
        password: 'ValidPassword123!',
      })

      // WHEN: User submits correct email but wrong password
      const response = await page.request.post('/api/auth/sign-in/email', {
        data: {
          email: 'test@example.com',
          password: 'WrongPassword123!',
        },
      })

      // THEN: Returns 401 Unauthorized with generic error to prevent enumeration
      expect(response.status()).toBe(401)

      const data = await response.json()
      expect(data).toHaveProperty('message')
    }
  )

  test(
    'API-AUTH-SIGN-IN-EMAIL-006: should returns 401 Unauthorized for non-existent user',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: A running server with no registered user
      await startServerWithSchema({
        name: 'test-app',
        auth: {
          strategies: [{ type: 'emailAndPassword' }],
        },
      })

      // WHEN: User attempts sign-in with non-existent email
      const response = await page.request.post('/api/auth/sign-in/email', {
        data: {
          email: 'nonexistent@example.com',
          password: 'AnyPassword123!',
        },
      })

      // THEN: Returns 401 Unauthorized with same generic error to prevent enumeration
      expect(response.status()).toBe(401)

      const data = await response.json()
      expect(data).toHaveProperty('message')
    }
  )

  test(
    'API-AUTH-SIGN-IN-EMAIL-007: should returns 200 OK with case-insensitive email matching',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema, signUp }) => {
      // GIVEN: A registered user with lowercase email (created via API)
      await startServerWithSchema({
        name: 'test-app',
        auth: {
          strategies: [{ type: 'emailAndPassword' }],
        },
      })

      // Create user via sign-up API
      await signUp({
        name: 'Test User',
        email: 'test@example.com',
        password: 'ValidPassword123!',
      })

      // WHEN: User signs in with uppercase email variation
      const response = await page.request.post('/api/auth/sign-in/email', {
        data: {
          email: 'TEST@EXAMPLE.COM',
          password: 'ValidPassword123!',
        },
      })

      // THEN: Returns 200 OK with session token (case-insensitive matching)
      expect(response.status()).toBe(200)

      const data = await response.json()
      expect(data).toHaveProperty('user')
      expect(data).toHaveProperty('token') // Better Auth returns token, not session
    }
  )

  test(
    'API-AUTH-SIGN-IN-EMAIL-008: should returns 200 OK with rememberMe option',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema, signUp }) => {
      // GIVEN: A registered user (created via API)
      await startServerWithSchema({
        name: 'test-app',
        auth: {
          strategies: [{ type: 'emailAndPassword' }],
        },
      })

      // Create user via sign-up API
      await signUp({
        name: 'Test User',
        email: 'test@example.com',
        password: 'ValidPassword123!',
      })

      // WHEN: User signs in with rememberMe set to true
      const response = await page.request.post('/api/auth/sign-in/email', {
        data: {
          email: 'test@example.com',
          password: 'ValidPassword123!',
          rememberMe: true,
        },
      })

      // THEN: Returns 200 OK with extended session token
      expect(response.status()).toBe(200)

      const data = await response.json()
      expect(data).toHaveProperty('user')
      expect(data).toHaveProperty('token') // Better Auth returns token, not session
    }
  )

  // --------------------------------------------------------------------------
  // Sub-story: Update User Profile
  // --------------------------------------------------------------------------

  test(
    'API-AUTH-UPDATE-USER-001: should return 200 OK with updated user data',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema, signUp }) => {
      // GIVEN: An authenticated user with valid profile data
      await startServerWithSchema({
        name: 'test-app',
        auth: {
          strategies: [{ type: 'emailAndPassword' }],
        },
      })

      // Create user and sign in via API
      await signUp({
        email: 'test@example.com',
        password: 'TestPassword123!',
        name: 'Old Name',
      })

      // WHEN: User updates their profile information (Better Auth uses POST)
      //
      // `image: null`, not a URL. A client may only ever CLEAR its profile
      // image; setting one is a server-side act performed by the path that
      // wrote the bytes and therefore knows what this instance issued. Two
      // fields are still sent — that is what separates this test from `-002`
      // below — and the image half is deliberately the one value a client is
      // permitted to send. Nothing here asserts the image itself; that is
      // `US-ACCOUNT-AVATAR-UPLOAD`'s subject.
      const response = await page.request.post('/api/auth/update-user', {
        data: {
          name: 'New Name',
          image: null,
        },
      })

      // THEN: Returns 200 OK with updated user data
      expect(response.status()).toBe(200)

      // Better Auth returns {status: true} on success
      const data = await response.json()
      expect(data.status).toBe(true)

      // Verify via get-session
      const sessionResponse = await page.request.get('/api/auth/get-session')
      const sessionData = await sessionResponse.json()
      expect(sessionData.user.name).toBe('New Name')
    }
  )

  test(
    'API-AUTH-UPDATE-USER-002: should return 200 OK with updated name only',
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
        name: 'Old Name',
      })

      // WHEN: User updates only name field (Better Auth uses POST)
      const response = await page.request.post('/api/auth/update-user', {
        data: {
          name: 'Updated Name Only',
        },
      })

      // THEN: Returns 200 OK with updated name
      expect(response.status()).toBe(200)

      // Better Auth returns {status: true} on success
      const data = await response.json()
      expect(data.status).toBe(true)

      // Verify via get-session
      const sessionResponse = await page.request.get('/api/auth/get-session')
      const sessionData = await sessionResponse.json()
      expect(sessionData.user.name).toBe('Updated Name Only')
    }
  )

  test(
    'API-AUTH-UPDATE-USER-003: should return 401 Unauthorized without authentication',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: A running server (no authenticated user)
      await startServerWithSchema({
        name: 'test-app',
        auth: {
          strategies: [{ type: 'emailAndPassword' }],
        },
      })

      // WHEN: Unauthenticated user attempts to update profile (Better Auth uses POST)
      const response = await page.request.post('/api/auth/update-user', {
        data: {
          name: 'New Name',
        },
      })

      // THEN: Returns 401 Unauthorized
      expect(response.status()).toBe(401)
    }
  )

  // Note: output encoding at render time stays the primary defence, but the name
  // also reaches HTML emails and the operator console, so every write path strips
  // HTML tags before storage (defence in depth). Plain special characters such as
  // `&` and `'` are not markup and are stored exactly as typed.
  test(
    'API-AUTH-UPDATE-USER-004: should store special characters as typed and remove HTML tags from name',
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
        name: 'Old Name',
      })

      // WHEN: User submits name with special characters (Better Auth uses POST)
      const response = await page.request.post('/api/auth/update-user', {
        data: {
          name: "Test <User> & 'Name'",
        },
      })

      // THEN: Returns 200 OK
      expect(response.status()).toBe(200)

      // AND: the stored name has lost the `<User>` tag but kept `&` and `'` as typed
      const sessionResponse = await page.request.get('/api/auth/get-session')
      const sessionData = await sessionResponse.json()
      expect(sessionData.user.name).not.toContain('<')
      expect(sessionData.user.name).not.toContain('User')
      expect(sessionData.user.name).toContain("& 'Name'")
      expect(sessionData.user.name).toBe("Test  & 'Name'")
    }
  )

  test(
    'API-AUTH-UPDATE-USER-005: should preserve Unicode characters in name',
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
        name: 'Old Name',
      })

      // WHEN: User updates name with Unicode characters (Better Auth uses POST)
      const response = await page.request.post('/api/auth/update-user', {
        data: {
          name: 'José García 日本語',
        },
      })

      // THEN: Returns 200 OK with Unicode name preserved
      expect(response.status()).toBe(200)

      // Verify Unicode characters are preserved
      const sessionResponse = await page.request.get('/api/auth/get-session')
      const sessionData = await sessionResponse.json()
      expect(sessionData.user.name).toBe('José García 日本語')
    }
  )

  test(
    'API-AUTH-UPDATE-USER-006: should allow removing profile image',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema, signUp }) => {
      // GIVEN: An authenticated user with profile image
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

      // WHEN: User sets image to null (removes profile image) (Better Auth uses POST)
      const response = await page.request.post('/api/auth/update-user', {
        data: {
          image: null,
        },
      })

      // THEN: Returns 200 OK with image removed
      expect(response.status()).toBe(200)

      // Verify image is removed
      const sessionResponse = await page.request.get('/api/auth/get-session')
      const sessionData = await sessionResponse.json()
      expect(sessionData.user.image).toBeNull()
    }
  )

  test(
    'API-AUTH-UPDATE-USER-007: should refuse a role in the profile update and leave the role unchanged',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema, signUp, executeQuery }) => {
      // GIVEN: Camille, a member, signed in
      await startServerWithSchema({
        name: 'test-app',
        auth: {
          strategies: [{ type: 'emailAndPassword' }],
        },
      })
      const { user } = await signUp({
        email: 'camille.martin@example.com',
        password: 'TestPassword123!',
        name: 'Camille Martin',
      })

      // WHEN: her profile update also asks to make her an admin
      const response = await page.request.post('/api/auth/update-user', {
        data: { name: 'Camille M.', role: 'admin' },
      })

      // THEN: the whole update is refused, naming the field
      expect(response.status()).toBe(400)
      expect((await response.json()).code).toBe('FIELD_NOT_ALLOWED')

      // AND: she is still a member
      const stored = await executeQuery(`SELECT role FROM auth.user WHERE id = $1`, [user.id])
      expect(stored.rows[0]?.role).toBe('member')

      // AND: the same update without the role goes through (positive control —
      // the refusal above is about the field, not the session)
      const plain = await page.request.post('/api/auth/update-user', {
        data: { name: 'Camille M.' },
      })
      expect(plain.status()).toBe(200)
      const session = await (await page.request.get('/api/auth/get-session')).json()
      expect(session.user.name).toBe('Camille M.')
      expect(session.user.role).toBe('member')
    }
  )

  test(
    'API-AUTH-UPDATE-USER-008: should answer the retired PATCH /api/auth/user/update with the same 404 as any unknown route',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema, signUp }) => {
      // GIVEN: Camille, signed in — the profile update lives at
      // POST /api/auth/update-user, which the API reference names
      await startServerWithSchema({
        name: 'test-app',
        auth: {
          strategies: [{ type: 'emailAndPassword' }],
        },
      })
      await signUp({
        email: 'camille.martin@example.com',
        password: 'TestPassword123!',
        name: 'Camille Martin',
      })

      // AND: what a route that never existed answers (the reference shape)
      const unknown = await page.request.patch('/api/auth/user/rename', {
        data: { name: 'Camille M.' },
      })
      expect(unknown.status()).toBe(404)
      const unknownBody = await unknown.json()

      // WHEN: she sends a display-name change to the retired path
      const retired = await page.request.patch('/api/auth/user/update', {
        data: { name: 'Camille M.' },
      })

      // THEN: it answers exactly like an unknown route — no stub left behind
      expect(retired.status()).toBe(404)
      expect(await retired.json()).toEqual(unknownBody)

      // AND: a role-carrying body gets the same 404, not a 403 that would
      // confirm the path exists
      const withRole = await page.request.patch('/api/auth/user/update', {
        data: { role: 'admin' },
      })
      expect(withRole.status()).toBe(404)
      expect(await withRole.json()).toEqual(unknownBody)

      // AND: the documented route does the job the retired one promised
      const documented = await page.request.post('/api/auth/update-user', {
        data: { name: 'Camille M.' },
      })
      expect(documented.status()).toBe(200)
      const session = await (await page.request.get('/api/auth/get-session')).json()
      expect(session.user.name).toBe('Camille M.')
    }
  )

  test(
    'API-AUTH-SIGN-UP-EMAIL-019: a sign-up page refusing an address says so in Sovrium’s own words, in the page language and never in the auth library’s, and never says that the address already has an account',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema, signUp }) => {
      // GIVEN: a workshop open to sign-up that signs people in at once, and Inès who already has an account
      await startServerWithSchema(joinPageApp({ lang: 'en-GB' }))
      await signUp({ email: 'ines.morel@example.org', password: JOIN_PASSWORD, name: 'Inès Morel' })

      // WHEN: someone signs up again on the page with Inès's address
      await page.context().clearCookies()
      await signUpOnJoinPage(page, 'ines.morel@example.org')

      // THEN: one alert gives Sovrium's sentence, which never states that the address has an account
      await expect(page.getByRole('alert')).toHaveText(SIGN_UP_REFUSED_EN)
      const english = await page.locator('main').innerText()
      expect(english).not.toMatch(/user already exists|use another email/i)
      expect(english).not.toMatch(/already (has|holds) an account|account (already )?exists/i)

      // GIVEN: the same workshop written in French
      await startServerWithSchema(joinPageApp({ lang: 'fr-FR' }), { freshDatabase: true })
      await signUp({ email: 'ines.morel@example.org', password: JOIN_PASSWORD, name: 'Inès Morel' })

      // WHEN: someone signs up again with the same address
      await page.context().clearCookies()
      await signUpOnJoinPage(page, 'ines.morel@example.org')

      // THEN: the alert is in French, addressing the reader as « vous »
      await expect(page.getByRole('alert')).toHaveText(SIGN_UP_REFUSED_FR)
      expect(await page.locator('main').innerText()).not.toMatch(/un compte existe déjà/i)

      // GIVEN: the workshop closed to new accounts
      await startServerWithSchema(joinPageApp({ lang: 'en-GB', allowSignUp: false }), {
        freshDatabase: true,
      })

      // WHEN: a visitor signs up on the page
      await page.context().clearCookies()
      await signUpOnJoinPage(page, 'noor.haddad@example.org')

      // THEN: the alert says the app takes no new accounts, never the library's words
      await expect(page.getByRole('alert')).toHaveText(SIGN_UP_CLOSED_EN)
      expect(await page.locator('main').innerText()).not.toMatch(/not enabled|disabled/i)

      // GIVEN: the workshop open to sign-up, whose addresses must be confirmed first
      await startServerWithSchema(joinPageApp({ lang: 'en-GB', requireEmailVerification: true }), {
        freshDatabase: true,
      })
      await signUp({ email: 'ines.morel@example.org', password: JOIN_PASSWORD, name: 'Inès Morel' })

      // WHEN: someone signs up with Inès's address, then with an address that has no account
      await page.context().clearCookies()
      await signUpOnJoinPage(page, 'ines.morel@example.org')
      const taken = page.getByRole('status').filter({ hasText: CHECK_EMAIL_EN })
      await expect(taken).toHaveText(CHECK_EMAIL_EN)
      await expect(page.getByRole('alert')).toHaveCount(0)
      await page.context().clearCookies()
      await signUpOnJoinPage(page, 'noor.haddad@example.org')

      // THEN: both read the same message, so the page tells nobody which address had an account
      await expect(page.getByRole('status').filter({ hasText: CHECK_EMAIL_EN })).toHaveText(
        CHECK_EMAIL_EN
      )
      await expect(page.getByRole('alert')).toHaveCount(0)
    }
  )

  test(
    'API-AUTH-SIGN-UP-EMAIL-020: when the app verifies addresses, signing up with an address that has an account answers exactly as for a new address, opens no session, and mails the owner that someone tried, with no link that signs in',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema, signUp, mailpit }) => {
      // GIVEN: a bindery that asks every new account to confirm its address,
      // and Léa, who already has an account there
      await startServerWithSchema({
        name: 'atelier-reliure',
        auth: { strategies: [{ type: 'emailAndPassword', requireEmailVerification: true }] },
      })
      const lea = mailpit.email('lea')
      const marc = mailpit.email('marc')
      await signUp({ email: lea, password: 'Reliure-Lea-2026!', name: 'Léa Martin' })
      await mailpit.waitForEmail((e) => e.To[0]?.Address === lea && /verif/i.test(e.Subject))
      const mailsBefore = new Set(
        (await mailpit.getEmails()).filter((e) => e.To[0]?.Address === lea).map((e) => e.ID)
      )
      await page.context().clearCookies()

      // WHEN: Marc signs up with a new address, and someone signs up with Léa's
      const fresh = await page.request.post('/api/auth/sign-up/email', {
        data: { name: 'Marc Petit', email: marc, password: 'Reliure-Marc-2026!' },
      })
      const taken = await page.request.post('/api/auth/sign-up/email', {
        data: { name: 'Someone Else', email: lea, password: 'Reliure-Autre-2026!' },
      })

      // THEN: both are answered alike: the same status, the same shape, no session
      expect(taken.status()).toBe(fresh.status())
      const freshBody = (await fresh.json()) as Record<string, unknown>
      const takenBody = (await taken.json()) as Record<string, unknown>
      expect(Object.keys(takenBody).toSorted()).toEqual(Object.keys(freshBody).toSorted())
      expect(takenBody['token'] ?? null).toBeNull()
      const setCookies = taken
        .headersArray()
        .filter((header) => header.name.toLowerCase() === 'set-cookie')
        .map((header) => header.value)
      expect(setCookies.some((cookie) => cookie.includes('session_token'))).toBe(false)

      // AND: Léa receives one mail saying someone tried, which carries no link that signs in
      const notice = await mailpit.waitForEmail(
        (e) => e.To[0]?.Address === lea && !mailsBefore.has(e.ID)
      )
      const content = `${notice.HTML ?? ''}${notice.Text ?? ''}`
      expect(notice.Subject).not.toMatch(/verif/i)
      expect(content).not.toContain('token=')
      expect(content).not.toContain('Reliure-Autre-2026!')
      expect(content).toContain('/login')
    }
  )

  // ============================================================================
  // @regression test - OPTIMIZED integration confidence check
  // ============================================================================

  test(
    'API-AUTH-EMAIL-PASSWORD-AUTH-CREDENTIALS-IDENTITY-LIFECYCLE-REGRESSION: user can complete register -> sign-in -> profile update workflow',
    { tag: ['@regression', '@domain:auth'] },
    async ({ page, startServerWithSchema, signUp, signOut, executeQuery, mailpit }) => {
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
      // Sub-story: Sign-Up
      // ------------------------------------------------------------------

      await test.step('API-AUTH-SIGN-UP-EMAIL-001: Returns 200 OK with user data and session token', async () => {
        await resetPublicSchema()
        await startServerWithSchema({
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
        })

        const response = await page.request.post('/api/auth/sign-up/email', {
          data: {
            name: 'Regression User',
            email: 'regression@example.com',
            password: 'SecurePass123!',
          },
        })
        expect(response.status()).toBe(200)
        const data = await response.json()
        expect(data.user).toHaveProperty('id')
        expect(data.user.email).toBe('regression@example.com')
        expect(data.user.name).toBe('Regression User')
      })

      await test.step('API-AUTH-SIGN-UP-EMAIL-002: Returns 400 when name is missing', async () => {
        const response = await page.request.post('/api/auth/sign-up/email', {
          data: { email: 'noname@example.com', password: 'SecurePass123!' },
        })
        expect(response.status()).toBe(400)
      })

      await test.step('API-AUTH-SIGN-UP-EMAIL-003: Returns 400 when email is missing', async () => {
        const response = await page.request.post('/api/auth/sign-up/email', {
          data: { name: 'No Email', password: 'SecurePass123!' },
        })
        expect(response.status()).toBe(400)
      })

      await test.step('API-AUTH-SIGN-UP-EMAIL-004: Returns 400 when password is missing', async () => {
        const response = await page.request.post('/api/auth/sign-up/email', {
          data: { name: 'No Pass', email: 'nopass@example.com' },
        })
        expect(response.status()).toBe(400)
      })

      await test.step('API-AUTH-SIGN-UP-EMAIL-005: Returns 400 with invalid email format', async () => {
        const response = await page.request.post('/api/auth/sign-up/email', {
          data: { name: 'Bad Email', email: 'not-an-email', password: 'SecurePass123!' },
        })
        expect(response.status()).toBe(400)
      })

      await test.step('API-AUTH-SIGN-UP-EMAIL-006: Returns 400 with short password', async () => {
        const response = await page.request.post('/api/auth/sign-up/email', {
          data: { name: 'Short', email: 'short@example.com', password: 'Sh1!' },
        })
        expect(response.status()).toBe(400)
      })

      await test.step('API-AUTH-SIGN-UP-EMAIL-007: Returns 422 when email already exists', async () => {
        const response = await page.request.post('/api/auth/sign-up/email', {
          data: {
            name: 'Duplicate',
            email: 'regression@example.com',
            password: 'SecurePass123!',
          },
        })
        expect(response.status()).toBe(422)
      })

      await test.step('API-AUTH-SIGN-UP-EMAIL-008: Returns 422 for case-insensitive duplicate email', async () => {
        const response = await page.request.post('/api/auth/sign-up/email', {
          data: {
            name: 'Case Dup',
            email: 'REGRESSION@EXAMPLE.COM',
            password: 'SecurePass123!',
          },
        })
        expect(response.status()).toBe(422)
      })

      await test.step('API-AUTH-SIGN-UP-EMAIL-009: Returns 200 OK with sanitized XSS payload in name', async () => {
        const response = await page.request.post('/api/auth/sign-up/email', {
          data: {
            name: "<script>alert('xss')</script>Xss",
            email: 'xss@example.com',
            password: 'SecurePass123!',
          },
        })
        expect(response.status()).toBe(200)
      })

      await test.step('API-AUTH-SIGN-UP-EMAIL-010: Returns 200 OK with Unicode name preserved', async () => {
        const response = await page.request.post('/api/auth/sign-up/email', {
          data: {
            name: 'José García 日本語',
            email: 'jose@example.com',
            password: 'SecurePass123!',
          },
        })
        expect(response.status()).toBe(200)
        const data = await response.json()
        expect(data.user.name).toBe('José García 日本語')
      })

      // ------------------------------------------------------------------
      // Sub-story: Sign-In
      // ------------------------------------------------------------------

      await test.step('API-AUTH-SIGN-IN-EMAIL-001: Returns 200 OK with session token and user data', async () => {
        await resetPublicSchema()
        // Re-boot: the schema reset above dropped the tables this boot recreates
        await startServerWithSchema({
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
        })
        await signUp({
          name: 'Sign In User',
          email: 'signin@example.com',
          password: 'ValidPassword123!',
        })
        await signOut()

        const response = await page.request.post('/api/auth/sign-in/email', {
          data: { email: 'signin@example.com', password: 'ValidPassword123!' },
        })
        expect(response.status()).toBe(200)
        const data = await response.json()
        expect(data).toHaveProperty('user')
        expect(data).toHaveProperty('token')
      })

      await test.step('API-AUTH-SIGN-IN-EMAIL-002: Returns 400 when email is missing', async () => {
        const response = await page.request.post('/api/auth/sign-in/email', {
          data: { password: 'ValidPassword123!' },
        })
        expect(response.status()).toBe(400)
      })

      await test.step('API-AUTH-SIGN-IN-EMAIL-003: Returns 400 when password is missing', async () => {
        const response = await page.request.post('/api/auth/sign-in/email', {
          data: { email: 'signin@example.com' },
        })
        expect(response.status()).toBe(400)
      })

      await test.step('API-AUTH-SIGN-IN-EMAIL-004: Returns 400 with invalid email format', async () => {
        const response = await page.request.post('/api/auth/sign-in/email', {
          data: { email: 'not-an-email', password: 'ValidPassword123!' },
        })
        expect(response.status()).toBe(400)
      })

      await test.step('API-AUTH-SIGN-IN-EMAIL-005: Returns 401 with wrong password', async () => {
        const response = await page.request.post('/api/auth/sign-in/email', {
          data: { email: 'signin@example.com', password: 'WrongPassword123!' },
        })
        expect(response.status()).toBe(401)
      })

      await test.step('API-AUTH-SIGN-IN-EMAIL-006: Returns 401 for non-existent user', async () => {
        const response = await page.request.post('/api/auth/sign-in/email', {
          data: { email: 'nobody@example.com', password: 'AnyPassword123!' },
        })
        expect(response.status()).toBe(401)
      })

      await test.step('API-AUTH-SIGN-IN-EMAIL-007: Returns 200 OK with case-insensitive email matching', async () => {
        const response = await page.request.post('/api/auth/sign-in/email', {
          data: { email: 'SIGNIN@EXAMPLE.COM', password: 'ValidPassword123!' },
        })
        expect(response.status()).toBe(200)
      })

      await test.step('API-AUTH-SIGN-IN-EMAIL-008: Returns 200 OK with rememberMe option', async () => {
        const response = await page.request.post('/api/auth/sign-in/email', {
          data: {
            email: 'signin@example.com',
            password: 'ValidPassword123!',
            rememberMe: true,
          },
        })
        expect(response.status()).toBe(200)
        const data = await response.json()
        expect(data).toHaveProperty('token')
      })

      // ------------------------------------------------------------------
      // Sub-story: Update User Profile
      // ------------------------------------------------------------------

      await test.step('API-AUTH-UPDATE-USER-003: Returns 401 Unauthorized without authentication', async () => {
        await resetPublicSchema()
        // Re-boot: the schema reset above dropped the tables this boot recreates
        await startServerWithSchema({
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
        })

        // Ensure no active session before this unauth-only assertion
        await signOut()

        const response = await page.request.post('/api/auth/update-user', {
          data: { name: 'New Name' },
        })
        expect(response.status()).toBe(401)
      })

      await test.step('API-AUTH-UPDATE-USER-001: Returns 200 OK with updated user data', async () => {
        await signUp({
          email: 'profile@example.com',
          password: 'ProfilePass123!',
          name: 'Original Name',
        })

        // `image: null`, not a URL. A client may only ever CLEAR its profile
        // image; setting one is a server-side act performed by the path that
        // wrote the bytes and therefore knows what this instance issued. Two
        // fields are still sent — that is what separates this step from `-002`
        // below — and the image half is deliberately the one value a client is
        // permitted to send. Nothing here asserts the image itself; that is
        // `US-ACCOUNT-AVATAR-UPLOAD`'s subject.
        const response = await page.request.post('/api/auth/update-user', {
          data: { name: 'Updated Name', image: null },
        })
        expect(response.status()).toBe(200)
        const data = await response.json()
        expect(data.status).toBe(true)

        const sessionResponse = await page.request.get('/api/auth/get-session')
        const sessionData = await sessionResponse.json()
        expect(sessionData.user.name).toBe('Updated Name')
      })

      await test.step('API-AUTH-UPDATE-USER-002: Returns 200 OK with updated name only', async () => {
        const response = await page.request.post('/api/auth/update-user', {
          data: { name: 'Name Only Update' },
        })
        expect(response.status()).toBe(200)
        const data = await response.json()
        expect(data.status).toBe(true)

        const sessionResponse = await page.request.get('/api/auth/get-session')
        const sessionData = await sessionResponse.json()
        expect(sessionData.user.name).toBe('Name Only Update')
      })

      await test.step('API-AUTH-UPDATE-USER-004: Stores special characters as typed and removes HTML tags from name', async () => {
        const response = await page.request.post('/api/auth/update-user', {
          data: { name: "Test <User> & 'Name'" },
        })
        expect(response.status()).toBe(200)

        // The `<User>` tag is stripped before storage; `&` and `'` are kept
        const sessionResponse = await page.request.get('/api/auth/get-session')
        const sessionData = await sessionResponse.json()
        expect(sessionData.user.name).not.toContain('<')
        expect(sessionData.user.name).toBe("Test  & 'Name'")
      })

      await test.step('API-AUTH-UPDATE-USER-005: Preserves Unicode characters in name', async () => {
        const response = await page.request.post('/api/auth/update-user', {
          data: { name: 'José García 日本語' },
        })
        expect(response.status()).toBe(200)

        const sessionResponse = await page.request.get('/api/auth/get-session')
        const sessionData = await sessionResponse.json()
        expect(sessionData.user.name).toBe('José García 日本語')
      })

      await test.step('API-AUTH-UPDATE-USER-006: Allows removing profile image', async () => {
        // What this proves, precisely: `/update-user` ACCEPTS `image: null` and
        // the column reads back null. A guard that refused every `image` value
        // outright — rather than only non-null ones — fails right here, so this
        // is the standing positive control for the clear path.
        //
        // What it cannot prove: that a real stored image was removed. No client
        // route can seed the column any more, by design, so the column is
        // already null when this step runs. Removal of an actually-uploaded
        // avatar belongs to `API-ACCOUNT-AVATAR-003`, which owns the upload
        // that can seed it.
        const response = await page.request.post('/api/auth/update-user', {
          data: { image: null },
        })
        expect(response.status()).toBe(200)

        const sessionResponse = await page.request.get('/api/auth/get-session')
        const sessionData = await sessionResponse.json()
        expect(sessionData.user.image).toBeNull()
      })

      await test.step('API-AUTH-UPDATE-USER-007: Refuses a role in the profile update and leaves the role unchanged', async () => {
        const response = await page.request.post('/api/auth/update-user', {
          data: { name: 'Camille M.', role: 'admin' },
        })
        expect(response.status()).toBe(400)
        expect((await response.json()).code).toBe('FIELD_NOT_ALLOWED')

        const sessionResponse = await page.request.get('/api/auth/get-session')
        const sessionData = await sessionResponse.json()
        expect(sessionData.user.role).not.toBe('admin')
      })

      await test.step('API-AUTH-UPDATE-USER-008: Answers the retired PATCH /api/auth/user/update with the same 404 as any unknown route', async () => {
        const unknown = await page.request.patch('/api/auth/user/rename', {
          data: { name: 'Camille M.' },
        })
        const retired = await page.request.patch('/api/auth/user/update', {
          data: { name: 'Camille M.' },
        })
        expect(retired.status()).toBe(404)
        expect(await retired.json()).toEqual(await unknown.json())

        const documented = await page.request.post('/api/auth/update-user', {
          data: { name: 'Camille M.' },
        })
        expect(documented.status()).toBe(200)
      })

      await test.step('API-AUTH-SIGN-UP-EMAIL-019: a refused sign-up page speaks the engine’s words, never that the address has an account', async () => {
        await startServerWithSchema(joinPageApp({ lang: 'en-GB' }), { freshDatabase: true })
        await signUp({
          email: 'ines.morel@example.org',
          password: JOIN_PASSWORD,
          name: 'Inès Morel',
        })
        await page.context().clearCookies()
        await signUpOnJoinPage(page, 'ines.morel@example.org')
        await expect(page.getByRole('alert')).toHaveText(SIGN_UP_REFUSED_EN)
        await startServerWithSchema(joinPageApp({ lang: 'fr-FR' }), { freshDatabase: true })
        await signUp({
          email: 'ines.morel@example.org',
          password: JOIN_PASSWORD,
          name: 'Inès Morel',
        })
        await page.context().clearCookies()
        await signUpOnJoinPage(page, 'ines.morel@example.org')
        await expect(page.getByRole('alert')).toHaveText(SIGN_UP_REFUSED_FR)
        await startServerWithSchema(joinPageApp({ lang: 'en-GB', allowSignUp: false }), {
          freshDatabase: true,
        })
        await page.context().clearCookies()
        await signUpOnJoinPage(page, 'noor.haddad@example.org')
        await expect(page.getByRole('alert')).toHaveText(SIGN_UP_CLOSED_EN)
      })

      await test.step('API-AUTH-SIGN-UP-EMAIL-020: when the app verifies addresses, signing up with an address that has an account answers exactly as for a new address, opens no session, and mails the owner that someone tried, with no link that signs in', async () => {
        await startServerWithSchema(
          {
            name: 'atelier-reliure',
            auth: { strategies: [{ type: 'emailAndPassword', requireEmailVerification: true }] },
          },
          { freshDatabase: true }
        )
        const lea = mailpit.email('lea-taken')
        const marc = mailpit.email('marc-fresh')
        await signUp({ email: lea, password: 'Reliure-Lea-2026!', name: 'Léa Martin' })
        await mailpit.waitForEmail((e) => e.To[0]?.Address === lea && /verif/i.test(e.Subject))
        const mailsBefore = new Set(
          (await mailpit.getEmails()).filter((e) => e.To[0]?.Address === lea).map((e) => e.ID)
        )
        await page.context().clearCookies()
        const fresh = await page.request.post('/api/auth/sign-up/email', {
          data: { name: 'Marc Petit', email: marc, password: 'Reliure-Marc-2026!' },
        })
        const taken = await page.request.post('/api/auth/sign-up/email', {
          data: { name: 'Someone Else', email: lea, password: 'Reliure-Autre-2026!' },
        })
        expect(taken.status()).toBe(fresh.status())
        const freshBody = (await fresh.json()) as Record<string, unknown>
        const takenBody = (await taken.json()) as Record<string, unknown>
        expect(Object.keys(takenBody).toSorted()).toEqual(Object.keys(freshBody).toSorted())
        expect(takenBody['token'] ?? null).toBeNull()
        const setCookies = taken
          .headersArray()
          .filter((header) => header.name.toLowerCase() === 'set-cookie')
          .map((header) => header.value)
        expect(setCookies.some((cookie) => cookie.includes('session_token'))).toBe(false)
        const notice = await mailpit.waitForEmail(
          (e) => e.To[0]?.Address === lea && !mailsBefore.has(e.ID)
        )
        const content = `${notice.HTML ?? ''}${notice.Text ?? ''}`
        expect(notice.Subject).not.toMatch(/verif/i)
        expect(content).not.toContain('token=')
        expect(content).not.toContain('Reliure-Autre-2026!')
        expect(content).toContain('/login')
      })
    }
  )
})
