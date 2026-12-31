/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The export side of the erasure census in `account-purge-coverage.ts`: for
 * every category erasure deletes, whether the data export offers it.
 */

// ─── Export ⊇ erasure ────────────────────────────────────────────────────────

/**
 * Whether the GDPR Art. 15 / 20 export offers a category erasure DELETES.
 *
 * `exported` The export payload carries it, in the section named beside it.
 * `withheld` Deliberately absent, for a stated reason: a credential (a bearer token,
 *            a TOTP secret, a passkey or a key's hash in a JSON download is a defect,
 *            not a data-subject right), or a pure derivation of data the export
 *            already carries (a search entry, an AI-index chunk of a record).
 *
 * There is no third status. The engine owns every one of these tables and states
 * here what happens to each, so an export that omits a category erasure deletes AS
 * the subject's data cannot be written down: it is either exported or withheld
 * with its reason. `account-purge-coverage.test.ts` holds both sides to each other.
 */
export type ExportStatus = 'exported' | 'withheld'

/** The export status of every category erasure deletes. */
export const EXPORT_COVERAGE: Readonly<Record<string, ExportStatus>> = {
  'auth.account': 'exported',
  'system.form_submissions': 'exported',
  'system.ai_chat_attachments': 'exported',
  'system.ai_activity_logs': 'exported',
  'system.ai_conversations': 'exported',
  'system.ai_facts': 'exported',
  'system.ai_member_usage': 'exported',
  'system.ai_tool_calls': 'exported',
  'system.user_favorites': 'exported',
  'system.user_recent_items': 'exported',
  // Her kept grid arrangements, one per grid (`viewStates`).
  'system.user_view_state': 'exported',
  'system.read_state': 'exported',
  'system.user_presence': 'exported',
  'system.form_clocks': 'exported',
  'system.notifications': 'exported',
  'system.notification_preferences': 'exported',
  'system.email_suppressions': 'exported',
  // The shares she made (with whom) and those naming her (never who made them): `recordShares`.
  'system.record_shares': 'exported',
  // The received email her verified address sent (`inboundEmails`), never its body.
  'system.inbound_emails': 'exported',
  // Her pending access requests, with the address and the note she wrote (`accessRequests`);
  // a closed one holds neither, nothing the audit entry does not.
  'auth.access_request': 'exported',
  'auth.wallet_address': 'exported',
  // Her contact details as a signer, in clear, with each signature she gave (`signatures`).
  'system.signature_subjects': 'exported',
  // Her organisation role and when she joined (`organisation`); never another member.
  'auth.member': 'exported',
  // Each group she belongs to, by name (`groups`); never its other members.
  'auth.team_member': 'exported',
  // Those she sent and those addressed to her (`invitations`); never who invited her, no token.
  'auth.invitation': 'exported',
  // The clients she registered: name, redirect addresses, when (`oauthClients`); no secret.
  'auth.oauth_client': 'exported',
  // Her consents, as her connected apps page names them (`connectedApps`); no token.
  'auth.oauth_consent': 'exported',
  // Each change she made: action, table, record, field names, when (`activity`); no value.
  'system.activity_logs': 'exported',
  // Each comment thread she read, by table and record, and when (`commentReadState`).
  'system.comment_read_state': 'exported',
  // Each file she uploaded, described (`files`); the download route serves the bytes.
  'system.file_storage_metadata': 'exported',
  // Each comment she wrote, with its record and text (`comments`).
  'system.record_comments': 'exported',
  // Each file she attached to a comment is one of her uploads, described in `files`.
  'system.record_comment_attachments': 'exported',
  // Each record a grant opens to her, with its role (`grants`); never who granted it.
  'system.user_access': 'exported',

  // Credentials.
  'auth.two_factor': 'withheld',
  'auth.passkey': 'withheld',
  'auth.verification': 'withheld',
  'auth.api_key': 'withheld',
  // The trace of her dead keys: a key's hash and counts, withheld as the keys are.
  'auth.api_key_tombstone': 'withheld',
  // The invite links she made: the keyed hash of each secret, a role and counts, nothing of hers.
  'auth.invite_link': 'withheld',
  // The link a pending invitation to her came from: a pointer, nothing she typed.
  'auth.invite_link_invitation': 'withheld',
  'auth.oauth_access_token': 'withheld',
  'auth.oauth_refresh_token': 'withheld',
  'system.connection_tokens': 'withheld',
  'system.calendar_feed_tokens': 'withheld',
  // That a seed created her account, with its first address: nothing she gave.
  'system.sample_records': 'withheld',
  // Pure derivations of what the export already carries.
  'system.account_baselines': 'withheld',
  'system._admin_search_index': 'withheld',
  // A chunk of a record she authored: the record itself is in `authoredRecords`.
  'system.ai_embeddings': 'withheld',
  // An AI field's status and a record's translation memory: the record itself is exported.
  'system.ai_compute_status': 'withheld',
  'system.record_translations': 'withheld',
  'system.webhook_outbox_subjects': 'withheld',
}
