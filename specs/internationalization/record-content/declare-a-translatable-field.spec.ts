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

/**
 * E2E specs for declaring a translatable text field, and for the field-level
 * combinations the config refuses.
 *
 * Source story: docs/user-stories/as-developer/internationalization/record-content.md
 *   → US-I18N-RECORD-CONTENT-001 (the formula, rollup and condition refusals
 *     belong to US-I18N-RECORD-CONTENT-008 and live in
 *     `filter-sort-and-search-a-translatable.spec.ts`)
 * Schema: src/domain/models/app/tables/fields/field-types/text/single-line-text-field.ts
 *         (`TranslatableOptionSchema`, `TranslatableDefaultSchema`, shared with long-text-field.ts)
 *
 * Each story of `record-content.md` has its own file under
 * `specs/internationalization/record-content/`, named after the story, as the story-to-spec mapping
 * of `bun run progress` expects.
 *
 * Every refusal is asserted through `sovrium validate`, beside a CONTROL: the
 * same app without the conflicting option validates, so each refusal fails for
 * the reason it names and not because the option is absent.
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
        permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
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
const storageApp = {
  name: 'atelier-lin',
  languages: EN_FR,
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
        { id: 3, name: 'description', type: 'long-text' as const, translatable: true },
      ],
      permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' } as const,
    },
  ],
}

type Boot = ServerFixtures['startServerWithSchema']
type Query = ServerFixtures['executeQuery']

/** APP-I18N-RECORD-CONTENT-001: the two text types store a map; a plain text field does not. */
async function expectTranslatableColumnsHoldMaps(
  startServerWithSchema: Boot,
  executeQuery: Query
): Promise<void> {
  // GIVEN: the catalogue, its name and description translatable, its SKU not
  await startServerWithSchema(storageApp)

  // WHEN: the column types are read from PostgreSQL's catalogue
  const columns = await executeQuery(
    `SELECT column_name, data_type FROM information_schema.columns
       WHERE table_name = 'products' AND column_name IN ('sku', 'name', 'description')
       ORDER BY column_name`
  )
  const typeOf = (column: string) =>
    columns.rows.find((row: Record<string, unknown>) => row.column_name === column)?.data_type

  // THEN: both translatable fields are jsonb, the SKU keeps its text column
  expect(typeOf('name')).toBe('jsonb')
  expect(typeOf('description')).toBe('jsonb')
  expect(typeOf('sku')).toBe('character varying')

  // AND: a row holds a map from language code to text
  await executeQuery(
    `INSERT INTO products (sku, name, description) VALUES
       ('LIN-001', '{"en":"Linen shirt","fr":"Chemise en lin"}', '{"en":"Washed linen, relaxed fit."}')`
  )
  const stored = await executeQuery(`SELECT name->>'fr' AS fr FROM products WHERE sku = 'LIN-001'`)
  expect(stored.rows[0]?.fr).toBe('Chemise en lin')
}

/** APP-I18N-RECORD-CONTENT-002: translatable and writeOnly together are refused. */
async function expectWriteOnlyRefused(): Promise<void> {
  await expectRefusedBeside(
    catalogueConfig({ ...TRANSLATABLE_NAME }),
    catalogueConfig({ ...TRANSLATABLE_NAME, writeOnly: true }),
    [/"name"/, /translatable/, /writeOnly/]
  )
}

/** The product description, a translatable long text. */
const TRANSLATABLE_DESCRIPTION = {
  id: 3,
  name: 'description',
  type: 'long-text',
  translatable: true,
} as const

/** The catalogue with a table `unique` entry naming the translatable name. */
const catalogueWithUniqueEntry = (): string => {
  const config = JSON.parse(catalogueConfig({ ...TRANSLATABLE_NAME })) as {
    tables: Array<Record<string, unknown>>
  }
  config.tables[0]!.unique = [{ fields: ['name'] }]
  return JSON.stringify(config)
}

/**
 * APP-I18N-RECORD-CONTENT-003: `unique` on a translatable single-line text is
 * accepted (unique within each language); on a translatable long text it is
 * refused naming the type; a table `unique` entry naming a translatable field
 * is refused naming the table, the entry and the field.
 */
async function expectUniqueAcceptedOnSingleLineTextOnly(): Promise<void> {
  // WHEN: `unique` is set on the translatable single-line name
  const singleLine = await validateConfig(catalogueConfig({ ...TRANSLATABLE_NAME, unique: true }))
  // THEN: the config validates
  expect(singleLine.exitCode, singleLine.output).toBe(0)

  // WHEN: `unique` is set on the translatable long-text description
  await expectRefusedBeside(
    catalogueConfig({ ...TRANSLATABLE_NAME }, { extraFields: [TRANSLATABLE_DESCRIPTION] }),
    catalogueConfig(
      { ...TRANSLATABLE_NAME },
      { extraFields: [{ ...TRANSLATABLE_DESCRIPTION, unique: true }] }
    ),
    // THEN: it is refused, naming the field, both options and the field's type
    [/"description"/, /translatable/, /unique/, /long-text/]
  )

  // WHEN: a table `unique` entry names the translatable name
  const entry = await validateConfig(catalogueWithUniqueEntry())
  // THEN: it is refused, naming the table, the entry and the field
  expect(entry.exitCode, entry.output).not.toBe(0)
  expect(entry.output).toMatch(/"name"/)
  expect(entry.output).toMatch(/\bproducts\b/)
  expect(entry.output).toMatch(/unique\.0/)
}

/** APP-I18N-RECORD-CONTENT-004: a translatable long text cannot be fullTextSearch. */
async function expectFullTextSearchRefused(): Promise<void> {
  const body = { id: 3, name: 'description', type: 'long-text', translatable: true }
  await expectRefusedBeside(
    catalogueConfig({ ...TRANSLATABLE_NAME }, { extraFields: [body] }),
    catalogueConfig({ ...TRANSLATABLE_NAME }, { extraFields: [{ ...body, fullTextSearch: true }] }),
    [/"description"/, /translatable/, /fullTextSearch/]
  )
}

/** APP-I18N-RECORD-CONTENT-005: one language, or none, is not enough. */
async function expectTwoLanguagesRequired(): Promise<void> {
  const englishOnly = {
    default: 'en',
    supported: [{ code: 'en', locale: 'en-GB', label: 'English' }],
  }
  // WHEN: the app declares English alone
  await expectRefusedBeside(
    catalogueConfig({ ...TRANSLATABLE_NAME }),
    catalogueConfig({ ...TRANSLATABLE_NAME }, { languages: englishOnly }),
    [/"name"/, /translatable/, /two languages/i]
  )
  // WHEN: the app declares no languages at all
  const none = await validateConfig(catalogueConfig({ ...TRANSLATABLE_NAME }, { languages: null }))
  expect(none.exitCode, none.output).not.toBe(0)
  expect(none.output).toMatch(/two languages/i)
}

/** APP-I18N-RECORD-CONTENT-006: a map default fills each language; a string default the default one. */
async function expectDefaultsFillLanguages(
  startServerWithSchema: Boot,
  executeQuery: Query
): Promise<void> {
  // GIVEN: a name defaulting per language, a description defaulting to English only
  await startServerWithSchema({
    ...storageApp,
    tables: [
      {
        ...storageApp.tables[0]!,
        fields: [
          { id: 1, name: 'sku', type: 'single-line-text' as const, required: true },
          {
            id: 2,
            name: 'name',
            type: 'single-line-text' as const,
            translatable: true,
            default: { en: 'Untitled product', fr: 'Produit sans nom' },
          },
          {
            id: 3,
            name: 'description',
            type: 'long-text' as const,
            translatable: true,
            default: 'Description to come.',
          },
        ],
      },
    ],
  })

  // WHEN: a product is created with its SKU alone
  await executeQuery(`INSERT INTO products (sku) VALUES ('LIN-002')`)

  // THEN: the name holds both defaults, the description the English one only
  const row = await executeQuery(
    `SELECT name->>'en' AS name_en, name->>'fr' AS name_fr,
            description->>'en' AS description_en, description ? 'fr' AS description_has_fr
       FROM products WHERE sku = 'LIN-002'`
  )
  expect(row.rows[0]).toMatchObject({
    name_en: 'Untitled product',
    name_fr: 'Produit sans nom',
    description_en: 'Description to come.',
    description_has_fr: false,
  })
}

/** APP-I18N-RECORD-CONTENT-007: a map default needs a translatable field and declared languages. */
async function expectMapDefaultRefusedOutsideItsPlace(): Promise<void> {
  const mapDefault = { en: 'Untitled product', fr: 'Produit sans nom' }
  // WHEN: the field holding a map default is not translatable
  await expectRefusedBeside(
    catalogueConfig({ ...TRANSLATABLE_NAME, default: mapDefault }),
    catalogueConfig({ id: 2, name: 'name', type: 'single-line-text', default: mapDefault }),
    [/"name"/, /default/, /translatable/]
  )
  // WHEN: the map names German, which the app does not declare
  const german = await validateConfig(
    catalogueConfig({ ...TRANSLATABLE_NAME, default: { ...mapDefault, de: 'Unbenanntes Produkt' } })
  )
  expect(german.exitCode, german.output).not.toBe(0)
  expect(german.output).toMatch(/"name"/)
  expect(german.output).toMatch(/\bde\b/)
}

/**
 * A workshop's job sheet on SQLite: a reference, a translatable title whose
 * string default fills the default language, the account a job is assigned
 * to, and its crew of several people.
 */
const jobSheetApp = {
  name: 'atelier-lin-workshop',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  languages: EN_FR,
  tables: [
    {
      id: 1,
      name: 'jobs',
      fields: [
        { id: 1, name: 'reference', type: 'single-line-text' as const, required: true },
        {
          id: 2,
          name: 'title',
          type: 'single-line-text' as const,
          translatable: true,
          default: 'Untitled job',
        },
        { id: 3, name: 'assigned_to', type: 'user' as const },
        { id: 4, name: 'crew', type: 'user' as const, allowMultiple: true },
      ],
    },
  ],
}

/** The stored title of job `reference`, parsed from SQLite's JSON text. */
async function storedJobTitle(executeQuery: Query, reference: string): Promise<unknown> {
  const result = await executeQuery(`SELECT title FROM jobs WHERE reference = '${reference}'`)
  const raw = result.rows[0]?.['title']
  return typeof raw === 'string' ? JSON.parse(raw) : raw
}

/** The ON DELETE action of the `jobs.assigned_to` key on SQLite. */
const assignedKeyAction = async (executeQuery: Query): Promise<unknown> =>
  (
    await executeQuery(
      `SELECT on_delete FROM pragma_foreign_key_list('jobs') WHERE "from" = 'assigned_to'`
    )
  ).rows[0]?.['on_delete']

/** The columns of `jobs` that carry a foreign key on SQLite. */
const keyedJobColumns = async (executeQuery: Query): Promise<readonly string[]> =>
  (
    (
      await executeQuery(
        `SELECT "from" AS col FROM pragma_foreign_key_list('jobs') ORDER BY "from"`
      )
    ).rows as ReadonlyArray<{ readonly col: string }>
  ).map((row) => row.col)

/**
 * Put `jobs` back as an older binary created it: its live `CREATE TABLE` text
 * passed through `rewrite`, the rows copied across, its indexes and triggers
 * re-created. Plain DDL, derived from the live catalogue.
 */
async function rebuildJobsAs(
  executeQuery: Query,
  rewrite: (liveDdl: string) => string
): Promise<void> {
  const live = await executeQuery(
    `SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'jobs'`
  )
  const dependents = await executeQuery(
    `SELECT sql FROM sqlite_master
      WHERE tbl_name = 'jobs' AND type IN ('index', 'trigger') AND sql IS NOT NULL
      ORDER BY type, name`
  )
  await executeQuery([
    'PRAGMA foreign_keys = OFF',
    'ALTER TABLE jobs RENAME TO jobs__pre_fix',
    rewrite(String(live.rows[0]?.['sql'])),
    'INSERT INTO jobs SELECT * FROM jobs__pre_fix',
    'DROP TABLE jobs__pre_fix',
    ...dependents.rows.map((row) => String(row['sql'])),
    'PRAGMA foreign_keys = ON',
  ])
}

/**
 * The crew stored as an older binary stored it: one account, its column keyed
 * to the account table the assignment key already names.
 */
const withKeyedCrew = (liveDdl: string): string => {
  const accounts = /REFERENCES (\S+)\(id\)/.exec(liveDdl)?.[1] ?? 'auth_user'
  return liveDdl.replace(
    /\n\)$/,
    `,\n  CONSTRAINT jobs_crew_fkey FOREIGN KEY (crew) REFERENCES ${accounts}(id) ON DELETE SET NULL\n)`
  )
}

/** The assignment key as an older generator emitted it: no `ON DELETE` clause. */
const withNoActionAssignment = (liveDdl: string): string =>
  liveDdl.replaceAll(' ON DELETE SET NULL', '')

/**
 * APP-I18N-RECORD-CONTENT-023: a table rebuilt at boot for its user columns
 * keeps a translatable field's string default as the default-language map.
 * Both rebuilds run on an UNCHANGED config, so neither is the migration of a
 * config edit: each is the boot-time repair of a column an older binary left.
 */
async function expectRebuildsKeepTheDefault(
  startServerWithSchema: Boot,
  executeQuery: Query
): Promise<void> {
  const bootOnSqlite = (fresh = false) =>
    startServerWithSchema(jobSheetApp, {
      mode: 'spawn',
      databaseEngine: 'sqlite',
      ...(fresh ? { freshDatabase: true } : {}),
    })

  // GIVEN: the job sheet on SQLite, and a job written with no title
  await bootOnSqlite(true)
  await executeQuery(`INSERT INTO jobs (reference) VALUES ('JOB-101')`)
  // AND (control): the default filled the English title before any rebuild
  expect(await storedJobTitle(executeQuery, 'JOB-101')).toEqual({ en: 'Untitled job' })

  // GIVEN: the crew column put back as an older binary left it, carrying a key
  await rebuildJobsAs(executeQuery, withKeyedCrew)
  expect(await keyedJobColumns(executeQuery)).toEqual(['assigned_to', 'crew'])
  // WHEN: the same config boots again, and the table is rebuilt into a list column
  await bootOnSqlite()
  expect(await keyedJobColumns(executeQuery)).toEqual(['assigned_to'])
  await executeQuery(`INSERT INTO jobs (reference) VALUES ('JOB-102')`)
  // THEN: a job written with no title still gets the English default
  expect(await storedJobTitle(executeQuery, 'JOB-102')).toEqual({ en: 'Untitled job' })

  // GIVEN: the assignment key put back as an older binary left it
  await rebuildJobsAs(executeQuery, withNoActionAssignment)
  expect(await assignedKeyAction(executeQuery)).toBe('NO ACTION')
  // WHEN: the same config boots again, and the table is rebuilt to repair the key
  await bootOnSqlite()
  expect(await assignedKeyAction(executeQuery)).toBe('SET NULL')
  await executeQuery(`INSERT INTO jobs (reference) VALUES ('JOB-103')`)
  // THEN: a job written with no title still gets the English default
  expect(await storedJobTitle(executeQuery, 'JOB-103')).toEqual({ en: 'Untitled job' })

  // AND: the jobs written before each rebuild keep their titles
  expect(await storedJobTitle(executeQuery, 'JOB-101')).toEqual({ en: 'Untitled job' })
  expect(await storedJobTitle(executeQuery, 'JOB-102')).toEqual({ en: 'Untitled job' })
}

test.describe('US-I18N-RECORD-CONTENT-001: Declare a translatable field', () => {
  test(
    'APP-I18N-RECORD-CONTENT-001: a translatable single-line text and long text each store a map in one jsonb column, a plain text field keeps its text column',
    { tag: ['@spec', '@domain:internationalization'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: a catalogue whose name and description are translatable, its SKU not
      // WHEN: the server creates the table
      // THEN: name and description are jsonb, the SKU is text, and a row holds a map
      await expectTranslatableColumnsHoldMaps(startServerWithSchema, executeQuery)
    }
  )

  test(
    'APP-I18N-RECORD-CONTENT-002: a translatable field that is also writeOnly is refused, naming the field and writeOnly',
    { tag: ['@spec', '@domain:internationalization'] },
    async () => {
      // GIVEN: the catalogue's name, translatable, then translatable and writeOnly
      // WHEN: each config is validated
      // THEN: the first validates and the second is refused, naming name and writeOnly
      await expectWriteOnlyRefused()
    }
  )

  test(
    'APP-I18N-RECORD-CONTENT-003: a translatable single-line text that is also unique is accepted, a translatable long text that is also unique is refused naming its type, and a table unique entry naming a translatable field is refused naming the table',
    { tag: ['@spec', '@domain:internationalization'] },
    async () => {
      // GIVEN: the translatable name with unique, the translatable description with unique, a table unique entry naming the name
      // WHEN: each config is validated
      // THEN: the first validates, the second is refused naming long-text, the third naming products and unique.0
      await expectUniqueAcceptedOnSingleLineTextOnly()
    }
  )

  test(
    'APP-I18N-RECORD-CONTENT-004: a translatable long text that is also fullTextSearch is refused, naming the field and fullTextSearch',
    { tag: ['@spec', '@domain:internationalization'] },
    async () => {
      // GIVEN: a translatable description, then the same description with fullTextSearch
      // WHEN: each config is validated
      // THEN: the first validates and the second is refused, naming description and fullTextSearch
      await expectFullTextSearchRefused()
    }
  )

  test(
    'APP-I18N-RECORD-CONTENT-005: a translatable field is refused in an app declaring one language or none, the refusal asking for two',
    { tag: ['@spec', '@domain:internationalization'] },
    async () => {
      // GIVEN: the translatable name in an English and French app, an English-only app, an app with no languages
      // WHEN: each config is validated
      // THEN: the bilingual app validates and the other two are refused, saying two languages are needed
      await expectTwoLanguagesRequired()
    }
  )

  test(
    'APP-I18N-RECORD-CONTENT-006: a per-language default fills each language of a new record, a string default the default language only',
    { tag: ['@spec', '@domain:internationalization'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: a name defaulting to an English and a French value, a description defaulting to an English string
      // WHEN: a product is created with its SKU alone
      // THEN: the name holds both defaults and the description its English one, with no French key
      await expectDefaultsFillLanguages(startServerWithSchema, executeQuery)
    }
  )

  test(
    'APP-I18N-RECORD-CONTENT-007: a per-language default is refused on an untranslatable field, and when it names an undeclared language',
    { tag: ['@spec', '@domain:internationalization'] },
    async () => {
      // GIVEN: a map default on the translatable name, the same map on an untranslatable name, a map naming German
      // WHEN: each config is validated
      // THEN: the first validates, the second is refused naming the field and translatable, the third naming de
      await expectMapDefaultRefusedOutsideItsPlace()
    }
  )

  test(
    'APP-I18N-RECORD-CONTENT-023: when a table is rebuilt at boot for a user list column or a user foreign key on SQLite, a create that omits a translatable field still gets its string default as the default-language value',
    { tag: ['@spec', '@domain:internationalization'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: a job sheet whose translatable title defaults to "Untitled job"
      // WHEN: a keyed crew column and a NO ACTION assignment key are each repaired by a rebuild at boot
      // THEN: a job written after each rebuild with no title holds { en: "Untitled job" }
      await expectRebuildsKeepTheDefault(startServerWithSchema, executeQuery)
    }
  )
})

test.describe('US-I18N-RECORD-CONTENT-001: Declare a translatable field — regression', () => {
  test(
    'APP-I18N-RECORD-CONTENT-SCHEMA-REGRESSION: a developer declares translatable fields, sees them stored as maps, and meets every refusal',
    { tag: ['@regression', '@domain:internationalization'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // The validate-only steps first, then the two that boot a catalogue.
      await test.step('APP-I18N-RECORD-CONTENT-002: translatable with writeOnly is refused', async () => {
        await expectWriteOnlyRefused()
      })

      await test.step('APP-I18N-RECORD-CONTENT-003: unique is accepted on a single-line text only', async () => {
        await expectUniqueAcceptedOnSingleLineTextOnly()
      })

      await test.step('APP-I18N-RECORD-CONTENT-004: translatable with fullTextSearch is refused', async () => {
        await expectFullTextSearchRefused()
      })

      await test.step('APP-I18N-RECORD-CONTENT-005: fewer than two languages is refused', async () => {
        await expectTwoLanguagesRequired()
      })

      await test.step('APP-I18N-RECORD-CONTENT-007: a map default outside its place is refused', async () => {
        await expectMapDefaultRefusedOutsideItsPlace()
      })

      await test.step('APP-I18N-RECORD-CONTENT-001: the two text types store maps in jsonb columns', async () => {
        await expectTranslatableColumnsHoldMaps(startServerWithSchema, executeQuery)
      })

      await test.step('APP-I18N-RECORD-CONTENT-006: defaults fill each language of a new record', async () => {
        // A different table shape from -001: its own boot on a fresh database.
        await expectDefaultsFillLanguages(
          (config, options) => startServerWithSchema(config, { ...options, freshDatabase: true }),
          executeQuery
        )
      })

      // Last: its three boots run a spawned server on SQLite.
      await test.step('APP-I18N-RECORD-CONTENT-023: a boot-time table rebuild keeps the default', async () => {
        await expectRebuildsKeepTheDefault(startServerWithSchema, executeQuery)
      })
    }
  )
})
