/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The runs naming an erased person that wait stop waiting in the erasure's own
 * transaction: a server stopped right after it finds nothing to go on with, and
 * its next start empties what is left.
 *
 * This file only declares the cases. A test file per engine runs them, since the
 * modules under test pick their tables by dialect as they are imported.
 */

import { beforeEach, expect, test } from 'bun:test'
import { sql } from 'drizzle-orm'
import { Effect } from 'effect'
import { CronScheduler } from '@/application/ports/services/cron-scheduler'
import {
  ACCOUNT_REF,
  INDEXED_REF,
  type RunPeopleApp,
} from '@/domain/models/app/automations/run-named-people-service'
import { Database, type DatabaseService } from '@/infrastructure/database/drizzle/layer'
import { executeRawOn } from '@/infrastructure/database/sql/dialect-execute'
import type { PortableDb } from '@/infrastructure/database/drizzle/db'

/** The modules under test, imported once the engine is known. */
const underTest = async () => ({
  ...(await import('./account-purge')),
  ...(await import('./account-purge-objects')),
  ...(await import('./automation-run-park')),
  ...(await import('../scheduling/register-automation-run-retention')),
})

/** An app that declares no automation any more: its history holds the runs of those it had. */
const app = { name: 'desk', tables: [], automations: [] } as unknown as RunPeopleApp

const CLOSED = 'Cancelled: the values this run waited with were erased with an account.'
const DISCARDED = 'Discarded: the person whose action started it was erased.'
const MINUTE = 60_000

/** `database` whose client opens no transaction: the server stopped once the erasure committed. */
const stopped = (database: DatabaseService): DatabaseService => ({
  ...database,
  client: new Proxy(database.client, {
    get: (target, property) => {
      if (property === 'transaction')
        return () => {
          throw new Error('stopped')
        }
      const held = Reflect.get(target, property) as unknown
      return typeof held === 'function'
        ? (held as (...args: readonly unknown[]) => unknown).bind(target)
        : held
    },
  }) as PortableDb,
})

export const waitingRunCases = (databaseOf: () => DatabaseService) => {
  const run = (query: ReturnType<typeof sql>) =>
    executeRawOn(databaseOf().dialect.kind, databaseOf().client, query)
  const table = (name: string) => databaseOf().dialect.sql.systemTableRef(name)
  const accounts = () => databaseOf().dialect.sql.authTableRef('user')
  const instant = (ms: number) =>
    databaseOf().dialect.kind === 'sqlite' ? ms : new Date(ms).toISOString()

  const names = (runId: string, name: string, record: string) =>
    run(
      sql`INSERT INTO ${table('automation_run_refs')} (run_id, table_name, record_id) VALUES (${runId}, ${name}, ${record})`
    )

  /** A run whose trigger names `person`, started by nobody, its wait over a minute ago. */
  const seed = async (id: string, person: string, status: string) => {
    await run(
      sql`INSERT INTO ${table('automation_runs')} (id, automation_id, status, trigger_data, resume_at, created_at)
          VALUES (${id}, 'a1', ${status}, ${databaseOf().dialect.sql.bindJsonb({ requester: { id: person } })},
            ${status === 'waiting-delay' ? instant(Date.now() - MINUTE) : null}, ${instant(Date.now() - 2 * MINUTE)})`
    )
    await names(id, ACCOUNT_REF, person)
    await names(id, INDEXED_REF, '')
  }
  const asks = (id: string, column: 'run_id' | 'agent_run_id', runId: string) =>
    run(
      sql`INSERT INTO ${table('automation_approval_requests')} (id, ${sql.identifier(column)}, step_index, status, message, created_at)
          VALUES (${id}, ${runId}, 0, 'pending', 'Mia', ${instant(Date.now())})`
    )
  const runs = async () =>
    Object.fromEntries(
      (
        await run(
          sql`SELECT id, status, error, trigger_data IS NULL AS emptied FROM ${table('automation_runs')}`
        )
      ).map((row) => [String(row['id']), [row['status'], row['error'], Boolean(row['emptied'])]])
    )
  const requests = async () =>
    Object.fromEntries(
      (
        await run(sql`SELECT id, status, message FROM ${table('automation_approval_requests')}`)
      ).map((row) => [String(row['id']), [row['status'], row['message']]])
    )
  /** Erase mia on a server that stops as soon as her erasure is committed. */
  const eraseThenStop = async () => {
    const { purgeAccount, liveErasureSeams } = await underTest()
    const live = liveErasureSeams(databaseOf())
    return purgeAccount(
      'mia',
      [],
      {
        name: 'desk',
        auth: { strategies: [] },
        runs: app,
        runsIndexed: true,
      } as unknown as Parameters<typeof purgeAccount>[2],
      { ...live, database: stopped(databaseOf()), removeObjects: () => Promise.resolve() }
    )
  }
  /** What the next start runs in the background, run to its end. */
  const start = async () => {
    const { registerAutomationRunRetentionScheduler } = await underTest()
    let background: Effect.Effect<void, unknown> = Effect.void
    await Effect.runPromise(
      registerAutomationRunRetentionScheduler(app).pipe(
        Effect.provideService(Database, databaseOf()),
        Effect.provideService(CronScheduler, {
          schedule: () => Effect.succeed('daily'),
          runOnce: (callback) =>
            Effect.sync(() => {
              background = callback()
            }),
          cancel: () => Effect.void,
          listJobs: Effect.succeed([]),
        })
      )
    )
    await Effect.runPromise(background)
  }

  beforeEach(async () => {
    for (const name of [
      'automation_approval_requests',
      'automation_run_refs',
      'automation_runs',
      'audit_log',
    ])
      await run(sql`DELETE FROM ${table(name)}`)
    await run(sql`DELETE FROM ${accounts()}`)
    for (const [id, role] of [
      ['boss', 'admin'],
      ['mia', 'member'],
    ])
      await run(
        sql`INSERT INTO ${accounts()} (id, name, email, role, created_at, updated_at)
            VALUES (${id}, ${id}, ${`${id}@desk.example`}, ${role}, ${instant(0)}, ${instant(0)})`
      )
  })

  test('nothing naming her goes on once the erasure is committed, though it stopped there', async () => {
    for (const person of ['mia', 'zoe']) {
      await seed(`${person}-delay`, person, 'waiting-delay')
      await seed(`${person}-approval`, person, 'waiting-approval')
      await asks(`${person}-step`, 'run_id', `${person}-approval`)
      await seed(`${person}-held`, person, 'held')
      await seed(`${person}-agent`, person, 'completed')
      await asks(`${person}-call`, 'agent_run_id', `${person}-agent`)
      await seed(`${person}-ended`, person, 'completed')
    }

    expect((await eraseThenStop())._tag).toBe('Erased')

    expect(await runs()).toEqual({
      'mia-delay': ['cancelled', CLOSED, false],
      'mia-approval': ['cancelled', CLOSED, false],
      'mia-held': ['cancelled', DISCARDED, true],
      'mia-agent': ['completed', null, false],
      'mia-ended': ['completed', null, false],
      'zoe-delay': ['waiting-delay', null, false],
      'zoe-approval': ['waiting-approval', null, false],
      'zoe-held': ['held', null, false],
      'zoe-agent': ['completed', null, false],
      'zoe-ended': ['completed', null, false],
    })
    expect(await requests()).toEqual({
      'mia-step': ['rejected', 'Mia'],
      'mia-call': ['rejected', 'Mia'],
      'zoe-step': ['pending', 'Mia'],
      'zoe-call': ['pending', 'Mia'],
    })
    const { claimDelayedRun } = await underTest()
    const claim = (id: string) =>
      claimDelayedRun(databaseOf().client, { id, now: new Date(), owner: 'server' })
    expect(await claim('mia-delay')).toBeUndefined()
    expect(await claim('zoe-delay')).toBeDefined()
  })

  test('the next start empties them, in an app that declares no automation', async () => {
    await seed('mia-delay', 'mia', 'waiting-delay')
    await seed('mia-agent', 'mia', 'completed')
    await asks('mia-call', 'agent_run_id', 'mia-agent')
    await seed('zoe-ended', 'zoe', 'completed')
    await eraseThenStop()

    await start()

    expect(await runs()).toEqual({
      'mia-delay': ['cancelled', CLOSED, true],
      'mia-agent': ['completed', null, true],
      'zoe-ended': ['completed', null, false],
    })
    expect(await requests()).toEqual({ 'mia-call': ['rejected', null] })
  })
}
