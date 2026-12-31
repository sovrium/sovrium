/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { expect, test } from '@/specs/fixtures'
import { INTERNAL_SCHEDULER_HEADERS } from '@/specs/fixtures/automation-alerts'
import { findAutomationRunsByName } from '@/specs/fixtures/automations'
import type { ExecuteQueryFn } from '@/specs/fixtures/types'
import type { APIRequestContext } from '@playwright/test'

/**
 * E2E specs for the retention sweeps on a database that defaults every
 * transaction to read-only.
 *
 * User Story: US-INFRASTRUCTURE-RETENTION-SWEEPS
 * Source: docs/user-stories/as-developer/infrastructure/retention-sweeps.md
 *
 * A managed PostgreSQL that runs out of disk stays reachable with
 * `default_transaction_read_only = on`: every new transaction is read-only
 * unless it opens `READ WRITE`, which is the one write such a server allows
 * and the documented way to free its space. The scheduled sweeps are the
 * engine's only mechanisms that free space on their own, so each must open
 * its transaction `READ WRITE` and say in the log what it deleted.
 *
 * HOW READ-ONLY MODE IS REPRODUCED
 * --------------------------------
 * `ALTER DATABASE … SET default_transaction_read_only = on` is what the
 * provider does, scoped here to the test's own database so no other worker's
 * database is touched. The setting applies to sessions opened afterwards, so
 * the server's pooled connections are ended with `pg_terminate_backend`; the
 * pool reconnects on its next statement and picks the default up. Each test
 * then proves the mode is real before asserting anything about a sweep: an
 * ordinary record write through the API must be refused. Without that
 * positive control a sweep could "succeed" against a server the switch never
 * reached.
 *
 * The sweeps run on demand through their token-gated internal routes, the
 * same executors the schedulers call. Log lines are read from the spawned
 * server's output.
 *
 * PostgreSQL only: SQLite has no read-only default mode, and the sweeps' own
 * behaviour on both engines is each sweep's own story.
 */

const DAY_MS = 86_400_000

/** The instant `days` days before now, as an engine stores a datetime. */
const daysAgo = (days: number): string => new Date(Date.now() - days * DAY_MS).toISOString()

/** A control plane: an event log kept thirty days, a notes table, a node report webhook. */
const controlPlaneApp = {
  name: 'control-plane',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [
    {
      id: 1,
      name: 'events',
      fields: [
        { id: 1, name: 'message', type: 'single-line-text' as const },
        { id: 2, name: 'received_at', type: 'datetime' as const },
      ],
      retention: { field: 'received_at', days: 30 },
    },
    {
      id: 2,
      name: 'notes',
      fields: [{ id: 1, name: 'body', type: 'single-line-text' as const }],
    },
  ],
  automations: [
    {
      name: 'node-report',
      trigger: { type: 'webhook' as const, method: 'POST' as const },
      actions: [
        {
          name: 'accept',
          type: 'code' as const,
          operator: 'runTypescript' as const,
          props: { code: 'async function execute() { return { accepted: true } }' },
        },
      ],
    },
  ],
} as const

/**
 * Switch the test's database to the provider's disk-full posture: every
 * transaction opened from now on is read-only unless it says `READ WRITE`.
 * The server's pooled sessions started before the switch, so they are ended;
 * the pool reconnects on its next statement.
 */
async function switchDatabaseToReadOnly(executeQuery: ExecuteQueryFn): Promise<void> {
  const current = await executeQuery(`SELECT current_database() AS name`)
  const name = String(current.rows[0]?.['name']).replaceAll('"', '""')
  await executeQuery(`ALTER DATABASE "${name}" SET default_transaction_read_only = on`)
  await executeQuery(
    `SELECT pg_terminate_backend(pid) FROM pg_stat_activity
      WHERE datname = current_database() AND pid <> pg_backend_pid()`
  )
}

/** The positive control: an ordinary record write is refused once the database is read-only. */
async function expectOrdinaryWriteRefused(request: APIRequestContext): Promise<void> {
  const write = await request.post('/api/tables/notes/records', {
    headers: { 'Content-Type': 'application/json' },
    data: { body: 'written while the database is read-only' },
  })
  expect(write.status(), 'an ordinary write is refused in read-only mode').not.toBe(201)
}

/** Run the activity-log sweep on demand; answers how many rows it deleted. */
async function sweepActivityLog(request: APIRequestContext): Promise<number> {
  const response = await request.post('/api/account/retention-due', {
    headers: INTERNAL_SCHEDULER_HEADERS,
  })
  expect(response.status(), 'POST /api/account/retention-due').toBe(200)
  return ((await response.json()) as { deletedCount: number }).deletedCount
}

/** Run the run-history sweep on demand; answers how many runs it deleted. */
async function pruneRuns(request: APIRequestContext): Promise<number> {
  const response = await request.post('/api/internal/automations/prune-runs', {
    headers: INTERNAL_SCHEDULER_HEADERS,
  })
  expect(response.status(), 'POST /api/internal/automations/prune-runs').toBe(200)
  return ((await response.json()) as { deleted: number }).deleted
}

/** Run the table retention sweep on demand; answers the rows deleted per table. */
async function sweepTables(request: APIRequestContext): Promise<Record<string, number>> {
  const response = await request.post('/api/internal/tables/retention-due', {
    headers: INTERNAL_SCHEDULER_HEADERS,
  })
  expect(response.status(), 'POST /api/internal/tables/retention-due').toBe(200)
  return ((await response.json()) as { deleted: Record<string, number> }).deleted
}

/** The ids of every activity-log row, sorted. */
async function activityIds(executeQuery: ExecuteQueryFn): Promise<readonly string[]> {
  const result = await executeQuery(`SELECT id FROM system.activity_logs ORDER BY id`)
  return result.rows.map((row: { id: unknown }) => String(row.id))
}

/** Seed one activity row past the one-year window and one from today. */
async function seedActivity(executeQuery: ExecuteQueryFn, userId: string): Promise<void> {
  await executeQuery(
    `INSERT INTO system.activity_logs
       (id, created_at, user_id, action, table_name, record_id, changes)
     VALUES
       ('act-last-year', now() - interval '400 days', $1, 'update', 'notes', '1',
        '{"after":{"body":"disk full on sovrium-db"}}'),
       ('act-today', now(), $1, 'update', 'notes', '2',
        '{"after":{"body":"volume grown to 25 GB"}}')`,
    [userId]
  )
}

/** Fire the node-report webhook `times` times and wait for every run to complete. */
async function reportTimes(
  request: APIRequestContext,
  executeQuery: ExecuteQueryFn,
  times: number
): Promise<readonly { readonly id: string }[]> {
  for (const night of Array.from({ length: times }, (_, index) => index + 1)) {
    const fired = await request.post('/api/automations/node-report/webhook', {
      data: { night },
    })
    expect(fired.ok(), 'node-report fired').toBeTruthy()
  }
  await expect
    .poll(async () =>
      (await findAutomationRunsByName(executeQuery, 'node-report'))
        .map((run) => run.status)
        .join(',')
    )
    .toBe(Array.from({ length: times }, () => 'completed').join(','))
  return findAutomationRunsByName(executeQuery, 'node-report')
}

/** Move a run ten days into the past, so a seven-day window drops it. */
async function ageRunTenDays(executeQuery: ExecuteQueryFn, runId: string): Promise<void> {
  await executeQuery(
    `UPDATE system.automation_runs
        SET created_at = created_at - interval '10 days',
            started_at = started_at - interval '10 days',
            completed_at = completed_at - interval '10 days'
      WHERE id = $1`,
    [runId]
  )
}

/** The messages of every event, sorted. */
async function eventMessages(executeQuery: ExecuteQueryFn): Promise<readonly string[]> {
  const result = await executeQuery(`SELECT message FROM events ORDER BY message`)
  return result.rows.map((row: { message: unknown }) => String(row.message))
}

/** Seed one event past the thirty-day window and one from yesterday. */
async function seedEvents(executeQuery: ExecuteQueryFn): Promise<void> {
  await executeQuery(
    `INSERT INTO events (message, received_at) VALUES
       ('disk full on sovrium-db', '${daysAgo(45)}'),
       ('volume grown to 25 GB', '${daysAgo(1)}')`
  )
}

test.describe('US-INFRASTRUCTURE-RETENTION-SWEEPS: Retention sweeps on a read-only database', () => {
  // ============================================================================
  // @spec tests - one per acceptance criterion
  // ============================================================================

  test(
    'APP-RETENTION-SWEEPS-001: while the database defaults every transaction to read-only, the activity-log sweep deletes the rows past one year, keeps the others, and logs the count each time it runs',
    { tag: ['@spec', '@domain:infrastructure'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      executeQuery,
      serverOutput,
    }) => {
      // GIVEN: a control plane whose activity log holds a row from last year
      // and one from today
      await startServerWithSchema(controlPlaneApp, { databaseEngine: 'postgres' })
      const admin = await createAuthenticatedAdmin()
      await seedActivity(executeQuery, admin.user.id)

      // AND: the database has run out of disk — every transaction is now
      // read-only by default, and an ordinary write is refused
      await switchDatabaseToReadOnly(executeQuery)
      await expectOrdinaryWriteRefused(request)

      // WHEN: the activity-log retention sweep runs
      const deleted = await sweepActivityLog(request)

      // THEN: the row past the window is gone and today's is kept
      expect(deleted, 'activity rows deleted').toBe(1)
      expect(await activityIds(executeQuery)).toEqual(['act-today'])

      // AND: the server log says what the sweep deleted
      expect(serverOutput()).toContain('[activity-log-retention] Deleted 1 activity-log row(s)')

      // AND: a sweep with nothing to delete still says so
      expect(await sweepActivityLog(request), 'second sweep').toBe(0)
      expect(serverOutput()).toContain('[activity-log-retention] Deleted 0 activity-log row(s)')
    }
  )

  test(
    'APP-RETENTION-SWEEPS-002: while the database defaults every transaction to read-only, the run-history sweep deletes the ended runs past the window and logs the count',
    { tag: ['@spec', '@domain:infrastructure'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      executeQuery,
      serverOutput,
    }) => {
      // GIVEN: a control plane keeping seven days of runs, whose node has
      // reported twice, one report ten days ago
      await startServerWithSchema(controlPlaneApp, {
        databaseEngine: 'postgres',
        env: { SOVRIUM_AUTOMATION_RUN_RETENTION_DAYS: '7' },
      })
      await createAuthenticatedAdmin()
      const [recent, aged] = await reportTimes(request, executeQuery, 2)
      await ageRunTenDays(executeQuery, aged!.id)

      // AND: the database has run out of disk
      await switchDatabaseToReadOnly(executeQuery)
      await expectOrdinaryWriteRefused(request)

      // WHEN: the run-history sweep runs
      const deleted = await pruneRuns(request)

      // THEN: the aged run is gone and the recent one is kept
      expect(deleted, 'runs deleted').toBe(1)
      expect(
        (await findAutomationRunsByName(executeQuery, 'node-report')).map((run) => run.id)
      ).toEqual([recent!.id])

      // AND: the server log says what the sweep deleted, and says so again
      // when nothing is due
      expect(serverOutput()).toContain('[automation-run-retention] Deleted 1 run(s)')
      expect(await pruneRuns(request), 'second sweep').toBe(0)
      expect(serverOutput()).toContain('[automation-run-retention] Deleted 0 run(s)')
    }
  )

  test(
    "APP-RETENTION-SWEEPS-003: while the database defaults every transaction to read-only, a table's retention sweep deletes the rows past its window and logs the count per table",
    { tag: ['@spec', '@domain:infrastructure'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      executeQuery,
      serverOutput,
    }) => {
      // GIVEN: an event log keeping thirty days, with an event 45 days old
      // and one from yesterday
      await startServerWithSchema(controlPlaneApp, { databaseEngine: 'postgres' })
      await createAuthenticatedAdmin()
      await seedEvents(executeQuery)

      // AND: the database has run out of disk
      await switchDatabaseToReadOnly(executeQuery)
      await expectOrdinaryWriteRefused(request)

      // WHEN: the table retention sweep runs
      const deleted = await sweepTables(request)

      // THEN: the event past the window is gone and yesterday's is kept
      expect(deleted['events'], 'events deleted').toBe(1)
      expect(await eventMessages(executeQuery)).toEqual(['volume grown to 25 GB'])

      // AND: the server log says what the sweep deleted for the table, and
      // says so again when nothing is due
      expect(serverOutput()).toContain('[table-retention] events: deleted 1 row(s)')
      expect((await sweepTables(request))['events'], 'second sweep').toBe(0)
      expect(serverOutput()).toContain('[table-retention] events: deleted 0 row(s)')
    }
  )

  // ============================================================================
  // @regression test - the three sweeps on one read-only database
  // ============================================================================

  test(
    'APP-RETENTION-SWEEPS-REGRESSION: a database switched to read-only default mode still has its activity log, its run history and its retention tables swept, each sweep logging what it deleted, while an ordinary write is refused',
    { tag: ['@regression', '@domain:infrastructure'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      executeQuery,
      serverOutput,
    }) => {
      await startServerWithSchema(controlPlaneApp, {
        databaseEngine: 'postgres',
        env: { SOVRIUM_AUTOMATION_RUN_RETENTION_DAYS: '7' },
      })
      const admin = await createAuthenticatedAdmin()

      await test.step('GIVEN: an activity row, a run and an event past their windows, beside recent ones', async () => {
        await seedActivity(executeQuery, admin.user.id)
        const [, aged] = await reportTimes(request, executeQuery, 2)
        await ageRunTenDays(executeQuery, aged!.id)
        await seedEvents(executeQuery)
      })

      await test.step('AND: the database has run out of disk, so an ordinary write is refused', async () => {
        await switchDatabaseToReadOnly(executeQuery)
        await expectOrdinaryWriteRefused(request)
      })

      await test.step('APP-RETENTION-SWEEPS-001: the activity-log sweep deletes and logs', async () => {
        expect(await sweepActivityLog(request)).toBe(1)
        expect(await activityIds(executeQuery)).toEqual(['act-today'])
        expect(serverOutput()).toContain('[activity-log-retention] Deleted 1 activity-log row(s)')
      })

      await test.step('APP-RETENTION-SWEEPS-002: the run-history sweep deletes and logs', async () => {
        expect(await pruneRuns(request)).toBe(1)
        expect(await findAutomationRunsByName(executeQuery, 'node-report')).toHaveLength(1)
        expect(serverOutput()).toContain('[automation-run-retention] Deleted 1 run(s)')
      })

      await test.step('APP-RETENTION-SWEEPS-003: the table retention sweep deletes and logs', async () => {
        expect((await sweepTables(request))['events']).toBe(1)
        expect(await eventMessages(executeQuery)).toEqual(['volume grown to 25 GB'])
        expect(serverOutput()).toContain('[table-retention] events: deleted 1 row(s)')
      })
    }
  )
})
