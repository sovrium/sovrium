/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Schema } from 'effect'
import {
  triggerAcceptedResponseSchema,
  triggerResponseSchema,
} from '@/domain/models/api/automations/automations'
import { errorResponseSchema } from '@/domain/models/api/error'
import { signatureValueV2Schema } from '@/domain/models/api/signatures/common'
import { signatureErrorResponseSchema } from '@/domain/models/api/signatures/error'
import {
  aggregateRecordsQuerySchema,
  aggregateRecordsResponseSchema,
} from '@/domain/models/api/tables/aggregate'
import {
  commentCountResponseSchema,
  createCommentResponseSchema,
  discardedCommentResponseSchema,
  getCommentResponseSchema,
  listCommentsResponseSchema,
  mentionableUsersResponseSchema,
  updateCommentResponseSchema,
} from '@/domain/models/api/tables/comments'
import {
  commentBodySchema,
  commentOnlyParamSchema,
  getRecordQuerySchema,
  listRecordsQuerySchema,
  recordOnlyParamSchema,
} from '@/domain/models/api/tables/params'
import {
  createRecordRequestSchema,
  updateRecordRequestSchema,
} from '@/domain/models/api/tables/records'
import { inlineSignRequestFieldsSchema } from '@/domain/models/api/tables/signatures'
import {
  createRecordResponseSchema,
  deleteRecordResponseSchema,
  getRecordResponseSchema,
  emptyListRecordsResponseSchema,
  listRecordsResponseSchema,
  restoreRecordResponseSchema,
  unchangedRecordResponseSchema,
  updateRecordResponseSchema,
} from '@/domain/models/api/tables/tables'
import {
  effectJsonBody,
  effectJsonResponse,
  effectParameters,
  effectSchema,
} from '@/presentation/api/openapi/route-fragments'
import { type ResourceGroupSpec, type RouteSpec } from '../openapi/route-spec'
import { recordReadExtraRoutes } from './openapi-record-extras'
import { recordVersionRoutes } from './openapi-record-versions'

/**
 * Record CRUD, trash, history, and comment routes. Resource-scoped to
 * `app.tables`: each configured table expands into a concrete copy of every
 * route below, tagged `Table: <name>`. The table id is baked into the concrete
 * path, so `request.params` here omits it (see `domain/models/api/tables/params.ts`).
 */

/** The record and the `signature` field a signature is given to. */
const signatureFieldParamSchema = Schema.Struct({
  recordId: Schema.String.annotate({ description: 'Record identifier' }),
  field: Schema.String.annotate({ description: 'Name of the signature field' }),
})

/** The record and the button field pressed on it. */
const buttonFieldParamSchema = Schema.Struct({
  recordId: Schema.String.annotate({ description: 'Record identifier' }),
  fieldName: Schema.String.annotate({ description: 'Name of the button field' }),
})

const errorResponse = (description: string) => effectJsonResponse(errorResponseSchema, description)

/** A write's 409: a unique collision, or an automation's own-address write refused past the loop limit. */
export const writeConflict = errorResponse(
  "A unique collision with a record the caller may read (`CONFLICT`), or a write an automation sent to the app's own address, refused before it loops past the record-event depth limit (`RECORD_EVENT_DEPTH_LIMIT`)"
)
/** A 409 a write that collides with nothing answers: the loop limit alone. */
export const loopRefusal = errorResponse(
  "A write an automation sent to the app's own address, refused before it loops past the record-event depth limit (`RECORD_EVENT_DEPTH_LIMIT`)"
)

const routes: readonly RouteSpec[] = [
  {
    method: 'get',
    pathTemplate: '/api/tables/{tableSlug}/records',
    summary: 'List records',
    description: 'Returns paginated records for a table with optional sorting and filtering.',
    operationIdBase: 'listRecords',
    parameters: effectParameters(listRecordsQuerySchema, 'query'),
    responses: {
      200: effectJsonResponse(
        Schema.Union([listRecordsResponseSchema, emptyListRecordsResponseSchema]),
        'List of records'
      ),
      400: errorResponse(
        "With `offeredFor`, a `values` that is not a JSON object: `VALIDATION_ERROR`, with the message `values must be a JSON object of the record's fields`"
      ),
      401: errorResponse('Unauthorized'),
      404: errorResponse('Table not found'),
    },
  },
  {
    method: 'get',
    pathTemplate: '/api/tables/{tableSlug}/aggregate',
    summary: 'Aggregate records',
    description:
      'Returns figures computed over every record the filter matches — the count, and any sum, average, minimum or maximum named — optionally one group per value of a field or per calendar bucket of a date. Never returns records. A field the caller may not read answers 404; a grouping wider than 500 groups answers 400.',
    operationIdBase: 'aggregateRecords',
    parameters: effectParameters(aggregateRecordsQuerySchema, 'query'),
    responses: {
      200: effectJsonResponse(aggregateRecordsResponseSchema, 'Aggregated figures'),
      400: errorResponse('Grouping too wide, or an interval on a field that holds no date'),
      401: errorResponse('Unauthorized'),
      404: errorResponse('Table or field not found'),
    },
  },
  {
    method: 'post',
    pathTemplate: '/api/tables/{tableSlug}/records',
    summary: 'Create a record',
    description:
      'Creates a new record in the table with the given field values. A caller granted create on a table she may not read is answered `{ "created": 1 }` alone, with no field value and no record id.',
    operationIdBase: 'createRecord',

    request: { body: effectJsonBody(createRecordRequestSchema) },
    responses: {
      201: effectJsonResponse(createRecordResponseSchema, 'Record created'),
      400: errorResponse('Validation error'),
      401: errorResponse('Unauthorized'),
      404: errorResponse('Table not found'),
      409: writeConflict,
    },
  },
  {
    method: 'get',
    pathTemplate: '/api/tables/{tableSlug}/records/{recordId}',
    summary: 'Get a record',
    description: 'Returns a single record by ID with all field values.',
    operationIdBase: 'getRecord',
    parameters: [
      ...effectParameters(recordOnlyParamSchema, 'path'),
      ...effectParameters(getRecordQuerySchema, 'query'),
    ],
    responses: {
      200: effectJsonResponse(getRecordResponseSchema, 'Record details'),
      401: errorResponse('Unauthorized'),
      404: errorResponse('Record not found'),
    },
  },
  {
    method: 'patch',
    pathTemplate: '/api/tables/{tableSlug}/records/{recordId}',
    summary: 'Update a record',
    description: 'Updates field values of an existing record.',
    operationIdBase: 'updateRecord',
    parameters: effectParameters(recordOnlyParamSchema, 'path'),

    request: { body: effectJsonBody(updateRecordRequestSchema) },
    responses: {
      200: effectJsonResponse(
        Schema.Union([updateRecordResponseSchema, unchangedRecordResponseSchema]),
        'Record updated. A body holding only system-protected fields writes nothing and answers the record as it stands, under `record`.'
      ),
      400: errorResponse('Validation error'),
      401: errorResponse('Unauthorized'),
      404: errorResponse('Record not found'),
      409: writeConflict,
    },
  },
  {
    method: 'delete',
    pathTemplate: '/api/tables/{tableSlug}/records/{recordId}',
    summary: 'Delete a record',
    description: 'Soft-deletes a record. Use the restore endpoint to undo.',
    operationIdBase: 'deleteRecord',
    parameters: effectParameters(recordOnlyParamSchema, 'path'),
    responses: {
      200: effectJsonResponse(deleteRecordResponseSchema, 'Record deleted'),
      401: errorResponse('Unauthorized'),
      404: errorResponse('Record not found'),
      409: loopRefusal,
    },
  },
  {
    method: 'post',
    pathTemplate: '/api/tables/{tableSlug}/records/{recordId}/restore',
    summary: 'Restore a deleted record',
    description: 'Restores a soft-deleted record back to active state.',
    operationIdBase: 'restoreRecord',
    parameters: effectParameters(recordOnlyParamSchema, 'path'),
    responses: {
      200: effectJsonResponse(restoreRecordResponseSchema, 'Record restored'),
      401: errorResponse('Unauthorized'),
      404: errorResponse('Record not found'),
      409: writeConflict,
    },
  },
  {
    method: 'post',
    pathTemplate: '/api/tables/{tableSlug}/records/{recordId}/buttons/{fieldName}',
    summary: 'Press a button field',
    description:
      "Runs the automation a button field names (`action: 'automation'`) against the record it is pressed on, under the same write access an update needs. A field that is not an automation button, a record the caller may not write and a button whose `visibleWhen` does not hold all answer 404. A run still queued or running when the request budget runs out is answered 202 with its run id and status, and completes in the background.",
    operationIdBase: 'pressRecordButton',
    parameters: effectParameters(buttonFieldParamSchema, 'path'),
    responses: {
      200: effectJsonResponse(triggerResponseSchema, 'Run result'),
      202: effectJsonResponse(
        triggerAcceptedResponseSchema,
        'Accepted: the run had not ended within the request budget; read it at GET /api/automations/runs/{runId}'
      ),
      401: errorResponse('Unauthorized'),
      404: errorResponse('Record or button not found, or the caller may not press it'),
      409: errorResponse(
        'The button is disabled on this record (`ACTION_DISABLED`), with its reason'
      ),
      500: errorResponse('Internal error'),
    },
  },
  {
    method: 'post',
    pathTemplate: '/api/tables/{tableSlug}/records/{recordId}/signatures/{field}',
    summary: 'Sign a signature field',
    description:
      'Signs a `signature` field of the record from a `signature-pad`. The body is multipart: the text fields below and, for a drawn signature, the PNG of the mark as the `image` part (at most 512 KB and 2000 x 800 pixels). The server stores the image, resolves the statement shown on the named page and writes the signature. A field already signed, or owned by a signing flow, cannot be signed here.',
    operationIdBase: 'signRecordField',
    parameters: effectParameters(signatureFieldParamSchema, 'path'),
    request: {
      body: {
        content: {
          'multipart/form-data': {
            schema: effectSchema(
              Schema.Struct({
                ...inlineSignRequestFieldsSchema.fields,
                image: Schema.optional(
                  Schema.String.annotate({
                    description: 'The PNG of the mark, for a drawn signature',
                  })
                ),
              })
            ),
          },
        },
      },
    },
    responses: {
      201: effectJsonResponse(signatureValueV2Schema, 'The signature as stored'),
      400: effectJsonResponse(
        signatureErrorResponseSchema,
        'Consent missing, image invalid, or the field is already signed'
      ),
      404: errorResponse('Record, field or page not found, or the caller may not sign it'),
      409: effectJsonResponse(
        signatureErrorResponseSchema,
        'The statement changed since the page was read'
      ),
    },
  },
  {
    method: 'get',
    pathTemplate: '/api/tables/{tableSlug}/trash',
    summary: 'List deleted records',
    description: 'Returns paginated list of soft-deleted records in the trash.',
    operationIdBase: 'listTrashRecords',
    parameters: effectParameters(listRecordsQuerySchema, 'query'),
    responses: {
      200: effectJsonResponse(
        Schema.Union([listRecordsResponseSchema, emptyListRecordsResponseSchema]),
        'List of deleted records'
      ),
      401: errorResponse('Unauthorized'),
      404: errorResponse('Table not found'),
    },
  },
  ...recordVersionRoutes,
  {
    method: 'get',
    pathTemplate: '/api/tables/{tableSlug}/records/{recordId}/comments',
    summary: 'List comments on a record',
    description: 'Returns paginated comments for a specific record.',
    operationIdBase: 'listComments',
    parameters: effectParameters(recordOnlyParamSchema, 'path'),
    responses: {
      200: effectJsonResponse(listCommentsResponseSchema, 'List of comments'),
      401: errorResponse('Unauthorized'),
      404: errorResponse('Record not found'),
    },
  },
  {
    method: 'post',
    pathTemplate: '/api/tables/{tableSlug}/records/{recordId}/comments',
    summary: 'Create a comment',
    description:
      'Adds a comment; with files, as multipart (`content`, `files` repeated, at most 10).',
    operationIdBase: 'createComment',
    parameters: effectParameters(recordOnlyParamSchema, 'path'),
    request: { body: effectJsonBody(commentBodySchema) },
    responses: {
      200: effectJsonResponse(discardedCommentResponseSchema, 'Caught by the spam trap: discarded'),
      201: effectJsonResponse(createCommentResponseSchema, 'Comment created'),
      400: errorResponse('Validation error'),
      401: errorResponse('Unauthorized'),
      404: errorResponse('Record not found'),
      409: loopRefusal,
    },
  },
  {
    method: 'get',
    pathTemplate: '/api/tables/{tableSlug}/records/{recordId}/comments/count',
    summary: "Count a record's published comments",
    description:
      'The approved, live comments of a record: the same number for every caller who may read its comments, whatever she wrote or moderates. Readable inside a batch of reads (`POST /api/reads`).',
    operationIdBase: 'countComments',
    parameters: effectParameters(recordOnlyParamSchema, 'path'),
    responses: {
      200: effectJsonResponse(commentCountResponseSchema, 'Published comment count'),
      401: errorResponse('Unauthorized'),
      404: errorResponse('Record not found'),
    },
  },
  {
    method: 'get',
    pathTemplate: '/api/tables/{tableSlug}/records/{recordId}/comments/mentionable',
    summary: 'List people who can be mentioned on a record',
    description:
      'The candidate source for the comment composer: people who can read the record, other than the caller, whose name matches the optional `q` search term. Never returns an email.',
    operationIdBase: 'listMentionableUsers',
    parameters: effectParameters(recordOnlyParamSchema, 'path'),
    responses: {
      200: effectJsonResponse(mentionableUsersResponseSchema, 'People who can be mentioned'),
      401: errorResponse('Unauthorized'),
      404: errorResponse('Record not found'),
    },
  },
  {
    method: 'get',
    pathTemplate: '/api/tables/{tableSlug}/records/{recordId}/comments/{commentId}',
    summary: 'Get a comment',
    description: 'Returns a single comment by ID.',
    operationIdBase: 'getComment',
    parameters: effectParameters(commentOnlyParamSchema, 'path'),
    responses: {
      200: effectJsonResponse(getCommentResponseSchema, 'Comment details'),
      401: errorResponse('Unauthorized'),
      404: errorResponse('Comment not found'),
    },
  },
  {
    method: 'patch',
    pathTemplate: '/api/tables/{tableSlug}/records/{recordId}/comments/{commentId}',
    summary: 'Update a comment',
    description: 'Updates the content of a comment. Only the author can update.',
    operationIdBase: 'updateComment',
    parameters: effectParameters(commentOnlyParamSchema, 'path'),
    request: { body: effectJsonBody(commentBodySchema) },
    responses: {
      200: effectJsonResponse(updateCommentResponseSchema, 'Comment updated'),
      400: errorResponse('Validation error'),
      401: errorResponse('Unauthorized'),
      403: errorResponse('Forbidden'),
      404: errorResponse('Comment not found'),
    },
  },
  {
    method: 'delete',
    pathTemplate: '/api/tables/{tableSlug}/records/{recordId}/comments/{commentId}',
    summary: 'Delete a comment',
    description: 'Soft-deletes a comment. Only the author or admin can delete.',
    operationIdBase: 'deleteComment',
    parameters: effectParameters(commentOnlyParamSchema, 'path'),
    responses: {
      204: { description: 'Comment deleted (no content)' },
      401: errorResponse('Unauthorized'),
      403: errorResponse('Forbidden'),
      404: errorResponse('Comment not found'),
    },
  },
  ...recordReadExtraRoutes,
]

/** Record route group — resource-scoped to the configured tables. */
export const recordsGroupSpec: ResourceGroupSpec = {
  tagPrefix: 'Table',
  genericTag: 'Records',
  genericTagDescription: 'Record CRUD, comments, and history endpoints',
  collection: (app) => app.tables ?? [],
  resourcePlaceholder: '{tableSlug}',
  genericPlaceholder: '{tableId}',
  genericParamName: 'tableId',
  routes,
}
