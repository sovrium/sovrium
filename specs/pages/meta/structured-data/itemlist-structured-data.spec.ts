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
 * E2E Tests for an ItemList built from a list page's rows
 *
 * User Story: US-PAGES-META-STRUCTURED-DATA-007
 * Source: src/domain/models/app/pages/meta/structured-data.ts (meta.schema),
 *         src/presentation/render/page/structured-data.tsx
 *
 * `meta.schema.itemList` is decoded (`structured-data-item-list.ts`), and the renderer builds the
 * ItemList from the rows the requesting reader may read.
 */

/** Two published apps and one draft, in an order the sort must change. */
const APPS_SEED = `INSERT INTO apps (name, slug, status) VALUES
  ('Invoicing', 'invoicing', 'published'),
  ('CRM', 'crm', 'published'),
  ('Payroll', 'payroll', 'draft')`

/**
 * An app gallery whose /apps page lists the published apps by name, and
 * describes the same list to search engines with an `itemList` built from the
 * same rows. `readers` is who may read the `apps` table.
 */
const galleryApp = (readers: 'all' | readonly ['member', 'admin']) => ({
  name: 'app-gallery',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [
    {
      id: 1,
      name: 'apps',
      permissions: { read: readers },
      fields: [
        { id: 1, name: 'name', type: 'single-line-text' as const },
        { id: 2, name: 'slug', type: 'single-line-text' as const },
        { id: 3, name: 'status', type: 'single-line-text' as const },
      ],
    },
  ],
  pages: [
    {
      name: 'gallery',
      path: '/apps',
      meta: {
        lang: 'en-US',
        title: 'Apps',
        schema: {
          itemList: {
            dataSource: {
              table: 'apps',
              filter: [{ field: 'status', operator: 'eq', value: 'published' }],
              sort: [{ field: 'name', direction: 'asc' }],
            },
            item: { name: '$record.name', url: '/apps/$record.slug' },
          } as const,
        },
      },
      components: [{ type: 'text' as const, element: 'h1' as const, content: 'Apps' }],
    },
  ],
})

interface ItemListDocument {
  readonly '@type'?: string
  readonly itemListElement?: readonly {
    readonly '@type'?: string
    readonly position?: number
    readonly name?: string
    readonly url?: string
  }[]
}

/** The ItemList document of the current page, or `undefined` when none is emitted. */
const readItemList = async (page: Page): Promise<ItemListDocument | undefined> =>
  (await page.locator('script[type="application/ld+json"]').allTextContents())
    .map((text) => JSON.parse(text) as ItemListDocument)
    .find((document) => document['@type'] === 'ItemList')

test.describe('US-PAGES-META-STRUCTURED-DATA-007: ItemList structured data', () => {
  test(
    'APP-PAGES-ITEMLIST-001: an itemList bound to the listed table emits one ListItem per matching row, with position, name and full address',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a public gallery listing two published apps and one draft
      await startServerWithSchema(galleryApp('all'))
      await executeQuery(APPS_SEED)

      // WHEN: a search engine reads the gallery
      await page.goto('/apps')
      await expect(page.locator('h1')).toHaveText('Apps')
      const origin = new URL(page.url()).origin
      const list = await readItemList(page)

      // THEN: the page describes its list as one ItemList
      expect(list?.['@type']).toBe('ItemList')

      // AND: one ListItem per published app, in the declared order, each
      //      named by its row and addressed on the request host
      expect(list?.itemListElement).toEqual([
        { '@type': 'ListItem', position: 1, name: 'CRM', url: `${origin}/apps/crm` },
        { '@type': 'ListItem', position: 2, name: 'Invoicing', url: `${origin}/apps/invoicing` },
      ])
    }
  )

  test(
    'APP-PAGES-ITEMLIST-002: an itemList lists only the rows the reader may read, and nothing to a reader who may read none',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedMember }) => {
      // GIVEN: the same gallery, but the apps table is readable by members only
      await startServerWithSchema(galleryApp(['member', 'admin']))
      await executeQuery(APPS_SEED)

      // WHEN: an anonymous visitor (a crawler) reads the gallery
      await page.goto('/apps')
      await expect(page.locator('h1')).toHaveText('Apps')

      // THEN: no row reaches the JSON-LD: no ItemList names an app
      const anonymous = await readItemList(page)
      expect(anonymous?.itemListElement ?? []).toEqual([])
      const head = await page.locator('head').innerHTML()
      expect(head).not.toContain('Invoicing')
      expect(head).not.toContain('/apps/crm')

      // WHEN: a signed-in member reads the same page
      await createAuthenticatedMember({ email: 'lea@app-gallery.example' })
      await page.goto('/apps')

      // THEN (control): the member's ItemList names the two published apps
      const member = await readItemList(page)
      expect(member?.itemListElement?.map((item) => item.name)).toEqual(['CRM', 'Invoicing'])
    }
  )

  test(
    'APP-PAGES-ITEMLIST-REGRESSION: a list page describes the rows it lists to search engines, within the reader permissions',
    { tag: ['@regression', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedMember }) => {
      // GIVEN: the public gallery and its rows
      await startServerWithSchema(galleryApp('all'))
      await executeQuery(APPS_SEED)

      await test.step('APP-PAGES-ITEMLIST-001: one ListItem per matching row, in order', async () => {
        await page.goto('/apps')
        const origin = new URL(page.url()).origin
        const list = await readItemList(page)
        expect(list?.itemListElement?.map((item) => item.url)).toEqual([
          `${origin}/apps/crm`,
          `${origin}/apps/invoicing`,
        ])
      })

      await test.step('APP-PAGES-ITEMLIST-002: rows the reader may not read are absent', async () => {
        // A reboot on a fresh database: the table becomes members-only
        await startServerWithSchema(galleryApp(['member', 'admin']), { freshDatabase: true })
        await executeQuery(APPS_SEED)
        await page.goto('/apps')
        expect((await readItemList(page))?.itemListElement ?? []).toEqual([])
        await createAuthenticatedMember({ email: 'lea@app-gallery.example' })
        await page.goto('/apps')
        expect((await readItemList(page))?.itemListElement).toHaveLength(2)
      })
    }
  )
})
