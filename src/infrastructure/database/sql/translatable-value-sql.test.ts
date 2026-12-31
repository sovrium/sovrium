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
import { toLanguageMerge } from '@/domain/models/app/tables/translatable-write-service'
import { pgFtsIndexName, pgSearchVectorExpression } from '../schema/command-search-fts-ddl'
import {
  allLanguagesTextSqlOn,
  labelTextSqlOn,
  languageValueDdlOn,
  languageValueSqlOn,
  mergeKeyEqualsSqlOn,
  pgAllLanguagesTextDdl,
} from './translatable-value-sql'
import type { SQL } from 'drizzle-orm'

const ENGINES = { postgres: new PgDialect(), sqlite: new SQLiteDialect() } as const
const statementOn = (dialect: keyof typeof ENGINES, fragment: SQL) =>
  ENGINES[dialect].sqlToQuery(fragment).sql

describe('languageValueSqlOn', () => {
  test('refuses anything but a language code before it reaches a statement', () => {
    expect(() => languageValueSqlOn('postgres', 'name', "en'; DROP TABLE products; --")).toThrow(
      /not a language code/
    )
    expect(() => languageValueSqlOn('sqlite', 'name', 'EN')).toThrow(/not a language code/)
  })

  test('reads one language of the map, as the per-language index spells it', () => {
    expect(statementOn('postgres', languageValueSqlOn('postgres', 'slug', 'en'))).toBe(
      `("slug"->>'en')`
    )
    expect(statementOn('sqlite', languageValueSqlOn('sqlite', 'slug', 'en'))).toBe(
      `json_extract("slug", '$."en"')`
    )
    expect(statementOn('postgres', languageValueSqlOn('postgres', 'slug', 'fr', 'o'))).toBe(
      `("o"."slug"->>'fr')`
    )
  })
})

describe('labelTextSqlOn', () => {
  test('titles a translatable column by its mapped language, any other column as itself', () => {
    const languages = { name: 'en' }
    expect(statementOn('postgres', labelTextSqlOn('postgres', 'name', languages))).toBe(
      `("name"->>'en')`
    )
    expect(statementOn('sqlite', labelTextSqlOn('sqlite', 'name', languages))).toBe(
      `json_extract("name", '$."en"')`
    )
    expect(statementOn('postgres', labelTextSqlOn('postgres', 'sku', languages))).toBe(`"sku"`)
  })

  test('reads a plain column the way the caller asks, and refuses a malformed code', () => {
    const cast = sql`${sql.identifier('ref')}::text`
    expect(statementOn('postgres', labelTextSqlOn('postgres', 'ref', {}, cast))).toBe(`"ref"::text`)
    expect(() => labelTextSqlOn('sqlite', 'name', { name: "en'--" })).toThrow(/not a language code/)
  })
})

describe('languageValueDdlOn', () => {
  test('refuses anything but a language code before it reaches a statement', () => {
    expect(() => languageValueDdlOn('postgres', '"name"', "en') OR 1=1 --")).toThrow(
      /not a language code/
    )
  })

  test('spells the same expression as statement text', () => {
    expect(languageValueDdlOn('postgres', '"slug"', 'en')).toBe(`("slug"->>'en')`)
    expect(languageValueDdlOn('sqlite', '"slug"', 'en')).toBe(`json_extract("slug", '$."en"')`)
  })
})

describe('allLanguagesTextSqlOn', () => {
  test('joins every value of the map, never its keys', () => {
    expect(statementOn('postgres', allLanguagesTextSqlOn('postgres', 'name'))).toBe(
      `(SELECT string_agg(value, ' ') FROM jsonb_each_text("name"))`
    )
    expect(statementOn('sqlite', allLanguagesTextSqlOn('sqlite', 'name'))).toBe(
      `(SELECT group_concat(e.value, ' ') FROM (SELECT "name" AS held) AS l, json_each(l.held) AS e)`
    )
  })

  test.each(['name', 'value', 'type', 'Key', 'path', 'held', 'l', 'e'])(
    "reads the record's own map on SQLite when the field is named %s",
    (field) => {
      const db = new Database(':memory:')
      db.run(`CREATE TABLE products (id INTEGER PRIMARY KEY, "${field}" TEXT)`)
      db.run(`INSERT INTO products ("${field}") VALUES ('{"en":"Chair","fr":"Chaise"}')`)
      const text = statementOn('sqlite', allLanguagesTextSqlOn('sqlite', field))
      expect(db.query(`SELECT ${text} AS words FROM products`).get()).toEqual({
        words: 'Chair Chaise',
      })
    }
  )
})

describe('pgAllLanguagesTextDdl', () => {
  test('reads only the values of the map, never its keys', () => {
    expect(pgAllLanguagesTextDdl('"name"')).toBe(`jsonb_path_query_array("name", '$.*')::text`)
  })
})

describe('the palette index over a translatable column', () => {
  test('reads the text of every language of a map column', () => {
    expect(pgSearchVectorExpression(['sku', 'name'], ['name'])).toBe(
      `to_tsvector('simple', coalesce("sku", '') || ' ' || coalesce(jsonb_path_query_array("name", '$.*')::text, ''))`
    )
  })

  test('names a different index than the same column read as text', () => {
    expect(pgFtsIndexName('products', ['name'], ['name'])).not.toBe(
      pgFtsIndexName('products', ['name'])
    )
  })
})

/** `mergeKeyEqualsSqlOn` on `slug`, as PostgreSQL statement text and parameters. */
const render = (value: unknown) =>
  new PgDialect().sqlToQuery(mergeKeyEqualsSqlOn('postgres', 'slug', value))

describe('mergeKeyEqualsSqlOn', () => {
  test('matches each language through the SQLite expression on SQLite', () => {
    expect(
      new SQLiteDialect().sqlToQuery(mergeKeyEqualsSqlOn('sqlite', 'slug', { en: 'crm' }))
    ).toEqual({ sql: `json_extract("slug", '$."en"') = ?`, params: ['crm'] })
  })

  test('matches a language map one language at a time, never as a whole', () => {
    expect(render({ en: 'crm', fr: 'gestion-clients' })).toEqual({
      sql: `("slug"->>'en') = $1 AND ("slug"->>'fr') = $2`,
      params: ['crm', 'gestion-clients'],
    })
  })

  test('matches a merge on the languages it sets, and a null language on none', () => {
    const expected = { sql: `("slug"->>'en') = $1`, params: ['crm'] }
    expect(render(toLanguageMerge({ en: 'crm', fr: null }, 'en'))).toEqual(expected)
    expect(render({ en: 'crm', fr: null })).toEqual(expected)
  })

  test('a key naming no language text matches no row, never every row', () => {
    const none = { sql: '1 = 0', params: [] }
    expect(render(toLanguageMerge({ en: null }, 'en'))).toEqual(none)
    expect(render(toLanguageMerge({ fr: '' }, 'en'))).toEqual(none)
    expect(render({ en: null })).toEqual(none)
  })

  test('binds any other value as itself, an empty object included', () => {
    expect(render('crm')).toEqual({ sql: `"slug" = $1`, params: ['crm'] })
    expect(render({})).toEqual({ sql: `"slug" = $1`, params: [{}] })
  })
})
