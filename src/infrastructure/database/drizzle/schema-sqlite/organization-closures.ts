/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { integer, text } from 'drizzle-orm/sqlite-core'
import { systemTable } from './table-helpers'

/**
 * The closing state of a customer organisation — sqlite-core mirror of
 * `schema/organization-closures.ts`, physical table `system_organization_closures`.
 */
export const organizationClosures = systemTable('organization_closures', {
  organizationId: text('organization_id').primaryKey(),
  closedAt: integer('closed_at', { mode: 'timestamp_ms' }).notNull(),
  openedAt: integer('opened_at', { mode: 'timestamp_ms' }),
  erasedAt: integer('erased_at', { mode: 'timestamp_ms' }),
})
