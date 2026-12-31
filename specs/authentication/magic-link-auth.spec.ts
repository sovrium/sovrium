/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { createHash } from 'node:crypto'
import { test, expect } from '@/specs/fixtures'
import type { AppEncoded } from '@/domain/models/app'
import type { ExecuteQueryFn } from '@/specs/fixtures/types'
import type { Page } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for Magic Link Authentication
 *
 * Source: src/domain/models/app/auth/methods/magic-link.ts
 *
 * Test Organization:
 * 1. @spec tests - One per acceptance criterion (10 tests) - Exhaustive coverage
 * 2. @regression test - ONE optimized integration workflow - Multi-server segments
 */

test.describe('US-AUTH-MAGIC-LINK-AUTH: Magic Link Authentication', () => {
  // ============================================================================
  // @spec tests - EXHAUSTIVE coverage of all acceptance criteria
  // ============================================================================

  test(
    'API-AUTH-MAGIC-LINK-SEND-001: should send magic link email to registered user with custom template',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema, signUp, mailpit }) => {
      // GIVEN: Application with magic link authentication enabled and custom email templates
      await startServerWithSchema({
        name: 'test-app',
        auth: {
          strategies: [{ type: 'magicLink' }, { type: 'emailAndPassword' }],
          emailTemplates: {
            magicLink: {
              subject: 'Sign in to TestApp with magic link',
              text: 'Hi $name, click here to sign in: $url',
            },
          },
        },
      })

      const userEmail = mailpit.email('test')

      // Register user first
      await signUp({
        name: 'Test User',
        email: userEmail,
        password: 'ValidPassword123!',
      })

      // WHEN: User requests magic link
      const response = await page.request.post('/api/auth/sign-in/magic-link', {
        data: {
          email: userEmail,
          callbackUrl: '/dashboard',
        },
      })

      // THEN: Returns 200 OK
      expect(response.status()).toBe(200)

      const data = await response.json()
      expect(data).toHaveProperty('status')
      expect(data.status).toBe(true)

      // THEN: Magic link email is sent with custom template
      const email = await mailpit.waitForEmail(
        (e) => e.To[0]?.Address === userEmail && e.Subject.includes('TestApp'),
        { timeout: 30_000 }
      )
      expect(email).toBeDefined()
      expect(email.Subject).toBe('Sign in to TestApp with magic link')
      const body = email.HTML || email.Text
      expect(body).toContain('click here to sign in')
    }
  )

  test(
    'API-AUTH-MAGIC-LINK-SEND-002: should send magic link to unregistered user for signup',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema, mailpit }) => {
      // GIVEN: Application with magic link authentication enabled
      await startServerWithSchema({
        name: 'test-app',
        auth: {
          strategies: [{ type: 'magicLink' }],
        },
      })

      const newUserEmail = mailpit.email('newuser')

      // WHEN: New user requests magic link
      const response = await page.request.post('/api/auth/sign-in/magic-link', {
        data: {
          email: newUserEmail,
          callbackUrl: '/dashboard',
        },
      })

      // THEN: Returns 200 OK (no user enumeration)
      expect(response.status()).toBe(200)

      const data = await response.json()
      expect(data).toHaveProperty('status')
      expect(data.status).toBe(true)

      // THEN: Magic link email is sent for signup
      const email = await mailpit.waitForEmail((e) => e.To[0]?.Address === newUserEmail, {
        timeout: 30_000,
      })
      expect(email).toBeDefined()
    }
  )

  test(
    'API-AUTH-MAGIC-LINK-SEND-003: should return 400 when email is missing',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: Application with magic link enabled
      await startServerWithSchema({
        name: 'test-app',
        auth: {
          strategies: [{ type: 'magicLink' }],
        },
      })

      // WHEN: User submits request without email
      const response = await page.request.post('/api/auth/sign-in/magic-link', {
        data: {
          callbackUrl: '/dashboard',
        },
      })

      // THEN: Returns 400 Bad Request with validation error
      expect(response.status()).toBe(400)

      const data = await response.json()
      expect(data).toHaveProperty('message')
    }
  )

  test(
    'API-AUTH-MAGIC-LINK-SEND-004: should return 400 with invalid email format',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: Application with magic link enabled
      await startServerWithSchema({
        name: 'test-app',
        auth: {
          strategies: [{ type: 'magicLink' }],
        },
      })

      // WHEN: User submits request with invalid email
      const response = await page.request.post('/api/auth/sign-in/magic-link', {
        data: {
          email: 'not-an-email',
          callbackUrl: '/dashboard',
        },
      })

      // THEN: Returns 400 Bad Request with validation error
      expect(response.status()).toBe(400)

      const data = await response.json()
      expect(data).toHaveProperty('message')
    }
  )

  test(
    'API-AUTH-MAGIC-LINK-SEND-005: should return 400 when magic link not enabled',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: Application without magic link authentication
      await startServerWithSchema({
        name: 'test-app',
        auth: {
          strategies: [{ type: 'emailAndPassword' }],
          // No magic-link method
        },
      })

      // WHEN: User requests magic link
      const response = await page.request.post('/api/auth/sign-in/magic-link', {
        data: {
          email: 'test@example.com',
          callbackUrl: '/dashboard',
        },
      })

      // THEN: Returns 400 Bad Request or 404 Not Found
      expect([400, 404]).toContain(response.status())
    }
  )

  test(
    'API-AUTH-MAGIC-LINK-VERIFY-001: should authenticate user with valid magic link token',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema, signUp, mailpit }) => {
      // GIVEN: Application with magic link enabled and user with sent magic link
      await startServerWithSchema({
        name: 'test-app',
        auth: {
          strategies: [{ type: 'magicLink' }, { type: 'emailAndPassword' }],
        },
      })

      const testUserEmail = mailpit.email('test')

      await signUp({
        name: 'Test User',
        email: testUserEmail,
        password: 'ValidPassword123!',
      })

      // Send magic link
      await page.request.post('/api/auth/sign-in/magic-link', {
        data: {
          email: testUserEmail,
          callbackUrl: '/dashboard',
        },
      })

      // Extract token from email
      const email = await mailpit.waitForEmail((e) => e.To[0]?.Address === testUserEmail)
      const emailBody = email.HTML || email.Text
      const tokenMatch = emailBody.match(/token=([^"&\s]+)/)
      const token = tokenMatch?.[1]

      expect(token).toBeDefined()

      // WHEN: User clicks magic link (GET request with token)
      const response = await page.request.get(`/api/auth/magic-link/verify?token=${token}`)

      // THEN: Returns 200 OK with session token and user data
      expect(response.status()).toBe(200)

      const data = await response.json()
      expect(data).toHaveProperty('user')
      expect(data.user.email).toBe(testUserEmail)
      expect(data).toHaveProperty('token')
    }
  )

  test(
    'API-AUTH-MAGIC-LINK-VERIFY-002: should create account for new user with valid token',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema, mailpit }) => {
      // GIVEN: Application with magic link enabled and new user
      await startServerWithSchema({
        name: 'test-app',
        auth: {
          strategies: [{ type: 'magicLink' }],
        },
      })

      const newUserEmail = mailpit.email('newuser')

      // New user requests magic link
      await page.request.post('/api/auth/sign-in/magic-link', {
        data: {
          email: newUserEmail,
          callbackUrl: '/dashboard',
        },
      })

      // Wait for email to arrive (use waitForEmail, not getLatestEmail for reliability)
      const email = await mailpit.waitForEmail((e) => e.To[0]?.Address === newUserEmail)
      const emailBody = email.HTML || email.Text
      const tokenMatch = emailBody.match(/token=([^"&\s]+)/)
      const token = tokenMatch?.[1]

      expect(token).toBeDefined()

      // WHEN: New user clicks magic link
      const response = await page.request.get(`/api/auth/magic-link/verify?token=${token}`)

      // THEN: Returns 200 OK creating new account and signing in
      expect(response.status()).toBe(200)

      const data = await response.json()
      expect(data).toHaveProperty('user')
      expect(data.user.email).toBe(newUserEmail)
      expect(data).toHaveProperty('token')
    }
  )

  test(
    'API-AUTH-MAGIC-LINK-VERIFY-003: should return 400 with invalid token',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: Application with magic link enabled
      await startServerWithSchema({
        name: 'test-app',
        auth: {
          strategies: [{ type: 'magicLink' }],
        },
      })

      // WHEN: User attempts to verify with invalid token
      const response = await page.request.get(
        '/api/auth/magic-link/verify?token=invalid-token-12345',
        {
          maxRedirects: 0, // Don't follow redirects to avoid connection errors
        }
      )

      // THEN: Better Auth returns 302 redirect for invalid tokens
      expect([200, 302]).toContain(response.status())

      // If redirected, check the Location header
      if (response.status() === 302) {
        const location = response.headers()['location']
        expect(location).toContain('error=INVALID_TOKEN')
      } else {
        // Invalid tokens may return HTML error page
        const contentType = response.headers()['content-type']
        expect(contentType).toContain('text/html')
      }
    }
  )

  test(
    'API-AUTH-MAGIC-LINK-VERIFY-004: a magic link already opened once signs nobody in when it is opened again',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema, signUp, mailpit }) => {
      // GIVEN: Léa has an account and opened her magic link once, which signed her in
      await startServerWithSchema(magicLinkApp())
      const lea = mailpit.email('lea-reuse')
      await signUp({ name: 'Léa Fournier', email: lea, password: EXPIRY_PASSWORD })
      await page.request.post('/api/auth/sign-out')
      await page.context().clearCookies()
      const token = await sendMagicLink(page, mailpit, lea)
      const first = await page.request.get(`/api/auth/magic-link/verify?token=${token}`)
      expect(first.status()).toBe(200)
      expect((await first.json()).user.email).toBe(lea)

      // AND: she signs out
      await page.request.post('/api/auth/sign-out')
      await page.context().clearCookies()

      // WHEN: the same link is opened again — a forwarded email, a browser history entry
      const second = await page.request.get(`/api/auth/magic-link/verify?token=${token}`, {
        maxRedirects: 0,
      })

      // THEN: it is refused as a link past its lifetime is refused, and no session opens
      expect(second.status()).toBe(302)
      expect(second.headers()['location']).toContain('error=INVALID_TOKEN')
      const session = await page.request.get('/api/auth/get-session')
      expect(await session.json()).toBeNull()
    }
  )

  test(
    'API-AUTH-MAGIC-LINK-VERIFY-005: should return 400 when token is missing',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: Application with magic link enabled
      await startServerWithSchema({
        name: 'test-app',
        auth: {
          strategies: [{ type: 'magicLink' }],
        },
      })

      // WHEN: User attempts to verify without token parameter
      const response = await page.request.get('/api/auth/magic-link/verify')

      // THEN: Returns 400 Bad Request with validation error
      expect(response.status()).toBe(400)

      const data = await response.json()
      expect(data).toHaveProperty('message')
    }
  )

  // ============================================================================
  // @regression test - OPTIMIZED multi-segment workflow
  //
  // This regression exercises three magic-link configurations against a single
  // worker. Each segment boots a fresh server with a different auth schema:
  //
  //   Segment A — magicLink NOT enabled
  //     Validates SEND-005 (400/404 when plugin missing).
  //
  //   Segment B — magicLink enabled (no custom templates)
  //     Validates SEND-002, SEND-003, SEND-004, VERIFY-002, VERIFY-003,
  //     VERIFY-005, and VERIFY-004 (a link opened once is refused the second time).
  //
  //   Segment C — magicLink enabled WITH custom email templates
  //     Validates SEND-001 (custom template) and VERIFY-001 (existing user
  //     authentication with token from a custom-template email).
  //
  // resetPublicSchema() drops user tables and any auth-side leftover
  // (sessions, users) between segments to avoid cross-step bleed.
  // signOut() is invoked before unauthenticated probes to clear any
  // session state inherited from a previous segment.
  // test.setTimeout(180s) covers the additional server boots.
  // ============================================================================
  test(
    'API-AUTH-MAGIC-LINK-AUTH-REGRESSION: user completes the full magic link send + verify workflow',
    { tag: ['@regression', '@domain:auth'] },
    async ({
      page,
      startServerWithSchema,
      signUp,
      signOut,
      mailpit,
      executeQuery,
      createAuthenticatedMember,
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

      // ----- segment A: magicLink plugin NOT enabled --------------------------
      await test.step('Segment A setup: auth without magicLink plugin', async () => {
        await resetPublicSchema()
        await startServerWithSchema({
          name: 'test-app',
          auth: {
            strategies: [{ type: 'emailAndPassword' }],
            // No magicLink strategy
          },
        })
        await signOut().catch(() => {})
      })

      await test.step('API-AUTH-MAGIC-LINK-SEND-005: returns 400/404 when magic link not enabled', async () => {
        const response = await page.request.post('/api/auth/sign-in/magic-link', {
          data: {
            email: 'probe@example.com',
            callbackUrl: '/dashboard',
          },
        })
        expect([400, 404]).toContain(response.status())
      })

      // ----- segment B: magicLink enabled, no custom templates ----------------
      const segBExistingEmail = mailpit.email('regression-existing')
      const segBNewEmail = mailpit.email('regression-newuser')
      let segBExistingToken = ''

      await test.step('Segment B setup: magicLink + emailAndPassword, no custom templates', async () => {
        await resetPublicSchema()
        await startServerWithSchema({
          name: 'test-app',
          auth: {
            strategies: [{ type: 'magicLink' }, { type: 'emailAndPassword' }],
          },
        })

        // Pre-register an existing user for VERIFY-001-style flow inside the segment
        await signUp({
          name: 'Existing Regression User',
          email: segBExistingEmail,
          password: 'ValidPassword123!',
        })
      })

      await test.step('API-AUTH-MAGIC-LINK-SEND-003: returns 400 when email is missing', async () => {
        const response = await page.request.post('/api/auth/sign-in/magic-link', {
          data: {
            callbackUrl: '/dashboard',
          },
        })
        expect(response.status()).toBe(400)
        const data = await response.json()
        expect(data).toHaveProperty('message')
      })

      await test.step('API-AUTH-MAGIC-LINK-SEND-004: returns 400 with invalid email format', async () => {
        const response = await page.request.post('/api/auth/sign-in/magic-link', {
          data: {
            email: 'not-an-email',
            callbackUrl: '/dashboard',
          },
        })
        expect(response.status()).toBe(400)
        const data = await response.json()
        expect(data).toHaveProperty('message')
      })

      await test.step('API-AUTH-MAGIC-LINK-SEND-002: sends magic link to unregistered user for signup', async () => {
        const response = await page.request.post('/api/auth/sign-in/magic-link', {
          data: {
            email: segBNewEmail,
            callbackUrl: '/dashboard',
          },
        })
        expect(response.status()).toBe(200)
        const data = await response.json()
        expect(data.status).toBe(true)
        const email = await mailpit.waitForEmail((e) => e.To[0]?.Address === segBNewEmail, {
          timeout: 30_000,
        })
        expect(email).toBeDefined()
      })

      await test.step('Send magic link to existing user (preparation for VERIFY steps)', async () => {
        const response = await page.request.post('/api/auth/sign-in/magic-link', {
          data: {
            email: segBExistingEmail,
            callbackUrl: '/dashboard',
          },
        })
        expect(response.status()).toBe(200)

        const email = await mailpit.waitForEmail((e) => e.To[0]?.Address === segBExistingEmail, {
          timeout: 30_000,
        })
        const body = email.HTML || email.Text
        const match = body.match(/token=([^"&\s]+)/)
        expect(match).toBeTruthy()
        segBExistingToken = match![1] as string
      })

      await test.step('API-AUTH-MAGIC-LINK-VERIFY-005: returns 400 when token is missing', async () => {
        const response = await page.request.get('/api/auth/magic-link/verify')
        expect(response.status()).toBe(400)
        const data = await response.json()
        expect(data).toHaveProperty('message')
      })

      await test.step('API-AUTH-MAGIC-LINK-VERIFY-003: returns error response with invalid token', async () => {
        const response = await page.request.get(
          '/api/auth/magic-link/verify?token=invalid-token-12345',
          { maxRedirects: 0 }
        )
        expect([200, 302]).toContain(response.status())
        if (response.status() === 302) {
          const location = response.headers()['location']
          expect(location).toContain('error=INVALID_TOKEN')
        } else {
          const contentType = response.headers()['content-type']
          expect(contentType).toContain('text/html')
        }
      })

      await test.step('API-AUTH-MAGIC-LINK-VERIFY-002: creates account for new user with valid token', async () => {
        // The new-user token was issued in SEND-002 above
        const email = await mailpit.waitForEmail((e) => e.To[0]?.Address === segBNewEmail)
        const body = email.HTML || email.Text
        const match = body.match(/token=([^"&\s]+)/)
        expect(match).toBeTruthy()
        const newToken = match![1] as string

        const response = await page.request.get(`/api/auth/magic-link/verify?token=${newToken}`)
        expect(response.status()).toBe(200)
        const data = await response.json()
        expect(data).toHaveProperty('user')
        expect(data.user.email).toBe(segBNewEmail)
        expect(data).toHaveProperty('token')
      })

      await test.step('API-AUTH-MAGIC-LINK-VERIFY-004: a link already opened signs nobody in a second time', async () => {
        // The new-user link VERIFY-002 opened above is opened again
        const email = await mailpit.waitForEmail((e) => e.To[0]?.Address === segBNewEmail)
        const reused = (email.HTML || email.Text).match(/token=([^"&\s]+)/)?.[1]
        expect(reused).toMatch(/^[A-Za-z0-9_-]{16,}$/)
        await page.request.post('/api/auth/sign-out')
        await page.context().clearCookies()
        const reuse = await page.request.get(`/api/auth/magic-link/verify?token=${reused}`, {
          maxRedirects: 0,
        })
        expect(reuse.status()).toBe(302)
        expect(reuse.headers()['location']).toContain('error=INVALID_TOKEN')
      })

      // ----- segment C: magicLink WITH custom templates -----------------------
      const segCEmail = mailpit.email('regression-custom-template')

      await test.step('Segment C setup: magicLink with custom email templates', async () => {
        await resetPublicSchema()
        await startServerWithSchema({
          name: 'test-app',
          auth: {
            strategies: [{ type: 'magicLink' }, { type: 'emailAndPassword' }],
            emailTemplates: {
              magicLink: {
                subject: 'Sign in to TestApp with magic link',
                text: 'Hi $name, click here to sign in: $url',
              },
            },
          },
        })

        await signUp({
          name: 'Custom Template User',
          email: segCEmail,
          password: 'ValidPassword123!',
        })
      })

      await test.step('API-AUTH-MAGIC-LINK-SEND-001: sends magic link email with custom template', async () => {
        const response = await page.request.post('/api/auth/sign-in/magic-link', {
          data: {
            email: segCEmail,
            callbackUrl: '/dashboard',
          },
        })
        expect(response.status()).toBe(200)
        const data = await response.json()
        expect(data.status).toBe(true)

        const email = await mailpit.waitForEmail(
          (e) => e.To[0]?.Address === segCEmail && e.Subject.includes('TestApp'),
          { timeout: 30_000 }
        )
        expect(email.Subject).toBe('Sign in to TestApp with magic link')
        const body = email.HTML || email.Text
        expect(body).toContain('click here to sign in')
      })

      await test.step('API-AUTH-MAGIC-LINK-VERIFY-001: authenticates registered user with valid token', async () => {
        const email = await mailpit.waitForEmail((e) => e.To[0]?.Address === segCEmail)
        const body = email.HTML || email.Text
        const match = body.match(/token=([^"&\s]+)/)
        expect(match).toBeTruthy()
        const token = match![1] as string

        const response = await page.request.get(`/api/auth/magic-link/verify?token=${token}`)
        expect(response.status()).toBe(200)
        const data = await response.json()
        expect(data).toHaveProperty('user')
        expect(data.user.email).toBe(segCEmail)
        expect(data).toHaveProperty('token')
      })

      // segBExistingToken is referenced to keep the variable live and explain
      // its purpose in Segment B's narrative; we already validated that the
      // VERIFY-001 path works against a custom-template token in Segment C.
      expect(segBExistingToken).toBeTruthy()

      // ----- segment D: the lifetime of a link ---------------------------------
      await test.step('API-AUTH-MAGIC-LINK-EXPIRY-002: every link lives 15 minutes', async () => {
        await resetPublicSchema()
        await startServerWithSchema(magicLinkApp())
        const link = await sendMagicLink(page, mailpit, mailpit.email('hugo'))
        expect(await minutesLeft(executeQuery, link)).toBeGreaterThan(14)
        expect(await minutesLeft(executeQuery, link)).toBeLessThanOrEqual(15 + CLOCK_SKEW_MINUTES)
      })

      await test.step('API-AUTH-MAGIC-LINK-EXPIRY-001: a link past its lifetime is refused, one in time signs in', async () => {
        const lea = mailpit.email('lea')
        await signUp({ name: 'Léa Fournier', email: lea, password: EXPIRY_PASSWORD })
        await page.request.post('/api/auth/sign-out')
        await page.context().clearCookies()
        const stale = await sendMagicLink(page, mailpit, lea)
        await executeQuery(
          `UPDATE auth.verification SET expires_at = NOW() - INTERVAL '1 minute' WHERE identifier IN ($1, $2)`,
          storedLinkIdentifiers(stale)
        )
        const expired = await page.request.get(`/api/auth/magic-link/verify?token=${stale}`, {
          maxRedirects: 0,
        })
        expect(expired.status()).toBe(302)
        expect(expired.headers()['location']).toContain('error=INVALID_TOKEN')
        const fresh = await sendMagicLink(page, mailpit, lea)
        const verified = await page.request.get(`/api/auth/magic-link/verify?token=${fresh}`)
        expect(verified.status()).toBe(200)
      })

      await test.step('API-AUTH-MAGIC-LINK-STORAGE-001: the database keeps a digest of the link, never the link', async () => {
        await page.request.post('/api/auth/sign-out')
        await page.context().clearCookies()
        const owner = mailpit.email('storage-owner')
        await signUp({ name: 'Inès Garnier', email: owner, password: EXPIRY_PASSWORD })
        await page.request.post('/api/auth/sign-out')
        await page.context().clearCookies()
        const token = await sendMagicLink(page, mailpit, owner)
        const stored = await executeQuery(
          `SELECT identifier, value FROM auth.verification WHERE identifier LIKE 'magic-link:%'`
        )
        const rows = stored.rows as readonly {
          readonly identifier: string
          readonly value: string
        }[]
        const [, hashed] = storedLinkIdentifiers(token)
        expect(rows.map((row) => row.identifier)).toContain(hashed)
        for (const row of rows) {
          expect(row.identifier).not.toContain(token)
          expect(row.value).not.toContain(token)
        }
        const forged = await page.request.get(
          `/api/auth/magic-link/verify?token=${hashed.slice('magic-link:'.length)}`,
          { maxRedirects: 0 }
        )
        expect(forged.headers()['location']).toContain('error=INVALID_TOKEN')
        const verified = await page.request.get(`/api/auth/magic-link/verify?token=${token}`)
        expect((await verified.json()).user.email).toBe(owner)
      })

      // ----- segment E: sign-up off on the magic-link strategy alone -----------
      const margaux = mailpit.email('regression-margaux')

      await test.step('API-AUTH-MAGIC-LINK-SIGNUP-001: a link for an unknown address gets the neutral answer, sends nothing and creates no account', async () => {
        await resetPublicSchema()
        await startServerWithSchema(magicLinkSignInOnlyApp())
        await signUp({ name: 'Margaux Petit', email: margaux, password: 'Tilleuls-Margaux-26' })
        await page.request.post('/api/auth/sign-out')
        await page.context().clearCookies()
        const stranger = mailpit.email('regression-inconnu')
        const asked = await page.request.post('/api/auth/sign-in/magic-link', {
          data: { email: stranger, callbackURL: '/' },
        })
        expect(asked.status()).toBe(200)
        expect(await asked.json()).toEqual({ status: true })
        const token = await sendMagicLink(page, mailpit, margaux)
        const verified = await page.request.get(`/api/auth/magic-link/verify?token=${token}`)
        expect(verified.status()).toBe(200)
        const toStranger = (await mailpit.getEmails()).filter((e) =>
          e.To.some((to) => to.Address === stranger)
        )
        expect(toStranger).toHaveLength(0)
        const accounts = await executeQuery('SELECT id FROM auth."user" WHERE email = $1', [
          stranger,
        ])
        expect(accounts.rows).toHaveLength(0)
        await page.request.post('/api/auth/sign-out')
        await page.context().clearCookies()
      })

      await test.step('API-AUTH-MAGIC-LINK-SIGNUP-002: the password sign-up stays open beside it', async () => {
        const newcomer = mailpit.email('regression-lucien')
        const joined = await page.request.post('/api/auth/sign-up/email', {
          data: { name: 'Lucien Garnier', email: newcomer, password: 'Tilleuls-Lucien-26' },
        })
        expect(joined.status()).toBe(200)
        await page.request.post('/api/auth/sign-out')
        await page.context().clearCookies()
      })

      // ----- segment F: sign-up closed app-wide, opened on the magic link ------
      await test.step("API-AUTH-MAGIC-LINK-SIGNUP-003: a link creates a newcomer's account while the password sign-up stays closed", async () => {
        await resetPublicSchema()
        await startServerWithSchema(magicLinkSignUpOnlyApp(), { authPolicy: 'engine' })
        const reader = mailpit.email('regression-ondine')
        const token = await sendMagicLink(page, mailpit, reader)
        const verified = await page.request.get(`/api/auth/magic-link/verify?token=${token}`)
        expect(verified.status()).toBe(200)
        expect((await verified.json()).user.email).toBe(reader)
        await page.request.post('/api/auth/sign-out')
        await page.context().clearCookies()
        const other = mailpit.email('regression-lucien-closed')
        const joined = await page.request.post('/api/auth/sign-up/email', {
          data: { name: 'Lucien Garnier', email: other, password: 'Tilleuls-Lucien-26' },
        })
        expect(joined.status()).toBe(400)
      })

      // ----- segment G: the sign-in page of a member area ---------------------
      await test.step('API-AUTH-MAGIC-LINK-PAGE-001: a link asked on the sign-in page with no way back lands the member on her role’s landing, while a way back or the form’s own destination still wins', async () => {
        await resetPublicSchema()
        await startServerWithSchema(memberAreaApp())
        const camille = mailpit.email('regression-camille')
        await createAuthenticatedMember({
          email: camille,
          password: MEMBER_PASSWORD,
          name: 'Camille Roux',
        })
        await page.context().clearCookies()
        const plain = await askForLinkOnThePage(page, mailpit, camille, '/signin')
        await page.context().clearCookies()
        await openLink(page, plain)
        await page.waitForURL((url) => url.pathname === '/member-home')

        await page.context().clearCookies()
        const named = await askForLinkOnThePage(page, mailpit, camille, '/members/sign-in')
        await page.context().clearCookies()
        await openLink(page, named)
        await page.waitForURL((url) => url.pathname === '/deep')
      })

      await test.step('API-AUTH-MAGIC-LINK-PAGE-002: a link already used brings the reader back to the page she asked it on, saying it has expired, and a new link asked there keeps her way back', async () => {
        const camille = mailpit.email('regression-camille')
        await page.context().clearCookies()
        await page.goto('/deep')
        await page.waitForURL((url) => url.pathname === '/signin')
        const link = await askForLinkOnThePage(page, mailpit, camille, page.url())
        await page.context().clearCookies()
        await openLink(page, link)
        await page.waitForURL((url) => url.pathname === '/deep')

        await page.context().clearCookies()
        await openLink(page, link)
        await page.waitForURL((url) => url.pathname === '/signin')
        await expect(page.getByRole('alert')).toContainText(LINK_EXPIRED)
        expect(await (await page.request.get('/api/auth/get-session')).json()).toBeNull()

        const fresh = await askForLinkOnThePage(page, mailpit, camille, page.url())
        await page.context().clearCookies()
        await openLink(page, fresh)
        await page.waitForURL((url) => url.pathname === '/deep')
      })

      await test.step('API-AUTH-MAGIC-LINK-PAGE-003: a sign-in page opened with an error in its address says a link expired only for a refused link’s error, and never prints what the address carries', async () => {
        await page.goto('/signin?error=INVALID_TOKEN')
        await expect(page.getByRole('alert')).toContainText(LINK_EXPIRED)
        const injected = '<img src=x onerror="document.title=1">Your account is locked'
        for (const error of ['SOMETHING_ELSE', injected]) {
          await page.goto(`/signin?error=${encodeURIComponent(error)}`)
          await expect(page.locator('#link-form input[type="email"]')).toBeVisible()
          await expect(page.getByText(LINK_EXPIRED)).toHaveCount(0)
          await expect(page.getByText('Your account is locked')).toHaveCount(0)
          await expect(page.locator('img[src="x"]')).toHaveCount(0)
          expect(await page.content()).not.toContain('SOMETHING_ELSE')
        }
      })

      await test.step('API-AUTH-MAGIC-LINK-PAGE-004: a magic-link form that declares its email field shows its label, placeholder and help, and still mails the link', async () => {
        await resetPublicSchema()
        await startServerWithSchema(
          memberAreaApp({
            fields: [
              {
                field: 'email',
                label: 'Your workshop email',
                placeholder: 'name@atelier-reliure.example',
                description: 'We send a one-time link, valid for 15 minutes.',
                required: true,
              },
            ],
          })
        )
        const camille = mailpit.email('regression-camille-fields')
        await createAuthenticatedMember({
          email: camille,
          password: MEMBER_PASSWORD,
          name: 'Camille Roux',
        })
        await page.context().clearCookies()
        await page.goto('/signin')
        const field = page.getByLabel('Your workshop email')
        await expect(field).toHaveAttribute('placeholder', 'name@atelier-reliure.example')
        await expect(field).toHaveAccessibleDescription(
          /We send a one-time link, valid for 15 minutes\./
        )
        await expect(page.getByText('Email', { exact: true })).toHaveCount(0)
        await field.fill(camille)
        await page.getByRole('button', { name: 'Send my link' }).click()
        await expect(page.getByText('Check your inbox')).toBeVisible()
        const email = await mailpit.waitForEmail((e) => e.To[0]?.Address === camille)
        expect(email.HTML || email.Text).toContain('magic-link/verify')
      })
    }
  )
})

/**
 * The lifetime of a magic link
 *
 * Source story: docs/user-stories/as-developer/authentication/magic-link-auth.md
 * (US-AUTH-MAGIC-LINK-AUTH)
 * Schema: src/domain/models/app/auth/strategies/strategy.ts (the `magicLink` strategy)
 *
 * The clock is driven through the stored link, never by sleeping: a link is
 * kept in `auth.verification` with its `expires_at`, under an identifier
 * derived from its token (`storedLinkIdentifiers`).
 * -001 ages that row past its end and proves the verify endpoint refuses it,
 * with a fresh link verified beside it so the refusal is the clock's and not a
 * malformed token's. -002 reads the lifetime a newly sent link is given and
 * holds it to 15 minutes, the one lifetime every link has.
 */

const EXPIRY_PASSWORD = 'Glycine-Verger-41!'

/** An app signing in by magic link, beside a password. */
const magicLinkApp = () =>
  ({
    name: 'atelier-reliure',
    auth: {
      strategies: [{ type: 'magicLink' as const }, { type: 'emailAndPassword' }],
    },
  }) as const

interface Mailbox {
  readonly getEmails: () => Promise<
    readonly { readonly ID: string; readonly To: readonly { readonly Address: string }[] }[]
  >
  readonly waitForEmail: (
    predicate: (email: {
      readonly ID: string
      readonly To: readonly { readonly Address: string }[]
    }) => boolean
  ) => Promise<{ readonly HTML?: string; readonly Text: string }>
}

/**
 * Ask for a magic link for `address` and return the token the email carries.
 * The email is the one this request sent, never an earlier link to the same
 * address: the mail may leave after the answer, so "the newest email" could
 * still be the previous one.
 */
const sendMagicLink = async (page: Page, mailpit: Mailbox, address: string): Promise<string> => {
  const earlier = new Set(
    (await mailpit.getEmails())
      .filter((e) => e.To.some((to) => to.Address === address))
      .map((e) => e.ID)
  )
  const sent = await page.request.post('/api/auth/sign-in/magic-link', {
    data: { email: address, callbackURL: '/' },
  })
  expect(sent.status()).toBe(200)
  const email = await mailpit.waitForEmail(
    (e) => e.To[0]?.Address === address && !earlier.has(e.ID)
  )
  const token = (email.HTML || email.Text).match(/token=([^"&\s]+)/)?.[1]
  expect(token, 'the email carries a link token').toMatch(/^[A-Za-z0-9_-]{16,}$/)
  return token as string
}

/**
 * The identifiers a link's row can be stored under: `magic-link:` followed by
 * the token itself, or by its SHA-256 digest (base64url, no padding) when the
 * database keeps a hash of the token rather than the token.
 */
const storedLinkIdentifiers = (token: string): [string, string] => [
  `magic-link:${token}`,
  `magic-link:${createHash('sha256').update(token).digest('base64url')}`,
]

/**
 * Clock-skew allowance, in minutes, for the upper bound only: the server stamps
 * `expires_at` with the host clock while `NOW()` reads the database container's,
 * which can trail it by tens of milliseconds under load.
 */
const CLOCK_SKEW_MINUTES = 1 / 60

/** Minutes between now and the end of the stored link for `token`. */
const minutesLeft = async (executeQuery: ExecuteQueryFn, token: string): Promise<number> => {
  const result = await executeQuery(
    `SELECT EXTRACT(EPOCH FROM (expires_at - NOW())) / 60 AS minutes FROM auth.verification WHERE identifier IN ($1, $2)`,
    storedLinkIdentifiers(token)
  )
  return Number(result.rows[0]?.minutes)
}

test.describe('US-AUTH-MAGIC-LINK-AUTH: the lifetime of a magic link', () => {
  test(
    'API-AUTH-MAGIC-LINK-EXPIRY-001: a magic link used after its lifetime has run out signs nobody in, while a link used in time does',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema, signUp, mailpit, executeQuery }) => {
      // GIVEN: Léa has an account and asked for a magic link
      await startServerWithSchema(magicLinkApp())
      const lea = mailpit.email('lea')
      await signUp({ name: 'Léa Fournier', email: lea, password: EXPIRY_PASSWORD })
      await page.request.post('/api/auth/sign-out')
      await page.context().clearCookies()
      const stale = await sendMagicLink(page, mailpit, lea)

      // AND: the link's lifetime runs out before she opens it
      await executeQuery(
        `UPDATE auth.verification SET expires_at = NOW() - INTERVAL '1 minute' WHERE identifier IN ($1, $2)`,
        storedLinkIdentifiers(stale)
      )

      // WHEN: she opens it
      const expired = await page.request.get(`/api/auth/magic-link/verify?token=${stale}`, {
        maxRedirects: 0,
      })

      // THEN: she is sent back with an error and no session is opened
      expect(expired.status()).toBe(302)
      expect(expired.headers()['location']).toContain('error=INVALID_TOKEN')
      const session = await page.request.get('/api/auth/get-session')
      expect(await session.json()).toBeNull()

      // WHEN: she asks for a new link and opens it in time
      const fresh = await sendMagicLink(page, mailpit, lea)
      const verified = await page.request.get(`/api/auth/magic-link/verify?token=${fresh}`)

      // THEN: it signs her in — so the refusal above was the clock's
      expect(verified.status()).toBe(200)
      expect((await verified.json()).user.email).toBe(lea)
    }
  )

  test(
    'API-AUTH-MAGIC-LINK-EXPIRY-002: a magic link lives 15 minutes, on every app, with no option to lengthen or shorten it',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema, mailpit, executeQuery }) => {
      // GIVEN: an app signing in by magic link, which sets no lifetime (none can be set)
      await startServerWithSchema(magicLinkApp())

      // WHEN: a link is sent
      const link = await sendMagicLink(page, mailpit, mailpit.email('ines'))

      // THEN: it stops working 15 minutes from now
      expect(await minutesLeft(executeQuery, link)).toBeGreaterThan(14)
      expect(await minutesLeft(executeQuery, link)).toBeLessThanOrEqual(15 + CLOCK_SKEW_MINUTES)
    }
  )
})

test.describe('US-AUTH-MAGIC-LINK-AUTH: what the database keeps of a magic link', () => {
  test(
    'API-AUTH-MAGIC-LINK-STORAGE-001: the database keeps a digest of a magic link, never the link itself, so a copy of the database signs nobody in, while the mailed link still does',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema, signUp, mailpit, executeQuery }) => {
      // GIVEN: Léa has an account and asked for a magic link
      await startServerWithSchema(magicLinkApp())
      const lea = mailpit.email('lea')
      await signUp({ name: 'Léa Fournier', email: lea, password: EXPIRY_PASSWORD })
      await page.request.post('/api/auth/sign-out')
      await page.context().clearCookies()
      const token = await sendMagicLink(page, mailpit, lea)

      // WHEN: someone reads the stored sign-in links
      const stored = await executeQuery(
        `SELECT identifier, value FROM auth.verification WHERE identifier LIKE 'magic-link:%'`
      )
      const rows = stored.rows as readonly { readonly identifier: string; readonly value: string }[]

      // THEN: the link is there, under the digest of its token
      const [, hashed] = storedLinkIdentifiers(token)
      expect(rows.map((row) => row.identifier)).toContain(hashed)

      // AND: no row holds the token itself, in its key or in its value
      for (const row of rows) {
        expect(row.identifier).not.toContain(token)
        expect(row.value).not.toContain(token)
      }

      // AND: the digest opens nothing, while the mailed link signs her in
      const digest = hashed.slice('magic-link:'.length)
      const forged = await page.request.get(`/api/auth/magic-link/verify?token=${digest}`, {
        maxRedirects: 0,
      })
      expect(forged.status()).toBe(302)
      expect(forged.headers()['location']).toContain('error=INVALID_TOKEN')
      const verified = await page.request.get(`/api/auth/magic-link/verify?token=${token}`)
      expect(verified.status()).toBe(200)
      expect((await verified.json()).user.email).toBe(lea)
    }
  )
})

/**
 * The magic-link strategy with sign-up turned off on that strategy alone: a link
 * signs in existing accounts only, while the password sign-up, opened app-wide,
 * stays open (-001, -002).
 */
const magicLinkSignInOnlyApp = (): AppEncoded => ({
  name: 'association-les-tilleuls',
  auth: {
    allowSignUp: true,
    strategies: [{ type: 'magicLink', allowSignUp: false }, { type: 'emailAndPassword' }],
  },
})

/**
 * The converse (-003): sign-up left closed app-wide (the engine default, so the
 * spec boots with `authPolicy: 'engine'`), and opened on the magic-link strategy
 * alone — a newsletter that admits readers by link but never by password.
 */
const magicLinkSignUpOnlyApp = (): AppEncoded => ({
  name: 'lettre-des-tilleuls',
  auth: {
    strategies: [{ type: 'magicLink', allowSignUp: true }, { type: 'emailAndPassword' }],
  },
})

test.describe('US-AUTH-MAGIC-LINK-AUTH: magic links for existing accounts only', () => {
  test(
    'API-AUTH-MAGIC-LINK-SIGNUP-001: with sign-up off on the magic-link strategy, a link asked for an unknown address gets the same neutral answer, sends no link and creates no account',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema, signUp, mailpit, executeQuery }) => {
      // GIVEN: an association whose magic links sign in existing members only,
      // and Margaux, who has an account
      await startServerWithSchema(magicLinkSignInOnlyApp())
      const margaux = mailpit.email('margaux')
      await signUp({ name: 'Margaux Petit', email: margaux, password: 'Tilleuls-Margaux-26' })
      await page.request.post('/api/auth/sign-out')
      await page.context().clearCookies()

      // WHEN: someone asks for a link for an address that has no account
      const stranger = mailpit.email('inconnu')
      const asked = await page.request.post('/api/auth/sign-in/magic-link', {
        data: { email: stranger, callbackURL: '/' },
      })

      // THEN: the answer is the one a member gets, so it reveals nothing
      expect(asked.status()).toBe(200)
      expect(await asked.json()).toEqual({ status: true })

      // WHEN: Margaux asks for her link right after
      const token = await sendMagicLink(page, mailpit, margaux)
      expect(token.length).toBeGreaterThan(0)

      // THEN: her link arrived, and no link was sent to the unknown address
      const toStranger = (await mailpit.getEmails()).filter((e) =>
        e.To.some((to) => to.Address === stranger)
      )
      expect(toStranger).toHaveLength(0)

      // AND: no account exists for that address
      const accounts = await executeQuery('SELECT id FROM auth."user" WHERE email = $1', [stranger])
      expect(accounts.rows).toHaveLength(0)
    }
  )

  test(
    'API-AUTH-MAGIC-LINK-SIGNUP-002: with sign-up off on the magic-link strategy, a member still signs in by link and the password sign-up stays open',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema, signUp, mailpit }) => {
      // GIVEN: the same association, and Margaux, who has an account
      await startServerWithSchema(magicLinkSignInOnlyApp())
      const margaux = mailpit.email('margaux')
      await signUp({ name: 'Margaux Petit', email: margaux, password: 'Tilleuls-Margaux-26' })
      await page.request.post('/api/auth/sign-out')
      await page.context().clearCookies()

      // WHEN: she asks for a link and opens it
      const token = await sendMagicLink(page, mailpit, margaux)
      const verified = await page.request.get(`/api/auth/magic-link/verify?token=${token}`)

      // THEN: she is signed in, as before
      expect(verified.status()).toBe(200)
      expect((await verified.json()).user.email).toBe(margaux)
      await page.request.post('/api/auth/sign-out')
      await page.context().clearCookies()

      // WHEN: a newcomer signs up with a password
      const newcomer = mailpit.email('lucien')
      const joined = await page.request.post('/api/auth/sign-up/email', {
        data: { name: 'Lucien Garnier', email: newcomer, password: 'Tilleuls-Lucien-26' },
      })

      // THEN: the account is created: only the magic link stopped creating accounts
      expect(joined.status()).toBe(200)
      expect((await joined.json()).user.email).toBe(newcomer)
    }
  )

  test(
    'API-AUTH-MAGIC-LINK-SIGNUP-003: with sign-up closed app-wide and opened on the magic-link strategy, a link opened by a newcomer creates the account while the password sign-up stays closed',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema, mailpit, executeQuery }) => {
      // GIVEN: a newsletter that admits readers by link, with sign-up otherwise
      // closed (the engine default, left unmentioned)
      await startServerWithSchema(magicLinkSignUpOnlyApp(), { authPolicy: 'engine' })

      // WHEN: a newcomer asks for a link and opens it
      const reader = mailpit.email('ondine')
      const token = await sendMagicLink(page, mailpit, reader)
      const verified = await page.request.get(`/api/auth/magic-link/verify?token=${token}`)

      // THEN: she is signed in, on an account the link created
      expect(verified.status()).toBe(200)
      expect((await verified.json()).user.email).toBe(reader)
      const created = await executeQuery('SELECT id FROM auth."user" WHERE email = $1', [reader])
      expect(created.rows).toHaveLength(1)
      await page.request.post('/api/auth/sign-out')
      await page.context().clearCookies()

      // WHEN: another newcomer tries the password sign-up
      const other = mailpit.email('lucien')
      const joined = await page.request.post('/api/auth/sign-up/email', {
        data: { name: 'Lucien Garnier', email: other, password: 'Tilleuls-Lucien-26' },
      })

      // THEN: refused, and no account exists for that address
      expect(joined.status()).toBe(400)
      const refused = await executeQuery('SELECT id FROM auth."user" WHERE email = $1', [other])
      expect(refused.rows).toHaveLength(0)
    }
  )
})

/** The roles' landings, the sign-in page and the pages behind it (API-AUTH-MAGIC-LINK-PAGE-*). */
const MEMBER_PASSWORD = 'Reliure-Member-26'

/**
 * A bindery's member area signing in by magic link only: `auth.landingPath`
 * sends each role on to its own landing, `/signin` is the sign-in page, a
 * protected `/deep` sends a signed-out reader there with `?redirect=`, and
 * `/members/sign-in` holds a second link form naming its own destination.
 */
const memberAreaApp = (signInForm: Record<string, unknown> = {}): AppEncoded =>
  ({
    name: 'atelier-reliure-members',
    auth: {
      strategies: [{ type: 'magicLink' }, { type: 'emailAndPassword' }],
      landingPath: '/start',
      loginPage: '/signin',
      defaultRole: 'member',
      roles: [
        { name: 'admin', defaultLanding: '/admin-home' },
        { name: 'member', defaultLanding: '/member-home' },
      ],
    },
    pages: [
      memberPage('home', '/', 'all', 'The bindery'),
      memberPage(
        'start',
        '/start',
        { require: ['admin', 'member'], redirectTo: '/signin' },
        'Start'
      ),
      memberPage(
        'member-home',
        '/member-home',
        { require: ['admin', 'member'], redirectTo: '/signin' },
        'Your workshop'
      ),
      memberPage(
        'admin-home',
        '/admin-home',
        { require: ['admin'], redirectTo: '/signin' },
        'Administration'
      ),
      memberPage(
        'deep',
        '/deep',
        { require: ['admin', 'member'], redirectTo: '/signin' },
        'Binding schedule'
      ),
      {
        name: 'signin',
        path: '/signin',
        access: 'all',
        meta: { lang: 'en-GB', title: 'Sign in', description: 'Sign in to the member area' },
        components: [
          {
            type: 'form',
            props: { id: 'link-form' },
            action: {
              type: 'auth',
              method: 'login',
              strategy: 'magicLink',
              submitLabel: 'Send my link',
              onSuccess: {
                type: 'successPage',
                title: 'Check your inbox',
                message: 'Sent to $form.email.',
              },
            },
            ...signInForm,
          },
        ],
      },
      {
        name: 'members-sign-in',
        path: '/members/sign-in',
        access: 'all',
        meta: { lang: 'en-GB', title: 'Members sign in', description: 'Sign in to the schedule' },
        components: [
          {
            type: 'form',
            props: { id: 'link-form' },
            action: {
              type: 'auth',
              method: 'login',
              strategy: 'magicLink',
              submitLabel: 'Send my link',
              onSuccess: { navigate: '/deep' },
            },
          },
        ],
      },
    ],
  }) as AppEncoded

/** A page of {@link memberAreaApp} holding one heading. */
function memberPage(name: string, path: string, access: unknown, heading: string) {
  return {
    name,
    path,
    access,
    meta: { lang: 'en-GB', title: heading, description: heading },
    components: [{ type: 'text', element: 'h1', content: heading }],
  }
}

/** Mailbox access a page-level link spec needs: the earlier mails, and the next one. */
interface LinkMailbox {
  readonly getEmails: () => Promise<
    readonly { readonly ID: string; readonly To: readonly { readonly Address: string }[] }[]
  >
  readonly waitForEmail: (
    predicate: (email: {
      readonly ID: string
      readonly To: readonly { readonly Address: string }[]
    }) => boolean
  ) => Promise<{ readonly HTML?: string; readonly Text: string }>
}

/**
 * Open `path`, ask the link form for a link to `address` and return the link
 * the mail carries (its path and query) — the one this request sent, never an
 * earlier one.
 */
async function askForLinkOnThePage(
  page: Page,
  mailpit: LinkMailbox,
  address: string,
  path: string
): Promise<string> {
  const earlier = new Set(
    (await mailpit.getEmails())
      .filter((e) => e.To.some((to) => to.Address === address))
      .map((e) => e.ID)
  )
  await page.goto(path)
  await page.locator('#link-form input[type="email"]').fill(address)
  await page.locator('#link-form button[type="submit"]').click()
  const email = await mailpit.waitForEmail(
    (e) => e.To[0]?.Address === address && !earlier.has(e.ID)
  )
  const link = (email.HTML || email.Text).match(
    /https?:\/\/[^\s"'<>]+magic-link\/verify[^\s"'<>]*/
  )?.[0]
  expect(link, 'the mail carries a sign-in link').toBeDefined()
  // The link names the server's configured base URL; the browser opens its path on this origin.
  const mailed = new URL((link as string).replaceAll('&amp;', '&'))
  return `${mailed.pathname}${mailed.search}`
}

/**
 * Open a mailed link the way a browser does, landing on the page it redirects
 * to. The verify step is taken with the browser's own cookie jar and its one
 * redirect followed on this origin: the test server's configured base URL
 * names no real port, so the absolute address the link answers with cannot be
 * opened as is.
 */
async function openLink(page: Page, link: string): Promise<void> {
  const verified = await page.request.get(link, { maxRedirects: 0 })
  expect(verified.status(), 'the link answers with a redirect').toBe(302)
  const target = new URL(verified.headers()['location'] ?? '/', 'http://link.invalid')
  await page.goto(`${target.pathname}${target.search}`)
}

/** The sentence a sign-in page shows for a link that has expired or was already used. */
const LINK_EXPIRED = 'This sign-in link has expired or was already used. Ask for a new one below.'

test.describe('US-AUTH-MAGIC-LINK-AUTH: the sign-in page of a magic link', () => {
  test(
    'API-AUTH-MAGIC-LINK-PAGE-001: a link asked on the sign-in page with no way back lands the member on her role’s landing, while a way back or the form’s own destination still wins',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema, createAuthenticatedMember, mailpit }) => {
      // GIVEN: a member area whose landing page sends each role on, and Camille, a member, signed out
      await startServerWithSchema(memberAreaApp())
      const camille = mailpit.email('camille')
      await createAuthenticatedMember({
        email: camille,
        password: MEMBER_PASSWORD,
        name: 'Camille Roux',
      })
      await page.context().clearCookies()

      // WHEN: she opens the sign-in page directly, asks for a link and opens it
      const plain = await askForLinkOnThePage(page, mailpit, camille, '/signin')
      await page.context().clearCookies()
      await openLink(page, plain)

      // THEN: she lands on her role's landing, not on the public home
      await page.waitForURL((url) => url.pathname === '/member-home')
      await expect(page.getByRole('heading', { name: 'Your workshop' })).toBeVisible()

      // WHEN: she is sent to sign in from a protected page and opens the link asked there
      await page.context().clearCookies()
      await page.goto('/deep')
      await page.waitForURL((url) => url.pathname === '/signin')
      const back = await askForLinkOnThePage(page, mailpit, camille, page.url())
      await page.context().clearCookies()
      await openLink(page, back)

      // THEN: the way back wins (control)
      await page.waitForURL((url) => url.pathname === '/deep')

      // WHEN: she asks on a sign-in form naming its own destination
      await page.context().clearCookies()
      const named = await askForLinkOnThePage(page, mailpit, camille, '/members/sign-in')
      await page.context().clearCookies()
      await openLink(page, named)

      // THEN: the form's destination wins over the landing page (control)
      await page.waitForURL((url) => url.pathname === '/deep')
      await expect(page.getByRole('heading', { name: 'Binding schedule' })).toBeVisible()
    }
  )

  test(
    'API-AUTH-MAGIC-LINK-PAGE-002: a link already used brings the reader back to the page she asked it on, saying it has expired, and a new link asked there keeps her way back',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema, createAuthenticatedMember, mailpit }) => {
      // GIVEN: Camille, a member, asked for a link on her way to a protected page and used it once
      await startServerWithSchema(memberAreaApp())
      const camille = mailpit.email('camille-used')
      await createAuthenticatedMember({
        email: camille,
        password: MEMBER_PASSWORD,
        name: 'Camille Roux',
      })
      await page.context().clearCookies()
      await page.goto('/deep')
      await page.waitForURL((url) => url.pathname === '/signin')
      const link = await askForLinkOnThePage(page, mailpit, camille, page.url())
      await page.context().clearCookies()
      await openLink(page, link)
      await page.waitForURL((url) => url.pathname === '/deep')

      // WHEN: she opens the same link again, signed out (a forwarded mail, the browser's history)
      await page.context().clearCookies()
      await openLink(page, link)

      // THEN: she is back on the sign-in page, which says why, and nobody is signed in
      await page.waitForURL((url) => url.pathname === '/signin')
      await expect(page.getByRole('alert')).toContainText(LINK_EXPIRED)
      const session = await page.request.get('/api/auth/get-session')
      expect(await session.json()).toBeNull()

      // WHEN: she asks for a new link there and opens it
      const fresh = await askForLinkOnThePage(page, mailpit, camille, page.url())
      await page.context().clearCookies()
      await openLink(page, fresh)

      // THEN: it brings her to the page she was going to in the first place
      await page.waitForURL((url) => url.pathname === '/deep')
      await expect(page.getByRole('heading', { name: 'Binding schedule' })).toBeVisible()
    }
  )

  test(
    'API-AUTH-MAGIC-LINK-PAGE-003: a sign-in page opened with an error in its address says a link expired only for a refused link’s error, and never prints what the address carries',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the member area
      await startServerWithSchema(memberAreaApp())

      // WHEN: the sign-in page is opened with the error a refused link carries
      await page.goto('/signin?error=INVALID_TOKEN')

      // THEN: it says the link has expired, in an alert, above the form
      await expect(page.getByRole('alert')).toContainText(LINK_EXPIRED)
      await expect(page.locator('#link-form input[type="email"]')).toBeVisible()

      // WHEN: it is opened with any other value, markup included
      const injected = '<img src=x onerror="document.title=1">Your account is locked'
      for (const error of ['SOMETHING_ELSE', injected]) {
        await page.goto(`/signin?error=${encodeURIComponent(error)}`)

        // THEN: no expired-link sentence, and nothing of the value reaches the page
        await expect(page.locator('#link-form input[type="email"]')).toBeVisible()
        await expect(page.getByText(LINK_EXPIRED)).toHaveCount(0)
        await expect(page.getByText('Your account is locked')).toHaveCount(0)
        await expect(page.locator('img[src="x"]')).toHaveCount(0)
        expect(await page.content()).not.toContain('SOMETHING_ELSE')
      }
    }
  )

  test(
    'API-AUTH-MAGIC-LINK-PAGE-004: a magic-link form that declares its email field shows its label, placeholder and help, and still mails the link',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema, createAuthenticatedMember, mailpit }) => {
      // GIVEN: the sign-in form declares its email field's words, and Camille is a signed-out member
      await startServerWithSchema(
        memberAreaApp({
          fields: [
            {
              field: 'email',
              label: 'Your workshop email',
              placeholder: 'name@atelier-reliure.example',
              description: 'We send a one-time link, valid for 15 minutes.',
              required: true,
            },
          ],
        })
      )
      const camille = mailpit.email('camille-fields')
      await createAuthenticatedMember({
        email: camille,
        password: MEMBER_PASSWORD,
        name: 'Camille Roux',
      })
      await page.context().clearCookies()

      // WHEN: the sign-in page is served
      const served = await (await page.request.get('/signin')).text()

      // THEN: the words are in the page as served, before any script runs
      expect(served).toContain('Your workshop email')
      expect(served).toContain('name@atelier-reliure.example')
      expect(served).toContain('We send a one-time link, valid for 15 minutes.')

      // WHEN: it is opened in the browser
      await page.goto('/signin')

      // THEN: the field carries the label, the placeholder, and the help as its description
      const field = page.getByLabel('Your workshop email')
      await expect(field).toHaveAttribute('type', 'email')
      await expect(field).toHaveAttribute('placeholder', 'name@atelier-reliure.example')
      await expect(field).toHaveAccessibleDescription(
        /We send a one-time link, valid for 15 minutes\./
      )
      await expect(page.getByText('Email', { exact: true })).toHaveCount(0)

      // WHEN: she asks for a link through that field
      await field.fill(camille)
      await page.getByRole('button', { name: 'Send my link' }).click()

      // THEN: the link is mailed to her
      await expect(page.getByText('Check your inbox')).toBeVisible()
      const email = await mailpit.waitForEmail((e) => e.To[0]?.Address === camille)
      expect(email.HTML || email.Text).toContain('magic-link/verify')
    }
  )
})
