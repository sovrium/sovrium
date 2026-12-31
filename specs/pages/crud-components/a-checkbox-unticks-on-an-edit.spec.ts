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
 * E2E Tests for a checkbox an edit form can untick
 *
 * Source: docs/user-stories/as-developer/pages/crud-components.md
 * User Story: US-PAGES-CRUD-COMPONENTS-013
 *
 * These criteria have their own story, and so their own file, because the
 * update-form story holds the 50 criteria a story may carry.
 *
 * An edit form bound to one record posts natively to `/api/tables/<table>/records/<id>/update`.
 * HTML leaves an unticked box out of the body, so the form tells the route which boxes it drew: a
 * box the reader unticks is stored `false`, a ticked one `true` on both engines, and a flag the
 * form does not show keeps its value. A field declared `control: switch` is drawn as a switch.
 */

/** Both engines: PostgreSQL in process, SQLite on its own spawned server. */
const ENGINES = ['postgres', 'sqlite'] as const

/**
 * A maintenance desk's equipment: each item says whether it is in service and
 * whether it is on loan (a switch), and keeps an `archived` flag its edit form
 * does not show.
 */
const equipmentDeskApp = {
  name: 'equipment-desk',
  tables: [
    {
      id: 1,
      name: 'items',
      fields: [
        { id: 1, name: 'title', type: 'single-line-text' as const, required: true },
        { id: 2, name: 'in_service', type: 'checkbox' as const, default: false },
        { id: 3, name: 'on_loan', type: 'checkbox' as const, default: false },
        { id: 4, name: 'archived', type: 'checkbox' as const, default: false },
      ],
      permissions: { read: 'all', create: 'all', update: 'all' } as const,
    },
  ],
  pages: [
    {
      name: 'item',
      path: '/items/:id',
      meta: { lang: 'en-GB', title: 'Equipment item' },
      components: [
        {
          type: 'form' as const,
          dataSource: { table: 'items', mode: 'single' as const, param: 'id' },
          action: {
            type: 'crud' as const,
            operation: 'update' as const,
            table: 'items',
            submitLabel: 'Save',
          },
          fields: [
            { field: 'title', label: 'Title' },
            { field: 'in_service', label: 'In service' },
            { field: 'on_loan', label: 'On loan', control: 'switch' as const },
          ],
        },
      ],
    },
  ],
}

/**
 * The same desk, its edit form also showing the archived flag, read only: a
 * technician sees whether an item is archived but archives nothing here.
 */
const readOnlyArchiveDeskApp = {
  ...equipmentDeskApp,
  pages: [
    {
      ...equipmentDeskApp.pages[0]!,
      components: [
        {
          ...equipmentDeskApp.pages[0]!.components[0]!,
          fields: [
            ...equipmentDeskApp.pages[0]!.components[0]!.fields,
            { field: 'archived', label: 'Archived', readOnly: true },
          ],
        },
      ],
    },
  ],
}

/** Boot the equipment desk on `engine`, with nothing stored yet. */
async function bootOn(
  startServerWithSchema: (app: typeof equipmentDeskApp, options: object) => Promise<unknown>,
  engine: (typeof ENGINES)[number]
): Promise<void> {
  await startServerWithSchema(equipmentDeskApp, {
    freshDatabase: true,
    databaseEngine: engine,
    ...(engine === 'sqlite' && { mode: 'spawn' }),
  })
}

/** The bench drill, stored with each flag set to `flags`. */
async function seedDrill(page: Page, flags: boolean): Promise<void> {
  const created = await page.request.post('/api/tables/items/records', {
    data: {
      fields: { title: 'Bench drill', in_service: flags, on_loan: flags, archived: flags },
    },
  })
  expect(created.status(), await created.text()).toBe(201)
}

/** The drill's three flags as the records API reads them. */
async function storedFlags(page: Page): Promise<Record<string, unknown>> {
  const response = await page.request.get('/api/tables/items/records/1')
  expect(response.ok(), await response.text()).toBe(true)
  const { fields } = (await response.json()) as { fields: Record<string, unknown> }
  return {
    in_service: fields['in_service'],
    on_loan: fields['on_loan'],
    archived: fields['archived'],
  }
}

/** The drill's page, opened in a browser that runs no script, as the reader's own page posts it. */
async function openWithoutScripts(page: Page, browser: Browser): Promise<Page> {
  const context = await browser.newContext({
    baseURL: new URL(page.url()).origin,
    javaScriptEnabled: false,
  })
  const noScript = await context.newPage()
  await noScript.goto('/items/1')
  return noScript
}

/** Press Save on the drill's page and wait for the record's form route to answer. */
async function saveDrill(page: Page): Promise<void> {
  const answered = page.waitForResponse(
    (r) => r.request().method() !== 'GET' && r.url().includes('/records/1')
  )
  await page.getByRole('button', { name: 'Save' }).click()
  expect((await answered).status()).toBeLessThan(400)
}

test.describe('US-PAGES-CRUD-COMPONENTS-013: A Checkbox Unticks on an Edit Form', () => {
  test(
    'APP-PAGES-CRUD-131: without JavaScript, unticking a checkbox on an edit form stores false, and a checkbox column the form does not show keeps its value, on both engines',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, browser, startServerWithSchema }) => {
      for (const engine of ENGINES) {
        // GIVEN: the bench drill, in service, on loan and archived, open in a
        // browser that runs no script
        await bootOn(startServerWithSchema, engine)
        await seedDrill(page, true)
        await page.goto('/items/1')
        const noScript = await openWithoutScripts(page, browser)
        const inService = noScript.getByRole('checkbox', { name: 'In service' })
        await expect(inService, engine).toBeChecked()

        // WHEN: the technician unticks In service and saves
        await inService.uncheck()
        await saveDrill(noScript)
        await noScript.context().close()

        // THEN: In service is stored false, and the archived flag the form does
        // not show is still true
        const stored = await storedFlags(page)
        expect({ in_service: stored['in_service'], archived: stored['archived'] }, engine).toEqual({
          in_service: false,
          archived: true,
        })
      }
    }
  )

  test(
    'APP-PAGES-CRUD-132: without JavaScript, ticking a checkbox on an edit form stores a boolean true the records API reads as true, and the record form route reads a posted on as true, on both engines',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, browser, startServerWithSchema }) => {
      for (const engine of ENGINES) {
        // GIVEN: the bench drill, out of service, not on loan, not archived,
        // open in a browser that runs no script
        await bootOn(startServerWithSchema, engine)
        await seedDrill(page, false)
        await page.goto('/items/1')
        const noScript = await openWithoutScripts(page, browser)

        // WHEN: the technician ticks In service and saves
        await noScript.getByRole('checkbox', { name: 'In service' }).check()
        await saveDrill(noScript)
        await noScript.context().close()

        // THEN: In service reads back true, and the archived flag stays false
        const stored = await storedFlags(page)
        expect({ in_service: stored['in_service'], archived: stored['archived'] }, engine).toEqual({
          in_service: true,
          archived: false,
        })

        // WHEN: the record form route is posted the way a browser posts a
        // ticked box with no value of its own
        const posted = await page.request.post('/api/tables/items/records/1/update', {
          form: { _redirect: '', title: 'Bench drill', archived: 'on' },
          maxRedirects: 0,
        })

        // THEN: the archived flag reads true, as a boolean
        expect(posted.status(), engine).toBeLessThan(400)
        expect((await storedFlags(page))['archived'], engine).toBe(true)
      }
    }
  )

  test(
    'APP-PAGES-CRUD-133: a checkbox column declared control switch on an edit form is drawn as a switch named by its label, before and after the page scripts run, and saves false when turned off and true when turned on',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, browser, startServerWithSchema }) => {
      // GIVEN: the bench drill, on loan
      await bootOn(startServerWithSchema, 'postgres')
      await seedDrill(page, true)

      // WHEN: the technician opens its page
      await page.goto('/items/1')

      // THEN: On loan is a switch, switched on, and In service stays a checkbox
      await expect(page.getByRole('switch', { name: 'On loan' })).toBeChecked()
      await expect(page.getByRole('checkbox', { name: 'On loan' })).toHaveCount(0)
      await expect(page.getByRole('checkbox', { name: 'In service' })).toBeChecked()

      // AND: a browser that runs no script is served the same switch
      const context = await browser.newContext({
        baseURL: new URL(page.url()).origin,
        javaScriptEnabled: false,
      })
      const noScript = await context.newPage()
      await noScript.goto('/items/1')
      await expect(noScript.getByRole('switch', { name: 'On loan' })).toBeChecked()
      await context.close()

      // WHEN: the technician turns On loan off and saves
      const onLoan = page.getByRole('switch', { name: 'On loan' })
      await onLoan.click()
      await expect(onLoan).not.toBeChecked()
      await saveDrill(page)

      // THEN: On loan is stored false
      expect((await storedFlags(page))['on_loan']).toBe(false)

      // WHEN: the technician opens the page again, turns On loan on and saves
      await page.goto('/items/1')
      await page.getByRole('switch', { name: 'On loan' }).click()
      await saveDrill(page)

      // THEN: On loan is stored true
      expect((await storedFlags(page))['on_loan']).toBe(true)
    }
  )

  test(
    'APP-PAGES-CRUD-134: a checkbox the edit form declares readOnly shows its stored state and cannot be changed, before and after the page scripts run, and a save keeps the stored value',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, browser, startServerWithSchema }) => {
      // GIVEN: the equipment desk whose edit form shows the archived flag read
      // only, and the bench drill, archived and in service
      await startServerWithSchema(readOnlyArchiveDeskApp, { freshDatabase: true })
      await seedDrill(page, true)
      await page.goto('/items/1')
      await waitForIslandReady(page, '[data-island="crud-form"]')
      const archived = page.getByRole('checkbox', { name: 'Archived' })

      // THEN: Archived is shown ticked
      await expect(archived).toBeVisible()
      await expect(archived).toBeChecked()

      // WHEN: the technician clicks it, unticks In service and saves
      await archived.dispatchEvent('click')

      // THEN: Archived stays ticked, and after the save it is still stored true
      await expect(archived).toBeChecked()
      await page.getByRole('checkbox', { name: 'In service' }).uncheck()
      await saveDrill(page)
      expect(await storedFlags(page)).toMatchObject({ in_service: false, archived: true })

      // WHEN: she opens the drill in a browser that runs no script, clicks
      // Archived, ticks In service and saves
      const noScript = await openWithoutScripts(page, browser)
      const plainArchived = noScript.getByRole('checkbox', { name: 'Archived' })
      await expect(plainArchived).toBeVisible()
      await expect(plainArchived).toBeChecked()
      await plainArchived.dispatchEvent('click')
      await expect(plainArchived).toBeChecked()
      await noScript.getByRole('checkbox', { name: 'In service' }).check()
      await saveDrill(noScript)
      await noScript.context().close()

      // THEN: In service is stored true, and Archived is still true
      expect(await storedFlags(page)).toMatchObject({ in_service: true, archived: true })
    }
  )

  // REGRESSION TEST (@regression)
  test(
    'APP-PAGES-CRUD-CHECKBOX-UNTICK-REGRESSION: a technician takes a bench drill out of service and off loan, then back, on both engines',
    { tag: ['@regression', '@domain:pages'] },
    async ({ page, browser, startServerWithSchema }) => {
      for (const engine of ENGINES) {
        await test.step(`Setup: start the equipment desk on ${engine} with the bench drill in service, on loan and archived`, async () => {
          await bootOn(startServerWithSchema, engine)
          await seedDrill(page, true)
          await page.goto('/items/1')
        })

        await test.step('APP-PAGES-CRUD-131: without JavaScript, unticking a checkbox on an edit form stores false, and a checkbox column the form does not show keeps its value, on both engines', async () => {
          const noScript = await openWithoutScripts(page, browser)
          await noScript.getByRole('checkbox', { name: 'In service' }).uncheck()
          await saveDrill(noScript)
          await noScript.context().close()
          const stored = await storedFlags(page)
          expect(
            { in_service: stored['in_service'], archived: stored['archived'] },
            engine
          ).toEqual({ in_service: false, archived: true })
        })

        await test.step('APP-PAGES-CRUD-132: without JavaScript, ticking a checkbox on an edit form stores a boolean true the records API reads as true, and the record form route reads a posted on as true, on both engines', async () => {
          const noScript = await openWithoutScripts(page, browser)
          await noScript.getByRole('checkbox', { name: 'In service' }).check()
          await saveDrill(noScript)
          await noScript.context().close()
          expect((await storedFlags(page))['in_service'], engine).toBe(true)
          const patched = await page.request.patch('/api/tables/items/records/1', {
            data: { fields: { archived: false } },
          })
          expect(patched.ok(), engine).toBe(true)
          const posted = await page.request.post('/api/tables/items/records/1/update', {
            form: { _redirect: '', title: 'Bench drill', archived: 'on' },
            maxRedirects: 0,
          })
          expect(posted.status(), engine).toBeLessThan(400)
          expect((await storedFlags(page))['archived'], engine).toBe(true)
        })

        await test.step('APP-PAGES-CRUD-133: a checkbox column declared control switch on an edit form is drawn as a switch named by its label, before and after the page scripts run, and saves false when turned off and true when turned on', async () => {
          await page.goto('/items/1')
          await expect(page.getByRole('switch', { name: 'On loan' })).toBeChecked()
          await expect(page.getByRole('checkbox', { name: 'On loan' })).toHaveCount(0)
          const context = await browser.newContext({
            baseURL: new URL(page.url()).origin,
            javaScriptEnabled: false,
          })
          const noScript = await context.newPage()
          await noScript.goto('/items/1')
          await expect(noScript.getByRole('switch', { name: 'On loan' })).toBeChecked()
          await context.close()
          await page.getByRole('switch', { name: 'On loan' }).click()
          await saveDrill(page)
          expect((await storedFlags(page))['on_loan'], engine).toBe(false)
          await page.goto('/items/1')
          await page.getByRole('switch', { name: 'On loan' }).click()
          await saveDrill(page)
          expect((await storedFlags(page))['on_loan'], engine).toBe(true)
        })
      }

      await test.step('APP-PAGES-CRUD-134: a checkbox the edit form declares readOnly shows its stored state and cannot be changed, before and after the page scripts run, and a save keeps the stored value', async () => {
        await startServerWithSchema(readOnlyArchiveDeskApp, { freshDatabase: true })
        await seedDrill(page, true)
        await page.goto('/items/1')
        await waitForIslandReady(page, '[data-island="crud-form"]')
        const archived = page.getByRole('checkbox', { name: 'Archived' })
        await expect(archived).toBeChecked()
        await archived.dispatchEvent('click')
        await expect(archived).toBeChecked()
        await page.getByRole('checkbox', { name: 'In service' }).uncheck()
        await saveDrill(page)
        expect(await storedFlags(page)).toMatchObject({ in_service: false, archived: true })
        const noScript = await openWithoutScripts(page, browser)
        const plainArchived = noScript.getByRole('checkbox', { name: 'Archived' })
        await expect(plainArchived).toBeChecked()
        await plainArchived.dispatchEvent('click')
        await expect(plainArchived).toBeChecked()
        await noScript.getByRole('checkbox', { name: 'In service' }).check()
        await saveDrill(noScript)
        await noScript.context().close()
        expect(await storedFlags(page)).toMatchObject({ in_service: true, archived: true })
      })
    }
  )
})
