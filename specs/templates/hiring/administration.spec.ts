/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { generateKeyPairSync } from 'node:crypto'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test } from '@/specs/fixtures/hermetic'
import { waitForIslandReady } from '@/specs/fixtures/island'
import { selfSignedCertificatePem } from '@/specs/fixtures/sso-saml-idp'
import {
  APPLICATION,
  ELISE,
  OFFER,
  REFERENCE,
  kpiCard,
  recordBy,
  scaffoldFile,
  scaffoldNotes,
  signIn,
  useSeededTemplate,
  withSeededTemplate,
} from './harbor'
import type { Browser, Page } from '@playwright/test'

/**
 * E2E Tests for the hiring template: administration (area ADM)
 *
 * Source: docs/user-stories/template-apps/hiring/stories.md (US-TEMPLATE-HIRING-009)
 * Rows: docs/user-stories/template-apps/hiring/stories.md, ADM-01 to ADM-07
 *
 * Each criterion asserts what the template does. ADM-03 (organizations) is out of scope by product design. The
 * regression folds each one.
 */

interface ActivityEntry {
  readonly action?: string
  readonly tableName?: string
  readonly recordId?: string | number
}

// ── The criteria ──────────────────────────────────────────────────────────────

/** APP-TEMPLATE-HIRING-081 — ADM-02 */
async function expectChangeLogged(page: Page, url: string): Promise<void> {
  const noor = await recordBy(page.request, url, 'candidates', ['full_name', 'Noor Haddad'])
  const notes = noor.fields['notes']
  try {
    await page.request.patch(`${url}/api/tables/candidates/records/${noor.id}`, {
      data: { fields: { notes: 'Second interview on Thursday.' } },
    })
    // The change is kept in the activity log, on Noor's record
    await expect
      .poll(
        async () => {
          const response = await page.request.get(
            `${url}/api/activity?tableName=candidates&action=update`
          )
          const body = (await response.json()) as { activities?: readonly ActivityEntry[] }
          return (body.activities ?? []).some((a) => String(a.recordId) === String(noor.id))
        },
        { timeout: 15_000 }
      )
      .toBe(true)
  } finally {
    await page.request.patch(`${url}/api/tables/candidates/records/${noor.id}`, {
      data: { fields: { notes } },
    })
  }
}

/** APP-TEMPLATE-HIRING-082 — ADM-05 */
async function expectDataWhereItRuns(dataDir: string): Promise<void> {
  // The database and the uploaded files live in the data directory the app was started with
  expect(existsSync(join(dataDir, 'database.db'))).toBe(true)
  expect(existsSync(join(dataDir, 'storage'))).toBe(true)
}

/** APP-TEMPLATE-HIRING-083 — ADM-07 */
async function expectNoAiUnlessAsked(page: Page, url: string): Promise<void> {
  // The scaffold says AI stays off until a provider is named
  const env = await scaffoldFile('.env.example')
  expect(env).toContain('# AI (disabled unless AI_PROVIDER is set)')
  // And the app, started with none, offers no AI anywhere a member works
  for (const path of ['/', '/candidates', '/application_responses']) {
    await page.goto(`${url}${path}`)
    await expect(page.locator('[data-component-type="ai-chat"]'), path).toHaveCount(0)
  }
}

/** APP-TEMPLATE-HIRING-084 — ADM-01 */
async function expectSingleSignOn(browser: Browser, url: string): Promise<void> {
  // The scaffold names the variable the operator fills with the identity provider's certificate
  expect(await scaffoldFile('.env.example')).toContain('HARBOR_SSO_CERT=')
  const context = await browser.newContext()
  try {
    const page = await context.newPage()
    await page.goto(`${url}/sign-in`)
    await waitForIslandReady(page, '[data-island="auth-form"]')
    // The team signs in through the organisation's identity provider
    await expect(page.getByRole('button', { name: 'Sign in with SSO' })).toBeVisible()
  } finally {
    await context.close()
  }
}

/** APP-TEMPLATE-HIRING-085 — ADM-04 */
async function expectFormsPage(page: Page, url: string): Promise<void> {
  await page.goto(`${url}/all-forms`)
  await expect(page.getByRole('heading', { level: 1, name: 'Forms' })).toBeVisible()
  // Each form a person opens herself, with its link and its count of answers
  for (const href of [APPLICATION, '/forms/book-an-interview', '/forms/barista-quiz']) {
    await expect(page.locator(`main a[href="${href}"]`), href).toHaveCount(1)
  }
  // The two forms sent from a candidate say so, and offer no link that would answer for nobody
  for (const href of [REFERENCE, OFFER]) {
    await expect(page.locator(`main a[href^="${href}"]`), href).toHaveCount(0)
  }
  await expect(page.locator('main')).toContainText(
    'Sent to a referee from a candidate at Reference check'
  )
  await expect(page.locator('main')).toContainText('Sent to the candidate when she reaches Offer')
  await expect(kpiCard(page, 'Applications')).toContainText('8')
}

/** APP-TEMPLATE-HIRING-086 — ADM-06 */
async function expectCvsInABucket(): Promise<void> {
  const notes = await scaffoldNotes()
  // How to keep every uploaded CV in an S3 bucket rather than on the server
  expect(notes).toContain('STORAGE_PROVIDER=s3')
  expect(notes).toContain('CV')
}

test.describe('US-TEMPLATE-HIRING-009: Administration', () => {
  const app = useSeededTemplate()

  test.beforeEach(async ({ page }) => {
    await signIn(page, app.url(), ELISE)
  })

  test(
    'APP-TEMPLATE-HIRING-081: ADM-02 · a change to a candidate is kept in the activity log, on the record it changed',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the seeded template, Elise signed in
      // WHEN: she changes Noor Haddad's notes
      // THEN: the activity log holds an update on Noor's record
      await expectChangeLogged(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-HIRING-082: ADM-05 · the app keeps its database and uploaded files in the data directory it is started with, on the machine it runs on',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: the template booted on a private data directory
      // WHEN: that directory is read
      // THEN: the database and the file storage are there
      await expectDataWhereItRuns(app.dataDir())
    }
  )

  test(
    'APP-TEMPLATE-HIRING-083: ADM-07 · the app runs no AI unless a provider is named, and the scaffold says AI stays off until AI_PROVIDER is set',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the template booted with no AI provider, and its scaffold
      // WHEN: the pages are opened and the .env.example read
      // THEN: no AI on any page, and the note saying why
      await expectNoAiUnlessAsked(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-HIRING-085: ADM-04 · the template adds a Forms page at /all-forms listing its forms, a link to each one a person opens herself, a sentence saying how the two sent from a candidate reach their reader, and the applications counted on a figure',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the template, which declares /all-forms
      // WHEN: Elise opens it
      // THEN: links to the application, the booking and the quiz, the two sentences, and the eight applications counted
      await expectFormsPage(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-HIRING-086: ADM-06 · the template tells, in the scaffold notes, how to keep every uploaded CV in an S3 bucket rather than on the server',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: the template scaffolded, whose template.yaml writes the storage note
      // WHEN: its notes are read
      // THEN: STORAGE_PROVIDER=s3, named for the CVs
      await expectCvsInABucket()
    }
  )

  test(
    'APP-TEMPLATE-HIRING-ADM-REGRESSION: the app is run and kept as the template sets it up',
    { tag: ['@regression', '@domain:templates'] },
    async ({ page, browser }) => {
      const url = app.url()

      await test.step('APP-TEMPLATE-HIRING-084: single sign-on, on a copy booted with its certificate', async () => {
        await withSeededTemplate({ HARBOR_SSO_CERT: idpCertificate() }, (sso) =>
          expectSingleSignOn(browser, sso.url)
        )
      })

      await test.step('APP-TEMPLATE-HIRING-085: the forms page', async () => {
        await expectFormsPage(page, app.url())
      })

      await test.step('APP-TEMPLATE-HIRING-086: CVs in a bucket explained', async () => {
        await expectCvsInABucket()
      })

      await test.step('APP-TEMPLATE-HIRING-081: the activity log', async () => {
        await expectChangeLogged(page, url)
      })

      await test.step('APP-TEMPLATE-HIRING-082: the data where it runs', async () => {
        await expectDataWhereItRuns(app.dataDir())
      })

      await test.step('APP-TEMPLATE-HIRING-083: no AI unless asked', async () => {
        await expectNoAiUnlessAsked(page, url)
      })
    }
  )
})

/** The identity provider's signing certificate, as the operator pastes it into the environment. */
const idpCertificate = (): string => {
  const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 })
  return selfSignedCertificatePem(privateKey, publicKey, 'idp.harborandco.example')
}

test.describe('US-TEMPLATE-HIRING-009: Administration, with an identity provider', () => {
  const app = useSeededTemplate(() => ({
    HARBOR_SSO_CERT: idpCertificate(),
  }))

  test(
    'APP-TEMPLATE-HIRING-084: ADM-01 · the template offers single sign-on on its sign-in page, a Sign in with SSO button, once the operator gives the identity provider certificate in HARBOR_SSO_CERT, named in its .env.example',
    { tag: ['@spec', '@domain:templates'] },
    async ({ browser }) => {
      // GIVEN: the template, whose auth declares a SAML provider whose certificate is read from the environment, booted with HARBOR_SSO_CERT set
      // WHEN: the scaffold's .env.example is read, and a visitor opens the sign-in page
      // THEN: the variable named, and Sign in with SSO
      await expectSingleSignOn(browser, app.url())
    }
  )
})
