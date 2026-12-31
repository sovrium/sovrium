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
import { StatementStoppedError } from '@/domain/errors/statement-stopped-error'
import {
  openStatementScope,
  runInStatementScope,
} from '@/infrastructure/database/sql/statement-abandonment'
import { statementFigures } from '@/infrastructure/database/sql/statement-figures'
import { applySqlitePragmas } from '../sql/sqlite-pragmas'
import { openSqliteReaderPool, type SqliteReaderPool } from './sqlite-reader-pool'
import { readBatchOnReader } from './sqlite-reader-routing'

const dir = mkdtempSync(join(tmpdir(), 'sovrium-reader-routing-'))
const path = join(dir, 'harbour.db')
const writer = new BunSqlite(path, { create: true })

const countBerths = { sql: 'SELECT count(*) AS n FROM berths', params: [], shape: 'get' } as const

/** A read long enough to be seen running: a recursive count, no table needed. */
const longCount = {
  sql: 'WITH RECURSIVE n(x) AS (SELECT 1 UNION ALL SELECT x + 1 FROM n WHERE x < 20000000) SELECT count(*) AS c FROM n',
  params: [],
  shape: 'get',
} as const

/** Slow reads scale with the machine's load; the assertions order events, never time them. */
const STATEMENT_WAIT_MS = 60_000

const eventually = async (holds: () => boolean, ms = STATEMENT_WAIT_MS / 2): Promise<boolean> => {
  const until = Date.now() + ms
  while (!holds() && Date.now() < until) await Bun.sleep(20)
  return holds()
}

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
  writer.exec('CREATE TABLE berths (id INTEGER PRIMARY KEY, name TEXT NOT NULL)')
  writer.exec("INSERT INTO berths (name) VALUES ('North quay'), ('Fuel dock')")
})

afterAll(async () => {
  await Promise.all(pools.map((pool) => pool.close()))
  writer.close()
  rmSync(dir, { recursive: true, force: true })
})

describe('readBatchOnReader', () => {
  test(
    'a batch whose caller left while it waited its turn is refused then, never sent',
    async () => {
      const pool = openPool(1)
      const running = pool.read(longCount)
      const caller = new AbortController()
      const batch = outcomeOf(readBatchOnReader(pool, [countBerths], caller.signal))
      caller.abort()
      await running
      const refused = await batch
      expect(refused).toBeInstanceOf(StatementStoppedError)
      expect((refused as StatementStoppedError).reason).toBe('left')
      // Refused at its turn, never run: no reader was set aside for it.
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

  test(
    'under a request, a batch whose caller left while it runs is given up and counted until it returns',
    async () => {
      const pool = openPool(1)
      // A reader already open, so the batch is surely running when its caller leaves.
      await pool.read(countBerths)
      const scope = openStatementScope({ readRequest: true, deadlineStops: false })
      const caller = new AbortController()
      const before = statementFigures().abandonedRunning
      const batch = outcomeOf(
        runInStatementScope(scope, () =>
          readBatchOnReader(pool, [countBerths, longCount], caller.signal)
        )
      )
      await Bun.sleep(100)
      caller.abort()
      const given = await batch
      expect(given).toBeInstanceOf(StatementStoppedError)
      expect(pool.figures().setAside).toBe(1)
      expect(statementFigures().abandonedRunning).toBe(before + 1)
      expect(await eventually(() => pool.figures().setAside === 0)).toBe(true)
      expect(statementFigures().abandonedRunning).toBe(before)
    },
    STATEMENT_WAIT_MS
  )
})
