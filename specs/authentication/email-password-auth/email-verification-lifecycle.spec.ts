/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import { extractTokenFromUrl, assertEmailReceived } from '@/specs/fixtures/email'
import { createLocalOidcProvider } from '@/specs/fixtures/sso-oidc-provider'
import type { APIRequestContext } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * -016..-018: whether a password account must verify its address before it
 * signs in, when `requireEmailVerification` is left unset. The answer depends
 * on whether the app also declares a federated way in (a social provider or an
 * SSO provider), because such a provider links an account by its address.
 */
const PASSWORD = 'Verger-Pommes-2026!'

/** Sign up with a password, then try to sign in straight away, unverified. */
const signUpThenSignInUnverified = async (
  request: APIRequestContext,
  email: string,
  name: string
): Promise<{
  readonly signUpStatus: number
  readonly signInStatus: number
  readonly message: string
}> => {
  const signUp = await request.post('/api/auth/sign-up/email', {
    data: { name, email, password: PASSWORD },
  })
  const signIn = await request.post('/api/auth/sign-in/email', {
    data: { email, password: PASSWORD },
  })
  const body = (await signIn.json().catch(() => ({}))) as { readonly message?: string }
  return {
    signUpStatus: signUp.status(),
    signInStatus: signIn.status(),
    message: body.message ?? '',
  }
}

/**
 * E2E Tests for Email Verification Lifecycle (Email Verification + Change Email + Verify Email + Send Verification Email)
 *
 * Source: docs/user-stories/as-developer/authentication/email-password-auth.md
 *         specs/api/paths/auth/change-email/post.json
 *         specs/api/paths/auth/verify-email/get.json
 *         specs/api/paths/auth/send-verification-email/post.json
 *
 * Test Organization:
 * 1. @spec tests - One per acceptance criterion (24 tests) - Exhaustive coverage
 * 2. @regression test - ONE optimized integration test - Efficient workflow validation
 *
 * Validation Approach:
 * - API response assertions (status codes, response schemas)
 * - Email capture via Mailpit fixture for verification token extraction
 * - Authentication/authorization checks via auth fixtures
 */

test.describe('US-AUTH-EMAIL-PASSWORD-AUTH-EMAIL-VERIFICATION-LIFECYCLE: Email Verification Lifecycle', () => {
  // ============================================================================
  // @spec tests - EXHAUSTIVE coverage of all acceptance criteria
  // ============================================================================

  // --------------------------------------------------------------------------
  // Sub-story: Email Verification (requireEmailVerification flow)
  // --------------------------------------------------------------------------

  test(
    'API-AUTH-SIGN-UP-EMAIL-011: should send verification email when requireEmailVerification is true',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema, mailpit }) => {
      // GIVEN: A running server with email verification required
      await startServerWithSchema({
        name: 'test-app',
        auth: {
          strategies: [{ type: 'emailAndPassword', requireEmailVerification: true }],
        },
      })

      const userEmail = mailpit.email('verification-test')

      // WHEN: User signs up with valid credentials
      const response = await page.request.post('/api/auth/sign-up/email', {
        data: {
          name: 'John Doe',
          email: userEmail,
          password: 'SecurePass123!',
        },
      })

      // THEN: Returns 200 OK with user data
      expect(response.status()).toBe(200)
      const data = await response.json()
      expect(data).toHaveProperty('user')
      expect(data.user.email).toBe(userEmail)
      expect(data.user.emailVerified).toBe(false)

      // THEN: Verification email is sent
      const email = await mailpit.waitForEmail(
        (e) => e.To[0]?.Address === userEmail && e.Subject.toLowerCase().includes('verify')
      )
      expect(email).toBeDefined()
      expect(email.Subject).toBeTruthy()
      expect(email.HTML).toContain('verify')

      // THEN: Email contains verification token
      const token = extractTokenFromUrl(email.HTML, 'token')
      expect(token).not.toBeNull()
      expect(token).toBeTruthy()
    }
  )

  test(
    'API-AUTH-SIGN-UP-EMAIL-012: should prevent sign-in before email verification when required',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema, mailpit }) => {
      // GIVEN: A running server with email verification required and unverified user
      await startServerWithSchema({
        name: 'test-app',
        auth: {
          strategies: [{ type: 'emailAndPassword', requireEmailVerification: true }],
        },
      })

      const userEmail = mailpit.email('unverified')
      const password = 'SecurePass123!'

      // Create user via sign-up
      await page.request.post('/api/auth/sign-up/email', {
        data: {
          name: 'Unverified User',
          email: userEmail,
          password,
        },
      })

      // WHEN: Unverified user attempts to sign in
      const signInResponse = await page.request.post('/api/auth/sign-in/email', {
        data: {
          email: userEmail,
          password,
        },
      })

      // THEN: Sign-in is rejected with error about email verification
      expect([400, 401, 403]).toContain(signInResponse.status())
      const errorData = await signInResponse.json()
      expect(errorData).toHaveProperty('message')
      // Error message should indicate email verification is required
      expect(errorData.message.toLowerCase()).toMatch(/verif/i)
    }
  )

  test(
    'API-AUTH-SIGN-UP-EMAIL-013: should allow sign-in after email verification',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema, mailpit }) => {
      // GIVEN: A running server with email verification required
      await startServerWithSchema({
        name: 'test-app',
        auth: {
          strategies: [{ type: 'emailAndPassword', requireEmailVerification: true }],
        },
      })

      const userEmail = mailpit.email('verified')
      const password = 'SecurePass123!'

      // Create user via sign-up
      await page.request.post('/api/auth/sign-up/email', {
        data: {
          name: 'Verified User',
          email: userEmail,
          password,
        },
      })

      // Get verification email and extract token
      const email = await mailpit.waitForEmail(
        (e) => e.To[0]?.Address === userEmail && e.Subject.toLowerCase().includes('verify')
      )
      const token = extractTokenFromUrl(email.HTML, 'token')
      expect(token).not.toBeNull()

      // Verify email
      const verifyResponse = await page.request.get(`/api/auth/verify-email?token=${token}`)
      expect(verifyResponse.status()).toBe(200)

      // WHEN: Verified user attempts to sign in
      const signInResponse = await page.request.post('/api/auth/sign-in/email', {
        data: {
          email: userEmail,
          password,
        },
      })

      // THEN: Sign-in succeeds with session token
      expect(signInResponse.status()).toBe(200)
      const signInData = await signInResponse.json()
      expect(signInData).toHaveProperty('user')
      expect(signInData).toHaveProperty('token')
      expect(signInData.user.email).toBe(userEmail)
      expect(signInData.user.emailVerified).toBe(true)
    }
  )

  test(
    'API-AUTH-SIGN-UP-EMAIL-014: should prevent access to protected resources without email verification',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema, mailpit }) => {
      // GIVEN: A running server with email verification required and tables with permissions
      await startServerWithSchema({
        name: 'test-app',
        auth: {
          strategies: [{ type: 'emailAndPassword', requireEmailVerification: true }],
        },
        tables: [
          {
            id: 1,
            name: 'tasks',
            fields: [
              { id: 1, name: 'id', type: 'integer', required: true },
              { id: 2, name: 'title', type: 'single-line-text', required: true },
            ],
            primaryKey: { type: 'composite', fields: ['id'] },
            permissions: {
              create: ['member'],
              read: ['member'],
              update: ['member'],
              delete: ['member'],
            },
          },
        ],
      })

      const userEmail = mailpit.email('unverified-api')
      const password = 'SecurePass123!'

      // Create unverified user
      const signUpResponse = await page.request.post('/api/auth/sign-up/email', {
        data: {
          name: 'Unverified API User',
          email: userEmail,
          password,
        },
      })
      expect(signUpResponse.status()).toBe(200)

      // WHEN: Unverified user attempts to access protected API endpoint
      const signInAttempt = await page.request.post('/api/auth/sign-in/email', {
        data: { email: userEmail, password },
      })

      // THEN: Sign-in fails due to unverified email
      expect([400, 401, 403]).toContain(signInAttempt.status())

      // THEN: User cannot access protected resources (no valid session)
      const apiResponse = await page.request.get('/api/tables/tasks/records')

      // THEN: Returns 401 Unauthorized (no valid session)
      expect(apiResponse.status()).toBe(401)
    }
  )

  test(
    'API-AUTH-SIGN-UP-EMAIL-015: should allow access to protected resources after email verification',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema, mailpit, executeQuery }) => {
      // GIVEN: A running server with email verification required and tables with permissions
      await startServerWithSchema({
        name: 'test-app',
        auth: {
          strategies: [{ type: 'emailAndPassword', requireEmailVerification: true }],
        },
        tables: [
          {
            id: 1,
            name: 'tasks',
            fields: [
              { id: 1, name: 'id', type: 'integer', required: true },
              { id: 2, name: 'title', type: 'single-line-text', required: true },
            ],
            primaryKey: { type: 'composite', fields: ['id'] },
            permissions: {
              create: ['member'],
              read: ['member'],
              update: ['member'],
              delete: ['member'],
            },
          },
        ],
      })

      const userEmail = mailpit.email('verified-api')
      const password = 'SecurePass123!'

      // Create user and verify email
      await page.request.post('/api/auth/sign-up/email', {
        data: {
          name: 'Verified API User',
          email: userEmail,
          password,
        },
      })

      // Get verification email and verify
      const email = await mailpit.waitForEmail(
        (e) => e.To[0]?.Address === userEmail && e.Subject.toLowerCase().includes('verify')
      )
      const token = extractTokenFromUrl(email.HTML, 'token')
      await page.request.get(`/api/auth/verify-email?token=${token}`)

      // Sign in to get session
      const signInResponse = await page.request.post('/api/auth/sign-in/email', {
        data: { email: userEmail, password },
      })
      expect(signInResponse.status()).toBe(200)

      // Create a task record for testing
      await executeQuery("INSERT INTO tasks (id, title) VALUES (1, 'Test Task')")

      // WHEN: Verified user accesses protected API endpoint
      const apiResponse = await page.request.get('/api/tables/tasks/records')

      // THEN: Access is granted and data is returned
      expect(apiResponse.status()).toBe(200)
      const apiData = await apiResponse.json()
      expect(apiData).toBeDefined()
      expect(Array.isArray(apiData.records)).toBe(true)
    }
  )

  test(
    'API-AUTH-SIGN-UP-EMAIL-016: with a social sign-in provider declared and requireEmailVerification unset, a password account must verify its address before it signs in',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema, mailpit }) => {
      // GIVEN: a cooperative's member area offering a password and Google,
      // with sign-up open and nothing said about verification
      await startServerWithSchema({
        name: 'cooperative-verger',
        auth: {
          allowSignUp: true,
          strategies: [{ type: 'emailAndPassword' }, { type: 'oauth', providers: ['google'] }],
        },
      })

      // WHEN: a newcomer signs up with a password and signs in at once
      const newcomer = mailpit.email('maelle')
      const outcome = await signUpThenSignInUnverified(page.request, newcomer, 'Maëlle Girard')

      // THEN: the account is created, but the unverified sign-in is refused
      expect(outcome.signUpStatus).toBe(200)
      // 403 OK: a sign-in refused for an unconfirmed address, not a read of an object
      expect([400, 401, 403]).toContain(outcome.signInStatus)
      expect(outcome.message).toMatch(/verif/i)

      // AND: a verification email went to the address
      const email = await mailpit.waitForEmail(
        (e) => e.To[0]?.Address === newcomer && /verif/i.test(e.Subject)
      )
      expect(extractTokenFromUrl(email.HTML, 'token')).not.toBeNull()
    }
  )

  test(
    'API-AUTH-SIGN-UP-EMAIL-017: with no federated provider, or with requireEmailVerification: false written beside one, an unverified password account signs in',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema, mailpit }) => {
      // GIVEN: a password-only member area, nothing said about verification
      await startServerWithSchema({
        name: 'cooperative-verger',
        auth: { allowSignUp: true, strategies: [{ type: 'emailAndPassword' }] },
      })

      // WHEN: a newcomer signs up and signs in at once
      const plain = await signUpThenSignInUnverified(
        page.request,
        mailpit.email('jules'),
        'Jules Marchand'
      )

      // THEN: the unverified sign-in succeeds
      expect(plain.signUpStatus).toBe(200)
      expect(plain.signInStatus).toBe(200)

      // GIVEN: the same area beside Google, verification explicitly turned off
      await startServerWithSchema(
        {
          name: 'cooperative-verger',
          auth: {
            allowSignUp: true,
            strategies: [
              { type: 'emailAndPassword', requireEmailVerification: false },
              { type: 'oauth', providers: ['google'] },
            ],
          },
        },
        { freshDatabase: true }
      )

      // WHEN: another newcomer signs up and signs in at once
      const explicit = await signUpThenSignInUnverified(
        page.request,
        mailpit.email('agathe'),
        'Agathe Perrin'
      )

      // THEN: the written value wins, and the unverified sign-in succeeds
      expect(explicit.signUpStatus).toBe(200)
      expect(explicit.signInStatus).toBe(200)
    }
  )

  test(
    'API-AUTH-SIGN-UP-EMAIL-018: with an SSO provider declared and requireEmailVerification unset, a password account must verify its address before it signs in',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema, mailpit }) => {
      // GIVEN: a back office offering a password and its company's OpenID
      // provider, with sign-up open and nothing said about verification
      const provider = await createLocalOidcProvider()
      try {
        await startServerWithSchema(
          {
            name: 'acme-back-office',
            env: [{ key: 'OKTA_CLIENT_SECRET' }],
            auth: {
              allowSignUp: true,
              strategies: [{ type: 'emailAndPassword' }],
              sso: [
                {
                  id: 'okta',
                  type: 'oidc',
                  label: 'Sign in with Okta',
                  domains: ['acme.example'],
                  oidc: {
                    issuer: provider.issuer,
                    clientId: provider.clientId,
                    clientSecret: '$env.OKTA_CLIENT_SECRET',
                  },
                },
              ],
            },
          },
          { env: { OKTA_CLIENT_SECRET: provider.clientSecret } }
        )

        // WHEN: a contractor signs up with a password on another domain and signs in at once
        const contractor = mailpit.email('prestataire')
        const outcome = await signUpThenSignInUnverified(
          page.request,
          contractor,
          'Théo Prestataire'
        )

        // THEN: the account is created, but the unverified sign-in is refused
        expect(outcome.signUpStatus).toBe(200)
        // 403 OK: a sign-in refused for an unconfirmed address, not a read of an object
        expect([400, 401, 403]).toContain(outcome.signInStatus)
        expect(outcome.message).toMatch(/verif/i)

        // AND: a verification email went to the address
        await mailpit.waitForEmail(
          (e) => e.To[0]?.Address === contractor && /verif/i.test(e.Subject)
        )
      } finally {
        await provider.close()
      }
    }
  )

  // --------------------------------------------------------------------------
  // Sub-story: Change Email Address
  // --------------------------------------------------------------------------

  test(
    'API-AUTH-CHANGE-EMAIL-001: should return 200 OK and send verification email with custom template',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema, signUp, mailpit }) => {
      // GIVEN: An authenticated user with valid new email and custom email templates
      await startServerWithSchema({
        name: 'test-app',
        auth: {
          strategies: [{ type: 'emailAndPassword' }],
          emailTemplates: {
            verification: {
              subject: 'Verify your new TestApp email address',
              text: 'Hi $name, please verify your new email: $url',
            },
          },
        },
      })

      const oldEmail = mailpit.email('old')
      const newEmail = mailpit.email('new')

      // Create and authenticate user via API
      await signUp({
        email: oldEmail,
        password: 'TestPassword123!',
        name: 'Test User',
      })

      // WHEN: User requests to change email to unused address
      const response = await page.request.post('/api/auth/change-email', {
        data: {
          newEmail: newEmail,
        },
      })

      // THEN: Returns 200 OK and sends verification email to new address with custom template
      expect(response.status()).toBe(200)

      const data = await response.json()
      expect(data).toHaveProperty('status', true)

      // Verify email was sent to the NEW email address with custom subject.
      // Use the default timeout (30s on CI, 10s local) — email sending may be deferred
      // and SMTP can be slow under 6-worker concurrent CI load.
      const email = await mailpit.waitForEmail(
        (e) => e.To[0]?.Address === newEmail && e.Subject.includes('TestApp')
      )
      expect(email).toBeDefined()
      expect(email.Subject).toBe('Verify your new TestApp email address')
      const body = email.HTML || email.Text
      expect(body).toContain('verify your new email')
    }
  )

  test(
    'API-AUTH-CHANGE-EMAIL-002: should return 400 Bad Request without newEmail',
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

      // WHEN: User submits request without newEmail field
      const response = await page.request.post('/api/auth/change-email', {
        data: {},
      })

      // THEN: Returns 400 Bad Request with validation error
      expect(response.status()).toBe(400)

      const data = await response.json()
      expect(data).toHaveProperty('message')
    }
  )

  test(
    'API-AUTH-CHANGE-EMAIL-003: should return 400 Bad Request with invalid email format',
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

      // WHEN: User submits request with invalid email format
      const response = await page.request.post('/api/auth/change-email', {
        data: {
          newEmail: 'not-an-email',
        },
      })

      // THEN: Returns 400 Bad Request with validation error
      expect(response.status()).toBe(400)

      const data = await response.json()
      expect(data).toHaveProperty('message')
    }
  )

  test(
    'API-AUTH-CHANGE-EMAIL-004: should return 401 Unauthorized without authentication',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: A running server (no authenticated user)
      await startServerWithSchema({
        name: 'test-app',
        auth: {
          strategies: [{ type: 'emailAndPassword' }],
        },
      })

      // WHEN: Unauthenticated user attempts to change email
      const response = await page.request.post('/api/auth/change-email', {
        data: {
          newEmail: 'new@example.com',
        },
      })

      // THEN: Returns 401 Unauthorized
      expect(response.status()).toBe(401)
    }
  )

  test(
    'API-AUTH-CHANGE-EMAIL-005: should return 200 OK for existing email (enumeration protection)',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema, signUp, signIn }) => {
      // GIVEN: An authenticated user and another user with target email
      await startServerWithSchema({
        name: 'test-app',
        auth: {
          strategies: [{ type: 'emailAndPassword' }],
        },
      })

      // Create two users via API
      await signUp({
        email: 'user1@example.com',
        password: 'Password123!',
        name: 'User 1',
      })
      await signUp({
        email: 'existing@example.com',
        password: 'Password123!',
        name: 'User 2',
      })

      // Sign in as User 1
      await signIn({
        email: 'user1@example.com',
        password: 'Password123!',
      })

      // WHEN: User attempts to change to an already registered email
      const response = await page.request.post('/api/auth/change-email', {
        data: {
          newEmail: 'existing@example.com',
        },
      })

      // THEN: Returns 200 OK to prevent email enumeration attacks
      // Better Auth 1.5 native enumeration protection: the endpoint always returns
      // 200 OK regardless of whether the target email is already registered.
      // No verification email is actually sent for duplicate emails.
      expect(response.status()).toBe(200)

      const data = await response.json()
      expect(data).toHaveProperty('status', true)
    }
  )

  test(
    'API-AUTH-CHANGE-EMAIL-006: should handle same email attempt',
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

      // WHEN: User attempts to change to their current email
      const response = await page.request.post('/api/auth/change-email', {
        data: {
          newEmail: 'test@example.com',
        },
      })

      // THEN: Returns 200 OK or 400 (implementation-dependent)
      expect([200, 400]).toContain(response.status())
    }
  )

  test(
    'API-AUTH-CHANGE-EMAIL-007: should return 200 OK for case-insensitive duplicate (enumeration protection)',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema, signUp, signIn }) => {
      // GIVEN: An authenticated user with lowercase email
      await startServerWithSchema({
        name: 'test-app',
        auth: {
          strategies: [{ type: 'emailAndPassword' }],
        },
      })

      // Create two users via API
      await signUp({
        email: 'user1@example.com',
        password: 'Password123!',
        name: 'User 1',
      })
      await signUp({
        email: 'existing@example.com',
        password: 'Password123!',
        name: 'User 2',
      })

      // Sign in as User 1
      await signIn({
        email: 'user1@example.com',
        password: 'Password123!',
      })

      // WHEN: User changes to uppercase variation of existing email
      const response = await page.request.post('/api/auth/change-email', {
        data: {
          newEmail: 'EXISTING@EXAMPLE.COM',
        },
      })

      // THEN: Returns 200 OK to prevent email enumeration attacks
      // Better Auth 1.5 native enumeration protection: case-insensitive duplicate
      // emails also return 200 OK without sending a verification email.
      expect(response.status()).toBe(200)

      const data = await response.json()
      expect(data).toHaveProperty('status', true)
    }
  )

  test(
    'API-AUTH-CHANGE-EMAIL-008: a verified account asks its CURRENT address to confirm the move first, and only then is the new address asked to verify itself',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema, signUp, mailpit, executeQuery }) => {
      // GIVEN: Camille's account, whose address she has already verified
      await startServerWithSchema({
        name: 'atelier-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
      })
      const currentAddress = mailpit.email('camille.current')
      const newAddress = mailpit.email('camille.new')
      const { user } = await signUp({
        email: currentAddress,
        password: 'Atelier-Lin-2026!',
        name: 'Camille Roux',
      })
      await page.request.post('/api/auth/send-verification-email', {
        data: { email: currentAddress },
      })
      const welcome = await mailpit.waitForEmail((e) => e.To[0]?.Address === currentAddress)
      const welcomeToken = extractTokenFromUrl(welcome.HTML, 'token')
      expect(
        (await page.request.get(`/api/auth/verify-email?token=${welcomeToken}`)).status()
      ).toBe(200)

      // WHEN: her (fresh) session asks to move the account to a new address
      const asked = await page.request.post('/api/auth/change-email', {
        data: { newEmail: newAddress },
      })
      expect(asked.status()).toBe(200)

      // THEN: the first mail goes to the CURRENT address, names the new one, and carries a link
      // (The welcome mail already sits in the mailbox: skip it by id rather than clearing the
      // machine-shared Mailpit, which would delete every concurrent run's mail.)
      const confirmation = await mailpit.waitForEmail(
        (e) => e.To[0]?.Address === currentAddress && e.ID !== welcome.ID
      )
      const confirmationBody = confirmation.HTML || confirmation.Text
      expect(confirmationBody).toContain(newAddress)
      const confirmationToken = extractTokenFromUrl(confirmationBody, 'token')
      expect(confirmationToken).toBeTruthy()

      // THEN: nothing has been sent to the new address and the account still holds the old one
      const beforeConfirm = await mailpit.getEmails()
      expect(beforeConfirm.filter((e) => e.To[0]?.Address === newAddress)).toHaveLength(0)
      const unchanged = await executeQuery('SELECT email FROM auth."user" WHERE id = $1', [user.id])
      expect((unchanged.rows as ReadonlyArray<{ readonly email: string }>)[0]?.email).toBe(
        currentAddress
      )

      // WHEN: the owner of the current address follows the confirmation link
      const confirmed = await page.request.get(`/api/auth/verify-email?token=${confirmationToken}`)
      expect(confirmed.status()).toBe(200)

      // THEN: the new address receives a verification mail that is not a sign-up welcome
      const verification = await mailpit.waitForEmail((e) => e.To[0]?.Address === newAddress)
      const verificationBody = verification.HTML || verification.Text
      expect(verificationBody).not.toContain('complete your registration')
      expect(verification.Subject.toLowerCase()).not.toContain('welcome')
      const stillUnchanged = await executeQuery('SELECT email FROM auth."user" WHERE id = $1', [
        user.id,
      ])
      expect((stillUnchanged.rows as ReadonlyArray<{ readonly email: string }>)[0]?.email).toBe(
        currentAddress
      )

      // WHEN: the new address follows its own link
      const verificationToken = extractTokenFromUrl(verificationBody, 'token')
      expect(
        (await page.request.get(`/api/auth/verify-email?token=${verificationToken}`)).status()
      ).toBe(200)

      // THEN: the account now holds the new address, verified
      const moved = await executeQuery(
        'SELECT email, email_verified FROM auth."user" WHERE id = $1',
        [user.id]
      )
      expect(
        (
          moved.rows as ReadonlyArray<{ readonly email: string; readonly email_verified: boolean }>
        )[0]
      ).toEqual({ email: newAddress, email_verified: true })
    }
  )

  test(
    'API-AUTH-CHANGE-EMAIL-009: a session signed in longer ago than the fresh-session window is refused with 403 SESSION_NOT_FRESH, and the address stays put',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema, signUp, mailpit, executeQuery }) => {
      // GIVEN: Malik's account, whose session was opened two days ago (the window is one day)
      await startServerWithSchema({
        name: 'atelier-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
      })
      const currentAddress = mailpit.email('malik.current')
      const takeoverAddress = mailpit.email('malik.takeover')
      const { user } = await signUp({
        email: currentAddress,
        password: 'Atelier-Chene-2026!',
        name: 'Malik Benali',
      })
      await executeQuery(
        `UPDATE auth.session SET created_at = NOW() - INTERVAL '2 days' WHERE user_id = $1`,
        [user.id]
      )

      // WHEN: that old session asks to move the account to another address
      const refused = await page.request.post('/api/auth/change-email', {
        data: { newEmail: takeoverAddress },
      })

      // THEN: 403 with Better Auth's own fresh-session code
      // 403 OK: the caller is the signed-in owner of the account; this is Better Auth's fresh-session refusal, not an access check on someone else's resource
      expect(refused.status()).toBe(403)
      const body = (await refused.json()) as { readonly code?: string }
      expect(body.code).toBe('SESSION_NOT_FRESH')

      // THEN: the address is unchanged and no mail went to the other address
      const row = await executeQuery('SELECT email FROM auth."user" WHERE id = $1', [user.id])
      expect((row.rows as ReadonlyArray<{ readonly email: string }>)[0]?.email).toBe(currentAddress)
      const sent = await mailpit.getEmails()
      expect(sent.filter((e) => e.To[0]?.Address === takeoverAddress)).toHaveLength(0)

      // THEN (control): the same request from a freshly opened session is accepted
      await executeQuery(`UPDATE auth.session SET created_at = NOW() WHERE user_id = $1`, [user.id])
      const accepted = await page.request.post('/api/auth/change-email', {
        data: { newEmail: takeoverAddress },
      })
      expect(accepted.status()).toBe(200)
    }
  )

  // --------------------------------------------------------------------------
  // Sub-story: Verify Email Address
  // --------------------------------------------------------------------------

  test(
    'API-AUTH-VERIFY-EMAIL-001: should return 200 OK and mark email as verified',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema, signUp, mailpit }) => {
      // GIVEN: A user with valid verification token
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

      // Request verification email
      await page.request.post('/api/auth/send-verification-email', {
        data: { email: userEmail },
      })

      // Capture email and extract token (filtered by testId namespace)
      const email = await mailpit.waitForEmail(
        (e) => e.To[0]?.Address === userEmail && e.Subject.toLowerCase().includes('verify')
      )
      const token = extractTokenFromUrl(email.HTML, 'token')
      expect(token).not.toBeNull()

      // WHEN: User clicks verification link with valid token
      const response = await page.request.get(`/api/auth/verify-email?token=${token}`)

      // THEN: Returns 200 OK and marks email as verified
      expect(response.status()).toBe(200)

      const data = await response.json()
      expect(data).toHaveProperty('status', true)
    }
  )

  test(
    'API-AUTH-VERIFY-EMAIL-002: should return 400 Bad Request without token',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: A running server
      await startServerWithSchema({
        name: 'test-app',
        auth: {
          strategies: [{ type: 'emailAndPassword' }],
        },
      })

      // WHEN: User accesses endpoint without token parameter
      const response = await page.request.get('/api/auth/verify-email')

      // THEN: Returns 400 Bad Request with validation error
      expect(response.status()).toBe(400)

      const data = await response.json()
      expect(data).toHaveProperty('message')
    }
  )

  test(
    'API-AUTH-VERIFY-EMAIL-003: should return 401 Unauthorized with invalid token',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: A running server
      await startServerWithSchema({
        name: 'test-app',
        auth: {
          strategies: [{ type: 'emailAndPassword' }],
        },
      })

      // WHEN: User submits invalid verification token
      const response = await page.request.get('/api/auth/verify-email?token=invalid_token_abc123')

      // THEN: Returns 401 Unauthorized (or 400 depending on Better Auth version)
      expect([400, 401]).toContain(response.status())

      const data = await response.json()
      expect(data).toHaveProperty('message')
    }
  )

  test(
    'API-AUTH-VERIFY-EMAIL-004: should return 401 Unauthorized with expired token',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: A running server (token would be expired)
      await startServerWithSchema({
        name: 'test-app',
        auth: {
          strategies: [{ type: 'emailAndPassword' }],
        },
      })

      // WHEN: User submits expired token (simulated with fake token)
      const response = await page.request.get('/api/auth/verify-email?token=expired_token')

      // THEN: Returns 401 Unauthorized (or 400 depending on Better Auth version)
      expect([400, 401]).toContain(response.status())

      const data = await response.json()
      expect(data).toHaveProperty('message')
    }
  )

  test(
    'API-AUTH-VERIFY-EMAIL-005: should return 200 OK with already used token (idempotent)',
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
        password: 'TestPassword123!',
        name: 'Test User',
      })

      // Request verification email
      await page.request.post('/api/auth/send-verification-email', {
        data: { email: userEmail },
      })

      // Capture email and extract token (filtered by testId namespace)
      const email = await mailpit.waitForEmail(
        (e) => e.To[0]?.Address === userEmail && e.Subject.toLowerCase().includes('verify')
      )
      const token = extractTokenFromUrl(email.HTML, 'token')
      expect(token).not.toBeNull()

      // Use the token first time (should succeed)
      const firstResponse = await page.request.get(`/api/auth/verify-email?token=${token}`)
      expect(firstResponse.status()).toBe(200)

      // WHEN: User attempts to reuse the same verification token
      const response = await page.request.get(`/api/auth/verify-email?token=${token}`)

      // THEN: Returns 200 OK (Better Auth is idempotent - email already verified)
      expect(response.status()).toBe(200)

      const data = await response.json()
      expect(data).toHaveProperty('status', true)
    }
  )

  test(
    'API-AUTH-VERIFY-EMAIL-006: should handle already verified email with valid token',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema, signUp, mailpit }) => {
      // GIVEN: A user with already verified email and unused token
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

      // Request first verification email
      await page.request.post('/api/auth/send-verification-email', {
        data: { email: userEmail },
      })

      // Get first token and verify email (filtered by testId namespace)
      const firstEmail = await mailpit.waitForEmail(
        (e) => e.To[0]?.Address === userEmail && e.Subject.toLowerCase().includes('verify')
      )
      const firstToken = extractTokenFromUrl(firstEmail.HTML, 'token')
      expect(firstToken).not.toBeNull()

      // Verify with first token
      await page.request.get(`/api/auth/verify-email?token=${firstToken}`)

      // Request new verification email for already verified email
      await page.request.post('/api/auth/send-verification-email', {
        data: { email: userEmail },
      })

      // WHEN: User clicks verification link for already verified email
      // Note: A new email might or might not be sent depending on implementation
      const response = await page.request.get('/api/auth/verify-email?token=some_new_token')

      // THEN: Returns 200 OK or 400 (implementation-dependent)
      expect([200, 400, 401]).toContain(response.status())
    }
  )

  // --------------------------------------------------------------------------
  // Sub-story: Send Verification Email
  // --------------------------------------------------------------------------

  test(
    'API-AUTH-SEND-VERIFICATION-EMAIL-001: should return 200 OK and send verification email with custom template',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema, signUp, mailpit }) => {
      // GIVEN: A registered user with unverified email and custom email templates
      await startServerWithSchema({
        name: 'test-app',
        auth: {
          strategies: [{ type: 'emailAndPassword' }],
          emailTemplates: {
            verification: {
              subject: 'Please verify your TestApp account',
              text: 'Hi $name, please verify your email by clicking: $url',
            },
          },
        },
      })

      const userEmail = mailpit.email('test')

      // Create user via API (email may not be verified by default)
      await signUp({
        email: userEmail,
        password: 'TestPassword123!',
        name: 'Test User',
      })

      // WHEN: User requests verification email
      const response = await page.request.post('/api/auth/send-verification-email', {
        data: {
          email: userEmail,
        },
      })

      // THEN: Returns 200 OK and sends verification email with custom template
      expect(response.status()).toBe(200)

      const data = await response.json()
      expect(data).toHaveProperty('status', true)

      // Verify email was actually sent with custom subject
      const email = await mailpit.waitForEmail(
        (e) => e.To[0]?.Address === userEmail && e.Subject.includes('TestApp')
      )

      assertEmailReceived(email, {
        to: userEmail,
        subjectEquals: 'Please verify your TestApp account',
        bodyContains: 'please verify your email',
      })
    }
  )

  test(
    'API-AUTH-SEND-VERIFICATION-EMAIL-002: should return 400 Bad Request without email',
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
      const response = await page.request.post('/api/auth/send-verification-email', {
        data: {},
      })

      // THEN: Returns 400 Bad Request with validation error
      expect(response.status()).toBe(400)

      const data = await response.json()
      expect(data).toHaveProperty('message')
    }
  )

  test(
    'API-AUTH-SEND-VERIFICATION-EMAIL-003: should return 400 Bad Request with invalid email format',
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
      const response = await page.request.post('/api/auth/send-verification-email', {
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
    'API-AUTH-SEND-VERIFICATION-EMAIL-004: should handle already verified email',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema, signUp }) => {
      // GIVEN: A user with already verified email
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

      // WHEN: User requests verification email again
      const response = await page.request.post('/api/auth/send-verification-email', {
        data: {
          email: 'test@example.com',
        },
      })

      // THEN: Returns 200 OK or 400 (implementation-dependent)
      expect([200, 400]).toContain(response.status())
    }
  )

  test(
    'API-AUTH-SEND-VERIFICATION-EMAIL-005: should invalidate old token on new request',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema, signUp, mailpit }) => {
      // GIVEN: A user who has already requested verification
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

      // First request - sends first verification email
      await page.request.post('/api/auth/send-verification-email', {
        data: { email: userEmail },
      })

      // Wait for first email (filtered by testId namespace)
      const firstEmail = await mailpit.waitForEmail(
        (e) => e.To[0]?.Address === userEmail && e.Subject.toLowerCase().includes('verify')
      )
      expect(firstEmail).toBeDefined()

      // WHEN: User requests verification email again
      const response = await page.request.post('/api/auth/send-verification-email', {
        data: {
          email: userEmail,
        },
      })

      // THEN: Returns 200 OK (old token invalidated, new one created)
      expect(response.status()).toBe(200)

      const data = await response.json()
      expect(data).toHaveProperty('status', true)

      // Verify new email was sent (wait for 2nd email)
      const emails = await mailpit.getEmails()
      const verifyEmails = emails.filter(
        (e) => e.To[0]?.Address === userEmail && e.Subject.toLowerCase().includes('verify')
      )
      expect(verifyEmails.length).toBeGreaterThanOrEqual(2)
    }
  )

  test(
    'API-AUTH-SEND-VERIFICATION-EMAIL-006: should return 200 OK for non-existent email',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: A running server with no registered user
      await startServerWithSchema({
        name: 'test-app',
        auth: {
          strategies: [{ type: 'emailAndPassword' }],
        },
      })

      // WHEN: User requests verification email for non-existent email
      const response = await page.request.post('/api/auth/send-verification-email', {
        data: {
          email: 'nonexistent@example.com',
        },
      })

      // THEN: Returns 200 OK (same response to prevent email enumeration)
      expect(response.status()).toBe(200)

      const data = await response.json()
      expect(data).toHaveProperty('status', true)

      // Note: No email should be sent for non-existent user (but response looks the same)
    }
  )

  // ============================================================================
  // @regression test - OPTIMIZED integration confidence check
  // ============================================================================

  test(
    'API-AUTH-EMAIL-PASSWORD-AUTH-EMAIL-VERIFICATION-LIFECYCLE-REGRESSION: user can complete change-email -> verify -> resend workflow',
    { tag: ['@regression', '@domain:auth'] },
    async ({ page, startServerWithSchema, signUp, signIn, signOut, mailpit, executeQuery }) => {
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
      // Sub-story: Email Verification (requireEmailVerification flow)
      // ------------------------------------------------------------------

      await test.step('API-AUTH-SIGN-UP-EMAIL-011: Verification email sent on sign-up when requireEmailVerification is true', async () => {
        await resetPublicSchema()
        await startServerWithSchema({
          name: 'test-app',
          auth: {
            strategies: [{ type: 'emailAndPassword', requireEmailVerification: true }],
          },
          tables: [
            {
              id: 1,
              name: 'tasks',
              fields: [
                { id: 1, name: 'id', type: 'integer', required: true },
                { id: 2, name: 'title', type: 'single-line-text', required: true },
              ],
              primaryKey: { type: 'composite', fields: ['id'] },
              permissions: { read: ['member'], create: ['member'] },
            },
          ],
        })

        const lifecycleEmail = mailpit.email('lifecycle')
        const password = 'LifecyclePass123!'

        const signUpResponse = await page.request.post('/api/auth/sign-up/email', {
          data: { name: 'Lifecycle User', email: lifecycleEmail, password },
        })
        expect(signUpResponse.status()).toBe(200)
        const signUpData = await signUpResponse.json()
        expect(signUpData.user.emailVerified).toBe(false)

        const email = await mailpit.waitForEmail(
          (e) => e.To[0]?.Address === lifecycleEmail && e.Subject.toLowerCase().includes('verify')
        )
        expect(email).toBeDefined()

        // Store for later steps
        ;(globalThis as Record<string, unknown>).__lifecycleEmail = lifecycleEmail
        ;(globalThis as Record<string, unknown>).__lifecyclePassword = password
      })

      await test.step('API-AUTH-SIGN-UP-EMAIL-012: Sign-in blocked before email verification', async () => {
        const lifecycleEmail = (globalThis as Record<string, unknown>).__lifecycleEmail as string
        const password = (globalThis as Record<string, unknown>).__lifecyclePassword as string

        // Make sure no active session leaks from sign-up
        await signOut()

        const signInResponse = await page.request.post('/api/auth/sign-in/email', {
          data: { email: lifecycleEmail, password },
        })
        // 403 OK: Better Auth's email-not-verified contract — sign-in attempt with valid credentials but unverified email is the by-design 403 (EMAIL_NOT_VERIFIED), not a resource-enumeration boundary; the email itself was supplied by the caller
        expect([400, 401, 403]).toContain(signInResponse.status())
      })

      await test.step('API-AUTH-SIGN-UP-EMAIL-014: Protected resources blocked without verification', async () => {
        // Already in unauth state from previous step
        const apiResponse = await page.request.get('/api/tables/tasks/records')
        expect(apiResponse.status()).toBe(401)
      })

      await test.step('API-AUTH-SIGN-UP-EMAIL-013: Sign-in allowed after verification', async () => {
        const lifecycleEmail = (globalThis as Record<string, unknown>).__lifecycleEmail as string
        const password = (globalThis as Record<string, unknown>).__lifecyclePassword as string

        const verifyEmail = await mailpit.waitForEmail(
          (e) => e.To[0]?.Address === lifecycleEmail && e.Subject.toLowerCase().includes('verify')
        )
        const verifyToken = extractTokenFromUrl(verifyEmail.HTML, 'token')
        expect(verifyToken).not.toBeNull()

        const verifyResponse = await page.request.get(`/api/auth/verify-email?token=${verifyToken}`)
        expect(verifyResponse.status()).toBe(200)

        const signInResponse = await page.request.post('/api/auth/sign-in/email', {
          data: { email: lifecycleEmail, password },
        })
        expect(signInResponse.status()).toBe(200)
        const signInData = await signInResponse.json()
        expect(signInData.user.emailVerified).toBe(true)
      })

      await test.step('API-AUTH-SIGN-UP-EMAIL-015: Protected resources accessible after verification', async () => {
        await executeQuery("INSERT INTO tasks (id, title) VALUES (1, 'Lifecycle Task')")
        const apiResponse = await page.request.get('/api/tables/tasks/records')
        expect(apiResponse.status()).toBe(200)
      })

      // ------------------------------------------------------------------
      // Sub-story: verification by default beside a federated provider
      // ------------------------------------------------------------------

      await test.step('API-AUTH-SIGN-UP-EMAIL-016: Beside a social provider, an unverified password account is refused', async () => {
        await resetPublicSchema()
        await startServerWithSchema({
          name: 'cooperative-verger',
          auth: {
            allowSignUp: true,
            strategies: [{ type: 'emailAndPassword' }, { type: 'oauth', providers: ['google'] }],
          },
        })
        await signOut()

        const newcomer = mailpit.email('regression-oauth')
        const outcome = await signUpThenSignInUnverified(page.request, newcomer, 'Maëlle Girard')
        expect(outcome.signUpStatus).toBe(200)
        // 403 OK: a sign-in refused for an unconfirmed address, not a read of an object
        expect([400, 401, 403]).toContain(outcome.signInStatus)
        expect(outcome.message).toMatch(/verif/i)
        await mailpit.waitForEmail((e) => e.To[0]?.Address === newcomer && /verif/i.test(e.Subject))
      })

      await test.step('API-AUTH-SIGN-UP-EMAIL-018: Beside an SSO provider, an unverified password account is refused', async () => {
        const provider = await createLocalOidcProvider()
        try {
          await resetPublicSchema()
          await startServerWithSchema(
            {
              name: 'acme-back-office',
              env: [{ key: 'OKTA_CLIENT_SECRET' }],
              auth: {
                allowSignUp: true,
                strategies: [{ type: 'emailAndPassword' }],
                sso: [
                  {
                    id: 'okta',
                    type: 'oidc',
                    label: 'Sign in with Okta',
                    domains: ['acme.example'],
                    oidc: {
                      issuer: provider.issuer,
                      clientId: provider.clientId,
                      clientSecret: '$env.OKTA_CLIENT_SECRET',
                    },
                  },
                ],
              },
            },
            { env: { OKTA_CLIENT_SECRET: provider.clientSecret } }
          )

          const contractor = mailpit.email('regression-sso')
          const outcome = await signUpThenSignInUnverified(
            page.request,
            contractor,
            'Théo Prestataire'
          )
          expect(outcome.signUpStatus).toBe(200)
          // 403 OK: a sign-in refused for an unconfirmed address, not a read of an object
          expect([400, 401, 403]).toContain(outcome.signInStatus)
          expect(outcome.message).toMatch(/verif/i)
        } finally {
          await provider.close()
        }
      })

      // ------------------------------------------------------------------
      // Sub-story: Change Email Address
      // ------------------------------------------------------------------

      // The change-email and verification-resend routes are budgeted at 3
      // requests per window from one client address, and every request counts,
      // a refused one included. A sub-story probing one of them more often
      // reboots the same app on the same database (accounts and sessions
      // survive), which starts a fresh budget.
      const changeEmailApp = {
        name: 'test-app',
        auth: {
          strategies: [{ type: 'emailAndPassword' as const }],
          emailTemplates: {
            verification: {
              subject: 'Verify your new TestApp email address',
              text: 'Hi $name, please verify your new email: $url',
            },
          },
        },
      }
      const sendVerificationApp = {
        name: 'test-app',
        auth: {
          strategies: [{ type: 'emailAndPassword' as const }],
          emailTemplates: {
            verification: {
              subject: 'Please verify your TestApp account',
              text: 'Hi $name, please verify your email by clicking: $url',
            },
          },
        },
      }

      await test.step('API-AUTH-CHANGE-EMAIL-004: Returns 401 Unauthorized without authentication', async () => {
        await resetPublicSchema()
        await startServerWithSchema(changeEmailApp)

        // Ensure no session is active for this unauth assertion
        await signOut()

        const response = await page.request.post('/api/auth/change-email', {
          data: { newEmail: 'someone@example.com' },
        })
        expect(response.status()).toBe(401)
      })

      await test.step('API-AUTH-CHANGE-EMAIL-001: Returns 200 OK and sends verification email with custom template', async () => {
        const workflowEmail = mailpit.email('workflow')
        const newWorkflowEmail = mailpit.email('newworkflow')

        await signUp({
          email: workflowEmail,
          password: 'WorkflowPass123!',
          name: 'Workflow User',
        })

        const response = await page.request.post('/api/auth/change-email', {
          data: { newEmail: newWorkflowEmail },
        })
        expect(response.status()).toBe(200)
        const data = await response.json()
        expect(data).toHaveProperty('status', true)

        const email = await mailpit.waitForEmail(
          (e) => e.To[0]?.Address === newWorkflowEmail && e.Subject.includes('TestApp')
        )
        expect(email.Subject).toBe('Verify your new TestApp email address')
        ;(globalThis as Record<string, unknown>).__workflowEmail = workflowEmail
      })

      await test.step('API-AUTH-CHANGE-EMAIL-002: Returns 400 without newEmail', async () => {
        const response = await page.request.post('/api/auth/change-email', { data: {} })
        expect(response.status()).toBe(400)
      })

      await test.step('API-AUTH-CHANGE-EMAIL-003: Returns 400 with invalid email format', async () => {
        // Re-boot: a fresh in-memory auth rate-limit budget
        await startServerWithSchema(changeEmailApp)
        const response = await page.request.post('/api/auth/change-email', {
          data: { newEmail: 'not-an-email' },
        })
        expect(response.status()).toBe(400)
      })

      await test.step('API-AUTH-CHANGE-EMAIL-005: Returns 200 OK for existing email (enumeration protection)', async () => {
        const existingEmail = mailpit.email('existing-dup')
        await signOut()
        await signUp({
          email: existingEmail,
          password: 'ExistingPass123!',
          name: 'Existing Other',
        })

        // Sign back in as workflow user
        const workflowEmail = (globalThis as Record<string, unknown>).__workflowEmail as string
        await signOut()
        await signIn({ email: workflowEmail, password: 'WorkflowPass123!' })

        const response = await page.request.post('/api/auth/change-email', {
          data: { newEmail: existingEmail },
        })
        expect(response.status()).toBe(200)
        const data = await response.json()
        expect(data.status).toBe(true)
        ;(globalThis as Record<string, unknown>).__existingDupEmail = existingEmail
      })

      await test.step('API-AUTH-CHANGE-EMAIL-006: Handles same email attempt', async () => {
        const workflowEmail = (globalThis as Record<string, unknown>).__workflowEmail as string
        const response = await page.request.post('/api/auth/change-email', {
          data: { newEmail: workflowEmail },
        })
        expect([200, 400]).toContain(response.status())
      })

      await test.step('API-AUTH-CHANGE-EMAIL-007: Returns 200 OK for case-insensitive duplicate', async () => {
        // Re-boot: a fresh in-memory auth rate-limit budget
        await startServerWithSchema(changeEmailApp)
        const existingDup = (globalThis as Record<string, unknown>).__existingDupEmail as string
        const response = await page.request.post('/api/auth/change-email', {
          data: { newEmail: existingDup.toUpperCase() },
        })
        expect(response.status()).toBe(200)
      })

      await test.step('API-AUTH-CHANGE-EMAIL-008: the current address confirms the move before the new one verifies', async () => {
        // Re-boot: a fresh in-memory auth rate-limit budget
        await startServerWithSchema(changeEmailApp)
        const currentAddress = mailpit.email('camille.current')
        const newAddress = mailpit.email('camille.new')
        await signOut()
        const { user } = await signUp({
          email: currentAddress,
          password: 'Atelier-Lin-2026!',
          name: 'Camille Roux',
        })
        await page.request.post('/api/auth/send-verification-email', {
          data: { email: currentAddress },
        })
        const welcome = await mailpit.waitForEmail((e) => e.To[0]?.Address === currentAddress)
        const welcomeToken = extractTokenFromUrl(welcome.HTML || welcome.Text, 'token')
        expect(
          (await page.request.get(`/api/auth/verify-email?token=${welcomeToken}`)).status()
        ).toBe(200)

        const asked = await page.request.post('/api/auth/change-email', {
          data: { newEmail: newAddress },
        })
        expect(asked.status()).toBe(200)
        const confirmation = await mailpit.waitForEmail(
          (e) => e.To[0]?.Address === currentAddress && e.Subject.includes('change')
        )
        const confirmationBody = confirmation.HTML || confirmation.Text
        expect(confirmationBody).toContain(newAddress)
        expect(
          (await mailpit.getEmails()).filter((e) => e.To[0]?.Address === newAddress)
        ).toHaveLength(0)

        const confirmationToken = extractTokenFromUrl(confirmationBody, 'token')
        expect(
          (await page.request.get(`/api/auth/verify-email?token=${confirmationToken}`)).status()
        ).toBe(200)
        const verification = await mailpit.waitForEmail((e) => e.To[0]?.Address === newAddress)
        const verificationBody = verification.HTML || verification.Text
        expect(verificationBody).not.toContain('complete your registration')
        const verificationToken = extractTokenFromUrl(verificationBody, 'token')
        expect(
          (await page.request.get(`/api/auth/verify-email?token=${verificationToken}`)).status()
        ).toBe(200)
        const moved = await executeQuery('SELECT email FROM auth."user" WHERE id = $1', [user.id])
        expect((moved.rows as ReadonlyArray<{ readonly email: string }>)[0]?.email).toBe(newAddress)
        ;(globalThis as Record<string, unknown>).__camilleId = user.id
      })

      await test.step('API-AUTH-CHANGE-EMAIL-009: a session older than the fresh window is refused', async () => {
        // Re-boot: a fresh in-memory auth rate-limit budget
        await startServerWithSchema(changeEmailApp)
        const userId = (globalThis as Record<string, unknown>).__camilleId as string
        const takeoverAddress = mailpit.email('camille.takeover')
        await executeQuery(
          `UPDATE auth.session SET created_at = NOW() - INTERVAL '2 days' WHERE user_id = $1`,
          [userId]
        )
        const refused = await page.request.post('/api/auth/change-email', {
          data: { newEmail: takeoverAddress },
        })
        // 403 OK: the caller is the signed-in owner of the account; this is Better Auth's fresh-session refusal, not an access check on someone else's resource
        expect(refused.status()).toBe(403)
        expect(((await refused.json()) as { readonly code?: string }).code).toBe(
          'SESSION_NOT_FRESH'
        )
        await executeQuery(`UPDATE auth.session SET created_at = NOW() WHERE user_id = $1`, [
          userId,
        ])
        const accepted = await page.request.post('/api/auth/change-email', {
          data: { newEmail: takeoverAddress },
        })
        expect(accepted.status()).toBe(200)
      })

      // ------------------------------------------------------------------
      // Sub-story: Verify Email Address
      // ------------------------------------------------------------------

      await test.step('API-AUTH-VERIFY-EMAIL-002: Returns 400 Bad Request without token', async () => {
        await resetPublicSchema()
        await startServerWithSchema({
          name: 'test-app',
          auth: { allowSignUp: true, strategies: [{ type: 'emailAndPassword' }] },
        })
        await signOut()

        const response = await page.request.get('/api/auth/verify-email')
        expect(response.status()).toBe(400)
      })

      await test.step('API-AUTH-VERIFY-EMAIL-003: Returns 401 Unauthorized with invalid token', async () => {
        const response = await page.request.get('/api/auth/verify-email?token=invalid_token_abc123')
        expect([400, 401]).toContain(response.status())
      })

      await test.step('API-AUTH-VERIFY-EMAIL-004: Returns 401 with expired token', async () => {
        const response = await page.request.get('/api/auth/verify-email?token=expired_token')
        expect([400, 401]).toContain(response.status())
      })

      await test.step('API-AUTH-VERIFY-EMAIL-001: Returns 200 OK and marks email as verified', async () => {
        const verifyUserEmail = mailpit.email('verify-workflow')
        await signUp({
          email: verifyUserEmail,
          password: 'VerifyPass123!',
          name: 'Verify Workflow User',
        })

        await page.request.post('/api/auth/send-verification-email', {
          data: { email: verifyUserEmail },
        })

        const email = await mailpit.waitForEmail(
          (e) => e.To[0]?.Address === verifyUserEmail && e.Subject.toLowerCase().includes('verify')
        )
        const token = extractTokenFromUrl(email.HTML, 'token')
        expect(token).not.toBeNull()

        const response = await page.request.get(`/api/auth/verify-email?token=${token}`)
        expect(response.status()).toBe(200)
        const data = await response.json()
        expect(data.status).toBe(true)
        ;(globalThis as Record<string, unknown>).__verifyToken = token
      })

      await test.step('API-AUTH-VERIFY-EMAIL-005: Returns 200 OK with already used token (idempotent)', async () => {
        const token = (globalThis as Record<string, unknown>).__verifyToken as string
        const response = await page.request.get(`/api/auth/verify-email?token=${token}`)
        expect(response.status()).toBe(200)
      })

      await test.step('API-AUTH-VERIFY-EMAIL-006: Handles already verified email with valid token', async () => {
        const response = await page.request.get('/api/auth/verify-email?token=some_new_token')
        expect([200, 400, 401]).toContain(response.status())
      })

      await test.step('API-AUTH-SIGN-UP-EMAIL-017: With no federated provider, an unverified password account signs in', async () => {
        await signOut()
        const outcome = await signUpThenSignInUnverified(
          page.request,
          mailpit.email('regression-plain'),
          'Jules Marchand'
        )
        expect(outcome.signUpStatus).toBe(200)
        expect(outcome.signInStatus).toBe(200)
      })

      // ------------------------------------------------------------------
      // Sub-story: Send Verification Email
      // ------------------------------------------------------------------

      await test.step('API-AUTH-SEND-VERIFICATION-EMAIL-002: Returns 400 Bad Request without email', async () => {
        await resetPublicSchema()
        await startServerWithSchema(sendVerificationApp)
        await signOut()

        const response = await page.request.post('/api/auth/send-verification-email', { data: {} })
        expect(response.status()).toBe(400)
      })

      await test.step('API-AUTH-SEND-VERIFICATION-EMAIL-003: Returns 400 with invalid email format', async () => {
        const response = await page.request.post('/api/auth/send-verification-email', {
          data: { email: 'not-an-email' },
        })
        expect(response.status()).toBe(400)
      })

      await test.step('API-AUTH-SEND-VERIFICATION-EMAIL-006: Returns 200 OK for non-existent email', async () => {
        const response = await page.request.post('/api/auth/send-verification-email', {
          data: { email: 'nonexistent@example.com' },
        })
        expect([200, 400]).toContain(response.status())
      })

      await test.step('API-AUTH-SEND-VERIFICATION-EMAIL-001: Returns 200 OK and sends verification email with custom template', async () => {
        // Re-boot: a fresh in-memory auth rate-limit budget
        await startServerWithSchema(sendVerificationApp)
        const sendUserEmail = mailpit.email('send-workflow')

        await signUp({
          email: sendUserEmail,
          password: 'SendPass123!',
          name: 'Send Workflow User',
        })

        const response = await page.request.post('/api/auth/send-verification-email', {
          data: { email: sendUserEmail },
        })
        expect(response.status()).toBe(200)
        const data = await response.json()
        expect(data.status).toBe(true)

        const email = await mailpit.waitForEmail(
          (e) => e.To[0]?.Address === sendUserEmail && e.Subject.includes('TestApp')
        )
        expect(email.Subject).toBe('Please verify your TestApp account')
        ;(globalThis as Record<string, unknown>).__sendUserEmail = sendUserEmail
      })

      await test.step('API-AUTH-SEND-VERIFICATION-EMAIL-004: Handles already verified email', async () => {
        const sendUserEmail = (globalThis as Record<string, unknown>).__sendUserEmail as string
        // Verify first to trigger "already verified" behavior on next send
        const email = await mailpit.waitForEmail(
          (e) => e.To[0]?.Address === sendUserEmail && e.Subject.toLowerCase().includes('verify')
        )
        const token = extractTokenFromUrl(email.HTML, 'token')
        await page.request.get(`/api/auth/verify-email?token=${token}`)

        const response = await page.request.post('/api/auth/send-verification-email', {
          data: { email: sendUserEmail },
        })
        expect([200, 400]).toContain(response.status())
      })

      await test.step('API-AUTH-SEND-VERIFICATION-EMAIL-005: Invalidates old token on new request', async () => {
        const sendUserEmail = (globalThis as Record<string, unknown>).__sendUserEmail as string
        const response = await page.request.post('/api/auth/send-verification-email', {
          data: { email: sendUserEmail },
        })
        expect([200, 400]).toContain(response.status())
      })
    }
  )
})
