/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import {
  declaredLanguageIndexes,
  formatLanguageDuplicateRefusal,
  generateLanguageUniqueIndexes,
  sharedValuesOf,
  sharedValuesQuery,
} from './sql-language-unique-indexes'
import { stampRecordLanguages } from './sql-translatable-columns'
import type { Table } from '@/domain/models/app/tables'

let originalDatabaseUrl: string | undefined

beforeEach(() => {
  originalDatabaseUrl = process.env.DATABASE_URL
})

afterEach(() => {
  if (originalDatabaseUrl === undefined) delete process.env.DATABASE_URL
  else process.env.DATABASE_URL = originalDatabaseUrl
})

const useSqlite = (): void => {
  delete process.env.DATABASE_URL
}

const usePostgres = (): void => {
  process.env.DATABASE_URL = 'postgres://test:test@localhost:5432/test'
}

/** The guide's places, the slug unique in each of English and French. */
const places = stampRecordLanguages(
  [
    {
      id: 1,
      name: 'places',
      fields: [
        { id: 1, name: 'name', type: 'single-line-text', translatable: true },
        { id: 2, name: 'slug', type: 'single-line-text', translatable: true, unique: true },
      ],
    } as unknown as Table,
  ],
  ['en', 'fr']
)[0]!

describe('declaredLanguageIndexes', () => {
  test('one per declared language of each translatable unique field', () => {
    expect(declaredLanguageIndexes(places)).toEqual([
      { name: 'places_slug_en_key', field: 'slug', code: 'en' },
      { name: 'places_slug_fr_key', field: 'slug', code: 'fr' },
    ])
  })
})

describe('generateLanguageUniqueIndexes', () => {
  test('SQLite reads each language with json_extract, over live rows', () => {
    useSqlite()
    expect(generateLanguageUniqueIndexes(places, 'sqlite')).toEqual([
      `CREATE UNIQUE INDEX IF NOT EXISTS places_slug_en_key ON places (json_extract(slug, '$."en"')) WHERE deleted_at IS NULL`,
      `CREATE UNIQUE INDEX IF NOT EXISTS places_slug_fr_key ON places (json_extract(slug, '$."fr"')) WHERE deleted_at IS NULL`,
    ])
  })

  test('PostgreSQL reads each language with ->>, over live rows', () => {
    usePostgres()
    expect(generateLanguageUniqueIndexes(places, 'postgres')[1]).toBe(
      `CREATE UNIQUE INDEX IF NOT EXISTS places_slug_fr_key ON public.places ((slug->>'fr')) WHERE deleted_at IS NULL`
    )
  })
})

describe('sharedValuesQuery', () => {
  test('groups the live rows by the expression and lists the ids', () => {
    useSqlite()
    const query = sharedValuesQuery('places', `json_extract("slug", '$."fr"')`, 'sqlite')
    expect(query).toContain('group_concat(id')
    expect(query).toContain('deleted_at IS NULL')
    expect(query).toContain('HAVING COUNT(*) > 1')
    usePostgres()
    expect(sharedValuesQuery('places', `("slug"->>'fr')`, 'postgres')).toContain(
      'string_agg(id::text'
    )
  })
})

describe('formatLanguageDuplicateRefusal', () => {
  const values = sharedValuesOf([{ dup_value: 'chemise', dup_ids: '11, 12' }])

  test('names the field, each value with its language and the ids', () => {
    const refusal = formatLanguageDuplicateRefusal({
      tableName: 'products',
      field: 'slug',
      language: 'fr',
      values,
    })
    expect(refusal).toContain('`products.slug`')
    expect(refusal).toContain('"chemise" (fr): records 11, 12')
    expect(refusal).toContain('Nothing has been changed.')
  })

  test('names no language for a collapse', () => {
    const refusal = formatLanguageDuplicateRefusal({ tableName: 'products', field: 'slug', values })
    expect(refusal).toContain('"chemise": records 11, 12')
    expect(refusal).not.toContain('(fr)')
  })
})
