/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { items } from '@/specs/admin/_items'
import { test, expect } from '@/specs/fixtures'
import type { ServerFixtures } from '@/specs/fixtures/types'
import type { APIRequestContext, Page } from '@playwright/test'

/**
 * E2E specs for reading translatable record content in the active language.
 *
 * Source story: docs/user-stories/as-developer/internationalization/record-content.md
 *   → US-I18N-RECORD-CONTENT-002
 * Schema: src/domain/models/app/tables/fields/field-types/text/single-line-text-field.ts
 *         (`TranslatableOptionSchema`), src/domain/models/api/tables/params.ts (`lang`)
 *
 * Named after its story, as the story-to-spec mapping expects. Every criterion here
 * reads ONE seeded bilingual catalogue, so the regression boots it once.
 *
 * The catalogue speaks English (the default), French (the fallback) and
 * German. The rows are written straight into the table as maps, so a read
 * that did not resolve them would return the raw map — never the string a
 * criterion expects.
 */

test.use({ serverMode: 'inprocess' })

/**
 * Atelier Lin's catalogue, readable by anyone.
 *
 * - `collections`: a translatable `title`;
 * - `products`: a SKU, a translatable `name` and `description`, the
 *   collection it belongs to, a lookup of that collection's title, its stock
 *   status, and a saved view sorted by SKU;
 * - `/catalogue`: the products' names in a list, in the page's language;
 * - `/collection`: the same products as kanban cards grouped by status, and
 *   as gallery cards — both fetched by the browser, not rendered on the server.
 *
 * Signed-in console reads go through the bootstrap administrator.
 */
const catalogueApp = {
  name: 'atelier-lin-catalogue',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  languages: {
    default: 'en',
    fallback: 'fr',
    supported: [
      { code: 'en', locale: 'en-GB', label: 'English' },
      { code: 'fr', locale: 'fr-FR', label: 'Français' },
      { code: 'de', locale: 'de-DE', label: 'Deutsch' },
    ],
  },
  tables: [
    {
      id: 1,
      name: 'collections',
      fields: [
        {
          id: 1,
          name: 'title',
          type: 'single-line-text' as const,
          required: true,
          translatable: true,
        },
      ],
      permissions: { read: 'all' as const },
    },
    {
      id: 2,
      name: 'products',
      fields: [
        { id: 1, name: 'sku', type: 'single-line-text' as const, required: true },
        {
          id: 2,
          name: 'name',
          type: 'single-line-text' as const,
          required: true,
          translatable: true,
        },
        { id: 3, name: 'description', type: 'long-text' as const, translatable: true },
        {
          id: 4,
          name: 'collection',
          type: 'relationship' as const,
          relatedTable: 'collections',
          relationType: 'many-to-one' as const,
        },
        {
          id: 5,
          name: 'collection_title',
          type: 'lookup' as const,
          relationshipField: 'collection',
          relatedField: 'title',
        },
        {
          id: 6,
          name: 'status',
          type: 'single-select' as const,
          options: ['In stock', 'Sold out'],
        },
      ],
      permissions: { read: 'all' as const },
      views: [
        {
          id: 'by_sku',
          name: 'By SKU',
          sorts: [{ field: 'sku', direction: 'asc' as const }],
        },
      ],
    },
  ],
  pages: [
    {
      name: 'catalogue',
      path: '/catalogue',
      meta: { title: 'Catalogue', description: 'Atelier Lin catalogue' },
      components: [
        {
          type: 'list' as const,
          props: { 'data-testid': 'product-list' },
          dataSource: { table: 'products', sort: [{ field: 'sku', direction: 'asc' as const }] },
          children: [{ type: 'text' as const, content: '$record.name' }],
        },
      ],
    },
    {
      name: 'collection',
      path: '/collection',
      meta: { title: 'Collection', description: 'Atelier Lin stock board and gallery' },
      components: [
        {
          type: 'kanban' as const,
          props: { 'data-testid': 'stock-board' },
          dataSource: { table: 'products' },
          kanbanGroupBy: { field: 'status' },
          card: {
            children: [{ type: 'text' as const, element: 'h3' as const, content: '$record.name' }],
          },
        },
        {
          type: 'gallery' as const,
          props: { 'data-testid': 'product-gallery' },
          dataSource: { table: 'products' },
          galleryCard: {
            children: [{ type: 'text' as const, element: 'h3' as const, content: '$record.name' }],
          },
        },
      ],
    },
  ],
}

/** The administrator who opens the catalogue in the operator console. */
const ADMIN = { email: 'ines@atelier-lin.example', password: 'Atelier-Lin-2026!', name: 'Inès' }

/**
 * Three products and one collection.
 *
 * - LIN-001, the shirt: English, French and German;
 * - LIN-002, the trousers: English and French, no German;
 * - LIN-003, the scarf: English only.
 */
const SEED_CATALOGUE = [
  `INSERT INTO collections (id, title) VALUES (1, '{"en":"Summer","fr":"Été","de":"Sommer"}')`,
  `INSERT INTO products (id, sku, name, description, collection, status) VALUES
     (1, 'LIN-001', '{"en":"Linen shirt","fr":"Chemise en lin","de":"Leinenhemd"}',
        '{"en":"Washed linen, relaxed fit.","fr":"Lin lavé, coupe ample."}', 1, 'In stock'),
     (2, 'LIN-002', '{"en":"Linen trousers","fr":"Pantalon en lin"}', NULL, 1, 'In stock'),
     (3, 'LIN-003', '{"en":"Linen scarf"}', NULL, NULL, 'Sold out')`,
]

type Boot = ServerFixtures['startServerWithSchema']
type Query = ServerFixtures['executeQuery']

/** One product of a records list, by SKU. */
type ListedRecord = {
  readonly fields: Readonly<Record<string, unknown>>
  readonly _display?: Readonly<Record<string, unknown>>
}

/** The products listed at `query`, keyed by SKU. */
async function productsBySku(
  request: APIRequestContext,
  query: string,
  headers?: Record<string, string>
): Promise<Readonly<Record<string, ListedRecord>>> {
  const response = await request.get(`/api/tables/products/records${query}`, { headers })
  expect(response.status(), await response.text()).toBe(200)
  const { records } = (await response.json()) as { records: ListedRecord[] }
  return Object.fromEntries(records.map((record) => [String(record.fields.sku), record]))
}

/** Boot the catalogue, with its console administrator, and seed it. */
async function bootCatalogue(startServerWithSchema: Boot, executeQuery: Query): Promise<void> {
  await startServerWithSchema(catalogueApp, { adminBootstrap: ADMIN })
  await executeQuery(SEED_CATALOGUE)
}

/** API-I18N-RECORD-CONTENT-001: `?lang=` resolves the list and a single record. */
async function expectLangParameterResolves(request: APIRequestContext): Promise<void> {
  // WHEN: the list is read in French, then in English
  const french = await productsBySku(request, '?lang=fr')
  const english = await productsBySku(request, '?lang=en')

  // THEN: each translatable field is one string in that language
  expect(french['LIN-001']?.fields.name).toBe('Chemise en lin')
  expect(french['LIN-001']?.fields.description).toBe('Lin lavé, coupe ample.')
  expect(english['LIN-001']?.fields.name).toBe('Linen shirt')
  expect(english['LIN-001']?.fields.description).toBe('Washed linen, relaxed fit.')

  // AND: the untranslatable SKU is the same in both
  expect(french['LIN-001']?.fields.sku).toBe('LIN-001')

  // AND: a single record reads the same way
  const one = await request.get('/api/tables/products/records/1?lang=fr')
  expect(one.status(), await one.text()).toBe(200)
  expect(((await one.json()) as ListedRecord).fields.name).toBe('Chemise en lin')
}

/** API-I18N-RECORD-CONTENT-002: `Accept-Language` picks the language, else the default. */
async function expectAcceptLanguagePicks(request: APIRequestContext): Promise<void> {
  // WHEN: a French browser reads the list without `lang`
  const french = await productsBySku(request, '', {
    'Accept-Language': 'fr-CH, fr;q=0.9, en;q=0.8',
  })
  // THEN: the first declared language it names is served
  expect(french['LIN-001']?.fields.name).toBe('Chemise en lin')

  // WHEN: a German browser whose first choice is Italian reads it
  const german = await productsBySku(request, '', { 'Accept-Language': 'it-IT, de;q=0.7' })
  // THEN: Italian is skipped and German served
  expect(german['LIN-001']?.fields.name).toBe('Leinenhemd')

  // WHEN: a browser names no declared language, and a client sends no header
  const spanish = await productsBySku(request, '', { 'Accept-Language': 'es-ES, es;q=0.9' })
  const bare = await productsBySku(request, '')
  // THEN: both read the default language
  expect(spanish['LIN-001']?.fields.name).toBe('Linen shirt')
  expect(bare['LIN-001']?.fields.name).toBe('Linen shirt')

  // AND: `lang` wins over the header
  const explicit = await productsBySku(request, '?lang=en', { 'Accept-Language': 'fr' })
  expect(explicit['LIN-001']?.fields.name).toBe('Linen shirt')
}

/** API-I18N-RECORD-CONTENT-003: the active language, then the fallback, then the default. */
async function expectFallbackChain(request: APIRequestContext): Promise<void> {
  // WHEN: the list is read in German
  const german = await productsBySku(request, '?lang=de')

  // THEN: the shirt reads its German name
  expect(german['LIN-001']?.fields.name).toBe('Leinenhemd')
  // AND: the trousers, with no German name, read the fallback French one
  expect(german['LIN-002']?.fields.name).toBe('Pantalon en lin')
  // AND: the scarf, with neither, reads the default English one
  expect(german['LIN-003']?.fields.name).toBe('Linen scarf')
  // AND: the shirt's description, with no German, reads its French one
  expect(german['LIN-001']?.fields.description).toBe('Lin lavé, coupe ample.')

  // WHEN: the list is read in Italian, a language the app does not declare
  const italian = await productsBySku(request, '?lang=it')
  // THEN: it reads as if no language had been asked: the default
  expect(italian['LIN-001']?.fields.name).toBe('Linen shirt')
}

/** API-I18N-RECORD-CONTENT-004: `?lang=*` returns the whole maps. */
async function expectWildcardReturnsMaps(request: APIRequestContext): Promise<void> {
  // WHEN: the list is read with every language
  const all = await productsBySku(request, '?lang=*')

  // THEN: each translatable field is its map, every stored language included
  expect(all['LIN-001']?.fields.name).toEqual({
    en: 'Linen shirt',
    fr: 'Chemise en lin',
    de: 'Leinenhemd',
  })
  expect(all['LIN-002']?.fields.name).toEqual({ en: 'Linen trousers', fr: 'Pantalon en lin' })
  expect(all['LIN-003']?.fields.name).toEqual({ en: 'Linen scarf' })

  // AND: the untranslatable SKU stays a string
  expect(all['LIN-001']?.fields.sku).toBe('LIN-001')
}

/** API-I18N-RECORD-CONTENT-005: `Content-Language` names the served language, `Vary` the header. */
async function expectLanguageHeaders(request: APIRequestContext): Promise<void> {
  // WHEN: the list is read in French through the parameter
  const byParameter = await request.get('/api/tables/products/records?lang=fr')
  // THEN: the answer says it is French and varies on Accept-Language
  expect(byParameter.headers()['content-language']).toBe('fr')
  expect(byParameter.headers()['vary'] ?? '').toMatch(/accept-language/i)

  // WHEN: a single record is read by a German browser
  const byHeader = await request.get('/api/tables/products/records/1', {
    headers: { 'Accept-Language': 'de-DE' },
  })
  // THEN: the answer says it is German
  expect(byHeader.headers()['content-language']).toBe('de')
  expect(byHeader.headers()['vary'] ?? '').toMatch(/accept-language/i)

  // WHEN: the list is read with no language at all
  const bare = await request.get('/api/tables/products/records')
  // THEN: it names the default language it served
  expect(bare.headers()['content-language']).toBe('en')
}

/** API-I18N-RECORD-CONTENT-006: a lookup reads in the active language, a map under `*`. */
async function expectLookupResolves(request: APIRequestContext): Promise<void> {
  // WHEN: the shirt is read in French, in English, and with every language
  const french = await productsBySku(request, '?lang=fr')
  const english = await productsBySku(request, '?lang=en')
  const all = await productsBySku(request, '?lang=*')

  // THEN: its collection's title reads in that language, as the collection itself does
  expect(french['LIN-001']?.fields.collection_title).toBe('Été')
  expect(english['LIN-001']?.fields.collection_title).toBe('Summer')
  const collection = await request.get('/api/tables/collections/records/1?lang=fr')
  expect(((await collection.json()) as ListedRecord).fields.title).toBe('Été')

  // AND: with every language it carries the collection's map
  expect(all['LIN-001']?.fields.collection_title).toEqual({
    en: 'Summer',
    fr: 'Été',
    de: 'Sommer',
  })
}

/** API-I18N-RECORD-CONTENT-007: a related record's label reads in the active language. */
async function expectRelatedLabelResolves(request: APIRequestContext): Promise<void> {
  // WHEN: the list asks for the collection's title as a label, in German then French
  const german = await productsBySku(request, '?lang=de&labels=collection:title')
  const french = await productsBySku(request, '?lang=fr&labels=collection:title')

  // THEN: the label is the title in that language, beside the stored key
  expect(german['LIN-001']?._display?.collection).toBe('Sommer')
  expect(french['LIN-001']?._display?.collection).toBe('Été')
  expect(String(german['LIN-001']?.fields.collection)).toBe('1')
}

/** The names the catalogue page lists, in order. */
const listedNames = async (page: Page): Promise<readonly string[]> =>
  (await page.getByTestId('product-list').innerText())
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line.length > 0)

/** APP-I18N-RECORD-CONTENT-008: a page shows the field in its own language. */
async function expectPageShowsItsLanguage(page: Page): Promise<void> {
  // WHEN: the catalogue page is opened in French
  await page.goto('/fr/catalogue')
  // THEN: the names are French, and the scarf, with no French name, shows its English one
  await expect(page.getByTestId('product-list')).toContainText('Chemise en lin')
  expect(await listedNames(page)).toEqual(['Chemise en lin', 'Pantalon en lin', 'Linen scarf'])

  // WHEN: the same page is opened in English
  await page.goto('/en/catalogue')
  // THEN: the names are English
  await expect(page.getByTestId('product-list')).toContainText('Linen shirt')
  expect(await listedNames(page)).toEqual(['Linen shirt', 'Linen trousers', 'Linen scarf'])
  // AND: no raw map reaches the page
  await expect(page.getByTestId('product-list')).not.toContainText('{')
}

/** The products a saved view lists at `query`, keyed by SKU, with the answer's language. */
async function viewProductsBySku(
  request: APIRequestContext,
  query: string,
  headers?: Record<string, string>
): Promise<{
  readonly bySku: Readonly<Record<string, ListedRecord>>
  readonly language: string | undefined
}> {
  const response = await request.get(`/api/tables/products/views/by_sku/records${query}`, {
    headers,
  })
  expect(response.status(), await response.text()).toBe(200)
  const { records } = (await response.json()) as { records: ListedRecord[] }
  return {
    bySku: Object.fromEntries(records.map((record) => [String(record.fields.sku), record])),
    language: response.headers()['content-language'],
  }
}

/** API-I18N-RECORD-CONTENT-020: a saved view's records read in the active language, as the list does. */
async function expectViewRecordsResolve(
  request: APIRequestContext,
  createAuthenticatedUser: ServerFixtures['createAuthenticatedUser']
): Promise<void> {
  // GIVEN: a signed-in member — a view that is not public is read by an account
  await createAuthenticatedUser({
    email: 'camille@atelier-lin.example',
    password: 'Atelier-Lin-2026!',
    name: 'Camille',
  })

  // WHEN: the saved view is read with ?lang=fr
  const french = await viewProductsBySku(request, '?lang=fr')
  // THEN: each translatable field is its French string, and the answer says French
  expect(french.bySku['LIN-001']?.fields.name).toBe('Chemise en lin')
  expect(french.bySku['LIN-001']?.fields.description).toBe('Lin lavé, coupe ample.')
  expect(french.language).toBe('fr')

  // WHEN: a German browser reads it without lang
  const german = await viewProductsBySku(request, '', { 'Accept-Language': 'de-DE, de;q=0.9' })
  // THEN: the header picks German, and the trousers fall back to their French name
  expect(german.bySku['LIN-001']?.fields.name).toBe('Leinenhemd')
  expect(german.bySku['LIN-002']?.fields.name).toBe('Pantalon en lin')
  expect(german.language).toBe('de')

  // WHEN: it is read with every language
  const all = await viewProductsBySku(request, '?lang=*')
  // THEN: each translatable field is its whole map, and the SKU a string
  expect(all.bySku['LIN-001']?.fields.name).toEqual({
    en: 'Linen shirt',
    fr: 'Chemise en lin',
    de: 'Leinenhemd',
  })
  expect(all.bySku['LIN-003']?.fields.name).toEqual({ en: 'Linen scarf' })
  expect(all.bySku['LIN-001']?.fields.sku).toBe('LIN-001')

  // AND: with no language at all it serves, and names, the default one
  const bare = await viewProductsBySku(request, '')
  expect(bare.bySku['LIN-001']?.fields.name).toBe('Linen shirt')
  expect(bare.language).toBe('en')
}

/** The cards of a board or gallery, as the reader sees them: one name per card. */
const cardNames = (container: ReturnType<Page['getByTestId']>) =>
  container.getByRole('heading', { level: 3 })

/**
 * APP-I18N-RECORD-CONTENT-022: kanban and gallery cards read in the page's
 * language, whatever the browser prefers, and the console reads the default.
 */
async function expectCardsReadThePageLanguage(
  page: Page,
  signIn: ServerFixtures['signIn']
): Promise<void> {
  // GIVEN: a reader whose browser prefers French
  await page.setExtraHTTPHeaders({ 'Accept-Language': 'fr-FR, fr;q=0.9' })
  try {
    // WHEN: the collection page is opened in French
    await page.goto('/fr/collection')
    const board = page.getByTestId('stock-board')
    const gallery = page.getByTestId('product-gallery')
    // THEN: the board's cards and the gallery's cards carry the French names,
    // and the scarf, with no French name, its English one
    for (const container of [board, gallery]) {
      for (const name of ['Chemise en lin', 'Pantalon en lin', 'Linen scarf']) {
        await expect(cardNames(container).filter({ hasText: name })).toBeVisible()
      }
      await expect(cardNames(container)).toHaveCount(3)
    }
    await expect(board).not.toContainText('Linen shirt')
    await expect(gallery).not.toContainText('{')

    // WHEN: the same French browser opens the page in English
    await page.goto('/en/collection')
    // THEN: the cards follow the page, not the browser
    await expect(board.getByRole('heading', { name: 'Linen shirt' })).toBeVisible()
    await expect(gallery.getByRole('heading', { name: 'Linen trousers' })).toBeVisible()
    await expect(board).not.toContainText('Chemise en lin')
    await expect(gallery).not.toContainText('Chemise en lin')

    // WHEN: the administrator, still on a French browser, opens the products in the console
    await signIn({ email: ADMIN.email, password: ADMIN.password })
    await page.goto('/_admin/records/products')
    // THEN: the console shows the default language. It draws its records as
    // table rows from the `sm` breakpoint up and as items below it: the
    // shirt's record names it in English, and no record names it in French
    const records = items(page)
    await expect(
      records.filter({ has: page.getByText('Linen shirt', { exact: true }) })
    ).toBeVisible()
    await expect(records.filter({ hasText: 'Chemise en lin' })).toHaveCount(0)
  } finally {
    await page.setExtraHTTPHeaders({})
  }
}

test.describe('US-I18N-RECORD-CONTENT-002: Read in the active language', () => {
  test(
    'API-I18N-RECORD-CONTENT-001: ?lang=fr returns each translatable field as its French string, on the list and a single record, and ?lang=en the English one',
    { tag: ['@spec', '@domain:internationalization'] },
    async ({ startServerWithSchema, executeQuery, request }) => {
      // GIVEN: a seeded bilingual catalogue
      await bootCatalogue(startServerWithSchema, executeQuery)
      // WHEN: it is read with ?lang=fr and ?lang=en
      // THEN: each translatable field is one string in that language
      await expectLangParameterResolves(request)
    }
  )

  test(
    'API-I18N-RECORD-CONTENT-002: without lang, Accept-Language picks the first declared language it names, and none or no header reads the default',
    { tag: ['@spec', '@domain:internationalization'] },
    async ({ startServerWithSchema, executeQuery, request }) => {
      // GIVEN: a seeded catalogue in English, French and German
      await bootCatalogue(startServerWithSchema, executeQuery)
      // WHEN: it is read by French, German, Spanish and header-less clients
      // THEN: French and German are served, the others read English, and lang wins over the header
      await expectAcceptLanguagePicks(request)
    }
  )

  test(
    'API-I18N-RECORD-CONTENT-003: a field with no value in the active language reads the fallback, else the default, and an undeclared lang is ignored',
    { tag: ['@spec', '@domain:internationalization'] },
    async ({ startServerWithSchema, executeQuery, request }) => {
      // GIVEN: a shirt in three languages, trousers without German, a scarf in English only
      await bootCatalogue(startServerWithSchema, executeQuery)
      // WHEN: the catalogue is read in German, then in Italian
      // THEN: German falls back to French then English, and Italian reads English
      await expectFallbackChain(request)
    }
  )

  test(
    'API-I18N-RECORD-CONTENT-004: ?lang=* returns each translatable field as its whole map and leaves the untranslatable fields as they are',
    { tag: ['@spec', '@domain:internationalization'] },
    async ({ startServerWithSchema, executeQuery, request }) => {
      // GIVEN: the seeded catalogue
      await bootCatalogue(startServerWithSchema, executeQuery)
      // WHEN: it is read with ?lang=*
      // THEN: names are their maps and the SKU a string
      await expectWildcardReturnsMaps(request)
    }
  )

  test(
    'API-I18N-RECORD-CONTENT-005: a response holding resolved values names its language in Content-Language and sends Vary: Accept-Language',
    { tag: ['@spec', '@domain:internationalization'] },
    async ({ startServerWithSchema, executeQuery, request }) => {
      // GIVEN: the seeded catalogue
      await bootCatalogue(startServerWithSchema, executeQuery)
      // WHEN: it is read by parameter, by header and with no language
      // THEN: Content-Language names fr, de and en, and Vary names Accept-Language
      await expectLanguageHeaders(request)
    }
  )

  test(
    'API-I18N-RECORD-CONTENT-006: a lookup of a translatable field reads in the active language, as its source does, and carries the map under ?lang=*',
    { tag: ['@spec', '@domain:internationalization'] },
    async ({ startServerWithSchema, executeQuery, request }) => {
      // GIVEN: products looking up their collection's translatable title
      await bootCatalogue(startServerWithSchema, executeQuery)
      // WHEN: a product is read in French, in English and with every language
      // THEN: the looked-up title is Été, Summer, then the collection's map
      await expectLookupResolves(request)
    }
  )

  test(
    'API-I18N-RECORD-CONTENT-007: the label of a related record taken from a translatable field, asked for with labels=, reads in the active language',
    { tag: ['@spec', '@domain:internationalization'] },
    async ({ startServerWithSchema, executeQuery, request }) => {
      // GIVEN: products related to a collection whose title is translatable
      await bootCatalogue(startServerWithSchema, executeQuery)
      // WHEN: the list asks for the collection's title as a label in German and in French
      // THEN: the label reads Sommer, then Été, and the stored key is unchanged
      await expectRelatedLabelResolves(request)
    }
  )

  test(
    'APP-I18N-RECORD-CONTENT-008: a page shows a translatable field in its own language, and a record with no French value its default-language value on the French page',
    { tag: ['@spec', '@domain:internationalization'] },
    async ({ startServerWithSchema, executeQuery, page }) => {
      // GIVEN: a catalogue page listing the products' names
      await bootCatalogue(startServerWithSchema, executeQuery)
      // WHEN: it is opened at /fr/catalogue, then at /en/catalogue
      // THEN: it lists French names (the scarf in English), then English names
      await expectPageShowsItsLanguage(page)
    }
  )

  test(
    'API-I18N-RECORD-CONTENT-020: a saved view’s records read each translatable field in the active language, from lang or Accept-Language, name it in Content-Language, and return the maps under lang=*',
    { tag: ['@spec', '@domain:internationalization'] },
    async ({ startServerWithSchema, executeQuery, request, createAuthenticatedUser }) => {
      // GIVEN: the seeded catalogue and its saved view sorted by SKU
      await bootCatalogue(startServerWithSchema, executeQuery)
      // WHEN: the view's records are read with ?lang=fr, by a German browser, with ?lang=* and bare
      // THEN: French, German, the maps and English, each answer naming its language
      await expectViewRecordsResolve(request, createAuthenticatedUser)
    }
  )

  test(
    'APP-I18N-RECORD-CONTENT-022: kanban and gallery cards bound to a table show a translatable field in the page’s language whatever the browser prefers, and the console shows the default language',
    { tag: ['@spec', '@domain:internationalization'] },
    async ({ startServerWithSchema, executeQuery, page, signIn }) => {
      // GIVEN: a collection page holding a stock board and a gallery of the products
      await bootCatalogue(startServerWithSchema, executeQuery)
      // WHEN: a French browser opens it at /fr/, then at /en/, then the console's products
      // THEN: French cards, then English cards, then English rows in the console
      await expectCardsReadThePageLanguage(page, signIn)
    }
  )
})

test.describe('US-I18N-RECORD-CONTENT-002: Read in the active language — regression', () => {
  test(
    'API-I18N-RECORD-CONTENT-READ-REGRESSION: a catalogue is read in English, in French, through its fallbacks, as maps, through a saved view, on a page and on cards',
    { tag: ['@regression', '@domain:internationalization'] },
    async ({
      startServerWithSchema,
      executeQuery,
      request,
      page,
      signIn,
      createAuthenticatedUser,
    }) => {
      // GIVEN: one boot of the seeded catalogue serves every step
      await bootCatalogue(startServerWithSchema, executeQuery)

      await test.step('API-I18N-RECORD-CONTENT-001: ?lang= resolves the list and a record', async () => {
        await expectLangParameterResolves(request)
      })

      await test.step('API-I18N-RECORD-CONTENT-002: Accept-Language picks the language', async () => {
        await expectAcceptLanguagePicks(request)
      })

      await test.step('API-I18N-RECORD-CONTENT-003: the fallback chain', async () => {
        await expectFallbackChain(request)
      })

      await test.step('API-I18N-RECORD-CONTENT-004: ?lang=* returns the maps', async () => {
        await expectWildcardReturnsMaps(request)
      })

      await test.step('API-I18N-RECORD-CONTENT-005: Content-Language and Vary', async () => {
        await expectLanguageHeaders(request)
      })

      await test.step('API-I18N-RECORD-CONTENT-006: a lookup resolves like its source', async () => {
        await expectLookupResolves(request)
      })

      await test.step('API-I18N-RECORD-CONTENT-007: a related label resolves', async () => {
        await expectRelatedLabelResolves(request)
      })

      await test.step('API-I18N-RECORD-CONTENT-020: a saved view reads in the active language', async () => {
        await expectViewRecordsResolve(request, createAuthenticatedUser)
      })

      await test.step('APP-I18N-RECORD-CONTENT-008: a page shows its own language', async () => {
        await expectPageShowsItsLanguage(page)
      })

      // Last: it signs the console administrator in.
      await test.step('APP-I18N-RECORD-CONTENT-022: cards read the page language, the console the default', async () => {
        await expectCardsReadThePageLanguage(page, signIn)
      })
    }
  )
})
