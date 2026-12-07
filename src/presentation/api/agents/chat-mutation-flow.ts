/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * AI Chat record-mutation flow.
 *
 * Bridges the generic `/api/ai/chat` route to the {@link parseMutationIntent}
 * domain parser and the {@link applyMutation} executor — the orchestration
 * layer for `[internal ref]`.
 *
 * A chat turn is a *mutation turn* when either:
 *  - the user message parses to a recognised record-mutation intent, or
 *  - the request carries a `confirmationToken` that resolves to a previously
 *    stashed pending confirmation.
 *
 * `evaluateMutationTurn` returns a {@link MutationTurnResult} describing how
 * the route should respond; a `kind: 'none'` result means the turn is a plain
 * chat turn with no mutation, and the route proceeds as before.
 */

import { Effect } from 'effect'
import {
  applyMutation,
  commitConfirmedMutation,
  type MutationOutcome,
  type PendingConfirmation,
} from '@/application/use-cases/agents/chat-mutation'
import { consumeConfirmation } from '@/application/use-cases/agents/chat-pending-confirmations'
import { findUserEmailById } from '@/application/use-cases/auth/find-user-email'
import { getUserAccessRoles, getUserGroups } from '@/application/use-cases/tables/user-groups'
import { parseMutationIntent } from '@/domain/models/app/agents/ai-chat-mutation-parser'
import { mayUseField } from '@/domain/models/app/tables/field-name-write-validation'
import { passesChatTableGate, type ChatReader } from './chat-read-scope'
import { keepListedTables } from './chat-reader-rows'
import { projectAppTables } from './chat-table-projection'
import type { ChatAction } from '@/domain/models/api/ai/chat'
import type { App } from '@/domain/models/app'
import type { MutationTable } from '@/domain/models/app/agents/ai-chat-mutation-parser'
import type { FieldWriter } from '@/domain/models/app/tables/field-write-permission-service'

/** Table shape carrying the permissions block needed for RBAC checks. */
type MutationTableWithPerms = MutationTable & { readonly permissions?: unknown }

/** The route-facing result of evaluating a turn for record mutations. */
export type MutationTurnResult =
  | { readonly kind: 'none' }
  | { readonly kind: 'forbidden'; readonly message: string }
  | {
      readonly kind: 'pending'
      readonly pendingConfirmation: PendingConfirmation
    }
  | {
      readonly kind: 'applied'
      readonly actions: ReadonlyArray<ChatAction>
      readonly summary: string
    }
  | { readonly kind: 'validation-error'; readonly message: string }
  | { readonly kind: 'cancelled' }

/** Inputs for evaluating a chat turn against the record-mutation pipeline. */
export interface MutationTurnInput {
  readonly app: App | undefined
  readonly message: string
  /** The acting user's id — resolved to an email for activity attribution. */
  readonly userId: string
  /** The acting user's role — drives table-level RBAC. */
  readonly userRole: string
  /**
   * Who the turn reads as: a command may name only a table this reader lists,
   * every other one reads as a table the app does not have.
   */
  readonly reader: ChatReader
  /** A confirmation token from the request body, when re-confirming. */
  readonly confirmationToken?: string | undefined
}

/**
 * Project `app.tables[]` onto the minimal mutation-table shape — the shared
 * {@link projectAppTables} projection with the field `required` flag included
 * (the create-payload validator needs it).
 */
const toMutationTables = (app: App | undefined): ReadonlyArray<MutationTableWithPerms> =>
  projectAppTables(app, { includeRequired: true })

/**
 * The tables a write command may name: those `reader` lists — her read grant
 * passes ({@link passesChatTableGate}) and her records list admits her a row
 * ({@link keepListedTables}). A table she does not list is left out before the
 * message is parsed, so a command naming it reads exactly as one naming a
 * table the app does not have: no command, a plain chat turn. A table she
 * lists but may not write keeps its refusal.
 */
const listedMutationTables = (
  input: Pick<MutationTurnInput, 'app' | 'reader'>,
  tables: ReadonlyArray<MutationTableWithPerms>
) =>
  keepListedTables(
    input.app,
    tables.filter((table) => passesChatTableGate(input.app, tables, table, input.reader)),
    input.reader
  )

/**
 * Each listed table with only the fields the person may read or write
 * ({@link mayUseField}), the view of the table a command is parsed against:
 * a field she may do neither with is never matched by name or by value, so
 * no reply names it and a create sets nothing in it.
 */
const usableFieldsOf = (
  app: App,
  listed: ReadonlyArray<MutationTableWithPerms>,
  writer: FieldWriter
): ReadonlyArray<MutationTableWithPerms> =>
  listed.map((table) => ({
    ...table,
    fields: table.fields.filter((field) => mayUseField(app, table.name, writer, field.name)),
  }))

/**
 * Resolve a user's email from the `auth.user` table for activity-log
 * attribution. Falls back to the raw user id when the lookup yields nothing
 * (defensive — the chat route is `requireAuth`-gated).
 *
 * Exported so the read-query flow can attribute `ai.chat.query` activity rows
 * to the acting user's email without duplicating the
 * lookup.
 */
export const resolveUserEmail = (userId: string) =>
  // The shared lookup logs a failure with its cause and reads it as no email;
  // the chat route is `requireAuth`-gated, so a miss falls back to the raw
  // user id rather than failing the chat turn.
  Effect.map(findUserEmailById(userId), (email) => email ?? userId)

const NONE: MutationTurnResult = { kind: 'none' }
const CANCELLED: MutationTurnResult = { kind: 'cancelled' }

/** Affirmative / negative confirmation-reply detection. */
const isAffirmative = (message: string): boolean => /^\s*(yes|y|confirm|ok|sure)\b/i.test(message)
const isNegative = (message: string): boolean => /^\s*(no|n|cancel|stop|nope)\b/i.test(message)

/** Map a {@link MutationOutcome} onto the route-facing {@link MutationTurnResult}. */
const toTurnResult = (outcome: MutationOutcome): MutationTurnResult => {
  switch (outcome.status) {
    case 'forbidden':
      return { kind: 'forbidden', message: outcome.message }
    case 'validation-error':
      return { kind: 'validation-error', message: outcome.message }
    case 'pending':
      return { kind: 'pending', pendingConfirmation: outcome.pendingConfirmation }
    case 'applied':
      return { kind: 'applied', actions: outcome.actions, summary: outcome.summary }
  }
}

/**
 * Is the person's message a record write she may command — a create, an
 * update or a delete naming a table she lists, read against the fields she
 * may use? The same reading {@link evaluateMutationTurn} makes, without
 * writing: a declared agent's turn that called no tool is completed as this
 * write, since in a chat the data tools are the person's, with or without an
 * agent.
 */
export const isWriteCommand = (
  input: Pick<MutationTurnInput, 'app' | 'message' | 'userId' | 'userRole' | 'reader'>
) =>
  Effect.gen(function* () {
    const { app } = input
    if (app === undefined || input.userId === 'anonymous') return false
    const listed = yield* listedMutationTables(input, toMutationTables(app))
    if (listed.length === 0) return false
    const userGroups = yield* getUserGroups(input.userId)
    const usable = usableFieldsOf(app, listed, { role: input.userRole, groups: userGroups })
    return parseMutationIntent(input.message, usable) !== undefined
  })

/**
 * Evaluate a chat turn for record mutations.
 *
 * Resolution order:
 *  1. A `confirmationToken` that resolves to a stashed confirmation: an
 *     affirmative message commits it; a negative message cancels it.
 *  2. Otherwise, parse the message for a mutation intent and apply it.
 *  3. No mutation intent → `kind: 'none'` (plain chat turn).
 */
export const evaluateMutationTurn = (input: MutationTurnInput) =>
  Effect.gen(function* () {
    // ── confirmation path ──────────────────────────────────────────────────
    if (input.confirmationToken !== undefined) {
      const stored = yield* consumeConfirmation(input.confirmationToken, input.userId)
      if (stored !== undefined) {
        if (isNegative(input.message)) return CANCELLED
        if (isAffirmative(input.message))
          return toTurnResult(yield* commitConfirmedMutation(stored))
        // Token present but the reply is neither yes nor no — treat as cancelled
        // so a stray token never silently commits a destructive action.
        return CANCELLED
      }
    }

    // ── intent path ────────────────────────────────────────────────────────
    const { app } = input
    const tables = toMutationTables(app)
    const listed = yield* listedMutationTables(input, tables)
    if (app === undefined || listed.length === 0) return NONE

    // Group memberships are resolved HERE, on the intent path, because the gap
    // they close is a whole-path omission and not a confirmation-replay concern
    // A `group:<name>` grant can never match a bare `userRole`, so passing
    // only the role would make every group grant inert on the FIRST request as
    // much as on a replay — the AI door and the records-API door disagreeing
    // about who may open the same operation.
    //
    // The confirmation branch above deliberately does NOT re-resolve them: a
    // stashed confirmation commits on the identity captured when it was issued,
    // bounded by `AI_CONFIRMATION_TTL_MS`.
    // Assignment roles too: the records route counts them on a table with
    // row-level rules, so the AI door admits the same callers.
    const [userEmail, userGroups, userAccessRoles] = yield* Effect.all(
      [
        resolveUserEmail(input.userId),
        getUserGroups(input.userId),
        getUserAccessRoles(input.userId),
      ],
      { concurrency: 'unbounded' }
    )
    // The command is read against the fields she may read or write: one she may
    // do neither with is as absent as a name the table does not hold.
    const usable = usableFieldsOf(app, listed, { role: input.userRole, groups: userGroups })
    const intent = parseMutationIntent(input.message, usable)
    if (intent === undefined) return NONE
    const outcome = yield* applyMutation({
      intent,
      userId: input.userId,
      userRole: input.userRole,
      userGroups,
      userAccessRoles,
      userEmail,
      tables,
      app,
    })
    return toTurnResult(outcome)
  })
