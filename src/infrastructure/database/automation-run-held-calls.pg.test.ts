/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The cases of `automation-run-held-calls-cases.test.ts` on a real PostgreSQL testcontainer
 * migrated by the real migrations, with `RUN_PG_MIGRATION_TESTS=1`.
 */

import { SQL } from 'bun'
import { afterAll, beforeAll, describe } from 'bun:test'
import { drizzle } from 'drizzle-orm/bun-sql'
import { Effect } from 'effect'
import { dialectOf } from '@/infrastructure/database/drizzle/layer'
import { runMigrations } from '@/infrastructure/database/drizzle/migrate'
import {
  postgresContainerGate,
  startPostgresTestContainer,
} from '@/infrastructure/database/drizzle/postgres-test-container'
import { heldCallCases } from './automation-run-held-calls-cases.test'
import type { PortableDb } from '@/infrastructure/database/drizzle/db'
import type { StartedPostgreSqlContainer } from '@testcontainers/postgresql'

const dockerReachable = postgresContainerGate(
  'automation-run-held-calls.pg',
  Boolean(process.env['RUN_PG_MIGRATION_TESTS'])
)

describe.skipIf(!dockerReachable)('the runs kept for a held call, on PostgreSQL', () => {
  let container: StartedPostgreSqlContainer
  let client: SQL
  let priorDatabaseUrl: string | undefined

  beforeAll(async () => {
    container = await startPostgresTestContainer()
    const url = container.getConnectionUri()
    await Effect.runPromise(runMigrations({ dialect: 'postgres', databaseUrl: url }))
    // The modules under test pick their tables by dialect when they are imported.
    priorDatabaseUrl = process.env['DATABASE_URL']
    process.env['DATABASE_URL'] = url
    client = new SQL(url)
    await client.unsafe(
      `INSERT INTO system.automation_definitions (id, name, trigger, actions) VALUES ('triage', 'triage', '{}'::jsonb, '[]'::jsonb), ('kept', 'kept', '{}'::jsonb, '[]'::jsonb)`
    )
  }, 180_000)

  afterAll(async () => {
    if (priorDatabaseUrl === undefined) delete process.env['DATABASE_URL']
    else process.env['DATABASE_URL'] = priorDatabaseUrl
    await client?.close()
    await container?.stop()
  })

  heldCallCases(() => ({
    client: drizzle({ client }) as unknown as PortableDb,
    dialect: dialectOf('postgres'),
  }))
})
