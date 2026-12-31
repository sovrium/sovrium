/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Which table a `{app}_{table}_{operation}` tool names, and whether its caller
 * reads that table at all.
 *
 * A table's READ tools (`_list`, `_read`) exist for a caller only where the
 * records list would answer her: the table's read gate admits her, and her
 * list of it admits her at least one row ({@link readerRowsOf}). Elsewhere the
 * records API answers her as a table that does not exist, so `tools/list`
 * offers her neither tool, and a call naming one is answered exactly as a call
 * naming a tool the server does not have. Each write tool (`_create`,
 * `_update`, `_delete`) exists for her only where the table's `permissions`
 * admit her — account role and groups — to that write, and a call naming one
 * she is not admitted to answers the same way. A table she may write without
 * reading keeps its write tools.
 */

import { synthesizeCallerSession } from '@/application/use-cases/tables/list-records-as-caller'
import { readerRowsOf } from '@/application/use-cases/tables/row-read-admission'
import { callerIdentityLookups } from '@/application/use-cases/tables/user-groups'
import {
  TABLE_TOOL_OPERATIONS,
  toolSafeTableName,
  type TableToolOperation,
} from '@/domain/models/app/auth/mcp-tool-name-service'
import { isOutsideTable } from '@/domain/models/app/tables/source-service'
import { runOnDomain, type RequestContext } from '@/infrastructure/logging/request-effect'
import {
  lookUpAuthority,
  readerListsTable,
  type CallerAuthority,
} from '@/presentation/api/runtime/table-tool-authority'
import { authorityAccountOf } from './caller-authority'
import type { McpCaller } from './auth'
import type { UserSession } from '@/application/ports/contracts/user-session'
import type { App, Table } from '@/domain/models/app'

const SUPPORTED_OPERATIONS: ReadonlySet<string> = new Set(TABLE_TOOL_OPERATIONS)

/** The table and operation a table tool names. */
export interface ResolvedTool {
  readonly table: Table
  readonly operation: TableToolOperation
}

/**
 * Map a tool name like `crm_contacts_list` back to the source table +
 * operation. The split is deterministic because the operation is always the
 * trailing token (one of read/list/create/update/delete) and the appName
 * prefix matches `app.name`.
 */
export const resolveTableTool = (app: App, toolName: string): ResolvedTool | undefined => {
  const prefix = `${app.name}_`
  if (!toolName.startsWith(prefix)) return undefined
  const remainder = toolName.slice(prefix.length)
  const lastUnderscore = remainder.lastIndexOf('_')
  if (lastUnderscore <= 0) return undefined

  const operation = remainder.slice(lastUnderscore + 1)
  if (!SUPPORTED_OPERATIONS.has(operation)) return undefined

  const toolTable = remainder.slice(0, lastUnderscore)
  const table = (app.tables ?? []).find((t) => toolSafeTableName(t.name) === toolTable)
  // A table held in an outside database offers no tool: this version serves it elsewhere.
  if (table === undefined || isOutsideTable(table)) return undefined
  return { table, operation: operation as TableToolOperation }
}

/** How the sessions an MCP call synthesises are named. */
const MCP_SESSION_LABEL = { id: 'mcp-session', token: 'mcp-bearer' } as const

/**
 * The synthetic session an MCP call runs the application programs with. Every
 * authenticated caller names a user; `userId` is `undefined` only on the
 * unreachable fail-closed fallback caller.
 */
export const synthesizeSession = (userId: string | undefined): UserSession =>
  synthesizeCallerSession(userId, MCP_SESSION_LABEL)

/**
 * One permission identity for every table in `tables` (`lookUpAuthority`,
 * the lookup the consent screen makes too) — the account role, never the
 * three-tier MCP view `caller.role` holds, so the table gate, the field-write
 * check, the row-level context and the programs' field-read filtering all see
 * the role the records API sees. `authorityOnTable` (`api/runtime/`) narrows
 * the result to one table.
 */
export const resolveAuthority = (
  app: App,
  caller: McpCaller,
  tables: readonly Table[],
  domainContext: RequestContext
): Promise<CallerAuthority> =>
  runOnDomain(
    domainContext,
    lookUpAuthority(app, authorityAccountOf(caller), tables, callerIdentityLookups)
  )

declare const listedTableBrand: unique symbol

/**
 * Proof that the records list answers a caller on `table`: its read gate admits
 * her, and her list of it admits her at least one row. Only
 * {@link listedTableFor} mints one, so a read tool that requires it cannot be
 * reached without asking.
 */
export interface ListedTable {
  readonly table: Table
  readonly [listedTableBrand]: true
}

/**
 * The {@link ListedTable} proof for `caller` on `table`, or `undefined` where
 * the records list would answer her as a table that does not exist.
 */
export const listedTableFor = async (
  app: App,
  table: Table,
  caller: McpCaller,
  options: { readonly domainContext: RequestContext; readonly authority?: CallerAuthority }
): Promise<ListedTable | undefined> => {
  const authority =
    options.authority ?? (await resolveAuthority(app, caller, [table], options.domainContext))
  const session = synthesizeSession(caller.userId)
  const lists = await runOnDomain(
    options.domainContext,
    readerListsTable(app, table, authority, (reader) =>
      readerRowsOf(app, table.name, { session, ...reader })
    )
  )
  return lists ? ({ table } as ListedTable) : undefined
}

/**
 * Whether the records list would answer `caller` on `table`: its read gate
 * admits her, and her list of it admits her at least one row.
 */
export const callerListsTable = async (
  app: App,
  table: Table,
  caller: McpCaller,
  options: { readonly domainContext: RequestContext; readonly authority?: CallerAuthority }
): Promise<boolean> => (await listedTableFor(app, table, caller, options)) !== undefined
