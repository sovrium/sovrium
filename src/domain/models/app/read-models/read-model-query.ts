/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Schema } from 'effect'
import { RECORD_AGGREGATE_OPS } from '../automations/actions/record/aggregate'
import {
  FilterLiteralSchema,
  FilterOperatorSchema,
  SortDirectionSchema,
} from '../pages/components/data-source'

/**
 * The `query` kind of a read model: a read across tables DECLARED, never
 * written as SQL.
 *
 * Every key names a table, a field, a relationship, a filter operator, an
 * aggregate or a formula. That is the whole point: each output column traces
 * to a field of a table whose read grant the engine checks for the reader, so
 * the answer can never hold a value the reader could not have read through the
 * records API. The engine compiles it through the records read plan on SQLite
 * and PostgreSQL alike.
 *
 * Structural checks only live here. Whether a table, field, relationship or
 * `$params` reference exists is a cross-reference to `app.tables` and to the
 * entry's own `params`, judged when the config loads by the read-model
 * validation that ships with the runner.
 */

/** A column name of the answer: a field name, an `as`, a metric or a computed name. */
const OutputColumnNameSchema = Schema.String.pipe(
  Schema.annotate({
    description:
      'A column name of the answer: a letter or underscore, then letters, digits or underscores. `id` is reserved for the base record id',
    examples: ['client', 'unpaid_total', 'deal_count'],
  }),
  Schema.check(Schema.isPattern(/^[A-Za-z_][A-Za-z0-9_]*$/))
)

/** A field of the base table, by the name the table declares. */
const BaseFieldNameSchema = Schema.String.pipe(
  Schema.annotate({ description: 'A field name, spelled as the table declares it' }),
  Schema.check(Schema.isMinLength(1))
)

/**
 * One condition of `where`. The vocabulary is the page filter's, so a read
 * model filters exactly as a bound component does. A value may be a literal,
 * `$params.<name>` (one of the entry's params, bound as a value) or
 * `$currentUser.<path>` (resolved per request, as on a page filter).
 */
export const ReadModelConditionSchema = Schema.Struct({
  field: BaseFieldNameSchema,
  operator: FilterOperatorSchema,
  value: Schema.optional(
    FilterLiteralSchema.annotate({
      description:
        'The value compared against: a literal, `$params.<name>` (one of the read model params, bound as a value and never spliced into the query) or `$currentUser.<path>`. Omitted for isEmpty and isNotEmpty. A condition reading an optional param that was not given, and has no default, is dropped',
      examples: ['open', '$params.stage', '$currentUser.id'],
    })
  ),
}).annotate({
  identifier: 'ReadModelCondition',
  title: 'Read Model Condition',
  description: 'One condition a record must meet to be read; the conditions of a list all apply',
})

/** One figure: an aggregate over the records read (or over the linked records of an include). */
export const ReadModelMetricSchema = Schema.Struct({
  name: OutputColumnNameSchema,
  op: Schema.Literals(RECORD_AGGREGATE_OPS).annotate({
    description:
      'The figure: `count`, `sum`, `avg`, `min`, `max`, or a continuous percentile `p50` to `p99`. Over no records a figure is null, except `count`, which is 0',
  }),
  field: Schema.optional(
    BaseFieldNameSchema.annotate({
      description:
        'The field the figure is computed over. Required for every op but `count`, which counts the records',
    })
  ),
}).annotate({
  identifier: 'ReadModelMetric',
  title: 'Read Model Metric',
  description:
    'A figure computed over the records the reader may read: its column name, its operation and the field it reads',
})

/** A sort rule over the answer's columns. */
const ReadModelSortSchema = Schema.Struct({
  field: Schema.String.pipe(
    Schema.annotate({
      description: 'A column of the answer: a field, a group, a metric or a computed column',
    }),
    Schema.check(Schema.isMinLength(1))
  ),
  direction: Schema.optional(SortDirectionSchema),
}).annotate({
  title: 'Read Model Sort',
  description: 'One sort rule; ties are broken by record id',
})

/** Linked records read through a relationship field of the base table. */
export const ReadModelIncludeSchema = Schema.Struct({
  field: Schema.String.pipe(
    Schema.annotate({
      description:
        'A relationship field of the base table. A link to one record answers an object, a link to several answers a list',
      examples: ['client', 'invoices'],
    }),
    Schema.check(Schema.isMinLength(1))
  ),
  as: Schema.optional(OutputColumnNameSchema),
  fields: Schema.optional(
    Schema.Array(BaseFieldNameSchema).pipe(
      Schema.annotate({
        description: 'Fields of the linked records to answer. Either this or metrics',
        examples: [['name', 'country']],
      }),
      Schema.check(Schema.isMinLength(1))
    )
  ),
  metrics: Schema.optional(
    Schema.Array(ReadModelMetricSchema).pipe(
      Schema.annotate({
        description:
          "Figures over each base record's linked records, a rollup computed for the reader: only linked records she may read count. Either this or fields",
      }),
      Schema.check(Schema.isMinLength(1))
    )
  ),
  where: Schema.optional(
    Schema.Array(ReadModelConditionSchema).annotate({
      description: 'Conditions the linked records must meet, over their own fields',
    })
  ),
}).annotate({
  identifier: 'ReadModelInclude',
  title: 'Read Model Include',
  description:
    "Linked records of each base record, read through a relationship field under the linked table's own permissions; absent for a reader who may not read that table",
})

/** A computed output column, from the formula language. */
export const ReadModelComputedSchema = Schema.Struct({
  name: OutputColumnNameSchema,
  formula: Schema.String.pipe(
    Schema.annotate({
      description:
        "An expression in the formula language over the base record's fields, as a formula field writes it. Absent for a reader who may not read a field it uses",
      examples: ["due_date < TODAY() AND status != 'paid'", 'hours * rate'],
    }),
    Schema.check(Schema.isMinLength(1))
  ),
}).annotate({
  identifier: 'ReadModelComputed',
  title: 'Read Model Computed Column',
  description: "An output column computed from the base record's fields with the formula language",
})

/** A grouping: a base field, or a date field bucketed by a calendar period. */
const ReadModelGroupSchema = Schema.Union([
  BaseFieldNameSchema,
  Schema.Struct({
    field: BaseFieldNameSchema,
    bucket: Schema.Literals(['day', 'week', 'month', 'quarter', 'year']).annotate({
      description: 'The calendar period a date field is grouped by',
    }),
  }).annotate({
    title: 'Read Model Date Group',
    description: 'A date field grouped by day, week, month, quarter or year',
  }),
]).annotate({
  title: 'Read Model Group',
  description: 'A field to group by, or a date field and the period it is grouped by',
})

/** The keys of a `query` read model, beside the name, description and params every read model has. */
export const readModelQueryFields = {
  table: Schema.String.pipe(
    Schema.annotate({
      description:
        'The base table. A reader who may not read it gets a 404, the same answer as for a read model that does not exist',
      examples: ['clients', 'deals'],
    }),
    Schema.check(Schema.isMinLength(1))
  ),
  fields: Schema.optional(
    Schema.Array(BaseFieldNameSchema).pipe(
      Schema.annotate({
        description:
          'Fields of the base table to answer, one column each. A field the reader may not read is absent from her answer. Not beside metrics unless the read model groups',
        examples: [['name', 'country']],
      }),
      Schema.check(Schema.isMinLength(1))
    )
  ),
  include: Schema.optional(
    Schema.Array(ReadModelIncludeSchema).pipe(
      Schema.annotate({ description: 'Linked records to answer with each base record' }),
      Schema.check(Schema.isMinLength(1))
    )
  ),
  computed: Schema.optional(
    Schema.Array(ReadModelComputedSchema).pipe(
      Schema.annotate({ description: 'Columns computed with the formula language' }),
      Schema.check(Schema.isMinLength(1))
    )
  ),
  where: Schema.optional(
    Schema.Array(ReadModelConditionSchema).annotate({
      description:
        "Conditions a base record must meet, all of them. Applied on top of the table's own row rules, never instead of them",
    })
  ),
  groupBy: Schema.optional(
    Schema.Array(ReadModelGroupSchema).pipe(
      Schema.annotate({
        description:
          'One to three groupings: the answer then holds one row per group, its group values and its metrics. Grouping by a field the reader may not read answers her a 404',
        examples: [['owner'], [{ field: 'closed_at', bucket: 'month' }]],
      }),
      Schema.check(Schema.isMinLength(1), Schema.isMaxLength(3))
    )
  ),
  metrics: Schema.optional(
    Schema.Array(ReadModelMetricSchema).pipe(
      Schema.annotate({
        description:
          'Figures over the records the reader may read: per group with groupBy, otherwise one row of totals',
      }),
      Schema.check(Schema.isMinLength(1))
    )
  ),
  sort: Schema.optional(
    Schema.Array(ReadModelSortSchema).annotate({
      description:
        'The order of the answer, by its columns. A reader may ask another order for her visit; ties are broken by record id',
    })
  ),
  limit: Schema.optional(
    Schema.Finite.pipe(
      Schema.annotate({
        description:
          'At most this many rows in all, such as the ten largest deals. Without it every row the reader may read is reachable, page by page',
        examples: [10, 50],
      }),
      Schema.check(Schema.isInt(), Schema.isGreaterThan(0))
    )
  ),
} as const
