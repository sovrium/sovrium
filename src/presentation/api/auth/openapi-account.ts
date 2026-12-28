/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Schema } from 'effect'
import {
  accountDeleteCancelledResponseSchema,
  accountDeleteRequestSchema,
  accountDeleteScheduledResponseSchema,
  accountExportResponseSchema,
} from '@/domain/models/api/auth/account/account'
import {
  connectedAppAccessRequestSchema,
  connectedAppDisconnectResponseSchema,
  connectedAppRowSchema,
  connectedAppsResponseSchema,
} from '@/domain/models/api/auth/connected-apps'
import { accountDeletionRefusalResponseSchema } from '@/domain/models/api/auth/organization-surfaces'
import { errorResponseSchema } from '@/domain/models/api/error'
import {
  effectJsonBody,
  effectJsonResponse,
  effectParameters,
} from '@/presentation/api/openapi/route-fragments'
import { type StaticGroupSpec } from '../openapi/route-spec'

const errorResponse = (description: string) => effectJsonResponse(errorResponseSchema, description)

const connectionIdParam = effectParameters(
  Schema.Struct({
    id: Schema.String.annotate({ description: 'The id of one of the caller’s connections' }),
  }),
  'path'
)

/** Authenticated-user account data and erasure (GDPR) route group. */
export const accountGroup: StaticGroupSpec = {
  tag: 'Account',
  tagDescription: 'Authenticated-user account data and erasure (GDPR) endpoints',
  routes: [
    {
      method: 'get',
      pathTemplate: '/api/account/export',
      summary: 'Export account data',
      description:
        'Returns a full personal-data export for the authenticated user (GDPR Art. 15 and 20).',
      operationIdBase: 'getAccountExport',
      responses: {
        200: effectJsonResponse(accountExportResponseSchema, 'Personal data export'),
        401: errorResponse('Not authenticated'),
      },
    },
    {
      method: 'post',
      pathTemplate: '/api/account/delete',
      summary: 'Schedule or cancel account deletion',
      description: 'Schedules erasure of the authenticated account, or cancels a pending erasure.',
      operationIdBase: 'postAccountDelete',

      request: { body: effectJsonBody(accountDeleteRequestSchema) },
      responses: {
        200: effectJsonResponse(accountDeleteCancelledResponseSchema, 'Pending erasure cancelled'),
        202: effectJsonResponse(accountDeleteScheduledResponseSchema, 'Erasure scheduled'),
        400: errorResponse('Request matches neither the confirm nor the cancel shape'),
        401: errorResponse('Not authenticated'),
        409: effectJsonResponse(
          Schema.Union([accountDeletionRefusalResponseSchema, errorResponseSchema]),
          'The caller is the last admin who can sign in, or the last owner of open organisations, then named with `reason` last-owner; nothing is scheduled'
        ),
      },
    },
    {
      method: 'get',
      pathTemplate: '/api/account/connected-apps',
      summary: 'List connected AI clients',
      description:
        'The AI clients the authenticated user has connected to her account, newest first: who vouches for each, when she connected it, when it last obtained access, her role and the tables open to AI it reaches. No token, secret or scope.',
      operationIdBase: 'getAccountConnectedApps',
      responses: {
        200: effectJsonResponse(connectedAppsResponseSchema, 'The caller’s connections'),
        401: errorResponse('Not authenticated'),
      },
    },
    {
      method: 'delete',
      pathTemplate: '/api/account/connected-apps/{id}',
      summary: 'Disconnect an AI client',
      description:
        'Ends one of the caller’s connections: her consent is removed, the refresh tokens are revoked, and the access tokens the client still holds are refused on their next call.',
      operationIdBase: 'deleteAccountConnectedApp',
      parameters: connectionIdParam,
      responses: {
        200: effectJsonResponse(connectedAppDisconnectResponseSchema, 'The connection has ended'),
        401: errorResponse('Not authenticated'),
        404: errorResponse('Not one of the caller’s connections'),
      },
    },
    {
      method: 'patch',
      pathTemplate: '/api/account/connected-apps/{id}',
      summary: 'Change what an AI client may do',
      description:
        'Changes what one of the caller’s connections may do, `read` (only the tools that change nothing) or `full` (read and change), without reconnecting. The client sees the change on its next call with the token it already holds.',
      operationIdBase: 'patchAccountConnectedApp',
      parameters: connectionIdParam,
      request: { body: effectJsonBody(connectedAppAccessRequestSchema) },
      responses: {
        200: effectJsonResponse(connectedAppRowSchema, 'The connection, as it now stands'),
        400: errorResponse('The access is neither `read` nor `full`'),
        401: errorResponse('Not authenticated'),
        404: errorResponse('Not one of the caller’s connections'),
      },
    },
    {
      method: 'post',
      pathTemplate: '/api/account/purge-due',
      summary: 'Purge accounts past their erasure grace period',
      description:
        'Internal scheduler endpoint. Requires the X-Internal-Scheduler-Token header. Returns 404 when the token is unset or invalid (anti-enumeration).',
      operationIdBase: 'postAccountPurgeDue',
      responses: {
        200: effectJsonResponse(
          Schema.Struct({
            status: Schema.String.annotate({ description: 'Purge outcome' }),
            purgedCount: Schema.Finite.annotate({ description: 'Number of accounts purged' }),
          }),
          'Purge completed'
        ),
        404: errorResponse('Scheduler token unset or invalid'),
      },
    },
  ],
}
