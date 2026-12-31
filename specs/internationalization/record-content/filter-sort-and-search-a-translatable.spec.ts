/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import {
  captureCliCommand,
  cleanupTempConfigFile,
  createTempConfigFile,
} from '@/specs/fixtures/cli'
import type { ServerFixtures } from '@/specs/fixtures/types'
import type { APIRequestContext } from '@playwright/test'

/**
 * E2E specs for filtering, sorting, searching and indexing a translatable
 * field, with the MVP's limits: filter and sort follow the default language.
 *
 * Source story: docs/user-stories/as-developer/internationalization/record-content.md
 *   → US-I18N-RECORD-CONTENT-008, including the refusals that state the MVP's
 *     other limit: a formula, rollup or row-level condition cannot read a
 *     translatable field (asserted through `sovrium validate`, beside a
 *     control config that validates)
 * Schema: src/domain/models/app/tables/fields/field-types/text/single-line-text-field.ts
 *         (`TranslatableOptionSchema`)
 *
 * Named after its story, as the story-to-spec mapping expects. Its query criteria need a
 * catalogue whose English and French orders DISAGREE, which the read file's does not.
 *
 * The rows are seeded with their French key FIRST. A filter, sort or search over the raw
 * text would see French first and fail, rather than pass on text that happens to contain
 * both.
 */

test.use({ serverMode: 'inprocess' })

/** English and French, English first: the app's two languages. */
const EN_FR = {
  default: 'en',
  supported: [
    { code: 'en', locale: 'en-GB', label: 'English' },
    { code: 'fr', locale: 'fr-FR', label: 'Français' },
  ],
} as const

/** A field of the catalogue, loosely typed so a spec can add any option. */
type FieldConfig = Readonly<Record<string, unknown>>

/** A clothing shop's catalogue: a SKU, a name and a description, in English and French. */
const catalogueConfig = (
  name: FieldConfig,
  options: { readonly languages?: unknown; readonly extraFields?: readonly FieldConfig[] } = {}
): string =>
  JSON.stringify({
    name: 'atelier-lin',
    ...(options.languages === null ? {} : { languages: options.languages ?? EN_FR }),
    tables: [
      {
        id: 1,
        name: 'products',
        fields: [
          { id: 1, name: 'sku', type: 'single-line-text', required: true },
          name,
          ...(options.extraFields ?? []),
        ],
        permissions: { read: 'all' },
      },
    ],
  })

/** The product name, translatable. */
const TRANSLATABLE_NAME = {
  id: 2,
  name: 'name',
  type: 'single-line-text',
  required: true,
  translatable: true,
} as const

/** `sovrium validate` on a config, with its stdout and stderr joined. */
async function validateConfig(
  config: string
): Promise<{ exitCode: number | null; output: string }> {
  const path = await createTempConfigFile(config, 'json')
  try {
    const run = await captureCliCommand('validate', [path])
    return { exitCode: run.exitCode, output: `${run.stdout}\n${run.stderr}` }
  } finally {
    await cleanupTempConfigFile(path)
  }
}

/**
 * Validate `accepted` and `refused`, and assert the first passes while the
 * second fails with every pattern of `names` in its report.
 */
async function expectRefusedBeside(
  accepted: string,
  refused: string,
  names: readonly RegExp[]
): Promise<void> {
  const control = await validateConfig(accepted)
  expect(control.exitCode, `control config should validate:\n${control.output}`).toBe(0)
  const run = await validateConfig(refused)
  expect(run.exitCode, `refused config validated:\n${run.output}`).not.toBe(0)
  for (const name of names) expect(run.output).toMatch(name)
}

/** Boot the catalogue with a translatable name and description. */
/** Atelier Lin's catalogue, with a translatable name. */
const catalogueApp = {
  name: 'atelier-lin-queries',
  languages: {
    default: 'en',
    supported: [
      { code: 'en', locale: 'en-GB', label: 'English' },
      { code: 'fr', locale: 'fr-FR', label: 'Français' },
    ],
  },
  tables: [
    {
      id: 1,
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
      ],
      permissions: { read: 'all' as const },
    },
  ],
}

/**
 * The same catalogue with two saved views: one filtered on the shirt's English
 * name, one on its French name.
 */
const catalogueWithViewsApp = {
  ...catalogueApp,
  name: 'atelier-lin-saved-views',
  tables: [
    {
      ...catalogueApp.tables[0]!,
      views: [
        {
          id: 'linen_shirt',
          name: 'Linen shirt',
          filters: { field: 'name', operator: 'equals', value: 'Linen shirt' },
        },
        {
          id: 'chemise',
          name: 'Chemise',
          filters: { field: 'name', operator: 'equals', value: 'Chemise en lin' },
        },
      ],
    },
  ],
}

/**
 * Two products whose orders disagree: in English the apron comes first
 * ("Linen apron" < "Linen shirt"); in French the shirt does ("Chemise en lin"
 * < "Tablier en lin").
 */
const SEED_CATALOGUE = `INSERT INTO products (sku, name) VALUES
  ('LIN-001', '{"fr":"Chemise en lin","en":"Linen shirt"}'),
  ('LIN-002', '{"fr":"Tablier en lin","en":"Linen apron"}')`

type Boot = ServerFixtures['startServerWithSchema']
type Query = ServerFixtures['executeQuery']

/** One listed product. */
type Listed = { readonly fields: Readonly<Record<string, unknown>> }

/** The products listed at `query`, in the order returned. */
async function listed(request: APIRequestContext, query: string): Promise<readonly Listed[]> {
  const response = await request.get(`/api/tables/products/records${query}`)
  expect(response.status(), await response.text()).toBe(200)
  return ((await response.json()) as { records: Listed[] }).records
}

/** The SKUs listed at `query`, in order. */
const skus = async (request: APIRequestContext, query: string): Promise<readonly string[]> =>
  (await listed(request, query)).map((record) => String(record.fields.sku))

/** A filter query string for one condition on `name`. */
const nameFilter = (operator: string, value: string): string =>
  `filter=${encodeURIComponent(JSON.stringify({ and: [{ field: 'name', operator, value }] }))}`

/** Boot the catalogue and seed it. */
async function bootCatalogue(startServerWithSchema: Boot, executeQuery: Query): Promise<void> {
  await startServerWithSchema(catalogueApp)
  await executeQuery(SEED_CATALOGUE)
}

/** API-I18N-RECORD-CONTENT-017: a filter matches the default-language value. */
async function expectFilterOnDefaultLanguage(request: APIRequestContext): Promise<void> {
  // WHEN: a French reader filters on the English name
  // THEN: the shirt is found
  expect(await skus(request, `?lang=fr&${nameFilter('equals', 'Linen shirt')}`)).toEqual([
    'LIN-001',
  ])

  // WHEN: the same reader filters on the French name
  // THEN: nothing matches — filters follow the default language in this version
  expect(await skus(request, `?lang=fr&${nameFilter('equals', 'Chemise en lin')}`)).toEqual([])

  // AND: a prefix filter reads the English value too
  expect(await skus(request, `?lang=fr&${nameFilter('startsWith', 'Linen a')}`)).toEqual([
    'LIN-002',
  ])
}

/** API-I18N-RECORD-CONTENT-018: a sort orders by the default-language value. */
async function expectSortOnDefaultLanguage(request: APIRequestContext): Promise<void> {
  // WHEN: a French reader sorts by name ascending, then descending
  const ascending = await listed(request, '?lang=fr&sort=name:asc')
  const descending = await skus(request, '?lang=fr&sort=name:desc')

  // THEN: the order is the English one — the apron before the shirt
  expect(ascending.map((record) => record.fields.sku)).toEqual(['LIN-002', 'LIN-001'])
  expect(descending).toEqual(['LIN-001', 'LIN-002'])

  // AND: the names still read in French
  expect(ascending.map((record) => record.fields.name)).toEqual([
    'Tablier en lin',
    'Chemise en lin',
  ])
}

/** API-I18N-RECORD-CONTENT-019: a search finds a record by a word of any language. */
async function expectSearchAcrossLanguages(request: APIRequestContext): Promise<void> {
  // WHEN: an English reader searches a French word, and a French reader an English one
  const byFrench = await listed(request, '?lang=en&q=Tablier')
  const byEnglish = await listed(request, '?lang=fr&q=shirt')

  // THEN: each finds its product, and reads it in its own language
  expect(byFrench.map((record) => [record.fields.sku, record.fields.name])).toEqual([
    ['LIN-002', 'Linen apron'],
  ])
  expect(byEnglish.map((record) => [record.fields.sku, record.fields.name])).toEqual([
    ['LIN-001', 'Chemise en lin'],
  ])

  // AND: a language code is not a word of the content
  expect(await skus(request, '?q=%22fr%22')).toEqual([])
}

/** The SKUs and names a saved view lists, read through `path`. */
async function viewed(
  request: APIRequestContext,
  path: string
): Promise<ReadonlyArray<readonly [unknown, unknown]>> {
  const response = await request.get(path)
  expect(response.status(), await response.text()).toBe(200)
  return ((await response.json()) as { records: Listed[] }).records.map(
    (record) => [record.fields.sku, record.fields.name] as const
  )
}

/** API-I18N-RECORD-CONTENT-021: a saved view's filter on a translatable field reads the default language. */
async function expectSavedViewFiltersOnDefaultLanguage(request: APIRequestContext): Promise<void> {
  // WHEN: a French reader opens the view filtered on the English name, on the view route
  // THEN: the shirt is listed, in French
  expect(await viewed(request, '/api/tables/products/views/linen_shirt/records?lang=fr')).toEqual([
    ['LIN-001', 'Chemise en lin'],
  ])

  // WHEN: she reads the same view through the records list
  // THEN: the same shirt, the same way
  expect(await viewed(request, '/api/tables/products/records?view=linen_shirt&lang=fr')).toEqual([
    ['LIN-001', 'Chemise en lin'],
  ])

  // WHEN: she opens the view filtered on the French name, by either road
  // THEN: nothing matches — a saved filter follows the default language as a query filter does
  expect(await viewed(request, '/api/tables/products/views/chemise/records?lang=fr')).toEqual([])
  expect(await viewed(request, '/api/tables/products/records?view=chemise&lang=fr')).toEqual([])
}

/**
 * API-I18N-RECORD-CONTENT-022: on SQLite, filter, sort and search a
 * translatable field as on PostgreSQL. The same catalogue, seeded the same way
 * on the zero-config default engine.
 */
async function expectQueriesOnSqlite(
  startServerWithSchema: Boot,
  executeQuery: Query,
  request: APIRequestContext
): Promise<void> {
  // GIVEN: the catalogue on SQLite, the engine every new project starts on
  await startServerWithSchema(catalogueApp, { mode: 'spawn', databaseEngine: 'sqlite' })
  await executeQuery(SEED_CATALOGUE)

  // THEN: a filter matches the English name only, a sort follows the English order,
  // and a search finds a product by a word of either language
  await expectFilterOnDefaultLanguage(request)
  await expectSortOnDefaultLanguage(request)
  await expectSearchAcrossLanguages(request)
}

/** APP-I18N-RECORD-CONTENT-018: a translatable field a view reads gets one index per language. */
async function expectIndexPerLanguage(executeQuery: Query): Promise<void> {
  // WHEN: the indexes of the products table are read from PostgreSQL's catalogue
  const indexes = await executeQuery(
    `SELECT indexdef FROM pg_indexes WHERE tablename = 'products' ORDER BY indexname`
  )
  const definitions = (indexes.rows as Array<{ indexdef: string }>).map((row) => row.indexdef)

  // THEN: one expression index reads the English value, one the French value
  expect(definitions.some((definition) => /name\s*->>\s*'en'/.test(definition))).toBe(true)
  expect(definitions.some((definition) => /name\s*->>\s*'fr'/.test(definition))).toBe(true)
}

/** A catalogue whose products belong to collections, for the formula and rollup refusals. */
const collectionsConfig = (productExtra: FieldConfig, collectionExtra?: FieldConfig): string =>
  JSON.stringify({
    name: 'atelier-lin',
    languages: EN_FR,
    tables: [
      {
        id: 1,
        name: 'collections',
        fields: [
          { id: 1, name: 'title', type: 'single-line-text', required: true, translatable: true },
          {
            id: 3,
            name: 'products',
            type: 'relationship',
            relatedTable: 'products',
            relationType: 'one-to-many',
            reciprocalField: 'collection',
          },
          ...(collectionExtra ? [collectionExtra] : []),
        ],
        permissions: { read: 'all' },
      },
      {
        id: 2,
        name: 'products',
        fields: [
          { id: 1, name: 'sku', type: 'single-line-text', required: true },
          { id: 2, name: 'name', type: 'single-line-text', required: true, translatable: true },
          {
            id: 3,
            name: 'collection',
            type: 'relationship',
            relatedTable: 'collections',
            relationType: 'many-to-one',
          },
          productExtra,
        ],
        permissions: { read: 'all' },
      },
    ],
  })

/** APP-I18N-RECORD-CONTENT-019: a formula cannot read a translatable field. */
async function expectFormulaRefused(): Promise<void> {
  await expectRefusedBeside(
    collectionsConfig({
      id: 4,
      name: 'label',
      type: 'formula',
      formula: "CONCAT(sku, ' - ', 'catalogue')",
    }),
    collectionsConfig({
      id: 4,
      name: 'label',
      type: 'formula',
      formula: "CONCAT(sku, ' - ', name)",
    }),
    [/"label"/, /"name"/, /translatable/]
  )
}

/** A collection's rollup of one field of its products. */
const productRollup = (relatedField: string): FieldConfig => ({
  id: 2,
  name: 'product_names',
  type: 'rollup',
  relationshipField: 'products',
  relatedField,
  aggregation: 'ARRAYUNIQUE',
})

/** APP-I18N-RECORD-CONTENT-020: a rollup cannot read a translatable field of a related table. */
async function expectRollupRefused(): Promise<void> {
  await expectRefusedBeside(
    collectionsConfig({ id: 4, name: 'note', type: 'long-text' }, productRollup('sku')),
    collectionsConfig({ id: 4, name: 'note', type: 'long-text' }, productRollup('name')),
    [/"product_names"/, /"name"/, /translatable/]
  )
}

/** The catalogue with a row-level read rule matching on `field`. */
const catalogueWithReadRule = (field: string): string => {
  const config = JSON.parse(catalogueConfig({ ...TRANSLATABLE_NAME })) as {
    tables: Array<Record<string, unknown>>
    auth?: unknown
  }
  config.auth = { strategies: [{ type: 'emailAndPassword' }] }
  config.tables[0]!.rowLevelPermissions = {
    read: { when: { field, operator: 'eq', value: 'LIN-001' } },
  }
  return JSON.stringify(config)
}

/** APP-I18N-RECORD-CONTENT-021: a row-level condition cannot name a translatable field. */
async function expectRowConditionRefused(): Promise<void> {
  await expectRefusedBeside(catalogueWithReadRule('sku'), catalogueWithReadRule('name'), [
    /"products"/,
    /"name"/,
    /translatable/,
  ])
}

test.describe('US-I18N-RECORD-CONTENT-008: Filter, sort and search a translatable field', () => {
  test(
    'API-I18N-RECORD-CONTENT-017: a filter on a translatable field matches its default-language value, whatever the active language',
    { tag: ['@spec', '@domain:internationalization'] },
    async ({ startServerWithSchema, executeQuery, request }) => {
      // GIVEN: a shirt and an apron named in English and French
      await bootCatalogue(startServerWithSchema, executeQuery)
      // WHEN: a French reader filters on the English name, then the French one
      // THEN: the English filter finds the shirt, the French one nothing
      await expectFilterOnDefaultLanguage(request)
    }
  )

  test(
    'API-I18N-RECORD-CONTENT-018: a sort on a translatable field orders records by their default-language value, whatever the active language',
    { tag: ['@spec', '@domain:internationalization'] },
    async ({ startServerWithSchema, executeQuery, request }) => {
      // GIVEN: products whose English and French orders disagree
      await bootCatalogue(startServerWithSchema, executeQuery)
      // WHEN: a French reader sorts by name
      // THEN: the order is the English one, the names French
      await expectSortOnDefaultLanguage(request)
    }
  )

  test(
    'API-I18N-RECORD-CONTENT-019: a search with q finds a record by a word of any of its languages',
    { tag: ['@spec', '@domain:internationalization'] },
    async ({ startServerWithSchema, executeQuery, request }) => {
      // GIVEN: the bilingual catalogue
      await bootCatalogue(startServerWithSchema, executeQuery)
      // WHEN: an English reader searches Tablier, a French reader searches shirt
      // THEN: each finds the product and reads it in their language
      await expectSearchAcrossLanguages(request)
    }
  )

  // RED until the engine derives a per-language index for a translatable field a view
  // reads
  test.fixme(
    'APP-I18N-RECORD-CONTENT-018: a translatable field a view filters on gets one derived index per declared language on PostgreSQL',
    { tag: ['@spec', '@domain:internationalization'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: a catalogue whose saved views filter on the translatable name
      await startServerWithSchema(catalogueWithViewsApp)
      // WHEN: its indexes are read
      // THEN: one reads the English value and one the French value
      await expectIndexPerLanguage(executeQuery)
    }
  )

  test(
    'APP-I18N-RECORD-CONTENT-019: a formula naming a translatable field is refused, naming the formula and the field',
    { tag: ['@spec', '@domain:internationalization'] },
    async () => {
      // GIVEN: a formula over the SKU alone, then the same formula reading the translatable name
      // WHEN: each config is validated
      // THEN: the first validates and the second is refused, naming label and name
      await expectFormulaRefused()
    }
  )

  test(
    'APP-I18N-RECORD-CONTENT-020: a rollup reading a translatable field of a related table is refused, naming the rollup and the field',
    { tag: ['@spec', '@domain:internationalization'] },
    async () => {
      // GIVEN: a collection rolling up its products' SKUs, then their translatable names
      // WHEN: each config is validated
      // THEN: the first validates and the second is refused, naming product_names and name
      await expectRollupRefused()
    }
  )

  test(
    'APP-I18N-RECORD-CONTENT-021: a row-level permission condition naming a translatable field is refused, naming the table and the field',
    { tag: ['@spec', '@domain:internationalization'] },
    async () => {
      // GIVEN: a read rule matching on the SKU, then the same rule matching on the translatable name
      // WHEN: each config is validated
      // THEN: the first validates and the second is refused, naming products and name
      await expectRowConditionRefused()
    }
  )

  test(
    'API-I18N-RECORD-CONTENT-021: a saved view’s filter on a translatable field matches its default-language value, on the view’s records route and on the records list read through the view',
    { tag: ['@spec', '@domain:internationalization'] },
    async ({ startServerWithSchema, executeQuery, request }) => {
      // GIVEN: two saved views, one filtered on the shirt's English name, one on its French name
      await startServerWithSchema(catalogueWithViewsApp)
      await executeQuery(SEED_CATALOGUE)
      // WHEN: a French reader opens each, by the view route and by ?view=
      // THEN: the English filter lists the shirt in French, the French filter nothing
      await expectSavedViewFiltersOnDefaultLanguage(request)
    }
  )

  test(
    'API-I18N-RECORD-CONTENT-022: on SQLite, a filter and a sort on a translatable field follow its default-language value and a search finds a record by a word of any language, as on PostgreSQL',
    { tag: ['@spec', '@domain:internationalization'] },
    async ({ startServerWithSchema, executeQuery, request }) => {
      // GIVEN: the bilingual catalogue on SQLite
      // WHEN: a French reader filters, sorts and searches it
      // THEN: filter and sort follow English, search reads both languages
      await expectQueriesOnSqlite(startServerWithSchema, executeQuery, request)
    }
  )
})

test.describe('US-I18N-RECORD-CONTENT-008: Filter, sort and search — regression', () => {
  test(
    'API-I18N-RECORD-CONTENT-QUERY-REGRESSION: a bilingual catalogue is filtered and sorted on English, and searched in both',
    { tag: ['@regression', '@domain:internationalization'] },
    async ({ startServerWithSchema, executeQuery, request }) => {
      // GIVEN: one boot of the seeded catalogue serves every step
      await bootCatalogue(startServerWithSchema, executeQuery)

      await test.step('APP-I18N-RECORD-CONTENT-019: a formula over a translatable field is refused', async () => {
        await expectFormulaRefused()
      })

      await test.step('APP-I18N-RECORD-CONTENT-020: a rollup over a translatable field is refused', async () => {
        await expectRollupRefused()
      })

      await test.step('APP-I18N-RECORD-CONTENT-021: a row condition on a translatable field is refused', async () => {
        await expectRowConditionRefused()
      })

      await test.step('API-I18N-RECORD-CONTENT-017: filters follow the default language', async () => {
        await expectFilterOnDefaultLanguage(request)
      })

      await test.step('API-I18N-RECORD-CONTENT-018: sorts follow the default language', async () => {
        await expectSortOnDefaultLanguage(request)
      })

      await test.step('API-I18N-RECORD-CONTENT-019: search looks in every language', async () => {
        await expectSearchAcrossLanguages(request)
      })

      // Reboots the catalogue with two saved views, on PostgreSQL still.
      await test.step('API-I18N-RECORD-CONTENT-021: a saved view filters on the default language', async () => {
        await startServerWithSchema(catalogueWithViewsApp, { freshDatabase: true })
        await executeQuery(SEED_CATALOGUE)
        await expectSavedViewFiltersOnDefaultLanguage(request)
      })

      // Last: it reboots the catalogue on SQLite, in a spawned server.
      await test.step('API-I18N-RECORD-CONTENT-022: filter, sort and search on SQLite', async () => {
        await expectQueriesOnSqlite(startServerWithSchema, executeQuery, request)
      })
    }
  )
})
