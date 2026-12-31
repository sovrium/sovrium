/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/** A column that may name a person and that no foreign key ties to her account. */
interface BareUserColumn {
  /** The files that write it, each holding her account in the write's own transaction. */
  readonly confirmedIn?: readonly string[]
  /** Why nothing is confirmed: the column names nobody, or a person with no account. */
  readonly names?: string
}

/** The calls that confirm an account and hold it until the write ends (`account-hold.ts`). */
export const ACCOUNT_HOLD_CALL =
  /\b(holdAuthor|holdingAuthor|holdAuthorAnd|holdNamedPeople|holdAddressOf|holdPeopleAndGrants|writeWhileAccountExists)\(|FOR KEY SHARE/

/**
 * What stands in for a foreign key. A foreign key refuses a row naming someone
 * whose account is gone; a bare column accepts it, so what an erasure has just
 * removed could be written again by a write that was already under way. Each
 * such column is written only while the account exists, held by the write.
 *
 * `account-purge-coverage.test.ts` reads the live schema against this list, both
 * ways: every other user column has its foreign key.
 */
export const BARE_USER_COLUMNS: Readonly<Record<string, BareUserColumn>> = {
  // ── Written only while the account exists ─────────────────────────────────
  'auth.session.impersonated_by': {
    // The library writes the row; it is confirmed right after, and removed when she is gone.
    confirmedIn: ['auth/better-auth/impersonator-confirmation.ts'],
  },
  'system.ai_activity_logs.actor_name': {
    confirmedIn: ['database/repositories/ai/ai-activity-log-repository-live.ts'],
  },
  'system.ai_activity_logs.user_email': {
    confirmedIn: ['database/repositories/ai/ai-activity-log-repository-live.ts'],
  },
  'system.ai_tool_calls.caller_id': {
    confirmedIn: ['database/repositories/mcp/mcp-audit-repository-live.ts'],
  },
  'system.comment_read_state.user_id': {
    confirmedIn: ['database/table-queries/query-helpers/comment-read-state-queries.ts'],
  },
  'system.design_system_shares.created_by': {
    confirmedIn: ['database/repositories/design-system/design-system-share-repository-live.ts'],
  },
  'system.form_submissions.submitter_user_id': {
    confirmedIn: [
      'database/repositories/forms/form-submission-repository-live.ts',
      'database/repositories/forms/form-submission-autosave-repository-live.ts',
      'database/repositories/tables/record-write-unit-repository-live.ts',
    ],
  },
  'system.links.created_by': {
    confirmedIn: ['database/repositories/links/link-repository-live.ts'],
  },
  'system.user_access.created_by': {
    confirmedIn: [
      'database/repositories/auth/user-access-repository-live.ts',
      'database/organizations/organization-unassigned-grants.ts',
      'auth/better-auth/invitation-scope-queries.ts',
    ],
  },
  'system.user_access.user_id': {
    confirmedIn: [
      'database/repositories/auth/user-access-repository-live.ts',
      'database/organizations/organization-unassigned-grants.ts',
      'auth/better-auth/invitation-scope-queries.ts',
    ],
  },
  'system.webhook_outbox_subjects.user_id': {
    confirmedIn: ['webhooks/webhook-outbox-queries.ts'],
  },

  // ── Nothing to confirm ────────────────────────────────────────────────────
  'system.audit_log.actor_email': {
    names: 'The actor of the row, whose `actor_id` has a foreign key: the row is refused with her.',
  },
  'system.boot_ledger.booted_by': { names: 'The command that booted the app, never a person.' },
  'system.file_storage_metadata.generated_by': {
    names: 'The automation that generated the file, by its name.',
  },
  'system.form_submissions.guest_email': {
    names: 'The address a visitor typed to save a draft: she has no account to confirm.',
  },
  'system.record_comments.guest_email': {
    names: 'The address a visitor typed under a comment: she has no account to confirm.',
  },
}
