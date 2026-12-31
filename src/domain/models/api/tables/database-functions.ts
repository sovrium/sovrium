/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Schema } from 'effect'

/**
 * `POST /api/database-functions/:name`: call a database function the app
 * declares in its `postgres` block, whose `call` names the caller's role.
 */
export const databaseFunctionCallRequestSchema = Schema.Record(
  Schema.String,
  Schema.Unknown
).annotate({
  description:
    "The function's arguments by name: a JSON object whose keys are exactly the argument names the function declares, at most 64 KiB",
})

/** @public */
export type DatabaseFunctionCallRequest = Schema.Schema.Type<
  typeof databaseFunctionCallRequestSchema
>

/** The answer of a function returning one value. */
export const databaseFunctionValueResponseSchema = Schema.Struct({
  result: Schema.Unknown.annotate({
    description:
      'The value the function returned, as PostgreSQL writes it in JSON: a number as a number, a date as a string, null for no value',
  }),
})

/** The answer of a function returning rows. */
export const databaseFunctionRowsResponseSchema = Schema.Struct({
  rows: Schema.Array(Schema.Record(Schema.String, Schema.Unknown)).annotate({
    description: 'The rows the function returned, each keyed by its result columns, at most 1,000',
  }),
  truncated: Schema.Boolean.annotate({
    description: 'Whether the function returned more rows than the 1,000 answered',
  }),
})

/** Either answer of a call. */
export const databaseFunctionCallResponseSchema = Schema.Union([
  databaseFunctionValueResponseSchema,
  databaseFunctionRowsResponseSchema,
]).annotate({
  description:
    'One value under result, or rows under rows with truncated saying whether more were left out',
})

/** @public */
export type DatabaseFunctionCallResponse = Schema.Schema.Type<
  typeof databaseFunctionCallResponseSchema
>

/** The call route's path parameter. */
export const databaseFunctionNameParamSchema = Schema.Struct({
  name: Schema.String.annotate({
    description: 'A function this app declares with call naming your role',
  }),
})
