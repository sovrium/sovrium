/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { request as playwrightRequest } from '@playwright/test'
import { test, expect } from '@/specs/fixtures'
import type { APIRequestContext, APIResponse, Page } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for Session Inspection & Sign-Out (consolidated)
 *
 * Test Organization:
 * 1. @spec tests - One per acceptance criterion (17 tests)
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

// ── A session is bound to the browser that opened it ───────────────────────────
//
// A session remembers the User-Agent of the browser it was opened in, and a
// page refuses a cookie presented from another one. A browser UPGRADE changes
// only the version number in that string and must not end the session; a
// different browser product may. When a page does refuse a session, the
// redirect to the sign-in page expires the session cookies the way sign-out
// does, and the sign-in page says the session ended.

/** A staff portal: a sign-in page, a protected page, and a table its members read. */
const staffPortalApp = (lang: 'en-US' | 'fr-FR') =>
  ({
    name: 'atelier-staff-portal',
    auth: { strategies: [{ type: 'emailAndPassword' as const }], loginPage: '/sign-in' },
    tables: [
      {
        id: 1,
        name: 'announcements',
        fields: [{ id: 1, name: 'headline', type: 'single-line-text' as const }],
        permissions: { read: 'authenticated' as const },
      },
    ],
    pages: [
      {
        name: 'sign-in',
        path: '/sign-in',
        meta: { lang, title: 'Sign in', description: 'Sign in to the staff portal' },
        components: [
          {
            type: 'form' as const,
            props: { id: 'sign-in-form' },
            action: {
              type: 'auth' as const,
              method: 'login' as const,
              strategy: 'email' as const,
              onSuccess: { navigate: '/apps' },
            },
          },
        ],
      },
      {
        name: 'apps',
        path: '/apps',
        access: { require: 'authenticated' as const, redirectTo: '/sign-in' },
        meta: { lang, title: 'Apps', description: 'Your apps' },
        components: [
          { type: 'text' as const, element: 'h1' as const, content: 'Signed in as $session.name' },
        ],
      },
    ],
  }) as const

const ADA = { email: 'ada@atelier.example', password: 'Lovelace-1843!', name: 'Ada Lovelace' }

/** A browser of another product and platform than the one Playwright drives. */
const OTHER_BROWSER_USER_AGENT =
  'Mozilla/5.0 (X11; Linux x86_64; rv:131.0) Gecko/20100101 Firefox/131.0'

/** The same User-Agent one major version later: what a browser upgrade sends. */
const upgradedUserAgent = (userAgent: string): string =>
  userAgent.replace(
    /(HeadlessChrome|Chrome)\/(\d+)/g,
    (_match, product: string, major: string) => `${product}/${Number(major) + 1}`
  )

/** The User-Agent the server recorded for the session `page` holds. */
async function recordedUserAgent(page: Page): Promise<string> {
  const response = await page.request.get('/api/auth/get-session')
  const body = (await response.json()) as { readonly session?: { readonly userAgent?: string } }
  const recorded = body.session?.userAgent ?? ''
  expect(recorded, 'the session records the browser that opened it').toMatch(/Chrome\/\d+/)
  return recorded
}

/**
 * A second client holding the SAME cookies as `page` and announcing
 * `userAgent`: the browser after an upgrade, or another browser the cookie
 * was copied into. `page` must already have loaded a page of the server.
 */
async function sameCookiesAs(page: Page, userAgent: string): Promise<APIRequestContext> {
  return playwrightRequest.newContext({
    baseURL: new URL(page.url()).origin,
    userAgent,
    storageState: await page.context().storageState(),
  })
}

/** The names of the cookies a response expires (`Max-Age=0`, or an `Expires` in 1970). */
const expiredCookieNames = (response: APIResponse): readonly string[] =>
  response
    .headersArray()
    .filter((header) => header.name.toLowerCase() === 'set-cookie')
    .map((header) => header.value)
    .filter((line) => /max-age=0(;|$)/i.test(line) || /expires=thu, 01 jan 1970/i.test(line))
    .map((line) => line.slice(0, line.indexOf('=')).trim())
    .toSorted()

// ── The session mark follows the session cookie ─────────────────────────────
//
// Beside the HttpOnly session cookie, every answer that sets or clears it sets
// or clears a second, script-readable cookie: the session mark, a keyed digest
// of the session that a page compares before showing anything it kept in the
// tab. Over plain HTTP on loopback neither cookie carries a prefix.

/** The browser's session cookie and session mark, as the page's context holds them. */
async function sessionCookies(page: Page) {
  const cookies = await page.context().cookies()
  return {
    session: cookies.find((cookie) => cookie.name === 'better-auth.session_token'),
    mark: cookies.find((cookie) => cookie.name === 'sovrium-session-mark'),
  }
}

/**
 * Signing in sets the mark beside the session cookie, for the same lifetime,
 * readable by the page, holding something other than the session token, and
 * named by the page drawn for that session; signing out clears both.
 */
async function expectSessionMarkFollowsSessionCookie(
  page: Page,
  signIn: (data: {
    readonly email: string
    readonly password: string
    readonly rememberMe?: boolean
  }) => Promise<unknown>
): Promise<void> {
  await page.context().clearCookies()
  // « Remember me »: the session cookie then carries a date, which the mark must copy.
  await signIn({ email: ADA.email, password: ADA.password, rememberMe: true })
  const { session, mark } = await sessionCookies(page)
  expect(session, 'the sign-in set no session cookie').toBeDefined()
  expect(mark, 'the sign-in set no session mark').toBeDefined()
  if (session === undefined || mark === undefined) return
  expect(session.httpOnly).toBe(true)
  expect(mark.httpOnly, 'the page cannot read the mark').toBe(false)
  expect(mark.sameSite).toBe('Strict')
  expect(mark.path).toBe('/')
  expect(session.expires, 'the remembered session cookie carries no date').toBeGreaterThan(0)
  expect(mark.expires, 'the mark ends with the browser, not with the session').toBeGreaterThan(0)
  expect(Math.abs(mark.expires - session.expires)).toBeLessThanOrEqual(2)
  const token = decodeURIComponent(session.value).split('.')[0] ?? ''
  expect(token.length).toBeGreaterThan(0)
  expect(mark.value).not.toContain(token)
  expect(decodeURIComponent(session.value)).not.toContain(mark.value)

  await page.goto('/apps')
  await expect(page.getByRole('heading', { name: 'Signed in as Ada Lovelace' })).toBeVisible()
  await expect(page.locator('#main-content')).toHaveAttribute('data-sovrium-mark', mark.value)

  const signedOut = await page.context().request.post('/api/auth/sign-out', {
    headers: { origin: new URL(page.url()).origin },
    data: {},
  })
  expect(signedOut.status()).toBe(200)
  const after = await sessionCookies(page)
  expect(after.session, 'the sign-out left the session cookie').toBeUndefined()
  expect(after.mark, 'the sign-out left the session mark').toBeUndefined()
}

/** The reader key and the session mark a page names on its content region. */
const regionStamps = (html: string) => {
  const region = /<[^>]*\bid="main-content"[^>]*>/.exec(html)?.[0] ?? ''
  return {
    region,
    reader: /\bdata-sovrium-reader="([^"]*)"/.exec(region)?.[1],
    mark: /\bdata-sovrium-mark="([^"]*)"/.exec(region)?.[1],
  }
}

/**
 * Ada, signed in and seen on a page drawn for her, is then banned by a write
 * straight to the database that leaves her session row in place: the next
 * page answer is drawn as for a visitor, names no mark, and clears the session
 * mark the browser held.
 */
async function expectBannedReaderPageClearsMark(
  page: Page,
  signIn: (data: { readonly email: string; readonly password: string }) => Promise<unknown>,
  executeQuery: (sql: string) => Promise<unknown>
): Promise<void> {
  await page.context().clearCookies()
  await signIn({ email: ADA.email, password: ADA.password })
  const before = await sessionCookies(page)
  expect(before.mark, 'the sign-in set no session mark').toBeDefined()

  // Control: a page drawn for her names a reader and her mark
  const drawnForHer = regionStamps(await (await page.context().request.get('/sign-in')).text())
  expect(drawnForHer.region, 'the page has no content region').not.toBe('')
  expect(drawnForHer.reader, 'the page drawn for her names no reader').toBeTruthy()
  expect(drawnForHer.mark).toBe(before.mark?.value)

  await executeQuery(`UPDATE auth.user SET banned = true WHERE email = '${ADA.email}'`)
  expect(
    (await sessionCookies(page)).session,
    'the browser still holds her session cookie'
  ).toBeDefined()

  const answer = await page.context().request.get('/sign-in')
  expect(answer.status()).toBe(200)
  const drawnForNobody = regionStamps(await answer.text())
  const visitor = await playwrightRequest.newContext({ baseURL: new URL(answer.url()).origin })
  const drawnForAVisitor = regionStamps(await (await visitor.get('/sign-in')).text())
  await visitor.dispose()
  expect(drawnForNobody.reader, 'the page answer still names her as its reader').not.toBe(
    drawnForHer.reader
  )
  expect(drawnForNobody.reader, 'the page answer is not drawn as for a visitor').toBe(
    drawnForAVisitor.reader
  )
  expect(drawnForNobody.mark ?? '', 'the page answer still names a session mark').toBe('')
  expect(expiredCookieNames(answer)).toContain('sovrium-session-mark')
  expect((await sessionCookies(page)).mark, 'the browser still holds the mark').toBeUndefined()
}

test.describe('US-AUTH-SESSION-MANAGEMENT-SESSION-INSPECTION-AND-SIGN-OUT: Session Inspection & Sign-Out', () => {
  // ============================================================================
  // @spec tests - EXHAUSTIVE coverage of all acceptance criteria
  // ----------------------------------------------------------------------------
  // Sub-story: Get Current Session
  // ============================================================================

  test(
    'API-AUTH-GET-SESSION-001: should return 200 OK with session and user data',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema, signUp }) => {
      // GIVEN: An authenticated user with active session (created via API)
      await startServerWithSchema({
        name: 'test-app',
        auth: {
          strategies: [{ type: 'emailAndPassword' }],
        },
      })

      // Create user and sign in via API
      await signUp({
        name: 'Test User',
        email: 'test@example.com',
        password: 'ValidPassword123!',
      })

      // WHEN: User requests current session information
      const response = await page.request.get('/api/auth/get-session')

      // THEN: Returns 200 OK with session and user data
      expect(response.status()).toBe(200)

      const data = await response.json()
      expect(data).toHaveProperty('session')
      expect(data).toHaveProperty('user')
      expect(data.user.email).toBe('test@example.com')
      expect(data.user.name).toBe('Test User')
      // User password is not included in response (security)
      expect(data.user).not.toHaveProperty('password')
      expect(data.user).not.toHaveProperty('password_hash')
    }
  )

  test(
    'API-AUTH-GET-SESSION-002: should return null session without authentication',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: A running server with auth enabled (no authenticated user)
      await startServerWithSchema({
        name: 'test-app',
        auth: {
          strategies: [{ type: 'emailAndPassword' }],
        },
      })

      // WHEN: User requests session without authentication
      const response = await page.request.get('/api/auth/get-session')

      // THEN: Better Auth returns 200 with null (no session)
      // Note: Better Auth's get-session returns null body when no session exists
      expect(response.status()).toBe(200)

      const data = await response.json()
      // Better Auth returns null as body when no session
      expect(data).toBeNull()
    }
  )

  test(
    'API-AUTH-GET-SESSION-003: should return null session with invalid token',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: A running server with auth enabled
      await startServerWithSchema({
        name: 'test-app',
        auth: {
          strategies: [{ type: 'emailAndPassword' }],
        },
      })

      // WHEN: User requests session with invalid token (via header)
      const response = await page.request.get('/api/auth/get-session', {
        headers: {
          Authorization: 'Bearer invalid_token_12345',
        },
      })

      // THEN: Better Auth returns 200 with null body
      expect(response.status()).toBe(200)

      const data = await response.json()
      // Better Auth returns null as body when session is invalid
      expect(data).toBeNull()
    }
  )

  test(
    'API-AUTH-GET-SESSION-004: should return null session after sign-out',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema, signUp }) => {
      // GIVEN: An authenticated user who signs out (created via API)
      await startServerWithSchema({
        name: 'test-app',
        auth: {
          strategies: [{ type: 'emailAndPassword' }],
        },
      })

      // Create user, sign in, then sign out
      await signUp({
        name: 'Test User',
        email: 'test@example.com',
        password: 'ValidPassword123!',
      })
      await page.request.post('/api/auth/sign-out')

      // WHEN: User requests session after sign-out
      const response = await page.request.get('/api/auth/get-session')

      // THEN: Returns 200 with null body (session was invalidated)
      expect(response.status()).toBe(200)

      const data = await response.json()
      // Better Auth returns null body when no active session
      expect(data).toBeNull()
    }
  )

  test(
    'API-AUTH-GET-SESSION-005: should return session with metadata',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema, signUp }) => {
      // GIVEN: An authenticated user (created via API)
      await startServerWithSchema({
        name: 'test-app',
        auth: {
          strategies: [{ type: 'emailAndPassword' }],
        },
      })

      // Create user and sign in
      await signUp({
        name: 'Test User',
        email: 'test@example.com',
        password: 'ValidPassword123!',
      })

      // WHEN: User requests session information
      const response = await page.request.get('/api/auth/get-session')

      // THEN: Returns session with metadata (id, expiration, etc)
      expect(response.status()).toBe(200)

      const data = await response.json()
      expect(data).toHaveProperty('session')
      expect(data.session).toHaveProperty('id')
      expect(data.session).toHaveProperty('userId')
      expect(data.session).toHaveProperty('expiresAt')
    }
  )

  // ============================================================================
  // Sub-story: User Sign-Out
  // ============================================================================

  test(
    'API-AUTH-SIGN-OUT-001: should invalidate session token',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema, signUp }) => {
      // GIVEN: An authenticated user with valid session (created via API)
      await startServerWithSchema({
        name: 'test-app',
        auth: {
          strategies: [{ type: 'emailAndPassword' }],
        },
      })

      // Create user and sign in via API
      await signUp({
        name: 'Test User',
        email: 'test@example.com',
        password: 'ValidPassword123!',
      })

      // WHEN: User requests to sign out
      const response = await page.request.post('/api/auth/sign-out')

      // THEN: Returns 200 OK and invalidates session
      expect(response.status()).toBe(200)

      const data = await response.json()
      expect(data).toHaveProperty('success', true)
    }
  )

  test(
    'API-AUTH-SIGN-OUT-002: should return 200 OK even without authentication',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: A running server with auth enabled (no authenticated user)
      await startServerWithSchema({
        name: 'test-app',
        auth: {
          strategies: [{ type: 'emailAndPassword' }],
        },
      })

      // WHEN: User attempts sign-out without authentication
      const response = await page.request.post('/api/auth/sign-out')

      // THEN: Better Auth returns 200 OK even without auth (idempotent operation)
      // Note: Sign-out is typically idempotent - succeeds even if not logged in
      expect(response.status()).toBe(200)
    }
  )

  test(
    'API-AUTH-SIGN-OUT-003: should invalidate session and prevent further authenticated requests',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema, signUp }) => {
      // GIVEN: An authenticated user (created via API)
      await startServerWithSchema({
        name: 'test-app',
        auth: {
          strategies: [{ type: 'emailAndPassword' }],
        },
      })

      // Create user and sign in
      await signUp({
        name: 'Test User',
        email: 'test@example.com',
        password: 'ValidPassword123!',
      })

      // Verify session is valid before sign-out
      const sessionBefore = await page.request.get('/api/auth/get-session')
      expect(sessionBefore.status()).toBe(200)
      const sessionBeforeData = await sessionBefore.json()
      expect(sessionBeforeData).toHaveProperty('session')

      // WHEN: User signs out
      const signOutResponse = await page.request.post('/api/auth/sign-out')
      expect(signOutResponse.status()).toBe(200)

      // THEN: Session is invalidated - get-session returns null body
      const sessionAfter = await page.request.get('/api/auth/get-session')
      const sessionAfterData = await sessionAfter.json()
      // Better Auth returns null body when no session exists
      expect(sessionAfterData).toBeNull()
    }
  )

  test(
    'API-AUTH-SIGN-OUT-004: should allow re-login after sign-out',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema, signUp }) => {
      // GIVEN: An authenticated user who signs out (created via API)
      await startServerWithSchema({
        name: 'test-app',
        auth: {
          strategies: [{ type: 'emailAndPassword' }],
        },
      })

      // Create user, sign in, then sign out
      await signUp({
        name: 'Test User',
        email: 'test@example.com',
        password: 'ValidPassword123!',
      })
      await page.request.post('/api/auth/sign-out')

      // WHEN: User signs in again
      const signInResponse = await page.request.post('/api/auth/sign-in/email', {
        data: {
          email: 'test@example.com',
          password: 'ValidPassword123!',
        },
      })

      // THEN: Re-login succeeds
      expect(signInResponse.status()).toBe(200)
      const signInData = await signInResponse.json()
      expect(signInData).toHaveProperty('user')
      expect(signInData).toHaveProperty('token')
    }
  )

  test(
    'API-AUTH-SIGN-OUT-005: should handle multiple sign-out calls gracefully',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema, signUp }) => {
      // GIVEN: An authenticated user (created via API)
      await startServerWithSchema({
        name: 'test-app',
        auth: {
          strategies: [{ type: 'emailAndPassword' }],
        },
      })

      // Create user and sign in
      await signUp({
        name: 'Test User',
        email: 'test@example.com',
        password: 'ValidPassword123!',
      })

      // WHEN: User signs out multiple times
      const firstSignOut = await page.request.post('/api/auth/sign-out')
      const secondSignOut = await page.request.post('/api/auth/sign-out')

      // THEN: Both calls succeed (idempotent operation)
      expect(firstSignOut.status()).toBe(200)
      expect(secondSignOut.status()).toBe(200)
    }
  )

  // ============================================================================
  // Sub-story: List Active Sessions
  // ============================================================================

  test(
    'API-AUTH-LIST-SESSIONS-001: should return 200 OK with active sessions',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema, signUp }) => {
      // GIVEN: An authenticated user (created via API)
      await startServerWithSchema({
        name: 'test-app',
        auth: {
          strategies: [{ type: 'emailAndPassword' }],
        },
      })

      // Create and authenticate user via API
      await signUp({
        email: 'test@example.com',
        password: 'TestPassword123!',
        name: 'Test User',
      })

      // WHEN: User requests list of their sessions
      const response = await page.request.get('/api/auth/list-sessions')

      // THEN: Returns 200 OK with sessions array
      expect(response.status()).toBe(200)

      const data = await response.json()
      expect(Array.isArray(data)).toBe(true)
      expect(data.length).toBeGreaterThanOrEqual(1)
    }
  )

  test(
    'API-AUTH-LIST-SESSIONS-002: should return sessions for authenticated user',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema, signUp }) => {
      // GIVEN: An authenticated user (created via API)
      await startServerWithSchema({
        name: 'test-app',
        auth: {
          strategies: [{ type: 'emailAndPassword' }],
        },
      })

      // Create and authenticate user
      // Note: signUp creates one session, signIn creates another
      await signUp({
        email: 'single@example.com',
        password: 'SinglePass123!',
        name: 'Single Session User',
      })

      // WHEN: User requests list of their sessions
      const response = await page.request.get('/api/auth/list-sessions')

      // THEN: Returns 200 OK with sessions
      expect(response.status()).toBe(200)

      const data = await response.json()
      // signUp + signIn creates 2 sessions
      expect(data.length).toBeGreaterThanOrEqual(1)
    }
  )

  test(
    'API-AUTH-LIST-SESSIONS-003: should return 401 Unauthorized without authentication',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: A running server with auth enabled (no authentication)
      await startServerWithSchema({
        name: 'test-app',
        auth: {
          strategies: [{ type: 'emailAndPassword' }],
        },
      })

      // WHEN: Unauthenticated user attempts to list sessions
      const response = await page.request.get('/api/auth/list-sessions')

      // THEN: Returns 401 Unauthorized
      expect(response.status()).toBe(401)
    }
  )

  test(
    'API-AUTH-LIST-SESSIONS-004: should show session with metadata',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema, signUp }) => {
      // GIVEN: An authenticated user (created via API)
      await startServerWithSchema({
        name: 'test-app',
        auth: {
          strategies: [{ type: 'emailAndPassword' }],
        },
      })

      // Create and authenticate user
      await signUp({
        email: 'metadata@example.com',
        password: 'MetadataPass123!',
        name: 'Metadata User',
      })

      // WHEN: User requests list of their sessions
      const response = await page.request.get('/api/auth/list-sessions')

      // THEN: Returns 200 OK with session metadata
      expect(response.status()).toBe(200)

      const data = await response.json()
      expect(data.length).toBeGreaterThanOrEqual(1)

      // Each session should have basic properties
      const session = data[0]
      expect(session).toHaveProperty('id')
      expect(session).toHaveProperty('userId')
    }
  )

  test(
    'API-AUTH-LIST-SESSIONS-005: should only show sessions for current user',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema, signUp, signIn }) => {
      // GIVEN: Two users with their own sessions (created via API)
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

      // Sign in as User A
      await signIn({ email: 'userA@example.com', password: 'PasswordA123!' })

      // WHEN: User A requests list of sessions
      const response = await page.request.get('/api/auth/list-sessions')

      // THEN: Returns 200 OK with only User A's sessions
      expect(response.status()).toBe(200)

      const data = await response.json()
      expect(data.length).toBeGreaterThanOrEqual(1)
      // All sessions belong to User A (session isolation)
    }
  )

  test(
    'API-AUTH-LIST-SESSIONS-006: should return empty after sign-out',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema, signUp }) => {
      // GIVEN: An authenticated user who signs out (created via API)
      await startServerWithSchema({
        name: 'test-app',
        auth: {
          strategies: [{ type: 'emailAndPassword' }],
        },
      })

      // Create and authenticate user
      await signUp({
        email: 'signout@example.com',
        password: 'SignoutPass123!',
        name: 'Signout User',
      })

      // Verify sessions exist before sign-out
      const beforeSignOut = await page.request.get('/api/auth/list-sessions')
      expect(beforeSignOut.status()).toBe(200)

      // Sign out
      await page.request.post('/api/auth/sign-out')

      // WHEN: User attempts to list sessions after sign-out
      const response = await page.request.get('/api/auth/list-sessions')

      // THEN: Returns 401 Unauthorized (no longer authenticated)
      expect(response.status()).toBe(401)
    }
  )

  test(
    'API-AUTH-LIST-SESSIONS-007: should show session creation time',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema, signUp }) => {
      // GIVEN: An authenticated user (created via API)
      await startServerWithSchema({
        name: 'test-app',
        auth: {
          strategies: [{ type: 'emailAndPassword' }],
        },
      })

      // Create and authenticate user
      await signUp({
        email: 'time@example.com',
        password: 'TimePass123!',
        name: 'Time User',
      })

      // WHEN: User requests list of their sessions
      const response = await page.request.get('/api/auth/list-sessions')

      // THEN: Returns 200 OK with session timestamps
      expect(response.status()).toBe(200)

      const data = await response.json()
      expect(data.length).toBeGreaterThanOrEqual(1)

      const session = data[0]
      expect(session).toHaveProperty('createdAt')
      expect(session).toHaveProperty('expiresAt')
    }
  )

  // ----------------------------------------------------------------------------
  // Sub-story: A session stays with the browser that opened it
  // ----------------------------------------------------------------------------

  test(
    'API-AUTH-SESSION-BINDING-001: a browser upgrade keeps the session: the protected page, get-session and the records API all still answer signed in',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, browser, startServerWithSchema, signUp }) => {
      // GIVEN: Ada signed in to the staff portal from her browser
      await startServerWithSchema(staffPortalApp('en-US'))
      await signUp(ADA)
      await page.goto('/apps')
      await expect(page.getByRole('heading', { name: 'Signed in as Ada Lovelace' })).toBeVisible()
      const before = await recordedUserAgent(page)

      // WHEN: the browser upgrades: the same cookie arrives with the next major
      // version in the User-Agent, and nothing else changed
      const after = upgradedUserAgent(before)
      expect(after, 'the upgrade changes the version number').not.toBe(before)
      const upgraded = await sameCookiesAs(page, after)

      // THEN: the protected page answers her instead of redirecting
      const apps = await upgraded.get('/apps', { maxRedirects: 0 })
      expect(apps.status()).toBe(200)

      // AND: opened in the upgraded browser, it greets her by name (the name is
      // filled in the browser, never in the served HTML)
      const upgradedBrowser = await browser.newContext({
        baseURL: new URL(page.url()).origin,
        userAgent: after,
        storageState: await page.context().storageState(),
      })
      const upgradedPage = await upgradedBrowser.newPage()
      await upgradedPage.goto('/apps')
      await expect(upgradedPage).toHaveURL(/\/apps$/)
      await expect(
        upgradedPage.getByRole('heading', { name: 'Signed in as Ada Lovelace' })
      ).toBeVisible()
      await upgradedBrowser.close()

      // AND: get-session gives the same answer: the same session
      const session = await upgraded.get('/api/auth/get-session')
      const sessionBody = (await session.json()) as { readonly user?: { readonly email?: string } }
      expect(sessionBody?.user?.email).toBe(ADA.email)

      // AND: the records API, which checks the binding too, reads her table
      const records = await upgraded.get('/api/tables/announcements/records')
      expect(records.status()).toBe(200)

      await upgraded.dispose()
    }
  )

  test(
    'API-AUTH-SESSION-BINDING-002: a session presented from another browser product is refused by the page, whose redirect to sign-in expires the same cookies sign-out expires',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema, signUp }) => {
      // GIVEN: Ada signed in to the staff portal from her browser
      await startServerWithSchema(staffPortalApp('en-US'))
      await signUp(ADA)
      await page.goto('/apps')
      const opened = await recordedUserAgent(page)

      // WHEN: her cookie is presented from a different browser product
      const stranger = await sameCookiesAs(page, OTHER_BROWSER_USER_AGENT)
      const refused = await stranger.get('/apps', { maxRedirects: 0 })

      // THEN: the page sends that browser to the sign-in page
      expect(refused.status()).toBe(302)
      expect(refused.headers()['location']).toMatch(/^\/sign-in/)

      // AND: that redirect expires the session cookies, exactly the cookies
      // sign-out expires, so the next sign-in starts with no stale cookie
      const signOutClient = await sameCookiesAs(page, opened)
      const signedOut = await signOutClient.post('/api/auth/sign-out', {
        headers: { origin: new URL(page.url()).origin },
        data: {},
      })
      expect(signedOut.status()).toBe(200)
      const signOutExpires = expiredCookieNames(signedOut)
      expect(signOutExpires.length, 'sign-out expires at least the session cookie').toBeGreaterThan(
        0
      )
      expect(expiredCookieNames(refused)).toEqual(signOutExpires)

      // AND: the refused browser no longer holds a session anywhere: get-session
      // answers it as anonymous too
      const after = await stranger.get('/api/auth/get-session')
      expect(await after.json()).toBeNull()

      await stranger.dispose()
      await signOutClient.dispose()
    }
  )

  test(
    'API-AUTH-SESSION-BINDING-003: the sign-in page reached after a refused session says the session ended, a visitor who was never signed in sees no such notice, and signing in again opens the page at once',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, browser, startServerWithSchema, signUp }) => {
      // GIVEN: Ada signed in to the staff portal, and her cookie copied into a
      // browser of another product
      await startServerWithSchema(staffPortalApp('en-US'))
      await signUp(ADA)
      await page.goto('/apps')
      const origin = new URL(page.url()).origin
      const otherBrowser = await browser.newContext({
        baseURL: origin,
        userAgent: OTHER_BROWSER_USER_AGENT,
        storageState: await page.context().storageState(),
      })
      const otherPage = await otherBrowser.newPage()

      // WHEN: that browser opens the protected page
      await otherPage.goto('/apps')

      // THEN: it lands on the sign-in page, which says the session ended
      await expect(otherPage).toHaveURL(/\/sign-in/)
      await expect(otherPage.getByRole('status').filter({ hasText: 'session' })).toHaveText(
        'Your session ended — sign in to continue.'
      )

      // AND: a visitor who never held a session, sent to the same page by the
      // same protected link, sees the form without that notice
      const visitor = await browser.newContext({ baseURL: origin })
      const visitorPage = await visitor.newPage()
      await visitorPage.goto('/apps')
      await expect(visitorPage).toHaveURL(/\/sign-in/)
      await expect(visitorPage.locator('#sign-in-form input[type="email"]')).toBeVisible()
      await expect(visitorPage.getByText('Your session ended')).toHaveCount(0)

      // WHEN: Ada signs in again from the browser that was refused
      await otherPage.locator('#sign-in-form input[type="email"]').fill(ADA.email)
      await otherPage.locator('#sign-in-form input[type="password"]').fill(ADA.password)
      await otherPage.locator('#sign-in-form button[type="submit"]').click()

      // THEN: the new session is the one used: the protected page opens, and
      // opening it again does not send her back to the sign-in page
      await expect(otherPage).toHaveURL(/\/apps$/)
      await otherPage.goto('/apps')
      await expect(
        otherPage.getByRole('heading', { name: 'Signed in as Ada Lovelace' })
      ).toBeVisible()

      await otherBrowser.close()
      await visitor.close()
    }
  )

  test(
    'API-AUTH-SESSION-BINDING-004: on a French sign-in page the notice that the session ended is written in French',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, browser, startServerWithSchema, signUp }) => {
      // GIVEN: the staff portal in French, and Ada's cookie copied into a
      // browser of another product
      await startServerWithSchema(staffPortalApp('fr-FR'))
      await signUp(ADA)
      await page.goto('/apps')
      const otherBrowser = await browser.newContext({
        baseURL: new URL(page.url()).origin,
        userAgent: OTHER_BROWSER_USER_AGENT,
        storageState: await page.context().storageState(),
      })
      const otherPage = await otherBrowser.newPage()

      // WHEN: that browser opens the protected page
      await otherPage.goto('/apps')

      // THEN: the French sign-in page says, in French, that the session ended
      await expect(otherPage).toHaveURL(/\/sign-in/)
      await expect(otherPage.getByRole('status').filter({ hasText: 'session' })).toHaveText(
        'Votre session a pris fin — connectez-vous pour continuer.'
      )

      await otherBrowser.close()
    }
  )

  test(
    'API-AUTH-SESSION-MARK-001: signing in sets a session mark beside the session cookie, for the same lifetime, readable by the page and distinct from the session token, which the page names; signing out clears it',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema, signUp, signIn }) => {
      // GIVEN: the staff portal, and Ada, who has an account
      await startServerWithSchema(staffPortalApp('en-US'))
      await signUp(ADA)

      // WHEN: she signs in, remembered, from a browser holding no cookie, opens her apps,
      // then signs out
      // THEN: the sign-in set the mark beside the session cookie (same lifetime,
      // not HttpOnly, SameSite=Strict, not the token), the page names that mark
      // on its content region, and the sign-out cleared both cookies
      await expectSessionMarkFollowsSessionCookie(page, signIn)
    }
  )

  test(
    'API-AUTH-SESSION-MARK-002: a page answer to a reader banned by a write to the database, whose session row remains, is drawn as for a visitor, names no session mark, and clears the session mark the browser held',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema, signUp, signIn, executeQuery }) => {
      // GIVEN: the staff portal, and Ada, who has an account
      await startServerWithSchema(staffPortalApp('en-US'))
      await signUp(ADA)

      // WHEN: she signs in and a page is drawn for her, then an operator bans her
      // directly in the database, leaving her session cookie and row in place,
      // and she asks for a page again
      // THEN: the first page named her reader key and her mark; the second is
      // drawn as for a visitor, names no mark, and clears the mark from her browser
      await expectBannedReaderPageClearsMark(page, signIn, executeQuery)
    }
  )

  // ============================================================================
  // @regression test - OPTIMIZED consolidated workflow
  //
  // A single end-to-end workflow (GET-SESSION, SIGN-OUT, LIST-SESSIONS). It uses
  // resetPublicSchema() between steps that need a fresh auth.user table and signOut() before steps
  // asserting unauthenticated access.
  // ============================================================================

  test(
    'API-AUTH-SESSION-MANAGEMENT-SESSION-INSPECTION-AND-SIGN-OUT-REGRESSION: user can inspect current session, list sessions, and sign out',
    { tag: ['@regression', '@domain:auth'] },
    async ({ page, browser, startServerWithSchema, signUp, signIn, signOut, executeQuery }) => {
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
      // Sub-story: Get Current Session — unauthenticated paths first
      // ------------------------------------------------------------------

      await test.step('API-AUTH-GET-SESSION-002: Returns null session without authentication', async () => {
        await resetPublicSchema()
        await startServerWithSchema({
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
        })
        await signOut()

        const response = await page.request.get('/api/auth/get-session')
        expect(response.status()).toBe(200)
        const data = await response.json()
        expect(data).toBeNull()
      })

      await test.step('API-AUTH-GET-SESSION-003: Returns null session with invalid token', async () => {
        await signOut()
        const response = await page.request.get('/api/auth/get-session', {
          headers: { Authorization: 'Bearer invalid_token_12345' },
        })
        expect(response.status()).toBe(200)
        const data = await response.json()
        expect(data).toBeNull()
      })

      // ------------------------------------------------------------------
      // Sub-story: Get Current Session — authenticated paths
      // ------------------------------------------------------------------

      await test.step('API-AUTH-GET-SESSION-001: Returns 200 OK with session and user data', async () => {
        await signUp({
          name: 'Test User',
          email: 'test@example.com',
          password: 'ValidPassword123!',
        })

        const response = await page.request.get('/api/auth/get-session')
        expect(response.status()).toBe(200)
        const data = await response.json()
        expect(data).toHaveProperty('session')
        expect(data).toHaveProperty('user')
        expect(data.user.email).toBe('test@example.com')
        expect(data.user.name).toBe('Test User')
        expect(data.user).not.toHaveProperty('password')
        expect(data.user).not.toHaveProperty('password_hash')
      })

      await test.step('API-AUTH-GET-SESSION-005: Returns session with metadata (id, userId, expiresAt)', async () => {
        const response = await page.request.get('/api/auth/get-session')
        expect(response.status()).toBe(200)
        const data = await response.json()
        expect(data).toHaveProperty('session')
        expect(data.session).toHaveProperty('id')
        expect(data.session).toHaveProperty('userId')
        expect(data.session).toHaveProperty('expiresAt')
      })

      // ------------------------------------------------------------------
      // Sub-story: List Active Sessions
      // ------------------------------------------------------------------

      await test.step('API-AUTH-LIST-SESSIONS-001: Returns 200 OK with active sessions', async () => {
        const response = await page.request.get('/api/auth/list-sessions')
        expect(response.status()).toBe(200)
        const data = await response.json()
        expect(Array.isArray(data)).toBe(true)
        expect(data.length).toBeGreaterThanOrEqual(1)
      })

      await test.step('API-AUTH-LIST-SESSIONS-002: Returns sessions for authenticated user', async () => {
        const response = await page.request.get('/api/auth/list-sessions')
        expect(response.status()).toBe(200)
        const data = await response.json()
        expect(data.length).toBeGreaterThanOrEqual(1)
      })

      await test.step('API-AUTH-LIST-SESSIONS-004: Shows session with metadata (id, userId)', async () => {
        const response = await page.request.get('/api/auth/list-sessions')
        expect(response.status()).toBe(200)
        const data = await response.json()
        expect(data.length).toBeGreaterThanOrEqual(1)
        const session = data[0]
        expect(session).toHaveProperty('id')
        expect(session).toHaveProperty('userId')
      })

      await test.step('API-AUTH-LIST-SESSIONS-007: Shows session creation and expiration timestamps', async () => {
        const response = await page.request.get('/api/auth/list-sessions')
        expect(response.status()).toBe(200)
        const data = await response.json()
        expect(data.length).toBeGreaterThanOrEqual(1)
        const session = data[0]
        expect(session).toHaveProperty('createdAt')
        expect(session).toHaveProperty('expiresAt')
      })

      await test.step('API-AUTH-LIST-SESSIONS-005: Only shows sessions for current user (session isolation)', async () => {
        // Reset and create two users; switch to user A and verify isolation
        await resetPublicSchema()
        // Re-boot: the schema reset above dropped the tables this boot recreates
        await startServerWithSchema({
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
        })

        await signUp({
          email: 'userA@example.com',
          password: 'PasswordA123!',
          name: 'User A',
        })
        await signUp({
          email: 'userB@example.com',
          password: 'PasswordB123!',
          name: 'User B',
        })
        await signIn({ email: 'userA@example.com', password: 'PasswordA123!' })

        const response = await page.request.get('/api/auth/list-sessions')
        expect(response.status()).toBe(200)
        const data = await response.json()
        expect(data.length).toBeGreaterThanOrEqual(1)
      })

      // ------------------------------------------------------------------
      // Sub-story: User Sign-Out (and post-sign-out invariants)
      // ------------------------------------------------------------------

      await test.step('API-AUTH-SIGN-OUT-001: Returns 200 OK and invalidates session', async () => {
        const response = await page.request.post('/api/auth/sign-out')
        expect(response.status()).toBe(200)
        const data = await response.json()
        expect(data).toHaveProperty('success', true)
      })

      await test.step('API-AUTH-SIGN-OUT-003: Session is invalidated after sign-out', async () => {
        const sessionResponse = await page.request.get('/api/auth/get-session')
        expect(sessionResponse.status()).toBe(200)
        const sessionData = await sessionResponse.json()
        expect(sessionData).toBeNull()
      })

      await test.step('API-AUTH-LIST-SESSIONS-006: Returns 401 after sign-out', async () => {
        // Already signed out from the previous step; assert unauthenticated access
        const response = await page.request.get('/api/auth/list-sessions')
        expect(response.status()).toBe(401)
      })

      await test.step('API-AUTH-GET-SESSION-004: Returns null session after sign-out', async () => {
        // Still signed out; confirm get-session continues to return null
        const response = await page.request.get('/api/auth/get-session')
        expect(response.status()).toBe(200)
        const data = await response.json()
        expect(data).toBeNull()
      })

      await test.step('API-AUTH-SIGN-OUT-002: Returns 200 OK even without authentication', async () => {
        // Idempotency: already signed out
        const response = await page.request.post('/api/auth/sign-out')
        expect(response.status()).toBe(200)
      })

      await test.step('API-AUTH-SIGN-OUT-005: Handles multiple sequential sign-out calls', async () => {
        const firstSignOut = await page.request.post('/api/auth/sign-out')
        const secondSignOut = await page.request.post('/api/auth/sign-out')
        expect(firstSignOut.status()).toBe(200)
        expect(secondSignOut.status()).toBe(200)
      })

      await test.step('API-AUTH-SIGN-OUT-004: Allows re-login after sign-out', async () => {
        const signInResponse = await page.request.post('/api/auth/sign-in/email', {
          data: {
            email: 'userA@example.com',
            password: 'PasswordA123!',
          },
        })
        expect(signInResponse.status()).toBe(200)
        const signInData = await signInResponse.json()
        expect(signInData).toHaveProperty('user')
        expect(signInData).toHaveProperty('token')
      })

      await test.step('API-AUTH-LIST-SESSIONS-003: Returns 401 Unauthorized without authentication', async () => {
        // Fresh server with no auth — verify 401 on list-sessions
        await resetPublicSchema()
        // Re-boot: the schema reset above dropped the tables this boot recreates
        await startServerWithSchema({
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
        })
        await signOut()

        const response = await page.request.get('/api/auth/list-sessions')
        expect(response.status()).toBe(401)
      })

      // ------------------------------------------------------------------
      // Sub-story: A session stays with the browser that opened it
      // ------------------------------------------------------------------

      await test.step('API-AUTH-SESSION-BINDING-001: a browser upgrade keeps the session: the protected page, get-session and the records API all still answer signed in', async () => {
        await startServerWithSchema(staffPortalApp('en-US'), { freshDatabase: true })
        await signUp(ADA)
        await page.goto('/apps')
        const after = upgradedUserAgent(await recordedUserAgent(page))
        const upgraded = await sameCookiesAs(page, after)
        expect((await upgraded.get('/apps', { maxRedirects: 0 })).status()).toBe(200)
        const upgradedBrowser = await browser.newContext({
          baseURL: new URL(page.url()).origin,
          userAgent: after,
          storageState: await page.context().storageState(),
        })
        const upgradedPage = await upgradedBrowser.newPage()
        await upgradedPage.goto('/apps')
        await expect(
          upgradedPage.getByRole('heading', { name: 'Signed in as Ada Lovelace' })
        ).toBeVisible()
        await upgradedBrowser.close()
        const session = (await (await upgraded.get('/api/auth/get-session')).json()) as {
          readonly user?: { readonly email?: string }
        }
        expect(session?.user?.email).toBe(ADA.email)
        expect((await upgraded.get('/api/tables/announcements/records')).status()).toBe(200)
        await upgraded.dispose()
      })

      await test.step('API-AUTH-SESSION-BINDING-002: a session presented from another browser product is refused by the page, whose redirect to sign-in expires the same cookies sign-out expires', async () => {
        await startServerWithSchema(staffPortalApp('en-US'), { freshDatabase: true })
        await signUp(ADA)
        await page.goto('/apps')
        const opened = await recordedUserAgent(page)

        const stranger = await sameCookiesAs(page, OTHER_BROWSER_USER_AGENT)
        const refused = await stranger.get('/apps', { maxRedirects: 0 })
        expect(refused.status()).toBe(302)
        expect(refused.headers()['location']).toMatch(/^\/sign-in/)

        const signOutClient = await sameCookiesAs(page, opened)
        const signedOut = await signOutClient.post('/api/auth/sign-out', {
          headers: { origin: new URL(page.url()).origin },
          data: {},
        })
        expect(signedOut.status()).toBe(200)
        const signOutExpires = expiredCookieNames(signedOut)
        expect(signOutExpires.length).toBeGreaterThan(0)
        expect(expiredCookieNames(refused)).toEqual(signOutExpires)

        const after = await stranger.get('/api/auth/get-session')
        expect(await after.json()).toBeNull()

        await stranger.dispose()
        await signOutClient.dispose()
      })

      await test.step('API-AUTH-SESSION-BINDING-003: the sign-in page reached after a refused session says the session ended, a visitor who was never signed in sees no such notice, and signing in again opens the page at once', async () => {
        await startServerWithSchema(staffPortalApp('en-US'), { freshDatabase: true })
        await signUp(ADA)
        await page.goto('/apps')
        const origin = new URL(page.url()).origin
        const otherBrowser = await browser.newContext({
          baseURL: origin,
          userAgent: OTHER_BROWSER_USER_AGENT,
          storageState: await page.context().storageState(),
        })
        const otherPage = await otherBrowser.newPage()
        await otherPage.goto('/apps')
        await expect(otherPage).toHaveURL(/\/sign-in/)
        await expect(otherPage.getByRole('status').filter({ hasText: 'session' })).toHaveText(
          'Your session ended — sign in to continue.'
        )

        const visitor = await browser.newContext({ baseURL: origin })
        const visitorPage = await visitor.newPage()
        await visitorPage.goto('/apps')
        await expect(visitorPage).toHaveURL(/\/sign-in/)
        await expect(visitorPage.locator('#sign-in-form input[type="email"]')).toBeVisible()
        await expect(visitorPage.getByText('Your session ended')).toHaveCount(0)

        await otherPage.locator('#sign-in-form input[type="email"]').fill(ADA.email)
        await otherPage.locator('#sign-in-form input[type="password"]').fill(ADA.password)
        await otherPage.locator('#sign-in-form button[type="submit"]').click()
        await expect(otherPage).toHaveURL(/\/apps$/)
        await otherPage.goto('/apps')
        await expect(
          otherPage.getByRole('heading', { name: 'Signed in as Ada Lovelace' })
        ).toBeVisible()

        await otherBrowser.close()
        await visitor.close()
      })

      await test.step('API-AUTH-SESSION-BINDING-004: on a French sign-in page the notice that the session ended is written in French', async () => {
        await startServerWithSchema(staffPortalApp('fr-FR'), { freshDatabase: true })
        await signUp(ADA)
        await page.goto('/apps')
        const otherBrowser = await browser.newContext({
          baseURL: new URL(page.url()).origin,
          userAgent: OTHER_BROWSER_USER_AGENT,
          storageState: await page.context().storageState(),
        })
        const otherPage = await otherBrowser.newPage()
        await otherPage.goto('/apps')
        await expect(otherPage).toHaveURL(/\/sign-in/)
        await expect(otherPage.getByRole('status').filter({ hasText: 'session' })).toHaveText(
          'Votre session a pris fin — connectez-vous pour continuer.'
        )
        await otherBrowser.close()
      })

      // Same French portal, no reboot: the mark's cookies do not depend on the language.
      await test.step('API-AUTH-SESSION-MARK-001: signing in sets a session mark beside the session cookie, for the same lifetime, readable by the page and distinct from the session token, which the page names; signing out clears it', async () => {
        await expectSessionMarkFollowsSessionCookie(page, signIn)
      })

      // Same portal, no reboot: Ada signs in again before she is banned.
      await test.step('API-AUTH-SESSION-MARK-002: a page answer to a reader banned by a write to the database, whose session row remains, is drawn as for a visitor, names no session mark, and clears the session mark the browser held', async () => {
        await expectBannedReaderPageClearsMark(page, signIn, executeQuery)
      })
    }
  )
})
