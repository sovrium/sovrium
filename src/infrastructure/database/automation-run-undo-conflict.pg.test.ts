/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The undo of a run's write that meets another transaction, on PostgreSQL's own
 * locks: the undo holds the file it gives back and asks for the record, the
 * other holds the record and asks for the file, and the database stops the undo.
 * It is run again and gives the record its value back; stopped a second time, it
 * leaves the record, and the run's error says which one and why.
 *
 * Runs against a real PostgreSQL testcontainer migrated by the real migrations,
 * with `RUN_PG_MIGRATION_TESTS=1`.
 */

import { SQL } from 'bun'
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { drizzle } from 'drizzle-orm/bun-sql'
import { Effect } from 'effect'
import { TableRepository } from '@/application/ports/repositories/tables/table-repository'
import { withinReach } from '@/application/ports/services/organization-boundary'
import { NEUTRAL_REACH } from '@/domain/models/app/auth/organization-reach-service'
import { dialectOf } from '@/infrastructure/database/drizzle/layer'
import { runMigrations } from '@/infrastructure/database/drizzle/migrate'
import {
  postgresContainerGate,
  startPostgresTestContainer,
} from '@/infrastructure/database/drizzle/postgres-test-container'
import type { RunWriteJournalMethods } from '@/application/ports/repositories/automations/run-write-journal-methods'
import type { App } from '@/domain/models/app'
import type { PortableDb } from '@/infrastructure/database/drizzle/db'
import type { StartedPostgreSqlContainer } from '@testcontainers/postgresql'

const dockerReachable = postgresContainerGate(
  'automation-run-undo-conflict.pg',
  Boolean(process.env['RUN_PG_MIGRATION_TESTS'])
)

const APP = {
  name: 'corner-shop',
  tables: [
    { id: 1, name: 'stock', fields: [{ id: 1, name: 'picture', type: 'single-attachment' }] },
  ],
  automations: [
    { name: 'restock', triggers: [{ type: 'manual' }], onFailure: 'rollback', actions: [] },
  ],
} as unknown as App

const FORMER = 'stock/former.png'

const REPLACING = 'stock/new.png'

describe.skipIf(!dockerReachable)('the undo of a write stopped by another transaction', () => {
  let container: StartedPostgreSqlContainer
  let url: string
  let sessions: SQL
  let priorDatabaseUrl: string | undefined

  beforeAll(async () => {
    container = await startPostgresTestContainer()
    url = container.getConnectionUri()
    await Effect.runPromise(runMigrations({ dialect: 'postgres', databaseUrl: url }))
    // The repository picks its tables by dialect when it is imported.
    priorDatabaseUrl = process.env['DATABASE_URL']
    process.env['DATABASE_URL'] = url
    sessions = new SQL(url, { max: 4 })
    await sessions.unsafe(
      `INSERT INTO system.automation_definitions (id, name, trigger, actions)
       VALUES ('a1', 'restock', '{}'::jsonb, '[]'::jsonb)`
    )
    await sessions.unsafe('CREATE TABLE public.stock (id text PRIMARY KEY, picture varchar(255))')
    await sessions.unsafe(
      `INSERT INTO system.file_storage_metadata (key, bucket, filename, mime_type, size, storage_provider)
       VALUES ($1, 'system', 'former.png', 'image/png', 1, 'database')`,
      [FORMER]
    )
  }, 180_000)

  afterAll(async () => {
    if (priorDatabaseUrl === undefined) delete process.env['DATABASE_URL']
    else process.env['DATABASE_URL'] = priorDatabaseUrl
    await sessions?.close()
    await container?.stop()
  })

  /** A failed run that replaced the picture of each of `records`, one journal entry each. */
  const runThatReplaced = async (runId: string, records: readonly string[]) => {
    await sessions.unsafe(
      `INSERT INTO system.automation_runs (id, automation_id, status, error, created_at)
       VALUES ($1, 'a1', 'failed', 'Interrupted', now())`,
      [runId]
    )
    const previous = JSON.stringify({ before: { picture: FORMER }, after: { picture: REPLACING } })
    await records.reduce(async (done, recordId, index) => {
      await done
      await sessions.unsafe('INSERT INTO public.stock VALUES ($1, $2)', [recordId, REPLACING])
      await sessions.unsafe(
        `INSERT INTO system.automation_run_writes (id, run_id, seq, table_name, record_id, kind, previous, bytes)
         VALUES ($1, $2, $3, 'stock', $4, 'update', $5, $6)`,
        [`${runId}:${recordId}`, runId, index + 1, recordId, previous, previous.length]
      )
    }, Promise.resolve())
  }

  /** Undo `runId` on its own connections; `onStatement` hears each statement as it is sent. */
  const undo = async (runId: string, onStatement: (text: string) => void) => {
    const { runWriteJournalMembers } =
      await import('./repositories/automations/automation-run-write-journal-repository-live')
    const { undoRunWrites, undoSummaryLine } =
      await import('@/application/use-cases/automations/run/undo-run-writes')
    const client = new SQL(url)
    const db = drizzle({ client, logger: { logQuery: onStatement } }) as unknown as PortableDb
    const store = Object.fromEntries(
      Object.entries(runWriteJournalMembers).map(([name, member]) => [
        name,
        member(db, dialectOf('postgres')),
      ])
    ) as unknown as RunWriteJournalMethods
    const tally = await Effect.runPromise(
      undoRunWrites({ store, runId, app: APP }).pipe(
        Effect.provideService(TableRepository, {} as unknown as TableRepository['Service']),
        withinReach(NEUTRAL_REACH)
      )
    )
    await client.close()
    return { tally, line: undoSummaryLine(tally) }
  }

  const picturesOf = async (records: readonly string[]) => {
    const rows = (await sessions.unsafe('SELECT id, picture FROM public.stock')) as {
      id: string
      picture: string
    }[]
    return records.map((id) => rows.find((row) => row.id === id)?.picture)
  }

  test('is run again, and gives the record its value back', async () => {
    await runThatReplaced('run-1', ['1', '2'])
    const askedForRecord = Promise.withResolvers<void>()
    const recordHeld = Promise.withResolvers<void>()
    // Another transaction holds record 2, then asks for the file the undo holds.
    const other = sessions.begin(async (tx) => {
      await tx.unsafe("SET LOCAL deadlock_timeout = '60s'")
      await tx.unsafe("SELECT id FROM public.stock WHERE id = '2' FOR UPDATE")
      recordHeld.resolve()
      await askedForRecord.promise
      await tx.unsafe('SELECT key FROM system.file_storage_metadata WHERE key = $1 FOR UPDATE', [
        FORMER,
      ])
    })
    await recordHeld.promise

    const asked: string[] = []
    const { tally, line } = await undo('run-1', (text) => {
      if (!text.includes('"stock"') || !text.includes('FOR UPDATE')) return
      asked.push(text)
      askedForRecord.resolve()
    })
    await other

    // Record 2 was asked for twice, record 1 once.
    expect(asked).toHaveLength(3)
    expect(tally).toEqual({ undone: 2, left: [] })
    expect(line).toBe('2 record writes undone, 0 left as it was')
    expect(await picturesOf(['1', '2'])).toEqual([FORMER, FORMER])
  }, 60_000)

  test('stopped a second time, leaves the record and says so in the run', async () => {
    await runThatReplaced('run-2', ['3', '4'])
    // Whatever is asked of record 4 is stopped, as the database stops a transaction in a circle.
    await sessions.unsafe('CREATE SEQUENCE public.stopped')
    await sessions.unsafe(
      `CREATE FUNCTION public.stop_it() RETURNS trigger LANGUAGE plpgsql AS $$
       BEGIN
         PERFORM nextval('public.stopped');
         RAISE EXCEPTION 'deadlock detected' USING ERRCODE = '40P01';
       END $$`
    )
    await sessions.unsafe(
      `CREATE TRIGGER stop_it BEFORE UPDATE ON public.stock
       FOR EACH ROW WHEN (OLD.id = '4') EXECUTE FUNCTION public.stop_it()`
    )

    const { tally, line } = await undo('run-2', () => undefined)

    const [tried] = await sessions.unsafe('SELECT last_value::int AS times FROM public.stopped')
    expect(tried.times).toBe(2)
    expect(tally).toEqual({
      undone: 1,
      left: [{ tableName: 'stock', recordId: '4', stopped: true }],
    })
    expect(line).toBe(
      '1 record write undone, 1 left as it was: stock 4 (its undo was stopped twice by another write)'
    )
    expect(await picturesOf(['3', '4'])).toEqual([FORMER, REPLACING])
  }, 60_000)
})
