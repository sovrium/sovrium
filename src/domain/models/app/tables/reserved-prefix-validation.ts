/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { sanitizeTableName } from '@/domain/kernel/sql/table-naming'
import { isReservedInternalPrefix } from './internal-tables'

/** A table as far as its name is judged here. Loose-typed so the AppSchema filter keeps its type. */
type NamedTable = { readonly name: string }

/**
 * A user table must not use the reserved `auth_` / `system_` prefixes, judged
 * on the name it is stored under.
 *
 * These prefixes are claimed by the engine's admin-only internal tools
 * (`{app}_auth_user_list`, `{app}_system_activity_logs_list`); a user table
 * named with one would be shadowed by, or shadow, an internal tool. Returns
 * `true` when every table passes, else the refusal naming the first offender.
 */
export const validateNoReservedTablePrefixes = (app: {
  readonly tables?: ReadonlyArray<NamedTable>
}): true | string => {
  const violator = app.tables?.find((t) => isReservedInternalPrefix(t.name))
  if (violator === undefined) return true
  const derived = sanitizeTableName(violator.name)
  const stored = derived === violator.name ? '' : ` (stored as '${derived}')`
  return `Table '${violator.name}'${stored} uses a reserved prefix ('auth_' or 'system_'); rename to avoid collision with admin internals MCP tools`
}
