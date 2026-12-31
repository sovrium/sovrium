/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { expect } from '@playwright/test'
import { Pool } from 'pg'

/**
 * HOLD EVERY READ OF A TABLE INSIDE POSTGRESQL, SO THE INSTANCE STAYS BUSY
 * FOR AS LONG AS THE SPEC WANTS, AND NO LONGER.
 *
 * A spec about load, cancellation or a statement timeout needs a read that is
 * still running when it looks. A sleep makes that a race; a lock does not. The
 * spec's own connection takes `ACCESS EXCLUSIVE` on the table inside an open
 * transaction, so every statement of the server that touches the table waits
 * on the lock until the spec releases it. A statement counts as held when the
 * spec's connection is among `pg_blocking_pids` of its backend: whatever its
 * text (a read may first wait in a catalog query whose text never names the
 * table), it is waiting on this hold and on nothing else. "The server stopped the read" is then a fact the
 * spec reads: that row is gone while the lock is still held.
 *
 * PostgreSQL only: in WAL mode a SQLite reader is never blocked by another
 * connection, so a SQLite read cannot be held from outside the server.
 */
export interface HeldTable {
  /** How many of the server's statements are waiting on the hold now. */
  readonly waitingStatements: () => Promise<number>
  /**
   * Who is waiting on the hold now: one `<backend pid>@<statement start>` per
   * statement. A statement stopped and sent again shows a new start, so a
   * criterion that must tell "still the same read" from "stopped and replaced"
   * compares these, never a count alone.
   */
  readonly waitingStatementStarts: () => Promise<readonly string[]>
  /** Wait until exactly `count` statements are waiting on the hold. */
  readonly expectWaiting: (count: number, message: string) => Promise<void>
  /** Let every waiting statement run, and close the spec's connections. */
  readonly release: () => Promise<void>
  /**
   * Let every read already on its way to the table run to its LAST statement,
   * and keep the hold afterwards: when it returns, every statement that
   * reached the table has ended, and none reached it for {@link QUIET_MS}
   * after the last one. A read may send several statements one after the
   * other, outside any transaction (a grouped read: its rows, a count, then
   * its groups), its backend idle between them: "idle" alone is the gap
   * between two of them, never the end.
   *
   * Every statement on the table takes a lock the hold conflicts with, so
   * none runs unseen: the hold lets the waiting ones run and is taken back at
   * once. Taking it back is granted only once each of them has ended, and a
   * statement sent meanwhile queues behind it, waiting on the hold, where the
   * walk sees it and lets it run in turn. The only bound is the window: two
   * statements of one read follow each other on the server alone, with no
   * round trip to a client, far inside it.
   */
  readonly settle: (message: string) => Promise<void>
  /**
   * {@link HeldTable.settle}, then close the spec's connections. A criterion
   * about what a server does with a read that has FINISHED (an answer it
   * hands to a later read) starts from here: after `release` alone the read
   * may still be running, and a hold taken next would hold its next
   * statement, which a spec would then take for a read of its own.
   */
  readonly releaseOnceEnded: (message: string) => Promise<void>
}

/**
 * How long a held table must see no statement arrive before the reads on
 * their way to it are taken as over (see {@link HeldTable.settle}). A
 * condition, restarted by every statement, never a sleep: it bounds the gap
 * between two statements of one read, which the server alone fills.
 */
export const QUIET_MS = 1000

/**
 * Whether `answered` settled before any statement reached the held table.
 *
 * The question of a criterion that says "this request costs the database no
 * statement": the table is held, the request is let go, and whichever comes
 * first is the outcome: `answered` (it was answered without the table, from
 * an answer the server already had) or `reached` (one of its statements waits
 * on the hold: the request read the table again). No clock decides it: a
 * request that reaches the table is not answered while the hold lasts, and one
 * that does not reach it is answered without it.
 */
export const answeredOrReached = async (
  held: Pick<HeldTable, 'waitingStatements'>,
  answered: Promise<unknown>
): Promise<'answered' | 'reached'> => {
  const state = { settled: false, outcome: 'pending' as 'answered' | 'reached' | 'pending' }
  void answered.then(
    () => (state.settled = true),
    () => (state.settled = true)
  )
  await expect
    .poll(
      async () => {
        if (state.settled) state.outcome = 'answered'
        else if ((await held.waitingStatements()) > 0) state.outcome = 'reached'
        return state.outcome
      },
      {
        message: 'the request was neither answered nor did it reach the database',
        timeout: 30_000,
        intervals: [50, 100, 200],
      }
    )
    .not.toBe('pending')
  return state.outcome === 'reached' ? 'reached' : 'answered'
}

/**
 * Wait until no statement of the server runs on the database at `databaseUrl`:
 * every client backend but the spec's own is idle, its transaction over. A
 * read a page started and did not wait for has then finished.
 */
export const expectDatabaseIdle = async (databaseUrl: string, message: string): Promise<void> => {
  const pool = new Pool({ connectionString: databaseUrl, max: 1 })
  pool.on('error', () => undefined)
  try {
    await expect
      .poll(
        async () => {
          const result = await pool.query(
            `SELECT count(*)::int AS n FROM pg_stat_activity
               WHERE datname = current_database()
                 AND backend_type = 'client backend'
                 AND pid <> pg_backend_pid()
                 AND state IS DISTINCT FROM 'idle'`
          )
          return Number((result.rows[0] as { n: number }).n)
        },
        { message, timeout: 30_000 }
      )
      .toBe(0)
  } finally {
    await pool.end().catch(() => undefined)
  }
}

/**
 * The headers that make a records read reach the database whatever was read
 * before it.
 *
 * A signed-in reader's records read is kept once answered, and her next
 * identical read with nothing written is answered from memory
 * (`APP-PAGES-READ-SET-CACHE-012`): a read a spec means to hold behind the
 * lock would then never reach it, only because an earlier step of the same
 * boot read the same thing. A generation floor no write has reached on the
 * tables it names makes the engine read the request live and keep nothing of
 * it (`APP-PAGES-READ-SET-CACHE-007`), nor share it with an identical read on
 * its way. Admission never reads the header: the read takes its place in line
 * exactly as the same read without it. A write that voids the kept answers
 * would do as well, but it must land before the hold is taken (after, it waits
 * on the lock itself), so the floor is what a helper handed a held table sends.
 */
export const liveReadHeaders = (...tables: readonly string[]): Record<string, string> => ({
  'X-Sovrium-Min-Generation': JSON.stringify(
    Object.fromEntries(tables.map((table) => [table, 1_000_000_000]))
  ),
})

/** Take `ACCESS EXCLUSIVE` on `table` of the database at `databaseUrl` until released. */
export const holdTable = async (databaseUrl: string, table: string): Promise<HeldTable> => {
  // Two connections: the holder sits in its transaction; the observer reads
  // pg_stat_activity outside any transaction, so each count is fresh (inside a
  // transaction PostgreSQL keeps one activity snapshot).
  const pool = new Pool({ connectionString: databaseUrl, max: 2 })
  // The fixture drops the test database at teardown, which ends both
  // connections: that is the end of the hold, not a failure of the spec.
  pool.on('error', () => undefined)
  const holder = await pool.connect()
  holder.on('error', () => undefined)
  await holder.query('BEGIN')
  await holder.query(`LOCK TABLE ${table} IN ACCESS EXCLUSIVE MODE`)
  const holderPid = Number(
    ((await holder.query('SELECT pg_backend_pid() AS pid')).rows[0] as { pid: number }).pid
  )
  const state = { released: false }

  const waitingStatements = async (): Promise<number> => {
    const result = await pool.query(
      `SELECT count(*)::int AS n FROM pg_stat_activity
         WHERE datname = current_database()
           AND $1 = ANY(pg_blocking_pids(pid))`,
      [holderPid]
    )
    return Number((result.rows[0] as { n: number }).n)
  }

  const waitingStatementStarts = async (): Promise<readonly string[]> => {
    const result = await pool.query(
      `SELECT pid::text || '@' || query_start::text AS started FROM pg_stat_activity
         WHERE datname = current_database()
           AND $1 = ANY(pg_blocking_pids(pid))
         ORDER BY 1`,
      [holderPid]
    )
    return (result.rows as Array<{ started: string }>).map((row) => row.started)
  }

  /** Whether no statement waited on the hold across `ms`, looked at every 50 ms. */
  const quietFor = async (ms: number): Promise<boolean> => {
    const since = Date.now()
    while (Date.now() - since < ms) {
      if ((await waitingStatements()) > 0) return false
      await new Promise((resolve) => setTimeout(resolve, 50))
    }
    return (await waitingStatements()) === 0
  }

  const settle = async (message: string): Promise<void> => {
    const deadline = Date.now() + 30_000
    for (;;) {
      // Let every statement waiting on the hold run, and take the hold back:
      // granted once each has ended; one sent meanwhile waits on it
      await holder.query('ROLLBACK')
      await holder.query('BEGIN')
      await holder.query(`SET LOCAL lock_timeout = '30s'`)
      await holder.query(`LOCK TABLE ${table} IN ACCESS EXCLUSIVE MODE`)
      if (await quietFor(QUIET_MS)) return
      if (Date.now() > deadline) throw new Error(message)
    }
  }

  const release = async (): Promise<void> => {
    if (state.released) return
    state.released = true
    // A connection already ended (the database was dropped) has nothing left
    // to roll back: the lock went with it.
    await holder.query('ROLLBACK').catch(() => undefined)
    holder.release()
    await pool.end().catch(() => undefined)
  }

  return {
    waitingStatements,
    waitingStatementStarts,
    expectWaiting: async (count, message) => {
      await expect.poll(waitingStatements, { message, timeout: 15_000 }).toBe(count)
    },
    release,
    settle,
    releaseOnceEnded: async (message) => {
      if (state.released) return
      await settle(message)
      await release()
    },
  }
}
