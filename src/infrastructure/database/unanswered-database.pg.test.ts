/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * One count of a change stopped by its own time limit, on a PostgreSQL that
 * answers: the readings after it are made, and so is the copy of the values.
 *
 * Runs against a real PostgreSQL testcontainer with `RUN_PG_MIGRATION_TESTS=1`.
 */

import { SQL } from 'bun'
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { Effect } from 'effect'
import {
  postgresContainerGate,
  startPostgresTestContainer,
} from '@/infrastructure/database/drizzle/postgres-test-container'
import { copyTakenValues } from './dropped-data-copy'
import { countLiveRecords } from './live-record-counts'
import { withinOneChange } from './unanswered-database'
import type { StartedPostgreSqlContainer } from '@testcontainers/postgresql'

const dockerReachable = postgresContainerGate(
  'unanswered-database.pg',
  Boolean(process.env['RUN_PG_MIGRATION_TESTS'])
)

describe.skipIf(!dockerReachable)('a count stopped by its time limit, on PostgreSQL', () => {
  const state: { container?: StartedPostgreSqlContainer; client?: SQL } = {}

  beforeAll(async () => {
    state.container = await startPostgresTestContainer()
    state.client = new SQL(state.container.getConnectionUri(), { max: 1 })
    await state.client.unsafe('CREATE TABLE clients (id INTEGER PRIMARY KEY, note TEXT)')
    await state.client.unsafe("INSERT INTO clients VALUES (1, 'Late')")
  }, 120_000)

  afterAll(async () => {
    await state.client?.close()
    await state.container?.stop()
  })

  test('leaves the database read for the rest of the change, and the copy is made', async () => {
    const databaseUrl = state.container?.getConnectionUri() ?? ''
    const config = { dialect: 'postgres' as const, databaseUrl }
    const count = () => Effect.runPromise(countLiveRecords(config, [{ table: 'clients' }]))
    await withinOneChange(async () => {
      // Another session holds the table for the whole of the first count.
      const stopped = await state.client?.begin(async (tx) => {
        await tx.unsafe('LOCK TABLE clients IN ACCESS EXCLUSIVE MODE')
        return count()
      })
      expect(stopped).toEqual([null])
      expect(await count()).toEqual([1])
      const before = { name: 'note', type: 'single-line-text' }
      const leaving = [{ table: 'clients', column: 'note', before, after: undefined }]
      expect(await Effect.runPromise(copyTakenValues(config, leaving))).toEqual([
        {
          count: 1,
          copy: { table: 'clients', column: 'note', rows: [{ id: 1, value: 'Late' }] },
        },
      ])
    })
  }, 30_000)
})
