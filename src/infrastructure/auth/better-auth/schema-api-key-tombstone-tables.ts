/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

// The trace a self-service API key leaves once it stops working
// (`api-key-tombstones.ts`): revoked by its owner or expired. One row per key,
// keyed by the id the key had, kept 30 days and then swept. It holds the key's
// hash so a request still presenting it can be counted, never the key itself,
// and is deleted with its owner (`ON DELETE CASCADE`, and by the erasure). The
// table always exists: migrations are not conditional on an app's config.

import { index, integer, text, timestamp } from 'drizzle-orm/pg-core'
import { authSchema, users } from './schema-tables'

export const apiKeyTombstones = authSchema.table(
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
    revokedAt: timestamp('revoked_at', { withTimezone: true }).notNull(),
    refusedCount: integer('refused_count').notNull().default(0),
    lastRefusedAt: timestamp('last_refused_at', { withTimezone: true }),
  },
  (table) => [
    index('apiKeyTombstone_referenceId_idx').on(table.referenceId),
    index('apiKeyTombstone_keyHash_idx').on(table.keyHash),
  ]
)
