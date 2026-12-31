/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { index, integer, jsonb, text, timestamp } from 'drizzle-orm/pg-core'
import { authSchema, users } from '../../../auth/better-auth/schema-tables'

/**
 * Open invite links (`auth.inviteLinks`): a link a creator made, granting
 * `role` until `expires_at`, its revocation (`revoked_at`), or `max_uses`
 * accounts. The secret its address carries is stored only as a keyed hash
 * (`secret_hash`, unique): no row holds the secret. `uses` counts the
 * accounts made through it, raised by compare-and-set at acceptance.
 * `allowed_email_domains` narrows the addresses it invites. A link expired or
 * revoked is deleted 30 days later, and with its creator (the cascade).
 */
export const inviteLinks = authSchema.table(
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
    allowedEmailDomains: jsonb('allowed_email_domains').$type<readonly string[]>(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    revokedAt: timestamp('revoked_at', { withTimezone: true }),
  },
  (table) => [
    index('invite_link_creator_id_idx').on(table.creatorId),
    index('invite_link_expires_at_idx').on(table.expiresAt),
  ]
)

/**
 * The pending invitations a link sent: the invited account, and the link it
 * came from, so the acceptance judges that link again and counts its use.
 * Deleted at acceptance, with the account, or with the link (30 days after it
 * died, when every invitation it sent is already refused at acceptance).
 */
export const inviteLinkInvitations = authSchema.table('invite_link_invitation', {
  userId: text('user_id')
    .primaryKey()
    .references(() => users.id, { onDelete: 'cascade' }),
  linkId: text('link_id')
    .notNull()
    .references(() => inviteLinks.id, { onDelete: 'cascade' }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
})
