/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { drizzle as drizzlePg } from 'drizzle-orm/bun-sql'
import { recordDbQueryIssued } from '@/infrastructure/telemetry/db-query-counter'
import type { PgDb } from './portable-db'
import type { SQL } from 'bun'
import type { Logger } from 'drizzle-orm'

/**
 * Per-request query-count tap (the keystone of the query-count seam — see
 * `@/infrastructure/telemetry/db-query-counter`). Both driver sessions call
 * `logQuery` exactly once per issued statement (`bun-sql/session.js` and
 * `bun-sqlite/session.js`: `all()` either logs directly or delegates to
 * `values()`, which logs — never both), so incrementing here counts each
 * statement exactly once, on both dialects. `recordDbQueryIssued` is a no-op
 * outside a counted request (ALS store absent), so boot/listener queries
 * cost one map lookup and record nothing. The statement text is passed along
 * so a catalog lookup is counted as one too.
 */
export const countingLogger: Logger = {
  logQuery: (query: string): void => recordDbQueryIssued(query),
}

/**
 * The PostgreSQL client over ONE connection reserved from the pool (or a
 * transaction begun on it), built as the pool's own is: its statements counted
 * in the request's query cost, and `int8` read as text (bun:sql's default, see
 * `db-bun.ts`).
 */
export const drizzleOverReserved = (reserved: SQL): PgDb =>
  drizzlePg({ client: reserved, logger: countingLogger })
