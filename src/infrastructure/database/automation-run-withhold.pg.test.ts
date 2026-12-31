/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The PostgreSQL half of the confidential-run sweep's predicate: every shape a
 * step may keep is judged `true` or `false`, never `NULL`, so `NOT` drops no
 * step. Runs against a PostgreSQL container, with `RUN_PG_MIGRATION_TESTS=1`.
 */

import { SQL } from 'bun'
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { drizzle } from 'drizzle-orm/bun-sql'
import { Effect } from 'effect'
import { runMigrations } from '@/infrastructure/database/drizzle/migrate'
import {
  postgresContainerGate,
  startPostgresTestContainer,
} from '@/infrastructure/database/drizzle/postgres-test-container'
import type { PortableDb } from '@/infrastructure/database/drizzle/db'
import type { StartedPostgreSqlContainer } from '@testcontainers/postgresql'

const dockerReachable = postgresContainerGate(
  'automation-run-withhold.pg',
  Boolean(process.env['RUN_PG_MIGRATION_TESTS'])
)

const NOTE = 'Withheld: this automation keeps its run data confidential.'

describe.skipIf(!dockerReachable)('the confidential-run sweep on PostgreSQL', () => {
  let container: StartedPostgreSqlContainer
  let client: SQL
  let priorDatabaseUrl: string | undefined

  beforeAll(async () => {
    container = await startPostgresTestContainer()
    const url = container.getConnectionUri()
    await Effect.runPromise(runMigrations({ dialect: 'postgres', databaseUrl: url }))
    // The predicate picks its dialect from DATABASE_URL.
    priorDatabaseUrl = process.env['DATABASE_URL']
    process.env['DATABASE_URL'] = url
    client = new SQL(url)
  }, 180_000)

  afterAll(async () => {
    if (priorDatabaseUrl === undefined) delete process.env['DATABASE_URL']
    else process.env['DATABASE_URL'] = priorDatabaseUrl
    await client?.close()
    await container?.stop()
  })

  test('the predicate is total over every shape a step may keep', async () => {
    const shapes: readonly [string, unknown, boolean][] = [
      ['empty', {}, true],
      ['pair', { invoice: 'INV-2026-0047', total: 12 }, true],
      ['exit-only', { exitCode: 0 }, true],
      ['duration-only', { durationMs: 9 }, false],
      ['outline', { exitCode: 0, durationMs: 9 }, false],
    ]
    await client.unsafe(
      `INSERT INTO system.automation_definitions (id, name, trigger, actions) VALUES ('a1', 'archive', '{}'::jsonb, '[]'::jsonb)`
    )
    for (const [name, output] of shapes) {
      await client.unsafe(
        `INSERT INTO system.automation_runs (id, automation_id, status, confidential, created_at) VALUES ($1, 'a1', 'completed', true, now())`,
        [`run-${name}`]
      )
      await client.unsafe(
        `INSERT INTO system.automation_run_steps (id, run_id, action_name, step_index, status, input, output) VALUES ($1, $2, 'step', 0, 'completed', NULL, $3::text::jsonb)`,
        [`run-${name}-0`, `run-${name}`, JSON.stringify(output)]
      )
    }
    // Imported once DATABASE_URL names PostgreSQL: the module picks its tables by dialect.
    const { listRunsHoldingValues } = await import('./automation-run-withhold')
    const db = drizzle({ client }) as unknown as PortableDb
    const found = new Set(await listRunsHoldingValues(db, { note: NOTE, limit: 50 }))
    for (const [name, , holds] of shapes) expect(found.has(`run-${name}`), name).toBe(holds)
  })
})
