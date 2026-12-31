/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import { getLatestRunByName, respondWithStepOutput } from '@/specs/fixtures/automations'
import {
  captureCliCommand,
  cleanupTempConfigFile,
  createTempConfigFile,
} from '@/specs/fixtures/cli'
import type { AiTestHelper } from '@/specs/fixtures/ai'
import type { MockServer } from '@/specs/fixtures/mock-server'
import type { ServerFixtures } from '@/specs/fixtures/types'
import type { APIRequestContext } from '@playwright/test'

/**
 * E2E Tests for translating records with an AI step
 *
 * User Story: US-I18N-RECORD-CONTENT-011
 * Source: src/domain/models/app/automations/actions/ai/translate.ts,
 *         src/domain/models/app/languages/translation-settings.ts
 *
 * The `ai` step with the `translate` operator fills a record's other languages
 * from its default one, following `languages.translation`, reusing what it
 * wrote while nothing changed, and keeping what a person wrote. The provider is
 * the suite's mock AI server; each source sentence is seeded with its answer.
 */

test.use({ serverMode: 'inprocess' })

type Query = ServerFixtures['executeQuery']

/** The step's output, as the webhook answers it. */
interface TranslateOutput {
  readonly translated: readonly { field: string; language: string }[]
  readonly reused: readonly { field: string; language: string }[]
  readonly kept: readonly { field: string; language: string; reason?: string }[]
  readonly skipped: readonly { field: string; language: string; reason: string }[]
  readonly calls: number
  readonly characters: number
}

/** A translate step, run by a webhook that answers with the step's output. */
const translateAutomation = (
  name: string,
  extraProps: Readonly<Record<string, unknown>> = {},
  table = 'products'
) => ({
  name,
  trigger: { type: 'webhook' as const, method: 'POST' as const },
  actions: [
    {
      name: 'translateProduct',
      type: 'ai' as const,
      operator: 'translate' as const,
      props: {
        table,
        record: '{{trigger.data.id}}',
        ...extraProps,
      },
    },
    respondWithStepOutput('{{steps.translateProduct}}'),
  ],
})

/**
 * A linen workshop's catalogue in English and French, its translation settings
 * (a tone, informal French, a glossary entry for "linen", its own name never
 * translated), and three webhook-run translate steps: the default one, one that
 * replaces every language, and one with a 40-character run limit.
 */
const catalogueApp = () => ({
  name: 'atelier-lumen',
  languages: {
    default: 'en',
    supported: [
      { code: 'en', locale: 'en-GB', label: 'English' },
      { code: 'fr', locale: 'fr-FR', label: 'Français' },
    ],
    translation: {
      tone: 'Warm and plain; short sentences.',
      formality: 'informal' as const,
      glossary: [
        { term: 'linen', translations: { fr: 'lin' }, note: 'The fabric, never bed linen.' },
      ],
      exclude: ['Atelier Lumen'],
    },
  },
  env: [{ key: 'MODEL_API_KEY', default: 'model-account-key' }],
  connections: [
    { name: 'shop-ai', type: 'bearer' as const, props: { token: '$env.MODEL_API_KEY' } },
  ],
  tables: [
    {
      id: 1,
      name: 'products',
      fields: [
        { id: 1, name: 'name', type: 'single-line-text' as const, translatable: true },
        { id: 2, name: 'description', type: 'long-text' as const, translatable: true },
        { id: 3, name: 'sku', type: 'single-line-text' as const, required: true },
        { id: 4, name: 'supplier_email', type: 'single-line-text' as const },
      ],
      permissions: { read: 'all' as const },
    },
  ],
  automations: [
    translateAutomation('translate-product'),
    translateAutomation('retranslate-product', { replace: 'all' }),
    translateAutomation('translate-product-short', { maxCharacters: 40 }),
  ],
})

/** Store a product with English values only, and return its id. */
async function insertProduct(
  executeQuery: Query,
  product: {
    readonly sku: string
    readonly name: string
    readonly description: string
    readonly supplierEmail?: string
  }
): Promise<string> {
  const result = await executeQuery(
    `INSERT INTO products (sku, name, description, supplier_email) VALUES ($1, $2, $3, $4) RETURNING id`,
    [
      product.sku,
      JSON.stringify({ en: product.name }),
      JSON.stringify({ en: product.description }),
      product.supplierEmail ?? null,
    ]
  )
  return String(result.rows[0]?.id)
}

/** The stored map of `field` on product `sku`. */
async function storedMap(
  executeQuery: Query,
  sku: string,
  field: 'name' | 'description'
): Promise<Readonly<Record<string, string>>> {
  const result = await executeQuery(`SELECT ${field}::text AS value FROM products WHERE sku = $1`, [
    sku,
  ])
  return JSON.parse(String(result.rows[0]?.value)) as Record<string, string>
}

/** Run the named translate automation on record `id` and return the step's output. */
async function runTranslate(
  request: APIRequestContext,
  automation: string,
  id: string
): Promise<TranslateOutput> {
  const response = await request.post(`/api/automations/${automation}/webhook`, { data: { id } })
  expect(response.status(), await response.text()).toBe(200)
  return ((await response.json()) as { output: TranslateOutput }).output
}

/** All the chat requests' messages, one string per request. */
async function chatContents(ai: AiTestHelper): Promise<readonly string[]> {
  return (await ai.getChatRequests()).map((request) =>
    (request.messages ?? request.body.messages ?? []).map((m) => m.content).join('\n')
  )
}

/** What `sovrium validate` answers for `config`. */
async function validateConfig(
  config: Record<string, unknown>
): Promise<{ readonly exitCode: number | null; readonly output: string }> {
  const configPath = await createTempConfigFile(JSON.stringify(config), 'json')
  try {
    const { exitCode, stdout, stderr } = await captureCliCommand('validate', [configPath])
    return { exitCode, output: `${stdout}\n${stderr}` }
  } finally {
    await cleanupTempConfigFile(configPath)
  }
}

/**
 * APP-I18N-RECORD-CONTENT-040: the shirt is translated into French; each
 * request carries its source text and the settings it uses, and no other
 * field's value.
 */
async function expectRecordTranslatedWithItsSettings(
  request: APIRequestContext,
  executeQuery: Query,
  ai: AiTestHelper
): Promise<string> {
  // GIVEN: the provider's answers for the shirt's two English texts
  await ai.seedResponse('Linen shirt by Atelier Lumen', 'Chemise en lin par Atelier Lumen')
  await ai.seedResponse(
    'A shirt of washed linen, cut in Lyon.',
    'Une chemise en lin lavé, coupée à Lyon.'
  )
  const id = await insertProduct(executeQuery, {
    sku: 'LIN-001',
    name: 'Linen shirt by Atelier Lumen',
    description: 'A shirt of washed linen, cut in Lyon.',
    supplierEmail: 'orders@weaver.example',
  })
  await ai.clearRequests()

  // WHEN: the translate step runs on the shirt
  const output = await runTranslate(request, 'translate-product', id)

  // THEN: both fields are translated into French and stored beside the English
  expect(output.translated).toEqual(
    expect.arrayContaining([
      { field: 'name', language: 'fr' },
      { field: 'description', language: 'fr' },
    ])
  )
  expect(output.calls).toBe(2)
  expect(await storedMap(executeQuery, 'LIN-001', 'name')).toEqual({
    en: 'Linen shirt by Atelier Lumen',
    fr: 'Chemise en lin par Atelier Lumen',
  })
  expect(await storedMap(executeQuery, 'LIN-001', 'description')).toEqual({
    en: 'A shirt of washed linen, cut in Lyon.',
    fr: 'Une chemise en lin lavé, coupée à Lyon.',
  })

  // AND: the record reads in French
  const read = await request.get(`/api/tables/products/records/${id}?lang=fr`)
  expect(JSON.stringify(await read.json())).toContain('Chemise en lin par Atelier Lumen')

  // AND: each request carries its source, the tone, the formality and the glossary entry
  const contents = await chatContents(ai)
  expect(contents).toHaveLength(2)
  const nameRequest = contents.find((c) => c.includes('Linen shirt by Atelier Lumen')) ?? ''
  const descriptionRequest = contents.find((c) => c.includes('A shirt of washed linen')) ?? ''
  for (const content of [nameRequest, descriptionRequest]) {
    expect(content).toContain('French')
    expect(content).toContain('Warm and plain; short sentences.')
    expect(content).toContain('informal')
    expect(content).toContain('lin')
    expect(content).not.toContain('LIN-001')
    expect(content).not.toContain('orders@weaver.example')
  }

  // AND: the excluded term is sent only with the text that holds it
  expect(nameRequest).toContain('Atelier Lumen')
  expect(descriptionRequest).not.toContain('Atelier Lumen')
  return id
}

/**
 * APP-I18N-RECORD-CONTENT-041: an unchanged shirt costs no call; a changed
 * description is translated again; a French name a person corrected is kept,
 * unless the step replaces all.
 */
async function expectPreviousTranslationReusedAndPersonKept(
  request: APIRequestContext,
  executeQuery: Query,
  ai: AiTestHelper,
  id: string
): Promise<void> {
  // WHEN: the step runs again on the unchanged shirt
  await ai.clearRequests()
  const again = await runTranslate(request, 'translate-product', id)

  // THEN: both translations are reused and nothing is sent
  expect(again.reused).toEqual(
    expect.arrayContaining([
      { field: 'name', language: 'fr' },
      { field: 'description', language: 'fr' },
    ])
  )
  expect(again.calls).toBe(0)
  expect(await ai.getChatRequests()).toHaveLength(0)

  // WHEN: the English description changes, and the step runs
  await ai.seedResponse(
    'A shirt of washed linen, cut and sewn in Lyon.',
    'Une chemise en lin lavé, coupée et cousue à Lyon.'
  )
  await executeQuery(`UPDATE products SET description = $1 WHERE sku = 'LIN-001'`, [
    JSON.stringify({
      en: 'A shirt of washed linen, cut and sewn in Lyon.',
      fr: 'Une chemise en lin lavé, coupée à Lyon.',
    }),
  ])
  const changed = await runTranslate(request, 'translate-product', id)

  // THEN: only the description is translated again
  expect(changed.translated).toEqual([{ field: 'description', language: 'fr' }])
  expect(changed.reused).toEqual([{ field: 'name', language: 'fr' }])
  expect(changed.calls).toBe(1)
  expect((await storedMap(executeQuery, 'LIN-001', 'description'))['fr']).toBe(
    'Une chemise en lin lavé, coupée et cousue à Lyon.'
  )

  // WHEN: a person corrects the French name, and the step runs
  await executeQuery(`UPDATE products SET name = $1 WHERE sku = 'LIN-001'`, [
    JSON.stringify({
      en: 'Linen shirt by Atelier Lumen',
      fr: 'Chemise en lin lavé, Atelier Lumen',
    }),
  ])
  const corrected = await runTranslate(request, 'translate-product', id)

  // THEN: the person's French name is kept
  expect(corrected.kept).toEqual([expect.objectContaining({ field: 'name', language: 'fr' })])
  expect((await storedMap(executeQuery, 'LIN-001', 'name'))['fr']).toBe(
    'Chemise en lin lavé, Atelier Lumen'
  )

  // WHEN: the step that replaces every language runs
  const replaced = await runTranslate(request, 'retranslate-product', id)

  // THEN: the French name is translated again over the person's
  expect(replaced.translated).toEqual(expect.arrayContaining([{ field: 'name', language: 'fr' }]))
  expect((await storedMap(executeQuery, 'LIN-001', 'name'))['fr']).toBe(
    'Chemise en lin par Atelier Lumen'
  )
}

/**
 * APP-I18N-RECORD-CONTENT-042: a translation that changes the excluded name or
 * leaves out the glossary's "lin" is not written; the other field is.
 */
async function expectSettingsEnforced(
  request: APIRequestContext,
  executeQuery: Query,
  ai: AiTestHelper
): Promise<void> {
  // GIVEN: an apron whose name the provider answers with the workshop's name changed
  await ai.seedResponse('Atelier Lumen apron', 'Tablier Atelier Lumière')
  await ai.seedResponse('An apron for the kitchen.', 'Un tablier pour la cuisine.')
  const apron = await insertProduct(executeQuery, {
    sku: 'LIN-002',
    name: 'Atelier Lumen apron',
    description: 'An apron for the kitchen.',
  })

  // WHEN: the step runs on the apron
  const apronOutput = await runTranslate(request, 'translate-product', apron)

  // THEN: the name is not written and is reported, the description is written
  expect(apronOutput.skipped).toEqual([
    { field: 'name', language: 'fr', reason: 'excluded term changed: "Atelier Lumen"' },
  ])
  expect(apronOutput.translated).toEqual([{ field: 'description', language: 'fr' }])
  expect(await storedMap(executeQuery, 'LIN-002', 'name')).toEqual({ en: 'Atelier Lumen apron' })
  expect((await storedMap(executeQuery, 'LIN-002', 'description'))['fr']).toBe(
    'Un tablier pour la cuisine.'
  )

  // GIVEN: napkins whose name the provider answers without the glossary's "lin"
  await ai.seedResponse('Linen napkins', 'Serviettes en toile')
  await ai.seedResponse('Four napkins, hemmed by hand.', 'Quatre serviettes, ourlées à la main.')
  const napkins = await insertProduct(executeQuery, {
    sku: 'LIN-003',
    name: 'Linen napkins',
    description: 'Four napkins, hemmed by hand.',
  })

  // WHEN: the step runs on the napkins
  const napkinsOutput = await runTranslate(request, 'translate-product', napkins)

  // THEN: the name is not written and the reason names the term and its translation
  expect(napkinsOutput.skipped).toEqual([
    { field: 'name', language: 'fr', reason: 'glossary term not used: "linen" must be "lin"' },
  ])
  expect(await storedMap(executeQuery, 'LIN-003', 'name')).toEqual({ en: 'Linen napkins' })
  expect((await storedMap(executeQuery, 'LIN-003', 'description'))['fr']).toBe(
    'Quatre serviettes, ourlées à la main.'
  )
}

/**
 * APP-I18N-RECORD-CONTENT-043: under a 40-character run limit, a longer
 * description is not sent and is reported too long, while the short name is
 * translated.
 */
async function expectFieldOverLimitSkipped(
  request: APIRequestContext,
  executeQuery: Query,
  ai: AiTestHelper
): Promise<void> {
  // GIVEN: a cap whose description alone is longer than the limit
  const description = 'A soft cap of washed linen, made in Lyon for sunny days.'
  await ai.seedResponse('Linen cap', 'Casquette en lin')
  const cap = await insertProduct(executeQuery, { sku: 'LIN-004', name: 'Linen cap', description })
  await ai.clearRequests()

  // WHEN: the step limited to 40 characters runs on the cap
  const output = await runTranslate(request, 'translate-product-short', cap)

  // THEN: the name is translated, the description is reported too long and never sent
  expect(output.translated).toEqual([{ field: 'name', language: 'fr' }])
  expect(output.skipped).toEqual([
    {
      field: 'description',
      language: 'fr',
      reason: `too long: ${String(description.length)} characters over the 40 limit`,
    },
  ])
  expect(output.characters).toBe('Linen cap'.length)
  const contents = await chatContents(ai)
  expect(contents).toHaveLength(1)
  expect(contents[0]).not.toContain('soft cap')
}

/**
 * APP-I18N-RECORD-CONTENT-044: the five load-time refusals, each beside the
 * valid catalogue.
 */
async function expectTranslateStepRefusals(): Promise<void> {
  // GIVEN: the catalogue, valid as written (control)
  const valid = await validateConfig(catalogueApp())
  expect(valid.exitCode).toBe(0)

  const withStep = (props: Readonly<Record<string, unknown>>) => {
    const app = catalogueApp()
    return {
      ...app,
      automations: [
        {
          ...translateAutomation('translate-product'),
          actions: [
            {
              name: 'translateProduct',
              type: 'ai',
              operator: 'translate',
              props: { table: 'products', record: '{{trigger.data.id}}', ...props },
            },
          ],
        },
      ],
    }
  }

  // WHEN: the step is validated in an app with no languages
  // THEN: it is refused
  const { languages: _languages, ...noLanguages } = withStep({})
  const monolingual = await validateConfig({
    ...noLanguages,
    tables: [
      {
        ...noLanguages.tables[0],
        fields: noLanguages.tables[0]!.fields.map((field) => ({
          ...field,
          translatable: undefined,
        })),
      },
    ],
  })
  expect(monolingual.exitCode).not.toBe(0)
  expect(monolingual.output).toContain(
    'Step "translateProduct" translates records, but the app declares no languages: add a languages block with at least two languages.'
  )

  // WHEN: the step names a field that is not translatable
  // THEN: it is refused
  const sku = await validateConfig(withStep({ fields: ['name', 'sku'] }))
  expect(sku.exitCode).not.toBe(0)
  expect(sku.output).toContain(
    'Step "translateProduct" translates field "sku" of table "products", which is not translatable: mark it translatable: true, or remove it from fields.'
  )

  // WHEN: the step names a language the app does not declare
  // THEN: it is refused
  const german = await validateConfig(withStep({ to: ['de'] }))
  expect(german.exitCode).not.toBe(0)
  expect(german.output).toContain(
    'Step "translateProduct" translates into "de", which is not one of the app\'s languages (en, fr).'
  )

  // WHEN: the step translates a language into itself
  // THEN: it is refused
  const itself = await validateConfig(withStep({ from: 'en', to: ['en', 'fr'] }))
  expect(itself.exitCode).not.toBe(0)
  expect(itself.output).toContain(
    'Step "translateProduct" translates from "en" into "en": remove en from to.'
  )

  // WHEN: the step's table has no translatable field
  // THEN: it is refused
  const app = withStep({})
  const plain = await validateConfig({
    ...app,
    tables: [
      {
        ...app.tables[0],
        fields: app.tables[0]!.fields.map((field) => ({ ...field, translatable: undefined })),
      },
    ],
  })
  expect(plain.exitCode).not.toBe(0)
  expect(plain.output).toContain(
    'Step "translateProduct" translates table "products", which has no translatable field: mark a single-line-text or long-text field translatable: true.'
  )
}

/**
 * The catalogue after the workshop renames itself and its table: the same
 * table (`id: 1`) and fields, named `catalogue` in an app named
 * `atelier-lumen-shop`, with the same translate step.
 */
const renamedCatalogueApp = () => {
  const app = catalogueApp()
  return {
    ...app,
    name: 'atelier-lumen-shop',
    tables: [{ ...app.tables[0]!, name: 'catalogue' }],
    automations: [translateAutomation('translate-product', {}, 'catalogue')],
  }
}

/**
 * APP-I18N-RECORD-CONTENT-045: after the app and its table are renamed, the
 * shirt's unchanged translations are reused; a French name the step never
 * wrote, and one a person changed, are kept with their reasons.
 */
async function expectMemorySurvivesRenameAndKeptSaysWhy(
  request: APIRequestContext,
  executeQuery: Query,
  ai: AiTestHelper,
  restart: () => Promise<void>
): Promise<void> {
  // GIVEN: the shirt translated by the step under the original names
  const shirt = await expectRecordTranslatedWithItsSettings(request, executeQuery, ai)

  // AND: a tablecloth whose French name a person wrote before any step ran
  await ai.seedResponse('A tablecloth of heavy linen.', 'Une nappe en lin épais.')
  const tablecloth = await insertProduct(executeQuery, {
    sku: 'LIN-005',
    name: 'Linen tablecloth',
    description: 'A tablecloth of heavy linen.',
  })
  await executeQuery(`UPDATE products SET name = $1 WHERE sku = 'LIN-005'`, [
    JSON.stringify({ en: 'Linen tablecloth', fr: 'Nappe en lin' }),
  ])

  // WHEN: the app and its table are renamed, on the same database
  await restart()
  await ai.clearRequests()
  const again = await runTranslate(request, 'translate-product', shirt)

  // THEN: the shirt's translations are reused, and nothing is sent
  expect(again.reused).toEqual(
    expect.arrayContaining([
      { field: 'name', language: 'fr' },
      { field: 'description', language: 'fr' },
    ])
  )
  expect(again.kept).toEqual([])
  expect(again.calls).toBe(0)
  expect(await ai.getChatRequests()).toHaveLength(0)

  // WHEN: the step runs on the tablecloth, whose French name it never wrote
  const tableclothRun = await runTranslate(request, 'translate-product', tablecloth)

  // THEN: the name is kept and says why; the description is translated
  expect(tableclothRun.kept).toEqual([
    { field: 'name', language: 'fr', reason: 'not written by the step' },
  ])
  expect(tableclothRun.translated).toEqual([{ field: 'description', language: 'fr' }])

  // WHEN: a person changes the shirt's French name, and the step runs
  await executeQuery(`UPDATE catalogue SET name = $1 WHERE sku = 'LIN-001'`, [
    JSON.stringify({ en: 'Linen shirt by Atelier Lumen', fr: 'Chemise de lin, Atelier Lumen' }),
  ])
  const corrected = await runTranslate(request, 'translate-product', shirt)

  // THEN: it is kept, saying it changed since the step wrote it
  expect(corrected.kept).toEqual([
    { field: 'name', language: 'fr', reason: 'changed since the step wrote it' },
  ])
}

/** The step's memory rows of record `id`, every field and language. */
async function memoryRowsOf(executeQuery: Query, id: string): Promise<number> {
  const result = await executeQuery(
    `SELECT COUNT(*)::int AS n FROM system.record_translations WHERE record_id = $1`,
    [id]
  )
  return Number(result.rows[0]?.n)
}

/** The catalogue with sign-in, so an admin can delete products for good. */
const signedInCatalogueApp = () => {
  const app = catalogueApp()
  return {
    ...app,
    auth: { strategies: [{ type: 'emailAndPassword' as const }] },
    tables: [{ ...app.tables[0]!, permissions: { read: 'all' as const, delete: ['admin'] } }],
  }
}

/**
 * APP-I18N-RECORD-CONTENT-046: a product deleted for good alone loses its
 * memory (control); two deleted for good together lose theirs too.
 */
async function expectBulkPermanentDeleteForgetsMemory(
  request: APIRequestContext,
  executeQuery: Query,
  ai: AiTestHelper
): Promise<void> {
  // GIVEN: three products, each translated once by the step
  const products = [
    {
      sku: 'LIN-010',
      name: 'Linen pillowcase',
      description: 'A pillowcase of soft linen.',
      french: ["Taie d'oreiller en lin", "Une taie d'oreiller en lin doux."],
    },
    {
      sku: 'LIN-011',
      name: 'Linen sheet',
      description: 'A flat sheet of washed linen.',
      french: ['Drap en lin', 'Un drap plat en lin lavé.'],
    },
    {
      sku: 'LIN-012',
      name: 'Linen towel',
      description: 'A towel of waffle linen.',
      french: ['Serviette en lin', 'Une serviette en lin gaufré.'],
    },
  ]
  const ids: string[] = []
  for (const { french, ...product } of products) {
    await ai.seedResponse(product.name, french[0]!)
    await ai.seedResponse(product.description, french[1]!)
    const id = await insertProduct(executeQuery, product)
    await runTranslate(request, 'translate-product', id)
    ids.push(id)
  }
  const [single, first, second] = ids as [string, string, string]
  expect(await memoryRowsOf(executeQuery, single)).toBe(2)
  expect(await memoryRowsOf(executeQuery, first)).toBe(2)

  // WHEN: the admin deletes the pillowcase for good, alone (control)
  const alone = await request.delete(`/api/tables/products/records/${single}?permanent=true`)
  expect(alone.status(), await alone.text()).toBe(200)

  // THEN: its memory is gone
  expect(await memoryRowsOf(executeQuery, single)).toBe(0)

  // WHEN: the admin deletes the sheet and the towel for good, together
  const together = await request.delete('/api/tables/products/records/batch', {
    data: { ids: [first, second], permanent: true },
  })
  expect(together.status(), await together.text()).toBe(200)

  // THEN: both records are gone, and so is their memory
  const left = await executeQuery(`SELECT COUNT(*)::int AS n FROM products WHERE id IN ($1, $2)`, [
    first,
    second,
  ])
  expect(Number(left.rows[0]?.n)).toBe(0)
  expect(await memoryRowsOf(executeQuery, first)).toBe(0)
  expect(await memoryRowsOf(executeQuery, second)).toBe(0)
}

/**
 * APP-I18N-RECORD-CONTENT-047: a step translating from a language the app does
 * not declare is refused, beside the valid catalogue.
 */
async function expectTranslateStepRefusalsOfA6(): Promise<void> {
  // GIVEN: the catalogue, valid as written (control)
  const valid = await validateConfig(catalogueApp())
  expect(valid.exitCode).toBe(0)
  const app = catalogueApp()

  // WHEN: the step translates from German, which the app does not declare
  const fromGerman = await validateConfig({
    ...app,
    automations: [translateAutomation('translate-product', { from: 'de', to: ['fr'] })],
  })

  // THEN: it is refused, naming the language and the app's languages
  expect(fromGerman.exitCode).not.toBe(0)
  expect(fromGerman.output).toContain(
    'Step "translateProduct" translates from "de", which is not one of the app\'s languages (en, fr).'
  )
}

/** The catalogue in English, French and German, its steps replaced by `automations`. */
const threeLanguageCatalogue = (automations: readonly unknown[]) => {
  const app = catalogueApp()
  return {
    ...app,
    languages: {
      ...app.languages,
      supported: [...app.languages.supported, { code: 'de', locale: 'de-DE', label: 'Deutsch' }],
    },
    automations,
  }
}

/**
 * APP-I18N-RECORD-CONTENT-048: two steps writing the same field and language
 * are told apart by their automation, even when they share a name, and are
 * refused when they translate from different languages; the same settings in
 * two automations stay accepted. (Every step runs on the operator's AI_MODEL,
 * so two steps cannot differ by model.)
 */
async function expectConflictingTranslateStepsRefused(): Promise<void> {
  // GIVEN: the catalogue, whose three automations each hold a step named
  // "translateProduct" with the same settings (control: accepted)
  const valid = await validateConfig(catalogueApp())
  expect(valid.exitCode, valid.output).toBe(0)

  // WHEN: in English, French and German, one step translates the name from
  // English into German and another from French into German
  const twoSources = await validateConfig(
    threeLanguageCatalogue([
      translateAutomation('translate-product', { fields: ['name'], to: ['de'] }),
      translateAutomation('translate-from-french', { fields: ['name'], from: 'fr', to: ['de'] }),
    ])
  )

  // THEN: it is refused, naming both source languages
  expect(twoSources.exitCode).not.toBe(0)
  expect(twoSources.output).toContain(
    'Step "translateProduct" of automation "translate-product" and step "translateProduct" of automation "translate-from-french" both translate field "name" of table "products" into "de" from different languages ("en" and "fr"): translate it from one language, or translate other fields or languages.'
  )
}

/**
 * A shop that lists a product and translates it in one run, waits, then fails
 * publishing the listing, so the run's writes are undone.
 */
const undoneListingApp = (mockServer: MockServer) => ({
  ...catalogueApp(),
  automations: [
    {
      name: 'list-product',
      onFailure: 'rollback' as const,
      trigger: { type: 'webhook' as const, method: 'POST' as const },
      actions: [
        {
          name: 'createProduct',
          type: 'record' as const,
          operator: 'create' as const,
          props: {
            table: 'products',
            data: {
              sku: '{{trigger.data.sku}}',
              name: '{{trigger.data.name}}',
              description: '{{trigger.data.description}}',
            },
          },
        },
        {
          name: 'translateProduct',
          type: 'ai' as const,
          operator: 'translate' as const,
          props: { table: 'products', record: '{{steps.createProduct.result.id}}' },
        },
        {
          name: 'settle',
          type: 'delay' as const,
          operator: 'wait' as const,
          props: { duration: '4s' },
        },
        {
          name: 'publishListing',
          type: 'http' as const,
          operator: 'request' as const,
          props: { url: mockServer.getApiUrl('listings'), method: 'POST' as const },
        },
      ],
    },
  ],
})

/**
 * APP-I18N-RECORD-CONTENT-049: a run that created and translated a product is
 * undone: the translation is a write of the run, undone first, then the
 * creation, and the product's translation memory goes with it.
 */
async function expectUndoneCreateForgetsMemory(
  request: APIRequestContext,
  executeQuery: Query,
  ai: AiTestHelper,
  mockServer: MockServer
): Promise<void> {
  // GIVEN: the provider's French for the apron, and a listing service that fails
  await ai.seedResponse('Linen apron', 'Tablier en lin')
  await ai.seedResponse('An apron of heavy linen.', 'Un tablier en lin épais.')
  await mockServer.seedResponse('listings', { error: 'listing service unavailable' }, 500)

  // WHEN: the listing run creates and translates the apron, then waits
  // (the webhook answers once the run ends, so its call is awaited afterwards)
  const posted = request.post('/api/automations/list-product/webhook', {
    data: { sku: 'LIN-049', name: 'Linen apron', description: 'An apron of heavy linen.' },
  })

  // THEN (control): while it waits, the apron exists, translated, with its memory
  let id = ''
  await expect
    .poll(
      async () => {
        const found = await executeQuery(`SELECT id FROM products WHERE sku = 'LIN-049'`)
        id = String(found.rows[0]?.id ?? '')
        return id === '' ? 0 : await memoryRowsOf(executeQuery, id)
      },
      { timeout: 10_000 }
    )
    .toBe(2)

  // WHEN: publishing the listing fails and the run's writes are undone
  await posted
  await expect
    .poll(async () => (await getLatestRunByName(executeQuery, 'list-product')).status, {
      timeout: 30_000,
    })
    .toBe('failed')

  // THEN: both writes are undone, the translation first, then the creation
  const run = await getLatestRunByName(executeQuery, 'list-product')
  expect(JSON.stringify(run.error)).toMatch(/2 record writes undone, 0 left as it was/)
  const left = await executeQuery(`SELECT COUNT(*)::int AS n FROM products WHERE sku = 'LIN-049'`)
  expect(Number(left.rows[0]?.n)).toBe(0)

  // AND: the apron's translation memory is gone with it
  expect(await memoryRowsOf(executeQuery, id)).toBe(0)
}

test.describe('US-I18N-RECORD-CONTENT-011: translate records with an AI step', () => {
  test(
    'APP-I18N-RECORD-CONTENT-040: a record created in English is translated into French by the step, reads in French, and the provider receives its source text with the tone, the formality, the glossary entry and the excluded term it uses, and no other field’s value',
    { tag: ['@spec', '@domain:i18n'] },
    async ({ request, startServerWithSchema, executeQuery, ai }) => {
      // GIVEN: the catalogue and its translate steps
      await startServerWithSchema(catalogueApp())

      // WHEN: the step runs on the shirt
      // THEN: it is translated with its settings, and nothing else is sent
      await expectRecordTranslatedWithItsSettings(request, executeQuery, ai)
    }
  )

  test(
    'APP-I18N-RECORD-CONTENT-041: a second run on an unchanged record makes no call and is reported reused; a changed source is translated again; a value a person corrected is kept, unless the step replaces all',
    { tag: ['@spec', '@domain:i18n'] },
    async ({ request, startServerWithSchema, executeQuery, ai }) => {
      // GIVEN: the catalogue, with the shirt translated once
      await startServerWithSchema(catalogueApp())
      const id = await expectRecordTranslatedWithItsSettings(request, executeQuery, ai)

      // WHEN: the step runs again, after a change, and after a person's correction
      // THEN: unchanged is reused, changed is redone, a person's value is kept
      await expectPreviousTranslationReusedAndPersonKept(request, executeQuery, ai, id)
    }
  )

  test(
    "APP-I18N-RECORD-CONTENT-042: a translation that changes an excluded term or leaves out a glossary term's translation is not written and is reported skipped with its reason, while the record's other field is written",
    { tag: ['@spec', '@domain:i18n'] },
    async ({ request, startServerWithSchema, executeQuery, ai }) => {
      // GIVEN: the catalogue and its settings
      await startServerWithSchema(catalogueApp())

      // WHEN: the step runs on the apron and the napkins
      // THEN: the two broken answers are refused, the good ones written
      await expectSettingsEnforced(request, executeQuery, ai)
    }
  )

  test(
    "APP-I18N-RECORD-CONTENT-043: a field longer than the run's character limit is not sent and is reported skipped as too long",
    { tag: ['@spec', '@domain:i18n'] },
    async ({ request, startServerWithSchema, executeQuery, ai }) => {
      // GIVEN: the catalogue, whose short-limit step allows 40 characters a run
      await startServerWithSchema(catalogueApp())

      // WHEN: the short-limit step runs on the cap
      // THEN: the long description is never sent
      await expectFieldOverLimitSkipped(request, executeQuery, ai)
    }
  )

  test(
    'APP-I18N-RECORD-CONTENT-044: a translate step in an app with no languages, on a field that is not translatable, into an undeclared language, or from a language it also translates into is refused at load, naming why',
    { tag: ['@spec', '@domain:i18n'] },
    async () => {
      // GIVEN: the valid config, as a control
      // WHEN: each wrong step is validated beside the valid catalogue
      // THEN: each is refused, naming why
      await expectTranslateStepRefusals()
    }
  )

  test(
    "APP-I18N-RECORD-CONTENT-045: a record's unchanged translations are still reused after the app and its table are renamed, and a value the step cannot vouch for is reported kept with its reason",
    { tag: ['@spec', '@domain:i18n'] },
    async ({ request, startServerWithSchema, executeQuery, ai }) => {
      // GIVEN: the catalogue, booted under its original names
      await startServerWithSchema(catalogueApp())

      // WHEN: the shirt is translated, then the app and its table are renamed
      // THEN: the shirt is reused, and each kept value says why
      await expectMemorySurvivesRenameAndKeptSaysWhy(request, executeQuery, ai, async () => {
        // A restart on the same database is the subject: the configuration renames the app and its table
        await startServerWithSchema(renamedCatalogueApp())
      })
    }
  )

  test(
    'APP-I18N-RECORD-CONTENT-046: a permanent delete of many records deletes their translation memory, as a permanent delete of one does',
    { tag: ['@spec', '@domain:i18n'] },
    async ({ request, startServerWithSchema, executeQuery, ai, createAuthenticatedAdmin }) => {
      // GIVEN: the catalogue with sign-in, and its admin signed in
      await startServerWithSchema(signedInCatalogueApp())
      await createAuthenticatedAdmin({ email: 'claire@atelier-lumen.example' })

      // WHEN: translated products are deleted for good, one alone and two together
      // THEN: every one of them loses its memory with it
      await expectBulkPermanentDeleteForgetsMemory(request, executeQuery, ai)
    }
  )

  test(
    'APP-I18N-RECORD-CONTENT-047: a translate step translating from an undeclared language is refused at load, naming the language and the app’s languages',
    { tag: ['@spec', '@domain:i18n'] },
    async () => {
      // GIVEN: the valid catalogue, as a control
      // WHEN: a step translating from German is validated beside it
      // THEN: it is refused, naming why
      await expectTranslateStepRefusalsOfA6()
    }
  )

  test(
    'APP-I18N-RECORD-CONTENT-048: two translate steps writing the same field and language from different languages are refused at load, each named with its automation, even when both steps share a name',
    { tag: ['@spec', '@domain:i18n'] },
    async () => {
      // GIVEN: the valid catalogue, three automations each with a step of the same name (control)
      // WHEN: two automations' steps write the product name into German, one from
      // English and one from French
      // THEN: the pair is refused, naming each step by its automation and both languages
      await expectConflictingTranslateStepsRefused()
    }
  )

  test(
    'APP-I18N-RECORD-CONTENT-049: a failed run whose writes are undone undoes its translation as one of them, then the product it created, and the product’s translation memory goes with it',
    { tag: ['@spec', '@domain:i18n'] },
    async ({ request, startServerWithSchema, executeQuery, ai, mockServer }) => {
      // GIVEN: a shop listing a product in a run undone on failure
      await startServerWithSchema(undoneListingApp(mockServer))

      // WHEN: the run creates and translates the apron, then fails publishing it
      // THEN: the apron is undone, and its translation memory is gone with it
      await expectUndoneCreateForgetsMemory(request, executeQuery, ai, mockServer)
    }
  )

  test(
    'APP-I18N-RECORD-CONTENT-AI-TRANSLATE-REGRESSION: a catalogue’s products are translated as they are written, reused, corrected by a person, refused by the glossary, and every refusal holds',
    { tag: ['@regression', '@domain:i18n'] },
    async ({
      request,
      startServerWithSchema,
      executeQuery,
      ai,
      createAuthenticatedAdmin,
      mockServer,
    }) => {
      // GIVEN: the catalogue, booted once
      await startServerWithSchema(catalogueApp())
      let shirt = ''

      await test.step('APP-I18N-RECORD-CONTENT-040: a record is translated with its settings', async () => {
        shirt = await expectRecordTranslatedWithItsSettings(request, executeQuery, ai)
      })

      await test.step('APP-I18N-RECORD-CONTENT-041: reused, redone, and a person’s value kept', async () => {
        await expectPreviousTranslationReusedAndPersonKept(request, executeQuery, ai, shirt)
      })

      await test.step('APP-I18N-RECORD-CONTENT-042: the glossary and exclusions are enforced', async () => {
        await expectSettingsEnforced(request, executeQuery, ai)
      })

      await test.step('APP-I18N-RECORD-CONTENT-043: a field over the run limit is not sent', async () => {
        await expectFieldOverLimitSkipped(request, executeQuery, ai)
      })

      await test.step('APP-I18N-RECORD-CONTENT-044: wrong translate steps are refused at load', async () => {
        await expectTranslateStepRefusals()
      })

      await test.step('APP-I18N-RECORD-CONTENT-047: an undeclared source is refused', async () => {
        await expectTranslateStepRefusalsOfA6()
      })

      await test.step('APP-I18N-RECORD-CONTENT-048: two steps that would replace each other are refused', async () => {
        await expectConflictingTranslateStepsRefused()
      })

      await test.step('APP-I18N-RECORD-CONTENT-046: a bulk permanent delete forgets the memory', async () => {
        // A reboot: the catalogue with sign-in, its admin deleting products for good
        await startServerWithSchema(signedInCatalogueApp(), { freshDatabase: true })
        await createAuthenticatedAdmin({ email: 'claire@atelier-lumen.example' })
        await expectBulkPermanentDeleteForgetsMemory(request, executeQuery, ai)
      })

      await test.step('APP-I18N-RECORD-CONTENT-045: the memory survives a rename, kept says why', async () => {
        // A reboot under the original names, then a restart renaming the app and its table
        await startServerWithSchema(catalogueApp(), { freshDatabase: true })
        await expectMemorySurvivesRenameAndKeptSaysWhy(request, executeQuery, ai, async () => {
          await startServerWithSchema(renamedCatalogueApp())
        })
      })

      await test.step('APP-I18N-RECORD-CONTENT-049: an undone run undoes its translation and the product', async () => {
        // A reboot: a shop listing a product in a run undone on failure
        await startServerWithSchema(undoneListingApp(mockServer), { freshDatabase: true })
        await expectUndoneCreateForgetsMemory(request, executeQuery, ai, mockServer)
      })
    }
  )
})
