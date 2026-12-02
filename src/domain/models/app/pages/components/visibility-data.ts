/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Schema } from 'effect'
import { DataFilterSchema } from './data-source'

/**
 * DATA visibility: the component renders only while some record of a table
 * matches a filter — or, with `exists: false`, only while none does.
 *
 * ─── THE WORLD NO OTHER GATE READS ─────────────────────────────────────────
 *
 * `record` reads the row a component is bound to, `item` the element of a
 * repeat, `query` the URL, `condition` the session. None reads ANOTHER table:
 * "Ask for a seat" while the settings row still has seats left, "Finish your
 * profile" until the reader has a profile row. Without this key the only
 * spelling is a one-row `list` whose template is the component, which draws a
 * list landmark around a button and reads every field of the row to show none.
 *
 * ─── THE QUESTION IS ASKED AS THE READER ───────────────────────────────────
 *
 * Whether a matching record exists is itself information about the table. So
 * the answer is the one the READER would get by listing that table with that
 * filter: her table permission, her row rules and her field permissions all
 * apply, exactly as on any read of hers. A record she may not read is never
 * counted, so a gate can never tell her a hidden row exists.
 *
 * ─── IT FAILS CLOSED, IN BOTH POLARITIES ───────────────────────────────────
 *
 * When the reader may not ask the question at all — the table is closed to
 * her, the filter names a field she may not read, a `$currentUser` value is
 * asked of a visitor — or the read fails, the component is ABSENT, whether
 * `exists` is true or false. Rendering the `exists: false` half there would
 * read "no record matches" into "you may not know": the two must never be told
 * apart from the page.
 *
 * ─── EXCLUDED, NOT HIDDEN ──────────────────────────────────────────────────
 *
 * Like every gate beside it, an unmet gate removes the component and its
 * subtree from the HTML; it is never a CSS hide. It is evaluated on the
 * server, per request, so `$currentUser.*`, `$param.*` and the relative date
 * tokens (`$today`, `$now`, and their offsets) resolve as they do in a
 * `dataSource.filter`.
 *
 * @example
 * ```yaml
 * # The seat request, only while seats are left
 * - type: button
 *   content: Ask for a seat
 *   props: { href: /apply }
 *   visibility:
 *     data:
 *       table: settings
 *       filter: [{ field: seats_left, operator: gt, value: 0 }]
 *
 * # The paid alternative, once none are
 * - type: button
 *   content: Join (paid)
 *   props: { href: /pay }
 *   visibility:
 *     data:
 *       table: settings
 *       filter: [{ field: seats_left, operator: gt, value: 0 }]
 *       exists: false
 * ```
 */
export const DataVisibilitySchema = Schema.Struct({
  /** The table whose records the gate asks about */
  table: Schema.String.pipe(
    Schema.annotate({
      description:
        'The table whose records the gate asks about, read with the reader’s own permissions.',
      examples: ['settings', 'profiles'],
    }),
    Schema.check(Schema.isMinLength(1))
  ),
  /** The records that count, ANDed; every record of the table when omitted */
  filter: Schema.optional(
    Schema.Array(DataFilterSchema).pipe(
      Schema.annotate({
        description:
          'Conditions a record must meet to count, joined with AND and written as a `dataSource.filter`. Omitted, every record the reader may read counts.',
        examples: [[{ field: 'seats_left', operator: 'gt', value: 0 }]],
      }),
      Schema.check(Schema.isMinLength(1))
    )
  ),
  /** Render while a record matches (true), or while none does (false) */
  exists: Schema.optional(
    Schema.Boolean.annotate({
      description:
        '`true` renders the component while a record the reader may read matches; `false` renders it while none does.',
      defaultNote: 'true',
    })
  ),
}).annotate({
  title: 'Data Visibility',
  description:
    'Renders the component only while a record of another table matches, or with `exists: false` while none does. Asked as the reader, on the server.',
})

/** @public */
export type DataVisibility = Schema.Schema.Type<typeof DataVisibilitySchema>
