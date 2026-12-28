/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Context, Data } from 'effect'
import type { AccountAiFootprint } from './account-ai-footprint'
import type { AccountEngineRows, FilesLeftBehind } from './account-engine-rows'
import type { EmailSuppressionEntry } from '@/application/ports/repositories/automations/email-deliverability-repository'
import type { Languages } from '@/domain/models/app/languages/language'
import type { Effect } from 'effect'

export type { AccountAiFootprint } from './account-ai-footprint'

/**
 * Account Repository Port
 *
 * Type-safe data access backing the two authenticated GDPR endpoints handled by
 * `chainAccountRoutes`:
 *
 *   - `GET  /api/account/export` (GDPR Art. 15 + 20) → the three auth-table
 *     reads ({@link loadProfile} / {@link loadSessions} / {@link loadAccounts})
 *     plus the authored-record collection ({@link tablesWithCreatedBy} +
 *     {@link readAuthoredRecords}), the caller's form-submission ledger rows
 *     ({@link loadFormSubmissions}), the audit entries they made
 *     ({@link loadAuditTrail}), their AI footprint ({@link loadAiFootprint}) and
 *     their favorites and recent items ({@link loadEntityLists}).
 *   - `POST /api/account/delete` (GDPR Art. 17) → {@link cancelErasure} and the
 *     transactional {@link scheduleErasure}.
 *
 * The `purge-due` hard-delete sweep is NOT modelled here — it already lives in
 * the infrastructure layer (`purgeDueAccounts` in `account-purge.ts`) and is a
 * token-gated HTTP trigger; the route calls it directly.
 *
 * Note on `tablesWithCreatedBy`: it discovers which authorship column each
 * dynamic app table actually carries. The implementation is DIALECT-AWARE —
 * `information_schema.columns` on Postgres, `pragma_table_info` on SQLite — so
 * the GDPR export works on the zero-config SQLite default and not only on
 * Postgres. (This note previously claimed the probe was Postgres-only; that
 * stopped being true when the SQLite branch landed, and the stale claim outlived
 * it by long enough to be worth correcting here.)
 *
 * The row types below are defined here (decoupled from Drizzle) so the
 * application layer stays free of an infrastructure dependency. The export
 * payload shaping (id/created_at/updated_at split, ISO coercion, role
 * normalization) is pure logic and lives in the use case
 * (`application/use-cases/auth/account.ts`). Implementation lives in the
 * infrastructure layer (account-repository-live.ts).
 */

/**
 * Database error for account read / mutation operations.
 */
export class AccountDatabaseError extends Data.TaggedError('AccountDatabaseError')<{
  readonly cause: unknown
}> {}

/**
 * The caller's `auth.user` row. Secret material is never selected. Timestamps
 * stay dialect-native (`Date`); the use case owns ISO normalization.
 */
export interface AccountUserRow {
  readonly id: string
  readonly email: string
  readonly name: string | null
  readonly image: string | null
  /** The account's own interface-language preference, or `null` if never chosen. */
  readonly language: string | null
  readonly emailVerified: boolean
  /**
   * The two operator-email preferences. Dialect-native (an INTEGER 0/1 on SQLite,
   * the raw SELECT bypassing Drizzle): the use case coerces, as it does `emailVerified`.
   */
  readonly notifyAutomationAlerts: boolean | number
  readonly notifyWeeklyDigest: boolean | number
  /** The values an administrator set (`auth.attributes`): a JSON object, as text on SQLite. */
  readonly attributes?: unknown
  readonly role: string | null
  readonly phoneNumber?: string | null // confirmed by a texted code; the flag is dialect-native
  readonly phoneNumberVerified?: boolean | number | null
  /** The wallet addresses the account signs in with, when it holds any. */
  readonly walletAddresses?: readonly { readonly chain: string; readonly address: string }[]
  readonly createdAt: Date
  readonly updatedAt: Date
}

/**
 * One `auth.session` row belonging to the caller. The session token is
 * deliberately NOT selected.
 */
export interface AccountSessionRow {
  readonly id: string
  readonly userId: string
  readonly expiresAt: Date
  readonly ipAddress: string | null
  readonly userAgent: string | null
  readonly createdAt: Date
  readonly updatedAt: Date
}

/**
 * One `auth.account` row (OAuth provider / credential record). Secret material
 * (`password`, `accessToken`, `refreshToken`, `idToken`) is deliberately NOT
 * selected — exporting credentials is a security risk.
 */
export interface AccountLinkedRow {
  readonly id: string
  readonly userId: string
  readonly providerId: string
  readonly accountId: string
  readonly scope: string | null
  readonly createdAt: Date
  readonly updatedAt: Date
}

/**
 * One `system.form_submissions` row submitted by the caller.
 *
 * `submitter_ip_hash` is deliberately NOT selected — the raw IP never reaches
 * the application layer and the digest is an unstable correlation token, so it
 * is not exportable personal data (see the API contract for the full reasoning).
 * Timestamps stay dialect-native (`Date`); the use case owns ISO normalization.
 */
export interface AccountFormSubmissionRow {
  readonly id: string
  readonly formName: string | null
  readonly status: string | null
  readonly data: unknown
  readonly userAgent: string | null
  readonly submittedAt: Date
}

/**
 * One `system.ai_chat_attachments` row the caller uploaded: the file as the
 * export names it, never its storage key. `uploadedAt` stays dialect-native.
 */
export interface AccountChatAttachmentRow {
  readonly id: string
  readonly name: string
  readonly size: number
  readonly mimeType: string
  readonly sessionId: string | null
  readonly uploadedAt: Date
}

/**
 * One `audit_log` row the caller made (`actor_id` = caller), reduced to the
 * act: no metadata, no transport, no actor block. `createdAt` stays
 * dialect-native; the use case owns ISO normalization.
 */
export interface AccountAuditEntryRow {
  readonly action: string
  readonly createdAt: Date
  readonly resourceType: string
  readonly resourceId: string
  readonly result: string
}

/**
 * The caller's favorites and recent items, read for the export: the favorites
 * she has not removed (newest first) and every recent item kept for her (most
 * recently opened first). Only what she kept is read — the entity's type, its
 * table (`null` for a page), its id and the time — never the entity itself.
 */
export interface AccountEntityLists {
  readonly favorites: readonly {
    readonly entityType: string
    readonly tableName: string | null
    readonly entityId: string
    readonly createdAt: Date
  }[]
  readonly recentItems: readonly {
    readonly entityType: string
    readonly tableName: string | null
    readonly entityId: string
    readonly viewedAt: Date
  }[]
  /** Every grid arrangement she keeps, as stored (`system.user_view_state`). */
  readonly viewStates: readonly {
    readonly key: string
    readonly state: unknown
    readonly updatedAt: Date
  }[]
}

/**
 * One app table plus the authorship columns it MIGHT carry, resolved from the
 * table's declared `created-by` field types unioned with the literal
 * `created_by` (engine-generated scope tables carry the literal with no
 * declared field to resolve from).
 */
export interface AuthoredTableCandidate {
  readonly tableName: string
  readonly columns: readonly string[]
  /** The organisations whose records are read, for a table holding theirs; every record without it. */
  readonly organizations?: readonly string[]
  /** The table's write-only fields: their values are exported to no one. */
  readonly writeOnly?: readonly string[]
  /** The fields the caller's read rules withhold from her: left out of her export. */
  readonly withheld?: readonly string[]
  /** The translatable fields: each exported as its map of the app's declared languages. */
  readonly translatable?: { readonly fields: readonly string[]; readonly languages: Languages }
  /** The sheet fields: each exported as its document, without the server's log of edits. */
  readonly sheets?: readonly string[]
  /** The fields a table keyed by several fields is keyed by, in declared order: it has no `id`. */
  readonly keys?: readonly string[]
  /**
   * The reviewed AI fields whose waiting proposals the export carries (the
   * reader may read each with every one of its sources), and the app their
   * statuses are recorded under (the app, and the table's config name).
   */
  readonly proposals?: {
    readonly appId: string
    readonly tableName: string
    readonly fields: readonly string[]
  }
}

/** One app table and every candidate column it actually carries, in candidate order. */
export interface AuthoredTableColumn {
  readonly tableName: string
  readonly columns: readonly string[]
  /** The candidate's own: the organisations whose records are read, when they limit it. */
  readonly organizations?: readonly string[]
}

export class AccountRepository extends Context.Service<
  AccountRepository,
  {
    /**
     * Load the caller's `auth.user` row. Returns `undefined` when the id has no
     * matching row (the route maps that to a 401 — the session pointed at a
     * deleted user).
     */
    readonly loadProfile: (
      userId: string
    ) => Effect.Effect<AccountUserRow | undefined, AccountDatabaseError>

    /** Load every `auth.session` row belonging to the caller. */
    readonly loadSessions: (
      userId: string
    ) => Effect.Effect<readonly AccountSessionRow[], AccountDatabaseError>

    /** Load every `auth.account` (linked-account) row belonging to the caller. */
    readonly loadAccounts: (
      userId: string
    ) => Effect.Effect<readonly AccountLinkedRow[], AccountDatabaseError>

    /**
     * Load every form submission the caller made — the `system.form_submissions`
     * rows whose `submitter_user_id` equals `userId`.
     *
     * Scoped by submitter, so another user's submissions can never surface and
     * an anonymous (ownerless) submission is never adopted. Soft-deleted rows
     * are deliberately NOT filtered out: the row is still retained personal
     * data, so Art. 15 reaches it — the same reasoning that leaves
     * {@link readAuthoredRecords} unfiltered.
     */
    readonly loadFormSubmissions: (
      userId: string
    ) => Effect.Effect<readonly AccountFormSubmissionRow[], AccountDatabaseError>

    /** Load every file the caller attached to a chat, oldest first. */
    readonly loadChatAttachments: (
      userId: string
    ) => Effect.Effect<readonly AccountChatAttachmentRow[], AccountDatabaseError>

    /**
     * Load every admin audit-log entry the caller made — the `audit_log` rows
     * whose `actor_id` equals `userId` — newest first.
     *
     * Scoped by ACTOR: an entry in which the caller is only the resource acted
     * upon is somebody else's act and is not returned. Only the act's columns
     * are read; the free-form metadata, which can describe another person, is
     * never selected.
     */
    readonly loadAuditTrail: (
      userId: string
    ) => Effect.Effect<readonly AccountAuditEntryRow[], AccountDatabaseError>

    /**
     * Load the caller's AI footprint: conversations and their messages and
     * facts by `user_id`; tool calls by `caller_id` under `caller_type` 'oauth'
     * or 'user'; activity entries by `actor_type = 'user'` with the id or
     * `email` as actor, or by `user_email = email` whatever acted.
     */
    readonly loadAiFootprint: (
      userId: string,
      email: string
    ) => Effect.Effect<AccountAiFootprint, AccountDatabaseError>

    /** The suppressions of the caller's address (compared lower-cased), newest first. */
    readonly loadEmailSuppressions: (
      email: string
    ) => Effect.Effect<readonly EmailSuppressionEntry[], AccountDatabaseError>

    /**
     * Load the caller's rows in the engine's own tables (`account-engine-rows.ts`);
     * `address` is her stored address, which the invitations sent to her are matched by.
     * Her files leave out those `leftBehind` tells are a customer's; without it, none.
     */
    readonly loadEngineRows: (
      userId: string,
      address: string,
      leftBehind?: FilesLeftBehind
    ) => Effect.Effect<AccountEngineRows, AccountDatabaseError>

    /** Load the caller's favorites (not removed) and recent items, by `user_id`. */
    readonly loadEntityLists: (
      userId: string
    ) => Effect.Effect<AccountEntityLists, AccountDatabaseError>

    /**
     * Read the caller's pending scheduled-erasure instant, or `undefined` when
     * none is pending (`scheduledErasureAt` is SQL `NULL`). Backs the
     * session-bound `GET /api/account/pending-erasure` read.
     *
     * Dialect-safe: the raw `scheduledErasureAt` column value arrives as a `Date`
     * (Postgres `timestamptz`), a `number` (SQLite integer `timestamp_ms`), or a
     * SQL `NULL` — the implementation normalizes all of them into a
     * `Date | undefined`.
     */
    readonly loadScheduledErasure: (
      userId: string
    ) => Effect.Effect<Date | undefined, AccountDatabaseError>

    /**
     * Discover which of the candidate columns each table ACTUALLY carries,
     * returning one `(table, columns)` entry per table carrying at least one.
     *
     * Takes CANDIDATE COLUMNS rather than bare table names because the literal
     * `created_by` is not a contract: `CreatedByFieldSchema` puts no constraint
     * on `name`, so `{ name: 'author', type: 'created-by' }` generates a column
     * called `author` and nothing creates a `created_by` beside it. Probing the
     * literal alone returned NO tables for such a config, and the export then
     * reported `authoredRecords: []` — an Art. 15 response that silently denies
     * the caller's own records exist. The caller resolves the candidates from
     * the declared field TYPES; this only reports which of them are real.
     *
     * Dialect-aware introspection (`information_schema` on Postgres,
     * `pragma_table_info` on SQLite). Names are sanitized + de-duped inside the
     * implementation before interpolation.
     */
    readonly tablesWithCreatedBy: (
      candidates: readonly AuthoredTableCandidate[]
    ) => Effect.Effect<readonly AuthoredTableColumn[], AccountDatabaseError>

    /**
     * Read every row of `table` that any of its `columns` names `userId` in —
     * one dynamic `<c1> = userId OR <c2> = userId …` scan via quoted
     * `sql.identifier`, so a row two columns name her in is read once — within
     * the table's `organizations` when it has some to keep to. Returns
     * the raw rows; the use case performs the id/created_at/updated_at split +
     * ISO coercion that shapes them into the export payload.
     *
     * The columns are PASSED IN rather than assumed, for the reason set out on
     * {@link tablesWithCreatedBy}.
     */
    readonly readAuthoredRecords: (
      table: AuthoredTableColumn,
      userId: string
    ) => Effect.Effect<readonly Record<string, unknown>[], AccountDatabaseError>

    /**
     * Clear a pending scheduled erasure for the caller (`scheduledErasureAt`
     * set to SQL `NULL`). Backs `POST /api/account/delete` with `{ cancel:
     * true }`.
     */
    readonly cancelErasure: (userId: string) => Effect.Effect<void, AccountDatabaseError>

    /**
     * Schedule the caller's erasure in a single transaction: set
     * `scheduledErasureAt` to `scheduledAt` AND revoke (DELETE) every one of the
     * caller's sessions. Backs `POST /api/account/delete` with `{ confirm:
     * true }`. The transactional boundary, operations, and order are preserved
     * verbatim from the former route.
     */
    readonly scheduleErasure: (
      userId: string,
      scheduledAt: Date
    ) => Effect.Effect<void, AccountDatabaseError>
  }
>()('AccountRepository') {}
