/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { index, text, timestamp, uniqueIndex } from 'drizzle-orm/pg-core'
import { systemSchema } from './migration-audit'

/**
 * `system.sample_records` — one note per record and per account a seed run
 * created, so `sovrium seed --remove` takes out exactly those and nothing a
 * person wrote.
 *
 * A record of a file that says `sample: false` is noted too, as a setting of
 * the app: it is no sample, and never counts as one. The note only says that
 * its many-to-many links to the samples were the seed's, and keep none of them.
 *
 * A record's note is written in the transaction that creates the record, and
 * goes with it wherever the seed or a reset deletes it. A note naming a record
 * that no longer exists counts for nothing. An account's note is written just
 * before the account is, under its address, and takes its id once it exists:
 * a run stopped between the two leaves a note the removal still finds the
 * account by.
 *
 * Nobody reads it but that command: no page, API or export publishes it.
 */
export const sampleRecords = systemSchema.table(
  'sample_records',
  {
    /** `record` for a sample, `setting` for a record of a `sample: false` file, or `account`. */
    kind: text('kind').notNull(),

    /** The table the record is in, as the config names it; empty for an account. */
    tableName: text('table_name').notNull().default(''),

    /** The record's id, or the account's; the account's address until its id is known. */
    recordId: text('record_id').notNull(),

    /** The lower-cased address an account was created with; empty for a record. */
    email: text('email'),

    /** The customer organisation the run seeded, in an app serving several. */
    organizationId: text('organization_id'),

    /** When the run last wrote it: a record written later was changed by somebody. */
    notedAt: timestamp('noted_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex('sample_records_entry_unique').on(table.kind, table.tableName, table.recordId),
    index('sample_records_organization_idx').on(table.organizationId),
  ]
)
