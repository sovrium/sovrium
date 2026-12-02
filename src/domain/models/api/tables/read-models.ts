/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * `GET /api/read-models/:name` — the wire contract of a declared read model.
 *
 * The answer is what a component bound to the read model draws, read as the
 * caller: rows she may read, columns she may read. An unknown name and a read
 * model whose base table the caller may not read get the same 404, decided
 * before any param is looked at, so a param error never reveals that a read
 * model exists.
 *
 * The read model's own params travel as plain query parameters. Three names
 * are the engine's and are refused as param names when the config loads:
 * `limit`, `offset` and `sort`.
 */

import { Schema } from 'effect'
import { optionalField } from '@/domain/kernel/config-parsing/optional-field'
import { MAX_PAGE_SIZE, paginationSchema } from '../common'

/** The query parameter names the engine keeps for itself. */
export const READ_MODEL_RESERVED_QUERY_NAMES = ['limit', 'offset', 'sort'] as const

/** The engine's own query parameters; any other parameter is one of the read model's params. */
export const readModelQuerySchema = Schema.Struct({
  limit: optionalField(
    Schema.String.annotate({
      description: `Rows per page, 1 to ${String(MAX_PAGE_SIZE)} (default 20), never more than the read model's own limit`,
      examples: ['20'],
    })
  ),
  offset: optionalField(
    Schema.String.annotate({
      description: 'How many rows to skip, for the next page (default 0)',
      examples: ['20'],
    })
  ),
  sort: optionalField(
    Schema.String.annotate({
      description:
        "`<column>:asc` or `<column>:desc`, over a column of the answer the caller may read. Without it the read model's declared order applies; ties are broken by record id",
      examples: ['unpaid_total:desc'],
    })
  ),
}).annotate({ identifier: 'ReadModelQueryParams' })

/** One row of the answer: the columns the caller may read, by name. */
export const readModelRowSchema = Schema.Record(Schema.String, Schema.Unknown).annotate({
  identifier: 'ReadModelRow',
  description:
    "One row of the answer, its columns by name. A row of a read model that does not group keeps its base record's `id`; a grouped row has none. A column the caller may not read is absent, never null; an included link answers an object (one linked record) or a list (several)",
  examples: [
    { id: '3', name: 'Northwind', unpaid_total: 4200, invoices: [{ number: 'F-2026-031' }] },
  ],
})

/** The 200 answer. */
export const readModelResponseSchema = Schema.Struct({
  rows: Schema.Array(readModelRowSchema).annotate({
    description: 'The rows of this page, in order',
  }),
  pagination: paginationSchema.annotate({
    description:
      "Where this page sits among every row the caller may read, the read model's own limit applied",
  }),
}).annotate({ identifier: 'ReadModelResponse' })

/** The 400 answer to a param the read model does not accept. */
export const readModelParamErrorSchema = Schema.Struct({
  error: Schema.String.annotate({
    description: 'What is wrong, in a sentence naming the param',
    examples: ['The param "from" must be a date, such as 2026-01-31'],
  }),
  param: Schema.String.annotate({
    description: 'The name of the param that was refused',
    examples: ['from'],
  }),
}).annotate({ identifier: 'ReadModelParamError' })

export type ReadModelQueryParams = Schema.Schema.Type<typeof readModelQuerySchema>
export type ReadModelRow = Schema.Schema.Type<typeof readModelRowSchema>
export type ReadModelResponse = Schema.Schema.Type<typeof readModelResponseSchema>
export type ReadModelParamError = Schema.Schema.Type<typeof readModelParamErrorSchema>
