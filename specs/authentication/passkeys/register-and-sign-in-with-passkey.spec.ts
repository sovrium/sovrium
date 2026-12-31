/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { request as playwrightRequest } from '@playwright/test'
import { test, expect } from '@/specs/fixtures'
import { waitForIslandReady } from '@/specs/fixtures/island'
import {
  PASSKEY_SERVER_ENV,
  listedPasskeys,
  passkeyPages,
  registerPasskeyFromAccountPage,
  sessionEmailOf,
  signInWithPasskey,
} from '@/specs/fixtures/passkeys'
import {
  addVirtualAuthenticator,
  type AuthenticatorAlgorithm,
  type VirtualAuthenticator,
} from '@/specs/fixtures/webauthn'
import type { MailpitHelper } from '@/specs/fixtures/email'
import type { Page } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for passkey registration and sign-in
 *
 * Source story: docs/user-stories/as-developer/authentication/passkeys.md (US-AUTH-PASSKEYS-001)
 * Schema: src/domain/models/app/auth/passkeys.ts (`auth.passkeys`), the
 *   `registerPasskey` method and `passkey` strategy on the auth action
 *
 * WebAuthn runs against Chromium's virtual authenticator (CDP `WebAuthn`
 * domain): a real `navigator.credentials` ceremony, no hardware. To prove a
 * sign-in used the passkey rather than a surviving cookie, the specs clear the
 * context's cookies — never the authenticator — before signing back in.
 */

const ELODIE = {
  email: 'elodie.bernard@acme.example',
  password: 'Glycine-Pont-58!',
  name: 'Élodie Bernard',
} as const

const passkeyApp = {
  name: 'acme-back-office',
  auth: {
    strategies: [{ type: 'emailAndPassword' }],
    passkeys: { rpName: 'Acme Back Office' },
  },
  pages: passkeyPages,
} as const

/** -001: register from the account page; the device holds it for this host. */
const expectPasskeyRegistered = async (
  page: Page,
  authenticator: VirtualAuthenticator
): Promise<void> => {
  await registerPasskeyFromAccountPage(page)
  const held = await authenticator.credentials()
  expect(held).toHaveLength(1)
  expect(held[0]?.rpId).toBe(new URL(page.url()).hostname)
  expect(await listedPasskeys(page)).toHaveLength(1)
}

/** -002: signed out, the passkey button signs the same user back in. */
const expectPasskeySignsBackIn = async (
  page: Page,
  authenticator: VirtualAuthenticator,
  email: string = ELODIE.email
): Promise<void> => {
  const before = (await authenticator.credentials())[0]?.signCount ?? 0
  await page.context().clearCookies()
  expect(await sessionEmailOf(page)).toBeNull()

  await signInWithPasskey(page)
  expect(await sessionEmailOf(page)).toBe(email)
  expect((await authenticator.credentials())[0]?.signCount ?? 0).toBeGreaterThan(before)
}

/** -003: the password still works beside the passkey. */
const expectPasswordStillWorks = async (page: Page): Promise<void> => {
  await page.context().clearCookies()
  const response = await page.request.post('/api/auth/sign-in/email', {
    data: { email: ELODIE.email, password: ELODIE.password },
  })
  expect(response.status()).toBe(200)
  expect(await sessionEmailOf(page)).toBe(ELODIE.email)
}

/**
 * -005: with `BASE_URL` naming another origin (no port), the relying party is
 * pinned to it, so a ceremony run from this page's origin is refused and no
 * passkey is stored. The page and the pinned host share `localhost`, so only
 * the origin check can refuse it.
 */
const expectForeignOriginCeremonyRefused = async (page: Page): Promise<void> => {
  await page.goto('/account')
  await waitForIslandReady(page, '[data-island="auth-form"]')
  await page.getByRole('button', { name: 'Add a passkey' }).click()
  await expect(page.getByRole('alert')).toContainText('not added')
  expect(await listedPasskeys(page)).toHaveLength(0)
}

/** The same app with self-service API keys on, so a key can be minted and presented. */
const passkeyAppWithKeys = {
  ...passkeyApp,
  auth: { ...passkeyApp.auth, apiKeys: true },
} as const

/**
 * -006: a key minted by a signed-in user, presented from a context with no
 * cookie jar of its own, asks to enrol a passkey. Both halves of the
 * ceremony answer 404 and the account holds no passkey afterwards; the same
 * user's session still opens the ceremony (control).
 */
const expectKeyCannotEnrolPasskey = async (page: Page): Promise<void> => {
  const minted = await page.request.post('/api/auth/api-key/create', {
    data: { name: 'Reporting script' },
  })
  expect(minted.status()).toBe(200)
  const { key } = (await minted.json()) as { readonly key: string }
  await page.goto('/account')
  const bare = await playwrightRequest.newContext({ baseURL: new URL(page.url()).origin })
  const asKey = { 'x-api-key': key }

  // (control) the key is valid: it stands for this user
  const session = await bare.get('/api/auth/get-session', { headers: asKey })
  expect(((await session.json()) as { user?: { email?: string } } | null)?.user?.email).toBe(
    await sessionEmailOf(page)
  )

  const options = await bare.get('/api/auth/passkey/generate-register-options', {
    headers: asKey,
  })
  const verified = await bare.post('/api/auth/passkey/verify-registration', {
    headers: asKey,
    data: {
      name: 'Attacker laptop',
      response: {
        id: 'cmVwbGF5ZWQtY3JlZGVudGlhbA',
        rawId: 'cmVwbGF5ZWQtY3JlZGVudGlhbA',
        type: 'public-key',
        response: { clientDataJSON: 'e30', attestationObject: 'o2NmbXRkbm9uZQ' },
        clientExtensionResults: {},
      },
    },
  })
  expect(options.status()).toBe(404)
  expect(verified.status()).toBe(404)
  expect(await listedPasskeys(page)).toHaveLength(0)

  // (control) the user's own session still opens the ceremony
  expect((await page.request.get('/api/auth/passkey/generate-register-options')).status()).toBe(200)
}

/** -007: adding a passkey mails the account a notice with the not-you advice. */
const expectPasskeyNoticeMailed = async (
  mailpit: { waitForEmail: MailpitHelper['waitForEmail'] },
  address: string
): Promise<void> => {
  const notice = await mailpit.waitForEmail(
    (e) => e.To[0]?.Address === address && /new passkey/i.test(e.Subject)
  )
  expect(notice.Subject).toBe('A new passkey was added to your acme-back-office account')
  const body = notice.Text || notice.HTML
  expect(body).toMatch(/remove/i)
  expect(body).toMatch(/password/i)
}

/**
 * -009, -010: a device limited to one signature algorithm registers a key of
 * that type, and the key signs its owner back in. The key type is read off the
 * device, so the ceremony cannot quietly fall back to another algorithm.
 */
const expectKeySignsBackIn = async (
  page: Page,
  algorithm: AuthenticatorAlgorithm,
  keyType: string,
  email: string = ELODIE.email
): Promise<void> => {
  const authenticator = await addVirtualAuthenticator(page, { algorithm })
  await expectPasskeyRegistered(page, authenticator)
  expect((await authenticator.credentials())[0]?.keyType).toBe(keyType)
  await expectPasskeySignsBackIn(page, authenticator, email)
  await authenticator.remove()
}

const PINNED_ELSEWHERE_ENV = { ...PASSKEY_SERVER_ENV, BASE_URL: 'http://localhost' } as const

test.describe('US-AUTH-PASSKEYS-001: Register and Sign In With Passkey', () => {
  test(
    'APP-AUTH-PASSKEYS-001: a signed-in user registers a passkey from the account page and the device holds it for this host',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema, signUp }) => {
      // GIVEN: passkeys enabled, Élodie signed in with her password, a device with no passkey
      await startServerWithSchema(passkeyApp, { env: PASSKEY_SERVER_ENV })
      await signUp(ELODIE)
      const authenticator = await addVirtualAuthenticator(page)

      // WHEN: she adds a passkey from the account page
      // THEN: the device holds one credential for this host, and her account lists it
      await expectPasskeyRegistered(page, authenticator)
    }
  )

  test(
    'APP-AUTH-PASSKEYS-002: after signing out the passkey button signs the same user back in without a password',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema, signUp }) => {
      // GIVEN: Élodie has registered a passkey on this device
      await startServerWithSchema(passkeyApp, { env: PASSKEY_SERVER_ENV })
      await signUp(ELODIE)
      const authenticator = await addVirtualAuthenticator(page)
      await registerPasskeyFromAccountPage(page)

      // WHEN: her cookies are gone and she presses the passkey button
      // THEN: she is signed in as herself, and the device counted a use of the key
      await expectPasskeySignsBackIn(page, authenticator)
    }
  )

  test(
    'APP-AUTH-PASSKEYS-003: the password keeps signing in beside the passkey',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema, signUp }) => {
      // GIVEN: Élodie has a password and a passkey
      await startServerWithSchema(passkeyApp, { env: PASSKEY_SERVER_ENV })
      await signUp(ELODIE)
      await addVirtualAuthenticator(page)
      await registerPasskeyFromAccountPage(page)

      // WHEN: she signs in with her password
      // THEN: it still works
      await expectPasswordStillWorks(page)
    }
  )

  test(
    'APP-AUTH-PASSKEYS-004: without passkeys enabled the passkey endpoints answer 404',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema, signUp }) => {
      // GIVEN: an app without auth.passkeys, and a signed-in user
      await startServerWithSchema({
        name: 'acme-back-office',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
      })
      await signUp(ELODIE)

      // WHEN: the passkey endpoints are called
      const options = await page.request.get('/api/auth/passkey/generate-authenticate-options')
      const list = await page.request.get('/api/auth/passkey/list-user-passkeys')
      const register = await page.request.get('/api/auth/passkey/generate-register-options')

      // THEN: none of them exists
      expect(options.status()).toBe(404)
      expect(list.status()).toBe(404)
      expect(register.status()).toBe(404)

      // THEN: the session itself is fine (positive control)
      expect(await sessionEmailOf(page)).toBe(ELODIE.email)
    }
  )

  test(
    'APP-AUTH-PASSKEYS-005: with BASE_URL set a passkey ceremony from any other origin is refused and nothing is stored',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema, signUp }) => {
      // GIVEN: passkeys enabled, BASE_URL naming http://localhost while the page runs on another port
      await startServerWithSchema(passkeyApp, { env: PINNED_ELSEWHERE_ENV })
      await signUp(ELODIE)
      await addVirtualAuthenticator(page)

      // WHEN: Élodie tries to add a passkey from this page
      // THEN: the server refuses the ceremony's origin and her account holds no passkey
      await expectForeignOriginCeremonyRefused(page)
    }
  )

  test(
    'APP-AUTH-PASSKEYS-006: an API key cannot enrol a passkey: both halves of the ceremony answer 404 and the account holds no passkey',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema, signUp }) => {
      // GIVEN: passkeys and API keys enabled, and Élodie, signed in, holding a key
      // for a reporting script (the key is what leaks; her device stays hers)
      await startServerWithSchema(passkeyAppWithKeys, { env: PASSKEY_SERVER_ENV })
      await signUp(ELODIE)

      // WHEN: someone holding only the key, with no session cookie, asks for
      // passkey registration options and then submits a registration
      // THEN: both answer 404, as for routes that do not exist, and her account
      // lists no passkey, while her own session still opens the ceremony
      await expectKeyCannotEnrolPasskey(page)
    }
  )

  test(
    'APP-AUTH-PASSKEYS-007: adding a passkey emails the account a notice saying what to do if it was not them',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema, signUp, mailpit }) => {
      // GIVEN: passkeys enabled, and Élodie, whose address reaches the test mailbox, signed in
      await startServerWithSchema(passkeyApp, { env: PASSKEY_SERVER_ENV })
      const elodie = mailpit.email('elodie')
      await signUp({ ...ELODIE, email: elodie })
      await addVirtualAuthenticator(page)

      // WHEN: she adds a passkey from the account page
      await registerPasskeyFromAccountPage(page)

      // THEN: she receives a notice that a passkey was added to her account,
      // which tells her to remove it and change her password if it was not her
      await expectPasskeyNoticeMailed(mailpit, elodie)
    }
  )

  test(
    'APP-AUTH-PASSKEYS-008: asking for passkey sign-in options is limited to 30 per client per window, and the 31st answers 429',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: passkeys enabled, and an anonymous visitor
      await startServerWithSchema(passkeyApp, {
        env: PASSKEY_SERVER_ENV,
        rateLimitWindowSeconds: 60,
      })

      // WHEN: the same client asks for sign-in options thirty-one times in a row
      const statuses: number[] = []
      for (let attempt = 0; attempt < 31; attempt++) {
        const response = await page.request.get('/api/auth/passkey/generate-authenticate-options')
        statuses.push(response.status())
        if (attempt === 30) {
          // THEN: the 31st carries Retry-After and the shared rate-limit envelope
          const retryAfter = response.headers()['retry-after']
          expect(retryAfter).toBeDefined()
          expect(parseInt(retryAfter!)).toBeGreaterThan(0)
          expect(await response.json()).toMatchObject({ success: false, code: 'RATE_LIMITED' })
        }
      }

      // THEN: the first thirty are answered and the 31st is throttled; both
      // halves asserted, so a server that refuses everything fails too
      expect(statuses.slice(0, 30)).toEqual(Array.from({ length: 30 }, () => 200))
      expect(statuses[30]).toBe(429)
    }
  )

  test(
    'APP-AUTH-PASSKEYS-009: a passkey made with ES256, as Touch ID, phones and most security keys make them, signs its owner back in',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema, signUp }) => {
      // GIVEN: passkeys enabled, Élodie signed in, and a device that only makes ES256 keys
      await startServerWithSchema(passkeyApp, { env: PASSKEY_SERVER_ENV })
      await signUp(ELODIE)

      // WHEN: she adds a passkey, signs out and presses the passkey button
      // THEN: the device holds an elliptic-curve key, and she is signed in as herself
      await expectKeySignsBackIn(page, 'ES256', 'ec')
    }
  )

  test(
    'APP-AUTH-PASSKEYS-010: a passkey made with RS256, as Windows Hello makes them, signs its owner back in',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema, signUp }) => {
      // GIVEN: passkeys enabled, Élodie signed in, and a device that only makes RS256 keys
      await startServerWithSchema(passkeyApp, { env: PASSKEY_SERVER_ENV })
      await signUp(ELODIE)

      // WHEN: she adds a passkey, signs out and presses the passkey button
      // THEN: the device holds an RSA key, and she is signed in as herself
      await expectKeySignsBackIn(page, 'RS256', 'rsa')
    }
  )

  test(
    'APP-AUTH-PASSKEYS-REGRESSION: a user registers a passkey signs out signs back in with it and still has their password',
    { tag: ['@regression', '@domain:auth'] },
    async ({ page, startServerWithSchema, signUp, mailpit }) => {
      await startServerWithSchema(passkeyApp, { env: PASSKEY_SERVER_ENV })
      await signUp(ELODIE)
      const authenticator = await addVirtualAuthenticator(page)

      await test.step('APP-AUTH-PASSKEYS-001: register from the account page', async () => {
        await expectPasskeyRegistered(page, authenticator)
      })

      await test.step('APP-AUTH-PASSKEYS-002: the passkey signs back in', async () => {
        await expectPasskeySignsBackIn(page, authenticator)
      })

      await test.step('APP-AUTH-PASSKEYS-003: the password still signs in', async () => {
        await expectPasswordStillWorks(page)
      })

      await authenticator.remove()

      await test.step('APP-AUTH-PASSKEYS-009: an ES256 passkey signs its owner back in', async () => {
        const karim = 'karim.haddad@acme.example'
        await signUp({ ...ELODIE, email: karim, name: 'Karim Haddad' })
        await expectKeySignsBackIn(page, 'ES256', 'ec', karim)
      })

      await test.step('APP-AUTH-PASSKEYS-010: an RS256 passkey signs its owner back in', async () => {
        const ines = 'ines.moreau@acme.example'
        await signUp({ ...ELODIE, email: ines, name: 'Inès Moreau' })
        await expectKeySignsBackIn(page, 'RS256', 'rsa', ines)
      })

      await addVirtualAuthenticator(page)

      await test.step('APP-AUTH-PASSKEYS-006 + APP-AUTH-PASSKEYS-007: an API key cannot enrol a passkey, and a passkey added from the account page mails its owner', async () => {
        await startServerWithSchema(passkeyAppWithKeys, {
          env: PASSKEY_SERVER_ENV,
          freshDatabase: true,
        })
        const elodie = mailpit.email('elodie-regression')
        await signUp({ ...ELODIE, email: elodie })
        await expectKeyCannotEnrolPasskey(page)
        await registerPasskeyFromAccountPage(page)
        await expectPasskeyNoticeMailed(mailpit, elodie)
      })

      await test.step('APP-AUTH-PASSKEYS-005: a ceremony from a foreign origin is refused', async () => {
        await startServerWithSchema(passkeyApp, { env: PINNED_ELSEWHERE_ENV })
        await signUp({ ...ELODIE, email: 'elodie.b@acme.example' })
        await expectForeignOriginCeremonyRefused(page)
      })

      await test.step('APP-AUTH-PASSKEYS-008: sign-in options are limited to 30 per client per window', async () => {
        await startServerWithSchema(passkeyApp, {
          env: PASSKEY_SERVER_ENV,
          rateLimitWindowSeconds: 60,
        })
        const statuses: number[] = []
        for (let attempt = 0; attempt < 31; attempt++) {
          const response = await page.request.get('/api/auth/passkey/generate-authenticate-options')
          statuses.push(response.status())
          if (attempt === 30) {
            const retryAfter = response.headers()['retry-after']
            expect(retryAfter).toBeDefined()
            expect(parseInt(retryAfter!)).toBeGreaterThan(0)
            expect(await response.json()).toMatchObject({ success: false, code: 'RATE_LIMITED' })
          }
        }
        expect(statuses.slice(0, 30)).toEqual(Array.from({ length: 30 }, () => 200))
        expect(statuses[30]).toBe(429)
      })

      await test.step('APP-AUTH-PASSKEYS-004: without passkeys the endpoints answer 404', async () => {
        await startServerWithSchema({
          name: 'acme-back-office',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
        })
        const options = await page.request.get('/api/auth/passkey/generate-authenticate-options')
        expect(options.status()).toBe(404)
      })
    }
  )
})
