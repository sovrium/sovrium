/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { isEngineOwnedHeader } from '@/domain/models/app/automations/trigger/webhook-function-validation'
import { allowedMethodsFor, type Trigger } from './webhook-methods'

/**
 * Cross-origin access to a function endpoint, decided by its own `cors.origins`
 * and nothing else.
 *
 * - An endpoint declaring no origins never sends any `Access-Control-*` header,
 *   whoever asks, so a browser on another site never reads its answer.
 * - A declared origin is named back exactly, with `Vary: Origin` so a cache
 *   never serves one origin's permission to another.
 * - `*` (accepted only beside `auth: { type: public }`) is sent as `*`, and a
 *   public endpoint never sends `Access-Control-Allow-Credentials`: no
 *   credential travels to it. Any other endpoint naming an origin allows
 *   credentials, since its caller is identified by its cookie or its key, and
 *   never with `*`.
 */

type WebhookTrigger = Extract<Trigger, { type: 'webhook' }>

/** How long a browser may keep a preflight answer, in seconds. */
const PREFLIGHT_MAX_AGE_SECONDS = 600

/** A header list as a browser writes it in `Access-Control-Request-Headers`. */
const HEADER_LIST = /^[A-Za-z0-9-]+(\s*,\s*[A-Za-z0-9-]+)*$/

/** The `Access-Control-Allow-Origin` value for `origin`, or `undefined` when it is not admitted. */
export const allowedOriginFor = (
  trigger: WebhookTrigger,
  origin: string | undefined
): string | undefined => {
  const origins = trigger.cors?.origins ?? []
  if (origin === undefined || origins.length === 0) return undefined
  if (origins.includes(origin)) return origin
  return origins.includes('*') && trigger.auth?.type === 'public' ? '*' : undefined
}

/** The CORS headers an answer to `origin` carries: none for an origin not admitted. */
export const corsHeadersFor = (
  trigger: WebhookTrigger,
  origin: string | undefined
): Readonly<Record<string, string>> => {
  const allowed = allowedOriginFor(trigger, origin)
  if (allowed === undefined) return trigger.cors === undefined ? {} : { Vary: 'Origin' }
  const credentials = allowed !== '*' && trigger.auth?.type !== 'public'
  return {
    'Access-Control-Allow-Origin': allowed,
    Vary: 'Origin',
    ...(credentials ? { 'Access-Control-Allow-Credentials': 'true' } : {}),
  }
}

/**
 * The answer to a browser's preflight from `origin`: the CORS headers with the
 * declared methods and the headers it asked for, or `undefined` when the
 * origin is not admitted (the caller then answers as for an unknown path).
 */
export const preflightHeadersFor = (
  trigger: WebhookTrigger,
  origin: string | undefined,
  requestedHeaders: string | undefined
): Readonly<Record<string, string>> | undefined => {
  if (allowedOriginFor(trigger, origin) === undefined) return undefined
  const askedHeaders: Readonly<Record<string, string>> =
    requestedHeaders !== undefined && HEADER_LIST.test(requestedHeaders.trim())
      ? { 'Access-Control-Allow-Headers': requestedHeaders.trim() }
      : {}
  return {
    ...corsHeadersFor(trigger, origin),
    'Access-Control-Allow-Methods': allowedMethodsFor(trigger).join(', '),
    'Access-Control-Max-Age': String(PREFLIGHT_MAX_AGE_SECONDS),
    ...askedHeaders,
  }
}

/**
 * What the engine says of every function answer: the browser must not guess
 * its type, and only the app's own site may embed it. A browser on a declared
 * origin still reads the answer through CORS, which that policy does not govern.
 */
const FUNCTION_ANSWER_HEADERS: Readonly<Record<string, string>> = {
  'X-Content-Type-Options': 'nosniff',
  'Cross-Origin-Resource-Policy': 'same-origin',
}

/**
 * The function's answer with the headers the engine owns taken out (the app
 * validation refuses them, so this only holds when a config bypassed it), the
 * engine's own answer headers and the endpoint's CORS headers set.
 */
export const withFunctionHeaders = (
  answer: Response,
  cors: Readonly<Record<string, string>>
): Response => {
  const headers = new Headers(answer.headers)
  ;[...headers.keys()].filter(isEngineOwnedHeader).forEach((name) => headers.delete(name))
  Object.entries({ ...FUNCTION_ANSWER_HEADERS, ...cors }).forEach(([name, value]) =>
    headers.set(name, value)
  )
  return new Response(answer.body, {
    status: answer.status,
    statusText: answer.statusText,
    headers,
  })
}
