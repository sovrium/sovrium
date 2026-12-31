/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { expect } from '@playwright/test'
import { Pool } from 'pg'
import type { ExecuteQueryFn } from '@/specs/fixtures'

/**
 * HOLD A TABLE'S INSERTS IN THE DATABASE, SO A DEADLINE ALWAYS FALLS FIRST.
 *
 * A write road that keeps going after its request was answered can only be
 * caught if the answer reliably comes before the write commits. These helpers
 * make the database itself slow, on PostgreSQL: a `BEFORE INSERT` trigger that
 * sleeps inside the write's own transaction. Behind an API deadline shorter
 * than the sleep, the deadline answers while the row is still being written,
 * and the spec then reads what the write left once the sleep is over.
 *
 * The trigger sleeps before the row exists, so the window under test is the
 * one between the answer and the commit (DEC-1640 A7 point 2), never the
 * commit itself.
 */

const functionName = (table: string): string => `spec_hold_${table.replace(/\W/g, '_')}`

/** Make every insert into `table` (schema-qualified if needed) take `seconds` longer. */
export const holdInsertsOn = async (
  executeQuery: ExecuteQueryFn,
  table: string,
  seconds: number
): Promise<void> => {
  const name = functionName(table)
  await executeQuery(
    `CREATE OR REPLACE FUNCTION ${name}() RETURNS trigger AS $$ BEGIN PERFORM pg_sleep(${seconds}); RETURN NEW; END $$ LANGUAGE plpgsql`
  )
  await executeQuery(
    `CREATE TRIGGER ${name} BEFORE INSERT ON ${table} FOR EACH ROW EXECUTE FUNCTION ${name}()`
  )
}

/** Make inserts into `table` quick again. */
export const releaseInsertsOn = async (
  executeQuery: ExecuteQueryFn,
  table: string
): Promise<void> => {
  const name = functionName(table)
  await executeQuery(`DROP TRIGGER IF EXISTS ${name} ON ${table}`)
}

/** How many statements of this database are sleeping inside a held insert. */
const sleepingWrites = async (executeQuery: ExecuteQueryFn): Promise<number> => {
  const result = await executeQuery(
    "SELECT count(*)::int AS n FROM pg_stat_activity WHERE wait_event = 'PgSleep' AND datname = current_database()"
  )
  return Number((result.rows[0] as { readonly n?: number } | undefined)?.n ?? 0)
}

/**
 * Wait until no held insert is still sleeping, then a moment more, so whatever
 * the write road does next (commit, roll back, remove a file) has happened.
 */
export const waitForHeldInserts = async (executeQuery: ExecuteQueryFn): Promise<void> => {
  await expect.poll(() => sleepingWrites(executeQuery), { timeout: 15_000 }).toBe(0)
  await new Promise((resolve) => setTimeout(resolve, 1500))
}

/** A write road stopped inside its own transaction until the spec lets it go. */
export interface StoppedWrite {
  /** Settles once a statement of the server is stopped here. */
  readonly reached: () => Promise<void>
  /**
   * Whether `answered` came while the write was stopped, or some other statement
   * of the server is waiting for the stopped one to finish.
   */
  readonly answeredOrWaits: (answered: Promise<unknown>) => Promise<'answered' | 'waits'>
  /** Let the stopped write go on. */
  readonly release: () => Promise<void>
}

/**
 * Stop every `event` on `table` (a schema-qualified, quoted name) just before
 * the row is written, on PostgreSQL: a trigger asks for a lock this spec's own
 * connection holds. The statement has then taken the row's lock, as any delete
 * has before its triggers run, and nothing sleeps: the overlap lasts from
 * {@link StoppedWrite.reached} to {@link StoppedWrite.release}.
 *
 * PostgreSQL only: SQLite lets one write in at a time, so no second one can be
 * seen waiting inside the first.
 */
export const stopWritesOn = async (
  databaseUrl: string,
  event: 'INSERT' | 'DELETE',
  table: string
): Promise<StoppedWrite> => {
  const pool = new Pool({ connectionString: databaseUrl, max: 2 })
  // The fixture drops the test database at teardown, which ends both connections.
  pool.on('error', () => undefined)
  const name = `spec_stop_${event.toLowerCase()}`
  const row = event === 'INSERT' ? 'NEW' : 'OLD'
  await pool.query(
    `CREATE OR REPLACE FUNCTION ${name}() RETURNS trigger AS $$ BEGIN PERFORM pg_advisory_xact_lock(20971520); RETURN ${row}; END $$ LANGUAGE plpgsql`
  )
  await pool.query(
    `CREATE TRIGGER ${name} BEFORE ${event} ON ${table} FOR EACH ROW EXECUTE FUNCTION ${name}()`
  )
  const holder = await pool.connect()
  holder.on('error', () => undefined)
  await holder.query('BEGIN')
  await holder.query('SELECT pg_advisory_xact_lock(20971520)')
  const { pid } = (await holder.query('SELECT pg_backend_pid() AS pid')).rows[0] as { pid: number }

  /** How many statements wait on this spec, and how many wait behind those. */
  const waiting = async () => {
    const { rows } = await pool.query(
      `WITH stopped AS (SELECT pid FROM pg_stat_activity WHERE $1 = ANY(pg_blocking_pids(pid)))
       SELECT (SELECT count(*)::int FROM stopped) AS here,
              (SELECT count(*)::int FROM pg_stat_activity a
                WHERE EXISTS (SELECT 1 FROM stopped s WHERE s.pid = ANY(pg_blocking_pids(a.pid)))) AS behind`,
      [pid]
    )
    return rows[0] as { readonly here: number; readonly behind: number }
  }

  return {
    reached: () =>
      expect
        .poll(async () => (await waiting()).here, {
          message: `no ${event} on ${table} was stopped`,
          timeout: 15_000,
        })
        .toBeGreaterThan(0),
    answeredOrWaits: async (answered) => {
      const state = { settled: false }
      const settle = () => {
        state.settled = true
      }
      void answered.then(settle, settle)
      const outcome = async () =>
        state.settled ? 'answered' : (await waiting()).behind > 0 ? 'waits' : 'pending'
      await expect.poll(outcome, { timeout: 15_000 }).not.toBe('pending')
      return state.settled ? 'answered' : 'waits'
    },
    release: async () => {
      await holder.query('ROLLBACK').catch(() => undefined)
      holder.release()
      await pool.query(`DROP TRIGGER IF EXISTS ${name} ON ${table}`).catch(() => undefined)
      await pool.end().catch(() => undefined)
    },
  }
}
