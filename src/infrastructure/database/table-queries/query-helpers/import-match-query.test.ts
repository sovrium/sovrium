/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Database as SqliteDatabase } from 'bun:sqlite'
import { describe, expect, test } from 'bun:test'
import { sql } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/bun-sqlite'
import { PER_VALUE_TOTAL_COLUMN } from '@/domain/models/app/pages/data-plan/render-rows-read-service'
import { nameFoldOf, nameSpellings } from '@/domain/models/app/tables/name-fold-service'
import { matchFoldKeyOf } from '@/domain/models/import/match-name-service'
import { dialectOf } from '@/infrastructure/database/drizzle/layer'
import { beyondOrganizations } from '@/infrastructure/database/table-queries/statement/tenant-relation'
import { importMatchQuery, type ImportMatchInput } from './import-match-query'

const COMPANIES = [
  [1, 'Électricité Moreau', 'Lyon', 12.5, null],
  [2, 'Horizon', 'Paris', 3, null],
  [3, 'HORIZON ', 'Nice', 4, null],
  [4, 'Brasserie du Port', 'Brest', 5, null],
  [5, 'Brasserie du Port', 'Brest', 5, '2026-01-01'],
  [6, 'Иван Петров', 'Tula', 6, null],
  [7, 'Hidden Harbour', 'secret', 7, null],
  [8, 'Branch 15', 'Brest', 8, null],
  [9, 'Branch 1.5', 'Brest', 9, null],
  [10, 'Branch 1.5', 'Brest', 10, null],
] as const

const read = (input: Pick<ImportMatchInput, 'keys'> & Partial<ImportMatchInput>) => {
  const client = new SqliteDatabase(':memory:')
  client.run(
    'CREATE TABLE companies (id INTEGER PRIMARY KEY, name TEXT, city TEXT, rate REAL, deleted_at TEXT)'
  )
  COMPANIES.forEach((row) => client.run('INSERT INTO companies VALUES (?, ?, ?, ?, ?)', [...row]))
  const query = importMatchQuery(
    beyondOrganizations(dialectOf('sqlite')),
    sql`${sql.identifier('companies')}`,
    { tableName: 'companies', rules: [], perValue: 2, ...input }
  )
  return drizzle({ client })
    .all<Record<string, unknown>>(query)
    .map((row) => [row['id'], row[PER_VALUE_TOTAL_COLUMN]])
}

const fold = nameFoldOf(matchFoldKeyOf)
const named = (...names: readonly string[]) => ({
  fields: ['name'],
  reads: 'text' as const,
  languages: {},
  fold,
  values: names.flatMap((name) => nameSpellings(fold, matchFoldKeyOf, name)),
})

describe('importMatchQuery', () => {
  test('finds a set of names whatever their case, accents, spaces and signs', () => {
    expect(read({ keys: [named('ELECTRICITE-MOREAU', 'иван петров', 'Nobody')] })).toEqual([
      [1, 1],
      [6, 1],
    ])
  })

  test('counts names a sign tells apart each on its own, whatever the fold reads as one', () => {
    expect(read({ keys: [named('branch 1,5')], perValue: 1 })).toEqual([
      [8, 1],
      [9, 2],
    ])
  })

  test('counts the records of one text, and leaves out the ones in the trash', () => {
    expect(read({ keys: [named('horizon', 'brasserie du port')], perValue: 1 })).toEqual([
      [2, 1],
      [3, 1],
      [4, 1],
    ])
  })

  test('neither returns nor counts a record the reader may not read', () => {
    const rules = [{ field: 'city', operator: 'eq', value: 'Paris' }]
    expect(read({ keys: [named('Horizon', 'Hidden Harbour')], rules })).toEqual([[2, 1]])
  })

  test('holds a record to every key at once', () => {
    const city = {
      fields: ['city'],
      reads: 'text' as const,
      languages: {},
      values: ['Lyon', 'Paris'],
    }
    const rate = {
      fields: ['rate'],
      reads: 'number' as const,
      languages: {},
      values: ['12.50', '4'],
    }
    expect(read({ keys: [city, rate] })).toEqual([[1, 1]])
  })
})
