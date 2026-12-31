/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import { bootRefusal, expectFlagRefusal, warningLinesNaming } from '@/specs/fixtures/posture-flags'

/**
 * E2E specs for the secure-cookie posture.
 *
 * Source: src/infrastructure/auth/better-auth/auth.ts (`buildAdvancedConfig`)
 *   advanced: { useSecureCookies: !isTransportRelaxed() }
 *
 * ──────────────────────────────────────────────────────────────────────────
 * SECURITY CONTRACT — session cookies carry `Secure` on a non-loopback bind.
 * ──────────────────────────────────────────────────────────────────────────
 * `useSecureCookies` keys on transport posture, not on `NODE_ENV`: secure
 * cookies are forced ON for any non-loopback deployment (the `Secure` cookie
 * attribute, preventing the session cookie from being sent over cleartext). On
 * a loopback bind the attribute is omitted so
 * local `http://localhost` development can still set/read the cookie.
 *
 * HARNESS NOTE: the non-loopback posture is signalled via
 * `BASE_URL=https://app.example.com` (the socket still binds loopback so the
 * harness reaches it). Better Auth honours the `useSecureCookies` CONFIG flag
 * when emitting `Set-Cookie`, independent of the actual request scheme — so the
 * `Secure` attribute is observable on the sign-up `Set-Cookie` header.
 */

const APP_ORIGIN = 'https://app.example.com'

/** Collect all `Set-Cookie` header values from a Playwright API response. */
const setCookieValues = (response: { headersArray: () => { name: string; value: string }[] }) =>
  response
    .headersArray()
    .filter((h) => h.name.toLowerCase() === 'set-cookie')
    .map((h) => h.value)

test.describe('US-SECURITY-SECURE-COOKIES: session cookies are Secure on a non-loopback bind', () => {
  // ── @spec tests ──────────────────────────────────────────────────────────

  test(
    'API-SECURITY-SECURE-COOKIE-001: on a non-loopback bind, the session Set-Cookie carries the Secure attribute',
    { tag: ['@spec', '@domain:auth'] },
    async ({ request, startServerWithSchema }) => {
      // GIVEN: A non-loopback-posture server (BASE_URL=https://…)
      await startServerWithSchema(
        {
          name: 'secure-cookie-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
        },
        { env: { BASE_URL: APP_ORIGIN } }
      )

      // WHEN: A user signs up and the server issues a session cookie
      const response = await request.post('/api/auth/sign-up/email', {
        data: {
          name: 'Secure Cookie User',
          email: 'secure-cookie@example.com',
          password: 'SecurePass123!',
        },
      })
      expect(response.status()).toBe(200)

      // THEN: At least one Set-Cookie carries the `Secure` attribute
      const cookies = setCookieValues(response)
      expect(cookies.length).toBeGreaterThan(0)
      expect(cookies.some((c) => /;\s*secure/i.test(c))).toBe(true)
    }
  )

  test(
    'API-SECURITY-SECURE-COOKIE-002: on a loopback bind, the session Set-Cookie omits Secure (local http DX preserved)',
    { tag: ['@spec', '@domain:auth'] },
    async ({ request, startServerWithSchema }) => {
      // GIVEN: A default loopback-bind server (relaxed posture, no BASE_URL)
      await startServerWithSchema({
        name: 'secure-cookie-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
      })

      // WHEN: A user signs up over loopback http
      const response = await request.post('/api/auth/sign-up/email', {
        data: {
          name: 'Loopback Cookie User',
          email: 'loopback-cookie@example.com',
          password: 'SecurePass123!',
        },
      })
      expect(response.status()).toBe(200)

      // THEN: The session cookie does NOT carry `Secure` — otherwise the browser
      // would refuse to store it over cleartext http://localhost and local dev
      // sign-in would silently break.
      const cookies = setCookieValues(response)
      expect(cookies.length).toBeGreaterThan(0)
      expect(cookies.some((c) => /;\s*secure/i.test(c))).toBe(false)
    }
  )

  // ── Posture flags and the startup warnings that name them ────────────────
  //
  // `SOVRIUM_ALLOW_INSECURE` is value-keyed: only `1` or `true` (any case)
  // relax the posture, an empty or absent value is the secure default, and any
  // other value refuses to start — `0`, `false` and `no` read as "off" to an operator, so the
  // server asks rather than guesses. The warnings are keyed on the canonical origin (`BASE_URL`),
  // not on the socket the server binds.

  test(
    'API-SECURITY-SECURE-COOKIE-003: with no BASE_URL and a server bound to every interface, cookies stay Secure and the startup banner warns once that BASE_URL is unset',
    { tag: ['@spec', '@domain:auth'] },
    async ({ request, startServerWithSchema, serverOutput }) => {
      // GIVEN: The ordinary container shape — `SOVRIUM_BIND_HOST=0.0.0.0` — with the
      // operator having forgotten `BASE_URL`
      await startServerWithSchema(
        {
          name: 'container-without-base-url',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
        },
        { env: { SOVRIUM_BIND_HOST: '0.0.0.0' } }
      )

      // WHEN: A visitor signs up
      const response = await request.post('/api/auth/sign-up/email', {
        data: {
          name: 'Container Visitor',
          email: 'container-visitor@example.com',
          password: 'SecurePass123!',
        },
      })
      expect(response.status()).toBe(200)

      // THEN: The posture is the secure one — the bind is public, so the
      // session cookie carries `Secure`
      expect(setCookieValues(response).some((c) => /;\s*secure/i.test(c))).toBe(true)

      // AND: The startup banner carries exactly one ⚠ line naming BASE_URL,
      // because links the server mints (reset e-mails, short links) fall back
      // to the socket address until the public origin is declared
      expect(warningLinesNaming(serverOutput(), 'BASE_URL')).toHaveLength(1)
    }
  )

  test(
    'API-SECURITY-SECURE-COOKIE-004: behind a reverse proxy — loopback bind, public https BASE_URL — SOVRIUM_ALLOW_INSECURE=1 still prints the insecure-posture warning',
    { tag: ['@spec', '@domain:auth'] },
    async ({ request, startServerWithSchema, serverOutput }) => {
      // GIVEN: The VPS shape: the app binds loopback (the harness pins
      // 127.0.0.1) behind a proxy that serves https://app.example.com, and the
      // operator left SOVRIUM_ALLOW_INSECURE=1 from a local test
      await startServerWithSchema(
        {
          name: 'proxied-insecure-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
        },
        { env: { BASE_URL: APP_ORIGIN, SOVRIUM_ALLOW_INSECURE: '1' } }
      )

      // WHEN: A visitor signs up through the public origin
      const response = await request.post('/api/auth/sign-up/email', {
        data: {
          name: 'Proxied Visitor',
          email: 'proxied-visitor@example.com',
          password: 'SecurePass123!',
        },
      })
      expect(response.status()).toBe(200)

      // THEN: The posture really is relaxed — the cookie has no `Secure` —
      // which is exactly why the operator must be told
      expect(setCookieValues(response).some((c) => /;\s*secure/i.test(c))).toBe(false)

      // AND: The banner carries exactly one ⚠ line naming the flag: the
      // warning keys on the public origin, not on the loopback socket
      expect(warningLinesNaming(serverOutput(), 'SOVRIUM_ALLOW_INSECURE')).toHaveLength(1)
    }
  )

  test(
    'API-SECURITY-SECURE-COOKIE-005: SOVRIUM_ALLOW_INSECURE set to 0, false or no refuses to start, naming the variable, the value and the accepted values 1 and true',
    { tag: ['@spec', '@domain:auth'] },
    async ({ startServerWithSchema }) => {
      for (const offLookingValue of ['0', 'false', 'no']) {
        // GIVEN: A public deployment whose operator wrote a value that reads as
        // "off", meaning to keep the secure posture
        // WHEN: The server starts
        const refusal = await bootRefusal(
          startServerWithSchema(
            {
              name: 'off-looking-flag-app',
              auth: { strategies: [{ type: 'emailAndPassword' }] },
            },
            { env: { BASE_URL: APP_ORIGIN, SOVRIUM_ALLOW_INSECURE: offLookingValue } }
          )
        )

        // THEN: It refuses to start rather than guess — no relaxed server ever
        // serves — and one error line names the variable, the quoted value,
        // and the two values that relax the posture
        expectFlagRefusal(refusal, 'SOVRIUM_ALLOW_INSECURE', offLookingValue)
      }
    }
  )

  test(
    'API-SECURITY-SECURE-COOKIE-006: an unrecognised SOVRIUM_ALLOW_INSECURE value refuses to start, while 1 and TRUE relax the posture',
    { tag: ['@spec', '@domain:auth'] },
    async ({ request, startServerWithSchema }) => {
      // GIVEN: A public deployment with SOVRIUM_ALLOW_INSECURE=yes
      // WHEN: The server starts
      const refusal = await bootRefusal(
        startServerWithSchema(
          {
            name: 'unrecognised-flag-app',
            auth: { strategies: [{ type: 'emailAndPassword' }] },
          },
          { env: { BASE_URL: APP_ORIGIN, SOVRIUM_ALLOW_INSECURE: 'yes' } }
        )
      )

      // THEN: It refuses, naming the variable, the value and the accepted values
      expectFlagRefusal(refusal, 'SOVRIUM_ALLOW_INSECURE', 'yes')

      // CONTROL: the accepted spellings still relax — `1`, and `true` in any
      // case. Without this, a server that refused EVERY value would pass.
      for (const [index, acceptedValue] of ['1', 'TRUE'].entries()) {
        await startServerWithSchema(
          {
            name: 'accepted-flag-app',
            auth: { strategies: [{ type: 'emailAndPassword' }] },
          },
          { env: { BASE_URL: APP_ORIGIN, SOVRIUM_ALLOW_INSECURE: acceptedValue } }
        )
        const response = await request.post('/api/auth/sign-up/email', {
          data: {
            name: 'Relaxed Visitor',
            email: `relaxed-visitor-${index}@example.com`,
            password: 'SecurePass123!',
          },
        })
        expect(response.status()).toBe(200)
        expect(setCookieValues(response).some((c) => /;\s*secure/i.test(c))).toBe(false)
      }
    }
  )

  test(
    'API-SECURITY-SECURE-COOKIE-007: an AUTH_SECRET shorter than 32 characters still starts the server, with one startup warning naming AUTH_SECRET, how to generate a strong one and the release that will refuse it; a strong one prints no such warning',
    { tag: ['@spec', '@domain:auth'] },
    async ({ request, startServerWithSchema, serverOutput }) => {
      // GIVEN: an operator who set a short signing secret by hand
      await startServerWithSchema(
        {
          name: 'boulangerie-orders',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
        },
        { env: { AUTH_SECRET: 'fournil-2026-pain' } }
      )

      // WHEN: a customer signs up
      const response = await request.post('/api/auth/sign-up/email', {
        data: {
          name: 'Paul Girard',
          email: 'paul.girard@example.com',
          password: 'Baguette-Tradition-26!',
        },
      })

      // THEN: the server works as before
      expect(response.status()).toBe(200)

      // AND: its startup banner carries exactly one warning naming AUTH_SECRET,
      // the command that generates a strong one, and the release that refuses it
      const warnings = warningLinesNaming(serverOutput(), 'AUTH_SECRET')
      expect(warnings).toHaveLength(1)
      expect(warnings[0]).toContain('sovrium secret generate auth')
      expect(warnings[0]).toContain('0.54.0')
      expect(warnings[0]).not.toContain('fournil-2026-pain')

      // WHEN (control): the operator replaces it with a strong secret and restarts
      const before = serverOutput().length
      await startServerWithSchema(
        {
          name: 'boulangerie-orders',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
        },
        { env: { AUTH_SECRET: 'c2f9a7d4e8b1f06a3d5c7e9b2a4f6d8c0e1b3a5d7f9c2e4a' } }
      )

      // THEN: no warning names AUTH_SECRET
      expect(warningLinesNaming(serverOutput().slice(before), 'AUTH_SECRET')).toHaveLength(0)
    }
  )

  // ── @regression test ─────────────────────────────────────────────────────

  test(
    'API-SECURITY-SECURE-COOKIE-REGRESSION: Secure attribute follows transport posture (on for non-loopback, off for loopback)',
    { tag: ['@regression', '@domain:auth'] },
    async ({ request, startServerWithSchema, executeQuery, serverOutput }) => {
      test.setTimeout(120_000)

      const resetAuthUsers = async () => {
        await executeQuery([
          `DO $$ BEGIN IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = 'auth' AND table_name = 'user') THEN EXECUTE 'TRUNCATE TABLE auth."user" CASCADE'; END IF; END $$;`,
        ])
      }

      // ─── Non-loopback posture: Secure present ───
      await startServerWithSchema(
        {
          name: 'secure-cookie-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
        },
        { env: { BASE_URL: APP_ORIGIN } }
      )

      await test.step('API-SECURITY-SECURE-COOKIE-001: non-loopback session cookie is Secure', async () => {
        const response = await request.post('/api/auth/sign-up/email', {
          data: {
            name: 'Secure Cookie User',
            email: 'secure-cookie@example.com',
            password: 'SecurePass123!',
          },
        })
        expect(response.status()).toBe(200)
        const cookies = setCookieValues(response)
        expect(cookies.some((c) => /;\s*secure/i.test(c))).toBe(true)
      })

      // ─── Loopback posture: Secure absent ───
      await resetAuthUsers()
      await startServerWithSchema({
        name: 'secure-cookie-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
      })

      await test.step('API-SECURITY-SECURE-COOKIE-002: loopback session cookie omits Secure', async () => {
        const response = await request.post('/api/auth/sign-up/email', {
          data: {
            name: 'Loopback Cookie User',
            email: 'loopback-cookie@example.com',
            password: 'SecurePass123!',
          },
        })
        expect(response.status()).toBe(200)
        const cookies = setCookieValues(response)
        expect(cookies.some((c) => /;\s*secure/i.test(c))).toBe(false)
      })

      // story: API-SECURITY-SECURE-COOKIE-REGRESSION-2 — the posture flags and the startup
      // warnings, each boot read through its own output slice
      {
        const app = {
          name: 'posture-flags-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] as const },
        }
        const signUpCookies = async (email: string) => {
          const response = await request.post('/api/auth/sign-up/email', {
            data: { name: 'Posture Visitor', email, password: 'SecurePass123!' },
          })
          expect(response.status()).toBe(200)
          return setCookieValues(response)
        }

        await test.step('API-SECURITY-SECURE-COOKIE-REGRESSION-2: posture flags are value-keyed and the startup warnings follow the public origin — API-SECURITY-SECURE-COOKIE-003: no BASE_URL on a public bind stays Secure and warns once', async () => {
          const before = serverOutput().length
          await startServerWithSchema(app, {
            env: { SOVRIUM_BIND_HOST: '0.0.0.0' },
            freshDatabase: true,
          })
          const cookies = await signUpCookies('regression-container@example.com')
          expect(cookies.some((c) => /;\s*secure/i.test(c))).toBe(true)
          expect(warningLinesNaming(serverOutput().slice(before), 'BASE_URL')).toHaveLength(1)
        })

        await test.step('API-SECURITY-SECURE-COOKIE-004: the insecure warning fires behind a proxy on a loopback bind', async () => {
          const before = serverOutput().length
          await startServerWithSchema(app, {
            env: { BASE_URL: APP_ORIGIN, SOVRIUM_ALLOW_INSECURE: '1' },
          })
          const cookies = await signUpCookies('regression-proxied@example.com')
          expect(cookies.some((c) => /;\s*secure/i.test(c))).toBe(false)
          expect(
            warningLinesNaming(serverOutput().slice(before), 'SOVRIUM_ALLOW_INSECURE')
          ).toHaveLength(1)
        })

        await test.step('API-SECURITY-SECURE-COOKIE-005: 0, false and no refuse to start', async () => {
          for (const value of ['0', 'false', 'no']) {
            const refusal = await bootRefusal(
              startServerWithSchema(app, {
                env: { BASE_URL: APP_ORIGIN, SOVRIUM_ALLOW_INSECURE: value },
              })
            )
            expectFlagRefusal(refusal, 'SOVRIUM_ALLOW_INSECURE', value)
          }
        })

        await test.step('API-SECURITY-SECURE-COOKIE-006: an unrecognised value refuses, 1 and TRUE relax', async () => {
          const refusal = await bootRefusal(
            startServerWithSchema(app, {
              env: { BASE_URL: APP_ORIGIN, SOVRIUM_ALLOW_INSECURE: 'yes' },
            })
          )
          expectFlagRefusal(refusal, 'SOVRIUM_ALLOW_INSECURE', 'yes')
          for (const [index, value] of ['1', 'TRUE'].entries()) {
            // Re-boot: each value of the loop is read at boot
            await startServerWithSchema(app, {
              env: { BASE_URL: APP_ORIGIN, SOVRIUM_ALLOW_INSECURE: value },
            })
            const cookies = await signUpCookies(`regression-relaxed-${index}@example.com`)
            expect(cookies.some((c) => /;\s*secure/i.test(c))).toBe(false)
          }
        })

        await test.step('API-SECURITY-SECURE-COOKIE-007: a short AUTH_SECRET starts with one warning, a strong one with none', async () => {
          const before = serverOutput().length
          await startServerWithSchema(app, { env: { AUTH_SECRET: 'fournil-2026-pain' } })
          expect(
            (await signUpCookies('regression-short-secret@example.com')).length
          ).toBeGreaterThan(0)
          const warnings = warningLinesNaming(serverOutput().slice(before), 'AUTH_SECRET')
          expect(warnings).toHaveLength(1)
          expect(warnings[0]).toContain('sovrium secret generate auth')
          expect(warnings[0]).toContain('0.54.0')
          expect(warnings[0]).not.toContain('fournil-2026-pain')
          const strong = serverOutput().length
          await startServerWithSchema(app, {
            env: { AUTH_SECRET: 'c2f9a7d4e8b1f06a3d5c7e9b2a4f6d8c0e1b3a5d7f9c2e4a' },
          })
          expect(warningLinesNaming(serverOutput().slice(strong), 'AUTH_SECRET')).toHaveLength(0)
        })
      }
    }
  )
})
