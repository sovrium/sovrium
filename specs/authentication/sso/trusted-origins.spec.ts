/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import { createLocalOidcProvider, type LocalOidcProvider } from '@/specs/fixtures/sso-oidc-provider'
import { createLocalSamlIdp, type LocalSamlIdp } from '@/specs/fixtures/sso-saml-idp'
import type { APIRequestContext } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for the origins an app with single sign-on trusts
 *
 * Source story: docs/user-stories/as-developer/authentication/sso.md (US-AUTH-SSO-006)
 * Schema: src/domain/models/app/auth/sso/ (`auth.sso[]`)
 *
 * Declaring an identity provider does not make that provider a trusted sender
 * of the app's writes. The server still fetches from the provider (an OIDC
 * issuer's discovery, keys and tokens), but in the browser a provider only
 * ever answers on its own sign-in address: an OIDC provider by a redirect
 * (a `GET`), a SAML provider by posting its answer to the provider's own
 * assertion consumer address. So a SAML provider's origin is trusted for a
 * `POST` to that one address, as Apple's is for its own callback, and no
 * provider's origin is trusted anywhere else.
 *
 * The probe is the origin check every cookie-bearing POST passes on a public
 * deployment (an https `BASE_URL`, see specs/security/csrf-enforcement.spec.ts):
 * a refused origin answers 403. The app's own origin passing, and the SAML
 * provider's origin passing on its own address, are what make each refusal an
 * origin verdict rather than a broken session.
 */

const PUBLIC_BASE_URL = 'https://back-office.acme.example'

/** A public deployment with password sign-in, one OIDC provider and one SAML provider. */
const ssoApp = (provider: LocalOidcProvider, idp: LocalSamlIdp) =>
  ({
    name: 'acme-back-office',
    env: [{ key: 'OKTA_CLIENT_SECRET' }, { key: 'ACME_SAML_CERT' }],
    auth: {
      // Not about verification: keep unverified password accounts signing in.
      strategies: [{ type: 'emailAndPassword', requireEmailVerification: false }],
      sso: [
        {
          id: 'okta',
          type: 'oidc',
          label: 'Sign in with Okta',
          domains: ['acme-okta.example'],
          oidc: {
            issuer: provider.issuer,
            clientId: provider.clientId,
            clientSecret: '$env.OKTA_CLIENT_SECRET',
          },
        },
        {
          id: 'acme-saml',
          type: 'saml',
          label: 'Acme corporate account',
          domains: ['acme.test'],
          saml: {
            entityId: idp.entityId,
            entryPoint: idp.entryPoint,
            cert: '$env.ACME_SAML_CERT',
          },
        },
      ],
    },
  }) as const

const envFor = (provider: LocalOidcProvider, idp: LocalSamlIdp) => ({
  BASE_URL: PUBLIC_BASE_URL,
  OKTA_CLIENT_SECRET: provider.clientSecret,
  ACME_SAML_CERT: idp.certificate,
})

/** The address the SAML provider posts its answer to: its assertion consumer address. */
const SAML_ANSWER_PATH = '/api/auth/sso/saml2/sp/acs/acme-saml'

/** The status a cookie-bearing sign-out answers when it claims to come from `origin`. */
const signOutFrom = async (request: APIRequestContext, origin: string): Promise<number> =>
  (await request.post('/api/auth/sign-out', { headers: { origin } })).status()

/**
 * The status a cookie-bearing post to the SAML answer address gets when it
 * claims to come from `origin`. The answer itself is not a valid assertion:
 * only whether the origin check lets it through to be judged is read here.
 */
const samlAnswerFrom = async (request: APIRequestContext, origin: string): Promise<number> =>
  (
    await request.post(SAML_ANSWER_PATH, {
      headers: { origin },
      form: { SAMLResponse: Buffer.from('<samlp:Response/>').toString('base64') },
      maxRedirects: 0,
    })
  ).status()

/** Undeclared origins: a stranger, and a neighbour of the OIDC provider on another port. */
const undeclaredOrigins = (provider: LocalOidcProvider): readonly string[] => {
  const issuer = new URL(provider.issuer)
  const neighbourPort = issuer.port === '9' ? '10' : '9'
  return ['https://evil.example.com', `${issuer.protocol}//${issuer.hostname}:${neighbourPort}`]
}

/** -001: every origin but the app's own is refused on a write, the providers' included. */
const expectOnlyOwnOriginWrites = async (
  request: APIRequestContext,
  provider: LocalOidcProvider,
  idp: LocalSamlIdp
): Promise<void> => {
  // WHEN: a state-changing POST claims an origin the config never declared
  for (const origin of undeclaredOrigins(provider)) {
    // THEN: it is refused
    // 403 OK: cross-site request refusal (origin check), not a resource-enumeration boundary
    expect(await signOutFrom(request, origin), origin).toBe(403)
  }

  // WHEN: the same POST claims to come from a declared provider, OIDC or SAML
  // THEN: it is refused too: a provider is trusted on its own sign-in answer, never on a write
  for (const origin of [new URL(provider.issuer).origin, new URL(idp.entryPoint).origin]) {
    // 403 OK: cross-site request refusal (origin check), not a resource-enumeration boundary
    expect(await signOutFrom(request, origin), origin).toBe(403)
  }

  // WHEN: the same POST comes from the app's own origin
  // THEN: it passes the origin check (and signs the user out, so it runs last)
  expect(await signOutFrom(request, PUBLIC_BASE_URL)).not.toBe(403)
}

/** -002: the SAML provider's origin passes on its own answer address, a stranger does not. */
const expectSamlAnswerTrustedFromItsProvider = async (
  request: APIRequestContext,
  idp: LocalSamlIdp
): Promise<void> => {
  // WHEN: a post to the SAML answer address claims a stranger's origin
  // THEN: it is refused before the answer is read
  // 403 OK: cross-site request refusal (origin check), not a resource-enumeration boundary
  expect(await samlAnswerFrom(request, 'https://evil.example.com')).toBe(403)

  // WHEN: the same post comes from the SAML provider's own origin
  // THEN: the origin check lets it through to be judged as an answer
  expect(await samlAnswerFrom(request, new URL(idp.entryPoint).origin)).not.toBe(403)
}

test.describe('US-AUTH-SSO-006: Trusted Origins', () => {
  test(
    'API-AUTH-SSO-ORIGINS-001: an app with identity providers accepts a signed-in write from its own origin only, and refuses with 403 a stranger, a neighbour and every declared provider’s origin',
    { tag: ['@spec', '@domain:auth'] },
    async ({ request, startServerWithSchema, signUp }) => {
      const provider = await createLocalOidcProvider()
      const idp = await createLocalSamlIdp()
      try {
        // GIVEN: a public deployment declaring an OIDC and a SAML provider, and a
        // signed-in user whose session cookie rides every request below
        await startServerWithSchema(ssoApp(provider, idp), { env: envFor(provider, idp) })
        await signUp({
          email: 'claire.dumas@acme.example',
          password: 'Sureau-Pont-73!',
          name: 'Claire Dumas',
        })

        // WHEN: signed-in sign-outs claim a stranger, a neighbour, each provider, then the app
        // THEN: only the app's own origin passes; every other is refused with 403
        await expectOnlyOwnOriginWrites(request, provider, idp)
      } finally {
        await idp.close()
        await provider.close()
      }
    }
  )

  test(
    'API-AUTH-SSO-ORIGINS-002: a SAML provider’s origin is trusted for a signed-in post to its own answer address, and a stranger’s origin is refused there with 403',
    { tag: ['@spec', '@domain:auth'] },
    async ({ request, startServerWithSchema, signUp }) => {
      const provider = await createLocalOidcProvider()
      const idp = await createLocalSamlIdp()
      try {
        // GIVEN: a public deployment declaring an OIDC and a SAML provider, and a
        // signed-in user whose session cookie rides the provider's post (a provider
        // on a sibling domain of the app, where the cookie is sent)
        await startServerWithSchema(ssoApp(provider, idp), { env: envFor(provider, idp) })
        await signUp({
          email: 'bruno.lefevre@acme.example',
          password: 'Tilleul-Quai-58!',
          name: 'Bruno Lefèvre',
        })

        // WHEN: signed-in posts to the SAML answer address claim a stranger, then the provider
        // THEN: the stranger is refused with 403; the provider's post reaches the answer
        await expectSamlAnswerTrustedFromItsProvider(request, idp)
      } finally {
        await idp.close()
        await provider.close()
      }
    }
  )

  test(
    'API-AUTH-SSO-ORIGINS-REGRESSION: a developer declares identity providers and the app accepts a signed-in write from its own origin only, and the SAML provider’s answer from that provider’s origin, never a stranger’s',
    { tag: ['@regression', '@domain:auth'] },
    async ({ request, startServerWithSchema, signUp }) => {
      const provider = await createLocalOidcProvider()
      const idp = await createLocalSamlIdp()
      try {
        await startServerWithSchema(ssoApp(provider, idp), { env: envFor(provider, idp) })
        await signUp({
          email: 'claire.dumas@acme.example',
          password: 'Sureau-Pont-73!',
          name: 'Claire Dumas',
        })

        await test.step('API-AUTH-SSO-ORIGINS-002: the SAML provider’s origin passes on its own answer address, a stranger does not', async () => {
          await expectSamlAnswerTrustedFromItsProvider(request, idp)
        })

        // Runs last: its final sign-out from the app's own origin ends the session.
        await test.step('API-AUTH-SSO-ORIGINS-001: a signed-in write passes from the app’s own origin only, every provider’s origin refused', async () => {
          await expectOnlyOwnOriginWrites(request, provider, idp)
        })
      } finally {
        await idp.close()
        await provider.close()
      }
    }
  )
})
