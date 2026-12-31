/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { generateSync } from 'otplib'
import { test, expect } from '@/specs/fixtures'
import { captureCliCommand } from '@/specs/fixtures/cli'
import { extractOtpCode, extractUrlFromEmail } from '@/specs/fixtures/email'
import { waitForIslandReady } from '@/specs/fixtures/island'
import { generatePkcePair } from '@/specs/fixtures/oauth'
import { PASSKEY_SERVER_ENV, registerPasskeyFromAccountPage } from '@/specs/fixtures/passkeys'
import { createLocalOidcProvider } from '@/specs/fixtures/sso-oidc-provider'
import { addVirtualAuthenticator } from '@/specs/fixtures/webauthn'
import type { MailpitHelper } from '@/specs/fixtures/email'
import type { OAuthTestHelper } from '@/specs/fixtures/oauth'
import type { ServerFixtures } from '@/specs/fixtures/types'
import type { Page } from '@playwright/test'

/**
 * E2E Tests for the app's configurable sign-in page (`auth.loginPage`)
 *
 * Source: docs/user-stories/as-developer/authentication/login-page.md
 *
 * Every redirect the engine makes to send a signed-out visitor to sign in names the app's own
 * sign-in page. These specs boot an app declaring `auth.loginPage: /account/sign-in` and follow
 * each of those redirects. Each one asserts the configured path AND that the way back
 * (`callbackURL`) survives, since a redirect that lands on the right page but forgets where the
 * visitor was going is the same dead end.
 */

/** The sign-in page these apps declare instead of the engine's `/login`. */
const SIGN_IN_PATH = '/account/sign-in'

/** The loopback callback the client registers; each spec answers it with `page.route`. */
const CONSENT_CALLBACK = 'http://localhost:33418/callback'

/** An app whose only sign-in page is at {@link SIGN_IN_PATH}, with a landing after it. */
const accountDeskApp = {
  name: 'account-desk',
  auth: {
    strategies: [{ type: 'emailAndPassword' as const }],
    loginPage: SIGN_IN_PATH,
  },
  pages: [
    {
      name: 'sign-in',
      path: SIGN_IN_PATH,
      meta: { lang: 'en-US', title: 'Sign in', description: 'Sign in to your account' },
      components: [
        {
          type: 'form' as const,
          props: { id: 'sign-in-form' },
          action: {
            type: 'auth' as const,
            method: 'login' as const,
            strategy: 'email' as const,
            onSuccess: { navigate: '/welcome' },
          },
        },
      ],
    },
    {
      name: 'welcome',
      path: '/welcome',
      meta: { lang: 'en-US', title: 'Welcome', description: 'Welcome back' },
      components: [{ type: 'text' as const, element: 'h1' as const, content: 'Welcome' }],
    },
  ],
}

/** A page of the app only a signed-in reader may open, deep inside its navigation. */
const DEEP_LINK = '/administration/finances/forecast'

/**
 * {@link accountDeskApp} plus a protected deep link whose access rule sends a
 * signed-out visitor to the sign-in page — which appends `?redirect=<path>`.
 */
const deepLinkApp = {
  ...accountDeskApp,
  pages: [
    ...accountDeskApp.pages,
    {
      name: 'forecast',
      path: DEEP_LINK,
      access: { require: 'authenticated' as const, redirectTo: SIGN_IN_PATH },
      meta: { lang: 'en-US', title: 'Forecast', description: 'Quarterly forecast' },
      components: [{ type: 'text' as const, element: 'h1' as const, content: 'Forecast' }],
    },
  ],
}

/** The page a sign-in owing its second step is sent to (APP-AUTH-LOGIN-PAGE-012). */
const TWO_STEP_PATH = '/account/two-step'

/** A second sign-in page sharing that code page (APP-AUTH-LOGIN-PAGE-033). */
const STAFF_SIGN_IN_PATH = '/staff/sign-in'

/** The password of the reader who turns two-step verification on. */
const TWO_STEP_PASSWORD = 'TwoStep-Ada-2026'

/**
 * {@link accountDeskApp} with two-step verification on: its sign-in form sends
 * a reader still owing a code to {@link TWO_STEP_PATH}, whose code form checks it.
 */
const twoStepAccountDeskApp = {
  ...accountDeskApp,
  auth: { ...accountDeskApp.auth, twoFactor: { issuer: 'Account Desk' } },
  pages: [
    {
      name: 'sign-in',
      path: SIGN_IN_PATH,
      meta: { lang: 'en-US', title: 'Sign in', description: 'Sign in to your account' },
      components: [
        {
          type: 'form' as const,
          props: { id: 'sign-in-form' },
          action: {
            type: 'auth' as const,
            method: 'login' as const,
            strategy: 'email' as const,
            onSuccess: { navigate: '/welcome' },
            onTwoFactor: { navigate: TWO_STEP_PATH },
          },
        },
      ],
    },
    {
      name: 'two-step',
      path: TWO_STEP_PATH,
      meta: { lang: 'en-US', title: 'Enter your code', description: 'Second step' },
      components: [
        {
          type: 'form' as const,
          props: { id: 'two-step-form' },
          // Names /welcome as its destination; where the reader's sign-in was
          // headed wins over it, as on the sign-in form (-031).
          action: {
            type: 'auth' as const,
            method: 'verifyTwoFactor' as const,
            factor: 'totp' as const,
            submitLabel: 'Verify',
            onSuccess: { navigate: '/welcome' },
          },
        },
      ],
    },
    {
      name: 'welcome',
      path: '/welcome',
      meta: { lang: 'en-US', title: 'Welcome', description: 'Welcome back' },
      components: [{ type: 'text' as const, element: 'h1' as const, content: 'Welcome' }],
    },
    // A second sign-in page sharing the same code page, headed for the staff
    // desk: the sign-in form's destination wins over the code form's (-033).
    {
      name: 'staff-sign-in',
      path: STAFF_SIGN_IN_PATH,
      meta: { lang: 'en-US', title: 'Staff sign in', description: 'Sign in to the staff desk' },
      components: [
        {
          type: 'form' as const,
          props: { id: 'staff-sign-in-form' },
          action: {
            type: 'auth' as const,
            method: 'login' as const,
            strategy: 'email' as const,
            onSuccess: { navigate: '/staff-desk' },
            onTwoFactor: { navigate: TWO_STEP_PATH },
          },
        },
      ],
    },
    {
      name: 'staff-desk',
      path: '/staff-desk',
      meta: { lang: 'en-US', title: 'Staff desk', description: 'The staff desk' },
      components: [{ type: 'text' as const, element: 'h1' as const, content: 'Staff desk' }],
    },
  ],
}

/** Turns two-step verification on for the signed-in reader; returns her authenticator secret. */
async function turnOnTwoStep(page: Page): Promise<string> {
  const enabled = await page.request.post('/api/auth/two-factor/enable', {
    data: { password: TWO_STEP_PASSWORD },
  })
  expect(enabled.status()).toBe(200)
  const { totpURI } = (await enabled.json()) as { totpURI: string }
  const secret = totpURI.match(/secret=([A-Z2-7]+)/)?.[1] ?? ''
  const verified = await page.request.post('/api/auth/two-factor/verify-totp', {
    data: { code: generateSync({ secret }) },
  })
  expect(verified.status()).toBe(200)
  return secret
}

/** Fill and submit the sign-in form on {@link SIGN_IN_PATH} (the page must already be open). */
async function submitSignIn(page: Page, email: string, password: string): Promise<void> {
  await page.locator('#sign-in-form input[type="email"]').fill(email)
  await page.locator('#sign-in-form input[type="password"]').fill(password)
  await page.locator('#sign-in-form button[type="submit"]').click()
}

/**
 * The `/api/auth/oauth2/authorize` URL a real client opens in the browser:
 * PKCE-S256, the registered loopback redirect, and a `state` it checks.
 */
async function authorizeUrl(clientId: string, state: string): Promise<string> {
  const pkce = await generatePkcePair()
  const params = new URLSearchParams({
    response_type: 'code',
    client_id: clientId,
    redirect_uri: CONSENT_CALLBACK,
    scope: 'openid profile',
    state,
    code_challenge: pkce.codeChallenge,
    code_challenge_method: 'S256',
  })
  return `/api/auth/oauth2/authorize?${params.toString()}`
}

/** Answer the loopback callback with a tiny page, so a navigation to it completes. */
async function serveLoopbackCallback(page: Page): Promise<void> {
  await page.route('http://localhost:33418/**', (route) =>
    route.fulfill({ status: 200, contentType: 'text/html', body: '<p>callback reached</p>' })
  )
}

// ── Every way in (APP-AUTH-LOGIN-PAGE-015 to -024) ───────────────────────────

/** The page a signed-in reader lands on when no application sent her. */
const WELCOME_PAGE = {
  name: 'welcome',
  path: '/welcome',
  meta: { lang: 'en-US', title: 'Welcome', description: 'Welcome back' },
  components: [{ type: 'text', element: 'h1', content: 'Welcome' }],
} as const

/** The password form every sign-in page below carries, so a later step can use it. */
const PASSWORD_FORM = {
  type: 'form',
  props: { id: 'sign-in-form' },
  action: {
    type: 'auth',
    method: 'login',
    strategy: 'email',
    onSuccess: { navigate: '/welcome' },
  },
} as const

/**
 * The account desk with its sign-in page at {@link SIGN_IN_PATH} holding the
 * password form plus `forms`, the `auth` settings the way in needs, and any
 * other page it opens.
 */
const deskWith = <
  const A extends object,
  const F extends readonly object[],
  const P extends readonly object[] = readonly [],
>(
  auth: A,
  forms: F,
  extraPages?: P
) => ({
  name: 'account-desk',
  auth: { loginPage: SIGN_IN_PATH, ...auth },
  pages: [
    {
      name: 'sign-in',
      path: SIGN_IN_PATH,
      meta: { lang: 'en-US', title: 'Sign in', description: 'Sign in to your account' },
      components: [PASSWORD_FORM, ...forms],
    },
    WELCOME_PAGE,
    ...(extraPages ?? []),
  ],
})

/** A form that mails a sign-in link to the address typed in it. */
const MAGIC_LINK_FORM = {
  type: 'form',
  props: { id: 'magic-link-form' },
  action: {
    type: 'auth',
    method: 'login',
    strategy: 'magicLink',
    submitLabel: 'Send me a link',
    onSuccess: { navigate: '/welcome' },
  },
} as const

/** The second-step form, on the sign-in page itself. */
const TWO_STEP_FORM = {
  type: 'form',
  props: { id: 'two-step-form' },
  action: {
    type: 'auth',
    method: 'verifyTwoFactor',
    factor: 'totp',
    submitLabel: 'Verify',
    onSuccess: { navigate: '/welcome' },
  },
} as const

/** A sign-up form on the sign-in page, for a newcomer an application sent there. */
const SIGN_UP_FORM = {
  type: 'form',
  props: { id: 'sign-up-form' },
  action: { type: 'auth', method: 'signup', onSuccess: { navigate: '/welcome' } },
} as const

/** The page an emailed invitation opens: accepting it chooses a password and signs the invitee in. */
const INVITATION_PAGE = {
  name: 'invite',
  path: '/invite',
  meta: { lang: 'en-US', title: 'Invitation', description: 'Join the account desk' },
  invitation: {},
  components: [
    {
      type: 'form',
      props: { id: 'accept' },
      action: {
        type: 'auth',
        method: 'acceptInvitation',
        submitLabel: 'Accept and join',
        onSuccess: { navigate: '/welcome' },
      },
    },
  ],
} as const

/** Register the client Claude stands for: public, PKCE, the loopback return address. */
async function registerClaude(oauthClient: OAuthTestHelper): Promise<string> {
  const { client_id } = await oauthClient.registerClient({
    clientName: 'Claude',
    redirectUris: [CONSENT_CALLBACK],
    applicationType: 'native',
    tokenEndpointAuthMethod: 'none',
  })
  return client_id
}

/**
 * The browser reaches the consent screen for `clientId`; allowing it hands the
 * client a code with the `state` it sent. The way every spec below ends.
 */
async function expectConsentThenCode(page: Page, clientId: string, state: string): Promise<void> {
  // Wait until the browser leaves the sign-in pages and the auth endpoints, then
  // say where it went: the consent screen, not the form's own destination
  await page.waitForURL(
    (url) =>
      url.pathname !== SIGN_IN_PATH &&
      url.pathname !== '/login' &&
      !url.pathname.startsWith('/api/'),
    { timeout: 15_000 }
  )
  expect(new URL(page.url()).pathname).toBe('/oauth/consent')
  expect(new URL(page.url()).searchParams.get('client_id')).toBe(clientId)
  await page.getByRole('button', { name: 'Allow' }).click()
  await page.waitForURL((url) => url.href.startsWith(CONSENT_CALLBACK))
  const callback = new URL(page.url())
  expect(callback.searchParams.get('code')).toMatch(/\S{8,}/)
  expect(callback.searchParams.get('state')).toBe(state)
}

/** The path and query of the first link in a mail whose address matches `pattern`. */
function mailedPath(email: { HTML: string; Text: string }, pattern: RegExp): string {
  const html = email.HTML.replaceAll('&amp;', '&')
  const link =
    extractUrlFromEmail(html, pattern) ??
    email.Text.match(/https?:\/\/\S+/g)?.find((candidate) => pattern.test(candidate))
  expect(link, 'the mail carries the link').toBeTruthy()
  const url = new URL(link ?? '')
  return `${url.pathname}${url.search}`
}

/** The subject the account desk's sign-in link mails carry, so a spec waits for that mail only. */
const SIGN_IN_LINK_SUBJECT = 'Your account desk sign-in link'

/** The subject of the mail that confirms a new account desk address. */
const CONFIRM_SUBJECT = 'Confirm your account desk address'

/** The account desk's mailed sign-in link, worded so its address is easy to find. */
const SIGN_IN_LINK_TEMPLATE = {
  magicLink: { subject: SIGN_IN_LINK_SUBJECT, text: 'Open $url to sign in.' },
} as const

/**
 * Open a mailed link in the browser. The link's first answer is a redirect
 * built on the server's own address, which the spawned test server names with
 * the port it was asked for (`0`); so the first hop is followed by hand, on
 * this page's origin, and the rest by the browser.
 */
async function openMailedLink(page: Page, path: string): Promise<void> {
  const answer = await page.request.get(path, { maxRedirects: 0 })
  const location = answer.headers()['location']
  if (location === undefined) {
    await page.goto(path)
    return
  }
  const next = new URL(location, page.url())
  await page.goto(`${next.pathname}${next.search}`)
}

/** The signed authorize request in a sign-in page address, as the page sends it back. */
function signedRequestOf(signInUrl: URL): string {
  const signed = signInUrl.searchParams.getAll('ba_param')
  const kept = [...signInUrl.searchParams].filter(
    ([key]) => key === 'sig' || key === 'ba_param' || signed.includes(key)
  )
  return new URLSearchParams(kept).toString()
}

/** Fill and send the sign-up form on the sign-in page (its name field too, when drawn). */
async function fillSignUp(page: Page, email: string, password: string): Promise<void> {
  const form = page.locator('#sign-up-form')
  const name = form.locator('input[name="name"]')
  if ((await name.count()) > 0) await name.fill('New reader')
  await form.locator('input[type="email"]').fill(email)
  await form.locator('input[type="password"]').first().fill(password)
  await form.locator('button[type="submit"]').click()
}

// ── The built-in sign-in page (APP-AUTH-LOGIN-PAGE-025 to -030) ──────────────

/** An app with sign-in on and no page at all: the engine serves its own sign-in page. */
const pagelessDesk = <const A extends object>(auth?: A) => ({
  name: 'atelier-desk',
  auth: { strategies: [{ type: 'emailAndPassword' as const }], ...auth },
})

/** The environment of the built-in-page app of -025, which -030's first leg reuses. */
const BUILT_IN_DESK_ENV = { MCP_ENABLED: 'true' } as const

/**
 * The page at `auth.landingPath`: the engine sends a signed-in reader on to her
 * role's landing, and the page turns a signed-out one back to sign in.
 */
const DESK_LANDING_PAGE = {
  name: 'desk',
  path: '/desk',
  access: { require: 'authenticated', redirectTo: '/login' },
  meta: { lang: 'en-US', title: 'Desk', description: 'Your desk' },
  components: [{ type: 'text', element: 'p', content: 'Opening your desk' }],
} as const

/** The browser's session belongs to `email`. */
async function expectSignedInAs(page: Page, email: string): Promise<void> {
  const session = await page.request.get('/api/auth/get-session')
  expect(session.status()).toBe(200)
  expect(((await session.json()) as { user?: { email?: string } } | null)?.user?.email).toBe(email)
}

/**
 * The form of the engine's own sign-in page whose button is `submit`: the
 * password form by default. Scoped by its button rather than by position, since
 * the harness opens sign-up and the page then draws a sign-up form with its own
 * Email and Password fields.
 */
const builtInForm = (page: Page, submit: RegExp = /^sign in$/i) =>
  page.locator('form').filter({ has: page.getByRole('button', { name: submit }) })

/** Sign in with the password form of the engine's own sign-in page. */
async function signInOnBuiltInPage(page: Page, email: string, password: string): Promise<void> {
  const form = builtInForm(page)
  await form.getByLabel('Email', { exact: true }).fill(email)
  await form.getByLabel('Password', { exact: true }).fill(password)
  await form.getByRole('button', { name: /^sign in$/i }).click()
}

test.describe('US-AUTH-LOGIN-PAGE: The app names its own sign-in page', () => {
  // ── @spec tests ──────────────────────────────────────────────────────────

  test(
    'APP-AUTH-LOGIN-PAGE-001: a signed-out OAuth authorize request is sent to the configured sign-in page',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema, createAuthenticatedUser, oauthClient }) => {
      // GIVEN: an app whose sign-in page is /account/sign-in, and a registered client
      await startServerWithSchema(accountDeskApp)
      await createAuthenticatedUser({ email: 'ada@account-desk.example' })
      const { client_id } = await oauthClient.registerClient({
        clientName: 'Claude Code',
        redirectUris: [CONSENT_CALLBACK],
        applicationType: 'native',
        tokenEndpointAuthMethod: 'none',
      })
      await page.context().clearCookies()

      // WHEN: a signed-out browser opens the client's authorize URL
      const response = await page.request.get(await authorizeUrl(client_id, 'state-lp-001'), {
        maxRedirects: 0,
      })

      // THEN: it is redirected to this app's own sign-in page, not to /login
      expect([302, 303]).toContain(response.status())
      const origin = new URL(response.url()).origin
      const target = new URL(response.headers()['location'] ?? '', origin)
      expect(target.origin).toBe(origin)
      expect(target.pathname).toBe(SIGN_IN_PATH)

      // AND: the authorize request travels with it, so signing in can resume it
      expect(target.searchParams.get('client_id')).toBe(client_id)
      expect(target.searchParams.get('state')).toBe('state-lp-001')
    }
  )

  test(
    'APP-AUTH-LOGIN-PAGE-002: a signed-out visitor to the consent page is sent to the configured sign-in page with a callbackURL back to that consent URL',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema, createAuthenticatedUser, oauthClient }) => {
      // GIVEN: a real signed consent URL for a registered client, obtained while
      // signed in — the link a client hands to a browser whose session expired
      await startServerWithSchema(accountDeskApp)
      await createAuthenticatedUser({ email: 'grace@account-desk.example' })
      const { client_id } = await oauthClient.registerClient({
        clientName: 'Claude Code',
        redirectUris: [CONSENT_CALLBACK],
        applicationType: 'native',
        tokenEndpointAuthMethod: 'none',
      })
      const authorize = await page.request.get(await authorizeUrl(client_id, 'state-lp-002'), {
        maxRedirects: 0,
      })
      const origin = new URL(authorize.url()).origin
      const consent = new URL(authorize.headers()['location'] ?? '', origin)
      expect(consent.pathname).toBe('/oauth/consent')
      const consentPath = `${consent.pathname}${consent.search}`
      await page.context().clearCookies()

      // WHEN: the signed-out browser opens that consent URL
      const response = await page.request.get(consentPath, { maxRedirects: 0 })

      // THEN: it is sent to the configured sign-in page on this origin, carrying
      // the consent URL to come back to
      expect([302, 303]).toContain(response.status())
      const target = new URL(response.headers()['location'] ?? '', origin)
      expect(target.origin).toBe(origin)
      expect(target.pathname).toBe(SIGN_IN_PATH)
      expect(target.searchParams.get('callbackURL')).toBe(consentPath)
    }
  )

  test(
    'APP-AUTH-LOGIN-PAGE-003: when the session ends while the consent screen is open, clicking Allow sends the browser to the configured sign-in page with a callbackURL back to the consent URL',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema, createAuthenticatedUser, oauthClient }) => {
      // GIVEN: a user on the consent screen, whose session then ends
      await startServerWithSchema(accountDeskApp)
      await createAuthenticatedUser({ email: 'margaret@account-desk.example' })
      const { client_id } = await oauthClient.registerClient({
        clientName: 'Claude Code',
        redirectUris: [CONSENT_CALLBACK],
        applicationType: 'native',
        tokenEndpointAuthMethod: 'none',
      })
      await serveLoopbackCallback(page)
      await page.goto(await authorizeUrl(client_id, 'state-lp-003'))
      await expect(page).toHaveURL(/\/oauth\/consent\?/)
      const consent = new URL(page.url())
      const consentPath = `${consent.pathname}${consent.search}`
      await page.context().clearCookies()

      // WHEN: the user clicks Allow
      await page.getByRole('button', { name: 'Allow' }).click()

      // THEN: the page sends them to this app's sign-in page, with the way back
      await page.waitForURL((url) => url.pathname === SIGN_IN_PATH)
      const landed = new URL(page.url())
      expect(landed.origin).toBe(consent.origin)
      expect(landed.searchParams.get('callbackURL')).toBe(consentPath)
    }
  )

  test(
    'APP-AUTH-LOGIN-PAGE-004: a visitor sent from the consent page to the configured sign-in page signs in there and lands back on the consent screen',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema, createAuthenticatedUser, oauthClient }) => {
      // GIVEN: a registered client, and a consent URL whose browser then signs out
      await startServerWithSchema(accountDeskApp)
      await createAuthenticatedUser({
        email: 'dorothy@account-desk.example',
        password: 'RoundTrip123!',
      })
      const { client_id } = await oauthClient.registerClient({
        clientName: 'Claude Code',
        redirectUris: [CONSENT_CALLBACK],
        applicationType: 'native',
        tokenEndpointAuthMethod: 'none',
      })
      await serveLoopbackCallback(page)
      await page.goto(await authorizeUrl(client_id, 'state-lp-004'))
      await expect(page).toHaveURL(/\/oauth\/consent\?/)
      const consent = new URL(page.url())
      const consentPath = `${consent.pathname}${consent.search}`
      await page.context().clearCookies()

      // WHEN: the signed-out browser reopens the consent URL, is sent to
      // /account/sign-in, and signs in with the form there
      await page.goto(consentPath)
      await page.waitForURL((url) => url.pathname === SIGN_IN_PATH)
      await page.locator('#sign-in-form input[type="email"]').fill('dorothy@account-desk.example')
      await page.locator('#sign-in-form input[type="password"]').fill('RoundTrip123!')
      await page.locator('#sign-in-form button[type="submit"]').click()

      // THEN: it lands back on that exact consent screen, not on the form's
      // own destination, and the decision completes with the client's state
      await page.waitForURL((url) => url.pathname === '/oauth/consent')
      expect(`${new URL(page.url()).pathname}${new URL(page.url()).search}`).toBe(consentPath)
      await page.getByRole('button', { name: 'Allow' }).click()
      await page.waitForURL((url) => url.href.startsWith(CONSENT_CALLBACK))
      expect(new URL(page.url()).searchParams.get('state')).toBe('state-lp-004')
    }
  )

  test(
    'APP-AUTH-LOGIN-PAGE-005: validate accepts a sign-in page that is a path on the app and refuses one naming another host, a relative path or a query',
    { tag: ['@spec', '@domain:auth'] },
    async () => {
      // GIVEN: a project directory whose config names its sign-in page
      // WHEN: it is validated with a path on this app, then with values that
      // would send a visitor elsewhere
      // THEN: the first is valid; each other is refused, naming the option and the value
      await expectValidateToGuardTheSignInPage()
    }
  )

  test(
    'APP-AUTH-LOGIN-PAGE-006: the site header installed from the library points its sign-in link at the configured sign-in page unless told otherwise',
    { tag: ['@spec', '@domain:auth'] },
    async () => {
      // GIVEN: a project whose sign-in page is /account/sign-in
      // WHEN: the site header is installed without, then with, an explicit sign-in link
      // THEN: the first points at the app's sign-in page, the second at the explicit link
      await expectTheHeaderSignInLinkToFollowTheSignInPage()
    }
  )

  test(
    'APP-AUTH-LOGIN-PAGE-007: a signed-out visitor to a protected deep link is sent to sign in and, once signed in, lands on that deep link',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema, createAuthenticatedUser }) => {
      // GIVEN: an app with a protected page deep in its navigation, and a reader
      // who has an account but is signed out
      await startServerWithSchema(deepLinkApp)
      // WHEN: she follows a link to that page, is sent to the sign-in page, and signs in
      // THEN: she lands on the page she was trying to open, not on the form's
      // configured destination
      await expectSignInToReachTheDeepLink(page, createAuthenticatedUser)
    }
  )

  test(
    'APP-AUTH-LOGIN-PAGE-008: a redirect naming another site, or the sign-in page itself, is ignored and signing in goes to the configured destination',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema, createAuthenticatedUser }) => {
      // GIVEN: the deep-link app and a signed-out reader
      await startServerWithSchema(deepLinkApp)
      // WHEN: she signs in from sign-in URLs whose redirect is a page of this app,
      // then names another site, a protocol-relative host, or the sign-in page itself
      // THEN: the first is followed; each other one is ignored for the configured destination
      await expectUnsafeRedirectsToBeIgnored(page, createAuthenticatedUser)
    }
  )

  test(
    'APP-AUTH-LOGIN-PAGE-009: when a sign-in URL carries several ways back, callbackURL wins over redirect, and redirect wins over the console next',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema, createAuthenticatedUser }) => {
      // GIVEN: the deep-link app and a signed-out reader
      await startServerWithSchema(deepLinkApp)
      // WHEN: she signs in from URLs carrying callbackURL and redirect, then redirect and next
      // THEN: callbackURL is followed, then redirect is followed
      await expectTheWaysBackToFollowTheirPrecedence(page, createAuthenticatedUser)
    }
  )

  // ── @regression test ─────────────────────────────────────────────────────

  test(
    'APP-AUTH-LOGIN-PAGE-010: validate and the server’s start warn when sign-in is on and no page is served at the sign-in page, naming the path, and validate says nothing once a page is there',
    { tag: ['@spec', '@domain:auth'] },
    async ({ startServerWithSchema, serverOutput }) => {
      // GIVEN: a project with email sign-in whose sign-in page is /account/sign-in
      // WHEN: it is validated with no page at that path, then with one
      // THEN: both are valid; the first warns naming auth.loginPage and the
      // path, and says the engine serves its own sign-in page there; the
      // second says nothing about it
      await expectValidateToWarnOfAMissingSignInPage()

      // WHEN: the server starts with no page at that path
      await startServerWithSchema(pagelessDesk({ loginPage: SIGN_IN_PATH }))
      // THEN: its start prints the same warning once, naming the path and the engine's page
      const warning = serverOutput()
        .split('\n')
        .filter((line) => line.includes('auth.loginPage'))
      expect(warning, serverOutput()).toHaveLength(1)
      expect(warning[0]).toContain(SIGN_IN_PATH)
      expect(warning[0]).toMatch(/engine/i)
    }
  )

  test(
    'APP-AUTH-LOGIN-PAGE-011: a reader sent to sign in by an application signs in on the form and continues to that application, whatever the form names as its destination',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema, createAuthenticatedUser, oauthClient }) => {
      // GIVEN: Dorothy has an account, a client app is registered, and she is signed out
      await startServerWithSchema(accountDeskApp)
      await createAuthenticatedUser({
        email: 'dorothy@account-desk.example',
        password: 'RoundTrip123!',
      })
      const { client_id } = await oauthClient.registerClient({
        clientName: 'Claude Code',
        redirectUris: [CONSENT_CALLBACK],
        applicationType: 'native',
        tokenEndpointAuthMethod: 'none',
      })
      await serveLoopbackCallback(page)
      await page.context().clearCookies()

      // WHEN: the client sends her browser to authorize, she lands on the
      // sign-in page, and signs in with the form there
      await page.goto(await authorizeUrl(client_id, 'state-lp-011'))
      await page.waitForURL((url) => url.pathname === SIGN_IN_PATH)
      await submitSignIn(page, 'dorothy@account-desk.example', 'RoundTrip123!')

      // THEN: the browser continues the authorization request to the consent
      // screen, not to the form's own /welcome
      await page.waitForURL((url) => url.pathname !== SIGN_IN_PATH)
      expect(new URL(page.url()).pathname).toBe('/oauth/consent')
      expect(new URL(page.url()).searchParams.get('client_id')).toBe(client_id)

      // AND: allowing it hands the client a code with the state it sent
      await page.getByRole('button', { name: 'Allow' }).click()
      await page.waitForURL((url) => url.href.startsWith(CONSENT_CALLBACK))
      const callback = new URL(page.url())
      expect(callback.searchParams.get('code')).toMatch(/\S{8,}/)
      expect(callback.searchParams.get('state')).toBe('state-lp-011')

      // WHEN: she signs out and opens the sign-in page directly, with no authorization request
      await page.context().clearCookies()
      await page.goto(SIGN_IN_PATH)
      await submitSignIn(page, 'dorothy@account-desk.example', 'RoundTrip123!')

      // THEN: the form goes to its own destination, as before (control)
      await page.waitForURL((url) => url.pathname === '/welcome')
      await expect(page.getByRole('heading', { name: 'Welcome' })).toBeVisible()
    }
  )

  test(
    'APP-AUTH-LOGIN-PAGE-012: a reader with two-step verification sent to sign in by an application continues to that application once her code is checked',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema, createAuthenticatedUser, oauthClient }) => {
      // GIVEN: Ada has two-step verification on, a client app is registered,
      // the sign-in form sends a reader owing a code to the code page, and she is signed out
      await startServerWithSchema(twoStepAccountDeskApp)
      await createAuthenticatedUser({
        email: 'ada@account-desk.example',
        password: TWO_STEP_PASSWORD,
      })
      const { client_id } = await oauthClient.registerClient({
        clientName: 'Claude Code',
        redirectUris: [CONSENT_CALLBACK],
        applicationType: 'native',
        tokenEndpointAuthMethod: 'none',
      })
      const secret = await turnOnTwoStep(page)
      await serveLoopbackCallback(page)
      await page.context().clearCookies()

      // WHEN: the client sends her browser to authorize, and she signs in with her password
      await page.goto(await authorizeUrl(client_id, 'state-lp-012'))
      await page.waitForURL((url) => url.pathname === SIGN_IN_PATH)
      await submitSignIn(page, 'ada@account-desk.example', TWO_STEP_PASSWORD)

      // THEN: she is on the code page, and the authorization request came with her
      await page.waitForURL((url) => url.pathname === TWO_STEP_PATH)
      expect(new URL(page.url()).searchParams.get('client_id')).toBe(client_id)

      // WHEN: she types her current code
      await page.getByLabel('Verification code').fill(generateSync({ secret }))
      await page.getByRole('button', { name: 'Verify' }).click()

      // THEN: the browser continues to the consent screen, not to /welcome
      await page.waitForURL((url) => url.pathname !== TWO_STEP_PATH)
      expect(new URL(page.url()).pathname).toBe('/oauth/consent')

      // AND: allowing it hands the client a code with the state it sent
      await page.getByRole('button', { name: 'Allow' }).click()
      await page.waitForURL((url) => url.href.startsWith(CONSENT_CALLBACK))
      expect(new URL(page.url()).searchParams.get('state')).toBe('state-lp-012')
    }
  )

  test(
    'APP-AUTH-LOGIN-PAGE-013: an authorization request altered on the way signs the reader in to the form’s own destination and hands no client a code',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema, createAuthenticatedUser, oauthClient }) => {
      // GIVEN: Grace has an account and a client app is registered
      await startServerWithSchema(accountDeskApp)
      await createAuthenticatedUser({
        email: 'grace@account-desk.example',
        password: 'Altered123!',
      })
      const { client_id } = await oauthClient.registerClient({
        clientName: 'Claude Code',
        redirectUris: [CONSENT_CALLBACK],
        applicationType: 'native',
        tokenEndpointAuthMethod: 'none',
      })
      // WHEN: a signed-out browser opens that URL with its signature altered,
      // then with a parameter the signature covers altered, and she signs in each time
      // THEN: she is signed in on the form's own destination, and no client is handed a code
      await expectAlteredRequestsToSignInWithoutACode(page, client_id)
    }
  )

  test(
    'APP-AUTH-LOGIN-PAGE-014: a reader already signed in who opens the sign-in page an application sent her to continues to that application',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema, createAuthenticatedUser, oauthClient, signIn }) => {
      // GIVEN: Margaret has an account, a client app is registered, and while
      // signed out she was sent to the sign-in page by its authorize request
      await startServerWithSchema(accountDeskApp)
      await createAuthenticatedUser({
        email: 'margaret@account-desk.example',
        password: 'OtherTab123!',
      })
      const { client_id } = await oauthClient.registerClient({
        clientName: 'Claude Code',
        redirectUris: [CONSENT_CALLBACK],
        applicationType: 'native',
        tokenEndpointAuthMethod: 'none',
      })
      await serveLoopbackCallback(page)
      await page.context().clearCookies()
      await page.goto(await authorizeUrl(client_id, 'state-lp-014'))
      await page.waitForURL((url) => url.pathname === SIGN_IN_PATH)
      const signInUrl = new URL(page.url())

      // AND: she then signed in elsewhere in the same browser (another tab)
      await signIn({ email: 'margaret@account-desk.example', password: 'OtherTab123!' })

      // WHEN: she opens that sign-in page again
      await page.goto(`${signInUrl.pathname}${signInUrl.search}`)

      // THEN: the authorization request continues to the consent screen, and
      // the sign-in form is not left waiting for her
      await page.waitForURL((url) => url.pathname === '/oauth/consent')
      expect(new URL(page.url()).searchParams.get('client_id')).toBe(client_id)
      await page.getByRole('button', { name: 'Allow' }).click()
      await page.waitForURL((url) => url.href.startsWith(CONSENT_CALLBACK))
      expect(new URL(page.url()).searchParams.get('state')).toBe('state-lp-014')
    }
  )

  test(
    'APP-AUTH-LOGIN-PAGE-015: a reader sent to sign in by an application signs in with her single sign-on provider and continues to that application',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema, createAuthenticatedUser, oauthClient }) => {
      // GIVEN: the account desk lets acme.example staff in through their own
      // OpenID provider, beside the password form; Claude is registered
      // WHEN: Claude sends Inès's browser to authorize, she lands on the
      // sign-in page and chooses her company's provider
      // THEN: back from the provider, the browser continues the authorization
      // request to the consent screen, not to the form's /welcome
      await expectASingleSignOnToContinue({
        page,
        startServerWithSchema,
        createAuthenticatedUser,
        oauthClient,
      })
    }
  )

  test(
    'APP-AUTH-LOGIN-PAGE-016: a reader who starts a social sign-in from the page an application sent her to and cancels at the provider comes back to that page, and signing in there still continues to that application',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema, createAuthenticatedUser, oauthClient }) => {
      // GIVEN: the account desk offers GitHub beside the password form, Claude
      // is registered, and Dorothy has a password account
      // Not about verification: Dorothy's password account signs in unconfirmed
      // WHEN: Claude sends her browser to authorize, she picks GitHub, and
      // cancels there
      // GitHub answers as it does when the person refuses: back to the app's
      // callback with `error=access_denied` and the state it was given (on this
      // page's origin: the spawned server names its own address with port 0)
      // THEN: the app sends her back to the sign-in page, the authorization request still with her
      // AND: signing in with her password there continues to Claude
      await expectACancelledSocialSignInToKeepTheRequest({
        page,
        startServerWithSchema,
        createAuthenticatedUser,
        oauthClient,
      })
    }
  )

  test(
    'APP-AUTH-LOGIN-PAGE-017: a reader sent to sign in by an application signs in with her passkey and continues to that application',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema, createAuthenticatedUser, oauthClient }) => {
      // GIVEN: the account desk takes passkeys (served on localhost, which
      // WebAuthn requires), Ada saved one from her account page, and Claude is registered
      // WHEN: Claude sends her browser to authorize, and she signs in with her passkey
      // THEN: the browser continues to the consent screen, not to /welcome
      await expectAPasskeyToContinue({
        page,
        startServerWithSchema,
        createAuthenticatedUser,
        oauthClient,
      })
    }
  )

  test(
    'APP-AUTH-LOGIN-PAGE-018: a reader sent to sign in by an application asks for a sign-in link, and following the mailed link continues to that application',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema, createAuthenticatedUser, oauthClient, mailpit }) => {
      // GIVEN: the account desk mails sign-in links, Grace has an account, and Claude is registered
      // WHEN: Claude sends her browser to authorize, she asks for a link on the
      // sign-in page, and opens it from her mailbox in the same browser
      // THEN: the link signs her in and continues to the consent screen
      await expectAMailedLinkToContinue({
        page,
        startServerWithSchema,
        createAuthenticatedUser,
        oauthClient,
        mailpit,
      })
    }
  )

  test(
    'APP-AUTH-LOGIN-PAGE-019: a reader with two-step verification who follows a mailed sign-in link for an application continues to that application once her code is checked',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema, createAuthenticatedUser, oauthClient, mailpit }) => {
      // GIVEN: the account desk mails sign-in links and asks for a second step;
      // its sign-in page holds the code form too. Ada has two-step on.
      // WHEN: Claude sends her browser to authorize, she asks for a link and opens it
      // THEN: the link stops at the second step, the authorization request still with her
      // WHEN: she types her current code
      // THEN: the browser continues to the consent screen, not to /welcome
      await expectAMailedLinkToStopAtTheSecondStep({
        page,
        startServerWithSchema,
        createAuthenticatedUser,
        oauthClient,
        mailpit,
      })
    }
  )

  test(
    'APP-AUTH-LOGIN-PAGE-020: a sign-in with an emailed code that sends back the authorization request of the page it started on continues to that application',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema, createAuthenticatedUser, oauthClient, mailpit }) => {
      // GIVEN: the account desk signs people in with emailed codes, Paul has an
      // account, Claude is registered, and Claude sent his browser to sign in
      // WHEN: he asks for a code and signs in with it, sending back the page's request
      // THEN: the answer continues the authorization request, to the consent screen
      await expectAnEmailedCodeToContinue({
        page,
        startServerWithSchema,
        createAuthenticatedUser,
        oauthClient,
        mailpit,
      })
    }
  )

  test(
    'APP-AUTH-LOGIN-PAGE-021: a newcomer sent to sign in by an application signs up on that page and continues to that application',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema, createAuthenticatedUser, oauthClient }) => {
      // GIVEN: the account desk is open to sign-up, with the sign-up form on its
      // sign-in page, and Claude is registered
      // WHEN: Claude sends Hedy's browser to authorize, and she opens an account there
      // THEN: her new account continues to the consent screen, not to /welcome
      await expectASignUpToContinue({
        page,
        startServerWithSchema,
        createAuthenticatedUser,
        oauthClient,
      })
    }
  )

  test(
    'APP-AUTH-LOGIN-PAGE-022: a newcomer sent to sign in by an application signs up, confirms her address from the mailed link, and continues to that application',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema, oauthClient, mailpit }) => {
      // GIVEN: the account desk is open to sign-up but wants a confirmed address,
      // with the sign-up form on its sign-in page, and Claude is registered
      // No account can sign in before confirming, so Claude registers itself
      // WHEN: Claude sends Katherine's browser to authorize, she signs up there,
      // and opens the confirmation link from her mailbox in the same browser
      // THEN: confirming her address signs her in and continues to the consent screen
      await expectAConfirmedSignUpToContinue({ page, startServerWithSchema, oauthClient, mailpit })
    }
  )

  test(
    'APP-AUTH-LOGIN-PAGE-023: an invited person sent to sign in by an application accepts her invitation, returns to that sign-in page, and continues to that application',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema, createAuthenticatedAdmin, oauthClient, mailpit }) => {
      // GIVEN: the account desk is invitation-only; Inès invites Lucie, and Claude is registered
      // WHEN: Claude sends Lucie's browser to authorize, she cannot sign in yet,
      // accepts her invitation from her mailbox, then returns to that sign-in page
      // THEN: the authorization request continues to the consent screen, as her
      await expectAnAcceptedInvitationToContinue({
        page,
        startServerWithSchema,
        createAuthenticatedAdmin,
        oauthClient,
        mailpit,
      })
    }
  )

  test(
    'APP-AUTH-LOGIN-PAGE-024: a mailed sign-in link never continues an authorization request altered on the way, and a sign-in link naming another site as its way back is never sent',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema, createAuthenticatedUser, oauthClient, mailpit }) => {
      // GIVEN: the account desk mails sign-in links, Grace has an account, and Claude is registered
      // WHEN: she asks for a link from the altered sign-in address and follows it
      // THEN: she is signed in, on the form's own destination, and no client was handed a code
      // WHEN: a sign-in link is asked for with another site as its way back
      // THEN: it is refused, so no such link exists
      // CONTROL: from the unaltered address, a fresh link continues to Claude
      await expectAlteredMailedLinksToSignInWithoutACode({
        page,
        startServerWithSchema,
        createAuthenticatedUser,
        oauthClient,
        mailpit,
      })
    }
  )

  test(
    'APP-AUTH-LOGIN-PAGE-025: an app with sign-in and MCP on but no sign-in page of its own serves the engine’s sign-in page, and signing in there continues to the application that sent the reader',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema, createAuthenticatedUser, oauthClient }) => {
      // GIVEN: an app that declares sign-in and nothing else (no page at all),
      // with MCP on, Margaret's account, and Claude registered
      // WHEN: Claude sends her browser to authorize
      // THEN: she lands on a sign-in page at /login, not on a 404
      // WHEN: she signs in with her password there
      // THEN: the browser continues to the consent screen, and allowing hands Claude its code
      await expectTheBuiltInPageToContinue({
        page,
        startServerWithSchema,
        createAuthenticatedUser,
        oauthClient,
      })
    }
  )

  test(
    'APP-AUTH-LOGIN-PAGE-026: the engine’s sign-in page offers exactly the ways in the app enables, and offers sign-up only when the app opens it',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: an app open to sign-up with passwords, mailed links, passkeys,
      // GitHub and its company's single sign-on provider, and no page of its own
      // WHEN: a visitor opens the sign-in page
      // THEN: every way in the app enables is offered, sign-up included
      // WHEN: the same app keeps sign-up closed and offers passwords only
      // THEN: only the password form is drawn, no sign-up form, and the page says
      // an account is needed
      await expectTheBuiltInPageToOfferTheWaysIn({ page, startServerWithSchema })
    }
  )

  test(
    'APP-AUTH-LOGIN-PAGE-027: the engine’s sign-in page speaks the app’s default language, and an author may reword it under sovrium.signInPage keys',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a French app with no page of its own, which rewords the page's title
      // WHEN: a visitor opens the sign-in page
      // THEN: the document is French, the forms' built-in words included
      // AND: the author's wording replaces the page's built-in title
      await expectTheBuiltInPageToSpeakTheAppLanguage({ page, startServerWithSchema })
    }
  )

  test(
    'APP-AUTH-LOGIN-PAGE-028: the engine’s sign-in page is served at the app’s sign-in path only when no page of the app answers there, and never when sign-in is off',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: an app naming /account/sign-in as its sign-in page, with no page there
      // WHEN: a visitor opens that path, then /login
      // THEN: the engine's page answers at the named path, and /login is just a missing page
      // WHEN: the app declares its own page at its sign-in path
      // THEN: the app's page is served, not the engine's
      // WHEN: the app has no sign-in at all
      // THEN: nothing is served at /login
      await expectTheBuiltInPageOnlyWhereNoPageAnswers({ page, startServerWithSchema })
    }
  )

  test(
    'APP-AUTH-LOGIN-PAGE-029: a reader with two-step verification signs in on the engine’s sign-in page, types her code on that page, and continues to the application that sent her',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema, createAuthenticatedUser, oauthClient }) => {
      // GIVEN: an app with two-step verification and no page of its own, Ada
      // with two-step on, and Claude registered
      // WHEN: Claude sends her browser to authorize and she signs in with her password
      // THEN: the same page asks for her code
      // WHEN: she types her current code
      // THEN: the browser continues to the consent screen
      await expectTheBuiltInPageToAskForTheSecondStep({
        page,
        startServerWithSchema,
        createAuthenticatedUser,
        oauthClient,
      })
    }
  )

  test(
    'APP-AUTH-LOGIN-PAGE-030: opened with no authorization request, the engine’s sign-in page signs the reader in to the app’s landing page',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema, createAuthenticatedUser }) => {
      // GIVEN: an app with no sign-in page and no landing page, and Grace's account
      // WHEN: she opens /login directly and signs in
      // THEN: she is signed in on the app's home page, /
      // GIVEN: an app whose landing page sends members on to /welcome
      // WHEN: Joan opens /login directly and signs in
      // THEN: the landing sends her on to /welcome, signed in
      await expectTheBuiltInPageToSignInToTheLanding({
        page,
        startServerWithSchema,
        createAuthenticatedUser,
      })
    }
  )

  test(
    'APP-AUTH-LOGIN-PAGE-031: a reader with two-step verification whose way back carries a fragment and an encoded query lands on exactly that address once her code is checked, whatever the code form names as its destination',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema, createAuthenticatedUser }) => {
      // GIVEN: the two-step account desk, whose code form names /welcome as
      // its destination, and Ada with two-step verification on
      await startServerWithSchema(twoStepAccountDeskApp)
      await createAuthenticatedUser({
        email: 'ada@account-desk.example',
        password: TWO_STEP_PASSWORD,
      })
      const secret = await turnOnTwoStep(page)
      // WHEN: she opens the sign-in page with a way back holding an encoded
      // space, a bare flag and a fragment, signs in with her password, and
      // types her code on the code page
      // THEN: she lands on that address exactly as written, fragment included,
      // not on the code form's bare /welcome
      await expectTheSecondStepToKeepTheWayBackAsWritten(page, secret)
    }
  )

  test(
    'APP-AUTH-LOGIN-PAGE-032: a reader with two-step verification who types her code on the engine’s sign-in page lands where her sign-in was headed, or on the app’s landing page when nothing named a way back',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema, createAuthenticatedUser }) => {
      // GIVEN: an app with two-step verification and no page of its own, and
      // Grace with two-step on
      await startServerWithSchema(pagelessDesk({ twoFactor: { issuer: 'Atelier Desk' } }), {
        env: BUILT_IN_DESK_ENV,
      })
      // WHEN: she opens the engine's sign-in page with a way back holding an
      // encoded space, a bare flag and a fragment, signs in with her password,
      // and types her code on that page
      // THEN: she lands on that address exactly as written, signed in
      // WHEN: she signs out, opens the page with no way back, and does the same
      // THEN: she lands on the app's landing page, /, signed in
      await expectTheBuiltInSecondStepToLeaveTheSignInPage({ page, createAuthenticatedUser })
    }
  )

  test(
    'APP-AUTH-LOGIN-PAGE-033: a reader with two-step verification who signs in on a page with no way back lands on that sign-in form’s destination once her code is checked, not on the code form’s',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema, createAuthenticatedUser }) => {
      // GIVEN: the two-step account desk, whose staff sign-in page heads for
      // /staff-desk and shares the code page that names /welcome, and Ada
      // with two-step verification on
      await startServerWithSchema(twoStepAccountDeskApp)
      await createAuthenticatedUser({
        email: 'ada@account-desk.example',
        password: TWO_STEP_PASSWORD,
      })
      const secret = await turnOnTwoStep(page)
      // WHEN: she opens the staff sign-in page with no way back, signs in with
      // her password, and types her code on the shared code page
      // THEN: she lands on the staff desk, where her sign-in was headed, not on
      // the code form's /welcome
      await expectTheSecondStepToFollowTheSignInFormsDestination(page, secret)
    }
  )

  test(
    'APP-AUTH-LOGIN-PAGE-034: a way back naming the sign-in page itself is ignored, as a redirect naming it is, and signing in goes to the configured destination',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema, createAuthenticatedUser }) => {
      // GIVEN: the deep-link app, whose sign-in form names /welcome, and a signed-out reader
      await startServerWithSchema(deepLinkApp)
      // WHEN: she signs in from sign-in URLs whose callbackURL names the sign-in
      // page itself, bare and with a query of its own
      // THEN: each is ignored, and she lands signed in on /welcome, not back on
      // the sign-in page
      await expectAWayBackToTheSignInPageToBeIgnored(page, createAuthenticatedUser)
    }
  )

  test(
    'APP-AUTH-LOGIN-PAGE-035: a reader with two-step verification whose way back names the page she signs in on, or the page her code is asked on, lands on her sign-in form’s destination once her code is checked',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema, createAuthenticatedUser }) => {
      // GIVEN: the two-step account desk, whose staff sign-in page heads for
      // /staff-desk and shares the code page that names /welcome, and Ada
      // with two-step verification on
      await startServerWithSchema(twoStepAccountDeskApp)
      await createAuthenticatedUser({
        email: 'ada@account-desk.example',
        password: TWO_STEP_PASSWORD,
      })
      const secret = await turnOnTwoStep(page)
      // WHEN: she opens the staff sign-in page with a callbackURL naming that
      // page, then naming the code page, signs in with her password, and types
      // her code on the code page
      // THEN: each time she lands on the staff desk, signed in, never back on
      // the sign-in page nor on the code page
      await expectAWayBackToTheSignInOrCodePageToBeIgnored(page, secret)
    }
  )

  test(
    'APP-AUTH-LOGIN-PAGE-036: on the engine’s sign-in page, a way back naming that page is ignored, and signing in, with or without two-step verification, goes to the app’s landing page',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema, createAuthenticatedUser }) => {
      // GIVEN: an app with two-step verification and no page of its own
      await startServerWithSchema(pagelessDesk({ twoFactor: { issuer: 'Atelier Desk' } }), {
        env: BUILT_IN_DESK_ENV,
      })
      // WHEN: Hedy, without two-step verification, opens /login?callbackURL=/login
      // and signs in with her password
      // THEN: she lands on the app's landing page, /, signed in
      // WHEN: Katherine, with two-step verification on, does the same and types
      // her code on that page
      // THEN: she lands on /, signed in, not back on /login
      await expectTheBuiltInPageToIgnoreAWayBackToItself({ page, createAuthenticatedUser })
    }
  )

  test(
    'APP-AUTH-LOGIN-PAGE-REGRESSION: every sign-in redirect lands on the sign-in page the app names, carrying the way back',
    { tag: ['@regression', '@domain:auth'] },
    async ({ page, startServerWithSchema, createAuthenticatedUser, oauthClient, signIn }) => {
      // GIVEN: an app whose sign-in page is /account/sign-in (with a protected
      // deep link), a user, and a registered client
      await startServerWithSchema(deepLinkApp)
      await createAuthenticatedUser({
        email: 'dorothy@account-desk.example',
        password: 'RoundTrip123!',
      })
      const { client_id } = await oauthClient.registerClient({
        clientName: 'Claude Code',
        redirectUris: [CONSENT_CALLBACK],
        applicationType: 'native',
        tokenEndpointAuthMethod: 'none',
      })
      await serveLoopbackCallback(page)
      await page.goto(await authorizeUrl(client_id, 'state-lp-reg'))
      await expect(page).toHaveURL(/\/oauth\/consent\?/)
      const consent = new URL(page.url())
      const consentPath = `${consent.pathname}${consent.search}`
      const origin = consent.origin
      await page.context().clearCookies()

      await test.step('APP-AUTH-LOGIN-PAGE-001: a signed-out OAuth authorize request is sent to the configured sign-in page', async () => {
        const response = await page.request.get(await authorizeUrl(client_id, 'state-lp-reg'), {
          maxRedirects: 0,
        })
        const target = new URL(response.headers()['location'] ?? '', origin)
        expect(target.pathname).toBe(SIGN_IN_PATH)
        expect(target.searchParams.get('state')).toBe('state-lp-reg')
      })

      await test.step('APP-AUTH-LOGIN-PAGE-002: a signed-out visitor to the consent page is sent to the configured sign-in page with a callbackURL back to that consent URL', async () => {
        const response = await page.request.get(consentPath, { maxRedirects: 0 })
        const target = new URL(response.headers()['location'] ?? '', origin)
        expect(target.origin).toBe(origin)
        expect(target.pathname).toBe(SIGN_IN_PATH)
        expect(target.searchParams.get('callbackURL')).toBe(consentPath)
      })

      await test.step('APP-AUTH-LOGIN-PAGE-004: a visitor sent from the consent page to the configured sign-in page signs in there and lands back on the consent screen', async () => {
        await page.goto(consentPath)
        await page.waitForURL((url) => url.pathname === SIGN_IN_PATH)
        await page.locator('#sign-in-form input[type="email"]').fill('dorothy@account-desk.example')
        await page.locator('#sign-in-form input[type="password"]').fill('RoundTrip123!')
        await page.locator('#sign-in-form button[type="submit"]').click()
        await page.waitForURL((url) => url.pathname === '/oauth/consent')
        expect(`${new URL(page.url()).pathname}${new URL(page.url()).search}`).toBe(consentPath)
      })

      await test.step('APP-AUTH-LOGIN-PAGE-003: when the session ends while the consent screen is open, clicking Allow sends the browser to the configured sign-in page with a callbackURL back to the consent URL', async () => {
        await page.context().clearCookies()
        await page.getByRole('button', { name: 'Allow' }).click()
        await page.waitForURL((url) => url.pathname === SIGN_IN_PATH)
        expect(new URL(page.url()).searchParams.get('callbackURL')).toBe(consentPath)
      })

      await test.step('APP-AUTH-LOGIN-PAGE-005: validate accepts a sign-in page that is a path on the app and refuses one naming another host, a relative path or a query', async () => {
        await expectValidateToGuardTheSignInPage()
      })

      await test.step('APP-AUTH-LOGIN-PAGE-010: validate and the server’s start warn when sign-in is on and no page is served at the sign-in page, naming the path, and validate says nothing once a page is there', async () => {
        await expectValidateToWarnOfAMissingSignInPage()
      })

      await test.step('APP-AUTH-LOGIN-PAGE-006: the site header installed from the library points its sign-in link at the configured sign-in page unless told otherwise', async () => {
        await expectTheHeaderSignInLinkToFollowTheSignInPage()
      })

      await test.step('APP-AUTH-LOGIN-PAGE-007: a signed-out visitor to a protected deep link is sent to sign in and, once signed in, lands on that deep link', async () => {
        await expectSignInToReachTheDeepLink(page, createAuthenticatedUser)
      })

      await test.step('APP-AUTH-LOGIN-PAGE-008: a redirect naming another site, or the sign-in page itself, is ignored and signing in goes to the configured destination', async () => {
        await expectUnsafeRedirectsToBeIgnored(page, createAuthenticatedUser)
      })

      await test.step('APP-AUTH-LOGIN-PAGE-034: a way back naming the sign-in page itself is ignored, as a redirect naming it is, and signing in goes to the configured destination', async () => {
        await expectAWayBackToTheSignInPageToBeIgnored(page, createAuthenticatedUser)
      })

      await test.step('APP-AUTH-LOGIN-PAGE-009: when a sign-in URL carries several ways back, callbackURL wins over redirect, and redirect wins over the console next', async () => {
        await expectTheWaysBackToFollowTheirPrecedence(page, createAuthenticatedUser)
      })

      await test.step('APP-AUTH-LOGIN-PAGE-013: an authorization request altered on the way signs the reader in to the form’s own destination and hands no client a code', async () => {
        await createAuthenticatedUser({
          email: 'grace@account-desk.example',
          password: 'Altered123!',
        })
        await expectAlteredRequestsToSignInWithoutACode(page, client_id)
      })

      // The client the two-step app registers, which 011 and 014 send their readers from.
      let twoStepClient = { client_id: '' }
      // Ada's authenticator secret, which -031 types her code from again.
      let twoStepSecret = ''

      await test.step('APP-AUTH-LOGIN-PAGE-012: a reader with two-step verification sent to sign in by an application continues to that application once her code is checked', async () => {
        await startServerWithSchema(twoStepAccountDeskApp, { freshDatabase: true })
        await createAuthenticatedUser({
          email: 'ada@account-desk.example',
          password: TWO_STEP_PASSWORD,
        })
        twoStepClient = await oauthClient.registerClient({
          clientName: 'Claude Code',
          redirectUris: [CONSENT_CALLBACK],
          applicationType: 'native',
          tokenEndpointAuthMethod: 'none',
        })
        const secret = await turnOnTwoStep(page)
        twoStepSecret = secret
        await serveLoopbackCallback(page)
        await page.context().clearCookies()
        await page.goto(await authorizeUrl(twoStepClient.client_id, 'state-lp-012'))
        await page.waitForURL((url) => url.pathname === SIGN_IN_PATH)
        await submitSignIn(page, 'ada@account-desk.example', TWO_STEP_PASSWORD)
        await page.waitForURL((url) => url.pathname === TWO_STEP_PATH)
        expect(new URL(page.url()).searchParams.get('client_id')).toBe(twoStepClient.client_id)
        await page.getByLabel('Verification code').fill(generateSync({ secret }))
        await page.getByRole('button', { name: 'Verify' }).click()
        await page.waitForURL((url) => url.pathname !== TWO_STEP_PATH)
        expect(new URL(page.url()).pathname).toBe('/oauth/consent')
        await page.getByRole('button', { name: 'Allow' }).click()
        await page.waitForURL((url) => url.href.startsWith(CONSENT_CALLBACK))
        expect(new URL(page.url()).searchParams.get('state')).toBe('state-lp-012')
      })

      await test.step('APP-AUTH-LOGIN-PAGE-031: a reader with two-step verification whose way back carries a fragment and an encoded query lands on exactly that address once her code is checked, whatever the code form names as its destination', async () => {
        await expectTheSecondStepToKeepTheWayBackAsWritten(page, twoStepSecret)
      })

      await test.step('APP-AUTH-LOGIN-PAGE-033: a reader with two-step verification who signs in on a page with no way back lands on that sign-in form’s destination once her code is checked, not on the code form’s', async () => {
        await expectTheSecondStepToFollowTheSignInFormsDestination(page, twoStepSecret)
      })

      await test.step('APP-AUTH-LOGIN-PAGE-035: a reader with two-step verification whose way back names the page she signs in on, or the page her code is asked on, lands on her sign-in form’s destination once her code is checked', async () => {
        await expectAWayBackToTheSignInOrCodePageToBeIgnored(page, twoStepSecret)
      })

      await test.step('APP-AUTH-LOGIN-PAGE-011: a reader sent to sign in by an application signs in on the form and continues to that application, whatever the form names as its destination', async () => {
        await createAuthenticatedUser({
          email: 'dorothy@account-desk.example',
          password: 'RoundTrip123!',
        })
        await page.context().clearCookies()
        await page.goto(await authorizeUrl(twoStepClient.client_id, 'state-lp-011'))
        await page.waitForURL((url) => url.pathname === SIGN_IN_PATH)
        await submitSignIn(page, 'dorothy@account-desk.example', 'RoundTrip123!')
        await page.waitForURL((url) => url.pathname !== SIGN_IN_PATH)
        expect(new URL(page.url()).pathname).toBe('/oauth/consent')
        expect(new URL(page.url()).searchParams.get('client_id')).toBe(twoStepClient.client_id)
        await page.getByRole('button', { name: 'Allow' }).click()
        await page.waitForURL((url) => url.href.startsWith(CONSENT_CALLBACK))
        const callback = new URL(page.url())
        expect(callback.searchParams.get('code')).toMatch(/\S{8,}/)
        expect(callback.searchParams.get('state')).toBe('state-lp-011')

        await page.context().clearCookies()
        await page.goto(SIGN_IN_PATH)
        await submitSignIn(page, 'dorothy@account-desk.example', 'RoundTrip123!')
        await page.waitForURL((url) => url.pathname === '/welcome')
      })

      await test.step('APP-AUTH-LOGIN-PAGE-014: a reader already signed in who opens the sign-in page an application sent her to continues to that application', async () => {
        await createAuthenticatedUser({
          email: 'margaret@account-desk.example',
          password: 'OtherTab123!',
        })
        await page.context().clearCookies()
        await page.goto(await authorizeUrl(twoStepClient.client_id, 'state-lp-014'))
        await page.waitForURL((url) => url.pathname === SIGN_IN_PATH)
        const signInUrl = new URL(page.url())
        await signIn({ email: 'margaret@account-desk.example', password: 'OtherTab123!' })
        await page.goto(`${signInUrl.pathname}${signInUrl.search}`)
        await page.waitForURL((url) => url.pathname === '/oauth/consent')
        expect(new URL(page.url()).searchParams.get('client_id')).toBe(twoStepClient.client_id)
        await page.getByRole('button', { name: 'Allow' }).click()
        await page.waitForURL((url) => url.href.startsWith(CONSENT_CALLBACK))
        expect(new URL(page.url()).searchParams.get('state')).toBe('state-lp-014')
      })
    }
  )

  // REGRESSION-SPLIT: suite-perf 37s — every way in on an app's own page is split off at its seam, nine boots (-024 reuses -018's server), 37 s alone
  test(
    'APP-AUTH-LOGIN-PAGE-REGRESSION-2: every way in on the sign-in page an application sent the reader to continues to that application',
    { tag: ['@regression', '@domain:auth'] },
    async ({
      page,
      startServerWithSchema,
      createAuthenticatedUser,
      createAuthenticatedAdmin,
      oauthClient,
      mailpit,
    }) => {
      const wayIn = { page, startServerWithSchema, createAuthenticatedUser, oauthClient, mailpit }

      // One boot per way in, except -024, which reuses -018's app.
      await test.step('APP-AUTH-LOGIN-PAGE-018: a reader sent to sign in by an application asks for a sign-in link, and following the mailed link continues to that application', async () => {
        await expectAMailedLinkToContinue(wayIn, { mailbox: 'grace-018' })
      })

      await test.step('APP-AUTH-LOGIN-PAGE-024: a mailed sign-in link never continues an authorization request altered on the way, and a sign-in link naming another site as its way back is never sent', async () => {
        await expectAlteredMailedLinksToSignInWithoutACode(wayIn, {
          reuse: true,
          mailbox: 'grace-024',
        })
      })

      await test.step('APP-AUTH-LOGIN-PAGE-019: a reader with two-step verification who follows a mailed sign-in link for an application continues to that application once her code is checked', async () => {
        await expectAMailedLinkToStopAtTheSecondStep(wayIn, {
          freshDatabase: true,
          mailbox: 'ada-019',
        })
      })

      await test.step('APP-AUTH-LOGIN-PAGE-020: a sign-in with an emailed code that sends back the authorization request of the page it started on continues to that application', async () => {
        await expectAnEmailedCodeToContinue(wayIn, { freshDatabase: true })
      })

      await test.step('APP-AUTH-LOGIN-PAGE-023: an invited person sent to sign in by an application accepts her invitation, returns to that sign-in page, and continues to that application', async () => {
        await expectAnAcceptedInvitationToContinue(
          { page, startServerWithSchema, createAuthenticatedAdmin, oauthClient, mailpit },
          { freshDatabase: true }
        )
      })

      await test.step('APP-AUTH-LOGIN-PAGE-021: a newcomer sent to sign in by an application signs up on that page and continues to that application', async () => {
        await expectASignUpToContinue(wayIn, { freshDatabase: true })
      })

      await test.step('APP-AUTH-LOGIN-PAGE-022: a newcomer sent to sign in by an application signs up, confirms her address from the mailed link, and continues to that application', async () => {
        await expectAConfirmedSignUpToContinue(wayIn, {
          freshDatabase: true,
          mailbox: 'katherine-022',
        })
      })

      await test.step('APP-AUTH-LOGIN-PAGE-017: a reader sent to sign in by an application signs in with her passkey and continues to that application', async () => {
        await expectAPasskeyToContinue(wayIn, { freshDatabase: true })
      })

      await test.step('APP-AUTH-LOGIN-PAGE-015: a reader sent to sign in by an application signs in with her single sign-on provider and continues to that application', async () => {
        await expectASingleSignOnToContinue(wayIn, { freshDatabase: true })
      })

      await test.step('APP-AUTH-LOGIN-PAGE-016: a reader who starts a social sign-in from the page an application sent her to and cancels at the provider comes back to that page, and signing in there still continues to that application', async () => {
        await expectACancelledSocialSignInToKeepTheRequest(wayIn, { freshDatabase: true })
      })
    }
  )

  // REGRESSION-SPLIT: suite-perf 33s — the engine's own sign-in page boots apps with no page at all, nine boots (-030 reuses -025's server), 33 s alone; the first regression keeps two boots and ran 22 s
  test(
    'APP-AUTH-LOGIN-PAGE-REGRESSION-3: an app without a sign-in page of its own gets the engine’s, and every sign-in there continues where it should',
    { tag: ['@regression', '@domain:auth'] },
    async ({ page, startServerWithSchema, createAuthenticatedUser, oauthClient }) => {
      const builtIn = { page, startServerWithSchema, createAuthenticatedUser, oauthClient }

      // -030's first leg reuses -025's app; every other criterion boots its own.
      await test.step('APP-AUTH-LOGIN-PAGE-025: an app with sign-in and MCP on but no sign-in page of its own serves the engine’s sign-in page, and signing in there continues to the application that sent the reader', async () => {
        await expectTheBuiltInPageToContinue(builtIn)
      })

      await test.step('APP-AUTH-LOGIN-PAGE-030: opened with no authorization request, the engine’s sign-in page signs the reader in to the app’s landing page', async () => {
        await expectTheBuiltInPageToSignInToTheLanding(builtIn)
      })

      await test.step('APP-AUTH-LOGIN-PAGE-029: a reader with two-step verification signs in on the engine’s sign-in page, types her code on that page, and continues to the application that sent her', async () => {
        await expectTheBuiltInPageToAskForTheSecondStep(builtIn, { freshDatabase: true })
      })

      // -032 and -036 reuse -029's app.
      await test.step('APP-AUTH-LOGIN-PAGE-032: a reader with two-step verification who types her code on the engine’s sign-in page lands where her sign-in was headed, or on the app’s landing page when nothing named a way back', async () => {
        await expectTheBuiltInSecondStepToLeaveTheSignInPage(builtIn)
      })

      await test.step('APP-AUTH-LOGIN-PAGE-036: on the engine’s sign-in page, a way back naming that page is ignored, and signing in, with or without two-step verification, goes to the app’s landing page', async () => {
        await expectTheBuiltInPageToIgnoreAWayBackToItself(builtIn)
      })

      await test.step('APP-AUTH-LOGIN-PAGE-026: the engine’s sign-in page offers exactly the ways in the app enables, and offers sign-up only when the app opens it', async () => {
        await expectTheBuiltInPageToOfferTheWaysIn(builtIn, { freshDatabase: true })
      })

      await test.step('APP-AUTH-LOGIN-PAGE-027: the engine’s sign-in page speaks the app’s default language, and an author may reword it under sovrium.signInPage keys', async () => {
        await expectTheBuiltInPageToSpeakTheAppLanguage(builtIn, { freshDatabase: true })
      })

      await test.step('APP-AUTH-LOGIN-PAGE-028: the engine’s sign-in page is served at the app’s sign-in path only when no page of the app answers there, and never when sign-in is off', async () => {
        await expectTheBuiltInPageOnlyWhereNoPageAnswers(builtIn, { freshDatabase: true })
      })
    }
  )
})

/** Creates a user and leaves the browser signed out (the fixture signs her in). */
type CreateUser = (input: { email: string; password: string }) => Promise<unknown>

/**
 * A signed-out reader following a protected deep link is sent to the sign-in
 * page with `?redirect=<path>` and, once signed in, lands on that deep link.
 */
async function expectSignInToReachTheDeepLink(page: Page, createUser: CreateUser): Promise<void> {
  await createUser({ email: 'ines@account-desk.example', password: 'DeepLink123!' })
  await page.context().clearCookies()

  await page.goto(DEEP_LINK)
  await page.waitForURL((url) => url.pathname === SIGN_IN_PATH)
  expect(new URL(page.url()).searchParams.get('redirect')).toBe(DEEP_LINK)
  await submitSignIn(page, 'ines@account-desk.example', 'DeepLink123!')

  await page.waitForURL((url) => url.pathname !== SIGN_IN_PATH)
  expect(new URL(page.url()).pathname).toBe(DEEP_LINK)
  await expect(page.getByRole('heading', { name: 'Forecast' })).toBeVisible()
}

/**
 * A `redirect` on this app is followed (the control); one naming another site,
 * a protocol-relative host, or the sign-in page itself is ignored and signing
 * in goes to the form's configured destination.
 */
async function expectUnsafeRedirectsToBeIgnored(page: Page, createUser: CreateUser): Promise<void> {
  await createUser({ email: 'marc@account-desk.example', password: 'OffSite123!' })

  await page.context().clearCookies()
  await page.goto(`${SIGN_IN_PATH}?redirect=${encodeURIComponent(DEEP_LINK)}`)
  await submitSignIn(page, 'marc@account-desk.example', 'OffSite123!')
  await page.waitForURL((url) => url.pathname === DEEP_LINK)

  for (const unsafe of [
    'https://evil.example/steal',
    '//evil.example/steal',
    '/\\evil.example/steal',
    SIGN_IN_PATH,
  ]) {
    await page.context().clearCookies()
    await page.goto(`${SIGN_IN_PATH}?redirect=${encodeURIComponent(unsafe)}`)
    await submitSignIn(page, 'marc@account-desk.example', 'OffSite123!')

    await page.waitForURL((url) => url.pathname === '/welcome')
    expect(new URL(page.url()).hostname, unsafe).not.toBe('evil.example')
  }
}

/** `callbackURL` wins over `redirect`, and `redirect` wins over a console `next`. */
async function expectTheWaysBackToFollowTheirPrecedence(
  page: Page,
  createUser: CreateUser
): Promise<void> {
  await createUser({ email: 'lea@account-desk.example', password: 'Precedence123!' })

  await page.context().clearCookies()
  await page.goto(
    `${SIGN_IN_PATH}?redirect=${encodeURIComponent(DEEP_LINK)}&callbackURL=${encodeURIComponent('/welcome')}`
  )
  await submitSignIn(page, 'lea@account-desk.example', 'Precedence123!')
  await page.waitForURL((url) => url.pathname !== SIGN_IN_PATH)
  expect(new URL(page.url()).pathname).toBe('/welcome')

  await page.context().clearCookies()
  await page.goto(
    `${SIGN_IN_PATH}?next=${encodeURIComponent('/_admin/users')}&redirect=${encodeURIComponent(DEEP_LINK)}`
  )
  await submitSignIn(page, 'lea@account-desk.example', 'Precedence123!')
  await page.waitForURL((url) => url.pathname !== SIGN_IN_PATH)
  expect(new URL(page.url()).pathname).toBe(DEEP_LINK)
}

/**
 * `sovrium validate` accepts {@link SIGN_IN_PATH} and refuses every value that
 * would send a visitor off this app, naming the option and the refused value.
 */
async function expectValidateToGuardTheSignInPage(): Promise<void> {
  const dir = await mkdtemp(join(tmpdir(), 'sovrium-login-page-'))
  const validateWith = async (loginPage: string) => {
    await writeFile(
      join(dir, 'app.yaml'),
      `name: account-desk\nauth:\n  loginPage: '${loginPage}'\n  strategies:\n    - type: emailAndPassword\n`,
      'utf-8'
    )
    return captureCliCommand('validate', ['app.yaml'], { cwd: dir })
  }
  try {
    const accepted = await validateWith(SIGN_IN_PATH)
    expect(accepted.exitCode, accepted.stderr).toBe(0)

    for (const refused of [
      'https://evil.example/login',
      '//evil.example/login',
      'account/sign-in',
      '/login?next=/admin',
    ]) {
      const result = await validateWith(refused)
      expect(result.exitCode, refused).not.toBe(0)
      const output = `${result.stdout}${result.stderr}`
      expect(output).toContain('auth.loginPage')
      expect(output).toContain(JSON.stringify(refused))
    }
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}

/**
 * `sovrium validate` warns, without refusing, when sign-in is on and no page
 * is declared at the sign-in page: every engine redirect would land on a 404.
 * The control declares the page and expects no such warning.
 */
async function expectValidateToWarnOfAMissingSignInPage(): Promise<void> {
  const dir = await mkdtemp(join(tmpdir(), 'sovrium-login-page-missing-'))
  const auth = `auth:\n  loginPage: ${SIGN_IN_PATH}\n  strategies:\n    - type: emailAndPassword\n`
  const home = `  - name: home\n    path: /\n    components:\n      - type: text\n        element: h1\n        content: Account desk\n`
  const signIn = `  - name: sign-in\n    path: ${SIGN_IN_PATH}\n    components:\n      - type: text\n        element: h1\n        content: Sign in to the account desk\n`
  const validateWith = async (pages: string) => {
    await writeFile(join(dir, 'app.yaml'), `name: account-desk\n${auth}pages:\n${pages}`, 'utf-8')
    const result = await captureCliCommand('validate', ['app.yaml'], { cwd: dir })
    return { exitCode: result.exitCode, output: `${result.stdout}${result.stderr}` }
  }
  try {
    const missing = await validateWith(home)
    expect(missing.exitCode, missing.output).toBe(0)
    const warning = missing.output.split('\n').filter((line) => line.includes('auth.loginPage'))
    expect(warning, missing.output).toHaveLength(1)
    expect(warning[0]).toContain(SIGN_IN_PATH)
    // It says the app still works there, unbranded: the engine serves its own page
    expect(warning[0]).toMatch(/engine/i)

    const served = await validateWith(`${home}${signIn}`)
    expect(served.exitCode, served.output).toBe(0)
    expect(served.output).not.toContain('auth.loginPage')
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}

/**
 * `sovrium library add block/navbar-simple` writes a sign-in link to the app's
 * `auth.loginPage` when none is given, and keeps an explicit `signInHref`.
 */
async function expectTheHeaderSignInLinkToFollowTheSignInPage(): Promise<void> {
  const app = `name: account-desk\nauth:\n  loginPage: ${SIGN_IN_PATH}\n  strategies:\n    - type: emailAndPassword\n`
  const first = await mkdtemp(join(tmpdir(), 'sovrium-login-page-header-'))
  const second = await mkdtemp(join(tmpdir(), 'sovrium-login-page-header-set-'))
  try {
    await writeFile(join(first, 'app.yaml'), app, 'utf-8')
    await writeFile(join(second, 'app.yaml'), app, 'utf-8')

    const installed = await captureCliCommand('library', ['add', 'block/navbar-simple'], {
      cwd: first,
    })
    expect(installed.exitCode, installed.stderr).toBe(0)
    const block = await readFile(join(first, 'library', 'block', 'navbar-simple.yaml'), 'utf-8')
    expect(block).toContain(`href: ${SIGN_IN_PATH}`)
    expect(block).not.toContain('href: /login')

    const overridden = await captureCliCommand(
      'library',
      ['add', 'block/navbar-simple', '--set', 'signInHref=/partners/sign-in'],
      { cwd: second }
    )
    expect(overridden.exitCode, overridden.stderr).toBe(0)
    const custom = await readFile(join(second, 'library', 'block', 'navbar-simple.yaml'), 'utf-8')
    expect(custom).toContain('href: /partners/sign-in')
    expect(custom).not.toContain(`href: ${SIGN_IN_PATH}`)
  } finally {
    await rm(first, { recursive: true, force: true })
    await rm(second, { recursive: true, force: true })
  }
}

/**
 * The real sign-in URL an authorize request sends a signed-out browser to,
 * altered twice (its signature, then a parameter the signature covers): Grace
 * signs in from each and lands, signed in, on the form's own destination, and
 * the client's callback is never reached. Grace's account must already exist.
 */
async function expectAlteredRequestsToSignInWithoutACode(
  page: Page,
  clientId: string
): Promise<void> {
  const callbacks: string[] = []
  await page.route('http://localhost:33418/**', (route) => {
    callbacks.push(route.request().url())
    return route.fulfill({ status: 200, contentType: 'text/html', body: '<p>callback</p>' })
  })
  await page.context().clearCookies()
  await page.goto(await authorizeUrl(clientId, 'state-lp-013'))
  await page.waitForURL((url) => url.pathname === SIGN_IN_PATH)
  const signed = new URL(page.url())
  expect(signed.searchParams.get('sig')).toBeTruthy()

  // Two alterations: the signature itself, and a parameter the signature covers
  const forgedSig = new URL(signed)
  const sig = forgedSig.searchParams.get('sig') ?? ''
  forgedSig.searchParams.set('sig', `${sig.slice(0, -2)}${sig.endsWith('AA') ? 'BB' : 'AA'}`)
  const forgedState = new URL(signed)
  forgedState.searchParams.set('state', 'state-of-another-client')

  for (const altered of [forgedSig, forgedState]) {
    // WHEN: a signed-out browser opens the altered sign-in URL and she signs in
    await page.context().clearCookies()
    await page.goto(`${altered.pathname}${altered.search}`)
    await submitSignIn(page, 'grace@account-desk.example', 'Altered123!')

    // THEN: she is signed in, on the form's own destination
    await page.waitForURL((url) => url.pathname === '/welcome')
    const session = await page.request.get('/api/auth/get-session')
    expect(
      ((await session.json()) as { user?: { email: string } } | null)?.user?.email,
      altered.search
    ).toBe('grace@account-desk.example')
  }

  // AND: no client was handed anything
  expect(callbacks).toEqual([])
}

/** The fixtures a way-in criterion below boots and signs in with. */
interface WayInFixtures {
  readonly page: Page
  readonly startServerWithSchema: ServerFixtures['startServerWithSchema']
  readonly oauthClient: OAuthTestHelper
  readonly mailpit: MailpitHelper
}

/** A fresh database when the criterion runs as a step after others, and its own mailbox names. */
/**
 * How a criterion boots inside a regression: on a fresh database, or (`reuse`)
 * on the server of the same app the previous step booted.
 */
type Boot = {
  readonly freshDatabase?: boolean
  readonly reuse?: boolean
  readonly mailbox?: string
}

/** The fixtures a way-in criterion that creates its own reader uses. */
type WayIn = WayInFixtures & {
  readonly createAuthenticatedUser: ServerFixtures['createAuthenticatedUser']
}

/**
 * APP-AUTH-LOGIN-PAGE-020: Paul signs in with an emailed code, sending back the
 * authorization request of the page Claude opened, and the answer continues it.
 */
async function expectAnEmailedCodeToContinue(
  {
    page,
    startServerWithSchema,
    createAuthenticatedUser,
    oauthClient,
    mailpit,
  }: WayInFixtures & {
    readonly createAuthenticatedUser: ServerFixtures['createAuthenticatedUser']
  },
  boot: Boot = {}
): Promise<void> {
  // GIVEN: the account desk signs people in with emailed codes, Paul has an
  // account, Claude is registered, and Claude sent his browser to sign in
  await startServerWithSchema(
    deskWith(
      {
        strategies: [{ type: 'emailAndPassword' }],
        emailTemplates: {
          emailOtp: { subject: 'Your account desk code', text: 'Your code is $otp' },
        },
      },
      []
    ),
    { freshDatabase: boot.freshDatabase }
  )
  const paul = mailpit.email('paul')
  await createAuthenticatedUser({ email: paul })
  const clientId = await registerClaude(oauthClient)
  await serveLoopbackCallback(page)
  await page.context().clearCookies()
  await page.goto(await authorizeUrl(clientId, 'state-lp-020'))
  await page.waitForURL((url) => url.pathname === SIGN_IN_PATH)
  const request = signedRequestOf(new URL(page.url()))

  // WHEN: he asks for a code and signs in with it, sending back the page's request
  const sent = await page.request.post('/api/auth/email-otp/send-verification-otp', {
    data: { email: paul, type: 'sign-in' },
  })
  expect(sent.status()).toBe(200)
  const mail = await mailpit.waitForEmail((e) => e.To[0]?.Address === paul)
  const code = extractOtpCode(mail.Text)
  expect(code).toBeTruthy()
  const signedIn = await page.request.post('/api/auth/sign-in/email-otp', {
    data: { email: paul, otp: code, oauth_query: request },
  })

  // THEN: the answer continues the authorization request, to the consent screen
  expect(signedIn.status()).toBe(200)
  const answer = (await signedIn.json()) as { redirect?: boolean; url?: string }
  expect(answer.redirect).toBe(true)
  const next = new URL(answer.url ?? '', page.url())
  expect(next.pathname).toBe('/oauth/consent')
  await page.goto(`${next.pathname}${next.search}`)
  await expectConsentThenCode(page, clientId, 'state-lp-020')
}

/**
 * APP-AUTH-LOGIN-PAGE-023: Lucie, invited, accepts her invitation, returns to
 * the sign-in page Claude opened, and continues to Claude.
 */
async function expectAnAcceptedInvitationToContinue(
  {
    page,
    startServerWithSchema,
    createAuthenticatedAdmin,
    oauthClient,
    mailpit,
  }: WayInFixtures & {
    readonly createAuthenticatedAdmin: ServerFixtures['createAuthenticatedAdmin']
  },
  boot: Boot = {}
): Promise<void> {
  // GIVEN: the account desk is invitation-only; Inès invites Lucie, and Claude is registered
  await startServerWithSchema(
    deskWith({ strategies: [{ type: 'emailAndPassword' }] }, [], [INVITATION_PAGE]),
    { freshDatabase: boot.freshDatabase }
  )
  await createAuthenticatedAdmin({ email: 'ines@account-desk.example', name: 'Inès Garnier' })
  const clientId = await registerClaude(oauthClient)
  const lucie = mailpit.email('lucie')
  const invited = await page.request.post('/api/auth/admin/invite-user', {
    data: { email: lucie, name: 'Lucie Fabre', role: 'member' },
  })
  expect(invited.ok()).toBe(true)
  const invitation = await mailpit.waitForEmail((e) => e.To.some((t) => t.Address === lucie))
  const token = invitation.Text.match(/[?&](?:token|invite)=([A-Za-z0-9_-]+)/)?.[1]
  expect(token).toBeDefined()
  await serveLoopbackCallback(page)
  await page.context().clearCookies()

  // WHEN: Claude sends Lucie's browser to authorize, she cannot sign in yet,
  // accepts her invitation from her mailbox, then returns to that sign-in page
  await page.goto(await authorizeUrl(clientId, 'state-lp-023'))
  await page.waitForURL((url) => url.pathname === SIGN_IN_PATH)
  const signInUrl = new URL(page.url())
  await page.goto(`/invite?token=${token}`)
  await page.getByLabel('Password', { exact: true }).fill('Invited-2026-Lucie')
  await page.getByRole('button', { name: 'Accept and join' }).click()
  await page.waitForURL((url) => url.pathname === '/welcome')
  await page.goto(`${signInUrl.pathname}${signInUrl.search}`)

  // THEN: the authorization request continues to the consent screen, as her
  await expectConsentThenCode(page, clientId, 'state-lp-023')
}

/** APP-AUTH-LOGIN-PAGE-018: a reader sent to sign in by an application asks for a sign-in link, and following the mailed link continues to that application */
async function expectAMailedLinkToContinue(
  { page, startServerWithSchema, createAuthenticatedUser, oauthClient, mailpit }: WayIn,
  boot: Boot = {}
): Promise<void> {
  // GIVEN: the account desk mails sign-in links, Grace has an account, and Claude is registered
  await startServerWithSchema(
    deskWith(
      {
        strategies: [{ type: 'emailAndPassword' }, { type: 'magicLink' }],
        emailTemplates: SIGN_IN_LINK_TEMPLATE,
      },
      [MAGIC_LINK_FORM]
    ),
    { freshDatabase: boot.freshDatabase }
  )
  const grace = mailpit.email(boot.mailbox ?? 'grace')
  await createAuthenticatedUser({ email: grace })
  const clientId = await registerClaude(oauthClient)
  await serveLoopbackCallback(page)
  await page.context().clearCookies()

  // WHEN: Claude sends her browser to authorize, she asks for a link on the
  // sign-in page, and opens it from her mailbox in the same browser
  await page.goto(await authorizeUrl(clientId, 'state-lp-018'))
  await page.waitForURL((url) => url.pathname === SIGN_IN_PATH)
  await page.locator('#magic-link-form input[type="email"]').fill(grace)
  await page.getByRole('button', { name: 'Send me a link' }).click()
  const mail = await mailpit.waitForEmail(
    (e) => e.To[0]?.Address === grace && e.Subject === SIGN_IN_LINK_SUBJECT
  )
  await openMailedLink(page, mailedPath(mail, /\/magic-link\/verify/))

  // THEN: the link signs her in and continues to the consent screen
  await expectConsentThenCode(page, clientId, 'state-lp-018')
}

/** APP-AUTH-LOGIN-PAGE-019: a reader with two-step verification who follows a mailed sign-in link for an application continues to that application once her code is checked */
async function expectAMailedLinkToStopAtTheSecondStep(
  { page, startServerWithSchema, createAuthenticatedUser, oauthClient, mailpit }: WayIn,
  boot: Boot = {}
): Promise<void> {
  // GIVEN: the account desk mails sign-in links and asks for a second step;
  // its sign-in page holds the code form too. Ada has two-step on.
  await startServerWithSchema(
    deskWith(
      {
        strategies: [{ type: 'emailAndPassword' }, { type: 'magicLink' }],
        emailTemplates: SIGN_IN_LINK_TEMPLATE,
        twoFactor: { issuer: 'Account Desk' },
      },
      [MAGIC_LINK_FORM, TWO_STEP_FORM]
    ),
    { freshDatabase: boot.freshDatabase }
  )
  const ada = mailpit.email(boot.mailbox ?? 'ada')
  await createAuthenticatedUser({ email: ada, password: TWO_STEP_PASSWORD })
  const secret = await turnOnTwoStep(page)
  const clientId = await registerClaude(oauthClient)
  await serveLoopbackCallback(page)
  await page.context().clearCookies()

  // WHEN: Claude sends her browser to authorize, she asks for a link and opens it
  await page.goto(await authorizeUrl(clientId, 'state-lp-019'))
  await page.waitForURL((url) => url.pathname === SIGN_IN_PATH)
  await page.locator('#magic-link-form input[type="email"]').fill(ada)
  await page.getByRole('button', { name: 'Send me a link' }).click()
  const mail = await mailpit.waitForEmail(
    (e) => e.To[0]?.Address === ada && e.Subject === SIGN_IN_LINK_SUBJECT
  )
  await openMailedLink(page, mailedPath(mail, /\/magic-link\/verify/))

  // THEN: the link stops at the second step, the authorization request still with her
  await page.waitForURL((url) => url.pathname === SIGN_IN_PATH)
  expect(new URL(page.url()).searchParams.get('client_id')).toBe(clientId)

  // WHEN: she types her current code
  await page.getByLabel('Verification code').fill(generateSync({ secret }))
  await page.getByRole('button', { name: 'Verify' }).click()

  // THEN: the browser continues to the consent screen, not to /welcome
  await expectConsentThenCode(page, clientId, 'state-lp-019')
}

/** APP-AUTH-LOGIN-PAGE-024: a mailed sign-in link never continues an authorization request altered on the way, and a sign-in link naming another site as its way back is never sent */
async function expectAlteredMailedLinksToSignInWithoutACode(
  { page, startServerWithSchema, createAuthenticatedUser, oauthClient, mailpit }: WayIn,
  boot: Boot = {}
): Promise<void> {
  // GIVEN: the account desk mails sign-in links, Grace has an account, and Claude is registered
  await startServerWithSchema(
    deskWith(
      {
        strategies: [{ type: 'emailAndPassword' }, { type: 'magicLink' }],
        emailTemplates: SIGN_IN_LINK_TEMPLATE,
      },
      [MAGIC_LINK_FORM]
    ),
    boot.reuse === true ? { reuseIfSame: true } : { freshDatabase: boot.freshDatabase }
  )
  const grace = mailpit.email(boot.mailbox ?? 'grace')
  await createAuthenticatedUser({ email: grace })
  const clientId = await registerClaude(oauthClient)
  const callbacks: string[] = []
  await page.route('http://localhost:33418/**', (route) => {
    callbacks.push(route.request().url())
    return route.fulfill({ status: 200, contentType: 'text/html', body: '<p>callback</p>' })
  })
  await page.context().clearCookies()
  await page.goto(await authorizeUrl(clientId, 'state-lp-024'))
  await page.waitForURL((url) => url.pathname === SIGN_IN_PATH)
  const signed = new URL(page.url())
  const altered = new URL(signed)
  altered.searchParams.set('state', 'state-of-another-client')

  // WHEN: she asks for a link from the altered sign-in address and follows it
  await page.goto(`${altered.pathname}${altered.search}`)
  await page.locator('#magic-link-form input[type="email"]').fill(grace)
  await page.getByRole('button', { name: 'Send me a link' }).click()
  const first = await mailpit.waitForEmail(
    (e) => e.To[0]?.Address === grace && e.Subject === SIGN_IN_LINK_SUBJECT
  )
  await openMailedLink(page, mailedPath(first, /\/magic-link\/verify/))

  // THEN: she is signed in, on the form's own destination, and no client was handed a code
  await page.waitForURL((url) => url.pathname === '/welcome')
  expect(callbacks).toEqual([])

  // WHEN: a sign-in link is asked for with another site as its way back
  const foreign = await page.request.post('/api/auth/sign-in/magic-link', {
    data: { email: grace, callbackURL: 'https://evil.example/steal' },
  })

  // THEN: it is refused, so no such link exists
  expect(foreign.ok()).toBe(false)

  // CONTROL: from the unaltered address, a fresh link continues to Claude
  await page.context().clearCookies()
  await page.goto(`${signed.pathname}${signed.search}`)
  await page.locator('#magic-link-form input[type="email"]').fill(grace)
  await page.getByRole('button', { name: 'Send me a link' }).click()
  const second = await mailpit.waitForEmail(
    (e) => e.To[0]?.Address === grace && e.Subject === SIGN_IN_LINK_SUBJECT && e.ID !== first.ID
  )
  await openMailedLink(page, mailedPath(second, /\/magic-link\/verify/))
  await page.waitForURL((url) => url.pathname === '/oauth/consent', { timeout: 15_000 })
  expect(new URL(page.url()).searchParams.get('client_id')).toBe(clientId)
}

/** APP-AUTH-LOGIN-PAGE-021: a newcomer sent to sign in by an application signs up on that page and continues to that application */
async function expectASignUpToContinue(
  {
    page,
    startServerWithSchema,
    createAuthenticatedUser,
    oauthClient,
  }: Pick<WayIn, 'page' | 'startServerWithSchema' | 'createAuthenticatedUser' | 'oauthClient'>,
  boot: Boot = {}
): Promise<void> {
  // GIVEN: the account desk is open to sign-up, with the sign-up form on its
  // sign-in page, and Claude is registered
  await startServerWithSchema(
    deskWith(
      {
        allowSignUp: true,
        strategies: [{ type: 'emailAndPassword', requireEmailVerification: false }],
      },
      [SIGN_UP_FORM]
    ),
    { freshDatabase: boot.freshDatabase }
  )
  await createAuthenticatedUser({ email: 'admin@account-desk.example' })
  const clientId = await registerClaude(oauthClient)
  await serveLoopbackCallback(page)
  await page.context().clearCookies()

  // WHEN: Claude sends Hedy's browser to authorize, and she opens an account there
  await page.goto(await authorizeUrl(clientId, 'state-lp-021'))
  await page.waitForURL((url) => url.pathname === SIGN_IN_PATH)
  await fillSignUp(page, 'hedy@account-desk.example', 'NewHere-2026!')

  // THEN: her new account continues to the consent screen, not to /welcome
  await expectConsentThenCode(page, clientId, 'state-lp-021')
}

/** APP-AUTH-LOGIN-PAGE-022: a newcomer sent to sign in by an application signs up, confirms her address from the mailed link, and continues to that application */
async function expectAConfirmedSignUpToContinue(
  {
    page,
    startServerWithSchema,
    oauthClient,
    mailpit,
  }: Pick<WayIn, 'page' | 'startServerWithSchema' | 'oauthClient' | 'mailpit'>,
  boot: Boot = {}
): Promise<void> {
  // GIVEN: the account desk is open to sign-up but wants a confirmed address,
  // with the sign-up form on its sign-in page, and Claude is registered
  await startServerWithSchema(
    deskWith(
      {
        allowSignUp: true,
        strategies: [{ type: 'emailAndPassword', requireEmailVerification: true }],
        emailTemplates: {
          verification: {
            subject: CONFIRM_SUBJECT,
            text: 'Open $url to confirm your address.',
          },
        },
      },
      [SIGN_UP_FORM]
    ),
    // No account can sign in before confirming, so Claude registers itself
    {
      freshDatabase: boot.freshDatabase,
      env: { SOVRIUM_OAUTH_ANONYMOUS_CLIENT_REGISTRATION: 'true' },
    }
  )
  const clientId = await registerClaude(oauthClient)
  await serveLoopbackCallback(page)
  await page.context().clearCookies()
  const katherine = mailpit.email(boot.mailbox ?? 'katherine')

  // WHEN: Claude sends Katherine's browser to authorize, she signs up there,
  // and opens the confirmation link from her mailbox in the same browser
  await page.goto(await authorizeUrl(clientId, 'state-lp-022'))
  await page.waitForURL((url) => url.pathname === SIGN_IN_PATH)
  await fillSignUp(page, katherine, 'Confirm-2026-Me!')
  const mail = await mailpit.waitForEmail(
    (e) => e.To[0]?.Address === katherine && e.Subject === CONFIRM_SUBJECT
  )
  await openMailedLink(page, mailedPath(mail, /\/verify-email/))

  // THEN: confirming her address signs her in and continues to the consent screen
  await expectConsentThenCode(page, clientId, 'state-lp-022')
}

/** APP-AUTH-LOGIN-PAGE-017: a reader sent to sign in by an application signs in with her passkey and continues to that application */
async function expectAPasskeyToContinue(
  {
    page,
    startServerWithSchema,
    createAuthenticatedUser,
    oauthClient,
  }: Pick<WayIn, 'page' | 'startServerWithSchema' | 'createAuthenticatedUser' | 'oauthClient'>,
  boot: Boot = {}
): Promise<void> {
  // GIVEN: the account desk takes passkeys (served on localhost, which
  // WebAuthn requires), Ada saved one from her account page, and Claude is registered
  const authenticator = await addVirtualAuthenticator(page)
  await startServerWithSchema(
    deskWith(
      { strategies: [{ type: 'emailAndPassword' }], passkeys: { rpName: 'Account Desk' } },
      [
        {
          type: 'form',
          props: { id: 'passkey-sign-in' },
          action: {
            type: 'auth',
            method: 'login',
            strategy: 'passkey',
            onSuccess: { navigate: '/welcome' },
          },
        },
      ],
      [
        {
          name: 'account',
          path: '/account',
          meta: { lang: 'en-US', title: 'Your account', description: 'How you sign in' },
          components: [
            {
              type: 'form',
              props: { id: 'add-passkey' },
              action: { type: 'auth', method: 'registerPasskey' },
            },
          ],
        },
      ]
    ),
    { freshDatabase: boot.freshDatabase, env: PASSKEY_SERVER_ENV }
  )
  await createAuthenticatedUser({ email: 'ada@account-desk.example' })
  await registerPasskeyFromAccountPage(page)
  expect(await authenticator.credentials()).toHaveLength(1)
  const clientId = await registerClaude(oauthClient)
  await serveLoopbackCallback(page)
  await page.context().clearCookies()

  // WHEN: Claude sends her browser to authorize, and she signs in with her passkey
  await page.goto(await authorizeUrl(clientId, 'state-lp-017'))
  await page.waitForURL((url) => url.pathname === SIGN_IN_PATH)
  await waitForIslandReady(page, '[data-island="auth-form"]')
  await page.getByRole('button', { name: 'Sign in with a passkey' }).click()

  // THEN: the browser continues to the consent screen, not to /welcome
  await expectConsentThenCode(page, clientId, 'state-lp-017')
}

/** APP-AUTH-LOGIN-PAGE-015: a reader sent to sign in by an application signs in with her single sign-on provider and continues to that application */
async function expectASingleSignOnToContinue(
  {
    page,
    startServerWithSchema,
    createAuthenticatedUser,
    oauthClient,
  }: Pick<WayIn, 'page' | 'startServerWithSchema' | 'createAuthenticatedUser' | 'oauthClient'>,
  boot: Boot = {}
): Promise<void> {
  // GIVEN: the account desk lets acme.example staff in through their own
  // OpenID provider, beside the password form; Claude is registered
  const provider = await createLocalOidcProvider()
  try {
    await startServerWithSchema(
      {
        ...deskWith(
          {
            strategies: [{ type: 'emailAndPassword', requireEmailVerification: false }],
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
          [
            {
              type: 'form',
              props: { id: 'sso-sign-in' },
              action: {
                type: 'auth',
                method: 'login',
                strategy: 'sso',
                provider: 'okta',
                onSuccess: { navigate: '/welcome' },
              },
            },
          ]
        ),
        env: [{ key: 'OKTA_CLIENT_SECRET' }],
      },
      { freshDatabase: boot.freshDatabase, env: { OKTA_CLIENT_SECRET: provider.clientSecret } }
    )
    await createAuthenticatedUser({ email: 'admin@account-desk.example' })
    const clientId = await registerClaude(oauthClient)
    await serveLoopbackCallback(page)
    await page.context().clearCookies()
    provider.signInAs({
      sub: 'okta|00u1ines',
      email: 'ines.moreau@acme.example',
      name: 'Inès Moreau',
    })

    // WHEN: Claude sends Inès's browser to authorize, she lands on the
    // sign-in page and chooses her company's provider
    await page.goto(await authorizeUrl(clientId, 'state-lp-015'))
    await page.waitForURL((url) => url.pathname === SIGN_IN_PATH)
    await page.getByRole('button', { name: 'Sign in with Okta' }).click()

    // THEN: back from the provider, the browser continues the authorization
    // request to the consent screen, not to the form's /welcome
    await expectConsentThenCode(page, clientId, 'state-lp-015')
    expect(provider.requests.map((request) => request.path)).toContain('/token')
  } finally {
    await provider.close()
  }
}

/** APP-AUTH-LOGIN-PAGE-016: a reader who starts a social sign-in from the page an application sent her to and cancels at the provider comes back to that page, and signing in there still continues to that application */
async function expectACancelledSocialSignInToKeepTheRequest(
  {
    page,
    startServerWithSchema,
    createAuthenticatedUser,
    oauthClient,
  }: Pick<WayIn, 'page' | 'startServerWithSchema' | 'createAuthenticatedUser' | 'oauthClient'>,
  boot: Boot = {}
): Promise<void> {
  // GIVEN: the account desk offers GitHub beside the password form, Claude
  // is registered, and Dorothy has a password account
  await startServerWithSchema(
    deskWith(
      {
        allowSignUp: true,
        strategies: [
          // Not about verification: Dorothy's password account signs in unconfirmed
          { type: 'emailAndPassword', requireEmailVerification: false },
          { type: 'oauth', providers: ['github'] },
        ],
      },
      [
        {
          type: 'form',
          props: { id: 'github-sign-in' },
          action: {
            type: 'auth',
            method: 'login',
            strategy: 'oauth',
            provider: 'github',
            onSuccess: { navigate: '/welcome' },
          },
        },
      ]
    ),
    {
      freshDatabase: boot.freshDatabase,
      env: {
        GITHUB_CLIENT_ID: 'spec-github-client-id',
        GITHUB_CLIENT_SECRET: 'spec-github-client-secret',
      },
    }
  )
  await createAuthenticatedUser({
    email: 'dorothy@account-desk.example',
    password: 'RoundTrip123!',
  })
  const clientId = await registerClaude(oauthClient)
  await serveLoopbackCallback(page)
  await page.context().clearCookies()

  // WHEN: Claude sends her browser to authorize, she picks GitHub, and
  // cancels there
  await page.goto(await authorizeUrl(clientId, 'state-lp-016'))
  await page.waitForURL((url) => url.pathname === SIGN_IN_PATH)
  const signInUrl = new URL(page.url())
  // GitHub answers as it does when the person refuses: back to the app's
  // callback with `error=access_denied` and the state it was given (on this
  // page's origin: the spawned server names its own address with port 0)
  await page.route('https://github.com/**', (route) => {
    const asked = new URL(route.request().url())
    const callback = new URL(asked.searchParams.get('redirect_uri') ?? '/')
    const back = new URL(callback.pathname, signInUrl.origin)
    back.searchParams.set('error', 'access_denied')
    back.searchParams.set('state', asked.searchParams.get('state') ?? '')
    return route.fulfill({ status: 302, headers: { location: back.toString() } })
  })
  const cameBack = page.waitForResponse((answer) =>
    answer.url().includes('/api/auth/callback/github')
  )
  await page.getByRole('button', { name: /github/i }).click()
  const answer = await cameBack

  // THEN: the app sends her back to the sign-in page, the authorization request still with her
  const back = new URL(answer.headers()['location'] ?? '', signInUrl.origin)
  expect(back.pathname).toBe(SIGN_IN_PATH)
  expect(back.searchParams.get('client_id')).toBe(clientId)
  expect(back.searchParams.get('sig')).toBe(signInUrl.searchParams.get('sig'))
  await page.goto(`${back.pathname}${back.search}`)

  // AND: signing in with her password there continues to Claude
  await submitSignIn(page, 'dorothy@account-desk.example', 'RoundTrip123!')
  await expectConsentThenCode(page, clientId, 'state-lp-016')
}

/** APP-AUTH-LOGIN-PAGE-025: an app with sign-in and MCP on but no sign-in page of its own serves the engine’s sign-in page, and signing in there continues to the application that sent the reader */
async function expectTheBuiltInPageToContinue(
  {
    page,
    startServerWithSchema,
    createAuthenticatedUser,
    oauthClient,
  }: Pick<WayIn, 'page' | 'startServerWithSchema' | 'createAuthenticatedUser' | 'oauthClient'>,
  boot: Boot = {}
): Promise<void> {
  // GIVEN: an app that declares sign-in and nothing else (no page at all),
  // with MCP on, Margaret's account, and Claude registered
  await startServerWithSchema(pagelessDesk(), {
    freshDatabase: boot.freshDatabase,
    env: BUILT_IN_DESK_ENV,
  })
  await createAuthenticatedUser({
    email: 'margaret@atelier-desk.example',
    password: 'BuiltIn-2026-Page',
  })
  const clientId = await registerClaude(oauthClient)
  await serveLoopbackCallback(page)
  await page.context().clearCookies()

  // WHEN: Claude sends her browser to authorize
  const landed = await page.goto(await authorizeUrl(clientId, 'state-lp-025'))

  // THEN: she lands on a sign-in page at /login, not on a 404
  await page.waitForURL((url) => url.pathname === '/login')
  expect(landed?.status()).toBe(200)
  await expect(page.getByRole('heading', { level: 1 })).toContainText(/sign in/i)

  // WHEN: she signs in with her password there
  await signInOnBuiltInPage(page, 'margaret@atelier-desk.example', 'BuiltIn-2026-Page')

  // THEN: the browser continues to the consent screen, and allowing hands Claude its code
  await expectConsentThenCode(page, clientId, 'state-lp-025')
}

/** APP-AUTH-LOGIN-PAGE-026: the engine’s sign-in page offers exactly the ways in the app enables, and offers sign-up only when the app opens it */
async function expectTheBuiltInPageToOfferTheWaysIn(
  { page, startServerWithSchema }: Pick<WayIn, 'page' | 'startServerWithSchema'>,
  boot: Boot = {}
): Promise<void> {
  // GIVEN: an app open to sign-up with passwords, mailed links, passkeys,
  // GitHub and its company's single sign-on provider, and no page of its own
  const provider = await createLocalOidcProvider()
  try {
    await startServerWithSchema(
      {
        ...pagelessDesk({
          allowSignUp: true,
          strategies: [
            { type: 'emailAndPassword' },
            { type: 'magicLink' },
            { type: 'oauth', providers: ['github'] },
          ],
          passkeys: { rpName: 'Atelier Desk' },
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
        }),
        env: [{ key: 'OKTA_CLIENT_SECRET' }],
      },
      {
        freshDatabase: boot.freshDatabase,
        env: {
          OKTA_CLIENT_SECRET: provider.clientSecret,
          GITHUB_CLIENT_ID: 'spec-github-client-id',
          GITHUB_CLIENT_SECRET: 'spec-github-client-secret',
        },
      }
    )

    // WHEN: a visitor opens the sign-in page
    await page.goto('/login')

    // THEN: every way in the app enables is offered, sign-up included
    await expect(page.getByRole('button', { name: 'Sign in with Okta' })).toBeVisible()
    await expect(page.getByRole('button', { name: /github/i })).toBeVisible()
    await expect(page.getByRole('button', { name: 'Sign in with a passkey' })).toBeVisible()
    await expect(builtInForm(page).getByLabel('Password', { exact: true })).toBeVisible()
    await expect(page.getByRole('button', { name: /^sign in$/i })).toBeVisible()
    await expect(page.getByRole('button', { name: /link/i })).toBeVisible()
    await expect(page.getByRole('button', { name: /^sign up$/i })).toBeVisible()
    await expect(page.getByTestId('sign-in-page-sign-up-closed')).toHaveCount(0)
  } finally {
    await provider.close()
  }

  // WHEN: the same app keeps sign-up closed and offers passwords only
  await startServerWithSchema(pagelessDesk({ allowSignUp: false }), { freshDatabase: true })
  await page.goto('/login')

  // THEN: only the password form is drawn, no sign-up form, and the page says
  // an account is needed
  await expect(page.getByRole('button', { name: /^sign in$/i })).toBeVisible()
  await expect(page.getByRole('button', { name: /^sign up$/i })).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Sign in with a passkey' })).toHaveCount(0)
  await expect(page.getByRole('button', { name: /github/i })).toHaveCount(0)
  await expect(page.getByRole('button', { name: /link/i })).toHaveCount(0)
  await expect(page.getByTestId('sign-in-page-sign-up-closed')).toBeVisible()
}

/** APP-AUTH-LOGIN-PAGE-027: the engine’s sign-in page speaks the app’s default language, and an author may reword it under sovrium.signInPage keys */
async function expectTheBuiltInPageToSpeakTheAppLanguage(
  { page, startServerWithSchema }: Pick<WayIn, 'page' | 'startServerWithSchema'>,
  boot: Boot = {}
): Promise<void> {
  // GIVEN: a French app with no page of its own, which rewords the page's title
  await startServerWithSchema(
    {
      ...pagelessDesk(),
      languages: {
        default: 'fr',
        supported: [{ code: 'fr', locale: 'fr-FR', label: 'Français', direction: 'ltr' }],
        translations: { fr: { 'sovrium.signInPage.title': 'Accès à l’atelier' } },
      },
    },
    { freshDatabase: boot.freshDatabase }
  )

  // WHEN: a visitor opens the sign-in page
  await page.goto('/login')

  // THEN: the document is French, the forms' built-in words included
  await expect(page.locator('html')).toHaveAttribute('lang', 'fr-FR')
  const passwordForm = builtInForm(page, /^se connecter$/i)
  await expect(passwordForm.getByLabel('Mot de passe', { exact: true })).toBeVisible()
  await expect(passwordForm.getByRole('button', { name: 'Se connecter' })).toBeVisible()

  // AND: the author's wording replaces the page's built-in title
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Accès à l’atelier')
}

/** APP-AUTH-LOGIN-PAGE-028: the engine’s sign-in page is served at the app’s sign-in path only when no page of the app answers there, and never when sign-in is off */
async function expectTheBuiltInPageOnlyWhereNoPageAnswers(
  { page, startServerWithSchema }: Pick<WayIn, 'page' | 'startServerWithSchema'>,
  boot: Boot = {}
): Promise<void> {
  // GIVEN: an app naming /account/sign-in as its sign-in page, with no page there
  await startServerWithSchema(pagelessDesk({ loginPage: SIGN_IN_PATH }), {
    freshDatabase: boot.freshDatabase,
  })

  // WHEN: a visitor opens that path, then /login
  const named = await page.goto(SIGN_IN_PATH)
  const engineDefault = await page.request.get('/login')

  // THEN: the engine's page answers at the named path, and /login is just a missing page
  expect(named?.status()).toBe(200)
  await expect(page.getByRole('button', { name: /^sign in$/i })).toBeVisible()
  expect(engineDefault.status()).toBe(404)

  // WHEN: the app declares its own page at its sign-in path
  await startServerWithSchema(accountDeskApp, { freshDatabase: true })
  await page.goto(SIGN_IN_PATH)

  // THEN: the app's page is served, not the engine's
  await expect(page.locator('#sign-in-form')).toBeVisible()
  await expect(page.getByTestId('sign-in-page-sign-up-closed')).toHaveCount(0)

  // WHEN: the app has no sign-in at all
  await startServerWithSchema({ name: 'atelier-desk' }, { freshDatabase: true })

  // THEN: nothing is served at /login
  expect((await page.request.get('/login')).status()).toBe(404)
}

/** APP-AUTH-LOGIN-PAGE-030: opened with no authorization request, the engine’s sign-in page signs the reader in to the app’s landing page */
async function expectTheBuiltInPageToSignInToTheLanding({
  page,
  startServerWithSchema,
  createAuthenticatedUser,
}: Pick<WayIn, 'page' | 'startServerWithSchema' | 'createAuthenticatedUser'>): Promise<void> {
  // GIVEN: an app with no sign-in page and no landing page (the app of -025,
  // so the regression reuses its server), and Grace's account
  await startServerWithSchema(pagelessDesk(), { env: BUILT_IN_DESK_ENV, reuseIfSame: true })
  await createAuthenticatedUser({
    email: 'grace@atelier-desk.example',
    password: 'Landing-2026-Grace',
  })
  await page.context().clearCookies()

  // WHEN: she opens /login directly and signs in
  await page.goto('/login')
  await signInOnBuiltInPage(page, 'grace@atelier-desk.example', 'Landing-2026-Grace')

  // THEN: she is signed in on the app's home page, /
  await page.waitForURL((url) => url.pathname === '/')
  await expectSignedInAs(page, 'grace@atelier-desk.example')

  // GIVEN: an app whose landing page sends members on to /welcome
  await startServerWithSchema(
    {
      ...pagelessDesk({
        landingPath: '/desk',
        roles: [{ name: 'member', defaultLanding: '/welcome' }],
      }),
      pages: [DESK_LANDING_PAGE, WELCOME_PAGE],
    },
    { freshDatabase: true }
  )
  await createAuthenticatedUser({
    email: 'joan@atelier-desk.example',
    password: 'Landing-2026-Joan',
  })
  await page.context().clearCookies()

  // WHEN: Joan opens /login directly and signs in
  await page.goto('/login')
  await signInOnBuiltInPage(page, 'joan@atelier-desk.example', 'Landing-2026-Joan')

  // THEN: the landing sends her on to /welcome, signed in
  await page.waitForURL((url) => url.pathname === '/welcome')
  await expect(page.getByRole('heading', { name: 'Welcome' })).toBeVisible()
  await expectSignedInAs(page, 'joan@atelier-desk.example')
}

/** APP-AUTH-LOGIN-PAGE-029: a reader with two-step verification signs in on the engine’s sign-in page, types her code on that page, and continues to the application that sent her */
async function expectTheBuiltInPageToAskForTheSecondStep(
  {
    page,
    startServerWithSchema,
    createAuthenticatedUser,
    oauthClient,
  }: Pick<WayIn, 'page' | 'startServerWithSchema' | 'createAuthenticatedUser' | 'oauthClient'>,
  boot: Boot = {}
): Promise<void> {
  // GIVEN: an app with two-step verification and no page of its own, Ada
  // with two-step on, and Claude registered
  await startServerWithSchema(pagelessDesk({ twoFactor: { issuer: 'Atelier Desk' } }), {
    freshDatabase: boot.freshDatabase,
    env: { MCP_ENABLED: 'true' },
  })
  await createAuthenticatedUser({
    email: 'ada@atelier-desk.example',
    password: TWO_STEP_PASSWORD,
  })
  const secret = await turnOnTwoStep(page)
  const clientId = await registerClaude(oauthClient)
  await serveLoopbackCallback(page)
  await page.context().clearCookies()

  // WHEN: Claude sends her browser to authorize and she signs in with her password
  await page.goto(await authorizeUrl(clientId, 'state-lp-029'))
  await page.waitForURL((url) => url.pathname === '/login')
  await signInOnBuiltInPage(page, 'ada@atelier-desk.example', TWO_STEP_PASSWORD)

  // THEN: the same page asks for her code
  await expect(page.getByLabel('Verification code')).toBeVisible()
  expect(new URL(page.url()).pathname).toBe('/login')

  // WHEN: she types her current code
  await page.getByLabel('Verification code').fill(generateSync({ secret }))
  await page.getByLabel('Verification code').press('Enter')

  // THEN: the browser continues to the consent screen
  await expectConsentThenCode(page, clientId, 'state-lp-029')
}

/** A way back holding an encoded space, a bare flag and a fragment, as a link of the app spells it. */
const WAY_BACK_AS_WRITTEN = '/welcome?q=a%20b&flag#results'

/** The path, query and fragment of the page the browser is on. */
const addressOf = (page: Page): string => {
  const url = new URL(page.url())
  return `${url.pathname}${url.search}${url.hash}`
}

/** APP-AUTH-LOGIN-PAGE-031: a reader with two-step verification whose way back carries a fragment and an encoded query lands on exactly that address once her code is checked, whatever the code form names as its destination */
async function expectTheSecondStepToKeepTheWayBackAsWritten(
  page: Page,
  secret: string
): Promise<void> {
  // GIVEN: Ada, signed out, opens the sign-in page with that way back
  await page.context().clearCookies()
  await page.goto(`${SIGN_IN_PATH}?callbackURL=${encodeURIComponent(WAY_BACK_AS_WRITTEN)}`)
  await submitSignIn(page, 'ada@account-desk.example', TWO_STEP_PASSWORD)

  // WHEN: her password owes a code, and she types it on the code page
  await page.waitForURL((url) => url.pathname === TWO_STEP_PATH)
  await page.getByLabel('Verification code').fill(generateSync({ secret }))
  await page.getByRole('button', { name: 'Verify' }).click()

  // THEN: she lands on the way back exactly as written, query spelling and
  // fragment kept, whatever the code form names as its destination
  await page.waitForURL((url) => url.pathname !== TWO_STEP_PATH)
  expect(addressOf(page)).toBe(WAY_BACK_AS_WRITTEN)
  await expect(page.getByRole('heading', { name: 'Welcome' })).toBeVisible()
}

/** APP-AUTH-LOGIN-PAGE-033: a reader with two-step verification who signs in on a page with no way back lands on that sign-in form’s destination once her code is checked, not on the code form’s */
async function expectTheSecondStepToFollowTheSignInFormsDestination(
  page: Page,
  secret: string
): Promise<void> {
  // GIVEN: Ada, signed out, opens the staff sign-in page with no way back
  await page.context().clearCookies()
  await page.goto(STAFF_SIGN_IN_PATH)
  await page.locator('#staff-sign-in-form input[type="email"]').fill('ada@account-desk.example')
  await page.locator('#staff-sign-in-form input[type="password"]').fill(TWO_STEP_PASSWORD)
  await page.locator('#staff-sign-in-form button[type="submit"]').click()

  // WHEN: her password owes a code, and she types it on the shared code page
  await page.waitForURL((url) => url.pathname === TWO_STEP_PATH)
  await page.getByLabel('Verification code').fill(generateSync({ secret }))
  await page.getByRole('button', { name: 'Verify' }).click()

  // THEN: she lands on the staff desk her sign-in form names, not on the code
  // form's /welcome
  await page.waitForURL((url) => url.pathname !== TWO_STEP_PATH)
  expect(new URL(page.url()).pathname).toBe('/staff-desk')
  await expect(page.getByRole('heading', { name: 'Staff desk' })).toBeVisible()
}

/** APP-AUTH-LOGIN-PAGE-032: a reader with two-step verification who types her code on the engine’s sign-in page lands where her sign-in was headed, or on the app’s landing page when nothing named a way back */
async function expectTheBuiltInSecondStepToLeaveTheSignInPage({
  page,
  createAuthenticatedUser,
}: Pick<WayIn, 'page' | 'createAuthenticatedUser'>): Promise<void> {
  // GIVEN: Grace has two-step verification on, and is signed out
  await createAuthenticatedUser({
    email: 'grace@atelier-desk.example',
    password: TWO_STEP_PASSWORD,
  })
  const secret = await turnOnTwoStep(page)
  const wayBack = '/?q=a%20b&flag#results'

  for (const [opened, landing] of [
    [`/login?callbackURL=${encodeURIComponent(wayBack)}`, wayBack],
    ['/login', '/'],
  ] as const) {
    await page.context().clearCookies()
    // WHEN: she signs in with her password on the engine's page and types her code there
    await page.goto(opened)
    await signInOnBuiltInPage(page, 'grace@atelier-desk.example', TWO_STEP_PASSWORD)
    await expect(page.getByLabel('Verification code')).toBeVisible()
    await page.getByLabel('Verification code').fill(generateSync({ secret }))
    await page.getByLabel('Verification code').press('Enter')

    // THEN: the page sends her on, signed in, instead of leaving her on the sign-in page
    await page.waitForURL((url) => url.pathname !== '/login', { timeout: 10_000 })
    expect(addressOf(page), opened).toBe(landing)
    await expectSignedInAs(page, 'grace@atelier-desk.example')
  }
}

/** The path of the page the browser is on, polled until it settles on `expected`. */
const expectToLandOn = async (page: Page, expected: string, wayBack: string): Promise<void> => {
  await expect
    .poll(() => new URL(page.url()).pathname, { message: wayBack, timeout: 10_000 })
    .toBe(expected)
}

/** APP-AUTH-LOGIN-PAGE-034: a way back naming the sign-in page itself is ignored, as a redirect naming it is, and signing in goes to the configured destination */
async function expectAWayBackToTheSignInPageToBeIgnored(
  page: Page,
  createUser: CreateUser
): Promise<void> {
  await createUser({ email: 'nadia@account-desk.example', password: 'LoopBack123!' })

  for (const wayBack of [SIGN_IN_PATH, `${SIGN_IN_PATH}?callbackURL=%2Fwelcome`]) {
    // GIVEN: Nadia, signed out, opens the sign-in page with a way back to itself
    await page.context().clearCookies()
    await page.goto(`${SIGN_IN_PATH}?callbackURL=${encodeURIComponent(wayBack)}`)

    // WHEN: she signs in with her password
    await submitSignIn(page, 'nadia@account-desk.example', 'LoopBack123!')

    // THEN: she lands on the form's own destination, signed in
    await expectToLandOn(page, '/welcome', wayBack)
    await expect(page.getByRole('heading', { name: 'Welcome' })).toBeVisible()
    await expectSignedInAs(page, 'nadia@account-desk.example')
  }
}

/** APP-AUTH-LOGIN-PAGE-035: a reader with two-step verification whose way back names the page she signs in on, or the page her code is asked on, lands on her sign-in form’s destination once her code is checked */
async function expectAWayBackToTheSignInOrCodePageToBeIgnored(
  page: Page,
  secret: string
): Promise<void> {
  for (const wayBack of [STAFF_SIGN_IN_PATH, TWO_STEP_PATH]) {
    // GIVEN: Ada, signed out, opens the staff sign-in page with that way back
    await page.context().clearCookies()
    await page.goto(`${STAFF_SIGN_IN_PATH}?callbackURL=${encodeURIComponent(wayBack)}`)
    await page.locator('#staff-sign-in-form input[type="email"]').fill('ada@account-desk.example')
    await page.locator('#staff-sign-in-form input[type="password"]').fill(TWO_STEP_PASSWORD)
    await page.locator('#staff-sign-in-form button[type="submit"]').click()

    // WHEN: her password owes a code, and she types it on the code page
    await page.waitForURL((url) => url.pathname === TWO_STEP_PATH)
    await page.getByLabel('Verification code').fill(generateSync({ secret }))
    await page.getByRole('button', { name: 'Verify' }).click()

    // THEN: she lands on the staff desk her sign-in form names, signed in,
    // never back on the sign-in page nor on the code page
    await expectToLandOn(page, '/staff-desk', wayBack)
    await expect(page.getByRole('heading', { name: 'Staff desk' })).toBeVisible()
    await expectSignedInAs(page, 'ada@account-desk.example')
  }
}

/** APP-AUTH-LOGIN-PAGE-036: on the engine’s sign-in page, a way back naming that page is ignored, and signing in, with or without two-step verification, goes to the app’s landing page */
async function expectTheBuiltInPageToIgnoreAWayBackToItself({
  page,
  createAuthenticatedUser,
}: Pick<WayIn, 'page' | 'createAuthenticatedUser'>): Promise<void> {
  // GIVEN: Hedy has no second step; Katherine has two-step verification on
  await createAuthenticatedUser({ email: 'hedy@atelier-desk.example', password: 'LoopBack123!' })
  await createAuthenticatedUser({
    email: 'katherine@atelier-desk.example',
    password: TWO_STEP_PASSWORD,
  })
  const secret = await turnOnTwoStep(page)
  const opened = `/login?callbackURL=${encodeURIComponent('/login')}`

  // WHEN: Hedy opens the engine's page with a way back to itself and signs in
  await page.context().clearCookies()
  await page.goto(opened)
  await signInOnBuiltInPage(page, 'hedy@atelier-desk.example', 'LoopBack123!')
  // THEN: she lands on the app's landing page, signed in
  await expectToLandOn(page, '/', `${opened} (no second step)`)
  await expectSignedInAs(page, 'hedy@atelier-desk.example')

  // WHEN: Katherine does the same and types her code on that page
  await page.context().clearCookies()
  await page.goto(opened)
  await signInOnBuiltInPage(page, 'katherine@atelier-desk.example', TWO_STEP_PASSWORD)
  await expect(page.getByLabel('Verification code')).toBeVisible()
  await page.getByLabel('Verification code').fill(generateSync({ secret }))
  await page.getByLabel('Verification code').press('Enter')
  // THEN: she lands on the app's landing page too, signed in
  await expectToLandOn(page, '/', `${opened} (two-step)`)
  await expectSignedInAs(page, 'katherine@atelier-desk.example')
}
