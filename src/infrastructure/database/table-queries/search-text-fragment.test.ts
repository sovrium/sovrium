/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Database } from 'bun:sqlite'
import { describe, expect, test } from 'bun:test'
import { sql } from 'drizzle-orm'
import { PgDialect } from 'drizzle-orm/pg-core'
import { SQLiteDialect } from 'drizzle-orm/sqlite-core'
import { plainLetters } from '@/domain/kernel/matching/plain-letters'
import { pageSearchCondition } from '@/domain/models/app/tables/page-search-service'
import { SEARCH_TEXT_OPERATOR } from '@/domain/models/app/tables/record-search-filter-service'
import {
  EVERY_LANGUAGE,
  translatedCondition,
} from '@/domain/models/app/tables/translatable-query-service'
import { WORD_SEARCH_OPERATOR } from '@/domain/models/app/tables/word-search-service'
import { dialectSqlStrategyFor } from '@/infrastructure/database/sql/dialect-sql-strategy'
import { buildUserFilterConditions, type FilterNode } from './query-helpers/aggregation-helpers'
import { searchTextFragment } from './search-text-fragment'
import { beyondOrganizations } from './statement/tenant-relation'
import type { SQL } from 'drizzle-orm'

const on = (kind: 'postgres' | 'sqlite') =>
  beyondOrganizations({ kind, sql: dialectSqlStrategyFor(kind) })

const TEXTS = [
  'Élodie Trédier',
  'Elodie Roux',
  'ÉLODIE MARTIN',
  'Zdeněk Trédier',
  'FRANÇOIS Lebœuf',
  'ДМИТРИЙ Орлов',
  'ΟΔΟΣ',
  'Straße',
  'Été [a-z] solde',
  'Été 2* a.b',
  'Été axb ?',
  'Sale 50%_off C:\\temp',
  'a-b^c]d',
] as const

const TERMS = [
  ...['elodie', 'ÉLODIE', 'e\u0301lodie', 'zdenek tredier', 'françois', 'leboeuf', 'lebœuf'],
  ...['дмитрий', 'οδος', 'strasse', 'STRASSE', 'STRAßE', 'ete [a-z]', 'ete 2*', 'a.b', 'axb ?'],
  ...['*', '?', '%', '_', '50%_', 'c:\\temp', '^ete', 'b^c]', 'a-b', 'nobody', 'a_b'],
]

/** The texts the browser's comparison keeps for `term`. */
const inTheBrowser = (term: string) =>
  TEXTS.filter((text) => plainLetters(text).includes(plainLetters(term)))

const bySqlite = (term: string, texts: readonly string[] = TEXTS) => {
  const db = new Database(':memory:')
  db.run('CREATE TABLE t (id INTEGER PRIMARY KEY, label TEXT)')
  texts.forEach((text) => db.run('INSERT INTO t (label) VALUES (?)', [text]))
  const where = new SQLiteDialect().sqlToQuery(
    searchTextFragment(on('sqlite'), sql`${sql.identifier('label')}`, term) as SQL
  )
  return db
    .query<{ label: string }, string[]>(`SELECT label FROM t WHERE ${where.sql} ORDER BY id`)
    .all(...(where.params as string[]))
    .map(({ label }) => label)
}

/** The query PostgreSQL is given for `term`. */
const byPostgres = (term: string) =>
  new PgDialect().sqlToQuery(
    searchTextFragment(on('postgres'), sql`${sql.identifier('label')}`, term) as SQL
  )

/** The texts kept by the regular expression PostgreSQL is given, read here. */
const byRegex = (term: string) => {
  const { params } = byPostgres(term)
  return TEXTS.filter((text) => new RegExp(String(params[0])).test(text))
}

describe('searchTextFragment', () => {
  test.each(TERMS)('%s finds the same texts in both databases and in the browser', (term) => {
    expect(bySqlite(term)).toEqual(inTheBrowser(term))
    expect(byRegex(term)).toEqual(inTheBrowser(term))
  })

  test('finds the accented and the plain together', () => {
    expect(bySqlite('elodie')).toEqual(['Élodie Trédier', 'Elodie Roux', 'ÉLODIE MARTIN'])
    expect(bySqlite('ÉLODIE')).toEqual(bySqlite('elodie'))
    expect(bySqlite('leboeuf')).toEqual([])
  })

  test('answers the longest term a search accepts', () => {
    expect(bySqlite('ő'.repeat(500))).toEqual([])
  })

  test('finds a text stored in two pieces when the term is typed the same way', () => {
    const stored = [
      'E\u0301lodie Leroy',
      '\u00c9lodie Tr\u00e9dier',
      'E\u0301 100%',
      'E\u0301 1000',
    ]
    expect(bySqlite('e\u0301lodie', stored)).toEqual([stored[0]!, stored[1]!])
    expect(bySqlite('e\u0301 100%', stored)).toEqual([stored[2]!])
    const { sql: text, params } = new PgDialect().sqlToQuery(
      searchTextFragment(on('postgres'), sql`${sql.identifier('label')}`, 'e\u0301%') as SQL
    )
    expect(text).toBe(
      `(CAST("label" AS TEXT) ~ $1 OR lower(CAST("label" AS TEXT)) LIKE lower($2) ESCAPE '\\')`
    )
    expect(params[1]).toBe('%e\u0301\\%%')
  })

  test('a long term is held against its opening letters first on PostgreSQL', () => {
    expect(byPostgres('z'.repeat(32)).params).toHaveLength(1)
    const { sql: text, params } = byPostgres(`${'é.'.repeat(16)}fin`)
    expect(text).toBe('(CAST("label" AS TEXT) ~ $1 AND CAST("label" AS TEXT) ~ $2)')
    const [opening, whole] = params.map(String)
    expect(whole).toStartWith(opening ?? '-')
    expect(new RegExp(opening ?? '').test('É.'.repeat(16))).toBe(true)
    expect(new RegExp(opening ?? '').test('É.'.repeat(15))).toBe(false)
    expect(new RegExp(whole ?? '').test(`${'E.'.repeat(16)}FIN`)).toBe(true)
  })

  test('binds the term, and calls no function on PostgreSQL', () => {
    const { sql: text, params } = new PgDialect().sqlToQuery(
      searchTextFragment(on('postgres'), sql`${sql.identifier('label')}`, 'zz') as SQL
    )
    expect(text).toBe('CAST("label" AS TEXT) ~ $1')
    expect(params).toHaveLength(1)
  })
})

const pg = (node: unknown) =>
  new PgDialect().sqlToQuery(
    buildUserFilterConditions(on('postgres'), { and: [node as FilterNode] })[0] as SQL
  ).sql

const sqlite = (node: unknown) =>
  new SQLiteDialect().sqlToQuery(
    buildUserFilterConditions(on('sqlite'), { and: [node as FilterNode] })[0] as SQL
  ).sql

describe('the search leaves the WHERE builder reads', () => {
  test('a term over a field, over every language of a field, and of a page search', () => {
    const leaf = { operator: SEARCH_TEXT_OPERATOR, value: 'été' }
    expect(pg({ field: 'title', ...leaf })).toBe('CAST("title" AS TEXT) ~ $1')
    expect(pg(translatedCondition('title', leaf, EVERY_LANGUAGE))).toBe(
      'CAST((SELECT string_agg(value, \' \') FROM jsonb_each_text("title")) AS TEXT) ~ $1'
    )
    expect(pg(pageSearchCondition({ term: 'été', fields: ['title', 'body'] }))).toBe(
      '(CAST("title" AS TEXT) ~ $1 OR CAST("body" AS TEXT) ~ $2)'
    )
  })

  test('a word search of a table without a full-text index on SQLite', () => {
    const value = { query: 'été', table: 'notes', mirrored: false }
    expect(sqlite({ field: 'body', operator: WORD_SEARCH_OPERATOR, value })).toContain('GLOB')
  })

  test("a filter's contains compares accents as written", () => {
    expect(pg({ field: 'title', operator: 'contains', value: 'été' })).toContain('LIKE lower($1)')
  })
})
