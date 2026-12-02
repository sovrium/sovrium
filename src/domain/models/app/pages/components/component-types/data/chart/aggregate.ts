/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Schema } from 'effect'
import {
  AggregateDistinctEmptyFunctionSchema,
  AggregateFunctionSchema,
  AggregatePercentileFunctionSchema,
} from '../../../shared-schemas'

/**
 * Aggregate function for chart data summarization.
 *
 * The shared `AggregateFunctionSchema` (count, sum, avg, min, max) widened with
 * the five percentiles a chart reads from the aggregate read — a p95 per route
 * is a performance chart's question — and with the two value counts
 * (`countDistinct`, `countEmpty`), a column-statistics panel's questions. A
 * table footer shares the five functions and neither addition, which is why
 * they are added here.
 */
export const ChartAggregateFunctionSchema = Schema.Union([
  AggregateFunctionSchema,
  AggregatePercentileFunctionSchema,
  AggregateDistinctEmptyFunctionSchema,
]).annotate({
  title: 'Chart Aggregate Function',
  description:
    'Aggregate function applied to the Y-axis field: count, sum, avg, min, max, a percentile (p50, p75, p90, p95, p99) interpolated between the two nearest values, countDistinct (the different values of the field) or countEmpty (the records where the field is empty)',
})

/**
 * Date grouping interval for aggregate queries.
 *
 * `minute` and `hour` bucket a datetime field by UTC minute or hour, keyed by
 * the bucket's first instant; the calendar intervals bucket by UTC day and
 * up. A chart keeps the aggregate read's 500-group cap, so a minute series is
 * read over a bounded window.
 */
export const ChartDateIntervalSchema = Schema.Literals([
  'minute',
  'hour',
  'day',
  'week',
  'month',
  'quarter',
  'year',
]).annotate({
  title: 'Date Interval',
  description:
    'Time interval for date-based grouping: minute or hour (a datetime field only, in UTC), day, week, month, quarter or year',
})

/**
 * Order in which an aggregated chart draws its categories.
 *
 * `option` follows the declared option order of a `single-select` or `status`
 * grouping field — a pipeline reads Prospect, Qualified, Proposal, Won, Lost
 * rather than alphabetically. `label` sorts the category names as displayed
 * (an option's label, else its value); `value-asc` and `value-desc` sort by the
 * aggregated value. The effective default is `option` when the grouping field
 * declares options, otherwise `value-desc` for a pie or donut and `label` for
 * every other chart, so the default lives in the renderer rather than on this
 * node.
 */
export const ChartAggregateOrderSchema = Schema.Literals([
  'option',
  'label',
  'value-asc',
  'value-desc',
]).annotate({
  title: 'Category Order',
  description:
    "Order of the chart's categories: `option` follows the grouping field's declared options (the default for a single-select or status field), `label` sorts the category names as displayed (the default otherwise, except a pie or donut), `value-asc` and `value-desc` sort by the aggregated value (`value-desc` is a pie or donut's default).",
})

/**
 * Ranges of a fixed width, aligned on multiples of the width from zero.
 */
const ChartAggregateBinWidthSchema = Schema.Struct({
  width: Schema.Finite.pipe(
    Schema.annotate({
      description:
        'The width of every range: 50 gives 0–50, 50–100 and so on, each range holding the values from its lower bound up to, not including, its upper bound',
      examples: [50, 0.5],
    }),
    Schema.check(Schema.isGreaterThan(0))
  ),
}).annotate({
  title: 'Bins by Width',
  description: 'Cut the field into ranges of this width, aligned on multiples of it from zero',
})

/**
 * A fixed number of equal ranges spanning the smallest to the largest value.
 */
const ChartAggregateBinCountSchema = Schema.Struct({
  count: Schema.Finite.pipe(
    Schema.annotate({
      description:
        'How many equal ranges to cut the span from the smallest to the largest value into, the largest value counted in the last one: a whole number from 1 to 100',
      examples: [10, 20],
    }),
    Schema.check(Schema.isInt(), Schema.isBetween({ minimum: 1, maximum: 100 }))
  ),
}).annotate({
  title: 'Bins by Count',
  description: 'Cut the span of the field into this many equal ranges',
})

/**
 * How a number `groupBy` field is cut into ranges — the bars of a histogram.
 *
 * Exactly one of `width` or `count`. The aggregate read cuts the field in the
 * database and answers every range from the smallest to the largest value,
 * an empty range at zero; records without a value are not drawn.
 */
const ChartAggregateBinsSchema = Schema.Union([
  ChartAggregateBinWidthSchema,
  ChartAggregateBinCountSchema,
]).annotate({
  title: 'Chart Aggregate Bins',
  description:
    'Group a number field by ranges instead of by value, the bars of a histogram: { width: 50 } for ranges aligned on multiples of 50, or { count: 10 } for ten equal ranges from the smallest to the largest value. Every range between them is drawn, empty ones at zero. Not combined with interval, fillEmpty, limit or order.',
})

/**
 * Aggregate configuration for summarized chart data.
 */
export const ChartAggregateSchema = Schema.Struct({
  /** Aggregate function to apply */
  function: ChartAggregateFunctionSchema,
  /** Field to aggregate (not required for count) */
  field: Schema.optional(
    Schema.String.annotate({ description: 'Field to aggregate (omit for count)' })
  ),
  /** Field to group records by */
  groupBy: Schema.String.annotate({
    description: 'Field to group records by on the X-axis',
  }),
  /**
   * How many categories are drawn before the rest are folded into one. A
   * donut of fourteen slivers or a bar chart of forty rows says less than its
   * five largest parts and "Other": the `limit` largest categories keep their
   * place, and the rest are summed (or counted) into a single category drawn
   * last and named by `otherLabel`. Omitted, every category is drawn.
   */
  limit: Schema.optional(
    Schema.Finite.pipe(
      Schema.annotate({
        description:
          'Draw at most this many categories, folding the rest into one category named by otherLabel. Omitted, every category is drawn.',
        examples: [5, 8],
      }),
      Schema.check(Schema.isInt(), Schema.isGreaterThan(0))
    )
  ),
  otherLabel: Schema.optional(
    Schema.String.annotate({
      description:
        'Name of the category the folded remainder is drawn under (default: "Other"). Inert without limit. Supports $t: references.',
      examples: ['Other', 'Autres'],
    })
  ),
  /** Date grouping interval (when groupBy is a date field) */
  interval: Schema.optional(ChartDateIntervalSchema),
  /** Number ranges (when groupBy is a number field): the bars of a histogram */
  bins: Schema.optional(ChartAggregateBinsSchema),
  /**
   * Draw every bucket of the window, not only the buckets holding a record.
   *
   * With an `interval`, an empty hour is an empty slot rather than a missing
   * one, so a reader sees WHEN a burst happened. The window is the data
   * source's filter on the grouping field when it is a relative range
   * (`$now-24h` gives the 24 hours up to the current one), else the span from
   * the first to the last bucket holding data. Empty buckets are drawn at 0,
   * and their tooltip says 0. The aggregate read's 500-bucket ceiling still
   * holds: a window that would need more is refused when the config is read.
   */
  fillEmpty: Schema.optional(
    Schema.Boolean.annotate({
      description:
        'With an interval, draws every bucket of the window at 0 where no record falls, so an empty hour is an empty slot. The window is the filter on the grouping field when it is a relative range ($now-24h → 24 hourly buckets up to the current hour), else the first to the last bucket holding data. A window needing more than 500 buckets is refused when the config is read.',
      defaultNote: 'false',
    })
  ),
  /** Category order (defaults by grouping field type) */
  order: Schema.optional(ChartAggregateOrderSchema),
  /**
   * The colour of the aggregated series. An aggregate chart declares no
   * `series[]`, so this is where its one series takes the colour a
   * `series[].color` would carry: a theme colour role (`primary`, `success`)
   * or a hex value. Omitted, the chart uses the first colour of its palette.
   */
  color: Schema.optional(
    Schema.String.annotate({
      description:
        'Colour of the aggregated series: a theme colour role (e.g. primary) or a hex value. Defaults to the first palette colour.',
      examples: ['primary', '#3b82f6'],
    })
  ),
}).annotate({
  title: 'Chart Aggregate',
  description: 'Aggregate function and grouping configuration for summarized chart data',
})

/** @public */
export type ChartAggregateFunction = Schema.Schema.Type<typeof ChartAggregateFunctionSchema>
/** @public */
export type ChartDateInterval = Schema.Schema.Type<typeof ChartDateIntervalSchema>
/** @public */
export type ChartAggregateOrder = Schema.Schema.Type<typeof ChartAggregateOrderSchema>
/** @public */
export type ChartAggregateBins = Schema.Schema.Type<typeof ChartAggregateBinsSchema>
/** @public */
export type ChartAggregate = Schema.Schema.Type<typeof ChartAggregateSchema>
