/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import {
  SSO_ERROR_PATH,
  SSO_SUCCESS_PATH,
  accountsWithEmail,
  linkedProvidersOf,
  sessionUserOf,
  signInThroughProvider,
  signOutOf,
} from '@/specs/fixtures/sso'
import { createLocalOidcProvider, type LocalOidcProvider } from '@/specs/fixtures/sso-oidc-provider'
import type { MailpitHelper } from '@/specs/fixtures/email'
import type { ExecuteQueryFn, ServerFixtures } from '@/specs/fixtures/types'
import type { Page } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for OIDC single sign-on
 *
 * Source story: docs/user-stories/as-developer/authentication/sso.md (US-AUTH-SSO-001)
 * Schema: src/domain/models/app/auth/sso/ (`auth.sso[]`, type oidc)
 *
 * The identity provider is `createLocalOidcProvider()` — a real OpenID Connect
 * provider on a loopback port inside the worker (discovery, JWKS, code flow
 * with PKCE, RS256 ID tokens). Nothing leaves the machine. It auto-consents as
 * whoever `signInAs(...)` names, the way a provider with a live session does.
 */

const INES = {
  sub: 'okta|00u1ines',
  email: 'ines.moreau@acme.example',
  name: 'Inès Moreau',
} as const

/** Odile works at acme.example; someone else opened a password account in her name before SSO. */
const ODILE = {
  sub: 'okta|00u1odile',
  email: 'odile.ferrand@acme.example',
  name: 'Odile Ferrand',
} as const

/** The app: password sign-in plus one OIDC provider owning acme.example. */
const oidcApp = (provider: LocalOidcProvider, options: { readonly allowSignUp?: boolean } = {}) =>
  ({
    name: 'acme-back-office',
    env: [{ key: 'OKTA_CLIENT_SECRET' }],
    auth: {
      // Not about verification: keep unverified password accounts signing in.
      strategies: [{ type: 'emailAndPassword', requireEmailVerification: false }],
      defaultRole: 'member',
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
          ...(options.allowSignUp === undefined ? {} : { allowSignUp: options.allowSignUp }),
        },
      ],
    },
  }) as const

const envFor = (provider: LocalOidcProvider) => ({ OKTA_CLIENT_SECRET: provider.clientSecret })

/** The same back office before anyone declared the provider: password sign-in only. */
const passwordOnlyApp = {
  name: 'acme-back-office',
  auth: { strategies: [{ type: 'emailAndPassword' }], defaultRole: 'member' },
} as const

type Person = { readonly email: string; readonly name: string; readonly password: string }

/**
 * Accounts opened with a password BEFORE the provider was declared — the only
 * way a password account comes to exist on a domain a provider owns. The app
 * boots without SSO, each person signs up (and, when `verified`, has their
 * address confirmed, as the verification link would), then the app restarts
 * with the provider on the same database. Returns each account's id, in order.
 */
const openAccountsBeforeProvider = async (
  page: Page,
  fixtures: {
    readonly startServerWithSchema: ServerFixtures['startServerWithSchema']
    readonly signUp: ServerFixtures['signUp']
    readonly executeQuery: ExecuteQueryFn
    readonly provider: LocalOidcProvider
  },
  people: readonly (Person & { readonly verified: boolean })[],
  options: { readonly allowSignUp?: boolean } = {}
): Promise<readonly string[]> => {
  await fixtures.startServerWithSchema(passwordOnlyApp)
  const ids: string[] = []
  for (const person of people) {
    const { user } = await fixtures.signUp({
      email: person.email,
      password: person.password,
      name: person.name,
    })
    if (person.verified) {
      await fixtures.executeQuery('UPDATE auth."user" SET email_verified = true WHERE id = $1', [
        user.id,
      ])
    }
    await signOutOf(page)
    ids.push(user.id)
  }
  // A restart keeps the database: the accounts above are there when the provider arrives.
  await fixtures.startServerWithSchema(oidcApp(fixtures.provider, options), {
    env: envFor(fixtures.provider),
  })
  return ids
}

/** -001: the first sign-in creates the account with the default role and a session. */
const expectFirstSignInCreatesMember = async (
  page: Page,
  executeQuery: ExecuteQueryFn,
  provider: LocalOidcProvider
): Promise<void> => {
  provider.signInAs(INES)
  const landed = await signInThroughProvider(page, { providerId: 'okta' })
  expect(landed).toEqual({ path: SSO_SUCCESS_PATH, error: null })
  expect(provider.requests.map((request) => request.path)).toContain('/token')

  const user = await sessionUserOf(page)
  expect(user).toMatchObject({ email: INES.email, name: INES.name })
  const accounts = await accountsWithEmail(executeQuery, INES.email)
  expect(accounts).toHaveLength(1)
  expect(accounts[0]?.role).toBe('member')
  expect(await linkedProvidersOf(executeQuery, accounts[0]?.id ?? '')).toContain('okta')
}

/** -002: a token signed by an unpublished key is refused and creates nothing. */
const expectForgedTokenRefused = async (
  page: Page,
  executeQuery: ExecuteQueryFn,
  provider: LocalOidcProvider
): Promise<void> => {
  const mallory = { sub: 'okta|00u1mallory', email: 'mallory@acme.example', name: 'Mallory Vance' }
  provider.signInAs(mallory)
  provider.signIdTokensWithForeignKey(true)
  const landed = await signInThroughProvider(page, { providerId: 'okta' })
  provider.signIdTokensWithForeignKey(false)

  expect(landed.path).toBe(SSO_ERROR_PATH)
  expect(await sessionUserOf(page)).toBeNull()
  expect(await accountsWithEmail(executeQuery, mallory.email)).toHaveLength(0)
}

const CLARA = {
  sub: 'okta|00u1clara',
  email: 'clara.vidal@acme.example',
  name: 'Clara Vidal',
  password: 'Sureau-Pont-73!',
} as const

/** -006: an unverified email claim never links an existing account (Clara's own address IS verified). */
const expectUnverifiedEmailNotLinked = async (
  page: Page,
  executeQuery: ExecuteQueryFn,
  provider: LocalOidcProvider,
  claraId: string
): Promise<void> => {
  provider.signInAs({ sub: CLARA.sub, email: CLARA.email, name: CLARA.name, email_verified: false })
  expect((await signInThroughProvider(page, { providerId: 'okta' })).path).toBe(SSO_ERROR_PATH)
  expect(await sessionUserOf(page)).toBeNull()
  expect(await linkedProvidersOf(executeQuery, claraId)).toEqual(['credential'])
  expect(await accountsWithEmail(executeQuery, CLARA.email)).toHaveLength(1)
}

/** -009: a password sign-up on a domain the provider owns is refused, and creates nothing. */
const expectPasswordSignUpOnOwnedDomainRefused = async (
  page: Page,
  executeQuery: ExecuteQueryFn
): Promise<void> => {
  for (const email of ['mallory.vance@acme.example', 'Mallory.Vance@ACME.EXAMPLE']) {
    const response = await page.request.post('/api/auth/sign-up/email', {
      data: { email, password: 'Ortie-Quai-58!', name: 'Mallory Vance' },
    })
    expect(response.status(), email).toBe(400)
    expect(((await response.json()) as { code?: string }).code, email).toBe(
      'EMAIL_PASSWORD_SIGN_UP_DISABLED'
    )
  }
  expect(await accountsWithEmail(executeQuery, 'mallory.vance@acme.example')).toHaveLength(0)

  // Positive control: an address on a domain no provider owns still signs up
  const contractor = await page.request.post('/api/auth/sign-up/email', {
    data: { email: 'sam.okafor@freelance.example', password: 'Ortie-Quai-58!', name: 'Sam Okafor' },
  })
  expect(contractor.status()).toBe(200)
  expect(await accountsWithEmail(executeQuery, 'sam.okafor@freelance.example')).toHaveLength(1)
  await signOutOf(page)
}

/** -010: a signed-in user cannot move their account onto a domain the provider owns. */
const expectEmailChangeOntoOwnedDomainRefused = async (
  page: Page,
  executeQuery: ExecuteQueryFn,
  signUp: ServerFixtures['signUp']
): Promise<void> => {
  const { user } = await signUp({
    email: 'yanis.benali@freelance.example',
    password: 'Saule-Gare-31!',
    name: 'Yanis Benali',
  })
  const refused = await page.request.post('/api/auth/change-email', {
    data: { newEmail: 'ines.moreau@acme.example' },
  })
  expect(refused.status()).toBe(400)
  const stored = await executeQuery('SELECT email FROM auth."user" WHERE id = $1', [user.id])
  expect(stored.rows).toEqual([{ email: 'yanis.benali@freelance.example' }])

  // Positive control: a move to a domain no provider owns is accepted
  const accepted = await page.request.post('/api/auth/change-email', {
    data: { newEmail: 'yanis@benali-studio.example' },
  })
  expect(accepted.status()).toBe(200)
  await signOutOf(page)
}

/** -011: an account whose own address was never verified is not linked on SSO sign-in. */
const expectUnverifiedLocalAccountNotLinked = async (
  page: Page,
  executeQuery: ExecuteQueryFn,
  provider: LocalOidcProvider,
  squatterId: string
): Promise<void> => {
  // The real owner of the address signs in through the provider, which vouches for it
  provider.signInAs({ ...ODILE, email_verified: true })
  const landed = await signInThroughProvider(page, { providerId: 'okta' })

  // The sign-in fails rather than handing over the account someone else opened
  expect(landed.path).toBe(SSO_ERROR_PATH)
  expect(await sessionUserOf(page)).toBeNull()
  expect(await linkedProvidersOf(executeQuery, squatterId)).toEqual(['credential'])
  expect(await accountsWithEmail(executeQuery, ODILE.email)).toHaveLength(1)
}

/**
 * The same back office, where people may also sign in by an emailed link or an
 * emailed code. Neither may open an account on acme.example: Okta owns it.
 */
const passwordlessOidcApp = (provider: LocalOidcProvider) => {
  const app = oidcApp(provider)
  return {
    ...app,
    auth: {
      ...app.auth,
      strategies: [...app.auth.strategies, { type: 'magicLink' }],
      emailTemplates: {
        emailOtp: {
          subject: 'Your Acme sign-in code',
          html: '<p>Your sign-in code is <strong>$otp</strong></p>',
        },
      },
    },
  } as const
}

/**
 * An address on `domain` that Mailpit still files under this test: the local
 * part carries the test's namespace, only the domain changes.
 */
const addressOn = (mailpit: MailpitHelper, localPart: string, domain: string): string =>
  mailpit.email(localPart).replace(/@.*$/, `@${domain}`)

const mailTo = (mailpit: MailpitHelper, address: string) =>
  mailpit.waitForEmail((mail) =>
    mail.To.some((to) => to.Address.toLowerCase() === address.toLowerCase())
  )

/**
 * Ask for a sign-in link the way the sign-in page does, read it from the mail,
 * and open it. The answer to the request is always the same neutral 200, and
 * the link is always sent: whether an account may be created is decided when
 * the link is opened. Resolves with where the link sent the browser.
 */
const openMagicLink = async (
  page: Page,
  mailpit: MailpitHelper,
  address: string
): Promise<{
  readonly path: string
  readonly error: string | null
  readonly setsSession: boolean
}> => {
  const asked = await page.request.post('/api/auth/sign-in/magic-link', {
    data: { email: address, callbackURL: SSO_SUCCESS_PATH, errorCallbackURL: SSO_ERROR_PATH },
  })
  expect(asked.status(), address).toBe(200)
  expect(await asked.json()).toEqual({ status: true })
  const mail = await mailTo(mailpit, address)
  const token = (mail.HTML || mail.Text).match(/token=([^"&\s]+)/)?.[1]
  expect(token, address).toBeDefined()

  const opened = await page.request.get(
    `/api/auth/magic-link/verify?token=${token ?? ''}&callbackURL=${SSO_SUCCESS_PATH}&errorCallbackURL=${SSO_ERROR_PATH}`,
    { maxRedirects: 0 }
  )
  expect(opened.status(), address).toBe(302)
  const landed = new URL(opened.headers()['location'] ?? '', 'http://app.invalid')
  const setsSession = opened
    .headersArray()
    .some(
      (header) =>
        header.name.toLowerCase() === 'set-cookie' &&
        /session_token=[^;]+/.test(header.value) &&
        !/session_token=;/.test(header.value)
    )
  return { path: landed.pathname, error: landed.searchParams.get('error'), setsSession }
}

/** Ask for a sign-in code for `address` and read it from the mail. */
const requestSignInCode = async (
  page: Page,
  mailpit: MailpitHelper,
  address: string
): Promise<string> => {
  const sent = await page.request.post('/api/auth/email-otp/send-verification-otp', {
    data: { email: address, type: 'sign-in' },
  })
  expect(sent.status(), address).toBe(200)
  // The code's own mail, not an earlier sign-in link to the same address: the
  // answer comes before the mail is sent, so the link's mail may be the only one yet
  const mail = await mailpit.waitForEmail(
    (candidate) =>
      /code/i.test(candidate.Subject) &&
      candidate.To.some((to) => to.Address.toLowerCase() === address.toLowerCase())
  )
  const code = (mail.HTML || mail.Text).match(/<strong>(\d{6})<\/strong>/)?.[1]
  expect(code, address).toBeDefined()
  return code ?? ''
}

/** -012: a sign-in link opened for a new address on an owned domain creates nothing. */
const expectMagicLinkSignUpOnOwnedDomainRefused = async (
  page: Page,
  executeQuery: ExecuteQueryFn,
  mailpit: MailpitHelper
): Promise<void> => {
  const mallory = addressOn(mailpit, 'mallory.vance', 'acme.example')
  const refused = await openMagicLink(page, mailpit, mallory)

  // Sent back to the error page with the refusal a closed sign-up gives, and no session
  expect(refused).toEqual({
    path: SSO_ERROR_PATH,
    error: 'EMAIL_PASSWORD_SIGN_UP_DISABLED',
    setsSession: false,
  })
  expect(await sessionUserOf(page)).toBeNull()
  expect(await accountsWithEmail(executeQuery, mallory)).toHaveLength(0)

  // Positive control: an address on a domain no provider owns still joins by link
  const sam = addressOn(mailpit, 'sam.okafor', 'freelance.example')
  const joined = await openMagicLink(page, mailpit, sam)
  expect(joined).toEqual({ path: SSO_SUCCESS_PATH, error: null, setsSession: true })
  expect((await sessionUserOf(page))?.email).toBe(sam)
  expect(await accountsWithEmail(executeQuery, sam)).toHaveLength(1)
  await signOutOf(page)
}

/** -013: a sign-in code entered for a new address on an owned domain creates nothing. */
const expectEmailOtpSignUpOnOwnedDomainRefused = async (
  page: Page,
  executeQuery: ExecuteQueryFn,
  mailpit: MailpitHelper
): Promise<void> => {
  // A subdomain of acme.example, typed with capitals: still Okta's
  const noor = addressOn(mailpit, 'noor.haddad', 'Paris.ACME.example')
  const code = await requestSignInCode(page, mailpit, noor)
  const refused = await page.request.post('/api/auth/sign-in/email-otp', {
    data: { email: noor, otp: code },
  })
  expect(refused.status()).toBe(400)
  expect(await refused.json()).toMatchObject({
    code: 'EMAIL_PASSWORD_SIGN_UP_DISABLED',
    message: 'Email and password sign up is not enabled',
  })
  expect(await sessionUserOf(page)).toBeNull()
  expect(await accountsWithEmail(executeQuery, noor)).toHaveLength(0)

  // Positive control: an address on a domain no provider owns still joins by code
  const yanis = addressOn(mailpit, 'yanis.benali', 'freelance.example')
  const joined = await page.request.post('/api/auth/sign-in/email-otp', {
    data: { email: yanis, otp: await requestSignInCode(page, mailpit, yanis) },
  })
  expect(joined.status()).toBe(200)
  expect(await accountsWithEmail(executeQuery, yanis)).toHaveLength(1)
  await signOutOf(page)
}

/** -014: an account that exists on an owned domain keeps signing in by link and by code. */
const expectExistingOwnedDomainAccountSignsInPasswordless = async (
  page: Page,
  executeQuery: ExecuteQueryFn,
  mailpit: MailpitHelper,
  provider: LocalOidcProvider
): Promise<void> => {
  // Léa's account was opened by her first sign-in through Okta
  const lea = {
    sub: 'okta|00u1lea',
    email: addressOn(mailpit, 'lea.girard', 'acme.example'),
    name: 'Léa Girard',
  }
  provider.signInAs(lea)
  expect((await signInThroughProvider(page, { providerId: 'okta' })).path).toBe(SSO_SUCCESS_PATH)
  const [account] = await accountsWithEmail(executeQuery, lea.email)
  await signOutOf(page)

  // By link: she lands signed in, on the same account
  const byLink = await openMagicLink(page, mailpit, lea.email)
  expect(byLink).toEqual({ path: SSO_SUCCESS_PATH, error: null, setsSession: true })
  expect((await sessionUserOf(page))?.id).toBe(account?.id)
  await signOutOf(page)

  // By code: the same
  const byCode = await page.request.post('/api/auth/sign-in/email-otp', {
    data: { email: lea.email, otp: await requestSignInCode(page, mailpit, lea.email) },
  })
  expect(byCode.status()).toBe(200)
  expect((await sessionUserOf(page))?.id).toBe(account?.id)
  expect(await accountsWithEmail(executeQuery, lea.email)).toHaveLength(1)
  await signOutOf(page)
}

/** -007: once linked, the account stays bound to that subject. */
const expectAccountBoundToFirstSubject = async (
  page: Page,
  executeQuery: ExecuteQueryFn,
  provider: LocalOidcProvider
): Promise<void> => {
  const paul = { sub: 'okta|00u1paul', email: 'paul.marchand@acme.example', name: 'Paul Marchand' }
  provider.signInAs(paul)
  expect((await signInThroughProvider(page, { providerId: 'okta' })).path).toBe(SSO_SUCCESS_PATH)
  const [account] = await accountsWithEmail(executeQuery, paul.email)
  await signOutOf(page)

  provider.signInAs({ ...paul, sub: 'okta|00u1impostor' })
  expect((await signInThroughProvider(page, { providerId: 'okta' })).path).toBe(SSO_ERROR_PATH)
  expect(await sessionUserOf(page)).toBeNull()
  expect(await linkedProvidersOf(executeQuery, account?.id ?? '')).toEqual(['okta'])
}

/** -008: a sign-in may only return to a path of this app. */
const expectForeignCallbackRefused = async (
  page: Page,
  provider: LocalOidcProvider
): Promise<void> => {
  await page.goto('/')
  const before = provider.requests.filter((request) => request.path === '/authorize').length
  for (const callbackURL of ['https://evil.example/steal', `${provider.issuer}/collect`]) {
    const response = await page.request.post('/api/auth/sign-in/sso', {
      data: { providerId: 'okta', callbackURL },
    })
    expect(response.status()).not.toBe(200)
  }
  const response = await page.request.post('/api/auth/sign-in/sso', {
    data: { providerId: 'okta', callbackURL: SSO_SUCCESS_PATH, errorCallbackURL: '//evil.example' },
  })
  expect(response.status()).not.toBe(200)
  expect(provider.requests.filter((request) => request.path === '/authorize')).toHaveLength(before)
}

/**
 * -015: Google as a social sign-in beside Okta, with sign-up open so a refusal
 * cannot be the closed sign-up's. Google is not reachable from a test, so the
 * one server-side call its callback makes — the code exchange at Google's
 * token endpoint — is answered in-process (this file runs the server in the
 * worker) by `answeringGoogleTokenExchange`. The ID token in that answer is
 * read, not verified, by the code flow, exactly as a real one would be.
 */
const GOOGLE_TOKEN_ENDPOINT = 'https://oauth2.googleapis.com/token'
const googleEnv = {
  GOOGLE_CLIENT_ID: 'acme-back-office.apps.googleusercontent.com',
  GOOGLE_CLIENT_SECRET: 'GOCSPX-acme-back-office-4f2a',
} as const

type GoogleProfile = { readonly sub: string; readonly email: string; readonly name: string }

const socialOidcApp = (provider: LocalOidcProvider) => {
  const app = oidcApp(provider)
  return {
    ...app,
    env: [...app.env, { key: 'GOOGLE_CLIENT_ID' }, { key: 'GOOGLE_CLIENT_SECRET' }],
    auth: {
      ...app.auth,
      allowSignUp: true,
      strategies: [...app.auth.strategies, { type: 'oauth', providers: ['google'] }],
    },
  } as const
}

/** The same app before Okta was declared: password and Google only. */
const googleOnlyApp = {
  name: 'acme-back-office',
  env: [{ key: 'GOOGLE_CLIENT_ID' }, { key: 'GOOGLE_CLIENT_SECRET' }],
  auth: {
    allowSignUp: true,
    strategies: [{ type: 'emailAndPassword' }, { type: 'oauth', providers: ['google'] }],
    defaultRole: 'member',
  },
} as const

const base64Url = (value: unknown): string =>
  Buffer.from(JSON.stringify(value)).toString('base64url')

/** Run `body` while the worker's fetch answers Google's token endpoint as `profile`. */
const answeringGoogleTokenExchange = async <A>(
  profile: GoogleProfile,
  body: () => Promise<A>
): Promise<A> => {
  const realFetch = globalThis.fetch
  const idToken = [
    base64Url({ alg: 'RS256', kid: 'google-test-key', typ: 'JWT' }),
    base64Url({
      iss: 'https://accounts.google.com',
      aud: googleEnv.GOOGLE_CLIENT_ID,
      sub: profile.sub,
      email: profile.email,
      email_verified: true,
      name: profile.name,
      iat: Math.floor(Date.now() / 1000),
      exp: Math.floor(Date.now() / 1000) + 3600,
    }),
    'c2lnbmF0dXJl',
  ].join('.')
  const stub = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = input instanceof Request ? input.url : String(input)
    if (!url.startsWith(GOOGLE_TOKEN_ENDPOINT)) return realFetch(input, init)
    return new Response(
      JSON.stringify({
        access_token: 'ya29.acme-test-access-token',
        token_type: 'Bearer',
        expires_in: 3599,
        scope: 'openid email profile',
        id_token: idToken,
      }),
      { status: 200, headers: { 'content-type': 'application/json' } }
    )
  }) as typeof fetch
  globalThis.fetch = stub
  try {
    return await body()
  } finally {
    globalThis.fetch = realFetch
  }
}

/**
 * Start a Google sign-in the way the sign-in page does, then return from
 * Google to `/api/auth/callback/google` as `profile`. Resolves with where the
 * callback sent the browser and whether it opened a session.
 */
const signInWithGoogle = async (
  page: Page,
  profile: GoogleProfile
): Promise<{ readonly path: string; readonly error: string | null }> => {
  await page.goto('/')
  const started = await page.request.post('/api/auth/sign-in/social', {
    data: { provider: 'google', callbackURL: SSO_SUCCESS_PATH, errorCallbackURL: SSO_ERROR_PATH },
  })
  expect(started.status()).toBe(200)
  const { url } = (await started.json()) as { readonly url: string }
  const state = new URL(url).searchParams.get('state')
  expect(state).toBeTruthy()
  const returned = await answeringGoogleTokenExchange(profile, () =>
    page.request.get(
      `/api/auth/callback/google?state=${encodeURIComponent(state ?? '')}&code=4%2F0Acme-test-code`,
      { maxRedirects: 0 }
    )
  )
  expect(returned.status()).toBe(302)
  const landed = new URL(returned.headers()['location'] ?? '', 'http://app.invalid')
  return { path: landed.pathname, error: landed.searchParams.get('error') }
}

test.describe('US-AUTH-SSO-001: OIDC Sign In', () => {
  test(
    'API-AUTH-SSO-OIDC-001: a first sign-in through an OIDC provider creates the account with the default role and opens a session',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      const provider = await createLocalOidcProvider()
      try {
        // GIVEN: an app declaring one OIDC provider, defaultRole member, nobody signed up
        await startServerWithSchema(oidcApp(provider), { env: envFor(provider) })

        // WHEN: Inès signs in through the provider for the first time
        // THEN: she lands signed in, with a member account linked to the provider
        await expectFirstSignInCreatesMember(page, executeQuery, provider)
      } finally {
        await provider.close()
      }
    }
  )

  test(
    'API-AUTH-SSO-OIDC-002: an ID token signed by a key the issuer does not publish signs nobody in and creates no account',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      const provider = await createLocalOidcProvider()
      try {
        // GIVEN: an app trusting the provider's published keys
        await startServerWithSchema(oidcApp(provider), { env: envFor(provider) })

        // WHEN: the provider answers with an ID token signed by a key its JWKS does not hold
        // THEN: the sign-in fails, no session opens, and no account is created
        await expectForgedTokenRefused(page, executeQuery, provider)
      } finally {
        await provider.close()
      }
    }
  )

  test(
    'API-AUTH-SSO-OIDC-003: with sign-up closed for the provider an unknown identity is refused while an existing account signs in',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema, executeQuery, signUp }) => {
      const provider = await createLocalOidcProvider()
      try {
        // GIVEN: allowSignUp false on the provider, and Inès already holding an
        // account with a verified address, opened before the provider was declared
        await openAccountsBeforeProvider(
          page,
          { startServerWithSchema, signUp, executeQuery, provider },
          [{ ...INES, password: 'Lavande-Quai-42!', verified: true }],
          { allowSignUp: false }
        )

        // WHEN: a colleague with no account signs in through the provider
        const stranger = {
          sub: 'okta|00u1theo',
          email: 'theo.blanc@acme.example',
          name: 'Théo Blanc',
        }
        provider.signInAs(stranger)
        const refused = await signInThroughProvider(page, { providerId: 'okta' })

        // THEN: they are refused and no account is created for them
        expect(refused.path).toBe(SSO_ERROR_PATH)
        expect(await sessionUserOf(page)).toBeNull()
        expect(await accountsWithEmail(executeQuery, stranger.email)).toHaveLength(0)

        // WHEN: Inès, who has an account, signs in through the provider
        provider.signInAs(INES)
        const admitted = await signInThroughProvider(page, { providerId: 'okta' })

        // THEN: she is signed in to her existing account
        expect(admitted.path).toBe(SSO_SUCCESS_PATH)
        expect(await sessionUserOf(page)).toMatchObject({ email: INES.email })
      } finally {
        await provider.close()
      }
    }
  )

  test(
    'API-AUTH-SSO-OIDC-004: an existing account whose address is verified on a domain the provider owns is linked on its first SSO sign-in and never duplicated',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema, executeQuery, signUp }) => {
      const provider = await createLocalOidcProvider()
      try {
        // GIVEN: Inès signed up with a password before SSO existed, on acme.example,
        // and confirmed her address
        const [inesId] = await openAccountsBeforeProvider(
          page,
          { startServerWithSchema, signUp, executeQuery, provider },
          [{ ...INES, password: 'Lavande-Quai-42!', verified: true }]
        )
        const user = { id: inesId ?? '' }

        // WHEN: she signs in through the provider that owns acme.example
        provider.signInAs(INES)
        const landed = await signInThroughProvider(page, { providerId: 'okta' })

        // THEN: the session is her ORIGINAL account, now linked to the provider
        expect(landed.path).toBe(SSO_SUCCESS_PATH)
        expect((await sessionUserOf(page))?.id).toBe(user.id)
        const accounts = await accountsWithEmail(executeQuery, INES.email)
        expect(accounts.map((account) => account.id)).toEqual([user.id])
        expect(await linkedProvidersOf(executeQuery, user.id)).toEqual(['credential', 'okta'])
      } finally {
        await provider.close()
      }
    }
  )

  test(
    'API-AUTH-SSO-OIDC-005: identity providers cannot be registered listed or deleted over HTTP and those endpoints answer 404',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema, createAuthenticatedAdmin }) => {
      const provider = await createLocalOidcProvider()
      try {
        // GIVEN: an app with a config-declared provider, and an admin signed in
        await startServerWithSchema(oidcApp(provider), { env: envFor(provider) })
        // (on a domain no provider owns: acme.example accounts come through Okta)
        await createAuthenticatedAdmin({
          email: 'it.desk@acme-partners.example',
          password: 'Admin-Quai-42!',
        })

        // WHEN: the admin tries to register a provider pointing at another issuer
        const register = await page.request.post('/api/auth/sso/register', {
          data: {
            providerId: 'rogue',
            issuer: 'https://rogue-idp.example',
            domain: 'acme.example',
            oidcConfig: { clientId: 'rogue', clientSecret: 'rogue-secret' },
          },
        })

        // THEN: the registration surface does not exist, and neither do the management routes
        expect(register.status()).toBe(404)
        expect((await page.request.get('/api/auth/sso/providers')).status()).toBe(404)
        const remove = await page.request.post('/api/auth/sso/delete-provider', {
          data: { providerId: 'okta' },
        })
        expect(remove.status()).toBe(404)

        // THEN: the declared provider still signs people in (positive control)
        provider.signInAs(INES)
        await signOutOf(page)
        expect((await signInThroughProvider(page, { providerId: 'okta' })).path).toBe(
          SSO_SUCCESS_PATH
        )
      } finally {
        await provider.close()
      }
    }
  )

  test(
    'API-AUTH-SSO-OIDC-006: an existing account is not linked when the provider does not assert the email is verified',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema, executeQuery, signUp }) => {
      const provider = await createLocalOidcProvider()
      try {
        // GIVEN: Clara holds a verified password account on acme.example, opened
        // before the provider that now owns the domain was declared
        const [claraId] = await openAccountsBeforeProvider(
          page,
          { startServerWithSchema, signUp, executeQuery, provider },
          [{ ...CLARA, verified: true }]
        )

        // WHEN: the provider vouches for her address with email_verified false
        // THEN: the sign-in fails and her account stays unlinked
        await expectUnverifiedEmailNotLinked(page, executeQuery, provider, claraId ?? '')
      } finally {
        await provider.close()
      }
    }
  )

  test(
    'API-AUTH-SSO-OIDC-007: once linked an account stays bound to its subject and the same email under another subject is refused',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      const provider = await createLocalOidcProvider()
      try {
        // GIVEN: Paul signed in through the provider once, under his subject
        await startServerWithSchema(oidcApp(provider), { env: envFor(provider) })

        // WHEN: a token arrives with Paul's email but another subject
        // THEN: it signs nobody in and links nothing
        await expectAccountBoundToFirstSubject(page, executeQuery, provider)
      } finally {
        await provider.close()
      }
    }
  )

  test(
    'API-AUTH-SSO-OIDC-008: a sign-in whose return address is not a path of this app is refused before the provider is contacted',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema }) => {
      const provider = await createLocalOidcProvider()
      try {
        // GIVEN: an app with one OIDC provider
        await startServerWithSchema(oidcApp(provider), { env: envFor(provider) })

        // WHEN: a sign-in asks to return to another site, or to the provider's own origin
        // THEN: it is refused and the provider never sees an authorization request
        await expectForeignCallbackRefused(page, provider)
      } finally {
        await provider.close()
      }
    }
  )

  test(
    'API-AUTH-SSO-OIDC-009: a password sign-up with an address on a domain a provider owns is refused as a closed sign-up is and creates no account',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      const provider = await createLocalOidcProvider()
      try {
        // GIVEN: an app with open sign-up, password sign-in, and Okta owning acme.example
        await startServerWithSchema(oidcApp(provider), { env: envFor(provider) })

        // WHEN: someone signs up with a password as mallory.vance@acme.example, in any letter case
        // THEN: the sign-up is refused as a closed one is, and no account exists;
        // an address on a domain no provider owns still signs up
        await expectPasswordSignUpOnOwnedDomainRefused(page, executeQuery)
      } finally {
        await provider.close()
      }
    }
  )

  test(
    'API-AUTH-SSO-OIDC-010: a signed-in user cannot move their account to an address on a domain a provider owns',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema, executeQuery, signUp }) => {
      const provider = await createLocalOidcProvider()
      try {
        // GIVEN: Yanis, a freelancer signed in with a password on his own domain
        await startServerWithSchema(oidcApp(provider), { env: envFor(provider) })

        // WHEN: he asks to change his address to one on acme.example, which Okta owns
        // THEN: the change is refused and his address stays as it was; a move
        // to another domain is accepted
        await expectEmailChangeOntoOwnedDomainRefused(page, executeQuery, signUp)
      } finally {
        await provider.close()
      }
    }
  )

  test(
    'API-AUTH-SSO-OIDC-011: an existing account whose own address was never verified is not linked on an SSO sign-in even on a domain the provider owns',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema, executeQuery, signUp }) => {
      const provider = await createLocalOidcProvider()
      try {
        // GIVEN: before Okta was declared, someone opened a password account
        // as odile.ferrand@acme.example and never confirmed the address
        const [squatterId] = await openAccountsBeforeProvider(
          page,
          { startServerWithSchema, signUp, executeQuery, provider },
          [{ ...ODILE, password: 'Chardon-Rive-64!', verified: false }]
        )

        // WHEN: Odile signs in through Okta, which vouches for her address
        // THEN: the sign-in fails, no session opens, and the account stays
        // unlinked — it is never handed to whoever opened it first
        await expectUnverifiedLocalAccountNotLinked(page, executeQuery, provider, squatterId ?? '')
      } finally {
        await provider.close()
      }
    }
  )

  test(
    'API-AUTH-SSO-OIDC-012: a sign-in link opened for a new address on a domain a provider owns is refused as a closed sign-up is, opens no session and creates no account',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema, executeQuery, mailpit }) => {
      const provider = await createLocalOidcProvider()
      try {
        // GIVEN: an app with open sign-up, sign-in links, and Okta owning acme.example
        await startServerWithSchema(passwordlessOidcApp(provider), { env: envFor(provider) })

        // WHEN: someone asks for a link as a new address on acme.example, and opens it
        // THEN: the request gets the usual neutral answer and the link is sent,
        // but opening it lands on the error page with the closed sign-up's
        // refusal, no session and no account; an address on a domain no
        // provider owns still joins by link
        await expectMagicLinkSignUpOnOwnedDomainRefused(page, executeQuery, mailpit)
      } finally {
        await provider.close()
      }
    }
  )

  test(
    'API-AUTH-SSO-OIDC-013: a sign-in code entered for a new address on a domain a provider owns is refused as a closed sign-up is and creates no account',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema, executeQuery, mailpit }) => {
      const provider = await createLocalOidcProvider()
      try {
        // GIVEN: an app with open sign-up, sign-in codes, and Okta owning acme.example
        await startServerWithSchema(passwordlessOidcApp(provider), { env: envFor(provider) })

        // WHEN: someone asks for a code as a new address on a subdomain of
        // acme.example, typed with capitals, and enters the right code
        // THEN: the sign-in answers 400 with the closed sign-up's refusal, no
        // session opens and no account exists; an address on a domain no
        // provider owns still joins by code
        await expectEmailOtpSignUpOnOwnedDomainRefused(page, executeQuery, mailpit)
      } finally {
        await provider.close()
      }
    }
  )

  test(
    'API-AUTH-SSO-OIDC-014: an account that already exists on a domain a provider owns keeps signing in by sign-in link and by sign-in code',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema, executeQuery, mailpit }) => {
      const provider = await createLocalOidcProvider()
      try {
        // GIVEN: an app with sign-in links and codes, Okta owning acme.example, and
        // Léa, whose acme.example account her first Okta sign-in opened
        await startServerWithSchema(passwordlessOidcApp(provider), { env: envFor(provider) })

        // WHEN: she signs in by an emailed link, then by an emailed code
        // THEN: each signs her in to that same account; only creating an
        // account on the domain is refused
        await expectExistingOwnedDomainAccountSignsInPasswordless(
          page,
          executeQuery,
          mailpit,
          provider
        )
      } finally {
        await provider.close()
      }
    }
  )

  test(
    'API-AUTH-SSO-OIDC-015: a social sign-in that would create a new account on a domain a provider owns is refused as a closed sign-up is, while an existing account on that domain keeps signing in through it',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      const provider = await createLocalOidcProvider()
      try {
        // GIVEN: Léa opened her acme.example account with Google before Okta was declared
        const lea = {
          sub: '104729563310012345678',
          email: 'lea.girard@acme.example',
          name: 'Léa Girard',
        }
        await startServerWithSchema(googleOnlyApp, { env: googleEnv })
        expect(await signInWithGoogle(page, lea)).toEqual({ path: SSO_SUCCESS_PATH, error: null })
        const [leaAccount] = await accountsWithEmail(executeQuery, lea.email)
        await signOutOf(page)

        // GIVEN: the app now declares Okta owning acme.example, beside Google, sign-up open
        await startServerWithSchema(socialOidcApp(provider), {
          env: { ...envFor(provider), ...googleEnv },
        })

        // WHEN: a new acme.example address returns from Google
        const mallory = {
          sub: '104729563310087654321',
          email: 'mallory.vance@acme.example',
          name: 'Mallory Vance',
        }
        const refused = await signInWithGoogle(page, mallory)

        // THEN: the error page with the closed sign-up's code, no session and no account
        expect(refused).toEqual({ path: SSO_ERROR_PATH, error: 'EMAIL_PASSWORD_SIGN_UP_DISABLED' })
        expect(await sessionUserOf(page)).toBeNull()
        expect(await accountsWithEmail(executeQuery, mallory.email)).toHaveLength(0)

        // THEN: Léa's existing acme.example account still signs in through Google, as the same account
        expect(await signInWithGoogle(page, lea)).toEqual({ path: SSO_SUCCESS_PATH, error: null })
        expect((await sessionUserOf(page))?.email).toBe(lea.email)
        expect(await accountsWithEmail(executeQuery, lea.email)).toEqual([leaAccount])
        await signOutOf(page)

        // THEN (control): an address on a domain no provider owns still joins through Google
        const sam = {
          sub: '104729563310011223344',
          email: 'sam.okafor@freelance.example',
          name: 'Sam Okafor',
        }
        expect(await signInWithGoogle(page, sam)).toEqual({ path: SSO_SUCCESS_PATH, error: null })
        expect(await accountsWithEmail(executeQuery, sam.email)).toHaveLength(1)
        await signOutOf(page)

        // THEN: Okta's own callback is unaffected: a new acme.example identity joins through it
        provider.signInAs(INES)
        expect(await signInThroughProvider(page, { providerId: 'okta' })).toEqual({
          path: SSO_SUCCESS_PATH,
          error: null,
        })
        expect(await accountsWithEmail(executeQuery, INES.email)).toHaveLength(1)
      } finally {
        await provider.close()
      }
    }
  )

  test(
    'API-AUTH-SSO-OIDC-016: a social sign-in never joins an existing account on a domain a provider owns, and a signed-in person cannot add a social sign-in to such an account, while the provider keeps signing her in',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema, executeQuery, signUp, signIn }) => {
      const provider = await createLocalOidcProvider()
      try {
        // GIVEN: Paul opened an acme.example password account, and confirmed his
        // address, before Okta was declared
        const paul = {
          email: 'paul.marchand@acme.example',
          name: 'Paul Marchand',
          password: 'Tilleul-Port-42!',
        }
        await startServerWithSchema(passwordOnlyApp)
        const { user } = await signUp(paul)
        await executeQuery('UPDATE auth."user" SET email_verified = true WHERE id = $1', [user.id])
        await signOutOf(page)

        // GIVEN: the app now declares Okta owning acme.example, with Google beside it
        await startServerWithSchema(socialOidcApp(provider), {
          env: { ...envFor(provider), ...googleEnv },
        })
        const [paulAccount] = await accountsWithEmail(executeQuery, paul.email)
        expect(await linkedProvidersOf(executeQuery, user.id)).toEqual(['credential'])

        // WHEN: a Google identity carrying Paul's verified address returns from Google
        const fromGoogle = {
          sub: '104729563310055566677',
          email: paul.email,
          name: 'Paul Marchand',
        }
        const refused = await signInWithGoogle(page, fromGoogle)

        // THEN: the error page, no session, and Google is not added to Paul's account
        expect(refused.path).toBe(SSO_ERROR_PATH)
        expect(refused.error).not.toBeNull()
        expect(await sessionUserOf(page)).toBeNull()
        expect(await linkedProvidersOf(executeQuery, user.id)).toEqual(['credential'])
        expect(await accountsWithEmail(executeQuery, paul.email)).toEqual([paulAccount])

        // WHEN: Paul, signed in with his password, asks to add Google as a sign-in
        await signIn({ email: paul.email, password: paul.password })
        const link = await page.request.post('/api/auth/link-social', {
          data: {
            provider: 'google',
            callbackURL: SSO_SUCCESS_PATH,
            errorCallbackURL: SSO_ERROR_PATH,
          },
        })
        if (link.status() === 200) {
          const { url } = (await link.json()) as { readonly url: string }
          const state = new URL(url).searchParams.get('state') ?? ''
          await answeringGoogleTokenExchange(fromGoogle, () =>
            page.request.get(
              `/api/auth/callback/google?state=${encodeURIComponent(state)}&code=4%2F0Acme-link-code`,
              { maxRedirects: 0 }
            )
          )
        }

        // THEN: Google is still not one of the account's sign-ins
        expect(await linkedProvidersOf(executeQuery, user.id)).toEqual(['credential'])
        await signOutOf(page)

        // THEN (control): Okta still signs Paul in, linking his account to it
        provider.signInAs({ sub: 'okta|00u1paul', email: paul.email, name: paul.name })
        expect(await signInThroughProvider(page, { providerId: 'okta' })).toEqual({
          path: SSO_SUCCESS_PATH,
          error: null,
        })
        expect((await sessionUserOf(page))?.email).toBe(paul.email)
        expect(await accountsWithEmail(executeQuery, paul.email)).toEqual([paulAccount])
        await signOutOf(page)

        // THEN (control): an address on a domain no provider owns still signs in through Google
        const sam = {
          sub: '104729563310011223344',
          email: 'sam.okafor@freelance.example',
          name: 'Sam Okafor',
        }
        expect(await signInWithGoogle(page, sam)).toEqual({ path: SSO_SUCCESS_PATH, error: null })
        expect(await accountsWithEmail(executeQuery, sam.email)).toHaveLength(1)
      } finally {
        await provider.close()
      }
    }
  )

  test(
    'API-AUTH-SSO-OIDC-REGRESSION: a developer declares an OIDC provider and users sign in through it with forged tokens and runtime registration refused',
    { tag: ['@regression', '@domain:auth'] },
    async ({ page, startServerWithSchema, executeQuery, signUp, signIn, mailpit }) => {
      const provider = await createLocalOidcProvider()
      try {
        // Théo and Clara opened verified password accounts on acme.example before
        // the provider was declared, and someone opened one as Odile without
        // ever confirming it; the app then restarts with the provider.
        const theo = {
          sub: 'okta|00u1theo',
          email: 'theo.blanc@acme.example',
          name: 'Théo Blanc',
          password: 'Cedre-Port-17!',
        }
        const [theoId, claraId, squatterId] = await openAccountsBeforeProvider(
          page,
          { startServerWithSchema, signUp, executeQuery, provider },
          [
            { ...theo, verified: true },
            { ...CLARA, verified: true },
            { ...ODILE, password: 'Chardon-Rive-64!', verified: false },
          ]
        )

        await test.step('API-AUTH-SSO-OIDC-001: first sign-in creates a member account', async () => {
          await expectFirstSignInCreatesMember(page, executeQuery, provider)
          await signOutOf(page)
        })

        await test.step('API-AUTH-SSO-OIDC-002: a forged ID token signs nobody in', async () => {
          await expectForgedTokenRefused(page, executeQuery, provider)
        })

        await test.step('API-AUTH-SSO-OIDC-004: an existing verified acme.example account is linked', async () => {
          provider.signInAs({ sub: theo.sub, email: theo.email, name: theo.name })
          expect((await signInThroughProvider(page, { providerId: 'okta' })).path).toBe(
            SSO_SUCCESS_PATH
          )
          expect((await sessionUserOf(page))?.id).toBe(theoId)
          expect(await accountsWithEmail(executeQuery, theo.email)).toHaveLength(1)
          await signOutOf(page)
        })

        await test.step('API-AUTH-SSO-OIDC-006: an unverified email links nothing', async () => {
          await expectUnverifiedEmailNotLinked(page, executeQuery, provider, claraId ?? '')
        })

        await test.step('API-AUTH-SSO-OIDC-007: an account stays bound to its subject', async () => {
          await expectAccountBoundToFirstSubject(page, executeQuery, provider)
        })

        await test.step('API-AUTH-SSO-OIDC-008: a foreign return address is refused', async () => {
          await expectForeignCallbackRefused(page, provider)
        })

        await test.step('API-AUTH-SSO-OIDC-009: a password sign-up on an owned domain is refused', async () => {
          await expectPasswordSignUpOnOwnedDomainRefused(page, executeQuery)
        })

        await test.step('API-AUTH-SSO-OIDC-010: an address cannot move onto an owned domain', async () => {
          await expectEmailChangeOntoOwnedDomainRefused(page, executeQuery, signUp)
        })

        await test.step('API-AUTH-SSO-OIDC-011: an account whose own address was never verified is not linked', async () => {
          await expectUnverifiedLocalAccountNotLinked(
            page,
            executeQuery,
            provider,
            squatterId ?? ''
          )
        })

        await test.step('API-AUTH-SSO-OIDC-005: runtime provider registration answers 404', async () => {
          const register = await page.request.post('/api/auth/sso/register', {
            data: {
              providerId: 'rogue',
              issuer: 'https://rogue-idp.example',
              domain: 'acme.example',
            },
          })
          expect(register.status()).toBe(404)
        })

        await test.step('API-AUTH-SSO-OIDC-014: an existing acme.example account signs in by link and by code', async () => {
          // Same database, with sign-in links and codes turned on
          await startServerWithSchema(passwordlessOidcApp(provider), { env: envFor(provider) })
          await expectExistingOwnedDomainAccountSignsInPasswordless(
            page,
            executeQuery,
            mailpit,
            provider
          )
        })

        await test.step('API-AUTH-SSO-OIDC-012: a sign-in link cannot open an account on an owned domain', async () => {
          await expectMagicLinkSignUpOnOwnedDomainRefused(page, executeQuery, mailpit)
        })

        await test.step('API-AUTH-SSO-OIDC-013: a sign-in code cannot open an account on an owned domain', async () => {
          await expectEmailOtpSignUpOnOwnedDomainRefused(page, executeQuery, mailpit)
        })

        await test.step('API-AUTH-SSO-OIDC-003: closed sign-up refuses an unknown identity', async () => {
          await startServerWithSchema(oidcApp(provider, { allowSignUp: false }), {
            env: envFor(provider),
          })
          const stranger = {
            sub: 'okta|00u1nadia',
            email: 'nadia.roux@acme.example',
            name: 'Nadia Roux',
          }
          provider.signInAs(stranger)
          expect((await signInThroughProvider(page, { providerId: 'okta' })).path).toBe(
            SSO_ERROR_PATH
          )
          expect(await accountsWithEmail(executeQuery, stranger.email)).toHaveLength(0)
        })

        await test.step('API-AUTH-SSO-OIDC-015: a social sign-in cannot open an account on an owned domain', async () => {
          const lea = {
            sub: '104729563310012345678',
            email: 'lea.girard@acme.example',
            name: 'Léa Girard',
          }
          await startServerWithSchema(googleOnlyApp, { env: googleEnv, freshDatabase: true })
          expect(await signInWithGoogle(page, lea)).toEqual({ path: SSO_SUCCESS_PATH, error: null })
          const [leaAccount] = await accountsWithEmail(executeQuery, lea.email)
          await signOutOf(page)

          await startServerWithSchema(socialOidcApp(provider), {
            env: { ...envFor(provider), ...googleEnv },
          })
          const mallory = {
            sub: '104729563310087654321',
            email: 'mallory.vance@acme.example',
            name: 'Mallory Vance',
          }
          expect(await signInWithGoogle(page, mallory)).toEqual({
            path: SSO_ERROR_PATH,
            error: 'EMAIL_PASSWORD_SIGN_UP_DISABLED',
          })
          expect(await accountsWithEmail(executeQuery, mallory.email)).toHaveLength(0)
          expect(await signInWithGoogle(page, lea)).toEqual({ path: SSO_SUCCESS_PATH, error: null })
          expect(await accountsWithEmail(executeQuery, lea.email)).toEqual([leaAccount])
          await signOutOf(page)
          provider.signInAs(INES)
          expect((await signInThroughProvider(page, { providerId: 'okta' })).path).toBe(
            SSO_SUCCESS_PATH
          )
          await signOutOf(page)
        })

        await test.step('API-AUTH-SSO-OIDC-016: a social sign-in never joins an existing account on an owned domain', async () => {
          const paul = {
            email: 'paul.marchand@acme.example',
            name: 'Paul Marchand',
            password: 'Tilleul-Port-42!',
          }
          await startServerWithSchema(passwordOnlyApp, { freshDatabase: true })
          const { user } = await signUp(paul)
          await executeQuery('UPDATE auth."user" SET email_verified = true WHERE id = $1', [
            user.id,
          ])
          await signOutOf(page)
          await startServerWithSchema(socialOidcApp(provider), {
            env: { ...envFor(provider), ...googleEnv },
          })
          const [paulAccount] = await accountsWithEmail(executeQuery, paul.email)
          const fromGoogle = { sub: '104729563310055566677', email: paul.email, name: paul.name }
          const refused = await signInWithGoogle(page, fromGoogle)
          expect(refused.path).toBe(SSO_ERROR_PATH)
          expect(refused.error).not.toBeNull()
          expect(await sessionUserOf(page)).toBeNull()
          expect(await linkedProvidersOf(executeQuery, user.id)).toEqual(['credential'])

          await signIn({ email: paul.email, password: paul.password })
          const link = await page.request.post('/api/auth/link-social', {
            data: {
              provider: 'google',
              callbackURL: SSO_SUCCESS_PATH,
              errorCallbackURL: SSO_ERROR_PATH,
            },
          })
          if (link.status() === 200) {
            const { url } = (await link.json()) as { readonly url: string }
            const state = new URL(url).searchParams.get('state') ?? ''
            await answeringGoogleTokenExchange(fromGoogle, () =>
              page.request.get(
                `/api/auth/callback/google?state=${encodeURIComponent(state)}&code=4%2F0Acme-link-code`,
                { maxRedirects: 0 }
              )
            )
          }
          expect(await linkedProvidersOf(executeQuery, user.id)).toEqual(['credential'])
          await signOutOf(page)

          provider.signInAs({ sub: 'okta|00u1paul', email: paul.email, name: paul.name })
          expect((await signInThroughProvider(page, { providerId: 'okta' })).path).toBe(
            SSO_SUCCESS_PATH
          )
          expect(await accountsWithEmail(executeQuery, paul.email)).toEqual([paulAccount])
        })
      } finally {
        await provider.close()
      }
    }
  )
})
