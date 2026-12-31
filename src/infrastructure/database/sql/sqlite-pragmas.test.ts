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
import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import {
  applySqlitePragmas,
  isSqliteLocked,
  sqliteLockHint,
  SQLITE_BUSY_TIMEOUT_MS,
} from './sqlite-pragmas'

/**
 * The timeout the contention test waits out.
 *
 * Deliberately NOT {@link SQLITE_BUSY_TIMEOUT_MS}: the production value is 5s
 * and a suite that spends 5s proving a wait is a suite people stop running.
 * The override parameter exists for exactly this.
 */
const TEST_BUSY_TIMEOUT_MS = 300

/** How long the out-of-process holder keeps the database locked. */
const HOLD_MS = 250

let dir: string
let path: string

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'sovrium-sqlite-pragmas-'))
  path = join(dir, 'db.sqlite')
})

afterEach(() => {
  rmSync(dir, { recursive: true, force: true })
})

/** Read a PRAGMA back off a connection. */
const readPragma = (client: BunSqlite, name: string): unknown =>
  Object.values(client.query(`PRAGMA ${name}`).get() as Record<string, unknown>)[0]

describe('applySqlitePragmas', () => {
  test('applies the busy timeout, foreign keys, the rename mode and WAL to a read-write connection', () => {
    const client = new BunSqlite(path, { create: true })
    // What the SQLite Bun bundles on Linux starts with; macOS starts with 1.
    client.exec('PRAGMA legacy_alter_table = OFF')
    applySqlitePragmas(client)

    expect(readPragma(client, 'busy_timeout')).toBe(SQLITE_BUSY_TIMEOUT_MS)
    expect(readPragma(client, 'foreign_keys')).toBe(1)
    expect(readPragma(client, 'legacy_alter_table')).toBe(1)
    expect(readPragma(client, 'journal_mode')).toBe('wal')

    client.close()
  })

  test('honours a busy-timeout override', () => {
    const client = new BunSqlite(path, { create: true })
    applySqlitePragmas(client, { busyTimeoutMs: TEST_BUSY_TIMEOUT_MS })

    expect(readPragma(client, 'busy_timeout')).toBe(TEST_BUSY_TIMEOUT_MS)

    client.close()
  })

  test('a read-only connection gets the busy timeout and nothing that needs write access', () => {
    // Bring the file into existence first — `readonly` cannot create one.
    const seed = new BunSqlite(path, { create: true })
    seed.exec('CREATE TABLE t (a INTEGER)')
    seed.close()

    const client = new BunSqlite(path, { create: false, readonly: true })
    applySqlitePragmas(client, { readOnly: true, busyTimeoutMs: TEST_BUSY_TIMEOUT_MS })

    expect(readPragma(client, 'busy_timeout')).toBe(TEST_BUSY_TIMEOUT_MS)
    // Not WAL: the switch needs write access to the file and its -wal/-shm
    // siblings, so asking for it on a read-only handle is a failure waiting to
    // happen rather than a no-op.
    expect(readPragma(client, 'journal_mode')).not.toBe('wal')

    client.close()
  })
})

/**
 * Hold an EXCLUSIVE write lock on `path` and run `body` against it.
 *
 * Rollback-journal mode (`DELETE`) is used on purpose: it is what a SQLite file
 * is in before anything switches it to WAL, which is precisely the state the
 * migrator meets on a first boot — and the state in which a writer blocks every
 * reader outright.
 */
const whileExclusivelyLocked = (body: () => void): void => {
  const holder = new BunSqlite(path, { create: true })
  holder.exec('PRAGMA journal_mode = DELETE')
  holder.exec('CREATE TABLE t (a INTEGER)')
  holder.exec('BEGIN EXCLUSIVE')
  holder.exec('INSERT INTO t VALUES (1)')
  try {
    body()
  } finally {
    holder.exec('ROLLBACK')
    holder.close()
  }
}

/** Produce a genuine driver lock error and hand it to `assert`. */
const whileLockedError = (assert: (error: unknown) => void): void =>
  whileExclusivelyLocked(() => {
    const client = new BunSqlite(path, { create: true })
    try {
      client.query('SELECT name FROM sqlite_master').all()
      throw new Error('expected the locked database to refuse this read')
    } catch (error) {
      assert(error)
    } finally {
      client.close()
    }
  })

describe('boot-time contention', () => {
  test('WITHOUT the pragmas a second connection is refused immediately', () => {
    // The control: a connection with no busy timeout does not wait at all, and
    // a momentary overlap reads as `Sovrium failed to start: … SQLiteError:
    // database is locked`. A busy timeout of 0 is SQLite's "never wait": the
    // refusal below is immediate by the driver's contract, which no clock
    // reading would prove better.
    whileExclusivelyLocked(() => {
      const client = new BunSqlite(path, { create: true })
      expect(readPragma(client, 'busy_timeout')).toBe(0)
      expect(() => client.query('SELECT name FROM sqlite_master').all()).toThrow(
        /database is locked/i
      )
      client.close()
    })
  })

  test('WITH the busy timeout the connection waits instead of failing at once', () => {
    whileExclusivelyLocked(() => {
      const client = new BunSqlite(path, { create: true })
      // `readOnly` selects "busy timeout only", which is not a contrivance: it
      // is exactly the configuration the three read-only boot connections get
      // (`readAppliedNames`, `migrate --check`, `--dry-run`). Isolating the
      // timeout is also what keeps this test about the timeout — the WAL switch
      // has a contention story of its own, asserted separately below.
      applySqlitePragmas(client, { readOnly: true, busyTimeoutMs: TEST_BUSY_TIMEOUT_MS })
      const started = Date.now()
      // Refused — the holder never lets go, and nothing can rescue that — but
      // only once the connection SPENT ITS TIMEOUT waiting, which is what turns
      // a momentary overlap into a successful boot.
      expect(() => client.query('SELECT name FROM sqlite_master').all()).toThrow(
        /database is locked/i
      )
      expect(Date.now() - started).toBeGreaterThanOrEqual(TEST_BUSY_TIMEOUT_MS)
      client.close()
    })
  })

  test('a connection that waits SUCCEEDS once the lock is released', async () => {
    // The outcome the timeout exists for: a second PROCESS holds the database
    // briefly (a `--watch` restart overlapping the outgoing process, a
    // `sovrium` command, a backup reader) and then lets go.
    //
    // The holder MUST be another process. `bun:sqlite` is synchronous and
    // SQLite's busy handler sleeps the thread, so an in-process release
    // scheduled with `setTimeout` can never fire: the loop is blocked inside
    // the very query that is waiting for it.
    const holder = Bun.spawn(
      [
        'bun',
        '-e',
        `
        const { Database } = require('bun:sqlite')
        const db = new Database(process.argv[1], { create: true })
        db.exec('PRAGMA journal_mode = DELETE')
        db.exec('CREATE TABLE IF NOT EXISTS t (a INTEGER)')
        db.exec('BEGIN EXCLUSIVE')
        db.exec('INSERT INTO t VALUES (1)')
        console.log('LOCKED')
        await Bun.sleep(${HOLD_MS})
        db.exec('ROLLBACK')
        db.close()
        `,
        path,
      ],
      { stdout: 'pipe', stderr: 'pipe' }
    )

    // Wait for the child to confirm it holds the lock, so the race is removed
    // from the test rather than slept through.
    const reader = holder.stdout.getReader()
    const first = await reader.read()
    expect(new TextDecoder().decode(first.value)).toContain('LOCKED')

    const client = new BunSqlite(path, { create: true })
    // A timeout comfortably longer than the hold: the read returns as soon as
    // the lock drops, so the test costs the HOLD, not the timeout.
    applySqlitePragmas(client, { readOnly: true, busyTimeoutMs: HOLD_MS * 10 })

    const started = Date.now()
    const rows = client.query('SELECT name FROM sqlite_master').all()
    const waited = Date.now() - started

    // It waited for the lock rather than being refused, and then succeeded.
    expect(Array.isArray(rows)).toBe(true)
    expect(waited).toBeGreaterThan(0)

    client.close()
    await holder.exited
  })

  test('the WAL switch does NOT contend once the database is already WAL', () => {
    // The fact that makes it safe to run the full pragma set on the migrator's
    // connection at all. `journal_mode = WAL` takes an exclusive moment only
    // when it has to CHANGE the mode — a first boot on a fresh file. On every
    // boot after that it is a no-op that neither blocks nor waits, even while
    // another connection holds the write lock. The holder keeps its lock for
    // the whole call, so a switch that contended could only end refused once
    // its timeout ran out: succeeding is the proof it never waited.
    const holder = new BunSqlite(path, { create: true })
    holder.exec('PRAGMA journal_mode = WAL')
    holder.exec('CREATE TABLE t (a INTEGER)')
    holder.exec('BEGIN IMMEDIATE')
    holder.exec('INSERT INTO t VALUES (1)')

    const client = new BunSqlite(path, { create: true })
    expect(() => applySqlitePragmas(client, { busyTimeoutMs: TEST_BUSY_TIMEOUT_MS })).not.toThrow()
    expect(readPragma(client, 'journal_mode')).toBe('wal')
    // And the reader is not blocked either — that is what WAL buys.
    expect(client.query('SELECT count(*) AS n FROM t').get()).toEqual({ n: 0 })

    client.close()
    holder.exec('ROLLBACK')
    holder.close()
  })

  test('the WAL switch is itself protected, because the timeout is applied first', () => {
    // Order is load-bearing: `PRAGMA journal_mode = WAL` takes an exclusive
    // moment of its own, so with the timeout applied LAST the switch fails
    // instantly against a held lock.
    whileExclusivelyLocked(() => {
      const client = new BunSqlite(path, { create: true })
      const started = Date.now()
      expect(() => applySqlitePragmas(client, { busyTimeoutMs: TEST_BUSY_TIMEOUT_MS })).toThrow(
        /database is locked/i
      )
      // It waited. Had `busy_timeout` been set after the switch, this would be 0.
      expect(Date.now() - started).toBeGreaterThanOrEqual(TEST_BUSY_TIMEOUT_MS)
      client.close()
    })
  })
})

describe('isSqliteLocked', () => {
  test('recognises a real driver refusal', () => {
    whileLockedError((error) => {
      expect(isSqliteLocked(error)).toBe(true)
    })
  })

  test('walks the cause chain, because drizzle wraps rather than rethrows', () => {
    whileLockedError((error) => {
      expect(isSqliteLocked(new Error('Migration failed', { cause: error }))).toBe(true)
    })
  })

  test('says no to anything that is not a lock refusal', () => {
    expect(isSqliteLocked(new Error('no such table: widgets'))).toBe(false)
    expect(isSqliteLocked({ code: 'SQLITE_CONSTRAINT' })).toBe(false)
    expect(isSqliteLocked(undefined)).toBe(false)
    expect(isSqliteLocked(null)).toBe(false)
    expect(isSqliteLocked('database is locked')).toBe(false)
  })

  test('terminates on a self-referential cause chain', () => {
    const cyclic: { cause?: unknown } = {}
    cyclic.cause = cyclic
    expect(isSqliteLocked(cyclic)).toBe(false)
  })
})

describe('sqliteLockHint', () => {
  test('names the file and the wait that already elapsed', () => {
    const hint = sqliteLockHint({ code: 'SQLITE_BUSY' }, '/data/.sovrium/app.sqlite')

    expect(hint).toContain('another process is using /data/.sovrium/app.sqlite')
    expect(hint).toContain('waited 5s')
    expect(hint).toContain('Nothing has been changed')
  })

  test('is empty for anything that is not a lock refusal, so no message is diluted', () => {
    expect(sqliteLockHint(new Error('no such column: issuer'), '/data/app.sqlite')).toBe('')
  })

  test('reports the timeout it was actually given', () => {
    expect(sqliteLockHint({ code: 'SQLITE_BUSY' }, '/data/app.sqlite', 2000)).toContain('waited 2s')
  })
})
