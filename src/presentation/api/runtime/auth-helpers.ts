/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { redactSecretPath } from '@/domain/kernel/url/secret-path-redaction'
import { ApiErrorCode, NOT_FOUND_ERROR, NOT_FOUND_MESSAGE } from '@/domain/models/api/error'
import { internalErrorLogSuffix } from '@/infrastructure/logging/internal-error-report'
import { logError } from '@/infrastructure/logging/logger'
import { getSessionContext } from '@/presentation/api/runtime/context-helpers'
import type { FieldError } from '@/domain/models/api/error'
import type { Context } from 'hono'

/**
 * Auth / error-envelope helpers for API route handlers.
 *
 * Centralises the canonical error envelopes so every route returns a
 * single, predictable shape that matches the OpenAPI schemas in
 * `src/domain/models/api/error.ts`:
 *
 *   - `errorResponseSchema`           → { success: false, message, code }
 *   - `validationErrorResponseSchema` → { success: false, message, code: 'VALIDATION_ERROR', errors: [...] }
 *
 * Every route module answers its errors through these helpers, so the envelopes cannot
 * drift apart.
 *
 * Coordination note: when adding a new helper here, also add the
 * corresponding `code` value to the `errorResponseSchema.code` enum
 * in `src/domain/models/api/error.ts` — otherwise the response
 * will not type-check against the schema.
 */

/**
 * The canonical error BODY, for the routes that cannot use the fixed-status
 * helpers below.
 *
 * Three kinds of site need this rather than `notFound` / `badRequest` / friends:
 *
 * 1. **A status those helpers do not cover** — 405, 502, 504. The helper picks
 *    the status; this builder leaves it at the `c.json(body, status)` call.
 * 2. **An extra key the caller must keep** — `errors`, `allowed`, `opensAt`,
 *    `maxSubmissions`. Spread this and add it: `{ ...errorBody(…), opensAt }`.
 * 3. **An existing `error` reader that has to keep working.** This is the
 *    common one, and the reason `error` is a REQUIRED input here while
 *    `errorResponseSchema` leaves it optional. Many routes answer with an `error` key,
 *    and shipped specs and clients read `body.error`. So the envelope is ADDITIVE:
 *    `message` and `code` sit beside `error`.
 *
 * `message` defaults to `error` because the sentence dialect (`agents/*`,
 * `ai/*`) puts human-readable prose in `error`. The slug dialect (`forms.ts`,
 * `webhook-handler.ts`) must pass both: `{ error: 'validation_failed', message: 'Request
 * body failed schema validation' }`.
 *
 * Prefer a fixed-status helper below for a NEW route. Reach for this one when
 * one of the three reasons above applies, and say which.
 */
export const errorBody = (envelope: {
  readonly error: string
  readonly message?: string
  readonly code: ApiErrorCode
}) =>
  ({
    success: false,
    error: envelope.error,
    message: envelope.message ?? envelope.error,
    code: envelope.code,
  }) as const

/**
 * Canonical 401 response. Always returns the same envelope so clients
 * (and E2E specs) can rely on a single shape across all routes.
 */
export const unauthorized = (c: Context) =>
  c.json(
    { success: false, message: 'Authentication required', code: ApiErrorCode.UNAUTHORIZED },
    401
  )

/**
 * The outcome of {@link requireSession}: either a session, or the 401 to return.
 *
 * A discriminated union rather than `T | undefined` on purpose: the name says `require`,
 * and the type enforces it.
 *
 * The session is unreachable without narrowing on `ok`, so the 401 cannot be
 * skipped by omission — only by writing code that visibly discards it.
 */
export type RequiredSession =
  | { readonly ok: true; readonly session: { readonly userId: string } }
  | { readonly ok: false; readonly response: Response }

/**
 * Demand a session, or produce the canonical 401.
 *
 * For routes carrying `authMiddleware` but NOT `requireAuth` — those that must
 * stay reachable anonymously for SOME paths while gating others. A route that
 * is gated on EVERY path belongs behind `requireAuth()` in `middleware/api-auth-guards.ts`
 * instead; this helper is for the mixed case.
 *
 * Usage:
 * ```ts
 * const auth = requireSession(c)
 * if (!auth.ok) return auth.response
 * // auth.session.userId is available from here
 * ```
 *
 * A route that genuinely wants to BRANCH on anonymity — a public form, a
 * favourites-boost that degrades gracefully — wants `getSessionContext`, which
 * says what it does.
 */
export const requireSession = (c: Context): RequiredSession => {
  const session = getSessionContext(c)
  if (session === undefined) return { ok: false, response: unauthorized(c) }
  return { ok: true, session: { userId: session.userId } }
}

/**
 * Canonical 403 response. The `message` is overridable so callers can
 * preserve action-specific wording (e.g. 'Admin access required',
 * 'You do not have permission to delete records in this table'),
 * while the envelope shape and `code` stay locked.
 */
export const forbidden = (c: Context, message?: string) =>
  c.json(
    {
      success: false,
      message: message ?? 'Insufficient permissions',
      code: ApiErrorCode.FORBIDDEN,
    },
    403
  )

/**
 * Canonical 404 response. Mirrors the `forbidden`/`unauthorized` pattern so that "the
 * resource does not exist" responses use the same envelope everywhere.
 *
 * The body is the one `sanitizeError` answers for a `NotFoundError`, key for
 * key, so a client reads a missing record the same way whichever route or
 * gate refused it — a denial included (S1).
 */
export const notFound = (c: Context, message?: string) => c.json(notFoundBody(message), 404)

/**
 * The 404 body {@link notFound} answers, for a site that holds no Hono
 * `Context` or must keep a key of its own beside the four (spread it). Every
 * 404 on `/api/*` is this body: `message` may name the missing thing, `error`
 * and `code` never vary.
 */
export const notFoundBody = (message?: string) =>
  ({
    success: false,
    error: NOT_FOUND_ERROR,
    message: message ?? NOT_FOUND_MESSAGE,
    code: ApiErrorCode.NOT_FOUND,
  }) as const

/**
 * Canonical 413 response for a request body that exceeds a declared limit.
 *
 * The `message` is overridable so callers keep their limit-specific wording
 * (e.g. 'Batch size exceeds maximum of 1000 records', or a byte-count string
 * naming the exact cap), while the envelope shape and `code` stay locked.
 *
 * One builder for every route that caps a body (record batches, bucket uploads,
 * signed uploads), because `message` is required by `errorResponseSchema` and a
 * hand-rolled copy can leave it out, which fails the `expect413PayloadTooLarge`
 * spec fixture.
 */
export const payloadTooLarge = (c: Context, message?: string) =>
  c.json(
    {
      success: false,
      message: message ?? 'Payload too large',
      code: ApiErrorCode.PAYLOAD_TOO_LARGE,
    },
    413
  )

/**
 * Canonical 400 validation-error response.
 *
 * Returns the `validationErrorResponseSchema` envelope:
 *   { success: false, message, code: 'VALIDATION_ERROR', errors: [{ field, message, code? }] }
 *
 * Callers always supply at least one `FieldError`. If you have a 400 that
 * is *not* per-field (e.g. malformed JSON body), use `errorResponseSchema`
 * with `code: 'BAD_REQUEST'` instead — this helper is specifically for the
 * field-level shape that drives client-side form error rendering.
 */
export const validationError = (c: Context, errors: readonly FieldError[], message?: string) =>
  c.json(
    {
      success: false,
      message: message ?? 'One or more fields failed validation',
      code: ApiErrorCode.VALIDATION_ERROR,
      errors,
    },
    400
  )

/**
 * Canonical 400 response for a request the route refuses on shape grounds —
 * malformed JSON, a missing key, a value that is not the kind of thing the
 * endpoint accepts.
 *
 * `message` is REQUIRED, deliberately: each route words its own refusal, and a divergence
 * between two routes shows at the call site instead of hiding in a default.
 *
 * For a 400 carrying FIELD-level errors, use {@link validationError} instead —
 * that is the `VALIDATION_ERROR` envelope with an `errors[]` array, which is
 * what drives client-side form rendering.
 */
export const badRequest = (c: Context, message: string) =>
  c.json({ success: false, message, code: ApiErrorCode.BAD_REQUEST }, 400)

/**
 * Canonical 409 response for a write that clashes with existing state — a
 * uniqueness collision, a duplicate name.
 *
 * `message` is required for the same reason as {@link badRequest}: the wording
 * names WHICH collision occurred and is the only actionable part of the body.
 *
 * A route whose conflicts carry a machine-readable discriminant the client
 * branches on (rather than prose it merely displays) wants its own typed
 * envelope instead — see `admin/links-conflict.ts`, whose 409 ships a `LinkMutationConflictCode`
 * and is decoded against its own schema.
 */
export const conflict = (c: Context, message: string) =>
  c.json({ success: false, message, code: ApiErrorCode.CONFLICT }, 409)

/**
 * Canonical 500 response.
 *
 * Unlike its two neighbours above, this one defaults, to `'Internal server error'`; the
 * override is for a route that says something more specific (`admin/links-routes.ts`
 * names which read failed).
 *
 * The message must stay generic enough to leak nothing about the failure —
 * never a driver string, a column name, or a query fragment (standing rule S4).
 * A route that wants an error MAPPED from a tagged failure rather than a
 * hand-written 500 should use `runEffect` or `handleRouteError`, both of which
 * run the full `sanitizeError` table.
 *
 * Like every other `500`, it names its request id and keeps the failure under
 * it, so the operator can report it — or is told its fix. `cause` is the
 * failure when the route has one; otherwise an error raised here stands for it,
 * whose frames name the route that answered.
 */
export const internalError = (
  c: Context,
  message = 'Internal server error',
  cause: unknown = new Error(message)
) => {
  const id: unknown = c.get('requestId')
  const requestId = typeof id === 'string' ? id : undefined
  logError(
    `[API Error] ${c.req.method} ${redactSecretPath(c.req.path)} → 500${internalErrorLogSuffix(cause, requestId)}`,
    cause
  )
  return c.json(
    {
      success: false,
      message,
      code: ApiErrorCode.INTERNAL_ERROR,
      ...(requestId === undefined ? {} : { requestId }),
    },
    500
  )
}

/**
 * Error BODY (not a response) for the storage routes, which emit their own
 * status alongside it.
 *
 * The bucket and storage routes answer `error` beside `message`, both carrying the text,
 * and shipped specs and clients read `body.error`. {@link notFound} / {@link badRequest}
 * / {@link unauthorized} above carry no such `error`, hence a separate builder.
 *
 * Prefer the plain helpers for a NEW route. Reach for this one only where an
 * existing `error` reader has to keep working.
 *
 * Returns a body rather than a `Response` because several call sites embed it
 * in a `{ status, body }` descriptor or pick the status from a ternary, and a
 * response builder cannot serve those without a second parameter that is
 * already right there at the `c.json(...)` call.
 *
 * It is the sentence case of {@link errorBody} — `message` and `error` carry
 * the same text. The bucket and storage routes use this two-argument form; a caller
 * outside `buckets/` wants `errorBody` directly.
 */
export const storageErrorBody = (message: string, code: ApiErrorCode) =>
  errorBody({ error: message, code })
