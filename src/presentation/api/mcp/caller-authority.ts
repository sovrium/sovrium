/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The permission identity of an MCP caller, resolved ONCE per `tools/call`.
 *
 * `McpCaller.role` is the three-tier MCP view (`admin | member | viewer`) that
 * decides which tools are LISTED. It is the wrong input for anything a table
 * declares: a custom `editor` collapses to `member`, so a table granting
 * `editor` refused its own editors, and a custom role ranked BELOW `member`
 * was promoted to it and passed checks that name `member`. Every permission
 * evaluation on the `tools/call` path therefore reads this value instead —
 * the account role exactly as the records API resolves it, plus the caller's
 * group memberships — and hands it to the SAME evaluators the records API
 * calls, never a re-implementation of them. What that identity is, how it is
 * looked up, and how a table's `permissions` judge it, live in
 * `api/runtime/table-tool-authority`, which the OAuth consent screen asks too.
 */

import { validateFieldWritePermissions } from '@/presentation/api/runtime/field-permission-validator'
import type { McpCaller } from './auth'
import type { App, Table } from '@/domain/models/app'
import type {
  AuthorityAccount,
  CallerAuthority,
} from '@/presentation/api/runtime/table-tool-authority'

/**
 * Whose authority an MCP call is judged by: the caller's account role as the
 * records API resolves it, and her user. Only the fail-closed fallback caller
 * carries no account role; it falls back to its tier.
 */
export const authorityAccountOf = (caller: McpCaller): AuthorityAccount => ({
  role: caller.accountRole ?? caller.role,
  userId: caller.userId,
})

/**
 * The first field in `fields` the caller may not write, through the same
 * `validateFieldWritePermissions` the records API's create and update paths
 * call — admin-equivalent bypass included, and a field the caller may not read
 * refused unless its `write` grant names her — or `undefined` when all are
 * writable.
 */
export const findFirstFieldWriteViolation = (
  app: App,
  table: Table,
  authority: CallerAuthority,
  fields: Readonly<Record<string, unknown>>
): string | undefined =>
  validateFieldWritePermissions(
    app,
    table.name,
    { role: authority.role, groups: authority.groups },
    fields
  )[0]
