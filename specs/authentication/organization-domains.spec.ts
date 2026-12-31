/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { request as playwrightRequest } from '@playwright/test'
import { test, expect } from '@/specs/fixtures'
import { findAutomationRunsByName } from '@/specs/fixtures/automations'
import { extractTokenFromUrl } from '@/specs/fixtures/email'
import {
  buildMcpRequestBody,
  buildMcpRequestHeaders,
  discoverMcpResourceIdentifier,
} from '@/specs/fixtures/mcp'
import { generatePkcePair } from '@/specs/fixtures/oauth'
import { bootRefusal } from '@/specs/fixtures/posture-flags'
import {
  SSO_ERROR_PATH,
  SSO_SUCCESS_PATH,
  accountsWithEmail,
  linkedProvidersOf,
  sessionUserOf,
  signInThroughProvider,
  signOutOf,
} from '@/specs/fixtures/sso'
import { createLocalOidcProvider } from '@/specs/fixtures/sso-oidc-provider'
import { createLocalSamlIdp } from '@/specs/fixtures/sso-saml-idp'
import type { MailpitHelper } from '@/specs/fixtures/email'
import type { OAuthTestHelper } from '@/specs/fixtures/oauth'
import type { ExecuteQueryFn } from '@/specs/fixtures/types'
import type { APIRequestContext, Page } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * E2E specs for domain capture (`auth.domains`)
 *
 * User Story: US-AUTH-ORGANIZATION-DOMAINS
 * Source: docs/user-stories/as-developer/authentication/organization-domains.md
 * Schema: src/domain/models/app/auth/domains.ts
 *
 * The sign-up of a claimed domain keeps no password, its email is a link to
 * choose one, and the role comes with the password chosen through a link
 * mailed to the address.
 *
 * Addresses are built from `mailpit.email()` with their domain replaced, so
 * each test's mail is its own while the domain is the one the claim names.
 */

const CLAIMED_DOMAIN = 'atelier-marceau.example'
const PASSWORD = 'Reliure-Marceau-2026!'
/** The password the person of the claimed domain chooses herself, from the link she is emailed. */
const CHOSEN_PASSWORD = 'Carnet-Elise-Choisi-2026!'

/** Where the workshop's people choose their password: the page drawing the `setNewPassword` form. */
const CHOOSE_PASSWORD_PATH = '/account/choose-password'

/**
 * The workshop's own pages: the sign-up page (`/join`) and the page where a
 * person chooses her password. `choosePasswordPage: false` leaves the second
 * out (API-AUTH-ORG-DOMAINS-008's refusal).
 */
const workshopPages = (lang: string, choosePasswordPage: boolean) => [
  {
    name: 'join',
    path: '/join',
    meta: { lang, title: 'Join the workshop', description: 'Create your workshop account' },
    components: [
      { type: 'text' as const, element: 'h1' as const, content: 'Join the workshop' },
      {
        type: 'form' as const,
        props: { id: 'join-form' },
        action: {
          type: 'auth' as const,
          method: 'signup' as const,
          strategy: 'email' as const,
          onSuccess: { navigate: '/' },
        },
      },
    ],
  },
  ...(choosePasswordPage
    ? [
        {
          name: 'choose-password',
          path: CHOOSE_PASSWORD_PATH,
          meta: { lang, title: 'Choose your password', description: 'Set your password' },
          components: [
            { type: 'text' as const, element: 'h1' as const, content: 'Choose your password' },
            {
              type: 'form' as const,
              props: { id: 'choose-password-form' },
              action: {
                type: 'auth' as const,
                method: 'setNewPassword' as const,
                strategy: 'email' as const,
              },
            },
          ],
        },
      ]
    : []),
]

/** A workshop's order book, closed to sign-up, claiming its domain for contributors. */
const capturingApp = (
  options: {
    readonly role?: string
    readonly requireEmailVerification?: boolean
    readonly choosePasswordPage?: boolean
  } = {}
) =>
  ({
    name: 'atelier-orders',
    pages: workshopPages('en-GB', options.choosePasswordPage ?? true),
    auth: {
      // Stated, not left to the default: the E2E harness opens sign-up on a
      // config that leaves `allowSignUp` out (specs/fixtures/auth-policy.ts).
      allowSignUp: false,
      strategies: [
        {
          type: 'emailAndPassword',
          ...(options.requireEmailVerification === true ? { requireEmailVerification: true } : {}),
        },
      ],
      roles: [{ name: 'contributor', level: 30 }],
      domains: [{ domain: CLAIMED_DOMAIN, role: options.role ?? 'contributor' }],
    },
    tables: [
      {
        name: 'orders',
        fields: [{ name: 'reference', type: 'single-line-text' }],
        permissions: { read: ['contributor', 'admin'] },
      },
    ],
  }) as const

/** The workshop's administrator, created at boot. */
const OPERATOR = {
  name: 'Adèle Robert',
  email: 'adele.robert@bureau-marceau.example',
  password: 'Mimosa-Rive-63!',
} as const

/** The subject of the sign-in link email, so the link is read from the right email. */
const LINK_SUBJECT = 'Your Atelier Marceau sign-in link'

/** The order book claiming its domain, whose people may also sign in with a mailed link. */
const linkSigningApp = () => {
  const app = capturingApp()
  return {
    ...app,
    auth: {
      ...app.auth,
      strategies: [...app.auth.strategies, { type: 'magicLink' }],
      emailTemplates: {
        magicLink: { subject: LINK_SUBJECT, text: 'Open this link to sign in: $url' },
      },
    },
  } as const
}

/** Sign in as `email` through the sign-in link mailed to it, on `request`'s cookie jar. */
const signInByMailedLink = async (
  request: APIRequestContext,
  mailpit: MailpitHelper,
  email: string
): Promise<void> => {
  const sent = await request.post('/api/auth/sign-in/magic-link', { data: { email } })
  expect(sent.status()).toBe(200)
  const mail = await mailpit.waitForEmail(
    (e) => e.To[0]?.Address === email && e.Subject === LINK_SUBJECT
  )
  const href = (mail.HTML || mail.Text)
    .match(/https?:\/\/[^\s"'<>]*\/magic-link\/verify\?[^\s"'<>]+/)?.[0]
    ?.replaceAll('&amp;', '&')
  expect(href, 'the email carries a sign-in link').toBeDefined()
  const url = new URL(href!)
  await request.get(`${url.pathname}${url.search}`, { maxRedirects: 0 })
  expect((await sessionEmail(request))?.toLowerCase()).toBe(email.toLowerCase())
}

/** A unique address of `domain` whose mail lands in this test's Mailpit view. */
const addressAt = (mailpit: MailpitHelper, localPart: string, domain: string): string =>
  mailpit.email(localPart).replace(/@[^@]+$/, `@${domain}`)

/** Sign up with a password through the public route; returns the answer's status and body. */
const signUpWithPassword = async (
  request: APIRequestContext,
  email: string,
  name: string
): Promise<{ readonly status: number; readonly body: Record<string, unknown> }> => {
  const response = await request.post('/api/auth/sign-up/email', {
    data: { name, email, password: PASSWORD },
  })
  const body = (await response.json().catch(() => ({}))) as Record<string, unknown>
  return { status: response.status(), body }
}

/** The role stored on `email`'s account, or `undefined` when no account exists. */
const storedRole = async (
  executeQuery: ExecuteQueryFn,
  email: string
): Promise<string | null | undefined> => {
  const result = await executeQuery('SELECT role FROM auth."user" WHERE lower(email) = lower($1)', [
    email,
  ])
  const rows = result.rows as ReadonlyArray<{ readonly role: string | null }>
  return rows.length === 0 ? undefined : rows[0]!.role
}

/** The current session's account email, or `null` when no session is open. */
const sessionEmail = async (request: APIRequestContext): Promise<string | null> => {
  const session = await request.get('/api/auth/get-session')
  const body = session.status() === 200 ? await session.json() : null
  return (body?.user?.email as string | undefined) ?? null
}

/** Sign in with the password and expect a session for `email`. */
const expectSignedInAs = async (
  request: APIRequestContext,
  email: string,
  password: string = PASSWORD
): Promise<void> => {
  const signedIn = await request.post('/api/auth/sign-in/email', { data: { email, password } })
  expect(signedIn.status()).toBe(200)
  expect((await sessionEmail(request))?.toLowerCase()).toBe(email.toLowerCase())
}

/** The token of a link to choose a password (`/reset-password/<token>`) in an email body, if any. */
const choosePasswordToken = (body: string): string | null =>
  /\/reset-password\//.test(body) ? extractTokenFromUrl(body, 'token') : null

/**
 * Choose `password` through the email to `email` that carries a link to choose
 * one, skipping every email to that address already in `seen` or carrying no
 * such link; marks the emails it reads.
 */
const choosePasswordFromMail = async (
  request: APIRequestContext,
  mailpit: MailpitHelper,
  choice: { readonly email: string; readonly password: string; readonly seen?: Set<string> }
): Promise<void> => {
  const seen = choice.seen ?? new Set<string>()
  const firstWithLink = async (attempt: number): Promise<string | null> => {
    const mail = await mailpit.waitForEmail(
      (e) => e.To[0]?.Address === choice.email && !seen.has(e.ID)
    )
    seen.add(mail.ID)
    const token = choosePasswordToken(mail.HTML || mail.Text)
    return token !== null || attempt >= 3 ? token : firstWithLink(attempt + 1)
  }
  const token = await firstWithLink(1)
  expect(token, 'an email to the address carries a link to choose a password').not.toBeNull()
  const chosen = await request.post('/api/auth/reset-password', {
    data: { token, newPassword: choice.password },
  })
  expect(chosen.status()).toBe(200)
}

/** Whether a password sign-in of `email` opens a session; leaves the jar signed out. */
const passwordOpensSession = async (
  request: APIRequestContext,
  email: string,
  password: string
): Promise<boolean> => {
  const attempt = await request.post('/api/auth/sign-in/email', { data: { email, password } })
  const opened = attempt.ok() && (await sessionEmail(request)) !== null
  await request.post('/api/auth/sign-out')
  return opened
}

/** The status a sign-up answered without a session shows: check the inbox (API-AUTH-ORG-DOMAINS-009). */
const CHECK_EMAIL_EN = 'Check your email. We sent you a link to finish creating your account.'
const CHECK_EMAIL_FR =
  'Consultez vos e-mails : un lien pour terminer la création de votre compte vous a été envoyé.'

/** Sign up on the workshop's `/join` page with `email`, as a visitor does. */
const signUpOnPage = async (page: Page, email: string): Promise<void> => {
  await page.goto('/join')
  await page.locator('#join-form input[type="email"]').fill(email)
  // An address of the claimed domain is asked no password (API-AUTH-ORG-DOMAINS-011).
  const password = page.locator('#join-form input[type="password"]')
  if (email.endsWith(`@${CLAIMED_DOMAIN}`)) await expect(password).toBeHidden()
  else await password.fill(PASSWORD)
  await page.locator('#join-form button[type="submit"]').click()
}

/** The link to choose a password in the email sent to `email`, as a path on this server. */
const choosePasswordLinkSentTo = async (mailpit: MailpitHelper, email: string): Promise<string> => {
  // A listed message carries no body: wait on the address, then read the link
  const mail = await mailpit.waitForEmail((e) => e.To[0]?.Address === email)
  const href = (mail.HTML || mail.Text)
    .match(/https?:\/\/[^\s"'<>]*\/reset-password\/[^\s"'<>]*/)?.[0]
    ?.replaceAll('&amp;', '&')
  expect(href, 'the email carries a link to choose a password').toBeDefined()
  // The path and query exactly as written: the host is the one the server was configured with
  const url = new URL(href!)
  return `${url.pathname}${url.search}`
}

/** Every address that is not in the claimed domain, though it looks close to it. */
const LOOK_ALIKE_DOMAINS = [
  `paris.${CLAIMED_DOMAIN}`,
  `${CLAIMED_DOMAIN}.example.net`,
  `not${CLAIMED_DOMAIN}`,
] as const

test.describe('US-AUTH-ORGANIZATION-DOMAINS: Domain Capture', () => {
  test(
    'API-AUTH-ORG-DOMAINS-001: with sign-up closed, a person of a claimed domain signs up, chooses her password from the link she is emailed, and signs in with it holding the claim role and its access',
    { tag: ['@spec', '@domain:auth'] },
    async ({ request, startServerWithSchema, executeQuery, mailpit }) => {
      // GIVEN: the workshop's order book, closed to sign-up, claiming its
      // domain for contributors, with an order only contributors may read
      await startServerWithSchema(capturingApp())
      await executeQuery(`INSERT INTO orders (reference) VALUES ('CMD-2026-0412')`)
      const elise = addressAt(mailpit, 'elise', CLAIMED_DOMAIN)

      // WHEN: Élise, a new colleague, signs up with her work address
      const signedUp = await signUpWithPassword(request, elise, 'Élise Marceau')

      // THEN: the sign-up is accepted, her account exists, and it holds no role yet
      expect(signedUp.status).toBe(200)
      expect(await storedRole(executeQuery, elise)).toBeNull()

      // WHEN: she chooses her password from the email she received, and signs in with it
      await choosePasswordFromMail(request, mailpit, { email: elise, password: CHOSEN_PASSWORD })
      await expectSignedInAs(request, elise, CHOSEN_PASSWORD)

      // THEN: her account holds the claim's role, not the default one
      expect(await storedRole(executeQuery, elise)).toBe('contributor')

      // AND: she reads what contributors may read
      const orders = await request.get('/api/tables/orders/records')
      expect(orders.status()).toBe(200)
      expect(JSON.stringify(await orders.json())).toContain('CMD-2026-0412')
    }
  )

  test(
    'API-AUTH-ORG-DOMAINS-002: the password sent with a claimed domain sign-up is never kept: the sign-up opens no session, and that password signs in neither before nor after the address is confirmed, even when the strategy does not require confirmation',
    { tag: ['@spec', '@domain:auth'] },
    async ({ request, startServerWithSchema, executeQuery, mailpit }) => {
      // GIVEN: a claim on an app whose password strategy does NOT require
      // confirmation of the address
      await startServerWithSchema(capturingApp({ requireEmailVerification: false }))
      await executeQuery(`INSERT INTO orders (reference) VALUES ('CMD-2026-0412')`)
      const elise = addressAt(mailpit, 'elise', CLAIMED_DOMAIN)

      // WHEN: a sign-up is sent for her address with a password
      const signedUp = await signUpWithPassword(request, elise, 'Élise Marceau')

      // THEN: it is accepted, but opens no session and hands out no token
      expect(signedUp.status).toBe(200)
      expect(signedUp.body['token'] ?? null).toBeNull()
      expect(await sessionEmail(request)).toBeNull()

      // AND: the password it carried opens nothing, and nothing contributors read is reachable
      expect(await passwordOpensSession(request, elise, PASSWORD)).toBe(false)
      expect((await request.get('/api/tables/orders/records')).ok()).toBe(false)

      // WHEN: the real Élise follows the link she was emailed and chooses a password
      await choosePasswordFromMail(request, mailpit, { email: elise, password: CHOSEN_PASSWORD })

      // THEN: the sign-up's password still opens nothing
      expect(await passwordOpensSession(request, elise, PASSWORD)).toBe(false)

      // CONTROL: the password she chose opens her session
      await expectSignedInAs(request, elise, CHOSEN_PASSWORD)
    }
  )

  test(
    'API-AUTH-ORG-DOMAINS-003: an address of any other domain, however close to the claimed one, is refused as a closed sign-up is and creates no account',
    { tag: ['@spec', '@domain:auth'] },
    async ({ request, startServerWithSchema, executeQuery, mailpit }) => {
      // GIVEN: the order book, closed to sign-up, claiming atelier-marceau.example
      await startServerWithSchema(capturingApp())

      for (const domain of LOOK_ALIKE_DOMAINS) {
        // WHEN: someone signs up with an address of a domain that only looks close
        const address = addressAt(mailpit, 'visitor', domain)
        const attempt = await signUpWithPassword(request, address, 'Visiteur')

        // THEN: it is refused as a closed sign-up is, and no account is created
        expect(attempt.status, domain).toBe(400)
        expect(await storedRole(executeQuery, address), domain).toBeUndefined()
      }

      // CONTROL: the claimed domain written in capitals is the same domain
      const capitals = addressAt(mailpit, 'bastien', CLAIMED_DOMAIN.toUpperCase())
      const accepted = await signUpWithPassword(request, capitals, 'Bastien Leroy')
      expect(accepted.status).toBe(200)
      expect(await storedRole(executeQuery, capitals)).toBeDefined()
    }
  )

  test(
    'API-AUTH-ORG-DOMAINS-004: accounts that exist when a domain is claimed keep the role they had',
    { tag: ['@spec', '@domain:auth'] },
    async ({ request, startServerWithSchema, executeQuery, mailpit, signUp }) => {
      // GIVEN: the order book before any claim, open to sign-up then, where
      // Camille of the same domain signed up and was given the viewer role
      const { domains: _domains, ...authWithoutClaim } = capturingApp().auth
      await startServerWithSchema({
        ...capturingApp(),
        auth: { ...authWithoutClaim, allowSignUp: true },
      })
      const camille = addressAt(mailpit, 'camille', CLAIMED_DOMAIN)
      const account = await signUp({ name: 'Camille Durand', email: camille, password: PASSWORD })
      await executeQuery(
        `UPDATE auth."user" SET role = 'viewer', email_verified = true WHERE id = $1`,
        [account.user.id]
      )
      await request.post('/api/auth/sign-out')

      // WHEN: the operator claims the domain and the app restarts on the same database
      await startServerWithSchema(capturingApp())

      // AND: Camille signs in again
      await expectSignedInAs(request, camille)

      // THEN: she keeps the role she had
      expect(await storedRole(executeQuery, camille)).toBe('viewer')

      // CONTROL: a newcomer of the same domain may sign up while sign-up is
      // closed, so the claim is read on this server
      const elise = addressAt(mailpit, 'elise', CLAIMED_DOMAIN)
      expect((await signUpWithPassword(request, elise, 'Élise Marceau')).status).toBe(200)
      expect(await storedRole(executeQuery, elise)).toBeDefined()
    }
  )

  test(
    'API-AUTH-ORG-DOMAINS-005: a claim naming an administrator role or a role the app does not have refuses to start and names the role',
    { tag: ['@spec', '@domain:auth'] },
    async ({ startServerWithSchema }) => {
      for (const role of ['admin', 'operator', 'bookkeeper']) {
        // GIVEN: an operator whose claim would hand that role to the whole domain
        // WHEN: the server starts
        const refusal = await bootRefusal(
          startServerWithSchema(capturingApp({ role }), { mode: 'spawn' })
        )

        // THEN: it refuses, naming the role and the domain
        expect(refusal, `a claim granting "${role}" should refuse to start`).toBeDefined()
        expect(refusal).toContain(role)
        expect(refusal).toContain(CLAIMED_DOMAIN)
      }

      // CONTROL: the declared contributor role starts
      const valid = await bootRefusal(
        startServerWithSchema(capturingApp({ role: 'contributor' }), { mode: 'spawn' })
      )
      expect(valid).toBeUndefined()
    }
  )

  test(
    'API-AUTH-ORG-DOMAINS-006: someone who signs up with a colleague address never holds the account her email gives a role: a verification link grants no role, and once she chooses her password his sessions end and his password opens nothing',
    { tag: ['@spec', '@domain:auth'] },
    async ({ request, playwright, startServerWithSchema, executeQuery, mailpit }) => {
      // GIVEN: the order book, claiming its domain for contributors, whose
      // password strategy signs a person in when she confirms her address
      await startServerWithSchema(capturingApp())
      await executeQuery(`INSERT INTO orders (reference) VALUES ('CMD-2026-0412')`)
      const elise = addressAt(mailpit, 'elise', CLAIMED_DOMAIN)
      const seen = new Set<string>()

      // AND: Xavier, who is not Élise, signs up with her address and a
      // password of his own, from a browser of his own
      const origin = new URL((await request.get('/api/auth/get-session')).url()).origin
      const xavier = await playwright.request.newContext({ baseURL: origin })
      expect((await signUpWithPassword(xavier, elise, 'Élise Marceau')).status).toBe(200)

      // WHEN: he has a verification link sent to her, and she follows it
      const resent = await xavier.post('/api/auth/send-verification-email', {
        data: { email: elise },
      })
      expect(resent.status()).toBeLessThan(500)
      const verification = await mailpit
        .waitForEmail((e) => e.To[0]?.Address === elise && /verif|confirm/i.test(e.Subject), {
          timeout: 5000,
        })
        .catch(() => undefined)
      if (verification !== undefined) {
        seen.add(verification.ID)
        const token = extractTokenFromUrl(verification.HTML || verification.Text, 'token')
        if (token !== null) await request.get(`/api/auth/verify-email?token=${token}`)
      }

      // THEN: a verification link alone gives the account no role, and his
      // password opens nothing
      expect(await storedRole(executeQuery, elise)).toBeNull()
      expect(await passwordOpensSession(xavier, elise, PASSWORD)).toBe(false)

      // WHEN: Élise chooses her password from the link to choose one
      await request.post('/api/auth/sign-out')
      await choosePasswordFromMail(request, mailpit, {
        email: elise,
        password: CHOSEN_PASSWORD,
        seen,
      })

      // THEN: the account holds the claim's role, and only her password opens it
      expect(await storedRole(executeQuery, elise)).toBe('contributor')
      expect(await passwordOpensSession(xavier, elise, PASSWORD)).toBe(false)
      expect((await xavier.get('/api/tables/orders/records')).ok()).toBe(false)
      expect(await sessionEmail(xavier)).toBeNull()

      // AND: no session of the account survives except one she opens now
      const live = await executeQuery(
        'SELECT count(*)::int AS n FROM auth."session" s JOIN auth."user" u ON u.id = s.user_id WHERE lower(u.email) = lower($1)',
        [elise]
      )
      expect((live.rows[0] as { readonly n: number }).n).toBe(0)
      await expectSignedInAs(request, elise, CHOSEN_PASSWORD)
      await xavier.dispose()
    }
  )

  test(
    'API-AUTH-ORG-DOMAINS-007: an administrator impersonating a confirmed account of a claimed domain that holds no role leaves it without one, and its own next sign-in by a mailed link gives it the claim role',
    { tag: ['@spec', '@domain:auth'] },
    async ({ request, playwright, startServerWithSchema, executeQuery, mailpit }) => {
      // GIVEN: the order book claiming its domain for contributors, with
      // sign-in links and an administrator
      await startServerWithSchema(linkSigningApp(), { adminBootstrap: OPERATOR })
      const elise = addressAt(mailpit, 'elise', CLAIMED_DOMAIN)
      expect((await signUpWithPassword(request, elise, 'Élise Marceau')).status).toBe(200)

      // AND: her address is confirmed, but the claim's role was never granted
      await executeQuery(
        'UPDATE auth."user" SET email_verified = true, role = NULL WHERE lower(email) = lower($1)',
        [elise]
      )
      const account = await executeQuery(
        'SELECT id FROM auth."user" WHERE lower(email) = lower($1)',
        [elise]
      )
      const userId = (account.rows[0] as { readonly id: string }).id

      // WHEN: the administrator, from her own browser, impersonates Élise
      const origin = new URL((await request.get('/api/auth/get-session')).url()).origin
      const adele = await playwright.request.newContext({ baseURL: origin })
      await expectSignedInAs(adele, OPERATOR.email, OPERATOR.password)
      const impersonated = await adele.post('/api/auth/admin/impersonate-user', {
        data: { userId },
      })
      expect(impersonated.status()).toBe(200)
      expect((await sessionEmail(adele))?.toLowerCase()).toBe(elise.toLowerCase())

      // THEN: the account still holds no role
      expect(await storedRole(executeQuery, elise)).toBeNull()

      // WHEN: Élise herself signs in with a link mailed to her address
      await signInByMailedLink(request, mailpit, elise)

      // THEN: her account holds the claim's role
      expect(await storedRole(executeQuery, elise)).toBe('contributor')
      await adele.dispose()
    }
  )

  test(
    'API-AUTH-ORG-DOMAINS-008: the link a claimed-domain sign-up is mailed, followed exactly as mailed, opens the app page where she chooses her password, and she then signs in holding the claim role; a claim on an app with no such page refuses to start',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema, executeQuery, mailpit }) => {
      // GIVEN: the order book claiming its domain, whose page choosing a
      // password sits at /account/choose-password
      await startServerWithSchema(capturingApp())
      const elise = addressAt(mailpit, 'elise', CLAIMED_DOMAIN)

      // WHEN: Élise signs up with her work address
      expect((await signUpWithPassword(page.request, elise, 'Élise Marceau')).status).toBe(200)

      // AND: she opens the link of the email she receives, exactly as it is written
      const link = await choosePasswordLinkSentTo(mailpit, elise)
      const opened = await page.request.get(link, { maxRedirects: 0 })

      // THEN: the link sends her to the app's own page, with its token, and
      // never to the authentication error page
      expect(opened.status()).toBe(302)
      const landing = new URL(opened.headers()['location'] ?? '', 'http://landing.invalid')
      expect(landing.pathname).not.toContain('/error')
      expect(landing.searchParams.get('error')).toBeNull()
      expect(landing.pathname).toBe(CHOOSE_PASSWORD_PATH)
      expect(landing.searchParams.get('token')).toBeTruthy()

      // WHEN: she chooses her password on that page
      await page.goto(`${landing.pathname}${landing.search}`)
      await expect(page.getByRole('heading', { name: 'Choose your password' })).toBeVisible()
      const passwords = page.locator('#choose-password-form input[type="password"]')
      for (const input of await passwords.all()) await input.fill(CHOSEN_PASSWORD)
      await page.locator('#choose-password-form button[type="submit"]').click()

      // THEN: her account holds the claim's role, and her chosen password signs her in
      await expect.poll(() => storedRole(executeQuery, elise)).toBe('contributor')
      await page.context().clearCookies()
      await expectSignedInAs(page.request, elise, CHOSEN_PASSWORD)

      // WHEN: the same claim is declared on an app with no page choosing a password
      const refusal = await bootRefusal(
        startServerWithSchema(capturingApp({ choosePasswordPage: false }), { mode: 'spawn' })
      )

      // THEN: it refuses to start, naming the claimed domain and the missing form
      expect(refusal, 'a claim with nowhere to choose a password should refuse').toBeDefined()
      expect(refusal).toContain(CLAIMED_DOMAIN)
      expect(refusal).toContain('setNewPassword')
    }
  )

  test(
    'API-AUTH-ORG-DOMAINS-009: after a sign-up answered without a session, the sign-up page says to check the inbox in a status message, the same words whether or not the address already had an account, and an ordinary sign-up awaiting its confirmation shows the same message',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema, mailpit }) => {
      // GIVEN: the order book claiming its domain, and its sign-up page
      await startServerWithSchema(capturingApp())
      const elise = addressAt(mailpit, 'elise', CLAIMED_DOMAIN)

      // WHEN: Élise signs up on the page with her work address
      await signUpOnPage(page, elise)

      // THEN: the page stays where it is and tells her, in a status message, to check her email
      await expect(page.getByRole('status').filter({ hasText: CHECK_EMAIL_EN })).toHaveText(
        CHECK_EMAIL_EN
      )
      expect(new URL(page.url()).pathname).toBe('/join')

      // WHEN: someone signs up again with the address that now has an account
      await page.context().clearCookies()
      await signUpOnPage(page, elise)

      // THEN: the page says exactly the same, so it reveals nothing about the address
      await expect(page.getByRole('status').filter({ hasText: CHECK_EMAIL_EN })).toHaveText(
        CHECK_EMAIL_EN
      )
      expect(new URL(page.url()).pathname).toBe('/join')
      await expect(page.getByRole('alert')).toHaveCount(0)

      // GIVEN: an ordinary app, open to sign-up, whose addresses must be confirmed first
      const { domains: _domains, ...authWithoutClaim } = capturingApp().auth
      await startServerWithSchema(
        {
          ...capturingApp(),
          auth: {
            ...authWithoutClaim,
            allowSignUp: true,
            strategies: [{ type: 'emailAndPassword', requireEmailVerification: true }],
          },
        },
        { freshDatabase: true }
      )

      // WHEN: a visitor of any domain signs up on the page
      await page.context().clearCookies()
      await signUpOnPage(page, mailpit.email('noor.haddad'))

      // THEN: she reads the same message, and stays on the page
      await expect(page.getByRole('status').filter({ hasText: CHECK_EMAIL_EN })).toHaveText(
        CHECK_EMAIL_EN
      )
      expect(new URL(page.url()).pathname).toBe('/join')
    }
  )

  test(
    'API-AUTH-ORG-DOMAINS-010: the email of a claimed-domain sign-up asks her to choose a password, never to reset one, in the app language, and an app overrides it with emailTemplates.choosePassword while its resetPassword template stays for resets',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema, mailpit }) => {
      // GIVEN: the order book claiming its domain, in English
      await startServerWithSchema(capturingApp())
      const elise = addressAt(mailpit, 'elise', CLAIMED_DOMAIN)

      // WHEN: Élise signs up
      expect((await signUpWithPassword(page.request, elise, 'Élise Marceau')).status).toBe(200)

      // THEN: her email invites her to choose a password, with a button saying so
      const english = await mailpit.waitForEmail((e) => e.To[0]?.Address === elise)
      expect(english.Subject).toBe('Choose your atelier-orders password')
      expect(english.Text).toContain(
        'Your atelier-orders account is ready. Choose a password to sign in.'
      )
      expect(english.HTML).toContain('Choose my password')
      expect(english.Text).toContain(
        'If you did not sign up for atelier-orders, you can ignore this email.'
      )
      // The words only: the link itself rides Better Auth's /reset-password/ road
      const englishWords = english.Text.replace(/https?:\/\/\S+/g, '')
      expect(`${english.Subject} ${englishWords}`).not.toMatch(/reset/i)

      // GIVEN: the same order book written in French first
      await startServerWithSchema(
        {
          ...capturingApp(),
          pages: workshopPages('fr-FR', true),
          languages: {
            default: 'fr',
            supported: [
              { code: 'fr', locale: 'fr-FR', label: 'Français', direction: 'ltr' as const },
              { code: 'en', locale: 'en-GB', label: 'English', direction: 'ltr' as const },
            ],
          },
        },
        { freshDatabase: true }
      )
      const camille = addressAt(mailpit, 'camille', CLAIMED_DOMAIN)

      // WHEN: Camille signs up on the French sign-up page
      await signUpOnPage(page, camille)

      // THEN: the page tells her in French to check her email
      await expect(page.getByRole('status').filter({ hasText: CHECK_EMAIL_FR })).toHaveText(
        CHECK_EMAIL_FR
      )

      // AND: her email is French and invites her to choose a password
      const french = await mailpit.waitForEmail((e) => e.To[0]?.Address === camille)
      expect(french.Subject).toBe('Choisissez votre mot de passe atelier-orders')
      expect(french.Text).toContain(
        'Votre compte atelier-orders est prêt. Choisissez un mot de passe pour vous connecter.'
      )
      expect(french.HTML).toContain('Choisir mon mot de passe')
      expect(french.Text).toContain(
        'Si vous n’avez pas créé de compte sur atelier-orders, ignorez cet e-mail.'
      )
      expect(`${french.Subject} ${french.Text}`).not.toMatch(/réinitialis/i)

      // GIVEN: the order book overriding both the reset email and the claim email
      const app = capturingApp()
      await startServerWithSchema(
        {
          ...app,
          auth: {
            ...app.auth,
            emailTemplates: {
              resetPassword: {
                subject: 'Atelier Marceau: reset your password',
                text: 'Reset: $url',
              },
              choosePassword: {
                subject: 'Welcome to Atelier Marceau, $name',
                text: 'Your workshop account is ready. Choose your password here: $url',
              },
            },
          },
        },
        { freshDatabase: true }
      )
      const ines = addressAt(mailpit, 'ines', CLAIMED_DOMAIN)

      // WHEN: Inès signs up
      expect((await signUpWithPassword(page.request, ines, 'Inès Moreau')).status).toBe(200)

      // THEN: her email is the app's choosePassword template, carrying the link
      const custom = await mailpit.waitForEmail((e) => e.To[0]?.Address === ines)
      expect(custom.Subject).toBe('Welcome to Atelier Marceau, Inès Moreau')
      expect(custom.Text).toContain('Your workshop account is ready. Choose your password here:')
      expect(custom.Text).toMatch(/\/reset-password\//)
    }
  )

  test(
    'API-AUTH-ORG-DOMAINS-011: the sign-up page asks no password of an address of a claimed domain, saying instead that she chooses it from the link she is emailed, in the page language and at 320 pixels wide, and asks it again of any other address',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema, mailpit }) => {
      // GIVEN: the order book claiming its domain, open to sign-up for other addresses too
      await startServerWithSchema({
        ...capturingApp(),
        auth: { ...capturingApp().auth, allowSignUp: true },
      })
      await page.setViewportSize({ width: 320, height: 640 })
      await page.goto('/join')
      const email = page.locator('#join-form input[type="email"]')
      const password = page.locator('#join-form input[type="password"]')
      await expect(password).toBeVisible()

      // WHEN: Élise types her work address
      const elise = addressAt(mailpit, 'elise-ask', CLAIMED_DOMAIN)
      await email.fill(elise)

      // THEN: the page asks her no password, and says why, the sentence describing her address field
      await expect(password).toBeHidden()
      const hint = `Addresses at ${CLAIMED_DOMAIN} choose their password from the link we email them.`
      await expect(page.getByText(hint)).toBeVisible()
      await expect(email).toHaveAccessibleDescription(new RegExp(hint.replaceAll('.', '\\.')))
      await expect(email).toBeFocused()
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
        320
      )

      // WHEN: she sends the form
      await page.locator('#join-form button[type="submit"]').click()

      // THEN: the page tells her to check her email, as for every sign-up answered without a session
      await expect(page.getByRole('status').filter({ hasText: CHECK_EMAIL_EN })).toHaveText(
        CHECK_EMAIL_EN
      )

      // AND: the link she is emailed is the one where she chooses her password
      expect(await choosePasswordLinkSentTo(mailpit, elise)).toMatch(/\/reset-password\//)

      // WHEN: a visitor types an address of another domain
      await page.goto('/join')
      await email.fill(mailpit.email('noor.haddad'))

      // THEN: the password is asked again, and the sentence is gone
      await expect(password).toBeVisible()
      await expect(page.getByText(hint)).toHaveCount(0)

      // GIVEN: the same order book written in French
      await startServerWithSchema(
        {
          ...capturingApp(),
          auth: { ...capturingApp().auth, allowSignUp: true },
          pages: workshopPages('fr-FR', true),
          languages: {
            default: 'fr',
            supported: [
              { code: 'fr', locale: 'fr-FR', label: 'Français', direction: 'ltr' as const },
            ],
          },
        },
        { freshDatabase: true }
      )

      // WHEN: Camille types her work address on the French page
      await page.goto('/join')
      await email.fill(addressAt(mailpit, 'camille-ask', CLAIMED_DOMAIN))

      // THEN: the sentence is French, and no password is asked
      await expect(password).toBeHidden()
      await expect(
        page.getByText(
          `Les adresses ${CLAIMED_DOMAIN} choisissent leur mot de passe depuis le lien reçu par e-mail.`
        )
      ).toBeVisible()
    }
  )

  test(
    'API-AUTH-ORG-DOMAINS-REGRESSION: a claimed domain opens sign-up to its own people only, and never re-roles an existing account',
    { tag: ['@regression', '@domain:auth'] },
    async ({
      page,
      browser,
      request,
      playwright,
      startServerWithSchema,
      executeQuery,
      mailpit,
      signUp,
      oauthClient,
    }) => {
      await test.step('API-AUTH-ORG-DOMAINS-005: an administrator or undeclared role refuses to start', async () => {
        for (const role of ['admin', 'bookkeeper']) {
          const refusal = await bootRefusal(
            startServerWithSchema(capturingApp({ role }), { mode: 'spawn' })
          )
          expect(refusal, role).toBeDefined()
          expect(refusal).toContain(role)
        }
      })

      await test.step('API-AUTH-ORG-DOMAINS-008: a claim on an app with no page choosing a password refuses to start', async () => {
        const refusal = await bootRefusal(
          startServerWithSchema(capturingApp({ choosePasswordPage: false }), { mode: 'spawn' })
        )
        expect(refusal).toBeDefined()
        expect(refusal).toContain(CLAIMED_DOMAIN)
        expect(refusal).toContain('setNewPassword')
      })

      await test.step('API-AUTH-ORG-DOMAINS-004: an account that exists before the claim keeps its role', async () => {
        const { domains: _domains, ...authWithoutClaim } = capturingApp().auth
        await startServerWithSchema({
          ...capturingApp(),
          auth: { ...authWithoutClaim, allowSignUp: true },
        })
        const camille = addressAt(mailpit, 'camille', CLAIMED_DOMAIN)
        const account = await signUp({ name: 'Camille Durand', email: camille, password: PASSWORD })
        await executeQuery(
          `UPDATE auth."user" SET role = 'viewer', email_verified = true WHERE id = $1`,
          [account.user.id]
        )
        await request.post('/api/auth/sign-out')
        // The restart on the same database is the subject of this step
        await startServerWithSchema(capturingApp())
        await expectSignedInAs(request, camille)
        expect(await storedRole(executeQuery, camille)).toBe('viewer')
        await request.post('/api/auth/sign-out')
      })

      await test.step('API-AUTH-ORG-DOMAINS-003: a look-alike domain is refused', async () => {
        for (const domain of LOOK_ALIKE_DOMAINS) {
          const address = addressAt(mailpit, 'visitor', domain)
          expect((await signUpWithPassword(request, address, 'Visiteur')).status, domain).toBe(400)
          expect(await storedRole(executeQuery, address), domain).toBeUndefined()
        }
      })

      // The same claimed boot serves -002 and -001 (its strategy does not
      // require confirmation).
      await executeQuery(`INSERT INTO orders (reference) VALUES ('CMD-2026-0412')`)
      const elise = addressAt(mailpit, 'elise', CLAIMED_DOMAIN)

      await test.step('API-AUTH-ORG-DOMAINS-002: the sign-up password is never kept and opens no session', async () => {
        const signedUp = await signUpWithPassword(request, elise, 'Élise Marceau')
        expect(signedUp.status).toBe(200)
        expect(signedUp.body['token'] ?? null).toBeNull()
        expect(await sessionEmail(request)).toBeNull()
        expect(await storedRole(executeQuery, elise)).toBeNull()
        expect(await passwordOpensSession(request, elise, PASSWORD)).toBe(false)
      })

      await test.step('API-AUTH-ORG-DOMAINS-001: the password chosen from the mailed link signs her in with the claim role', async () => {
        await choosePasswordFromMail(request, mailpit, { email: elise, password: CHOSEN_PASSWORD })
        expect(await passwordOpensSession(request, elise, PASSWORD)).toBe(false)
        await expectSignedInAs(request, elise, CHOSEN_PASSWORD)
        expect(await storedRole(executeQuery, elise)).toBe('contributor')
        const orders = await request.get('/api/tables/orders/records')
        expect(orders.status()).toBe(200)
        expect(JSON.stringify(await orders.json())).toContain('CMD-2026-0412')
        await request.post('/api/auth/sign-out')
      })

      await test.step('API-AUTH-ORG-DOMAINS-006: an impostor keeps nothing once she chooses her password', async () => {
        const helene = addressAt(mailpit, 'helene', CLAIMED_DOMAIN)
        const origin = new URL((await request.get('/api/auth/get-session')).url()).origin
        const xavier = await playwright.request.newContext({ baseURL: origin })
        expect((await signUpWithPassword(xavier, helene, 'Hélène Marceau')).status).toBe(200)
        await xavier.post('/api/auth/send-verification-email', { data: { email: helene } })
        const seen = new Set<string>()
        const verification = await mailpit
          .waitForEmail((e) => e.To[0]?.Address === helene && /verif|confirm/i.test(e.Subject), {
            timeout: 5000,
          })
          .catch(() => undefined)
        if (verification !== undefined) {
          seen.add(verification.ID)
          const token = extractTokenFromUrl(verification.HTML || verification.Text, 'token')
          if (token !== null) await request.get(`/api/auth/verify-email?token=${token}`)
        }
        expect(await storedRole(executeQuery, helene)).toBeNull()
        await request.post('/api/auth/sign-out')
        await choosePasswordFromMail(request, mailpit, {
          email: helene,
          password: CHOSEN_PASSWORD,
          seen,
        })
        expect(await storedRole(executeQuery, helene)).toBe('contributor')
        expect(await passwordOpensSession(xavier, helene, PASSWORD)).toBe(false)
        expect(await sessionEmail(xavier)).toBeNull()
        await xavier.dispose()
      })

      await test.step('API-AUTH-ORG-DOMAINS-008: the mailed link opens the app page choosing the password', async () => {
        const marion = addressAt(mailpit, 'marion', CLAIMED_DOMAIN)
        expect((await signUpWithPassword(page.request, marion, 'Marion Roux')).status).toBe(200)
        const link = await choosePasswordLinkSentTo(mailpit, marion)
        const opened = await page.request.get(link, { maxRedirects: 0 })
        expect(opened.status()).toBe(302)
        const landing = new URL(opened.headers()['location'] ?? '', 'http://landing.invalid')
        expect(landing.searchParams.get('error')).toBeNull()
        expect(landing.pathname).toBe(CHOOSE_PASSWORD_PATH)
        expect(landing.searchParams.get('token')).toBeTruthy()
        await page.goto(`${landing.pathname}${landing.search}`)
        await expect(page.getByRole('heading', { name: 'Choose your password' })).toBeVisible()
        const passwords = page.locator('#choose-password-form input[type="password"]')
        for (const input of await passwords.all()) await input.fill(CHOSEN_PASSWORD)
        await page.locator('#choose-password-form button[type="submit"]').click()
        await expect.poll(() => storedRole(executeQuery, marion)).toBe('contributor')
        await page.context().clearCookies()
        await expectSignedInAs(page.request, marion, CHOSEN_PASSWORD)
        await page.context().clearCookies()
      })

      await test.step('API-AUTH-ORG-DOMAINS-010: the claim email asks to choose a password, never to reset one', async () => {
        const ines = addressAt(mailpit, 'ines', CLAIMED_DOMAIN)
        expect((await signUpWithPassword(page.request, ines, 'Inès Moreau')).status).toBe(200)
        const english = await mailpit.waitForEmail((e) => e.To[0]?.Address === ines)
        expect(english.Subject).toBe('Choose your atelier-orders password')
        expect(english.Text).toContain(
          'Your atelier-orders account is ready. Choose a password to sign in.'
        )
        expect(english.HTML).toContain('Choose my password')
        const englishWords = english.Text.replace(/https?:\/\/\S+/g, '')
        expect(`${english.Subject} ${englishWords}`).not.toMatch(/reset/i)
      })

      await test.step('API-AUTH-ORG-DOMAINS-009: the sign-up page says to check the inbox, the same words for every address', async () => {
        const louise = addressAt(mailpit, 'louise', CLAIMED_DOMAIN)
        for (const attempt of ['new address', 'existing address']) {
          await page.context().clearCookies()
          await signUpOnPage(page, louise)
          await expect(
            page.getByRole('status').filter({ hasText: CHECK_EMAIL_EN }),
            attempt
          ).toHaveText(CHECK_EMAIL_EN)
          expect(new URL(page.url()).pathname).toBe('/join')
        }
        await expect(page.getByRole('alert')).toHaveCount(0)
      })

      await test.step('API-AUTH-ORG-DOMAINS-011: an address of the claimed domain is asked no password, and told why', async () => {
        await page.goto('/join')
        const email = page.locator('#join-form input[type="email"]')
        const password = page.locator('#join-form input[type="password"]')
        const hint = `Addresses at ${CLAIMED_DOMAIN} choose their password from the link we email them.`
        await email.fill(addressAt(mailpit, 'elise-ask', CLAIMED_DOMAIN))
        await expect(password).toBeHidden()
        await expect(email).toHaveAccessibleDescription(new RegExp(hint.replaceAll('.', '\\.')))
        await email.fill(mailpit.email('noor.haddad'))
        await expect(password).toBeVisible()
        await expect(page.getByText(hint)).toHaveCount(0)
      })

      await test.step('API-AUTH-ORG-DOMAINS-009: an ordinary sign-up awaiting its confirmation shows the same message', async () => {
        const { domains: _domains, ...authWithoutClaim } = capturingApp().auth
        await startServerWithSchema(
          {
            ...capturingApp(),
            auth: {
              ...authWithoutClaim,
              allowSignUp: true,
              strategies: [{ type: 'emailAndPassword', requireEmailVerification: true }],
            },
          },
          { freshDatabase: true }
        )
        await page.context().clearCookies()
        await signUpOnPage(page, mailpit.email('noor.haddad'))
        await expect(page.getByRole('status').filter({ hasText: CHECK_EMAIL_EN })).toHaveText(
          CHECK_EMAIL_EN
        )
        expect(new URL(page.url()).pathname).toBe('/join')
      })

      await test.step('API-AUTH-ORG-DOMAINS-010: a French app words the page and the email in French', async () => {
        await startServerWithSchema(
          {
            ...capturingApp(),
            pages: workshopPages('fr-FR', true),
            languages: {
              default: 'fr',
              supported: [
                { code: 'fr', locale: 'fr-FR', label: 'Français', direction: 'ltr' as const },
                { code: 'en', locale: 'en-GB', label: 'English', direction: 'ltr' as const },
              ],
            },
          },
          { freshDatabase: true }
        )
        const camille = addressAt(mailpit, 'camille-fr', CLAIMED_DOMAIN)
        await page.context().clearCookies()
        await signUpOnPage(page, camille)
        await expect(page.getByRole('status').filter({ hasText: CHECK_EMAIL_FR })).toHaveText(
          CHECK_EMAIL_FR
        )
        const french = await mailpit.waitForEmail((e) => e.To[0]?.Address === camille)
        expect(french.Subject).toBe('Choisissez votre mot de passe atelier-orders')
        expect(french.HTML).toContain('Choisir mon mot de passe')
        expect(`${french.Subject} ${french.Text}`).not.toMatch(/réinitialis/i)
      })

      await test.step('API-AUTH-ORG-DOMAINS-010: the app overrides the claim email with emailTemplates.choosePassword', async () => {
        const app = capturingApp()
        await startServerWithSchema(
          {
            ...app,
            auth: {
              ...app.auth,
              emailTemplates: {
                resetPassword: {
                  subject: 'Atelier Marceau: reset your password',
                  text: 'Reset: $url',
                },
                choosePassword: {
                  subject: 'Welcome to Atelier Marceau, $name',
                  text: 'Your workshop account is ready. Choose your password here: $url',
                },
              },
            },
          },
          { freshDatabase: true }
        )
        const agathe = addressAt(mailpit, 'agathe', CLAIMED_DOMAIN)
        expect((await signUpWithPassword(page.request, agathe, 'Agathe Moreau')).status).toBe(200)
        const custom = await mailpit.waitForEmail((e) => e.To[0]?.Address === agathe)
        expect(custom.Subject).toBe('Welcome to Atelier Marceau, Agathe Moreau')
        expect(custom.Text).toMatch(/\/reset-password\//)
      })

      await test.step('API-AUTH-ORG-DOMAINS-007: impersonation grants nothing, her own mailed-link sign-in grants the claim role', async () => {
        await startServerWithSchema(linkSigningApp(), {
          adminBootstrap: OPERATOR,
          freshDatabase: true,
        })
        const elise = addressAt(mailpit, 'elise-link', CLAIMED_DOMAIN)
        expect((await signUpWithPassword(request, elise, 'Élise Marceau')).status).toBe(200)
        await executeQuery(
          'UPDATE auth."user" SET email_verified = true, role = NULL WHERE lower(email) = lower($1)',
          [elise]
        )
        const account = await executeQuery(
          'SELECT id FROM auth."user" WHERE lower(email) = lower($1)',
          [elise]
        )
        const userId = (account.rows[0] as { readonly id: string }).id
        const origin = new URL((await request.get('/api/auth/get-session')).url()).origin
        const adele = await playwright.request.newContext({ baseURL: origin })
        await expectSignedInAs(adele, OPERATOR.email, OPERATOR.password)
        expect(
          (await adele.post('/api/auth/admin/impersonate-user', { data: { userId } })).status()
        ).toBe(200)
        expect(await storedRole(executeQuery, elise)).toBeNull()
        await signInByMailedLink(request, mailpit, elise)
        expect(await storedRole(executeQuery, elise)).toBe('contributor')
        await adele.dispose()
      })

      // An account made before the order book kept itself to listed domains.
      // The administrator is made on this fresh database, before any account:
      // the bootstrap makes nobody once a person has an account.
      await startServerWithSchema(allowedDomainsApp({ listed: undefined, apiKeys: true }), {
        freshDatabase: true,
        adminBootstrap: OPERATOR,
      })
      // And one of a listed domain whose owner never proves it, with a key for his script.
      const bastienUnproved = addressAt(mailpit, 'bastien-unproved', LISTED_DOMAIN)
      const bastienSignUp = await request.post('/api/auth/sign-up/email', {
        data: { name: 'Bastien Leroy', email: bastienUnproved, password: PASSWORD },
      })
      expect(bastienSignUp.status()).toBe(200)
      const bastienCookie = bastienSignUp
        .headersArray()
        .filter((header) => header.name.toLowerCase() === 'set-cookie')
        .map((header) => header.value.split(';')[0])
        .join('; ')
      const bastienKeyAnswer = await request.post('/api/auth/api-key/create', {
        data: { name: 'Order export script' },
      })
      expect(bastienKeyAnswer.status()).toBe(200)
      const bastienKey = ((await bastienKeyAnswer.json()) as { readonly key: string }).key
      await request.post('/api/auth/sign-out')
      await executeQuery(`INSERT INTO orders (reference) VALUES ('CMD-2026-0718')`)
      const yanis = addressAt(mailpit, 'yanis-reg', OUTSIDE_DOMAIN)
      const yanisSignUp = await request.post('/api/auth/sign-up/email', {
        data: { name: 'Yanis Ferrand', email: yanis, password: PASSWORD },
      })
      expect(yanisSignUp.status()).toBe(200)
      const yanisCookie = yanisSignUp
        .headersArray()
        .filter((header) => header.name.toLowerCase() === 'set-cookie')
        .map((header) => header.value.split(';')[0])
        .join('; ')
      await request.post('/api/auth/sign-out')
      const operatorDomain = OPERATOR.email.split('@')[1]!
      await startServerWithSchema(
        allowedDomainsApp({
          listed: [CLAIMED_DOMAIN, LISTED_DOMAIN, operatorDomain],
          apiKeys: true,
        }),
        { adminBootstrap: OPERATOR }
      )

      await test.step('API-AUTH-ALLOWED-DOMAINS-001: an address of an unlisted domain signs up to nothing, a listed one signs up', async () => {
        const refused = await request.post('/api/auth/sign-up/email', {
          data: {
            name: 'Visiteur',
            email: addressAt(mailpit, 'visitor-reg', OUTSIDE_DOMAIN),
            password: PASSWORD,
          },
        })
        expect(refused.status()).toBe(400)
        expect(((await refused.json()) as { code?: string }).code).toBe(
          'EMAIL_PASSWORD_SIGN_UP_DISABLED'
        )
        const accepted = await request.post('/api/auth/sign-up/email', {
          data: {
            name: 'Bastien Leroy',
            email: addressAt(mailpit, 'bastien-reg', LISTED_DOMAIN),
            password: PASSWORD,
          },
        })
        expect(accepted.status()).toBe(200)
        await request.post('/api/auth/sign-out')
      })

      await test.step('API-AUTH-ALLOWED-DOMAINS-002: an account of an unlisted domain is answered as an unknown address', async () => {
        const signIn = await request.post('/api/auth/sign-in/email', {
          data: { email: yanis, password: PASSWORD },
        })
        expect(signIn.status()).toBe(401)
      })

      await test.step('API-AUTH-ALLOWED-DOMAINS-003: its session made before the list is answered as no credential', async () => {
        const origin = new URL((await request.get('/api/auth/get-session')).url()).origin
        const bare = await playwright.request.newContext({ baseURL: origin })
        const session = await bare.get('/api/auth/get-session', {
          headers: { cookie: yanisCookie },
        })
        expect(session.status() === 200 ? ((await session.json())?.user ?? null) : null).toBeNull()
        await bare.dispose()
      })

      await test.step('API-AUTH-ALLOWED-DOMAINS-015: an account never proved holds no credential until a mailed code proves it', async () => {
        const origin = new URL((await request.get('/api/auth/get-session')).url()).origin
        const bare = await playwright.request.newContext({ baseURL: origin })
        const ORDERS = '/api/tables/orders/records'
        const anonymous = await bare.get(ORDERS)
        const bySession = await bare.get(ORDERS, { headers: { cookie: bastienCookie } })
        const byKey = await bare.get(ORDERS, { headers: { 'x-api-key': bastienKey } })
        expect(bySession.status()).toBe(anonymous.status())
        expect(await bySession.text()).toBe(await anonymous.text())
        expect(byKey.status()).toBe(anonymous.status())
        expect(await byKey.text()).toBe(await anonymous.text())
        expect(await passwordOpensSession(bare, bastienUnproved, PASSWORD)).toBe(false)
        await bare.dispose()
        const bastien = await playwright.request.newContext({ baseURL: origin })
        await expectSignedInByMailedCode(bastien, mailpit, bastienUnproved)
        const read = await bastien.get(ORDERS)
        expect(read.status()).toBe(200)
        expect(await read.text()).toContain('CMD-2026-0718')
        await bastien.dispose()
      })

      await test.step('API-AUTH-ALLOWED-DOMAINS-004: an administrator account creation for an unlisted domain is refused', async () => {
        const origin = new URL((await request.get('/api/auth/get-session')).url()).origin
        const adele = await playwright.request.newContext({ baseURL: origin })
        await expectSignedInAs(adele, OPERATOR.email, OPERATOR.password)
        const created = await adele.post('/api/auth/admin/create-user', {
          data: {
            email: addressAt(mailpit, 'invitee-reg', OUTSIDE_DOMAIN),
            name: 'Camille Invitée',
            password: PASSWORD,
            role: 'contributor',
          },
        })
        expect(created.status()).toBe(400)
        await adele.dispose()
      })

      await test.step('API-AUTH-ALLOWED-DOMAINS-006: a listed password account signs in to nothing until its address is proved', async () => {
        const signIn = await request.post('/api/auth/sign-in/email', {
          data: { email: addressAt(mailpit, 'bastien-reg', LISTED_DOMAIN), password: PASSWORD },
        })
        expect(signIn.status()).not.toBe(200)
        expect(await sessionEmail(request)).toBeNull()
      })

      await test.step('API-AUTH-ALLOWED-DOMAINS-009: an administrator cannot move an account outside the list', async () => {
        const origin = new URL((await request.get('/api/auth/get-session')).url()).origin
        const adele = await playwright.request.newContext({ baseURL: origin })
        await expectSignedInAs(adele, OPERATOR.email, OPERATOR.password)
        const bastienId = (
          (
            await executeQuery('SELECT id FROM auth."user" WHERE lower(email) = lower($1)', [
              addressAt(mailpit, 'bastien-reg', LISTED_DOMAIN),
            ])
          ).rows[0] as { readonly id: string }
        ).id
        const moved = await adele.post('/api/auth/admin/update-user', {
          data: {
            userId: bastienId,
            data: { email: addressAt(mailpit, 'bastien-freelance', OUTSIDE_DOMAIN) },
          },
        })
        expect(moved.status()).toBe(400)
        await adele.dispose()
      })

      await test.step('API-AUTH-ALLOWED-DOMAINS-011: a listed domain outside ASCII refuses to start asking for its xn-- form', async () => {
        const refusal = await bootRefusal(
          startServerWithSchema(
            allowedDomainsApp({ listed: [CLAIMED_DOMAIN, 'crème-reliure.example'] }),
            {
              mode: 'spawn',
            }
          )
        )
        expect(refusal).toContain('xn--')
      })

      await test.step('API-AUTH-ALLOWED-DOMAINS-005: a claimed domain the list does not name refuses to start', async () => {
        const refusal = await bootRefusal(
          startServerWithSchema(
            allowedDomainsApp({
              listed: [LISTED_DOMAIN],
              claims: [{ domain: CLAIMED_DOMAIN, role: 'contributor' }],
            }),
            { mode: 'spawn' }
          )
        )
        expect(refusal).toContain(CLAIMED_DOMAIN)
      })

      const provider = await createLocalOidcProvider()
      try {
        await test.step('API-AUTH-ALLOWED-DOMAINS-007: a provider asserting a listed address unverified makes no account', async () => {
          const base = allowedDomainsApp()
          await startServerWithSchema(
            {
              ...base,
              env: [{ key: 'OKTA_CLIENT_SECRET' }],
              auth: {
                ...base.auth,
                sso: [
                  {
                    id: 'okta',
                    type: 'oidc',
                    label: 'Sign in with Okta',
                    domains: [LISTED_DOMAIN],
                    oidc: {
                      issuer: provider.issuer,
                      clientId: provider.clientId,
                      clientSecret: '$env.OKTA_CLIENT_SECRET',
                    },
                  },
                ],
              },
            },
            {
              freshDatabase: true,
              // (the boot before bootstrapped an administrator of no listed domain)
              env: { OKTA_CLIENT_SECRET: provider.clientSecret, AUTH_ADMIN_EMAIL: '' },
            }
          )
          const lea = { sub: 'okta|00u2lea', email: `lea.reg@${LISTED_DOMAIN}`, name: 'Léa Roux' }
          provider.signInAs({ ...lea, email_verified: false })
          expect((await signInThroughProvider(page, { providerId: 'okta' })).path).toBe(
            SSO_ERROR_PATH
          )
          expect(await accountsWithEmail(executeQuery, lea.email)).toHaveLength(0)
        })

        await test.step('API-AUTH-ALLOWED-DOMAINS-012: the provider signs in no existing account outside its own domains', async () => {
          const elise = addressAt(mailpit, 'elise-sso', CLAIMED_DOMAIN)
          await page.request.post('/api/auth/sign-up/email', {
            data: { name: 'Élise Marceau', email: elise, password: PASSWORD },
          })
          await expectSignedInByMailedCode(page.request, mailpit, elise)
          await signOutOf(page)
          const eliseId = (await accountsWithEmail(executeQuery, elise))[0]!.id
          const credentialsBefore = await linkedProvidersOf(executeQuery, eliseId)
          provider.signInAs({
            sub: 'okta|00u9elise',
            email: elise,
            name: 'E. Marceau (studio)',
            email_verified: true,
          })
          const existing = await signInThroughProvider(page, { providerId: 'okta' })
          expect(existing.path).toBe(SSO_ERROR_PATH)
          expect(await sessionUserOf(page)).toBeNull()
          expect(await linkedProvidersOf(executeQuery, eliseId)).toEqual(credentialsBefore)
          expect((await accountsWithEmail(executeQuery, elise))[0]?.name).toBe('Élise Marceau')
          const noe = addressAt(mailpit, 'noe-sso', CLAIMED_DOMAIN)
          provider.signInAs({ sub: 'okta|00u9noe', email: noe, name: 'Noé', email_verified: true })
          expect(await signInThroughProvider(page, { providerId: 'okta' })).toEqual(existing)
          expect(await accountsWithEmail(executeQuery, noe)).toHaveLength(0)
          const lea = { sub: 'okta|00u2lea', email: `lea.reg@${LISTED_DOMAIN}`, name: 'Léa Roux' }
          provider.signInAs({ ...lea, email_verified: true })
          expect((await signInThroughProvider(page, { providerId: 'okta' })).path).toBe(
            SSO_SUCCESS_PATH
          )
          await signOutOf(page)
        })

        await test.step('API-AUTH-ALLOWED-DOMAINS-016: a returning sign-on that proves the address marks it proved and signs in', async () => {
          const lea = {
            sub: 'okta|00u7lea',
            email: `lea.retour@${LISTED_DOMAIN}`,
            name: 'Léa Roux',
          }
          provider.signInAs({ ...lea, email_verified: true })
          expect((await signInThroughProvider(page, { providerId: 'okta' })).path).toBe(
            SSO_SUCCESS_PATH
          )
          await signOutOf(page)
          // Stored unproved, as an account single sign-on made may be.
          await executeQuery(
            'UPDATE auth."user" SET email_verified = false WHERE lower(email) = lower($1)',
            [lea.email]
          )
          const provedOf = async (): Promise<boolean> =>
            (
              (
                await executeQuery(
                  'SELECT email_verified FROM auth."user" WHERE lower(email) = lower($1)',
                  [lea.email]
                )
              ).rows[0] as { readonly email_verified: boolean }
            ).email_verified
          provider.signInAs({ ...lea, email_verified: false })
          expect((await signInThroughProvider(page, { providerId: 'okta' })).path).toBe(
            SSO_ERROR_PATH
          )
          expect(await sessionUserOf(page)).toBeNull()
          expect(await provedOf()).toBe(false)
          provider.signInAs({ ...lea, email_verified: true })
          expect((await signInThroughProvider(page, { providerId: 'okta' })).path).toBe(
            SSO_SUCCESS_PATH
          )
          expect((await sessionUserOf(page))?.email).toBe(lea.email)
          expect(await provedOf()).toBe(true)
          expect(await accountsWithEmail(executeQuery, lea.email)).toHaveLength(1)
          await signOutOf(page)
        })

        await test.step('API-AUTH-ALLOWED-DOMAINS-017: a refused sign-on lands on one address whether the account exists or not, over OIDC and SAML', async () => {
          const elise = addressAt(mailpit, 'elise-same', CLAIMED_DOMAIN)
          expect(
            (
              await page.request.post('/api/auth/sign-up/email', {
                data: { name: 'Élise Marceau', email: elise, password: PASSWORD },
              })
            ).status()
          ).toBe(200)
          await expectSignedInByMailedCode(page.request, mailpit, elise)
          await signOutOf(page)
          const noe = addressAt(mailpit, 'noe-same', CLAIMED_DOMAIN)
          const landedOn = async (providerId: string): Promise<string> => {
            const result = await signInThroughProvider(page, { providerId })
            expect(result.path).toBe(SSO_ERROR_PATH)
            expect(await sessionUserOf(page)).toBeNull()
            const landed = new URL(page.url())
            return `${landed.pathname}${landed.search}`
          }
          provider.signInAs({
            sub: 'okta|00u5elise',
            email: elise,
            name: 'Élise',
            email_verified: true,
          })
          const oidcExisting = await landedOn('okta')
          provider.signInAs({ sub: 'okta|00u5noe', email: noe, name: 'Noé', email_verified: true })
          expect(oidcExisting).toBe(await landedOn('okta'))
          const saml = await createLocalSamlIdp()
          try {
            const base = allowedDomainsApp()
            await startServerWithSchema(
              {
                ...base,
                env: [{ key: 'STUDIO_SAML_CERT' }],
                auth: {
                  ...base.auth,
                  sso: [
                    {
                      id: 'studio-saml',
                      type: 'saml',
                      label: 'Studio account',
                      domains: [LISTED_DOMAIN],
                      saml: {
                        entityId: saml.entityId,
                        entryPoint: saml.entryPoint,
                        cert: '$env.STUDIO_SAML_CERT',
                      },
                    },
                  ],
                },
              } as never,
              { env: { STUDIO_SAML_CERT: saml.certificate, AUTH_ADMIN_EMAIL: '' } }
            )
            saml.signInAs({ email: elise, firstName: 'Élise', lastName: 'Marceau' })
            const samlExisting = await landedOn('studio-saml')
            saml.signInAs({ email: noe, firstName: 'Noé', lastName: 'Garnier' })
            expect(samlExisting).toBe(await landedOn('studio-saml'))
            expect(await accountsWithEmail(executeQuery, noe)).toHaveLength(0)
            expect(await accountsWithEmail(executeQuery, elise)).toHaveLength(1)
          } finally {
            await saml.close()
          }
        })
      } finally {
        await provider.close()
      }

      await test.step('API-AUTH-ALLOWED-DOMAINS-013: a SAML assertion proves only its own domains, and every provider names listed domains', async () => {
        const idp = await createLocalSamlIdp()
        const base = allowedDomainsApp()
        const withSaml = (provider: { readonly domains?: readonly string[] }) => ({
          ...base,
          env: [{ key: 'STUDIO_SAML_CERT' }],
          auth: {
            ...base.auth,
            sso: [
              {
                id: 'studio-saml',
                type: 'saml',
                label: 'Studio account',
                ...provider,
                saml: {
                  entityId: idp.entityId,
                  entryPoint: idp.entryPoint,
                  cert: '$env.STUDIO_SAML_CERT',
                },
              },
            ],
          },
        })
        const env = { STUDIO_SAML_CERT: idp.certificate, AUTH_ADMIN_EMAIL: '' }
        try {
          await startServerWithSchema(withSaml({ domains: [LISTED_DOMAIN] }) as never, {
            env,
            freshDatabase: true,
          })
          const lea = { email: `lea.saml@${LISTED_DOMAIN}`, firstName: 'Léa', lastName: 'Roux' }
          idp.signInAs(lea)
          expect((await signInThroughProvider(page, { providerId: 'studio-saml' })).path).toBe(
            SSO_SUCCESS_PATH
          )
          expect((await sessionUserOf(page))?.email).toBe(lea.email)
          await signOutOf(page)
          const noe = { email: `noe.saml@${CLAIMED_DOMAIN}`, firstName: 'Noé', lastName: 'Garnier' }
          idp.signInAs(noe)
          expect((await signInThroughProvider(page, { providerId: 'studio-saml' })).path).toBe(
            SSO_ERROR_PATH
          )
          expect(await accountsWithEmail(executeQuery, noe.email)).toHaveLength(0)
          const undeclared = await bootRefusal(
            startServerWithSchema(withSaml({}) as never, {
              mode: 'spawn',
              env,
              freshDatabase: true,
            })
          )
          expect(undeclared).toContain('studio-saml')
          const unlisted = await bootRefusal(
            startServerWithSchema(withSaml({ domains: [OUTSIDE_DOMAIN] }) as never, {
              mode: 'spawn',
              env,
              freshDatabase: true,
            })
          )
          expect(unlisted).toContain(OUTSIDE_DOMAIN)
        } finally {
          await idp.close()
        }
      })

      await test.step('API-AUTH-ALLOWED-DOMAINS-010: a live connection is closed once its address leaves the list', async () => {
        await startServerWithSchema(allowedDomainsApp(), {
          freshDatabase: true,
          env: { AUTH_ADMIN_EMAIL: '' },
        })
        const elise = addressAt(mailpit, 'elise-live', CLAIMED_DOMAIN)
        await page.request.post('/api/auth/sign-up/email', {
          data: { name: 'Élise Marceau', email: elise, password: PASSWORD },
        })
        await expectSignedInByMailedCode(page.request, mailpit, elise)
        await page.goto('/')
        await openOrdersSocket(page)
        await executeQuery('UPDATE auth."user" SET email = $1 WHERE lower(email) = lower($2)', [
          addressAt(mailpit, 'elise-live-freelance', OUTSIDE_DOMAIN),
          elise,
        ])
        const bastienContext = await browser.newContext({ baseURL: new URL(page.url()).origin })
        const bastien = addressAt(mailpit, 'bastien-live', LISTED_DOMAIN)
        await bastienContext.request.post('/api/auth/sign-up/email', {
          data: { name: 'Bastien Leroy', email: bastien, password: PASSWORD },
        })
        await expectSignedInByMailedCode(bastienContext.request, mailpit, bastien)
        await bastienContext.request.post('/api/tables/orders/records', {
          data: { fields: { reference: 'CMD-2026-0602' } },
        })
        await expect.poll(() => socketCloseCode(page)).toBeDefined()
        expect(await socketFrames(page)).not.toContain('CMD-2026-0602')
        await bastienContext.close()
      })

      let opaque: Awaited<ReturnType<typeof mintMcpTokens>> | undefined
      let tokens: Awaited<ReturnType<typeof mintMcpTokens>> | undefined

      await test.step('API-AUTH-ALLOWED-DOMAINS-003: his API key and his MCP access token made before the list are answered as no credential', async () => {
        const env = { MCP_ENABLED: 'true', MCP_AUTH_STRATEGY: 'oauth2' }
        await startServerWithSchema(allowedDomainsApp({ listed: undefined, apiKeys: true }), {
          mode: 'spawn',
          env,
          freshDatabase: true,
        })
        const yanisMcp = addressAt(mailpit, 'yanis-mcp', OUTSIDE_DOMAIN)
        await request.post('/api/auth/sign-up/email', {
          data: { name: 'Yanis Ferrand', email: yanisMcp, password: PASSWORD },
        })
        await expectSignedInAs(request, yanisMcp)
        const created = await request.post('/api/auth/api-key/create', {
          data: { name: 'Invoicing script' },
        })
        expect(created.status()).toBe(200)
        const key = ((await created.json()) as { readonly key: string }).key
        tokens = await mintMcpTokens(request, oauthClient)
        // -014: the same assistant naming no resource, so its token is opaque
        opaque = await mintMcpTokens(request, oauthClient, undefined, false)
        const ORDERS = '/api/tables/orders/records'
        const origin = new URL((await request.get('/api/auth/get-session')).url()).origin
        const bare = await playwright.request.newContext({ baseURL: origin })
        const byTokenBefore = await mcpDiscoverAnswer(bare, {
          authorization: `Bearer ${tokens.accessToken}`,
        })
        const byKeyBefore = await bare.get(ORDERS, { headers: { 'x-api-key': key } })
        const anonymousBefore = await bare.get(ORDERS)
        await bare.dispose()
        // CONTROL: before the list, the token is served and the key reads
        // differently from no credential
        expect(byTokenBefore.status).toBe(200)
        expect(byKeyBefore.status()).not.toBe(anonymousBefore.status())
        // The session is kept until the list is checked: signing out would end
        // the token's session on its own and prove nothing (sign-out ends the
        // access token of that session)
        await startServerWithSchema(allowedDomainsApp({ apiKeys: true }), { mode: 'spawn', env })
        const listedOrigin = new URL((await request.get('/api/auth/get-session')).url()).origin
        const after = await playwright.request.newContext({ baseURL: listedOrigin })
        const anonymous = await after.get(ORDERS)
        const byKey = await after.get(ORDERS, { headers: { 'x-api-key': key } })
        expect(byKey.status()).toBe(anonymous.status())
        expect(await byKey.text()).toBe(await anonymous.text())
        const byToken = await mcpDiscoverAnswer(after, {
          authorization: `Bearer ${tokens.accessToken}`,
        })
        expect(byToken).toEqual(await mcpDiscoverAnswer(after, {}))
        await after.dispose()
        await request.post('/api/auth/sign-out')
      })

      await test.step('API-AUTH-ALLOWED-DOMAINS-008: a refresh for an account outside the list mints no token', async () => {
        expect((await refreshGrant(request, tokens!)).accessToken).toBeUndefined()
        expect((await introspectionOf(request, tokens!)).active).toBe(false)
      })

      await test.step('API-AUTH-ALLOWED-DOMAINS-014: a refresh naming no resource mints nothing either', async () => {
        expect((await refreshGrant(request, opaque!)).accessToken).toBeUndefined()
        expect((await introspectionOf(request, opaque!)).active).toBe(false)
        const eliseMcp = addressAt(mailpit, 'elise-mcp', CLAIMED_DOMAIN)
        await request.post('/api/auth/sign-up/email', {
          data: { name: 'Élise Marceau', email: eliseMcp, password: PASSWORD },
        })
        await expectSignedInByMailedCode(request, mailpit, eliseMcp)
        const eliseTokens = await mintMcpTokens(
          request,
          oauthClient,
          { client_id: opaque!.clientId, client_secret: opaque!.clientSecret },
          false
        )
        expect((await refreshGrant(request, eliseTokens)).accessToken).toBeDefined()
      })
    }
  )
})

// ─── Allowed email domains (`auth.allowedEmailDomains`) ─────────────────────

const LISTED_DOMAIN = 'marceau-studio.example'
const OUTSIDE_DOMAIN = 'freelance-reliure.example'

/** The subjects of the emails the order book sends, so each is told from the others. */
const ALLOWED_SUBJECTS = {
  welcome: 'Welcome to the Atelier Marceau orders',
  link: 'Your Atelier Marceau orders sign-in link',
  code: 'Your Atelier Marceau orders sign-in code',
} as const

/** The automation every new account sets off, whose runs say whether a sign-up happened. */
const NEW_ACCOUNT_AUTOMATION = 'note-new-account'

/**
 * The order book open to sign-up, signing in by password, link or code, which
 * greets new accounts by email and notes each sign-up; `allowedEmailDomains`
 * keeps it to the workshop's two domains unless `listed` says otherwise.
 */
const allowedDomainsApp = (
  options: {
    readonly listed?: readonly string[] | undefined
    readonly allowSignUp?: boolean
    readonly claims?: readonly { readonly domain: string; readonly role: string }[]
    readonly apiKeys?: boolean
  } = {}
) =>
  ({
    name: 'atelier-orders',
    auth: {
      allowSignUp: options.allowSignUp ?? true,
      strategies: [{ type: 'emailAndPassword' }, { type: 'magicLink' }],
      roles: [{ name: 'contributor', level: 30 }],
      ...('listed' in options && options.listed === undefined
        ? {}
        : { allowedEmailDomains: options.listed ?? [CLAIMED_DOMAIN, LISTED_DOMAIN] }),
      ...(options.claims === undefined ? {} : { domains: options.claims }),
      ...(options.apiKeys === true ? { apiKeys: true } : {}),
      emailTemplates: {
        welcome: { subject: ALLOWED_SUBJECTS.welcome, text: 'Welcome to the orders, $name.' },
        magicLink: { subject: ALLOWED_SUBJECTS.link, text: 'Open this link to sign in: $url' },
        emailOtp: { subject: ALLOWED_SUBJECTS.code, text: 'Your code is $otp' },
      },
    },
    tables: [
      {
        name: 'orders',
        fields: [{ name: 'reference', type: 'single-line-text' }],
        permissions: { read: 'authenticated', create: 'authenticated' },
      },
    ],
    // A claim mails a link to choose a password, so it needs the page drawing that form.
    ...(options.claims === undefined ? {} : { pages: workshopPages('en-GB', true) }),
    automations: [
      {
        name: NEW_ACCOUNT_AUTOMATION,
        trigger: { type: 'auth', events: ['signUp'] },
        actions: [
          {
            name: 'note',
            type: 'record',
            operator: 'create',
            props: {
              table: 'orders',
              data: { reference: 'New account: {{trigger.data.user.email}}' },
            },
          },
        ],
      },
    ],
  }) as const

/** An answer reduced to what a caller can tell apart: status, error code, cookies, token. */
const answerShape = async (
  response: Awaited<ReturnType<APIRequestContext['post']>>
): Promise<{
  readonly status: number
  readonly code: unknown
  readonly setsCookie: boolean
  readonly token: unknown
}> => {
  const body = (await response.json().catch(() => ({}))) as Record<string, unknown>
  return {
    status: response.status(),
    code: body['code'] ?? null,
    setsCookie: response.headersArray().some((h) => h.name.toLowerCase() === 'set-cookie'),
    token: body['token'] ?? null,
  }
}

/** The emails this test's Mailpit view holds for `address`. */
const mailTo = async (mailpit: MailpitHelper, address: string) =>
  (await mailpit.getEmails()).filter(
    (mail) => mail.To[0]?.Address.toLowerCase() === address.toLowerCase()
  )

/**
 * Sign in as `email` with the sign-in code mailed to it, on `request`'s cookie
 * jar: a mailed code proves the address, so it opens a session for a listed
 * account whether or not its address was verified before.
 */
const expectSignedInByMailedCode = async (
  request: APIRequestContext,
  mailpit: MailpitHelper,
  email: string
): Promise<void> => {
  const asked = await request.post('/api/auth/email-otp/send-verification-otp', {
    data: { email, type: 'sign-in' },
  })
  expect(asked.status()).toBe(200)
  const mail = await mailpit.waitForEmail(
    (e) =>
      e.To[0]?.Address.toLowerCase() === email.toLowerCase() && e.Subject === ALLOWED_SUBJECTS.code
  )
  const otp = (mail.Text || mail.HTML).match(/Your code is (\d{6})/)?.[1]
  expect(otp, 'the email carries a six-digit code').toBeDefined()
  const signedIn = await request.post('/api/auth/sign-in/email-otp', { data: { email, otp } })
  expect(signedIn.status()).toBe(200)
  expect((await sessionEmail(request))?.toLowerCase()).toBe(email.toLowerCase())
}

/**
 * An OAuth access token for `/mcp`, minted for the account signed in on
 * `request`: register a public client, authorise with PKCE, exchange the code.
 */
const mintMcpAccessToken = async (
  request: APIRequestContext,
  oauthClient: OAuthTestHelper
): Promise<string> => {
  const redirectUri = 'http://localhost:33418/callback'
  const { client_id } = await oauthClient.registerClient({
    clientName: 'invoicing-assistant',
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

/** A `server/discover` call to `/mcp` with the given extra headers: status and challenge. */
const mcpDiscoverAnswer = async (
  request: APIRequestContext,
  headers: Readonly<Record<string, string>>
): Promise<{ readonly status: number; readonly challenge: string | null }> => {
  const response = await request.post('/mcp', {
    headers: { ...buildMcpRequestHeaders('server/discover', {}), ...headers },
    data: buildMcpRequestBody(1, 'server/discover', {}),
  })
  return { status: response.status(), challenge: response.headers()['www-authenticate'] ?? null }
}

/** How many accounts and sign-in credentials the instance holds. */
const accountTotals = async (
  executeQuery: ExecuteQueryFn
): Promise<{ readonly users: number; readonly credentials: number }> => {
  const users = await executeQuery('SELECT count(*)::int AS n FROM auth."user"')
  const credentials = await executeQuery('SELECT count(*)::int AS n FROM auth."account"')
  return {
    users: (users.rows[0] as { readonly n: number }).n,
    credentials: (credentials.rows[0] as { readonly n: number }).n,
  }
}

/** The tokens a client holds after authorising on `/mcp` with a refresh token. */
interface McpTokens {
  readonly clientId: string
  readonly clientSecret: string
  /** The resource the client named, or `undefined` when it named none (an opaque token). */
  readonly resource: string | undefined
  readonly accessToken: string
  readonly refreshToken: string
}

/**
 * Register a confidential client (introspection answers only an
 * authenticated client) and authorise it on `/mcp` with `offline_access` for
 * the account signed in on `request`, returning its access and refresh tokens.
 */
const mintMcpTokens = async (
  request: APIRequestContext,
  oauthClient: OAuthTestHelper,
  /** A client registered earlier on the same database, reused (the registrar may be refused later). */
  registered?: { readonly client_id: string; readonly client_secret?: string | undefined },
  /** `false`: the client names no `resource`, so its access token is opaque. */
  namesResource: boolean = true
): Promise<McpTokens> => {
  const redirectUri = 'http://localhost:33418/callback'
  const { client_id, client_secret } =
    registered ??
    (await oauthClient.registerClient({
      clientName: 'invoicing-assistant',
      redirectUris: [redirectUri],
      applicationType: 'native',
      tokenEndpointAuthMethod: 'client_secret_post',
      grantTypes: ['authorization_code', 'refresh_token'],
    }))
  expect(client_secret, 'a confidential client is given a secret').toBeDefined()
  const pkce = await generatePkcePair()
  const resource = namesResource ? await discoverMcpResourceIdentifier(request) : undefined
  const { code } = await oauthClient.getAuthorizationCodeWithPkce({
    clientId: client_id,
    redirectUri,
    scope: 'openid email profile offline_access',
    codeChallenge: pkce.codeChallenge,
    codeChallengeMethod: 'S256',
    ...(resource === undefined ? {} : { resource }),
  })
  const tokens = await oauthClient.exchangeCode({
    clientId: client_id,
    clientSecret: client_secret!,
    code,
    redirectUri,
    codeVerifier: pkce.codeVerifier,
    ...(resource === undefined ? {} : { resource }),
  })
  expect(tokens.refresh_token, 'offline_access grants a refresh token').toBeDefined()
  return {
    clientId: client_id,
    clientSecret: client_secret!,
    resource,
    accessToken: tokens.access_token,
    refreshToken: tokens.refresh_token!,
  }
}

/** A `refresh_token` grant at the token endpoint: the access token it mints, if any. */
const refreshGrant = async (
  request: APIRequestContext,
  tokens: McpTokens
): Promise<{ readonly status: number; readonly accessToken: string | undefined }> => {
  const response = await request.post('/api/auth/oauth2/token', {
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    data: new URLSearchParams({
      grant_type: 'refresh_token',
      refresh_token: tokens.refreshToken,
      client_id: tokens.clientId,
      client_secret: tokens.clientSecret,
      ...(tokens.resource === undefined ? {} : { resource: tokens.resource }),
    }).toString(),
  })
  const body = (await response.json().catch(() => ({}))) as { readonly access_token?: string }
  return { status: response.status(), accessToken: body.access_token }
}

/** Token introspection of `tokens`' access token (RFC 7662), read as `{ active }`. */
const introspectionOf = async (
  request: APIRequestContext,
  tokens: McpTokens
): Promise<{ readonly active: unknown }> => {
  const response = await request.post('/api/auth/oauth2/introspect', {
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    data: new URLSearchParams({
      token: tokens.accessToken,
      client_id: tokens.clientId,
      client_secret: tokens.clientSecret,
    }).toString(),
  })
  expect(response.status(), 'the introspection endpoint answers').toBe(200)
  return (await response.json()) as { readonly active: unknown }
}

/** Open a live subscription to the orders in the page, recording its frames and close code. */
const openOrdersSocket = async (page: Page): Promise<void> => {
  await page.evaluate(
    () =>
      new Promise<void>((resolve, reject) => {
        const sink = window as unknown as { ordersFrames: string; ordersClose: number | undefined }
        sink.ordersFrames = ''
        const socket = new WebSocket(
          `${location.origin.replace(/^http/, 'ws')}/api/tables/orders/subscribe`
        )
        socket.addEventListener('message', (event) => {
          sink.ordersFrames += `${String(event.data)}\n`
        })
        socket.addEventListener('close', (event) => {
          sink.ordersClose = event.code
        })
        socket.addEventListener('open', () => resolve())
        socket.addEventListener('error', () => reject(new Error('WebSocket handshake failed')))
      })
  )
}

/** Every frame the page's orders subscription received. */
const socketFrames = (page: Page): Promise<string> =>
  page.evaluate(() => (window as unknown as { ordersFrames: string }).ordersFrames)

/** The close code of the page's orders subscription, `undefined` while it is open. */
const socketCloseCode = (page: Page): Promise<number | undefined> =>
  page.evaluate(() => (window as unknown as { ordersClose: number | undefined }).ordersClose)

test.describe('US-AUTH-ORGANIZATION-DOMAINS: Allowed email domains', () => {
  test(
    'API-AUTH-ALLOWED-DOMAINS-001: with an allowed-domain list on an app open to sign-up, a person of a listed domain signs up and signs in, while an address of any other domain is refused exactly as a closed sign-up is and leaves nothing behind',
    { tag: ['@spec', '@domain:auth'] },
    async ({ request, startServerWithSchema, executeQuery, mailpit }) => {
      // GIVEN: the answer a closed sign-up gets, taken on the same order book
      // with sign-up closed and no list
      await startServerWithSchema(allowedDomainsApp({ listed: undefined, allowSignUp: false }))
      const closed = await answerShape(
        await request.post('/api/auth/sign-up/email', {
          data: {
            name: 'Visiteur',
            email: addressAt(mailpit, 'closed', OUTSIDE_DOMAIN),
            password: PASSWORD,
          },
        })
      )
      expect(closed.status).toBe(400)

      // AND: the order book open to sign-up, kept to the workshop's two domains
      await startServerWithSchema(allowedDomainsApp(), { freshDatabase: true })
      const before = await accountTotals(executeQuery)

      for (const domain of [OUTSIDE_DOMAIN, ...LOOK_ALIKE_DOMAINS]) {
        // WHEN: someone signs up with an address of a domain the list does not name
        const address = addressAt(mailpit, 'visitor', domain)
        const attempt = await answerShape(
          await request.post('/api/auth/sign-up/email', {
            data: { name: 'Visiteur', email: address, password: PASSWORD },
          })
        )

        // THEN: the answer is the closed sign-up's, field for field
        expect(attempt, domain).toEqual(closed)
        expect(await storedRole(executeQuery, address), domain).toBeUndefined()
      }

      // AND: nothing was made: no account, no credential, no sign-up automation run
      expect(await accountTotals(executeQuery)).toEqual(before)
      expect(await findAutomationRunsByName(executeQuery, NEW_ACCOUNT_AUTOMATION)).toHaveLength(0)

      // CONTROL: a person of a listed domain signs up, and signs in with the
      // code mailed to her address, which also proves the mail was being
      // delivered (a code proves the address, so this holds whether or not
      // the list requires a proved address before a password opens a session)
      const bastien = addressAt(mailpit, 'bastien', LISTED_DOMAIN.toUpperCase())
      const accepted = await request.post('/api/auth/sign-up/email', {
        data: { name: 'Bastien Leroy', email: bastien, password: PASSWORD },
      })
      expect(accepted.status()).toBe(200)
      await expectSignedInByMailedCode(request, mailpit, bastien)

      // AND: no email went to any refused address
      for (const domain of [OUTSIDE_DOMAIN, ...LOOK_ALIKE_DOMAINS]) {
        expect(await mailTo(mailpit, addressAt(mailpit, 'visitor', domain)), domain).toHaveLength(0)
      }
    }
  )

  test(
    'API-AUTH-ALLOWED-DOMAINS-002: an existing account of an unlisted domain opens no session by password, emailed code or sign-in link, each answered exactly as for an unknown address with nothing mailed, while a listed account signs in by each',
    { tag: ['@spec', '@domain:auth'] },
    async ({ request, startServerWithSchema, executeQuery, mailpit }) => {
      // GIVEN: Yanis, a freelance binder, holds an account made before the
      // order book kept itself to the workshop's domains
      await startServerWithSchema(allowedDomainsApp({ listed: undefined }))
      const yanis = addressAt(mailpit, 'yanis', OUTSIDE_DOMAIN)
      expect(
        (
          await request.post('/api/auth/sign-up/email', {
            data: { name: 'Yanis Ferrand', email: yanis, password: PASSWORD },
          })
        ).status()
      ).toBe(200)
      await request.post('/api/auth/sign-out')
      // (the welcome of his sign-up, made before the list, has arrived and is counted)
      await mailpit.waitForEmail(
        (e) => e.To[0]?.Address === yanis && e.Subject === ALLOWED_SUBJECTS.welcome
      )
      const mailedBeforeList = (await mailTo(mailpit, yanis)).length

      // AND: the order book now lists the workshop's two domains (same database)
      await startServerWithSchema(allowedDomainsApp())
      const unknown = addressAt(mailpit, 'nobody', OUTSIDE_DOMAIN)

      // WHEN: Yanis signs in with his right password
      const withPassword = await answerShape(
        await request.post('/api/auth/sign-in/email', {
          data: { email: yanis, password: PASSWORD },
        })
      )
      // THEN: the answer is the one an unknown address gets
      const unknownPassword = await answerShape(
        await request.post('/api/auth/sign-in/email', {
          data: { email: unknown, password: PASSWORD },
        })
      )
      expect(withPassword).toEqual(unknownPassword)
      expect(withPassword.status).toBe(401)

      // WHEN: he asks for a sign-in code and for a sign-in link
      const askCode = (email: string) =>
        request.post('/api/auth/email-otp/send-verification-otp', {
          data: { email, type: 'sign-in' },
        })
      const askLink = (email: string) =>
        request.post('/api/auth/sign-in/magic-link', { data: { email } })
      // THEN: each request is answered as it is for an unknown address
      expect(await answerShape(await askCode(yanis))).toEqual(
        await answerShape(await askCode(unknown))
      )
      expect(await answerShape(await askLink(yanis))).toEqual(
        await answerShape(await askLink(unknown))
      )

      // CONTROL: Élise, of a listed domain, receives her code and her link
      // and signs in by each, which proves the mail was being delivered
      const elise = addressAt(mailpit, 'elise', CLAIMED_DOMAIN)
      expect(
        (
          await request.post('/api/auth/sign-up/email', {
            data: { name: 'Élise Marceau', email: elise, password: PASSWORD },
          })
        ).status()
      ).toBe(200)
      await request.post('/api/auth/sign-out')
      expect((await askCode(elise)).status()).toBe(200)
      const codeMail = await mailpit.waitForEmail(
        (e) => e.To[0]?.Address === elise && e.Subject === ALLOWED_SUBJECTS.code
      )
      const code = (codeMail.Text || codeMail.HTML).match(/Your code is (\d{6})/)?.[1]
      expect(code, 'the email carries a six-digit code').toBeDefined()
      expect(
        (
          await request.post('/api/auth/sign-in/email-otp', { data: { email: elise, otp: code } })
        ).status()
      ).toBe(200)
      expect((await sessionEmail(request))?.toLowerCase()).toBe(elise.toLowerCase())
      await request.post('/api/auth/sign-out')
      expect((await askLink(elise)).status()).toBe(200)
      await mailpit.waitForEmail(
        (e) => e.To[0]?.Address === elise && e.Subject === ALLOWED_SUBJECTS.link
      )

      // AND: nothing was mailed to Yanis since the list, whatever its subject,
      // and no session is open for him
      expect(await mailTo(mailpit, yanis)).toHaveLength(mailedBeforeList)
      const sessions = await executeQuery(
        'SELECT count(*)::int AS n FROM auth."session" s JOIN auth."user" u ON u.id = s.user_id WHERE lower(u.email) = lower($1)',
        [yanis]
      )
      expect((sessions.rows[0] as { readonly n: number }).n).toBe(0)
    }
  )

  test(
    'API-AUTH-ALLOWED-DOMAINS-003: a session, an API key and an OAuth access token on the MCP endpoint held by an account of an unlisted domain are answered as the same requests carrying no credential, while a listed account keeps working',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, request, startServerWithSchema, executeQuery, mailpit, oauthClient }) => {
      // GIVEN: Yanis signs in, creates a key for his invoicing script and
      // authorises his assistant on the MCP endpoint, before the list exists
      const env = { MCP_ENABLED: 'true', MCP_AUTH_STRATEGY: 'oauth2' }
      await startServerWithSchema(allowedDomainsApp({ listed: undefined, apiKeys: true }), {
        mode: 'spawn',
        env,
      })
      const yanis = addressAt(mailpit, 'yanis', OUTSIDE_DOMAIN)
      expect(
        (
          await request.post('/api/auth/sign-up/email', {
            data: { name: 'Yanis Ferrand', email: yanis, password: PASSWORD },
          })
        ).status()
      ).toBe(200)
      const signedIn = await request.post('/api/auth/sign-in/email', {
        data: { email: yanis, password: PASSWORD },
      })
      const cookie = signedIn
        .headersArray()
        .filter((header) => header.name.toLowerCase() === 'set-cookie')
        .map((header) => header.value.split(';')[0])
        .join('; ')
      const created = await request.post('/api/auth/api-key/create', {
        data: { name: 'Invoicing script' },
      })
      expect(created.status()).toBe(200)
      const key = ((await created.json()) as { readonly key: string }).key
      const accessToken = await mintMcpAccessToken(request, oauthClient)
      await executeQuery(`INSERT INTO orders (reference) VALUES ('CMD-2026-0412')`)

      // AND: the order book now lists the workshop's two domains (same database)
      await startServerWithSchema(allowedDomainsApp({ apiKeys: true }), { mode: 'spawn', env })
      await page.goto('/')
      const bare = await playwrightRequest.newContext({ baseURL: new URL(page.url()).origin })
      const ORDERS = '/api/tables/orders/records'
      const anonymous = await bare.get(ORDERS)
      const anonymousMcp = await mcpDiscoverAnswer(bare, {})

      // WHEN: his session cookie, his key and his token are used again,
      // from a context that carries nothing else
      const bySession = await bare.get(ORDERS, { headers: { cookie } })
      const byKey = await bare.get(ORDERS, { headers: { 'x-api-key': key } })
      const byToken = await mcpDiscoverAnswer(bare, { authorization: `Bearer ${accessToken}` })

      // THEN: each is answered as the same request with no credential
      expect(bySession.status()).toBe(anonymous.status())
      expect(await bySession.text()).toBe(await anonymous.text())
      expect(byKey.status()).toBe(anonymous.status())
      expect(await byKey.text()).toBe(await anonymous.text())
      expect(byToken).toEqual(anonymousMcp)
      const session = await bare.get('/api/auth/get-session', { headers: { cookie } })
      expect(session.status() === 200 ? ((await session.json())?.user ?? null) : null).toBeNull()

      // CONTROL: a listed account's session reads the orders
      const elise = addressAt(mailpit, 'elise', CLAIMED_DOMAIN)
      const eliseContext = await playwrightRequest.newContext({
        baseURL: new URL(page.url()).origin,
      })
      expect(
        (
          await eliseContext.post('/api/auth/sign-up/email', {
            data: { name: 'Élise Marceau', email: elise, password: PASSWORD },
          })
        ).status()
      ).toBe(200)
      await expectSignedInByMailedCode(eliseContext, mailpit, elise)
      const read = await eliseContext.get(ORDERS)
      expect(read.status()).toBe(200)
      expect(await read.text()).toContain('CMD-2026-0412')
      await bare.dispose()
      await eliseContext.dispose()
    }
  )

  test(
    'API-AUTH-ALLOWED-DOMAINS-004: an invitation and an administrator account creation for an address of an unlisted domain are refused and send nothing, and impersonating an account of an unlisted domain is answered as for an unknown account',
    { tag: ['@spec', '@domain:auth'] },
    async ({ request, playwright, startServerWithSchema, executeQuery, mailpit }) => {
      // GIVEN: Yanis's account, made before the list, and the order book
      // listing the workshop's two domains, with its administrator
      await startServerWithSchema(allowedDomainsApp({ listed: undefined }), {
        adminBootstrap: OPERATOR,
      })
      const yanis = addressAt(mailpit, 'yanis', OUTSIDE_DOMAIN)
      expect(
        (
          await request.post('/api/auth/sign-up/email', {
            data: { name: 'Yanis Ferrand', email: yanis, password: PASSWORD },
          })
        ).status()
      ).toBe(200)
      await request.post('/api/auth/sign-out')
      const yanisId = (
        (await executeQuery('SELECT id FROM auth."user" WHERE lower(email) = lower($1)', [yanis]))
          .rows[0] as { readonly id: string }
      ).id
      // (the administrator's own domain is listed, or she would be shut out too)
      const operatorDomain = OPERATOR.email.split('@')[1]!
      await startServerWithSchema(
        allowedDomainsApp({
          listed: [CLAIMED_DOMAIN, LISTED_DOMAIN, operatorDomain],
          apiKeys: true,
        }),
        { adminBootstrap: OPERATOR }
      )
      const origin = new URL((await request.get('/api/auth/get-session')).url()).origin
      const adele = await playwright.request.newContext({ baseURL: origin })
      await expectSignedInAs(adele, OPERATOR.email, OPERATOR.password)
      const before = await accountTotals(executeQuery)

      // WHEN: the administrator invites, then creates, an address of another domain
      const invitee = addressAt(mailpit, 'invitee', OUTSIDE_DOMAIN)
      const invited = await adele.post('/api/auth/admin/invite-user', {
        data: { email: invitee, name: 'Camille Invitée', role: 'contributor' },
      })
      const createdUser = await adele.post('/api/auth/admin/create-user', {
        data: { email: invitee, name: 'Camille Invitée', password: PASSWORD, role: 'contributor' },
      })

      // THEN: both are refused, and nothing is made
      expect(invited.status()).toBe(400)
      expect(createdUser.status()).toBe(400)
      expect(await accountTotals(executeQuery)).toEqual(before)

      // WHEN: she impersonates Yanis, and an id no account holds
      const impersonated = await adele.post('/api/auth/admin/impersonate-user', {
        data: { userId: yanisId },
      })
      const noSuchAccount = await adele.post('/api/auth/admin/impersonate-user', {
        data: { userId: crypto.randomUUID() },
      })

      // THEN: Yanis is answered as an unknown account, and her session is still hers
      expect(impersonated.status()).toBe(noSuchAccount.status())
      expect(await impersonated.text()).toBe(await noSuchAccount.text())
      expect((await sessionEmail(adele))?.toLowerCase()).toBe(OPERATOR.email.toLowerCase())

      // CONTROL: an invitation to a listed address is sent
      const colleague = addressAt(mailpit, 'colleague', LISTED_DOMAIN)
      const listedInvite = await adele.post('/api/auth/admin/invite-user', {
        data: { email: colleague, name: 'Jules Collègue', role: 'contributor' },
      })
      expect(listedInvite.status()).toBe(200)
      await mailpit.waitForEmail((e) => e.To[0]?.Address === colleague)

      // AND: nothing went to the refused address
      expect(await mailTo(mailpit, invitee)).toHaveLength(0)
      await adele.dispose()
    }
  )

  test(
    'API-AUTH-ALLOWED-DOMAINS-005: a claimed domain the list does not name, an empty list and a malformed or repeated entry refuse to start and name it, while a list naming every claimed domain starts',
    { tag: ['@spec', '@domain:auth'] },
    async ({ startServerWithSchema }) => {
      // GIVEN / WHEN: a claim on a domain the list leaves out
      const unlisted = await bootRefusal(
        startServerWithSchema(
          allowedDomainsApp({
            listed: [LISTED_DOMAIN],
            claims: [{ domain: CLAIMED_DOMAIN, role: 'contributor' }],
          }),
          { mode: 'spawn' }
        )
      )
      // THEN: it refuses to start and names the domain
      expect(unlisted).toBeDefined()
      expect(unlisted).toContain('allowedEmailDomains')
      expect(unlisted).toContain(CLAIMED_DOMAIN)

      // WHEN / THEN: an empty list, an entry with an @ and a repeated entry refuse, each named
      const refusals: ReadonlyArray<readonly [readonly string[], string]> = [
        [[], 'lists no domain'],
        [[`@${LISTED_DOMAIN}`], `"@${LISTED_DOMAIN}"`],
        [[LISTED_DOMAIN, LISTED_DOMAIN.toUpperCase()], 'twice'],
      ]
      for (const [listed, named] of refusals) {
        const refusal = await bootRefusal(
          startServerWithSchema(allowedDomainsApp({ listed }), { mode: 'spawn' })
        )
        expect(refusal, JSON.stringify(listed)).toContain(named)
      }

      // CONTROL: a list naming the claimed domain starts
      await startServerWithSchema(
        allowedDomainsApp({ claims: [{ domain: CLAIMED_DOMAIN, role: 'contributor' }] })
      )
    }
  )

  test(
    'API-AUTH-ALLOWED-DOMAINS-006: with the list, a password sign-up of a listed address opens no session and that password signs in to nothing until the address is proved by its verification link, and requireEmailVerification false beside the list refuses to start naming both keys',
    { tag: ['@spec', '@domain:auth'] },
    async ({ request, startServerWithSchema, mailpit }) => {
      // GIVEN: the order book kept to the workshop's domains, whose password
      // strategy says nothing about verification
      await startServerWithSchema(allowedDomainsApp())

      // WHEN: Camille, who does not work there, types her colleague's address
      // of a listed domain with a password of her own
      const colleague = addressAt(mailpit, 'colleague', LISTED_DOMAIN)
      const typed = await request.post('/api/auth/sign-up/email', {
        data: { name: 'Bastien Leroy', email: colleague, password: PASSWORD },
      })
      expect(typed.status()).toBe(200)

      // THEN: the sign-up opens no session, and her password signs in to nothing
      expect(await sessionEmail(request)).toBeNull()
      const withPassword = await request.post('/api/auth/sign-in/email', {
        data: { email: colleague, password: PASSWORD },
      })
      expect(withPassword.status()).not.toBe(200)
      expect(await sessionEmail(request)).toBeNull()

      // CONTROL: Jules signs up with his own listed address, opens the
      // verification link mailed to it, and then signs in with his password
      const jules = addressAt(mailpit, 'jules', LISTED_DOMAIN)
      expect(
        (
          await request.post('/api/auth/sign-up/email', {
            data: { name: 'Jules Collègue', email: jules, password: PASSWORD },
          })
        ).status()
      ).toBe(200)
      expect(await sessionEmail(request)).toBeNull()
      // (matched on its subject: the list the helper polls carries no body)
      const verification = await mailpit.waitForEmail(
        (e) => e.To[0]?.Address === jules && /verif/i.test(e.Subject)
      )
      const href = (verification.HTML || verification.Text)
        .match(/https?:\/\/[^\s"'<>]*\/verify-email\?[^\s"'<>]+/)?.[0]
        ?.replaceAll('&amp;', '&')
      expect(href, 'the email carries a verification link').toBeDefined()
      const link = new URL(href!)
      await request.get(`${link.pathname}${link.search}`, { maxRedirects: 0 })
      await request.post('/api/auth/sign-out')
      await expectSignedInAs(request, jules)

      // WHEN / THEN: a strategy that turns verification off beside the list
      // refuses to start, naming both keys
      const base = allowedDomainsApp()
      const refusal = await bootRefusal(
        startServerWithSchema(
          {
            ...base,
            auth: {
              ...base.auth,
              strategies: [
                { type: 'emailAndPassword', requireEmailVerification: false },
                { type: 'magicLink' },
              ],
            },
          },
          { mode: 'spawn' }
        )
      )
      expect(refusal).toContain('requireEmailVerification')
      expect(refusal).toContain('allowedEmailDomains')
    }
  )

  test(
    'API-AUTH-ALLOWED-DOMAINS-007: a single sign-on provider asserting a listed address as unverified makes no account and opens no session, while the same address asserted verified signs in',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: the order book kept to the workshop's domains, whose people may
      // also sign in with the workshop's identity provider
      const provider = await createLocalOidcProvider()
      try {
        const base = allowedDomainsApp()
        await startServerWithSchema(
          {
            ...base,
            env: [{ key: 'OKTA_CLIENT_SECRET' }],
            auth: {
              ...base.auth,
              sso: [
                {
                  id: 'okta',
                  type: 'oidc',
                  label: 'Sign in with Okta',
                  domains: [LISTED_DOMAIN],
                  oidc: {
                    issuer: provider.issuer,
                    clientId: provider.clientId,
                    clientSecret: '$env.OKTA_CLIENT_SECRET',
                  },
                },
              ],
            },
          },
          { env: { OKTA_CLIENT_SECRET: provider.clientSecret } }
        )
        const lea = { sub: 'okta|00u1lea', email: `lea.roux@${LISTED_DOMAIN}`, name: 'Léa Roux' }

        // WHEN: the provider vouches for Léa's listed address without saying it is verified
        provider.signInAs({ ...lea, email_verified: false })
        const unverified = await signInThroughProvider(page, { providerId: 'okta' })

        // THEN: the sign-in fails, no session opens and no account is made
        expect(unverified.path).toBe(SSO_ERROR_PATH)
        expect(await sessionUserOf(page)).toBeNull()
        expect(await accountsWithEmail(executeQuery, lea.email)).toHaveLength(0)

        // CONTROL: the same address asserted verified signs in
        provider.signInAs({ ...lea, email_verified: true })
        expect((await signInThroughProvider(page, { providerId: 'okta' })).path).toBe(
          SSO_SUCCESS_PATH
        )
        expect((await sessionUserOf(page))?.email).toBe(lea.email)
      } finally {
        await provider.close()
      }
    }
  )

  test(
    'API-AUTH-ALLOWED-DOMAINS-008: a refresh grant for an account of an unlisted domain mints no token and introspection answers its access token inactive, while a listed account refresh mints one',
    { tag: ['@spec', '@domain:auth'] },
    async ({ request, startServerWithSchema, mailpit, oauthClient }) => {
      // GIVEN: Yanis authorises his invoicing assistant on the MCP endpoint,
      // with a refresh token, before the order book keeps to its domains
      const env = { MCP_ENABLED: 'true', MCP_AUTH_STRATEGY: 'oauth2' }
      await startServerWithSchema(allowedDomainsApp({ listed: undefined }), { mode: 'spawn', env })
      const yanis = addressAt(mailpit, 'yanis', OUTSIDE_DOMAIN)
      expect(
        (
          await request.post('/api/auth/sign-up/email', {
            data: { name: 'Yanis Ferrand', email: yanis, password: PASSWORD },
          })
        ).status()
      ).toBe(200)
      await expectSignedInAs(request, yanis)
      const yanisTokens = await mintMcpTokens(request, oauthClient)
      await request.post('/api/auth/sign-out')

      // AND: the order book now lists the workshop's two domains (same database)
      await startServerWithSchema(allowedDomainsApp(), { mode: 'spawn', env })

      // WHEN: his assistant refreshes its token, and the token is introspected
      const refreshed = await refreshGrant(request, yanisTokens)
      const introspected = await introspectionOf(request, yanisTokens)

      // THEN: no token is minted, and the access token is answered inactive
      expect(refreshed.accessToken).toBeUndefined()
      expect(introspected.active).toBe(false)

      // CONTROL: Élise, of a listed domain, authorises the same assistant;
      // its refresh mints a token and its access token is active
      const elise = addressAt(mailpit, 'elise', CLAIMED_DOMAIN)
      expect(
        (
          await request.post('/api/auth/sign-up/email', {
            data: { name: 'Élise Marceau', email: elise, password: PASSWORD },
          })
        ).status()
      ).toBe(200)
      await expectSignedInByMailedCode(request, mailpit, elise)
      // (the same assistant: the harness's registrar is of no listed domain)
      const eliseTokens = await mintMcpTokens(request, oauthClient, {
        client_id: yanisTokens.clientId,
        client_secret: yanisTokens.clientSecret,
      })
      expect((await introspectionOf(request, eliseTokens)).active).toBe(true)
      expect((await refreshGrant(request, eliseTokens)).accessToken).toBeDefined()
    }
  )

  test(
    'API-AUTH-ALLOWED-DOMAINS-009: an administrator change of an account email and a person own change of address to an unlisted domain are refused and mail nothing, and a bootstrap administrator whose address is outside the list refuses to start naming it',
    { tag: ['@spec', '@domain:auth'] },
    async ({ request, playwright, startServerWithSchema, executeQuery, mailpit }) => {
      // GIVEN: the order book kept to the workshop's domains and its
      // administrator's, and Élise, of a listed domain, signed in
      const operatorDomain = OPERATOR.email.split('@')[1]!
      await startServerWithSchema(
        allowedDomainsApp({
          listed: [CLAIMED_DOMAIN, LISTED_DOMAIN, operatorDomain],
          apiKeys: true,
        }),
        { adminBootstrap: OPERATOR }
      )
      const elise = addressAt(mailpit, 'elise', CLAIMED_DOMAIN)
      expect(
        (
          await request.post('/api/auth/sign-up/email', {
            data: { name: 'Élise Marceau', email: elise, password: PASSWORD },
          })
        ).status()
      ).toBe(200)
      await expectSignedInByMailedCode(request, mailpit, elise)
      const eliseId = (
        (await executeQuery('SELECT id FROM auth."user" WHERE lower(email) = lower($1)', [elise]))
          .rows[0] as { readonly id: string }
      ).id
      const outside = addressAt(mailpit, 'elise-freelance', OUTSIDE_DOMAIN)
      const storedEmail = async () =>
        (
          (await executeQuery('SELECT email FROM auth."user" WHERE id = $1', [eliseId]))
            .rows[0] as { readonly email: string }
        ).email.toLowerCase()

      // WHEN: Élise changes her address to one of an unlisted domain
      const ownChange = await request.post('/api/auth/change-email', {
        data: { newEmail: outside, callbackURL: '/' },
      })

      // THEN: it is refused, her address is unchanged, and nothing is mailed to the new one
      expect(ownChange.status()).toBe(400)
      expect(await storedEmail()).toBe(elise.toLowerCase())

      // WHEN: the administrator sets that address on Élise's account
      const origin = new URL((await request.get('/api/auth/get-session')).url()).origin
      const adele = await playwright.request.newContext({ baseURL: origin })
      await expectSignedInAs(adele, OPERATOR.email, OPERATOR.password)
      const adminChange = await adele.post('/api/auth/admin/update-user', {
        data: { userId: eliseId, data: { email: outside } },
      })

      // THEN: it is refused, and her address is unchanged
      expect(adminChange.status()).toBe(400)
      expect(await storedEmail()).toBe(elise.toLowerCase())
      expect(await mailTo(mailpit, outside)).toHaveLength(0)

      // CONTROL: the administrator moves her to another listed address
      const listedAgain = addressAt(mailpit, 'elise-studio', LISTED_DOMAIN)
      const allowed = await adele.post('/api/auth/admin/update-user', {
        data: { userId: eliseId, data: { email: listedAgain } },
      })
      expect(allowed.status()).toBe(200)
      expect(await storedEmail()).toBe(listedAgain.toLowerCase())
      await adele.dispose()

      // WHEN / THEN: an instance whose bootstrap administrator's address is
      // outside the list refuses to start, naming the list
      const refusal = await bootRefusal(
        startServerWithSchema(allowedDomainsApp(), {
          mode: 'spawn',
          freshDatabase: true,
          adminBootstrap: OPERATOR,
        })
      )
      expect(refusal).toContain('allowedEmailDomains')
      expect(refusal).toContain(operatorDomain)
    }
  )

  test(
    'API-AUTH-ALLOWED-DOMAINS-010: an open realtime connection of an account whose address has left the listed domains is closed and carries no later change, while a listed account connection keeps carrying them',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, browser, startServerWithSchema, executeQuery, mailpit }) => {
      // GIVEN: Élise, of a listed domain, watching the order book live
      await startServerWithSchema(allowedDomainsApp())
      const elise = addressAt(mailpit, 'elise', CLAIMED_DOMAIN)
      expect(
        (
          await page.request.post('/api/auth/sign-up/email', {
            data: { name: 'Élise Marceau', email: elise, password: PASSWORD },
          })
        ).status()
      ).toBe(200)
      await expectSignedInByMailedCode(page.request, mailpit, elise)
      await page.goto('/')
      await openOrdersSocket(page)

      // AND: Bastien, of the other listed domain, in a browser of his own
      const bastienContext = await browser.newContext({ baseURL: new URL(page.url()).origin })
      const bastien = addressAt(mailpit, 'bastien', LISTED_DOMAIN)
      expect(
        (
          await bastienContext.request.post('/api/auth/sign-up/email', {
            data: { name: 'Bastien Leroy', email: bastien, password: PASSWORD },
          })
        ).status()
      ).toBe(200)
      await expectSignedInByMailedCode(bastienContext.request, mailpit, bastien)
      const placeOrder = async (reference: string) =>
        expect(
          (
            await bastienContext.request.post('/api/tables/orders/records', {
              data: { fields: { reference } },
            })
          ).status()
        ).toBe(201)

      // CONTROL: an order Bastien places reaches Élise's connection
      await placeOrder('CMD-2026-0501')
      await expect.poll(() => socketFrames(page)).toContain('CMD-2026-0501')

      // WHEN: Élise's address moves to an unlisted domain, and Bastien places another order
      await executeQuery('UPDATE auth."user" SET email = $1 WHERE lower(email) = lower($2)', [
        addressAt(mailpit, 'elise-freelance', OUTSIDE_DOMAIN),
        elise,
      ])
      await placeOrder('CMD-2026-0502')

      // THEN: her connection is closed and never carries the second order
      await expect.poll(() => socketCloseCode(page)).toBeDefined()
      expect(await socketFrames(page)).not.toContain('CMD-2026-0502')
      await bastienContext.close()
    }
  )

  test(
    'API-AUTH-ALLOWED-DOMAINS-011: a listed domain holding a character outside ASCII refuses to start asking for its xn-- form, and an address whose domain only lowercases into a listed one is refused as an address of any other domain',
    { tag: ['@spec', '@domain:auth'] },
    async ({ request, startServerWithSchema, executeQuery, mailpit }) => {
      // GIVEN / WHEN: the list names a domain written with an accented letter
      const accented = await bootRefusal(
        startServerWithSchema(
          allowedDomainsApp({ listed: [CLAIMED_DOMAIN, 'crème-reliure.example'] }),
          {
            mode: 'spawn',
          }
        )
      )
      // THEN: it refuses to start, naming the domain and asking for its xn-- form
      expect(accented).toContain('crème-reliure.example')
      expect(accented).toContain('xn--')

      // GIVEN: the order book listing a domain with a k in it
      const kraft = 'kraft-reliure.example'
      await startServerWithSchema(allowedDomainsApp({ listed: [CLAIMED_DOMAIN, kraft] }))

      // WHEN: someone signs up with the Kelvin sign in place of that k
      const lookAlike = addressAt(mailpit, 'pierre', 'Kraft-reliure.example')
      const refused = await request.post('/api/auth/sign-up/email', {
        data: { name: 'Pierre Kraft', email: lookAlike, password: PASSWORD },
      })

      // THEN: it is refused, and no account is made
      expect(refused.status()).not.toBe(200)
      expect(await storedRole(executeQuery, lookAlike)).toBeUndefined()
      expect(await storedRole(executeQuery, lookAlike.toLowerCase())).toBeUndefined()

      // CONTROL: the plain address of the listed domain signs up
      const plain = await request.post('/api/auth/sign-up/email', {
        data: {
          name: 'Pierre Kraft',
          email: addressAt(mailpit, 'pierre', kraft),
          password: PASSWORD,
        },
      })
      expect(plain.status()).toBe(200)
    }
  )

  test(
    'API-AUTH-ALLOWED-DOMAINS-012: a single sign-on provider signs in no existing account whose address is outside its own domains, which keeps its credentials and is answered as an address with no account, while an address on its domains signs in',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema, executeQuery, mailpit }) => {
      // GIVEN: the order book kept to the workshop's domains, whose studio
      // people sign in with the studio's identity provider (it speaks for
      // the studio's domain only)
      const provider = await createLocalOidcProvider()
      try {
        const base = allowedDomainsApp()
        await startServerWithSchema(
          {
            ...base,
            env: [{ key: 'OKTA_CLIENT_SECRET' }],
            auth: {
              ...base.auth,
              sso: [
                {
                  id: 'okta',
                  type: 'oidc',
                  label: 'Sign in with Okta',
                  domains: [LISTED_DOMAIN],
                  oidc: {
                    issuer: provider.issuer,
                    clientId: provider.clientId,
                    clientSecret: '$env.OKTA_CLIENT_SECRET',
                  },
                },
              ],
            },
          },
          { env: { OKTA_CLIENT_SECRET: provider.clientSecret } }
        )

        // AND: Élise, of the workshop's other listed domain, has her own
        // proved password account
        const elise = addressAt(mailpit, 'elise', CLAIMED_DOMAIN)
        expect(
          (
            await page.request.post('/api/auth/sign-up/email', {
              data: { name: 'Élise Marceau', email: elise, password: PASSWORD },
            })
          ).status()
        ).toBe(200)
        await expectSignedInByMailedCode(page.request, mailpit, elise)
        await signOutOf(page)
        const eliseId = (await accountsWithEmail(executeQuery, elise))[0]!.id
        const credentialsBefore = await linkedProvidersOf(executeQuery, eliseId)

        // WHEN: the studio's provider vouches for Élise's address, asserted verified
        provider.signInAs({
          sub: 'okta|00u9elise',
          email: elise,
          name: 'E. Marceau (studio)',
          email_verified: true,
        })
        const existing = await signInThroughProvider(page, { providerId: 'okta' })

        // THEN: no session opens, and her account is as it was: no provider
        // identity attached to it, its name untouched
        expect(existing.path).toBe(SSO_ERROR_PATH)
        expect(await sessionUserOf(page)).toBeNull()
        expect(await linkedProvidersOf(executeQuery, eliseId)).toEqual(credentialsBefore)
        expect((await accountsWithEmail(executeQuery, elise))[0]?.name).toBe('Élise Marceau')

        // AND: it is answered exactly as the same sign-in for an address of
        // that domain with no account, which makes no account either
        const noe = addressAt(mailpit, 'noe', CLAIMED_DOMAIN)
        provider.signInAs({
          sub: 'okta|00u9noe',
          email: noe,
          name: 'Noé Garnier',
          email_verified: true,
        })
        const unknown = await signInThroughProvider(page, { providerId: 'okta' })
        expect(existing).toEqual(unknown)
        expect(await accountsWithEmail(executeQuery, noe)).toHaveLength(0)

        // CONTROL: an address on the provider's own domain, asserted verified, signs in
        const lea = { sub: 'okta|00u9lea', email: `lea.roux@${LISTED_DOMAIN}`, name: 'Léa Roux' }
        provider.signInAs({ ...lea, email_verified: true })
        expect((await signInThroughProvider(page, { providerId: 'okta' })).path).toBe(
          SSO_SUCCESS_PATH
        )
        expect((await sessionUserOf(page))?.email).toBe(lea.email)
      } finally {
        await provider.close()
      }
    }
  )

  test(
    'API-AUTH-ALLOWED-DOMAINS-013: with the list, a SAML provider signed assertion signs in an address on its own domains, while an address of a listed domain outside them makes no account and opens no session, and a provider with no domains or a domain the list does not name refuses to start naming it',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: the order book kept to the workshop's domains, whose studio
      // people sign in with the studio's SAML provider (it speaks for the
      // studio's domain only)
      const idp = await createLocalSamlIdp()
      const base = allowedDomainsApp()
      const withSaml = (provider: { readonly domains?: readonly string[] }) => ({
        ...base,
        env: [{ key: 'STUDIO_SAML_CERT' }],
        auth: {
          ...base.auth,
          sso: [
            {
              id: 'studio-saml',
              type: 'saml',
              label: 'Studio account',
              ...provider,
              saml: {
                entityId: idp.entityId,
                entryPoint: idp.entryPoint,
                cert: '$env.STUDIO_SAML_CERT',
              },
            },
          ],
        },
      })
      const env = { STUDIO_SAML_CERT: idp.certificate }
      try {
        await startServerWithSchema(withSaml({ domains: [LISTED_DOMAIN] }) as never, { env })

        // WHEN: the provider signs an assertion for Léa, of the studio's domain
        const lea = { email: `lea.roux@${LISTED_DOMAIN}`, firstName: 'Léa', lastName: 'Roux' }
        idp.signInAs(lea)
        const onItsDomain = await signInThroughProvider(page, { providerId: 'studio-saml' })

        // THEN: the signed assertion proves her address, and she signs in
        expect(onItsDomain.path).toBe(SSO_SUCCESS_PATH)
        expect((await sessionUserOf(page))?.email).toBe(lea.email)
        await signOutOf(page)

        // WHEN: it signs an assertion for Noé, of a listed domain it does not speak for
        const noe = {
          email: `noe.garnier@${CLAIMED_DOMAIN}`,
          firstName: 'Noé',
          lastName: 'Garnier',
        }
        idp.signInAs(noe)
        const outsideItsDomains = await signInThroughProvider(page, { providerId: 'studio-saml' })

        // THEN: no account is made and no session opens
        expect(outsideItsDomains.path).toBe(SSO_ERROR_PATH)
        expect(await sessionUserOf(page)).toBeNull()
        expect(await accountsWithEmail(executeQuery, noe.email)).toHaveLength(0)

        // WHEN / THEN: a provider declaring no domains refuses to start, naming it
        const undeclared = await bootRefusal(
          startServerWithSchema(withSaml({}) as never, { mode: 'spawn', env, freshDatabase: true })
        )
        expect(undeclared).toContain('studio-saml')

        // WHEN / THEN: a provider naming a domain the list does not name refuses to start, naming it
        const unlisted = await bootRefusal(
          startServerWithSchema(withSaml({ domains: [OUTSIDE_DOMAIN] }) as never, {
            mode: 'spawn',
            env,
            freshDatabase: true,
          })
        )
        expect(unlisted).toContain('studio-saml')
        expect(unlisted).toContain(OUTSIDE_DOMAIN)
      } finally {
        await idp.close()
      }
    }
  )

  test(
    'API-AUTH-ALLOWED-DOMAINS-014: a refresh grant for an account of an unlisted domain mints no token when its client named no resource, as when it named one, while a listed account refresh without a resource mints one',
    { tag: ['@spec', '@domain:auth'] },
    async ({ request, startServerWithSchema, mailpit, oauthClient }) => {
      // GIVEN: Yanis authorises his invoicing assistant with a refresh
      // token, the assistant naming no resource, before the order book keeps
      // to its domains
      const env = { MCP_ENABLED: 'true', MCP_AUTH_STRATEGY: 'oauth2' }
      await startServerWithSchema(allowedDomainsApp({ listed: undefined }), { mode: 'spawn', env })
      const yanis = addressAt(mailpit, 'yanis', OUTSIDE_DOMAIN)
      expect(
        (
          await request.post('/api/auth/sign-up/email', {
            data: { name: 'Yanis Ferrand', email: yanis, password: PASSWORD },
          })
        ).status()
      ).toBe(200)
      await expectSignedInAs(request, yanis)
      const yanisTokens = await mintMcpTokens(request, oauthClient, undefined, false)
      await request.post('/api/auth/sign-out')

      // AND: the order book now lists the workshop's two domains (same database)
      await startServerWithSchema(allowedDomainsApp(), { mode: 'spawn', env })

      // WHEN: his assistant refreshes its token, still naming no resource
      const refreshed = await refreshGrant(request, yanisTokens)

      // THEN: no token is minted, and his access token is answered inactive
      expect(refreshed.accessToken).toBeUndefined()
      expect((await introspectionOf(request, yanisTokens)).active).toBe(false)

      // CONTROL: Élise, of a listed domain, authorises the same assistant
      // naming no resource; its refresh mints a token
      const elise = addressAt(mailpit, 'elise', CLAIMED_DOMAIN)
      expect(
        (
          await request.post('/api/auth/sign-up/email', {
            data: { name: 'Élise Marceau', email: elise, password: PASSWORD },
          })
        ).status()
      ).toBe(200)
      await expectSignedInByMailedCode(request, mailpit, elise)
      const eliseTokens = await mintMcpTokens(
        request,
        oauthClient,
        { client_id: yanisTokens.clientId, client_secret: yanisTokens.clientSecret },
        false
      )
      expect((await refreshGrant(request, eliseTokens)).accessToken).toBeDefined()
    }
  )

  test(
    'API-AUTH-ALLOWED-DOMAINS-015: with the list, an account of a listed domain whose address was never proved has its session and API key answered as no credential and its password opens nothing, until a mailed code proves the address and signs it in',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, request, startServerWithSchema, executeQuery, mailpit }) => {
      // GIVEN: before the order book keeps to its domains, and before it asks
      // for a proved address, Bastien signs up with an address of the
      // studio's domain he never proves, and makes a key for his script
      await startServerWithSchema(allowedDomainsApp({ listed: undefined, apiKeys: true }))
      const bastien = addressAt(mailpit, 'bastien', LISTED_DOMAIN)
      const signedUp = await request.post('/api/auth/sign-up/email', {
        data: { name: 'Bastien Leroy', email: bastien, password: PASSWORD },
      })
      expect(signedUp.status()).toBe(200)
      const cookie = signedUp
        .headersArray()
        .filter((header) => header.name.toLowerCase() === 'set-cookie')
        .map((header) => header.value.split(';')[0])
        .join('; ')
      const created = await request.post('/api/auth/api-key/create', {
        data: { name: 'Order export script' },
      })
      expect(created.status()).toBe(200)
      const key = ((await created.json()) as { readonly key: string }).key
      await request.post('/api/auth/sign-out')
      await executeQuery(`INSERT INTO orders (reference) VALUES ('CMD-2026-0718')`)
      const proved = await executeQuery(
        'SELECT email_verified FROM auth."user" WHERE lower(email) = lower($1)',
        [bastien]
      )
      expect((proved.rows[0] as { readonly email_verified: boolean }).email_verified).toBe(false)

      // AND: the order book now lists the workshop's two domains (same database)
      await startServerWithSchema(allowedDomainsApp({ apiKeys: true }))
      await page.goto('/')
      const bare = await playwrightRequest.newContext({ baseURL: new URL(page.url()).origin })
      const ORDERS = '/api/tables/orders/records'
      const anonymous = await bare.get(ORDERS)

      // WHEN: his session cookie and his key are used again, from a context
      // that carries nothing else
      const bySession = await bare.get(ORDERS, { headers: { cookie } })
      const byKey = await bare.get(ORDERS, { headers: { 'x-api-key': key } })

      // THEN: each is answered as the same request with no credential
      expect(bySession.status()).toBe(anonymous.status())
      expect(await bySession.text()).toBe(await anonymous.text())
      expect(byKey.status()).toBe(anonymous.status())
      expect(await byKey.text()).toBe(await anonymous.text())
      const session = await bare.get('/api/auth/get-session', { headers: { cookie } })
      expect(session.status() === 200 ? ((await session.json())?.user ?? null) : null).toBeNull()

      // AND: his password opens nothing
      expect(await passwordOpensSession(bare, bastien, PASSWORD)).toBe(false)
      await bare.dispose()

      // CONTROL: once a mailed code proves his address, he signs in and reads the orders
      await expectSignedInByMailedCode(request, mailpit, bastien)
      const read = await request.get(ORDERS)
      expect(read.status()).toBe(200)
      expect(await read.text()).toContain('CMD-2026-0718')
    }
  )

  test(
    'API-AUTH-ALLOWED-DOMAINS-016: with the list, a returning single sign-on whose provider proves the address on its own domains marks it proved and opens the session, so an account the provider made before the list keeps signing in, while a returning sign-on asserting the address unverified changes nothing',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: the order book before it keeps to its domains, whose studio
      // people sign in with the studio's identity provider (it speaks for
      // the studio's domain only)
      const provider = await createLocalOidcProvider()
      try {
        const withOkta = (listed: boolean) => {
          const base = listed ? allowedDomainsApp() : allowedDomainsApp({ listed: undefined })
          return {
            ...base,
            env: [{ key: 'OKTA_CLIENT_SECRET' }],
            auth: {
              ...base.auth,
              sso: [
                {
                  id: 'okta',
                  type: 'oidc',
                  label: 'Sign in with Okta',
                  domains: [LISTED_DOMAIN],
                  oidc: {
                    issuer: provider.issuer,
                    clientId: provider.clientId,
                    clientSecret: '$env.OKTA_CLIENT_SECRET',
                  },
                },
              ],
            },
          }
        }
        const env = { OKTA_CLIENT_SECRET: provider.clientSecret }
        await startServerWithSchema(withOkta(false) as never, { env })

        // AND: Léa's account was made by her first sign-on through the
        // provider, and is stored unproved, as an account single sign-on made may be
        const lea = { sub: 'okta|00u7lea', email: `lea.retour@${LISTED_DOMAIN}`, name: 'Léa Roux' }
        provider.signInAs({ ...lea, email_verified: true })
        expect((await signInThroughProvider(page, { providerId: 'okta' })).path).toBe(
          SSO_SUCCESS_PATH
        )
        await signOutOf(page)
        await executeQuery(
          'UPDATE auth."user" SET email_verified = false WHERE lower(email) = lower($1)',
          [lea.email]
        )
        const provedOf = async (): Promise<boolean> =>
          (
            (
              await executeQuery(
                'SELECT email_verified FROM auth."user" WHERE lower(email) = lower($1)',
                [lea.email]
              )
            ).rows[0] as { readonly email_verified: boolean }
          ).email_verified

        // AND: the operator now keeps the order book to the workshop's two
        // domains (same database)
        await startServerWithSchema(withOkta(true) as never, { env })

        // WHEN: Léa signs on again, the provider asserting her address unverified
        provider.signInAs({ ...lea, email_verified: false })
        const unproved = await signInThroughProvider(page, { providerId: 'okta' })

        // THEN: no session opens and her address stays unproved
        expect(unproved.path).toBe(SSO_ERROR_PATH)
        expect(await sessionUserOf(page)).toBeNull()
        expect(await provedOf()).toBe(false)

        // WHEN: she signs on again, the provider asserting her address verified
        provider.signInAs({ ...lea, email_verified: true })
        const proved = await signInThroughProvider(page, { providerId: 'okta' })

        // THEN: her address is marked proved and she is signed in to her own account
        expect(proved.path).toBe(SSO_SUCCESS_PATH)
        expect((await sessionUserOf(page))?.email).toBe(lea.email)
        expect(await provedOf()).toBe(true)
        expect(await accountsWithEmail(executeQuery, lea.email)).toHaveLength(1)
      } finally {
        await provider.close()
      }
    }
  )

  test(
    'API-AUTH-ALLOWED-DOMAINS-017: with the list, a single sign-on for an existing account outside the provider domains lands on exactly the same address, error and description included, as one for an address with no account, through an OIDC provider and through a SAML provider',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema, executeQuery, mailpit }) => {
      // GIVEN: the order book kept to the workshop's domains, whose studio
      // people sign in with the studio's OIDC provider, or, on the next
      // boot, its SAML provider (each speaks for the studio's domain only)
      const oidc = await createLocalOidcProvider()
      const saml = await createLocalSamlIdp()
      try {
        const base = allowedDomainsApp()
        const withProvider = (provider: Record<string, unknown>, secret: string) => ({
          ...base,
          env: [{ key: secret }],
          auth: { ...base.auth, sso: [{ domains: [LISTED_DOMAIN], ...provider }] },
        })
        const withOidc = withProvider(
          {
            id: 'okta',
            type: 'oidc',
            label: 'Sign in with Okta',
            oidc: {
              issuer: oidc.issuer,
              clientId: oidc.clientId,
              clientSecret: '$env.OKTA_CLIENT_SECRET',
            },
          },
          'OKTA_CLIENT_SECRET'
        )
        const withSaml = withProvider(
          {
            id: 'studio-saml',
            type: 'saml',
            label: 'Studio account',
            saml: {
              entityId: saml.entityId,
              entryPoint: saml.entryPoint,
              cert: '$env.STUDIO_SAML_CERT',
            },
          },
          'STUDIO_SAML_CERT'
        )
        await startServerWithSchema(withOidc as never, {
          env: { OKTA_CLIENT_SECRET: oidc.clientSecret },
        })

        // AND: Élise, of the workshop's other listed domain, has her own
        // proved password account
        const elise = addressAt(mailpit, 'elise-same', CLAIMED_DOMAIN)
        expect(
          (
            await page.request.post('/api/auth/sign-up/email', {
              data: { name: 'Élise Marceau', email: elise, password: PASSWORD },
            })
          ).status()
        ).toBe(200)
        await expectSignedInByMailedCode(page.request, mailpit, elise)
        await signOutOf(page)
        const noe = addressAt(mailpit, 'noe-same', CLAIMED_DOMAIN)

        /** The whole address a refused sign-on lands on: path, error and description. */
        const landedOn = async (providerId: string): Promise<string> => {
          const result = await signInThroughProvider(page, { providerId })
          expect(result.path).toBe(SSO_ERROR_PATH)
          expect(await sessionUserOf(page)).toBeNull()
          const landed = new URL(page.url())
          return `${landed.pathname}${landed.search}`
        }

        // WHEN: the OIDC provider vouches for Élise's address, then for Noé's
        // (no account), each asserted verified
        oidc.signInAs({ sub: 'okta|00u5elise', email: elise, name: 'Élise', email_verified: true })
        const oidcExisting = await landedOn('okta')
        oidc.signInAs({ sub: 'okta|00u5noe', email: noe, name: 'Noé', email_verified: true })
        const oidcUnknown = await landedOn('okta')

        // THEN: both land on the same address, error and description included
        expect(oidcExisting).toBe(oidcUnknown)

        // WHEN: on the SAML boot (same database), the SAML provider signs an
        // assertion for Élise, then for Noé
        await startServerWithSchema(withSaml as never, {
          env: { STUDIO_SAML_CERT: saml.certificate },
        })
        saml.signInAs({ email: elise, firstName: 'Élise', lastName: 'Marceau' })
        const samlExisting = await landedOn('studio-saml')
        saml.signInAs({ email: noe, firstName: 'Noé', lastName: 'Garnier' })
        const samlUnknown = await landedOn('studio-saml')

        // THEN: both land on the same address too, and neither made an account
        expect(samlExisting).toBe(samlUnknown)
        expect(await accountsWithEmail(executeQuery, noe)).toHaveLength(0)
        expect(await accountsWithEmail(executeQuery, elise)).toHaveLength(1)
      } finally {
        await oidc.close()
        await saml.close()
      }
    }
  )
})
