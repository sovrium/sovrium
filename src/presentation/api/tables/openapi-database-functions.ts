/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { errorResponseSchema } from '@/domain/models/api/error'
import {
  databaseFunctionCallRequestSchema,
  databaseFunctionCallResponseSchema,
  databaseFunctionNameParamSchema,
} from '@/domain/models/api/tables/database-functions'
import {
  effectJsonBody,
  effectJsonResponse,
  effectParameters,
} from '@/presentation/api/openapi/route-fragments'
import { type StaticGroupSpec } from '../openapi/route-spec'

const errorResponse = (description: string) => effectJsonResponse(errorResponseSchema, description)

/** The call of a database function the app declares in its `postgres` block. */
export const databaseFunctionGroup: StaticGroupSpec = {
  tag: 'Database functions',
  tagDescription:
    'Database functions the app declares in its postgres block, called under the reach of the caller role',
  routes: [
    {
      method: 'post',
      pathTemplate: '/api/database-functions/{name}',
      summary: 'Call a database function',
      description:
        'Calls a function the app declares in postgres.functions whose call names your role, with its arguments by name. It runs for at most 5 seconds, only reads, and reads only the tables and fields your role reads in full.',
      operationIdBase: 'callDatabaseFunction',
      parameters: effectParameters(databaseFunctionNameParamSchema, 'path'),
      request: { body: effectJsonBody(databaseFunctionCallRequestSchema) },
      responses: {
        200: effectJsonResponse(databaseFunctionCallResponseSchema, 'The value or the rows'),
        400: errorResponse('An argument refused, or a read or write outside the role'),
        401: errorResponse('Unauthorized'),
        404: errorResponse('No function this role may call by that name'),
        504: errorResponse('The function did not finish within 5 seconds'),
      },
    },
  ],
}
