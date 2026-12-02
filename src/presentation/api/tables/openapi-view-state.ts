/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Schema } from 'effect'
import { errorResponseSchema } from '@/domain/models/api/error'
import {
  viewStatePutRequestSchema,
  viewStateResponseSchema,
} from '@/domain/models/api/tables/view-state'
import {
  effectJsonBody,
  effectJsonResponse,
  effectParameters,
} from '@/presentation/api/openapi/route-fragments'
import type { StaticGroupSpec } from '../openapi/route-spec'

/**
 * A signed-in reader's kept grid arrangement (`view-state-routes.ts`): one
 * fixed tag, no per-resource expansion — the key names the grid.
 */

const errorResponse = (description: string) => effectJsonResponse(errorResponseSchema, description)

const keyParam = Schema.Struct({
  key: Schema.String.annotate({
    description:
      'The grid: its page path and id, `<page path>#<grid id>`, sent as one URL-encoded path segment (`%2Ftasks%23task-grid`)',
  }),
})

const NO_STORE = 'Every answer is sent `Cache-Control: private, no-store`.'

/** The kept-arrangement route group. */
export const viewStateGroup: StaticGroupSpec = {
  tag: 'View state',
  tagDescription:
    "A signed-in reader's own arrangement of a grid: its columns shown, their order and widths, its row height, grouping, sort and page size",
  routes: [
    {
      method: 'get',
      pathTemplate: '/api/view-state/{key}',
      summary: 'Read a kept grid arrangement',
      description: `Returns the caller's kept arrangement of the grid the key names. ${NO_STORE}`,
      operationIdBase: 'getViewState',
      parameters: effectParameters(keyParam, 'path'),
      responses: {
        200: effectJsonResponse(viewStateResponseSchema, 'The kept arrangement'),
        401: errorResponse('Not signed in'),
        404: errorResponse('No arrangement kept under this key'),
      },
    },
    {
      method: 'put',
      pathTemplate: '/api/view-state/{key}',
      summary: 'Keep a grid arrangement',
      description: `Stores the caller's arrangement of the grid the key names, replacing the one kept before. Filters and the search term are never part of it. ${NO_STORE}`,
      operationIdBase: 'putViewState',
      parameters: effectParameters(keyParam, 'path'),
      request: { body: effectJsonBody(viewStatePutRequestSchema) },
      responses: {
        200: effectJsonResponse(viewStateResponseSchema, 'The arrangement now kept'),
        400: errorResponse('The arrangement is outside the kept shape'),
        401: errorResponse('Not signed in'),
        404: errorResponse('The key names no grid of the app on a page the caller may open'),
        413: errorResponse('The request body is larger than 16 KiB'),
      },
    },
    {
      method: 'delete',
      pathTemplate: '/api/view-state/{key}',
      summary: 'Forget a kept grid arrangement',
      description: `Forgets the caller's arrangement of the grid the key names: the grid's Reset view. ${NO_STORE}`,
      operationIdBase: 'deleteViewState',
      parameters: effectParameters(keyParam, 'path'),
      responses: {
        204: { description: 'Arrangement forgotten (no content)' },
        401: errorResponse('Not signed in'),
        404: errorResponse('No arrangement kept under this key'),
      },
    },
  ],
}
