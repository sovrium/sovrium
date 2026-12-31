/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import type { Page } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for every multi-select choice surviving a native save
 *
 * Source: docs/user-stories/as-developer/pages/crud-components.md
 * User Story: US-PAGES-CRUD-COMPONENTS-011
 *
 * These criteria have their own story, and so their own file, because the
 * update-form story holds the 50 criteria a story may carry.
 *
 * APP-PAGES-CRUD-120, -121 — an edit form bound to one record posts natively
 * to the record's form route, `/api/tables/<table>/records/<id>/update`. Its
 * multi-select is drawn, before any script runs, as one text input holding the
 * choices joined by commas (`hot,no_code`), which the route reads as those choices. Posted the way
 * HTML posts several values — the field's name repeated — the route keeps every one.
 */
const followupsApp = {
  name: 'prospect-followups',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] as const },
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
            submitLabel: 'Enregistrer',
          },
        },
      ],
    },
  ],
}

/** Atelier Brun, to call back on 2 November, tagged hot and no-code. */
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

/** The prospect's tags as stored, in a stable order. */
const storedTags = async (page: Page): Promise<readonly string[]> =>
  [...(((await storedProspect(page))['tags'] as readonly string[] | undefined) ?? [])].sort()

test.describe('US-PAGES-CRUD-COMPONENTS-011: Every Multi-Select Choice Survives a Native Save', () => {
  test(
    'APP-PAGES-CRUD-120: with JavaScript unavailable, saving an edit form keeps every choice its multi-select held',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, browser, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: Atelier Brun, tagged hot and no-code, and a sales rep signed in
      // on a browser that runs no script
      await startServerWithSchema(followupsApp)
      await createAuthenticatedAdmin()
      await seedProspect(page)
      await page.goto('/prospects/1/edit')
      const baseURL = new URL(page.url()).origin
      const context = await browser.newContext({ baseURL, javaScriptEnabled: false })
      await context.addCookies(await page.context().cookies())
      const noScript = await context.newPage()

      // WHEN: the rep renames the prospect and presses Enregistrer, leaving the
      // tags as the page drew them
      await noScript.goto('/prospects/1/edit')
      await noScript.getByLabel('Nom').fill('Atelier Brun & fils')
      const answered = noScript.waitForResponse(
        (r) => r.request().method() === 'POST' && r.url().includes('/records/1/update')
      )
      await noScript.getByRole('button', { name: 'Enregistrer' }).click()

      // THEN: the save is accepted and the rep lands back on the form, never on
      // a refusal naming the tags
      expect((await answered).status()).toBeLessThan(400)
      await expect(noScript).toHaveURL(/\/prospects\/1\/edit$/)

      // AND: the new name is stored, and so are both tags and the date
      expect((await storedProspect(page))['name']).toBe('Atelier Brun & fils')
      expect(await storedTags(page)).toEqual(['hot', 'no_code'])
      expect((await storedProspect(page))['next_followup_at']).toBe('2026-11-02')
      await context.close()
    }
  )

  test(
    'APP-PAGES-CRUD-121: an edit form post naming a multi-select field once per choice stores every choice, not only the last',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: Atelier Brun, tagged hot and no-code
      await startServerWithSchema(followupsApp)
      await createAuthenticatedAdmin()
      await seedProspect(page)

      // WHEN: the record's form route is posted the way a browser posts a
      // field holding several values — its name repeated, once per choice
      const form = new FormData()
      form.append('name', 'Atelier Brun')
      form.append('tags', 'hot')
      form.append('tags', 'cold')
      const response = await page.request.post('/api/tables/prospects/records/1/update', {
        form,
        maxRedirects: 0,
      })

      // THEN: the save is accepted
      expect(response.status(), await response.text()).toBeLessThan(400)

      // AND: both choices are stored, the first one included
      expect(await storedTags(page)).toEqual(['cold', 'hot'])
    }
  )

  // REGRESSION TEST (@regression) — one boot serves both steps.
  test(
    'APP-PAGES-CRUD-NATIVE-MULTI-SELECT-REGRESSION: a sales rep without JavaScript saves a tagged prospect and keeps its tags, and a post naming each tag stores them all',
    { tag: ['@regression', '@domain:pages'] },
    async ({ page, browser, startServerWithSchema, createAuthenticatedAdmin }) => {
      await test.step('Setup: start the prospect desk with Atelier Brun, tagged hot and no-code, signed in as an admin', async () => {
        await startServerWithSchema(followupsApp)
        await createAuthenticatedAdmin()
        await seedProspect(page)
      })

      await test.step('APP-PAGES-CRUD-120: with JavaScript unavailable, saving an edit form keeps every choice its multi-select held', async () => {
        await page.goto('/prospects/1/edit')
        const baseURL = new URL(page.url()).origin
        const context = await browser.newContext({ baseURL, javaScriptEnabled: false })
        await context.addCookies(await page.context().cookies())
        const noScript = await context.newPage()
        await noScript.goto('/prospects/1/edit')
        await noScript.getByLabel('Nom').fill('Atelier Brun & fils')
        const answered = noScript.waitForResponse(
          (r) => r.request().method() === 'POST' && r.url().includes('/records/1/update')
        )
        await noScript.getByRole('button', { name: 'Enregistrer' }).click()
        expect((await answered).status()).toBeLessThan(400)
        await expect(noScript).toHaveURL(/\/prospects\/1\/edit$/)
        expect((await storedProspect(page))['name']).toBe('Atelier Brun & fils')
        expect(await storedTags(page)).toEqual(['hot', 'no_code'])
        expect((await storedProspect(page))['next_followup_at']).toBe('2026-11-02')
        await context.close()
      })

      await test.step('APP-PAGES-CRUD-121: an edit form post naming a multi-select field once per choice stores every choice, not only the last', async () => {
        const form = new FormData()
        form.append('name', 'Atelier Brun')
        form.append('tags', 'hot')
        form.append('tags', 'cold')
        const response = await page.request.post('/api/tables/prospects/records/1/update', {
          form,
          maxRedirects: 0,
        })
        expect(response.status(), await response.text()).toBeLessThan(400)
        expect(await storedTags(page)).toEqual(['cold', 'hot'])
      })
    }
  )
})
