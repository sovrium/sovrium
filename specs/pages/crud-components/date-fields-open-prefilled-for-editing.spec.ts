/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import { waitForIslandReady } from '@/specs/fixtures/island'
import type { Page } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for date fields open prefilled for editing
 *
 * Source: docs/user-stories/as-developer/pages/crud-components.md
 * User Story: US-PAGES-CRUD-COMPONENTS-009
 *
 * These criteria have their own story, and so their own file, because the
 * update-form story holds the 50 criteria a story may carry.
 *
 * APP-PAGES-CRUD-107 … -110 — an edit form opens a `date` field holding the
 * day it stores. The records API answers a `date` as the day itself (`2026-10-20`), and the page's
 * record carries it the same way on both engines, although PostgreSQL's driver reads the column as
 * the instant of its UTC midnight: the box opens on the day, with its Clear control. A `datetime`
 * field opens prefilled too. The file's server runs in process on PostgreSQL; the SQLite criterion
 * boots its own spawned server, because an in-process worker stays bound to the first engine it
 * boots.
 */
const inspectionsApp = {
  name: 'lift-inspections',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] as const },
  tables: [
    {
      id: 1,
      name: 'inspections',
      fields: [
        { id: 1, name: 'title', type: 'single-line-text' as const, required: true },
        { id: 2, name: 'inspected_on', type: 'date' as const },
        { id: 3, name: 'next_visit_at', type: 'datetime' as const, timeZone: 'UTC' },
      ],
      permissions: { read: 'authenticated' as const, update: 'authenticated' as const },
    },
  ],
  pages: [
    {
      name: 'inspection-edit',
      path: '/inspections/:id/edit',
      meta: { lang: 'en-US', title: 'Edit inspection', description: 'Edit a lift inspection' },
      components: [
        {
          type: 'form' as const,
          dataSource: { table: 'inspections', mode: 'single' as const, param: 'id' },
          fields: [
            { field: 'title', label: 'Title' },
            { field: 'inspected_on', label: 'Inspected on' },
            { field: 'next_visit_at', label: 'Next visit' },
          ],
          action: {
            type: 'crud' as const,
            operation: 'update' as const,
            table: 'inspections',
            submitLabel: 'Save',
          },
        },
      ],
    },
  ],
}

/** The lift inspected on 20 October, its next visit due on 4 November at 09:00 UTC. */
const LIFT_INSPECTION =
  "INSERT INTO inspections (id, title, inspected_on, next_visit_at) VALUES (1, 'Lift B, Résidence des Tilleuls', '2026-10-20', '2026-11-04T09:00:00.000Z')"

/** Put the inspection back as seeded, between the steps of the one regression. */
const RESET_INSPECTION = ['DELETE FROM inspections', LIFT_INSPECTION]

/** The inspection's fields as the records API reads them. */
async function storedInspection(page: Page): Promise<Record<string, unknown>> {
  const response = await page.request.get('/api/tables/inspections/records/1')
  expect(response.ok(), await response.text()).toBe(true)
  return ((await response.json()) as { fields: Record<string, unknown> }).fields
}

/**
 * The `value` the server-drawn page gives the control named `name`, before
 * any script runs: what a reader without scripts sees, and posts.
 */
async function serverDrawnValue(page: Page, name: string): Promise<string | undefined> {
  const html = await (await page.request.get('/inspections/1/edit')).text()
  const control = new RegExp(`<input[^>]*\\bname="${name}"[^>]*>`).exec(html)?.[0]
  return control === undefined ? undefined : /\bvalue="([^"]*)"/.exec(control)?.[1]
}

/** Open the inspection's edit page once its island is live. */
async function openInspection(page: Page): Promise<void> {
  await page.goto('/inspections/1/edit')
  await waitForIslandReady(page)
  await expect(page.getByLabel('Title')).toHaveValue('Lift B, Résidence des Tilleuls')
}

/** The date box of the "Inspected on" field. */
const inspectedOnBox = (page: Page) => page.getByRole('textbox', { name: 'Inspected on' })

/**
 * The value a save's body carries for `name`, whatever shape the save took:
 * the scripted write's JSON (`{ fields: { … } }`), or a native post,
 * form-encoded or multipart.
 */
function postedValue(body: string, name: string): string | undefined {
  if (body.trimStart().startsWith('{')) {
    const fields = (JSON.parse(body) as { fields?: Record<string, unknown> }).fields ?? {}
    const value = fields[name]
    return value === undefined || value === null ? undefined : String(value)
  }
  if (!body.includes('Content-Disposition')) return new URLSearchParams(body).get(name) ?? undefined
  const part = new RegExp(`name="${name}"\\r?\\n\\r?\\n([^\\r\\n]*)`).exec(body)
  return part?.[1]
}

/**
 * Press Save and return the body of the write it sent to the inspection,
 * whatever verb and shape the form saves with: any request to the record's
 * address that is not a read.
 */
async function saveInspection(page: Page): Promise<string> {
  const posted = page.waitForRequest(
    (r) =>
      r.method() !== 'GET' &&
      /^\/api\/tables\/inspections\/records\/1(\/update)?$/.test(new URL(r.url()).pathname)
  )
  await page.getByRole('button', { name: 'Save' }).click()
  return (await posted).postData() ?? ''
}

/**
 * APP-PAGES-CRUD-116 … -119 — the same edit form in an app that declares
 * translations. A translation walk runs over the page's props only when `languages.translations` is
 * declared, and it must leave the driver's `Date` values whole: with or without translations, the
 * island's record carries a day as the `YYYY-MM-DD` the server-drawn control holds, and
 * `updated_at` as an instant. Saving such a form untouched is accepted, whatever the engine.
 */
const followupsApp = (withTranslations: boolean) => ({
  name: 'prospect-followups',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] as const },
  ...(withTranslations
    ? {
        languages: {
          default: 'fr',
          supported: [
            { code: 'fr', locale: 'fr-FR', label: 'Français', direction: 'ltr' as const },
          ],
          translations: { fr: { 'prospect.save': 'Enregistrer' } },
        },
      }
    : {}),
  tables: [
    {
      id: 1,
      name: 'prospects',
      fields: [
        { id: 1, name: 'name', type: 'single-line-text' as const, required: true },
        { id: 2, name: 'next_followup_at', type: 'date' as const },
        {
          id: 3,
          name: 'tags',
          type: 'multi-select' as const,
          options: ['hot', 'no_code', 'cold'],
        },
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
      name: 'prospect-edit',
      path: '/prospects/:id/edit',
      meta: { lang: 'fr-FR', title: 'Fiche prospect', description: 'Suivi d’un prospect' },
      components: [
        {
          type: 'form' as const,
          dataSource: { table: 'prospects', mode: 'single' as const, param: 'id' },
          fields: [
            { field: 'name', label: 'Nom' },
            { field: 'next_followup_at', label: 'Prochaine relance' },
            { field: 'tags', label: 'Étiquettes' },
          ],
          action: {
            type: 'crud' as const,
            operation: 'update' as const,
            table: 'prospects',
            submitLabel: withTranslations ? '$t:prospect.save' : 'Enregistrer',
          },
        },
      ],
    },
  ],
})

/**
 * The prospect Atelier Brun, to call back on 2 November, tagged hot and
 * no-code — created through the records API, so each engine stores the
 * multi-select in its own column type.
 */
async function seedProspect(page: Page): Promise<void> {
  const created = await page.request.post('/api/tables/prospects/records', {
    data: {
      fields: { name: 'Atelier Brun', next_followup_at: '2026-11-02', tags: ['hot', 'no_code'] },
    },
  })
  expect(created.status(), await created.text()).toBe(201)
}

/** The prospect's fields as the records API reads them. */
async function storedProspect(page: Page): Promise<Record<string, unknown>> {
  const response = await page.request.get('/api/tables/prospects/records/1')
  expect(response.ok(), await response.text()).toBe(true)
  return ((await response.json()) as { fields: Record<string, unknown> }).fields
}

/** The server-drawn edit page of the prospect, before any script runs. */
const prospectPageHtml = async (page: Page): Promise<string> =>
  (await page.request.get('/prospects/1/edit')).text()

/** The record the edit form's island props carry, as the server wrote them. */
function islandRecordOf(html: string): Record<string, unknown> {
  const raw = /data-island="crud-form"[^>]*?data-island-props="([^"]*)"/.exec(html)?.[1]
  expect(raw, 'the edit form carries its island props').toBeDefined()
  const decoded = (raw ?? '{}')
    .replaceAll('&quot;', '"')
    .replaceAll('&#x27;', "'")
    .replaceAll('&lt;', '<')
    .replaceAll('&gt;', '>')
    .replaceAll('&amp;', '&')
  return ((JSON.parse(decoded) as { record?: Record<string, unknown> }).record ?? {}) as Record<
    string,
    unknown
  >
}

/** The `value` the server-drawn control named `name` holds. */
function drawnValueIn(html: string, name: string): string | undefined {
  const control = new RegExp(`<input[^>]*\\bname="${name}"[^>]*>`).exec(html)?.[0]
  return control === undefined ? undefined : /\bvalue="([^"]*)"/.exec(control)?.[1]
}

/** Open the prospect's edit page once its island is live. */
async function openProspect(page: Page): Promise<void> {
  await page.goto('/prospects/1/edit')
  await waitForIslandReady(page)
  await expect(page.getByLabel('Nom')).toHaveValue('Atelier Brun')
}

/**
 * Press Enregistrer, leaving every field as it opened, and return the status
 * the save was answered with.
 */
async function saveProspectUntouched(page: Page): Promise<number> {
  const answered = page.waitForResponse(
    (r) => r.request().method() !== 'GET' && r.url().includes('/api/tables/prospects/records/1')
  )
  await page.getByRole('button', { name: 'Enregistrer' }).click()
  return (await answered).status()
}

/** After an untouched save: the editor is back on the form, and nothing was lost. */
async function expectProspectKept(page: Page): Promise<void> {
  await expect(page).toHaveURL(/\/prospects\/1\/edit$/)
  const stored = await storedProspect(page)
  expect(stored['next_followup_at']).toBe('2026-11-02')
  expect([...((stored['tags'] as readonly string[] | undefined) ?? [])].sort()).toEqual([
    'hot',
    'no_code',
  ])
}

test.describe('US-PAGES-CRUD-COMPONENTS-009: Date Fields Open Prefilled for Editing', () => {
  test(
    'APP-PAGES-CRUD-107: an edit form opens a `date` field holding the day the record stores, drawn as the day in the page format and held as `YYYY-MM-DD`',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedAdmin }) => {
      // GIVEN: on PostgreSQL, a lift inspected on 20 October 2026, which the
      // records API reads back as that day
      await startServerWithSchema(inspectionsApp)
      await executeQuery(LIFT_INSPECTION)
      await createAuthenticatedAdmin()
      expect((await storedInspection(page))['inspected_on']).toBe('2026-10-20')

      // WHEN: the inspector's edit page is drawn by the server
      // THEN: its date control already holds the day as `YYYY-MM-DD`, the
      // shape the control posts and reads back
      expect(await serverDrawnValue(page, 'inspected_on')).toBe('2026-10-20')

      // WHEN: the inspector opens the edit page
      await openInspection(page)

      // THEN: the date box shows 20 October in the page's own (English, US)
      // format, never an empty box
      await expect(inspectedOnBox(page)).toHaveValue('10/20/2026')
    }
  )

  test(
    'APP-PAGES-CRUD-108: a prefilled `date` field offers its Clear control, and saving the form without touching it keeps the day',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedAdmin }) => {
      // GIVEN: on PostgreSQL, the lift inspected on 20 October, on its edit page
      await startServerWithSchema(inspectionsApp)
      await executeQuery(LIFT_INSPECTION)
      await createAuthenticatedAdmin()
      await openInspection(page)

      // THEN: the optional date holding a day offers its Clear control
      await expect(page.getByRole('button', { name: 'Clear Inspected on' })).toBeVisible()

      // WHEN: the inspector retitles the inspection and saves, leaving the date alone
      await page.getByLabel('Title').fill('Lift B, Résidence des Tilleuls (annual check)')
      const body = await saveInspection(page)

      // THEN: the save carries the day the form held, as `YYYY-MM-DD`
      expect(postedValue(body, 'inspected_on')).toBe('2026-10-20')

      // AND: the new title is stored and the inspection date is still 20 October
      await expect
        .poll(async () => (await storedInspection(page))['title'])
        .toBe('Lift B, Résidence des Tilleuls (annual check)')
      expect((await storedInspection(page))['inspected_on']).toBe('2026-10-20')

      // AND: the edit page, opened again, still shows the day
      await page.goto('/inspections/1/edit')
      await waitForIslandReady(page)
      await expect(inspectedOnBox(page)).toHaveValue('10/20/2026')
    }
  )

  test(
    'APP-PAGES-CRUD-109: on SQLite, which stores a `date` as its day, an edit form opens the field prefilled with its Clear control as well',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedAdmin }) => {
      // GIVEN: the same inspection, on SQLite
      await startServerWithSchema(inspectionsApp, { databaseEngine: 'sqlite', mode: 'spawn' })
      await executeQuery(LIFT_INSPECTION)
      await createAuthenticatedAdmin()
      expect((await storedInspection(page))['inspected_on']).toBe('2026-10-20')

      // WHEN: the inspector opens the edit page
      expect(await serverDrawnValue(page, 'inspected_on')).toBe('2026-10-20')
      await openInspection(page)

      // THEN: the date box shows 20 October and offers its Clear control
      await expect(inspectedOnBox(page)).toHaveValue('10/20/2026')
      await expect(page.getByRole('button', { name: 'Clear Inspected on' })).toBeVisible()
    }
  )

  test(
    'APP-PAGES-CRUD-110: beside a prefilled `date`, a `datetime` field still opens holding its instant in its time zone, with its Clear control',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedAdmin }) => {
      // GIVEN: on PostgreSQL, the lift's next visit due on 4 November at
      // 09:00 UTC, a column read in UTC
      await startServerWithSchema(inspectionsApp)
      await executeQuery(LIFT_INSPECTION)
      await createAuthenticatedAdmin()

      // WHEN: the inspector opens the edit page
      await openInspection(page)

      // THEN: the date-and-time input reads 4 November, 09:00, and offers Clear
      await expect(page.getByRole('textbox', { name: 'Next visit' })).toHaveValue(
        '2026-11-04T09:00'
      )
      await expect(page.getByRole('button', { name: 'Clear Next visit' })).toBeVisible()
    }
  )

  test(
    'APP-PAGES-CRUD-116: on PostgreSQL in an app that declares translations, an edit form receives a `date` field as its `YYYY-MM-DD` day and the record’s `updated_at` as its instant, never as an empty object',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: on PostgreSQL, a French app that declares translations, and the
      // prospect Atelier Brun to call back on 2 November 2026
      await startServerWithSchema(followupsApp(true))
      await createAuthenticatedAdmin()
      await seedProspect(page)
      expect((await storedProspect(page))['next_followup_at']).toBe('2026-11-02')

      // WHEN: the server draws the prospect's edit page
      const html = await prospectPageHtml(page)

      // THEN: the date control already holds the day as `YYYY-MM-DD`
      expect(drawnValueIn(html, 'next_followup_at')).toBe('2026-11-02')

      // AND: the record the island receives holds that same day, and its
      // `updated_at` as an ISO instant, not `{}`
      const record = islandRecordOf(html)
      expect(record['next_followup_at']).toBe('2026-11-02')
      expect(typeof record['updated_at']).toBe('string')
      expect(String(record['updated_at'])).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}/)

      // WHEN: the sales rep opens the edit page
      await openProspect(page)

      // THEN: the date box shows 2 November in the page's French format
      await expect(page.getByRole('textbox', { name: 'Prochaine relance' })).toHaveValue(
        '02/11/2026'
      )
    }
  )

  test(
    'APP-PAGES-CRUD-117: on PostgreSQL in an app that declares translations, saving an edit form untouched is accepted and keeps the record’s date and every multi-select choice',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: on PostgreSQL, the French app with translations, and Atelier
      // Brun to call back on 2 November, tagged hot and no-code
      await startServerWithSchema(followupsApp(true))
      await createAuthenticatedAdmin()
      await seedProspect(page)
      await openProspect(page)

      // WHEN: the sales rep presses Enregistrer without changing anything
      const status = await saveProspectUntouched(page)

      // THEN: the save is accepted, never refused with a 400 naming a field
      expect(status).toBeLessThan(400)

      // AND: the rep is back on the form, the date is still 2 November and
      // both tags are still there
      await expectProspectKept(page)
    }
  )

  test(
    'APP-PAGES-CRUD-118: on PostgreSQL without translations, an edit form receives a `date` field as its `YYYY-MM-DD` day, and saving it untouched keeps the date and every multi-select choice',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: on PostgreSQL, the same app with no translations declared
      await startServerWithSchema(followupsApp(false))
      await createAuthenticatedAdmin()
      await seedProspect(page)

      // WHEN: the server draws the prospect's edit page
      const html = await prospectPageHtml(page)

      // THEN: the control and the island's record both hold the day as
      // `YYYY-MM-DD`, never the instant of its UTC midnight
      expect(drawnValueIn(html, 'next_followup_at')).toBe('2026-11-02')
      expect(islandRecordOf(html)['next_followup_at']).toBe('2026-11-02')

      // WHEN: the sales rep opens the edit page and saves it untouched
      await openProspect(page)
      await expect(page.getByRole('textbox', { name: 'Prochaine relance' })).toHaveValue(
        '02/11/2026'
      )
      const status = await saveProspectUntouched(page)

      // THEN: the save is accepted and the date and both tags are kept
      expect(status).toBeLessThan(400)
      await expectProspectKept(page)
    }
  )

  test(
    'APP-PAGES-CRUD-119: on SQLite, saving an edit form holding a `date` and a multi-select untouched is accepted and keeps both',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: the French app with translations, on SQLite
      await startServerWithSchema(followupsApp(true), { databaseEngine: 'sqlite', mode: 'spawn' })
      await createAuthenticatedAdmin()
      await seedProspect(page)

      // WHEN: the sales rep opens the edit page
      await openProspect(page)

      // THEN: the date box shows 2 November
      await expect(page.getByRole('textbox', { name: 'Prochaine relance' })).toHaveValue(
        '02/11/2026'
      )

      // WHEN: the rep presses Enregistrer without changing anything
      const status = await saveProspectUntouched(page)

      // THEN: the save is accepted and the date and both tags are kept
      expect(status).toBeLessThan(400)
      await expectProspectKept(page)
    }
  )

  // REGRESSION TEST (@regression) — the inspection steps on PostgreSQL share one
  // boot, each resetting the inspection first; the prospect desk reboots on a
  // fresh PostgreSQL database per app, and each SQLite step boots its own
  // spawned server.
  test(
    'APP-PAGES-CRUD-DATE-PREFILL-REGRESSION: an inspector opens an inspection whose date and next visit are prefilled, saves it untouched, and finds the same on SQLite',
    { tag: ['@regression', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedAdmin }) => {
      await test.step('Setup: start the lift-inspections desk on PostgreSQL with one inspection, signed in as an admin', async () => {
        await startServerWithSchema(inspectionsApp)
        await executeQuery(LIFT_INSPECTION)
        await createAuthenticatedAdmin()
      })

      await test.step('APP-PAGES-CRUD-107: an edit form opens a `date` field holding the day the record stores, drawn as the day in the page format and held as `YYYY-MM-DD`', async () => {
        expect((await storedInspection(page))['inspected_on']).toBe('2026-10-20')
        expect(await serverDrawnValue(page, 'inspected_on')).toBe('2026-10-20')
        await openInspection(page)
        await expect(inspectedOnBox(page)).toHaveValue('10/20/2026')
      })

      await test.step('APP-PAGES-CRUD-110: beside a prefilled `date`, a `datetime` field still opens holding its instant in its time zone, with its Clear control', async () => {
        await expect(page.getByRole('textbox', { name: 'Next visit' })).toHaveValue(
          '2026-11-04T09:00'
        )
        await expect(page.getByRole('button', { name: 'Clear Next visit' })).toBeVisible()
      })

      await test.step('APP-PAGES-CRUD-108: a prefilled `date` field offers its Clear control, and saving the form without touching it keeps the day', async () => {
        await executeQuery(RESET_INSPECTION)
        await openInspection(page)
        await expect(page.getByRole('button', { name: 'Clear Inspected on' })).toBeVisible()
        await page.getByLabel('Title').fill('Lift B, Résidence des Tilleuls (annual check)')
        const body = await saveInspection(page)
        expect(postedValue(body, 'inspected_on')).toBe('2026-10-20')
        await expect
          .poll(async () => (await storedInspection(page))['title'])
          .toBe('Lift B, Résidence des Tilleuls (annual check)')
        expect((await storedInspection(page))['inspected_on']).toBe('2026-10-20')
        await page.goto('/inspections/1/edit')
        await waitForIslandReady(page)
        await expect(inspectedOnBox(page)).toHaveValue('10/20/2026')
      })

      await test.step('APP-PAGES-CRUD-116: on PostgreSQL in an app that declares translations, an edit form receives a `date` field as its `YYYY-MM-DD` day and the record’s `updated_at` as its instant, never as an empty object', async () => {
        // Another app: a fresh database for the prospect desk, on PostgreSQL
        await startServerWithSchema(followupsApp(true), { freshDatabase: true })
        await createAuthenticatedAdmin()
        await seedProspect(page)
        expect((await storedProspect(page))['next_followup_at']).toBe('2026-11-02')
        const html = await prospectPageHtml(page)
        expect(drawnValueIn(html, 'next_followup_at')).toBe('2026-11-02')
        const record = islandRecordOf(html)
        expect(record['next_followup_at']).toBe('2026-11-02')
        expect(typeof record['updated_at']).toBe('string')
        expect(String(record['updated_at'])).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}/)
        await openProspect(page)
        await expect(page.getByRole('textbox', { name: 'Prochaine relance' })).toHaveValue(
          '02/11/2026'
        )
      })

      await test.step('APP-PAGES-CRUD-117: on PostgreSQL in an app that declares translations, saving an edit form untouched is accepted and keeps the record’s date and every multi-select choice', async () => {
        await openProspect(page)
        const status = await saveProspectUntouched(page)
        expect(status).toBeLessThan(400)
        await expectProspectKept(page)
      })

      await test.step('APP-PAGES-CRUD-118: on PostgreSQL without translations, an edit form receives a `date` field as its `YYYY-MM-DD` day, and saving it untouched keeps the date and every multi-select choice', async () => {
        await startServerWithSchema(followupsApp(false), { freshDatabase: true })
        await createAuthenticatedAdmin()
        await seedProspect(page)
        const html = await prospectPageHtml(page)
        expect(drawnValueIn(html, 'next_followup_at')).toBe('2026-11-02')
        expect(islandRecordOf(html)['next_followup_at']).toBe('2026-11-02')
        await openProspect(page)
        await expect(page.getByRole('textbox', { name: 'Prochaine relance' })).toHaveValue(
          '02/11/2026'
        )
        const status = await saveProspectUntouched(page)
        expect(status).toBeLessThan(400)
        await expectProspectKept(page)
      })

      await test.step('APP-PAGES-CRUD-109: on SQLite, which stores a `date` as its day, an edit form opens the field prefilled with its Clear control as well', async () => {
        // A second engine: a spawned server, since the in-process worker
        // stays bound to PostgreSQL
        await startServerWithSchema(inspectionsApp, { databaseEngine: 'sqlite', mode: 'spawn' })
        await executeQuery(LIFT_INSPECTION)
        await createAuthenticatedAdmin()
        expect((await storedInspection(page))['inspected_on']).toBe('2026-10-20')
        expect(await serverDrawnValue(page, 'inspected_on')).toBe('2026-10-20')
        await openInspection(page)
        await expect(inspectedOnBox(page)).toHaveValue('10/20/2026')
        await expect(page.getByRole('button', { name: 'Clear Inspected on' })).toBeVisible()
      })

      await test.step('APP-PAGES-CRUD-119: on SQLite, saving an edit form holding a `date` and a multi-select untouched is accepted and keeps both', async () => {
        await startServerWithSchema(followupsApp(true), {
          databaseEngine: 'sqlite',
          mode: 'spawn',
          freshDatabase: true,
        })
        await createAuthenticatedAdmin()
        await seedProspect(page)
        await openProspect(page)
        await expect(page.getByRole('textbox', { name: 'Prochaine relance' })).toHaveValue(
          '02/11/2026'
        )
        const status = await saveProspectUntouched(page)
        expect(status).toBeLessThan(400)
        await expectProspectKept(page)
      })
    }
  )
})
