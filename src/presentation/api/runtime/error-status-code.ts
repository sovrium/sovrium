/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import type { ContentfulStatusCode } from 'hono/utils/http-status'

/**
 * Sanitized error codes for client responses
 *
 * These codes are safe to expose to clients and map to standard HTTP status codes.
 */
export type ErrorCode =
  | 'UNAUTHORIZED'
  | 'FORBIDDEN'
  | 'NOT_FOUND'
  | 'VALIDATION_ERROR'
  | 'DATA_PROTECTION_BLOCKED'
  | 'CONFLICT'
  | 'RECORD_EVENT_DEPTH_LIMIT'
  | 'RATE_LIMITED'
  | 'INTERNAL_ERROR'
  | 'SERVICE_UNAVAILABLE'
  | 'GATEWAY_TIMEOUT'
  | 'PASSWORD_BREACHED'
  | 'PASSWORD_CHECK_UNAVAILABLE'
  | 'ALREADY_SIGNED_IN'
  | 'ROLE_RESERVED_FOR_GUESTS'
  | 'CANNOT_IMPERSONATE_GUEST'
  | 'PHONE_NUMBER_INVALID'
  | 'PHONE_NUMBER_NOT_ALLOWED'
  | 'PHONE_CODE_INVALID'
  | 'TOO_MANY_CODES'
  | 'PHONE_NUMBER_UNAVAILABLE'
  | 'SMS_UNAVAILABLE'
  | 'SOURCE_UNAVAILABLE'
  | 'SOURCE_REFUSED_WRITE'

/** The HTTP status each sanitized error code answers with. */
const STATUS_BY_CODE: Readonly<Record<ErrorCode, ContentfulStatusCode>> = {
  UNAUTHORIZED: 401,
  FORBIDDEN: 403,
  NOT_FOUND: 404,
  VALIDATION_ERROR: 400,
  DATA_PROTECTION_BLOCKED: 400,
  CONFLICT: 409,
  RECORD_EVENT_DEPTH_LIMIT: 409,
  RATE_LIMITED: 429,
  INTERNAL_ERROR: 500,
  SERVICE_UNAVAILABLE: 503,
  // A statement stopped before it finished: the request's deadline answer.
  GATEWAY_TIMEOUT: 504,
  // A new password the operator's breach list holds, or could not be checked against.
  PASSWORD_BREACHED: 400,
  PASSWORD_CHECK_UNAVAILABLE: 400,
  // A guest sign-in sent with a session already open.
  ALREADY_SIGNED_IN: 400,
  // A road other than a guest sign-in giving the guest role of the anonymous strategy.
  ROLE_RESERVED_FOR_GUESTS: 400,
  // An administrator acting as a guest account.
  CANNOT_IMPERSONATE_GUEST: 400,
  // Sign-in by texted code: a number not in international form, or outside the allowed calling codes.
  PHONE_NUMBER_INVALID: 400,
  PHONE_NUMBER_NOT_ALLOWED: 400,
  // Every texted code refused, whatever the reason, answers alike.
  PHONE_CODE_INVALID: 400,
  TOO_MANY_CODES: 429,
  // A number confirmed on another account, answered only after its right code.
  PHONE_NUMBER_UNAVAILABLE: 409,
  // The operator's SMS gateway did not take the code.
  SMS_UNAVAILABLE: 503,
  // A table whose rows live in an outside database that cannot be reached or used now.
  SOURCE_UNAVAILABLE: 503,
  // A write the outside database refused on one of its own constraints.
  SOURCE_REFUSED_WRITE: 409,
}

/**
 * Get HTTP status code for error code
 *
 * Maps sanitized error codes to appropriate HTTP status codes.
 *
 * @param code - The error code
 * @returns HTTP status code
 */
export function getStatusCode(code: ErrorCode): ContentfulStatusCode {
  return STATUS_BY_CODE[code]
}
