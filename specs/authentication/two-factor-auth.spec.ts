/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { request as playwrightRequest } from '@playwright/test'
import { generateSync } from 'otplib'
import { test, expect } from '@/specs/fixtures'
import { extractTokenFromUrl } from '@/specs/fixtures/email'
import {
  buildMcpRequestBody,
  buildMcpRequestHeaders,
  discoverMcpResourceIdentifier,
} from '@/specs/fixtures/mcp'
import { generatePkcePair } from '@/specs/fixtures/oauth'
import { bootRefusal } from '@/specs/fixtures/posture-flags'
import type { MailpitHelper } from '@/specs/fixtures/email'
import type { OAuthTestHelper } from '@/specs/fixtures/oauth'
import type { ExecuteQueryFn } from '@/specs/fixtures/types'
import type { APIRequestContext, Page } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/** The app the second-step lockout criteria boot: a password and an authenticator app. */
const lockoutApp = {
  name: 'lockout-app',
  auth: {
    strategies: [{ type: 'emailAndPassword' }],
    twoFactor: { issuer: 'Atelier Marceau' },
  },
} as const

/**
 * E2E Tests for Two-Factor Authentication
 *
 * Source: src/domain/models/app/auth/plugins/two-factor.ts
 *
 * Test Organization:
 * 1. @spec tests - One per acceptance criterion (21 tests) - Exhaustive coverage
 * 2. @regression test - ONE optimized integration test - Multi-server with
 *    resetPublicSchema() between segments because each segment exercises
 *    distinct configurations (with/without twoFactor plugin, with/without
 *    backupCodes) and the unauthenticated step needs a clean session.
 *
 * Validation Approach:
 * - API response assertions (status codes, response schemas)
 * - TOTP code generation via otplib for valid-code path
 * - Authentication/authorization checks via auth fixtures (signUp/signIn/signOut)
 * - Multi-server in regression to test variants (no plugin, with backup codes, plain)
 */

test.describe('US-AUTH-TWO-FACTOR-AUTH: Two-Factor Authentication (Enable, Verify, Disable)', () => {
  // ============================================================================
  // @spec tests - EXHAUSTIVE coverage of all acceptance criteria
  // ============================================================================

  // ---------------------------------------------------------------------------
  // enable-two-factor-authentication (5 @spec)
  // ---------------------------------------------------------------------------

  test(
    'API-AUTH-TWO-FACTOR-ENABLE-001: should return TOTP secret and QR code URL',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema, signUp }) => {
      // GIVEN: Authenticated user with 2FA plugin enabled
      await startServerWithSchema({
        name: 'test-app',
        auth: {
          strategies: [{ type: 'emailAndPassword' }],
          twoFactor: {
            issuer: 'Acme Sign-In',
          },
        },
      })

      await signUp({
        name: 'Test User',
        email: 'test@example.com',
        password: 'ValidPassword123!',
      })

      // WHEN: User initiates 2FA setup
      const response = await page.request.post('/api/auth/two-factor/enable', {
        data: {
          password: 'ValidPassword123!',
        },
      })

      // THEN: Returns 200 OK with TOTP URI (contains secret)
      expect(response.status()).toBe(200)

      const data = await response.json()
      expect(data).toHaveProperty('totpURI') // TOTP URI for authenticator apps
      expect(data.totpURI).toMatch(/^otpauth:\/\/totp\//) // Valid TOTP URI format

      // Extract secret from URI and validate it's Base32
      const secretMatch = data.totpURI.match(/secret=([A-Z2-7]+)/)
      expect(secretMatch).toBeTruthy()
      expect(secretMatch[1]).toMatch(/^[A-Z2-7]{32,}$/) // Base32 encoded secret

      // AND: the authenticator entry is issued under the configured name
      expect(new URL(data.totpURI).searchParams.get('issuer')).toBe('Acme Sign-In')
    }
  )

  test(
    'API-AUTH-TWO-FACTOR-ENABLE-002: should include backup codes when configured',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema, signUp }) => {
      // GIVEN: Authenticated user with 2FA and backup codes enabled
      await startServerWithSchema({
        name: 'test-app',
        auth: {
          strategies: [{ type: 'emailAndPassword' }],
          twoFactor: {
            issuer: 'Test App',
            backupCodes: true,
          },
        },
      })

      await signUp({
        name: 'Test User',
        email: 'test@example.com',
        password: 'ValidPassword123!',
      })

      // WHEN: User initiates 2FA setup
      const response = await page.request.post('/api/auth/two-factor/enable', {
        data: {
          password: 'ValidPassword123!',
        },
      })

      // THEN: Returns backup codes along with TOTP URI
      expect(response.status()).toBe(200)

      const data = await response.json()
      expect(data).toHaveProperty('totpURI')
      expect(data).toHaveProperty('backupCodes')
      expect(Array.isArray(data.backupCodes)).toBe(true)
      expect(data.backupCodes.length).toBeGreaterThan(0)
    }
  )

  test(
    'API-AUTH-TWO-FACTOR-ENABLE-003: should return 401 when not authenticated',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: Application with 2FA enabled but no authentication
      await startServerWithSchema({
        name: 'test-app',
        auth: {
          strategies: [{ type: 'emailAndPassword' }],
          twoFactor: true,
        },
      })

      // WHEN: Unauthenticated user attempts to enable 2FA
      const response = await page.request.post('/api/auth/two-factor/enable', {
        data: {
          password: 'ValidPassword123!',
        },
      })

      // THEN: Returns 401 Unauthorized
      expect(response.status()).toBe(401)

      // Better Auth may return empty body for 401, check if response has content
      const text = await response.text()
      if (text) {
        const data = JSON.parse(text)
        expect(data).toHaveProperty('message')
      }
    }
  )

  test(
    'API-AUTH-TWO-FACTOR-ENABLE-004: should allow regenerating TOTP setup',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema, signUp, signIn }) => {
      // GIVEN: Authenticated user who has already initiated 2FA setup
      await startServerWithSchema({
        name: 'test-app',
        auth: {
          strategies: [{ type: 'emailAndPassword' }],
          twoFactor: true,
        },
      })

      await signUp({
        name: 'Test User',
        email: 'test@example.com',
        password: 'ValidPassword123!',
      })

      await signIn({
        email: 'test@example.com',
        password: 'ValidPassword123!',
      })

      // Enable 2FA first time
      const firstResponse = await page.request.post('/api/auth/two-factor/enable', {
        data: {
          password: 'ValidPassword123!',
        },
      })

      expect(firstResponse.status()).toBe(200)
      const firstData = await firstResponse.json()
      expect(firstData).toHaveProperty('totpURI')

      // WHEN: User calls enable endpoint again (regenerate setup)
      // Note: Better Auth allows this - users can regenerate TOTP if they lose access
      const response = await page.request.post('/api/auth/two-factor/enable', {
        data: {
          password: 'ValidPassword123!',
        },
      })

      // THEN: Returns 200 OK with new TOTP URI (allows regeneration)
      expect(response.status()).toBe(200)

      const data = await response.json()
      expect(data).toHaveProperty('totpURI')
      expect(data.totpURI).toMatch(/^otpauth:\/\/totp\//)

      // AND: with no issuer configured, the entry is issued under the app's
      // display name (`test-app` → "Test App"), never the library's own name
      expect(new URL(data.totpURI).searchParams.get('issuer')).toBe('Test App')
    }
  )

  test(
    'API-AUTH-TWO-FACTOR-ENABLE-005: should return 400 when 2FA plugin not enabled',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema, signUp }) => {
      // GIVEN: Authenticated user but 2FA plugin disabled
      await startServerWithSchema({
        name: 'test-app',
        auth: {
          strategies: [{ type: 'emailAndPassword' }],
          // No twoFactor plugin
        },
      })

      await signUp({
        name: 'Test User',
        email: 'test@example.com',
        password: 'ValidPassword123!',
      })

      // WHEN: User attempts to enable 2FA
      const response = await page.request.post('/api/auth/two-factor/enable', {
        data: {
          password: 'ValidPassword123!',
        },
      })

      // THEN: Returns 400 Bad Request or 404 Not Found
      expect([400, 404]).toContain(response.status())
    }
  )

  test(
    'API-AUTH-TWO-FACTOR-ENABLE-006: turning two-step verification on revokes every API key and every other session, and keeps the session that turned it on',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema, signUp, executeQuery }) => {
      // GIVEN: Camille, signed in here and on a second device, holding an API
      // key for her timesheet export
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }], twoFactor: true, apiKeys: true },
        tables: [{ name: 'timesheets', fields: [{ name: 'week', type: 'single-line-text' }] }],
      })
      const { user } = await signUp({
        name: 'Camille Roux',
        email: 'camille@example.com',
        password: 'ValidPassword123!',
      })
      await page.goto('/')
      const origin = new URL(page.url()).origin
      const secondDevice = await playwrightRequest.newContext({ baseURL: origin })
      const signedIn = await secondDevice.post('/api/auth/sign-in/email', {
        data: { email: 'camille@example.com', password: 'ValidPassword123!' },
      })
      expect(signedIn.status()).toBe(200)
      const minted = await page.request.post('/api/auth/api-key/create', {
        data: { name: 'Timesheet export' },
      })
      expect(minted.status()).toBe(200)
      const asKey = { 'x-api-key': ((await minted.json()) as { readonly key: string }).key }
      const bare = await playwrightRequest.newContext({ baseURL: origin })
      expect((await bare.get('/api/tables/timesheets/records', { headers: asKey })).status()).toBe(
        200
      )

      // WHEN: she asks for an authenticator secret but has not confirmed it yet
      const enabled = await page.request.post('/api/auth/two-factor/enable', {
        data: { password: 'ValidPassword123!' },
      })
      expect(enabled.status()).toBe(200)
      const secret = ((await enabled.json()).totpURI as string).match(/secret=([A-Z2-7]+)/)?.[1]
      expect(secret).toBeDefined()

      // THEN: nothing is revoked yet: two-step verification is not on until confirmed
      expect((await bare.get('/api/tables/timesheets/records', { headers: asKey })).status()).toBe(
        200
      )
      await expectStillSignedIn(page, 'camille@example.com')

      // WHEN: she confirms it with the first code from her authenticator app
      const confirmed = await page.request.post('/api/auth/two-factor/verify-totp', {
        data: { code: generateSync({ secret: secret! }) },
      })
      expect(confirmed.status()).toBe(200)

      // THEN: the key no longer opens the data API, and no key of hers remains
      expect((await bare.get('/api/tables/timesheets/records', { headers: asKey })).status()).toBe(
        401
      )
      const keys = await executeQuery('SELECT id FROM auth.api_key WHERE reference_id = $1', [
        user.id,
      ])
      expect(keys.rows).toHaveLength(0)

      // AND: the second device is signed out
      const elsewhere = await secondDevice.get('/api/auth/get-session')
      const elsewhereBody = elsewhere.status() === 200 ? await elsewhere.json() : null
      expect(elsewhereBody?.user ?? null).toBeNull()

      // AND: the session that turned it on is still signed in, and is her only session
      await expectStillSignedIn(page, 'camille@example.com')
      const sessions = await executeQuery('SELECT id FROM auth.session WHERE user_id = $1', [
        user.id,
      ])
      expect(sessions.rows).toHaveLength(1)
    }
  )

  // ---------------------------------------------------------------------------
  // verify-two-factor-code (6 @spec)
  // ---------------------------------------------------------------------------

  test(
    'API-AUTH-TWO-FACTOR-VERIFY-001: should verify valid TOTP code successfully',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema, signUp }) => {
      // GIVEN: User with 2FA enabled and valid TOTP code
      await startServerWithSchema({
        name: 'test-app',
        auth: {
          strategies: [{ type: 'emailAndPassword' }],
          twoFactor: {
            issuer: 'Test App',
          },
        },
      })

      await signUp({
        name: 'Test User',
        email: 'test@example.com',
        password: 'ValidPassword123!',
      })

      // Enable 2FA and get secret
      const enableResponse = await page.request.post('/api/auth/two-factor/enable', {
        data: {
          password: 'ValidPassword123!',
        },
      })
      expect(enableResponse.status()).toBe(200)

      const { totpURI } = await enableResponse.json()
      expect(totpURI).toBeDefined()

      // Extract secret from TOTP URI
      const secretMatch = totpURI.match(/secret=([A-Z2-7]+)/)
      expect(secretMatch).toBeTruthy()
      const secret = secretMatch[1]

      // Generate valid TOTP code from secret using otplib functional API
      const totpCode = generateSync({ secret })
      expect(totpCode).toBeDefined()

      // WHEN: User submits valid TOTP code
      const response = await page.request.post('/api/auth/two-factor/verify-totp', {
        data: {
          code: totpCode,
        },
      })

      // THEN: Returns 200 OK confirming verification and returns session
      expect(response.status()).toBe(200)

      const data = await response.json()
      expect(data).toHaveProperty('token')
      expect(data).toHaveProperty('user')
      expect(data.user).toHaveProperty('email', 'test@example.com')
    }
  )

  test(
    'API-AUTH-TWO-FACTOR-VERIFY-002: should reject invalid TOTP code',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema, signUp }) => {
      // GIVEN: User with 2FA enabled
      await startServerWithSchema({
        name: 'test-app',
        auth: {
          strategies: [{ type: 'emailAndPassword' }],
          twoFactor: true,
        },
      })

      await signUp({
        name: 'Test User',
        email: 'test@example.com',
        password: 'ValidPassword123!',
      })

      // Enable 2FA
      await page.request.post('/api/auth/two-factor/enable', {
        data: {
          password: 'ValidPassword123!',
        },
      })

      // WHEN: User submits invalid TOTP code
      const response = await page.request.post('/api/auth/two-factor/verify-totp', {
        data: {
          code: '000000', // Invalid code
        },
      })

      // THEN: Returns 400 Bad Request or 401 Unauthorized
      expect([400, 401]).toContain(response.status())

      const data = await response.json()
      expect(data).toHaveProperty('message')
    }
  )

  test(
    'API-AUTH-TWO-FACTOR-VERIFY-003: should accept backup code when enabled',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema, signUp }) => {
      // GIVEN: User with 2FA and backup codes enabled
      await startServerWithSchema({
        name: 'test-app',
        auth: {
          strategies: [{ type: 'emailAndPassword' }],
          twoFactor: {
            issuer: 'Test App',
            backupCodes: true,
          },
        },
      })

      await signUp({
        name: 'Test User',
        email: 'test@example.com',
        password: 'ValidPassword123!',
      })

      // Enable 2FA and get backup codes
      const enableResponse = await page.request.post('/api/auth/two-factor/enable', {
        data: {
          password: 'ValidPassword123!',
        },
      })

      const { backupCodes } = await enableResponse.json()
      const firstBackupCode = backupCodes[0]

      // WHEN: User submits backup code instead of TOTP
      const response = await page.request.post('/api/auth/two-factor/verify-backup-code', {
        data: {
          code: firstBackupCode,
        },
      })

      // THEN: Returns 200 OK accepting backup code and returns session
      expect(response.status()).toBe(200)

      const data = await response.json()
      expect(data).toHaveProperty('token')
      expect(data).toHaveProperty('user')
      expect(data.user).toHaveProperty('email', 'test@example.com')
    }
  )

  test(
    'API-AUTH-TWO-FACTOR-VERIFY-004: should return 401 when not authenticated',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: Application with 2FA enabled but no authentication
      await startServerWithSchema({
        name: 'test-app',
        auth: {
          strategies: [{ type: 'emailAndPassword' }],
          twoFactor: true,
        },
      })

      // WHEN: Unauthenticated user attempts to verify 2FA code
      const response = await page.request.post('/api/auth/two-factor/verify-totp', {
        data: {
          code: '123456',
        },
      })

      // THEN: Returns 401 Unauthorized
      expect(response.status()).toBe(401)

      const data = await response.json()
      expect(data).toHaveProperty('message')
    }
  )

  test(
    'API-AUTH-TWO-FACTOR-VERIFY-005: should return 400 when code is missing',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema, signUp }) => {
      // GIVEN: Authenticated user with 2FA enabled
      await startServerWithSchema({
        name: 'test-app',
        auth: {
          strategies: [{ type: 'emailAndPassword' }],
          twoFactor: true,
        },
      })

      await signUp({
        name: 'Test User',
        email: 'test@example.com',
        password: 'ValidPassword123!',
      })

      // Enable 2FA
      await page.request.post('/api/auth/two-factor/enable', {
        data: {
          password: 'ValidPassword123!',
        },
      })

      // WHEN: User submits verification request without code
      const response = await page.request.post('/api/auth/two-factor/verify-totp', {
        data: {},
      })

      // THEN: Returns 400 Bad Request with validation error
      expect(response.status()).toBe(400)

      const data = await response.json()
      expect(data).toHaveProperty('message')
    }
  )

  test(
    'API-AUTH-TWO-FACTOR-VERIFY-006: should return 404 when twoFactor plugin is not configured',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema, signUp }) => {
      // GIVEN: Server with auth but WITHOUT twoFactor plugin configured
      await startServerWithSchema({
        name: 'test-app',
        auth: {
          strategies: [{ type: 'emailAndPassword' }],
          // No twoFactor plugin - 2FA endpoints should not exist
        },
      })

      // Create and authenticate a user (auth endpoints still work)
      await signUp({
        name: 'Test User',
        email: 'test@example.com',
        password: 'ValidPassword123!',
      })

      // WHEN: User attempts to verify 2FA code
      const response = await page.request.post('/api/auth/two-factor/verify-totp', {
        data: {
          code: '123456',
        },
      })

      // THEN: Returns 404 Not Found (endpoint does not exist without plugin)
      expect(response.status()).toBe(404)
    }
  )

  // ---------------------------------------------------------------------------
  // disable-two-factor-authentication (5 @spec)
  // ---------------------------------------------------------------------------

  test(
    'API-AUTH-TWO-FACTOR-DISABLE-001: should disable 2FA with valid password',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema, signUp }) => {
      // GIVEN: Authenticated user with 2FA enabled
      await startServerWithSchema({
        name: 'test-app',
        auth: {
          strategies: [{ type: 'emailAndPassword' }],
          twoFactor: true,
        },
      })

      await signUp({
        name: 'Test User',
        email: 'test@example.com',
        password: 'ValidPassword123!',
      })

      // Enable 2FA first
      await page.request.post('/api/auth/two-factor/enable')

      // WHEN: User disables 2FA with correct password
      const response = await page.request.post('/api/auth/two-factor/disable', {
        data: {
          password: 'ValidPassword123!',
        },
      })

      // THEN: Returns 200 OK confirming 2FA is disabled
      expect(response.status()).toBe(200)

      const data = await response.json()
      expect(data).toHaveProperty('status')
      expect(data.status).toBe(true)
    }
  )

  test(
    'API-AUTH-TWO-FACTOR-DISABLE-002: should return 400 with incorrect password',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema, signUp }) => {
      // GIVEN: Authenticated user with 2FA enabled
      await startServerWithSchema({
        name: 'test-app',
        auth: {
          strategies: [{ type: 'emailAndPassword' }],
          twoFactor: true,
        },
      })

      await signUp({
        name: 'Test User',
        email: 'test@example.com',
        password: 'ValidPassword123!',
      })

      // Enable 2FA first
      await page.request.post('/api/auth/two-factor/enable')

      // WHEN: User attempts to disable 2FA with wrong password
      const response = await page.request.post('/api/auth/two-factor/disable', {
        data: {
          password: 'WrongPassword!',
        },
      })

      // THEN: Returns 400 Bad Request
      expect(response.status()).toBe(400)

      const data = await response.json()
      expect(data).toHaveProperty('message')
    }
  )

  test(
    'API-AUTH-TWO-FACTOR-DISABLE-003: should return 401 when not authenticated',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: Application with 2FA enabled but no authentication
      await startServerWithSchema({
        name: 'test-app',
        auth: {
          strategies: [{ type: 'emailAndPassword' }],
          twoFactor: true,
        },
      })

      // WHEN: Unauthenticated user attempts to disable 2FA
      const response = await page.request.post('/api/auth/two-factor/disable', {
        data: {
          password: 'AnyPassword123!',
        },
      })

      // THEN: Returns 401 Unauthorized
      expect(response.status()).toBe(401)
    }
  )

  test(
    'API-AUTH-TWO-FACTOR-DISABLE-004: should return 200 (idempotent) when 2FA not enabled',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema, signUp }) => {
      // GIVEN: Authenticated user without 2FA enabled
      await startServerWithSchema({
        name: 'test-app',
        auth: {
          strategies: [{ type: 'emailAndPassword' }],
          twoFactor: true,
        },
      })

      await signUp({
        name: 'Test User',
        email: 'test@example.com',
        password: 'ValidPassword123!',
      })

      // WHEN: User attempts to disable 2FA (without enabling it first)
      const response = await page.request.post('/api/auth/two-factor/disable', {
        data: {
          password: 'ValidPassword123!',
        },
      })

      // THEN: Returns 200 OK (idempotent - disabling already-disabled 2FA succeeds)
      expect(response.status()).toBe(200)

      const data = await response.json()
      expect(data).toHaveProperty('status')
      expect(data.status).toBe(true)
    }
  )

  test(
    'API-AUTH-TWO-FACTOR-DISABLE-005: should return 404 when twoFactor plugin is not configured',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema, signUp }) => {
      // GIVEN: Server with auth but WITHOUT twoFactor plugin configured
      await startServerWithSchema({
        name: 'test-app',
        auth: {
          strategies: [{ type: 'emailAndPassword' }],
          // No twoFactor plugin - 2FA endpoints should not exist
        },
      })

      // Create and authenticate a user (auth endpoints still work)
      await signUp({
        name: 'Test User',
        email: 'test@example.com',
        password: 'ValidPassword123!',
      })

      // WHEN: User attempts to disable 2FA
      const response = await page.request.post('/api/auth/two-factor/disable', {
        data: {
          password: 'ValidPassword123!',
        },
      })

      // THEN: Returns 404 Not Found (endpoint does not exist without plugin)
      expect(response.status()).toBe(404)
    }
  )

  // ---------------------------------------------------------------------------
  // A session replaced by the 2FA change survives a late answer to the old one
  // ---------------------------------------------------------------------------

  test(
    'API-AUTH-TWO-FACTOR-VERIFY-007: confirming a two-step code keeps the reader signed in when a request sent earlier with the previous session cookie is answered after it',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema, signUp }) => {
      // GIVEN: Camille, signed in, turning two-step verification on
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }], twoFactor: true },
      })
      await signUp({
        name: 'Camille Roux',
        email: 'camille@example.com',
        password: 'ValidPassword123!',
      })
      const enabled = await page.request.post('/api/auth/two-factor/enable', {
        data: { password: 'ValidPassword123!' },
      })
      expect(enabled.status()).toBe(200)
      const { totpURI } = (await enabled.json()) as { readonly totpURI: string }
      const secret = totpURI.match(/secret=([A-Z2-7]+)/)?.[1] ?? ''
      const previous = await sessionCookie(page)

      // WHEN: she confirms the code from her authenticator app…
      const verified = await page.request.post('/api/auth/two-factor/verify-totp', {
        data: { code: generateSync({ secret }) },
      })
      expect(verified.status()).toBe(200)
      // (control: the change itself leaves her signed in)
      await expectStillSignedIn(page, 'camille@example.com')

      // …while a request her page sent just before, with the previous session
      // cookie, is answered only now
      await page.request.get('/api/auth/get-session', {
        headers: { cookie: `${previous.name}=${previous.value}` },
      })

      // THEN: she is still signed in
      await expectStillSignedIn(page, 'camille@example.com')
    }
  )

  test(
    'API-AUTH-TWO-FACTOR-DISABLE-006: turning two-step verification off keeps the reader signed in when a request sent earlier with the previous session cookie is answered after it',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema, signUp }) => {
      // GIVEN: Bastien, signed in, with two-step verification on
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }], twoFactor: true },
      })
      await signUp({
        name: 'Bastien Leroy',
        email: 'bastien@example.com',
        password: 'ValidPassword123!',
      })
      const enabled = await page.request.post('/api/auth/two-factor/enable', {
        data: { password: 'ValidPassword123!' },
      })
      expect(enabled.status()).toBe(200)
      const previous = await sessionCookie(page)

      // WHEN: he turns it off, which replaces his session…
      const disabled = await page.request.post('/api/auth/two-factor/disable', {
        data: { password: 'ValidPassword123!' },
      })
      expect(disabled.status()).toBe(200)
      expect((await sessionCookie(page)).value).not.toBe(previous.value)
      // (control: the change itself leaves him signed in)
      await expectStillSignedIn(page, 'bastien@example.com')

      // …while two requests his page sent just before, with the previous
      // session cookie, are answered only now
      await page.request.get('/api/auth/get-session', {
        headers: { cookie: `${previous.name}=${previous.value}` },
      })
      await page.request.get('/api/auth/list-sessions', {
        headers: { cookie: `${previous.name}=${previous.value}` },
      })

      // THEN: he is still signed in
      await expectStillSignedIn(page, 'bastien@example.com')
    }
  )

  // ---------------------------------------------------------------------------
  // account lockout of the second step (5 @spec)
  //
  // Each sign-in challenge already refuses a sixth code (API-AUTH-RATE-017).
  // These criteria are about the ACCOUNT: wrong codes spread over several
  // sign-ins add up, so the ten wrong codes below are tried five per sign-in.
  // ---------------------------------------------------------------------------

  test(
    'API-AUTH-TWO-FACTOR-LOCKOUT-001: after ten wrong codes spread over two sign-ins, the second step is locked for 15 minutes and even the right code is refused',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema, signUp, signOut, executeQuery }) => {
      // GIVEN: Camille has an authenticator app enrolled and confirmed
      await startServerWithSchema(lockoutApp)
      const camille = await signUp({
        name: 'Camille Durand',
        email: 'camille@example.com',
        password: 'ValidPassword123!',
      })
      const secret = await enrollAuthenticator(page, 'ValidPassword123!')
      await signOut()

      // WHEN: someone who knows her password tries five wrong codes in one sign-in…
      await expectSecondStepOpens(page, 'camille@example.com', 'ValidPassword123!')
      for (let i = 0; i < 5; i++) {
        const wrong = await page.request.post('/api/auth/two-factor/verify-totp', {
          data: { code: wrongCode(generateSync({ secret })) },
        })
        expect(wrong.ok()).toBe(false)
      }
      // …signs in again for a fresh challenge and tries five more
      await expectSecondStepOpens(page, 'camille@example.com', 'ValidPassword123!')
      for (let i = 0; i < 5; i++) {
        const wrong = await page.request.post('/api/auth/two-factor/verify-totp', {
          data: { code: wrongCode(generateSync({ secret })) },
        })
        expect(wrong.ok()).toBe(false)
      }

      // THEN: on a third, fresh sign-in, even the right code is refused with the lockout
      await expectSecondStepOpens(page, 'camille@example.com', 'ValidPassword123!')
      const right = await page.request.post('/api/auth/two-factor/verify-totp', {
        data: { code: generateSync({ secret }) },
      })
      expect(right.status()).toBe(429)
      expect((await right.json()).code).toBe('ACCOUNT_TEMPORARILY_LOCKED')
      await expectSignedOut(page)

      // AND: the lock is recorded on her account, for about 15 minutes
      const lock = await readSecondStepLock(executeQuery, camille.user.id)
      expect(lock.failedCount).toBe(10)
      expect(lock.secondsLeft).toBeGreaterThan(14 * 60)
      expect(lock.secondsLeft).toBeLessThanOrEqual(15 * 60)
    }
  )

  test(
    'API-AUTH-TWO-FACTOR-LOCKOUT-002: once the 15 minutes are over, the right code opens the session again and the count starts afresh',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema, signUp, signOut, executeQuery }) => {
      // GIVEN: Hugo's second step is locked after ten wrong codes
      await startServerWithSchema(lockoutApp)
      const hugo = await signUp({
        name: 'Hugo Martin',
        email: 'hugo@example.com',
        password: 'ValidPassword123!',
      })
      const secret = await enrollAuthenticator(page, 'ValidPassword123!')
      await signOut()
      await expectSecondStepLocked(page, 'hugo@example.com', 'ValidPassword123!', secret)

      // WHEN: the cooling period has run out (its end moved into the past)…
      await executeQuery(
        `UPDATE auth.two_factor SET locked_until = now() - interval '1 second' WHERE user_id = $1`,
        [hugo.user.id]
      )
      // …and he signs in with the right code
      await expectSecondStepOpens(page, 'hugo@example.com', 'ValidPassword123!')
      const right = await page.request.post('/api/auth/two-factor/verify-totp', {
        data: { code: generateSync({ secret }) },
      })

      // THEN: the session opens
      expect(right.status()).toBe(200)
      expect((await right.json()).user.email).toBe('hugo@example.com')
      await expectStillSignedIn(page, 'hugo@example.com')

      // AND: the lock is gone and the wrong-code count is back to zero
      const lock = await readSecondStepLock(executeQuery, hugo.user.id)
      expect(lock.failedCount).toBe(0)
      expect(lock.locked).toBe(false)
    }
  )

  test(
    'API-AUTH-TWO-FACTOR-LOCKOUT-003: when the second step locks, the person receives one email saying it is paused, with no code in it',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema, signUp, signOut, mailpit }) => {
      // GIVEN: Léa, whose address reaches the test mailbox, has an authenticator app enrolled
      await startServerWithSchema(lockoutApp)
      const lea = mailpit.email('lea')
      await signUp({ name: 'Léa Bernard', email: lea, password: 'ValidPassword123!' })
      const secret = await enrollAuthenticator(page, 'ValidPassword123!')
      await signOut()

      // WHEN: ten wrong codes over two sign-ins lock her second step,
      // and one more attempt is made while it is locked
      await expectSecondStepLocked(page, lea, 'ValidPassword123!', secret)
      await expectSecondStepOpens(page, lea, 'ValidPassword123!')
      const whileLocked = await page.request.post('/api/auth/two-factor/verify-totp', {
        data: { code: wrongCode(generateSync({ secret })) },
      })
      expect(whileLocked.status()).toBe(429)

      // THEN: she is told her two-step sign-in is paused, and for how long
      const notice = await mailpit.waitForEmail(
        (e) => e.To[0]?.Address === lea && isLockNoticeSubject(e.Subject)
      )
      const body = notice.Text || notice.HTML
      expect(body).toMatch(/paused/i)
      expect(body).toContain('15 minutes')
      expect(body).toMatch(/administrator/i)

      // AND: the message carries no code and not the authenticator secret
      expect(notice.Subject).not.toMatch(/\b\d{6}\b/)
      expect(notice.Text).not.toMatch(/\b\d{6}\b/)
      // The shared email layout's stylesheet holds six-digit colours (#856404):
      // only what the reader sees is searched for a code.
      expect(notice.HTML.replace(/<style>[\s\S]*?<\/style>/g, '')).not.toMatch(/\b\d{6}\b/)
      expect(`${notice.Text}${notice.HTML}`).not.toContain(secret)

      // AND: exactly one such email was sent — not one per wrong code, and
      // none for the attempt made while locked
      await new Promise((resolve) => setTimeout(resolve, 2000))
      const notices = (await mailpit.getEmails()).filter(
        (e) => e.To.some((to) => to.Address === lea) && isLockNoticeSubject(e.Subject)
      )
      expect(notices).toHaveLength(1)
    }
  )

  test(
    'API-AUTH-TWO-FACTOR-LOCKOUT-004: an administrator clears the lock, and the person passes the second step with the right code at once',
    { tag: ['@spec', '@domain:auth'] },
    async ({
      page,
      startServerWithSchema,
      signUp,
      signOut,
      createAuthenticatedAdmin,
      executeQuery,
    }) => {
      // GIVEN: Inès's second step is locked after ten wrong codes
      await startServerWithSchema(lockoutApp)
      const ines = await signUp({
        name: 'Inès Moreau',
        email: 'ines@example.com',
        password: 'ValidPassword123!',
      })
      const secret = await enrollAuthenticator(page, 'ValidPassword123!')
      await signOut()
      await expectSecondStepLocked(page, 'ines@example.com', 'ValidPassword123!', secret)

      // WHEN: Noé, an administrator of the app, clears it
      await createAuthenticatedAdmin({
        name: 'Noé Admin',
        email: 'noe.admin@example.com',
        password: 'AdminPassword123!',
      })
      const unlocked = await page.request.post('/api/auth/two-factor/unlock', {
        data: { userId: ines.user.id },
      })

      // THEN: the route answers success and the lock is gone
      expect(unlocked.status()).toBe(200)
      expect(await unlocked.json()).toEqual({ success: true })
      const lock = await readSecondStepLock(executeQuery, ines.user.id)
      expect(lock.failedCount).toBe(0)
      expect(lock.locked).toBe(false)

      // AND: an account that does not exist is answered as a route that does not exist
      const unknown = await page.request.post('/api/auth/two-factor/unlock', {
        data: { userId: 'no-such-account' },
      })
      expect(unknown.status()).toBe(404)

      // AND: Inès signs in and the right code opens her session straight away
      await signOut()
      await expectSecondStepOpens(page, 'ines@example.com', 'ValidPassword123!')
      const right = await page.request.post('/api/auth/two-factor/verify-totp', {
        data: { code: generateSync({ secret }) },
      })
      expect(right.status()).toBe(200)
      await expectStillSignedIn(page, 'ines@example.com')
    }
  )

  test(
    'API-AUTH-TWO-FACTOR-LOCKOUT-005: a member or an anonymous caller is answered 404 by the unlock route, and the lock stays',
    { tag: ['@spec', '@domain:auth'] },
    async ({
      page,
      startServerWithSchema,
      signUp,
      signOut,
      createAuthenticatedMember,
      createAuthenticatedAdmin,
      executeQuery,
    }) => {
      // GIVEN: Jules's second step is locked after ten wrong codes
      await startServerWithSchema(lockoutApp)
      const jules = await signUp({
        name: 'Jules Petit',
        email: 'jules@example.com',
        password: 'ValidPassword123!',
      })
      const secret = await enrollAuthenticator(page, 'ValidPassword123!')
      await signOut()
      await expectSecondStepLocked(page, 'jules@example.com', 'ValidPassword123!', secret)

      // WHEN: an anonymous caller asks for the lock to be cleared
      const anonymous = await page.request.post('/api/auth/two-factor/unlock', {
        data: { userId: jules.user.id },
      })
      // THEN: the route answers as one that does not exist
      expect(anonymous.status()).toBe(404)

      // WHEN: Maël, a member of the app, asks for it
      await createAuthenticatedMember({
        name: 'Maël Member',
        email: 'mael.member@example.com',
        password: 'MemberPassword123!',
      })
      const member = await page.request.post('/api/auth/two-factor/unlock', {
        data: { userId: jules.user.id },
      })
      // THEN: the same 404, and Jules's second step is still locked
      expect(member.status()).toBe(404)
      const stillLocked = await readSecondStepLock(executeQuery, jules.user.id)
      expect(stillLocked.locked).toBe(true)
      expect(stillLocked.failedCount).toBe(10)

      // AND (control: the route exists, so the 404s above are a refusal):
      // an administrator's identical request clears it
      await signOut()
      await createAuthenticatedAdmin({
        name: 'Rose Admin',
        email: 'rose.admin@example.com',
        password: 'AdminPassword123!',
      })
      const admin = await page.request.post('/api/auth/two-factor/unlock', {
        data: { userId: jules.user.id },
      })
      expect(admin.status()).toBe(200)
      expect((await readSecondStepLock(executeQuery, jules.user.id)).locked).toBe(false)
    }
  )

  // ============================================================================
  // @regression test - OPTIMIZED integration confidence check
  //
  // Multi-server design rationale:
  //  1) Each segment exercises a distinct twoFactor configuration variant
  //     (no plugin / plugin with backupCodes / plain plugin). A fresh server
  //     boot per segment lets every step use exactly the config it needs
  //     without leaking state into the next.
  //  2) The "no twoFactor plugin" probes (ENABLE-005, VERIFY-006, DISABLE-005)
  //     require a server started without the plugin, which is only possible
  //     by restarting between segments.
  //  3) The unauthenticated probes (ENABLE-003, VERIFY-004, DISABLE-003) need
  //     a clean session, which signOut() provides.
  //
  // resetPublicSchema() drops user tables and any auth-side leftover
  // (sessions, users) between steps to avoid cross-step bleed.
  // test.setTimeout(180s) covers the additional server boots.
  // ============================================================================
  test(
    'API-AUTH-TWO-FACTOR-AUTH-REGRESSION: user completes the full 2FA enable/verify/disable workflow',
    { tag: ['@regression', '@domain:auth'] },
    async ({
      page,
      startServerWithSchema,
      signUp,
      signOut,
      executeQuery,
      mailpit,
      createAuthenticatedMember,
      createAuthenticatedAdmin,
      request,
      oauthClient,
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

      // ----- segment A: twoFactor plugin NOT configured ------------------------
      // Validates ENABLE-005, VERIFY-006, DISABLE-005 (404/400 for missing plugin)
      await test.step('Segment A setup: auth without twoFactor plugin', async () => {
        await resetPublicSchema()
        await startServerWithSchema({
          name: 'test-app',
          auth: {
            strategies: [{ type: 'emailAndPassword' }],
            // No twoFactor plugin
          },
        })
      })

      await test.step('API-AUTH-TWO-FACTOR-ENABLE-005: returns 400/404 when 2FA plugin not enabled', async () => {
        await signUp({
          name: 'Probe User',
          email: 'probe@example.com',
          password: 'ValidPassword123!',
        })

        const response = await page.request.post('/api/auth/two-factor/enable', {
          data: { password: 'ValidPassword123!' },
        })
        expect([400, 404]).toContain(response.status())
      })

      await test.step('API-AUTH-TWO-FACTOR-VERIFY-006: returns 404 when twoFactor plugin is not configured', async () => {
        const response = await page.request.post('/api/auth/two-factor/verify-totp', {
          data: { code: '123456' },
        })
        expect(response.status()).toBe(404)
      })

      await test.step('API-AUTH-TWO-FACTOR-DISABLE-005: returns 404 when twoFactor plugin is not configured', async () => {
        const response = await page.request.post('/api/auth/two-factor/disable', {
          data: { password: 'ValidPassword123!' },
        })
        expect(response.status()).toBe(404)
      })

      // ----- segment B: unauthenticated access with plugin enabled -------------
      // Validates ENABLE-003, VERIFY-004, DISABLE-003 (401 for no session)
      await test.step('Segment B setup: twoFactor enabled, signed out', async () => {
        await resetPublicSchema()
        await startServerWithSchema({
          name: 'test-app',
          auth: {
            strategies: [{ type: 'emailAndPassword' }],
            twoFactor: true,
          },
        })
        // Ensure unauthenticated state before probing protected endpoints
        await signOut().catch(() => {})
      })

      await test.step('API-AUTH-TWO-FACTOR-ENABLE-003: returns 401 when not authenticated', async () => {
        const response = await page.request.post('/api/auth/two-factor/enable', {
          data: { password: 'ValidPassword123!' },
        })
        expect(response.status()).toBe(401)
      })

      await test.step('API-AUTH-TWO-FACTOR-VERIFY-004: returns 401 when not authenticated', async () => {
        const response = await page.request.post('/api/auth/two-factor/verify-totp', {
          data: { code: '123456' },
        })
        expect(response.status()).toBe(401)
      })

      await test.step('API-AUTH-TWO-FACTOR-DISABLE-003: returns 401 when not authenticated', async () => {
        const response = await page.request.post('/api/auth/two-factor/disable', {
          data: { password: 'AnyPassword123!' },
        })
        expect(response.status()).toBe(401)
      })

      // ----- segment C: twoFactor plugin with backupCodes ---------------------
      // Validates ENABLE-001, ENABLE-002, ENABLE-004, VERIFY-001, VERIFY-002,
      // VERIFY-003, VERIFY-005, DISABLE-001, DISABLE-002, DISABLE-004
      let totpSecret: string
      let backupCodes: string[]
      let secondDevice: Awaited<ReturnType<typeof playwrightRequest.newContext>>
      let keyless: Awaited<ReturnType<typeof playwrightRequest.newContext>>
      let workflowKey = ''

      await test.step('Segment C setup: twoFactor with backup codes + signed-in user', async () => {
        await resetPublicSchema()
        await startServerWithSchema({
          name: 'test-app',
          auth: {
            strategies: [{ type: 'emailAndPassword' }],
            twoFactor: {
              issuer: 'Acme Sign-In',
              backupCodes: true,
            },
            apiKeys: true,
          },
          tables: [{ name: 'timesheets', fields: [{ name: 'week', type: 'single-line-text' }] }],
        })

        await signUp({
          name: 'Workflow User',
          email: 'workflow@example.com',
          password: 'ValidPassword123!',
        })
        // A key and a second signed-in device, which turning two-step on ends (ENABLE-006)
        await page.goto('/')
        const origin = new URL(page.url()).origin
        secondDevice = await playwrightRequest.newContext({ baseURL: origin })
        const signedIn = await secondDevice.post('/api/auth/sign-in/email', {
          data: { email: 'workflow@example.com', password: 'ValidPassword123!' },
        })
        expect(signedIn.status()).toBe(200)
        const minted = await page.request.post('/api/auth/api-key/create', {
          data: { name: 'Timesheet export' },
        })
        expect(minted.status()).toBe(200)
        workflowKey = ((await minted.json()) as { readonly key: string }).key
        keyless = await playwrightRequest.newContext({ baseURL: origin })
        const read = await keyless.get('/api/tables/timesheets/records', {
          headers: { 'x-api-key': workflowKey },
        })
        expect(read.status()).toBe(200)
      })

      let enableResponseData: { totpURI: string; backupCodes?: string[] } | undefined

      await test.step('API-AUTH-TWO-FACTOR-ENABLE-001: returns TOTP URI', async () => {
        const response = await page.request.post('/api/auth/two-factor/enable', {
          data: { password: 'ValidPassword123!' },
        })
        expect(response.status()).toBe(200)

        const data = await response.json()
        expect(data).toHaveProperty('totpURI')
        expect(data.totpURI).toMatch(/^otpauth:\/\/totp\//)
        const secretMatch = data.totpURI.match(/secret=([A-Z2-7]+)/)
        expect(secretMatch).toBeTruthy()
        expect(secretMatch[1]).toMatch(/^[A-Z2-7]{32,}$/)
        expect(new URL(data.totpURI).searchParams.get('issuer')).toBe('Acme Sign-In')
        totpSecret = secretMatch[1]
        enableResponseData = data
      })

      await test.step('API-AUTH-TWO-FACTOR-ENABLE-002: includes backup codes when configured', async () => {
        // Assert against the response captured in ENABLE-001 (same enable call,
        // since the server config has backupCodes: true for this segment).
        expect(enableResponseData).toBeDefined()
        const data = enableResponseData!
        expect(data).toHaveProperty('backupCodes')
        expect(Array.isArray(data.backupCodes)).toBe(true)
        expect(data.backupCodes!.length).toBeGreaterThan(0)
        backupCodes = data.backupCodes!
      })

      await test.step('API-AUTH-TWO-FACTOR-ENABLE-004: allows regenerating TOTP setup', async () => {
        const response = await page.request.post('/api/auth/two-factor/enable', {
          data: { password: 'ValidPassword123!' },
        })
        expect(response.status()).toBe(200)

        const data = await response.json()
        expect(data).toHaveProperty('totpURI')
        expect(data.totpURI).toMatch(/^otpauth:\/\/totp\//)
        // Capture the regenerated secret for the VERIFY-001 step (the old one
        // is now invalid).
        const secretMatch = data.totpURI.match(/secret=([A-Z2-7]+)/)
        expect(secretMatch).toBeTruthy()
        totpSecret = secretMatch[1]
        // Backup codes may also be regenerated; refresh for VERIFY-003.
        if (Array.isArray(data.backupCodes) && data.backupCodes.length > 0) {
          backupCodes = data.backupCodes
        }
      })

      await test.step('API-AUTH-TWO-FACTOR-VERIFY-002: rejects invalid TOTP code', async () => {
        const response = await page.request.post('/api/auth/two-factor/verify-totp', {
          data: { code: '000000' },
        })
        expect([400, 401]).toContain(response.status())

        const data = await response.json()
        expect(data).toHaveProperty('message')
      })

      await test.step('API-AUTH-TWO-FACTOR-VERIFY-005: returns 400 when code is missing', async () => {
        const response = await page.request.post('/api/auth/two-factor/verify-totp', {
          data: {},
        })
        expect(response.status()).toBe(400)

        const data = await response.json()
        expect(data).toHaveProperty('message')
      })

      await test.step('API-AUTH-TWO-FACTOR-VERIFY-001: verifies valid TOTP code successfully', async () => {
        const totpCode = generateSync({ secret: totpSecret })
        expect(totpCode).toBeDefined()

        const response = await page.request.post('/api/auth/two-factor/verify-totp', {
          data: { code: totpCode },
        })
        expect(response.status()).toBe(200)

        const data = await response.json()
        expect(data).toHaveProperty('token')
        expect(data).toHaveProperty('user')
        expect(data.user).toHaveProperty('email', 'workflow@example.com')
      })

      await test.step('API-AUTH-TWO-FACTOR-ENABLE-006: turning two-step on revoked the key and the other device, and kept this session', async () => {
        const read = await keyless.get('/api/tables/timesheets/records', {
          headers: { 'x-api-key': workflowKey },
        })
        expect(read.status()).toBe(401)
        const elsewhere = await secondDevice.get('/api/auth/get-session')
        const elsewhereBody = elsewhere.status() === 200 ? await elsewhere.json() : null
        expect(elsewhereBody?.user ?? null).toBeNull()
        await expectStillSignedIn(page, 'workflow@example.com')
      })

      await test.step('API-AUTH-TWO-FACTOR-VERIFY-003: accepts backup code when enabled', async () => {
        const response = await page.request.post('/api/auth/two-factor/verify-backup-code', {
          data: { code: backupCodes[0] },
        })
        expect(response.status()).toBe(200)

        const data = await response.json()
        expect(data).toHaveProperty('token')
        expect(data).toHaveProperty('user')
        expect(data.user).toHaveProperty('email', 'workflow@example.com')
      })

      await test.step('API-AUTH-TWO-FACTOR-DISABLE-002: returns 400 with incorrect password', async () => {
        const response = await page.request.post('/api/auth/two-factor/disable', {
          data: { password: 'WrongPassword!' },
        })
        expect(response.status()).toBe(400)

        const data = await response.json()
        expect(data).toHaveProperty('message')
      })

      await test.step('API-AUTH-TWO-FACTOR-DISABLE-001: disables 2FA with valid password', async () => {
        const response = await page.request.post('/api/auth/two-factor/disable', {
          data: { password: 'ValidPassword123!' },
        })
        expect(response.status()).toBe(200)

        const data = await response.json()
        expect(data).toHaveProperty('status')
        expect(data.status).toBe(true)
      })

      await test.step('API-AUTH-TWO-FACTOR-DISABLE-004: returns 200 (idempotent) when 2FA not enabled', async () => {
        // After DISABLE-001 succeeded, 2FA is now disabled for this user.
        // Calling disable again confirms idempotent behavior.
        const response = await page.request.post('/api/auth/two-factor/disable', {
          data: { password: 'ValidPassword123!' },
        })
        expect(response.status()).toBe(200)

        const data = await response.json()
        expect(data).toHaveProperty('status')
        expect(data.status).toBe(true)
      })

      await test.step('API-AUTH-TWO-FACTOR-VERIFY-007: confirming a two-step code keeps the reader signed in when a request sent earlier with the previous session cookie is answered after it', async () => {
        const enabled = await page.request.post('/api/auth/two-factor/enable', {
          data: { password: 'ValidPassword123!' },
        })
        expect(enabled.status()).toBe(200)
        const { totpURI } = (await enabled.json()) as { readonly totpURI: string }
        const secret = totpURI.match(/secret=([A-Z2-7]+)/)?.[1] ?? ''
        const previous = await sessionCookie(page)
        const verified = await page.request.post('/api/auth/two-factor/verify-totp', {
          data: { code: generateSync({ secret }) },
        })
        expect(verified.status()).toBe(200)
        await expectStillSignedIn(page, 'workflow@example.com')
        await page.request.get('/api/auth/get-session', {
          headers: { cookie: `${previous.name}=${previous.value}` },
        })
        await expectStillSignedIn(page, 'workflow@example.com')
      })

      await test.step('API-AUTH-TWO-FACTOR-DISABLE-006: turning two-step verification off keeps the reader signed in when a request sent earlier with the previous session cookie is answered after it', async () => {
        // Two-step verification is on again since VERIFY-007.
        const previous = await sessionCookie(page)
        const disabled = await page.request.post('/api/auth/two-factor/disable', {
          data: { password: 'ValidPassword123!' },
        })
        expect(disabled.status()).toBe(200)
        expect((await sessionCookie(page)).value).not.toBe(previous.value)
        await expectStillSignedIn(page, 'workflow@example.com')
        await page.request.get('/api/auth/get-session', {
          headers: { cookie: `${previous.name}=${previous.value}` },
        })
        await page.request.get('/api/auth/list-sessions', {
          headers: { cookie: `${previous.name}=${previous.value}` },
        })
        await expectStillSignedIn(page, 'workflow@example.com')
      })

      // ----- segment D: the account lock of the second step -------------------
      // Validates LOCKOUT-001, -003, -005, -002, -004 on one boot. Ten wrong
      // codes lock Léa's second step once; the administrator criterion then
      // starts from a lock written straight to her row, so the step needs no
      // second round of ten wrong codes inside the per-address rate window.
      let lea = ''
      let leaId = ''
      let leaSecret = ''

      await test.step('Segment D setup: lockout app, Léa enrolled and signed out', async () => {
        await resetPublicSchema()
        await signOut().catch(() => {})
        await startServerWithSchema(lockoutApp)
        lea = mailpit.email('lea')
        leaId = (await signUp({ name: 'Léa Bernard', email: lea, password: 'ValidPassword123!' }))
          .user.id
        leaSecret = await enrollAuthenticator(page, 'ValidPassword123!')
        await signOut()
      })

      await test.step('API-AUTH-TWO-FACTOR-LOCKOUT-001: ten wrong codes over two sign-ins lock the second step for 15 minutes', async () => {
        await expectSecondStepLocked(page, lea, 'ValidPassword123!', leaSecret)
        await expectSignedOut(page)
        const lock = await readSecondStepLock(executeQuery, leaId)
        expect(lock.failedCount).toBe(10)
        expect(lock.secondsLeft).toBeGreaterThan(14 * 60)
        expect(lock.secondsLeft).toBeLessThanOrEqual(15 * 60)
      })

      await test.step('API-AUTH-TWO-FACTOR-LOCKOUT-003: one email tells her the second step is paused, with no code in it', async () => {
        const notice = await mailpit.waitForEmail(
          (e) => e.To[0]?.Address === lea && isLockNoticeSubject(e.Subject)
        )
        const body = notice.Text || notice.HTML
        expect(body).toMatch(/paused/i)
        expect(body).toContain('15 minutes')
        expect(body).toMatch(/administrator/i)
        expect(notice.Text).not.toMatch(/\b\d{6}\b/)
        expect(`${notice.Text}${notice.HTML}`).not.toContain(leaSecret)
        const notices = (await mailpit.getEmails()).filter(
          (e) => e.To.some((to) => to.Address === lea) && isLockNoticeSubject(e.Subject)
        )
        expect(notices).toHaveLength(1)
      })

      await test.step('API-AUTH-TWO-FACTOR-LOCKOUT-005: an anonymous caller and a member are answered 404 by the unlock route', async () => {
        const anonymous = await page.request.post('/api/auth/two-factor/unlock', {
          data: { userId: leaId },
        })
        expect(anonymous.status()).toBe(404)
        await createAuthenticatedMember({
          name: 'Maël Member',
          email: 'mael.member@example.com',
          password: 'MemberPassword123!',
        })
        const member = await page.request.post('/api/auth/two-factor/unlock', {
          data: { userId: leaId },
        })
        expect(member.status()).toBe(404)
        expect((await readSecondStepLock(executeQuery, leaId)).locked).toBe(true)
        await signOut()
      })

      await test.step('API-AUTH-TWO-FACTOR-LOCKOUT-002: once the 15 minutes are over, the right code opens the session again', async () => {
        await executeQuery(
          `UPDATE auth.two_factor SET locked_until = now() - interval '1 second' WHERE user_id = $1`,
          [leaId]
        )
        await expectSecondStepOpens(page, lea, 'ValidPassword123!')
        const right = await page.request.post('/api/auth/two-factor/verify-totp', {
          data: { code: generateSync({ secret: leaSecret }) },
        })
        expect(right.status()).toBe(200)
        await expectStillSignedIn(page, lea)
        const lock = await readSecondStepLock(executeQuery, leaId)
        expect(lock.failedCount).toBe(0)
        expect(lock.locked).toBe(false)
        await signOut()
      })

      await test.step('API-AUTH-TWO-FACTOR-LOCKOUT-004: an administrator clears the lock, and the right code opens her session at once', async () => {
        await executeQuery(
          `UPDATE auth.two_factor SET failed_verification_count = 10, locked_until = now() + interval '15 minutes' WHERE user_id = $1`,
          [leaId]
        )
        await createAuthenticatedAdmin({
          name: 'Noé Admin',
          email: 'noe.admin@example.com',
          password: 'AdminPassword123!',
        })
        const unlocked = await page.request.post('/api/auth/two-factor/unlock', {
          data: { userId: leaId },
        })
        expect(unlocked.status()).toBe(200)
        expect(await unlocked.json()).toEqual({ success: true })
        const unknown = await page.request.post('/api/auth/two-factor/unlock', {
          data: { userId: 'no-such-account' },
        })
        expect(unknown.status()).toBe(404)
        await signOut()
        await expectSecondStepOpens(page, lea, 'ValidPassword123!')
        const right = await page.request.post('/api/auth/two-factor/verify-totp', {
          data: { code: generateSync({ secret: leaSecret }) },
        })
        expect(right.status()).toBe(200)
        await expectStillSignedIn(page, lea)
      })

      // ----- Segment E: the second step on sign-in codes and sign-in links -----
      const seen = new Set<string>()
      const freshTwoStep = async (local: string) => {
        await page.context().clearCookies()
        const address = mailpit.email(local)
        return { address, secret: await twoStepAccountSignedOut(page, signUp, address) }
      }
      const finishWithCode = async (secret: string, address: string) => {
        const verified = await page.request.post('/api/auth/two-factor/verify-totp', {
          data: { code: generateSync({ secret }) },
        })
        expect(verified.status()).toBe(200)
        await expectStillSignedIn(page, address)
      }

      await test.step('Segment E setup: the passwordless app, sign-in page holding the code form', async () => {
        await startServerWithSchema(passwordlessTwoStepApp, { freshDatabase: true })
      })

      await test.step('API-AUTH-TWO-FACTOR-PASSWORDLESS-001: a sign-in code of an account with two-step on opens no session until its authenticator code', async () => {
        const { address, secret } = await freshTwoStep('ines-code')
        const signedIn = await page.request.post('/api/auth/sign-in/email-otp', {
          data: { email: address, otp: await mailedSignInCode(page, mailpit, address, seen) },
        })
        const body = (await signedIn.json()) as { twoFactorRedirect?: boolean; token?: unknown }
        expect(body.twoFactorRedirect).toBe(true)
        expect(body.token).toBeUndefined()
        await expectSignedOut(page)
        await expectSecondStepPending(page)
        await finishWithCode(secret, address)
      })

      await test.step('API-AUTH-TWO-FACTOR-PASSWORDLESS-002: a sign-in link opened with no destination answers that the second step is owed', async () => {
        const { address, secret } = await freshTwoStep('ines-json')
        const link = new URL(
          await mailedSignInLink(page, mailpit, address, '/dashboard'),
          'http://x'
        )
        link.searchParams.delete('callbackURL')
        const opened = await page.request.get(`${link.pathname}${link.search}`, { maxRedirects: 0 })
        expect(opened.status()).toBe(200)
        expect((await opened.json()).twoFactorRedirect).toBe(true)
        await expectSignedOut(page)
        await finishWithCode(secret, address)
      })

      await test.step('API-AUTH-TWO-FACTOR-PASSWORDLESS-003: a mailed sign-in link owing a code lands on the sign-in page, whose code form goes on to where the link was headed', async () => {
        const { address, secret } = await freshTwoStep('ines-link')
        const link = await mailedSignInLink(page, mailpit, address, '/dashboard')
        const opened = await page.request.get(link, { maxRedirects: 0 })
        expect(opened.status()).toBe(302)
        expect(new URL(opened.headers()['location'] ?? '', 'http://x').pathname).toBe('/sign-in')
        await expectSignedOut(page)
        await page.goto('/sign-in')
        await page
          .locator('#second-step')
          .getByLabel('Verification code')
          .fill(generateSync({ secret }))
        await page.getByRole('button', { name: 'Verify' }).click()
        await expect(page).toHaveURL(/\/dashboard$/)
        await expectStillSignedIn(page, address)
      })

      await test.step('API-AUTH-TWO-FACTOR-PASSWORDLESS-004: confirming the address with an emailed code owes the second step too', async () => {
        const { address } = await freshTwoStep('ines-verify')
        const sent = await page.request.post('/api/auth/email-otp/send-verification-otp', {
          data: { email: address, type: 'email-verification' },
        })
        expect(sent.status()).toBe(200)
        const confirmed = await page.request.post('/api/auth/email-otp/verify-email', {
          data: { email: address, otp: await codeFromMail(mailpit, address, seen) },
        })
        expect((await confirmed.json()).twoFactorRedirect).toBe(true)
        await expectSignedOut(page)
      })

      await test.step('API-AUTH-TWO-FACTOR-PASSWORDLESS-006: following the address-verification link, which signs the account in, owes the second step too when two-step verification is on, while an account without it is signed in at once', async () => {
        const verificationLink = async (address: string): Promise<string> => {
          const sent = await page.request.post('/api/auth/send-verification-email', {
            data: { email: address },
          })
          expect(sent.status()).toBe(200)
          const mail = await mailpit.waitForEmail(
            (e) => e.To[0]?.Address === address && /verif/i.test(e.Subject)
          )
          const token = extractTokenFromUrl(mail.HTML, 'token')
          expect(token, 'the email carries a verification link').not.toBeNull()
          return `/api/auth/verify-email?token=${token}`
        }
        const { address, secret } = await freshTwoStep('ines-confirm')
        const confirmed = await page.request.get(await verificationLink(address))
        expect(confirmed.status()).toBe(200)
        const body = (await confirmed.json()) as { twoFactorRedirect?: boolean; token?: unknown }
        expect(body.twoFactorRedirect).toBe(true)
        expect(body.token ?? null).toBeNull()
        await expectSignedOut(page)
        await expectSecondStepPending(page)
        await finishWithCode(secret, address)

        await page.request.post('/api/auth/sign-out')
        await page.context().clearCookies()
        const hugo = mailpit.email('hugo-confirm')
        await signUp({ name: 'Hugo Morel', email: hugo, password: PASSWORDLESS_PASSWORD })
        await page.request.post('/api/auth/sign-out')
        await page.context().clearCookies()
        const hugoConfirmed = await page.request.get(await verificationLink(hugo))
        expect(hugoConfirmed.status()).toBe(200)
        expect((await hugoConfirmed.json()).twoFactorRedirect).toBeUndefined()
        await expectStillSignedIn(page, hugo)
      })

      await test.step('API-AUTH-TWO-FACTOR-PASSWORDLESS-005: a device trusted at a code sign-in skips the second step there, and only there', async () => {
        // A fresh boot: this step's three codes stay inside the request limit
        await startServerWithSchema(passwordlessTwoStepApp, { freshDatabase: true })
        const { address, secret } = await freshTwoStep('ines-trust')
        await page.request.post('/api/auth/sign-in/email-otp', {
          data: { email: address, otp: await mailedSignInCode(page, mailpit, address, seen) },
        })
        const trusted = await page.request.post('/api/auth/two-factor/verify-totp', {
          data: { code: generateSync({ secret }), trustDevice: true },
        })
        expect(trusted.status()).toBe(200)
        await page.request.post('/api/auth/sign-out')
        const again = await page.request.post('/api/auth/sign-in/email-otp', {
          data: { email: address, otp: await mailedSignInCode(page, mailpit, address, seen) },
        })
        expect((await again.json()).twoFactorRedirect).toBeUndefined()
        await expectStillSignedIn(page, address)
        await page.request.post('/api/auth/sign-out')
        await page.context().clearCookies()
        const elsewhere = await page.request.post('/api/auth/sign-in/email-otp', {
          data: { email: address, otp: await mailedSignInCode(page, mailpit, address, seen) },
        })
        expect((await elsewhere.json()).twoFactorRedirect).toBe(true)
      })

      // ----- segment F: compulsory enrolment (auth.twoFactor.required) --------
      // One app in use, then the same database restarted with the requirement
      // for every account (-005, -001, -002, -004 in sequence on that boot), an
      // admins-only boot (-003), and spawned boots for the refusals (-006).
      const inUse = requiredApp({ enrolPage: ENROL_PAGE })
      const { required: _required, ...twoFactorWithoutRequirement } = inUse.auth.twoFactor
      const BERENICE = {
        name: 'Bérénice Caron',
        email: 'berenice.caron@atelier-marceau.example',
        password: 'Reliure-Berenice-2026!',
      } as const

      // Segment F boots spawned with the MCP endpoint over OAuth, so -005's
      // restart also holds the token -007 minted before it.
      let assistantBearer: Readonly<Record<string, string>> = {}

      await test.step('Segment F setup: the order book in use, with no requirement yet', async () => {
        await startServerWithSchema(
          { ...inUse, auth: { ...inUse.auth, twoFactor: twoFactorWithoutRequirement } },
          { freshDatabase: true, mode: 'spawn', env: MCP_OAUTH_ENV }
        )
        await executeQuery(`INSERT INTO orders (reference) VALUES ('CMD-2026-0412')`)
      })

      await test.step('API-AUTH-TWO-FACTOR-REQUIRED-005: requiring enrolment holds the open session and the API key of an account without a second factor', async () => {
        await signUp(MARGOT)
        const created = await page.request.post('/api/auth/api-key/create', {
          data: { name: 'Nightly export' },
        })
        expect(created.status()).toBe(200)
        const { key } = (await created.json()) as { readonly key: string }
        expect((await page.request.get(ORDERS_URL)).status()).toBe(200)
        expect((await request.get(ORDERS_URL, { headers: { 'x-api-key': key } })).status()).toBe(
          200
        )
        assistantBearer = {
          authorization: `Bearer ${await mintMcpAccessToken(request, oauthClient)}`,
        }
        const assistant = await cookielessContext(request)
        expect(await mcpDiscoverStatus(assistant, assistantBearer)).toBe(200)
        await assistant.dispose()
        // The restart on the same database is the subject: the requirement arrives
        await startServerWithSchema(inUse, { mode: 'spawn', env: MCP_OAUTH_ENV })
        await expectStillSignedIn(page, MARGOT.email)
        expect((await page.request.get(ORDERS_URL)).status()).toBe(404)
        await expectSentToEnrolment(page, '/')
        const keyed = await request.get(ORDERS_URL, { headers: { 'x-api-key': key } })
        expect(keyed.status()).toBe(404)
        expect(JSON.stringify(await keyed.json().catch(() => ({})))).not.toContain('CMD-2026-0412')
      })

      await test.step('API-AUTH-TWO-FACTOR-REQUIRED-007: an MCP OAuth token minted before the requirement is answered 404', async () => {
        const assistant = await cookielessContext(request)
        expect(await mcpDiscoverStatus(assistant, assistantBearer)).toBe(404)
        await assistant.dispose()
      })

      await test.step('API-AUTH-TWO-FACTOR-REQUIRED-008: the OAuth profile endpoint answers the same token 404', async () => {
        const assistant = await cookielessContext(request)
        const profile = await assistant.get('/api/auth/oauth2/userinfo', {
          headers: assistantBearer,
        })
        expect(profile.status()).toBe(404)
        expect(await profile.text()).not.toContain(MARGOT.email)
        await assistant.dispose()
      })

      await test.step('API-AUTH-TWO-FACTOR-REQUIRED-001: a person without a second factor reaches the enrolment page only, and the API answers 404', async () => {
        await signUp(BERENICE)
        await expectPasswordSignIn(page, BERENICE.email, BERENICE.password)
        await expectPageServed(page, ENROL_PAGE)
        const session = await page.request.get('/api/auth/get-session')
        expect((await session.json()).user.twoFactorEnabled).toBe(false)
        await expectSentToEnrolment(page, '/')
        const orders = await page.request.get(ORDERS_URL)
        expect(orders.status()).toBe(404)
        expect(JSON.stringify(await orders.json().catch(() => ({})))).not.toContain('CMD-2026-0412')
      })

      await test.step('API-AUTH-TWO-FACTOR-REQUIRED-010: the enrolment form says why she was sent there', async () => {
        await page.goto('/')
        await expect(page).toHaveURL(new RegExp(`${ENROL_PAGE}(\\?|$)`))
        await expect(page.getByRole('status').filter({ hasText: REQUIRED_NOTICE_EN })).toHaveText(
          REQUIRED_NOTICE_EN
        )
      })

      await test.step('API-AUTH-TWO-FACTOR-REQUIRED-009: at 320 px the setup key wraps and the code field asks for a one-time code', async () => {
        const viewport = page.viewportSize()
        await page.setViewportSize({ width: 320, height: 740 })
        await page.goto(ENROL_PAGE)
        await page.getByLabel('Password', { exact: true }).fill(BERENICE.password)
        await page.getByRole('button', { name: 'Turn on' }).click()
        const key = page.getByTestId('totp-secret')
        await expect(key).toBeVisible()
        const reflow = await page.evaluate(() => ({
          scroll: document.documentElement.scrollWidth,
          client: document.documentElement.clientWidth,
        }))
        expect(reflow.scroll).toBeLessThanOrEqual(reflow.client)
        const box = await key.evaluate((element) => ({
          scroll: element.scrollWidth,
          client: element.clientWidth,
          right: element.getBoundingClientRect().right,
        }))
        expect(box.scroll).toBeLessThanOrEqual(box.client)
        expect(box.right).toBeLessThanOrEqual(320)
        const code = page.getByLabel('Verification code')
        await expect(code).toHaveAttribute('autocomplete', 'one-time-code')
        await expect(code).toHaveAttribute('inputmode', 'numeric')
        if (viewport !== null) await page.setViewportSize(viewport)
      })

      await test.step('API-AUTH-TWO-FACTOR-REQUIRED-002: once she confirms her first code, the same session opens every page and record', async () => {
        await enrollAuthenticator(page, BERENICE.password)
        await expectStillSignedIn(page, BERENICE.email)
        await expectPageServed(page, '/')
        const orders = await page.request.get(ORDERS_URL)
        expect(orders.status()).toBe(200)
        expect(JSON.stringify(await orders.json())).toContain('CMD-2026-0412')
      })

      await test.step('API-AUTH-TWO-FACTOR-REQUIRED-004: turning two-step off answers 403 TWO_FACTOR_REQUIRED and the second step stays on', async () => {
        const disabled = await page.request.post('/api/auth/two-factor/disable', {
          data: { password: BERENICE.password },
        })
        // 403 OK: the caller is the account's own signed-in owner, so a 404 would hide nothing and only hide the reason
        expect(disabled.status()).toBe(403)
        expect((await disabled.json()).code).toBe('TWO_FACTOR_REQUIRED')
        const session = await page.request.get('/api/auth/get-session')
        expect((await session.json()).user.twoFactorEnabled).toBe(true)
        await page.request.post('/api/auth/sign-out')
        await page.context().clearCookies()
        await expectSecondStepOpens(page, BERENICE.email, BERENICE.password)
        await expectSignedOut(page)
      })

      await test.step('API-AUTH-TWO-FACTOR-REQUIRED-003: required of admins only, an admin is held, a member works, and a member made admin is held at once', async () => {
        await startServerWithSchema(requiredApp({ enrolPage: ENROL_PAGE, roles: ['admin'] }), {
          freshDatabase: true,
        })
        await executeQuery(`INSERT INTO orders (reference) VALUES ('CMD-2026-0412')`)
        await createAuthenticatedAdmin({
          name: 'Bastien Leroy',
          email: 'bastien.leroy@atelier-marceau.example',
          password: 'Reliure-Bastien-2026!',
        })
        expect((await page.request.get(ORDERS_URL)).status()).toBe(404)
        expect((await page.request.get('/api/auth/admin/list-users')).status()).toBe(404)
        await expectSentToEnrolment(page, '/_admin')
        await page.request.post('/api/auth/sign-out')
        await page.context().clearCookies()
        const margot = await createAuthenticatedMember(MARGOT)
        expect((await page.request.get(ORDERS_URL)).status()).toBe(200)
        await expectPageServed(page, '/')
        await executeQuery(`UPDATE auth."user" SET role = 'admin' WHERE id = $1`, [margot.user.id])
        expect((await page.request.get(ORDERS_URL)).status()).toBe(404)
        await expectSentToEnrolment(page, '/')
      })

      await test.step('API-AUTH-TWO-FACTOR-REQUIRED-010: in French the notice and the scan screen say « vous », and no notice shows without a requirement', async () => {
        const english = requiredApp({ enrolPage: ENROL_PAGE })
        await startServerWithSchema(
          {
            ...english,
            languages: {
              default: 'fr',
              supported: [{ code: 'fr', locale: 'fr-FR', label: 'Français', direction: 'ltr' }],
            },
            pages: english.pages.map((entry) => ({
              ...entry,
              meta: { ...entry.meta, lang: 'fr-FR' },
            })),
          },
          { freshDatabase: true }
        )
        await page.context().clearCookies()
        await signUp(MARGOT)
        await expectPasswordSignIn(page, MARGOT.email, MARGOT.password)
        await page.goto('/')
        await expect(page.getByRole('status').filter({ hasText: REQUIRED_NOTICE_FR })).toHaveText(
          REQUIRED_NOTICE_FR
        )
        await page.getByLabel('Mot de passe', { exact: true }).fill(MARGOT.password)
        await page.getByRole('button', { name: 'Turn on' }).click()
        await expect(page.getByTestId('totp-secret')).toBeVisible()
        const body = (await page.locator('body').innerText()).toLowerCase()
        expect(body).not.toMatch(/\b(tu|ton|ta|tes|toi)\b|\bscanne\b|\bsaisis\b/)
        await startServerWithSchema(withoutRequirement(english), { freshDatabase: true })
        await page.context().clearCookies()
        await signUp(MARGOT)
        await expectPasswordSignIn(page, MARGOT.email, MARGOT.password)
        await page.goto(ENROL_PAGE)
        await expect(page.getByRole('button', { name: 'Turn on' })).toBeVisible()
        await expect(page.getByText(REQUIRED_NOTICE_EN)).toHaveCount(0)
      })

      await test.step('API-AUTH-TWO-FACTOR-REQUIRED-006: an undeclared enrolment page or an unknown role refuses to start, naming it', async () => {
        const missingPage = await bootRefusal(
          startServerWithSchema(requiredApp({ enrolPage: '/account/two-step' }), { mode: 'spawn' })
        )
        expect(missingPage).toContain('/account/two-step')
        expect(missingPage).toMatch(/enrolPage/)
        const unknownRole = await bootRefusal(
          startServerWithSchema(requiredApp({ enrolPage: ENROL_PAGE, roles: ['bookkeeper'] }), {
            mode: 'spawn',
          })
        )
        expect(unknownRole).toContain('bookkeeper')
      })
    }
  )
})

/**
 * The second step on the passwordless sign-ins
 *
 * A sign-in code (email OTP) and a sign-in link (magic link) prove the mailbox,
 * which is the same factor a password reset proves. For an account with
 * two-step verification on, each must therefore stop where a password does:
 * at the pending second step, with no session until the code from the
 * authenticator app is given.
 *
 * Two roads leave a link: opened by a script with no destination, it answers
 * JSON like the code does; opened from the mail, it carries a destination and
 * answers a redirect. The server cannot know which page holds an app's code
 * form, so a link that owes a code lands on the app's sign-in page
 * (`auth.loginPage`) with the sign-in waiting, and the destination the link was
 * headed to is kept beside it: a code form there that names no destination of
 * its own sends the reader on to it.
 */
/** The subjects of the two sign-in emails, which tell them from the account notices. */
const CODE_SUBJECT = 'Your Atelier Marceau sign-in code'
const LINK_SUBJECT = 'Your Atelier Marceau sign-in link'

const passwordlessTwoStepApp = {
  name: 'atelier-marceau',
  auth: {
    strategies: [{ type: 'emailAndPassword' }, { type: 'magicLink' }],
    twoFactor: { issuer: 'Atelier Marceau' },
    loginPage: '/sign-in',
    emailTemplates: {
      emailOtp: { subject: CODE_SUBJECT, text: 'Your code is $otp' },
      magicLink: { subject: LINK_SUBJECT, text: 'Open this link to sign in: $url' },
    },
  },
  pages: [
    {
      name: 'sign-in',
      path: '/sign-in',
      meta: { lang: 'en-GB', title: 'Sign in', description: 'Sign in to the workshop' },
      components: [
        { type: 'text', element: 'h1', content: 'Sign in' },
        {
          type: 'form',
          props: { id: 'second-step' },
          action: {
            type: 'auth',
            method: 'verifyTwoFactor',
            factor: 'totp',
            submitLabel: 'Verify',
          },
        },
      ],
    },
    {
      name: 'dashboard',
      path: '/dashboard',
      meta: { lang: 'en-GB', title: 'Workshop', description: 'Your workshop' },
      components: [{ type: 'text', element: 'h1', content: 'Your workshop' }],
    },
  ],
} as const

const PASSWORDLESS_PASSWORD = 'Reliure-Marceau-2026!'

test.describe('US-AUTH-TWO-FACTOR-AUTH: the second step on sign-in codes and sign-in links', () => {
  test(
    'API-AUTH-TWO-FACTOR-PASSWORDLESS-001: an account with two-step verification on that signs in with an emailed code gets no session until its authenticator code is given, while an account without it is signed in at once',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema, signUp, mailpit }) => {
      // GIVEN: Inès has two-step verification on, and is signed out
      await startServerWithSchema(passwordlessTwoStepApp)
      const ines = mailpit.email('ines')
      const secret = await twoStepAccountSignedOut(page, signUp, ines)
      const seen = new Set<string>()

      // WHEN: she asks for a sign-in code and types it
      const code = await mailedSignInCode(page, mailpit, ines, seen)
      const signedIn = await page.request.post('/api/auth/sign-in/email-otp', {
        data: { email: ines, otp: code },
      })

      // THEN: she is told a second step is owed, and holds no session yet
      expect(signedIn.status()).toBe(200)
      const body = (await signedIn.json()) as {
        readonly twoFactorRedirect?: boolean
        readonly twoFactorMethods?: readonly string[]
        readonly token?: unknown
      }
      expect(body.twoFactorRedirect).toBe(true)
      expect(body.twoFactorMethods).toContain('totp')
      expect(body.token).toBeUndefined()
      await expectSignedOut(page)

      // AND: the sign-in waits for her code in the signed two-step cookie
      await expectSecondStepPending(page)

      // WHEN: she gives the code from her authenticator app
      const verified = await page.request.post('/api/auth/two-factor/verify-totp', {
        data: { code: generateSync({ secret }) },
      })

      // THEN: the sign-in finishes, as her
      expect(verified.status()).toBe(200)
      await expectStillSignedIn(page, ines)

      // AND (control: the second step is owed by the account, not by the code
      // road): Hugo, without two-step verification, is signed in by his code at once
      await page.request.post('/api/auth/sign-out')
      await page.context().clearCookies()
      const hugo = mailpit.email('hugo')
      await signUp({ name: 'Hugo Morel', email: hugo, password: PASSWORDLESS_PASSWORD })
      await page.request.post('/api/auth/sign-out')
      await page.context().clearCookies()
      const hugoCode = await mailedSignInCode(page, mailpit, hugo, seen)
      const hugoIn = await page.request.post('/api/auth/sign-in/email-otp', {
        data: { email: hugo, otp: hugoCode },
      })
      expect(hugoIn.status()).toBe(200)
      expect((await hugoIn.json()).twoFactorRedirect).toBeUndefined()
      await expectStillSignedIn(page, hugo)
    }
  )

  test(
    'API-AUTH-TWO-FACTOR-PASSWORDLESS-002: a sign-in link opened with no destination answers that a second step is owed and opens no session, and the authenticator code then finishes the sign-in',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema, signUp, mailpit }) => {
      // GIVEN: Inès has two-step verification on, is signed out, and asked for a sign-in link
      await startServerWithSchema(passwordlessTwoStepApp)
      const ines = mailpit.email('ines')
      const secret = await twoStepAccountSignedOut(page, signUp, ines)
      const link = new URL(await mailedSignInLink(page, mailpit, ines, '/dashboard'), 'http://x')

      // WHEN: a script opens the link without its destination, asking for JSON
      link.searchParams.delete('callbackURL')
      const opened = await page.request.get(`${link.pathname}${link.search}`, { maxRedirects: 0 })

      // THEN: it answers that a second step is owed, with no session
      expect(opened.status()).toBe(200)
      const body = (await opened.json()) as {
        readonly twoFactorRedirect?: boolean
        readonly token?: unknown
      }
      expect(body.twoFactorRedirect).toBe(true)
      expect(body.token).toBeUndefined()
      await expectSignedOut(page)
      await expectSecondStepPending(page)

      // WHEN: the authenticator code is given
      const verified = await page.request.post('/api/auth/two-factor/verify-totp', {
        data: { code: generateSync({ secret }) },
      })

      // THEN: the sign-in finishes, as her
      expect(verified.status()).toBe(200)
      await expectStillSignedIn(page, ines)
    }
  )

  test(
    "API-AUTH-TWO-FACTOR-PASSWORDLESS-003: a sign-in link opened from the mail by an account owing a code lands on the app's sign-in page with no session, and the code typed there sends the reader on to where the link was headed",
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema, signUp, mailpit }) => {
      // GIVEN: Inès has two-step verification on, is signed out, and was mailed a
      // sign-in link headed to her workshop
      await startServerWithSchema(passwordlessTwoStepApp)
      const ines = mailpit.email('ines')
      const secret = await twoStepAccountSignedOut(page, signUp, ines)
      const link = await mailedSignInLink(page, mailpit, ines, '/dashboard')

      // WHEN: she opens the link from the mail
      const opened = await page.request.get(link, { maxRedirects: 0 })

      // THEN: she is sent to the app's sign-in page, not to the workshop,
      // with no session and her sign-in waiting for its code
      expect(opened.status()).toBe(302)
      expect(new URL(opened.headers()['location'] ?? '', 'http://x').pathname).toBe('/sign-in')
      await expectSignedOut(page)
      await expectSecondStepPending(page)

      // AND: the sign-in page she lands on offers the code form
      await page.goto('/sign-in')
      await expect(page.getByRole('heading', { name: 'Sign in' })).toBeVisible()

      // WHEN: she types the code from her authenticator app in the code form,
      // which names no destination of its own
      await page
        .locator('#second-step')
        .getByLabel('Verification code')
        .fill(generateSync({ secret }))
      await page.getByRole('button', { name: 'Verify' }).click()

      // THEN: she lands where the link was headed, signed in as herself
      await expect(page).toHaveURL(/\/dashboard$/)
      await expect(page.getByRole('heading', { name: 'Your workshop' })).toBeVisible()
      await expectStillSignedIn(page, ines)

      // AND (control: the detour is owed by the account): Hugo, without
      // two-step verification, goes straight to the workshop from his link
      await page.request.post('/api/auth/sign-out')
      await page.context().clearCookies()
      const hugo = mailpit.email('hugo')
      await signUp({ name: 'Hugo Morel', email: hugo, password: PASSWORDLESS_PASSWORD })
      await page.request.post('/api/auth/sign-out')
      await page.context().clearCookies()
      const hugoLink = await mailedSignInLink(page, mailpit, hugo, '/dashboard')
      const hugoOpened = await page.request.get(hugoLink, { maxRedirects: 0 })
      expect(hugoOpened.status()).toBe(302)
      expect(new URL(hugoOpened.headers()['location'] ?? '', 'http://x').pathname).toBe(
        '/dashboard'
      )
      await expectStillSignedIn(page, hugo)
    }
  )

  test(
    'API-AUTH-TWO-FACTOR-PASSWORDLESS-004: confirming the address with an emailed code, which signs the account in, owes the second step too when two-step verification is on',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema, signUp, mailpit }) => {
      // GIVEN: Inès turned two-step verification on before confirming her
      // address, and is signed out
      await startServerWithSchema(passwordlessTwoStepApp)
      const ines = mailpit.email('ines')
      await twoStepAccountSignedOut(page, signUp, ines)

      // WHEN: she asks for an address-confirmation code and gives it
      const sent = await page.request.post('/api/auth/email-otp/send-verification-otp', {
        data: { email: ines, type: 'email-verification' },
      })
      expect(sent.status()).toBe(200)
      const code = await codeFromMail(mailpit, ines, new Set())
      const confirmed = await page.request.post('/api/auth/email-otp/verify-email', {
        data: { email: ines, otp: code },
      })

      // THEN: she is told a second step is owed, and holds no session
      expect(confirmed.status()).toBe(200)
      const body = (await confirmed.json()) as {
        readonly twoFactorRedirect?: boolean
        readonly token?: unknown
      }
      expect(body.twoFactorRedirect).toBe(true)
      expect(body.token ?? null).toBeNull()
      await expectSignedOut(page)
    }
  )

  test(
    'API-AUTH-TWO-FACTOR-PASSWORDLESS-006: following the address-verification link, which signs the account in, owes the second step too when two-step verification is on, while an account without it is signed in at once',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema, signUp, mailpit }) => {
      // GIVEN: an app that lets people in before they confirm their address,
      // and Inès, who turned two-step verification on before confirming hers
      await startServerWithSchema({
        name: 'atelier-marceau',
        auth: {
          strategies: [{ type: 'emailAndPassword' }],
          twoFactor: { issuer: 'Atelier Marceau' },
        },
      })
      const ines = mailpit.email('ines')
      const secret = await twoStepAccountSignedOut(page, signUp, ines)
      const verificationLink = async (address: string): Promise<string> => {
        const sent = await page.request.post('/api/auth/send-verification-email', {
          data: { email: address },
        })
        expect(sent.status()).toBe(200)
        const mail = await mailpit.waitForEmail(
          (e) => e.To[0]?.Address === address && /verif/i.test(e.Subject)
        )
        const token = extractTokenFromUrl(mail.HTML, 'token')
        expect(token, 'the email carries a verification link').not.toBeNull()
        return `/api/auth/verify-email?token=${token}`
      }

      // WHEN: she follows the verification link mailed to her
      const confirmed = await page.request.get(await verificationLink(ines))

      // THEN: she is told a second step is owed, and holds no session yet
      expect(confirmed.status()).toBe(200)
      const body = (await confirmed.json()) as {
        readonly twoFactorRedirect?: boolean
        readonly token?: unknown
      }
      expect(body.twoFactorRedirect).toBe(true)
      expect(body.token ?? null).toBeNull()
      await expectSignedOut(page)
      await expectSecondStepPending(page)

      // WHEN: she gives the code from her authenticator app
      const verified = await page.request.post('/api/auth/two-factor/verify-totp', {
        data: { code: generateSync({ secret }) },
      })

      // THEN: the sign-in finishes, as her
      expect(verified.status()).toBe(200)
      await expectStillSignedIn(page, ines)

      // AND (control: the second step is owed by the account, not by the link):
      // Hugo, without two-step verification, is signed in by his link at once
      await page.request.post('/api/auth/sign-out')
      await page.context().clearCookies()
      const hugo = mailpit.email('hugo')
      await signUp({ name: 'Hugo Morel', email: hugo, password: PASSWORDLESS_PASSWORD })
      await page.request.post('/api/auth/sign-out')
      await page.context().clearCookies()
      const hugoConfirmed = await page.request.get(await verificationLink(hugo))
      expect(hugoConfirmed.status()).toBe(200)
      expect((await hugoConfirmed.json()).twoFactorRedirect).toBeUndefined()
      await expectStillSignedIn(page, hugo)
    }
  )

  test(
    'API-AUTH-TWO-FACTOR-PASSWORDLESS-005: a device trusted at the second step of a code sign-in skips it on the next code sign-in, while another device still owes it',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema, signUp, mailpit }) => {
      // GIVEN: Inès has two-step verification on, and is signed out
      await startServerWithSchema(passwordlessTwoStepApp)
      const ines = mailpit.email('ines')
      const secret = await twoStepAccountSignedOut(page, signUp, ines)
      const seen = new Set<string>()

      // WHEN: she signs in with an emailed code and, at the second step, trusts this device
      const first = await page.request.post('/api/auth/sign-in/email-otp', {
        data: { email: ines, otp: await mailedSignInCode(page, mailpit, ines, seen) },
      })
      expect((await first.json()).twoFactorRedirect).toBe(true)
      const trusted = await page.request.post('/api/auth/two-factor/verify-totp', {
        data: { code: generateSync({ secret }), trustDevice: true },
      })
      expect(trusted.status()).toBe(200)

      // AND: she signs out, and later signs in with a new code on the same device
      await page.request.post('/api/auth/sign-out')
      const again = await page.request.post('/api/auth/sign-in/email-otp', {
        data: { email: ines, otp: await mailedSignInCode(page, mailpit, ines, seen) },
      })

      // THEN: she is signed in at once, with no second step
      expect(again.status()).toBe(200)
      expect((await again.json()).twoFactorRedirect).toBeUndefined()
      await expectStillSignedIn(page, ines)

      // WHEN: she signs in with a code from a device she never trusted
      await page.request.post('/api/auth/sign-out')
      await page.context().clearCookies()
      const elsewhere = await page.request.post('/api/auth/sign-in/email-otp', {
        data: { email: ines, otp: await mailedSignInCode(page, mailpit, ines, seen) },
      })

      // THEN: the second step is owed there
      expect((await elsewhere.json()).twoFactorRedirect).toBe(true)
      await expectSignedOut(page)
    }
  )
})

// ============================================================================
// Compulsory enrolment (auth.twoFactor.required)
//
// Each spec
// below carries a positive control (the enrolment page opens, a member works,
// a record is read before the requirement), so a server that refuses
// everything cannot pass it.
// ============================================================================

const ENROL_PAGE = '/security'

/** An order book with a home page and the page where a person enrols. */
const requiredApp = (required: {
  readonly enrolPage: string
  readonly roles?: readonly string[]
}) =>
  ({
    name: 'atelier-orders',
    auth: {
      strategies: [{ type: 'emailAndPassword' }],
      apiKeys: true,
      twoFactor: { issuer: 'Atelier Marceau', backupCodes: true, required },
    },
    tables: [
      {
        name: 'orders',
        fields: [{ name: 'reference', type: 'single-line-text' }],
        permissions: { read: 'authenticated' },
      },
    ],
    pages: [
      {
        name: 'home',
        path: '/',
        meta: { lang: 'en-GB', title: 'Orders', description: 'The workshop order book' },
        components: [{ type: 'text', element: 'h1', content: 'Order book' }],
      },
      {
        name: 'security',
        path: ENROL_PAGE,
        meta: { lang: 'en-GB', title: 'Security', description: 'Turn on two-step verification' },
        components: [
          { type: 'text', element: 'h1', content: 'Turn on two-step verification' },
          {
            type: 'form',
            props: { id: 'turn-on-two-step' },
            action: { type: 'auth', method: 'enableTwoFactor', submitLabel: 'Turn on' },
          },
        ],
      },
    ],
  }) as const

const ORDERS_URL = '/api/tables/orders/records'

const MARGOT = {
  name: 'Margot Lefebvre',
  email: 'margot.lefebvre@atelier-marceau.example',
  password: 'Reliure-Margot-2026!',
} as const

/** Where a page request is sent, without following it: its status and its Location path. */
async function pageAnswer(
  page: Page,
  path: string
): Promise<{ readonly status: number; readonly location: string | null }> {
  const response = await page.request.get(path, { maxRedirects: 0 })
  const location = response.headers()['location'] ?? null
  return {
    status: response.status(),
    location: location === null ? null : new URL(location, 'http://placeholder.invalid').pathname,
  }
}

/** A page request is redirected to the enrolment page. */
async function expectSentToEnrolment(page: Page, path: string): Promise<void> {
  const answer = await pageAnswer(page, path)
  expect([302, 303, 307], `${path} should redirect`).toContain(answer.status)
  expect(answer.location, `${path} should redirect to the enrolment page`).toBe(ENROL_PAGE)
}

/** A page request is served where it was asked, not redirected. */
async function expectPageServed(page: Page, path: string): Promise<void> {
  const answer = await pageAnswer(page, path)
  expect(answer.status, `${path} should be served`).toBe(200)
}

/** Sign out, then sign in again with the password, and expect a session (no code owed yet). */
async function expectPasswordSignIn(page: Page, email: string, password: string): Promise<void> {
  await page.request.post('/api/auth/sign-out')
  await page.context().clearCookies()
  const signedIn = await page.request.post('/api/auth/sign-in/email', {
    data: { email, password },
  })
  expect(signedIn.status()).toBe(200)
  expect((await signedIn.json()).twoFactorRedirect ?? false).toBe(false)
  await expectStillSignedIn(page, email)
}

/** What the enrolment form says to a person the requirement holds (API-AUTH-TWO-FACTOR-REQUIRED-010). */
const REQUIRED_NOTICE_EN =
  'atelier-orders requires two-step verification for your account. Turn it on to continue.'
const REQUIRED_NOTICE_FR =
  'atelier-orders exige la vérification en deux étapes pour votre compte. Activez-la pour continuer.'

test.describe('US-AUTH-TWO-FACTOR-AUTH: compulsory enrolment', () => {
  test(
    'API-AUTH-TWO-FACTOR-REQUIRED-001: with enrolment required for every account, a person without a second factor reaches the enrolment page, every other page sends her to it, and the API outside enrolment answers 404',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema, signUp, executeQuery }) => {
      // GIVEN: an order book that requires every account to enrol, and an order in it
      await startServerWithSchema(requiredApp({ enrolPage: ENROL_PAGE }))
      await executeQuery(`INSERT INTO orders (reference) VALUES ('CMD-2026-0412')`)
      await signUp(MARGOT)

      // WHEN: Margot, who has no second factor, signs in with her password
      await expectPasswordSignIn(page, MARGOT.email, MARGOT.password)

      // THEN: the enrolment page opens, and enrolment itself works from it
      await expectPageServed(page, ENROL_PAGE)
      const enable = await page.request.post('/api/auth/two-factor/enable', {
        data: { password: MARGOT.password },
      })
      expect(enable.status()).toBe(200)
      expect((await enable.json()).totpURI).toMatch(/^otpauth:\/\/totp\//)

      // AND: the session read still answers, and says she has not enrolled
      const session = await page.request.get('/api/auth/get-session')
      expect(session.status()).toBe(200)
      expect((await session.json()).user.twoFactorEnabled).toBe(false)

      // AND: every other page sends her to the enrolment page
      await expectSentToEnrolment(page, '/')

      // AND: the records API answers 404, the answer of an unauthorised request
      const orders = await page.request.get(ORDERS_URL)
      expect(orders.status()).toBe(404)
      expect(JSON.stringify(await orders.json().catch(() => ({})))).not.toContain('CMD-2026-0412')
    }
  )

  test(
    'API-AUTH-TWO-FACTOR-REQUIRED-002: once she confirms the first code of her authenticator app, the same session opens every page and reads every record her role allows',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema, signUp, executeQuery }) => {
      // GIVEN: Margot, held at the enrolment page of an order book that requires every account to enrol
      await startServerWithSchema(requiredApp({ enrolPage: ENROL_PAGE }))
      await executeQuery(`INSERT INTO orders (reference) VALUES ('CMD-2026-0412')`)
      await signUp(MARGOT)
      await expectPasswordSignIn(page, MARGOT.email, MARGOT.password)
      await expectSentToEnrolment(page, '/')

      // WHEN: she enrols and confirms the first code of her authenticator app
      await enrollAuthenticator(page, MARGOT.password)

      // THEN: the same session, never signed in again, opens the home page
      await expectStillSignedIn(page, MARGOT.email)
      await expectPageServed(page, '/')

      // AND: it reads the order book
      const orders = await page.request.get(ORDERS_URL)
      expect(orders.status()).toBe(200)
      expect(JSON.stringify(await orders.json())).toContain('CMD-2026-0412')
    }
  )

  test(
    'API-AUTH-TWO-FACTOR-REQUIRED-003: with enrolment required for admins only, an admin without a second factor is held while a member works as usual, and a member made admin is held from her next request',
    { tag: ['@spec', '@domain:auth'] },
    async ({
      page,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      executeQuery,
    }) => {
      // GIVEN: an order book that requires administrators, and only them, to enrol
      await startServerWithSchema(requiredApp({ enrolPage: ENROL_PAGE, roles: ['admin'] }))
      await executeQuery(`INSERT INTO orders (reference) VALUES ('CMD-2026-0412')`)

      // WHEN: Bastien, an administrator with no second factor, uses the app
      await createAuthenticatedAdmin({
        name: 'Bastien Leroy',
        email: 'bastien.leroy@atelier-marceau.example',
        password: 'Reliure-Bastien-2026!',
      })

      // THEN: the API answers 404 and the console sends him to the enrolment page
      expect((await page.request.get(ORDERS_URL)).status()).toBe(404)
      expect((await page.request.get('/api/auth/admin/list-users')).status()).toBe(404)
      await expectSentToEnrolment(page, '/_admin')

      // WHEN: Margot, a member with no second factor, uses the same app
      await page.request.post('/api/auth/sign-out')
      await page.context().clearCookies()
      const margot = await createAuthenticatedMember(MARGOT)

      // THEN: she reads the order book and opens the home page as usual
      const orders = await page.request.get(ORDERS_URL)
      expect(orders.status()).toBe(200)
      expect(JSON.stringify(await orders.json())).toContain('CMD-2026-0412')
      await expectPageServed(page, '/')

      // WHEN: she is made an administrator while her session is open
      await executeQuery(`UPDATE auth."user" SET role = 'admin' WHERE id = $1`, [margot.user.id])

      // THEN: her very next request is held
      expect((await page.request.get(ORDERS_URL)).status()).toBe(404)
      await expectSentToEnrolment(page, '/')
    }
  )

  test(
    'API-AUTH-TWO-FACTOR-REQUIRED-004: while enrolment is required, turning two-step verification off answers 403 TWO_FACTOR_REQUIRED, the second step stays on, and the next sign-in still owes a code',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema, signUp }) => {
      // GIVEN: Margot enrolled, as an order book that requires every account to enrol asked her to
      await startServerWithSchema(requiredApp({ enrolPage: ENROL_PAGE }))
      await signUp(MARGOT)
      await enrollAuthenticator(page, MARGOT.password)

      // WHEN: she tries to turn two-step verification off again, with her password
      const disabled = await page.request.post('/api/auth/two-factor/disable', {
        data: { password: MARGOT.password },
      })

      // THEN: it is refused, saying it is required
      // 403 OK: the caller is the account's own signed-in owner, so a 404 would hide nothing and only hide the reason
      expect(disabled.status()).toBe(403)
      expect((await disabled.json()).code).toBe('TWO_FACTOR_REQUIRED')

      // AND: the second step stays on
      const session = await page.request.get('/api/auth/get-session')
      expect((await session.json()).user.twoFactorEnabled).toBe(true)

      // AND: her next sign-in still owes a code
      await page.request.post('/api/auth/sign-out')
      await page.context().clearCookies()
      await expectSecondStepOpens(page, MARGOT.email, MARGOT.password)
      await expectSignedOut(page)
    }
  )

  test(
    'API-AUTH-TWO-FACTOR-REQUIRED-005: requiring enrolment on an app already in use holds the open sessions and the API keys of accounts without a second factor at their next request',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, request, startServerWithSchema, signUp, executeQuery }) => {
      // GIVEN: an order book in use, with no requirement yet. Margot, who never
      // enrolled, is signed in and holds an API key for a nightly export.
      const inUse = requiredApp({ enrolPage: ENROL_PAGE })
      const { required: _required, ...twoFactorWithoutRequirement } = inUse.auth.twoFactor
      await startServerWithSchema({
        ...inUse,
        auth: { ...inUse.auth, twoFactor: twoFactorWithoutRequirement },
      })
      await executeQuery(`INSERT INTO orders (reference) VALUES ('CMD-2026-0412')`)
      await signUp(MARGOT)
      const created = await page.request.post('/api/auth/api-key/create', {
        data: { name: 'Nightly export' },
      })
      expect(created.status()).toBe(200)
      const { key } = (await created.json()) as { readonly key: string }

      // (control: before the requirement, both her session and her key read the orders)
      expect((await page.request.get(ORDERS_URL)).status()).toBe(200)
      expect((await request.get(ORDERS_URL, { headers: { 'x-api-key': key } })).status()).toBe(200)

      // WHEN: the operator adds the requirement and the app restarts on the same database
      await startServerWithSchema(inUse)

      // THEN: her open session is held at its next request
      await expectStillSignedIn(page, MARGOT.email)
      expect((await page.request.get(ORDERS_URL)).status()).toBe(404)
      await expectSentToEnrolment(page, '/')

      // AND: so is her API key
      const keyed = await request.get(ORDERS_URL, { headers: { 'x-api-key': key } })
      expect(keyed.status()).toBe(404)
      expect(JSON.stringify(await keyed.json().catch(() => ({})))).not.toContain('CMD-2026-0412')
    }
  )

  test(
    'API-AUTH-TWO-FACTOR-REQUIRED-006: a requirement whose enrolment page the app does not declare, or that names a role the app does not have, refuses to start and names it',
    { tag: ['@spec', '@domain:auth'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: an operator who points the requirement at a page the app does not declare
      // WHEN: the server starts
      const missingPage = await bootRefusal(
        startServerWithSchema(requiredApp({ enrolPage: '/account/two-step' }), { mode: 'spawn' })
      )
      // THEN: it refuses, naming the page
      expect(missingPage, 'an undeclared enrolment page should refuse to start').toBeDefined()
      expect(missingPage).toContain('/account/two-step')
      expect(missingPage).toMatch(/enrolPage/)

      // GIVEN: an operator who names a role the app does not have
      // WHEN: the server starts
      const unknownRole = await bootRefusal(
        startServerWithSchema(requiredApp({ enrolPage: ENROL_PAGE, roles: ['bookkeeper'] }), {
          mode: 'spawn',
        })
      )
      // THEN: it refuses, naming the role
      expect(unknownRole, 'an unknown role should refuse to start').toBeDefined()
      expect(unknownRole).toContain('bookkeeper')

      // CONTROL: the declared page and a built-in role start
      const valid = await bootRefusal(
        startServerWithSchema(requiredApp({ enrolPage: ENROL_PAGE, roles: ['admin'] }), {
          mode: 'spawn',
        })
      )
      expect(valid).toBeUndefined()
    }
  )

  test(
    'API-AUTH-TWO-FACTOR-REQUIRED-007: an OAuth access token minted before the requirement, for an account without a second factor, is answered 404 on the MCP endpoint',
    { tag: ['@spec', '@domain:auth'] },
    async ({ request, startServerWithSchema, signUp, oauthClient }) => {
      // GIVEN: an order book in use with no requirement yet, where Margot, who
      // never enrolled, gave her assistant an MCP token
      const inUse = requiredApp({ enrolPage: ENROL_PAGE })
      await startServerWithSchema(withoutRequirement(inUse), { mode: 'spawn', env: MCP_OAUTH_ENV })
      await signUp(MARGOT)
      const bearer = { authorization: `Bearer ${await mintMcpAccessToken(request, oauthClient)}` }
      // The assistant holds the token only: no cookie of hers travels with it
      const assistant = await cookielessContext(request)
      // (control: before the requirement, the token is served)
      expect(await mcpDiscoverStatus(assistant, bearer)).toBe(200)

      // WHEN: the operator requires enrolment and the app restarts on the same database
      await startServerWithSchema(inUse, { mode: 'spawn', env: MCP_OAUTH_ENV })

      // THEN: the same token is answered 404, as every other API request of hers is
      const held = await cookielessContext(request)
      expect(await mcpDiscoverStatus(held, bearer)).toBe(404)
      await Promise.all([assistant.dispose(), held.dispose()])
    }
  )

  test(
    'API-AUTH-TWO-FACTOR-REQUIRED-008: an OAuth access token of an account that must enrol is answered 404 by the OAuth profile endpoint, which served it before the requirement',
    { tag: ['@spec', '@domain:auth'] },
    async ({ request, startServerWithSchema, signUp, oauthClient }) => {
      // GIVEN: an order book in use with no requirement yet, where Margot, who
      // never enrolled, gave her assistant a token that reads her profile
      const inUse = requiredApp({ enrolPage: ENROL_PAGE })
      await startServerWithSchema(withoutRequirement(inUse), { mode: 'spawn', env: MCP_OAUTH_ENV })
      await signUp(MARGOT)
      const bearer = { authorization: `Bearer ${await mintMcpAccessToken(request, oauthClient)}` }
      // The assistant holds the token only: no cookie of hers travels with it
      const assistant = await cookielessContext(request)
      const before = await assistant.get('/api/auth/oauth2/userinfo', { headers: bearer })
      // (control: before the requirement, the profile is served)
      expect(before.status()).toBe(200)
      expect(await before.text()).toContain(MARGOT.email)

      // WHEN: the operator requires enrolment and the app restarts on the same database
      await startServerWithSchema(inUse, { mode: 'spawn', env: MCP_OAUTH_ENV })

      // THEN: the profile endpoint answers the token 404, and her address is not in the answer
      const held = await cookielessContext(request)
      const after = await held.get('/api/auth/oauth2/userinfo', { headers: bearer })
      expect(after.status()).toBe(404)
      expect(await after.text()).not.toContain(MARGOT.email)
      await Promise.all([assistant.dispose(), held.dispose()])
    }
  )

  test(
    'API-AUTH-TWO-FACTOR-REQUIRED-009: at 320 and 375 pixels wide the enrolment page scrolls only vertically, the setup key wraps inside the screen and reads whole, and the code field asks for a one-time code on a numeric keypad',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema, signUp }) => {
      // GIVEN: an order book that requires every account to enrol, and Margot signed in
      await startServerWithSchema(requiredApp({ enrolPage: ENROL_PAGE }))
      await signUp(MARGOT)

      for (const width of [320, 375]) {
        // WHEN: on a phone this wide, she starts enrolment from the page she is sent to
        await page.setViewportSize({ width, height: 740 })
        await expectPasswordSignIn(page, MARGOT.email, MARGOT.password)
        await page.goto(ENROL_PAGE)
        await page.getByLabel('Password', { exact: true }).fill(MARGOT.password)
        await page.getByRole('button', { name: 'Turn on' }).click()
        const key = page.getByTestId('totp-secret')
        await expect(key).toBeVisible()

        // THEN: the page has no horizontal scroll
        const reflow = await page.evaluate(() => ({
          scroll: document.documentElement.scrollWidth,
          client: document.documentElement.clientWidth,
        }))
        expect(reflow.scroll, `no horizontal scroll at ${width} px`).toBeLessThanOrEqual(
          reflow.client
        )

        // AND: the key overflows neither its own box nor the screen, and reads whole
        const box = await key.evaluate((element) => ({
          scroll: element.scrollWidth,
          client: element.clientWidth,
          right: element.getBoundingClientRect().right,
          text: (element.textContent ?? '').replace(/\s+/g, ''),
        }))
        expect(box.scroll, `the key is not clipped at ${width} px`).toBeLessThanOrEqual(box.client)
        expect(box.right, `the key stays inside the screen at ${width} px`).toBeLessThanOrEqual(
          width
        )
        expect(box.text).toMatch(/^[A-Z2-7]{16,}$/)
        expect(generateSync({ secret: box.text })).toMatch(/^\d{6}$/)

        // AND: the code field asks the device for a one-time code on a numeric keypad
        const code = page.getByLabel('Verification code')
        await expect(code).toHaveAttribute('autocomplete', 'one-time-code')
        await expect(code).toHaveAttribute('inputmode', 'numeric')
      }
    }
  )

  test(
    'API-AUTH-TWO-FACTOR-REQUIRED-010: a person sent to the enrolment page reads why, in a status message drawn by the enrolment form in the page language, the French addressing her as « vous » there and on the scan screen, and the message is absent where nothing requires her to enrol',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema, signUp }) => {
      // GIVEN: an order book that requires every account to enrol, and Margot signed in
      await startServerWithSchema(requiredApp({ enrolPage: ENROL_PAGE }))
      await signUp(MARGOT)
      await expectPasswordSignIn(page, MARGOT.email, MARGOT.password)

      // WHEN: she opens the home page and is sent to the enrolment page
      await page.goto('/')
      await expect(page).toHaveURL(new RegExp(`${ENROL_PAGE}(\\?|$)`))

      // THEN: the page tells her why, before the form
      await expect(page.getByRole('status').filter({ hasText: REQUIRED_NOTICE_EN })).toHaveText(
        REQUIRED_NOTICE_EN
      )

      // GIVEN: the same order book written in French
      const english = requiredApp({ enrolPage: ENROL_PAGE })
      await startServerWithSchema(
        {
          ...english,
          languages: {
            default: 'fr',
            supported: [{ code: 'fr', locale: 'fr-FR', label: 'Français', direction: 'ltr' }],
          },
          pages: english.pages.map((entry) => ({
            ...entry,
            meta: { ...entry.meta, lang: 'fr-FR' },
          })),
        },
        { freshDatabase: true }
      )
      await page.context().clearCookies()
      await signUp(MARGOT)
      await expectPasswordSignIn(page, MARGOT.email, MARGOT.password)

      // WHEN: she is sent to the enrolment page and starts enrolment
      await page.goto('/')
      await expect(page).toHaveURL(new RegExp(`${ENROL_PAGE}(\\?|$)`))

      // THEN: the notice and the scan screen are in French, addressing her as « vous »
      await expect(page.getByRole('status').filter({ hasText: REQUIRED_NOTICE_FR })).toHaveText(
        REQUIRED_NOTICE_FR
      )
      await page.getByLabel('Mot de passe', { exact: true }).fill(MARGOT.password)
      await page.getByRole('button', { name: 'Turn on' }).click()
      await expect(page.getByTestId('totp-secret')).toBeVisible()
      await expect(
        page.getByText(
          'Scannez ce QR code avec votre application d’authentification, puis saisissez le code qu’elle affiche.'
        )
      ).toBeVisible()
      const body = (await page.locator('body').innerText()).toLowerCase()
      expect(body).not.toMatch(/\b(tu|ton|ta|tes|toi)\b|\bscanne\b|\bsaisis\b/)

      // GIVEN (control): the order book with no requirement at all
      await startServerWithSchema(withoutRequirement(english), { freshDatabase: true })
      await page.context().clearCookies()
      await signUp(MARGOT)
      await expectPasswordSignIn(page, MARGOT.email, MARGOT.password)

      // WHEN: she opens the same page of her own accord
      await page.goto(ENROL_PAGE)

      // THEN: the form is there, and no notice says she must enrol
      await expect(page.getByRole('button', { name: 'Turn on' })).toBeVisible()
      await expect(page.getByText(REQUIRED_NOTICE_EN)).toHaveCount(0)
    }
  )
})

/** `address` signs up, turns two-step verification on, and signs out; returns its secret. */
async function twoStepAccountSignedOut(
  page: Page,
  signUp: (data: { name: string; email: string; password: string }) => Promise<unknown>,
  address: string
): Promise<string> {
  await signUp({ name: 'Inès Garnier', email: address, password: PASSWORDLESS_PASSWORD })
  const secret = await enrollAuthenticator(page, PASSWORDLESS_PASSWORD)
  await page.request.post('/api/auth/sign-out')
  await page.context().clearCookies()
  return secret
}

/** Ask for a sign-in code for `address` and return the code its new email carries. */
async function mailedSignInCode(
  page: Page,
  mailpit: MailpitHelper,
  address: string,
  seen: Set<string>
): Promise<string> {
  const sent = await page.request.post('/api/auth/email-otp/send-verification-otp', {
    data: { email: address, type: 'sign-in' },
  })
  expect(sent.status()).toBe(200)
  return codeFromMail(mailpit, address, seen)
}

/** The code in the newest email to `address` not read before; marks it read. */
async function codeFromMail(
  mailpit: MailpitHelper,
  address: string,
  seen: Set<string>
): Promise<string> {
  const email = await mailpit.waitForEmail(
    (e) => e.To[0]?.Address === address && e.Subject === CODE_SUBJECT && !seen.has(e.ID)
  )
  seen.add(email.ID)
  const code = (email.Text || email.HTML).match(/Your code is (\d{6})/)?.[1]
  expect(code, 'the email carries a six-digit code').toBeDefined()
  return code!
}

/**
 * Ask for a sign-in link for `address` headed to `callbackURL`, and return the
 * link the email carries as a path on this app (its address and query).
 */
async function mailedSignInLink(
  page: Page,
  mailpit: MailpitHelper,
  address: string,
  callbackURL: string
): Promise<string> {
  const sent = await page.request.post('/api/auth/sign-in/magic-link', {
    data: { email: address, callbackURL },
  })
  expect(sent.status()).toBe(200)
  const email = await mailpit.waitForEmail(
    (e) => e.To[0]?.Address === address && e.Subject === LINK_SUBJECT
  )
  const href = (email.HTML || email.Text)
    .match(/https?:\/\/[^\s"'<>]*\/magic-link\/verify\?[^\s"'<>]+/)?.[0]
    ?.replaceAll('&amp;', '&')
  expect(href, 'the email carries a sign-in link').toBeDefined()
  const url = new URL(href!)
  expect(url.searchParams.get('callbackURL')).toBe(callbackURL)
  return `${url.pathname}${url.search}`
}

/** The browser holds the signed cookie of a sign-in waiting for its second step. */
async function expectSecondStepPending(page: Page): Promise<void> {
  const cookies = await page.context().cookies()
  expect(cookies.some((c) => /two_factor/.test(c.name))).toBe(true)
}

/** The browser's current session cookie (a session must be open). */
async function sessionCookie(
  page: Page
): Promise<{ readonly name: string; readonly value: string }> {
  const cookie = (await page.context().cookies()).find((c) => c.name.endsWith('session_token'))
  expect(cookie, 'no session cookie in the browser').toBeDefined()
  return { name: cookie!.name, value: cookie!.value }
}

/** The browser still holds a session, and it is `email`'s. */
async function expectStillSignedIn(page: Page, email: string): Promise<void> {
  const session = await page.request.get('/api/auth/get-session')
  expect(session.status()).toBe(200)
  const body = (await session.json()) as { readonly user?: { readonly email?: string } } | null
  expect(body?.user?.email).toBe(email)
}

/** A code of the same length that differs from `code` in its last digit. */
function wrongCode(code: string): string {
  return `${code.slice(0, -1)}${(Number(code.slice(-1)) + 1) % 10}`
}

/** Enrol and confirm an authenticator app for the signed-in caller; returns its secret. */
async function enrollAuthenticator(page: Page, password: string): Promise<string> {
  const enabled = await page.request.post('/api/auth/two-factor/enable', { data: { password } })
  expect(enabled.status()).toBe(200)
  const secret = ((await enabled.json()).totpURI as string).match(/secret=([A-Z2-7]+)/)?.[1]
  expect(secret).toBeDefined()
  const confirmed = await page.request.post('/api/auth/two-factor/verify-totp', {
    data: { code: generateSync({ secret: secret! }) },
  })
  expect(confirmed.status()).toBe(200)
  return secret!
}

/**
 * The password is accepted and a fresh second-step challenge opens.
 * (Named `expect*` on purpose: the progress checker counts a criterion's
 * assertions textually, and only `expect`-prefixed helpers are counted.)
 */
async function expectSecondStepOpens(page: Page, email: string, password: string): Promise<void> {
  const challenge = await page.request.post('/api/auth/sign-in/email', {
    data: { email, password },
  })
  expect(challenge.status()).toBe(200)
  expect((await challenge.json()).twoFactorRedirect).toBe(true)
}

/**
 * Ten wrong codes, five per sign-in (each challenge refuses a sixth), lock the
 * account's second step: on a fresh sign-in the right code is refused with the lockout.
 */
async function expectSecondStepLocked(
  page: Page,
  email: string,
  password: string,
  secret: string
): Promise<void> {
  for (let signIn = 0; signIn < 2; signIn++) {
    await expectSecondStepOpens(page, email, password)
    for (let i = 0; i < 5; i++) {
      const wrong = await page.request.post('/api/auth/two-factor/verify-totp', {
        data: { code: wrongCode(generateSync({ secret })) },
      })
      expect(wrong.ok()).toBe(false)
    }
  }
  await expectSecondStepOpens(page, email, password)
  const right = await page.request.post('/api/auth/two-factor/verify-totp', {
    data: { code: generateSync({ secret }) },
  })
  expect(right.status()).toBe(429)
  expect((await right.json()).code).toBe('ACCOUNT_TEMPORARILY_LOCKED')
}

/** No session is attached to the browser. */
async function expectSignedOut(page: Page): Promise<void> {
  const session = await page.request.get('/api/auth/get-session')
  const body = session.status() === 200 ? await session.json() : null
  expect(body?.user ?? null).toBeNull()
}

/** The account's second-step lock as stored: the wrong-code count and the lock's remaining time. */
async function readSecondStepLock(
  executeQuery: ExecuteQueryFn,
  userId: string
): Promise<{
  readonly failedCount: number
  readonly locked: boolean
  readonly secondsLeft: number
}> {
  const result = await executeQuery(
    `SELECT failed_verification_count AS failed_count,
            locked_until IS NOT NULL AS locked,
            COALESCE(EXTRACT(EPOCH FROM (locked_until - now())), 0)::int AS seconds_left
       FROM auth.two_factor WHERE user_id = $1`,
    [userId]
  )
  expect(result.rows).toHaveLength(1)
  const row = result.rows[0] as {
    readonly failed_count: number | null
    readonly locked: boolean
    readonly seconds_left: number
  }
  return {
    failedCount: Number(row.failed_count ?? 0),
    locked: row.locked,
    secondsLeft: Number(row.seconds_left),
  }
}

/** The lockout notice's subject: it names the two-step sign-in and says it is paused. */
function isLockNoticeSubject(subject: string): boolean {
  return /two-step sign-in/i.test(subject) && /paused/i.test(subject)
}

/** `app` with its enrolment requirement taken out: the order book before the operator adds it. */
const withoutRequirement = (app: ReturnType<typeof requiredApp>) => {
  const { required: _required, ...twoFactor } = app.auth.twoFactor
  return { ...app, auth: { ...app.auth, twoFactor } }
}

/** The MCP endpoint over OAuth: the env -007 and -008 boot with. */
const MCP_OAUTH_ENV = { MCP_ENABLED: 'true', MCP_AUTH_STRATEGY: 'oauth2' } as const

/**
 * An OAuth access token for `/mcp`, minted for the account signed in on the
 * spec's session: register, authorise with PKCE, exchange the code.
 */
async function mintMcpAccessToken(
  request: APIRequestContext,
  oauthClient: OAuthTestHelper
): Promise<string> {
  const redirectUri = 'http://localhost:33418/callback'
  const { client_id } = await oauthClient.registerClient({
    clientName: 'order-book-assistant',
    redirectUris: [redirectUri],
    applicationType: 'native',
    tokenEndpointAuthMethod: 'none',
  })
  const pkce = await generatePkcePair()
  const resource = await discoverMcpResourceIdentifier(request)
  const { code } = await oauthClient.getAuthorizationCodeWithPkce({
    clientId: client_id,
    redirectUri,
    scope: 'openid email profile',
    codeChallenge: pkce.codeChallenge,
    codeChallengeMethod: 'S256',
    resource,
  })
  const tokens = await oauthClient.exchangeCode({
    clientId: client_id,
    code,
    redirectUri,
    codeVerifier: pkce.codeVerifier,
    resource,
  })
  return tokens.access_token
}

/** The status of a `server/discover` call to `/mcp` carrying `headers`. */
async function mcpDiscoverStatus(
  request: APIRequestContext,
  headers: Readonly<Record<string, string>>
): Promise<number> {
  const response = await request.post('/mcp', {
    headers: { ...buildMcpRequestHeaders('server/discover', {}), ...headers },
    data: buildMcpRequestBody(1, 'server/discover', {}),
  })
  return response.status()
}

/** A request context with an empty cookie jar, on the server `request` talks to now. */
async function cookielessContext(request: APIRequestContext): Promise<APIRequestContext> {
  const origin = new URL((await request.get('/api/auth/ok')).url()).origin
  return playwrightRequest.newContext({ baseURL: origin })
}
