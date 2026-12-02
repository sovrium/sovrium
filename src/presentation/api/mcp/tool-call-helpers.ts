/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * MCP `tools/call` framing helpers.
 *
 * Extracted from `mcp-tool-call.ts` so the dispatcher stays under the project
 * 400-line max-lines ceiling. These helpers encode the MCP wire format
 * (success result wrapped in `content[0].text`, error envelope with JSON-RPC
 * 2.0 `code`/`message`) and the Effect-runner glue that bridges the
 * application-layer programs into a JSON-RPC response.
 */

import { ProtocolError } from '@modelcontextprotocol/server'
import { Effect } from 'effect'
import { runOnDomain, type DomainContext } from '@/infrastructure/logging/request-effect'
import { sanitizeError, type SanitizedError } from '@/presentation/api/runtime/error-sanitizer'
import { RECORD_EVENT_DEPTH_LIMIT_CODE } from './loop-refusal-status'
import type { AiService } from '@/application/ports/services/ai-service'
import type { Table } from '@/domain/models/app'
import type { TableServices } from '@/infrastructure/layers/table-layer'

/**
 * The MCP `tools/call` success payload.
 *
 * Under the SDK v2 handler a tool result is a plain object the handler
 * serializes; the JSON-RPC envelope (`jsonrpc`/`id`) is owned by the SDK and
 * is no longer hand-built here. That is why these helpers no longer take a
 * Hono `Context` or a response id.
 */
export interface McpToolResult {
  readonly content: ReadonlyArray<{ readonly type: 'text'; readonly text: string }>
}

export interface RunProgramInput<A> {
  /**
   * The program to run. Its requirement channel is DECLARED as the set
   * `TableLive` builds plus the `AiService` a record read's AI-field statuses
   * consult, rather than left `unknown` and asserted to `never` at the call
   * below: a tool program reaching for a service outside that set now fails to
   * compile here instead of dying as a missing-service defect inside a
   * `tools/call`. The server runtime's services hold both.
   */
  readonly program: Effect.Effect<A, unknown, TableServices | AiService>
  /** The server runtime's services, built once at boot, that discharge `program`. */
  readonly domainContext: DomainContext
  readonly formatSuccess?: (value: A) => unknown
  readonly notFoundResult?: unknown
}

/**
 * Run an Effect program on the server runtime's services and convert the outcome
 * to an MCP `tools/call` JSON-RPC envelope. Success → wraps the value in
 * the `result.content[0].text` slot per the MCP wire format.
 *
 * A failure collapses to -32603 carrying the records API's SANITISED sentence
 * (`sanitizeError`, the same seam every record route answers through): a
 * duplicate is `Resource already exists`, a malformed id the fixed
 * invalid-format sentence — never the driver's text, a constraint name, or the
 * caller's own value echoed back. The full error is logged server-side there.
 */
export async function runProgramAsToolResult<A>(input: RunProgramInput<A>): Promise<McpToolResult> {
  const outcome = await runOnDomain(input.domainContext, Effect.result(input.program))

  if (outcome._tag === 'Failure') return sanitizedToolFailure(outcome.failure)

  const formatted = input.formatSuccess ? input.formatSuccess(outcome.success) : outcome.success
  if (formatted === undefined) {
    return toolSuccess(input.notFoundResult ?? { error: 'Record not in scope' })
  }
  return toolSuccess(formatted)
}

/**
 * The records API's sanitised answer for `failure`, as a `-32603` tool failure
 * keyed by a fresh request id. An internal error — the one failure whose cause
 * is Sovrium's — is kept under that id, and its text tells the AI to follow
 * the `sovrium-report-issue` skill and names the id, so the operator can run
 * `sovrium report --request-id`. No issue address and no driver text, ever.
 */
export function sanitizedToolFailure(failure: unknown): never {
  const requestId = crypto.randomUUID()
  return answeredToolFailure(sanitizeError(failure, requestId), requestId)
}

/** {@link sanitizedToolFailure} for a failure already sanitised under `requestId`. */
export function answeredToolFailure(sanitized: SanitizedError, requestId: string): never {
  const message = sanitized.message ?? sanitized.error
  // A table's business rule refused the write: invalid params, the author's
  // message, and the rule's attribution for a client that reads it.
  if (sanitized.rule !== undefined) {
    return toolFailure(-32_602, message, {
      ...(sanitized.field === undefined ? {} : { field: sanitized.field }),
      rule: sanitized.rule,
      errors: sanitized.errors ?? [],
    })
  }
  // A value breaking its column's format (the records API's 422): invalid
  // params, in the records API's own sentence.
  if (sanitized.status === 422) {
    return toolFailure(-32_602, message, {
      ...(sanitized.field === undefined ? {} : { field: sanitized.field }),
      errors: sanitized.errors ?? [],
    })
  }
  // A write past the record-event depth limit: the sentence names the limit,
  // and the code lets the in-process caller's answer carry HTTP 409
  // (`loop-refusal-status.ts`).
  if (sanitized.code === RECORD_EVENT_DEPTH_LIMIT_CODE) {
    return toolFailure(-32_603, message, { code: RECORD_EVENT_DEPTH_LIMIT_CODE })
  }
  return toolFailure(
    -32_603,
    sanitized.code === 'INTERNAL_ERROR'
      ? `${message} This is an internal error in Sovrium (request id: ${requestId}). Do not retry the same call: follow the sovrium-report-issue skill to report it.`
      : message
  )
}

/** Wrap a value in the MCP `content[0].text` success slot. */
export function toolSuccess(data: unknown): McpToolResult {
  return { content: [{ type: 'text', text: JSON.stringify(data, undefined, 2) }] }
}

/**
 * Fail a `tools/call` with a JSON-RPC PROTOCOL error (`-32602`, `-32603`, …).
 *
 * This must throw rather than return: the SDK v2 handler distinguishes a tool
 * EXECUTION error (returned as a `CallToolResult` with `isError: true`, HTTP
 * 200, inside `result`) from a PROTOCOL error (a JSON-RPC `error` member), and
 * a thrown `ProtocolError` from a low-level `Server` request handler is the
 * only way to produce the latter. Sovrium's RBAC and field-permission denials
 * are asserted as protocol errors by the spec suite
 * (an AI MCP RBAC spec → -32603, AN AI MCP RBAC SPEC → -32602), so the
 * distinction is load-bearing and not stylistic.
 */
export function toolFailure(code: number, message: string, data?: unknown): never {
  throw new ProtocolError(code, message, data)
}

// ---------------------------------------------------------------------------
// Read-side field-exposure filter (M-10)
// ---------------------------------------------------------------------------

/**
 * System fields that surface in record envelopes and must be preserved
 * regardless of `aiAccess.fieldExposure` mode. They identify and timestamp
 * the record itself; stripping them would break id-based follow-up calls
 * (e.g. `tools/call read` after `tools/call list`).
 */
const ENVELOPE_SYSTEM_FIELDS: ReadonlySet<string> = new Set([
  'id',
  'fields',
  'createdAt',
  'updatedAt',
  'createdBy',
  'updatedBy',
  'deletedBy',
])

/**
 * The one piece of system metadata a whitelisted `fields` object keeps:
 * `deleted_at` / `deleted_by`, present only on a trashed record, so the
 * assistant can tell a trashed record from a live one.
 *
 * The creation and update stamps are deliberately NOT here. They already reach
 * the record's top level as `createdAt` / `updatedAt`, and a table that
 * declares its own `created-at` / `updated-at` fields also carried them inside
 * `fields` under their column names — so a whitelist of `title` and `status`
 * answered four keys where it named two.
 */
const FIELDS_SYSTEM_KEYS: ReadonlySet<string> = new Set(['deleted_at', 'deleted_by'])

/**
 * Apply `aiAccess.fieldExposure` to a single record envelope on the read
 * side (list / read tools). The cross-validator already ensured that
 * `'whitelist'` mode is paired with a non-empty `whitelistFields` array
 * at decode time, so when this branch runs the allowlist is guaranteed
 * to be authoritative. RBAC field-level filtering already ran upstream
 * in `filterReadableFields`; this stage layers the *additional*
 * schema-author whitelist on top — the two intersect.
 *
 * Modes:
 * - `'whitelist'`: strip every non-whitelisted user field from both the
 *   nested `fields` object AND the root flat-spread aliases. System
 *   fields (id / timestamps / authorship) are always preserved.
 * - `'all'` and `'permissioned'` (and undefined): pass-through. RBAC has
 *   already filtered fields the caller's role cannot read; this stage
 *   does not narrow further.
 */
export function applyMcpFieldExposureToRecord(
  record: Readonly<Record<string, unknown>>,
  table: Readonly<Table>
): Readonly<Record<string, unknown>> {
  const access = table.aiAccess
  if (typeof access !== 'object') return { ...record }
  if (access.fieldExposure !== 'whitelist') return { ...record }
  const allowed = new Set(access.whitelistFields ?? [])

  // Filter nested `fields` object — user-authored fields outside the
  // whitelist drop; system metadata (deleted_at etc.) survives.
  const { fields } = record
  const filteredFields =
    typeof fields === 'object' && fields !== null && !Array.isArray(fields)
      ? Object.fromEntries(
          Object.entries(fields as Record<string, unknown>).filter(
            ([key]) => allowed.has(key) || FIELDS_SYSTEM_KEYS.has(key)
          )
        )
      : fields

  // Filter root-level flat aliases (read program spreads field values at
  // root) but always preserve the envelope system fields above.
  const filteredRoot = Object.fromEntries(
    Object.entries(record).filter(([key]) => ENVELOPE_SYSTEM_FIELDS.has(key) || allowed.has(key))
  )

  return { ...filteredRoot, fields: filteredFields }
}

/**
 * Vector form: applies `applyMcpFieldExposureToRecord` to every record in
 * a list response. Returns a new array; never mutates the input.
 */
export function applyMcpFieldExposureToRecords(
  records: ReadonlyArray<Readonly<Record<string, unknown>>>,
  table: Readonly<Table>
): ReadonlyArray<Record<string, unknown>> {
  return records.map((record) => applyMcpFieldExposureToRecord(record, table))
}
