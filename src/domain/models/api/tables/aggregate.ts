/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Wire contract of the aggregate sub-resource — `GET /api/tables/:tableId/aggregate`.
 *
 * Its query takes the list endpoint's `filter` and `aggregate` grammar (so it
 * reuses that file's `queryString`), and its groups are the list response's
 * groups (so it reuses `aggregationsSchema` and `recordGroupSchema`): one
 * shape per concept across the two reads.
 */

import { Schema } from 'effect'
import { optionalField } from '@/domain/kernel/config-parsing/optional-field'
import { queryString } from './params'
import { aggregateRatioSchema, aggregationsSchema, recordGroupSchema } from './tables'

/**
 * Aggregate read query parameters — `GET /api/tables/:tableId/aggregate`.
 *
 * `filter`, `q` and `aggregate` take exactly the grammar the list endpoint
 * takes, so a KPI moves from a list read to an aggregate read without
 * re-spelling its binding. `view` computes the figures over one view of the
 * table, under that view's read grant. There is no `page`, `limit`, `sort` or `fields`: the read returns
 * figures, never rows.
 */
export const aggregateRecordsQuerySchema = Schema.Struct({
  filter: queryString('Filter expression, in the grammar the list endpoint takes'),
  q: queryString(
    'Search term, matched as the list endpoint matches it: across the text fields the caller may read, combined with the filter. Blank means no search'
  ),
  aggregate: queryString(
    'Aggregations to compute over every matching record, in the grammar the list endpoint takes (`amount:sum,amount:avg` or the JSON form). The functions are count, sum, avg, min, max, the percentiles p50, p75, p90, p95 and p99 (`duration_ms:p95`), each interpolated between the two nearest values, countDistinct (the different non-empty values of a field, `customer:countDistinct`) and countEmpty (the records where a field is empty, `coupon:countEmpty`). Omitted, the read answers the count alone'
  ),
  groupBy: queryString(
    'A field to group the matching records by. Permission-checked like the list endpoint: a field the caller may not read answers 404'
  ),
  interval: optionalField(
    Schema.Literals(['minute', 'hour', 'day', 'week', 'month', 'quarter', 'year']).annotate({
      description:
        'With a date or datetime groupBy field, groups by UTC bucket instead of by exact value. A calendar bucket (day to year) is named by its first day as an ISO date; minute and hour take a datetime field only, and name each group by its first instant as an ISO timestamp',
    })
  ),
  binWidth: queryString(
    'With a number groupBy field, groups by ranges of this width instead of by value: ranges aligned on multiples of the width from zero, each holding the values from its lower bound up to, not including, its upper bound, and each group named by its lower bound. Every range from the smallest to the largest value is answered, an empty one with count 0; records without a value form the group without a name. A number above 0; not sent with binCount or interval'
  ),
  binCount: queryString(
    'With a number groupBy field, cuts the span from the smallest to the largest value into this many equal ranges, the largest value in the last one, each group named by its lower bound; a whole number from 1 to 100. Not sent with binWidth or interval'
  ),
  view: queryString(
    "A view of the table to compute the figures over: its filters apply before `filter` and `q`, and the read is judged by the view's own read grant, so it answers exactly the callers the view's records answer, a visitor included for a public view. A field the view does not show answers 404 to a caller who reads the table only through the view; a view the caller may not read, or that does not exist, answers as the view's records do"
  ),
  includeDeleted: queryString('Set to "true" to include soft-deleted records'),
  numerator: queryString(
    'With denominator, asks for a ratio: a filter expression, in the grammar the list endpoint takes, that a record matching `filter` must also meet to be counted above the line. Sent without denominator, the read answers 400'
  ),
  denominator: queryString(
    'With numerator, asks for a ratio: a filter expression, in the grammar the list endpoint takes, that a record matching `filter` must also meet to be counted below the line. Sent without numerator, the read answers 400'
  ),
})

/**
 * The most groups one aggregate read answers.
 *
 * A grouping that would produce more is refused with a `400` rather than cut
 * short: a chart silently missing its 501st category reads as a true chart,
 * and a cap the caller cannot see is a wrong answer, not a bounded one.
 */
export const MAX_AGGREGATE_GROUPS = 500

/**
 * Aggregate read response — `GET /api/tables/:tableId/aggregate`.
 *
 * The figure a KPI or a chart draws, computed by the database over EVERY row
 * the filter matches, and nothing else: no `records`, no `pagination`. A KPI
 * that summed the first page of a list would be wrong past that page and spend a
 * whole records read on one number; this read costs a bounded number of
 * statements whatever the table holds.
 *
 * `aggregations` is always present — with no `aggregate` parameter it carries
 * `count` alone. `groups` is present exactly when `groupBy` was sent: one entry
 * per group, or per interval bucket when `interval` was sent (named by the
 * bucket's first day as an ISO date, or by its first instant for `hour` and
 * `minute`), at most {@link MAX_AGGREGATE_GROUPS}: a minute series is read
 * over a bounded window, never cut short.
 * `ratio` is present exactly when `numerator` and `denominator` were sent;
 * `bins` exactly when `binWidth` or `binCount` was sent, the 500 groups then
 * counting every range plus the group of records without a value.
 */
/**
 * The ranges a binned read answered — `binWidth` or `binCount`.
 *
 * Every group of a binned read is named by its lower bound; this says where
 * the first range starts and how wide each is, so a chart can label a range
 * without knowing how the read cut it. Over no values there is no range:
 * `start` is `null`, and so is `width` when it was not given.
 */
const aggregateBinsSchema = Schema.Struct({
  start: Schema.Union([Schema.Finite, Schema.Null]).annotate({
    description: 'Lower bound of the first range; null over no values',
  }),
  width: Schema.Union([Schema.Finite, Schema.Null]).annotate({
    description:
      'Width of every range (0 when every value is equal); null over no values with binCount',
  }),
  count: Schema.Finite.annotate({
    description: 'Number of ranges answered, empty ones included',
  }),
}).annotate({ description: 'The ranges of a binned read' })

export const aggregateRecordsResponseSchema = Schema.Struct({
  aggregations: aggregationsSchema,
  bins: optionalField(aggregateBinsSchema),
  ratio: optionalField(aggregateRatioSchema),
  groups: optionalField(
    Schema.Array(recordGroupSchema).annotate({
      description: `One entry per group when groupBy is provided, at most ${String(MAX_AGGREGATE_GROUPS)}`,
    })
  ),
})
