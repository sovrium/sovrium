/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Schema } from 'effect'
import {
  connectionCallbackResponseSchema,
  connectionCredentialRequestBodySchema,
  connectionCredentialRequestResponseSchema,
  connectionDisconnectResponseSchema,
  connectionStatusResponseSchema,
  connectionUsersResponseSchema,
} from '@/domain/models/api/connections'
import { errorResponseSchema } from '@/domain/models/api/error'
import {
  effectJsonBody,
  effectJsonResponse,
  effectParameters,
} from '@/presentation/api/openapi/route-fragments'
import { type ResourceGroupSpec, type RouteSpec } from '../openapi/route-spec'

/**
 * Connection routes — resource-scoped to `app.connections`. Each configured
 * connection expands into a concrete copy of every route below, tagged
 * `Connection: <name>`.
 */

const errorResponse = (description: string) => effectJsonResponse(errorResponseSchema, description)

const routes: readonly RouteSpec[] = [
  {
    method: 'get',
    pathTemplate: '/api/connections/{connectionSlug}/authorize',
    summary: 'Start an OAuth authorization',
    description: 'Redirects to the external provider OAuth authorize URL.',
    operationIdBase: 'authorizeConnection',
    responses: {
      302: { description: 'Redirect to the provider authorize URL' },
      400: errorResponse('Invalid connection or not an OAuth2 connection'),
      401: errorResponse('Not authenticated'),
      404: errorResponse('Connection not found'),
      500: errorResponse('Failed to save OAuth state'),
    },
  },
  {
    method: 'post',
    pathTemplate: '/api/connections/{connectionSlug}/authorize',
    summary: "Press a credential request link's button",
    description:
      "The button of the page a credential request link opens: a form post (`application/x-www-form-urlencoded`) carrying the link's secret in the `request` field. Checks the link and the connection's configuration, uses nothing up, leaves a cookie binding the consent to this browser, and answers an HTML page that moves the browser on to the provider's consent screen at once and links to it. Every other answer is an HTML page too.",
    operationIdBase: 'pressConnectionCredentialRequest',
    responses: {
      200: { description: "A page moving on to the provider's consent screen (HTML)" },
      404: { description: 'The link no longer works (an HTML page)' },
      429: { description: 'Too many attempts from this address (an HTML page)' },
      503: { description: 'The connection cannot be authorised now (an HTML page)' },
    },
  },
  {
    method: 'post',
    pathTemplate: '/api/connections/{connectionSlug}/credential-requests',
    summary: 'Ask for a credential request link',
    description:
      "Answers, once, a link that lets someone outside the team authorise this app-scoped OAuth2 connection before it expires (one hour to seven days, 72 hours by default), and revokes the connection's earlier unused links. Completing it replaces the token the connection held. Admins who may edit operations only, with a passkey session when the app requires one for admins; anyone else, a connection with another scope or type, and an unknown connection are answered 404. Opening the link (`authorize?request=…`) needs no session and shows a page that uses nothing up; a used, expired, revoked or unknown link shows a page answered 404.",
    operationIdBase: 'createConnectionCredentialRequest',
    request: { body: effectJsonBody(connectionCredentialRequestBodySchema) },
    responses: {
      201: effectJsonResponse(connectionCredentialRequestResponseSchema, 'The link, shown once'),
      400: errorResponse('expiresIn is not one hour to seven days'),
      404: errorResponse('Connection not found'),
    },
  },
  {
    method: 'get',
    pathTemplate: '/api/connections/{connectionSlug}/callback',
    summary: 'Handle the OAuth callback',
    description: 'Completes the OAuth flow using the provider authorization code.',
    operationIdBase: 'handleConnectionOAuthCallback',

    parameters: effectParameters(
      Schema.Struct({
        code: Schema.String.annotate({ description: 'OAuth authorization code' }),
        state: Schema.String.annotate({ description: 'OAuth state token' }),
      }),
      'query'
    ),
    responses: {
      200: effectJsonResponse(connectionCallbackResponseSchema, 'Connection established'),
      400: errorResponse('Missing or mismatched code/state'),
      401: errorResponse('Not authenticated'),
      404: errorResponse('Connection not found'),
      500: errorResponse('Failed to persist the connection'),
      502: errorResponse('Token exchange with the provider failed'),
    },
  },
  {
    method: 'get',
    pathTemplate: '/api/connections/{connectionSlug}/status',
    summary: 'Get connection status',
    description: 'Returns the current OAuth connection status for the authenticated user.',
    operationIdBase: 'getConnectionStatus',
    responses: {
      200: effectJsonResponse(connectionStatusResponseSchema, 'Connection status'),
      400: errorResponse('Connection name required'),
      401: errorResponse('Not authenticated'),
      404: errorResponse('Connection not found'),
      500: errorResponse('Failed to look up status'),
    },
  },
  {
    method: 'get',
    pathTemplate: '/api/connections/{connectionSlug}/users',
    summary: 'List connection users',
    description: 'Returns the users connected to this OAuth connection. Requires admin role.',
    operationIdBase: 'listConnectionUsers',
    responses: {
      200: effectJsonResponse(connectionUsersResponseSchema, 'Connected users'),
      400: errorResponse('Invalid connection or not an OAuth2 connection'),
      401: errorResponse('Not authenticated'),
      404: errorResponse('Connection not found'),
      500: errorResponse('Failed to list users'),
    },
  },
  {
    method: 'delete',
    pathTemplate: '/api/connections/{connectionSlug}/disconnect',
    summary: 'Disconnect a connection',
    description: 'Removes the stored OAuth tokens for the authenticated user.',
    operationIdBase: 'disconnectConnection',
    responses: {
      200: effectJsonResponse(connectionDisconnectResponseSchema, 'Connection disconnected'),
      400: errorResponse('Connection name required'),
      401: errorResponse('Not authenticated'),
      404: errorResponse('Connection not found'),
      500: errorResponse('Failed to disconnect'),
    },
  },
]

/** Connection route group — resource-scoped to the configured connections. */
export const connectionGroupSpec: ResourceGroupSpec = {
  tagPrefix: 'Connection',
  genericTag: 'Connections',
  genericTagDescription: 'External service connection (OAuth) endpoints',
  collection: (app) => app.connections ?? [],
  resourcePlaceholder: '{connectionSlug}',
  genericPlaceholder: '{name}',
  genericParamName: 'name',
  routes,
}
