/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Effect } from 'effect'
import { isAnsweredRollback } from '@/domain/errors/answered-before-commit-error'
import { isReleasedBodyFailure } from '@/domain/errors/request-body-released-error'
import { decodeSafe } from '@/domain/kernel/config-parsing/decode'
import { redactSecretPath } from '@/domain/kernel/url/secret-path-redaction'
import { errorResponseSchema } from '@/domain/models/api/error'
import { logError } from '@/infrastructure/logging/logger'
import {
  isApiPath,
  provideDomain,
  readerLeft,
  runRequestEffect,
} from '@/infrastructure/logging/request-effect'
import { reportRequestFailure } from '@/infrastructure/logging/request-failure-report'
import { inPageLanguage } from '@/presentation/api/runtime/rule-refusal-language'
import { sanitizeError, statusOf } from './error-sanitizer'
import { DEFAULT_SANITIZER_LOG, type SanitizerLog } from './error-sanitizer-log'
import type { RequestServices } from '@/infrastructure/logging/request-effect'
import type { Result, Schema } from 'effect'
import type { Context } from 'hono'
import type { ContentfulStatusCode } from 'hono/utils/http-status'

/**
 * What a route program may fail with and have `sanitizeError` classify: an
 * `Error` (a `Data.TaggedError`, a driver failure, a plain `Error`) or a plain
 * tagged object (`{ _tag: 'NotFoundError', ... }`). The `_tag` is what picks
 * the status; everything else falls to the driver classification or the
 * generic 500.
 */
type RouteFailure = Error | { readonly _tag: string }

/**
 * The sanitizer's log for one request: a server-side fault's line names the
 * route, and the fault is reported to telemetry with the request as its context,
 * exactly as the server's error boundary reports what reaches it. A caller-side
 * refusal never reaches `error`, so it stays one warn line and no report.
 */
const sanitizerLogFor = (
  c: Context,
  report?: Parameters<typeof reportRequestFailure>[2]
): SanitizerLog => ({
  ...DEFAULT_SANITIZER_LOG,
  where: `${c.req.method} ${redactSecretPath(c.req.path)}`,
  // A line written with no cause (a declared trigger's bounded one) has
  // nothing to report: its failure is reported through `report`, once.
  error: (message, cause) => {
    if (cause !== undefined) reportRequestFailure(c.req.raw, cause, report)
    DEFAULT_SANITIZER_LOG.error(message, cause)
  },
  report: (error) => reportRequestFailure(c.req.raw, error, report),
})

/** The status logged for a read whose reader closed the connection first (nginx's own 499). */
const READER_LEFT_STATUS = 499

/**
 * The status of an answer nobody will read, for a failure that only follows
 * from it, or `undefined`: a read whose reader left (`499`, its program
 * interrupted; only the access log names it), a body let go once its request
 * was decided (`503`), and a write stopped because a deadline answered first
 * (`504`, logged once where it stopped). This answer is never sent, so nothing
 * is logged or reported.
 */
const answeredAlready = (error: unknown): 499 | 503 | 504 | undefined => {
  if (readerLeft()) return READER_LEFT_STATUS
  if (isReleasedBodyFailure(error)) return 503
  return isAnsweredRollback(error) ? 504 : undefined
}

/** The empty answer of a request nobody reads: `499` is no status Hono's own types know. */
const emptyAnswer = (c: Context, status: 499 | 503 | 504): Response =>
  status === READER_LEFT_STATUS ? new Response(null, { status }) : c.body(null, status)

/**
 * Render ANY error as the canonical Sovrium error envelope, sanitized.
 *
 * This is the composable half of {@link runEffect}, and it exists because
 * `runEffect` cannot serve most of the route tree. `runEffect` owns the WHOLE
 * response — it runs the program, maps a failure, and shapes the success — so a
 * handler that branches on `_tag` and then *continues* with the success value
 * can never reach its error rendering. That is the majority of
 * `_tag === 'Failure'` branches under `src/presentation/api/`, and
 * without this helper each would hand-roll an envelope.
 *
 * Use it as the LAST rung of a semantic ladder, never as the ladder itself:
 *
 * ```ts
 * if (failure._tag === 'SlugTaken') return conflict(c, 'That slug is already taken')
 * if (failure._tag === 'NotYetOpen') return forbidden(c, 'This form is not open yet')
 * return toErrorResponse(c, failure) // everything the route has no opinion about
 * ```
 *
 * There is deliberately NO global tag → status table behind this, and there must
 * not be one: a route may map one and the same tag to 400 on create and 404 on
 * update, and be right to. The status answers "what did the CALLER get
 * wrong", which the route knows and a table cannot. What this function owns is
 * the part no route should re-decide — `sanitizeError`'s classification (tagged
 * errors, driver failures, the S1 anti-enumeration 404), the server-side logging
 * of the full cause, and the envelope shape.
 *
 * It never throws. `report` stands in for the telemetry reporter in a unit test.
 * The envelope is decoded through {@link decodeSafe} rather
 * than `decodeOrThrow` precisely because this is the last thing standing between
 * a failure and the client: a throw here escapes a `catch` that has nowhere left
 * to send it. A decode miss is logged and the undecoded envelope is sent, which
 * is strictly better than a naked 500 with no body.
 */
export function toErrorResponse(
  c: Context,
  error: unknown,
  report?: Parameters<typeof reportRequestFailure>[2]
): Response {
  // Request ID for error correlation — set by the `hono/request-id` middleware
  // (mounted first in `createHonoApp`). Falls back to a fresh UUID only if the
  // middleware was not mounted (e.g. an isolated test harness).
  // A body let go once its request was decided: the caller has its answer
  // already, and this one is never sent, so nothing is logged or reported.
  const answeredBefore = answeredAlready(error)
  if (answeredBefore !== undefined) return emptyAnswer(c, answeredBefore)
  const requestId = (c.get('requestId') as string | undefined) ?? crypto.randomUUID()

  // Sanitize error (removes internal details, logs full error server-side)
  const told = inPageLanguage(c, error)
  const sanitized = sanitizeError(told, requestId, sanitizerLogFor(c, report))
  const statusCode = statusOf(sanitized)

  const errorData = {
    success: false as const,
    error: sanitized.error,
    message: sanitized.message ?? sanitized.error,
    code: sanitized.code,
    ...(sanitized.details ? { details: sanitized.details } : {}),
    // Both keys must also be DECLARED on `errorResponseSchema`: the decode below
    // is a bare object schema, so an undeclared key is stripped silently and
    // the attribution would vanish between here and the wire.
    ...(sanitized.field ? { field: sanitized.field } : {}),
    ...(sanitized.rule ? { rule: sanitized.rule } : {}),
    ...(sanitized.errors ? { errors: sanitized.errors } : {}),
    // An internal error names its request, so whoever saw it can quote the id
    // to whoever runs the server, who reports it with `sovrium report`.
    ...(sanitized.code === 'INTERNAL_ERROR' ? { requestId } : {}),
  }

  const decoded = decodeSafe(errorResponseSchema)(errorData)
  if (!decoded.success) {
    logError(
      `[API Error] the error envelope failed its own contract requestId=${requestId}`,
      decoded.error
    )
    return c.json(errorData, statusCode)
  }
  return c.json(decoded.data, statusCode)
}

/**
 * Answer `value` through its published schema: the value as `schema` reads it,
 * or the canonical 500 when the route computed a value its own schema rejects.
 *
 * The step {@link respondWith} runs on a success, for a handler that is not an
 * Effect at that point: a synchronous answer, or a callback of a `match`.
 */
export function shapedJson<S extends Schema.Top>(
  c: Context,
  value: unknown,
  schema: S,
  successStatus: number = 200
): Response {
  const validated = decodeSafe(schema)(value)
  if (validated.success) return c.json(validated.data, successStatus as ContentfulStatusCode)
  const requestId = (c.get('requestId') as string | undefined) ?? 'unknown'
  // The path goes in the MESSAGE, not in the cause: a `SchemaError` carries
  // no message on its stack header, so passing it as the cause alone would log a bare
  // `Error` and lose the attribution.
  logError(
    `[API Error] response failed its schema at ${c.req.method} ${redactSecretPath(c.req.path)} requestId=${requestId}: ${validated.error.message}`,
    validated.error
  )
  return toErrorResponse(c, validated.error)
}

/**
 * Shape a program's outcome into a response, as an Effect that cannot fail.
 *
 * The composable half of {@link runEffect}: a handler that must do more than
 * one thing — gate, then write, then answer — composes this into ITS program
 * and runs the whole on one runtime with {@link runHandlerEffect}, instead of
 * running each step on a fresh root fiber with its own services.
 *
 * A failure becomes the sanitized envelope ({@link toErrorResponse}); a success
 * is validated against `schema` when one is given. A response-schema mismatch is
 * a broken CONTRACT — this route computed a value its own published schema
 * rejects — so it is logged with the failing path and answered with the
 * canonical 500: a half-valid body must never reach the wire.
 */
export function respondWith<T, E, R, S extends Schema.Top = Schema.Top>(
  c: Context,
  program: Effect.Effect<T, E, R>,
  schema?: S,
  successStatus: number = 200
): Effect.Effect<Response, never, R> {
  return Effect.match(program, {
    onFailure: (failure) => toErrorResponse(c, failure),
    onSuccess: (value) =>
      schema
        ? shapedJson(c, value, schema, successStatus)
        : unshapedJson(c, value, successStatus as ContentfulStatusCode),
  })
}

/**
 * Answer a value no schema shapes. A program that succeeds with nothing (a
 * `void` write) answers an empty JSON body; `c.json` refuses
 * a value JSON cannot serialise, so that case is said here rather than left to
 * turn a successful write into a 500.
 */
const unshapedJson = (c: Context, value: unknown, status: ContentfulStatusCode): Response =>
  value === undefined
    ? c.body(null, status, { 'Content-Type': 'application/json' })
    : c.json(value, status)

/**
 * Run a handler's WHOLE program once, on the request's services, under the
 * request-edge `http.server` span.
 *
 * The program has already turned every failure it knows about into a
 * `Response` (see {@link respondWith}); what is left to catch here is a defect.
 * On `/api/*` it is rendered through the same sanitized envelope. On any other
 * path a browser reads the answer, so it reaches the server's error boundary,
 * which renders the error page. One call per handler is the point: every step
 * then shares one fiber, one set of services and one trace, which is what lets a
 * transaction span the handler.
 */
export async function runHandlerEffect(
  c: Context,
  program: Effect.Effect<Response, never, RequestServices>
): Promise<Response> {
  try {
    return await runRequestEffect(c, provideDomain(c, program))
  } catch (error) {
    // Interrupted because its reader left: the answer reaches nobody.
    if (readerLeft()) return new Response(null, { status: READER_LEFT_STATUS })
    if (!isApiPath(c.req.path)) throw error
    return toErrorResponse(c, error)
  }
}

/**
 * The app's not-found answer, inside a handler's program. Hono's `c.notFound()`
 * may be async: the app's handler renders a page.
 */
export const answerNotFound = (c: Context): Effect.Effect<Response> =>
  // effect-promise: total -- a page that cannot render is a defect, which the error boundary answers.
  Effect.promise(async () => c.notFound())

/**
 * Answer every failure `program` may still fail with as the sanitized error
 * envelope ({@link toErrorResponse}): the last rung of a handler whose program
 * builds its own responses and has no opinion about what is left.
 */
export const answerFailures = <E, R>(
  c: Context,
  program: Effect.Effect<Response, E, R>
): Effect.Effect<Response, never, R> =>
  Effect.catch(program, (failure) => Effect.succeed(toErrorResponse(c, failure)))

/**
 * What a handler's program is handed when it may answer BEFORE it ends — a
 * streamed response, whose body the program goes on producing after the
 * handler returned it.
 */
export interface HandlerAnswer {
  /** Answer the request with `response` now; the program goes on running. */
  readonly answer: (response: Response) => Effect.Effect<void>
  /**
   * Settles once the program ended, however it ended: what a streamed body
   * waits on before it closes, so the work its end does (saving what was
   * streamed) is visible to the next request.
   */
  readonly ended: Promise<void>
}

/**
 * Answer with the first of: the response the program handed over through
 * {@link HandlerAnswer.answer}, or the one it ended with. The handle's `ended`
 * settles once `run` has.
 */
export const answerBeforeEnd = async (
  run: (handle: HandlerAnswer) => Promise<Response>
): Promise<Response> => {
  const answered = Promise.withResolvers<Response>()
  const ended = Promise.withResolvers<void>()
  const ran = run({
    answer: (response) => Effect.sync(() => answered.resolve(response)),
    ended: ended.promise,
  }).finally(() => ended.resolve())
  return Promise.race([answered.promise, ran])
}

/**
 * {@link runHandlerEffect} for a handler that may answer before its program
 * ends: a streamed response. The handler's WHOLE program still runs once, on
 * the request's services and under its span — its gates, the work behind the
 * stream, and what that work does once the stream ends. Until it answers, a
 * failure or a defect is rendered through the sanitized envelope, exactly as
 * {@link runHandlerEffect} renders it; once it answered, the response is on
 * the wire and a later defect is only logged (`sanitizeError` logs it whole).
 */
export async function runHandlerStream(
  c: Context,
  program: (handle: HandlerAnswer) => Effect.Effect<Response, never, RequestServices>
): Promise<Response> {
  return answerBeforeEnd((handle) => runHandlerEffect(c, program(handle)))
}

/**
 * Run one step of a handler that has not yet been composed into a single
 * program, on the request's services and under its span, resolving the
 * program's `Result`. Prefer {@link runHandlerEffect} over a handler's whole
 * program: this exists so the remaining steps at least share the request's
 * runtime instead of each building its own layers.
 */
export async function runOnRequest<A, E>(
  c: Context,
  program: Effect.Effect<A, E, RequestServices>
): Promise<Result.Result<A, E>> {
  return runRequestEffect(c, provideDomain(c, Effect.result(program)))
}

/**
 * Run an Effect program and return a Hono JSON response.
 *
 * Runs the program, renders a failure through the sanitized error envelope, and
 * validates a success against the response schema when one is given. The
 * failure channel is {@link RouteFailure}: a program keeps its tagged errors
 * as they are, and `sanitizeError` decides the status from the `_tag` at run
 * time. There is no other path from a failure to a response.
 *
 * @param c - Hono context for response generation
 * @param program - Effect program to execute
 * @param schema - Effect Schema the success value is validated against
 * @param successStatus - HTTP status code for successful response (default: 200)
 * @returns JSON response with validated data or error
 *
 * @example
 * ```typescript
 * app.get('/api/users', async (c) =>
 *   runEffect(c, listUsersProgram(), listUsersResponseSchema)
 * )
 * app.post('/api/users', async (c) =>
 *   runEffect(c, createUserProgram(), createUserResponseSchema, 201)
 * )
 * ```
 */
export async function runEffect<T, S extends Schema.Top = Schema.Top>(
  c: Context,
  program: Effect.Effect<T, RouteFailure>,
  schema?: S,
  successStatus: number = 200
) {
  try {
    // `respondWith` matches the failure into a response, so the typed error
    // reaches `sanitizeError` as ITSELF: the tag-to-status mapping depends on it.
    // (Effect 4's runner squashes the cause to the original error on a throw
    // too — see `infrastructure/database/transaction.ts` — but matching keeps
    // a failure off the exception path altogether.)
    //
    // Run through `runRequestEffect` so the program executes on the observability
    // runtime under the request-edge root `http.server` span: any `Effect.withSpan`
    // seams inside (e.g. the DB access-layer `db.query` span) chain under the
    // request root.
    return await runRequestEffect(c, respondWith(c, program, schema, successStatus))
  } catch (error) {
    // Catches defects (Effect.die) and other unexpected runtime errors.
    return toErrorResponse(c, error)
  }
}
