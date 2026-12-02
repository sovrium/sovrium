/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Schema } from 'effect'
import { readModelCodeFields } from './read-model-code'
import { readModelQueryFields } from './read-model-query'

/**
 * `app.readModels` — named reads across tables, permission-checked as the
 * reader, declared once and bound by name.
 *
 * A page component binds one with `dataSource: { readModel, params }`, and the
 * same answer is served at `GET /api/read-models/:name`. Two kinds:
 *
 * - `query`: declared (base table, `where`, `include` over links, `groupBy`,
 *   `metrics`, `computed` with the formula language), compiled by the engine,
 *   never written as SQL;
 * - `code`: TypeScript on a read-only bridge, for what the declaration cannot
 *   say.
 *
 * There is no freshness, refresh, cache or timeout key, and there will not be:
 * when and how often an answer is read again is the engine's decision.
 *
 * @example
 * ```yaml
 * readModels:
 *   - name: unpaid-by-client
 *     kind: query
 *     table: invoices
 *     where:
 *       - { field: status, operator: neq, value: paid }
 *     groupBy: [client]
 *     metrics:
 *       - { name: unpaid_total, op: sum, field: amount }
 *       - { name: invoice_count, op: count }
 *     sort: [{ field: unpaid_total, direction: desc }]
 * ```
 */

/** A read model's name: what a binding and the API address it by. */
export const ReadModelNameSchema = Schema.String.pipe(
  Schema.annotate({
    title: 'Read Model Name',
    description:
      'Name a binding and `/api/read-models/<name>` address the read model by: lowercase letters, digits and hyphens, starting with a letter, at most 64 characters',
    examples: ['unpaid-by-client', 'pipeline-by-owner'],
  }),
  Schema.check(Schema.isMaxLength(64), Schema.isPattern(/^[a-z][a-z0-9-]*$/))
)

/** The value types a param may take. */
export const READ_MODEL_PARAM_TYPES = ['text', 'number', 'date', 'boolean', 'id'] as const

/** One declared param of a read model. */
export const ReadModelParamSchema = Schema.Struct({
  name: Schema.String.pipe(
    Schema.annotate({
      description:
        'Name the param is read under: `$params.<name>` in a condition, `context.params.<name>` in code, a query parameter of the API. `limit`, `offset` and `sort` are reserved',
      examples: ['client', 'from'],
    }),
    Schema.check(Schema.isPattern(/^[A-Za-z_][A-Za-z0-9_]*$/))
  ),
  type: Schema.Literals(READ_MODEL_PARAM_TYPES).annotate({
    description:
      'The type a value is checked against before it is used: text, number, date (an ISO date), boolean, or id (a record id). A value of another type is refused with a 400 naming the param',
  }),
  required: Schema.optional(
    Schema.Boolean.annotate({
      description:
        'Whether a read without this param is refused. An optional param that is not given, and has no default, drops the conditions that read it',
      defaultNote: 'false',
    })
  ),
  default: Schema.optional(
    Schema.Union([Schema.String, Schema.Finite, Schema.Boolean]).annotate({
      description: 'The value used when the param is not given',
    })
  ),
}).annotate({
  identifier: 'ReadModelParam',
  title: 'Read Model Param',
  description: 'A typed input of a read model, given by the binding or the API caller',
})

/** The keys every read model has, whatever its kind. */
const readModelCommonFields = {
  name: ReadModelNameSchema,
  description: Schema.optional(
    Schema.String.annotate({
      description:
        'What the read answers, in a sentence, for the people and the AI reading the config',
    })
  ),
  params: Schema.optional(
    Schema.Array(ReadModelParamSchema).pipe(
      Schema.annotate({
        description: 'The inputs a binding or an API caller gives, each checked against its type',
      }),
      Schema.check(Schema.isMinLength(1))
    )
  ),
} as const

/** A read model declared as a query the engine compiles. */
export const ReadModelQuerySchema = Schema.Struct({
  ...readModelCommonFields,
  kind: Schema.Literal('query').annotate({
    description: 'A declared read: base table, conditions, linked records, groups and figures',
  }),
  ...readModelQueryFields,
}).annotate({
  identifier: 'ReadModelQuery',
  title: 'Query Read Model',
  description:
    'A read across tables declared with the filter, aggregate and formula vocabulary, never SQL, compiled by the engine and read with the permissions of the reader',
})

/** A read model written as read-only TypeScript. */
export const ReadModelCodeSchema = Schema.Struct({
  ...readModelCommonFields,
  kind: Schema.Literal('code').annotate({
    description: 'A read written in TypeScript, which may only read records',
  }),
  ...readModelCodeFields,
}).annotate({
  identifier: 'ReadModelCode',
  title: 'Code Read Model',
  description:
    'A read written in TypeScript on a read-only bridge: it reads records as the reader, and any write, outside call or AI call fails the run',
})

/** One read model, of either kind. */
export const ReadModelSchema = Schema.Union([ReadModelQuerySchema, ReadModelCodeSchema]).annotate({
  identifier: 'ReadModel',
  title: 'Read Model',
  description: 'A named read across tables, declared as a query or written as read-only code',
})

/**
 * `app.readModels`. When present it declares at least one read model, each
 * under a unique name: a duplicate would make a binding ambiguous.
 */
export const ReadModelsSchema = Schema.Array(ReadModelSchema).pipe(
  Schema.check(Schema.isMinLength(1)),
  Schema.annotate({
    identifier: 'ReadModels',
    title: 'Read Models',
    description:
      'Named reads across tables, read with the permissions of the reader, bound by components with dataSource.readModel and served at /api/read-models/<name>',
  }),
  Schema.check(
    Schema.makeFilter((models) => {
      const names = models.map((model) => model.name)
      return names.length === new Set(names).size || 'Read model names must be unique'
    })
  )
)

/** @public */
export type ReadModel = Schema.Schema.Type<typeof ReadModelSchema>
/** @public */
export type ReadModelQuery = Schema.Schema.Type<typeof ReadModelQuerySchema>
/** @public */
export type ReadModelCode = Schema.Schema.Type<typeof ReadModelCodeSchema>
/** @public */
export type ReadModelParam = Schema.Schema.Type<typeof ReadModelParamSchema>
/** @public */
export type ReadModels = Schema.Schema.Type<typeof ReadModelsSchema>
