/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

// Split out of `auth-tables.ts` for its size ceiling; re-exported through `schema-sqlite.ts`.

import { sql } from 'drizzle-orm'
import { index, integer, text } from 'drizzle-orm/sqlite-core'
import { users } from './auth-tables'
import { authTable } from './table-helpers'

// API-key plugin table (model `apikey`), the pg `apiKeys` mirror; SQLite integers are 64-bit.
export const apiKeys = authTable(
  'api_key',
  {
    id: text('id').primaryKey(),
    configId: text('config_id').notNull().default('default'),
    name: text('name'),
    start: text('start'),
    prefix: text('prefix'),
    key: text('key').notNull(),
    referenceId: text('reference_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    refillInterval: integer('refill_interval'),
    refillAmount: integer('refill_amount'),
    lastRefillAt: integer('last_refill_at', { mode: 'timestamp_ms' }),
    enabled: integer('enabled', { mode: 'boolean' }).default(true),
    rateLimitEnabled: integer('rate_limit_enabled', { mode: 'boolean' }).default(true),
    rateLimitTimeWindow: integer('rate_limit_time_window'),
    rateLimitMax: integer('rate_limit_max'),
    requestCount: integer('request_count').default(0),
    remaining: integer('remaining'),
    lastRequest: integer('last_request', { mode: 'timestamp_ms' }),
    expiresAt: integer('expires_at', { mode: 'timestamp_ms' }),
    createdAt: integer('created_at', { mode: 'timestamp_ms' })
      .notNull()
      .$defaultFn(() => new Date()),
    updatedAt: integer('updated_at', { mode: 'timestamp_ms' })
      .notNull()
      .$defaultFn(() => new Date())
      .$onUpdate(() => new Date()),
    permissions: text('permissions'),
    scope: text('scope'),
    metadata: text('metadata'),
    organizationId: text('organization_id'),
  },
  (table) => [
    index('apiKey_referenceId_idx').on(table.referenceId),
    index('apiKey_configId_idx').on(table.configId),
    // One organisation's rows; empty in an app serving no customer organisations.
    index('apiKey_organizationId_idx')
      .on(table.organizationId)
      .where(sql`organization_id IS NOT NULL`),
  ]
)

// The trace of a key that stopped working, the pg `apiKeyTombstones` mirror
// (`schema-api-key-tombstone-tables.ts`); instants in milliseconds.
export const apiKeyTombstones = authTable(
  'api_key_tombstone',
  {
    id: text('id').primaryKey(),
    referenceId: text('reference_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    name: text('name'),
    start: text('start'),
    keyHash: text('key_hash').notNull(),
    reason: text('reason').notNull(),
    revokedAt: integer('revoked_at', { mode: 'timestamp_ms' }).notNull(),
    refusedCount: integer('refused_count').notNull().default(0),
    lastRefusedAt: integer('last_refused_at', { mode: 'timestamp_ms' }),
  },
  (table) => [
    index('apiKeyTombstone_referenceId_idx').on(table.referenceId),
    index('apiKeyTombstone_keyHash_idx').on(table.keyHash),
  ]
)
