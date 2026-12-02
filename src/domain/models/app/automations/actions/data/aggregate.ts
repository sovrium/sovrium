/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Schema } from 'effect'
import { TemplateStringSchema } from '../../template'
import { InMemoryActionBaseFields } from '../base'

/**
 * Data Aggregate Action (type: data, operator: aggregate)
 *
 * Compute a single numeric result (sum/avg/min/max/count) over a field of an
 * array. With `groupBy`, produces a per-group map of results instead.
 */
export const DataAggregateActionSchema = Schema.Struct({
  ...InMemoryActionBaseFields,
  type: Schema.Literal('data').pipe(
    Schema.annotate({
      description: "Constant value 'data' for type discrimination in discriminated unions",
    })
  ),
  operator: Schema.Literal('aggregate').pipe(
    Schema.annotate({
      description:
        "Selects the operation within the 'data' action family; it decides which props the step takes",
    })
  ),
  props: Schema.Struct({
    /** Template reference to the array of items to aggregate */
    input: TemplateStringSchema.pipe(
      Schema.annotate({ description: 'Template reference to the array of items to aggregate' })
    ),

    /** Aggregation function to apply */
    function: Schema.Literals(['sum', 'avg', 'min', 'max', 'count', 'collect']).pipe(
      Schema.annotate({
        description:
          "Aggregation function to apply: sum, avg, min and max over a numeric field, count, or collect (the list of the field's values)",
      })
    ),

    /** Numeric field to aggregate (required for all functions except count) */
    field: Schema.optional(
      TemplateStringSchema.pipe(
        Schema.annotate({
          description:
            'The field to aggregate: numeric for sum, avg, min and max, any for collect (required for all functions except count)',
        })
      )
    ),

    /** Group results by this field before aggregating */
    groupBy: Schema.optional(
      TemplateStringSchema.pipe(
        Schema.annotate({ description: 'Group results by this field before aggregating' })
      )
    ),
  })
    .annotate({
      description: 'The list to summarise, the calculation to apply, and the field to group by.',
    })
    .pipe(
      Schema.check(
        Schema.makeFilter((props) => {
          if (props.function !== 'count' && props.field === undefined) {
            return `"field" is required when function is "${props.function}"`
          }
          return true
        })
      )
    ),
}).pipe(
  Schema.annotate({
    identifier: 'DataAggregateAction',
    title: 'Data Aggregate Action',
    description:
      "Compute sum/avg/min/max/count over a numeric field of an array, or collect a field's values into a list",
  })
)

/** @public */
export type DataAggregateAction = Schema.Schema.Type<typeof DataAggregateActionSchema>
