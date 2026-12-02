/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Schema } from 'effect'
import { errorResponseSchema } from '@/domain/models/api/error'
import { viewOnlyParamSchema, viewRecordsQuerySchema } from '@/domain/models/api/tables/params'
import {
  emptyViewRecordsResponseSchema,
  getViewRecordsResponseSchema,
  getViewResponseSchema,
  listViewsResponseSchema,
} from '@/domain/models/api/tables/tables'
import { effectJsonResponse, effectParameters } from '@/presentation/api/openapi/route-fragments'
import { type ResourceGroupSpec, type RouteSpec } from '../openapi/route-spec'

/**
 * View routes — resource-scoped to `app.tables`. Each configured table expands
 * into a concrete copy of every route below, tagged `Table: <name>`. The table
 * id is baked into the concrete path, so `request.params` omits it.
 */

const errorResponse = (description: string) => effectJsonResponse(errorResponseSchema, description)

const XLSX_MEDIA_TYPE = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'

const routes: readonly RouteSpec[] = [
  {
    method: 'get',
    pathTemplate: '/api/tables/{tableSlug}/views',
    summary: 'List views',
    description: 'Returns all views defined for a table.',
    operationIdBase: 'listViews',
    responses: {
      200: effectJsonResponse(listViewsResponseSchema, 'List of views'),
      401: errorResponse('Unauthorized'),
      404: errorResponse('Table not found'),
    },
  },
  {
    method: 'get',
    pathTemplate: '/api/tables/{tableSlug}/views/{viewId}',
    summary: 'Get view details',
    description: 'Returns view configuration including filters, sorts, and visible fields.',
    operationIdBase: 'getView',

    parameters: effectParameters(viewOnlyParamSchema, 'path'),
    responses: {
      200: effectJsonResponse(getViewResponseSchema, 'View details'),
      401: errorResponse('Unauthorized'),
      404: errorResponse('View not found'),
    },
  },
  {
    method: 'get',
    pathTemplate: '/api/tables/{tableSlug}/views/{viewId}/records',
    summary: 'Get records through a view',
    description:
      "Returns one page of records through the view: its filters and sorts apply on the server, a `filter` only narrows them, `fields` is intersected with the view's list, and `deleted`/`includeDeleted` are ignored. Needs no session when the view is public.",
    operationIdBase: 'getViewRecords',

    parameters: [
      ...effectParameters(viewOnlyParamSchema, 'path'),
      ...effectParameters(viewRecordsQuerySchema, 'query'),
    ],
    responses: {
      200: effectJsonResponse(
        Schema.Union([getViewRecordsResponseSchema, emptyViewRecordsResponseSchema]),
        'Filtered records'
      ),
      401: errorResponse('Unauthorized'),
      404: errorResponse('View not found'),
    },
  },
  ...(['csv', 'xlsx'] as const).map((format): RouteSpec => ({
    method: 'get',
    pathTemplate: `/api/tables/{tableSlug}/views/{viewId}/feed.${format}`,
    summary: `Read a view's feed as ${format === 'csv' ? 'CSV' : 'an Excel workbook'}`,
    description:
      "The view published as a live file a spreadsheet links to (`views[].feed`). Read with no session: the `key` query parameter is the feed's secret, and the rows are what the feed's `readAs` account's export of the view holds. Every refusal answers the same 404; past 60 reads a minute per client address, 429. Never cached, never indexed.",
    operationIdBase: format === 'csv' ? 'readViewFeedCsv' : 'readViewFeedXlsx',
    parameters: [
      ...effectParameters(viewOnlyParamSchema, 'path'),
      {
        name: 'key',
        in: 'query',
        required: true,
        schema: { type: 'string' },
        description: "The feed's key, from the environment variable its `key` names.",
      },
    ],
    responses: {
      200: {
        description: format === 'csv' ? 'The view as CSV' : 'The view as one worksheet',
        content: {
          [format === 'csv' ? 'text/csv' : XLSX_MEDIA_TYPE]: {
            schema: { type: 'string', ...(format === 'xlsx' ? { format: 'binary' } : {}) },
          },
        },
      },
      404: errorResponse('No feed at this address, or not with this key'),
      429: errorResponse('Too many reads of this feed in a minute'),
    },
  })),
]

/** View route group — resource-scoped to the configured tables. */
export const viewGroupSpec: ResourceGroupSpec = {
  tagPrefix: 'Table',
  genericTag: 'Views',
  genericTagDescription: 'View management and filtered record access',
  collection: (app) => app.tables ?? [],
  resourcePlaceholder: '{tableSlug}',
  genericPlaceholder: '{tableId}',
  genericParamName: 'tableId',
  routes,
}
