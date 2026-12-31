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
  sessionUserOf,
  signInThroughProvider,
  signOutOf,
} from '@/specs/fixtures/sso'
import { createLocalSamlIdp, type LocalSamlIdp } from '@/specs/fixtures/sso-saml-idp'
import type { ExecuteQueryFn } from '@/specs/fixtures/types'
import type { Page } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for SAML 2.0 single sign-on
 *
 * Source story: docs/user-stories/as-developer/authentication/sso.md (US-AUTH-SSO-002)
 * Schema: src/domain/models/app/auth/sso/ (`auth.sso[]`, type saml)
 *
 * The identity provider is `createLocalSamlIdp()`, a samlify identity provider
 * on a loopback port inside the worker. Its signing key and certificate are
 * generated per instance; the certificate reaches the app through
 * `$env.ACME_SAML_CERT`, as an operator would supply it. The browser follows
 * the real HTTP-Redirect → auto-posted form → assertion consumer round trip.
 */

const CAMILLE = {
  email: 'camille.durand@acme.test',
  firstName: 'Camille',
  lastName: 'Durand',
} as const

const samlApp = (idp: LocalSamlIdp) =>
  ({
    name: 'acme-back-office',
    env: [{ key: 'ACME_SAML_CERT' }],
    auth: {
      strategies: [{ type: 'emailAndPassword' }],
      defaultRole: 'viewer',
      sso: [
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

const envFor = (idp: LocalSamlIdp) => ({ ACME_SAML_CERT: idp.certificate })

/** -001: a signed response signs Camille in, as a viewer named from the attributes. */
const expectSignedResponseSignsIn = async (
  page: Page,
  executeQuery: ExecuteQueryFn,
  idp: LocalSamlIdp
): Promise<void> => {
  idp.signInAs(CAMILLE)
  const landed = await signInThroughProvider(page, { providerId: 'acme-saml' })
  expect(landed).toEqual({ path: SSO_SUCCESS_PATH, error: null })
  expect(idp.authnRequests).toHaveLength(1)

  expect(await sessionUserOf(page)).toMatchObject({
    email: CAMILLE.email,
    name: 'Camille Durand',
  })
  const accounts = await accountsWithEmail(executeQuery, CAMILLE.email)
  expect(accounts).toHaveLength(1)
  expect(accounts[0]?.role).toBe('viewer')
}

/** -002: a response signed by another key signs nobody in. */
const expectForgedResponseRefused = async (
  page: Page,
  executeQuery: ExecuteQueryFn,
  idp: LocalSamlIdp
): Promise<void> => {
  const intruder = { email: 'lucas.petit@acme.test', firstName: 'Lucas', lastName: 'Petit' }
  idp.signInAs(intruder)
  idp.signWithForeignKey(true)
  const landed = await signInThroughProvider(page, { providerId: 'acme-saml' })
  idp.signWithForeignKey(false)

  expect(landed.path).toBe(SSO_ERROR_PATH)
  expect(await sessionUserOf(page)).toBeNull()
  expect(await accountsWithEmail(executeQuery, intruder.email)).toHaveLength(0)
}

/** -003: the service-provider metadata names the entity id and the ACS URL. */
const expectServiceProviderMetadata = async (page: Page): Promise<void> => {
  const response = await page.request.get('/api/auth/sso/saml2/sp/metadata?providerId=acme-saml')
  expect(response.status()).toBe(200)
  expect(response.headers()['content-type']).toContain('xml')
  const xml = await response.text()
  expect(xml).toContain('EntityDescriptor')
  expect(xml).toMatch(
    /AssertionConsumerService[^>]+Location="[^"]*\/api\/auth\/sso\/saml2\/sp\/acs\/acme-saml"/
  )
}

/** -004: a captured response, posted again, signs nobody in. */
const expectReplayedResponseRefused = async (page: Page, idp: LocalSamlIdp): Promise<void> => {
  const posted: { url?: string; body?: string } = {}
  const capture = (request: { url(): string; method(): string; postData(): string | null }) => {
    if (request.method() === 'POST' && request.url().includes('/sso/saml2/sp/acs/')) {
      posted.url = request.url()
      posted.body = request.postData() ?? undefined
    }
  }
  page.on('request', capture)
  idp.signInAs({ email: 'jade.morin@acme.test', firstName: 'Jade', lastName: 'Morin' })
  expect((await signInThroughProvider(page, { providerId: 'acme-saml' })).path).toBe(
    SSO_SUCCESS_PATH
  )
  page.off('request', capture)
  await signOutOf(page)
  expect(posted.body).toBeDefined()

  const replay = await page.request.post(posted.url ?? '', {
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    data: posted.body ?? '',
    maxRedirects: 0,
  })
  expect(replay.headers()['location'] ?? '').not.toContain(SSO_SUCCESS_PATH)
  expect(await sessionUserOf(page)).toBeNull()
}

test.describe('US-AUTH-SSO-002: SAML Sign In', () => {
  test(
    'API-AUTH-SSO-SAML-001: a signed SAML response signs the user in and creates the account with the default role and the name it carries',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      const idp = await createLocalSamlIdp()
      try {
        // GIVEN: an app declaring a SAML provider by entity id, sign-on URL and certificate
        await startServerWithSchema(samlApp(idp), { env: envFor(idp) })

        // WHEN: Camille signs in through the identity provider
        // THEN: she lands signed in, with a viewer account named from her attributes
        await expectSignedResponseSignsIn(page, executeQuery, idp)
      } finally {
        await idp.close()
      }
    }
  )

  test(
    'API-AUTH-SSO-SAML-002: a response signed by a key other than the declared certificate signs nobody in and creates no account',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      const idp = await createLocalSamlIdp()
      try {
        // GIVEN: an app trusting only the identity provider's published certificate
        await startServerWithSchema(samlApp(idp), { env: envFor(idp) })

        // WHEN: the assertion arrives signed by a different key
        // THEN: no session opens and no account is created
        await expectForgedResponseRefused(page, executeQuery, idp)
      } finally {
        await idp.close()
      }
    }
  )

  test(
    'API-AUTH-SSO-SAML-003: the service-provider metadata for the provider is served naming its entity id and assertion consumer URL',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema }) => {
      const idp = await createLocalSamlIdp()
      try {
        // GIVEN: an app declaring a SAML provider
        await startServerWithSchema(samlApp(idp), { env: envFor(idp) })
        await page.goto('/')

        // WHEN: the operator fetches the metadata to register at the identity provider
        // THEN: it is SAML metadata whose consumer URL is the provider's ACS route
        await expectServiceProviderMetadata(page)
      } finally {
        await idp.close()
      }
    }
  )

  test(
    'API-AUTH-SSO-SAML-004: a captured response posted a second time signs nobody in',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema }) => {
      const idp = await createLocalSamlIdp()
      try {
        // GIVEN: Jade signed in through the identity provider, and her response was captured
        await startServerWithSchema(samlApp(idp), { env: envFor(idp) })

        // WHEN: the same response is posted to the assertion consumer again
        // THEN: it opens no session
        await expectReplayedResponseRefused(page, idp)
      } finally {
        await idp.close()
      }
    }
  )

  test(
    'API-AUTH-SSO-SAML-REGRESSION: a developer declares a SAML provider and users sign in while forged responses are refused',
    { tag: ['@regression', '@domain:auth'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      const idp = await createLocalSamlIdp()
      try {
        await startServerWithSchema(samlApp(idp), { env: envFor(idp) })
        await page.goto('/')

        await test.step('API-AUTH-SSO-SAML-003: the service-provider metadata is served', async () => {
          await expectServiceProviderMetadata(page)
        })

        await test.step('API-AUTH-SSO-SAML-001: a signed response signs the user in', async () => {
          await expectSignedResponseSignsIn(page, executeQuery, idp)
          await signOutOf(page)
        })

        await test.step('API-AUTH-SSO-SAML-002: a forged response signs nobody in', async () => {
          await expectForgedResponseRefused(page, executeQuery, idp)
        })

        await test.step('API-AUTH-SSO-SAML-004: a replayed response signs nobody in', async () => {
          await expectReplayedResponseRefused(page, idp)
        })
      } finally {
        await idp.close()
      }
    }
  )
})
