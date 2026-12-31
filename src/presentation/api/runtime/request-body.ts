/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Data, Effect, type Schema } from 'effect'
import { decodeSafe, type SafeDecodeResult } from '@/domain/kernel/config-parsing/decode'
import { unknownNameIn, type UnknownName } from '@/domain/kernel/config-parsing/unknown-name'
import { formValuesLeaveOutTooMany } from '@/domain/kernel/format/form-left-out-numbers'
import { payloadTooLarge } from './auth-helpers'
import type { Context } from 'hono'

/** A JSON request body as read, and as decoded against its wire contract. */
export interface DecodedJsonBody<A> {
  /**
   * The body as sent, `undefined` when it is not JSON at all. Kept for the
   * routes that read past the contract (a sparse patch's key presence, a size
   * pre-screen with its own answer); everything else reads `decoded`.
   */
  readonly raw: unknown
  /** The body decoded against the route's `src/domain/models/api/` schema. */
  readonly decoded: SafeDecodeResult<A>
  /**
   * The name a strict contract does not know, `undefined` when the body holds
   * none or the contract takes any. A door that gives an access answers it
   * first, with its own code.
   */
  readonly unknownName: UnknownName | undefined
}

/**
 * Read a JSON request body and decode it against its wire contract.
 *
 * The read never throws: a body that is not JSON reads as `undefined`, which no
 * request schema accepts, so the route answers it with the same refusal as a
 * body of the wrong shape. The caller chooses that answer; this decodes only.
 *
 * @param c - the request context.
 * @param schema - the route's request schema in `src/domain/models/api/`.
 */
export const decodeJsonBody = async <S extends Schema.Top>(
  c: Context,
  schema: S
): Promise<DecodedJsonBody<S['Type']>> => {
  const raw: unknown = await c.req.json().catch(() => undefined)
  return { raw, decoded: decodeSafe(schema)(raw), unknownName: unknownNameIn(schema)(raw) }
}

/** Join chunks into one buffer. */
const concat = (chunks: readonly Uint8Array[], total: number): Uint8Array => {
  const joined = new Uint8Array(total)
  chunks.reduce((offset, chunk) => {
    joined.set(chunk, offset)
    return offset + chunk.byteLength
  }, 0)
  return joined
}

/** Read `reader` to its end, or `undefined` once more than `limit` bytes arrived. */
const readChunks = async (
  reader: ReadableStreamDefaultReader<Uint8Array>,
  limit: number
): Promise<Uint8Array | undefined> => {
  const chunks: Uint8Array[] = []
  let total = 0
  while (total <= limit) {
    const { done, value } = await reader.read()
    if (done) return concat(chunks, total)
    // eslint-disable-next-line no-restricted-syntax -- a sender chooses how many pieces a body comes in: copying the list for each would cost their square
    chunks.push(value)
    total += value.byteLength
  }
  await reader.cancel()
  return undefined
}

/**
 * The bytes of `stream`, or `undefined` as soon as they exceed `limit`: the
 * stream is then cancelled and nothing past the limit is kept. Counted as the
 * bytes arrive, so a body sent without a `Content-Length` (chunked) is refused
 * at the limit rather than held whole in memory first.
 */
export const readAtMost = (
  stream: ReadableStream<Uint8Array> | null,
  limit: number
): Promise<Uint8Array | undefined> =>
  stream === null ? Promise.resolve(new Uint8Array(0)) : readChunks(stream.getReader(), limit)

/** A form post whose body the runtime could not read. */
class FormBodyReadError extends Data.TaggedError('FormBodyReadError')<{
  readonly cause: unknown
}> {}

/**
 * A form post's body, as a step of a handler's program. A body the runtime
 * cannot read fails with its cause, for the handler's failure answer.
 */
export const readFormBody = (c: Context) =>
  Effect.tryPromise({
    try: () => c.req.parseBody(),
    catch: (cause) => new FormBodyReadError({ cause }),
  })

/** A form post's fields as read, before anything in them is parsed. */
export type FormBody = Effect.Success<ReturnType<typeof readFormBody>>

/**
 * Read a form post whose fields hold JSON as text, and answer it with
 * `respond`: a post whose values spell what no JSON body may is refused `413`
 * before any of them is parsed.
 */
export const withFormBody = <E, R>(
  c: Context,
  respond: (body: FormBody) => Effect.Effect<Response, E, R>
) =>
  Effect.flatMap(readFormBody(c), (body) =>
    formValuesLeaveOutTooMany(body) ? Effect.succeed(payloadTooLarge(c)) : respond(body)
  )
