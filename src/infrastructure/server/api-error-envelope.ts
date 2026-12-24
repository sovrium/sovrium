/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The canonical `/api/*` error envelope built by the LAST-RESORT boundary.
 *
 * Extracted from `server.ts` because `createHonoApp`'s `.onError` is the only
 * caller, and the status-to-code mapping is a table a reader should be able to
 * find without reading a composition root.
 */

import { HTTPException } from 'hono/http-exception'
import type { ApiErrorCode, ErrorResponse } from '@/domain/models/api/error'

/** Whether a request path belongs to the machine-facing `/api/*` surface. */
export const isApiPath = (path: string): boolean => path === '/api' || path.startsWith('/api/')

/**
 * Canonical `errorResponseSchema` code for an HTTP status.
 *
 * Keyed on status rather than on the thrown value because `.onError` is the
 * LAST-RESORT boundary: by the time an error reaches it, the only reliable
 * signal is the status an `HTTPException` chose (routes that know more return
 * their envelope directly via the `auth-helpers` helpers). 504 is the
 * deadline's answer, `GATEWAY_TIMEOUT`: the request took too long, which a
 * retry does not cure; `503` alone says "busy, come back later".
 */
const API_ERROR_CODE_BY_STATUS: Readonly<Record<number, ApiErrorCode>> = {
  400: 'BAD_REQUEST',
  401: 'UNAUTHORIZED',
  403: 'FORBIDDEN',
  404: 'NOT_FOUND',
  409: 'CONFLICT',
  413: 'PAYLOAD_TOO_LARGE',
  415: 'UNSUPPORTED_MEDIA_TYPE',
  429: 'RATE_LIMITED',
  503: 'SERVICE_UNAVAILABLE',
  504: 'GATEWAY_TIMEOUT',
}

export const apiErrorCodeForStatus = (status: number): ApiErrorCode =>
  API_ERROR_CODE_BY_STATUS[status] ?? 'INTERNAL_ERROR'

/**
 * Operator-safe message for the `/api/*` envelope.
 *
 * An `HTTPException`'s message is deliberate, caller-authored text (e.g.
 * `hono/timeout`'s "Gateway Timeout"), so it is safe to surface. An unexpected
 * throw's message is NOT — it can carry a stack, a query, or a connection
 * string — so it is replaced with a fixed string (S4: never return raw
 * internals). The full error still reaches the logs and the telemetry backend.
 */
export const apiErrorMessage = (error: unknown, status: number): string => {
  if (error instanceof HTTPException && error.message.length > 0) return error.message
  return status === 500 ? 'Internal server error' : 'Request failed'
}

/**
 * The `503` body a listener answers with in the app's place: while the
 * database is unreachable (the degraded listener) or once a request outlives
 * the idle guard. The message is a fixed sentence chosen by the caller, never
 * an error's text, so nothing of a handler or a driver reaches the client.
 */
export const serviceUnavailableBody = (message: string): ErrorResponse => ({
  success: false,
  message,
  code: 'SERVICE_UNAVAILABLE',
})
