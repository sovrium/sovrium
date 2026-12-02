/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { sql } from 'drizzle-orm'
import { text, timestamp, jsonb, index, uniqueIndex } from 'drizzle-orm/pg-core'
import { users } from '../../../auth/better-auth/schema'
import { systemSchema } from './migration-audit'

/**
 * Connections Table
 *
 * Stores OAuth2/API key credentials for external service integrations.
 * Used by automations to connect to third-party APIs.
 */
export const connections = systemSchema.table(
  'connections',
  {
    id: text('id')
      .primaryKey()
      .default(sql`gen_random_uuid()`),
    name: text('name').notNull(),
    provider: text('provider').notNull(),
    type: text('type').notNull(),
    credentials: jsonb('credentials').notNull(),
    metadata: jsonb('metadata'),
    createdById: text('created_by_id').references(() => users.id, { onDelete: 'set null' }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date()),
  },
  (table) => [
    index('connections_provider_idx').on(table.provider),
    // Audit H3: name must be unique so resolveConnectionId can collapse
    // its read-then-write pattern into ON CONFLICT DO UPDATE without
    // racing against concurrent first-authorize requests for the same
    // connection name.
    uniqueIndex('connections_name_unique').on(table.name),
  ]
)

/**
 * Connection Tokens Table
 *
 * Per-user OAuth tokens for connected services.
 */
export const connectionTokens = systemSchema.table(
  'connection_tokens',
  {
    id: text('id')
      .primaryKey()
      .default(sql`gen_random_uuid()`),
    connectionId: text('connection_id')
      .notNull()
      .references(() => connections.id, { onDelete: 'cascade' }),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    accessToken: text('access_token').notNull(),
    refreshToken: text('refresh_token'),
    expiresAt: timestamp('expires_at', { withTimezone: true }),
    // Encrypted JSON of the extra token-response fields the connection keeps
    // (`tokenFields`, e.g. Salesforce's `instance_url`) — same envelope as the tokens.
    tokenFields: text('token_fields'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date()),
  },
  (table) => [
    index('connection_tokens_connectionId_idx').on(table.connectionId),
    index('connection_tokens_userId_idx').on(table.userId),
    // Audit H3: each (connection, user) pair must hold exactly one token
    // row so upsertForUser can use INSERT ... ON CONFLICT DO UPDATE
    // instead of read-then-write (which raced when two callbacks for the
    // same user landed concurrently).
    uniqueIndex('connection_tokens_connection_user_unique').on(table.connectionId, table.userId),
  ]
)

/**
 * Connection App Tokens Table
 *
 * The SHARED credential of an `app`-scoped connection: one row per
 * connection, owned by the installation rather than by whoever clicked
 * Connect. Every automation reads it, including the ones that have no user
 * behind them at all — cron, unauthenticated webhooks, approval-resume.
 *
 * ── Why this is a separate table, not a nullable `user_id` ────────────────
 * Reusing `connection_tokens` with a nullable `user_id` fails twice. On
 * Postgres, NULLs are distinct under a unique index, so
 * `ON CONFLICT (connection_id, user_id)` never matches an existing shared
 * row and the upsert degenerates into unbounded inserts. On SQLite, making
 * an existing NOT NULL column nullable requires a full table recreate — of
 * the one table holding every stored credential.
 *
 * Reusing "any row for this connection" needs no migration at all, and is
 * worse: `connection_tokens.user_id` is `ON DELETE cascade`, so offboarding
 * the operator who happened to authorize the connection silently deletes the
 * company's shared credential — weeks later, with nothing linking the two
 * events. This table has no `user_id`, and therefore no such cascade.
 */
export const connectionAppTokens = systemSchema.table(
  'connection_app_tokens',
  {
    id: text('id')
      .primaryKey()
      .default(sql`gen_random_uuid()`),
    connectionId: text('connection_id')
      .notNull()
      .references(() => connections.id, { onDelete: 'cascade' }),
    accessToken: text('access_token').notNull(),
    refreshToken: text('refresh_token'),
    expiresAt: timestamp('expires_at', { withTimezone: true }),
    // Encrypted JSON of the extra token-response fields the connection keeps
    // (`tokenFields`, e.g. Salesforce's `instance_url`) — same envelope as the tokens.
    tokenFields: text('token_fields'),
    // Hash of the client configuration a client-credentials token was obtained
    // with; a token whose hash no longer matches the connection is re-requested.
    grantFingerprint: text('grant_fingerprint'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date()),
  },
  (table) => [
    // Exactly one shared token row per connection, so the upsert stays a
    // single atomic INSERT ... ON CONFLICT DO UPDATE — the same rationale as
    // the per-user table's (connection_id, user_id) index.
    uniqueIndex('connection_app_tokens_connection_unique').on(table.connectionId),
  ]
)

/**
 * A credential request: a link an admin sends so that someone outside the team
 * authorises an app-scoped OAuth2 connection, once, before `expires_at`. Only
 * the SHA256 of the link's secret is kept (`secret_hash`, unique); the secret
 * itself is shown once and stored nowhere. `used_at` is set by compare-and-set
 * when the link is first opened; expired rows are deleted in bounded batches
 * (`expires_at` indexed). Erasing the admin who asked clears `created_by`.
 */
export const connectionCredentialRequests = systemSchema.table(
  'connection_credential_requests',
  {
    id: text('id')
      .primaryKey()
      .default(sql`gen_random_uuid()`),
    connectionId: text('connection_id')
      .notNull()
      .references(() => connections.id, { onDelete: 'cascade' }),
    secretHash: text('secret_hash').notNull(),
    createdBy: text('created_by').references(() => users.id, { onDelete: 'set null' }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    usedAt: timestamp('used_at', { withTimezone: true }),
  },
  (table) => [
    uniqueIndex('connection_credential_requests_secretHash_unique').on(table.secretHash),
    index('connection_credential_requests_expiresAt_idx').on(table.expiresAt),
  ]
)

// Type inference
export type Connection = typeof connections.$inferSelect
export type NewConnection = typeof connections.$inferInsert
export type ConnectionToken = typeof connectionTokens.$inferSelect
export type ConnectionAppToken = typeof connectionAppTokens.$inferSelect
