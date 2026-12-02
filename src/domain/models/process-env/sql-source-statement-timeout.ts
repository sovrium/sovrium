/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { parsePositiveIntEnv } from './positive-int-env'

/**
 * The bound, in milliseconds, on every statement the engine runs on an outside
 * SQL database (a `postgres` or `mysql` connection a table reads in place).
 *
 * Env var: SOVRIUM_SQL_SOURCE_STATEMENT_TIMEOUT_MS
 *
 * ## Why env and NOT AppSchema
 *
 * How long a statement may hold a connection is a property of the deployment
 * (how far the outside database is, how loaded it runs), not of the business
 * the app describes, so the operator tunes it where it runs.
 */
export const SQL_SOURCE_STATEMENT_TIMEOUT_ENV_VAR = 'SOVRIUM_SQL_SOURCE_STATEMENT_TIMEOUT_MS'

/** The shortest bound accepted; a shorter one is not a value the engine can use. */
export const MIN_SQL_SOURCE_STATEMENT_TIMEOUT_MS = 1000

/** What the bound falls back to, and the most it may be. */
export interface SqlSourceStatementTimeoutBounds {
  readonly fallback: number
  readonly max: number
}

/**
 * The bound an env snapshot names: the fallback when the variable is absent,
 * blank, not a whole number or under {@link MIN_SQL_SOURCE_STATEMENT_TIMEOUT_MS};
 * capped at `max` when it is above.
 */
export const parseSqlSourceStatementTimeoutMs = (
  processEnv: Readonly<Record<string, string | undefined>>,
  bounds: SqlSourceStatementTimeoutBounds
): number => {
  const value = parsePositiveIntEnv(processEnv[SQL_SOURCE_STATEMENT_TIMEOUT_ENV_VAR])
  if (value === undefined || value < MIN_SQL_SOURCE_STATEMENT_TIMEOUT_MS) return bounds.fallback
  return Math.min(value, bounds.max)
}
