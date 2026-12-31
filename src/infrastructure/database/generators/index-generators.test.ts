/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { derivedIndexName } from '@/domain/models/app/tables/derived-index-service'
import { WARNED_ENGINE_RELATION_NAMES } from '@/domain/models/app/tables/engine-relation-names'
import { languageUniqueIndexName } from '@/domain/models/app/tables/translatable-unique-service'
import { UNIQUE_INDEXES, type TableWithUniqueIndexes } from '../sql/sql-unique-indexes'
import { generateIndexStatements, generateWordSearchIndexDrops } from './index-generators'
import type { Table } from '@/domain/models/app/tables'

const projects = {
  name: 'My Projects',
  fields: [
    { name: 'title', type: 'single-line-text' },
    { name: 'state', type: 'status', options: ['open', 'done'] },
    { name: 'owner', type: 'single-line-text' },
  ],
} as unknown as Table

describe('generateIndexStatements', () => {
  test('makes no index of its own for a plain field: those are derived from the reads', () => {
    const statements = generateIndexStatements(projects, 'postgres')
    expect(statements).toEqual([
      'CREATE INDEX IF NOT EXISTS idx_my_projects_deleted_at ON public.my_projects USING btree (deleted_at)',
    ])
  })

  test('builds each unique rule the defaults listed, under its name, with its condition', () => {
    const table: TableWithUniqueIndexes = {
      ...projects,
      [UNIQUE_INDEXES]: [
        { name: 'uq_owner_title', fields: ['owner', 'title'], where: 'deleted_at IS NULL' },
        { name: 'uq_my_projects_state_owner__1', fields: ['state', 'owner'] },
      ],
    }
    expect(generateIndexStatements(table, 'sqlite')).toEqual([
      'CREATE UNIQUE INDEX IF NOT EXISTS uq_owner_title ON my_projects (owner, title) WHERE deleted_at IS NULL',
      'CREATE UNIQUE INDEX IF NOT EXISTS uq_my_projects_state_owner__1 ON my_projects (state, owner)',
      'CREATE INDEX IF NOT EXISTS idx_my_projects_deleted_at ON my_projects (deleted_at)',
    ])
  })

  test('reads no unique index from a key the app schema no longer has', () => {
    const legacy = {
      ...projects,
      indexes: [{ name: 'idx_owner', fields: ['owner'], unique: true }],
    } as unknown as Table
    expect(generateIndexStatements(legacy, 'postgres').join('\n')).not.toContain('idx_owner')
  })
})

/**
 * Every `(table, field)` pair whose derived names could spell `engineName`: the
 * name cut at each underscore, with and without the `idx_` the structural
 * families start with and the `_key`, `_unique`, `_fk`, `_fulltext` and
 * `_deleted_at` they end with.
 */
const adversarialPairs = (engineName: string): readonly (readonly [string, string])[] => {
  const stems = new Set([engineName])
  for (const prefix of ['idx_', 'sovrium_']) {
    for (const stem of [...stems]) if (stem.startsWith(prefix)) stems.add(stem.slice(prefix.length))
  }
  for (const suffix of ['_key', '_unique', '_fk', '_fulltext', '_deleted_at', '_en', '_id']) {
    for (const stem of [...stems])
      if (stem.endsWith(suffix)) stems.add(stem.slice(0, -suffix.length))
  }
  return [...stems].flatMap((stem) =>
    [...stem.matchAll(/_/g)].map(
      ({ index }) => [stem.slice(0, index), stem.slice(index + 1)] as const
    )
  )
}

/** A table named `table` whose field `field` takes every shape the engine derives an index from. */
const everyIndexedShape = (table: string, field: string): TableWithUniqueIndexes =>
  ({
    name: table,
    fields: [
      { id: 1, name: field, type: 'single-line-text', unique: true },
      { id: 2, name: `${field}_n`, type: 'autonumber' },
      { id: 3, name: `${field}_by`, type: 'user' },
      { id: 4, name: `${field}_body`, type: 'rich-text', fullTextSearch: true },
      { id: 5, name: `${field}_notes`, type: 'long-text', fullTextSearch: true },
      { id: 6, name: `${field}_plain`, type: 'long-text' },
    ],
    [UNIQUE_INDEXES]: [
      { name: `uq_${table}_${field}__0`.slice(0, 60), fields: [field, `${field}_n`] },
    ],
  }) as unknown as TableWithUniqueIndexes

/** The index or constraint names a list of statements creates or drops. */
const namesIn = (statements: readonly string[]): readonly string[] =>
  statements.flatMap((statement) => {
    const named = /(?:INDEX IF NOT EXISTS|INDEX IF EXISTS|ADD CONSTRAINT) ("?)([^\s"]+)\1/.exec(
      statement
    )
    return named?.[2] === undefined ? [] : [named[2].replace(/^public\./, '')]
  })

/*
 * Left out on purpose: the per-language index an earlier version made for an
 * indexed translatable field (`idx_<table>_<field>_<code>`). It is only ever
 * dropped, on PostgreSQL alone, under an unqualified name that resolves in
 * `public`, out of reach of the engine's `auth` and `system` schemas.
 */
describe('the indexes the engine names never take one of its own index names', () => {
  test('on either engine, for every family and every table and field that could spell one', () => {
    const collisions = [...WARNED_ENGINE_RELATION_NAMES].flatMap((engineName) =>
      adversarialPairs(engineName).flatMap(([table, field]) => {
        const shaped = everyIndexedShape(table, field)
        const names = [
          ...(['sqlite', 'postgres'] as const).flatMap((dialect) => [
            ...namesIn(generateIndexStatements(shaped, dialect)),
            ...namesIn(generateWordSearchIndexDrops(shaped, dialect)),
          ]),
          derivedIndexName(table, [field]),
          ...['en', 'id'].map((code) => languageUniqueIndexName(table, field, code)),
        ]
        return names
          .filter((name) => WARNED_ENGINE_RELATION_NAMES.has(name.toLowerCase()))
          .map((name) => `table "${table}" field "${field}" derives "${name}"`)
      })
    )
    expect([...new Set(collisions)]).toEqual([])
  })
})
