/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  buildColumnStatements,
  columnsAfterRenames,
  filterModifiableFields,
  findColumnsToAdd,
  findTypeChanges,
  needsIdColumnRecreation,
} from './column-detection'
import type { ExistingColumnInfo } from './column-detection'
import type { Table } from '@/domain/models/app/tables'
import type { Fields } from '@/domain/models/app/tables/fields'

/**
 * Dialect-flip pair for the `ALTER TABLE … DROP COLUMN … CASCADE` output.
 * SQLite supports `DROP COLUMN` since 3.35 but has NO `CASCADE` keyword —
 * dependent FK constraints are handled by `PRAGMA foreign_keys = ON` at
 * runtime.
 */

describe('buildColumnStatements.dropStatements — CASCADE dialect-awareness', () => {
  const options = {
    tableName: 'orders',
    columnsToDrop: ['legacy_status', 'legacy_total'] as readonly string[],
    columnsToAdd: [],
    primaryKeyFields: ['id'] as readonly string[],
    allFields: [],
    tablePrimaryKeyTypes: new Map<string, string | undefined>(),
  }

  test('postgres: emits DROP COLUMN … CASCADE', () => {
    const { dropStatements } = buildColumnStatements({ ...options, dialect: 'postgres' })
    expect(dropStatements).toEqual([
      'ALTER TABLE orders DROP COLUMN legacy_status CASCADE',
      'ALTER TABLE orders DROP COLUMN legacy_total CASCADE',
    ])
  })

  test('sqlite: emits plain DROP COLUMN (no CASCADE keyword)', () => {
    const { dropStatements } = buildColumnStatements({ ...options, dialect: 'sqlite' })
    expect(dropStatements).toEqual([
      'ALTER TABLE orders DROP COLUMN legacy_status',
      'ALTER TABLE orders DROP COLUMN legacy_total',
    ])
    expect(dropStatements.every((s) => !s.includes('CASCADE'))).toBe(true)
  })
})

/**
 * The ADD COLUMN arm of relationship foreign-key typing.
 *
 * A `relationship` field added to an EXISTING table reaches the database
 * through `ALTER TABLE … ADD COLUMN`, and its column type must be sized to the
 * REFERENCED table's primary key. Without the map it would fall back to
 * `relationship: 'INTEGER'`, and the follow-on `syncForeignKeyConstraints`
 * cannot build a key from an INTEGER column onto a TEXT parent id.
 */
describe('buildColumnStatements.addStatements — relationship FK column typing', () => {
  const relationshipField = {
    id: 2,
    name: 'client',
    type: 'relationship',
    relatedTable: 'clients',
    relationType: 'many-to-one',
  } as unknown as Fields[number]

  const optionsWith = (
    tablePrimaryKeyTypes: ReadonlyMap<string, string | undefined>
  ): Parameters<typeof buildColumnStatements>[0] => ({
    dialect: 'postgres',
    tableName: 'projets',
    columnsToDrop: [],
    columnsToAdd: [relationshipField],
    primaryKeyFields: [],
    allFields: [relationshipField],
    tablePrimaryKeyTypes,
  })

  test('sizes the column to a TEXT-keyed parent when the primary-key map is supplied', () => {
    const { addStatements } = buildColumnStatements(
      optionsWith(new Map([['clients', 'text' as string | undefined]]))
    )
    expect(addStatements).toEqual(['ALTER TABLE projets ADD COLUMN client TEXT'])
  })

  test('keeps the INTEGER default for a parent on the default serial primary key', () => {
    const { addStatements } = buildColumnStatements(optionsWith(new Map([['clients', undefined]])))
    expect(addStatements).toEqual(['ALTER TABLE projets ADD COLUMN client INTEGER'])
  })

  test('falls back to the field-type mapping for a parent absent from the map', () => {
    // An unknown parent is the one case the map cannot answer; the INTEGER
    // default is used.
    const { addStatements } = buildColumnStatements(optionsWith(new Map()))
    expect(addStatements).toEqual(['ALTER TABLE projets ADD COLUMN client INTEGER'])
  })
})

/**
 * `needsIdColumnRecreation` compares the live `id` column against the
 * primary-key type the config DECLARES. Asking only "is it integer-ish?" would
 * classify every TEXT/UUID-keyed table as drifted, and drop and rebuild it on
 * every migrating boot.
 *
 * Dialect matters: `uuid` resolves to a real `UUID` column on Postgres but to
 * `TEXT` on SQLite (which has no UUID type).
 */
const liveId = (dataType: string): ReadonlyMap<string, ExistingColumnInfo> =>
  new Map([['id', { dataType, isNullable: 'NO', columnDefault: null }]])

describe('needsIdColumnRecreation — declared vs live primary-key type', () => {
  test('postgres: agrees for every declared type matching its live column', () => {
    expect(needsIdColumnRecreation(liveId('integer'), true, undefined, 'postgres')).toBe(false)
    expect(needsIdColumnRecreation(liveId('integer'), true, 'serial', 'postgres')).toBe(false)
    expect(needsIdColumnRecreation(liveId('text'), true, 'text', 'postgres')).toBe(false)
    expect(needsIdColumnRecreation(liveId('uuid'), true, 'uuid', 'postgres')).toBe(false)
    expect(needsIdColumnRecreation(liveId('bigint'), true, 'bigserial', 'postgres')).toBe(false)
  })

  test('postgres: reports drift when the live column contradicts the declaration', () => {
    expect(needsIdColumnRecreation(liveId('integer'), true, 'text', 'postgres')).toBe(true)
    expect(needsIdColumnRecreation(liveId('text'), true, undefined, 'postgres')).toBe(true)
    expect(needsIdColumnRecreation(liveId('uuid'), true, undefined, 'postgres')).toBe(true)
    expect(needsIdColumnRecreation(liveId('bigint'), true, undefined, 'postgres')).toBe(true)
  })

  test('sqlite: a declared uuid id is TEXT, so a TEXT live column is not drift', () => {
    expect(needsIdColumnRecreation(liveId('TEXT'), true, 'uuid', 'sqlite')).toBe(false)
    expect(needsIdColumnRecreation(liveId('TEXT'), true, 'text', 'sqlite')).toBe(false)
    expect(needsIdColumnRecreation(liveId('INTEGER'), true, undefined, 'sqlite')).toBe(false)
    expect(needsIdColumnRecreation(liveId('INTEGER'), true, 'bigserial', 'sqlite')).toBe(false)
  })

  test('never recreates when the id column is unprotected or absent', () => {
    expect(needsIdColumnRecreation(liveId('text'), false, undefined, 'postgres')).toBe(false)
    expect(needsIdColumnRecreation(new Map(), true, 'text', 'postgres')).toBe(false)
  })
})

describe('findColumnsToAdd — computed fields are never stored columns', () => {
  // A view-backed table: its base table holds `label` and `programme`; the
  // `name_target` lookup and a formula over it are produced by the VIEW body.
  const correspondances = {
    id: 2,
    name: 'correspondances',
    fields: [
      { id: 1, name: 'label', type: 'single-line-text' },
      {
        id: 2,
        name: 'programme',
        type: 'relationship',
        relatedTable: 'programmes',
        relationType: 'many-to-one',
      },
      {
        id: 3,
        name: 'name_target',
        type: 'lookup',
        relationshipField: 'programme',
        relatedField: 'nom_registre',
      },
      {
        id: 4,
        name: 'total',
        type: 'rollup',
        relationshipField: 'programme',
        relatedField: 'budget',
        aggregation: 'sum',
      },
      { id: 5, name: 'upper_target', type: 'formula', formula: 'UPPER(name_target)' },
      { id: 6, name: 'note', type: 'long-text' },
    ],
  } as unknown as Table

  const baseColumns = new Map<string, ExistingColumnInfo>([
    ['id', { dataType: 'integer', isNullable: 'NO', columnDefault: null }],
    ['label', { dataType: 'text', isNullable: 'YES', columnDefault: null }],
    ['programme', { dataType: 'integer', isNullable: 'YES', columnDefault: null }],
  ])

  test('plans only the new STORED field, never a lookup, rollup or view-computed formula', () => {
    const added = findColumnsToAdd(correspondances, baseColumns, new Set()).map((f) => f.name)
    expect(added).toEqual(['note'])
  })

  test('filterModifiableFields excludes computed fields even when a same-named column exists', () => {
    const withStaleLookupColumn = new Map(baseColumns).set('name_target', {
      dataType: 'text',
      isNullable: 'YES',
      columnDefault: null,
    })
    const modifiable = filterModifiableFields(
      correspondances.fields,
      withStaleLookupColumn,
      new Set()
    ).map((f) => f.name)
    expect(modifiable).toEqual(['label', 'programme'])
  })
})

/** A live column of the given PostgreSQL type, nullable, no default. */
const column = (dataType: string): ExistingColumnInfo => ({
  dataType,
  isNullable: 'YES',
  columnDefault: null,
})

/** The shop table, its `slug` field extended with `slug`'s keys. */
const products = (slug: Record<string, unknown>): Table =>
  ({
    id: 1,
    name: 'products',
    fields: [{ id: 3, name: 'slug', type: 'single-line-text', ...slug }],
  }) as unknown as Table

describe('findTypeChanges — a field renamed in the same edit', () => {
  const liveSlugEn = new Map([
    ['id', column('integer')],
    ['slug_en', column('character varying')],
  ])
  const renames = new Map([['slug_en', 'slug']])

  test('columnsAfterRenames keys each renamed column under its new name', () => {
    expect([...columnsAfterRenames(liveSlugEn, renames).keys()]).toEqual(['id', 'slug'])
  })

  test('converts the renamed column when the edit also turns translatable on', () => {
    const statements = findTypeChanges(products({ translatable: true }), liveSlugEn, renames, {})
    expect(statements.some((sql) => /ALTER COLUMN "?slug"? TYPE jsonb/i.test(sql))).toBe(true)
    expect(statements.some((sql) => sql.includes('slug_en'))).toBe(false)
  })

  test('plans nothing for a rename that leaves translatable alone, even with a new type', () => {
    expect(findTypeChanges(products({}), liveSlugEn, renames, {})).toEqual([])
    const retyped = { ...products({}), fields: [{ id: 3, name: 'slug', type: 'integer' }] }
    expect(findTypeChanges(retyped as unknown as Table, liveSlugEn, renames, {})).toEqual([])
  })
})
