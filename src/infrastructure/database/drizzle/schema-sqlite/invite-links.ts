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
 * Open invite links: sqlite-core mirror of `schema/invite-links.ts`.
 */
export const inviteLinks = authTable(
  'invite_link',
  {
    id: text('id').primaryKey(),
    secretHash: text('secret_hash').notNull().unique(),
    creatorId: text('creator_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    role: text('role').notNull(),
    maxUses: integer('max_uses'),
    uses: integer('uses').notNull().default(0),
    allowedEmailDomains: text('allowed_email_domains', { mode: 'json' }).$type<readonly string[]>(),
    createdAt: integer('created_at', { mode: 'timestamp_ms' })
      .notNull()
      .$defaultFn(() => new Date()),
    expiresAt: integer('expires_at', { mode: 'timestamp_ms' }).notNull(),
    revokedAt: integer('revoked_at', { mode: 'timestamp_ms' }),
  },
  (table) => [
    index('invite_link_creator_id_idx').on(table.creatorId),
    index('invite_link_expires_at_idx').on(table.expiresAt),
  ]
)

/** The pending invitations a link sent: sqlite-core mirror. */
export const inviteLinkInvitations = authTable('invite_link_invitation', {
  userId: text('user_id')
    .primaryKey()
    .references(() => users.id, { onDelete: 'cascade' }),
  linkId: text('link_id')
    .notNull()
    .references(() => inviteLinks.id, { onDelete: 'cascade' }),
  createdAt: integer('created_at', { mode: 'timestamp_ms' })
    .notNull()
    .$defaultFn(() => new Date()),
})
