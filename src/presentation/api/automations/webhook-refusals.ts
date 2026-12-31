/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Every refusal a webhook request can receive, in one place.
 *
 * The gate chain in `webhook-handler.ts` is a sequence of small predicates —
 * does the webhook exist, does it accept this method, does the signature check
 * out, is the caller over its rate limit, does the body match the declared
 * schema. Inline response literals in each would spread the endpoint's wire
 * vocabulary across five functions and make the gate chain itself hard to read:
 * the interesting line (`if (!isMethod(method))`) buried under the
 * uninteresting one (the shape of the 405 body).
 *
 * Collecting them here keeps the gate chain reading as gates;
 * the vocabulary a webhook caller must handle can be reviewed in one screen;
 * and the `error` slugs — which are the part shipped specs assert on — sit
 * together, where a drift between two of them is visible rather than four
 * hundred lines apart.
 *
 * The slugs are part of the wire contract: `specs/automations/triggers/webhook.spec.ts`
 * reads `body.error` directly, and rewriting the wire format would break every
 * caller that matches on it. Each refusal also carries the canonical
 * `success` / `message` / `code` alongside it, so a client has something to
 * branch on other than the slug's spelling (standing rule E5).
 */

import { ApiErrorCode } from '@/domain/models/api/error'
import { errorBody, notFound } from '@/presentation/api/runtime/auth-helpers'
import type { Context } from 'hono'

/** The request named no webhook. */
export const webhookInvalidRequest = (c: Context): Response =>
  c.json(
    errorBody({
      error: 'invalid_request',
      message: 'The request names no webhook',
      code: ApiErrorCode.BAD_REQUEST,
    }),
    400
  )

/**
 * No such webhook — used both for a genuinely absent trigger and for one that
 * is operationally paused, so a paused automation is indistinguishable from a
 * missing one to a caller.
 */
export const webhookNotFound = (c: Context): Response => notFound(c, 'No such webhook')

/**
 * The webhook exists but does not accept this method.
 *
 * `code` is METHOD_NOT_ALLOWED, which names the refusal. BAD_REQUEST would tell
 * the caller its PAYLOAD is wrong — so the indicated repair would be to fix the
 * body and resend, which fails identically forever. The repair is to change the verb, and `allowed`
 * says which one.
 */
export const webhookMethodNotAllowed = (
  c: Context,
  method: string,
  allowed: readonly string[]
): Response =>
  c.json(
    {
      ...errorBody({
        error: 'method_not_allowed',
        message: `This webhook does not accept ${method}`,
        code: ApiErrorCode.METHOD_NOT_ALLOWED,
      }),
      allowed,
    },
    405
  )

/** The signature, bearer token or basic credentials did not check out. */
export const webhookUnauthorized = (c: Context): Response =>
  c.json(
    errorBody({
      error: 'unauthorized',
      message: 'Webhook authentication failed',
      code: ApiErrorCode.UNAUTHORIZED,
    }),
    401
  )

/** Over the trigger's declared rate limit. */
export const webhookRateLimited = (c: Context, retryAfterSeconds: number): Response =>
  c.json(
    errorBody({
      error: 'rate_limited',
      message: 'Too many requests to this webhook',
      code: ApiErrorCode.RATE_LIMITED,
    }),
    429,
    { 'Retry-After': String(retryAfterSeconds) }
  )

/**
 * The payload did not match the trigger's declared schema.
 *
 * `scope` distinguishes the body from the query string in the human-readable
 * half only — the slug stays `validation_failed` for both, because that is what
 * `specs/forms/submission-storage.spec.ts` and the webhook specs read.
 */
export const webhookValidationFailed = (
  c: Context,
  scope: 'body' | 'query',
  errors: readonly unknown[]
): Response =>
  c.json(
    {
      ...errorBody({
        error: 'validation_failed',
        message:
          scope === 'body'
            ? 'The request body does not match the trigger schema'
            : 'The query string does not match the trigger schema',
        code: ApiErrorCode.VALIDATION_ERROR,
      }),
      errors,
    },
    400
  )

/**
 * The lazy automation-registry seed failed.
 *
 * Deliberately a 500 rather than the 404 its neighbour returns: the pre-dispatch
 * gate has already ruled out "no such automation", so reaching here means the
 * registry itself did not come up — an outage an operator must be paged for, not
 * a caller mistake.
 */
export const webhookRegistrySeedFailure = (c: Context): Response =>
  c.json(
    errorBody({
      error: 'internal_error',
      message: 'The automation could not be registered',
      code: ApiErrorCode.INTERNAL_ERROR,
    }),
    500
  )

/** A telemetry protocol body that is not an envelope or an OTLP logs request. */
export const ingestMalformed = (c: Context): Response =>
  c.json(
    errorBody({
      error: 'invalid_request',
      message: 'The body is not a payload of this protocol',
      code: ApiErrorCode.BAD_REQUEST,
    }),
    400
  )

/** A telemetry protocol body larger than the API body limit, compressed or decoded. */
export const ingestTooLarge = (c: Context): Response =>
  c.json(
    errorBody({
      error: 'payload_too_large',
      message: 'The body is larger than this server accepts',
      code: ApiErrorCode.PAYLOAD_TOO_LARGE,
    }),
    413
  )

/** A telemetry protocol body in a content encoding other than gzip, deflate or identity. */
export const ingestUnsupportedEncoding = (c: Context): Response =>
  c.json(
    errorBody({
      error: 'unsupported_encoding',
      message: 'The content encoding is not gzip, deflate or identity',
      code: ApiErrorCode.UNSUPPORTED_MEDIA_TYPE,
    }),
    415
  )
