/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * SQLite coverage for `readDatabaseFootprint`.
 *
 * WHY THIS FILE EXISTS
 * --------------------
 * The E2E suite defaults to **PostgreSQL**: `specs/fixtures.ts` branches on an
 * explicit `databaseEngine` and throws when a SQLite query is attempted without
 * it, so `specs/footprint/overview.spec.ts` exercises the
 * `pg_total_relation_size` arm and nothing else. Both SQLite behaviours —
 * `dbstat` present, and `dbstat` absent — would therefore ship with zero
 * coverage, on the engine every zero-config self-hosted install actually runs.
 *
 * The probe-failure path is the one that would regress silently: if the
 * fallback ever degraded to `bytes: 0` instead of `bytes: null`, every table on
 * a `dbstat`-less build would report "measured, and empty", a fabricated number
 * indistinguishable from a real one. Nothing else in the suite would notice.
 *
 * Precedent for the temp-file + `DATABASE_URL` shape:
 * `schema/schema-initializer.sqlite.smoke.test.ts`.
 */

import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Database } from 'bun:sqlite'
import { describe, test, expect, beforeAll, afterAll, beforeEach } from 'bun:test'
import { drizzle } from 'drizzle-orm/bun-sqlite'
import { readDatabaseFootprint, resetDbstatProbeCache } from './storage-footprint-repository-live'
import type { RawSqlRunner } from '@/infrastructure/database/sql/dialect-execute'
import type { SQL } from 'drizzle-orm'

/**
 * Raw SQL text of a Drizzle `sql` template.
 *
 * Used by the dbstat-less stubs below to fail ONLY the `dbstat` statements —
 * which is exactly what a libsqlite built without `SQLITE_ENABLE_DBSTAT_VTAB`
 * does (`no such table: dbstat`). Every other statement, including the
 * page-count total, still runs for real against the temp database.
 */
const sqlText = (query: Readonly<SQL>): string =>
  ((query as unknown as { readonly queryChunks?: readonly unknown[] }).queryChunks ?? [])
    .map((chunk) => {
      // Drizzle types a `StringChunk`'s value as a string or as a string[].
      const value = (chunk as { readonly value?: unknown }).value
      if (Array.isArray(value)) return value.join('')
      return typeof value === 'string' ? value : ''
    })
    .join('')

/**
 * A runner simulating a libsqlite built WITHOUT `SQLITE_ENABLE_DBSTAT_VTAB`:
 * every `dbstat` statement raises `no such table: dbstat`, and every other
 * statement — including the page-count total — runs for real against the temp
 * database. `onProbe` records each rejected statement so a test can count how
 * often the availability probe actually fired.
 */
const dbstatLessRunner = (onProbe?: (text: string) => void): RawSqlRunner => ({
  all: (query: Readonly<SQL>) => {
    const text = sqlText(query)
    if (text.includes('dbstat')) {
      onProbe?.(text)
      throw new Error('no such table: dbstat')
    }
    return runner.all?.(query)
  },
})

let priorDatabaseUrl: string | undefined
let tempDir: string
let dbPath: string
let sqlite: Database
let runner: RawSqlRunner

/** ~900 KB across 600 rows, mirroring the E2E seed volume. */
const SEED_ROWS = 600
const ROW_PAYLOAD = 'sovrium-footprint-seed-row-'.repeat(56).slice(0, 1500)

beforeAll(() => {
  priorDatabaseUrl = process.env.DATABASE_URL
  tempDir = mkdtempSync(join(tmpdir(), 'sovrium-footprint-'))
  dbPath = join(tempDir, 'footprint.db')
  // Pin the dialect resolver to SQLite for this file. `readDatabaseFootprint`
  // takes its runner as a parameter, so no module-level `db` memo is touched.
  process.env.DATABASE_URL = `file:${dbPath}`

  sqlite = new Database(dbPath, { create: true })
  sqlite.exec('CREATE TABLE notes (id INTEGER PRIMARY KEY, body TEXT)')
  sqlite.exec('CREATE TABLE tags (id INTEGER PRIMARY KEY, label TEXT)')
  const insert = sqlite.prepare('INSERT INTO notes (body) VALUES (?)')
  sqlite.transaction(() => {
    Array.from({ length: SEED_ROWS }, (_unused, index) =>
      insert.run(`${ROW_PAYLOAD}${String(index).padStart(6, '0')}`)
    )
  })()

  runner = drizzle({ client: sqlite }) as unknown as RawSqlRunner
})

afterAll(() => {
  sqlite.close()
  if (priorDatabaseUrl === undefined) {
    delete process.env.DATABASE_URL
  } else {
    process.env.DATABASE_URL = priorDatabaseUrl
  }
  rmSync(tempDir, { recursive: true, force: true })
})

// The probe memo is module-level state shared by every test in this process,
// so the dbstat-less case would otherwise poison whatever runs after it.
beforeEach(() => {
  resetDbstatProbeCache()
})

describe('readDatabaseFootprint — SQLite dbstat arm', () => {
  test('sizes each table from dbstat and reports the database total separately', async () => {
    const footprint = await readDatabaseFootprint('sqlite', runner, ['notes', 'tags'])

    const notes = footprint.tables.find((row) => row.tableName === 'notes')
    const tags = footprint.tables.find((row) => row.tableName === 'tags')

    // Every row cites the SQLite sizing source, and the seeded table reports a
    // real six-figure count — an all-zero or all-null payload cannot pass here.
    expect(notes?.measurement).toBe('sqlite_dbstat')
    expect(tags?.measurement).toBe('sqlite_dbstat')
    expect(notes?.bytes ?? 0).toBeGreaterThan(200_000)

    // The rows are not uniformly anything: a ~900 KB table and an empty one
    // cannot share a byte count unless the number is a constant.
    expect(notes?.bytes).not.toBe(tags?.bytes)

    // The whole-database figure is its own number and covers every table, so
    // it must exceed the largest one it contains.
    expect(footprint.totalBytes).toBeGreaterThan(notes?.bytes ?? 0)
  })

  test('reports a configured-but-absent table as unavailable rather than empty', async () => {
    const footprint = await readDatabaseFootprint('sqlite', runner, ['notes', 'never_created'])
    const missing = footprint.tables.find((row) => row.tableName === 'never_created')

    // "Not there" is not "empty" — a `0` here would claim the relation was
    // sized and found to hold nothing.
    expect(missing?.bytes).toBeNull()
    expect(missing?.measurement).toBe('unavailable')
  })

  test('preserves the requested table order', async () => {
    const footprint = await readDatabaseFootprint('sqlite', runner, ['tags', 'notes'])
    expect(footprint.tables.map((row) => row.tableName)).toEqual(['tags', 'notes'])
  })
})

describe('readDatabaseFootprint — SQLite build without dbstat', () => {
  test('falls back to unavailable rows — never a fabricated zero — and still reports the total', async () => {
    const footprint = await readDatabaseFootprint('sqlite', dbstatLessRunner(), ['notes', 'tags'])

    // A `0` here is the whole failure mode this fallback exists to prevent: it
    // would present an unmeasurable table as a measured, empty one.
    expect(footprint.tables).toEqual([
      { tableName: 'notes', bytes: null, measurement: 'unavailable' },
      { tableName: 'tags', bytes: null, measurement: 'unavailable' },
    ])

    // The database total is sourced from page_count × page_size, NOT from
    // dbstat, so it survives the probe failure intact.
    expect(footprint.totalBytes).toBeGreaterThan(200_000)
  })

  test('probes dbstat once per process and reuses the answer', async () => {
    const probes: string[] = []
    const countingRunner = dbstatLessRunner((text) => probes.push(text))

    await readDatabaseFootprint('sqlite', countingRunner, ['notes'])
    await readDatabaseFootprint('sqlite', countingRunner, ['notes'])

    // Availability is a property of the linked SQLite build and cannot change
    // while the process lives, so re-probing would spend a statement per
    // dashboard request to re-derive a constant.
    expect(probes).toHaveLength(1)
  })
})
