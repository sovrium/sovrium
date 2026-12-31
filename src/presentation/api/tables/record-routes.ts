/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { aggregateRecordsQuerySchema } from '@/domain/models/api/tables/aggregate'
import { updateCommentRequestSchema } from '@/domain/models/api/tables/comments'
import { getRecordQuerySchema, listRecordsQuerySchema } from '@/domain/models/api/tables/params'
import {
  createRecordRequestSchema,
  updateRecordRequestSchema,
} from '@/domain/models/api/tables/records'
import { acceptsFormBody } from '@/presentation/api/middleware/json-body'
import { acceptsUploadBody } from '@/presentation/api/middleware/request-body-limit'
import { conditionalRead } from '@/presentation/api/runtime/conditional-read'
import { effectValidator } from '@/presentation/api/runtime/effect-validator'
import { withFormSpools } from '@/presentation/api/runtime/streamed-multipart-body'
import { handleGetRecordHistory } from './activity-handlers'
import { handleAggregateRead, refuseUnreadableTableOrView } from './aggregate-view-read'
import { handleFormBulkDelete, handleFormBulkUpdate } from './bulk-form-handlers'
import { withColourUpdate } from './cell-colors-write-handlers'
import { handleGetCommentAttachment } from './comment-attachment-handler'
import { handleCommentCount } from './comment-count-handler'
import {
  handleCreateComment,
  handleDeleteComment,
  handleGetComment,
  handleListComments,
  handleMarkCommentsRead,
  handleUpdateComment,
} from './comment-handlers'
import { handleListMentionable } from './comment-mention-handler'
import { commentPostBodyLimit } from './comment-post-body'
import { servesLeanEnvelope } from './envelope-param'
import { handleLinkPreviewPicture, handleListLinkPreviews } from './link-preview-handlers'
import { servesListBody } from './list-body-param'
import { handleMarkRecordRead, handleMarkRecordUnread } from './read-state-handlers'
import { refuseUnreadableTable } from './readable-table-gate'
import { handleListRecordApprovals } from './record-approvals-handler'
import { handleInvokeRecordButton } from './record-button-handlers'
import { handleRecordCall } from './record-call-handler'
import { handleDuplicateRecord } from './record-duplicate-handler'
import {
  handleListRecords,
  handleListTrash,
  handleCreateRecord,
  handleGetRecord,
  updateRecordAnswer,
  handleFormUpdateRecord,
  handleDeleteRecord,
  handleFormDeleteRecord,
  handleRestoreRecord,
} from './record-handlers'
import { servesRecordLanguage } from './record-read-language'
import { handleSignRecordField, signRequestBodyLimit } from './record-signature-handler'
import { handleLabelRecordVersion, handleRestoreRecordVersion } from './record-version-handlers'
import { handleSheetOperations } from './sheet-operations-handler'
import { handleSubscribe } from './subscribe-handlers'
import { handleListTableApprovals } from './table-approvals-handler'
import type { PageDoors } from './record-signature-page'
import type { App } from '@/domain/models/app'
import type { Context, Hono } from 'hono'

// A single fluent Hono chain — splitting it breaks Hono's RPC client type
// inference (the chain's structure is load-bearing for the generated
// `ClientRequest` types), so the max-lines cap is waived here.
// eslint-disable-next-line max-lines-per-function -- fluent RPC chain, see above
export function chainRecordRoutesMethods<T extends Hono>(honoApp: T, app: App, doors: PageDoors) {
  return (
    honoApp
      .get(
        '/api/tables/:tableId/records',
        // A table she may not read answers as missing before its query is judged.
        refuseUnreadableTable(app),
        effectValidator('query', listRecordsQuerySchema),
        conditionalRead(),
        servesRecordLanguage(app),
        servesListBody(app),
        // `envelope=lean`: each row with its id and the envelope keys `fields` names.
        servesLeanEnvelope(),
        (c) => handleListRecords(c, app)
      )
      .get(
        '/api/tables/:tableId/aggregate',
        // Over a view, the view's grant decides, as on its records route.
        refuseUnreadableTableOrView(app),
        effectValidator('query', aggregateRecordsQuerySchema),
        conditionalRead(),
        (c) => handleAggregateRead(c, app)
      )
      .get('/api/tables/:tableId/trash', refuseUnreadableTable(app), (c) => handleListTrash(c, app))
      // The approval requests raised on the whole table, through its own read gate.
      .get('/api/tables/:tableId/approvals', refuseUnreadableTable(app), (c) =>
        handleListTableApprovals(c, app)
      )
      // The four HTML-form verbs: the only routes here that take a form post
      // (every other body must be JSON — `refuseNonJsonBody`).
      .post(
        '/api/tables/:tableId/records/bulk-delete',
        acceptsFormBody((c: Context) => handleFormBulkDelete(c, app))
      )
      .post(
        '/api/tables/:tableId/records/bulk-update',
        acceptsFormBody((c: Context) => handleFormBulkUpdate(c, app))
      )
      .post(
        '/api/tables/:tableId/records',
        effectValidator('json', createRecordRequestSchema),
        (c) => handleCreateRecord(c, app)
      )
      .get('/api/tables/:tableId/subscribe/sse', (c) => handleSubscribe(c, app))
      .get('/api/tables/:tableId/subscribe', (c) => handleSubscribe(c, app))
      .get(
        '/api/tables/:tableId/records/:recordId',
        effectValidator('query', getRecordQuerySchema),
        conditionalRead(),
        servesRecordLanguage(app),
        (c) => handleGetRecord(c, app)
      )
      .patch(
        '/api/tables/:tableId/records/:recordId',
        effectValidator('json', updateRecordRequestSchema),
        (c) => withColourUpdate(c, app, updateRecordAnswer)
      )
      .post(
        '/api/tables/:tableId/records/:recordId/update',
        acceptsFormBody(acceptsUploadBody((c: Context) => handleFormUpdateRecord(c, app)))
      )
      .delete('/api/tables/:tableId/records/:recordId', (c) => handleDeleteRecord(c, app))
      .post(
        '/api/tables/:tableId/records/:recordId/delete',
        acceptsFormBody((c: Context) => handleFormDeleteRecord(c, app))
      )
      .post('/api/tables/:tableId/records/:recordId/read', (c) => handleMarkRecordRead(c, app))
      .delete('/api/tables/:tableId/records/:recordId/read', (c) => handleMarkRecordUnread(c, app))
      .post('/api/tables/:tableId/records/:recordId/restore', (c) => handleRestoreRecord(c, app))
      .post('/api/tables/:tableId/records/:recordId/duplicate', (c) =>
        handleDuplicateRecord(c, app)
      )
      .post('/api/tables/:tableId/records/:recordId/buttons/:fieldName', (c) =>
        handleInvokeRecordButton(c, app)
      )
      // A `call` button's room on the operator's video service: a redirect, writing nothing.
      .get('/api/tables/:tableId/records/:recordId/buttons/:fieldName/call', (c) =>
        handleRecordCall(c, app)
      )
      // A signature is posted as multipart: the drawing's PNG bytes beside the consent.
      .post(
        '/api/tables/:tableId/records/:recordId/signatures/:field',
        signRequestBodyLimit,
        acceptsFormBody(acceptsUploadBody((c: Context) => handleSignRecordField(c, app, doors)))
      )
      // A batch of operations on a `sheet` field: the one road its document is written by.
      .post('/api/tables/:tableId/records/:recordId/sheets/:field/operations', (c) =>
        handleSheetOperations(c, app)
      )
      // The link previews of a stored message: reads of the server's cache,
      // through the record's own read gate; neither takes an address.
      .get('/api/tables/:tableId/records/:recordId/link-previews', (c) =>
        handleListLinkPreviews(c, app)
      )
      .get('/api/tables/:tableId/records/:recordId/link-previews/:previewId', (c) =>
        handleLinkPreviewPicture(c, app)
      )
      .get('/api/tables/:tableId/records/:recordId/history', (c) => handleGetRecordHistory(c, app))
      // A version the history keeps: restored as one update, or named.
      .post('/api/tables/:tableId/records/:recordId/history/:entryId/restore', (c) =>
        handleRestoreRecordVersion(c, app)
      )
      .put('/api/tables/:tableId/records/:recordId/history/:entryId/label', (c) =>
        handleLabelRecordVersion(c, app)
      )
      // The approval requests raised on the record, through its own read gate.
      .get('/api/tables/:tableId/records/:recordId/approvals', (c) =>
        handleListRecordApprovals(c, app)
      )
      .get('/api/tables/:tableId/records/:recordId/comments', (c) => handleListComments(c, app))
      // No route validator: the thread's sign-in, record and spam-trap gates
      // answer before the body is judged (`checkCreateCommentGate`), so a
      // malformed post cannot tell a prober which gate it reached. A post with
      // files is multipart: held to the files' own body limit and spooled as it
      // arrives for a caller who may attach, to the API's limit for anyone else.
      .post(
        '/api/tables/:tableId/records/:recordId/comments',
        commentPostBodyLimit(app),
        acceptsFormBody(
          acceptsUploadBody(withFormSpools((c: Context) => handleCreateComment(c, app)))
        )
      )
      .post('/api/tables/:tableId/records/:recordId/comments/read', (c) =>
        handleMarkCommentsRead(c, app)
      )
      // Registered BEFORE `/comments/:commentId`, which would otherwise read
      // `mentionable` or `count` as a comment id.
      .get('/api/tables/:tableId/records/:recordId/comments/count', (c) =>
        handleCommentCount(c, app)
      )
      .get('/api/tables/:tableId/records/:recordId/comments/mentionable', (c) =>
        handleListMentionable(c, app)
      )
      .get('/api/tables/:tableId/records/:recordId/comments/:commentId', (c) =>
        handleGetComment(c, app)
      )
      .get(
        '/api/tables/:tableId/records/:recordId/comments/:commentId/attachments/:attachmentId',
        (c) => handleGetCommentAttachment(c, app)
      )
      // The table's read gate before the body is judged: a table its caller
      // may not read answers a malformed edit as it answers an unknown table.
      .patch(
        '/api/tables/:tableId/records/:recordId/comments/:commentId',
        refuseUnreadableTable(app),
        effectValidator('json', updateCommentRequestSchema),
        (c) => handleUpdateComment(c, app)
      )
      .delete('/api/tables/:tableId/records/:recordId/comments/:commentId', (c) =>
        handleDeleteComment(c, app)
      )
  )
}
