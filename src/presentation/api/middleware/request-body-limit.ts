/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * How large a request body a route accepts, and what it is read for before any
 * route parses it.
 *
 * The listener's own ceiling (`resolveMaxRequestBodySize` in `request-body-ceiling.ts`)
 * is sized for the largest file the deployment accepts — 101 MiB with the
 * defaults — because Bun applies it to every route alike.
 *
 * So one door ahead of every route (`infrastructure/server/middleware/request-body-door.ts`)
 * holds each body to the rule decided here. A route that declares nothing is
 * held to `API_BODY_LIMIT_BYTES` (1 MiB by default), whatever the body's label,
 * and its JSON to the whole numbers its objects may leave out
 * (`domain/kernel/format/json-left-out-numbers.ts`); past either it is answered
 * `413`. What raises the limit is a file, on a route that takes one:
 *
 * - a multipart post naming its boundary, on a route declared with
 *   {@link acceptsUploadBody}. Any other body sent there is held as elsewhere;
 * - any body, on an address whose body IS the file ({@link bodyIsTheFile}): a
 *   signed upload, a relayed email, a telemetry envelope. The route bounds it.
 *
 * Two routes are held to a size of their own instead: one that declares it
 * ({@link holdsBodyTo}), and the addresses that read a packed token
 * (`packed-token-addresses.ts`), to the smaller of theirs and the API's.
 *
 * A multipart post's own bytes are read as JSON text too, so a route that
 * takes text parts needs to declare nothing. A route that hands the post's
 * files on unread declares it ({@link handsFilesOn}).
 */

import { bodyLimit } from 'hono/body-limit'
import { matchedRoutes } from 'hono/route'
import { ApiErrorCode } from '@/domain/models/api/error'
import { parsePositiveIntEnv } from '@/domain/models/process-env/positive-int-env'
import {
  isPackedTokenAddress,
  packedTokenBodyLimitBytes,
} from '@/presentation/api/middleware/packed-token-addresses'
import { multipartBoundaryOf } from '@/presentation/api/runtime/multipart-stream'
import type {
  RequestBodyRule,
  RequestBodyRules,
} from '@/application/ports/contracts/request-body-rule'
import type { ProcessEnvShape } from '@/application/ports/services/process-env'
import type { Context, MiddlewareHandler } from 'hono'

/** The body limit of every body that is no file when `API_BODY_LIMIT_BYTES` is unset (1 MiB). */
export const DEFAULT_API_BODY_LIMIT_BYTES = 1024 * 1024

/** What a route declared about its body; a route that declared nothing is held to the API's limit. */
interface BodyDeclaration {
  readonly takes?: 'file-parts' | 'the-file'
  readonly holdsTo?: number
  readonly handsFilesOn?: true
}

/** The declarations of the registered handlers. */
const declarations = new WeakMap<object, BodyDeclaration>()

/**
 * Register what `handler` declares, and hand it back: it wraps nothing, so the
 * declaration sits on the route it governs.
 */
const declaring =
  (declaration: BodyDeclaration) =>
  <H extends object>(handler: H): H => {
    declarations.set(handler, { ...declarations.get(handler), ...declaration })
    return handler
  }

/**
 * Declare that a route takes files in a multipart post, so such a post may be
 * as large as the listener admits: the route bounds the files it stores.
 */
export const acceptsUploadBody = declaring({ takes: 'file-parts' })

/**
 * Declare that a route's whole body is a file, whatever its label, which the
 * route bounds and never parses as JSON unread.
 */
export const bodyIsTheFile = declaring({ takes: 'the-file' })

/** Declare that a route's body is held to `bytes`, whatever the API's limit is. */
export const holdsBodyTo = (bytes: number) => declaring({ holdsTo: bytes })

/**
 * Declare that a route hands the files of a multipart post on without parsing
 * them, so what a file holds is never read as the caller's JSON.
 */
export const handsFilesOn = declaring({ handsFilesOn: true })

/** What the route this request reached declared, every handler it passes taken together. */
const declaredFor = (c: Context): BodyDeclaration =>
  Object.assign({}, ...matchedRoutes(c).map((route) => declarations.get(route.handler) ?? {}))

/** The refusal, in the API error envelope every other `/api/*` refusal uses. */
const payloadTooLarge = (c: Context): Response =>
  c.json(
    {
      success: false,
      message: 'Payload too large',
      code: ApiErrorCode.PAYLOAD_TOO_LARGE,
    },
    413
  )

/** `API_BODY_LIMIT_BYTES`, or 1 MiB, read from `env`. */
export const apiBodyLimitBytes = (env: ProcessEnvShape): number =>
  parsePositiveIntEnv(env['API_BODY_LIMIT_BYTES']) ?? DEFAULT_API_BODY_LIMIT_BYTES

/** The most bytes a body that is no file may hold at the address `c` reached. */
const maxBytesOf = (c: Context, declared: BodyDeclaration, apiLimit: number): number =>
  declared.holdsTo ??
  (isPackedTokenAddress(c.req.path) ? packedTokenBodyLimitBytes(apiLimit) : apiLimit)

/** The rule of one request's body: its route's, and its label's (see the module note). */
const ruleOf = (c: Context, apiLimit: number): RequestBodyRule => {
  const declared = declaredFor(c)
  const contentType = c.req.header('content-type')
  const isMultipart = multipartBoundaryOf(contentType) !== undefined
  if (declared.takes === 'the-file' || (declared.takes === 'file-parts' && isMultipart))
    return { kind: 'file', awaitedBytes: apiLimit }
  return {
    kind: 'held',
    maxBytes: maxBytesOf(c, declared, apiLimit),
    json: !(isMultipart && declared.handsFilesOn === true),
    // Wider than a media type on purpose: whatever reads the label by its text reads such a body.
    urlEncoded: (contentType ?? '').toLowerCase().includes('x-www-form-urlencoded'),
  }
}

/**
 * The rules a server running under `env` holds its requests' bodies to.
 * `refusalFor` answers a refused body in the shape of the protocol spoken at
 * its address; the API error envelope answers any other.
 */
export const requestBodyRulesFor = (
  env: ProcessEnvShape,
  refusalFor: (c: Context) => Response | undefined = () => undefined
): RequestBodyRules<Context> => {
  const apiLimit = apiBodyLimitBytes(env)
  return {
    ruleOf: (c) => ruleOf(c, apiLimit),
    refuse: (c) => refusalFor(c) ?? payloadTooLarge(c),
  }
}

/**
 * A tighter limit for one route that takes a small file: a multipart post there
 * is otherwise upload-sized, which a route taking one drawing need not be.
 * Mounted beside the handler, it refuses `413` before the handler reads a byte.
 */
export const formBodyLimit = (maxSize: number): MiddlewareHandler =>
  bodyLimit({ maxSize, onError: payloadTooLarge })
