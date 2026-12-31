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
  INES,
  INTAKE,
  TOMAS,
  apiAs,
  asStranger,
  kpiCard,
  scaffoldFile,
  scaffoldNotes,
  signIn,
  useSeededTemplate,
  withSeededCopy,
} from './brightwell'
import type { Browser, Page } from '@playwright/test'

/**
 * E2E Tests for the client-intake template: administration (area ADM)
 *
 * Source: docs/user-stories/template-apps/client-intake/stories.md (US-TEMPLATE-CLIENT-INTAKE-010)
 * Rows: docs/user-stories/template-apps/client-intake/stories.md, ADM-01 to ADM-06
 *
 * Every criterion asserts what the template does, and the regression replays them all.
 */

// ── The criteria ──────────────────────────────────────────────────────────────

/** APP-TEMPLATE-CLIENT-INTAKE-081 — ADM-01 */
async function expectConsoleForTheAdmin(url: string): Promise<void> {
  // The admin opens the operator console and its people
  const ines = await apiAs(url, INES)
  try {
    for (const path of ['/_admin', '/_admin/users']) {
      expect((await ines.get(`${url}${path}`)).status(), path).toBe(200)
    }
  } finally {
    await ines.dispose()
  }
  // A member does not
  const tomas = await apiAs(url, TOMAS)
  try {
    expect((await tomas.get(`${url}/_admin`)).status()).toBe(404)
  } finally {
    await tomas.dispose()
  }
}

/** APP-TEMPLATE-CLIENT-INTAKE-082 — ADM-03 */
async function expectDataWhereItRuns(dataDir: string): Promise<void> {
  // The database and the uploaded cards live in the data directory the app was started with
  expect(existsSync(join(dataDir, 'database.db'))).toBe(true)
  expect(existsSync(join(dataDir, 'storage'))).toBe(true)
}

/** APP-TEMPLATE-CLIENT-INTAKE-083 — ADM-02 */
async function expectSingleSignOn(browser: Browser, url: string): Promise<void> {
  // The scaffold names the variable the operator fills with the identity provider's certificate
  expect(await scaffoldFile('.env.example')).toContain('BRIGHTWELL_SSO_CERT=')
  await asStranger(browser, async (page) => {
    await page.goto(`${url}/sign-in`)
    await waitForIslandReady(page, '[data-island="auth-form"]')
    await expect(page.getByRole('button', { name: 'Sign in with SSO' })).toBeVisible()
  })
}

/** APP-TEMPLATE-CLIENT-INTAKE-084 — ADM-04 */
async function expectUsagePage(page: Page, url: string): Promise<void> {
  await page.goto(`${url}/usage`)
  await expect(page.getByRole('heading', { level: 1, name: 'Usage' })).toBeVisible()
  // The intakes sent each week, as a chart
  const weekly = page.getByRole('region', { name: 'Intakes per week' })
  await expect(weekly.locator('[data-component-type="chart"]')).toHaveCount(1)
}

/** APP-TEMPLATE-CLIENT-INTAKE-085 — ADM-05 */
async function expectIntakeAsLibraryBlock(): Promise<void> {
  const notes = await scaffoldNotes()
  // How another clinic app installs the intake from this one
  expect(notes).toContain('sovrium library add')
  expect(notes).toContain('patient-intake')
}

/** APP-TEMPLATE-CLIENT-INTAKE-086 — ADM-06 */
async function expectFormsPage(page: Page, url: string): Promise<void> {
  await page.goto(`${url}/all-forms`)
  await expect(page.getByRole('heading', { level: 1, name: 'Forms' })).toBeVisible()
  // Every form of the app, each with its own link (read in its own region, apart from the
  // sidebar's link to the intake)
  const forms = page.getByRole('region', { name: 'Every form' })
  for (const path of [
    INTAKE,
    '/forms/quick-intake',
    '/forms/book-a-visit',
    '/forms/gp-referral',
    '/forms/incident-report',
  ]) {
    await expect(forms.locator(`a[href="${path}"]`), path).toHaveCount(1)
  }
  // And the answers counted: the six intakes and the three call-back requests
  await expect(kpiCard(page, 'Patient intake')).toContainText('6 intakes')
  await expect(kpiCard(page, 'Call-back requests')).toContainText('3')
}

test.describe('US-TEMPLATE-CLIENT-INTAKE-010: Administration', () => {
  const app = useSeededTemplate()

  test.beforeEach(async ({ page }) => {
    await signIn(page, app.url(), INES)
  })

  test(
    'APP-TEMPLATE-CLIENT-INTAKE-081: ADM-01 · the admin opens the operator console and its people at /_admin, a member cannot',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: Ines, the admin, and Tomas, a member
      // WHEN: each asks for the operator console
      // THEN: Ines reads it and its people, Tomas gets 404
      await expectConsoleForTheAdmin(app.url())
    }
  )

  test(
    'APP-TEMPLATE-CLIENT-INTAKE-082: ADM-03 · the app keeps its database and the uploaded cards in the data directory it is started with',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: the template booted on a private data directory
      // WHEN: that directory is read
      // THEN: the database and the file storage are there
      await expectDataWhereItRuns(app.dataDir())
    }
  )

  test(
    'APP-TEMPLATE-CLIENT-INTAKE-084: ADM-04 · the template adds a Usage page at /usage charting the intakes sent each week',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the template, which declares /usage
      // WHEN: Ines opens it
      // THEN: a chart of the intakes per week
      await expectUsagePage(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-CLIENT-INTAKE-085: ADM-05 · the template tells, in the scaffold notes, how another clinic app installs its intake with sovrium library add',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: the template scaffolded, whose template.yaml writes the library note
      // WHEN: its notes are read
      // THEN: sovrium library add, for the patient intake
      await expectIntakeAsLibraryBlock()
    }
  )

  test(
    'APP-TEMPLATE-CLIENT-INTAKE-086: ADM-06 · the template adds a Forms page at /all-forms listing every form with its link, and counting the answers of the intake and of the call-back requests',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the template, which declares /all-forms
      // WHEN: Ines opens it
      // THEN: a link to each form under Every form; 6 intakes and 3 call-back requests counted
      await expectFormsPage(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-CLIENT-INTAKE-ADM-REGRESSION: the clinic app is run and kept as the template sets it up',
    { tag: ['@regression', '@domain:templates'] },
    async ({ page, browser }) => {
      await test.step('APP-TEMPLATE-CLIENT-INTAKE-081: the console for the admin', async () => {
        await expectConsoleForTheAdmin(app.url())
      })

      await test.step('APP-TEMPLATE-CLIENT-INTAKE-082: the data where it runs', async () => {
        await expectDataWhereItRuns(app.dataDir())
      })

      await test.step('APP-TEMPLATE-CLIENT-INTAKE-086: the Forms page', async () => {
        await expectFormsPage(page, app.url())
      })

      await test.step('APP-TEMPLATE-CLIENT-INTAKE-085: the intake as a library block', async () => {
        await expectIntakeAsLibraryBlock()
      })

      await test.step('APP-TEMPLATE-CLIENT-INTAKE-084: the Usage page', async () => {
        await expectUsagePage(page, app.url())
      })

      // Last, a reboot step: a copy of its own, booted with the identity provider's certificate
      await test.step('APP-TEMPLATE-CLIENT-INTAKE-083: single sign-on', async () => {
        await withSeededCopy({ BRIGHTWELL_SSO_CERT: idpCertificate() }, (copy) =>
          expectSingleSignOn(browser, copy.url)
        )
      })
    }
  )
})

/** A certificate standing in for the identity provider's, made fresh for the boot. */
const idpCertificate = (): string => {
  const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 })
  return selfSignedCertificatePem(privateKey, publicKey, 'idp.brightwell.example')
}

test.describe('US-TEMPLATE-CLIENT-INTAKE-010: Administration, with an identity provider', () => {
  const app = useSeededTemplate(() => ({ BRIGHTWELL_SSO_CERT: idpCertificate() }))

  test(
    'APP-TEMPLATE-CLIENT-INTAKE-083: ADM-02 · the template offers single sign-on on its sign-in page, a Sign in with SSO button, once the operator gives the identity provider certificate in BRIGHTWELL_SSO_CERT, named in its .env.example',
    { tag: ['@spec', '@domain:templates'] },
    async ({ browser }) => {
      // GIVEN: the template, whose auth declares a SAML provider whose certificate is read from the environment, booted with BRIGHTWELL_SSO_CERT set
      // WHEN: the scaffold's .env.example is read, and a visitor opens the sign-in page
      // THEN: the variable named, and Sign in with SSO
      await expectSingleSignOn(browser, app.url())
    }
  )
})
