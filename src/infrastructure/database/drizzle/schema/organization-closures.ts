/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { text, timestamp } from 'drizzle-orm/pg-core'
import { systemSchema } from './migration-audit'

/**
 * The closing state of a customer organisation: one row per organisation that
 * was closed, holding when. An open organisation has no row.
 *
 * `auth.organization` has no such column, and its `metadata` can be written by
 * clients, so the state is the engine's own. The organisation is the key: one
 * closed twice keeps its first date. Whether a caller still works in it is read
 * from here, so every write moves the identity stamp, through the triggers of
 * the migrations that create and rebuild the table.
 *
 * The row outlives its organisation, so it holds no foreign key: `erased_at`
 * says the organisation is gone, and `closed_at` still dates the records a
 * `legalKeep` holds after it. `opened_at` is copied at closing, for the staff
 * list to go on dating an organisation whose own row is deleted.
 *
 * The other engine tables an organisation owns rows in carry a nullable
 * `organization_id` holding the same id, with no foreign key: the engine erases
 * an organisation in its own order, some rows are kept after it by law, and an
 * app serving no customer organisations leaves the column empty.
 */
export const organizationClosures = systemSchema.table('organization_closures', {
  organizationId: text('organization_id').primaryKey(),
  closedAt: timestamp('closed_at', { withTimezone: true }).notNull(),
  openedAt: timestamp('opened_at', { withTimezone: true }),
  erasedAt: timestamp('erased_at', { withTimezone: true }),
})
