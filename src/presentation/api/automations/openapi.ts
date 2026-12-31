/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Schema } from 'effect'
import {
  cancelRunResponseSchema,
  formActionRequestSchema,
  listAutomationApprovalsQuerySchema,
  listAutomationApprovalsResponseSchema,
  listAutomationsResponseSchema,
  listRunsQuerySchema,
  listRunsResponseSchema,
  pressResponseSchema,
  replayRunAcceptedResponseSchema,
  replayRunRequestSchema,
  resolveApprovalResponseSchema,
  runDetailSchema,
  triggerAcceptedResponseSchema,
  triggerResponseSchema,
  webhookAcceptedResponseSchema,
  webhookDeduplicatedResponseSchema,
  webhookDefaultResponseSchema,
  webhookHeldResponseSchema,
  webhookImmediateResponseSchema,
} from '@/domain/models/api/automations'
import { errorResponseSchema } from '@/domain/models/api/error'
import {
  effectJsonBody,
  effectJsonResponse,
  effectParameters,
  effectSchema,
} from '@/presentation/api/openapi/route-fragments'
import { type ResourceGroupSpec, type RouteSpec, type StaticGroupSpec } from '../openapi/route-spec'

/**
 * Automation routes — split into a per-automation group (triggers + named run
 * history, resource-scoped to `app.automations`, tagged `Automation: <name>`)
 * and a static run-management group keyed by run id.
 */

const errorResponse = (description: string) => effectJsonResponse(errorResponseSchema, description)

/** Path parameters of the two approval-resolution endpoints. */
const resolveApprovalPathSchema = Schema.Struct({
  runId: Schema.String.annotate({ description: 'Id of the run paused on the request' }),
  approvalId: Schema.String.annotate({ description: 'Id of the approval request' }),
})

const routes: readonly RouteSpec[] = [
  {
    method: 'post',
    pathTemplate: '/api/automations/{automationSlug}/webhook',
    summary: 'Trigger an automation via webhook',
    description:
      'Triggers the automation through its webhook. Accepts GET, POST, PUT, PATCH, and DELETE; the request shape is governed by the automation trigger configuration.',
    operationIdBase: 'triggerAutomationWebhook',
    request: {
      body: { content: { 'application/json': { schema: effectSchema(Schema.Unknown) } } },
    },
    responses: {
      200: effectJsonResponse(
        Schema.Union([webhookDefaultResponseSchema, webhookDeduplicatedResponseSchema]),
        'Synchronous run: the run id and status. A `webhook/response` action or `trigger.response` replaces this body with the one it declares. A duplicate of a recent request is dropped and answers `deduplicated: true`, naming no run.'
      ),
      202: effectJsonResponse(
        Schema.Union([
          webhookAcceptedResponseSchema,
          webhookImmediateResponseSchema,
          webhookHeldResponseSchema,
        ]),
        'Accepted: with `respondImmediately`, the run id at once; otherwise the run id and status (`queued` or `running`) when the run had not ended within the request budget, or `held` when flood protection holds the start. Read the run at GET /api/automations/runs/{id}'
      ),
      400: errorResponse('Invalid request or validation failed'),
      401: errorResponse('Unauthorized'),
      404: errorResponse('Automation not found'),
      405: errorResponse('Method not allowed'),
      429: errorResponse('Rate limited'),
      500: errorResponse('Internal error'),
    },
  },
  {
    method: 'post',
    pathTemplate: '/api/automations/{automationSlug}/trigger',
    summary: 'Trigger an automation manually',
    description:
      'Manually triggers the automation with an optional free-form input payload. A run still queued or running when the request budget runs out is answered 202 with its run id and status, and completes in the background.',
    operationIdBase: 'triggerAutomationManually',
    request: {
      body: { content: { 'application/json': { schema: effectSchema(Schema.Unknown) } } },
    },
    responses: {
      200: effectJsonResponse(triggerResponseSchema, 'Run result'),
      202: effectJsonResponse(
        triggerAcceptedResponseSchema,
        'Accepted: the run had not ended within the request budget; read it at GET /api/automations/runs/{runId}'
      ),
      400: errorResponse('Invalid request'),
      404: errorResponse(
        "Automation not found: an unknown name, or a caller without the trigger's role or none"
      ),
      500: errorResponse('Internal error'),
    },
  },
  {
    method: 'post',
    pathTemplate: '/api/automations/{automationSlug}/form-action',
    summary: 'Trigger an automation form action',
    description:
      "Runs a manual automation a page component names, under that page's access rule and the trigger's declared role, while it is neither paused nor disabled. A signed-in caller is recorded as the run's starter. A run still queued or running when the request budget runs out is answered 202 with its run id and status, and completes in the background. Any other automation answers as an unknown name. A row action or a record-bound button names the record it was pressed on in `press`: the control's `visibleWhen` and `disabledWhen` are judged on that record, an unknown or unreadable record or a control that does not run this automation answers as an unknown name, and a disabled control answers 409 `ACTION_DISABLED` with its reason. A press with no `press` is not judged by them.",
    operationIdBase: 'triggerAutomationFormAction',
    request: {
      body: {
        content: {
          'application/json': { schema: effectSchema(formActionRequestSchema) },
        },
      },
    },
    responses: {
      200: effectJsonResponse(pressResponseSchema, 'Run result'),
      202: effectJsonResponse(
        triggerAcceptedResponseSchema,
        'Accepted: the run had not ended within the request budget; read it at GET /api/automations/runs/{runId}'
      ),
      400: errorResponse('Invalid request'),
      404: errorResponse('Automation not found'),
      409: errorResponse('The pressed control is disabled on this record'),
      500: errorResponse('Internal error'),
    },
  },
  {
    method: 'get',
    pathTemplate: '/api/automations/{automationSlug}/runs',
    summary: 'List runs for an automation',
    description: 'Returns the run history for the automation.',
    operationIdBase: 'listAutomationRunsByName',
    responses: {
      200: effectJsonResponse(Schema.Array(runDetailSchema), 'Run list'),
      400: errorResponse('Invalid request'),
      404: errorResponse('Automation not found'),
    },
  },
  {
    method: 'post',
    pathTemplate: '/api/automations/{automationSlug}/runs/{id}/replay',
    summary: 'Replay an automation run',
    description: 'Replays a previous run of the automation, optionally from a specific step.',
    operationIdBase: 'replayAutomationRun',

    parameters: effectParameters(
      Schema.Struct({
        id: Schema.String.annotate({ description: 'Run identifier' }),
      }),
      'path'
    ),
    request: { body: effectJsonBody(replayRunRequestSchema) },
    responses: {
      200: effectJsonResponse(triggerResponseSchema, 'Replay run result'),
      400: errorResponse('Invalid request'),
      401: errorResponse('Not signed in'),
      403: errorResponse("New trigger data is an admin's alone"),
      404: errorResponse('Run not found'),
      409: errorResponse('The run kept no trigger data to replay (`history: minimal`)'),
      500: errorResponse('Internal error'),
    },
  },
]

/** Per-automation route group — resource-scoped to the configured automations. */
export const automationGroupSpec: ResourceGroupSpec = {
  tagPrefix: 'Automation',
  genericTag: 'Automations',
  genericTagDescription: 'Automation trigger and run endpoints',
  collection: (app) => app.automations ?? [],
  resourcePlaceholder: '{automationSlug}',
  genericPlaceholder: '{name}',
  genericParamName: 'name',
  routes,
}

/** Automation collection and run-management routes — not scoped to one automation. */
export const automationCollectionGroup: StaticGroupSpec = {
  tag: 'Automations',
  tagDescription: 'Automation trigger and run endpoints',
  routes: [
    {
      method: 'get',
      pathTemplate: '/api/automations',
      summary: 'List automations',
      description: 'Returns all configured automations with their trigger summary.',
      operationIdBase: 'listAutomations',
      responses: {
        200: effectJsonResponse(listAutomationsResponseSchema, 'Automation list'),
      },
    },
    {
      method: 'get',
      pathTemplate: '/api/automations/runs',
      summary: 'List automation runs',
      description: 'Returns paginated automation runs across all automations.',
      operationIdBase: 'listAutomationRuns',

      parameters: effectParameters(listRunsQuerySchema, 'query'),
      responses: {
        200: effectJsonResponse(listRunsResponseSchema, 'Run list'),
      },
    },
    {
      method: 'get',
      pathTemplate: '/api/automations/runs/{id}',
      summary: 'Get an automation run',
      description: 'Returns the full detail of a single automation run.',
      operationIdBase: 'getAutomationRunDetail',

      parameters: effectParameters(
        Schema.Struct({
          id: Schema.String.annotate({ description: 'Run identifier' }),
        }),
        'path'
      ),
      responses: {
        200: effectJsonResponse(runDetailSchema, 'Run detail'),
        400: errorResponse('Invalid request'),
        404: errorResponse('Run not found'),
      },
    },
    {
      method: 'post',
      pathTemplate: '/api/automations/runs/{id}/replay',
      summary: 'Replay an automation run by id',
      description: 'Replays an automation run identified by its run id.',
      operationIdBase: 'replayAutomationRunById',

      parameters: effectParameters(
        Schema.Struct({
          id: Schema.String.annotate({ description: 'Run identifier' }),
        }),
        'path'
      ),
      request: { body: effectJsonBody(replayRunRequestSchema) },
      responses: {
        200: effectJsonResponse(replayRunAcceptedResponseSchema, 'Replay accepted'),
        400: errorResponse('Invalid request'),
        401: errorResponse('Not signed in'),
        403: errorResponse("New trigger data is an admin's alone"),
        404: errorResponse('Run not found'),
        409: errorResponse('The run kept no trigger data to replay (`history: minimal`)'),
        500: errorResponse('Internal error'),
      },
    },
    {
      method: 'get',
      pathTemplate: '/api/automations/approvals',
      summary: 'List automation approval requests',
      description:
        'Returns the approval requests the signed-in caller may resolve, newest first: those naming all-admins when the caller holds an admin-tier role, and those naming the caller by email or by role. Each row carries the runId and approvalId the approve and reject endpoints take.',
      operationIdBase: 'listAutomationApprovals',

      parameters: effectParameters(listAutomationApprovalsQuerySchema, 'query'),
      responses: {
        200: effectJsonResponse(listAutomationApprovalsResponseSchema, 'Approval requests'),
        400: errorResponse('Invalid status'),
        401: errorResponse('Not signed in'),
      },
    },
    ...(['approve', 'reject'] as const).map((decision): RouteSpec => ({
      method: 'post',
      pathTemplate: `/api/automations/runs/{runId}/approvals/{approvalId}/${decision}`,
      summary:
        decision === 'approve' ? 'Approve an approval request' : 'Reject an approval request',
      description:
        (decision === 'approve'
          ? 'Approves the request a paused run waits on; the actions after the approval step run. '
          : 'Rejects the request a paused run waits on; the run ends as rejected and the actions after the approval step never run. ') +
        'Only an approver the request names may resolve it: any admin-tier role for all-admins, otherwise a caller whose email (case ignored) or role the request lists. Anyone else receives 404, as for a request that does not exist.',
      operationIdBase: decision === 'approve' ? 'approveAutomationRun' : 'rejectAutomationRun',
      parameters: effectParameters(resolveApprovalPathSchema, 'path'),
      responses: {
        200: effectJsonResponse(resolveApprovalResponseSchema, 'Request resolved'),
        401: errorResponse('Not signed in'),
        404: errorResponse('No such request, or the caller is not one of its approvers'),
        409: errorResponse('The request was already resolved'),
      },
    })),
    {
      method: 'post',
      pathTemplate: '/api/automations/runs/{id}/cancel',
      summary: 'Cancel an automation run',
      description:
        'Cancels a run that is queued, running or waiting for an approval, rejecting its pending approval request. A run that already ended is refused with 409.',
      operationIdBase: 'cancelAutomationRun',

      parameters: effectParameters(
        Schema.Struct({
          id: Schema.String.annotate({ description: 'Run identifier' }),
        }),
        'path'
      ),
      responses: {
        200: effectJsonResponse(cancelRunResponseSchema, 'Run cancelled'),
        400: errorResponse('Invalid request'),
        404: errorResponse('Run not found'),
        409: errorResponse('The run already ended'),
      },
    },
  ],
}
