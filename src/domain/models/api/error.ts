/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Schema } from 'effect'
import { optionalField } from '@/domain/kernel/config-parsing/optional-field'

/**
 * Field validation error schema
 *
 * Represents one refusal of a request, attributed to a field when one can be
 * named. A business rule broken by a delete has no field to point at, so its
 * entry carries `rule` and `message` alone.
 */
export const fieldErrorSchema = Schema.Struct({
  field: optionalField(
    Schema.String.annotate({
      description:
        'Field name that failed validation; absent when the refusal concerns the whole record (a business rule refusing a delete) or names a field the caller may not read',
    })
  ),
  message: Schema.String.annotate({ description: 'Human-readable error message' }),
  code: optionalField(Schema.String.annotate({ description: 'Machine-readable error code' })),
  rule: optionalField(
    Schema.String.annotate({
      description: "Name of the table's business rule the write broke, when a rule refused it",
    })
  ),
  index: optionalField(
    Schema.Finite.annotate({
      description: 'Position of the refused record in a batch request, counted from 0',
    })
  ),
  recordId: optionalField(
    Schema.String.annotate({ description: 'Id of the refused record in a batch request' })
  ),
}).annotate({ identifier: 'FieldError' })

/**
 * Validation error response schema
 *
 * Used for 400 Bad Request responses with field-level errors.
 */
export const validationErrorResponseSchema = Schema.Struct({
  success: Schema.Literal(false).annotate({ description: 'Operation failed' }),
  message: Schema.String.annotate({ description: 'General error message' }),
  code: Schema.Literal('VALIDATION_ERROR').annotate({ description: 'Error type code' }),
  errors: Schema.Array(fieldErrorSchema).annotate({
    description: 'List of field-level validation errors',
  }),
}).annotate({ identifier: 'ValidationErrorResponse' })

/**
 * Generic error response schema
 *
 * Used for non-validation errors (401, 403, 404, 500, etc).
 */
export const errorResponseSchema = Schema.Struct({
  success: Schema.Literal(false).annotate({ description: 'Operation failed' }),
  error: optionalField(Schema.String.annotate({ description: 'Error type identifier' })),
  message: Schema.String.annotate({ description: 'Human-readable error message' }),
  code: Schema.Literals([
    'UNAUTHORIZED',
    'FORBIDDEN',
    'NOT_FOUND',
    'VALIDATION_ERROR',
    'BAD_REQUEST',
    'CONFLICT',
    'PAYLOAD_TOO_LARGE',
    // A body not declared as JSON, sent to a JSON route. Distinct from
    // BAD_REQUEST because the repair differs: the body may be perfectly well
    // formed, and only its `Content-Type` has to change.
    'UNSUPPORTED_MEDIA_TYPE',
    'RATE_LIMITED',
    'INTERNAL_ERROR',
    'SERVICE_UNAVAILABLE',
    'STORAGE_ERROR',
    // `download-response.ts` `transformFailureResponse` emits this literal on the 500
    // image-transform-failure path. Folding it into the generic STORAGE_ERROR
    // would lose a distinguishable failure ("the encoder ran and failed") — the
    // only signal that separates it from an unreachable object store.
    'TRANSFORM_ERROR',
    // Declared, never sent: a failed query answers 500 INTERNAL_ERROR through
    // the canonical envelope. Kept so a client matching on it keeps decoding;
    // removing a published member goes through deprecation first.
    'DATABASE_ERROR',
    'QUOTA_EXCEEDED',
    // Nine codes, admitted for two distinct reasons.
    //
    // The first six are on the wire, and the published contract must describe
    // the responses the runtime sends. Each survives the "could the status alone carry this?" test by naming a
    // DIFFERENT repair than its nearest existing member:
    //
    //   AI_PROVIDER_NOT_CONFIGURED — 503, and the operator must set an env var.
    //     SERVICE_UNAVAILABLE says "wait and retry", which is never true here.
    //     Already documented as the contract by the AI RAG SQLite requirement's AC table.
    //   TOO_MANY_CONNECTIONS — 429, and the caller must CLOSE a stream.
    //     RATE_LIMITED says "send more slowly", which frees nothing.
    //   NESTED_REPLY_REJECTED — 422; the parent exists but is itself a reply,
    //     which is what lets a client point the reply at the top-level parent
    //     instead of only showing prose.
    //   EMAIL_ALREADY_REGISTERED — 422; the invitee already has an account, so
    //     the repair is "sign in", not "retry the invitation".
    //   INVALID_TOKEN / TOKEN_EXPIRED — 400 and 410 on the route that accepts
    //     an invitation. Expiry is the only one of the two worth asking for a
    //     fresh invitation over, and 410 has no other member here.
    //
    // The last three keep the code honest: without them a 405 would ship
    // BAD_REQUEST, and 502/504 would both ship SERVICE_UNAVAILABLE — which tells
    // a client the service is down when an upstream is merely slow or broken.
    'AI_PROVIDER_NOT_CONFIGURED',
    'TOO_MANY_CONNECTIONS',
    // 429 on a route that checks an emailed one-time code, once too many
    // attempts for one address have failed in the window. Not RATE_LIMITED:
    // the lock belongs to the ADDRESS, so another client or a slower pace
    // frees nothing, and even the right code is refused until `Retry-After`.
    'TOO_MANY_CODE_ATTEMPTS',
    'NESTED_REPLY_REJECTED',
    'EMAIL_ALREADY_REGISTERED',
    'INVALID_TOKEN',
    'TOKEN_EXPIRED',
    'METHOD_NOT_ALLOWED',
    'BAD_GATEWAY',
    'GATEWAY_TIMEOUT',
    // 422 on a form submission or a page form-action that repeats an
    // idempotency key already answered with a DIFFERENT body. The repair is a
    // fresh key (a new render of the form), never a retry: retrying the same
    // key and body is answered with the first response, not this code.
    'IDEMPOTENCY_MISMATCH',
    // 409 on a press of a button, row action or record-bound button whose
    // `disabledWhen` holds for the record. Not CONFLICT: the repair is a change
    // to the RECORD (the balance the condition reads), never a retry or a
    // different body, and `message` carries the author's `disabledReason`.
    'ACTION_DISABLED',
    // 400 on a record write a table's `block` data-protection rule refused: a
    // covered field holds a card number, an IBAN or a national id. Not
    // VALIDATION_ERROR: the repair is to remove the value, never to reformat it.
    'DATA_PROTECTION_BLOCKED',
    // 409 on a write an automation sent to the app's own address from a run
    // already at the record-event depth limit, refused before anything was
    // written. Not CONFLICT: retrying never helps, the repair is a condition
    // in the automations that stops the loop, and `message` names the limit.
    'RECORD_EVENT_DEPTH_LIMIT',
    // 429 on a turn a signed-in member starts with an agent whose allowance
    // per member she has spent for the period. Not RATE_LIMITED: a slower pace
    // frees nothing, the allowance comes back only at `resetsAt`.
    'MEMBER_AI_LIMIT',
    // 429 on a model call of an agent whose daily token budget cannot hold
    // it, with `Retry-After` set to the next midnight UTC. Not RATE_LIMITED: a
    // slower pace frees nothing, the budget comes back only with the next day.
    'AGENT_DAILY_BUDGET',
    // 503 on a table whose rows live in an outside database that cannot be
    // reached, refuses the sign-in, fails TLS or runs past its time, with
    // `Retry-After`. Not SERVICE_UNAVAILABLE: the app answers, only that one
    // table's source does not, and the repair is the operator's database.
    'SOURCE_UNAVAILABLE',
    // 409 on a write to a table whose rows live in an outside database, refused
    // by one of that database's own constraints. Not CONFLICT: the rule that
    // refused it is the outside database's, which the app does not hold.
    'SOURCE_REFUSED_WRITE',
    // The sign-in and account codes. Each is answered on an /api/auth/* route
    // with its own repair, which a bare BAD_REQUEST would hide:
    //
    //   PASSWORD_BREACHED — 400; the new password appears in the operator's
    //     breach list: choose another one.
    //   PASSWORD_CHECK_UNAVAILABLE — 400; the breach list could not be read:
    //     the same password may be tried again in a moment.
    //   ALREADY_SIGNED_IN — 400; a guest sign-in sent with a session open:
    //     sign out first.
    //   ROLE_RESERVED_FOR_GUESTS — 400; a road other than guest sign-in naming
    //     the guest role: pick another role.
    //   CANNOT_IMPERSONATE_GUEST — 400; an administrator acting as a guest
    //     account: there is nothing to act as.
    //   PHONE_NUMBER_INVALID / PHONE_NUMBER_NOT_ALLOWED — 400; a number not in
    //     international form, or outside the calling codes the operator allows.
    //   PHONE_CODE_INVALID — 400; a texted code refused, whatever the reason.
    //   TOO_MANY_CODES — 429; too many codes asked for one number: wait.
    //   PHONE_NUMBER_UNAVAILABLE — 409; the number is confirmed on another
    //     account.
    //   SMS_UNAVAILABLE — 503; the operator's SMS gateway did not take the code.
    'PASSWORD_BREACHED',
    'PASSWORD_CHECK_UNAVAILABLE',
    'ALREADY_SIGNED_IN',
    'ROLE_RESERVED_FOR_GUESTS',
    'CANNOT_IMPERSONATE_GUEST',
    'PHONE_NUMBER_INVALID',
    'PHONE_NUMBER_NOT_ALLOWED',
    'PHONE_CODE_INVALID',
    'TOO_MANY_CODES',
    'PHONE_NUMBER_UNAVAILABLE',
    'SMS_UNAVAILABLE',
  ]).annotate({ description: 'Machine-readable error code' }),
  details: optionalField(
    Schema.Array(Schema.String).annotate({ description: 'Optional error details' })
  ),
  field: optionalField(
    Schema.String.annotate({
      description: 'Submitted field the error is about, when it could be attributed to one',
    })
  ),
  rule: optionalField(
    Schema.String.annotate({
      description:
        "Name of the table's business rule the write broke, when a rule refused it; every rule broken is listed in `errors`",
    })
  ),
  errors: optionalField(
    Schema.Array(fieldErrorSchema).annotate({
      description: 'The same attribution in the accumulating field-error shape',
    })
  ),
  resetsAt: optionalField(
    Schema.String.annotate({
      description:
        'With MEMBER_AI_LIMIT, when the member allowance starts again (ISO 8601, UTC): the next midnight for a daily allowance, the first day of the next month for a monthly one',
    })
  ),
  requestId: optionalField(
    Schema.String.annotate({
      description:
        'On an internal error, the id the request was answered under (also the X-Request-Id header), to quote to whoever runs the server',
    })
  ),
}).annotate({ identifier: 'ErrorResponse' })

/**
 * Frozen lookup of every canonical API error code, derived from the schema.
 *
 * Use `ApiErrorCode.FORBIDDEN` instead of the bare `'FORBIDDEN'` literal at
 * call sites to get IDE autocomplete + rename safety. The values are the
 * literal strings the wire format uses; consuming `ApiErrorCode[X]` is
 * type-equivalent to writing the literal directly, so no callsite churn is
 * forced on existing string-literal users.
 */
export const ApiErrorCode = {
  UNAUTHORIZED: 'UNAUTHORIZED',
  FORBIDDEN: 'FORBIDDEN',
  NOT_FOUND: 'NOT_FOUND',
  VALIDATION_ERROR: 'VALIDATION_ERROR',
  BAD_REQUEST: 'BAD_REQUEST',
  CONFLICT: 'CONFLICT',
  PAYLOAD_TOO_LARGE: 'PAYLOAD_TOO_LARGE',
  UNSUPPORTED_MEDIA_TYPE: 'UNSUPPORTED_MEDIA_TYPE',
  RATE_LIMITED: 'RATE_LIMITED',
  INTERNAL_ERROR: 'INTERNAL_ERROR',
  SERVICE_UNAVAILABLE: 'SERVICE_UNAVAILABLE',
  STORAGE_ERROR: 'STORAGE_ERROR',
  TRANSFORM_ERROR: 'TRANSFORM_ERROR',
  DATABASE_ERROR: 'DATABASE_ERROR',
  QUOTA_EXCEEDED: 'QUOTA_EXCEEDED',
  AI_PROVIDER_NOT_CONFIGURED: 'AI_PROVIDER_NOT_CONFIGURED',
  TOO_MANY_CONNECTIONS: 'TOO_MANY_CONNECTIONS',
  TOO_MANY_CODE_ATTEMPTS: 'TOO_MANY_CODE_ATTEMPTS',
  NESTED_REPLY_REJECTED: 'NESTED_REPLY_REJECTED',
  EMAIL_ALREADY_REGISTERED: 'EMAIL_ALREADY_REGISTERED',
  INVALID_TOKEN: 'INVALID_TOKEN',
  TOKEN_EXPIRED: 'TOKEN_EXPIRED',
  METHOD_NOT_ALLOWED: 'METHOD_NOT_ALLOWED',
  BAD_GATEWAY: 'BAD_GATEWAY',
  GATEWAY_TIMEOUT: 'GATEWAY_TIMEOUT',
  IDEMPOTENCY_MISMATCH: 'IDEMPOTENCY_MISMATCH',
  ACTION_DISABLED: 'ACTION_DISABLED',
  RECORD_EVENT_DEPTH_LIMIT: 'RECORD_EVENT_DEPTH_LIMIT',
  MEMBER_AI_LIMIT: 'MEMBER_AI_LIMIT',
  AGENT_DAILY_BUDGET: 'AGENT_DAILY_BUDGET',
  SOURCE_UNAVAILABLE: 'SOURCE_UNAVAILABLE',
  SOURCE_REFUSED_WRITE: 'SOURCE_REFUSED_WRITE',
  PASSWORD_BREACHED: 'PASSWORD_BREACHED',
  PASSWORD_CHECK_UNAVAILABLE: 'PASSWORD_CHECK_UNAVAILABLE',
  ALREADY_SIGNED_IN: 'ALREADY_SIGNED_IN',
  ROLE_RESERVED_FOR_GUESTS: 'ROLE_RESERVED_FOR_GUESTS',
  CANNOT_IMPERSONATE_GUEST: 'CANNOT_IMPERSONATE_GUEST',
  PHONE_NUMBER_INVALID: 'PHONE_NUMBER_INVALID',
  PHONE_NUMBER_NOT_ALLOWED: 'PHONE_NUMBER_NOT_ALLOWED',
  PHONE_CODE_INVALID: 'PHONE_CODE_INVALID',
  TOO_MANY_CODES: 'TOO_MANY_CODES',
  PHONE_NUMBER_UNAVAILABLE: 'PHONE_NUMBER_UNAVAILABLE',
  SMS_UNAVAILABLE: 'SMS_UNAVAILABLE',
} as const

export type ApiErrorCode = (typeof ApiErrorCode)[keyof typeof ApiErrorCode]

/**
 * The `error` every 404 on `/api/*` carries, whichever layer refuses: the
 * presentation `notFound` helpers, `sanitizeError`, and the Better Auth
 * `before` hooks that refuse before any route runs. One constant, so a client
 * keyed on `error` reads one answer for one condition.
 */
export const NOT_FOUND_ERROR = 'Not Found'

/**
 * The `message` a 404 carries when it does not name the missing thing — the
 * default every refusal shares, so a denial reads exactly like an absence (S1).
 */
export const NOT_FOUND_MESSAGE = 'Resource not found'

/**
 * Better Auth error response schema
 *
 * Better Auth returns errors in this format.
 */
export const betterAuthErrorSchema = Schema.Struct({
  error: Schema.Struct({
    message: Schema.String.annotate({ description: 'Error message' }),
    status: optionalField(Schema.Finite.annotate({ description: 'HTTP status code' })),
  }).annotate({ description: 'Error details' }),
}).annotate({ identifier: 'BetterAuthError' })

/**
 * Combined API error schema
 *
 * Union of all possible error response formats.
 */
export const apiErrorSchema = Schema.Union([
  validationErrorResponseSchema,
  errorResponseSchema,
  betterAuthErrorSchema,
])

/**
 * TypeScript types inferred from schemas
 */
export type FieldError = typeof fieldErrorSchema.Type
export type ValidationErrorResponse = typeof validationErrorResponseSchema.Type
export type ErrorResponse = typeof errorResponseSchema.Type
export type BetterAuthError = typeof betterAuthErrorSchema.Type
export type ApiError = typeof apiErrorSchema.Type
