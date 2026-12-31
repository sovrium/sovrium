/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import { waitForIslandReady } from '@/specs/fixtures/island'
import type { Browser, Page } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for line breaks surviving an edit form
 *
 * Source: docs/user-stories/as-developer/pages/crud-components.md
 * User Story: US-PAGES-CRUD-COMPONENTS-012
 *
 * These criteria have their own story, and so their own file, because the
 * update-form story holds the 50 criteria a story may carry.
 *
 * APP-PAGES-CRUD-122 … -126 — an edit form bound to one record opens a
 * `long-text` field, and a text field drawn with `control: textarea`, holding
 * every line the record stores. The server draws both as a textarea: a browser strips line breaks
 * from a text input's value, so a one-line input would open flattened, and a save after changing
 * another field would write the flattened text back, with or without scripts.
 *
 * The file's server runs in process on PostgreSQL; the SQLite criterion boots
 * its own spawned server, because an in-process worker stays bound to the
 * first engine it boots.
 */
const visitReportsApp = (withTranslations: boolean) => ({
  name: 'site-visit-reports',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] as const },
  ...(withTranslations
    ? {
        languages: {
          default: 'en',
          supported: [{ code: 'en', locale: 'en-GB', label: 'English', direction: 'ltr' as const }],
          translations: { en: { 'visit.save': 'Save report' } },
        },
      }
    : {}),
  tables: [
    {
      id: 1,
      name: 'visits',
      fields: [
        { id: 1, name: 'site', type: 'single-line-text' as const, required: true },
        { id: 2, name: 'findings', type: 'long-text' as const },
        { id: 3, name: 'access_notes', type: 'single-line-text' as const },
      ],
      permissions: {
        read: 'authenticated' as const,
        create: 'authenticated' as const,
        update: 'authenticated' as const,
      },
    },
  ],
  pages: [
    {
      name: 'visit-edit',
      path: '/visits/:id/edit',
      meta: { lang: 'en-GB', title: 'Edit visit report', description: 'Edit a site visit report' },
      components: [
        {
          type: 'form' as const,
          dataSource: { table: 'visits', mode: 'single' as const, param: 'id' },
          fields: [
            { field: 'site', label: 'Site' },
            { field: 'findings', label: 'Findings' },
            { field: 'access_notes', label: 'Access notes', control: 'textarea' as const },
          ],
          action: {
            type: 'crud' as const,
            operation: 'update' as const,
            table: 'visits',
            submitLabel: withTranslations ? '$t:visit.save' : 'Save report',
          },
        },
      ],
    },
  ],
})

/** What the surveyor found at the Tilleuls residence, one defect per line. */
const FINDINGS =
  'Handrail loose on the second-floor landing.\nEmergency light flickers in stairwell B.\nNo other defects found.'

/** How to get in, one instruction per line, in a text column drawn as a textarea. */
const ACCESS_NOTES = 'Keys at the caretaker’s lodge.\nCode 4821 opens the back gate.'

/** The visit report, created through the records API so each engine stores it its own way. */
async function seedVisit(page: Page): Promise<void> {
  const created = await page.request.post('/api/tables/visits/records', {
    data: {
      fields: {
        site: 'Résidence des Tilleuls',
        findings: FINDINGS,
        access_notes: ACCESS_NOTES,
      },
    },
  })
  expect(created.status(), await created.text()).toBe(201)
}

/** The visit's fields as the records API reads them. */
async function storedVisit(page: Page): Promise<Record<string, unknown>> {
  const response = await page.request.get('/api/tables/visits/records/1')
  expect(response.ok(), await response.text()).toBe(true)
  return ((await response.json()) as { fields: Record<string, unknown> }).fields
}

/** The records API reads both multi-line values back exactly as they were written. */
async function expectStoredAsWritten(page: Page): Promise<void> {
  const stored = await storedVisit(page)
  expect(stored['findings']).toBe(FINDINGS)
  expect(stored['access_notes']).toBe(ACCESS_NOTES)
}

/** Both multi-line boxes are textareas holding every line the record stores. */
async function expectEveryLineDrawn(page: Page): Promise<void> {
  for (const [label, value] of [
    ['Findings', FINDINGS],
    ['Access notes', ACCESS_NOTES],
  ] as const) {
    const box = page.getByLabel(label)
    expect(await box.evaluate((element) => element.tagName)).toBe('TEXTAREA')
    await expect(box).toHaveValue(value)
  }
}

/** Rename the site, press Save report, and return the status the save was answered with. */
async function renameSiteAndSave(page: Page, site: string): Promise<number> {
  await page.getByLabel('Site').fill(site)
  const answered = page.waitForResponse(
    (r) => r.request().method() !== 'GET' && r.url().includes('/api/tables/visits/records/1')
  )
  await page.getByRole('button', { name: 'Save report' }).click()
  return (await answered).status()
}

/** After a save: the new site name is stored and both multi-line values are byte-identical. */
async function expectOnlySiteChanged(page: Page, site: string): Promise<void> {
  await expect(page).toHaveURL(/\/visits\/1\/edit$/)
  await expect.poll(async () => (await storedVisit(page))['site']).toBe(site)
  await expectStoredAsWritten(page)
}

/** Open the visit's edit page once its island is live. */
async function openVisit(page: Page): Promise<void> {
  await page.goto('/visits/1/edit')
  await waitForIslandReady(page)
  await expect(page.getByLabel('Site')).toHaveValue('Résidence des Tilleuls')
}

/** A page signed in as the same editor, in a browser that runs no script. */
async function openVisitWithoutScript(
  page: Page,
  browser: Browser
): Promise<{ readonly noScript: Page; readonly close: () => Promise<void> }> {
  await page.goto('/visits/1/edit')
  const baseURL = new URL(page.url()).origin
  const context = await browser.newContext({ baseURL, javaScriptEnabled: false })
  await context.addCookies(await page.context().cookies())
  const noScript = await context.newPage()
  await noScript.goto('/visits/1/edit')
  return { noScript, close: () => context.close() }
}

test.describe('US-PAGES-CRUD-COMPONENTS-012: Line Breaks Survive an Edit Form', () => {
  test(
    'APP-PAGES-CRUD-122: on PostgreSQL, an edit form opens a `long-text` field and a `control: textarea` field holding every line break the records API returns',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: on PostgreSQL, an app that declares translations, and a site
      // visit report whose findings and access notes span several lines
      await startServerWithSchema(visitReportsApp(true))
      await createAuthenticatedAdmin()
      await seedVisit(page)
      await expectStoredAsWritten(page)

      // WHEN: the surveyor opens the report's edit page and its island mounts
      await openVisit(page)

      // THEN: the findings and the access notes each open in a textarea
      // holding the same lines, never run together on one line
      await expectEveryLineDrawn(page)
    }
  )

  test(
    'APP-PAGES-CRUD-123: on PostgreSQL, saving an edit form after changing only another field leaves its multi-line values byte-identical',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: on PostgreSQL, the app with translations and the multi-line
      // visit report, open for editing
      await startServerWithSchema(visitReportsApp(true))
      await createAuthenticatedAdmin()
      await seedVisit(page)
      await openVisit(page)

      // WHEN: the surveyor corrects only the site's name and presses Save report
      const status = await renameSiteAndSave(page, 'Résidence des Tilleuls, bâtiment A')

      // THEN: the save is accepted
      expect(status).toBeLessThan(400)

      // AND: the new name is stored, and the findings and the access notes
      // read back exactly as they were written, every line break kept
      await expectOnlySiteChanged(page, 'Résidence des Tilleuls, bâtiment A')
    }
  )

  test(
    'APP-PAGES-CRUD-124: on PostgreSQL with JavaScript unavailable, an edit form draws its multi-line values with every line and its native save keeps them byte-identical',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, browser, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: on PostgreSQL, the app with translations, the multi-line visit
      // report, and the surveyor signed in on a browser that runs no script
      await startServerWithSchema(visitReportsApp(true))
      await createAuthenticatedAdmin()
      await seedVisit(page)

      // WHEN: the surveyor opens the edit page as the server draws it
      const { noScript, close } = await openVisitWithoutScript(page, browser)

      // THEN: both multi-line controls already hold every line
      await expectEveryLineDrawn(noScript)

      // WHEN: the surveyor corrects only the site's name and presses Save
      // report, which the browser posts natively
      const status = await renameSiteAndSave(noScript, 'Résidence des Tilleuls, bâtiment B')

      // THEN: the save is accepted and only the site's name changed
      expect(status).toBeLessThan(400)
      await expectOnlySiteChanged(noScript, 'Résidence des Tilleuls, bâtiment B')
      await close()
    }
  )

  test(
    'APP-PAGES-CRUD-125: on PostgreSQL without translations, an edit form opens its multi-line values with every line, and a save with or without JavaScript keeps them byte-identical',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, browser, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: on PostgreSQL, the same app with no translations declared, and
      // the multi-line visit report
      await startServerWithSchema(visitReportsApp(false))
      await createAuthenticatedAdmin()
      await seedVisit(page)

      // WHEN: the surveyor opens the edit page and its island mounts
      await openVisit(page)

      // THEN: both multi-line boxes hold every line
      await expectEveryLineDrawn(page)

      // WHEN: the surveyor corrects only the site's name and saves
      // THEN: the save is accepted and both multi-line values are unchanged
      expect(await renameSiteAndSave(page, 'Résidence des Tilleuls, bâtiment A')).toBeLessThan(400)
      await expectOnlySiteChanged(page, 'Résidence des Tilleuls, bâtiment A')

      // WHEN: the surveyor saves again from a browser that runs no script
      const { noScript, close } = await openVisitWithoutScript(page, browser)
      await expectEveryLineDrawn(noScript)
      const status = await renameSiteAndSave(noScript, 'Résidence des Tilleuls, bâtiment B')

      // THEN: the native save is accepted and both values are still unchanged
      expect(status).toBeLessThan(400)
      await expectOnlySiteChanged(noScript, 'Résidence des Tilleuls, bâtiment B')
      await close()
    }
  )

  test(
    'APP-PAGES-CRUD-126: on SQLite, an edit form opens its multi-line values with every line, and a save with or without JavaScript keeps them byte-identical',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, browser, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: the app with translations, on SQLite, and the multi-line visit report
      await startServerWithSchema(visitReportsApp(true), {
        databaseEngine: 'sqlite',
        mode: 'spawn',
      })
      await createAuthenticatedAdmin()
      await seedVisit(page)
      await expectStoredAsWritten(page)

      // WHEN: the surveyor opens the edit page and its island mounts
      await openVisit(page)

      // THEN: both multi-line boxes hold every line
      await expectEveryLineDrawn(page)

      // WHEN: the surveyor corrects only the site's name and saves
      // THEN: the save is accepted and both multi-line values are unchanged
      expect(await renameSiteAndSave(page, 'Résidence des Tilleuls, bâtiment A')).toBeLessThan(400)
      await expectOnlySiteChanged(page, 'Résidence des Tilleuls, bâtiment A')

      // WHEN: the surveyor saves again from a browser that runs no script
      const { noScript, close } = await openVisitWithoutScript(page, browser)
      await expectEveryLineDrawn(noScript)
      const status = await renameSiteAndSave(noScript, 'Résidence des Tilleuls, bâtiment B')

      // THEN: the native save is accepted and both values are still unchanged
      expect(status).toBeLessThan(400)
      await expectOnlySiteChanged(noScript, 'Résidence des Tilleuls, bâtiment B')
      await close()
    }
  )

  // REGRESSION TEST (@regression) — three boots: PostgreSQL with translations
  // serves -122 to -124, then PostgreSQL without translations and SQLite.
  test(
    'APP-PAGES-CRUD-LINE-BREAKS-REGRESSION: a surveyor edits a multi-line visit report with and without JavaScript and keeps every line, on both engines',
    { tag: ['@regression', '@domain:pages'] },
    async ({ page, browser, startServerWithSchema, createAuthenticatedAdmin }) => {
      await test.step('Setup: start the visit reports app with translations on PostgreSQL, signed in, with a multi-line report', async () => {
        await startServerWithSchema(visitReportsApp(true))
        await createAuthenticatedAdmin()
        await seedVisit(page)
        await expectStoredAsWritten(page)
      })

      await test.step('APP-PAGES-CRUD-122: on PostgreSQL, an edit form opens a `long-text` field and a `control: textarea` field holding every line break the records API returns', async () => {
        await openVisit(page)
        await expectEveryLineDrawn(page)
      })

      await test.step('APP-PAGES-CRUD-123: on PostgreSQL, saving an edit form after changing only another field leaves its multi-line values byte-identical', async () => {
        expect(await renameSiteAndSave(page, 'Résidence des Tilleuls, bâtiment A')).toBeLessThan(
          400
        )
        await expectOnlySiteChanged(page, 'Résidence des Tilleuls, bâtiment A')
      })

      await test.step('APP-PAGES-CRUD-124: on PostgreSQL with JavaScript unavailable, an edit form draws its multi-line values with every line and its native save keeps them byte-identical', async () => {
        const { noScript, close } = await openVisitWithoutScript(page, browser)
        await expectEveryLineDrawn(noScript)
        expect(
          await renameSiteAndSave(noScript, 'Résidence des Tilleuls, bâtiment B')
        ).toBeLessThan(400)
        await expectOnlySiteChanged(noScript, 'Résidence des Tilleuls, bâtiment B')
        await close()
      })

      await test.step('APP-PAGES-CRUD-125: on PostgreSQL without translations, an edit form opens its multi-line values with every line, and a save with or without JavaScript keeps them byte-identical', async () => {
        await startServerWithSchema(visitReportsApp(false), { freshDatabase: true })
        await createAuthenticatedAdmin()
        await seedVisit(page)
        await openVisit(page)
        await expectEveryLineDrawn(page)
        expect(await renameSiteAndSave(page, 'Résidence des Tilleuls, bâtiment A')).toBeLessThan(
          400
        )
        await expectOnlySiteChanged(page, 'Résidence des Tilleuls, bâtiment A')
        const { noScript, close } = await openVisitWithoutScript(page, browser)
        await expectEveryLineDrawn(noScript)
        expect(
          await renameSiteAndSave(noScript, 'Résidence des Tilleuls, bâtiment B')
        ).toBeLessThan(400)
        await expectOnlySiteChanged(noScript, 'Résidence des Tilleuls, bâtiment B')
        await close()
      })

      await test.step('APP-PAGES-CRUD-126: on SQLite, an edit form opens its multi-line values with every line, and a save with or without JavaScript keeps them byte-identical', async () => {
        // A second engine: a spawned server, since the in-process worker
        // stays bound to PostgreSQL
        await startServerWithSchema(visitReportsApp(true), {
          databaseEngine: 'sqlite',
          mode: 'spawn',
          freshDatabase: true,
        })
        await createAuthenticatedAdmin()
        await seedVisit(page)
        await expectStoredAsWritten(page)
        await openVisit(page)
        await expectEveryLineDrawn(page)
        expect(await renameSiteAndSave(page, 'Résidence des Tilleuls, bâtiment A')).toBeLessThan(
          400
        )
        await expectOnlySiteChanged(page, 'Résidence des Tilleuls, bâtiment A')
        const { noScript, close } = await openVisitWithoutScript(page, browser)
        await expectEveryLineDrawn(noScript)
        expect(
          await renameSiteAndSave(noScript, 'Résidence des Tilleuls, bâtiment B')
        ).toBeLessThan(400)
        await expectOnlySiteChanged(noScript, 'Résidence des Tilleuls, bâtiment B')
        await close()
      })
    }
  )
})
