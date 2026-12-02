/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Row-level READ gates for a caller who is not an HTTP session: the list filter
 * and the single-record check that apply a table's `read.when` rule to her.
 * Shared by the MCP table tools and the calendar feed, which both answer as a
 * named person on a request that carries no session cookie.
 *
 * An unrestricted context (an admin-equivalent role) skips row scoping. An
 * ABSENT context means the caller carries no identity — only the fail-closed
 * fallback caller, since every credential `/mcp` accepts names a user — and a
 * rule cannot be evaluated for nobody, so every row the rule governs is
 * denied, the way that caller is already denied every tool.
 */

import { projectRowRule } from '@/domain/models/app/tables/row-level-rule-projection-service'
import { rowPassesRule } from '@/domain/models/app/tables/row-level-write-decision-service'
import { readStoredValues } from '@/domain/models/app/tables/stored-value-service'
import type { Table } from '@/domain/models/app'
import type {
  CurrentUserContext,
  RowLevelFilterNode,
} from '@/domain/models/app/tables/row-level-evaluator-service'

/**
 * Build the Z-3 read-side filter for list queries, from the records list's own
 * projection of the rule (`projectRowRule`). Returns:
 *   - `undefined`  → no row-level predicate (or admin bypass) — list everything
 *   - `'empty'`    → match nothing: the caller has no identity, or the
 *                    predicate resolves to no rows (e.g. no user_access rows
 *                    for the scope) — caller short-circuits
 *   - `'reject'`   → predicate could not be projected — same short-circuit
 *   - `{ and }`    → AND clause to merge with the request filter
 *
 * A composite group projects to a nested AND/OR filter node in which an empty
 * `in` is scoped to its branch (rendered `IN (NULL)`), so the whole-predicate
 * `'empty'` short-circuit applies to a single triple only.
 */
export const buildReadListFilter = (
  table: Table,
  ctx: CurrentUserContext | undefined
): undefined | 'empty' | 'reject' | { readonly and: readonly RowLevelFilterNode[] } => {
  const rlp = table.rowLevelPermissions
  if (!rlp?.read?.when) return undefined
  if (ctx === undefined) return 'empty'
  const projected = projectRowRule(rlp, 'read', ctx)
  if (projected === 'bypass' || projected === 'no-rlp') return undefined
  if (projected === 'empty') return 'empty'
  return projected === undefined ? 'reject' : { and: [projected] }
}

/**
 * Apply the row-level read predicate to a single fetched record. Returns
 * true when the record is in scope for the caller, false otherwise — and
 * false for a caller with no identity whenever the table declares a rule.
 */
export const recordPassesReadPredicate = (
  table: Table,
  record: Readonly<Record<string, unknown>>,
  ctx: CurrentUserContext | undefined
): boolean =>
  // The records API's own row rule, over the row as it reads it (SQLite `1`/`0`
  // read as booleans): one decision for both transports.
  rowPassesRule(table.rowLevelPermissions, 'read', readStoredValues(table, record), ctx)
