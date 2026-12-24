/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * AI Chat record-mutation executor.
 *
 * Powers `[internal ref]`.
 * Given a {@link MutationIntent} parsed from the user's chat message, this
 * module:
 *
 *  - judges a create with the records API's own write gate for the person
 *    chatting (the table's grant, its create rule, the field write
 *    audiences), and an update or a delete with the table-level grant first;
 *  - validates field values against schema constraints;
 *  - requires a confirmation token before any delete, and before a bulk
 *    update that affects 2+ rows — an AI chat mutate spec;
 *  - executes the mutation against the engine-created table and reports the
 *    affected record ids back in the chat response — an AI chat mutate spec /
 *    002 / 010 / 012;
 *  - writes one `system.ai_activity_logs` row per mutation with user
 *    attribution.
 *
 * Which rows an update or a delete reaches is decided in ONE place, the chat
 * write gate (`chat-write-gate.ts`): the rows a chat read shows the caller,
 * each judged by the records API's write gate for a named caller — row-level
 * `read` and `write` / `delete` rules, live rows only. The confirmation counts
 * the admitted rows and the confirmed commit writes exactly them. Every
 * commit goes through the records API's write road for its operation.
 * Refusals the records API answers `404` are `forbidden` here, which the route
 * answers with the same `404`; only the chat's sentences are its own.
 */

import { Effect } from 'effect'
import {
  hasDeletePermissionForRoles,
  hasUpdatePermissionForRoles,
} from '@/domain/models/app/auth/permission-evaluator-service'
import {
  engineKeptChatRefusal,
  findForbiddenWriteField,
  gateArgs,
  logMutation,
  validateCreateData,
  type ApplyMutationInput,
  type MutationOutcome,
  type PendingConfirmation,
} from './chat-mutation-checks'
import { stashConfirmation, type StoredConfirmation } from './chat-pending-confirmations'
import {
  admitsChatCreate,
  admittedWriteIds,
  commitChatCreate,
  commitChatDelete,
  commitChatUpdate,
  withRuleRefusal,
  type ChatCaller,
  type ChatWrite,
  type ChatWriteTarget,
} from './chat-write-gate'
import type { MutationTable } from '@/domain/models/app/agents/ai-chat-mutation-parser'

export type { ApplyMutationInput, MutationOutcome, PendingConfirmation }

// ---------------------------------------------------------------------------
// Intent-kind handlers
// ---------------------------------------------------------------------------

const forbidden = (message: string): MutationOutcome => ({ status: 'forbidden', message })
const invalid = (message: string): MutationOutcome => ({ status: 'validation-error', message })
const pending = (pendingConfirmation: PendingConfirmation): MutationOutcome => ({
  status: 'pending',
  pendingConfirmation,
})

/** Resolve the {@link MutationTable} for an intent, if the app declares it. */
const resolveTable = (
  input: ApplyMutationInput
): (MutationTable & { readonly permissions?: unknown }) | undefined =>
  input.tables.find((table) => table.name === input.intent.table)

const applyCreate = Effect.fnUntraced(function* (
  input: ApplyMutationInput,
  table: MutationTable & { readonly permissions?: unknown }
) {
  if (input.intent.kind !== 'create') return forbidden('Unsupported intent.')
  // The records API's own create gate, for her: the table's grant, its create
  // rule on the record as written, and the field write audiences.
  if (!(yield* admitsChatCreate(writerOf(input), table.name, input.intent.data))) {
    return forbidden(`You may not create this record in "${table.name}".`)
  }
  const validationError =
    engineKeptChatRefusal(input, table.name, input.intent.data, 'create') ??
    validateCreateData(table, input.intent.data)
  if (validationError !== undefined) {
    return invalid(validationError)
  }
  const created = yield* commitChatCreate(writerOf(input), table.name, input.intent.data)
  if (created.kind === 'out-of-reach') return forbidden(`No record was created in "${table.name}".`)
  if (created.kind === 'refused') return invalid(created.message)
  yield* logMutation(table.name, input.userEmail)
  const detail = Object.values(input.intent.data).filter((v) => typeof v === 'string')
  return {
    status: 'applied',
    actions: [
      {
        type: 'create',
        table: table.name,
        recordId: created.id,
        description: `Created a record in "${table.name}".`,
      },
    ],
    summary:
      detail.length > 0
        ? `Created a new ${table.name} record: ${detail.join(', ')}.`
        : `Created a new record in "${table.name}".`,
  } satisfies MutationOutcome
})

/** The acting user as the chat write gate judges her. */
const writerOf = (input: ApplyMutationInput) => ({
  app: input.app,
  userId: input.userId,
  userRole: input.userRole,
  userGroups: input.userGroups,
  userAccessRoles: input.userAccessRoles,
})

/** The rows `write` may reach for the acting user, through the chat write gate. */
const admitted = (
  input: ApplyMutationInput,
  tableName: string,
  write: ChatWrite,
  target: ChatWriteTarget
) => admittedWriteIds(writerOf(input), tableName, write, target)

/** The `applied` outcome of an update that wrote `ids`. */
const updatedOutcome = (
  tableName: string,
  ids: readonly string[],
  summary: string
): MutationOutcome => ({
  status: 'applied',
  actions: ids.map((id) => ({
    type: 'update' as const,
    table: tableName,
    recordId: id,
    description: `Updated record #${id} in "${tableName}".`,
  })),
  summary,
})

/**
 * Apply a single-record update by id. A row the
 * write gate refuses her — hidden by a rule, in the trash, or missing — is
 * answered as missing, and nothing is written.
 */
const applyUpdateById = Effect.fnUntraced(function* (
  input: ApplyMutationInput,
  tableName: string,
  recordId: number,
  data: Readonly<Record<string, unknown>>
) {
  const ids = yield* admitted(input, tableName, { op: 'update', change: data }, { recordId })
  const { written, ruleRefusal, outOfReach } = yield* commitChatUpdate(
    writerOf(input),
    tableName,
    ids,
    data
  )
  // A value held by a record she may not read: answered as a record out of her reach.
  if (written.length === 0 && outOfReach === true && ruleRefusal === undefined) {
    return forbidden(`Record #${String(recordId)} in "${tableName}" was not updated.`)
  }
  if (written.length === 0) {
    return invalid(ruleRefusal ?? `No record #${String(recordId)} found in "${tableName}".`)
  }
  yield* logMutation(tableName, input.userEmail)
  return updatedOutcome(
    tableName,
    written,
    `Updated record #${String(recordId)} in "${tableName}".`
  )
})

/** Apply an update to the admitted rows (an AI chat mutate spec confirmed path). */
const applyUpdateToIds = Effect.fnUntraced(function* (
  caller: ChatCaller,
  userEmail: string,
  tableName: string,
  change: { readonly ids: readonly string[]; readonly data: Readonly<Record<string, unknown>> }
) {
  const result = yield* commitChatUpdate(caller, tableName, change.ids, change.data)
  yield* logMutation(tableName, userEmail)
  const summary = `Updated ${String(result.written.length)} record(s) in "${tableName}".`
  return updatedOutcome(tableName, result.written, withRuleRefusal(summary, result.ruleRefusal))
})

const applyUpdate = Effect.fnUntraced(function* (
  input: ApplyMutationInput,
  table: MutationTable & { readonly permissions?: unknown }
) {
  if (input.intent.kind !== 'update') return forbidden('Unsupported intent.')
  if (!hasUpdatePermissionForRoles(...gateArgs(table, input))) {
    return forbidden(`You do not have permission to update records in "${table.name}".`)
  }
  const { data, bulk, recordId } = input.intent
  // An update with no extractable field values cannot be applied — surface a
  // benign validation message rather than emitting empty SQL or stashing a
  // useless confirmation.
  if (Object.keys(data).length === 0) {
    return invalid(
      `I could not determine which fields to change in "${table.name}". Please specify the new values.`
    )
  }
  // Field-level write RBAC: deny before the bulk
  // confirmation gate so a forbidden field never reaches a stashed intent.
  const engineKept = engineKeptChatRefusal(input, table.name, data, 'update')
  if (engineKept !== undefined) return invalid(engineKept)
  const forbiddenField = findForbiddenWriteField(input, table.name, data)
  if (forbiddenField !== undefined) {
    return forbidden(
      `You do not have permission to modify the "${forbiddenField}" field in "${table.name}".`
    )
  }
  if (recordId !== undefined) return yield* applyUpdateById(input, table.name, recordId, data)
  // The rows the write gate admits for her; a bulk update reaching 2+ of them
  // requires explicit confirmation, and the count it
  // quotes is exactly the rows the confirmed commit writes.
  const ids = yield* admitted(input, table.name, { op: 'update', change: data }, {})
  if (bulk && ids.length >= 2) return pending(yield* stashConfirmation(input, 'bulk update', ids))
  return yield* applyUpdateToIds(writerOf(input), input.userEmail, table.name, { ids, data })
})

const applyDelete = Effect.fnUntraced(function* (
  input: ApplyMutationInput,
  table: MutationTable & { readonly permissions?: unknown }
) {
  if (input.intent.kind !== 'delete') return forbidden('Unsupported intent.')
  if (!hasDeletePermissionForRoles(...gateArgs(table, input))) {
    return forbidden(`You do not have permission to delete records in "${table.name}".`)
  }
  // Every delete requires explicit confirmation,
  // over the rows the write gate admits for her.
  const ids = yield* admitted(input, table.name, { op: 'delete' }, { filter: input.intent.filter })
  return pending(yield* stashConfirmation(input, 'delete', ids))
})

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

/**
 * Apply a parsed mutation intent. Destructive intents (delete; bulk update of
 * 2+ rows) yield a `pending` outcome instead of executing — the caller must
 * re-submit with the issued `confirmationToken` to commit.
 */
export const applyMutation = Effect.fn('agents.apply-chat-mutation')(function* (
  input: ApplyMutationInput
) {
  const table = resolveTable(input)
  if (table === undefined) return forbidden(`Unknown table "${input.intent.table}".`)
  switch (input.intent.kind) {
    case 'create':
      return yield* applyCreate(input, table)
    case 'update':
      return yield* applyUpdate(input, table)
    case 'delete':
      return yield* applyDelete(input, table)
  }
})

/** The user a stashed confirmation was issued to, as its commit writes. */
const storedCaller = (stored: StoredConfirmation): ChatCaller => ({
  app: stored.app,
  userId: stored.userId,
  userRole: stored.userRole,
  userGroups: stored.userGroups,
})

/**
 * Commit a previously-stashed confirmation: write exactly the rows the write
 * gate admitted when the confirmation was issued — the rows its count quoted,
 * judged on the identity captured then — live rows only.
 */
export const commitConfirmedMutation = Effect.fn('agents.commit-confirmed-chat-mutation')(
  function* (stored: StoredConfirmation) {
    const table = stored.tables.find((t) => t.name === stored.intent.table)
    if (table === undefined) return forbidden(`Unknown table "${stored.intent.table}".`)
    if (stored.intent.kind === 'delete') {
      const ids = yield* commitChatDelete({
        caller: storedCaller(stored),
        tableName: table.name,
        ids: stored.admittedIds,
      })
      yield* logMutation(table.name, stored.userEmail)
      const deleted: MutationOutcome = {
        status: 'applied',
        actions: ids.map((id) => ({
          type: 'delete' as const,
          table: table.name,
          recordId: id,
          description: `Deleted record #${id} from "${table.name}".`,
        })),
        summary: `Deleted ${String(ids.length)} record(s) from "${table.name}".`,
      }
      return deleted
    }
    return yield* applyUpdateToIds(storedCaller(stored), stored.userEmail, table.name, {
      ids: stored.admittedIds,
      data: stored.intent.kind === 'update' ? stored.intent.data : {},
    })
  }
)
