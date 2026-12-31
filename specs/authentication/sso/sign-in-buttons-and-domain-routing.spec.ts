/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { generateKeyPairSync } from 'node:crypto'
import { test, expect } from '@/specs/fixtures'
import { waitForIslandReady } from '@/specs/fixtures/island'
import { SSO_SUCCESS_PATH, sessionUserOf, signOutOf } from '@/specs/fixtures/sso'
import { createLocalOidcProvider, type LocalOidcProvider } from '@/specs/fixtures/sso-oidc-provider'
import { selfSignedCertificatePem } from '@/specs/fixtures/sso-saml-idp'
import type { Page } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for the SSO sign-in control
 *
 * Source story: docs/user-stories/as-developer/authentication/sso.md (US-AUTH-SSO-004)
 * Schema: `strategy: sso` on the auth action
 *   (src/domain/models/app/pages/components/action-operations.ts), providers
 *   from src/domain/models/app/auth/sso/
 *
 * UI contract these specs fix: one `button` per provider whose accessible name
 * is the provider `label`; when any provider lists `domains`, a `Work email`
 * textbox and a `Continue` button; an unroutable address raises a `role=alert`
 * naming the domain. Two local OIDC providers stand in for Okta (acme.example) and
 * Entra ID (globex.example).
 */

interface Providers {
  readonly okta: LocalOidcProvider
  readonly entra: LocalOidcProvider
}

const providerEntry = ({
  id,
  label,
  domain,
  provider,
  secretKey,
}: {
  readonly id: string
  readonly label: string
  readonly domain: string
  readonly provider: LocalOidcProvider
  readonly secretKey: string
}) => ({
  id,
  type: 'oidc' as const,
  label,
  domains: [domain],
  oidc: { issuer: provider.issuer, clientId: provider.clientId, clientSecret: `$env.${secretKey}` },
})

const loginApp = (providers: Providers, form: { readonly provider?: string } = {}) =>
  ({
    name: 'acme-back-office',
    env: [{ key: 'OKTA_CLIENT_SECRET' }, { key: 'ENTRA_CLIENT_SECRET' }],
    auth: {
      strategies: [{ type: 'emailAndPassword' }],
      sso: [
        providerEntry({
          id: 'okta',
          label: 'Sign in with Okta',
          domain: 'acme.example',
          provider: providers.okta,
          secretKey: 'OKTA_CLIENT_SECRET',
        }),
        providerEntry({
          id: 'entra-id',
          label: 'Globex Microsoft account',
          domain: 'globex.example',
          provider: providers.entra,
          secretKey: 'ENTRA_CLIENT_SECRET',
        }),
      ],
    },
    pages: [
      {
        name: 'login',
        path: '/login',
        meta: { lang: 'en-US', title: 'Sign in', description: 'Sign in to the back office' },
        components: [
          { type: 'text', element: 'h1', content: 'Sign in to the back office' },
          {
            type: 'form',
            props: { id: 'sso-sign-in' },
            action: {
              type: 'auth',
              method: 'login',
              strategy: 'sso',
              ...form,
              onSuccess: { navigate: SSO_SUCCESS_PATH },
            },
          },
        ],
      },
    ],
  }) as const

/**
 * The back office before Globex's secret was handed over: ENTRA_CLIENT_SECRET is
 * declared optional and left unset, Okta's is set. Sign-up is open, so the
 * domain a provider owns is what refuses a password account on it.
 */
const halfConfiguredApp = (providers: Providers) => {
  const app = loginApp(providers)
  return {
    ...app,
    env: [{ key: 'OKTA_CLIENT_SECRET' }, { key: 'ENTRA_CLIENT_SECRET', required: false }],
    auth: { ...app.auth, allowSignUp: true },
  }
}

const oktaOnlyEnv = (providers: Providers) => ({
  OKTA_CLIENT_SECRET: providers.okta.clientSecret,
})

const envFor = (providers: Providers) => ({
  OKTA_CLIENT_SECRET: providers.okta.clientSecret,
  ENTRA_CLIENT_SECRET: providers.entra.clientSecret,
})

const withProviders = async (run: (providers: Providers) => Promise<void>): Promise<void> => {
  const okta = await createLocalOidcProvider()
  const entra = await createLocalOidcProvider()
  try {
    await run({ okta, entra })
  } finally {
    await okta.close()
    await entra.close()
  }
}

const openLogin = async (page: Page): Promise<void> => {
  await page.goto('/login')
  await waitForIslandReady(page, '[data-island="auth-form"]')
}

const authorizeCalls = (provider: LocalOidcProvider): number =>
  provider.requests.filter((request) => request.path === '/authorize').length

/** -001: one button per provider, labelled as written. */
const expectOneButtonPerProvider = async (page: Page): Promise<void> => {
  await openLogin(page)
  const form = page.locator('#sso-sign-in')
  await expect(form.getByRole('button', { name: 'Sign in with Okta', exact: true })).toBeVisible()
  await expect(
    form.getByRole('button', { name: 'Globex Microsoft account', exact: true })
  ).toBeVisible()
}

/** -002: an acme.example address goes to Okta and comes back signed in. */
const expectDomainRoutesToOwner = async (page: Page, providers: Providers): Promise<void> => {
  providers.okta.signInAs({
    sub: 'okta|00u1zoe',
    email: 'zoe.lambert@acme.example',
    name: 'Zoé Lambert',
  })
  await openLogin(page)
  await page.getByRole('textbox', { name: 'Work email' }).fill('zoe.lambert@acme.example')
  await page.getByRole('button', { name: 'Continue', exact: true }).click()
  await page.waitForURL((url) => url.pathname === SSO_SUCCESS_PATH, { timeout: 15_000 })

  expect(authorizeCalls(providers.okta)).toBe(1)
  expect(authorizeCalls(providers.entra)).toBe(0)
  expect(await sessionUserOf(page)).toMatchObject({ email: 'zoe.lambert@acme.example' })
}

/** -004: an address on no provider's domain raises an alert and goes nowhere. */
const expectUnroutableDomainAlerts = async (page: Page, providers: Providers): Promise<void> => {
  await openLogin(page)
  await page.getByRole('textbox', { name: 'Work email' }).fill('paul.girard@initech.test')
  await page.getByRole('button', { name: 'Continue', exact: true }).click()

  await expect(page.getByRole('alert')).toContainText('initech.test')
  expect(new URL(page.url()).pathname).toBe('/login')
  expect(authorizeCalls(providers.okta) + authorizeCalls(providers.entra)).toBe(0)
}

/** -005: a provider whose secret is unset draws no button and starts no sign-in. */
const expectUnsetProviderAbsent = async (page: Page, providers: Providers): Promise<void> => {
  await openLogin(page)
  const form = page.locator('#sso-sign-in')
  await expect(form.getByRole('button', { name: 'Sign in with Okta', exact: true })).toBeVisible()
  await expect(form.getByRole('button', { name: 'Globex Microsoft account' })).toHaveCount(0)

  const start = (providerId: string) =>
    page.request.post('/api/auth/sign-in/sso', {
      data: { providerId, callbackURL: SSO_SUCCESS_PATH },
    })
  const unset = await start('entra-id')
  const undeclared = await start('initech-okta')
  expect(unset.status()).toBe(404)
  expect(await unset.json()).toEqual(await undeclared.json())
  expect(providers.entra.requests).toHaveLength(0)

  // The provider whose secret is set signs people in as before
  providers.okta.signInAs({
    sub: 'okta|00u1ines',
    email: 'ines.moreau@acme.example',
    name: 'Inès Moreau',
  })
  await form.getByRole('button', { name: 'Sign in with Okta', exact: true }).click()
  await page.waitForURL((url) => url.pathname === SSO_SUCCESS_PATH, { timeout: 15_000 })
  expect(await sessionUserOf(page)).toMatchObject({ email: 'ines.moreau@acme.example' })
  await signOutOf(page)
}

/** -006: its domain routes nowhere, and still opens no password account. */
const expectUnsetProviderDomainHeld = async (page: Page, providers: Providers): Promise<void> => {
  await openLogin(page)
  await page.getByRole('textbox', { name: 'Work email' }).fill('marc.fontaine@globex.example')
  await page.getByRole('button', { name: 'Continue', exact: true }).click()
  await expect(page.getByRole('alert')).toContainText('globex.example')
  expect(new URL(page.url()).pathname).toBe('/login')
  expect(providers.entra.requests).toHaveLength(0)

  const signUp = (email: string) =>
    page.request.post('/api/auth/sign-up/email', {
      data: { email, password: 'Globex-Sales-Lyon-2026!', name: 'Marc Fontaine' },
    })
  const onOwnedDomain = await signUp('marc.fontaine@globex.example')
  expect(onOwnedDomain.status()).not.toBe(200)
  expect(await onOwnedDomain.text()).toContain('EMAIL_PASSWORD_SIGN_UP_DISABLED')
  // CONTROL: an address on no provider's domain still signs up
  expect((await signUp('marc.fontaine@fontaine-conseil.example')).status()).toBe(200)
  await signOutOf(page)
}

/** One SAML provider reading its signing certificate from `certKey`. */
const samlEntry = (id: string, label: string, host: string, certKey: string) => ({
  id,
  type: 'saml' as const,
  label,
  saml: {
    entityId: `https://${host}/metadata`,
    entryPoint: `https://${host}/sso/saml`,
    cert: `$env.${certKey}`,
  },
})

/**
 * The back office with two SAML providers beside the OIDC ones: Acme's, whose
 * signing certificate is set, and Globex's, whose certificate is declared
 * optional and left unset.
 */
const samlApp = (providers: Providers) => {
  const app = halfConfiguredApp(providers)
  return {
    ...app,
    env: [
      ...app.env,
      { key: 'ACME_SAML_CERT', required: false },
      { key: 'GLOBEX_SAML_CERT', required: false },
    ],
    auth: {
      ...app.auth,
      sso: [
        ...app.auth.sso,
        samlEntry('acme-saml', 'Acme corporate account', 'idp.acme.example', 'ACME_SAML_CERT'),
        samlEntry(
          'globex-saml',
          'Globex corporate account',
          'idp.globex.example',
          'GLOBEX_SAML_CERT'
        ),
      ],
    },
  }
}

const ACME_IDP_KEYS = generateKeyPairSync('rsa', { modulusLength: 2048 })
const ACME_SAML_CERT = selfSignedCertificatePem(
  ACME_IDP_KEYS.privateKey,
  ACME_IDP_KEYS.publicKey,
  'idp.acme.example'
)

/** A provider's sign-on callback reached with a code and no sign-on started. */
const unstartedCallback = (page: Page, providerId: string) =>
  page.request.get(`/api/auth/sso/callback/${providerId}?code=7f3c9a`, { maxRedirects: 0 })

test.describe('US-AUTH-SSO-004: Sign In Buttons and Domain Routing', () => {
  test(
    'APP-AUTH-SSO-BUTTONS-001: a sign-in form with the sso strategy shows one button per declared provider labelled with its label',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema }) => {
      await withProviders(async (providers) => {
        // GIVEN: a login page whose form uses the sso strategy, and two providers
        await startServerWithSchema(loginApp(providers), { env: envFor(providers) })

        // WHEN: a visitor opens the login page
        // THEN: each provider has its own button carrying its label
        await expectOneButtonPerProvider(page)
      })
    }
  )

  test(
    'APP-AUTH-SSO-BUTTONS-002: entering an email on a domain a provider owns sends the user to that provider and they come back signed in',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema }) => {
      await withProviders(async (providers) => {
        // GIVEN: Okta owns acme.example and Entra ID owns globex.example
        await startServerWithSchema(loginApp(providers), { env: envFor(providers) })

        // WHEN: Zoé types her acme.example address and continues
        // THEN: only Okta is asked, and she lands signed in
        await expectDomainRoutesToOwner(page, providers)
      })
    }
  )

  test(
    'APP-AUTH-SSO-BUTTONS-003: naming one provider on the form shows only that provider button',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema }) => {
      await withProviders(async (providers) => {
        // GIVEN: a login form that names the entra-id provider
        await startServerWithSchema(loginApp(providers, { provider: 'entra-id' }), {
          env: envFor(providers),
        })

        // WHEN: a visitor opens the login page
        await openLogin(page)
        const form = page.locator('#sso-sign-in')

        // THEN: only the Globex button is drawn
        await expect(
          form.getByRole('button', { name: 'Globex Microsoft account', exact: true })
        ).toBeVisible()
        await expect(form.getByRole('button', { name: 'Sign in with Okta' })).toHaveCount(0)

        // WHEN: the visitor presses it
        providers.entra.signInAs({
          sub: 'entra|aa11',
          email: 'marc.fontaine@globex.example',
          name: 'Marc Fontaine',
        })
        await form.getByRole('button', { name: 'Globex Microsoft account', exact: true }).click()

        // THEN: Entra ID signs them in
        await page.waitForURL((url) => url.pathname === SSO_SUCCESS_PATH, { timeout: 15_000 })
        expect(await sessionUserOf(page)).toMatchObject({ email: 'marc.fontaine@globex.example' })
      })
    }
  )

  test(
    'APP-AUTH-SSO-BUTTONS-004: an email on a domain no provider owns shows an error and sends the user to no provider',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema }) => {
      await withProviders(async (providers) => {
        // GIVEN: providers owning acme.example and globex.example only
        await startServerWithSchema(loginApp(providers), { env: envFor(providers) })

        // WHEN: Paul enters an initech.test address
        // THEN: an alert names the domain, the page stays, and no provider is contacted
        await expectUnroutableDomainAlerts(page, providers)
      })
    }
  )

  test(
    'APP-AUTH-SSO-BUTTONS-005: a provider whose $env secret is declared optional and left unset draws no button, and starting its sign-in answers 404 with the body an undeclared provider gets, reaching nothing, while a provider whose secret is set signs people in',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema }) => {
      await withProviders(async (providers) => {
        // GIVEN: Okta's secret is set, Globex's Entra ID secret is declared optional and unset
        await startServerWithSchema(halfConfiguredApp(providers), { env: oktaOnlyEnv(providers) })

        // WHEN: a visitor opens the login page, and a sign-in to entra-id is started
        // THEN: only Okta's button is drawn, entra-id answers as a provider never declared,
        //       Entra ID is never contacted, and Okta still signs Inès in
        await expectUnsetProviderAbsent(page, providers)
      })
    }
  )

  test(
    'APP-AUTH-SSO-BUTTONS-006: an email on the domain of a provider whose secret is unset is answered as a domain no provider owns and goes to no provider, while a password sign-up on that domain is still refused',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema }) => {
      await withProviders(async (providers) => {
        // GIVEN: Globex's Entra ID owns globex.example, but its secret is not set yet
        await startServerWithSchema(halfConfiguredApp(providers), { env: oktaOnlyEnv(providers) })

        // WHEN: Marc types his globex.example address and continues
        // THEN: an alert names the domain, nothing is contacted, and globex.example still opens
        //       no password account, while another domain does
        await expectUnsetProviderDomainHeld(page, providers)
      })
    }
  )

  test(
    'APP-AUTH-SSO-BUTTONS-007: at start, a provider whose secret is unset is named in one warning line with the variable to set, and no secret value is printed',
    { tag: ['@spec', '@domain:auth'] },
    async ({ startServerWithSchema, serverOutput }) => {
      await withProviders(async (providers) => {
        // GIVEN: Okta's secret is set, Entra ID's is not
        await startServerWithSchema(halfConfiguredApp(providers), {
          env: oktaOnlyEnv(providers),
          mode: 'spawn',
        })

        // WHEN: the server has started
        const output = serverOutput()

        // THEN: one line names entra-id and ENTRA_CLIENT_SECRET, and Okta's secret
        //       appears nowhere
        const lines = output.split('\n')
        expect(
          lines.filter((line) => line.includes('entra-id') && line.includes('ENTRA_CLIENT_SECRET'))
        ).toHaveLength(1)
        expect(output).not.toContain(providers.okta.clientSecret)
      })
    }
  )

  test(
    'APP-AUTH-SSO-BUTTONS-008: a provider whose secret is set to blanks only is off, as one whose secret is unset: no button, and starting its sign-in answers 404',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema }) => {
      await withProviders(async (providers) => {
        // GIVEN: Globex's Entra ID secret is set to three spaces
        await startServerWithSchema(halfConfiguredApp(providers), {
          env: { ...oktaOnlyEnv(providers), ENTRA_CLIENT_SECRET: '   ' },
        })

        // WHEN: a visitor opens the login page, and a sign-in to entra-id is started
        await openLogin(page)
        const form = page.locator('#sso-sign-in')
        const started = await page.request.post('/api/auth/sign-in/sso', {
          data: { providerId: 'entra-id', callbackURL: SSO_SUCCESS_PATH },
        })

        // THEN: no Globex button, the sign-in answers 404, and Entra ID is never asked
        await expect(
          form.getByRole('button', { name: 'Sign in with Okta', exact: true })
        ).toBeVisible()
        await expect(form.getByRole('button', { name: 'Globex Microsoft account' })).toHaveCount(0)
        expect(started.status()).toBe(404)
        expect(providers.entra.requests).toHaveLength(0)
      })
    }
  )

  test(
    'APP-AUTH-SSO-BUTTONS-009: the SAML service-provider metadata and assertion consumer of a provider never declared, or declared and off, answer 404, while those of a SAML provider that is on are served',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema }) => {
      await withProviders(async (providers) => {
        // GIVEN: Acme's SAML certificate is set, Globex's is not
        await startServerWithSchema(samlApp(providers), {
          env: { ...oktaOnlyEnv(providers), ACME_SAML_CERT },
        })
        await openLogin(page)

        // WHEN: the metadata and the assertion consumer are asked for each
        const metadata = (providerId: string) =>
          page.request.get(`/api/auth/sso/saml2/sp/metadata?providerId=${providerId}`)
        const assertion = (providerId: string) =>
          page.request.post(`/api/auth/sso/saml2/sp/acs/${providerId}`, {
            form: { SAMLResponse: 'PHNhbWxwOlJlc3BvbnNlLz4=', RelayState: 'x' },
            maxRedirects: 0,
          })

        // THEN: the provider that is on publishes its metadata
        expect((await metadata('acme-saml')).status()).toBe(200)

        // AND: the provider that is off and one never declared answer as nothing there
        for (const providerId of ['globex-saml', 'initech-saml']) {
          expect((await metadata(providerId)).status(), `${providerId} metadata`).toBe(404)
          expect((await assertion(providerId)).status(), `${providerId} assertion`).toBe(404)
        }
      })
    }
  )

  test(
    'APP-AUTH-SSO-BUTTONS-010: a sign-on callback with no sign-on started, for a provider never declared or declared and off, answers 404 with one body, while the callback of a provider that is on is not that 404',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema }) => {
      await withProviders(async (providers) => {
        // GIVEN: Okta's secret is set, Globex's Entra ID secret is not
        await startServerWithSchema(halfConfiguredApp(providers), { env: oktaOnlyEnv(providers) })
        await openLogin(page)

        // WHEN: each provider's callback is reached with a code and no sign-on started
        const callback = (providerId: string) =>
          page.request.get(`/api/auth/sso/callback/${providerId}?code=7f3c9a`, {
            maxRedirects: 0,
          })
        const off = await callback('entra-id')
        const undeclared = await callback('initech-okta')
        const on = await callback('okta')

        // THEN: the provider that is off answers exactly as one never declared, a 404
        expect(undeclared.status()).toBe(404)
        expect(off.status()).toBe(404)
        expect(await off.text()).toBe(await undeclared.text())
        expect(providers.entra.requests).toHaveLength(0)

        // CONTROL: the provider that is on keeps its own callback
        expect(on.status()).not.toBe(404)
      })
    }
  )

  test(
    'APP-AUTH-SSO-BUTTONS-REGRESSION: a user picks a provider by button or by email domain and comes back signed in',
    { tag: ['@regression', '@domain:auth'] },
    async ({ page, startServerWithSchema, serverOutput }) => {
      await withProviders(async (providers) => {
        await test.step('APP-AUTH-SSO-BUTTONS-007: an unset provider is named once at start', async () => {
          // A spawn step, first: the start output is read from the spawned server
          await startServerWithSchema(halfConfiguredApp(providers), {
            env: oktaOnlyEnv(providers),
            mode: 'spawn',
          })
          const output = serverOutput()
          expect(
            output
              .split('\n')
              .filter((line) => line.includes('entra-id') && line.includes('ENTRA_CLIENT_SECRET'))
          ).toHaveLength(1)
          expect(output).not.toContain(providers.okta.clientSecret)
        })

        await startServerWithSchema(loginApp(providers), { env: envFor(providers) })

        await test.step('APP-AUTH-SSO-BUTTONS-001: one button per provider', async () => {
          await expectOneButtonPerProvider(page)
        })

        await test.step('APP-AUTH-SSO-BUTTONS-004: an unroutable domain alerts', async () => {
          await expectUnroutableDomainAlerts(page, providers)
        })

        await test.step('APP-AUTH-SSO-BUTTONS-002: an owned domain routes and signs in', async () => {
          await expectDomainRoutesToOwner(page, providers)
          await signOutOf(page)
        })

        await test.step('APP-AUTH-SSO-BUTTONS-003: a named provider draws one button', async () => {
          await startServerWithSchema(loginApp(providers, { provider: 'entra-id' }), {
            env: envFor(providers),
          })
          await openLogin(page)
          await expect(page.getByRole('button', { name: 'Sign in with Okta' })).toHaveCount(0)
          await expect(
            page.getByRole('button', { name: 'Globex Microsoft account', exact: true })
          ).toBeVisible()
        })

        await test.step('APP-AUTH-SSO-BUTTONS-005: an unset provider draws no button and starts nothing', async () => {
          // A reboot step: Globex's secret is declared optional and not handed over yet.
          // Blanked here, since the in-process boots above set it.
          await startServerWithSchema(halfConfiguredApp(providers), {
            env: { ...oktaOnlyEnv(providers), ENTRA_CLIENT_SECRET: '' },
            freshDatabase: true,
          })
          await expectUnsetProviderAbsent(page, providers)
        })

        await test.step('APP-AUTH-SSO-BUTTONS-006: its domain routes nowhere and stays closed', async () => {
          await expectUnsetProviderDomainHeld(page, providers)
        })

        await test.step('APP-AUTH-SSO-BUTTONS-010: a callback with no sign-on started is not there', async () => {
          const off = await unstartedCallback(page, 'entra-id')
          const undeclared = await unstartedCallback(page, 'initech-okta')
          expect(undeclared.status()).toBe(404)
          expect(off.status()).toBe(404)
          expect(await off.text()).toBe(await undeclared.text())
          expect(providers.entra.requests).toHaveLength(0)
          expect((await unstartedCallback(page, 'okta')).status()).not.toBe(404)
        })

        await test.step('APP-AUTH-SSO-BUTTONS-008: a secret of blanks only is unset', async () => {
          // A reboot step: Globex's secret is three spaces
          await startServerWithSchema(halfConfiguredApp(providers), {
            env: { ...oktaOnlyEnv(providers), ENTRA_CLIENT_SECRET: '   ' },
          })
          await openLogin(page)
          const form = page.locator('#sso-sign-in')
          const started = await page.request.post('/api/auth/sign-in/sso', {
            data: { providerId: 'entra-id', callbackURL: SSO_SUCCESS_PATH },
          })
          await expect(
            form.getByRole('button', { name: 'Sign in with Okta', exact: true })
          ).toBeVisible()
          await expect(form.getByRole('button', { name: 'Globex Microsoft account' })).toHaveCount(
            0
          )
          expect(started.status()).toBe(404)
          expect(providers.entra.requests).toHaveLength(0)
        })

        await test.step('APP-AUTH-SSO-BUTTONS-009: SAML addresses of a provider not on are not there', async () => {
          // A reboot step: Acme's SAML certificate is set, Globex's is not
          await startServerWithSchema(samlApp(providers), {
            env: { ...oktaOnlyEnv(providers), ENTRA_CLIENT_SECRET: '', ACME_SAML_CERT },
          })
          await openLogin(page)
          const metadata = (providerId: string) =>
            page.request.get(`/api/auth/sso/saml2/sp/metadata?providerId=${providerId}`)
          const assertion = (providerId: string) =>
            page.request.post(`/api/auth/sso/saml2/sp/acs/${providerId}`, {
              form: { SAMLResponse: 'PHNhbWxwOlJlc3BvbnNlLz4=', RelayState: 'x' },
              maxRedirects: 0,
            })
          expect((await metadata('acme-saml')).status()).toBe(200)
          for (const providerId of ['globex-saml', 'initech-saml']) {
            expect((await metadata(providerId)).status(), `${providerId} metadata`).toBe(404)
            expect((await assertion(providerId)).status(), `${providerId} assertion`).toBe(404)
          }
        })
      })
    }
  )
})
