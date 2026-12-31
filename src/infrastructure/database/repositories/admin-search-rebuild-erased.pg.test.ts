/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The cases of `admin-search-rebuild-erased-cases.test.ts` on a real PostgreSQL testcontainer
 * migrated by the real migrations, with `RUN_PG_MIGRATION_TESTS=1`, and the one only
 * PostgreSQL has: a rebuild that writes while the erasure is still open.
 */

import { SQL } from 'bun'
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { drizzle } from 'drizzle-orm/bun-sql'
import { Effect } from 'effect'
import { dialectOf } from '@/infrastructure/database/drizzle/layer'
import { runMigrations } from '@/infrastructure/database/drizzle/migrate'
import {
  postgresContainerGate,
  startPostgresTestContainer,
} from '@/infrastructure/database/drizzle/postgres-test-container'
import { indexed, rebuild, rebuildCases } from './admin-search-rebuild-erased-cases.test'
import type { PortableDb } from '@/infrastructure/database/drizzle/db'
import type { StartedPostgreSqlContainer } from '@testcontainers/postgresql'

const dockerReachable = postgresContainerGate(
  'admin-search-rebuild-erased.pg',
  Boolean(process.env['RUN_PG_MIGRATION_TESTS'])
)

describe.skipIf(!dockerReachable)(
  'a rebuild of the search index as an account is erased, on PostgreSQL',
  () => {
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
        `INSERT INTO system.automation_definitions (id, name, trigger, actions) VALUES ('a1', 'note', '{}'::jsonb, '[]'::jsonb)`
      )
    }, 180_000)

    afterAll(async () => {
      if (priorDatabaseUrl === undefined) delete process.env['DATABASE_URL']
      else process.env['DATABASE_URL'] = priorDatabaseUrl
      await client?.close()
      await container?.stop()
    })

    const database = () => ({
      client: drizzle({ client }) as unknown as PortableDb,
      dialect: dialectOf('postgres'),
    })
    rebuildCases(database)

    test('a rebuild meeting an erasure still open waits for it, then writes no row for her account', async () => {
      let rebuilt: Promise<void> | undefined
      await client.begin(async (erasure) => {
        await erasure`SELECT id FROM auth."user" WHERE id = 'mia' FOR UPDATE`
        await erasure`DELETE FROM system._admin_search_index WHERE entity_id = 'mia'`
        rebuilt = rebuild(database())
        await Bun.sleep(500)
        await erasure`DELETE FROM auth."user" WHERE id = 'mia'`
      })
      await rebuilt
      expect((await indexed(database())).filter((row) => row.startsWith('user '))).toEqual([
        'user boss: boss@desk.example',
      ])
    })
  }
)
