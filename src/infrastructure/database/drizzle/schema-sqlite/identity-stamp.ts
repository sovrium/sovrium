/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { integer } from 'drizzle-orm/sqlite-core'
import { systemTable } from './table-helpers'

/** The identity stamp — sqlite-core mirror of `schema/identity-stamp.ts`. */
export const identityStamp = systemTable('identity_stamp', {
  id: integer('id').primaryKey(),
  value: integer('value').notNull().default(0),
})
