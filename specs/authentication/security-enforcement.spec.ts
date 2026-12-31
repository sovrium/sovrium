/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { generateSync } from 'otplib'
import { test, expect } from '@/specs/fixtures'
import type { MailpitHelper } from '@/specs/fixtures/email'
import type { APIRequestContext, APIResponse } from '@playwright/test'

/** Mails this test's mailbox holds for one recipient. */
const countMailsTo = async (mailpit: MailpitHelper, address: string): Promise<number> =>
  (await mailpit.getEmails()).filter((e) => e.To.some((to) => to.Address === address)).length

/**
 * Exactly `count` mails reached `address`: the allowed ones arrived, and a
 * refused request added none within the settle delay a sent mail would need.
 */
const expectExactlyMailsTo = async (
  mailpit: MailpitHelper,
  address: string,
  count: number
): Promise<void> => {
  await expect
    .poll(() => countMailsTo(mailpit, address), { timeout: 30_000 })
    .toBeGreaterThanOrEqual(count)
  await new Promise((resolve) => setTimeout(resolve, 2000))
  expect(await countMailsTo(mailpit, address)).toBe(count)
}

/** A rate-limit refusal: 429 with a positive Retry-After. */
const expectThrottled = async (response: APIResponse): Promise<void> => {
  expect(response.status()).toBe(429)
  const retryAfter = response.headers()['retry-after']
  expect(retryAfter).toBeDefined()
  expect(parseInt(retryAfter!)).toBeGreaterThan(0)
}

/** No session is attached to the caller. */
const expectSignedOut = async (request: APIRequestContext): Promise<void> => {
  const session = await request.get('/api/auth/get-session')
  const body = session.status() === 200 ? await session.json() : null
  expect(body?.user ?? null).toBeNull()
}

/** A code of the same length that differs from `code` in its last digit. */
const wrongCode = (code: string): string =>
  `${code.slice(0, -1)}${(Number(code.slice(-1)) + 1) % 10}`

/** Enroll and confirm an authenticator app for the signed-in caller; returns its secret. */
const enrollAuthenticator = async (
  request: APIRequestContext,
  password: string
): Promise<string> => {
  const enabled = await request.post('/api/auth/two-factor/enable', { data: { password } })
  expect(enabled.status()).toBe(200)
  const secret = ((await enabled.json()).totpURI as string).match(/secret=([A-Z2-7]+)/)?.[1]
  expect(secret).toBeDefined()
  const confirmed = await request.post('/api/auth/two-factor/verify-totp', {
    data: { code: generateSync({ secret: secret! }) },
  })
  expect(confirmed.status()).toBe(200)
  return secret!
}

/** An app with email one-time codes on, the code-guess criteria's config. */
const OTP_APP = {
  name: 'test-app',
  auth: {
    strategies: [{ type: 'emailAndPassword' as const }],
    emailTemplates: {
      emailOtp: { subject: 'Your sign-in code', text: 'Your code is $otp' },
    },
  },
}

/** The six-digit code of the latest one-time-code mail sent to `address`. */
const readMailedCode = async (mailpit: MailpitHelper, address: string): Promise<string> => {
  const mail = await mailpit.waitForEmail((e) => e.To[0]?.Address === address)
  const code = (mail.Text || mail.HTML).match(/\b(\d{6})\b/)?.[1]
  expect(code).toBeDefined()
  return code!
}

/** The token of the magic link mailed to `address`. */
const readMailedMagicLinkToken = async (
  mailpit: MailpitHelper,
  address: string
): Promise<string> => {
  const mail = await mailpit.waitForEmail((e) => e.To[0]?.Address === address)
  const token = (mail.HTML || mail.Text).match(/token=([^"&\s]+)/)?.[1]
  expect(token).toBeDefined()
  return token!
}

/**
 * E2E Tests for Authentication Security Enforcement
 *
 * Tests: 30 @spec + 1 @regression
 *
 * Test Organization:
 * 1. @spec tests - One per acceptance criterion - Exhaustive coverage
 * 2. @regression test - ONE workflow walking every criterion as a step
 *
 * Three related security areas are validated:
 * - Rate Limiting: 429 on sign-in/sign-up/password-reset abuse, Retry-After header,
 *   IP-based bucketing, and window expiration — and on every endpoint that sends
 *   mail, where the request past the budget must also send nothing.
 * - Guessing budgets: an authenticator challenge, a mailed one-time code and a
 *   magic-link token each stop working after their attempt budget or first use.
 * - Disabled Authentication: When no auth config is supplied, all auth endpoints
 *   are absent (404); when auth IS configured, admin endpoints require a session (401).
 *
 * Each @spec test runs in an isolated environment with its own server process and
 * database, so rate limiting in one test does not affect other tests.
 */

test.describe('US-AUTH-SECURITY-ENFORCEMENT: Authentication Security Enforcement', () => {
  // ============================================================================
  // @spec tests - EXHAUSTIVE coverage (one test per acceptance criterion)
  // ============================================================================

  test(
    'API-AUTH-RATE-001: should return 429 after exceeding sign-in rate limit',
    { tag: ['@spec', '@domain:auth'] },
    async ({ request, startServerWithSchema, signUp }) => {
      // GIVEN: Application with default rate limiting enabled
      await startServerWithSchema({
        name: 'test-app',
        auth: {
          strategies: [{ type: 'emailAndPassword' }],
        },
      })

      // Create a user to attempt sign-in against
      await signUp({ email: 'user@example.com', password: 'TestPassword123!', name: 'Test User' })

      // WHEN: User exceeds default sign-in rate limit with wrong password
      // Note: Test assumes default limit is 20 attempts per 60 seconds
      for (let i = 0; i < 20; i++) {
        await request.post('/api/auth/sign-in/email', {
          data: { email: 'user@example.com', password: 'WrongPassword' },
        })
      }

      // THEN: 21st attempt returns 429 Too Many Requests
      const response = await request.post('/api/auth/sign-in/email', {
        data: { email: 'user@example.com', password: 'WrongPassword' },
      })

      expect(response.status()).toBe(429)

      const data = await response.json()
      expect(data).toHaveProperty('success')
      expect(data).toHaveProperty('message')
      expect(data).toHaveProperty('code')
      expect(data.message).toContain('Too many requests')
    }
  )

  test(
    'API-AUTH-RATE-002: should reset sign-in rate limit after window expires',
    { tag: ['@spec', '@domain:auth'] },
    async ({ request, startServerWithSchema, signUp }) => {
      // This test waits 60+ seconds for rate limit window to expire
      test.slow()

      // GIVEN: Application with configurable rate limiting window (5 seconds for fast test execution)
      await startServerWithSchema(
        {
          name: 'test-app',
          auth: {
            strategies: [{ type: 'emailAndPassword' }],
          },
        },
        { rateLimitWindowSeconds: 5 }
      )

      await signUp({ email: 'user@example.com', password: 'TestPassword123!', name: 'Test User' })

      // WHEN: User hits default rate limit (assumes 20 attempts)
      for (let i = 0; i < 20; i++) {
        await request.post('/api/auth/sign-in/email', {
          data: { email: 'user@example.com', password: 'WrongPassword' },
        })
      }

      // Verify rate limit is hit
      const blockedResponse = await request.post('/api/auth/sign-in/email', {
        data: { email: 'user@example.com', password: 'WrongPassword' },
      })
      expect(blockedResponse.status()).toBe(429)

      // THEN: Wait for window to expire (5 seconds configured in fixtures + 1 second buffer)
      await new Promise((resolve) => setTimeout(resolve, 6000))

      const response = await request.post('/api/auth/sign-in/email', {
        data: { email: 'user@example.com', password: 'TestPassword123!' },
      })

      // Should succeed after rate limit window expires
      expect(response.status()).toBe(200)
    }
  )

  test(
    'API-AUTH-RATE-003: should return 429 after exceeding password reset rate limit',
    { tag: ['@spec', '@domain:auth'] },
    async ({ request, startServerWithSchema, signUp }) => {
      // GIVEN: Application with default password reset rate limiting
      await startServerWithSchema({
        name: 'test-app',
        auth: {
          strategies: [{ type: 'emailAndPassword' }],
        },
      })

      await signUp({ email: 'user@example.com', password: 'TestPassword123!', name: 'Test User' })

      // WHEN: User exceeds default password reset rate limit
      // Note: Test assumes default limit is 10 attempts per 60 seconds.
      // Every request names its own address, so only the per-client row can
      // refuse it: one address has its own budget of five, whatever the client.
      for (let i = 0; i < 10; i++) {
        await request.post('/api/auth/request-password-reset', {
          data: { email: `reset-003-${i}@example.com` },
        })
      }

      // THEN: 11th attempt returns 429 Too Many Requests
      const response = await request.post('/api/auth/request-password-reset', {
        data: { email: 'reset-003-probe@example.com' },
      })

      expect(response.status()).toBe(429)

      const data = await response.json()
      expect(data).toHaveProperty('success')
      expect(data).toHaveProperty('message')
      expect(data).toHaveProperty('code')
      expect(data.message).toContain('Too many requests')
    }
  )

  test(
    'API-AUTH-RATE-004: should return 429 after exceeding sign-up rate limit',
    { tag: ['@spec', '@domain:auth'] },
    async ({ request, startServerWithSchema }) => {
      // GIVEN: Application with default sign-up rate limiting
      await startServerWithSchema({
        name: 'test-app',
        auth: {
          strategies: [{ type: 'emailAndPassword' }],
        },
      })

      // WHEN: User exceeds default sign-up rate limit
      // Note: Test assumes default limit is 20 attempts per 60 seconds
      for (let i = 0; i < 20; i++) {
        await request.post('/api/auth/sign-up/email', {
          data: {
            email: `user${i}@example.com`,
            password: 'TestPassword123!',
            name: `User ${i}`,
          },
        })
      }

      // THEN: 21st attempt returns 429 Too Many Requests
      const response = await request.post('/api/auth/sign-up/email', {
        data: {
          email: 'user6@example.com',
          password: 'TestPassword123!',
          name: 'User 6',
        },
      })

      expect(response.status()).toBe(429)

      const data = await response.json()
      expect(data).toHaveProperty('success')
      expect(data).toHaveProperty('message')
      expect(data).toHaveProperty('code')
      expect(data.message).toContain('Too many requests')
    }
  )

  test(
    'API-AUTH-RATE-005: should include Retry-After header in 429 response',
    { tag: ['@spec', '@domain:auth'] },
    async ({ request, startServerWithSchema, signUp }) => {
      // GIVEN: Application with default rate limiting
      await startServerWithSchema({
        name: 'test-app',
        auth: {
          strategies: [{ type: 'emailAndPassword' }],
        },
      })

      await signUp({ email: 'user@example.com', password: 'TestPassword123!', name: 'Test User' })

      // WHEN: User exceeds default rate limit
      // Note: Test assumes default limit is 20 attempts per 60 seconds
      for (let i = 0; i < 20; i++) {
        await request.post('/api/auth/sign-in/email', {
          data: { email: 'user@example.com', password: 'WrongPassword' },
        })
      }

      const response = await request.post('/api/auth/sign-in/email', {
        data: { email: 'user@example.com', password: 'WrongPassword' },
      })

      // THEN: Response includes Retry-After header
      expect(response.status()).toBe(429)

      const retryAfter = response.headers()['retry-after']
      expect(retryAfter).toBeDefined()
      expect(parseInt(retryAfter!)).toBeGreaterThan(0)
    }
  )

  test(
    'API-AUTH-RATE-006: should rate limit by IP address, not by user',
    { tag: ['@spec', '@domain:auth'] },
    async ({ request, startServerWithSchema, signUp }) => {
      // GIVEN: Application with default IP-based rate limiting
      await startServerWithSchema({
        name: 'test-app',
        auth: {
          strategies: [{ type: 'emailAndPassword' }],
        },
      })

      await signUp({
        email: 'user1@example.com',
        password: 'TestPassword123!',
        name: 'Test User 1',
      })
      await signUp({
        email: 'user2@example.com',
        password: 'TestPassword123!',
        name: 'Test User 2',
      })

      // WHEN: Same IP attempts sign-in for different users
      // Note: Test assumes default limit is 20 attempts per 60 seconds per IP
      for (let i = 0; i < 10; i++) {
        await request.post('/api/auth/sign-in/email', {
          data: { email: 'user1@example.com', password: 'WrongPassword' },
        })
      }

      // Continue with different user from same IP
      for (let i = 0; i < 10; i++) {
        await request.post('/api/auth/sign-in/email', {
          data: { email: 'user2@example.com', password: 'WrongPassword' },
        })
      }

      // THEN: Rate limit is enforced across all users from same IP (21st attempt)
      const response = await request.post('/api/auth/sign-in/email', {
        data: { email: 'user2@example.com', password: 'WrongPassword' },
      })

      expect(response.status()).toBe(429)
    }
  )

  test(
    'API-AUTH-RATE-007: rotating a forwarding header must not mint a fresh sign-in bucket when no proxy is trusted',
    { tag: ['@spec', '@domain:auth'] },
    async ({ request, startServerWithSchema, signUp }) => {
      // GIVEN: the zero-config posture — TRUSTED_PROXY_HOPS is unset, so the
      // app is not behind a declared proxy and NO forwarding header may be
      // believed. The rate-limit key must come from the transport peer.
      await startServerWithSchema(
        {
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
        },
        { rateLimitWindowSeconds: 60 }
      )

      await signUp({ email: 'user@example.com', password: 'TestPassword123!', name: 'Test User' })

      // WHEN: one caller brute-forces the same account, presenting a different
      // forged forwarding address on every single attempt
      for (let i = 0; i < 20; i++) {
        await request.post('/api/auth/sign-in/email', {
          data: { email: 'user@example.com', password: 'WrongPassword' },
          headers: { 'X-Forwarded-For': `203.0.113.${i + 1}` },
        })
      }

      // THEN: the 21st attempt is still limited. All 21 requests shared one
      // bucket because the forged header was never trusted — a resolver that
      // keys on a caller-supplied address would return 200/401 here forever.
      const response = await request.post('/api/auth/sign-in/email', {
        data: { email: 'user@example.com', password: 'WrongPassword' },
        headers: { 'X-Forwarded-For': '203.0.113.254' },
      })

      expect(response.status()).toBe(429)
    }
  )

  test(
    'API-AUTH-RATE-008: with one trusted hop, buckets follow the proxy-appended address (read right-to-left)',
    { tag: ['@spec', '@domain:auth'] },
    async ({ request, startServerWithSchema, signUp }) => {
      // GIVEN: a deployment that declares exactly one trusted proxy in front.
      // Password reset (budget 10, no bcrypt) exercises the same limiter as
      // sign-in without paying for 20 password hashes per phase.
      await startServerWithSchema(
        {
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
        },
        { rateLimitWindowSeconds: 60, env: { TRUSTED_PROXY_HOPS: '1' } }
      )

      await signUp({ email: 'user@example.com', password: 'TestPassword123!', name: 'Test User' })

      // WHEN: a client behind that proxy spends its whole budget
      // Every request names its own address, so only the per-client row can
      // refuse it: one address has its own budget of five, whatever the client.
      for (let i = 0; i < 10; i++) {
        await request.post('/api/auth/request-password-reset', {
          data: { email: `reset-1-${i}@example.com` },
          headers: { 'X-Forwarded-For': '198.51.100.15' },
        })
      }

      // THEN: it is limited — this also proves the window is still open, which
      // is what makes the next assertion meaningful rather than vacuous.
      const exhausted = await request.post('/api/auth/request-password-reset', {
        data: { email: 'reset-probe-1@example.com' },
        headers: { 'X-Forwarded-For': '198.51.100.15' },
      })
      expect(exhausted.status()).toBe(429)

      // THEN: a DIFFERENT client behind the same proxy is untouched. Two real
      // users must not share one bucket just because they share a proxy.
      const otherClient = await request.post('/api/auth/request-password-reset', {
        data: { email: 'reset-probe-2@example.com' },
        headers: { 'X-Forwarded-For': '198.51.100.16' },
      })
      expect(otherClient.status()).not.toBe(429)

      // WHEN: a caller forges a forwarding chain and rotates the forged entry,
      // while the trailing entry — the one this deployment's own proxy would
      // have appended — stays constant.
      for (let i = 0; i < 10; i++) {
        await request.post('/api/auth/request-password-reset', {
          data: { email: `reset-2-${i}@example.com` },
          headers: { 'X-Forwarded-For': `203.0.113.${i + 1}, 198.51.100.12` },
        })
      }

      // THEN: still one bucket, so still limited. This is the assertion that
      // fails if the chain is read left-to-right: the leftmost entry is
      // attacker-controlled and rotating it would mint a bucket per request.
      const forgedChain = await request.post('/api/auth/request-password-reset', {
        data: { email: 'reset-probe-3@example.com' },
        headers: { 'X-Forwarded-For': '203.0.113.99, 198.51.100.12' },
      })
      expect(forgedChain.status()).toBe(429)
    }
  )

  test(
    'API-AUTH-RATE-010: with one trusted hop, a rotating X-Real-IP cannot mint a fresh bucket behind a fixed forwarding chain',
    { tag: ['@spec', '@domain:auth'] },
    async ({ request, startServerWithSchema, signUp }) => {
      // GIVEN: The documented Caddy deployment — one trusted reverse proxy in
      // front, so `TRUSTED_PROXY_HOPS=1`. Caddy appends the peer address to
      // `X-Forwarded-For`; that appended entry is the ONE value an attacker
      // cannot choose, which is exactly why the hop-counted read of the chain
      // (asserted by RATE-008 above) is the signal the server reads.
      //
      // Beside that chain, `X-Real-IP` is not read: a single-value header is
      // the client's address only when `TRUSTED_CLIENT_IP_HEADER` names it
      // (DEC-1471), so a changing `X-Real-IP` next to a fixed chain keeps one
      // budget.
      //
      // Password reset (budget 10, no bcrypt) exercises the same limiter as
      // sign-in for a tenth of the CPU — the choice RATE-008 already made.
      await startServerWithSchema(
        {
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
        },
        { rateLimitWindowSeconds: 60, env: { TRUSTED_PROXY_HOPS: '1' } }
      )

      await signUp({ email: 'user@example.com', password: 'TestPassword123!', name: 'Test User' })

      // AND: The budget is genuinely 10 and the window genuinely open — the
      // POSITIVE CONTROL, spent against a client that sends only the chain.
      // Without it, a 429 below could come from an unrelated global limiter and
      // a non-429 from a window that had already rolled. Every request names
      // its own address, so only the per-client row can refuse it: one address
      // has its own budget of five, whatever the client.
      for (let i = 0; i < 10; i++) {
        await request.post('/api/auth/request-password-reset', {
          data: { email: `reset-010-control-${i}@example.com` },
          headers: { 'X-Forwarded-For': '198.51.100.10' },
        })
      }
      const controlExhausted = await request.post('/api/auth/request-password-reset', {
        data: { email: 'reset-010-control-probe@example.com' },
        headers: { 'X-Forwarded-For': '198.51.100.10' },
      })
      expect(controlExhausted.status()).toBe(429)

      // WHEN: One client — a single real caller behind the proxy, so the
      // proxy-appended chain entry never changes — rotates a self-supplied
      // `X-Real-IP` on every request. This is the header shape of a request
      // that reaches the origin through the documented deployment while adding
      // a header the proxy did not set. Again one address per request.
      for (let i = 0; i < 10; i++) {
        await request.post('/api/auth/request-password-reset', {
          data: { email: `reset-010-rotated-${i}@example.com` },
          headers: {
            'X-Forwarded-For': '198.51.100.20',
            'X-Real-IP': `203.0.113.${i + 1}`,
          },
        })
      }

      // THEN: The 11th is limited. Eleven requests from one client behind one
      // proxy must share one bucket no matter what extra headers they carry.
      //
      // This assertion does not demand that the chain specifically wins: it holds under any
      // resolution that is STABLE across the rotation — keying on the hop-counted chain entry, on
      // the socket peer, or on the constant fallback all exhaust the budget here. It fails only
      // where each rotated `X-Real-IP` mints a fresh bucket.
      const rotated = await request.post('/api/auth/request-password-reset', {
        data: { email: 'reset-010-rotated-probe@example.com' },
        headers: {
          'X-Forwarded-For': '198.51.100.20',
          'X-Real-IP': '203.0.113.99',
        },
      })
      expect(rotated.status()).toBe(429)
    }
  )

  test(
    'API-AUTH-RATE-009: password-reset limit holds when the forwarding header is forged',
    { tag: ['@spec', '@domain:auth'] },
    async ({ request, startServerWithSchema, signUp }) => {
      // GIVEN: the zero-config posture again (no trusted proxy declared)
      await startServerWithSchema(
        {
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
        },
        { rateLimitWindowSeconds: 60 }
      )

      await signUp({ email: 'user@example.com', password: 'TestPassword123!', name: 'Test User' })

      // WHEN: an enumeration attempt rotates its forwarding address each time.
      // Every request names its own address, so only the per-client row can
      // refuse it: one address has its own budget of five, whatever the client.
      for (let i = 0; i < 10; i++) {
        await request.post('/api/auth/request-password-reset', {
          data: { email: `reset-009-${i}@example.com` },
          headers: { 'X-Forwarded-For': `203.0.113.${i + 1}` },
        })
      }

      // THEN: the 11th is refused — the reset limit is not escapable either
      const response = await request.post('/api/auth/request-password-reset', {
        data: { email: 'reset-009-probe@example.com' },
        headers: { 'X-Forwarded-For': '203.0.113.254' },
      })

      expect(response.status()).toBe(429)
    }
  )

  // --------------------------------------------------------------------------
  // Every endpoint that SENDS MAIL is limited per client address. Each spec
  // first proves the endpoint really mails (every request inside the budget
  // answers 200 and its mail arrives), so a 200 on the request past the budget
  // can only mean the cap is missing. The window is pinned to 60 s so a slow
  // SMTP hand-off cannot let the window roll over mid-test.
  // --------------------------------------------------------------------------

  test(
    'API-AUTH-RATE-011: magic-link requests are capped at 5 per window per address, and the 6th sends no mail',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema, mailpit }) => {
      // GIVEN: magic-link sign-in enabled, and a victim address the caller does not own
      await startServerWithSchema(
        {
          name: 'test-app',
          auth: { strategies: [{ type: 'magicLink' }, { type: 'emailAndPassword' }] },
        },
        { rateLimitWindowSeconds: 60 }
      )
      const victim = mailpit.email('magic-victim')

      // WHEN: one client requests a sign-in link for the victim five times
      for (let i = 0; i < 5; i++) {
        const sent = await page.request.post('/api/auth/sign-in/magic-link', {
          data: { email: victim },
        })
        expect(sent.status()).toBe(200)
      }

      // THEN: the 6th request is refused with 429 and a Retry-After hint
      const refused = await page.request.post('/api/auth/sign-in/magic-link', {
        data: { email: victim },
      })
      await expectThrottled(refused)

      // AND: the victim received exactly the five allowed mails
      await expectExactlyMailsTo(mailpit, victim, 5)
    }
  )

  test(
    'API-AUTH-RATE-012: email one-time-code requests are capped at 3 per window per address, and the 4th sends no code',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema, signUp, signOut, mailpit }) => {
      // GIVEN: email one-time codes enabled, and a registered account
      await startServerWithSchema(
        {
          name: 'test-app',
          auth: {
            strategies: [{ type: 'emailAndPassword' }],
            emailTemplates: {
              emailOtp: { subject: 'Your sign-in code', text: 'Your code is $otp' },
            },
          },
        },
        { rateLimitWindowSeconds: 60 }
      )
      const victim = mailpit.email('otp-victim')
      await signUp({ email: victim, password: 'TestPassword123!', name: 'Otp Victim' })
      await signOut()

      // WHEN: an anonymous client asks for a sign-in code for that account three times
      for (let i = 0; i < 3; i++) {
        const sent = await page.request.post('/api/auth/email-otp/send-verification-otp', {
          data: { email: victim, type: 'sign-in' },
        })
        expect(sent.status()).toBe(200)
      }

      // THEN: the 4th request is refused with 429 and a Retry-After hint
      const refused = await page.request.post('/api/auth/email-otp/send-verification-otp', {
        data: { email: victim, type: 'sign-in' },
      })
      await expectThrottled(refused)

      // AND: the account received exactly three codes
      await expectExactlyMailsTo(mailpit, victim, 3)
    }
  )

  test(
    'API-AUTH-RATE-013: password-reset codes requested through the legacy one-time-code route are capped at 3 per window per address',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema, signUp, signOut, mailpit }) => {
      // GIVEN: email one-time codes enabled, and a registered account
      await startServerWithSchema(
        {
          name: 'test-app',
          auth: {
            strategies: [{ type: 'emailAndPassword' }],
            emailTemplates: {
              emailOtp: { subject: 'Your reset code', text: 'Your code is $otp' },
            },
          },
        },
        { rateLimitWindowSeconds: 60 }
      )
      const victim = mailpit.email('legacy-reset-victim')
      await signUp({ email: victim, password: 'TestPassword123!', name: 'Reset Victim' })
      await signOut()

      // WHEN: an anonymous client requests a reset code for that account three times
      for (let i = 0; i < 3; i++) {
        const sent = await page.request.post('/api/auth/forget-password/email-otp', {
          data: { email: victim },
        })
        expect(sent.status()).toBe(200)
      }

      // THEN: the 4th request is refused with 429 and a Retry-After hint
      const refused = await page.request.post('/api/auth/forget-password/email-otp', {
        data: { email: victim },
      })
      await expectThrottled(refused)

      // AND: the account received exactly three codes
      await expectExactlyMailsTo(mailpit, victim, 3)
    }
  )

  test(
    'API-AUTH-RATE-014: verification-mail resends are capped at 3 per window per address, and the 4th sends no mail',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema, signUp, signOut, mailpit }) => {
      // GIVEN: email/password auth, and a registered account whose address is not yet verified
      await startServerWithSchema(
        {
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
        },
        { rateLimitWindowSeconds: 60 }
      )
      const victim = mailpit.email('verify-victim')
      await signUp({ email: victim, password: 'TestPassword123!', name: 'Verify Victim' })
      await signOut()

      // WHEN: an anonymous client asks for the verification mail to be resent three times
      for (let i = 0; i < 3; i++) {
        const sent = await page.request.post('/api/auth/send-verification-email', {
          data: { email: victim },
        })
        expect(sent.status()).toBe(200)
      }

      // THEN: the 4th request is refused with 429 and a Retry-After hint
      const refused = await page.request.post('/api/auth/send-verification-email', {
        data: { email: victim },
      })
      await expectThrottled(refused)

      // AND: the account received exactly three verification mails
      await expectExactlyMailsTo(mailpit, victim, 3)
    }
  )

  test(
    'API-AUTH-RATE-015: email-change requests are capped at 3 per window per address, so a signed-in account cannot mail an arbitrary address repeatedly',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema, signUp, mailpit }) => {
      // GIVEN: a signed-in account, and a target address belonging to someone else
      await startServerWithSchema(
        {
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
        },
        { rateLimitWindowSeconds: 60 }
      )
      await signUp({
        email: mailpit.email('change-attacker'),
        password: 'TestPassword123!',
        name: 'Change Attacker',
      })
      const target = mailpit.email('change-target')

      // WHEN: the account asks three times to move its address to the target
      for (let i = 0; i < 3; i++) {
        const sent = await page.request.post('/api/auth/change-email', {
          data: { newEmail: target },
        })
        expect(sent.status()).toBe(200)
      }

      // THEN: the 4th request is refused with 429 and a Retry-After hint
      const refused = await page.request.post('/api/auth/change-email', {
        data: { newEmail: target },
      })
      await expectThrottled(refused)

      // AND: the target address received exactly three mails
      await expectExactlyMailsTo(mailpit, target, 3)
    }
  )

  test(
    'API-AUTH-RATE-016: password-reset codes are capped at 3 per window per address, and the 4th sends no code',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema, signUp, signOut, mailpit }) => {
      // GIVEN: email one-time codes enabled, and a registered account
      await startServerWithSchema(
        {
          name: 'test-app',
          auth: {
            strategies: [{ type: 'emailAndPassword' }],
            emailTemplates: {
              emailOtp: { subject: 'Your reset code', text: 'Your code is $otp' },
            },
          },
        },
        { rateLimitWindowSeconds: 60 }
      )
      const victim = mailpit.email('reset-code-victim')
      await signUp({ email: victim, password: 'TestPassword123!', name: 'Reset Victim' })
      await signOut()

      // WHEN: an anonymous client requests a reset code for that account three times
      for (let i = 0; i < 3; i++) {
        const sent = await page.request.post('/api/auth/email-otp/request-password-reset', {
          data: { email: victim },
        })
        expect(sent.status()).toBe(200)
      }

      // THEN: the 4th request is refused with 429 and a Retry-After hint
      const refused = await page.request.post('/api/auth/email-otp/request-password-reset', {
        data: { email: victim },
      })
      await expectThrottled(refused)

      // AND: the account received exactly three codes
      await expectExactlyMailsTo(mailpit, victim, 3)
    }
  )

  test(
    'API-AUTH-RATE-020: invitations are capped at 10 per window per address, and the 11th sends no mail',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema, signIn, mailpit }) => {
      // GIVEN: a signed-in account allowed to invite people by address
      await startServerWithSchema(
        {
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
        },
        {
          rateLimitWindowSeconds: 60,
          adminBootstrap: {
            email: 'admin@example.com',
            password: 'AdminPass123!',
            name: 'Admin User',
          },
        }
      )
      await signIn({ email: 'admin@example.com', password: 'AdminPass123!' })
      const invitees = Array.from({ length: 10 }, (_, i) => mailpit.email(`invitee-${i}`))
      const eleventh = mailpit.email('invitee-10')

      // WHEN: the account sends ten invitations, each to a different address.
      // They are paced so the admin plane's separate per-second ceiling never
      // binds: the refusal measured below must be the invitation budget's.
      for (const [i, email] of invitees.entries()) {
        const sent = await page.request.post('/api/auth/admin/invite-user', {
          data: { email, name: `Invitee ${i}`, role: 'member' },
        })
        expect(sent.status()).toBe(200)
        await page.waitForTimeout(150)
      }

      // THEN: the 11th invitation is refused with 429 and a Retry-After hint
      const refused = await page.request.post('/api/auth/admin/invite-user', {
        data: { email: eleventh, name: 'Invitee 10', role: 'member' },
      })
      await expectThrottled(refused)

      // AND: each of the ten invitees received one mail, and the eleventh none
      await expect
        .poll(() => Promise.all(invitees.map((email) => countMailsTo(mailpit, email))), {
          timeout: 30_000,
        })
        .toEqual(invitees.map(() => 1))
      await expectExactlyMailsTo(mailpit, eleventh, 0)
    }
  )

  // --------------------------------------------------------------------------
  // Guessing a second factor or a mailed code does not scale: each challenge
  // carries its own attempt budget, and a mailed link works once.
  // --------------------------------------------------------------------------

  test(
    'API-AUTH-RATE-017: after 5 wrong authenticator codes the sign-in challenge is cancelled, so even the right code is refused',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema, signUp, signOut }) => {
      // GIVEN: an account with an authenticator app enrolled and confirmed
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }], twoFactor: { issuer: 'Test App' } },
      })
      await signUp({
        email: 'totp-owner@example.com',
        password: 'TestPassword123!',
        name: 'Totp Owner',
      })
      const secret = await enrollAuthenticator(page.request, 'TestPassword123!')
      await signOut()

      // WHEN: the password is right, so a second-factor challenge opens…
      const challenge = await page.request.post('/api/auth/sign-in/email', {
        data: { email: 'totp-owner@example.com', password: 'TestPassword123!' },
      })
      expect(challenge.status()).toBe(200)
      expect((await challenge.json()).twoFactorRedirect).toBe(true)

      // …and five wrong codes are tried against it
      for (let i = 0; i < 5; i++) {
        const wrong = await page.request.post('/api/auth/two-factor/verify-totp', {
          data: { code: wrongCode(generateSync({ secret })) },
        })
        expect(wrong.ok()).toBe(false)
      }

      // THEN: the right code no longer opens a session
      const right = await page.request.post('/api/auth/two-factor/verify-totp', {
        data: { code: generateSync({ secret }) },
      })
      expect(right.ok()).toBe(false)
      expect((await right.json()).code).toBe('TOO_MANY_ATTEMPTS_REQUEST_NEW_CODE')
      await expectSignedOut(page.request)
    }
  )

  test(
    'API-AUTH-RATE-018: after 3 wrong one-time codes the mailed code is spent, so even the right code is refused',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema, signUp, signOut, mailpit }) => {
      // GIVEN: email one-time codes enabled, and a code mailed to a registered account
      await startServerWithSchema({
        name: 'test-app',
        auth: {
          strategies: [{ type: 'emailAndPassword' }],
          emailTemplates: {
            emailOtp: { subject: 'Your sign-in code', text: 'Your code is $otp' },
          },
        },
      })
      const owner = mailpit.email('otp-owner')
      await signUp({ email: owner, password: 'TestPassword123!', name: 'Otp Owner' })
      await signOut()
      const sent = await page.request.post('/api/auth/email-otp/send-verification-otp', {
        data: { email: owner, type: 'sign-in' },
      })
      expect(sent.status()).toBe(200)
      const otp = await readMailedCode(mailpit, owner)

      // WHEN: three wrong codes are tried
      for (let i = 0; i < 3; i++) {
        const wrong = await page.request.post('/api/auth/sign-in/email-otp', {
          data: { email: owner, otp: wrongCode(otp) },
        })
        expect(wrong.ok()).toBe(false)
      }

      // THEN: the code that was mailed no longer signs in
      const right = await page.request.post('/api/auth/sign-in/email-otp', {
        data: { email: owner, otp },
      })
      // 403 OK: Better Auth's spent one-time code (TOO_MANY_ATTEMPTS) on an anonymous sign-in, not a resource-enumeration boundary
      expect(right.status()).toBe(403)
      expect((await right.json()).code).toBe('TOO_MANY_ATTEMPTS')
      await expectSignedOut(page.request)
    }
  )

  test(
    'API-AUTH-RATE-019: a magic-link token signs in once; the second use is refused',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema, signUp, signOut, mailpit }) => {
      // GIVEN: magic-link sign-in enabled, and a link mailed to a registered account
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'magicLink' }, { type: 'emailAndPassword' }] },
      })
      const owner = mailpit.email('link-owner')
      await signUp({ email: owner, password: 'TestPassword123!', name: 'Link Owner' })
      await signOut()
      const sent = await page.request.post('/api/auth/sign-in/magic-link', {
        data: { email: owner },
      })
      expect(sent.status()).toBe(200)
      const token = await readMailedMagicLinkToken(mailpit, owner)

      // WHEN: the link is followed once — it signs in…
      const first = await page.request.get(`/api/auth/magic-link/verify?token=${token}`, {
        maxRedirects: 0,
      })
      expect(first.status()).toBe(200)
      expect((await first.json()).user.email).toBe(owner)
      await signOut()

      // …and then followed a second time
      const second = await page.request.get(`/api/auth/magic-link/verify?token=${token}`, {
        maxRedirects: 0,
      })

      // THEN: the second use opens no session
      expect(second.status()).not.toBe(200)
      if (second.status() === 302) {
        expect(second.headers()['location']).toContain('error=')
      }
      await expectSignedOut(page.request)
    }
  )

  // --------------------------------------------------------------------------
  // Budgets keyed on the TARGET address, not the caller. The per-client rows
  // above stop one client; these stop many clients (or one client spreading
  // its requests over every route) from aiming at one inbox or one account.
  // --------------------------------------------------------------------------

  test(
    'API-AUTH-RATE-021: one address receives at most 5 codes or links per window across every route that mails one, while another address is unaffected',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema, signUp, signOut, mailpit }) => {
      // GIVEN: sign-in links and email one-time codes enabled, and two registered accounts
      await startServerWithSchema(
        {
          name: 'test-app',
          auth: {
            strategies: [{ type: 'magicLink' }, { type: 'emailAndPassword' }],
            emailTemplates: {
              emailOtp: { subject: 'Your sign-in code', text: 'Your code is $otp' },
            },
          },
        },
        { rateLimitWindowSeconds: 60 }
      )
      const victim = mailpit.email('shared-budget-victim')
      const bystander = mailpit.email('shared-budget-bystander')
      await signUp({ email: victim, password: 'TestPassword123!', name: 'Budget Victim' })
      await signOut()
      await signUp({ email: bystander, password: 'TestPassword123!', name: 'Budget Bystander' })
      await signOut()

      // WHEN: one client spreads requests for the victim over two routes, each
      // request inside that route's own per-client budget: three sign-in links,
      // then two sign-in codes
      for (let i = 0; i < 3; i++) {
        const sent = await page.request.post('/api/auth/sign-in/magic-link', {
          data: { email: victim },
        })
        expect(sent.status()).toBe(200)
      }
      for (let i = 0; i < 2; i++) {
        const sent = await page.request.post('/api/auth/email-otp/send-verification-otp', {
          data: { email: victim, type: 'sign-in' },
        })
        expect(sent.status()).toBe(200)
      }

      // AND: asks a third route, whose per-client budget is untouched, for a
      // reset link to the same address written in upper case
      const refused = await page.request.post('/api/auth/request-password-reset', {
        data: { email: victim.toUpperCase() },
      })

      // THEN: the 6th request for that address is refused with 429, Retry-After
      // and the shared rate-limit envelope
      await expectThrottled(refused)
      expect(await refused.json()).toMatchObject({
        success: false,
        message: 'Too many requests. Please try again later.',
        code: 'RATE_LIMITED',
      })

      // AND: the victim received exactly the five allowed mails
      await expectExactlyMailsTo(mailpit, victim, 5)

      // AND: the same client still gets a reset link mailed to another address
      const other = await page.request.post('/api/auth/request-password-reset', {
        data: { email: bystander },
      })
      expect(other.status()).toBe(200)
      await expectExactlyMailsTo(mailpit, bystander, 1)
    }
  )

  test(
    'API-AUTH-RATE-022: after 10 failed code checks for one address, every route that checks a mailed code refuses that address before checking, even the right code, while another address still signs in',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema, signUp, signOut, mailpit }) => {
      // GIVEN: email one-time codes enabled, two registered accounts, and a
      // sign-in code mailed to the first
      await startServerWithSchema(
        {
          name: 'test-app',
          auth: {
            strategies: [{ type: 'emailAndPassword' }],
            emailTemplates: {
              emailOtp: { subject: 'Your sign-in code', text: 'Your code is $otp' },
            },
          },
        },
        { rateLimitWindowSeconds: 60 }
      )
      const owner = mailpit.email('guessed-owner')
      const other = mailpit.email('guess-bystander')
      await signUp({ email: owner, password: 'TestPassword123!', name: 'Guessed Owner' })
      await signOut()
      await signUp({ email: other, password: 'TestPassword123!', name: 'Guess Bystander' })
      await signOut()
      const firstSend = await page.request.post('/api/auth/email-otp/send-verification-otp', {
        data: { email: owner, type: 'sign-in' },
      })
      expect(firstSend.status()).toBe(200)
      const firstCode = await readMailedCode(mailpit, owner)

      // WHEN: ten wrong codes are tried for that address, spread over the four
      // routes that check a mailed code (a spent code keeps failing too, and
      // every failure counts)
      const checkRoutes: ReadonlyArray<readonly [string, Record<string, string>]> = [
        ['/api/auth/sign-in/email-otp', { email: owner, otp: wrongCode(firstCode) }],
        [
          '/api/auth/email-otp/check-verification-otp',
          { email: owner, type: 'sign-in', otp: wrongCode(firstCode) },
        ],
        ['/api/auth/email-otp/verify-email', { email: owner, otp: wrongCode(firstCode) }],
        [
          '/api/auth/email-otp/reset-password',
          { email: owner, otp: wrongCode(firstCode), password: 'BrandNewPass456!' },
        ],
      ]
      for (let i = 0; i < 10; i++) {
        const [path, data] = checkRoutes[i % checkRoutes.length]!
        const wrong = await page.request.post(path, { data })
        expect(wrong.ok(), `${path} must refuse a wrong code`).toBe(false)
        expect(wrong.status(), `attempt ${i + 1} reaches the code check`).not.toBe(429)
      }

      // AND: a fresh code is mailed to the owner
      const secondSend = await page.request.post('/api/auth/email-otp/send-verification-otp', {
        data: { email: owner, type: 'sign-in' },
      })
      expect(secondSend.status()).toBe(200)
      await expect.poll(() => countMailsTo(mailpit, owner), { timeout: 30_000 }).toBe(2)
      const freshCode = await readMailedCode(mailpit, owner)

      // THEN: the right, fresh code is refused before it is checked: 429 with
      // Retry-After and the code-attempts envelope, and no session opens
      const right = await page.request.post('/api/auth/sign-in/email-otp', {
        data: { email: owner, otp: freshCode },
      })
      await expectThrottled(right)
      expect(await right.json()).toMatchObject({
        success: false,
        message: 'Too many codes tried for this address. Please try again later.',
        code: 'TOO_MANY_CODE_ATTEMPTS',
      })
      await expectSignedOut(page.request)

      // AND: another address, from the same client, still signs in with its code
      const otherSend = await page.request.post('/api/auth/email-otp/send-verification-otp', {
        data: { email: other, type: 'sign-in' },
      })
      expect(otherSend.status()).toBe(200)
      const otherCode = await readMailedCode(mailpit, other)
      const signedIn = await page.request.post('/api/auth/sign-in/email-otp', {
        data: { email: other, otp: otherCode },
      })
      expect(signedIn.status()).toBe(200)
      const session = await page.request.get('/api/auth/get-session')
      expect((await session.json())?.user?.email).toBe(other)
    }
  )

  test(
    'API-AUTH-RATE-023: 30 simultaneous code guesses for one address let at most 10 reach the code check',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema, signUp, signOut, mailpit }) => {
      // GIVEN: email one-time codes enabled, and a sign-in code mailed to a registered account
      await startServerWithSchema(
        {
          name: 'test-app',
          auth: {
            strategies: [{ type: 'emailAndPassword' }],
            emailTemplates: {
              emailOtp: { subject: 'Your sign-in code', text: 'Your code is $otp' },
            },
          },
        },
        { rateLimitWindowSeconds: 60 }
      )
      const owner = mailpit.email('burst-owner')
      await signUp({ email: owner, password: 'TestPassword123!', name: 'Burst Owner' })
      await signOut()
      const sent = await page.request.post('/api/auth/email-otp/send-verification-otp', {
        data: { email: owner, type: 'sign-in' },
      })
      expect(sent.status()).toBe(200)
      const code = await readMailedCode(mailpit, owner)

      // WHEN: thirty wrong guesses for that address are sent at once
      const answers = await Promise.all(
        Array.from({ length: 30 }, () =>
          page.request.post('/api/auth/sign-in/email-otp', {
            data: { email: owner, otp: wrongCode(code) },
          })
        )
      )

      // THEN: at most ten were checked (an attempt counts when it starts, not
      // when it finishes), and at least one was, so the route really checks codes
      const checked = answers.filter((answer) => answer.status() !== 429)
      expect(checked.length).toBeGreaterThan(0)
      expect(checked.length).toBeLessThanOrEqual(10)
      for (const answer of checked) expect(answer.ok()).toBe(false)

      // AND: every other guess was refused by the per-address code lock
      const refused = answers.filter((answer) => answer.status() === 429)
      expect(refused.length).toBeGreaterThanOrEqual(20)
      for (const answer of refused) {
        expect((await answer.json()).code).toBe('TOO_MANY_CODE_ATTEMPTS')
      }
      await expectSignedOut(page.request)
    }
  )

  test(
    'API-AUTH-DISABLED-001: should return 404 for sign-up endpoint when auth is not configured',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: Server with no auth configuration
      await startServerWithSchema({
        name: 'test-app',
        // No auth config - auth endpoints should be disabled
      })

      // WHEN: User attempts to access sign-up endpoint
      const response = await page.request.post('/api/auth/sign-up/email', {
        data: {
          email: 'test@example.com',
          password: 'Password123!',
          name: 'Test User',
        },
      })

      // THEN: Returns 404 Not Found (endpoint does not exist)
      expect(response.status()).toBe(404)
    }
  )

  test(
    'API-AUTH-DISABLED-002: should return 404 for sign-in endpoint when auth is not configured',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: Server with no auth configuration
      await startServerWithSchema({
        name: 'test-app',
        // No auth config - auth endpoints should be disabled
      })

      // WHEN: User attempts to access sign-in endpoint
      const response = await page.request.post('/api/auth/sign-in/email', {
        data: {
          email: 'test@example.com',
          password: 'Password123!',
        },
      })

      // THEN: Returns 404 Not Found (endpoint does not exist)
      expect(response.status()).toBe(404)
    }
  )

  test(
    'API-AUTH-DISABLED-003: should return 404 for session endpoints when auth is not configured',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: Server with no auth configuration
      await startServerWithSchema({
        name: 'test-app',
        // No auth config - auth endpoints should be disabled
      })

      // WHEN: User attempts to access session endpoint
      const response = await page.request.get('/api/auth/get-session')

      // THEN: Returns 404 Not Found (endpoint does not exist)
      expect(response.status()).toBe(404)
    }
  )

  test(
    'API-AUTH-DISABLED-004: should return 401 for admin endpoints when user is not authenticated',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: Server with auth configured
      await startServerWithSchema({
        name: 'test-app',
        auth: {
          strategies: [{ type: 'emailAndPassword' }],
          // Admin endpoints exist but require authentication
        },
      })

      // WHEN: Unauthenticated user attempts to access admin endpoint
      const response = await page.request.get('/api/auth/admin/list-users')

      // THEN: Returns 401 Unauthorized (endpoint exists but user not authorized)
      expect(response.status()).toBe(401)
    }
  )

  // ==========================================================================
  // Auth-secret derivation (API-AUTH-SECRET-001/002)
  //
  // `SOVRIUM_ENCRYPTION_KEY` becomes the root secret for all cryptographic
  // purposes, and `AUTH_SECRET` is derived from it — through a DISTINCT scrypt
  // salt, since the same string feeding both an AES-GCM key and an HMAC signing
  // secret is a key-reuse anti-pattern — whenever the operator has not set one.
  //
  // The secret an app signs with is therefore always one of its own, whether or
  // not the operator set `AUTH_SECRET`.
  //
  // Both specs restart the server against the SAME database, so the artefact
  // under test is the session, not the row.
  // ==========================================================================

  test(
    'API-AUTH-SECRET-001: an explicit AUTH_SECRET wins over the derived value so sessions survive the upgrade',
    { tag: ['@spec', '@domain:auth'] },
    async ({ request, startServerWithSchema, createAuthenticatedUser }) => {
      test.setTimeout(120_000)

      const explicitSecret = 'explicit-operator-auth-secret-32-chars-long'
      const schema = {
        name: 'auth-secret-precedence',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
      } as const

      // GIVEN: A deployment that already sets AUTH_SECRET explicitly, signed in
      await startServerWithSchema(schema, {
        env: { AUTH_SECRET: explicitSecret, SOVRIUM_ENCRYPTION_KEY: 'root-secret-before-upgrade' },
      })
      await createAuthenticatedUser({ email: 'alice@example.com' })

      const before = await request.get('/api/auth/get-session')
      expect(before.status()).toBe(200)
      expect((await before.json())?.user?.email).toBe('alice@example.com')

      // WHEN: The install restarts with the SAME explicit AUTH_SECRET but a
      // DIFFERENT root secret — the shape an upgrade takes once the root secret
      // starts being provisioned per install
      await startServerWithSchema(schema, {
        env: { AUTH_SECRET: explicitSecret, SOVRIUM_ENCRYPTION_KEY: 'root-secret-after-upgrade' },
      })

      // THEN: The session still validates. Deriving AUTH_SECRET for a
      // deployment that already supplies one would sign every live user out.
      const after = await request.get('/api/auth/get-session')
      expect(after.status()).toBe(200)
      expect((await after.json())?.user?.email).toBe('alice@example.com')

      // AND (control): the assertion above only means something if a session
      // CAN be invalidated by a secret change. Restarting on a different
      // AUTH_SECRET must reject it — otherwise "the session survived" would
      // hold no matter what the server did with the secret.
      await startServerWithSchema(schema, {
        env: {
          AUTH_SECRET: 'a-completely-different-auth-secret-32-chars',
          SOVRIUM_ENCRYPTION_KEY: 'root-secret-after-upgrade',
        },
      })
      const rotated = await request.get('/api/auth/get-session')
      expect(rotated.status()).toBe(200)
      expect((await rotated.json())?.user).toBeFalsy()
    }
  )

  test(
    'API-AUTH-SECRET-002: with no AUTH_SECRET the value is derived from the root secret, never a public default',
    { tag: ['@spec', '@domain:auth'] },
    async ({ request, startServerWithSchema, createAuthenticatedUser }) => {
      test.setTimeout(120_000)

      const rootA = 'root-secret-alpha-for-derivation-spec'
      const rootB = 'root-secret-beta-for-derivation-spec'
      const schema = {
        name: 'auth-secret-derivation',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
      } as const

      // GIVEN: A zero-config deployment — no AUTH_SECRET anywhere
      await startServerWithSchema(schema, {
        env: { AUTH_SECRET: '', SOVRIUM_ENCRYPTION_KEY: rootA },
      })
      await createAuthenticatedUser({ email: 'bob@example.com' })

      // WHEN: It restarts on the SAME root secret
      await startServerWithSchema(schema, {
        env: { AUTH_SECRET: '', SOVRIUM_ENCRYPTION_KEY: rootA },
      })

      // THEN: The session survives — the derived secret is stable across
      // restarts, which is what makes deriving it usable at all.
      const sameRoot = await request.get('/api/auth/get-session')
      expect(sameRoot.status()).toBe(200)
      expect((await sameRoot.json())?.user?.email).toBe('bob@example.com')

      // WHEN: It restarts on a DIFFERENT root secret
      await startServerWithSchema(schema, {
        env: { AUTH_SECRET: '', SOVRIUM_ENCRYPTION_KEY: rootB },
      })

      // THEN: The session is rejected. This is the assertion that proves
      // DERIVATION: were the auth secret a fixed value,
      // it would be identical under both roots and the
      // session would survive. Sessions tracking the root secret is the
      // observable signature of the derived value actually being used.
      const otherRoot = await request.get('/api/auth/get-session')
      expect(otherRoot.status()).toBe(200)
      expect((await otherRoot.json())?.user).toBeFalsy()
    }
  )

  test(
    'API-AUTH-SECRET-003: a changed auth secret regenerates unreadable JWT signing keys instead of answering 500',
    { tag: ['@spec', '@domain:auth'] },
    async ({ request, startServerWithSchema, createAuthenticatedUser, executeQuery }) => {
      test.setTimeout(120_000)

      const schema = {
        name: 'auth-jwks-rekey',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
      } as const

      // GIVEN: A deployment that has served a session under one auth secret.
      //
      // Better Auth's JWT plugin keeps an EdDSA signing key in `auth.jwks` with
      // the private half encrypted under that secret. The key is minted LAZILY,
      // on the first request that needs to sign — creating a user is not enough,
      // and a session read no longer signs — which is why the token issue below
      // is here and not decoration. The row assertion that follows is what stops
      // the rest of this test from passing vacuously against an empty table.
      await startServerWithSchema(schema, {
        env: {
          AUTH_SECRET: 'jwks-rekey-secret-before-32-chars',
          SOVRIUM_ENCRYPTION_KEY: 'jwks-rekey-root',
        },
      })
      await createAuthenticatedUser({ email: 'alice@example.com' })
      const firstToken = await request.get('/api/auth/token')
      expect(firstToken.status()).toBe(200)

      const before = await executeQuery('SELECT id FROM auth.jwks')
      expect(
        before.rows.length,
        'a signing key must exist under the first secret, or this test proves nothing'
      ).toBeGreaterThan(0)
      const staleKeyIds = before.rows.map((row) => String(row['id']))

      // WHEN: The same database is served under a DIFFERENT auth secret, and
      // somebody signs in — so there is a genuinely valid session for the server
      // to answer with. Without one the endpoint returns early and never reaches
      // the signing path this criterion is about.
      await startServerWithSchema(schema, {
        env: {
          AUTH_SECRET: 'jwks-rekey-secret-after-32-chars',
          SOVRIUM_ENCRYPTION_KEY: 'jwks-rekey-root',
        },
      })
      await createAuthenticatedUser({ email: 'bob@example.com' })

      // THEN: The session resolves normally. The session is valid, so a signing key the server
      // cannot read must not turn the answer into an error.
      const session = await request.get('/api/auth/get-session')
      expect(session.status()).toBe(200)
      expect((await session.json())?.user?.email).toBe('bob@example.com')

      // AND: A token is signed for that session. This is the request that reads
      // the latest signing key and decrypts it, so it is the one a stale key would fail.
      const token = await request.get('/api/auth/token')
      expect(token.status()).toBe(200)
      expect(typeof (await token.json())?.token).toBe('string')

      // AND: The unreadable rows are gone rather than lingering to fail the next
      // request. Asserting the specific ids disappeared — not merely that some
      // row exists — is what separates "the stale key was dropped" from "a new
      // key was added beside it".
      const after = await executeQuery('SELECT id FROM auth.jwks')
      const survivingIds = after.rows.map((row) => String(row['id']))
      staleKeyIds.forEach((staleId) => expect(survivingIds).not.toContain(staleId))
    }
  )

  // ============================================================================
  // @regression test - OPTIMIZED integration (exactly ONE test)
  // Multi-server strategy: the two security areas require conflicting auth
  // configurations (auth ON vs auth absent). Each step restarts the server
  // with the schema it needs. Between steps we reset the public schema and
  // truncate auth tables so rate-limit buckets and prior users do not bleed
  // across steps. signOut() is called before each unauthenticated probe.
  // ============================================================================

  test(
    'API-AUTH-SECURITY-ENFORCEMENT-REGRESSION: rate limiting and disabled-auth enforcement protect the platform',
    { tag: ['@regression', '@domain:auth'] },
    async ({
      page,
      request,
      startServerWithSchema,
      executeQuery,
      signUp,
      signIn,
      signOut,
      createAuthenticatedUser,
      mailpit,
    }) => {
      test.setTimeout(300_000)

      const resetPublicSchema = async () => {
        await executeQuery([
          `DROP SCHEMA IF EXISTS public CASCADE`,
          `CREATE SCHEMA public`,
          `GRANT ALL ON SCHEMA public TO public`,
          `DO $$ BEGIN IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = 'system' AND table_name = 'schema_checksum') THEN EXECUTE 'TRUNCATE system.schema_checksum'; END IF; END $$;`,
          `DO $$ BEGIN IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = 'auth' AND table_name = 'user') THEN EXECUTE 'TRUNCATE TABLE auth."user" CASCADE'; END IF; END $$;`,
        ])
      }

      // Initial server bring-up — fresh state, no signOut needed.
      await startServerWithSchema(
        {
          name: 'test-app',
          auth: {
            strategies: [{ type: 'emailAndPassword' }],
          },
        },
        { rateLimitWindowSeconds: 10 }
      )

      // Create the user we will sign-in (and fail to sign-in) against.
      await signUp({
        email: 'user@example.com',
        password: 'TestPassword123!',
        name: 'Test User',
      })
      // Drop the session so rate-limit probes are anonymous (matches single-spec setup).
      await signOut()

      await test.step('API-AUTH-RATE-001: Returns 429 after exceeding sign-in rate limit', async () => {
        // WHEN: User exceeds sign-in rate limit with wrong password
        for (let i = 0; i < 20; i++) {
          await request.post('/api/auth/sign-in/email', {
            data: { email: 'user@example.com', password: 'WrongPassword' },
          })
        }

        // THEN: 21st attempt returns 429 Too Many Requests
        const response = await request.post('/api/auth/sign-in/email', {
          data: { email: 'user@example.com', password: 'WrongPassword' },
        })

        expect(response.status()).toBe(429)

        const data = await response.json()
        expect(data).toHaveProperty('success')
        expect(data).toHaveProperty('message')
        expect(data).toHaveProperty('code')
        expect(data.message).toContain('Too many requests')
      })

      await test.step('API-AUTH-RATE-005: Includes Retry-After header in 429 response', async () => {
        // Reuses the bucket from step 001 — still within the 10s window
        const response = await request.post('/api/auth/sign-in/email', {
          data: { email: 'user@example.com', password: 'WrongPassword' },
        })

        expect(response.status()).toBe(429)

        const retryAfter = response.headers()['retry-after']
        expect(retryAfter).toBeDefined()
        expect(parseInt(retryAfter!)).toBeGreaterThan(0)
      })

      await test.step('API-AUTH-RATE-002: Resets sign-in rate limit after window expires', async () => {
        // WHEN: Wait for window to expire (10s window + 1 second buffer)
        await new Promise((resolve) => setTimeout(resolve, 11_000))

        // THEN: Sign-in with correct password succeeds after window resets
        const response = await request.post('/api/auth/sign-in/email', {
          data: { email: 'user@example.com', password: 'TestPassword123!' },
        })

        expect(response.status()).toBe(200)
      })

      await test.step('API-AUTH-RATE-003: Returns 429 after exceeding password reset rate limit', async () => {
        await signOut()

        // WHEN: User exceeds password reset rate limit (default 10 attempts),
        // each request naming its own address so only the per-client row refuses
        for (let i = 0; i < 10; i++) {
          await request.post('/api/auth/request-password-reset', {
            data: { email: `reset-003-${i}@example.com` },
          })
        }

        // THEN: 11th attempt returns 429
        const response = await request.post('/api/auth/request-password-reset', {
          data: { email: 'reset-003-probe@example.com' },
        })

        expect(response.status()).toBe(429)

        const data = await response.json()
        expect(data.message).toContain('Too many requests')
      })

      // Wait for rate-limit windows to expire before the IP-bucket step.
      await new Promise((resolve) => setTimeout(resolve, 11_000))

      await test.step('API-AUTH-RATE-006: Rate limits by IP address, not by user', async () => {
        await signUp({
          email: 'user2@example.com',
          password: 'TestPassword123!',
          name: 'Test User 2',
        })
        await signOut()

        // Attempts from same IP across two distinct users should share the bucket
        for (let i = 0; i < 10; i++) {
          await request.post('/api/auth/sign-in/email', {
            data: { email: 'user@example.com', password: 'WrongPassword' },
          })
        }
        for (let i = 0; i < 10; i++) {
          await request.post('/api/auth/sign-in/email', {
            data: { email: 'user2@example.com', password: 'WrongPassword' },
          })
        }

        const response = await request.post('/api/auth/sign-in/email', {
          data: { email: 'user2@example.com', password: 'WrongPassword' },
        })

        expect(response.status()).toBe(429)
      })

      // Wait for rate-limit windows to expire before the sign-up bucket test.
      await new Promise((resolve) => setTimeout(resolve, 11_000))

      await test.step('API-AUTH-RATE-004: Returns 429 after exceeding sign-up rate limit', async () => {
        await signOut()

        // WHEN: User exceeds sign-up rate limit (default 20 attempts)
        for (let i = 0; i < 20; i++) {
          await request.post('/api/auth/sign-up/email', {
            data: {
              email: `newuser${i}@example.com`,
              password: 'TestPassword123!',
              name: `User ${i}`,
            },
          })
        }

        // THEN: 21st attempt returns 429 Too Many Requests
        const response = await request.post('/api/auth/sign-up/email', {
          data: {
            email: 'newuser-final@example.com',
            password: 'TestPassword123!',
            name: 'User Final',
          },
        })

        expect(response.status()).toBe(429)

        const data = await response.json()
        expect(data).toHaveProperty('success')
        expect(data).toHaveProperty('message')
        expect(data).toHaveProperty('code')
        expect(data.message).toContain('Too many requests')
      })

      await test.step('API-AUTH-RATE-007: rotating a forwarding header must not mint a fresh sign-in bucket when no proxy is trusted', async () => {
        await signOut()

        // The sign-in bucket last saw traffic in step 006, before the 11s wait
        // that precedes step 004 — so it has already rolled over and this step
        // starts from an empty budget without paying for another wait.

        // WHEN: one caller brute-forces the same account, forging a different
        // forwarding address on every attempt. TRUSTED_PROXY_HOPS is unset on
        // this server, so no forwarding header may be believed.
        for (let i = 0; i < 20; i++) {
          await request.post('/api/auth/sign-in/email', {
            data: { email: 'user@example.com', password: 'WrongPassword' },
            headers: { 'X-Forwarded-For': `203.0.113.${i + 1}` },
          })
        }

        // THEN: all 21 requests shared one bucket keyed on the transport peer.
        // A resolver that keyed on the caller-supplied address would never
        // reach the limit here.
        const response = await request.post('/api/auth/sign-in/email', {
          data: { email: 'user@example.com', password: 'WrongPassword' },
          headers: { 'X-Forwarded-For': '203.0.113.254' },
        })

        expect(response.status()).toBe(429)
      })

      await test.step('API-AUTH-RATE-009: password-reset limit holds when the forwarding header is forged', async () => {
        await signOut()

        // The password-reset bucket was last touched in step 003, several 11s
        // waits ago, so it too starts from an empty budget.

        // WHEN: an enumeration attempt rotates its forwarding address each
        // time, each request naming its own address so only the per-client
        // row refuses
        for (let i = 0; i < 10; i++) {
          await request.post('/api/auth/request-password-reset', {
            data: { email: `reset-009-${i}@example.com` },
            headers: { 'X-Forwarded-For': `203.0.113.${i + 1}` },
          })
        }

        // THEN: the 11th is refused — the reset limit is not escapable either
        const response = await request.post('/api/auth/request-password-reset', {
          data: { email: 'reset-009-probe@example.com' },
          headers: { 'X-Forwarded-For': '203.0.113.254' },
        })

        expect(response.status()).toBe(429)
      })

      await test.step('API-AUTH-RATE-008: with one trusted hop, buckets follow the proxy-appended address (read right-to-left)', async () => {
        // GIVEN: a deployment that declares exactly one trusted proxy in front.
        // That needs a different env, so the server is restarted — which also
        // clears every in-memory rate-limit bucket. Password reset (budget 10,
        // no bcrypt) exercises the same limiter as sign-in for less cost. The
        // 60 s window keeps every bucket open through RATE-010, which runs on
        // this same boot with client addresses of its own.
        await signOut()
        await resetPublicSchema()
        await startServerWithSchema(
          {
            name: 'test-app',
            auth: { strategies: [{ type: 'emailAndPassword' }] },
          },
          { rateLimitWindowSeconds: 60, env: { TRUSTED_PROXY_HOPS: '1' } }
        )
        await signUp({
          email: 'user@example.com',
          password: 'TestPassword123!',
          name: 'Test User',
        })
        await signOut()

        // WHEN: a client behind that proxy spends its whole budget
        // Every request names its own address, so only the per-client row can
        // refuse it: one address has its own budget of five, whatever the client.
        for (let i = 0; i < 10; i++) {
          await request.post('/api/auth/request-password-reset', {
            data: { email: `reset-1-${i}@example.com` },
            headers: { 'X-Forwarded-For': '198.51.100.15' },
          })
        }

        // THEN: it is limited — this also proves the window is still open,
        // which is what makes the next assertion meaningful, not vacuous.
        const exhausted = await request.post('/api/auth/request-password-reset', {
          data: { email: 'reset-probe-1@example.com' },
          headers: { 'X-Forwarded-For': '198.51.100.15' },
        })
        expect(exhausted.status()).toBe(429)

        // THEN: a DIFFERENT client behind the same proxy is untouched
        const otherClient = await request.post('/api/auth/request-password-reset', {
          data: { email: 'reset-probe-2@example.com' },
          headers: { 'X-Forwarded-For': '198.51.100.16' },
        })
        expect(otherClient.status()).not.toBe(429)

        // WHEN: a caller forges a forwarding chain and rotates the forged
        // entry, while the trailing entry — the one this deployment's own
        // proxy would have appended — stays constant.
        for (let i = 0; i < 10; i++) {
          await request.post('/api/auth/request-password-reset', {
            data: { email: `reset-2-${i}@example.com` },
            headers: { 'X-Forwarded-For': `203.0.113.${i + 1}, 198.51.100.12` },
          })
        }

        // THEN: still one bucket, so still limited. This is the assertion that
        // fails if the chain is read left-to-right.
        const forgedChain = await request.post('/api/auth/request-password-reset', {
          data: { email: 'reset-probe-3@example.com' },
          headers: { 'X-Forwarded-For': '203.0.113.99, 198.51.100.12' },
        })
        expect(forgedChain.status()).toBe(429)
      })

      await test.step('API-AUTH-RATE-010: with one trusted hop, a rotating X-Real-IP cannot mint a fresh bucket behind a fixed forwarding chain', async () => {
        // A fixed chain beside a changing `X-Real-IP`: the chain decides, and
        // `X-Real-IP` is read only when `TRUSTED_CLIENT_IP_HEADER` names it
        // (DEC-1471). Same boot as RATE-008: its 60 s window stays open, and
        // the client addresses below (198.51.100.30 and .20) are ones RATE-008
        // never spent.
        await signOut()

        // Positive control: the budget really is 10 and the window really open,
        // spent by a client sending only the chain. Without it a 429 below could
        // come from an unrelated limiter and a non-429 from a rolled window.
        // One address per request, so only the per-client row can refuse.
        for (let i = 0; i < 10; i++) {
          await request.post('/api/auth/request-password-reset', {
            data: { email: `reset-010-control-${i}@example.com` },
            headers: { 'X-Forwarded-For': '198.51.100.30' },
          })
        }
        const controlExhausted = await request.post('/api/auth/request-password-reset', {
          data: { email: 'reset-010-control-probe@example.com' },
          headers: { 'X-Forwarded-For': '198.51.100.30' },
        })
        expect(controlExhausted.status()).toBe(429)

        // WHEN: one caller behind the proxy — so the appended chain entry never
        // changes — rotates a self-supplied `X-Real-IP` on every request.
        for (let i = 0; i < 10; i++) {
          await request.post('/api/auth/request-password-reset', {
            data: { email: `reset-010-rotated-${i}@example.com` },
            headers: {
              'X-Forwarded-For': '198.51.100.20',
              'X-Real-IP': `203.0.113.${i + 1}`,
            },
          })
        }

        // THEN: the 11th is limited. It holds under any resolution stable across the rotation, and
        // fails only where each rotated `X-Real-IP` mints a fresh bucket.
        const rotated = await request.post('/api/auth/request-password-reset', {
          data: { email: 'reset-010-rotated-probe@example.com' },
          headers: {
            'X-Forwarded-For': '198.51.100.20',
            'X-Real-IP': '203.0.113.99',
          },
        })
        expect(rotated.status()).toBe(429)
      })

      await test.step('API-AUTH-DISABLED-004: Returns 401 for admin endpoints when user is not authenticated', async () => {
        await signOut()

        // GIVEN: Auth is still configured (admin endpoints exist) but no session
        const response = await page.request.get('/api/auth/admin/list-users')

        // THEN: 401 Unauthorized (endpoint exists but caller has no session)
        expect(response.status()).toBe(401)
      })

      await test.step('API-AUTH-DISABLED-001: Returns 404 for sign-up endpoint when auth is not configured', async () => {
        // While the auth-on server is still up, drop any residual session and reset
        // the public schema. Then restart the server with auth completely omitted.
        await signOut()
        await resetPublicSchema()

        // Restart server with auth completely omitted
        await startServerWithSchema({
          name: 'test-app',
          // No auth config - all auth endpoints should be absent
        })

        const response = await page.request.post('/api/auth/sign-up/email', {
          data: {
            email: 'test@example.com',
            password: 'Password123!',
            name: 'Test User',
          },
        })

        expect(response.status()).toBe(404)
      })

      await test.step('API-AUTH-DISABLED-002: Returns 404 for sign-in endpoint when auth is not configured', async () => {
        const response = await page.request.post('/api/auth/sign-in/email', {
          data: {
            email: 'test@example.com',
            password: 'Password123!',
          },
        })

        expect(response.status()).toBe(404)
      })

      await test.step('API-AUTH-DISABLED-003: Returns 404 for session endpoints when auth is not configured', async () => {
        const response = await page.request.get('/api/auth/get-session')

        expect(response.status()).toBe(404)
      })

      // ── Brute-force budgets on second factors and mailed codes ──
      // One app on a fresh database serves the three steps below: the 2FA
      // plugin, the one-time-code template and magic links, each spent by its
      // own account on a route of its own, so no step's budget reaches another.
      await startServerWithSchema(
        {
          name: 'test-app',
          auth: {
            strategies: [{ type: 'magicLink' }, { type: 'emailAndPassword' }],
            twoFactor: { issuer: 'Test App' },
            emailTemplates: {
              emailOtp: { subject: 'Your sign-in code', text: 'Your code is $otp' },
            },
          },
        },
        { freshDatabase: true }
      )

      await test.step('API-AUTH-RATE-017: after 5 wrong authenticator codes the sign-in challenge is cancelled, so even the right code is refused', async () => {
        await signUp({
          email: 'totp-owner@example.com',
          password: 'TestPassword123!',
          name: 'Totp Owner',
        })
        const secret = await enrollAuthenticator(page.request, 'TestPassword123!')
        await signOut()

        const challenge = await page.request.post('/api/auth/sign-in/email', {
          data: { email: 'totp-owner@example.com', password: 'TestPassword123!' },
        })
        expect((await challenge.json()).twoFactorRedirect).toBe(true)
        for (let i = 0; i < 5; i++) {
          const wrong = await page.request.post('/api/auth/two-factor/verify-totp', {
            data: { code: wrongCode(generateSync({ secret })) },
          })
          expect(wrong.ok()).toBe(false)
        }

        const right = await page.request.post('/api/auth/two-factor/verify-totp', {
          data: { code: generateSync({ secret }) },
        })
        expect(right.ok()).toBe(false)
        expect((await right.json()).code).toBe('TOO_MANY_ATTEMPTS_REQUEST_NEW_CODE')
        await expectSignedOut(page.request)
      })

      await test.step('API-AUTH-RATE-018: after 3 wrong one-time codes the mailed code is spent, so even the right code is refused', async () => {
        const owner = mailpit.email('regression-otp-owner')
        await signUp({ email: owner, password: 'TestPassword123!', name: 'Otp Owner' })
        await signOut()
        await page.request.post('/api/auth/email-otp/send-verification-otp', {
          data: { email: owner, type: 'sign-in' },
        })
        const otp = await readMailedCode(mailpit, owner)
        for (let i = 0; i < 3; i++) {
          const wrong = await page.request.post('/api/auth/sign-in/email-otp', {
            data: { email: owner, otp: wrongCode(otp) },
          })
          expect(wrong.ok()).toBe(false)
        }

        const right = await page.request.post('/api/auth/sign-in/email-otp', {
          data: { email: owner, otp },
        })
        // 403 OK: Better Auth's spent one-time code (TOO_MANY_ATTEMPTS) on an anonymous sign-in, not a resource-enumeration boundary
        expect(right.status()).toBe(403)
        expect((await right.json()).code).toBe('TOO_MANY_ATTEMPTS')
        await expectSignedOut(page.request)
      })

      await test.step('API-AUTH-RATE-019: a magic-link token signs in once; the second use is refused', async () => {
        const owner = mailpit.email('regression-link-owner')
        await signUp({ email: owner, password: 'TestPassword123!', name: 'Link Owner' })
        await signOut()
        await page.request.post('/api/auth/sign-in/magic-link', { data: { email: owner } })
        const token = await readMailedMagicLinkToken(mailpit, owner)

        const first = await page.request.get(`/api/auth/magic-link/verify?token=${token}`, {
          maxRedirects: 0,
        })
        expect(first.status()).toBe(200)
        await signOut()

        const second = await page.request.get(`/api/auth/magic-link/verify?token=${token}`, {
          maxRedirects: 0,
        })
        expect(second.status()).not.toBe(200)
        if (second.status() === 302) {
          expect(second.headers()['location']).toContain('error=')
        }
        await expectSignedOut(page.request)
      })

      // ── Per-address budgets on every route that sends mail ──
      // One app exposing every mail-sending route, on a fresh database, with
      // the window pinned to 60 s so a slow SMTP hand-off cannot roll it over.
      // Each route keeps its own bucket, so the budgets are spent one after the
      // other on one boot.
      await startServerWithSchema(
        {
          name: 'test-app',
          auth: {
            strategies: [{ type: 'magicLink' }, { type: 'emailAndPassword' }],
            emailTemplates: {
              emailOtp: { subject: 'Your code', text: 'Your code is $otp' },
            },
          },
        },
        {
          freshDatabase: true,
          rateLimitWindowSeconds: 60,
          adminBootstrap: {
            email: 'admin@example.com',
            password: 'AdminPass123!',
            name: 'Admin User',
          },
        }
      )
      // One registered victim per route: one address may receive at most five
      // codes or links per window across all of these routes together, so the
      // per-client budgets below are spent on separate addresses.
      const mailVictim = mailpit.email('regression-mail-victim')
      const legacyResetVictim = mailpit.email('regression-legacy-reset-victim')
      const resetCodeVictim = mailpit.email('regression-reset-code-victim')
      const verifyVictim = mailpit.email('regression-verify-victim')
      for (const [email, name] of [
        [mailVictim, 'Mail Victim'],
        [legacyResetVictim, 'Legacy Reset Victim'],
        [resetCodeVictim, 'Reset Code Victim'],
        [verifyVictim, 'Verify Victim'],
      ] as const) {
        await signUp({ email, password: 'TestPassword123!', name })
        await signOut()
      }

      /** Spend `budget` requests (each mails), then expect the next to be refused and mail nothing. */
      const expectBudgetHolds = async (
        path: string,
        data: Record<string, string>,
        recipient: string,
        budget: number
      ): Promise<void> => {
        const before = await countMailsTo(mailpit, recipient)
        for (let i = 0; i < budget; i++) {
          const sent = await page.request.post(path, { data })
          expect(sent.status()).toBe(200)
        }
        await expectThrottled(await page.request.post(path, { data }))
        await expectExactlyMailsTo(mailpit, recipient, before + budget)
      }

      await test.step('API-AUTH-RATE-011: magic-link requests are capped at 5 per window per address, and the 6th sends no mail', async () => {
        const stranger = mailpit.email('regression-magic-victim')
        await expectBudgetHolds('/api/auth/sign-in/magic-link', { email: stranger }, stranger, 5)
      })

      await test.step('API-AUTH-RATE-012: email one-time-code requests are capped at 3 per window per address, and the 4th sends no code', async () => {
        await expectBudgetHolds(
          '/api/auth/email-otp/send-verification-otp',
          { email: mailVictim, type: 'sign-in' },
          mailVictim,
          3
        )
      })

      await test.step('API-AUTH-RATE-013: password-reset codes requested through the legacy one-time-code route are capped at 3 per window per address', async () => {
        await expectBudgetHolds(
          '/api/auth/forget-password/email-otp',
          { email: legacyResetVictim },
          legacyResetVictim,
          3
        )
      })

      await test.step('API-AUTH-RATE-016: password-reset codes are capped at 3 per window per address, and the 4th sends no code', async () => {
        await expectBudgetHolds(
          '/api/auth/email-otp/request-password-reset',
          { email: resetCodeVictim },
          resetCodeVictim,
          3
        )
      })

      await test.step('API-AUTH-RATE-014: verification-mail resends are capped at 3 per window per address, and the 4th sends no mail', async () => {
        await expectBudgetHolds(
          '/api/auth/send-verification-email',
          { email: verifyVictim },
          verifyVictim,
          3
        )
      })

      await test.step('API-AUTH-RATE-020: invitations are capped at 10 per window per address, and the 11th sends no mail', async () => {
        await signIn({ email: 'admin@example.com', password: 'AdminPass123!' })
        const invitees = Array.from({ length: 10 }, (_, i) =>
          mailpit.email(`regression-invitee-${i}`)
        )
        for (const [i, email] of invitees.entries()) {
          const sent = await page.request.post('/api/auth/admin/invite-user', {
            data: { email, name: `Invitee ${i}`, role: 'member' },
          })
          expect(sent.status()).toBe(200)
          // Paced under the admin plane's own per-second ceiling.
          await page.waitForTimeout(150)
        }
        const eleventh = mailpit.email('regression-invitee-10')
        await expectThrottled(
          await page.request.post('/api/auth/admin/invite-user', {
            data: { email: eleventh, name: 'Invitee 10', role: 'member' },
          })
        )
        await expect
          .poll(() => Promise.all(invitees.map((email) => countMailsTo(mailpit, email))), {
            timeout: 30_000,
          })
          .toEqual(invitees.map(() => 1))
        await expectExactlyMailsTo(mailpit, eleventh, 0)
        await signOut()
      })

      await test.step('API-AUTH-RATE-015: email-change requests are capped at 3 per window per address, so a signed-in account cannot mail an arbitrary address repeatedly', async () => {
        await signUp({
          email: mailpit.email('regression-change-attacker'),
          password: 'TestPassword123!',
          name: 'Change Attacker',
        })
        const target = mailpit.email('regression-change-target')
        await expectBudgetHolds('/api/auth/change-email', { newEmail: target }, target, 3)
      })

      // ── Budgets keyed on the target address ──
      // Each criterion spends the per-client one-time-code budget (3 a window)
      // on its own, so each takes a fresh boot.
      await test.step('API-AUTH-RATE-021: one address receives at most 5 codes or links per window across every route that mails one', async () => {
        await startServerWithSchema(
          {
            name: 'test-app',
            auth: {
              strategies: [{ type: 'magicLink' }, { type: 'emailAndPassword' }],
              emailTemplates: {
                emailOtp: { subject: 'Your sign-in code', text: 'Your code is $otp' },
              },
            },
          },
          { freshDatabase: true, rateLimitWindowSeconds: 60 }
        )
        const victim = mailpit.email('regression-shared-budget-victim')
        const bystander = mailpit.email('regression-shared-budget-bystander')
        for (const [email, name] of [
          [victim, 'Budget Victim'],
          [bystander, 'Budget Bystander'],
        ] as const) {
          await signUp({ email, password: 'TestPassword123!', name })
          await signOut()
        }
        for (let i = 0; i < 3; i++) {
          const sent = await page.request.post('/api/auth/sign-in/magic-link', {
            data: { email: victim },
          })
          expect(sent.status()).toBe(200)
        }
        for (let i = 0; i < 2; i++) {
          const sent = await page.request.post('/api/auth/email-otp/send-verification-otp', {
            data: { email: victim, type: 'sign-in' },
          })
          expect(sent.status()).toBe(200)
        }
        const refused = await page.request.post('/api/auth/request-password-reset', {
          data: { email: victim.toUpperCase() },
        })
        await expectThrottled(refused)
        expect(await refused.json()).toMatchObject({
          success: false,
          message: 'Too many requests. Please try again later.',
          code: 'RATE_LIMITED',
        })
        await expectExactlyMailsTo(mailpit, victim, 5)
        const other = await page.request.post('/api/auth/request-password-reset', {
          data: { email: bystander },
        })
        expect(other.status()).toBe(200)
        await expectExactlyMailsTo(mailpit, bystander, 1)
      })

      await test.step('API-AUTH-RATE-022: after 10 failed code checks for one address, even the right code is refused, while another address still signs in', async () => {
        await startServerWithSchema(OTP_APP, { freshDatabase: true, rateLimitWindowSeconds: 60 })
        const owner = mailpit.email('regression-guessed-owner')
        const other = mailpit.email('regression-guess-bystander')
        for (const [email, name] of [
          [owner, 'Guessed Owner'],
          [other, 'Guess Bystander'],
        ] as const) {
          await signUp({ email, password: 'TestPassword123!', name })
          await signOut()
        }
        const firstSend = await page.request.post('/api/auth/email-otp/send-verification-otp', {
          data: { email: owner, type: 'sign-in' },
        })
        expect(firstSend.status()).toBe(200)
        const firstCode = await readMailedCode(mailpit, owner)
        const checkRoutes: ReadonlyArray<readonly [string, Record<string, string>]> = [
          ['/api/auth/sign-in/email-otp', { email: owner, otp: wrongCode(firstCode) }],
          [
            '/api/auth/email-otp/check-verification-otp',
            { email: owner, type: 'sign-in', otp: wrongCode(firstCode) },
          ],
          ['/api/auth/email-otp/verify-email', { email: owner, otp: wrongCode(firstCode) }],
          [
            '/api/auth/email-otp/reset-password',
            { email: owner, otp: wrongCode(firstCode), password: 'BrandNewPass456!' },
          ],
        ]
        for (let i = 0; i < 10; i++) {
          const [path, data] = checkRoutes[i % checkRoutes.length]!
          const wrong = await page.request.post(path, { data })
          expect(wrong.ok(), `${path} must refuse a wrong code`).toBe(false)
          expect(wrong.status(), `attempt ${i + 1} reaches the code check`).not.toBe(429)
        }
        const secondSend = await page.request.post('/api/auth/email-otp/send-verification-otp', {
          data: { email: owner, type: 'sign-in' },
        })
        expect(secondSend.status()).toBe(200)
        await expect.poll(() => countMailsTo(mailpit, owner), { timeout: 30_000 }).toBe(2)
        const freshCode = await readMailedCode(mailpit, owner)
        const right = await page.request.post('/api/auth/sign-in/email-otp', {
          data: { email: owner, otp: freshCode },
        })
        await expectThrottled(right)
        expect(await right.json()).toMatchObject({
          success: false,
          message: 'Too many codes tried for this address. Please try again later.',
          code: 'TOO_MANY_CODE_ATTEMPTS',
        })
        await expectSignedOut(page.request)
        const otherSend = await page.request.post('/api/auth/email-otp/send-verification-otp', {
          data: { email: other, type: 'sign-in' },
        })
        expect(otherSend.status()).toBe(200)
        const otherCode = await readMailedCode(mailpit, other)
        const signedIn = await page.request.post('/api/auth/sign-in/email-otp', {
          data: { email: other, otp: otherCode },
        })
        expect(signedIn.status()).toBe(200)
        const session = await page.request.get('/api/auth/get-session')
        expect((await session.json())?.user?.email).toBe(other)
        await signOut()
      })

      await test.step('API-AUTH-RATE-023: 30 simultaneous code guesses for one address let at most 10 reach the code check', async () => {
        await startServerWithSchema(OTP_APP, { freshDatabase: true, rateLimitWindowSeconds: 60 })
        const owner = mailpit.email('regression-burst-owner')
        await signUp({ email: owner, password: 'TestPassword123!', name: 'Burst Owner' })
        await signOut()
        const sent = await page.request.post('/api/auth/email-otp/send-verification-otp', {
          data: { email: owner, type: 'sign-in' },
        })
        expect(sent.status()).toBe(200)
        const code = await readMailedCode(mailpit, owner)
        const answers = await Promise.all(
          Array.from({ length: 30 }, () =>
            page.request.post('/api/auth/sign-in/email-otp', {
              data: { email: owner, otp: wrongCode(code) },
            })
          )
        )
        const checked = answers.filter((answer) => answer.status() !== 429)
        expect(checked.length).toBeGreaterThan(0)
        expect(checked.length).toBeLessThanOrEqual(10)
        for (const answer of checked) expect(answer.ok()).toBe(false)
        const refused = answers.filter((answer) => answer.status() === 429)
        expect(refused.length).toBeGreaterThanOrEqual(20)
        for (const answer of refused) {
          expect((await answer.json()).code).toBe('TOO_MANY_CODE_ATTEMPTS')
        }
        await expectSignedOut(page.request)
      })

      // ── Story: API-AUTH-SECURITY-ENFORCEMENT-REGRESSION-2 ──
      {
        const { schema, explicitSecret } =
          await test.step('API-AUTH-SECURITY-ENFORCEMENT-REGRESSION-2: the auth secret is explicit-first and otherwise derived from the root secret', async () => {
            const schema = {
              name: 'auth-secret-regression',
              auth: { strategies: [{ type: 'emailAndPassword' }] },
            } as const
            const explicitSecret = 'explicit-operator-auth-secret-32-chars-long'
            return { schema, explicitSecret }
          })

        // One database carries the three steps below, in this order: each boot
        // after the first is a restart under a different secret, which is what
        // each criterion is about. -002 goes first so its derived secret starts
        // on a database holding no signing key minted under another secret.
        await test.step('API-AUTH-SECRET-002: with no AUTH_SECRET the session tracks the root secret', async () => {
          await startServerWithSchema(schema, {
            freshDatabase: true,
            env: { AUTH_SECRET: '', SOVRIUM_ENCRYPTION_KEY: 'regression-derived-root-alpha' },
          })
          await createAuthenticatedUser({ email: 'bob@example.com' })

          // Re-boot: the session must survive a restart under the same derived secret
          await startServerWithSchema(schema, {
            env: { AUTH_SECRET: '', SOVRIUM_ENCRYPTION_KEY: 'regression-derived-root-alpha' },
          })
          const same = await request.get('/api/auth/get-session')
          expect((await same.json())?.user?.email).toBe('bob@example.com')

          await startServerWithSchema(schema, {
            env: { AUTH_SECRET: '', SOVRIUM_ENCRYPTION_KEY: 'regression-derived-root-beta' },
          })
          const other = await request.get('/api/auth/get-session')
          expect((await other.json())?.user).toBeFalsy()
        })

        await test.step('API-AUTH-SECRET-001: an explicit AUTH_SECRET survives a root-secret change', async () => {
          await startServerWithSchema(schema, {
            env: { AUTH_SECRET: explicitSecret, SOVRIUM_ENCRYPTION_KEY: 'regression-root-before' },
          })
          await createAuthenticatedUser({ email: 'alice@example.com' })
          await startServerWithSchema(schema, {
            env: { AUTH_SECRET: explicitSecret, SOVRIUM_ENCRYPTION_KEY: 'regression-root-after' },
          })
          const after = await request.get('/api/auth/get-session')
          expect((await after.json())?.user?.email).toBe('alice@example.com')
        })

        await test.step('API-AUTH-SECRET-003: a changed auth secret regenerates unreadable JWT signing keys instead of answering 500', async () => {
          // GIVEN: the signing keys of the server above, minted under the
          // explicit secret. The signing key is minted LAZILY, on the first
          // request that needs to sign: a token issue, never a session read.
          const firstToken = await request.get('/api/auth/token')
          expect(firstToken.status()).toBe(200)
          const before = await executeQuery('SELECT id FROM auth.jwks')
          expect(
            before.rows.length,
            'a signing key must exist under the first secret, or this step proves nothing'
          ).toBeGreaterThan(0)
          const staleKeyIds = before.rows.map((row) => String(row['id']))

          // WHEN: the same database is served under a DIFFERENT auth secret and
          // somebody signs in, so there is a genuinely valid session to answer.
          await startServerWithSchema(schema, {
            env: {
              AUTH_SECRET: 'jwks-rekey-secret-after-32-chars',
              SOVRIUM_ENCRYPTION_KEY: 'regression-root-after',
            },
          })
          await createAuthenticatedUser({ email: 'dave@example.com' })

          // THEN: the session resolves.
          const session = await request.get('/api/auth/get-session')
          expect(session.status()).toBe(200)
          expect((await session.json())?.user?.email).toBe('dave@example.com')

          // AND: a token is signed for that session: the request that decrypts
          // the latest signing key, and so the one a stale key would fail.
          const token = await request.get('/api/auth/token')
          expect(token.status()).toBe(200)
          expect(typeof (await token.json())?.token).toBe('string')

          // AND: the unreadable rows are GONE, not merely joined by a new one.
          const survivingIds = (await executeQuery('SELECT id FROM auth.jwks')).rows.map((row) =>
            String(row['id'])
          )
          staleKeyIds.forEach((staleId) => expect(survivingIds).not.toContain(staleId))
        })
      }
    }
  )
})
