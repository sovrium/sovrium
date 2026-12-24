/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * What an AI chat write is, and the checks it meets before the chat write gate
 * (`chat-write-gate.ts`): the table-level grant for an update or a delete, the
 * field write audiences of an update, the shape of a create's values, and the
 * activity row a write leaves. The decision core is `chat-mutation.ts`.
 */

import { Effect } from 'effect'
import { recordAiActivity } from '@/application/use-cases/ai/record-ai-activity'
import { tableEffectiveRoles } from '@/application/use-cases/tables/user-groups'
import { isValidEmail } from '@/domain/kernel/sanitize/email-validation'
import { readonlyFieldWriteMessage } from '@/domain/models/app/tables/computed-field-write-validation'
import { engineKeptWriteName } from '@/domain/models/app/tables/field-name-write-validation'
import { forbiddenWriteFields } from '@/domain/models/app/tables/field-write-permission-service'
import { logError } from '@/infrastructure/logging/logger'
import type { ChatAction } from '@/domain/models/api/ai/chat'
import type { App } from '@/domain/models/app'
import type {
  MutationIntent,
  MutationTable,
} from '@/domain/models/app/agents/ai-chat-mutation-parser'
import type { hasUpdatePermissionForRoles } from '@/domain/models/app/auth/permission-evaluator-service'

/** A pending destructive action awaiting an explicit user confirmation. */
export interface PendingConfirmation {
  readonly action: string
  readonly table: string
  readonly affectedCount: number
  readonly description: string
  readonly confirmationToken: string
}

/** Outcome of attempting to apply a mutation intent. */
export type MutationOutcome =
  | { readonly status: 'forbidden'; readonly message: string }
  | { readonly status: 'validation-error'; readonly message: string }
  | { readonly status: 'pending'; readonly pendingConfirmation: PendingConfirmation }
  | {
      readonly status: 'applied'
      readonly actions: ReadonlyArray<ChatAction>
      readonly summary: string
    }

/** Inputs required to apply a mutation intent. */
export interface ApplyMutationInput {
  readonly intent: MutationIntent
  /** The acting user's id — the records read gate judges her rows by it. */
  readonly userId: string
  /** The acting user's role — used for table-level RBAC checks. */
  readonly userRole: string
  /**
   * Group names the acting user belongs to, un-prefixed. Permissions
   * name a group as `group:<name>`, an overlay that exists only in the
   * effective-role set; a bare `userRole` can never match one, so without this
   * every `group:` grant was inert here while working on the records API.
   */
  readonly userGroups: readonly string[]
  /**
   * Every role the acting user's assignments (`user_access`) give her. Counted
   * only on a table with row-level rules, exactly as on the records API.
   */
  readonly userAccessRoles: readonly string[]
  /** The acting user's email — written to the activity log. */
  readonly userEmail: string
  /** The full set of app tables (carries permissions + field metadata). */
  readonly tables: ReadonlyArray<MutationTable & { readonly permissions?: unknown }>
  /** The app the tables come from — the field write rule reads its declarations. */
  readonly app: App
}

/**
 * The acting user's identity as the permission gates consume it: the ONE set
 * of effective roles the records route builds (`tableEffectiveRoles`) — her
 * account role, a `group:<name>` entry per membership and, on a table with
 * row-level rules, every assignment role. Most-permissive-wins.
 */
const effectiveRolesOf = (input: ApplyMutationInput, tableName: string): readonly string[] =>
  // The app's own table, not the mutation projection: whether assignment
  // roles count depends on its row-level rules, which the projection drops.
  tableEffectiveRoles(
    input.app.tables?.find((t) => t.name === tableName),
    {
      role: input.userRole,
      groups: input.userGroups,
      accessRoles: input.userAccessRoles,
    }
  )

// ---------------------------------------------------------------------------
// Field-value validation
// ---------------------------------------------------------------------------

/**
 * Validate the create payload against the table's field schema:
 *  - a value mapped to an `email`-typed field must be email-shaped;
 *  - a `required` field with no supplied value is rejected.
 * Returns a human-readable message on the first failure, or `undefined` when
 * the payload satisfies every constraint.
 */
export const validateCreateData = (
  table: MutationTable,
  data: Readonly<Record<string, unknown>>
): string | undefined => {
  const emailViolation = table.fields.find(
    (field) =>
      field.type === 'email' &&
      typeof data[field.name] === 'string' &&
      !isValidEmail(data[field.name] as string)
  )
  if (emailViolation !== undefined) {
    return `Validation failed: the value for "${emailViolation.name}" is an invalid email format — the mutation was not applied.`
  }
  const missingRequired = table.fields.find(
    (field) => field.required === true && data[field.name] === undefined
  )
  if (missingRequired !== undefined) {
    return `Validation failed: the required field "${missingRequired.name}" is missing — the mutation was not applied.`
  }
  return undefined
}

// ---------------------------------------------------------------------------
// Field-level write RBAC
// ---------------------------------------------------------------------------

/**
 * Enforce field-level write RBAC through the one rule every write door asks
 * (`forbiddenWriteFields`): a field whose `write` rule names an audience is
 * writable only by a ROLE in it, and a field with no `write` rule is writable
 * exactly when the caller may READ it — field read grants (`group:` entries
 * included) and the built-in default rules alike. An admin-equivalent role
 * owns every field. A `group:` entry in a field's `write` rule is NOT honoured:
 * the write half is matched against the role alone, as on the records API.
 *
 * Returns the name of the first field the user may not write, or `undefined`
 * when the whole payload is permitted.
 */
export const findForbiddenWriteField = (
  input: ApplyMutationInput,
  tableName: string,
  data: Readonly<Record<string, unknown>>
): string | undefined =>
  forbiddenWriteFields(
    input.app,
    tableName,
    { role: input.userRole, groups: input.userGroups },
    data
  )[0]

/**
 * The records API's readonly sentence when `data` names a date the engine keeps
 * (`engineKeptWriteName`, judged for the user who asked), or `undefined`. The
 * user typed the value, so the chat refuses it as the records API does.
 */
export const engineKeptChatRefusal = (
  input: ApplyMutationInput,
  tableName: string,
  data: Readonly<Record<string, unknown>>,
  write: 'create' | 'update'
): string | undefined => {
  const writer = { role: input.userRole, groups: input.userGroups }
  const name = engineKeptWriteName({ app: input.app, tableName, writer }, [data], write)
  return name === undefined ? undefined : readonlyFieldWriteMessage(name)
}

// ---------------------------------------------------------------------------
// Activity logging
// ---------------------------------------------------------------------------

/**
 * Record one mutation in `system.ai_activity_logs` with user attribution.
 * Best-effort — a logging failure must never break the chat turn.
 */
export const logMutation = (tableName: string, userEmail: string) =>
  recordAiActivity({
    actorType: 'user',
    actorName: userEmail,
    action: 'ai.chat.mutation',
    targetTable: tableName,
    userEmail,
  }).pipe(
    Effect.tapCause((cause) =>
      Effect.sync(() => {
        logError('[ai-chat] recording a chat write in the activity log failed', cause, {
          table: tableName,
        })
      })
    ),
    // effect-swallow: the activity row is best-effort; the write it records already happened.
    Effect.orElseSucceed(() => undefined),
    Effect.withSpan('agents.log-chat-mutation')
  )

/**
 * The argument triple every table-level gate on this path takes, spread into
 * `has{Update,Delete}PermissionForRoles` at their call sites. Each
 * of the last two arguments closes a real hole on this surface:
 *
 *  - the EFFECTIVE ROLES, not a bare role, so a `group:<name>` grant can match
 *    at all — a bare role never can, because the `group:` overlay exists only
 *    in the effective-role set;
 *  - the INHERITANCE resolution set, so a table declaring
 *    `permissions: { inherit: '<parent>' }` resolves its parent's rule instead
 *    of reading as if it declared nothing.
 *
 * Fixing either alone is the trap: a gate corrected for inheritance alone still
 * lets every group grant fall through, while looking fixed.
 */
export const gateArgs = (
  table: MutationTable & { readonly permissions?: unknown },
  input: ApplyMutationInput
) =>
  [
    table as { name: string },
    effectiveRolesOf(input, table.name),
    { auth: input.app.auth, tables: input.tables } as Parameters<
      typeof hasUpdatePermissionForRoles
    >[2],
  ] as const
