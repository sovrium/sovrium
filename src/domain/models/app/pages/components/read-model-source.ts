/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Schema } from 'effect'

/**
 * `dataSource: { readModel, params }` — binds a data component to one of
 * `app.readModels` by name.
 *
 * The component draws the read model's answer: its columns by name, as it
 * draws a table's fields (a grid's columns, a card's fields, a board's group
 * field, a calendar's date field, a chart's axes). The read runs as the
 * reader, so two readers of one page can see different rows and columns.
 *
 * A read model is read-only. A `form` never accepts one, and a component bound
 * to one offers nothing that writes. Whether the name, the params and the
 * columns the component names exist is judged when the config loads.
 *
 * @example
 * ```yaml
 * pages:
 *   - name: client
 *     path: /clients/:client
 *     components:
 *       - type: table
 *         dataSource:
 *           readModel: client-invoices
 *           params: { client: $param.client, status: unpaid }
 * ```
 */

/** A param value given by the binding. */
const ReadModelParamValueSchema = Schema.Union([
  Schema.String,
  Schema.Finite,
  Schema.Boolean,
]).annotate({
  description:
    "A literal, `$param.<segment>` (a segment of the page's path) or `$currentUser.<path>`, resolved per request and checked against the param's type",
  examples: ['unpaid', '$param.client', '$currentUser.id'],
})

const readModelBindingFields = {
  readModel: Schema.String.pipe(
    Schema.annotate({
      description: 'The name of one of the read models declared in readModels',
      examples: ['client-invoices', 'pipeline-by-owner'],
    }),
    Schema.check(Schema.isMinLength(1))
  ),
  params: Schema.optional(
    Schema.Record(Schema.String, ReadModelParamValueSchema).annotate({
      description:
        "Values for the read model's params, by name. A required param left out, or a name the read model does not declare, is refused when the config loads",
    })
  ),
} as const

/** The binding a rows-drawing component (grid, list, gallery, board, calendar, timeline, chart) takes. */
export const ReadModelSourceSchema = Schema.Struct(readModelBindingFields).annotate({
  identifier: 'ReadModelSource',
  title: 'Read Model Source',
  description:
    "Binds the component to a read model by name: it draws the answer's columns, read with the permissions of the reader, and offers nothing that writes",
})

/** The binding a KPI takes: a read model and the column of its first row the tile shows. */
export const KpiReadModelSourceSchema = Schema.Struct({
  ...readModelBindingFields,
  value: Schema.String.pipe(
    Schema.annotate({
      description:
        "The column of the answer's first row the tile shows, typically a metric of a read model without groupBy",
      examples: ['unpaid_total'],
    }),
    Schema.check(Schema.isMinLength(1))
  ),
}).annotate({
  identifier: 'KpiReadModelSource',
  title: 'KPI Read Model Source',
  description:
    "Binds the KPI to a read model by name and names the column of the answer's first row it shows",
})

/** @public */
export type ReadModelSource = Schema.Schema.Type<typeof ReadModelSourceSchema>
/** @public */
export type KpiReadModelSource = Schema.Schema.Type<typeof KpiReadModelSourceSchema>
