/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

// The wallet addresses of the accounts wallet sign-in made or signs in
// (`plugins/wallet.ts`). One row per address: an Ethereum address in lower
// case, a Solana address in base58, unique per chain, deleted with its account
// (`ON DELETE CASCADE`, and explicitly by the erasure). The table always
// exists: migrations are not conditional on an app's config.

import { bigint, index, text, timestamp, uniqueIndex } from 'drizzle-orm/pg-core'
import { authSchema, users } from './schema-tables'

export const walletAddresses = authSchema.table(
  'wallet_address',
  {
    id: text('id').primaryKey(),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    chain: text('chain').notNull(),
    address: text('address').notNull(),
    chainId: bigint('chain_id', { mode: 'number' }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex('walletAddress_chain_address_idx').on(table.chain, table.address),
    index('walletAddress_userId_idx').on(table.userId),
  ]
)
