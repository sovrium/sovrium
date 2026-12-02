/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { index, integer, text } from 'drizzle-orm/sqlite-core'
import { users } from './auth-tables'
import { authTable } from './table-helpers'

/**
 * Access requests — sqlite-core mirror of `schema/access-requests.ts`.
 */
export const accessRequests = authTable(
  'access_request',
  {
    id: text('id').primaryKey(),
    requesterId: text('requester_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    kind: text('kind').notNull(),
    role: text('role').notNull(),
    email: text('email'),
    note: text('note'),
    createdAt: integer('created_at', { mode: 'timestamp_ms' })
      .notNull()
      .$defaultFn(() => new Date()),
    state: text('state').notNull().default('pending'),
    closedAt: integer('closed_at', { mode: 'timestamp_ms' }),
    decidingSince: integer('deciding_since', { mode: 'timestamp_ms' }),
  },
  (table) => [
    index('access_request_created_at_idx').on(table.createdAt),
    index('access_request_requester_id_idx').on(table.requesterId),
  ]
)
