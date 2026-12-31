/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { expect, test } from '@/specs/fixtures/hermetic'
import {
  ELISE,
  applicationFields,
  createRecord,
  dataGrid,
  listRecords,
  openedDrawer,
  removeApplication,
  recordBy,
  rowOpener,
  signIn,
  useSeededTemplate,
} from './harbor'
import type { Page } from '@playwright/test'

/**
 * E2E Tests for the hiring template: editing and printing answers (area REC)
 *
 * Source: docs/user-stories/template-apps/hiring/stories.md (US-TEMPLATE-HIRING-003)
 * Rows: docs/user-stories/template-apps/hiring/stories.md, REC-01 to REC-03
 *
 * The application drawer edits an answer, an admin deletes it from its More actions menu, and an
 * answer prints as a document; the regression replays all three.
 */

// ── The criteria ──────────────────────────────────────────────────────────────

/** APP-TEMPLATE-HIRING-017 — REC-01 */
async function expectCorrectionFromTheDrawer(page: Page, url: string): Promise<void> {
  const noor = await recordBy(page.request, url, 'application_responses', [
    'full_name',
    'Noor Haddad',
  ])
  const before = noor.fields['city']
  try {
    // Elise opens Noor Haddad's application and corrects the city she gave
    await page.goto(`${url}/application_responses`)
    await rowOpener(dataGrid(page), 'full_name', 'Noor Haddad').click()
    const drawer = openedDrawer(page)
    await drawer.getByRole('textbox', { name: 'City' }).fill('Aix-en-Provence')
    await drawer.getByRole('button', { name: 'Save', exact: true }).click()

    // The correction is saved on the application
    await expect
      .poll(
        async () =>
          (await recordBy(page.request, url, 'application_responses', ['full_name', 'Noor Haddad']))
            .fields['city']
      )
      .toBe('Aix-en-Provence')
  } finally {
    await page.request.patch(`${url}/api/tables/application_responses/records/${noor.id}`, {
      data: { fields: { city: before ?? null } },
    })
  }
}

/** APP-TEMPLATE-HIRING-018 — REC-02 */
async function expectDeletionFromTheDrawer(page: Page, url: string): Promise<void> {
  const email = 'joana.pires@mailbox.example'
  const application = await createRecord(
    page.request,
    url,
    'application_responses',
    applicationFields(email, { full_name: 'Joana Pires' })
  )
  try {
    // Elise, an admin, opens the application and deletes it from More actions
    await page.goto(`${url}/application_responses?record=${application.id}`)
    const drawer = openedDrawer(page)
    await drawer.getByRole('button', { name: 'More actions' }).click()
    await page.getByRole('menuitem', { name: 'Delete' }).click()
    await page.getByRole('alertdialog').getByRole('button', { name: 'Delete' }).click()

    // The application is gone from the records
    await expect
      .poll(
        async () =>
          (await listRecords(page.request, url, 'application_responses')).some(
            (r) => r.fields['email'] === email
          ),
        { timeout: 15_000 }
      )
      .toBe(false)
  } finally {
    await removeApplication(page.request, url, email)
  }
}

/** APP-TEMPLATE-HIRING-019 — REC-03 */
async function expectApplicationsPrinted(page: Page, url: string): Promise<void> {
  await page.goto(`${url}/application_responses`)
  // Print applications (a link drawn as a button) opens the print document, one application per page
  const opened = page.waitForEvent('popup')
  await page.getByRole('link', { name: 'Print applications' }).click()
  const print = await opened
  await print.waitForLoadState()
  expect(print.url()).toMatch(/\/print/)
  // Each application in full, each answer under its question's label, for the browser to save as a PDF
  await expect(print.locator('body')).toContainText('Noor Haddad')
  await expect(print.locator('body')).toContainText('Referee email')
  await print.close()
}

test.describe('US-TEMPLATE-HIRING-003: Editing and printing answers', () => {
  const app = useSeededTemplate()

  test.beforeEach(async ({ page }) => {
    await signIn(page, app.url(), ELISE)
  })

  test(
    'APP-TEMPLATE-HIRING-017: REC-01 · Elise corrects the city on an application from its drawer, and the correction is saved',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: Noor Haddad's application, opened from the Applications grid
      // WHEN: Elise writes Aix-en-Provence as its city, in place of Marseille, and saves
      // THEN: the application holds Aix-en-Provence
      await expectCorrectionFromTheDrawer(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-HIRING-018: REC-02 · an admin deletes an application from the More actions menu of its drawer',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: an application from Joana Pires, opened in its drawer
      // WHEN: Elise picks Delete under More actions and confirms
      // THEN: the application is no longer among the records
      await expectDeletionFromTheDrawer(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-HIRING-019: REC-03 · the template adds Print applications to the Applications page, opening the print document of every application, one per page, which the browser saves as a PDF',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the Applications page, which offers Print applications
      // WHEN: Elise presses it
      // THEN: a print document opens, each application with its answers under their labels
      await expectApplicationsPrinted(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-HIRING-REC-REGRESSION: answers are corrected, deleted and printed as the template wires them',
    { tag: ['@regression', '@domain:templates'] },
    async ({ page }) => {
      const url = app.url()

      await test.step('APP-TEMPLATE-HIRING-019: the applications printed', async () => {
        await expectApplicationsPrinted(page, app.url())
      })

      await test.step('APP-TEMPLATE-HIRING-017: a correction from the drawer', async () => {
        await expectCorrectionFromTheDrawer(page, url)
      })

      await test.step('APP-TEMPLATE-HIRING-018: a deletion from the drawer', async () => {
        await expectDeletionFromTheDrawer(page, url)
      })
    }
  )
})
