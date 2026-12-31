/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Schema } from 'effect'
import { errorResponseSchema } from '@/domain/models/api/error'
import { getRecordHistoryResponseSchema } from '@/domain/models/api/tables/comments'
import {
  labelRecordVersionRequestSchema,
  labelRecordVersionResponseSchema,
} from '@/domain/models/api/tables/label'
import { recordOnlyParamSchema } from '@/domain/models/api/tables/params'
import {
  recordHistoryQuerySchema,
  restoreRecordVersionResponseSchema,
} from '@/domain/models/api/tables/record-versions'
import {
  effectJsonBody,
  effectJsonResponse,
  effectParameters,
} from '@/presentation/api/openapi/route-fragments'
import { type RouteSpec } from '../openapi/route-spec'

/** The record and one entry of its history. */
const historyEntryParamSchema = Schema.Struct({
  recordId: Schema.String.annotate({ description: 'Record identifier' }),
  entryId: Schema.String.annotate({ description: 'History entry identifier' }),
})

const errorResponse = (description: string) => effectJsonResponse(errorResponseSchema, description)

const NOT_FOUND =
  'A record or entry the caller may not reach, a record in the trash, an entry past retention, a table that keeps no history, or a caller who may not update the record'

/** A record's history, and the versions it keeps: read, restored, named. */
export const recordVersionRoutes: readonly RouteSpec[] = [
  {
    method: 'get',
    pathTemplate: '/api/tables/{tableSlug}/records/{recordId}/history',
    summary: 'Get record history',
    description:
      'Returns the audit trail of changes for a specific record. Each entry carries its `id` and the name of the version it left (`label`); `named=true` lists only the named versions.',
    operationIdBase: 'getRecordHistory',
    parameters: [
      ...effectParameters(recordOnlyParamSchema, 'path'),
      ...effectParameters(recordHistoryQuerySchema, 'query'),
    ],
    responses: {
      200: effectJsonResponse(getRecordHistoryResponseSchema, 'Record history'),
      401: errorResponse('Unauthorized'),
      404: errorResponse('Record not found'),
    },
  },
  {
    method: 'post',
    pathTemplate: '/api/tables/{tableSlug}/records/{recordId}/history/{entryId}/restore',
    summary: 'Restore a record to an earlier version',
    description:
      "Writes back, as one update, the version a history entry left: each field the caller may read and write whose value differs from today's. Judged as an update with those values is, and recorded in the history as an update naming the entry it restored.",
    operationIdBase: 'restoreRecordVersion',
    parameters: effectParameters(historyEntryParamSchema, 'path'),
    responses: {
      200: effectJsonResponse(restoreRecordVersionResponseSchema, 'The record as restored'),
      400: errorResponse('An entry a deletion left, or a value the update refuses'),
      401: errorResponse('Unauthorized'),
      404: errorResponse(NOT_FOUND),
      409: errorResponse('A unique value or a lock the update meets'),
    },
  },
  {
    method: 'put',
    pathTemplate: '/api/tables/{tableSlug}/records/{recordId}/history/{entryId}/label',
    summary: 'Name a version',
    description:
      'Names the version a history entry left, or removes its name with `null` or an empty text. At most 100 characters after trimming, kept as plain text.',
    operationIdBase: 'labelRecordVersion',
    parameters: effectParameters(historyEntryParamSchema, 'path'),
    request: { body: effectJsonBody(labelRecordVersionRequestSchema) },
    responses: {
      200: effectJsonResponse(labelRecordVersionResponseSchema, 'The entry with its name'),
      400: errorResponse('An entry a deletion left, or a name the route refuses'),
      401: errorResponse('Unauthorized'),
      404: errorResponse(NOT_FOUND),
    },
  },
]
