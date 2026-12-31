/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { text, timestamp, unique } from 'drizzle-orm/pg-core'
import { systemSchema } from './migration-audit'

/**
 * Browser Sessions Table
 *
 * The cookie jar of each named browser session (`browser/run` `session`), kept
 * between runs so a run starts signed in when the last one left it signed in.
 *
 * `jar` is SEALED: the repository encrypts it with the instance's token key
 * (`infrastructure/crypto/token-encrypt.ts`) before it is written, so no
 * cookie value can be read from the database. Named app-wide — two automations
 * naming the same session share it — and written only by a run that succeeded.
 *
 * In an app serving customer organisations a name is kept once for each of them,
 * and once more, naming none, for the operator's runs: those serving them all, and
 * those staff, a schedule or a webhook checking a secret start in none. Any other
 * run of no organisation keeps nothing.
 */
export const browserSessions = systemSchema.table(
  'browser_sessions',
  {
    name: text('name').notNull(),
    jar: text('jar').notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date()),
    organizationId: text('organization_id'),
  },
  (table) => [
    // One jar per name in each organisation; NULLS NOT DISTINCT keeps rows of no organisation unique too.
    unique('browser_sessions_name_organization_unique')
      .on(table.name, table.organizationId)
      .nullsNotDistinct(),
  ]
)

export type BrowserSessionRow = typeof browserSessions.$inferSelect
