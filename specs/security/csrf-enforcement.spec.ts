/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { randomBytes } from 'node:crypto'
import { request as httpRequest } from 'node:http'
import { test, expect } from '@/specs/fixtures'
import { warningLinesNaming } from '@/specs/fixtures/posture-flags'
import type { APIRequestContext, Page } from '@playwright/test'

/**
 * E2E specs for Better Auth CSRF / cross-origin enforcement.
 *
 * Source: src/infrastructure/auth/better-auth/auth.ts
 *   advanced: {
 *     useSecureCookies: !isTransportRelaxed(),
 *     disableCSRFCheck:  isTransportRelaxed(),  // <-- the gate this spec locks in
 *   }
 * where `isTransportRelaxed()` (src/infrastructure/process/security-posture.ts) is
 * true when the bind host is loopback OR the master opt-out
 * `SOVRIUM_ALLOW_INSECURE=1` is set — and false otherwise (the secure default).
 *
 * The CSRF gate is keyed on the TRANSPORT POSTURE: enforced unless the deployment is loopback-bound
 * or has explicitly opted out. These specs hold both sides of that gate.
 *
 * ──────────────────────────────────────────────────────────────────────────
 * POSTURE-vs-TEST DIVERGENCE — the central design constraint of this file.
 * ──────────────────────────────────────────────────────────────────────────
 * CSRF enforcement is gated on transport posture, NOT on `NODE_ENV`:
 *
 *   • DEFAULT E2E ENV — the harness (specs/fixtures/server.ts) binds the test
 *     server to loopback and never sets `BASE_URL`. There the posture is
 *     RELAXED, so `disableCSRFCheck` is `true` and Better Auth's origin-check
 *     middleware is bypassed. A spec asserting "cross-origin POST is rejected"
 *     against the default harness would be GREEN for the WRONG reason, so spec
 *     CSRF-001 honestly asserts what IS true on a loopback bind: CSRF is OFF
 *     and the auth flow works without origin headers.
 *
 *   • NON-LOOPBACK POSTURE — specs CSRF-002 / CSRF-003 signal a non-loopback
 *     transport posture via the `startServerWithSchema` `env` option
 *     (`BASE_URL: 'https://app.example.com'`). A canonical https origin is the
 *     "this deployment is public" signal the resolver keys on, so the server
 *     boots with `disableCSRFCheck: false`. (The socket itself still binds
 *     loopback — see the harness note below — so requests still reach it.)
 *     There, Better Auth's `originCheckMiddleware` runs for any state-changing
 *     POST that carries a cookie and rejects a mismatched `Origin` with HTTP
 *     403 FORBIDDEN (better-auth `api/middlewares/origin-check.ts` →
 *     `validateOrigin`).
 *
 * HARNESS NOTE (why BASE_URL, not SOVRIUM_BIND_HOST):
 * The harness detects server startup by matching `http://localhost:` in stdout
 * and the Bun socket binds to `SOVRIUM_BIND_HOST`, else `localhost`. Setting
 * `SOVRIUM_BIND_HOST=0.0.0.0` would change the printed URL to `http://0.0.0.0:…` and
 * break startup detection. `BASE_URL=https://app.example.com` signals the
 * non-loopback CANONICAL ORIGIN to the posture resolver WITHOUT changing the
 * loopback socket bind — so transport-relax evaluates false while the harness
 * still reaches the server.
 *
 * KNOWN LIMITATION (documented, not worked around):
 * A *same-origin* authenticated POST cannot be proven to PASS in the
 * non-loopback-posture harness, because the real socket origin
 * (`http://localhost:PORT`) never equals the declared `BASE_URL`. That does
 * NOT weaken these specs: a *forged* cross-origin probe
 * (`Origin: https://evil.example.com`) is rejected REGARDLESS of which
 * legitimate origin is trusted — so CSRF-002/003 still positively prove the
 * enforcement middleware is active in the non-loopback posture. The same
 * forged probe is also run against the loopback server (CSRF-001) and is
 * ACCEPTED, which is the contrasting evidence that the gate is posture-driven.
 */

const FORGED_ORIGIN = 'https://evil.example.com'

test.describe('US-SECURITY-CSRF-ENFORCEMENT: cross-origin / CSRF protection', () => {
  // ============================================================================
  // @spec tests
  // ============================================================================

  test(
    'API-SECURITY-CSRF-001: on a loopback bind, CSRF is relaxed and the auth flow accepts a forged Origin',
    { tag: ['@spec', '@domain:auth'] },
    async ({ request, startServerWithSchema, signUp }) => {
      // GIVEN: A server started with the DEFAULT harness env (loopback bind, no
      // BASE_URL). The CSRF gate `disableCSRFCheck: isTransportRelaxed()`
      // therefore evaluates to `true` — origin checks are bypassed so local DX
      // is preserved.
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
      })

      // AND: A registered user whose session cookie is now held by the
      // browser context (signUp goes through page.request which persists
      // the Set-Cookie). A cookie-bearing POST is exactly the request shape
      // Better Auth would origin-check IF CSRF were enabled.
      await signUp({
        email: 'csrf-dev@example.com',
        password: 'CsrfDevPass123!',
        name: 'CSRF Dev User',
      })

      // WHEN: An authenticated, state-changing POST is sent with a deliberately
      // FORGED cross-origin header — the textbook CSRF request shape.
      const response = await request.post('/api/auth/sign-out', {
        headers: { origin: FORGED_ORIGIN },
      })

      // THEN: It is NOT rejected with 403. With CSRF relaxed (loopback bind)
      // Better Auth never inspects the Origin header, so the forged value is
      // ignored and the request is processed normally. This is the honest
      // loopback contract — and the contrasting evidence to CSRF-002 that
      // proves the protection is genuinely transport-posture-gated.
      expect(response.status()).not.toBe(403)
      expect(response.status()).toBeLessThan(500)
    }
  )

  test(
    'API-SECURITY-CSRF-002: on a non-loopback bind, a cookie-bearing POST with a forged Origin is rejected with 403',
    { tag: ['@spec', '@domain:auth'] },
    async ({ request, startServerWithSchema, signUp }) => {
      // GIVEN: A server whose transport posture is non-loopback. Declaring a
      // canonical https `BASE_URL` via the harness `env` option is the "public
      // deployment" signal the posture resolver keys on, so the auth config
      // boots with `disableCSRFCheck: false` and Better Auth's origin-check
      // middleware is active. (The socket still binds loopback so the harness
      // reaches it — see the file header HARNESS NOTE.)
      await startServerWithSchema(
        {
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
        },
        { env: { BASE_URL: 'https://app.example.com' } }
      )

      // AND: A registered user. The first sign-up request carries no cookie,
      // so Better Auth's CSRF middleware does not origin-check it — sign-up
      // succeeds even in production mode. The Set-Cookie it returns is then
      // held by the browser context for the probe below.
      await signUp({
        email: 'csrf-prod@example.com',
        password: 'CsrfProdPass123!',
        name: 'CSRF Prod User',
      })

      // WHEN: An authenticated, state-changing POST is sent with a FORGED
      // cross-origin header. The session cookie is auto-attached by the
      // browser context, so `useCookies` is true and `validateOrigin` runs.
      const response = await request.post('/api/auth/sign-out', {
        headers: { origin: FORGED_ORIGIN },
      })

      // THEN: Better Auth rejects the mismatched origin with 403 FORBIDDEN
      // (api/middlewares/origin-check.ts → `validateOrigin` →
      // `APIError.from('FORBIDDEN', INVALID_ORIGIN)`). The forged origin is
      // not in `trustedOrigins`, so it is blocked regardless of which
      // legitimate origin is trusted — this is the positive proof that
      // CSRF protection is enforced in production.
      // 403 OK: Better Auth CSRF origin-check rejection — by-design HTTP 403 per RFC 7231 (INVALID_ORIGIN), not a resource-enumeration boundary
      expect(response.status()).toBe(403)
    }
  )

  test(
    'API-SECURITY-CSRF-003: on a non-loopback bind, a cookie-bearing POST with a missing Origin is rejected with 403',
    { tag: ['@spec', '@domain:auth'] },
    async ({ request, startServerWithSchema, signUp }) => {
      // GIVEN: A non-loopback-posture server (CSRF enforcement active) — signalled
      // by a canonical https BASE_URL.
      await startServerWithSchema(
        {
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
        },
        { env: { BASE_URL: 'https://app.example.com' } }
      )

      // AND: A registered user holding a session cookie.
      await signUp({
        email: 'csrf-noorigin@example.com',
        password: 'CsrfNoOriginPass123!',
        name: 'CSRF NoOrigin User',
      })

      // WHEN: An authenticated POST is sent with the Origin header explicitly
      // blanked AND no Referer — the shape of a request that strips its
      // provenance to dodge origin checks.
      const response = await request.post('/api/auth/sign-out', {
        headers: { origin: '', referer: '' },
      })

      // THEN: Better Auth rejects the cookie-bearing request that carries no
      // verifiable origin with 403 FORBIDDEN (`validateOrigin` →
      // `MISSING_OR_NULL_ORIGIN`). A state-changing authenticated request
      // must prove where it came from.
      // 403 OK: Better Auth CSRF origin-check rejection — by-design HTTP 403 per RFC 7231 (MISSING_OR_NULL_ORIGIN), not a resource-enumeration boundary
      expect(response.status()).toBe(403)
    }
  )

  test(
    'API-SECURITY-CSRF-004: a 0.0.0.0 bind is a PUBLIC posture — a cookie-bearing POST with a forged Origin is rejected with 403',
    { tag: ['@spec', '@domain:auth'] },
    async ({ request, startServerWithSchema, signUp }) => {
      // GIVEN: A deployment BOUND to the unspecified address `0.0.0.0` — the
      // wildcard bind, reachable on EVERY interface the machine has. It is the
      // single most public bind a server can choose, and it is the ordinary
      // container shape (`SOVRIUM_BIND_HOST=0.0.0.0`).
      //
      // `isLoopbackHost` (src/infrastructure/process/security-posture.ts) must
      // therefore classify it as NON-loopback. That one classification drives
      // `isTransportRelaxed()`, and through it `useSecureCookies: !relaxed` and
      // `disableCSRFCheck: relaxed` in better-auth/auth.ts — so misreading the
      // wildcard as loopback would silently disable CSRF and serve session
      // cookies without `Secure` on the most exposed bind there is. This spec is
      // the guard on that classification, not on the CSRF middleware itself.
      //
      // HARNESS NOTE — why `SOVRIUM_BIND_HOST`, and why not `BASE_URL`:
      // `SOVRIUM_BIND_HOST` is the real lever: it is what `server.ts` binds and what
      // `resolveBindHostname` falls through to when no `BASE_URL` is set, so it
      // puts a genuine wildcard BIND under test rather than a stand-in.
      //
      // `BASE_URL: 'http://0.0.0.0:3000'` cannot stand in for it. `BASE_URL` is the CANONICAL
      // PUBLIC ORIGIN, and the wildcard address is not one — no client can dereference it. Better
      // Auth 1.7's `mcp()` (mounted for every auth-enabled app) validates the derived RFC 8707
      // resource identifier at plugin-construction time and rejects any non-loopback `http://`
      // origin, so that value aborts the boot outright. The socket still binds loopback here, so
      // the server stays reachable at `http://localhost:PORT` exactly as in every other spec.
      await startServerWithSchema(
        {
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
        },
        { env: { SOVRIUM_BIND_HOST: '0.0.0.0' } }
      )

      // AND: A registered user. Sign-up carries no cookie, so the origin check
      // never runs on it; the Set-Cookie it returns arms the probe below.
      await signUp({
        email: 'csrf-wildcard@example.com',
        password: 'CsrfWildcardPass123!',
        name: 'CSRF Wildcard User',
      })

      // WHEN: An authenticated, state-changing POST arrives with a forged
      // cross-origin header — the textbook CSRF request shape, identical to
      // the one CSRF-002 sends against a `https://app.example.com` posture.
      const response = await request.post('/api/auth/sign-out', {
        headers: { origin: FORGED_ORIGIN },
      })

      // THEN: It is rejected. `0.0.0.0` must reach the same verdict as any
      // other non-loopback host, because it is strictly MORE exposed than a
      // named public host — it is every interface at once. This assertion is
      // the contrast to CSRF-001: the identical probe against a genuine
      // loopback bind is accepted, so a 403 here can only come from the
      // posture resolver treating the wildcard as public.
      // 403 OK: Better Auth CSRF origin-check rejection — by-design HTTP 403 per RFC 7231 (INVALID_ORIGIN), not a resource-enumeration boundary
      expect(response.status()).toBe(403)
    }
  )

  test(
    'API-SECURITY-CSRF-011: behind a declared reverse proxy with no BASE_URL, on a loopback bind, session cookies are Secure and a cookie-bearing POST from a foreign origin is rejected with 403',
    { tag: ['@spec', '@domain:auth'] },
    async ({ request, startServerWithSchema }) => {
      // GIVEN: the usual proxy shape: the server listens on loopback, one
      // trusted proxy in front of it faces the public, and the operator has
      // not declared BASE_URL
      await startServerWithSchema(
        {
          name: 'proxied-bookshop',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
        },
        { env: { TRUSTED_PROXY_HOPS: '1' } }
      )

      // WHEN: a customer signs up
      const signedUp = await request.post('/api/auth/sign-up/email', {
        data: {
          name: 'Nora Vidal',
          email: 'nora.vidal@example.com',
          password: 'Librairie-Quai-2026!',
        },
      })
      expect(signedUp.status()).toBe(200)

      // THEN: the session cookie carries Secure: a proxy facing the public is
      // never the developer's own machine
      const cookies = signedUp
        .headersArray()
        .filter((header) => header.name.toLowerCase() === 'set-cookie')
        .map((header) => header.value)
      expect(cookies.length).toBeGreaterThan(0)
      expect(cookies.some((cookie) => /;\s*secure/i.test(cookie))).toBe(true)

      // WHEN: Nora's own session cookie, set by the sign-up above, rides a POST
      // that arrives from a foreign origin
      const response = await request.post('/api/auth/sign-out', {
        headers: { origin: FORGED_ORIGIN },
      })

      // THEN: it is rejected, as on any public posture
      // 403 OK: a cross-site request refusal, the status the sign-in routes answer it with
      expect(response.status()).toBe(403)
    }
  )

  test(
    'API-SECURITY-CSRF-012: behind a declared reverse proxy with no BASE_URL, a sign-in from the public address the proxy forwards succeeds, a sign-in from another site is refused 403, and a cookie-bearing sign-out with no Origin is refused 403',
    { tag: ['@spec', '@domain:auth'] },
    async ({ request, startServerWithSchema, signUp }) => {
      // GIVEN: a bookshop served at https://librairie-quai.example through one
      // trusted proxy, with no BASE_URL declared, and a customer account
      await startServerWithSchema(
        {
          name: 'proxied-bookshop',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
        },
        { env: { TRUSTED_PROXY_HOPS: '1' } }
      )
      await signUp({
        email: 'nora.vidal@example.com',
        password: 'Librairie-Quai-2026!',
        name: 'Nora Vidal',
      })
      const signIn = await serverUrl(request, '/api/auth/sign-in/email')
      const signOut = await serverUrl(request, '/api/auth/sign-out')
      const credentials = { email: 'nora.vidal@example.com', password: 'Librairie-Quai-2026!' }

      // WHEN: Nora signs in from the shop's page, the proxy forwarding the
      // public host and scheme her browser addressed
      const fromShop = await postAs(
        signIn,
        { origin: BOOKSHOP_ORIGIN, ...BOOKSHOP_PROXY },
        credentials
      )

      // THEN: she is signed in
      expect(fromShop.status).toBe(200)
      expect(fromShop.cookie).not.toBe('')

      // WHEN: a page on another site posts the same sign-in through the proxy
      const fromElsewhere = await postAs(
        signIn,
        { origin: FORGED_ORIGIN, ...BOOKSHOP_PROXY },
        credentials
      )

      // THEN: it is refused
      // 403 OK: a cross-site request refusal, the status the sign-in routes answer it with
      expect(fromElsewhere.status).toBe(403)

      // WHEN: Nora's session cookie rides a sign-out that names no Origin and no Referer
      const anonymous = await postAs(signOut, { cookie: fromShop.cookie, ...BOOKSHOP_PROXY }, {})

      // THEN: it is refused, while the same sign-out from the shop's page is served
      // 403 OK: a cross-site request refusal, the status the sign-in routes answer it with
      expect(anonymous.status).toBe(403)
      const fromShopSignOut = await postAs(
        signOut,
        { cookie: fromShop.cookie, origin: BOOKSHOP_ORIGIN, ...BOOKSHOP_PROXY },
        {}
      )
      expect(fromShopSignOut.status).toBe(200)
    }
  )

  test(
    'API-SECURITY-CSRF-013: on a public bind with no proxy and no BASE_URL, a request that names a forged Host makes no other origin trusted: a sign-in from that origin to the real host is refused 403',
    { tag: ['@spec', '@domain:auth'] },
    async ({ request, startServerWithSchema, signUp }) => {
      // GIVEN: a server bound to every interface, no proxy declared, no
      // BASE_URL, and a customer account
      await startServerWithSchema(
        {
          name: 'open-bookshop',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
        },
        { env: { SOVRIUM_BIND_HOST: '0.0.0.0' } }
      )
      await signUp({
        email: 'paul.renaud@example.com',
        password: 'Rue-Des-Ecoles-2026!',
        name: 'Paul Renaud',
      })
      const signIn = await serverUrl(request, '/api/auth/sign-in/email')
      const credentials = { email: 'paul.renaud@example.com', password: 'Rue-Des-Ecoles-2026!' }

      // WHEN: a script sends a sign-in whose Host and Origin both name the
      // attacker's own site
      const forgedHost = await postAs(
        signIn,
        { host: 'evil.example.com', origin: 'http://evil.example.com' },
        credentials
      )

      // THEN: whatever it is answered, it is answered (no failure of the server)
      expect(forgedHost.status).toBeLessThan(500)

      // WHEN: a page on that site then posts a sign-in to the server's real address
      const fromElsewhere = await postAs(
        signIn,
        { host: signIn.host, origin: 'http://evil.example.com' },
        credentials
      )

      // THEN: it is refused, while the same sign-in from the server's own page is served.
      // On this secure posture the session cookie travels over https only, so the
      // server's own page is the https form of the host the request is addressed to
      // 403 OK: a cross-site request refusal, the status the sign-in routes answer it with
      expect(fromElsewhere.status).toBe(403)
      const fromOwnPage = await postAs(
        signIn,
        { host: signIn.host, origin: `https://${signIn.host}` },
        credentials
      )
      expect(fromOwnPage.status).toBe(200)
    }
  )

  test(
    'API-SECURITY-CSRF-014: behind a declared reverse proxy with BASE_URL declared, a sign-in is served only from that origin: one from another host the proxy forwards, or from the http form of the same host, is refused 403',
    { tag: ['@spec', '@domain:auth'] },
    async ({ request, startServerWithSchema, signUp }) => {
      // GIVEN: an app whose operator declared https://app.example.com, served
      // through one trusted proxy, and a customer account
      await startServerWithSchema(
        {
          name: 'declared-bookshop',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
        },
        { env: { BASE_URL: APP_ORIGIN, TRUSTED_PROXY_HOPS: '1' } }
      )
      await signUp({
        email: 'ines.moreau@example.com',
        password: 'Quai-Voltaire-2026!',
        name: 'Ines Moreau',
      })
      const signIn = await serverUrl(request, '/api/auth/sign-in/email')
      const credentials = { email: 'ines.moreau@example.com', password: 'Quai-Voltaire-2026!' }

      // WHEN: Ines signs in from the declared address
      const fromApp = await postAs(
        signIn,
        { origin: APP_ORIGIN, ...forwardedAs('app.example.com', 'https') },
        credentials
      )

      // THEN: she is signed in
      expect(fromApp.status).toBe(200)

      // WHEN: the same sign-in comes from another host the proxy also forwards
      const fromAlias = await postAs(
        signIn,
        { origin: 'https://shop.example.net', ...forwardedAs('shop.example.net', 'https') },
        credentials
      )

      // THEN: it is refused: the declared address is the app's only origin
      // 403 OK: a cross-site request refusal, the status the sign-in routes answer it with
      expect(fromAlias.status).toBe(403)

      // WHEN: the same sign-in comes from the http form of the declared host
      const overHttp = await postAs(
        signIn,
        { origin: 'http://app.example.com', ...forwardedAs('app.example.com', 'http') },
        credentials
      )

      // THEN: it is refused too
      // 403 OK: a cross-site request refusal, the status the sign-in routes answer it with
      expect(overHttp.status).toBe(403)
    }
  )

  test(
    'API-SECURITY-CSRF-015: on an instance served over https, a signed-in request from the http form of its own host is refused 403 on every route, the sign-in included, and from an origin SOVRIUM_CORS_ORIGINS lists only in the scheme it lists',
    { tag: ['@spec', '@domain:security'] },
    async ({ request, startServerWithSchema, signUp }) => {
      // GIVEN: a bookshop served at https://librairie-quai.example through one
      // trusted proxy, with no BASE_URL declared, and a customer account
      await startServerWithSchema(
        {
          name: 'proxied-bookshop',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
        },
        { env: { TRUSTED_PROXY_HOPS: '1' } }
      )
      await signUp({
        email: 'nora.vidal@example.com',
        password: 'Librairie-Quai-2026!',
        name: 'Nora Vidal',
      })
      const signIn = await serverUrl(request, '/api/auth/sign-in/email')
      const markAllRead = await serverUrl(request, '/api/notifications/read-all')
      const credentials = { email: 'nora.vidal@example.com', password: 'Librairie-Quai-2026!' }
      const signedIn = await postAs(
        signIn,
        { origin: BOOKSHOP_ORIGIN, ...BOOKSHOP_PROXY },
        credentials
      )
      expect(signedIn.status).toBe(200)

      // WHEN: Nora's session marks her notifications read from a page on the
      // http form of the shop's own host, while the proxy says the request
      // reached the shop over https
      const overHttp = await postAs(
        markAllRead,
        {
          cookie: signedIn.cookie,
          origin: 'http://librairie-quai.example',
          ...BOOKSHOP_PROXY,
        },
        {}
      )

      // THEN: it is refused: an origin is its scheme and its host together
      // 403 OK: a cross-site request refusal, the status every route answers it with
      expect(overHttp.status).toBe(403)

      // AND: the same request from the shop's https page is served
      const fromShop = await postAs(
        markAllRead,
        { cookie: signedIn.cookie, origin: BOOKSHOP_ORIGIN, ...BOOKSHOP_PROXY },
        {}
      )
      expect(fromShop.status).toBe(200)

      // WHEN: a sign-in is sent from the http form of the shop's host
      const signInOverHttp = await postAs(
        signIn,
        { origin: 'http://librairie-quai.example', ...BOOKSHOP_PROXY },
        credentials
      )

      // THEN: it is refused too
      // 403 OK: a cross-site request refusal, the status the sign-in routes answer it with
      expect(signInOverHttp.status).toBe(403)

      // GIVEN: an app whose operator declared https://app.example.com and lists
      // https://www.example.com as a second public address, with no proxy
      await startServerWithSchema(
        {
          name: 'declared-bookshop',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
        },
        {
          env: { BASE_URL: APP_ORIGIN, SOVRIUM_CORS_ORIGINS: 'https://www.example.com' },
          freshDatabase: true,
        }
      )
      await signUp({
        email: 'ines.moreau@example.com',
        password: 'Quai-Voltaire-2026!',
        name: 'Ines Moreau',
      })
      const declaredSignIn = await serverUrl(request, '/api/auth/sign-in/email')
      const declaredMarkAllRead = await serverUrl(request, '/api/notifications/read-all')
      const ines = await postAs(
        declaredSignIn,
        { host: 'app.example.com', origin: APP_ORIGIN },
        { email: 'ines.moreau@example.com', password: 'Quai-Voltaire-2026!' }
      )
      expect(ines.status).toBe(200)
      const markAs = (host: string, origin: string) =>
        postAs(declaredMarkAllRead, { cookie: ines.cookie, host, origin }, {})

      // WHEN: Ines's session marks her notifications read from the http form of
      // the declared host, and from the http form of the listed one
      const declaredOverHttp = await markAs('app.example.com', 'http://app.example.com')
      const listedOverHttp = await markAs('www.example.com', 'http://www.example.com')

      // THEN: both are refused
      // 403 OK: a cross-site request refusal, the status every route answers it with
      expect(declaredOverHttp.status).toBe(403)
      // 403 OK: a cross-site request refusal, the status every route answers it with
      expect(listedOverHttp.status).toBe(403)

      // AND: the same requests from the declared and the listed https origins are served
      expect((await markAs('app.example.com', APP_ORIGIN)).status).toBe(200)
      expect((await markAs('www.example.com', 'https://www.example.com')).status).toBe(200)
    }
  )

  test(
    'API-SECURITY-CSRF-016: behind a declared proxy with no BASE_URL, the own origin a request is judged against is the forwarded host the declared hops point at: the entry nearest the server is served, an entry further left is refused 403',
    { tag: ['@spec', '@domain:security'] },
    async ({ request, startServerWithSchema, signUp }) => {
      // GIVEN: a bookshop behind one trusted proxy, with no BASE_URL, and a
      // customer signed in through it
      await startServerWithSchema(
        {
          name: 'proxied-bookshop',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
        },
        { env: { TRUSTED_PROXY_HOPS: '1' } }
      )
      await signUp({
        email: 'nora.vidal@example.com',
        password: 'Librairie-Quai-2026!',
        name: 'Nora Vidal',
      })
      const signIn = await serverUrl(request, '/api/auth/sign-in/email')
      const markAllRead = await serverUrl(request, '/api/notifications/read-all')
      const signedIn = await postAs(
        signIn,
        { origin: BOOKSHOP_ORIGIN, ...BOOKSHOP_PROXY },
        { email: 'nora.vidal@example.com', password: 'Librairie-Quai-2026!' }
      )
      expect(signedIn.status).toBe(200)

      // AND: a request whose forwarded host arrives as a list: the browser's
      // own header first, then the host the shop's proxy appended
      const chained = {
        'x-forwarded-host': 'other-shop.example, librairie-quai.example',
        'x-forwarded-proto': 'https',
        'x-forwarded-for': '203.0.113.7',
      }

      // WHEN: Nora's session marks her notifications read from the shop's page
      const fromShop = await postAs(
        markAllRead,
        { cookie: signedIn.cookie, origin: BOOKSHOP_ORIGIN, ...chained },
        {}
      )

      // THEN: it is served: the proxy's entry is the host the request was addressed to
      expect(fromShop.status).toBe(200)

      // WHEN: the same request names the leftmost entry as its origin
      const fromLeftmost = await postAs(
        markAllRead,
        { cookie: signedIn.cookie, origin: 'https://other-shop.example', ...chained },
        {}
      )

      // THEN: it is refused: no declared proxy wrote that entry
      // 403 OK: a cross-site request refusal, the status every route answers it with
      expect(fromLeftmost.status).toBe(403)
    }
  )

  // ============================================================================
  // @regression test — ONE optimized integration test.
  //
  // Multi-server strategy: CSRF behaviour is posture-dependent, so the two
  // halves require conflicting servers. Half A runs the default loopback
  // server (CSRF OFF — forged origin accepted). Half B restarts with a
  // non-loopback transport posture (BASE_URL=https://… → CSRF ON — forged
  // origin and missing origin both rejected). The restart resets the public
  // schema and truncates auth tables so the prior user / session does not
  // bleed across halves.
  // ============================================================================

  test(
    'API-SECURITY-CSRF-REGRESSION: CSRF enforcement is gated on transport posture — off on loopback, on for a non-loopback bind',
    { tag: ['@regression', '@domain:auth'] },
    async ({
      page,
      request,
      startServerWithSchema,
      executeQuery,
      signUp,
      signOut,
      createAuthenticatedUser,
      serverOutput,
    }) => {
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

      // ─── Half A: default loopback server — CSRF is DISABLED ───
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
      })

      await test.step('API-SECURITY-CSRF-001: loopback server accepts a cookie-bearing POST with a forged Origin (CSRF off)', async () => {
        await signUp({
          email: 'csrf-dev@example.com',
          password: 'CsrfDevPass123!',
          name: 'CSRF Dev User',
        })
        const response = await request.post('/api/auth/sign-out', {
          headers: { origin: FORGED_ORIGIN },
        })
        // Not 403 — origin is never inspected when disableCSRFCheck is true.
        expect(response.status()).not.toBe(403)
        expect(response.status()).toBeLessThan(500)
      })

      // ─── Half B: non-loopback-posture server — CSRF is ENFORCED ───
      // Drop any residual session, reset schema, restart signalling a public
      // canonical origin (BASE_URL=https://…) so transport-relax evaluates false.
      await signOut()
      await resetPublicSchema()
      await startServerWithSchema(
        {
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
        },
        { env: { BASE_URL: 'https://app.example.com' } }
      )

      await test.step('API-SECURITY-CSRF-002: non-loopback server rejects a forged cross-origin authenticated POST with 403', async () => {
        // Cookie-less sign-up is not origin-checked, so it succeeds and
        // hands us a session cookie for the probe.
        await signUp({
          email: 'csrf-prod@example.com',
          password: 'CsrfProdPass123!',
          name: 'CSRF Prod User',
        })
        const response = await request.post('/api/auth/sign-out', {
          headers: { origin: FORGED_ORIGIN },
        })
        // 403 OK: Better Auth CSRF origin-check rejection — by-design HTTP 403 per RFC 7231 (INVALID_ORIGIN), not a resource-enumeration boundary
        expect(response.status()).toBe(403)
      })

      await test.step('API-SECURITY-CSRF-003: non-loopback server rejects a cookie-bearing POST with a missing Origin with 403', async () => {
        // The session cookie from CSRF-002's sign-up is still held by the
        // browser context — this probe reuses it with provenance stripped.
        const response = await request.post('/api/auth/sign-out', {
          headers: { origin: '', referer: '' },
        })
        // 403 OK: Better Auth CSRF origin-check rejection — by-design HTTP 403 per RFC 7231 (MISSING_OR_NULL_ORIGIN), not a resource-enumeration boundary
        expect(response.status()).toBe(403)
      })

      // ─── Half C: wildcard-bind server — CSRF is ENFORCED ───
      // `signOut()` cannot be used for the hand-over here the way it was
      // between halves A and B: it throws on a non-2xx, and on a
      // CSRF-enforcing server the sign-out POST is itself origin-checked and
      // rejected. Clearing the context's cookies achieves the same thing
      // without an HTTP round trip, and matters because a stale cookie would
      // make Half C's sign-up cookie-bearing and therefore origin-checked too.
      await page.context().clearCookies()
      await resetPublicSchema()
      await startServerWithSchema(
        {
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
        },
        { env: { SOVRIUM_BIND_HOST: '0.0.0.0' } }
      )

      await test.step('API-SECURITY-CSRF-004: a 0.0.0.0 wildcard bind is classified PUBLIC — the same forged cross-origin POST that Half A accepted is rejected with 403', async () => {
        // `SOVRIUM_BIND_HOST` is the real lever: it is what the server binds and what
        // `resolveBindHostname` falls through to when no `BASE_URL` is set, so
        // this puts a genuine wildcard BIND under test rather than a
        // canonical-origin stand-in. `isLoopbackHost`
        // (src/infrastructure/process/security-posture.ts) must classify it as
        // NON-loopback: that one classification drives
        // `disableCSRFCheck: relaxed` and `useSecureCookies: !relaxed`, so
        // misreading the wildcard as loopback would silently disable CSRF and
        // drop `Secure` from session cookies on the most exposed bind there is.
        await signUp({
          email: 'csrf-wildcard@example.com',
          password: 'CsrfWildcardPass123!',
          name: 'CSRF Wildcard User',
        })
        const response = await request.post('/api/auth/sign-out', {
          headers: { origin: FORGED_ORIGIN },
        })
        // The contrast is with Half A: the byte-identical probe against a
        // genuine loopback bind was accepted there, so a 403 here can only come
        // from the posture resolver treating the wildcard as public.
        // 403 OK: Better Auth CSRF origin-check rejection — by-design HTTP 403 per RFC 7231 (INVALID_ORIGIN), not a resource-enumeration boundary
        expect(response.status()).toBe(403)
      })

      await test.step('API-SECURITY-CSRF-013: a forged Host makes no other origin trusted for a sign-in to the real host', async () => {
        const signIn = await serverUrl(request, '/api/auth/sign-in/email')
        const credentials = { email: 'csrf-wildcard@example.com', password: 'CsrfWildcardPass123!' }
        const forgedHost = await postAs(
          signIn,
          { host: 'evil.example.com', origin: 'http://evil.example.com' },
          credentials
        )
        expect(forgedHost.status).toBeLessThan(500)
        const fromElsewhere = await postAs(
          signIn,
          { host: signIn.host, origin: 'http://evil.example.com' },
          credentials
        )
        // 403 OK: a cross-site request refusal, the status the sign-in routes answer it with
        expect(fromElsewhere.status).toBe(403)
        // The server's own page on this secure posture is the https form of the addressed host
        const fromOwnPage = await postAs(
          signIn,
          { host: signIn.host, origin: `https://${signIn.host}` },
          credentials
        )
        expect(fromOwnPage.status).toBe(200)
      })

      // ─── Half C2: a declared reverse proxy with no BASE_URL is strict ───
      await page.context().clearCookies()
      await resetPublicSchema()
      await startServerWithSchema(
        {
          name: 'proxied-bookshop',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
        },
        { env: { TRUSTED_PROXY_HOPS: '1' } }
      )

      await test.step('API-SECURITY-CSRF-011: behind a declared proxy with no BASE_URL, cookies are Secure and a foreign-origin POST is rejected', async () => {
        const signedUp = await request.post('/api/auth/sign-up/email', {
          data: {
            name: 'Nora Vidal',
            email: 'nora.vidal@example.com',
            password: 'Librairie-Quai-2026!',
          },
        })
        expect(signedUp.status()).toBe(200)
        const cookies = signedUp
          .headersArray()
          .filter((header) => header.name.toLowerCase() === 'set-cookie')
          .map((header) => header.value)
        expect(cookies.some((cookie) => /;\s*secure/i.test(cookie))).toBe(true)
        const response = await request.post('/api/auth/sign-out', {
          headers: { origin: FORGED_ORIGIN },
        })
        // 403 OK: a cross-site request refusal, the status the sign-in routes answer it with
        expect(response.status()).toBe(403)
      })

      await test.step('API-SECURITY-CSRF-012: behind a proxy with no BASE_URL, a sign-in from the forwarded public address succeeds, one from another site or a sign-out with no Origin is refused', async () => {
        const signIn = await serverUrl(request, '/api/auth/sign-in/email')
        const signOutUrl = await serverUrl(request, '/api/auth/sign-out')
        const credentials = { email: 'nora.vidal@example.com', password: 'Librairie-Quai-2026!' }
        const fromShop = await postAs(
          signIn,
          { origin: BOOKSHOP_ORIGIN, ...BOOKSHOP_PROXY },
          credentials
        )
        expect(fromShop.status).toBe(200)
        expect(fromShop.cookie).not.toBe('')
        const fromElsewhere = await postAs(
          signIn,
          { origin: FORGED_ORIGIN, ...BOOKSHOP_PROXY },
          credentials
        )
        // 403 OK: a cross-site request refusal, the status the sign-in routes answer it with
        expect(fromElsewhere.status).toBe(403)
        const anonymous = await postAs(
          signOutUrl,
          { cookie: fromShop.cookie, ...BOOKSHOP_PROXY },
          {}
        )
        // 403 OK: a cross-site request refusal, the status the sign-in routes answer it with
        expect(anonymous.status).toBe(403)
        const fromShopSignOut = await postAs(
          signOutUrl,
          { cookie: fromShop.cookie, origin: BOOKSHOP_ORIGIN, ...BOOKSHOP_PROXY },
          {}
        )
        expect(fromShopSignOut.status).toBe(200)
      })

      await test.step('API-SECURITY-CSRF-016: behind a proxy with no BASE_URL, the own origin is the forwarded host the declared hops point at', async () => {
        const signIn = await serverUrl(request, '/api/auth/sign-in/email')
        const markAllRead = await serverUrl(request, '/api/notifications/read-all')
        const signedIn = await postAs(
          signIn,
          { origin: BOOKSHOP_ORIGIN, ...BOOKSHOP_PROXY },
          { email: 'nora.vidal@example.com', password: 'Librairie-Quai-2026!' }
        )
        expect(signedIn.status).toBe(200)
        const chained = {
          'x-forwarded-host': 'other-shop.example, librairie-quai.example',
          'x-forwarded-proto': 'https',
          'x-forwarded-for': '203.0.113.7',
        }
        const fromShop = await postAs(
          markAllRead,
          { cookie: signedIn.cookie, origin: BOOKSHOP_ORIGIN, ...chained },
          {}
        )
        expect(fromShop.status).toBe(200)
        const fromLeftmost = await postAs(
          markAllRead,
          { cookie: signedIn.cookie, origin: 'https://other-shop.example', ...chained },
          {}
        )
        // 403 OK: a cross-site request refusal, the status every route answers it with
        expect(fromLeftmost.status).toBe(403)
      })

      await test.step('API-SECURITY-CSRF-015: behind a proxy over https, a request from the http form of the same host is refused on every route, the sign-in included', async () => {
        const signIn = await serverUrl(request, '/api/auth/sign-in/email')
        const markAllRead = await serverUrl(request, '/api/notifications/read-all')
        const credentials = { email: 'nora.vidal@example.com', password: 'Librairie-Quai-2026!' }
        const signedIn = await postAs(
          signIn,
          { origin: BOOKSHOP_ORIGIN, ...BOOKSHOP_PROXY },
          credentials
        )
        expect(signedIn.status).toBe(200)
        const overHttp = await postAs(
          markAllRead,
          { cookie: signedIn.cookie, origin: 'http://librairie-quai.example', ...BOOKSHOP_PROXY },
          {}
        )
        // 403 OK: a cross-site request refusal, the status every route answers it with
        expect(overHttp.status).toBe(403)
        const fromShop = await postAs(
          markAllRead,
          { cookie: signedIn.cookie, origin: BOOKSHOP_ORIGIN, ...BOOKSHOP_PROXY },
          {}
        )
        expect(fromShop.status).toBe(200)
        const signInOverHttp = await postAs(
          signIn,
          { origin: 'http://librairie-quai.example', ...BOOKSHOP_PROXY },
          credentials
        )
        // 403 OK: a cross-site request refusal, the status the sign-in routes answer it with
        expect(signInOverHttp.status).toBe(403)
      })

      // ─── Half C3: a declared BASE_URL behind a proxy is the only origin ───
      await page.context().clearCookies()
      await resetPublicSchema()
      await startServerWithSchema(
        {
          name: 'declared-bookshop',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
        },
        { env: { BASE_URL: APP_ORIGIN, TRUSTED_PROXY_HOPS: '1' } }
      )

      await test.step('API-SECURITY-CSRF-014: with BASE_URL declared behind a proxy, a sign-in is served only from that origin', async () => {
        await signUp({
          email: 'ines.moreau@example.com',
          password: 'Quai-Voltaire-2026!',
          name: 'Ines Moreau',
        })
        const signIn = await serverUrl(request, '/api/auth/sign-in/email')
        const credentials = { email: 'ines.moreau@example.com', password: 'Quai-Voltaire-2026!' }
        const fromApp = await postAs(
          signIn,
          { origin: APP_ORIGIN, ...forwardedAs('app.example.com', 'https') },
          credentials
        )
        expect(fromApp.status).toBe(200)
        const fromAlias = await postAs(
          signIn,
          { origin: 'https://shop.example.net', ...forwardedAs('shop.example.net', 'https') },
          credentials
        )
        // 403 OK: a cross-site request refusal, the status the sign-in routes answer it with
        expect(fromAlias.status).toBe(403)
        const overHttp = await postAs(
          signIn,
          { origin: 'http://app.example.com', ...forwardedAs('app.example.com', 'http') },
          credentials
        )
        // 403 OK: a cross-site request refusal, the status the sign-in routes answer it with
        expect(overHttp.status).toBe(403)
      })

      await test.step('API-SECURITY-CSRF-015: with BASE_URL declared, the http forms of the declared and the listed hosts are refused, their https origins served', async () => {
        await page.context().clearCookies()
        await resetPublicSchema()
        await startServerWithSchema(
          {
            name: 'declared-bookshop',
            auth: { strategies: [{ type: 'emailAndPassword' }] },
          },
          { env: { BASE_URL: APP_ORIGIN, SOVRIUM_CORS_ORIGINS: 'https://www.example.com' } }
        )
        await signUp({
          email: 'ines.moreau@example.com',
          password: 'Quai-Voltaire-2026!',
          name: 'Ines Moreau',
        })
        const signIn = await serverUrl(request, '/api/auth/sign-in/email')
        const markAllRead = await serverUrl(request, '/api/notifications/read-all')
        const ines = await postAs(
          signIn,
          { host: 'app.example.com', origin: APP_ORIGIN },
          { email: 'ines.moreau@example.com', password: 'Quai-Voltaire-2026!' }
        )
        expect(ines.status).toBe(200)
        const markAs = (host: string, origin: string) =>
          postAs(markAllRead, { cookie: ines.cookie, host, origin }, {})
        // 403 OK: a cross-site request refusal, the status every route answers it with
        expect((await markAs('app.example.com', 'http://app.example.com')).status).toBe(403)
        // 403 OK: a cross-site request refusal, the status every route answers it with
        expect((await markAs('www.example.com', 'http://www.example.com')).status).toBe(403)
        expect((await markAs('app.example.com', APP_ORIGIN)).status).toBe(200)
        expect((await markAs('www.example.com', 'https://www.example.com')).status).toBe(200)
      })

      // ─── Half D: the records API refuses a body not declared JSON ───
      await page.context().clearCookies()
      await resetPublicSchema()
      await startServerWithSchema({
        name: 'expense-tracker',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 1,
            name: 'expenses',
            fields: [
              { id: 1, name: 'label', type: 'single-line-text' },
              { id: 2, name: 'amount', type: 'decimal' },
            ],
          },
        ],
      })

      await test.step('API-SECURITY-CSRF-005: a text/plain create or update is refused as an unsupported media type and writes nothing, while JSON succeeds', async () => {
        await executeQuery(
          `INSERT INTO expenses (id, label, amount) VALUES (100, 'Train to Lyon', 89)`
        )
        await createAuthenticatedUser({ email: 'nora@expenses.example', name: 'Nora Girard' })
        const cookie = (await page.context().cookies())
          .map(({ name, value }) => `${name}=${value}`)
          .join('; ')
        const asJson = await request.post('/api/tables/expenses/records', {
          headers: { cookie, 'content-type': 'application/json' },
          data: Buffer.from(JSON.stringify({ fields: { label: 'Hotel in Lyon', amount: 140 } })),
        })
        expect(asJson.status()).toBe(201)
        const forgedCreate = await request.post('/api/tables/expenses/records', {
          headers: { cookie, 'content-type': 'text/plain' },
          data: Buffer.from(JSON.stringify({ fields: { label: 'Forged invoice', amount: 9999 } })),
        })
        const forgedUpdate = await request.patch('/api/tables/expenses/records/100', {
          headers: { cookie, 'content-type': 'text/plain;charset=UTF-8' },
          data: Buffer.from(JSON.stringify({ fields: { amount: 1 } })),
        })
        expect(forgedCreate.status()).toBe(415)
        expect(forgedUpdate.status()).toBe(415)
        expect((await forgedCreate.json()).code).toBe('UNSUPPORTED_MEDIA_TYPE')
        const rows = await executeQuery(
          `SELECT label, amount::float AS amount FROM expenses ORDER BY label`
        )
        expect(rows.rows).toEqual([
          { label: 'Hotel in Lyon', amount: 140 },
          { label: 'Train to Lyon', amount: 89 },
        ])
      })

      // story: API-SECURITY-CSRF-REGRESSION-2 — a loopback BASE_URL on a public bind. Only this
      // boot's output is read, so earlier boots cannot supply (or double) the warning.
      await test.step('API-SECURITY-CSRF-REGRESSION-2: a loopback BASE_URL on a public bind is named at startup — API-SECURITY-CSRF-006: a loopback BASE_URL on a 0.0.0.0 bind warns once', async () => {
        const before = serverOutput().length
        await startServerWithSchema(
          {
            name: 'copied-local-example',
            auth: { strategies: [{ type: 'emailAndPassword' }] },
          },
          {
            env: { BASE_URL: 'http://localhost:3000', SOVRIUM_BIND_HOST: '0.0.0.0' },
            freshDatabase: true,
          }
        )
        const warnings = warningLinesNaming(serverOutput().slice(before), 'BASE_URL')
        expect(warnings).toHaveLength(1)
        expect(warnings[0]).toContain('0.0.0.0')
      })

      // ─── Half E: every route refuses a state change or a subscription from a foreign origin ───
      await page.context().clearCookies()
      await startServerWithSchema(
        {
          name: 'atelier-orders',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          tables: [
            {
              id: 1,
              name: 'tickets',
              fields: [
                { id: 1, name: 'email', type: 'email' },
                { id: 2, name: 'subject', type: 'single-line-text' },
              ],
            },
            {
              id: 2,
              name: 'orders',
              fields: [
                { id: 1, name: 'title', type: 'single-line-text' },
                { id: 2, name: 'total', type: 'number' },
              ],
            },
          ],
          forms: [
            {
              id: 1,
              name: 'support',
              title: 'Support',
              submitTo: { table: 'tickets' },
              fields: [
                { kind: 'table-field', column: 'email', required: true },
                { kind: 'table-field', column: 'subject', required: true },
              ],
            },
          ],
        },
        { env: { BASE_URL: APP_ORIGIN }, freshDatabase: true }
      )
      await signUp({
        email: 'ines.moreau@atelier.example',
        password: 'AtelierInbox123!',
        name: 'Ines Moreau',
      })
      const atelierCookie = await sessionCookieOf(page)
      const markAllRead = (headers: Readonly<Record<string, string>>) =>
        request.post('/api/notifications/read-all', {
          headers: { cookie: atelierCookie, ...headers },
        })

      await test.step('API-SECURITY-CSRF-007: a body-less POST is refused from a foreign or cross-site origin, served from the app or a script', async () => {
        // 403 OK: a cross-site request refusal, the status the sign-in routes answer it with
        expect((await markAllRead({ origin: FORGED_ORIGIN })).status()).toBe(403)
        // 403 OK: a cross-site request refusal, the status the sign-in routes answer it with
        expect((await markAllRead({ 'sec-fetch-site': 'cross-site' })).status()).toBe(403)
        const fromApp = await markAllRead({ origin: APP_ORIGIN, 'sec-fetch-site': 'same-origin' })
        expect(fromApp.status()).toBe(200)
        expect((await markAllRead({})).status()).toBe(200)
      })

      await test.step('API-SECURITY-CSRF-008: a multipart form submission from a foreign origin is refused and stores nothing', async () => {
        const forged = await request.post('/api/forms/support/submissions', {
          headers: { cookie: atelierCookie, origin: FORGED_ORIGIN },
          multipart: { email: 'paul.renaud@customer.example', subject: 'Close my account' },
        })
        // 403 OK: a cross-site request refusal, the status the sign-in routes answer it with
        expect(forged.status()).toBe(403)
        const fromApp = await request.post('/api/forms/support/submissions', {
          headers: { cookie: atelierCookie, origin: APP_ORIGIN },
          multipart: {
            email: 'paul.renaud@customer.example',
            subject: 'Invoice 2026-114 is wrong',
          },
        })
        expect(fromApp.status()).toBe(201)
        const tickets = await executeQuery('SELECT subject FROM tickets ORDER BY subject')
        expect(tickets.rows).toEqual([{ subject: 'Invoice 2026-114 is wrong' }])
      })

      await test.step('API-SECURITY-CSRF-009: a WebSocket subscription from a foreign origin is refused without switching protocols', async () => {
        const subscribe = await serverUrl(request, '/api/tables/orders/subscribe')
        const forged = await upgradeStatus(subscribe, {
          cookie: atelierCookie,
          origin: FORGED_ORIGIN,
        })
        // 403 OK: a cross-site request refusal, the status the sign-in routes answer it with
        expect(forged).toBe(403)
        expect(await upgradeStatus(subscribe, { cookie: atelierCookie, origin: APP_ORIGIN })).toBe(
          101
        )
        expect(await upgradeStatus(subscribe, { cookie: atelierCookie })).toBe(101)
      })

      await test.step('API-SECURITY-CSRF-010: an event-stream subscription from a foreign origin is refused, from the app origin answered', async () => {
        const forged = await request.get('/api/tables/orders/subscribe/sse', {
          headers: { cookie: atelierCookie, origin: FORGED_ORIGIN },
        })
        // 403 OK: a cross-site request refusal, the status the sign-in routes answer it with
        expect(forged.status()).toBe(403)
        const fromApp = await request.get('/api/tables/orders/subscribe/sse', {
          headers: { cookie: atelierCookie, origin: APP_ORIGIN },
        })
        expect(fromApp.status()).toBe(200)
      })
    }
  )

  test(
    'API-SECURITY-CSRF-006: a server bound to every interface while BASE_URL names a loopback origin warns once at startup, naming BASE_URL and the bind',
    { tag: ['@spec', '@domain:auth'] },
    async ({ startServerWithSchema, serverOutput }) => {
      // GIVEN: An operator who copied the local example into a container: the
      // server binds every interface (`SOVRIUM_BIND_HOST=0.0.0.0`) but `BASE_URL` still
      // reads `http://localhost:3000`. The posture follows the declared origin, so the server says
      // at startup that the origin and the bind disagree.
      await startServerWithSchema(
        {
          name: 'copied-local-example',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
        },
        { env: { BASE_URL: 'http://localhost:3000', SOVRIUM_BIND_HOST: '0.0.0.0' } }
      )

      // WHEN: The operator reads the startup banner
      const warnings = warningLinesNaming(serverOutput(), 'BASE_URL')

      // THEN: Exactly one ⚠ line names BASE_URL, and it names the public bind
      // so the operator can see the two disagree
      expect(warnings).toHaveLength(1)
      expect(warnings[0]).toContain('0.0.0.0')
    }
  )
})

/**
 * A JSON route only takes JSON. The route refuses a non-JSON body with 415 Unsupported Media Type
 * before any handler reads it.
 *
 * The session cookie is sent explicitly in the `Cookie` header: setting any
 * custom header on the ambient request context drops its cookie jar, so the
 * positive control below sends the same explicit cookie with a JSON body and
 * must succeed — proving a refusal comes from the content type, not a lost
 * session.
 */
test.describe('US-SECURITY-CSRF-ENFORCEMENT: JSON routes refuse non-JSON bodies', () => {
  test(
    'API-SECURITY-CSRF-005: a signed-in create or update sent to the records API as text/plain is refused as an unsupported media type (UNSUPPORTED_MEDIA_TYPE) and writes nothing, while the same request as JSON succeeds',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, request, startServerWithSchema, executeQuery, createAuthenticatedUser }) => {
      // GIVEN: a signed-in member of an app with an open `expenses` table and one expense
      await startServerWithSchema({
        name: 'expense-tracker',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 1,
            name: 'expenses',
            fields: [
              { id: 1, name: 'label', type: 'single-line-text' },
              { id: 2, name: 'amount', type: 'decimal' },
            ],
          },
        ],
      })
      await executeQuery(
        `INSERT INTO expenses (id, label, amount) VALUES (100, 'Train to Lyon', 89)`
      )
      await createAuthenticatedUser({ email: 'nora@expenses.example', name: 'Nora Girard' })
      const cookie = (await page.context().cookies())
        .map(({ name, value }) => `${name}=${value}`)
        .join('; ')

      // AND (positive control): the explicit cookie with a JSON body creates a record
      const asJson = await request.post('/api/tables/expenses/records', {
        headers: { cookie, 'content-type': 'application/json' },
        data: Buffer.from(JSON.stringify({ fields: { label: 'Hotel in Lyon', amount: 140 } })),
      })
      expect(asJson.status()).toBe(201)

      // WHEN: the same session sends a create and an update whose JSON is
      // labelled text/plain — the shape a cross-site form or fetch can forge
      const forgedCreate = await request.post('/api/tables/expenses/records', {
        headers: { cookie, 'content-type': 'text/plain' },
        data: Buffer.from(JSON.stringify({ fields: { label: 'Forged invoice', amount: 9999 } })),
      })
      const forgedUpdate = await request.patch('/api/tables/expenses/records/100', {
        headers: { cookie, 'content-type': 'text/plain;charset=UTF-8' },
        data: Buffer.from(JSON.stringify({ fields: { amount: 1 } })),
      })

      // THEN: both are refused as an unsupported media type, with the error
      // code that names it (not the generic BAD_REQUEST: the body may be well
      // formed, only its declared type is wrong)
      expect.soft(forgedCreate.status()).toBe(415)
      expect.soft(forgedUpdate.status()).toBe(415)
      expect.soft((await forgedCreate.json()).code).toBe('UNSUPPORTED_MEDIA_TYPE')
      expect.soft((await forgedUpdate.json()).code).toBe('UNSUPPORTED_MEDIA_TYPE')

      // AND: nothing was written — only the expense created as JSON was added
      const rows = await executeQuery(
        `SELECT label, amount::float AS amount FROM expenses ORDER BY label`
      )
      expect(rows.rows).toEqual([
        { label: 'Hotel in Lyon', amount: 140 },
        { label: 'Train to Lyon', amount: 89 },
      ])
    }
  )
})

/**
 * Every state change outside the sign-in routes must come from the app's own
 * origin, or from no browser at all.
 *
 * One guard covers every kind of request — a body-less POST, a multipart form post, a WebSocket
 * upgrade, an event stream: a cookie-bearing request whose `Origin` is neither the app's own nor
 * listed — or that the browser marks `Sec-Fetch-Site: cross-site` without an `Origin` — is refused
 * `403` before any handler runs. A request with neither header is a server or a script, not a
 * browser, and passes as before.
 *
 * Every request below sends the session cookie explicitly: setting any header
 * on the ambient request context drops its cookie jar.
 */
const APP_ORIGIN = 'https://app.example.com'

/** The session cookies the browser context holds, as one `Cookie` header. */
const sessionCookieOf = async (page: Page): Promise<string> =>
  (await page.context().cookies()).map(({ name, value }) => `${name}=${value}`).join('; ')

/** The absolute URL of `path` on the running server. */
const serverUrl = async (request: APIRequestContext, path: string): Promise<URL> =>
  new URL(path, (await request.get('/api/health')).url())

/**
 * Ask the server to upgrade `url` to a WebSocket and report the status it
 * answered: `101` when it switched protocols, the refusal's status otherwise.
 * The socket is closed as soon as the answer is known.
 */
const upgradeStatus = (url: URL, headers: Readonly<Record<string, string>>): Promise<number> =>
  new Promise<number>((resolve, reject) => {
    const outgoing = httpRequest({
      hostname: url.hostname,
      port: url.port,
      path: `${url.pathname}${url.search}`,
      method: 'GET',
      headers: {
        connection: 'Upgrade',
        upgrade: 'websocket',
        'sec-websocket-version': '13',
        'sec-websocket-key': randomBytes(16).toString('base64'),
        ...headers,
      },
    })
    outgoing.on('upgrade', (response, socket) => {
      socket.destroy()
      resolve(response.statusCode ?? 101)
    })
    outgoing.on('response', (response) => {
      response.resume()
      resolve(response.statusCode ?? 0)
    })
    outgoing.on('error', reject)
    outgoing.end()
  })

/**
 * The headers one trusted proxy adds to a request it forwards: the public host
 * and scheme the browser addressed, and the browser's own address.
 */
const forwardedAs = (host: string, scheme: 'http' | 'https'): Readonly<Record<string, string>> => ({
  'x-forwarded-host': host,
  'x-forwarded-proto': scheme,
  'x-forwarded-for': '203.0.113.7',
})

/** The public address of the proxied bookshop (API-SECURITY-CSRF-012). */
const BOOKSHOP_ORIGIN = 'https://librairie-quai.example'
const BOOKSHOP_PROXY = forwardedAs('librairie-quai.example', 'https')

/** A JSON `POST`'s status, and the session cookies it set as one `Cookie` header. */
interface PostAnswer {
  readonly status: number
  readonly cookie: string
}

/**
 * `POST` a JSON `body` to `url` with exactly `headers`, as a browser behind a
 * proxy sends it. Sent with `node:http` so the `Host` and forwarded headers
 * reach the server as written, and no cookie jar adds anything.
 */
const postAs = (
  url: URL,
  headers: Readonly<Record<string, string>>,
  body: unknown
): Promise<PostAnswer> =>
  new Promise<PostAnswer>((resolve, reject) => {
    const payload = JSON.stringify(body)
    const outgoing = httpRequest({
      hostname: url.hostname,
      port: url.port,
      path: `${url.pathname}${url.search}`,
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'content-length': String(Buffer.byteLength(payload)),
        ...headers,
      },
    })
    outgoing.on('response', (response) => {
      response.resume()
      const cookie = (response.headers['set-cookie'] ?? [])
        .map((line) => line.split(';')[0] ?? '')
        .join('; ')
      resolve({ status: response.statusCode ?? 0, cookie })
    })
    outgoing.on('error', reject)
    outgoing.end(payload)
  })

test.describe('US-SECURITY-CSRF-ENFORCEMENT: every route refuses a state change from a foreign origin', () => {
  test(
    'API-SECURITY-CSRF-007: on a public deployment, a signed-in body-less POST outside the sign-in routes is refused 403 when its Origin is foreign or the browser marks it cross-site, and served from the app origin or with no Origin',
    { tag: ['@spec', '@domain:security'] },
    async ({ page, request, startServerWithSchema, signUp }) => {
      // GIVEN: A public deployment (its canonical origin is https) that lists
      // no other origin, and a signed-in member of it
      await startServerWithSchema(
        {
          name: 'atelier-inbox',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
        },
        { env: { BASE_URL: APP_ORIGIN } }
      )
      await signUp({
        email: 'ines.moreau@atelier.example',
        password: 'AtelierInbox123!',
        name: 'Ines Moreau',
      })
      const cookie = await sessionCookieOf(page)
      const markAllRead = (headers: Readonly<Record<string, string>>) =>
        request.post('/api/notifications/read-all', { headers: { cookie, ...headers } })

      // WHEN: Another site makes her browser mark all her notifications read —
      // a POST with no body at all, so no content-type check can stop it
      const forged = await markAllRead({ origin: FORGED_ORIGIN })

      // AND: A browser sends the same request marked cross-site but with its
      // Origin withheld
      const crossSite = await markAllRead({ 'sec-fetch-site': 'cross-site' })

      // THEN: Both are refused before the handler runs
      // 403 OK: a cross-site request refusal, the status the sign-in routes answer it with
      expect(forged.status()).toBe(403)
      // 403 OK: a cross-site request refusal, the status the sign-in routes answer it with
      expect(crossSite.status()).toBe(403)

      // AND: The same request from the app's own origin is served
      const fromApp = await markAllRead({ origin: APP_ORIGIN, 'sec-fetch-site': 'same-origin' })
      expect(fromApp.status()).toBe(200)
      expect(await fromApp.json()).toEqual({ marked: 0, unreadCount: 0 })

      // AND: A script that sends neither header is not a browser and is served
      expect((await markAllRead({})).status()).toBe(200)
    }
  )

  test(
    'API-SECURITY-CSRF-008: on a public deployment, a signed-in multipart form submission from a foreign Origin is refused 403 and stores nothing, while the same submission from the app origin is stored',
    { tag: ['@spec', '@domain:security'] },
    async ({ page, request, startServerWithSchema, signUp, executeQuery }) => {
      // GIVEN: A public deployment with a support form filed into a tickets
      // table, and a signed-in customer
      await startServerWithSchema(
        {
          name: 'atelier-support',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          tables: [
            {
              id: 1,
              name: 'tickets',
              fields: [
                { id: 1, name: 'email', type: 'email' },
                { id: 2, name: 'subject', type: 'single-line-text' },
              ],
            },
          ],
          forms: [
            {
              id: 1,
              name: 'support',
              title: 'Support',
              submitTo: { table: 'tickets' },
              fields: [
                { kind: 'table-field', column: 'email', required: true },
                { kind: 'table-field', column: 'subject', required: true },
              ],
            },
          ],
        },
        { env: { BASE_URL: APP_ORIGIN } }
      )
      await signUp({
        email: 'paul.renaud@customer.example',
        password: 'AtelierSupport123!',
        name: 'Paul Renaud',
      })
      const cookie = await sessionCookieOf(page)

      // WHEN: Another site posts the form as multipart/form-data from her
      // browser — an encoding every form may take, so the JSON-only guard lets it in
      const forged = await request.post('/api/forms/support/submissions', {
        headers: { cookie, origin: FORGED_ORIGIN },
        multipart: { email: 'paul.renaud@customer.example', subject: 'Close my account' },
      })

      // THEN: It is refused as a cross-site request
      // 403 OK: a cross-site request refusal, the status the sign-in routes answer it with
      expect(forged.status()).toBe(403)

      // AND: The same submission from the app's own page is stored
      const fromApp = await request.post('/api/forms/support/submissions', {
        headers: { cookie, origin: APP_ORIGIN },
        multipart: { email: 'paul.renaud@customer.example', subject: 'Invoice 2026-114 is wrong' },
      })
      expect(fromApp.status()).toBe(201)

      // AND: Only that one ticket exists
      const tickets = await executeQuery('SELECT subject FROM tickets ORDER BY subject')
      expect(tickets.rows).toEqual([{ subject: 'Invoice 2026-114 is wrong' }])
    }
  )

  test(
    'API-SECURITY-CSRF-009: on a public deployment, a signed-in WebSocket subscription to a table from a foreign Origin is refused 403 without switching protocols, while one from the app origin or with no Origin is upgraded',
    { tag: ['@spec', '@domain:security'] },
    async ({ page, request, startServerWithSchema, signUp }) => {
      // GIVEN: A public deployment with an orders table, and a signed-in
      // member who may read it
      await startServerWithSchema(
        {
          name: 'atelier-orders',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          tables: [
            {
              id: 1,
              name: 'orders',
              fields: [
                { id: 1, name: 'title', type: 'single-line-text' },
                { id: 2, name: 'total', type: 'number' },
              ],
            },
          ],
        },
        { env: { BASE_URL: APP_ORIGIN } }
      )
      await signUp({
        email: 'lea.martin@atelier.example',
        password: 'AtelierOrders123!',
        name: 'Lea Martin',
      })
      const cookie = await sessionCookieOf(page)
      const subscribe = await serverUrl(request, '/api/tables/orders/subscribe')

      // WHEN: A page on another site opens a WebSocket to the orders feed —
      // the handshake carries her cookie and the foreign Origin
      const forged = await upgradeStatus(subscribe, { cookie, origin: FORGED_ORIGIN })

      // THEN: The upgrade is refused, so no record ever reaches that page
      // 403 OK: a cross-site request refusal, the status the sign-in routes answer it with
      expect(forged).toBe(403)

      // AND: Her own app's page, and a server-side client with no Origin, are
      // upgraded as before
      expect(await upgradeStatus(subscribe, { cookie, origin: APP_ORIGIN })).toBe(101)
      expect(await upgradeStatus(subscribe, { cookie })).toBe(101)
    }
  )

  test(
    'API-SECURITY-CSRF-010: on a public deployment, a signed-in event-stream subscription to a table from a foreign Origin is refused 403, while one from the app origin is answered 200',
    { tag: ['@spec', '@domain:security'] },
    async ({ page, request, startServerWithSchema, signUp }) => {
      // GIVEN: A public deployment with an orders table, and a signed-in member
      await startServerWithSchema(
        {
          name: 'atelier-orders-stream',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          tables: [
            {
              id: 1,
              name: 'orders',
              fields: [
                { id: 1, name: 'title', type: 'single-line-text' },
                { id: 2, name: 'total', type: 'number' },
              ],
            },
          ],
        },
        { env: { BASE_URL: APP_ORIGIN } }
      )
      await signUp({
        email: 'noe.girard@atelier.example',
        password: 'AtelierStream123!',
        name: 'Noe Girard',
      })
      const cookie = await sessionCookieOf(page)

      // WHEN: Another site opens the Server-Sent-Events feed with her cookie
      const forged = await request.get('/api/tables/orders/subscribe/sse', {
        headers: { cookie, origin: FORGED_ORIGIN },
      })

      // THEN: It is refused before the stream opens
      // 403 OK: a cross-site request refusal, the status the sign-in routes answer it with
      expect(forged.status()).toBe(403)

      // AND: The same feed opened from the app's own origin is answered
      const fromApp = await request.get('/api/tables/orders/subscribe/sse', {
        headers: { cookie, origin: APP_ORIGIN },
      })
      expect(fromApp.status()).toBe(200)
    }
  )
})
