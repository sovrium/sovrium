/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Schema } from 'effect'
import { sanitizeTableName } from '@/domain/kernel/sql/table-naming'

/**
 * Internal Table Registry
 *
 * Hardcoded enumeration of Sovrium-internal tables (auth + system pgSchemas)
 * exposed read-only via MCP to the admin role when MCP_EXPOSE_INTERNALS=true.
 *
 * NOT a configurable schema property — this lives under `shared/` (alongside
 * `permissions.ts`) rather than `app/` because it is stable infrastructure
 * data authored by Sovrium's developers, not the schema author. The `app/`
 * namespace is reserved for properties the schema author declares in their
 * YAML/TS app definition.
 *
 * These tables are NOT declared in the user's app schema (`app.tables[]`) —
 * they live in `pgSchema('auth')` (Better Auth) and `pgSchema('system')`
 * (Sovrium observability). Per the realistic-test mandate and security
 * principle, secret-bearing columns are denylisted at the tool layer
 * regardless of role.
 *
 * Derived tool names follow `{appName}_auth_{table}_{op}` and
 * `{appName}_system_{table}_{op}` (e.g. `crm_auth_user_list`,
 * `crm_system_activity_logs_list`).
 *
 * Operations exposed: only `read` and `list`. No create/update/delete tools
 * are generated for internal tables — the admin's MCP surface is strictly
 * observational.
 *
 * Maintenance contract: when a new table is added under `pgSchema('auth')` or
 * `pgSchema('system')`, this registry MUST be updated. The companion test
 * file iterates Drizzle schema exports and asserts every internal table
 * appears here — failing the test forces the registry to stay in sync.
 */

// ---------------------------------------------------------------------------
// Schema
// ---------------------------------------------------------------------------

export const InternalTableSchemaName = Schema.Literals(['auth', 'system'])

export type InternalTableSchemaName = typeof InternalTableSchemaName.Type

export const InternalTableEntrySchema = Schema.Struct({
  schema: InternalTableSchemaName,
  name: Schema.String.pipe(Schema.check(Schema.isMinLength(1))),
  denylistFields: Schema.Array(Schema.String.pipe(Schema.check(Schema.isMinLength(1)))),
  description: Schema.String.pipe(Schema.check(Schema.isMinLength(1))),
}).pipe(
  Schema.annotate({
    identifier: 'InternalTableEntry',
    title: 'Internal Table Registry Entry',
    description:
      'Single internal-table descriptor: which pgSchema, table name, denylisted columns, AI-readable description.',
  })
)

export type InternalTableEntry = typeof InternalTableEntrySchema.Type

// ---------------------------------------------------------------------------
// Registry data — auth pgSchema
// ---------------------------------------------------------------------------

/**
 * Auth tables exposed read-only to admin MCP role. Source of truth:
 * `src/infrastructure/auth/better-auth/schema.ts` (`authSchema =
 * pgSchema('auth')`). Denylists strip credentials, session tokens, OAuth
 * refresh tokens, 2FA secrets, and any verification codes.
 */
export const AUTH_INTERNAL_TABLES: ReadonlyArray<InternalTableEntry> = [
  {
    schema: 'auth',
    name: 'user',
    denylistFields: [],
    description: 'User accounts. Includes name, email, role, ban status. No secrets.',
  },
  {
    schema: 'auth',
    name: 'session',
    denylistFields: ['token', 'ipAddress', 'userAgent'],
    description:
      'Active and expired user sessions. Session tokens, IPs, and user agents are denylisted to prevent session-hijack risk via AI exposure.',
  },
  {
    schema: 'auth',
    name: 'account',
    denylistFields: ['accessToken', 'refreshToken', 'idToken', 'password'],
    description:
      'Linked authentication accounts (OAuth providers, password). All credential columns are denylisted.',
  },
  {
    schema: 'auth',
    name: 'verification',
    denylistFields: ['value'],
    description:
      'Email/identity verification codes. The OTP value is denylisted to prevent replay; only metadata (identifier, expiresAt) is visible.',
  },
  {
    schema: 'auth',
    name: 'two_factor',
    denylistFields: ['secret', 'backupCodes'],
    description:
      'Two-factor authentication enrollment. TOTP secret and backup codes are denylisted, since exposure would defeat 2FA entirely.',
  },
  {
    schema: 'auth',
    name: 'organization',
    denylistFields: ['metadata'],
    description:
      'Organization records (1:1 with the Sovrium app). Metadata is denylisted because it may contain operator secrets.',
  },
  {
    schema: 'auth',
    name: 'member',
    denylistFields: [],
    description: 'Organization membership records: which user has which role in the org.',
  },
  {
    schema: 'auth',
    name: 'invitation',
    denylistFields: [],
    description: 'Pending organization invitations.',
  },
  {
    schema: 'auth',
    name: 'team',
    denylistFields: [],
    description: 'Teams within the organization.',
  },
  {
    schema: 'auth',
    name: 'team_member',
    denylistFields: [],
    description: 'Team membership records.',
  },
] as const

// ---------------------------------------------------------------------------
// Registry data — system pgSchema
// ---------------------------------------------------------------------------

/**
 * System / observability tables exposed read-only to admin MCP role. Source
 * of truth: `src/infrastructure/database/drizzle/schema/*.ts`. Denylists
 * strip webhook secrets, raw file bytes, embedding vectors, and password
 * hashes.
 *
 * NEVER registered: `connection_tokens` and `connection_app_tokens`. They hold
 * OAuth access and refresh tokens; no tool reads them, with or without a
 * denylist. Connections are read through the admin read tools instead.
 */
export const SYSTEM_INTERNAL_TABLES: ReadonlyArray<InternalTableEntry> = [
  {
    schema: 'system',
    name: 'activity_logs',
    denylistFields: [],
    description:
      'Audit log of create/update/delete/restore actions on user-defined tables. Includes before/after JSONB diffs.',
  },
  {
    schema: 'system',
    name: 'automation_definitions',
    denylistFields: [],
    description: 'Stored automation definitions: trigger rules, action chains, enabled status.',
  },
  {
    schema: 'system',
    name: 'automation_runs',
    // The values an in-process start handed a run, kept while it may go on so
    // it can resume: the trigger data shows them masked, the list never.
    // The mutation id a run keeps, with the session that sent it, to mark its later
    // change events: a correlation token the runs never show.
    denylistFields: ['handedValues', 'writeMark'],
    description: 'Per-execution automation history: status, duration, error messages.',
  },
  {
    schema: 'system',
    name: 'automation_run_steps',
    denylistFields: [],
    description: 'Per-step execution detail (input/output/error) within a single automation run.',
  },
  {
    schema: 'system',
    name: 'automation_approval_requests',
    // The action payload is the record write an agent proposed — the field
    // values it would set, which can be anyone's personal or banking data. The
    // approver-facing message is written to be shown and stays.
    denylistFields: ['actionPayload'],
    description:
      'Approval requests raised by automations awaiting a human decision: who asked, the message, the decision, who decided and when. The proposed action payload is denylisted.',
  },
  {
    schema: 'system',
    name: 'automation_pauses',
    denylistFields: [],
    description:
      'Paused automations, one row per paused automation: who paused it, when, and why (an operator, or the platform after repeated failures).',
  },
  {
    schema: 'system',
    name: 'form_submissions',
    // The share token is a live credential for the share link; the IP address,
    // its hash and the user agent identify the submitter's device. The body —
    // `data` for a form, `submittedData` for a share link — and the guest's
    // email are personal data, read only through the admin submission read
    // with `reveal`, behind its own rule. The row's identity — its form,
    // status and when — is what a raw read needs; none of those seven is.
    denylistFields: [
      'shareToken',
      'ipAddress',
      'submitterIpHash',
      'userAgent',
      'data',
      'submittedData',
      'guestEmail',
    ],
    description:
      'Form submissions: form or page name, status and when. The submitted body, guest email, share token, IP address, IP hash and user agent are denylisted.',
  },
  {
    schema: 'system',
    name: 'links',
    // A password-gated link's hash is an offline verifier for its password.
    denylistFields: ['passwordHash'],
    description:
      'Short links: slug, destination, targets, validity window, click cap and status. The password hash of a password-gated link is denylisted.',
  },
  {
    schema: 'system',
    name: 'webhook_configs',
    denylistFields: ['secret'],
    description:
      'Outgoing webhook endpoint configurations. Webhook secrets are denylisted, since exposure would let AI forge signed payloads to those endpoints.',
  },
  {
    schema: 'system',
    name: 'webhook_deliveries',
    denylistFields: [],
    description: 'Outbound webhook delivery log: attempt tracking, status, response bodies.',
  },
  {
    schema: 'system',
    name: 'file_storage_metadata',
    denylistFields: [],
    description:
      'File upload metadata (storage key, MIME type, size, uploader, table/record reference).',
  },
  {
    schema: 'system',
    name: 'file_storage_bytea',
    denylistFields: ['content'],
    description:
      'PostgreSQL bytea fallback for file content. The `content` column holding the file bytes is withheld (too large for a tool response and not useful to AI).',
  },
  {
    schema: 'system',
    name: 'search_indexes',
    denylistFields: [],
    description: 'Full-text and trigram index metadata: which table/field, last reindex time.',
  },
  {
    schema: 'system',
    name: 'search_index',
    denylistFields: ['content_tsv'],
    description:
      'Full-text search content rows (one tsvector per record). The content_tsv column is denylisted: an opaque tsvector blob not useful to AI clients.',
  },
  {
    schema: 'system',
    name: 'migration_history',
    denylistFields: [],
    description: 'Schema migration version history with checksums.',
  },
  {
    schema: 'system',
    name: 'migration_log',
    denylistFields: [],
    description: 'Migration operation history (rollbacks, reasons, applied-by).',
  },
  {
    schema: 'system',
    name: 'schema_checksum',
    denylistFields: [],
    description: 'Singleton row tracking the current schema state checksum.',
  },
  {
    schema: 'system',
    name: 'analytics_events',
    denylistFields: [],
    description: 'Page views and custom events: visitor hash, session, properties JSON.',
  },
  {
    schema: 'system',
    name: 'ai_conversations',
    denylistFields: [],
    description: 'Chat session metadata: userId, agentId, title.',
  },
  {
    schema: 'system',
    name: 'ai_messages',
    // What a person typed to an agent, and what it answered, is her private
    // text. An admin reads a transcript through the admin conversation read,
    // which records one audit entry per transcript; the raw rows must not be a
    // second, unrecorded way to read every message, so the text, its parts and
    // its tool calls are withheld, as a form submission's body is.
    denylistFields: ['content', 'parts', 'toolCalls'],
    description:
      'Individual AI conversation messages: their conversation, role and status. The text, its parts and its tool calls are withheld; read a transcript through the admin conversation read.',
  },
  {
    schema: 'system',
    name: 'ai_tool_calls',
    denylistFields: [],
    description:
      'MCP / AI tool invocation audit: tool name, input args, output result, error, latency. Self-referential when the calling client is itself MCP.',
  },
  {
    schema: 'system',
    name: 'ai_activity_logs',
    denylistFields: [],
    description:
      'Activity-monitoring feed for AI-initiated interactions: chat-turn and agent-action rows with actor_type/actor_name attribution. Distinct from the activity_logs CRUD audit trail.',
  },
  {
    schema: 'system',
    name: 'user_favorites',
    denylistFields: [],
    description: 'User-bookmarked records and pages (with soft-delete support).',
  },
  {
    schema: 'system',
    name: 'user_recent_items',
    denylistFields: [],
    description: 'Recently viewed entities per user.',
  },
  {
    schema: 'system',
    name: 'user_access',
    denylistFields: [],
    description:
      'Z-3 row-level permission junction: which userId can access which recordIds in which user-defined table.',
  },
  {
    schema: 'system',
    name: 'design_system_shares',
    // The SHA-256 digest of a live share secret. Denylisted because handing it
    // to an MCP client hands over an OFFLINE VERIFIER: a leaked candidate can
    // then be checked against the hash without ever touching the server, which
    // is precisely the property digest-at-rest exists to provide. A fast hash
    // over a high-entropy secret is safe to STORE, not safe to SHOW.
    //
    // `system.links` sits in this registry too, with its own password hash
    // denylisted: a link row's slug is public by design, but its password hash
    // is the same kind of offline verifier as this digest.
    denylistFields: ['tokenHash'],
    description:
      'Revocable public share links over the design system (ADR-022 A3). Metadata only: id, app, who minted it, when, and when it was revoked. The secret digest column is denylisted.',
  },
  {
    schema: 'system',
    name: 'boot_ledger',
    // The redacted configuration document this boot ran. Denylisted NOT because
    // it is unsafe — it is redacted at capture, which is the whole point — but
    // on the `file_storage_bytea` precedent: an entire configuration inside an
    // MCP tool response is unbounded and not useful to an AI client.
    //
    // `derived_ddl`, `engine_migrations` and `stats` stay visible. They are
    // small, redacted, and answering "what did this instance do to its own
    // schema, and when?" is exactly what the read-only MCP surface is for.
    denylistFields: ['snapshot'],
    description:
      'Boot ledger (ADR-022 A6): one row per server start whose app version or config hash changed, with the engine migrations applied since the previous row and the app-table DDL derived from the config diff. Append-only and system-written; the stored configuration snapshot is denylisted.',
  },
  // Signature evidence. Read-only here like every internal table, and the
  // database refuses the rewrites a flow never makes besides. What a raw read
  // never returns: anything that verifies a secret offline (the link's token
  // digest, the code's HMAC), the attempt count a guesser would pace itself
  // by, and the personal data the chain only commits to.
  {
    schema: 'system',
    name: 'signature_requests',
    denylistFields: [],
    description:
      'Signing requests: the flow, table and record, status, signing order, the frozen statement, the document hash and the storage keys of the frozen document, sealed document and proof file, seal level, and the dates it was made, expires, completed and is kept until.',
  },
  {
    schema: 'system',
    name: 'signature_signers',
    // The SHA-256 of the signing link's token: an offline verifier for a live
    // link, the `design_system_shares` precedent.
    denylistFields: ['tokenHash'],
    description:
      'The signers of each request: their name in the flow, position, status, how they prove who they are, the field they sign and when they were sent the link and signed. The link token digest is denylisted.',
  },
  {
    schema: 'system',
    name: 'signature_challenges',
    // The HMAC verifies a code offline; the attempt count tells a guesser how
    // many tries are left.
    denylistFields: ['codeHmac', 'attempts'],
    description:
      'One-time codes sent to signers: channel, expiry, when consumed and the document hash they were bound to. The code HMAC and the attempt count are denylisted.',
  },
  {
    schema: 'system',
    name: 'signature_evidence',
    // The event bytes as hashed. They commit to personal data rather than
    // carry it, but a commitment over a guessable value is a confirmation
    // oracle without its salt, and the bytes are not readable to an AI client.
    denylistFields: ['canonicalBytes'],
    description:
      'The hash chain of each signing request, one row per event: sequence number, event type, previous hash, hash and time. The canonical event bytes are denylisted.',
  },
  {
    schema: 'system',
    name: 'signature_subjects',
    // Everything that identifies the signer, and the salts that would open
    // the chain's commitments to it.
    denylistFields: ['name', 'email', 'phone', 'ipAddress', 'userAgent', 'salts'],
    description:
      'Which signer of which request a set of identifying data belongs to, and when it was recorded. The name, email, phone, IP address, user agent and commitment salts are denylisted.',
  },
] as const

// ---------------------------------------------------------------------------
// Combined registry
// ---------------------------------------------------------------------------

/**
 * Full internal table registry. Concatenation of `AUTH_INTERNAL_TABLES` and
 * `SYSTEM_INTERNAL_TABLES`. Used by the MCP tool generator to compile
 * admin-only read-only tools.
 */
export const InternalTableRegistry: ReadonlyArray<InternalTableEntry> = [
  ...AUTH_INTERNAL_TABLES,
  ...SYSTEM_INTERNAL_TABLES,
]

/**
 * Query helper: returns all denylisted columns for a given internal table, or
 * an empty array if the table is not in the registry. Used by tool-handler
 * code to strip secret-bearing columns from query results.
 */
export const getDenylistFields = (
  schema: InternalTableSchemaName,
  tableName: string
): ReadonlyArray<string> => {
  const entry = InternalTableRegistry.find((e) => e.schema === schema && e.name === tableName)
  return entry?.denylistFields ?? []
}

/**
 * Query helper: returns true if a given table name uses an internal-reserved
 * prefix. Used by AppSchema cross-validation to reject user-defined tables
 * that would collide with the auto-generated admin internals tools.
 *
 * Read on the DERIVED name, the one the table is stored and its tools named
 * under. `Auth User` and `System Activity Logs` passed a check on the name as
 * written, yet are stored as `auth_user` and `system_activity_logs` — on SQLite,
 * the very tables the engine keeps its accounts and activity log in — and their
 * MCP tools shadowed the internals tools of the same name.
 */
export const isReservedInternalPrefix = (tableName: string): boolean => {
  const derived = sanitizeTableName(tableName)
  return derived.startsWith('auth_') || derived.startsWith('system_')
}
