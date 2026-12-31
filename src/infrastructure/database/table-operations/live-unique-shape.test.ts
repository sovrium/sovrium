/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { applyUniqueDefaults } from '../schema/apply-schema-defaults'
import { generateUniqueConstraints, isLiveUniqueField } from '../sql/sql-key-constraints'
import { isLiveUniqueIndexName, liveUniqueIndexNameOf } from '../sql/sql-shared-unique-names'
import { stampRecordLanguages } from '../sql/sql-translatable-columns'
import { UNIQUE_INDEXES, uniqueIndexesOf } from '../sql/sql-unique-indexes'
import { uniqueShapeDrift, uniqueShapeRepairStatements } from './live-unique-shape'
import type { LiveUniqueIndex } from './live-unique-shape'
import type { Table } from '@/domain/models/app/tables'

const tableWith = (fields: readonly object[], extra: object = {}): Table =>
  ({ id: 1, name: 'subscribers', fields, ...extra }) as unknown as Table

const subscribers = tableWith([
  { id: 1, name: 'email', type: 'email', unique: true },
  { id: 2, name: 'full_name', type: 'single-line-text' },
  { id: 3, name: 'home', type: 'geolocation', unique: true },
])

/** A live-rows unique index as either catalog lists it (SQLite `1`, PostgreSQL `true`). */
const liveIndex = (col: string, partial: unknown = 1): LiveUniqueIndex => ({
  name: `subscribers_${col}_key`,
  col,
  ncols: 1,
  origin: 'c',
  partial,
})

/** A two-column index of `team` as the catalog lists it, unique or ordinary. */
const index = (name: string, partial: unknown, uniq: unknown): LiveUniqueIndex => ({
  name,
  col: 'team',
  ncols: 2,
  origin: 'c',
  partial,
  uniq,
})

const QUIET = { legacy: [], stray: [], missing: [], missingKeyed: [], missingLanguages: [] }

describe('uniqueShapeDrift', () => {
  test('a table holding its live-rows index is quiet, on either engine', () => {
    expect(uniqueShapeDrift(subscribers, [liveIndex('email')])).toEqual(QUIET)
    expect(uniqueShapeDrift(subscribers, [liveIndex('email', true)])).toEqual(QUIET)
  })

  test('reads the table-level constraint of an earlier version as legacy, and the index as missing', () => {
    const legacy: LiveUniqueIndex = {
      name: 'subscribers_email_key',
      col: 'email',
      ncols: 1,
      origin: 'u',
      partial: 0,
    }
    expect(uniqueShapeDrift(subscribers, [legacy])).toEqual({
      ...QUIET,
      legacy: ['subscribers_email_key'],
      missing: ['email'],
    })
  })

  test('an index of the right name without the predicate does not count', () => {
    expect(uniqueShapeDrift(subscribers, [liveIndex('email', false)]).missing).toEqual(['email'])
  })

  test('the live-rows index of a field no longer unique is stray', () => {
    const drift = uniqueShapeDrift(subscribers, [liveIndex('email'), liveIndex('full_name')])
    expect(drift).toEqual({ ...QUIET, stray: ['subscribers_full_name_key'] })
  })

  test('the live-rows index left under the old name of a renamed field is stray', () => {
    const renamed: LiveUniqueIndex = { ...liveIndex('email'), name: 'subscribers_mail_key' }
    expect(uniqueShapeDrift(subscribers, [renamed, liveIndex('email')])).toEqual({
      ...QUIET,
      stray: ['subscribers_mail_key'],
    })
  })

  test('an index the table declares under that pattern is never stray', () => {
    const table = tableWith([{ id: 1, name: 'email', type: 'email' }], {
      [UNIQUE_INDEXES]: [{ name: 'subscribers_lower_key', fields: ['email'], where: 'x' }],
    })
    const declared: LiveUniqueIndex = { ...liveIndex('email'), name: 'subscribers_lower_key' }
    expect(uniqueShapeDrift(table, [declared]).stray).toEqual([])
  })

  test('a single-field primary key declared unique keeps its constraint', () => {
    const keyed = tableWith([{ id: 1, name: 'code', type: 'single-line-text', unique: true }], {
      primaryKey: { type: 'composite', fields: ['code'] },
    })
    // SQLite folds `UNIQUE (code)` into the primary key's own index (`pk`).
    expect(
      uniqueShapeDrift(keyed, [{ name: 'pk', col: 'code', ncols: 1, origin: 'pk', partial: 0 }])
    ).toEqual(QUIET)
    expect(
      uniqueShapeDrift(keyed, [
        { name: 'items_code_key', col: 'code', ncols: 1, origin: 'u', partial: false },
      ])
    ).toEqual(QUIET)
    expect(uniqueShapeDrift(keyed, []).missingKeyed).toEqual(['code'])
  })

  test('a unique index declared with a `where` and held without one is stray', () => {
    const table = tableWith([{ id: 1, name: 'team', type: 'single-line-text' }], {
      [UNIQUE_INDEXES]: [
        { name: 'uq_team', fields: ['team', 'person'], where: 'deleted_at IS NULL' },
      ],
    })
    const held: LiveUniqueIndex = {
      name: 'uq_team',
      col: 'team',
      ncols: 2,
      origin: 'c',
      partial: 0,
    }
    expect(uniqueShapeDrift(table, [held]).stray).toEqual(['uq_team'])
    expect(uniqueShapeDrift(table, [{ ...held, partial: 1 }])).toEqual(QUIET)
  })

  test('an ordinary index holding the name of a declared unique index is stray, on either engine', () => {
    const table = tableWith([{ id: 1, name: 'team', type: 'single-line-text' }], {
      [UNIQUE_INDEXES]: [
        { name: 'uq_team', fields: ['team', 'person'], where: 'deleted_at IS NULL' },
        // A unique rule over a referenced key keeps no condition.
        { name: 'uq_ref', fields: ['team', 'code'] },
      ],
    })
    expect(uniqueShapeDrift(table, [index('uq_team', 1, 0)]).stray).toEqual(['uq_team'])
    expect(uniqueShapeDrift(table, [index('uq_ref', false, false)]).stray).toEqual(['uq_ref'])
    // The unique index of that name is the declared one.
    expect(uniqueShapeDrift(table, [index('uq_team', 1, 1)])).toEqual(QUIET)
    expect(uniqueShapeDrift(table, [index('uq_ref', false, true)])).toEqual(QUIET)
    // An ordinary index no unique rule names is left alone.
    expect(uniqueShapeDrift(table, [index('idx_team', 0, 0)])).toEqual(QUIET)
    expect(uniqueShapeDrift(table, [index('idx_other', 0, false)])).toEqual(QUIET)
  })

  test('a table with nothing unique and nothing in the catalog is quiet', () => {
    expect(uniqueShapeDrift(tableWith([{ id: 1, name: 'a', type: 'integer' }]), [])).toEqual(QUIET)
  })
})

describe('uniqueShapeRepairStatements', () => {
  const drift = { ...QUIET, legacy: ['subscribers_email_key'], stray: ['subscribers_code_key'] }

  test('PostgreSQL drops the legacy constraint, then the stray index', () => {
    expect(
      uniqueShapeRepairStatements({ sqlite: false, physicalTableName: 'subscribers', drift })
    ).toEqual([
      'ALTER TABLE subscribers DROP CONSTRAINT IF EXISTS subscribers_email_key',
      'DROP INDEX IF EXISTS subscribers_code_key',
    ])
  })

  test('SQLite drops the stray index only: a rebuild removes the legacy constraint', () => {
    expect(
      uniqueShapeRepairStatements({ sqlite: true, physicalTableName: 'subscribers', drift })
    ).toEqual(['DROP INDEX IF EXISTS subscribers_code_key'])
  })
})

/** A table whose `foreignKeys` entry references `referencedFields` of `subscribers`. */
const notes = (referencedFields: readonly string[]): Table =>
  ({
    id: 2,
    name: 'notes',
    fields: referencedFields.map((name, id) => ({ id: id + 1, name, type: 'integer' })),
    foreignKeys: [
      {
        name: 'fk_notes',
        fields: referencedFields,
        referencedTable: 'subscribers',
        referencedFields,
      },
    ],
  }) as unknown as Table

/** A table-level single-column `UNIQUE`, as an earlier version created it. */
const constraint = (col: string): LiveUniqueIndex => ({
  name: `subscribers_${col}_key`,
  col,
  ncols: 1,
  origin: 'u',
  partial: 0,
})

/**
 * A key a `foreignKeys` entry references must be unique over every row: neither
 * engine accepts a reference to a partial index. Read through the same defaults
 * the migration applies, it keeps the constraint an earlier version created.
 */
describe('a unique key a foreign key references', () => {
  const members = tableWith([
    { id: 1, name: 'email', type: 'email', unique: true },
    { id: 2, name: 'org', type: 'integer' },
    { id: 3, name: 'code', type: 'integer' },
  ])

  test('keeps the table-level constraint, which is then neither legacy nor missing', () => {
    const [declared] = applyUniqueDefaults([members, notes(['email'])])
    expect(uniqueShapeDrift(declared!, [constraint('email')])).toEqual(QUIET)
    expect(generateUniqueConstraints(declared!)).toEqual([
      'CONSTRAINT subscribers_email_key UNIQUE (email)',
    ])
  })

  test('a composite top-level unique a foreign key references keeps no WHERE', () => {
    const withComposite = { ...members, unique: [{ fields: ['org', 'code'] }] } as unknown as Table
    const [referenced] = applyUniqueDefaults([withComposite, notes(['code', 'org'])])
    const [unreferenced] = applyUniqueDefaults([withComposite])
    expect(uniqueIndexesOf(referenced!)[0]).not.toHaveProperty('where')
    expect(uniqueIndexesOf(unreferenced!)[0]).toHaveProperty('where', 'deleted_at IS NULL')
  })

  test('a key no foreign key references stays a live-rows index', () => {
    const [declared] = applyUniqueDefaults([members])
    expect(uniqueShapeDrift(declared!, [liveIndex('email')])).toEqual(QUIET)
    expect(generateUniqueConstraints(declared!)).toEqual([])
  })

  test('a top-level single-field unique reads as the field it flattens into', () => {
    const topLevel = tableWith([{ id: 1, name: 'email', type: 'email' }], {
      unique: [{ fields: ['email'] }],
    })
    const [declared] = applyUniqueDefaults([topLevel])
    expect(uniqueShapeDrift(declared!, [liveIndex('email')])).toEqual(QUIET)
  })
})

/** A per-language unique index as either catalog lists it: no column. */
const languageIndex = (name: string): LiveUniqueIndex => ({
  name,
  col: null,
  ncols: 1,
  origin: 'c',
  partial: 1,
})

describe('a translatable field unique in each language', () => {
  const places = stampRecordLanguages(
    [
      tableWith([
        { id: 1, name: 'slug', type: 'single-line-text', translatable: true, unique: true },
        { id: 2, name: 'name', type: 'single-line-text', translatable: true },
      ]),
    ],
    ['en', 'fr']
  )[0]!

  test('is quiet when every declared language has its index', () => {
    const rows = ['subscribers_slug_en_key', 'subscribers_slug_fr_key'].map(languageIndex)
    expect(uniqueShapeDrift(places, rows)).toEqual(QUIET)
  })

  test('reads a language without its index as missing, never as a missing column', () => {
    const drift = uniqueShapeDrift(places, [languageIndex('subscribers_slug_en_key')])
    expect(drift.missing).toEqual([])
    expect(drift.missingLanguages).toEqual([
      { name: 'subscribers_slug_fr_key', field: 'slug', code: 'fr' },
    ])
  })

  test('reads the index of a language no longer declared, or of a field no longer unique, as stray', () => {
    const rows = [
      'subscribers_slug_en_key',
      'subscribers_slug_fr_key',
      'subscribers_slug_de_key',
      'subscribers_name_fr_key',
    ].map(languageIndex)
    expect(uniqueShapeDrift(places, rows).stray).toEqual([
      'subscribers_slug_de_key',
      'subscribers_name_fr_key',
    ])
  })

  test('reads the whole-map index of a field made translatable as stray', () => {
    const rows = [
      liveIndex('slug'),
      ...['subscribers_slug_en_key', 'subscribers_slug_fr_key'].map(languageIndex),
    ]
    expect(uniqueShapeDrift(places, rows)).toEqual({ ...QUIET, stray: ['subscribers_slug_key'] })
  })
})

/** A table named `name` with one unique field `field`. */
const uniqueOn = (id: number, name: string, field: string): Table =>
  ({
    id,
    name,
    fields: [{ id: 1, name: field, type: 'single-line-text', unique: true }],
  }) as unknown as Table

/** Every live-rows unique index name the app's tables are built with. */
const liveNames = (tables: readonly Table[]): readonly string[] =>
  applyUniqueDefaults(tables).flatMap((table) =>
    table.fields
      .filter(isLiveUniqueField(table))
      .map((field) => liveUniqueIndexNameOf(table, table.name, field.name))
  )

/** A live-rows index over `team.member_email`, under `name`. */
const held = (name: string): LiveUniqueIndex => ({
  name,
  col: 'member_email',
  ncols: 1,
  origin: 'c',
  partial: 1,
})

describe('live-rows unique index names across the tables of one app', () => {
  test('no two distinct (table, field) pairs derive the same name', () => {
    const tables = [
      uniqueOn(1, 'a_b', 'c'),
      uniqueOn(2, 'a', 'b_c'),
      uniqueOn(3, 'team_member', 'email'),
      uniqueOn(4, 'team', 'member_email'),
      uniqueOn(5, 'x_y', 'z_w'),
      uniqueOn(6, 'x', 'y_z_w'),
      uniqueOn(7, 'x_y_z', 'w'),
      uniqueOn(8, 'subscribers', 'email'),
    ]
    const names = liveNames(tables)
    expect(names).toHaveLength(tables.length)
    expect(new Set(names).size).toBe(names.length)
  })

  test('keeps the plain name of a pair no other spells, and is the same in any order', () => {
    const tables = [uniqueOn(1, 'team_member', 'email'), uniqueOn(2, 'team', 'member_email')]
    expect(liveNames([...tables, uniqueOn(3, 'subscribers', 'email')])).toEqual([
      'team_member__email_key',
      'team__member_email_key',
      'subscribers_email_key',
    ])
    expect(liveNames(tables.toReversed())).toEqual([
      'team__member_email_key',
      'team_member__email_key',
    ])
  })

  test('a shared-name field holding its index is quiet, and the plain name another left on it is stray', () => {
    const [team] = applyUniqueDefaults([
      uniqueOn(1, 'team_member', 'email'),
      uniqueOn(2, 'team', 'member_email'),
    ]).filter((table) => table.name === 'team')
    expect(uniqueShapeDrift(team!, [held('team__member_email_key')])).toEqual(QUIET)
    expect(uniqueShapeDrift(team!, [held('team_member_email_key')])).toEqual({
      ...QUIET,
      stray: ['team_member_email_key'],
      missing: ['member_email'],
    })
  })

  test('a reader holding no config recognises either name of a field', () => {
    expect(isLiveUniqueIndexName('team__member_email_key', 'team', 'member_email')).toBe(true)
    expect(isLiveUniqueIndexName('team_member_email_key', 'team', 'member_email')).toBe(true)
    expect(isLiveUniqueIndexName('team_member__email_key', 'team', 'member_email')).toBe(false)
  })
})
