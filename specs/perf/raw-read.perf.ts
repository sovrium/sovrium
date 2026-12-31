/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import { quantile } from './_perf-measure'
import { perfDialects, perfMode, perfRecorder } from './_perf-record'
import { RAW_READ_TABLE, rawReadApp, rawReadSeed } from './shapes/raw-read'
import type { APIResponse } from '@playwright/test'

/**
 * Performance check, shape `raw-read`: a signed-in member's REPEAT read of
 * one record and of one page of records, through the records API.
 *
 * | Scenario | Metric | What it counts |
 * |---|---|---|
 * | `repeat-read` | `sql-statements-record-read` | statements of `GET /records/:id`, the second time |
 * | `repeat-read` | `sql-statements-list-read` | statements of `GET /records`, the second time |
 *
 * The reader has read the table once already, so nothing about her changed between the reads: what
 * the counts measure is the identity cost of a plain read plus its query. The identity stamp
 * (ADR-070 D8, DEC-1666) bounds them at 2 and 3.
 *
 * Driven by `bun run perf:check` (`docs/infrastructure/testing/performance-check.md`);
 * tagged `@perf`, outside `@regression` and outside the full suite.
 */

/** Timed mode: reads per kind, reported as a median. */
const TIMED_RUNS = 20

const statementsOf = (response: APIResponse): number | null => {
  const raw = response.headers()['x-sovrium-db-queries']
  const value = raw === undefined ? Number.NaN : Number(raw)
  return Number.isFinite(value) ? value : null
}

for (const dialect of perfDialects()) {
  test.describe(`PERF raw-read [${dialect}]`, () => {
    test(
      `PERF-RAW-READ-${dialect.toUpperCase()}: a member's repeat read of one record and one page`,
      { tag: ['@perf'] },
      async (
        { startServerWithSchema, createAuthenticatedUser, executeQuery, request },
        testInfo
      ) => {
        test.setTimeout(180_000)
        const record = perfRecorder(testInfo, 'raw-read', dialect)
        await startServerWithSchema(rawReadApp, {
          databaseEngine: dialect,
          env: { SOVRIUM_DB_QUERY_HEADER: 'on' },
        })
        for (const statement of rawReadSeed()) await executeQuery(statement)
        await createAuthenticatedUser()

        const one = `/api/tables/${RAW_READ_TABLE}/records/1`
        const page = `/api/tables/${RAW_READ_TABLE}/records`

        // The first read after sign-in: everything after it is a repeat read.
        const first = await request.get(page)
        expect(first.status(), await first.text()).toBe(200)

        if (perfMode() === 'counts') {
          const oneRead = await request.get(one)
          expect(oneRead.status(), await oneRead.text()).toBe(200)
          const pageRead = await request.get(page)
          expect(pageRead.status(), await pageRead.text()).toBe(200)
          record('repeat-read', 'sql-statements-record-read', statementsOf(oneRead))
          record('repeat-read', 'sql-statements-list-read', statementsOf(pageRead))
          return
        }

        const timeOf = async (path: string): Promise<number> => {
          const start = performance.now()
          const response = await request.get(path)
          expect(response.status()).toBe(200)
          return performance.now() - start
        }
        const oneTimes: number[] = []
        const pageTimes: number[] = []
        for (let run = 0; run < TIMED_RUNS; run++) {
          oneTimes.push(await timeOf(one))
          pageTimes.push(await timeOf(page))
        }
        record('repeat-read', 'record-read-p50', quantile(oneTimes, 0.5), 'ms')
        record('repeat-read', 'list-read-p50', quantile(pageTimes, 0.5), 'ms')
      }
    )
  })
}
