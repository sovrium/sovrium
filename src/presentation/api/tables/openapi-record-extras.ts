/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Schema } from 'effect'
import { errorResponseSchema } from '@/domain/models/api/error'
import {
  recordApprovalsResponseSchema,
  tableApprovalsResponseSchema,
} from '@/domain/models/api/tables/approvals'
import { recordOnlyParamSchema } from '@/domain/models/api/tables/params'
import { effectJsonResponse, effectParameters } from '@/presentation/api/openapi/route-fragments'
import { type RouteSpec } from '../openapi/route-spec'

/**
 * Record routes that read a record without changing it: its call room, the
 * files of its comments, the approval requests raised on it, and the approval requests raised on a whole
 * table. Kept beside the record group's own list,
 * which spreads them in.
 */

/** The record and the call button on it. */
const callButtonParamSchema = Schema.Struct({
  recordId: Schema.String.annotate({ description: 'Record identifier' }),
  fieldName: Schema.String.annotate({ description: 'Name of the call button field' }),
})

/** A comment and one of its files. */
const commentFileParamSchema = Schema.Struct({
  recordId: Schema.String.annotate({ description: 'Record identifier' }),
  commentId: Schema.String.annotate({ description: 'Comment identifier' }),
  attachmentId: Schema.String.annotate({ description: 'Attachment identifier' }),
})

/** `?width=`: an image's thumbnail width, in pixels. */
const commentFileQuerySchema = Schema.Struct({
  width: Schema.optional(
    Schema.String.annotate({
      description: "An image's thumbnail width in pixels, served as WebP",
    })
  ),
})

const errorResponse = (description: string) => effectJsonResponse(errorResponseSchema, description)

export const recordReadExtraRoutes: readonly RouteSpec[] = [
  {
    method: 'get',
    pathTemplate: '/api/tables/{tableSlug}/records/{recordId}/buttons/{fieldName}/call',
    summary: "Open a record's call",
    description:
      "Redirects to the record's room on the operator's video service (`VIDEO_ROOM_URL`), for a button field with `action: 'call'`. One room per record and button, the same for every reader, named so it cannot be worked out from the record id. No video service configured, a field that is not a call button, a record the caller may not read, and a button its `visibleWhen` hides or its `disabledWhen` holds all answer 404.",
    operationIdBase: 'openRecordCall',
    parameters: effectParameters(callButtonParamSchema, 'path'),
    responses: {
      302: { description: "Redirect to the record's room on the video service" },
      401: errorResponse('Unauthorized'),
      404: errorResponse('Record or call button not found, or the caller may not read it'),
    },
  },
  {
    method: 'get',
    pathTemplate: '/api/tables/{tableSlug}/records/{recordId}/approvals',
    summary: 'List the approvals raised on a record',
    description:
      'The approval requests automations raised on the record, newest first: each with its automation, its status, whether it locks the record, the message its approvers were shown, when it was raised and decided, and the display name of the approver whose answer decided it. Answered to whoever may read the record; anyone else is answered 404.',
    operationIdBase: 'listRecordApprovals',
    parameters: effectParameters(recordOnlyParamSchema, 'path'),
    responses: {
      200: effectJsonResponse(recordApprovalsResponseSchema, 'The approval requests'),
      401: errorResponse('Unauthorized'),
      404: errorResponse('Record not found, or the caller may not read it'),
    },
  },
  {
    method: 'get',
    pathTemplate:
      '/api/tables/{tableSlug}/records/{recordId}/comments/{commentId}/attachments/{attachmentId}',
    summary: "Download a comment's file",
    description:
      "A file attached to a comment, served as the type its content was judged to be when it was stored. `?width=` answers an image's thumbnail as WebP. Answered to whoever may read the comment; anyone else, a visitor included, is answered 404.",
    operationIdBase: 'getCommentAttachment',
    parameters: [
      ...effectParameters(commentFileParamSchema, 'path'),
      ...effectParameters(commentFileQuerySchema, 'query'),
    ],
    responses: {
      200: { description: 'The file' },
      404: errorResponse('Comment or file not found, or the caller may not read it'),
    },
  },
  {
    method: 'get',
    pathTemplate: '/api/tables/{tableSlug}/approvals',
    summary: 'List the approvals raised on a table',
    description:
      'The approval requests automations raised on the whole table, newest first: each with its automation, its status, whether it freezes its tables now, every table it names, the message its approvers were shown, when it was raised and decided, and the display name of the approver whose answer decided it. Answered to whoever may read the table; anyone else is answered 404.',
    operationIdBase: 'listTableApprovals',
    responses: {
      200: effectJsonResponse(tableApprovalsResponseSchema, 'The approval requests'),
      401: errorResponse('Unauthorized'),
      404: errorResponse('Table not found, or the caller may not read it'),
    },
  },
]
