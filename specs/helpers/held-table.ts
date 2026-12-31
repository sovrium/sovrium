/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { expect } from '@playwright/test'
import type { ExecuteQueryFn } from '@/specs/fixtures'

/**
 * HOLD A WHOLE TABLE IN THE DATABASE, SO A REQUEST TOUCHING IT WAITS AS LONG AS
 * THE SPEC SAYS.
 *
 * The spec's own session takes `ACCESS EXCLUSIVE` on the table and sleeps, on
 * PostgreSQL: every read and every write of the table waits behind it until the
 * sleep ends, as it would behind a long migration. A request's handler is then
 * exactly as slow as the spec decides, on any machine, and the limit under test
 * (the idle guard, the API deadline) is the only thing that can answer first.
 *
 * Not a synchronous webhook: a webhook run still going two seconds before the
 * earlier of the idle guard and the API deadline is answered `202` with its
 * run, so neither limit ever answers a webhook.
 */

/** Whether a granted `ACCESS EXCLUSIVE` lock is held on `table`. */
const lockGranted = async (executeQuery: ExecuteQueryFn, table: string): Promise<boolean> => {
  const result = await executeQuery(
    `SELECT count(*)::int AS n FROM pg_locks l JOIN pg_class c ON c.oid = l.relation
      WHERE c.relname = $1 AND l.granted AND l.mode = 'AccessExclusiveLock'`,
    [table]
  )
  return Number((result.rows[0] as { readonly n?: number } | undefined)?.n ?? 0) > 0
}

/** A table held by the spec, and the moment it lets go. */
export interface HeldTable {
  /** Settles once the spec's session has let go of the table. */
  readonly released: Promise<void>
}

/**
 * Hold `table` for `ms` milliseconds, in a transaction of the spec's own, and
 * answer once the lock is granted, so a request sent next is sure to wait.
 */
export const holdTable = async (
  executeQuery: ExecuteQueryFn,
  table: string,
  ms: number
): Promise<HeldTable> => {
  const released = executeQuery([
    `LOCK TABLE ${table} IN ACCESS EXCLUSIVE MODE`,
    `SELECT pg_sleep(${String(ms / 1000)})`,
  ]).then(() => undefined)
  await expect.poll(() => lockGranted(executeQuery, table), { timeout: 10_000 }).toBe(true)
  return { released }
}
