/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Schema } from 'effect'
import { optionalField } from '@/domain/kernel/config-parsing/optional-field'

/**
 * `GET /api/search/records?q=&tables=` — one query asked of several tables, the
 * answer grouped by table. It answers a `search-input` declared with
 * `scope: records`.
 *
 * Each group is what that table's own records search (`?q=` on the records
 * endpoint) answers this reader: the same matching, the same table, field and
 * row read rules, a window of the first rows and the true count of matches she
 * may read. A table she may not read, a table that does not exist, and a table
 * where nothing she may read matches all answer alike: no group.
 */

/** How many records a group lists: the engine's window, beside the group's true total. */
export const RECORD_SEARCH_GROUP_WINDOW = 5

/** The most table names one request may carry; more is refused with `400`. */
export const RECORD_SEARCH_MAX_TABLES = 10

/** One record that matched, as a reader is shown it. */
export const recordSearchHitSchema = Schema.Struct({
  id: Schema.String.annotate({ description: 'The record id' }),
  title: Schema.String.annotate({
    description: "The record's title, built from the fields this reader may read",
  }),
  href: optionalField(
    Schema.String.annotate({
      description:
        "The address of the record's page; absent when the app declares no page for one record of this table",
    })
  ),
})

/** One table's matches: its first rows and how many there are in all. */
export const recordSearchGroupSchema = Schema.Struct({
  table: Schema.String.annotate({ description: 'The table the group answers for, by name' }),
  total: Schema.Int.annotate({
    description: 'How many records of this table match and may be read by this reader, in all',
  }),
  records: Schema.Array(recordSearchHitSchema).annotate({
    description: `The first matching records, at most ${RECORD_SEARCH_GROUP_WINDOW}, in the order the table's own search lists them`,
  }),
})

/** Response schema for `GET /api/search/records`. */
export const recordSearchResponseSchema = Schema.Struct({
  query: Schema.String.annotate({ description: 'The query the answer is for, trimmed' }),
  groups: Schema.Array(recordSearchGroupSchema).annotate({
    description:
      'One group per asked table holding a match this reader may read, in the order the tables were asked; empty when nothing matches or the query is shorter than two characters',
  }),
})

export type RecordSearchHit = Schema.Schema.Type<typeof recordSearchHitSchema>
export type RecordSearchGroup = Schema.Schema.Type<typeof recordSearchGroupSchema>
export type RecordSearchResponse = Schema.Schema.Type<typeof recordSearchResponseSchema>
