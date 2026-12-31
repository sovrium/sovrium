/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Two transactions emptying the same runs take their rows in one order, so
 * neither is refused as a deadlock: each case makes them wait between two
 * statements, so that they meet half way. Only PostgreSQL locks rows; it runs
 * with `RUN_PG_MIGRATION_TESTS=1`.
 */

import { SQL } from 'bun'
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import { drizzle } from 'drizzle-orm/bun-sql'
import { Effect } from 'effect'
import { dialectOf, type TransactionOn } from '@/infrastructure/database/drizzle/layer'
import { runMigrations } from '@/infrastructure/database/drizzle/migrate'
import {
  postgresContainerGate,
  startPostgresTestContainer,
} from '@/infrastructure/database/drizzle/postgres-test-container'
import { closeRequestsOnErasedRecords } from './account-purge-record-locks'
import { emptyRuns } from './account-purge-run-people'
import { lockRunsOfErasure } from './account-purge-run-reach'
import { scrubRuns } from './account-purge-run-scrub'
import { takeParticipantOut } from './automation-run-participant-removal'
import type { StartedPostgreSqlContainer } from '@testcontainers/postgresql'
import type { SQL as SQLStatement } from 'drizzle-orm'

const dockerReachable = postgresContainerGate(
  'account-purge-run-locks',
  Boolean(process.env['RUN_PG_MIGRATION_TESTS'])
)

const dialect = dialectOf('postgres')
const PAUSE_MS = 150

const idsOf = (count: number) =>
  Array.from({ length: count }, (_, index) => `run-${String(index).padStart(4, '0')}`)

describe.skipIf(!dockerReachable)('the locks two erasures take, on PostgreSQL', () => {
  let container: StartedPostgreSqlContainer
  let client: SQL

  beforeAll(async () => {
    container = await startPostgresTestContainer()
    const url = container.getConnectionUri()
    await Effect.runPromise(runMigrations({ dialect: 'postgres', databaseUrl: url }))
    client = new SQL(url)
    await client.unsafe(
      `INSERT INTO system.automation_definitions (id, name, trigger, actions) VALUES ('a1', 'note', '{}'::jsonb, '[]'::jsonb)`
    )
  }, 180_000)

  afterAll(async () => {
    await client?.close()
    await container?.stop()
  })

  beforeEach(async () => {
    await client.unsafe('TRUNCATE system.automation_runs CASCADE')
  })

  /** `body` in a transaction that waits after each of its statements. */
  const slowly = (body: (on: TransactionOn) => Promise<unknown>): Promise<unknown> =>
    drizzle({ client }).transaction((tx) => {
      const waiting = {
        execute: async (query: SQLStatement) => {
          const answered = await tx.execute(query)
          await Bun.sleep(PAUSE_MS)
          return answered
        },
      }
      return body({ tx: waiting as unknown as TransactionOn['tx'], dialect })
    })

  const seedRuns = (ids: readonly string[], status = 'completed') =>
    client.unsafe(
      `INSERT INTO system.automation_runs (id, automation_id, status, trigger_data)
       SELECT id, 'a1', $2, '{"threadParticipants":["mia@desk.example","ines@desk.example"]}'::jsonb
       FROM json_array_elements_text($1::text::json) AS id`,
      [JSON.stringify(ids), status]
    )

  test('an erasure takes every run it writes to before its first write', async () => {
    await seedRuns(['acted', 'asked', 'decided', 'other', 'reads', 'signed', 'started', 'waits'])
    await seedRuns(['delayed', 'elsewhere'], 'waiting-delay')
    await client.unsafe(
      `INSERT INTO auth."user" (id, name, email, created_at, updated_at) VALUES ('mia', 'Mia', 'mia@desk.example', now(), now()) ON CONFLICT DO NOTHING`
    )
    await client.unsafe(
      `UPDATE system.automation_runs SET acted_as = CASE id WHEN 'acted' THEN 'mia' END, triggered_by_user_id = CASE id WHEN 'started' THEN 'mia' END`
    )
    await client.unsafe(
      `INSERT INTO system.automation_approval_requests (id, run_id, agent_run_id, step_index, status, record_table, record_id, requested_by_id, approved_by_id)
       VALUES ('q1', 'waits', NULL, 0, 'pending', 'visits', '9', NULL, NULL), ('q2', NULL, 'asked', 0, 'approved', NULL, NULL, 'mia', NULL), ('q3', 'decided', NULL, 0, 'approved', NULL, NULL, NULL, 'mia')`
    )
    await client.unsafe(
      `INSERT INTO system.automation_run_refs (run_id, table_name, record_id) VALUES ('reads', 'visits', '9'), ('signed', '@signer', 'r1/Mia'), ('other', 'visits', '8'), ('other', '@account', 'mia'), ('delayed', '@account', 'mia'), ('elsewhere', '@account', 'ines')`
    )
    await client.unsafe(
      `INSERT INTO system.signature_requests (id, flow_name, table_name, record_id, signing_order, statements) VALUES ('r1', 'lease', 'contracts', '1', 'parallel', '{}')`
    )
    await client.unsafe(
      `INSERT INTO system.signature_signers (id, request_id, signer_name, position, identity_kind, user_id) VALUES ('s1', 'r1', 'Mia', 0, 'email-otp', 'mia')`
    )
    await drizzle({ client }).transaction(async (tx) => {
      const on = { tx: tx as unknown as TransactionOn['tx'], dialect }
      await lockRunsOfErasure(on, 'mia', new Map([['visits', new Set(['9'])]]))
      const free = await client.begin(
        (other) =>
          other`SELECT id FROM system.automation_runs ORDER BY id FOR NO KEY UPDATE SKIP LOCKED`
      )
      expect(free.map((row: { readonly id: string }) => row.id)).toEqual(['elsewhere', 'other'])
    })
  }, 60_000)

  test('closing the request on a record, while the run that raised it is emptied', async () => {
    await seedRuns(['w1'], 'waiting-approval')
    await client.unsafe(
      `INSERT INTO system.automation_approval_requests (id, run_id, step_index, status, record_table, record_id) VALUES ('q1', 'w1', 0, 'pending', 'visits', '9')`
    )
    await Promise.all([
      slowly((on) => closeRequestsOnErasedRecords(on, new Map([['visits', new Set(['9'])]]))),
      slowly((on) => emptyRuns(on, ['w1'])),
    ])
    const [run] = await client.unsafe(
      `SELECT r.status, q.status AS request FROM system.automation_runs r JOIN system.automation_approval_requests q ON q.run_id = r.id`
    )
    expect(run.status).toBe('cancelled')
    expect(run.request).not.toBe('pending')
  }, 60_000)

  test('two people taken out of the same threads, their runs handed in opposite orders', async () => {
    const ids = idsOf(100)
    await seedRuns(ids)
    await Promise.all([
      slowly((on) => takeParticipantOut(on, ids, 'mia@desk.example')),
      slowly((on) => takeParticipantOut(on, ids.toReversed(), 'ines@desk.example')),
    ])
    const [left] = await client.unsafe(
      `SELECT count(*)::int AS n FROM system.automation_runs WHERE trigger_data::text LIKE '%desk.example%'`
    )
    expect(left.n).toBe(0)
  }, 120_000)

  test('the same runs emptied twice at once, handed in opposite orders', async () => {
    const ids = idsOf(1000)
    await seedRuns(ids)
    await Promise.all([
      slowly((on) => scrubRuns(on, ids)),
      slowly((on) => scrubRuns(on, ids.toReversed())),
    ])
    const [left] = await client.unsafe(
      `SELECT count(*)::int AS n FROM system.automation_runs WHERE trigger_data IS NOT NULL`
    )
    expect(left.n).toBe(0)
  }, 120_000)
})
