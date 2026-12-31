/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect, eachDialect } from '@/specs/fixtures'
import type { DatabaseDialect } from '@/specs/fixtures/dialect-parameterize'
import type { ServerFixtures } from '@/specs/fixtures/types'

/**
 * E2E specs for a translatable `single-line-text` that is also `unique`:
 * unique within each language, never across languages.
 *
 * Source story: docs/user-stories/as-developer/internationalization/record-content.md
 *   → US-I18N-RECORD-CONTENT-012 (what the option adds to the API answers,
 *     the public form, the declaration and the config edits sits in the files
 *     of -003, -004, -001 and -007)
 * Schema: src/domain/models/app/tables/fields/field-types/text/single-line-text-field.ts
 *         (`TranslatableOptionSchema`)
 *
 * The story-to-spec mapping of `bun run progress` names one spec file per story of
 * `record-content.md`, after the story's title.
 *
 * Left on the SPAWNED server: both criteria run on SQLite and on PostgreSQL
 * through `eachDialect`, and an in-process worker binds one engine for its life.
 * The two engines build the per-language index from different expressions
 * (`slug->>'fr'` against `json_extract(slug, '$."fr"')`), so each criterion is
 * held on both. Every row is written with raw SQL: what is under test is the
 * database's own enforcement, which every write road then inherits.
 */

/** English and French, English the default. */
const EN_FR = {
  default: 'en',
  supported: [
    { code: 'en', locale: 'en-GB', label: 'English' },
    { code: 'fr', locale: 'fr-FR', label: 'Français' },
  ],
} as const

/**
 * A neighbourhood guide in English and French: each place has a translatable
 * name and a translatable slug, unique in each language.
 */
const guideApp = {
  name: 'quartier-guide',
  languages: EN_FR,
  tables: [
    {
      id: 1,
      name: 'places',
      fields: [
        {
          id: 1,
          name: 'name',
          type: 'single-line-text' as const,
          required: true,
          translatable: true,
        },
        {
          id: 2,
          name: 'slug',
          type: 'single-line-text' as const,
          translatable: true,
          unique: true,
        },
      ],
      permissions: { read: 'all' } as const,
    },
  ],
}

type Boot = ServerFixtures['startServerWithSchema']
type Query = ServerFixtures['executeQuery']

/** When a trashed record was deleted. */
const TRASHED_AT = `'2026-09-01T08:00:00.000Z'`

/** Boot the guide on the dialect's database. */
const bootGuide = (startServerWithSchema: Boot, dialect: DatabaseDialect) =>
  startServerWithSchema(guideApp, { databaseEngine: dialect })

/** Every index of `places`, by name, with its definition as the engine prints it. */
async function placesIndexes(
  executeQuery: Query,
  dialect: DatabaseDialect
): Promise<Readonly<Record<string, string>>> {
  const result = await executeQuery(
    dialect === 'postgres'
      ? `SELECT indexname AS name, indexdef AS def FROM pg_indexes WHERE tablename = 'places' ORDER BY indexname`
      : `SELECT name, sql AS def FROM sqlite_master WHERE type = 'index' AND tbl_name = 'places' AND sql IS NOT NULL ORDER BY name`
  )
  return Object.fromEntries(
    (result.rows as Array<{ name: string; def: string }>).map((row) => [row.name, row.def])
  )
}

/** Insert one place, its name and slug written as maps. */
const insertPlace = (
  executeQuery: Query,
  id: number,
  name: Readonly<Record<string, string>>,
  slug: Readonly<Record<string, string>> | null
) =>
  executeQuery(
    `INSERT INTO places (id, name, slug) VALUES (${id}, '${JSON.stringify(name)}', ${
      slug === null ? 'NULL' : `'${JSON.stringify(slug)}'`
    })`
  )

/** APP-I18N-RECORD-CONTENT-024: one unique, live-rows index per declared language. */
async function expectOneUniqueIndexPerLanguage(
  executeQuery: Query,
  dialect: DatabaseDialect
): Promise<void> {
  // WHEN: the indexes of the places table are read from the engine's catalogue
  const indexes = await placesIndexes(executeQuery, dialect)

  // THEN: the slug has one unique index per declared language, each over live
  //       records only and reading its own language's value
  for (const code of ['en', 'fr']) {
    const def = indexes[`places_slug_${code}_key`]
    expect(def, `places_slug_${code}_key (${dialect}): ${JSON.stringify(indexes)}`).toBeDefined()
    expect(def).toMatch(/CREATE UNIQUE INDEX/i)
    expect(def).toMatch(/WHERE \(?"?deleted_at"? IS NULL\)?/i)
    expect(def).toMatch(new RegExp(`'${code}'|"${code}"`))
    expect(def).toMatch(/\bslug\b/)
  }

  // AND: no index holds the whole map unique, and no second index per
  //      language stands beside the unique ones
  expect(Object.keys(indexes)).not.toContain('places_slug_key')
  expect(Object.keys(indexes).filter((name) => name.startsWith('idx_places_slug'))).toEqual([])
}

/** APP-I18N-RECORD-CONTENT-025: unique within each language, never across. */
async function expectUniqueWithinEachLanguage(
  executeQuery: Query,
  dialect: DatabaseDialect
): Promise<void> {
  // GIVEN: the corner café, in both languages
  await insertPlace(
    executeQuery,
    1,
    { en: 'Corner café', fr: 'Café du coin' },
    { en: 'corner-cafe', fr: 'cafe-du-coin' }
  )

  // WHEN: one place spells its slug the same in both languages
  // THEN: it is accepted — /en/menu and /fr/menu are two addresses
  await insertPlace(
    executeQuery,
    2,
    { en: 'Menu board', fr: 'Ardoise' },
    { en: 'menu', fr: 'menu' }
  )

  // WHEN: two places share a value, one in English and one in French
  // THEN: both are accepted
  await insertPlace(executeQuery, 3, { en: 'Bistro on the square' }, { en: 'bistro' })
  await insertPlace(executeQuery, 4, { en: 'Bistro by the canal' }, { fr: 'bistro' })

  // WHEN: several places hold no English slug, or no slug at all
  // THEN: none of them collide
  await insertPlace(executeQuery, 5, { en: 'Bakery' }, { fr: 'boulangerie' })
  await insertPlace(executeQuery, 6, { en: 'Cheese shop' }, { fr: 'fromagerie' })
  await insertPlace(executeQuery, 7, { en: 'Flower stall' }, null)
  await insertPlace(executeQuery, 8, { en: 'Bookshop' }, null)

  // WHEN: a place takes a French slug the corner café already holds in French
  // THEN: the database refuses it
  await expect(
    insertPlace(
      executeQuery,
      9,
      { en: 'Another café' },
      { en: 'another-cafe', fr: 'cafe-du-coin' }
    ),
    `a second live "cafe-du-coin" in French was accepted (${dialect})`
  ).rejects.toThrow(/unique/i)

  // WHEN: a place takes the same French slug with a capital letter
  // THEN: it is accepted — values compare exactly
  await insertPlace(executeQuery, 10, { en: 'Café, upstairs' }, { fr: 'Cafe-du-coin' })

  // WHEN: the corner café goes to the trash, and a new place takes its French slug
  await executeQuery(`UPDATE places SET deleted_at = ${TRASHED_AT} WHERE id = 1`)
  await insertPlace(executeQuery, 11, { en: 'New corner café' }, { fr: 'cafe-du-coin' })

  // THEN: every accepted place is stored, and the refused one is not
  const ids = await executeQuery(`SELECT id FROM places ORDER BY id`)
  expect(ids.rows.map((row: Record<string, unknown>) => Number(row.id))).toEqual([
    1, 2, 3, 4, 5, 6, 7, 8, 10, 11,
  ])
}

eachDialect(
  'US-I18N-RECORD-CONTENT-012: A translatable slug, unique in each language',
  (dialect) => {
    test(
      'APP-I18N-RECORD-CONTENT-024: a unique translatable field gets one unique index per declared language over live records only, and no second index beside them',
      { tag: ['@spec', '@domain:internationalization'] },
      async ({ startServerWithSchema, executeQuery }) => {
        // GIVEN: the guide, its slug translatable and unique
        await bootGuide(startServerWithSchema, dialect)
        // WHEN: the engine's catalogue is read
        // THEN: places_slug_en_key and places_slug_fr_key are unique over live rows, and no idx_ index sits beside them
        await expectOneUniqueIndexPerLanguage(executeQuery, dialect)
      }
    )

    test(
      'APP-I18N-RECORD-CONTENT-025: two live records cannot share a value in one language, while the same value in two languages, a missing language, a different case and a value held only in the trash are all accepted',
      { tag: ['@spec', '@domain:internationalization'] },
      async ({ startServerWithSchema, executeQuery }) => {
        // GIVEN: the guide, its slug translatable and unique
        await bootGuide(startServerWithSchema, dialect)
        // WHEN: places are written sharing values across languages, missing languages, and one French slug twice
        // THEN: only the second live French "cafe-du-coin" is refused, and the trash frees its value
        await expectUniqueWithinEachLanguage(executeQuery, dialect)
      }
    )

    test(
      'APP-I18N-RECORD-CONTENT-UNIQUE-REGRESSION: a bilingual guide holds its slugs unique in each language',
      { tag: ['@regression', '@domain:internationalization'] },
      async ({ startServerWithSchema, executeQuery }) => {
        // GIVEN: one boot serves both steps: the catalogue read comes first, the writes after it
        await bootGuide(startServerWithSchema, dialect)

        await test.step('APP-I18N-RECORD-CONTENT-024: one unique index per language', async () => {
          await expectOneUniqueIndexPerLanguage(executeQuery, dialect)
        })

        await test.step('APP-I18N-RECORD-CONTENT-025: unique within each language, never across', async () => {
          await expectUniqueWithinEachLanguage(executeQuery, dialect)
        })
      }
    )
  }
)
