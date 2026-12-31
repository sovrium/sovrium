/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect, eachDialect, emptyAppTables } from '@/specs/fixtures'
import type { APIRequestContext } from '@playwright/test'

/**
 * E2E Tests for Records List — Server-side Paging and Search
 *
 * This file owns the two query parameters `page` and `q` of the list route, and the contract for
 * what a search TERM means once `q` is honoured: matched as literal text rather than as a LIKE
 * pattern, and matched regardless of case, identically on both database engines.
 *
 * SHARED SEED: `SEEDED_PRODUCT_ROWS` below. Paging and search are only
 * meaningfully testable against more rows than fit on one page, so the
 * specs share a 31-row catalogue rather than each restating it.
 */
/**
 * 31 product rows: 'Product 01'..'Product 30' plus one distinctive
 * 'Zinc anode 50g'.
 *
 * Shape is deliberate. Sorted by name ascending at limit=10 this yields four
 * pages, and the zinc row lands LAST — on page 4. That is the case
 * a search over the loaded page alone gets wrong: "Zinc anode 50g" is absent
 * from page 1, so it would answer "No products match". A record that is only reachable deep in the result set
 * is what shows the paging and the search are the server's; a handful of rows on a single page
 * would let a broken implementation pass.
 */
const SEEDED_PRODUCT_ROWS = [
  ...Array.from({ length: 30 }, (_, index) => {
    const ordinal = String(index + 1).padStart(2, '0')
    return `('Product ${ordinal}', 'SKU-${ordinal}')`
  }),
  "('Zinc anode 50g', 'SKU-ZN')",
].join(', ')

/**
 * The `products` catalogue, as a config the dialect-parameterised pagination
 * criteria can boot on either engine.
 *
 * `as const` on the WHOLE object, not on individual `type:` values:
 * `auth.strategies` is a NON-EMPTY TUPLE in AppSchema, and a plain array
 * literal provides "no match for required element at position 0". Playwright's
 * runner does not typecheck, so this fails only under `bun run typecheck`.
 */
const PAGING_BOUNDS_APP = {
  name: 'test-app',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  tables: [
    {
      id: 7,
      name: 'products',
      fields: [
        { id: 1, name: 'name', type: 'single-line-text', required: true },
        { id: 2, name: 'sku', type: 'single-line-text', required: true },
      ],
    },
  ],
} as const

/** A table no `member` may read — the S1 anti-enumeration fixture. */
const GATED_TABLE_APP = {
  name: 'test-app',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  tables: [
    {
      id: 8,
      name: 'salaries',
      fields: [{ id: 1, name: 'amount', type: 'number' }],
      permissions: { read: ['admin'] },
    },
  ],
} as const

/** Apply one `{field, operator, value}` leaf to `listings` and project the labels. */
const filterLabels = async (
  request: APIRequestContext,
  operator: string,
  value: string
): Promise<readonly string[]> => {
  const filter = JSON.stringify({ and: [{ field: 'label', operator, value }] })
  const response = await request.get(
    `/api/tables/listings/records?filter=${encodeURIComponent(filter)}`
  )
  expect(response.status()).toBe(200)
  const body = await response.json()
  return body.records.map((r: { fields: { label: string } }) => r.fields.label)
}

/** Run a `?q=` search against the pattern catalogue and project the labels. */
const search = async (request: APIRequestContext, term: string) => {
  const response = await request.get(`/api/tables/listings/records?q=${encodeURIComponent(term)}`)
  expect(response.status()).toBe(200)
  const body = await response.json()
  return {
    labels: body.records.map((r: { fields: { label: string } }) => r.fields.label),
    total: body.pagination.total,
  }
}

const LABELS = [
  'Sale 50% off',
  'Bolt_M8 hex',
  'Path C:\\temp\\report',
  'Zinc anode 50g',
  'Copper wire 2m',
  'Steel bracket',
] as const

const CASED_LABELS = ['Zinc Anode 50g', 'COPPER Wire 2m', 'steel Bracket', 'Brass Fitting'] as const

// Three rows carrying a literal metacharacter, plus three inert decoys that
// a wildcard-leaking term would sweep up.
const PATTERN_CATALOGUE = {
  name: 'test-app',
  auth: { strategies: [{ type: 'emailAndPassword' }] as const },
  tables: [
    {
      id: 60,
      name: 'listings',
      fields: [{ id: 1, name: 'label', type: 'single-line-text' as const, required: true }],
    },
  ],
}

const seed = async (request: APIRequestContext): Promise<void> => {
  for (const label of LABELS) {
    await request.post('/api/tables/listings/records', { data: { label } })
  }
}

// Deliberately mixed casing. Every needle below is typed in a case that
// appears in NO row, so a case-sensitive engine returns zero.
const MIXED_CASE_CATALOGUE = {
  name: 'test-app',
  auth: { strategies: [{ type: 'emailAndPassword' }] as const },
  tables: [
    {
      id: 61,
      name: 'listings',
      fields: [{ id: 1, name: 'label', type: 'single-line-text' as const, required: true }],
    },
  ],
}

/** Add one listing per label, in order. */
const seedLabels = async (request: APIRequestContext, labels: readonly string[]): Promise<void> => {
  for (const label of labels) {
    const created = await request.post('/api/tables/listings/records', { data: { label } })
    expect(created.status()).toBe(201)
  }
}

const seedCased = (request: APIRequestContext): Promise<void> => seedLabels(request, CASED_LABELS)

/** People as a list holds them after years of typing: with accents, without, and in capitals. */
const PEOPLE = [
  'Élodie Trédier',
  'Elodie Roux',
  'ÉLODIE MARTIN',
  'Zdeněk Trédier',
  'FRANÇOIS Lebœuf',
  'John Smith',
  'ДМИТРИЙ Орлов',
] as const

/** A name whose accent is stored apart from its letter, as some files and pages give it. */
const NAME_IN_PIECES = 'He\u0301loi\u0308se Marchand'

/** A title pasted from a document: 239 letters and spaces, then `last`. */
const LONG_OPENING = 'Rénovation énergétique du bâtiment '.repeat(7).slice(0, 239)
const LONG_TITLES = [`${LONG_OPENING}é`, `${LONG_OPENING}u`] as const
const plainTitle = (last: string): string =>
  `${LONG_OPENING}${last}`.normalize('NFD').replaceAll(/\p{M}/gu, '')

/** Labels holding the signs a pattern gives a meaning to, and one holding none. */
const SIGNED_LABELS = ['Été [a-z] solde', 'Été (fin)', 'Été 2* a.b', 'Été axb ?'] as const

// ----------------------------------------------------------------------------
// Typo-tolerant search (US-PAGES-SEARCH-007, DEC-1888)
//
// An accountant's document register. `title` is read by every signed-in
// reader; `note` by admins only. The titles carry the words the typo searches
// are about, beside two near-misses the rule must leave out: "Fracture" starts
// with other letters than "facture", and "Invoce" is itself a typo stored in
// the data, one letter away from "Invoice".
// ----------------------------------------------------------------------------

const DOCUMENT_REGISTER = {
  name: 'test-app',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  tables: [
    {
      id: 63,
      name: 'documents',
      fields: [
        { id: 1, name: 'title', type: 'single-line-text', required: true },
        { id: 2, name: 'note', type: 'single-line-text' },
      ],
      permissions: {
        read: 'authenticated',
        fields: [{ field: 'note', read: ['admin'], write: ['admin'] }],
      },
    },
  ],
} as const

/** Seven documents; one carries the word "facture" only in its admin-only note. */
const seedDocumentRegister = async (
  executeQuery: (sql: string) => Promise<unknown>
): Promise<void> => {
  await executeQuery(`INSERT INTO documents (title, note) VALUES
    ('Facture mars 2026', 'Payée le 4 avril'),
    ('Migration depuis Airtable', 'Export CSV de 12 bases'),
    ('Devis cuisine', 'Envoyé au client'),
    ('Fracture du poignet', 'Arrêt de travail'),
    ('Invoice 2026-03', 'Acme Corp'),
    ('Invoce from Acme', 'Saisie à corriger'),
    ('Devis janvier', 'facture impayée, relancer')`)
}

/** Run a `?q=` search against the document register and project the titles, sorted. */
const searchDocuments = async (
  request: APIRequestContext,
  term: string
): Promise<{ readonly titles: readonly string[]; readonly total: number }> => {
  const response = await request.get(`/api/tables/documents/records?q=${encodeURIComponent(term)}`)
  expect(response.status(), await response.text()).toBe(200)
  const body = await response.json()
  return {
    titles: body.records
      .map((r: { fields: { title: string } }) => r.fields.title)
      .toSorted((a: string, b: string) => a.localeCompare(b)),
    total: body.pagination.total,
  }
}

/** A knowledge base whose article bodies are searched by word. */
const KNOWLEDGE_BASE = {
  name: 'test-app',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  tables: [
    {
      id: 64,
      name: 'articles',
      fields: [
        { id: 1, name: 'title', type: 'single-line-text', required: true },
        { id: 2, name: 'body', type: 'long-text', fullTextSearch: true },
      ],
      permissions: { read: 'authenticated' },
    },
  ],
} as const

/** API-TABLES-RECORDS-LIST-111: one wrong letter still finds the record; the bounds hold. */
const expectOneTypoFindsTheRecord = async (request: APIRequestContext): Promise<void> => {
  // WHEN: The reader searches with a missing, a replaced, an added and a swapped letter
  // THEN: Each finds the one record a single edit away, and the total counts it
  expect(await searchDocuments(request, 'facure')).toEqual({
    titles: ['Facture mars 2026'],
    total: 1,
  })
  expect((await searchDocuments(request, 'factyre')).titles).toEqual(['Facture mars 2026'])
  expect((await searchDocuments(request, 'factture')).titles).toEqual(['Facture mars 2026'])
  expect(await searchDocuments(request, 'airtabel')).toEqual({
    titles: ['Migration depuis Airtable'],
    total: 1,
  })

  // AND: A typo in the first two letters finds nothing: "gacture" is not "facture"
  expect(await searchDocuments(request, 'gacture')).toEqual({ titles: [], total: 0 })

  // AND: A word shorter than four letters is never corrected: "dei" is not "devis"
  expect(await searchDocuments(request, 'dei')).toEqual({ titles: [], total: 0 })

  // AND: A query of more than four words is not tried again, even when each word
  // would be one edit away from the record
  expect(await searchDocuments(request, 'facure mars 2026 facure mars')).toEqual({
    titles: [],
    total: 0,
  })
}

test.describe('US-RECORDS-API-FILTERING-SORTING-SEARCH: Server-side Paging and Search', () => {
  // ============================================================================
  // Server-side paging via `page`
  //
  // The grid island sends `page=` and never `offset=`, so the route has to serve
  // the page asked for, and the envelope has to echo it.
  //
  // `offset` WINS when both are sent. `page` is a convenience alias applied ONLY
  // when `offset` is absent, translating to `offset = (page - 1) * limit`: a
  // request that names an offset never gets other rows because it also names a
  // page. The pair is not refused: the OpenAPI query schema advertises it as valid.
  // ============================================================================
  test.describe('Server-side paging via page', () => {
    test(
      'API-TABLES-RECORDS-LIST-028: should return the SECOND page of rows for page=2, not a repeat of page 1',
      { tag: ['@spec', '@domain:records'] },
      async ({ request, startServerWithSchema, executeQuery, createAuthenticatedUser }) => {
        // GIVEN: A catalogue of 31 products — more than three pages at limit=10,
        // so a page parameter that is ignored is indistinguishable from one that
        // works UNLESS the returned rows are compared across pages.
        await startServerWithSchema({
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          tables: [
            {
              id: 7,
              name: 'products',
              fields: [
                { id: 1, name: 'name', type: 'single-line-text', required: true },
                { id: 2, name: 'sku', type: 'single-line-text', required: true },
              ],
            },
          ],
        })
        await executeQuery(`
          INSERT INTO products (name, sku)
          VALUES ${SEEDED_PRODUCT_ROWS}
        `)
        await createAuthenticatedUser()

        // WHEN: The caller asks for page 1 and then page 2 at limit=10
        const firstPage = await request.get('/api/tables/7/records', {
          params: { sort: 'name:asc', limit: '10', page: '1' },
        })
        const secondPage = await request.get('/api/tables/7/records', {
          params: { sort: 'name:asc', limit: '10', page: '2' },
        })

        // THEN: Page 2 holds the ELEVENTH through TWENTIETH products, and shares
        // no record with page 1. Asserting only that a pager rendered would prove nothing — the
        // rows themselves must differ.
        expect(firstPage.status()).toBe(200)
        expect(secondPage.status()).toBe(200)

        const first = await firstPage.json()
        const second = await secondPage.json()

        expect(first.records.map((r: { fields: { name: string } }) => r.fields.name)).toEqual([
          'Product 01',
          'Product 02',
          'Product 03',
          'Product 04',
          'Product 05',
          'Product 06',
          'Product 07',
          'Product 08',
          'Product 09',
          'Product 10',
        ])
        expect(second.records.map((r: { fields: { name: string } }) => r.fields.name)).toEqual([
          'Product 11',
          'Product 12',
          'Product 13',
          'Product 14',
          'Product 15',
          'Product 16',
          'Product 17',
          'Product 18',
          'Product 19',
          'Product 20',
        ])

        // THEN: No row is served twice across the two pages
        const firstIds = new Set(first.records.map((r: { id: number }) => r.id))
        const secondIds = second.records.map((r: { id: number }) => r.id)
        expect(secondIds.filter((id: number) => firstIds.has(id))).toEqual([])
      }
    )

    test(
      'API-TABLES-RECORDS-LIST-029: should echo the REQUESTED page in the envelope, not a page derived from offset=0',
      { tag: ['@spec', '@domain:records'] },
      async ({ request, startServerWithSchema, executeQuery, createAuthenticatedUser }) => {
        // GIVEN: The same 31-product catalogue — 4 pages at limit=10
        await startServerWithSchema({
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          tables: [
            {
              id: 7,
              name: 'products',
              fields: [
                { id: 1, name: 'name', type: 'single-line-text', required: true },
                { id: 2, name: 'sku', type: 'single-line-text', required: true },
              ],
            },
          ],
        })
        await executeQuery(`
          INSERT INTO products (name, sku)
          VALUES ${SEEDED_PRODUCT_ROWS}
        `)
        await createAuthenticatedUser()

        // WHEN: The caller requests the third page
        const response = await request.get('/api/tables/7/records', {
          params: { sort: 'name:asc', limit: '10', page: '3' },
        })

        // THEN: The envelope reports the page the caller actually asked for.
        // An envelope answering 1 here would contradict both the request and the rows it ships
        // with.
        expect(response.status()).toBe(200)
        const data = await response.json()
        expect(data.pagination.page).toBe(3)
        expect(data.pagination.offset).toBe(20)
        expect(data.pagination.limit).toBe(10)
        expect(data.pagination.total).toBe(31)
        expect(data.pagination.totalPages).toBe(4)
        expect(data.pagination.hasPreviousPage).toBe(true)
        expect(data.pagination.hasNextPage).toBe(true)
        expect(data.records[0].fields.name).toBe('Product 21')
      }
    )

    test(
      'API-TABLES-RECORDS-LIST-030: should let offset win when both offset and page are sent',
      { tag: ['@spec', '@domain:records'] },
      async ({ request, startServerWithSchema, executeQuery, createAuthenticatedUser }) => {
        // GIVEN: The same 31-product catalogue
        await startServerWithSchema({
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          tables: [
            {
              id: 7,
              name: 'products',
              fields: [
                { id: 1, name: 'name', type: 'single-line-text', required: true },
                { id: 2, name: 'sku', type: 'single-line-text', required: true },
              ],
            },
          ],
        })
        await executeQuery(`
          INSERT INTO products (name, sku)
          VALUES ${SEEDED_PRODUCT_ROWS}
        `)
        await createAuthenticatedUser()

        // WHEN: A caller sends BOTH an explicit offset and a conflicting page
        const response = await request.get('/api/tables/7/records', {
          params: { sort: 'name:asc', limit: '10', offset: '5', page: '3' },
        })

        // THEN: `offset` decides. The explicit offset=5 window is served and the
        // conflicting page=3 is ignored. The echoed `page` stays consistent with the offset
        // actually applied.
        expect(response.status()).toBe(200)
        const data = await response.json()
        expect(data.records[0].fields.name).toBe('Product 06')
        expect(data.pagination.offset).toBe(5)
        expect(data.pagination.page).toBe(1)
      }
    )
  })

  // ============================================================================
  // Server-side search via `q`
  //
  // The failure these specs exclude is a FALSE NEGATIVE, which is why they lead
  // with it: "Zinc anode 50g" sorts last in the seeded catalogue and is therefore
  // absent from page 1, so a search over the loaded rows alone would deny the
  // existence of data that is present in the table. Search runs server-side
  // across the WHOLE table, and `total` reports the filtered count so the pager
  // does not promise pages of rows that no longer match.
  // ============================================================================
  test.describe('Server-side search', () => {
    test(
      'API-TABLES-RECORDS-LIST-031: should find a record that exists only beyond the first page',
      { tag: ['@spec', '@domain:records'] },
      async ({ request, startServerWithSchema, executeQuery, createAuthenticatedUser }) => {
        // GIVEN: A catalogue whose only zinc product sorts last, putting it on
        // page 4 of 4 at limit=10 — unreachable by any client-side filter over
        // the first page.
        await startServerWithSchema({
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          tables: [
            {
              id: 7,
              name: 'products',
              fields: [
                { id: 1, name: 'name', type: 'single-line-text', required: true },
                { id: 2, name: 'sku', type: 'single-line-text', required: true },
              ],
            },
          ],
        })
        await executeQuery(`
          INSERT INTO products (name, sku)
          VALUES ${SEEDED_PRODUCT_ROWS}
        `)
        await createAuthenticatedUser()

        // WHEN: The caller searches for it while sitting on the first page
        const response = await request.get('/api/tables/7/records', {
          params: { sort: 'name:asc', limit: '10', page: '1', q: 'Zinc' },
        })

        // THEN: The record is FOUND. Were the search term discarded, the caller would receive
        // 'Product 01'..'Product 10', and conclude, wrongly, that no product matches "Zinc".
        expect(response.status()).toBe(200)
        const data = await response.json()
        expect(data.records).toHaveLength(1)
        expect(data.records[0].fields.name).toBe('Zinc anode 50g')
        expect(data.records[0].fields.sku).toBe('SKU-ZN')
      }
    )

    test(
      'API-TABLES-RECORDS-LIST-032: should report the FILTERED count in pagination.total when searching',
      { tag: ['@spec', '@domain:records'] },
      async ({ request, startServerWithSchema, executeQuery, createAuthenticatedUser }) => {
        // GIVEN: The same 31-row catalogue. 'Product 0' is a deliberately chosen
        // term: it matches 'Product 01'..'Product 09' and nothing else — the
        // 'Product 1x'/'2x'/'3x' rows and 'Zinc anode 50g' are all excluded — so
        // the expected count (9) is smaller than both the table size (31) and a
        // single page (10). A `total` of 31 therefore cannot be mistaken for a
        // correct answer, and neither can a page-sized 10.
        await startServerWithSchema({
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          tables: [
            {
              id: 7,
              name: 'products',
              fields: [
                { id: 1, name: 'name', type: 'single-line-text', required: true },
                { id: 2, name: 'sku', type: 'single-line-text', required: true },
              ],
            },
          ],
        })
        await executeQuery(`
          INSERT INTO products (name, sku)
          VALUES ${SEEDED_PRODUCT_ROWS}
        `)
        await createAuthenticatedUser()

        // WHEN: The caller searches a term matching exactly two rows
        const response = await request.get('/api/tables/7/records', {
          params: { sort: 'name:asc', limit: '10', q: 'Product 0' },
        })

        // THEN: `total` counts only the matching rows. A total of 31 — the whole table — would have
        // the pager offer four pages of a result set that has nine rows.
        expect(response.status()).toBe(200)
        const data = await response.json()
        expect(data.records).toHaveLength(9)
        expect(data.pagination.total).toBe(9)
        expect(data.pagination.totalPages).toBe(1)
        expect(data.pagination.hasNextPage).toBe(false)
      }
    )

    test(
      'API-TABLES-RECORDS-LIST-033: should return an empty records array and a total of 0 for a term matching no row',
      { tag: ['@spec', '@domain:records'] },
      async ({ request, startServerWithSchema, executeQuery, createAuthenticatedUser }) => {
        // GIVEN: The same catalogue
        await startServerWithSchema({
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          tables: [
            {
              id: 7,
              name: 'products',
              fields: [
                { id: 1, name: 'name', type: 'single-line-text', required: true },
                { id: 2, name: 'sku', type: 'single-line-text', required: true },
              ],
            },
          ],
        })
        await executeQuery(`
          INSERT INTO products (name, sku)
          VALUES ${SEEDED_PRODUCT_ROWS}
        `)
        await createAuthenticatedUser()

        // WHEN: The caller searches for a term present in no row
        const response = await request.get('/api/tables/7/records', {
          params: { limit: '10', q: 'zzzznomatch' },
        })

        // THEN: An honest empty result. This is the INVERSE CONTROL for
        // API-TABLES-RECORDS-LIST-031: without it, an implementation that
        // ignored `q` entirely could still satisfy a "record is found" assertion
        // by simply returning everything. One spec proves matches are found, this
        // one proves non-matches are excluded — neither passes alone.
        expect(response.status()).toBe(200)
        const data = await response.json()
        expect(data.records).toEqual([])
        expect(data.pagination.total).toBe(0)
      }
    )

    // ========================================================================
    // `appliedQuery` — the route saying, in its own body, that it already filtered
    //
    // WHY THE ROUTE HAS TO SAY THIS. LIST-031..033 above prove `q` is honoured
    // server-side. What they cannot see is whether the GRID then filters the page AGAIN. The table
    // island decides whether to re-filter by reading the response's own declaration, BY KEY
    // PRESENCE:
    // - use-island-setup.ts — `serverFiltered: data?.appliedQuery !== undefined`
    // - use-table.ts — `manualFiltering: params.serverFiltered`
    //
    // Without the key, `serverFiltered` would be `false` for EVERY DB-table grid
    // and TanStack's `getFilteredRowModel` would narrow a page the server already
    // narrowed — over the RENDERED columns only. The rendered proof lives in
    // specs/pages/data-components/data-table/server-side-search.spec.ts; these
    // three own the wire contract it rests on.
    //
    // THREE STATES, NOT TWO (src/domain/models/api/search-term.ts). A term
    // echoes the trimmed term; no term echoes `null`; a branch that does not
    // search OMITS the key. `null` and absent are not interchangeable — `null`
    // is what keeps "does this branch search server-side" answerable WITHOUT
    // sending a term, and absence is what lets a non-searching branch keep the
    // client filtering instead of silently going inert.
    //
    // 042 is the INVERSE CONTROL. Without it, the cheapest
    // way to satisfy 040 and 041 is to emit the key unconditionally — which
    // would disable the client filter on the trash view, whose handler
    // (`handleListTrash`) never calls `buildSearchFilter` and discards `?q=`
    // outright. That implementation passes both and turns the trash
    // search box inert: the opposite failure, silently.
    // ========================================================================
    test(
      'API-TABLES-RECORDS-LIST-040: should echo the trimmed search term as appliedQuery, so the grid knows the filtering already happened',
      { tag: ['@spec', '@domain:records'] },
      async ({ request, startServerWithSchema, executeQuery, createAuthenticatedUser }) => {
        // GIVEN: The 31-row catalogue
        await startServerWithSchema({
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          tables: [
            {
              id: 7,
              name: 'products',
              fields: [
                { id: 1, name: 'name', type: 'single-line-text', required: true },
                { id: 2, name: 'sku', type: 'single-line-text', required: true },
              ],
            },
          ],
        })
        await executeQuery(`
          INSERT INTO products (name, sku)
          VALUES ${SEEDED_PRODUCT_ROWS}
        `)
        await createAuthenticatedUser()

        // WHEN: The caller searches with stray whitespace around the term
        const response = await request.get('/api/tables/7/records', {
          params: { limit: '10', q: '  Zinc  ' },
        })

        // THEN: The term is applied trimmed...
        expect(response.status()).toBe(200)
        const data = await response.json()
        expect(data.records.map((r: { fields: { name: string } }) => r.fields.name)).toEqual([
          'Zinc anode 50g',
        ])

        // ...AND the body says WHICH term it applied. Without the key, the grid would conclude the
        // server did not search and re-filter the page in memory.
        expect('appliedQuery' in data).toBe(true)
        expect(data.appliedQuery).toBe('Zinc')
      }
    )

    test(
      'API-TABLES-RECORDS-LIST-041: should report appliedQuery: null when no term was supplied — present, not absent',
      { tag: ['@spec', '@domain:records'] },
      async ({ request, startServerWithSchema, executeQuery, createAuthenticatedUser }) => {
        // GIVEN: The same catalogue
        await startServerWithSchema({
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          tables: [
            {
              id: 7,
              name: 'products',
              fields: [
                { id: 1, name: 'name', type: 'single-line-text', required: true },
                { id: 2, name: 'sku', type: 'single-line-text', required: true },
              ],
            },
          ],
        })
        await executeQuery(`
          INSERT INTO products (name, sku)
          VALUES ${SEEDED_PRODUCT_ROWS}
        `)
        await createAuthenticatedUser()

        // WHEN: The caller lists without a term, and again having cleared the
        // box down to whitespace
        const requests: readonly Record<string, string>[] = [
          { limit: '10' },
          { limit: '10', q: '   ' },
        ]
        for (const params of requests) {
          const response = await request.get('/api/tables/7/records', { params })

          // THEN: The page is UNFILTERED — an empty term means "no search",
          // never "match nothing", so clearing the box restores the catalogue
          // rather than blanking it.
          expect(response.status()).toBe(200)
          const data = await response.json()
          expect(data.records).toHaveLength(10)
          expect(data.pagination.total).toBe(31)

          // AND: the key is PRESENT carrying `null`. Omitting it here would be
          // indistinguishable from "this branch does not search", which is what
          // the grid reads to decide whether to filter in memory — so a cleared
          // search box would silently re-enable the double filter that 040
          // exists to switch off.
          expect('appliedQuery' in data).toBe(true)
          expect(data.appliedQuery).toBeNull()
        }
      }
    )

    test(
      'API-TABLES-RECORDS-LIST-042: should OMIT appliedQuery on the trash branch, which does not search — the inverse control for 040/041',
      { tag: ['@spec', '@domain:records'] },
      async ({ request, startServerWithSchema, executeQuery, createAuthenticatedUser }) => {
        // GIVEN: The catalogue, with one product moved to the trash so the
        // deleted listing is non-empty and its shape is observable
        await startServerWithSchema({
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          tables: [
            {
              id: 7,
              name: 'products',
              fields: [
                { id: 1, name: 'name', type: 'single-line-text', required: true },
                { id: 2, name: 'sku', type: 'single-line-text', required: true },
              ],
            },
          ],
        })
        await executeQuery(`
          INSERT INTO products (name, sku)
          VALUES ${SEEDED_PRODUCT_ROWS}
        `)
        await createAuthenticatedUser()
        const created = await request.get('/api/tables/7/records', {
          params: { limit: '1', q: 'Zinc' },
        })
        const zincId = (await created.json()).records[0].id
        expect((await request.delete(`/api/tables/7/records/${zincId}`)).ok()).toBe(true)

        // WHEN: The caller lists the trash — the branch `handleListRecords`
        // hands straight to `handleListTrash`, which never calls
        // `buildSearchFilter` and discards `?q=` — sending a term anyway
        const response = await request.get('/api/tables/7/records', {
          params: { deleted: 'true', q: 'Zinc' },
        })

        // THEN: 200 with the deleted row. The term did NOT narrow anything here
        // (it cannot — this branch has no search), which is precisely why the
        // next assertion matters.
        expect(response.status()).toBe(200)
        const data = await response.json()
        expect(data.records.map((r: { fields: { name: string } }) => r.fields.name)).toEqual([
          'Zinc anode 50g',
        ])

        // AND: the key is ABSENT — not `null`. `null` would tell the grid "this
        // branch searched server-side and applied nothing", switching OFF the
        // in-memory filter that is the trash view's ONLY filter. The search box
        // would go inert while still looking like it worked.
        expect('appliedQuery' in data).toBe(false)
      }
    )
  })

  // ==========================================================================
  // A page the response contract cannot describe is a BAD REQUEST
  //
  // `paginationSchema` (src/domain/models/api/common.ts) constrains the pagination block of the
  // RESPONSE — `limit` an integer in [1, 100], `offset` a non-negative integer.
  // `parseListRecordsParams` holds the same bounds on `?limit=` / `?offset=`, so a value the
  // response cannot carry is refused on the way IN, never as a 500 on the way out. `MAX_PAGE_SIZE`
  // is exported from that same module and read by both sides, so they cannot drift apart.
  //
  // CONTRACT DECISION — 400, not a silent clamp. Both shapes have precedent
  // here: `GET /api/analytics/events` rejects an out-of-range limit with a 400,
  // while `/api/recent`, `/api/users/directory` and the webhook-delivery list
  // clamp to their ceiling. Analytics wins because it is the structural twin —
  // the other authenticated list endpoint taking `limit` + `offset` and
  // answering with a pagination block its own schema validates — and because a
  // clamp is a silent wrong answer for a paging client: walking a table with
  // `offset += limit` at limit=500 while being served 100 rows skips 400 rows
  // per step and is never told. `limit=0` / `-5` / `abc` cannot be clamped at
  // all without inventing an intent the request does not carry.
  //
  // `?page=` is deliberately NOT covered here: `resolveOffset` documents that a
  // page which is not a positive finite number is IGNORED rather than
  // rejected, and that decision stands.
  // ==========================================================================
  eachDialect('Out-of-range pagination parameters', (dialect) => {
    test(
      'API-TABLES-RECORDS-LIST-050: should return 400 for a limit above the 100-row ceiling, and still serve the ceiling itself',
      { tag: ['@spec', '@domain:records'] },
      async ({ request, startServerWithSchema, executeQuery, createAuthenticatedUser }) => {
        // GIVEN: a 31-product catalogue on a server that serves at most 100
        // rows per page
        await startServerWithSchema(PAGING_BOUNDS_APP, { databaseEngine: dialect })
        await executeQuery(`INSERT INTO products (name, sku) VALUES ${SEEDED_PRODUCT_ROWS}`)
        await createAuthenticatedUser()

        // WHEN: the caller asks for a page wider than the contract allows
        const tooWide = await request.get('/api/tables/products/records', {
          params: { limit: '500' },
        })

        // THEN: 400, naming the parameter and the bound. NOT 500 — the caller
        // supplied this value, and telling them the server broke sends them to
        // look in entirely the wrong place.
        expect(tooWide.status()).toBe(400)
        const body = await tooWide.json()
        expect(body.code).toBe('VALIDATION_ERROR')
        expect(body.message).toContain('limit')
        expect(body.message).toContain('100')

        // AND: one past the ceiling is refused too — the bound is 100, not
        // "roughly 100". Asserting only on a limit of 500 would pass against an implementation that
        // happened to cap at, say, 200.
        const oneOver = await request.get('/api/tables/products/records', {
          params: { limit: '101' },
        })
        expect(oneOver.status()).toBe(400)

        // AND: the ceiling itself is still SERVED. Without this the criterion
        // is satisfiable by refusing every limit.
        const atCeiling = await request.get('/api/tables/products/records', {
          params: { limit: '100' },
        })
        expect(atCeiling.status()).toBe(200)
        const served = await atCeiling.json()
        expect(served.records).toHaveLength(31)
        expect(served.pagination.limit).toBe(100)
      }
    )

    test(
      'API-TABLES-RECORDS-LIST-051: should return 400 for a limit or offset below its floor or non-numeric, and still serve a valid window past the last row',
      { tag: ['@spec', '@domain:records'] },
      async ({ request, startServerWithSchema, executeQuery, createAuthenticatedUser }) => {
        // GIVEN: the same catalogue
        await startServerWithSchema(PAGING_BOUNDS_APP, { databaseEngine: dialect })
        await executeQuery(`INSERT INTO products (name, sku) VALUES ${SEEDED_PRODUCT_ROWS}`)
        await createAuthenticatedUser()

        // WHEN/THEN: every value the response contract cannot carry is refused
        // as a bad request.
        const refusedWindows: readonly Record<string, string>[] = [
          { limit: '0' },
          { limit: '-5' },
          { limit: '1.5' },
          { limit: 'abc' },
          { offset: '-1' },
          { offset: 'abc' },
        ]
        for (const params of refusedWindows) {
          const response = await request.get('/api/tables/products/records', { params })
          expect(
            response.status(),
            `?${new URLSearchParams(params).toString()} must answer 400, not 500`
          ).toBe(400)
        }

        // AND: a large-but-valid offset is NOT refused — it names a real, empty
        // window past the end of the table. A guard that rejected it would
        // break paging past the last page, which is a legitimate request.
        const pastEnd = await request.get('/api/tables/products/records', {
          params: { offset: '1000' },
        })
        expect(pastEnd.status()).toBe(200)
        expect((await pastEnd.json()).records).toHaveLength(0)
      }
    )

    test(
      'API-TABLES-RECORDS-LIST-052: should still answer 404, not 400, when the caller may not read the table at all',
      { tag: ['@spec', '@domain:records'] },
      async ({ request, startServerWithSchema, createAuthenticatedUser }) => {
        // GIVEN: a table only an admin may read. Standing rule S1: an
        // unauthorized read answers 404 so the table's existence cannot be
        // enumerated.
        await startServerWithSchema(GATED_TABLE_APP, { databaseEngine: dialect })
        await createAuthenticatedUser() // member role by default

        // WHEN: a member sends an invalid limit to a table they cannot read
        const response = await request.get('/api/tables/salaries/records', {
          params: { limit: '500' },
        })

        // THEN: 404 — the pagination guard runs AFTER the read gate, so it
        // cannot confirm the table exists to a caller with no business knowing.
        // A 400 here would tell her the table exists.
        expect(response.status()).toBe(404)
      }
    )
  })

  // ==========================================================================
  // REGRESSION TEST (@regression) — the file's one workflow: paging and
  // search, then the LIKE-escaping and case-folding stories, each of which
  // walks both engines on a fresh database, then the `between` story on a
  // fresh shipments database.
  // ==========================================================================
  test(
    'API-TABLES-RECORDS-LIST-PAGING-SEARCH-REGRESSION: developer can page through a catalogue and search it server-side',
    { tag: ['@regression', '@domain:records'] },
    async ({
      request,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedUser,
      createAuthenticatedAdmin,
    }) => {
      test.setTimeout(60_000)

      // GIVEN: A 31-product catalogue — four pages at limit=10, with the only
      // zinc product sitting on the last page.
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 7,
            name: 'products',
            fields: [
              { id: 1, name: 'name', type: 'single-line-text', required: true },
              { id: 2, name: 'sku', type: 'single-line-text', required: true },
            ],
          },
        ],
      })
      await executeQuery(`
        INSERT INTO products (name, sku)
        VALUES ${SEEDED_PRODUCT_ROWS}
      `)
      await createAuthenticatedUser()

      await test.step('API-TABLES-RECORDS-LIST-028: page=2 serves different rows than page=1', async () => {
        const first = await (
          await request.get('/api/tables/7/records', {
            params: { sort: 'name:asc', limit: '10', page: '1' },
          })
        ).json()
        const second = await (
          await request.get('/api/tables/7/records', {
            params: { sort: 'name:asc', limit: '10', page: '2' },
          })
        ).json()

        expect(first.records[0].fields.name).toBe('Product 01')
        expect(second.records[0].fields.name).toBe('Product 11')

        const firstIds = new Set(first.records.map((r: { id: number }) => r.id))
        const secondIds = second.records.map((r: { id: number }) => r.id)
        expect(secondIds.filter((id: number) => firstIds.has(id))).toEqual([])
      })

      await test.step('API-TABLES-RECORDS-LIST-029: the envelope echoes the requested page', async () => {
        const response = await request.get('/api/tables/7/records', {
          params: { sort: 'name:asc', limit: '10', page: '3' },
        })
        const data = await response.json()

        expect(data.pagination.page).toBe(3)
        expect(data.pagination.offset).toBe(20)
        expect(data.pagination.totalPages).toBe(4)
        expect(data.records[0].fields.name).toBe('Product 21')
      })

      await test.step('API-TABLES-RECORDS-LIST-030: offset wins over a conflicting page', async () => {
        const response = await request.get('/api/tables/7/records', {
          params: { sort: 'name:asc', limit: '10', offset: '5', page: '3' },
        })
        const data = await response.json()

        expect(data.records[0].fields.name).toBe('Product 06')
        expect(data.pagination.offset).toBe(5)
      })

      await test.step('API-TABLES-RECORDS-LIST-031: search finds a record beyond page 1', async () => {
        const response = await request.get('/api/tables/7/records', {
          params: { sort: 'name:asc', limit: '10', page: '1', q: 'Zinc' },
        })
        const data = await response.json()

        expect(data.records).toHaveLength(1)
        expect(data.records[0].fields.name).toBe('Zinc anode 50g')
      })

      await test.step('API-TABLES-RECORDS-LIST-032: total reflects the filtered count', async () => {
        const response = await request.get('/api/tables/7/records', {
          params: { sort: 'name:asc', limit: '10', q: 'Product 0' },
        })
        const data = await response.json()

        expect(data.records).toHaveLength(9)
        expect(data.pagination.total).toBe(9)
        expect(data.pagination.hasNextPage).toBe(false)
      })

      await test.step('API-TABLES-RECORDS-LIST-033: a non-matching term returns an empty records array and total 0', async () => {
        const response = await request.get('/api/tables/7/records', {
          params: { limit: '10', q: 'zzzznomatch' },
        })
        const data = await response.json()

        expect(data.records).toEqual([])
        expect(data.pagination.total).toBe(0)
      })

      await test.step('API-TABLES-RECORDS-LIST-040: the applied term is echoed back, trimmed', async () => {
        const data = await (
          await request.get('/api/tables/7/records', { params: { limit: '10', q: '  Zinc  ' } })
        ).json()

        expect(data.records.map((r: { fields: { name: string } }) => r.fields.name)).toEqual([
          'Zinc anode 50g',
        ])
        expect('appliedQuery' in data).toBe(true)
        expect(data.appliedQuery).toBe('Zinc')
      })

      await test.step('API-TABLES-RECORDS-LIST-041: no term echoes null, and the page is unfiltered', async () => {
        const data = await (
          await request.get('/api/tables/7/records', { params: { limit: '10' } })
        ).json()

        expect(data.pagination.total).toBe(31)
        expect('appliedQuery' in data).toBe(true)
        expect(data.appliedQuery).toBeNull()
      })

      // The two bounds steps run HERE, before `-042` soft-deletes a row: they
      // assert the full 31-row catalogue is served at the ceiling, and that
      // count is what the deletion below changes.
      await test.step('API-TABLES-RECORDS-LIST-050: a limit above the 100-row ceiling is a bad request, and the ceiling itself is still served', async () => {
        const tooWide = await request.get('/api/tables/7/records', { params: { limit: '500' } })

        // 400, naming the parameter and the bound — NOT a 500, which would send the caller looking
        // in the wrong place.
        expect(tooWide.status()).toBe(400)
        const body = await tooWide.json()
        expect(body.code).toBe('VALIDATION_ERROR')
        expect(body.message).toContain('limit')
        expect(body.message).toContain('100')

        // One past the ceiling is refused too: the bound is 100, not "roughly
        // 100". A 500-only assertion passes an implementation capping at 200.
        expect(
          (await request.get('/api/tables/7/records', { params: { limit: '101' } })).status()
        ).toBe(400)

        // AND the ceiling is still SERVED — without this the step is satisfied
        // by refusing every limit.
        const atCeiling = await request.get('/api/tables/7/records', { params: { limit: '100' } })
        expect(atCeiling.status()).toBe(200)
        const served = await atCeiling.json()
        expect(served.records).toHaveLength(31)
        expect(served.pagination.limit).toBe(100)
      })

      await test.step('API-TABLES-RECORDS-LIST-051: a limit or offset below its floor or non-numeric is a bad request, and a window past the last row is not', async () => {
        // Every value the response contract cannot carry.
        const refusedWindows: readonly Record<string, string>[] = [
          { limit: '0' },
          { limit: '-5' },
          { limit: '1.5' },
          { limit: 'abc' },
          { offset: '-1' },
          { offset: 'abc' },
        ]
        for (const params of refusedWindows) {
          const response = await request.get('/api/tables/7/records', { params })
          expect(
            response.status(),
            `?${new URLSearchParams(params).toString()} must answer 400, not 500`
          ).toBe(400)
        }

        // AND a large-but-valid offset is NOT refused: it names a real, empty
        // window past the end of the table, and rejecting it would break paging
        // past the last page — a legitimate request.
        const pastEnd = await request.get('/api/tables/7/records', { params: { offset: '1000' } })
        expect(pastEnd.status()).toBe(200)
        expect((await pastEnd.json()).records).toHaveLength(0)
      })

      await test.step('API-TABLES-RECORDS-LIST-042: the trash branch omits the key entirely', async () => {
        const zincId = (
          await (
            await request.get('/api/tables/7/records', { params: { limit: '1', q: 'Zinc' } })
          ).json()
        ).records[0].id
        expect((await request.delete(`/api/tables/7/records/${zincId}`)).ok()).toBe(true)

        const data = await (
          await request.get('/api/tables/7/records', { params: { deleted: 'true', q: 'Zinc' } })
        ).json()

        expect(data.records.map((r: { fields: { name: string } }) => r.fields.name)).toEqual([
          'Zinc anode 50g',
        ])
        // Absent, not null — the trash branch does not search, so the grid must
        // keep filtering in memory.
        expect('appliedQuery' in data).toBe(false)
      })

      // The reboot below is LAST in this test on purpose: the gated table is a
      // different config, and booting it replaces the catalogue every step
      // above reads.
      await test.step('API-TABLES-RECORDS-LIST-052: an invalid limit still answers 404, not 400, when the caller may not read the table at all', async () => {
        await emptyAppTables(executeQuery)
        await startServerWithSchema(GATED_TABLE_APP)
        await createAuthenticatedUser() // member role by default

        const gated = await request.get('/api/tables/salaries/records', {
          params: { limit: '500' },
        })

        // The pagination guard runs AFTER the read gate, so it cannot confirm
        // the table exists to a caller with no business knowing (S1). A 400 here would tell them
        // the table exists.
        expect(gated.status()).toBe(404)

        // THE POSITIVE CONTROL that makes that 404 mean "withheld" rather than
        // "there is no such table here": an ADMIN, who may read it, gets the
        // 400 from -050 for the very same request.
        await createAuthenticatedAdmin({ email: 'gate-admin@example.com' })
        const permitted = await request.get('/api/tables/salaries/records', {
          params: { limit: '500' },
        })
        expect(permitted.status()).toBe(400)
      })

      // ── Story 1: an operator searches for text containing LIKE metacharacters

      {
        for (const dialect of ['postgres', 'sqlite'] as const) {
          await test.step('API-TABLES-RECORDS-LIST-SEARCH-ESCAPING-REGRESSION: an operator searches for text containing LIKE metacharacters', async () => {
            await startServerWithSchema(PATTERN_CATALOGUE, {
              freshDatabase: true,
              databaseEngine: dialect,
            })
            await createAuthenticatedUser()
            await seed(request)
          })

          await test.step('control: an ordinary term still matches by substring', async () => {
            const { labels, total } = await search(request, 'anode')
            expect(labels).toEqual(['Zinc anode 50g'])
            expect(total).toBe(1)
          })

          await test.step('API-TABLES-RECORDS-LIST-034: a percent sign is literal, not a LIKE wildcard', async () => {
            const { labels, total } = await search(request, '%')
            expect(labels).toEqual(['Sale 50% off'])
            expect(total).toBe(1)
          })

          await test.step('API-TABLES-RECORDS-LIST-035: an underscore is literal, not a LIKE wildcard', async () => {
            const { labels, total } = await search(request, '_')
            expect(labels).toEqual(['Bolt_M8 hex'])
            expect(total).toBe(1)
          })

          await test.step('API-TABLES-RECORDS-LIST-036: a backslash is literal, not an escape', async () => {
            const { labels, total } = await search(request, 'C:\\temp')
            expect(labels).toEqual(['Path C:\\temp\\report'])
            expect(total).toBe(1)
          })
        }
      }

      // ── Story 2: an operator finds a row whatever case they type

      {
        for (const dialect of ['postgres', 'sqlite'] as const) {
          await test.step('API-TABLES-RECORDS-LIST-CASE-FOLDING-REGRESSION: an operator finds a row whatever case they type', async () => {
            await startServerWithSchema(MIXED_CASE_CATALOGUE, {
              freshDatabase: true,
              databaseEngine: dialect,
            })
            await createAuthenticatedUser()
            await seedCased(request)
          })

          await test.step('control: an exactly-cased term still matches', async () => {
            expect(await filterLabels(request, 'contains', 'Anode')).toEqual(['Zinc Anode 50g'])
          })

          await test.step('API-TABLES-RECORDS-LIST-037: `contains` folds case in both directions', async () => {
            expect(await filterLabels(request, 'contains', 'anode')).toEqual(['Zinc Anode 50g'])
            expect(await filterLabels(request, 'contains', 'copper')).toEqual(['COPPER Wire 2m'])
            // A "fold by matching everything" regression fails here.
            expect(await filterLabels(request, 'contains', 'titanium')).toEqual([])
          })

          await test.step('API-TABLES-RECORDS-LIST-038: `startsWith` and `endsWith` fold case and still anchor', async () => {
            expect(await filterLabels(request, 'startsWith', 'STEEL')).toEqual(['steel Bracket'])
            expect(await filterLabels(request, 'endsWith', 'FITTING')).toEqual(['Brass Fitting'])
            expect(await filterLabels(request, 'startsWith', 'BRACKET')).toEqual([])
            expect(await filterLabels(request, 'endsWith', 'BRASS')).toEqual([])
          })

          await test.step('API-TABLES-RECORDS-LIST-039: `?q=` folds case too', async () => {
            const { labels, total } = await search(request, 'zINC')
            expect(labels).toEqual(['Zinc Anode 50g'])
            expect(total).toBe(1)

            const miss = await search(request, 'TITANIUM')
            expect(miss.labels).toEqual([])
            expect(miss.total).toBe(0)
          })

          await test.step('API-TABLES-RECORDS-LIST-119: `?q=` sets accents and capitals aside, in the term and in the record', async () => {
            await seedLabels(request, PEOPLE)
            expect(await search(request, 'zdenek tredier')).toEqual({
              labels: ['Zdeněk Trédier'],
              total: 1,
            })
            expect((await search(request, 'françois')).labels).toEqual(['FRANÇOIS Lebœuf'])
            expect((await search(request, 'JÖHN')).labels).toEqual(['John Smith'])
            expect((await search(request, 'дмитрий')).labels).toEqual(['ДМИТРИЙ Орлов'])
            expect(await search(request, 'zdenka')).toEqual({ labels: [], total: 0 })
          })

          await test.step('API-TABLES-RECORDS-LIST-120: the accented and the plain answer together, the total and the pages counting both', async () => {
            const { labels, total } = await search(request, 'elodie')
            expect(labels.toSorted()).toEqual(['Elodie Roux', 'ÉLODIE MARTIN', 'Élodie Trédier'])
            expect(total).toBe(3)
            const second = await request.get(
              '/api/tables/listings/records?q=elodie&sort=label:asc&limit=2&page=2'
            )
            const body = await second.json()
            expect(body.records).toHaveLength(1)
            expect(body.pagination.total).toBe(3)
            await seedLabels(request, [NAME_IN_PIECES])
            expect((await search(request, 'he\u0301loi\u0308se')).labels).toEqual([NAME_IN_PIECES])
          })

          await test.step('API-TABLES-RECORDS-LIST-121: the signs of a pattern match as written, beside an accented letter included', async () => {
            await seedLabels(request, SIGNED_LABELS)
            expect((await search(request, 'ete [a-z]')).labels).toEqual(['Été [a-z] solde'])
            expect((await search(request, 'ete (fin)')).labels).toEqual(['Été (fin)'])
            expect((await search(request, 'a.b')).labels).toEqual(['Été 2* a.b'])
            expect((await search(request, '*')).labels).toEqual(['Été 2* a.b'])
            expect((await search(request, '^ete')).labels).toEqual([])
          })

          await test.step('API-TABLES-RECORDS-LIST-122: a long title is matched to its last letter', async () => {
            await seedLabels(request, LONG_TITLES)
            expect((await search(request, plainTitle('e'))).labels).toEqual([LONG_TITLES[0]])
            expect((await search(request, plainTitle('x'))).labels).toEqual([])
          })
        }
      }

      // ── Story 3: a dispatcher lists the shipments of a weight band and of one month

      {
        await test.step('API-TABLES-RECORDS-LIST-BETWEEN-REGRESSION: a dispatcher lists the shipments of a weight band and of one month, and a half-written range is refused', async () => {
          await startServerWithSchema(SHIPMENTS_APP, { freshDatabase: true })
          await createAuthenticatedUser()
          await seedShipments(request)
        })

        await test.step('API-TABLES-RECORDS-LIST-081: between keeps both ends on a number and a date', async () => {
          expect(await between(request, 'weight', [250, 980])).toEqual({
            status: 200,
            labels: ['Crate C', 'Crate D', 'Pallet B'],
          })
          expect(await between(request, 'shipped', ['2026-03-01', '2026-03-31'])).toEqual({
            status: 200,
            labels: ['Crate C', 'Pallet A', 'Pallet B'],
          })
        })

        await test.step('API-TABLES-RECORDS-LIST-082: a value that is not two bounds is refused', async () => {
          expect((await between(request, 'weight', [250])).status).toBe(400)
        })
      }

      // ── Story 4: an accountant searches her document register, spelling as she types

      {
        await test.step('API-TABLES-RECORDS-LIST-TYPO-REGRESSION: an accountant searches her document register', async () => {
          await startServerWithSchema(DOCUMENT_REGISTER, { freshDatabase: true })
          await createAuthenticatedUser()
          await seedDocumentRegister(executeQuery)
        })

        await test.step('API-TABLES-RECORDS-LIST-112: exact matches answer alone, never joined by a record one letter away', async () => {
          expect(await searchDocuments(request, 'invoice')).toEqual({
            titles: ['Invoice 2026-03'],
            total: 1,
          })
          expect(await searchDocuments(request, 'invoce')).toEqual({
            titles: ['Invoce from Acme'],
            total: 1,
          })
        })

        await test.step('API-TABLES-RECORDS-LIST-111: one wrong, missing, extra or swapped letter still finds the record', async () => {
          await expectOneTypoFindsTheRecord(request)
        })

        await test.step('API-TABLES-RECORDS-LIST-113: a typo never matches through a field the reader may not read', async () => {
          expect(await searchDocuments(request, 'facure')).toEqual({
            titles: ['Facture mars 2026'],
            total: 1,
          })
          await createAuthenticatedAdmin({ email: 'typo-admin@example.com' })
          expect(await searchDocuments(request, 'facure')).toEqual({
            titles: ['Devis janvier', 'Facture mars 2026'],
            total: 2,
          })
        })

        await test.step('API-TABLES-RECORDS-LIST-115: whole words are corrected, a quoted phrase never is', async () => {
          expect((await searchDocuments(request, 'facure mars')).titles).toEqual([
            'Facture mars 2026',
          ])
          expect(await searchDocuments(request, '"facure mars"')).toEqual({ titles: [], total: 0 })
        })
      }

      // ── Story 5: a knowledge base searched by word, one letter swapped

      {
        await test.step('API-TABLES-RECORDS-LIST-114: a word-indexed field finds the record one letter away', async () => {
          await startServerWithSchema(KNOWLEDGE_BASE, { freshDatabase: true })
          await createAuthenticatedUser()
          await executeQuery(`INSERT INTO articles (title, body) VALUES
            ('CRM move', 'Migrating our CRM from Airtable in a weekend'),
            ('Wiki choice', 'Notion versus Coda for an internal wiki')`)
          const titlesFor = async (term: string): Promise<readonly string[]> => {
            const response = await request.get(
              `/api/tables/articles/records?q=${encodeURIComponent(term)}`
            )
            expect(response.status(), await response.text()).toBe(200)
            const body = await response.json()
            return body.records.map((r: { fields: { title: string } }) => r.fields.title)
          }
          expect(await titlesFor('airtable')).toEqual(['CRM move'])
          expect(await titlesFor('airtabel')).toEqual(['CRM move'])
          expect(await titlesFor('airtbael')).toEqual([])
        })
      }
    }
  )

  // ==========================================================================
  // `?q=` must treat its term as text, not as a LIKE pattern
  //
  // The search term is inlined into `col LIKE '%<term>%'` with its LIKE metacharacters escaped, so
  // a `%` or a `_` in the term finds the rows that hold that character: an operator looking for
  // "Sale 50% off" gets that row, not the entire catalogue.
  //
  // Dialect-parameterized, and NOT only for symmetry: PostgreSQL's LIKE has a
  // default escape character (backslash) and SQLite's has NONE, so prefixing backslashes alone
  // works on one engine and silently does nothing on the other. Portable escaping needs an explicit
  // ESCAPE clause. A single-engine run would prove only half of it.
  //
  // Three arms, because each metacharacter is a separate code path in the escaping:
  // - 034 `%` — the multi-char wildcard.
  // - 035 `_` — the single-char wildcard. Escaping only `%` passes 034 and still matches every row
  //   here.
  // - 036 `\` — the escape character itself. Prefixing `%` and `_` with a backslash, without
  //   escaping a backslash already in the term, passes 034 and 035 and corrupts this one.
  //
  // No separate positive control is needed: every arm asserts BOTH that the
  // decoy rows are excluded and that the intended row is returned, so "escape
  // so aggressively that nothing ever matches" fails all three. Ordinary
  // substring search stays covered by LIST-031..033.
  // ==========================================================================

  eachDialect('Search term is literal text, not a LIKE pattern', (dialect) => {
    test(
      'API-TABLES-RECORDS-LIST-034: should match a percent sign in the term literally instead of acting as a LIKE wildcard',
      { tag: ['@spec', '@domain:records'] },
      async ({ request, startServerWithSchema, createAuthenticatedUser }) => {
        // GIVEN: A catalogue where exactly one label contains a literal percent
        await startServerWithSchema(PATTERN_CATALOGUE, { databaseEngine: dialect })
        await createAuthenticatedUser()
        await seed(request)

        // WHEN: The operator searches for that percent sign
        const { labels, total } = await search(request, '%')

        // THEN: Only the discount listing comes back. Read as a wildcard, `%` would return all six
        // and report total 6 — a search that answers "everything" is a search that answers nothing.
        expect(labels).toEqual(['Sale 50% off'])
        expect(total).toBe(1)
      }
    )

    test(
      'API-TABLES-RECORDS-LIST-035: should match an underscore in the term literally instead of acting as a LIKE wildcard',
      { tag: ['@spec', '@domain:records'] },
      async ({ request, startServerWithSchema, createAuthenticatedUser }) => {
        // GIVEN: The same catalogue, where exactly one label contains a literal
        // underscore
        await startServerWithSchema(PATTERN_CATALOGUE, { databaseEngine: dialect })
        await createAuthenticatedUser()
        await seed(request)

        // WHEN: The operator searches for that underscore
        const { labels, total } = await search(request, '_')

        // THEN: Only the bolt comes back. `_` is LIKE's single-character wildcard: read as one, it
        // would match every row of at least one character — every row there is.
        expect(labels).toEqual(['Bolt_M8 hex'])
        expect(total).toBe(1)
      }
    )

    test(
      'API-TABLES-RECORDS-LIST-036: should match a backslash in the term literally instead of consuming the next character as an escape',
      { tag: ['@spec', '@domain:records'] },
      async ({ request, startServerWithSchema, createAuthenticatedUser }) => {
        // GIVEN: The same catalogue, where exactly one label contains
        // backslashes — a Windows path, which is how this reaches a real
        // operator's search box
        await startServerWithSchema(PATTERN_CATALOGUE, { databaseEngine: dialect })
        await createAuthenticatedUser()
        await seed(request)

        // WHEN: The operator searches for a fragment spanning a backslash
        const { labels, total } = await search(request, 'C:\\temp')

        // THEN: The path listing comes back. On PostgreSQL a backslash is LIKE's
        //       default escape character, so escaping `%` and `_` with one, while passing a
        //       caller's own backslash straight through, would consume the following character and
        //       miss this row.
        expect(labels).toEqual(['Path C:\\temp\\report'])
        expect(total).toBe(1)
      }
    )
  })

  // ==========================================================================
  // Text matching ignores case — identically on both engines
  //
  // `contains` / `startsWith` / `endsWith` (and `?q=`, which is built from
  // `contains`) compile to a `LIKE` over folded text. A bare `LIKE` is case-SENSITIVE on PostgreSQL
  // and case-INSENSITIVE on SQLite for ASCII, so the SAME config would answer the SAME query
  // differently depending on the engine. The rule is case-INSENSITIVE everywhere, matching
  // Airtable's `contains`, matching what an operator typing into a search box means, and matching
  // what the trash search, the command palette and the user directory in this same codebase do with
  // `lower(col) LIKE lower(pattern)`.
  //
  // Dialect-parameterized and NOT for symmetry. The arms can fail on OPPOSITE engines, so a
  // single-engine run proves nothing:
  // - PostgreSQL is where a missing case-folding shows.
  // - SQLite guards the other direction: a Postgres-only `ILIKE`, or a `COLLATE NOCASE`, would
  //   break it.
  // Every arm asserts BOTH that the differently-cased row is FOUND and that the non-matching rows
  // are EXCLUDED, so a regression that case-folds by matching everything fails just as loudly as
  // one that matches nothing.
  // ==========================================================================

  eachDialect('Text matching ignores case', (dialect) => {
    test(
      'API-TABLES-RECORDS-LIST-037: should match a `contains` filter regardless of the case of the term or the data',
      { tag: ['@spec', '@domain:records'] },
      async ({ request, startServerWithSchema, createAuthenticatedUser }) => {
        // GIVEN: A catalogue whose rows carry mixed capitalisation
        await startServerWithSchema(MIXED_CASE_CATALOGUE, { databaseEngine: dialect })
        await createAuthenticatedUser()
        await seedCased(request)

        // WHEN: The caller filters with a term whose case matches no row —
        // 'anode' is stored as 'Anode', 'COPPER' is stored uppercase
        const lowercased = await filterLabels(request, 'contains', 'anode')
        const uppercased = await filterLabels(request, 'contains', 'copper')

        // THEN: Both find their row and exclude the other three. An empty answer would tell the
        // operator the record is not in the table, which is a wrong answer.
        expect(lowercased).toEqual(['Zinc Anode 50g'])
        expect(uppercased).toEqual(['COPPER Wire 2m'])

        // AND: a term present in no row still matches nothing. Without this,
        //      "case-fold by matching everything" would satisfy the two above.
        expect(await filterLabels(request, 'contains', 'titanium')).toEqual([])
      }
    )

    test(
      'API-TABLES-RECORDS-LIST-038: should match `startsWith` and `endsWith` filters regardless of case',
      { tag: ['@spec', '@domain:records'] },
      async ({ request, startServerWithSchema, createAuthenticatedUser }) => {
        // GIVEN: The same catalogue
        await startServerWithSchema(MIXED_CASE_CATALOGUE, { databaseEngine: dialect })
        await createAuthenticatedUser()
        await seedCased(request)

        // WHEN: The caller anchors on a prefix and a suffix, in the wrong case
        const prefixed = await filterLabels(request, 'startsWith', 'STEEL')
        const suffixed = await filterLabels(request, 'endsWith', 'FITTING')

        // THEN: Both anchored operators fold case too. They are siblings of `contains` in the same
        // builder.
        expect(prefixed).toEqual(['steel Bracket'])
        expect(suffixed).toEqual(['Brass Fitting'])

        // AND: the anchors still ANCHOR — folding case must not turn either
        //      into a substring match. 'Bracket' ends 'steel Bracket' but does
        //      not start it; 'Brass' starts a row but does not end one.
        expect(await filterLabels(request, 'startsWith', 'BRACKET')).toEqual([])
        expect(await filterLabels(request, 'endsWith', 'BRASS')).toEqual([])
      }
    )

    test(
      'API-TABLES-RECORDS-LIST-039: should match a `?q=` search regardless of case',
      { tag: ['@spec', '@domain:records'] },
      async ({ request, startServerWithSchema, createAuthenticatedUser }) => {
        // GIVEN: The same catalogue. `?q=` is the surface an operator actually
        // types into, and it is compiled from the same `contains` leaf — so it follows the same
        // rule.
        await startServerWithSchema(MIXED_CASE_CATALOGUE, { databaseEngine: dialect })
        await createAuthenticatedUser()
        await seedCased(request)

        // WHEN: The operator searches in a case that appears in no row
        const { labels, total } = await search(request, 'zINC')

        // THEN: The row is found, the count is the FILTERED count, and the
        //       other three rows stay out.
        expect(labels).toEqual(['Zinc Anode 50g'])
        expect(total).toBe(1)

        // AND: a term matching nothing still returns nothing.
        const miss = await search(request, 'TITANIUM')
        expect(miss.labels).toEqual([])
        expect(miss.total).toBe(0)
      }
    )
  })

  // ==========================================================================
  // A search finds a word whatever its accents and capitals (DEC-2168)
  //
  // Both engines, because they fold differently: SQLite folds the capitals of
  // plain letters only, PostgreSQL folds every capital, and neither sets an
  // accent aside on its own.
  // ==========================================================================

  eachDialect('Search sets accents and capitals aside', (dialect) => {
    test(
      'API-TABLES-RECORDS-LIST-119: should find a record whatever the accents and the capitals of the term or of the record',
      { tag: ['@spec', '@domain:records'] },
      async ({ request, startServerWithSchema, createAuthenticatedUser }) => {
        // GIVEN: A list of people, some written with accents, some without, some in capitals
        await startServerWithSchema(MIXED_CASE_CATALOGUE, { databaseEngine: dialect })
        await createAuthenticatedUser()
        await seedLabels(request, PEOPLE)

        // WHEN: The reader types a name as a keyboard without accents writes it
        // THEN: The record is found, and it alone
        expect(await search(request, 'zdenek tredier')).toEqual({
          labels: ['Zdeněk Trédier'],
          total: 1,
        })
        expect((await search(request, 'francois')).labels).toEqual(['FRANÇOIS Lebœuf'])

        // AND: Capitals carrying an accent are set aside as plain ones are
        expect((await search(request, 'françois')).labels).toEqual(['FRANÇOIS Lebœuf'])

        // AND: The other way round: an accent typed where the record has none
        expect((await search(request, 'JÖHN')).labels).toEqual(['John Smith'])

        // AND: A letter of another alphabet is found in the other case
        expect((await search(request, 'дмитрий')).labels).toEqual(['ДМИТРИЙ Орлов'])

        // AND: A name nobody bears still finds nobody
        expect(await search(request, 'zdenka')).toEqual({ labels: [], total: 0 })
      }
    )

    test(
      'API-TABLES-RECORDS-LIST-120: should answer a record written with an accent and one written without to the same ?q= search, the total and the pages counting both',
      { tag: ['@spec', '@domain:records'] },
      async ({ request, startServerWithSchema, createAuthenticatedUser }) => {
        // GIVEN: Three people of the same first name, spelled three ways
        await startServerWithSchema(MIXED_CASE_CATALOGUE, { databaseEngine: dialect })
        await createAuthenticatedUser()
        await seedLabels(request, PEOPLE)

        // WHEN: The reader searches the plain spelling
        const { labels, total } = await search(request, 'elodie')

        // THEN: All three answer: a plain match never hides an accented one
        expect(labels.toSorted()).toEqual(['Elodie Roux', 'ÉLODIE MARTIN', 'Élodie Trédier'])
        expect(total).toBe(3)

        // AND: The pages hold what the total promises
        const second = await request.get(
          '/api/tables/listings/records?q=elodie&sort=label:asc&limit=2&page=2'
        )
        const body = await second.json()
        expect(body.records).toHaveLength(1)
        expect(body.pagination.total).toBe(3)

        // AND: A name whose accents are stored apart from their letters is found as it is stored
        await seedLabels(request, [NAME_IN_PIECES])
        expect((await search(request, 'he\u0301loi\u0308se')).labels).toEqual([NAME_IN_PIECES])
      }
    )

    test(
      'API-TABLES-RECORDS-LIST-122: should match a long term whole, to its last letter, whatever its accents',
      { tag: ['@spec', '@domain:records'] },
      async ({ request, startServerWithSchema, createAuthenticatedUser }) => {
        // GIVEN: Two titles of 240 letters that differ only by the last one
        await startServerWithSchema(MIXED_CASE_CATALOGUE, { databaseEngine: dialect })
        await createAuthenticatedUser()
        await seedLabels(request, LONG_TITLES)

        // WHEN: The reader pastes the first one, without its accents
        // THEN: It answers alone
        expect(await search(request, plainTitle('e'))).toEqual({
          labels: [LONG_TITLES[0]],
          total: 1,
        })

        // AND: A third ending finds neither, though the openings are the same
        expect(await search(request, plainTitle('x'))).toEqual({ labels: [], total: 0 })
      }
    )

    test(
      'API-TABLES-RECORDS-LIST-121: should match the signs of a pattern as written, beside an accented letter included',
      { tag: ['@spec', '@domain:records'] },
      async ({ request, startServerWithSchema, createAuthenticatedUser }) => {
        // GIVEN: Labels holding the signs a pattern gives a meaning to, and one holding none
        await startServerWithSchema(MIXED_CASE_CATALOGUE, { databaseEngine: dialect })
        await createAuthenticatedUser()
        await seedLabels(request, SIGNED_LABELS)

        // WHEN: The reader searches each sign beside a word typed without its accents
        // THEN: Only the label holding it as written answers
        expect((await search(request, 'ete [a-z]')).labels).toEqual(['Été [a-z] solde'])
        expect((await search(request, 'ete (fin)')).labels).toEqual(['Été (fin)'])
        expect((await search(request, 'ete 2*')).labels).toEqual(['Été 2* a.b'])
        expect((await search(request, 'a.b')).labels).toEqual(['Été 2* a.b'])
        expect((await search(request, 'axb ?')).labels).toEqual(['Été axb ?'])

        // AND: A sign alone is no wildcard: it finds the labels that hold it
        expect((await search(request, '*')).labels).toEqual(['Été 2* a.b'])
        expect((await search(request, '^ete')).labels).toEqual([])
      }
    )
  })

  // ==========================================================================
  // A search tolerates one typo per word (DEC-1888)
  //
  // The exact search runs first; only when it finds nothing does the engine
  // try again with one edit per word tolerated. Dialect-parameterized because
  // the two engines reach the candidates through different indexes (the FTS5
  // mirror on SQLite, the GIN expression index on PostgreSQL), and because
  // PostgreSQL must answer with no extension installed.
  // ==========================================================================

  eachDialect('Search tolerates one typo per word', (dialect) => {
    test(
      'API-TABLES-RECORDS-LIST-111: should find the record one letter away from the query, on PostgreSQL without any extension, and never through a short word or a wrong first letter',
      { tag: ['@spec', '@domain:records'] },
      async ({ request, startServerWithSchema, executeQuery, createAuthenticatedUser }) => {
        // GIVEN: The document register, read by a member
        await startServerWithSchema(DOCUMENT_REGISTER, { databaseEngine: dialect })
        await createAuthenticatedUser()
        await seedDocumentRegister(executeQuery)

        // AND: On PostgreSQL, no similarity extension is installed: the engine needs none
        if (dialect === 'postgres') {
          const installed = (await executeQuery(
            "SELECT extname FROM pg_extension WHERE extname IN ('pg_trgm', 'fuzzystrmatch')"
          )) as { readonly rows: readonly unknown[] }
          expect(installed.rows).toEqual([])
        }

        // WHEN: The member searches with one wrong, missing, extra or swapped letter
        // THEN: Each search finds the record one edit away, and the bounds hold
        await expectOneTypoFindsTheRecord(request)
      }
    )

    test(
      'API-TABLES-RECORDS-LIST-112: should answer a search with exact matches with those matches only, never adding a record one letter away',
      { tag: ['@spec', '@domain:records'] },
      async ({ request, startServerWithSchema, executeQuery, createAuthenticatedUser }) => {
        // GIVEN: The register holds "Invoice 2026-03" and "Invoce from Acme",
        // a typo stored in the data one letter away from "invoice"
        await startServerWithSchema(DOCUMENT_REGISTER, { databaseEngine: dialect })
        await createAuthenticatedUser()
        await seedDocumentRegister(executeQuery)

        // WHEN: The reader searches "invoice", which one record matches exactly
        const invoice = await searchDocuments(request, 'invoice')

        // THEN: Only the exact match is listed, and the total counts it alone
        expect(invoice).toEqual({ titles: ['Invoice 2026-03'], total: 1 })

        // WHEN: The reader searches "invoce", which the misspelled record matches exactly
        const invoce = await searchDocuments(request, 'invoce')

        // THEN: Only that record is listed: the correct spelling one letter away does not join it
        expect(invoce).toEqual({ titles: ['Invoce from Acme'], total: 1 })
      }
    )

    test(
      'API-TABLES-RECORDS-LIST-113: should never match a typo through a field the reader may not read, and count only the records she may read',
      { tag: ['@spec', '@domain:records'] },
      async ({
        request,
        startServerWithSchema,
        executeQuery,
        createAuthenticatedMember,
        createAuthenticatedAdmin,
        signOut,
      }) => {
        // GIVEN: "Devis janvier" carries the word "facture" in its note, which only admins read
        await startServerWithSchema(DOCUMENT_REGISTER, { databaseEngine: dialect })
        await seedDocumentRegister(executeQuery)

        // WHEN: A member searches "facure"
        await createAuthenticatedMember({ email: 'typo-member@example.com' })
        const member = await searchDocuments(request, 'facure')

        // THEN: She finds the invoice through its title, and nothing through the note
        // she may not read: neither the record nor a higher total
        expect(member).toEqual({ titles: ['Facture mars 2026'], total: 1 })

        // WHEN: An admin, who reads the note, searches the same word
        await signOut()
        await createAuthenticatedAdmin({ email: 'typo-admin@example.com' })
        const admin = await searchDocuments(request, 'facure')

        // THEN: He also finds the quote whose note holds the word
        expect(admin).toEqual({ titles: ['Devis janvier', 'Facture mars 2026'], total: 2 })
      }
    )

    test(
      'API-TABLES-RECORDS-LIST-114: should find through a word-indexed field the record one letter away from the query',
      { tag: ['@spec', '@domain:records'] },
      async ({ request, startServerWithSchema, executeQuery, createAuthenticatedUser }) => {
        // GIVEN: A knowledge base whose bodies are searched by word
        await startServerWithSchema(KNOWLEDGE_BASE, { databaseEngine: dialect })
        await createAuthenticatedUser()
        await executeQuery(`INSERT INTO articles (title, body) VALUES
          ('CRM move', 'Migrating our CRM from Airtable in a weekend'),
          ('Wiki choice', 'Notion versus Coda for an internal wiki')`)
        const titlesFor = async (term: string): Promise<readonly string[]> => {
          const response = await request.get(
            `/api/tables/articles/records?q=${encodeURIComponent(term)}`
          )
          expect(response.status(), await response.text()).toBe(200)
          const body = await response.json()
          return body.records.map((r: { fields: { title: string } }) => r.fields.title)
        }

        // AND: The exact word finds the article (the control)
        expect(await titlesFor('airtable')).toEqual(['CRM move'])

        // WHEN: The reader swaps two letters of that word
        const swapped = await titlesFor('airtabel')

        // THEN: The same article is found, through its word-indexed body
        expect(swapped).toEqual(['CRM move'])

        // AND: A word two edits away still finds nothing
        expect(await titlesFor('airtbael')).toEqual([])
      }
    )

    test(
      'API-TABLES-RECORDS-LIST-115: should correct whole words, a word inside an address on SQLite, and never a quoted phrase',
      { tag: ['@spec', '@domain:records'] },
      async ({ request, startServerWithSchema, executeQuery, createAuthenticatedUser }) => {
        // GIVEN: The document register, with a letter naming the support address
        await startServerWithSchema(DOCUMENT_REGISTER, { databaseEngine: dialect })
        await createAuthenticatedUser()
        await seedDocumentRegister(executeQuery)
        await executeQuery(
          "INSERT INTO documents (title, note) VALUES ('Écrire à support@contoso.example', 'Adresse du support')"
        )

        // WHEN: The reader mistypes the domain of the address by one letter
        const address = await searchDocuments(request, 'contosso')

        // THEN: On SQLite the letter is found: its index reads the address as its
        // words. PostgreSQL's index keeps a whole address as one token, so there a word inside an
        // address is not corrected and nothing is asserted (DEC-1888)
        if (dialect === 'sqlite') {
          expect(address).toEqual({ titles: ['Écrire à support@contoso.example'], total: 1 })
        }

        // AND: Two words with a typo, unquoted, find the invoice (the control)
        expect((await searchDocuments(request, 'facure mars')).titles).toEqual([
          'Facture mars 2026',
        ])

        // WHEN: The reader quotes the same two words
        const quoted = await searchDocuments(request, '"facure mars"')

        // THEN: A quoted phrase is matched as typed, never corrected: nothing is found
        expect(quoted).toEqual({ titles: [], total: 0 })
      }
    )
  })
})

// ============================================================================
// `between` (DEC-610): the operator a filter bar publishes to the records API. Inclusive at both
// ends, for a number and a date.
// ============================================================================

const SHIPMENTS_APP = {
  name: 'shipments-app',
  auth: { strategies: [{ type: 'emailAndPassword' }] as const },
  tables: [
    {
      id: 62,
      name: 'shipments',
      fields: [
        { id: 1, name: 'label', type: 'single-line-text' as const, required: true },
        { id: 2, name: 'weight', type: 'number' as const },
        { id: 3, name: 'shipped', type: 'date' as const },
      ],
    },
  ],
}

const SHIPMENTS = [
  { label: 'Pallet A', weight: 120, shipped: '2026-03-01' },
  { label: 'Pallet B', weight: 250, shipped: '2026-03-15' },
  { label: 'Crate C', weight: 400, shipped: '2026-03-31' },
  { label: 'Crate D', weight: 980, shipped: '2026-04-01' },
] as const

const seedShipments = async (request: APIRequestContext): Promise<void> => {
  for (const shipment of SHIPMENTS) {
    const response = await request.post('/api/tables/shipments/records', { data: shipment })
    expect(response.status()).toBe(201)
  }
}

/** The labels a `between` condition on `field` keeps, sorted. */
const between = async (
  request: APIRequestContext,
  field: string,
  value: unknown
): Promise<{ readonly status: number; readonly labels: readonly string[] }> => {
  const filter = JSON.stringify({ and: [{ field, operator: 'between', value }] })
  const response = await request.get(
    `/api/tables/shipments/records?filter=${encodeURIComponent(filter)}`
  )
  if (response.status() !== 200) return { status: response.status(), labels: [] }
  const body = await response.json()
  return {
    status: 200,
    labels: body.records.map((r: { fields: { label: string } }) => r.fields.label).toSorted(),
  }
}

test.describe('US-RECORDS-API-FILTERING-SORTING-SEARCH: `between`', () => {
  test(
    'API-TABLES-RECORDS-LIST-081: a `between` condition keeps the values from the first to the second of its two-item value, both ends included, on a number and on a date',
    { tag: ['@spec', '@domain:records'] },
    async ({ request, startServerWithSchema, createAuthenticatedUser }) => {
      // GIVEN: four shipments whose weights and dates straddle the bounds below
      await startServerWithSchema(SHIPMENTS_APP)
      await createAuthenticatedUser()
      await seedShipments(request)

      // WHEN: the caller asks for weights between 250 and 980
      const byWeight = await between(request, 'weight', [250, 980])

      // THEN: both ends are kept — Pallet B at 250 and Crate D at 980 — and the
      // pallet under the lower bound is not. A literal `weight = [250, 980]`,
      // which an unknown operator falls back to, would keep nothing at all
      expect(byWeight).toEqual({ status: 200, labels: ['Crate C', 'Crate D', 'Pallet B'] })

      // WHEN: the caller asks for the shipments of March
      const byDate = await between(request, 'shipped', ['2026-03-01', '2026-03-31'])

      // THEN: the first and the last day of March are both inside; April is not
      expect(byDate).toEqual({ status: 200, labels: ['Crate C', 'Pallet A', 'Pallet B'] })
    }
  )

  // The guard on the operator: `between` is accepted, so only a two-item
  // value may pass; anything else is a 400 rather than an empty list.
  test(
    'API-TABLES-RECORDS-LIST-082: a `between` condition whose value is not a two-item list is refused with 400, naming the operator',
    { tag: ['@spec', '@domain:records'] },
    async ({ request, startServerWithSchema, createAuthenticatedUser }) => {
      // GIVEN: the same shipments
      await startServerWithSchema(SHIPMENTS_APP)
      await createAuthenticatedUser()
      await seedShipments(request)

      // WHEN: the caller sends one bound, three bounds, and a plain number
      for (const value of [[250], [1, 2, 3], 250]) {
        const filter = JSON.stringify({ and: [{ field: 'weight', operator: 'between', value }] })
        const response = await request.get(
          `/api/tables/shipments/records?filter=${encodeURIComponent(filter)}`
        )

        // THEN: each is refused as a malformed request, not answered with an
        // empty list that reads like "nothing matched"
        expect(response.status()).toBe(400)
        expect(JSON.stringify(await response.json())).toContain('between')
      }
    }
  )
})
