/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import type { APIRequestContext, APIResponse } from '@playwright/test'

// Stays on the spawned server: an environment variable it sets per boot (office, storage, pause or provider) does not reach the in-process server's module state.

/**
 * E2E specs for the auth CORS allowlist.
 *
 * Source: src/presentation/api/auth/better-auth-routes.ts (`setupAuthMiddleware`)
 *
 * ──────────────────────────────────────────────────────────────────────────
 * SECURITY CONTRACT — CORS must NOT reflect arbitrary origins.
 * ──────────────────────────────────────────────────────────────────────────
 * The auth CORS middleware answers a credentialed cross-origin request on
 * `/api/auth/*` from an allowlist of origins:
 *   • the app's own canonical origin (derived from `BASE_URL`) is allowed;
 *   • loopback origins are reflected only when the transport posture is
 *     relaxed (loopback bind), preserving local cross-port DX;
 *   • any other (foreign) origin gets NO `Access-Control-Allow-Origin` echo.
 *
 * HARNESS NOTE: the non-loopback posture is signalled via
 * `BASE_URL=https://app.example.com` (the socket still binds loopback so the
 * harness reaches it — see csrf-enforcement.spec.ts header). On that server a
 * foreign origin must be denied while the declared BASE_URL origin is allowed.
 *
 * ──────────────────────────────────────────────────────────────────────────
 * THE OPERATOR'S ORIGIN LIST — SOVRIUM_CORS_ORIGINS (criteria 004-013)
 * ──────────────────────────────────────────────────────────────────────────
 * A custom front-end hosted on another origin calls the data API
 * (`/api/tables/*`, `/api/buckets/*`) and the sign-in routes (`/api/auth/*`)
 * with the visitor's cookie. The operator names those origins in
 * `SOVRIUM_CORS_ORIGINS`; each is echoed with credentials allowed and its
 * preflights granted, the sign-in routes trust it, and on a public deployment
 * the session cookie becomes `SameSite=None; Secure`. Because that cookie then
 * travels on cross-site requests, the same routes refuse a cookie-bearing
 * write from an unlisted Origin with 403. The operator API (`/api/admin/*`)
 * never answers a listed origin. Unset, nothing changes (criterion 008).
 *
 * Each boot sets the variable on the spawned server, which is why this file
 * stays on the spawned mode.
 */

const APP_ORIGIN = 'https://app.example.com'
const FOREIGN_ORIGIN = 'https://evil.example.com'

/** The custom front-end's origin, on another site than the app (SOVRIUM_CORS_ORIGINS). */
const LISTED_ORIGIN = 'https://front.partner.example'

/**
 * A session cookie the server never issued. It makes a request "cookie-bearing"
 * for the cross-site checks, which run before any session is looked up.
 */
const FORGED_SESSION_COOKIE = '__Secure-better-auth.session_token=forged.value'

/** An app with sign-in and one table a custom front-end reads and writes. */
const NOTES_APP = {
  name: 'cors-app',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [
    {
      id: 1,
      name: 'notes',
      fields: [{ id: 1, name: 'title', type: 'single-line-text' as const }],
    },
  ],
} as const

/** `request.fetch` takes no relative path: resolve one against the server just booted. */
const absoluteUrl = async (request: APIRequestContext, path: string): Promise<string> =>
  new URL(path, (await request.get('/api/health')).url()).href

/** The `Set-Cookie` line that carries the session token, or '' when there is none. */
const sessionCookieOf = (response: APIResponse): string =>
  response
    .headersArray()
    .filter(({ name }) => name.toLowerCase() === 'set-cookie')
    .map(({ value }) => value)
    .find((value) => value.includes('better-auth.session_token=')) ?? ''

/** A records write carrying a forged session cookie, for the cross-site guard. */
const forgedWrite = (request: APIRequestContext, headers: Readonly<Record<string, string>>) =>
  request.post('/api/tables/1/records', {
    headers: { cookie: FORGED_SESSION_COOKIE, ...headers },
    data: { fields: { title: 'Wire the payment run' } },
  })

/** One visitor's sign-up, whose answer carries the session cookie. */
const signUpGrace = (request: APIRequestContext) =>
  request.post('/api/auth/sign-up/email', {
    data: { email: 'grace@example.com', password: 'HopperPass123!', name: 'Grace Hopper' },
  })

test.describe('US-SECURITY-CORS-ALLOWLIST: auth CORS does not reflect arbitrary origins', () => {
  // ── @spec tests ──────────────────────────────────────────────────────────

  test(
    'API-SECURITY-CORS-001: a foreign Origin is NOT echoed in Access-Control-Allow-Origin on /api/auth/get-session',
    { tag: ['@spec', '@domain:auth'] },
    async ({ request, startServerWithSchema }) => {
      // GIVEN: A non-loopback-posture server whose canonical origin is APP_ORIGIN
      await startServerWithSchema(
        {
          name: 'cors-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
        },
        { env: { BASE_URL: APP_ORIGIN } }
      )

      // WHEN: A cross-origin request from a FOREIGN site hits the auth surface
      const response = await request.get('/api/auth/get-session', {
        headers: { origin: FOREIGN_ORIGIN },
      })

      // THEN: The server does NOT echo the foreign origin — a foreign site
      // cannot read the credentialed response.
      const acao = response.headers()['access-control-allow-origin']
      expect(acao).not.toBe(FOREIGN_ORIGIN)
    }
  )

  test(
    "API-SECURITY-CORS-002: the app's own BASE_URL origin IS allowed on /api/auth/get-session",
    { tag: ['@spec', '@domain:auth'] },
    async ({ request, startServerWithSchema }) => {
      // GIVEN: A non-loopback-posture server whose canonical origin is APP_ORIGIN
      await startServerWithSchema(
        {
          name: 'cors-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
        },
        { env: { BASE_URL: APP_ORIGIN } }
      )

      // WHEN: A request from the app's OWN origin hits the auth surface
      const response = await request.get('/api/auth/get-session', {
        headers: { origin: APP_ORIGIN },
      })

      // THEN: The app's own origin is allowed (echoed back) so the first-party
      // browser app can read its own authenticated responses.
      const acao = response.headers()['access-control-allow-origin']
      expect(acao).toBe(APP_ORIGIN)
    }
  )

  test(
    'API-SECURITY-CORS-003: on a loopback bind, localhost origins are still reflected (dev cross-port DX preserved)',
    { tag: ['@spec', '@domain:auth'] },
    async ({ request, startServerWithSchema }) => {
      // GIVEN: A default loopback-bind server (relaxed transport posture, no BASE_URL)
      await startServerWithSchema({
        name: 'cors-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
      })

      // WHEN: A localhost cross-port request hits the auth surface (the common
      // local-dev shape: SPA on :5173 calling the API)
      const localhostOrigin = 'http://localhost:5173'
      const response = await request.get('/api/auth/get-session', {
        headers: { origin: localhostOrigin },
      })

      // THEN: localhost is reflected so local cross-port development still works
      const acao = response.headers()['access-control-allow-origin']
      expect(acao).toBe(localhostOrigin)
    }
  )

  // ── @spec tests: the operator's origin list (SOVRIUM_CORS_ORIGINS) ───────

  test(
    'API-SECURITY-CORS-004: a records API request from an origin SOVRIUM_CORS_ORIGINS names is answered with that origin, credentials allowed and Vary: Origin',
    { tag: ['@spec', '@domain:security'] },
    async ({ request, startServerWithSchema }) => {
      // GIVEN: a public deployment whose operator lists the front-end's origin
      await startServerWithSchema(NOTES_APP, {
        env: { BASE_URL: APP_ORIGIN, SOVRIUM_CORS_ORIGINS: LISTED_ORIGIN },
      })

      // WHEN: the front-end's browser code calls the records API
      const response = await request.get('/api/tables/1/records', {
        headers: { origin: LISTED_ORIGIN },
      })

      // THEN: the browser may hand the answer to that origin, with the cookie
      const headers = response.headers()
      expect(headers['access-control-allow-origin']).toBe(LISTED_ORIGIN)
      expect(headers['access-control-allow-credentials']).toBe('true')
      expect(headers['vary'] ?? '').toMatch(/\borigin\b/i)
    }
  )

  test(
    "API-SECURITY-CORS-005: a signed-in visitor's request from a listed origin reads their records with the session cookie and carries the listed origin",
    { tag: ['@spec', '@domain:security'] },
    async ({ page, request, startServerWithSchema, createAuthenticatedUser }) => {
      // GIVEN: a local deployment listing the front-end's origin, and a
      // signed-in visitor who has written one note
      await startServerWithSchema(NOTES_APP, { env: { SOVRIUM_CORS_ORIGINS: LISTED_ORIGIN } })
      await createAuthenticatedUser({ email: 'ada@example.com', name: 'Ada Lovelace' })
      const created = await request.post('/api/tables/1/records', {
        data: { fields: { title: 'Quarterly supplier review' } },
      })
      expect(created.status()).toBe(201)

      // WHEN: the front-end on the listed origin reads the notes with that
      // visitor's session cookie (credentials: 'include')
      const cookie = (await page.context().cookies())
        .map(({ name, value }) => `${name}=${value}`)
        .join('; ')
      const response = await request.get('/api/tables/1/records', {
        headers: { origin: LISTED_ORIGIN, cookie },
      })

      // THEN: the session is honoured and the browser may read the answer
      expect(response.status()).toBe(200)
      const body = (await response.json()) as {
        readonly records: readonly { readonly fields: { readonly title: string } }[]
      }
      expect(body.records.map((record) => record.fields.title)).toEqual([
        'Quarterly supplier review',
      ])
      expect(response.headers()['access-control-allow-origin']).toBe(LISTED_ORIGIN)
      expect(response.headers()['access-control-allow-credentials']).toBe('true')
    }
  )

  test(
    'API-SECURITY-CORS-006: a preflight from a listed origin for a PATCH carrying content-type and x-api-key is granted with every write method, both headers and a 600-second max age',
    { tag: ['@spec', '@domain:security'] },
    async ({ request, startServerWithSchema }) => {
      // GIVEN: a public deployment listing the front-end's origin
      await startServerWithSchema(NOTES_APP, {
        env: { BASE_URL: APP_ORIGIN, SOVRIUM_CORS_ORIGINS: LISTED_ORIGIN },
      })
      const recordsUrl = await absoluteUrl(request, '/api/tables/1/records/1')

      // WHEN: the browser asks before sending a JSON PATCH with an API key
      const preflight = await request.fetch(recordsUrl, {
        method: 'OPTIONS',
        headers: {
          origin: LISTED_ORIGIN,
          'access-control-request-method': 'PATCH',
          'access-control-request-headers': 'content-type,x-api-key',
        },
      })

      // THEN: the preflight is granted for that origin, for every write the
      // records API takes, with both headers, and cached for ten minutes
      expect(preflight.status()).toBe(204)
      const headers = preflight.headers()
      expect(headers['access-control-allow-origin']).toBe(LISTED_ORIGIN)
      expect(headers['access-control-allow-credentials']).toBe('true')
      const methods = (headers['access-control-allow-methods'] ?? '').toUpperCase().split(/\s*,\s*/)
      expect(methods).toEqual(expect.arrayContaining(['GET', 'POST', 'PUT', 'PATCH', 'DELETE']))
      const allowed = (headers['access-control-allow-headers'] ?? '').toLowerCase().split(/\s*,\s*/)
      expect(allowed).toEqual(expect.arrayContaining(['content-type', 'x-api-key']))
      expect(headers['access-control-max-age']).toBe('600')
    }
  )

  test(
    'API-SECURITY-CORS-007: an origin the list does not name gets no Access-Control-Allow-Origin on the records API or its preflight, and the same status as a request without an Origin',
    { tag: ['@spec', '@domain:security'] },
    async ({ request, startServerWithSchema }) => {
      // GIVEN: a public deployment listing ONE front-end origin
      await startServerWithSchema(NOTES_APP, {
        env: { BASE_URL: APP_ORIGIN, SOVRIUM_CORS_ORIGINS: LISTED_ORIGIN },
      })

      // Positive control: the listed origin IS answered on this very server,
      // so the denial below is the list's doing, not a missing middleware.
      const listed = await request.get('/api/tables/1/records', {
        headers: { origin: LISTED_ORIGIN },
      })
      expect(listed.headers()['access-control-allow-origin']).toBe(LISTED_ORIGIN)

      // WHEN: a site the operator did not list calls the records API
      const foreign = await request.get('/api/tables/1/records', {
        headers: { origin: FOREIGN_ORIGIN },
      })
      const withoutOrigin = await request.get('/api/tables/1/records')

      // THEN: nothing lets the browser read it, and the server answers it as
      // it answers a request with no Origin at all: no refusal of its own
      expect(foreign.headers()['access-control-allow-origin']).toBeUndefined()
      expect(foreign.headers()['access-control-allow-credentials']).toBeUndefined()
      expect(foreign.status()).toBe(withoutOrigin.status())

      // WHEN: that site asks for a preflight
      const preflight = await request.fetch(await absoluteUrl(request, '/api/tables/1/records/1'), {
        method: 'OPTIONS',
        headers: { origin: FOREIGN_ORIGIN, 'access-control-request-method': 'DELETE' },
      })

      // THEN: it is not granted
      expect(preflight.headers()['access-control-allow-origin']).toBeUndefined()
    }
  )

  test(
    'API-SECURITY-CORS-008: with SOVRIUM_CORS_ORIGINS unset, the records API sends no Access-Control-Allow-Origin to any origin',
    { tag: ['@spec', '@domain:security'] },
    async ({ request, startServerWithSchema }) => {
      // GIVEN: a public deployment whose operator set no origin list
      await startServerWithSchema(NOTES_APP, { env: { BASE_URL: APP_ORIGIN } })

      // WHEN: another site, and even the app's own origin, call the records API
      const other = await request.get('/api/tables/1/records', {
        headers: { origin: LISTED_ORIGIN },
      })
      const own = await request.get('/api/tables/1/records', { headers: { origin: APP_ORIGIN } })

      // THEN: the default is unchanged: the data API grants no cross-origin read
      expect(other.headers()['access-control-allow-origin']).toBeUndefined()
      expect(own.headers()['access-control-allow-origin']).toBeUndefined()
    }
  )

  test(
    'API-SECURITY-CORS-009: a listed origin is also allowed on /api/auth/get-session, and a cookie-bearing sign-out from it is not refused on a public deployment',
    { tag: ['@spec', '@domain:security'] },
    async ({ request, startServerWithSchema }) => {
      // GIVEN: a public deployment (CSRF enforced) listing the front-end's origin
      await startServerWithSchema(NOTES_APP, {
        env: { BASE_URL: APP_ORIGIN, SOVRIUM_CORS_ORIGINS: LISTED_ORIGIN },
      })

      // WHEN: the front-end reads the session cross-origin
      const session = await request.get('/api/auth/get-session', {
        headers: { origin: LISTED_ORIGIN },
      })

      // THEN: the sign-in routes answer the listed origin as they answer their own
      expect(session.headers()['access-control-allow-origin']).toBe(LISTED_ORIGIN)
      expect(session.headers()['access-control-allow-credentials']).toBe('true')

      // WHEN: it sends a cookie-bearing, state-changing auth request
      const signOut = await request.post('/api/auth/sign-out', {
        headers: { origin: LISTED_ORIGIN, cookie: FORGED_SESSION_COOKIE },
      })

      // THEN: the origin check trusts the listed origin
      expect(signOut.status()).not.toBe(403)

      // AND: a site the operator did not list is still refused (control)
      const foreignSignOut = await request.post('/api/auth/sign-out', {
        headers: { origin: FOREIGN_ORIGIN, cookie: FORGED_SESSION_COOKIE },
      })
      // 403 OK: the sign-in routes' cross-site request refusal, unchanged by the list
      expect(foreignSignOut.status()).toBe(403)
    }
  )

  test(
    'API-SECURITY-CORS-010: a listed origin gets no Access-Control-Allow-Origin on the operator API /api/admin/*, while the files API /api/buckets/* answers it',
    { tag: ['@spec', '@domain:security'] },
    async ({ request, startServerWithSchema }) => {
      // GIVEN: a deployment with a bucket, listing the front-end's origin
      await startServerWithSchema(
        { ...NOTES_APP, buckets: [{ name: 'avatars' }] },
        { env: { BASE_URL: APP_ORIGIN, SOVRIUM_CORS_ORIGINS: LISTED_ORIGIN } }
      )

      // WHEN: the listed origin calls the files API
      const files = await request.get('/api/buckets/avatars/files', {
        headers: { origin: LISTED_ORIGIN },
      })

      // THEN: the files API is part of the data API a front-end may call
      expect(files.headers()['access-control-allow-origin']).toBe(LISTED_ORIGIN)

      // WHEN: the same origin calls the operator API
      const admin = await request.get('/api/admin/users', { headers: { origin: LISTED_ORIGIN } })

      // THEN: the operator surface stays same-origin whatever the list says
      expect(admin.headers()['access-control-allow-origin']).toBeUndefined()
      expect(admin.headers()['access-control-allow-credentials']).toBeUndefined()
    }
  )

  test(
    'API-SECURITY-CORS-011: on a public deployment with a non-empty list, session cookies are issued SameSite=None and Secure; with the list unset they stay SameSite=Lax',
    { tag: ['@spec', '@domain:security'] },
    async ({ request, startServerWithSchema }) => {
      // GIVEN: a public deployment listing a front-end on another site
      await startServerWithSchema(NOTES_APP, {
        env: { BASE_URL: APP_ORIGIN, SOVRIUM_CORS_ORIGINS: LISTED_ORIGIN },
      })

      // WHEN: a visitor signs up
      const listedCookie = sessionCookieOf(
        await request.post('/api/auth/sign-up/email', {
          data: { email: 'grace@example.com', password: 'HopperPass123!', name: 'Grace Hopper' },
        })
      )

      // THEN: the session cookie travels with a cross-site credentialed fetch
      expect(listedCookie).toMatch(/;\s*SameSite=None/i)
      expect(listedCookie).toMatch(/;\s*Secure/i)

      // GIVEN: the same deployment with no list (control: the default is unchanged)
      await startServerWithSchema(NOTES_APP, { env: { BASE_URL: APP_ORIGIN }, freshDatabase: true })

      // WHEN: a visitor signs up
      const defaultCookie = sessionCookieOf(
        await request.post('/api/auth/sign-up/email', {
          data: { email: 'grace@example.com', password: 'HopperPass123!', name: 'Grace Hopper' },
        })
      )

      // THEN: the cookie keeps its same-site default
      expect(defaultCookie).toMatch(/;\s*SameSite=Lax/i)
    }
  )

  test(
    'API-SECURITY-CORS-012: on a public deployment with a non-empty list, a cookie-bearing write to the records API from an unlisted Origin is refused 403 before any session lookup, while the same write from a listed origin or with no Origin is not',
    { tag: ['@spec', '@domain:security'] },
    async ({ request, startServerWithSchema }) => {
      // GIVEN: a public deployment whose session cookie is SameSite=None
      // because the operator listed a front-end origin
      await startServerWithSchema(NOTES_APP, {
        env: { BASE_URL: APP_ORIGIN, SOVRIUM_CORS_ORIGINS: LISTED_ORIGIN },
      })
      const write = (headers: Readonly<Record<string, string>>) =>
        request.post('/api/tables/1/records', {
          headers: { cookie: FORGED_SESSION_COOKIE, ...headers },
          data: { fields: { title: 'Wire the payment run' } },
        })

      // WHEN: a site the operator did not list forges a write carrying the
      // visitor's cookie (the cross-site request the SameSite=None cookie
      // would otherwise let through)
      const forged = await write({ origin: FOREIGN_ORIGIN })

      // THEN: it is refused as a cross-site request, before the session is read
      // 403 OK: a cross-site request refusal, the status the sign-in routes answer it with
      expect(forged.status()).toBe(403)

      // AND: the listed origin and a request with no Origin (a server, a script)
      // are not refused by that check — they reach the session lookup instead
      expect((await write({ origin: LISTED_ORIGIN })).status()).not.toBe(403)
      expect((await write({})).status()).not.toBe(403)
    }
  )

  test(
    'API-SECURITY-CORS-013: a wildcard, a path or a plain-http origin on another host in SOVRIUM_CORS_ORIGINS refuses the start with one line naming the variable and the entry',
    { tag: ['@spec', '@domain:security'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: an app that boots fine without the variable
      // WHEN: the operator lists every subdomain with a wildcard
      // THEN: the start is refused, naming the variable and the entry
      await expect(
        startServerWithSchema(NOTES_APP, { env: { SOVRIUM_CORS_ORIGINS: 'https://*.example.com' } })
      ).rejects.toThrow(
        /SOVRIUM_CORS_ORIGINS: "https:\/\/\*\.example\.com" is not allowed \(no wildcard host\)/
      )

      // WHEN: the operator pastes a page address instead of an origin
      await expect(
        startServerWithSchema(NOTES_APP, {
          env: { SOVRIUM_CORS_ORIGINS: 'https://app.example.com/dashboard' },
        })
      ).rejects.toThrow(
        /SOVRIUM_CORS_ORIGINS: "https:\/\/app\.example\.com\/dashboard" is not an origin/
      )

      // WHEN: the operator lists a plain-http origin on a network host
      await expect(
        startServerWithSchema(NOTES_APP, {
          env: { SOVRIUM_CORS_ORIGINS: 'http://app.example.com' },
        })
      ).rejects.toThrow(/SOVRIUM_CORS_ORIGINS: "http:\/\/app\.example\.com" is not allowed/)
    }
  )

  // ── @regression test ─────────────────────────────────────────────────────

  test(
    'API-SECURITY-CORS-REGRESSION: CORS allowlists the app origin, denies foreign origins, reflects loopback only on relaxed posture',
    { tag: ['@regression', '@domain:auth'] },
    async ({ page, request, startServerWithSchema, createAuthenticatedUser }) => {
      test.setTimeout(180_000)

      // ─── Public deployment listing a front-end origin ───
      await startServerWithSchema(
        { ...NOTES_APP, buckets: [{ name: 'avatars' }] },
        { env: { BASE_URL: APP_ORIGIN, SOVRIUM_CORS_ORIGINS: LISTED_ORIGIN } }
      )

      await test.step('API-SECURITY-CORS-004: a listed origin is answered on the records API', async () => {
        const response = await request.get('/api/tables/1/records', {
          headers: { origin: LISTED_ORIGIN },
        })
        const headers = response.headers()
        expect(headers['access-control-allow-origin']).toBe(LISTED_ORIGIN)
        expect(headers['access-control-allow-credentials']).toBe('true')
        expect(headers['vary'] ?? '').toMatch(/\borigin\b/i)
      })

      await test.step("API-SECURITY-CORS-006: a listed origin's preflight is granted", async () => {
        const preflight = await request.fetch(
          await absoluteUrl(request, '/api/tables/1/records/1'),
          {
            method: 'OPTIONS',
            headers: {
              origin: LISTED_ORIGIN,
              'access-control-request-method': 'PATCH',
              'access-control-request-headers': 'content-type,x-api-key',
            },
          }
        )
        expect(preflight.status()).toBe(204)
        const headers = preflight.headers()
        expect(headers['access-control-allow-origin']).toBe(LISTED_ORIGIN)
        expect(headers['access-control-allow-credentials']).toBe('true')
        const methods = (headers['access-control-allow-methods'] ?? '')
          .toUpperCase()
          .split(/\s*,\s*/)
        expect(methods).toEqual(expect.arrayContaining(['GET', 'POST', 'PUT', 'PATCH', 'DELETE']))
        const allowed = (headers['access-control-allow-headers'] ?? '')
          .toLowerCase()
          .split(/\s*,\s*/)
        expect(allowed).toEqual(expect.arrayContaining(['content-type', 'x-api-key']))
        expect(headers['access-control-max-age']).toBe('600')
      })

      await test.step('API-SECURITY-CORS-007: an unlisted origin is answered as if it sent none', async () => {
        const foreign = await request.get('/api/tables/1/records', {
          headers: { origin: FOREIGN_ORIGIN },
        })
        const withoutOrigin = await request.get('/api/tables/1/records')
        expect(foreign.headers()['access-control-allow-origin']).toBeUndefined()
        expect(foreign.headers()['access-control-allow-credentials']).toBeUndefined()
        expect(foreign.status()).toBe(withoutOrigin.status())
        const preflight = await request.fetch(
          await absoluteUrl(request, '/api/tables/1/records/1'),
          {
            method: 'OPTIONS',
            headers: { origin: FOREIGN_ORIGIN, 'access-control-request-method': 'DELETE' },
          }
        )
        expect(preflight.headers()['access-control-allow-origin']).toBeUndefined()
      })

      await test.step('API-SECURITY-CORS-009: the sign-in routes answer and trust a listed origin', async () => {
        const session = await request.get('/api/auth/get-session', {
          headers: { origin: LISTED_ORIGIN },
        })
        expect(session.headers()['access-control-allow-origin']).toBe(LISTED_ORIGIN)
        expect(session.headers()['access-control-allow-credentials']).toBe('true')
        const signOut = await request.post('/api/auth/sign-out', {
          headers: { origin: LISTED_ORIGIN, cookie: FORGED_SESSION_COOKIE },
        })
        expect(signOut.status()).not.toBe(403)
        const foreignSignOut = await request.post('/api/auth/sign-out', {
          headers: { origin: FOREIGN_ORIGIN, cookie: FORGED_SESSION_COOKIE },
        })
        // 403 OK: the sign-in routes' cross-site request refusal, unchanged by the list
        expect(foreignSignOut.status()).toBe(403)
      })

      await test.step('API-SECURITY-CORS-010: the files API answers a listed origin, the operator API does not', async () => {
        const files = await request.get('/api/buckets/avatars/files', {
          headers: { origin: LISTED_ORIGIN },
        })
        expect(files.headers()['access-control-allow-origin']).toBe(LISTED_ORIGIN)
        const admin = await request.get('/api/admin/users', { headers: { origin: LISTED_ORIGIN } })
        expect(admin.headers()['access-control-allow-origin']).toBeUndefined()
        expect(admin.headers()['access-control-allow-credentials']).toBeUndefined()
      })

      await test.step('API-SECURITY-CORS-012: a cookie-bearing write from an unlisted origin is refused', async () => {
        // 403 OK: a cross-site request refusal, the status the sign-in routes answer it with
        expect((await forgedWrite(request, { origin: FOREIGN_ORIGIN })).status()).toBe(403)
        expect((await forgedWrite(request, { origin: LISTED_ORIGIN })).status()).not.toBe(403)
        expect((await forgedWrite(request, {})).status()).not.toBe(403)
      })

      // Reboot step: the cookie default is compared with the same deployment unlisted.
      await test.step('API-SECURITY-CORS-011: SameSite=None with a list, Lax without', async () => {
        const listedCookie = sessionCookieOf(await signUpGrace(request))
        expect(listedCookie).toMatch(/;\s*SameSite=None/i)
        expect(listedCookie).toMatch(/;\s*Secure/i)

        // ─── Public deployment without an origin list ───
        await startServerWithSchema(NOTES_APP, {
          env: { BASE_URL: APP_ORIGIN },
          freshDatabase: true,
        })
        expect(sessionCookieOf(await signUpGrace(request))).toMatch(/;\s*SameSite=Lax/i)
      })

      await test.step('API-SECURITY-CORS-001: foreign origin is not echoed', async () => {
        const response = await request.get('/api/auth/get-session', {
          headers: { origin: FOREIGN_ORIGIN },
        })
        expect(response.headers()['access-control-allow-origin']).not.toBe(FOREIGN_ORIGIN)
      })

      await test.step("API-SECURITY-CORS-002: the app's own origin is allowed", async () => {
        const response = await request.get('/api/auth/get-session', {
          headers: { origin: APP_ORIGIN },
        })
        expect(response.headers()['access-control-allow-origin']).toBe(APP_ORIGIN)
      })

      await test.step('API-SECURITY-CORS-008: no origin list, no CORS on the records API', async () => {
        const other = await request.get('/api/tables/1/records', {
          headers: { origin: LISTED_ORIGIN },
        })
        const own = await request.get('/api/tables/1/records', { headers: { origin: APP_ORIGIN } })
        expect(other.headers()['access-control-allow-origin']).toBeUndefined()
        expect(own.headers()['access-control-allow-origin']).toBeUndefined()
      })

      // ─── Loopback posture: localhost still reflected ───
      await startServerWithSchema({
        name: 'cors-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
      })

      await test.step('API-SECURITY-CORS-003: loopback origin reflected on relaxed posture', async () => {
        const localhostOrigin = 'http://localhost:5173'
        const response = await request.get('/api/auth/get-session', {
          headers: { origin: localhostOrigin },
        })
        expect(response.headers()['access-control-allow-origin']).toBe(localhostOrigin)
      })

      // Reboot step: a local deployment listing the front-end, with a signed-in visitor.
      await test.step('API-SECURITY-CORS-005: a signed-in visitor reads records from a listed origin', async () => {
        await startServerWithSchema(NOTES_APP, {
          env: { SOVRIUM_CORS_ORIGINS: LISTED_ORIGIN },
          freshDatabase: true,
        })
        await createAuthenticatedUser({ email: 'ada@example.com', name: 'Ada Lovelace' })
        const created = await request.post('/api/tables/1/records', {
          data: { fields: { title: 'Quarterly supplier review' } },
        })
        expect(created.status()).toBe(201)
        const cookie = (await page.context().cookies())
          .map(({ name, value }) => `${name}=${value}`)
          .join('; ')
        const response = await request.get('/api/tables/1/records', {
          headers: { origin: LISTED_ORIGIN, cookie },
        })
        expect(response.status()).toBe(200)
        const body = (await response.json()) as {
          readonly records: readonly { readonly fields: { readonly title: string } }[]
        }
        expect(body.records.map((record) => record.fields.title)).toEqual([
          'Quarterly supplier review',
        ])
        expect(response.headers()['access-control-allow-origin']).toBe(LISTED_ORIGIN)
        expect(response.headers()['access-control-allow-credentials']).toBe('true')
      })

      // Reboot steps: each malformed list refuses the start.
      await test.step('API-SECURITY-CORS-013: a malformed origin list refuses the start', async () => {
        await expect(
          startServerWithSchema(NOTES_APP, {
            env: { SOVRIUM_CORS_ORIGINS: 'https://*.example.com' },
          })
        ).rejects.toThrow(
          /SOVRIUM_CORS_ORIGINS: "https:\/\/\*\.example\.com" is not allowed \(no wildcard host\)/
        )
        await expect(
          startServerWithSchema(NOTES_APP, {
            env: { SOVRIUM_CORS_ORIGINS: 'https://app.example.com/dashboard' },
          })
        ).rejects.toThrow(
          /SOVRIUM_CORS_ORIGINS: "https:\/\/app\.example\.com\/dashboard" is not an origin/
        )
        await expect(
          startServerWithSchema(NOTES_APP, {
            env: { SOVRIUM_CORS_ORIGINS: 'http://app.example.com' },
          })
        ).rejects.toThrow(/SOVRIUM_CORS_ORIGINS: "http:\/\/app\.example\.com" is not allowed/)
      })
    }
  )
})
