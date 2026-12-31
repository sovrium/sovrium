/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * E2E specs for operator password recovery on the Native Admin Dashboard.
 *
 * Source story: docs/user-stories/as-business-admin/admin/dashboard/password-reset.md
 * Sibling surface: specs/admin/dashboard/login.spec.ts (owns the sign-in card and
 *   the `ADMIN-DASHBOARD-LOGIN-009` entry-point link into this flow).
 *
 * Why a sibling file and not an extension of `login.spec.ts`: this flow needs a
 * full Mailpit round-trip (request → email → tokenized link → new password). That
 * is slow and mail-dependent, and `login.spec.ts` guards the console's most
 * load-bearing regression — the one that must stay fast and deterministic. One
 * user story per spec file is also the established shape across
 * `specs/admin/dashboard/`.
 *
 * The way out of a forgotten password is two pages of the embedded dashboard config
 * (`/_admin/forgot-password`, `/_admin/reset-password`), and the public carve-out is an
 * EXACT-MATCH set: those two and `/_admin/login`.
 *
 * Two contracts are asserted here that come from the Better Auth source, not from
 * Sovrium code, and are not Sovrium's to change:
 *
 *  1. ANTI-ENUMERATION. `POST /api/auth/request-password-reset` always answers
 *     200, even for an address with no account ("If this email exists in our
 *     system, check your email for the reset link"). The banner is phrased
 *     conditionally to match, and `-004` asserts the known and unknown responses
 *     are character-for-character identical.
 *  2. SINGLE-USE TOKENS, 1-HOUR EXPIRY. The reset handler consumes the
 *     verification value BEFORE changing the password, and Sovrium sets no
 *     `resetPasswordTokenExpiresIn` override (Better Auth default `60 * 60`).
 *     The page copy states both; the specs assert the copy.
 *
 * Standing rule S1 holds: the carve-out is exact-match, never prefix: `/_admin` and
 * every `/_admin/{domain}` surface stay 404-anonymous (`-002`).
 * `/_admin/reset-password` is additionally exempt from the signed-in redirect that
 * `/_admin/login` and `/_admin/forgot-password` carry — bouncing a signed-in admin off
 * that page would swallow the token and strand the reset half-finished (`-007`).
 *
 * When SMTP is unconfigured the entry-point link is pruned from the sign-in card,
 * and the two recovery pages say recovery by email is not set up here, drawing no
 * form (`-008`, DEC-1505): a recovery flow that silently cannot mail is worse than
 * no recovery flow at all, and a bookmarked address told why is better than a 404.
 *
 * SELECTOR NOTE: the success banner is `[data-success]`, never a bare
 * `getByRole('status')` — `showSuccessToast` paints its own `role="status"`
 * container, so an unscoped role query is ambiguous under strict mode.
 */

import { createServer } from 'node:net'
import { test, expect } from '@/specs/fixtures'
import { extractUrlFromEmail } from '@/specs/fixtures/email'
import { waitForIslandReady } from '@/specs/fixtures/island'
import type { MailpitEmail } from '@/specs/fixtures/email'

// Stays on the spawned server: its emailed reset link points at a server port the in-process re-boots no longer serve.

const ADMIN = { password: 'AdminPass123!', name: 'Dashboard Admin' }

/**
 * Env for a server whose emailed links are actually navigable.
 *
 * Better Auth builds the reset URL from `BASE_URL || http://localhost:${PORT}`,
 * resolved when the auth instance is CONSTRUCTED. The E2E fixture spawns with
 * `PORT: '0'` so Bun can pick a free port — but the real port is only assigned
 * later by `Bun.serve()`, so at construction time it is genuinely unknowable and
 * every emailed link comes out as `http://localhost:0` (`net::ERR_UNSAFE_PORT`).
 *
 * This is a fixture limitation, not a product defect: a real deployment always
 * sets `BASE_URL`, which is the sole source of the emailed origin. Every spec that
 * follows a link binds a known port and a matching `BASE_URL`, exactly as a deployment
 * does.
 *
 * The port is RESERVED, never hard-coded: a literal pin lands inside Linux's
 * ephemeral range (32768-60999), where a transient outbound socket can hold it,
 * and a `PORT` set on purpose refuses a busy port instead of moving. A fresh
 * reservation per spec also keeps the file correct under `mode: 'parallel'`.
 */
const boundOrigin = async () => {
  const port = await reserveLoopbackPort()
  return {
    PORT: String(port),
    // 127.0.0.1, the host the harness binds and the page addresses: an emailed
    // link on `localhost` would land in a different cookie jar than the session.
    BASE_URL: `http://127.0.0.1:${port}`,
  }
}

/**
 * Reserve a free TCP port by binding port 0 on `127.0.0.1` and closing again,
 * then confirm it is also free on `::1`: the server's `localhost` can resolve to
 * either, and a bare `listen(0)` binds `::` alone on macOS (`v6only=1`), so it
 * could hand back a port another process holds on IPv4.
 */
async function reserveLoopbackPort(): Promise<number> {
  for (let attempt = 0; attempt < 20; attempt++) {
    const port = await new Promise<number>((resolve, reject) => {
      const probe = createServer()
      probe.unref()
      probe.on('error', reject)
      probe.listen(0, '127.0.0.1', () => {
        const address = probe.address()
        const bound = typeof address === 'object' && address ? address.port : 0
        probe.close(() => resolve(bound))
      })
    })
    const freeOnIpv6 = await new Promise<boolean>((resolve) => {
      const probe = createServer()
      probe.unref()
      probe.on('error', (error: NodeJS.ErrnoException) => resolve(error.code !== 'EADDRINUSE'))
      probe.listen(port, '::1', () => probe.close(() => resolve(true)))
    })
    if (freeOnIpv6) return port
  }
  throw new Error('no port free on both loopback addresses after 20 attempts')
}

/** Matches the Better Auth reset email regardless of the active locale/template. */
const isResetEmailTo = (address: string) => (e: MailpitEmail) =>
  e.To[0]?.Address === address &&
  (e.Subject.toLowerCase().includes('password') || e.Subject.toLowerCase().includes('reset'))

/**
 * A minimal operator app. The recovery pages are NOT in the operator's config —
 * they ship in the embedded, auto-mounted dashboard config — so even a zero-page
 * app must expose them.
 */
const dashboardApp = {
  name: 'admin-dashboard-password-reset-app',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
} as const

test.describe('US-ADMIN-DASHBOARD-PASSWORD-RESET: operator password recovery in front of the 404-anonymous console', () => {
  test(
    'ADMIN-DASHBOARD-PASSWORD-RESET-001: anonymous GET /_admin/forgot-password renders the recovery request form (200)',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a booted app with email/password auth and an admin bootstrapped
      await startServerWithSchema(dashboardApp, {
        adminBootstrap: { ...ADMIN, email: 'admin@example.com' },
      })

      // WHEN: an anonymous operator who cannot sign in opens the recovery route
      const response = await page.goto('/_admin/forgot-password')

      // THEN: the route is public (200) — an operator locked out of the console
      // must be able to reach it without a session
      expect(response?.status()).toBe(200)

      // AND: it renders the request form — a single email field, the
      // submit, and a way back to the sign-in card
      await expect(page.getByRole('heading', { name: 'Forgot password', level: 1 })).toBeVisible()
      await expect(page.getByLabel('Email address')).toBeVisible()
      await expect(page.getByRole('button', { name: 'Send the link' })).toBeVisible()
      await expect(page.getByRole('link', { name: 'Back to sign in' })).toBeVisible()

      // AND: the copy sets the expectation before the operator submits — what the
      // link is for, and that it expires in an hour (Better Auth's `60 * 60`
      // default, which Sovrium does not override)
      await expect(page.getByText('We’ll send you a link to set a new password.')).toBeVisible()
      await expect(page.getByText('The link expires after one hour.')).toBeVisible()

      // AND: the page is titled — for the HOST app, `$app.label` first, so the
      // operator recovers the console they meant — and de-indexed: a recovery
      // surface must never be crawled into a search index
      await expect(page).toHaveTitle('Admin Dashboard Password Reset App — Forgot password')
      await expect(page.locator('meta[name="robots"]')).toHaveAttribute('content', /noindex/)
    }
  )

  test(
    'ADMIN-DASHBOARD-PASSWORD-RESET-002: the recovery carve-out is exact-match — anonymous GET /_admin is still 404 (S1)',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a booted app with an admin bootstrapped
      await startServerWithSchema(dashboardApp, {
        adminBootstrap: { ...ADMIN, email: 'admin@example.com' },
      })

      // WHEN: an anonymous visitor requests the two public recovery paths, the console
      // root, and a gated sub-surface
      const forgot = await page.goto('/_admin/forgot-password')
      const reset = await page.goto('/_admin/reset-password')
      const root = await page.goto('/_admin')
      const gatedSurface = await page.goto('/_admin/records')

      // THEN: only the two recovery paths opened up
      expect(forgot?.status()).toBe(200)
      expect(reset?.status()).toBe(200)

      // AND: S1 holds — the console root and every gated surface still 404 for
      // anonymous callers. This is the assertion that catches a prefix-match carve-out
      // (`startsWith('/_admin/')`), which would silently expose the whole console.
      expect(root?.status()).toBe(404)
      expect(gatedSurface?.status()).toBe(404)
    }
  )

  test(
    'ADMIN-DASHBOARD-PASSWORD-RESET-003: a known operator address gets the confirmation and a real reset email',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, mailpit }) => {
      // GIVEN: a booted app whose bootstrapped admin owns a real, deliverable address
      const adminEmail = mailpit.email('operator')
      await startServerWithSchema(dashboardApp, { adminBootstrap: { ...ADMIN, email: adminEmail } })

      // WHEN: the operator submits their own address on the recovery form
      await page.goto('/_admin/forgot-password')
      await page.getByLabel('Email address').fill(adminEmail)
      await page.getByRole('button', { name: 'Send the link' }).click()

      // THEN: the form answers in the console's own voice, with the conditional
      // "If an account exists for that address" banner. `[data-success]`, not
      // `getByRole('status')`: the toast container also carries `role="status"`.
      const banner = page.locator('[data-success]')
      await expect(banner).toBeVisible()
      await expect(banner).toContainText('If an account exists for that address')
      await expect(banner).toContainText('reset link')

      // AND: an actual reset email is delivered — the banner is not a lie. Its
      // link carries the token as a path segment, `/reset-password/<token>`;
      // following it lands on the console form with the token handed over
      // (-005 follows it)
      const email = await mailpit.waitForEmail(isResetEmailTo(adminEmail))
      expect(email).toBeDefined()
      const resetLink = extractUrlFromEmail(email.HTML, /\/reset-password\//)
      expect(resetLink).not.toBeNull()
      expect(new URL(resetLink!).pathname).toMatch(/\/reset-password\/[A-Za-z0-9_-]{16,}$/)
    }
  )

  test(
    'ADMIN-DASHBOARD-PASSWORD-RESET-004: an unknown address gets the identical banner and no email (anti-enumeration)',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, mailpit }) => {
      // GIVEN: a booted app with exactly one real operator address; a second
      // address that has never been registered
      const adminEmail = mailpit.email('operator')
      const unknownEmail = mailpit.email('ghost')
      await startServerWithSchema(dashboardApp, { adminBootstrap: { ...ADMIN, email: adminEmail } })

      // WHEN: an attacker probes the UNKNOWN address first
      await page.goto('/_admin/forgot-password')
      await page.getByLabel('Email address').fill(unknownEmail)
      await page.getByRole('button', { name: 'Send the link' }).click()
      const unknownBanner = page.locator('[data-success]')
      await expect(unknownBanner).toBeVisible()
      const unknownText = (await unknownBanner.textContent())?.trim()

      // AND: then probes the KNOWN address on the same form
      await page.goto('/_admin/forgot-password')
      await page.getByLabel('Email address').fill(adminEmail)
      await page.getByRole('button', { name: 'Send the link' }).click()
      const knownBanner = page.locator('[data-success]')
      await expect(knownBanner).toBeVisible()
      const knownText = (await knownBanner.textContent())?.trim()

      // THEN: the two responses are character-for-character identical. The UI
      // leaks no account-existence signal — matching Better Auth's always-200
      // contract on `POST /api/auth/request-password-reset`.
      expect(unknownText).toBe(knownText)
      expect(knownText).toContain('If an account exists for that address')

      // AND: the difference is invisible only in the UI, not in reality — the
      // known address really is mailed. Waiting for THIS email is the control:
      // it proves the mail pipeline was live during both probes, so the absence
      // below is a genuine absence and not a slow queue.
      const delivered = await mailpit.waitForEmail(isResetEmailTo(adminEmail))
      expect(delivered).toBeDefined()

      // AND: nothing was ever sent to the unknown address
      const namespaced = await mailpit.getEmails()
      const toGhost = namespaced.filter((e) => e.To.some((t) => t.Address === unknownEmail))
      expect(toGhost).toHaveLength(0)
    }
  )

  test(
    'ADMIN-DASHBOARD-PASSWORD-RESET-005: the emailed link lands on /_admin/reset-password carrying the token (200, English form)',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, mailpit }) => {
      // GIVEN: an operator who has requested a recovery link THROUGH THE FORM —
      // the request must go through the island, because the island is what
      // supplies the `redirectTo` under test. The server is bound to a known
      // origin so the emailed link is navigable (see `boundOrigin`).
      const adminEmail = mailpit.email('operator')
      await startServerWithSchema(dashboardApp, {
        adminBootstrap: { ...ADMIN, email: adminEmail },
        env: await boundOrigin(),
      })
      await page.goto('/_admin/forgot-password')
      await page.getByLabel('Email address').fill(adminEmail)
      await page.getByRole('button', { name: 'Send the link' }).click()
      const email = await mailpit.waitForEmail(isResetEmailTo(adminEmail))

      // THEN: the emailed link points BACK INTO the console. A link to a path the app
      // does not serve would strand the operator at a 404.
      const resetUrl = extractUrlFromEmail(email.HTML, /reset-password/)
      expect(resetUrl).not.toBeNull()
      expect(decodeURIComponent(resetUrl!)).toContain('/_admin/reset-password')

      // WHEN: the operator clicks the link in their mail client
      const response = await page.goto(resetUrl!)

      // THEN: Better Auth hands off to the callback URL with the token appended,
      // and the console serves the completion form (200) — publicly, since
      // an operator following a reset link has no session by definition
      expect(response?.status()).toBe(200)
      await expect(page).toHaveURL(/\/_admin\/reset-password\?.*token=/)
      await expect(page.getByRole('heading', { name: 'New password', level: 1 })).toBeVisible()
      await expect(page.getByLabel('New password')).toBeVisible()
      await expect(page.getByRole('button', { name: 'Save the password' })).toBeVisible()

      // AND: the copy warns that the link is single-use — Better Auth consumes the
      // verification value BEFORE changing the password, so a replay is dead
      await expect(page.getByText('This link works only once.')).toBeVisible()
    }
  )

  test(
    'ADMIN-DASHBOARD-PASSWORD-RESET-006: a new password is accepted, returns the operator to sign-in, and replaces the old one',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signOut, mailpit }) => {
      // GIVEN: the PRIMARY recovery case — an operator with NO session (they
      // could not sign in, which is why they are here) holding a fresh link
      const adminEmail = mailpit.email('operator')
      const newPassword = 'RecoveredPass456!'
      await startServerWithSchema(dashboardApp, {
        adminBootstrap: { ...ADMIN, email: adminEmail },
        env: await boundOrigin(),
      })
      await page.goto('/_admin/forgot-password')
      await page.getByLabel('Email address').fill(adminEmail)
      await page.getByRole('button', { name: 'Send the link' }).click()
      const email = await mailpit.waitForEmail(isResetEmailTo(adminEmail))
      const resetUrl = extractUrlFromEmail(email.HTML, /reset-password/)
      await page.goto(resetUrl!)

      // WHEN: they choose a new password
      await page.getByLabel('New password').fill(newPassword)
      await page.getByRole('button', { name: 'Save the password' }).click()

      // THEN: this sessionless operator is returned to the sign-in card — the
      // recovery flow ends exactly where the credential they just set is usable.
      // (An operator who still HOLDS a session lands in the console instead,
      // because `/_admin/login` bounces them per ADMIN-DASHBOARD-LOGIN-004 —
      // that variant is covered by -007.)
      await expect(page).toHaveURL(/\/_admin\/login$/)

      // AND: the NEW password really works — it signs them into the console.
      // The landing was a client-side `location.assign`, so wait for the sign-in
      // island to finish hydrating before typing: filling the SSR skeleton loses
      // the values when React swaps it in, and the form submits empty.
      await waitForIslandReady(page, '[data-island="auth-form"]')
      await page.getByLabel('Email address').fill(adminEmail)
      await page.getByLabel('Password').fill(newPassword)
      await page.getByRole('button', { name: 'Sign in' }).click()
      await expect(page).toHaveURL('/_admin')
      await expect(page.getByRole('main')).toBeVisible()

      // AND: the OLD password no longer works — the reset REPLACED the credential
      // rather than adding a second valid one
      await signOut()
      await page.goto('/_admin/login')
      await page.getByLabel('Email address').fill(adminEmail)
      await page.getByLabel('Password').fill(ADMIN.password)
      await page.getByRole('button', { name: 'Sign in' }).click()
      await expect(page.locator('[data-error][role="alert"]')).toBeVisible()
      await expect(page).toHaveURL(/\/_admin\/login$/)
    }
  )

  test(
    'ADMIN-DASHBOARD-PASSWORD-RESET-007: a signed-in admin opening the reset link is NOT redirected — the token survives',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn, mailpit }) => {
      // GIVEN: an operator who requested a recovery link and then remembered their
      // password and signed in anyway — a mundane, entirely reachable state
      const adminEmail = mailpit.email('operator')
      const newPassword = 'RecoveredPass456!'
      await startServerWithSchema(dashboardApp, {
        adminBootstrap: { ...ADMIN, email: adminEmail },
        env: await boundOrigin(),
      })
      await page.goto('/_admin/forgot-password')
      await page.getByLabel('Email address').fill(adminEmail)
      await page.getByRole('button', { name: 'Send the link' }).click()
      const email = await mailpit.waitForEmail(isResetEmailTo(adminEmail))
      const resetUrl = extractUrlFromEmail(email.HTML, /reset-password/)
      await signIn({ email: adminEmail, password: ADMIN.password })

      // WHEN: the SIGNED-IN admin opens the emailed reset link
      const response = await page.goto(resetUrl!)

      // THEN: they are NOT bounced to `/_admin`. `/_admin/login` and
      // `/_admin/forgot-password` redirect a signed-in admin away (there is
      // nothing there for them), but `/_admin/reset-password` must not: the
      // redirect would discard the `?token=` and strand the reset half-finished,
      // with the operator holding a link that silently does nothing.
      expect(response?.status()).toBe(200)
      await expect(page).toHaveURL(/\/_admin\/reset-password\?.*token=/)
      await expect(page.getByRole('heading', { name: 'New password', level: 1 })).toBeVisible()

      // AND: the token is not merely present in the URL — it still WORKS. Setting
      // the password succeeds and completes the flow, proving nothing consumed or
      // invalidated it on the way through the signed-in request.
      //
      // This operator lands on the SIGN-IN CARD: a password reset signs every
      // session of the account out, the one they were holding included, so the
      // configured `navigate: /_admin/login` shows them the form. Landing here
      // also PROVES the reset succeeded: a rejected token paints an error banner
      // and never navigates at all.
      await page.getByLabel('New password').fill(newPassword)
      await page.getByRole('button', { name: 'Save the password' }).click()
      await expect(page).toHaveURL('/_admin/login')
      await expect(page.getByRole('button', { name: 'Sign in' })).toBeVisible()
    }
  )

  test(
    'ADMIN-DASHBOARD-PASSWORD-RESET-008: with SMTP unconfigured no email recovery is offered: no link on the sign-in card, and the recovery pages say recovery by email is not set up and lead back to sign-in, with no form',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a booted app with NO outgoing mail. `isEmailConfigured()` reads
      // `SMTP_HOST`, and the fixture always wires Mailpit — so the absence has to
      // be forced with an empty value, which is falsy for that check.
      await startServerWithSchema(dashboardApp, {
        adminBootstrap: { ...ADMIN, email: 'admin@example.com' },
        env: { SMTP_HOST: '' },
      })

      // WHEN: an operator opens the sign-in card
      const login = await page.goto('/_admin/login')

      // THEN: sign-in is untouched — losing mail must not cost the operator their
      // way in
      expect(login?.status()).toBe(200)
      await expect(page.getByRole('button', { name: 'Sign in' })).toBeVisible()

      // AND: the sign-in card offers no recovery link: a link to a form whose
      // email never leaves is a dead end
      await expect(page.getByRole('link', { name: 'Forgot your password?' })).toHaveCount(0)

      // WHEN: the operator opens a bookmarked recovery address
      const forgot = await page.goto('/_admin/forgot-password')

      // THEN: the page answers and says, in words, why there is no recovery here,
      // rather than "page not found" (DEC-1505 point 3)
      expect(forgot?.status()).toBe(200)
      await expect(page.getByText(/recovery by email is not set up/i)).toBeVisible()

      // AND: it draws no request form, so nothing can be typed into a dead end,
      // and leads back to sign-in
      await expect(page.getByLabel('Email address')).toHaveCount(0)
      await expect(page.locator('form')).toHaveCount(0)
      await expect(page.getByRole('link', { name: 'Back to sign in' })).toHaveAttribute(
        'href',
        '/_admin/login'
      )

      // WHEN: the reset page is opened with no link
      const reset = await page.goto('/_admin/reset-password')

      // THEN: it answers, says the link is missing, and offers no new link, since
      // no new link could be mailed; the way back to sign-in stays
      expect(reset?.status()).toBe(200)
      await expect(page.getByText('This link is missing or has expired.')).toBeVisible()
      await expect(page.getByRole('link', { name: 'Ask for a new one' })).toHaveCount(0)
      await expect(page.getByRole('link', { name: 'Back to sign in' })).toBeVisible()
    }
  )

  // The `auth-form` island carries the address from a completed reset to the sign-in
  // form.
  test(
    'ADMIN-DASHBOARD-PASSWORD-RESET-009: after a reset completed on the same browser, the sign-in page opens with the email filled in and the password field focused, and a later sign-in page is empty again',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, mailpit }) => {
      // GIVEN: an operator with no session who requests a link, follows it, and
      // chooses a new password — all in this browser
      const adminEmail = mailpit.email('operator')
      await startServerWithSchema(dashboardApp, {
        adminBootstrap: { ...ADMIN, email: adminEmail },
        env: await boundOrigin(),
      })
      await page.goto('/_admin/forgot-password')
      await page.getByLabel('Email address').fill(adminEmail)
      await page.getByRole('button', { name: 'Send the link' }).click()
      const email = await mailpit.waitForEmail(isResetEmailTo(adminEmail))
      await page.goto(extractUrlFromEmail(email.HTML, /reset-password/)!)

      // WHEN: the new password is saved and the operator lands on the sign-in card
      await page.getByLabel('New password').fill('RecoveredPass456!')
      await page.getByRole('button', { name: 'Save the password' }).click()
      await expect(page).toHaveURL(/\/_admin\/login$/)
      await waitForIslandReady(page, '[data-island="auth-form"]')

      // THEN: the address they typed on the request form is already filled in,
      // and the cursor waits in the password field
      await expect(page.getByLabel('Email address')).toHaveValue(adminEmail)
      await expect(page.getByLabel('Password')).toBeFocused()

      // AND: the hint was spent — the next visit to the sign-in card is empty
      await page.goto('/_admin/login')
      await waitForIslandReady(page, '[data-island="auth-form"]')
      await expect(page.getByLabel('Email address')).toHaveValue('')
    }
  )

  test(
    'ADMIN-DASHBOARD-PASSWORD-RESET-010: a sign-in page opened without a completed reset has an empty email field',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, mailpit }) => {
      // GIVEN: an operator who asked for a recovery link but never set a new
      // password — the address is remembered, but no reset completed
      const adminEmail = mailpit.email('operator')
      await startServerWithSchema(dashboardApp, {
        adminBootstrap: { ...ADMIN, email: adminEmail },
      })
      await page.goto('/_admin/forgot-password')
      await page.getByLabel('Email address').fill(adminEmail)
      await page.getByRole('button', { name: 'Send the link' }).click()
      await expect(page.locator('[data-success]')).toBeVisible()

      // WHEN: they open the sign-in card instead
      await page.goto('/_admin/login')
      await waitForIslandReady(page, '[data-island="auth-form"]')

      // THEN: nothing is pre-filled — only a completed reset hands the address on
      await expect(page.getByLabel('Email address')).toHaveValue('')
      await expect(page.getByRole('button', { name: 'Sign in' })).toBeVisible()
    }
  )

  test(
    'ADMIN-DASHBOARD-PASSWORD-RESET-011: on an app requiring 12 characters, the reset page reached from the emailed link states "At least 12 characters" under the new password',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, mailpit }) => {
      // GIVEN: an operator on an app whose email-and-password strategy requires
      // at least 12 characters, holding a fresh recovery link (bound origin, so
      // the emailed link is navigable — see `boundOrigin`)
      const adminEmail = mailpit.email('operator')
      await startServerWithSchema(
        {
          ...dashboardApp,
          auth: { strategies: [{ type: 'emailAndPassword', minPasswordLength: 12 }] },
        },
        { adminBootstrap: { ...ADMIN, email: adminEmail }, env: await boundOrigin() }
      )
      await page.goto('/_admin/forgot-password')
      await page.getByLabel('Email address').fill(adminEmail)
      await page.getByRole('button', { name: 'Send the link' }).click()
      const email = await mailpit.waitForEmail(isResetEmailTo(adminEmail))
      const resetUrl = extractUrlFromEmail(email.HTML, /reset-password/)
      expect(resetUrl).not.toBeNull()

      // WHEN: they follow it to the console's reset page
      await page.goto(resetUrl!)
      await expect(page).toHaveURL(/\/_admin\/reset-password\?.*token=/)

      // THEN: the rule under the new password is the one the server will apply
      // to it — 12, not the default 8 — so the first attempt is not refused
      await expect(page.getByLabel('New password')).toHaveAccessibleDescription(
        'At least 12 characters'
      )
      await expect(page.getByText('At least 8 characters')).toHaveCount(0)
    }
  )

  test(
    'ADMIN-DASHBOARD-PASSWORD-RESET-012: on an instance that can send mail, a wrong password states the failure, and the recovery link sits inside that message',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, mailpit }) => {
      // GIVEN: an instance with outgoing mail
      const adminEmail = mailpit.email('operator')
      await startServerWithSchema(dashboardApp, {
        adminBootstrap: { ...ADMIN, email: adminEmail },
      })
      await page.goto('/_admin/login')

      // WHEN: an operator signs in with the wrong password
      await page.getByLabel('Email').fill(adminEmail)
      await page.getByLabel('Password').fill('NotThePassword123!')
      await page.getByRole('button', { name: 'Sign in' }).click()

      // THEN: the alert is two lines, the fact then the next step
      const alert = page.getByRole('alert')
      await expect(alert).toContainText('Email or password didn’t match.')
      await expect(alert).toContainText('Check both, or reset your password.')

      // AND: the next step is the way out, not a link elsewhere on the card
      await expect(alert.getByRole('link', { name: 'reset your password' })).toHaveAttribute(
        'href',
        '/_admin/forgot-password'
      )
    }
  )

  test(
    'ADMIN-DASHBOARD-PASSWORD-RESET-013: the reset page opened with no token draws no password form, says the link is missing or expired, and offers to ask for a new one',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, mailpit }) => {
      // GIVEN: an instance with outgoing mail
      await startServerWithSchema(dashboardApp, {
        adminBootstrap: { ...ADMIN, email: mailpit.email('operator') },
      })

      // WHEN: someone opens the reset page with no token in the address
      const response = await page.goto('/_admin/reset-password')

      // THEN: the page answers, and states the problem as its heading
      expect(response?.status()).toBe(200)
      await expect(
        page.getByRole('heading', { name: 'This link is missing or has expired.' })
      ).toBeVisible()

      // AND: nothing can be submitted, and no line promises a single-use link
      await expect(page.getByLabel('New password')).toHaveCount(0)
      await expect(page.getByRole('button', { name: 'Set new password' })).toHaveCount(0)
      await expect(page.getByText('works only once')).toHaveCount(0)

      // AND: the way forward and the way back are both links
      await expect(page.getByRole('link', { name: 'Ask for a new one' })).toHaveAttribute(
        'href',
        '/_admin/forgot-password'
      )
      await expect(page.getByRole('link', { name: 'Back to sign in' })).toBeVisible()

      // WHEN: the address carries a token
      await page.goto('/_admin/reset-password?token=emailed-token-value')

      // THEN (control): the form is there, and the missing-link statement is not
      await expect(page.getByLabel('New password')).toBeVisible()
      await expect(
        page.getByRole('heading', { name: 'This link is missing or has expired.' })
      ).toHaveCount(0)
    }
  )

  // ==========================================================================
  // REGRESSION (@regression) — one optimized workflow across the whole surface.
  //
  // Token economy: `POST /api/auth/request-password-reset` is per-IP rate
  // limited, so the flow requests exactly THREE links (one in -003, two in -004)
  // and consumes exactly ONE token. -007 visits the link while signed in and
  // -006 then spends that same token — so -006 succeeding IS the proof that
  // -007's signed-in visit did not swallow it.
  //
  // The -009 step needs a reset completed with no session, so it restarts on a
  // fresh server and a fresh address before -008.
  //
  // The -011 step needs an app requiring 12 characters, so it restarts on that
  // app with a fresh database and a fresh address, also before -008.
  //
  // The -008 step needs a mail-less server, so it restarts with `SMTP_HOST: ''`
  // and signs out first (a signed-in admin would be redirected off the login
  // page by `ADMIN-DASHBOARD-LOGIN-004` and never see the card).
  // ==========================================================================
  test(
    'ADMIN-DASHBOARD-PASSWORD-RESET-REGRESSION: an operator recovers a forgotten password end to end — public request form, identical anti-enumeration banner, emailed link back into the console, new password accepted — while /_admin stays 404 and the surface disappears without SMTP',
    { tag: ['@regression', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn, signOut, mailpit }) => {
      test.setTimeout(180_000)

      const adminEmail = mailpit.email('operator')
      const unknownEmail = mailpit.email('ghost')
      const newPassword = 'RecoveredPass456!'
      let resetUrl: string | null = null
      let unknownText: string | undefined

      await test.step('ADMIN-DASHBOARD-PASSWORD-RESET-001: anonymous GET /_admin/forgot-password renders the recovery request form (200)', async () => {
        await startServerWithSchema(dashboardApp, {
          adminBootstrap: { ...ADMIN, email: adminEmail },
          env: await boundOrigin(),
        })
        const response = await page.goto('/_admin/forgot-password')
        expect(response?.status()).toBe(200)
        await expect(page.getByRole('heading', { name: 'Forgot password', level: 1 })).toBeVisible()
        await expect(page.getByLabel('Email address')).toBeVisible()
        await expect(page.getByRole('button', { name: 'Send the link' })).toBeVisible()
        await expect(page).toHaveTitle('Admin Dashboard Password Reset App — Forgot password')
      })

      await test.step('ADMIN-DASHBOARD-PASSWORD-RESET-002: the recovery carve-out is exact-match — anonymous GET /_admin is still 404 (S1)', async () => {
        const reset = await page.goto('/_admin/reset-password')
        const root = await page.goto('/_admin')
        const gatedSurface = await page.goto('/_admin/records')
        expect(reset?.status()).toBe(200)
        expect(root?.status()).toBe(404)
        expect(gatedSurface?.status()).toBe(404)
      })

      await test.step('ADMIN-DASHBOARD-PASSWORD-RESET-004: an unknown address gets the identical banner and no email (anti-enumeration)', async () => {
        await page.goto('/_admin/forgot-password')
        await page.getByLabel('Email address').fill(unknownEmail)
        await page.getByRole('button', { name: 'Send the link' }).click()
        const banner = page.locator('[data-success]')
        await expect(banner).toBeVisible()
        unknownText = (await banner.textContent())?.trim()
        expect(unknownText).toContain('If an account exists for that address')
      })

      await test.step('ADMIN-DASHBOARD-PASSWORD-RESET-003: a known operator address gets the identical confirmation and a real reset email', async () => {
        await page.goto('/_admin/forgot-password')
        await page.getByLabel('Email address').fill(adminEmail)
        await page.getByRole('button', { name: 'Send the link' }).click()
        const banner = page.locator('[data-success]')
        await expect(banner).toBeVisible()

        // The anti-enumeration comparison: known and unknown are indistinguishable
        const knownText = (await banner.textContent())?.trim()
        expect(knownText).toBe(unknownText)

        // ...but only the known address is actually mailed
        const email = await mailpit.waitForEmail(isResetEmailTo(adminEmail))
        expect(email).toBeDefined()
        const namespaced = await mailpit.getEmails()
        expect(namespaced.filter((e) => e.To.some((t) => t.Address === unknownEmail))).toHaveLength(
          0
        )

        resetUrl = extractUrlFromEmail(email.HTML, /reset-password/)
        expect(resetUrl).not.toBeNull()
      })

      await test.step('ADMIN-DASHBOARD-PASSWORD-RESET-005: the emailed link lands on /_admin/reset-password carrying the token (200, English form)', async () => {
        expect(decodeURIComponent(resetUrl!)).toContain('/_admin/reset-password')
        const response = await page.goto(resetUrl!)
        expect(response?.status()).toBe(200)
        await expect(page).toHaveURL(/\/_admin\/reset-password\?.*token=/)
        await expect(page.getByRole('heading', { name: 'New password', level: 1 })).toBeVisible()
        await expect(page.getByRole('button', { name: 'Save the password' })).toBeVisible()
      })

      await test.step('ADMIN-DASHBOARD-PASSWORD-RESET-013: the reset page opened with no token draws no password form, says the link is missing or expired, and offers to ask for a new one', async () => {
        const response = await page.goto('/_admin/reset-password')
        expect(response?.status()).toBe(200)
        await expect(
          page.getByRole('heading', { name: 'This link is missing or has expired.' })
        ).toBeVisible()
        await expect(page.getByLabel('New password')).toHaveCount(0)
        await expect(page.getByRole('button', { name: 'Set new password' })).toHaveCount(0)
        await expect(page.getByText('works only once')).toHaveCount(0)
        await expect(page.getByRole('link', { name: 'Ask for a new one' })).toHaveAttribute(
          'href',
          '/_admin/forgot-password'
        )
        await expect(page.getByRole('link', { name: 'Back to sign in' })).toBeVisible()
        await page.goto(resetUrl!)
        await expect(page.getByLabel('New password')).toBeVisible()
        await expect(
          page.getByRole('heading', { name: 'This link is missing or has expired.' })
        ).toHaveCount(0)
      })

      await test.step('ADMIN-DASHBOARD-PASSWORD-RESET-007: a signed-in admin opening the reset link is NOT redirected — the token survives', async () => {
        await signIn({ email: adminEmail, password: ADMIN.password })
        const response = await page.goto(resetUrl!)
        expect(response?.status()).toBe(200)
        await expect(page).toHaveURL(/\/_admin\/reset-password\?.*token=/)
        await expect(page.getByRole('heading', { name: 'New password', level: 1 })).toBeVisible()
      })

      await test.step('ADMIN-DASHBOARD-PASSWORD-RESET-006: a new password is accepted, returns the operator to sign-in, and replaces the old one', async () => {
        // Spends the SAME token -007 just visited while signed in — success here
        // is the proof it survived that visit. The reset signs that session out,
        // so the operator lands on the sign-in card (see -007); a rejected token
        // would paint an error and never navigate.
        await page.getByLabel('New password').fill(newPassword)
        await page.getByRole('button', { name: 'Save the password' }).click()
        await expect(page).toHaveURL('/_admin/login')
        await expect(page.getByRole('button', { name: 'Sign in' })).toBeVisible()

        // The criterion itself: the new credential works and the old one does not
        await signOut().catch(() => {})
        await page.goto('/_admin/login')
        await page.getByLabel('Email address').fill(adminEmail)
        await page.getByLabel('Password').fill(newPassword)
        await page.getByRole('button', { name: 'Sign in' }).click()
        await expect(page).toHaveURL('/_admin')
        await expect(page.getByRole('main')).toBeVisible()

        await signOut().catch(() => {})
        await page.goto('/_admin/login')
        await page.getByLabel('Email address').fill(adminEmail)
        await page.getByLabel('Password').fill(ADMIN.password)
        await page.getByRole('button', { name: 'Sign in' }).click()
        await expect(page.locator('[data-error][role="alert"]')).toBeVisible()
      })

      await test.step('ADMIN-DASHBOARD-PASSWORD-RESET-010: a sign-in page opened without a completed reset has an empty email field', async () => {
        // The -006 reset above completed while signed in, so it lands in the
        // console and leaves no hint for a sign-in form to read
        await signOut().catch(() => {})
        await page.goto('/_admin/login')
        await waitForIslandReady(page, '[data-island="auth-form"]')
        await expect(page.getByLabel('Email address')).toHaveValue('')
      })

      await test.step('ADMIN-DASHBOARD-PASSWORD-RESET-009: after a reset completed on the same browser, the sign-in page opens with the email filled in and the password field focused, and a later sign-in page is empty again', async () => {
        // A fresh server, database and address: the token budget above is spent,
        // the admin bootstrap only seeds an empty database, and the -003 email to
        // the first address must not be the one read.
        const recoveringEmail = mailpit.email('recovering-operator')
        await signOut().catch(() => {})
        await startServerWithSchema(dashboardApp, {
          adminBootstrap: { ...ADMIN, email: recoveringEmail },
          env: await boundOrigin(),
          freshDatabase: true,
        })
        await page.goto('/_admin/forgot-password')
        await page.getByLabel('Email address').fill(recoveringEmail)
        await page.getByRole('button', { name: 'Send the link' }).click()
        const email = await mailpit.waitForEmail(isResetEmailTo(recoveringEmail))
        await page.goto(extractUrlFromEmail(email.HTML, /reset-password/)!)
        await page.getByLabel('New password').fill('RecoveredPass456!')
        await page.getByRole('button', { name: 'Save the password' }).click()
        await expect(page).toHaveURL(/\/_admin\/login$/)
        await waitForIslandReady(page, '[data-island="auth-form"]')
        await expect(page.getByLabel('Email address')).toHaveValue(recoveringEmail)
        await expect(page.getByLabel('Password')).toBeFocused()
        await page.goto('/_admin/login')
        await waitForIslandReady(page, '[data-island="auth-form"]')
        await expect(page.getByLabel('Email address')).toHaveValue('')
      })

      await test.step('ADMIN-DASHBOARD-PASSWORD-RESET-011: on an app requiring 12 characters, the reset page reached from the emailed link states "At least 12 characters"', async () => {
        // A fresh server on the stricter app, and a fresh address, so the
        // emails read above are never the one followed here.
        const strictEmail = mailpit.email('strict-operator')
        await signOut().catch(() => {})
        await startServerWithSchema(
          {
            ...dashboardApp,
            auth: { strategies: [{ type: 'emailAndPassword', minPasswordLength: 12 }] },
          },
          {
            adminBootstrap: { ...ADMIN, email: strictEmail },
            env: await boundOrigin(),
            freshDatabase: true,
          }
        )
        await page.goto('/_admin/forgot-password')
        await page.getByLabel('Email address').fill(strictEmail)
        await page.getByRole('button', { name: 'Send the link' }).click()
        const email = await mailpit.waitForEmail(isResetEmailTo(strictEmail))
        const strictResetUrl = extractUrlFromEmail(email.HTML, /reset-password/)
        expect(strictResetUrl).not.toBeNull()
        await page.goto(strictResetUrl!)
        await expect(page).toHaveURL(/\/_admin\/reset-password\?.*token=/)
        await expect(page.getByLabel('New password')).toHaveAccessibleDescription(
          'At least 12 characters'
        )
        await expect(page.getByText('At least 8 characters')).toHaveCount(0)
      })

      await test.step('ADMIN-DASHBOARD-PASSWORD-RESET-012: on an instance that can send mail, a wrong password states the failure, and the recovery link sits inside that message', async () => {
        await signOut().catch(() => {})
        await page.goto('/_admin/login')
        await page.getByLabel('Email').fill(adminEmail)
        await page.getByLabel('Password').fill('NotThePassword123!')
        await page.getByRole('button', { name: 'Sign in' }).click()
        const alert = page.getByRole('alert')
        await expect(alert).toContainText('Email or password didn’t match.')
        await expect(alert).toContainText('Check both, or reset your password.')
        await expect(alert.getByRole('link', { name: 'reset your password' })).toHaveAttribute(
          'href',
          '/_admin/forgot-password'
        )
      })

      await test.step('ADMIN-DASHBOARD-PASSWORD-RESET-008: with SMTP unconfigured no email recovery is offered: no link on the sign-in card, and the recovery pages say recovery by email is not set up and lead back to sign-in, with no form', async () => {
        await signOut().catch(() => {})
        await startServerWithSchema(dashboardApp, {
          adminBootstrap: { ...ADMIN, email: adminEmail },
          env: { SMTP_HOST: '' },
        })

        const login = await page.goto('/_admin/login')
        expect(login?.status()).toBe(200)
        await expect(page.getByRole('button', { name: 'Sign in' })).toBeVisible()
        await expect(page.getByRole('link', { name: 'Forgot your password?' })).toHaveCount(0)

        const forgot = await page.goto('/_admin/forgot-password')
        expect(forgot?.status()).toBe(200)
        await expect(page.getByText(/recovery by email is not set up/i)).toBeVisible()
        await expect(page.getByLabel('Email address')).toHaveCount(0)
        await expect(page.locator('form')).toHaveCount(0)
        await expect(page.getByRole('link', { name: 'Back to sign in' })).toHaveAttribute(
          'href',
          '/_admin/login'
        )

        const reset = await page.goto('/_admin/reset-password')
        expect(reset?.status()).toBe(200)
        await expect(page.getByText('This link is missing or has expired.')).toBeVisible()
        await expect(page.getByRole('link', { name: 'Ask for a new one' })).toHaveCount(0)
        await expect(page.getByRole('link', { name: 'Back to sign in' })).toBeVisible()
      })
    }
  )
})
