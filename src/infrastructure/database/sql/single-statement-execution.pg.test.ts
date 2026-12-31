/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { SQL } from 'bun'
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { Effect } from 'effect'
import {
  postgresContainerGate,
  startPostgresTestContainer,
} from '@/infrastructure/database/drizzle/postgres-test-container'
import { executeSingleStatement } from './single-statement-execution'
import { postgresTransactionLike } from './sql-execution'
import type { StartedPostgreSqlContainer } from '@testcontainers/postgresql'

const dockerReachable = postgresContainerGate(
  'single-statement-execution.pg',
  Boolean(process.env['RUN_PG_MIGRATION_TESTS'])
)

/** Four inputs PostgreSQL runs as two statements. */
const AUDITED = [
  ['stray_cr', 'SELECT 1 AS a --\r; CREATE TABLE stray_cr (n int)'],
  [
    'stray_bracket',
    "SELECT ARRAY['a]'] AS x; CREATE TABLE stray_bracket (n int); SELECT '1' AS y --'",
  ],
  ['stray_dollar', 'SELECT 1 AS é$a$; CREATE TABLE stray_dollar (n int); SELECT 1 AS é$a$'],
  ['stray_continued', "SELECT E'a'\n'\\'' AS z; CREATE TABLE stray_continued (n int); --'"],
] as const

describe.skipIf(!dockerReachable)(
  'executeSingleStatement on PostgreSQL (the reading bypassed)',
  () => {
    let container: StartedPostgreSqlContainer
    let client: SQL

    beforeAll(async () => {
      container = await startPostgresTestContainer()
      client = new SQL(container.getConnectionUri(), { max: 1 })
    }, 120_000)

    afterAll(async () => {
      await client?.close()
      await container?.stop()
    })

    const tableExists = async (name: string): Promise<boolean> =>
      (
        (await client.unsafe(`SELECT to_regclass($1) IS NOT NULL AS present`, [name])) as Array<{
          present: boolean
        }>
      )[0]?.present === true

    test.each(AUDITED)(
      'the server refuses the audited input and runs nothing (%s)',
      async (stray, input) => {
        const result = await Effect.runPromise(
          Effect.result(
            executeSingleStatement(
              postgresTransactionLike(client),
              `CREATE VIEW v_${stray} AS ${input}`
            )
          )
        )
        expect(result._tag).toBe('Failure')
        expect(await tableExists(stray)).toBe(false)
      }
    )

    test.each([
      ['v_nul_after', 'CREATE VIEW v_nul_after AS SELECT 1 AS n;\u0000DROP TABLE nul_canary'],
      ['v_nul_inside', 'CREATE VIEW v_nul_inside AS SELECT 1 AS n\u0000; DROP TABLE nul_canary'],
    ])('a text holding a NUL runs nothing (%s)', async (view, input) => {
      await client.unsafe('CREATE TABLE IF NOT EXISTS nul_canary (n int)')
      const result = await Effect.runPromise(
        Effect.result(executeSingleStatement(postgresTransactionLike(client), input))
      )
      expect(result._tag).toBe('Failure')
      expect(await tableExists(view)).toBe(false)
      expect(await tableExists('nul_canary')).toBe(true)
    })

    test('runs one statement', async () => {
      const result = await Effect.runPromise(
        Effect.result(
          executeSingleStatement(postgresTransactionLike(client), 'CREATE VIEW v AS SELECT 1 AS n')
        )
      )
      expect(result._tag).toBe('Success')
      expect(await tableExists('v')).toBe(true)
    })
  }
)
