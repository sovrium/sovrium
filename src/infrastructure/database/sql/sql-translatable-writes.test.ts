/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { sql, type SQL } from 'drizzle-orm'
import { PgDialect } from 'drizzle-orm/pg-core'
import { SQLiteDialect } from 'drizzle-orm/sqlite-core'
import { toLanguageMerge } from '@/domain/models/app/tables/translatable-write-service'
import { languageMergeInsertSql, languageMergeSql } from './sql-translatable-writes'
import type { LanguageMerge } from '@/domain/models/app/tables/translatable-write-service'

/** A fragment as the dialects take it. */
const asSql = (fragment: Readonly<SQL>): SQL => sql`${fragment}`

const merge = (value: unknown): LanguageMerge => {
  const made = toLanguageMerge(value, 'en')
  if (made === undefined) throw new Error('no merge')
  return made
}

describe('languageMergeSql', () => {
  test('PostgreSQL merges the set languages and binds each removed one', () => {
    const query = new PgDialect().sqlToQuery(
      asSql(languageMergeSql('postgres', 'name', merge({ fr: "Chemise l'été", de: null })))
    )
    expect(query.sql).toContain(`END || $1::text::jsonb)`)
    expect(query.sql).toContain(`- $2::text`)
    expect(query.sql).toContain(`jsonb_typeof("name") = 'object'`)
    expect(query.sql).not.toContain('Chemise')
    expect(query.sql).toStartWith('NULLIF(')
    expect(query.params).toEqual([`{"fr":"Chemise l'été"}`, 'de'])
  })

  test('SQLite applies one merge patch, a removed language as null', () => {
    const query = new SQLiteDialect().sqlToQuery(
      asSql(languageMergeSql('sqlite', 'name', merge({ fr: 'Chemise', de: '' })))
    )
    expect(query.sql).toContain(`json_patch(`)
    expect(query.sql).toContain(`json_type("name") = 'object'`)
    expect(query.sql).toEndWith(`, ?), '{}')`)
    expect(query.params).toEqual(['{"fr":"Chemise","de":null}'])
  })
})

describe('languageMergeInsertSql', () => {
  test('inserts the languages a create sets', () => {
    const query = new SQLiteDialect().sqlToQuery(
      asSql(languageMergeInsertSql('sqlite', merge('Shirt')))
    )
    expect(query.sql).toBe('?')
    expect(query.params).toEqual(['{"en":"Shirt"}'])
  })

  test('inserts NULL when it sets none', () => {
    expect(
      new PgDialect().sqlToQuery(asSql(languageMergeInsertSql('postgres', merge({ fr: null })))).sql
    ).toBe('NULL')
  })
})
