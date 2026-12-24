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
 * restored on her next visit. The applied conditions of a filter bar are kept
 * the same way, under the bar's own key, in the `filter` member. A grid's own
 * filters and the search term are never part of it.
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
 * for a grid without one, its binding and rank (`<table>@1`). A filter bar's key
 * is `<page path>#<bar id>`, the bar id being its `id`, else
 * `filter-bar:<channel>`, and its kept state holds `filter` alone: a grid
 * member under a bar's key, or `filter` under a grid's, is refused with `400`. A key that names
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

/** The most conditions a filter bar holds, in its rows and in a kept state. @public */
export const VIEW_STATE_MAX_CONDITIONS = 20

/** The longest value one kept filter condition holds, in characters. @public */
export const VIEW_STATE_MAX_CONDITION_VALUE = 500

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

/** One applied condition of a filter bar, in the bar's own vocabulary. */
export const viewStateFilterConditionSchema = Schema.Struct({
  field: Schema.String.annotate({
    description: 'Name of a field the bar offers',
  }).check(Schema.isMinLength(1), Schema.isMaxLength(128)),
  operator: Schema.Literals([
    'eq',
    'neq',
    'contains',
    'startsWith',
    'gt',
    'lt',
    'gte',
    'lte',
    'in',
    'between',
    'within',
  ]).annotate({ description: 'Operator, from the closed list the bar offers' }),
  value: Schema.String.annotate({
    description:
      'Value compared with, as the bar holds it: a comma-separated list for `in` and `between`, a window name for `within`',
  }).check(Schema.isMaxLength(VIEW_STATE_MAX_CONDITION_VALUE)),
}).annotate({
  strictKeys: true,
  title: 'sovrium:strict-keys',
  identifier: 'ViewStateFilterCondition',
})

/** A filter bar's applied set: an emptied set is kept as empty. */
export const viewStateFilterSchema = Schema.Struct({
  combinator: Schema.Literals(['and', 'or']).annotate({
    description: 'How the conditions combine',
  }),
  conditions: Schema.Array(viewStateFilterConditionSchema)
    .annotate({ description: 'The applied conditions, in row order' })
    .check(Schema.isMaxLength(VIEW_STATE_MAX_CONDITIONS)),
}).annotate({ strictKeys: true, title: 'sovrium:strict-keys', identifier: 'ViewStateFilter' })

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
  filter: optionalField(viewStateFilterSchema),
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
