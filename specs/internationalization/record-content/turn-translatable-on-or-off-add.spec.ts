/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, expect, eachDialect } from '@/specs/fixtures'
import { captureCliCommand } from '@/specs/fixtures/cli'
import { SqliteTestManager } from '@/specs/fixtures/database'
import {
  createEmptyDatabase,
  dropReleasedBaseline,
  queryBaseline,
} from '@/specs/helpers/released-baseline'
import type { DatabaseDialect } from '@/specs/fixtures/dialect-parameterize'
import type { ServerFixtures } from '@/specs/fixtures/types'
import type { APIRequestContext } from '@playwright/test'

/**
 * E2E specs for changing a populated table's mind about translatable content:
 * turning the option on, turning it off, adding a language and removing one.
 *
 * Source story: docs/user-stories/as-developer/internationalization/record-content.md
 *   → US-I18N-RECORD-CONTENT-007
 * Schema: src/domain/models/app/tables/fields/field-types/text/single-line-text-field.ts
 *         (`TranslatableOptionSchema`)
 *
 * Left on the SPAWNED server (no `serverMode: 'inprocess'`): every criterion runs on
 * SQLite and on PostgreSQL through `eachDialect`, and an in-process worker binds one
 * engine for its life. The two engines take different roads — PostgreSQL alters the
 * column in place (`ALTER … TYPE jsonb USING jsonb_build_object(…)`), SQLite rebuilds
 * the table — so each criterion is held on both. Each restarts the server on the same
 * database with the edited config; the restart is the subject.
 */

/** English and French, English the default. */
const EN_FR = [
  { code: 'en', locale: 'en-GB', label: 'English' },
  { code: 'fr', locale: 'fr-FR', label: 'Français' },
] as const

/** German, the language added then removed. */
const DE = { code: 'de', locale: 'de-DE', label: 'Deutsch' } as const

/** The catalogue at one version: whether `name` is translatable, the languages, and options. */
const catalogueApp = (options: {
  readonly translatable: boolean
  readonly supported?: ReadonlyArray<{ code: string; locale: string; label: string }>
  readonly allowDestructive?: boolean
}) => ({
  name: 'atelier-lin-evolving',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  languages: { default: 'en', supported: [...(options.supported ?? EN_FR)] },
  tables: [
    {
      id: 1,
      name: 'products',
      ...(options.allowDestructive === true ? { allowDestructive: true } : {}),
      fields: [
        { id: 1, name: 'sku', type: 'single-line-text' as const, required: true },
        {
          id: 2,
          name: 'name',
          type: 'single-line-text' as const,
          ...(options.translatable ? { translatable: true } : {}),
        },
      ],
      permissions: {
        read: 'authenticated' as const,
        create: 'authenticated' as const,
        update: 'authenticated' as const,
      },
    },
  ],
})

type Boot = ServerFixtures['startServerWithSchema']
type Query = ServerFixtures['executeQuery']

/** The fixtures a criterion that writes through the API needs. */
type WritingFixtures = {
  readonly startServerWithSchema: Boot
  readonly executeQuery: Query
  readonly createAuthenticatedUser: ServerFixtures['createAuthenticatedUser']
  readonly request: APIRequestContext
}

/** The stored `name` of every product, by SKU, parsed when it is a map. */
async function storedNames(
  executeQuery: Query,
  dialect: DatabaseDialect
): Promise<Readonly<Record<string, unknown>>> {
  const column = dialect === 'postgres' ? 'name::text' : 'name'
  const result = await executeQuery(`SELECT sku, ${column} AS name FROM products ORDER BY sku`)
  return Object.fromEntries(
    (result.rows as Array<{ sku: string; name: unknown }>).map((row) => {
      if (typeof row.name !== 'string') return [row.sku, row.name]
      try {
        return [row.sku, JSON.parse(row.name)]
      } catch {
        return [row.sku, row.name]
      }
    })
  )
}

/** Boot `config` on the dialect's database, keeping whatever it already holds. */
const bootOn = (startServerWithSchema: Boot, dialect: DatabaseDialect) => (config: object) =>
  startServerWithSchema(config as Parameters<Boot>[0], { databaseEngine: dialect })

/** APP-I18N-RECORD-CONTENT-013: turning translatable on wraps every value under the default language. */
async function expectTurningOnWrapsValues(
  startServerWithSchema: Boot,
  executeQuery: Query,
  dialect: DatabaseDialect
): Promise<void> {
  const boot = bootOn(startServerWithSchema, dialect)
  // GIVEN: a monolingual catalogue holding two names and one product with none
  await boot(catalogueApp({ translatable: false }))
  await executeQuery(
    `INSERT INTO products (sku, name) VALUES ('LIN-001', 'Linen shirt'), ('LIN-002', 'Linen trousers'), ('LIN-003', NULL)`
  )

  // WHEN: the name is made translatable and the server restarts
  await boot(catalogueApp({ translatable: true }))

  // THEN: each value is now the English value of its map, and the empty one stays empty
  expect(await storedNames(executeQuery, dialect)).toEqual({
    'LIN-001': { en: 'Linen shirt' },
    'LIN-002': { en: 'Linen trousers' },
    'LIN-003': null,
  })

  // AND: the column now holds maps only — jsonb on PostgreSQL, a JSON-checked text on SQLite
  if (dialect === 'postgres') {
    const type = await executeQuery(
      `SELECT data_type FROM information_schema.columns WHERE table_name = 'products' AND column_name = 'name'`
    )
    expect(type.rows[0]?.data_type).toBe('jsonb')
  } else {
    await expect(
      executeQuery(`INSERT INTO products (sku, name) VALUES ('LIN-004', 'not a map')`)
    ).rejects.toThrow(/CHECK constraint failed/i)
  }
}

/** Seed the bilingual catalogue: one shirt in both languages, one product in French only. */
async function seedBilingual(executeQuery: Query): Promise<void> {
  await executeQuery(
    `INSERT INTO products (sku, name) VALUES
       ('LIN-001', '{"en":"Linen shirt","fr":"Chemise en lin"}'),
       ('LIN-002', '{"fr":"Pochette en lin"}')`
  )
}

/** APP-I18N-RECORD-CONTENT-014: turning translatable off without allowDestructive is refused. */
async function expectTurningOffNeedsAllowDestructive(
  startServerWithSchema: Boot,
  executeQuery: Query,
  dialect: DatabaseDialect
): Promise<void> {
  const boot = bootOn(startServerWithSchema, dialect)
  // GIVEN: a bilingual catalogue
  await boot(catalogueApp({ translatable: true }))
  await seedBilingual(executeQuery)

  // WHEN: the option is turned off without allowDestructive
  // THEN: the boot is refused, naming the field
  await expect(boot(catalogueApp({ translatable: false }))).rejects.toThrow(/name/)

  // AND: every language of every row is still there
  expect(await storedNames(executeQuery, dialect)).toEqual({
    'LIN-001': { en: 'Linen shirt', fr: 'Chemise en lin' },
    'LIN-002': { fr: 'Pochette en lin' },
  })
}

/** APP-I18N-RECORD-CONTENT-015: turning it off with allowDestructive keeps the default value, else the first. */
async function expectTurningOffCollapses(
  startServerWithSchema: Boot,
  executeQuery: Query,
  dialect: DatabaseDialect
): Promise<void> {
  const boot = bootOn(startServerWithSchema, dialect)
  // GIVEN: a bilingual catalogue, one product in French only
  await boot(catalogueApp({ translatable: true }))
  await seedBilingual(executeQuery)

  // WHEN: the option is turned off with allowDestructive
  await boot(catalogueApp({ translatable: false, allowDestructive: true }))

  // THEN: the shirt keeps its English name, the pouch its only, French, one
  expect(await storedNames(executeQuery, dialect)).toEqual({
    'LIN-001': 'Linen shirt',
    'LIN-002': 'Pochette en lin',
  })
}

/** The name of product `id` read through the API in `lang`. */
async function nameIn(request: APIRequestContext, id: number, lang: string): Promise<unknown> {
  const response = await request.get(`/api/tables/products/records/${id}?lang=${lang}`)
  expect(response.status(), await response.text()).toBe(200)
  return ((await response.json()) as { fields: Record<string, unknown> }).fields.name
}

/** APP-I18N-RECORD-CONTENT-016: adding a language changes no column and is writable at once. */
async function expectAddingALanguage(
  fixtures: WritingFixtures,
  dialect: DatabaseDialect
): Promise<void> {
  const { startServerWithSchema, executeQuery, createAuthenticatedUser, request } = fixtures
  const boot = bootOn(startServerWithSchema, dialect)
  const columnsSql =
    dialect === 'postgres'
      ? `SELECT column_name, data_type FROM information_schema.columns WHERE table_name = 'products' ORDER BY column_name`
      : `SELECT name, type FROM pragma_table_info('products') ORDER BY name`

  // GIVEN: a bilingual catalogue and the shape of its table
  await boot(catalogueApp({ translatable: true }))
  await seedBilingual(executeQuery)
  const before = (await executeQuery(columnsSql)).rows

  // WHEN: German is added to the languages and the server restarts
  await boot(catalogueApp({ translatable: true, supported: [...EN_FR, DE] }))

  // THEN: no column changed and every value is kept
  expect((await executeQuery(columnsSql)).rows).toEqual(before)
  expect(await storedNames(executeQuery, dialect)).toEqual({
    'LIN-001': { en: 'Linen shirt', fr: 'Chemise en lin' },
    'LIN-002': { fr: 'Pochette en lin' },
  })

  // AND: German can be written and read straight away
  await createAuthenticatedUser({
    email: 'ines@atelier-lin.example',
    password: 'Atelier-Lin-2026!',
  })
  const written = await request.patch('/api/tables/products/records/1?lang=de', {
    data: { fields: { name: 'Leinenhemd' } },
  })
  expect(written.status(), await written.text()).toBe(200)
  expect(await nameIn(request, 1, 'de')).toBe('Leinenhemd')
  expect(await nameIn(request, 1, 'fr')).toBe('Chemise en lin')
}

/** The catalogue as a project on disk, for `sovrium migrate --dry-run`. */
async function dryRunLanguageRemoval(): Promise<{ exitCode: number | null; output: string }> {
  const dir = await mkdtemp(join(tmpdir(), 'sovrium-record-content-dry-run-'))
  try {
    const dataDir = join(dir, '.sovrium')
    await mkdir(dataDir, { recursive: true })
    const dbPath = join(dataDir, 'database.db')
    const env = {
      DATABASE_URL: `file:${dbPath}`,
      SOVRIUM_DATA_DIR: dataDir,
      AUTH_SECRET: 'spec-auth-secret-at-least-16-chars',
      BASE_URL: 'http://localhost:3000',
    }
    const v1 = join(dir, 'v1.json')
    const v2 = join(dir, 'v2.json')
    await writeFile(
      v1,
      JSON.stringify(catalogueApp({ translatable: true, supported: [...EN_FR, DE] }))
    )
    await writeFile(v2, JSON.stringify(catalogueApp({ translatable: true })))

    // GIVEN: the trilingual catalogue migrated, holding a German name
    const applied = await captureCliCommand('migrate', [v1], { env })
    expect(applied.exitCode, `${applied.stdout}\n${applied.stderr}`).toBe(0)
    await new SqliteTestManager(dbPath).executeQuery(
      `INSERT INTO products (sku, name) VALUES ('LIN-001', '{"en":"Linen shirt","de":"Leinenhemd"}')`
    )

    // WHEN: the edit dropping German is dry-run
    const plan = await captureCliCommand('migrate', [v2, '--dry-run'], { env })
    return { exitCode: plan.exitCode, output: `${plan.stdout}\n${plan.stderr}` }
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}

/** APP-I18N-RECORD-CONTENT-017: removing a language warns, keeps the values, and stops serving them. */
async function expectRemovingALanguage(
  fixtures: WritingFixtures,
  dialect: DatabaseDialect
): Promise<void> {
  const { startServerWithSchema, executeQuery, createAuthenticatedUser, request } = fixtures
  // THEN (the dry run): the plan warns, naming German and the field holding values in it
  const plan = await dryRunLanguageRemoval()
  expect(plan.exitCode, plan.output).toBe(0)
  expect(plan.output).toMatch(/warn/i)
  expect(plan.output).toMatch(/\bde\b/)
  expect(plan.output).toMatch(/products\.name|"name"/)

  const boot = bootOn(startServerWithSchema, dialect)
  // GIVEN: a trilingual catalogue holding a German name
  await boot(catalogueApp({ translatable: true, supported: [...EN_FR, DE] }))
  await executeQuery(
    `INSERT INTO products (sku, name) VALUES ('LIN-001', '{"en":"Linen shirt","de":"Leinenhemd"}')`
  )

  // WHEN: German is removed and the server restarts
  await boot(catalogueApp({ translatable: true }))

  // THEN: the German value is still stored
  expect(await storedNames(executeQuery, dialect)).toEqual({
    'LIN-001': { en: 'Linen shirt', de: 'Leinenhemd' },
  })

  // AND: it is no longer served: German reads English, and every-language omits it
  await createAuthenticatedUser({
    email: 'ines@atelier-lin.example',
    password: 'Atelier-Lin-2026!',
  })
  expect(await nameIn(request, 1, 'de')).toBe('Linen shirt')
  expect(await nameIn(request, 1, '*')).toEqual({ en: 'Linen shirt' })

  // AND: it is no longer writable
  const write = await request.patch('/api/tables/products/records/1', {
    data: { fields: { name: { de: 'Leinenhemd, gewaschen' } } },
  })
  expect(write.status()).toBe(400)
}

// ════════════════════════════════════════════════════════════════════════
// A `unique` translatable field across config edits (-027..-032).
//
// A translatable `slug` unique in each language holds one unique index per
// declared language, `products_slug_<code>_key`. Each edit below either
// changes that set of indexes or would let two live records share a value in
// one language: the second kind is refused, listing the value, the language
// and the ids holding it, and changes nothing.
// ════════════════════════════════════════════════════════════════════════

/** The shop's product addresses at one version: the slug's options and the languages. */
const shopApp = (options: {
  readonly translatable: boolean
  readonly unique: boolean
  readonly supported?: ReadonlyArray<{ code: string; locale: string; label: string }>
  readonly allowDestructive?: boolean
}) => ({
  name: 'atelier-lin-addresses',
  languages: { default: 'en', supported: [...(options.supported ?? EN_FR)] },
  tables: [
    {
      id: 1,
      name: 'products',
      permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' } as const,
      ...(options.allowDestructive === true ? { allowDestructive: true } : {}),
      fields: [
        { id: 1, name: 'sku', type: 'single-line-text' as const, required: true },
        {
          id: 3,
          name: 'slug',
          type: 'single-line-text' as const,
          ...(options.translatable ? { translatable: true } : {}),
          ...(options.unique ? { unique: true } : {}),
        },
      ],
    },
  ],
})

/** What a boot that should be refused answers, or a marker when it starts. */
const bootRefusal = async (boot: () => Promise<unknown>): Promise<string> =>
  boot().then(
    () => 'the boot was not refused',
    (error: unknown) => (error instanceof Error ? error.message : String(error))
  )

/** The unique indexes of `products` holding its slug, by name, with their definitions. */
async function slugIndexes(
  executeQuery: Query,
  dialect: DatabaseDialect
): Promise<Readonly<Record<string, string>>> {
  const result = await executeQuery(
    dialect === 'postgres'
      ? `SELECT indexname AS name, indexdef AS def FROM pg_indexes WHERE tablename = 'products' AND indexname LIKE 'products_slug%' ORDER BY indexname`
      : `SELECT name, sql AS def FROM sqlite_master WHERE type = 'index' AND tbl_name = 'products' AND name LIKE 'products_slug%' ORDER BY name`
  )
  return Object.fromEntries(
    (result.rows as Array<{ name: string; def: string }>).map((row) => [row.name, row.def])
  )
}

/** The physical identity of each slug index: its oid, or its root page. */
async function slugIndexIdentity(
  executeQuery: Query,
  dialect: DatabaseDialect
): Promise<readonly Record<string, unknown>[]> {
  const result = await executeQuery(
    dialect === 'postgres'
      ? `SELECT relname AS name, oid::text AS id FROM pg_class WHERE relname LIKE 'products_slug%' ORDER BY relname`
      : `SELECT name, rootpage AS id FROM sqlite_master WHERE type = 'index' AND name LIKE 'products_slug%' ORDER BY name`
  )
  return result.rows
}

/** The stored `slug` of every product, by id, parsed when it is a map. */
async function storedSlugs(
  executeQuery: Query,
  dialect: DatabaseDialect
): Promise<Readonly<Record<string, unknown>>> {
  const column = dialect === 'postgres' ? 'slug::text' : 'slug'
  const result = await executeQuery(`SELECT id, ${column} AS slug FROM products ORDER BY id`)
  return Object.fromEntries(
    (result.rows as Array<{ id: number | string; slug: unknown }>).map((row) => {
      if (typeof row.slug !== 'string') return [String(row.id), row.slug]
      try {
        return [String(row.id), JSON.parse(row.slug)]
      } catch {
        return [String(row.id), row.slug]
      }
    })
  )
}

/** `sovrium migrate --dry-run` of `next` over a SQLite project migrated to `current` and seeded with `seedSql`. */
async function dryRunEdit(
  current: object,
  next: object,
  seedSql: string
): Promise<{ exitCode: number | null; output: string }> {
  const dir = await mkdtemp(join(tmpdir(), 'sovrium-record-content-unique-dry-run-'))
  try {
    const dataDir = join(dir, '.sovrium')
    await mkdir(dataDir, { recursive: true })
    const dbPath = join(dataDir, 'database.db')
    const env = {
      DATABASE_URL: `file:${dbPath}`,
      SOVRIUM_DATA_DIR: dataDir,
      AUTH_SECRET: 'spec-auth-secret-at-least-16-chars',
      BASE_URL: 'http://localhost:3000',
    }
    const v1 = join(dir, 'v1.json')
    const v2 = join(dir, 'v2.json')
    await writeFile(v1, JSON.stringify(current))
    await writeFile(v2, JSON.stringify(next))
    const applied = await captureCliCommand('migrate', [v1], { env })
    expect(applied.exitCode, `${applied.stdout}\n${applied.stderr}`).toBe(0)
    await new SqliteTestManager(dbPath).executeQuery(seedSql)
    const plan = await captureCliCommand('migrate', [v2, '--dry-run'], { env })
    return { exitCode: plan.exitCode, output: `${plan.stdout}\n${plan.stderr}` }
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}

/** Two shirts sharing the French slug "chemise", and trousers with their own. */
const SHARED_FRENCH_SLUG = `INSERT INTO products (id, sku, slug) VALUES
  (11, 'LIN-101', '{"en":"linen-shirt","fr":"chemise"}'),
  (12, 'LIN-102', '{"en":"washed-linen-shirt","fr":"chemise"}'),
  (13, 'LIN-103', '{"en":"linen-trousers","fr":"pantalon"}')`

/** Assert a refusal lists the colliding value, its language and the ids holding it, and nothing else. */
function expectCollisionListed(
  refusal: string,
  collision: { value: string; language?: string; ids: readonly number[]; notListed: string }
): void {
  expect(refusal).toMatch(/\bslug\b/)
  expect(refusal).toContain(collision.value)
  if (collision.language !== undefined) {
    expect(refusal).toMatch(new RegExp(`\\b${collision.language}\\b`))
  }
  for (const id of collision.ids) expect(refusal).toMatch(new RegExp(`\\b${id}\\b`))
  expect(refusal).not.toContain(collision.notListed)
}

/** APP-I18N-RECORD-CONTENT-027: making a translatable field unique over a shared value is refused. */
async function expectUniqueOverSharedValueRefused(
  startServerWithSchema: Boot,
  executeQuery: Query,
  dialect: DatabaseDialect
): Promise<void> {
  const translatable = shopApp({ translatable: true, unique: false })
  const madeUnique = shopApp({ translatable: true, unique: true })

  // THEN (the dry run): the plan refuses, listing "chemise", French and the two shirts
  const plan = await dryRunEdit(translatable, madeUnique, SHARED_FRENCH_SLUG)
  expect(plan.exitCode, plan.output).not.toBe(0)
  expectCollisionListed(plan.output, {
    value: 'chemise',
    language: 'fr',
    ids: [11, 12],
    notListed: 'pantalon',
  })

  const boot = bootOn(startServerWithSchema, dialect)
  // GIVEN: the translatable slugs, two shirts sharing a French one
  await boot(translatable)
  await executeQuery(SHARED_FRENCH_SLUG)
  const before = await storedSlugs(executeQuery, dialect)

  // WHEN: the slug is made unique and the server restarts
  const refusal = await bootRefusal(() => boot(madeUnique))

  // THEN: the boot is refused with the same listing
  expectCollisionListed(refusal, {
    value: 'chemise',
    language: 'fr',
    ids: [11, 12],
    notListed: 'pantalon',
  })
  // AND: nothing changed: no slug index, every value in place
  expect(await slugIndexes(executeQuery, dialect)).toEqual({})
  expect(await storedSlugs(executeQuery, dialect)).toEqual(before)
  // AND: the unchanged config still boots
  await boot(translatable)
}

/** APP-I18N-RECORD-CONTENT-028: turning translatable on swaps the unique index for one per language. */
async function expectTurningOnSwapsUniqueIndexes(
  startServerWithSchema: Boot,
  executeQuery: Query,
  dialect: DatabaseDialect
): Promise<void> {
  const boot = bootOn(startServerWithSchema, dialect)
  // GIVEN: a monolingual shop whose slug is unique
  await boot(shopApp({ translatable: false, unique: true }))
  await executeQuery(
    `INSERT INTO products (id, sku, slug) VALUES (11, 'LIN-101', 'linen-shirt'), (12, 'LIN-102', 'linen-trousers')`
  )
  expect(Object.keys(await slugIndexes(executeQuery, dialect))).toEqual(['products_slug_key'])

  // WHEN: the slug is made translatable and the server restarts
  await boot(shopApp({ translatable: true, unique: true }))

  // THEN: each slug is its map's English value
  expect(await storedSlugs(executeQuery, dialect)).toEqual({
    '11': { en: 'linen-shirt' },
    '12': { en: 'linen-trousers' },
  })
  // AND: the one index is replaced by one per language, unique over live rows
  const indexes = await slugIndexes(executeQuery, dialect)
  expect(Object.keys(indexes)).toEqual(['products_slug_en_key', 'products_slug_fr_key'])
  for (const def of Object.values(indexes)) {
    expect(def).toMatch(/CREATE UNIQUE INDEX/i)
    expect(def).toMatch(/WHERE \(?"?deleted_at"? IS NULL\)?/i)
  }
  // AND: English is still held unique
  await expect(
    executeQuery(
      `INSERT INTO products (id, sku, slug) VALUES (13, 'LIN-103', '{"en":"linen-shirt"}')`
    )
  ).rejects.toThrow(/unique/i)
}

/** APP-I18N-RECORD-CONTENT-029: turning translatable off is refused when the collapse would collide. */
async function expectCollapsingCollisionRefused(
  startServerWithSchema: Boot,
  executeQuery: Query,
  dialect: DatabaseDialect
): Promise<void> {
  const boot = bootOn(startServerWithSchema, dialect)
  // GIVEN: a shirt "shirt" in English, a smock with no English slug and "shirt" in French
  await boot(shopApp({ translatable: true, unique: true }))
  await executeQuery(
    `INSERT INTO products (id, sku, slug) VALUES
       (21, 'LIN-201', '{"en":"shirt","fr":"chemise"}'),
       (22, 'LIN-202', '{"fr":"shirt"}'),
       (23, 'LIN-203', '{"en":"trousers","fr":"pantalon"}')`
  )
  const before = await storedSlugs(executeQuery, dialect)

  // WHEN: translatable is turned off, with allowDestructive — both collapse to "shirt"
  const refusal = await bootRefusal(() =>
    boot(shopApp({ translatable: false, unique: true, allowDestructive: true }))
  )

  // THEN: the boot is refused, listing "shirt" and the two products holding it
  expectCollisionListed(refusal, { value: 'shirt', ids: [21, 22], notListed: 'trousers' })
  // AND: every language of every row is still in place
  expect(await storedSlugs(executeQuery, dialect)).toEqual(before)
}

/** APP-I18N-RECORD-CONTENT-030: declaring a removed language again is refused when its kept values collide. */
async function expectReAddingCollidingLanguageRefused(
  startServerWithSchema: Boot,
  executeQuery: Query,
  dialect: DatabaseDialect
): Promise<void> {
  const boot = bootOn(startServerWithSchema, dialect)
  const withGerman = shopApp({ translatable: true, unique: true, supported: [...EN_FR, DE] })
  // GIVEN: a shirt with a German slug, then German removed from the languages
  await boot(withGerman)
  await executeQuery(
    `INSERT INTO products (id, sku, slug) VALUES (31, 'LIN-301', '{"en":"shirt","de":"hemd"}')`
  )
  await boot(shopApp({ translatable: true, unique: true }))
  // AND: while German is unchecked, a second product keeps the same German value
  await executeQuery(
    `INSERT INTO products (id, sku, slug) VALUES (32, 'LIN-302', '{"en":"linen-shirt","de":"hemd"}'), (33, 'LIN-303', '{"en":"trousers","de":"hose"}')`
  )
  const before = await storedSlugs(executeQuery, dialect)

  // WHEN: German is declared again and the server restarts
  const refusal = await bootRefusal(() => boot(withGerman))

  // THEN: the boot is refused, listing "hemd", German and the two products holding it
  expectCollisionListed(refusal, {
    value: 'hemd',
    language: 'de',
    ids: [31, 32],
    notListed: 'hose',
  })
  // AND: nothing changed: no German index, every value in place
  expect(Object.keys(await slugIndexes(executeQuery, dialect))).not.toContain(
    'products_slug_de_key'
  )
  expect(await storedSlugs(executeQuery, dialect)).toEqual(before)
}

/** APP-I18N-RECORD-CONTENT-031: removing a language drops its unique index. */
async function expectRemovingALanguageDropsItsIndex(
  startServerWithSchema: Boot,
  executeQuery: Query,
  dialect: DatabaseDialect
): Promise<void> {
  const boot = bootOn(startServerWithSchema, dialect)
  // GIVEN: a trilingual shop with a unique slug, one index per language
  await boot(shopApp({ translatable: true, unique: true, supported: [...EN_FR, DE] }))
  expect(Object.keys(await slugIndexes(executeQuery, dialect))).toEqual([
    'products_slug_de_key',
    'products_slug_en_key',
    'products_slug_fr_key',
  ])

  // WHEN: German is removed and the server restarts
  await boot(shopApp({ translatable: true, unique: true }))

  // THEN: the German index is gone, the others stay
  expect(Object.keys(await slugIndexes(executeQuery, dialect))).toEqual([
    'products_slug_en_key',
    'products_slug_fr_key',
  ])
  // AND: two products may now keep the same German value, never the same French one
  await executeQuery(
    `INSERT INTO products (id, sku, slug) VALUES (41, 'LIN-401', '{"fr":"chemise","de":"hemd"}'), (42, 'LIN-402', '{"fr":"blouse","de":"hemd"}')`
  )
  await expect(
    executeQuery(`INSERT INTO products (id, sku, slug) VALUES (43, 'LIN-403', '{"fr":"chemise"}')`)
  ).rejects.toThrow(/unique/i)
}

/** APP-I18N-RECORD-CONTENT-032: an unchanged config keeps the indexes and puts back a missing one. */
async function expectUnchangedBootConverges(
  startServerWithSchema: Boot,
  executeQuery: Query,
  dialect: DatabaseDialect
): Promise<void> {
  const boot = bootOn(startServerWithSchema, dialect)
  const config = shopApp({ translatable: true, unique: true })
  // GIVEN: the shop with its two per-language indexes
  await boot(config)
  const identity = await slugIndexIdentity(executeQuery, dialect)
  expect(identity.map((row) => row.name)).toEqual(['products_slug_en_key', 'products_slug_fr_key'])

  // WHEN: the same config boots again
  await boot(config)
  // THEN: neither index was recreated
  expect(await slugIndexIdentity(executeQuery, dialect)).toEqual(identity)

  // WHEN: the French index goes missing, and the same config boots again
  await executeQuery(`DROP INDEX products_slug_fr_key`)
  await boot(config)
  // THEN: it is back, and holds French unique again
  expect(Object.keys(await slugIndexes(executeQuery, dialect))).toEqual([
    'products_slug_en_key',
    'products_slug_fr_key',
  ])
  await executeQuery(
    `INSERT INTO products (id, sku, slug) VALUES (51, 'LIN-501', '{"fr":"chemise"}')`
  )
  await expect(
    executeQuery(`INSERT INTO products (id, sku, slug) VALUES (52, 'LIN-502', '{"fr":"chemise"}')`)
  ).rejects.toThrow(/unique/i)
}

// ════════════════════════════════════════════════════════════════════════
// A field renamed AND made translatable in one config edit (-037..-039).
//
// The rename is matched by the field's `id`, so the column is renamed in place
// — and the same edit must still convert it to a language map, exactly as
// turning `translatable` on does for a field whose name did not move.
// ════════════════════════════════════════════════════════════════════════

/** The shop's slug before (`slug_en`, plain text) and after the edit (`slug`, translatable). */
const renamedSlugApp = (options: { readonly edited: boolean }) => ({
  name: 'atelier-lin-addresses',
  languages: { default: 'en', supported: [...EN_FR] },
  tables: [
    {
      id: 1,
      name: 'products',
      fields: [
        { id: 1, name: 'sku', type: 'single-line-text' as const, required: true },
        {
          id: 3,
          name: options.edited ? 'slug' : 'slug_en',
          type: 'single-line-text' as const,
          ...(options.edited ? { translatable: true } : {}),
          unique: true,
        },
      ],
      permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' } as const,
    },
  ],
})

/** The catalogue's name before (`name_en`, plain text) and after the edit (`name`, translatable). */
const renamedNameApp = (options: { readonly edited: boolean }) => {
  const app = catalogueApp({ translatable: options.edited })
  return {
    ...app,
    tables: app.tables.map((products) => ({
      ...products,
      fields: products.fields.map((field) =>
        field.id === 2 && !options.edited ? { ...field, name: 'name_en' } : field
      ),
    })),
  }
}

/** The live type of `products.<column>`, as `information_schema` names it on PostgreSQL. */
async function postgresColumnType(executeQuery: Query, column: string): Promise<unknown> {
  const result = await executeQuery(
    `SELECT data_type FROM information_schema.columns WHERE table_name = 'products' AND column_name = '${column}'`
  )
  return result.rows[0]?.data_type
}

/** APP-I18N-RECORD-CONTENT-037: a unique slug renamed and made translatable in one edit gets its per-language indexes. */
async function expectRenamedUniqueSlugConverted(
  startServerWithSchema: Boot,
  executeQuery: Query,
  dialect: DatabaseDialect
): Promise<void> {
  const boot = bootOn(startServerWithSchema, dialect)
  // GIVEN: a monolingual shop whose unique address is called slug_en
  await boot(renamedSlugApp({ edited: false }))
  await executeQuery(
    `INSERT INTO products (id, sku, slug_en) VALUES (11, 'LIN-101', 'linen-shirt'), (12, 'LIN-102', 'linen-trousers')`
  )

  // WHEN: in one edit it is renamed slug and made translatable, and the server restarts
  await boot(renamedSlugApp({ edited: true }))

  // THEN: each address is its map's English value under the new name
  expect(await storedSlugs(executeQuery, dialect)).toEqual({
    '11': { en: 'linen-shirt' },
    '12': { en: 'linen-trousers' },
  })
  if (dialect === 'postgres') expect(await postgresColumnType(executeQuery, 'slug')).toBe('jsonb')

  // AND: it is held unique by one live-rows index per language, each over that language's value
  const indexes = await slugIndexes(executeQuery, dialect)
  expect(Object.keys(indexes)).toEqual(['products_slug_en_key', 'products_slug_fr_key'])
  for (const [name, def] of Object.entries(indexes)) {
    const code = name === 'products_slug_en_key' ? 'en' : 'fr'
    expect(def).toMatch(/CREATE UNIQUE INDEX/i)
    expect(def).toMatch(/WHERE \(?"?deleted_at"? IS NULL\)?/i)
    expect(def).toMatch(new RegExp(`'${code}'|\\$\\."${code}"`))
  }

  // AND: English is held unique, and a French address may repeat an English one
  await expect(
    executeQuery(
      `INSERT INTO products (id, sku, slug) VALUES (13, 'LIN-103', '{"en":"linen-shirt"}')`
    )
  ).rejects.toThrow(/unique/i)
  await executeQuery(
    `INSERT INTO products (id, sku, slug) VALUES (14, 'LIN-104', '{"en":"linen-dress","fr":"linen-shirt"}')`
  )
}

/** APP-I18N-RECORD-CONTENT-038: a plain field renamed and made translatable in one edit is read and written as a map. */
async function expectRenamedPlainFieldConverted(
  fixtures: WritingFixtures,
  dialect: DatabaseDialect
): Promise<void> {
  const { startServerWithSchema, executeQuery, createAuthenticatedUser, request } = fixtures
  const boot = bootOn(startServerWithSchema, dialect)
  // GIVEN: a monolingual catalogue whose name is called name_en, not unique
  await boot(renamedNameApp({ edited: false }))
  await executeQuery(
    `INSERT INTO products (sku, name_en) VALUES ('LIN-001', 'Linen shirt'), ('LIN-002', NULL)`
  )

  // WHEN: in one edit it is renamed name and made translatable, and the server restarts
  await boot(renamedNameApp({ edited: true }))

  // THEN: the stored value is the English value of a map, and the empty one stays empty
  expect(await storedNames(executeQuery, dialect)).toEqual({
    'LIN-001': { en: 'Linen shirt' },
    'LIN-002': null,
  })
  if (dialect === 'postgres') expect(await postgresColumnType(executeQuery, 'name')).toBe('jsonb')

  // AND: a French name is written through the API and both languages read back
  await createAuthenticatedUser({
    email: 'ines@atelier-lin.example',
    password: 'Atelier-Lin-2026!',
  })
  const write = await request.patch('/api/tables/products/records/1', {
    data: { fields: { name: { fr: 'Chemise en lin' } } },
  })
  expect(write.status(), await write.text()).toBe(200)
  expect(await nameIn(request, 1, '*')).toEqual({ en: 'Linen shirt', fr: 'Chemise en lin' })
  expect(await nameIn(request, 1, 'fr')).toBe('Chemise en lin')
}

/** `sovrium migrate --dry-run` of `next` over a fresh PostgreSQL database migrated to `current` and seeded with `seedSql`. */
async function postgresDryRunEdit(
  current: object,
  next: object,
  seedSql: string
): Promise<{ exitCode: number | null; output: string }> {
  const databaseUrl = await createEmptyDatabase()
  const dir = await mkdtemp(join(tmpdir(), 'sovrium-record-content-rename-dry-run-'))
  try {
    const env = {
      DATABASE_URL: databaseUrl,
      AUTH_SECRET: 'spec-auth-secret-at-least-16-chars',
      BASE_URL: 'http://localhost:3000',
    }
    const v1 = join(dir, 'v1.json')
    const v2 = join(dir, 'v2.json')
    await writeFile(v1, JSON.stringify(current))
    await writeFile(v2, JSON.stringify(next))
    const applied = await captureCliCommand('migrate', [v1], { env })
    expect(applied.exitCode, `${applied.stdout}\n${applied.stderr}`).toBe(0)
    await queryBaseline(databaseUrl, seedSql)
    const plan = await captureCliCommand('migrate', [v2, '--dry-run'], { env })
    return { exitCode: plan.exitCode, output: `${plan.stdout}\n${plan.stderr}` }
  } finally {
    await rm(dir, { recursive: true, force: true })
    await dropReleasedBaseline(databaseUrl)
  }
}

eachDialect(
  'US-I18N-RECORD-CONTENT-007: Turn translatable on or off, add or remove a language',
  (dialect) => {
    test(
      'APP-I18N-RECORD-CONTENT-013: turning translatable on keeps every stored value as the default-language value of its new map',
      { tag: ['@spec', '@domain:internationalization'] },
      async ({ startServerWithSchema, executeQuery }) => {
        // GIVEN: a populated monolingual catalogue
        // WHEN: its name is made translatable and the server restarts
        // THEN: every value is its map's English value, and the column holds maps only
        await expectTurningOnWrapsValues(startServerWithSchema, executeQuery, dialect)
      }
    )

    test(
      'APP-I18N-RECORD-CONTENT-014: turning translatable off without allowDestructive is refused at boot, naming the field, and every language stays in place',
      { tag: ['@spec', '@domain:internationalization'] },
      async ({ startServerWithSchema, executeQuery }) => {
        // GIVEN: a populated bilingual catalogue
        // WHEN: the option is turned off without allowDestructive
        // THEN: the boot is refused naming name, and both languages of every row remain
        await expectTurningOffNeedsAllowDestructive(startServerWithSchema, executeQuery, dialect)
      }
    )

    test(
      'APP-I18N-RECORD-CONTENT-015: turning translatable off with allowDestructive keeps each default-language value, else the first non-empty one',
      { tag: ['@spec', '@domain:internationalization'] },
      async ({ startServerWithSchema, executeQuery }) => {
        // GIVEN: a bilingual catalogue with one product named in French only
        // WHEN: the option is turned off with allowDestructive
        // THEN: the shirt keeps Linen shirt and the pouch Pochette en lin
        await expectTurningOffCollapses(startServerWithSchema, executeQuery, dialect)
      }
    )

    test(
      'APP-I18N-RECORD-CONTENT-016: adding a language changes no column, keeps every value, and the new language is writable and readable at once',
      { tag: ['@spec', '@domain:internationalization'] },
      async ({ startServerWithSchema, executeQuery, createAuthenticatedUser, request }) => {
        // GIVEN: a populated bilingual catalogue
        // WHEN: German is added and the server restarts
        // THEN: the columns are unchanged, the values kept, and a German name is written and read back
        await expectAddingALanguage(
          { startServerWithSchema, executeQuery, createAuthenticatedUser, request },
          dialect
        )
      }
    )

    test(
      'APP-I18N-RECORD-CONTENT-017: removing a language warns in migrate --dry-run, and its values stay stored but are neither served nor writable',
      { tag: ['@spec', '@domain:internationalization'] },
      async ({ startServerWithSchema, executeQuery, createAuthenticatedUser, request }) => {
        // GIVEN: a trilingual catalogue holding a German name
        // WHEN: the removal of German is dry-run, then applied
        // THEN: the plan warns naming de, the value stays stored, reads and writes in German stop
        await expectRemovingALanguage(
          { startServerWithSchema, executeQuery, createAuthenticatedUser, request },
          dialect
        )
      }
    )

    test(
      'APP-I18N-RECORD-CONTENT-027: making a translatable field unique over live records sharing a value in one language is refused by migrate --dry-run and at boot, listing the value, the language and the ids, and changes nothing',
      { tag: ['@spec', '@domain:internationalization'] },
      async ({ startServerWithSchema, executeQuery }) => {
        // GIVEN: translatable slugs, two shirts sharing the French slug "chemise"
        // WHEN: the slug is made unique, in a dry run and then at boot
        // THEN: both refuse listing chemise, fr, 11 and 12, and no index is built
        await expectUniqueOverSharedValueRefused(startServerWithSchema, executeQuery, dialect)
      }
    )

    test(
      "APP-I18N-RECORD-CONTENT-028: turning translatable on for a unique field replaces its unique index with one per declared language, each value becoming its map's default-language value",
      { tag: ['@spec', '@domain:internationalization'] },
      async ({ startServerWithSchema, executeQuery }) => {
        // GIVEN: a monolingual shop whose slug is unique, under products_slug_key
        // WHEN: the slug is made translatable and the server restarts
        // THEN: the values are English maps, held by products_slug_en_key and products_slug_fr_key
        await expectTurningOnSwapsUniqueIndexes(startServerWithSchema, executeQuery, dialect)
      }
    )

    test(
      'APP-I18N-RECORD-CONTENT-029: turning translatable off on a unique field whose collapsed values would collide is refused even with allowDestructive, listing the value and the ids, and every language stays in place',
      { tag: ['@spec', '@domain:internationalization'] },
      async ({ startServerWithSchema, executeQuery }) => {
        // GIVEN: a shirt "shirt" in English, and a smock "shirt" in French with no English slug
        // WHEN: translatable is turned off with allowDestructive
        // THEN: the boot is refused listing shirt, 21 and 22, and every map is kept
        await expectCollapsingCollisionRefused(startServerWithSchema, executeQuery, dialect)
      }
    )

    test(
      'APP-I18N-RECORD-CONTENT-030: declaring again a removed language whose kept values collide on a unique translatable field is refused, listing the value, the language and the ids',
      { tag: ['@spec', '@domain:internationalization'] },
      async ({ startServerWithSchema, executeQuery }) => {
        // GIVEN: German removed, and two products keeping "hemd" as their German slug meanwhile
        // WHEN: German is declared again
        // THEN: the boot is refused listing hemd, de, 31 and 32, and no German index is built
        await expectReAddingCollidingLanguageRefused(startServerWithSchema, executeQuery, dialect)
      }
    )

    test(
      'APP-I18N-RECORD-CONTENT-031: removing a language drops the unique index of that language, and its kept values are no longer held unique',
      { tag: ['@spec', '@domain:internationalization'] },
      async ({ startServerWithSchema, executeQuery }) => {
        // GIVEN: a trilingual shop with a unique translatable slug
        // WHEN: German is removed
        // THEN: products_slug_de_key is dropped, and a German value may be shared while a French one may not
        await expectRemovingALanguageDropsItsIndex(startServerWithSchema, executeQuery, dialect)
      }
    )

    test(
      'APP-I18N-RECORD-CONTENT-032: a boot with an unchanged config keeps the per-language unique indexes without recreating them, and creates again one missing from the database',
      { tag: ['@spec', '@domain:internationalization'] },
      async ({ startServerWithSchema, executeQuery }) => {
        // GIVEN: the shop with products_slug_en_key and products_slug_fr_key
        // WHEN: the same config boots again, then again after the French index is dropped by hand
        // THEN: the first boot recreates nothing, the second puts the French index back
        await expectUnchangedBootConverges(startServerWithSchema, executeQuery, dialect)
      }
    )

    test(
      'APP-I18N-RECORD-CONTENT-037: renaming a unique text field and turning translatable on in the same edit converts its column, each value becoming the default-language value of its map, and builds its per-language unique indexes',
      { tag: ['@spec', '@domain:internationalization'] },
      async ({ startServerWithSchema, executeQuery }) => {
        // GIVEN: a monolingual shop whose unique address is called slug_en
        // WHEN: one edit renames it slug and makes it translatable, and the server restarts
        // THEN: the values are English maps, held by products_slug_en_key and products_slug_fr_key
        await expectRenamedUniqueSlugConverted(startServerWithSchema, executeQuery, dialect)
      }
    )

    test(
      'APP-I18N-RECORD-CONTENT-038: renaming a plain text field and turning translatable on in the same edit converts its column, so the field is read and written as a map',
      { tag: ['@spec', '@domain:internationalization'] },
      async ({ startServerWithSchema, executeQuery, createAuthenticatedUser, request }) => {
        // GIVEN: a monolingual catalogue whose name is called name_en
        // WHEN: one edit renames it name and makes it translatable, and the server restarts
        // THEN: the value is an English map, and a French name is written and read back beside it
        await expectRenamedPlainFieldConverted(
          { startServerWithSchema, executeQuery, createAuthenticatedUser, request },
          dialect
        )
      }
    )

    test(
      'APP-I18N-RECORD-CONTENT-MIGRATION-REGRESSION: a field is made translatable, given a language, loses one, and is turned off again',
      { tag: ['@regression', '@domain:internationalization'] },
      async ({ startServerWithSchema, executeQuery, createAuthenticatedUser, request }) => {
        // Every step but one starts from its own catalogue: each boots a fresh
        // database first. Restarts are the subject here, so each step's later boots
        // are real ones: 28 per engine.
        const fresh: Boot = (config, options) =>
          startServerWithSchema(config, { ...options, freshDatabase: true })
        let first = true
        const stepBoot: Boot = (config, options) => {
          const boot = first ? fresh : startServerWithSchema
          first = false
          return boot(config, options)
        }
        const freshStep = (): Boot => {
          first = true
          return stepBoot
        }
        // A step that starts from the previous step's last config and data: its
        // first boot hands back the running server, every later one restarts it.
        const chainedStep = (): Boot => {
          let firstCall = true
          return (config, options) => {
            const reuse = firstCall
            firstCall = false
            return startServerWithSchema(
              config,
              reuse ? { ...options, reuseIfSame: true } : options
            )
          }
        }

        await test.step('APP-I18N-RECORD-CONTENT-013: turning it on wraps the values', async () => {
          await expectTurningOnWrapsValues(freshStep(), executeQuery, dialect)
        })

        await test.step('APP-I18N-RECORD-CONTENT-014: turning it off needs allowDestructive', async () => {
          await expectTurningOffNeedsAllowDestructive(freshStep(), executeQuery, dialect)
        })

        await test.step('APP-I18N-RECORD-CONTENT-015: turning it off collapses to one value', async () => {
          await expectTurningOffCollapses(freshStep(), executeQuery, dialect)
        })

        await test.step('APP-I18N-RECORD-CONTENT-016: adding a language changes no column', async () => {
          await expectAddingALanguage(
            { startServerWithSchema: freshStep(), executeQuery, createAuthenticatedUser, request },
            dialect
          )
        })

        await test.step('APP-I18N-RECORD-CONTENT-017: removing a language keeps and hides its values', async () => {
          await expectRemovingALanguage(
            { startServerWithSchema: freshStep(), executeQuery, createAuthenticatedUser, request },
            dialect
          )
        })

        await test.step('APP-I18N-RECORD-CONTENT-027: making it unique over a shared value is refused', async () => {
          await expectUniqueOverSharedValueRefused(freshStep(), executeQuery, dialect)
        })

        await test.step('APP-I18N-RECORD-CONTENT-028: turning it on swaps the unique index per language', async () => {
          await expectTurningOnSwapsUniqueIndexes(freshStep(), executeQuery, dialect)
        })

        // Chained on -028: it ends on the very config -032 starts from, and its
        // products hold no French slug, so -032's French inserts do not collide.
        await test.step('APP-I18N-RECORD-CONTENT-032: an unchanged config keeps and repairs the indexes', async () => {
          await expectUnchangedBootConverges(chainedStep(), executeQuery, dialect)
        })

        await test.step('APP-I18N-RECORD-CONTENT-029: a colliding collapse is refused with allowDestructive', async () => {
          await expectCollapsingCollisionRefused(freshStep(), executeQuery, dialect)
        })

        await test.step('APP-I18N-RECORD-CONTENT-030: declaring again a colliding language is refused', async () => {
          await expectReAddingCollidingLanguageRefused(freshStep(), executeQuery, dialect)
        })

        await test.step('APP-I18N-RECORD-CONTENT-031: removing a language drops its unique index', async () => {
          await expectRemovingALanguageDropsItsIndex(freshStep(), executeQuery, dialect)
        })

        await test.step('APP-I18N-RECORD-CONTENT-037: renaming a unique field and turning it translatable converts it and builds its per-language indexes', async () => {
          await expectRenamedUniqueSlugConverted(freshStep(), executeQuery, dialect)
        })

        await test.step('APP-I18N-RECORD-CONTENT-038: renaming a plain field and turning it translatable converts it to a map', async () => {
          await expectRenamedPlainFieldConverted(
            { startServerWithSchema: freshStep(), executeQuery, createAuthenticatedUser, request },
            dialect
          )
        })

        // The dry run reads its own fresh PostgreSQL database, so it runs once, in the postgres pass.
        if (dialect === 'postgres') {
          await test.step('APP-I18N-RECORD-CONTENT-039: the plan of that rename converts the column before it indexes', async () => {
            await expectRenamePlanConvertsBeforeIndexing()
          })
        }
      }
    )
  }
)

test.describe('US-I18N-RECORD-CONTENT-007: the plan of a rename that turns translatable on', () => {
  test(
    'APP-I18N-RECORD-CONTENT-039: on PostgreSQL, the migrate --dry-run plan of an edit that renames a unique text field and turns translatable on lists the rename, then the conversion of the column, before any per-language index',
    { tag: ['@spec', '@domain:internationalization'] },
    async () => {
      // GIVEN: a PostgreSQL database migrated to the shop whose unique address is slug_en, holding one product
      // WHEN: the edit renaming it slug and making it translatable is dry-run
      // THEN: the plan renames the column, converts it to a map, then builds each per-language index
      await expectRenamePlanConvertsBeforeIndexing()
    }
  )
})

/** APP-I18N-RECORD-CONTENT-039: the PostgreSQL plan of a rename that turns translatable on converts before it indexes. */
async function expectRenamePlanConvertsBeforeIndexing(): Promise<void> {
  // GIVEN: a PostgreSQL database migrated to the shop whose unique address is slug_en, holding one product
  // WHEN: the edit renaming it slug and making it translatable is dry-run
  const plan = await postgresDryRunEdit(
    renamedSlugApp({ edited: false }),
    renamedSlugApp({ edited: true }),
    `INSERT INTO products (id, sku, slug_en) VALUES (11, 'LIN-101', 'linen-shirt')`
  )

  // THEN: the plan succeeds and renames the column
  expect(plan.exitCode, plan.output).toBe(0)
  const lines = plan.output.split('\n')
  const rename = lines.findIndex((line) => /RENAME COLUMN "?slug_en"? TO "?slug"?/i.test(line))
  expect(rename, plan.output).toBeGreaterThanOrEqual(0)

  // AND: it converts the renamed column to a language map after the rename
  const conversion = lines.findIndex((line) => /ALTER COLUMN "?slug"? TYPE jsonb/i.test(line))
  expect(conversion, plan.output).toBeGreaterThan(rename)

  // AND: every per-language index is built after the conversion
  const perLanguage = lines
    .map((line, index) => ({ line, index }))
    .filter(({ line }) => /products_slug_(en|fr)_key/.test(line) && /CREATE/i.test(line))
  for (const { index } of perLanguage) expect(index, plan.output).toBeGreaterThan(conversion)
}
