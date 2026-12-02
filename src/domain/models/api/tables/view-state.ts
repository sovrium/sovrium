/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Schema } from 'effect'
import { looseIsoDateTime } from '@/domain/kernel/config-parsing/formats'
import { optionalField } from '@/domain/kernel/config-parsing/optional-field'

/**
 * Wire contracts of a reader's kept grid arrangement.
 *
 * A signed-in reader's arrangement of one grid (its columns shown, their order
 * and widths, its row height, grouping, sort and page size) is kept for her and
 * restored on her next visit. Filters and the search term are never part of it.
 *
 * ## Routes
 *
 * - `GET /api/view-state/{key}` answers the caller's kept arrangement, or `404`
 *   when she keeps none for that key.
 * - `PUT /api/view-state/{key}` stores it, replacing the one kept before.
 * - `DELETE /api/view-state/{key}` forgets it (the grid's Reset view).
 *
 * `{key}` is `<page path>#<grid id>`, sent as one URL-encoded path segment. The
 * page path is the page's declared `path`; the grid id is the grid's `id`, or,
 * for a grid without one, its binding and rank (`<table>@1`). A key that names
 * no grid of the app on a page the caller may open answers `404`, and so does a
 * key the caller keeps nothing for. The key carries no user: a caller only ever
 * reads and writes her own arrangement.
 *
 * ## What the kept shape allows
 *
 * The shape is strict: any other member, a wrong type or a value out of bounds
 * is refused with `400`, and a request body over {@link VIEW_STATE_MAX_BYTES}
 * with `413`, before it is read. Field names are not checked against the grid
 * when stored: when the page is next drawn, a member naming a field the grid no
 * longer draws, or one the reader may not read, is dropped without an error.
 */

/** The largest request body a `PUT` accepts, in bytes (16 KiB). @public */
export const VIEW_STATE_MAX_BYTES = 16_384

/** The longest key, in characters. @public */
export const VIEW_STATE_MAX_KEY_LENGTH = 512

/** The most columns an order names. @public */
export const VIEW_STATE_MAX_COLUMNS = 200

/** The most sort levels kept. @public */
export const VIEW_STATE_MAX_SORTS = 10

/** The narrowest and widest column width kept, in pixels. @public */
export const VIEW_STATE_MIN_WIDTH = 40
/** @public */
export const VIEW_STATE_MAX_WIDTH = 2000

/** The largest page size kept: the records API's page. @public */
export const VIEW_STATE_MAX_PAGE_SIZE = 100

/** A field name, as a grid names its columns. */
const fieldNameSchema = Schema.String.annotate({
  description: 'Name of a field the grid draws as a column',
}).check(Schema.isMinLength(1), Schema.isMaxLength(128))

/** One sort level, as a header click sets it. */
export const viewStateSortSchema = Schema.Struct({
  field: fieldNameSchema,
  direction: Schema.Literals(['asc', 'desc']).annotate({
    description: 'Ascending or descending',
  }),
}).annotate({ strictKeys: true, title: 'sovrium:strict-keys', identifier: 'ViewStateSort' })

/**
 * The arrangement kept for one reader and one grid. Every member is optional:
 * what it leaves out is the author's.
 */
export const viewStateSchema = Schema.Struct({
  columnOrder: optionalField(
    Schema.Array(fieldNameSchema)
      .annotate({ description: 'The columns, in the order the reader left them' })
      .check(Schema.isMaxLength(VIEW_STATE_MAX_COLUMNS))
  ),
  columnVisibility: optionalField(
    Schema.Record(fieldNameSchema, Schema.Boolean).annotate({
      description: 'Per field, whether its column is shown (`true`) or hidden (`false`)',
    })
  ),
  columnSizing: optionalField(
    Schema.Record(
      fieldNameSchema,
      Schema.Int.annotate({ description: 'Width of the column, in pixels' }).check(
        Schema.isGreaterThanOrEqualTo(VIEW_STATE_MIN_WIDTH),
        Schema.isLessThanOrEqualTo(VIEW_STATE_MAX_WIDTH)
      )
    ).annotate({ description: 'Per field, the width the reader gave its column' })
  ),
  rowHeight: optionalField(
    Schema.Literals(['short', 'medium', 'tall', 'extra-tall']).annotate({
      description: 'The row height the reader picked',
    })
  ),
  groupBy: optionalField(
    Schema.NullOr(fieldNameSchema).annotate({
      description: 'The field the rows are grouped by, or `null` for no grouping',
    })
  ),
  sort: optionalField(
    Schema.Array(viewStateSortSchema)
      .annotate({ description: 'The sort levels, most significant first' })
      .check(Schema.isMaxLength(VIEW_STATE_MAX_SORTS))
  ),
  pageSize: optionalField(
    Schema.Int.annotate({ description: 'Rows per page' }).check(
      Schema.isGreaterThanOrEqualTo(1),
      Schema.isLessThanOrEqualTo(VIEW_STATE_MAX_PAGE_SIZE)
    )
  ),
}).annotate({ strictKeys: true, title: 'sovrium:strict-keys', identifier: 'ViewState' })

export type ViewState = typeof viewStateSchema.Type

/** The body of `PUT /api/view-state/{key}`. */
export const viewStatePutRequestSchema = Schema.Struct({
  state: viewStateSchema,
}).annotate({
  strictKeys: true,
  title: 'sovrium:strict-keys',
  identifier: 'ViewStatePutRequest',
})

export type ViewStatePutRequest = typeof viewStatePutRequestSchema.Type

/** What `GET` and `PUT /api/view-state/{key}` answer. */
export const viewStateResponseSchema = Schema.Struct({
  key: Schema.String.annotate({ description: 'The key: `<page path>#<grid id>`' }),
  state: viewStateSchema,
  updatedAt: looseIsoDateTime({ description: 'ISO 8601 timestamp of the last store' }),
}).annotate({ identifier: 'ViewStateResponse' })

export type ViewStateResponse = typeof viewStateResponseSchema.Type
