/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Schema } from 'effect'
import { errorResponseSchema } from '@/domain/models/api/error'
import {
  readModelParamErrorSchema,
  readModelQuerySchema,
  readModelResponseSchema,
} from '@/domain/models/api/tables/read-models'
import { effectJsonResponse, effectParameters } from '@/presentation/api/openapi/route-fragments'
import { type StaticGroupSpec } from '../openapi/route-spec'

/** The read model's name, in the path. */
const readModelNameParamSchema = Schema.Struct({
  name: Schema.String.annotate({ description: 'The name of a read model the app declares' }),
})

/** `GET /api/read-models/{name}`: a declared read across tables, as its caller. */
export const readModelsGroup: StaticGroupSpec = {
  tag: 'Read models',
  tagDescription: "Named reads across tables the app declares, read with the caller's permissions",
  routes: [
    {
      method: 'get',
      pathTemplate: '/api/read-models/{name}',
      summary: 'Read a read model',
      description:
        "Answers the rows of a read model the app declares, read with your permissions: a field you may not read is absent, with everything computed from it, and only the rows you may read are counted. The read model's params are query parameters beside limit, offset and sort. A read model you may not read answers 404, as one that does not exist.",
      operationIdBase: 'readReadModel',
      parameters: [
        ...effectParameters(readModelNameParamSchema, 'path'),
        ...effectParameters(readModelQuerySchema, 'query'),
      ],
      responses: {
        200: effectJsonResponse(readModelResponseSchema, 'The rows of this page and where it sits'),
        400: effectJsonResponse(readModelParamErrorSchema, 'A param refused, named'),
        404: effectJsonResponse(errorResponseSchema, 'No read model you may read by that name'),
      },
    },
  ],
}
