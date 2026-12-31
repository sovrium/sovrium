/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { jsonb, text, timestamp, uniqueIndex } from 'drizzle-orm/pg-core'
import { users } from '../../../auth/better-auth/schema'
import { systemSchema } from './migration-audit'

/**
 * A reader's kept arrangement of one grid — its columns shown, their order and
 * widths, its row height, grouping, sort and page size — restored on her next
 * visit.
 *
 * One row per `(user_id, view_key)`, the key naming the grid as
 * `<page path>#<grid id>`. `state` holds the arrangement and nothing else: no
 * record value, no filter, no search term. Personal data: listed in her account
 * export and deleted with her account (the foreign key cascades).
 */
export const userViewState = systemSchema.table(
  'user_view_state',
  {
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    viewKey: text('view_key').notNull(),
    state: jsonb('state').notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [uniqueIndex('user_view_state_user_key_unique').on(table.userId, table.viewKey)]
)
