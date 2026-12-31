/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The import's lookup on PostgreSQL: the same names found, the same totals and
 * the same typed values as on SQLite (`import-match-query.test.ts`), where the
 * characters of a name are replaced by another function and a decimal or a day
 * is a type of its own.
 */

import { SQL } from 'bun'
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { sql } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/bun-sql'
import { PER_VALUE_TOTAL_COLUMN } from '@/domain/models/app/pages/data-plan/render-rows-read-service'
import { nameFoldOf, nameSpellings } from '@/domain/models/app/tables/name-fold-service'
import { matchFoldKeyOf } from '@/domain/models/import/match-name-service'
import { dialectOf } from '@/infrastructure/database/drizzle/layer'
import {
  postgresContainerGate,
  startPostgresTestContainer,
} from '@/infrastructure/database/drizzle/postgres-test-container'
import { executeRawOn } from '@/infrastructure/database/sql/dialect-execute'
import { beyondOrganizations } from '@/infrastructure/database/table-queries/statement/tenant-relation'
import { importMatchQuery, type ImportMatchInput } from './import-match-query'
import type { StartedPostgreSqlContainer } from '@testcontainers/postgresql'

const dockerReachable = postgresContainerGate(
  'import-match-query.pg',
  Boolean(process.env['RUN_PG_MIGRATION_TESTS'])
)

const fold = nameFoldOf(matchFoldKeyOf)
const plain = { languages: {} }

describe.skipIf(!dockerReachable)('importMatchQuery on PostgreSQL', () => {
  let container: StartedPostgreSqlContainer
  let client: SQL

  beforeAll(async () => {
    container = await startPostgresTestContainer()
    client = new SQL(container.getConnectionUri())
    await client.unsafe(
      'CREATE TABLE companies (id SERIAL PRIMARY KEY, name TEXT, rate NUMERIC(10,2), since DATE, partner INTEGER, deleted_at TIMESTAMPTZ)'
    )
    await client.unsafe(`INSERT INTO companies (name, rate, since, partner) VALUES
      ('Électricité « Moreau »', 12.50, '2026-01-03', NULL),
      ('Horizon', 3, '2026-01-04', 1),
      ('HORIZON ', 4, NULL, 1),
      ('Иван Петров', 6, NULL, NULL),
      ('Ĳssel ½', 7, NULL, NULL),
      ('Branch 15', 8, NULL, NULL),
      ('Branch 1.5', 9, NULL, NULL),
      ('Branch 1.5', 10, NULL, NULL)`)
  }, 180_000)

  afterAll(async () => {
    await client?.close()
    await container?.stop()
  })

  const read = async (keys: ImportMatchInput['keys']) => {
    const query = importMatchQuery(
      beyondOrganizations(dialectOf('postgres')),
      sql`${sql.identifier('companies')}`,
      { tableName: 'companies', rules: [], perValue: 1, keys }
    )
    const rows = await executeRawOn('postgres', drizzle({ client }), query)
    return rows.map((row) => [row['id'], Number(row[PER_VALUE_TOTAL_COLUMN])])
  }

  test('finds a set of names whatever their case, accents, spaces and signs', async () => {
    const names = ['ELECTRICITE-MOREAU', 'horizon', 'иван петров', 'ijssel 1/2', 'Nobody']
    const values = names.flatMap((name) => nameSpellings(fold, matchFoldKeyOf, name))
    expect(await read([{ ...plain, fields: ['name'], reads: 'text', fold, values }])).toEqual([
      [1, 1],
      [2, 1],
      [3, 1],
      [4, 1],
      [5, 1],
    ])
  })

  test('counts names a sign tells apart each on its own, whatever the fold reads as one', async () => {
    const values = nameSpellings(fold, matchFoldKeyOf, 'branch 1,5')
    expect(await read([{ ...plain, fields: ['name'], reads: 'text', fold, values }])).toEqual([
      [6, 1],
      [7, 2],
    ])
  })

  test('compares a decimal, a day and a key as the values they are', async () => {
    const rate = { ...plain, fields: ['rate'], reads: 'number' as const, values: ['12.5', '3'] }
    const since = { ...plain, fields: ['since'], reads: 'day' as const, values: ['2026-01-04'] }
    const partner = { ...plain, fields: ['partner'], reads: 'key' as const, values: ['1'] }
    expect(await read([rate])).toEqual([
      [1, 1],
      [2, 1],
    ])
    expect(await read([rate, since, partner])).toEqual([[2, 1]])
  })
})
