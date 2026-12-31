/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * A run its trigger keeps nothing of stays while one of its agents holds a call
 * for approval, and goes with the daily run sweep once nobody has to answer it
 * any more.
 *
 * This file only declares the cases. A test file per engine runs them, since the
 * modules under test pick their tables by dialect as they are imported.
 */

import { beforeEach, expect, test } from 'bun:test'
import { sql } from 'drizzle-orm'
import { Effect } from 'effect'
import { RunOwner } from '@/application/ports/services/run-owner'
import { dropEndedRunHistory } from '@/application/use-cases/automations/run/run-history-drop'
import { ACCOUNT_REF, HELD_ROW_REF } from '@/domain/models/app/automations/run-named-people-service'
import { Database, type DatabaseService } from '@/infrastructure/database/drizzle/layer'
import { executeRawOn } from '@/infrastructure/database/sql/dialect-execute'
import type { RunPeopleApp } from '@/domain/models/app/automations/run-named-people-service'
import type { Trigger } from '@/domain/models/app/automations/trigger'

const NONE = { type: 'webhook', path: 'desk', history: 'none' } as unknown as Trigger
const MINIMAL = { ...NONE, history: 'minimal' } as unknown as Trigger

const app = {
  tables: [],
  automations: [
    { name: 'triage', triggers: [NONE] },
    { name: 'kept', triggers: [{ type: 'webhook', path: 'kept' }] },
  ],
} as unknown as RunPeopleApp

/** The modules under test, imported once the engine is known. */
const underTest = async () => ({
  ...(await import('./account-purge-run-people')),
  ...(await import('./automation-run-retention')),
  ...(await import('./repositories/automations/automation-run-repository-live')),
})

const ENDED = Date.now() - 60_000
const HOUR = 3_600_000

export const heldCallCases = (databaseOf: () => DatabaseService) => {
  const run = (query: ReturnType<typeof sql>) =>
    executeRawOn(databaseOf().dialect.kind, databaseOf().client, query)
  const table = (name: string) => databaseOf().dialect.sql.systemTableRef(name)
  const json = (value: unknown) => databaseOf().dialect.sql.bindJsonb(value)
  const instant = (ms: number) =>
    databaseOf().dialect.kind === 'sqlite' ? ms : new Date(ms).toISOString()

  /** A run that succeeded, with a step, indexed as naming mia. */
  const ended = async (id: string, automation = 'triage', status = 'completed') => {
    await run(
      sql`INSERT INTO ${table('automation_runs')} (id, automation_id, trigger_name, status, trigger_data, started_at, completed_at, created_at)
          VALUES (${id}, ${automation}, 'webhook', ${status}, ${json({ requester: { id: 'mia' } })}, ${instant(ENDED - 500)}, ${instant(ENDED)}, ${instant(ENDED)})`
    )
    await run(
      sql`INSERT INTO ${table('automation_run_steps')} (id, run_id, action_name, step_index, status) VALUES (${`${id}-0`}, ${id}, 'ask', 0, 'completed')`
    )
    await run(
      sql`INSERT INTO ${table('automation_run_refs')} (run_id, table_name, record_id) VALUES (${id}, ${ACCOUNT_REF}, 'mia')`
    )
  }
  /** The call an agent of `id` holds. */
  const holds = (id: string, status = 'pending', expiresAt = Date.now() + HOUR) =>
    run(
      sql`INSERT INTO ${table('automation_approval_requests')} (id, agent_run_id, step_index, status, message, action_payload, expires_at, created_at)
          VALUES (${`call-${id}`}, ${id}, 0, ${status}, 'Mia', ${json({ to: 'mia@desk.example' })}, ${instant(expiresAt)}, ${instant(ENDED)})`
    )
  /** The run `id` as it ends, by its trigger's `history`. */
  const drop = async (id: string, trigger: Trigger, handRefsTo?: string) => {
    const { AutomationRunRepositoryLive } = await underTest()
    return Effect.runPromise(
      dropEndedRunHistory(trigger, 'success', { id, handRefsTo }).pipe(
        Effect.provide(AutomationRunRepositoryLive),
        Effect.provideService(Database, databaseOf()),
        Effect.provideService(RunOwner, {
          name: 'a7c1e0f2b3d4c5e6.0123456789abcdef.00000000000000aa',
        })
      )
    )
  }
  const sweep = async () => (await underTest()).sweepAutomationRuns(databaseOf(), app)
  const idsOf = async (name: string, column = 'id') =>
    (
      await run(
        sql`SELECT ${sql.identifier(column)} AS id FROM ${table(name)} ORDER BY ${sql.identifier(column)}`
      )
    ).map((row) => String(row['id']))
  const counted = async () =>
    (
      await run(sql`SELECT automation_name, runs, total_ms FROM ${table('automation_unkept_runs')}`)
    ).map((row) => [row['automation_name'], Number(row['runs']), Number(row['total_ms'])])

  beforeEach(async () => {
    for (const name of [
      'automation_approval_requests',
      'automation_run_refs',
      'automation_run_steps',
      'automation_runs',
      'automation_unkept_runs',
    ])
      await run(sql`DELETE FROM ${table(name)}`)
  })

  test('the run stays without its data while the call waits, still found by who it names', async () => {
    await ended('asks')
    await holds('asks')
    await ended('asks-nothing')
    await drop('asks', NONE)
    await drop('asks-nothing', NONE)
    const [row] = await run(sql`SELECT id, status, trigger_data FROM ${table('automation_runs')}`)
    expect(row).toEqual({ id: 'asks', status: 'completed', trigger_data: null })
    expect(await idsOf('automation_runs')).toEqual(['asks'])
    expect(await idsOf('automation_run_steps')).toEqual([])
    // Whom it names, and the mark of a run kept for its call.
    expect(await idsOf('automation_run_refs', 'table_name')).toEqual([ACCOUNT_REF, HELD_ROW_REF])
    expect(await idsOf('automation_approval_requests')).toEqual(['call-asks'])
    await sweep()
    expect(await idsOf('automation_runs')).toEqual(['asks'])
  })

  test('a call answered or expired before the run ended holds nothing', async () => {
    await ended('answered')
    await holds('answered', 'approved')
    await ended('expired')
    await holds('expired', 'pending', Date.now() - 1)
    await drop('answered', NONE)
    await drop('expired', NONE)
    expect(await idsOf('automation_runs')).toEqual([])
  })

  for (const [how, after] of [
    ['approved', sql`status = 'approved'`],
    ['rejected', sql`status = 'rejected'`],
    ['expired', undefined],
  ] as const)
    test(`the sweep deletes the run once its call is ${how}, and counts it`, async () => {
      await ended('asks')
      await holds('asks')
      await drop('asks', NONE)
      await run(
        sql`UPDATE ${table('automation_approval_requests')} SET ${after ?? sql`expires_at = ${instant(Date.now() - 1)}`}`
      )
      expect(await sweep()).toBe(1)
      expect(await idsOf('automation_runs')).toEqual([])
      expect(await idsOf('automation_approval_requests')).toEqual([])
      expect(await idsOf('automation_run_refs', 'run_id')).toEqual([])
      expect(await counted()).toEqual([['triage', 1, 500]])
      expect(await sweep()).toBe(0)
      expect(await counted()).toEqual([['triage', 1, 500]])
    })

  test('an erasure closes the call, and the sweep then deletes the run', async () => {
    await ended('asks')
    await holds('asks')
    await drop('asks', NONE)
    const { emptyRunsOfErased } = await underTest()
    await emptyRunsOfErased(databaseOf(), 'mia', 'mia@desk.example')
    const [closed] = await run(
      sql`SELECT status, message, action_payload FROM ${table('automation_approval_requests')}`
    )
    expect(closed).toEqual({ status: 'rejected', message: null, action_payload: null })
    await sweep()
    expect(await idsOf('automation_runs')).toEqual([])
  })

  test('the sweep leaves a run recorded before its trigger stopped keeping them', async () => {
    await ended('full')
    await holds('full', 'approved')
    await ended('outline')
    await holds('outline')
    await drop('outline', MINIMAL)
    await run(sql`UPDATE ${table('automation_approval_requests')} SET status = 'approved'`)
    expect(await sweep()).toBe(0)
    expect(await idsOf('automation_runs')).toEqual(['full', 'outline'])
    expect(await idsOf('automation_run_steps')).toEqual(['full-0'])
    expect(await idsOf('automation_approval_requests')).toEqual(['call-full', 'call-outline'])
    expect(await counted()).toEqual([])
  })

  test('the sweep deletes the run whatever its trigger says since, or if it is gone', async () => {
    for (const id of ['asks', 'asks-of-kept']) {
      await ended(id, id === 'asks' ? 'triage' : 'kept')
      await holds(id)
      await drop(id, NONE)
    }
    await run(
      sql`UPDATE ${table('automation_runs')} SET trigger_name = 'renamed-since' WHERE id = 'asks'`
    )
    await run(sql`UPDATE ${table('automation_approval_requests')} SET status = 'approved'`)
    expect(await sweep()).toBe(2)
    expect(await idsOf('automation_runs')).toEqual([])
    expect((await counted()).toSorted()).toEqual([
      ['kept', 1, 500],
      ['triage', 1, 500],
    ])
  })

  test('the mark of a run kept for its call is never handed to the run that waited for it', async () => {
    await ended('asks')
    await holds('asks')
    await ended('caller', 'kept')
    await drop('asks', NONE, 'caller')
    await drop('asks', NONE, 'caller')
    const marks = await run(
      sql`SELECT run_id FROM ${table('automation_run_refs')} WHERE table_name = ${HELD_ROW_REF}`
    )
    expect(marks.map((row) => row['run_id'])).toEqual(['asks'])
  })

  test('the sweep leaves a run another trigger keeps, and one that failed', async () => {
    await ended('kept', 'kept')
    await holds('kept', 'approved')
    await ended('failed', 'triage', 'failed')
    await holds('failed', 'rejected')
    expect(await sweep()).toBe(0)
    expect(await idsOf('automation_runs')).toEqual(['failed', 'kept'])
  })

  test('a run keeping its outline alone is still found by who its agent’s call names', async () => {
    await ended('asks')
    await holds('asks')
    await ended('asks-nothing')
    await drop('asks', MINIMAL)
    await drop('asks-nothing', MINIMAL)
    expect(await idsOf('automation_runs')).toEqual(['asks', 'asks-nothing'])
    expect(await idsOf('automation_run_refs', 'run_id')).toEqual(['asks'])
  })
}
