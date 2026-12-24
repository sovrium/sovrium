/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { parseDatabaseReplicaSettings } from './database-replica-settings'

/**
 * How long a statement of a request may run.
 *
 * By default, as long as the deadline of the request it serves, and no longer:
 * `API_TIMEOUT_MS` for an ordinary API call, the route's own deadline where it
 * has a longer one. The engine stops the request's reads at that deadline
 * itself, so each request is bounded by its own deadline, which one setting
 * of the connection could not say. `DATABASE_STATEMENT_TIMEOUT_MS` overrides
 * it, shorter or longer: the database then applies it to every statement of
 * the request pools, and the deadline no longer stops a statement.
 */
export type StatementTimeout =
  | { readonly by: 'request-deadline' }
  | { readonly by: 'DATABASE_STATEMENT_TIMEOUT_MS'; readonly ms: number }

/** The statement timeout `env` sets: the request's deadline unless the variable says otherwise. */
export const statementTimeoutOf = (
  env: Readonly<Record<string, string | undefined>>
): StatementTimeout => {
  const parsed = parseDatabaseReplicaSettings(env)
  const ms = parsed.ok ? parsed.settings.statementTimeoutMs : undefined
  return ms === undefined ? { by: 'request-deadline' } : { by: 'DATABASE_STATEMENT_TIMEOUT_MS', ms }
}
