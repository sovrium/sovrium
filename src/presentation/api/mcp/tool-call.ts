/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * MCP `tools/call` dispatcher (the AI MCP server RBAC requirement, M-6).
 *
 * Translates a JSON-RPC `tools/call` request into the same application-layer
 * programs that the HTTP record handlers run, so RBAC, field-level read /
 * write permissions, Z-3 row-level enforcement, and soft-delete semantics
 * all flow through one authorization pipeline.
 *
 * Tool naming convention compiled by `mcp-routes.ts#compileMcpTools`:
 *   `{appName}_{tableName}_{operation}` where operation ∈ {read, list, create, update, delete}
 *
 * Error model — JSON-RPC 2.0 error codes mapped to authorization outcomes:
 *   -32601 method not found  → unknown tool name, or a table tool the caller is
 *                              not offered (tier or table permission)
 *   -32602 invalid params    → field-level write permission denied; bad shape
 *   -32603 internal error    → record out of reach; runtime fault
 */

import { listRecordsAsCaller } from '@/application/use-cases/tables/list-records-as-caller'
import { createGetRecordProgram } from '@/application/use-cases/tables/read-record-programs'
import { isRecord } from '@/domain/kernel/config-parsing/plain-object'
import { isGuestSession } from '@/domain/models/app/auth/guest-session'
import { isRecordKeyShaped } from '@/domain/models/app/tables/record-id-service'
import { paginationArgumentsRefusal } from '@/presentation/api/runtime/pagination-refusal'
import {
  isReadOperation,
  passesTablePermission,
  type CallerAuthority,
} from '@/presentation/api/runtime/table-tool-authority'
import { handleAutomationCall, resolveAutomationTool } from './automation-call'
import { findFirstFieldWriteViolation } from './caller-authority'
import {
  listRowFilterOf,
  recordIsReadable,
  resolveUserContextOrUndefined,
} from './caller-row-context'
import { callerMayNotList, createIsInScope, existingRowIsInScope } from './row-level-write-gate'
import {
  listedTableFor,
  resolveAuthority,
  resolveTableTool,
  synthesizeSession,
  type ListedTable,
  type ResolvedTool,
} from './table-tool-reach'
import {
  toolFailure,
  toolNotFound,
  toolSuccess,
  type McpToolResult,
  RESOURCE_NOT_FOUND as RECORD_NOT_FOUND,
  runProgramAsToolResult,
} from './tool-call-helpers'
import {
  removingFilesOfRefusedCall,
  runMcpRecordCreate,
  runMcpRecordDelete,
  runMcpRecordUpdate,
} from './write-calls'
import { applyCreateRules, applyUpdateRules, refuseEngineKeptNames } from './write-tool-rules'
import type { McpCaller } from './auth'
import type { McpCallServices } from './automation-call'
import type { UserSession } from '@/application/ports/contracts/user-session'
import type { LinkReader } from '@/application/use-cases/tables/linked-row-visibility'
import type { App, Table } from '@/domain/models/app'
import type { RequestContext } from '@/infrastructure/logging/request-effect'

interface CallEnvelope {
  readonly toolName: string
  readonly args: Record<string, unknown>
}

/**
 * Entry point for the MCP `tools/call` handler. Returns a Hono Response
 * carrying a JSON-RPC envelope (success or error). Never throws — every
 * authorization or runtime fault collapses to a structured -32603 error so
 * the client always sees a parseable JSON-RPC body.
 */
export async function handleToolsCall(
  app: App,
  caller: McpCaller,
  envelope: CallEnvelope,
  services: McpCallServices
): Promise<McpToolResult> {
  const { domainContext, selfCall, noteCarried } = services
  // M-8: automation tools first: the `_automation_` infix is unambiguous (table
  // tools end in one of the 5 CRUD operation suffixes).
  const automation = resolveAutomationTool(app, envelope.toolName)
  if (automation !== undefined) {
    const context = { domainContext, selfCall, noteCarried }
    return handleAutomationCall({ app, caller, automation, envelope, ...context })
  }

  const resolved = resolveTableTool(app, envelope.toolName)
  if (resolved === undefined) return toolNotFound(envelope.toolName)

  // Every role, a viewer included, is judged by the table's own permissions.
  const authority = await resolveAuthority(app, caller, [resolved.table], domainContext)
  // A read tool of a table her records list would answer as one that does not
  // exist is not offered her, and a call naming it answers as an unknown tool.
  const listed = isReadOperation(resolved.operation)
    ? await listedTableFor(app, resolved.table, caller, { domainContext, authority })
    : undefined
  if (isReadOperation(resolved.operation) && listed === undefined) {
    return toolNotFound(envelope.toolName)
  }
  // A write tool the table's permissions do not admit her to is not offered
  // her either: the call answers as an unknown tool, naming no role.
  if (!passesTablePermission(app, resolved.table, resolved.operation, authority)) {
    return toolNotFound(envelope.toolName)
  }

  return executeTool({ app, caller, authority, envelope, resolved, listed, domainContext })
}

interface ExecuteToolInput {
  readonly app: App
  readonly caller: McpCaller
  readonly authority: CallerAuthority
  readonly envelope: CallEnvelope
  readonly resolved: ResolvedTool
  /** The read tools' proof that the records list answers the caller ({@link listedTableFor}). */
  readonly listed: ListedTable | undefined
  readonly domainContext: RequestContext
}

/**
 * Dispatch the resolved (table, operation) pair to the matching application
 * program. Each branch runs the program on the server runtime's services and
 * converts thrown / Either errors into JSON-RPC -32603. Authorization-time errors
 * (field-write violation, scoped-row-out-of-bounds, soft-deleted) bubble
 * up as -32602 / -32603 per the user-story spec.
 */
async function executeTool(input: ExecuteToolInput): Promise<McpToolResult> {
  const { app, caller, authority, envelope, resolved, listed, domainContext } = input
  const { operation, table } = resolved
  const session = synthesizeSession(caller.userId)
  const branch = { app, caller, authority, envelope, table, session, domainContext }

  // No read runs without the proof: absent, the call answers as an unknown tool.
  if (isReadOperation(operation)) {
    if (listed === undefined) return toolNotFound(envelope.toolName)
    if (operation === 'list') return executeList(branch, listed)
    refuseUnshapedRecordId(app, table, envelope)
    return executeRead(branch, listed)
  }
  if (operation === 'create') return removingFilesOfRefusedCall(branch, executeCreate)
  refuseUnshapedRecordId(app, table, envelope)
  if (operation === 'update') return removingFilesOfRefusedCall(branch, executeUpdate)
  return executeDelete(branch)
}

/** An id no key of the table could hold names no record, as the records API answers it. */
const refuseUnshapedRecordId = (app: App, table: Table, envelope: CallEnvelope): void => {
  const recordId = envelope.args['id']
  const spelled = typeof recordId === 'number' ? String(recordId) : recordId
  const scope = app.auth?.scopeTables
  if (typeof spelled === 'string' && spelled !== '' && !isRecordKeyShaped(spelled, table, scope)) {
    toolFailure(-32_603, RECORD_NOT_FOUND)
  }
}

interface ExecBranchInput {
  readonly app: App
  readonly caller: McpCaller
  readonly authority: CallerAuthority
  readonly envelope: CallEnvelope
  readonly table: Table
  readonly session: UserSession
  readonly domainContext: RequestContext
}

/**
 * The list tool. `listed` is required: the empty-page answers below are a
 * table's own answer to a reader its list admits, never a refused table's.
 */
async function executeList(input: ExecBranchInput, listed: ListedTable): Promise<McpToolResult> {
  const { app, authority, envelope, session } = input
  const { table } = listed
  const limitArg = envelope.args['limit']
  const limit = typeof limitArg === 'number' ? limitArg : undefined
  const offsetArg = envelope.args['offset']
  const offset = typeof offsetArg === 'number' ? offsetArg : undefined

  const userCtx = await resolveUserContextOrUndefined({ ...input, table })
  const filter = listRowFilterOf({ app, table, authority, ctx: userCtx })
  if (filter === 'refused') {
    return toolSuccess([])
  }
  // A page the records API refuses is refused here too, after the same read
  // checks and in the same words: never clamped to a page she did not ask for.
  const refusal = paginationArgumentsRefusal(limitArg, offsetArg)
  if (refusal !== undefined) return toolFailure(-32_602, refusal)

  return runProgramAsToolResult({
    domainContext: input.domainContext,
    program: listRecordsAsCaller({
      app,
      tableName: table.name,
      session,
      role: authority.role,
      groups: authority.groups,
      rowFilter: filter === 'none' ? undefined : filter,
      limit,
      offset,
    }),
    // The records, each already narrowed to the fields her role may read.
    formatSuccess: (out) =>
      (out as { records?: ReadonlyArray<Record<string, unknown>> }).records ?? [],
  })
}

async function executeRead(input: ExecBranchInput, listed: ListedTable): Promise<McpToolResult> {
  const { app, authority, envelope, session } = input
  const { table } = listed
  const recordId = String(envelope.args['id'] ?? '')
  if (!recordId) {
    return toolFailure(-32_602, "Missing 'id' parameter")
  }

  const userCtx = await resolveUserContextOrUndefined({ ...input, table })
  return runProgramAsToolResult({
    domainContext: input.domainContext,
    program: createGetRecordProgram({
      session,
      tableName: table.name,
      recordId,
      app,
      userRole: authority.role,
      userGroups: authority.groups,
      // The row rule judges the STORED row, before any field she may not read
      // is stripped, as the records API's single read does. A row it refuses
      // answers exactly as a missing one.
      admits: (stored) => recordIsReadable({ app, table, authority, record: stored, ctx: userCtx }),
    }),
    formatSuccess: (out) => ({ ...(out as Record<string, unknown>) }),
  })
}

async function executeCreate(input: ExecBranchInput): Promise<McpToolResult> {
  const { app, authority, envelope, table, session } = input
  const named = refuseEngineKeptNames(input, extractFields(envelope.args), 'create')
  const requested = checkWritePermissions(input, named)
  const fields = await applyCreateRules(ruleInput(input), requested)

  // The records API evaluates `create.when` on the validated row and refuses an
  // out-of-scope one with 404; a note filed under someone else's name is
  // refused here the same way, before anything is written.
  const userCtx = await resolveUserContextOrUndefined({ ...input, table })
  if (!createIsInScope({ app, table, authority, fields, ctx: userCtx })) {
    return toolFailure(-32_603, RECORD_NOT_FOUND)
  }

  return runMcpRecordCreate({
    ...{ app, session, tableName: table.name, fields, userRole: authority.role },
    ...{ userGroups: authority.groups, linkReader: linkReaderOf(input) },
    ...{ domainContext: input.domainContext, conflictScope: input },
    formatSuccess: (out) => ({ ...out }),
  })
}

async function executeUpdate(input: ExecBranchInput): Promise<McpToolResult> {
  const { app, authority, envelope, table, session } = input
  const recordId = String(envelope.args['id'] ?? '')
  if (!recordId) {
    return toolFailure(-32_602, "Missing 'id' parameter")
  }
  // Row scope first, as the records API does: a caller learns nothing about a
  // row it may not write — not its values, not which of its fields it could
  // have touched — nor about any row of a table she may not read.
  // A record her list of the table does not admit answers as a missing one.
  const change = extractFields(envelope.args)
  if (
    !readsTable(input) ||
    (await mayNotList(input, recordId)) ||
    !(await rowIsInScope(input, recordId, 'write', change))
  )
    return toolFailure(-32_603, RECORD_NOT_FOUND)
  const requested = checkWritePermissions(input, refuseEngineKeptNames(input, change, 'update'))
  const fields = await applyUpdateRules(ruleInput(input), requested, { session, recordId })

  return runMcpRecordUpdate({
    ...{ app, session, tableName: table.name, recordId, fields, userRole: authority.role },
    ...{ userGroups: authority.groups, linkReader: linkReaderOf(input) },
    ...{ domainContext: input.domainContext, conflictScope: input },
    formatSuccess: (out) => ({ ...out }),
  })
}

async function executeDelete(input: ExecBranchInput): Promise<McpToolResult> {
  const { app, authority, envelope, table, session } = input
  const recordId = String(envelope.args['id'] ?? '')
  if (!recordId) {
    return toolFailure(-32_602, "Missing 'id' parameter")
  }
  // A table the caller may not read, and a record her list of the table does
  // not admit, answer as a record that does not exist.
  if (
    !readsTable(input) ||
    (await mayNotList(input, recordId)) ||
    !(await rowIsInScope(input, recordId, 'delete'))
  )
    return toolFailure(-32_603, RECORD_NOT_FOUND)
  return runMcpRecordDelete({
    ...{ app, session, tableName: table.name, recordId, userRole: authority.role },
    ...{ userGroups: authority.groups, domainContext: input.domainContext },
  })
}

/** Whether the caller's list of the table does not admit the record (`callerMayNotList`). */
const mayNotList = (input: ExecBranchInput, recordId: string) =>
  callerMayNotList({
    ...{ app: input.app, table: input.table, reader: linkReaderOf(input), recordId },
    domainContext: input.domainContext,
  })

/**
 * Whether the caller reads the table at all. A write on a stored record of a
 * table she may not read answers exactly as one on a missing record, and
 * nothing is written — as on the records API.
 */
const readsTable = (input: ExecBranchInput): boolean =>
  passesTablePermission(input.app, input.table, 'read', input.authority)

/**
 * Whether the caller may write or delete the row: readable under its
 * row-level rules, and inside the operation's own rule.
 */
async function rowIsInScope(
  input: ExecBranchInput,
  recordId: string,
  op: 'write' | 'delete',
  change?: Readonly<Record<string, unknown>>
): Promise<boolean> {
  const ctx = await resolveUserContextOrUndefined(input)
  return existingRowIsInScope({ ...input, recordId, ctx, op, change })
}

/**
 * The permission rule a write tool enforces before the value rules, as the
 * records API does: field-level write permission under the caller's full
 * authority (role and groups), which names no field.
 * Throws the first violation as a JSON-RPC error; returns the requested values.
 */
function checkWritePermissions(
  input: ExecBranchInput,
  fields: Readonly<Record<string, unknown>>
): Readonly<Record<string, unknown>> {
  const { app, authority, table } = input
  // As the create chain answers a field she may not write (or a hidden undeclared name).
  if (findFirstFieldWriteViolation(app, table, authority, fields) !== undefined) {
    return toolFailure(-32_603, RECORD_NOT_FOUND)
  }
  return fields
}

/**
 * Whose read rules judge the rows a write links to: the caller's full
 * authority, groups included, exactly as the records API judges them.
 */
const linkReaderOf = (input: ExecBranchInput): LinkReader => ({
  session: input.session,
  role: input.authority.role,
  groups: input.authority.groups,
})

/** What the records API's value rules are keyed on for this call. */
const ruleInput = (input: ExecBranchInput) => ({
  app: input.app,
  table: input.table,
  userRole: input.authority.role,
  userGroups: input.authority.groups,
  signedOut: isGuestSession(input.session.userId),
  writerId: input.caller.userId,
  domainContext: input.domainContext,
})

/**
 * Extract the JSON-RPC params payload as a plain field map. Accepts either
 * `{ data: { ... } }` (canonical shape advertised in the input schema) or
 * a flat `{ field: value, ... }` shape (more ergonomic for AI-generated
 * payloads). The flat shape strips the `id` key (used as the path param).
 */
function extractFields(args: Readonly<Record<string, unknown>>): Readonly<Record<string, unknown>> {
  const { data } = args
  if (isRecord(data)) {
    return { ...data }
  }
  const { id: _id, limit: _limit, offset: _offset, ...rest } = args
  return rest
}
