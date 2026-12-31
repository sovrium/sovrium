/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The undo a run still owes after it ended (a server stopped between closing
 * it and undoing its writes), paid by two sweepers at once on PostgreSQL: two
 * servers sharing the database, each on its own connections. Each write is
 * undone once (one activity entry each, never two) and each record left is
 * named once, the counts of the sweepers' audit entries sum to the journal's
 * size, the journal is gone, and the run keeps the status it was closed with.
 * Pinned against a real
 * PostgreSQL testcontainer migrated by the real migrations, with
 * `RUN_PG_MIGRATION_TESTS=1`.
 */

import { SQL } from 'bun'
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { drizzle } from 'drizzle-orm/bun-sql'
import { Effect } from 'effect'
import { AuditLogRepository } from '@/application/ports/repositories/admin/audit-log-repository'
import { AutomationRunRepository } from '@/application/ports/repositories/automations/automation-run-repository'
import { TableRepository } from '@/application/ports/repositories/tables/table-repository'
import { withinReach } from '@/application/ports/services/organization-boundary'
import { NEUTRAL_REACH } from '@/domain/models/app/auth/organization-reach-service'
import { dialectOf } from '@/infrastructure/database/drizzle/layer'
import { runMigrations } from '@/infrastructure/database/drizzle/migrate'
import {
  postgresContainerGate,
  startPostgresTestContainer,
} from '@/infrastructure/database/drizzle/postgres-test-container'
import type { App } from '@/domain/models/app'
import type { PortableDb } from '@/infrastructure/database/drizzle/db'
import type { StartedPostgreSqlContainer } from '@testcontainers/postgresql'

/** No write undone here carried a file: the repository is never asked. */
const NO_FILES = {} as unknown as TableRepository['Service']

const dockerReachable = postgresContainerGate(
  'automation-run-owed-undo.pg',
  Boolean(process.env['RUN_PG_MIGRATION_TESTS'])
)

const postgres = dialectOf('postgres')

const APP = {
  name: 'corner-shop',
  tables: [{ id: 1, name: 'stock', fields: [{ id: 1, name: 'reserved', type: 'integer' }] }],
  automations: [
    { name: 'restock', triggers: [{ type: 'manual' }], onFailure: 'rollback', actions: [] },
  ],
} as unknown as App

/** One count summed over the sweepers' audit entries. */
const counted = (
  audited: ReadonlyArray<Readonly<Record<'undone' | 'leftAsItWas', unknown>>>,
  key: 'undone' | 'leftAsItWas'
): number => audited.reduce((sum, entry) => sum + Number(entry[key]), 0)

/** How many records the ended run reserved, one journal entry each. */
const WRITES = 40

/** Of those, how many someone else wrote since the run (`run-2`'s), each left as it is. */
const WRITTEN_SINCE = 10

describe.skipIf(!dockerReachable)('an ended run’s owed undo, two sweepers at once', () => {
  let container: StartedPostgreSqlContainer
  let first: SQL
  let second: SQL
  let priorDatabaseUrl: string | undefined

  beforeAll(async () => {
    container = await startPostgresTestContainer()
    const url = container.getConnectionUri()
    await Effect.runPromise(runMigrations({ dialect: 'postgres', databaseUrl: url }))
    // The repository picks its tables by dialect when it is imported.
    priorDatabaseUrl = process.env['DATABASE_URL']
    process.env['DATABASE_URL'] = url
    first = new SQL(url)
    second = new SQL(url)
    await first.unsafe(
      `INSERT INTO system.automation_definitions (id, name, trigger, actions) VALUES ('a1', 'restock', '{}'::jsonb, '[]'::jsonb)`
    )
    await first.unsafe(`CREATE TABLE public.stock (id text PRIMARY KEY, reserved int)`)
  }, 180_000)

  afterAll(async () => {
    if (priorDatabaseUrl === undefined) delete process.env['DATABASE_URL']
    else process.env['DATABASE_URL'] = priorDatabaseUrl
    await first?.close()
    await second?.close()
    await container?.stop()
  })

  /** What each sweeper's audit entry counted: writes undone, records left. */
  const audited: Array<{ readonly undone: unknown; readonly leftAsItWas: unknown }> = []
  const audit = {
    append: (entry: { readonly metadata?: Readonly<Record<string, unknown>> }) =>
      Effect.sync(() => {
        audited.push({
          undone: entry.metadata?.['undone'],
          leftAsItWas: entry.metadata?.['leftAsItWas'],
        })
      }),
  } as unknown as AuditLogRepository['Service']

  /** The run repository's journal members over one sweeper's own connections. */
  const storeOn = async (client: SQL) => {
    const { runWriteJournalMembers } =
      await import('./repositories/automations/automation-run-write-journal-repository-live')
    const db = drizzle({ client }) as unknown as PortableDb
    return Object.fromEntries(
      Object.entries(runWriteJournalMembers).map(([name, member]) => [name, member(db, postgres)])
    ) as unknown as AutomationRunRepository['Service']
  }

  /**
   * An ended run `runId` whose journal holds one update per record, `WRITES` of
   * them; the records in `writtenSince` someone else wrote after the run.
   */
  const endedRunOwing = async (runId: string, writtenSince: ReadonlySet<number> = new Set()) => {
    await first.unsafe(
      `INSERT INTO system.automation_runs (id, automation_id, status, error, created_at)
       VALUES ($1, 'a1', 'failed', 'Interrupted', now())`,
      [runId]
    )
    const previous = JSON.stringify({ before: { reserved: 0 }, after: { reserved: 6 } })
    await Array.from({ length: WRITES }, (_, index) => index + 1).reduce(async (done, seq) => {
      await done
      const recordId = `${runId}:${String(seq)}`
      await first.unsafe(`INSERT INTO public.stock (id, reserved) VALUES ($1, $2)`, [
        recordId,
        writtenSince.has(seq) ? 9 : 6,
      ])
      await first.unsafe(
        `INSERT INTO system.automation_run_writes (id, run_id, seq, table_name, record_id, kind, previous, bytes)
         VALUES ($1, $2, $3, 'stock', $4, 'update', $5, $6)`,
        [`${runId}:e${String(seq)}`, runId, seq, recordId, previous, previous.length]
      )
    }, Promise.resolve())
  }

  /** One sweeper: the run repository's journal members over its own connections. */
  const sweep = async (client: SQL) => {
    const { settleOwedUndos } =
      await import('@/application/use-cases/automations/run/settle-write-journal')
    const store = await storeOn(client)
    return Effect.runPromise(
      settleOwedUndos(APP).pipe(
        Effect.provideService(AutomationRunRepository, store),
        Effect.provideService(TableRepository, NO_FILES),
        Effect.provideService(AuditLogRepository, audit)
      )
    )
  }

  test('each write is undone once, the journal is gone, and the run stays failed', async () => {
    await endedRunOwing('run-1')

    const [a, b] = await Promise.all([sweep(first), sweep(second)])

    expect([...a, ...b]).toContain('run-1')
    // Together the two sweepers counted every write once, and none as left.
    expect(counted(audited, 'undone')).toBe(WRITES)
    expect(counted(audited, 'leftAsItWas')).toBe(0)
    const [left] = (await first.unsafe(
      `SELECT COUNT(*)::int AS n FROM public.stock WHERE id LIKE 'run-1:%' AND reserved <> 0`
    )) as { n: number }[]
    expect(left?.n).toBe(0)
    const [undone] = (await first.unsafe(
      `SELECT COUNT(*)::int AS n FROM system.activity_logs WHERE record_id LIKE 'run-1:%'`
    )) as { n: number }[]
    expect(undone?.n).toBe(WRITES)
    const [journal] = (await first.unsafe(
      `SELECT COUNT(*)::int AS n FROM system.automation_run_writes`
    )) as { n: number }[]
    expect(journal?.n).toBe(0)
    const [run] = (await first.unsafe(
      `SELECT status, error FROM system.automation_runs WHERE id = 'run-1'`
    )) as { status: string; error: string }[]
    expect(run).toEqual({ status: 'failed', error: 'Interrupted' })
  })

  test('with records written since, each is named once, and the audit counts sum to the journal', async () => {
    const since = new Set(Array.from({ length: WRITTEN_SINCE }, (_, index) => index * 4 + 1))
    await endedRunOwing('run-2', since)
    const sweepsBefore = audited.length

    await Promise.all([sweep(first), sweep(second)])

    const audits = audited.slice(sweepsBefore)
    // Each sweeper that undid part of the journal audited it; together, every write once.
    expect(counted(audits, 'undone') + counted(audits, 'leftAsItWas')).toBe(WRITES)
    expect(counted(audits, 'leftAsItWas')).toBe(WRITTEN_SINCE)
    const [kept] = (await first.unsafe(
      `SELECT COUNT(*)::int AS n FROM public.stock WHERE id LIKE 'run-2:%' AND reserved = 9`
    )) as { n: number }[]
    expect(kept?.n).toBe(WRITTEN_SINCE)
    const [journal] = (await first.unsafe(
      `SELECT COUNT(*)::int AS n FROM system.automation_run_writes WHERE run_id = 'run-2'`
    )) as { n: number }[]
    expect(journal?.n).toBe(0)
  })

  test('two undoes of one journal at once name each record left once, across both', async () => {
    const since = new Set(Array.from({ length: WRITTEN_SINCE }, (_, index) => index * 3 + 2))
    await endedRunOwing('run-3', since)
    const { undoRunWrites } =
      await import('@/application/use-cases/automations/run/undo-run-writes')
    const undo = async (client: SQL) =>
      Effect.runPromise(
        undoRunWrites({ store: await storeOn(client), runId: 'run-3', app: APP }).pipe(
          Effect.provideService(TableRepository, NO_FILES),
          withinReach(NEUTRAL_REACH)
        )
      )

    const [a, b] = await Promise.all([undo(first), undo(second)])

    const named = [...a.left, ...b.left].map((record) => record.recordId)
    expect(new Set(named).size).toBe(named.length)
    expect(named.toSorted()).toEqual([...since].map((seq) => `run-3:${String(seq)}`).toSorted())
    expect(a.undone + b.undone).toBe(WRITES - WRITTEN_SINCE)
    const [undone] = (await first.unsafe(
      `SELECT COUNT(*)::int AS n FROM system.activity_logs WHERE record_id LIKE 'run-3:%'`
    )) as { n: number }[]
    expect(undone?.n).toBe(WRITES - WRITTEN_SINCE)
  })
})
