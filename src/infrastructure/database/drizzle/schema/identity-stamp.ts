/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { bigint, integer } from 'drizzle-orm/pg-core'
import { systemSchema } from './migration-audit'

/**
 * The identity stamp: ONE row (`id = 1`) holding a counter the database itself
 * moves on every write to the tables a reader's access is judged from (her
 * account, her groups and their members, her assignments, her place in a
 * customer organisation and whether it is closed) and on every deleted session.
 * The triggers live in the migration that creates this table and in the one that
 * creates `organization_closures`; Drizzle cannot express them.
 *
 * A counter ROW, never a sequence: an updated row becomes visible to other
 * readers in the same commit as the write that moved it, so a reader can never
 * see the new stamp beside the old access. A sequence moves before its
 * transaction commits, and a remembered answer would be filed under a stamp it
 * was not computed for.
 */
export const identityStamp = systemSchema.table('identity_stamp', {
  id: integer('id').primaryKey(),
  value: bigint('value', { mode: 'number' }).notNull().default(0),
})
