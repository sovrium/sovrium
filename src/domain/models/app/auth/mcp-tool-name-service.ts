/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { createHash } from 'node:crypto'

/**
 * The name an MCP client is SHOWN for a tool, from the full name the engine
 * builds (`{app}_{table}_{operation}`, `{app}_automation_{name}`, …).
 *
 * An AI client accepts a tool name of at most 64 characters of `A-Z a-z 0-9 _ -`,
 * and one bad name fails the whole tool list. An app name follows npm naming
 * (`@acme/sales.v2`, up to 214 characters) and a table or automation name runs long,
 * so the full name is made to fit here, and only here:
 *
 *  - a leading `@` is dropped and every other character outside the set becomes
 *    `_` (`@acme/sales.v2` → `acme_sales_v2`);
 *  - a name that then fits is served as it is, so every tool that worked keeps
 *    its name;
 *  - a longer one keeps its operation whole at the end, cuts what comes before
 *    it, and inserts `_` plus the first 8 hexadecimal characters of the SHA-256
 *    of the whole uncut name, after the substitution above:
 *    `{cut head}_{hash}_{operation}`. A name with no operation ends in the hash.
 *
 * The hash reads names only, so a name is the same on every boot and every
 * machine. A call never parses a served name: the catalogue maps it back.
 */

/** The longest tool name an AI client accepts. */
export const MAX_TOOL_NAME_LENGTH = 64

/** How many hexadecimal characters of the hash a shortened name carries. */
const HASH_LENGTH = 8

/** One operation a table tool performs: `read` and `list` read, `create`, `update` and `delete` write. */
export type TableToolOperation = 'read' | 'list' | 'create' | 'update' | 'delete'

/** The five table operations, in the order a table's tools are compiled. */
export const TABLE_TOOL_OPERATIONS: ReadonlyArray<TableToolOperation> = [
  'read',
  'list',
  'create',
  'update',
  'delete',
]

/** The operations a shortened name keeps whole at its end. */
const TOOL_OPERATIONS: ReadonlySet<string> = new Set(TABLE_TOOL_OPERATIONS)

/** `name` with a leading `@` dropped and every character outside `A-Z a-z 0-9 _ -` as `_`. */
export const toolSafeName = (name: string): string =>
  name.replace(/^@/, '').replace(/[^A-Za-z0-9_-]/g, '_')

/**
 * The operation a full name ends in (`_list`, `_read`, `_create`, `_update`,
 * `_delete`), or `undefined` when its last segment is none of them. For an
 * engine tool, whose name is not built from an author's name.
 */
export const trailingToolOperation = (fullName: string): string | undefined => {
  const last = fullName.slice(fullName.lastIndexOf('_') + 1)
  return TOOL_OPERATIONS.has(last) ? last : undefined
}

/**
 * The served name of the tool whose full name is `fullName`; `operation` is
 * the operation the name ends in, when the tool is an operation on a table.
 */
export const servedToolName = (fullName: string, operation?: string): string => {
  const safe = toolSafeName(fullName)
  if (safe.length <= MAX_TOOL_NAME_LENGTH) return safe
  const hash = createHash('sha256').update(safe, 'utf8').digest('hex').slice(0, HASH_LENGTH)
  const tail = operation === undefined ? '' : `_${operation}`
  const room = MAX_TOOL_NAME_LENGTH - 1 - HASH_LENGTH - tail.length
  const head = safe
    .slice(0, safe.length - tail.length)
    .slice(0, room)
    .replace(/[_-]+$/, '')
  return `${head}_${hash}${tail}`
}

/** The served name of an engine tool, whose operation, when it has one, ends its name. */
export const servedEngineToolName = (fullName: string): string =>
  servedToolName(fullName, trailingToolOperation(fullName))

/** Two full names served under one name: the catalogue refuses to boot on it. */
export interface ToolNameCollision {
  readonly served: string
  readonly first: string
  readonly second: string
}

/**
 * The first pair of distinct full names that `served` gives one name, or
 * `undefined` when every served name is unique. `entries` pairs each full name
 * with its served name.
 */
export const findToolNameCollision = (
  entries: ReadonlyArray<{ readonly full: string; readonly served: string }>
): ToolNameCollision | undefined =>
  entries.flatMap(({ full, served }, index) => {
    const earlier = entries
      .slice(0, index)
      .find((other) => other.served === served && other.full !== full)
    return earlier === undefined ? [] : [{ served, first: earlier.full, second: full }]
  })[0]

/**
 * A table's name as it stands inside a tool name: every character outside
 * `A-Z a-z 0-9 _ -` becomes an underscore, so `Open Deals` is `Open_Deals`.
 *
 * A table name may hold spaces, and an AI client refuses a tool whose name
 * does: the MCP specification limits tool names to letters, digits, `_`, `-`
 * and `.`, and the chat providers' function names to letters, digits, `_` and
 * `-` — one bad name fails the whole request, not just that tool. A name
 * without such a character is returned unchanged, so every existing tool keeps
 * its name. Two tables can never share the result: it derives the same
 * database table as the name itself, and two tables deriving one are refused.
 */
export const toolSafeTableName = (tableName: string): string =>
  tableName.replace(/[^A-Za-z0-9_-]/g, '_')

/**
 * The MCP tool name for one `(table, operation)` pair,
 * `{appName}_{table}_{operation}`. CANONICAL — the wire compiler, the admin
 * listing and the call dispatcher all read it, so they cannot disagree.
 */
export const buildTableToolName = (
  appName: string,
  tableName: string,
  operation: TableToolOperation
): string => `${appName}_${toolSafeTableName(tableName)}_${operation}`

/**
 * The MCP tool description for one `(table, operation)` pair. CANONICAL: the
 * wire compiler and the console's tool listing both call it, so an operator
 * reads the description their AI receives.
 */
export const buildTableToolDescription = (
  tableName: string,
  operation: TableToolOperation
): string => `${operation} records in the ${tableName} table`

/** The MCP tool name for a manual automation, `{appName}_automation_{name}`. */
export const buildAutomationToolName = (appName: string, automationName: string): string =>
  `${appName}_automation_${automationName}`

/**
 * The MCP tool description for a manual automation: its own `description`
 * when it has one, else the engine's sentence. CANONICAL — see
 * {@link buildTableToolDescription}. One automation is one tool, so it carries
 * no operation prefix.
 */
export const buildAutomationToolDescription = (
  automationName: string,
  description: string | undefined
): string =>
  description !== undefined && description.trim().length > 0
    ? description
    : `Run the '${automationName}' automation`
