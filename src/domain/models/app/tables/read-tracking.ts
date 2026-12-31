/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Schema } from 'effect'

/**
 * The name a reader's own state goes by among a row's `fields`, on a table
 * declaring `readTracking`. A declared field may not take it.
 */
export const READ_TRACKING_VALUE_NAME = 'unread'

/**
 * Whether each record of this table is read or unread, per signed-in reader:
 * an inbox of submissions, of requests, of applications.
 *
 * A record is unread to a person until she marks it read, and stays read
 * until she marks it unread again: a later update to the record does not
 * reopen it, and a record she created starts unread like any other. Her
 * position lives in the engine's own read-state store, one entry per reader
 * and record, the same store a relationship's `readState` keeps its read
 * positions in; nothing is written on the record itself.
 *
 * For a signed-in reader, every row the records list, a view's records and the
 * single-record read answer her carries a read-only `unread` value, `true` or
 * `false`, beside its stored fields. A reader without an account carries none. No answer ever
 * carries another person's state, or how many people read a record.
 *
 * `POST /api/tables/<table>/records/<id>/read` marks the record read for her,
 * `DELETE` on the same address marks it unread; a record she may not read
 * answers `404`, as one that does not exist. A record panel opened on a row
 * marks it read, and a grid draws the rows she has not read as unread.
 *
 * Distinct from a relationship's `readState`, which counts the unread
 * CHILDREN of a parent (the messages of a channel). A table may declare both:
 * its rows then carry both values, and one mark moves both.
 *
 * @example
 * ```typescript
 * // Form answers land here; each staff member works through her own unread ones.
 * { name: 'applications', readTracking: true, fields: [...] }
 * ```
 */
export const TableReadTrackingSchema = Schema.Boolean.annotate({
  title: 'Read tracking',
  description:
    'Whether each record of this table is read or unread per signed-in reader, like an inbox. `true` gives every row the records list, a view’s records and the single-record read answer a signed-in reader a read-only `unread` value (true until she marks the record read, false after), makes `POST /api/tables/<table>/records/<id>/read` mark it read and `DELETE` on the same address mark it unread, makes a record panel opened on a row mark it read, and draws the unread rows of a grid as unread. Each reader sees only her own state; a visitor without an account carries none.',
  defaultNote: '`false`: records carry no read state',
})

/** @public */
export type TableReadTracking = Schema.Schema.Type<typeof TableReadTrackingSchema>
