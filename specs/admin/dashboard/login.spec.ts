/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * E2E specs for the Native Admin Dashboard public sign-in surface.
 *
 * Source story: docs/user-stories/as-business-admin/admin/dashboard/login.md
 *
 * The design: a dedicated PUBLIC `/_admin/login` route renders a branded admin sign-in
 * form. `/_admin` itself must stay 404-for-anonymous (standing rule S1, asserted on
 * every console page by `-014`), so anonymous operators cannot be served a form AT
 * `/_admin`. Instead `/_admin/login` is a distinct, deliberately-public carve-out, drawn
 * as a business app draws its own login page — a `form`/`auth` component rendered
 * through the `auth-form` island, submitting to Better Auth `POST
 * /api/auth/sign-in/email`, redirecting to `/_admin` on success. It reveals nothing more
 * than the already-public `/api/auth/*` endpoints do, so S1 is preserved.
 *
 * Voice: the console's chrome is English, so the
 * sign-in form's field labels and submit button are English — "Email address",
 * "Password", "Sign in". The form is the `auth-form` island configured
 * with explicit field labels (an i18n config of the existing island, not new code —
 * see US-ADMIN-DASHBOARD-LOGIN AC-006).
 *
 * Standing rule S1: every unauthorized path under `/_admin` returns 404, never
 * 401/403. The carve-out is an EXACT-MATCH set of paths, never a prefix — a
 * prefix test would expose the whole console. `/_admin` and every
 * `/_admin/{domain}` surface stay 404-anonymous. The set also admits two SMTP-gated
 * recovery paths (US-ADMIN-DASHBOARD-PASSWORD-RESET); this file owns the login page and
 * the S1 guarantee.
 *
 * ─── THE BRAND MARK (-010 .. -013) ─────────────────────────────────────────
 *
 * The sign-in card draws Sovrium's own mark, and the engine has to SERVE it.
 * `design.logo` resolves `src` against the HOSTING app's `public/`, and the
 * console is mounted inside somebody else's app, so a config path to a Sovrium
 * asset 404s in every real deployment; the `icon` component renders lucide
 * nodes only. So the engine embeds the bytes and answers them from a
 * ROOT-mounted route over a frozen map — `setupBrandMarkRoute`
 * (`route-setup/static-assets.ts`), which shares its implementation with the
 * design-system sample route.
 *
 * The admin mount rewrites page-relative paths on this page and leaves an absolute
 * `props.src` alone (`-012`): the `src^="/assets/brand/sovrium/"` selector resolves, so
 * the card reaches the engine's root path rather than a mount-prefixed 404.
 *
 * The tests run against the auto-mounted dashboard (`setupAdminDashboardRoutes`,
 * ADR-021) and cover the login + access-control behaviour:
 *   - anonymous GET `/_admin/login` → 200 (branded sign-in form);
 *   - anonymous GET `/_admin` (and any sub-path) → 404 (S1 anti-enumeration);
 *   - authenticated non-admin GET `/_admin/*` → 404;
 *   - admin signs in via the form → redirected into the `/_admin` shell;
 *   - already-signed-in admin GET `/_admin/login` → 302 → `/_admin`;
 *   - the form's field labels and submit button are the console's own;
 *   - the engine serves the mark at `/assets/brand/sovrium/*`, root-only and
 *     failing closed, and the card draws it inverting with the colour scheme.
 */

import { generateSync } from 'otplib'
import consoleApp from '@/admin/app'
import { test, expect } from '@/specs/fixtures'
import type { Locator, Page } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

const ADMIN = { email: 'admin@example.com', password: 'AdminPass123!', name: 'Dashboard Admin' }

/** The console's public sign-in set: the only console pages a signed-out visitor is served. */
const PUBLIC_CONSOLE_PATHS: ReadonlySet<string> = new Set([
  '/login',
  '/forgot-password',
  '/reset-password',
  '/accept-invitation',
  '/two-factor',
])

/**
 * Every address the console declares, read from the console's own config so a
 * page added later is covered without anyone listing it: the public sign-in set
 * and the console's `/404` page left out, each path parameter filled with a
 * sample value, all under the `/_admin` mount.
 */
const gatedConsoleAddresses = (): readonly string[] =>
  consoleApp.pages
    .flatMap((entry) => (typeof entry.path === 'string' ? [entry.path] : []))
    .filter((path) => !PUBLIC_CONSOLE_PATHS.has(path) && path !== '/404')
    .map((path) =>
      path === '/' ? '/_admin' : `/_admin${path.replace(/:[A-Za-z]+\*?/g, 'sample')}`
    )

/** An address under the mount that the console does not serve. */
const MISSING_CONSOLE_ADDRESS = '/_admin/no-such-console-page'

/** A document with its per-response script nonces removed, so two answers compare by content. */
const comparable = (html: string): string => html.replace(/\snonce="[^"]*"/g, '')

/** {@link comparable}, with the address a document echoes back replaced by a placeholder. */
const withoutEcho = (html: string, address: string): string =>
  comparable(html).replaceAll(encodeURIComponent(address), '<next>').replaceAll(address, '<next>')

/**
 * A minimal app: no pages of its own. The dashboard login page is NOT in the
 * operator's config — it ships in the embedded, auto-mounted dashboard config —
 * so even this zero-page app must expose `/_admin/login`.
 */
const dashboardApp = {
  name: 'admin-dashboard-login-app',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
} as const

/**
 * `-018` .. `-024`: the same zero-page app, with two-step verification offered
 * to its accounts and recovery codes on. Nothing in it is console-specific: the
 * code step and the enrolment are the CONSOLE's, mounted for any app that turns
 * `auth.twoFactor` on.
 */
const twoStepApp = {
  name: 'admin-dashboard-two-step-app',
  auth: {
    strategies: [{ type: 'emailAndPassword' }],
    twoFactor: { issuer: 'Admin Dashboard', backupCodes: true },
  },
} as const

/** A second administrator, who has not turned two-step on. */
const OPERATOR = {
  email: 'operator@example.com',
  password: 'OperatorPass123!',
  name: 'Rota Operator',
}

/** The console's code step: the page the password form opens when a code is still owed. */
const CODE_STEP = '/_admin/two-factor'

/**
 * Turn two-step on for the signed-in administrator through the API, and sign out again.
 * Returns the authenticator secret and the recovery codes.
 */
async function enrolByApi(
  page: Page,
  password: string
): Promise<{ readonly secret: string; readonly backupCodes: readonly string[] }> {
  const enabled = await page.request.post('/api/auth/two-factor/enable', { data: { password } })
  expect(enabled.status()).toBe(200)
  const { totpURI, backupCodes } = (await enabled.json()) as {
    totpURI: string
    backupCodes: string[]
  }
  const secret = totpURI.match(/secret=([A-Z2-7]+)/)?.[1] ?? ''
  const verified = await page.request.post('/api/auth/two-factor/verify-totp', {
    data: { code: generateSync({ secret }) },
  })
  expect(verified.status()).toBe(200)
  await page.context().clearCookies()
  return { secret, backupCodes }
}

/** Type the email and password on the console sign-in card and submit them. */
async function submitPassword(page: Page, account: typeof ADMIN): Promise<void> {
  await page.goto('/_admin/login')
  await page.getByLabel('Email address').fill(account.email)
  await page.getByLabel('Password').fill(account.password)
  await page.getByRole('button', { name: 'Sign in' }).click()
}

/** The session the browser holds now, or `null` when it holds none. */
async function currentUser(page: Page): Promise<{ readonly email: string } | null> {
  const response = await page.request.get('/api/auth/get-session')
  const body = (await response.json()) as { user?: { email: string } } | null
  return body?.user ?? null
}

/**
 * `-007`: the console declares `credentialError` on its sign-in form, so a
 * refused password reads the console's title, then a next step, never the
 * engine's one-line message. On this instance mail can leave, so the next step
 * leads to the console's own password-reset request.
 */
async function expectConsoleRefusal(banner: Locator): Promise<void> {
  await expect(banner).toContainText('Email or password didn’t match.')
  await expect(banner).not.toHaveText(/invalid email or password/i)
  await expect(banner).not.toHaveText(/^\s*Email or password didn’t match\.\s*$/)
  await expect(banner.getByRole('link')).toHaveAttribute('href', /\/_admin\/forgot-password$/)
}

/**
 * The sign-in card as shadcn's login-03 block draws it, read in document order:
 * a `data-slot="card"` whose `card-header` carries the title ("Sign in", the
 * page's h1, `data-slot="card-title"`) and the description (`login-blurb`), and
 * whose `card-content` holds the Sovrium Cloud button (where the instance can
 * sign in with it), the "Or with your email" separator, the email form
 * `#admin-login-form`, then the recovery link.
 *
 * Structure, not pixels: the card's inset is shadcn's own (`px-4` on the
 * content), and asserting a number would assert the design system's value
 * rather than the console's behaviour.
 */
async function expectSignInCard(page: Page): Promise<void> {
  const form = page.locator('#admin-login-form')
  const card = page.locator('[data-slot="card"]').filter({ has: form })
  await expect(card).toHaveCount(1)
  await expect(card).toBeVisible()

  const header = card.locator('[data-slot="card-header"]')
  const content = card.locator('[data-slot="card-content"]')
  await expect(header).toBeVisible()
  await expect(content).toBeVisible()

  // The header names the page: the title is the one h1, and the blurb is the
  // card's description.
  const title = header.locator('[data-slot="card-title"]')
  await expect(title).toHaveText('Sign in')
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Sign in')
  await expect(header.getByTestId('login-blurb')).toBeVisible()

  // The form lives in the CONTENT, not beside the card.
  await expect(content.locator('#admin-login-form')).toHaveCount(1)

  // And the content reads in order: Sovrium Cloud, the separator, the email
  // form, then the way out for a forgotten password.
  const order = await content.evaluate((root) => {
    const at = (node: Element | null): number =>
      node === null ? -1 : [...root.querySelectorAll('*')].indexOf(node)
    const byText = (text: string): Element | null =>
      [...root.querySelectorAll('*')].find(
        (node) => node.children.length === 0 && node.textContent?.trim() === text
      ) ?? null
    return {
      cloud: at(root.querySelector('[data-oauth-provider="sovrium-cloud"]')),
      separator: at(byText('Or with your email')),
      form: at(root.querySelector('#admin-login-form')),
      recovery: at(byText('Forgot your password?')),
    }
  })
  // The Sovrium Cloud button is drawn only where the instance can sign in
  // with Sovrium Cloud; where it is, it comes FIRST, above the separator. The
  // separator divides the button from the email form, so it is drawn only
  // with the button: an instance offering the email form alone draws neither.
  if (order.cloud > -1) {
    expect(order.separator, 'the Sovrium Cloud button is not above the separator').toBeGreaterThan(
      order.cloud
    )
    expect(order.form, 'the email form is not after the separator').toBeGreaterThan(order.separator)
  } else {
    expect(order.separator, 'an "Or with your email" separator with nothing above it').toBe(-1)
    await expect(content.getByText('Or with your email')).toHaveCount(0)
  }
  expect(order.form, 'no email form').toBeGreaterThan(-1)
  expect(order.recovery, 'the recovery link is not after the form').toBeGreaterThan(order.form)
}

/**
 * The two root asset paths the engine serves Sovrium's own mark from.
 *
 * ROOT-MOUNTED, NOT UNDER `/_admin`, for the same load-bearing reason
 * `setupDesignSystemSampleRoute` is (`route-setup/static-assets.ts`): the admin
 * mount serves PAGE routes only, so a console page reaches every asset by
 * ABSOLUTE ROOT path, and a mark served under the mount would 404 for exactly
 * the page it exists for. `/assets/design-system/sample-still.avif` answers 200 while
 * `/_admin/assets/design-system/sample-still.avif` answers 404.
 *
 * THE `-outline` SUFFIX IS PART OF THE ADDRESS, and these two addresses are the
 * whole served set for the unit: a logo file under any other name is a miss.
 * The letters are Jost SemiBold fixed as paths, so the mark needs no font. That
 * matters because an external SVG loaded through `<img src>` renders inside its
 * OWN document, which reaches neither the console's stylesheet nor its webfonts:
 * a `<text>` node there would fall back to `system-ui`.
 *
 * `-light-` / `-dark-` name the GROUND, not the ink: `mark-light-outline.svg`
 * is the ink (#1b1614) square FOR a light ground, and its sibling the white
 * (#ffffff) square FOR a dark one. `Sv` and its raised dot are cut out of the
 * square, which is part of the mark, so the ground shows through them.
 */
const BRAND_MARK_ON_LIGHT = '/assets/brand/sovrium/mark-light-outline.svg'
const BRAND_MARK_ON_DARK = '/assets/brand/sovrium/mark-dark-outline.svg'

/** The one colour each ground's square is filled with (`assets/logo/sovrium/`). */
const INK_ON_LIGHT = '#1b1614'
const INK_ON_DARK = '#ffffff'

/**
 * A host app that is emphatically NOT Sovrium: its own name, its own page, and
 * nothing Sovrium-shaped it could be supplying from a `public/` directory.
 *
 * This app IS the assertion. `design.logo` resolves `src` against the hosting
 * app's `public/`, so the only way the console's mark can appear here is if the
 * ENGINE served it. Booting `dashboardApp` instead would leave that ambiguous —
 * a mark could be arriving from either side and the spec could not tell.
 */
const hostApp = {
  name: 'acme-invoicing',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  pages: [
    {
      name: 'home',
      path: '/',
      components: [{ type: 'text', element: 'h1', content: 'Acme Invoicing' }],
    },
  ],
} as const

/** The app's own logo, light and dark ink, at root paths the app declares. */
const HOST_LOGO_ON_LIGHT = '/logos/acme-invoicing-ink.svg'
const HOST_LOGO_ON_DARK = '/logos/acme-invoicing-paper.svg'

/**
 * The same host declaring its logo. The sign-in card draws the administered app's mark
 * — its logo, or a monogram of its name — and not Sovrium's (DEC-611); Sovrium's mark
 * is SERVED at its root route (-010, -011).
 */
const loggedHostApp = {
  ...hostApp,
  design: {
    logo: { src: HOST_LOGO_ON_LIGHT, srcDark: HOST_LOGO_ON_DARK, alt: 'Acme Invoicing' },
  },
} as const

test.describe('US-ADMIN-DASHBOARD-LOGIN: public operator sign-in surface in front of a 404-anonymous dashboard', () => {
  test(
    'ADMIN-DASHBOARD-LOGIN-001: anonymous GET /_admin/login renders a branded sign-in form (200)',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a booted app with email/password auth and an admin bootstrapped
      await startServerWithSchema(dashboardApp, { adminBootstrap: ADMIN })

      // WHEN: an anonymous visitor opens the public login route
      const response = await page.goto('/_admin/login')

      // THEN: the route is public (200) and renders the email + password + submit form
      // with the console's own labels
      expect(response?.status()).toBe(200)
      await expect(page.getByLabel('Email address')).toBeVisible()
      await expect(page.getByLabel('Password')).toBeVisible()
      await expect(page.getByRole('button', { name: 'Sign in' })).toBeVisible()
    }
  )

  test(
    'ADMIN-DASHBOARD-LOGIN-002: the carve-out is an exact-match set, never a prefix — anonymous GET /_admin still 404s (S1)',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a booted app with an admin bootstrapped
      await startServerWithSchema(dashboardApp, { adminBootstrap: ADMIN })

      // WHEN: an anonymous visitor requests the login page AND the dashboard root
      const login = await page.goto('/_admin/login')
      const dashboard = await page.goto('/_admin')

      // THEN: login is public (200) but the dashboard stays 404 (anti-enumeration, S1)
      expect(login?.status()).toBe(200)
      expect(dashboard?.status()).toBe(404)
    }
  )

  test(
    'ADMIN-DASHBOARD-LOGIN-003: a successful admin sign-in from the login page lands on the reachable shell',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a booted app with an admin bootstrapped, an anonymous visitor on the login page
      await startServerWithSchema(dashboardApp, { adminBootstrap: ADMIN })
      await page.goto('/_admin/login')

      // WHEN: the operator signs in with valid admin credentials through the form
      await page.getByLabel('Email address').fill(ADMIN.email)
      await page.getByLabel('Password').fill(ADMIN.password)
      await page.getByRole('button', { name: 'Sign in' }).click()

      // THEN: they are redirected to the dashboard and the gated shell is reachable (200)
      await expect(page).toHaveURL('/_admin')
      const shell = await page.goto('/_admin')
      expect(shell?.status()).toBe(200)
      await expect(page.getByRole('main')).toBeVisible()
    }
  )

  test(
    'ADMIN-DASHBOARD-LOGIN-004: an already-signed-in admin hitting /_admin/login is redirected to /_admin (no double-login)',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: a booted app with an admin already signed in
      await startServerWithSchema(dashboardApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: the signed-in admin navigates to the login page
      await page.goto('/_admin/login')

      // THEN: they are redirected straight to the dashboard (no second login form)
      await expect(page).toHaveURL('/_admin')
      await expect(page.getByRole('main')).toBeVisible()
    }
  )

  test(
    'ADMIN-DASHBOARD-LOGIN-005: no enumeration signal — a signed-in non-admin is still 404ed at /_admin; the login page is identical',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, createAuthenticatedMember }) => {
      // GIVEN: a booted app; the public login page is served identically to any caller
      await startServerWithSchema(dashboardApp, { adminBootstrap: ADMIN })
      const anonLogin = await page.goto('/_admin/login')
      expect(anonLogin?.status()).toBe(200)
      await expect(page.getByRole('button', { name: 'Sign in' })).toBeVisible()

      // WHEN: a non-admin (member) signs in and the same login page is requested again
      await createAuthenticatedMember()
      const memberLogin = await page.goto('/_admin/login')

      // THEN: the login page is identical (still 200, same generic sign-in form — no tier signal)
      expect(memberLogin?.status()).toBe(200)
      await expect(page.getByRole('button', { name: 'Sign in' })).toBeVisible()

      // AND: authorization is decided after sign-in — the member is still 404ed at the dashboard (S1)
      const memberDashboard = await page.goto('/_admin')
      expect(memberDashboard?.status()).toBe(404)
    }
  )

  test(
    'ADMIN-DASHBOARD-LOGIN-006: the sign-in form uses the console labels (Email address / Password / Sign in)',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a booted app with an admin bootstrapped
      await startServerWithSchema(dashboardApp, { adminBootstrap: ADMIN })

      // WHEN: an anonymous visitor opens the public login route
      await page.goto('/_admin/login')

      // THEN: the form renders the console's own labels — the `auth-form` island
      // configured per-form, not left on the island's bare defaults. "Email address"
      // is the tell: the island's default for that field is the bare "Email".
      await expect(page.getByLabel('Email address')).toBeVisible()
      await expect(page.getByLabel('Password')).toBeVisible()
      await expect(page.getByRole('button', { name: 'Sign in' })).toBeVisible()
      await expect(page.getByLabel('Email', { exact: true })).toHaveCount(0)
    }
  )

  test(
    'ADMIN-DASHBOARD-LOGIN-007: a failed sign-in surfaces a VISIBLE, announced (role="alert") error banner',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a booted app with an admin bootstrapped, an anonymous visitor on
      // the login page (the auth-form island hydrated and owns the submit)
      await startServerWithSchema(dashboardApp, { adminBootstrap: ADMIN })
      await page.goto('/_admin/login')

      // WHEN: the operator submits a WRONG password (a valid-format email +
      // password so client field-validation passes and the request actually
      // fires — Better Auth answers `POST /api/auth/sign-in/email` with 401)
      await page.getByLabel('Email address').fill('admin@example.com')
      await page.getByLabel('Password').fill('WrongPass123!')
      await page.getByRole('button', { name: 'Sign in' }).click()

      // THEN: the failure surfaces as a REAL, visible, styled banner — the
      // form-level result slot (`[data-error]`) is painted with `role="alert"`
      // and carries the console's refusal. An unstyled, roleless `<div data-error>`
      // would be a sign-in that fails in silence. `[data-error][role="alert"]` is
      // unique: the empty slot is roleless-and-hidden and the success banner uses
      // `role="status"`.
      const banner = page.locator('[data-error][role="alert"]')
      await expect(banner).toBeVisible()
      await expectConsoleRefusal(banner)

      // AND: it is announced ASSERTIVELY to assistive tech — a `role="alert"`
      // node is present in the accessibility tree (the hidden validation summary
      // stays out of the a11y tree, so this resolves to the auth error banner).
      await expect(page.getByRole('alert')).toBeVisible()

      // AND: a failed sign-in keeps the operator on the login page (no redirect).
      await expect(page).toHaveURL(/\/_admin\/login$/)
    }
  )

  test(
    'ADMIN-DASHBOARD-LOGIN-008: the sign-in form sits in a card whose header names the page and whose content reads Sovrium Cloud, the separator, the email form, then the recovery link — and, on an instance without Sovrium Cloud sign-in, neither the button nor the separator',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a booted app with an admin bootstrapped
      await startServerWithSchema(dashboardApp, { adminBootstrap: ADMIN })

      // WHEN: an anonymous visitor opens the login page
      await page.goto('/_admin/login')

      // THEN: the form is drawn inside shadcn's login-03 card. The claim is the card's
      // STRUCTURE: its content inset is shadcn's own, the design system's value.
      await expectSignInCard(page)
    }
  )

  // ─── `-009`: THE LINK SITS IN THE PASSWORD LABEL ROW
  //
  // shadcn/ui's login-03 puts the link at the end of the Password label row, above the
  // input — where a reader who cannot remember her password is looking. The engine's email
  // sign-in form draws it there whenever the app serves a password-reset request page, so
  // the console's card holds exactly one, in that row.
  test(
    'ADMIN-DASHBOARD-LOGIN-009: the sign-in card offers one recovery link, at the end of the Password label row, and it leads to the request form',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a booted app with an admin bootstrapped, an anonymous operator on
      // the login page — one who cannot remember their password
      await startServerWithSchema(dashboardApp, { adminBootstrap: ADMIN })
      await page.setViewportSize({ width: 1280, height: 900 })
      await page.goto('/_admin/login')

      // WHEN: they look for a way out beside the password
      const form = page.locator('#admin-login-form')
      const password = form.locator('input[type="password"]')
      const label = form.locator('label').filter({ hasText: /^Password$/ })
      const recoveryLink = page.getByRole('link', { name: 'Forgot your password?' })

      // THEN: the card offers exactly one
      await expect(recoveryLink).toHaveCount(1)
      await expect(recoveryLink).toBeVisible()
      await expect(recoveryLink).toHaveAttribute('href', '/_admin/forgot-password')

      // AND: it shares the Password label's row — the same parent, on the
      // label's line, to its right — above the password input
      await expect(label).toHaveCount(1)
      const sameRow = await label.evaluate(
        (node, link) => link !== null && node.parentElement === link.parentElement,
        await recoveryLink.elementHandle()
      )
      expect(sameRow, 'the link is not in the Password label row').toBe(true)
      const labelBox = await label.boundingBox()
      const linkBox = await recoveryLink.boundingBox()
      const inputBox = await password.boundingBox()
      expect(linkBox?.x ?? -Infinity).toBeGreaterThan(
        (labelBox?.x ?? Infinity) + (labelBox?.width ?? 0)
      )
      expect(
        Math.abs(
          (linkBox?.y ?? 0) +
            (linkBox?.height ?? 0) / 2 -
            ((labelBox?.y ?? 0) + (labelBox?.height ?? 0) / 2)
        )
      ).toBeLessThan(8)
      expect((linkBox?.y ?? Infinity) + (linkBox?.height ?? 0)).toBeLessThanOrEqual(
        inputBox?.y ?? -Infinity
      )

      // AND: following it arrives at the recovery request form — a real public
      // page, not a 404. The recovery FLOW itself is owned by
      // US-ADMIN-DASHBOARD-PASSWORD-RESET; this US owns the entry point.
      await recoveryLink.click()
      await expect(page).toHaveURL(/\/_admin\/forgot-password$/)
      await expect(page.getByRole('heading', { name: 'Forgot password', level: 1 })).toBeVisible()
    }
  )

  test(
    'ADMIN-DASHBOARD-LOGIN-010: the engine serves Sovrium’s own mark at a root path — both grounds, as font-independent SVG',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a booted app that is NOT Sovrium — Acme's own name, Acme's own
      // page, and no `public/` directory holding a Sovrium asset. Anything
      // Sovrium-shaped that answers here came from the engine.
      await startServerWithSchema(hostApp, { adminBootstrap: ADMIN })

      // WHEN: each ground's mark is fetched by its absolute root path
      const onLight = await page.request.get(BRAND_MARK_ON_LIGHT)
      const onDark = await page.request.get(BRAND_MARK_ON_DARK)

      // THEN: both answer 200 as SVG with a real body — the engine ships the
      // bytes, so an operator app that knows nothing about Sovrium still serves
      // the console its mark.
      expect(onLight.status()).toBe(200)
      expect(onDark.status()).toBe(200)
      expect(onLight.headers()['content-type']).toContain('image/svg+xml')
      expect(onDark.headers()['content-type']).toContain('image/svg+xml')

      // AND: the two files carry DIFFERENT inks, each matched to its ground.
      // This is the byte-level statement of "the mark inverts": one file served
      // twice, or one ink in both, would satisfy a status check and still paint
      // a black mark on a black page.
      const lightBody = await onLight.text()
      const darkBody = await onDark.text()
      expect(lightBody).toContain(INK_ON_LIGHT)
      expect(lightBody).not.toContain(INK_ON_DARK)
      expect(darkBody).toContain(INK_ON_DARK)
      expect(darkBody).not.toContain(INK_ON_LIGHT)

      // AND: neither is LIVE TEXT. An external SVG in `<img src>` renders in its
      // own document and cannot reach the console's webfonts, so a `<text>` node
      // silently falls back to `system-ui` — the mark drawn in the wrong
      // typeface, at the wrong width, on every platform differently. The letters
      // are paths and have no such dependency.
      expect(lightBody).not.toContain('<text')
      expect(darkBody).not.toContain('<text')

      // AND: `currentColor` is absent from both. It works in an inline SVG and is
      // the WRONG thing to serve here: loaded through `<img>` it resolves
      // against the SVG's own document, not the page's, so it paints black on a
      // dark console rather than inverting.
      expect(lightBody).not.toContain('currentColor')
      expect(darkBody).not.toContain('currentColor')
    }
  )

  test(
    'ADMIN-DASHBOARD-LOGIN-011: the mark route is root-only and fails closed — the mount prefix, an unknown name, a nested spelling and a traversal all 404',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a booted operator app with the console mounted at /_admin
      await startServerWithSchema(hostApp, { adminBootstrap: ADMIN })

      // WHEN: the mark is requested through the console MOUNT rather than at the
      // root
      const throughMount = await page.request.get(`/_admin${BRAND_MARK_ON_LIGHT}`)

      // THEN: 404. The mount serves PAGE routes only, which is exactly why the
      // asset is root-mounted and why the console page must name the absolute
      // root path. Pinning this stops a well-meaning "make it mount-relative
      // like every other path on the page" change from silently blanking the
      // mark — the same claim `setupDesignSystemSampleRoute` makes in prose.
      expect(throughMount.status()).toBe(404)

      // WHEN: names that are not in the served set are requested — an unknown
      // file, a deeper spelling, and a traversal out of the prefix (S1)
      const unknown = await page.request.get('/assets/brand/sovrium/mark-chartreuse.svg')
      const nested = await page.request.get('/assets/brand/sovrium/nested/mark-light-outline.svg')
      const traversal = await page.request.get('/assets/brand/sovrium/../../../.env')
      // Two more misses: a real logo file that sits beside the served pair in
      // `assets/logo/sovrium/`, and the served name without its suffix.
      const unservedLogo = await page.request.get('/assets/brand/sovrium/lockup-light.svg')
      const withoutSuffix = await page.request.get('/assets/brand/sovrium/mark-light.svg')

      // THEN: every one is a 404. The lookup is a property read on a frozen map
      // keyed by the WHOLE remainder of the path — there is no path join to
      // escape from — so a traversal is simply a miss rather than a defended
      // read. The unserved logo file 404s for the same reason: being in the
      // folder does not put a file in the served set.
      expect(unknown.status()).toBe(404)
      expect(nested.status()).toBe(404)
      expect(traversal.status()).toBe(404)
      expect(unservedLogo.status()).toBe(404)
      expect(withoutSuffix.status()).toBe(404)

      // AND: the server survived every miss — a valid request still answers, so
      // the route fails closed rather than failing over.
      const stillServed = await page.request.get(BRAND_MARK_ON_LIGHT)
      expect(stillServed.status()).toBe(200)
    }
  )

  test(
    'ADMIN-DASHBOARD-LOGIN-012: the sign-in card draws the app own mark by the path the app declared — not a path the mount rewrote, not Sovrium mark, not a letter tile',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: an anonymous operator on the console's public login page, inside
      // an app that is not Sovrium and declares its own logo
      await startServerWithSchema(loggedHostApp, { adminBootstrap: ADMIN })
      await page.goto('/_admin/login')

      // THEN: the card draws the app's logo by the ABSOLUTE root path the app
      // declared. The exact `src` is the assertion: a mount-rewritten
      // `/_admin/logos/...` resolves to nothing here and would 404 silently,
      // leaving an empty box where the mark should be.
      await expect(page.locator(`img[src="${HOST_LOGO_ON_LIGHT}"]`)).toHaveCount(1)
      await expect(page.locator(`img[src="${HOST_LOGO_ON_DARK}"]`)).toHaveCount(1)
      await expect(page.locator('img[src^="/_admin/logos/"]')).toHaveCount(0)

      // AND: it is named for assistive tech by the logo's own `alt`
      await expect(page.locator(`img[src="${HOST_LOGO_ON_LIGHT}"]`)).toHaveAttribute(
        'alt',
        'Acme Invoicing'
      )

      // AND: Sovrium's mark is not drawn on the card — the card names the app
      // being administered (DEC-611) — and no stand-in letter tile claims to be
      // a brand either
      await expect(page.locator('img[src^="/assets/brand/sovrium/"]')).toHaveCount(0)
      await expect(page.getByText('S', { exact: true })).toHaveCount(0)

      // WHEN: the same host declares no logo
      await startServerWithSchema(hostApp, { adminBootstrap: ADMIN })
      await page.goto('/_admin/login')

      // THEN: the card draws the monogram of the app's name instead — never
      // Sovrium's mark
      await expect(page.getByTestId('sidebar-monogram')).toHaveText('AI')
      await expect(page.locator('img[src^="/assets/brand/sovrium/"]')).toHaveCount(0)
    }
  )

  test(
    'ADMIN-DASHBOARD-LOGIN-013: the app logo inverts with the colour scheme — exactly one ground is ever painted',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: an operator app declaring a light-ink and a dark-ink logo, and no
      // `design.colorScheme` — an unset scheme is `system`, so the sign-in page
      // follows the reader's system without the host declaring anything
      await startServerWithSchema(loggedHostApp, { adminBootstrap: ADMIN })

      const onLight = page.locator(`img[src="${HOST_LOGO_ON_LIGHT}"]`)
      const onDark = page.locator(`img[src="${HOST_LOGO_ON_DARK}"]`)

      // WHEN: the operator's OS is set to a light scheme and the page is loaded
      // (the no-FOUC head script reads `prefers-color-scheme` at parse time, so
      // the emulation must be in place BEFORE the navigation, not after)
      await page.emulateMedia({ colorScheme: 'light' })
      await page.goto('/_admin/login')

      // THEN: the light-ground logo is painted and the dark-ground one is not
      await expect(onLight).toBeVisible()
      await expect(onDark).toBeHidden()

      // WHEN: the same operator's OS is set to a dark scheme
      await page.emulateMedia({ colorScheme: 'dark' })
      await page.goto('/_admin/login')

      // THEN: the pair swaps
      await expect(onDark).toBeVisible()
      await expect(onLight).toBeHidden()

      // AND: never both at once — a swap that loses its variant paints two marks
      // side by side
      await expect(page.locator('img[src^="/logos/acme-invoicing-"]:visible')).toHaveCount(1)
    }
  )

  test(
    'ADMIN-DASHBOARD-LOGIN-014: every console page answers a signed-out visitor 404 with the same document a missing console address gets, carrying no navigation and no console content',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: a booted app with the console mounted and an admin bootstrapped,
      // and the answer a signed-out visitor gets for an address the console
      // does not serve at all
      await startServerWithSchema(dashboardApp, { adminBootstrap: ADMIN })
      const missing = await page.request.get(MISSING_CONSOLE_ADDRESS, { maxRedirects: 0 })
      expect(missing.status()).toBe(404)
      const missingDocument = comparable(await missing.text())

      // WHEN: the same signed-out visitor requests every page the console declares
      const addresses = gatedConsoleAddresses()
      expect(addresses).toEqual(
        expect.arrayContaining(['/_admin', '/_admin/users', '/_admin/profile', '/_admin/gdpr'])
      )
      for (const address of addresses) {
        const response = await page.request.get(address, { maxRedirects: 0 })
        const document = await response.text()

        // THEN: each one is a 404, never a redirect and never a page
        expect(response.status(), address).toBe(404)

        // AND: it is the missing address's document, so it says nothing about
        // which pages exist: no sidebar, no console action, no console copy
        expect(comparable(document), address).toBe(missingDocument)
        expect(document, address).not.toContain('<nav')
        expect(document, address).not.toContain('Export CSV')
      }

      // AND: the same pages are served once an admin is signed in, so the 404s
      // above are the signed-out answer, not pages missing from this app
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      for (const address of ['/_admin/users', '/_admin/profile', '/_admin/gdpr']) {
        expect((await page.goto(address))?.status(), address).toBe(200)
        await expect(page.getByRole('main')).toBeVisible()
      }
    }
  )

  /**
   * ADMIN-DASHBOARD-LOGIN-015 (DEC-790).
   *
   * An operator whose session has ended and who reloads a console page, or
   * opens a bookmark, gets a "Page not found" that leads back to the sign-in page: the
   * signed-out 404 under the console base carries one "Sign in" link to the console
   * sign-in page, with the address asked for as `next`. It stays a 404, and it is the
   * same document for an address the console serves and one it does not (only the
   * echoed `next` differs), so it names no page; it tells a visitor only that a console
   * is mounted, which `/_admin/login` answering 200 to anyone already does. The app's
   * own 404 outside the base never mentions the console.
   */
  test(
    'ADMIN-DASHBOARD-LOGIN-015: the signed-out 404 under the console offers one way to sign in that returns the operator to the address asked for, the same for a page that exists and one that does not, and the app 404 outside the console offers none',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a booted app with the console mounted and an admin bootstrapped;
      // the operator's session has ended (no cookie)
      await startServerWithSchema(dashboardApp, { adminBootstrap: ADMIN })

      // WHEN: they reload the users page of the console
      const users = await page.goto('/_admin/users')

      // THEN: it is still a 404, with no navigation
      expect(users?.status()).toBe(404)
      await expect(page.getByRole('navigation')).toHaveCount(0)

      // AND: one link offers to sign in, to the console sign-in page, naming
      // the address asked for as where to return
      const signInLink = page.getByRole('link', { name: 'Sign in' })
      await expect(signInLink).toHaveCount(1)
      const href = new URL((await signInLink.getAttribute('href')) ?? '', 'http://console.test')
      expect(href.pathname).toBe('/_admin/login')
      expect(href.searchParams.get('next')).toBe('/_admin/users')

      // AND: an address the console does not serve gets the same document, its
      // echoed `next` aside, so the link names no page
      const usersDocument = withoutEcho(await page.content(), '/_admin/users')
      const missing = await page.goto(MISSING_CONSOLE_ADDRESS)
      expect(missing?.status()).toBe(404)
      expect(withoutEcho(await page.content(), MISSING_CONSOLE_ADDRESS)).toBe(usersDocument)

      // AND: the app's own 404, outside the console, never mentions the console
      const appMissing = await page.goto('/no-such-page')
      expect(appMissing?.status()).toBe(404)
      await expect(page.locator('a[href*="/_admin"]')).toHaveCount(0)

      // WHEN: the operator follows the link from the users page and signs in
      await page.goto('/_admin/users')
      await page.getByRole('link', { name: 'Sign in' }).click()
      await expect(page).toHaveURL(/\/_admin\/login\?next=/)
      await page.getByLabel('Email address').fill(ADMIN.email)
      await page.getByLabel('Password').fill(ADMIN.password)
      await page.getByRole('button', { name: 'Sign in' }).click()

      // THEN: they are back on the page they asked for, served
      await expect(page).toHaveURL('/_admin/users')
      await expect(page.getByRole('main')).toBeVisible()
    }
  )

  test(
    'ADMIN-DASHBOARD-LOGIN-016: signing out lands on the sign-in card with one status line saying so, and the same card opened any other way says nothing',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: an administrator in the console
      await startServerWithSchema(dashboardApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await page.goto('/_admin')

      // WHEN: the administrator signs out from the account menu
      await page
        .locator('[data-component-type="dropdown-menu"]')
        .getByRole('button')
        .first()
        .click()
      await page.getByRole('menuitem', { name: 'Sign out' }).click()

      // THEN: the sign-in card opens and says what just happened, as a status,
      // never as an error
      await expect(page).toHaveURL(/\/_admin\/login\?signed-out=1$/)
      const card = page.getByRole('main')
      await expect(card.getByRole('status').filter({ hasText: 'You’re signed out.' })).toBeVisible()
      await expect(card.getByRole('alert')).toHaveCount(0)

      // WHEN: the same card is opened directly
      await page.goto('/_admin/login')

      // THEN: no line claims a sign-out nobody made
      await expect(page.getByText('You’re signed out.')).toHaveCount(0)

      // WHEN: the address carries a value the page does not declare
      await page.goto('/_admin/login?signed-out=forged')

      // THEN: it is treated as no flag at all
      await expect(page.getByText('You’re signed out.')).toHaveCount(0)
    }
  )

  test(
    'ADMIN-DASHBOARD-LOGIN-017: on an instance that cannot send mail, a wrong password states the failure and says who can reset it, with no recovery link',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: an instance with no outgoing mail
      await startServerWithSchema(dashboardApp, {
        adminBootstrap: ADMIN,
        env: { SMTP_HOST: '' },
      })
      await page.goto('/_admin/login')

      // WHEN: an operator signs in with the wrong password
      await page.getByLabel('Email').fill(ADMIN.email)
      await page.getByLabel('Password').fill('NotThePassword123!')
      await page.getByRole('button', { name: 'Sign in' }).click()

      // THEN: the alert states the failure in the console's voice
      const alert = page.getByRole('alert')
      await expect(alert).toContainText('Email or password didn’t match.')

      // AND: its next step is a person, since no recovery mail can leave
      await expect(alert).toContainText(/ask .*admin/i)
      await expect(alert.getByRole('link')).toHaveCount(0)
    }
  )

  /**
   * ADMIN-DASHBOARD-LOGIN-018 .. -024 — an administrator with two-step
   * verification on signs in to the console, and turns it on from the profile.
   *
   * The code step is a console page of its own (`/_admin/two-factor`), opened by the
   * sign-in form only when a code is owed; it is public like the sign-in card, since
   * the person reaching it is not signed in yet.
   */
  test(
    'ADMIN-DASHBOARD-LOGIN-018: an administrator with two-step on is asked for a code after the password, and the authenticator code finishes the sign-in',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: an instance offering two-step, whose administrator turned it on
      await startServerWithSchema(twoStepApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      const { secret } = await enrolByApi(page, ADMIN.password)

      // WHEN: the administrator signs in on the console card with the right password
      await submitPassword(page, ADMIN)

      // THEN: the console opens its code step, with one labelled field that has
      // the focus, and no session exists yet
      await expect(page).toHaveURL(CODE_STEP)
      await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
      const code = page.getByLabel('Verification code')
      await expect(code).toHaveCount(1)
      await expect(code).toBeFocused()
      expect(await currentUser(page)).toBeNull()

      // WHEN: they type the code their authenticator shows
      await code.fill(generateSync({ secret }))
      await page
        .locator('form')
        .filter({ has: code })
        .getByRole('button', { name: 'Verify' })
        .click()

      // THEN: they land in the console, signed in
      await expect(page).toHaveURL('/_admin')
      await expect(page.getByRole('main')).toBeVisible()
      expect((await currentUser(page))?.email).toBe(ADMIN.email)
    }
  )

  test(
    'ADMIN-DASHBOARD-LOGIN-019: on the code step, a recovery code finishes the sign-in in place of the authenticator code',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: an enrolled administrator whose authenticator is out of reach
      await startServerWithSchema(twoStepApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      const { backupCodes } = await enrolByApi(page, ADMIN.password)
      await submitPassword(page, ADMIN)
      await expect(page).toHaveURL(CODE_STEP)

      // WHEN: they choose to use a recovery code and type one of theirs
      await page.getByRole('button', { name: /recovery code/i }).click()
      const recovery = page.locator('form').filter({ has: page.getByLabel('Recovery code') })
      await recovery.getByLabel('Recovery code').fill(backupCodes[0] ?? '')
      await recovery.getByRole('button', { name: 'Verify' }).click()

      // THEN: they land in the console, signed in
      await expect(page).toHaveURL('/_admin')
      await expect(page.getByRole('main')).toBeVisible()
      expect((await currentUser(page))?.email).toBe(ADMIN.email)
    }
  )

  test(
    'ADMIN-DASHBOARD-LOGIN-020: a wrong code keeps the code step open with an error, and signs nobody in',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: an enrolled administrator on the code step
      await startServerWithSchema(twoStepApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await enrolByApi(page, ADMIN.password)
      await submitPassword(page, ADMIN)
      await expect(page).toHaveURL(CODE_STEP)

      // WHEN: they type a code their authenticator never showed
      await page.getByLabel('Verification code').fill('000000')
      await page.getByRole('button', { name: 'Verify' }).click()

      // THEN: the step stays, says the code was refused, and keeps its field
      await expect(page.getByRole('alert')).toBeVisible()
      await expect(page).toHaveURL(CODE_STEP)
      await expect(page.getByLabel('Verification code')).toBeVisible()

      // AND: no session was created, so the console still answers 404
      expect(await currentUser(page)).toBeNull()
      expect((await page.goto('/_admin'))?.status()).toBe(404)
    }
  )

  test(
    'ADMIN-DASHBOARD-LOGIN-021: on an instance offering two-step, an administrator who has not turned it on signs in with the password alone',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, createAuthenticatedAdmin }) => {
      // GIVEN: an instance offering two-step, and an administrator who never turned it on
      await startServerWithSchema(twoStepApp, { adminBootstrap: ADMIN })
      await createAuthenticatedAdmin(OPERATOR)
      await page.context().clearCookies()

      // WHEN: they sign in on the console card
      await submitPassword(page, OPERATOR)

      // THEN: they land in the console straight away, never on the code step
      await expect(page).toHaveURL('/_admin')
      await expect(page.getByRole('main')).toBeVisible()
      await expect(page.getByLabel('Verification code')).toHaveCount(0)
      expect((await currentUser(page))?.email).toBe(OPERATOR.email)
    }
  )

  test(
    'ADMIN-DASHBOARD-LOGIN-022: the code step opened with no sign-in waiting says so and leads back to the console sign-in card',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: an instance offering two-step, and a visitor who typed no password
      await startServerWithSchema(twoStepApp, { adminBootstrap: ADMIN })

      // WHEN: they open the code step directly
      const response = await page.goto(CODE_STEP)

      // THEN: the page is served, offers no field to type a code into, and its
      // one way back is the CONSOLE's sign-in card, not the app's
      expect(response?.status()).toBe(200)
      await expect(page.getByLabel('Verification code')).toHaveCount(0)
      await expect(page.getByRole('status')).toContainText('Your sign-in has expired')
      const back = page.getByRole('link', { name: 'Back to sign in' })
      await expect(back).toHaveCount(1)
      await expect(back).toHaveAttribute('href', '/_admin/login')
    }
  )

  test(
    'ADMIN-DASHBOARD-LOGIN-023: an administrator turns two-step on from the profile, sees the recovery codes once, and is asked for a code at the next sign-in',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, createAuthenticatedAdmin }) => {
      // GIVEN: an administrator who has not turned two-step on, on their profile
      await startServerWithSchema(twoStepApp, { adminBootstrap: ADMIN })
      await createAuthenticatedAdmin(OPERATOR)
      await page.goto('/_admin/profile')

      // WHEN: they confirm their password, scan the code and type the first code
      // (the profile's password-change form labels its fields "Current
      // password" and "New password"; the enrolment asks for "Password")
      const password = page.getByRole('main').getByLabel('Password', { exact: true })
      const enrol = page
        .getByRole('main')
        .locator('form')
        .filter({ has: page.getByLabel('Password', { exact: true }) })
      await expect(enrol).toHaveCount(1)
      await password.fill(OPERATOR.password)
      await enrol.getByRole('button').click()
      await expect(page.getByRole('img', { name: /QR code/ })).toBeVisible()
      const secret = (await page.getByTestId('totp-secret').textContent())?.trim() ?? ''
      await page.getByLabel('Verification code').fill(generateSync({ secret }))
      await page.getByRole('button', { name: 'Verify' }).click()

      // THEN: ten recovery codes are shown, and closing them asks for a confirmation
      await expect(
        page.getByRole('list', { name: 'Recovery codes' }).getByRole('listitem')
      ).toHaveCount(10)
      await page.getByRole('checkbox', { name: 'I have saved these codes' }).check()
      await page.getByRole('button', { name: 'Done' }).click()

      // AND: the server reports two-step on, and the codes are not shown again
      const session = await page.request.get('/api/auth/get-session')
      expect(
        ((await session.json()) as { user?: { twoFactorEnabled?: boolean } }).user?.twoFactorEnabled
      ).toBe(true)
      await page.goto('/_admin/profile')
      await expect(page.getByRole('list', { name: 'Recovery codes' })).toHaveCount(0)
      await expect(page.getByRole('img', { name: /QR code/ })).toHaveCount(0)

      // WHEN: they sign out and sign in again
      await page.context().clearCookies()
      await submitPassword(page, OPERATOR)

      // THEN: the console asks for the code
      await expect(page).toHaveURL(CODE_STEP)
      await expect(page.getByLabel('Verification code')).toBeVisible()
    }
  )

  test(
    'ADMIN-DASHBOARD-LOGIN-024: on an instance that does not offer two-step, the profile offers no way to turn it on',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: an instance with no `auth.twoFactor`, and an administrator signed in
      await startServerWithSchema(dashboardApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: they open their profile
      const response = await page.goto('/_admin/profile')

      // THEN: the profile is served and says nothing of two-step verification
      expect(response?.status()).toBe(200)
      await expect(page.getByRole('main')).toBeVisible()
      await expect(page.getByRole('main')).not.toContainText(/two-step/i)
      await expect(page.getByRole('img', { name: /QR code/ })).toHaveCount(0)

      // AND: the same profile on an instance offering two-step DOES offer it,
      // so the absence above is the instance's answer, not a missing section
      await startServerWithSchema(twoStepApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await page.goto('/_admin/profile')
      await expect(page.getByRole('main')).toContainText(/two-step/i)
    }
  )

  /**
   * ADMIN-DASHBOARD-LOGIN-025 .. -028 — the two-step forms read like the rest of
   * the profile. The enrolment and turn-off forms are named like the others, a wrong
   * password is said in the console's words at its field and leaves Turn on in its row,
   * and on the code step the recovery toggle replaces the authenticator form rather
   * than adding a second one.
   */
  test(
    'ADMIN-DASHBOARD-LOGIN-025: on the profile, the form turning two-step on is a form named Turn on two-step verification, and once on, the form turning it off is named Turn off two-step verification',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: an administrator who has not turned two-step on, on the profile
      await startServerWithSchema(twoStepApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await page.goto('/_admin/profile')

      // THEN: the enrolment form is named like the profile's other forms
      const enrol = page.getByRole('form', { name: 'Turn on two-step verification' })
      await expect(enrol).toHaveCount(1)
      await expect(enrol.getByLabel('Password', { exact: true })).toBeVisible()

      // WHEN: two-step is on, and they sign in again through the code step
      const { secret } = await enrolByApi(page, ADMIN.password)
      await submitPassword(page, ADMIN)
      await expect(page).toHaveURL(CODE_STEP)
      await page.getByLabel('Verification code').fill(generateSync({ secret }))
      await page.getByRole('button', { name: 'Verify' }).click()
      await expect(page).toHaveURL('/_admin')
      await page.goto('/_admin/profile')

      // THEN: the form turning it off is named too, and the enrolment form is gone
      await expect(page.getByRole('form', { name: 'Turn off two-step verification' })).toHaveCount(
        1
      )
      await expect(page.getByRole('form', { name: 'Turn on two-step verification' })).toHaveCount(0)
    }
  )

  test(
    'ADMIN-DASHBOARD-LOGIN-026: a wrong password turning two-step on is said on the password field in console wording, and Turn on stays beside the field',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: an administrator on the profile, at a desktop width
      await page.setViewportSize({ width: 1280, height: 900 })
      await startServerWithSchema(twoStepApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await page.goto('/_admin/profile')
      const enrol = page
        .getByRole('main')
        .locator('form')
        .filter({ has: page.getByLabel('Password', { exact: true }) })
      const password = enrol.getByLabel('Password', { exact: true })
      const turnOn = enrol.getByRole('button', { name: 'Turn on' })

      // WHEN: they confirm with a password that is not theirs
      await password.fill('NotThePassword123!')
      await turnOn.click()

      // THEN: the field says why, in the console's words, and keeps the focus
      await expect(password).toHaveAttribute('aria-invalid', 'true')
      await expect(password).toHaveAccessibleDescription(/password is incorrect/i)
      await expect(password).toBeFocused()
      await expect(page.getByText('Invalid password', { exact: true })).toHaveCount(0)

      // AND: Turn on is still on the field's row, not pushed onto one of its own
      const field = (await password.boundingBox())!
      const button = (await turnOn.boundingBox())!
      expect(button.y, JSON.stringify({ field, button })).toBeLessThan(field.y + field.height)
      expect(button.x).toBeGreaterThan(field.x + field.width - 1)
    }
  )

  test(
    'ADMIN-DASHBOARD-LOGIN-027: on the code step, choosing a recovery code puts the recovery field in place of the authenticator one',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: an enrolled administrator on the code step
      await startServerWithSchema(twoStepApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await enrolByApi(page, ADMIN.password)
      await submitPassword(page, ADMIN)
      await expect(page).toHaveURL(CODE_STEP)
      await expect(page.getByLabel('Verification code')).toBeVisible()

      // WHEN: they choose to use a recovery code
      await page.getByRole('button', { name: /recovery code/i }).click()

      // THEN: the recovery field is offered, and the authenticator field is not
      // also left on screen beside it
      await expect(page.getByLabel('Recovery code')).toBeVisible()
      await expect(page.getByLabel('Verification code')).toBeHidden()
    }
  )

  test(
    'ADMIN-DASHBOARD-LOGIN-028: a wrong code on the code step is said on the code field in console wording, never as the auth server’s own words',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: an enrolled administrator on the code step
      await startServerWithSchema(twoStepApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await enrolByApi(page, ADMIN.password)
      await submitPassword(page, ADMIN)
      await expect(page).toHaveURL(CODE_STEP)

      // WHEN: they type a code their authenticator never showed
      const code = page.getByLabel('Verification code')
      await code.fill('000000')
      await page.getByRole('button', { name: 'Verify' }).click()

      // THEN: the code field says the code did not work
      await expect(code).toHaveAttribute('aria-invalid', 'true')
      await expect(code).toHaveAccessibleDescription(/code didn’t work/i)

      // AND: the auth server's own sentence is never shown
      await expect(page.getByText(/^Invalid (two factor |TOTP )?code$/i)).toHaveCount(0)
    }
  )

  // ==========================================================================
  // REGRESSION (@regression) — one optimized workflow across the whole surface.
  //
  // -010 .. -013 come LAST, because they need `hostApp` (a host that is NOT Sovrium)
  // rather than the `dashboardApp` the rest of this workflow boots — nothing after them
  // depends on the `dashboardApp` state.
  // ==========================================================================
  test(
    'ADMIN-DASHBOARD-LOGIN-REGRESSION: anonymous reaches the public login (console labels) while /_admin stays 404, admin signs in and lands on the shell, and a non-admin is still 404ed',
    { tag: ['@regression', '@domain:admin'] },
    async ({
      startServerWithSchema,
      page,
      createAuthenticatedMember,
      signIn,
      createAuthenticatedAdmin,
    }) => {
      await test.step('ADMIN-DASHBOARD-LOGIN-001: anonymous → public /_admin/login renders the sign-in form (200, console labels)', async () => {
        await startServerWithSchema(dashboardApp, { adminBootstrap: ADMIN })
        const login = await page.goto('/_admin/login')
        expect(login?.status()).toBe(200)
        await expect(page.getByLabel('Email address')).toBeVisible()
        await expect(page.getByLabel('Password')).toBeVisible()
        await expect(page.getByRole('button', { name: 'Sign in' })).toBeVisible()
      })

      await test.step('ADMIN-DASHBOARD-LOGIN-006: the form uses the console labels (not the island defaults)', async () => {
        await expect(page.getByLabel('Email address')).toBeVisible()
        await expect(page.getByLabel('Email', { exact: true })).toHaveCount(0)
      })

      await test.step('ADMIN-DASHBOARD-LOGIN-008: the sign-in form sits in a card whose header names the page and whose content reads Sovrium Cloud, the separator, the email form, then the recovery link — and, on an instance without Sovrium Cloud sign-in, neither the button nor the separator', async () => {
        await expectSignInCard(page)
      })

      await test.step('ADMIN-DASHBOARD-LOGIN-009: the sign-in card offers one recovery link, at the end of the Password label row, and it leads to the request form', async () => {
        const recoveryLink = page.getByRole('link', { name: 'Forgot your password?' })
        await expect(recoveryLink).toHaveCount(1)
        await expect(recoveryLink).toBeVisible()
        await expect(recoveryLink).toHaveAttribute('href', '/_admin/forgot-password')
        const label = page.locator('#admin-login-form label').filter({ hasText: /^Password$/ })
        const sameRow = await label.evaluate(
          (node, link) => link !== null && node.parentElement === link.parentElement,
          await recoveryLink.elementHandle()
        )
        expect(sameRow, 'the link is not in the Password label row').toBe(true)
        await recoveryLink.click()
        await expect(page).toHaveURL(/\/_admin\/forgot-password$/)
        await expect(page.getByRole('heading', { name: 'Forgot password', level: 1 })).toBeVisible()
        // Return to the sign-in card for the remaining steps
        await page.goto('/_admin/login')
      })

      await test.step('ADMIN-DASHBOARD-LOGIN-007: a failed sign-in surfaces a visible, announced (role="alert") error banner', async () => {
        await page.getByLabel('Email address').fill('admin@example.com')
        await page.getByLabel('Password').fill('WrongPass123!')
        await page.getByRole('button', { name: 'Sign in' }).click()
        const banner = page.locator('[data-error][role="alert"]')
        await expect(banner).toBeVisible()
        await expectConsoleRefusal(banner)
        await expect(page).toHaveURL(/\/_admin\/login$/)
      })

      await test.step('ADMIN-DASHBOARD-LOGIN-002: the carve-out is an exact-match set, never a prefix — anonymous /_admin still 404s (S1)', async () => {
        const dashboard = await page.goto('/_admin')
        expect(dashboard?.status()).toBe(404)
      })

      await test.step('ADMIN-DASHBOARD-LOGIN-014: every console page answers a signed-out visitor the missing address 404', async () => {
        const missing = await page.request.get(MISSING_CONSOLE_ADDRESS, { maxRedirects: 0 })
        const missingDocument = comparable(await missing.text())
        for (const address of gatedConsoleAddresses()) {
          const response = await page.request.get(address, { maxRedirects: 0 })
          expect(response.status(), address).toBe(404)
          expect(comparable(await response.text()), address).toBe(missingDocument)
        }
      })

      await test.step('ADMIN-DASHBOARD-LOGIN-003: a valid admin sign-in from the login page lands on the reachable shell', async () => {
        await page.goto('/_admin/login')
        await page.getByLabel('Email address').fill(ADMIN.email)
        await page.getByLabel('Password').fill(ADMIN.password)
        await page.getByRole('button', { name: 'Sign in' }).click()
        await expect(page).toHaveURL('/_admin')
        const shell = await page.goto('/_admin')
        expect(shell?.status()).toBe(200)
        await expect(page.getByRole('main')).toBeVisible()
      })

      await test.step('ADMIN-DASHBOARD-LOGIN-004: an already-signed-in admin hitting /_admin/login is redirected to /_admin (no double-login)', async () => {
        await page.goto('/_admin/login')
        await expect(page).toHaveURL('/_admin')
        await expect(page.getByRole('main')).toBeVisible()
      })

      await test.step('ADMIN-DASHBOARD-LOGIN-024: on an instance that does not offer two-step, the profile offers no way to turn it on', async () => {
        const profile = await page.goto('/_admin/profile')
        expect(profile?.status()).toBe(200)
        await expect(page.getByRole('main')).toBeVisible()
        await expect(page.getByRole('main')).not.toContainText(/two-step/i)
        await expect(page.getByRole('img', { name: /QR code/ })).toHaveCount(0)
      })

      await test.step('ADMIN-DASHBOARD-LOGIN-005: no enumeration signal — a non-admin who signs in is still 404ed at /_admin; the login page is identical', async () => {
        await createAuthenticatedMember()
        const memberLogin = await page.goto('/_admin/login')
        expect(memberLogin?.status()).toBe(200)
        await expect(page.getByRole('button', { name: 'Sign in' })).toBeVisible()
        const memberDashboard = await page.goto('/_admin')
        expect(memberDashboard?.status()).toBe(404)
      })

      await test.step('ADMIN-DASHBOARD-LOGIN-015: the signed-out 404 under the console offers one way to sign in that returns the operator to the address asked for, the same for a page that exists and one that does not, and the app 404 outside the console offers none', async () => {
        await page.context().clearCookies()
        const users = await page.goto('/_admin/users')
        expect(users?.status()).toBe(404)
        await expect(page.getByRole('navigation')).toHaveCount(0)
        const signInLink = page.getByRole('link', { name: 'Sign in' })
        await expect(signInLink).toHaveCount(1)
        const href = new URL((await signInLink.getAttribute('href')) ?? '', 'http://console.test')
        expect(href.pathname).toBe('/_admin/login')
        expect(href.searchParams.get('next')).toBe('/_admin/users')
        const usersDocument = withoutEcho(await page.content(), '/_admin/users')
        expect((await page.goto(MISSING_CONSOLE_ADDRESS))?.status()).toBe(404)
        expect(withoutEcho(await page.content(), MISSING_CONSOLE_ADDRESS)).toBe(usersDocument)
        expect((await page.goto('/no-such-page'))?.status()).toBe(404)
        await expect(page.locator('a[href*="/_admin"]')).toHaveCount(0)
        await page.goto('/_admin/users')
        await page.getByRole('link', { name: 'Sign in' }).click()
        await expect(page).toHaveURL(/\/_admin\/login\?next=/)
        await page.getByLabel('Email address').fill(ADMIN.email)
        await page.getByLabel('Password').fill(ADMIN.password)
        await page.getByRole('button', { name: 'Sign in' }).click()
        await expect(page).toHaveURL('/_admin/users')
        await expect(page.getByRole('main')).toBeVisible()
      })

      await test.step('ADMIN-DASHBOARD-LOGIN-016: signing out lands on the sign-in card with one status line saying so, and the same card opened any other way says nothing', async () => {
        await page
          .locator('[data-component-type="dropdown-menu"]')
          .getByRole('button')
          .first()
          .click()
        await page.getByRole('menuitem', { name: 'Sign out' }).click()
        await expect(page).toHaveURL(/\/_admin\/login\?signed-out=1$/)
        const card = page.getByRole('main')
        await expect(
          card.getByRole('status').filter({ hasText: 'You’re signed out.' })
        ).toBeVisible()
        await expect(card.getByRole('alert')).toHaveCount(0)
        await page.goto('/_admin/login')
        await expect(page.getByText('You’re signed out.')).toHaveCount(0)
        await page.goto('/_admin/login?signed-out=forged')
        await expect(page.getByText('You’re signed out.')).toHaveCount(0)
      })

      await test.step('ADMIN-DASHBOARD-LOGIN-021: on an instance offering two-step, an administrator who has not turned it on signs in with the password alone', async () => {
        await startServerWithSchema(twoStepApp, { adminBootstrap: ADMIN })
        await createAuthenticatedAdmin(OPERATOR)
        await page.context().clearCookies()
        await submitPassword(page, OPERATOR)
        await expect(page).toHaveURL('/_admin')
        await expect(page.getByRole('main')).toBeVisible()
        await expect(page.getByLabel('Verification code')).toHaveCount(0)
        expect((await currentUser(page))?.email).toBe(OPERATOR.email)
      })

      await test.step('ADMIN-DASHBOARD-LOGIN-026: a wrong password turning two-step on is said on the password field in console wording, and Turn on stays beside the field', async () => {
        const viewport = page.viewportSize()
        await page.setViewportSize({ width: 1280, height: 900 })
        await page.goto('/_admin/profile')
        const enrol = page
          .getByRole('main')
          .locator('form')
          .filter({ has: page.getByLabel('Password', { exact: true }) })
        const password = enrol.getByLabel('Password', { exact: true })
        const turnOn = enrol.getByRole('button', { name: 'Turn on' })
        await password.fill('NotThePassword123!')
        await turnOn.click()
        await expect(password).toHaveAttribute('aria-invalid', 'true')
        await expect(password).toHaveAccessibleDescription(/password is incorrect/i)
        await expect(password).toBeFocused()
        await expect(page.getByText('Invalid password', { exact: true })).toHaveCount(0)
        const field = (await password.boundingBox())!
        const button = (await turnOn.boundingBox())!
        expect(button.y, JSON.stringify({ field, button })).toBeLessThan(field.y + field.height)
        expect(button.x).toBeGreaterThan(field.x + field.width - 1)
        if (viewport !== null) await page.setViewportSize(viewport)
      })

      await test.step('ADMIN-DASHBOARD-LOGIN-025: the form turning two-step on is a form named Turn on two-step verification', async () => {
        await page.goto('/_admin/profile')
        const enrol = page.getByRole('form', { name: 'Turn on two-step verification' })
        await expect(enrol).toHaveCount(1)
        await expect(enrol.getByLabel('Password', { exact: true })).toBeVisible()
      })

      await test.step('ADMIN-DASHBOARD-LOGIN-023: an administrator turns two-step on from the profile, sees the recovery codes once, and is asked for a code at the next sign-in', async () => {
        await page.goto('/_admin/profile')
        // -024's control half: the same profile on an instance offering two-step offers it
        await expect(page.getByRole('main')).toContainText(/two-step/i)
        const password = page.getByRole('main').getByLabel('Password', { exact: true })
        const enrol = page
          .getByRole('main')
          .locator('form')
          .filter({ has: page.getByLabel('Password', { exact: true }) })
        await expect(enrol).toHaveCount(1)
        await password.fill(OPERATOR.password)
        await enrol.getByRole('button').click()
        await expect(page.getByRole('img', { name: /QR code/ })).toBeVisible()
        const secret = (await page.getByTestId('totp-secret').textContent())?.trim() ?? ''
        await page.getByLabel('Verification code').fill(generateSync({ secret }))
        await page.getByRole('button', { name: 'Verify' }).click()
        await expect(
          page.getByRole('list', { name: 'Recovery codes' }).getByRole('listitem')
        ).toHaveCount(10)
        await page.getByRole('checkbox', { name: 'I have saved these codes' }).check()
        await page.getByRole('button', { name: 'Done' }).click()
        const session = await page.request.get('/api/auth/get-session')
        expect(
          ((await session.json()) as { user?: { twoFactorEnabled?: boolean } }).user
            ?.twoFactorEnabled
        ).toBe(true)
        await page.goto('/_admin/profile')
        await expect(page.getByRole('list', { name: 'Recovery codes' })).toHaveCount(0)
        await expect(page.getByRole('img', { name: /QR code/ })).toHaveCount(0)
        await page.context().clearCookies()
        await submitPassword(page, OPERATOR)
        await expect(page).toHaveURL(CODE_STEP)
        await expect(page.getByLabel('Verification code')).toBeVisible()
      })

      await test.step('ADMIN-DASHBOARD-LOGIN-022: the code step opened with no sign-in waiting says so and leads back to the console sign-in card', async () => {
        await page.context().clearCookies()
        const response = await page.goto(CODE_STEP)
        expect(response?.status()).toBe(200)
        await expect(page.getByLabel('Verification code')).toHaveCount(0)
        await expect(page.getByRole('status')).toContainText('Your sign-in has expired')
        const back = page.getByRole('link', { name: 'Back to sign in' })
        await expect(back).toHaveCount(1)
        await expect(back).toHaveAttribute('href', '/_admin/login')
      })

      // The recovery codes -018's enrolment hands out, which -019 signs in with
      const enrolled = { backupCodes: [] as readonly string[] }

      await test.step('ADMIN-DASHBOARD-LOGIN-018: an administrator with two-step on is asked for a code after the password, and the authenticator code finishes the sign-in', async () => {
        await signIn({ email: ADMIN.email, password: ADMIN.password })
        const { secret, backupCodes } = await enrolByApi(page, ADMIN.password)
        Object.assign(enrolled, { backupCodes })
        await submitPassword(page, ADMIN)
        await expect(page).toHaveURL(CODE_STEP)
        await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
        const code = page.getByLabel('Verification code')
        await expect(code).toHaveCount(1)
        await expect(code).toBeFocused()
        expect(await currentUser(page)).toBeNull()
        await code.fill(generateSync({ secret }))
        await page
          .locator('form')
          .filter({ has: code })
          .getByRole('button', { name: 'Verify' })
          .click()
        await expect(page).toHaveURL('/_admin')
        await expect(page.getByRole('main')).toBeVisible()
        expect((await currentUser(page))?.email).toBe(ADMIN.email)
      })

      await test.step('ADMIN-DASHBOARD-LOGIN-025: once two-step is on, the form turning it off is named Turn off two-step verification, and the enrolment form is gone', async () => {
        await page.goto('/_admin/profile')
        await expect(
          page.getByRole('form', { name: 'Turn off two-step verification' })
        ).toHaveCount(1)
        await expect(page.getByRole('form', { name: 'Turn on two-step verification' })).toHaveCount(
          0
        )
      })

      await test.step('ADMIN-DASHBOARD-LOGIN-020: a wrong code keeps the code step open with an error, and signs nobody in', async () => {
        await page.context().clearCookies()
        await submitPassword(page, ADMIN)
        await expect(page).toHaveURL(CODE_STEP)
        await page.getByLabel('Verification code').fill('000000')
        await page.getByRole('button', { name: 'Verify' }).click()
        await expect(page.getByRole('alert')).toBeVisible()
        await expect(page).toHaveURL(CODE_STEP)
        await expect(page.getByLabel('Verification code')).toBeVisible()
        expect(await currentUser(page)).toBeNull()
        expect((await page.goto('/_admin'))?.status()).toBe(404)
      })

      await test.step('ADMIN-DASHBOARD-LOGIN-028: a wrong code on the code step is said on the code field in console wording, never as the auth server’s own words', async () => {
        await page.context().clearCookies()
        await submitPassword(page, ADMIN)
        await expect(page).toHaveURL(CODE_STEP)
        const code = page.getByLabel('Verification code')
        await code.fill('000000')
        await page.getByRole('button', { name: 'Verify' }).click()
        await expect(code).toHaveAttribute('aria-invalid', 'true')
        await expect(code).toHaveAccessibleDescription(/code didn’t work/i)
        await expect(page.getByText(/^Invalid (two factor |TOTP )?code$/i)).toHaveCount(0)
      })

      await test.step('ADMIN-DASHBOARD-LOGIN-027: choosing a recovery code puts the recovery field in place of the authenticator one', async () => {
        // Still on the code step -028 left open
        await expect(page.getByLabel('Verification code')).toBeVisible()
        await page.getByRole('button', { name: /recovery code/i }).click()
        await expect(page.getByLabel('Recovery code')).toBeVisible()
        await expect(page.getByLabel('Verification code')).toBeHidden()
      })

      await test.step('ADMIN-DASHBOARD-LOGIN-019: on the code step, a recovery code finishes the sign-in in place of the authenticator code', async () => {
        await submitPassword(page, ADMIN)
        await expect(page).toHaveURL(CODE_STEP)
        await page.getByRole('button', { name: /recovery code/i }).click()
        const recovery = page.locator('form').filter({ has: page.getByLabel('Recovery code') })
        await recovery.getByLabel('Recovery code').fill(enrolled.backupCodes[0] ?? '')
        await recovery.getByRole('button', { name: 'Verify' }).click()
        await expect(page).toHaveURL('/_admin')
        await expect(page.getByRole('main')).toBeVisible()
        expect((await currentUser(page))?.email).toBe(ADMIN.email)
        // Signed out again: the next boot starts from the sign-in card
        await page.context().clearCookies()
      })

      await test.step('ADMIN-DASHBOARD-LOGIN-017: on an instance that cannot send mail, a wrong password states the failure and says who can reset it, with no recovery link', async () => {
        await startServerWithSchema(dashboardApp, {
          adminBootstrap: ADMIN,
          env: { SMTP_HOST: '' },
        })
        await page.goto('/_admin/login')
        await page.getByLabel('Email').fill(ADMIN.email)
        await page.getByLabel('Password').fill('NotThePassword123!')
        await page.getByRole('button', { name: 'Sign in' }).click()
        const alert = page.getByRole('alert')
        await expect(alert).toContainText('Email or password didn’t match.')
        await expect(alert).toContainText(/ask .*admin/i)
        await expect(alert.getByRole('link')).toHaveCount(0)
      })

      // The brand-mark steps run LAST and on `hostApp`, an app that is NOT
      // Sovrium and ships no `public/` asset of its own — so anything
      // Sovrium-shaped answering below came from the ENGINE. Booting
      // `dashboardApp` instead would leave that ambiguous, which is why these
      // four cannot share the workflow above and why nothing follows them.
      await test.step('ADMIN-DASHBOARD-LOGIN-010: the engine serves both grounds of the mark as font-independent SVG', async () => {
        await startServerWithSchema(hostApp, { adminBootstrap: ADMIN })
        const onLight = await page.request.get(BRAND_MARK_ON_LIGHT)
        const onDark = await page.request.get(BRAND_MARK_ON_DARK)
        expect(onLight.status()).toBe(200)
        expect(onDark.status()).toBe(200)
        expect(onLight.headers()['content-type']).toContain('image/svg+xml')

        // The two files carry DIFFERENT inks: one file served twice would
        // satisfy a status check and still paint a black mark on a black page.
        const lightBody = await onLight.text()
        const darkBody = await onDark.text()
        expect(lightBody).toContain(INK_ON_LIGHT)
        expect(darkBody).toContain(INK_ON_DARK)
        expect(lightBody).not.toContain(INK_ON_DARK)

        // Neither is live text, and neither masters its ink to `currentColor` —
        // loaded through `<img>` both resolve against the SVG's own document.
        expect(lightBody).not.toContain('<text')
        expect(lightBody).not.toContain('currentColor')
        expect(darkBody).not.toContain('currentColor')
      })

      await test.step('ADMIN-DASHBOARD-LOGIN-011: the mark route is root-only and fails closed', async () => {
        const throughMount = await page.request.get(`/_admin${BRAND_MARK_ON_LIGHT}`)
        const unknown = await page.request.get('/assets/brand/sovrium/mark-chartreuse.svg')
        const traversal = await page.request.get('/assets/brand/sovrium/../../../.env')
        expect(throughMount.status()).toBe(404)
        expect(unknown.status()).toBe(404)
        expect(traversal.status()).toBe(404)

        // The server survived every miss — the route fails closed, not over.
        const stillServed = await page.request.get(BRAND_MARK_ON_LIGHT)
        expect(stillServed.status()).toBe(200)
      })

      await test.step('ADMIN-DASHBOARD-LOGIN-012: the sign-in card draws the app own mark by its declared root path, not Sovrium mark', async () => {
        await startServerWithSchema(loggedHostApp, { adminBootstrap: ADMIN })
        await page.goto('/_admin/login')
        await expect(page.locator(`img[src="${HOST_LOGO_ON_LIGHT}"]`)).toHaveAttribute(
          'alt',
          'Acme Invoicing'
        )
        await expect(page.locator('img[src^="/assets/brand/sovrium/"]')).toHaveCount(0)
        await expect(page.getByText('S', { exact: true })).toHaveCount(0)
      })

      await test.step('ADMIN-DASHBOARD-LOGIN-013: the app logo inverts with the colour scheme, one ground at a time', async () => {
        const onLight = page.locator(`img[src="${HOST_LOGO_ON_LIGHT}"]`)
        const onDark = page.locator(`img[src="${HOST_LOGO_ON_DARK}"]`)
        await page.emulateMedia({ colorScheme: 'light' })
        await page.goto('/_admin/login')
        await expect(onLight).toBeVisible()
        await expect(onDark).toBeHidden()
        await page.emulateMedia({ colorScheme: 'dark' })
        await page.goto('/_admin/login')
        await expect(onDark).toBeVisible()
        await expect(onLight).toBeHidden()
      })
    }
  )
})
