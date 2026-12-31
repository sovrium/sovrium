/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { generateKeyPairSync } from 'node:crypto'
import { expect, test } from '@/specs/fixtures/hermetic'
import { waitForIslandReady } from '@/specs/fixtures/island'
import { selfSignedCertificatePem } from '@/specs/fixtures/sso-saml-idp'
import { JONAH, MINA, scaffoldNotes, signIn, useSeededTemplate } from './kestrel'
import type { Page } from '@playwright/test'

/**
 * E2E Tests for the website template: administration (area ADM)
 *
 * Source: docs/user-stories/template-apps/website/stories.md (US-TEMPLATE-WEBSITE-010)
 * Rows: docs/user-stories/template-apps/website/stories.md, ADM-01 to ADM-05
 *
 * A criterion the template meets runs as a test, and the regression folds those
 * criteria; one the template does not meet yet stays `test.fixme`, a `host` row
 * among them (no template can wire it, DEC-1564), and is not in the regression.
 *
 * The app boots with a SCIM token, so the provisioning criterion can call in.
 */

const SCIM_TOKEN = 'kestrel-scim-token-0123456789abcdef'

// ── The criteria ──────────────────────────────────────────────────────────────

/**
 * The studio's identity provider signs with this key. The template reads its
 * certificate from SSO_SAML_CERT and draws the company account button once it is set.
 */
const STUDIO_IDP_KEYS = generateKeyPairSync('rsa', { modulusLength: 2048 })
const SSO_SAML_CERT = selfSignedCertificatePem(
  STUDIO_IDP_KEYS.privateKey,
  STUDIO_IDP_KEYS.publicKey,
  'idp.kestrel-finch.example'
)

/** APP-TEMPLATE-WEBSITE-066 — ADM-01 */
async function expectCompanySignIn(page: Page, url: string): Promise<void> {
  // The service-provider metadata of the studio provider answers, for the identity provider to read
  const metadata = await page.request.get(`${url}/api/auth/sso/saml2/sp/metadata?providerId=studio`)
  expect(metadata.status()).toBe(200)
  expect(await metadata.text()).toContain('EntityDescriptor')
  // A signed-out person is offered the company account on the sign-in page
  await page.context().clearCookies()
  await page.goto(`${url}/sign-in`)
  await waitForIslandReady(page, '[data-island="auth-form"]')
  await expect(
    page.getByRole('button', { name: 'Sign in with your company account' })
  ).toBeVisible()
  await signIn(page, url, MINA)
}

/** APP-TEMPLATE-WEBSITE-067 — ADM-02 */
async function expectScimListsThePeople(url: string): Promise<void> {
  const response = await fetch(`${url}/api/scim/v2/Users`, {
    headers: { authorization: `Bearer ${SCIM_TOKEN}` },
  })
  expect(response.status).toBe(200)
  expect(await response.text()).toContain(JONAH)
}

/** APP-TEMPLATE-WEBSITE-068 — ADM-03 */
async function expectActivityApiExplained(): Promise<void> {
  expect(await scaffoldNotes()).toContain('/api/activity')
}

/** APP-TEMPLATE-WEBSITE-069 — ADM-05 */
async function expectAdminApiExplained(): Promise<void> {
  expect(await scaffoldNotes()).toContain('/api/admin/')
}

test.describe('US-TEMPLATE-WEBSITE-010: Administration', () => {
  const app = useSeededTemplate({ SCIM_TOKEN, SSO_SAML_CERT })

  test.beforeEach(async ({ page }) => {
    await signIn(page, app.url(), MINA)
  })

  test(
    'APP-TEMPLATE-WEBSITE-066: ADM-01 · the template declares single sign-on, so the sign-in page offers to sign in with a company account',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the studio SAML provider, its certificate in SSO_SAML_CERT
      // WHEN: its metadata and the sign-in page are requested
      // THEN: the metadata answers, and the page offers Sign in with your company account
      await expectCompanySignIn(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-WEBSITE-067: ADM-02 · the template turns on provisioning, so an identity provider lists the people with a SCIM token',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: the template, where auth.scim reads its token from SCIM_TOKEN
      // WHEN: an identity provider lists the users with that token
      // THEN: the people of the site are listed
      await expectScimListsThePeople(app.url())
    }
  )

  test.fixme(
    'APP-TEMPLATE-WEBSITE-068: ADM-03 · the template tells, in the scaffold notes, how to read the activity log of the site from /api/activity',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: the template scaffolded, whose template.yaml writes the audit note
      // WHEN: its notes are read
      // THEN: it names /api/activity
      await expectActivityApiExplained()
    }
  )

  test.fixme(
    'APP-TEMPLATE-WEBSITE-069: ADM-05 · the template tells, in the scaffold notes, how to read the settings and the people of the site from the admin API',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: the template scaffolded, whose template.yaml writes the admin API note
      // WHEN: its notes are read
      // THEN: it names the /api/admin/ endpoints
      await expectAdminApiExplained()
    }
  )

  test(
    'APP-TEMPLATE-WEBSITE-ADM-REGRESSION: the site is governed the way a company asks',
    { tag: ['@regression', '@domain:templates'] },
    async ({ page }) => {
      test.setTimeout(300_000)
      const url = app.url()

      await test.step('APP-TEMPLATE-WEBSITE-066: single sign-on', async () => {
        await expectCompanySignIn(page, url)
      })

      await test.step('APP-TEMPLATE-WEBSITE-067: provisioning', async () => {
        await expectScimListsThePeople(url)
      })
      // `host` rows, never folded: APP-TEMPLATE-WEBSITE-068, APP-TEMPLATE-WEBSITE-069
    }
  )
})
