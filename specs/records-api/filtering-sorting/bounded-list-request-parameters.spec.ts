/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect, eachDialect } from '@/specs/fixtures'
import type { APIRequestContext, APIResponse } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for the bounds of a records list request
 *
 * User story: docs/user-stories/as-developer/records-api/filtering-sorting.md
 *   (US-RECORDS-API-FILTERING-SORTING-REQUEST-BOUNDS)
 * Decision: docs/user-stories/decisions.md (DEC-1831)
 *
 * Every parameter a reader writes to the records list has a written bound,
 * read from the request's own text: over it, the read answers 400
 * VALIDATION_ERROR naming the parameter and the limit; at it, the read is
 * answered. The bounds come after the table's read gate (a caller who may not
 * read the table keeps her 404) and before every other check of the
 * parameters, so a refusal for size is the same whichever fields it names.
 *
 * Each criterion pairs ONE request over its bound with the request exactly at
 * it: the over-bound request is the smallest that crosses the limit, never a
 * request sized to make a point. The bounds live in
 * `src/domain/models/api/tables/list-parameter-bounds.ts`.
 *
 * A catalogue of five products: table ids 9201 and 9202 are disjoint from
 * every other fixture in this directory.
 */

const CATALOGUE_APP = {
  name: 'bounded-catalogue',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  tables: [
    {
      id: 9201,
      name: 'products',
      fields: [
        { id: 1, name: 'name', type: 'single-line-text', required: true },
        { id: 2, name: 'sku', type: 'single-line-text', required: true },
        { id: 3, name: 'stage', type: 'single-line-text' },
        { id: 4, name: 'weight', type: 'integer' },
        { id: 5, name: 'price', type: 'decimal' },
        { id: 6, name: 'stock', type: 'integer' },
        { id: 7, name: 'rating', type: 'integer' },
        { id: 8, name: 'discount', type: 'decimal' },
        { id: 9, name: 'cost', type: 'decimal' },
      ],
      permissions: {
        read: 'authenticated',
        create: ['admin'],
        update: ['admin'],
        delete: ['admin'],
        fields: [{ field: 'cost', read: ['admin'], write: ['admin'] }],
      },
      views: [
        {
          id: 'catalogue',
          name: 'Catalogue',
          filters: { and: [{ field: 'stage', operator: 'equals', value: 'Active' }] },
        },
      ],
    },
    {
      id: 9202,
      name: 'payroll',
      fields: [{ id: 1, name: 'amount', type: 'decimal' }],
      permissions: { read: ['admin'] },
    },
  ],
} as const

/** Five products: three active, one archived, one out of the weight range a filter asks. */
const CATALOGUE_ROWS = [
  `('Oak table', 'SKU-001', 'Active', 120, 450.00, 4, 5, 0.10, 210.00)`,
  `('Linen runner', 'SKU-002', 'Active', 480, 39.90, 25, 4, 0.00, 12.50)`,
  `('Wool throw', 'SKU-003', 'Archived', 500, 89.00, 0, 3, 0.25, 31.00)`,
  `('Iron lamp', 'SKU-004', 'Active', 501, 129.00, 8, 4, 0.05, 54.00)`,
  `('Stone vase', 'SKU-005', 'Active', 900, 64.00, 12, 5, 0.00, 22.00)`,
].join(', ')

const seedCatalogue = (executeQuery: (sql: string) => Promise<unknown>) =>
  executeQuery(
    `INSERT INTO products (name, sku, stage, weight, price, stock, rating, discount, cost) VALUES ${CATALOGUE_ROWS}`
  )

/** `count` conditions a script builds from a list of stages it leaves out. */
const stageExclusions = (count: number) =>
  Array.from({ length: count }, (_, index) => ({
    field: 'stage',
    operator: 'notEquals',
    value: `Discontinued ${String(index + 1)}`,
  }))

/** A filter of `count` conditions, as JSON text. */
const filterOf = (count: number): string => JSON.stringify({ and: stageExclusions(count) })

/** The `Active` condition, `levels` groups below the top-level `and` list. */
const activeAt = (levels: number): unknown =>
  Array.from({ length: levels }).reduce<unknown>(
    (inner, _, index) => ({ [index % 2 === 0 ? 'or' : 'and']: [inner] }),
    { field: 'stage', operator: 'equals', value: 'Active' }
  )

/** The `Active` condition nested `levels` groups deep, as a filter. */
const nested = (levels: number) => JSON.stringify({ and: [activeAt(levels)] })

/** Nine conditions whose compared texts make a filter exactly `length` characters long. */
const filterOfLength = (length: number): string => {
  const skeleton = JSON.stringify({
    and: Array.from({ length: 9 }, () => ({ field: 'name', operator: 'notEquals', value: '' })),
  })
  const room = length - skeleton.length
  const share = Math.floor(room / 9)
  const filter = JSON.stringify({
    and: Array.from({ length: 9 }, (_, index) => ({
      field: 'name',
      operator: 'notEquals',
      value: 'Withdrawn reference '.padEnd(index === 8 ? room - share * 8 : share, 'x'),
    })),
  })
  expect(filter).toHaveLength(length)
  return filter
}

/** `count` different column names, as a `fields` selection. */
const columnNames = (count: number): string =>
  Array.from({ length: count }, (_, index) => `column_${String(index + 1).padStart(3, '0')}`).join(
    ','
  )

/** The weights 1 to `count`, a list a script builds from a range. */
const weights = (count: number) => Array.from({ length: count }, (_, index) => index + 1)

/** A filter keeping the products whose weight is one of 1 to `count`. */
const inList = (count: number) =>
  JSON.stringify({ and: [{ field: 'weight', operator: 'in', value: weights(count) }] })

/** A pasted product description of `length` characters. */
const pasted = (length: number) => 'Hand-finished oak, '.padEnd(length, 'o')

/** A pasted search paragraph of `length` characters. */
const paragraph = (length: number) => 'Oak table with a hand-rubbed finish '.padEnd(length, '.')

/** The record ids 1 to `count`, as an export's `recordIds`. */
const ids = (count: number) =>
  Array.from({ length: count }, (_, index) => String(index + 1)).join(',')

const listProducts = (request: APIRequestContext, params: Record<string, string>) =>
  request.get('/api/tables/products/records', { params })

/** Expect a 400 naming `parameter` and `limit`, the refusal of a request over a bound. */
const expectBoundRefusal = async (response: APIResponse, parameter: string, limit: string) => {
  expect(response.status(), await response.text()).toBe(400)
  const body = await response.json()
  expect(body.code).toBe('VALIDATION_ERROR')
  expect(body.message).toContain(parameter)
  expect(body.message).toContain(limit)
}

/** Expect a 200 listing exactly the products named, in any order. */
const expectProducts = async (response: APIResponse, names: readonly string[]) => {
  expect(response.status(), await response.text()).toBe(200)
  const body = (await response.json()) as { records: { fields: { name: string } }[] }
  expect(body.records.map((record) => record.fields.name).toSorted()).toEqual([...names].toSorted())
}

/** The catalogue with a page: a search box publishing its term to the product table. */
const CATALOGUE_PAGE_APP = {
  ...CATALOGUE_APP,
  name: 'bounded-catalogue-page',
  pages: [
    {
      name: 'Catalogue',
      path: '/catalogue',
      meta: { lang: 'en-US', title: 'Catalogue', description: 'Every product we sell' },
      components: [
        {
          type: 'search-input',
          placeholder: 'Search products',
          publishes: { bindTo: 'catalogue-grid', param: 'q', url: true },
        },
        {
          type: 'table',
          dataSource: { table: 'products', bindTo: 'catalogue-grid', sharedFilter: {} },
          columns: [{ field: 'name', label: 'Name' }],
        },
      ],
    },
  ],
} as const

/** `count` label pairs, each asking a label from a link the products table may not have. */
const labelPairs = (count: number): string =>
  Array.from({ length: count }, (_, index) => `supplier_${String(index + 1)}:name`).join(',')

/** Open the products' live subscription handshake with these parameters. */
const subscribeToProducts = (request: APIRequestContext, params: Record<string, string>) =>
  request.get('/api/tables/products/subscribe/sse', { params })

/** A formula leaving out a product named by a pasted text of `length` characters. */
const formula = (length: number) => `AND({name}!='${pasted(length)}')`

const EVERY_PRODUCT = ['Oak table', 'Linen runner', 'Wool throw', 'Iron lamp', 'Stone vase']
const ACTIVE_PRODUCTS = ['Oak table', 'Linen runner', 'Iron lamp', 'Stone vase']

test.describe('US-RECORDS-API-FILTERING-SORTING-REQUEST-BOUNDS: Bounded list request parameters', () => {
  test(
    'API-TABLES-RECORDS-LIST-092: should refuse a filter holding more than 100 conditions with 400 naming the limit, on the list and in the trash, and answer a filter of exactly 100',
    { tag: ['@spec', '@domain:records-api'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedUser }) => {
      // GIVEN: a catalogue a member may read
      await startServerWithSchema(CATALOGUE_APP)
      await seedCatalogue(executeQuery)
      await createAuthenticatedUser()

      // WHEN: a script leaves out 101 discontinued stages, one condition each,
      // the last of them inside an "or" group
      const overBound = JSON.stringify({
        and: [...stageExclusions(100), { or: stageExclusions(1) }],
      })
      const refused = await listProducts(request, { filter: overBound })
      const refusedInTrash = await listProducts(request, { filter: overBound, deleted: 'true' })

      // THEN: the list and the trash refuse it, naming the limit, conditions
      // counted at every depth
      await expectBoundRefusal(refused, 'filter', '100')
      await expectBoundRefusal(refusedInTrash, 'filter', '100')

      // AND: exactly 100 conditions are answered, every product kept
      await expectProducts(await listProducts(request, { filter: filterOf(100) }), EVERY_PRODUCT)
    }
  )

  test(
    'API-TABLES-RECORDS-LIST-093: should refuse a filter nesting groups more than 3 levels below its top-level and list with 400 naming the limit, and answer 3 levels',
    { tag: ['@spec', '@domain:records-api'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedUser }) => {
      // GIVEN: the catalogue
      await startServerWithSchema(CATALOGUE_APP)
      await seedCatalogue(executeQuery)
      await createAuthenticatedUser()

      // WHEN: the Active condition sits 4 groups below the top-level list
      const tooDeep = await listProducts(request, {
        filter: JSON.stringify({ and: [activeAt(4)] }),
      })

      // THEN: it is refused, naming the 3 levels a filter may nest
      await expectBoundRefusal(tooDeep, 'filter', '3')

      // AND: the same condition 3 groups deep is answered with the active products
      const atBound = await listProducts(request, {
        filter: JSON.stringify({ and: [activeAt(3)] }),
      })
      await expectProducts(atBound, ACTIVE_PRODUCTS)
    }
  )

  test(
    'API-TABLES-RECORDS-LIST-094: should refuse a condition whose list holds more than 500 values with 400 naming the limit, and answer a list of 500 values',
    { tag: ['@spec', '@domain:records-api'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedUser }) => {
      // GIVEN: the catalogue
      await startServerWithSchema(CATALOGUE_APP)
      await seedCatalogue(executeQuery)
      await createAuthenticatedUser()

      // WHEN: a script asks for the products of 501 weights, one list
      const refused = await listProducts(request, { filter: inList(501) })

      // THEN: it is refused, naming the 500 values a list holds
      await expectBoundRefusal(refused, 'filter', '500')

      // AND: weights 1 to 500 are answered: every product but the 501 and 900 ones
      await expectProducts(await listProducts(request, { filter: inList(500) }), [
        'Oak table',
        'Linen runner',
        'Wool throw',
      ])
    }
  )

  test(
    'API-TABLES-RECORDS-LIST-095: should refuse a compared value longer than 1000 characters with 400 naming the limit, in the JSON filter and in the field:value shortcut, and answer a value of 1000 characters',
    { tag: ['@spec', '@domain:records-api'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedUser }) => {
      // GIVEN: the catalogue
      await startServerWithSchema(CATALOGUE_APP)
      await seedCatalogue(executeQuery)
      await createAuthenticatedUser()

      // WHEN: a script compares the name with a pasted description of 1001 characters
      const asJson = (length: number) =>
        JSON.stringify({ and: [{ field: 'name', operator: 'contains', value: pasted(length) }] })
      const refusedJson = await listProducts(request, { filter: asJson(1001) })
      const refusedShortcut = await listProducts(request, { filter: `name:${pasted(1001)}` })

      // THEN: both spellings are refused, naming the limit
      await expectBoundRefusal(refusedJson, 'filter', '1000')
      await expectBoundRefusal(refusedShortcut, 'filter', '1000')

      // AND: a value of exactly 1000 characters is answered (it matches nothing)
      await expectProducts(await listProducts(request, { filter: asJson(1000) }), [])
      await expectProducts(await listProducts(request, { filter: `name:${pasted(1000)}` }), [])
    }
  )

  test(
    'API-TABLES-RECORDS-LIST-096: should refuse a filter or filterByFormula longer than 8192 characters, or a formula of more than 100 conditions, with 400 naming the limit, and answer a filter of 8192 characters',
    { tag: ['@spec', '@domain:records-api'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedUser }) => {
      // GIVEN: the catalogue
      await startServerWithSchema(CATALOGUE_APP)
      await seedCatalogue(executeQuery)
      await createAuthenticatedUser()

      // WHEN: a filter one character past 8192, and a formula of the same length
      const refused = await listProducts(request, { filter: filterOfLength(8193) })
      const longFormula = `AND({name}!='${'Withdrawn reference '.padEnd(8193 - 15, 'x')}')`
      expect(longFormula).toHaveLength(8193)
      const refusedFormula = await listProducts(request, { filterByFormula: longFormula })

      // THEN: both are refused, naming the 8192 characters a filter may hold
      await expectBoundRefusal(refused, 'filter', '8192')
      await expectBoundRefusal(refusedFormula, 'filterByFormula', '8192')

      // AND: a formula of 101 conditions is refused as a filter of 101 is
      const conditions = Array.from(
        { length: 101 },
        (_, index) => `{stage}!='Discontinued ${String(index + 1)}'`
      )
      const manyConditions = await listProducts(request, {
        filterByFormula: `AND(${conditions.join(', ')})`,
      })
      await expectBoundRefusal(manyConditions, 'filterByFormula', '100')

      // AND: a filter of exactly 8192 characters is answered, every product kept
      await expectProducts(
        await listProducts(request, { filter: filterOfLength(8192) }),
        EVERY_PRODUCT
      )
    }
  )

  test(
    'API-TABLES-RECORDS-LIST-097: should refuse a sort naming more than 10 fields, or one field twice, with 400 naming the limit, and answer 10 different fields',
    { tag: ['@spec', '@domain:records-api'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedUser }) => {
      // GIVEN: the catalogue
      await startServerWithSchema(CATALOGUE_APP)
      await seedCatalogue(executeQuery)
      await createAuthenticatedUser()

      // WHEN: a script sorts on eleven fields, then names the price twice
      const tenFields =
        'stage:asc,price:desc,name:asc,sku:asc,weight:asc,stock:desc,rating:desc,discount:asc,created_at:asc,id:asc'
      const refused = await listProducts(request, { sort: `${tenFields},updated_at:desc` })
      const repeated = await listProducts(request, { sort: 'price:desc,name:asc,price:asc' })

      // THEN: both are refused, the first naming the 10 fields a sort takes,
      // the second the field named twice
      await expectBoundRefusal(refused, 'sort', '10')
      await expectBoundRefusal(repeated, 'sort', 'price')

      // AND: ten different fields are answered, archived first, then by price, highest first
      const atBound = await listProducts(request, { sort: tenFields })
      expect(atBound.status(), await atBound.text()).toBe(200)
      const names = ((await atBound.json()) as { records: { fields: { name: string } }[] }).records
      expect(names.map((record) => record.fields.name)).toEqual([
        'Oak table',
        'Iron lamp',
        'Stone vase',
        'Linen runner',
        'Wool throw',
      ])
    }
  )

  test(
    'API-TABLES-RECORDS-LIST-098: should refuse a groupBy naming more than 3 levels, or one field twice, with 400 naming the limit, and answer 3 different levels',
    { tag: ['@spec', '@domain:records-api'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedUser }) => {
      // GIVEN: the catalogue
      await startServerWithSchema(CATALOGUE_APP)
      await seedCatalogue(executeQuery)
      await createAuthenticatedUser()

      // WHEN: a script groups on four levels, then on the stage twice
      const refused = await listProducts(request, { groupBy: 'stage,rating,weight,sku' })
      const repeated = await listProducts(request, { groupBy: 'stage,stage' })

      // THEN: both are refused, naming the 3 levels a grouping takes and the repeated field
      await expectBoundRefusal(refused, 'groupBy', '3')
      await expectBoundRefusal(repeated, 'groupBy', 'stage')

      // AND: three different levels are answered, grouped over every product
      const atBound = await listProducts(request, { groupBy: 'stage,rating,weight' })
      expect(atBound.status(), await atBound.text()).toBe(200)
      const grouped = (await atBound.json()) as {
        groups: readonly unknown[]
        pagination: { total: number }
      }
      expect(grouped.groups.length).toBeGreaterThan(0)
      expect(grouped.pagination.total).toBe(5)
    }
  )

  test(
    'API-TABLES-RECORDS-LIST-099: should refuse a fields selection of more than 200 names, or one name twice, with 400 naming the limit, and answer 200 different names',
    { tag: ['@spec', '@domain:records-api'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedUser }) => {
      // GIVEN: the catalogue
      await startServerWithSchema(CATALOGUE_APP)
      await seedCatalogue(executeQuery)
      await createAuthenticatedUser()

      // WHEN: a script asks for 201 columns, then for the name twice
      const refused = await listProducts(request, { fields: columnNames(201) })
      const repeated = await listProducts(request, { fields: 'name,sku,name' })

      // THEN: both are refused, naming the 200 names and the repeated one
      await expectBoundRefusal(refused, 'fields', '200')
      await expectBoundRefusal(repeated, 'fields', 'name')

      // AND: 200 different names are answered: name and sku, and 198 the table
      // lacks, which select nothing
      const atBound = await listProducts(request, { fields: `name,sku,${columnNames(198)}` })
      await expectProducts(atBound, EVERY_PRODUCT)
    }
  )

  test(
    'API-TABLES-RECORDS-LIST-100: should refuse a q search term longer than 500 characters with 400 naming the limit, and answer a term of 500 characters',
    { tag: ['@spec', '@domain:records-api'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedUser }) => {
      // GIVEN: the catalogue
      await startServerWithSchema(CATALOGUE_APP)
      await seedCatalogue(executeQuery)
      await createAuthenticatedUser()

      // WHEN: a reader pastes a 501-character paragraph into the search box
      const refused = await listProducts(request, { q: paragraph(501) })

      // THEN: it is refused, naming the 500 characters a search term holds
      await expectBoundRefusal(refused, 'q', '500')

      // AND: a 500-character term is answered (it matches no product)
      await expectProducts(await listProducts(request, { q: paragraph(500) }), [])
      // AND: an ordinary term still finds its product
      await expectProducts(await listProducts(request, { q: 'oak' }), ['Oak table'])
    }
  )

  test(
    'API-TABLES-RECORDS-LIST-101: should refuse an aggregate asking more than 20 figures with 400 naming the limit, and answer 20 figures',
    { tag: ['@spec', '@domain:records-api'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedUser }) => {
      // GIVEN: the catalogue, five number fields
      await startServerWithSchema(CATALOGUE_APP)
      await seedCatalogue(executeQuery)
      await createAuthenticatedUser()
      const numbers = ['weight', 'price', 'stock', 'rating', 'discount']
      const summary = { sum: numbers, avg: numbers, min: numbers, max: numbers }

      // WHEN: a summary row asks four functions on five fields, and the count
      const refused = await listProducts(request, {
        aggregate: JSON.stringify({ count: true, ...summary }),
      })

      // THEN: it is refused, naming the 20 figures an aggregate asks
      await expectBoundRefusal(refused, 'aggregate', '20')

      // AND: the same summary without the count is answered, over every product
      const atBound = await listProducts(request, { aggregate: JSON.stringify(summary) })
      expect(atBound.status(), await atBound.text()).toBe(200)
      const body = (await atBound.json()) as {
        aggregations: { sum: Record<string, number>; max: Record<string, number> }
      }
      expect(body.aggregations.sum.stock).toBe(49)
      expect(body.aggregations.max.weight).toBe(900)
    }
  )

  test(
    'API-TABLES-RECORDS-LIST-102: should answer 404 for a request over a bound on a table the caller may not read, 404 for a filter within bounds on a field she may not read, and the same 400 for a filter over a bound whichever fields it names',
    { tag: ['@spec', '@domain:records-api'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedUser }) => {
      // GIVEN: a member, a payroll table only an admin reads, and a cost column
      // of the catalogue only an admin reads
      await startServerWithSchema(CATALOGUE_APP)
      await seedCatalogue(executeQuery)
      await createAuthenticatedUser()

      // WHEN: she sends a filter of 101 conditions to the payroll table
      const payroll = await request.get('/api/tables/payroll/records', {
        params: { filter: filterOf(101), sort: columnNames(11) },
      })

      // THEN: the table's 404, as for any request to it: the bound never speaks first
      expect(payroll.status()).toBe(404)

      // AND: a filter within bounds on the cost column still answers 404
      const withinBounds = await listProducts(request, {
        filter: JSON.stringify({ and: [{ field: 'cost', operator: 'greaterThan', value: 30 }] }),
      })
      expect(withinBounds.status()).toBe(404)

      // AND: 101 conditions answer the same 400, word for word, whether they
      // compare a field she reads, the cost column, or a column the table lacks
      const overBoundOn = async (field: string) => {
        const conditions = [...stageExclusions(100), { field, operator: 'greaterThan', value: 30 }]
        const response = await listProducts(request, {
          filter: JSON.stringify({ and: conditions }),
        })
        await expectBoundRefusal(response, 'filter', '100')
        return response.json()
      }
      const onReadable = await overBoundOn('price')
      expect(await overBoundOn('cost')).toEqual(onReadable)
      expect(await overBoundOn('margin')).toEqual(onReadable)
    }
  )

  test(
    'API-TABLES-RECORDS-LIST-103: should hold the same bounds on the aggregate read, the records of a view and the export, refusing an over-bound filter or sort there, and an export naming more than 500 records, with 400 naming the limit',
    { tag: ['@spec', '@domain:records-api'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedAdmin }) => {
      // GIVEN: the catalogue, read by an admin, who may also export it
      await startServerWithSchema(CATALOGUE_APP)
      await seedCatalogue(executeQuery)
      await createAuthenticatedAdmin()

      // WHEN: 101 conditions are sent to the aggregate read and to a view's records
      const aggregate = await request.get('/api/tables/products/aggregate', {
        params: { aggregate: 'count', filter: filterOf(101) },
      })
      const view = await request.get('/api/tables/products/views/catalogue/records', {
        params: { filter: filterOf(101) },
      })
      const viewSort = await request.get('/api/tables/products/views/catalogue/records', {
        params: { sort: 'name,sku,stage,weight,price,stock,rating,discount,cost,id,created_at' },
      })

      // THEN: each is refused, naming its limit
      await expectBoundRefusal(aggregate, 'filter', '100')
      await expectBoundRefusal(view, 'filter', '100')
      await expectBoundRefusal(viewSort, 'sort', '10')

      // AND: an export naming 501 records is refused, naming the 500 a list holds
      const exported = await request.get('/api/tables/products/export', {
        params: { recordIds: ids(501) },
      })
      await expectBoundRefusal(exported, 'recordIds', '500')

      // AND: at the bounds each road answers: 100 conditions counted, the view's
      // active products listed, and 500 named records exported
      const counted = await request.get('/api/tables/products/aggregate', {
        params: { aggregate: 'count', filter: filterOf(100) },
      })
      expect(counted.status(), await counted.text()).toBe(200)
      await expectProducts(
        await request.get('/api/tables/products/views/catalogue/records', {
          params: { filter: filterOf(100) },
        }),
        ACTIVE_PRODUCTS
      )
      const exportedAtBound = await request.get('/api/tables/products/export', {
        params: { recordIds: ids(500) },
      })
      expect(exportedAtBound.status()).toBe(200)
      expect(await exportedAtBound.text()).toContain('Stone vase')
    }
  )

  test(
    'API-TABLES-RECORDS-LIST-104: should answer an entry of a batch read over a bound with 400 naming the limit while its sibling entry is answered, and refuse whole a batch whose query value is longer than 8192 characters',
    { tag: ['@spec', '@domain:records-api'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedUser }) => {
      // GIVEN: the catalogue
      await startServerWithSchema(CATALOGUE_APP)
      await seedCatalogue(executeQuery)
      await createAuthenticatedUser()
      const path = '/api/tables/products/records'

      // WHEN: a page batches a search over its bound beside an ordinary list
      const batch = await request.post('/api/reads', {
        data: {
          reads: [
            { key: 'search', path, query: { q: 'Oak table '.padEnd(501, '.') } },
            { key: 'active', path, query: { filter: 'stage:Active' } },
          ],
        },
      })

      // THEN: the batch is answered, the search entry with the list's own 400
      expect(batch.status(), await batch.text()).toBe(200)
      const { answers } = (await batch.json()) as {
        answers: { key: string; status: number; body: { code?: string; message?: string } }[]
      }
      const search = answers.find((answer) => answer.key === 'search')
      expect(search?.status).toBe(400)
      expect(search?.body.code).toBe('VALIDATION_ERROR')
      expect(search?.body.message).toContain('500')
      // AND: the sibling entry is answered with the active products
      const active = answers.find((answer) => answer.key === 'active')
      expect(active?.status).toBe(200)

      // AND: an entry carrying a filter of 8193 characters, more than a GET
      // could, refuses the whole batch and reads nothing
      const tooLong = await request.post('/api/reads', {
        data: {
          reads: [
            { key: 'active', path, query: { filter: 'stage:Active' } },
            { key: 'long', path, query: { filter: filterOfLength(8193) } },
          ],
        },
      })
      expect(tooLong.status()).toBe(400)
      expect(await tooLong.json()).not.toHaveProperty('answers')
      expect(await tooLong.text()).toContain('8192')
    }
  )

  eachDialect('A filter at every bound at once', (dialect) => {
    test(
      'API-TABLES-RECORDS-LIST-105: should answer a filter at every bound at once, 100 conditions with groups 3 levels deep and a list of 500 values, with exactly the records it matches on both engines',
      { tag: ['@spec', '@domain:records-api'] },
      async ({ request, startServerWithSchema, executeQuery, createAuthenticatedUser }) => {
        // GIVEN: the catalogue on this engine, in its own process (an
        // in-process worker binds one engine for its lifetime)
        await startServerWithSchema(CATALOGUE_APP, { databaseEngine: dialect, mode: 'spawn' })
        await seedCatalogue(executeQuery)
        await createAuthenticatedUser()

        // WHEN: a script asks for the active products weighing 1 to 500, the
        // stage tested 3 groups deep, with 98 more conditions beside them
        const filter = JSON.stringify({
          and: [
            {
              field: 'weight',
              operator: 'in',
              value: Array.from({ length: 500 }, (_, i) => i + 1),
            },
            activeAt(3),
            ...Array.from({ length: 98 }, () => ({ field: 'sku', operator: 'isNotNull' })),
          ],
        })
        expect(filter.length).toBeLessThanOrEqual(8192)
        const response = await listProducts(request, { filter })

        // THEN: exactly the two active products in that range, never a
        // refusal from the database
        await expectProducts(response, ['Oak table', 'Linen runner'])
      }
    )
  })

  test(
    'API-TABLES-RECORDS-LIST-106: should refuse a live subscription whose fields name more than 200 names or one name twice, or whose filter compares a value longer than 1000 characters, with 400 naming the limit before it opens, after the 404 of a table the caller may not read',
    { tag: ['@spec', '@domain:records-api'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedUser }) => {
      // GIVEN: a member who may read the catalogue but not the payroll
      await startServerWithSchema(CATALOGUE_APP)
      await seedCatalogue(executeQuery)
      await createAuthenticatedUser()

      // WHEN: she subscribes to the payroll with 201 field names
      const payroll = await request.get('/api/tables/payroll/subscribe/sse', {
        params: { fields: columnNames(201) },
      })

      // THEN: the payroll answers its 404 first, as for any subscription to it
      expect(payroll.status()).toBe(404)

      // WHEN: she subscribes to the products with 201 names, the name twice, and a pasted value
      const tooManyNames = await subscribeToProducts(request, { fields: columnNames(201) })
      const repeated = await subscribeToProducts(request, { fields: 'name,sku,name' })
      const longValue = await subscribeToProducts(request, {
        filter: `name:contains:${pasted(1001)}`,
      })

      // THEN: each is refused before any stream opens, naming its limit
      await expectBoundRefusal(tooManyNames, 'fields', '200')
      await expectBoundRefusal(repeated, 'fields', 'name')
      await expectBoundRefusal(longValue, 'filter', '1000')

      // AND: 200 different names and a value of 1000 characters open the subscription
      const atBoundNames = await subscribeToProducts(request, {
        fields: `name,sku,${columnNames(198)}`,
      })
      expect(atBoundNames.status(), await atBoundNames.text()).toBe(200)
      const atBoundValue = await subscribeToProducts(request, {
        filter: `name:contains:${pasted(1000)}`,
      })
      expect(atBoundValue.status(), await atBoundValue.text()).toBe(200)
    }
  )

  test(
    'API-TABLES-RECORDS-LIST-107: should refuse labels of more than 200 pairs, or an expand, labels or dayField text longer than 8192 characters, with 400 naming the limit, and answer 200 label pairs',
    { tag: ['@spec', '@domain:records-api'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedUser }) => {
      // GIVEN: the catalogue
      await startServerWithSchema(CATALOGUE_APP)
      await seedCatalogue(executeQuery)
      await createAuthenticatedUser()

      // WHEN: a script asks 201 label pairs
      const tooManyPairs = await listProducts(request, { labels: labelPairs(201) })

      // THEN: it is refused, naming the 200 pairs a request may ask
      await expectBoundRefusal(tooManyPairs, 'labels', '200')

      // WHEN: it sends an expand, a labels and a dayField text one character past 8192
      const longExpand = await listProducts(request, {
        expand: 'supplier,'.repeat(910).padEnd(8193, ','),
      })
      const longLabels = await listProducts(request, { labels: `supplier:${'n'.repeat(8193 - 9)}` })
      const longDayField = await listProducts(request, {
        dayField: 'delivery_date'.padEnd(8193, '_'),
        days: '2026-12-01/2026-12-07',
      })

      // THEN: each is refused, naming the parameter and the 8192 characters
      await expectBoundRefusal(longExpand, 'expand', '8192')
      await expectBoundRefusal(longLabels, 'labels', '8192')
      await expectBoundRefusal(longDayField, 'dayField', '8192')

      // AND: 200 label pairs are answered; the pairs naming no link are ignored
      await expectProducts(await listProducts(request, { labels: labelPairs(200) }), EVERY_PRODUCT)
    }
  )

  test(
    'API-TABLES-RECORDS-LIST-108: should stop the text typed or pasted into a page search box at 500 characters, the term the list accepts, so the box never sends a search the list refuses',
    { tag: ['@spec', '@domain:records-api'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedUser }) => {
      // GIVEN: a catalogue page with a search box over its product table, read by a member
      await startServerWithSchema(CATALOGUE_PAGE_APP)
      await seedCatalogue(executeQuery)
      await createAuthenticatedUser()
      await page.goto('/catalogue')
      const box = page.getByRole('searchbox', { name: 'Search products' })
      await expect(page.getByText('Oak table')).toBeVisible()

      // WHEN: she pastes a 501-character description into the box
      await box.focus()
      await page.keyboard.insertText(paragraph(501))

      // THEN: the box holds its first 500 characters
      await expect(box).toHaveValue(paragraph(500))

      // AND: the box still searches: an ordinary term finds its product
      await box.fill('oak')
      await expect(page.getByText('Oak table')).toBeVisible()
      await expect(page.getByText('Stone vase')).toHaveCount(0)
    }
  )

  test(
    'API-TABLES-RECORDS-LIST-109: should refuse a filterByFormula comparing a value longer than 1000 characters with 400 naming the limit, as a filter does, and answer a value of 1000 characters',
    { tag: ['@spec', '@domain:records-api'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedUser }) => {
      // GIVEN: the catalogue
      await startServerWithSchema(CATALOGUE_APP)
      await seedCatalogue(executeQuery)
      await createAuthenticatedUser()

      // WHEN: a formula leaves out a product named by a pasted 1001-character text
      const refused = await listProducts(request, { filterByFormula: formula(1001) })

      // THEN: it is refused, naming the 1000 characters a compared value holds
      await expectBoundRefusal(refused, 'filterByFormula', '1000')

      // AND: a value of exactly 1000 characters is answered, every product kept
      await expectProducts(
        await listProducts(request, { filterByFormula: formula(1000) }),
        EVERY_PRODUCT
      )
    }
  )

  test(
    'API-TABLES-RECORDS-LIST-110: should open a page whose address carries a search term longer than 500 characters with its search box holding the first 500, the term the list accepts',
    { tag: ['@spec', '@domain:records-api'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedUser }) => {
      // GIVEN: the catalogue page, its search box mirrored in the address, read by a member
      await startServerWithSchema(CATALOGUE_PAGE_APP)
      await seedCatalogue(executeQuery)
      await createAuthenticatedUser()

      // WHEN: she opens a shared address carrying a 501-character term
      await page.goto(`/catalogue?catalogue-grid.q=${encodeURIComponent(paragraph(501))}`)

      // THEN: the box holds the first 500 characters
      const box = page.getByRole('searchbox', { name: 'Search products' })
      await expect(box).toHaveValue(paragraph(500))

      // AND: an ordinary term typed over it still finds its product
      await box.fill('oak')
      await expect(page.getByText('Oak table')).toBeVisible()
      await expect(page.getByText('Stone vase')).toHaveCount(0)
    }
  )

  // ==========================================================================
  // REGRESSION TEST (@regression)
  // Two boots: the catalogue (the member's steps first, the admin's export last), then its page.
  // The page's search box comes last, on its own boot.
  // ==========================================================================
  test(
    'API-TABLES-RECORDS-LIST-BOUNDS-REGRESSION: developer script learns the limits of a list request from the refusals and stays within them',
    { tag: ['@regression', '@domain:records-api'] },
    async ({
      request,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedUser,
      createAuthenticatedAdmin,
      page,
    }) => {
      await test.step('Setup: a member reads a catalogue of five products', async () => {
        await startServerWithSchema(CATALOGUE_APP)
        await seedCatalogue(executeQuery)
        await createAuthenticatedUser()
      })

      await test.step('API-TABLES-RECORDS-LIST-092: 101 conditions refused, 100 answered', async () => {
        await expectBoundRefusal(
          await listProducts(request, { filter: filterOf(101) }),
          'filter',
          '100'
        )
        await expectBoundRefusal(
          await listProducts(request, { filter: filterOf(101), deleted: 'true' }),
          'filter',
          '100'
        )
        await expectProducts(await listProducts(request, { filter: filterOf(100) }), EVERY_PRODUCT)
      })

      await test.step('API-TABLES-RECORDS-LIST-093: 4 group levels refused, 3 answered', async () => {
        await expectBoundRefusal(await listProducts(request, { filter: nested(4) }), 'filter', '3')
        await expectProducts(await listProducts(request, { filter: nested(3) }), ACTIVE_PRODUCTS)
      })

      await test.step('API-TABLES-RECORDS-LIST-094: 501 list values refused, 500 answered', async () => {
        await expectBoundRefusal(
          await listProducts(request, { filter: inList(501) }),
          'filter',
          '500'
        )
        await expectProducts(await listProducts(request, { filter: inList(500) }), [
          'Oak table',
          'Linen runner',
          'Wool throw',
        ])
      })

      await test.step('API-TABLES-RECORDS-LIST-095: a 1001-character value refused', async () => {
        await expectBoundRefusal(
          await listProducts(request, { filter: `name:${pasted(1001)}` }),
          'filter',
          '1000'
        )
        await expectProducts(await listProducts(request, { filter: `name:${pasted(1000)}` }), [])
      })

      await test.step('API-TABLES-RECORDS-LIST-096: 8193 characters refused, 8192 answered', async () => {
        await expectBoundRefusal(
          await listProducts(request, { filter: filterOfLength(8193) }),
          'filter',
          '8192'
        )
        await expectProducts(
          await listProducts(request, { filter: filterOfLength(8192) }),
          EVERY_PRODUCT
        )
      })

      await test.step('API-TABLES-RECORDS-LIST-097: 11 sort fields or a repeat refused', async () => {
        await expectBoundRefusal(
          await listProducts(request, {
            sort: 'stage,price,name,sku,weight,stock,rating,discount,created_at,id,updated_at',
          }),
          'sort',
          '10'
        )
        await expectBoundRefusal(
          await listProducts(request, { sort: 'price:desc,name:asc,price:asc' }),
          'sort',
          'price'
        )
      })

      await test.step('API-TABLES-RECORDS-LIST-098: 4 groupBy levels or a repeat refused', async () => {
        await expectBoundRefusal(
          await listProducts(request, { groupBy: 'stage,rating,weight,sku' }),
          'groupBy',
          '3'
        )
        await expectBoundRefusal(
          await listProducts(request, { groupBy: 'stage,stage' }),
          'groupBy',
          'stage'
        )
        expect((await listProducts(request, { groupBy: 'stage,rating,weight' })).status()).toBe(200)
      })

      await test.step('API-TABLES-RECORDS-LIST-099: 201 field names or a repeat refused', async () => {
        await expectBoundRefusal(
          await listProducts(request, { fields: columnNames(201) }),
          'fields',
          '200'
        )
        await expectBoundRefusal(
          await listProducts(request, { fields: 'name,sku,name' }),
          'fields',
          'name'
        )
        await expectProducts(
          await listProducts(request, { fields: `name,sku,${columnNames(198)}` }),
          EVERY_PRODUCT
        )
      })

      await test.step('API-TABLES-RECORDS-LIST-100: a 501-character search refused', async () => {
        await expectBoundRefusal(await listProducts(request, { q: paragraph(501) }), 'q', '500')
        await expectProducts(await listProducts(request, { q: 'oak' }), ['Oak table'])
      })

      await test.step('API-TABLES-RECORDS-LIST-101: 21 aggregate figures refused, 20 answered', async () => {
        const numbers = ['weight', 'price', 'stock', 'rating', 'discount']
        const summary = { sum: numbers, avg: numbers, min: numbers, max: numbers }
        await expectBoundRefusal(
          await listProducts(request, { aggregate: JSON.stringify({ count: true, ...summary }) }),
          'aggregate',
          '20'
        )
        expect((await listProducts(request, { aggregate: JSON.stringify(summary) })).status()).toBe(
          200
        )
      })

      await test.step('API-TABLES-RECORDS-LIST-109: a formula value over 1000 characters refused', async () => {
        await expectBoundRefusal(
          await listProducts(request, { filterByFormula: formula(1001) }),
          'filterByFormula',
          '1000'
        )
        await expectProducts(
          await listProducts(request, { filterByFormula: formula(1000) }),
          EVERY_PRODUCT
        )
      })

      await test.step('API-TABLES-RECORDS-LIST-102: the 404s stand, the 400 names no field', async () => {
        const payroll = await request.get('/api/tables/payroll/records', {
          params: { filter: filterOf(101) },
        })
        expect(payroll.status()).toBe(404)
        const onCost = await listProducts(request, {
          filter: JSON.stringify({ and: [{ field: 'cost', operator: 'greaterThan', value: 30 }] }),
        })
        expect(onCost.status()).toBe(404)
        const overBoundOn = async (field: string) =>
          (
            await listProducts(request, {
              filter: JSON.stringify({
                and: [...stageExclusions(100), { field, operator: 'greaterThan', value: 30 }],
              }),
            })
          ).json()
        expect(await overBoundOn('cost')).toEqual(await overBoundOn('price'))
      })

      await test.step('API-TABLES-RECORDS-LIST-104: a batch entry over a bound answers 400', async () => {
        const path = '/api/tables/products/records'
        const batch = await request.post('/api/reads', {
          data: {
            reads: [
              { key: 'search', path, query: { q: paragraph(501) } },
              { key: 'active', path, query: { filter: 'stage:Active' } },
            ],
          },
        })
        expect(batch.status()).toBe(200)
        const { answers } = (await batch.json()) as { answers: { key: string; status: number }[] }
        expect(answers.find((answer) => answer.key === 'search')?.status).toBe(400)
        expect(answers.find((answer) => answer.key === 'active')?.status).toBe(200)
        const tooLong = await request.post('/api/reads', {
          data: { reads: [{ key: 'long', path, query: { filter: filterOfLength(8193) } }] },
        })
        expect(tooLong.status()).toBe(400)
      })

      await test.step('API-TABLES-RECORDS-LIST-105: every bound at once answers its rows', async () => {
        const filter = JSON.stringify({
          and: [
            { field: 'weight', operator: 'in', value: weights(500) },
            activeAt(3),
            ...Array.from({ length: 98 }, () => ({ field: 'sku', operator: 'isNotNull' })),
          ],
        })
        await expectProducts(await listProducts(request, { filter }), ['Oak table', 'Linen runner'])
      })

      await test.step('API-TABLES-RECORDS-LIST-106: a subscription over its bounds refused before it opens', async () => {
        expect(
          (
            await request.get('/api/tables/payroll/subscribe/sse', {
              params: { fields: columnNames(201) },
            })
          ).status()
        ).toBe(404)
        await expectBoundRefusal(
          await subscribeToProducts(request, { fields: columnNames(201) }),
          'fields',
          '200'
        )
        await expectBoundRefusal(
          await subscribeToProducts(request, { filter: `name:contains:${pasted(1001)}` }),
          'filter',
          '1000'
        )
        expect(
          (await subscribeToProducts(request, { filter: `name:contains:${pasted(1000)}` })).status()
        ).toBe(200)
      })

      await test.step('API-TABLES-RECORDS-LIST-107: 201 label pairs or an 8193-character expand refused', async () => {
        await expectBoundRefusal(
          await listProducts(request, { labels: labelPairs(201) }),
          'labels',
          '200'
        )
        await expectBoundRefusal(
          await listProducts(request, { expand: 'supplier,'.repeat(910).padEnd(8193, ',') }),
          'expand',
          '8192'
        )
        await expectProducts(
          await listProducts(request, { labels: labelPairs(200) }),
          EVERY_PRODUCT
        )
      })

      await test.step('API-TABLES-RECORDS-LIST-103: aggregate, view and export hold the bounds', async () => {
        await createAuthenticatedAdmin()
        await expectBoundRefusal(
          await request.get('/api/tables/products/aggregate', {
            params: { aggregate: 'count', filter: filterOf(101) },
          }),
          'filter',
          '100'
        )
        await expectBoundRefusal(
          await request.get('/api/tables/products/views/catalogue/records', {
            params: { filter: filterOf(101) },
          }),
          'filter',
          '100'
        )
        await expectBoundRefusal(
          await request.get('/api/tables/products/export', { params: { recordIds: ids(501) } }),
          'recordIds',
          '500'
        )
        expect(
          (
            await request.get('/api/tables/products/export', { params: { recordIds: ids(500) } })
          ).status()
        ).toBe(200)
      })

      await test.step('API-TABLES-RECORDS-LIST-108 + API-TABLES-RECORDS-LIST-110: a page search box stops at 500 characters', async () => {
        await startServerWithSchema(CATALOGUE_PAGE_APP, { freshDatabase: true })
        await seedCatalogue(executeQuery)
        await createAuthenticatedUser()
        await page.goto(`/catalogue?catalogue-grid.q=${encodeURIComponent(paragraph(501))}`)
        const box = page.getByRole('searchbox', { name: 'Search products' })
        await expect(box).toHaveValue(paragraph(500))
        await box.fill('')
        await box.focus()
        await page.keyboard.insertText(paragraph(501))
        await expect(box).toHaveValue(paragraph(500))
        await box.fill('oak')
        await expect(page.getByText('Oak table')).toBeVisible()
        await expect(page.getByText('Stone vase')).toHaveCount(0)
      })
    }
  )
})
