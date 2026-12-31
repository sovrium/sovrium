/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { index, text, timestamp } from 'drizzle-orm/pg-core'
import { authSchema, users } from '../../../auth/better-auth/schema-tables'

/**
 * Access requests (`auth.accessRequests`): a signed-in person asking an
 * approver to invite an address with a role (`invite`) or to give her a role
 * (`role`). `state` is `pending` until someone settles it, `deciding` while
 * an approval carries out its act (back to `pending` when the act is refused
 * or fails), then `approved`, `declined` or `withdrawn`: a closed request,
 * kept so a second decision answers `409` from the row itself, with its
 * address and note erased the moment it is closed (`closed_at`). A row is
 * hard-deleted at 30 days, whatever its state, or when its requester is erased
 * (the cascade). The audit trail keeps the fact, never the address or the note.
 * `deciding_since` stamps when an approval claimed the request: one left
 * `deciding` for more than ten minutes (the process stopped mid-decision)
 * returns to `pending` at the next sweep.
 *
 * `email` (an `invite` request's address) and `note` (the requester's own
 * words, at most 500 characters) are personal data, held only while the
 * request is pending and listed in the requester's export. Indexed by `created_at` for the approvers' list (oldest first) and
 * the expiry sweep, and by requester for her own list and her pending count.
 */
export const accessRequests = authSchema.table(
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
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    state: text('state').notNull().default('pending'),
    closedAt: timestamp('closed_at', { withTimezone: true }),
    decidingSince: timestamp('deciding_since', { withTimezone: true }),
  },
  (table) => [
    index('access_request_created_at_idx').on(table.createdAt),
    index('access_request_requester_id_idx').on(table.requesterId),
  ]
)
