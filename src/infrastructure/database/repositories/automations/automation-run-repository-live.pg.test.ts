/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The end of a run on PostgreSQL: its status, the steps it ran and the refs it
 * read land together or not at all, so a run is never shown as ended without
 * its steps. Pinned against a real PostgreSQL testcontainer migrated by the
 * real migrations, with `RUN_PG_MIGRATION_TESTS=1`.
 */

import { SQL } from 'bun'
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { drizzle } from 'drizzle-orm/bun-sql'
import { Effect } from 'effect'
import { AutomationRunRepository } from '@/application/ports/repositories/automations/automation-run-repository'
import { RunOwner } from '@/application/ports/services/run-owner'
import { Database, dialectOf } from '@/infrastructure/database/drizzle/layer'
import { runMigrations } from '@/infrastructure/database/drizzle/migrate'
import {
  postgresContainerGate,
  startPostgresTestContainer,
} from '@/infrastructure/database/drizzle/postgres-test-container'
import type { PortableDb } from '@/infrastructure/database/drizzle/db'
import type { StartedPostgreSqlContainer } from '@testcontainers/postgresql'

const dockerReachable = postgresContainerGate(
  'automation-run-repository-live.pg',
  Boolean(process.env['RUN_PG_MIGRATION_TESTS'])
)

type FinaliseInput = Parameters<(typeof AutomationRunRepository.Service)['finaliseRun']>[0]

/** The end of a run that ran one step and read one order. */
const ended = (id: string): FinaliseInput => ({
  id,
  status: 'completed',
  completedAt: new Date('2026-12-08T09:00:01Z'),
  steps: [{ actionName: 'summarise', stepIndex: 0, status: 'success' }],
  refs: [{ table: 'orders', record: '42' }],
})

describe.skipIf(!dockerReachable)('the end of a run on PostgreSQL', () => {
  let container: StartedPostgreSqlContainer
  let client: SQL
  let priorDatabaseUrl: string | undefined

  beforeAll(async () => {
    container = await startPostgresTestContainer()
    const url = container.getConnectionUri()
    await Effect.runPromise(runMigrations({ dialect: 'postgres', databaseUrl: url }))
    // The repository picks its tables by dialect when it is imported.
    priorDatabaseUrl = process.env['DATABASE_URL']
    process.env['DATABASE_URL'] = url
    client = new SQL(url)
    await client.unsafe(
      `INSERT INTO system.automation_definitions (id, name, trigger, actions) VALUES ('a1', 'nightly-digest', '{}'::jsonb, '[]'::jsonb)`
    )
  }, 180_000)

  afterAll(async () => {
    if (priorDatabaseUrl === undefined) delete process.env['DATABASE_URL']
    else process.env['DATABASE_URL'] = priorDatabaseUrl
    await client?.close()
    await container?.stop()
  })

  const finalise = async (input: FinaliseInput) => {
    const { AutomationRunRepositoryLive } = await import('./automation-run-repository-live')
    return Effect.runPromise(
      Effect.flatMap(AutomationRunRepository, (runs) => runs.finaliseRun(input)).pipe(
        Effect.provide(AutomationRunRepositoryLive),
        Effect.provideService(Database, {
          client: drizzle({ client }) as unknown as PortableDb,
          dialect: dialectOf('postgres'),
        }),
        Effect.provideService(RunOwner, {
          name: 'a7c1e0f2b3d4c5e6.0123456789abcdef.00000000000000aa',
        })
      )
    )
  }

  const openRun = async (id: string) => {
    await client.unsafe(
      `INSERT INTO system.automation_runs (id, automation_id, status, created_at) VALUES ($1, 'a1', 'running', now())`,
      [id]
    )
  }

  const countOf = async (table: string, runId: string): Promise<number> => {
    const [row] = (await client.unsafe(
      `SELECT count(*)::int AS n FROM system.${table} WHERE run_id = $1`,
      [runId]
    )) as { n: number }[]
    return row?.n ?? 0
  }

  const statusOf = async (runId: string): Promise<string | undefined> => {
    const [row] = (await client.unsafe(`SELECT status FROM system.automation_runs WHERE id = $1`, [
      runId,
    ])) as { status: string }[]
    return row?.status
  }

  test('a run ends with its step and its ref', async () => {
    await openRun('run-healthy')
    const run = await finalise(ended('run-healthy'))
    expect(run?.status).toBe('completed')
    expect(await countOf('automation_run_steps', 'run-healthy')).toBe(1)
    // The ref, and the mark saying who the run names was indexed
    expect(await countOf('automation_run_refs', 'run-healthy')).toBe(2)
  })

  test('steps that cannot be written leave the status unchanged and write no refs', async () => {
    await openRun('run-refused')
    await client.unsafe(`
      CREATE OR REPLACE FUNCTION system.refuse_run_steps() RETURNS trigger AS $$
      BEGIN
        RAISE EXCEPTION 'run step history is unavailable';
      END;
      $$ LANGUAGE plpgsql
    `)
    await client.unsafe(
      `CREATE TRIGGER refuse_run_steps BEFORE INSERT ON system.automation_run_steps FOR EACH STATEMENT EXECUTE FUNCTION system.refuse_run_steps()`
    )
    try {
      await expect(finalise(ended('run-refused'))).rejects.toBeDefined()
    } finally {
      await client.unsafe('DROP TRIGGER refuse_run_steps ON system.automation_run_steps')
    }
    expect(await statusOf('run-refused')).toBe('running')
    expect(await countOf('automation_run_steps', 'run-refused')).toBe(0)
    expect(await countOf('automation_run_refs', 'run-refused')).toBe(0)
  })
})
