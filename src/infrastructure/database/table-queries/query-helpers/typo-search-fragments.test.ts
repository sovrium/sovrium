/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { PgDialect } from 'drizzle-orm/pg-core'
import { SQLiteDialect } from 'drizzle-orm/sqlite-core'
import {
  TYPO_SEARCH_OPERATOR,
  type TypoSearchValue,
} from '@/domain/models/app/tables/typo-search-service'
import { typoSearchConditionOn } from './typo-search-fragments'
import type { SQL } from 'drizzle-orm'

const ENGINES = { postgres: new PgDialect(), sqlite: new SQLiteDialect() } as const

const render = (kind: keyof typeof ENGINES, fragment: Readonly<SQL>) =>
  ENGINES[kind].sqlToQuery(fragment as SQL)

const leafOf = (value: TypoSearchValue): Parameters<typeof typoSearchConditionOn>[1] => ({
  field: value.columns[0] ?? 'title',
  operator: TYPO_SEARCH_OPERATOR,
  value,
})

const TABLE_GATE = {
  kind: 'table',
  columns: ['title', 'body'],
  mapColumns: [],
  castColumns: [],
} as const

const leafFor = (neighbours: readonly string[], extra: Partial<TypoSearchValue> = {}) =>
  leafOf({ neighbours, table: 'documents', columns: ['title'], gate: TABLE_GATE, ...extra })

describe('typoSearchConditionOn', () => {
  test('binds the neighbours as ONE value on each engine, never spliced', () => {
    const leaf = leafFor(['facture', 'facure'])
    const pg = render('postgres', typoSearchConditionOn('postgres', leaf))
    const sqlite = render('sqlite', typoSearchConditionOn('sqlite', leaf))
    expect(pg.sql).not.toContain('facture')
    expect(sqlite.sql).not.toContain('facture')
    expect(pg.params).toContain('facture facure')
    expect(sqlite.params).toContain('{"title"} : ("facture" OR "facure")')
  })

  test('re-reads only the searched columns, as whole words, when the index covers one she may not read', () => {
    const all = leafFor(['facture'], { columns: ['title', 'body'] })
    expect(render('postgres', typoSearchConditionOn('postgres', all)).sql).not.toContain('~*')
    const pg = render('postgres', typoSearchConditionOn('postgres', leafFor(['facture'])))
    expect(pg.sql).toContain(
      `to_tsvector('simple', coalesce("title", '') || ' ' || coalesce("body", ''))`
    )
    expect(pg.sql).toContain('CAST("title" AS TEXT) ~*')
    expect(pg.sql).not.toContain('CAST("body" AS TEXT)')
  })

  test('quotes a neighbour for FTS5, so a quote cannot end it', () => {
    expect(render('sqlite', typoSearchConditionOn('sqlite', leafFor(['a"b']))).params).toContain(
      '{"title"} : ("a""b")'
    )
  })

  test('refuses a PostgreSQL index column that is not an identifier, since it is spliced raw', () => {
    const leaf = leafFor(['facture'], {
      gate: { ...TABLE_GATE, columns: ['title", pg_sleep(5), "x'] },
    })
    expect(() => typoSearchConditionOn('postgres', leaf)).toThrow('Invalid column name')
  })

  test('matches nothing when no neighbour or no column is left', () => {
    expect(render('sqlite', typoSearchConditionOn('sqlite', leafFor([]))).sql).toBe('(1 = 0)')
    expect(
      render('postgres', typoSearchConditionOn('postgres', leafFor(['facture'], { columns: [] })))
        .sql
    ).toBe('(1 = 0)')
  })
})
