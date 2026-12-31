/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { SQL } from 'bun'
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import {
  postgresContainerGate,
  startPostgresTestContainer,
} from '@/infrastructure/database/drizzle/postgres-test-container'
import { postgresTransactionLike } from '../sql/sql-execution'
import { pgFtsIndexStatement } from './command-search-fts-ddl'
import { textCastsAreImmutable } from './command-search-fts-immutability'
import type { StartedPostgreSqlContainer } from '@testcontainers/postgresql'

const dockerReachable = postgresContainerGate(
  'command-search-fts.pg',
  Boolean(process.env['RUN_PG_MIGRATION_TESTS'])
)

describe.skipIf(!dockerReachable)(
  'the search index over the columns a postgres block types (PostgreSQL)',
  () => {
    let container: StartedPostgreSqlContainer
    let client: SQL

    beforeAll(async () => {
      container = await startPostgresTestContainer()
      client = new SQL(container.getConnectionUri(), { max: 1 })
      await client.unsafe(`CREATE TYPE priority AS ENUM ('low', 'high')`)
      await client.unsafe(`CREATE DOMAIN amount AS numeric CHECK (VALUE > 0)`)
      await client.unsafe(
        `CREATE TABLE members (id serial PRIMARY KEY, name text, ref uuid, total amount, level priority, availability tstzrange)`
      )
    }, 120_000)

    afterAll(async () => {
      await client?.close()
      await container?.stop()
    })

    const tx = () => postgresTransactionLike(client)

    test('reads a uuid and a domain over numeric as indexable, and builds the index', async () => {
      expect(await textCastsAreImmutable(tx(), 'members', ['ref', 'total'])).toBe(true)
      const statement = pgFtsIndexStatement({
        queriedRelation: 'members',
        physicalTable: 'members',
        columns: ['name', 'ref', 'total'],
        castColumns: ['ref', 'total'],
      })
      await client.unsafe(statement)
    })

    test.each([['level'], ['availability']])(
      'reads %s as not indexable, as the database would refuse its index',
      async (column) => {
        expect(await textCastsAreImmutable(tx(), 'members', ['ref', column])).toBe(false)
        const statement = pgFtsIndexStatement({
          queriedRelation: 'members',
          physicalTable: 'members',
          columns: ['name', column],
          castColumns: [column],
        })
        await expect(client.unsafe(statement)).rejects.toThrow('IMMUTABLE')
      }
    )

    test('no typed column is indexable without asking', async () => {
      expect(await textCastsAreImmutable(tx(), 'members', [])).toBe(true)
    })
  }
)
