/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Database as BunSqlite } from 'bun:sqlite'
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { applySqlitePragmas } from '../sql/sqlite-pragmas'
import { openSqliteReaderPool, type SqliteReaderPool } from './sqlite-reader-pool'

const dir = mkdtempSync(join(tmpdir(), 'sovrium-readers-'))
const path = join(dir, 'ledger.db')
const writer = new BunSqlite(path, { create: true })

const countSales = { sql: 'SELECT count(*) AS n FROM sales', params: [], shape: 'get' } as const

/** A read long enough to be seen running: a recursive count, no table needed. */
const slowCount = {
  sql: 'WITH RECURSIVE n(x) AS (SELECT 1 UNION ALL SELECT x + 1 FROM n WHERE x < 2000000) SELECT count(*) AS c FROM n',
  params: [],
  shape: 'get',
} as const

/** What a watch calls once its read is answered, when there is nothing to undo. */
const settledNothing = (): void => undefined

/** A read that runs a few seconds on any machine, so it is still computing when given up. */
const longCount = {
  sql: 'WITH RECURSIVE n(x) AS (SELECT 1 UNION ALL SELECT x + 1 FROM n WHERE x < 20000000) SELECT count(*) AS c FROM n',
  params: [],
  shape: 'get',
} as const

/** Three times `longCount`'s work. */
const longerCount = { ...longCount, sql: longCount.sql.replace('20000000', '60000000') } as const

/** A watch that hands out its read's give-up, and says once the statement has returned. */
const givingUpWatch = () => {
  const handle: { giveUp?: (error: Error) => void; returned: boolean } = { returned: false }
  const watch = {
    refusal: () => undefined,
    running: (giveUp: (error: Error) => void) => {
      handle.giveUp = giveUp
      return () => {
        handle.returned = true
      }
    },
  }
  return { handle, watch }
}

/**
 * How long a test that waits for a statement to return may take. Those reads
 * are slow by nature (a recursive count), so their wall time scales with the
 * machine's load, and a busy unit suite can take them past Bun's 5-second
 * default. The assertions order events (answered, then returned), never time
 * them, so a generous ceiling changes no verdict.
 */
const STATEMENT_WAIT_MS = 60_000

/** Poll `holds` until it is true, at most `ms`. */
const eventually = async (holds: () => boolean, ms = STATEMENT_WAIT_MS / 2): Promise<boolean> => {
  const until = Date.now() + ms
  while (!holds() && Date.now() < until) await Bun.sleep(20)
  return holds()
}

/** The outcome of a read, as a word or its error. */
const outcomeOf = (read: Promise<unknown>): Promise<unknown> =>
  read.then(
    (rows) => ({ rows }),
    (error: unknown) => error
  )

const pools: SqliteReaderPool[] = []
const openPool = (limit: number): SqliteReaderPool => {
  const pool = openSqliteReaderPool({ path, busyTimeoutMs: 5000, limit })
  pools.push(pool)
  return pool
}

beforeAll(() => {
  applySqlitePragmas(writer)
  writer.exec('CREATE TABLE sales (id INTEGER PRIMARY KEY, item TEXT NOT NULL, amount INTEGER)')
  writer.exec("INSERT INTO sales (item, amount) VALUES ('Brass cleat', 12), ('Deck brush', 35)")
})

afterAll(async () => {
  await Promise.all(pools.map((pool) => pool.close()))
  writer.close()
  rmSync(dir, { recursive: true, force: true })
})

describe('openSqliteReaderPool', () => {
  test('answers a read in the shape it asked for', async () => {
    const pool = openPool(2)
    expect(
      await pool.read({ sql: 'SELECT item FROM sales ORDER BY id', params: [], shape: 'all' })
    ).toEqual([{ item: 'Brass cleat' }, { item: 'Deck brush' }])
    expect(
      await pool.read({
        sql: 'SELECT item, amount FROM sales WHERE id = ?',
        params: [2],
        shape: 'first-values',
      })
    ).toEqual(['Deck brush', 35])
  })

  test('a read issued after a write is committed sees it', async () => {
    const pool = openPool(2)
    const before = (await pool.read(countSales)) as { n: number }
    writer.run("INSERT INTO sales (item, amount) VALUES ('Storm lantern', 120)")
    expect(await pool.read(countSales)).toEqual({ n: before.n + 1 })
  })

  test('a reader refuses to write, with the code SQLite gives', async () => {
    const pool = openPool(1)
    const refused = await pool
      .read({ sql: "INSERT INTO sales (item) VALUES ('x')", params: [], shape: 'all' })
      .then(
        () => undefined,
        (error: unknown) => error as Error & { readonly code?: string }
      )
    expect(refused?.code).toBe('SQLITE_READONLY')
  })

  test(
    'past the limit a read waits its turn, and no more readers work than allowed',
    async () => {
      const pool = openPool(1)
      const first = pool.read(slowCount)
      const second = pool.read(slowCount)
      expect(pool.figures()).toEqual({
        active: 1,
        limit: 1,
        setAside: 0,
        waiting: 1,
        exhausted: false,
      })
      await Promise.all([first, second])
      expect(pool.figures()).toEqual({
        active: 0,
        limit: 1,
        setAside: 0,
        waiting: 0,
        exhausted: false,
      })
    },
    STATEMENT_WAIT_MS
  )

  test('a read refused when its turn comes is never sent', async () => {
    const pool = openPool(1)
    const running = { sent: false }
    const refusal = new Error('its reader left')
    const outcome = await pool
      .read(countSales, {
        refusal: () => refusal,
        running: () => {
          running.sent = true
          return settledNothing
        },
      })
      .then(
        () => 'answered',
        (error: unknown) => error
      )
    expect(outcome).toBe(refusal)
    expect(running.sent).toBe(false)
    expect(await pool.read(countSales)).toBeDefined()
  })

  test(
    'closing fails the reads still waiting, and refuses new ones',
    async () => {
      const pool = openPool(1)
      const running = pool.read(slowCount).catch(() => 'closed')
      const waiting = pool.read(countSales).then(
        () => 'answered',
        () => 'closed'
      )
      await pool.close()
      expect(await waiting).toBe('closed')
      await running
      expect(
        await pool.read(countSales).then(
          () => 'answered',
          () => 'closed'
        )
      ).toBe('closed')
    },
    STATEMENT_WAIT_MS
  )

  test(
    'a long read given up is answered at once, and its reader is set aside and replaced',
    async () => {
      const pool = openPool(1)
      // A reader already open, so the long read is surely running when it is given up.
      await pool.read(countSales)
      const { handle, watch } = givingUpWatch()
      const abandoned = outcomeOf(pool.read(longCount, watch))
      await Bun.sleep(100)
      const gone = new Error('its reader left')
      handle.giveUp?.(gone)
      expect(await abandoned).toBe(gone)
      expect(pool.figures()).toEqual({
        active: 0,
        limit: 1,
        setAside: 1,
        waiting: 0,
        exhausted: false,
      })
      // The next read runs on a fresh reader, while the abandoned statement still computes.
      expect(await pool.read(countSales)).toBeDefined()
      expect(handle.returned).toBe(false)
      expect(await eventually(() => pool.figures().setAside === 0)).toBe(true)
      expect(handle.returned).toBe(true)
    },
    STATEMENT_WAIT_MS
  )

  test(
    "a set-aside reader's rows are never delivered",
    async () => {
      const pool = openPool(1)
      const { handle, watch } = givingUpWatch()
      const fast = outcomeOf(pool.read(countSales, watch))
      const gone = new Error('its deadline passed')
      handle.giveUp?.(gone)
      expect(await fast).toBe(gone)
      expect(await eventually(() => handle.returned)).toBe(true)
    },
    STATEMENT_WAIT_MS
  )

  test(
    'past the cap a read given up keeps its reader, and the pool says it is exhausted',
    async () => {
      const pool = openPool(1)
      const first = givingUpWatch()
      const firstRead = outcomeOf(pool.read(slowCount, first.watch))
      first.handle.giveUp?.(new Error('first left'))
      await firstRead
      const second = givingUpWatch()
      const secondRead = outcomeOf(pool.read(slowCount, second.watch))
      const late = new Error('second left')
      second.handle.giveUp?.(late)
      // Answered at once all the same, but its reader stays held: no reader is free, none may be set aside.
      expect(await secondRead).toBe(late)
      expect(pool.figures()).toEqual({
        active: 1,
        limit: 1,
        setAside: 1,
        waiting: 0,
        exhausted: true,
      })
      expect(await eventually(() => second.handle.returned && first.handle.returned)).toBe(true)
      expect(await eventually(() => pool.figures().setAside === 0)).toBe(true)
      expect(pool.figures()).toEqual({
        active: 0,
        limit: 1,
        setAside: 0,
        waiting: 0,
        exhausted: false,
      })
      expect(await pool.read(countSales)).toBeDefined()
    },
    STATEMENT_WAIT_MS
  )

  test(
    'when a set-aside reader closes, the read held past the cap takes its slot and the waiting read is served',
    async () => {
      const pool = openPool(1)
      // A reader already open, so the first long read is surely running when it is given up.
      await pool.read(countSales)
      const first = givingUpWatch()
      const firstRead = outcomeOf(pool.read(longCount, first.watch))
      await Bun.sleep(100)
      first.handle.giveUp?.(new Error('first left'))
      await firstRead
      // Three times the first one's work, started meanwhile: still computing once the first returns.
      const held = givingUpWatch()
      const heldRead = outcomeOf(pool.read(longerCount, held.watch))
      held.handle.giveUp?.(new Error('held left'))
      await heldRead
      const waiting = pool.read(countSales)
      expect(pool.figures()).toEqual({
        active: 1,
        limit: 1,
        setAside: 1,
        waiting: 1,
        exhausted: true,
      })
      // The waiting read is served before the held statement returns, on a fresh reader.
      expect(await waiting).toBeDefined()
      expect(first.handle.returned).toBe(true)
      expect(held.handle.returned).toBe(false)
      expect(pool.figures()).toEqual({
        active: 0,
        limit: 1,
        setAside: 1,
        waiting: 0,
        exhausted: false,
      })
      expect(await eventually(() => held.handle.returned)).toBe(true)
      expect(await eventually(() => pool.figures().setAside === 0)).toBe(true)
      expect(pool.figures()).toEqual({
        active: 0,
        limit: 1,
        setAside: 0,
        waiting: 0,
        exhausted: false,
      })
    },
    STATEMENT_WAIT_MS
  )

  test('a reader left inside a transaction ends at its next read, and a fresh one replaces it', async () => {
    const pool = openPool(1)
    // A statement that leaves a transaction open, which no engine path sends.
    await pool.read({ sql: 'BEGIN', params: [], shape: 'all' })
    const before = (await outcomeOf(pool.read(countSales))) as Error
    expect(before.message).toBe('A SQLite reader ended before it answered.')
    expect(pool.figures()).toEqual({
      active: 0,
      limit: 1,
      setAside: 0,
      waiting: 0,
      exhausted: false,
    })
    const counted = (await pool.read(countSales)) as { n: number }
    writer.run("INSERT INTO sales (item, amount) VALUES ('Mooring line', 45)")
    // The fresh reader holds no snapshot between reads: it sees the commit.
    expect(await pool.read(countSales)).toEqual({ n: counted.n + 1 })
  })

  test(
    'closing leaves no reader behind, set-aside ones included',
    async () => {
      const pool = openPool(2)
      const { handle, watch } = givingUpWatch()
      const abandoned = outcomeOf(pool.read(slowCount, watch))
      handle.giveUp?.(new Error('its reader left'))
      await abandoned
      const running = outcomeOf(pool.read(slowCount))
      expect(pool.figures().setAside).toBe(1)
      await pool.close()
      await running
      expect(pool.figures()).toEqual({
        active: 0,
        limit: 2,
        setAside: 0,
        waiting: 0,
        exhausted: false,
      })
      expect(handle.returned).toBe(true)
    },
    STATEMENT_WAIT_MS
  )
})

/** A watch that hands out its batch's give-up and counts the notes its reader posts. */
const notingWatch = () => {
  const handle: { giveUp?: (error: Error) => void; notes: number; returned: boolean } = {
    notes: 0,
    returned: false,
  }
  const watch = {
    refusal: () => undefined,
    running: (giveUp: (error: Error) => void) => {
      handle.giveUp = giveUp
      return Object.assign(
        () => {
          handle.returned = true
        },
        {
          progressed: () => {
            handle.notes += 1
          },
        }
      )
    },
  }
  return { handle, watch }
}

describe('readBatch', () => {
  test(
    'every statement reads the snapshot the first one opened, whatever commits meanwhile',
    async () => {
      const pool = openPool(1)
      const { handle, watch } = notingWatch()
      const batch = pool.readBatch([countSales, slowCount, countSales], watch)
      // The first statement has returned: the writer commits while the batch still runs.
      expect(await eventually(() => handle.notes >= 1)).toBe(true)
      writer.run("INSERT INTO sales (item, amount) VALUES ('Fog horn', 80)")
      const [before, , after] = (await batch) as readonly [{ n: number }, unknown, { n: number }]
      expect(after).toEqual(before)
      expect(handle.notes).toBe(3)
      // Rolled back once answered: the next read sees the commit.
      expect(await pool.read(countSales)).toEqual({ n: before.n + 1 })
    },
    STATEMENT_WAIT_MS
  )

  test('a write in a batch is refused, nothing of it stays, and the reader reads on', async () => {
    const pool = openPool(1)
    const before = (await pool.read(countSales)) as { n: number }
    const refused = await pool
      .readBatch([
        countSales,
        { sql: "INSERT INTO sales (item) VALUES ('x')", params: [], shape: 'all' },
      ])
      .then(
        () => undefined,
        (error: unknown) => error as Error & { readonly code?: string }
      )
    expect(refused?.code).toBe('SQLITE_READONLY')
    writer.run("INSERT INTO sales (item, amount) VALUES ('Bilge pump', 240)")
    // No transaction left open on the reader: it sees the commit made after the failed batch.
    expect(await pool.readBatch([countSales])).toEqual([{ n: before.n + 1 }])
    expect(pool.figures()).toEqual({
      active: 0,
      limit: 1,
      setAside: 0,
      waiting: 0,
      exhausted: false,
    })
  })

  test(
    'a batch given up between its statements is rejected once, with no rows, and its reader set aside',
    async () => {
      const pool = openPool(1)
      await pool.read(countSales)
      const { handle, watch } = notingWatch()
      const abandoned = outcomeOf(pool.readBatch([countSales, longCount, countSales], watch))
      expect(await eventually(() => handle.notes >= 1)).toBe(true)
      const gone = new Error('its reader left')
      handle.giveUp?.(gone)
      expect(await abandoned).toBe(gone)
      expect(pool.figures()).toEqual({
        active: 0,
        limit: 1,
        setAside: 1,
        waiting: 0,
        exhausted: false,
      })
      expect(await pool.read(countSales)).toBeDefined()
      expect(await eventually(() => pool.figures().setAside === 0)).toBe(true)
      expect(handle.returned).toBe(true)
      // Nothing of the batch reaches its caller once given up: no third note.
      expect(handle.notes).toBeLessThan(3)
    },
    STATEMENT_WAIT_MS
  )
})
