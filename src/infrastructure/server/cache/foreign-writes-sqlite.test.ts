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
import { sql } from 'drizzle-orm'
import { Effect } from 'effect'
import {
  makeSerializedSqliteClient,
  type SerializedSqliteClient,
} from '@/infrastructure/database/drizzle/sqlite-serialized-client'
import { applySqlitePragmas } from '@/infrastructure/database/sql/sqlite-pragmas'
import { makeSqliteForeignWrites } from './foreign-writes-sqlite'
import { currentWriteGeneration } from './write-generations'

/**
 * Writes from another process on SQLite, across real processes: the server's
 * connection is a serialized client over a file, and a CHILD `bun` process
 * opens the same file and commits, as `sovrium seed` does beside a server.
 */

const APP = 'sqlite-foreign-app'

/** A child process that opens the database file and runs `body` against it (`db`). */
const child = (path: string, body: string) =>
  Bun.spawn(
    [
      process.execPath,
      '-e',
      `import { Database } from 'bun:sqlite'
       const db = new Database(process.env.FOREIGN_DB_PATH)
       db.exec('PRAGMA busy_timeout = 5000')
       ${body}
       db.close()`,
    ],
    { env: { ...process.env, FOREIGN_DB_PATH: path }, stdout: 'pipe', stderr: 'inherit' }
  )

const generation = () => currentWriteGeneration(APP, 'items')

/** Run a child to its end; fails the test when it does not exit cleanly. */
const runChild = async (path: string, body: string): Promise<void> => {
  const process = child(path, body)
  expect(await process.exited).toBe(0)
}

describe.skipIf(process.platform === 'win32')('foreign writes on SQLite', () => {
  const state: { dir: string; path: string; raw?: BunSqlite; db?: SerializedSqliteClient } = {
    dir: '',
    path: '',
  }
  const logged: string[] = []
  const db = (): SerializedSqliteClient => {
    if (state.db === undefined) throw new Error('the database is open')
    return state.db
  }
  const checks = () => makeSqliteForeignWrites(() => db().$dataVersion())

  beforeAll(() => {
    state.dir = mkdtempSync(join(tmpdir(), 'sovrium-foreign-writes-'))
    state.path = join(state.dir, 'app.db')
    const raw = new BunSqlite(state.path, { create: true })
    applySqlitePragmas(raw)
    raw.run('CREATE TABLE items (id INTEGER PRIMARY KEY, label TEXT)')
    state.raw = raw
    state.db = makeSerializedSqliteClient(raw, {
      logQuery: (query) => {
        logged.push(query)
      },
    })
  })

  afterAll(() => {
    state.raw?.close()
    rmSync(state.dir, { recursive: true, force: true })
  })

  test('the first check moves every table; nothing moves again while nobody else commits', async () => {
    const foreign = checks()
    const before = generation()
    expect(await Effect.runPromise(foreign.catchUp)).toBe('current')
    const first = generation()
    expect(first).toBeGreaterThan(before)
    expect(await Effect.runPromise(foreign.catchUp)).toBe('current')
    expect(generation()).toBe(first)
  })

  test("the server's own writes and its own checkpoints never move the probe", async () => {
    const foreign = checks()
    await Effect.runPromise(foreign.catchUp)
    const settled = generation()
    await db().run(sql`INSERT INTO items (label) VALUES ('own')`)
    await db().transaction(async (tx) => {
      await tx.run(sql`INSERT INTO items (label) VALUES ('own, in a transaction')`)
    })
    state.raw?.run('PRAGMA wal_checkpoint(TRUNCATE)')
    expect(await Effect.runPromise(foreign.catchUp)).toBe('current')
    expect(generation()).toBe(settled)
  })

  test('a commit made by another process is seen by the next check, and its rows are readable', async () => {
    const foreign = checks()
    await Effect.runPromise(foreign.catchUp)
    const settled = generation()
    await runChild(state.path, `db.run("INSERT INTO items (label) VALUES ('from the child')")`)
    expect(await Effect.runPromise(foreign.catchUp)).toBe('current')
    expect(generation()).toBeGreaterThan(settled)
    const rows = await db().all<{ readonly label: string }>(
      sql`SELECT label FROM items WHERE label = 'from the child'`
    )
    expect(rows).toHaveLength(1)
  })

  test('a process committing in batches is seen batch by batch while it still runs', async () => {
    const foreign = checks()
    await Effect.runPromise(foreign.catchUp)
    const running = child(
      state.path,
      `for (const batch of [1, 2, 3]) {
         db.run("INSERT INTO items (label) VALUES ('batch')")
         await Bun.sleep(300)
       }`
    )
    const done = { value: false }
    void running.exited.then(() => {
      done.value = true
    })
    const seen = new Set<number>()
    // Polled every 20 ms while the child runs: each commit is its own move.
    while (!done.value) {
      await Effect.runPromise(foreign.catchUp)
      seen.add(generation())
      await Bun.sleep(20)
    }
    expect(await running.exited).toBe(0)
    // The value it started from, then one more for each of the three commits.
    expect(seen.size).toBeGreaterThanOrEqual(4)
  })

  test('a commit made while a request holds a transaction is seen by the first check after it', async () => {
    const foreign = checks()
    await Effect.runPromise(foreign.catchUp)
    const settled = generation()
    const order: string[] = []
    const probed: { pending?: Promise<unknown> } = {}
    await db().transaction(
      async (tx) => {
        await tx.all(sql`SELECT COUNT(*) FROM items`)
        await runChild(state.path, `db.run("INSERT INTO items (label) VALUES ('during')")`)
        // Issued outside the transaction: it waits for the transaction to end.
        probed.pending = Effect.runPromise(foreign.catchUp).then(() => order.push('probed'))
        await Bun.sleep(50)
        order.push('transaction ended')
      },
      { behavior: 'deferred' }
    )
    await probed.pending
    expect(order).toEqual(['transaction ended', 'probed'])
    expect(generation()).toBeGreaterThan(settled)
  })

  test('the probe is never a counted statement', async () => {
    const foreign = checks()
    const before = logged.length
    await Effect.runPromise(foreign.catchUp)
    await Effect.runPromise(foreign.catchUp)
    expect(logged.length).toBe(before)
  })

  test('a probe that cannot be read answers unknown and moves nothing', async () => {
    const settled = generation()
    const failing = makeSqliteForeignWrites(() => Promise.reject(new Error('disk I/O error')))
    expect(await Effect.runPromise(failing.catchUp)).toBe('unknown')
    expect(await Effect.runPromise(makeSqliteForeignWrites(() => undefined).catchUp)).toBe(
      'unknown'
    )
    expect(generation()).toBe(settled)
  })
})
